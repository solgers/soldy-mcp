---
name: whiteboard-animation
description: Animate whiteboard diagrams, labels and hand-drawn paths. Use only for an explicit /whiteboard-animation request.
---

# Reveal drawings stroke by stroke

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Map the supplied board to ordered strokes, labels and arrows. Preserve the geometry. For raster art, use a mask reveal or an approved trace. Ask for legible artwork if text cannot be read.
2. Reveal each path along its measured length, more slowly at turns. Time the marker tip to the stroke endpoint. Introduce labels after their anchors. Keep separate lines disconnected and follow any narration cues.
3. Inspect partial strokes and arrow direction. Hold the complete diagram long enough to read and return the video.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Break the drawing into meaningful units. Identify existing paths and their direction. For a bitmap, agree on a simplified trace or masked reveal. State which elements will remain raster.
3. Create a named shape layer per unit. Use `shape.add_group`, `shape.add_path`, `shape.add_stroke` and `shape.add_trim_paths`. Use `property.list` to locate the actual End property before animating it. Separate disconnected lines to avoid stray joins.
4. Animate each reveal from zero to full length, with more time for longer lines. Show labels after their anchors appear. Match narration cues when supplied. Keep the finished board readable during the final hold.
5. Sample a half-drawn curve, a transition and the completed board. Check stroke direction, jumps, obscured labels and final composition against the source.
