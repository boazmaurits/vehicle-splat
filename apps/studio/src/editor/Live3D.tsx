import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sectionOffsets, type VehicleType } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { createVehicle, type Vehicle } from '@vs/vehicle-loader';

/** At most one rig rebuild per this many ms while the draft changes. */
export const REBUILD_MS = 300;

function disposeTree(root: THREE.Object3D): void {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}

/**
 * A small live 3D view of a type (a slimmed copy of the Preview scene: straight track, doors
 * closed). The renderer lives for the component's lifetime; only the vehicle is swapped,
 * debounced, when `type` changes. `type` undefined shows nothing (the caller shows the issues).
 */
export function Live3D({ type }: { type: VehicleType | undefined }) {
  const host = useRef<HTMLDivElement>(null);
  const ctx = useRef<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls } | null>(null);
  const current = useRef<Vehicle | null>(null);
  const framedLength = useRef<number | null>(null);
  const [shown, setShown] = useState<VehicleType | undefined>(type);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setShown(type), REBUILD_MS);
    return () => clearTimeout(t);
  }, [type]);

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x14161a);
    scene.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3a40, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(20, 40, 25);
    scene.add(sun);
    const grid = new THREE.GridHelper(80, 80, 0x4a505c, 0x2a2e36);
    grid.position.y = -0.02;
    scene.add(grid);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.3, 500);
    camera.position.set(20, 8, 30);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.5, 0);
    ctx.current = { scene, camera, controls };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      disposeTree(scene);
      current.current = null;
      ctx.current = null;
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, []);

  useEffect(() => {
    const c = ctx.current;
    if (!c) return;
    if (current.current) {
      c.scene.remove(current.current.object3d);
      disposeTree(current.current.object3d);
      current.current = null;
    }
    setError(null);
    if (!shown) return;
    try {
      const v = createVehicle(buildRig(shown), shown);
      v.setBodyTransform(0, new THREE.Matrix4().makeTranslation(sectionOffsets(shown)[0], 0, 0));
      for (let j = 0; j < shown.sections.length - 1; j++) v.setJoint(j, 0);
      v.update();
      c.scene.add(v.object3d);
      current.current = v;
      // Frame the vehicle's bounds (on a new vehicle, or when its length changed noticeably).
      const box = new THREE.Box3().setFromObject(v.object3d);
      const size = box.getSize(new THREE.Vector3());
      if (framedLength.current === null || Math.abs(framedLength.current - size.x) > 2) {
        framedLength.current = size.x;
        const centre = box.getCenter(new THREE.Vector3());
        // Distance at which the length fills the view width, with a margin.
        const halfH = Math.tan(THREE.MathUtils.degToRad(c.camera.fov / 2));
        const fit = Math.max(size.x, 6) / 2 / (halfH * Math.max(c.camera.aspect, 0.5));
        const dir = new THREE.Vector3(0.35, 0.3, 1).normalize();
        c.controls.target.copy(centre);
        c.camera.position.copy(centre).addScaledVector(dir, fit * 1.25);
      }
    } catch (e) {
      setError(`Rig build failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, [shown]);

  return (
    <div className="ed-3d" ref={host}>
      {error && <div className="ed-3d-msg">{error}</div>}
      {!shown && !error && <div className="ed-3d-msg">No valid type yet</div>}
    </div>
  );
}
