import * as THREE from 'three';
import { sectionOffsets, type VehicleType } from '@vs/vehicle-type';
import { loftSection } from './loft';

const FLOOR_THICKNESS = 0.05;
const FLOOR_SIDE_INSET = 0.3; // per side, keeps the floor box inside the (possibly narrowed) shell
const FLOOR_END_INSET = 0.01;

const shellMaterial = () => new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.7, metalness: 0.1 });

/** Group `body_{i}` (shell_{i} + floor_{i}) positioned at its section offset; origin on the centreline at top of rail. */
export function buildBody(type: VehicleType, i: number): THREE.Group {
  const section = type.sections[i];
  const last = type.sections.length - 1;
  const { floorHeight, width } = type.specs;

  const nose = section.nose && (i === 0 || i === last) ? { atFront: i === 0, def: section.nose } : undefined;
  const group = new THREE.Group();
  group.name = `body_${i}`;
  group.position.set(sectionOffsets(type)[i], 0, 0);

  const shell = new THREE.Mesh(loftSection(type.crossSection, section.length, nose, 4, floorHeight), shellMaterial());
  shell.name = `shell_${i}`;

  const floorLen = section.length - 2 * FLOOR_END_INSET;
  const floor = new THREE.Mesh(
    new THREE.BoxGeometry(floorLen, FLOOR_THICKNESS, width - 2 * FLOOR_SIDE_INSET),
    shellMaterial(),
  );
  floor.name = `floor_${i}`;
  floor.position.y = floorHeight - FLOOR_THICKNESS / 2;

  group.add(shell, floor);
  return group;
}
