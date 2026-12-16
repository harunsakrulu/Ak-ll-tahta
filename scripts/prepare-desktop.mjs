// Masaüstü (Electron) paketi için dosyaları electron-app/ klasörüne hazırlar.
// Önce "npm run build" ile dist/ üretilmiş olmalı. Kullanım: node scripts/prepare-desktop.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'electron-app');
const dist = path.join(root, 'dist');

if (!fs.existsSync(path.join(dist, 'index.html'))) {
  console.error('dist/index.html yok. Önce "npm run build" çalıştırın.');
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// Paketlenen dosyalar ES modülü; içlerindeki require() çağrıları için Node'un require'ı verilir.
const banner = {
  js: "import { createRequire as __tahtaCreateRequire } from 'node:module';\nconst require = __tahtaCreateRequire(import.meta.url);",
};
const common = {
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner,
  logLevel: 'info',
  // vite yalnızca geliştirme modunda yüklenir; ws'nin isteğe bağlı yerel eklentileri yoksa ws onlarsız çalışır.
  external: ['electron', 'vite', 'bufferutil', 'utf-8-validate'],
};

await build({ ...common, entryPoints: [path.join(root, 'server.ts')], outfile: path.join(out, 'server.mjs') });
await build({ ...common, entryPoints: [path.join(root, 'electron/main.ts')], outfile: path.join(out, 'main.mjs') });

fs.cpSync(dist, path.join(out, 'web'), { recursive: true });
fs.copyFileSync(path.join(root, 'public/pwa-512x512.png'), path.join(out, 'icon.png'));

const rootPkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const appPkg = {
  name: 'tahtabag',
  productName: 'TahtaBag',
  version: rootPkg.version,
  description: 'Akıllı tahta ve tablet arasında internetsiz bağlantı',
  author: { name: 'TahtaBağ', email: 'noreply@tahtabag.local' },
  license: 'UNLICENSED',
  type: 'module',
  main: 'main.mjs',
  desktopName: 'tahtabag.desktop',
};
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify(appPkg, null, 2) + '\n');
console.log(`Masaüstü uygulaması hazır: ${path.relative(root, out)}/`);
