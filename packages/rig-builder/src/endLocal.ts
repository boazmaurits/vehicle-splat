import type { EndSilhouette, VehicleType } from '@vs/vehicle-type';

/** Body-local x of end-local distance d (inward from the vehicle extreme) on section i: sign·(Lᵢ/2 − d). */
export function toBodyX(type: VehicleType, i: number, end: 'front' | 'rear', d: number): number {
  const sign = end === 'front' ? 1 : -1;
  return sign * (type.sections[i].length / 2 - d);
}

/**
 * The silhouette end on section i: the front end on section 0 (also for a single-section vehicle), the rear end on
 * the last section. The rear mirrors the front when `rear` is absent. Undefined without a silhouette.
 */
export function endOf(type: VehicleType, i: number): { end: 'front' | 'rear'; sil: EndSilhouette } | undefined {
  const sil = type.detail?.silhouette;
  if (!sil) return undefined;
  if (i === 0) return { end: 'front', sil: sil.front };
  if (i === type.sections.length - 1) return { end: 'rear', sil: sil.rear ?? sil.front };
  return undefined;
}
