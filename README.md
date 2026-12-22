# TahtaBağ

Tableti ve akıllı tahtayı kablosuz bağlayan uygulama. Tablette çizdiğiniz, açtığınız PDF ya da kitap sayfası anında tahtada görünür. Tablete bir şey kurmak gerekmez, tarayıcıda açılır.

## Tahtaya kurmak (Pardus ETAP)

1. [Son sürümü](https://github.com/harunsakrulu/Ak-ll-tahta/releases/latest) indirin. Yönetici şifresi yoksa `.tar.gz`, varsa `.deb` dosyasını seçin.
2. [Kurulum kılavuzundaki](docs/PARDUS-ETAP.md) adımları izleyin.
3. TahtaBağ'ı açın, çıkan QR kodu tabletin kamerasıyla okutun. Tahta ve tablet aynı Wi-Fi'de ya da aynı telefon erişim noktasında olmalı. İnternet gerekmez.

## Web sitesi

[harunsakrulu.github.io/Ak-ll-tahta](https://harunsakrulu.github.io/Ak-ll-tahta/) yalnızca internetsiz QR modunu çalıştırır; tahtada kamera gerekir. Ayrıntılar: [docs/GITHUB-PAGES.md](docs/GITHUB-PAGES.md)

## Geliştirme

Node 22.18 veya üstü gerekir.

```bash
npm install
npm run dev      # http://localhost:3000
npm run build && npm start
npm run lint && npm test
npm run desktop:dist   # .deb ve .tar.gz
```

Sunucu ayarları için `.env.example` dosyasına bakın.
