import { buildRigWithReport, halfWidthAt } from '@vs/rig-builder';
import {
  DETAIL_TOL,
  validateType,
  type DetailSilhouette,
  type EndSilhouette,
  type DetailPartDef,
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
import { STAGE_TEMPLATE, skeletonKey, type DetailDraft } from './detailDraft';
import type { Px, TypeDraft } from './draft';
import { rigIssue, validationIssue } from './issues';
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
/** The schema's width/height tolerance for the cross-section. */
const SCHEMA_EPS = 0.001;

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
  // With a base, a measured value within float noise of the base value is the base value, so an
  // unedited way-B draft reproduces its type exactly.
  const snap = (v: number, b: number | undefined): number => (b !== undefined && Math.abs(v - b) <= SAME ? b : v);
  const snapBase = fromLayout && !!base && base.sections.length === secs.length;
  if (snapBase) {
    jointGap = snap(jointGap, base!.jointGap);
    secs = secs.map((s, i) => {
      const b = base!.sections[i];
      const bogieX = s.bogieX.length === b.runningGear.length ? s.bogieX.map((x, k) => snap(x, b.runningGear[k].x)) : s.bogieX;
      return {
        ...s,
        length: snap(s.length, b.length),
        bogieX,
        ...(s.pantographX !== undefined ? { pantographX: snap(s.pantographX, b.pantograph?.x) } : {}),
      };
    });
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
  height = snap(height, base?.specs.height);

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
  if (fromLayout && base) {
    // Door ids are not guided: reuse the base id for the same section, side and front-to-rear
    // order. The side image shows one side; without mirroring, the other side's base doors pass
    // through, taking the guided door height (only when the sections still match).
    const sameSections = base.sections.length === n;
    const other = d.side.shownSide === 'R' ? 'L' : 'R';
    const byX = (a: DoorDef, b: DoorDef) => b.x - a.x;
    const keepOther = !d.side.mirrorSides;
    if (keepOther && !sameSections) {
      const dropped = base.sections.flatMap((s) => s.doors.filter((x) => x.side === other).map((x) => x.id));
      if (dropped.length) {
        warn('missing-step', 'layout', `The base type's ${other}-side doors (${dropped.join(', ')}) were dropped because the section count changed.`);
      }
    }
    if (sameSections) {
      // The other side's doors follow the guided door height when a door top was measured.
      const hOther = layout.doorHeight !== undefined && layout.doorHeight > 0 ? layout.doorHeight : undefined;
      const generated = new Set<DoorDef>();
      const all = secs.map((_, i) => {
        const ds = doorsOf(i);
        const bd = base.sections[i].doors;
        const out = new Map<DoorDef, DoorDef>(ds.map((x) => [x, x]));
        for (const side of ['L', 'R'] as const) {
          const bs = bd.filter((x) => x.side === side).sort(byX);
          ds.filter((x) => x.side === side).sort(byX).forEach((x, k) => {
            if (bs[k]) out.set(x, { ...x, id: bs[k].id });
            else generated.add(x);
          });
        }
        const mine = ds.map((x) => out.get(x)!);
        if (!keepOther) return mine;
        const passed = bd.filter((x) => x.side === other).map((x) => (hOther === undefined ? x : { ...x, height: hOther }));
        // Merge front to rear, L before R at the same x (within float noise; the layout's order).
        const side = (x: DoorDef) => (x.side === 'L' ? 0 : 1);
        return [...mine, ...passed].sort((a, b) => (Math.abs(a.x - b.x) > SAME ? b.x - a.x : side(a) - side(b)));
      });
      // Unique ids: a generated id that clashes with a reused or passed-through one gets the
      // next free id for its side.
      const used = new Set(all.flat().filter((x) => !generated.has(x)).map((x) => x.id));
      const fixed = all.map((ds) =>
        ds.map((x) => {
          if (!generated.has(x)) return x;
          let id = x.id;
          for (let k = 1; used.has(id); k++) id = `${x.side}${k}`;
          used.add(id);
          return id === x.id ? x : { ...x, id };
        }),
      );
      doorsOf = (i) => fixed[i];
    }
  }
  if (snapBase) {
    // Doors are matched to the base door with the same section, side and id.
    const unsnapped = doorsOf;
    const snapped = secs.map((_, i) =>
      unsnapped(i).map((dr) => {
        const b = base!.sections[i].doors.find((x) => x.id === dr.id && x.side === dr.side);
        return b ? { ...dr, x: snap(dr.x, b.x), width: snap(dr.width, b.width), height: snap(dr.height, b.height) } : dr;
      }),
    );
    doorsOf = (i) => snapped[i];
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
    if (base) {
      const fitted = fit(base.crossSection, W, height);
      crossSection = fitted.cs;
      if (fitted.rescaled) {
        warn('outline-rescaled', 'front', `The base cross-section was rescaled to the measured width ${W} m and height ${height.toFixed(3)} m.`);
      }
    } else {
      crossSection = DEFAULT_CROSS_SECTION(W, height, F);
      if (!outlineV) warn('missing-step', 'front', 'Outline is not clicked on the front image; using a default box cross-section.');
    }
  }
  if (outlineV && layout.height !== undefined) {
    const roof = Math.max(...outlineV.map((p) => p.y));
    if (Math.abs(roof - layout.height) > WARN_TOL) {
      warn(
        'roof-mismatch',
        'front',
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
  // With a base, a regenerated sign keeps the base sign's id and dot resolution for its side.
  const signMeta = (side: PlaneDef['side'], g: { cols: number; rows: number }, id: string = side) => {
    const b = base?.sections.flatMap((s) => s.signs).find((s) => s.side === side);
    return b ? { id: b.id, cols: b.cols, rows: b.rows } : { id, cols: g.cols, rows: g.rows };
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
      const fm = signMeta('front', g.sign);
      bucket('sign', 0).signs.push(endSign(fm.id, x0, r.z, r, 'front', fm.cols, fm.rows));
      if (rs) {
        const rm = signMeta('rear', g.sign);
        bucket('sign', last).signs.push(endSign(rm.id, xL, -r.z, r, 'rear', rm.cols, rm.rows));
      }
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
        const rm = signMeta('rear', g.sign);
        bucket('rear:sign', last).signs.push(endSign(rm.id, xL, r.z, r, 'rear', rm.cols, rm.rows));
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
      const m = signMeta(side, d.side.sideSign, `side_${side}`);
      bucket('sideSign', i).signs.push({
        id: m.id,
        cols: m.cols,
        rows: m.rows,
        position: [r.x - centres[i], r.y, side === 'R' ? W / 2 : -W / 2],
        size: [r.w, r.h],
        side,
      });
    }
  } else missingPlane('Side sign rectangle is not drawn on the side image.');

  // Door lights: generated from the (guided) doors. With a base, a section whose doors equal the
  // base doors keeps the base door lights (they may be custom).
  for (let i = 0; i < n; i++) bucket('door', i).lights.push(...doorLights(doorsOf(i), F, W, colorOf('door')));
  const regenDoorLights = secs.map((_, i) => !useBase || !sameDoors(doorsOf(i), base!.sections[i].doors));

  // ---- Assemble sections.
  // A touched group that produced no planes (rectangle not drawn, image not calibrated) keeps
  // the base group rather than dropping it.
  const groups: GroupKey[] = ['headlight', 'indicator', 'sign', 'fleet', 'sideSign'];
  if (!rs) groups.push('rear:headlight', 'rear:indicator', 'rear:sign', 'rear:fleet');
  const fromDraft = new Set<GroupKey>();
  for (const k of groups) {
    if (!useBase) fromDraft.add(k);
    else if (touched.has(k)) {
      if (draft.has(k)) fromDraft.add(k);
      else warn('missing-step', 'planes', `${GROUP_LABEL[k]} was edited but has nothing to measure from; the base type's planes are kept.`);
    }
  }
  const sections: SectionDef[] = secs.map((s, i) => {
    const b = useBase ? base!.sections[i] : undefined;
    const replaced = (k: GroupKey) => (k === 'door' ? regenDoorLights[i] : fromDraft.has(k));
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

  // ---- Detail: the last frozen value of every stage (in-progress curves never reach the type).
  if (d.detail) applyDetail(d.detail, type, base, warn);

  // ---- Checks. A detail shape that no longer fits a changed skeleton is left out of the type (the draft keeps it, and
  // Detail shape opens its stages as "needs check"), so the skeleton change never locks the type editor.
  let v = validateType(type);
  let detailLeftOut = false;
  if (!v.ok && type.detail) {
    const { detail: _, ...without } = type;
    const w = validateType(without);
    if (w.ok) {
      delete type.detail;
      v = w;
      detailLeftOut = true;
      warn('detail-skeleton-changed', 'check', 'The detail shape no longer fits the skeleton (sizes, sections, doors or cross-section) and is left out of the type until its stages are checked again in Detail shape; the detail work is kept.');
    }
  }
  if (d.detail && !detailLeftOut && d.detail.skeletonKey !== skeletonKey(type)) {
    warn('detail-skeleton-changed', 'check', 'The skeleton (sizes, sections, doors or cross-section) changed since the detail shape was traced; check every detail stage.');
  }
  let ok = v.ok;
  if (!v.ok) {
    for (const issue of v.issues) warnings.push(validationIssue(issue.path, issue.message));
  } else {
    try {
      for (const msg of buildRigWithReport(type).warnings) warnings.push(rigIssue(msg));
    } catch (e) {
      warn('rig', 'check', `The 3D rig could not be built from this type. (${errText(e)})`);
      ok = false;
    }
  }
  return { type, warnings, ok };
}

/**
 * Whether `draftToType` gives the same result for both drafts, judged by reference (reducers keep unchanged parts):
 * every draft field but `detail` is the same, and of the detail only what derive reads is — the skeleton key and each
 * stage's presence, `needsCheck` and last frozen value. Detail photos, traced curves, params and status never reach
 * the type, so calibrating or tracing does not re-derive (and rebuild) the rig.
 */
export function sameForDerive(a: TypeDraft, b: TypeDraft): boolean {
  if (a === b) return true;
  const ra = a as unknown as Record<string, unknown>, rb = b as unknown as Record<string, unknown>;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (k !== 'detail' && ra[k] !== rb[k]) return false;
  const da = a.detail, db = b.detail;
  if (!da || !db) return da === db;
  if (da.skeletonKey !== db.skeletonKey) return false;
  return STAGE_TEMPLATE.every((id) => {
    const sa = da.stages[id], sb = db.stages[id];
    return !sa || !sb ? sa === sb : sa.needsCheck === sb.needsCheck && sa.frozen === sb.frozen;
  });
}

const GROUP_LABEL: Record<GroupKey, string> = {
  headlight: 'Headlight rectangle',
  indicator: 'Indicator rectangle',
  sign: 'Destination sign rectangle',
  fleet: 'Fleet number rectangle',
  'rear:headlight': 'Tail light rectangle',
  'rear:indicator': 'Brake light rectangle',
  'rear:sign': 'Rear destination sign rectangle',
  'rear:fleet': 'Rear fleet number rectangle',
  sideSign: 'Side sign rectangle',
  door: 'Door lights',
  other: 'Other planes',
};

/** Same doors (by side and id) within float noise. */
function sameDoors(a: DoorDef[], b: DoorDef[]): boolean {
  if (a.length !== b.length) return false;
  const near = (p: number, q: number) => Math.abs(p - q) <= SAME;
  return a.every((x) => {
    const y = b.find((o) => o.id === x.id && o.side === x.side);
    return !!y && y.leaves === x.leaves && near(x.x, y.x) && near(x.width, y.width) && near(x.height, y.height);
  });
}

/**
 * The base outline, kept unchanged while it still passes the schema for this width and height
 * (the same check as validation); otherwise rescaled to them.
 */
function fit(cs: Vec2[], width: number, height: number): { cs: Vec2[]; rescaled: boolean } {
  const maxZ = Math.max(...cs.map((p) => p[0]));
  const maxY = Math.max(...cs.map((p) => p[1]));
  if (Math.abs(2 * maxZ - width) <= SCHEMA_EPS && Math.abs(maxY - height) <= SCHEMA_EPS) return { cs, rescaled: false };
  return { cs: normalise(cs, width, height), rescaled: true };
}

/**
 * Puts the frozen stages into `type.detail`: the silhouette and the parts of every stage that has a frozen value,
 * whatever its status (an unfrozen stage keeps its last frozen value). Parts keep the base's order (by id), the rest
 * follow in stage order. Without stages, `base.detail` (already on `type`) passes through. Warns about stages that
 * need a check, and pins the silhouette's end values to the current cross-section (`repinSilhouette`).
 */
function applyDetail(det: DetailDraft, type: VehicleType, base: VehicleType | undefined, warn: (code: Warning['code'], step: Warning['step'], message: string) => void): void {
  const stages = STAGE_TEMPLATE.flatMap((id) => {
    const st = det.stages[id];
    return st ? [{ id, st }] : [];
  });
  if (stages.length > 0) {
    const silhouette = stages.find((s) => s.st.frozen?.silhouette)?.st.frozen?.silhouette;
    const parts: DetailPartDef[] = stages.flatMap((s) => s.st.frozen?.parts ?? []);
    const baseOrder = (base?.detail?.parts ?? []).map((p) => p.id);
    const rank = (p: DetailPartDef) => {
      const k = baseOrder.indexOf(p.id);
      return k < 0 ? baseOrder.length : k;
    };
    const ordered = parts.map((p, k) => ({ p, k })).sort((a, b) => rank(a.p) - rank(b.p) || a.k - b.k).map((x) => x.p);
    if (silhouette || ordered.length) type.detail = structuredClone({ ...(silhouette ? { silhouette } : {}), parts: ordered });
    else delete type.detail;
    for (const { id, st } of stages) {
      if (st.needsCheck && st.frozen) {
        warn('detail-needs-check', 'check', `The detail stage '${id}' needs a check: an earlier stage or the skeleton changed after it was frozen.`);
      }
    }
  }
  if (type.detail?.silhouette) type.detail.silhouette = repinSilhouette(type.detail.silhouette, type.crossSection);
}

/**
 * The silhouette's values at start moved onto the current cross-section, as the solver pins them (roof and bottom of
 * the side profile, the half-width of every plan curve at its height), where they are off by more than DETAIL_TOL. So a
 * skeleton change keeps the frozen silhouette valid where it can; everything else is left as frozen.
 */
function repinSilhouette(sil: DetailSilhouette, cs: Vec2[]): DetailSilhouette {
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
