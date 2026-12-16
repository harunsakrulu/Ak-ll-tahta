import { useCallback, useEffect, useState } from 'react';
import { DualPreviewWorkspace } from './components/DualPreviewWorkspace';
import { LandingHub } from './components/LandingHub';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OfflineWorkspace } from './components/OfflineWorkspace';
import { SmartboardView } from './components/SmartboardView';
import { TabletWorkspace } from './components/TabletWorkspace';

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
    if (role === 'board') return { view: 'board', roomCode: rawRoom };
    if (role === 'split') return { view: 'split', roomCode: rawRoom };
    return { view: 'tablet', roomCode: rawRoom };
  }
  return { view: 'landing' };
}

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
        window.history.replaceState({}, '', '/');
      } else if (next.view === 'offline-tablet' || next.view === 'offline-board') {
        window.history.replaceState({}, '', `/?role=${next.view}`);
      } else {
        rememberRoomCode(next.roomCode);
        window.history.replaceState({}, '', `/?room=${next.roomCode}&role=${next.view}`);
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
    setBusy(true);
    try {
      const response = await fetch('/api/rooms', { method: 'POST' });
      if (!response.ok) return null;
      const data = (await response.json()) as { roomCode: string };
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
      navigate({ view: 'offline-board' });
      return;
    }
    navigate({ view: 'board', roomCode });
  }, [createRoom, navigate]);

  const handleStartBoardWithCode = useCallback(
    (roomCode: string) => {
      navigate({ view: 'board', roomCode });
    },
    [navigate]
  );

  const handleStartTabletNew = useCallback(async () => {
    const roomCode = await createRoom();
    if (!roomCode) {
      navigate({ view: 'offline-tablet' });
      return;
    }
    navigate({ view: 'tablet', roomCode });
  }, [createRoom, navigate]);

  const handleStartDualPreview = useCallback(async () => {
    const roomCode = await createRoom();
    if (!roomCode) {
      navigate({ view: 'offline-tablet' });
      return;
    }
    navigate({ view: 'split', roomCode });
  }, [createRoom, navigate]);

  const handleJoinTablet = useCallback(
    (roomCode: string) => {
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
        onStartDualPreview={handleStartDualPreview}
        onStartOfflineTablet={() => navigate({ view: 'offline-tablet' })}
        onStartOfflineBoard={() => navigate({ view: 'offline-board' })}
        busy={busy}
      />
    );
  }

  return (
    <>
      {content}
      <OfflineIndicator />
    </>
  );
}
