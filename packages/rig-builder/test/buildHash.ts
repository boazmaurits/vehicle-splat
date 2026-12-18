import * as THREE from 'three';
import type { VehicleType } from '@vs/vehicle-type';
import { buildRig } from '../src/buildRig';

/**
 * FNV-1a (32 bit) over every mesh's name, world matrix (float64 bytes), position bytes and index bytes in
 * `buildRig(type)`, in traversal order. The matrix catches a mesh moved by its node, not its geometry.
 */
export function buildHash(type: VehicleType): string {
  let h = 0x811c9dc5;
  const feed = (bytes: Uint8Array) => {
    for (let k = 0; k < bytes.length; k++) {
      h ^= bytes[k];
      h = Math.imul(h, 0x01000193) >>> 0;
    }
  };
  const view = (a: ArrayLike<number> & { buffer: ArrayBufferLike; byteOffset: number; byteLength: number }) =>
    new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
  const root = buildRig(type);
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = o.geometry as THREE.BufferGeometry;
    feed(new TextEncoder().encode(o.name));
    feed(view(new Float64Array(o.matrixWorld.elements)));
    feed(view(g.getAttribute('position').array as Float32Array));
    const index = g.getIndex();
    if (index) feed(view(index.array as Uint32Array));
  });
  return h.toString(16).padStart(8, '0');
}
