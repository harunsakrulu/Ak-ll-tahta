# TahtaBağ'ı Pardus ETAP tahtasında çalıştırma

Bu kılavuz, TahtaBağ'ı okuldaki etkileşimli tahtaya (Pardus ETAP) kurmayı ve iPad'i
tahtaya bağlamayı anlatır. Uygulama tahtanın kendisinde çalışır; **internet ve okulun
web filtresi gerekmez**. Tablet, tahtanın yerel ağdaki adresine bağlanır.

> Not: Paket bulut bilgisayarda Debian tabanlı bir sistemde derlenip denendi.
> Gerçek bir Pardus ETAP tahtasında henüz denenmedi. İlk denemede aşağıdaki
> "Elle deneme adımları" listesini kullanın.

## Hangi dosyayı indireceğim?

GitHub'da **Actions → "ETAP paketi"** iş akışının son başarılı çalışmasını açın,
sayfanın altındaki **Artifacts** bölümünden `tahtabag-linux` dosyasını indirin.
İçinden iki dosya çıkar:

| Dosya | Ne zaman |
|---|---|
| `tahtabag-<sürüm>-amd64.deb` | Tahtanın yönetici (etapadmin) şifresi biliniyorsa. Tüm kullanıcılar için kurulur. |
| `tahtabag-<sürüm>-x64.tar.gz` | Yönetici şifresi yoksa. Sadece oturum açan kullanıcıya kurulur. |

Dosyaları bir USB belleğe kopyalayıp tahtaya takın.

## Kurulum A: Yönetici şifresiyle (.deb, önerilen)

1. USB bellekteki `.deb` dosyasını tahtada **Ev** klasörüne kopyalayın.
2. Dosyaya çift dokunun. Paket kurucu açılırsa **Kur**'a basın ve yönetici (etapadmin) şifresini girin.
3. Paket kurucu açılmazsa dosyanın bulunduğu klasörde boş bir yere sağ tıklayıp
   **Terminalde Aç** deyin ve şunu yazın (şifre sorulursa yönetici şifresi):

   ```
   sudo apt install ./tahtabag-1.0.0-amd64.deb
   ```

   Öğretmen hesabının `sudo` yetkisi yoksa tahtada **etapadmin** hesabıyla oturum açıp aynı adımları yapın.
4. Uygulamalar menüsünde **TahtaBağ** çıkar. Kurulum bir kez yapılır; bütün öğretmen hesaplarında görünür.

## Kurulum B: Yönetici şifresi olmadan (.tar.gz)

1. USB bellekteki `.tar.gz` dosyasını tahtada **Ev** klasörüne kopyalayın
   (USB bellek üzerinde açmayın, orada çalıştırma izni olmaz).
2. Dosyaya sağ tıklayıp **Buraya Çıkart** deyin. `tahtabag-1.0.0-x64` adında bir klasör oluşur.
3. Bu klasörü açın, boş bir yere sağ tıklayıp **Terminalde Aç** deyin ve şunu yazın:

   ```
   sh kur.sh
   ```

4. Masaüstünde ve Uygulamalar menüsünde **TahtaBağ** simgesi çıkar. Bu kurulum sadece o
   kullanıcı hesabında görünür. Başka bir öğretmen hesabında da kullanılacaksa 3. adımı o hesapta tekrarlayın.

Çıkarttığınız `tahtabag-1.0.0-x64` klasörünü kurulumdan sonra silebilirsiniz.

## Derste kullanım

1. Tahtada **TahtaBağ** simgesine dokunun. Tahta ekranı açılır ve ortada bir kart görünür:
   QR kod, 6 haneli oda kodu ve tahtanın adresi (ör. `192.168.1.20:3000`).
2. iPad'i tahtayla **aynı Wi-Fi ağına** bağlayın. iPad'e bir şey kurmanız gerekmez.
3. iPad'de **Kamera** uygulamasını açıp tahtadaki QR koda tutun, çıkan bağlantıya dokunun.
   Safari açılır ve iPad doğrudan tahtaya bağlanır.
   QR okunmazsa Safari'nin adres çubuğuna tahtadaki adresi yazın (ör. `192.168.1.20:3000`) ve oda kodunu girin.
4. iPad'de çizdikleriniz, açtığınız PDF ve sayfalar tahtada anında görünür.

Tahta her açıldığında **aynı oda kodunu** kullanır; iPad'de kaydettiğiniz bağlantı ertesi gün de çalışır.
Çizimler ve yüklenen dosyalar tahtada saklanır (7 gün kullanılmayan odalar silinir).

Kısayollar: **F11** tam ekran, **F5** yenile, **Ctrl+Q** kapat.

## iPad tahtaya bağlanamıyorsa

Okul Wi-Fi'si bazen aynı ağdaki cihazların birbirini görmesini engeller (istemci yalıtımı).
Bu durumda QR doğru okunsa bile sayfa açılmaz. Çözüm:

1. Telefonunuzda **Kişisel Erişim Noktası / Hotspot**'u açın. İnternet paketi harcanmaz,
   cihazlar sadece birbirine bağlanır.
2. Tahtayı ve iPad'i bu erişim noktasına bağlayın.
3. Tahtada **F5**'e basın. Kartta yeni adres görünür; iPad'le QR'ı yeniden okutun.

Ayrıca kontrol edin:
- iPad ile tahta aynı ağda mı (biri "Okul", diğeri "Misafir" ağında olmasın)?
- Tahtadaki adres `169.254...` ile başlıyorsa tahta ağa bağlı değildir.

## Canlı belge kamerası (iPad kamerasını tahtaya yansıtma)

iPad'in canlı kamerası sadece güvenli (`https`) sayfada açılır. Bunun için tahta ikinci bir
güvenli adres de sunar.

1. Tahtada üst menüden **QR Göster**'e dokunun. "Canlı belge kamerası için güvenli adres"
   satırındaki adresi (ör. `https://192.168.1.20:3443/...`) iPad Safari'sine yazın.
2. Safari "Bu bağlantı gizli değil" uyarısı verir. Bu, sertifikanın tahtanın kendisi tarafından
   üretilmesindendir. **Ayrıntıları Göster → bu web sitesini ziyaret et** deyin.
3. Belge kamerası artık açılır.

Tek dokunuşla fotoğraf çekip tahtaya gönderme (kamera simgesi) güvenli adres gerektirmez,
normal adreste de çalışır.

Sınır: Bu güvenli adres gerçek bir iPad ve ETAP tahtasıyla henüz denenmedi. Safari bazı
sürümlerde kendinden imzalı sertifikalı canlı bağlantıyı kabul etmeyebilir; o durumda
fotoğraf gönderme ve PDF yükleme ile devam edin.

## Kaldırma

- .deb ile kurulduysa: `sudo apt remove tahtabag`
- kur.sh ile kurulduysa: `~/.local/share/tahtabag` klasörünü, `~/.local/share/applications/tahtabag.desktop`
  ve masaüstündeki `tahtabag.desktop` dosyasını silin.

Odalar ve dosyalar `~/.config/TahtaBag/data` klasöründe durur.

## Elle deneme adımları (ilk kurulumda)

Aynı yerel ağa bağlı bir tahta (ya da Pardus/Debian yüklü bir bilgisayar) ve bir iPad ile:

1. Paketi kurup TahtaBağ'ı açın. Kartta QR, oda kodu ve `192.168...:3000` gibi bir adres görünmeli.
2. iPad Kamera'yla QR'ı okutun. iPad'de tablet ekranı açılmalı, tahtanın üst çubuğunda tablet bağlandı görünmeli.
3. iPad'de kalemle çizin. Çizgi tahtada gecikmesiz görünmeli.
4. iPad'den bir PDF yükleyin, sayfa değiştirin. Tahta aynı sayfayı göstermeli.
5. Tahtayı kapatıp açın. Aynı oda kodu ve önceki çizimler gelmeli.
6. Güvenli adresle (yukarıdaki bölüm) canlı belge kamerasını deneyin.
7. İnternet kablosunu çıkarıp / Wi-Fi'nin internetini kesip 2-4. adımları tekrarlayın.
8. Okul Wi-Fi'sinde bağlanmazsa telefon erişim noktasıyla deneyin.

Bir adım çalışmazsa tahtada `Ctrl+Alt+T` ile terminal açıp uygulamayı terminalden başlatın,
ekrana düşen hatayı not edin:

```
/opt/TahtaBag/tahtabag-baslat.sh                 # .deb ile kurulduysa
~/.local/share/tahtabag/tahtabag-baslat.sh       # kur.sh ile kurulduysa
```

## Geliştirici notları

- Paket biçimi: **Electron**. Sunucu (Express + WebSocket) Electron'un ana sürecinde çalışır,
  pencere `http://localhost:3000` adresini açar. Tahtada ayrıca Node.js ya da tarayıcı gerekmez.
- **AppImage üretilmiyor**: Pardus 23 (Debian 12) varsayılan olarak `libfuse2` içermiyor,
  AppImage'lar bu yüzden açılmayabiliyor. `.tar.gz` aynı işi kurulum yetkisi olmadan görüyor.
- Port 3000 doluysa 3001, 3002... denenir. Güvenli adres 3443'ten başlar.
  Ortam değişkenleri: `PORT`, `TAHTA_HTTPS_PORT`, `TAHTA_DATA_DIR`.
- Kendinden imzalı sertifika ilk açılışta `~/.config/TahtaBag/tls` içinde üretilir, 300 günde bir yenilenir.
- Komutlar:
  - `npm run desktop:start` uygulamayı geliştirme bilgisayarında Electron ile açar.
  - `npm run desktop:dist` `release/` klasörüne `.deb` ve `.tar.gz` üretir.
- CI: `.github/workflows/etap-paketi.yml` her PR'da ve `main`'e her push'ta paketleri derleyip
  Artifacts'e koyar. `v1.0.0` gibi bir etiket gönderildiğinde paketler GitHub Release'e de eklenir.
