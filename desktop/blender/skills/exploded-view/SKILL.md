---
name: exploded-view
description: Animate disassembly and reassembly in Blender. Use only for explicit /exploded-view requests.
---

# Animate disassembly and reassembly in Blender

## Collect the brief

Call `desktop_status` first. If Blender is unavailable, report the missing dependency or project before requesting any edit. For /exploded-view, use any supplied context first. Ask in one message for the missing source project, relevant references and the assembly order, fixed part and viewing direction. Never edit the active window or replace requested assets with a demo. Only static independent parts are supported. Do not flatten rigs or remove animation.

## Inspect and plan

For a trusted source selected by the operator, call `blender_inspect_project` without arguments. Check the camera, mesh names, transforms, animation, physics and materials. Resolve ambiguous targets before editing. Tell the user what will change and what to look for in the preview. The working copy uses a 12 fps preview timeline. Preserve the input file.

## Execute and review

Put the fixed part first in objects. Order the remaining separate meshes by connection, choose axis X, Y or Z and a positive gap in scene units up to 10. Plan enough clearance for the last part. Call `blender_exploded_view` with the inspected revision, exact mesh names in objects and the parameters above. Never pass scripts, file paths or credentials. Wait for completion. On a stale revision inspect again and reconcile the selection before retrying.

Compare frame 36 with frame 1 for each position. Inspect frame 12 for separation and the staggered return for collisions. Show the returned video once as the preview. Link the editable blend file and summarize what remains adjustable. Report limitations and failed checks. For revisions inspect the latest project first. Do not promise changes to the original.

## Starting without a source

If the user requests an original scene, confirm edit mode, call blender_new_project with the current revision and build geometry, materials, lighting and a static camera with blender_batch. Use blender_search_assets for authorized local assets. Inspect the new revision before the workflow. Use blender_render_animation for custom keyframes. Never substitute an unrelated example.
