import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchLanInfo, isLocalHostname, resolvePublicOrigin, type LanInfo } from '../lib/api';

// The board may join the Wi-Fi after the app has opened, or move to a phone's hotspot during the lesson.
const REFRESH_MS = 5000;

function useMounted() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

function useRefreshedOnBoard(refresh: () => void): void {
  useEffect(() => {
    refresh();
    if (!isLocalHostname(window.location.hostname)) return;
    const timer = window.setInterval(refresh, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);
}

/** The origin to put in QR codes and shortcut links (see resolvePublicOrigin). */
export function usePublicOrigin(): string {
  const [origin, setOrigin] = useState(() => window.location.origin);
  const mounted = useMounted();
  useRefreshedOnBoard(
    useCallback(() => {
      void resolvePublicOrigin().then((resolved) => {
        if (mounted.current && resolved) setOrigin(resolved);
      });
    }, [mounted])
  );
  return origin;
}

/** Every address of this server on the classroom network (only when opened on the board itself). */
export function useLanInfo(): LanInfo | null {
  const [info, setInfo] = useState<LanInfo | null>(null);
  const mounted = useMounted();
  useRefreshedOnBoard(
    useCallback(() => {
      void fetchLanInfo().then((resolved) => {
        if (mounted.current && resolved) setInfo(resolved);
      });
    }, [mounted])
  );
  return info;
}
