import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { gvb15g } from '@vs/vehicle-type';
import { buildBody } from '../src/body';
import { cornerIndices } from '../src/corners';
import { TriangleGrid } from '../src/triGrid';

describe('TriangleGrid (R19)', () => {
  it('gives the same hits as a double-sided three.js raycast', () => {
    const shell = buildBody(gvb15g, 0).getObjectByName('shell_0') as THREE.Mesh;
    const probe = new THREE.Mesh(shell.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    probe.updateMatrixWorld(true);
    const grid = new TriangleGrid(shell.geometry);
    const ray = new THREE.Raycaster();
    let seed = 3;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5;
    let hits = 0;
    for (let k = 0; k < 200; k++) {
      const o = new THREE.Vector3(rnd() * 12, 1.8 + rnd() * 4, rnd() * 4);
      const dir = k % 2 ? new THREE.Vector3(rnd(), rnd(), rnd()).normalize() : new THREE.Vector3(0, 0, Math.sign(-o.z) || 1);
      const far = k % 3 ? Infinity : 0.5;
      ray.set(o, dir);
      ray.far = far;
      const want = ray.intersectObject(probe, false).map((h) => [h.distance, ...h.face!.normal.toArray()]);
      const got = grid.intersect(o, dir, 0, far).map((h) => [h.distance, ...h.normal.toArray()]);
      expect(got).toEqual(want);
      hits += want.length;
    }
    expect(hits).toBeGreaterThan(50);
  });

  it('cornerIndices simplifies at 0.5 mm and always keeps the given vertices', () => {
    const noisy: [number, number][] = Array.from({ length: 11 }, (_, k) => [k * 0.1, (k % 2) * 0.0003]);
    expect(cornerIndices(noisy)).toEqual([0, 10]);
    expect(cornerIndices(noisy, undefined, [4])).toEqual([0, 4, 10]);
  });
});
