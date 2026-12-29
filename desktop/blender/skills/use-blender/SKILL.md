---
name: use-blender
description: Connect to local Blender with Soldy Blender for /use-blender, check background mode, or inspect or edit a shared window.
---

# Connect to local Blender

1. Call `desktop_status` and `blender_session` with action check. If either is missing, explain that the local Soldy Blender MCP must be configured in a desktop client with Blender and FFmpeg. Keep projects local and stop. Never run an untrusted script, request credentials or rent a GPU.
2. For a connection check report the version and background status. Use `blender_inspect_project` only if a project is selected. A successful factory check does not imply a live attachment. Do not modify or switch projects for setup alone.
3. For an existing window use action list. If absent, ask the operator to enable Soldy Live and click Start sharing under the Soldy sidebar. For a requested new window use launch once and verify its PID and background false. On timeout list sessions before retrying.
4. For a requested copy identify the shared scene. If ambiguous, ask which window. Use action snapshot with its exact session and inspect the resulting project revision. Background tools edit copies. Stop sharing in Blender to end access. Action background returns to the original configured file only when requested.
5. For explicit direct edits, require --edit and the latest soldy_live.py from blender_live_addon. In the intended window choose Soldy > Start live editing (stop ordinary sharing first). Verify live_edit true via list, identify the exact session and use blender_live_inspect. Call blender_live_edit with that session, its live revision and one supported step. Use each returned revision for the next step. Reinspect after manual changes, errors or Undo. Never retry a timed-out edit blindly. If unsupported, explain the limitation before switching to a copy. Stop sharing ends access. Do not save automatically.
6. Continue the selected workflow. For a new request load the matching command using load_skill. Use /destruction-studio for loose fragments, /exploded-view for assembly, /scene-builder for staging existing props, /cartoon-shaders for solid materials or /model-3d for a toy robot. Reinspect before modifying a revision. Return the editable copy and preview, describing any limitations.
