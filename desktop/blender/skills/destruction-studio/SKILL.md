---
name: destruction-studio
description: Simulate a rigid body impact in Blender. Use only for explicit /destruction-studio requests.
---

# Simulate a rigid body impact in Blender

## Collect the brief

Call `desktop_status` first. If Blender is unavailable, report the missing dependency or project before requesting any edit. For /destruction-studio, use any supplied context first. Ask in one message for the missing source project, relevant references and which pieces should break, the impact location, trigger and duration. Never edit the active window or replace requested assets with a demo. Closed meshes need preprocessing. This path has no fracture cutting, breakable joints or dust simulation.

## Inspect and plan

For a trusted source selected by the operator, call `blender_inspect_project` without arguments. Check the camera, mesh names, transforms, animation, physics and materials. Resolve ambiguous targets before editing. Tell the user what will change and what to look for in the preview. The working copy uses a 12 fps preview timeline. Preserve the input file.

## Execute and review

Pick separate, static fragments. Set impact as the horizontal offset in scene units and seconds as an integer from 2 through 6. The collider travels along positive Y toward the fragment centroid. Call `blender_destruction_studio` with the inspected revision, exact mesh names in objects and the parameters above. Never pass scripts, file paths or credentials. Wait for completion. On a stale revision inspect again and reconcile the selection before retrying.

Review contact, the debris trajectory and the baked rigid body cache. Show the returned video once as the preview. Link the editable blend file and summarize what remains adjustable. Report limitations and failed checks. For revisions inspect the latest project first. Do not promise changes to the original.

## Starting without a source

If the user requests an original scene, confirm edit mode, call blender_new_project with the current revision and build geometry, materials, lighting and a static camera with blender_batch. Use blender_search_assets for authorized local assets. Inspect the new revision before the workflow. Use blender_render_animation for custom keyframes. Never substitute an unrelated example.
