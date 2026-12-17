import * as THREE from 'three';
import { endRegionStart, regionEnds, type DoorDef, type PlaneDef, type VehicleType } from '@vs/vehicle-type';

const LEAF_THICKNESS = 0.04;
const LIGHT_OFFSET = 0.005;
const SIGN_OFFSET = 0.008; // signs/fleet sit slightly proud of the shell; polygonOffset handles the rest
const WALL_INSET = 0.05;
const WALL_THICKNESS = 0.02;
const WALL_HEIGHT = 2.2;
const SEAT_PITCH = 1.6;
const SEAT_DEPTH = 0.45;
const SEAT_HEIGHT = 0.45;
const POLE_RADIUS = 0.025;
const POLE_INSET = 0.3;
const POLE_COLOR = '#f2c200';

/** Mutable counters so light_{name}_{k} and fleet_{k} are unique across the whole rig. */
export interface PartCounters {
  light: Map<string, number>;
  fleet: number;
}

const sideSign = (side: 'L' | 'R') => (side === 'R' ? 1 : -1);

function planeNormal(side: PlaneDef['side']): THREE.Vector3 {
  switch (side) {
    case 'R': return new THREE.Vector3(0, 0, 1);
    case 'L': return new THREE.Vector3(0, 0, -1);
    case 'front': return new THREE.Vector3(1, 0, 0);
    case 'rear': return new THREE.Vector3(-1, 0, 0);
  }
}

const PROBE_DISTANCE = 10;

/**
 * Plane mesh facing outward along its side normal, projected onto the outer surface (the shell and any detail parts):
 * the authored position only fixes the in-plane coordinates; along the normal the plane is moved to the outermost
 * surface hit of its centre and corners (raycast from outside towards -n) and then pushed `offset` further out. If no
 * ray hits a surface the authored position is kept and `warn` is called with the plane's node name.
 */
function planeMesh(def: PlaneDef, name: string, material: THREE.Material, offset: number, surfaces: THREE.Mesh[], warn: (msg: string) => void): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(def.size[0], def.size[1]), material);
  const n = planeNormal(def.side);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n);
  const p = new THREE.Vector3(...def.position);
  const u = new THREE.Vector3(1, 0, 0).applyQuaternion(mesh.quaternion);
  const v = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion);
  const ray = new THREE.Raycaster();
  let outermost = -Infinity; // shell position along n, relative to the authored plane
  for (const [a, b] of [[0, 0], [-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const q = p.clone().addScaledVector(u, (a * def.size[0]) / 2).addScaledVector(v, (b * def.size[1]) / 2);
    ray.set(q.addScaledVector(n, PROBE_DISTANCE), n.clone().negate());
    const hit = ray.intersectObjects(surfaces, false)[0];
    if (hit) outermost = Math.max(outermost, PROBE_DISTANCE - hit.distance);
  }
  if (!Number.isFinite(outermost)) warn(`${name}: kept authored position, no shell surface found`);
  mesh.position.copy(p).addScaledVector(n, (Number.isFinite(outermost) ? outermost : 0) + offset);
  return mesh;
}

function buildDoor(type: VehicleType, d: DoorDef): THREE.Group {
  const { floorHeight, width } = type.specs;
  const s = sideSign(d.side);
  const group = new THREE.Group();
  group.name = `door_${d.id}`;
  group.position.set(d.x, 0, s * (width / 2));
  group.userData.door = { id: d.id, side: d.side, leaves: d.leaves, width: d.width };

  const leafW = d.width / d.leaves;
  for (let k = 0; k < d.leaves; k++) {
    const leaf = new THREE.Mesh(
      new THREE.BoxGeometry(leafW, d.height, LEAF_THICKNESS),
      new THREE.MeshStandardMaterial({ color: 0x3a4a5a, roughness: 0.5, metalness: 0.2 }),
    );
    leaf.name = `door_${d.id}_leaf_${k}`;
    // leaf 0 is the more forward (+x) leaf; outer face flush with the shell wall
    const xc = d.leaves === 1 ? 0 : (k === 0 ? 1 : -1) * leafW / 2;
    leaf.position.set(xc, floorHeight + d.height / 2, -s * (LEAF_THICKNESS / 2));
    leaf.userData.door = { ...group.userData.door };
    group.add(leaf);
  }
  return group;
}

function buildInterior(type: VehicleType, i: number): THREE.Group {
  const section = type.sections[i];
  const { floorHeight, width } = type.specs;
  const group = new THREE.Group();
  group.name = `interior_${i}`;

  // Keep walls out of the end region (silhouette or tapered nose) so they never poke through the shell.
  const half = section.length / 2 - WALL_INSET;
  let x0 = -half, x1 = half;
  for (const end of regionEnds(type, i)) {
    const regionLen = endRegionStart(type, i, end);
    if (regionLen === undefined) continue;
    if (end === 'front') x1 -= regionLen;
    else x0 += regionLen;
  }
  const zWall = width / 2 - WALL_INSET - WALL_THICKNESS / 2;

  const wallMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d0, roughness: 0.9 });
  const seatMat = new THREE.MeshStandardMaterial({ color: 0x2f4f7f, roughness: 0.8 });
  const poleMat = new THREE.MeshStandardMaterial({ color: POLE_COLOR, roughness: 0.4, metalness: 0.3 });

  for (const side of ['L', 'R'] as const) {
    const s = sideSign(side);
    // Wall segments and seat blocks fill the gaps between this side's door openings.
    const doors = section.doors.filter((d) => d.side === side).sort((a, b) => a.x - b.x);
    const gaps: [number, number][] = [];
    let cursor = x0;
    for (const d of doors) {
      gaps.push([cursor, Math.min(x1, d.x - d.width / 2)]);
      cursor = Math.max(cursor, d.x + d.width / 2);
    }
    gaps.push([cursor, x1]);

    let w = 0;
    for (const [a, b] of gaps) {
      if (b - a < 0.01) continue;
      const wall = new THREE.Mesh(new THREE.BoxGeometry(b - a, WALL_HEIGHT - floorHeight, WALL_THICKNESS), wallMat);
      wall.name = `interior_${i}_wall_${side}${w++}`;
      wall.position.set((a + b) / 2, floorHeight + (WALL_HEIGHT - floorHeight) / 2, s * zWall);
      group.add(wall);
    }

    // Seat blocks: one per 1.6 m of wall between this side's doors.
    let n = 0;
    for (const [a, b] of gaps) {
      const count = Math.floor((b - a) / SEAT_PITCH + 1e-9);
      const start = a + ((b - a) - count * SEAT_PITCH) / 2;
      for (let k = 0; k < count; k++) {
        const seat = new THREE.Mesh(new THREE.BoxGeometry(SEAT_PITCH - 0.2, SEAT_HEIGHT, SEAT_DEPTH), seatMat);
        seat.name = `interior_${i}_seat_${side}${n++}`;
        seat.position.set(start + (k + 0.5) * SEAT_PITCH, floorHeight + SEAT_HEIGHT / 2, s * (zWall - WALL_THICKNESS / 2 - SEAT_DEPTH / 2));
        group.add(seat);
      }
    }

    // Poles at the door edges.
    let p = 0;
    for (const d of doors) {
      for (const e of [-1, 1]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(POLE_RADIUS, POLE_RADIUS, WALL_HEIGHT - floorHeight, 12), poleMat);
        pole.name = `interior_${i}_pole_${side}${p++}`;
        pole.position.set(d.x + (e * d.width) / 2, floorHeight + (WALL_HEIGHT - floorHeight) / 2, s * (width / 2 - POLE_INSET));
        group.add(pole);
      }
    }
  }
  return group;
}

const ARM_THICKNESS = 0.05;
const BOGIE_CLEARANCE = 0.05; // bogie box bottom above top of rail

function buildPantograph(type: VehicleType, x: number): THREE.Group {
  const arm = (len: number, name: string) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(len, ARM_THICKNESS, ARM_THICKNESS), new THREE.MeshStandardMaterial({ color: 0x555555 }));
    m.name = name;
    m.position.x = len / 2;
    return m;
  };
  const LOWER = 1.2, UPPER = 1.2;
  const REST = [0.05, -0.1, 0.05]; // lower, upper (relative), head (relative) rotation about z
  const restHeadX = LOWER * Math.cos(REST[0]) + UPPER * Math.cos(REST[0] + REST[1]);
  const group = new THREE.Group();
  group.name = 'pantograph';
  // The folded assembly is centred on the authored x (base at x - restHeadX/2) and lifted by half the arm thickness
  // so the arms rest on the roof instead of inside it.
  group.position.set(x - restHeadX / 2, type.specs.height + ARM_THICKNESS / 2, 0);

  // Kinematic chain: rotating lower moves upper and head. Folded at rest (arms nearly flat, pointing +x).
  const lower = new THREE.Group();
  lower.name = 'panto_lower';
  lower.rotation.z = REST[0];
  lower.add(arm(LOWER, 'panto_lower_arm'));
  const upper = new THREE.Group();
  upper.name = 'panto_upper';
  upper.position.x = LOWER;
  upper.rotation.z = REST[1];
  upper.add(arm(UPPER, 'panto_upper_arm'));
  const head = new THREE.Group();
  head.name = 'panto_head';
  head.position.x = UPPER;
  head.rotation.z = REST[2];
  const bar = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.04, 1.6), new THREE.MeshStandardMaterial({ color: 0x777777 }));
  bar.name = 'panto_head_bar';
  head.add(bar);

  upper.add(head);
  lower.add(upper);
  group.add(lower);
  return group;
}

/** Adds doors, running gear, pantograph, lights, signs, fleet planes and interior to `body` (section-local coordinates). */
export function addParts(type: VehicleType, i: number, body: THREE.Group, counters: PartCounters, warn: (msg: string) => void = () => {}): void {
  const section = type.sections[i];
  // Raycast probes in body-local coordinates (identity transform), double-sided so either winding is hit: the shell
  // and the detail parts (part_*), so planes snap to the outermost of them.
  const shell = body.getObjectByName(`shell_${i}`) as THREE.Mesh;
  const surfaces = [shell, ...body.children.filter((c): c is THREE.Mesh => c instanceof THREE.Mesh && c.name.startsWith('part_'))];
  const probes = surfaces.map((m) => {
    const p = new THREE.Mesh(m.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    p.updateMatrixWorld(true);
    return p;
  });

  body.add(buildInterior(type, i));
  for (const d of section.doors) body.add(buildDoor(type, d));

  // Bogie box from 5 cm above the rail up to the underside of the shell; the mesh origin stays at the pivot (y = 0).
  const underside = Math.min(...type.crossSection.map((p) => p[1]));
  const bogieH = Math.max(0.1, underside - BOGIE_CLEARANCE);
  section.runningGear.forEach((g, k) => {
    const geo = new THREE.BoxGeometry(2.0, bogieH, 2.2).translate(0, BOGIE_CLEARANCE + bogieH / 2, 0);
    const bogie = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.8 }));
    bogie.name = `bogie_${i}_${k}`;
    bogie.position.set(g.x, 0, 0);
    body.add(bogie);
  });

  if (section.pantograph) body.add(buildPantograph(type, section.pantograph.x));

  // signBacklight is driven on the destination-sign material by the loader; no separate (hidden) plane is emitted.
  for (const l of section.lights) {
    if (l.name === 'signBacklight') continue;
    const color = new THREE.Color(l.color);
    const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0 });
    const k = counters.light.get(l.name) ?? 0;
    counters.light.set(l.name, k + 1);
    const name = `light_${l.name}_${k}`;
    const mesh = planeMesh(l, name, mat, LIGHT_OFFSET, probes, warn);
    mesh.name = name;
    mesh.userData.light = l.name;
    body.add(mesh);
  }

  const blackSign = () => new THREE.MeshStandardMaterial({ color: 0x000000, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  for (const s of section.signs) {
    const name = `sign_${s.id}`;
    const mesh = planeMesh(s, name, blackSign(), SIGN_OFFSET, probes, warn);
    mesh.name = name;
    mesh.userData.sign = { id: s.id, kind: 'destination' };
    body.add(mesh);
  }
  for (const f of section.fleetNumbers) {
    const k = counters.fleet++;
    const name = `fleet_${k}`;
    const mesh = planeMesh(f, name, blackSign(), SIGN_OFFSET, probes, warn);
    mesh.name = name;
    mesh.userData.sign = { id: `fleet_${k}`, kind: 'fleet' };
    body.add(mesh);
  }
}
