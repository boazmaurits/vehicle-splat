# Detail Shape (plan 3) — Design

Status: approved by the user and implemented on feat/detail-shape. Date: 2026-12-17.
Parent design: `2026-12-11-vehicle-splat-design.md` (§11 roadmap). Previous plan: `2026-12-16-type-editor-design.md`.

## 1. Intent

The user wants a truly lifelike model of a vehicle. The first one is the GVB 15G tram (CAF Urbos 3/100). Today the body is one cross-section, lofted along each section, with a nose that only narrows through a few width and height factors. Lamps, signs and doors are flat planes. That model cannot express a bumper, a folded front panel, a hood or a glass recess.

Plan 3 adds **detail shape**. The user builds the vehicle part by part, coarse to fine, in their own order:

1. For each part they upload images: real photos for measurement, and Gemini images for angles they cannot photograph.
2. They trace the part with help from AI suggestions.
3. They check the part in 3D and as an outline over every photo.
4. They freeze it. Then they move to the next part.

Shape fidelity comes before appearance, so colour and texture stay in plan 4.

**Scope (decided by the user):** plan 3 delivers the part framework plus the first three parts of the 15G order:

1. **Skeleton and silhouette:** the front, side and rear outlines, checked and frozen.
2. **Front bumper.**
3. **White front panel**, with its folds and the hood.

The other eight parts follow in later, smaller plans, built on this framework:

- headlamp units
- windscreen and display window with matrix sign
- corner panels, mirrors and wipers
- side panels and windows
- doors
- roof equipment
- rear
- interior

## 2. Goals

- A third studio mode, **Detail shape**, which works on a saved type: a preset, a type stored in the browser, or a type file. On the left it lists the vehicle's parts in the user's order, each marked open, in progress or frozen.
- **Photos from any angle:** a real photo taken at a stop is perspective, not orthographic.
  - The user calibrates any photo, real or Gemini, against the frozen skeleton by clicking known points: body corners, door edges, bellows edges and the rail.
  - Orthographic images from plan 2 keep working as they are.
- **Tracing on a plane:** every traced profile lives in a known plane of the vehicle, such as the centre plane, a station plane across x, or the plane of the floor.
  - A click on any calibrated photo becomes a 3D point where the camera ray meets that plane.
  - The same profile can then be refined from another photo.
- **Part templates:** each kind of part asks for exactly the profiles it needs, and builds a real 3D mesh from them.
  - The silhouette stage replaces the nose factors with traced outlines.
- **AI suggestions:**
  - The user clicks inside the part on a photo, and a segmentation model running in the browser proposes an outline. The outline is cut to the active plane's profile, and the user moves its points.
  - Suggestions are optional. Tracing by hand always works.
- **Check:**
  - The built part is shown live in 3D.
  - Its edges and silhouette are drawn over every calibrated photo, using the photo's own camera, perspective or orthographic.
  - The check reports the distance in pixels and centimetres between the traced points and the built mesh.
- **Freeze:**
  - A frozen part cannot be changed.
  - Later parts may snap to it and attach to it.
  - Unfreezing a part is a deliberate action. It marks every later part "needs check", and those parts keep their data.
- **Output:**
  - The parts become meshes in the existing rig. Each part is a child of the body it belongs to, so it bends with that body.
  - glb export includes them.
  - The Preview shows the detailed type.

## 3. Non-goals

- Parts 4 to 11 of the user's order. Only the framework has to be ready for them.
- Colour, texture, materials beyond a neutral grey, and output A or B. Those are plans 4 and 5.
- Multi-view 3D reconstruction from many photos (route 2). It may come later as a reference layer to trace on.
- AI that generates 3D shape from images (route 3). It was rejected because the proportions are invented.
- A Python backend or the Windows worker. Everything runs in the browser.
- Free-form sculpting or vertex editing. Shape comes from traced profiles only.

## 4. Anti-goals (failure even if it works technically)

- A model that looks detailed but whose proportions or measurements drift from the photos and the known specs.
- A later part silently changing a frozen part.
- Real photos or user images leaving the user's computer, ending up in the public repo, or ending up in the public build.
- Breaking types or drafts from plans 1 and 2. A type without detail shape still builds exactly as before.

## 5. Constraints

- **Stack:** the existing monorepo — TypeScript, React 19, Vite, three 0.187, zod, vitest.
- **Licences:**
  - Any model used for AI suggestions must be licensed for use in the EU.
  - Its weights are fetched at runtime, never committed.
  - **Hunyuan is out.**
  - SAM-family models under Apache-2.0 qualify.
- **Hardware:** it must run on the user's Mac in a desktop browser. A suggestion may take a few seconds, but the UI must not freeze while it runs.
- **Vehicle frame:** as before — +X forward, +Y up, +Z right, origin on the centreline at the top of the rail, front at +L/2.
- **Privacy:**
  - Images stay in IndexedDB as in plan 2.
  - The only network traffic the new code may add is downloading the suggestion model.
- **Compatibility:**
  - `schemaVersion` stays 1, and detail shape is an optional field.
  - The plan 2 draft format keeps loading. A draft may gain new optional fields, but existing fields keep their meaning.

## 6. Approaches considered

1. **Measure and trace parts from photos, with AI assisting the tracing (chosen).**
   - Shape comes from profiles traced on calibrated photos, and part templates turn the profiles into meshes.
   - Measurements stay true, everything runs locally, and parts stay separate and articulated.
   - Cost: clicking work per part. Free-form curvature is approximated with several profiles.
2. **Multi-view reconstruction from 50–150 real photos**, using photogrammetry or Gaussian splatting on the Windows PC.
   - This gives the most lifelike surfaces.
   - It needs many clean photos of one tram, and glass and white paint are hard to reconstruct. The result is a messy mesh that must be cut into parts, and Gemini images are unusable.
   - Kept as a possible later reference layer.
3. **AI image-to-3D per part.** Fast detail, but the proportions are invented, which fails the goal. The EU-licensed models that are any good also need more than 8 GB of VRAM.

The user chose route 1 as the base.

## 7. User workflow

1. **Open.** The user opens Detail shape and picks a type. The part list shows the 15G order. Only the first three parts are enabled in plan 3; the rest show "comes later".
2. **Add photos.** For each photo, the user either:
   - reuses an orthographic image already calibrated in plan 2, or
   - calibrates it by clicking at least six skeleton points from a list. Examples: the front-left bottom corner of body 0, the roof edge above the front bellows, a door's top edge, and two rail points.

   The tool solves the camera and draws the skeleton over the photo, so a bad calibration is visible at once. Points can be moved, and real photos and Gemini images are marked as such. A photo belongs to the vehicle, not to a part, so later parts reuse it.
3. **Stage 1, skeleton and silhouette.** The user traces:
   - the **side profile** (the top and bottom lines along x over the front end, in the centre plane),
   - the **plan outline** (the half-width along x at a few heights; a top or three-quarter view helps),
   - the **front outline** (the cross-section at the extreme end),
   - optionally one or two **intermediate cross-sections**,
   - the rear outlines, which can be "same as front, mirrored", as in plan 2.

   The body end is rebuilt from these. It replaces the nose factors and joins the lofted section without a seam. The user checks the result and freezes it.
4. **Stage 2, front bumper.** The user traces:
   - the bumper's **cross profile** (a closed shape in a station plane, from a side photo),
   - its **plan path** (the curve the bumper follows around the nose, from a front, top or three-quarter photo).

   The tool sweeps the profile along the path and mirrors it. It snaps the bumper's inner face to the frozen silhouette surface, so there is no gap and no overlap. The user checks and freezes it.
5. **Stage 3, white front panel with folds and hood.** The panel is a skin over the nose. The user traces:
   - its **boundary** on the frozen silhouette surface: the bottom edge above the bumper, the side edges, and the top edge under the windscreen;
   - the **fold lines**: the sharp creases, traced in two photos each so they are 3D;
   - the **hood**: the overhang above the windscreen, given as a profile in the centre plane plus its plan outline.

   The panel surface passes through the folds with sharp edges and is smooth elsewhere. It stands proud of the shell by its traced offset. The user checks and freezes it.
6. **Save.** The type now carries the detail shape. Saving works as in plan 2: download, store in the browser, or export the draft. The Preview shows the detailed tram.

## 8. Architecture

### 8.1 Type data (`packages/vehicle-type`)

- A new optional `detail` field on `VehicleType` holds the frozen stage data in the vehicle frame (metres, not pixels): `silhouette` and `parts: PartDef[]`.
- **Silhouette**, per end:
  - the side profile as top and bottom polylines in x–y;
  - the plan outline as half-width polylines in x–z, at named heights;
  - the end cross-sections as half outlines in z–y.
- **PartDef:**
  - `id`, `kind` ('bumper' | 'frontPanel', extensible), `section` index and `end`, and `mirror`;
  - the kind's profiles: polylines with a per-vertex flag, sharp or smooth;
  - `offset` where it applies.
- **Validation:**
  - profiles stay inside the specs' width and height;
  - silhouette ends meet the cross-section where the loft begins;
  - part ids are unique.
- A type without `detail` validates and builds exactly as today.

### 8.2 Geometry (`packages/rig-builder`)

- **Silhouette end shell:**
  - Rings at stations along the end are made by morphing the body cross-section into the front outline.
  - Each ring is fitted to the traced height (from the side profile) and half-width (from the plan outline) at its station.
  - Intermediate cross-sections pin rings where they are given.
  - The result replaces the nose taper. Door apertures and the floor follow the new outline.
- **Two part primitives**, shared by all later parts:
  - **sweep:** a closed profile along a path, with sharp vertices kept as hard edges;
  - **patch:** a surface through boundary and feature curves, with creases kept sharp, offset from a base surface.
- Bumper = sweep. Front panel = patch, with the hood as an extra sweep, or as the patch's top fold region.
- Parts are named `part_{id}` under `body_{i}`.
- **Snapping:** a part's attach face is projected onto the frozen surface it attaches to.

### 8.3 Editor core (`packages/type-editor-core`)

- **Perspective calibration:**
  - Solve the camera from at least six image–vehicle point pairs, with the focal length unknown and no lens distortion.
  - Report the reprojection error per point, and treat orthographic images as a special case.
  - Plan 2's side and end calibrations are wrapped as cameras of the same interface.
- **Ray–plane tracing:** a click on an image gives a camera ray, and the ray meets the active profile plane at a vehicle point. A profile point can carry clicks from several photos; its position is the least-squares fit.
- **Detail draft:** stage data in image clicks plus the derived vehicle-frame profiles, freeze state per stage, and "needs check" flags. It lives in the existing draft record as an optional `detail` field.
- **Derive:** detail draft → `detail` on the type, with the plan 2 passthrough rule. An opened type is the base, and only stages the user touched are rewritten.
- **Overlay:** generalised from the orthographic cameras to any calibrated camera.

### 8.4 Studio (`apps/studio`)

- A Detail shape mode with:
  - a part list;
  - a photo strip with each photo's calibration state;
  - an image canvas reused from plan 2, now with plane-constrained tracing;
  - a live 3D view;
  - a stage panel with Check and Freeze.
- The plan 2 gestures stay: click places, drag moves, and drawing and adding are opt-in toggles.
- **AI suggestion:**
  - It runs in a web worker with the segmentation model.
  - The model is downloaded on first use, with a visible progress bar, and cached by the browser.
  - When it fails, the feature switches off gracefully and the user can still trace by hand.

## 9. Testing

- **Calibration:** synthetic cameras project known vehicle points, and the solver must recover the pose and projection. Reprojection error is below 0.5 px on noiseless data, and bounded with 1 px noise. An orthographic special case is included.
- **Tracing:** ray–plane intersection and the multi-photo least-squares fit, checked against synthetic cameras.
- **Silhouette shell:**
  - It is watertight.
  - It matches the traced side profile, plan outline and front outline within 1 mm at the stations.
  - It joins the loft without a seam.
  - Without `detail`, the build is byte-identical to today's.
- **Sweep and patch:**
  - Profiles are reproduced at their stations, and sharp vertices give hard edges.
  - Bumper snapping leaves no gap and no overlap above a tolerance.
- **Freeze:** a frozen stage's data cannot be changed through editor state, and unfreezing flags later stages.
- **Compatibility:** plan 1 and 2 types and drafts load, and an unedited re-save is a no-op, as in plan 2.
- **A synthetic 15G front** is built from known profiles, then recovered end to end through clicks on synthetic perspective photos.

## 10. Decided by the user

- **Route 1:** shape is measured and traced from photos, and AI assists the tracing only.
- Both real photos and Gemini images are inputs.
- Plan 3 covers the framework plus stages 1–3: skeleton and silhouette, front bumper, and white front panel with folds and hood.
- Each stage is checked and frozen before the next one.

## 11. Calls made by the designer (correct if wrong)

- Parts that are equal on the left and right are traced once and mirrored.
- Suggestions run in the browser, with no server.
- Each part is a separate mesh attached to its body, so it bends with the tram.
- Real photos outweigh Gemini images when they disagree. Profile points carry a weight per photo, with real photos weighted higher.
- `schemaVersion` stays 1, with an optional `detail` field.
- Only stages 1–3 are enabled. The later parts are listed in the part list but disabled.
- Each stage is frozen as a whole; parts are not partly frozen.

### Settled after the builder check (designer's calls)

- **The silhouette is the visible outer envelope**, exactly as the photos show it, bumper and panel included.
  - The bumper and the front panel **replace** the region of the shell they cover. Under them, the shell is recessed by the part's thickness.
  - So nothing is counted twice, and the outer surface still matches the photos.
  - Snapping and the pixel/cm check compare against this envelope.
- **The skeleton is fixed in Detail shape.** Section lengths, doors, height and the base cross-section come from the plan 2 type.
  - The user re-measures the skeleton in the type editor first. Changing it there afterwards marks every detail stage "needs check".
  - Calibration offers only points the silhouette cannot move: door edges, bellows edges, the roof edge and floor line away from the ends, the body width at a door, and the rail.
  - Nose points become available once stage 1 is frozen.
- **The type file carries frozen stages only.**
  - Freeze state, "needs check" and stages in progress live in the draft.
  - The live 3D view in the editor shows the stage in progress. Preview and glb show the type, so they show frozen stages only.
  - When a type with `detail` is opened, its stages count as frozen.
- **`specs.length` is measured over the outermost point**, which is the bumper. The envelope's extreme lies at ±L/2.
  - Parts may not go past length, width or height, with a 1 mm tolerance.
  - Mirrors, which come later, are the planned exception and will get their own rule.
- **The rear follows the front by default**, like plan 2's `rearSameAsFront`.
  - With "same as front", the frozen bumper and panel are mirrored end to end onto the last body.
  - The later "rear" stage turns this off when the rear differs. A part therefore has `end: 'front' | 'rear'` plus `rearCopy: boolean`.
- **Flat lights, signs and fleet planes** are re-snapped to the outermost surface: the parts first, then the shell. That keeps them visible and working until the headlamp and windscreen parts replace them.
  - A type without `detail` builds byte-identical to today.
- **Snapping is baked in at freeze.** A frozen part stores its profiles already snapped to the surface it attaches to.
  - rig-builder builds from the stored data, without needing the parent surface.
  - An unfrozen or changed parent sets "needs check", but never reshapes a frozen part.
- **The part list is a generic template** for "tram with cab end", containing the user's 15G order.
  - The type stores parts, not the order. Later buses or metros get their own template.
  - A plan 2 type without `detail` shows the template with nothing done.
- **The silhouette end region** starts at a traced start station, which defaults to the existing `nose.length`.
  - When `detail.silhouette` exists, `nose` is kept for compatibility but ignored by the build.
  - The door and nose overlap check uses the silhouette start instead.
- **Suggestions must work on the public GitHub Pages site.** Pages cannot send COOP/COEP headers, so the runtime must work single-threaded.

## 12. Left to the builder

- The camera solver (for example DLT plus nonlinear refinement) and the minimum point set.
- The exact segmentation model and runtime, within the licence and hardware constraints.
- The patch surface method (for example Coons patches, or lofting between feature curves) and the mesh resolution.
- The ring-morph method for the silhouette shell.
- The order and wording of the skeleton points offered for calibration.

## 13. Scope note added during the build: a vehicle manager

During plan 3 the user widened the product: it is a vehicle manager, not a tram tool. It must also build buses, metros, ferries and other vehicles. Plan 3 keeps its scope (the framework plus the first three stages, tested on the 15G), with two changes:

- **The stage list is chosen per vehicle kind.** `STAGE_TEMPLATES` holds one list per kind. Only `tram` exists today, and `templateFor(type)` returns it.
- **Only rail vehicles get rail skeleton points.** Bellows and roof-edge points are offered only where the type has them.

Single-section vehicles get both silhouette ends. Shared code makes no other tram-only assumptions.

The next plan, before plan 4, is **3b "Vehicle kinds"**. It adds:
- a kind field on the type;
- road wheels and axles for buses;
- a road or waterline reference;
- a ferry hull;
- optional bellows and pantograph;
- a stage order per kind.

## 14. Fidelity and speed (settled during the build)

- **Traced vertices are kept, within a tolerance.** The builders keep your traced vertices after simplifying each traced line (Douglas–Peucker, 0.5 mm). Sharp vertices are always kept. Ring stations closer than 5 mm and ring params closer than 2 mm of arc are merged.
  - A built surface stays within `DETAIL_TOL` (1 mm) of its traced curves.
  - A full derive stays under 1.5 s, even for jittery hand clicks.
- **A skeleton change only marks stages "needs check".** The frozen silhouette is re-pinned to the new cross-section and keeps its data. If it can no longer be used, the type builds without it and shows a warning. The draft keeps it either way.
