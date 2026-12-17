import type { Px } from '@vs/type-editor-core';

const key = (x: number, y: number) => x + ',' + y;

function area(loop: Px[]): number {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const a = loop[i]!, b = loop[(i + 1) % loop.length]!;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
}

/**
 * Largest outer contour of a binary mask (row-major, nonzero = inside), as vertices on
 * the pixel grid (a pixel (x, y) spans [x, x+1] x [y, y+1]). Follows the boundary between
 * inside and outside pixels (marching squares on the pixel-corner lattice); holes and
 * smaller regions are ignored. Empty mask gives [].
 */
export function maskContour(mask: Uint8Array, w: number, h: number): Px[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] !== 0;
  // directed boundary edges, clockwise on screen (y down): outer loops get positive area
  const next = new Map<string, Px[]>();
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    const k = key(x0, y0);
    const l = next.get(k);
    if (l) l.push([x1, y1]); else next.set(k, [[x1, y1]]);
  };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!inside(x, y)) continue;
    if (!inside(x, y - 1)) add(x, y, x + 1, y);
    if (!inside(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!inside(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!inside(x - 1, y)) add(x, y + 1, x, y);
  }
  let best: Px[] = [];
  let bestArea = 0;
  for (const [k0, outs0] of next) {
    while (outs0.length) {
      const [sx, sy] = k0.split(',').map(Number) as [number, number];
      const loop: Px[] = [];
      let cx = sx, cy = sy;
      for (;;) {
        loop.push([cx, cy]);
        const outs = next.get(key(cx, cy));
        const n = outs?.pop();
        if (!n) break;
        [cx, cy] = n;
        if (cx === sx && cy === sy) break;
      }
      const a = area(loop);
      if (a > bestArea) { bestArea = a; best = loop; }
    }
  }
  return best;
}

function distToLine(p: Px, a: Px, b: Px): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dx * (a[1] - p[1]) - dy * (a[0] - p[0])) / len;
}

function dpOpen(pts: Px[], tol: number): Px[] {
  if (pts.length < 3) return pts;
  const a = pts[0]!, b = pts[pts.length - 1]!;
  let imax = 0, dmax = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToLine(pts[i]!, a, b);
    if (d > dmax) { dmax = d; imax = i; }
  }
  if (dmax <= tol) return [a, b];
  return [...dpOpen(pts.slice(0, imax + 1), tol).slice(0, -1), ...dpOpen(pts.slice(imax), tol)];
}

/** Douglas-Peucker for a closed loop (no repeated end point). Splits at the point farthest from the first. */
export function simplify(pts: Px[], tolPx: number): Px[] {
  if (pts.length < 4) return pts.slice();
  let far = 0, dmax = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i]![0] - pts[0]![0], pts[i]![1] - pts[0]![1]);
    if (d > dmax) { dmax = d; far = i; }
  }
  const h1 = dpOpen(pts.slice(0, far + 1), tolPx);
  const h2 = dpOpen([...pts.slice(far), pts[0]!], tolPx);
  let out = [...h1.slice(0, -1), ...h2.slice(0, -1)];
  // the arbitrary start vertex may sit mid-edge: drop vertices that are redundant around the loop
  for (let i = 0; i < out.length && out.length > 3;) {
    const prev = out[(i - 1 + out.length) % out.length]!, nxt = out[(i + 1) % out.length]!;
    if (distToLine(out[i]!, prev, nxt) <= tolPx) out = out.filter((_, j) => j !== i); else i++;
  }
  return out;
}

function nearestIndex(contour: Px[], p: Px): number {
  let best = 0, bd = Infinity;
  contour.forEach((q, i) => {
    const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2;
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

function arcLength(arc: Px[]): number {
  let s = 0;
  for (let i = 1; i < arc.length; i++) s += Math.hypot(arc[i]![0] - arc[i - 1]![0], arc[i]![1] - arc[i - 1]![1]);
  return s;
}

/** The arc of a closed contour between the vertices nearest to a and b: the shorter one, or the longer if longArc. Ordered from a to b. */
export function contourSection(contour: Px[], a: Px, b: Px, longArc: boolean): Px[] {
  if (contour.length === 0) return [];
  const n = contour.length;
  const ia = nearestIndex(contour, a), ib = nearestIndex(contour, b);
  if (ia === ib) return [contour[ia]!];
  const walk = (step: number) => {
    const out: Px[] = [];
    for (let i = ia; ; i = (i + step + n) % n) {
      out.push(contour[i]!);
      if (i === ib) break;
    }
    return out;
  };
  const fwd = walk(1), bwd = walk(-1);
  const fwdShorter = arcLength(fwd) <= arcLength(bwd);
  return fwdShorter !== longArc ? fwd : bwd;
}
