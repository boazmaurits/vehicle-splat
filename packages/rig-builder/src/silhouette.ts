import type { EndSilhouette, Vec2 } from '@vs/vehicle-type';

/** Ring stations per metre over a silhouette end region. */
export const END_RINGS_PER_METRE = 20;

const EPS = 1e-9;

/** Normalised arc-length parameter (0..1) of every outline vertex. */
export function arcParams(outline: Vec2[]): number[] {
  const cum = [0];
  for (let k = 1; k < outline.length; k++) {
    cum.push(cum[k - 1] + Math.hypot(outline[k][0] - outline[k - 1][0], outline[k][1] - outline[k - 1][1]));
  }
  const total = cum[cum.length - 1];
  return cum.map((c, k) => (total > 0 ? c / total : k / Math.max(1, outline.length - 1)));
}

/** The outline at the given normalised arc-length parameters (ascending, 0..1). */
export function sampleOutline(outline: Vec2[], us: number[]): Vec2[] {
  const ps = arcParams(outline);
  const out: Vec2[] = [];
  let k = 1;
  for (const u of us) {
    while (k < ps.length - 1 && ps[k] < u) k++;
    const [z0, y0] = outline[k - 1], [z1, y1] = outline[k];
    const span = ps[k] - ps[k - 1];
    const f = span > 0 ? Math.min(1, Math.max(0, (u - ps[k - 1]) / span)) : 1;
    out.push([z0 + (z1 - z0) * f, y0 + (y1 - y0) * f]);
  }
  return out;
}

/** n uniform parameters 0..1. */
const uniform = (n: number): number[] => Array.from({ length: n }, (_, k) => k / (n - 1));

/** n points along the outline, evenly spaced by normalised arc length (first and last points kept). */
export function resampleOutline(outline: Vec2[], n: number): Vec2[] {
  return sampleOutline(outline, uniform(n));
}

/** Ring point count for a silhouette: twice the largest point count over its keys (end outline, sections, cross-section). */
export function ringSize(crossSection: Vec2[], sil: EndSilhouette): number {
  return 2 * Math.max(crossSection.length, sil.endOutline.length, ...sil.sections.map((x) => x.outline.length));
}

/** d of the end-region ring stations, 0..start ascending, at END_RINGS_PER_METRE. */
export function endStations(start: number): number[] {
  const n = Math.max(1, Math.ceil(start * END_RINGS_PER_METRE - 1e-9));
  return Array.from({ length: n + 1 }, (_, k) => (start * k) / n);
}

/** Piecewise-linear (d, v) curve at d, held constant outside its range. */
function curveAt(curve: Vec2[], d: number): number {
  if (d <= curve[0][0]) return curve[0][1];
  for (let k = 1; k < curve.length; k++) {
    const [d0, v0] = curve[k - 1], [d1, v1] = curve[k];
    if (d <= d1) return d1 - d0 > EPS ? v0 + ((v1 - v0) * (d - d0)) / (d1 - d0) : v1;
  }
  return curve[curve.length - 1][1];
}

/** Half-width of a (z, y) half ring at height y: the largest z over the segments spanning y. */
export function halfWidthAt(ring: Vec2[], y: number): number | undefined {
  let best: number | undefined;
  for (let k = 1; k < ring.length; k++) {
    const [z0, y0] = ring[k - 1], [z1, y1] = ring[k];
    if (y < Math.min(y0, y1) - 1e-12 || y > Math.max(y0, y1) + 1e-12) continue;
    const z = Math.abs(y1 - y0) < 1e-12 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0);
    if (best === undefined || z > best) best = z;
  }
  return best;
}

/**
 * (z, y) half ring of the silhouette end region at end-local d, sampled at the given arc-length parameters:
 * 1. keys (0, endOutline), each section, (start, crossSection), all sampled at `us`;
 * 2. base ring = linear interpolation between the two keys around d;
 * 3. affine map in y so its min / max y are sideBottom(d) / sideTop(d);
 * 4. z scale per plan height y_k: plan_k.half(d) / base half-width at y_k, linear in y between plan heights and held
 *    outside them (1 without plan heights).
 */
export function silhouetteRingAt(crossSection: Vec2[], sil: EndSilhouette, d: number, us: number[]): Vec2[] {
  const keys = [
    { d: 0, outline: sil.endOutline },
    ...sil.sections,
    { d: sil.start, outline: crossSection },
  ];
  let k = 0;
  while (k < keys.length - 2 && d > keys[k + 1].d) k++;
  const a = keys[k], b = keys[k + 1];
  const f = b.d - a.d > EPS ? Math.min(1, Math.max(0, (d - a.d) / (b.d - a.d))) : 1;
  const ra = sampleOutline(a.outline, us), rb = sampleOutline(b.outline, us);
  let ring: Vec2[] = ra.map(([z, y], j) => [z + (rb[j][0] - z) * f, y + (rb[j][1] - y) * f]);

  // heights
  const ys = ring.map((p) => p[1]);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const bottom = curveAt(sil.sideBottom, d), top = curveAt(sil.sideTop, d);
  const sy = hi - lo > EPS ? (top - bottom) / (hi - lo) : 1;
  ring = ring.map(([z, y]) => [z, bottom + (y - lo) * sy]);

  // widths
  const scales: Vec2[] = [];
  for (const pl of [...sil.plan].sort((p, q) => p.y - q.y)) {
    const hw = halfWidthAt(ring, pl.y);
    if (hw === undefined || hw < EPS) continue;
    scales.push([pl.y, curveAt(pl.half, d) / hw]);
  }
  if (scales.length === 0) return ring;
  return ring.map(([z, y]) => [z * curveAt(scales, y), y]);
}

/** `silhouetteRingAt` with n points evenly spaced by arc length. */
export function silhouetteRing(crossSection: Vec2[], sil: EndSilhouette, d: number, n: number): Vec2[] {
  return silhouetteRingAt(crossSection, sil, d, uniform(n));
}
