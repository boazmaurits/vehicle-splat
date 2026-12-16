import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets } from '@vs/vehicle-type';
import { contractNames } from './names';
import { buildRig, buildRigWithReport, buildBellowsGeometry, vehicleJson } from '../src';

describe('buildRig', () => {
  const rig = buildRig(gvb15g);

  it('rig has all contract nodes for gvb15g', () => {
    expect(rig.name).toBe('vehicle');
    expect(rig.userData).toEqual({ typeId: 'gvb-15g', schemaVersion: 1 });
    for (const name of contractNames()) expect(rig.getObjectByName(name), name).toBeDefined();
    expect(rig.getObjectByName('pantograph')!.parent!.name).toBe('body_2');
    for (let j = 0; j < 4; j++) expect(rig.getObjectByName(`bellows_${j}`)!.parent).toBe(rig);
    let headlights = 0;
    rig.traverse((o) => { if (o.name.startsWith('light_headlights_')) headlights++; });
    expect(headlights).toBeGreaterThanOrEqual(2);
  });

  it('node names are unique', () => {
    const seen = new Set<string>();
    rig.traverse((o) => {
      if (!o.name) return;
      expect(seen.has(o.name), o.name).toBe(false);
      seen.add(o.name);
    });
  });

  it('door leaves sit on the correct side', () => {
    rig.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    let n = 0;
    rig.traverse((o) => {
      const m = /^door_([LR])\d+_leaf_\d+$/.exec(o.name);
      if (!m) return;
      o.getWorldPosition(v);
      expect(m[1] === 'L' ? v.z < 0 : v.z > 0).toBe(true);
      expect((o.userData.door as { side: string }).side).toBe(m[1]);
      n++;
    });
    expect(n).toBe(gvb15g.sections.flatMap((s) => s.doors).reduce((a, d) => a + d.leaves, 0));
    const d = rig.getObjectByName('door_L2')!;
    expect(d.userData.door).toEqual({ id: 'L2', side: 'L', leaves: 2, width: 1.45 });
    const l0 = rig.getObjectByName('door_L2_leaf_0')!.getWorldPosition(new THREE.Vector3());
    const l1 = rig.getObjectByName('door_L2_leaf_1')!.getWorldPosition(new THREE.Vector3());
    expect(l0.x).toBeGreaterThan(l1.x);
  });

  it('door leaves are 0.04 thick, outer face on the wall line, span floor..floor+height', () => {
    const leaf = rig.getObjectByName('door_R2_leaf_0') as THREE.Mesh;
    const box = new THREE.Box3().setFromObject(leaf);
    expect(box.max.z - box.min.z).toBeCloseTo(0.04, 4);
    expect(box.max.z).toBeCloseTo(1.2, 4);
    expect(box.min.y).toBeCloseTo(0.31, 4);
    expect(box.max.y).toBeCloseTo(0.31 + 2.35, 4);
  });

  it('bogie, pantograph chain, lights and signs', () => {
    const b = new THREE.Box3().setFromObject(rig.getObjectByName('bogie_0_0')!);
    expect(b.max.x - b.min.x).toBeCloseTo(2.0, 4);
    expect(b.max.z - b.min.z).toBeCloseTo(2.2, 4);
    const panto = rig.getObjectByName('pantograph')!;
    expect(panto.position.y).toBeCloseTo(gvb15g.specs.height + 0.025, 6); // arms (5 cm thick) rest on the roof
    expect(panto.getObjectByName('panto_lower')!.getObjectByName('panto_upper')!.getObjectByName('panto_head')).toBeDefined();
    const head = rig.getObjectByName('panto_head')!;
    expect(new THREE.Box3().setFromObject(head).getSize(new THREE.Vector3()).z).toBeCloseTo(1.6, 3);
    const l = rig.getObjectByName('light_headlights_0') as THREE.Mesh;
    expect(l.userData.light).toBe('headlights');
    const mat = l.material as THREE.MeshStandardMaterial;
    expect(mat.emissiveIntensity).toBe(0);
    expect((rig.getObjectByName('light_headlights_1') as THREE.Mesh).material).not.toBe(mat);
    expect(l.position.x).toBeCloseTo(gvb15g.sections[0].length / 2 + 0.005, 6); // projected onto the front cap
    const sign = rig.getObjectByName('sign_front') as THREE.Mesh;
    expect(sign.userData.sign).toEqual({ id: 'front', kind: 'destination' });
    expect(rig.getObjectByName('fleet_1')!.userData.sign).toEqual({ id: 'fleet_1', kind: 'fleet' });
    const sl = rig.getObjectByName('sign_side_L')!;
    expect(sl.position.z).toBeCloseTo(-1.2 - 0.008, 6);
  });

  it('folded pantograph stays within its section and on the roof', () => {
    const body = rig.getObjectByName('body_2')!;
    body.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(rig.getObjectByName('pantograph')!);
    box.applyMatrix4(body.matrixWorld.clone().invert());
    const half = gvb15g.sections[2].length / 2;
    expect(box.min.x).toBeGreaterThanOrEqual(-half);
    expect(box.max.x).toBeLessThanOrEqual(half);
    expect(box.min.y).toBeGreaterThanOrEqual(gvb15g.specs.height - 1e-3);
    expect(Math.abs(box.min.x + box.max.x) / 2).toBeLessThan(0.1); // centred on the authored x (0)
  });

  it('bogies: origin at the pivot (y = 0), box from 5 cm above rail to under the body', () => {
    const minY = Math.min(...gvb15g.crossSection.map((p) => p[1]));
    rig.traverse((o) => {
      if (!/^bogie_\d+_\d+$/.test(o.name)) return;
      expect(o.position.y).toBe(0);
      const g = (o as THREE.Mesh).geometry;
      g.computeBoundingBox();
      expect(g.boundingBox!.min.y, o.name).toBeCloseTo(0.05, 6);
      expect(g.boundingBox!.max.y, o.name).toBeLessThanOrEqual(minY + 1e-9);
    });
  });

  it('interior has yellow poles', () => {
    const interior = rig.getObjectByName('interior_1')!;
    let poles = 0;
    interior.traverse((o) => {
      if (o instanceof THREE.Mesh && (o.material as THREE.MeshStandardMaterial).color.getHexString() === 'f2c200') poles++;
    });
    expect(poles).toBeGreaterThan(0);
  });
});

describe('door apertures', () => {
  const doors = gvb15g.sections.flatMap((sec, i) => sec.doors.map((d) => ({ d, i })));
  const fh = gvb15g.specs.floorHeight;
  /** Points inside each door rectangle (near the centre, off the leaf seam, and inset corners), section-local. */
  const samples = (d: (typeof doors)[number]['d']) =>
    [[0.1, 0.5], [-0.45, 0.05], [0.45, 0.05], [-0.45, 0.95], [0.45, 0.95]].map(([fx, fy]) => [d.x + fx * d.width, fh + fy * d.height]);

  it('the shell has a hole at every door: rays from outside miss the near wall', () => {
    const rig = buildRig(gvb15g);
    const ray = new THREE.Raycaster();
    const bad: string[] = [];
    for (const { d, i } of doors) {
      const shell = rig.getObjectByName(`shell_${i}`) as THREE.Mesh;
      const probe = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
      probe.updateMatrixWorld(true);
      const s = d.side === 'R' ? 1 : -1;
      for (const [x, y] of samples(d)) {
        ray.set(new THREE.Vector3(x, y, s * 5), new THREE.Vector3(0, 0, -s));
        const near = ray.intersectObject(probe).filter((h) => h.point.z * s > 0);
        if (near.length) bad.push(`${d.id} @ (${x.toFixed(2)}, ${y.toFixed(2)}) hits shell at z=${near[0].point.z.toFixed(3)}`);
      }
    }
    expect(bad).toEqual([]);
  });

  it('the shell is still closed next to a door', () => {
    const rig = buildRig(gvb15g);
    const ray = new THREE.Raycaster();
    const { d, i } = doors.find(({ d }) => d.id === 'R2')!;
    const shell = rig.getObjectByName(`shell_${i}`) as THREE.Mesh;
    const probe = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.updateMatrixWorld(true);
    for (const [x, y] of [[d.x + d.width / 2 + 0.05, fh + 1], [d.x, fh + d.height + 0.05], [d.x - d.width / 2 - 0.05, fh + 1]]) {
      ray.set(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));
      const hit = ray.intersectObject(probe)[0];
      expect(hit?.point.z).toBeCloseTo(1.2, 3);
    }
  });

  it('closed door: the first thing a ray through the opening hits is a leaf', () => {
    const rig = buildRig(gvb15g);
    rig.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    for (const { d, i } of doors) {
      const body = rig.getObjectByName(`body_${i}`)!;
      const s = d.side === 'R' ? 1 : -1;
      for (const [x, y] of samples(d)) {
        const o = new THREE.Vector3(x, y, s * 5).applyMatrix4(body.matrixWorld);
        ray.set(o, new THREE.Vector3(0, 0, -s));
        const hit = ray.intersectObject(rig, true)[0];
        expect(hit?.object.name, `${d.id} @ ${x.toFixed(2)},${y.toFixed(2)}`).toMatch(new RegExp(`^door_${d.id}_leaf_\\d$`));
      }
    }
  });

  it('interior walls leave the door openings free', () => {
    const rig = buildRig(gvb15g);
    rig.updateMatrixWorld(true);
    for (const { d, i } of doors) {
      const body = rig.getObjectByName(`body_${i}`)!;
      const interior = rig.getObjectByName(`interior_${i}`)!;
      const s = d.side === 'R' ? 1 : -1;
      let walls = 0;
      interior.traverse((o) => {
        if (!o.name.startsWith(`interior_${i}_wall_${d.side}`)) return;
        walls++;
        const box = new THREE.Box3().setFromObject(o);
        box.applyMatrix4(body.matrixWorld.clone().invert());
        const overlap = Math.min(box.max.x, d.x + d.width / 2) - Math.max(box.min.x, d.x - d.width / 2);
        expect(overlap, `${o.name} vs door ${d.id}`).toBeLessThanOrEqual(1e-6);
        expect(Math.sign(box.min.z + box.max.z)).toBe(s);
      });
      expect(walls).toBeGreaterThan(0);
    }
  });
});

describe('sign backlights', () => {
  it('no signBacklight planes are emitted (the loader lights the sign material itself)', () => {
    const t = structuredClone(gvb15g);
    const s = t.sections[0].signs[0];
    t.sections[0].lights.push({ name: 'signBacklight', color: '#ffb000', position: s.position, size: s.size, side: s.side });
    let n = 0;
    buildRig(t).traverse((o) => { if (o.userData.light === 'signBacklight') n++; });
    expect(n).toBe(0);
  });
});

describe('bellows', () => {
  it('bellows blend spans 0..1', () => {
    const g = buildBellowsGeometry(gvb15g, 0);
    const a = g.getAttribute('_blend');
    expect(a.itemSize).toBe(1);
    let min = Infinity, max = -Infinity;
    for (let k = 0; k < a.count; k++) { min = Math.min(min, a.getX(k)); max = Math.max(max, a.getX(k)); }
    expect(min).toBe(0);
    expect(max).toBe(1);
  });

  it('bellows spans the joint gap in vehicle frame, blend 0 at body j', () => {
    const offs = sectionOffsets(gvb15g);
    for (let j = 0; j < 4; j++) {
      const g = buildBellowsGeometry(gvb15g, j);
      const p = g.getAttribute('position'), a = g.getAttribute('_blend');
      const rearOfJ = offs[j] - gvb15g.sections[j].length / 2;
      for (let k = 0; k < p.count; k++) {
        expect(p.getX(k)).toBeCloseTo(rearOfJ - a.getX(k) * gvb15g.jointGap, 5);
      }
    }
  });
});

describe('vehicleJson', () => {
  it('wraps the type', () => {
    expect(vehicleJson(gvb15g, 'rig')).toEqual({ schemaVersion: 1, typeId: 'gvb-15g', specs: gvb15g.specs, mode: 'rig', type: gvb15g });
  });
});

/** Gap (m) between each plane point and the shell surface behind it along the plane normal; NaN when the ray misses. */
export function planeGaps(rig: THREE.Object3D): { name: string; gaps: number[] }[] {
  const out: { name: string; gaps: number[] }[] = [];
  rig.children.forEach((body) => {
    const m = /^body_(\d+)$/.exec(body.name);
    if (!m) return;
    const shell = body.getObjectByName(`shell_${m[1]}`) as THREE.Mesh;
    const probe = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.updateMatrixWorld(true);
    const ray = new THREE.Raycaster();
    for (const o of body.children) {
      if (!(o.userData.light || o.userData.sign) || !(o as THREE.Mesh).isMesh) continue;
      const g = (o as THREE.Mesh).geometry as THREE.PlaneGeometry;
      const { width: w, height: h } = g.parameters;
      const n = new THREE.Vector3(0, 0, 1).applyQuaternion(o.quaternion);
      const u = new THREE.Vector3(1, 0, 0).applyQuaternion(o.quaternion);
      const v = new THREE.Vector3(0, 1, 0).applyQuaternion(o.quaternion);
      const gaps: number[] = [];
      for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const p = o.position.clone().addScaledVector(u, (a * w) / 2).addScaledVector(v, (b * h) / 2);
        ray.set(p.clone().addScaledVector(n, 1), n.clone().negate());
        const hit = ray.intersectObject(probe)[0];
        gaps.push(hit ? hit.distance - 1 : NaN);
      }
      out.push({ name: o.name, gaps });
    }
  });
  return out;
}

describe('light, sign and fleet planes', () => {
  it('lie on the shell: every corner and the centre within 0..3 cm outside', () => {
    const rig = buildRig(gvb15g);
    const all = planeGaps(rig);
    expect(all.length).toBeGreaterThan(20);
    const bad = all.filter(({ gaps }) => gaps.some((g) => !(g >= -1e-4 && g <= 0.03)));
    expect(bad.map(({ name, gaps }) => `${name}: ${gaps.map((g) => g.toFixed(3)).join(' ')}`)).toEqual([]);
  });

  it('do not overlap each other on the same face', () => {
    const rig = buildRig(gvb15g);
    rig.updateMatrixWorld(true);
    // All planes are axis-aligned: compare those whose thin axis matches and that lie within 2 cm of each other.
    const rects: { name: string; box: THREE.Box3; thin: 'x' | 'z' }[] = [];
    rig.traverse((o) => {
      if (!(o.userData.light || o.userData.sign) || !(o as THREE.Mesh).isMesh) return;
      const box = new THREE.Box3().setFromObject(o);
      rects.push({ name: o.name, box, thin: box.max.x - box.min.x < 1e-6 ? 'x' : 'z' });
    });
    const overlaps: string[] = [];
    for (let a = 0; a < rects.length; a++) {
      for (let b = a + 1; b < rects.length; b++) {
        const A = rects[a], B = rects[b];
        if (A.thin !== B.thin) continue;
        const along = A.thin === 'x' ? 'z' : 'x';
        const near = Math.abs(A.box.min[A.thin] - B.box.min[A.thin]) < 0.02;
        const ia = Math.min(A.box.max[along], B.box.max[along]) - Math.max(A.box.min[along], B.box.min[along]);
        const iy = Math.min(A.box.max.y, B.box.max.y) - Math.max(A.box.min.y, B.box.min.y);
        if (near && ia > 1e-6 && iy > 1e-6) overlaps.push(`${A.name} / ${B.name}`);
      }
    }
    expect(overlaps).toEqual([]);
  });

  it('buildRigWithReport warns when a plane misses the shell', () => {
    const t = structuredClone(gvb15g);
    const sign = t.sections[0].signs.find((x) => x.id === 'front')!;
    sign.position = [sign.position[0], sign.position[1] + 5, sign.position[2]]; // 5 m above the roof: rays miss
    const { warnings } = buildRigWithReport(t);
    expect(warnings.some((w) => w.includes('sign_front') && w.includes('no shell surface'))).toBe(true);
  });

  it('buildRigWithReport has no warnings for gvb15g', () => {
    const { root, warnings } = buildRigWithReport(gvb15g);
    expect(warnings).toEqual([]);
    expect(root.name).toBe('vehicle');
  });
});
