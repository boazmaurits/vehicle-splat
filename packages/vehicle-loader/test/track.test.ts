import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g, sectionOffsets } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { createVehicle, type SampleTrack } from '../src';

const straight: SampleTrack = (s) => ({ position: new THREE.Vector3(s, 0, 0), heading: 0 });
const R = 25;
const circle: SampleTrack = (s) => {
  const a = s / R;
  return { position: new THREE.Vector3(R * Math.sin(a), 0, R * (1 - Math.cos(a))), heading: -a };
};
const len = gvb15g.sections.map((s) => s.length);
const end = (v: ReturnType<typeof createVehicle>, i: number, sign: 1 | -1) =>
  new THREE.Vector3(sign * len[i] / 2, 0, 0).applyMatrix4(v.getBodyTransform(i));

describe('poseOnTrack', () => {
  it('straight track: bodies collinear at rest offsets', () => {
    const v = createVehicle(buildRig(gvb15g), gvb15g);
    v.poseOnTrack(straight, 15);
    const off = sectionOffsets(gvb15g);
    for (let i = 0; i < v.bodyCount; i++) {
      const p = new THREE.Vector3().setFromMatrixPosition(v.getBodyTransform(i));
      expect(p.x).toBeCloseTo(off[i], 2);
      expect(p.y).toBeCloseTo(0, 3);
      expect(p.z).toBeCloseTo(0, 3);
    }
  });

  it('R=25 curve: joint gaps stay within 5 cm', () => {
    const v = createVehicle(buildRig(gvb15g), gvb15g);
    v.poseOnTrack(circle, 40);
    for (let j = 0; j < v.bodyCount - 1; j++) {
      const d = end(v, j, -1).distanceTo(end(v, j + 1, 1));
      expect(Math.abs(d - gvb15g.jointGap), `joint ${j}`).toBeLessThan(0.05);
    }
  });

  it('grade pitches single-bogie bodies nose-up', () => {
    const v = createVehicle(buildRig(gvb15g), gvb15g);
    v.poseOnTrack((s) => ({ position: new THREE.Vector3(s, 0.1 * s, 0), heading: 0, grade: 0.1 }), 15);
    const nose = new THREE.Vector3(1, 0, 0).transformDirection(v.getBodyTransform(0));
    expect(nose.y).toBeGreaterThan(0.09);
  });
});
