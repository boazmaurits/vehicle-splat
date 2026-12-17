import * as THREE from 'three';
import type { VehicleType } from '@vs/vehicle-type';
import { buildBody } from './body';
import { buildBellowsGeometry } from './bellows';
import { addParts } from './parts';
import { addDetailParts } from './detailParts';

/** Root Group `vehicle` following the naming contract: flat `body_i` siblings plus `bellows_j` between them. */
export function buildRig(type: VehicleType): THREE.Group {
  return buildRigWithReport(type).root;
}

/** Like `buildRig`, plus warnings about planes that found no shell surface and kept their authored position. */
export function buildRigWithReport(type: VehicleType): { root: THREE.Group; warnings: string[] } {
  const warnings: string[] = [];
  const warn = (msg: string) => warnings.push(msg);
  const root = new THREE.Group();
  root.name = 'vehicle';
  root.userData = { typeId: type.id, schemaVersion: 1 };

  const counters = { light: new Map<string, number>(), fleet: 0 };
  type.sections.forEach((_, i) => {
    const body = buildBody(type, i);
    addDetailParts(type, i, body);
    addParts(type, i, body, counters, warn);
    root.add(body);
  });

  for (let j = 0; j < type.sections.length - 1; j++) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.9, side: THREE.DoubleSide });
    const bellows = new THREE.Mesh(buildBellowsGeometry(type, j), mat);
    bellows.name = `bellows_${j}`;
    root.add(bellows);
  }
  return { root, warnings };
}
