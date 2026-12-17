import { sectionOffsets, type EndSilhouette, type LightDef, type NoseDef, type PlaneDef, type SweepPartDef, type VehicleType } from '@vs/vehicle-type';
import type { EndFrame } from './calibrate';
import { endFrame, sideFrame } from './calibrate';
import { DEFAULT_NOSE_WIDTH_SCALE_TIP, DOUBLE_DOOR_MIN } from './defaults';
import { newDraft, type DoorGuide, type EndGuides, type FrontCalib, type Px, type Rect, type SideCalib, type TypeDraft } from './draft';
import { skeletonKey, type DetailDraft, type StageId, type StageState } from './detailDraft';
import { rearMirrorsFront } from './planes';

/** Doors closer than this (m) count as mirror twins. */
const TWIN_EPS = 1e-6;

/**
 * Way B: an existing type plus the two calibrations -> a draft with every guide placed from the
 * type's numbers, so it can be checked over the images. The type becomes the draft's base and
 * nothing is touched, so `draftToType` of the result reproduces the type (guided fields up to
 * float noise, everything else passed through).
 *
 * Coordinates are unrounded image pixels. As in `deriveLayout`, the scalar side guides (joints,
 * doors, bogies, pantograph, floor/roof/door-top lines) are measured on the tilt-corrected
 * image; point guides (nose, outline, rectangles) are raw image pixels.
 *
 * Doors are placed for the shown side (by default a side that has doors, 'R' first). When the
 * sides are not mirror images, `draftToType` passes the other side's doors through from the base.
 *
 * `rearSameAsFront` is set only when the type's rear planes mirror its front planes
 * (`rearMirrorsFront`); otherwise editing a front rectangle would silently rewrite the rear. When
 * it is off, the rear guides are placed from the rear planes if a rear calibration is given, and
 * the untouched rear groups pass through from the base either way.
 */
export function draftFromType(
  type: VehicleType,
  sideCalib: SideCalib,
  frontCalib: FrontCalib,
  images: TypeDraft['images'],
  shownSideArg?: 'L' | 'R',
  rearCalib?: FrontCalib,
): TypeDraft {
  const { length: L, width: W, floorHeight: F, height: H } = type.specs;
  const sf = sideFrame(sideCalib, L);
  const ff = endFrame(frontCalib, W, 'front');
  const u = (x: number) => sf.rotate(sf.toPx(x, 0))[0];
  const v = (y: number) => sf.rotate(sf.toPx(0, y))[1];
  const secs = type.sections;
  const off = sectionOffsets(type);
  const last = secs.length - 1;
  // Default shown side: one that has doors, 'R' when it has any.
  const allDoors = secs.flatMap((s) => s.doors);
  const shownSide = shownSideArg ?? (allDoors.some((x) => x.side === 'R') || !allDoors.length ? 'R' : 'L');

  const joints: [number, number][] = [];
  for (let i = 0; i < last; i++) {
    const rearEdge = off[i] - secs[i].length / 2;
    joints.push([u(rearEdge), u(rearEdge - type.jointGap)]);
  }

  const doors: DoorGuide[] = secs.flatMap((s, i) =>
    s.doors
      .filter((dr) => dr.side === shownSide)
      .map((dr) => {
        const g: DoorGuide = { u0: u(off[i] + dr.x + dr.width / 2), u1: u(off[i] + dr.x - dr.width / 2) };
        if ((dr.width > DOUBLE_DOOR_MIN ? 2 : 1) !== dr.leaves) g.leavesOverride = dr.leaves;
        return g;
      }),
  );
  const mirrorSides = secs.every((s) =>
    s.doors.every((dr) =>
      s.doors.some(
        (o) => o.side !== dr.side && Math.abs(o.x - dr.x) <= TWIN_EPS && Math.abs(o.width - dr.width) <= TWIN_EPS && o.leaves === dr.leaves,
      ),
    ),
  );
  const bogies = secs.flatMap((s, i) => s.runningGear.map((g) => u(off[i] + g.x)));
  const pi = secs.findIndex((s) => s.pantograph);
  const firstDoor = allDoors[0];

  // Nose roofline: t = 0 innermost, t = 1 at the tip (the vehicle end), as `noseFrom` reads it.
  const nosePts = (n: NoseDef | undefined, atFront: boolean): Px[] | undefined =>
    n?.stations.map((st) => {
      const x = atFront ? L / 2 - (1 - st.t) * n.length : -L / 2 + (1 - st.t) * n.length;
      return sf.toPx(x, F + st.heightScale * (H - F));
    });
  const frontNose = secs[0].nose;
  const rearNose = secs[last].nose;
  const tip = frontNose?.stations.find((st) => st.t === 1) ?? frontNose?.stations[frontNose.stations.length - 1];

  const rearSame = rearMirrorsFront(type);

  // Side sign on the shown side, in vehicle x.
  const si = secs.findIndex((s) => s.signs.some((g) => g.side === shownSide));
  const ss = si >= 0 ? secs[si].signs.find((g) => g.side === shownSide) : undefined;

  const d = newDraft(type.id, type.name);
  return {
    ...d,
    known: { length: L, width: W, floorHeight: F },
    images,
    sideCalib,
    frontCalib,
    side: {
      shownSide,
      mirrorSides,
      joints,
      doors,
      bogies,
      ...(pi >= 0 ? { pantograph: u(off[pi] + secs[pi].pantograph!.x) } : {}),
      floorV: v(F),
      roofV: v(H),
      ...(firstDoor ? { doorTopV: v(F + firstDoor.height) } : {}),
      ...(frontNose ? { noseFront: nosePts(frontNose, true) } : {}),
      ...(rearNose ? { noseRear: nosePts(rearNose, false) } : {}),
      rearNoseSameAsFront: JSON.stringify(frontNose) === JSON.stringify(rearNose),
      widthScaleTip: tip?.widthScale ?? DEFAULT_NOSE_WIDTH_SCALE_TIP,
      ...(ss
        ? {
            sideSign: {
              rect: [
                sf.toPx(off[si] + ss.position[0] - ss.size[0] / 2, ss.position[1] - ss.size[1] / 2),
                sf.toPx(off[si] + ss.position[0] + ss.size[0] / 2, ss.position[1] + ss.size[1] / 2),
              ] as Rect,
              cols: ss.cols,
              rows: ss.rows,
            },
          }
        : {}),
    },
    front: {
      outline: type.crossSection.map(([z, y]) => ff.toPx(z, y)),
      ...endGuidesFromType(type, ff, 'front'),
    },
    ...(rearCalib ? { rearCalib } : {}),
    rear: rearCalib && !rearSame ? rearGuidesFromType(type, rearCalib) : {},
    rearSameAsFront: rearSame,
    base: structuredClone(type),
    touched: { outline: false, nose: false, planes: [] },
    guidesEdited: false,
    ...(type.detail ? { detail: detailFromType(type) } : {}),
  };
}

/**
 * An opened type's detail: every stage it carries counts as frozen, with no curves. Each stage's params are seeded
 * from its frozen values (rear setting, start, plan heights, section depths, path heights, thickness, creases), so
 * unfreezing an opened type re-solves with the same settings rather than the defaults.
 */
function detailFromType(type: VehicleType): DetailDraft {
  const stages: DetailDraft['stages'] = {};
  const frozen = (f: NonNullable<StageState['frozen']>, params: StageState['params']): StageState =>
    ({ status: 'frozen', needsCheck: false, curves: {}, params, frozen: f });
  const sil = type.detail!.silhouette;
  if (sil) {
    const params: StageState['params'] = { rearSameAsFront: !sil.rear };
    const seed = (e: EndSilhouette, prefix: string) => {
      params[`${prefix}start`] = e.start;
      e.plan.forEach((pl, k) => (params[`${prefix}planY_${k}`] = pl.y));
      e.sections.forEach((x, k) => (params[`${prefix}sectionD_${k}`] = x.d));
    };
    seed(sil.front, '');
    if (sil.rear) seed(sil.rear, 'rear:');
    stages.silhouette = frozen({ silhouette: structuredClone(sil) }, params);
  }
  /** Height of a sweep's path: the y of its profile's most forward point, where the sweep puts the path. */
  const pathY = (p: SweepPartDef) => p.profile.pts.reduce((a, b) => (b[0] < a[0] ? b : a))[1];
  for (const p of type.detail!.parts) {
    const id: StageId = p.kind === 'bumper' ? 'bumper' : 'frontPanel'; // the hood is traced with the front panel
    const st = stages[id];
    const params: StageState['params'] = { ...st?.params };
    if (p.kind === 'hood') params.hoodY = pathY(p);
    else params.rearSameAsFront = p.rearCopy;
    if (p.kind === 'bumper') params.pathY = pathY(p);
    if (p.kind === 'frontPanel') {
      params.thickness = p.thickness;
      p.curves.forEach((c, k) => (params[`sharp_${k}`] = c.sharp));
    }
    stages[id] = frozen({ parts: [...(st?.frozen?.parts ?? []), structuredClone(p)] }, params);
  }
  return { photos: [], stages, skeletonKey: skeletonKey(type) };
}

/**
 * End-image rectangles from a type's end planes (one of each mirrored lamp pair): the front
 * image's headlight/indicator/sign/fleet, or the rear image's tail/brake/rear sign/fleet.
 */
function endGuidesFromType(type: VehicleType, f: EndFrame, end: 'front' | 'rear'): EndGuides {
  const secs = type.sections;
  const rectOf = (p: PlaneDef): Rect => [
    f.toPx(p.position[2] - p.size[0] / 2, p.position[1] - p.size[1] / 2),
    f.toPx(p.position[2] + p.size[0] / 2, p.position[1] + p.size[1] / 2),
  ];
  const lights = secs.flatMap((s) => s.lights);
  const light = (name: LightDef['name']) => {
    const ls = lights.filter((l) => l.name === name && l.side === end);
    return ls.find((l) => l.position[2] >= 0) ?? ls[0];
  };
  const head = end === 'front' ? light('headlights') : light('tail');
  const ind = end === 'front' ? (light('indicatorR') ?? light('indicatorL')) : light('brake');
  const sign = secs.flatMap((s) => s.signs).find((s) => s.side === end);
  const fleet = secs.flatMap((s) => s.fleetNumbers).find((p) => p.side === end);
  return {
    ...(head ? { headlight: rectOf(head) } : {}),
    ...(ind ? { indicator: rectOf(ind) } : {}),
    ...(sign ? { sign: { rect: rectOf(sign), cols: sign.cols, rows: sign.rows } } : {}),
    ...(fleet ? { fleet: rectOf(fleet) } : {}),
  };
}

/** Rear-image rectangles placed from a type's rear planes (vehicle right on the image's right). */
export function rearGuidesFromType(type: VehicleType, rearCalib: FrontCalib): EndGuides {
  return endGuidesFromType(type, endFrame(rearCalib, type.specs.width, 'rear'), 'rear');
}
