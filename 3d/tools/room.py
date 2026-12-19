"""Builds the desk scene in Blender.

    blender.nosync/bin/python tools/room.py preview   quick render from the opening camera
    blender.nosync/bin/python tools/room.py bake      light maps (day and night) + room.glb

Units are metres. x is right, y is towards the window, z is up. The desk top is
at z = 0.74 and the inside face of the window wall is at y = WALL.
"""
import math, os, sys

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector

HERE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
DL = HERE + "/downloads.nosync"
OUT = HERE + "/downloads.nosync/room"
os.makedirs(OUT, exist_ok=True)

DESK = 0.74
WALL = 0.86
WIN = dict(x0=-1.22, x1=1.38, z0=0.80, z1=2.36)  # opening in the wall
MULLION = 0.46  # the sash to the right of this opens
CAMERA = dict(at=(0.03, -0.33, 1.19), to=(0.045, 0.86, 1.022), fov=50)
LAPTOP = dict(x=-0.055, y=0.30, turn=3.0, lid=110)
DISPLAY = (0.3456, 0.2234)
# the doorway in the back wall, to the kitchen; the leaf turns about `hinge` (x, y), into the kitchen
DOOR = dict(x0=1.06, x1=1.94, top=2.10, hinge=(1.12, -3.383))


# ---------------------------------------------------------------- materials
def image(path, data=False):
    img = bpy.data.images.load(path, check_existing=True)
    img.colorspace_settings.name = "Non-Color" if data else "sRGB"
    return img


def material(name, color=(0.8, 0.8, 0.8), rough=0.5, metal=0.0, tex=None, scale=1.0, bump=1.0, tint=None, **extra):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    n, l = m.node_tree.nodes, m.node_tree.links
    b = n["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    for k, v in extra.items():
        b.inputs[k.replace("_", " ")].default_value = v
    if tex:
        uv = n.new("ShaderNodeUVMap"); uv.uv_map = "UVMap"
        mp = n.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (scale, scale, 1)
        l.new(uv.outputs[0], mp.inputs[0])
        def t(file, data):
            i = n.new("ShaderNodeTexImage"); i.image = image(f"{tex}/{file}", data); l.new(mp.outputs[0], i.inputs[0]); return i
        c = t("diff.jpg", False)
        if tint:
            mx = n.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs[0].default_value = 1
            l.new(c.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (*tint, 1); l.new(mx.outputs[2], b.inputs["Base Color"])
        else:
            l.new(c.outputs[0], b.inputs["Base Color"])
        a = t("arm.jpg", True); s = n.new("ShaderNodeSeparateColor"); l.new(a.outputs[0], s.inputs[0]); l.new(s.outputs[1], b.inputs["Roughness"])
        nn = t("nor.jpg", True); nm = n.new("ShaderNodeNormalMap"); nm.inputs[0].default_value = bump; l.new(nn.outputs[0], nm.inputs[1]); l.new(nm.outputs[0], b.inputs["Normal"])
    return m


# ----------------------------------------------------------------- geometry
def link(name, mesh, mat=None, at=(0, 0, 0)):
    o = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(o)
    o.location = at
    if mat:
        mesh.materials.append(mat)
    return o


def bevel(o, width, segments=3, angle=35):
    m = o.modifiers.new("bevel", "BEVEL")
    m.width = width; m.segments = segments; m.limit_method = "ANGLE"; m.angle_limit = math.radians(angle); m.harden_normals = True
    apply(o)
    smooth(o)
    return o


def apply(o):
    bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True)
    for m in list(o.modifiers):
        bpy.ops.object.modifier_apply(modifier=m.name)


def smooth(o, angle=40):
    for p in o.data.polygons: p.use_smooth = True
    bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True)
    bpy.ops.object.shade_auto_smooth(angle=math.radians(angle)) if False else None
    o.data.set_sharp_from_angle(angle=math.radians(angle))


def box_uv(o, size=1.0):
    """World-scale UVs projected along each face's main axis."""
    me = o.data
    uv = me.uv_layers.get("UVMap") or me.uv_layers.new(name="UVMap")
    mw = o.matrix_world
    for p in me.polygons:
        n = (mw.to_3x3() @ p.normal)
        a = max(range(3), key=lambda i: abs(n[i]))
        for li in p.loop_indices:
            v = mw @ me.vertices[me.loops[li].vertex_index].co
            uv.data[li].uv = {0: (v.y, v.z), 1: (v.x, v.z), 2: (v.x, v.y)}[a]
            uv.data[li].uv = (uv.data[li].uv[0] / size, uv.data[li].uv[1] / size)


def box(name, x0, x1, y0, y1, z0, z1, mat, b=0.0, uv=1.0, seg=3):
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1)
    for v in bm.verts:
        v.co = Vector(((x0 + x1) / 2 + v.co.x * (x1 - x0), (y0 + y1) / 2 + v.co.y * (y1 - y0), (z0 + z1) / 2 + v.co.z * (z1 - z0)))
    bm.to_mesh(me); bm.free()
    o = link(name, me, mat)
    if b: bevel(o, b, seg)
    bpy.context.view_layer.update()
    box_uv(o, uv)
    return o


def rounded(w, h, r, n=10):
    pts = []
    for cx, cy, a in ((w / 2 - r, h / 2 - r, 0), (-w / 2 + r, h / 2 - r, 90), (-w / 2 + r, -h / 2 + r, 180), (w / 2 - r, -h / 2 + r, 270)):
        for i in range(n + 1):
            t = math.radians(a + 90 * i / n)
            pts.append((cx + r * math.cos(t), cy + r * math.sin(t)))
    return pts


def slab(name, pts, z0, z1, mat, b=0.0, seg=3, angle=60):
    """An outline extruded from z0 to z1, with its rims rounded."""
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    lo = [bm.verts.new((x, y, z0)) for x, y in pts]; hi = [bm.verts.new((x, y, z1)) for x, y in pts]
    bm.faces.new(hi); bm.faces.new(lo[::-1])
    for i in range(len(pts)):
        j = (i + 1) % len(pts); bm.faces.new((lo[i], lo[j], hi[j], hi[i]))
    bm.normal_update()
    bm.to_mesh(me); bm.free()
    o = link(name, me, mat)
    if b: bevel(o, b, seg, angle)
    else: smooth(o)
    box_uv(o)
    return o


def lathe(name, profile, mat, at, n=96):
    """Spin (radius, height) points around z."""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); rings = []
    for r, z in profile:
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z)) for i in range(n)] if r > 1e-6 else [bm.verts.new((0, 0, z))])
    for a, b in zip(rings, rings[1:]):
        for i in range(n):
            j = (i + 1) % n
            if len(a) == 1: bm.faces.new((a[0], b[j], b[i]))
            elif len(b) == 1: bm.faces.new((a[i], a[j], b[0]))
            else: bm.faces.new((a[i], a[j], b[j], b[i]))
    bm.normal_update(); bm.to_mesh(me); bm.free()
    o = link(name, me, mat, at); smooth(o, 50); bpy.context.view_layer.update(); box_uv(o)
    return o


def tube(name, points, radius, mat, at=(0, 0, 0), flat=1.0, cyclic=False, res=12):
    cu = bpy.data.curves.new(name, "CURVE"); cu.dimensions = "3D"; cu.bevel_depth = radius; cu.bevel_resolution = 6; cu.resolution_u = res; cu.use_fill_caps = True
    s = cu.splines.new("BEZIER"); s.bezier_points.add(len(points) - 1); s.use_cyclic_u = cyclic
    for p, co in zip(s.bezier_points, points): p.co = co; p.handle_left_type = p.handle_right_type = "AUTO"
    o = bpy.data.objects.new(name, cu); bpy.context.scene.collection.objects.link(o)
    dg = bpy.context.evaluated_depsgraph_get(); me = bpy.data.meshes.new_from_object(o.evaluated_get(dg)); bpy.data.objects.remove(o)
    o = link(name, me, mat, at); o.scale = (1, flat, 1); apply_transform(o); smooth(o, 60); box_uv(o)
    return o


def apply_transform(o):
    bpy.context.view_layer.update()
    o.data.transform(o.matrix_basis); o.matrix_basis = Matrix()


def join(name, objs):
    for x in bpy.context.selected_objects: x.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active; o.name = name
    return o


def prop(asset, at, turn=0.0, size=None, name=None, only=None):
    """Bring in a Poly Haven model, standing on `at`. `only` picks the parts whose names end with it."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=f"{DL}/models/{asset}/{asset}.gltf")
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH" and (only is None or o.name.split(".")[0].endswith(only))]
    others = [o for o in new if o.type != "MESH"]
    for o in [o for o in new if o.type == "MESH" and o not in meshes]: bpy.data.objects.remove(o)
    new = meshes + others
    bpy.context.view_layer.update()
    for o in meshes:
        mw = o.matrix_world.copy(); o.parent = None; o.data.transform(mw); o.matrix_world = Matrix()
    for o in new:
        if o.type != "MESH": bpy.data.objects.remove(o)
    o = join(name or asset, meshes) if len(meshes) > 1 else meshes[0]
    o.name = name or asset
    v = np.array([v.co[:] for v in o.data.vertices]); lo, hi = v.min(0), v.max(0)
    k = size / max(hi - lo) if size else 1
    o.data.transform(Matrix.Translation(Vector(at)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Scale(k, 4) @ Matrix.Translation(Vector((-(lo[0] + hi[0]) / 2, -(lo[1] + hi[1]) / 2, -lo[2]))))
    return o


# ------------------------------------------------------------------ MacBook
ROWS = [  # (height, [(label, width), ...]) in key units, front row last
    (0.62, [("esc", 1.55)] + [(f"F{i}", 1) for i in range(1, 13)] + [("", 1)]),
    (1, [("`", 1)] + [(c, 1) for c in "1234567890-="] + [("delete", 1.55)]),
    (1, [("tab", 1.55)] + [(c, 1) for c in "QWERTYUIOP[]\\"]),
    (1, [("caps lock", 1.83)] + [(c, 1) for c in "ASDFGHJKL;'"] + [("return", 1.83)]),
    (1, [("shift", 2.4)] + [(c, 1) for c in "ZXCVBNM,./"] + [("shift", 2.4)]),
    (1, [("fn", 1), ("control", 1), ("option", 1), ("command", 1.28), ("", 5.35), ("command", 1.28), ("option", 1), ("", 1), ("", 1), ("", 1)]),
]


def legends(keys, w, h):
    """White key legends on black, one image for the whole keyboard."""
    from PIL import Image, ImageDraw, ImageFont
    px = 2048 / w
    img = Image.new("L", (2048, int(h * px)), 0); d = ImageDraw.Draw(img)
    for label, x, y, kw, kh in keys:
        if not label: continue
        long = len(label) > 2 and label != "esc"
        f = ImageFont.load_default(size=int((0.0034 if len(label) > 1 else 0.0056) * px))
        cx, cy = (x + w / 2) * px, (h / 2 - y) * px
        if len(label) > 2: d.text((cx - kw * px / 2 + 12, cy + kh * px / 2 - 12), label, 220, f, anchor="ls")
        else: d.text((cx, cy), label, 230, f, anchor="mm")
    path = OUT + "/legends.png"; img.save(path)
    return path


def macbook():
    W, D, T = 0.3557, 0.2481, 0.0122
    alu = material("aluminium", (0.50, 0.51, 0.53), 0.34, 1.0)
    dark = material("bezel", (0.004, 0.004, 0.005), 0.12)
    well = material("keywell", (0.012, 0.012, 0.014), 0.6)
    rubber = material("rubber", (0.02, 0.02, 0.02), 0.8)
    parts = [slab("base", rounded(W, D, 0.0125), 0.0018, 0.0018 + T, alu, 0.0022, 4)]
    top = 0.0018 + T
    for sx in (-1, 1):
        for sy in (-1, 1):
            f = lathe("foot", [(0, 0), (0.006, 0), (0.0065, 0.002), (0, 0.002)], rubber, (sx * 0.145, sy * 0.095, 0), 24); apply_transform(f); parts.append(f)
    kw, kh = 0.2785, 0.1165; ky = 0.040
    parts.append(slab("well", [(x, y + ky) for x, y in rounded(kw, kh, 0.004)], top - 0.0004, top + 0.00012, well))
    pitch = 0.01905; gap = 0.0026; keys = []; y = ky + kh / 2 - 0.0012
    for hgt, row in ROWS:
        units = sum(w for _, w in row); unit = (kw - 0.0024) / units
        x = -kw / 2 + 0.0012; hh = pitch * hgt * (kh - 0.0024) / (pitch * sum(r[0] for r in ROWS))
        for label, w in row:
            keys.append((label, x + w * unit / 2, y - hh / 2, w * unit - gap, hh - gap)); x += w * unit
        y -= hh
    cap = material("keys", (0.016, 0.016, 0.018), 0.5)
    path = legends([(a, b, c - ky, d, e) for a, b, c, d, e in keys], kw, kh)
    n, l = cap.node_tree.nodes, cap.node_tree.links; b = n["Principled BSDF"]
    t = n.new("ShaderNodeTexImage"); t.image = image(path); uvn = n.new("ShaderNodeUVMap"); uvn.uv_map = "UVMap"; l.new(uvn.outputs[0], t.inputs[0])
    mx = n.new("ShaderNodeMix"); mx.data_type = "RGBA"; l.new(t.outputs[0], mx.inputs[0]); mx.inputs[6].default_value = (0.016, 0.016, 0.018, 1); mx.inputs[7].default_value = (0.75, 0.76, 0.8, 1); l.new(mx.outputs[2], b.inputs["Base Color"])
    caps = []
    for label, kx, kyy, w, h in keys:
        o = slab("key", [(kx + px, kyy + py) for px, py in rounded(w, h, 0.0016, 3)], top, top + 0.0011, cap, 0.0004, 2); caps.append(o)
    caps = join("keys", caps)
    uv = caps.data.uv_layers["UVMap"]
    for p in caps.data.polygons:
        for li in p.loop_indices:
            c = caps.data.vertices[caps.data.loops[li].vertex_index].co
            uv.data[li].uv = ((c.x + kw / 2) / kw, (c.y - ky + kh / 2) / kh) if p.normal.z > 0.9 else (0.0005, 0.0005)
    parts.append(caps)
    groove = material("groove", (0.12, 0.12, 0.13), 0.6, 0.6)
    parts.append(slab("groove", [(x, y - 0.0745) for x, y in rounded(0.1555, 0.0895, 0.0045)], top - 0.0004, top + 0.00006, groove))
    parts.append(slab("trackpad", [(x, y - 0.0745) for x, y in rounded(0.1547, 0.0887, 0.0042)], top - 0.0004, top + 0.00014, alu))
    # speaker grilles: a fine grid of holes, as geometry so it catches the light
    hole = material("holes", (0.01, 0.01, 0.01), 0.9)
    me = bpy.data.meshes.new("grille"); bm = bmesh.new()
    for sx in (-1, 1):
        for i in range(12):
            for j in range(58):
                x = sx * (0.1475 + i * 0.00185); yy = ky - kh / 2 + 0.002 + j * 0.0020
                r = 0.00048
                bm.faces.new([bm.verts.new((x + r * math.cos(a * math.pi / 3), yy + r * math.sin(a * math.pi / 3), top + 0.00005)) for a in range(6)])
    bm.to_mesh(me); bm.free(); g = link("grille", me, hole); box_uv(g); parts.append(g)
    body = join("laptop", parts)

    # lid: modelled lying flat, hinged at its near edge, then raised
    LT = 0.0042
    lid = slab("lid", [(x, y + D / 2) for x, y in rounded(W, D, 0.0125)], 0, LT, alu, 0.0016, 4)
    bez = slab("bezelglass", [(x, y + D / 2) for x, y in rounded(W - 0.0032, D - 0.0032, 0.0112)], LT - 0.0004, LT + 0.00015, dark)
    dw, dh = DISPLAY; cy = D / 2 + 0.0035
    scr = material("screen", (0, 0, 0), 0.3)
    me = bpy.data.meshes.new("display"); r = 0.0055
    pts = [(x, y + cy) for x, y in rounded(dw, dh, r)]
    me.from_pydata([(x, y, LT + 0.0003) for x, y in pts], [], [list(range(len(pts)))]); disp = link("display", me, scr)
    uv = me.uv_layers.new(name="UVMap")
    for lp in me.loops: c = me.vertices[lp.vertex_index].co; uv.data[lp.index].uv = ((c.x + dw / 2) / dw, (c.y - cy + dh / 2) / dh)
    notch = slab("notch", [(x, y) for x, y in rounded(0.0285, 0.0082, 0.002)], 0, 0.0001, dark)
    notch.data.transform(Matrix.Translation((0, cy + dh / 2 - 0.0036, LT + 0.0004)))
    hinge = material("hinge", (0.03, 0.03, 0.032), 0.5, 0.4)
    # flat, screen up, hinge at y=0 -> stand it up so the screen faces -y, leaning back
    stand = Matrix.Translation((0, D / 2 - 0.0065, top + 0.0012)) @ Matrix.Rotation(math.radians(180 - LAPTOP["lid"]), 4, "X")
    for o in (lid, bez, disp, notch): o.data.transform(stand)
    bar = box("hingebar", -0.135, 0.135, D / 2 - 0.012, D / 2 - 0.003, top - 0.002, top + 0.0035, hinge, 0.0015)
    lidj = join("lid", [lid, bez, notch, bar])
    place = Matrix.Translation((LAPTOP["x"], LAPTOP["y"], DESK)) @ Matrix.Rotation(math.radians(LAPTOP["turn"]), 4, "Z")
    for o in (body, lidj, disp): o.data.transform(place)
    # corners of the display, for laying the page over it
    c = [place @ stand @ Vector((sx * dw / 2, cy + sy * dh / 2, LT + 0.0003)) for sx, sy in ((-1, 1), (1, 1), (1, -1), (-1, -1))]
    return [body, lidj], disp, [tuple(round(v, 5) for v in p) for p in c]


# ------------------------------------------------------------------- watch
WATCH = dict(x=0.197, y=0.505, turn=-21)
DIAL = 0.0168


def watch():
    """A steel watch lying face up, its leather strap open. The dial is its own part: the page draws the time on it."""
    steel = material("watchcase", (0.78, 0.78, 0.80), 0.22, 1.0)
    leather = material("strap", (0.075, 0.038, 0.022), 0.86, Specular_IOR_Level=0.22)
    T, W = 0.0034, 0.020  # strap thickness and width
    parts = []
    # the strap: from the back lug out over the desk, and from the front lug, both lying down
    def band(name, ys, lift):
        me = bpy.data.meshes.new(name); bm = bmesh.new(); rows = []
        for y, z in zip(ys, lift):
            rows.append([bm.verts.new((x, y, z + t)) for x, t in ((-W / 2, 0), (W / 2, 0), (W / 2, T), (-W / 2, T))])
        for a, b in zip(rows, rows[1:]):
            for i in range(4): bm.faces.new((a[i], a[(i + 1) % 4], b[(i + 1) % 4], b[i]))
        bm.faces.new(rows[0][::-1]); bm.faces.new(rows[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)  # outwards, or the page sees through it
        bm.normal_update(); bm.to_mesh(me); bm.free(); o = link(name, me, leather); smooth(o, 50); box_uv(o, 0.05); return o
    n = 16; out = [0.024 + 0.11 * i / n for i in range(n + 1)]
    case_z = 0.0045  # the case sits on the strap, a little raised
    parts.append(band("strap", out, [case_z - 0.002 - (case_z - 0.0004) * min(1, (y - 0.024) / 0.03) ** 0.6 for y in out]))
    parts.append(band("strap", [-y for y in out[::-1]], [case_z - 0.002 - (case_z - 0.0004) * min(1, (y - 0.024) / 0.03) ** 0.6 for y in out[::-1]]))
    for i in range(5):  # holes in the long end
        y = 0.070 + i * 0.0065; parts.append(box("hole", -0.0012, 0.0012, y - 0.0012, y + 0.0012, T + 0.0004 - 0.0002, T + 0.0006, material("holes", (0.01, 0.01, 0.01), 0.9)))
    # buckle on the short end
    for x0, x1, y0, y1 in ((-0.0125, -0.0105, -0.122, -0.094), (0.0105, 0.0125, -0.122, -0.094), (-0.0125, 0.0125, -0.124, -0.120)):
        parts.append(box("buckle", x0, x1, y0, y1, 0.0006, 0.0034, steel, 0.0006))
    R = 0.0205; H = 0.0105
    prof = [(0, 0), (R - 0.004, 0), (R - 0.0008, 0.0012), (R, 0.0045), (R - 0.0004, H - 0.003), (R - 0.0014, H - 0.0012), (DIAL + 0.0022, H - 0.0004), (DIAL + 0.0012, H - 0.0016), (DIAL, H - 0.0024), (0, H - 0.0024)]
    case = lathe("watchcase", prof, steel, (0, 0, case_z), 72); apply_transform(case); parts.append(case)
    for sy in (-1, 1):  # lugs
        for sx in (-1, 1): parts.append(box("lug", sx * 0.0115 - 0.0022, sx * 0.0115 + 0.0022, sy * 0.0165, sy * 0.0265, case_z + 0.0015, case_z + 0.0075, steel, 0.0012))
    crown = lathe("crown", [(0, -0.003), (0.0026, -0.003), (0.0028, 0.0), (0.0028, 0.003), (0.0026, 0.0034), (0, 0.0034)], steel, (0, 0, 0), 24)
    crown.data.transform(Matrix.Translation((R + 0.0004, 0, case_z + H * 0.55)) @ Matrix.Rotation(math.radians(90), 4, "Y")); parts.append(crown)
    body = join("watch", parts)
    dial = lathe("dial", [(0, 0), (DIAL, 0)], material("dial", (0.02, 0.025, 0.035), 0.4), (0, 0, case_z + H - 0.0024 + 0.00005), 64)
    for p in dial.data.polygons:
        if p.normal.z < 0: p.flip()
    uv = dial.data.uv_layers["UVMap"]
    for lp in dial.data.loops: v = dial.data.vertices[lp.vertex_index].co; uv.data[lp.index].uv = (v.x / (2 * DIAL) + 0.5, v.y / (2 * DIAL) + 0.5)
    apply_transform(dial)
    place = Matrix.Translation((WATCH["x"], WATCH["y"], DESK)) @ Matrix.Rotation(math.radians(WATCH["turn"]), 4, "Z")
    for o in (body, dial): o.data.transform(place)
    return body, dial


# --------------------------------------------------------------------- mug
MUG = (0.315, 0.415)


def mug():
    clay = material("ceramic", (0.80, 0.77, 0.71), 0.28, Coat_Weight=0.5, Coat_Roughness=0.08)
    inner = material("glaze", (0.80, 0.77, 0.71), 0.2)
    R, H = 0.0405, 0.092
    prof = [(0, 0), (0.028, 0), (0.0305, 0.0012), (0.0312, 0.004), (0.0365, 0.010), (0.0395, 0.018), (R, 0.030), (R, H - 0.004), (R - 0.0004, H - 0.0012), (R - 0.0018, H), (R - 0.0034, H - 0.0010), (R - 0.0040, H - 0.004), (R - 0.0040, 0.030), (R - 0.006, 0.016), (0.026, 0.008), (0, 0.007)]
    body = lathe("mug", prof, clay, (*MUG, DESK + 0.006))
    a = math.radians(-28); dirv = Vector((math.cos(a), math.sin(a), 0))
    pts = [dirv * (R - 0.002) + Vector((0, 0, 0.075)), dirv * (R + 0.017) + Vector((0, 0, 0.074)), dirv * (R + 0.026) + Vector((0, 0, 0.050)), dirv * (R + 0.016) + Vector((0, 0, 0.027)), dirv * (R - 0.003) + Vector((0, 0, 0.024))]
    handle = tube("handle", pts, 0.0052, clay); handle.data.transform(Matrix.Translation((*MUG, DESK + 0.006)))
    apply_transform(body)
    coffee = material("coffee", (0.045, 0.016, 0.006), 0.08)
    c = lathe("coffee", [(0, 0.0), (0.030, 0.0), (0.0355, 0.0004), (0.0364, 0.0012)], coffee, (*MUG, DESK + 0.006 + H - 0.012), 64)
    for p in c.data.polygons:
        if p.normal.z < 0: p.flip()
    uv = c.data.uv_layers["UVMap"]
    for lp in c.data.loops: v = c.data.vertices[lp.vertex_index].co; uv.data[lp.index].uv = (v.x / 0.073 + 0.5, v.y / 0.073 + 0.5)
    apply_transform(c)
    cork = material("cork", (0.16, 0.17, 0.19), 0.75)
    coaster = lathe("coaster", [(0, 0), (0.049, 0), (0.0505, 0.0012), (0.0505, 0.0048), (0.049, 0.006), (0, 0.006)], cork, (*MUG, DESK), 64); apply_transform(coaster)
    return [body, handle, coaster], c


# -------------------------------------------------------------------- room
def cloth(name, x0, x1, y, z0, z1, mat, folds, depth, seed):
    rng = np.random.default_rng(seed); nx, nz = folds * 14, 24
    ph = rng.uniform(0, 6.28, 4); me = bpy.data.meshes.new(name); verts = []; faces = []
    for j in range(nz + 1):
        v = j / nz
        for i in range(nx + 1):
            u = i / nx; w = u * folds * 2 * math.pi
            d = depth * (0.62 + 0.38 * v) * (math.sin(w + 0.5 * math.sin(w * 0.37 + ph[0]) + 0.35 * (1 - v) * math.sin(w * 0.21 + ph[1])) + 0.25 * math.sin(w * 2.1 + ph[2]))
            verts.append((x0 + (x1 - x0) * (u + 0.012 * math.sin(w * 0.5 + ph[3])), y + d, z0 + (z1 - z0) * v))
    for j in range(nz):
        for i in range(nx): a = j * (nx + 1) + i; faces.append((a, a + 1, a + nx + 2, a + nx + 1))
    me.from_pydata(verts, [], faces); o = link(name, me, mat); smooth(o, 180); box_uv(o, 0.3)
    return o


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    T = DL + "/textures"
    plaster = material("plaster", tex=T + "/white_plaster_02", scale=0.55, bump=0.35, tint=(0.86, 0.85, 0.83))
    walnut = material("walnut", tex=T + "/walnut_veneer", scale=0.9, bump=0.5, tint=(0.92, 0.86, 0.80))
    frame = material("frame", (0.028, 0.029, 0.032), 0.42, 0.3)
    stone = material("sill", tex=T + "/concrete_wall_003", scale=0.8, bump=0.4, tint=(1.0, 0.99, 0.97))
    steel = material("legs", (0.02, 0.02, 0.022), 0.45, 0.6)
    floor = material("floor", tex=DL + "/textures/oak_floor", scale=1 / 1.9, bump=0.6, tint=(1, 1, 1))
    white = material("ceiling", (0.82, 0.81, 0.79), 0.9)
    fixed = []

    # desk
    fixed.append(box("desk", -1.02, 1.02, 0.0, WALL - 0.02, DESK - 0.032, DESK, walnut, 0.004, 1.0, 4))
    for x in (-0.92, 0.92):
        fixed.append(box("leg", x - 0.025, x + 0.025, 0.08, 0.13, 0, DESK - 0.032, steel, 0.003)); fixed.append(box("leg", x - 0.025, x + 0.025, 0.66, 0.71, 0, DESK - 0.032, steel, 0.003))

    # window wall, with a deep reveal
    w = WIN; y0, y1 = WALL, WALL + 0.24; L, R, H = -2.4, 2.4, 2.75
    # under the window the wall stops below the sill, or the two tops would share one height and flicker
    for a in ((L, w["x0"], 0, H), (w["x1"], R, 0, H), (w["x0"], w["x1"], 0, w["z0"] - 0.028), (w["x0"], w["x1"], w["z1"], H)):
        fixed.append(box("wall", a[0], a[1], y0, y1, a[2], a[3], plaster))
    fixed.append(box("sill", w["x0"] - 0.03, w["x1"] + 0.03, WALL - 0.045, y1 - 0.06, w["z0"] - 0.028, w["z0"], stone, 0.004))
    # frame and sashes
    fy0, fy1 = y1 - 0.085, y1 - 0.02; fw = 0.045
    def frame_rect(name, x0, x1, z0, z1, t, ya, yb):
        return [box(name, x0, x1, ya, yb, z0, z0 + t, frame, 0.003), box(name, x0, x1, ya, yb, z1 - t, z1, frame, 0.003),
                box(name, x0, x0 + t, ya, yb, z0 + t, z1 - t, frame, 0.003), box(name, x1 - t, x1, ya, yb, z0 + t, z1 - t, frame, 0.003)]
    fixed += frame_rect("frame", w["x0"], w["x1"], w["z0"], w["z1"], fw, fy0, fy1)
    fixed.append(box("mullion", MULLION - 0.026, MULLION + 0.026, fy0, fy1, w["z0"] + fw, w["z1"] - fw, frame, 0.003))
    # the sash that opens is its own object, hinged on the right
    sash = frame_rect("sashpart", MULLION + 0.030, w["x1"] - fw - 0.004, w["z0"] + fw + 0.004, w["z1"] - fw - 0.004, 0.042, fy0 - 0.012, fy1 - 0.012)
    hx = MULLION + 0.051; hz = 1.36
    chrome = material("handle", (0.62, 0.62, 0.63), 0.25, 1.0)
    sash += [box("plate", hx - 0.011, hx + 0.011, fy0 - 0.019, fy0 - 0.012, hz - 0.05, hz + 0.05, chrome, 0.002), box("stem", hx - 0.006, hx + 0.006, fy0 - 0.036, fy0 - 0.016, hz - 0.006, hz + 0.006, chrome, 0.002)]
    sash = join("sash", sash)
    # the lever turns on its own, so a hand can open the window
    lever = box("lever", hx - 0.008, hx + 0.008, fy0 - 0.046, fy0 - 0.032, hz - 0.105, hz + 0.01, chrome, 0.004)
    bpy.context.scene["lever"] = [hx, fy0 - 0.026, hz]

    # the rest of the room, mostly for the light it bounces back
    fixed.append(box("floor", L, R, -3.4, WALL, -0.05, 0, floor, uv=1.0)); fixed.append(box("ceiling", L, R, -3.4, WALL, H, H + 0.05, white))
    paint = material("wallpaint", (0.80, 0.79, 0.76), 0.75)
    fixed.append(box("side", L - 0.05, L, -3.4, WALL, 0, H, paint)); fixed.append(box("side", R, R + 0.05, -3.4, WALL, 0, H, paint))
    # the back wall, round a real doorway to the kitchen
    for a in ((L, DOOR["x0"], 0, H), (DOOR["x1"], R, 0, H), (DOOR["x0"], DOOR["x1"], DOOR["top"], H)):
        fixed.append(box("back", a[0], a[1], -3.45, -3.4, a[2], a[3], paint))

    linen = material("linen", (0.78, 0.75, 0.70), 0.9, Transmission_Weight=0.0, Subsurface_Weight=0.0)
    n, l = linen.node_tree.nodes, linen.node_tree.links
    tr = n.new("ShaderNodeBsdfTranslucent"); tr.inputs[0].default_value = (0.80, 0.76, 0.70, 1); ms = n.new("ShaderNodeMixShader"); ms.inputs[0].default_value = 0.5
    l.new(n["Principled BSDF"].outputs[0], ms.inputs[1]); l.new(tr.outputs[0], ms.inputs[2]); l.new(ms.outputs[0], n["Material Output"].inputs[0])
    cur = [cloth("curtain", -1.62, -1.10, WALL - 0.085, 0.02, 2.56, linen, 8, 0.034, 3), cloth("curtain", 1.28, 1.80, WALL - 0.085, 0.02, 2.56, linen, 8, 0.034, 5)]
    fixed.append(tube("rail", [(-1.75, WALL - 0.085, 2.575), (0, WALL - 0.085, 2.575), (1.95, WALL - 0.085, 2.575)], 0.009, steel))

    laptop, display, corners = macbook()
    mugs, coffee = mug()
    watch_body, dial = watch()
    fixed += laptop + mugs + [watch_body]

    # notebook and pen
    cover = material("notebook", (0.055, 0.012, 0.022), 0.62); paper = material("paper", (0.82, 0.79, 0.72), 0.85)
    nb = [slab("cover", rounded(0.148, 0.210, 0.006), 0, 0.0022, cover, 0.0008), slab("pages", rounded(0.143, 0.205, 0.003), 0.0022, 0.0118, paper), slab("cover", rounded(0.148, 0.210, 0.006), 0.0118, 0.0142, cover, 0.0009), box("band", 0.050, 0.056, -0.1055, 0.1055, -0.0002, 0.0148, material("band", (0.01, 0.01, 0.012), 0.7), 0.0003)]
    nb = join("notebook", nb); nb.data.transform(Matrix.Translation((-0.43, 0.33, DESK)) @ Matrix.Rotation(math.radians(13), 4, "Z")); fixed.append(nb)
    ink = material("pen", (0.012, 0.013, 0.016), 0.22, 0.2, Coat_Weight=0.6); gold = material("brass", (0.83, 0.62, 0.30), 0.25, 1.0)
    p1 = lathe("pen", [(0, 0), (0.0006, 0.0005), (0.0026, 0.012), (0.0040, 0.020), (0.0046, 0.060), (0.0046, 0.130), (0.0040, 0.136), (0, 0.137)], ink, (0, 0, 0), 32); p2 = lathe("ring", [(0.0046, 0.074), (0.0050, 0.0745), (0.0050, 0.0775), (0.0046, 0.078)], gold, (0, 0, 0), 32); p3 = box("clip", -0.0010, 0.0010, 0.0046, 0.0062, 0.088, 0.131, gold, 0.0004)
    pen = join("pen", [p1, p2, p3]); pen.data.transform(Matrix.Translation((-0.435, 0.315, DESK + 0.0142 + 0.0052)) @ Matrix.Rotation(math.radians(38), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "Y") @ Matrix.Translation((0, 0, -0.068))); fixed.append(pen)
    # phone, face down beside the laptop
    ph = slab("phone", rounded(0.0715, 0.1466, 0.0105), 0, 0.0079, material("phone", (0.035, 0.038, 0.045), 0.3, 0.2), 0.002, 4); ph.data.transform(Matrix.Translation((0.475, 0.345, DESK)) @ Matrix.Rotation(math.radians(-9), 4, "Z")); fixed.append(ph)

    # a small pile of books under the plant
    z = DESK; books = []
    for i, (bw, bd, bh, col, turn) in enumerate(((0.232, 0.168, 0.031, (0.030, 0.052, 0.085), 4), (0.215, 0.150, 0.024, (0.42, 0.26, 0.055), -5), (0.205, 0.140, 0.019, (0.27, 0.045, 0.030), 9))):
        cm = material(f"cloth{i}", col, 0.78); t = 0.0024
        parts = [box("bk", -bw / 2, bw / 2, -bd / 2, bd / 2, 0, t, cm, 0.0007), box("bk", -bw / 2, bw / 2, -bd / 2, bd / 2, bh - t, bh, cm, 0.0007), box("bk", -bw / 2, bw / 2, -bd / 2, -bd / 2 + t, 0, bh, cm, 0.0009), box("bk", -bw / 2 + 0.003, bw / 2 - 0.003, -bd / 2 + t, bd / 2 - 0.004, t, bh - t, paper)]
        o = join(f"book{i}", parts); o.data.transform(Matrix.Translation((-0.60, 0.655, z)) @ Matrix.Rotation(math.radians(turn), 4, "Z")); books.append(o); z += bh
    fixed += books
    props = [prop("potted_plant_04", (-0.59, 0.655, z), 40, 0.21, "plant"), prop("desk_lamp_arm_01", (*LAMP, DESK - 0.012), LAMP_TURN, 0.60, "lamp")]
    # the charger's cable leaves by the left, where it always tangles
    cable = material("cable", (0.80, 0.80, 0.79), 0.45)
    side = Matrix.Translation((LAPTOP["x"], LAPTOP["y"], DESK)) @ Matrix.Rotation(math.radians(LAPTOP["turn"]), 4, "Z"); p0 = side @ Vector((-0.186, 0.092, 0.0075))
    fixed.append(tube("cable", [tuple(p0), (p0.x - 0.03, p0.y + 0.004, DESK + 0.0035), (-0.330, 0.455, DESK + 0.0024), (-0.375, 0.520, DESK + 0.0024), (-0.335, 0.585, DESK + 0.0024), (-0.275, 0.560, DESK + 0.0062), (-0.300, 0.500, DESK + 0.0024), (-0.385, 0.480, DESK + 0.0062), (-0.450, 0.560, DESK + 0.0024), (-0.470, 0.700, DESK + 0.0024), (-0.455, 0.850, DESK + 0.0024)], 0.0021, cable, res=16))
    plug = slab("plug", rounded(0.017, 0.0065, 0.003), 0, 0.0052, material("plug", (0.62, 0.63, 0.65), 0.35, 1.0), 0.0008); plug.data.transform(side @ Matrix.Translation((-0.187, 0.092, 0.0048))); fixed.append(plug)
    # earphones in their case
    case = material("case", (0.86, 0.86, 0.85), 0.16, Coat_Weight=0.4); cs = slab("case", rounded(0.061, 0.046, 0.0205, 14), 0, 0.0215, case, 0.0088, 6); cs.data.transform(Matrix.Translation((0.395, 0.205, DESK)) @ Matrix.Rotation(math.radians(24), 4, "Z")); fixed.append(cs)
    bpy.context.scene["corners"] = [list(c) for c in corners]
    import furniture
    furnished, plants = furniture.build()
    # the door's leaf turns, so it is not merged with the room
    leaf = next(o for o in furnished if o.name == "doorleaf"); furnished.remove(leaf)
    # the kitchen is behind the back wall now: nothing of the bedroom may poke through it
    for o in plants:
        bm = bmesh.new(); bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if any(v.co.y < -3.395 for v in f.verts)], context="FACES"); bm.to_mesh(o.data); bm.free()
    if os.environ.get("DOOR"):  # for a preview: open it this many degrees
        hx, hy = DOOR["hinge"]
        leaf.data.transform(Matrix.Translation((hx, hy, 0)) @ Matrix.Rotation(math.radians(-float(os.environ["DOOR"])), 4, "Z") @ Matrix.Translation((-hx, -hy, 0)))
    import house
    kitchen = house.build()
    return dict(fixed=fixed, sash=sash, lever=lever, curtains=cur, dial=dial, coffee=coffee, display=display, corners=corners, props=props, room=furnished, plants=plants,
                leaf=leaf, house=kitchen["fixed"], carafe=kitchen["carafe"], houseplants=kitchen["plants"])


VIEWS = {
    "desk": CAMERA,
    # coming home: just inside the window, looking into the room
    "home": dict(at=(0.9, 0.35, 1.6), to=(0.9, -3.0, 1.25), fov=58),
    "bed": dict(at=(1.6, -0.3, 1.5), to=(-1.2, -2.6, 0.7), fov=60),
    "back": dict(at=(-1.6, -2.4, 1.55), to=(0.4, 0.86, 1.1), fov=62),
    # from the bedroom, through the doorway (render with DOOR=90 to open it)
    "door": dict(at=(1.5, -2.2, 1.6), to=(1.6, -7.0, 1.15), fov=60),
    # in the kitchen: the counter, the coffee maker, the table, and back to the door
    "kitchen": dict(at=(1.15, -4.35, 1.62), to=(1.75, -7.4, 1.0), fov=62),
    "coffee": dict(at=(1.62, -6.05, 1.42), to=(1.85, -7.2, 1.02), fov=50),
    "table": dict(at=(2.9, -6.3, 1.6), to=(0.3, -4.0, 0.85), fov=64),
}


def camera(view="desk"):
    s = bpy.context.scene; c = bpy.data.cameras.new("cam"); o = bpy.data.objects.new("cam", c); s.collection.objects.link(o)
    v = VIEWS[view]; at, to = Vector(v["at"]), Vector(v["to"])
    o.matrix_world = Matrix.Translation(at) @ (to - at).to_track_quat("-Z", "Y").to_matrix().to_4x4()
    c.sensor_fit = "VERTICAL"; c.angle = math.radians(v["fov"]); c.clip_start = 0.01; s.camera = o


def cycles(samples, denoise=True):
    s = bpy.context.scene; s.render.engine = "CYCLES"
    p = bpy.context.preferences.addons["cycles"].preferences; p.compute_device_type = "METAL"; p.get_devices()
    for d in p.devices: d.use = d.type == "METAL"
    s.cycles.device = "GPU"; s.cycles.samples = samples; s.cycles.use_denoising = denoise; s.cycles.max_bounces = 10; s.cycles.diffuse_bounces = 6
    s.cycles.sample_clamp_indirect = 6; s.view_settings.view_transform = "AgX"


def light(state):
    """One light at a time; the page mixes them, each in the colour of the moment.

    sky     an even white sky through the window, with the city below it at a third
    sun     sunlight falling in (the page draws the sunbeam itself, this is for its bounce)
    lamp    the desk lamp, and a faint glow from the rest of the room
    screen  the MacBook's display, white
    preview a little of everything
    The kitchen behind the back door has no window: its lights are on in sky and lamp (house.light).
    """
    s = bpy.context.scene; every = state == "preview"
    kitchen = state in ("sky", "lamp") or every  # an inner room: its lights are on whenever anyone is in it
    for o in [o for o in s.objects if o.type == "LIGHT"]: bpy.data.objects.remove(o)
    for m in bpy.data.materials:  # the bulb only shines when the lamp is on
        b = m.node_tree and m.node_tree.nodes.get("Principled BSDF")
        if b: b.inputs["Emission Strength"].default_value = m.get("glow", 1.0) if (state == "lamp" and m.name.startswith("desk_lamp")) or (kitchen and m.name.startswith("kitchenglow")) else 0.0
    w = bpy.data.worlds.new(state); s.world = w; w.use_nodes = True; n, l = w.node_tree.nodes, w.node_tree.links; bg = n["Background"]
    if state == "sky" or every:
        t = n.new("ShaderNodeTexCoord"); x = n.new("ShaderNodeSeparateXYZ"); r = n.new("ShaderNodeMapRange"); r.inputs[1].default_value = -0.02; r.inputs[2].default_value = 0.05; r.inputs[3].default_value = 0.33; r.inputs[4].default_value = 1
        l.new(t.outputs["Generated"], x.inputs[0]); l.new(x.outputs[2], r.inputs[0]); l.new(r.outputs[0], bg.inputs[1]); bg.inputs[0].default_value = (1, 1, 1, 1)
        # a portal so the light finds its way in
        a = bpy.data.lights.new("portal", "AREA"); a.shape = "RECTANGLE"; a.size = WIN["x1"] - WIN["x0"]; a.size_y = WIN["z1"] - WIN["z0"]; a.cycles.is_portal = True
        o = bpy.data.objects.new("portal", a); s.collection.objects.link(o); o.matrix_world = Matrix.Translation(((WIN["x0"] + WIN["x1"]) / 2, WALL + 0.26, (WIN["z0"] + WIN["z1"]) / 2)) @ Matrix.Rotation(math.radians(90), 4, "X").inverted()
    else: bg.inputs[1].default_value = 0
    if state == "sun" or every:
        su = bpy.data.lights.new("sun", "SUN"); su.energy = math.pi; su.angle = math.radians(0.6); o = bpy.data.objects.new("sun", su); s.collection.objects.link(o)
        o.matrix_world = Vector(SUN_DAY).to_track_quat("Z", "Y").to_matrix().to_4x4()
    if state == "lamp":
        la = bpy.data.lights.new("bulb", "SPOT"); la.energy = 26; la.color = (1.0, 0.66, 0.36); la.spot_size = math.radians(118); la.spot_blend = 0.5; la.shadow_soft_size = 0.03
        o = bpy.data.objects.new("bulb", la); s.collection.objects.link(o); o.matrix_world = Matrix.Translation(LAMP_HEAD) @ Vector(LAMP_AIM).to_track_quat("-Z", "Y").to_matrix().to_4x4()
        import furniture
        for name, power, size in (("left", 9, 0.03), ("right", 9, 0.03), ("floor", 16, 0.04), ("lantern", 32, 0.08)):
            g = bpy.data.lights.new(name, "POINT"); g.energy = power; g.color = (1.0, 0.68, 0.40); g.shadow_soft_size = size
            o = bpy.data.objects.new(name, g); s.collection.objects.link(o); o.location = furniture.LAMPS[name]
    if kitchen:
        import house
        house.light(s)
    if state == "screen":
        c = [Vector(p) for p in s["corners"]]; mid = sum(c, Vector()) / 4; right = (c[1] - c[0]).normalized(); up = (c[0] - c[3]).normalized(); out = right.cross(up)
        a = bpy.data.lights.new("display", "AREA"); a.shape = "RECTANGLE"; a.size, a.size_y = DISPLAY; a.energy = 4; a.spread = math.radians(150)
        o = bpy.data.objects.new("display-light", a); s.collection.objects.link(o); o.matrix_world = Matrix.Translation(mid + out * 0.0012) @ Matrix((right, up, out)).transposed().to_4x4()


SUN_DAY = (0.30, 0.80, 0.52)  # direction towards the sun for the bounce, in room axes
LAMP, LAMP_TURN = (0.66, 0.645), 92


def _lamp(p, turn):  # measured with the lamp at (0.57, 0.66), turned 35
    return Matrix.Translation((*LAMP, 0)) @ Matrix.Rotation(math.radians(LAMP_TURN - 35), 4, "Z") @ Vector((p[0] - 0.57, p[1] - 0.66, p[2])) if turn == 0 else Matrix.Rotation(math.radians(LAMP_TURN - 35), 4, "Z") @ Vector(p)


LAMP_HEAD = _lamp((0.500, 0.7705, 1.236), 0)  # the bulb, inside the shade
LAMP_AIM = _lamp((-0.436, 0.190, -0.880), 1)


def render(path, w=1440, h=900):
    s = bpy.context.scene; s.view_settings.exposure = 1.2; s.render.resolution_x, s.render.resolution_y = w, h; s.render.filepath = path; s.render.image_settings.file_format = "JPEG"; s.render.image_settings.quality = 92
    bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "preview"
    parts = build(); camera(os.environ.get("VIEW", "desk"))
    print("display corners", parts["corners"])
    if mode == "preview":
        cycles(int(os.environ.get('SPP', 24)))
        for st in sys.argv[2:] or ["preview"]:
            light(st); render(f"{OUT}/preview_{os.environ.get('VIEW', 'desk')}_{st}.jpg", 960, 600)
