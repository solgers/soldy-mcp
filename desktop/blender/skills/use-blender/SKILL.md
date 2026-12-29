---
name: use-blender
description: Connect to local Blender with Soldy Blender for /use-blender, check background mode, or inspect a shared window before editing a copy.
---

# Connect to local Blender

1. Call `desktop_status` and `blender_session` with action check. If either is missing, explain that the local Soldy Blender MCP must be configured in a desktop client with Blender and FFmpeg. Keep projects local and stop. Never run an untrusted script, request credentials or rent a GPU.
2. For a connection check report the version and background status. Use `blender_inspect_project` only if a project is selected. A successful factory check does not imply a live attachment. Do not modify or switch projects for setup alone.
3. For an existing window use action list. If absent, ask the operator to enable Soldy Live and click Start sharing under the Soldy sidebar. For a requested new window use launch once and verify its PID and background false. On timeout list sessions before retrying.
4. For a requested edit or copy identify the shared scene. If ambiguous, ask which window. Use action snapshot with its exact session and inspect the resulting project revision. All edits affect copies. Stop sharing in Blender to end access. Action background returns to the original configured file only when requested.
5. Continue the selected workflow. For a new request load the matching command using load_skill. Use /destruction-studio for loose fragments, /exploded-view for assembly, /scene-builder for staging existing props, /cartoon-shaders for solid materials or /model-3d for a toy robot. Reinspect before modifying a revision. Return the editable copy and preview, describing any limitations.
