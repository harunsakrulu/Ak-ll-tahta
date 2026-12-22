import { useEffect, useState, type ReactNode } from 'react';
import QRCode from 'qrcode';
import { isLocalOrigin } from '../lib/api';
import { Check, Copy, WifiOff, X } from 'lucide-react';
import { useEscape } from '../hooks/useEscape';
import { useLanInfo, usePublicOrigin } from '../hooks/usePublicOrigin';

interface PairingModalProps {
  roomCode: string;
  targetRole: 'tablet' | 'board';
  onClose: () => void;
  /** One-time token for the QR code: the device that scans it is let in without approval. */
  pairToken?: string;
  /** Shown under the addresses, e.g. the list of devices allowed into the room. */
  footer?: ReactNode;
}

export function formatRoomCode(code: string): string {
  const clean = code.replace(/\D/g, '').slice(0, 6);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)} ${clean.slice(3)}`;
}

/** Without a network address the QR would point the tablet at itself. */
export function NoNetworkWarning({ className = '' }: { className?: string }) {
  return (
    <div
      role="alert"
      className={`rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-sm text-amber-900 flex items-start gap-2.5 ${className}`}
    >
      <WifiOff className="w-4 h-4 mt-0.5 shrink-0" />
      <span>
        Bu tahta bir ağa bağlı değil, tablet QR ile bağlanamaz. Tahtayı Wi-Fi&apos;ye ya da telefonunuzun
        erişim noktasına bağlayın; adres kendiliğinden gelir.
      </span>
    </div>
  );
}

export function PairingModal({ roomCode, targetRole, onClose, pairToken, footer }: PairingModalProps) {
  const [qrUrl, setQrUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  useEscape(onClose);

  const publicOrigin = usePublicOrigin();
  const shareUrl = `${publicOrigin}/?room=${roomCode}&role=${targetRole}${
    pairToken ? `&pair=${encodeURIComponent(pairToken)}` : ''
  }`;
  const lanInfo = useLanInfo();
  const roomPath = `/?room=${roomCode}&role=${targetRole}`;
  // Other addresses of the board (e.g. Wi-Fi and cable) and the HTTPS address for the live camera.
  const otherUrls = (lanInfo?.lanUrls ?? []).filter((url) => url !== publicOrigin).map((url) => url + roomPath);
  const secureUrl = lanInfo?.httpsUrls[0] ? lanInfo.httpsUrls[0] + roomPath : null;

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(shareUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrUrl(url);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [shareUrl]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored gracefully
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-full overflow-y-auto rounded-2xl bg-white border border-slate-200 shadow-xl p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">
              {targetRole === 'tablet' ? 'Apple Tableti Kablosuz Bağla' : 'Akıllı Tahtayı Bağla'}
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              {targetRole === 'tablet'
                ? 'iPad kamerasıyla QR kodu okutun. Kodu elle girerseniz bağlanmak için onay gerekir.'
                : 'Akıllı tahta tarayıcısında bu bağlantıyı açın. Kodu elle girerseniz bu tablette onay gerekir.'}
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

        {isLocalOrigin(publicOrigin) && <NoNetworkWarning className="mt-4" />}

        <div className="mt-5 flex flex-col items-center rounded-xl bg-slate-50 border border-slate-200 p-5">
          {qrUrl ? (
            <img
              src={qrUrl}
              alt={`Oda ${roomCode} QR kodu`}
              className="w-48 h-48 rounded-lg bg-white p-2 border border-slate-200"
            />
          ) : (
            <div className="w-48 h-48 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-xs text-slate-400">
              QR hazırlanıyor...
            </div>
          )}

          <div className="mt-4 text-xs font-medium text-slate-500">Oda Bağlantı Kodu</div>
          <div className="mt-1 font-mono-tabular text-3xl font-semibold tracking-widest text-slate-900">
            {formatRoomCode(roomCode)}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <input
            type="text"
            readOnly
            value={shareUrl}
            aria-label="Bağlantı adresi"
            className="flex-1 min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-mono-tabular text-slate-700 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-700 text-white text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
          >
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
          </button>
        </div>

        {targetRole === 'tablet' && (otherUrls.length > 0 || secureUrl) && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600 space-y-2">
            {otherUrls.length > 0 && (
              <div>
                <div className="font-medium text-slate-700">QR açılmazsa tabletin Safari'sinde şunu deneyin:</div>
                {otherUrls.map((url) => (
                  <div key={url} className="mt-1 font-mono-tabular break-all text-slate-800">
                    {url}
                  </div>
                ))}
              </div>
            )}
            {secureUrl && (
              <div>
                <div className="font-medium text-slate-700">
                  Canlı belge kamerası için güvenli adres (uyarı çıkarsa &ldquo;Ayrıntıları Göster &gt; bu web sitesini ziyaret et&rdquo;):
                </div>
                <div className="mt-1 font-mono-tabular break-all text-slate-800">{secureUrl}</div>
              </div>
            )}
          </div>
        )}

        {footer}
      </div>
    </div>
  );
}
