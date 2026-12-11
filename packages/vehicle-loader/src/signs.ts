import * as THREE from 'three';
import { rasterizeDestination, type Destination } from './dotmatrix';

type Canvas = HTMLCanvasElement;
type Ctx = CanvasRenderingContext2D;

const DOT_PX = 8;
const AMBER = '#ffa500';
const FLEET_PX_PER_M = 512;

interface Layer {
  canvas: Canvas;
  ctx: Ctx;
  texture: THREE.CanvasTexture;
}

function makeLayer(createCanvas: () => Canvas, w: number, h: number): Layer {
  const canvas = createCanvas();
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d') as Ctx;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return { canvas, ctx, texture };
}

/**
 * Sign planes sit a few mm proud of the shell; polygonOffset keeps them from z-fighting at a distance. glTF does not
 * store polygonOffset, so it is (re-)applied here for both the in-memory and the glb path.
 */
function prepareSignMaterial(mesh: THREE.Mesh): void {
  const m = mesh.material as THREE.Material;
  m.polygonOffset = true;
  m.polygonOffsetFactor = -1;
  m.polygonOffsetUnits = -1;
}

/** Owns the lazily-created canvas/texture of one destination sign plane. */
export class DestinationSign {
  private layer: Layer | null = null;
  private backlight = 1;
  constructor(
    private readonly mesh: THREE.Mesh,
    private readonly cols: number,
    private readonly rows: number,
    private readonly createCanvas: () => Canvas,
  ) {
    prepareSignMaterial(mesh);
  }

  /** Backlight level = emissiveIntensity of the dots; low levels also dim the diffuse colour so "off" reads as unlit. */
  setBacklight(level: number): void {
    this.backlight = level;
    if (this.layer) this.applyBacklight();
  }

  private applyBacklight(): void {
    const m = this.mesh.material as THREE.MeshStandardMaterial;
    m.emissiveIntensity = this.backlight;
    m.color.setScalar(Math.min(1, 0.25 + this.backlight));
  }

  get texture(): THREE.CanvasTexture | null {
    return this.layer?.texture ?? null;
  }

  set(d: Destination): void {
    const { cols, rows } = this;
    const first = !this.layer;
    const layer = (this.layer ??= makeLayer(this.createCanvas, cols * DOT_PX, rows * DOT_PX));
    const { ctx, canvas, texture } = layer;
    const dots = rasterizeDestination(d, cols, rows);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = AMBER;
    ctx.beginPath();
    const r = DOT_PX * 0.4;
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (!dots[y * cols + x]) continue;
        const cx = x * DOT_PX + DOT_PX / 2, cy = y * DOT_PX + DOT_PX / 2;
        ctx.moveTo(cx + r, cy);
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
      }
    }
    ctx.fill();
    texture.needsUpdate = true;
    if (first) {
      const m = this.mesh.material as THREE.MeshStandardMaterial;
      m.map = texture;
      m.emissiveMap = texture;
      m.emissive.set(0xffffff);
      this.applyBacklight();
      m.needsUpdate = true;
    }
  }
}

/** Owns the lazily-created canvas/texture of one fleet-number plane. */
export class FleetSign {
  private layer: Layer | null = null;
  constructor(
    private readonly mesh: THREE.Mesh,
    private readonly size: [number, number],
    private readonly createCanvas: () => Canvas,
  ) {
    prepareSignMaterial(mesh);
  }

  get texture(): THREE.CanvasTexture | null {
    return this.layer?.texture ?? null;
  }

  set(text: string): void {
    const first = !this.layer;
    const w = Math.max(1, Math.round(this.size[0] * FLEET_PX_PER_M));
    const h = Math.max(1, Math.round(this.size[1] * FLEET_PX_PER_M));
    const layer = (this.layer ??= makeLayer(this.createCanvas, w, h));
    const { ctx, canvas, texture } = layer;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    ctx.font = `bold ${Math.round(canvas.height * 0.8)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, canvas.width / 2, canvas.height / 2, canvas.width);
    texture.needsUpdate = true;
    if (first) {
      const m = this.mesh.material as THREE.MeshStandardMaterial;
      m.color.set(0xffffff);
      m.map = texture;
      m.transparent = true;
      m.needsUpdate = true;
    }
  }
}

export const defaultCreateCanvas = (): Canvas => document.createElement('canvas');
