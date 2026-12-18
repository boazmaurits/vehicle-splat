import type { EndSilhouette, VehicleType } from '@vs/vehicle-type';

/** Body-local x of end-local distance d (inward from the vehicle extreme) on section i: sign·(Lᵢ/2 − d). */
export function toBodyX(type: VehicleType, i: number, end: 'front' | 'rear', d: number): number {
  const sign = end === 'front' ? 1 : -1;
  return sign * (type.sections[i].length / 2 - d);
}

/**
 * The silhouette ends on section i: the front end on section 0, the rear end on the last section (both on a
 * single-section vehicle). The rear mirrors the front when `rear` is absent. Empty without a silhouette.
 */
export function endsOf(type: VehicleType, i: number): { end: 'front' | 'rear'; sil: EndSilhouette }[] {
  const sil = type.detail?.silhouette;
  if (!sil) return [];
  const out: { end: 'front' | 'rear'; sil: EndSilhouette }[] = [];
  if (i === 0) out.push({ end: 'front', sil: sil.front });
  if (i === type.sections.length - 1) out.push({ end: 'rear', sil: sil.rear ?? sil.front });
  return out;
}
