import { useCallback, useEffect, useRef, useState } from 'react';
import { decodeSignalCode, encodeSignalCode, SignalCodeError } from '../lib/signalCode';
import type {
  BoardBackground,
  LaserPointer,
  PeerRole,
  RoomDocument,
  Stroke,
  StrokePoint,
  ViewportState,
} from '../types/sync';

export type P2PStatus = 'idle' | 'gathering' | 'waiting-answer' | 'connecting' | 'connected' | 'error';

export interface OfflineSessionState {
  document: RoomDocument;
  currentPage: number;
  background: BoardBackground;
  strokesByPage: Record<number, Stroke[]>;
  viewport: ViewportState;
  boardCanDraw: boolean;
}

type P2PMessage =
  | { type: 'full-state'; state: OfflineSessionState }
  | { type: 'stroke:start'; stroke: Stroke }
  | { type: 'stroke:points'; strokeId: string; page: number; points: StrokePoint[] }
  | { type: 'stroke:delete'; strokeId: string; page: number }
  | { type: 'page:replace-strokes'; page: number; strokes: Stroke[] }
  | { type: 'page:change'; page: number }
  | { type: 'bg:change'; background: BoardBackground }
  | { type: 'viewport:update'; viewport: ViewportState }
  | { type: 'board-draw:toggle'; enabled: boolean }
  | { type: 'laser:move'; x: number; y: number; page: number; color: string }
  | { type: 'laser:end' }
  | { type: 'doc:meta'; document: RoomDocument; currentPage: number; preserveStrokes?: boolean }
  | {
      type: 'file:start';
      transferId: string;
      mimeType: string;
      totalChunks: number;
      docId: string;
      pageIndex?: number;
      isPdf?: boolean;
      bookName: string;
      totalPages: number;
      aspectRatio: number;
      append?: boolean;
    }
  | { type: 'file:chunk'; transferId: string; index: number; data: string }
  | { type: 'file:end'; transferId: string }
  /** Sent after a document's files: the page the tablet is on and everything drawn so far. */
  | {
      type: 'doc:sync';
      docId: string;
      pageCount: number;
      currentPage: number;
      strokesByPage: Record<number, Stroke[]>;
    };

const STORAGE_KEY = 'tahtabag_offline_whiteboard_v1';
const CHUNK_CHAR_SIZE = 16000;
const LAN_UNREACHABLE_MESSAGE =
  'Cihazlar birbirini bulamadı. İkisinin de aynı Wi-Fi ağında ya da aynı telefon hotspot’unda olduğundan emin olup yeni kodla tekrar deneyin.';

function createDefaultOfflineState(): OfflineSessionState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<OfflineSessionState>;
      if (parsed && parsed.strokesByPage && parsed.background) {
        return {
          document: {
            id: 'offline-whiteboard',
            kind: 'whiteboard',
            name: 'Çevrimdışı Akıllı Tahta',
            pageCount: Math.max(1, Number(parsed.document?.pageCount) || 1),
            aspectRatio: 16 / 10,
          },
          currentPage: Math.max(1, Number(parsed.currentPage) || 1),
          background: parsed.background,
          strokesByPage: parsed.strokesByPage,
          viewport: { zoom: 1, panX: 0, panY: 0, locked: true },
          boardCanDraw: false,
        };
      }
    }
  } catch {
    // Ignore storage read errors
  }

  return {
    document: {
      id: 'offline-whiteboard',
      kind: 'whiteboard',
      name: 'Çevrimdışı Akıllı Tahta',
      pageCount: 1,
      aspectRatio: 16 / 10,
    },
    currentPage: 1,
    background: 'white',
    strokesByPage: { 1: [] },
    viewport: { zoom: 1, panX: 0, panY: 0, locked: true },
    boardCanDraw: false,
  };
}

type ReadSignalResult =
  | { ok: true; desc: RTCSessionDescriptionInit }
  | { ok: false; message: string };

async function readSignalCode(code: string, expected: 'offer' | 'answer'): Promise<ReadSignalResult> {
  const wrongKind =
    expected === 'offer'
      ? 'Bu kod tahtanın bağlantı kodu değil. Tahtada "Tahta Kodu Oluştur" ile çıkan kodu kullanın.'
      : 'Bu kod tabletin yanıt kodu değil. Tablette oluşan yanıt kodunu kullanın.';
  try {
    const desc = await decodeSignalCode(code);
    if (desc.type !== expected) return { ok: false, message: wrongKind };
    return { ok: true, desc };
  } catch (error) {
    if (error instanceof SignalCodeError && error.reason === 'unsupported') {
      return {
        ok: false,
        message: 'Bu tarayıcı eşleme kodunu açamıyor. Tarayıcıyı güncelleyin ya da diğer cihazda kodu yeniden oluşturun.',
      };
    }
    return {
      ok: false,
      message:
        expected === 'offer'
          ? 'Tahta bağlantı kodu okunamadı. Kodun tamamını kopyalayın ya da QR kodu yeniden okutun.'
          : 'Tablet yanıt kodu okunamadı. Kodun tamamını kopyalayın ya da QR kodu yeniden okutun.',
    };
  }
}

function waitForIceGathering(pc: RTCPeerConnection, timeoutMs = 1800): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      pc.removeEventListener('icegatheringstatechange', onChange);
      resolve();
    }, timeoutMs);
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') {
        window.clearTimeout(timer);
        pc.removeEventListener('icegatheringstatechange', onChange);
        resolve();
      }
    };
    pc.addEventListener('icegatheringstatechange', onChange);
  });
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(blob);
  });
}

function base64ToBlobUrl(base64: string, mimeType: string): string {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const blob = new Blob([bytes], { type: mimeType });
  return URL.createObjectURL(blob);
}

export function useOfflineP2P(role: PeerRole) {
  const [state, setState] = useState<OfflineSessionState>(createDefaultOfflineState);
  const [p2pStatus, setP2pStatus] = useState<P2PStatus>('idle');
  const [localSignalCode, setLocalSignalCode] = useState<string>('');
  const [p2pError, setP2pError] = useState<string | null>(null);
  const [laser, setLaser] = useState<LaserPointer | null>(null);
  const [transferProgress, setTransferProgress] = useState<string | null>(null);

  const clientIdRef = useRef(`local-${role}-${Math.random().toString(36).slice(2, 8)}`);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const dcRef = useRef<RTCDataChannel | null>(null);
  const stateRef = useRef(state);
  // Filled in below, once sendBlobOverP2P exists; used when a channel opens.
  const pushOpenDocumentRef = useRef<(s: OfflineSessionState) => Promise<void>>(async () => {});
  stateRef.current = state;

  const undoStackRef = useRef<Record<number, Stroke[][]>>({});
  const redoStackRef = useRef<Record<number, Stroke[][]>>({});
  const [historyVersion, setHistoryVersion] = useState(0);

  // The whiteboard's pages, kept while a book is open.
  const notebookRef = useRef<Pick<OfflineSessionState, 'document' | 'currentPage' | 'strokesByPage'> | null>(null);

  const objectUrlsRef = useRef<string[]>([]);
  const incomingTransfersRef = useRef<
    Map<
      string,
      {
        meta: Extract<P2PMessage, { type: 'file:start' }>;
        chunks: string[];
      }
    >
  >(new Map());

  const registerObjectUrl = useCallback((url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  }, []);

  // Autosave whiteboard strokes locally in localStorage so offline drawings persist
  // (debounced: serialising every stroke on every pen move made long lessons laggy on iPad)
  useEffect(() => {
    if (state.document.kind !== 'whiteboard') return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            document: state.document,
            currentPage: state.currentPage,
            background: state.background,
            strokesByPage: state.strokesByPage,
          })
        );
      } catch {
        // Ignore quota errors
      }
    }, 800);
    return () => window.clearTimeout(timer);
  }, [state]);

  // Clear stale laser dot
  useEffect(() => {
    if (!laser) return;
    const t = window.setTimeout(() => {
      setLaser((prev) => (prev && Date.now() - prev.timestamp > 1600 ? null : prev));
    }, 1700);
    return () => window.clearTimeout(t);
  }, [laser]);

  const sendP2P = useCallback((msg: P2PMessage) => {
    const dc = dcRef.current;
    if (dc && dc.readyState === 'open') {
      dc.send(JSON.stringify(msg));
    }
  }, []);

  const handleIncomingMessage = useCallback(
    (raw: string) => {
      let msg: P2PMessage;
      try {
        msg = JSON.parse(raw) as P2PMessage;
      } catch {
        return;
      }

      switch (msg.type) {
        case 'full-state':
          setState(msg.state);
          break;

        case 'stroke:start':
          setState((prev) => {
            const list = prev.strokesByPage[msg.stroke.page] || [];
            if (list.some((s) => s.id === msg.stroke.id)) return prev;
            return {
              ...prev,
              strokesByPage: {
                ...prev.strokesByPage,
                [msg.stroke.page]: [...list, msg.stroke],
              },
            };
          });
          break;

        case 'stroke:points':
          setState((prev) => {
            const list = prev.strokesByPage[msg.page];
            if (!list) return prev;
            const next = list.map((s) => {
              if (s.id !== msg.strokeId) return s;
              if (s.tool === 'pen' || s.tool === 'highlighter') {
                return { ...s, points: [...s.points, ...msg.points] };
              }
              const first = s.points[0] || msg.points[0];
              const last = msg.points[msg.points.length - 1];
              return { ...s, points: [first, last] };
            });
            return { ...prev, strokesByPage: { ...prev.strokesByPage, [msg.page]: next } };
          });
          break;

        case 'stroke:delete':
          setState((prev) => {
            const list = prev.strokesByPage[msg.page];
            if (!list) return prev;
            return {
              ...prev,
              strokesByPage: {
                ...prev.strokesByPage,
                [msg.page]: list.filter((s) => s.id !== msg.strokeId),
              },
            };
          });
          break;

        case 'page:replace-strokes':
          setState((prev) => ({
            ...prev,
            strokesByPage: { ...prev.strokesByPage, [msg.page]: msg.strokes },
          }));
          break;

        case 'page:change':
          setState((prev) => ({ ...prev, currentPage: msg.page }));
          setLaser(null);
          break;

        case 'bg:change':
          setState((prev) => ({ ...prev, background: msg.background }));
          break;

        case 'viewport:update':
          setState((prev) => ({ ...prev, viewport: msg.viewport }));
          break;

        case 'board-draw:toggle':
          setState((prev) => ({ ...prev, boardCanDraw: msg.enabled }));
          break;

        case 'laser:move':
          setLaser({
            x: msg.x,
            y: msg.y,
            page: msg.page,
            color: msg.color,
            senderId: 'remote',
            timestamp: Date.now(),
          });
          break;

        case 'laser:end':
          setLaser(null);
          break;

        case 'doc:meta':
          setState((prev) => ({
            ...prev,
            document: msg.document,
            currentPage: msg.currentPage,
            strokesByPage: msg.preserveStrokes ? prev.strokesByPage : { 1: [] },
            viewport: { ...prev.viewport, zoom: 1, panX: 0, panY: 0 },
          }));
          break;

        case 'doc:sync':
          setState((prev) =>
            prev.document.id === msg.docId
              ? {
                  ...prev,
                  document: { ...prev.document, pageCount: Math.max(prev.document.pageCount, msg.pageCount) },
                  currentPage: msg.currentPage,
                  strokesByPage: msg.strokesByPage,
                }
              : prev
          );
          break;

        case 'file:start':
          incomingTransfersRef.current.set(msg.transferId, {
            meta: msg,
            chunks: new Array<string>(msg.totalChunks),
          });
          setTransferProgress(`${msg.bookName} alınıyor...`);
          break;

        case 'file:chunk': {
          const t = incomingTransfersRef.current.get(msg.transferId);
          if (t) {
            t.chunks[msg.index] = msg.data;
          }
          break;
        }

        case 'file:end': {
          const t = incomingTransfersRef.current.get(msg.transferId);
          incomingTransfersRef.current.delete(msg.transferId);
          setTransferProgress(null);
          if (!t) break;

          const joined = t.chunks.join('');
          const blobUrl = registerObjectUrl(base64ToBlobUrl(joined, t.meta.mimeType));

          if (t.meta.isPdf) {
            setState((prev) => ({
              ...prev,
              document: {
                id: t.meta.docId,
                kind: 'pdf',
                name: t.meta.bookName,
                pageCount: t.meta.totalPages,
                aspectRatio: t.meta.aspectRatio,
                fileUrl: blobUrl,
                mimeType: t.meta.mimeType,
              },
              currentPage: 1,
              strokesByPage: { 1: [] },
              viewport: { ...prev.viewport, zoom: 1, panX: 0, panY: 0 },
            }));
          } else {
            setState((prev) => {
              const existingUrls =
                prev.document.id === t.meta.docId && Array.isArray(prev.document.pageUrls)
                  ? [...prev.document.pageUrls]
                  : [];
              const pageIdx = t.meta.pageIndex ?? existingUrls.length;
              existingUrls[pageIdx] = blobUrl;
              const pageCount = Math.max(t.meta.totalPages, existingUrls.length);
              return {
                ...prev,
                document: {
                  id: t.meta.docId,
                  kind: 'gallery',
                  name: t.meta.bookName,
                  pageCount,
                  pageUrls: existingUrls,
                  aspectRatio: t.meta.aspectRatio,
                },
                // Keep the page the teacher is on while the remaining pages arrive.
                currentPage: t.meta.append
                  ? pageCount
                  : prev.document.id === t.meta.docId
                    ? prev.currentPage
                    : 1,
                strokesByPage:
                  prev.document.id === t.meta.docId ? prev.strokesByPage : { 1: [] },
              };
            });
          }
          break;
        }
      }
    },
    [registerObjectUrl]
  );

  const attachDataChannel = useCallback(
    (dc: RTCDataChannel) => {
      dcRef.current = dc;
      dc.onopen = () => {
        setP2pStatus('connected');
        setP2pError(null);
        // Tablet pushes what it currently shows on connect
        if (role === 'tablet') {
          const s = stateRef.current;
          if (s.document.kind === 'whiteboard' || s.document.kind === 'sample-book') {
            dc.send(JSON.stringify({ type: 'full-state', state: s } satisfies P2PMessage));
          } else {
            // A PDF or book opened before pairing lives in blob: URLs on this device; send the files.
            void pushOpenDocumentRef.current(s);
          }
        }
      };
      dc.onmessage = (event) => {
        if (typeof event.data === 'string') {
          handleIncomingMessage(event.data);
        }
      };
      dc.onclose = () => {
        // An old channel closing after a re-pair must not wipe the new one.
        if (dcRef.current !== dc) return;
        setP2pStatus('idle');
        dcRef.current = null;
        // A transfer cut off mid-way would otherwise leave "alınıyor..." on screen forever.
        incomingTransfersRef.current.clear();
        setTransferProgress(null);
      };
    },
    [handleIncomingMessage, role]
  );

  const disconnectP2P = useCallback(() => {
    dcRef.current?.close();
    dcRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    setP2pStatus('idle');
    setLocalSignalCode('');
    setP2pError(null);
  }, []);

  const clearP2pError = useCallback(() => setP2pError(null), []);

  const watchConnection = useCallback((pc: RTCPeerConnection) => {
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      if (pc.connectionState === 'failed') {
        setP2pStatus('error');
        setP2pError(LAN_UNREACHABLE_MESSAGE);
      }
    };
  }, []);

  // Step 1 (Host - usually Smartboard): create local LAN WebRTC offer with zero internet
  const createLocalOffer = useCallback(async () => {
    disconnectP2P();
    setP2pStatus('gathering');
    setP2pError(null);
    try {
      const pc = new RTCPeerConnection({ iceServers: [] });
      pcRef.current = pc;
      watchConnection(pc);
      const dc = pc.createDataChannel('tahtabag-offline', { ordered: true });
      attachDataChannel(dc);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitForIceGathering(pc);

      if (!pc.localDescription) {
        throw new Error('Yerel bağlantı kodu oluşturulamadı.');
      }
      const token = await encodeSignalCode({
        type: pc.localDescription.type === 'offer' ? 'offer' : 'answer',
        sdp: pc.localDescription.sdp || '',
      });
      setLocalSignalCode(token);
      setP2pStatus('waiting-answer');
      return token;
    } catch {
      setP2pStatus('error');
      setP2pError('Yerel ağ eşleştirme kodu oluşturulamadı. Tarayıcı WebRTC desteğini kontrol edin.');
      return null;
    }
  }, [attachDataChannel, disconnectP2P, watchConnection]);

  // Step 2 (Joiner - usually Tablet): accept Smartboard offer and generate Answer code
  const acceptOfferAndCreateAnswer = useCallback(
    async (offerToken: string) => {
      disconnectP2P();
      const offer = await readSignalCode(offerToken, 'offer');
      if (!offer.ok) {
        setP2pError(offer.message);
        return null;
      }

      setP2pStatus('gathering');
      setP2pError(null);
      try {
        const pc = new RTCPeerConnection({ iceServers: [] });
        pcRef.current = pc;
        watchConnection(pc);
        pc.ondatachannel = (event) => {
          attachDataChannel(event.channel);
        };

        await pc.setRemoteDescription(offer.desc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        await waitForIceGathering(pc);

        if (!pc.localDescription) {
          throw new Error('Yanıt kodu oluşturulamadı.');
        }
        const token = await encodeSignalCode({
        type: pc.localDescription.type === 'offer' ? 'offer' : 'answer',
        sdp: pc.localDescription.sdp || '',
      });
        setLocalSignalCode(token);
        setP2pStatus('connecting');
        return token;
      } catch {
        setP2pStatus('error');
        setP2pError('Bağlantı yanıtı oluşturulamadı. İki cihazın aynı Wi-Fi veya erişim noktasında olduğundan emin olun.');
        return null;
      }
    },
    [attachDataChannel, disconnectP2P, watchConnection]
  );

  // Step 3 (Host - Smartboard): paste Tablet Answer code to complete direct LAN link
  const acceptLocalAnswer = useCallback(async (answerToken: string) => {
    const pc = pcRef.current;
    if (!pc) {
      setP2pError('Önce tahta bağlantı kodunu oluşturun.');
      return false;
    }
    const answer = await readSignalCode(answerToken, 'answer');
    if (!answer.ok) {
      setP2pError(answer.message);
      return false;
    }
    try {
      setP2pStatus('connecting');
      setP2pError(null);
      await pc.setRemoteDescription(answer.desc);
      // If the devices can't reach each other, say so instead of "connecting" forever.
      window.setTimeout(() => {
        if (pcRef.current === pc && pc.connectionState !== 'connected') {
          setP2pStatus('error');
          setP2pError(LAN_UNREACHABLE_MESSAGE);
        }
      }, 25000);
      return true;
    } catch {
      setP2pStatus('error');
      setP2pError('Tablet yanıt kodu eşleştirilemedi. Yeni bir kod oluşturup tekrar deneyin.');
      return false;
    }
  }, []);

  // Send a local Blob (PDF or Image) directly to peer over WebRTC DataChannel
  const sendBlobOverP2P = useCallback(
    async (
      blob: Blob,
      options: {
        docId: string;
        bookName: string;
        totalPages: number;
        aspectRatio: number;
        pageIndex?: number;
        isPdf?: boolean;
        append?: boolean;
      }
    ) => {
      const dc = dcRef.current;
      if (!dc || dc.readyState !== 'open') return;
      const base64 = await blobToBase64(blob);
      const totalChunks = Math.max(1, Math.ceil(base64.length / CHUNK_CHAR_SIZE));
      const transferId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

      setTransferProgress(`${options.bookName} tahtaya gönderiliyor...`);
      dc.send(
        JSON.stringify({
          type: 'file:start',
          transferId,
          mimeType: blob.type || (options.isPdf ? 'application/pdf' : 'image/jpeg'),
          totalChunks,
          docId: options.docId,
          pageIndex: options.pageIndex,
          isPdf: options.isPdf,
          bookName: options.bookName,
          totalPages: options.totalPages,
          aspectRatio: options.aspectRatio,
          append: options.append,
        } satisfies P2PMessage)
      );

      for (let i = 0; i < totalChunks; i++) {
        // Gentle backpressure so DataChannel never overflows on large PDFs
        while (dc.bufferedAmount > 512 * 1024 && dc.readyState === 'open') {
          await new Promise((r) => window.setTimeout(r, 25));
        }
        if (dc.readyState !== 'open') break;
        const slice = base64.slice(i * CHUNK_CHAR_SIZE, (i + 1) * CHUNK_CHAR_SIZE);
        dc.send(
          JSON.stringify({
            type: 'file:chunk',
            transferId,
            index: i,
            data: slice,
          } satisfies P2PMessage)
        );
      }

      if (dc.readyState === 'open') {
        dc.send(JSON.stringify({ type: 'file:end', transferId } satisfies P2PMessage));
      }
      setTransferProgress(null);
    },
    []
  );

  // The board starts a received document empty on page 1, so tell it what the tablet shows now:
  // pages turned and ink drawn before pairing or while the files were on their way.
  const syncOpenDocument = useCallback(
    (docId: string) => {
      const s = stateRef.current;
      if (s.document.id !== docId) return;
      sendP2P({
        type: 'doc:sync',
        docId,
        pageCount: s.document.pageCount,
        currentPage: s.currentPage,
        strokesByPage: s.strokesByPage,
      });
      sendP2P({ type: 'viewport:update', viewport: s.viewport });
    },
    [sendP2P]
  );

  pushOpenDocumentRef.current = async (s: OfflineSessionState) => {
    const doc = s.document;
    try {
      if (doc.kind === 'pdf' && doc.fileUrl) {
        const blob = await (await fetch(doc.fileUrl)).blob();
        await sendBlobOverP2P(blob, {
          docId: doc.id,
          bookName: doc.name,
          totalPages: doc.pageCount,
          aspectRatio: doc.aspectRatio,
          isPdf: true,
        });
      } else if ((doc.kind === 'gallery' || doc.kind === 'image') && (doc.pageUrls?.length || doc.fileUrl)) {
        const urls = doc.pageUrls?.length ? doc.pageUrls : [doc.fileUrl as string];
        for (let i = 0; i < urls.length; i++) {
          const blob = await (await fetch(urls[i])).blob();
          await sendBlobOverP2P(blob, {
            docId: doc.id,
            bookName: doc.name,
            totalPages: urls.length,
            aspectRatio: doc.pageAspectRatios?.[i + 1] || doc.aspectRatio,
            pageIndex: i,
          });
        }
      }
      syncOpenDocument(doc.id);
      sendP2P({ type: 'board-draw:toggle', enabled: s.boardCanDraw });
    } catch {
      setP2pError('Açık belge tahtaya gönderilemedi. Belgeyi yeniden seçebilirsiniz.');
    }
  };

  // Local + P2P state mutation methods
  const pushUndo = useCallback((page: number, strokes: Stroke[]) => {
    const stack = undoStackRef.current[page] || [];
    undoStackRef.current[page] = [...stack.slice(-29), strokes];
    redoStackRef.current[page] = [];
    setHistoryVersion((v) => v + 1);
  }, []);

  const startStroke = useCallback(
    (stroke: Stroke) => {
      setState((prev) => {
        const list = prev.strokesByPage[stroke.page] || [];
        pushUndo(stroke.page, list);
        return {
          ...prev,
          strokesByPage: { ...prev.strokesByPage, [stroke.page]: [...list, stroke] },
        };
      });
      sendP2P({ type: 'stroke:start', stroke });
    },
    [pushUndo, sendP2P]
  );

  const appendStrokePoints = useCallback(
    (strokeId: string, page: number, points: StrokePoint[]) => {
      if (points.length === 0) return;
      setState((prev) => {
        const list = prev.strokesByPage[page];
        if (!list) return prev;
        const next = list.map((s) => {
          if (s.id !== strokeId) return s;
          if (s.tool === 'pen' || s.tool === 'highlighter') {
            return { ...s, points: [...s.points, ...points] };
          }
          const first = s.points[0] || points[0];
          const last = points[points.length - 1];
          return { ...s, points: [first, last] };
        });
        return { ...prev, strokesByPage: { ...prev.strokesByPage, [page]: next } };
      });
      sendP2P({ type: 'stroke:points', strokeId, page, points });
    },
    [sendP2P]
  );

  const deleteStroke = useCallback(
    (strokeId: string, page: number) => {
      setState((prev) => {
        const list = prev.strokesByPage[page] || [];
        if (!list.some((s) => s.id === strokeId)) return prev;
        pushUndo(page, list);
        return {
          ...prev,
          strokesByPage: { ...prev.strokesByPage, [page]: list.filter((s) => s.id !== strokeId) },
        };
      });
      sendP2P({ type: 'stroke:delete', strokeId, page });
    },
    [pushUndo, sendP2P]
  );

  const undo = useCallback(() => {
    setState((prev) => {
      const page = prev.currentPage;
      const stack = undoStackRef.current[page] || [];
      if (stack.length === 0) return prev;
      const previous = stack[stack.length - 1];
      undoStackRef.current[page] = stack.slice(0, -1);
      redoStackRef.current[page] = [...(redoStackRef.current[page] || []), prev.strokesByPage[page] || []];
      setHistoryVersion((v) => v + 1);
      sendP2P({ type: 'page:replace-strokes', page, strokes: previous });
      return { ...prev, strokesByPage: { ...prev.strokesByPage, [page]: previous } };
    });
  }, [sendP2P]);

  const redo = useCallback(() => {
    setState((prev) => {
      const page = prev.currentPage;
      const stack = redoStackRef.current[page] || [];
      if (stack.length === 0) return prev;
      const next = stack[stack.length - 1];
      redoStackRef.current[page] = stack.slice(0, -1);
      undoStackRef.current[page] = [...(undoStackRef.current[page] || []), prev.strokesByPage[page] || []];
      setHistoryVersion((v) => v + 1);
      sendP2P({ type: 'page:replace-strokes', page, strokes: next });
      return { ...prev, strokesByPage: { ...prev.strokesByPage, [page]: next } };
    });
  }, [sendP2P]);

  const clearPage = useCallback(() => {
    setState((prev) => {
      const page = prev.currentPage;
      const current = prev.strokesByPage[page] || [];
      if (current.length === 0) return prev;
      pushUndo(page, current);
      sendP2P({ type: 'page:replace-strokes', page, strokes: [] });
      return { ...prev, strokesByPage: { ...prev.strokesByPage, [page]: [] } };
    });
  }, [pushUndo, sendP2P]);

  const changePage = useCallback(
    (page: number) => {
      setState((prev) => {
        const clamped = Math.min(prev.document.pageCount, Math.max(1, page));
        if (clamped === prev.currentPage) return prev;
        sendP2P({ type: 'page:change', page: clamped });
        return { ...prev, currentPage: clamped };
      });
    },
    [sendP2P]
  );

  const addWhiteboardPage = useCallback(() => {
    setState((prev) => {
      if (prev.document.kind !== 'whiteboard') return prev;
      const nextCount = Math.min(50, prev.document.pageCount + 1);
      const nextDoc = { ...prev.document, pageCount: nextCount };
      sendP2P({ type: 'doc:meta', document: nextDoc, currentPage: nextCount, preserveStrokes: true });
      return {
        ...prev,
        document: nextDoc,
        currentPage: nextCount,
        strokesByPage: { ...prev.strokesByPage, [nextCount]: prev.strokesByPage[nextCount] || [] },
      };
    });
  }, [sendP2P]);

  const setBackground = useCallback(
    (background: BoardBackground) => {
      setState((prev) => ({ ...prev, background }));
      sendP2P({ type: 'bg:change', background });
    },
    [sendP2P]
  );

  const updateViewport = useCallback(
    (viewport: ViewportState) => {
      setState((prev) => ({ ...prev, viewport }));
      sendP2P({ type: 'viewport:update', viewport });
    },
    [sendP2P]
  );

  const setLocalDocument = useCallback(
    (document: RoomDocument, preserveStrokes = false) => {
      const current = stateRef.current;
      if (!preserveStrokes) {
        // Opening the whiteboard while it is already open must not wipe the notes on it.
        if (document.kind === 'whiteboard' && current.document.kind === 'whiteboard') return;
        if (current.document.kind === 'whiteboard') {
          notebookRef.current = {
            document: current.document,
            currentPage: current.currentPage,
            strokesByPage: current.strokesByPage,
          };
        } else if (document.kind === 'whiteboard' && notebookRef.current) {
          // Back from a book: the notes come back as they were left.
          const restored: OfflineSessionState = {
            ...current,
            ...notebookRef.current,
            viewport: { ...current.viewport, zoom: 1, panX: 0, panY: 0 },
          };
          notebookRef.current = null;
          undoStackRef.current = {};
          redoStackRef.current = {};
          setHistoryVersion((v) => v + 1);
          setState(restored);
          sendP2P({ type: 'full-state', state: restored });
          return;
        }
        undoStackRef.current = {};
        redoStackRef.current = {};
        setHistoryVersion((v) => v + 1);
      }
      setState((prev) => ({
        ...prev,
        document,
        currentPage: preserveStrokes ? Math.min(prev.currentPage, document.pageCount) : 1,
        strokesByPage: preserveStrokes ? prev.strokesByPage : { 1: [] },
        viewport: preserveStrokes ? prev.viewport : { ...prev.viewport, zoom: 1, panX: 0, panY: 0 },
      }));
      if (document.kind === 'whiteboard' || document.kind === 'sample-book') {
        sendP2P({ type: 'doc:meta', document, currentPage: 1, preserveStrokes });
      }
    },
    [sendP2P]
  );

  const updatePageAspect = useCallback((page: number, aspectRatio: number) => {
    setState((prev) => {
      const existing = prev.document.pageAspectRatios?.[page];
      if (existing && Math.abs(existing - aspectRatio) < 0.01) return prev;
      return {
        ...prev,
        document: {
          ...prev.document,
          aspectRatio: page === prev.currentPage ? aspectRatio : prev.document.aspectRatio,
          pageAspectRatios: { ...(prev.document.pageAspectRatios || {}), [page]: aspectRatio },
        },
      };
    });
  }, []);

  const emitLaser = useCallback(
    (x: number, y: number, page: number, color: string) => {
      setLaser({ x, y, page, color, senderId: clientIdRef.current, timestamp: Date.now() });
      sendP2P({ type: 'laser:move', x, y, page, color });
    },
    [sendP2P]
  );

  const clearLaser = useCallback(() => {
    setLaser(null);
    sendP2P({ type: 'laser:end' });
  }, [sendP2P]);

  // Cleanup connections and Blob URLs on unmount
  useEffect(() => {
    return () => {
      dcRef.current?.close();
      pcRef.current?.close();
      for (const url of objectUrlsRef.current) {
        URL.revokeObjectURL(url);
      }
    };
  }, []);

  const canUndo = historyVersion >= 0 && (undoStackRef.current[state.currentPage]?.length ?? 0) > 0;
  const canRedo = historyVersion >= 0 && (redoStackRef.current[state.currentPage]?.length ?? 0) > 0;

  return {
    clientId: clientIdRef.current,
    state,
    p2pStatus,
    localSignalCode,
    p2pError,
    clearP2pError,
    laser,
    transferProgress,
    canUndo,
    canRedo,
    registerObjectUrl,
    createLocalOffer,
    acceptOfferAndCreateAnswer,
    acceptLocalAnswer,
    disconnectP2P,
    sendBlobOverP2P,
    syncOpenDocument,
    startStroke,
    appendStrokePoints,
    deleteStroke,
    undo,
    redo,
    clearPage,
    changePage,
    addWhiteboardPage,
    setBackground,
    updateViewport,
    setLocalDocument,
    updatePageAspect,
    emitLaser,
    clearLaser,
  };
}
