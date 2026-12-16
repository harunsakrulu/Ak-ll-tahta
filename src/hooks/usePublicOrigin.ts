import { useEffect, useState } from 'react';
import { fetchLanInfo, resolvePublicOrigin, type LanInfo } from '../lib/api';

/** The origin to put in QR codes and shortcut links (see resolvePublicOrigin). */
export function usePublicOrigin(): string {
  const [origin, setOrigin] = useState(() => window.location.origin);
  useEffect(() => {
    let active = true;
    resolvePublicOrigin().then((resolved) => {
      if (active) setOrigin(resolved);
    });
    return () => {
      active = false;
    };
  }, []);
  return origin;
}

/** Every address of this server on the classroom network (only when opened on the board itself). */
export function useLanInfo(): LanInfo | null {
  const [info, setInfo] = useState<LanInfo | null>(null);
  useEffect(() => {
    let active = true;
    fetchLanInfo().then((resolved) => {
      if (active) setInfo(resolved);
    });
    return () => {
      active = false;
    };
  }, []);
  return info;
}
