---
name: cartoon-shaders
description: Build stepped toon materials in Blender. Use only for explicit /cartoon-shaders requests.
---

# Build stepped toon materials in Blender

## Collect the brief

Call `desktop_status` first. If Blender is unavailable, report the missing dependency or project before requesting any edit. For /cartoon-shaders, use any supplied context first. Ask in one message for the missing source project, relevant references and the style reference, target meshes and desired shadow contrast. Never edit the active window or replace requested assets with a demo. Only solid base colors are supported. Texture conversion and outlines are unavailable. A static scene gives a static preview.

## Inspect and plan

For a trusted source selected by the operator, call `blender_inspect_project` without arguments. Check the camera, mesh names, transforms, animation, physics and materials. Resolve ambiguous targets before editing. Tell the user what will change and what to look for in the preview. The working copy uses a 12 fps preview timeline. Preserve the input file.

## Execute and review

Identify solid Principled materials. Choose threshold from 0.1 to 0.9 for band placement and shadow from 0.05 to 0.95 for the proportion of original color retained in shadows. Call `blender_cartoon_shaders` with the inspected revision, exact mesh names in objects and the parameters above. Never pass scripts, file paths or credentials. Wait for completion. On a stale revision inspect again and reconcile the selection before retrying.

Review the light and dark regions at the scene camera. Check the new ramp on each copied material and verify unaffected objects retain their original materials. Show the returned video once as the preview. Link the editable blend file and summarize what remains adjustable. Report limitations and failed checks. For revisions inspect the latest project first. Do not promise changes to the original.

## Starting without a source

If the user requests an original scene, confirm edit mode, call blender_new_project with the current revision and build geometry, materials, lighting and a static camera with blender_batch. Use blender_search_assets for authorized local assets. Inspect the new revision before the workflow. Use blender_render_animation for custom keyframes. Never substitute an unrelated example.
