import json
import math
from pathlib import Path
import bpy
from mathutils import Vector, Matrix

root = Path.cwd()
req = json.loads((root / "request.json").read_text())
op = req["name"]
s = bpy.context.scene
if op == "inspect_project":
    info = dict(
        camera=s.camera.name if s.camera else None,
        fps=s.render.fps / s.render.fps_base,
        frames=[s.frame_start, s.frame_end],
        meshes=[
            dict(
                name=o.name,
                position=list(o.matrix_world.translation),
                size=list(o.dimensions),
                materials=[m.name for m in o.data.materials if m],
                animated=bool(o.animation_data),
                parent=o.parent.name if o.parent else None,
                rigid=bool(o.rigid_body),
            )
            for o in s.objects
            if o.type == "MESH"
        ],
    )
    (root / "scene.json").write_text(json.dumps(info))
else:
    objects = [s.objects[n] for n in req["objects"]]
    if len(set(objects)) != len(objects) or any(
        o.type != "MESH" or o.library for o in objects
    ):
        raise ValueError("Choose unique local meshes")
    if not s.camera:
        raise ValueError("Set a camera first")
    s.frame_set(1)
    end = req.get("seconds", 3) * 12
    s.frame_start, s.frame_end = 1, end
    s.render.fps, s.render.fps_base = 12, 1
    if op != "cartoon-shaders" and any(
        o.animation_data or o.parent or o.rigid_body or o.constraints for o in objects
    ):
        raise ValueError(
            "Select static, unparented meshes without constraints or physics"
        )
    if op == "exploded-view":
        if len(objects) < 2:
            raise ValueError("Select multiple parts")
        axis = "XYZ".index(req["axis"])
        for i, o in enumerate(objects):
            base = o.location.copy()
            for f, t in [
                (1, 0),
                (12, 1),
                (16 + int(8 * i / len(objects)), 1),
                (28 + int(8 * i / len(objects)), 0),
            ]:
                o.location = base.copy()
                o.location[axis] += req["gap"] * i * t
                o.keyframe_insert("location", frame=f)
    elif op == "scene-builder":
        cam = s.camera
        if cam.constraints or cam.parent or cam.animation_data:
            raise ValueError("Use a static camera")
        for o in objects:
            o.location += Vector(req["offset"])
        center = sum((o.location for o in objects), Vector()) / len(objects)
        delta = cam.location - center
        for f, a in [(1, 0), (end, req["angle"])]:
            cam.location = center + Matrix.Rotation(math.radians(a), 3, "Z") @ delta
            cam.rotation_euler = (
                (center - cam.location).to_track_quat("-Z", "Y").to_euler()
            )
            cam.keyframe_insert("rotation_euler", frame=f)
            cam.keyframe_insert("location", frame=f)
    elif op == "destruction-studio":
        if s.rigidbody_world or len(objects) < 2:
            raise ValueError("Use separate fragments in a scene without physics")

        def physics(o):
            bpy.context.view_layer.objects.active = o
            bpy.ops.rigidbody.object_add()
            o.rigid_body.collision_shape = "CONVEX_HULL"
            return o.rigid_body

        for o in objects:
            physics(o)
        center = sum((o.location for o in objects), Vector()) / len(objects)
        bpy.ops.mesh.primitive_plane_add(
            size=100,
            location=(0, 0, min(o.location.z - o.dimensions.z / 2 for o in objects)),
        )
        ground = bpy.context.object
        ground.hide_render = True
        physics(ground).type = "PASSIVE"
        bpy.ops.mesh.primitive_uv_sphere_add(
            radius=max(o.dimensions.z for o in objects) * 1.4, location=center
        )
        ball = bpy.context.object
        physics(ball).kinematic = True
        ball.rigid_body.collision_shape = "SPHERE"
        ball.location.x += req["impact"]
        for f, y in [(1, -5), (end // 2, 2)]:
            ball.location.y = center.y + y
            ball.keyframe_insert("location", frame=f)
        cache = s.rigidbody_world.point_cache
        cache.frame_end = end
        with bpy.context.temp_override(point_cache=cache):
            bpy.ops.ptcache.bake(bake=True)
    elif op == "cartoon-shaders":
        for o in objects:
            o.data = o.data.copy()
            if not o.material_slots:
                raise ValueError("A base material is required")
            for slot in o.material_slots:
                if not slot.material:
                    raise ValueError("Empty material slot")
                m = slot.material = slot.material.copy()
                m.use_nodes = True
                nodes = m.node_tree.nodes
                bs = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
                if not bs or bs.inputs[0].is_linked:
                    raise ValueError("Choose solid Principled colors")
                color = bs.inputs[0].default_value[:]
                geo = nodes.new("ShaderNodeNewGeometry")
                dot = nodes.new("ShaderNodeVectorMath")
                dot.operation = "DOT_PRODUCT"
                dot.inputs[1].default_value = (-0.48, -0.55, 0.68)
                ramp = nodes.new("ShaderNodeValToRGB")
                ramp.label = "Shadow strength and threshold"
                ramp.color_ramp.interpolation = "CONSTANT"
                dark, light = ramp.color_ramp.elements
                dark.color = [v * req["shadow"] for v in color[:3]] + [color[3]]
                light.position = req["threshold"]
                light.color = color
                for i, n in enumerate([geo, dot, ramp]):
                    n.location = (-1150 + 300 * i, 350)
                link = m.node_tree.links.new
                link(geo.outputs["Normal"], dot.inputs[0])
                link(dot.outputs["Value"], ramp.inputs[0])
                link(ramp.outputs[0], bs.inputs[0])
    else:
        raise ValueError(op)
    s.frame_set(1)
    bpy.ops.wm.save_as_mainfile(filepath=str(root / (op + ".blend")))
    s.render.engine = "CYCLES"
    s.cycles.samples = 2
    s.cycles.use_denoising = True
    s.render.use_compositing = False
    s.render.use_sequencer = False
    s.render.resolution_percentage = 100
    s.render.resolution_x = 480
    s.render.resolution_y = 360
    s.render.image_settings.file_format = "PNG"
    s.render.filepath = str(root) + "/"
    bpy.ops.render.render(animation=True)
