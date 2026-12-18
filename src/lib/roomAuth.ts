import type { DeviceCredentials, PeerRole } from '../types/sync';

/**
 * Keys this browser holds for rooms:
 *  - owner key: given to whoever opened the room (the board app or this browser),
 *  - device credentials: id + secret the server gave this device, for reconnecting,
 *  - pairing token: the one-time token from a scanned QR code, until it is used.
 */

const OWNER_PREFIX = 'tahtabag_owner_';
const DEVICE_PREFIX = 'tahtabag_device_';
const PAIR_PREFIX = 'tahtabag_pair_';

function read(storage: Storage | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function write(storage: Storage | undefined, key: string, value: string | null): void {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, value);
  } catch {
    // Private mode or storage full: the device just has to be approved again next time.
  }
}

const local = () => (typeof window !== 'undefined' ? window.localStorage : undefined);
const session = () => (typeof window !== 'undefined' ? window.sessionStorage : undefined);

export function getOwnerKey(roomCode: string): string | null {
  return read(local(), OWNER_PREFIX + roomCode);
}

export function setOwnerKey(roomCode: string, ownerKey: string): void {
  write(local(), OWNER_PREFIX + roomCode, ownerKey);
}

// Kept per role, so the dual preview (tablet and board in one page) gets two separate devices.
export function getDeviceCredentials(roomCode: string, role: PeerRole): DeviceCredentials | null {
  const raw = read(local(), `${DEVICE_PREFIX}${roomCode}_${role}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DeviceCredentials>;
    return typeof parsed.clientId === 'string' && typeof parsed.secret === 'string'
      ? { clientId: parsed.clientId, secret: parsed.secret }
      : null;
  } catch {
    return null;
  }
}

export function setDeviceCredentials(roomCode: string, role: PeerRole, creds: DeviceCredentials | null): void {
  write(local(), `${DEVICE_PREFIX}${roomCode}_${role}`, creds ? JSON.stringify(creds) : null);
}

export function getPairToken(roomCode: string): string | null {
  return read(session(), PAIR_PREFIX + roomCode);
}

export function setPairToken(roomCode: string, token: string | null): void {
  write(session(), PAIR_PREFIX + roomCode, token);
}

/** Header that lets uploads through: "id.secret". */
export function uploadAuthHeader(creds: DeviceCredentials | null): Record<string, string> {
  return creds ? { 'X-Tahta-Auth': `${creds.clientId}.${creds.secret}` } : {};
}

/**
 * Takes the owner key (?key=) and QR pairing token (?pair=) out of the page address and keeps them,
 * so they do not stay visible in the address bar or browser history.
 */
export function takeKeysFromUrl(): void {
  if (typeof window === 'undefined') return;
  const params = new URLSearchParams(window.location.search);
  const room = (params.get('room') || '').replace(/\D/g, '').slice(0, 6);
  const key = params.get('key');
  const pair = params.get('pair');
  if (!key && !pair) return;
  if (room.length === 6) {
    if (key) setOwnerKey(room, key);
    if (pair) setPairToken(room, pair);
  }
  params.delete('key');
  params.delete('pair');
  const query = params.toString();
  window.history.replaceState({}, '', `${window.location.pathname}${query ? `?${query}` : ''}`);
}
