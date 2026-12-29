import json
import os
import tempfile
import uuid
from pathlib import Path
import bpy
from mathutils import Vector

bl_info = {
    "name": "Soldy Live",
    "blender": (4, 2, 0),
    "category": "Interface",
    "version": (0, 1, 3),
}

session = None


editable = False
owner = None
shared_scene = None
revision = ""
pending = None
failure = None


def inspect_live(scene, name=None):
    objects = scene.objects
    if name:
        objects = [scene.objects[name]]
    return dict(
        revision=revision,
        scene=scene.name,
        frame=scene.frame_current,
        camera=scene.camera.name if scene.camera else None,
        count=len(scene.objects),
        objects=[
            dict(
                name=o.name,
                type=o.type,
                location=list(o.location),
                rotation=list(o.rotation_euler),
                scale=list(o.scale),
                materials=[slot.name for slot in o.material_slots],
                animated=bool(o.animation_data and o.animation_data.action),
            )
            for o in list(objects)[:200]
        ],
    )


def apply_live(context, a):
    scene = context.scene
    op = a["op"]
    name = a.get("name")
    if op == "set_frame":
        scene.frame_set(a["frame"])
        return
    if op in ("add_primitive", "add_camera", "add_light"):
        if (
            not name
            or name in bpy.data.objects
            or len(name.encode()) > 63
            or "\0" in name
        ):
            raise ValueError("Choose a unique object name up to 63 bytes")
        if op == "add_primitive":
            create = {
                "cube": bpy.ops.mesh.primitive_cube_add,
                "plane": bpy.ops.mesh.primitive_plane_add,
                "sphere": bpy.ops.mesh.primitive_uv_sphere_add,
                "icosphere": bpy.ops.mesh.primitive_ico_sphere_add,
                "cone": bpy.ops.mesh.primitive_cone_add,
                "torus": bpy.ops.mesh.primitive_torus_add,
                "cylinder": bpy.ops.mesh.primitive_cylinder_add,
                "monkey": bpy.ops.mesh.primitive_monkey_add,
            }[a["kind"]]
            status = create(location=a["location"], enter_editmode=False)
        elif op == "add_camera":
            status = bpy.ops.object.camera_add(location=a["location"])
        else:
            status = bpy.ops.object.light_add(type=a["type"], location=a["location"])
        if "FINISHED" not in status:
            raise ValueError("Cannot add object in this context")
        obj = context.object
        obj.name = name
        if op == "add_primitive" and "size" in a:
            obj.dimensions = a["size"]
        if op == "add_light":
            obj.data.energy = a["energy"]
            if "color" in a:
                obj.data.color = a["color"]
        if op == "add_camera":
            scene.camera = obj
            obj.data.lens = a["lens"]
        if "target" in a:
            obj.rotation_euler = (
                (Vector(a["target"]) - obj.location).to_track_quat("-Z", "Y").to_euler()
            )
        return
    obj = scene.objects.get(name)
    if not obj or obj.library:
        raise ValueError("Select an existing local object")
    if op == "set_transform":
        if not any(k in a for k in ("location", "rotation", "scale")):
            raise ValueError("Missing transform")
        for key in ("location", "rotation", "scale"):
            if key in a:
                setattr(obj, "rotation_euler" if key == "rotation" else key, a[key])
    elif op == "set_material" and obj.type == "MESH":
        if obj.data.library:
            raise ValueError("Linked mesh")
        mat = bpy.data.materials.new(name + " Finish")
        mat.use_nodes = True
        mat.diffuse_color = (*a["color"], 1)
        bs = next(n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED")
        bs.inputs["Base Color"].default_value = mat.diffuse_color
        bs.inputs["Metallic"].default_value = a["metallic"]
        bs.inputs["Roughness"].default_value = a["roughness"]
        if obj.data.users > 1:
            obj.data = obj.data.copy()
        if obj.material_slots:
            obj.material_slots[0].material = mat
        else:
            obj.data.materials.append(mat)
    elif op == "insert_keyframe" and a["property"] in (
        "location",
        "rotation_euler",
        "scale",
    ):
        prop = a["property"]
        if "value" in a:
            setattr(obj, prop, a["value"])
        if not obj.keyframe_insert(data_path=prop, frame=a["frame"]):
            raise ValueError("Keyframe rejected")
    elif op == "set_active_camera" and obj.type == "CAMERA":
        scene.camera = obj
    else:
        raise ValueError("Unsupported live edit for this object")


class SOLDY_OT_edit(bpy.types.Operator):
    bl_idname = "soldy.live_edit"
    bl_label = "Soldy Live Edit"
    bl_options = {"UNDO", "INTERNAL"}

    def execute(self, context):
        global failure
        if pending is None or not editable:
            return {"CANCELLED"}
        try:
            apply_live(context, pending)
        except Exception as exc:
            failure = str(exc)
        return {"FINISHED"}


def handle_live(path):
    global revision, pending, failure
    try:
        if path.stat().st_size > 16384:
            raise ValueError("Oversized request")
        req = json.loads(path.read_text())
        path.unlink()
        window = next(
            w for w in bpy.context.window_manager.windows if w.as_pointer() == owner
        )
        area = next(a for a in window.screen.areas if a.type == "VIEW_3D")
        region = next(r for r in area.regions if r.type == "WINDOW")
        with bpy.context.temp_override(window=window, area=area, region=region):
            ctx = bpy.context
            if req["action"] == "inspect":
                result = inspect_live(ctx.scene, req.get("name"))
            elif req["action"] == "edit" and editable:
                if req["revision"] != revision:
                    raise ValueError("Stale live revision. Inspect again.")
                if (
                    ctx.mode != "OBJECT"
                    or ctx.screen.is_animation_playing
                    or not ctx.preferences.edit.use_global_undo
                ):
                    raise ValueError(
                        "Use Object Mode, pause playback and enable global undo"
                    )
                pending = req["step"]
                failure = None
                revision = uuid.uuid4().hex
                try:
                    if "FINISHED" not in bpy.ops.soldy.live_edit("EXEC_DEFAULT", True):
                        raise ValueError("Live edit cancelled")
                    if failure:
                        raise ValueError(failure)
                    ctx.view_layer.update()
                    for panel in window.screen.areas:
                        panel.tag_redraw()
                    result = inspect_live(ctx.scene, pending.get("name"))
                finally:
                    pending = None
            else:
                raise ValueError("Live editing disabled")
    except Exception as exc:
        result = {"error": str(exc) or "Missing shared 3D view"}
    temp = path.with_suffix(".tmp")
    temp.write_text(json.dumps(result))
    temp.replace(path.with_suffix(".reply"))


def tick():
    if session is None:
        return None
    window = next(
        (w for w in bpy.context.window_manager.windows if w.as_pointer() == owner), None
    )
    if window is None:
        return None
    scene = window.scene
    if not scene or scene.session_uid != shared_scene:
        return None
    for path in session.glob("live-*.json") if editable else ():
        handle_live(path)
    info = dict(
        live_edit=editable,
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
                if w.as_pointer() == owner and a.type == "VIEW_3D"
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
    return 0.2 if editable else 0.5


def stop():
    global session
    for handlers in (bpy.app.handlers.undo_post, bpy.app.handlers.redo_post):
        if invalidate_revision in handlers:
            handlers.remove(invalidate_revision)
    if bpy.app.timers.is_registered(tick):
        bpy.app.timers.unregister(tick)
    if session:
        (session / "status.json").unlink(missing_ok=True)
    session = None


def invalidate_revision(_scene, *_args):
    global revision
    revision = uuid.uuid4().hex


def start(edit=False):
    global session, editable, owner, revision, shared_scene
    stop()
    editable = edit
    owner = bpy.context.window.as_pointer()
    shared_scene = bpy.context.window.scene.session_uid
    revision = uuid.uuid4().hex
    session = Path(
        tempfile.mkdtemp(
            prefix="soldy-live-", dir="/tmp" if os.name == "posix" else None
        )
    )
    if edit:
        for handlers in (bpy.app.handlers.undo_post, bpy.app.handlers.redo_post):
            if invalidate_revision not in handlers:
                handlers.append(invalidate_revision)
    bpy.app.timers.register(tick)


class SOLDY_OT_toggle(bpy.types.Operator):
    bl_idname = "soldy.toggle_session"
    bl_label = "Toggle Soldy session"
    edit: bpy.props.BoolProperty(default=False)

    def execute(self, context):
        if session:
            stop()
        else:
            start(self.edit)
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
        self.layout.label(text="Local snapshots and viewport captures")
        if session:
            self.layout.label(text="LIVE EDIT ON" if editable else "Copies only")
            self.layout.operator("soldy.toggle_session", text="Stop sharing")
        else:
            self.layout.operator(
                "soldy.toggle_session", text="Start sharing"
            ).edit = False
            self.layout.label(text="Allow local apps to edit this scene")
            self.layout.operator(
                "soldy.toggle_session", text="Start live editing"
            ).edit = True


def register():
    bpy.utils.register_class(SOLDY_OT_edit)
    bpy.utils.register_class(SOLDY_OT_toggle)
    bpy.utils.register_class(SOLDY_PT_live)


def unregister():
    stop()
    bpy.utils.unregister_class(SOLDY_PT_live)
    bpy.utils.unregister_class(SOLDY_OT_toggle)
    bpy.utils.unregister_class(SOLDY_OT_edit)


if __name__ == "__main__":
    register()
    start()
