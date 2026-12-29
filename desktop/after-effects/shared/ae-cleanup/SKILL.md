---
name: ae-cleanup
description: Repair a bounded area of a shot. Use only as a shared guide for an active Soldy AE task.
---

# Repair a bounded area of a shot

Apply the checks that matter to this shot. Preserve the original plate and use the verified local adapter.

- Identify the exact object, frame range and protected foreground. Find an unobstructed donor region or supplied clean plate. If the background is never visible, request a replacement or approval for reconstruction. A mask alone leaves a hole.
- Keep the source unchanged. Put the patch above it and use `layer.set_timing` to restrict the repair. Match perspective, lighting and grain. Animate `mask.set_path` at changes of direction and soften the seam with `mask.set_props`.
- Protect moving foreground details with a separate holdout matte. Use verified tracking data for complex movement. Stop if a clean patch, tracking or occlusion coverage is missing. Do not assume automatic inpainting or tracking.
- Inspect before, during and after the repair, including the greatest motion and occlusion. Check for duplicated textures, swimming edges, flicker and changes outside the requested range.
