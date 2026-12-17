# Detail Shape (plan 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a "Detail shape" studio mode. In it the user calibrates photos from any angle against the skeleton, traces profiles on vehicle planes or surfaces, and builds, checks and freezes three detail stages for the 15G: skeleton and silhouette, front bumper, and white front panel with folds and hood. The frozen stages end up as real meshes in the rig.

**Architecture:**
- **`@vs/vehicle-type`** gains an optional `detail` field, holding frozen vehicle-frame data in end-local coordinates.
- **`@vs/rig-builder`** handles the geometry:
  - it builds a silhouette end shell in place of the nose taper;
  - it has two part primitives, sweep (for the bumper) and patch (for the panel);
  - it recesses the shell under parts and re-snaps the flat planes to the outermost surface.
- **`@vs/type-editor-core`** gains:
  - a pinhole camera solver, with the plan 2 orthographic frames wrapped behind the same interface;
  - ray-based tracing onto planes and surfaces, and between rays;
  - a detail draft with a freeze state machine;
  - stage solvers that turn traced curves into the frozen defs;
  - check metrics.
- **`apps/studio`** gets the new mode, with photo calibration, tracing, check and freeze, plus an in-browser segmentation worker for outline suggestions.

**Tech Stack:** TypeScript 7, React 19, Vite 8, three 0.187, zod, vitest 5 (jsdom + fake-indexeddb in the studio), and `@huggingface/transformers` for segmentation (single-threaded WASM).

**Spec:** `docs/superpowers/specs/2026-12-17-detail-shape-design.md`. Read it, including the "Settled after the builder check" block in §11.

## Global Constraints

- **Vehicle frame:** +X forward, +Y up, +Z right (L = −Z), origin on the centreline at the top of the rail, front at +L/2. `specs.length` is measured over the outermost point (the bumper).
- **End-local coordinates**, used by all detail data:
  - `d` is the distance inward from the vehicle extreme, so d ≥ 0;
  - `y` is height;
  - `z` ≥ 0 is the right half, and the left half is mirrored.
  - Body-local x is `x = sign·(Lᵢ/2 − d)`, with sign +1 for the front end on section 0 and −1 for the rear end on the last section.
- `schemaVersion` stays `1`. `detail` is optional. **A type without `detail` builds byte-identical to today.** The Task 2 fixture enforces this.
- The type carries **frozen stages only**. Freeze state, `needsCheck` and stages in progress live in `TypeDraft.detail`. When a type with `detail` is opened, its stages count as frozen.
- **The skeleton is read-only** in Detail shape. A change to `skeletonKey(type)` sets `needsCheck` on every stage that has any state.
- **Freezing:**
  - Snapping is baked in at freeze.
  - A frozen part's data never changes, except when the user explicitly unfreezes that part.
  - Unfreezing stage k sets `needsCheck` on every later stage that is frozen.
- **Stage order** is the "tram with cab end" template, ids in this exact order: `silhouette`, `bumper`, `frontPanel`, `headlamps`, `windscreen`, `corners`, `sidePanels`, `doors`, `roof`, `rear`, `interior`.
  - Only the first three are enabled. The others show "comes later".
  - A stage is editable only when every earlier enabled stage is frozen.
- **The rear follows the front by default.** `rearCopy: true` builds an end-mirrored copy on the last section, named `part_{id}_rear`. The silhouette's `rear` is absent when it mirrors the front.
- **Node names:** parts are `part_{id}` under `body_{i}`. Ids use the existing `IdS` regex `^[A-Za-z0-9_-]+$`.
- **Tolerances:**
  - Parts may not exceed specs length, width or height by more than **1 mm** (`DETAIL_TOL = 0.001`).
  - The silhouette meets the cross-section at `start` within 1 mm.
  - The shell recess gap under parts is `RECESS_GAP = 0.002`.
  - End-region rings are sampled at `END_RINGS_PER_METRE = 20`.
- **Photo weights:** real = 1, gemini = 0.25 (`PHOTO_WEIGHT`).
- **Calibration:**
  - Pinhole camera with square pixels and the principal point at the image centre. The unknowns are focal length, rotation and translation.
  - At least 6 point pairs.
  - The result is rejected (an error, not a camera) when the RMS reprojection error is above **5 px** or the solve is degenerate.
- **Suggestions:**
  - `@huggingface/transformers` with model id `Xenova/slimsam-77-uniform`, `numThreads = 1`, in a web worker.
  - Weights are fetched at runtime and never committed.
  - The implementer must confirm the model card's licence is Apache-2.0 or MIT. If it is not, report BLOCKED.
  - When it fails, the UI shows a message and hand tracing still works.
- **Privacy:** images stay in IndexedDB. The only new network request is the model download. No user images or local paths go in the repo or the build.
- **Compatibility:**
  - Plan 1 and 2 types and drafts load unchanged.
  - Re-saving an unedited draft through `draftToType` is a no-op, including for a base with `detail`.
  - Draft files export and import the detail photos' images too.
- **Gestures (plan 2):** a click places a point, a drag moves it (4 px slop), and adding is an opt-in toggle.
- **Commits:** every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Bad calibration input.** With fewer than 6 pairs, all points collinear, or a mislabelled point giving RMS above 5 px, the user sees a clear error and no overlay is drawn from a garbage camera. Tests: Task 5.
2. **A traced click whose ray misses its constraint.** If the ray is parallel to the plane, misses the frozen surface, or has only one ray for a `free` point, the point stays unresolved and is reported. It is never NaN and never silently dropped. Tests: Task 6.
3. **Unfreezing the silhouette after the bumper is frozen.** The bumper is flagged `needsCheck`, and its frozen data and built geometry in the derived type are identical before and after. Tests: Task 7.
4. **Old drafts and draft files.** A plan 2 draft or draft file without `detail` opens in both modes. A draft with detail photos round-trips through export and import with all of its images. Tests: Task 8 and Task 11.
5. **The segmentation model fails to load** (offline or a blocked CDN). Suggestions turn off with a message, and tracing keeps working. Tests: Task 10 and Task 12.

---

## File Structure

| File | Responsibility |
|---|---|
| `packages/vehicle-type/src/detail.ts` | Detail types plus zod schema (`VehicleDetailS`) and the detail validation helpers |
| `packages/vehicle-type/src/schema.ts` | Adds `detail?` to `VehicleType`; the door check uses the silhouette `start` |
| `packages/rig-builder/src/endLocal.ts` | End-local ↔ body-local conversion |
| `packages/rig-builder/src/silhouette.ts` | `silhouetteRing`, `resampleOutline`, the end-region ring generator |
| `packages/rig-builder/src/loft.ts`, `body.ts` | Use silhouette ends in place of the nose when present |
| `packages/rig-builder/src/sweep.ts` | `sweepGeometry` |
| `packages/rig-builder/src/patch.ts` | `patchGeometry` |
| `packages/rig-builder/src/detailParts.ts` | Builds the part meshes, rear copies and the shell recess |
| `packages/rig-builder/src/parts.ts`, `buildRig.ts` | Planes re-snap onto shell plus parts; parts are added before the planes |
| `packages/type-editor-core/src/camera.ts` | `ImageCamera`, `solvePinhole`, plan 2 wrappers |
| `packages/type-editor-core/src/trace.ts` | Constraints, `solvePoint`, `solveCurve`, `skeletonPoints` |
| `packages/type-editor-core/src/detailDraft.ts` | `DetailDraft`, the stage template, the state machine, `skeletonKey` |
| `packages/type-editor-core/src/detailSolve.ts` | Stage curves → frozen defs, plus the bumper snap |
| `packages/type-editor-core/src/detailCheck.ts` | Check metrics |
| `packages/type-editor-core/src/derive.ts`, `inverse.ts` | Attach `detail`; open a type with `detail` |
| `apps/studio/src/detail/segment.ts` | Pure contour helpers |
| `apps/studio/src/detail/segmentWorker.ts`, `useSegmenter.ts` | Worker plus hook |
| `apps/studio/src/detail/*.tsx` | The mode UI |
| `apps/studio/src/storage.ts` | Draft file export and import also carry detail photo images |

---

### Task 1: Detail schema in vehicle-type

**Files:**
- Create: `packages/vehicle-type/src/detail.ts`
- Modify: `packages/vehicle-type/src/schema.ts`, `packages/vehicle-type/src/index.ts`
- Test: `packages/vehicle-type/test/detail.test.ts`

**Interfaces:**
- Produces (exported from `@vs/vehicle-type`):

```ts
export const DETAIL_TOL = 0.001;
export interface EndSilhouette {
  start: number;                         // d where the end region begins (0 < start <= end section length)
  sideTop: Vec2[];                       // (d, y), d ascending from 0 to start, centre plane
  sideBottom: Vec2[];                    // (d, y), same
  plan: { y: number; half: Vec2[] }[];   // per height y: (d, halfWidth), d ascending 0..start
  endOutline: Vec2[];                    // (z, y) half outline at d = 0, bottom centre -> roof centre
  sections: { d: number; outline: Vec2[] }[]; // optional intermediate (z, y) half outlines, 0 < d < start
}
export interface DetailSilhouette { front: EndSilhouette; rear?: EndSilhouette } // rear absent = mirror of front
export interface SweepPartDef { id: string; kind: 'bumper'; end: 'front' | 'rear'; rearCopy: boolean;
  profile: { pts: Vec2[]; sharp: number[] };  // closed (d, y) shape in the centre plane, sharp = vertex indices
  path: Vec2[];                                // (d, z) from z = 0 outward
}
export interface PatchPartDef { id: string; kind: 'frontPanel'; end: 'front' | 'rear'; rearCopy: boolean;
  curves: { pts: Vec3[]; sharp: boolean }[];   // (d, y, z) curves, z from 0 outward, ordered bottom -> top
  thickness: number;
}
export type DetailPartDef = SweepPartDef | PatchPartDef;
export interface VehicleDetail { silhouette?: DetailSilhouette; parts: DetailPartDef[] }
export const VehicleDetailS: z.ZodType<VehicleDetail>;
/** d where the end region of section i starts, or undefined (silhouette start, else nose.length). */
export function endRegionStart(type: VehicleType, i: number): number | undefined;
```

- `VehicleType` gains `detail?: VehicleDetail`.

- [ ] **Step 1: Write the failing tests** in `detail.test.ts`, using a helper `withDetail(detail)` that returns `{...gvb15g, detail}`. Build a valid silhouette `S` whose `start` = the gvb15g nose length:
  - `sideTop` ends at `[start, specs.height]`;
  - `sideBottom` ends at `[start, min crossSection y]`;
  - `endOutline` is the cross-section scaled by 0.8 in z;
  - one plan height at y = 1.5, ending at the cross-section half-width at 1.5.

  The tests:
  - `it('a type without detail validates as before')`: `validate(gvb15g).ok === true`.
  - `it('accepts a valid silhouette and parts')`: `ok === true`.
  - `it('rejects a silhouette that does not meet the cross-section at start')`: `sideTop` ending at `height + 0.01` gives an issue with path `detail.silhouette.front.sideTop` and a message containing `does not meet the cross-section`.
  - `it('rejects part points beyond the specs')`: a bumper `path` point with z = `width/2 + 0.002` gives an issue containing `exceeds specs.width`. A point at `width/2 + 0.0009` is ok.
  - `it('rejects duplicate part ids and bad ids')`: issues contain `duplicate part id` and `id may only contain`.
  - `it('door check uses the silhouette start')`: with `start` larger than `nose.length`, so that a door overlaps the end region, the type gets `overlaps the end region`.
  - `it('start must not exceed the end section length')`.
- [ ] **Step 2:** Run `npx vitest run packages/vehicle-type` and expect FAIL (`withDetail`/`VehicleDetailS` is missing).
- [ ] **Step 3: Implement.** Add `VehicleDetailS` and `.superRefine` checks to `schema.ts`:
  - `endRegionStart` replaces `s.nose.length` in the door check. The existing message `overlaps the nose taper` stays for types without a silhouette; with a silhouette the message is `overlaps the end region`.
  - The silhouette must meet the cross-section at `start`: last `sideTop` y = max cross-section y, last `sideBottom` y = min cross-section y, and each plan half-width = the cross-section half-width at that y (linear interpolation). All within `DETAIL_TOL`.
  - d values must be ascending.
  - Extents within the specs + `DETAIL_TOL`: d ≤ end section length, z ≤ width/2, 0 ≤ y ≤ height.
- [ ] **Step 4:** Run `npx vitest run packages/vehicle-type` and expect PASS. Also run `npx tsc -b`, which must be clean.
- [ ] **Step 5:** Commit `feat(vehicle-type): optional detail shape schema`.

### Task 2: Silhouette end shell

**Files:**
- Create: `packages/rig-builder/src/endLocal.ts`, `packages/rig-builder/src/silhouette.ts`, `packages/rig-builder/test/fixtures/gvb15g-build-hash.json`, `packages/rig-builder/test/silhouette.test.ts`
- Modify: `packages/rig-builder/src/loft.ts`, `packages/rig-builder/src/body.ts`

**Interfaces:**
- Consumes: `EndSilhouette`, `endRegionStart` (Task 1).
- Produces:

```ts
// endLocal.ts
export function toBodyX(type: VehicleType, i: number, end: 'front' | 'rear', d: number): number;
export function endOf(type: VehicleType, i: number): { end: 'front' | 'rear'; sil: EndSilhouette } | undefined; // rear mirrors front when absent
// silhouette.ts
export function resampleOutline(outline: Vec2[], n: number): Vec2[];   // by normalised arc length
export function silhouetteRing(crossSection: Vec2[], sil: EndSilhouette, d: number, n: number): Vec2[]; // (z, y) half ring
export const END_RINGS_PER_METRE = 20;
```

- `loftSection` gains an optional last parameter `ends?: { front?: EndSilhouette; rear?: EndSilhouette }`. When an end is given, it replaces the nose at that end.

**Ring algorithm** (pinned, because the tests depend on it):
1. Keys: (d = 0, `endOutline`), each `sections[k]`, and (d = start, `crossSection`). Each key is resampled to n = max point count × 2 by arc length.
2. The base ring at d is a linear interpolation between the two keys around d.
3. Fit the heights: apply an affine map in y so the base ring's min and max y equal `sideBottom(d)` and `sideTop(d)`, interpolated linearly.
4. Fit the widths: at each plan height yₖ, the scale is `plan_k.half(d) / baseHalfWidthAt(yₖ)`. A ring point at height y gets a z scale interpolated linearly in y between the neighbouring plan heights, held constant outside them. With no plan heights the scale is 1.

- [ ] **Step 1: Freeze today's output first, before you modify `loft.ts`.** Write a test helper `buildHash(type)`: an FNV-1a hash over every mesh's name, position array and index array in `buildRig(type)`, traversed in order. Write the gvb15g value into `fixtures/gvb15g-build-hash.json` with a one-off script run on the unmodified code. Then add `it('a type without detail builds byte-identical')`, comparing against that fixture.
- [ ] **Step 2: Write the failing tests** in `silhouette.test.ts`:
  - `it('ring at start equals the cross-section')`: within 1e-9 after resampling.
  - `it('ring matches side profile and plan outline at stations')`: at d ∈ {0, start/3, 2start/3}, max y = `sideTop(d)` ± 1e-3, min y = `sideBottom(d)` ± 1e-3, and half-width at y = 1.5 is `plan(d)` ± 1e-3.
  - `it('intermediate section is hit exactly')`: when the plan and side profile match the section's own extents, the ring at `sections[0].d` equals that outline ± 1e-3.
  - `it('shell with silhouette is watertight')`: every edge of `shell_0` is shared by exactly two triangles, after merging vertices at 1e-6.
  - `it('bodies still span specs.length with a silhouette')`: bbox x span is 30.0 ± 1e-3.
  - `it('rear mirrors front when rear is absent')`: shell_4's bbox mirrors shell_0's around each body's own centre.
  - `it('floor stays inside the silhouette')`: the floor's half-width at each end ring ≤ the ring's half-width at floorHeight minus 0.29.
- [ ] **Step 3:** Run `npx vitest run packages/rig-builder` and expect FAIL.
- [ ] **Step 4: Implement** `endLocal.ts` and `silhouette.ts`, then the `ends` path in `loftSection`:
  - Rings at `END_RINGS_PER_METRE` over the end region.
  - Fan caps as today, at the d = 0 ring.
  - The middle region is unchanged.
  - Pass `ends` from `buildBody` via `endOf`.
  - The floor taper uses each silhouette ring's half-width at floorHeight in place of the nose `widthScale`.
- [ ] **Step 5:** Run `npx vitest run packages/rig-builder` and expect PASS. The hash test must pass unchanged.
- [ ] **Step 6:** Commit `feat(rig-builder): silhouette end shell`.

### Task 3: Sweep and patch primitives

**Files:**
- Create: `packages/rig-builder/src/sweep.ts`, `packages/rig-builder/src/patch.ts`, `packages/rig-builder/test/primitives.test.ts`

**Interfaces:**
- Produces (geometry in end-local (d, y, z) coordinates, mirrored to z < 0, non-indexed with split normals at sharp features):

```ts
export function sweepGeometry(profile: { pts: Vec2[]; sharp: number[] }, path: Vec2[]): THREE.BufferGeometry;
export function patchGeometry(curves: { pts: Vec3[]; sharp: boolean }[], thickness: number, samples?: { across?: number; between?: number }): THREE.BufferGeometry;
```

**The sweep:**
- At each path vertex the profile is placed in the plane spanned by the path's in-plan outward normal and +y.
- The profile's d coordinate is measured relative to the profile's minimum d, along the outward normal from that path point.
- The two halves join at z = 0, and the far ends get capped.

**The patch:**
- Each curve is resampled to `across` points (default 24) by arc length.
- Between consecutive curves, `between` rows (default 4) are added by centripetal Catmull–Rom across the curves.
- A curve with `sharp: true` ends the spline on both sides, so it becomes a crease.
- The back face is offset by `thickness` along the inward surface normal, and the boundary is stitched closed.

- [ ] **Step 1: Write the failing tests:**
  - **Sweep:**
    - `it('sweep reproduces the profile at the centre plane')`: the vertices at z = 0 form the profile within 1e-6.
    - `it('sweep is closed and symmetric')`: watertight after merging (2 triangles per edge), and the bbox is symmetric in z.
    - `it('sharp profile vertex gives a hard edge')`: normals at that vertex differ by > 60° between faces.
  - **Patch:**
    - `it('patch passes through every curve')`: each curve's resampled points lie on the outer surface within 1e-6.
    - `it('sharp curve is a crease')`: the dihedral angle across a sharp middle curve equals the polyline angle, within 1°, and is not smoothed.
    - `it('patch has the given thickness')`: the distance between an outer vertex and the back face is `thickness` ± 1e-4 in the middle of the patch.
    - `it('patch is watertight and symmetric')`.
- [ ] **Step 2:** Run `npx vitest run packages/rig-builder/test/primitives.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement both, as specified above.
- [ ] **Step 4:** Run it again and expect PASS.
- [ ] **Step 5:** Commit `feat(rig-builder): sweep and patch primitives`.

### Task 4: Detail parts in the rig

**Files:**
- Create: `packages/rig-builder/src/detailParts.ts`, `packages/rig-builder/test/detailParts.test.ts`
- Modify: `packages/rig-builder/src/buildRig.ts`, `packages/rig-builder/src/parts.ts`, `packages/rig-builder/src/index.ts`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:

```ts
export const RECESS_GAP = 0.002;
/** part_{id} (and part_{id}_rear for rearCopy) meshes for body i, in body-local coordinates; recesses shell_i under them. */
export function addDetailParts(type: VehicleType, i: number, body: THREE.Group): THREE.Mesh[];
```

- `addParts` is changed so its raycast probe covers `shell_i` plus the part meshes. Planes snap to the outermost of them.
- `buildRigWithReport` calls `addDetailParts` before `addParts`.

**The recess:** every shell vertex in an end region that has a part over it is moved to sit `thickness + RECESS_GAP` inside that part's outer surface. A vertex has a part over it when a ray from the vertex along its outward normal hits the part within 0.3 m. For a sweep part, the thickness is the part's own depth, so the vertex goes to the part's inner face minus `RECESS_GAP`.

- [ ] **Step 1: Write the failing tests:**
  - `it('builds part_{id} under the right body')`: the front bumper lands under `body_0`, and `rearCopy` adds `part_bumper_rear` under `body_4`, mirrored in x.
  - `it('no shell vertex pokes through a part')`: for each part, no shell vertex lies outside that part's outer surface within its footprint. Check by raycasting along +n from each covered vertex: the first hit is the part.
  - `it('lights and signs land on the outermost surface')`: with a panel over the headlight plane, `light_headlights_0` lies at or outside the panel surface (≥ 0, ≤ LIGHT_OFFSET + 1e-6 from it).
  - `it('parts bend with their body')`: rotating `body_0` moves `part_bumper` with it.
  - `it('glb export contains parts')`: `exportGlb` round trip names include `part_bumper` and `part_frontPanel`.
  - The Task 2 hash test still passes.
- [ ] **Step 2:** Run it and expect FAIL.
- [ ] **Step 3: Implement.** Mesh material is neutral grey, `0x9a9a9a`, the same as the shell. Add `part_` to the `OUTLINED` regex in `apps/studio/src/editor/overlayEdges.ts`.
- [ ] **Step 4:** Run `npx vitest run packages/rig-builder apps/studio` and expect PASS.
- [ ] **Step 5:** Commit `feat(rig-builder): detail parts, shell recess and plane re-snap`.

### Task 5: Camera model and solver

**Files:**
- Create: `packages/type-editor-core/src/camera.ts`, `packages/type-editor-core/test/camera.test.ts`
- Modify: `packages/type-editor-core/src/index.ts`

**Interfaces:**
- Produces:

```ts
// Vec3 is imported from @vs/vehicle-type
export interface ImageCamera {
  kind: 'ortho' | 'persp';
  image: ImageRef;
  project(p: Vec3): Px;
  ray(px: Px): { origin: Vec3; dir: Vec3 };   // dir unit length
  three(): THREE.Camera;                       // for overlays (projectToPx-compatible)
}
export interface PointPair { pointId: string; p: Vec3; px: Px }
export type SolveResult =
  | { ok: true; camera: ImageCamera; rms: number; perPoint: { pointId: string; errPx: number }[] }
  | { ok: false; error: 'too-few-points' | 'degenerate' | 'high-error'; rms?: number; perPoint?: { pointId: string; errPx: number }[] };
export const MIN_CALIB_POINTS = 6;
export const MAX_CALIB_RMS_PX = 5;
export function solvePinhole(pairs: PointPair[], image: ImageRef): SolveResult;
export function sideCamera(calib: SideCalib, length: number, image: ImageRef, shownSide: 'L' | 'R'): ImageCamera;
export function endCamera(calib: FrontCalib, width: number, image: ImageRef, view: 'front' | 'rear'): ImageCamera;
```

**Solver:**
- Model: a pinhole camera with focal length f, rotation R and translation t. The principal point is the image centre and the pixels are square.
- Start values:
  - For non-coplanar points (smallest singular value of the centred point cloud above 1 % of the largest), use a Hartley-normalised DLT, then take K, R and t from an RQ decomposition. Force square pixels and the image-centre principal point.
  - Otherwise, use homography decomposition, Zhang-style, with the known principal point.
- Refinement: Levenberg–Marquardt on 7 parameters (f, a rotation vector, t), for at most 200 iterations.
- Too few points: fewer than 6 pairs.
- Degenerate: all points collinear, a non-finite result, or f ≤ 0.
- High error: RMS above 5 px.
- The ortho wrappers reuse `sideOverlayCamera` and `endOverlayCamera` for `three()`, and the `sideFrame` / `endFrame` maps for `project` and `ray`.

- [ ] **Step 1: Write the failing tests:**
  - **The synthetic setup:** project a set of 12 non-coplanar vehicle points through a known camera. Three poses: a 3/4 front view (f = 1800 px), a near-side view (f = 3000 px) and a high front view, each on a 2720×1530 image.
  - `it('recovers a known camera from noiseless pairs')`: RMS < 0.5 px, and reprojection of 20 other points < 0.5 px.
  - `it('stays accurate with 1 px noise')`: seeded noise, RMS < 2 px, held-out error < 3 px.
  - `it('works with coplanar points')`: 8 points on the side plane z = 1.2 give RMS < 0.5 px.
  - `it('refuses too few, collinear and mislabelled points')`: 5 pairs gives `too-few-points`, collinear gives `degenerate`, and one swapped label in 8 gives `high-error`, with `perPoint` naming the worst.
  - `it('ray and project agree')`: for persp and both ortho wrappers, `project(origin + 10·dir) == px` within 1e-6.
  - `it('ortho wrappers match plan 2 overlay')`: `sideCamera(...).project(p)` equals `projectToPx(sideOverlayCamera(...), image, p)` within 1e-6.
- [ ] **Step 2:** Run `npx vitest run packages/type-editor-core/test/camera.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement as specified above.
- [ ] **Step 4:** Run it again and expect PASS.
- [ ] **Step 5:** Commit `feat(editor-core): pinhole camera solver and ortho wrappers`.

### Task 6: Tracing and skeleton points

**Files:**
- Create: `packages/type-editor-core/src/trace.ts`, `packages/type-editor-core/test/trace.test.ts`

**Interfaces:**
- Consumes: `ImageCamera` (Task 5).
- Produces:

```ts
export type Constraint =
  | { kind: 'plane'; normal: Vec3; offset: number }   // n·p = offset, vehicle frame
  | { kind: 'surface' }                                // first hit on the supplied surface mesh
  | { kind: 'free' };                                  // weighted closest point to >= 2 rays
export const CENTRE_PLANE: Constraint;                 // normal [0,0,1], offset 0
export const PHOTO_WEIGHT = { real: 1, gemini: 0.25 } as const;
export interface Observation { camera: ImageCamera; px: Px; weight: number }
export type PointSolve = { ok: true; p: Vec3; residualM: number } | { ok: false; reason: 'no-observation' | 'parallel' | 'miss' | 'need-two-views' };
export function solvePoint(obs: Observation[], c: Constraint, surface?: THREE.Object3D): PointSolve;
export interface SkeletonPoint { id: string; label: string; p: Vec3 }
/** Points the silhouette cannot move; nose corners only when `silhouetteFrozen`. */
export function skeletonPoints(type: VehicleType, silhouetteFrozen: boolean): SkeletonPoint[];
```

- A `plane` constraint gives the weighted mean of the ray–plane hits.
- A `surface` constraint gives the weighted mean of the first hits. An observation that misses is dropped; if all miss, the result is `miss`.
- A `free` constraint gives the weighted least-squares point closest to all rays, and needs two rays at least 2° apart.
- **Skeleton points**, with ids stable and readable (for example `door-d1-top-front`):
  - per door: 4 corners on its side, at z = the cross-section half-width at that y, on both sides;
  - per bellows: the roof and floor edge, on both sides;
  - per bogie: two rail points at z = ±0.7175, y = 0;
  - roof-edge points at each section centre;
  - with `silhouetteFrozen`: the body front and rear bottom corners, from the frozen silhouette.

- [ ] **Step 1: Write the failing tests:**
  - `it('plane: two photos give the true point')`: synthetic cameras from Task 5's helper (export it from a shared test file `test/helpers/cameras.ts`). Error < 1e-6 noiseless.
  - `it('plane: ray parallel to plane is reported')` gives `parallel`.
  - `it('surface: hits the first surface and reports misses')`: on a box mesh, a ray that misses gives `miss`, never NaN.
  - `it('free: needs two views')`: one observation gives `need-two-views`, and two give the true point < 1e-6.
  - `it('weights favour real photos')`: two conflicting observations with weights 1 and 0.25 give a result 80 % of the way to the real one.
  - `it('skeleton points sit on the type')`: every door point lies on the shell (raycast distance < 1 mm). Ids are unique, and there are no nose points unless `silhouetteFrozen`.
- [ ] **Step 2:** Run `npx vitest run packages/type-editor-core/test/trace.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement as specified above.
- [ ] **Step 4:** Run it again and expect PASS.
- [ ] **Step 5:** Commit `feat(editor-core): ray tracing onto planes, surfaces and between views`.

### Task 7: Detail draft and freeze state machine

**Files:**
- Create: `packages/type-editor-core/src/detailDraft.ts`, `packages/type-editor-core/test/detailDraft.test.ts`
- Modify: `packages/type-editor-core/src/draft.ts` (`TypeDraft.detail?: DetailDraft`)

**Interfaces:**
- Produces:

```ts
export const STAGE_TEMPLATE = ['silhouette','bumper','frontPanel','headlamps','windscreen','corners','sidePanels','doors','roof','rear','interior'] as const;
export type StageId = (typeof STAGE_TEMPLATE)[number];
export const ENABLED_STAGES: StageId[] = ['silhouette', 'bumper', 'frontPanel'];
export interface DetailPhoto { image: ImageRef; source: 'real' | 'gemini';
  calib: { kind: 'pairs'; pairs: { pointId: string; px: Px }[] } | { kind: 'plan2'; view: 'side' | 'front' | 'rear' } }
export interface TracedCurve { id: string; constraint: Constraint; points: { obs: { photo: string; px: Px }[] }[]; sharp: number[]; closed: boolean }
export interface StageState { status: 'open' | 'inProgress' | 'frozen'; needsCheck: boolean;
  curves: Record<string, TracedCurve>; params: Record<string, number | boolean>;
  frozen?: { silhouette?: DetailSilhouette; parts?: DetailPartDef[] } }
export interface DetailDraft { photos: DetailPhoto[]; stages: Partial<Record<StageId, StageState>>; skeletonKey: string }
export function skeletonKey(type: VehicleType): string;   // stable JSON of specs, crossSection, jointGap, sections' length/doors/runningGear/nose
export function newDetailDraft(type: VehicleType): DetailDraft;
export function stageEditable(d: DetailDraft, s: StageId): boolean;
export type DetailAction =
  | { type: 'addPhoto'; photo: DetailPhoto } | { type: 'removePhoto'; key: string }
  | { type: 'setCalibPair'; key: string; pointId: string; px: Px | null }
  | { type: 'setCurve'; stage: StageId; curve: TracedCurve } | { type: 'removeCurve'; stage: StageId; id: string }
  | { type: 'setParam'; stage: StageId; key: string; value: number | boolean }
  | { type: 'freeze'; stage: StageId; frozen: NonNullable<StageState['frozen']> }
  | { type: 'unfreeze'; stage: StageId } | { type: 'acknowledge'; stage: StageId }
  | { type: 'syncSkeleton'; key: string };
export function detailReducer(d: DetailDraft, a: DetailAction): DetailDraft;  // never mutates; ignores edits to frozen or non-editable stages
```

- [ ] **Step 1: Write the failing tests:**
  - `it('only enabled stages in order are editable')`: at the start only `silhouette` is editable. Freezing it makes `bumper` editable. `headlamps` is never editable.
  - `it('edits to a frozen stage are ignored')`: `setCurve` on a frozen stage returns a deep-equal draft.
  - `it('unfreezing flags later frozen stages and keeps their data')`: freeze all three, then unfreeze `silhouette`. `bumper` and `frontPanel` get `needsCheck: true`, their `frozen` is deep-equal to before, and their status is still `frozen`.
  - `it('acknowledge clears needsCheck')`.
  - `it('a skeleton change flags every stage with state')`: `syncSkeleton` with a different key sets `needsCheck` and stores the key; the same key changes nothing.
  - `it('removing a photo removes its observations')`.
- [ ] **Step 2:** Run it and expect FAIL.
- [ ] **Step 3:** Implement as specified above.
- [ ] **Step 4:** Run it and expect PASS.
- [ ] **Step 5:** Commit `feat(editor-core): detail draft and freeze state machine`.

### Task 8: Stage solvers, derive integration and the end-to-end synthetic front

**Files:**
- Create: `packages/type-editor-core/src/detailSolve.ts`, `packages/type-editor-core/test/detailSolve.test.ts`, `packages/type-editor-core/test/fixtures/synthetic-front.ts`
- Modify: `packages/type-editor-core/src/derive.ts`, `packages/type-editor-core/src/inverse.ts`

**Interfaces:**
- Consumes: Tasks 1–7.
- Produces:

```ts
export function photoCameras(d: TypeDraft, type: VehicleType): Map<string, SolveResult>;  // by image key; plan2 photos via sideCamera/endCamera
/** Curve ids each stage expects (the UI lists them; missing required ones block freezing). */
export const STAGE_CURVES: Record<'silhouette' | 'bumper' | 'frontPanel', { id: string; label: string; constraint: Constraint; required: boolean; closed?: boolean; repeat?: boolean }[]>;
export type StageSolve<T> = { ok: true; value: T; unresolved: string[] } | { ok: false; errors: string[] };
export function solveSilhouette(d: TypeDraft, type: VehicleType): StageSolve<DetailSilhouette>;
export function solveBumper(d: TypeDraft, type: VehicleType): StageSolve<SweepPartDef>;   // snapped to the frozen silhouette
export function solveFrontPanel(d: TypeDraft, type: VehicleType): StageSolve<PatchPartDef>;
```

**Curve sets** (the exact ids are fixed):
- **silhouette:**
  - `sideTop` and `sideBottom`: centre plane, required;
  - `plan@{y}`: plane y = const, repeatable, at least one required, with y taken from the param `planY_k`;
  - `endOutline`: the station plane at the extreme, x = L/2, required;
  - `section@{k}`: station plane x = L/2 − `sectionD_k`, optional;
  - `start`: the param `start`, default `endRegionStart` or the nose length.

  The rear uses the param `rearSameAsFront` (default true), plus `rear:` prefixed curves when it is false.
- **bumper:**
  - `profile`: centre plane, closed, required;
  - `path`: plane y = the param `pathY`, required.
- **frontPanel:**
  - `curve@{k}`: surface, ordered by the param order, `sharp` taken from the param `sharp_k`, with at least 3 curves required;
  - `hood`: centre plane, optional, appended as the top curve and its mirror;
  - the param `thickness`, default 0.004.

**Bumper snap (baked):** for each path point, the profile's min-d point is moved in d until it touches the frozen silhouette envelope. Find the touch point by raycasting −x toward the envelope at that (y, z), with the shell built from the frozen silhouette only.

**Derive:**
- `draftToType` attaches `detail` from the frozen stages, as `{ silhouette, parts }`.
- If the draft has no `detail` stages, `base.detail` passes through unchanged, which keeps the re-save no-op.
- `needsCheck` stages still go in, with a warning: code `detail-needs-check`, step `'check'`.
- `draftFromType` given a type with `detail` sets `detail` to the stages frozen from it, with no curves and `needsCheck: false`. `skeletonKey` comes from the type.
- On derive, a `skeletonKey` mismatch adds the warning `detail-skeleton-changed`.

- [ ] **Step 1: Write the failing tests:**
  - **The fixture:** `synthetic-front.ts` defines a ground-truth silhouette, bumper and panel for gvb15g, plus three synthetic cameras: 3/4 front, side and front. Its `clicksFor(curveSet)` returns pixel observations by projecting densely sampled truth points.
  - `it('silhouette from synthetic clicks matches truth')`: within 2 mm at the stations.
  - `it('bumper from synthetic clicks matches truth and touches the envelope')`: no gap or overlap above 2 mm.
  - `it('front panel passes through traced folds')`: within 2 mm, and the crease at a sharp curve is preserved.
  - `it('missing required curves block solving')`: `ok: false` with errors naming the curve ids.
  - `it('unresolved points are listed, not dropped')`: a free point with one view gives `unresolved` containing its id.
  - `it('derived type carries frozen stages only')`: an in-progress bumper is not in `type.detail`.
  - `it('unedited re-save of a type with detail is a no-op')`: `draftToType(draftFromType(t, ...)).type` deep-equals `t` for `t = withDetail(truth)`.
  - `it('frozen bumper unchanged after silhouette unfreeze')`: the regression test for Review Focus 3, comparing derived `detail.parts` before and after.
- [ ] **Step 2:** Run it and expect FAIL.
- [ ] **Step 3:** Implement as specified above.
- [ ] **Step 4:** Run `npx vitest run packages/type-editor-core` and expect PASS, all old tests included.
- [ ] **Step 5:** Commit `feat(editor-core): stage solvers and detail derive`.

### Task 9: Check metrics and generic overlay

**Files:**
- Create: `packages/type-editor-core/src/detailCheck.ts`, `packages/type-editor-core/test/detailCheck.test.ts`
- Modify: `apps/studio/src/editor/overlayEdges.ts` (accept `ImageCamera`)

**Interfaces:**
- Produces:

```ts
export interface CheckRow { curveId: string; pointIndex: number; distM: number; errPx: { photo: string; px: number }[] }
export const CHECK_WARN_M = 0.02;
/** Distance from each solved traced point to the built stage mesh, and its reprojection distance per observing photo. */
export function checkStage(stage: StageId, d: TypeDraft, type: VehicleType, root: THREE.Object3D): { rows: CheckRow[]; maxM: number; rmsM: number };
```

- `projectSegments` in overlayEdges takes an `ImageCamera` (use `camera.three()`). The plan 2 call sites wrap with `sideCamera` / `endCamera`.
- Nearest point uses `THREE.Triangle.closestPointToPoint` over the stage's mesh triangles: `shell_*` end regions for the silhouette, `part_{id}` for parts.

- [ ] **Step 1: Write the failing tests:**
  - `it('zero distance on truth')`: the synthetic fixture gives `maxM < 1e-3`.
  - `it('reports a moved point')`: shifting one click by 20 px flags that row above `CHECK_WARN_M`.
  - `it('perspective overlay lands on the photo')`: with the synthetic 3/4 camera, the projected silhouette segments' endpoints at known corners are within 1 px of the truth projection.
- [ ] **Step 2:** Run it and expect FAIL.
- [ ] **Step 3:** Implement as specified above, then update the plan 2 callers.
- [ ] **Step 4:** Run `npx vitest run` (whole repo) and expect PASS.
- [ ] **Step 5:** Commit `feat(editor-core): detail check metrics; overlays take any camera`.

### Task 10: Segmentation helpers and worker

**Files:**
- Create: `apps/studio/src/detail/segment.ts`, `apps/studio/src/detail/segmentWorker.ts`, `apps/studio/src/detail/useSegmenter.ts`, `apps/studio/test/segment.test.ts`
- Modify: `apps/studio/package.json` (add `@huggingface/transformers`)

**Interfaces:**
- Produces:

```ts
// segment.ts (pure)
export function maskContour(mask: Uint8Array, w: number, h: number): Px[];          // marching squares, largest outer contour
export function simplify(pts: Px[], tolPx: number): Px[];                           // Douglas–Peucker, closed-aware
export function contourSection(contour: Px[], a: Px, b: Px, longArc: boolean): Px[]; // arc between nearest vertices to a and b
// useSegmenter.ts
export type SegmenterState = { status: 'idle' | 'loading' | 'ready' | 'error'; progress?: number; error?: string };
export function useSegmenter(opts?: { createWorker?: () => Worker }): { state: SegmenterState; suggest(image: Blob, click: Px): Promise<Px[] | null> };  // null on any failure
```

- The worker loads `Xenova/slimsam-77-uniform` through `@huggingface/transformers` (`SamModel`, `AutoProcessor`), with `env.backends.onnx.wasm.numThreads = 1`.
- It posts progress events.
- On a click it returns the best mask. The main thread turns that mask into a contour and simplifies it with `tolPx = 2`.
- Before writing code, open the model card. Record the licence in a comment at the top of `segmentWorker.ts`. If the licence is not Apache-2.0 or MIT, report BLOCKED.

- [ ] **Step 1: Write the failing tests:**
  - `it('contour of a filled rectangle mask is its 4 corners after simplify')`.
  - `it('contour picks the largest region')`.
  - `it('contourSection returns the short and long arcs')`.
  - `it('useSegmenter reports error and suggest resolves null when the worker fails')`: inject a fake worker factory with `useSegmenter({ createWorker })` that errors.
- [ ] **Step 2:** Run `npx vitest run apps/studio/test/segment.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement. Make `createWorker` an optional parameter for tests; the default is `new Worker(new URL('./segmentWorker.ts', import.meta.url), { type: 'module' })`.
- [ ] **Step 4:** Run the tests and expect PASS. Run `npm run build:pages` and expect success. Run `grep -rl "slimsam" apps/studio/dist` and expect only JS (no `.onnx` files in dist).
- [ ] **Step 5:** Commit `feat(studio): in-browser segmentation suggestions`.

### Task 11: Detail mode — shell, photos and calibration

**Files:**
- Create: `apps/studio/src/detail/DetailApp.tsx`, `apps/studio/src/detail/PhotoStrip.tsx`, `apps/studio/src/detail/CalibratePhoto.tsx`, `apps/studio/src/detail/StageList.tsx`, `apps/studio/src/detail/useDetailDraft.ts`, `apps/studio/test/detailStorage.test.ts`
- Modify: `apps/studio/src/App.tsx` (mode `'detail'`, button "Detail shape"), `apps/studio/src/storage.ts`

**Interfaces:**
- Consumes: `useDraft` and the draft list from plan 2, plus Tasks 5–8.
- Produces: `useDetailDraft(id)` → `{ draft, dispatch(DetailAction), derived, cameras }`. It wraps `useDraft`. On load it creates `detail` with `newDetailDraft` when missing, and dispatches `syncSkeleton`.

**Behaviour:**
- **Draft picker:** drafts listed as in the editor's Start step. A draft whose `draftToType` is not `ok` shows "Finish the type in the Type editor first".
- **StageList:** shows the `STAGE_TEMPLATE`. Disabled stages are labelled "comes later". Each stage shows its status: open, in progress, frozen, or frozen + "needs check".
- **PhotoStrip:**
  - add a photo, marking it real or Gemini;
  - plan 2 images appear automatically as `plan2` photos;
  - each photo shows its RMS or an error badge.
- **CalibratePhoto:**
  - a list of `skeletonPoints`;
  - select a point, then click on the photo to place it (drag moves it, as in plan 2's `gesture.ts`);
  - after at least 6 points the skeleton overlay is drawn, but only when `solvePinhole` is `ok`;
  - per-point errors are listed;
  - errors show in plain words: "Place at least 6 points", "Points lie on one line", "Point X does not fit (N px)".
- **Saving:** reuse the plan 2 Check step's save controls (Download type, Save in browser, Export draft) on the derived type; the Preview picker shows saved types as before.
- **Storage:** `exportDraftFile` and `importDraftFile` include `detail.photos[].image` keys. An import with missing detail images is rejected atomically, as in plan 2.

- [ ] **Step 1: Write the failing tests:**
  - `it('draft file round-trips detail photo images')`.
  - `it('import rejects a file missing a detail image')`.
  - `it('plan 2 draft without detail opens and gets a fresh detail')` (via the `useDetailDraft` logic factored into a pure `ensureDetail(d, type)`).
- [ ] **Step 2:** Run `npx vitest run apps/studio` and expect FAIL.
- [ ] **Step 3:** Implement the components and storage changes.
- [ ] **Step 4:** Run `npx vitest run apps/studio`, `npx tsc -b` and `npm run build:pages`; all must pass or succeed.
- [ ] **Step 5:** Commit `feat(studio): detail shape mode with photo calibration`.

### Task 12: Detail mode — tracing, check, freeze and live 3D

**Files:**
- Create: `apps/studio/src/detail/StagePanel.tsx`, `apps/studio/src/detail/TraceCanvas.tsx`, `apps/studio/src/detail/stageView.ts`, `apps/studio/test/stageView.test.ts`
- Modify: `apps/studio/src/detail/DetailApp.tsx`; reuse `editor/Live3D.tsx` and `editor/ImageCanvas.tsx`

**Interfaces:**
- Consumes: Tasks 7–11.
- Produces (pure, tested):

```ts
export function curveGuides(stage: StageId, d: TypeDraft, photoKey: string): Guide[];      // traced points as seen on that photo (own clicks solid, others' reprojected dashed)
export function freezeGate(stage: StageId, d: TypeDraft, type: VehicleType): { enabled: boolean; reason?: string };
export function stageType(stage: StageId, d: TypeDraft, type: VehicleType): VehicleType;  // derived type plus the in-progress stage, for Live3D only
```

**StagePanel:**
- Lists `STAGE_CURVES` with the active curve highlighted.
- Has param inputs: `start`, plan heights, `pathY`, `thickness`, and `rearSameAsFront`.
- An "Add points" toggle; the plan 2 gesture rules apply.
- A per-vertex "sharp" toggle.
- A "Suggest outline" button. A click on the photo calls `suggest`; the result shows dashed; "Use" replaces the active curve's points between its first and last point with `contourSection`. While the model loads there is a progress bar. On error the panel shows "Suggestions unavailable — trace by hand" and the button turns off.
- **Check** shows the `checkStage` table, with rows above `CHECK_WARN_M` in red. The overlay of the stage mesh is drawn on every photo.
- **Freeze** is enabled per `freezeGate`: required curves present, the solve `ok`, and no stage earlier in the order unfrozen. It dispatches `freeze` with the solved value.
- **Unfreeze** asks for confirmation: "Later parts will be marked 'needs check'".
- **Live3D** shows `stageType`.

- [ ] **Step 1: Write the failing tests:**
  - `it('freeze gate names the missing curve')`.
  - `it('freeze gate is closed while an earlier stage is unfrozen')`.
  - `it('curve guides show other photos\' points reprojected')`.
  - `it('stageType includes the in-progress stage but derive does not')`.
  - `it('suggest failure leaves tracing usable')`: the reducer still accepts `setCurve` after a segmenter error state. This covers Review Focus 5.
- [ ] **Step 2:** Run `npx vitest run apps/studio/test/stageView.test.ts` and expect FAIL.
- [ ] **Step 3:** Implement as specified above.
- [ ] **Step 4:** Run `npx vitest run`, `npx tsc -b` and `npm run build:pages`; all must pass or succeed.
- [ ] **Step 5: Manual check.** Run `npm run dev`. Open a plan 2 draft, add a photo, calibrate 6 points and check that the overlay follows the tram. Trace `sideTop`, freeze the silhouette, and check that the Preview picker type shows the new nose after saving. Note the results in the report.
- [ ] **Step 6:** Commit `feat(studio): tracing, check and freeze for detail stages`.
