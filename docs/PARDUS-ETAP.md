# TahtaBağ'ı Pardus ETAP tahtasında çalıştırma

Bu kılavuz, TahtaBağ'ı okuldaki etkileşimli tahtaya (Pardus ETAP) kurmayı ve iPad'i
tahtaya bağlamayı anlatır. Uygulama tahtanın kendisinde çalışır; **internet ve okulun
web filtresi gerekmez**. Tablet, tahtanın yerel ağdaki adresine bağlanır.

> Not: Paket bulut bilgisayarda Debian tabanlı bir sistemde derlenip denendi.
> Gerçek bir Pardus ETAP tahtasında henüz denenmedi. İlk denemede aşağıdaki
> "Elle deneme adımları" listesini kullanın.

## Hangi dosyayı indireceğim?

[Son sürüm sayfasını](https://github.com/harunsakrulu/Ak-ll-tahta/releases/latest) açın. GitHub'a giriş
yapmak gerekmez. Sayfanın altındaki **Assets** bölümünden size uyan dosyayı indirin:

| Dosya | Ne zaman |
|---|---|
| `tahtabag-<sürüm>-amd64.deb` | Tahtanın yönetici (etapadmin) şifresi biliniyorsa. Tüm kullanıcılar için kurulur. |
| `tahtabag-<sürüm>-x64.tar.gz` | Yönetici şifresi yoksa. Sadece oturum açan kullanıcıya kurulur. |

Okul ağı indirmeyi engelliyorsa dosyayı evde indirip USB bellekle tahtaya taşıyın.

## Kurulum A: Yönetici şifresiyle (.deb, önerilen)

1. USB bellekteki `.deb` dosyasını tahtada **Ev** klasörüne kopyalayın.
2. Dosyaya çift dokunun. Paket kurucu açılırsa **Kur**'a basın ve yönetici (etapadmin) şifresini girin.
3. Paket kurucu açılmazsa dosyanın bulunduğu klasörde boş bir yere sağ tıklayıp
   **Terminalde Aç** deyin ve şunu yazın (şifre sorulursa yönetici şifresi):

   ```
   sudo apt install ./tahtabag-1.1.0-amd64.deb
   ```

   Öğretmen hesabının `sudo` yetkisi yoksa tahtada **etapadmin** hesabıyla oturum açıp aynı adımları yapın.
4. Uygulamalar menüsünde **TahtaBağ** çıkar. Kurulum bir kez yapılır; bütün öğretmen hesaplarında görünür.

## Kurulum B: Yönetici şifresi olmadan (.tar.gz)

1. USB bellekteki `.tar.gz` dosyasını tahtada **Ev** klasörüne kopyalayın
   (USB bellek üzerinde açmayın, orada çalıştırma izni olmaz).
2. Dosyaya sağ tıklayıp **Buraya Çıkart** deyin. `tahtabag-1.1.0-x64` adında bir klasör oluşur.
3. Bu klasörü açın, boş bir yere sağ tıklayıp **Terminalde Aç** deyin ve şunu yazın:

   ```
   sh kur.sh
   ```

4. Masaüstünde ve Uygulamalar menüsünde **TahtaBağ** simgesi çıkar. Bu kurulum sadece o
   kullanıcı hesabında görünür. Başka bir öğretmen hesabında da kullanılacaksa 3. adımı o hesapta tekrarlayın.

Çıkarttığınız `tahtabag-1.1.0-x64` klasörünü kurulumdan sonra silebilirsiniz.

**Güncelleme:** Yeni sürümü aynı adımlarla kurun. Açık olan TahtaBağ çizimleri kaydedip kapanır,
oda kodu ve çizimler korunur.

## Derste kullanım

1. Tahtada **TahtaBağ** simgesine dokunun. Tahta ekranı açılır ve ortada bir kart görünür:
   QR kod, 6 haneli oda kodu ve tahtanın adresi (ör. `192.168.1.20:3000`). Tahtada eski çizimler varsa
   QR ayrı bir pencerede çıkar ve tablet bağlanınca kendiliğinden kapanır (klavyede **Esc** de kapatır).
2. iPad'i tahtayla **aynı Wi-Fi ağına** bağlayın. iPad'e bir şey kurmanız gerekmez.
3. iPad'de **Kamera** uygulamasını açıp tahtadaki QR koda tutun, çıkan bağlantıya dokunun.
   Safari açılır ve iPad doğrudan tahtaya bağlanır.
   QR okunmazsa Safari'nin adres çubuğuna tahtadaki adresi yazın (ör. `192.168.1.20:3000`) ve oda kodunu girin.
4. iPad'de çizdikleriniz, açtığınız PDF ve sayfalar tahtada anında görünür.

Tahta her açıldığında **aynı oda kodunu** kullanır; iPad'de kaydettiğiniz bağlantı ertesi gün de çalışır.

### Kim bağlanabilir

Oda kodunu bilmek tek başına yetmez; sınıftaki biri kodu görüp bağlanamaz.

- **QR'ı okutan ilk cihaz** onaysız girer. QR her kullanımda yenilenir, bu yüzden QR'ın
  fotoğrafını çeken biri sonradan giremez. Tahtada kısa bir uyarı çıkar: "QR ile bağlandı".
  Bağlanan siz değilseniz uyarıdaki **Bu ben değilim, çıkar** düğmesine dokunun.
- **Kodu elle yazan cihaz** bekletilir. Odadaki bir cihazda (tahta ya da iPad'iniz)
  cihazın türüyle birlikte "Bağlanmak istiyor" kartı çıkar: **Kabul et** ya da **Reddet**. Tahtanın dokunmatiği
  çalışmıyorsa klavyede **Enter** kabul eder, **Esc** reddeder.
- Bir kez kabul edilen iPad hatırlanır; ertesi gün yeniden onay istenmez.
- Hatırlanan cihazları görmek ve çıkarmak için **QR Göster** penceresinin altındaki listeyi kullanın.
- Kodu çok kez yanlış deneyen cihaz 10 dakika bekletilir.

Güncellemeden önce açılmış eski bir oda ilk açılışta bir kez yeni kodla değiştirilir.
iPad'deki eski bağlantıyı silip yeni QR'ı okutun.
Çizimler ve yüklenen dosyalar tahtada saklanır (120 gün kullanılmayan odalar silinir).

PDF ya da kitap açtığınızda tahta defterindeki notlar silinmez; **Tahta** düğmesine basınca geri gelir.

Kısayollar: **F11** tam ekran, **F5** yenile, **Ctrl+Q** kapat.

## Flaşı takınca otomatik açılma

TahtaBağ, öğretmenin USB belleği takılınca kendiliğinden açılıp QR'ı gösterebilir.
Tahta kilidini açtığınız ETAP flaşını kullanabilirsiniz; ayrı bir flaş gerekmez.

**Flaşı hazırlama (bir kez):** Flaşı herhangi bir bilgisayara takın ve **en üst klasörüne**
`tahtabag.txt` adında boş bir dosya koyun (Not Defteri'nde boş belge → bu adla kaydet).
Dosyanın içi önemli değildir, adı yeterlidir. Flaştaki başka hiçbir dosyaya dokunmayın.

**Nasıl çalışır:**
- Tahtada oturum açıkken küçük bir bekçi (`tahtabag-flas-bekcisi.sh`) iki saniyede bir
  takılı belleklerin en üst klasöründe `tahtabag.txt` adını arar.
- Bulunca TahtaBağ açılır; zaten açıksa öne gelir ve QR penceresi açılır.
- Flaş çıkarılınca TahtaBağ kapanır: çizimler kaydedilir, iPad'lerin bağlantısı kesilir.
  Ertesi derste aynı oda kodu ve QR gelir.
- Bekçi flaştan hiçbir program çalıştırmaz, hiçbir dosyayı okumaz, değiştirmez ya da
  kopyalamaz. ETAP kilit anahtarı dosyasına dokunmaz; tahtanın kilidi her zamanki gibi çalışır.

**Kurulum:**
- `.deb` ile kurulduysa bekçi bütün öğretmen hesaplarında kendiliğinden başlar
  (`/etc/xdg/autostart`). Bu kurulum yönetici (etapadmin) şifresi ister. Kurduktan sonra
  oturumu bir kez kapatıp açın.
- `kur.sh` ile kurulduysa bekçi yalnızca o kullanıcı için kurulur ve hemen başlar,
  şifre gerekmez. İstemiyorsanız kurulumu `sh kur.sh --flassiz` ile yapın.

**Kapatmak için:** `kur.sh` kurulumunda `~/.config/autostart/tahtabag-flas.desktop`
dosyasını silin ve oturumu kapatıp açın. `.deb` kurulumunda Ayarlar → Başlangıç
Uygulamaları'ndan "TahtaBağ flaş bekçisi"ni kapatın.

Sınır: Gerçek bir ETAP tahtasında henüz denenmedi. Bekçi, flaşın `/media/<kullanıcı>/`
altına bağlandığını varsayar (Pardus'ta öyle). ETAP flaşı başka bir yere bağlıyorsa ya da kilit
programı flaşı oturuma bağlamıyorsa bekçi flaşı görmez; o durumda TahtaBağ'ı simgeden açın.

## iPad tahtaya bağlanamıyorsa

Okul Wi-Fi'si bazen aynı ağdaki cihazların birbirini görmesini engeller (istemci yalıtımı).
Bu durumda QR doğru okunsa bile sayfa açılmaz. Çözüm:

1. Telefonunuzda **Kişisel Erişim Noktası / Hotspot**'u açın. İnternet paketi harcanmaz,
   cihazlar sadece birbirine bağlanır.
2. Tahtayı ve iPad'i bu erişim noktasına bağlayın.
3. Birkaç saniye içinde QR penceresindeki adres kendiliğinden yenilenir; iPad'le QR'ı yeniden okutun.

Ayrıca kontrol edin:
- iPad ile tahta aynı ağda mı (biri "Okul", diğeri "Misafir" ağında olmasın)?
- Tahtada "Bu tahta bir ağa bağlı değil" uyarısı varsa önce tahtayı ağa bağlayın.

## Canlı belge kamerası (iPad kamerasını tahtaya yansıtma)

iPad'in canlı kamerası sadece güvenli (`https`) sayfada açılır. Bunun için tahta ikinci bir
güvenli adres de sunar.

1. Tahtada üst menüden **QR Göster**'e dokunun. "Canlı belge kamerası için güvenli adres"
   satırındaki adresi (ör. `https://192.168.1.20:3443/...`) iPad Safari'sine yazın.
2. Safari "Bu bağlantı gizli değil" uyarısı verir. Bu, sertifikanın tahtanın kendisi tarafından
   üretilmesindendir. **Ayrıntıları Göster → bu web sitesini ziyaret et** deyin.
3. Oda kodunu tahtadan onaylayıp üst menüden **Belge Kamerası**'na dokunun, kamera iznini verin.
   Görüntü tahtaya gelir; **Kareyi Dondur ve Çiz** ile üzerine çizebilirsiniz.

Tek dokunuşla fotoğraf çekip tahtaya gönderme (kamera simgesi) güvenli adres gerektirmez,
normal adreste de çalışır.

Sınır: Bu güvenli adres gerçek bir iPad ve ETAP tahtasıyla henüz denenmedi. Safari bazı
sürümlerde kendinden imzalı sertifikalı canlı bağlantıyı kabul etmeyebilir; o durumda
fotoğraf gönderme ve PDF yükleme ile devam edin.

## Kaldırma

- .deb ile kurulduysa: `sudo apt remove tahtabag`
- kur.sh ile kurulduysa: `~/.local/share/tahtabag` klasörünü, `~/.local/share/applications/tahtabag.desktop`,
  `~/.config/autostart/tahtabag-flas.desktop` ve masaüstündeki `tahtabag.desktop` dosyasını silin.

Odalar ve dosyalar `~/.config/TahtaBag/data` klasöründe durur.

## Elle deneme adımları (ilk kurulumda)

Aynı yerel ağa bağlı bir tahta (ya da Pardus/Debian yüklü bir bilgisayar) ve bir iPad ile:

1. Paketi kurup TahtaBağ'ı açın. Kartta QR, oda kodu ve `192.168...:3000` gibi bir adres görünmeli.
2. iPad Kamera'yla QR'ı okutun. iPad'de tablet ekranı açılmalı, tahtanın üst çubuğunda tablet bağlandı görünmeli.
   Tahtada "QR ile bağlandı" uyarısı çıkmalı.
2a. İkinci bir cihazda oda kodunu elle yazın. Tahtada onay kartı çıkmalı; Enter ile kabul edin.
3. iPad'de kalemle çizin. Çizgi tahtada gecikmesiz görünmeli.
4. iPad'den bir PDF yükleyin, sayfa değiştirin. Tahta aynı sayfayı göstermeli.
5. Tahtayı kapatıp açın. Aynı oda kodu ve önceki çizimler gelmeli.
6. Güvenli adresle (yukarıdaki bölüm) canlı belge kamerasını deneyin.
7. İnternet kablosunu çıkarıp / Wi-Fi'nin internetini kesip 2-4. adımları tekrarlayın.
8. Okul Wi-Fi'sinde bağlanmazsa telefon erişim noktasıyla deneyin.
9. Flaşın en üst klasörüne `tahtabag.txt` koyup takın. TahtaBağ açılmalı ve QR görünmeli.
   Flaşı çıkarın, TahtaBağ kapanmalı. Tahtanın kilidi bundan etkilenmemeli.
   Açılmazsa terminalde `ls /media/$USER` yazın ve flaşın orada görünüp görünmediğini not edin.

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
- Erişim: oda açılınca sunucu bir **sahip anahtarı** verir (yalnızca özeti saklanır). Electron bu
  anahtarı `~/.config/TahtaBag/tahta.json` içinde (izin 0600) tutar ve tahta sayfasını onunla açar.
  Kabul edilen her cihaza sunucu bir kimlik ve gizli anahtar verir; yeniden bağlanırken bu ikisi gerekir.
  Yüklemeler `X-Tahta-Auth: kimlik.anahtar` başlığı, Kestirme fotoğrafları `?key=` ister.
- Deneme sınırları: IP başına 10 dakikada 20 hatalı deneme (`TAHTA_MAX_FAILED_ATTEMPTS`),
  30 yeni oda (`TAHTA_MAX_NEW_ROOMS`). Ters vekil arkasında `TAHTA_TRUST_PROXY=true` ile
  `X-Forwarded-For` kullanılır; yalnızca vekil bu başlığı kendisi yazıyorsa açın.
- Kendinden imzalı sertifika ilk açılışta `~/.config/TahtaBag/tls` içinde üretilir, 300 günde bir yenilenir.
- Komutlar:
  - `npm run desktop:start` uygulamayı geliştirme bilgisayarında Electron ile açar.
  - `npm run desktop:dist` `release/` klasörüne `.deb` ve `.tar.gz` üretir.
- CI: `.github/workflows/etap-paketi.yml` her PR'da ve `main`'e her push'ta paketleri derleyip
  Artifacts'e koyar. `v1.1.0` gibi bir etiket gönderildiğinde paketler GitHub Release'e de eklenir.
