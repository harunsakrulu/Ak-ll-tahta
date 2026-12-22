import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { LandingHub } from './components/LandingHub';
import { OfflineIndicator } from './components/OfflineIndicator';

// Each screen is loaded only when it is opened, so the landing page starts faster.
// The PWA service worker still precaches all of them for offline use.
const DualPreviewWorkspace = lazy(() =>
  import('./components/DualPreviewWorkspace').then((m) => ({ default: m.DualPreviewWorkspace }))
);
const OfflineWorkspace = lazy(() =>
  import('./components/OfflineWorkspace').then((m) => ({ default: m.OfflineWorkspace }))
);
const SmartboardView = lazy(() =>
  import('./components/SmartboardView').then((m) => ({ default: m.SmartboardView }))
);
const TabletWorkspace = lazy(() =>
  import('./components/TabletWorkspace').then((m) => ({ default: m.TabletWorkspace }))
);

function ScreenLoading() {
  return (
    <div className="min-h-full flex items-center justify-center text-sm text-slate-500 py-24">
      Yükleniyor...
    </div>
  );
}
import { checkRoomExists, fetchWithTimeout } from './lib/api';
import { setOwnerKey, takeKeysFromUrl } from './lib/roomAuth';

// The board app opens /?room=...&key=... and QR codes carry &pair=...; keep those keys out of the address bar.
takeKeysFromUrl();

type ActiveRoute =
  | { view: 'landing' }
  | { view: 'tablet'; roomCode: string }
  | { view: 'board'; roomCode: string }
  | { view: 'split'; roomCode: string }
  | { view: 'offline-tablet' }
  | { view: 'offline-board' };

function readInitialRoute(): ActiveRoute {
  const params = new URLSearchParams(window.location.search);
  const rawRoom = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
  const role = params.get('role');

  if (role === 'offline-tablet') return { view: 'offline-tablet' };
  if (role === 'offline-board') return { view: 'offline-board' };

  if (rawRoom.length === 6) {
    // A room link opened on the static site cannot reach a room server.
    if (STATIC_SITE) return role === 'board' ? { view: 'offline-board' } : { view: 'offline-tablet' };
    if (role === 'board') return { view: 'board', roomCode: rawRoom };
    if (role === 'split') return { view: 'split', roomCode: rawRoom };
    return { view: 'tablet', roomCode: rawRoom };
  }
  return { view: 'landing' };
}

/** Root of the app: '/' normally, '/<repo>/' on GitHub Pages. */
const APP_BASE = import.meta.env.BASE_URL;

/**
 * True for the GitHub Pages build. Pages only serves static files, so there is no
 * room server or WebSocket there; only the internet-free (QR / code) pairing works.
 */
const STATIC_SITE = import.meta.env.VITE_STATIC_SITE === '1';

const STATIC_SITE_NOTICE =
  'Bu web sitesinde canlı oda sunucusu yok, bu yüzden internetsiz mod açıldı. Tablet ile tahtayı QR kod ya da eşleme koduyla bağlayabilirsiniz.';

const OFFLINE_FALLBACK_NOTICE =
  'Sunucuya ulaşılamadı, bu yüzden internetsiz moda geçildi. İnternet geri gelince ana sayfadan tekrar oda açabilirsiniz.';

const SAVED_ROOM_KEY = 'tahtabag_saved_room_code';

function loadSavedRoomCode(): string {
  try {
    const raw = localStorage.getItem(SAVED_ROOM_KEY) || '';
    const clean = raw.replace(/\D/g, '').slice(0, 6);
    return clean.length === 6 ? clean : '';
  } catch {
    return '';
  }
}

export default function App() {
  const [route, setRoute] = useState<ActiveRoute>(readInitialRoute);
  const [savedRoomCode, setSavedRoomCode] = useState<string>(loadSavedRoomCode);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(() => {
    if (!STATIC_SITE) return null;
    const params = new URLSearchParams(window.location.search);
    return params.get('room') ? STATIC_SITE_NOTICE : null;
  });

  const rememberRoomCode = useCallback((code: string) => {
    const clean = code.replace(/\D/g, '').slice(0, 6);
    if (clean.length === 6) {
      setSavedRoomCode(clean);
      try {
        localStorage.setItem(SAVED_ROOM_KEY, clean);
      } catch {
        // ignore storage restrictions
      }
    }
  }, []);

  const navigate = useCallback(
    (next: ActiveRoute) => {
      setRoute(next);
      if (next.view === 'landing') {
        window.history.replaceState({}, '', APP_BASE);
      } else if (next.view === 'offline-tablet' || next.view === 'offline-board') {
        window.history.replaceState({}, '', `${APP_BASE}?role=${next.view}`);
      } else {
        rememberRoomCode(next.roomCode);
        window.history.replaceState({}, '', `${APP_BASE}?room=${next.roomCode}&role=${next.view}`);
      }
    },
    [rememberRoomCode]
  );

  useEffect(() => {
    const onPopState = () => setRoute(readInitialRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const createRoom = useCallback(async (): Promise<string | null> => {
    if (STATIC_SITE) return null;
    setBusy(true);
    try {
      const response = await fetchWithTimeout('/api/rooms', { method: 'POST' }, 8000);
      if (!response.ok) return null;
      const data = (await response.json()) as { roomCode: string; ownerKey?: string };
      // Whoever opens a room holds its owner key; other devices need approval or the QR code.
      if (data.ownerKey) setOwnerKey(data.roomCode, data.ownerKey);
      return data.roomCode;
    } catch {
      return null;
    } finally {
      setBusy(false);
    }
  }, []);

  const handleStartBoard = useCallback(async () => {
    const roomCode = await createRoom();
    if (!roomCode) {
      // The site's landing page already explains this; a notice would only cover the pairing window.
      if (!STATIC_SITE) setNotice(OFFLINE_FALLBACK_NOTICE);
      navigate({ view: 'offline-board' });
      return;
    }
    navigate({ view: 'board', roomCode });
  }, [createRoom, navigate]);

  const handleStartBoardWithCode = useCallback(
    (roomCode: string) => {
      if (STATIC_SITE) {
        setNotice(STATIC_SITE_NOTICE);
        navigate({ view: 'offline-board' });
        return;
      }
      navigate({ view: 'board', roomCode });
    },
    [navigate]
  );

  const handleStartTabletNew = useCallback(async () => {
    const roomCode = await createRoom();
    if (!roomCode) {
      setNotice(STATIC_SITE ? STATIC_SITE_NOTICE : OFFLINE_FALLBACK_NOTICE);
      navigate({ view: 'offline-tablet' });
      return;
    }
    navigate({ view: 'tablet', roomCode });
  }, [createRoom, navigate]);

  const handleStartDualPreview = useCallback(async () => {
    const roomCode = await createRoom();
    if (!roomCode) {
      setNotice(STATIC_SITE ? STATIC_SITE_NOTICE : OFFLINE_FALLBACK_NOTICE);
      navigate({ view: 'offline-tablet' });
      return;
    }
    navigate({ view: 'split', roomCode });
  }, [createRoom, navigate]);

  const handleJoinTablet = useCallback(
    (roomCode: string) => {
      if (STATIC_SITE) {
        setNotice(STATIC_SITE_NOTICE);
        navigate({ view: 'offline-tablet' });
        return;
      }
      navigate({ view: 'tablet', roomCode });
    },
    [navigate]
  );

  let content: React.ReactNode;

  if (route.view === 'offline-tablet') {
    content = (
      <OfflineWorkspace
        initialRole="tablet"
        onExit={() => navigate({ view: 'landing' })}
      />
    );
  } else if (route.view === 'offline-board') {
    content = (
      <OfflineWorkspace
        initialRole="board"
        onExit={() => navigate({ view: 'landing' })}
      />
    );
  } else if (route.view === 'board') {
    content = (
      <SmartboardView
        roomCode={route.roomCode}
        onExit={() => navigate({ view: 'landing' })}
      />
    );
  } else if (route.view === 'tablet') {
    content = (
      <TabletWorkspace
        roomCode={route.roomCode}
        onExit={() => navigate({ view: 'landing' })}
      />
    );
  } else if (route.view === 'split') {
    content = (
      <DualPreviewWorkspace
        roomCode={route.roomCode}
        onExit={() => navigate({ view: 'landing' })}
        onSwitchSingle={(role) => navigate({ view: role, roomCode: route.roomCode })}
      />
    );
  } else {
    content = (
      <LandingHub
        savedRoomCode={savedRoomCode}
        onStartBoard={handleStartBoard}
        onStartBoardWithCode={handleStartBoardWithCode}
        onStartTabletNew={handleStartTabletNew}
        onJoinTablet={handleJoinTablet}
        checkRoomExists={STATIC_SITE ? undefined : checkRoomExists}
        onStartDualPreview={handleStartDualPreview}
        onStartOfflineTablet={() => navigate({ view: 'offline-tablet' })}
        onStartOfflineBoard={() => navigate({ view: 'offline-board' })}
        busy={busy}
        staticSite={STATIC_SITE}
      />
    );
  }

  return (
    <>
      <Suspense fallback={<ScreenLoading />}>{content}</Suspense>
      {notice && (
        <div
          role="status"
          className="fixed top-3 left-1/2 -translate-x-1/2 z-[60] max-w-md w-[calc(100%-1.5rem)] rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-sm px-4 py-3 shadow-lg flex items-start gap-3"
        >
          <span className="flex-1">{notice}</span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="shrink-0 font-semibold text-amber-900 hover:text-amber-700"
          >
            Tamam
          </button>
        </div>
      )}
      <OfflineIndicator />
    </>
  );
}
