import type { DoorDef, LightDef, PlaneDef, SignDef, Vec3, VehicleType } from '@vs/vehicle-type';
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

/** Tolerance (m) for "the rear plane mirrors the front plane". */
const MIRROR_EPS = 1e-6;

/**
 * Would deriving with rearSameAsFront reproduce the type's rear planes from its front planes?
 * That is: tail = the headlights' y, |z| and size; brake = the indicators'; the rear sign and
 * fleet number at -z with the front y and size; all rear planes at the rear end of the last
 * section, and a rear group present exactly when its front group is. Way B uses this to decide
 * whether editing a front rectangle may also rewrite the rear.
 */
export function rearMirrorsFront(type: VehicleType): boolean {
  const secs = type.sections;
  const last = secs.length - 1;
  const xL = -secs[last].length / 2;
  const near = (a: number, b: number) => Math.abs(a - b) <= MIRROR_EPS;
  const all = <T extends PlaneDef>(f: (s: VehicleType['sections'][number]) => T[]) =>
    secs.flatMap((s, i) => f(s).map((p) => ({ p, i })));
  const lights = all((s) => s.lights);
  /** The rear items of a group equal `want`, as a multiset, all in the last section. */
  const matches = (rear: { p: PlaneDef; i: number }[], want: { y: number; z: number; w: number; h: number }[]) => {
    if (rear.length !== want.length || rear.some((r) => r.i !== last)) return false;
    const left = [...want];
    return rear.every(({ p }) => {
      const k = left.findIndex(
        (q) => near(p.position[0], xL) && near(p.position[1], q.y) && near(p.position[2], q.z) && near(p.size[0], q.w) && near(p.size[1], q.h),
      );
      if (k < 0) return false;
      left.splice(k, 1);
      return true;
    });
  };
  // Lamps: derive draws one mirrored pair from the representative (z >= 0 first) front lamp.
  const lampPair = (front: { p: PlaneDef }[]) => {
    if (!front.length) return [];
    const r = (front.find((x) => x.p.position[2] >= 0) ?? front[0]).p;
    return [-1, 1].map((k) => ({ y: r.position[1], z: k * Math.abs(r.position[2]), w: r.size[0], h: r.size[1] }));
  };
  const head = lights.filter((x) => x.p.side === 'front' && x.p.name === 'headlights');
  const tail = lights.filter((x) => x.p.side === 'rear' && x.p.name === 'tail');
  const indR = lights.filter((x) => x.p.side === 'front' && x.p.name === 'indicatorR');
  const ind = indR.length ? indR : lights.filter((x) => x.p.side === 'front' && x.p.name === 'indicatorL');
  const brake = lights.filter((x) => x.p.side === 'rear' && x.p.name === 'brake');
  // Single planes: derive puts the rear one at -z of the first front one.
  const single = (front: { p: PlaneDef }[]) =>
    front.length ? [{ y: front[0].p.position[1], z: -front[0].p.position[2], w: front[0].p.size[0], h: front[0].p.size[1] }] : [];
  const signs = all((s) => s.signs);
  const fleet = all((s) => s.fleetNumbers);
  const bySide = <T extends { p: PlaneDef }>(xs: T[], side: PlaneDef['side']) => xs.filter((x) => x.p.side === side);
  return (
    matches(tail, lampPair(head)) &&
    matches(brake, lampPair(ind)) &&
    matches(bySide(signs, 'rear'), single(bySide(signs, 'front'))) &&
    matches(bySide(fleet, 'rear'), single(bySide(fleet, 'front')))
  );
}
