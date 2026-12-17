import type { DoorDef } from '@vs/vehicle-type';
import { sideFrame } from './calibrate';
import { DOUBLE_DOOR_MIN, WARN_TOL } from './defaults';
import type { TypeDraft } from './draft';

export interface Warning {
  code: 'floor-mismatch' | 'roof-mismatch' | 'gap-spread' | 'bogie-under-joint' | 'missing-step' | 'outline-rescaled' | 'rig' | 'validation' | 'detail-needs-check' | 'detail-skeleton-changed';
  step: 'side' | 'layout' | 'front' | 'nose' | 'planes' | 'check';
  message: string;
}
export interface Layout {
  sections: { length: number; doors: DoorDef[]; bogieX: number[]; pantographX?: number }[];
  jointGap: number;
  height?: number;
  doorHeight?: number;
  floorMeasured?: number;
}

export function deriveLayout(d: TypeDraft): { layout: Layout; warnings: Warning[] } {
  const warnings: Warning[] = [];
  if (!d.sideCalib) {
    warnings.push({ code: 'missing-step', step: 'side', message: 'Side image is not calibrated yet.' });
    return { layout: { sections: [], jointGap: 0 }, warnings };
  }
  const L = d.known.length;
  const g = d.side;
  const frame = sideFrame(d.sideCalib, L);
  const s = frame.s;
  // Guide u/v are in the tilt-corrected image.
  const uF = frame.rotate(d.sideCalib.front)[0];
  const uR = frame.rotate(d.sideCalib.rear)[0];
  const sign = Math.sign(uR - uF) || 1;
  const vRail = frame.rotate(d.sideCalib.rail[1])[1];
  const xOf = (u: number) => L / 2 - (u - uF) * s * sign;

  // Joints as [hi, lo] x-ranges, front to rear.
  const joints = g.joints
    .map(([a, b]) => {
      const xa = xOf(a);
      const xb = xOf(b);
      return { hi: Math.max(xa, xb), lo: Math.min(xa, xb) };
    })
    .sort((p, q) => q.hi - p.hi);
  const n = joints.length + 1;
  const gaps = joints.map((j) => j.hi - j.lo);
  const gap = gaps.length ? gaps.reduce((t, v) => t + v, 0) / gaps.length : 0;
  if (gaps.some((v) => Math.abs(v - gap) > WARN_TOL)) {
    warnings.push({ code: 'gap-spread', step: 'layout', message: 'Bellows gaps differ by more than 3 cm from their mean.' });
  }

  // Raw section extents, front to rear.
  const starts = [L / 2, ...joints.map((j) => j.lo)];
  const ends = [...joints.map((j) => j.hi), -L / 2];
  const raw = starts.map((st, i) => st - ends[i]);
  const residual = L - raw.reduce((t, v) => t + v, 0) - gap * (n - 1);
  const rawSum = raw.reduce((t, v) => t + v, 0);
  const lengths = raw.map((r) => r + (residual * r) / rawSum);
  // Features are positioned relative to the measured (raw) section centre, so they keep their
  // place within the section; the residual only rescales section lengths.
  const centres = raw.map((_, i) => (starts[i] + ends[i]) / 2);

  const sectionOf = (x: number): number => {
    for (let i = 0; i < n; i++) if (x <= starts[i] && x >= ends[i]) return i;
    let best = 0;
    let bd = Infinity;
    for (let i = 0; i < n; i++) {
      const dd = Math.min(Math.abs(x - starts[i]), Math.abs(x - ends[i]));
      if (dd < bd) { bd = dd; best = i; }
    }
    return best;
  };

  const doorHeight = g.floorV !== undefined && g.doorTopV !== undefined ? (g.floorV - g.doorTopV) * s : undefined;
  const sections: Layout['sections'] = lengths.map((length) => ({ length, doors: [], bogieX: [] }));

  const doorsSorted = g.doors
    .map((dg) => {
      const xa = xOf(dg.u0);
      const xb = xOf(dg.u1);
      const width = Math.abs(xa - xb);
      return { x: (xa + xb) / 2, width, leaves: dg.leavesOverride ?? (width > DOUBLE_DOOR_MIN ? 2 : 1) };
    })
    .sort((p, q) => q.x - p.x);
  const other = g.shownSide === 'R' ? 'L' : 'R';
  const sides = g.mirrorSides ? ([other, g.shownSide] as const) : ([g.shownSide] as const);
  const order = (['L', 'R'] as const).filter((sd) => (sides as readonly string[]).includes(sd));
  doorsSorted.forEach((dr, k) => {
    const i = sectionOf(dr.x);
    for (const side of order) {
      sections[i].doors.push({
        id: `${side}${k + 1}`,
        side,
        x: dr.x - centres[i],
        width: dr.width,
        height: doorHeight ?? 0,
        leaves: dr.leaves,
      });
    }
  });

  [...g.bogies].map(xOf).sort((p, q) => q - p).forEach((x) => {
    if (joints.some((j) => x <= j.hi && x >= j.lo)) {
      warnings.push({ code: 'bogie-under-joint', step: 'layout', message: 'A bogie sits under a bellows gap; it was dropped.' });
      return;
    }
    const i = sectionOf(x);
    sections[i].bogieX.push(x - centres[i]);
  });

  if (g.pantograph !== undefined) {
    const x = xOf(g.pantograph);
    const i = sectionOf(x);
    sections[i].pantographX = x - centres[i];
  }

  const floorMeasured = g.floorV !== undefined ? (vRail - g.floorV) * s : undefined;
  if (floorMeasured !== undefined && Math.abs(floorMeasured - d.known.floorHeight) > WARN_TOL) {
    warnings.push({
      code: 'floor-mismatch',
      step: 'side',
      message: `Floor line measures ${floorMeasured.toFixed(3)} m but the known floor height is ${d.known.floorHeight} m.`,
    });
  }
  const height = g.roofV !== undefined ? (vRail - g.roofV) * s : undefined;

  return { layout: { sections, jointGap: gap, height, doorHeight, floorMeasured }, warnings };
}
