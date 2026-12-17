/**
 * A traced vertex closer than this (m) to the simplified polyline through the kept vertices is dropped before it adds
 * ring parameters, stations or patch columns: DETAIL_TOL / 2, so the shape stays within the detail tolerance while hand
 * tracing (never exactly collinear) does not multiply the mesh (R19, spec §5: the UI must not freeze).
 */
export const TRACE_TOL = 0.0005;

/** Distance from p to the segment a–b, in any dimension. */
function segmentDist(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const ab = a.map((v, i) => b[i] - v), ap = a.map((v, i) => p[i] - v);
  const len2 = ab.reduce((s, v) => s + v * v, 0);
  const t = len2 > 0 ? Math.min(1, Math.max(0, ab.reduce((s, v, i) => s + v * ap[i], 0) / len2)) : 0;
  return Math.hypot(...ap.map((v, i) => v - t * ab[i]));
}

/**
 * Indices of the vertices that shape a polyline (Douglas–Peucker at `tol`): the first and the last, every index in
 * `always` (sharp vertices), and every vertex further than `tol` from the simplified polyline between them. Every
 * dropped vertex lies within `tol` of it.
 */
export function cornerIndices(pts: readonly (readonly number[])[], tol = TRACE_TOL, always: readonly number[] = []): number[] {
  if (pts.length <= 2) return pts.map((_, k) => k);
  const fixed = [...new Set([0, pts.length - 1, ...always.filter((k) => k > 0 && k < pts.length - 1)])].sort((a, b) => a - b);
  const keep = new Set(fixed);
  const stack: [number, number][] = fixed.slice(1).map((b, j) => [fixed[j], b]);
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1, best = tol;
    for (let k = a + 1; k < b; k++) {
      const dist = segmentDist(pts[k], pts[a], pts[b]);
      if (dist > best) [far, best] = [k, dist];
    }
    if (far < 0) continue;
    keep.add(far);
    stack.push([a, far], [far, b]);
  }
  return [...keep].sort((x, y) => x - y);
}
