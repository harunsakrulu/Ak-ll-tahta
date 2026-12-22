import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import JSZip from 'jszip';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  AccessDeniedReason,
  BoardBackground,
  ClientMessage,
  ConnectedPeer,
  DocumentKind,
  PeerRole,
  RoomDocument,
  RoomState,
  ServerMessage,
  Stroke,
  StrokePoint,
  StrokeTool,
} from './src/types/sync.ts';
import {
  RoomStore,
  isValidFileId,
  isValidRoomCode,
  type PersistedRoom,
  type SavedNotebook,
} from './server/persistence.ts';
import { AttemptLimiter, RoomAuth, type TrustedDevice } from './server/auth.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// `npm start` passes --prod. Setting NODE_ENV here (instead of `NODE_ENV=production`
// in package.json) keeps the start script working on Windows as well as macOS/Linux.
if (process.argv.includes('--prod')) {
  process.env.NODE_ENV = 'production';
}

interface StoredFile {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  /** Kept in memory only when the file could not be written to disk. */
  buffer?: Buffer;
  uploadedAt: number;
}

interface PendingJoin {
  requestId: string;
  ws: WebSocket;
  role: PeerRole;
  deviceLabel: string;
  ip: string;
  requestedAt: number;
  timer: NodeJS.Timeout;
  approve: () => void;
  deny: (reason: AccessDeniedReason) => void;
}

interface RoomSession {
  state: RoomState;
  clients: Map<string, { ws: WebSocket; peer: ConnectedPeer; device: TrustedDevice }>;
  auth: RoomAuth;
  /** Devices waiting for someone in the room to press "Kabul et". */
  pending: Map<string, PendingJoin>;
  /** Number of ink points stored in the room, kept within MAX_ROOM_POINTS. */
  pointCount: number;
  files: Map<string, StoredFile>;
  /** The whiteboard notebook, set aside while a book or picture is open, so its notes are not lost. */
  notebook: SavedNotebook | null;
  totalFileBytes: number;
  lastActivity: number;
  /** Pending debounced save to disk, if any. */
  saveTimer: NodeJS.Timeout | null;
  dirty: boolean;
}

const MAX_UPLOAD_BYTES = 45 * 1024 * 1024; // 45 MB
const MAX_ROOM_FILE_BYTES = 85 * 1024 * 1024; // 85 MB per room
const MAX_ROOM_FILES = 150;
const MAX_ARCHIVE_PAGES = 120;
const MAX_DOCUMENT_PAGES = 2000;
const MAX_ARCHIVE_UNCOMPRESSED_BYTES = 60 * 1024 * 1024;
const MAX_ARCHIVE_SINGLE_IMAGE_BYTES = 8 * 1024 * 1024;
// Limits on ink, so one device cannot fill the server's memory or disk.
const MAX_STROKE_POINTS = 5000;
const MAX_POINTS_PER_MESSAGE = 1000;
const MAX_STROKES_PER_PAGE = 3000;
const MAX_ROOM_POINTS = 1_000_000;
// Access control.
const MAX_PENDING_PER_ROOM = 5;
const MAX_PENDING_PER_IP = 2;
const PENDING_TIMEOUT_MS = 2 * 60 * 1000;
// Rooms with no connected device are dropped from memory after this long.
// When persistence is on they stay on disk and are loaded again on next use.
const ROOM_MEMORY_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours

function readPositiveNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

// Where rooms and uploaded files are kept. Override with TAHTA_DATA_DIR.
const DATA_DIR = path.resolve(process.env.TAHTA_DATA_DIR || path.join(__dirname, 'data'));
// Rooms unused for this many days are deleted from disk. 0 keeps them forever.
const ROOM_DISK_TTL_DAYS = readPositiveNumberEnv('TAHTA_ROOM_TTL_DAYS', 7);
const ROOM_DISK_TTL_MS = ROOM_DISK_TTL_DAYS * 24 * 60 * 60 * 1000;
// How long to wait after the last change before writing a room to disk.
const SAVE_DEBOUNCE_MS = 1500;

// WebSocket messages that change what is saved for a room.
const STATE_CHANGING_MESSAGES = new Set<string>([
  'stroke:start',
  'stroke:points',
  'stroke:delete',
  'page:replace-strokes',
  'page:change',
  'page:add',
  'bg:change',
  'doc:set',
  'doc:append-page',
  'doc:aspect',
  'doc:pagecount',
  'viewport:update',
  'board-draw:toggle',
]);

const store: RoomStore | null = (() => {
  if (process.env.TAHTA_PERSIST === 'false') return null;
  const candidate = new RoomStore(DATA_DIR);
  return candidate.init() ? candidate : null;
})();
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);
const IMAGE_EXT_TO_MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function sanitizeHttpUrl(raw: string | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 2048) return null;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

async function storeRoomFile(
  session: RoomSession,
  name: string,
  mimeType: string,
  buffer: Buffer
): Promise<StoredFile> {
  const roomCode = session.state.roomCode;
  // Files the open document still shows must not be evicted, or its pages turn blank.
  const doc = session.state.document;
  const inUse = new Set(
    [doc.fileUrl, ...(doc.pageUrls || [])]
      .filter((u): u is string => typeof u === 'string')
      .map((u) => u.split('/').pop() || '')
  );
  // Evict oldest files if room file budget would be exceeded
  while (
    session.files.size > 0 &&
    (session.files.size >= MAX_ROOM_FILES ||
      session.totalFileBytes + buffer.length > MAX_ROOM_FILE_BYTES)
  ) {
    let oldestKey: string | undefined;
    for (const key of session.files.keys()) {
      if (!inUse.has(key)) {
        oldestKey = key;
        break;
      }
    }
    if (!oldestKey) break;
    const evicted = session.files.get(oldestKey);
    if (evicted) {
      session.totalFileBytes = Math.max(0, session.totalFileBytes - evicted.size);
      session.files.delete(oldestKey);
      if (store && !evicted.buffer) {
        store.deleteFile(roomCode, evicted.id).catch((err) => {
          console.warn(`Eski dosya silinemedi (${roomCode}/${evicted.id}):`, err.message);
        });
      }
    }
  }

  const fileId = crypto.randomBytes(8).toString('hex');
  const stored: StoredFile = {
    id: fileId,
    name,
    mimeType,
    size: buffer.length,
    uploadedAt: Date.now(),
  };

  if (store) {
    try {
      await store.writeFile(roomCode, fileId, buffer);
    } catch (err) {
      // Disk full or not writable: keep serving the file from memory instead of failing.
      console.warn(`Dosya diske yazılamadı, bellekte tutuluyor (${roomCode}):`, (err as Error).message);
      stored.buffer = buffer;
    }
  } else {
    stored.buffer = buffer;
  }

  session.files.set(fileId, stored);
  session.totalFileBytes += buffer.length;
  scheduleSave(session);
  return stored;
}

const rooms = new Map<string, RoomSession>();

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = String(crypto.randomInt(100000, 999999));
    if (!rooms.has(code) && !store?.roomExists(code)) {
      return code;
    }
  }
  return String(Date.now()).slice(-6);
}

function toPersistedRoom(session: RoomSession): PersistedRoom {
  const {
    peers: _peers,
    screenShareActive: _active,
    screenShareSenderId: _sender,
    screenShareMode: _mode,
    ...state
  } = session.state;
  return {
    version: 1,
    roomCode: session.state.roomCode,
    lastActivity: session.lastActivity,
    state,
    // Files that only live in memory cannot be restored, so they are not listed.
    files: Array.from(session.files.values())
      .filter((f) => !f.buffer)
      .map(({ id, name, mimeType, size, uploadedAt }) => ({ id, name, mimeType, size, uploadedAt })),
    notebook: session.notebook ?? undefined,
    auth: session.auth.toPersisted(),
  };
}

/** Marks a room as changed and writes it to disk shortly afterwards. */
function scheduleSave(session: RoomSession): void {
  if (!store) return;
  session.dirty = true;
  if (session.saveTimer) return;
  session.saveTimer = setTimeout(() => {
    session.saveTimer = null;
    if (!session.dirty) return;
    session.dirty = false;
    store.saveRoom(toPersistedRoom(session)).catch((err) => {
      session.dirty = true;
      console.warn(`Oda ${session.state.roomCode} diske kaydedilemedi:`, err.message);
    });
  }, SAVE_DEBOUNCE_MS);
}

/** Writes every changed room to disk right away (used on shutdown and memory eviction). */
function flushRoomSync(session: RoomSession): void {
  if (session.saveTimer) {
    clearTimeout(session.saveTimer);
    session.saveTimer = null;
  }
  if (!store || !session.dirty) return;
  try {
    store.saveRoomSync(toPersistedRoom(session));
    session.dirty = false;
  } catch (err) {
    console.warn(`Oda ${session.state.roomCode} diske kaydedilemedi:`, (err as Error).message);
  }
}

export function flushAllRoomsSync(): void {
  for (const session of rooms.values()) {
    flushRoomSync(session);
  }
}

function normalizeRoomCode(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 6);
}

function createDefaultDocument(): RoomDocument {
  return {
    id: 'whiteboard-default',
    kind: 'whiteboard',
    name: 'Akıllı Tahta Defteri',
    pageCount: 1,
    aspectRatio: 16 / 10,
  };
}

/** Returns a room from memory, or loads it from disk. Does not create new rooms. */
function getRoom(roomCode: string): RoomSession | null {
  const existing = rooms.get(roomCode);
  if (existing) return existing;
  if (!store || !isValidRoomCode(roomCode)) return null;

  const persisted = store.loadRoom(roomCode);
  if (!persisted) return null;

  const files = new Map<string, StoredFile>();
  let totalFileBytes = 0;
  for (const meta of [...persisted.files].sort((a, b) => a.uploadedAt - b.uploadedAt)) {
    const size = Number.isFinite(meta.size) && meta.size > 0 ? meta.size : 0;
    files.set(meta.id, {
      id: meta.id,
      name: String(meta.name || 'belge'),
      mimeType: String(meta.mimeType || 'application/octet-stream'),
      size,
      uploadedAt: Number(meta.uploadedAt) || 0,
    });
    totalFileBytes += size;
  }

  const session: RoomSession = {
    state: {
      ...persisted.state,
      roomCode,
      peers: [],
      screenShareActive: false,
      screenShareSenderId: null,
      screenShareMode: null,
    },
    clients: new Map(),
    auth: RoomAuth.fromPersisted(persisted.auth),
    pending: new Map(),
    pointCount:
      countRoomPoints(persisted.state.strokesByPage) + countRoomPoints(persisted.notebook?.strokesByPage ?? {}),
    files,
    notebook: persisted.notebook ?? null,
    totalFileBytes,
    lastActivity: Number(persisted.lastActivity) || Date.now(),
    saveTimer: null,
    dirty: false,
  };
  rooms.set(roomCode, session);
  return session;
}

/** Opens a new, empty room. The owner key is returned only here; the room keeps just its hash. */
function createRoom(roomCode: string): { session: RoomSession; ownerKey: string } {
  const { auth, ownerKey } = RoomAuth.create();
  const session: RoomSession = {
    state: {
      roomCode,
      document: createDefaultDocument(),
      currentPage: 1,
      background: 'white',
      strokesByPage: { 1: [] },
      viewport: { zoom: 1, panX: 0, panY: 0, locked: true },
      boardCanDraw: false,
      peers: [],
      screenShareActive: false,
      screenShareSenderId: null,
      screenShareMode: null,
    },
    clients: new Map(),
    auth,
    pending: new Map(),
    pointCount: 0,
    files: new Map(),
    notebook: null,
    totalFileBytes: 0,
    lastActivity: Date.now(),
    saveTimer: null,
    dirty: false,
  };

  rooms.set(roomCode, session);
  scheduleSave(session);
  return { session, ownerKey };
}

/**
 * Opens another document on page 1. Whiteboard notes are set aside first and come back when the
 * whiteboard is opened again; ink on books and pictures goes away with them.
 */
function openDocument(session: RoomSession, document: RoomDocument): void {
  const { state } = session;
  if (state.document.kind === 'whiteboard') {
    const hasNotes =
      state.document.pageCount > 1 || Object.values(state.strokesByPage).some((list) => list.length > 0);
    session.notebook = hasNotes
      ? { document: state.document, currentPage: state.currentPage, strokesByPage: state.strokesByPage }
      : null;
  }
  if (document.kind === 'whiteboard' && session.notebook) {
    state.document = session.notebook.document;
    state.currentPage = session.notebook.currentPage;
    state.strokesByPage = session.notebook.strokesByPage;
    session.notebook = null;
  } else {
    state.document = document;
    state.currentPage = 1;
    state.strokesByPage = { 1: [] };
  }
  session.pointCount = countRoomPoints(state.strokesByPage) + countRoomPoints(session.notebook?.strokesByPage ?? {});
}

function syncPeersList(session: RoomSession): ConnectedPeer[] {
  const peers = Array.from(session.clients.values()).map((entry) => entry.peer);
  session.state.peers = peers;
  return peers;
}

function sendJson(ws: WebSocket, msg: ServerMessage): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(msg));
  }
}

function broadcast(
  session: RoomSession,
  msg: ServerMessage,
  excludeClientId?: string
): void {
  const payload = JSON.stringify(msg);
  for (const [id, client] of session.clients.entries()) {
    if (excludeClientId && id === excludeClientId) continue;
    if (client.ws.readyState === WebSocket.OPEN) {
      client.ws.send(payload);
    }
  }
}

// ---------------------------------------------------------------------------
// Access control helpers
// ---------------------------------------------------------------------------

// Behind a reverse proxy every device has the proxy's address; set TAHTA_TRUST_PROXY=true there
// so the X-Forwarded-For address is used instead. Without a proxy that header must not be trusted.
const TRUST_PROXY = process.env.TAHTA_TRUST_PROXY === 'true';

function clientIp(req: http.IncomingMessage): string {
  if (TRUST_PROXY) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    if (forwarded) return forwarded;
  }
  return req.socket.remoteAddress || 'unknown';
}

// Wrong room codes, wrong keys and rejected requests per address: 20 per 10 minutes.
// Guessing one of 900 000 codes at that pace takes years.
const failedAttempts = new AttemptLimiter(
  readPositiveNumberEnv('TAHTA_MAX_FAILED_ATTEMPTS', 20),
  10 * 60 * 1000
);
// New rooms per address: 30 per 10 minutes (each room can hold up to 85 MB of files).
const roomCreations = new AttemptLimiter(readPositiveNumberEnv('TAHTA_MAX_NEW_ROOMS', 30), 10 * 60 * 1000);
setInterval(() => {
  failedAttempts.sweep();
  roomCreations.sweep();
}, 10 * 60 * 1000).unref();

const TOO_MANY_ATTEMPTS = 'Çok fazla hatalı deneme yapıldı. Lütfen birkaç dakika sonra tekrar deneyin.';
const ROOM_NOT_FOUND = 'Bu kodla açık bir oda yok. Kodu tahtadaki ekrandan kontrol edin.';

function sanitizeDeviceLabel(raw: unknown, role: PeerRole): string {
  const fallback = role === 'board' ? 'Akıllı Tahta' : 'Tablet';
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 48);
  return cleaned || fallback;
}

function sendAuthLists(session: RoomSession, ws?: WebSocket): void {
  const requests: ServerMessage = {
    type: 'auth:requests',
    requests: Array.from(session.pending.values()).map(({ requestId, deviceLabel, role, requestedAt }) => ({
      requestId,
      deviceLabel,
      role,
      requestedAt,
    })),
  };
  const devices: ServerMessage = {
    type: 'auth:devices',
    devices: Array.from(session.auth.devices.values()).map((d) => ({
      clientId: d.id,
      deviceLabel: d.label,
      role: d.role,
      owner: d.owner,
    })),
  };
  if (ws) {
    sendJson(ws, requests);
    sendJson(ws, devices);
  } else {
    broadcast(session, requests);
    broadcast(session, devices);
  }
}

function broadcastRequests(session: RoomSession): void {
  broadcast(session, {
    type: 'auth:requests',
    requests: Array.from(session.pending.values()).map(({ requestId, deviceLabel, role, requestedAt }) => ({
      requestId,
      deviceLabel,
      role,
      requestedAt,
    })),
  });
}

/** Approves or rejects a waiting device. Returns false if the request no longer exists. */
function resolvePending(session: RoomSession, requestId: string, accept: boolean, reason: AccessDeniedReason): boolean {
  const entry = session.pending.get(requestId);
  if (!entry) return false;
  session.pending.delete(requestId);
  clearTimeout(entry.timer);
  if (accept) {
    entry.approve();
  } else {
    if (reason === 'rejected') failedAttempts.hit(entry.ip);
    entry.deny(reason);
  }
  broadcastRequests(session);
  return true;
}

// ---------------------------------------------------------------------------
// Input checks for drawing messages
// ---------------------------------------------------------------------------

const STROKE_TOOLS = new Set<StrokeTool>(['pen', 'highlighter', 'line', 'arrow', 'rect', 'ellipse']);
const BACKGROUNDS = new Set<BoardBackground>(['white', 'grid', 'lined', 'dotted', 'chalkboard']);
const DOCUMENT_KINDS = new Set<DocumentKind>(['whiteboard', 'sample-book', 'pdf', 'image', 'gallery', 'web-zbook']);

function clampNumber(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** A page number in 1..MAX_DOCUMENT_PAGES, or null. */
function toPage(raw: unknown): number | null {
  const n = Math.floor(Number(raw));
  return Number.isFinite(n) && n >= 1 && n <= MAX_DOCUMENT_PAGES ? n : null;
}

function sanitizePoints(raw: unknown, max: number): StrokePoint[] {
  if (!Array.isArray(raw)) return [];
  const out: StrokePoint[] = [];
  for (const p of raw) {
    if (out.length >= max) break;
    if (!p || typeof p !== 'object') continue;
    const x = Number((p as StrokePoint).x);
    const y = Number((p as StrokePoint).y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const point: StrokePoint = { x: clampNumber(x, -10, 10, 0), y: clampNumber(y, -10, 10, 0) };
    const pressure = Number((p as StrokePoint).p);
    if (Number.isFinite(pressure)) point.p = clampNumber(pressure, 0, 1, 0.5);
    out.push(point);
  }
  return out;
}

function sanitizeStroke(raw: unknown, page: number, authorId: string): Stroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<Stroke>;
  if (typeof s.id !== 'string' || s.id.length === 0 || s.id.length > 80) return null;
  if (!STROKE_TOOLS.has(s.tool as StrokeTool)) return null;
  return {
    id: s.id,
    page,
    tool: s.tool as StrokeTool,
    color: typeof s.color === 'string' && s.color.length <= 40 ? s.color : '#0F172A',
    width: clampNumber(s.width, 0.0001, 1, 0.004),
    opacity: clampNumber(s.opacity, 0, 1, 1),
    points: sanitizePoints(s.points, MAX_STROKE_POINTS),
    authorId,
  };
}

function countRoomPoints(strokesByPage: Record<number, Stroke[]>): number {
  let total = 0;
  for (const list of Object.values(strokesByPage || {})) {
    if (!Array.isArray(list)) continue;
    for (const s of list) total += Array.isArray(s?.points) ? s.points.length : 0;
  }
  return total;
}

function sanitizeAspectMap(raw: unknown): Record<number, number> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<number, number> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_DOCUMENT_PAGES) break;
    const page = toPage(key);
    const ratio = Number(value);
    if (page && Number.isFinite(ratio) && ratio > 0.2 && ratio < 5) {
      out[page] = ratio;
      count += 1;
    }
  }
  return out;
}

function sanitizeFileName(raw: string): string {
  const cleaned = raw.replace(/[^\p{L}\p{N}._\- ]/gu, '').trim();
  return cleaned.slice(0, 120) || 'belge';
}

const MAX_QUICK_SNAP_BYTES = 16 * 1024 * 1024;
const snapRateMap = new Map<string, { count: number; windowStart: number }>();

function checkSnapRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = snapRateMap.get(ip);
  if (!entry || now - entry.windowStart > 60_000) {
    snapRateMap.set(ip, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= 40) return false;
  entry.count += 1;
  return true;
}

function detectImageMeta(buf: Buffer): { mime: string; aspectRatio: number } | null {
  if (buf.length < 16) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a &&
    buf.length >= 24
  ) {
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return {
      mime: 'image/png',
      aspectRatio: w > 0 && h > 0 ? w / h : 4 / 3,
    };
  }

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    let offset = 2;
    let aspectRatio = 4 / 3;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = buf[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
        offset += 2;
        continue;
      }
      const segLen = buf.readUInt16BE(offset + 2);
      if (segLen < 2 || offset + 2 + segLen > buf.length) break;
      if (
        (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) &&
        offset + 9 <= buf.length
      ) {
        const h = buf.readUInt16BE(offset + 5);
        const w = buf.readUInt16BE(offset + 7);
        if (w > 0 && h > 0) {
          aspectRatio = w / h;
        }
        break;
      }
      offset += 2 + segLen;
    }
    return { mime: 'image/jpeg', aspectRatio };
  }

  // WEBP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', aspectRatio: 4 / 3 };
  }

  return null;
}

function extractImageFromMultipart(raw: Buffer, contentType: string): Buffer | null {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (!match) return null;
  const boundary = match[1] || match[2];
  if (!boundary) return null;

  const boundaryBuf = Buffer.from(`--${boundary}`);
  const headerSep = Buffer.from('\r\n\r\n');
  let pos = raw.indexOf(boundaryBuf);

  while (pos !== -1) {
    const partStart = pos + boundaryBuf.length;
    const nextPos = raw.indexOf(boundaryBuf, partStart);
    if (nextPos === -1) break;

    const headerEnd = raw.indexOf(headerSep, partStart);
    if (headerEnd !== -1 && headerEnd < nextPos) {
      let bodyStart = headerEnd + headerSep.length;
      let bodyEnd = nextPos;
      // Trim trailing CRLF before next boundary
      if (bodyEnd >= 2 && raw[bodyEnd - 2] === 0x0d && raw[bodyEnd - 1] === 0x0a) {
        bodyEnd -= 2;
      }
      if (bodyEnd > bodyStart) {
        const slice = raw.subarray(bodyStart, bodyEnd);
        if (detectImageMeta(slice)) {
          return Buffer.from(slice);
        }
      }
    }
    pos = nextPos;
  }
  return null;
}

/** Unpacks one archive entry, giving up as soon as it grows past `maxBytes` (zip bombs). */
function readZipEntry(entry: JSZip.JSZipObject, maxBytes: number): Promise<Buffer | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const stream = entry.nodeStream();
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        stream.pause();
        stream.removeAllListeners('data');
        chunks.length = 0;
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

// Virtual adapters (Docker, virtual machines, VPNs) cannot be reached by a tablet; list them last.
const VIRTUAL_INTERFACE_RE = /^(docker|br-|veth|virbr|vmnet|vboxnet|tun|tap|tailscale|wg|zt)/i;

// Periodic cleanup of inactive rooms to keep memory bounded.
// With persistence on, idle rooms are written to disk and can be loaded again later.
setInterval(() => {
  const now = Date.now();
  for (const [code, session] of rooms.entries()) {
    if (session.clients.size === 0 && now - session.lastActivity > ROOM_MEMORY_TTL_MS) {
      flushRoomSync(session);
      rooms.delete(code);
    }
  }
}, 15 * 60 * 1000).unref();

function pruneDiskRooms(): void {
  if (!store || ROOM_DISK_TTL_MS <= 0) return;
  const removed = store.pruneIdleRooms(ROOM_DISK_TTL_MS, (code) => {
    const session = rooms.get(code);
    if (!session) return false;
    // A room still in memory counts as active if devices are connected or it was used recently.
    return session.clients.size > 0 || Date.now() - session.lastActivity <= ROOM_DISK_TTL_MS;
  });
  if (removed > 0) {
    console.log(`${removed} eski oda diskten silindi (${ROOM_DISK_TTL_DAYS} günden uzun süre kullanılmamış).`);
  }
}

if (store) {
  pruneDiskRooms();
  setInterval(pruneDiskRooms, 60 * 60 * 1000).unref();
  console.log(
    `Odalar kalıcı olarak saklanıyor: ${store.dataDir} ` +
      `(${store.listRoomCodes().length} oda, ${ROOM_DISK_TTL_DAYS > 0 ? `${ROOM_DISK_TTL_DAYS} gün kullanılmayan odalar silinir` : 'otomatik silme kapalı'}).`
  );
} else {
  console.log('Kalıcı saklama kapalı: odalar ve dosyalar sadece bellekte tutuluyor.');
}

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} alındı, odalar diske kaydediliyor...`);
  flushAllRoomsSync();
  process.exit(0);
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export interface StartServerOptions {
  /** Port to listen on. Defaults to $PORT or 3000. */
  port?: number;
  /** When the port is taken, try this many following ports too (desktop app). Default 0. */
  portSearch?: number;
  /** Folder with the built frontend (index.html). Defaults to $TAHTA_DIST_DIR or ./dist. */
  distDir?: string;
  /**
   * Optional second, HTTPS listener. Tablets need a secure page for the live camera,
   * so the desktop app serves the same app over HTTPS with a self-signed certificate.
   */
  https?: { key: string; cert: string; port: number; portSearch?: number };
}

export interface RunningServer {
  port: number;
  httpsPort: number | null;
  close(): Promise<void>;
}

/** Listens on `port`, or the next free one within `search` ports. */
function listenWithFallback(srv: http.Server | https.Server, port: number, search: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let candidate = port;
    const tryListen = () => {
      const onError = (err: NodeJS.ErrnoException) => {
        srv.off('listening', onListening);
        if (err.code === 'EADDRINUSE' && candidate < port + search) {
          candidate += 1;
          tryListen();
        } else {
          reject(err);
        }
      };
      const onListening = () => {
        srv.off('error', onError);
        const address = srv.address();
        resolve(typeof address === 'object' && address ? address.port : candidate);
      };
      srv.once('error', onError);
      srv.once('listening', onListening);
      srv.listen(candidate, '0.0.0.0');
    };
    tryListen();
  });
}

export async function startServer(options: StartServerOptions = {}): Promise<RunningServer> {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';
  let port = options.port ?? Number(process.env.PORT || 3000);
  let httpsPort: number | null = null;

  // 1-tap instant screenshot receiver for Apple Shortcuts (Kestirmeler) / external Z-Kitap apps
  app.post(
    '/api/rooms/:code/quick-snap',
    // The key is checked before the picture is read.
    (req, res, next) => {
      const ip = clientIp(req);
      if (!checkSnapRateLimit(ip) || failedAttempts.isBlocked(ip)) {
        res.status(429).json({ error: 'Çok fazla istek gönderildi. Lütfen birkaç saniye bekleyin.' });
        return;
      }

      const code = normalizeRoomCode(req.params.code || '');
      if (code.length !== 6) {
        res.status(400).json({ error: 'Geçersiz 6 haneli oda kodu.' });
        return;
      }

      // The Shortcut's address carries the room's key (?key=...), shown only to devices in the room.
      const session = getRoom(code);
      const snapKey = req.query.key ?? req.headers['x-tahta-key'];
      if (!session || !session.auth.checkSnapKey(snapKey)) {
        failedAttempts.hit(ip);
        res.status(session ? 403 : 404).json({
          error: session
            ? 'Kestirme adresindeki anahtar geçersiz. Adresi tabletteki Z-Kitap penceresinden yeniden kopyalayın.'
            : ROOM_NOT_FOUND,
        });
        return;
      }
      res.locals.session = session;
      next();
    },
    express.raw({ type: () => true, limit: MAX_QUICK_SNAP_BYTES }),
    async (req, res) => {
      const session = res.locals.session as RoomSession;
      const code = session.state.roomCode;

      const rawBody = req.body;
      if (!Buffer.isBuffer(rawBody) || rawBody.length === 0) {
        res.status(400).json({ error: 'Boş görsel gönderildi.' });
        return;
      }

      const ct = String(req.headers['content-type'] || '').toLowerCase();
      let imageBuffer: Buffer | null = null;

      if (detectImageMeta(rawBody)) {
        imageBuffer = rawBody;
      } else if (ct.includes('multipart/form-data')) {
        imageBuffer = extractImageFromMultipart(rawBody, ct);
      } else if (ct.includes('application/json') || rawBody[0] === 0x7b) {
        try {
          const parsed = JSON.parse(rawBody.toString('utf8')) as {
            image?: string;
            file?: string;
          };
          const b64Raw = parsed.image || parsed.file || '';
          const cleaned = b64Raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
          if (cleaned) {
            const decoded = Buffer.from(cleaned, 'base64');
            if (detectImageMeta(decoded)) {
              imageBuffer = decoded;
            }
          }
        } catch {
          imageBuffer = null;
        }
      }

      if (!imageBuffer) {
        res.status(400).json({
          error:
            'Geçerli bir PNG, JPG veya WEBP görseli alınamadı. Kestirmede Gövde İste: Dosya → Ekran Görüntüsü seçin.',
        });
        return;
      }

      const meta = detectImageMeta(imageBuffer);
      if (!meta) {
        res.status(400).json({ error: 'Desteklenmeyen görsel biçimi.' });
        return;
      }

      // ?test=1 only checks that the Shortcut sends a usable image; it leaves the open book alone.
      if (req.query.test === '1') {
        res.json({ ok: true, test: true, roomCode: code });
        return;
      }

      const ext = meta.mime === 'image/png' ? 'png' : meta.mime === 'image/webp' ? 'webp' : 'jpg';
      const stored = await storeRoomFile(
        session,
        `zkitap-aktarim-${Date.now()}.${ext}`,
        meta.mime,
        imageBuffer
      );
      const pageUrl = `/api/rooms/${code}/file/${stored.id}`;
      const safeAspect =
        Number.isFinite(meta.aspectRatio) && meta.aspectRatio > 0.2 && meta.aspectRatio < 5
          ? meta.aspectRatio
          : 4 / 3;

      const currentDoc = session.state.document;
      if (currentDoc.kind === 'gallery' && Array.isArray(currentDoc.pageUrls)) {
        if (currentDoc.pageUrls.length < MAX_ARCHIVE_PAGES) {
          const nextUrls = [...currentDoc.pageUrls, pageUrl];
          const nextPage = nextUrls.length;
          session.state.document = {
            ...currentDoc,
            pageCount: nextPage,
            pageUrls: nextUrls,
            aspectRatio: safeAspect,
            pageAspectRatios: {
              ...(currentDoc.pageAspectRatios || {}),
              [nextPage]: safeAspect,
            },
          };
          session.state.currentPage = nextPage;
          session.state.strokesByPage[nextPage] = [];
        }
      } else {
        openDocument(session, {
          id: `quick-snap-${Date.now()}`,
          kind: 'gallery',
          name: 'Z-Kitap Anlık Aktarım',
          pageCount: 1,
          pageUrls: [pageUrl],
          aspectRatio: safeAspect,
          pageAspectRatios: { 1: safeAspect },
        });
      }

      session.state.viewport = {
        ...session.state.viewport,
        zoom: 1,
        panX: 0,
        panY: 0,
      };
      session.lastActivity = Date.now();
      scheduleSave(session);

      broadcast(session, {
        type: 'doc:updated',
        document: session.state.document,
        currentPage: session.state.currentPage,
        strokesByPage: session.state.strokesByPage,
        senderId: 'quick-snap',
      });
      broadcast(session, {
        type: 'viewport:update',
        viewport: session.state.viewport,
        senderId: 'quick-snap',
      });

      res.json({
        ok: true,
        roomCode: code,
        page: session.state.currentPage,
        pageUrl,
      });
    }
  );

  app.use(express.json({ limit: '2mb' }));

  // Create a fresh pairing room. The owner key is shown only here: keep it to get back in.
  app.post('/api/rooms', (req, res) => {
    if (!roomCreations.hit(clientIp(req))) {
      res.status(429).json({ error: 'Çok fazla oda açıldı. Lütfen birkaç dakika sonra tekrar deneyin.' });
      return;
    }
    const roomCode = generateRoomCode();
    const { ownerKey } = createRoom(roomCode);
    res.json({ roomCode, ownerKey });
  });

  // Return local LAN URLs when self-hosted on a classroom smartboard PC without internet
  app.get('/api/lan-info', (_req, res) => {
    const interfaces = os.networkInterfaces();
    const urls: string[] = [];
    const httpsUrls: string[] = [];
    const ordered = Object.entries(interfaces).sort(
      ([a], [b]) => Number(VIRTUAL_INTERFACE_RE.test(a)) - Number(VIRTUAL_INTERFACE_RE.test(b))
    );
    for (const [, entries] of ordered) {
      if (!entries) continue;
      for (const info of entries) {
        if (
          info.family === 'IPv4' &&
          !info.internal &&
          !info.address.startsWith('169.254.')
        ) {
          urls.push(`http://${info.address}:${port}`);
          if (httpsPort) httpsUrls.push(`https://${info.address}:${httpsPort}`);
        }
      }
    }
    res.json({ port, lanUrls: urls, httpsPort, httpsUrls });
  });

  // Check if a room exists. Wrong codes count towards the guessing limit.
  app.get('/api/rooms/:code', (req, res) => {
    const ip = clientIp(req);
    if (failedAttempts.isBlocked(ip)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS });
      return;
    }
    const code = normalizeRoomCode(req.params.code || '');
    if (code.length !== 6) {
      res.status(400).json({ error: 'Geçersiz oda kodu.' });
      return;
    }
    const session = getRoom(code);
    if (!session) failedAttempts.hit(ip);
    res.json({ exists: Boolean(session), roomCode: code });
  });

  /**
   * Uploads need a device that is in the room: the X-Tahta-Auth header carries "id.secret".
   * Runs before the body is read, so strangers cannot fill the board's memory with big files.
   */
  const authorizeUpload: express.RequestHandler = (req, res, next) => {
    const ip = clientIp(req);
    if (failedAttempts.isBlocked(ip)) {
      res.status(429).json({ error: TOO_MANY_ATTEMPTS });
      return;
    }
    const code = normalizeRoomCode(req.params.code || '');
    const session = code.length === 6 ? getRoom(code) : null;
    if (!session) {
      failedAttempts.hit(ip);
      res.status(404).json({ error: ROOM_NOT_FOUND });
      return;
    }
    const [id, secret] = String(req.headers['x-tahta-auth'] || '').split('.');
    if (!session.auth.verifyDevice(id, secret)) {
      failedAttempts.hit(ip);
      res.status(403).json({ error: 'Bu cihaz odaya bağlı değil. Sayfayı yenileyip tekrar bağlanın.' });
      return;
    }
    res.locals.session = session;
    next();
  };

  // Upload a PDF book or image page to a room
  app.post(
    '/api/rooms/:code/upload',
    authorizeUpload,
    express.raw({
      type: (req) => {
        const ct = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        return ALLOWED_MIME_TYPES.has(ct);
      },
      limit: MAX_UPLOAD_BYTES,
    }),
    async (req, res) => {
      const session = res.locals.session as RoomSession;
      const code = session.state.roomCode;

      const contentType = (req.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();

      if (!ALLOWED_MIME_TYPES.has(contentType)) {
        res.status(415).json({
          error: 'Sadece PDF, PNG, JPG veya WEBP dosyaları desteklenir.',
        });
        return;
      }

      const bodyBuffer = req.body;
      if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length === 0) {
        res.status(400).json({ error: 'Boş dosya gönderildi.' });
        return;
      }

      const rawNameHeader = req.headers['x-file-name'];
      let decodedName = 'belge';
      if (typeof rawNameHeader === 'string') {
        try {
          decodedName = decodeURIComponent(rawNameHeader);
        } catch {
          decodedName = rawNameHeader;
        }
      }

      // Go by the file's content, not its name: a renamed file would open as a broken page on the board.
      const isPdf = bodyBuffer.subarray(0, 1024).includes('%PDF-');
      const mimeType = contentType === 'application/pdf' ? (isPdf ? contentType : null) : detectImageMeta(bodyBuffer)?.mime;
      if (!mimeType) {
        res.status(415).json({
          error:
            contentType === 'application/pdf'
              ? 'Bu dosya geçerli bir PDF değil. Dosyayı tablette açıp kontrol edin.'
              : 'Bu dosya geçerli bir PNG, JPG veya WEBP görseli değil.',
        });
        return;
      }

      const fileName = sanitizeFileName(decodedName);
      const stored = await storeRoomFile(session, fileName, mimeType, bodyBuffer);
      session.lastActivity = Date.now();

      const fileUrl = `/api/rooms/${code}/file/${stored.id}`;
      res.json({
        fileId: stored.id,
        fileUrl,
        fileName,
        mimeType,
        size: bodyBuffer.length,
      });
    }
  );

  // Upload and safely unpack a Z-Kitap / EPUB / CBZ / ZIP archive of book pages
  app.post(
    '/api/rooms/:code/upload-zbook',
    authorizeUpload,
    express.raw({
      // Browsers label .zip/.cbz/.epub files inconsistently (application/x-cbz, application/x-zip...),
      // so accept any type here; JSZip rejects anything that is not really an archive.
      type: () => true,
      limit: MAX_UPLOAD_BYTES,
    }),
    async (req, res) => {
      const session = res.locals.session as RoomSession;
      const code = session.state.roomCode;

      const bodyBuffer = req.body;
      if (!Buffer.isBuffer(bodyBuffer) || bodyBuffer.length === 0) {
        res.status(400).json({ error: 'Boş Z-Kitap arşivi gönderildi.' });
        return;
      }

      const rawNameHeader = req.headers['x-file-name'];
      let decodedName = 'Z-Kitap';
      if (typeof rawNameHeader === 'string') {
        try {
          decodedName = decodeURIComponent(rawNameHeader);
        } catch {
          decodedName = rawNameHeader;
        }
      }
      const archiveName = sanitizeFileName(decodedName).replace(/\.(zip|cbz|epub)$/i, '') || 'Z-Kitap';

      try {
        const zip = await JSZip.loadAsync(bodyBuffer);
        const imageEntries: Array<{ name: string; mime: string; entry: JSZip.JSZipObject }> = [];

        for (const [entryPath, entry] of Object.entries(zip.files)) {
          if (entry.dir) continue;
          const baseName = path.posix.basename(entryPath);
          if (
            entryPath.includes('__MACOSX/') ||
            baseName.startsWith('.') ||
            entryPath.includes('..')
          ) {
            continue;
          }
          const ext = path.posix.extname(baseName).toLowerCase();
          const mime = IMAGE_EXT_TO_MIME[ext];
          if (!mime) continue;
          imageEntries.push({ name: entryPath, mime, entry });
        }

        if (imageEntries.length === 0) {
          res.status(400).json({
            error:
              'Bu pakette sayfa görseli bulunamadı. Görsel sayfalı ZIP/EPUB/CBZ arşivi, PDF veya çoklu ekran görüntüsü yükleyebilirsiniz.',
          });
          return;
        }

        // Natural numeric ordering (sayfa2.jpg before sayfa10.jpg)
        imageEntries.sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
        );

        const limited = imageEntries.slice(0, MAX_ARCHIVE_PAGES);
        const pageUrls: string[] = [];
        let totalExtractedBytes = 0;

        for (let i = 0; i < limited.length; i++) {
          const item = limited[i];
          const imgBuffer = await readZipEntry(item.entry, MAX_ARCHIVE_SINGLE_IMAGE_BYTES);
          if (!imgBuffer || imgBuffer.length === 0) {
            continue;
          }
          totalExtractedBytes += imgBuffer.length;
          if (totalExtractedBytes > MAX_ARCHIVE_UNCOMPRESSED_BYTES) {
            break;
          }
          const stored = await storeRoomFile(
            session,
            `${archiveName}-s${i + 1}`,
            item.mime,
            imgBuffer
          );
          pageUrls.push(`/api/rooms/${code}/file/${stored.id}`);
        }

        if (pageUrls.length === 0) {
          res.status(400).json({ error: 'Paketten uygun boyutta sayfa çıkarılamadı.' });
          return;
        }

        session.lastActivity = Date.now();
        res.json({
          bookName: archiveName,
          pageCount: pageUrls.length,
          pageUrls,
        });
      } catch {
        res.status(400).json({
          error:
            'Z-Kitap paketi okunamadı. Geçerli bir ZIP, EPUB veya CBZ dosyası seçtiğinizden emin olun.',
        });
      }
    }
  );

  // Serve uploaded room document safely
  app.get('/api/rooms/:code/file/:fileId', (req, res) => {
    const code = normalizeRoomCode(req.params.code || '');
    const fileId = String(req.params.fileId || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
    const session = code.length === 6 ? getRoom(code) : null;
    const file = session?.files.get(fileId);

    if (!file) {
      res.status(404).json({ error: 'Dosya bulunamadı.' });
      return;
    }

    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');

    if (file.buffer) {
      res.setHeader('Content-Length', String(file.buffer.length));
      res.send(file.buffer);
      return;
    }

    if (!store || !isValidFileId(fileId)) {
      res.status(404).json({ error: 'Dosya bulunamadı.' });
      return;
    }
    const filePath = store.filePath(code, fileId);
    const stream = fs.createReadStream(filePath);
    stream.on('open', () => {
      res.setHeader('Content-Length', String(file.size));
      stream.pipe(res);
    });
    stream.on('error', () => {
      if (!res.headersSent) {
        res.status(404).json({ error: 'Dosya bulunamadı.' });
      } else {
        res.destroy();
      }
    });
  });

  const server = http.createServer(app);

  // Real-time WebSocket server mounted strictly on /ws via manual upgrade routing
  // Drawing messages are small; 4 MB leaves plenty of room for a long stroke or a page of ink.
  const wss = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024 * 1024 });

  const secureServer = options.https
    ? https.createServer({ key: options.https.key, cert: options.https.cert }, app)
    : null;

  const handleUpgrade = (request: http.IncomingMessage, socket: import('node:stream').Duplex, head: Buffer) => {
    // Not `new URL()`: it throws on addresses like "//", and an exception here would stop the whole server.
    const pathname = (request.url || '/').split('?')[0];
    if (pathname === '/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
      return;
    }
    if (isProd) {
      // Nobody else answers upgrades in production; leaving the socket open would leak it.
      socket.destroy();
      return;
    }
    // Other paths (e.g. Vite's HMR socket in development) are handled by their own listeners.
  };
  server.on('upgrade', handleUpgrade);
  secureServer?.on('upgrade', handleUpgrade);

  // Frontend serving (Vite dev middleware in dev, static dist in prod)
  if (!isProd) {
    app.use((req, res, next) => {
      if (
        req.path === '/' ||
        req.path === '/index.html' ||
        req.path === '/dev-sw.js'
      ) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
        res.setHeader('Pragma', 'no-cache');
        res.setHeader('Expires', '0');
      }
      next();
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        // Uploaded files are written under the data folder; Vite must not watch them.
        watch: process.env.DISABLE_HMR === 'true' ? null : { ignored: (watchedPath: string) => path.resolve(watchedPath).startsWith(DATA_DIR) },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server, path: '/__vite_hmr' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(options.distDir || process.env.TAHTA_DIST_DIR || path.join(__dirname, 'dist'));
    if (!fs.existsSync(path.join(distPath, 'index.html'))) {
      console.warn('dist/index.html bulunamadı. Önce "npm run build" çalıştırın.');
    }
    app.use('/api', (_req, res) => {
      res.status(404).json({ error: 'Böyle bir adres yok.' });
    });
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  // Too-large uploads and broken requests get a short JSON answer instead of Express's HTML page.
  app.use((err: { status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const status = err?.status && err.status >= 400 && err.status < 600 ? err.status : 500;
    if (status === 500) console.warn('İstek işlenemedi:', err);
    res.status(status).json({
      error: status === 413 ? 'Dosya çok büyük.' : 'İstek işlenemedi.',
    });
  });

  wss.on('connection', (ws, request: http.IncomingMessage) => {
    const ip = clientIp(request);
    let activeRoom: RoomSession | null = null;
    let activeClientId: string | null = null;
    let activeDevice: TrustedDevice | null = null;
    // Set while this socket waits for someone in the room to approve it.
    let pendingIn: { session: RoomSession; requestId: string } | null = null;

    // Without an 'error' listener, ws re-throws socket errors (e.g. an oversized frame)
    // as an uncaught exception and the whole server process exits.
    ws.on('error', (err) => {
      console.warn('WebSocket error:', err.message);
    });

    ws.on('message', (raw) => {
      try {
        handleClientMessage(raw);
      } catch (err) {
        // A single malformed message must never take down every room on the server.
        console.warn('WebSocket message handling failed:', err);
      }
    });

    const leaveCurrentRoom = () => {
      if (pendingIn) {
        const { session, requestId } = pendingIn;
        pendingIn = null;
        const entry = session.pending.get(requestId);
        if (entry && entry.ws === ws) {
          clearTimeout(entry.timer);
          session.pending.delete(requestId);
          broadcastRequests(session);
        }
      }
      if (activeRoom && activeClientId && activeRoom.clients.get(activeClientId)?.ws === ws) {
        activeRoom.clients.delete(activeClientId);
        if (activeRoom.state.screenShareSenderId === activeClientId) {
          activeRoom.state.screenShareActive = false;
          activeRoom.state.screenShareSenderId = null;
          activeRoom.state.screenShareMode = null;
          broadcast(activeRoom, { type: 'rtc:status', active: false, mode: null, senderId: null });
        }
        const remaining = syncPeersList(activeRoom);
        broadcast(activeRoom, { type: 'peers:updated', peers: remaining });
      }
      activeRoom = null;
      activeClientId = null;
      activeDevice = null;
    };

    /** Lets this socket into the room as `device` and sends it the room. */
    const admit = (session: RoomSession, device: TrustedDevice, secret?: string, viaQr = false) => {
      activeRoom = session;
      activeClientId = device.id;
      activeDevice = device;
      device.lastSeen = Date.now();

      // A device reconnecting with its secret replaces its old, possibly half-open socket.
      const previous = session.clients.get(device.id);
      if (previous && previous.ws !== ws) {
        previous.ws.terminate();
      }

      const peer: ConnectedPeer = {
        clientId: device.id,
        role: device.role,
        deviceLabel: device.label,
        connectedAt: Date.now(),
      };
      session.clients.set(device.id, { ws, peer, device });
      session.lastActivity = Date.now();
      scheduleSave(session);
      const peers = syncPeersList(session);

      sendJson(ws, {
        type: 'auth:session',
        clientId: device.id,
        role: device.role,
        owner: device.owner,
        secret,
        snapKey: session.auth.snapKey,
        pairToken: session.auth.pairToken,
      });
      // Send authoritative full state to joining client
      sendJson(ws, { type: 'room:state', state: session.state });
      sendAuthLists(session, ws);
      // Notify other peers about updated presence
      broadcast(session, { type: 'peers:updated', peers }, device.id);
      if (secret) {
        // A new device: everyone's device list changes.
        broadcast(session, {
          type: 'auth:devices',
          devices: Array.from(session.auth.devices.values()).map((d) => ({
            clientId: d.id,
            deviceLabel: d.label,
            role: d.role,
            owner: d.owner,
          })),
        }, device.id);
      }
      if (viaQr) {
        broadcast(session, { type: 'auth:pairing', pairToken: session.auth.pairToken }, device.id);
        broadcast(
          session,
          { type: 'auth:joined', clientId: device.id, deviceLabel: device.label, role: device.role },
          device.id
        );
      }
    };

    const handleJoin = (msg: Extract<ClientMessage, { type: 'join' }>) => {
      const code = normalizeRoomCode(String(msg.roomCode || ''));
      if (code.length !== 6) {
        sendJson(ws, { type: 'error', message: 'Oda kodu 6 haneli olmalıdır.' });
        return;
      }
      if (failedAttempts.isBlocked(ip)) {
        sendJson(ws, { type: 'error', code: 'rate-limited', message: TOO_MANY_ATTEMPTS });
        return;
      }

      // Already in this room on this socket (e.g. the second join after replaying offline changes).
      if (activeRoom && activeClientId && activeRoom.state.roomCode === code && activeRoom.clients.get(activeClientId)?.ws === ws) {
        sendJson(ws, { type: 'room:state', state: activeRoom.state });
        return;
      }
      if (pendingIn && pendingIn.session.state.roomCode === code && pendingIn.session.pending.has(pendingIn.requestId)) {
        return;
      }

      leaveCurrentRoom();

      const session = getRoom(code);
      if (!session) {
        failedAttempts.hit(ip);
        sendJson(ws, { type: 'error', code: 'room-not-found', message: ROOM_NOT_FOUND });
        return;
      }

      const role: PeerRole = msg.role === 'board' ? 'board' : 'tablet';
      const label = sanitizeDeviceLabel(msg.deviceLabel, role);

      const known = msg.auth ? session.auth.verifyDevice(msg.auth.clientId, msg.auth.secret) : null;
      if (known) {
        admit(session, known);
        return;
      }
      if (msg.ownerKey !== undefined && session.auth.checkOwnerKey(msg.ownerKey)) {
        const { device, secret } = session.auth.addDevice(role, label, true);
        admit(session, device, secret);
        return;
      }
      if (msg.pairToken !== undefined && session.auth.consumePairToken(msg.pairToken)) {
        const { device, secret } = session.auth.addDevice(role, label, false);
        admit(session, device, secret, true);
        return;
      }
      if (msg.ownerKey !== undefined || msg.auth !== undefined) {
        // A wrong key is worth counting; an expired QR token is not (someone scanned an old photo).
        if (!msg.auth || !session.auth.devices.has(String(msg.auth.clientId))) failedAttempts.hit(ip);
      }

      // Nothing that lets it in: ask the devices already in the room.
      let fromThisIp = 0;
      for (const entry of session.pending.values()) if (entry.ip === ip) fromThisIp += 1;
      if (session.pending.size >= MAX_PENDING_PER_ROOM || fromThisIp >= MAX_PENDING_PER_IP) {
        sendJson(ws, { type: 'auth:denied', reason: 'busy' });
        return;
      }

      const requestId = crypto.randomBytes(8).toString('hex');
      const entry: PendingJoin = {
        requestId,
        ws,
        role,
        deviceLabel: label,
        ip,
        requestedAt: Date.now(),
        timer: setTimeout(() => resolvePending(session, requestId, false, 'timeout'), PENDING_TIMEOUT_MS),
        approve: () => {
          pendingIn = null;
          if (ws.readyState !== WebSocket.OPEN) return;
          const { device, secret } = session.auth.addDevice(role, label, false);
          admit(session, device, secret);
        },
        deny: (reason) => {
          pendingIn = null;
          sendJson(ws, { type: 'auth:denied', reason });
        },
      };
      entry.timer.unref?.();
      session.pending.set(requestId, entry);
      pendingIn = { session, requestId };
      sendJson(ws, { type: 'auth:pending', requestId });
      broadcastRequests(session);
    };

    const handleClientMessage = (raw: WebSocket.RawData) => {
      let msg: ClientMessage;
      try {
        msg = JSON.parse(raw.toString()) as ClientMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        sendJson(ws, { type: 'pong' });
        return;
      }

      if (msg.type === 'join') {
        handleJoin(msg);
        return;
      }

      // Everything below needs a device that is in the room.
      if (!activeRoom || !activeClientId || activeRoom.clients.get(activeClientId)?.ws !== ws) {
        return;
      }

      activeRoom.lastActivity = Date.now();

      if (msg.type === 'auth:decide') {
        resolvePending(activeRoom, String(msg.requestId), Boolean(msg.accept), 'rejected');
        return;
      }

      if (msg.type === 'auth:revoke') {
        const targetId = String(msg.clientId);
        const target = activeRoom.auth.devices.get(targetId);
        // Nobody removes themselves this way, and only the room's owner devices can remove an owner device.
        if (!target || targetId === activeClientId || (target.owner && !activeDevice?.owner)) {
          sendJson(ws, { type: 'error', message: 'Bu cihaz odadan çıkarılamaz.' });
          return;
        }
        activeRoom.auth.removeDevice(targetId);
        const connected = activeRoom.clients.get(targetId);
        if (connected) {
          activeRoom.clients.delete(targetId);
          sendJson(connected.ws, { type: 'auth:denied', reason: 'revoked' });
          connected.ws.close(4003, 'revoked');
          if (activeRoom.state.screenShareSenderId === targetId) {
            activeRoom.state.screenShareActive = false;
            activeRoom.state.screenShareSenderId = null;
            activeRoom.state.screenShareMode = null;
            broadcast(activeRoom, { type: 'rtc:status', active: false, mode: null, senderId: null });
          }
          broadcast(activeRoom, { type: 'peers:updated', peers: syncPeersList(activeRoom) });
        }
        sendAuthLists(activeRoom);
        scheduleSave(activeRoom);
        return;
      }

      const room = activeRoom;

      switch (msg.type) {
        case 'stroke:start': {
          const page = toPage(msg.stroke?.page ?? 1);
          if (!page) break;
          const safeStroke = sanitizeStroke(msg.stroke, page, activeClientId);
          if (!safeStroke) break;
          const list = room.state.strokesByPage[page] || [];
          if (
            list.length >= MAX_STROKES_PER_PAGE ||
            room.pointCount + safeStroke.points.length > MAX_ROOM_POINTS
          ) {
            break;
          }
          // Idempotent check
          if (!list.some((s) => s.id === safeStroke.id)) {
            list.push(safeStroke);
            room.pointCount += safeStroke.points.length;
            activeRoom.state.strokesByPage[page] = list;
            broadcast(
              activeRoom,
              { type: 'stroke:start', stroke: safeStroke, senderId: activeClientId },
              activeClientId
            );
          }
          break;
        }

        case 'stroke:points': {
          const page = toPage(msg.page);
          const list = page ? room.state.strokesByPage[page] : undefined;
          const incoming = sanitizePoints(msg.points, MAX_POINTS_PER_MESSAGE);
          if (page && list && incoming.length > 0) {
            const target = list.find((s) => s.id === msg.strokeId);
            if (target) {
              let accepted = incoming;
              if (target.tool === 'pen' || target.tool === 'highlighter') {
                const allowed = Math.min(
                  MAX_STROKE_POINTS - target.points.length,
                  MAX_ROOM_POINTS - room.pointCount
                );
                if (allowed <= 0) break;
                accepted = incoming.slice(0, allowed);
                target.points.push(...accepted);
                room.pointCount += accepted.length;
              } else {
                // Shape tools only need start + latest endpoint
                const first = target.points[0] || incoming[0];
                const last = incoming[incoming.length - 1];
                room.pointCount += 2 - target.points.length;
                target.points = [first, last];
              }
              broadcast(
                activeRoom,
                {
                  type: 'stroke:points',
                  strokeId: target.id,
                  page,
                  points: accepted,
                  senderId: activeClientId,
                },
                activeClientId
              );
            }
          }
          break;
        }

        case 'stroke:end': {
          const page = toPage(msg.page);
          if (!page || typeof msg.strokeId !== 'string' || msg.strokeId.length > 80) break;
          broadcast(
            activeRoom,
            {
              type: 'stroke:end',
              strokeId: msg.strokeId,
              page,
              senderId: activeClientId,
            },
            activeClientId
          );
          break;
        }

        case 'stroke:delete': {
          const page = toPage(msg.page);
          const list = page ? room.state.strokesByPage[page] : undefined;
          if (page && list) {
            const removed = list.filter((s) => s.id === msg.strokeId);
            const next = list.filter((s) => s.id !== msg.strokeId);
            if (next.length !== list.length) {
              room.pointCount = Math.max(0, room.pointCount - countRoomPoints({ 1: removed }));
              activeRoom.state.strokesByPage[page] = next;
              broadcast(
                activeRoom,
                {
                  type: 'stroke:delete',
                  strokeId: msg.strokeId,
                  page,
                  senderId: activeClientId,
                },
                activeClientId
              );
            }
          }
          break;
        }

        case 'page:replace-strokes': {
          const page = toPage(msg.page);
          if (!page) break;
          const safeStrokes: Stroke[] = [];
          const seen = new Set<string>();
          for (const raw of Array.isArray(msg.strokes) ? msg.strokes.slice(0, MAX_STROKES_PER_PAGE) : []) {
            const clean = sanitizeStroke(raw, page, (raw as Stroke)?.authorId ? String((raw as Stroke).authorId).slice(0, 64) : activeClientId);
            if (clean && !seen.has(clean.id)) {
              seen.add(clean.id);
              safeStrokes.push(clean);
            }
          }
          const before = countRoomPoints({ 1: room.state.strokesByPage[page] || [] });
          const after = countRoomPoints({ 1: safeStrokes });
          if (room.pointCount - before + after > MAX_ROOM_POINTS) break;
          room.pointCount = room.pointCount - before + after;
          activeRoom.state.strokesByPage[page] = safeStrokes;
          broadcast(
            activeRoom,
            {
              type: 'page:replace-strokes',
              page,
              strokes: safeStrokes,
              senderId: activeClientId,
            },
            activeClientId
          );
          break;
        }

        case 'page:change': {
          const maxPage = Math.max(1, activeRoom.state.document.pageCount);
          const nextPage = Math.min(maxPage, toPage(msg.page) ?? 1);
          activeRoom.state.currentPage = nextPage;
          if (!activeRoom.state.strokesByPage[nextPage]) {
            activeRoom.state.strokesByPage[nextPage] = [];
          }
          broadcast(
            activeRoom,
            { type: 'page:change', page: nextPage, senderId: activeClientId },
            activeClientId
          );
          break;
        }

        case 'page:add': {
          if (activeRoom.state.document.kind === 'whiteboard') {
            const nextCount = Math.min(50, activeRoom.state.document.pageCount + 1);
            activeRoom.state.document = {
              ...activeRoom.state.document,
              pageCount: nextCount,
            };
            activeRoom.state.currentPage = nextCount;
            if (!activeRoom.state.strokesByPage[nextCount]) {
              activeRoom.state.strokesByPage[nextCount] = [];
            }
            broadcast(activeRoom, {
              type: 'doc:updated',
              document: activeRoom.state.document,
              currentPage: activeRoom.state.currentPage,
              strokesByPage: activeRoom.state.strokesByPage,
              senderId: activeClientId,
            });
          }
          break;
        }

        case 'bg:change': {
          if (!BACKGROUNDS.has(msg.background)) break;
          activeRoom.state.background = msg.background;
          broadcast(
            activeRoom,
            { type: 'bg:change', background: msg.background, senderId: activeClientId },
            activeClientId
          );
          break;
        }

        case 'doc:set': {
          if (!msg.document || typeof msg.document !== 'object' || !DOCUMENT_KINDS.has(msg.document.kind)) {
            break;
          }
          let safeWebUrl: string | undefined;
          if (msg.document.kind === 'web-zbook') {
            const validated = sanitizeHttpUrl(msg.document.webUrl);
            if (!validated) {
              sendJson(ws, {
                type: 'error',
                message: 'Lütfen geçerli bir https:// Z-Kitap bağlantısı girin.',
              });
              break;
            }
            safeWebUrl = validated;
          }

          const safePageUrls = Array.isArray(msg.document.pageUrls)
            ? msg.document.pageUrls
                .filter((u): u is string => typeof u === 'string' && u.startsWith('/api/rooms/') && u.length <= 300)
                .slice(0, MAX_ARCHIVE_PAGES)
            : undefined;

          const computedCount =
            msg.document.kind === 'gallery' && safePageUrls && safePageUrls.length > 0
              ? safePageUrls.length
              : Math.floor(clampNumber(msg.document.pageCount, 1, MAX_DOCUMENT_PAGES, 1));

          // Only known fields are kept, so a document cannot smuggle large or odd data into the room.
          const fileUrl =
            typeof msg.document.fileUrl === 'string' &&
            msg.document.fileUrl.startsWith('/api/rooms/') &&
            msg.document.fileUrl.length <= 300
              ? msg.document.fileUrl
              : undefined;
          const nextDoc: RoomDocument = {
            id:
              typeof msg.document.id === 'string' && msg.document.id.length > 0
                ? msg.document.id.slice(0, 80)
                : `doc-${Date.now()}`,
            kind: msg.document.kind,
            name: sanitizeFileName(String(msg.document.name || 'Belge')),
            pageCount: computedCount,
            fileUrl,
            mimeType:
              typeof msg.document.mimeType === 'string' ? msg.document.mimeType.slice(0, 80) : undefined,
            pageAspectRatios: sanitizeAspectMap(msg.document.pageAspectRatios),
            pageUrls: safePageUrls,
            webUrl: safeWebUrl,
            aspectRatio:
              Number.isFinite(msg.document.aspectRatio) && msg.document.aspectRatio > 0.2
                ? msg.document.aspectRatio
                : 4 / 3,
          };
          // Opening the whiteboard while it is already open must not wipe it.
          if (nextDoc.kind === 'whiteboard' && activeRoom.state.document.kind === 'whiteboard') break;
          openDocument(activeRoom, nextDoc);
          activeRoom.state.viewport = {
            ...activeRoom.state.viewport,
            zoom: 1,
            panX: 0,
            panY: 0,
          };
          broadcast(activeRoom, {
            type: 'doc:updated',
            document: activeRoom.state.document,
            currentPage: activeRoom.state.currentPage,
            strokesByPage: activeRoom.state.strokesByPage,
            senderId: activeClientId,
          });
          broadcast(activeRoom, {
            type: 'viewport:update',
            viewport: activeRoom.state.viewport,
            senderId: activeClientId,
          });
          break;
        }

        case 'doc:append-page': {
          if (typeof msg.pageUrl !== 'string' || !msg.pageUrl.startsWith('/api/rooms/') || msg.pageUrl.length > 300) {
            break;
          }
          const currentDoc = activeRoom.state.document;
          const existingUrls =
            currentDoc.kind === 'gallery' && Array.isArray(currentDoc.pageUrls)
              ? currentDoc.pageUrls
              : currentDoc.kind === 'image' && currentDoc.fileUrl
                ? [currentDoc.fileUrl]
                : [];

          const nextUrls = [...existingUrls, msg.pageUrl].slice(0, MAX_ARCHIVE_PAGES);
          const nextPageNum = nextUrls.length;
          const nextRatios = { ...(currentDoc.pageAspectRatios || {}) };
          if (msg.aspectRatio && Number.isFinite(msg.aspectRatio) && msg.aspectRatio > 0.2 && msg.aspectRatio < 5) {
            nextRatios[nextPageNum] = msg.aspectRatio;
          }

          const nextDoc: RoomDocument = {
            id: existingUrls.length > 0 ? currentDoc.id : `zbook-deck-${Date.now()}`,
            kind: 'gallery',
            name:
              existingUrls.length > 0
                ? currentDoc.name
                : sanitizeFileName(String(msg.name || 'Z-Kitap Sayfaları')),
            pageCount: nextPageNum,
            pageUrls: nextUrls,
            aspectRatio: nextRatios[nextPageNum] || currentDoc.aspectRatio || 4 / 3,
            pageAspectRatios: nextRatios,
          };
          if (existingUrls.length === 0) {
            // A new gallery starts clean; ink from the previous document must not carry over.
            openDocument(activeRoom, nextDoc);
          } else {
            activeRoom.state.document = nextDoc;
          }
          activeRoom.state.currentPage = nextPageNum;
          if (!activeRoom.state.strokesByPage[nextPageNum]) {
            activeRoom.state.strokesByPage[nextPageNum] = [];
          }
          broadcast(activeRoom, {
            type: 'doc:updated',
            document: activeRoom.state.document,
            currentPage: nextPageNum,
            strokesByPage: activeRoom.state.strokesByPage,
            senderId: activeClientId,
          });
          break;
        }

        case 'doc:aspect': {
          const page = toPage(msg.page);
          if (page && Number.isFinite(msg.aspectRatio) && msg.aspectRatio > 0.2 && msg.aspectRatio < 5) {
            const existingMap = activeRoom.state.document.pageAspectRatios || {};
            activeRoom.state.document = {
              ...activeRoom.state.document,
              aspectRatio: page === activeRoom.state.currentPage ? msg.aspectRatio : activeRoom.state.document.aspectRatio,
              pageAspectRatios: { ...existingMap, [page]: msg.aspectRatio },
            };
            broadcast(
              activeRoom,
              {
                type: 'doc:aspect',
                page,
                aspectRatio: msg.aspectRatio,
                senderId: activeClientId,
              },
              activeClientId
            );
          }
          break;
        }

        case 'doc:pagecount': {
          const doc = activeRoom.state.document;
          if (doc.id !== msg.docId || doc.kind !== 'pdf') break;
          const pageCount = Math.max(1, Math.min(MAX_DOCUMENT_PAGES, Math.floor(Number(msg.pageCount) || 1)));
          if (pageCount === doc.pageCount) break;
          activeRoom.state.document = { ...doc, pageCount };
          activeRoom.state.currentPage = Math.min(activeRoom.state.currentPage, pageCount);
          broadcast(activeRoom, {
            type: 'doc:updated',
            document: activeRoom.state.document,
            currentPage: activeRoom.state.currentPage,
            strokesByPage: activeRoom.state.strokesByPage,
            senderId: activeClientId,
          });
          break;
        }

        case 'viewport:update': {
          activeRoom.state.viewport = {
            zoom: Math.min(4, Math.max(1, Number(msg.viewport.zoom) || 1)),
            panX: clampNumber(msg.viewport.panX, -50, 50, 0),
            panY: clampNumber(msg.viewport.panY, -50, 50, 0),
            locked: Boolean(msg.viewport.locked),
          };
          broadcast(
            activeRoom,
            {
              type: 'viewport:update',
              viewport: activeRoom.state.viewport,
              senderId: activeClientId,
            },
            activeClientId
          );
          break;
        }

        case 'board-draw:toggle': {
          activeRoom.state.boardCanDraw = Boolean(msg.enabled);
          broadcast(
            activeRoom,
            {
              type: 'board-draw:toggle',
              enabled: activeRoom.state.boardCanDraw,
              senderId: activeClientId,
            },
            activeClientId
          );
          break;
        }

        case 'laser:move': {
          const page = toPage(msg.page);
          if (!page) break;
          broadcast(
            activeRoom,
            {
              type: 'laser:move',
              x: clampNumber(msg.x, -10, 10, 0),
              y: clampNumber(msg.y, -10, 10, 0),
              page,
              color: typeof msg.color === 'string' ? msg.color.slice(0, 40) : '#EF4444',
              senderId: activeClientId,
            },
            activeClientId
          );
          break;
        }

        case 'laser:end': {
          broadcast(
            activeRoom,
            { type: 'laser:end', senderId: activeClientId },
            activeClientId
          );
          break;
        }

        case 'rtc:status': {
          activeRoom.state.screenShareActive = Boolean(msg.active);
          activeRoom.state.screenShareSenderId = msg.active ? activeClientId : null;
          activeRoom.state.screenShareMode = msg.active ? (msg.mode === 'camera' ? 'camera' : 'screen') : null;
          broadcast(activeRoom, {
            type: 'rtc:status',
            active: activeRoom.state.screenShareActive,
            mode: activeRoom.state.screenShareMode,
            senderId: activeRoom.state.screenShareSenderId,
          });
          break;
        }

        case 'rtc:request-offer': {
          const target = activeRoom.clients.get(msg.targetId);
          if (target) {
            sendJson(target.ws, {
              type: 'rtc:request-offer',
              senderId: activeClientId,
            });
          }
          break;
        }

        case 'rtc:signal': {
          const target = activeRoom.clients.get(msg.targetId);
          if (target) {
            sendJson(target.ws, {
              type: 'rtc:signal',
              senderId: activeClientId,
              signal: msg.signal,
            });
          }
          break;
        }

        case 'board:request-share': {
          broadcast(
            activeRoom,
            { type: 'board:request-share', senderId: activeClientId },
            activeClientId
          );
          break;
        }
      }

      if (STATE_CHANGING_MESSAGES.has(msg.type)) {
        scheduleSave(activeRoom);
      }
    };

    ws.on('close', () => {
      // If the same device already reconnected on a new socket, this old socket must not
      // remove it (otherwise the board silently stops receiving updates).
      leaveCurrentRoom();
    });
  });

  port = await listenWithFallback(server, port, options.portSearch ?? 0);
  console.log(`TahtaBağ server running on http://0.0.0.0:${port}`);

  if (secureServer && options.https) {
    try {
      httpsPort = await listenWithFallback(secureServer, options.https.port, options.https.portSearch ?? 0);
      console.log(`TahtaBağ HTTPS (kamera için) https://0.0.0.0:${httpsPort}`);
    } catch (err) {
      // The app still works over plain HTTP; only the tablet's live camera needs HTTPS.
      console.warn('HTTPS sunucusu başlatılamadı, sadece HTTP kullanılacak:', err);
      httpsPort = null;
    }
  }

  return {
    port,
    httpsPort,
    close: () =>
      new Promise<void>((resolve) => {
        for (const client of wss.clients) client.terminate();
        secureServer?.close();
        server.close(() => resolve());
      }),
  };
}

// Run the server when this file is started directly (`node server.ts`, `tsx server.ts`).
// The desktop app imports it instead and calls startServer() itself.
const isDirectRun = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
