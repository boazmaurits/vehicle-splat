import * as THREE from 'three';
import { gvb15g } from '@vs/vehicle-type';
import type { Vehicle } from '../src';

/**
 * Casts rays from outside through door `id` (points inside the opening, clear of the 5 cm leaf overlap when open)
 * and lists unexpected first hits on or outside the wall line: closed, anything but a leaf of that door; open, anything.
 */
export function nearWallHits(v: Vehicle, id: string, open: boolean): string[] {
  v.object3d.updateMatrixWorld(true);
  const { d, i } = gvb15g.sections.flatMap((sec, i) => sec.doors.map((d) => ({ d, i }))).find((e) => e.d.id === id)!;
  const b = v.object3d.getObjectByName(`body_${i}`)!;
  const s = d.side === 'R' ? 1 : -1;
  const fh = gvb15g.specs.floorHeight;
  const ray = new THREE.Raycaster();
  const out: string[] = [];
  for (const [fx, fy] of [[0.1, 0.5], [-0.4, 0.1], [0.4, 0.1], [-0.4, 0.9], [0.4, 0.9]]) {
    const origin = b.localToWorld(new THREE.Vector3(d.x + fx * d.width, fh + fy * d.height, s * 5));
    ray.set(origin, new THREE.Vector3(0, 0, -s).transformDirection(b.matrixWorld));
    const hit = ray.intersectObject(v.object3d, true)[0];
    if (!hit) continue;
    const p = b.worldToLocal(hit.point.clone());
    if (p.z * s < 1.0) continue; // past the wall line: interior or far side
    if (!open && hit.object.name.startsWith(`door_${id}_leaf_`)) continue;
    out.push(`${hit.object.name} at z=${p.z.toFixed(3)}`);
  }
  return out;
}
