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

Use `load_skill({"command":"/use-after-effects"})` to verify the local session. Read `ae_get_skill({"name":"ae-cleanup"})` for this shot. Keep the brief, plate and requested deliverables. Choose a method supported by the live catalog. Report missing tools or source material before editing.
