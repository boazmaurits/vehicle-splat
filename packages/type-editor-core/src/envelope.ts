import * as THREE from 'three';
import { buildBody } from '@vs/rig-builder';
import { sectionOffsets, type DetailSilhouette, type VehicleType } from '@vs/vehicle-type';

/** A −x ray at exactly z = 0 runs along the shell's mirror seam; it is cast this far to the right of it. */
const SEAM_Z = 1e-4;
/** The −x ray starts this far in front of the extreme. */
const RAY_LEAD = 1;

/** Vehicle x of an end's extreme: x = xEnd − d at the front, x = xEnd + d at the rear. */
export function endX(type: VehicleType, end: 'front' | 'rear'): number {
  const offs = sectionOffsets(type);
  const last = type.sections.length - 1;
  return end === 'front' ? offs[0] + type.sections[0].length / 2 : offs[last] - type.sections[last].length / 2;
}

/**
 * The front envelope: `shell_0` built from `sil` alone (no parts), in the vehicle frame. Bumper snapping and
 * `surface` tracing use it, so a frozen part depends on the frozen silhouette only.
 */
export function envelopeShell(type: VehicleType, sil: DetailSilhouette): THREE.Mesh {
  const body = buildBody({ ...type, detail: { silhouette: sil, parts: [] } }, 0);
  body.updateMatrixWorld(true);
  return body.getObjectByName('shell_0') as THREE.Mesh;
}

/** End-local d of the front envelope at height y and half-width z: where a −x ray meets it; undefined on a miss. */
export function envelopeD(shell: THREE.Mesh, type: VehicleType, y: number, z: number): number | undefined {
  const x0 = endX(type, 'front');
  const ray = new THREE.Raycaster(new THREE.Vector3(x0 + RAY_LEAD, y, Math.max(Math.abs(z), SEAM_Z)), new THREE.Vector3(-1, 0, 0));
  const hit = ray.intersectObject(shell, false)[0];
  return hit ? x0 - hit.point.x : undefined;
}
