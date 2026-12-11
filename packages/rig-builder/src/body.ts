import * as THREE from 'three';
import { sectionOffsets, type NoseDef, type VehicleType } from '@vs/vehicle-type';
import { loftSection, sampleNose, type Aperture } from './loft';

const FLOOR_THICKNESS = 0.05;
const FLOOR_SIDE_INSET = 0.3; // per side, keeps the floor box inside the (possibly narrowed) shell
const FLOOR_END_INSET = 0.01;
const NOSE_STEPS = 8;

// Double-sided: the shell has door openings, so its inside is visible (roof, far wall) through an open door.
const shellMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide });
const floorMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.7, metalness: 0.1 });

/** Door openings of section i, cut into its shell: door width x door height from floorHeight. */
export function shellApertures(type: VehicleType, i: number): Aperture[] {
  const fh = type.specs.floorHeight;
  return type.sections[i].doors.map((d) => ({ side: d.side, x0: d.x - d.width / 2, x1: d.x + d.width / 2, y0: fh, y1: fh + d.height }));
}

/**
 * Floor slab, top at floorHeight. Plan outline is a rectangle (width - 2*inset wide) that, in a nose section,
 * tapers with the nose widthScale so it stays inside the narrowed shell.
 */
function floorGeometry(type: VehicleType, i: number, nose?: { atFront: boolean; def: NoseDef }): THREE.BufferGeometry {
  const section = type.sections[i];
  const hw = type.specs.width / 2 - FLOOR_SIDE_INSET;
  const half = section.length / 2 - FLOOR_END_INSET;
  const sign = nose?.atFront ? 1 : -1;
  const noseLen = nose ? Math.min(nose.def.length, section.length) : 0;
  // (x, half-width) along the nose end, from the start of the nose to the extreme.
  const edge: [number, number][] = [];
  if (nose && noseLen > 0) {
    const x0 = sign * (section.length / 2 - noseLen);
    for (let k = 0; k <= NOSE_STEPS; k++) {
      const t = k / NOSE_STEPS;
      const x = k === NOSE_STEPS ? sign * half : x0 + (sign * half - x0) * t;
      edge.push([x, hw * sampleNose(nose.def, t).widthScale]);
    }
  } else {
    edge.push([sign * half, hw]);
  }
  const outline: [number, number][] = [[-sign * half, hw], ...edge, ...[...edge].reverse().map(([x, w]) => [x, -w] as [number, number]), [-sign * half, -hw]];
  const shape = new THREE.Shape(outline.map(([x, w]) => new THREE.Vector2(x, w)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: FLOOR_THICKNESS, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2); // (x, w, e) -> (x, e, -w)
  geo.translate(0, type.specs.floorHeight - FLOOR_THICKNESS, 0);
  return geo;
}

/** Group `body_{i}` (shell_{i} + floor_{i}) positioned at its section offset; origin on the centreline at top of rail. */
export function buildBody(type: VehicleType, i: number): THREE.Group {
  const section = type.sections[i];
  const last = type.sections.length - 1;
  const { floorHeight, width } = type.specs;

  const nose = section.nose && (i === 0 || i === last) ? { atFront: i === 0, def: section.nose } : undefined;
  const group = new THREE.Group();
  group.name = `body_${i}`;
  group.position.set(sectionOffsets(type)[i], 0, 0);

  const shell = new THREE.Mesh(loftSection(type.crossSection, section.length, nose, 4, floorHeight, shellApertures(type, i)), shellMaterial());
  shell.name = `shell_${i}`;

  const floor = new THREE.Mesh(floorGeometry(type, i, nose), floorMaterial());
  floor.name = `floor_${i}`;

  group.add(shell, floor);
  return group;
}
