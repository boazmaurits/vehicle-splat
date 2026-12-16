# Type Editor (plan 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A guided measure wizard (A) and a check overlay (B) in the studio. Together they turn a
side-on and a front image into a validated `VehicleType`, and they open existing types to check
them over images.

**Architecture:**
- A new pure package `@vs/type-editor-core`: draft model, calibration, `draftToType`,
  `typeToGuides`, checks. It is unit-tested in node.
- `apps/studio` gets a "Type editor" mode: React steps, an image canvas with guides, an overlay,
  IndexedDB storage.
- The Preview mode gets a vehicle picker.
- Small additions to `@vs/vehicle-type` (door-in-nose validation, a `presets` list) and to
  `@vs/rig-builder` (plane-miss warnings).

**Tech Stack:** TypeScript 7, React 19, Three.js 0.187, vitest 5 (+ jsdom, + `fake-indexeddb` for
storage tests), Vite 8.

**Spec:** `docs/superpowers/specs/2026-12-16-type-editor-design.md` (parent:
`docs/superpowers/specs/2026-12-11-vehicle-splat-design.md`)

## Global Constraints

- The `VehicleType` schema **shape does not change**. Only validation becomes stricter
  (door-in-nose).
- The vehicle frame is unchanged:
  - +X forward, +Y up, +Z right; L = −Z, R = +Z.
  - Front extreme at x = +L/2.
  - Section-local origin: the section centre, on the centreline, at top of rail.
- **Image pixels:** `Px = [u, v]`, with u to the right and v downward, in natural image pixels
  (not CSS pixels).
- **Side image:**
  - The two rail clicks define the baseline (y = 0) and the tilt θ = atan2(v2 − v1, u2 − u1).
    Every side point is rotated by −θ about rail point 1 before measuring.
  - Scale `s = known.length / |u'_rear − u'_front|`, in m/px.
  - `x = L/2 − (u' − u'_front)·s·sign(u'_rear − u'_front)`
  - `y = (v'_rail − v')·s`
- **Front image:** the same rail and tilt rule.
  - `s = known.width / |u'_right − u'_left|`
  - `uc` = the midpoint of the left and right clicks.
  - **Vehicle right (+Z) appears on the image's left:** `z = −(u' − uc)·s`.
  - `y = (v'_rail − v')·s`
- **Rear image** (optional): the same as front, but vehicle right appears on the image's right:
  `z = +(u' − uc)·s`.
- Over 1.2 m means a double door; there is a per-door override. One door height and one joint gap
  per type.
- **Warning thresholds:**
  - floor off by more than 0.03 m
  - roof (side vs front) off by more than 0.03 m
  - a joint gap more than 0.03 m from the mean
- Defaults for a new type: known length 30.00, width 2.40, floor height 0.31; front sign 112×16;
  side sign 84×16; nose `widthScale` at the tip 0.8.
- **Light colours** (the existing preset values):
  - headlights `#fffbe8`
  - tail `#ff1a1a`
  - brake `#ff0000`
  - indicators `#ffa000`
  - door `#fff4d6`
- Images never leave the browser. No user images are committed to the repo.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The front end is on the right of the side image** (a mirrored shot): every derived x must
   still have the front at +L/2. Test `side calibration handles front on the right` (Task 3).
2. **Clicks out of order** (bellows edges or door edges clicked right-to-left, joints not sorted):
   they are normalised with min/max and sorted front to rear. Test
   `derive normalises reversed edges and unsorted joints` (Task 4).
3. **A missing step** (no front image, no nose clicks) for a new type with no base: `draftToType`
   still returns a valid type (default box cross-section, no nose) plus a warning for each missing
   step. Test `new draft with only side layout yields a valid type and missing-step warnings`
   (Task 5).
4. **A reload mid-way through a step:** the draft, including the images, comes back exactly. Test
   `draft and images survive save/load` (Task 8).
5. **A multi-MB draft export/import:** the images are byte-identical after the round trip. Test
   `export/import draft file round-trips images byte-exact` (Task 8).

---

## File Structure

```
packages/vehicle-type/src/{schema.ts (door-in-nose), presets/index.ts (presets list), index.ts}
packages/rig-builder/src/{parts.ts, buildRig.ts (buildRigWithReport), index.ts}
packages/type-editor-core/
  package.json, tsconfig.json
  src/{draft.ts, calibrate.ts, layout.ts, shape.ts, planes.ts, derive.ts, checks.ts, inverse.ts, defaults.ts, index.ts}
  test/{calibrate.test.ts, layout.test.ts, derive.test.ts, checks.test.ts, inverse.test.ts, fixtures/gvb15g-side.ts}
apps/studio/src/
  App.tsx (mode switch), preview/PreviewApp.tsx (moved from App.tsx; vehicle picker), Controls.tsx
  storage.ts
  editor/{EditorApp.tsx, ImageCanvas.tsx, Overlay.tsx, StepList.tsx, steps/{Start,Side,Layout,Front,Nose,Planes,Check}.tsx}
apps/studio/test/storage.test.ts
```

---

### Task 1: Validation and rig warnings for the plan 1 leftovers

**Files:**
- Modify: `packages/vehicle-type/src/schema.ts`
- Create: `packages/vehicle-type/src/presets/index.ts`
- Modify: `packages/vehicle-type/src/index.ts`
- Modify: `packages/rig-builder/src/parts.ts`, `src/buildRig.ts`, `src/index.ts`
- Test: `packages/vehicle-type/test/validate.test.ts`, `packages/rig-builder/test/parts.test.ts`

**Interfaces:**
- Produces:
  - `export const presets: VehicleType[]` (currently `[gvb15g]`)
  - `buildRigWithReport(type: VehicleType): { root: THREE.Group; warnings: string[] }`
  - `buildRig(type)` keeps returning `root` only (it delegates).

- [ ] **Step 1: Write failing tests:**
  - `rejects a door overlapping the nose taper`: a door with `|x| + width/2 > length/2 − nose.length`
    on the nose end of its section gives the issue path `sections.0.doors.0`, and the message
    contains `nose`. Only the nose side counts: the front of section 0 and the rear of the last
    section.
  - `gvb15g still validates`.
  - `buildRigWithReport warns when a plane misses the shell`: move a sign 5 m outside the body. The
    warnings contain `sign_front` and `no shell surface`.
  - `buildRigWithReport has no warnings for gvb15g`.
- [ ] **Step 2:** Run `npx vitest run packages/vehicle-type packages/rig-builder`. Expected: the
  new tests FAIL.
- [ ] **Step 3:** Implement:
  - the door-in-nose check in `superRefine`;
  - in `planeMesh`, accept a `warn: (msg: string) => void` callback and call it with
    `${name}: kept authored position, no shell surface found` when every ray misses;
  - `buildRigWithReport` collects the warnings;
  - the studio's existing `buildRig` call is unchanged.
- [ ] **Step 4:** Run the full `npm test` and `npm run typecheck`. Expected: all green.
- [ ] **Step 5:** Commit with message
  `feat: door-in-nose validation, rig plane-miss warnings, presets list`.

### Task 2: type-editor-core package and the draft model

**Files:**
- Create: `packages/type-editor-core/package.json` (name `@vs/type-editor-core`; deps
  `@vs/vehicle-type`, `@vs/rig-builder`, `three`), `tsconfig.json`, `src/draft.ts`,
  `src/defaults.ts`, `src/index.ts`
- Modify: root `tsconfig.json` references, `vitest.workspace.ts` (already globs `packages/*`)
- Test: `packages/type-editor-core/test/draft.test.ts`

**Interfaces:**
- Produces (`draft.ts`):
```ts
export type Px = [number, number];
export type Rect = [Px, Px];                       // two opposite corners, any order
export interface ImageRef { key: string; width: number; height: number; name: string }
export interface SideCalib { front: Px; rear: Px; rail: [Px, Px] }
export interface FrontCalib { left: Px; right: Px; rail: [Px, Px] }
export interface DoorGuide { u0: number; u1: number; leavesOverride?: 1 | 2 }
export interface SignGuide { rect: Rect; cols: number; rows: number }
export interface SideGuides {
  shownSide: 'L' | 'R'; mirrorSides: boolean;
  joints: [number, number][];                      // bellows edges (u px), any order
  doors: DoorGuide[]; bogies: number[]; pantograph?: number;
  floorV?: number; roofV?: number; doorTopV?: number;   // v px, measured on the rotated image
  noseFront?: Px[]; noseRear?: Px[]; rearNoseSameAsFront: boolean; widthScaleTip: number;
  sideSign?: SignGuide;
}
export interface EndGuides {                       // front or rear image
  outline?: Px[];                                  // one half, bottom centre -> roof centre
  headlight?: Rect; indicator?: Rect; sign?: SignGuide; fleet?: Rect;
}
export interface TypeDraft {
  version: 1; id: string; name: string;
  known: { length: number; width: number; floorHeight: number };
  images: { side?: ImageRef; front?: ImageRef; rear?: ImageRef };
  sideCalib?: SideCalib; frontCalib?: FrontCalib; rearCalib?: FrontCalib;
  side: SideGuides; front: EndGuides; rear: EndGuides; rearSameAsFront: boolean;
  base?: VehicleType;                              // way B: passthrough source
  touched: { outline: boolean; nose: boolean; planes: string[] };  // planes: 'headlight'|'indicator'|'sign'|'fleet'|'sideSign'|'rear:*'
  updated: number;
}
export function newDraft(id: string, name: string): TypeDraft;   // defaults from defaults.ts
```
- `defaults.ts`: the constants from Global Constraints, plus `DOUBLE_DOOR_MIN = 1.2` and
  `WARN_TOL = 0.03`.

- [ ] **Step 1: Write failing test** `newDraft has spec defaults`:
  - `known` is `{30, 2.4, 0.31}`
  - `side.widthScaleTip` is 0.8
  - `side.mirrorSides` is true
  - `rearSameAsFront` is true
  - `touched` is empty
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement. Run `npm install` to link the package.
- [ ] **Step 4:** Run the test and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(type-editor-core): package and draft model`.

### Task 3: Calibration

**Files:**
- Create: `packages/type-editor-core/src/calibrate.ts`
- Test: `packages/type-editor-core/test/calibrate.test.ts`

**Interfaces:**
- Produces:
```ts
export interface SideFrame { s: number; toVehicle(p: Px): { x: number; y: number }; toPx(x: number, y: number): Px; rotate(p: Px): Px }
export interface EndFrame  { s: number; toVehicle(p: Px): { z: number; y: number }; toPx(z: number, y: number): Px; rotate(p: Px): Px }
export function sideFrame(c: SideCalib, length: number): SideFrame;
export function endFrame(c: FrontCalib, width: number, view: 'front' | 'rear'): EndFrame;
```
The formulas are in Global Constraints. `toPx` is the exact inverse of `toVehicle`. `rotate`
exposes the tilt-corrected pixel, which is used for the v-guides.

- [ ] **Step 1: Write failing tests:**
  - `side calibration maps the ends to ±L/2`: with the fixture front `[52, 966]`, rear
    `[2530, 966]`, rail `[[400, 966], [2100, 966]]`:
    - x(front) = 15.000 ±1e-9
    - x(rear) = −15.000
    - y at v = 940 is 26·s, which is 0.3148 ±1e-3
  - `side calibration handles front on the right`: swap front and rear. x(front click) = +15.
  - `side calibration corrects tilt`: rotate every fixture point by 2° about `[400, 966]`. The
    derived x and y match the level case within 1e-6.
  - `end frame: vehicle right is image left on the front view and image right on the rear view`.
  - `toPx inverts toVehicle` (side and end, 10 random points, within 1e-9).
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(type-editor-core): side/front calibration`.

### Task 4: Layout derivation (the side image) and the acceptance fixture

**Files:**
- Create: `packages/type-editor-core/src/layout.ts`,
  `packages/type-editor-core/test/fixtures/gvb15g-side.ts`
- Test: `packages/type-editor-core/test/layout.test.ts`

**Interfaces:**
- Consumes: `sideFrame` (Task 3)
- Produces:
```ts
export interface Warning { code: 'floor-mismatch' | 'roof-mismatch' | 'gap-spread' | 'bogie-under-joint' | 'missing-step' | 'rig' | 'validation'; step: 'side' | 'layout' | 'front' | 'nose' | 'planes' | 'check'; message: string }
export interface Layout {
  sections: { length: number; doors: DoorDef[]; bogieX: number[]; pantographX?: number }[];
  jointGap: number; height?: number; doorHeight?: number; floorMeasured?: number;
}
export function deriveLayout(d: TypeDraft): { layout: Layout; warnings: Warning[] };
```
Rules:
- Boundaries, front to rear: the front end, the edges of each sorted joint, then the rear end.
- `jointGap` = the mean gap. If any gap is more than 0.03 from the mean, warn `gap-spread`.
- The residual `L − Σlen − gap·(n−1)` is distributed proportionally to the raw lengths. The total
  equals L within 1e-6.
- Doors:
  - centre and width are converted to metres;
  - the door goes to the section containing its centre, with a local x;
  - leaves = `leavesOverride ?? (width > 1.2 ? 2 : 1)`;
  - ids are numbered front to rear per side (`${side}${n}`), and with `mirrorSides` the other side
    gets the same n and x;
  - door height = `(floorV − doorTopV)·s`, shared by all doors.
- Bogies: inside a gap → warn `bogie-under-joint` and drop it. Otherwise, a local x in its section.
- `floorMeasured` is checked against `known.floorHeight` and warns `floor-mismatch`.
- `height` = `(railV' − roofV')·s`.

The fixture holds the numbers from spec §10 verbatim, plus `shownSide: 'R'` and
`mirrorSides: true`.

- [ ] **Step 1: Write failing tests:**
  - `fixture reproduces the committed 15G layout within 3 cm`: compare section lengths, jointGap,
    each door's x/width/leaves (per section) and bogie x with `gvb15g`, at ±0.03.
  - `fixture door ids are L1..L4 and R1..R4`.
  - `derive normalises reversed edges and unsorted joints`: reverse each pair and shuffle the
    joints. The result is identical.
  - `total length is exact`.
  - `warns floor-mismatch when the floor line is 5 cm off` (the fixture with `floorV` 936).
  - `bogie in a bellows gap gives bogie-under-joint and is dropped`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(type-editor-core): layout derivation with 15G fixture`.

### Task 5: Shape, planes and `draftToType` with passthrough

**Files:**
- Create: `packages/type-editor-core/src/shape.ts`, `src/planes.ts`, `src/derive.ts`
- Test: `packages/type-editor-core/test/derive.test.ts`

**Interfaces:**
- Consumes: `deriveLayout` (Task 4), `endFrame` (Task 3), `validateType`, `buildRigWithReport`
  (Task 1)
- Produces:
```ts
export function crossSectionFrom(outlineVehicle: { z: number; y: number }[], width: number, height: number): Vec2[];
export function noseFrom(points: { x: number; y: number }[], atFront: boolean, floorHeight: number, height: number, widthScaleTip: number): NoseDef;
export const DEFAULT_CROSS_SECTION: (width: number, height: number, floorHeight: number) => Vec2[];
export function draftToType(d: TypeDraft): { type: VehicleType; warnings: Warning[]; ok: boolean };
```
Rules:
- **`crossSectionFrom`:**
  - take |z|, sort bottom to roof by path order (as clicked);
  - force the first and last z to 0;
  - scale z so that max = width/2, and y so that max = height;
  - at least 8 points, otherwise throw.
- **`noseFrom`:**
  - nose length = the x extent of the points;
  - t = 0 at the start and 1 at the tip;
  - `heightScale(t) = (y − floorH)/(height − floorH)`, with t = 0 forced to 1;
  - stations at each clicked point;
  - `widthScale` is linear from 1 to `widthScaleTip`.
- **Planes** (`planes.ts`):
  - front rectangles become section 0 front planes with position `[len/2, y, z]` and side
    `'front'`;
  - headlights are a mirrored pair at ±|z|;
  - `indicatorL` at −|z| and `indicatorR` at +|z|;
  - the sign is `SignDef` id `'front'`; the fleet plane is `PlaneDef`.
- **The rear, when `rearSameAsFront`:**
  - the last section gets `'rear'` planes at `−len/2`;
  - tail lights at the headlight rectangle;
  - brake lights at the indicator rectangle;
  - sign `'rear'` and the fleet plane mirrored.
- **Side sign:** goes to the section containing its centre. Its id is `side_${shownSide}`; with
  `mirrorSides` it is also mirrored as `side_${other}`.
- **Door lights:** one per door, `[d.x, floorH + d.height + 0.15, ±width/2]`, size `[0.3, 0.1]`,
  colour `#fff4d6`.
- **Passthrough with a base:**
  - guided fields (spec §9) come from the draft;
  - `crossSection` from the draft only if `touched.outline`;
  - `nose` from the draft only if `touched.nose`;
  - each plane group from the draft only if it is listed in `touched.planes`;
  - everything else is copied from the base.
- **Without a base:** a missing outline gives `DEFAULT_CROSS_SECTION`; a missing nose gives no
  nose; missing rectangles give no planes. Each produces a `missing-step` warning.
- **Last:**
  - roof from the front image vs `height` from the side image: more than 0.03 apart warns
    `roof-mismatch`;
  - run `validateType` (issues become `validation` warnings and `ok = false`);
  - run `buildRigWithReport` (warnings become `rig` warnings).

- [ ] **Step 1: Write failing tests:**
  - `crossSectionFrom normalises to width/height exactly and mirrors on the z sign`.
  - `noseFrom gives heightScale 1 at t=0 and the clicked drop at the tip`.
  - `new draft with only side layout yields a valid type and missing-step warnings` (from the
    Task 4 fixture).
  - `full draft (fixture + synthetic front clicks generated with endFrame.toPx from gvb15g)
    validates and builds without rig warnings`.
  - `passthrough: draft with base gvb15g and untouched outline/nose/planes keeps those fields
    deep-equal to the base`.
  - `touched outline replaces only crossSection`.
  - `roof-mismatch when the front roof differs by 5 cm`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with message
  `feat(type-editor-core): draftToType with shape, planes and passthrough`.

### Task 6: `typeToGuides` (way B) and round-trip

**Files:**
- Create: `packages/type-editor-core/src/inverse.ts`, `src/checks.ts`
- Test: `packages/type-editor-core/test/inverse.test.ts`, `test/checks.test.ts`

**Interfaces:**
- Produces:
```ts
export function draftFromType(type: VehicleType, sideCalib: SideCalib, frontCalib: FrontCalib, images: TypeDraft['images']): TypeDraft;  // base = type, touched empty
export function issuesByStep(w: Warning[]): Record<Warning['step'], Warning[]>;
```
`draftFromType` places all guides from the type through `sideFrame(...).toPx` and
`endFrame(...).toPx`:
- joints from the section boundaries;
- doors of the shown side (`'R'` by default);
- bogies and the pantograph;
- `floorV` from `floorHeight`, `roofV` from `height`, `doorTopV` from the first door's height;
- `noseFront` and `noseRear` from the nose stations;
- the front outline from `crossSection`;
- rectangles from the planes.

- [ ] **Step 1: Write failing tests:**
  - `round-trip: draftToType(draftFromType(gvb15g, ...)) equals gvb15g within 1 mm on guided
    fields and exactly on passthrough fields`, using the fixture side calibration and a synthetic
    front calibration.
  - `round-trip works with front on the right of the side image`.
  - `issuesByStep groups warnings by step`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(type-editor-core): typeToGuides round-trip and issue grouping`.

### Task 7: Studio mode switch and Preview vehicle picker

**Files:**
- Create: `apps/studio/src/preview/PreviewApp.tsx` (the current `App.tsx` body, parameterised by
  `type`)
- Modify: `apps/studio/src/App.tsx` (top bar: "Preview" | "Type editor"; editor placeholder for
  now), `Controls.tsx` (vehicle picker at the top)
- Test: `apps/studio/test/picker.test.ts`

**Interfaces:**
- Consumes: `presets` (Task 1)
- Produces:
  - `PreviewApp({ type }: { type: VehicleType })` rebuilds the scene when `type.id` changes;
  - `listVehicleOptions(stored: VehicleType[]): { id: string; label: string; type: VehicleType }[]`
    — presets first; stored types whose id equals a preset's id get the label suffix
    `(in browser)`.

- [ ] **Step 1: Write failing test:** `listVehicleOptions puts presets first and labels stored
  duplicates`.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement. Switching vehicles disposes the old scene (renderer, geometries,
  textures). The stored list is empty until Task 8.
- [ ] **Step 4:** Run `npm test` and `npm run typecheck`. Start `npm run dev`; the Preview looks as
  before, and the mode switch shows a placeholder.
- [ ] **Step 5:** Commit with message `feat(studio): mode switch and vehicle picker`.

### Task 8: Storage (IndexedDB autosave, draft and type files)

**Files:**
- Create: `apps/studio/src/storage.ts`
- Test: `apps/studio/test/storage.test.ts` (uses `fake-indexeddb/auto`, as a devDependency of
  apps/studio)

**Interfaces:**
- Produces:
```ts
export async function saveDraft(d: TypeDraft): Promise<void>;
export async function loadDraft(id: string): Promise<TypeDraft | undefined>;
export async function listDrafts(): Promise<{ id: string; name: string; updated: number }[]>;
export async function putImage(key: string, blob: Blob): Promise<void>;
export async function getImage(key: string): Promise<Blob | undefined>;
export async function saveType(t: VehicleType): Promise<void>;
export async function listTypes(): Promise<VehicleType[]>;
export async function deleteType(id: string): Promise<void>;
export async function exportDraftFile(d: TypeDraft): Promise<Blob>;   // JSON: { draft, images: { [key]: dataURL } }
export async function importDraftFile(f: Blob): Promise<TypeDraft>;   // stores the images, returns the draft
export function typeFileBlob(t: VehicleType): Blob;                   // `${id}.vehicle-type.json` content
```
- The database is `vehicle-splat`, version 1, with stores `drafts` (keyPath `id`), `images` and
  `types` (keyPath `id`).
- `saveType` rejects a type that fails `validateType`.

- [ ] **Step 1: Write failing tests:**
  - `draft and images survive save/load`
  - `export/import draft file round-trips images byte-exact` (a 3 MB random blob)
  - `saveType rejects invalid type`
  - `listTypes returns saved types`
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Wire `listTypes()` into the Preview picker (Task 7).
- [ ] **Step 4:** Run the tests and the typecheck. Expected: PASS.
- [ ] **Step 5:** Commit with message `feat(studio): IndexedDB storage and draft/type files`.

### Task 9: Editor shell, image canvas, steps Start/Side/Layout/Front

**Files:**
- Create: `apps/studio/src/editor/EditorApp.tsx`, `ImageCanvas.tsx`, `StepList.tsx`,
  `steps/Start.tsx`, `steps/Side.tsx`, `steps/Layout.tsx`, `steps/Front.tsx`
- Modify: `apps/studio/src/App.tsx` (render EditorApp in the editor mode)
- Test: `apps/studio/test/editorState.test.ts`

**Interfaces:**
- Consumes: the core (Tasks 2–6) and storage (Task 8)
- Produces:
  - `useDraft(id)`: a React hook holding the `TypeDraft`. It autosaves with a 300 ms debounce via
    `saveDraft`, and re-derives `draftToType` on every change (memoised).
  - `editorReducer(draft: TypeDraft, action: EditorAction): TypeDraft`, a pure function with these
    actions:
    - `setCalib`
    - `addJoint` / `moveJoint` / `removeJoint`
    - `addDoor` / `moveDoorEdge` / `toggleLeaves` / `removeDoor`
    - `addBogie` / `moveBogie` / `removeBogie`
    - `setPantograph`
    - `setV` (floor, roof, doorTop)
    - `setShownSide` / `setMirror`
    - `setOutline`
    - `setNose`
    - `setRect`
    - `setKnown`
  - Every action that sets an outline, nose or rectangle records the matching `touched` entry.

Layout:
- Left: the step list with ✓ / ! per step (from `issuesByStep`).
- Middle: `ImageCanvas`
  - mouse-wheel zoom around the cursor, drag to pan;
  - in "place" mode a click adds a point or guide;
  - existing guides are draggable;
  - guides are drawn in natural-pixel space with a label (for example "door 2: 1.47 m, double").
- Right: the live 3D preview (reuse the PreviewApp scene in a smaller panel, built from the
  current `draftToType`), plus the derived numbers.

Steps:
- **Start:** new or open (preset, type JSON or draft file). Opening a type sends the user through
  the Side and Front calibration clicks, then `draftFromType`, then Check.
- **Side:** image upload, the end clicks, the two rail clicks.
- **Layout:** joints, doors, bogies, pantograph, floor/roof/door-top lines, shown side, mirror.
- **Front:** image upload, the extremes, the rail line, the outline.

- [ ] **Step 1: Write failing tests** for `editorReducer`:
  - `addDoor then toggleLeaves overrides leaves`
  - `setOutline marks touched.outline`
  - `moveJoint keeps the pair order-independent`
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement the reducer, then the UI.
- [ ] **Step 4:** Run the tests and the typecheck. Then a visual check: start dev, take
  Playwright screenshots from the scratchpad of Start, Side with the ends clicked, Layout with
  guides, and Front with the outline, using the user's local 15G images in
  `/Users/boma/Projects/3D Voertuigen/Tram - Urbos 3 - CAF 15G/`. Describe honestly what you see.
- [ ] **Step 5:** Commit with message `feat(studio): type editor shell and steps side/layout/front`.

### Task 10: Steps Nose/Planes, Check overlay, save; deploy

**Files:**
- Create: `apps/studio/src/editor/steps/Nose.tsx`, `steps/Planes.tsx`, `steps/Check.tsx`,
  `editor/Overlay.tsx`
- Modify: `apps/studio/src/editor/EditorApp.tsx`
- Test: `packages/type-editor-core/test/overlay.test.ts`

**Interfaces:**
- Produces (in core, so it is testable):
  - `sideOverlayCamera(calib: SideCalib, length: number, image: ImageRef, shownSide: 'L' | 'R'): THREE.OrthographicCamera`
  - `endOverlayCamera(calib: FrontCalib, width: number, image: ImageRef, view: 'front' | 'rear'): THREE.OrthographicCamera`

  These map vehicle space onto natural image pixels: projecting `(L/2, 0, 0)` lands on
  `calib.front`.

Steps:
- **Nose:** click the nose points. A `widthScale` slider for the tip. A "rear cab is the same"
  toggle, otherwise click the rear points.
- **Planes:** drag rectangles on the front image for the headlight, indicator, sign (with
  cols/rows fields) and fleet number. A "rear same as front" toggle, otherwise an optional rear
  image with its calibration and rectangles. The side sign rectangle goes on the side image.
- **Check:**
  - the rig edges (`EdgesGeometry` of shells, doors and planes) rendered with the overlay cameras
    on transparent canvases over the side and front images, with an opacity slider;
  - the issues list from `issuesByStep`; clicking an issue opens its step;
  - buttons: "Download type" (`typeFileBlob`, enabled only when `ok`), "Save to browser"
    (`saveType`), "Export draft" (`exportDraftFile`).

- [ ] **Step 1: Write failing test:** `side overlay camera projects the ends onto the calibration
  clicks within 0.5 px (front on the left and on the right)`, and the same for the end camera with
  the left/right extremes.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** Implement the cameras, then the UI.
- [ ] **Step 4:** Run the full `npm test` and `npm run typecheck`. Then a visual check with the
  user's local images: measure the 15G end to end in the editor, save to the browser, check that
  the Preview picker shows it, and screenshot the Check overlay (the rig outline should sit on the
  tram in both images). Then way B: open the `gvb15g` preset, do the calibration clicks, check the
  overlay. Describe honestly.
- [ ] **Step 5:** Commit with message `feat(studio): nose/planes steps, check overlay and save`.
- [ ] **Step 6:** Deploy:
  - `npm run build:pages`;
  - force-push `apps/studio/dist` (with `.nojekyll`) as the `gh-pages` branch to
    `https://github.com/boazmaurits/vehicle-splat.git`;
  - check that the live site loads with no page errors.

---

## Follow-up (not in this plan)

- Bus and metro running gear (road wheels), and a bogie under a joint (Jakobs): a schema extension
  when the next vehicle needs it.
- Perspective correction of real photos.
- Direction-dependent head/tail lights for bidirectional vehicles.
