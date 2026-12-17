import { describe, expect, it } from 'vitest';
import { endFrame, sideFrame } from '../src/calibrate';
import type { FrontCalib, Px, SideCalib } from '../src/draft';

const side: SideCalib = { front: [52, 966], rear: [2530, 966], rail: [[400, 966], [2100, 966]] };

function tilt(p: Px, deg: number, about: Px): Px {
  const a = (deg * Math.PI) / 180;
  const dx = p[0] - about[0];
  const dy = p[1] - about[1];
  return [about[0] + dx * Math.cos(a) - dy * Math.sin(a), about[1] + dx * Math.sin(a) + dy * Math.cos(a)];
}

describe('side calibration', () => {
  it('maps the ends to ±L/2', () => {
    const f = sideFrame(side, 30);
    expect(f.toVehicle(side.front).x).toBeCloseTo(15, 9);
    expect(f.toVehicle(side.rear).x).toBeCloseTo(-15, 9);
    expect(f.toVehicle([1000, 940]).y).toBeCloseTo(26 * f.s, 9);
    expect(f.toVehicle([1000, 940]).y).toBeCloseTo(0.3148, 3);
  });

  it('handles front on the right', () => {
    const c: SideCalib = { ...side, front: side.rear, rear: side.front };
    const f = sideFrame(c, 30);
    expect(f.toVehicle(c.front).x).toBeCloseTo(15, 9);
    expect(f.toVehicle(c.rear).x).toBeCloseTo(-15, 9);
  });

  it('corrects tilt', () => {
    const about: Px = [400, 966];
    const t = (p: Px) => tilt(p, 2, about);
    const c: SideCalib = { front: t(side.front), rear: t(side.rear), rail: [t(side.rail[0]), t(side.rail[1])] };
    const level = sideFrame(side, 30);
    const tilted = sideFrame(c, 30);
    for (const p of [[300, 900], [1200, 700], [2400, 950]] as Px[]) {
      const a = level.toVehicle(p);
      const b = tilted.toVehicle(t(p));
      expect(b.x).toBeCloseTo(a.x, 6);
      expect(b.y).toBeCloseTo(a.y, 6);
    }
  });

  it('rail clicked right-to-left gives the same frame', () => {
    const about: Px = [400, 966];
    const t = (p: Px) => tilt(p, 2, about);
    const c: SideCalib = { front: t(side.front), rear: t(side.rear), rail: [t(side.rail[0]), t(side.rail[1])] };
    const rev: SideCalib = { ...c, rail: [c.rail[1], c.rail[0]] };
    const a = sideFrame(c, 30);
    const b = sideFrame(rev, 30);
    expect(b.s).toBeCloseTo(a.s, 12);
    for (const p of [[300, 900], [1200, 700], [2400, 950]] as Px[]) {
      expect(b.toVehicle(p).x).toBeCloseTo(a.toVehicle(p).x, 9);
      expect(b.toVehicle(p).y).toBeCloseTo(a.toVehicle(p).y, 9);
    }
    const e: FrontCalib = { left: [100, 810], right: [700, 790], rail: [[100, 810], [700, 790]] };
    const eRev: FrontCalib = { ...e, rail: [e.rail[1], e.rail[0]] };
    for (const view of ['front', 'rear'] as const) {
      const fa = endFrame(e, 2.4, view);
      const fb = endFrame(eRev, 2.4, view);
      for (const p of [[150, 500], [400, 300], [650, 780]] as Px[]) {
        expect(fb.toVehicle(p).z).toBeCloseTo(fa.toVehicle(p).z, 9);
        expect(fb.toVehicle(p).y).toBeCloseTo(fa.toVehicle(p).y, 9);
      }
    }
  });

  it('toPx inverts toVehicle', () => {
    const c: SideCalib = {
      front: tilt(side.front, 2, [400, 966]), rear: tilt(side.rear, 2, [400, 966]),
      rail: [tilt(side.rail[0], 2, [400, 966]), tilt(side.rail[1], 2, [400, 966])],
    };
    const f = sideFrame(c, 30);
    for (let i = 0; i < 10; i++) {
      const p: Px = [Math.random() * 2600, Math.random() * 1000];
      const v = f.toVehicle(p);
      const q = f.toPx(v.x, v.y);
      expect(q[0]).toBeCloseTo(p[0], 9);
      expect(q[1]).toBeCloseTo(p[1], 9);
    }
  });
});

describe('end frame', () => {
  const c: FrontCalib = { left: [100, 800], right: [700, 800], rail: [[100, 800], [700, 800]] };
  it('vehicle right is image left on the front view and image right on the rear view', () => {
    const fr = endFrame(c, 2.4, 'front');
    const rr = endFrame(c, 2.4, 'rear');
    expect(fr.s).toBeCloseTo(2.4 / 600, 12);
    expect(fr.toVehicle([100, 800]).z).toBeCloseTo(1.2, 9);
    expect(fr.toVehicle([700, 800]).z).toBeCloseTo(-1.2, 9);
    expect(rr.toVehicle([700, 800]).z).toBeCloseTo(1.2, 9);
    expect(rr.toVehicle([100, 800]).z).toBeCloseTo(-1.2, 9);
    expect(fr.toVehicle([400, 700]).y).toBeCloseTo(100 * fr.s, 9);
  });

  it('toPx inverts toVehicle', () => {
    const t: FrontCalib = {
      left: tilt(c.left, -1.5, c.rail[0]), right: tilt(c.right, -1.5, c.rail[0]),
      rail: [tilt(c.rail[0], -1.5, c.rail[0]), tilt(c.rail[1], -1.5, c.rail[0])],
    };
    for (const view of ['front', 'rear'] as const) {
      const f = endFrame(t, 2.4, view);
      for (let i = 0; i < 10; i++) {
        const p: Px = [Math.random() * 800, Math.random() * 900];
        const v = f.toVehicle(p);
        const q = f.toPx(v.z, v.y);
        expect(q[0]).toBeCloseTo(p[0], 9);
        expect(q[1]).toBeCloseTo(p[1], 9);
      }
    }
  });
});
