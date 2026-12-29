"""Models the CRT monitor and bakes its lighting. Shape follows IBM PS/2 displays (8513, 6788/4707).

  scripts/build-crt-monitor.sh [draft]

Exports public/crt/monitor.glb, or with BAKE=<mesh> bakes that mesh's room light and screen glow to BAKE_DIR.
1 unit = half of about 28 cm. The front faces +Z in the exported file. src/components/CrtMonitor.tsx stretches
everything between x = -0.75 and 0.75, so details must sit outside that range.
"""
import math, os, sys
import bpy, bmesh
import numpy as np

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "public", "crt")
BAKE = os.environ.get("BAKE")          # "case" or "details"
SAMPLES = int(os.environ.get("SAMPLES", 256))
SCALE = float(os.environ.get("SCALE", 1))
HX, HY = 1.12, 0.70          # half size of the screen opening
BULGE = 0.018                # sides bow outwards, like the tube
SIDE, CORNER = 28, 16        # contour resolution

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = "CYCLES"
prefs = bpy.context.preferences.addons["cycles"].preferences
prefs.compute_device_type = "CUDA"
prefs.get_devices()
gpu = any(d.type == "CUDA" for d in prefs.devices)
for d in prefs.devices:
    d.use = d.type == "CUDA"
scene.cycles.device = "GPU" if gpu else "CPU"
print("device", scene.cycles.device)

# Blender is Z-up; build with the front facing -Y so the glTF exporter turns it to +Z.
P = lambda x, y, z: (x, -z, y)


def contour(d):
    """Rounded rectangle, d outside the opening, as a closed list of (x, y)."""
    hx, hy, r = HX + d, HY + d, max(0.05, 0.085 + 0.3 * d)
    pts = []
    corners = [(1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)]
    for i, (sx, sy, a0) in enumerate(corners):
        cx, cy = sx * (hx - r), sy * (hy - r)
        arc = [(cx + r * math.cos(math.radians(a0 + 90 * k / CORNER)), cy + r * math.sin(math.radians(a0 + 90 * k / CORNER))) for k in range(CORNER + 1)]
        nsx, nsy, na = corners[(i + 1) % 4]
        nxt = (nsx * (hx - r) + r * math.cos(math.radians(na)), nsy * (hy - r) + r * math.sin(math.radians(na)))
        pts += arc
        pts += [(arc[-1][0] + (nxt[0] - arc[-1][0]) * k / SIDE, arc[-1][1] + (nxt[1] - arc[-1][1]) * k / SIDE) for k in range(1, SIDE)]
    return [(x + math.copysign(BULGE, x) * max(0, 1 - (y / hy) ** 2), y + math.copysign(BULGE, y) * max(0, 1 - (x / hx) ** 2)) for x, y in pts]


def fillet(points, steps=6):
    """Round each profile corner: (d, z, radius) -> [(d, z)]."""
    out = [points[0][:2]]
    for (a, b, c) in zip(points, points[1:], points[2:]):
        pa, pb, pc = (np.array(q[:2], float) for q in (a, b, c))
        u, v = pa - pb, pc - pb
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        t = min(b[2], lu * 0.49, lv * 0.49)
        s, e = pb + u / lu * t, pb + v / lv * t
        for k in range(steps + 1):
            w = k / steps
            out.append(tuple((1 - w) ** 2 * s + 2 * w * (1 - w) * pb + w * w * e))
    out.append(points[-1][:2])
    return out


PROFILE = [  # distance outside the opening, depth, corner radius
    (-0.020, -0.128, 0), (0.000, -0.120, 0.006), (0.006, -0.104, 0.006),
    (0.050, 0.000, 0.016),                                 # sloped inner bezel up to the face plate
    (0.108, 0.003, 0.004), (0.110, -0.024, 0.003), (0.117, -0.024, 0.003),  # shadow groove
    (0.119, 0.014, 0.007), (0.152, 0.012, 0.030),          # shell lip and rounded outer edge
    (0.158, -0.120, 0.020), (0.156, -0.420, 0),
]
GROOVE_D = 0.113


def new_object(name, bm):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    for p in me.polygons:
        p.use_smooth = True
    return ob


def material(name, color, rough=0.5, mottled=True, wear=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes["Principled BSDF"]
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Specular IOR Level"].default_value = 0.0   # highlights are rendered live in the browser
    if not mottled:
        bsdf.inputs["Base Color"].default_value = (*color, 1)
        return m
    # Aged ABS: slow yellowing, faint stains, dust where light can't reach, polished edges.
    geo = nt.nodes.new("ShaderNodeNewGeometry")

    def noise(scale, detail, lo, hi):
        n = nt.nodes.new("ShaderNodeTexNoise")
        n.inputs["Scale"].default_value, n.inputs["Detail"].default_value = scale, detail
        nt.links.new(geo.outputs["Position"], n.inputs["Vector"])
        r = nt.nodes.new("ShaderNodeMapRange")
        r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = 0.3, 0.7
        r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = lo, hi
        nt.links.new(n.outputs["Fac"], r.inputs["Value"])
        return r.outputs["Result"]

    def mix(kind, a, b, fac):
        n = nt.nodes.new("ShaderNodeMix")
        n.data_type, n.blend_type = "RGBA", kind
        for sock, val in ((n.inputs[6], a), (n.inputs[7], b), (n.inputs[0], fac)):
            if isinstance(val, bpy.types.NodeSocket):
                nt.links.new(val, sock)
            else:
                sock.default_value = val
        return n.outputs[2]

    c = mix("MIX", (*color, 1), (color[0] * 0.97, color[1] * 0.86, color[2] * 0.62, 1), noise(1.7, 3, 0.0, 0.42))
    c = mix("MULTIPLY", c, (0.80, 0.78, 0.74, 1), noise(9, 8, 0.0, 0.38))
    c = mix("MULTIPLY", c, (0.86, 0.85, 0.83, 1), noise(170, 2, 0.0, 0.5))
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.inputs["Distance"].default_value = 0.035
    inv = nt.nodes.new("ShaderNodeMapRange")
    inv.inputs["From Min"].default_value, inv.inputs["From Max"].default_value = 0.35, 0.95
    inv.inputs["To Min"].default_value, inv.inputs["To Max"].default_value = 0.75, 0.0
    nt.links.new(ao.outputs["AO"], inv.inputs["Value"])
    c = mix("MULTIPLY", c, (0.42, 0.36, 0.29, 1), inv.outputs["Result"])
    nt.links.new(c, bsdf.inputs["Base Color"])
    return m


CREAM = material("shell", (0.66, 0.62, 0.51))
TAUPE = material("face", (0.30, 0.275, 0.235))
DARK = material("dark", (0.018, 0.018, 0.018), mottled=False)
SILVER = material("silver", (0.70, 0.69, 0.65), mottled=False)
RED = material("red", (0.50, 0.018, 0.012), mottled=False)
PRINT = material("print", (0.17, 0.155, 0.135), mottled=False)

# ---- case: one loft from the glass edge to the back of the shell ------------------------------------------
rings = fillet(PROFILE)
loops = [contour(d) for d, _ in rings]
n = len(loops[0])
step = [0.0]
for a, b in zip(rings, rings[1:]):
    step.append(step[-1] + max(0.004, math.dist(a, b)))
mid = loops[len(loops) // 2]
along = [0.0]
for k in range(n):
    along.append(along[-1] + math.dist(mid[k], mid[(k + 1) % n]))
bm = bmesh.new()
uv = bm.loops.layers.uv.new("bake")
uv2 = bm.loops.layers.uv.new("detail")
verts = [[bm.verts.new(P(x, y, z)) for x, y in loop] for (_, z), loop in zip(rings, loops)]
for j in range(len(rings) - 1):
    for k in range(n):
        k2 = (k + 1) % n
        f = bm.faces.new((verts[j][k], verts[j + 1][k], verts[j + 1][k2], verts[j][k2]))
        d = (rings[j][0] + rings[j + 1][0]) / 2
        f.material_index = 2 if d < 0.004 else 0 if d < GROOVE_D else 1   # rubber edge, face plate, shell
        for loop, (kk, jj) in zip(f.loops, ((k, j), (k, j + 1), (k + 1, j + 1), (k + 1, j))):
            u, v = along[kk] / along[-1], step[jj] / step[-1]
            loop[uv].uv = (u, 0.004 + 0.992 * v)
            loop[uv2].uv = (along[kk], step[jj])
case = new_object("case", bm)
case.data.materials.append(TAUPE)
case.data.materials.append(CREAM)
case.data.materials.append(DARK)

# ---- everything else ------------------------------------------------------------------------------------
parts = []


def box(x0, x1, y0, y1, z0, z1, mat, bevel=0.006, seg=4, taper=0.0):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        fx, fy, fz = v.co.x + 0.5, v.co.y + 0.5, v.co.z + 0.5
        k = taper * fz
        v.co = P(x0 + k + (x1 - x0 - 2 * k) * fx, y0 + k + (y1 - y0 - 2 * k) * fy, z0 + (z1 - z0) * fz)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=seg, profile=0.5, affect="EDGES")
    ob = new_object("part", bm)
    ob.data.materials.append(mat)
    parts.append(ob)
    return ob


def pill(cx, cy, w, h, z0, z1, mat, bevel=0.004, squareness=1.0):
    r = h / 2 * squareness
    out = []
    for sx, sy, a0 in ((1, 1, 0), (-1, 1, 90), (-1, -1, 180), (1, -1, 270)):
        for k in range(17):
            a = math.radians(a0 + 90 * k / 16)
            out.append((cx + sx * (w / 2 - r) + r * math.cos(a), cy + sy * (h / 2 - r) + r * math.sin(a)))
    bm = bmesh.new()
    layers = [(0, z0)] + [(bevel * (1 - math.cos(math.radians(a))), z1 - bevel * (1 - math.sin(math.radians(a)))) for a in range(0, 91, 15)]
    prev = None
    for inset, z in layers:
        ring = [bm.verts.new(P(cx + (x - cx) * (1 - 2 * inset / w), cy + (y - cy) * (1 - 2 * inset / h), z)) for x, y in out]
        if prev:
            for k in range(len(ring)):
                k2 = (k + 1) % len(ring)
                if (ring[k].co - ring[k2].co).length > 1e-7:
                    bm.faces.new((prev[k], prev[k2], ring[k2], ring[k]))
        prev = ring
    bm.faces.new(prev)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = new_object("part", bm)
    ob.data.materials.append(mat)
    parts.append(ob)
    return ob


def text(body, cx, cy, size, z, depth, mat, font):
    cu = bpy.data.curves.new("t", "FONT")
    cu.body, cu.size, cu.extrude, cu.bevel_depth, cu.resolution_u = body, size, depth, 0.0006, 3
    cu.align_x, cu.align_y = "CENTER", "CENTER"
    cu.font = bpy.data.fonts.load(font)
    ob = bpy.data.objects.new("t", cu)
    scene.collection.objects.link(ob)
    ob.location, ob.rotation_euler = P(cx, cy, z), (math.pi / 2, 0, 0)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    me.transform(ob.matrix_world)
    bpy.data.objects.remove(ob)
    ob = bpy.data.objects.new("part", me)
    scene.collection.objects.link(ob)
    me.materials.clear()
    me.materials.append(mat)
    parts.append(ob)


SANS = "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf"
SYMBOLS = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
FACE_Z = 0.0025
# Power light, bottom right on the face plate. The light itself is drawn in the browser.
LY = -HY - 0.080
pill(1.05, LY, 0.046, 0.020, -0.01, FACE_Z + 0.001, DARK, 0.002, 0.5)

# Chin with brightness, contrast and the power switch
top, bot = -HY - 0.12, -HY - 0.30
box(-1.10, 1.10, bot, top, -0.36, -0.055, CREAM, 0.016, 6)
box(-1.085, 1.085, -HY - 0.2065, -HY - 0.2035, -0.09, -0.0535, DARK, 0)       # parting line under the shell
CY = -HY - 0.248


def moving(name, obs):
    """Marks parts that become their own mesh, so the browser can turn them."""
    for ob in obs:
        ob.vertex_groups.new(name=name).add(range(len(ob.data.vertices)), 1, "REPLACE")


def thumbwheel(cx, cy, cz, radius, half, mat, ribs=36):
    rim = []
    for i in range(ribs):
        for part, r in ((0.00, radius), (0.42, radius), (0.56, radius - 0.0042), (0.86, radius - 0.0042)):
            a = 2 * math.pi * (i + part) / ribs
            rim.append((cx + r * math.sin(a), cz + r * math.cos(a)))
    bm = bmesh.new()
    lo, hi = ([bm.verts.new(P(x, cy + y, z)) for x, z in rim] for y in (-half, half))
    for k in range(len(rim)):
        k2 = (k + 1) % len(rim)
        bm.faces.new((lo[k], lo[k2], hi[k2], hi[k]))
    bm.faces.new(hi)
    bm.faces.new(lo[::-1])
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    ob = new_object("part", bm)
    for f in ob.data.polygons:
        f.use_smooth = False
    ob.data.materials.append(mat)
    parts.append(ob)
    return ob


for name, cx, sym in (("brightness", -1.0, "\u263C"), ("contrast", -0.84, "\u25D0")):
    box(cx - 0.047, cx + 0.047, CY - 0.0215, CY + 0.0215, -0.14, -0.0535, DARK, 0.002, 2)
    moving(name, [thumbwheel(cx, CY, -0.0955, 0.056, 0.0165, CREAM)])
    text(sym, cx + 0.068, CY, 0.038, -0.0548, 0.0004, PRINT, SYMBOLS)
box(0.922, 1.058, CY - 0.0275, CY + 0.0275, -0.09, -0.0515, DARK, 0.004, 3)
first = len(parts)
rock = box(0.934, 1.046, CY - 0.0195, CY + 0.0195, -0.085, -0.0440, RED, 0.004, 4)
for v in rock.data.vertices:                                                   # "I" side pressed in: switched on
    if -v.co.y > -0.06:
        v.co.y -= (v.co.x - 0.99) * 0.16
text("I", 0.963, CY, 0.026, -0.0481, 0.0006, SILVER, SANS)
text("O", 1.017, CY, 0.023, -0.0395, 0.0006, SILVER, SANS)
moving("power", parts[first:])

bpy.ops.object.select_all(action="DESELECT")
for ob in parts:
    ob.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.join()
details = bpy.context.view_layer.objects.active
details.name = details.data.name = "details"
for layer in list(details.data.uv_layers):
    details.data.uv_layers.remove(layer)
details.data.uv_layers.new(name="bake")
bpy.ops.object.mode_set(mode="EDIT")
bpy.ops.mesh.select_all(action="SELECT")
bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0.0015, scale_to_bounds=False)
bpy.ops.object.mode_set(mode="OBJECT")
box_uv = details.data.uv_layers.new(name="detail")
for p in details.data.polygons:
    for li in p.loop_indices:
        co = details.data.vertices[details.data.loops[li].vertex_index].co
        box_uv.data[li].uv = (co.x, co.z) if abs(p.normal.y) > 0.5 else (co.x + co.y, co.z + co.y)
# The baked maps only stay under the knobs if the surfaces have an edge exactly where stretching starts.
for ob in (case, details):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    for x in (-0.75, 0.75):
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(x, 0, 0), plane_no=(1, 0, 0), dist=1e-5)
    bm.to_mesh(ob.data)
    bm.free()
mod = details.modifiers.new("n", "WEIGHTED_NORMAL")
bpy.ops.object.modifier_apply(modifier="n")

# ---- lights: keep positions in step with the reflections in CrtMonitor.tsx -----------------------------------
def area(name, loc, target, size, power, color):
    li = bpy.data.lights.new(name, "AREA")
    li.shape, li.size, li.size_y, li.energy, li.color = "RECTANGLE", size[0], size[1], power, color
    ob = bpy.data.objects.new(name, li)
    scene.collection.objects.link(ob)
    ob.location = P(*loc)
    d = np.array(P(*target)) - np.array(P(*loc))
    import mathutils
    ob.rotation_euler = mathutils.Vector(d).to_track_quat("-Z", "Y").to_euler()
    return ob


room = [
    area("key", (-2.6, 3.0, 2.6), (0, 0, 0), (2.4, 1.6), 84, (1.0, 0.93, 0.84)),
    area("rim", (3.4, 1.0, 0.5), (0.4, 0, 0), (0.8, 2.6), 40, (0.62, 0.76, 1.0)),
    area("fill", (0.4, -2.2, 3.6), (0, 0, 0), (3.0, 1.2), 6, (0.85, 0.88, 1.0)),
]
world = bpy.data.worlds.new("w")
scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0, 0, 0, 1)

bm = bmesh.new()
bm.faces.new([bm.verts.new(P(x, y, -0.119)) for x, y in contour(-0.004)])
screen = new_object("screen", bm)
off = material("off", (0.01, 0.011, 0.011), mottled=False)
on = bpy.data.materials.new("on")
on.use_nodes = True
nt = on.node_tree
nt.nodes.clear()
em, mo = nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeOutputMaterial")
em.inputs[0].default_value, em.inputs[1].default_value = (1.0, 0.56, 0.24, 1), 1.0
nt.links.new(em.outputs[0], mo.inputs[0])
screen.data.materials.append(off)


def bake(ob, name, size):
    img = bpy.data.images.new(name, *size, float_buffer=True, alpha=False)
    img.colorspace_settings.name = "Non-Color"
    for m in ob.data.materials:
        node = m.node_tree.nodes.get("bake") or m.node_tree.nodes.new("ShaderNodeTexImage")
        node.name, node.image = "bake", img
        m.node_tree.nodes.active = node
    ob.data.uv_layers.active = ob.data.uv_layers["bake"]
    bpy.ops.object.select_all(action="DESELECT")
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    scene.cycles.samples = SAMPLES
    bpy.ops.object.bake(type="DIFFUSE", pass_filter={"DIRECT", "INDIRECT", "COLOR"}, margin=12, use_clear=True)
    px = np.empty(size[0] * size[1] * 4, np.float32)
    img.pixels.foreach_get(px)
    np.save(os.path.join(os.environ["BAKE_DIR"], name + ".npy"), px.reshape(size[1], size[0], 4)[::-1, :, :3])


SIZES = {"case": (4096, 512), "details": (2048, 2048)}
if BAKE:
    ob = {"case": case, "details": details}[BAKE]
    size = [int(v * SCALE) for v in SIZES[BAKE]]
    bake(ob, BAKE + "-room", size)
    screen.data.materials[0] = on
    for li in room:
        li.hide_render = True
    bake(ob, BAKE + "-glow", size)
    sys.exit()

# ---- export ---------------------------------------------------------------------------------------------
plain = bpy.data.materials.new("baked")
for ob in (case, details):
    ob.data.materials.clear()
    ob.data.materials.append(plain)
bpy.context.view_layer.objects.active = details
for group in [g.name for g in details.vertex_groups]:
    bpy.ops.object.select_all(action="DESELECT")
    details.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="DESELECT")
    details.vertex_groups.active = details.vertex_groups[group]
    bpy.ops.object.vertex_group_select()
    bpy.ops.mesh.separate(type="SELECTED")
    bpy.ops.object.mode_set(mode="OBJECT")
    part = next(ob for ob in bpy.context.selected_objects if ob is not details)
    part.name = part.data.name = group
for ob in scene.objects:
    ob.select_set(ob.type == "MESH" and ob is not screen)
bpy.ops.export_scene.gltf(filepath=os.path.join(OUT, "monitor.glb"), use_selection=True, export_materials="NONE", export_apply=True, export_yup=True)
print("tris", sum(len(p.vertices) - 2 for ob in bpy.context.selected_objects for p in ob.data.polygons), [ob.name for ob in bpy.context.selected_objects])
