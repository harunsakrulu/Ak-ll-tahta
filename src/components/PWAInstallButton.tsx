import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export function PWAInstallButton({ compact = false }: PWAInstallButtonProps) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className={`min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-900 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'px-2.5' : ''
        }`}
      >
        <Download className="w-4 h-4 text-sky-600" />
        <span>Cihaza Yükle (Çevrimdışı)</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setShowGuide(true)}
        className={`min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
          compact ? 'px-2.5' : ''
        }`}
      >
        <Download className="w-4 h-4 text-sky-600" />
        <span>{isIOS ? "iPad'e Yükle" : 'Çevrimdışı Yükle'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-white border border-slate-200 shadow-xl p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">
                  {isIOS ? "Apple Tablete (iPad) Yükle" : 'Cihaza Çevrimdışı Uygulama Olarak Yükle'}
                </h3>
                <p className="mt-1 text-xs text-slate-500">
                  Bir kez yüklediğinizde internet olmasa bile ana ekrandan açıp kullanabilirsiniz.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Kapat"
                className="min-h-[38px] min-w-[38px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700 leading-relaxed">
                <li>
                  <strong className="text-slate-900">1.</strong> Safari adres çubuğundaki{' '}
                  <strong>Paylaş (yukarı ok)</strong> düğmesine dokunun.
                </li>
                <li>
                  <strong className="text-slate-900">2.</strong> Aşağı kaydırıp{' '}
                  <strong>Ana Ekrana Ekle</strong> seçeneğine dokunun.
                </li>
                <li>
                  <strong className="text-slate-900">3.</strong> Sağ üstten{' '}
                  <strong>Ekle</strong> deyin; TahtaBağ artık iPad ana ekranınızdan internetsiz de
                  açılır.
                </li>
              </ol>
            ) : (
              <ol className="mt-4 space-y-2.5 text-sm text-slate-700 leading-relaxed">
                <li>
                  <strong className="text-slate-900">1.</strong> Tarayıcı adres çubuğunun sağındaki{' '}
                  <strong>Uygulamayı Yükle</strong> simgesine (veya tarayıcı menüsünden{' '}
                  <em>TahtaBağ uygulamasını yükle</em> seçeneğine) tıklayın.
                </li>
                <li>
                  <strong className="text-slate-900">2.</strong> Masaüstüne veya akıllı tahta
                  ekranına eklendikten sonra internet kesilse bile doğrudan açılır.
                </li>
              </ol>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-5 w-full min-h-[42px] rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition-colors"
            >
              Tamam
            </button>
          </div>
        </div>
      )}
    </>
  );
}
