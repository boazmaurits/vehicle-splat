// @vitest-environment jsdom
// (jsdom for the glb roundtrip; the build-hash fixture for types without detail is checked in silhouette.test.ts)
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gvb15g, validateType, type EndSilhouette, type Vec2, type Vec3, type VehicleType } from '@vs/vehicle-type';
import { buildRig, exportGlb } from '../src';

const LIGHT_OFFSET = 0.005; // parts.ts
const REACH = 0.3; // a vertex has a part over it when its outward ray hits the part within 0.3 m
const START = 2.2;
const LAST = gvb15g.sections.length - 1;
const cs = gvb15g.crossSection;

/**
 * Silhouette with a rounded front: in plan the half-width grows from 0.5 at d = 0 to 0.9 at d = 0.3 (straight in
 * plan), so the corners are ring-sampled shell, and the d = 0 end cap is flat for |z| < 0.5. The side wall is vertical
 * between y ≈ 0.42 and 2.55 at every d.
 */
const silhouette: EndSilhouette = {
  start: START,
  sideTop: [[0, 3.0], [1.1, 3.45], [START, 3.6]],
  sideBottom: [[0, 0.3], [START, 0.25]],
  plan: [{ y: 1.5, half: [[0, 0.5], [0.3, 0.9], [START, 1.2]] }],
  endOutline: cs.map(([z, y]) => [z * 0.8, y] as Vec2),
  sections: [],
};
/** Bumper on the envelope, 0.2 deep, y 0.5..0.7, across the front and round the corners to d = 0.3. */
const bumper = {
  id: 'bumper', kind: 'bumper' as const, end: 'front' as const, rearCopy: true,
  profile: { pts: [[0, 0.5], [0.2, 0.5], [0.2, 0.7], [0, 0.7]] as Vec2[], sharp: [0, 1, 2, 3] },
  path: [[0, 0], [0, 0.5], [0.3, 0.9]] as Vec2[],
};
/** 2 cm front panel on the envelope, y 0.75..2.4, flat for |z| < 0.5 and round the corners to d = 0.15. */
const frontPanel = {
  id: 'frontPanel', kind: 'frontPanel' as const, end: 'front' as const, rearCopy: true, thickness: 0.02,
  curves: [0.75, 1.5, 2.4].map((y) => ({ pts: [[0, y, 0], [0, y, 0.5], [0.15, y, 0.7]] as Vec3[], sharp: false })),
};
/** Headlights moved onto the flat part of the panel (|z| 0.19..0.41). */
const cab = gvb15g.sections[0];
const lights = cab.lights.map((l) => (l.name === 'headlights' ? { ...l, position: [l.position[0], l.position[1], Math.sign(l.position[2]) * 0.3] as Vec3 } : l));
const type: VehicleType = {
  ...gvb15g,
  sections: [{ ...cab, lights }, ...gvb15g.sections.slice(1)],
  detail: { silhouette: { front: silhouette }, parts: [bumper, frontPanel] },
};
const rig = buildRig(type);

const mesh = (root: THREE.Object3D, name: string) => root.getObjectByName(name) as THREE.Mesh;
const probe = (m: THREE.Mesh) => {
  const p = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  p.updateMatrixWorld(true);
  return p;
};
const PARTS: [string, number][] = [['part_bumper', 0], ['part_frontPanel', 0], ['part_bumper_rear', LAST], ['part_frontPanel_rear', LAST]];

describe('detail parts', () => {
  it('the test type is valid', () => {
    expect(validateType(type)).toEqual({ ok: true, type });
  });

  it('builds part_{id} under the right body', () => {
    for (const [name, i] of PARTS) expect(mesh(rig, name).parent!.name, name).toBe(`body_${i}`);
    for (let i = 1; i < LAST; i++) {
      expect(mesh(rig, `body_${i}`).children.some((c) => c.name.startsWith('part_'))).toBe(false);
    }
    const material = mesh(rig, 'part_bumper').material as THREE.MeshStandardMaterial;
    expect(material.color.getHex()).toBe(0x9a9a9a);

    // the rear copy is the front part mirrored in x (both cab sections have the same length)
    for (const id of ['bumper', 'frontPanel']) {
      const f = new THREE.Box3().setFromBufferAttribute(mesh(rig, `part_${id}`).geometry.getAttribute('position') as THREE.BufferAttribute);
      const r = new THREE.Box3().setFromBufferAttribute(mesh(rig, `part_${id}_rear`).geometry.getAttribute('position') as THREE.BufferAttribute);
      expect(f.max.x).toBeCloseTo(gvb15g.sections[0].length / 2, 5); // outer face at the front extreme
      expect(r.min.x).toBeCloseTo(-f.max.x, 5);
      expect(r.max.x).toBeCloseTo(-f.min.x, 5);
      for (const a of ['y', 'z'] as const) {
        expect(r.min[a]).toBeCloseTo(f.min[a], 5);
        expect(r.max[a]).toBeCloseTo(f.max[a], 5);
      }
    }
  });

  it('parts are wound outward at both ends', () => {
    for (const [name] of PARTS) {
      const g = mesh(rig, name).geometry;
      const pos = g.getAttribute('position'), nor = g.getAttribute('normal');
      const v = (k: number) => new THREE.Vector3().fromBufferAttribute(pos, k);
      let volume = 0;
      for (let k = 0; k < pos.count; k += 3) {
        const t = new THREE.Triangle(v(k), v(k + 1), v(k + 2));
        volume += t.a.dot(new THREE.Vector3().crossVectors(t.b, t.c)) / 6;
        const fn = t.getNormal(new THREE.Vector3());
        for (let c = 0; c < 3; c++) expect(new THREE.Vector3().fromBufferAttribute(nor, k + c).dot(fn), name).toBeGreaterThan(0);
      }
      expect(volume, name).toBeGreaterThan(0);
    }
  });

  it('no shell vertex pokes through a part', () => {
    for (const [name, i] of PARTS) {
      const shell = mesh(rig, `shell_${i}`);
      const shellProbe = probe(shell), partProbe = probe(mesh(rig, name));
      const pos = shell.geometry.getAttribute('position'), nor = shell.geometry.getAttribute('normal');
      const ray = new THREE.Raycaster();
      ray.near = 1e-6;
      let covered = 0;
      for (let k = 0; k < pos.count; k++) {
        const v = new THREE.Vector3().fromBufferAttribute(pos, k);
        const n = new THREE.Vector3().fromBufferAttribute(nor, k).normalize();
        ray.set(v, n);
        ray.far = REACH;
        if (ray.intersectObject(partProbe, false).length === 0) continue;
        covered++;
        ray.far = Infinity;
        expect(ray.intersectObjects([shellProbe, partProbe], false)[0].object, `${name} vertex ${k}`).toBe(partProbe);
      }
      expect(covered, name).toBeGreaterThan(20);
    }
  });

  it('the shell is recessed under the parts', () => {
    // compared with the same type without parts: vertices under the bumper move in by its depth, under the panel by
    // its thickness, each plus RECESS_GAP; vertices away from the parts stay put
    const L2 = gvb15g.sections[0].length / 2;
    const pos = mesh(rig, 'shell_0').geometry.getAttribute('position');
    const plain = mesh(buildRig({ ...type, detail: { ...type.detail!, parts: [] } }), 'shell_0').geometry.getAttribute('position');
    expect(pos.count).toBe(plain.count);
    let underBumper = 0, underPanel = 0;
    for (let k = 0; k < pos.count; k++) {
      const p = new THREE.Vector3().fromBufferAttribute(plain, k);
      const moved = p.distanceTo(new THREE.Vector3().fromBufferAttribute(pos, k));
      const d = L2 - p.x;
      if (d > 0.01 && d < 0.29 && p.y > 0.51 && p.y < 0.69) {
        // the sweep is up to 5 % thinner next to the path corner at z = 0.5 (no mitre)
        expect(moved).toBeGreaterThanOrEqual(0.95 * 0.2 + 0.002);
        underBumper++;
      } else if (d > 0.01 && d < 0.14 && p.y > 0.76 && p.y < 2.39) {
        expect(moved).toBeGreaterThanOrEqual(0.02 + 0.002 - 1e-4);
        underPanel++;
      } else if (d > 0.5 || p.y > 2.6 || p.y < 0.4) {
        expect(moved).toBe(0);
      }
    }
    expect(underBumper).toBeGreaterThan(10);
    expect(underPanel).toBeGreaterThan(10);
  });

  it('lights and signs land on the outermost surface', () => {
    const light = mesh(rig, 'light_headlights_0');
    const panel = probe(mesh(rig, 'part_frontPanel'));
    const p = light.position;
    const hit = new THREE.Raycaster(new THREE.Vector3(p.x + 1, p.y, p.z), new THREE.Vector3(-1, 0, 0)).intersectObject(panel, false)[0];
    expect(hit).toBeDefined();
    const gap = p.x - hit.point.x;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(LIGHT_OFFSET + 1e-6);
  });

  it('parts bend with their body', () => {
    const r = buildRig(type);
    const body = r.getObjectByName('body_0')!;
    const part = mesh(r, 'part_bumper');
    r.updateMatrixWorld(true);
    const before = new THREE.Box3().setFromObject(part);
    body.rotation.y = 0.3;
    r.updateMatrixWorld(true);
    const after = new THREE.Box3().setFromObject(part);
    expect(after.equals(before)).toBe(false);
    const v = new THREE.Vector3().fromBufferAttribute(part.geometry.getAttribute('position'), 0);
    expect(v.clone().applyMatrix4(part.matrixWorld).distanceTo(v.clone().applyMatrix4(body.matrixWorld))).toBeLessThan(1e-9);
  });

  it('a single-section vehicle shapes both ends and its rear parts sit on the rear shell (I4)', () => {
    const L = 12;
    const bus: VehicleType = {
      ...type,
      specs: { ...type.specs, length: L },
      sections: [{ ...type.sections[0], length: L, doors: [], runningGear: [{ kind: 'bogie', x: 3 }, { kind: 'bogie', x: -3 }] }],
    };
    expect(validateType(bus).ok).toBe(true);
    const root = buildRig(bus);
    const pos = mesh(root, 'shell_0').geometry.getAttribute('position');
    const plain = mesh(buildRig({ ...bus, detail: { ...bus.detail!, parts: [] } }), 'shell_0').geometry.getAttribute('position');
    const widthAt = (x: number) => {
      let w = 0;
      for (let k = 0; k < plain.count; k++) if (Math.abs(plain.getX(k) - x) < 1e-6 && Math.abs(plain.getY(k) - 1.5) < 0.3) w = Math.max(w, Math.abs(plain.getZ(k)));
      return w;
    };
    // both extremes follow the silhouette (half-width 0.5 at d = 0 near y = 1.5), not the 1.2 m box
    expect(widthAt(L / 2)).toBeGreaterThan(0.4);
    expect(widthAt(L / 2)).toBeLessThan(0.6);
    expect(widthAt(-L / 2)).toBeCloseTo(widthAt(L / 2), 5);
    // the rear copies are on body_0, at the rear extreme, and the rear shell is recessed under them
    for (const id of ['bumper', 'frontPanel']) {
      const part = mesh(root, `part_${id}_rear`);
      expect(part.parent!.name).toBe('body_0');
      const box = new THREE.Box3().setFromBufferAttribute(part.geometry.getAttribute('position') as THREE.BufferAttribute);
      expect(box.min.x).toBeCloseTo(-L / 2, 5);
    }
    let recessedRear = 0;
    for (let k = 0; k < pos.count; k++) {
      if (plain.getX(k) < -L / 2 + 0.3 && new THREE.Vector3().fromBufferAttribute(plain, k).distanceTo(new THREE.Vector3().fromBufferAttribute(pos, k)) > 0.02) recessedRear++;
    }
    expect(recessedRear).toBeGreaterThan(10);
  });

  it('glb export contains parts', async () => {
    const gltf = await new GLTFLoader().parseAsync(await exportGlb(rig), '');
    const names: string[] = [];
    gltf.scene.traverse((o) => names.push(o.name));
    for (const [name] of PARTS) expect(names).toContain(name);
  });
});
