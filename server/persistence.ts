import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import type { RoomState } from '../src/types/sync.ts';
import type { PersistedAuth } from './auth.ts';

/**
 * Disk persistence for TahtaBağ rooms.
 *
 * Layout (inside the data directory):
 *   rooms/<6-digit code>/room.json        room state + file list
 *   rooms/<6-digit code>/files/<fileId>   uploaded file bytes
 *
 * Writes are atomic (write to a temp file, then rename) so a crash or power cut
 * never leaves a half-written room.json behind.
 */

export interface PersistedFileMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  uploadedAt: number;
}

/** Room state without the parts that only make sense while devices are connected. */
export type PersistedRoomState = Omit<
  RoomState,
  'peers' | 'screenShareActive' | 'screenShareSenderId' | 'screenShareMode'
>;

/** The whiteboard's pages, kept while another document is open. */
export type SavedNotebook = Pick<RoomState, 'document' | 'currentPage' | 'strokesByPage'>;

export interface PersistedRoom {
  version: 1;
  roomCode: string;
  lastActivity: number;
  state: PersistedRoomState;
  files: PersistedFileMeta[];
  notebook?: SavedNotebook;
  /** Owner key hash, Shortcut key and approved devices. Missing in rooms saved by older versions. */
  auth?: PersistedAuth;
}

const ROOM_CODE_RE = /^\d{6}$/;
const FILE_ID_RE = /^[a-f0-9]{1,64}$/;

export function isValidRoomCode(code: string): boolean {
  return ROOM_CODE_RE.test(code);
}

export function isValidFileId(id: string): boolean {
  return FILE_ID_RE.test(id);
}

export class RoomStore {
  readonly dataDir: string;
  readonly roomsDir: string;

  constructor(dataDir: string) {
    this.dataDir = path.resolve(dataDir);
    this.roomsDir = path.join(this.dataDir, 'rooms');
  }

  /** Creates the data directory. Returns false if the location is not writable. */
  init(): boolean {
    try {
      fs.mkdirSync(this.roomsDir, { recursive: true });
      const probe = path.join(this.roomsDir, `.yazma-testi-${process.pid}`);
      fs.writeFileSync(probe, 'ok');
      fs.rmSync(probe, { force: true });
      return true;
    } catch (err) {
      console.warn(
        `Veri klasörü kullanılamıyor (${this.dataDir}): ${(err as Error).message}. ` +
          'Odalar sadece bellekte tutulacak.'
      );
      return false;
    }
  }

  roomDir(code: string): string {
    if (!isValidRoomCode(code)) throw new Error(`Geçersiz oda kodu: ${code}`);
    return path.join(this.roomsDir, code);
  }

  filePath(code: string, fileId: string): string {
    if (!isValidFileId(fileId)) throw new Error(`Geçersiz dosya kimliği: ${fileId}`);
    return path.join(this.roomDir(code), 'files', fileId);
  }

  roomExists(code: string): boolean {
    if (!isValidRoomCode(code)) return false;
    return fs.existsSync(path.join(this.roomDir(code), 'room.json'));
  }

  /** Reads a room from disk. Returns null if it is missing or unreadable. */
  loadRoom(code: string): PersistedRoom | null {
    if (!isValidRoomCode(code)) return null;
    const file = path.join(this.roomDir(code), 'room.json');
    let raw: string;
    try {
      raw = fs.readFileSync(file, 'utf8');
    } catch {
      return null;
    }
    try {
      const parsed = JSON.parse(raw) as PersistedRoom;
      if (
        !parsed ||
        parsed.version !== 1 ||
        parsed.roomCode !== code ||
        typeof parsed.state !== 'object' ||
        !parsed.state ||
        typeof parsed.state.document !== 'object' ||
        !parsed.state.strokesByPage
      ) {
        console.warn(`Oda ${code} kaydı tanınmadı, yok sayılıyor.`);
        return null;
      }
      const notebook = parsed.notebook;
      if (!notebook || typeof notebook.document !== 'object' || !notebook.document || !notebook.strokesByPage) {
        delete parsed.notebook;
      }
      const files = Array.isArray(parsed.files) ? parsed.files : [];
      // Keep only files whose bytes are actually on disk.
      parsed.files = files.filter(
        (f) =>
          f &&
          typeof f.id === 'string' &&
          isValidFileId(f.id) &&
          fs.existsSync(this.filePath(code, f.id))
      );
      this.removeOrphanFiles(code, new Set(parsed.files.map((f) => f.id)));
      return parsed;
    } catch (err) {
      console.warn(`Oda ${code} kaydı okunamadı: ${(err as Error).message}`);
      return null;
    }
  }

  /** Writes room.json atomically. Synchronous variant is used on shutdown. */
  saveRoomSync(room: PersistedRoom): void {
    const dir = this.roomDir(room.roomCode);
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, 'room.json');
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(room));
    fs.renameSync(tmp, target);
  }

  async saveRoom(room: PersistedRoom): Promise<void> {
    const dir = this.roomDir(room.roomCode);
    await fsp.mkdir(dir, { recursive: true });
    const target = path.join(dir, 'room.json');
    const tmp = `${target}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    await fsp.writeFile(tmp, JSON.stringify(room));
    await fsp.rename(tmp, target);
  }

  async writeFile(code: string, fileId: string, buffer: Buffer): Promise<void> {
    const target = this.filePath(code, fileId);
    await fsp.mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await fsp.writeFile(tmp, buffer);
    await fsp.rename(tmp, target);
  }

  async deleteFile(code: string, fileId: string): Promise<void> {
    await fsp.rm(this.filePath(code, fileId), { force: true });
  }

  deleteRoom(code: string): void {
    if (!isValidRoomCode(code)) return;
    fs.rmSync(this.roomDir(code), { recursive: true, force: true });
  }

  /** Deletes files in a room folder that room.json does not reference (e.g. after a crash). */
  private removeOrphanFiles(code: string, keep: Set<string>): void {
    const dir = path.join(this.roomDir(code), 'files');
    let entries: string[];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const name of entries) {
      if (!keep.has(name)) {
        fs.rmSync(path.join(dir, name), { force: true });
      }
    }
  }

  /**
   * Deletes rooms that have not been used for longer than `maxIdleMs`.
   * `isActive` lets the caller protect rooms that still have connected devices.
   * Returns the number of rooms removed.
   */
  pruneIdleRooms(maxIdleMs: number, isActive: (code: string) => boolean, now = Date.now()): number {
    let entries: string[];
    try {
      entries = fs.readdirSync(this.roomsDir);
    } catch {
      return 0;
    }
    let removed = 0;
    for (const code of entries) {
      if (!isValidRoomCode(code) || isActive(code)) continue;
      const dir = this.roomDir(code);
      let lastActivity = 0;
      try {
        const raw = JSON.parse(fs.readFileSync(path.join(dir, 'room.json'), 'utf8')) as {
          lastActivity?: unknown;
        };
        lastActivity = typeof raw.lastActivity === 'number' ? raw.lastActivity : 0;
      } catch {
        // No readable room.json: fall back to the folder's modification time.
        try {
          lastActivity = fs.statSync(dir).mtimeMs;
        } catch {
          lastActivity = 0;
        }
      }
      if (now - lastActivity > maxIdleMs) {
        this.deleteRoom(code);
        removed += 1;
      }
    }
    return removed;
  }

  listRoomCodes(): string[] {
    try {
      return fs.readdirSync(this.roomsDir).filter(isValidRoomCode);
    } catch {
      return [];
    }
  }
}
