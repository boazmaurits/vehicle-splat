import { gvb15g } from '@vs/vehicle-type';
import { describe, expect, it } from 'vitest';
import { deriveLayout } from '../src/layout';
import { newDraft, type Px, type TypeDraft } from '../src/draft';
import { gvb15gSideFixture } from './fixtures/gvb15g-side';

const near = (a: number, b: number, tol = 0.005) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('deriveLayout', () => {
  it('fixture derivation is exact', () => {
    const { layout } = deriveLayout(gvb15gSideFixture());
    near(layout.jointGap, 0.6386);
    [7.0581, 4.8184, 3.632, 4.7942, 7.1429].forEach((l, i) => near(layout.sections[i].length, l));
    const door = (i: number, k: number) => layout.sections[i].doors.filter((d) => d.side === 'R')[k];
    near(door(0, 0).x, 0.4964); near(door(0, 0).width, 0.908); expect(door(0, 0).leaves).toBe(1);
    near(door(1, 0).x, -1.1985); near(door(1, 0).width, 1.477); expect(door(1, 0).leaves).toBe(2);
    near(door(3, 0).x, 1.2228); near(door(3, 0).width, 1.477); expect(door(3, 0).leaves).toBe(2);
    near(door(4, 0).x, -0.4661); near(door(4, 0).width, 0.8838); expect(door(4, 0).leaves).toBe(1);
    near(layout.sections[0].bogieX[0], -1.592);
    near(layout.sections[2].bogieX[0], 0.0726);
    near(layout.sections[4].bogieX[0], 1.816);
    near(layout.sections[2].pantographX!, 0.0);
    near(layout.height!, 3.6077);
    near(layout.doorHeight!, 2.4576);
    near(layout.floorMeasured!, 0.3148);
  });

  it('fixture matches gvb15g structurally', () => {
    const { layout } = deriveLayout(gvb15gSideFixture());
    expect(layout.sections).toHaveLength(5);
    layout.sections.forEach((s, i) => {
      const ref = gvb15g.sections[i];
      for (const side of ['L', 'R'] as const) {
        const a = s.doors.filter((d) => d.side === side);
        const b = ref.doors.filter((d) => d.side === side);
        expect(a.length).toBe(b.length);
        a.forEach((d, k) => {
          expect(d.leaves).toBe(b[k].leaves);
          near(d.x, b[k].x, 0.25);
          near(d.width, b[k].width, 0.25);
        });
      }
      expect(s.bogieX.length > 0).toBe(ref.runningGear.length > 0);
      s.bogieX.forEach((x, k) => near(x, ref.runningGear[k].x, 0.25));
      expect(s.pantographX !== undefined).toBe(ref.pantograph !== undefined);
    });
  });

  it('fixture door ids are L1..L4 and R1..R4', () => {
    const { layout } = deriveLayout(gvb15gSideFixture());
    const ids = layout.sections.flatMap((s) => s.doors.map((d) => d.id));
    expect(ids).toEqual(['L1', 'R1', 'L2', 'R2', 'L3', 'R3', 'L4', 'R4']);
  });

  it('derive normalises reversed edges and unsorted joints', () => {
    const a = deriveLayout(gvb15gSideFixture());
    const d = gvb15gSideFixture();
    d.side.joints = [...d.side.joints].reverse().map(([p, q]) => [q, p] as [number, number]);
    d.side.doors = d.side.doors.map((g) => ({ ...g, u0: g.u1, u1: g.u0 })).reverse();
    expect(deriveLayout(d)).toEqual(a);
  });

  it('total length is exact', () => {
    const { layout } = deriveLayout(gvb15gSideFixture());
    const total = layout.sections.reduce((t, s) => t + s.length, 0) + layout.jointGap * 4;
    expect(Math.abs(total - 30)).toBeLessThan(1e-6);
  });

  it('warns floor-mismatch when the floor line is 5 cm off', () => {
    const d = gvb15gSideFixture();
    d.side.floorV = 936;
    expect(deriveLayout(d).warnings.some((w) => w.code === 'floor-mismatch')).toBe(true);
    expect(deriveLayout(gvb15gSideFixture()).warnings.some((w) => w.code === 'floor-mismatch')).toBe(false);
  });

  it('bogie in a bellows gap gives bogie-under-joint and is dropped', () => {
    const d = gvb15gSideFixture();
    d.side.bogies = [660, 1282, 2085];
    const { layout, warnings } = deriveLayout(d);
    expect(warnings.some((w) => w.code === 'bogie-under-joint')).toBe(true);
    expect(layout.sections.flatMap((s) => s.bogieX)).toHaveLength(2);
  });

  it('warns gap-spread when gaps differ from the mean', () => {
    const d = gvb15gSideFixture();
    d.side.joints[0] = [635, 760];
    expect(deriveLayout(d).warnings.some((w) => w.code === 'gap-spread')).toBe(true);
  });

  it('missing v-guides leave fields undefined', () => {
    const d = gvb15gSideFixture();
    d.side.floorV = undefined; d.side.roofV = undefined; d.side.doorTopV = undefined;
    const { layout } = deriveLayout(d);
    expect(layout.height).toBeUndefined();
    expect(layout.doorHeight).toBeUndefined();
    expect(layout.floorMeasured).toBeUndefined();
  });

  it('without side calibration returns empty layout and missing-step', () => {
    const { layout, warnings } = deriveLayout(newDraft('x', 'X'));
    expect(layout.sections).toEqual([]);
    expect(warnings).toEqual([expect.objectContaining({ code: 'missing-step', step: 'side' })]);
  });

  it('mirrorSides false yields only the shown side', () => {
    const d = gvb15gSideFixture();
    d.side.mirrorSides = false;
    const ids = deriveLayout(d).layout.sections.flatMap((s) => s.doors.map((x) => x.id));
    expect(ids).toEqual(['R1', 'R2', 'R3', 'R4']);
  });

  it('leavesOverride forces leaves', () => {
    const d = gvb15gSideFixture();
    d.side.doors[0] = { ...d.side.doors[0], leavesOverride: 2 }; // ~0.9 m single
    d.side.doors[1] = { ...d.side.doors[1], leavesOverride: 1 }; // ~1.48 m double
    // a 1.0 m door (83 px at ~0.0121 m/px) forced to 2
    d.side.doors[2] = { u0: 1528, u1: 1611, leavesOverride: 2 };
    const { layout } = deriveLayout(d);
    const r = layout.sections.flatMap((s) => s.doors.filter((x) => x.side === 'R'));
    expect(r.map((x) => x.leaves)).toEqual([2, 1, 2, 1]);
    near(r[2].width, 1.0, 0.02);
    near(r[1].width, 1.477);
  });

  it('front-on-right flipped fixture yields the same layout', () => {
    const W = 2576;
    const ref = deriveLayout(gvb15gSideFixture());
    const fu = (u: number) => W - u;
    const fp = (p: Px): Px => [W - p[0], p[1]];
    for (const railOrder of ['as-is', 'reversed'] as const) {
      const d: TypeDraft = gvb15gSideFixture();
      const c = d.sideCalib!;
      const rail: [Px, Px] = [fp(c.rail[0]), fp(c.rail[1])];
      d.sideCalib = { front: fp(c.front), rear: fp(c.rear), rail: railOrder === 'as-is' ? rail : [rail[1], rail[0]] };
      d.side.joints = d.side.joints.map(([a, b]) => [fu(a), fu(b)] as [number, number]);
      d.side.doors = d.side.doors.map((g) => ({ ...g, u0: fu(g.u0), u1: fu(g.u1) }));
      d.side.bogies = d.side.bogies.map(fu);
      d.side.pantograph = fu(d.side.pantograph!);
      const got = deriveLayout(d);
      expect(got.warnings).toEqual(ref.warnings);
      const a = got.layout;
      const b = ref.layout;
      near(a.jointGap, b.jointGap, 1e-9);
      near(a.height!, b.height!, 1e-9);
      near(a.doorHeight!, b.doorHeight!, 1e-9);
      near(a.floorMeasured!, b.floorMeasured!, 1e-9);
      expect(a.sections).toHaveLength(b.sections.length);
      a.sections.forEach((s, i) => {
        const t = b.sections[i];
        near(s.length, t.length, 1e-9);
        expect(s.doors.map((x) => [x.id, x.side, x.leaves])).toEqual(t.doors.map((x) => [x.id, x.side, x.leaves]));
        s.doors.forEach((x, k) => { near(x.x, t.doors[k].x, 1e-9); near(x.width, t.doors[k].width, 1e-9); });
        expect(s.bogieX).toHaveLength(t.bogieX.length);
        s.bogieX.forEach((x, k) => near(x, t.bogieX[k], 1e-9));
        expect(s.pantographX === undefined).toBe(t.pantographX === undefined);
        if (s.pantographX !== undefined) near(s.pantographX, t.pantographX!, 1e-9);
      });
    }
  });
});
