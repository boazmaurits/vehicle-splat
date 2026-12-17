import { gvb15g, sectionOffsets, validateType, type LightDef, type VehicleType } from '@vs/vehicle-type';
import { describe, expect, it } from 'vitest';
import { endFrame, sideFrame } from '../src/calibrate';
import { DEFAULT_CROSS_SECTION, crossSectionFrom, noseFrom } from '../src/shape';
import { draftToType } from '../src/derive';
import { LIGHT_COLORS } from '../src/defaults';
import { gvb15gSideFixture } from './fixtures/gvb15g-side';
import { FRONT_CALIB, frontFrame, gvb15gExactSideDraft, withGvb15gEndClicks } from './fixtures/gvb15g-synthetic';

const near = (a: number, b: number, tol = 1e-9) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
const isDoor = (l: LightDef) => l.name === 'door';

/** Deep compare with a numeric tolerance. */
function expectClose(a: unknown, b: unknown, tol = 1e-6, path = '$'): void {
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

describe('crossSectionFrom', () => {
  const pts = [
    { z: 0.1, y: 0.2 }, { z: 1.0, y: 0.2 }, { z: 1.1, y: 0.5 }, { z: 1.1, y: 1.5 },
    { z: 1.1, y: 2.5 }, { z: 1.0, y: 3.0 }, { z: 0.7, y: 3.2 }, { z: 0.05, y: 3.3 },
  ];
  it('crossSectionFrom normalises to width/height exactly and mirrors on the z sign', () => {
    const cs = crossSectionFrom(pts, 2.4, 3.6);
    expect(cs).toHaveLength(8);
    expect(Math.max(...cs.map((p) => p[0]))).toBe(1.2);
    expect(Math.max(...cs.map((p) => p[1]))).toBe(3.6);
    expect(cs[0][0]).toBe(0);
    expect(cs[7][0]).toBe(0);
    expect(cs[0][1]).toBeLessThan(cs[7][1]);
    expect(crossSectionFrom(pts.map((p) => ({ z: -p.z, y: p.y })), 2.4, 3.6)).toEqual(cs);
    // clicked roof -> bottom gives the same path
    expect(crossSectionFrom([...pts].reverse(), 2.4, 3.6)).toEqual(cs);
  });

  it('throws with fewer than 8 points', () => {
    expect(() => crossSectionFrom(pts.slice(0, 7), 2.4, 3.6)).toThrow();
  });

  it('DEFAULT_CROSS_SECTION satisfies the width/height rule', () => {
    const cs = DEFAULT_CROSS_SECTION(2.65, 3.4, 0.35);
    expect(cs.length).toBeGreaterThanOrEqual(8);
    expect(Math.max(...cs.map((p) => p[0]))).toBe(2.65 / 2);
    expect(Math.max(...cs.map((p) => p[1]))).toBe(3.4);
    expect(cs.every((p) => p[0] >= 0)).toBe(true);
    expect(cs[0][0]).toBe(0);
    expect(cs[cs.length - 1]).toEqual([0, 3.4]);
  });
});

describe('noseFrom', () => {
  it('noseFrom gives heightScale 1 at t=0 and the clicked drop at the tip', () => {
    const floor = 0.31;
    const h = 3.6;
    const pts = [
      { x: 15, y: floor + 0.9 * (h - floor) },
      { x: 12.8, y: 3.0 },
      { x: 13.9, y: floor + 0.97 * (h - floor) },
    ];
    const n = noseFrom(pts, true, floor, h, 0.8);
    near(n.length, 2.2);
    expect(n.stations.map((s) => s.t)).toEqual([0, expect.closeTo(0.5, 9), 1]);
    expect(n.stations[0].heightScale).toBe(1);
    expect(n.stations[0].widthScale).toBe(1);
    near(n.stations[1].heightScale, 0.97);
    near(n.stations[2].heightScale, 0.9);
    near(n.stations[1].widthScale, 0.9);
    expect(n.stations[2].widthScale).toBe(0.8);
    // rear nose: tip at the most negative x
    const r = noseFrom(pts.map((p) => ({ x: -p.x, y: p.y })), false, floor, h, 0.8);
    expect(r).toEqual(n);
  });
});

describe('draftToType', () => {
  it('new draft with only side layout yields a valid type and missing-step warnings', () => {
    const { type, warnings, ok } = draftToType(gvb15gSideFixture());
    expect(ok).toBe(true);
    expect(validateType(type).ok).toBe(true);
    expect(type.id).toBe('gvb-15g');
    expect(type.sections).toHaveLength(5);
    near(type.specs.height, 3.6077, 0.001);
    expect(type.crossSection).toEqual(DEFAULT_CROSS_SECTION(2.4, type.specs.height, 0.31));
    expect(type.sections.every((s) => !s.nose)).toBe(true);
    expect(type.sections.flatMap((s) => [...s.signs, ...s.fleetNumbers])).toEqual([]);
    // door lights only: one per door
    const lights = type.sections.flatMap((s) => s.lights);
    expect(lights).toHaveLength(8);
    expect(lights.every((l) => l.name === 'door' && l.color === LIGHT_COLORS.door)).toBe(true);
    const missing = warnings.filter((w) => w.code === 'missing-step');
    expect(missing.length).toBeGreaterThanOrEqual(3);
    expect(missing.map((w) => w.step)).toEqual(expect.arrayContaining(['front', 'nose', 'planes']));
    expect(warnings.some((w) => w.code === 'validation' || w.code === 'rig')).toBe(false);
  });

  it('full draft (fixture + synthetic front clicks generated with endFrame.toPx from gvb15g) validates and builds without rig warnings', () => {
    const { type, warnings, ok } = draftToType(withGvb15gEndClicks(gvb15gSideFixture()));
    expect(ok).toBe(true);
    expect(warnings).toEqual([]);
    const s0 = type.sections[0];
    const sl = type.sections[4];
    const names = (ls: LightDef[]) => ls.map((l) => l.name);
    expect(names(s0.lights)).toEqual(['headlights', 'headlights', 'indicatorL', 'indicatorR', 'door', 'door']);
    expect(names(sl.lights)).toEqual(['tail', 'tail', 'brake', 'brake', 'door', 'door']);
    const hl = s0.lights.filter((l) => l.name === 'headlights');
    near(hl[0].position[0], s0.length / 2);
    near(hl[0].position[1], 0.8, 1e-6);
    near(hl[0].position[2], -0.8, 1e-6);
    near(hl[1].position[2], 0.8, 1e-6);
    expectClose(hl[0].size, [0.22, 0.14]);
    expect(hl[0].color).toBe(LIGHT_COLORS.headlight);
    expect(s0.lights[2].position[2]).toBeLessThan(0);
    expect(s0.lights[3].position[2]).toBeGreaterThan(0);
    const tail = sl.lights.filter((l) => l.name === 'tail');
    near(tail[0].position[0], -sl.length / 2);
    expect(tail[0].color).toBe(LIGHT_COLORS.tail);
    expect(sl.lights[2].color).toBe(LIGHT_COLORS.brake);
    expect(s0.signs.map((s) => [s.id, s.cols, s.rows, s.side])).toEqual([['front', 112, 16, 'front']]);
    expect(sl.signs.map((s) => [s.id, s.side])).toEqual([['rear', 'rear']]);
    expect(type.sections[2].signs.map((s) => [s.id, s.side])).toEqual([['side_L', 'L'], ['side_R', 'R']]);
    near(type.sections[2].signs[1].position[2], 1.2);
    near(type.sections[2].signs[0].position[2], -1.2);
    expect(s0.fleetNumbers).toHaveLength(1);
    expect(sl.fleetNumbers[0].side).toBe('rear');
    expect(s0.nose).toBeDefined();
    expect(sl.nose).toEqual(s0.nose);
    near(s0.nose!.length, 2.2, 1e-6);
    // door light above each door
    const dl = s0.lights.filter(isDoor);
    const dr = s0.doors;
    dl.forEach((l, k) => {
      near(l.position[0], dr[k].x);
      near(l.position[1], 0.31 + dr[k].height + 0.15);
      near(l.position[2], dr[k].side === 'R' ? 1.2 : -1.2);
      expect(l.side).toBe(dr[k].side);
    });
  });

  it('rearSameAsFront false reads the rear image', () => {
    const d = withGvb15gEndClicks(gvb15gSideFixture());
    d.rearSameAsFront = false;
    d.rearCalib = FRONT_CALIB;
    const rf = endFrame(FRONT_CALIB, 2.4, 'rear');
    const rect = (z: number, y: number, w: number, h: number) => [rf.toPx(z - w / 2, y - h / 2), rf.toPx(z + w / 2, y + h / 2)] as [[number, number], [number, number]];
    d.rear = { headlight: rect(0.7, 0.9, 0.16, 0.12), indicator: rect(-0.7, 1.1, 0.16, 0.12), fleet: rect(0.3, 1.3, 0.5, 0.2) };
    const { type, warnings, ok } = draftToType(d);
    expect(ok).toBe(true);
    const sl = type.sections[4];
    expect(sl.lights.map((l) => l.name)).toEqual(['tail', 'tail', 'brake', 'brake', 'door', 'door']);
    near(sl.lights[0].position[1], 0.9, 1e-6);
    near(sl.lights[1].position[2], 0.7, 1e-6);
    near(sl.fleetNumbers[0].position[2], 0.3, 1e-6);
    expect(sl.signs).toEqual([]);
    expect(warnings).toEqual([expect.objectContaining({ code: 'missing-step', step: 'planes' })]);
  });

  it('missing roof line uses height 3.4 and warns', () => {
    const d = gvb15gSideFixture();
    d.side.roofV = undefined;
    const { type, warnings, ok } = draftToType(d);
    expect(ok).toBe(true);
    expect(type.specs.height).toBe(3.4);
    expect(warnings).toContainEqual(expect.objectContaining({ code: 'missing-step', step: 'layout' }));
  });

  it('passthrough: draft with base gvb15g and untouched outline/nose/planes keeps those fields deep-equal to the base', () => {
    for (const d of [gvb15gExactSideDraft(), withGvb15gEndClicks(gvb15gExactSideDraft(), [[0, 0], [1, 0], [1, 1], [1, 2], [1, 3], [0.8, 3.2], [0.5, 3.5], [0, 3.6]])]) {
      d.base = gvb15g;
      const { type, warnings, ok } = draftToType(d);
      expect(ok).toBe(true);
      expect(warnings).toEqual([]);
      expect(type.crossSection).toEqual(gvb15g.crossSection);
      expect(type.sections.map((s) => s.nose)).toEqual(gvb15g.sections.map((s) => s.nose));
      type.sections.forEach((s, i) => {
        const b = gvb15g.sections[i];
        expect(s.signs).toEqual(b.signs);
        expect(s.fleetNumbers).toEqual(b.fleetNumbers);
        expect(s.lights.filter((l) => !isDoor(l))).toEqual(b.lights.filter((l) => !isDoor(l)));
        expectClose(s.lights.filter(isDoor), b.lights.filter(isDoor));
      });
      // the whole type is the base, up to float noise in the measured fields
      expectClose(type, gvb15g);
    }
  });

  it('passthrough with measured layout: valid, end planes keep their offset from the end', () => {
    const d = gvb15gSideFixture();
    d.base = gvb15g;
    const { type, warnings, ok } = draftToType(d);
    // height is guided (3.6077): the base outline no longer fits the schema, so it is rescaled (and says so)
    expect(warnings.filter((w) => w.code !== 'floor-mismatch')).toEqual([
      expect.objectContaining({ code: 'outline-rescaled', step: 'front' }),
    ]);
    expect(ok).toBe(true);
    near(Math.max(...type.crossSection.map((p) => p[1])), type.specs.height);
    near(Math.max(...type.crossSection.map((p) => p[0])), 1.2);
    const rs = type.sections[4].signs[0];
    const rb = gvb15g.sections[4].signs[0];
    near(rs.position[0] + type.sections[4].length / 2, rb.position[0] + gvb15g.sections[4].length / 2);
    const fs = type.sections[0].signs[0];
    const fb = gvb15g.sections[0].signs[0];
    near(type.sections[0].length / 2 - fs.position[0], gvb15g.sections[0].length / 2 - fb.position[0]);
    expect(fs.position.slice(1)).toEqual(fb.position.slice(1));
    expect(type.sections[2].signs).toEqual(gvb15g.sections[2].signs);
  });

  it('touched outline replaces only crossSection', () => {
    const outline: [number, number][] = [[0, 0.2], [1, 0.2], [1.1, 0.4], [1.1, 1.5], [1.1, 2.8], [1, 3.2], [0.6, 3.5], [0, 3.6]];
    const base = gvb15gExactSideDraft();
    base.base = gvb15g;
    const before = draftToType(withGvb15gEndClicks(structuredClone(base), outline)).type;
    const d = withGvb15gEndClicks(structuredClone(base), outline);
    d.touched.outline = true;
    const { type, ok } = draftToType(d);
    expect(ok).toBe(true);
    expect(type.crossSection).not.toEqual(gvb15g.crossSection);
    expectClose(type.crossSection, crossSectionFrom(outline.map(([z, y]) => ({ z, y })), 2.4, type.specs.height));
    expect({ ...type, crossSection: [] }).toEqual({ ...before, crossSection: [] });
  });

  it('touched headlight replaces only the headlight group, in place', () => {
    const d = withGvb15gEndClicks(gvb15gExactSideDraft());
    d.base = gvb15g;
    const f = frontFrame();
    d.front.headlight = [f.toPx(0.6, 0.7), f.toPx(0.9, 0.9)];
    d.touched.planes = ['headlight'];
    const { type, ok } = draftToType(d);
    expect(ok).toBe(true);
    const s0 = type.sections[0];
    expect(s0.lights.map((l) => l.name)).toEqual(gvb15g.sections[0].lights.map((l) => l.name));
    near(s0.lights[0].position[1], 0.8, 1e-6);
    near(s0.lights[1].position[2], 0.75, 1e-6);
    expectClose(s0.lights[0].size, [0.3, 0.2]);
    // tail follows the headlight rect (rearSameAsFront); brake untouched
    const sl = type.sections[4];
    near(sl.lights[1].position[2], 0.75, 1e-6);
    expect(sl.lights.filter((l) => l.name === 'brake')).toEqual(gvb15g.sections[4].lights.filter((l) => l.name === 'brake'));
    expect(s0.lights.slice(2, 4)).toEqual(gvb15g.sections[0].lights.slice(2, 4));
    expect(s0.signs).toEqual(gvb15g.sections[0].signs);
  });

  it('section count change drops base planes with a warning', () => {
    const d = withGvb15gEndClicks(gvb15gExactSideDraft());
    d.base = gvb15g;
    d.side.joints = d.side.joints.slice(0, 2);
    d.side.bogies = d.side.bogies.slice(0, 1);
    d.side.pantograph = undefined;
    d.side.doors = d.side.doors.slice(0, 2);
    d.side.sideSign = undefined;
    const { type, warnings } = draftToType(d);
    expect(type.sections).toHaveLength(3);
    expect(warnings).toContainEqual(expect.objectContaining({ code: 'missing-step', step: 'layout', message: expect.stringMatching(/section count/) }));
    expect(type.sections[0].signs.map((s) => s.id)).toEqual(['front']);
    expect(type.sections[2].signs.map((s) => s.id)).toEqual(['rear']);
    expect(type.sections.flatMap((s) => s.signs).some((s) => s.id.startsWith('side_'))).toBe(false);
  });

  it('roof-mismatch when the front roof differs by 5 cm', () => {
    const roofed = (dy: number): [number, number][] => gvb15g.crossSection.map(([z, y]) => [z, y === 3.6 ? y + dy : y]);
    const d = withGvb15gEndClicks(gvb15gExactSideDraft(), roofed(0.05));
    expect(draftToType(d).warnings).toContainEqual(expect.objectContaining({ code: 'roof-mismatch', step: 'front' }));
    const ok = withGvb15gEndClicks(gvb15gExactSideDraft(), roofed(0.01));
    expect(draftToType(ok).warnings.some((w) => w.code === 'roof-mismatch')).toBe(false);
  });

  it('invalid result reports validation warnings and ok=false', () => {
    const d = gvb15gSideFixture();
    d.side.doors = [{ u0: 2400, u1: 2550 }];
    const { warnings, ok } = draftToType(d);
    expect(ok).toBe(false);
    expect(warnings.some((w) => w.code === 'validation')).toBe(true);
  });

  it('exact synthetic draft without a base matches gvb15g layout fields', () => {
    const { type } = draftToType(gvb15gExactSideDraft());
    const t: VehicleType = type;
    expectClose(t.sections.map((s) => s.length), gvb15g.sections.map((s) => s.length));
    expectClose(t.jointGap, gvb15g.jointGap);
    expectClose(t.sections.map((s) => s.doors), gvb15g.sections.map((s) => s.doors));
    expectClose(sectionOffsets(t), sectionOffsets(gvb15g));
  });

  it('base outline is kept unchanged when the derived height is within the schema tolerance (1 mm)', () => {
    const d = gvb15gExactSideDraft();
    d.base = gvb15g;
    const f = sideFrame(d.sideCalib!, 30);
    d.side.roofV = f.toPx(0, 3.6005)[1];
    const { type, warnings, ok } = draftToType(d);
    near(type.specs.height, 3.6005, 1e-9);
    expect(type.crossSection).toEqual(gvb15g.crossSection);
    expect(warnings).toEqual([]);
    expect(ok).toBe(true);
  });

  it('touched sign groups reuse the base sign ids and cols/rows per side', () => {
    const base = structuredClone(gvb15g);
    const rename = (side: string, id: string, cols: number, rows: number) => {
      for (const s of base.sections) for (const g of s.signs) if (g.side === side) Object.assign(g, { id, cols, rows });
    };
    rename('front', 'dest-front', 96, 8);
    rename('rear', 'dest-rear', 80, 12);
    rename('L', 'line-left', 60, 10);
    rename('R', 'line-right', 64, 11);
    const d = withGvb15gEndClicks(gvb15gExactSideDraft());
    d.base = base;
    d.touched.planes = ['sign', 'sideSign'];
    const { type, warnings, ok } = draftToType(d);
    expect(ok).toBe(true);
    expect(warnings).toEqual([]);
    const ids = (i: number) => type.sections[i].signs.map((s) => [s.id, s.cols, s.rows, s.side]);
    expect(ids(0)).toEqual([['dest-front', 96, 8, 'front']]);
    expect(ids(4)).toEqual([['dest-rear', 80, 12, 'rear']]);
    expect(ids(2)).toEqual([['line-left', 60, 10, 'L'], ['line-right', 64, 11, 'R']]);
  });

  it('a touched group without draft planes falls back to the base group with a missing-step warning', () => {
    const d = withGvb15gEndClicks(gvb15gExactSideDraft());
    d.base = gvb15g;
    d.front.fleet = undefined;
    d.side.sideSign = undefined;
    d.touched.planes = ['fleet', 'sideSign'];
    const { type, warnings, ok } = draftToType(d);
    expect(ok).toBe(true);
    type.sections.forEach((s, i) => {
      expect(s.fleetNumbers).toEqual(gvb15g.sections[i].fleetNumbers);
      expect(s.signs).toEqual(gvb15g.sections[i].signs);
    });
    expect(warnings).toHaveLength(2);
    expect(warnings.every((w) => w.code === 'missing-step' && w.step === 'planes')).toBe(true);
  });

  it('touched groups fall back to the base when the front image is not calibrated', () => {
    const d = gvb15gExactSideDraft();
    d.base = gvb15g;
    d.touched.planes = ['headlight'];
    const { type, warnings, ok } = draftToType(d);
    expect(ok).toBe(true);
    type.sections.forEach((s, i) => expect(s.lights.filter((l) => !isDoor(l))).toEqual(gvb15g.sections[i].lights.filter((l) => !isDoor(l))));
    expect(warnings).toEqual([expect.objectContaining({ code: 'missing-step', step: 'planes' })]);
  });

  it('mirrorSides false with a changed section count warns about the dropped other-side doors', () => {
    const d = gvb15gExactSideDraft();
    d.base = gvb15g;
    d.side.mirrorSides = false;
    d.side.joints = d.side.joints.slice(0, 2);
    d.side.bogies = d.side.bogies.slice(0, 1);
    d.side.pantograph = undefined;
    d.side.doors = d.side.doors.slice(0, 2);
    const { type, warnings } = draftToType(d);
    expect(type.sections.flatMap((s) => s.doors.map((x) => x.side))).toEqual(['R', 'R']);
    expect(warnings).toContainEqual(
      expect.objectContaining({ code: 'missing-step', step: 'layout', message: expect.stringMatching(/L1, L2, L3, L4/) }),
    );
  });

  it('with a base and matching sections, door ids come from the base by section, side and order', () => {
    const base = structuredClone(gvb15g);
    base.sections.forEach((s, i) => s.doors.forEach((x) => (x.id = `d${i}${x.side}`)));
    const d = gvb15gExactSideDraft();
    d.base = base;
    const { type } = draftToType(d);
    expect(type.sections.map((s) => s.doors.map((x) => x.id))).toEqual(base.sections.map((s) => s.doors.map((x) => x.id)));
    // without a base: generated ids
    expect(draftToType(gvb15gExactSideDraft()).type.sections[0].doors.map((x) => x.id)).toEqual(['L1', 'R1']);
  });

  it('passed-through other-side doors take the measured door height, or keep the base height without a door top', () => {
    const base = structuredClone(gvb15g);
    base.sections[1].doors = base.sections[1].doors.filter((x) => x.side === 'R');
    const d = gvb15gExactSideDraft();
    d.base = base;
    d.side.mirrorSides = false;
    d.side.doorTopV = sideFrame(d.sideCalib!, 30).toPx(0, 0.31 + 2.2)[1];
    const all = draftToType(d).type.sections.flatMap((s) => s.doors);
    expect(all).toHaveLength(7);
    all.forEach((x) => near(x.height, 2.2, 1e-9));
    d.side.doorTopV = undefined;
    const kept = draftToType(d).type.sections.flatMap((s) => s.doors);
    expect(kept.filter((x) => x.side === 'L').map((x) => x.height)).toEqual([2.35, 2.35, 2.35]);
  });

  it('door ids stay unique: a generated id that clashes with a reused base id gets the next free one', () => {
    const d = gvb15gExactSideDraft();
    d.base = gvb15g;
    // An extra door in section 0, behind the existing one: the base has no match for it.
    const f = sideFrame(d.sideCalib!, 30);
    const off0 = 15 - gvb15g.sections[0].length / 2;
    d.side.doors.push({ u0: f.toPx(off0 - 2.05, 0)[0], u1: f.toPx(off0 - 2.95, 0)[0] });
    const { type, ok } = draftToType(d);
    expect(ok).toBe(true);
    const ids = type.sections.flatMap((s) => s.doors.map((x) => x.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(type.sections[0].doors.map((x) => x.id)).toEqual(['L1', 'R1', 'L5', 'R5']);
    expect(type.sections[1].doors.map((x) => x.id)).toEqual(['L2', 'R2']);
  });
});
