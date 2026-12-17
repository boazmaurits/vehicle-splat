import { halfWidthAt } from '@vs/rig-builder';
import { DETAIL_TOL, type DetailSilhouette, type EndSilhouette, type Vec2 } from '@vs/vehicle-type';

/**
 * The silhouette's values at start moved onto the current cross-section, as the solver pins them (roof and bottom of
 * the side profile, the half-width of every plan curve at its height), where they are off by more than DETAIL_TOL. So a
 * skeleton change keeps the frozen silhouette valid where it can; everything else is left as frozen. Derive and the
 * part solvers both use it, so parts solve after a skeleton change without the silhouette being refrozen (R20). The
 * draft's frozen value is never changed.
 */
export function repinSilhouette(sil: DetailSilhouette, cs: Vec2[]): DetailSilhouette {
  const ys = cs.map((p) => p[1]);
  const pinEnd = (pts: Vec2[], v: number | undefined): Vec2[] => {
    const last = pts[pts.length - 1];
    if (v === undefined || !last || Math.abs(last[1] - v) <= DETAIL_TOL) return pts;
    return [...pts.slice(0, -1), [last[0], v]];
  };
  const end = (e: EndSilhouette): EndSilhouette => ({
    ...e,
    sideTop: pinEnd(e.sideTop, Math.max(...ys)),
    sideBottom: pinEnd(e.sideBottom, Math.min(...ys)),
    plan: e.plan.map((pl) => ({ ...pl, half: pinEnd(pl.half, halfWidthAt(cs, pl.y)) })),
  });
  return sil.rear ? { front: end(sil.front), rear: end(sil.rear) } : { front: end(sil.front) };
}
