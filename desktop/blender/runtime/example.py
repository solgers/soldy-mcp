import json
import math
import sys
import random
from pathlib import Path
import bpy
from mathutils import Vector

name = sys.argv[-1]
s = bpy.context.scene
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()
s.render.engine = "CYCLES"
s.cycles.samples = 3
s.cycles.use_denoising = True
s.cycles.max_bounces = 2
s.render.resolution_x = 640
s.render.resolution_y = 480
s.render.resolution_percentage = 100
s.render.fps = 20
s.frame_end = 60
s.render.image_settings.file_format = "PNG"
s.render.filepath = "//"
s.world.color = (0.32, 0.36, 0.48)
s.world.use_nodes = True
s.world.node_tree.nodes["Background"].inputs[0].default_value = (0.32, 0.36, 0.48, 1)
rng = random.Random(22)
navy, teal, cream, orange, gold, pink = range(6)
mats = []
for color in ["162143", "09bcae", "fff2ce", "ff4924", "ffad14", "fc7193"]:
    m = bpy.data.materials.new(color)
    m.diffuse_color = [(x / 255) ** 2.2 for x in bytes.fromhex(color)] + [1]
    m.use_nodes = True
    m.node_tree.nodes.get("Principled BSDF").inputs[0].default_value = m.diffuse_color
    mats.append(m)


def shape(pos, size, c, kind="box", bevel=0.045):
    if kind == "box":
        bpy.ops.mesh.primitive_cube_add(location=pos)
    elif kind == "disc":
        bpy.ops.mesh.primitive_cylinder_add(vertices=64, location=pos)
    else:
        bpy.ops.mesh.primitive_uv_sphere_add(location=pos)
    o = bpy.context.object
    o.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    o.data.materials.append(mats[c])
    if kind == "ball":
        bpy.ops.object.shade_smooth()
    elif bevel:
        mod = o.modifiers.new("Edge highlights", "BEVEL")
        mod.width = bevel
        mod.segments = 3
        o.modifiers.new("Normals", "WEIGHTED_NORMAL")
    return o


def aim(o, p):
    o.rotation_euler = (Vector(p) - o.location).to_track_quat("-Z", "Y").to_euler()


def camera(pos, z, width):
    bpy.ops.object.camera_add(location=pos)
    s.camera = o = bpy.context.object
    aim(o, (0, 0, z))
    o.data.type = "ORTHO"
    o.data.ortho_scale = width
    return o


for p, power in [((-4, -5, 9), 1350), ((3, 4, 6), 950)]:
    bpy.ops.object.light_add(type="AREA", location=p)
    lamp = bpy.context.object
    lamp.data.energy = power
    lamp.data.shape = "DISK"
    lamp.data.size = 5
    aim(lamp, (0, 0, 1))

floor = shape((0, 0, -0.15), (100, 100, 0.3), navy)


def rigid(o, mode):
    bpy.context.view_layer.objects.active = o
    bpy.ops.rigidbody.object_add()
    r = o.rigid_body
    r.type = mode
    r.collision_shape = "BOX"
    r.use_margin = True
    r.collision_margin = 0.002
    return r


if name == "3d":
    options = json.loads(sys.argv[-2])
    shell = {"mint": teal, "amber": gold, "coral": orange}[options["color"]]
    camera((4, -11, 5), 2.05, 7)
    bpy.ops.object.empty_add()
    robot = bpy.context.object
    robot.name = "Courier"

    def piece(pos, size, c, kind="box", edge=0.12):
        o = shape(pos, size, c, kind, edge)
        o.parent = robot

    piece((0, 0, 2.95), (2.48, 1.63, 1.56), shell, edge=0.42)
    piece((0, -0.78, 2.96), (2.08, 0.26, 1.08), navy, edge=0.125)
    piece((0, 0, 1.58), (1.63, 1.14, 1.18), cream, edge=0.25)
    piece((0, -0.58, 1.66), (0.67, 0.08, 0.36), navy)
    for a in (-1, 1):
        piece((a * 0.48, -0.94, 3.02), (0.24, 0.1, 0.52), teal, "ball")
        piece((a * 1.24, 0, 2.95), (0.38, 0.86, 0.89), cream, "ball")
        piece((a * 0.48, 0, 0.77), (0.53, 0.62, 0.7), navy, "disc")
        piece((a * 0.48, -0.12, 0.29), (0.83, 1.12, 0.58), shell, edge=0.2)
        piece((a * 1.05, 0, 1.74), (0.48, 0.75, 0.69), shell, "ball")
        piece((a * 1.14, 0, 1.21), (0.42, 0.49, 0.67), navy, "disc")
        piece((a * 1.16, 0, 0.9), (0.56, 0.59, 0.51), cream, "ball")
        piece((a * 0.14, -0.63, 1.66), (0.14, 0.04, 0.14), orange, "ball")
    if options["antenna"]:
        piece((0, 0, 3.95), (0.08, 0.08, 0.55), cream, "disc")
        piece((0, 0, 4.22), (0.34,) * 3, orange, "ball")
    bpy.ops.object.select_all(action="DESELECT")
    for o in [robot, *robot.children]:
        o.select_set(True)
    bpy.context.view_layer.objects.active = robot
    bpy.ops.export_scene.gltf(
        filepath=str(Path.cwd() / "3d.glb"), use_selection=True, export_animations=False
    )
    for f, a in [(1, 0), (30, math.pi), (60, 2 * math.pi)]:
        robot.rotation_euler.z = a
        robot.keyframe_insert("rotation_euler", frame=f)
elif name == "destruction-studio":
    camera((5, -11, 6), 1.35, 10)
    rigid(floor, "PASSIVE")
    for j in range(8):
        for i in range(10):
            brick = shape(
                ((i - 4.5) * 0.61, 0, 0.255 + j * 0.505),
                (0.604, 0.55, 0.502),
                [teal, cream, gold, orange][j // 2],
                bevel=0.016,
            )
            rigid(brick, "ACTIVE")
    ball = shape((-0.35, -5, 1.55), (1.85,) * 3, orange, "ball")
    r = rigid(ball, "ACTIVE")
    r.collision_shape = "SPHERE"
    r.kinematic = True
    for f, y in [(1, -5), (21, 1), (60, 3)]:
        ball.location.y = y
        ball.keyframe_insert("location", frame=f)
    cache = s.rigidbody_world.point_cache
    cache.frame_end = 60
    with bpy.context.temp_override(point_cache=cache):
        bpy.ops.ptcache.bake(bake=True)
elif name == "exploded-view":
    camera((6, -10, 7), 3.55, 11.8)
    shape((0, 0, 0.13), (5, 5, 0.26), teal, "disc")
    for i, (d, h, c) in enumerate(
        [
            (3, 0.5, cream),
            (2.75, 0.24, orange),
            (2.4, 0.6, navy),
            (2.85, 0.18, gold),
            (3, 0.36, cream),
            (2.4, 0.12, teal),
            (1.35, 0.32, orange),
        ]
    ):
        z = 0.26 + sum([0.5, 0.24, 0.6, 0.18, 0.36, 0.12][:i]) + h / 2
        pieces = [shape((0, 0, z), (d, d, h), c, "disc")]
        if i == 2:
            for k in range(24):
                a = k * math.pi / 12
                rib = shape(
                    (1.2 * math.cos(a), 1.2 * math.sin(a), z), (0.1, 0.13, 0.46), cream
                )
                rib.rotation_euler.z = a
                pieces.append(rib)
        if i == 6:
            pieces.append(shape((0, -0.38, z + h / 2), (0.09, 0.42, 0.03), cream))
        for o in pieces:
            base = o.location.z
            for f, t in [(1, 0), (26, 1), (34, 1), (60, 0)]:
                o.location.z = base + 0.77 * i * t
                o.keyframe_insert("location", frame=f)
elif name == "scene-builder":
    cam = camera((7, -10, 8), 1.6, 9)
    for f, x in [(1, 8), (60, -3)]:
        cam.location.x = x
        aim(cam, (0, 0, 1.6))
        cam.keyframe_insert("location", frame=f)
        cam.keyframe_insert("rotation_euler", frame=f)
    shape((0, 0, 0.2), (7, 7, 0.4), teal, "disc")
    shape((0, 0, 0.54), (5, 5, 0.35), cream, "disc")
    for i in range(5):
        shape(
            (0, 0, 0.97 + i * 0.5),
            (1.5 - i * 0.1,) * 2 + (0.5,),
            [cream, orange][i % 2],
            "disc",
        )
    for z, d, h, c in [
        (3.3, 1.65, 0.18, navy),
        (3.7, 1, 0.7, gold),
        (4.1, 1.6, 0.2, orange),
        (4.32, 0.36, 0.3, navy),
    ]:
        shape((0, 0, z), (d, d, h), c, "disc")
    for x in [-0.42, 0.42]:
        shape((x, -0.25, 3.7), (0.08, 0.08, 0.7), navy)
    shape((0, -0.73, 1.14), (0.5, 0.16, 0.84), navy)
    for i in range(20):
        a = i * math.pi / 10
        d = rng.uniform(0.35, 0.86)
        shape(
            (2.27 * math.cos(a), 2.27 * math.sin(a), 0.72),
            (d, d, d),
            rng.choice([navy, teal, cream]),
            "ball",
        )
    for i in range(7):
        shape((0, -1 - i * 0.32, 0.735), (0.6, 0.23, 0.06), gold)
    for x, z in [(-2, 3.3), (1.9, 2.5)]:
        for i in [-1, 0, 1]:
            shape(
                (x + i * 0.45, 1, z), (0.93, 0.68, 0.56 if i else 0.95), cream, "ball"
            )
elif name == "cartoon-shaders":
    camera((4, -10, 5), 1.65, 7)
    for m in mats[1:]:
        m.use_nodes = True
        n = m.node_tree.nodes
        link = m.node_tree.links.new
        dot = n.new("ShaderNodeVectorMath")
        dot.operation = "DOT_PRODUCT"
        dot.inputs[1].default_value = (-0.48, -0.55, 0.68)
        geo = n.new("ShaderNodeNewGeometry")
        ramp = n.new("ShaderNodeValToRGB")
        ramp.color_ramp.interpolation = "CONSTANT"
        ramp.color_ramp.elements.remove(ramp.color_ramp.elements[1])
        for t, v in [(0, 0.27), (0.25, 0.78), (0.8, 1.6)]:
            e = ramp.color_ramp.elements.new(t) if t else ramp.color_ramp.elements[0]
            e.color = [x * v for x in m.diffuse_color[:3]] + [1]
        emit = n.new("ShaderNodeEmission")
        for i, node in enumerate([geo, dot, ramp, emit, n.get("Material Output")]):
            node.location = (i * 320, 420)
        link(geo.outputs["Normal"], dot.inputs[0])
        link(dot.outputs["Value"], ramp.inputs[0])
        link(ramp.outputs[0], emit.inputs[0])
        link(emit.outputs[0], n.get("Material Output").inputs[0])
    shape((0, 0, 0.18), (4, 4, 0.36), teal, "disc")
    bpy.ops.object.empty_add()
    pivot = bpy.context.object

    def part(p, d, c):
        o = shape(p, d, c, "ball")
        o.parent = pivot

    part((0, 0, 1.72), (2.85, 2.05, 2.55), gold)
    for sign in [-1, 1]:
        part((sign * 0.62, -0.31, 0.58), (0.82, 1.04, 0.45), orange)
        part((sign * 1.32, 0, 1.6), (0.55, 1.08, 1.26), orange)
        part((sign * 0.52, -0.94, 1.99), (0.67, 0.27, 0.75), cream)
        part((sign * 0.52, -1.08, 1.99), (0.29, 0.13, 0.43), navy)
        part((sign * 0.52 - 0.04, -1.15, 2.07), (0.085,) * 3, cream)
        part((sign * 0.82, -0.86, 1.55), (0.37, 0.14, 0.2), pink)
    part((0, -1.08, 1.58), (0.63, 0.55, 0.29), orange)
    for x in [-0.26, 0, 0.26]:
        part((x, 0, 3), (0.35, 0.5, 0.8 - abs(x)), orange)
    for f, a in [(1, 0), (30, math.pi), (60, 2 * math.pi)]:
        pivot.rotation_euler.z = a
        pivot.keyframe_insert("rotation_euler", frame=f)
else:
    raise ValueError(name)
s.frame_set(1)
bpy.ops.wm.save_as_mainfile(filepath=str(Path.cwd() / (name + ".blend")))
bpy.ops.render.render(animation=True)
