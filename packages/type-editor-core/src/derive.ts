import { buildRigWithReport } from '@vs/rig-builder';
import {
  validateType,
  type DoorDef,
  type LightName,
  type NoseDef,
  type PlaneDef,
  type SectionDef,
  type Vec2,
  type VehicleType,
} from '@vs/vehicle-type';
import { endFrame, sideFrame } from './calibrate';
import { LIGHT_COLORS, WARN_TOL } from './defaults';
import type { Px, TypeDraft } from './draft';
import { deriveLayout, type Layout, type Warning } from './layout';
import {
  FLEET_ORDER,
  LIGHT_ORDER,
  SIGN_ORDER,
  assemble,
  doorLights,
  emptyBuckets,
  endFleet,
  endRect,
  endSign,
  fleetGroup,
  indicatorPair,
  lightGroup,
  lightPair,
  sideRect,
  signGroup,
  type Bucket,
  type GroupKey,
} from './planes';
import { DEFAULT_CROSS_SECTION, crossSectionFrom, noseFrom, normalise } from './shape';

/** Used when no roof line is set and there is no base. */
export const DEFAULT_HEIGHT = 3.4;
/** Used when no door-top line is set and there is no base. */
export const DEFAULT_DOOR_HEIGHT = 2.0;
/** Below this, a measured value equals the base value (float noise). */
const SAME = 1e-6;

const DEFAULT_COLOR: Record<LightName, string> = {
  headlights: LIGHT_COLORS.headlight,
  tail: LIGHT_COLORS.tail,
  brake: LIGHT_COLORS.brake,
  indicatorL: LIGHT_COLORS.indicator,
  indicatorR: LIGHT_COLORS.indicator,
  door: LIGHT_COLORS.door,
  signBacklight: '#ffffff',
};

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/**
 * Editor draft -> VehicleType. Guided fields (spec section 9) come from the draft; with a base,
 * the cross-section, nose and each plane group come from the draft only when touched, and
 * everything else passes through from the base.
 */
export function draftToType(d: TypeDraft): { type: VehicleType; warnings: Warning[]; ok: boolean } {
  const { layout, warnings } = deriveLayout(d);
  const warn = (code: Warning['code'], step: Warning['step'], message: string) => warnings.push({ code, step, message });
  const base = d.base;
  const L = d.known.length;
  const W = d.known.width;
  const F = d.known.floorHeight;
  const touched = new Set(d.touched.planes);

  // ---- Layout (guided). Without a side calibration, fall back to the base layout.
  const fromLayout = layout.sections.length > 0;
  let secs: Layout['sections'];
  let jointGap: number;
  if (fromLayout) {
    secs = layout.sections;
    jointGap = layout.jointGap;
  } else if (base) {
    secs = base.sections.map((s) => ({
      length: s.length,
      doors: s.doors,
      bogieX: s.runningGear.map((g) => g.x),
      ...(s.pantograph ? { pantographX: s.pantograph.x } : {}),
    }));
    jointGap = base.jointGap;
  } else {
    secs = [{ length: L, doors: [], bogieX: [] }];
    jointGap = 0;
  }
  const n = secs.length;
  const last = n - 1;
  const lengths = secs.map((s) => s.length);

  let height = layout.height !== undefined && layout.height > 0 ? layout.height : undefined;
  if (height === undefined) {
    if (base) height = base.specs.height;
    else {
      height = DEFAULT_HEIGHT;
      warn('missing-step', 'layout', `Roof line is not set on the side image; using a height of ${DEFAULT_HEIGHT} m.`);
    }
  }

  let doorsOf = (i: number): DoorDef[] => secs[i].doors;
  if (fromLayout && secs.some((s) => s.doors.length)) {
    let doorH = layout.doorHeight !== undefined && layout.doorHeight > 0 ? layout.doorHeight : undefined;
    if (doorH === undefined) {
      doorH = base?.sections.flatMap((s) => s.doors)[0]?.height;
      if (doorH === undefined) {
        doorH = DEFAULT_DOOR_HEIGHT;
        warn('missing-step', 'layout', `Door-top line is not set on the side image; using a door height of ${DEFAULT_DOOR_HEIGHT} m.`);
      }
    }
    const h = doorH;
    doorsOf = (i) => secs[i].doors.map((dr) => ({ ...dr, height: h }));
  }

  // Per-section passthrough needs matching sections.
  const useBase = !!base && base.sections.length === n;
  if (base && !useBase) {
    warn(
      'missing-step',
      'layout',
      `The base type's lamps, signs and fleet numbers were dropped because the section count changed (base ${base.sections.length}, now ${n}).`,
    );
  }

  const sf = d.sideCalib ? sideFrame(d.sideCalib, L) : undefined;
  const ff = d.frontCalib ? endFrame(d.frontCalib, W, 'front') : undefined;
  const rf = d.rearCalib ? endFrame(d.rearCalib, W, 'rear') : undefined;

  // ---- Cross-section.
  const outlineV = ff && d.front.outline?.length ? d.front.outline.map((p) => ff.toVehicle(p)) : undefined;
  let crossSection: Vec2[] | undefined;
  if (outlineV && (!base || d.touched.outline)) {
    try {
      crossSection = crossSectionFrom(outlineV, W, height);
    } catch (e) {
      warn('missing-step', 'front', `Outline: ${errText(e)}.`);
    }
  }
  if (!crossSection) {
    if (base) crossSection = fit(base.crossSection, W, height);
    else {
      crossSection = DEFAULT_CROSS_SECTION(W, height, F);
      if (!outlineV) warn('missing-step', 'front', 'Outline is not clicked on the front image; using a default box cross-section.');
    }
  }
  if (outlineV && layout.height !== undefined) {
    const roof = Math.max(...outlineV.map((p) => p.y));
    if (Math.abs(roof - layout.height) > WARN_TOL) {
      warn(
        'roof-mismatch',
        'check',
        `Roof on the front image measures ${roof.toFixed(3)} m but ${layout.height.toFixed(3)} m on the side image.`,
      );
    }
  }

  // ---- Nose.
  let frontNose: NoseDef | undefined;
  let rearNose: NoseDef | undefined;
  if (!base || d.touched.nose) {
    const make = (ps: Px[] | undefined, atFront: boolean, label: string): NoseDef | undefined => {
      if (!sf || !ps?.length) return undefined;
      try {
        return noseFrom(ps.map((p) => sf.toVehicle(p)), atFront, F, height, d.side.widthScaleTip);
      } catch (e) {
        warn('missing-step', 'nose', `${label} nose: ${errText(e)}.`);
        return undefined;
      }
    };
    frontNose = make(d.side.noseFront, true, 'Front');
    rearNose = d.side.rearNoseSameAsFront ? frontNose : make(d.side.noseRear, false, 'Rear');
    if (!base) {
      if (!d.side.noseFront?.length) warn('missing-step', 'nose', 'Front nose is not clicked; the front has no nose taper.');
      if (!d.side.rearNoseSameAsFront && !d.side.noseRear?.length) {
        warn('missing-step', 'nose', 'Rear nose is not clicked; the rear has no nose taper.');
      }
    }
  }
  if (base) {
    // Untouched, or touched but not usable: keep the base noses.
    frontNose ??= base.sections[0].nose;
    rearNose ??= base.sections[base.sections.length - 1].nose;
  }

  // ---- Planes generated from the draft, per group and section.
  const draft = new Map<GroupKey, Bucket[]>();
  const bucket = (k: GroupKey, i: number) => {
    if (!draft.has(k)) draft.set(k, emptyBuckets(n));
    return draft.get(k)![i];
  };
  const colorOf = (name: LightName) =>
    base?.sections.flatMap((s) => s.lights).find((l) => l.name === name)?.color ?? DEFAULT_COLOR[name];
  const missingPlane = (message: string) => {
    if (!useBase) warn('missing-step', 'planes', message);
  };
  const x0 = lengths[0] / 2;
  const xL = -lengths[last] / 2;
  const rs = d.rearSameAsFront;

  if (!ff) {
    missingPlane('Front image is not calibrated; no front lamps, sign or fleet number.');
  } else {
    const g = d.front;
    if (g.headlight) {
      const r = endRect(ff, g.headlight);
      bucket('headlight', 0).lights.push(...lightPair('headlights', colorOf('headlights'), x0, r, 'front'));
      if (rs) bucket('headlight', last).lights.push(...lightPair('tail', colorOf('tail'), xL, r, 'rear'));
    } else missingPlane('Headlight rectangle is not drawn on the front image.');
    if (g.indicator) {
      const r = endRect(ff, g.indicator);
      bucket('indicator', 0).lights.push(...indicatorPair(colorOf('indicatorL'), x0, r));
      if (rs) bucket('indicator', last).lights.push(...lightPair('brake', colorOf('brake'), xL, r, 'rear'));
    } else missingPlane('Indicator rectangle is not drawn on the front image.');
    if (g.sign) {
      const r = endRect(ff, g.sign.rect);
      bucket('sign', 0).signs.push(endSign('front', x0, r.z, r, 'front', g.sign.cols, g.sign.rows));
      if (rs) bucket('sign', last).signs.push(endSign('rear', xL, -r.z, r, 'rear', g.sign.cols, g.sign.rows));
    } else missingPlane('Destination sign rectangle is not drawn on the front image.');
    if (g.fleet) {
      const r = endRect(ff, g.fleet);
      bucket('fleet', 0).fleetNumbers.push(endFleet(x0, r.z, r, 'front'));
      if (rs) bucket('fleet', last).fleetNumbers.push(endFleet(xL, -r.z, r, 'rear'));
    } else missingPlane('Fleet number rectangle is not drawn on the front image.');
  }

  if (!rs) {
    if (!rf) {
      missingPlane('Rear image is not calibrated; no rear lamps, sign or fleet number.');
    } else {
      // The rear frame already gives vehicle z (vehicle right appears on the image's right).
      const g = d.rear;
      if (g.headlight) bucket('rear:headlight', last).lights.push(...lightPair('tail', colorOf('tail'), xL, endRect(rf, g.headlight), 'rear'));
      else missingPlane('Tail light rectangle is not drawn on the rear image.');
      if (g.indicator) bucket('rear:indicator', last).lights.push(...lightPair('brake', colorOf('brake'), xL, endRect(rf, g.indicator), 'rear'));
      else missingPlane('Brake light rectangle is not drawn on the rear image.');
      if (g.sign) {
        const r = endRect(rf, g.sign.rect);
        bucket('rear:sign', last).signs.push(endSign('rear', xL, r.z, r, 'rear', g.sign.cols, g.sign.rows));
      } else missingPlane('Destination sign rectangle is not drawn on the rear image.');
      if (g.fleet) {
        const r = endRect(rf, g.fleet);
        bucket('rear:fleet', last).fleetNumbers.push(endFleet(xL, r.z, r, 'rear'));
      } else missingPlane('Fleet number rectangle is not drawn on the rear image.');
    }
  }

  // Section centres (vehicle x), front to rear.
  const centres: number[] = [];
  let front = L / 2;
  for (const len of lengths) {
    centres.push(front - len / 2);
    front -= len + jointGap;
  }
  if (sf && d.side.sideSign) {
    const r = sideRect(sf, d.side.sideSign.rect);
    let i = centres.findIndex((c, k) => Math.abs(r.x - c) <= lengths[k] / 2);
    if (i < 0) i = centres.reduce((best, c, k) => (Math.abs(r.x - c) < Math.abs(r.x - centres[best]) ? k : best), 0);
    const shown = d.side.shownSide;
    const sides = d.side.mirrorSides ? (['L', 'R'] as const) : ([shown] as const);
    for (const side of sides) {
      bucket('sideSign', i).signs.push({
        id: `side_${side}`,
        cols: d.side.sideSign.cols,
        rows: d.side.sideSign.rows,
        position: [r.x - centres[i], r.y, side === 'R' ? W / 2 : -W / 2],
        size: [r.w, r.h],
        side,
      });
    }
  } else missingPlane('Side sign rectangle is not drawn on the side image.');

  // Door lights are always regenerated from the (guided) doors.
  for (let i = 0; i < n; i++) bucket('door', i).lights.push(...doorLights(doorsOf(i), F, W, colorOf('door')));

  // ---- Assemble sections.
  const replaced = (k: GroupKey) => k === 'door' || (k !== 'other' && (!useBase || touched.has(k)));
  const sections: SectionDef[] = secs.map((s, i) => {
    const b = useBase ? base!.sections[i] : undefined;
    const draftFor = <K extends keyof Bucket>(key: K) => (k: GroupKey) => (draft.get(k)?.[i][key] ?? []) as Bucket[K];
    // A passed-through end plane keeps its offset from the end when the section length changed.
    const dLen = b ? lengths[i] - b.length : 0;
    const keep = <T extends PlaneDef>(p: T): T => {
      if (Math.abs(dLen) <= SAME || (p.side !== 'front' && p.side !== 'rear')) return p;
      const dx = p.side === 'front' ? dLen / 2 : -dLen / 2;
      return { ...p, position: [p.position[0] + dx, p.position[1], p.position[2]] };
    };
    const sec: SectionDef = {
      length: s.length,
      runningGear: s.bogieX.map((x) => ({ kind: 'bogie' as const, x })),
      doors: doorsOf(i),
      lights: assemble(b?.lights, (l) => lightGroup(l, rs), replaced, draftFor('lights'), LIGHT_ORDER, keep),
      signs: assemble(b?.signs, (x) => signGroup(x, rs), replaced, draftFor('signs'), SIGN_ORDER, keep),
      fleetNumbers: assemble(b?.fleetNumbers, (x) => fleetGroup(x, rs), replaced, draftFor('fleetNumbers'), FLEET_ORDER, keep),
    };
    const nose = i === 0 ? frontNose : i === last ? rearNose : undefined;
    if (nose) sec.nose = nose;
    if (s.pantographX !== undefined) sec.pantograph = { x: s.pantographX };
    return sec;
  });

  const type: VehicleType = structuredClone({
    ...(base ?? {}),
    schemaVersion: 1,
    id: d.id,
    name: d.name,
    specs: { length: L, width: W, floorHeight: F, height },
    crossSection,
    jointGap,
    sections,
  });

  // ---- Checks.
  const v = validateType(type);
  if (!v.ok) {
    for (const issue of v.issues) warn('validation', 'check', issue.path ? `${issue.path}: ${issue.message}` : issue.message);
  } else {
    try {
      for (const msg of buildRigWithReport(type).warnings) warn('rig', 'check', msg);
    } catch (e) {
      warn('rig', 'check', `Rig build failed: ${errText(e)}`);
    }
  }
  return { type, warnings, ok: v.ok };
}

/** The base outline, rescaled only when the width or height changed. */
function fit(cs: Vec2[], width: number, height: number): Vec2[] {
  const maxZ = Math.max(...cs.map((p) => p[0]));
  const maxY = Math.max(...cs.map((p) => p[1]));
  if (Math.abs(2 * maxZ - width) <= SAME && Math.abs(maxY - height) <= SAME) return cs;
  return normalise(cs, width, height);
}
