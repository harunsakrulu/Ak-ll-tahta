# GitHub Pages sitesi

`.github/workflows/pages.yml`, `main` dalına her gönderimde uygulamayı statik site olarak derleyip GitHub Pages'te yayınlar. Adres: `https://<kullanıcı>.github.io/<repo>/`.

## Sitede ne çalışır

- Ana sayfa, PWA kurulumu ve çevrimdışı önbellek.
- **İnternetsiz mod:** tablet ve tahta aynı Wi-Fi'deyken QR kod ya da eşleme koduyla, sunucusuz (WebRTC) bağlanır. Pages HTTPS verdiği için tabletteki kamera ile QR okuma da açılır.

## Sitede ne çalışmaz

GitHub Pages yalnızca dosya sunar; `server.ts` (oda kodu, WebSocket ile canlı çizim, PDF/Z-Kitap yükleme, hızlı fotoğraf) orada çalışmaz. Site bu yüzden `VITE_STATIC_SITE=1` ile derlenir: oda açma düğmeleri ve oda bağlantıları doğrudan internetsiz moda geçer ve bunu bir uyarıyla söyler.

Canlı odalar için sunucu yine `npm start` ile (ya da Pardus ETAP masaüstü paketiyle) çalıştırılır.

## İlk kurulum (bir kez)

1. Repo ayarlarında **Settings → Pages → Build and deployment → Source: GitHub Actions** seçilir.
2. Ücretsiz GitHub hesabında Pages yalnızca herkese açık repolarda çalışır; gizli repoda Pages için GitHub Pro (ya da Öğrenci Paketi) gerekir.
3. `main`e gönderim ya da Actions sekmesinden **GitHub Pages → Run workflow** siteyi yayınlar.

## Yerelde aynı derleme

```bash
TAHTA_BASE_PATH=/Ak-ll-tahta/ VITE_STATIC_SITE=1 npm run build
```
