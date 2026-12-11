# Foundation: Vehicle Type, Rig Builder, Loader, Preview — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A grey-box, true-scale, articulated 15G tram built from a data-driven vehicle type,
exported as glTF, and driven at runtime by a Three.js loader (bend, doors, pantograph,
lights, destination, fleet number), shown in a preview app.

**Architecture:** An npm-workspace monorepo with three TypeScript packages and one app:
- `vehicle-type`: schema + validation + the 15G preset.
- `rig-builder`: VehicleType → `THREE.Group` that follows the naming contract below, plus
  glTF export.
- `vehicle-loader`: wraps a rig `Object3D` (built in memory or loaded from glTF) in a
  `Vehicle` object with the runtime API.
- `apps/studio`: a Vite + React app with the preview and controls.

Plans 2–4 add the type editor, images and output B, and the worker and output A on top of
this.

**Tech Stack:** Node 22, npm workspaces, TypeScript 5 (strict), three (latest), zod, vitest
(+ jsdom for export tests), Vite, React 19, fflate (zip export).

**Spec:** `docs/superpowers/specs/2026-12-11-vehicle-splat-design.md`

**Deviation from spec (designer's call, recorded here):**
- The rig is built in TypeScript (`rig-builder`) rather than by the Python backend. The
  preview and the export then share one implementation; later Python steps read
  `vehicle.glb`.
- The bellows are deformed per frame by the loader, using a per-vertex blend weight,
  instead of glTF skinning. They look the same, but the bodies stay flat siblings with no
  bone hierarchy.

## Global Constraints

- Known specs for the 15G: length **30.00 m**, width **2.40 m**, floor height **0.310 m**
  above top of rail.
- Units are metres and radians. Three.js is Y-up.
- Vehicle frame:
  - **+X = forward** (towards the front cab); **+Y = up**; **+Z = right side**.
    Side `'R'` = +Z, side `'L'` = −Z.
  - At rest, the front extreme is at x = +L/2 and the rear extreme at x = −L/2.
- Body origin: on the centreline, at the body's longitudinal centre, at top-of-rail height
  (y = 0).
- Bodies are **flat siblings** under the vehicle root. Nothing is nested under another
  body except that body's own parts.
- `setBodyTransform` is authoritative. `setJoint` and `poseOnTrack` are conveniences built
  on top of it.
- The type definition must not hard-code trams. Number of sections, running gear, doors,
  lights and signs are all data (spec §3).
- No Gemini, image or splat code in this plan.

### Naming contract (rig ↔ loader ↔ later plans' splat files)

| Node name | Parent | Notes |
|---|---|---|
| `vehicle` | — | root Group; `userData.typeId`, `userData.schemaVersion = 1` |
| `body_{i}` | `vehicle` | Group; i = 0 is the front section |
| `shell_{i}` | `body_{i}` | outer body mesh |
| `floor_{i}` | `body_{i}` | top surface at y = floorHeight |
| `interior_{i}` | `body_{i}` | Group: side walls, seat blocks, poles |
| `door_{id}` | `body_{i}` | Group, one per door; contains `door_{id}_leaf_{k}` meshes; `userData.door = {id, side, leaves, width}` |
| `bogie_{i}_{k}` | `body_{i}` | Mesh; origin at pivot (y = 0) |
| `pantograph` | `body_{i}` | Group with `panto_lower`, `panto_upper`, `panto_head` |
| `light_{name}_{k}` | `body_{i}` | emissive Mesh; `userData.light = name` |
| `sign_{id}` | `body_{i}` | Plane; `userData.sign = {id, kind: 'destination'}` |
| `fleet_{k}` | `body_{i}` | Plane; `userData.sign = {id: 'fleet_k', kind: 'fleet'}` |
| `bellows_{j}` | `vehicle` | Mesh between `body_j` and `body_{j+1}`; vertex attribute `blend` ∈ [0,1] (0 = at body j) |

Light names: `headlights | tail | brake | indicatorL | indicatorR | door | signBacklight`.

## Review Focus

1. **Bending sharply** (radius 25 m, typical of Amsterdam curves): the bellows must stay
   connected to both bodies, with no gap or inverted faces. Test:
   `bellows endpoints coincide with body ends at R=25` (Task 6).
2. **Destination text that doesn't fit** (long names, accents such as "Café", lowercase,
   empty): the sign must not throw. It shrinks or truncates and shows only supported
   glyphs. Test: `rasterizeDestination handles overflow, accents and empty` (Task 7).
3. **Fleet number of a different length** ("3051" vs "13"): it stays centred in its
   rectangle, and the old number is fully cleared. Test:
   `setFleetNumber clears previous value` (Task 7).
4. **An invalid vehicle type** (lengths that don't add up to 30 m, a door outside its
   section, an unknown light name) must fail validation with a readable path. It must not
   produce a broken rig. Test: `validateType reports path for door outside section`
   (Task 2).
5. **glTF round-trip loses data.** If names, `userData` or the `blend` attribute are lost,
   the loader silently does nothing. Test: `roundtrip keeps names, userData and blend`
   (Task 5).

---

## File Structure

```
package.json                     # workspaces, scripts: test, typecheck, dev
tsconfig.base.json
vitest.workspace.ts
.gitignore
packages/vehicle-type/src/{schema.ts, validate.ts, presets/gvb15g.ts, index.ts}
packages/vehicle-type/test/{validate.test.ts, preset.test.ts}
packages/rig-builder/src/{loft.ts, body.ts, parts.ts, bellows.ts, buildRig.ts, exportGlb.ts, index.ts}
packages/rig-builder/test/{body.test.ts, parts.test.ts, export.test.ts}
packages/vehicle-loader/src/{vehicle.ts, bellows.ts, dotmatrix.ts, font5x7.ts, signs.ts, track.ts, load.ts, index.ts}
packages/vehicle-loader/test/{vehicle.test.ts, bellows.test.ts, signs.test.ts, track.test.ts, load.test.ts}
apps/studio/{index.html, vite.config.ts, src/main.tsx, src/App.tsx, src/Controls.tsx, src/exportZip.ts}
```

---

### Task 1: Monorepo scaffold

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `vitest.workspace.ts`, `.gitignore`, and a
  `package.json` + `tsconfig.json` for each of the three packages
- Test: `packages/vehicle-type/test/smoke.test.ts`

- [ ] **Step 1:** Run `git init` in `/Users/boma/dyad-apps/vehicle-splat`. Add
  `.gitignore` covering `node_modules`, `dist`, `.DS_Store` and `*.local`.
- [ ] **Step 2:** Set up the root `package.json`:
  - `"workspaces": ["packages/*", "apps/*"]`
  - scripts `test` (`vitest run`), `typecheck` (`tsc -b`) and `dev`
    (`npm -w apps/studio run dev`)
  - package names `@vs/vehicle-type`, `@vs/rig-builder`, `@vs/vehicle-loader`
  - `type: module`
  - TS `strict: true` and `moduleResolution: bundler`
- [ ] **Step 3:** Write the smoke test: `expect(1 + 1).toBe(2)`. Run `npm install && npm test`.
  Expected: 1 passed.
- [ ] **Step 4:** Commit with message `chore: scaffold monorepo` (the spec in `docs/` is
  included in this first commit).

### Task 2: Vehicle type schema and validation

**Files:**
- Create: `packages/vehicle-type/src/schema.ts`, `src/validate.ts`, `src/index.ts`
- Test: `packages/vehicle-type/test/validate.test.ts`

**Interfaces:**
- Produces:
```ts
type Vec2 = [number, number]; type Vec3 = [number, number, number];
type Side = 'L' | 'R';
type LightName = 'headlights'|'tail'|'brake'|'indicatorL'|'indicatorR'|'door'|'signBacklight';
interface Specs { length: number; width: number; floorHeight: number; height: number }
interface NoseStation { t: number; widthScale: number; heightScale: number } // t: 0 = start of nose, 1 = extreme
interface NoseDef { length: number; stations: NoseStation[] }
interface RunningGear { kind: 'bogie'; x: number }          // section-local x of pivot
interface DoorDef { id: string; side: Side; x: number; width: number; height: number; leaves: 1 | 2 }
interface PlaneDef { position: Vec3; size: Vec2; side: Side | 'front' | 'rear' }  // section-local, centre of plane
interface LightDef extends PlaneDef { name: LightName; color: string }
interface SignDef extends PlaneDef { id: string; cols: number; rows: number }  // dot-matrix resolution
interface SectionDef {
  length: number; runningGear: RunningGear[]; doors: DoorDef[];
  lights: LightDef[]; signs: SignDef[]; fleetNumbers: PlaneDef[];
  nose?: NoseDef;          // only the front of section 0 / the rear of the last section
  pantograph?: { x: number };
}
interface VehicleType {
  schemaVersion: 1; id: string; name: string; specs: Specs;
  crossSection: Vec2[];    // right-half outline (z ≥ 0, y), from bottom centre to roof centre
  jointGap: number;        // bellows length between bodies
  sections: SectionDef[];  // front to rear
}
const VehicleTypeSchema: z.ZodType<VehicleType>;
interface ValidationIssue { path: string; message: string }
function validateType(t: unknown): { ok: true; type: VehicleType } | { ok: false; issues: ValidationIssue[] };
function sectionOffsets(t: VehicleType): number[];  // vehicle-frame x of each section's centre at rest
```

- [ ] **Step 1: Write failing tests** in `validate.test.ts`, using a minimal 2-section
  fixture built in the test file:
  - `accepts a consistent type` → `ok === true`
  - `rejects lengths that do not sum to specs.length`: when `Σ section.length +
    jointGap·(n−1)` differs from `specs.length` by more than 0.001, there is an issue whose
    path is `sections`
  - `validateType reports path for door outside section`: a door whose `|x| + width/2 >
    length/2` gives the issue path `sections.1.doors.0`
  - `rejects crossSection wider than specs.width`: `2·max(z)` must equal `specs.width`
    ±0.001, and `max(y)` must equal `specs.height` ±0.001 (path `crossSection`)
  - `rejects unknown light name`
  - `rejects nose on a middle section`
  - `sectionOffsets places front extreme at +L/2`: for the fixture,
    `offsets[0] + len0/2 === L/2` and `offsets[last] − lenLast/2 === −L/2`
- [ ] **Step 2:** Run `npx vitest run packages/vehicle-type`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the zod schema with structural checks, then the cross-field
  checks (above) in `superRefine`. Format issue paths with dots.
- [ ] **Step 4:** Run the tests. Expected: all pass.
- [ ] **Step 5:** Commit with message `feat(vehicle-type): schema and validation`.

### Task 3: GVB 15G preset

**Files:**
- Create: `packages/vehicle-type/src/presets/gvb15g.ts`
- Test: `packages/vehicle-type/test/preset.test.ts`

**Interfaces:**
- Produces: `export const gvb15g: VehicleType`

The values are **placeholder estimates** taken from the reference image. Plan 2's tracing
replaces them. Mark this clearly in a header comment.

- `specs`: length 30.00, width 2.40, floorHeight 0.310, height 3.45 (estimated).
- `jointGap`: 0.60.
- Sections, front to rear:

  | Section | Length (m) | Bogie at | Doors per side | Other |
  |---|---|---|---|---|
  | 0 (cab) | 7.40 | x = +0.9 | 1 | nose, length 2.2 |
  | 1 | 6.40 | none (suspended) | 2 | |
  | 2 | 3.40 | x = 0 | 0 | pantograph at x = 0 |
  | 3 | 6.40 | none (suspended) | 2 | |
  | 4 (rear cab) | 4.00 | x = −0.6 | 1 | nose, length 1.4 |

  The bodies add up to 27.60, plus 4 × 0.60 of joints = 30.00.
- Doors:
  - double leaf, 1.30 wide, 2.05 high, mirrored on L and R
  - ids `L1…L6`, `R1…R6`, numbered front to rear
- Lights:
  - headlights (2) and indicators on the section 0 front
  - tail and brake lights on the section 4 rear
  - one door light per door
  - a sign backlight per sign
- Signs:
  - `front` (cols 112, rows 16) above the windscreen of section 0
  - `side_L` and `side_R` (cols 84, rows 16) on section 2 per side
  - `rear` on section 4
- Fleet numbers: `fleet_0` on the section 0 front below the logo, and `fleet_1` on the
  section 4 rear.
- `crossSection`:
  - bottom at y = 0.25 (skirt)
  - 1.20 half-width from y = 0.40 to y = 2.90
  - roof shoulder radius 0.35 up to y = 3.45 at the centre
  - 12–20 points

- [ ] **Step 1: Write failing test:** `gvb15g validates` → `validateType(gvb15g).ok ===
  true`; plus `gvb15g has 5 sections and 12 doors`.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Write the preset. Export it from `index.ts`.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit with message `feat(vehicle-type): 15G placeholder preset`.

### Task 4: Rig builder — body shells and floors

**Files:**
- Create: `packages/rig-builder/src/loft.ts`, `src/body.ts`
- Test: `packages/rig-builder/test/body.test.ts`

**Interfaces:**
- Consumes: `VehicleType`, `sectionOffsets` (Task 2)
- Produces:
```ts
function loftSection(crossSection: Vec2[], length: number, nose?: { atFront: boolean; def: NoseDef }, ringsPerMetre?: number): THREE.BufferGeometry;
function buildBody(type: VehicleType, i: number): THREE.Group; // named body_i, with shell_i and floor_i; positioned at sectionOffsets[i]
```

Loft: rings of the mirrored cross-section along x.
- Without a nose: the rings are uniform.
- With a nose: over the last `nose.length` metres, interpolate `widthScale` (scales z) and
  `heightScale` (scales y above floorHeight only) linearly between stations.
- Cap the ends with a fan.
- Default ring density: 4 rings per metre (8 inside the nose).

- [ ] **Step 1: Write failing tests:**
  - `bodies span exactly specs.length`: build every body of `gvb15g`; the union bbox x
    extent is 30.00 ±0.001 when the bodies are placed at their offsets (the gaps between
    bodies are expected)
  - `width and height match specs`: the union bbox z extent is 2.40 ±0.001, and max y is
    3.45 ±0.001
  - `floor top at floorHeight`: bbox max y of `floor_i` is 0.310 ±0.0005
  - `nose narrows towards the front`: the shell width at x within 0.05 of the front extreme
    is less than 2.40 × the last station's `widthScale` + 0.01
  - `body origin at centre, top of rail`: `body_i.position.y === 0`, and
    `position.x === sectionOffsets[i]`
- [ ] **Step 2:** Run `npx vitest run packages/rig-builder`. Expected: FAIL.
- [ ] **Step 3:** Implement `loftSection` and `buildBody`. The material is a neutral grey
  `MeshStandardMaterial`; the floor is a thin box.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit with message `feat(rig-builder): lofted body shells`.

### Task 5: Rig builder — parts, bellows, buildRig, glTF export

**Files:**
- Create: `packages/rig-builder/src/parts.ts`, `src/bellows.ts`, `src/buildRig.ts`,
  `src/exportGlb.ts`, `src/index.ts`
- Test: `packages/rig-builder/test/parts.test.ts`, `test/export.test.ts` (vitest
  environment `jsdom` for the export test)

**Interfaces:**
- Consumes: `buildBody` (Task 4)
- Produces:
```ts
function buildRig(type: VehicleType): THREE.Group;                    // root named 'vehicle', following the naming contract
function buildBellowsGeometry(type: VehicleType, j: number): THREE.BufferGeometry; // at rest; attribute 'blend' (itemSize 1)
function exportGlb(root: THREE.Object3D): Promise<ArrayBuffer>;        // GLTFExporter, binary: true
function vehicleJson(type: VehicleType, mode: 'A' | 'B' | 'rig'): object; // { schemaVersion: 1, typeId, specs, mode, type }
```

Parts:
- **Doors:** each leaf is a box 0.04 thick, flush with the shell on its side, from y =
  floorHeight to floorHeight + height. `userData.door` is set.
- **Bogies:** a box 2.0 × 0.6 × 2.2 centred on the pivot.
- **Pantograph:** two arms and a 1.6 m head bar, folded at rest. Its pivots are named as
  in the contract.
- **Lights, signs and fleet planes:** at their `PlaneDef` positions, offset 5 mm outward
  along their side normal.
- **Interior:** side walls 0.05 inside the shell, a seat block per 1.6 m between doors,
  and yellow (`#f2c200`) poles at the door edges.
- **Bellows:** a ring of the cross-section scaled to 0.95, extruded over `jointGap` with 8
  rings. `blend` = ring index / 8.

- [ ] **Step 1: Write failing tests** in `parts.test.ts`:
  - `rig has all contract nodes for gvb15g`: `body_0..4`, `door_L1..L6` and `R1..R6`,
    `bogie_0_0`, `bogie_2_0`, `bogie_4_0`, `pantograph` under `body_2`, `bellows_0..3`,
    `sign_front`, `fleet_0`, `fleet_1`, and at least 2 `light_headlights_*`
  - `door leaves sit on the correct side`: the world z of every `door_L*` is < 0, and of
    every `door_R*` is > 0
  - `bellows blend spans 0..1`: min 0, max 1
- [ ] **Step 2:** Write the failing test `roundtrip keeps names, userData and blend` in
  `export.test.ts`:
  - `exportGlb(buildRig(gvb15g))`, then `GLTFLoader.parseAsync`
  - assert that all contract names exist
  - assert that `door_L1.userData.door.side === 'L'`
  - assert that the `bellows_0` geometry has an attribute named `blend` or `_blend`
    (glTF custom attributes are prefixed with `_`; record which name the loader must
    read)
- [ ] **Step 3:** Run the tests. Expected: FAIL.
- [ ] **Step 4:** Implement. Name the custom attribute `_blend` from the start, so the
  in-memory rig and the loaded glTF use the same name.
- [ ] **Step 5:** Run the tests. Expected: pass.
- [ ] **Step 6:** Commit with message `feat(rig-builder): parts, bellows and glTF export`.

### Task 6: Vehicle runtime — transforms, joints, doors, pantograph, lights, bellows

**Files:**
- Create: `packages/vehicle-loader/src/vehicle.ts`, `src/bellows.ts`, `src/index.ts`
- Test: `packages/vehicle-loader/test/vehicle.test.ts`, `test/bellows.test.ts`

**Interfaces:**
- Consumes: the naming contract; `VehicleType` (read from `root.userData` or passed in)
- Produces:
```ts
class Vehicle {
  constructor(root: THREE.Object3D, type: VehicleType);
  readonly object3d: THREE.Object3D;
  readonly bodyCount: number;
  setBodyTransform(i: number, m: THREE.Matrix4): void;  // vehicle-root space; authoritative
  getBodyTransform(i: number): THREE.Matrix4;
  setJoint(j: number, yaw: number, pitch?: number): void; // re-chains bodies j+1.. from body 0
  setDoor(id: string, open: number): void;   // 0..1, clamped; unknown id throws
  setPantograph(up: number): void;           // 0..1
  setLight(name: LightName, on: boolean, intensity?: number): void;
  update(): void;                            // re-deforms the bellows; call once per frame after the setters
}
function createVehicle(root: THREE.Object3D, type: VehicleType, opts?: { createCanvas?: () => HTMLCanvasElement }): Vehicle;
```

Behaviour:
- **`setJoint`:** the joint pivot is the midpoint of the gap. Body j+1 is rotated about
  that pivot by its yaw (about Y) and pitch (about Z). Rotations accumulate front to rear.
- **Door open:** a plug-sliding motion.
  - For `open` from 0 to 0.2, each leaf moves outward 0.06 m.
  - From 0.2 to 1, each leaf slides along ±x by `width/leaves − 0.05`. A double door's
    leaves part from the centre.
- **Pantograph:** `up` = 1 raises the head to 5.6 m above top of rail. Lower and upper arm
  angles are solved with 2-link IK in the body's XY plane.
- **Lights:** `emissiveIntensity` = on ? (intensity ?? 3) : 0. Brake lights are red,
  headlights warm white.
- **Bellows deformation:**
  - Each vertex keeps its rest position relative to frame A (the rear end of body j) or
    frame B (the front end of body j+1).
  - New position = slerp/lerp between `A_world · p_restA` and `B_world · p_restB` by
    `blend`.
  - Rest positions are captured on construction.

- [ ] **Step 1: Write failing tests:**
  - `setBodyTransform moves only that body`
  - `setJoint(1, 0.2) rotates bodies 2..4 about the joint pivot`: the joint pivot's world
    position is unchanged, and the yaw of body 2 is 0.2
  - `setDoor clamps and throws on unknown id`
  - `door fully open slides leaves apart`: in `door_L3`, leaf 0's x minus leaf 1's x is at
    least 1.2
  - `setPantograph(1) puts head at 5.6 m` (±0.01)
  - `setLight toggles emissiveIntensity on all lights with that name`
  - in `bellows.test.ts`, `bellows endpoints coincide with body ends at R=25`: pose the
    bodies with yaw `2·asin(segmentLength/(2·25))` per joint, call `update()`, and check
    that the bellows vertices with blend 0 and 1 each lie within 0.005 m of the matching
    body end ring
  - also in `bellows.test.ts`, `no bellows triangle flips at R=25`: no face normal's dot
    product with its rest normal is negative
- [ ] **Step 2:** Run `npx vitest run packages/vehicle-loader`. Expected: FAIL.
- [ ] **Step 3:** Implement `Vehicle` and `bellows.ts`.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit with message `feat(vehicle-loader): runtime API and bellows`.

### Task 7: Destination signs and fleet number

**Files:**
- Create: `packages/vehicle-loader/src/font5x7.ts`, `src/dotmatrix.ts`, `src/signs.ts`;
  modify `src/vehicle.ts`
- Test: `packages/vehicle-loader/test/signs.test.ts`

**Interfaces:**
- Produces:
```ts
interface Destination { route?: string; lines: string[] }  // 1–2 lines
function rasterizeDestination(d: Destination, cols: number, rows: number): Uint8Array; // cols*rows, 1 = lit dot
// added to Vehicle:
setDestination(d: Destination, signId?: string): void;   // no signId = all destination signs
setFleetNumber(n: string): void;                          // all fleet planes
```

Layout:
- The route number is right-aligned at 2× scale in the left block.
- The lines are stacked: 1 line centred vertically, or 2 lines at 7 rows each.
- Accents are folded to ASCII (`é`→`e`); characters outside the font become a space.
- Text too wide for its area is first condensed (1-column letter spacing → 0). If it still
  doesn't fit, it is truncated.

Rendering:
- A dot-matrix sign is a `CanvasTexture` on the sign plane. Lit dots are amber `#ffa500`
  circles on black, with `emissiveMap` set.
- The fleet number uses canvas `fillText`: bold sans-serif, black, centred, on a
  transparent background, with the canvas cleared before each draw.
- The canvas comes from an injectable factory (`createCanvas` option on `createVehicle`,
  defaulting to `document.createElement('canvas')`) so tests run in node.

- [ ] **Step 1: Write failing tests:**
  - `rasterizeDestination lights dots for "25 Amstelveen Westwijk"`: the lit count is > 0,
    and the left block contains route dots
  - `rasterizeDestination handles overflow, accents and empty`:
    - `'Café Ünterbaan Extremely Long Destination Name'` doesn't throw and leaves the last
      column within bounds
    - empty `lines: []` gives all zeros
  - `setFleetNumber clears previous value`: with a mock canvas whose ctx records calls,
    `clearRect` comes before `fillText('13')`, and `texture.needsUpdate` is true
  - `setDestination with unknown signId throws`
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. `font5x7.ts` holds A–Z, a–z, 0–9 and `- . / '` as 5×7 bit
  rows.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit with message `feat(vehicle-loader): dot-matrix signs and fleet number`.

### Task 8: poseOnTrack and loadVehicle

**Files:**
- Create: `packages/vehicle-loader/src/track.ts`, `src/load.ts`
- Test: `packages/vehicle-loader/test/track.test.ts`, `test/load.test.ts`

**Interfaces:**
- Produces:
```ts
interface TrackSample { position: THREE.Vector3; heading: number; grade?: number } // heading: yaw of +X about Y
type SampleTrack = (s: number) => TrackSample;  // s = arc length in metres
// added to Vehicle:
poseOnTrack(sample: SampleTrack, sFront: number): void;  // sFront = arc position of the front extreme
async function loadVehicle(baseUrl: string, opts?: { createCanvas?: () => HTMLCanvasElement; fetch?: typeof fetch }): Promise<Vehicle>;
// fetches `${baseUrl}/vehicle.json` and `${baseUrl}/vehicle.glb`, validates json.type, returns createVehicle(gltf.scene, type)
```

Algorithm for `poseOnTrack`. The arc distance from the front extreme to any point equals
`L/2 − x_rest`.
1. A body with 2 or more bogies: position and heading come from its first and last bogie
   pivots, sampled on the track.
2. A body with 1 bogie: the position is the pivot sample. The heading is the track heading
   there.
3. Joint point between body j and j+1:
   - the end point of the neighbour that has a bogie, computed from its pose and rest
     offset
   - if both neighbours have bogies, the average of the two end points
4. A suspended body (no bogie): it spans the joint points on either side of it.
   - Heading = the direction between them.
   - Centre = their midpoint.
   - The half-gap is accounted for by shortening along the heading.
5. `grade` (if given) sets the pitch the same way.
6. Write every body through `setBodyTransform`, in vehicle-root space with the root at
   identity. The simulator places the root.

- [ ] **Step 1: Write failing tests:**
  - `straight track: bodies collinear at rest offsets`: with heading 0 along +X and
    `sFront = 15`, body i's x equals `sectionOffsets[i]` ±0.001
  - `R=25 curve: joint gaps stay within 5 cm`: on a circular track of radius 25 m, the
    distance between body j's rear-end centre and body j+1's front-end centre is
    `jointGap` ±0.05
  - `loadVehicle rejects invalid vehicle.json`: with a mocked `fetch` returning a type
    whose lengths don't add up, the promise rejects with a message containing `sections`
  - `loadVehicle returns working vehicle`: with a mocked `fetch` serving
    `exportGlb(buildRig(gvb15g))` and `vehicleJson(gvb15g, 'rig')`, `setDoor('R1', 1)`
    doesn't throw
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: pass.
- [ ] **Step 5:** Commit with message `feat(vehicle-loader): poseOnTrack and loadVehicle`.

### Task 9: Studio preview app with export

**Files:**
- Create: `apps/studio/index.html`, `vite.config.ts`, `src/main.tsx`, `src/App.tsx`,
  `src/Controls.tsx`, `src/exportZip.ts`
- Test: `apps/studio/test/exportZip.test.ts`

**Interfaces:**
- Consumes: `gvb15g`, `buildRig`, `exportGlb`, `vehicleJson`, `createVehicle`, `Vehicle`
- Produces:
  `buildExportZip(type: VehicleType): Promise<Uint8Array>` → a zip (fflate) containing
  `{typeId}/vehicle.glb` and `{typeId}/vehicle.json` (spec §10 folder; `splats/` comes in
  plan 4)

Layout:
- A full-window Three.js canvas: OrbitControls, a ground grid, two rails 1.435 m apart
  (standard gauge), a hemisphere light plus a directional light.
- A right-hand panel (`Controls.tsx`) with:
  - a bend mode toggle: "joint sliders" (one yaw slider per joint, ±0.35 rad) or "on curve"
    (a radius slider from 18 to 500 m and a position slider, which drive `poseOnTrack`
    against a generated circular track)
  - door checkboxes `L1…R6` plus "all"
  - a pantograph slider
  - light toggles
  - destination inputs (route, line 1, line 2) defaulting to `25` / `Amstelveen` /
    `Westwijk`
  - a fleet number input, defaulting to `3051`
  - an "Export" button that downloads `{typeId}.zip`

- [ ] **Step 1: Write failing test:** `export zip contains glb and json`. Unzip with
  `fflate.unzipSync`; the keys are `gvb15g/vehicle.glb` and `gvb15g/vehicle.json`, and the
  json's `mode` is `'rig'`.
- [ ] **Step 2:** Run the test. Expected: FAIL. Implement `exportZip.ts`. Run the test.
  Expected: pass.
- [ ] **Step 3:** Implement the app. Run `npm run typecheck`. Expected: no errors.
- [ ] **Step 4:** Run `npm run dev` and open the URL. Check visually, with a screenshot via
  the `run` skill:
  - the grey 5-section tram stands on the rails
  - the "on curve" mode at R = 25 bends it with connected bellows
  - doors L3 and R3 open outward and slide
  - the pantograph rises
  - the headlights glow
  - the front sign shows "25 Amstelveen Westwijk" in amber dots
  - the fleet number changes when edited
- [ ] **Step 5:** Run `npm test && npm run typecheck`. Expected: all green.
- [ ] **Step 6:** Commit with message `feat(studio): preview app with controls and export`.

---

## Follow-up plans (not in this plan)

- **Plan 2 — Type editor:**
  - side and front image upload, including real-photo rectification
  - scale from two clicks
  - draggable layout guides and the floor check
  - saving types
- **Plan 3 — Images and output B:**
  - shot list with Gemini prompts
  - upload tagged Gemini/real
  - silhouette and PnP alignment
  - Python backend: background removal, part masks, inpainting of signs and numbers,
    UV/texture baking at 4K per body
- **Plan 4 — Worker and output A:**
  - Windows worker (FastAPI, gsplat), job and result zips, LAN and watched-folder transport
  - per-part surface-bound splat fitting within 8 GB
  - `.spz` export
  - Spark integration in `vehicle-loader` (splats parented to the contract nodes)
