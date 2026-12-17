/**
 * A traced vertex closer than this (m) to the straight line through its kept neighbours adds no shape: the mesh passes
 * through it anyway. Far below the 1 mm detail tolerance, near the float32 precision of the vertex positions.
 */
export const CORNER_TOL = 1e-5;

/** Distance from p to the segment a–b, in any dimension. */
function segmentDist(p: readonly number[], a: readonly number[], b: readonly number[]): number {
  const ab = a.map((v, i) => b[i] - v), ap = a.map((v, i) => p[i] - v);
  const len2 = ab.reduce((s, v) => s + v * v, 0);
  const t = len2 > 0 ? Math.min(1, Math.max(0, ab.reduce((s, v, i) => s + v * ap[i], 0) / len2)) : 0;
  return Math.hypot(...ap.map((v, i) => v - t * ab[i]));
}

/**
 * Indices of the vertices that shape a polyline (Douglas–Peucker at `tol`): the first and the last, and every vertex
 * further than `tol` from the simplified polyline. Every dropped vertex lies within `tol` of it.
 */
export function cornerIndices(pts: readonly (readonly number[])[], tol = CORNER_TOL): number[] {
  if (pts.length <= 2) return pts.map((_, k) => k);
  const keep = new Set([0, pts.length - 1]);
  const stack: [number, number][] = [[0, pts.length - 1]];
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
