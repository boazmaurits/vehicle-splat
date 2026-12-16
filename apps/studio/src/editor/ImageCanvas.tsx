import { useEffect, useRef } from 'react';
import type { Px, Rect } from '@vs/type-editor-core';
import { gestureMove, gestureUp, startGesture, type CanvasMode, type Gesture } from './gesture';

/**
 * A guide drawn over the image. All points are raw natural image pixels; vertical and horizontal
 * lines are given by their two (tilt-corrected) endpoints, so they follow the rail tilt.
 * - rect: two opposite corners; its four corners are draggable (vertex 0..3, see `rectCorners`).
 * - segments: independent line segments (points taken in pairs), never hit-tested; the overlay.
 */
export interface Guide {
  id: string;
  kind: 'point' | 'vline' | 'hline' | 'polyline' | 'rect' | 'segments';
  points: Px[];
  label?: string;
  color?: string;
  /** default true */
  draggable?: boolean;
  dashed?: boolean;
  /** Label position relative to its anchor, in screen px. */
  labelOffset?: [number, number];
  /** Stroke alpha, 0..1 (default 1). */
  opacity?: number;
}

/** The four corners of a rectangle guide: the two given corners, then the other two. */
export const rectCorners = (r: Rect): Px[] => [r[0], r[1], [r[0][0], r[1][1]], [r[1][0], r[0][1]]];

/** The rectangle with corner `k` (as numbered by `rectCorners`) moved to p. */
export function moveRectCorner(r: Rect, k: number, p: Px): Rect {
  const [a, b] = r;
  if (k === 0) return [p, b];
  if (k === 1) return [a, p];
  if (k === 2) return [[p[0], a[1]], [b[0], p[1]]];
  return [[a[0], p[1]], [p[0], b[1]]];
}

export interface ImageCanvasProps {
  image: HTMLImageElement | null;
  guides: Guide[];
  /**
   * 'place': a click (no movement past the slop) calls onPlace, also on top of a guide. A drag moves the guide under it, or pans.
   * 'draw': a drag on empty space draws a rectangle (onDraw); Shift+drag pans; a drag on a guide still moves it.
   */
  mode: CanvasMode;
  onPlace?: (p: Px) => void;
  /** Draw mode: the rectangle dragged out, natural px. */
  onDraw?: (r: Rect) => void;
  /** A guide (or, for a polyline, its vertex) dragged to p. */
  onMove?: (id: string, p: Px, vertex?: number) => void;
  /** Hint shown in the corner. */
  hint?: string;
}

/** Hit tolerance in screen px. */
export const HIT_PX = 8;
const COLORS: Record<Guide['kind'], string> = { point: '#ffd54a', vline: '#4fc3f7', hline: '#81c784', polyline: '#ff8a65', rect: '#ce93d8', segments: '#00e5ff' };
/** Rubber-band rectangles smaller than this (natural px, either side) are dropped. */
const MIN_RECT_PX = 2;

interface View { scale: number; ox: number; oy: number }
type Hit = { id: string; vertex?: number; dist: number; prio: number };

function segDist(p: Px, a: Px, b: Px): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function ImageCanvas({ image, guides, mode, onPlace, onDraw, onMove, hint }: ImageCanvasProps) {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const view = useRef<View>({ scale: 1, ox: 0, oy: 0 });
  const props = useRef({ image, guides, mode, onPlace, onDraw, onMove });
  props.current = { image, guides, mode, onPlace, onDraw, onMove };
  const drawRef = useRef<() => void>(() => {});
  const fitted = useRef<HTMLImageElement | null>(null);
  const fitRef = useRef<() => void>(() => {});

  useEffect(() => {
    const el = host.current!;
    const cv = canvas.current!;
    const ctx = cv.getContext('2d')!;
    const toScreen = (p: Px): Px => [p[0] * view.current.scale + view.current.ox, p[1] * view.current.scale + view.current.oy];
    const toNat = (s: Px): Px => [(s[0] - view.current.ox) / view.current.scale, (s[1] - view.current.oy) / view.current.scale];

    const fit = () => {
      const img = props.current.image;
      if (!img || !el.clientWidth || !el.clientHeight) return;
      const scale = Math.min(el.clientWidth / img.naturalWidth, el.clientHeight / img.naturalHeight) * 0.96;
      view.current = { scale, ox: (el.clientWidth - img.naturalWidth * scale) / 2, oy: (el.clientHeight - img.naturalHeight * scale) / 2 };
      fitted.current = img;
    };

    /** The rectangle being drawn (natural px). */
    let band: Rect | undefined;

    /** Label boxes placed in this frame; a new label moves up (then down) to avoid them. */
    let placed: [number, number, number, number][] = [];
    const label = (text: string, x: number, y: number, color: string) => {
      ctx.font = '12px system-ui, sans-serif';
      const w = ctx.measureText(text).width + 8;
      const bx = Math.min(Math.max(2, x), cv.clientWidth - w - 2);
      const free = (by: number) => placed.every(([px, py, pw, ph]) => bx + w <= px || px + pw <= bx || by + 18 <= py || py + ph <= by);
      const base = y - 18;
      let by = Math.min(Math.max(2, base), cv.clientHeight - 20);
      for (const dy of [0, -20, -40, -60, -80, 20, 40, 60, -100, -120]) {
        const cand = base + dy;
        if (cand < 2 || cand > cv.clientHeight - 20) continue;
        if (free(cand)) {
          by = cand;
          break;
        }
      }
      placed.push([bx, by, w, 18]);
      ctx.fillStyle = 'rgba(16,18,22,0.82)';
      ctx.fillRect(bx, by, w, 18);
      ctx.fillStyle = color;
      ctx.fillText(text, bx + 4, by + 13);
    };

    const draw = () => {
      const { image: img, guides: gs } = props.current;
      if (img && fitted.current !== img) fit();
      const dpr = window.devicePixelRatio || 1;
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      const v = view.current;
      cv.dataset.scale = String(v.scale);
      cv.dataset.ox = String(v.ox);
      cv.dataset.oy = String(v.oy);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#101216';
      ctx.fillRect(0, 0, cv.width, cv.height);
      if (img) {
        ctx.setTransform(dpr * v.scale, 0, 0, dpr * v.scale, dpr * v.ox, dpr * v.oy);
        ctx.imageSmoothingEnabled = v.scale < 2;
        ctx.drawImage(img, 0, 0);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      placed = [];
      for (const g of gs) {
        const color = g.color ?? COLORS[g.kind];
        ctx.globalAlpha = g.opacity ?? 1;
        if (g.kind === 'segments') {
          // Many segments: one path, no handles, no per-point allocation.
          const { scale, ox, oy } = view.current;
          ctx.strokeStyle = color;
          ctx.lineWidth = 1;
          ctx.setLineDash(g.dashed ? [6, 4] : []);
          ctx.beginPath();
          for (let k = 0; k + 1 < g.points.length; k += 2) {
            const a = g.points[k];
            const b = g.points[k + 1];
            ctx.moveTo(a[0] * scale + ox, a[1] * scale + oy);
            ctx.lineTo(b[0] * scale + ox, b[1] * scale + oy);
          }
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
          continue;
        }
        const pts = (g.kind === 'rect' && g.points.length === 2 ? rectCorners([g.points[0], g.points[1]]) : g.points).map(toScreen);
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash(g.dashed ? [6, 4] : []);
        if (g.kind === 'rect' && pts.length === 4) {
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          ctx.lineTo(pts[3][0], pts[3][1]);
          ctx.lineTo(pts[1][0], pts[1][1]);
          ctx.lineTo(pts[2][0], pts[2][1]);
          ctx.closePath();
          ctx.stroke();
          if (g.draggable !== false) for (const p of pts) ctx.fillRect(p[0] - 3, p[1] - 3, 6, 6);
        } else if (g.kind !== 'point' && pts.length > 1) {
          ctx.beginPath();
          pts.forEach((p, k) => (k ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
          ctx.stroke();
        }
        ctx.setLineDash([]);
        if (g.kind === 'point' || g.kind === 'polyline') {
          for (const p of pts) {
            ctx.beginPath();
            ctx.arc(p[0], p[1], g.kind === 'point' ? 5 : 3.5, 0, Math.PI * 2);
            ctx.stroke();
            if (g.kind === 'polyline') ctx.fill();
          }
          if (g.kind === 'point' && pts[0]) {
            ctx.beginPath();
            ctx.moveTo(pts[0][0] - 9, pts[0][1]);
            ctx.lineTo(pts[0][0] + 9, pts[0][1]);
            ctx.moveTo(pts[0][0], pts[0][1] - 9);
            ctx.lineTo(pts[0][0], pts[0][1] + 9);
            ctx.stroke();
          }
        }
        if (g.label && pts.length) {
          // Lines: at the upper end (vline) or the right end (hline); rects: above the top-left corner; points: beside the point.
          let at = pts[pts.length - 1];
          if (g.kind === 'rect') at = [Math.min(...pts.map((p) => p[0])), Math.min(...pts.map((p) => p[1]))];
          if (g.kind === 'vline') at = pts[0][1] < pts[1][1] ? pts[0] : pts[1];
          if (g.kind === 'hline') at = pts[0][0] > pts[1][0] ? pts[0] : pts[1];
          const [dx, dy] = g.labelOffset ?? [6, g.kind === 'hline' ? -2 : -4];
          label(g.label, at[0] + dx, at[1] + dy, color);
        }
        ctx.globalAlpha = 1;
      }
      if (band) {
        const [a, b] = band.map(toScreen);
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
        ctx.setLineDash([]);
      }
    };
    drawRef.current = draw;

    const hitTest = (s: Px): Hit | undefined => {
      let best: Hit | undefined;
      for (const g of props.current.guides) {
        if (g.draggable === false || g.kind === 'segments') continue;
        const pts = (g.kind === 'rect' && g.points.length === 2 ? rectCorners([g.points[0], g.points[1]]) : g.points).map(toScreen);
        const consider = (h: Hit) => {
          if (h.dist <= HIT_PX && (!best || h.prio < best.prio || (h.prio === best.prio && h.dist < best.dist))) best = h;
        };
        if (g.kind === 'point' && pts[0]) consider({ id: g.id, dist: Math.hypot(s[0] - pts[0][0], s[1] - pts[0][1]), prio: 0 });
        else if (g.kind === 'polyline' || g.kind === 'rect') pts.forEach((p, k) => consider({ id: g.id, vertex: k, dist: Math.hypot(s[0] - p[0], s[1] - p[1]), prio: 0 }));
        else if (pts.length > 1) consider({ id: g.id, dist: segDist(s, pts[0], pts[1]), prio: 1 });
      }
      return best;
    };

    const local = (e: { clientX: number; clientY: number }): Px => {
      const r = cv.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };

    /** The press in progress: its gesture, the guide under it (if any) and the view at press time. */
    let press: { g: Gesture; hit?: Hit; o0: Px } | undefined;

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const s = local(e);
      cv.setPointerCapture(e.pointerId);
      const hit = props.current.onMove ? hitTest(s) : undefined;
      press = { g: startGesture(s, !!hit, props.current.mode === 'draw' && !e.shiftKey), hit, o0: [view.current.ox, view.current.oy] };
    };
    const onMovePtr = (e: PointerEvent) => {
      const s = local(e);
      if (!press) {
        cv.style.cursor = hitTest(s) ? 'grab' : props.current.mode !== 'pan' ? 'crosshair' : 'default';
        return;
      }
      const r = gestureMove(press.g, s);
      press.g = r.g;
      if (r.action === 'drag' && press.hit) props.current.onMove?.(press.hit.id, toNat(s), press.hit.vertex);
      else if (r.action === 'draw') {
        band = [toNat(press.g.start), toNat(s)];
        draw();
      } else if (r.action === 'pan') {
        view.current = { ...view.current, ox: press.o0[0] + s[0] - press.g.start[0], oy: press.o0[1] + s[1] - press.g.start[1] };
        draw();
      }
    };
    const onUp = (e: PointerEvent) => {
      const p = press;
      press = undefined;
      const b = band;
      band = undefined;
      if (!p) return;
      const r = gestureUp(p.g, props.current.mode, !!props.current.image);
      if (r === 'place') props.current.onPlace?.(toNat(local(e)));
      else if (r === 'draw') {
        const end = toNat(local(e));
        const start = b?.[0] ?? toNat(p.g.start);
        if (Math.abs(end[0] - start[0]) >= MIN_RECT_PX && Math.abs(end[1] - start[1]) >= MIN_RECT_PX) props.current.onDraw?.([start, end]);
      }
      if (b) draw();
    };
    /** A cancelled press (e.g. the browser took over the gesture) only clears state; it never places. */
    const onCancel = () => {
      press = undefined;
      if (band) {
        band = undefined;
        draw();
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const s = local(e);
      const v = view.current;
      const k = Math.exp(-e.deltaY * 0.0015);
      const scale = Math.min(40, Math.max(0.02, v.scale * k));
      const kk = scale / v.scale;
      view.current = { scale, ox: s[0] - (s[0] - v.ox) * kk, oy: s[1] - (s[1] - v.oy) * kk };
      draw();
    };
    fitRef.current = () => {
      fit();
      draw();
    };

    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMovePtr);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onCancel);
    cv.addEventListener('wheel', onWheel, { passive: false });
    const ro = new ResizeObserver(() => {
      if (!fitted.current) fit();
      draw();
    });
    ro.observe(el);
    return () => {
      ro.disconnect();
      cv.removeEventListener('pointerdown', onDown);
      cv.removeEventListener('pointermove', onMovePtr);
      cv.removeEventListener('pointerup', onUp);
      cv.removeEventListener('pointercancel', onCancel);
      cv.removeEventListener('wheel', onWheel);
    };
  }, []);

  useEffect(() => {
    drawRef.current();
  }, [image, guides]);

  return (
    <div className="ed-canvas" ref={host}>
      <canvas ref={canvas} />
      {!image && <div className="ed-canvas-empty">No image loaded</div>}
      {hint && <div className="ed-canvas-hint">{hint}</div>}
      {image && (
        <button className="ed-canvas-fit" onClick={() => fitRef.current()} title="Fit the image (wheel zooms, drag pans)">
          Fit
        </button>
      )}
    </div>
  );
}
