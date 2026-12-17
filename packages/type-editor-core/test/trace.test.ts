import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets, type Vec2, type Vec3, type VehicleType } from '@vs/vehicle-type';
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

const INSET = 0.001;
describe('skeletonPoints', () => {
  it('rail points are labelled as the inner edge of the rail head', () => {
    const rails = skeletonPoints(gvb15g, false).filter((p) => p.id.includes('-rail-'));
    expect(rails.length).toBeGreaterThan(0);
    for (const r of rails) expect(r.label).toMatch(/inner edge of rail head/);
  });
  const sil = {
    start: 2.2,
    sideTop: [[0, 3.0], [2.2, 3.6]] as Vec2[],
    sideBottom: [[0, 0.3], [2.2, 0.25]] as Vec2[],
    plan: [],
    endOutline: gvb15g.crossSection.map(([z, y]) => [z * 0.8, y] as Vec2),
    sections: [],
  };
  const withSil: VehicleType = { ...gvb15g, detail: { silhouette: { front: sil }, parts: [] } as VehicleType['detail'] };

  const rig = buildRig(gvb15g);
  rig.updateMatrixWorld(true);
  const probes = (prefix: string, only?: string) => {
    const out: THREE.Mesh[] = [];
    rig.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh || !(only ? o.name === only : o.name.startsWith(prefix))) return;
      const m = o as THREE.Mesh;
      const q = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      q.matrixWorld.copy(m.matrixWorld);
      q.matrixAutoUpdate = false;
      out.push(q);
    });
    return out;
  };
  /** Distance from 0.5 m outside the side wall, looking in along z, to the first hit; undefined on a miss. */
  const sideHit = (p: Vec3, meshes: THREE.Mesh[]) => {
    const s = p[2] >= 0 ? 1 : -1;
    const hit = new THREE.Raycaster(new THREE.Vector3(p[0], p[1], p[2] + s * 0.5), new THREE.Vector3(0, 0, -s)).intersectObjects(meshes, false)[0];
    return hit && Math.abs(hit.distance - 0.5);
  };

  it('skeleton points sit on the type', () => {
    const pts = skeletonPoints(gvb15g, false);
    expect(new Set(pts.map((p) => p.id)).size).toBe(pts.length);
    expect(pts.some((p) => p.id.startsWith('nose-'))).toBe(false);
    const doorPts = pts.filter((p) => p.id.startsWith('door-'));
    expect(doorPts.length).toBe(4 * gvb15g.sections.reduce((n, x) => n + x.doors.length, 0));
    gvb15g.sections.forEach((sec, i) => sec.doors.forEach((d) => {
      const mine = doorPts.filter((q) => q.id.startsWith(`door-${d.id}-`));
      expect(mine.length).toBe(4);
      const shells = probes('', `shell_${i}`);
      for (const q of mine) {
        expect(Math.sign(q.p[2])).toBe(d.side === 'R' ? 1 : -1);
        // 1 mm (the lower wall slopes, so 5 mm would move z by 2 mm): outside the aperture (away from the door centre in x and y) is shell.
        const cx = sectionOffsets(gvb15g)[i] + d.x;
        const cy = gvb15g.specs.floorHeight + d.height / 2;
        const out: Vec3 = [q.p[0] + Math.sign(q.p[0] - cx) * INSET, q.p[1] + Math.sign(q.p[1] - cy) * INSET, q.p[2]];
        const err = sideHit(out, shells);
        expect(err, q.id).toBeDefined();
        expect(err!, q.id).toBeLessThan(1e-3);
      }
    }));
  });

  it('roof-edge points sit on the shell, at the ends facing a bellows', () => {
    const pts = skeletonPoints(gvb15g, false).filter((p) => p.id.startsWith('roof-edge-'));
    expect(pts.length).toBe(4 * (gvb15g.sections.length - 1));
    const offs = sectionOffsets(gvb15g);
    gvb15g.sections.forEach((sec, i) => {
      const mine = pts.filter((q) => q.id.startsWith(`roof-edge-${i}-`));
      expect(mine.length).toBe(i === 0 || i === gvb15g.sections.length - 1 ? 2 : 4);
      for (const q of mine) {
        const front = q.id.includes('-front-');
        expect(q.p[0]).toBeCloseTo(offs[i] + (front ? 1 : -1) * sec.length / 2, 9);
        const inset: Vec3 = [q.p[0] + (front ? -0.005 : 0.005), q.p[1], q.p[2]];
        const err = sideHit(inset, probes('', `shell_${i}`));
        expect(err, q.id).toBeDefined();
        expect(err!, q.id).toBeLessThan(1e-3);
      }
    });
  });

  it('bellows points sit on the bellows; rail points are on the rail', () => {
    const pts = skeletonPoints(gvb15g, false);
    const bel = pts.filter((p) => p.id.startsWith('bellows-'));
    expect(bel.length).toBe(4 * (gvb15g.sections.length - 1));
    for (const q of bel) {
      const j = Number(q.id.split('-')[1]);
      const err = sideHit(q.p, probes('', `bellows_${j}`));
      expect(err, q.id).toBeDefined();
      expect(err!, q.id).toBeLessThan(1e-3);
    }
    const rails = pts.filter((p) => p.id.startsWith('bogie-'));
    const offs = sectionOffsets(gvb15g);
    const want: Vec3[] = [];
    gvb15g.sections.forEach((sec, i) => sec.runningGear.forEach((g) => want.push([offs[i] + g.x, 0, 0.7175], [offs[i] + g.x, 0, -0.7175])));
    expect(rails.length).toBe(want.length);
    for (const w of want) expect(rails.some((r) => dist(r.p, w) < 1e-9)).toBe(true);
  });

  it('nose corners only with a frozen silhouette', () => {
    expect(skeletonPoints(withSil, false).some((p) => p.id.startsWith('nose-'))).toBe(false);
    expect(skeletonPoints(gvb15g, true).some((p) => p.id.startsWith('nose-'))).toBe(false);
    const nose = skeletonPoints(withSil, true).filter((p) => p.id.startsWith('nose-'));
    expect(nose.map((p) => p.id).sort()).toEqual(['nose-front-bottom-L', 'nose-front-bottom-R', 'nose-rear-bottom-L', 'nose-rear-bottom-R']);
    const fr = nose.find((p) => p.id === 'nose-front-bottom-R')!;
    expect(fr.p[0]).toBeCloseTo(15, 9);
    expect(fr.p[1]).toBeCloseTo(0.3, 9); // the ring's bottom is sideBottom(0), not the outline's 0.25
    expect(fr.p[2]).toBeCloseTo(0.72, 9); // the flat bottom's outer end: 0.9 * 0.8
    const ids = skeletonPoints(withSil, true).map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
