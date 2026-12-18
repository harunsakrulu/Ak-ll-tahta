import crypto from 'node:crypto';
import type { PeerRole } from '../src/types/sync.ts';

/**
 * Who may use a room.
 *
 * Knowing the 6-digit room code is no longer enough to control a room. A device is let in when it has
 * one of these:
 *   - the room's owner key (given to whoever created the room, e.g. the board app),
 *   - the one-time pairing token from the board's QR code,
 *   - a device secret the server issued to it earlier (used for reconnecting),
 *   - or a "Kabul et" from a device that is already in the room.
 *
 * Only hashes of the owner key and device secrets are kept, in memory and on disk.
 */

export const MAX_TRUSTED_DEVICES = 24;

export interface TrustedDevice {
  id: string;
  secretHash: string;
  role: PeerRole;
  label: string;
  /** Created with the owner key (the board app, or the browser that opened the room). */
  owner: boolean;
  createdAt: number;
  lastSeen: number;
}

export interface PersistedAuth {
  ownerKeyHash: string;
  snapKey: string;
  devices: TrustedDevice[];
}

export function randomToken(bytes = 18): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashSecret(secret: string): string {
  return crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
}

/** Compares two strings without leaking where they differ through timing. */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hb = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(ha, hb) && a.length === b.length;
}

function isHex64(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

export class RoomAuth {
  ownerKeyHash: string;
  snapKey: string;
  pairToken: string;
  devices = new Map<string, TrustedDevice>();

  private constructor(ownerKeyHash: string, snapKey: string) {
    this.ownerKeyHash = ownerKeyHash;
    this.snapKey = snapKey;
    this.pairToken = randomToken(12);
  }

  /** New room: returns the owner key once; only its hash is kept. */
  static create(): { auth: RoomAuth; ownerKey: string } {
    const ownerKey = randomToken(24);
    return { auth: new RoomAuth(hashSecret(ownerKey), randomToken(18)), ownerKey };
  }

  /**
   * Restores auth saved with a room. Rooms saved before access control existed have none; they get
   * a fresh owner key that nobody knows, so the board app opens a new room for them.
   */
  static fromPersisted(raw: unknown): RoomAuth {
    const data = (raw && typeof raw === 'object' ? raw : {}) as Partial<PersistedAuth>;
    if (!isHex64(data.ownerKeyHash) || typeof data.snapKey !== 'string' || data.snapKey.length < 16) {
      return RoomAuth.create().auth;
    }
    const auth = new RoomAuth(data.ownerKeyHash, data.snapKey);
    const devices = Array.isArray(data.devices) ? data.devices : [];
    for (const d of devices) {
      if (
        !d ||
        typeof d.id !== 'string' ||
        !/^[a-z0-9]{4,32}$/.test(d.id) ||
        !isHex64(d.secretHash)
      ) {
        continue;
      }
      auth.devices.set(d.id, {
        id: d.id,
        secretHash: d.secretHash,
        role: d.role === 'board' ? 'board' : 'tablet',
        label: typeof d.label === 'string' ? d.label.slice(0, 48) : 'Cihaz',
        owner: Boolean(d.owner),
        createdAt: Number(d.createdAt) || 0,
        lastSeen: Number(d.lastSeen) || 0,
      });
    }
    return auth;
  }

  toPersisted(): PersistedAuth {
    return {
      ownerKeyHash: this.ownerKeyHash,
      snapKey: this.snapKey,
      devices: Array.from(this.devices.values()),
    };
  }

  checkOwnerKey(key: unknown): boolean {
    return typeof key === 'string' && key.length > 0 && key.length <= 128 && safeEqual(hashSecret(key), this.ownerKeyHash);
  }

  /** Uses up the QR code's pairing token. A new one is made right away for the next device. */
  consumePairToken(token: unknown): boolean {
    if (typeof token !== 'string' || token.length === 0 || token.length > 64) return false;
    if (!safeEqual(token, this.pairToken)) return false;
    this.pairToken = randomToken(12);
    return true;
  }

  checkSnapKey(key: unknown): boolean {
    return typeof key === 'string' && key.length > 0 && key.length <= 128 && safeEqual(key, this.snapKey);
  }

  verifyDevice(id: unknown, secret: unknown): TrustedDevice | null {
    if (typeof id !== 'string' || typeof secret !== 'string' || secret.length === 0 || secret.length > 128) {
      return null;
    }
    const device = this.devices.get(id);
    if (!device) return null;
    return safeEqual(hashSecret(secret), device.secretHash) ? device : null;
  }

  addDevice(role: PeerRole, label: string, owner: boolean, now = Date.now()): { device: TrustedDevice; secret: string } {
    while (this.devices.size >= MAX_TRUSTED_DEVICES) {
      // Forget the device that has been away longest; owner devices go last.
      const oldest = Array.from(this.devices.values()).sort(
        (a, b) => Number(a.owner) - Number(b.owner) || a.lastSeen - b.lastSeen
      )[0];
      if (!oldest) break;
      this.devices.delete(oldest.id);
    }
    let id = '';
    do {
      id = crypto.randomBytes(6).toString('hex');
    } while (this.devices.has(id));
    const secret = randomToken(24);
    const device: TrustedDevice = {
      id,
      secretHash: hashSecret(secret),
      role,
      label,
      owner,
      createdAt: now,
      lastSeen: now,
    };
    this.devices.set(id, device);
    return { device, secret };
  }

  removeDevice(id: string): boolean {
    return this.devices.delete(id);
  }
}

/**
 * Counts events per key (an IP address) in a sliding window. Used to stop room-code guessing:
 * only failures are counted, so normal use never runs into it.
 */
export class AttemptLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly max: number;
  private readonly windowMs: number;

  // Plain fields (no parameter properties): Node runs this file with type stripping only.
  constructor(max: number, windowMs: number) {
    this.max = max;
    this.windowMs = windowMs;
  }

  private recent(key: string, now: number): number[] {
    const list = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (list.length === 0) this.hits.delete(key);
    else this.hits.set(key, list);
    return list;
  }

  isBlocked(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.max;
  }

  /** Records one event. Returns false when the key is (now) over the limit. */
  hit(key: string, now = Date.now()): boolean {
    const list = this.recent(key, now);
    list.push(now);
    this.hits.set(key, list);
    return list.length <= this.max;
  }

  /** Drops keys with no recent events, so the map cannot grow forever. */
  sweep(now = Date.now()): void {
    for (const key of Array.from(this.hits.keys())) this.recent(key, now);
  }
}
