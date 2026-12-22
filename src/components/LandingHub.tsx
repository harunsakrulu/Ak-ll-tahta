import React, { useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  Camera,
  Download,
  Monitor,
  PenLine,
  QrCode,
  SplitSquareHorizontal,
  Tablet,
  WifiOff,
} from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall';
import { PWAInstallButton } from './PWAInstallButton';

interface LandingHubProps {
  savedRoomCode?: string;
  onStartBoard: () => Promise<void>;
  onStartBoardWithCode: (roomCode: string) => void;
  onStartTabletNew: () => Promise<void>;
  onJoinTablet: (roomCode: string) => void;
  /** Resolves false when the code is not in use, null when the server can't be asked. */
  checkRoomExists?: (roomCode: string) => Promise<boolean | null>;
  onStartDualPreview: () => Promise<void>;
  onStartOfflineTablet: () => void;
  onStartOfflineBoard: () => void;
  busy: boolean;
  /** The GitHub Pages site: no room server, so room codes and the two-screen demo do not work there. */
  staticSite?: boolean;
}

const DOWNLOAD_URL = 'https://github.com/harunsakrulu/Ak-ll-tahta/releases/latest';

export function LandingHub({
  savedRoomCode = '',
  onStartBoard,
  onStartBoardWithCode,
  onStartTabletNew,
  onJoinTablet,
  checkRoomExists,
  onStartDualPreview,
  onStartOfflineTablet,
  onStartOfflineBoard,
  busy,
  staticSite = false,
}: LandingHubProps) {
  const isOnline = useOnlineStatus();
  const [codeInput, setCodeInput] = useState(savedRoomCode);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [checkingCode, setCheckingCode] = useState(false);

  const handleCodeChange = (raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, 6);
    setCodeInput(digits);
    if (codeError) setCodeError(null);
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (codeInput.length !== 6) {
      setCodeError('Lütfen akıllı tahtada görünen 6 haneli oda kodunu girin.');
      return;
    }
    if (checkRoomExists) {
      setCheckingCode(true);
      const exists = await checkRoomExists(codeInput);
      setCheckingCode(false);
      // A mistyped code would silently open an empty room the board never sees.
      if (exists === false) {
        setCodeError('Bu kodla açık bir oda bulunamadı. Tahtadaki 6 haneli kodu kontrol edin.');
        return;
      }
    }
    onJoinTablet(codeInput);
  };

  const formattedCode =
    codeInput.length > 3 ? `${codeInput.slice(0, 3)} ${codeInput.slice(3)}` : codeInput;

  return (
    <div className="min-h-full bg-[#F4F6F8] text-slate-900 flex flex-col">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-xs border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-6 py-4 flex items-center justify-between gap-8">
          <a
            href={import.meta.env.BASE_URL}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            TahtaBağ
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <a
              href="#nasil-calisir"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Nasıl Bağlanır
            </a>
            <a
              href="#internetsiz-mod"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              İnternetsiz Mod
            </a>
            <a
              href="#ozellikler"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Özellikler
            </a>
            <a
              href="#ipad-ipuclari"
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              iPad Rehberi
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => (isOnline && !staticSite ? void onStartDualPreview() : onStartOfflineTablet())}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              {isOnline && !staticSite ? 'Çift Ekran Test Et' : 'İnternetsiz Tablet Aç'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Hero: 2-Column Balanced Classroom Pairing Hub */}
      <main className="flex-1">
        <section className="max-w-7xl mx-auto px-6 pt-12 pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
            {/* Left Column: Clear Positioning & Device Role Launchers */}
            <div className="lg:col-span-7 flex flex-col justify-between gap-8">
              <div>
                <p className="text-xs font-semibold text-sky-700">
                  Kablosuz Akıllı Tahta ve Apple Tablet Yansıtma
                </p>
                <h1 className="mt-3 text-3xl sm:text-4xl lg:text-[42px] font-bold tracking-tight text-slate-900 leading-[1.15] [text-wrap:balance]">
                  Tablette kitabınızı açıp kalemle çizin, akıllı tahtada anında görünsün
                </h1>
                <p className="mt-4 text-base text-slate-600 leading-relaxed max-w-2xl">
                  Kablo veya ekstra program kurmadan iPad ve akıllı tahtayı QR kod ile saniyeler
                  içinde eşleştirin. PDF kitaplarınızı, Web Z-Kitaplarınızı, tahtadaki masaüstü
                  Z-Kitap uygulamalarınızı veya Z-Kitap paketlerinizi açıp Apple Pencil ile üzerine
                  anında çizim yapın.
                </p>
              </div>

              {/* Two Role Action Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Smartboard Card */}
                <div className="rounded-2xl bg-white border border-slate-200 p-6 flex flex-col justify-between">
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-slate-900 text-white flex items-center justify-center">
                      <Monitor className="w-5 h-5" />
                    </div>
                    <h2 className="mt-4 text-lg font-semibold text-slate-900">
                      Akıllı Tahta Ekranı
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                      {staticSite
                        ? 'Sınıftaki akıllı tahtada açın. Tablet tahtadaki QR kodu, tahta da tabletteki yanıtı okur; tahtada kamera gerekir.'
                        : 'Sınıftaki akıllı tahtada açın. QR kod ve 6 haneli oda kodu anında oluşur.'}
                    </p>
                  </div>

                  <div className="mt-6 space-y-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void onStartBoard()}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>Tahtada Oturum Aç</span>
                    </button>
                    {savedRoomCode.length === 6 && !staticSite && (
                      <button
                        type="button"
                        onClick={() => onStartBoardWithCode(savedRoomCode)}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap"
                      >
                        Sabit Kodla Aç ({savedRoomCode.slice(0, 3)} {savedRoomCode.slice(3)})
                      </button>
                    )}
                  </div>
                </div>

                {/* Apple Tablet Card */}
                <div className="rounded-2xl bg-white border border-slate-200 p-6 flex flex-col justify-between">
                  <div>
                    <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center">
                      <Tablet className="w-5 h-5" />
                    </div>
                    <h2 className="mt-4 text-lg font-semibold text-slate-900">
                      Apple Tablet (iPad)
                    </h2>
                    <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                      {staticSite
                        ? 'Tahtayla aynı Wi-Fi’deyken açın ve tahtadaki QR kodu okutun. Tahta olmadan da PDF açıp çizebilirsiniz.'
                        : 'Tahtadaki 6 haneli kodu girerek bağlanın veya yeni oturumu tabletten başlatın.'}
                    </p>

                    {!staticSite && (
                    <form onSubmit={(e) => void handleJoinSubmit(e)} className="mt-4 space-y-2.5">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          placeholder="000 000"
                          value={formattedCode}
                          onChange={(e) => handleCodeChange(e.target.value)}
                          aria-label="6 haneli oda kodu"
                          className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-center font-mono-tabular text-base font-semibold tracking-widest text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={busy || checkingCode}
                          className="min-h-[44px] px-4 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center shrink-0 transition-colors"
                          aria-label="Odaya bağlan"
                        >
                          <ArrowRight className="w-4 h-4" />
                        </button>
                      </div>
                      {codeError && <p className="text-xs text-rose-600">{codeError}</p>}
                    </form>
                    )}
                  </div>

                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => (staticSite ? onStartOfflineTablet() : void onStartTabletNew())}
                    className="mt-4 w-full min-h-[40px] rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    {staticSite ? 'Tableti Aç' : 'Yeni Oturumu Tabletten Başlat'}
                  </button>
                </div>
              </div>
            </div>

            {staticSite && (
              <div className="lg:col-span-5 rounded-2xl bg-slate-900 text-white p-7 flex flex-col justify-between gap-6">
                <div>
                  <p className="text-xs text-slate-400">Pardus ETAP tahtalar için</p>
                  <h2 className="mt-3 text-2xl font-bold tracking-tight">Tahtaya kurulan sürüm</h2>
                  <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                    Kamerası olmayan tahtalar için en rahat yol budur. Tahtada QR kod çıkar, tabletin
                    kamerasıyla okutunca bağlanırsınız. İnternet gerekmez; PDF, Z-Kitap ve belge kamerası da
                    çalışır.
                  </p>
                </div>
                <a
                  href={DOWNLOAD_URL}
                  className="w-full min-h-[46px] px-4 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4" />
                  <span>Tahta Sürümünü İndir</span>
                </a>
              </div>
            )}

            {/* Right Column: Live Interactive Dual-Preview Spotlight */}
            {!staticSite && (
            <div className="lg:col-span-5 rounded-2xl bg-slate-900 text-white p-7 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span>Hemen Deneyin</span>
                  <span>Gerçek Zamanlı Eşleştirme</span>
                </div>
                <h2 className="mt-3 text-2xl font-bold tracking-tight">
                  Tek ekranda Tablet + Tahta senkronizasyonunu görün
                </h2>
                <p className="mt-2.5 text-sm text-slate-300 leading-relaxed">
                  Şu an sınıfta değilseniz bile solda tablet kalemini, sağda akıllı tahta ekranını
                  yan yana açarak örnek ders kitabı veya kendi PDF dosyanız üzerinde anında test
                  edebilirsiniz.
                </p>

                {/* Crisp minimalist classroom sync illustration */}
                <div className="mt-6 rounded-xl bg-slate-800/80 border border-white/10 p-4">
                  <div className="grid grid-cols-12 gap-3 items-center">
                    <div className="col-span-5 rounded-lg bg-white text-slate-900 p-3">
                      <div className="flex items-center justify-between text-[10px] font-medium text-slate-400">
                        <span>iPad</span>
                        <span>Kalem</span>
                      </div>
                      <div className="mt-2 space-y-1.5">
                        <div className="h-1.5 w-3/4 rounded bg-slate-200" />
                        <div className="h-1.5 w-full rounded bg-slate-200" />
                        <svg viewBox="0 0 120 42" className="w-full h-10 mt-1">
                          <path
                            d="M8 30 Q 32 6, 56 24 T 112 14"
                            fill="none"
                            stroke="#0284C7"
                            strokeWidth="3"
                            strokeLinecap="round"
                          />
                          <rect
                            x="14"
                            y="18"
                            width="44"
                            height="9"
                            fill="#FACC15"
                            fillOpacity="0.45"
                            rx="2"
                          />
                        </svg>
                      </div>
                    </div>

                    <div className="col-span-2 flex flex-col items-center justify-center text-sky-400">
                      <ArrowRight className="w-5 h-5" />
                      <span className="mt-1 text-[10px] font-mono-tabular text-slate-400">
                        Canlı
                      </span>
                    </div>

                    <div className="col-span-5 rounded-lg bg-white text-slate-900 p-3 ring-2 ring-sky-500/40">
                      <div className="flex items-center justify-between text-[10px] font-medium text-slate-400">
                        <span>Akıllı Tahta</span>
                        <span>4K</span>
                      </div>
                      <div className="mt-2 space-y-1.5">
                        <div className="h-1.5 w-3/4 rounded bg-slate-200" />
                        <div className="h-1.5 w-full rounded bg-slate-200" />
                        <svg viewBox="0 0 120 42" className="w-full h-10 mt-1">
                          <path
                            d="M8 30 Q 32 6, 56 24 T 112 14"
                            fill="none"
                            stroke="#0284C7"
                            strokeWidth="3"
                            strokeLinecap="round"
                          />
                          <rect
                            x="14"
                            y="18"
                            width="44"
                            height="9"
                            fill="#FACC15"
                            fillOpacity="0.45"
                            rx="2"
                          />
                        </svg>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={() => void onStartDualPreview()}
                className="mt-6 w-full min-h-[46px] px-4 py-3 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap"
              >
                <SplitSquareHorizontal className="w-4 h-4" />
                <span>Canlı Çift Ekran Denemesini Aç</span>
              </button>
            </div>
            )}
          </div>
        </section>

        {/* Offline & Local LAN Pairing Section */}
        <section id="internetsiz-mod" className="max-w-7xl mx-auto px-6 pb-14">
          <div className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="max-w-2xl">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-700">
                <WifiOff className="w-4 h-4" />
                <span>İnternetsiz Çalışma ve Yerel Ağ (PWA)</span>
              </div>
              <h2 className="mt-2 text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                Sınıfta internet kesilse bile ders anlatmaya devam edin
              </h2>
              <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                TahtaBağ&apos;ı iPad&apos;inize ve akıllı tahtaya bir kez yüklediğinizde (Ana Ekrana
                Ekle) internet olmadan da açılır. PDF ve ZIP/EPUB Z-Kitap dosyalarınızı tamamen
                cihaz içinde açabilir; iki cihaz aynı okul Wi-Fi ağına veya iPad erişim noktasına
                bağlıyken internetsiz doğrudan eşleştirebilirsiniz.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <PWAInstallButton />
              <button
                type="button"
                onClick={onStartOfflineTablet}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap transition-colors"
              >
                İnternetsiz Tablet Aç
              </button>
              <button
                type="button"
                onClick={onStartOfflineBoard}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold whitespace-nowrap transition-colors"
              >
                İnternetsiz Tahta Aç
              </button>
            </div>
          </div>
        </section>

        {/* 3-Step Wireless Pairing Guide */}
        <section id="nasil-calisir" className="border-t border-slate-200 bg-white">
          <div className="max-w-7xl mx-auto px-6 py-14">
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">
              Üç adımda kablosuz sınıf bağlantısı
            </h2>
            <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-8">
              <div>
                <div className="font-mono-tabular text-sm font-semibold text-sky-700">01</div>
                <h3 className="mt-2 text-base font-semibold text-slate-900">
                  Akıllı tahtada oturumu açın
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                  Tahtadaki tarayıcıdan bu sayfayı açıp &ldquo;Tahtada Oturum Aç&rdquo; düğmesine
                  dokunun. Ekranda büyük bir QR kod ve 6 haneli oda kodu görünür.
                </p>
              </div>
              <div>
                <div className="font-mono-tabular text-sm font-semibold text-sky-700">02</div>
                <h3 className="mt-2 text-base font-semibold text-slate-900">
                  iPad kamerasıyla QR kodu okutun
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                  Apple tabletinizin kamerasını tahtadaki QR koda doğrultun. Safari doğrudan çizim
                  stüdyosunu açar ve tahtaya kablosuz olarak bağlanır.
                </p>
              </div>
              <div>
                <div className="font-mono-tabular text-sm font-semibold text-sky-700">03</div>
                <h3 className="mt-2 text-base font-semibold text-slate-900">
                  Kitabınızı açıp kalemle çizin
                </h3>
                <p className="mt-1.5 text-sm text-slate-600 leading-relaxed">
                  PDF ders kitabınızı, fotoğraf çektiğiniz bir test sayfasını veya boş tahtayı açın.
                  Apple Pencil ile çizdiğiniz her çizgi ve fosforlu vurgu anında tahtada görünür.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Capabilities & iPad Tips */}
        <section id="ozellikler" className="max-w-7xl mx-auto px-6 py-14">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7">
              <h2 className="text-2xl font-bold tracking-tight text-slate-900">
                Ders anlatımı için tasarlanmış araçlar
              </h2>
              <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-6">
                <FeatureItem
                  icon={<BookOpen className="w-5 h-5 text-sky-700" />}
                  title="Z-Kitap, PDF ve Çoklu Sayfa Desteği"
                  description="Web Z-Kitap adreslerini, akıllı tahtada kurulu Z-Kitap pencerelerini, PDF kitapları, ZIP/EPUB paketlerini ve çoklu ekran görüntülerini tek yerden yansıtın."
                />
                <FeatureItem
                  icon={<PenLine className="w-5 h-5 text-sky-700" />}
                  title="Apple Pencil Basınç ve Avuç İçi Reddi"
                  description="Sadece Kalem modu açıkken elinizi iPad ekranına rahatça yaslayarak yazabilir, fosforlu kalemle metinleri okunaklı biçimde vurgulayabilirsiniz."
                />
                <FeatureItem
                  icon={<Camera className="w-5 h-5 text-sky-700" />}
                  title="Belge Kamerası ve Kare Dondurma"
                  description="Masadaki basılı kitabınızı iPad arka kamerasıyla tahtaya canlı yansıtın veya tek dokunuşla kareyi dondurup üzerine çözüm yazın."
                />
                <FeatureItem
                  icon={<Monitor className="w-5 h-5 text-sky-700" />}
                  title="Canlı Lazer ve İki Yönlü Tahta"
                  description="Lazer işaretçiyle önemli formülleri gösterin; dilediğinizde tahta kilidini açarak öğrencilerin de tahtadan soru çözmesine izin verin."
                />
              </div>
            </div>

            <div
              id="ipad-ipuclari"
              className="lg:col-span-5 rounded-2xl bg-white border border-slate-200 p-6 flex flex-col justify-between"
            >
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  Apple iPad kullanım ipuçları
                </h3>
                <ul className="mt-4 space-y-3.5 text-sm text-slate-600 leading-relaxed">
                  <li>
                    <strong className="text-slate-900">Z-Kitap bağlama:</strong> Web Z-Kitap
                    adresinizi doğrudan açabilir, akıllı tahtadaki Fernus/Palme/345 gibi kurulu
                    Z-Kitap penceresini <em>Tahtadaki Z-Kitabı Paylaş</em> ile iPad&apos;e canlı
                    aktarabilir veya iPad Z-Kitap uygulamasından kopyaladığınız sayfayı ⌘V ile
                    yapıştırabilirsiniz.
                  </li>
                  <li>
                    <strong className="text-slate-900">Avuç içi reddetme:</strong> Alt araç
                    çubuğundan &ldquo;Sadece Kalem&rdquo; seçeneğini açtığınızda parmak ve avuç
                    teması çizim yapmaz; yalnızca Apple Pencil yazar.
                  </li>
                  <li>
                    <strong className="text-slate-900">Basılı kitap yansıtma:</strong> iPad Safari
                    sistem ekran paylaşımını kısıtladığı için, fiziksel kitabınızı göstermek
                    istediğinizde &ldquo;Belge Kamerası&rdquo; aracını kullanıp tek tuşla dondurarak
                    üzerine çizebilirsiniz.
                  </li>
                </ul>
              </div>
              <p className="mt-6 pt-4 border-t border-slate-100 text-xs text-slate-500">
                Aynı ağda veya internet üzerinden tüm güncel tarayıcılarla (iPadOS Safari, Chrome,
                Edge, Pardus) uyumludur.
              </p>
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}

function FeatureItem({
  icon,
  title,
  description,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
}) {
  return (
    <div className="space-y-2">
      <div className="w-9 h-9 rounded-lg bg-sky-50 border border-sky-100 flex items-center justify-center">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
      <p className="text-sm text-slate-600 leading-relaxed">{description}</p>
    </div>
  );
}
