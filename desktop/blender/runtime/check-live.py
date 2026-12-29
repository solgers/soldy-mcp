"""GUI fixture for an isolated factory Blender process only."""

import importlib.util
import sys
from pathlib import Path
import bpy

addon, root = sys.argv[-2:]
root = Path(root)
bpy.context.preferences.filepaths.temporary_directory = str(root)
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("soldy_live", addon)
live = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = live
spec.loader.exec_module(live)
live.register()
bpy.ops.soldy.toggle_session(edit=False)


def tick():
    for action in ("enable", "undo", "stop", "quit"):
        file = root / action
        if not file.exists():
            continue
        file.unlink()
        if action == "enable":
            bpy.ops.soldy.toggle_session()
            bpy.ops.soldy.toggle_session(edit=True)
        elif action == "undo":
            window = bpy.context.window_manager.windows[0]
            area = next(a for a in window.screen.areas if a.type == "VIEW_3D")
            region = next(r for r in area.regions if r.type == "WINDOW")
            with bpy.context.temp_override(window=window, area=area, region=region):
                assert "FINISHED" in bpy.ops.ed.undo()
        elif action == "stop":
            bpy.ops.soldy.toggle_session()
        else:
            bpy.ops.wm.quit_blender()
            return None
        (root / (action + ".done")).touch()
    return 0.15


bpy.app.timers.register(tick)
