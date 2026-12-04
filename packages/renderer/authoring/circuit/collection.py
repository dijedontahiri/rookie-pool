"""Build the three Club Tour trophies and photograph the trophies and cue collection offline."""

import argparse, json, math, pathlib, subprocess, sys
import bpy
from mathutils import Vector
from math import sin, cos, pi

args = argparse.ArgumentParser()
args.add_argument("--output", required=True)
args.add_argument("--work", required=True)
args.add_argument("--motion-only", action="store_true")
args.add_argument("--studio", required=True)
args.add_argument("--only", default="")
options = args.parse_args(sys.argv[sys.argv.index("--") + 1 :])
out = pathlib.Path(options.output)
work = pathlib.Path(options.work)
out.mkdir(parents=True, exist_ok=True)
work.mkdir(parents=True, exist_ok=True)
project = pathlib.Path(__file__).resolve().parents[4]


def linear(hexcolor):
    rgb = bytes.fromhex(hexcolor.strip("#"))
    return tuple(
        (k / 255 / 12.92 if k / 255 <= 0.04045 else ((k / 255 + 0.055) / 1.055) ** 2.4) for k in rgb
    ) + (1,)


def material(name, col, metal=0, rough=0.3, grain=0):
    m = bpy.data.materials.new(name)
    m.diffuse_color = linear(col)
    m.use_nodes = True
    nodes = m.node_tree.nodes
    links = m.node_tree.links
    bs = nodes.get("Principled BSDF")
    for key, val in [("Base Color", linear(col)), ("Metallic", metal), ("Roughness", rough)]:
        bs.inputs[key].default_value = val
    if grain:
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = grain
        mapping = nodes.new("ShaderNodeTexCoord")
        links.new(mapping.outputs["Object"], noise.inputs["Vector"])
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.12
        bump.inputs["Distance"].default_value = 0.00065
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs[0], bs.inputs["Normal"])
    return m


def assign(obj, name, mat):
    obj.name = name
    obj.data.materials.append(mat)
    return obj


def bevel(obj, amount=0.015, steps=3):
    b = obj.modifiers.new("Edge radius", "BEVEL")
    b.width = amount
    b.segments = steps
    n = obj.modifiers.new("Face weighted normals", "WEIGHTED_NORMAL")
    n.keep_sharp = True


def box(name, pos, size, mat, edge=0.015):
    bpy.ops.mesh.primitive_cube_add(size=1, location=pos)
    o = bpy.context.object
    o.dimensions = size
    bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    bevel(o, edge)
    return assign(o, name, mat)


def lathe(name, profile, mat, facets=96, flutes=0, amp=0):
    verts = []
    faces = []
    lo = min(z for z, r in profile)
    hi = max(z for z, r in profile)
    for z, r in profile:
        for j in range(facets):
            angle = j * 2 * pi / facets
            rel = (z - lo) / (hi - lo or 1)
            rid = r + amp * max(0, sin(pi * rel)) ** 0.8 * cos(flutes * angle + rel * 1.3)
            verts.append((rid * cos(angle), rid * sin(angle), z))
    for i in range(len(profile) - 1):
        for j in range(facets):
            a = i * facets + j
            b = i * facets + (j + 1) % facets
            faces.append((a, b, b + facets, a + facets))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    o = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(o)
    for f in mesh.polygons:
        f.use_smooth = True
    return assign(o, name, mat)


def ring(name, z, r, minor, mat):
    bpy.ops.mesh.primitive_torus_add(
        major_segments=80, minor_segments=10, location=(0, 0, z), major_radius=r, minor_radius=minor
    )
    o = bpy.context.object
    for f in o.data.polygons:
        f.use_smooth = True
    return assign(o, name, mat)


def path(name, pts, r, mat):
    curve = bpy.data.curves.new(name, "CURVE")
    curve.dimensions = "3D"
    curve.resolution_u = 12
    curve.bevel_depth = r
    curve.bevel_resolution = 4
    s = curve.splines.new("BEZIER")
    s.bezier_points.add(len(pts) - 1)
    for b, p in zip(s.bezier_points, pts):
        b.co = p
        b.handle_left_type = "AUTO"
        b.handle_right_type = "AUTO"
    o = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(o)
    return assign(o, name, mat)


def ball(name, pos, r, mat):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=r, location=pos)
    o = bpy.context.object
    for f in o.data.polygons:
        f.use_smooth = True
    return assign(o, name, mat)


def plate_text(name, pos, size, mat):
    data = bpy.data.curves.new(name, "FONT")
    data.body = name
    data.size = size
    data.align_x = "CENTER"
    data.align_y = "CENTER"
    data.space_character = 1.18
    data.extrude = 0.0006
    o = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(o)
    o.location = pos
    o.rotation_euler[0] = pi / 2
    bpy.context.view_layer.update()
    # Keep both plaque pins outside the inscription, including longer event names.
    if o.dimensions.x > 0.531:
        o.scale.x *= 0.531 / o.dimensions.x
    assign(o, name, mat)
    return o


def light(name, pos, target, power, col, w, h):
    data = bpy.data.lights.new(name, "AREA")
    data.energy = power
    data.shape = "RECTANGLE"
    data.size = w
    data.size_y = h
    data.color = linear(col)[:3]
    o = bpy.data.objects.new(name, data)
    bpy.context.collection.objects.link(o)
    o.location = pos
    o.rotation_euler = (Vector(target) - o.location).to_track_quat("-Z", "Y").to_euler()


def fresh():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    world = bpy.data.worlds.new("Photography studio")
    bpy.context.scene.world = world
    world.use_nodes = True
    env = world.node_tree.nodes.new("ShaderNodeTexEnvironment")
    env.image = bpy.data.images.load(options.studio)
    env.image.colorspace_settings.name = "Linear Rec.709"
    bg = world.node_tree.nodes.get("Background")
    world.node_tree.links.new(env.outputs[0], bg.inputs[0])
    bg.inputs["Strength"].default_value = 0.24


def camera(pos, target, lens, shift=0):
    bpy.ops.object.camera_add(location=pos)
    cam = bpy.context.object
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.lens = lens
    cam.data.shift_x = shift
    bpy.context.scene.camera = cam
    return cam


def photograph(name):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 18
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 1320
    scene.render.resolution_y = 850
    scene.render.resolution_percentage = 100
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 5
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.35
    scene.render.image_settings.file_format = "PNG"
    scene.render.filepath = str(work / (name + ".png"))
    bpy.ops.render.render(write_still=True)
    subprocess.run(
        ["cwebp", "-quiet", "-q", "87", scene.render.filepath, "-o", str(out / (name + ".webp"))],
        check=True,
    )


def photograph_move(code, cam, look):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.render.threads_mode = "FIXED"
    scene.render.threads = 5
    scene.render.use_persistent_data = True
    scene.render.resolution_x = 960
    scene.render.resolution_y = 618
    scene.render.resolution_percentage = 100
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "AgX - Medium High Contrast"
    scene.view_settings.exposure = -0.35
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    folder = work / (code + "-frames")
    folder.mkdir(exist_ok=True)
    frames = 36
    end = cam.location.copy()
    radius = math.hypot(end.x, end.y)
    yaw = math.atan2(end.x, -end.y)
    start = {"vardar": -0.37, "sheffield": 0.34, "osaka": -0.52}[code]
    for i in range(frames):
        t = i / (frames - 1)
        offset = (1 - t) ** 2
        angle = yaw + start * offset
        dist = radius * (1 - 0.042 * offset)
        cam.location = (sin(angle) * dist, -cos(angle) * dist, end.z + 0.19 * offset)
        cam.rotation_euler = (Vector(look) - cam.location).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(folder / ("%03d.png" % i))
        bpy.ops.render.render(write_still=True)
    subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-loglevel",
            "error",
            "-framerate",
            "24",
            "-i",
            str(folder / "%03d.png"),
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "slow",
            "-crf",
            "19",
            "-pix_fmt",
            "yuv420p",
            "-color_primaries",
            "bt709",
            "-color_trc",
            "bt709",
            "-colorspace",
            "bt709",
            "-vf",
            "scale=out_color_matrix=bt709",
            "-movflags",
            "+faststart",
            str(out / (code + "-reveal.mp4")),
        ],
        check=True,
    )
    for frame in folder.glob("*.png"):
        frame.unlink()
    folder.rmdir()


def export_model(code):
    bpy.ops.object.select_all(action="DESELECT")
    for o in list(bpy.context.scene.objects):
        o.select_set(True)
    # Convert letter contours, scroll handles and edge radii. Batch by material to keep a small draw list.
    bpy.context.view_layer.objects.active = bpy.context.selected_objects[0]
    bpy.ops.object.convert(target="MESH")
    groups = {}
    for o in list(bpy.context.scene.objects):
        groups.setdefault(o.data.materials[0].name, []).append(o)
    for group in groups.values():
        bpy.ops.object.select_all(action="DESELECT")
        for o in group:
            o.select_set(True)
        bpy.context.view_layer.objects.active = group[0]
        bpy.ops.object.join()
    bpy.ops.export_scene.gltf(
        filepath=str(out / (code + ".glb")),
        export_format="GLB",
        export_yup=True,
        export_texcoords=False,
        export_tangents=False,
        export_cameras=False,
        export_lights=False,
    )


def studio(code, back):
    felt = material("Dark woven rostrum", "#22292c", 0, 0.72, 190)
    stone = material("Gallery slate", back, 0, 0.46, 50)
    box("Backdrop", (0, 2.8, 1.4), (20, 0.2, 8), stone)
    box("Stage floor", (0, 0, -0.3), (18, 16, 0.34), stone, 0.02)
    lathe(
        "Display rostrum",
        [(-0.16, 1.12), (-0.135, 1.21), (-0.025, 1.21), (-0.01, 1.19), (0, 1.18), (0, 0.001)],
        felt,
    )
    metal = material("Rostrum piping", "#8f7753", 0.8, 0.39)
    ring("Rostrum bevel", -0.042, 1.206, 0.007, metal)
    # Architectural fins catch small slivers of reflected light in the distance.
    for i in range(18):
        box("Gallery batten", (-3.1 + i * 0.35, 2.57, 1.35), (0.028, 0.16, 4.5), stone, 0.008)
    light("Large book light", (-2.6, -1.6, 3.3), (0, 0, 0.82), 360, "#fff1d5", 1.10, 3.1)
    light("Cool sweep", (2.2, 0.55, 2.5), (0, 0, 1.0), 440, "#d7eaff", 0.65, 2.7)
    light("Silver line", (-0.3, 1.8, 2.3), (0, 0, 0.8), 270, "#fff2d7", 2.4, 0.22)
    light("Plaque fill", (0.5, -3, 1.2), (0, 0, 0.4), 58, "#fce5c7", 2, 0.58)


def trophy(code):
    fresh()
    metal = material(
        "Polished silver" if code == "sheffield" else "Championship gold",
        "#dadee1" if code == "sheffield" else "#e3ba74",
        0.94,
        0.18,
        250,
    )
    trim = material("Machined edge", "#f1deb7" if code != "sheffield" else "#c6d8df", 0.91, 0.15)
    black = material("Obsidian plinth", "#202429", 0.36, 0.2, 190)
    enamel = material(
        "Inlaid enamel",
        {"vardar": "#173934", "sheffield": "#26394a", "osaka": "#611f25"}[code],
        0.34,
        0.21,
    )
    name = {"vardar": "SKOPJE 8-BALL OPEN", "sheffield": "SHEFFIELD INVITATIONAL", "osaka": "OSAKA MASTERS"}[
        code
    ]
    box("Heel", (0, 0, 0.035), (0.88, 0.73, 0.07), black, 0.026)
    box("Plinth lower fillet", (0, 0, 0.081), (0.856, 0.708, 0.021), trim, 0.009)
    box("Polished stone block", (0, 0, 0.189), (0.82, 0.675, 0.205), black, 0.024)
    box("Obverse plate", (0, -0.341, 0.191), (0.62, 0.012, 0.133), metal, 0.009)
    for x in [-0.285, 0.285]:
        ball("Plaque pin", (x, -0.351, 0.194), 0.009, trim)
    plate_text(name, (0, -0.350, 0.202), 0.047, black)
    plate_text("R O O K I E", (0, -0.350, 0.160), 0.022, black)
    lathe(
        "Spun foot",
        [
            (0.285, 0.005),
            (0.285, 0.32),
            (0.298, 0.32),
            (0.314, 0.307),
            (0.329, 0.299),
            (0.342, 0.285),
            (0.354, 0.27),
            (0.367, 0.235),
            (0.391, 0.176),
            (0.42, 0.122),
        ],
        metal,
    )
    if code != "osaka":
        lathe(
            "Turned stem",
            [
                (0.405, 0.129),
                (0.43, 0.112),
                (0.457, 0.108),
                (0.478, 0.121),
                (0.503, 0.115),
                (0.518, 0.091),
                (0.585, 0.070),
                (0.649, 0.073),
                (0.69, 0.082),
                (0.729, 0.122),
                (0.765, 0.163),
                (0.782, 0.171),
            ],
            metal,
        )
        ring("Stem collar", 0.475, 0.119, 0.009, trim)
        ring("Throat collar", 0.745, 0.141, 0.012, trim)
        sk = code == "vardar"
        points = (
            [
                (0.755, 0.02),
                (0.763, 0.135),
                (0.793, 0.19),
                (0.831, 0.231),
                (0.89, 0.276),
                (0.961, 0.331),
                (1.039, 0.385),
                (1.12, 0.424),
                (1.197, 0.453),
                (1.286, 0.471),
                (1.365, 0.478),
                (1.448, 0.491),
            ]
            if sk
            else [
                (0.758, 0.02),
                (0.771, 0.153),
                (0.80, 0.209),
                (0.86, 0.271),
                (0.95, 0.323),
                (1.10, 0.358),
                (1.28, 0.369),
                (1.44, 0.354),
                (1.52, 0.326),
            ]
        )
        z, r = points[-1]
        lathe(
            "Chased double wall",
            points
            + [(z + 0.016, r + 0.008), (z + 0.029, r), (z + 0.024, r - 0.015)]
            + [(zz + 0.026, rr - 0.023) for zz, rr in reversed(points[1:-1])]
            + [(0.802, 0.002)],
            metal,
            144,
            32,
            0.0042,
        )
        ring("Burnished lip", z + 0.013, r + 0.004, 0.013, trim)
        ring("Lip chasing", z - 0.036, r - 0.006, 0.004, trim)
        ring("Foot seam", 0.817, 0.217 if sk else 0.225, 0.008, trim)
        for side in (-1, 1):
            raw = (
                [
                    (0.445, 1.352),
                    (0.561, 1.425),
                    (0.669, 1.395),
                    (0.685, 1.291),
                    (0.625, 1.174),
                    (0.470, 1.060),
                    (0.339, 0.992),
                ]
                if sk
                else [
                    (0.32, 1.44),
                    (0.479, 1.558),
                    (0.561, 1.492),
                    (0.551, 1.319),
                    (0.489, 1.171),
                    (0.331, 1.022),
                ]
            )
            path(
                "Forged scroll handle",
                [(side * x, 0, h) for x, h in raw],
                0.036 if sk else 0.028,
                metal,
            )
            path(
                "Handle crest",
                [(side * (x + 0.008), -0.028, h + 0.004) for x, h in raw[1:-1]],
                0.009,
                trim,
            )
        if not sk:
            lathe(
                "Spun lid",
                [
                    (1.523, 0.004),
                    (1.527, 0.335),
                    (1.548, 0.34),
                    (1.58, 0.30),
                    (1.635, 0.22),
                    (1.66, 0.129),
                    (1.68, 0.064),
                    (1.70, 0.037),
                ],
                metal,
            )
            ring("Lid border", 1.55, 0.331, 0.008, trim)
            ball("Onyx finial", (0, 0, 1.761), 0.077, black)
    else:
        lathe(
            "Column collar", [(0.409, 0.128), (0.454, 0.153), (0.493, 0.142), (0.508, 0.1)], enamel
        )
        for blade in range(3):
            verts = []
            faces = []
            steps = 48
            for k in range(steps + 1):
                u = k / steps
                ang = 2 * pi * blade / 3 + 1.78 * u
                r = 0.075 + 0.26 * sin(pi * u * 0.72) + 0.033 * u
                w = 0.062 + 0.10 * sin(pi * u) - 0.034 * u
                z = 0.45 + 1.01 * u
                for dr, side in [(-0.02, -1), (0.02, -1), (0.02, 1), (-0.02, 1)]:
                    verts.append(
                        (
                            (r + dr) * cos(ang) - side * w * sin(ang),
                            (r + dr) * sin(ang) + side * w * cos(ang),
                            z + side * 0.075 * u,
                        )
                    )
                if k:
                    for j in range(4):
                        faces.append(
                            (
                                (k - 1) * 4 + j,
                                (k - 1) * 4 + (j + 1) % 4,
                                k * 4 + (j + 1) % 4,
                                k * 4 + j,
                            )
                        )
            faces.extend([(0, 3, 2, 1), tuple(steps * 4 + j for j in range(4))])
            m = bpy.data.meshes.new("Ribbon")
            m.from_pydata(verts, [], faces)
            m.update()
            o = bpy.data.objects.new("Swept award blade", m)
            bpy.context.collection.objects.link(o)
            assign(o, "Swept award blade", metal if blade != 1 else trim)
            bevel(o, 0.012)
        ball(
            "Suspended pearl",
            (0, 0, 1.336),
            0.216,
            material("Pearl sight ball", "#e8deca", 0.46, 0.18),
        )
    if not options.motion_only:
        export_model(code)
    studio(code, {"vardar": "#13251f", "sheffield": "#192532", "osaka": "#291c22"}[code])
    look = (0, 0, 0.9 if code == "sheffield" else 0.77)
    cam = camera((1.17, -4.18, 1.64), look, 48 if code == "sheffield" else 54, -0.16)
    if options.motion_only:
        photograph_move(code, cam, look)
    else:
        photograph(code)


def product(f):
    fresh()
    c = f["id"]
    shaft = material("Selected timber", f["shaft"], 0, 0.33, 130)
    grip = material("Grip", f["grip"], 0.17, 0.28, 240)
    body = material("Lacquer", f["body"], 0.18, 0.22, 210)
    metal = material("Joint metal", f["metal"], 0.92, 0.19)
    veneer = material("Veneer", f["inlay"], 0.22, 0.28)
    # Varnished longitudinal figure and dyed linen catch glancing light independently.
    for m, col, freq in [(shaft, f["shaft"], 4.7), (body, f["body"], 7.2)]:
        tree = m.node_tree
        tex = tree.nodes.new("ShaderNodeTexCoord")
        stretch = tree.nodes.new("ShaderNodeVectorMath")
        stretch.operation = "MULTIPLY"
        stretch.inputs[1].default_value = (8, 8, 0.6)
        noise = tree.nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = freq
        noise.inputs["Detail"].default_value = 3
        ramp = tree.nodes.new("ShaderNodeValToRGB")
        base = linear(col)
        for el, factor in zip(ramp.color_ramp.elements, [0.40, 1.38]):
            el.color = tuple(min(1, v * factor) for v in base[:3]) + (1,)
        tree.links.new(tex.outputs["Generated"], stretch.inputs[0])
        tree.links.new(stretch.outputs[0], noise.inputs["Vector"])
        tree.links.new(noise.outputs["Fac"], ramp.inputs[0])
        tree.links.new(ramp.outputs[0], tree.nodes.get("Principled BSDF").inputs["Base Color"])
    tree = grip.node_tree
    coords = tree.nodes.new("ShaderNodeTexCoord")
    wave = tree.nodes.new("ShaderNodeTexWave")
    wave.wave_type = "BANDS"
    wave.bands_direction = "Z"
    wave.inputs["Scale"].default_value = 70
    wave.inputs["Distortion"].default_value = 0.45
    bump = tree.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.24
    bump.inputs["Distance"].default_value = 0.0007
    tree.links.new(coords.outputs["Generated"], wave.inputs["Vector"])
    tree.links.new(wave.outputs["Fac"], bump.inputs["Height"])
    tree.links.new(bump.outputs[0], tree.nodes.get("Principled BSDF").inputs["Normal"])
    cloth = material("Woven case lining", "#192321", 0, 0.91, 480)
    box("Case bed", (0, 0.2, 0.0), (5.0, 2.7, 0.06), cloth, 0.08)
    for y in [-0.71, -0.395, -0.07, 0.265, 0.64]:
        box("Lined channel", (0, y, 0.062), (3.9, 0.044, 0.067), cloth, 0.022)
    for y in [-0.92, 0.82]:
        box("Varnished case frame", (0, y, 0.075), (4, 0.085, 0.12), body, 0.015)
        box("Case binding", (0, y - 0.005, 0.14), (4, 0.014, 0.009), metal, 0.003)
    for part, ypos in [("butt", -0.22), ("shaft", 0.11)]:

        def piece(n, a, b, r1, r2, mat):
            o = lathe(n, [(a, 0.0001), (a, r1), (b, r2), (b, 0.0001)], mat, 64)
            o.rotation_euler[1] = pi / 2
            o.location = (-0.88, ypos, 0.125)
            return o

        if part == "butt":
            piece("End cap", 0, 0.064, 0.075, 0.075, grip)
            piece("Lower ring", 0.064, 0.085, 0.075, 0.075, metal)
            piece("Lacquered sleeve", 0.085, 0.41, 0.075, 0.072, body)
            piece("Grip stock", 0.41, 0.97, 0.072, 0.063, grip)
            piece("Forearm", 0.97, 1.70, 0.063, 0.048, body)
            for x in [0.112, 0.133, 0.387, 0.413, 0.956, 0.975, 1.661, 1.685]:
                piece(
                    "Fine inlay ring",
                    x,
                    x + 0.006,
                    0.076 - (x / 1.7) * 0.025,
                    0.076 - (x / 1.7) * 0.025,
                    metal,
                )
            for base in [0.23, 1.20]:
                for t in [0, pi / 2, pi, 1.5 * pi]:
                    r = 0.073 if base < 0.4 else 0.06
                    verts = [
                        (base - 0.88 + dx, ypos + r * cos(t + k), 0.125 + r * sin(t + k))
                        for dx, k in [(-0.087, 0), (0, 0.30), (0.087, 0), (0, -0.30)]
                    ]
                    m = bpy.data.meshes.new("Veneer")
                    m.from_pydata(verts, [], [(0, 1, 2, 3)])
                    m.update()
                    o = bpy.data.objects.new("Marquetry", m)
                    bpy.context.collection.objects.link(o)
                    assign(o, "Marquetry", veneer)
            piece("Joint", 1.70, 1.81, 0.034, 0.029, metal)
        else:
            piece("Joint collar", 0, 0.035, 0.048, 0.048, metal)
            piece("Shaft", 0.035, 2.38, 0.048, 0.020, shaft)
    light("Softbox", (-0.4, -0.9, 2.3), (0, 0, 0), 130, "#fff1da", 1.35, 0.47)
    light("Strip", (1.2, 1.3, 1.65), (0, 0, 0), 145, "#e0edff", 2.4, 0.20)
    cam = camera((1.30, -1.62, 1.52), (-0.03, -0.09, 0.12), 61, -0.04)
    photograph("cue-" + c)


for code in ["vardar", "sheffield", "osaka"]:
    if not options.only or options.only == code:
        trophy(code)
for f in json.loads((project / "packages/club/finishes.json").read_text()):
    if not options.motion_only and (not options.only or options.only == f["id"]):
        product(f)
