import { useEffect, useRef, useState } from 'react';
import type * as PdfJsTypes from 'pdfjs-dist';

type PdfJsModule = typeof PdfJsTypes;

let pdfJsPromise: Promise<PdfJsModule> | null = null;

function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfMod, workerMod]) => {
      const lib = pdfMod as unknown as PdfJsModule;
      lib.GlobalWorkerOptions.workerSrc = workerMod.default;
      return lib;
    });
  }
  return pdfJsPromise;
}

interface PdfPageViewerProps {
  fileUrl: string;
  pageNumber: number;
  onMetadata?: (info: { pageCount: number; aspectRatio: number }) => void;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
}

export function PdfPageViewer({
  fileUrl,
  pageNumber,
  onMetadata,
  onCanvasReady,
}: PdfPageViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfDocRef = useRef<PdfJsTypes.PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<PdfJsTypes.PDFDocumentLoadingTask | null>(null);
  const loadedUrlRef = useRef<string | null>(null);
  const onMetadataRef = useRef(onMetadata);
  const onCanvasReadyRef = useRef(onCanvasReady);
  onMetadataRef.current = onMetadata;
  onCanvasReadyRef.current = onCanvasReady;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let renderTask: PdfJsTypes.RenderTask | null = null;

    async function loadAndRender() {
      setLoading(true);
      setError(null);

      try {
        const pdfjsLib = await loadPdfJs();
        if (cancelled) return;

        if (loadedUrlRef.current !== fileUrl || !pdfDocRef.current) {
          if (loadingTaskRef.current) {
            await loadingTaskRef.current.destroy().catch(() => {});
            loadingTaskRef.current = null;
          }
          pdfDocRef.current = null;
          const loadingTask = pdfjsLib.getDocument({ url: fileUrl });
          loadingTaskRef.current = loadingTask;
          const doc = await loadingTask.promise;
          if (cancelled) {
            await loadingTask.destroy().catch(() => {});
            return;
          }
          pdfDocRef.current = doc;
          loadedUrlRef.current = fileUrl;
        }

        const doc = pdfDocRef.current;
        if (!doc) return;

        const safePage = Math.min(doc.numPages, Math.max(1, pageNumber));
        const page = await doc.getPage(safePage);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const aspectRatio = baseViewport.width / baseViewport.height;
        onMetadataRef.current?.({ pageCount: doc.numPages, aspectRatio });

        // Render at high crisp resolution (around 1800px wide) for sharp 4K smartboard display
        const targetWidth = 1800;
        const scale = Math.min(3, Math.max(1.5, targetWidth / baseViewport.width));
        const viewport = page.getViewport({ scale });

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        renderTask = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        await renderTask.promise;

        if (!cancelled) {
          setLoading(false);
          onCanvasReadyRef.current?.(canvas);
        }
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'RenderingCancelledException')) {
          setError('PDF sayfası yüklenirken bir sorun oluştu.');
          setLoading(false);
        }
      }
    }

    void loadAndRender();

    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [fileUrl, pageNumber]);

  useEffect(() => {
    return () => {
      if (loadingTaskRef.current) {
        void loadingTaskRef.current.destroy().catch(() => {});
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;
    };
  }, []);

  return (
    <div className="relative w-full h-full bg-white flex items-center justify-center overflow-hidden">
      <canvas
        ref={canvasRef}
        className="w-full h-full object-contain select-none pointer-events-none"
      />
      {loading && (
        <div className="absolute inset-0 bg-white/80 flex items-center justify-center">
          <div className="text-sm font-medium text-slate-600">
            Kitap sayfası hazırlanıyor...
          </div>
        </div>
      )}
      {error && (
        <div className="absolute inset-0 bg-white flex items-center justify-center p-6 text-center">
          <p className="text-sm font-medium text-rose-600">{error}</p>
        </div>
      )}
    </div>
  );
}
