import * as THREE from 'three';
import { sectionOffsets, type Vec2, type VehicleType } from '@vs/vehicle-type';

const SCALE = 0.95;
const SEGMENTS = 8; // blend = ring index / 8, so there are SEGMENTS + 1 rings

/** Closed ring, right half bottom->roof then mirrored left half (centreline points not repeated). */
function closedRing(cs: Vec2[]): Vec2[] {
  const ring: Vec2[] = [...cs];
  for (let k = cs.length - 1; k >= 0; k--) if (cs[k][0] > 1e-9) ring.push([-cs[k][0], cs[k][1]]);
  return ring;
}

/**
 * Bellows between body j and body j+1 at rest, in vehicle-frame coordinates.
 * Ring 0 sits at body j's rear end (blend 0), the last ring at body j+1's front end (blend 1).
 * Attribute `_blend` (itemSize 1) is the glTF custom-attribute spelling; GLTFLoader returns it under the same name.
 */
export function buildBellowsGeometry(type: VehicleType, j: number): THREE.BufferGeometry {
  const offs = sectionOffsets(type);
  const x0 = offs[j] - type.sections[j].length / 2;
  const cs = type.crossSection;
  const ys = cs.map((p) => p[1]);
  const yc = (Math.min(...ys) + Math.max(...ys)) / 2;
  const ring = closedRing(cs).map(([z, y]): Vec2 => [z * SCALE, yc + (y - yc) * SCALE]);
  const m = ring.length;

  const positions: number[] = [];
  const blend: number[] = [];
  const indices: number[] = [];
  for (let r = 0; r <= SEGMENTS; r++) {
    const f = r / SEGMENTS;
    for (const [z, y] of ring) {
      positions.push(x0 - f * type.jointGap, y, z);
      blend.push(f);
    }
  }
  for (let r = 0; r < SEGMENTS; r++) {
    for (let i = 0; i < m; i++) {
      const j2 = (i + 1) % m;
      const a0 = r * m + i, a1 = r * m + j2, b0 = (r + 1) * m + i, b1 = (r + 1) * m + j2;
      indices.push(a0, b0, a1, a1, b0, b1);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('_blend', new THREE.Float32BufferAttribute(blend, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}
