/**
 * TahtaBağ masaüstü uygulaması (Pardus ETAP ve diğer Linux tahtalar).
 *
 * Sunucu bu süreçte çalışır, tahta kendi penceresinde http://localhost adresini açar,
 * tablet aynı ağdan tahtanın yerel IP adresine bağlanır. İnternet gerekmez.
 */
import { app, BrowserWindow, desktopCapturer, dialog, session, shell } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type * as ServerModule from '../server.ts';

const here = path.dirname(fileURLToPath(import.meta.url));

const DEFAULT_PORT = 3000;
const DEFAULT_HTTPS_PORT = 3443;

app.setName('TahtaBag');

// Sunucu modülü yüklenmeden önce ayarlanmalı: veriler kullanıcının kendi klasörüne yazılır.
process.env.NODE_ENV = 'production';
process.env.TAHTA_DATA_DIR ||= path.join(app.getPath('userData'), 'data');
// Tatillerde ders notları ve tahtanın oda kodu silinmesin (sunucunun varsayılanı 7 gün).
process.env.TAHTA_ROOM_TTL_DAYS ||= '120';

let mainWindow: BrowserWindow | null = null;
let server: ServerModule.RunningServer | null = null;
let serverModule: typeof ServerModule | null = null;
let appOrigin = '';

// Flaş bekçisinin (tahtabag-flas-bekcisi.sh) gönderdiği bayraklar.
const USB_INSERTED = '--flas-takildi';
const USB_REMOVED = '--flas-cikarildi';

function showQrOnBoard(): void {
  if (!mainWindow) return;
  const send = () => {
    void mainWindow?.webContents
      .executeJavaScript("window.dispatchEvent(new CustomEvent('tahtabag:show-qr'))")
      .catch(() => undefined);
  };
  if (mainWindow.webContents.isLoading()) mainWindow.webContents.once('did-finish-load', send);
  else send();
}

if (!app.requestSingleInstanceLock()) {
  // Uygulama zaten açık: bayraklar açık olana iletilir, bu kopya kapanır.
  app.quit();
} else if (process.argv.includes(USB_REMOVED)) {
  // Flaş çıkarıldı ama TahtaBağ açık değil: açmadan çık.
  app.exit(0);
} else {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes(USB_REMOVED)) {
      // Flaş çıkarıldı: ders bitti, uygulama kapanır (oda kaydedilir, tabletlerin bağlantısı kesilir).
      app.quit();
      return;
    }
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    if (argv.includes(USB_INSERTED)) showQrOnBoard();
  });
  app.whenReady().then(start).catch((err) => {
    dialog.showErrorBox('TahtaBağ başlatılamadı', String(err?.stack || err));
    app.quit();
  });
}

function readNumberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 && value < 65536 ? value : fallback;
}

function lanAddresses(): string[] {
  const result: string[] = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const info of entries ?? []) {
      if (info.family === 'IPv4' && !info.internal && !info.address.startsWith('169.254.')) {
        result.push(info.address);
      }
    }
  }
  return result;
}

/**
 * Tabletin canlı kamerası yalnızca güvenli (HTTPS) sayfada çalışır. Bu yüzden ilk açılışta
 * kendinden imzalı bir sertifika üretilir. Üretilemezse uygulama yine HTTP ile çalışır.
 */
async function loadOrCreateCertificate(): Promise<{ key: string; cert: string } | null> {
  const dir = path.join(app.getPath('userData'), 'tls');
  const keyFile = path.join(dir, 'key.pem');
  const certFile = path.join(dir, 'cert.pem');
  const maxAgeMs = 300 * 24 * 60 * 60 * 1000;
  try {
    const stat = fs.statSync(certFile);
    if (Date.now() - stat.mtimeMs < maxAgeMs && fs.existsSync(keyFile)) {
      return { key: fs.readFileSync(keyFile, 'utf8'), cert: fs.readFileSync(certFile, 'utf8') };
    }
  } catch {
    // Sertifika yok, aşağıda üretilecek.
  }
  try {
    const selfsigned = await import('selfsigned');
    const generate = (selfsigned.default?.generate ?? selfsigned.generate) as typeof selfsigned.generate;
    const notBeforeDate = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const notAfterDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    const pems = await generate([{ name: 'commonName', value: 'TahtaBag' }], {
      keyType: 'ec',
      algorithm: 'sha256',
      notBeforeDate,
      notAfterDate,
      extensions: [
        { name: 'basicConstraints', cA: false },
        { name: 'keyUsage', digitalSignature: true },
        { name: 'extKeyUsage', serverAuth: true },
        {
          name: 'subjectAltName',
          altNames: [
            { type: 2, value: 'localhost' },
            { type: 7, ip: '127.0.0.1' },
            ...lanAddresses().map((ip) => ({ type: 7 as const, ip })),
          ],
        },
      ],
    });
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile, pems.private, { mode: 0o600 });
    fs.writeFileSync(certFile, pems.cert);
    return { key: pems.private, cert: pems.cert };
  } catch (err) {
    console.warn('HTTPS sertifikası üretilemedi, sadece HTTP kullanılacak:', err);
    return null;
  }
}

/** Tahta her açıldığında aynı oda kodunu kullanır; böylece tabletler aynı kodla yeniden bağlanır. */
interface BoardRoom {
  roomCode: string;
  ownerKey: string;
}

/**
 * Tahtanın kendi odası: kod her açılışta aynı kalır (Kestirmeler ve tabletler onu hatırlar).
 * Odaya girmek için kod yetmez; tahta, kayıtlı sahip anahtarıyla girer, diğer cihazlar onay bekler.
 */
async function ensureBoardRoom(port: number): Promise<BoardRoom> {
  const stateFile = path.join(app.getPath('userData'), 'tahta.json');
  const base = `http://127.0.0.1:${port}`;
  try {
    const saved = JSON.parse(fs.readFileSync(stateFile, 'utf8')) as Partial<BoardRoom>;
    if (
      saved.roomCode &&
      /^\d{6}$/.test(saved.roomCode) &&
      typeof saved.ownerKey === 'string' &&
      saved.ownerKey.length >= 16
    ) {
      const res = await fetch(`${base}/api/rooms/${saved.roomCode}`);
      const data = (await res.json()) as { exists?: boolean };
      if (data.exists) return { roomCode: saved.roomCode, ownerKey: saved.ownerKey };
    }
  } catch {
    // Kayıt yok ya da bozuk: yeni oda açılır.
  }
  // Eski sürümün kaydında sahip anahtarı yoktur; o oda bir kez yenisiyle değiştirilir.
  const res = await fetch(`${base}/api/rooms`, { method: 'POST' });
  if (!res.ok) throw new Error(`Oda açılamadı (${res.status})`);
  const room = (await res.json()) as BoardRoom;
  try {
    fs.writeFileSync(stateFile, JSON.stringify(room), { mode: 0o600 });
  } catch {
    // Kaydedilemese de bu oturum çalışır.
  }
  return room;
}

function isAppUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.origin === appOrigin || parsed.origin === appOrigin.replace('localhost', '127.0.0.1');
  } catch {
    return false;
  }
}

function setUpPermissions(): void {
  const allowed = new Set(['media', 'display-capture', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, callback, details) => {
    callback(allowed.has(permission) && isAppUrl(details.requestingUrl || ''));
  });
  session.defaultSession.setPermissionCheckHandler((_wc, permission, requestingOrigin) => {
    return allowed.has(permission) && isAppUrl(requestingOrigin);
  });
  // Tahtanın kendi ekranını paylaşma isteği: ana ekran paylaşılır.
  session.defaultSession.setDisplayMediaRequestHandler(
    (_request, callback) => {
      desktopCapturer
        .getSources({ types: ['screen'] })
        .then((sources) => callback(sources[0] ? { video: sources[0] } : {}))
        .catch(() => callback({}));
    },
    { useSystemPicker: true }
  );
}

function createWindow(url: string): void {
  const iconPath = path.join(here, 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1600,
    height: 900,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#11161F',
    title: 'TahtaBağ',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);

  // Uygulama dışındaki bağlantılar (ör. Z-Kitap) sistem tarayıcısında açılır.
  mainWindow.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isAppUrl(target)) return { action: 'allow' };
    if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, target) => {
    if (!isAppUrl(target)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(target)) void shell.openExternal(target);
    }
  });

  // F11 tam ekran, F5 yenile, Ctrl+Q çıkış.
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !mainWindow) return;
    if (input.key === 'F11') {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
    } else if (input.key === 'F5') {
      mainWindow.webContents.reload();
      event.preventDefault();
    } else if (input.control && input.key.toLowerCase() === 'q') {
      app.quit();
      event.preventDefault();
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.maximize();
    mainWindow?.show();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  void mainWindow.loadURL(url);
}

async function start(): Promise<void> {
  const tls = await loadOrCreateCertificate();

  // Sunucu ayrı bir dosyada derlenir ve ortam değişkenleri ayarlandıktan sonra yüklenir.
  serverModule = (await import(pathToFileURL(path.join(here, 'server.mjs')).href)) as typeof ServerModule;
  try {
    server = await serverModule.startServer({
      port: readNumberEnv('PORT', DEFAULT_PORT),
      portSearch: 20,
      distDir: path.join(here, 'web'),
      https: tls
        ? { ...tls, port: readNumberEnv('TAHTA_HTTPS_PORT', DEFAULT_HTTPS_PORT), portSearch: 20 }
        : undefined,
    });
  } catch (err) {
    dialog.showErrorBox(
      'TahtaBağ sunucusu başlatılamadı',
      `Bağlantı noktası açılamadı. Uygulamayı kapatıp yeniden açmayı deneyin.\n\n${String(err)}`
    );
    app.quit();
    return;
  }

  appOrigin = `http://localhost:${server.port}`;
  setUpPermissions();

  let startUrl = `${appOrigin}/`;
  try {
    const { roomCode, ownerKey } = await ensureBoardRoom(server.port);
    // Anahtar sayfa açılınca adres çubuğundan silinip tarayıcı deposuna alınır.
    // qr=1: tahtada eski çizimler olsa bile açılışta QR gösterilir.
    startUrl = `${appOrigin}/?room=${roomCode}&role=board&qr=1&key=${encodeURIComponent(ownerKey)}`;
  } catch (err) {
    console.warn('Oda açılamadı, ana sayfa gösteriliyor:', err);
  }
  createWindow(startUrl);
}

let flushed = false;
app.on('before-quit', () => {
  if (flushed) return;
  flushed = true;
  try {
    serverModule?.flushAllRoomsSync();
  } catch (err) {
    console.warn('Odalar kaydedilemedi:', err);
  }
  void server?.close();
});

app.on('window-all-closed', () => {
  app.quit();
});
