import * as THREE from 'three';
import { sectionOffsets, type VehicleType } from '@vs/vehicle-type';

/** heading: yaw of +X about Y (0 = +X). grade: rise over run, optional. */
export interface TrackSample {
  position: THREE.Vector3;
  heading: number;
  grade?: number;
}
/** s = arc length in metres, increasing in the travel direction. */
export type SampleTrack = (s: number) => TrackSample;

const UP = new THREE.Vector3(0, 1, 0);

function orient(yaw: number, pitch: number): THREE.Quaternion {
  const qy = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
  const qz = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), pitch);
  return qy.multiply(qz); // yaw about Y, then pitch about local Z (nose-up positive)
}

function fromDirection(origin: THREE.Vector3, dir: THREE.Vector3): THREE.Matrix4 {
  const yaw = Math.atan2(-dir.z, dir.x);
  const pitch = Math.atan2(dir.y, Math.hypot(dir.x, dir.z));
  return new THREE.Matrix4().compose(origin, orient(yaw, pitch), new THREE.Vector3(1, 1, 1));
}

/** Body transforms (vehicle-root space) for a vehicle whose front extreme is at arc position sFront. */
export function poseBodies(type: VehicleType, track: SampleTrack, sFront: number): THREE.Matrix4[] {
  const n = type.sections.length;
  const offsets = sectionOffsets(type);
  const L = type.specs.length;
  const gap = type.jointGap;
  const out: (THREE.Matrix4 | null)[] = new Array(n).fill(null);

  // Pass 1: bodies with bogies.
  type.sections.forEach((sec, i) => {
    if (sec.runningGear.length === 0) return;
    const gear = [...sec.runningGear].sort((a, b) => b.x - a.x); // front-most first
    const pts = gear.map((g) => {
      const s = sFront - (L / 2 - (offsets[i] + g.x));
      return { bx: g.x, sample: track(s) };
    });
    const first = pts[0], last = pts[pts.length - 1];
    if (pts.length === 1) {
      const smp = first.sample;
      const c = track(sFront - (L / 2 - offsets[i])); // heading at the body centre keeps the far end nearer the track
      const q = orient(c.heading, Math.atan(c.grade ?? smp.grade ?? 0));
      const origin = smp.position.clone().sub(new THREE.Vector3(first.bx, 0, 0).applyQuaternion(q));
      out[i] = new THREE.Matrix4().compose(origin, q, new THREE.Vector3(1, 1, 1));
    } else {
      const dir = first.sample.position.clone().sub(last.sample.position).normalize();
      const mid = first.sample.position.clone().add(last.sample.position).multiplyScalar(0.5);
      const midBx = (first.bx + last.bx) / 2;
      const m = fromDirection(mid, dir);
      const q = new THREE.Quaternion().setFromRotationMatrix(m);
      m.setPosition(mid.sub(new THREE.Vector3(midBx, 0, 0).applyQuaternion(q)));
      out[i] = m;
    }
  });

  // Joint point j (between body j and j+1): the gap midpoint, from the neighbours that have bogies.
  const jointPoint = (j: number): THREE.Vector3 => {
    const pts: THREE.Vector3[] = [];
    const a = bogied[j], b = bogied[j + 1];
    if (a) pts.push(new THREE.Vector3(-type.sections[j].length / 2 - gap / 2, 0, 0).applyMatrix4(a));
    if (b) pts.push(new THREE.Vector3(type.sections[j + 1].length / 2 + gap / 2, 0, 0).applyMatrix4(b));
    if (pts.length === 0) throw new Error(`cannot pose joint ${j}: neither neighbour has a bogie`);
    return pts.reduce((acc, p) => acc.add(p), new THREE.Vector3()).multiplyScalar(1 / pts.length);
  };

  // Pass 2: suspended bodies span the joint points on either side.
  const bogied = out.slice();
  for (let i = 0; i < n; i++) {
    if (bogied[i]) continue;
    if (i === 0 || i === n - 1) {
      throw new Error(`body ${i} has no bogie and only one neighbour; poseOnTrack does not support this`);
    }
    const front = jointPoint(i - 1), rear = jointPoint(i);
    out[i] = fromDirection(front.clone().add(rear).multiplyScalar(0.5), front.clone().sub(rear).normalize());
  }
  return out as THREE.Matrix4[];
}
