# Soldy Blender MCP (beta)

Use Node 24.2+, Blender and FFmpeg with libx264 on PATH. On macOS the standard Blender.app is detected automatically. Set BLENDER_EXECUTABLE to override it.

```sh
bun add --exact @soldy_ai/blender-mcp@0.1.0-beta.1
bun run soldy-blender doctor
bun run soldy-blender config --edit
```

Copy the generated configuration into a local stdio MCP client and keep the installation directory. Omit --edit for inspection and derived renders only. Choose --project /absolute/path.blend, --assets /trusted/folder and --output /new/folder as needed. Use trusted inputs only. Background Blender runs with autoexec disabled and offline mode. This is not a sandbox. Never enable --edit --allow-python unless you intend to grant arbitrary code execution as your user. No HTTP listener is started.

Start with blender_health and blender_list_skills. Read /use-blender using blender_get_skill. For shared windows launch a fresh session or install soldy_live.py and start sharing in the Soldy sidebar. Sharing allows local clients to take scene copies, change the view and capture the 3D area including its sidebar. Stop sharing when done. Edits run in background Blender on new revisions, not in the open window. Keep source textures available. Renders and snapshots may persist on disk.

The six offline guides include workflow helpers for loose-piece destruction, assembly, camera staging, cartoon materials and a procedural toy robot. They do not reconstruct photos, automatically skin characters, download online assets or fracture arbitrary meshes. Use the general scene tools for primitives, keyframes, bones, joints, maps, GLB export and PNG or MP4 renders. Async jobs belong to the current connection. Live sharing requires POSIX ownership checks.

To verify from runtime, run bun install --frozen-lockfile --ignore-scripts, node pack.mjs /tmp/dist --release, extract the tarball and run node check-package.mjs /path/to/package. Append --launch to test a new visible Blender window.
