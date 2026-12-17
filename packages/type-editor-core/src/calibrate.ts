import type { FrontCalib, Px, SideCalib } from './draft';

export interface SideFrame {
  s: number;
  toVehicle(p: Px): { x: number; y: number };
  toPx(x: number, y: number): Px;
  rotate(p: Px): Px;
}
export interface EndFrame {
  s: number;
  toVehicle(p: Px): { z: number; y: number };
  toPx(z: number, y: number): Px;
  rotate(p: Px): Px;
}

/** Tilt correction: rotate by -theta about rail point 1, plus its inverse (theta folded into (-pi/2, pi/2]). */
function tiltRotation(rail: [Px, Px]) {
  const [r1, r2] = rail;
  let theta = Math.atan2(r2[1] - r1[1], r2[0] - r1[0]);
  // A rail clicked right to left gives theta near ±pi. Fold into (-pi/2, pi/2]: it is the same
  // line, and the frame must not come out upside down.
  if (theta > Math.PI / 2) theta -= Math.PI;
  else if (theta <= -Math.PI / 2) theta += Math.PI;
  const c = Math.cos(theta);
  const s = Math.sin(theta);
  const rotate = (p: Px): Px => {
    const dx = p[0] - r1[0];
    const dy = p[1] - r1[1];
    return [r1[0] + dx * c + dy * s, r1[1] - dx * s + dy * c];
  };
  const unrotate = (p: Px): Px => {
    const dx = p[0] - r1[0];
    const dy = p[1] - r1[1];
    return [r1[0] + dx * c - dy * s, r1[1] + dx * s + dy * c];
  };
  return { rotate, unrotate };
}

export function sideFrame(c: SideCalib, length: number): SideFrame {
  const { rotate, unrotate } = tiltRotation(c.rail);
  const vRail = rotate(c.rail[1])[1];
  const uF = rotate(c.front)[0];
  const uR = rotate(c.rear)[0];
  const sign = Math.sign(uR - uF) || 1;
  const s = length / Math.abs(uR - uF);
  return {
    s,
    rotate,
    toVehicle(p) {
      const [u, v] = rotate(p);
      return { x: length / 2 - (u - uF) * s * sign, y: (vRail - v) * s };
    },
    toPx(x, y) {
      const u = uF + ((length / 2 - x) / s) * sign;
      const v = vRail - y / s;
      return unrotate([u, v]);
    },
  };
}

export function endFrame(c: FrontCalib, width: number, view: 'front' | 'rear'): EndFrame {
  const { rotate, unrotate } = tiltRotation(c.rail);
  const vRail = rotate(c.rail[1])[1];
  const uL = rotate(c.left)[0];
  const uRt = rotate(c.right)[0];
  const uc = (uL + uRt) / 2;
  const s = width / Math.abs(uRt - uL);
  const k = view === 'front' ? -1 : 1;
  return {
    s,
    rotate,
    toVehicle(p) {
      const [u, v] = rotate(p);
      return { z: k * (u - uc) * s, y: (vRail - v) * s };
    },
    toPx(z, y) {
      return unrotate([uc + z / (k * s), vRail - y / s]);
    },
  };
}
