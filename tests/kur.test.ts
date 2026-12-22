import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

// Runs the password-free installer in a throwaway home folder, with a small program in place of TahtaBağ.

const linuxDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../electron/linux');

describe('kur.sh', { skip: process.platform !== 'linux' }, () => {
  let dir = '';
  let pkg = '';
  let target = '';

  const install = (...args: string[]) =>
    execFileSync('sh', ['kur.sh', ...args], {
      cwd: pkg,
      env: { ...process.env, HOME: dir, XDG_RUNTIME_DIR: dir },
      stdio: 'pipe',
      timeout: 20_000,
    }).toString();

  before(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tahta-kur-'));
    pkg = path.join(dir, 'paket');
    target = path.join(dir, '.local/share/tahtabag');
    fs.mkdirSync(path.join(pkg, 'resources'), { recursive: true });
    for (const name of ['kur.sh', 'tahtabag-baslat.sh', 'tahtabag-flas-bekcisi.sh']) {
      fs.copyFileSync(path.join(linuxDir, name), path.join(pkg, name));
    }
    fs.copyFileSync(fs.realpathSync('/bin/sleep'), path.join(pkg, 'tahtabag'));
    fs.writeFileSync(path.join(pkg, 'resources/eski.txt'), '1');
  });

  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  it('installs, then updates while the app is running', () => {
    install('--flassiz');
    assert.ok(fs.existsSync(path.join(target, 'resources/eski.txt')));
    const running = spawn(path.join(target, 'tahtabag'), ['30'], { stdio: 'ignore' });
    try {
      fs.rmSync(path.join(pkg, 'resources/eski.txt'));
      fs.writeFileSync(path.join(pkg, 'resources/yeni.txt'), '2');
      assert.match(install('--flassiz'), /Kurulum tamam/);
    } finally {
      running.kill();
    }
    assert.deepEqual(fs.readdirSync(path.join(target, 'resources')), ['yeni.txt']);
    assert.deepEqual(fs.readdirSync(path.dirname(target)).sort(), ['applications', 'tahtabag']);
  });

  it('can be run again from the installed folder', () => {
    const out = execFileSync('sh', [path.join(target, 'kur.sh'), '--flassiz'], {
      env: { ...process.env, HOME: dir, XDG_RUNTIME_DIR: dir },
      stdio: 'pipe',
    }).toString();
    assert.match(out, /Kurulum tamam/);
    assert.ok(fs.existsSync(path.join(target, 'tahtabag')));
  });
});
