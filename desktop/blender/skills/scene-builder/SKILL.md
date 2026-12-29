---
name: scene-builder
description: Stage a miniature environment and camera move in Blender. Use only for explicit /scene-builder requests.
---

# Stage a miniature environment and camera move in Blender

## Collect the brief

Call `desktop_status` first. If Blender is unavailable, report the missing dependency or project before requesting any edit. For /scene-builder, use any supplied context first. Ask in one message for the missing source project, relevant references and the setting, main action, reference images and desired visual style. Never edit the active window or replace requested assets with a demo. Requires a static camera and existing geometry. Automatic character posing and image reconstruction are unavailable.

## Inspect and plan

For a trusted source selected by the operator, call `blender_inspect_project` without arguments. Check the camera, mesh names, transforms, animation, physics and materials. Resolve ambiguous targets before editing. Tell the user what will change and what to look for in the preview. The working copy uses a 12 fps preview timeline. Preserve the input file.

## Execute and review

Choose existing static props and propose a starting and ending view. Supply offset as a shared XYZ displacement and angle as the signed orbit in degrees from -70 to 70. The camera targets the selected centroid. Call `blender_scene_builder` with the inspected revision, exact mesh names in objects and the parameters above. Never pass scripts, file paths or credentials. Wait for completion. On a stale revision inspect again and reconcile the selection before retrying.

Review both views and the midpoint for occlusion, framing and readability of the action. Show the returned video once as the preview. Link the editable blend file and summarize what remains adjustable. Report limitations and failed checks. For revisions inspect the latest project first. Do not promise changes to the original.

## Starting without a source

If the user requests an original scene, confirm edit mode, call blender_new_project with the current revision and build geometry, materials, lighting and a static camera with blender_batch. Use blender_search_assets locally by default. When online assets are requested, set source to polyhaven and search by English keywords. Show Poly Haven and the returned source link. Download selected IDs with blender_download_asset into the configured --assets directory. Pass returned args and current revision to blender_import_model, blender_apply_maps (include mesh name) or blender_set_environment. Recheck revision after each edit. Inspect the new revision before the workflow. Use blender_render_animation for custom keyframes. Never substitute an unrelated example.
