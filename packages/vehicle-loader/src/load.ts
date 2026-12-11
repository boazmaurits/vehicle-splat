import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { validateType } from '@vs/vehicle-type';
import { createVehicle, type Vehicle } from './vehicle';

export interface LoadOptions {
  createCanvas?: () => HTMLCanvasElement;
  fetch?: typeof fetch;
}

/** Loads `${baseUrl}/vehicle.json` and `${baseUrl}/vehicle.glb` and returns a ready Vehicle. */
export async function loadVehicle(baseUrl: string, opts: LoadOptions = {}): Promise<Vehicle> {
  const doFetch = opts.fetch ?? fetch;
  const base = baseUrl.replace(/\/$/, '');
  const get = async (url: string): Promise<Response> => {
    const res = await doFetch(url);
    if (!res.ok) throw new Error(`failed to fetch ${url}: HTTP ${res.status}`);
    return res;
  };
  const json = (await (await get(`${base}/vehicle.json`)).json()) as { type?: unknown };
  const v = validateType(json?.type);
  if (!v.ok) {
    throw new Error(`invalid vehicle.json: ${v.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  }
  const glb = await (await get(`${base}/vehicle.glb`)).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const root = gltf.scene.getObjectByName('vehicle') as THREE.Object3D | undefined;
  if (!root) throw new Error(`${base}/vehicle.glb has no 'vehicle' root node`);
  return createVehicle(root, v.type, { createCanvas: opts.createCanvas });
}
