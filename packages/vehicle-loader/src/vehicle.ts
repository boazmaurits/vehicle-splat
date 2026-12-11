import * as THREE from 'three';
import type { LightName, VehicleType } from '@vs/vehicle-type';
import { BellowsDeformer } from './bellows';
import type { Destination } from './dotmatrix';
import { poseBodies, type SampleTrack } from './track';
import { DestinationSign, FleetSign, defaultCreateCanvas } from './signs';

export interface VehicleOptions {
  createCanvas?: () => HTMLCanvasElement;
}

interface DoorState {
  side: number; // +1 = R (+z), -1 = L (-z)
  leafWidth: number;
  leaves: { mesh: THREE.Object3D; rest: THREE.Vector3; dir: number }[];
}

interface PantoState {
  lower: THREE.Object3D;
  upper: THREE.Object3D;
  head: THREE.Object3D;
  l1: number;
  l2: number;
  baseY: number;
  rest: [number, number, number];
  restHeadX: number;
}

const OUT_TRAVEL = 0.06;
const OUT_PHASE = 0.2;
const LEAF_OVERLAP = 0.05;
const PANTO_HEAD_Y = 5.6;
const DEFAULT_LIGHT_INTENSITY = 3;
const SIGN_BACKLIGHT_ON = 1;
const SIGN_BACKLIGHT_OFF = 0.05; // dots stay faintly readable, but unlit

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export class Vehicle {
  readonly object3d: THREE.Object3D;
  readonly bodyCount: number;
  readonly opts: VehicleOptions;

  private readonly bodies: THREE.Object3D[];
  private readonly jointYaw: number[];
  private readonly jointPitch: number[];
  private readonly doors = new Map<string, DoorState>();
  private readonly lights = new Map<string, THREE.MeshStandardMaterial[]>();
  private readonly bellows: BellowsDeformer[] = [];
  private panto: PantoState | null = null;
  private readonly destSigns = new Map<string, DestinationSign>();
  private readonly fleetSigns: FleetSign[] = [];

  constructor(readonly root: THREE.Object3D, private readonly type: VehicleType, opts: VehicleOptions = {}) {
    this.object3d = root;
    this.opts = opts;
    this.bodyCount = type.sections.length;
    this.bodies = type.sections.map((_, i) => {
      const b = root.getObjectByName(`body_${i}`);
      if (!b) throw new Error(`missing node body_${i}`);
      b.updateMatrix();
      return b;
    });
    this.jointYaw = new Array(this.bodyCount - 1).fill(0);
    this.jointPitch = new Array(this.bodyCount - 1).fill(0);

    root.traverse((o) => {
      const door = o.userData.door as { id: string; side: 'L' | 'R'; leaves: number; width: number } | undefined;
      if (door && o.name === `door_${door.id}`) this.registerDoor(o, door);
      const light = o.userData.light as string | undefined;
      if (light && (o as THREE.Mesh).isMesh) {
        const list = this.lights.get(light) ?? [];
        list.push((o as THREE.Mesh).material as THREE.MeshStandardMaterial);
        this.lights.set(light, list);
      }
    });

    this.registerSigns();

    const pg = root.getObjectByName('pantograph');
    if (pg) this.registerPantograph(pg);

    for (let j = 0; j < this.bodyCount - 1; j++) {
      const m = root.getObjectByName(`bellows_${j}`) as THREE.Mesh | undefined;
      if (m) this.bellows.push(new BellowsDeformer(m, this.bodies[j], this.bodies[j + 1]));
    }
  }

  private registerDoor(group: THREE.Object3D, d: { id: string; side: 'L' | 'R'; leaves: number; width: number }) {
    const leaves: DoorState['leaves'] = [];
    for (let k = 0; k < d.leaves; k++) {
      const mesh = group.getObjectByName(`door_${d.id}_leaf_${k}`);
      if (mesh) leaves.push({ mesh, rest: mesh.position.clone(), dir: k === 0 ? 1 : -1 }); // leaf 0 is the +x leaf
    }
    this.doors.set(d.id, { side: d.side === 'R' ? 1 : -1, leafWidth: d.width / d.leaves, leaves });
  }

  private registerSigns() {
    const createCanvas = this.opts.createCanvas ?? defaultCreateCanvas;
    const signDefs = new Map(this.type.sections.flatMap((sec) => sec.signs).map((d) => [d.id, d]));
    const fleetDefs = this.type.sections.flatMap((sec) => sec.fleetNumbers);
    this.root.traverse((o) => {
      const sign = o.userData.sign as { id: string; kind: 'destination' | 'fleet' } | undefined;
      if (!sign || !(o as THREE.Mesh).isMesh) return;
      const mesh = o as THREE.Mesh;
      if (sign.kind === 'destination') {
        const def = signDefs.get(sign.id);
        if (def) this.destSigns.set(sign.id, new DestinationSign(mesh, def.cols, def.rows, createCanvas));
      } else {
        const def = fleetDefs[Number(sign.id.slice('fleet_'.length))];
        if (def) this.fleetSigns.push(new FleetSign(mesh, def.size as [number, number], createCanvas));
      }
    });
  }

  private registerPantograph(pg: THREE.Object3D) {
    const lower = pg.getObjectByName('panto_lower');
    const upper = pg.getObjectByName('panto_upper');
    const head = pg.getObjectByName('panto_head');
    if (!lower || !upper || !head) return;
    const rest: [number, number, number] = [lower.rotation.z, upper.rotation.z, head.rotation.z];
    const l1 = upper.position.x, l2 = head.position.x;
    const restHeadX = l1 * Math.cos(rest[0]) + l2 * Math.cos(rest[0] + rest[1]);
    this.panto = { lower, upper, head, l1, l2, baseY: pg.position.y, rest, restHeadX };
  }

  private checkIndex(what: string, i: number, count: number): void {
    if (!Number.isInteger(i) || i < 0 || i >= count) throw new RangeError(`${what} index ${i} out of range [0, ${count - 1}]`);
  }

  /**
   * Sets body i's transform directly. setBodyTransform is authoritative. Note that setJoint(j, ...) chains
   * bodies j+1.. from body j's current transform using the stored per-joint angles, so mixing the two in one
   * frame overwrites simulator-set transforms of later bodies.
   */
  setBodyTransform(i: number, m: THREE.Matrix4): void {
    this.checkIndex('body', i, this.bodyCount);
    const b = this.bodies[i];
    m.decompose(b.position, b.quaternion, b.scale);
    b.updateMatrix();
  }

  getBodyTransform(i: number): THREE.Matrix4 {
    this.checkIndex('body', i, this.bodyCount);
    return this.bodies[i].matrix.clone();
  }

  /**
   * Joint j sits between body j and j+1; its pivot is the midpoint of the gap. Body j+1 is rotated
   * about that pivot by yaw (Y) then pitch (Z), and bodies j+2.. follow with their own stored joint
   * angles, so rotations accumulate front to rear. Body 0 (or any body set via setBodyTransform) is the anchor.
   * Caveat: because it re-derives bodies j+1.. from body j and the stored angles, calling setJoint after
   * setBodyTransform on a later body in the same frame overwrites that body's simulator-set transform.
   */
  setJoint(j: number, yaw: number, pitch = 0): void {
    this.checkIndex('joint', j, this.bodyCount - 1);
    this.jointYaw[j] = yaw;
    this.jointPitch[j] = pitch;
    const gap = this.type.jointGap;
    const rot = new THREE.Matrix4(), tmp = new THREE.Matrix4();
    for (let k = j; k < this.bodyCount - 1; k++) {
      const lenA = this.type.sections[k].length, lenB = this.type.sections[k + 1].length;
      const m = this.getBodyTransform(k);
      m.multiply(tmp.makeTranslation(lenA / -2 - gap / 2, 0, 0));
      m.multiply(rot.makeRotationFromEuler(new THREE.Euler(0, this.jointYaw[k], 0)));
      m.multiply(rot.makeRotationZ(this.jointPitch[k]));
      m.multiply(tmp.makeTranslation(-gap / 2 - lenB / 2, 0, 0));
      this.setBodyTransform(k + 1, m);
    }
  }

  /**
   * Poses every body on a track; sFront is the arc position of the front extreme (arc increases in the travel
   * direction). Transforms are in vehicle-root space, so the simulator places the root. Calls update() afterwards.
   */
  poseOnTrack(sample: SampleTrack, sFront: number): void {
    poseBodies(this.type, sample, sFront).forEach((m, i) => this.setBodyTransform(i, m));
    this.update();
  }

  setDoor(id: string, open: number): void {
    const d = this.doors.get(id);
    if (!d) throw new Error(`unknown door '${id}'`);
    const o = clamp01(open);
    const out = OUT_TRAVEL * Math.min(o / OUT_PHASE, 1);
    const slide = Math.max(0, (o - OUT_PHASE) / (1 - OUT_PHASE)) * Math.max(0, d.leafWidth - LEAF_OVERLAP);
    for (const l of d.leaves) {
      l.mesh.position.set(l.rest.x + l.dir * slide, l.rest.y, l.rest.z + d.side * out);
    }
  }

  /** 2-link planar IK in the pantograph's XY plane (elbow up); up = 0 restores the folded rest pose. */
  setPantograph(up: number): void {
    const p = this.panto;
    if (!p) return;
    const u = clamp01(up);
    if (u === 0) {
      [p.lower.rotation.z, p.upper.rotation.z, p.head.rotation.z] = p.rest;
      return;
    }
    const ty = u * (PANTO_HEAD_Y - p.baseY);
    const tx = (1 - u) * p.restHeadX;
    const reach = p.l1 + p.l2;
    const d = Math.min(Math.hypot(tx, ty), reach - 1e-6);
    const c2 = (d * d - p.l1 * p.l1 - p.l2 * p.l2) / (2 * p.l1 * p.l2);
    const t2 = -Math.acos(Math.max(-1, Math.min(1, c2)));
    const ang = Math.atan2(ty, tx);
    const t1 = ang - Math.atan2(p.l2 * Math.sin(t2), p.l1 + p.l2 * Math.cos(t2));
    p.lower.rotation.z = t1;
    p.upper.rotation.z = t2;
    p.head.rotation.z = -(t1 + t2); // keep the contact strip horizontal
  }

  /**
   * Switches all lights with this name. 'signBacklight' has no light planes: it drives the glow of every destination
   * sign (on: `intensity` or 1; off: 0.05, unlit dots). Destination signs start lit.
   */
  setLight(name: LightName, on: boolean, intensity?: number): void {
    if (name === 'signBacklight') {
      const level = on ? (intensity ?? SIGN_BACKLIGHT_ON) : SIGN_BACKLIGHT_OFF;
      for (const s of this.destSigns.values()) s.setBacklight(level);
    }
    const v = on ? (intensity ?? DEFAULT_LIGHT_INTENSITY) : 0;
    for (const m of this.lights.get(name) ?? []) m.emissiveIntensity = v;
  }

  /** Renders a destination onto one destination sign, or onto all of them when signId is omitted. */
  setDestination(d: Destination, signId?: string): void {
    if (signId === undefined) {
      for (const s of this.destSigns.values()) s.set(d);
      return;
    }
    const s = this.destSigns.get(signId);
    if (!s) throw new Error(`unknown sign '${signId}'`);
    s.set(d);
  }

  setFleetNumber(n: string): void {
    for (const s of this.fleetSigns) s.set(n);
  }

  update(): void {
    for (const b of this.bellows) b.update();
  }
}

export function createVehicle(root: THREE.Object3D, type: VehicleType, opts?: VehicleOptions): Vehicle {
  return new Vehicle(root, type, opts);
}
