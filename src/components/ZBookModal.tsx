import React, { useRef, useState } from 'react';
import {
  Check,
  ClipboardPaste,
  Copy,
  FolderArchive,
  Globe,
  Images,
  MonitorUp,
  Smartphone,
  X,
} from 'lucide-react';
import { useEscape } from '../hooks/useEscape';
import { usePublicOrigin } from '../hooks/usePublicOrigin';

interface ZBookModalProps {
  roomCode: string;
  /** Room secret that lets a Shortcut post photos without joining the room. */
  snapKey: string | null;
  uploading: boolean;
  onClose: () => void;
  onOpenWebZBook: (url: string, title: string) => void;
  onUploadArchive: (file: File) => Promise<void>;
  onUploadMultipleImages: (files: File[]) => Promise<void>;
  onPasteFromClipboard: () => Promise<void>;
  onRequestBoardShare?: () => void;
}

type ModalTab = 'quick-snap' | 'board-zbook' | 'web' | 'files';

const QUICK_WEB_ZBOOKS = [
  {
    label: 'OGM Materyal',
    url: 'https://ogmmateryal.eba.gov.tr/',
    title: 'OGM Materyal Z-Kitap',
  },
  {
    label: 'MEB Ders Kitapları',
    url: 'https://www.eba.gov.tr/',
    title: 'EBA Dijital Kitap',
  },
];

export function ZBookModal({
  roomCode,
  snapKey,
  uploading,
  onClose,
  onOpenWebZBook,
  onUploadArchive,
  onUploadMultipleImages,
  onPasteFromClipboard,
  onRequestBoardShare,
}: ZBookModalProps) {
  const [tab, setTab] = useState<ModalTab>('quick-snap');
  const [webUrl, setWebUrl] = useState('');
  const [webTitle, setWebTitle] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [testingSnap, setTestingSnap] = useState(false);
  const [snapTestFeedback, setSnapTestFeedback] = useState<string | null>(null);

  useEscape(onClose);

  const archiveInputRef = useRef<HTMLInputElement | null>(null);
  const multiImageInputRef = useRef<HTMLInputElement | null>(null);

  const publicOrigin = usePublicOrigin();
  const keyQuery = snapKey ? `key=${encodeURIComponent(snapKey)}` : '';
  const quickSnapUrl = `${publicOrigin}/api/rooms/${roomCode}/quick-snap${keyQuery ? `?${keyQuery}` : ''}`;

  const handleCopySnapUrl = async () => {
    try {
      await navigator.clipboard.writeText(quickSnapUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2500);
    } catch {
      setSnapTestFeedback('Adres kopyalanamadı; metin kutusundan elle seçip kopyalayabilirsiniz.');
    }
  };

  const handleSendTestSnap = async () => {
    setTestingSnap(true);
    setSnapTestFeedback(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 960;
      canvas.height = 600;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        setSnapTestFeedback('Bu tarayıcı test görselini oluşturamadı.');
        return;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, 960, 600);
      ctx.strokeStyle = '#E2E8F0';
      ctx.lineWidth = 4;
      ctx.strokeRect(28, 28, 904, 544);
      ctx.fillStyle = '#0284C7';
      ctx.font = '600 22px system-ui, sans-serif';
      ctx.fillText('Z-Kitap Anlık Aktarım Testi · Oda ' + roomCode, 64, 96);
      ctx.fillStyle = '#0F172A';
      ctx.font = '700 32px system-ui, sans-serif';
      ctx.fillText('Tek Dokunuş Aktarım Hazır', 64, 154);
      ctx.fillStyle = '#475569';
      ctx.font = '400 22px system-ui, sans-serif';
      ctx.fillText(
        'Karekök veya başka bir Z-Kitap uygulamasından kestirmeyi tetiklediğinizde',
        64,
        220
      );
      ctx.fillText('sayfa aynen bunun gibi otomatik olarak iPad ve tahtaya düşer.', 64, 256);

      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (!blob) {
        setSnapTestFeedback('Bu tarayıcı test görselini oluşturamadı.');
        return;
      }

      // test=1: the server only checks the image; the open book and its notes stay untouched.
      const resp = await fetch(`/api/rooms/${roomCode}/quick-snap?test=1${keyQuery ? `&${keyQuery}` : ''}`, {
        method: 'POST',
        headers: { 'Content-Type': 'image/png' },
        body: blob,
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        setSnapTestFeedback(err.error || 'Test gönderimi başarısız oldu.');
        return;
      }
      setSnapTestFeedback(
        'Bağlantı çalışıyor. Kestirmeyi bu adresle kurduğunuzda ekran görüntüleri tahtaya ve tablete düşer.'
      );
    } catch {
      setSnapTestFeedback('Bağlantı hatası oluştu.');
    } finally {
      setTestingSnap(false);
    }
  };

  const handleWebSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = webUrl.trim();
    if (!trimmed) {
      setLocalError('Lütfen Z-Kitap web bağlantısını girin.');
      return;
    }
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setLocalError('Sadece http:// veya https:// bağlantıları desteklenir.');
        return;
      }
      setLocalError(null);
      onOpenWebZBook(parsed.href, webTitle.trim() || parsed.hostname);
      onClose();
    } catch {
      setLocalError('Geçerli bir internet adresi girin (ör. https://...).');
    }
  };

  const handleArchiveChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLocalError(null);
    await onUploadArchive(file);
    onClose();
  };

  const handleImagesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (list.length === 0) return;
    setLocalError(null);
    await onUploadMultipleImages(list);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={archiveInputRef}
          type="file"
          accept=".zip,.cbz,.epub,application/zip,application/epub+zip"
          onChange={(e) => void handleArchiveChange(e)}
          className="hidden"
        />
        <input
          ref={multiImageInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          multiple
          onChange={(e) => void handleImagesChange(e)}
          className="hidden"
        />

        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">Z-Kitap Bağla</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Telefondaki Karekök/Z-Kitap, tahtadaki masaüstü Z-Kitap, Web Z-Kitap veya paket ekleyin.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented Tabs */}
        <div className="px-6 pt-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-slate-100">
            {(
              [
                { id: 'quick-snap', label: 'Telefon / Karekök', icon: Smartphone },
                { id: 'board-zbook', label: 'Tahtadaki Z-Kitap', icon: MonitorUp },
                { id: 'web', label: 'Web Z-Kitap', icon: Globe },
                { id: 'files', label: 'Paket / Yapıştır', icon: FolderArchive },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setLocalError(null);
                }}
                className={`min-h-[38px] px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  tab === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Tab Body */}
        <div className="p-6">
          {tab === 'quick-snap' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">
                Telefonunuzda <strong>Karekök</strong> (veya başka bir Z-Kitap) açıkken uygulamadan
                çıkmadan <strong>telefonun arkasına çift dokunun</strong> — sayfa yarım saniyede
                otomatik olarak hem iPad’inize (kalemle çizime hazır) hem akıllı tahtaya düşer.
              </p>

              {/* Copyable Personal Shortcut Endpoint */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">
                    Tek Dokunuş Aktarım Adresi (Bu Oda İçin)
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySnapUrl()}
                    className="min-h-[32px] px-2.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUrl ? 'Kopyalandı' : 'Adresi Kopyala'}</span>
                  </button>
                </div>
                <input
                  type="text"
                  readOnly
                  value={quickSnapUrl}
                  onFocus={(e) => e.currentTarget.select()}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono-tabular text-xs text-slate-700 select-all"
                />
              </div>

              {/* 1-Minute One-Time Apple Shortcuts Setup */}
              <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-4 space-y-2 text-xs text-slate-700 leading-relaxed">
                <p className="font-semibold text-slate-900">
                  iPhone / iPad Kestirmeler Kurulumu (Bir kez, 30 saniye):
                </p>
                <div>
                  <strong className="text-slate-900">1.</strong> Apple <strong>Kestirmeler</strong>{' '}
                  uygulamasını açın → sağ üstten <strong>+</strong> ile yeni kestirme oluşturun.
                </div>
                <div>
                  <strong className="text-slate-900">2.</strong> İşlem ekleyin:{' '}
                  <strong>Ekran Görüntüsü Al</strong>.
                </div>
                <div>
                  <strong className="text-slate-900">3.</strong> İkinci işlem:{' '}
                  <strong>URL İçeriğini Al</strong> → yukarıda kopyaladığınız adresi yapıştırın →{' '}
                  <strong>Yöntem: POST</strong> → <strong>Gövde İste: Dosya</strong> →{' '}
                  <strong>Ekran Görüntüsü</strong> seçin.
                </div>
                <div>
                  <strong className="text-slate-900">4.</strong> <em>(Sadece iPhone, en pratik tetikleme)</em>{' '}
                  <strong>Ayarlar → Erişilebilirlik → Dokunma → Arkaya Dokun → Çift Dokunma</strong>{' '}
                  altından bu kestirmeyi seçin. Artık Karekök’te sayfayı açıp telefonun arkasına
                  çift tıklamanız yeterli.
                </div>
              </div>

              <p className="text-xs text-slate-500">
                İpucu: Ana sayfada bu 6 haneli oda kodunu sabit kodunuz olarak kullanırsanız
                kestirmeyi bir daha değiştirmeniz gerekmez.
              </p>

              {snapTestFeedback && (
                <p className="text-xs font-medium text-sky-700">{snapTestFeedback}</p>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  disabled={testingSnap}
                  onClick={() => void handleSendTestSnap()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-60 text-slate-800 text-xs font-semibold transition-colors"
                >
                  {testingSnap ? 'Gönderiliyor...' : 'Anlık Aktarımı Test Et'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors"
                >
                  Tamam
                </button>
              </div>
            </div>
          )}

          {tab === 'board-zbook' && (
            <div className="space-y-4">
              <p className="text-sm text-slate-700 leading-relaxed">
                Akıllı tahtada kurulu <strong>.exe veya Pardus Z-Kitap</strong> (Karekök, Fernus,
                345, Hız, Palme vb.) penceresini doğrudan iPad&apos;inize canlı çekip Apple Pencil
                ile üzerine çizebilirsiniz.
              </p>

              <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-2 text-sm text-slate-700">
                <div>
                  <strong className="text-slate-900">1.</strong> Akıllı tahtada Z-Kitap programını
                  açın.
                </div>
                <div>
                  <strong className="text-slate-900">2.</strong> Aşağıdaki düğmeye dokunduğunuzda
                  akıllı tahtada tek dokunuşlu <strong>Z-Kitap Penceresini Seç</strong> kartı çıkar.
                </div>
                <div>
                  <strong className="text-slate-900">3.</strong> Pencere seçildiğinde kitap
                  iPad&apos;e gelir; çizimleriniz anında tahtada görünür.
                </div>
              </div>

              <div className="rounded-xl bg-sky-50/70 border border-sky-200 p-3.5 text-xs text-slate-700 leading-relaxed">
                <strong className="text-slate-900">
                  Kapalı iPad / iPhone uygulamasını canlı video gibi yansıtmak isterseniz:
                </strong>{' '}
                Akıllı tahtaya ücretsiz bir AirPlay alıcısı kurabilirsiniz (Pardus:{' '}
                <strong className="text-slate-900">UxPlay</strong> · Windows:{' '}
                <strong className="text-slate-900">LetsView</strong> veya{' '}
                <strong className="text-slate-900">LonelyScreen</strong>). Ardından Denetim Merkezi
                → <strong className="text-slate-900">Ekran Yansıtma</strong> ile tek dokunuşta
                internetsiz bile tüm ekran tahtaya yansır.
              </div>

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="min-h-[42px] px-4 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition-colors"
                >
                  Kapat
                </button>
                {onRequestBoardShare && (
                  <button
                    type="button"
                    onClick={() => {
                      onRequestBoardShare();
                      onClose();
                    }}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  >
                    <MonitorUp className="w-4 h-4" />
                    <span>Tahtadan Z-Kitap İste</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {tab === 'web' && (
            <form onSubmit={handleWebSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Z-Kitap Web Adresi (URL)
                </label>
                <input
                  type="text"
                  value={webUrl}
                  onChange={(e) => setWebUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[44px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Kitap Adı (İsteğe bağlı)
                </label>
                <input
                  type="text"
                  value={webTitle}
                  onChange={(e) => setWebTitle(e.target.value)}
                  placeholder="Örn. 10. Sınıf Fizik Z-Kitap"
                  className="w-full min-h-[42px] rounded-xl border border-slate-300 bg-slate-50 px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:bg-white focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500">Hızlı adresler:</span>
                {QUICK_WEB_ZBOOKS.map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => {
                      setWebUrl(preset.url);
                      setWebTitle(preset.title);
                      setLocalError(null);
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-xs font-medium text-slate-700 transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {localError && <p className="text-xs text-rose-600">{localError}</p>}

              <p className="text-xs text-slate-500 leading-relaxed">
                Web Z-Kitap açıldığında üst çubuktan <strong>Z-Kitabı Kullan</strong> ve{' '}
                <strong>Üzerine Çiz</strong> arasında geçiş yapabilirsiniz.
              </p>

              <div className="flex justify-end">
                <button
                  type="submit"
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold transition-colors"
                >
                  Web Z-Kitabı Tahtada Aç
                </button>
              </div>
            </form>
          )}

          {tab === 'files' && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => archiveInputRef.current?.click()}
                  className="rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 p-4 text-left transition-colors disabled:opacity-60"
                >
                  <FolderArchive className="w-5 h-5 text-sky-700" />
                  <div className="mt-2.5 text-sm font-semibold text-slate-900">
                    Z-Kitap Paketi Yükle
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    ZIP, EPUB veya CBZ formatındaki görsel sayfalı dijital kitap paketini otomatik
                    sayfalara böler.
                  </p>
                </button>

                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => multiImageInputRef.current?.click()}
                  className="rounded-xl border border-slate-200 hover:border-sky-400 hover:bg-sky-50/40 p-4 text-left transition-colors disabled:opacity-60"
                >
                  <Images className="w-5 h-5 text-sky-700" />
                  <div className="mt-2.5 text-sm font-semibold text-slate-900">
                    Çoklu Sayfa / Ekran Görüntüsü
                  </div>
                  <p className="mt-1 text-xs text-slate-600 leading-relaxed">
                    Birden fazla sayfa görüntüsünü tek seferde kitap destesi yapın.
                  </p>
                </button>
              </div>

              <button
                type="button"
                disabled={uploading}
                onClick={async () => {
                  await onPasteFromClipboard();
                  onClose();
                }}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>{uploading ? 'Aktarılıyor...' : 'Panodaki Ekran Görüntüsünü Yapıştır'}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
