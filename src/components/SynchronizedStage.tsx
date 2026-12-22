import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link2, RotateCcw, Unlink2, ZoomIn, ZoomOut } from 'lucide-react';
import type {
  BoardBackground,
  DrawTool,
  LaserPointer,
  RoomDocument,
  Stroke,
  StrokePoint,
  StrokeTool,
  ViewportState,
} from '../types/sync';
import { PdfPageViewer } from './PdfPageViewer';
import { SampleTextbookPage } from './SampleTextbookPage';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

function clampPan(pan: number, zoom: number): number {
  const limit = Math.max(0, (zoom - 1) / (2 * zoom));
  return Math.max(-limit, Math.min(limit, pan));
}

interface SynchronizedStageProps {
  role: 'tablet' | 'board';
  clientId: string;
  document: RoomDocument;
  currentPage: number;
  background: BoardBackground;
  strokes: Stroke[];
  viewport: ViewportState;
  laser: LaserPointer | null;
  interactive: boolean;
  tool: DrawTool;
  color: string;
  strokeWidth: number;
  pencilOnly: boolean;
  mediaStream: MediaStream | null;
  mediaMode: 'screen' | 'camera' | null;
  mediaLabel?: string;
  webInteractMode?: boolean;
  onStartStroke: (stroke: Stroke) => void;
  onAppendPoints: (strokeId: string, page: number, points: StrokePoint[]) => void;
  onEndStroke: (strokeId: string, page: number) => void;
  onDeleteStroke: (strokeId: string, page: number) => void;
  onEmitLaser: (x: number, y: number, page: number, color: string) => void;
  onClearLaser: () => void;
  onViewportChange: (viewport: ViewportState) => void;
  onPdfMetadata?: (info: { pageCount: number; aspectRatio: number }) => void;
  onPageAspectChange?: (aspectRatio: number) => void;
  stageExportRef?: React.MutableRefObject<(() => Promise<Blob | null>) | null>;
  videoElementRef?: React.MutableRefObject<HTMLVideoElement | null>;
}

function makeStrokeId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function distanceToSegment(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function hitTestStroke(stroke: Stroke, nx: number, ny: number, threshold: number): boolean {
  const pts = stroke.points;
  if (pts.length === 0) return false;
  if (pts.length === 1) {
    return Math.hypot(nx - pts[0].x, ny - pts[0].y) <= threshold;
  }

  if (stroke.tool === 'rect') {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const minX = Math.min(a.x, b.x);
    const maxX = Math.max(a.x, b.x);
    const minY = Math.min(a.y, b.y);
    const maxY = Math.max(a.y, b.y);
    const edges: [number, number, number, number][] = [
      [minX, minY, maxX, minY],
      [maxX, minY, maxX, maxY],
      [maxX, maxY, minX, maxY],
      [minX, maxY, minX, minY],
    ];
    return edges.some(([x1, y1, x2, y2]) => distanceToSegment(nx, ny, x1, y1, x2, y2) <= threshold);
  }

  if (stroke.tool === 'ellipse') {
    const a = pts[0];
    const b = pts[pts.length - 1];
    const cx = (a.x + b.x) / 2;
    const cy = (a.y + b.y) / 2;
    const rx = Math.max(0.005, Math.abs(b.x - a.x) / 2);
    const ry = Math.max(0.005, Math.abs(b.y - a.y) / 2);
    const norm = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
    return Math.abs(norm - 1) * Math.min(rx, ry) <= threshold * 1.4;
  }

  for (let i = 1; i < pts.length; i++) {
    const d = distanceToSegment(nx, ny, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y);
    if (d <= threshold + stroke.width * 0.6) return true;
  }
  return false;
}

function drawSingleStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
  isDarkBackground: boolean
) {
  const pts = stroke.points;
  if (pts.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.globalAlpha = stroke.opacity;

  const basePx = Math.max(1.5, stroke.width * width);

  if (stroke.tool === 'highlighter') {
    ctx.globalCompositeOperation = isDarkBackground ? 'screen' : 'multiply';
    ctx.lineCap = 'butt';
    ctx.lineWidth = basePx * 3.4;
    ctx.beginPath();
    ctx.moveTo(pts[0].x * width, pts[0].y * height);
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const midX = ((prev.x + curr.x) / 2) * width;
      const midY = ((prev.y + curr.y) / 2) * height;
      ctx.quadraticCurveTo(prev.x * width, prev.y * height, midX, midY);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * width, last.y * height);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (stroke.tool === 'pen') {
    if (pts.length === 1) {
      ctx.beginPath();
      ctx.arc(pts[0].x * width, pts[0].y * height, basePx * 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    // Smooth pressure-aware segments for Apple Pencil feel
    const hasPressure = pts.some((p) => typeof p.p === 'number' && p.p !== 0.5 && p.p > 0);
    if (!hasPressure) {
      ctx.lineWidth = basePx;
      ctx.beginPath();
      ctx.moveTo(pts[0].x * width, pts[0].y * height);
      for (let i = 1; i < pts.length - 1; i++) {
        const curr = pts[i];
        const next = pts[i + 1];
        const midX = ((curr.x + next.x) / 2) * width;
        const midY = ((curr.y + next.y) / 2) * height;
        ctx.quadraticCurveTo(curr.x * width, curr.y * height, midX, midY);
      }
      const last = pts[pts.length - 1];
      ctx.lineTo(last.x * width, last.y * height);
      ctx.stroke();
    } else {
      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const curr = pts[i];
        const pFactor = 0.55 + (curr.p ?? 0.5) * 0.95;
        ctx.lineWidth = Math.max(1.2, basePx * pFactor);
        ctx.beginPath();
        ctx.moveTo(prev.x * width, prev.y * height);
        ctx.lineTo(curr.x * width, curr.y * height);
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }

  // Geometric shapes
  const start = pts[0];
  const end = pts[pts.length - 1];
  const sx = start.x * width;
  const sy = start.y * height;
  const ex = end.x * width;
  const ey = end.y * height;

  ctx.lineWidth = basePx;

  if (stroke.tool === 'line') {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();
  } else if (stroke.tool === 'arrow') {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(ex, ey);
    ctx.stroke();

    const angle = Math.atan2(ey - sy, ex - sx);
    const headLen = Math.max(12, basePx * 4.2);
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(
      ex - headLen * Math.cos(angle - Math.PI / 6),
      ey - headLen * Math.sin(angle - Math.PI / 6)
    );
    ctx.moveTo(ex, ey);
    ctx.lineTo(
      ex - headLen * Math.cos(angle + Math.PI / 6),
      ey - headLen * Math.sin(angle + Math.PI / 6)
    );
    ctx.stroke();
  } else if (stroke.tool === 'rect') {
    ctx.strokeRect(
      Math.min(sx, ex),
      Math.min(sy, ey),
      Math.abs(ex - sx),
      Math.abs(ey - sy)
    );
  } else if (stroke.tool === 'ellipse') {
    const cx = (sx + ex) / 2;
    const cy = (sy + ey) / 2;
    const rx = Math.abs(ex - sx) / 2;
    const ry = Math.abs(ey - sy) / 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
  }

  ctx.restore();
}

export function SynchronizedStage({
  role,
  clientId,
  document,
  currentPage,
  background,
  strokes,
  viewport,
  laser,
  interactive,
  tool,
  color,
  strokeWidth,
  pencilOnly,
  mediaStream,
  mediaMode,
  mediaLabel,
  webInteractMode = false,
  onStartStroke,
  onAppendPoints,
  onEndStroke,
  onDeleteStroke,
  onEmitLaser,
  onClearLaser,
  onViewportChange,
  onPdfMetadata,
  onPageAspectChange,
  stageExportRef,
  videoElementRef,
}: SynchronizedStageProps) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  const [stageDims, setStageDims] = useState({ width: 800, height: 500 });
  const [laserTrail, setLaserTrail] = useState<Array<{ x: number; y: number; t: number }>>([]);
  const [videoAspect, setVideoAspect] = useState<number | null>(null);

  // Active pointer drawing & multi-touch pinch/pan refs
  const activeStrokeIdRef = useRef<string | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const pendingPointsRef = useRef<StrokePoint[]>([]);
  const flushRafRef = useRef<number | null>(null);
  const erasingRef = useRef(false);
  const panningRef = useRef<{ startX: number; startY: number; origPanX: number; origPanY: number } | null>(null);
  const lastLaserEmitRef = useRef(0);
  const activeTouchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    id1: number;
    id2: number;
    startDist: number;
    origZoom: number;
    anchorCx: number;
    anchorCy: number;
  } | null>(null);
  const suppressUntilAllTouchUpRef = useRef(false);
  const lastStrokeMetaRef = useRef<{ strokeId: string; page: number; startedAt: number; pointCount: number } | null>(
    null
  );
  const [isGesturing, setIsGesturing] = useState(false);

  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  // Determine exact canonical aspect ratio so iPad & Smartboard coordinates match 1:1
  const effectiveAspectRatio = useMemo(() => {
    if (mediaStream && videoAspect) return videoAspect;
    if (document.pageAspectRatios?.[currentPage]) {
      return document.pageAspectRatios[currentPage];
    }
    if (document.kind === 'sample-book' || document.kind === 'web-zbook') return 16 / 10;
    return document.aspectRatio || 16 / 10;
  }, [mediaStream, videoAspect, document, currentPage]);

  const activeImageUrl = useMemo(() => {
    if (document.kind === 'gallery' && Array.isArray(document.pageUrls)) {
      return document.pageUrls[currentPage - 1] || document.pageUrls[0] || null;
    }
    if (document.kind === 'image' && document.fileUrl) {
      return document.fileUrl;
    }
    return null;
  }, [document, currentPage]);

  // Attach live WebRTC video stream
  useEffect(() => {
    const videoEl = localVideoRef.current;
    if (videoElementRef) {
      videoElementRef.current = videoEl;
    }
    if (!videoEl) return;
    if (mediaStream) {
      videoEl.srcObject = mediaStream;
      void videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
      setVideoAspect(null);
    }
  }, [mediaStream, videoElementRef]);

  // Measure outer container and fit canonical aspect ratio stage seamlessly
  useEffect(() => {
    const outer = outerRef.current;
    if (!outer) return;

    const updateSize = () => {
      const rect = outer.getBoundingClientRect();
      const pad = role === 'board' ? 12 : 16;
      const availW = Math.max(120, rect.width - pad * 2);
      const availH = Math.max(120, rect.height - pad * 2);

      let w = availW;
      let h = w / effectiveAspectRatio;
      if (h > availH) {
        h = availH;
        w = h * effectiveAspectRatio;
      }
      setStageDims({ width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(outer);
    return () => observer.disconnect();
  }, [effectiveAspectRatio, role]);

  const isDarkBg =
    document.kind === 'whiteboard' && !mediaStream && background === 'chalkboard';

  // Redraw vector strokes whenever strokes or canvas dimensions change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const targetW = Math.max(1, Math.floor(stageDims.width * dpr));
    const targetH = Math.max(1, Math.floor(stageDims.height * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(targetW / stageDims.width, 0, 0, targetH / stageDims.height, 0, 0);
    ctx.clearRect(0, 0, stageDims.width, stageDims.height);

    for (const stroke of strokes) {
      drawSingleStroke(ctx, stroke, stageDims.width, stageDims.height, isDarkBg);
    }
  }, [strokes, stageDims, isDarkBg]);

  // Maintain short fading laser trail
  useEffect(() => {
    if (!laser || laser.page !== currentPage) {
      setLaserTrail([]);
      return;
    }
    const now = Date.now();
    setLaserTrail((prev) => [
      ...prev.filter((pt) => now - pt.t < 420).slice(-14),
      { x: laser.x, y: laser.y, t: now },
    ]);
  }, [laser, currentPage]);

  // Export merged annotated page as PNG blob
  useEffect(() => {
    if (!stageExportRef) return;
    stageExportRef.current = async () => {
      const exportW = 1920;
      const exportH = Math.round(exportW / effectiveAspectRatio);
      const offscreen = window.document.createElement('canvas');
      offscreen.width = exportW;
      offscreen.height = exportH;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return null;

      // Fill background
      ctx.fillStyle = isDarkBg ? '#132A1E' : '#FFFFFF';
      ctx.fillRect(0, 0, exportW, exportH);

      if (mediaStream && localVideoRef.current && localVideoRef.current.readyState >= 2) {
        ctx.drawImage(localVideoRef.current, 0, 0, exportW, exportH);
      } else if (document.kind === 'pdf' && pdfCanvasRef.current) {
        ctx.drawImage(pdfCanvasRef.current, 0, 0, exportW, exportH);
      } else if (activeImageUrl && imageRef.current) {
        ctx.drawImage(imageRef.current, 0, 0, exportW, exportH);
      }

      // Overlay strokes at crisp resolution
      for (const stroke of strokes) {
        drawSingleStroke(ctx, stroke, exportW, exportH, isDarkBg);
      }

      return new Promise<Blob | null>((resolve) => {
        offscreen.toBlob((blob) => resolve(blob), 'image/png');
      });
    };
  }, [stageExportRef, effectiveAspectRatio, isDarkBg, mediaStream, document.kind, activeImageUrl, strokes]);

  const flushPendingPoints = useCallback(() => {
    flushRafRef.current = null;
    const strokeId = activeStrokeIdRef.current;
    if (!strokeId || pendingPointsRef.current.length === 0) return;
    const batch = pendingPointsRef.current;
    pendingPointsRef.current = [];
    onAppendPoints(strokeId, currentPage, batch);
  }, [currentPage, onAppendPoints]);

  const getNormalizedPoint = useCallback((e: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    const pressure =
      e.pointerType === 'pen' && e.pressure > 0 ? Number(e.pressure.toFixed(3)) : 0.5;
    return { x, y, p: pressure };
  }, []);

  // Native non-passive wheel (trackpad pinch + mouse wheel zoom + pan) & Safari iOS gesture guard
  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl || !interactive) return;

    const handleWheel = (e: WheelEvent) => {
      if (document.kind === 'web-zbook' && webInteractMode) return;
      e.preventDefault();

      const vp = viewportRef.current;
      const rect = stageEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      // Trackpad 2-finger pan when already zoomed in and horizontal/smooth scroll without Ctrl/Meta
      if (!e.ctrlKey && !e.metaKey && vp.zoom > 1 && e.deltaMode === 0 && Math.abs(e.deltaX) > 0) {
        const dx = -e.deltaX / rect.width;
        const dy = -e.deltaY / rect.height;
        onViewportChangeRef.current({
          ...vp,
          panX: clampPan(vp.panX + dx / vp.zoom, vp.zoom),
          panY: clampPan(vp.panY + dy / vp.zoom, vp.zoom),
        });
        return;
      }

      // Focal-point zoom anchored under the cursor (works for trackpad pinch & mouse wheel)
      const sensitivity = e.ctrlKey || e.metaKey ? 0.01 : 0.0028;
      const rawFactor = Math.exp(-e.deltaY * sensitivity);
      const factor = Math.max(0.75, Math.min(1.35, rawFactor));
      const nextZoom = Number(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom * factor)).toFixed(3));
      if (Math.abs(nextZoom - vp.zoom) < 0.001) return;

      const u = (e.clientX - rect.left) / rect.width - 0.5;
      const v = (e.clientY - rect.top) / rect.height - 0.5;
      const anchorCx = u / vp.zoom - vp.panX;
      const anchorCy = v / vp.zoom - vp.panY;

      const nextPanX = nextZoom === 1 ? 0 : clampPan(u / nextZoom - anchorCx, nextZoom);
      const nextPanY = nextZoom === 1 ? 0 : clampPan(v / nextZoom - anchorCy, nextZoom);

      onViewportChangeRef.current({
        ...vp,
        zoom: nextZoom,
        panX: nextPanX,
        panY: nextPanY,
      });
    };

    const preventSafariGesture = (e: Event) => {
      e.preventDefault();
    };

    stageEl.addEventListener('wheel', handleWheel, { passive: false });
    stageEl.addEventListener('gesturestart', preventSafariGesture, { passive: false });
    stageEl.addEventListener('gesturechange', preventSafariGesture, { passive: false });

    return () => {
      stageEl.removeEventListener('wheel', handleWheel);
      stageEl.removeEventListener('gesturestart', preventSafariGesture);
      stageEl.removeEventListener('gesturechange', preventSafariGesture);
    };
  }, [interactive, document.kind, webInteractMode]);

  const beginPinchGesture = useCallback(() => {
    const entries = Array.from(activeTouchPointersRef.current.entries());
    if (entries.length < 2 || !stageRef.current) return;
    const [[id1, p1], [id2, p2]] = entries;
    const rect = stageRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    // Cancel any accidental tiny stroke started milliseconds before the 2nd finger touched down
    if (flushRafRef.current !== null) {
      window.cancelAnimationFrame(flushRafRef.current);
      flushRafRef.current = null;
    }
    pendingPointsRef.current = [];
    if (activeStrokeIdRef.current) {
      const meta = lastStrokeMetaRef.current;
      const isAccidentalTap =
        meta &&
        meta.strokeId === activeStrokeIdRef.current &&
        Date.now() - meta.startedAt < 260 &&
        meta.pointCount <= 6;
      if (isAccidentalTap) {
        onDeleteStroke(meta.strokeId, meta.page);
      } else {
        onEndStroke(activeStrokeIdRef.current, currentPage);
      }
      activeStrokeIdRef.current = null;
    }
    lastStrokeMetaRef.current = null;
    activePointerIdRef.current = null;
    erasingRef.current = false;
    panningRef.current = null;

    const midX = (p1.x + p2.x) / 2;
    const midY = (p1.y + p2.y) / 2;
    const u = (midX - rect.left) / rect.width - 0.5;
    const v = (midY - rect.top) / rect.height - 0.5;
    const vp = viewportRef.current;

    pinchRef.current = {
      id1,
      id2,
      startDist: Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
      origZoom: vp.zoom,
      anchorCx: u / vp.zoom - vp.panX,
      anchorCy: v / vp.zoom - vp.panY,
    };
    suppressUntilAllTouchUpRef.current = true;
    setIsGesturing(true);
  }, [currentPage, onDeleteStroke, onEndStroke]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;

    // Track touch pointers for 2-finger pinch-to-zoom & 2-finger pan (works even when pencilOnly is ON!)
    if (e.pointerType === 'touch') {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      activeTouchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (activeTouchPointersRef.current.size >= 2) {
        beginPinchGesture();
        return;
      }

      if (suppressUntilAllTouchUpRef.current) {
        return;
      }
    }

    // Apple Pencil palm rejection: when enabled, ignore single-finger touches for drawing tools
    if (pencilOnly && e.pointerType === 'touch' && tool !== 'pan') {
      return;
    }

    e.preventDefault();
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    activePointerIdRef.current = e.pointerId;

    const pt = getNormalizedPoint(e);

    if (tool === 'pan') {
      panningRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        origPanX: viewport.panX,
        origPanY: viewport.panY,
      };
      setIsGesturing(true);
      return;
    }

    if (tool === 'laser') {
      onEmitLaser(pt.x, pt.y, currentPage, color);
      return;
    }

    if (tool === 'eraser') {
      erasingRef.current = true;
      for (let i = strokes.length - 1; i >= 0; i--) {
        if (hitTestStroke(strokes[i], pt.x, pt.y, 0.018)) {
          onDeleteStroke(strokes[i].id, currentPage);
          break;
        }
      }
      return;
    }

    const strokeTool: StrokeTool = tool;
    const strokeId = makeStrokeId();
    activeStrokeIdRef.current = strokeId;
    pendingPointsRef.current = [];
    lastStrokeMetaRef.current = {
      strokeId,
      page: currentPage,
      startedAt: Date.now(),
      pointCount: 1,
    };

    const newStroke: Stroke = {
      id: strokeId,
      page: currentPage,
      tool: strokeTool,
      color,
      width: strokeWidth,
      opacity: strokeTool === 'highlighter' ? 0.36 : 1,
      points: [pt],
      authorId: clientId,
    };

    onStartStroke(newStroke);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!interactive) return;

    if (e.pointerType === 'touch' && activeTouchPointersRef.current.has(e.pointerId)) {
      activeTouchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pinchRef.current && stageRef.current) {
        e.preventDefault();
        const p1 = activeTouchPointersRef.current.get(pinchRef.current.id1);
        const p2 = activeTouchPointersRef.current.get(pinchRef.current.id2);
        if (!p1 || !p2) return;

        const rect = stageRef.current.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;

        const currDist = Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const nextZoom = Number(
          Math.max(
            MIN_ZOOM,
            Math.min(MAX_ZOOM, pinchRef.current.origZoom * (currDist / pinchRef.current.startDist))
          ).toFixed(3)
        );
        const midX = (p1.x + p2.x) / 2;
        const midY = (p1.y + p2.y) / 2;
        const u = (midX - rect.left) / rect.width - 0.5;
        const v = (midY - rect.top) / rect.height - 0.5;

        const nextPanX =
          nextZoom === 1 ? 0 : clampPan(u / nextZoom - pinchRef.current.anchorCx, nextZoom);
        const nextPanY =
          nextZoom === 1 ? 0 : clampPan(v / nextZoom - pinchRef.current.anchorCy, nextZoom);

        onViewportChange({
          ...viewportRef.current,
          zoom: nextZoom,
          panX: nextPanX,
          panY: nextPanY,
        });
        return;
      }

      if (suppressUntilAllTouchUpRef.current) return;
    }

    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();

    if (panningRef.current) {
      const dx = (e.clientX - panningRef.current.startX) / Math.max(1, stageDims.width);
      const dy = (e.clientY - panningRef.current.startY) / Math.max(1, stageDims.height);
      const nextPanX = clampPan(panningRef.current.origPanX + dx / viewport.zoom, viewport.zoom);
      const nextPanY = clampPan(panningRef.current.origPanY + dy / viewport.zoom, viewport.zoom);
      onViewportChange({ ...viewport, panX: nextPanX, panY: nextPanY });
      return;
    }

    const pt = getNormalizedPoint(e);

    if (tool === 'laser') {
      const now = performance.now();
      if (now - lastLaserEmitRef.current > 24) {
        lastLaserEmitRef.current = now;
        onEmitLaser(pt.x, pt.y, currentPage, color);
      }
      return;
    }

    if (erasingRef.current) {
      for (let i = strokes.length - 1; i >= 0; i--) {
        if (hitTestStroke(strokes[i], pt.x, pt.y, 0.018)) {
          onDeleteStroke(strokes[i].id, currentPage);
        }
      }
      return;
    }

    if (!activeStrokeIdRef.current) return;

    // Collect high-frequency coalesced Apple Pencil points if available
    const nativeEvt = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof nativeEvt.getCoalescedEvents === 'function' ? nativeEvt.getCoalescedEvents() : null;

    if (coalesced && coalesced.length > 0 && (tool === 'pen' || tool === 'highlighter')) {
      const rect = e.currentTarget.getBoundingClientRect();
      let added = 0;
      for (const ce of coalesced) {
        if (!Number.isFinite(ce.clientX) || !Number.isFinite(ce.clientY)) continue;
        if (ce.clientX === 0 && ce.clientY === 0 && (e.clientX !== 0 || e.clientY !== 0)) continue;
        pendingPointsRef.current.push({
          x: Math.max(0, Math.min(1, (ce.clientX - rect.left) / rect.width)),
          y: Math.max(0, Math.min(1, (ce.clientY - rect.top) / rect.height)),
          p: ce.pointerType === 'pen' && ce.pressure > 0 ? Number(ce.pressure.toFixed(3)) : 0.5,
        });
        added += 1;
      }
      if (added === 0) {
        pendingPointsRef.current.push(pt);
        added = 1;
      }
      if (lastStrokeMetaRef.current) {
        lastStrokeMetaRef.current.pointCount += added;
      }
    } else {
      pendingPointsRef.current.push(pt);
      if (lastStrokeMetaRef.current) {
        lastStrokeMetaRef.current.pointCount += 1;
      }
    }

    if (flushRafRef.current === null) {
      flushRafRef.current = window.requestAnimationFrame(flushPendingPoints);
    }
  };

  const finishPointerInteraction = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }

    if (e.pointerType === 'touch') {
      activeTouchPointersRef.current.delete(e.pointerId);
      if (pinchRef.current && activeTouchPointersRef.current.size < 2) {
        pinchRef.current = null;
        setIsGesturing(false);
      }
      if (activeTouchPointersRef.current.size === 0) {
        suppressUntilAllTouchUpRef.current = false;
      }
    }

    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;

    if (panningRef.current) {
      panningRef.current = null;
      setIsGesturing(false);
      return;
    }

    if (tool === 'laser') {
      onClearLaser();
      return;
    }

    if (erasingRef.current) {
      erasingRef.current = false;
      return;
    }

    if (flushRafRef.current !== null) {
      window.cancelAnimationFrame(flushRafRef.current);
      flushRafRef.current = null;
    }
    flushPendingPoints();

    if (activeStrokeIdRef.current) {
      onEndStroke(activeStrokeIdRef.current, currentPage);
      activeStrokeIdRef.current = null;
    }
    lastStrokeMetaRef.current = null;
  };

  const stepZoom = useCallback(
    (delta: number) => {
      const vp = viewportRef.current;
      const nextZoom = Number(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, vp.zoom + delta)).toFixed(2));
      onViewportChange({
        ...vp,
        zoom: nextZoom,
        panX: nextZoom === 1 ? 0 : clampPan(vp.panX, nextZoom),
        panY: nextZoom === 1 ? 0 : clampPan(vp.panY, nextZoom),
      });
    },
    [onViewportChange]
  );

  const resetZoom = useCallback(() => {
    onViewportChange({ ...viewportRef.current, zoom: 1, panX: 0, panY: 0 });
  }, [onViewportChange]);

  const toggleZoomLock = useCallback(() => {
    const vp = viewportRef.current;
    onViewportChange({ ...vp, locked: !vp.locked });
  }, [onViewportChange]);

  // Compute proportional CSS pattern for whiteboard mode so grid/lines/dots match 1:1 on every screen size
  const whiteboardStyle = useMemo<React.CSSProperties>(() => {
    if (document.kind !== 'whiteboard' || mediaStream) return {};
    switch (background) {
      case 'grid':
        return {
          backgroundColor: '#FFFFFF',
          backgroundImage:
            'linear-gradient(to right, rgba(148,163,184,0.24) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.24) 1px, transparent 1px)',
          backgroundSize: '3.125% 5%',
        };
      case 'lined':
        return {
          backgroundColor: '#FFFFFF',
          backgroundImage: 'linear-gradient(to bottom, rgba(148,163,184,0.3) 1px, transparent 1px)',
          backgroundSize: '100% 5%',
        };
      case 'dotted':
        return {
          backgroundColor: '#FFFFFF',
          backgroundImage: 'radial-gradient(rgba(100,116,139,0.36) 1.25px, transparent 1.25px)',
          backgroundSize: '3.125% 5%',
        };
      case 'chalkboard':
        return {
          backgroundColor: '#132A1E',
          backgroundImage:
            'radial-gradient(circle at 50% 40%, rgba(255,255,255,0.03), transparent 70%)',
        };
      default:
        return { backgroundColor: '#FFFFFF' };
    }
  }, [background, document.kind, mediaStream]);

  // Apply synced zoom & pan transform
  const shouldApplyViewport = role === 'tablet' || viewport.locked;
  const transformStyle: React.CSSProperties = shouldApplyViewport
    ? {
        transform: `scale(${viewport.zoom}) translate(${viewport.panX * 100}%, ${viewport.panY * 100}%)`,
        transformOrigin: 'center center',
        transition: isGesturing ? 'none' : 'transform 120ms cubic-bezier(0.16, 1, 0.3, 1)',
      }
    : {};

  const cursorClass = !interactive
    ? 'cursor-default'
    : tool === 'pan'
      ? 'cursor-grab active:cursor-grabbing'
      : tool === 'eraser'
        ? 'cursor-cell'
        : 'cursor-crosshair';

  return (
    <div
      ref={outerRef}
      className="relative w-full h-full flex items-center justify-center overflow-hidden select-none"
    >
      <div
        ref={stageRef}
        style={{
          width: `${stageDims.width}px`,
          height: `${stageDims.height}px`,
        }}
        className={`relative overflow-hidden rounded-xl shadow-[0_8px_30px_rgba(15,23,42,0.08)] ring-1 ${
          isDarkBg ? 'ring-emerald-950/60' : 'ring-slate-200/90'
        } bg-white`}
      >
        <div className="relative w-full h-full" style={transformStyle}>
          {/* Layer 1: Underlying content (Live Video / PDF / Gallery / Image / Web Z-Kitap / Sample Book / Whiteboard) */}
          {mediaStream ? (
            <div className="absolute inset-0 bg-slate-950 flex items-center justify-center">
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0 && v.videoHeight > 0) {
                    setVideoAspect(v.videoWidth / v.videoHeight);
                  }
                }}
                onResize={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0 && v.videoHeight > 0) {
                    setVideoAspect(v.videoWidth / v.videoHeight);
                  }
                }}
                className="w-full h-full object-contain pointer-events-none"
              />
              {(mediaLabel || mediaMode) && (
                <div className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-slate-950/75 text-white text-xs font-medium pointer-events-none">
                  {mediaLabel ||
                    (mediaMode === 'camera' ? 'Canlı Belge Kamerası' : 'Canlı Ekran Paylaşımı')}
                </div>
              )}
            </div>
          ) : document.kind === 'pdf' && document.fileUrl ? (
            <div className="absolute inset-0">
              <PdfPageViewer
                fileUrl={document.fileUrl}
                pageNumber={currentPage}
                onMetadata={onPdfMetadata}
                onCanvasReady={(c) => {
                  pdfCanvasRef.current = c;
                }}
              />
            </div>
          ) : activeImageUrl ? (
            <div className="absolute inset-0 bg-white flex items-center justify-center">
              <img
                ref={imageRef}
                src={activeImageUrl}
                alt={document.name}
                referrerPolicy="no-referrer"
                onLoad={(e) => {
                  const img = e.currentTarget;
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    onPageAspectChange?.(img.naturalWidth / img.naturalHeight);
                  }
                }}
                className="w-full h-full object-contain pointer-events-none"
              />
            </div>
          ) : document.kind === 'web-zbook' && document.webUrl ? (
            <div className="absolute inset-0 bg-white overflow-hidden">
              <div
                style={{
                  width: '1280px',
                  height: '800px',
                  transform: `scale(${stageDims.width / 1280}, ${stageDims.height / 800})`,
                  transformOrigin: 'top left',
                }}
              >
                <iframe
                  src={document.webUrl}
                  title={document.name}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
                  referrerPolicy="no-referrer"
                  className="w-full h-full border-0"
                />
              </div>
            </div>
          ) : document.kind === 'sample-book' ? (
            <div className="absolute inset-0 overflow-hidden bg-white">
              <div
                style={{
                  width: '1280px',
                  height: '800px',
                  transform: `scale(${stageDims.width / 1280}, ${stageDims.height / 800})`,
                  transformOrigin: 'top left',
                }}
              >
                <SampleTextbookPage pageNumber={currentPage} />
              </div>
            </div>
          ) : (
            <div className="absolute inset-0" style={whiteboardStyle} />
          )}

          {/* Layer 2: Synchronized High-DPI Ink & Shape Canvas */}
          <canvas
            ref={canvasRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={finishPointerInteraction}
            onPointerCancel={finishPointerInteraction}
            className={`absolute inset-0 w-full h-full touch-canvas ${
              document.kind === 'web-zbook' && webInteractMode
                ? 'pointer-events-none'
                : cursorClass
            }`}
          />

          {/* Layer 3: Real-Time Laser Pointer & Fading Trail */}
          {laser && laser.page === currentPage && (
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full pointer-events-none"
            >
              {laserTrail.length > 1 &&
                laserTrail.map((pt, idx) => {
                  if (idx === 0) return null;
                  const prev = laserTrail[idx - 1];
                  const opacity = (idx / laserTrail.length) * 0.65;
                  return (
                    <line
                      key={pt.t + idx}
                      x1={prev.x * 100}
                      y1={prev.y * 100}
                      x2={pt.x * 100}
                      y2={pt.y * 100}
                      stroke={laser.color === '#0F172A' ? '#EF4444' : laser.color}
                      strokeWidth="0.6"
                      strokeLinecap="round"
                      strokeOpacity={opacity}
                    />
                  );
                })}
            </svg>
          )}
          {laser && laser.page === currentPage && (
            <div
              style={{
                left: `${laser.x * 100}%`,
                top: `${laser.y * 100}%`,
                backgroundColor: laser.color === '#0F172A' ? '#EF4444' : laser.color,
                boxShadow: `0 0 18px 6px ${laser.color === '#0F172A' ? 'rgba(239,68,68,0.65)' : 'rgba(2,132,199,0.65)'}`,
              }}
              className="absolute w-3.5 h-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full pointer-events-none ring-2 ring-white"
            />
          )}
        </div>
      </div>

      {/* Always-visible On-Stage Zoom, Fit & Board Sync Controls (works in Full, Split Preview & Offline) */}
      {role === 'tablet' && interactive && (
        <div
          className="absolute bottom-3 right-3 z-20 flex items-center gap-0.5 rounded-xl bg-white/95 backdrop-blur-sm border border-slate-200/90 shadow-lg p-1 text-slate-700"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={viewport.zoom <= MIN_ZOOM}
            onClick={() => stepZoom(-0.25)}
            title="Uzaklaştır (iki parmakla sıkıştırın veya fare tekerleği)"
            aria-label="Uzaklaştır"
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-slate-100 disabled:opacity-35 transition-colors"
          >
            <ZoomOut className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={resetZoom}
            title="Sayfayı ekrana sığdır (%100)"
            className="min-h-[36px] px-2 rounded-lg font-mono-tabular text-xs font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap transition-colors"
          >
            %{Math.round(viewport.zoom * 100)}
          </button>

          <button
            type="button"
            disabled={viewport.zoom >= MAX_ZOOM}
            onClick={() => stepZoom(0.25)}
            title="Yakınlaştır (iki parmakla açın veya fare tekerleği)"
            aria-label="Yakınlaştır"
            className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center hover:bg-slate-100 disabled:opacity-35 transition-colors"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          {viewport.zoom > 1.01 && (
            <button
              type="button"
              onClick={resetZoom}
              title="Yakınlaştırmayı sıfırla"
              aria-label="Yakınlaştırmayı sıfırla"
              className="min-h-[36px] min-w-[36px] rounded-lg flex items-center justify-center text-sky-700 hover:bg-sky-50 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          <div className="w-px h-5 bg-slate-200 mx-0.5" />

          <button
            type="button"
            onClick={toggleZoomLock}
            title={
              viewport.locked
                ? 'Tahta Takibi Açık: Yakınlaştırdığınızda akıllı tahta da aynı yere yaklaşır'
                : 'Tahta Takibi Kapalı: Sadece tablet ekranı yaklaşır, tahta tam sayfada kalır'
            }
            className={`min-h-[36px] px-2 rounded-lg text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors ${
              viewport.locked
                ? 'bg-sky-50 text-sky-700 hover:bg-sky-100'
                : 'text-slate-500 hover:bg-slate-100'
            }`}
          >
            {viewport.locked ? <Link2 className="w-3.5 h-3.5" /> : <Unlink2 className="w-3.5 h-3.5" />}
            <span className="hidden sm:inline">{viewport.locked ? 'Tahta Eşli' : 'Serbest'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
