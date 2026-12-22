import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Eraser,
  Maximize2,
  Minimize2,
  MonitorOff,
  MonitorUp,
  PenLine,
  QrCode,
  Tablet,
} from 'lucide-react';
import { useRoomSync } from '../hooks/useRoomSync';
import { useWebRtcMirror } from '../hooks/useWebRtcMirror';
import type { DrawTool, RtcSignalPayload } from '../types/sync';
import { formatRoomCode, NoNetworkWarning, PairingModal } from './PairingModal';
import { SynchronizedStage } from './SynchronizedStage';
import { AccessGate, AccessRequests, DeviceList } from './AccessPanels';
import { usePublicOrigin } from '../hooks/usePublicOrigin';
import { isLocalOrigin } from '../lib/api';

interface SmartboardViewProps {
  roomCode: string;
  compact?: boolean;
  onExit?: () => void;
}

export function SmartboardView({ roomCode, compact = false, onExit }: SmartboardViewProps) {
  const [showPairingModal, setShowPairingModal] = useState(false);
  const [dismissedWelcome, setDismissedWelcome] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [welcomeQr, setWelcomeQr] = useState<string>('');
  const [boardTool, setBoardTool] = useState<DrawTool>('pen');
  const [boardColor, setBoardColor] = useState('#0284C7');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const rtcSignalHandlerRef = useRef<((senderId: string, signal: RtcSignalPayload) => Promise<void>) | null>(null);
  const rtcRequestHandlerRef = useRef<((senderId: string) => void) | null>(null);

  const sync = useRoomSync({
    roomCode,
    role: 'board',
    deviceLabel: 'Akıllı Tahta',
    onRtcSignal: (senderId, signal) => {
      rtcSignalHandlerRef.current?.(senderId, signal).catch((err) => {
        console.warn('WebRTC signal handling failed:', err);
      });
    },
    onRtcRequestOffer: (senderId) => rtcRequestHandlerRef.current?.(senderId),
  });

  const rtc = useWebRtcMirror({
    role: 'board',
    clientId: sync.clientId,
    peers: sync.roomState?.peers ?? [],
    screenShareActive: sync.roomState?.screenShareActive ?? false,
    screenShareSenderId: sync.roomState?.screenShareSenderId ?? null,
    sendMessage: sync.sendMessage,
    connectionStatus: sync.status,
  });

  rtcSignalHandlerRef.current = rtc.handleRtcSignal;
  rtcRequestHandlerRef.current = rtc.handleRtcRequestOffer;

  const publicOrigin = usePublicOrigin();
  // The QR code carries a one-time token: the iPad that scans it first is let in without approval.
  const tabletUrl = `${publicOrigin}/?room=${roomCode}&role=tablet${
    sync.pairToken ? `&pair=${encodeURIComponent(sync.pairToken)}` : ''
  }`;

  useEffect(() => {
    let active = true;
    if (!sync.pairToken) {
      setWelcomeQr('');
      return;
    }
    QRCode.toDataURL(tabletUrl, {
      width: 240,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setWelcomeQr(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [tabletUrl, sync.pairToken]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await containerRef.current?.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be restricted in iframe
    }
  };

  const state = sync.roomState;
  const tabletCount = (state?.peers ?? []).filter((p) => p.role === 'tablet').length;
  const currentStrokes = state ? state.strokesByPage[state.currentPage] || [] : [];
  const activeBoardStream = rtc.localStream || rtc.remoteStream;
  const hasContent =
    currentStrokes.length > 0 ||
    (state && state.document.kind !== 'whiteboard') ||
    Boolean(activeBoardStream);

  // Show the large welcoming QR pairing card until an iPad joins or content appears
  const showWelcomeOverlay = Boolean(state) && !compact && !dismissedWelcome && tabletCount === 0 && !hasContent;

  // Once a tablet joins, the QR window has done its job. Close it: a board with a broken touch screen
  // and no mouse could not do it by hand.
  const lastTabletCountRef = useRef(0);
  useEffect(() => {
    if (tabletCount > lastTabletCountRef.current) setShowPairingModal(false);
    lastTabletCountRef.current = tabletCount;
  }, [tabletCount]);

  // The desktop app opens the board with qr=1: when yesterday's drawings are still there the welcome
  // card stays away, so show the QR window instead.
  const startQrHandledRef = useRef(compact);
  useEffect(() => {
    if (!state || startQrHandledRef.current) return;
    startQrHandledRef.current = true;
    if (new URLSearchParams(window.location.search).get('qr') !== '1') return;
    if (tabletCount === 0 && !showWelcomeOverlay) setShowPairingModal(true);
  }, [state, tabletCount, showWelcomeOverlay]);

  // The desktop app asks for the QR when the teacher's TahtaBağ USB stick is plugged in.
  useEffect(() => {
    if (compact) return;
    const onShowQr = () => {
      if (!showWelcomeOverlay) setShowPairingModal(true);
    };
    window.addEventListener('tahtabag:show-qr', onShowQr);
    return () => window.removeEventListener('tahtabag:show-qr', onShowQr);
  }, [compact, showWelcomeOverlay]);

  return (
    <div
      ref={containerRef}
      className="relative flex flex-col h-full w-full bg-[#11161F] text-white overflow-hidden"
    >
      {/* Subtle Smartboard Top Bar */}
      <header
        className={`shrink-0 flex items-center justify-between gap-3 border-b border-white/10 bg-[#161C27] ${
          compact ? 'px-3 py-2' : 'px-5 py-2.5'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          {onExit && (
            <button
              type="button"
              onClick={onExit}
              title="Ana sayfaya dön"
              className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-300 hover:bg-white/10 hover:text-white transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="flex items-center gap-2.5 min-w-0 text-sm whitespace-nowrap">
            <span className="font-semibold text-white">
              {compact ? 'Akıllı Tahta (Canlı Yansıtma)' : 'TahtaBağ · Akıllı Tahta'}
            </span>
            <span className="text-white/25" aria-hidden="true">·</span>
            <span className="font-mono-tabular text-sky-400 font-medium">
              {formatRoomCode(roomCode)}
            </span>
            {state && !compact && (
              <>
                <span className="text-white/25 hidden md:inline" aria-hidden="true">·</span>
                <span className="text-slate-300 truncate max-w-[260px] hidden md:inline">
                  {state.document.name}
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-300 whitespace-nowrap">
            <span
              className={`w-2 h-2 rounded-full ${
                sync.status === 'connected' && tabletCount > 0
                  ? 'bg-emerald-400'
                  : sync.status === 'connected'
                    ? 'bg-sky-400'
                    : 'bg-amber-400'
              }`}
            />
            <span>
              {sync.status !== 'connected'
                ? 'Bağlanıyor...'
                : tabletCount > 0
                  ? `${tabletCount} tablet bağlı`
                  : 'Tablet bekleniyor'}
            </span>
            {state && (
              <>
                <span className="text-white/25" aria-hidden="true">·</span>
                <span className="font-mono-tabular text-slate-300">
                  Sayfa {state.currentPage} / {state.document.pageCount}
                </span>
              </>
            )}
          </div>

          {!compact && (
            <>
              <button
                type="button"
                onClick={() =>
                  rtc.activeMode === 'screen' ? rtc.stopLocalShare() : void rtc.startScreenShare()
                }
                title="Akıllı tahtada açık olan Z-Kitap penceresini Apple tabletinize canlı gönderin"
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                  rtc.activeMode === 'screen'
                    ? 'bg-rose-600 hover:bg-rose-700 text-white'
                    : 'bg-sky-600 hover:bg-sky-500 text-white'
                }`}
              >
                {rtc.activeMode === 'screen' ? (
                  <MonitorOff className="w-4 h-4" />
                ) : (
                  <MonitorUp className="w-4 h-4" />
                )}
                <span>
                  {rtc.activeMode === 'screen'
                    ? 'Z-Kitap Paylaşımını Durdur'
                    : 'Tahtadaki Z-Kitabı Paylaş'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowPairingModal(true)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <QrCode className="w-4 h-4" />
                <span>QR Göster</span>
              </button>

              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? 'Tam ekrandan çık' : 'Tam ekran'}
                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/10 hover:bg-white/15 text-white flex items-center justify-center transition-colors"
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>
            </>
          )}
        </div>
      </header>

      {rtc.rtcError && (
        <div className="shrink-0 bg-amber-950/90 border-b border-amber-800/60 text-amber-100 px-5 py-2 text-xs flex items-center justify-between gap-3">
          <span>{rtc.rtcError}</span>
          <button
            type="button"
            onClick={rtc.clearRtcError}
            className="text-amber-200 hover:text-white underline shrink-0"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Full-bleed Synchronized Board Stage */}
      <main className="relative flex-1 min-h-0 w-full overflow-hidden">
        {state ? (
          <SynchronizedStage
            role="board"
            clientId={sync.clientId}
            document={state.document}
            currentPage={state.currentPage}
            background={state.background}
            strokes={currentStrokes}
            viewport={state.viewport}
            laser={sync.laser}
            interactive={state.boardCanDraw}
            tool={boardTool}
            color={boardColor}
            strokeWidth={0.0042}
            pencilOnly={false}
            mediaStream={activeBoardStream}
            mediaMode={rtc.activeMode || state.screenShareMode}
            mediaLabel={
              rtc.localStream
                ? 'Tahtadaki Z-Kitap (Tablete Aktarılıyor)'
                : undefined
            }
            onStartStroke={sync.startStroke}
            onAppendPoints={sync.appendStrokePoints}
            onEndStroke={sync.endStroke}
            onDeleteStroke={sync.deleteStroke}
            onEmitLaser={sync.emitLaser}
            onClearLaser={sync.clearLaser}
            onViewportChange={sync.updateViewport}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-sm text-slate-400">
            Akıllı tahta oturumu hazırlanıyor...
          </div>
        )}

        {/* 1-tap Z-Kitap share prompt requested from the connected iPad */}
        {sync.boardShareRequested && !rtc.localStream && !compact && (
          <div className="absolute top-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white text-slate-900 border border-sky-200 shadow-2xl px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <MonitorUp className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900">
                  Apple tabletiniz tahtadaki Z-Kitap penceresini istiyor
                </p>
                <p className="text-xs text-slate-600 mt-0.5">
                  Aşağıya tıklayıp açık Z-Kitap penceresini seçtiğinizde görüntü anında iPad&apos;e gider.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  sync.dismissBoardShareRequest();
                  void rtc.startScreenShare();
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold whitespace-nowrap transition-colors"
              >
                Z-Kitap Penceresini Seç
              </button>
              <button
                type="button"
                onClick={sync.dismissBoardShareRequest}
                className="min-h-[42px] px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-medium whitespace-nowrap transition-colors"
              >
                Kapat
              </button>
            </div>
          </div>
        )}

        {/* Two-way smartboard student annotation strip (only shown when teacher unlocks board drawing) */}
        {state?.boardCanDraw && !showWelcomeOverlay && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1.5 rounded-xl bg-white/95 text-slate-900 border border-slate-200 shadow-lg px-3 py-1.5">
            <span className="text-xs font-medium text-slate-500 mr-1 whitespace-nowrap">
              Tahta Kalemi
            </span>
            <button
              type="button"
              onClick={() => setBoardTool('pen')}
              className={`min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center ${
                boardTool === 'pen' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <PenLine className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setBoardTool('eraser')}
              className={`min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center ${
                boardTool === 'eraser' ? 'bg-sky-600 text-white' : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              <Eraser className="w-4 h-4" />
            </button>
            <div className="w-px h-5 bg-slate-200 mx-1" />
            {['#0284C7', '#DC2626', '#059669', '#0F172A'].map((hex) => (
              <button
                key={hex}
                type="button"
                aria-label={`Renk ${hex}`}
                onClick={() => {
                  setBoardColor(hex);
                  setBoardTool('pen');
                }}
                className={`w-7 h-7 rounded-full flex items-center justify-center ${
                  boardColor === hex && boardTool === 'pen'
                    ? 'ring-2 ring-sky-600 ring-offset-1'
                    : ''
                }`}
              >
                <span
                  style={{ backgroundColor: hex }}
                  className="w-5 h-5 rounded-full border border-slate-300"
                />
              </button>
            ))}
          </div>
        )}

        {/* Waiting-for-iPad Pairing Welcome Overlay */}
        {showWelcomeOverlay && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#11161F]/88 backdrop-blur-sm p-6">
            <div className="w-full max-w-2xl rounded-2xl bg-white text-slate-900 border border-slate-200 shadow-2xl p-8 grid grid-cols-1 md:grid-cols-12 gap-8 items-center">
              <div className="md:col-span-5 flex flex-col items-center">
                {welcomeQr ? (
                  <img
                    src={welcomeQr}
                    alt={`Oda ${roomCode} QR kodu`}
                    className="w-52 h-52 rounded-xl border border-slate-200 bg-white p-2"
                  />
                ) : (
                  <div className="w-52 h-52 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-center text-xs text-slate-400">
                    QR hazırlanıyor...
                  </div>
                )}
              </div>

              <div className="md:col-span-7 flex flex-col">
                <div className="flex items-center gap-2 text-xs font-semibold text-sky-700">
                  <Tablet className="w-4 h-4" />
                  <span>Akıllı Tahta Bağlantıya Hazır</span>
                </div>
                <h2 className="mt-2 text-2xl font-bold tracking-tight text-slate-900">
                  Apple Tabletinizi Eşleştirin
                </h2>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  iPad kamerasıyla QR kodu okutun ya da tablette bu sayfayı açıp aşağıdaki 6 haneli
                  kodu girin. Bağlandığınızda çizimleriniz ve kitap sayfalarınız anında tahtada
                  görünecektir.
                </p>

                {isLocalOrigin(publicOrigin) && <NoNetworkWarning className="mt-4" />}
                {publicOrigin !== window.location.origin && (
                  <div className="mt-4 rounded-xl bg-sky-50 border border-sky-200 px-4 py-3">
                    <div className="text-xs font-medium text-sky-800">
                      Tablet tahtayla aynı Wi-Fi'deyken Safari'de bu adresi açın:
                    </div>
                    <div className="mt-1 font-mono-tabular text-base font-semibold text-slate-900 break-all">
                      {publicOrigin.replace(/^https?:\/\//, '')}
                    </div>
                  </div>
                )}

                <div className="mt-5 rounded-xl bg-slate-50 border border-slate-200 px-5 py-3.5 flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-500">Oda Kodu</span>
                  <span className="font-mono-tabular text-3xl font-bold tracking-widest text-slate-900">
                    {formatRoomCode(roomCode)}
                  </span>
                </div>

                <div className="mt-5 flex items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => setDismissedWelcome(true)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900 underline"
                  >
                    Kartı gizle ve tahtayı göster
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPairingModal(true)}
                    className="text-xs font-semibold text-sky-700 hover:text-sky-800"
                  >
                    Bağlantıyı kopyala
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {showPairingModal && (
        <PairingModal
          roomCode={roomCode}
          targetRole="tablet"
          pairToken={sync.pairToken}
          onClose={() => setShowPairingModal(false)}
          footer={
            <DeviceList
              devices={sync.trustedDevices}
              peers={state?.peers ?? []}
              selfId={sync.clientId}
              isOwner={sync.isOwner}
              onRevoke={sync.revokeDevice}
            />
          }
        />
      )}

      {sync.access === 'granted' && (
        <AccessRequests
          requests={sync.pendingRequests}
          onDecide={sync.decideAccess}
          qrJoinNotice={sync.qrJoinNotice}
          onDismissNotice={sync.dismissQrJoinNotice}
          onRevoke={sync.revokeDevice}
          keyboardShortcuts={!compact}
        />
      )}

      <AccessGate
        access={sync.access}
        problem={sync.accessProblem}
        role="board"
        onRetry={sync.retryAccess}
        onExit={onExit}
      />
    </div>
  );
}
