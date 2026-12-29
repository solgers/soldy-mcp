---
name: illustration-animation
description: Animate illustration elements into a clip. Use only for an explicit /illustration-animation request.
---

# Animate an illustration

Use the rendered path for final media when the method is open. For explicit AE use, project setup, inspection, editable layers or project delivery, use the desktop path. The command tag alone does not require an installation. If both are requested, work in the project and export from it. Never silently substitute a flattened clip for requested editability.

## Rendered clip

Load `load_skill({"command":"/use-after-effects","file":"references/render.md"})` or read the local use-after-effects skill's references/render.md. Follow its input, approval and delivery checks.

1. Identify the subject, fixed elements, overlap order and intended gesture. Reuse supplied layers. For a flat reference, animate separable masks or rebuild simple shapes with permission. Do not stretch an entire bitmap to suggest joint motion.
2. Set pivots and hold the resting pose. Offset secondary motion from the main action. For a grid, clip every panel independently and stagger the starts. When using image-to-video, specify each permitted movement and lock the camera and layout.
3. Check silhouettes, contact points, panel boundaries and loop seams. Deliver the animated scene.

## Desktop project

1. Load `load_skill({"command":"/use-after-effects"})` once or read the local use-after-effects skill. Follow its connection, edit and delivery checks. Resume here with the same brief and assets.
2. Inspect the supplied art. Distinguish a reference for new artwork from layers to animate. For a flat reference, agree on a vector rebuild or limited whole-image motion. Never claim independent limb control on one bitmap.
3. Map the silhouette, joints, occlusion order and resting pose. Build named foreground, subject and background layers. Use `layer.set_anchor` at each joint and `layer.set_parent` from the extremities inward. Verify that parenting preserves the resting pose.
4. Block the primary gesture, then offset secondary motion. Use `keyframe.set_batch` and `keyframe.set_easing` on verified property paths. For a grid, keep panel bounds fixed and stagger the reveals. Keep contact points planted.
5. Review the resting pose, extreme reach and return. Check gaps at joints, overlapping panels and any loop seam before delivery.
