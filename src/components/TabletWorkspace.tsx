import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Camera,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardPaste,
  Download,
  Eraser,
  FileUp,
  Hand,
  Highlighter,
  Lock,
  Minus,
  Monitor,
  MonitorDown,
  MonitorOff,
  MousePointerClick,
  PenLine,
  Plus,
  QrCode,
  Redo2,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Unlock,
  Upload,
  Video,
  VideoOff,
} from 'lucide-react';
import { useRoomSync } from '../hooks/useRoomSync';
import { useWebRtcMirror } from '../hooks/useWebRtcMirror';
import { tabletLabel } from '../lib/deviceLabel';
import type { BoardBackground, DrawTool, RoomDocument, RtcSignalPayload } from '../types/sync';
import { AccessGate, AccessRequests, DeviceList } from './AccessPanels';
import { formatRoomCode, PairingModal } from './PairingModal';
import { SynchronizedStage } from './SynchronizedStage';
import { ZBookModal } from './ZBookModal';

const MAX_DOCUMENT_PAGES = 2000;
const DEVICE_LABEL = tabletLabel();

interface TabletWorkspaceProps {
  roomCode: string;
  compact?: boolean;
  onExit?: () => void;
}

const PEN_COLORS = [
  { hex: '#0F172A', label: 'Siyah' },
  { hex: '#DC2626', label: 'Kırmızı' },
  { hex: '#0284C7', label: 'Mavi' },
  { hex: '#059669', label: 'Yeşil' },
  { hex: '#D97706', label: 'Turuncu' },
  { hex: '#FFFFFF', label: 'Beyaz' },
];

const HIGHLIGHT_COLORS = [
  { hex: '#FACC15', label: 'Sarı Fosforlu' },
  { hex: '#4ADE80', label: 'Yeşil Fosforlu' },
  { hex: '#38BDF8', label: 'Mavi Fosforlu' },
  { hex: '#FB7185', label: 'Pembe Fosforlu' },
];

const STROKE_WIDTHS = [
  { value: 0.0022, label: 'İnce', dotSize: 6 },
  { value: 0.0042, label: 'Orta', dotSize: 10 },
  { value: 0.0075, label: 'Kalın', dotSize: 14 },
];

const BOARD_BACKGROUNDS: { id: BoardBackground; label: string }[] = [
  { id: 'white', label: 'Beyaz' },
  { id: 'grid', label: 'Kareli' },
  { id: 'lined', label: 'Çizgili' },
  { id: 'dotted', label: 'Noktalı' },
  { id: 'chalkboard', label: 'Kara Tahta' },
];

export function TabletWorkspace({ roomCode, compact = false, onExit }: TabletWorkspaceProps) {
  const [tool, setTool] = useState<DrawTool>('pen');
  const [penColor, setPenColor] = useState('#0F172A');
  const [highlightColor, setHighlightColor] = useState('#FACC15');
  const [strokeWidth, setStrokeWidth] = useState(0.0042);
  const [pencilOnly, setPencilOnly] = useState(false);
  const [showPairing, setShowPairing] = useState(false);
  const [showZBookModal, setShowZBookModal] = useState(false);
  const [webInteractMode, setWebInteractMode] = useState(false);
  const [showShapesMenu, setShowShapesMenu] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const dragCounterRef = useRef(0);
  const stageExportRef = useRef<(() => Promise<Blob | null>) | null>(null);
  const videoElementRef = useRef<HTMLVideoElement | null>(null);
  const rtcSignalHandlerRef = useRef<((senderId: string, signal: RtcSignalPayload) => Promise<void>) | null>(null);
  const rtcRequestHandlerRef = useRef<((senderId: string) => void) | null>(null);

  const supportsDisplayCapture =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const sync = useRoomSync({
    roomCode,
    role: 'tablet',
    deviceLabel: DEVICE_LABEL,
    onRtcSignal: (senderId, signal) => {
      rtcSignalHandlerRef.current?.(senderId, signal).catch((err) => {
        console.warn('WebRTC signal handling failed:', err);
      });
    },
    onRtcRequestOffer: (senderId) => rtcRequestHandlerRef.current?.(senderId),
  });

  const rtc = useWebRtcMirror({
    role: 'tablet',
    clientId: sync.clientId,
    peers: sync.roomState?.peers ?? [],
    screenShareActive: sync.roomState?.screenShareActive ?? false,
    screenShareSenderId: sync.roomState?.screenShareSenderId ?? null,
    sendMessage: sync.sendMessage,
    connectionStatus: sync.status,
  });

  rtcSignalHandlerRef.current = rtc.handleRtcSignal;
  rtcRequestHandlerRef.current = rtc.handleRtcRequestOffer;

  const activeColor = tool === 'highlighter' ? highlightColor : penColor;
  const boardCount = (sync.roomState?.peers ?? []).filter((p) => p.role === 'board').length;

  const showTempNotice = useCallback((message: string) => {
    setNotice(message);
    window.setTimeout(() => {
      setNotice((prev) => (prev === message ? null : prev));
    }, 4500);
  }, []);

  const measureImageAspect = useCallback((url: string) => {
    return new Promise<number>((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 4 / 3);
      img.onerror = () => resolve(4 / 3);
      img.src = url;
    });
  }, []);

  const handleUploadArchive = useCallback(
    async (file: File) => {
      setUploading(true);
      try {
        if (rtc.localStream) rtc.stopLocalShare();
        const result = await sync.uploadZBookArchive(file);
        const firstAspect = result.pageUrls[0]
          ? await measureImageAspect(result.pageUrls[0])
          : 4 / 3;
        sync.setDocument({
          id: `zbook-archive-${Date.now()}`,
          kind: 'gallery',
          name: result.bookName,
          pageCount: result.pageCount,
          pageUrls: result.pageUrls,
          aspectRatio: firstAspect,
          pageAspectRatios: { 1: firstAspect },
        });
        showTempNotice(`${result.bookName} (${result.pageCount} sayfa) tahtaya aktarıldı.`);
      } catch (err) {
        showTempNotice(err instanceof Error ? err.message : 'Z-Kitap paketi yüklenemedi.');
      } finally {
        setUploading(false);
      }
    },
    [measureImageAspect, rtc, showTempNotice, sync]
  );

  const handleUploadMultipleImages = useCallback(
    async (files: File[]) => {
      const imageFiles = files
        .filter((f) => ['image/png', 'image/jpeg', 'image/webp'].includes(f.type))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
      if (imageFiles.length === 0) {
        showTempNotice('Lütfen PNG, JPG veya WEBP görselleri seçin.');
        return;
      }

      setUploading(true);
      try {
        if (rtc.localStream) rtc.stopLocalShare();
        const uploadedUrls: string[] = [];
        for (const f of imageFiles.slice(0, 60)) {
          const uploaded = await sync.uploadFileToRoom(f, f.name, f.type);
          uploadedUrls.push(uploaded.fileUrl);
        }
        const firstAspect = uploadedUrls[0] ? await measureImageAspect(uploadedUrls[0]) : 4 / 3;
        sync.setDocument({
          id: `zbook-gallery-${Date.now()}`,
          kind: 'gallery',
          name:
            uploadedUrls.length === 1
              ? imageFiles[0].name
              : `Z-Kitap Sayfaları (${uploadedUrls.length} sayfa)`,
          pageCount: uploadedUrls.length,
          pageUrls: uploadedUrls,
          aspectRatio: firstAspect,
          pageAspectRatios: { 1: firstAspect },
        });
        showTempNotice(`${uploadedUrls.length} sayfa tahtaya aktarıldı.`);
      } catch (err) {
        showTempNotice(err instanceof Error ? err.message : 'Sayfalar yüklenemedi.');
      } finally {
        setUploading(false);
      }
    },
    [measureImageAspect, rtc, showTempNotice, sync]
  );

  const handleAppendImageBlob = useCallback(
    async (blob: Blob, label: string) => {
      setUploading(true);
      try {
        if (rtc.localStream) rtc.stopLocalShare();
        const mime =
          blob.type === 'image/png' || blob.type === 'image/webp' ? blob.type : 'image/jpeg';
        const uploaded = await sync.uploadFileToRoom(blob, label, mime);
        const aspect = await measureImageAspect(uploaded.fileUrl);
        sync.appendPageToDocument(uploaded.fileUrl, aspect, 'Z-Kitap Sayfaları');
        showTempNotice('Z-Kitap sayfası desteye eklendi ve tahtaya yansıtıldı.');
      } catch (err) {
        showTempNotice(err instanceof Error ? err.message : 'Sayfa eklenemedi.');
      } finally {
        setUploading(false);
      }
    },
    [measureImageAspect, rtc, showTempNotice, sync]
  );

  const handlePasteFromClipboard = useCallback(async () => {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      showTempNotice(
        'Tarayıcınız düğmeden pano okumayı desteklemiyor; klavyeden ⌘V / Ctrl+V ile yapıştırabilirsiniz.'
      );
      return;
    }
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) =>
          ['image/png', 'image/jpeg', 'image/webp'].includes(t)
        );
        if (imgType) {
          const blob = await item.getType(imgType);
          await handleAppendImageBlob(blob, `zkitap-${Date.now()}.png`);
          return;
        }
      }
      showTempNotice('Panoda kopyalanmış bir sayfa görseli bulunamadı.');
    } catch {
      showTempNotice('Pano izni alınamadı; ekran görüntüsünü ⌘V / Ctrl+V ile de yapıştırabilirsiniz.');
    }
  }, [handleAppendImageBlob, showTempNotice]);

  // Support instant Cmd+V / Ctrl+V screenshot pasting from native iPad Z-Kitap apps
  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const items = event.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            event.preventDefault();
            void handleAppendImageBlob(file, file.name || `zkitap-${Date.now()}.png`);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [handleAppendImageBlob]);

  const handleOpenWebZBook = useCallback(
    (url: string, title: string) => {
      if (rtc.localStream) rtc.stopLocalShare();
      setWebInteractMode(false);
      sync.setDocument({
        id: `web-zbook-${Date.now()}`,
        kind: 'web-zbook',
        name: title || 'Web Z-Kitap',
        pageCount: 1,
        aspectRatio: 16 / 10,
        webUrl: url,
      });
      showTempNotice('Web Z-Kitap tahtada açıldı. Üstten "Z-Kitabı Kullan" veya "Üzerine Çiz" seçebilirsiniz.');
    },
    [rtc, showTempNotice, sync]
  );

  const handleIncomingFiles = useCallback(
    async (files: File[], appendSingleImage = false) => {
      if (files.length === 0) return;

      if (files.length > 1) {
        await handleUploadMultipleImages(files);
        return;
      }

      const file = files[0];
      const lowerName = file.name.toLowerCase();

      if (lowerName.endsWith('.zip') || lowerName.endsWith('.cbz') || lowerName.endsWith('.epub')) {
        await handleUploadArchive(file);
        return;
      }

      const validTypes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
      const mime = file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : '');
      if (!validTypes.includes(mime)) {
        showTempNotice('PDF, ZIP/EPUB/CBZ Z-Kitap paketi veya PNG/JPG görsel seçebilirsiniz.');
        return;
      }

      if (appendSingleImage && mime !== 'application/pdf') {
        await handleAppendImageBlob(file, file.name || `sayfa-${Date.now()}.jpg`);
        return;
      }

      setUploading(true);
      try {
        if (rtc.localStream) rtc.stopLocalShare();

        const uploaded = await sync.uploadFileToRoom(file, file.name, mime);

        if (mime === 'application/pdf') {
          const doc: RoomDocument = {
            id: uploaded.fileId,
            kind: 'pdf',
            name: uploaded.fileName.replace(/\.pdf$/i, ''),
            pageCount: 1,
            aspectRatio: 0.707,
            fileUrl: uploaded.fileUrl,
            mimeType: uploaded.mimeType,
          };
          sync.setDocument(doc);
          showTempNotice('PDF kitap tahtaya aktarıldı.');
        } else {
          const imgAspect = await measureImageAspect(uploaded.fileUrl);

          const doc: RoomDocument = {
            id: uploaded.fileId,
            kind: 'image',
            name: uploaded.fileName,
            pageCount: 1,
            aspectRatio: imgAspect,
            fileUrl: uploaded.fileUrl,
            mimeType: uploaded.mimeType,
          };
          sync.setDocument(doc);
          showTempNotice('Görsel sayfa tahtaya yansıtıldı.');
        }
      } catch (err) {
        showTempNotice(err instanceof Error ? err.message : 'Dosya yüklenemedi.');
      } finally {
        setUploading(false);
      }
    },
    [handleAppendImageBlob, handleUploadArchive, handleUploadMultipleImages, measureImageAspect, rtc, showTempNotice, sync]
  );

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    await handleIncomingFiles(files, false);
  };

  const handleCameraCapture = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await handleAppendImageBlob(file, file.name || `kitap-sayfasi-${Date.now()}.jpg`);
  };

  const handleRequestBoardZBook = useCallback(() => {
    sync.requestBoardShare();
    showTempNotice(
      boardCount > 0
        ? 'Akıllı tahtaya Z-Kitap paylaşım isteği gönderildi.'
        : 'Önce akıllı tahtayı bu odaya bağlayın; bağlandığında Z-Kitap paylaşımı isteyebilirsiniz.'
    );
  }, [boardCount, showTempNotice, sync]);

  const handleDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFile(false);
    const files = e.dataTransfer.files ? Array.from(e.dataTransfer.files) : [];
    if (files.length > 0) {
      // Single dropped image appends cleanly to the active deck so teachers can drag multiple Z-Kitap pages in Split View
      void handleIncomingFiles(files, true);
    }
  };

  const handleOpenSampleBook = () => {
    if (rtc.localStream) rtc.stopLocalShare();
    sync.setDocument({
      id: 'sample-book-tr',
      kind: 'sample-book',
      name: 'Örnek Ders Kitabı (Fen & Matematik)',
      pageCount: 3,
      aspectRatio: 16 / 10,
    });
    showTempNotice('3 sayfalık örnek ders kitabı tahtada açıldı.');
  };

  const handleSwitchWhiteboard = () => {
    if (rtc.localStream) rtc.stopLocalShare();
    sync.setDocument({
      id: `whiteboard-${Date.now()}`,
      kind: 'whiteboard',
      name: 'Akıllı Tahta Defteri',
      pageCount: 1,
      aspectRatio: 16 / 10,
    });
  };

  const handleFreezeVideoFrame = async () => {
    const videoEl = videoElementRef.current;
    if (!videoEl || videoEl.videoWidth === 0 || videoEl.videoHeight === 0) {
      showTempNotice('Video görüntüsü henüz hazır değil.');
      return;
    }

    setUploading(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = videoEl.videoWidth;
      canvas.height = videoEl.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/jpeg', 0.92)
      );
      if (!blob) return;

      const uploaded = await sync.uploadFileToRoom(
        blob,
        `sayfa-${new Date().toLocaleTimeString('tr-TR').replace(/:/g, '-')}.jpg`,
        'image/jpeg'
      );

      if (rtc.localStream) rtc.stopLocalShare();
      sync.appendPageToDocument(
        uploaded.fileUrl,
        canvas.width / canvas.height,
        'Dondurulan Kitap Sayfaları'
      );
      showTempNotice('Kitap sayfası donduruldu; artık üzerine kalemle çizebilirsiniz.');
    } catch {
      showTempNotice('Kare dondurulurken hata oluştu.');
    } finally {
      setUploading(false);
    }
  };

  const handleDownloadPng = async () => {
    if (!stageExportRef.current) return;
    const blob = await stageExportRef.current();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tahtabag-sayfa-${sync.roomState?.currentPage ?? 1}.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePdfMetadata = useCallback(
    (info: { pageCount: number; aspectRatio: number }) => {
      if (!sync.roomState) return;
      const doc = sync.roomState.document;
      // The server caps documents at 2000 pages; compare against the same cap so we
      // don't keep re-sending the count for very long PDFs.
      const pageCount = Math.min(MAX_DOCUMENT_PAGES, info.pageCount);
      if (doc.kind === 'pdf' && doc.pageCount !== pageCount) {
        // Only correct the page count: re-setting the document would wipe early annotations.
        sync.sendMessage({ type: 'doc:pagecount', docId: doc.id, pageCount });
      }
      sync.updateDocumentAspect(sync.roomState.currentPage, info.aspectRatio);
    },
    [sync]
  );

  const state = sync.roomState;
  const currentStrokes = state ? state.strokesByPage[state.currentPage] || [] : [];
  const isShapeActive = tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse';
  const activePalette = tool === 'highlighter' ? HIGHLIGHT_COLORS : PEN_COLORS;
  const activeMediaStream = rtc.localStream || rtc.remoteStream;
  const activeMediaLabel = rtc.localStream
    ? rtc.activeMode === 'camera'
      ? 'Canlı Belge Kamerası'
      : 'Canlı Ekran Paylaşımı'
    : rtc.remoteStream
      ? 'Tahtadaki Z-Kitap (Canlı)'
      : undefined;

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex flex-col h-full w-full bg-[#EFF2F6] text-slate-900 overflow-hidden"
    >
      {/* Hidden file input for PDF, Z-Kitap ZIP/EPUB/CBZ archives, and multi-page screenshots */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="application/pdf,image/png,image/jpeg,image/webp,.zip,.cbz,.epub"
        onChange={(e) => void handleFileSelected(e)}
        className="hidden"
      />
      {/* Hidden native camera input for 1-tap crisp iPad book page snapshot */}
      <input
        ref={cameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={(e) => void handleCameraCapture(e)}
        className="hidden"
      />

      {isDraggingFile && (
        <div className="pointer-events-none absolute inset-0 z-50 bg-sky-600/15 backdrop-blur-[2px] flex items-center justify-center p-6">
          <div className="rounded-2xl bg-white border-2 border-dashed border-sky-600 shadow-2xl px-8 py-6 text-center max-w-md">
            <div className="w-12 h-12 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center mx-auto">
              <Upload className="w-6 h-6" />
            </div>
            <p className="mt-3 text-base font-semibold text-slate-900">
              Bırakın — Tahtaya Anında Yansısın
            </p>
            <p className="mt-1 text-xs text-slate-600">
              Ekran görüntüsü, PDF kitap veya Z-Kitap paketi (ZIP/EPUB) doğrudan sayfaya eklenir.
            </p>
          </div>
        </div>
      )}

      {/* Top Studio Header Bar */}
      <header
        className={`shrink-0 bg-white border-b border-slate-200 flex items-center justify-between gap-2 ${
          compact ? 'px-3 py-2' : 'px-4 py-2.5'
        } ${compact ? 'overflow-x-auto no-scrollbar' : 'flex-wrap'}`}
      >
        <div className="flex items-center gap-2.5 shrink-0">
          {onExit && (
            <button
              type="button"
              onClick={onExit}
              title="Ana sayfaya dön"
              className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="flex flex-col leading-tight">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 whitespace-nowrap">
              <span>{compact ? 'Tablet (Kalem)' : 'TahtaBağ · Tablet'}</span>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <span className="font-mono-tabular text-sky-700">{formatRoomCode(roomCode)}</span>
            </div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500 whitespace-nowrap">
              <span
                className={`inline-block w-2 h-2 rounded-full ${
                  sync.status === 'connected'
                    ? 'bg-emerald-500'
                    : sync.status === 'reconnecting'
                      ? 'bg-amber-500'
                      : 'bg-slate-400'
                }`}
              />
              <span>
                {sync.status === 'connected'
                  ? boardCount > 0
                    ? `${boardCount} akıllı tahta bağlı`
                    : 'Tahta bağlantısı bekleniyor'
                  : 'Bağlanıyor...'}
              </span>
            </div>
          </div>
        </div>

        {/* Center Document & Mirroring Actions */}
        <div className={`flex items-center gap-1.5 ${compact ? 'shrink-0' : 'order-last basis-full flex-wrap'}`}>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <FileUp className="w-4 h-4" />
            <span>{uploading ? 'Yükleniyor...' : 'PDF / Kitap Aç'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowZBookModal(true)}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
              state?.document.kind === 'web-zbook' || state?.document.kind === 'gallery'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-800 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <BookMarked className="w-4 h-4 text-sky-600" />
            <span>Z-Kitap Bağla</span>
          </button>

          <button
            type="button"
            onClick={handleOpenSampleBook}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
              state?.document.kind === 'sample-book' && !activeMediaStream
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Örnek Kitap</span>
          </button>

          <button
            type="button"
            onClick={handleSwitchWhiteboard}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
              state?.document.kind === 'whiteboard' && !activeMediaStream
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <PenLine className="w-4 h-4" />
            <span>Tahta</span>
          </button>

          {state?.document.kind === 'web-zbook' && !activeMediaStream && (
            <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 border border-slate-200 shrink-0">
              <button
                type="button"
                onClick={() => setWebInteractMode(false)}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                  !webInteractMode
                    ? 'bg-sky-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <PenLine className="w-3.5 h-3.5" />
                <span>Üzerine Çiz</span>
              </button>
              <button
                type="button"
                onClick={() => setWebInteractMode(true)}
                className={`min-h-[34px] px-2.5 rounded-md text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
                  webInteractMode
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <MousePointerClick className="w-3.5 h-3.5" />
                <span>Z-Kitabı Kullan</span>
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={uploading}
            onClick={() => void handlePasteFromClipboard()}
            title="Panoya kopyalanan Z-Kitap ekran görüntüsünü tek dokunuşla ekle"
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 border border-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            <ClipboardPaste className="w-4 h-4 text-sky-600" />
            <span>Yapıştır</span>
          </button>

          {!compact && (
            <>
              <button
                type="button"
                disabled={uploading}
                onClick={() => cameraInputRef.current?.click()}
                title="iPad kamerasıyla basılı kitap sayfası çekip anında tahtaya yansıt"
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-700 border border-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Camera className="w-4 h-4" />
                <span>Sayfa Çek</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  rtc.activeMode === 'camera' ? rtc.stopLocalShare() : void rtc.startCameraShare()
                }
                title="Tabletin kamerasını canlı olarak tahtaya yansıt"
                className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                  rtc.activeMode === 'camera'
                    ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {rtc.activeMode === 'camera' ? <VideoOff className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                <span>{rtc.activeMode === 'camera' ? 'Kamerayı Kapat' : 'Belge Kamerası'}</span>
              </button>

              {!activeMediaStream && (
                <button
                  type="button"
                  onClick={handleRequestBoardZBook}
                  title="Akıllı tahtada açık olan Z-Kitap penceresini iPad ekranınıza isteyin"
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <MonitorDown className="w-4 h-4 text-sky-600" />
                  <span>Tahtadan Z-Kitap Çek</span>
                </button>
              )}

              {(supportsDisplayCapture || rtc.activeMode === 'screen') && (
                <button
                  type="button"
                  onClick={() =>
                    rtc.activeMode === 'screen' ? rtc.stopLocalShare() : void rtc.startScreenShare()
                  }
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                    rtc.activeMode === 'screen'
                      ? 'bg-rose-600 text-white border-rose-600 hover:bg-rose-700'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {rtc.activeMode === 'screen' ? (
                    <MonitorOff className="w-4 h-4" />
                  ) : (
                    <Monitor className="w-4 h-4" />
                  )}
                  <span>{rtc.activeMode === 'screen' ? 'Paylaşımı Durdur' : 'Ekran Yansıt'}</span>
                </button>
              )}
            </>
          )}

          {activeMediaStream && (
            <>
              <button
                type="button"
                onClick={() => void handleFreezeVideoFrame()}
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                Kareyi Dondur ve Çiz
              </button>
              {currentStrokes.length > 0 && (
                <button
                  type="button"
                  onClick={sync.clearPage}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white hover:bg-rose-50 text-rose-600 border border-rose-200 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Çizimi Temizle</span>
                </button>
              )}
            </>
          )}
        </div>

        {/* Right Utility Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {!compact && state && (
            <button
              type="button"
              onClick={() => sync.toggleBoardCanDraw(!state.boardCanDraw)}
              title="Akıllı tahta üzerinden öğrencilerin de çizim yapmasına izin ver"
              className={`min-h-[40px] px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 border transition-colors ${
                state.boardCanDraw
                  ? 'bg-sky-50 text-sky-800 border-sky-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {state.boardCanDraw ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
              <span>{state.boardCanDraw ? 'Tahta Çizimi Açık' : 'Tahta Kilitli'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleDownloadPng()}
            title="Çizimli sayfayı PNG olarak indir"
            className="min-h-[40px] min-w-[40px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center transition-colors"
          >
            <Download className="w-4 h-4" />
          </button>

          {!compact && (
            <button
              type="button"
              onClick={() => setShowPairing(true)}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <QrCode className="w-4 h-4" />
              <span>Tahta Bağla</span>
            </button>
          )}
        </div>
      </header>

      {/* Inline contextual notices (RTC guidance / upload feedback) */}
      {(notice || rtc.rtcError || sync.errorMessage) && (
        <div className="shrink-0 bg-slate-900 text-white px-4 py-2 text-xs flex items-center justify-between gap-3">
          <span>{notice || rtc.rtcError || sync.errorMessage}</span>
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              rtc.clearRtcError();
            }}
            className="text-slate-300 hover:text-white underline shrink-0"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Main Interactive Stage */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        {state ? (
          <SynchronizedStage
            role="tablet"
            clientId={sync.clientId}
            document={state.document}
            currentPage={state.currentPage}
            background={state.background}
            strokes={currentStrokes}
            viewport={state.viewport}
            laser={sync.laser}
            interactive={true}
            tool={tool}
            color={activeColor}
            strokeWidth={strokeWidth}
            pencilOnly={pencilOnly}
            mediaStream={activeMediaStream}
            mediaMode={rtc.activeMode || state.screenShareMode}
            mediaLabel={activeMediaLabel}
            webInteractMode={webInteractMode}
            onStartStroke={sync.startStroke}
            onAppendPoints={sync.appendStrokePoints}
            onEndStroke={sync.endStroke}
            onDeleteStroke={sync.deleteStroke}
            onEmitLaser={sync.emitLaser}
            onClearLaser={sync.clearLaser}
            onViewportChange={sync.updateViewport}
            onPdfMetadata={handlePdfMetadata}
            onPageAspectChange={(ratio) => sync.updateDocumentAspect(state.currentPage, ratio)}
            stageExportRef={stageExportRef}
            videoElementRef={videoElementRef}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
            Oda bağlantısı kuruluyor...
          </div>
        )}
      </main>

      {/* Ergonomic Bottom Apple Pencil & Classroom Dock */}
      <footer className="shrink-0 bg-white border-t border-slate-200 px-3 py-2">
        <div className="flex items-center gap-2">
        {/* The tools scroll sideways on narrow tablets; page navigation always stays on screen. */}
        <div className="flex-1 min-w-0 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
          {/* Drawing Tools */}
          <div className="flex items-center gap-1 shrink-0">
            <ToolButton
              active={tool === 'pen'}
              label="Kalem"
              onClick={() => {
                setTool('pen');
                setShowShapesMenu(false);
              }}
            >
              <PenLine className="w-4 h-4" />
            </ToolButton>

            <ToolButton
              active={tool === 'highlighter'}
              label="Fosforlu"
              onClick={() => {
                setTool('highlighter');
                setShowShapesMenu(false);
              }}
            >
              <Highlighter className="w-4 h-4" />
            </ToolButton>

            <ToolButton
              active={tool === 'laser'}
              label="Lazer"
              onClick={() => {
                setTool('laser');
                setShowShapesMenu(false);
              }}
            >
              <Sparkles className="w-4 h-4" />
            </ToolButton>

            <div className="relative">
              <ToolButton
                active={isShapeActive}
                label="Şekil"
                onClick={() => setShowShapesMenu((v) => !v)}
              >
                {tool === 'line' ? (
                  <Minus className="w-4 h-4" />
                ) : tool === 'ellipse' ? (
                  <Circle className="w-4 h-4" />
                ) : tool === 'rect' ? (
                  <Square className="w-4 h-4" />
                ) : (
                  <ArrowUpRight className="w-4 h-4" />
                )}
              </ToolButton>

              {showShapesMenu && (
                <div className="fixed bottom-16 left-3 sm:left-28 z-40 flex items-center gap-1 rounded-xl bg-white border border-slate-200 shadow-lg p-1.5">
                  {(
                    [
                      { id: 'arrow', icon: ArrowUpRight, title: 'Ok' },
                      { id: 'line', icon: Minus, title: 'Düz Çizgi' },
                      { id: 'rect', icon: Square, title: 'Dikdörtgen' },
                      { id: 'ellipse', icon: Circle, title: 'Daire' },
                    ] as const
                  ).map(({ id, icon: Icon, title }) => (
                    <button
                      key={id}
                      type="button"
                      title={title}
                      onClick={() => {
                        setTool(id);
                        setShowShapesMenu(false);
                      }}
                      className={`min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center transition-colors ${
                        tool === id
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <ToolButton
              active={tool === 'eraser'}
              label="Silgi"
              onClick={() => {
                setTool('eraser');
                setShowShapesMenu(false);
              }}
            >
              <Eraser className="w-4 h-4" />
            </ToolButton>

            <ToolButton
              active={tool === 'pan'}
              label="Kaydır"
              onClick={() => {
                setTool('pan');
                setShowShapesMenu(false);
              }}
            >
              <Hand className="w-4 h-4" />
            </ToolButton>
          </div>

          <div className="h-6 w-px bg-slate-200 shrink-0" />

          {/* Color Palette & Stroke Size */}
          <div className="flex items-center gap-1.5 shrink-0">
            {activePalette.map((swatch) => {
              const selected = activeColor === swatch.hex;
              return (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  aria-label={swatch.label}
                  onClick={() =>
                    tool === 'highlighter'
                      ? setHighlightColor(swatch.hex)
                      : setPenColor(swatch.hex)
                  }
                  className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center transition-transform ${
                    selected ? 'ring-2 ring-sky-600 ring-offset-1 scale-105' : 'hover:scale-105'
                  }`}
                >
                  <span
                    style={{ backgroundColor: swatch.hex }}
                    className="w-5 h-5 rounded-full border border-slate-300"
                  />
                </button>
              );
            })}

            <div className="h-5 w-px bg-slate-200 mx-1" />

            {STROKE_WIDTHS.map((w) => (
              <button
                key={w.label}
                type="button"
                title={`Kalınlık: ${w.label}`}
                aria-label={`Kalınlık ${w.label}`}
                onClick={() => setStrokeWidth(w.value)}
                className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center transition-colors ${
                  strokeWidth === w.value
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <span
                  style={{ width: w.dotSize, height: w.dotSize }}
                  className="rounded-full bg-current"
                />
              </button>
            ))}
          </div>

          <div className="h-6 w-px bg-slate-200 shrink-0" />

          {/* Apple Pencil Palm Rejection + Undo/Redo/Clear */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setPencilOnly((v) => !v)}
              title="Avuç içi reddetme: Açıkken sadece Apple Pencil ile çizilir, eliniz ekrana değse de çizmez"
              className={`min-h-[40px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                pencilOnly
                  ? 'bg-sky-600 text-white border-sky-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {pencilOnly ? 'Sadece Kalem' : 'Kalem + Dokunmatik'}
            </button>

            <button
              type="button"
              disabled={!sync.canUndo}
              onClick={sync.undo}
              title="Geri Al"
              className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35 transition-colors"
            >
              <Undo2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={!sync.canRedo}
              onClick={sync.redo}
              title="Yinele"
              className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35 transition-colors"
            >
              <Redo2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              disabled={currentStrokes.length === 0}
              onClick={sync.clearPage}
              title="Sayfadaki çizimleri temizle"
              className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 disabled:opacity-35 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>

          <div className="h-6 w-px bg-slate-200 shrink-0" />

          {/* Whiteboard Paper Style */}
          <div className="flex items-center gap-1.5 shrink-0">
            {state?.document.kind === 'whiteboard' && !rtc.localStream && !compact && (
              <div className="flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100">
                {BOARD_BACKGROUNDS.map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => {
                      sync.setBackground(bg.id);
                      if (bg.id === 'chalkboard' && penColor === '#0F172A') {
                        setPenColor('#FFFFFF');
                      } else if (bg.id !== 'chalkboard' && penColor === '#FFFFFF') {
                        setPenColor('#0F172A');
                      }
                    }}
                    className={`px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                      state.background === bg.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

            {state && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={state.currentPage <= 1}
                  onClick={() => sync.changePage(state.currentPage - 1)}
                  title="Önceki Sayfa"
                  className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono-tabular text-xs font-medium text-slate-700 px-1.5 whitespace-nowrap">
                  {state.currentPage} / {state.document.pageCount}
                </span>
                <button
                  type="button"
                  disabled={state.currentPage >= state.document.pageCount}
                  onClick={() => sync.changePage(state.currentPage + 1)}
                  title="Sonraki Sayfa"
                  className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                {state.document.kind === 'whiteboard' && (
                  <button
                    type="button"
                    onClick={sync.addWhiteboardPage}
                    title="Yeni boş sayfa ekle"
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-sky-700 hover:bg-sky-50"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>
            )}
        </div>
      </footer>

      {showPairing && (
        <PairingModal
          roomCode={roomCode}
          targetRole="board"
          pairToken={sync.pairToken}
          onClose={() => setShowPairing(false)}
          footer={
            <DeviceList
              devices={sync.trustedDevices}
              peers={sync.roomState?.peers ?? []}
              selfId={sync.clientId}
              isOwner={sync.isOwner}
              onRevoke={sync.revokeDevice}
            />
          }
        />
      )}

      {!compact && sync.access === 'granted' && (
        <AccessRequests
          requests={sync.pendingRequests}
          onDecide={sync.decideAccess}
          qrJoinNotice={sync.qrJoinNotice}
          onDismissNotice={sync.dismissQrJoinNotice}
          onRevoke={sync.revokeDevice}
        />
      )}

      <AccessGate
        access={sync.access}
        problem={sync.accessProblem}
        role="tablet"
        onRetry={sync.retryAccess}
        onExit={onExit}
      />

      {showZBookModal && (
        <ZBookModal
          roomCode={roomCode}
          snapKey={sync.snapKey}
          uploading={uploading}
          onClose={() => setShowZBookModal(false)}
          onOpenWebZBook={handleOpenWebZBook}
          onUploadArchive={handleUploadArchive}
          onUploadMultipleImages={handleUploadMultipleImages}
          onPasteFromClipboard={handlePasteFromClipboard}
          onRequestBoardShare={handleRequestBoardZBook}
        />
      )}
    </div>
  );
}

interface ToolButtonProps {
  active: boolean;
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}

function ToolButton({ active, label, onClick, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={label}
      className={`min-h-[42px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
        active
          ? 'bg-sky-600 text-white'
          : 'text-slate-700 hover:bg-slate-100'
      }`}
    >
      {children}
      <span className="hidden xl:inline">{label}</span>
    </button>
  );
}
