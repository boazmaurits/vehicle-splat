# Vehicle Splat — Design

Date: 2026-12-11
Status: draft (builder-checked), awaiting approval

## 1. Intent

GVB is building a web-based tram simulator (Three.js, running in a web view). It needs
detailed 3D models of GVB vehicles. There are no technical drawings. The source material
is AI-generated images (Gemini) of a vehicle from several angles, plus a few known specs.

Vehicle Splat is an **asset authoring tool**: images in, a simulator-ready vehicle out.
The vehicle must look photoreal and also behave in the simulator: bend through curves,
open doors, switch lights, and show a changeable destination and fleet number.

The user chooses one of two output styles per vehicle:

- **A — Splat on a rig:** Gaussian splats fitted onto a movable rig. Photoreal look.
- **B — Textured mesh:** the same rig, with the images projected onto it as textures.
  Lighter, and reacts to the simulator's lighting.

Reference vehicle: GVB 15G tram (fleet no. 3051), 5 sections.
Known specs: **length 30.00 m, width 2.40 m, floor height 310 mm above street level.**
Height and everything else are estimated from the images.

## 2. Goals

- Turn a set of Gemini images of one vehicle into an articulated model at true scale.
- Build the shape from a **parametric rig sized by known specs and user-traced layout**,
  not from AI-guessed 3D. Accuracy comes from the rig; the images supply the appearance.
- Export to Three.js: glTF (rig + B textures) plus per-part splat files (A), plus a loader
  with a small runtime API.
- At runtime in the simulator:
  - bend each articulation joint (yaw; pitch for hills)
  - open and close each door leaf (plug-sliding)
  - raise and lower the pantograph
  - switch lights: headlights, tail and brake lights, indicators, door lights, sign backlights
  - set destination text (front and side signs) and route number
  - set the fleet number (e.g. 3051, 3052 …), so one model serves the whole series
- Show a simple interior that is visible through open doors.
- **One model per vehicle type.** All 15G trams look the same apart from fleet number and
  destination, so generation runs once per type (e.g. "15G"). The fleet number is set at
  runtime. There are no per-vehicle images or generation runs.
- Runtime target: a **desktop** browser, **one tram on screen**, viewed at every distance
  from close-up at the platform to an aerial view. Close-up detail matters.
- Heavy GPU work runs on a separate Windows PC (RTX 4060 Ti, 8 GB) on the home network.
  The Mac (Apple M1, 16 GB) runs the app.

## 3. Non-goals (v1)

- Detailed interior, or a cab view from inside.
- Physics or collision beyond simple bounding boxes per part.
- Dynamic lighting on the splat output (A). Its lighting is baked in; that is accepted.
- Guaranteed mobile performance for output A.
- Calling the Gemini API from the app. The app gives a shot list and prompts; the user
  generates the images in Gemini and uploads them.
- Other vehicles. v1 is the 15G tram only. An older tram type, buses and metros come
  later. So the type definition must not hard-code tram-only assumptions: number of
  sections, running gear (bogies now, road wheels later) and door layout are all data.
- Per-vehicle variants (advertising wraps, livery variants). Not needed now.

## 4. Anti-goals (a failure even if it "works")

- A model whose size or door and joint positions drift from the specs because it trusted
  the AI images over the rig.
- Splat seams or smearing at the joints when the tram bends.
- The baked "25 Amstelveen Westwijk" or "3051" still showing behind the dynamic text.
- A pipeline that needs a 16 GB+ GPU or a paid cloud GPU for normal use.

## 5. Constraints

- Simulator: Three.js in a web view. Splats are rendered with **Spark** (sparkjs.dev).
- Mac: Apple M1, 16 GB, no CUDA. App UI and output B run here.
- Worker: Windows PC, NVIDIA RTX 4060 Ti **8 GB** VRAM. Splat fitting must fit in 8 GB.
- Inputs are AI-generated, so views are **not perfectly consistent** (details shift by a
  few cm, colours vary). The pipeline must tolerate this.
- A "side-on" Gemini image is never a true orthographic view. Expect about ±2–5 cm error
  in traced positions. The user corrects by hand.
- **Real photos are allowed** alongside the Gemini images (decided by the user). They are
  the preferred reference for tracing positions. They may also feed appearance, with a
  higher weight than Gemini images where they are clean (see §9).

## 6. Approaches considered

| | Approach | Trade-off | Decision |
|---|---|---|---|
| A | Parametric rig + per-part Gaussian splats bound to the rig surface | Photoreal; true scale from the rig; most complex; baked lighting | **Built**, user-selectable |
| B | Parametric rig + projected image textures (glTF mesh) | Simplest; fast in the browser; reacts to lighting; less photoreal close up | **Built**, user-selectable |
| C | One whole-vehicle splat (or image-to-3D model), sliced afterwards | Fastest to a first result; messy cuts; no true scale; needs a 16 GB GPU | Rejected |

A and B share the type editor, the rig, image alignment, masking and the export format.
B is effectively A without the splat-fitting step.

## 7. User workflow

1. **Create or pick a vehicle type.**
   - Enter known specs (length, width, floor height).
   - Upload a side-on image. Click the front and rear extremes; that sets the scale
     (30 m).
   - The app suggests positions for the section joints, doors, window bands, roofline,
     floor line and bogies (from edge detection). The user drags them to the right place.
   - The floor line is checked against 310 mm; if it is off by more than ~3 cm, the app
     warns that the image may be distorted.
   - Upload a front image (and optionally a rear one). It is scaled to the 2.40 m width.
     Trace the nose profile (side) and the cross-section outline (front). This gives the
     height and the roof and nose shape.
   - Define each section's doors (side, leaf count, width), the bogies, the pantograph
     position, the light positions, and the sign and fleet-number rectangles.
   - Save as a type (e.g. "15G").
   When real photos are available, use them for tracing instead of Gemini images. The
   editor supports a perspective (non-orthographic) side photo: the user marks the rail
   line and the vertical edges, and the editor rectifies the photo before tracing.
2. **Choose the output** for the type: A or B (both can be generated).
3. **Images.** The app shows a **shot list** with copy-paste Gemini prompt templates:
   - left side and right side (straight-on)
   - front and rear (straight-on)
   - four 3/4 views (front-left, front-right, rear-left, rear-right)
   - optionally a high 3/4 roof view

   The user uploads the results and any real photos, tagged as "Gemini" or "real".
   Minimum: left side, right side and front. Fewer images
   means more reliance on mirroring and fill-in.
4. **Align.** For each image, the app overlays the rig wireframe and estimates the camera
   from silhouette fitting. The user can refine it by dragging 4+ rig landmarks (nose
   corners, door edges, joint lines) onto the image; the camera is then solved with PnP
   (camera position from those point pairs).
5. **Generate.**
   - B runs on the Mac.
   - A is packed into a job and sent to the worker.
6. **Review** in the 3D preview, which uses the same loader as the simulator. Sliders for
   bend, doors, pantograph, lights, destination text and fleet number.
7. **Export** a folder for the simulator.

## 8. Architecture

```
Mac (app)                                   Windows PC (worker)
┌─────────────────────────────┐             ┌──────────────────────────┐
│ Web UI (Vite+React+TS+Three)│             │ Worker service (Python)  │
│  type editor, align, preview│   HTTP/LAN  │  job queue               │
│ Local backend (Python)      │◀──────────▶ │  splat fitting (gsplat,  │
│  projects, rig builder,     │  job.zip    │   PyTorch CUDA)          │
│  B texture baking, export   │  result.zip │  watched-folder fallback │
└─────────────────────────────┘             └──────────────────────────┘
```

- **Frontend:** Vite + React + TypeScript + Three.js + Spark. The `vehicle-loader` package
  (runtime API, §10) is shared by the preview and the simulator.
- **Mac backend:** Python (FastAPI). It stores projects on disk, builds the rig glTF,
  bakes B textures, runs background removal and inpainting, and talks to the worker.
- **Worker:** Python (FastAPI) on Windows with PyTorch + CUDA + gsplat.
  - Accepts `job.zip` over HTTP on the LAN and returns `result.zip`.
  - Reports progress over HTTP.
  - Fallback: watches a folder (e.g. a OneDrive folder) for `*.job.zip` and writes
    `*.result.zip` next to it.
  - If the PC is off, jobs wait in the Mac's queue.
- **Job package:** `job.json` (rig parameters, part list, cameras, settings) + images +
  masks + `rig.glb`. Results: one `.spz` per part + a log.

## 9. Generation details

### Rig (shared)

Procedural geometry from the type definition:

- **Car bodies:** a lofted cross-section along each section's length. The nose and tail use
  the traced profiles.
- **Joints:** pivot points at the joint centres. Each **bellows** is a skinned mesh between
  two sections, in **both A and B**, because a skinned mesh stretches cleanly and a splat
  would smear.
- **Doors:** separate leaf meshes, each with an open/close animation path.
- **Pantograph:** a parametric, animated mesh in both A and B. Thin struts render badly as
  splats.
- **Bogies / underframe:** simple meshes in both A and B.
- **Interior:** a generic simple interior (floor, side walls, seat blocks, grab poles,
  yellow handrails) in both A and B.
- **Lights:** emissive meshes at the traced positions, so the simulator can switch them.
- **Sign and fleet-number areas:** planes with a `CanvasTexture`, so the simulator draws
  the text. Dot-matrix-style amber text for signs; livery font for the fleet number (the
  closest open font; the exact GVB font is up to the builder).

### Masking and clean-up (shared, Mac)

- Remove the background from each image (rembg or SAM).
- Using the aligned rig, project each part into every image, giving per-part masks.
- Real photos: also mask out things in the way (people, cars, poles, overhead wires) with
  segmentation. The user can paint extra masks by hand.
- Inpaint the sign areas and fleet-number areas in the images with the surrounding colour,
  so no baked text remains under the dynamic text.

### Output B: texture baking (Mac)

- UV-unwrap each part.
- For every texel, pick the best image: most head-on view, highest resolution, inside the
  mask. Blend across seams and fill holes. Mirror left/right if a side is missing.
- Material: PBR, with glass marked as a glossy and slightly transparent material.

### Output A: splat fitting (worker)

- Per part, initialise Gaussians on the rig surface (surface-bound / 2D-Gaussian style).
  They may move off the surface within a small limit (±5 cm) to add relief: mirrors,
  wipers, rain gutters, roof equipment.
- Optimise with gsplat against the masked images of that part only. Fitting part by part
  keeps VRAM within 8 GB.
- Absorb Gemini colour and detail inconsistencies with a per-image appearance correction
  (colour/exposure). Down-weight images that fit badly. Real photos get a higher weight
  than Gemini images.
- Remove Gaussians inside the sign, fleet-number and light areas. The dynamic planes and
  emissive meshes sit there.
- Budget: up to ~3 M Gaussians for the whole tram. One tram on a desktop allows this, and
  close-ups need it. Spark level-of-detail is used for aerial and distant views.
  B textures: 4K per car body.
- Each splat file is stored in its part's local coordinates, so it follows its rig part
  when the tram bends or doors open.

## 10. Export and runtime API

Export folder:

```
3051/
  vehicle.glb          # rig, parts, animations, lights, sign planes, interior (+ B textures)
  splats/*.spz         # A only: one per part, name = glTF node name
  vehicle.json         # type, specs, part list, output mode, version
```

Loader (`vehicle-loader`, TypeScript):

```ts
const tram = await loadVehicle(url, { renderer, scene });
tram.setJoint(index, yawRad, pitchRad?)
tram.setDoor(doorId, openAmount /* 0..1 */)
tram.setPantograph(up /* 0..1 */)
tram.setLight(name, on, intensity?)   // 'headlights','tail','brake','indicatorL', ...
tram.setDestination({ route: '25', lines: ['Amstelveen', 'Westwijk'] })
tram.setFleetNumber('3051')
tram.object3d   // add to the scene; place each body on the track via setBodyTransform(i, matrix)
```

**Body placement (designer's call):**
- The car bodies are flat siblings under `tram.object3d`, not a nested chain.
- Each body's origin is on its centreline, at its longitudinal centre, at top-of-rail
  height.
- `setBodyTransform(i, matrix)` is authoritative and is what the simulator uses.
- `setJoint` is a convenience for the preview and simple cases. It poses the bodies as a
  chain from the front body.
- A helper `poseOnTrack(sampleTrack)` takes a function that returns a position and heading
  at a distance along the track. It places the bodies that have bogies on their bogie
  pivots, and positions each suspended section (no bogies) from the joints of its
  neighbours.
- The bellows are skinned between the bodies on either side and follow them automatically.
- Every per-part `.spz` file is stored in its part's local frame.

## 11. Decided by the user

- Use case: assets for the GVB web simulator.
- Inputs: Gemini-generated multi-angle images.
- Output: the user chooses A (splat on rig) or B (textured mesh) per vehicle.
- GPU work on a separate Windows PC (RTX 4060 Ti 8 GB), with file and network handoff.
- No drawings available. Estimate from images, using the specs 30 m, 2.40 m and 310 mm.
- Three.js in the simulator.
- Needs bending, doors and lights. Interior only as seen through open doors.
- Destination signs and fleet number are changeable at runtime.
- Runtime: desktop, one tram on screen, all viewing distances.
- One type now (15G). One model per type, no per-vehicle variants. An older tram, buses and
  metros come later.
- Real photos may be added, for measuring and for detail.
- Goal (2026-12-16): a truly lifelike model. Shape fidelity comes before appearance, so the
  roadmap is: 1 foundation, 2 type editor, 3 detail shape, 4 images and output B, 5 splat output A.
- Detail shape (plan 3): the user uploads images per vehicle part, and the tool fits each part into
  one coherent whole, coarse to fine, checking and freezing each stage. For the 15G: skeleton and
  silhouette → front bumper → white front panel with folds and hood → headlamp units → windscreen
  and display window with matrix sign → corner panels, mirrors, wipers → side panels and windows →
  doors → roof equipment → rear → interior.

## 12. Calls made by the designer (correct if wrong)

- Spark for splat rendering. glTF as the base format.
- Python backends (Mac and worker), because the GPU and imaging tools are Python.
- The Gemini workflow is manual copy-paste with prompt templates; no Gemini API integration.
- Bellows, pantograph, bogies and interior are meshes in both A and B.
- Fitting part by part with surface-bound Gaussians, to fit 8 GB and keep true scale.
- Body placement and the loader API in §10.
- Real photos outweigh Gemini images for both tracing and appearance.
- Gaussian budget ~3 M; B textures 4K per body.
- The app runs locally on the Mac. No accounts or cloud.

## 13. Left to the builder

- The exact Gaussian-fitting recipe: losses, iteration counts, densification limits.
- The UV-unwrap and texture-blending method for B.
- The edge-detection heuristics for suggesting the layout.
- Worker discovery on the LAN (fixed IP in settings is fine).
- The font choice for the fleet number and the dot-matrix rendering.
