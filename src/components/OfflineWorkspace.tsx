import React, { useCallback, useEffect, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  ArrowLeft,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  Circle,
  Camera,
  Copy,
  Download,
  Eraser,
  FileUp,
  Hand,
  Highlighter,
  Link2,
  Minus,
  PenLine,
  Plus,
  Redo2,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Unlink,
  WifiOff,
  X,
} from 'lucide-react';
import { useOfflineP2P } from '../hooks/useOfflineP2P';
import { useEscape } from '../hooks/useEscape';
import type { BoardBackground, DrawTool, PeerRole } from '../types/sync';
import { SynchronizedStage } from './SynchronizedStage';
import { SignalQrCode, SignalQrScanner } from './SignalQr';

interface OfflineWorkspaceProps {
  initialRole: PeerRole;
  onExit: () => void;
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

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

export function OfflineWorkspace({ initialRole, onExit }: OfflineWorkspaceProps) {
  const [role] = useState<PeerRole>(initialRole);
  const p2p = useOfflineP2P(role);

  const [tool, setTool] = useState<DrawTool>('pen');
  const [penColor, setPenColor] = useState('#0F172A');
  const [highlightColor, setHighlightColor] = useState('#FACC15');
  const [strokeWidth, setStrokeWidth] = useState(0.0042);
  const [pencilOnly, setPencilOnly] = useState(false);
  const [showShapesMenu, setShowShapesMenu] = useState(false);
  const [showLanModal, setShowLanModal] = useState(initialRole === 'board');
  const [remoteCodeInput, setRemoteCodeInput] = useState('');
  const [copiedCode, setCopiedCode] = useState(false);
  const [scanTarget, setScanTarget] = useState<'offer' | 'answer' | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingFile, setLoadingFile] = useState(false);

  useEscape(() => setShowLanModal(false), showLanModal);
  // Paired: the window has nothing left to do and would only cover the page.
  useEffect(() => {
    if (p2p.p2pStatus === 'connected') setShowLanModal(false);
  }, [p2p.p2pStatus]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageExportRef = useRef<(() => Promise<Blob | null>) | null>(null);

  const showTempNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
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

  // Open local PDF, Images, or ZIP/EPUB/CBZ Z-Kitap 100% locally in-browser (ZERO internet/server)
  const handleLocalFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;

    setLoadingFile(true);
    try {
      const first = files[0];
      const lower = first.name.toLowerCase();

      // Case 1: Local PDF
      if (files.length === 1 && (first.type === 'application/pdf' || lower.endsWith('.pdf'))) {
        const blobUrl = p2p.registerObjectUrl(URL.createObjectURL(first));
        const docId = `offline-pdf-${Date.now()}`;
        const bookName = first.name.replace(/\.pdf$/i, '');
        p2p.setLocalDocument({
          id: docId,
          kind: 'pdf',
          name: bookName,
          pageCount: 1,
          aspectRatio: 0.707,
          fileUrl: blobUrl,
          mimeType: 'application/pdf',
        });
        if (p2p.p2pStatus === 'connected') {
          await p2p.sendBlobOverP2P(first, {
            docId,
            bookName,
            totalPages: 1,
            aspectRatio: 0.707,
            isPdf: true,
          });
          p2p.syncOpenDocument(docId);
        }
        showTempNotice('PDF kitap çevrimdışı olarak açıldı.');
        return;
      }

      // Case 2: Local ZIP / EPUB / CBZ Z-Kitap archive unpacked client-side
      if (
        files.length === 1 &&
        (lower.endsWith('.zip') || lower.endsWith('.cbz') || lower.endsWith('.epub'))
      ) {
        const zip = await JSZip.loadAsync(first);
        const entries: Array<{ path: string; mime: string; entry: JSZip.JSZipObject }> = [];
        for (const [entryPath, entry] of Object.entries(zip.files)) {
          if (entry.dir || entryPath.includes('__MACOSX/')) continue;
          const base = entryPath.split('/').pop() || '';
          if (base.startsWith('.')) continue;
          const ext = base.split('.').pop()?.toLowerCase() || '';
          const mime = IMAGE_MIME_BY_EXT[ext];
          if (!mime) continue;
          entries.push({ path: entryPath, mime, entry });
        }

        if (entries.length === 0) {
          showTempNotice('Bu Z-Kitap paketinde görsel sayfa bulunamadı.');
          return;
        }

        entries.sort((a, b) =>
          a.path.localeCompare(b.path, undefined, { numeric: true, sensitivity: 'base' })
        );

        const limited = entries.slice(0, 80);
        const urls: string[] = [];
        const blobs: Blob[] = [];
        for (const item of limited) {
          const rawBlob = await item.entry.async('blob');
          const typed = new Blob([rawBlob], { type: item.mime });
          blobs.push(typed);
          urls.push(p2p.registerObjectUrl(URL.createObjectURL(typed)));
        }

        const firstAspect = await measureImageAspect(urls[0]);
        const docId = `offline-zbook-${Date.now()}`;
        const bookName = first.name.replace(/\.(zip|cbz|epub)$/i, '') || 'Z-Kitap';
        p2p.setLocalDocument({
          id: docId,
          kind: 'gallery',
          name: bookName,
          pageCount: urls.length,
          pageUrls: urls,
          aspectRatio: firstAspect,
          pageAspectRatios: { 1: firstAspect },
        });

        if (p2p.p2pStatus === 'connected') {
          for (let i = 0; i < blobs.length; i++) {
            await p2p.sendBlobOverP2P(blobs[i], {
              docId,
              bookName,
              totalPages: blobs.length,
              aspectRatio: firstAspect,
              pageIndex: i,
            });
          }
          p2p.syncOpenDocument(docId);
        }
        showTempNotice(`${bookName} (${urls.length} sayfa) internetsiz olarak açıldı.`);
        return;
      }

      // Case 3: One or multiple local book page images
      const imageFiles = files
        .filter((f) => ['image/png', 'image/jpeg', 'image/webp'].includes(f.type))
        .sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );
      if (imageFiles.length === 0) {
        showTempNotice('PDF, ZIP/EPUB/CBZ Z-Kitap paketi veya PNG/JPG sayfa görseli seçin.');
        return;
      }

      const urls = imageFiles.map((f) => p2p.registerObjectUrl(URL.createObjectURL(f)));
      const firstAspect = await measureImageAspect(urls[0]);
      const docId = `offline-gallery-${Date.now()}`;
      const bookName =
        imageFiles.length === 1 ? imageFiles[0].name : `Kitap Sayfaları (${imageFiles.length})`;

      p2p.setLocalDocument({
        id: docId,
        kind: 'gallery',
        name: bookName,
        pageCount: urls.length,
        pageUrls: urls,
        aspectRatio: firstAspect,
        pageAspectRatios: { 1: firstAspect },
      });

      if (p2p.p2pStatus === 'connected') {
        for (let i = 0; i < imageFiles.length; i++) {
          await p2p.sendBlobOverP2P(imageFiles[i], {
            docId,
            bookName,
            totalPages: imageFiles.length,
            aspectRatio: firstAspect,
            pageIndex: i,
          });
        }
        p2p.syncOpenDocument(docId);
      }
      showTempNotice(`${urls.length} sayfa çevrimdışı olarak açıldı.`);
    } catch {
      showTempNotice('Dosya yerel olarak açılamadı.');
    } finally {
      setLoadingFile(false);
    }
  };

  const handleCopySignal = async () => {
    if (!p2p.localSignalCode) return;
    try {
      await navigator.clipboard.writeText(p2p.localSignalCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // navigator.clipboard is missing on plain http:// LAN addresses.
      showTempNotice('Kod otomatik kopyalanamadı. Kutudaki kodu basılı tutup seçerek kopyalayın.');
    }
  };

  const handleDownloadPng = async () => {
    if (!stageExportRef.current) return;
    const blob = await stageExportRef.current();
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tahtabag-cevrimdisi-sayfa-${p2p.state.currentPage}.png`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handlePdfMetadata = useCallback(
    (info: { pageCount: number; aspectRatio: number }) => {
      const doc = p2p.state.document;
      if (doc.kind === 'pdf' && doc.pageCount !== info.pageCount) {
        p2p.setLocalDocument(
          {
            ...doc,
            pageCount: info.pageCount,
            aspectRatio: info.aspectRatio,
            pageAspectRatios: { ...(doc.pageAspectRatios || {}), [p2p.state.currentPage]: info.aspectRatio },
          },
          true
        );
      } else {
        p2p.updatePageAspect(p2p.state.currentPage, info.aspectRatio);
      }
    },
    [p2p]
  );

  const activeColor = tool === 'highlighter' ? highlightColor : penColor;
  const activePalette = tool === 'highlighter' ? HIGHLIGHT_COLORS : PEN_COLORS;
  const isShapeActive = tool === 'line' || tool === 'arrow' || tool === 'rect' || tool === 'ellipse';
  const currentStrokes = p2p.state.strokesByPage[p2p.state.currentPage] || [];

  const isBoard = role === 'board';

  return (
    <div
      className={`flex flex-col h-full w-full overflow-hidden ${
        isBoard ? 'bg-[#11161F] text-white' : 'bg-[#EFF2F6] text-slate-900'
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="application/pdf,image/png,image/jpeg,image/webp,.zip,.cbz,.epub"
        onChange={(e) => void handleLocalFiles(e)}
        className="hidden"
      />

      {/* Top Bar */}
      <header
        className={`shrink-0 border-b px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 ${
          isBoard
            ? 'bg-[#161C27] border-white/10 text-white'
            : 'bg-white border-slate-200 text-slate-900'
        }`}
      >
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onExit}
            title="Ana sayfaya dön"
            className={`min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center transition-colors ${
              isBoard ? 'text-slate-300 hover:bg-white/10' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>

          <div className="flex flex-col leading-tight">
            <div className="flex items-center gap-2 text-sm font-semibold whitespace-nowrap">
              <WifiOff className="w-4 h-4 text-sky-500" />
              <span>{isBoard ? 'İnternetsiz Akıllı Tahta' : 'İnternetsiz Tablet Stüdyosu'}</span>
            </div>
            <div
              className={`text-xs whitespace-nowrap ${isBoard ? 'text-slate-400' : 'text-slate-500'}`}
            >
              {p2p.p2pStatus === 'connected'
                ? 'Yerel ağ üzerinden doğrudan eşleştirildi (İnternetsiz)'
                : isBoard
                  ? 'Yerel Wi-Fi / Hotspot bağlantısı bekleniyor'
                  : 'Çizimler cihazda otomatik kaydedilir'}
            </div>
          </div>
        </div>

        {/* Center Actions (Tablet) */}
        {!isBoard && (
          <div className="order-last basis-full xl:order-none xl:basis-auto flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={loadingFile}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <FileUp className="w-4 h-4" />
              <span>{loadingFile ? 'Açılıyor...' : 'Yerel PDF / Z-Kitap Aç'}</span>
            </button>

            <button
              type="button"
              onClick={() =>
                p2p.setLocalDocument({
                  id: 'offline-sample-book',
                  kind: 'sample-book',
                  name: 'Örnek Ders Kitabı',
                  pageCount: 3,
                  aspectRatio: 16 / 10,
                })
              }
              className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                p2p.state.document.kind === 'sample-book'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <BookOpen className="w-4 h-4" />
              <span>Örnek Kitap</span>
            </button>

            <button
              type="button"
              onClick={() =>
                p2p.setLocalDocument({
                  id: 'offline-whiteboard',
                  kind: 'whiteboard',
                  name: 'Çevrimdışı Akıllı Tahta',
                  pageCount: 1,
                  aspectRatio: 16 / 10,
                })
              }
              className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap border transition-colors ${
                p2p.state.document.kind === 'whiteboard'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <PenLine className="w-4 h-4" />
              <span>Tahta</span>
            </button>
          </div>
        )}

        {/* Right Utility Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {p2p.p2pStatus === 'connected' ? (
            <button
              type="button"
              onClick={p2p.disconnectP2P}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>Yerel Bağlantıyı Kes</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowLanModal(true)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Link2 className="w-3.5 h-3.5" />
              <span>{isBoard ? 'İnternetsiz Tablet Bağla' : 'İnternetsiz Tahtaya Bağla'}</span>
            </button>
          )}

          {!isBoard && (
            <button
              type="button"
              onClick={() => void handleDownloadPng()}
              title="PNG olarak kaydet"
              className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 flex items-center justify-center"
            >
              <Download className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {(notice || p2p.transferProgress || p2p.p2pError) && (
        <div className="shrink-0 bg-slate-900 text-white px-4 py-2 text-xs flex items-center justify-between gap-3">
          <span>{p2p.transferProgress || notice || p2p.p2pError}</span>
          {(notice || p2p.p2pError) && !p2p.transferProgress && (
            <button
              type="button"
              onClick={() => {
                setNotice(null);
                p2p.clearP2pError();
              }}
              className="text-slate-300 hover:text-white underline shrink-0"
            >
              Kapat
            </button>
          )}
        </div>
      )}

      {/* Synchronized Stage */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        <SynchronizedStage
          role={role}
          clientId={p2p.clientId}
          document={p2p.state.document}
          currentPage={p2p.state.currentPage}
          background={p2p.state.background}
          strokes={currentStrokes}
          viewport={p2p.state.viewport}
          laser={p2p.laser}
          interactive={!isBoard || p2p.state.boardCanDraw}
          tool={tool}
          color={activeColor}
          strokeWidth={strokeWidth}
          pencilOnly={pencilOnly}
          mediaStream={null}
          mediaMode={null}
          onStartStroke={p2p.startStroke}
          onAppendPoints={p2p.appendStrokePoints}
          onEndStroke={() => {}}
          onDeleteStroke={p2p.deleteStroke}
          onEmitLaser={p2p.emitLaser}
          onClearLaser={p2p.clearLaser}
          onViewportChange={p2p.updateViewport}
          onPdfMetadata={handlePdfMetadata}
          onPageAspectChange={(ratio) => p2p.updatePageAspect(p2p.state.currentPage, ratio)}
          stageExportRef={stageExportRef}
        />
      </main>

      {/* Bottom Drawing Toolbar for Tablet Offline Mode */}
      {!isBoard && (
        <footer className="shrink-0 bg-white border-t border-slate-200 px-3 py-2">
          <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0 flex items-center justify-between gap-2 overflow-x-auto no-scrollbar">
            <div className="flex items-center gap-1 shrink-0">
              {(
                [
                  { id: 'pen', label: 'Kalem', icon: PenLine },
                  { id: 'highlighter', label: 'Fosforlu', icon: Highlighter },
                  { id: 'laser', label: 'Lazer', icon: Sparkles },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    setTool(id);
                    setShowShapesMenu(false);
                  }}
                  className={`min-h-[42px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    tool === id ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="hidden xl:inline">{label}</span>
                </button>
              ))}

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowShapesMenu((v) => !v)}
                  className={`min-h-[42px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    isShapeActive ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                  }`}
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
                  <span className="hidden xl:inline">Şekil</span>
                </button>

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
                        className={`min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center ${
                          tool === id ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => setTool('eraser')}
                className={`min-h-[42px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                  tool === 'eraser' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Eraser className="w-4 h-4" />
                <span className="hidden xl:inline">Silgi</span>
              </button>

              <button
                type="button"
                onClick={() => setTool('pan')}
                className={`min-h-[42px] px-2.5 rounded-lg flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                  tool === 'pan' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Hand className="w-4 h-4" />
                <span className="hidden xl:inline">Kaydır</span>
              </button>
            </div>

            <div className="h-6 w-px bg-slate-200 shrink-0" />

            <div className="flex items-center gap-1.5 shrink-0">
              {activePalette.map((swatch) => (
                <button
                  key={swatch.hex}
                  type="button"
                  title={swatch.label}
                  onClick={() =>
                    tool === 'highlighter'
                      ? setHighlightColor(swatch.hex)
                      : setPenColor(swatch.hex)
                  }
                  className={`min-h-[36px] min-w-[36px] rounded-full flex items-center justify-center ${
                    activeColor === swatch.hex ? 'ring-2 ring-sky-600 ring-offset-1' : ''
                  }`}
                >
                  <span
                    style={{ backgroundColor: swatch.hex }}
                    className="w-5 h-5 rounded-full border border-slate-300"
                  />
                </button>
              ))}

              <div className="h-5 w-px bg-slate-200 mx-1" />

              {STROKE_WIDTHS.map((w) => (
                <button
                  key={w.label}
                  type="button"
                  onClick={() => setStrokeWidth(w.value)}
                  className={`min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center ${
                    strokeWidth === w.value ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                  }`}
                >
                  <span style={{ width: w.dotSize, height: w.dotSize }} className="rounded-full bg-current" />
                </button>
              ))}
            </div>

            <div className="h-6 w-px bg-slate-200 shrink-0" />

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setPencilOnly((v) => !v)}
                className={`min-h-[40px] px-2.5 rounded-lg text-xs font-medium whitespace-nowrap border ${
                  pencilOnly
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {pencilOnly ? 'Sadece Kalem' : 'Kalem + Dokunmatik'}
              </button>
              <button
                type="button"
                disabled={!p2p.canUndo}
                onClick={p2p.undo}
                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!p2p.canRedo}
                onClick={p2p.redo}
                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35"
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={currentStrokes.length === 0}
                onClick={p2p.clearPage}
                className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-rose-600 hover:bg-rose-50 disabled:opacity-35"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>

            <div className="h-6 w-px bg-slate-200 shrink-0" />

            <div className="flex items-center gap-1.5 shrink-0">
              {p2p.state.document.kind === 'whiteboard' && (
                <div className="hidden lg:flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100">
                  {BOARD_BACKGROUNDS.map((bg) => (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => {
                        p2p.setBackground(bg.id);
                        if (bg.id === 'chalkboard' && penColor === '#0F172A') setPenColor('#FFFFFF');
                        else if (bg.id !== 'chalkboard' && penColor === '#FFFFFF') setPenColor('#0F172A');
                      }}
                      className={`px-2 py-1.5 rounded-md text-xs font-medium whitespace-nowrap ${
                        p2p.state.background === bg.id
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

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={p2p.state.currentPage <= 1}
                  onClick={() => p2p.changePage(p2p.state.currentPage - 1)}
                  className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="font-mono-tabular text-xs font-medium text-slate-700 px-1.5 whitespace-nowrap">
                  {p2p.state.currentPage} / {p2p.state.document.pageCount}
                </span>
                <button
                  type="button"
                  disabled={p2p.state.currentPage >= p2p.state.document.pageCount}
                  onClick={() => p2p.changePage(p2p.state.currentPage + 1)}
                  className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-50 disabled:opacity-35"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                {p2p.state.document.kind === 'whiteboard' && (
                  <button
                    type="button"
                    onClick={p2p.addWhiteboardPage}
                    className="min-h-[38px] min-w-[38px] rounded-lg border border-slate-200 flex items-center justify-center text-sky-700 hover:bg-sky-50"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                )}
              </div>
          </div>
        </footer>
      )}

      {/* Zero-Internet Local Wi-Fi / Hotspot Direct P2P Pairing Modal */}
      {showLanModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 backdrop-blur-xs p-4"
          onClick={() => setShowLanModal(false)}
        >
          <div
            className="w-full max-w-lg max-h-full overflow-y-auto rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-2xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  İnternetsiz Yerel Ağ Eşleştirme (Wi-Fi / Hotspot)
                </h2>
                <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                  İnternet erişimi olmadan, iki cihaz yalnızca aynı okul Wi-Fi ağına veya iPad
                  erişim noktasına bağlıyken doğrudan birbirine bağlanır.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLanModal(false)}
                aria-label="Kapat"
                className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isBoard ? (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    1. Adım: Tahta Bağlantı Kodunu Oluşturun
                  </div>
                  <button
                    type="button"
                    onClick={() => void p2p.createLocalOffer()}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                  >
                    {p2p.p2pStatus === 'gathering'
                      ? 'Yerel ağ hazırlanıyor...'
                      : 'Tahta Kodu Oluştur'}
                  </button>

                  {p2p.localSignalCode && (
                    <div className="pt-2 space-y-2">
                      <SignalQrCode
                        value={p2p.localSignalCode}
                        label="Tabletteki “Tahtadaki QR Kodu Okut” ile bu kodu okutun"
                      />
                      <textarea
                        readOnly
                        rows={2}
                        value={p2p.localSignalCode}
                        className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono-tabular text-[11px] text-slate-700"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopySignal()}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5"
                      >
                        {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedCode ? 'Kopyalandı' : 'Tahta Kodunu Kopyala'}</span>
                      </button>
                    </div>
                  )}
                </div>

                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    2. Adım: Tabletin Yanıt Kodunu Okutun ya da Yapıştırın
                  </div>
                  <button
                    type="button"
                    disabled={!p2p.localSignalCode}
                    onClick={() => setScanTarget('answer')}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Tabletteki QR Kodu Okut</span>
                  </button>
                  <textarea
                    rows={3}
                    value={remoteCodeInput}
                    onChange={(e) => setRemoteCodeInput(e.target.value)}
                    placeholder="Tablette oluşan yanıt kodunu buraya yapıştırın..."
                    className="w-full rounded-lg border border-slate-300 bg-white p-2 font-mono-tabular text-[11px] text-slate-800 focus:border-sky-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!remoteCodeInput.trim()}
                    onClick={async () => {
                      const ok = await p2p.acceptLocalAnswer(remoteCodeInput);
                      if (ok) {
                        setRemoteCodeInput('');
                        setShowLanModal(false);
                      }
                    }}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    Doğrudan Bağlantıyı Tamamla
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-5 space-y-4">
                <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                  <div className="text-xs font-semibold text-slate-900">
                    1. Adım: Akıllı Tahtadaki QR Kodu Okutun ya da Kodu Yapıştırın
                  </div>
                  <button
                    type="button"
                    onClick={() => setScanTarget('offer')}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Tahtadaki QR Kodu Okut</span>
                  </button>
                  <textarea
                    rows={3}
                    value={remoteCodeInput}
                    onChange={(e) => setRemoteCodeInput(e.target.value)}
                    placeholder="Akıllı tahtada oluşturulan kodu buraya yapıştırın..."
                    className="w-full rounded-lg border border-slate-300 bg-white p-2 font-mono-tabular text-[11px] text-slate-800 focus:border-sky-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!remoteCodeInput.trim()}
                    onClick={() => void p2p.acceptOfferAndCreateAnswer(remoteCodeInput)}
                    className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-50 text-white text-xs font-semibold"
                  >
                    {p2p.p2pStatus === 'gathering'
                      ? 'Yanıt hazırlanıyor...'
                      : 'Tablet Yanıt Kodu Oluştur'}
                  </button>
                </div>

                {p2p.localSignalCode && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-900">
                      2. Adım: Bu Yanıt Kodunu Akıllı Tahtaya Okutun
                    </div>
                    <SignalQrCode
                      value={p2p.localSignalCode}
                      label="Tahtadaki “Tabletteki QR Kodu Okut” ile bu kodu okutun"
                    />
                    <textarea
                      readOnly
                      rows={2}
                      value={p2p.localSignalCode}
                      className="w-full rounded-lg border border-slate-200 bg-white p-2 font-mono-tabular text-[11px] text-slate-700"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopySignal()}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium flex items-center gap-1.5"
                    >
                      {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedCode ? 'Kopyalandı' : 'Yanıt Kodunu Kopyala'}</span>
                    </button>
                  </div>
                )}
              </div>
            )}

            {p2p.p2pError && <p className="mt-3 text-xs text-rose-600">{p2p.p2pError}</p>}
          </div>
        </div>
      )}

      {scanTarget && (
        <SignalQrScanner
          title={scanTarget === 'offer' ? 'Tahtadaki QR kodu okutun' : 'Tabletteki QR kodu okutun'}
          onClose={() => setScanTarget(null)}
          onResult={(text) => {
            const target = scanTarget;
            setScanTarget(null);
            setRemoteCodeInput(text);
            if (target === 'offer') {
              void p2p.acceptOfferAndCreateAnswer(text);
            } else {
              void p2p.acceptLocalAnswer(text).then((ok) => {
                if (ok) {
                  setRemoteCodeInput('');
                  setShowLanModal(false);
                }
              });
            }
          }}
        />
      )}
    </div>
  );
}
