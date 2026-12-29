"""Execute validated Soldy commands in an isolated Blender process."""

import json
import math
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

root = Path.cwd()
req = json.loads((root / "request.json").read_text())
scene = bpy.context.scene
ops = bpy.ops


def require(condition, message):
    if not condition:
        raise ValueError(message)


def lookup(name, kind=None):
    obj = scene.objects.get(name)
    require(obj is not None, f"Object not found: {name}")
    require(not kind or obj.type == kind, f"{name} must be {kind}")
    return obj


def unique(name):
    require(name not in bpy.data.objects, f"Name in use: {name}")


def active(obj):
    ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def describe(obj):
    data = dict(
        name=obj.name,
        type=obj.type,
        location=list(obj.location),
        rotation=list(obj.rotation_euler),
        scale=list(obj.scale),
        size=list(obj.dimensions),
        parent=obj.parent.name if obj.parent else None,
        animated=bool(obj.animation_data),
    )
    if obj.type == "MESH":
        mesh = obj.data
        data.update(
            vertices=len(mesh.vertices),
            triangles=sum(max(0, len(p.vertices) - 2) for p in mesh.polygons),
            uv=len(mesh.uv_layers),
            materials=[m.name for m in mesh.materials if m],
        )
    return data


def aim(obj, target):
    direction = Vector(target) - obj.location
    require(direction.length > 0, "Cannot aim at camera origin")
    obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def preview(a):
    require(scene.camera, "Select a camera first")
    camera = scene.camera
    scene.render.engine = "CYCLES"
    scene.cycles.samples = a.get("samples", 2)
    scene.cycles.use_denoising = True
    scene.render.use_sequencer = False
    scene.render.use_compositing = False
    scene.render.use_border = False
    scene.render.use_multiview = False
    scene.render.resolution_x = a["width"]
    scene.render.resolution_y = a["height"]
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.use_file_extension = True
    if a["op"] == "render_animation":
        for index in range(a["start"], a["end"] + 1):
            scene.frame_set(index)
            scene.render.filepath = str(root / f"frame-{index:04d}.png")
            ops.render.render(write_still=True)
        return dict(fps=scene.render.fps / scene.render.fps_base)
    frames = a.get("frames", [a.get("frame", scene.frame_current)])
    angles = a.get("angles", [0])
    require(len(frames) * len(angles) <= 6, "At most six previews")
    images = []
    for frame in frames:
        scene.frame_set(frame)
        original = camera.matrix_world.copy()
        for angle in angles:
            if angle:
                pivot = Matrix.Translation(Vector(a["target"]))
                camera.matrix_world = (
                    pivot
                    @ Matrix.Rotation(math.radians(angle), 4, "Z")
                    @ pivot.inverted()
                    @ original
                )
            path = root / f"view-{len(images)}.png"
            scene.render.filepath = str(path)
            ops.render.render(write_still=True)
            require(path.is_file(), "No preview image")
            images.append(str(path))
            camera.matrix_world = original
    return dict(images=images)


def room(a):
    x, y, z = a["origin"]
    w, d, h, t = [a[k] for k in ("width", "depth", "height", "thickness")]
    walls = {
        "floor": ((x, y, z - t / 2), (w, d, t)),
        "ceiling": ((x, y, z + h + t / 2), (w, d, t)),
        "west": ((x - w / 2, y, z + h / 2), (t, d, h)),
        "east": ((x + w / 2, y, z + h / 2), (t, d, h)),
        "north": ((x, y + d / 2, z + h / 2), (w, t, h)),
        "south": ((x, y - d / 2, z + h / 2), (w, t, h)),
    }
    results = []
    for key in ["floor", *a["walls"]] + (["ceiling"] if a["ceiling"] else []):
        p, size = walls[key]
        results.append(
            edit(
                dict(
                    op="add_primitive",
                    kind="cube",
                    name=a["name"] + "." + key,
                    location=p,
                    size=size,
                )
            )
        )
    return results


def rig(a):
    data = bpy.data.armatures.new(a["name"])
    obj = bpy.data.objects.new(a["name"], data)
    scene.collection.objects.link(obj)
    active(obj)
    ops.object.mode_set(mode="EDIT")
    try:
        for spec in a["bones"]:
            require(spec["head"] != spec["tail"], "Zero length bone")
            require(spec["name"] not in data.edit_bones, "Duplicate bone")
            bone = data.edit_bones.new(spec["name"])
            bone.head = spec["head"]
            bone.tail = spec["tail"]
            if "parent" in spec:
                bone.parent = data.edit_bones[spec["parent"]]
    finally:
        ops.object.mode_set(mode="OBJECT")
    return obj


def maps(obj, a):
    mat = bpy.data.materials.new(obj.name + " PBR")
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    link = mat.node_tree.links.new
    bs = nodes.get("Principled BSDF")
    for i, (key, label) in enumerate(
        [
            ("base_color", "Base Color"),
            ("metallic", "Metallic"),
            ("roughness", "Roughness"),
            ("normal", "Normal"),
        ]
    ):
        if key not in a:
            continue
        tex = nodes.new("ShaderNodeTexImage")
        tex.location = (-850, 400 - i * 340)
        tex.image = bpy.data.images.load(a[key], check_existing=False)
        tex.image.pack()
        if i:
            tex.image.colorspace_settings.name = "Non-Color"
        output = tex.outputs["Color"]
        if key == "normal":
            n = nodes.new("ShaderNodeNormalMap")
            n.location = (-490, -550)
            link(output, n.inputs["Color"])
            output = n.outputs["Normal"]
        link(output, bs.inputs[label])
    return mat


def material(a):
    mat = bpy.data.materials.new(a["name"] + " Finish")
    mat.use_nodes = True
    mat.diffuse_color = (*a["color"], 1)
    bs = mat.node_tree.nodes.get("Principled BSDF")
    bs.inputs["Base Color"].default_value = mat.diffuse_color
    bs.inputs["Roughness"].default_value = a["roughness"]
    bs.inputs["Metallic"].default_value = a["metallic"]
    return mat


def edit(a):
    op = a["op"]
    name = a.get("name")
    if op == "room":
        return room(a)
    if op == "set_environment":
        world = bpy.data.worlds.new("Environment")
        world.use_nodes = True
        nodes = world.node_tree.nodes
        texture = nodes.new("ShaderNodeTexEnvironment")
        texture.location = (-540, 300)
        texture.image = bpy.data.images.load(a["file"])
        texture.image.pack()
        background = next(n for n in nodes if n.type == "BACKGROUND")
        background.inputs["Strength"].default_value = a["strength"]
        world.node_tree.links.new(texture.outputs["Color"], background.inputs["Color"])
        scene.world = world
        return world.name
    if op == "import_model":
        before = set(scene.objects)
        path = a["file"]
        importer = {
            ".glb": ops.import_scene.gltf,
            ".stl": ops.wm.stl_import,
            ".obj": ops.wm.obj_import,
        }[Path(path).suffix.lower()]
        importer(filepath=path)
        imported = set(scene.objects) - before
        require(imported, "No objects imported")
        for obj in imported:
            if not obj.parent:
                obj.location += Vector(a.get("offset", [0, 0, 0]))
        return sorted(o.name for o in imported)
    if op == "set_frame":
        scene.frame_set(a["frame"])
        return scene.frame_current
    if op in ("add_primitive", "add_camera", "add_light", "rig", "joint"):
        unique(name)
    if op == "add_primitive":
        kind = {"sphere": "uv_sphere", "icosphere": "ico_sphere"}.get(
            a["kind"], a["kind"]
        )
        getattr(ops.mesh, f"primitive_{kind}_add")(location=a["location"])
        obj = bpy.context.object
        obj.name = name
        if "size" in a:
            obj.dimensions = a["size"]
    elif op == "add_camera":
        ops.object.camera_add(location=a["location"])
        obj = scene.camera = bpy.context.object
        obj.name = name
        obj.data.lens = a["lens"]
        aim(obj, a["target"])
    elif op == "add_light":
        ops.object.light_add(type=a["type"], location=a["location"])
        obj = bpy.context.object
        obj.name = name
        obj.data.energy = a["energy"]
        if "target" in a:
            aim(obj, a["target"])
        if "color" in a:
            obj.data.color = a["color"]
    elif op == "rig":
        obj = rig(a)
    elif op == "joint":
        children = [lookup(n) for n in a["objects"]]
        obj = bpy.data.objects.new(name, None)
        scene.collection.objects.link(obj)
        obj.location = a["pivot"]
        bpy.context.view_layer.update()
        for child in children:
            require(not child.parent, "Joint requires unparented objects")
            child.parent = obj
            child.matrix_parent_inverse = obj.matrix_world.inverted()
        key = "rotation_euler" if a["type"] == "hinge" else "location"
        idx = "XYZ".index(a["axis"])
        for k in a["keys"]:
            getattr(obj, key)[idx] = k["value"] + (
                a["pivot"][idx] if key == "location" else 0
            )
            obj.keyframe_insert(key, index=idx, frame=k["frame"])
    else:
        obj = lookup(name)
        if op == "delete_object":
            bpy.data.objects.remove(obj, do_unlink=True)
            return dict(deleted=name)
        if op == "set_active_camera":
            scene.camera = lookup(name, "CAMERA")
        elif op == "set_transform":
            require(
                any(k in a for k in ("location", "scale", "rotation")),
                "Missing transform",
            )
            for key in ("location", "scale", "rotation"):
                if key in a:
                    setattr(obj, "rotation_euler" if key == "rotation" else key, a[key])
        elif op == "insert_keyframe":
            if "value" in a:
                setattr(obj, a["property"], a["value"])
            obj.keyframe_insert(a["property"], frame=a["frame"])
        elif op in ("set_material", "apply_maps"):
            obj = lookup(name, "MESH")
            mat = maps(obj, a) if op == "apply_maps" else material(a)
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            if obj.material_slots:
                obj.material_slots[0].material = mat
            else:
                obj.data.materials.append(mat)
        elif op == "sculpt":
            obj = lookup(name, "MESH")
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            direction = Vector(a["direction"])
            require(direction.length > 0, "Missing direction")
            delta = direction.normalized() * a["strength"]
            count = 0
            for v in obj.data.vertices:
                f = max(0, 1 - (v.co - Vector(a["center"])).length / a["radius"])
                if f:
                    v.co += delta * (f * f * (3 - 2 * f))
                    count += 1
            require(count, "Brush missed mesh")
            obj.data.update()
        elif op == "prepare_mesh":
            unique(a["output"])
            obj = lookup(name, "MESH").copy()
            obj.data = obj.data.copy()
            obj.name = a["output"]
            scene.collection.objects.link(obj)
            active(obj)
            if a["ratio"] < 1:
                mod = obj.modifiers.new("Simplify", "DECIMATE")
                mod.ratio = a["ratio"]
                ops.object.modifier_apply(modifier=mod.name)
            if a["unwrap"]:
                ops.object.mode_set(mode="EDIT")
                ops.mesh.select_all(action="SELECT")
                ops.uv.smart_project()
                ops.object.mode_set(mode="OBJECT")
        else:
            raise ValueError("Unknown operation")
    bpy.context.view_layer.update()
    return describe(obj)


def run(a):
    op = a["op"]
    if op in ("inspect", "get_scene_summary"):
        return dict(
            scene=scene.name,
            camera=scene.camera.name if scene.camera else None,
            frame=scene.frame_current,
            range=[scene.frame_start, scene.frame_end],
            count=len(scene.objects),
            objects=[describe(o) for o in list(scene.objects)[: a.get("limit", 0)]],
        )
    if op == "get_object":
        return describe(lookup(a["name"]))
    if op in ("look", "render", "render_animation"):
        return preview(a)
    if op in ("export", "validate_export"):
        objects = (
            [lookup(n) for n in a["objects"]] if "objects" in a else list(scene.objects)
        )
        if op == "validate_export":
            meshes = [describe(o) for o in objects if o.type == "MESH"]
            n = sum(m["triangles"] for m in meshes)
            errors = []
            if not meshes:
                errors.append("No mesh")
            if n > a.get("max_triangles", math.inf):
                errors.append("Triangle budget exceeded")
            if a["require_uv"] and any(not m["uv"] for m in meshes):
                errors.append("Missing UV")
            if a["require_animation"] and not any(
                o.animation_data and o.animation_data.action for o in objects
            ):
                errors.append("No object animation")
            return dict(valid=not errors, triangles=n, errors=errors)
        ops.object.select_all(action="DESELECT")
        for o in objects:
            o.select_set(True)
        path = root / "model.glb"
        require(any(o.select_get() for o in objects), "Empty selection")
        ops.export_scene.gltf(
            filepath=str(path), use_selection=True, export_animations=a["animation"]
        )
        require(path.read_bytes()[:4] == b"glTF", "Not GLB")
        return dict(glb=str(path))
    if op == "new_project":
        for o in list(scene.objects):
            bpy.data.objects.remove(o, do_unlink=True)
        result = scene.name
    elif op == "save_project":
        result = scene.name
    elif op == "execute":
        namespace = {"bpy": bpy, "__name__": "__main__"}
        exec(compile(a["code"], "<local-user-script>", "exec"), namespace)
        result = namespace.get("result")
    elif op == "batch":
        result = [edit(step) for step in a["steps"]]
    else:
        result = edit(a)
    ops.wm.save_as_mainfile(filepath=str(root / "scene.blend"), copy=True)
    return dict(result=result)


try:
    (root / "reply.json").write_text(json.dumps(run(req), allow_nan=False))
except Exception as exc:
    print("SOLDY_ERROR", str(exc))
    raise
