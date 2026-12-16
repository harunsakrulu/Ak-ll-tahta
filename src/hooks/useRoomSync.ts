import { useCallback, useEffect, useRef, useState } from 'react';
import type {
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
  ViewportState,
} from '../types/sync';

export type ConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

interface UseRoomSyncOptions {
  roomCode: string;
  role: PeerRole;
  deviceLabel: string;
  onRtcSignal?: (senderId: string, signal: RtcSignalPayload) => void;
  onRtcRequestOffer?: (senderId: string) => void;
}

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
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
  const clientIdRef = useRef<string>(createClientId());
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
  const [laser, setLaser] = useState<LaserPointer | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [boardShareRequested, setBoardShareRequested] = useState(false);

  // Per-page undo/redo snapshots managed locally for instant response
  const undoStackRef = useRef<Record<number, Stroke[][]>>({});
  const redoStackRef = useRef<Record<number, Stroke[][]>>({});
  const [historyVersion, setHistoryVersion] = useState(0);

  const sendMessage = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }, []);

  // Connect & auto-reconnect WebSocket
  useEffect(() => {
    unmountedRef.current = false;

    function connect() {
      if (unmountedRef.current) return;
      setStatus(reconnectAttemptRef.current === 0 ? 'connecting' : 'reconnecting');

      const ws = new WebSocket(getWebSocketUrl());
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current) {
          ws.close();
          return;
        }
        reconnectAttemptRef.current = 0;
        setStatus('connected');
        setErrorMessage(null);

        ws.send(
          JSON.stringify({
            type: 'join',
            roomCode,
            role,
            clientId: clientIdRef.current,
            deviceLabel,
          } satisfies ClientMessage)
        );

        if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
        pingTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(event.data)) as ServerMessage;
        } catch {
          return;
        }

        switch (msg.type) {
          case 'room:state':
            setRoomState(msg.state);
            break;

          case 'peers:updated':
            setRoomState((prev) => (prev ? { ...prev, peers: msg.peers } : prev));
            break;

          case 'stroke:start':
            setRoomState((prev) => {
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
            setRoomState((prev) => {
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
            setRoomState((prev) => {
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
            setRoomState((prev) => {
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
            setRoomState((prev) => (prev ? { ...prev, currentPage: msg.page } : prev));
            setLaser(null);
            break;

          case 'doc:updated':
            setRoomState((prev) => {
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
            setRoomState((prev) => {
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
            setRoomState((prev) => (prev ? { ...prev, background: msg.background } : prev));
            break;

          case 'viewport:update':
            setRoomState((prev) => (prev ? { ...prev, viewport: msg.viewport } : prev));
            break;

          case 'board-draw:toggle':
            setRoomState((prev) => (prev ? { ...prev, boardCanDraw: msg.enabled } : prev));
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
            setRoomState((prev) =>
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

          case 'error':
            setErrorMessage(msg.message);
            break;
        }
      };

      ws.onclose = () => {
        if (pingTimerRef.current) {
          window.clearInterval(pingTimerRef.current);
          pingTimerRef.current = null;
        }
        if (unmountedRef.current) {
          setStatus('disconnected');
          return;
        }
        reconnectAttemptRef.current += 1;
        setStatus('reconnecting');
        const delay = Math.min(5000, 600 * Math.pow(1.5, reconnectAttemptRef.current));
        reconnectTimerRef.current = window.setTimeout(connect, delay);
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (pingTimerRef.current) window.clearInterval(pingTimerRef.current);
      wsRef.current?.close();
    };
  }, [roomCode, role, deviceLabel]);

  // Clear stale laser dot automatically if pointer stops moving
  useEffect(() => {
    if (!laser) return;
    const timeout = window.setTimeout(() => {
      setLaser((prev) => (prev && Date.now() - prev.timestamp > 1600 ? null : prev));
    }, 1700);
    return () => window.clearTimeout(timeout);
  }, [laser]);

  const pushUndoSnapshot = useCallback((page: number, currentStrokes: Stroke[]) => {
    const stack = undoStackRef.current[page] || [];
    undoStackRef.current[page] = [...stack.slice(-29), currentStrokes];
    redoStackRef.current[page] = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const startStroke = useCallback(
    (stroke: Stroke) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const pageList = prev.strokesByPage[stroke.page] || [];
        pushUndoSnapshot(stroke.page, pageList);
        return {
          ...prev,
          strokesByPage: {
            ...prev.strokesByPage,
            [stroke.page]: [...pageList, stroke],
          },
        };
      });
      sendMessage({ type: 'stroke:start', stroke });
    },
    [pushUndoSnapshot, sendMessage]
  );

  const appendStrokePoints = useCallback(
    (strokeId: string, page: number, points: StrokePoint[]) => {
      if (points.length === 0) return;
      setRoomState((prev) => {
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
    [sendMessage]
  );

  const endStroke = useCallback(
    (strokeId: string, page: number) => {
      sendMessage({ type: 'stroke:end', strokeId, page });
    },
    [sendMessage]
  );

  const deleteStroke = useCallback(
    (strokeId: string, page: number) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const pageList = prev.strokesByPage[page] || [];
        if (!pageList.some((s) => s.id === strokeId)) return prev;
        pushUndoSnapshot(page, pageList);
        return {
          ...prev,
          strokesByPage: {
            ...prev.strokesByPage,
            [page]: pageList.filter((s) => s.id !== strokeId),
          },
        };
      });
      sendMessage({ type: 'stroke:delete', strokeId, page });
    },
    [pushUndoSnapshot, sendMessage]
  );

  const undo = useCallback(() => {
    setRoomState((prev) => {
      if (!prev) return prev;
      const page = prev.currentPage;
      const stack = undoStackRef.current[page] || [];
      if (stack.length === 0) return prev;

      const previousStrokes = stack[stack.length - 1];
      undoStackRef.current[page] = stack.slice(0, -1);
      const currentStrokes = prev.strokesByPage[page] || [];
      redoStackRef.current[page] = [...(redoStackRef.current[page] || []), currentStrokes];
      setHistoryVersion((v) => v + 1);

      sendMessage({ type: 'page:replace-strokes', page, strokes: previousStrokes });
      return {
        ...prev,
        strokesByPage: { ...prev.strokesByPage, [page]: previousStrokes },
      };
    });
  }, [sendMessage]);

  const redo = useCallback(() => {
    setRoomState((prev) => {
      if (!prev) return prev;
      const page = prev.currentPage;
      const stack = redoStackRef.current[page] || [];
      if (stack.length === 0) return prev;

      const nextStrokes = stack[stack.length - 1];
      redoStackRef.current[page] = stack.slice(0, -1);
      const currentStrokes = prev.strokesByPage[page] || [];
      undoStackRef.current[page] = [...(undoStackRef.current[page] || []), currentStrokes];
      setHistoryVersion((v) => v + 1);

      sendMessage({ type: 'page:replace-strokes', page, strokes: nextStrokes });
      return {
        ...prev,
        strokesByPage: { ...prev.strokesByPage, [page]: nextStrokes },
      };
    });
  }, [sendMessage]);

  const clearPage = useCallback(() => {
    setRoomState((prev) => {
      if (!prev) return prev;
      const page = prev.currentPage;
      const currentStrokes = prev.strokesByPage[page] || [];
      if (currentStrokes.length === 0) return prev;
      pushUndoSnapshot(page, currentStrokes);
      sendMessage({ type: 'page:replace-strokes', page, strokes: [] });
      return {
        ...prev,
        strokesByPage: { ...prev.strokesByPage, [page]: [] },
      };
    });
  }, [pushUndoSnapshot, sendMessage]);

  const changePage = useCallback(
    (page: number) => {
      setRoomState((prev) => {
        if (!prev) return prev;
        const clamped = Math.min(prev.document.pageCount, Math.max(1, page));
        if (clamped === prev.currentPage) return prev;
        sendMessage({ type: 'page:change', page: clamped });
        return { ...prev, currentPage: clamped };
      });
    },
    [sendMessage]
  );

  const addWhiteboardPage = useCallback(() => {
    sendMessage({ type: 'page:add' });
  }, [sendMessage]);

  const setBackground = useCallback(
    (background: BoardBackground) => {
      setRoomState((prev) => (prev ? { ...prev, background } : prev));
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
      setRoomState((prev) => {
        if (!prev) return prev;
        const existing = prev.document.pageAspectRatios?.[page];
        if (existing && Math.abs(existing - aspectRatio) < 0.01) return prev;
        sendMessage({ type: 'doc:aspect', page, aspectRatio });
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
    [sendMessage]
  );

  const updateViewport = useCallback(
    (viewport: ViewportState) => {
      setRoomState((prev) => (prev ? { ...prev, viewport } : prev));
      sendMessage({ type: 'viewport:update', viewport });
    },
    [sendMessage]
  );

  const toggleBoardCanDraw = useCallback(
    (enabled: boolean) => {
      setRoomState((prev) => (prev ? { ...prev, boardCanDraw: enabled } : prev));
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
        },
        body: file,
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Dosya yüklenemedi.');
      }

      return (await response.json()) as {
        fileId: string;
        fileUrl: string;
        fileName: string;
        mimeType: string;
        size: number;
      };
    },
    [roomCode]
  );

  const uploadZBookArchive = useCallback(
    async (file: File) => {
      const response = await fetch(`/api/rooms/${roomCode}/upload-zbook`, {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/zip',
          'X-File-Name': encodeURIComponent(file.name),
        },
        body: file,
      });

      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || 'Z-Kitap paketi yüklenemedi.');
      }

      return (await response.json()) as {
        bookName: string;
        pageCount: number;
        pageUrls: string[];
      };
    },
    [roomCode]
  );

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
    clientId: clientIdRef.current,
    status,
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
