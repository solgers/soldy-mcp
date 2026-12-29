---
name: shot-composer
description: Combine foreground and background footage into a finished composite. Use only for an explicit /shot-composer request.
---

# Composite a shot

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Identify the plate, insert, foreground matte, occlusions and reference frame. Check alpha interpretation, timing, scale and camera movement. Request missing elements before compositing.
2. Use the supplied alpha or a verified matte. Match position, perspective, light, contact shadows and edge softness throughout the shot. Use tracking for moving cameras. If a precise matte or solve is unavailable, ask for it before attempting an approximate edit.
3. Check slipping and halos at the strongest overlap. Return the final composite plus a black-and-white mask preview when requested. Do not imply a matte was extracted from a single generated result.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Identify the plate, foreground occluders, inserted elements, frame range, frame rate, perspective and light direction. If no plate is supplied, obtain footage or an agreed synthetic background first.
3. Align timing and alpha interpretation. Establish scale and perspective at a reference frame. Use separate layers for the insert, occlusion matte and shadows. For a moving camera, validate supplied tracking data or key a simple move manually. Stop for a camera solve or precise matte if the motion cannot be reproduced.
4. Use `mask.add`, `mask.set_path` or `layer.set_track_matte` as appropriate. Match contrast, focus, grain, motion blur and contact shadows. Preserve the untouched plate.
5. Compare the plate and composite at entry, largest displacement, strongest overlap and exit. Check slipping, halos and light direction across adjacent frames. Report missing tracking or matte coverage.
