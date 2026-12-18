import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AccessDeniedReason,
  AccessRequest,
  BoardBackground,
  ClientMessage,
  LaserPointer,
  PeerRole,
  RoomDocument,
  RoomState,
  RtcSignalPayload,
  ServerMessage,
  Stroke,
  StrokePoint,
  TrustedDeviceInfo,
  ViewportState,
} from '../types/sync';
import {
  getDeviceCredentials,
  getOwnerKey,
  getPairToken,
  setDeviceCredentials,
  setPairToken,
  uploadAuthHeader,
} from '../lib/roomAuth';

interface HistoryOp {
  added: Stroke[];
  removed: Stroke[];
}

const MAX_HISTORY = 30;
const MAX_OUTBOX = 3000;
const PING_INTERVAL_MS = 15000;
const HEARTBEAT_TIMEOUT_MS = 40000;
// Messages that only matter live and are pointless to replay after a reconnect.
const TRANSIENT_MESSAGES = new Set<ClientMessage['type']>([
  'ping',
  'laser:move',
  'laser:end',
  'rtc:signal',
  'rtc:request-offer',
  'rtc:status',
  'board:request-share',
  'auth:decide',
  'auth:revoke',
]);

async function uploadErrorMessage(response: Response, fallback: string): Promise<string> {
  if (response.status === 413) {
    return 'Dosya çok büyük. En fazla 45 MB yükleyebilirsiniz.';
  }
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  return data.error || fallback;
}

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

/**
 * Whether this device may use the room:
 *  - checking: connected, waiting for the server's answer,
 *  - granted: in the room,
 *  - pending: waiting for "Kabul et" on a device already in the room,
 *  - denied: rejected, removed, or the room cannot be joined (see accessProblem).
 */
export type AccessState = 'checking' | 'granted' | 'pending' | 'denied';

export interface QrJoinNotice {
  clientId: string;
  deviceLabel: string;
  role: PeerRole;
  at: number;
}

const DENIED_MESSAGES: Record<AccessDeniedReason, string> = {
  rejected: 'Bağlanma isteği reddedildi.',
  timeout: 'Bağlanma isteği zamanında onaylanmadı.',
  revoked: 'Bu cihaz odadan çıkarıldı.',
  busy: 'Odada onay bekleyen çok fazla cihaz var. Biraz sonra tekrar deneyin.',
};

interface UseRoomSyncOptions {
  roomCode: string;
  role: PeerRole;
  deviceLabel: string;
  onRtcSignal?: (senderId: string, signal: RtcSignalPayload) => void;
  onRtcRequestOffer?: (senderId: string) => void;
}

function getWebSocketUrl(): string {
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws`;
}

export function useRoomSync({
  roomCode,
  role,
  deviceLabel,
  onRtcSignal,
  onRtcRequestOffer,
}: UseRoomSyncOptions) {
  // The server gives each device its id; until then the stored one (or none) is used.
  const [clientId, setClientId] = useState<string>(
    () => getDeviceCredentials(roomCode, role)?.clientId ?? ''
  );
  const clientIdRef = useRef(clientId);
  clientIdRef.current = clientId;
  const [access, setAccess] = useState<AccessState>('checking');
  const [accessProblem, setAccessProblem] = useState<string | null>(null);
  const [pendingRequests, setPendingRequests] = useState<AccessRequest[]>([]);
  const [trustedDevices, setTrustedDevices] = useState<TrustedDeviceInfo[]>([]);
  const [pairToken, setPairTokenState] = useState<string>('');
  const [snapKey, setSnapKey] = useState<string>('');
  const [isOwner, setIsOwner] = useState(false);
  const [qrJoinNotice, setQrJoinNotice] = useState<QrJoinNotice | null>(null);
  // Bumped by retryAccess() to connect again after being turned away.
  const [attempt, setAttempt] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const pingTimerRef = useRef<number | null>(null);
  const reconnectAttemptRef = useRef(0);
  const unmountedRef = useRef(false);

  const onRtcSignalRef = useRef(onRtcSignal);
  const onRtcRequestOfferRef = useRef(onRtcRequestOffer);
  onRtcSignalRef.current = onRtcSignal;
  onRtcRequestOfferRef.current = onRtcRequestOffer;

  const [status, setStatus] = useState<ConnectionStatus>('connecting');
  const [roomState, setRoomState] = useState<RoomState | null>(null);
  // Always-current copy of roomState so actions can read it and send messages
  // without putting side effects inside React state updaters.
  const roomStateRef = useRef<RoomState | null>(null);
  const updateRoomState = useCallback(
    (fn: (prev: RoomState | null) => RoomState | null) => {
      const prev = roomStateRef.current;
      const next = fn(prev);
      if (next === prev) return;
      roomStateRef.current = next;
      setRoomState(next);
    },
    []
  );
  const [laser, setLaser] = useState<LaserPointer | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [boardShareRequested, setBoardShareRequested] = useState(false);

  // Per-page undo/redo history of this device's own actions. Each entry records which
  // strokes were added and removed, so undo only touches those strokes and never
  // wipes what the other device drew in the meantime.
  const undoStackRef = useRef<Record<number, HistoryOp[]>>({});
  const redoStackRef = useRef<Record<number, HistoryOp[]>>({});
  const [historyVersion, setHistoryVersion] = useState(0);

  // Changes made while the connection is down are queued and replayed after reconnecting.
  const outboxRef = useRef<ClientMessage[]>([]);
  const skipRoomStatesRef = useRef(0);

  const sendMessage = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
      return;
    }
    if (TRANSIENT_MESSAGES.has(msg.type)) return;
    if (outboxRef.current.length < MAX_OUTBOX) {
      outboxRef.current.push(msg);
    }
  }, []);

  // Connect & auto-reconnect WebSocket
  useEffect(() => {
    unmountedRef.current = false;
    // Each run of this effect owns its sockets; a later run (new room code) must not
    // be disturbed by callbacks from an older socket.
    let disposed = false;
    // Set when the server turned this device away; reconnecting would only ask again and again.
    let stopped = false;
    let lastMessageAt = Date.now();
    setAccess('checking');
    setAccessProblem(null);

    const clearTimers = () => {
      if (pingTimerRef.current) {
        window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || stopped) return;
      clearTimers();
      reconnectAttemptRef.current += 1;
      setStatus('reconnecting');
      const delay = Math.min(5000, 600 * Math.pow(1.5, reconnectAttemptRef.current));
      reconnectTimerRef.current = window.setTimeout(connect, delay);
    };

    // Drop a socket that is no longer delivering anything and start a fresh one right away.
    const dropSocket = (ws: WebSocket) => {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        // already closed
      }
    };

    function connect() {
      if (disposed) return;
      setStatus(reconnectAttemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || wsRef.current !== ws) {
          dropSocket(ws);
          return;
        }
        reconnectAttemptRef.current = 0;
        lastMessageAt = Date.now();
        setStatus('connected');
        setErrorMessage(null);

        const credentials = getDeviceCredentials(roomCode, role);
        const joinMessage: ClientMessage = {
          type: 'join',
          roomCode,
          role,
          deviceLabel,
          auth: credentials ?? undefined,
          ownerKey: getOwnerKey(roomCode) ?? undefined,
          pairToken: getPairToken(roomCode) ?? undefined,
        };
        ws.send(JSON.stringify(joinMessage));

        const pending = outboxRef.current.splice(0);
        if (pending.length > 0) {
          // Ignore the snapshot answering the first join (it lacks our offline changes),
          // replay the queue, then join again to receive a snapshot that includes them.
          skipRoomStatesRef.current = 1;
          for (const msg of pending) {
            ws.send(JSON.stringify(msg));
          }
          ws.send(JSON.stringify(joinMessage));
        } else {
          skipRoomStatesRef.current = 0;
        }

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (wsRef.current !== ws) return;
          if (Date.now() - lastMessageAt > HEARTBEAT_TIMEOUT_MS) {
            // The server stopped answering (Wi-Fi switched, laptop slept...): reconnect.
            dropSocket(ws);
            scheduleReconnect();
            return;
          }
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' } satisfies ClientMessage));
          }
        }, PING_INTERVAL_MS);
      };

      ws.onmessage = (event) => {
        if (disposed || wsRef.current !== ws) return;
        lastMessageAt = Date.now();
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'room:state':
            if (skipRoomStatesRef.current > 0) {
              // An older snapshot sent before our queued offline changes were replayed.
              skipRoomStatesRef.current -= 1;
              break;
            }
            updateRoomState(() => msg.state);
            break;

          case 'peers:updated':
            updateRoomState((prev) => (prev ? { ...prev, peers: msg.peers } : prev));
            break;

          case 'stroke:start':
            updateRoomState((prev) => {
              if (!prev) return prev;
              const pageList = prev.strokesByPage[msg.stroke.page] || [];
              if (pageList.some((s) => s.id === msg.stroke.id)) {
                return prev;
              }
              return {
                ...prev,
                strokesByPage: {
                  ...prev.strokesByPage,
                  [msg.stroke.page]: [...pageList, msg.stroke],
                },
              };
            });
            break;

          case 'stroke:points':
            updateRoomState((prev) => {
              if (!prev) return prev;
              const pageList = prev.strokesByPage[msg.page];
              if (!pageList) return prev;
              let changed = false;
              const nextList = pageList.map((stroke) => {
                if (stroke.id !== msg.strokeId) return stroke;
                changed = true;
                if (stroke.tool === 'pen' || stroke.tool === 'highlighter') {
                  return { ...stroke, points: [...stroke.points, ...msg.points] };
                }
                const first = stroke.points[0] || msg.points[0];
                const last = msg.points[msg.points.length - 1];
                return { ...stroke, points: [first, last] };
              });
              if (!changed) return prev;
              return {
                ...prev,
                strokesByPage: {
                  ...prev.strokesByPage,
                  [msg.page]: nextList,
                },
              };
            });
            break;

          case 'stroke:delete':
            updateRoomState((prev) => {
              if (!prev) return prev;
              const pageList = prev.strokesByPage[msg.page];
              if (!pageList) return prev;
              return {
                ...prev,
                strokesByPage: {
                  ...prev.strokesByPage,
                  [msg.page]: pageList.filter((s) => s.id !== msg.strokeId),
                },
              };
            });
            break;

          case 'page:replace-strokes':
            updateRoomState((prev) => {
              if (!prev) return prev;
              return {
                ...prev,
                strokesByPage: {
                  ...prev.strokesByPage,
                  [msg.page]: msg.strokes,
                },
              };
            });
            break;

          case 'page:change':
            updateRoomState((prev) => (prev ? { ...prev, currentPage: msg.page } : prev));
            setLaser(null);
            break;

          case 'doc:updated':
            updateRoomState((prev) => {
              if (!prev) return prev;
              if (prev.document.id !== msg.document.id) {
                undoStackRef.current = {};
                redoStackRef.current = {};
                setHistoryVersion((v) => v + 1);
              }
              return {
                ...prev,
                document: msg.document,
                currentPage: msg.currentPage,
                strokesByPage: msg.strokesByPage,
              };
            });
            setLaser(null);
            break;

          case 'doc:aspect':
            updateRoomState((prev) => {
              if (!prev) return prev;
              const existingRatios = prev.document.pageAspectRatios || {};
              return {
                ...prev,
                document: {
                  ...prev.document,
                  aspectRatio:
                    msg.page === prev.currentPage ? msg.aspectRatio : prev.document.aspectRatio,
                  pageAspectRatios: { ...existingRatios, [msg.page]: msg.aspectRatio },
                },
              };
            });
            break;

          case 'bg:change':
            updateRoomState((prev) => (prev ? { ...prev, background: msg.background } : prev));
            break;

          case 'viewport:update':
            updateRoomState((prev) => (prev ? { ...prev, viewport: msg.viewport } : prev));
            break;

          case 'board-draw:toggle':
            updateRoomState((prev) => (prev ? { ...prev, boardCanDraw: msg.enabled } : prev));
            break;

          case 'laser:move':
            setLaser({
              x: msg.x,
              y: msg.y,
              page: msg.page,
              color: msg.color,
              senderId: msg.senderId,
              timestamp: Date.now(),
            });
            break;

          case 'laser:end':
            setLaser(null);
            break;

          case 'rtc:status':
            updateRoomState((prev) =>
              prev
                ? {
                    ...prev,
                    screenShareActive: msg.active,
                    screenShareMode: msg.mode,
                    screenShareSenderId: msg.senderId,
                  }
                : prev
            );
            break;

          case 'rtc:request-offer':
            onRtcRequestOfferRef.current?.(msg.senderId);
            break;

          case 'rtc:signal':
            onRtcSignalRef.current?.(msg.senderId, msg.signal);
            break;

          case 'board:request-share':
            setBoardShareRequested(true);
            break;

          case 'auth:session':
            if (msg.secret) {
              setDeviceCredentials(roomCode, role, { clientId: msg.clientId, secret: msg.secret });
            }
            // A QR token works once; this device does not need it any more.
            setPairToken(roomCode, null);
            clientIdRef.current = msg.clientId;
            setClientId(msg.clientId);
            setIsOwner(msg.owner);
            setSnapKey(msg.snapKey);
            setPairTokenState(msg.pairToken);
            setAccess('granted');
            setAccessProblem(null);
            break;

          case 'auth:pending':
            // Whatever was stored did not let us in; it will be replaced once approved.
            setDeviceCredentials(roomCode, role, null);
            setPairToken(roomCode, null);
            setAccess('pending');
            break;

          case 'auth:denied':
            stopped = true;
            if (msg.reason === 'revoked') setDeviceCredentials(roomCode, role, null);
            setAccess('denied');
            setAccessProblem(DENIED_MESSAGES[msg.reason] ?? DENIED_MESSAGES.rejected);
            break;

          case 'auth:requests':
            setPendingRequests(msg.requests);
            break;

          case 'auth:devices':
            setTrustedDevices(msg.devices);
            break;

          case 'auth:pairing':
            setPairTokenState(msg.pairToken);
            break;

          case 'auth:joined':
            setQrJoinNotice({
              clientId: msg.clientId,
              deviceLabel: msg.deviceLabel,
              role: msg.role,
              at: Date.now(),
            });
            break;

          case 'error':
            if (msg.code === 'room-not-found' || msg.code === 'rate-limited') {
              stopped = true;
              setAccess('denied');
              setAccessProblem(msg.message);
              break;
            }
            setErrorMessage(msg.message);
            break;
        }
      };

      ws.onclose = () => {
        if (wsRef.current !== ws) return;
        if (disposed || stopped) {
          clearTimers();
          setStatus('disconnected');
          return;
        }
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    // Reconnect immediately when the device comes back online or the tab becomes visible.
    const reconnectNow = () => {
      if (disposed || stopped) return;
      const ws = wsRef.current;
      if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
      }
      if (ws) dropSocket(ws);
      clearTimers();
      connect();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') reconnectNow();
    };
    window.addEventListener('online', reconnectNow);
    document.addEventListener('visibilitychange', handleVisibility);

    connect();

    return () => {
      disposed = true;
      unmountedRef.current = true;
      window.removeEventListener('online', reconnectNow);
      document.removeEventListener('visibilitychange', handleVisibility);
      clearTimers();
      const ws = wsRef.current;
      wsRef.current = null;
      if (ws) dropSocket(ws);
      setStatus('disconnected');
    };
  }, [roomCode, role, deviceLabel, updateRoomState, attempt]);

  // Clear stale laser dot automatically if pointer stops moving
  useEffect(() => {
    if (!laser) return;
    const timeout = window.setTimeout(() => {
      setLaser((prev) => (prev && Date.now() - prev.timestamp > 1600 ? null : prev));
    }, 1700);
    return () => window.clearTimeout(timeout);
  }, [laser]);

  const pushHistory = useCallback((page: number, op: HistoryOp) => {
    const stack = undoStackRef.current[page] || [];
    undoStackRef.current[page] = [...stack.slice(-(MAX_HISTORY - 1)), op];
    redoStackRef.current[page] = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const startStroke = useCallback(
    (stroke: Stroke) => {
      if (!roomStateRef.current) return;
      updateRoomState((prev) => {
        if (!prev) return prev;
        const pageList = prev.strokesByPage[stroke.page] || [];
        return {
          ...prev,
          strokesByPage: {
            ...prev.strokesByPage,
            [stroke.page]: [...pageList, stroke],
          },
        };
      });
      pushHistory(stroke.page, { added: [stroke], removed: [] });
      sendMessage({ type: 'stroke:start', stroke });
    },
    [pushHistory, sendMessage, updateRoomState]
  );

  const appendStrokePoints = useCallback(
    (strokeId: string, page: number, points: StrokePoint[]) => {
      if (points.length === 0) return;
      updateRoomState((prev) => {
        if (!prev) return prev;
        const pageList = prev.strokesByPage[page];
        if (!pageList) return prev;
        const nextList = pageList.map((s) => {
          if (s.id !== strokeId) return s;
          if (s.tool === 'pen' || s.tool === 'highlighter') {
            return { ...s, points: [...s.points, ...points] };
          }
          const first = s.points[0] || points[0];
          const last = points[points.length - 1];
          return { ...s, points: [first, last] };
        });
        return {
          ...prev,
          strokesByPage: { ...prev.strokesByPage, [page]: nextList },
        };
      });
      sendMessage({ type: 'stroke:points', strokeId, page, points });
    },
    [sendMessage, updateRoomState]
  );

  const endStroke = useCallback(
    (strokeId: string, page: number) => {
      sendMessage({ type: 'stroke:end', strokeId, page });
    },
    [sendMessage]
  );

  const deleteStroke = useCallback(
    (strokeId: string, page: number) => {
      const prev = roomStateRef.current;
      if (!prev) return;
      const pageList = prev.strokesByPage[page] || [];
      const target = pageList.find((s) => s.id === strokeId);
      if (!target) return;
      updateRoomState((state) =>
        state
          ? {
              ...state,
              strokesByPage: {
                ...state.strokesByPage,
                [page]: (state.strokesByPage[page] || []).filter((s) => s.id !== strokeId),
              },
            }
          : state
      );
      pushHistory(page, { added: [], removed: [target] });
      sendMessage({ type: 'stroke:delete', strokeId, page });
    },
    [pushHistory, sendMessage, updateRoomState]
  );

  /** Removes `remove` strokes and (re)adds `add` strokes on a page, locally and on the server. */
  const applyStrokeChange = useCallback(
    (page: number, remove: Stroke[], add: Stroke[]) => {
      const prev = roomStateRef.current;
      if (!prev) return;
      const current = prev.strokesByPage[page] || [];
      const removeIds = new Set(remove.map((s) => s.id));
      const kept = current.filter((s) => !removeIds.has(s.id));
      const keptIds = new Set(kept.map((s) => s.id));
      const toAdd = add.filter((s) => !keptIds.has(s.id));

      for (const s of current) {
        if (removeIds.has(s.id)) {
          sendMessage({ type: 'stroke:delete', strokeId: s.id, page });
        }
      }
      for (const s of toAdd) {
        sendMessage({ type: 'stroke:start', stroke: { ...s, page } });
      }
      updateRoomState((state) =>
        state
          ? { ...state, strokesByPage: { ...state.strokesByPage, [page]: [...kept, ...toAdd] } }
          : state
      );
    },
    [sendMessage, updateRoomState]
  );

  const undo = useCallback(() => {
    const prev = roomStateRef.current;
    if (!prev) return;
    const page = prev.currentPage;
    const stack = undoStackRef.current[page] || [];
    const op = stack[stack.length - 1];
    if (!op) return;
    undoStackRef.current[page] = stack.slice(0, -1);

    // Use the latest version of strokes we added (they grew while being drawn).
    const current = prev.strokesByPage[page] || [];
    const addedNow = op.added.map((a) => current.find((s) => s.id === a.id) || a);
    applyStrokeChange(page, addedNow, op.removed);
    redoStackRef.current[page] = [
      ...(redoStackRef.current[page] || []),
      { added: addedNow, removed: op.removed },
    ];
    setHistoryVersion((v) => v + 1);
  }, [applyStrokeChange]);

  const redo = useCallback(() => {
    const prev = roomStateRef.current;
    if (!prev) return;
    const page = prev.currentPage;
    const stack = redoStackRef.current[page] || [];
    const op = stack[stack.length - 1];
    if (!op) return;
    redoStackRef.current[page] = stack.slice(0, -1);

    applyStrokeChange(page, op.removed, op.added);
    undoStackRef.current[page] = [...(undoStackRef.current[page] || []), op];
    setHistoryVersion((v) => v + 1);
  }, [applyStrokeChange]);

  const clearPage = useCallback(() => {
    const prev = roomStateRef.current;
    if (!prev) return;
    const page = prev.currentPage;
    const currentStrokes = prev.strokesByPage[page] || [];
    if (currentStrokes.length === 0) return;
    pushHistory(page, { added: [], removed: currentStrokes });
    sendMessage({ type: 'page:replace-strokes', page, strokes: [] });
    updateRoomState((state) =>
      state ? { ...state, strokesByPage: { ...state.strokesByPage, [page]: [] } } : state
    );
  }, [pushHistory, sendMessage, updateRoomState]);

  const changePage = useCallback(
    (page: number) => {
      const prev = roomStateRef.current;
      if (!prev) return;
      const clamped = Math.min(prev.document.pageCount, Math.max(1, page));
      if (clamped === prev.currentPage) return;
      updateRoomState((state) => (state ? { ...state, currentPage: clamped } : state));
      sendMessage({ type: 'page:change', page: clamped });
    },
    [sendMessage, updateRoomState]
  );

  const addWhiteboardPage = useCallback(() => {
    sendMessage({ type: 'page:add' });
  }, [sendMessage]);

  const setBackground = useCallback(
    (background: BoardBackground) => {
      updateRoomState((prev) => (prev ? { ...prev, background } : prev));
      sendMessage({ type: 'bg:change', background });
    },
    [sendMessage]
  );

  const setDocument = useCallback(
    (document: RoomDocument) => {
      sendMessage({ type: 'doc:set', document });
    },
    [sendMessage]
  );

  const appendPageToDocument = useCallback(
    (pageUrl: string, aspectRatio?: number, name?: string) => {
      sendMessage({ type: 'doc:append-page', pageUrl, aspectRatio, name });
    },
    [sendMessage]
  );

  const updateDocumentAspect = useCallback(
    (page: number, aspectRatio: number) => {
      const current = roomStateRef.current;
      if (!current) return;
      const existing = current.document.pageAspectRatios?.[page];
      if (existing && Math.abs(existing - aspectRatio) < 0.01) return;
      sendMessage({ type: 'doc:aspect', page, aspectRatio });
      updateRoomState((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          document: {
            ...prev.document,
            aspectRatio: page === prev.currentPage ? aspectRatio : prev.document.aspectRatio,
            pageAspectRatios: { ...(prev.document.pageAspectRatios || {}), [page]: aspectRatio },
          },
        };
      });
    },
    [sendMessage, updateRoomState]
  );

  const updateViewport = useCallback(
    (viewport: ViewportState) => {
      updateRoomState((prev) => (prev ? { ...prev, viewport } : prev));
      sendMessage({ type: 'viewport:update', viewport });
    },
    [sendMessage]
  );

  const toggleBoardCanDraw = useCallback(
    (enabled: boolean) => {
      updateRoomState((prev) => (prev ? { ...prev, boardCanDraw: enabled } : prev));
      sendMessage({ type: 'board-draw:toggle', enabled });
    },
    [sendMessage]
  );

  const emitLaser = useCallback(
    (x: number, y: number, page: number, color: string) => {
      setLaser({ x, y, page, color, senderId: clientIdRef.current, timestamp: Date.now() });
      sendMessage({ type: 'laser:move', x, y, page, color });
    },
    [sendMessage]
  );

  const clearLaser = useCallback(() => {
    setLaser(null);
    sendMessage({ type: 'laser:end' });
  }, [sendMessage]);

  const uploadFileToRoom = useCallback(
    async (file: File | Blob, fileName: string, mimeType: string) => {
      const response = await fetch(`/api/rooms/${roomCode}/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': mimeType,
          'X-File-Name': encodeURIComponent(fileName),
          ...uploadAuthHeader(getDeviceCredentials(roomCode, role)),
        },
        body: file,
      });

      if (!response.ok) {
        throw new Error(await uploadErrorMessage(response, 'Dosya yüklenemedi.'));
      }

      return (await response.json()) as {
        fileId: string;
        fileUrl: string;
        fileName: string;
        mimeType: string;
        size: number;
      };
    },
    [roomCode, role]
  );

  const uploadZBookArchive = useCallback(
    async (file: File) => {
      const response = await fetch(`/api/rooms/${roomCode}/upload-zbook`, {
        method: 'POST',
        headers: {
          // Browsers report .cbz/.zip with many different types; the server sniffs the archive itself.
          'Content-Type': 'application/zip',
          'X-File-Name': encodeURIComponent(file.name),
          ...uploadAuthHeader(getDeviceCredentials(roomCode, role)),
        },
        body: file,
      });

      if (!response.ok) {
        throw new Error(await uploadErrorMessage(response, 'Z-Kitap paketi yüklenemedi.'));
      }

      return (await response.json()) as {
        bookName: string;
        pageCount: number;
        pageUrls: string[];
      };
    },
    [roomCode, role]
  );

  const decideAccess = useCallback(
    (requestId: string, accept: boolean) => {
      setPendingRequests((list) => list.filter((r) => r.requestId !== requestId));
      sendMessage({ type: 'auth:decide', requestId, accept });
    },
    [sendMessage]
  );

  const revokeDevice = useCallback(
    (targetId: string) => {
      setTrustedDevices((list) => list.filter((d) => d.clientId !== targetId));
      sendMessage({ type: 'auth:revoke', clientId: targetId });
    },
    [sendMessage]
  );

  const retryAccess = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const dismissQrJoinNotice = useCallback(() => setQrJoinNotice(null), []);

  const requestBoardShare = useCallback(() => {
    sendMessage({ type: 'board:request-share' });
  }, [sendMessage]);

  const dismissBoardShareRequest = useCallback(() => {
    setBoardShareRequested(false);
  }, []);

  const currentPage = roomState?.currentPage ?? 1;
  // historyVersion ensures React recalculates undo/redo availability when stacks mutate
  const canUndo = historyVersion >= 0 && (undoStackRef.current[currentPage]?.length ?? 0) > 0;
  const canRedo = historyVersion >= 0 && (redoStackRef.current[currentPage]?.length ?? 0) > 0;

  return {
    clientId,
    status,
    access,
    accessProblem,
    pendingRequests,
    trustedDevices,
    pairToken,
    snapKey,
    isOwner,
    qrJoinNotice,
    decideAccess,
    revokeDevice,
    retryAccess,
    dismissQrJoinNotice,
    roomState,
    laser,
    errorMessage,
    boardShareRequested,
    canUndo,
    canRedo,
    sendMessage,
    startStroke,
    appendStrokePoints,
    endStroke,
    deleteStroke,
    undo,
    redo,
    clearPage,
    changePage,
    addWhiteboardPage,
    setBackground,
    setDocument,
    appendPageToDocument,
    updateDocumentAspect,
    updateViewport,
    toggleBoardCanDraw,
    emitLaser,
    clearLaser,
    uploadFileToRoom,
    uploadZBookArchive,
    requestBoardShare,
    dismissBoardShareRequest,
  };
}
