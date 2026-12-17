import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { createVehicle } from '../src';

const R = 25;

function posed() {
  const root = buildRig(gvb15g);
  const v = createVehicle(root, gvb15g);
  const rest = [0, 1, 2, 3].map((j) => (root.getObjectByName(`bellows_${j}`) as THREE.Mesh).geometry.clone());
  const restNormals = rest.map((g) => faceNormals(g));
  const len = gvb15g.sections.map((s) => s.length);
  for (let j = 0; j < 4; j++) {
    const seg = len[j] / 2 + gvb15g.jointGap + len[j + 1] / 2;
    v.setJoint(j, 2 * Math.asin(seg / (2 * R)));
  }
  v.update();
  return { root, v, rest, restNormals };
}

function faceNormals(g: THREE.BufferGeometry): THREE.Vector3[] {
  const p = g.getAttribute('position'), idx = g.getIndex()!;
  const out: THREE.Vector3[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < idx.count; i += 3) {
    a.fromBufferAttribute(p, idx.getX(i)); b.fromBufferAttribute(p, idx.getX(i + 1)); c.fromBufferAttribute(p, idx.getX(i + 2));
    out.push(new THREE.Vector3().subVectors(b, a).cross(c.clone().sub(a)).normalize());
  }
  return out;
}

describe('bellows', () => {
  it('bellows endpoints coincide with body ends at R=25', () => {
    const { root, v, rest } = posed();
    for (let j = 0; j < 4; j++) {
      const g = (root.getObjectByName(`bellows_${j}`) as THREE.Mesh).geometry;
      const pos = g.getAttribute('position'), bl = g.getAttribute('_blend');
      const rp = rest[j].getAttribute('position');
      const lenA = gvb15g.sections[j].length, lenB = gvb15g.sections[j + 1].length;
      const a = new THREE.Vector3(), r = new THREE.Vector3();
      let n0 = 0, n1 = 0;
      for (let i = 0; i < pos.count; i++) {
        a.fromBufferAttribute(pos, i);
        r.fromBufferAttribute(rp, i);
        if (bl.getX(i) === 0) {
          // rest ring is on body j's rear plane: local x = -lenA/2
          const expected = new THREE.Vector3(-lenA / 2, r.y, r.z).applyMatrix4(v.getBodyTransform(j));
          expect(a.distanceTo(expected)).toBeLessThan(0.005);
          n0++;
        } else if (bl.getX(i) === 1) {
          const expected = new THREE.Vector3(lenB / 2, r.y, r.z).applyMatrix4(v.getBodyTransform(j + 1));
          expect(a.distanceTo(expected)).toBeLessThan(0.005);
          n1++;
        }
      }
      expect(n0).toBeGreaterThan(0);
      expect(n1).toBe(n0);
    }
  });

  it('no bellows triangle flips at R=25', () => {
    const { root, restNormals } = posed();
    for (let j = 0; j < 4; j++) {
      const g = (root.getObjectByName(`bellows_${j}`) as THREE.Mesh).geometry;
      const now = faceNormals(g);
      now.forEach((n, i) => expect(n.dot(restNormals[j][i])).toBeGreaterThanOrEqual(0));
    }
  });

  it('bellows at rest pose stays at rest', () => {
    const root = buildRig(gvb15g);
    const g0 = (root.getObjectByName('bellows_0') as THREE.Mesh).geometry;
    const before = Array.from(g0.getAttribute('position').array);
    createVehicle(root, gvb15g).update();
    const after = Array.from(g0.getAttribute('position').array);
    after.forEach((x, i) => expect(x).toBeCloseTo(before[i], 5));
  });
});
