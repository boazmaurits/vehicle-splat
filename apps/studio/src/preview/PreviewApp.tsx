import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sectionOffsets, type VehicleType } from '@vs/vehicle-type';
import { buildRig } from '@vs/rig-builder';
import { createVehicle, type SampleTrack, type Vehicle } from '@vs/vehicle-loader';
import { Controls, initialState, type StudioState } from '../Controls';
import { buildExportZip } from '../exportZip';
import type { VehicleOption } from './vehicleOptions';
import { safeBuild } from './safeBuild';

const GAUGE = 1.435;
const RAIL_HALF = GAUGE / 2;
const railMaterial = new THREE.LineBasicMaterial({ color: 0xb8bec9 });

/** Circle of radius R curving towards +z; heading -s/R (rotating +X by yaw about +Y). */
function circleTrack(R: number): SampleTrack {
  return (s) => {
    const a = s / R;
    return { position: new THREE.Vector3(R * Math.sin(a), 0, R * (1 - Math.cos(a))), heading: -a };
  };
}
const straightTrack: SampleTrack = (s) => ({ position: new THREE.Vector3(s, 0, 0), heading: 0 });

/** Two rail lines offset +-RAIL_HALF from the track centreline over arc range [s0, s1]. */
function railPoints(track: SampleTrack, s0: number, s1: number): THREE.Vector3[][] {
  const left: THREE.Vector3[] = [], right: THREE.Vector3[] = [];
  const n = 240;
  for (let i = 0; i <= n; i++) {
    const { position, heading } = track(s0 + ((s1 - s0) * i) / n);
    const side = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), heading);
    left.push(position.clone().addScaledVector(side, -RAIL_HALF));
    right.push(position.clone().addScaledVector(side, RAIL_HALF));
  }
  return [left, right];
}

function download(bytes: Uint8Array, name: string): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/zip' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

interface Scene3D {
  /** Missing when the type could not be built. */
  vehicle?: Vehicle;
  rails: THREE.Group;
  controls: OrbitControls;
  camera: THREE.PerspectiveCamera;
}

/** Mount with a key that changes with the selected vehicle and its content, so per-vehicle state (door ids, joint count) resets on change. */
/** `onRemove`: set for a type stored in this browser; removes it. */
export function PreviewApp({ type, options, selected, onPick, onRemove }: { type: VehicleType; options: VehicleOption[]; selected: number; onPick: (i: number) => void; onRemove?: () => void }) {
  const doorIds = useMemo(() => type.sections.flatMap((s) => s.doors.map((d) => d.id)), [type]);
  const [state, setState] = useState<StudioState>(() => initialState(type.sections.length - 1, doorIds));
  const [exporting, setExporting] = useState(false);
  const [buildError, setBuildError] = useState<string | null>(null);
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<Scene3D | null>(null);
  const lastMode = useRef<string>('');

  useEffect(() => {
    const el = host.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(window.devicePixelRatio);
    el.appendChild(renderer.domElement);
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0x14161a);
    sc.add(new THREE.HemisphereLight(0xdfe8ff, 0x3a3a40, 1.2));
    const sun = new THREE.DirectionalLight(0xffffff, 2.2);
    sun.position.set(20, 40, 25);
    sc.add(sun);
    const grid = new THREE.GridHelper(160, 160, 0x4a505c, 0x2a2e36);
    grid.position.y = -0.02;
    sc.add(grid);
    const rails = new THREE.Group();
    sc.add(rails);
    // A bad (e.g. stored) type must not blank the page: show the error instead of the vehicle.
    const built = safeBuild(type, (t) => createVehicle(buildRig(t), t));
    const vehicle = 'value' in built ? built.value : undefined;
    setBuildError('error' in built ? built.error : null);
    if (vehicle) sc.add(vehicle.object3d);

    const camera = new THREE.PerspectiveCamera(40, 1, 0.5, 1000);
    camera.position.set(22, 9, 34);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 1.5, 0);
    scene.current = { vehicle, rails, controls, camera };

    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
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
      renderer.render(sc, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      sc.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
        for (const mat of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
          for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
          mat.dispose();
        }
      });
      sc.background = null;
      scene.current = null;
    };
  }, [type]);

  // Apply control state to the vehicle and rails.
  useEffect(() => {
    const s = scene.current;
    if (!s?.vehicle) return;
    const { rails } = s;
    const vehicle = s.vehicle;
    const track = state.mode === 'curve' ? circleTrack(state.radius) : straightTrack;
    if (state.mode === 'curve') {
      vehicle.poseOnTrack(track, state.position);
    } else {
      vehicle.setBodyTransform(0, new THREE.Matrix4().makeTranslation(sectionOffsets(type)[0], 0, 0));
      state.joints.forEach((y, j) => vehicle.setJoint(j, y));
      vehicle.update();
    }
    for (const id of doorIds) vehicle.setDoor(id, state.doors[id] ? 1 : 0);
    vehicle.setPantograph(state.pantograph);
    for (const [name, on] of Object.entries(state.lights)) vehicle.setLight(name as keyof StudioState['lights'], on);
    vehicle.setDestination({ route: state.route, lines: [state.line1, state.line2] });
    vehicle.setFleetNumber(state.fleet);

    for (const c of rails.children) (c as THREE.Line).geometry.dispose();
    rails.clear();
    const [s0, s1] = state.mode === 'curve' ? [-20, state.position + 40] : [-40, 40];
    for (const pts of railPoints(track, s0, s1)) rails.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), railMaterial));

    if (lastMode.current !== state.mode) {
      lastMode.current = state.mode;
      const centre = new THREE.Vector3().setFromMatrixPosition(vehicle.getBodyTransform(2));
      centre.y = 1.5;
      s.camera.position.add(centre.clone().sub(s.controls.target));
      s.controls.target.copy(centre);
    }
  }, [state, doorIds, type]);

  const onExport = async () => {
    setExporting(true);
    try {
      download(await buildExportZip(type), `${type.id}.zip`);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="app">
      <div className="viewport" ref={host}>
        {buildError && (
          <div className="preview-error" data-testid="preview-error">
            This vehicle could not be built: {buildError}. {onRemove ? 'Remove it from the browser, or pick another vehicle.' : 'Pick another vehicle.'}
          </div>
        )}
      </div>
      <Controls
        options={options}
        selected={selected}
        onPick={onPick}
        onRemove={onRemove}
        state={state}
        onChange={(p) => setState((o) => ({ ...o, ...p }))}
        onExport={onExport}
        exporting={exporting || !!buildError}
      />
    </div>
  );
}
