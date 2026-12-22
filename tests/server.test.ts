import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import JSZip from 'jszip';
import WebSocket from 'ws';

// End-to-end tests: start the real server (production mode) and talk to it over HTTP and WebSocket.

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3900 + Math.floor(Math.random() * 90);
const base = `http://127.0.0.1:${PORT}`;
let dataDir = '';
let server: ChildProcess | null = null;

function makePng(width: number, height: number): Buffer {
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  const crc = (buf: Buffer) => {
    let x = 0xffffffff;
    for (const v of buf) x = table[(x ^ v) & 0xff] ^ (x >>> 8);
    return (x ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function startServer(port = PORT, dir = dataDir, extraEnv: Record<string, string> = {}): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.ts', '--prod'], {
      cwd: repoDir,
      env: {
        ...process.env,
        PORT: String(port),
        TAHTA_DATA_DIR: dir,
        // Every test talks from 127.0.0.1; the limits get their own test server below.
        TAHTA_MAX_FAILED_ATTEMPTS: '1000',
        TAHTA_MAX_NEW_ROOMS: '1000',
        ...extraEnv,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const onData = (d: Buffer) => {
      output += d.toString();
      if (output.includes('running on')) resolve(child);
    };
    child.stdout?.on('data', onData);
    child.stderr?.on('data', onData);
    child.once('exit', (code) => reject(new Error(`server exited (${code}):\n${output}`)));
  });
}

function stopServer(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    child.removeAllListeners('exit');
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
  });
}

type Msg = Record<string, any>;
type Role = 'tablet' | 'board';

interface Credentials {
  clientId: string;
  secret: string;
}

interface Joined {
  state: Msg;
  session: Msg;
  creds: Credentials;
}

class Client {
  ws: WebSocket;
  messages: Msg[] = [];
  private waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];

  constructor(port = PORT) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString()) as Msg;
      this.messages.push(msg);
      this.waiters = this.waiters.filter((w) => {
        if (w.pred(msg)) {
          w.resolve(msg);
          return false;
        }
        return true;
      });
    });
  }

  open(): Promise<void> {
    return new Promise((resolve, reject) => {
      if (this.ws.readyState === WebSocket.OPEN) return resolve();
      this.ws.once('open', () => resolve());
      this.ws.once('error', reject);
    });
  }

  send(msg: Msg): void {
    this.ws.send(JSON.stringify(msg));
  }

  waitFor(pred: (m: Msg) => boolean, timeoutMs = 3000): Promise<Msg> {
    const existing = this.messages.find(pred);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timed out waiting for message')), timeoutMs);
      this.waiters.push({
        pred,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
  }

  /** Sends a join and returns the first answer that decides it. */
  async sendJoin(roomCode: string, role: Role, extra: Msg = {}): Promise<Msg> {
    await this.open();
    this.messages = [];
    this.send({ type: 'join', roomCode, role, deviceLabel: role, ...extra });
    return this.waitFor((m) => ['auth:session', 'auth:pending', 'auth:denied', 'error'].includes(m.type));
  }

  /** Joins with a key or saved credentials and returns the room. */
  async join(roomCode: string, role: Role, extra: Msg): Promise<Joined> {
    const first = await this.sendJoin(roomCode, role, extra);
    assert.equal(first.type, 'auth:session', `join was not accepted: ${JSON.stringify(first)}`);
    const state = await this.waitFor((m) => m.type === 'room:state');
    const creds = first.secret
      ? { clientId: first.clientId as string, secret: first.secret as string }
      : (extra.auth as Credentials);
    return { state: state.state as Msg, session: first, creds };
  }

  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Room {
  code: string;
  ownerKey: string;
}

async function createRoom(origin = base): Promise<Room> {
  const res = await fetch(`${origin}/api/rooms`, { method: 'POST' });
  assert.equal(res.status, 200);
  const data = (await res.json()) as { roomCode: string; ownerKey: string };
  assert.ok(data.ownerKey && data.ownerKey.length >= 16);
  return { code: data.roomCode, ownerKey: data.ownerKey };
}

/** A device that opened the room: it joins with the room's owner key. */
async function ownerJoin(room: Room, role: Role): Promise<{ client: Client } & Joined> {
  const client = new Client();
  const joined = await client.join(room.code, role, { ownerKey: room.ownerKey });
  return { client, ...joined };
}

function authHeader(creds: Credentials): Record<string, string> {
  return { 'x-tahta-auth': `${creds.clientId}.${creds.secret}` };
}

function stroke(id: string, page = 1): Msg {
  return {
    id,
    page,
    tool: 'pen',
    color: '#000',
    width: 3,
    opacity: 1,
    authorId: 'x',
    points: [{ x: 0.1, y: 0.1 }],
  };
}

describe('TahtaBağ server', () => {
  before(async () => {
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahta-server-test-'));
    server = await startServer();
  });

  after(async () => {
    if (server) await stopServer(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('creates a room and reports whether codes exist', async () => {
    const { code } = await createRoom();
    assert.match(code, /^\d{6}$/);
    const known = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as Msg;
    assert.equal(known.exists, true);
    assert.equal('peerCount' in known, false);
    const unknownCode = code === '111111' ? '222222' : '111111';
    const unknown = (await (await fetch(`${base}/api/rooms/${unknownCode}`)).json()) as Msg;
    assert.equal(unknown.exists, false);
  });

  it('mirrors strokes from tablet to board', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const board = await ownerJoin(room, 'board');
    tablet.client.send({ type: 'stroke:start', stroke: stroke('s1') });
    const got = await board.client.waitFor((m) => m.type === 'stroke:start');
    assert.equal(got.stroke.id, 's1');
    tablet.client.close();
    board.client.close();
  });

  it('assigns device ids on the server and ignores ids sent by clients', async () => {
    const room = await createRoom();
    const client = new Client();
    const joined = await client.join(room.code, 'tablet', { ownerKey: room.ownerKey, clientId: 'my-own-id' });
    assert.notEqual(joined.session.clientId, 'my-own-id');
    assert.match(joined.session.clientId, /^[0-9a-f]{12}$/);
    assert.ok(joined.session.secret);
    client.close();
  });

  it('keeps a device waiting until a device in the room accepts it', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');

    const stranger = new Client();
    const first = await stranger.sendJoin(room.code, 'tablet');
    assert.equal(first.type, 'auth:pending');
    assert.equal(stranger.messages.some((m) => m.type === 'room:state'), false);

    // Before it is accepted, nothing it sends reaches the room.
    stranger.send({ type: 'stroke:start', stroke: stroke('sneaky') });
    const request = await board.client.waitFor((m) => m.type === 'auth:requests' && m.requests.length === 1);
    await sleep(100);
    assert.equal(board.client.messages.some((m) => m.type === 'stroke:start'), false);

    board.client.send({ type: 'auth:decide', requestId: request.requests[0].requestId, accept: true });
    const session = await stranger.waitFor((m) => m.type === 'auth:session');
    assert.ok(session.secret);
    assert.equal(session.owner, false);
    await stranger.waitFor((m) => m.type === 'room:state');

    stranger.send({ type: 'stroke:start', stroke: stroke('welcome') });
    const got = await board.client.waitFor((m) => m.type === 'stroke:start');
    assert.equal(got.stroke.id, 'welcome');
    board.client.close();
    stranger.close();
  });

  it('turns a device away when the room says no', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const stranger = new Client();
    await stranger.sendJoin(room.code, 'tablet');
    const request = await board.client.waitFor((m) => m.type === 'auth:requests' && m.requests.length === 1);
    board.client.send({ type: 'auth:decide', requestId: request.requests[0].requestId, accept: false });
    const denied = await stranger.waitFor((m) => m.type === 'auth:denied');
    assert.equal(denied.reason, 'rejected');
    assert.equal(stranger.messages.some((m) => m.type === 'room:state'), false);
    board.client.close();
    stranger.close();
  });

  it('lets one device in with the QR token, once', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const pairToken = board.session.pairToken as string;
    assert.ok(pairToken);

    const ipad = new Client();
    const joined = await ipad.join(room.code, 'tablet', { pairToken });
    assert.equal(joined.session.owner, false);
    const notice = await board.client.waitFor((m) => m.type === 'auth:joined');
    assert.equal(notice.clientId, joined.session.clientId);
    const rotated = await board.client.waitFor((m) => m.type === 'auth:pairing');
    assert.notEqual(rotated.pairToken, pairToken);

    const copy = new Client();
    const second = await copy.sendJoin(room.code, 'tablet', { pairToken });
    assert.equal(second.type, 'auth:pending');
    board.client.close();
    ipad.close();
    copy.close();
  });

  it('reconnects a device only with its secret', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const tablet = await ownerJoin(room, 'tablet');
    tablet.client.close();
    await sleep(100);

    const back = new Client();
    const again = await back.join(room.code, 'tablet', { auth: tablet.creds });
    assert.equal(again.session.clientId, tablet.creds.clientId);
    assert.equal(again.session.secret, undefined);

    // Knowing a device id (every peer can see it) is not enough.
    const impostor = new Client();
    const answer = await impostor.sendJoin(room.code, 'tablet', {
      auth: { clientId: tablet.creds.clientId, secret: 'tahmin' },
    });
    assert.equal(answer.type, 'auth:pending');
    await sleep(100);
    assert.equal(back.ws.readyState, WebSocket.OPEN);
    board.client.close();
    back.close();
    impostor.close();
  });

  it('keeps a reconnected device subscribed when its old socket closes late', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const oldTablet = await ownerJoin(room, 'tablet');

    const newTablet = new Client();
    await newTablet.join(room.code, 'tablet', { auth: oldTablet.creds });
    oldTablet.client.close();
    await sleep(200);

    board.client.send({ type: 'stroke:start', stroke: stroke('late-close') });
    const got = await newTablet.waitFor((m) => m.type === 'stroke:start' && m.stroke.id === 'late-close');
    assert.equal(got.stroke.id, 'late-close');
    board.client.close();
    newTablet.close();
  });

  it('only lets a device into the role it was trusted with', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const stranger = new Client();
    await stranger.sendJoin(room.code, 'tablet');
    const request = await board.client.waitFor((m) => m.type === 'auth:requests' && m.requests.length === 1);
    board.client.send({ type: 'auth:decide', requestId: request.requests[0].requestId, accept: true });
    const session = await stranger.waitFor((m) => m.type === 'auth:session');
    stranger.close();
    await sleep(100);

    const back = new Client();
    const again = await back.join(room.code, 'board', {
      auth: { clientId: session.clientId, secret: session.secret },
    });
    assert.equal(again.session.role, 'tablet');
    const me = (again.state.peers as Msg[]).find((p) => p.clientId === session.clientId);
    assert.equal(me?.role, 'tablet');
    board.client.close();
    back.close();
  });

  it('removes a trusted device for good', async () => {
    const room = await createRoom();
    const board = await ownerJoin(room, 'board');
    const ipad = new Client();
    const joined = await ipad.join(room.code, 'tablet', { pairToken: board.session.pairToken });

    // A device that came in with the QR code cannot remove the board.
    ipad.send({ type: 'auth:revoke', clientId: board.session.clientId });
    await sleep(100);
    assert.equal(board.client.ws.readyState, WebSocket.OPEN);

    board.client.send({ type: 'auth:revoke', clientId: joined.session.clientId });
    const denied = await ipad.waitFor((m) => m.type === 'auth:denied');
    assert.equal(denied.reason, 'revoked');

    const back = new Client();
    const answer = await back.sendJoin(room.code, 'tablet', { auth: joined.creds });
    assert.equal(answer.type, 'auth:pending');
    board.client.close();
    ipad.close();
    back.close();
  });

  it('does not open rooms that were never created', async () => {
    const { code } = await createRoom();
    const missing = code === '123456' ? '654321' : '123456';
    const client = new Client();
    const answer = await client.sendJoin(missing, 'tablet');
    assert.equal(answer.type, 'error');
    assert.equal(answer.code, 'room-not-found');
    const info = (await (await fetch(`${base}/api/rooms/${missing}`)).json()) as Msg;
    assert.equal(info.exists, false);
    client.close();
  });

  it('accepts uploads only from devices in an existing room', async () => {
    const room = await createRoom();
    const png = new Uint8Array(makePng(4, 4));
    const noAuth = await fetch(`${base}/api/rooms/${room.code}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'a.png' },
      body: png,
    });
    assert.equal(noAuth.status, 403);

    const tablet = await ownerJoin(room, 'tablet');
    const missing = room.code === '123456' ? '654321' : '123456';
    const wrongRoom = await fetch(`${base}/api/rooms/${missing}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'a.png', ...authHeader(tablet.creds) },
      body: png,
    });
    assert.equal(wrongRoom.status, 404);

    const ok = await fetch(`${base}/api/rooms/${room.code}/upload`, {
      method: 'POST',
      headers: { 'content-type': 'image/png', 'x-file-name': 'a.png', ...authHeader(tablet.creds) },
      body: png,
    });
    assert.equal(ok.status, 200);
    tablet.client.close();
  });

  it('starts a new gallery without the previous document’s ink', async () => {
    const room = await createRoom();
    const { client: tablet } = await ownerJoin(room, 'tablet');
    tablet.send({ type: 'stroke:start', stroke: stroke('old-ink') });
    await sleep(100);
    tablet.messages = [];
    tablet.send({ type: 'doc:append-page', pageUrl: `/api/rooms/${room.code}/file/abc`, aspectRatio: 1.5 });
    const updated = await tablet.waitFor((m) => m.type === 'doc:updated');
    assert.equal(updated.document.kind, 'gallery');
    assert.deepEqual(updated.strokesByPage, { 1: [] });
    tablet.close();
  });

  it('keeps the whiteboard notes while another document is open', async () => {
    const room = await createRoom();
    const { client: tablet } = await ownerJoin(room, 'tablet');
    const next = (kind: string) => {
      tablet.messages = [];
      tablet.send({ type: 'doc:set', document: { id: `${kind}-${Date.now()}`, kind, name: kind, pageCount: 1, aspectRatio: 1.6 } });
      return tablet.waitFor((m) => m.type === 'doc:updated');
    };
    tablet.send({ type: 'page:add' });
    await tablet.waitFor((m) => m.type === 'doc:updated');
    tablet.send({ type: 'stroke:start', stroke: stroke('note', 2) });

    const book = await next('sample-book');
    assert.deepEqual(book.strokesByPage, { 1: [] });
    const back = await next('whiteboard');
    assert.equal(back.currentPage, 2);
    assert.equal(back.document.pageCount, 2);
    assert.equal(back.strokesByPage[2][0].id, 'note');

    // Pressing "Tahta" on the whiteboard itself changes nothing.
    tablet.messages = [];
    tablet.send({ type: 'doc:set', document: { id: 'again', kind: 'whiteboard', name: 'x', pageCount: 1, aspectRatio: 1.6 } });
    await sleep(150);
    assert.equal(tablet.messages.some((m) => m.type === 'doc:updated'), false);
    tablet.close();
  });

  it('corrects a PDF page count without wiping annotations', async () => {
    const room = await createRoom();
    const { client: tablet } = await ownerJoin(room, 'tablet');
    tablet.send({
      type: 'doc:set',
      document: { id: 'pdf-1', kind: 'pdf', name: 'Kitap', pageCount: 1, aspectRatio: 0.7, fileUrl: '/api/rooms/x' },
    });
    await tablet.waitFor((m) => m.type === 'doc:updated');
    tablet.send({ type: 'stroke:start', stroke: stroke('early-ink') });
    await sleep(100);
    tablet.messages = [];
    tablet.send({ type: 'doc:pagecount', docId: 'pdf-1', pageCount: 3200 });
    const updated = await tablet.waitFor((m) => m.type === 'doc:updated');
    assert.equal(updated.document.pageCount, 2000);
    assert.equal(updated.strokesByPage[1][0].id, 'early-ink');
    tablet.close();
  });

  it('caps stroke size and page numbers', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const board = await ownerJoin(room, 'board');

    const huge = stroke('huge');
    huge.points = Array.from({ length: 20000 }, (_, i) => ({ x: i / 20000, y: 0.5 }));
    tablet.client.send({ type: 'stroke:start', stroke: huge });
    const got = await board.client.waitFor((m) => m.type === 'stroke:start' && m.stroke.id === 'huge');
    assert.ok(got.stroke.points.length <= 5000);

    tablet.client.send({ type: 'stroke:start', stroke: stroke('far', 99999999) });
    tablet.client.send({ type: 'page:change', page: 1e12 });
    await sleep(150);
    assert.equal(board.client.messages.some((m) => m.type === 'stroke:start' && m.stroke.id === 'far'), false);
    assert.equal(board.client.messages.some((m) => m.type === 'page:changed' && m.page > 2000), false);
    tablet.client.close();
    board.client.close();
  });

  it('refuses files that are not what their name says', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const upload = (type: string, body: Uint8Array) =>
      fetch(`${base}/api/rooms/${room.code}/upload`, {
        method: 'POST',
        headers: { 'content-type': type, 'x-file-name': 'dosya', ...authHeader(tablet.creds) },
        body: body as BodyInit,
      });
    assert.equal((await upload('application/pdf', new TextEncoder().encode('merhaba'))).status, 415);
    assert.equal((await upload('image/png', new TextEncoder().encode('merhaba merhaba merhaba'))).status, 415);
    assert.equal((await upload('application/pdf', new TextEncoder().encode('%PDF-1.7\n'))).status, 200);
    tablet.client.close();
  });

  it('skips archive pages that unpack to more than the limit', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const zip = new JSZip();
    zip.file('1.png', Buffer.alloc(60 * 1024 * 1024));
    zip.file('2.png', makePng(4, 4));
    const body = await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
    const res = await fetch(`${base}/api/rooms/${room.code}/upload-zbook`, {
      method: 'POST',
      headers: { 'content-type': 'application/zip', ...authHeader(tablet.creds) },
      body: body as BodyInit,
    });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { pageCount: number }).pageCount, 1);
    tablet.client.close();
  });

  it('accepts Z-Kitap archives whatever content type the browser sends', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const zip = new JSZip();
    zip.file('sayfa2.png', makePng(4, 4));
    zip.file('sayfa10.png', makePng(4, 4));
    const res = await fetch(`${base}/api/rooms/${room.code}/upload-zbook`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-cbz', 'x-file-name': 'kitap.cbz', ...authHeader(tablet.creds) },
      body: new Blob([await zip.generateAsync({ type: 'arraybuffer' })]),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { pageCount: number };
    assert.equal(data.pageCount, 2);
    tablet.client.close();
  });

  it('quick-snap needs the room’s photo key', async () => {
    const room = await createRoom();
    const png = new Uint8Array(makePng(8, 6));
    const noKey = await fetch(`${base}/api/rooms/${room.code}/quick-snap?test=1`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: png,
    });
    assert.equal(noKey.status, 403);
    const wrongKey = await fetch(`${base}/api/rooms/${room.code}/quick-snap?test=1&key=yanlis`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: png,
    });
    assert.equal(wrongKey.status, 403);
  });

  it('quick-snap test mode checks the image without replacing the open document', async () => {
    const room = await createRoom();
    const { client: tablet, session } = await ownerJoin(room, 'tablet');
    tablet.messages = [];
    const res = await fetch(
      `${base}/api/rooms/${room.code}/quick-snap?test=1&key=${encodeURIComponent(session.snapKey)}`,
      {
        method: 'POST',
        headers: { 'content-type': 'image/png' },
        body: new Uint8Array(makePng(8, 6)),
      }
    );
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { test: boolean }).test, true);
    await sleep(150);
    assert.equal(tablet.messages.some((m) => m.type === 'doc:updated'), false);
    tablet.close();
  });

  it('survives malformed connection requests', async () => {
    for (const target of ['//', '/x', 'http://', '*']) {
      await new Promise<void>((resolve) => {
        const socket = net.connect(PORT, '127.0.0.1', () =>
          socket.write(`GET ${target} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n`)
        );
        socket.on('error', () => undefined);
        socket.on('close', () => resolve());
        socket.resume();
      });
    }
    await createRoom();
    const unknown = await fetch(`${base}/api/yok`);
    assert.equal(unknown.status, 404);
  });

  it('survives malformed messages', async () => {
    const room = await createRoom();
    const { client } = await ownerJoin(room, 'tablet');
    client.ws.send('{bozuk json');
    client.send({ type: 'stroke:start', stroke: null });
    client.send({ type: 'stroke:points', strokeId: 1, points: 'x' });
    client.send({ type: 'replace-strokes', strokesByPage: 'x' });
    client.send({ type: 'ping' });
    const pong = await client.waitFor((m) => m.type === 'pong');
    assert.equal(pong.type, 'pong');
    client.close();
  });

  it('restores rooms, devices and files after a restart', async () => {
    const room = await createRoom();
    const tablet = await ownerJoin(room, 'tablet');
    const image = makePng(10, 5);
    const upload = (await (
      await fetch(`${base}/api/rooms/${room.code}/upload`, {
        method: 'POST',
        headers: { 'content-type': 'image/png', 'x-file-name': 'sayfa.png', ...authHeader(tablet.creds) },
        body: new Uint8Array(image),
      })
    ).json()) as { fileUrl: string };

    tablet.client.send({ type: 'bg:change', background: 'grid' });
    tablet.client.send({ type: 'stroke:start', stroke: stroke('kept') });
    await sleep(100);
    tablet.client.close();

    if (server) await stopServer(server);
    server = await startServer();

    const file = await fetch(`${base}${upload.fileUrl}`);
    assert.equal(file.status, 200);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(image));

    // The tablet's saved secret still works, and the owner key still opens the room.
    const again = new Client();
    const back = await again.join(room.code, 'tablet', { auth: tablet.creds });
    assert.equal(back.state.background, 'grid');
    assert.equal(back.state.strokesByPage[1][0].id, 'kept');
    const board = await ownerJoin(room, 'board');
    assert.equal(board.session.owner, true);
    again.close();
    board.client.close();
  });
});

describe('TahtaBağ server limits', () => {
  const port = PORT + 100;
  const origin = `http://127.0.0.1:${port}`;
  let dir = '';
  let limited: ChildProcess | null = null;

  before(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahta-limit-test-'));
    limited = await startServer(port, dir, { TAHTA_MAX_FAILED_ATTEMPTS: '3' });
  });

  after(async () => {
    if (limited) await stopServer(limited);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('stops guessing room codes after a few misses', async () => {
    const room = await createRoom(origin);
    const missing = room.code === '123456' ? '654321' : '123456';
    for (let i = 0; i < 3; i += 1) {
      const res = await fetch(`${origin}/api/rooms/${missing}`);
      assert.equal(res.status, 200);
    }
    // Now even the right code is refused for a while from this address.
    const blocked = await fetch(`${origin}/api/rooms/${room.code}`);
    assert.equal(blocked.status, 429);

    const client = new Client(port);
    const answer = await client.sendJoin(room.code, 'tablet', { ownerKey: room.ownerKey });
    assert.equal(answer.type, 'error');
    assert.equal(answer.code, 'rate-limited');
    client.close();
  });
});
