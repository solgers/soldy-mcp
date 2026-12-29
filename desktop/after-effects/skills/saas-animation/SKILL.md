---
name: saas-animation
description: Animate verified app screens into a product walkthrough. Use only for an explicit /saas-animation request.
---

# Animate a product walkthrough

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Map each action to real before and after states. Confirm any missing screen or explicitly approved mockup. Protect personal data. Use the original pixels for important interface copy.
2. Give the viewport, cursor, callout and captions independent transforms. Move to the target, pause, click, then reveal the corresponding state. Keep the cursor aligned through zooms. Avoid simulated unsupported features.
3. Compare pre-click and post-click frames against the supplied screens. Check cropped controls, cursor registration and readability. End on a held outcome and return the walkthrough.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Identify one task and order the supplied screens by action and resulting state. Map each click to a visible target. Request missing states or label an approved mockup. Remove private data before preview.
3. Match source pixels and aspect ratio. Place the interface, labels, cursor and highlight on separate layers. Use `layer.create_null` for the shared viewport and `shape.add_rect` for target emphasis. Keep explanatory overlays independent of viewport movement.
4. Animate approach, brief pause, click and visible response in that order. Keep the pointer registered during zooms. Hold the result long enough to read. Reuse the verified state for the ending frame.
5. Check the frame before and after every click against the source. Inspect type at output size, target alignment, cropped controls and invented interface states.
