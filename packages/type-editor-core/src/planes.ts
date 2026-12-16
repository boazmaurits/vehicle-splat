import type { DoorDef, LightDef, PlaneDef, SignDef, Vec3 } from '@vs/vehicle-type';
import type { EndFrame, SideFrame } from './calibrate';
import type { Rect } from './draft';

/**
 * Plane groups. A group is replaced as a whole: from the draft when it is listed in
 * `touched.planes` (or there is no base), otherwise passed through from the base.
 * 'door' is always regenerated; 'other' always passes through.
 */
export type EndGroup = 'headlight' | 'indicator' | 'sign' | 'fleet';
export type GroupKey = EndGroup | `rear:${EndGroup}` | 'sideSign' | 'door' | 'other';

export const LIGHT_ORDER: GroupKey[] = ['headlight', 'indicator', 'rear:headlight', 'rear:indicator', 'other', 'door'];
export const SIGN_ORDER: GroupKey[] = ['sign', 'sideSign', 'rear:sign', 'other'];
export const FLEET_ORDER: GroupKey[] = ['fleet', 'rear:fleet', 'other'];

export interface Bucket {
  lights: LightDef[];
  signs: SignDef[];
  fleetNumbers: PlaneDef[];
}
export const emptyBuckets = (n: number): Bucket[] => Array.from({ length: n }, () => ({ lights: [], signs: [], fleetNumbers: [] }));

/** Group of an end plane; the rear end belongs to the front group when rearSameAsFront. */
const endKey = (g: EndGroup, side: PlaneDef['side'], rearSameAsFront: boolean): GroupKey =>
  side === 'rear' && !rearSameAsFront ? `rear:${g}` : g;

export function lightGroup(l: LightDef, rearSameAsFront: boolean): GroupKey {
  if (l.name === 'door') return 'door';
  if (l.side !== 'front' && l.side !== 'rear') return 'other';
  if (l.name === 'headlights' || l.name === 'tail') return endKey('headlight', l.side, rearSameAsFront);
  if (l.name === 'indicatorL' || l.name === 'indicatorR' || l.name === 'brake') return endKey('indicator', l.side, rearSameAsFront);
  return 'other';
}
export function signGroup(s: SignDef, rearSameAsFront: boolean): GroupKey {
  return s.side === 'L' || s.side === 'R' ? 'sideSign' : endKey('sign', s.side, rearSameAsFront);
}
export function fleetGroup(p: PlaneDef, rearSameAsFront: boolean): GroupKey {
  return p.side === 'L' || p.side === 'R' ? 'other' : endKey('fleet', p.side, rearSameAsFront);
}

/** Centre and size of an end-image rectangle in vehicle space. */
export interface EndRect { z: number; y: number; w: number; h: number }
export function endRect(f: EndFrame, r: Rect): EndRect {
  const a = f.toVehicle(r[0]);
  const b = f.toVehicle(r[1]);
  return { z: (a.z + b.z) / 2, y: (a.y + b.y) / 2, w: Math.abs(a.z - b.z), h: Math.abs(a.y - b.y) };
}
export interface SideRect { x: number; y: number; w: number; h: number }
export function sideRect(f: SideFrame, r: Rect): SideRect {
  const a = f.toVehicle(r[0]);
  const b = f.toVehicle(r[1]);
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

type End = 'front' | 'rear';

/** Mirrored pair at -|z| and +|z|. */
export function lightPair(name: LightDef['name'], color: string, x: number, r: EndRect, side: End): LightDef[] {
  return [-1, 1].map((k) => ({ name, color, position: [x, r.y, k * Math.abs(r.z)] as Vec3, size: [r.w, r.h], side }));
}
/** indicatorL at -|z| (vehicle left), indicatorR at +|z|. */
export function indicatorPair(color: string, x: number, r: EndRect): LightDef[] {
  return (['indicatorL', 'indicatorR'] as const).map((name, k) => ({
    name,
    color,
    position: [x, r.y, (k === 0 ? -1 : 1) * Math.abs(r.z)] as Vec3,
    size: [r.w, r.h],
    side: 'front',
  }));
}
export function endSign(id: string, x: number, z: number, r: EndRect, side: End, cols: number, rows: number): SignDef {
  return { id, cols, rows, position: [x, r.y, z], size: [r.w, r.h], side };
}
export function endFleet(x: number, z: number, r: EndRect, side: End): PlaneDef {
  return { position: [x, r.y, z], size: [r.w, r.h], side };
}

/** One light per door, 15 cm above the opening, on the door's side. */
export function doorLights(doors: DoorDef[], floorHeight: number, width: number, color: string): LightDef[] {
  return doors.map((d) => ({
    name: 'door',
    color,
    position: [d.x, floorHeight + d.height + 0.15, d.side === 'R' ? width / 2 : -width / 2] as Vec3,
    size: [0.3, 0.1],
    side: d.side,
  }));
}

/**
 * Replace groups in place: walk the base items in order, keep passthrough items (via `keep`),
 * and put a replaced group's draft items where its first base member was. Replaced groups
 * with no base member are appended in `order`. Without a base, items come purely in `order`.
 */
export function assemble<T>(
  baseItems: T[] | undefined,
  groupOf: (t: T) => GroupKey,
  replaced: (k: GroupKey) => boolean,
  draftFor: (k: GroupKey) => T[],
  order: GroupKey[],
  keep: (t: T) => T,
): T[] {
  if (!baseItems) return order.flatMap((k) => draftFor(k));
  const out: T[] = [];
  const emitted = new Set<GroupKey>();
  for (const it of baseItems) {
    const k = groupOf(it);
    if (!replaced(k)) {
      out.push(keep(it));
    } else if (!emitted.has(k)) {
      emitted.add(k);
      out.push(...draftFor(k));
    }
  }
  for (const k of order) if (replaced(k) && !emitted.has(k)) out.push(...draftFor(k));
  return out;
}
