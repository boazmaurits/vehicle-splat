import type * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import type { VehicleType } from '@vs/vehicle-type';

/** Binary glTF (.glb) of `root`, with names and userData (as `extras`) preserved. */
export async function exportGlb(root: THREE.Object3D): Promise<ArrayBuffer> {
  const result = await new GLTFExporter().parseAsync(root, { binary: true });
  if (!(result instanceof ArrayBuffer)) throw new Error('GLTFExporter did not return binary output');
  return result;
}

/** Sidecar `vehicle.json` content: the full type definition plus the build mode. */
export function vehicleJson(type: VehicleType, mode: 'A' | 'B' | 'rig'): object {
  return { schemaVersion: 1, typeId: type.id, specs: type.specs, mode, type };
}
