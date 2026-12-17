# 15G preset: measured layout (short design)

Date: 2026-12-16. Status: approved by the user ("je mag het model dus inderdaad aanpassen").

**Intent:** the placeholder 15G preset had the wrong door layout (6 double doors per side) and
asymmetric cabs. Replace it with values measured from a straight side-on Gemini image of the GVB
15G (scale: 2478 px = 30.00 m, 1 px ≈ 1.2 cm; the 310 mm floor height checks out on the image).

**Measured (front to rear, symmetric bidirectional tram):**

| Section | Length | Doors per side | Bogie |
|---|---|---|---|
| 0 cab | 7.07 m | 1 single-leaf 0.90 m, x = +0.50 | x = −1.60 |
| 1 | 4.82 m | 1 double 1.45 m, x = −1.20 | none |
| 2 | 3.66 m | none; pantograph x = 0 | x = 0 |
| 3 | 4.82 m | 1 double 1.45 m, x = +1.20 | none |
| 4 cab | 7.07 m | 1 single-leaf 0.90 m, x = −0.50 | x = +1.60 |

- Joint gap: 0.64 m. The bodies add up to 27.44 m, plus 4 × 0.64 = 30.00 m.
- Door height: 2.35 m above the floor.
- Overall height: about 3.60 m (estimate; was 3.45). The wall runs to 3.05 m, then the roof shoulder.
- Door ids: L1–L4 and R1–R4, numbered front to rear.
- Both cabs get the same nose (2.2 m) and the same 112 × 16 destination sign.

**Approaches:** (1) correct the preset by hand now; (2) wait for the plan 2 type editor.
Chosen: (1). The user asked for the fix now, and the editor is still needed for other vehicles.

**Non-goals:** livery and textures (plan 3); window positions; direction-dependent lights
(both cabs having head- and tail lights that switch with travel direction). Those come later.

**Reference photos:** busposities.nl lists about 1450 photos of GVB Urbos trams. Trams tagged
"voor R-net" (for example 3003, 3007, 3008, 3010, 3014, 3019, 3020, 3022, 3071) carry the R-Net
livery and must not be used as livery reference. The photos belong to their photographers and stay
out of the public repo.
