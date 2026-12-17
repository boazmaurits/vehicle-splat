import type { Vec3 } from '@vs/vehicle-type';
import { describe, expect, it } from 'vitest';
import { endCamera, MAX_CALIB_RMS_PX, sideCamera, solvePinhole, type ImageCamera, type PointPair } from '../src/camera';
import type { FrontCalib, ImageRef, Px, SideCalib } from '../src/draft';
import { endOverlayCamera, projectToPx, sideOverlayCamera } from '../src/overlay';
import { CALIB_POINTS, POSES, rng, SYNTH_IMAGE, type SynthCamera } from './helpers/cameras';

const dist = (a: Px, b: Px) => Math.hypot(a[0] - b[0], a[1] - b[1]);

function pairsFor(cam: SynthCamera, pts = CALIB_POINTS, noise?: () => number): PointPair[] {
  return pts.map(({ id, p }) => {
    const px = cam.project(p);
    return { pointId: id, p, px: noise ? [px[0] + noise(), px[1] + noise()] : px };
  });
}

/** 20 held-out points inside the 15G's bounding box. */
function heldOut(seed: number): Vec3[] {
  const r = rng(seed);
  return Array.from({ length: 20 }, () => [-15 + 30 * r(), 3.6 * r(), -1.2 + 2.4 * r()] as Vec3);
}

/** Seeded N(0, sigma) via Box-Muller. */
function gauss(seed: number, sigma: number): () => number {
  const r = rng(seed);
  return () => sigma * Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
}

function solved(pairs: PointPair[]) {
  const res = solvePinhole(pairs, SYNTH_IMAGE);
  if (!res.ok) throw new Error(`solve failed: ${res.error} rms ${res.rms}`);
  return res;
}

const maxHeldOutErr = (cam: ImageCamera, truth: SynthCamera, seed: number) =>
  Math.max(...heldOut(seed).map((p) => dist(cam.project(p), truth.project(p))));

describe('solvePinhole', () => {
  for (const [name, pose] of Object.entries(POSES)) {
    it(`recovers a known camera from noiseless pairs (${name})`, () => {
      const truth = pose();
      const res = solved(pairsFor(truth));
      expect(res.rms).toBeLessThan(0.5);
      expect(res.camera.kind).toBe('persp');
      expect(maxHeldOutErr(res.camera, truth, 7)).toBeLessThan(0.5);
      // three() is projectToPx-compatible.
      for (const p of heldOut(8)) {
        expect(dist(projectToPx(res.camera.three(), SYNTH_IMAGE, p), res.camera.project(p))).toBeLessThan(1e-6);
      }
    });

    it(`stays accurate with 1 px noise (${name})`, () => {
      const truth = pose();
      const res = solved(pairsFor(truth, CALIB_POINTS, gauss(42, 1)));
      expect(res.rms).toBeLessThan(2);
      expect(maxHeldOutErr(res.camera, truth, 9)).toBeLessThan(3);
    });
  }

  const sidePlane = [15, 5, -5, -15].flatMap((x, i) => [0.3, 3.3].map((y, j) => ({ id: `s${i}${j}`, p: [x, y, 1.2] as Vec3 })));

  it('works with coplanar points', () => {
    const truth = POSES.threeQuarterFront();
    expect(sidePlane).toHaveLength(8);
    const res = solved(pairsFor(truth, sidePlane));
    expect(res.rms).toBeLessThan(0.5);
    // Off-plane points too: the plane fixed the whole camera, not just the plane's own image.
    expect(maxHeldOutErr(res.camera, truth, 7)).toBeLessThan(0.5);
  });

  it('refuses a coplanar target seen face-on', () => {
    // The side plane seen square-on: f and the distance trade off, so no camera may come out.
    const truth = POSES.nearSide();
    expect(solvePinhole(pairsFor(truth, sidePlane), SYNTH_IMAGE)).toMatchObject({ ok: false, error: 'degenerate' });
    expect(solvePinhole(pairsFor(truth, sidePlane, gauss(42, 1)), SYNTH_IMAGE)).toMatchObject({ ok: false, error: 'degenerate' });
  });

  it('refuses too few, collinear and mislabelled points', () => {
    const truth = POSES.threeQuarterFront();
    const all = pairsFor(truth);

    expect(solvePinhole(all.slice(0, 5), SYNTH_IMAGE)).toMatchObject({ ok: false, error: 'too-few-points' });

    const line = Array.from({ length: 8 }, (_, i) => ({ id: `c${i}`, p: [-14 + 4 * i, 0.5 + 0.2 * i, 0.3 * i - 1] as Vec3 }));
    expect(solvePinhole(pairsFor(truth, line), SYNTH_IMAGE)).toMatchObject({ ok: false, error: 'degenerate' });

    const eight = all.slice(0, 8);
    const swapped = eight.map((pp) => ({ ...pp }));
    [swapped[0].px, swapped[5].px] = [eight[5].px, eight[0].px];
    const res = solvePinhole(swapped, SYNTH_IMAGE);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toBe('high-error');
    expect(res.rms).toBeGreaterThan(5);
    // perPoint is the fit's residual per point (input order); the worst exceeds the limit. A
    // least-squares fit spreads a swap over all points, so the worst is a hint, not the culprit.
    expect(res.perPoint!.map((e) => e.pointId)).toEqual(eight.map((pp) => pp.pointId));
    expect(res.perPoint!.every((e) => Number.isFinite(e.errPx))).toBe(true);
    expect(Math.max(...res.perPoint!.map((e) => e.errPx))).toBeGreaterThan(MAX_CALIB_RMS_PX);
  });

  for (const [name, pose] of Object.entries(POSES)) {
    it(`names the one mislabelled point as suspect (${name})`, () => {
      const truth = pose();
      const all = pairsFor(truth);
      const eight = all.slice(0, 8);
      // Each of the 8 in turn gets the pixel of a location outside the set.
      eight.forEach((pp, i) => {
        const bad = eight.map((q) => ({ ...q }));
        bad[i].px = all[8 + (i % 4)].px;
        const res = solvePinhole(bad, SYNTH_IMAGE);
        expect(res, `${pp.pointId}`).toMatchObject({ ok: false, error: 'high-error', suspect: pp.pointId });
      });
    });
  }
});

const SIDE_IMG: ImageRef = { key: 's', width: 2576, height: 1449, name: 'side.png' };
const FRONT_IMG: ImageRef = { key: 'f', width: 2720, height: 1530, name: 'front.png' };
// Tilted rails, so the wrappers must undo the tilt rotation.
const SIDE_CALIB: SideCalib = { front: [52, 966], rear: [2530, 1056], rail: [[400, 966], [2100, 1028]] };
const FRONT_CALIB: FrontCalib = { left: [200, 1000], right: [1400, 1030], rail: [[200, 1000], [1400, 1030]] };
const L = 30;
const W = 2.4;
const SAMPLE: Vec3[] = [[15, 0, 1.2], [-15, 3.6, -1.2], [3.2, 1.7, 0.4], [-7.5, 2.9, -0.8], [0, 0, 0]];

function orthoCases(): { name: string; cam: ImageCamera; overlay: () => Px[] }[] {
  const out: { name: string; cam: ImageCamera; overlay: () => Px[] }[] = [];
  for (const shown of ['L', 'R'] as const) {
    out.push({
      name: `side ${shown}`,
      cam: sideCamera(SIDE_CALIB, L, SIDE_IMG, shown),
      overlay: () => SAMPLE.map((p) => projectToPx(sideOverlayCamera(SIDE_CALIB, L, SIDE_IMG, shown), SIDE_IMG, p)),
    });
  }
  for (const view of ['front', 'rear'] as const) {
    out.push({
      name: `end ${view}`,
      cam: endCamera(FRONT_CALIB, W, FRONT_IMG, view),
      overlay: () => SAMPLE.map((p) => projectToPx(endOverlayCamera(FRONT_CALIB, W, FRONT_IMG, view), FRONT_IMG, p)),
    });
  }
  return out;
}

describe('ImageCamera', () => {
  it('ray and project agree', () => {
    const persp = solved(pairsFor(POSES.threeQuarterFront())).camera;
    const cams: ImageCamera[] = [persp, ...orthoCases().map((c) => c.cam)];
    const pixels: Px[] = [[0, 0], [1360, 765], [2000, 300], [123.5, 1400]];
    for (const cam of cams) {
      for (const px of pixels) {
        const { origin, dir } = cam.ray(px);
        expect(Math.hypot(...dir)).toBeCloseTo(1, 12);
        const q: Vec3 = [origin[0] + 10 * dir[0], origin[1] + 10 * dir[1], origin[2] + 10 * dir[2]];
        expect(dist(cam.project(q), px), `${cam.kind} ${px}`).toBeLessThan(1e-6);
      }
    }
  });

  it('ortho wrappers match plan 2 overlay', () => {
    for (const { name, cam, overlay } of orthoCases()) {
      expect(cam.kind).toBe('ortho');
      const want = overlay();
      SAMPLE.forEach((p, i) => {
        expect(dist(cam.project(p), want[i]), `${name} ${p}`).toBeLessThan(1e-6);
        expect(dist(projectToPx(cam.three(), cam.image, p), want[i]), `${name} three ${p}`).toBeLessThan(1e-6);
      });
    }
  });
});
