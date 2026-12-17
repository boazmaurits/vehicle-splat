import { gvb15g, validateType, type LightDef, type NoseDef, type VehicleType } from '@vs/vehicle-type';
import { describe, expect, it } from 'vitest';
import type { FrontCalib, SideCalib } from '../src/draft';
import { draftToType } from '../src/derive';
import { draftFromType, rearGuidesFromType } from '../src/inverse';
import { endFrame } from '../src/calibrate';
import { rearMirrorsFront } from '../src/planes';

const SIDE: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };
const SIDE_FLIPPED: SideCalib = { front: [2530, 966], rear: [52, 966], rail: [[400, 966], [2100, 966]] };
const SIDE_TILTED: SideCalib = { front: [52, 940], rear: [2530, 1030], rail: [[400, 966], [2100, 1028]] };
const FRONT: FrontCalib = { left: [200, 1000], right: [1400, 1000], rail: [[200, 1000], [1400, 1000]] };
const FRONT_TILTED: FrontCalib = { left: [210, 990], right: [1390, 1030], rail: [[200, 1000], [1400, 1041]] };
const IMAGES = { side: { key: 's', width: 2576, height: 1200, name: 'side.png' } };

const isDoor = (l: LightDef) => l.name === 'door';

/** Deep compare with a numeric tolerance. */
function expectClose(a: unknown, b: unknown, tol: number, path = '$'): void {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) > tol) throw new Error(`${path}: ${a} vs ${b}`);
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    expect(a.length, path).toBe(b.length);
    a.forEach((x, i) => expectClose(x, b[i], tol, `${path}[${i}]`));
    return;
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    expect(Object.keys(a).sort(), path).toEqual(Object.keys(b).sort());
    for (const k of Object.keys(a)) expectClose((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], tol, `${path}.${k}`);
    return;
  }
  expect(a, path).toEqual(b);
}

/** An unedited way-B round-trip reproduces the type exactly (guided fields snap to the base). */
function expectRoundTrip(t: VehicleType, side: SideCalib = SIDE, front: FrontCalib = FRONT) {
  const { type, warnings, ok } = draftToType(draftFromType(t, side, front, IMAGES));
  expect(warnings).toEqual([]);
  expect(ok).toBe(true);
  expect(type).toEqual(t);
  return type;
}

/** gvb15g with every default changed: id, name, length, width, floor height, tip widthScale, sign size. */
function variant(): VehicleType {
  const t = structuredClone(gvb15g);
  t.id = 'test-variant';
  t.name = 'Test variant';
  t.specs = { length: 31, width: 2.5, floorHeight: 0.35, height: 3.5 };
  t.sections[2].length += 1;
  t.crossSection = t.crossSection.map(([z, y]) => [(z * 2.5) / 2.4, (y * 3.5) / 3.6]);
  const nose: NoseDef = { length: 2.0, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 0.6, widthScale: 0.9, heightScale: 0.97 }, { t: 1, widthScale: 0.7, heightScale: 0.9 }] };
  t.sections[0].nose = nose;
  t.sections[4].nose = structuredClone(nose);
  for (const s of t.sections) {
    for (const d of s.doors) d.height = 2.1;
    for (const l of s.lights) {
      if (isDoor(l)) l.position = [l.position[0], 0.35 + 2.1 + 0.15, l.side === 'R' ? 1.25 : -1.25];
    }
    for (const g of s.signs) {
      if (g.side === 'front' || g.side === 'rear') Object.assign(g, { cols: 96, rows: 8 });
      else g.position = [g.position[0], g.position[1], g.side === 'R' ? 1.25 : -1.25];
    }
  }
  expect(validateType(t).ok).toBe(true);
  return t;
}

describe('draftFromType', () => {
  it('round-trip: draftToType(draftFromType(gvb15g, ...)) equals gvb15g within 1 mm on guided fields and exactly on passthrough fields', () => {
    expectRoundTrip(gvb15g);
  });

  it('round-trip works with front on the right of the side image', () => {
    expectRoundTrip(gvb15g, SIDE_FLIPPED);
  });

  it('round-trip works with tilted side and front images', () => {
    expectRoundTrip(gvb15g, SIDE_TILTED, FRONT_TILTED);
  });

  it('custom door lights (raised 5 cm) survive an unedited round-trip', () => {
    const t = structuredClone(gvb15g);
    for (const s of t.sections) for (const l of s.lights) if (isDoor(l)) l.position = [l.position[0], l.position[1] + 0.05, l.position[2]];
    expectRoundTrip(t);
    expectRoundTrip(t, SIDE_TILTED, FRONT_TILTED);
  });

  it('door lights are regenerated only for a section whose doors changed', () => {
    const t = structuredClone(gvb15g);
    for (const s of t.sections) for (const l of s.lights) if (isDoor(l)) l.position = [l.position[0], l.position[1] + 0.05, l.position[2]];
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    // Move door 1 (section 0) by 20 px; the other sections keep the base door lights.
    d.side.doors[0] = { ...d.side.doors[0], u0: d.side.doors[0].u0 + 20, u1: d.side.doors[0].u1 + 20 };
    const { type } = draftToType(d);
    const doorLights = (i: number, x: VehicleType) => x.sections[i].lights.filter(isDoor);
    for (const i of [1, 3, 4]) expect(doorLights(i, type)).toEqual(doorLights(i, t));
    const moved = doorLights(0, type);
    expect(moved).toHaveLength(2);
    expect(moved[0].position[0]).not.toBeCloseTo(doorLights(0, t)[0].position[0], 3);
    expect(moved[0].position[1]).toBeCloseTo(0.31 + 2.35 + 0.15, 9);
  });

  it('round-trip keeps non-default specs, id and name', () => {
    expectRoundTrip(variant());
    expectRoundTrip(variant(), SIDE_TILTED, FRONT_TILTED);
  });

  it('fills the draft: base, known values, calibrations, images and way-B defaults', () => {
    const t = variant();
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.base).toEqual(t);
    expect(d.base).not.toBe(t);
    expect([d.id, d.name]).toEqual(['test-variant', 'Test variant']);
    expect(d.known).toEqual({ length: 31, width: 2.5, floorHeight: 0.35 });
    expect(d.sideCalib).toEqual(SIDE);
    expect(d.frontCalib).toEqual(FRONT);
    expect(d.images).toEqual(IMAGES);
    expect(d.touched).toEqual({ outline: false, nose: false, planes: [] });
    // gvb15g's tail/brake lights are not mirrors of its headlights/indicators.
    expect(d.rearSameAsFront).toBe(false);
    expect(d.side.shownSide).toBe('R');
    expect(d.side.mirrorSides).toBe(true);
    expect(d.side.rearNoseSameAsFront).toBe(true);
    expect(d.side.widthScaleTip).toBe(0.7);
    expect(d.side.joints).toHaveLength(4);
    expect(d.side.doors).toHaveLength(4);
    expect(d.side.doors.every((x) => x.leavesOverride === undefined)).toBe(true);
    expect(d.side.bogies).toHaveLength(3);
    expect(d.side.pantograph).toBeDefined();
    expect(d.front.outline).toHaveLength(t.crossSection.length);
    expect(d.front.sign).toMatchObject({ cols: 96, rows: 8 });
    expect(d.side.sideSign).toMatchObject({ cols: 84, rows: 16 });
    expect(d.front.headlight && d.front.indicator && d.front.fleet).toBeTruthy();
    expect(d.rear).toEqual({});
  });

  it('re-deriving from the placed guides (all touched) reproduces outline, nose and front planes', () => {
    for (const [side, front] of [[SIDE, FRONT], [SIDE_TILTED, FRONT_TILTED]] as const) {
      const t = variant();
      // A distinct rear nose, to check both nose directions.
      t.sections[4].nose = { length: 1.8, stations: [{ t: 0, widthScale: 1, heightScale: 1 }, { t: 1, widthScale: 0.7, heightScale: 0.85 }] };
      const d = draftFromType(t, side, front, IMAGES);
      expect(d.side.rearNoseSameAsFront).toBe(false);
      d.touched = { outline: true, nose: true, planes: ['headlight', 'indicator', 'sign', 'fleet', 'sideSign'] };
      const { type, warnings, ok } = draftToType(d);
      expect(ok).toBe(true);
      expect(warnings).toEqual([]);
      expectClose(type.crossSection, t.crossSection, 1e-6);
      for (const i of [0, 4]) {
        const a = type.sections[i].nose!;
        const b = t.sections[i].nose!;
        expectClose(a.length, b.length, 1e-6);
        expectClose(a.stations.map((s) => [s.t, s.heightScale]), b.stations.map((s) => [s.t, s.heightScale]), 1e-6);
        expect(a.stations[a.stations.length - 1].widthScale).toBe(0.7);
      }
      // Front planes: y, z and size come back (x snaps to the section end).
      const yzs = (ps: { position: number[]; size: number[] }[]) => ps.map((p) => [p.position[1], p.position[2], ...p.size]);
      const s0 = type.sections[0];
      const b0 = t.sections[0];
      expectClose(yzs(s0.lights.filter((l) => !isDoor(l))), yzs(b0.lights.filter((l) => !isDoor(l))), 1e-6);
      expectClose(yzs(s0.signs), yzs(b0.signs), 1e-6);
      expectClose(yzs(s0.fleetNumbers), yzs(b0.fleetNumbers), 1e-6);
      expect(s0.signs.map((s) => [s.id, s.cols, s.rows])).toEqual([['front', 96, 8]]);
      expectClose(type.sections[2].signs, t.sections[2].signs, 1e-6);
    }
  });

  it('sets leavesOverride only where the width rule disagrees with the type', () => {
    const t = structuredClone(gvb15g);
    for (const dr of t.sections[1].doors) dr.leaves = 1; // 1.45 m single-leaf
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.side.doors.map((x) => x.leavesOverride)).toEqual([undefined, 1, undefined, undefined]);
    expectRoundTrip(t);
  });

  it('mirrorSides is false when a door has no twin on the other side', () => {
    const t = structuredClone(gvb15g);
    for (const s of t.sections) {
      s.doors = s.doors.filter((x) => x.side === 'R');
      s.lights = s.lights.filter((l) => !isDoor(l) || l.side === 'R');
    }
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.side.mirrorSides).toBe(false);
    expectRoundTrip(t);
  });

  it('a type without nose, pantograph, signs, fleet numbers or end lights gives no such guides', () => {
    const t = structuredClone(gvb15g);
    for (const s of t.sections) {
      delete s.nose;
      delete s.pantograph;
      s.signs = [];
      s.fleetNumbers = [];
      s.lights = s.lights.filter(isDoor);
    }
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.side.noseFront).toBeUndefined();
    expect(d.side.noseRear).toBeUndefined();
    expect(d.side.pantograph).toBeUndefined();
    expect(d.side.widthScaleTip).toBe(0.8);
    expect(d.side.sideSign).toBeUndefined();
    expect(d.front.headlight ?? d.front.indicator ?? d.front.sign ?? d.front.fleet).toBeUndefined();
    expectRoundTrip(t);
  });

  const oneSided = (t: VehicleType, keep: (i: number, side: 'L' | 'R') => boolean) => {
    t.sections.forEach((s, i) => {
      s.doors = s.doors.filter((x) => keep(i, x.side));
      s.lights = s.lights.filter((l) => !isDoor(l) || keep(i, l.side as 'L' | 'R'));
    });
    return t;
  };
  const doorIds = (t: VehicleType) => t.sections.map((s) => s.doors.map((x) => x.id));

  it('an L-only type round-trips with the default shown side (picks the side that has doors)', () => {
    const t = oneSided(structuredClone(gvb15g), (_, side) => side === 'L');
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.side.shownSide).toBe('L');
    expect(d.side.doors).toHaveLength(4);
    const type = expectRoundTrip(t);
    expect(doorIds(type)).toEqual(doorIds(t));
    expect(type.sections.flatMap((s) => s.doors)).toHaveLength(4);
  });

  it('a partly mirrored type round-trips: the base doors of the other side pass through', () => {
    const t = oneSided(structuredClone(gvb15g), (i, side) => i !== 1 || side === 'R');
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.side.shownSide).toBe('R');
    expect(d.side.mirrorSides).toBe(false);
    const type = expectRoundTrip(t);
    expect(type.sections.flatMap((s) => s.doors)).toHaveLength(7);
    expect(doorIds(type)).toEqual(doorIds(t));
  });

  it('door ids that do not follow the L1/R1 pattern are kept exactly', () => {
    const t = structuredClone(gvb15g);
    t.sections.forEach((s, i) => s.doors.forEach((x, k) => (x.id = `door-${i}-${'ab'[k]}`)));
    const type = expectRoundTrip(t);
    expect(doorIds(type)).toEqual(doorIds(t));
    const t2 = oneSided(structuredClone(t), (i, side) => i !== 1 || side === 'R');
    expect(doorIds(expectRoundTrip(t2))).toEqual(doorIds(t2));
  });

  it('doors within 1e-6 of each other count as mirror twins', () => {
    const t = structuredClone(gvb15g);
    t.sections[0].doors[0].x += 1e-9;
    t.sections[1].doors[0].width += 1e-9;
    expect(draftFromType(t, SIDE, FRONT, IMAGES).side.mirrorSides).toBe(true);
  });
});

const REAR: FrontCalib = { left: [300, 1100], right: [1500, 1100], rail: [[300, 1100], [1500, 1100]] };
const rearOf = (t: VehicleType) => {
  const s = t.sections[t.sections.length - 1];
  return { lights: s.lights.filter((l) => l.side === 'rear'), signs: s.signs.filter((g) => g.side === 'rear'), fleet: s.fleetNumbers.filter((p) => p.side === 'rear') };
};

/** gvb15g with the rear end an exact mirror of the front end (as the editor writes it with rearSameAsFront). */
function mirrored(): VehicleType {
  const t = structuredClone(gvb15g);
  const f = t.sections[0];
  const r = t.sections[4];
  const xL = -r.length / 2;
  const fl = (name: string) => f.lights.filter((l) => l.name === name);
  r.lights = [
    ...fl('headlights').map((l) => ({ ...l, name: 'tail' as const, color: '#ff1a1a', position: [xL, l.position[1], l.position[2]] as [number, number, number], side: 'rear' as const })),
    ...[...fl('indicatorL'), ...fl('indicatorR')].map((l) => ({ ...l, name: 'brake' as const, color: '#ff0000', position: [xL, l.position[1], l.position[2]] as [number, number, number], side: 'rear' as const })),
    ...r.lights.filter(isDoor),
  ];
  const fs = f.signs[0];
  r.signs = [{ ...fs, id: 'rear', position: [xL, fs.position[1], -fs.position[2]], side: 'rear' }];
  const ff = f.fleetNumbers[0];
  r.fleetNumbers = [{ ...ff, position: [xL, ff.position[1], -ff.position[2]], side: 'rear' }];
  expect(validateType(t).ok).toBe(true);
  return t;
}

describe('way B: rear planes', () => {
  it('rearMirrorsFront: false for gvb15g, true for an exact mirror', () => {
    expect(rearMirrorsFront(gvb15g)).toBe(false);
    expect(rearMirrorsFront(mirrored())).toBe(true);
    const t = mirrored();
    t.sections[4].signs[0].position[0] += 0.1; // inset like gvb15g's rear sign
    expect(rearMirrorsFront(t)).toBe(false);
    const t2 = mirrored();
    t2.sections[4].lights = t2.sections[4].lights.filter((l) => l.name !== 'tail');
    expect(rearMirrorsFront(t2)).toBe(false);
  });

  it('touching the headlight and sign on gvb15g leaves the rear lights and rear sign as in the base', () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, IMAGES);
    expect(d.rearSameAsFront).toBe(false);
    d.touched.planes = ['headlight', 'sign'];
    const { type, ok } = draftToType(d);
    expect(ok).toBe(true);
    expect(rearOf(type)).toEqual(rearOf(gvb15g));
    // The front headlights did come from the draft (x snaps to the section end).
    expect(type.sections[0].lights.find((l) => l.name === 'headlights')!.position[0]).toBeCloseTo(gvb15g.sections[0].length / 2, 9);
  });

  it('a mirrored type keeps rearSameAsFront and round-trips exactly', () => {
    const t = mirrored();
    const d = draftFromType(t, SIDE, FRONT, IMAGES);
    expect(d.rearSameAsFront).toBe(true);
    expectRoundTrip(t);
  });

  it('with a rear calibration, the rear guides are placed from the rear planes', () => {
    const d = draftFromType(gvb15g, SIDE, FRONT, IMAGES, undefined, REAR);
    expect(d.rearCalib).toEqual(REAR);
    expect(d.rear).toEqual(rearGuidesFromType(gvb15g, REAR));
    const rf = endFrame(REAR, 2.4, 'rear');
    const tail = rf.toVehicle(d.rear.headlight![0]);
    const tail2 = rf.toVehicle(d.rear.headlight![1]);
    expect(Math.abs(tail2.y - tail.y)).toBeCloseTo(0.12, 9);
    expect((tail.y + tail2.y) / 2).toBeCloseTo(0.9, 9);
    expect(d.rear.sign).toMatchObject({ cols: 112, rows: 16 });
    // Unedited, it still round-trips exactly; re-measured from the rear guides, y/z/size come back.
    expect(draftToType(d).type).toEqual(gvb15g);
    d.touched.planes = ['rear:headlight', 'rear:indicator', 'rear:sign', 'rear:fleet'];
    const r = rearOf(draftToType(d).type);
    const yzs = (ps: { position: number[]; size: number[] }[]) => ps.map((p) => [p.position[1], Math.abs(p.position[2]), ...p.size]);
    expectClose(yzs(r.lights), yzs(rearOf(gvb15g).lights), 1e-6);
    expectClose(yzs(r.signs), yzs(rearOf(gvb15g).signs), 1e-6);
    expectClose(yzs(r.fleet), yzs(rearOf(gvb15g).fleet), 1e-6);
  });
});
