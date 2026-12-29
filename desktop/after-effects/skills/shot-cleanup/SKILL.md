---
name: shot-cleanup
description: Repair an unwanted object in footage and return a cleaned clip. Use only for an explicit /shot-cleanup request.
---

# Repair an unwanted object

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Locate the specified distraction and time range. Mark protected regions. Prefer an unobstructed donor frame or supplied clean plate. Request missing pixels or permission for an approximate reconstruction if no reliable source exists.
2. Register the donor to the plate. Apply only within the repair mask and time range. Feather boundaries, match grain and lighting, and restore any occluding foreground. Track motion or stop for a reliable track. Never cut a transparent hole as a repair.
3. Compare adjacent frames and areas outside the mask with the source. Check the full shot for flicker and ghosting before returning the cleaned video.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Identify the exact object, frame range and protected foreground. Find an unobstructed donor region or supplied clean plate. If the background is never visible, request a replacement or approval for reconstruction. A mask alone leaves a hole.
3. Keep the source unchanged. Put the patch above it and use `layer.set_timing` to restrict the repair. Match perspective, lighting and grain. Animate `mask.set_path` at changes of direction and soften the seam with `mask.set_props`.
4. Protect moving foreground details with a separate holdout matte. Use verified tracking data for complex movement. Stop if a clean patch, tracking or occlusion coverage is missing. Do not assume automatic inpainting or tracking.
5. Inspect before, during and after the repair, including the greatest motion and occlusion. Check for duplicated textures, swimming edges, flicker and changes outside the requested range.
