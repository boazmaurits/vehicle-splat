# Type Editor (plan 2) — Design

Date: 2026-12-16
Status: draft (builder-checked), awaiting approval
Parent spec: `docs/superpowers/specs/2026-12-11-vehicle-splat-design.md` (§7 step 1)

## 1. Intent

The user wants to add new vehicle types to the simulator themselves: an older tram, buses and
metros later on. A type is the measured data the rig is built from: lengths, doors, bogies,
cross-section, nose, lamps and signs. The user does this **once per vehicle, about one or two
vehicles a year**. So the editor must guide the user through fixed steps that are easy to pick up
again after a year without a manual. It is not a power tool.

Two ways in, both chosen by the user:
- **A — Measure wizard:** the user measures a vehicle from a side-on and a front image, step by step.
- **B — Check overlay:** open an existing type (for example one Claude measured, like the 15G) and
  see it drawn over the images, so that it can be checked and corrected.

Both share one screen. B is "open a type and go to the check step"; corrections there re-enter
the matching wizard step.

## 2. Goals

- Build a valid `VehicleType` from clicks on a side-on image and a front image (plus an optional
  rear image), using the known length and width as the scale.
- A live 3D preview of the resulting rig next to every step, using the existing rig builder.
- A check step that draws the rig over the side and front images, with clear mismatch warnings.
- Open an existing type (repo preset or a type JSON file) and show it over images (way B).
- Save:
  - The work in progress (a draft) autosaves in the browser.
  - The finished type downloads as a JSON file.
  - A draft (with its images) can be exported and imported as one file.
- The Preview mode gets a vehicle picker: repo presets plus types saved in this browser.
- Everything runs in the browser. Images never leave the user's machine, including on the public
  GitHub Pages site.
- The two items parked in plan 1 are handled (see §8).

## 3. Non-goals

- Perspective correction of real photos. The inputs are clean, straight Gemini views; a real photo
  can be used only if it is already nearly straight.
- A top view, or a richer nose shape. The nose stays in the existing station format.
- Buses and metros: road wheels instead of bogies, other running gear. These come when the next
  vehicle actually needs them.
- Free dragging of every part, multi-level undo, and several images per view.
- Mobile layout. Desktop browser only.
- Accounts or server storage.

## 4. Anti-goals

- A type that looks right in the editor but fails validation or builds a broken rig. Every save
  runs `validateType` and the rig build, and shows the issues in plain words.
- An editor that silently rounds a measurement into something the user didn't click. Every
  derived number is shown next to its guide.
- Losing an evening of clicking to a page reload. The draft autosaves after every change.

## 5. Constraints

- Lives in `apps/studio` (Vite + React + Three.js). The pure measurement logic lives in a new
  package so it can be unit-tested without a browser.
- Must not change the `VehicleType` schema shape. The existing schema already covers what the
  wizard produces. Validation may get stricter (§8).
- The side image is treated as orthographic with square pixels. The scale comes from the
  front-to-rear distance, so the length must be known; the default is 30.00 m, editable.
- The front image's scale comes from the known width (default 2.40 m, editable).
- Accuracy target: about ±3 cm on lengths and positions from a 2500-px side image.

## 6. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Guided measure wizard with live 3D preview | Same flow every time, no Claude needed; no free-form editing | **Built** |
| B | Check overlay over images for an existing type | Smallest; on its own, the user depends on Claude to measure | **Built**, combined with A |
| C | Full free-form editor (drag everything, undo, top view) | Most flexible; about twice the work, for one or two uses a year | Rejected |

## 7. User workflow

The editor is a new **"Type editor"** mode in the studio, next to "Preview". The screen has a
step list on the left, the image work area in the middle, and the 3D preview plus the derived
numbers on the right.

**Start:** "New type" (enter the name, id, known length, width and floor height), or "Open type"
(a repo preset, a type JSON or a draft file).

An opened type without a draft (way B) has no pixel clicks yet, so it goes through only the
calibration clicks:
- step 1: load the side image, click the two ends and two rail points;
- step 3: load the front image, click the two extremes and the rail line.

Then `typeToGuides` places every other guide from the type's numbers, and the editor jumps to
step 6 (Check).

1. **Side image and scale**
   - Load the side image.
   - Click the front extreme and the rear extreme of the body.
   - Click two points on the rail line, under the front and rear wheels. These give the baseline
     (top of rail, y = 0) and the image tilt, which is corrected.
   - The app shows the metres per pixel.
2. **Layout** (on the side image). Each guide is a vertical or horizontal line that can be dragged
   after it is placed.
   - For each joint, the two edges of the bellows. This gives the section lengths and the joint gap.
   - For each door, its left and right edges. Single or double follows from the width (over 1.2 m
     means double); there is a toggle to override.
   - Which side of the vehicle the image shows (L or R), and "same doors on the other side"
     (on by default).
   - The bogie centres. Each is assigned to the section it lies in.
   - The pantograph base, if there is one.
   - The floor line. It is checked against the floor height: more than 3 cm off gives a warning
     that the image may be distorted.
   - The roof line. This gives the height.
   - The door top edge. This gives the door height (one value for all doors).
3. **Front image and cross-section**
   - Load the front image.
   - Click the left and right extremes at the widest point (= width).
   - Click the rail line.
   - Click the right half of the outline from the bottom centre up to the roof centre, at least
     8 points. It is mirrored automatically.
   - The roof height measured here is compared with the side image: more than 3 cm apart gives a
     warning.
4. **Nose** (on the side image)
   - Click points along the top outline of the front nose, from where the roof starts to drop to
     the tip. These give the nose length and the `heightScale` stations.
   - `widthScale` (plan taper) can't be seen from the side, so it is a slider with a default
     of 0.8 at the tip. The 3D preview shows the effect.
   - "Rear cab is the same" is on by default for bidirectional vehicles. Otherwise the rear nose
     is clicked the same way at the rear end.
5. **Lamps, signs and fleet number**
   - On the front image, drag a rectangle for:
     - the headlights (one is drawn, mirrored automatically)
     - the indicators (mirrored)
     - the destination sign, with its dot resolution (cols × rows, default 112 × 16)
     - the fleet number
   - Rear: "same as front" (bidirectional), or rectangles on the optional rear image for the tail
     and brake lights, the rear sign and the fleet number.
   - Side sign: a rectangle on the side image (optional), assigned to its section.
   - Door lights are generated above every door. This is the existing preset logic, moved into
     the core package.
6. **Check** (way B also starts here)
   - The rig is drawn as an outline over the side and front images, with orthographic cameras
     that match each image's calibration.
   - A list of issues:
     - validation errors, as readable sentences with the step to fix them
     - warnings: floor or roof mismatch, joint gaps that differ by more than 3 cm, planes that
       missed the shell
   - Clicking an issue opens its step with that guide selected.
7. **Save**
   - "Download type" gives `<id>.vehicle-type.json`.
   - "Export draft" gives `<id>.draft.json`, which includes the images, for editing later.
   - The type also appears in the Preview mode's vehicle picker, stored in this browser.
   - To make it a permanent repo preset, the user hands the type JSON to Claude, who adds it
     under `packages/vehicle-type/src/presets/`.

## 8. Plan 1 leftovers handled here

- **Door inside a nose taper:** `validateType` rejects a door that overlaps the nose region of
  its section, with the path `sections.i.doors.k` and a sentence the editor shows.
- **Plane misses the shell:** the rig builder returns a list of warnings (the plane name plus
  "kept authored position, no shell surface found"). The editor shows them in step 6. The studio
  logs them in the console.

## 9. Architecture

```
packages/type-editor-core/   (new, pure TS, unit-tested)
  draft.ts        TypeDraft: images (by key), calibrations, guides, options
  calibrate.ts    side/front calibration: px ↔ metres, tilt correction
  derive.ts       draftToType(draft): { type, warnings } — every measured number traced to its guide
  inverse.ts      typeToGuides(type, calibrations): guides — for opening an existing type (way B)
  checks.ts       mismatch warnings (floor, roof, joint gaps)
apps/studio/src/editor/
  EditorApp.tsx, steps/*.tsx, ImageCanvas.tsx (zoom/pan, click and drag guides),
  Overlay.tsx (orthographic rig outline over an image), storage.ts (IndexedDB autosave, import/export)
```

- **Draft storage:** IndexedDB. Images are several MB, which is too big for localStorage. One
  record per draft, saved after every change (debounced).
- **The draft keeps raw pixel clicks, not metres.** Recalibration (for example a corrected end
  click) then updates every derived number.
- **`draftToType` rules:**
  - The section lengths come from the joint guides. The mean of the measured gaps becomes
    `jointGap`. The residual is distributed proportionally over the sections, so the total
    equals `specs.length` within 1 mm.
  - The cross-section is normalised so that max z = width/2 and max y = height exactly, which
    validation requires.
- **Way B and passthrough:** a draft opened from a type keeps that type as its **base**. `draftToType`
  overwrites only the *guided fields*:
  - section lengths and joint gap
  - door x, width, leaves and height
  - bogie x and pantograph x
  - specs.height
  - the cross-section, only if the outline was re-clicked in step 3
  - nose heightScale stations, only if the nose was re-clicked in step 4
  - lamp, sign and fleet positions and sizes, only for rectangles redrawn in step 5

  Everything else passes through unchanged from the base: light colours, sign ids and cols/rows,
  door-light planes that weren't regenerated, and extra cross-section or nose points. Opening and
  re-saving a type without edits therefore changes nothing. A new type has no base; the defaults
  in §7 apply.
- **Bogie under a joint** (Jakobs bogie): the current schema can't express it, so the editor blocks
  placing a bogie inside a bellows gap with a clear message ("bogie under a joint is not supported
  yet"). Supporting it is a schema extension for the vehicle that needs it.
- **Preview vehicle picker:** the repo presets plus the IndexedDB types. The selected type is
  built with `buildRig`.

## 10. Testing

- Unit tests in `type-editor-core` for calibration (including a tilted image), derivation,
  inverse (`typeToGuides` then `draftToType` round-trips a preset within 1 mm), and checks.
- An acceptance fixture: the pixel coordinates measured on 2026-12-16 from the 15G side image
  (a 2576 px wide copy of the 2720 px original; no image in the repo, only numbers; the test asserts the exact derivation of these numbers plus the 15G structure, see plan 2 ledger). `draftToType` must reproduce the committed 15G
  **layout** within ±3 cm: section lengths, joint gap, door x/width/leaves, bogie x. Height,
  cross-section, nose and lamps are excluded; those are still estimates. The numbers below are image
  pixels; x runs left to right, and the front end is on the left:
  - body ends: x 52 and 2530
  - rail line (wheel contact): y 966 at x 400 and at x 2100 (the image is level)
  - floor line: y 940 · door top: y 737 · roof line: y 668
  - bellows edges: 635–688, 1086–1138, 1438–1492, 1888–1940
  - doors (left–right edge): 265–340, 925–1047, 1528–1650, 2237–2310
  - bogie centres: x 475, 1282, 2085 · pantograph base: x 1288
- Round-trip: `typeToGuides` then `draftToType`, with no edits, reproduces a preset's guided fields
  within 1 mm and its passthrough fields exactly.
- Validation tests for door-in-nose. A rig-builder test for the plane-miss warning.
- A visual check (Playwright screenshots) of each step and of the overlay, using the user's 15G
  images locally. These are not committed: the images stay out of the public repo.

## 11. Decided by the user

- The user makes new types themselves, once per vehicle, about one or two a year.
- Build A (the measure wizard) and B (the check overlay).
- The inputs are clean Gemini views. Perspective correction can wait.

## 12. Calls made by the designer (correct if wrong)

- The editor is a mode in the existing studio, with a pure logic package beside it.
- There is no schema change; `widthScale` is a slider because it can't be seen from the side.
- Rail-line clicks set the baseline and correct the tilt.
- Over 1.2 m means a double door, with an override.
- Drafts autosave in IndexedDB. Finished types download as JSON, and Claude promotes them to repo
  presets.
- There is a single door height and a single joint gap per type (as the schema has now).
- Bus and metro running gear are left for later; a bogie under a joint is blocked with a message.
- Way B goes through the calibration clicks of steps 1 and 3 first, then jumps to Check.
- An opened type is the base of the draft; only guided fields are overwritten (passthrough rule, §9).
- The ±3 cm acceptance covers the layout only.

## 13. Left to the builder

- Zoom/pan details and the guide-dragging UX.
- The exact outline rendering in the overlay (edges vs silhouette).
- The IndexedDB wrapper (a hand-written thin wrapper, or a tiny library).
- Layout and styling, consistent with the existing studio panel.
