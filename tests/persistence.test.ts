import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { RoomStore, isValidFileId, isValidRoomCode, type PersistedRoom } from '../server/persistence.ts';

function sampleRoom(code: string, lastActivity = Date.now()): PersistedRoom {
  return {
    version: 1,
    roomCode: code,
    lastActivity,
    state: {
      roomCode: code,
      document: { id: 'd', kind: 'whiteboard', name: 'Defter', pageCount: 1, aspectRatio: 1.6 },
      currentPage: 1,
      background: 'white',
      strokesByPage: { 1: [] },
      viewport: { zoom: 1, panX: 0, panY: 0, locked: true },
      boardCanDraw: false,
    },
    files: [],
  };
}

describe('RoomStore', () => {
  let dir: string;
  let store: RoomStore;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahta-store-'));
    store = new RoomStore(dir);
    assert.equal(store.init(), true);
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('saves and loads a room with its files', async () => {
    const room = sampleRoom('123456');
    await store.writeFile('123456', 'abcd1234', Buffer.from('dosya'));
    room.files.push({ id: 'abcd1234', name: 'a.png', mimeType: 'image/png', size: 5, uploadedAt: 1 });
    await store.saveRoom(room);

    const loaded = store.loadRoom('123456');
    assert.ok(loaded);
    assert.equal(loaded.state.document.name, 'Defter');
    assert.equal(loaded.files.length, 1);
    assert.equal(fs.readFileSync(store.filePath('123456', 'abcd1234'), 'utf8'), 'dosya');
  });

  it('drops file entries whose bytes are missing and deletes unreferenced files', async () => {
    const room = sampleRoom('222222');
    room.files.push({ id: 'aaaa', name: 'gone.png', mimeType: 'image/png', size: 1, uploadedAt: 1 });
    await store.writeFile('222222', 'bbbb', Buffer.from('orphan'));
    store.saveRoomSync(room);

    const loaded = store.loadRoom('222222');
    assert.ok(loaded);
    assert.equal(loaded.files.length, 0);
    assert.equal(fs.existsSync(store.filePath('222222', 'bbbb')), false);
  });

  it('ignores corrupt room files', () => {
    fs.mkdirSync(store.roomDir('333333'), { recursive: true });
    fs.writeFileSync(path.join(store.roomDir('333333'), 'room.json'), '{bozuk');
    assert.equal(store.loadRoom('333333'), null);
  });

  it('prunes rooms idle longer than the limit but keeps active ones', () => {
    const day = 24 * 60 * 60 * 1000;
    store.saveRoomSync(sampleRoom('444444', Date.now() - 10 * day));
    store.saveRoomSync(sampleRoom('555555', Date.now() - 10 * day));
    store.saveRoomSync(sampleRoom('666666', Date.now()));

    const removed = store.pruneIdleRooms(7 * day, (code) => code === '555555');
    assert.equal(removed, 1);
    assert.deepEqual(store.listRoomCodes().sort(), ['555555', '666666']);
  });

  it('rejects path-like room codes and file ids', () => {
    assert.equal(isValidRoomCode('../etc'), false);
    assert.equal(isValidRoomCode('12345'), false);
    assert.equal(isValidRoomCode('123456'), true);
    assert.equal(isValidFileId('../x'), false);
    assert.equal(isValidFileId('abc123'), true);
    assert.throws(() => store.roomDir('../../x'));
    assert.equal(store.loadRoom('../../x'), null);
  });

  it('reports an unwritable data folder instead of crashing', () => {
    const file = path.join(dir, 'bir-dosya');
    fs.writeFileSync(file, 'x');
    const broken = new RoomStore(path.join(file, 'alt'));
    assert.equal(broken.init(), false);
  });
});
