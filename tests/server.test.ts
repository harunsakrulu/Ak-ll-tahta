import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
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

function startServer(): Promise<ChildProcess> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['server.ts', '--prod'], {
      cwd: repoDir,
      env: { ...process.env, PORT: String(PORT), TAHTA_DATA_DIR: dataDir },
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

class Client {
  ws: WebSocket;
  messages: Msg[] = [];
  private waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = [];

  constructor() {
    this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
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

  async join(roomCode: string, role: 'tablet' | 'board', clientId: string): Promise<Msg> {
    await this.open();
    this.messages = [];
    this.send({ type: 'join', roomCode, role, clientId, deviceLabel: role });
    const msg = await this.waitFor((m) => m.type === 'room:state');
    return msg.state as Msg;
  }

  close(): void {
    this.ws.close();
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function createRoom(): Promise<string> {
  const res = await fetch(`${base}/api/rooms`, { method: 'POST' });
  const data = (await res.json()) as { roomCode: string };
  return data.roomCode;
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
    const code = await createRoom();
    assert.match(code, /^\d{6}$/);
    const known = (await (await fetch(`${base}/api/rooms/${code}`)).json()) as { exists: boolean };
    assert.equal(known.exists, true);
    const unknownCode = code === '111111' ? '222222' : '111111';
    const unknown = (await (await fetch(`${base}/api/rooms/${unknownCode}`)).json()) as { exists: boolean };
    assert.equal(unknown.exists, false);
  });

  it('mirrors strokes from tablet to board', async () => {
    const code = await createRoom();
    const tablet = new Client();
    const board = new Client();
    await tablet.join(code, 'tablet', 'tablet-1');
    await board.join(code, 'board', 'board-1');
    tablet.send({ type: 'stroke:start', stroke: stroke('s1') });
    const got = await board.waitFor((m) => m.type === 'stroke:start');
    assert.equal(got.stroke.id, 's1');
    tablet.close();
    board.close();
  });

  it('keeps a reconnected device subscribed when its old socket closes late', async () => {
    const code = await createRoom();
    const board = new Client();
    await board.join(code, 'board', 'board-2');

    const oldTablet = new Client();
    await oldTablet.join(code, 'tablet', 'tablet-2');
    const newTablet = new Client();
    await newTablet.join(code, 'tablet', 'tablet-2');
    oldTablet.close();
    await sleep(200);

    board.send({ type: 'stroke:start', stroke: stroke('late-close') });
    const got = await newTablet.waitFor((m) => m.type === 'stroke:start' && m.stroke.id === 'late-close');
    assert.equal(got.stroke.id, 'late-close');
    board.close();
    newTablet.close();
  });

  it('starts a new gallery without the previous document’s ink', async () => {
    const code = await createRoom();
    const tablet = new Client();
    await tablet.join(code, 'tablet', 'tablet-3');
    tablet.send({ type: 'stroke:start', stroke: stroke('old-ink') });
    await sleep(100);
    tablet.messages = [];
    tablet.send({ type: 'doc:append-page', pageUrl: `/api/rooms/${code}/file/abc`, aspectRatio: 1.5 });
    const updated = await tablet.waitFor((m) => m.type === 'doc:updated');
    assert.equal(updated.document.kind, 'gallery');
    assert.deepEqual(updated.strokesByPage, { 1: [] });
    tablet.close();
  });

  it('corrects a PDF page count without wiping annotations', async () => {
    const code = await createRoom();
    const tablet = new Client();
    await tablet.join(code, 'tablet', 'tablet-4');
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

  it('accepts Z-Kitap archives whatever content type the browser sends', async () => {
    const code = await createRoom();
    const zip = new JSZip();
    zip.file('sayfa2.png', makePng(4, 4));
    zip.file('sayfa10.png', makePng(4, 4));
    const res = await fetch(`${base}/api/rooms/${code}/upload-zbook`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-cbz', 'x-file-name': 'kitap.cbz' },
      body: new Blob([await zip.generateAsync({ type: 'arraybuffer' })]),
    });
    assert.equal(res.status, 200);
    const data = (await res.json()) as { pageCount: number };
    assert.equal(data.pageCount, 2);
  });

  it('quick-snap test mode checks the image without replacing the open document', async () => {
    const code = await createRoom();
    const tablet = new Client();
    await tablet.join(code, 'tablet', 'tablet-5');
    tablet.messages = [];
    const res = await fetch(`${base}/api/rooms/${code}/quick-snap?test=1`, {
      method: 'POST',
      headers: { 'content-type': 'image/png' },
      body: new Uint8Array(makePng(8, 6)),
    });
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { test: boolean }).test, true);
    await sleep(150);
    assert.equal(tablet.messages.some((m) => m.type === 'doc:updated'), false);
    tablet.close();
  });

  it('survives malformed messages', async () => {
    const code = await createRoom();
    const client = new Client();
    await client.join(code, 'tablet', 'tablet-6');
    client.ws.send('{bozuk json');
    client.send({ type: 'stroke:start', stroke: null });
    client.send({ type: 'ping' });
    const pong = await client.waitFor((m) => m.type === 'pong');
    assert.equal(pong.type, 'pong');
    client.close();
  });

  it('restores rooms and files after a restart', async () => {
    const code = await createRoom();
    const image = makePng(10, 5);
    const upload = (await (
      await fetch(`${base}/api/rooms/${code}/upload`, {
        method: 'POST',
        headers: { 'content-type': 'image/png', 'x-file-name': 'sayfa.png' },
        body: new Uint8Array(image),
      })
    ).json()) as { fileUrl: string };

    const tablet = new Client();
    await tablet.join(code, 'tablet', 'tablet-7');
    tablet.send({ type: 'bg:change', background: 'grid' });
    tablet.send({ type: 'stroke:start', stroke: stroke('kept') });
    await sleep(100);
    tablet.close();

    if (server) await stopServer(server);
    server = await startServer();

    const file = await fetch(`${base}${upload.fileUrl}`);
    assert.equal(file.status, 200);
    assert.ok(Buffer.from(await file.arrayBuffer()).equals(image));

    const again = new Client();
    const state = await again.join(code, 'board', 'board-7');
    assert.equal(state.background, 'grid');
    assert.equal(state.strokesByPage[1][0].id, 'kept');
    again.close();
  });
});
