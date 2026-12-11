import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets } from '@vs/vehicle-type';
import { buildBody } from '../src/body';

const bodies = () => gvb15g.sections.map((_, i) => buildBody(gvb15g, i));
const bboxOf = (objs: THREE.Object3D[]) => {
  const box = new THREE.Box3();
  for (const o of objs) {
    o.updateMatrixWorld(true);
    box.union(new THREE.Box3().setFromObject(o));
  }
  return box;
};

describe('buildBody', () => {
  it('bodies span exactly specs.length', () => {
    const box = bboxOf(bodies());
    expect(box.max.x - box.min.x).toBeCloseTo(30.0, 3);
  });

  it('width and height match specs', () => {
    const box = bboxOf(bodies());
    expect(box.max.z - box.min.z).toBeCloseTo(2.4, 3);
    expect(box.max.y).toBeCloseTo(3.45, 3);
  });

  it('floor top at floorHeight', () => {
    gvb15g.sections.forEach((_, i) => {
      const b = buildBody(gvb15g, i);
      const floor = b.getObjectByName(`floor_${i}`)!;
      expect(floor).toBeInstanceOf(THREE.Mesh);
      b.updateMatrixWorld(true);
      expect(new THREE.Box3().setFromObject(floor).max.y).toBeCloseTo(0.31, 3);
    });
  });

  it('nose narrows towards the front', () => {
    const b = buildBody(gvb15g, 0);
    const shell = b.getObjectByName('shell_0') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    let maxX = -Infinity;
    for (let k = 0; k < pos.count; k++) maxX = Math.max(maxX, pos.getX(k));
    let minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getX(k) >= maxX - 0.05) {
        minZ = Math.min(minZ, pos.getZ(k));
        maxZ = Math.max(maxZ, pos.getZ(k));
      }
    }
    const last = gvb15g.sections[0].nose!.stations.at(-1)!;
    expect(maxZ - minZ).toBeLessThan(2.4 * last.widthScale + 0.01);
    expect(maxZ - minZ).toBeGreaterThan(1.0);
  });

  it('rear nose narrows at the rear extreme', () => {
    const i = gvb15g.sections.length - 1;
    const shell = buildBody(gvb15g, i).getObjectByName(`shell_${i}`) as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    let minX = Infinity;
    for (let k = 0; k < pos.count; k++) minX = Math.min(minX, pos.getX(k));
    let minZ = Infinity, maxZ = -Infinity;
    for (let k = 0; k < pos.count; k++) {
      if (pos.getX(k) <= minX + 0.05) {
        minZ = Math.min(minZ, pos.getZ(k));
        maxZ = Math.max(maxZ, pos.getZ(k));
      }
    }
    expect(maxZ - minZ).toBeLessThan(2.4 * 0.9 + 0.01);
  });

  it('body origin at centre, top of rail', () => {
    const offs = sectionOffsets(gvb15g);
    bodies().forEach((b, i) => {
      expect(b.name).toBe(`body_${i}`);
      expect(b.position.y).toBe(0);
      expect(b.position.x).toBe(offs[i]);
      expect(b.getObjectByName(`shell_${i}`)).toBeInstanceOf(THREE.Mesh);
    });
  });

  it('shell normals point outwards on the side walls', () => {
    const shell = buildBody(gvb15g, 1).getObjectByName('shell_1') as THREE.Mesh;
    const pos = shell.geometry.getAttribute('position');
    const nor = shell.geometry.getAttribute('normal');
    let checked = 0;
    for (let k = 0; k < pos.count; k++) {
      if (Math.abs(pos.getZ(k)) > 1.19 && pos.getY(k) > 1 && pos.getY(k) < 2.5 && Math.abs(nor.getZ(k)) > 0.5) {
        expect(Math.sign(nor.getZ(k))).toBe(Math.sign(pos.getZ(k)));
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
