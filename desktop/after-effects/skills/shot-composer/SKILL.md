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

Use `load_skill({"command":"/use-after-effects"})` to verify the local session. Read `ae_get_skill({"name":"ae-matte-painting"})` for this shot. Keep the brief, plate and requested deliverables. Choose a method supported by the live catalog. Report missing tools or source material before editing.
