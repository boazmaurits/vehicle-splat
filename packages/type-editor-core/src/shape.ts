import type { NoseDef, Vec2 } from '@vs/vehicle-type';

export const MIN_OUTLINE_POINTS = 8;

/**
 * Outline clicks (vehicle space, one half, in clicked order) -> schema cross-section: |z|,
 * oriented bottom to roof, first and last z forced to 0, scaled so max z = width/2 and
 * max y = height exactly.
 */
export function crossSectionFrom(outlineVehicle: { z: number; y: number }[], width: number, height: number): Vec2[] {
  if (outlineVehicle.length < MIN_OUTLINE_POINTS) {
    throw new Error(`outline needs at least ${MIN_OUTLINE_POINTS} points, got ${outlineVehicle.length}`);
  }
  const pts = outlineVehicle.map((p) => ({ z: Math.abs(p.z), y: p.y }));
  if (pts[0].y > pts[pts.length - 1].y) pts.reverse();
  pts[0].z = 0;
  pts[pts.length - 1].z = 0;
  return normalise(pts.map((p) => [p.z, p.y]), width, height);
}

/** Scale z so max = width/2 and y so max = height; points at the maximum get the exact value. */
export function normalise(cs: Vec2[], width: number, height: number): Vec2[] {
  const maxZ = Math.max(...cs.map((p) => p[0]));
  const maxY = Math.max(...cs.map((p) => p[1]));
  if (!(maxZ > 0) || !(maxY > 0)) throw new Error('outline has no width or no height');
  const kz = width / 2 / maxZ;
  const ky = height / maxY;
  return cs.map(([z, y]) => [z === maxZ ? width / 2 : z * kz, y === maxY ? height : y * ky]);
}

/**
 * Nose roofline clicks (vehicle x, y) -> NoseDef. t = 0 at the innermost point and 1 at the
 * tip (the +x end for the front nose, the -x end for the rear one).
 */
export function noseFrom(
  points: { x: number; y: number }[],
  atFront: boolean,
  floorHeight: number,
  height: number,
  widthScaleTip: number,
): NoseDef {
  if (points.length < 2) throw new Error('nose needs at least 2 points');
  const xs = points.map((p) => p.x);
  const min = Math.min(...xs);
  const max = Math.max(...xs);
  const length = max - min;
  if (!(length > 0)) throw new Error('nose points have no length along x');
  const stations = points
    .map((p) => ({ t: atFront ? (p.x - min) / length : (max - p.x) / length, y: p.y }))
    .sort((a, b) => a.t - b.t)
    .map(({ t, y }) => ({
      t,
      widthScale: t === 1 ? widthScaleTip : 1 + (widthScaleTip - 1) * t,
      heightScale: t === 0 ? 1 : Math.max(0, (y - floorHeight) / (height - floorHeight)),
    }));
  return { length, stations };
}

/** A box with a rounded roof shoulder, bottom centre -> roof centre (9 points). */
export const DEFAULT_CROSS_SECTION = (width: number, height: number, floorHeight: number): Vec2[] => {
  const hw = width / 2;
  const bottom = Math.max(0, floorHeight - 0.06);
  const r = Math.min(0.35, hw * 0.4, (height - bottom) * 0.2);
  const cz = hw - r;
  const cy = height - r;
  const arc: Vec2[] = [1, 2, 3].map((k) => {
    const a = (k * Math.PI) / 8;
    return [cz + r * Math.cos(a), cy + r * Math.sin(a)];
  });
  return [[0, bottom], [hw, bottom], [hw, (bottom + cy) / 2], [hw, cy], ...arc, [cz, height], [0, height]];
};
