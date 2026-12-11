// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { gvb15g } from '@vs/vehicle-type';
import { buildRig, exportGlb } from '../src';
import { contractNames } from './names';

describe('exportGlb', () => {
  it('roundtrip keeps names, userData and blend', async () => {
    const glb = await exportGlb(buildRig(gvb15g));
    expect(new Uint8Array(glb, 0, 4)).toEqual(new Uint8Array([0x67, 0x6c, 0x54, 0x46])); // 'glTF'
    const gltf = await new GLTFLoader().parseAsync(glb, '');
    const root = gltf.scene.getObjectByName('vehicle')!;
    expect(root.userData).toMatchObject({ typeId: 'gvb-15g', schemaVersion: 1 });
    for (const name of contractNames()) expect(gltf.scene.getObjectByName(name), name).toBeDefined();
    expect(gltf.scene.getObjectByName('door_L1')!.userData.door.side).toBe('L');
    expect(gltf.scene.getObjectByName('light_headlights_0')!.userData.light).toBe('headlights');
    const bellows = gltf.scene.getObjectByName('bellows_0') as THREE.Mesh;
    const attr = bellows.geometry.getAttribute('_blend');
    expect(attr).toBeDefined();
    expect(attr.itemSize).toBe(1);
    expect(attr.getX(attr.count - 1)).toBeCloseTo(1, 5);
    // The loader relies on both surviving the roundtrip: emissive colour and the rest intensity of 0.
    const light = (gltf.scene.getObjectByName('light_tail_0') as THREE.Mesh).material as THREE.MeshStandardMaterial;
    expect(light.emissive.getHexString()).toBe('ff1a1a');
    expect(light.emissiveIntensity).toBe(0);
  });
});
