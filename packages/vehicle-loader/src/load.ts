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
  const jsonUrl = `${base}/vehicle.json`;
  const text = await (await get(jsonUrl)).text();
  let json: { type?: unknown };
  try {
    json = JSON.parse(text) as { type?: unknown };
  } catch (e) {
    throw new Error(`${jsonUrl} is not valid JSON: ${(e as Error).message}`);
  }
  const v = validateType(json?.type);
  if (!v.ok) {
    throw new Error(`invalid vehicle.json: ${v.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  }
  const glb = await (await get(`${base}/vehicle.glb`)).arrayBuffer();
  const gltf = await new GLTFLoader().parseAsync(glb, '');
  const root = gltf.scene.getObjectByName('vehicle') as THREE.Object3D | undefined;
  if (!root) throw new Error(`${base}/vehicle.glb has no 'vehicle' root node`);
  const { typeId, schemaVersion } = root.userData as { typeId?: unknown; schemaVersion?: unknown };
  if (schemaVersion !== 1) throw new Error(`${base}/vehicle.glb has schemaVersion ${String(schemaVersion)}, expected 1`);
  if (typeId !== v.type.id) {
    throw new Error(`${base}/vehicle.glb was built for typeId '${String(typeId)}' but vehicle.json describes '${v.type.id}'`);
  }
  return createVehicle(root, v.type, { createCanvas: opts.createCanvas });
}
