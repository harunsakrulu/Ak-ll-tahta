import React, { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { Camera, X } from 'lucide-react';
import { useEscape } from '../hooks/useEscape';

/** Shows an offline pairing code as a QR code the other device can scan. */
export function SignalQrCode({ value, label }: { value: string; label: string }) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    QRCode.toDataURL(value, {
      errorCorrectionLevel: 'L',
      width: 320,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) {
          setDataUrl(null);
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [value]);

  if (failed) {
    return (
      <p className="text-[11px] text-amber-700">
        Kod QR için çok uzun. Aşağıdaki kodu kopyalayıp diğer cihaza yapıştırın.
      </p>
    );
  }
  if (!dataUrl) return null;
  return (
    <div className="flex flex-col items-center gap-1.5">
      <img
        src={dataUrl}
        alt={label}
        className="w-56 h-56 sm:w-64 sm:h-64 rounded-lg border border-slate-200 bg-white [image-rendering:pixelated]"
      />
      <span className="text-[11px] text-slate-500">{label}</span>
    </div>
  );
}

type ScanState = 'starting' | 'scanning' | 'error';

function cameraErrorMessage(error: unknown): string {
  if (!window.isSecureContext) {
    return 'Kamera yalnızca uygulama HTTPS ile ya da yüklü uygulama olarak açıldığında kullanılabilir. Kodu kopyalayıp yapıştırabilirsiniz.';
  }
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'Kamera izni verilmedi. Tarayıcı ayarlarından kamera iznini açın ya da kodu yapıştırın.';
  }
  if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    return 'Bu cihazda kamera bulunamadı. Kodu kopyalayıp yapıştırabilirsiniz.';
  }
  if (name === 'NotReadableError') {
    return 'Kamera başka bir uygulama tarafından kullanılıyor. O uygulamayı kapatıp tekrar deneyin.';
  }
  return 'Kamera açılamadı. Kodu kopyalayıp yapıştırabilirsiniz.';
}

/** Full-screen camera view that reads a QR code with jsQR and returns its text. */
export function SignalQrScanner({
  title,
  onResult,
  onClose,
}: {
  title: string;
  onResult: (text: string) => void;
  onClose: () => void;
}) {
  useEscape(onClose);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<ScanState>('starting');
  const [error, setError] = useState<string | null>(null);
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const finish = useCallback((text: string) => {
    onResultRef.current(text);
  }, []);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;

    const stop = () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
    };

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('error');
        setError(cameraErrorMessage(null));
        return;
      }
      try {
        const [{ default: jsQR }, media] = await Promise.all([
          import('jsqr'),
          navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false,
          }),
        ]);
        stream = media;
        if (stopped) {
          stop();
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = media;
        video.setAttribute('playsinline', 'true');
        await video.play().catch(() => undefined);
        setState('scanning');

        const tick = () => {
          if (stopped) return;
          const canvas = canvasRef.current;
          if (canvas && video.readyState >= video.HAVE_CURRENT_DATA && video.videoWidth > 0) {
            // Scan a downscaled frame: faster on tablets and still sharp enough for a screen QR.
            const scale = Math.min(1, 960 / Math.max(video.videoWidth, video.videoHeight));
            const width = Math.round(video.videoWidth * scale);
            const height = Math.round(video.videoHeight * scale);
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, width, height);
              const image = ctx.getImageData(0, 0, width, height);
              const code = jsQR(image.data, width, height, { inversionAttempts: 'attemptBoth' });
              if (code?.data) {
                stop();
                finish(code.data);
                return;
              }
            }
          }
          timer = window.setTimeout(tick, 180);
        };
        tick();
      } catch (err) {
        if (stopped) return;
        setState('error');
        setError(cameraErrorMessage(err));
      }
    };

    void start();
    return stop;
  }, [finish]);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-slate-950/95 p-4" role="dialog" aria-modal="true">
      <div className="flex items-center justify-between gap-3 text-white">
        <div className="flex items-center gap-2 text-sm font-semibold">
          <Camera className="w-4 h-4" />
          <span>{title}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Kapat"
          className="min-h-[40px] min-w-[40px] rounded-lg flex items-center justify-center hover:bg-white/10"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="relative flex-1 mt-4 flex items-center justify-center">
        <video
          ref={videoRef}
          muted
          playsInline
          className="max-h-full max-w-full rounded-xl bg-black object-contain"
        />
        {state === 'scanning' && (
          <div className="pointer-events-none absolute w-[min(70vw,70vh)] h-[min(70vw,70vh)] rounded-2xl border-4 border-sky-400/80" />
        )}
        <canvas ref={canvasRef} className="hidden" />
      </div>

      <p className="mt-4 text-center text-sm text-slate-200">
        {state === 'starting' && 'Kamera açılıyor...'}
        {state === 'scanning' && 'Diğer cihazdaki QR kodu çerçevenin içine getirin.'}
        {state === 'error' && <span className="text-amber-300">{error}</span>}
      </p>
    </div>
  );
}
