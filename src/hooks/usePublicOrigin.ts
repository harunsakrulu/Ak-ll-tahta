import { useEffect, useState } from 'react';
import { resolvePublicOrigin } from '../lib/api';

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
