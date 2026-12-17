import type { Vec3 } from '@vs/vehicle-type';
import type { ImageRef, Px } from '../../src/draft';

/**
 * Test-only synthetic pinhole cameras (square pixels, principal point at the image centre), in
 * the same convention as the solver: camera x right, y down, z forward; u right, v down.
 */
export const SYNTH_IMAGE: ImageRef = { key: 'synth', width: 2720, height: 1530, name: 'synth.png' };

export interface SynthCamera {
  f: number;
  /** world -> camera rotation, rows are the camera axes in world coordinates */
  R: [Vec3, Vec3, Vec3];
  t: Vec3;
  /** camera centre in the vehicle frame */
  eye: Vec3;
  image: ImageRef;
  project(p: Vec3): Px;
}

const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a: Vec3): Vec3 => {
  const n = Math.hypot(a[0], a[1], a[2]);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** A camera at `eye` looking at `target`, image up = vehicle +Y, focal length `f` in px. */
export function lookAtCamera(eye: Vec3, target: Vec3, f: number, image: ImageRef = SYNTH_IMAGE): SynthCamera {
  const zc = unit(sub(target, eye));
  const xc = unit(cross(zc, [0, 1, 0]));
  const yc = cross(zc, xc);
  const R: [Vec3, Vec3, Vec3] = [xc, yc, zc];
  const t: Vec3 = [-dot(xc, eye), -dot(yc, eye), -dot(zc, eye)];
  const cx = image.width / 2;
  const cy = image.height / 2;
  return {
    f,
    R,
    t,
    eye,
    image,
    project(p) {
      const x = dot(xc, p) + t[0];
      const y = dot(yc, p) + t[1];
      const z = dot(zc, p) + t[2];
      return [cx + (f * x) / z, cy + (f * y) / z];
    },
  };
}

/** The three test poses around the 15G (30 m x 2.4 m x 3.6 m, front at x = +15). */
export const POSES = {
  threeQuarterFront: () => lookAtCamera([24, 2, 9], [8, 1.6, 0], 1800),
  nearSide: () => lookAtCamera([0, 1.8, 36], [0, 1.8, 0], 3000),
  highFront: () => lookAtCamera([30, 8, 0.5], [5, 1.5, 0], 2400),
} as const;

/** 12 non-coplanar vehicle-frame points over the 15G's bounding box: both sides, roof and rail. */
export const CALIB_POINTS: { id: string; p: Vec3 }[] = [
  { id: 'frontBottomR', p: [15, 0.3, 1.2] },
  { id: 'frontBottomL', p: [15, 0.3, -1.2] },
  { id: 'frontRoofR', p: [15, 3.5, 1.0] },
  { id: 'frontRoofL', p: [15, 3.5, -1.0] },
  { id: 'rearBottomR', p: [-15, 0.3, 1.2] },
  { id: 'rearBottomL', p: [-15, 0.3, -1.2] },
  { id: 'rearRoofR', p: [-15, 3.5, 1.0] },
  { id: 'rearRoofL', p: [-15, 3.5, -1.0] },
  { id: 'windowR', p: [5, 2.2, 1.2] },
  { id: 'skirtL', p: [-6, 1.2, -1.2] },
  { id: 'roofMid', p: [0, 3.6, 0] },
  { id: 'rail', p: [8, 0, 0] },
];

/** Seeded uniform PRNG in [0, 1) (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
