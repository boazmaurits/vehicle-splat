import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { gvb15g } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { Vehicle, createVehicle } from '../src';
import { nearWallHits } from './doorRays';

const make = () => createVehicle(buildRig(gvb15g), gvb15g);
const body = (v: Vehicle, i: number) => v.object3d.getObjectByName(`body_${i}`)!;

describe('Vehicle', () => {
  it('exposes bodyCount and object3d', () => {
    const root = buildRig(gvb15g);
    const v = new Vehicle(root, gvb15g);
    expect(v.object3d).toBe(root);
    expect(v.bodyCount).toBe(5);
  });

  it('setBodyTransform moves only that body', () => {
    const v = make();
    const before = [0, 1, 2, 3, 4].map((i) => body(v, i).position.clone());
    v.setBodyTransform(2, new THREE.Matrix4().makeTranslation(before[2].x + 1, 0.5, 0));
    for (const i of [0, 1, 3, 4]) expect(body(v, i).position.distanceTo(before[i])).toBe(0);
    expect(body(v, 2).position.y).toBeCloseTo(0.5);
    expect(v.getBodyTransform(2).elements[13]).toBeCloseTo(0.5);
  });

  it('setJoint(1, 0.2) rotates bodies 2..4 about the joint pivot', () => {
    const v = make();
    const gap = gvb15g.jointGap;
    const len = gvb15g.sections.map((s) => s.length);
    const pivotLocal = new THREE.Vector3(-(len[1] / 2 + gap / 2), 0, 0);
    const pivotBefore = pivotLocal.clone().applyMatrix4(v.getBodyTransform(1));
    const b1 = v.getBodyTransform(1);
    const b0 = v.getBodyTransform(0);
    v.setJoint(1, 0.2);
    expect(v.getBodyTransform(0).equals(b0)).toBe(true);
    expect(v.getBodyTransform(1).equals(b1)).toBe(true);
    const pivotA = pivotLocal.clone().applyMatrix4(v.getBodyTransform(1));
    expect(pivotA.distanceTo(pivotBefore)).toBeLessThan(1e-9);
    const pivotB = new THREE.Vector3(len[2] / 2 + gap / 2, 0, 0).applyMatrix4(v.getBodyTransform(2));
    expect(pivotB.distanceTo(pivotBefore)).toBeLessThan(1e-9);
    const yaw = (i: number) => new THREE.Euler().setFromRotationMatrix(v.getBodyTransform(i), 'YXZ').y;
    expect(yaw(2)).toBeCloseTo(0.2);
    expect(yaw(3)).toBeCloseTo(0.2);
    expect(yaw(4)).toBeCloseTo(0.2);
    expect(yaw(1)).toBeCloseTo(0);
  });

  it('setJoint accumulates yaw front to rear', () => {
    const v = make();
    v.setJoint(1, 0.1);
    v.setJoint(2, 0.15);
    const yaw = (i: number) => new THREE.Euler().setFromRotationMatrix(v.getBodyTransform(i), 'YXZ').y;
    expect(yaw(2)).toBeCloseTo(0.1);
    expect(yaw(3)).toBeCloseTo(0.25);
  });

  it('setDoor clamps and throws on unknown id', () => {
    const v = make();
    expect(() => v.setDoor('nope', 1)).toThrow();
    const leaf0 = v.object3d.getObjectByName('door_L3_leaf_0')!;
    const x0 = leaf0.position.x;
    v.setDoor('L3', 5);
    const xMax = leaf0.position.x;
    v.setDoor('L3', 1);
    expect(leaf0.position.x).toBeCloseTo(xMax);
    v.setDoor('L3', -3);
    expect(leaf0.position.x).toBeCloseTo(x0);
  });

  it('setJoint and setBodyTransform throw RangeError on out-of-range index', () => {
    const v = make();
    expect(() => v.setJoint(4, 0.1)).toThrow(RangeError);
    expect(() => v.setJoint(-1, 0.1)).toThrow(RangeError);
    expect(() => v.setBodyTransform(5, new THREE.Matrix4())).toThrow(RangeError);
    expect(() => v.setBodyTransform(-1, new THREE.Matrix4())).toThrow(RangeError);
  });

  it('door plugs out 0.06 m over the first 0.2', () => {
    const v = make();
    const leaf = v.object3d.getObjectByName('door_L3_leaf_0')!;
    const z0 = leaf.position.z, x0 = leaf.position.x;
    v.setDoor('L3', 0.2);
    const side = gvb15g.sections.flatMap((s) => s.doors).find((d) => d.id === 'L3')!.side === 'R' ? 1 : -1;
    expect((leaf.position.z - z0) * side).toBeCloseTo(0.06); // outward, by sign
    expect(leaf.position.x).toBeCloseTo(x0);
  });

  it('door fully open slides leaves apart', () => {
    const v = make();
    v.setDoor('L3', 1);
    const l0 = v.object3d.getObjectByName('door_L3_leaf_0')!;
    const l1 = v.object3d.getObjectByName('door_L3_leaf_1')!;
    expect(Math.abs(l0.position.x - l1.position.x)).toBeGreaterThanOrEqual(1.2);
    expect(l0.position.x).toBeGreaterThan(l1.position.x);
  });

  it('door opening: closed shows only the leaves, open shows the interior (no shell, no leaf)', () => {
    const v = make();
    expect(nearWallHits(v, 'R3', false)).toEqual([]);
    v.setDoor('R3', 1);
    v.setDoor('L3', 1);
    expect(nearWallHits(v, 'R3', true)).toEqual([]);
    expect(nearWallHits(v, 'L3', true)).toEqual([]);
  });

  it('setPantograph(1) puts head at 5.6 m', () => {
    const v = make();
    v.setPantograph(1);
    v.object3d.updateMatrixWorld(true);
    const head = v.object3d.getObjectByName('panto_head')!;
    expect(head.getWorldPosition(new THREE.Vector3()).y).toBeCloseTo(5.6, 2);
    v.setPantograph(0.5);
    v.object3d.updateMatrixWorld(true);
    const y = head.getWorldPosition(new THREE.Vector3()).y;
    expect(y).toBeGreaterThan(gvb15g.specs.height);
    expect(y).toBeLessThan(5.6);
  });

  it('setLight toggles emissiveIntensity on all lights with that name', () => {
    const v = make();
    const lights: THREE.Mesh[] = [];
    v.object3d.traverse((o) => { if (o.userData.light === 'headlights') lights.push(o as THREE.Mesh); });
    expect(lights.length).toBeGreaterThanOrEqual(2);
    const mat = (m: THREE.Mesh) => m.material as THREE.MeshStandardMaterial;
    v.setLight('headlights', true);
    for (const m of lights) expect(mat(m).emissiveIntensity).toBe(3);
    v.setLight('headlights', true, 1.5);
    for (const m of lights) expect(mat(m).emissiveIntensity).toBe(1.5);
    v.setLight('headlights', false);
    for (const m of lights) expect(mat(m).emissiveIntensity).toBe(0);
  });
});
