import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gvb15g, type Vec2, type Vec3, type VehicleType } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { solvePoint, skeletonPoints, CENTRE_PLANE, PHOTO_WEIGHT, type Observation } from '../src/trace';
import type { ImageCamera } from '../src/camera';
import type { Px } from '../src/draft';
import { POSES, type SynthCamera } from './helpers/cameras';

const norm = (a: Vec3): Vec3 => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};
/** A SynthCamera as an ImageCamera (only project and ray are used by the solver). */
function asImageCamera(c: SynthCamera): ImageCamera {
  return {
    kind: 'persp',
    image: c.image,
    project: (p) => c.project(p),
    ray(px: Px) {
      const d = norm([
        c.R[0][0] * ((px[0] - c.image.width / 2) / c.f) + c.R[1][0] * ((px[1] - c.image.height / 2) / c.f) + c.R[2][0],
        c.R[0][1] * ((px[0] - c.image.width / 2) / c.f) + c.R[1][1] * ((px[1] - c.image.height / 2) / c.f) + c.R[2][1],
        c.R[0][2] * ((px[0] - c.image.width / 2) / c.f) + c.R[1][2] * ((px[1] - c.image.height / 2) / c.f) + c.R[2][2],
      ]);
      return { origin: c.eye, dir: d };
    },
    three: () => new THREE.PerspectiveCamera(),
  };
}
const cams = [asImageCamera(POSES.threeQuarterFront()), asImageCamera(POSES.nearSide()), asImageCamera(POSES.highFront())];
const observe = (cam: ImageCamera, p: Vec3, weight = 1): Observation => ({ camera: cam, px: cam.project(p), weight });
const dist = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

describe('solvePoint', () => {
  it('plane: two photos give the true point', () => {
    const p: Vec3 = [14, 2.0, 0];
    const r = solvePoint([observe(cams[0], p), observe(cams[2], p)], CENTRE_PLANE);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(dist(r.p, p)).toBeLessThan(1e-6);
      expect(r.residualM).toBeLessThan(1e-6);
    }
  });

  it('plane: ray parallel to plane is reported', () => {
    const p: Vec3 = [3, 1.8, 0];
    // The near-side camera at z = 36 looks along -z, so a horizontal plane is parallel to its centre ray.
    const cam = cams[1];
    const r = solvePoint([observe(cam, p)], { kind: 'plane', normal: [0, 1, 0], offset: 1.8 });
    expect(r).toEqual({ ok: false, reason: 'parallel' });
  });

  it('plane: a hit behind the camera is not a hit', () => {
    const r = solvePoint([observe(cams[1], [0, 1.8, 0])], { kind: 'plane', normal: [0, 0, 1], offset: 50 });
    expect(r).toEqual({ ok: false, reason: 'parallel' });
  });

  it('no observations are reported', () => {
    expect(solvePoint([], CENTRE_PLANE)).toEqual({ ok: false, reason: 'no-observation' });
  });

  it('surface: hits the first surface and reports misses', () => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshBasicMaterial({ side: THREE.FrontSide }));
    const group = new THREE.Group();
    group.add(box);
    const cam = cams[1]; // at z = 36 looking along -z
    const hit = solvePoint([observe(cam, [0, 1.8, 0])], { kind: 'surface' }, group);
    // box spans y -1..1; the centre ray is at y = 1.8: miss
    expect(hit).toEqual({ ok: false, reason: 'miss' });
    const boxHigh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2).translate(0, 1.8, 0), new THREE.MeshBasicMaterial());
    const g2 = new THREE.Group();
    g2.add(boxHigh);
    const r = solvePoint([observe(cam, [0.3, 1.8, 0])], { kind: 'surface' }, g2);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.p[2]).toBeCloseTo(1, 6); // front face toward the camera, not the back
      expect(r.p.every(Number.isFinite)).toBe(true);
    }
    expect(solvePoint([observe(cam, [0, 1.8, 0])], { kind: 'surface' })).toEqual({ ok: false, reason: 'miss' });
  });

  it('free: needs two views', () => {
    const p: Vec3 = [8, 2.5, 1.1];
    expect(solvePoint([observe(cams[0], p)], { kind: 'free' })).toEqual({ ok: false, reason: 'need-two-views' });
    const r = solvePoint([observe(cams[0], p), observe(cams[1], p)], { kind: 'free' });
    expect(r.ok).toBe(true);
    if (r.ok) expect(dist(r.p, p)).toBeLessThan(1e-6);
    const three = solvePoint(cams.map((c) => observe(c, p)), { kind: 'free' });
    expect(three.ok && dist(three.p, p)).toBeLessThan(1e-6);
    // the same camera twice is not two views
    expect(solvePoint([observe(cams[0], p), observe(cams[0], p)], { kind: 'free' })).toEqual({ ok: false, reason: 'need-two-views' });
  });

  it('weights favour real photos', () => {
    const real = observe(cams[0], [10, 2, 0], PHOTO_WEIGHT.real);
    const gem = observe(cams[2], [12, 2, 0], PHOTO_WEIGHT.gemini);
    const r = solvePoint([real, gem], CENTRE_PLANE);
    expect(r.ok).toBe(true);
    if (r.ok) expect((r.p[0] - 12) / (10 - 12)).toBeCloseTo(0.8, 6);
  });
});

describe('skeletonPoints', () => {
  const sil = {
    start: 2.2,
    sideTop: [[0, 3.0], [2.2, 3.6]] as Vec2[],
    sideBottom: [[0, 0.3], [2.2, 0.25]] as Vec2[],
    plan: [],
    endOutline: gvb15g.crossSection.map(([z, y]) => [z * 0.8, y] as Vec2),
    sections: [],
  };
  const withSil: VehicleType = { ...gvb15g, detail: { silhouette: { front: sil }, parts: [] } as VehicleType['detail'] };

  it('skeleton points sit on the type', () => {
    const pts = skeletonPoints(gvb15g, false);
    expect(new Set(pts.map((p) => p.id)).size).toBe(pts.length);
    expect(pts.some((p) => p.id.startsWith('nose-'))).toBe(false);
    const doorPts = pts.filter((p) => p.id.startsWith('door-'));
    const doorCount = gvb15g.sections.reduce((s, x) => s + x.doors.length, 0);
    expect(doorPts.length).toBe(4 * doorCount);
    const hw = (y: number) => {
      const cs = gvb15g.crossSection;
      let best = 0;
      for (let k = 1; k < cs.length; k++) {
        const [z0, y0] = cs[k - 1], [z1, y1] = cs[k];
        if (y < Math.min(y0, y1) - 1e-12 || y > Math.max(y0, y1) + 1e-12) continue;
        best = Math.max(best, y1 === y0 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0));
      }
      return best;
    };
    for (const p of doorPts) expect(Math.abs(Math.abs(p.p[2]) - hw(p.p[1]))).toBeLessThan(1e-3);
    // door sides: each door's points are on its own side
    for (const s of gvb15g.sections) for (const d of s.doors) {
      for (const p of doorPts.filter((q) => q.id.startsWith(`door-${d.id}-`))) expect(Math.sign(p.p[2])).toBe(d.side === 'R' ? 1 : -1);
    }
    // the shell: roof-edge points sit on it (raycast from outside, distance < 1 mm)
    const rig = buildRig(gvb15g);
    rig.updateMatrixWorld(true);
    const meshes: THREE.Object3D[] = [];
    rig.traverse((o) => { if (o.name.startsWith('shell_')) meshes.push(o); });
    const probe = (o: THREE.Object3D) => { const m = o as THREE.Mesh; const q = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })); q.matrixWorld.copy(m.matrixWorld); q.matrixAutoUpdate = false; return q; };
    const shells = meshes.map(probe);
    for (const p of pts.filter((q) => q.id.startsWith('roof-edge-'))) {
      const s = Math.sign(p.p[2]);
      const ray = new THREE.Raycaster(new THREE.Vector3(p.p[0], p.p[1], p.p[2] + s * 0.5), new THREE.Vector3(0, 0, -s));
      const hit = ray.intersectObjects(shells, false)[0];
      expect(hit, p.id).toBeDefined();
      expect(Math.abs(hit.distance - 0.5), p.id).toBeLessThan(1e-3);
    }
  });

  it('nose corners only with a frozen silhouette', () => {
    expect(skeletonPoints(withSil, false).some((p) => p.id.startsWith('nose-'))).toBe(false);
    expect(skeletonPoints(gvb15g, true).some((p) => p.id.startsWith('nose-'))).toBe(false);
    const nose = skeletonPoints(withSil, true).filter((p) => p.id.startsWith('nose-'));
    expect(nose.map((p) => p.id).sort()).toEqual(['nose-front-bottom-L', 'nose-front-bottom-R', 'nose-rear-bottom-L', 'nose-rear-bottom-R']);
    const fr = nose.find((p) => p.id === 'nose-front-bottom-R')!;
    expect(fr.p[0]).toBeCloseTo(15, 9);
    expect(fr.p[1]).toBeCloseTo(0.25, 9);
    expect(fr.p[2]).toBeCloseTo(0.72, 9); // the flat bottom's outer end: 0.9 * 0.8
    const ids = skeletonPoints(withSil, true).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
