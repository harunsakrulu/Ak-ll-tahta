import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// The USB watcher is a shell script; run it against a fake /media folder and a fake launcher.

const repoDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const script = path.join(repoDir, 'electron/linux/tahtabag-flas-bekcisi.sh');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('USB watcher', { skip: process.platform !== 'linux' }, () => {
  let dir = '';
  let media = '';
  let log = '';
  let watcher: ChildProcess | null = null;

  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : []);

  async function waitForCalls(count: number) {
    for (let i = 0; i < 50 && calls().length < count; i += 1) await sleep(100);
    return calls();
  }

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahta-flas-'));
    media = path.join(dir, 'media');
    fs.mkdirSync(media);
    log = path.join(dir, 'calls.log');
    const fake = path.join(dir, 'baslat.sh');
    fs.writeFileSync(fake, `#!/bin/sh\necho "$@" >> "${log}"\n`, { mode: 0o755 });
    watcher = spawn('sh', [script], {
      env: {
        ...process.env,
        TAHTABAG_BASLAT: fake,
        TAHTABAG_FLAS_KOKLER: media,
        TAHTABAG_FLAS_ARALIK: '0.1',
        TAHTABAG_FLAS_KILIT_KLASORU: dir,
      },
      stdio: 'ignore',
    });
  });

  after(() => {
    watcher?.kill('SIGTERM');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('ignores sticks without the marker file', async () => {
    const other = path.join(media, 'BASKA');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'odev.pdf'), 'x');
    await sleep(400);
    assert.deepEqual(calls(), []);
    fs.rmSync(other, { recursive: true });
  });

  it('opens TahtaBağ once when a marked stick appears and closes it when removed', async () => {
    const stick = path.join(media, 'OGRETMEN FLAS');
    fs.mkdirSync(stick);
    fs.writeFileSync(path.join(stick, 'TAHTABAG.TXT'), '');
    assert.deepEqual(await waitForCalls(1), ['--flas-takildi']);
    await sleep(400);
    assert.equal(calls().length, 1);

    fs.rmSync(stick, { recursive: true });
    assert.deepEqual(await waitForCalls(2), ['--flas-takildi', '--flas-cikarildi']);
  });

  it('only marks the stick by file name and never runs anything on it', async () => {
    const source = fs.readFileSync(script, 'utf8');
    const code = source
      .split('\n')
      .filter((line) => !line.trim().startsWith('#'))
      .join('\n');
    assert.doesNotMatch(code, /\b(cat|cp|mv|rm|dd|chmod|source)\b/);
    assert.match(code, /find "\$BELLEK" -maxdepth 1 -type f -iname/);
  });
});
