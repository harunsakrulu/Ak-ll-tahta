// Pardus ETAP (Debian tabanlı, amd64) için masaüstü paketleri.
// Kullanım: npm run desktop:dist  ->  release/tahtabag-<sürüm>-amd64.deb ve .tar.gz
/** @type {import('electron-builder').Configuration} */
module.exports = {
  appId: 'tr.tahtabag.app',
  productName: 'TahtaBag',
  directories: {
    app: 'electron-app',
    output: 'release',
  },
  // electron-app/ her şeyi zaten içeriyor (sunucu ve arayüz tek dosyada paketli).
  files: ['**/*', '!node_modules{,/**/*}'],
  // Yerel (native) modül yok; kök projenin node_modules klasörü pakete girmemeli.
  npmRebuild: false,
  asar: false,
  // Diğer dil dosyaları indirilen paketi büyütür.
  electronLanguages: ['tr', 'en-US'],
  extraFiles: [
    { from: 'electron/linux/kur.sh', to: 'kur.sh' },
    { from: 'electron/linux/tahtabag-baslat.sh', to: 'tahtabag-baslat.sh' },
    { from: 'electron/linux/tahtabag-flas-bekcisi.sh', to: 'tahtabag-flas-bekcisi.sh' },
    { from: 'electron/linux/BENIOKU.txt', to: 'BENIOKU.txt' },
    { from: 'public/pwa-512x512.png', to: 'tahtabag.png' },
  ],
  linux: {
    target: [
      { target: 'deb', arch: ['x64'] },
      { target: 'tar.gz', arch: ['x64'] },
    ],
    category: 'Education',
    icon: 'public/pwa-512x512.png',
    executableName: 'tahtabag',
    syncDesktopName: true,
    maintainer: 'TahtaBag <noreply@tahtabag.local>',
    synopsis: 'Akıllı tahta ve tablet bağlantısı',
    description: 'Tahtada çalışan sunucu ile tabletten tahtaya internetsiz çizim, PDF ve kamera yansıtma.',
    desktop: {
      entry: {
        Name: 'TahtaBağ',
        Comment: 'Akıllı tahta ve tablet bağlantısı',
        Keywords: 'tahta;tablet;ipad;yansıtma;',
        StartupWMClass: 'TahtaBag',
      },
    },
  },
  deb: {
    // Flaş bekçisi her öğretmen oturumunda kendiliğinden başlar.
    fpm: ['electron/linux/tahtabag-flas.desktop=/etc/xdg/autostart/tahtabag-flas.desktop'],
  },
  artifactName: 'tahtabag-${version}-${arch}.${ext}',
  publish: null,
};
