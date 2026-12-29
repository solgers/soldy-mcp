import json
import os
import tempfile
import uuid
from pathlib import Path
import bpy

bl_info = {
    "name": "Soldy Live",
    "blender": (4, 2, 0),
    "category": "Interface",
    "version": (0, 1, 0),
}

session = None


def tick():
    if session is None:
        return None
    scene = bpy.context.scene
    if not scene:
        return 1
    info = dict(
        pid=os.getpid(),
        version=bpy.app.version_string,
        scene=scene.name,
        frame=scene.frame_current,
        objects=len(scene.objects),
        file=Path(bpy.data.filepath).name,
        dirty=bpy.data.is_dirty,
        background=bpy.app.background,
    )
    temp = session / "status.tmp"
    temp.write_text(json.dumps(info))
    temp.replace(session / "status.json")
    for request in session.glob("view-*.json"):
        try:
            axis = json.loads(request.read_text())
            request.unlink()
            window, area = next(
                (w, a)
                for w in bpy.context.window_manager.windows
                for a in w.screen.areas
                if a.type == "VIEW_3D"
            )
            region = next(r for r in area.regions if r.type == "WINDOW")
            with bpy.context.temp_override(window=window, area=area, region=region):
                if axis == "capture":
                    result = bpy.ops.screen.screenshot_area(
                        filepath=str(request.with_suffix(".png"))
                    )
                elif axis in ("FRONT", "BACK", "LEFT", "RIGHT", "TOP", "BOTTOM"):
                    result = bpy.ops.view3d.view_axis(type=axis)
                else:
                    raise ValueError()
                if "FINISHED" not in result:
                    raise RuntimeError()
            request.with_suffix(".done").touch()
        except Exception:
            request.with_suffix(".failed").touch()
    request = session / "snapshot"
    if request.is_file():
        request.unlink()
        target = session / (uuid.uuid4().hex + ".blend")
        if bpy.ops.wm.save_as_mainfile(
            filepath=str(target), copy=True, check_existing=True
        ) == {"FINISHED"}:
            temp.write_text(target.name)
            temp.replace(session / "result")
    return 0.5


def stop():
    global session
    if bpy.app.timers.is_registered(tick):
        bpy.app.timers.unregister(tick)
    if session:
        (session / "status.json").unlink(missing_ok=True)
    session = None


def start():
    global session
    stop()
    session = Path(tempfile.mkdtemp(prefix="soldy-live-"))
    bpy.app.timers.register(tick)


class SOLDY_OT_toggle(bpy.types.Operator):
    bl_idname = "soldy.toggle_session"
    bl_label = "Toggle Soldy session"

    def execute(self, context):
        if session:
            stop()
        else:
            start()
        return {"FINISHED"}


class SOLDY_PT_live(bpy.types.Panel):
    bl_label = "Soldy Live"
    bl_idname = "SOLDY_PT_live"
    bl_space_type = "VIEW_3D"
    bl_region_type = "UI"
    bl_category = "Soldy"

    def draw(self, context):
        if session and not bpy.app.timers.is_registered(tick):
            stop()
        self.layout.label(text="Share scene copies, viewport control and captures")
        self.layout.operator(
            "soldy.toggle_session", text="Stop sharing" if session else "Start sharing"
        )


def register():
    bpy.utils.register_class(SOLDY_OT_toggle)
    bpy.utils.register_class(SOLDY_PT_live)


def unregister():
    stop()
    bpy.utils.unregister_class(SOLDY_PT_live)
    bpy.utils.unregister_class(SOLDY_OT_toggle)


if __name__ == "__main__":
    register()
    start()
