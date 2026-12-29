---
name: ae-matte-painting
description: Integrate a foreground or background plate. Use only as a shared guide for an active Soldy AE task.
---

# Integrate a foreground or background plate

Apply the checks that matter to this shot. Preserve the original plate and use the verified local adapter.

- Identify the plate, foreground occluders, inserted elements, frame range, frame rate, perspective and light direction. If no plate is supplied, obtain footage or an agreed synthetic background first.
- Align timing and alpha interpretation. Establish scale and perspective at a reference frame. Use separate layers for the insert, occlusion matte and shadows. For a moving camera, validate supplied tracking data or key a simple move manually. Stop for a camera solve or precise matte if the motion cannot be reproduced.
- Use `mask.add`, `mask.set_path` or `layer.set_track_matte` as appropriate. Match contrast, focus, grain, motion blur and contact shadows. Preserve the untouched plate.
- Compare the plate and composite at entry, largest displacement, strongest overlap and exit. Check slipping, halos and light direction across adjacent frames. Report missing tracking or matte coverage.
