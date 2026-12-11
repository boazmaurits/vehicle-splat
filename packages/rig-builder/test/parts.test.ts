import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets } from '@vs/vehicle-type';
import { contractNames } from './names';
import { buildRig, buildBellowsGeometry, vehicleJson } from '../src';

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
    expect(n).toBe(24);
    const d = rig.getObjectByName('door_L2')!;
    expect(d.userData.door).toEqual({ id: 'L2', side: 'L', leaves: 2, width: 1.3 });
    const l0 = rig.getObjectByName('door_L2_leaf_0')!.getWorldPosition(new THREE.Vector3());
    const l1 = rig.getObjectByName('door_L2_leaf_1')!.getWorldPosition(new THREE.Vector3());
    expect(l0.x).toBeGreaterThan(l1.x);
  });

  it('door leaves are 0.04 thick, flush with shell and span floor..floor+height', () => {
    const leaf = rig.getObjectByName('door_R2_leaf_0') as THREE.Mesh;
    const box = new THREE.Box3().setFromObject(leaf);
    expect(box.max.z - box.min.z).toBeCloseTo(0.04, 4);
    expect(box.max.z).toBeCloseTo(1.2, 4);
    expect(box.min.y).toBeCloseTo(0.31, 4);
    expect(box.max.y).toBeCloseTo(0.31 + 2.05, 4);
  });

  it('bogie, pantograph chain, lights and signs', () => {
    const b = new THREE.Box3().setFromObject(rig.getObjectByName('bogie_0_0')!);
    expect(b.max.x - b.min.x).toBeCloseTo(2.0, 4);
    expect(b.max.z - b.min.z).toBeCloseTo(2.2, 4);
    const panto = rig.getObjectByName('pantograph')!;
    expect(panto.position.y).toBeCloseTo(3.45, 6);
    expect(panto.getObjectByName('panto_lower')!.getObjectByName('panto_upper')!.getObjectByName('panto_head')).toBeDefined();
    const head = rig.getObjectByName('panto_head')!;
    expect(new THREE.Box3().setFromObject(head).getSize(new THREE.Vector3()).z).toBeCloseTo(1.6, 3);
    const l = rig.getObjectByName('light_headlights_0') as THREE.Mesh;
    expect(l.userData.light).toBe('headlights');
    const mat = l.material as THREE.MeshStandardMaterial;
    expect(mat.emissiveIntensity).toBe(0);
    expect((rig.getObjectByName('light_headlights_1') as THREE.Mesh).material).not.toBe(mat);
    expect(l.position.x).toBeCloseTo(3.65 + 0.005, 6);
    const sign = rig.getObjectByName('sign_front') as THREE.Mesh;
    expect(sign.userData.sign).toEqual({ id: 'front', kind: 'destination' });
    expect(rig.getObjectByName('fleet_1')!.userData.sign).toEqual({ id: 'fleet_1', kind: 'fleet' });
    const sl = rig.getObjectByName('sign_side_L')!;
    expect(sl.position.z).toBeCloseTo(-1.2 - 0.012, 6);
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

describe('sign planes vs backlights', () => {
  it('sign planes sit at least 5 mm in front of their backlight', () => {
    const rig = buildRig(gvb15g);
    const back = rig.getObjectByName('light_signBacklight_0')!;
    const sign = rig.getObjectByName('sign_front')!;
    expect(sign.position.x - back.position.x).toBeGreaterThanOrEqual(0.005); // front normal is +x
    expect(sign.position.x - back.position.x).toBeCloseTo(0.007, 6);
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
