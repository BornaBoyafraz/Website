"""The rest of the room: a bed, a chair at the desk, an armchair, a bookcase, lamps, a rug.

Called from room.build. Same axes as there: x right, y towards the window, z up;
the back wall is at y = BACK, the side walls at x = +-SIDE.
"""
import math

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

import room
from room import DL, box, join, lathe, material, prop, slab, smooth, box_uv, link, rounded, tube

BACK, SIDE, HIGH = -3.4, 2.4, 2.75
T = DL + "/textures"

# where things stand, for the lights and for anyone who needs to know
BED = dict(x0=-1.88, x1=-0.22, y0=-3.31, y1=-1.24)
CHAIR = dict(x=0.05, y=-0.56, turn=-7)
LAMPS = dict(left=(-2.225, -3.21, 0.92), right=(-0.01, -3.21, 0.92), floor=(2.17, -0.33, 1.38), lantern=(-0.45, -1.85, 2.2))


def at(o, x, y, z=0.0, turn=0.0, tilt=0.0, roll=0.0):
    """Move a part built round the origin into place (in its mesh, so the bake sees it there)."""
    o.data.transform(Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X") @ Matrix.Rotation(math.radians(roll), 4, "Y"))
    return o


def spun(name, profile, mat, n=48):
    o = lathe(name, profile, mat, (0, 0, 0), n)
    room.apply_transform(o)
    return o


def surface(name, point, nu, nv, mat, thick=0.0, uv=0.3, closed_u=False):
    """A grid through point(u, v) (both 0..1), thickened inwards by `thick`."""
    me = bpy.data.meshes.new(name)
    cols = nu if closed_u else nu + 1
    verts = [point(i / nu, j / nv) for j in range(nv + 1) for i in range(cols)]
    faces = []
    for j in range(nv):
        for i in range(nu):
            a = j * cols + i
            b = j * cols + (i + 1) % cols
            faces.append((a, b, b + cols, a + cols))
    me.from_pydata([tuple(v) for v in verts], [], faces)
    o = link(name, me, mat)
    if thick:
        m = o.modifiers.new("thick", "SOLIDIFY"); m.thickness = thick; m.offset = -1; m.use_even_offset = True
        room.apply(o)
    smooth(o, 180)
    box_uv(o, uv)
    return o


def paint(name, color, rough=0.5, **k):
    return material(name, color, rough, **k)


def cloth(name, file, tint, scale, bump=1.0, **extra):
    return material(name, tex=f"{T}/{file}", scale=scale, bump=bump, tint=tint, **extra)


def shade_material(name, color):
    """Linen or paper that the light inside shows through."""
    m = material(name, color, 0.9)
    n, l = m.node_tree.nodes, m.node_tree.links
    tr = n.new("ShaderNodeBsdfTranslucent"); tr.inputs[0].default_value = (*color, 1)
    ms = n.new("ShaderNodeMixShader"); ms.inputs[0].default_value = 0.55
    l.new(n["Principled BSDF"].outputs[0], ms.inputs[1]); l.new(tr.outputs[0], ms.inputs[2]); l.new(ms.outputs[0], n["Material Output"].inputs[0])
    return m


# ------------------------------------------------------------------------ the bed
def drape(t, half, r, flare):
    """Across a bed from its middle: flat, over the edge with radius r, then down. (out, down)"""
    flat = half - r
    if t <= flat:
        return t, 0.0
    a = t - flat
    q = r * math.pi / 2
    if a <= q:
        p = a / r
        return flat + r * math.sin(p), r * (1 - math.cos(p))
    d = a - q
    return half + flare * d ** 1.35, r + d


def bed(mats):
    b = BED; mid = (b["x0"] + b["x1"]) / 2
    parts = []
    parts.append(box("plinth", b["x0"] + 0.09, b["x1"] - 0.09, b["y0"] + 0.06, b["y1"] - 0.1, 0, 0.11, mats["shadow"], 0.004))
    parts.append(box("bedframe", b["x0"], b["x1"], b["y0"], b["y1"], 0.11, 0.30, mats["oak"], 0.01, 1.0, 3))
    # the headboard: five upholstered channels standing on a rail
    parts.append(box("bedframe", b["x0"] - 0.03, b["x1"] + 0.03, BACK, b["y0"], 0.11, 0.29, mats["oak"], 0.008))
    w = (b["x1"] - b["x0"] + 0.06) / 5
    for i in range(5):
        x = b["x0"] - 0.03 + i * w
        parts.append(box("headboard", x + 0.004, x + w - 0.004, BACK + 0.002, b["y0"] + 0.005, 0.28, 1.13, mats["oatmeal"], 0.05, 1.0, 4))
    mattress = box("mattress", b["x0"] + 0.05, b["x1"] - 0.05, b["y0"] + 0.02, b["y1"] - 0.03, 0.30, 0.54, mats["sheet"], 0.04, 0.4, 3)
    plinth = parts[0]
    frames = [p for p in parts if p.name.startswith("bedframe")]
    channels = [p for p in parts if p.name.startswith("headboard")]
    frame = join("bedframe", frames)
    heads = join("headboard", channels)

    # the duvet, folded back at the head, hanging over the sides and the foot
    rng = np.random.default_rng(11)
    ph = rng.uniform(0, 6.28, 8)
    top = 0.585; fold = -2.62; half = 0.86; foot = b["y1"] + 0.035 - fold
    def duvet_at(s, v, lift=0.0, wider=0.0, hang=0.2, flare=0.10):
        across = half + wider; length = foot + wider
        ox, dx = drape(abs(s) * (across + hang + 0.12), across, 0.07, flare)
        oy, dy = drape(v * (length + hang + 0.12), length, 0.07, flare)
        x = mid + math.copysign(ox, s); y = fold + oy
        z = top + lift - dx - dy
        # puffed up in the middle, settled near the edges, folds where it hangs
        z += 0.012 * math.sin(x * 4.1 + ph[0]) * math.sin(y * 3.3 + ph[1]) + 0.006 * math.sin(x * 9 + y * 7 + ph[2])
        hangs = max(0.0, dx - 0.07) + max(0.0, dy - 0.07)
        sway = 0.022 * min(1.0, hangs / 0.12) * math.sin((y if dx > dy else x) * 21 + ph[3] + 2.4 * math.sin((y if dx > dy else x) * 5 + ph[4]))
        if dx > dy: x += math.copysign(sway, s)
        else: y += sway
        return Vector((x, y, max(0.008, z)))
    duvet = surface("duvet", lambda u, v: duvet_at(u * 2 - 1, v), 56, 44, mats["duvet"], 0.026, 0.35)
    # the turned-back top
    turn_back = surface("duvet", lambda u, v: duvet_at(u * 2 - 1, v * 0.27 / (foot + 0.32), 0.024 - 0.022 * max(0.0, 1 - v * 7) ** 2, 0.01, 0.17), 56, 10, mats["duvet"], 0.012, 0.35)
    duvet = join("duvet", [duvet, turn_back])
    # a knitted throw across the foot
    v0, v1 = (b["y1"] - 0.62 - fold) / (foot + 0.32), (b["y1"] - 0.2 - fold) / (foot + 0.32)
    throw = surface("throw", lambda u, v: duvet_at(u * 2 - 1, v0 + (v1 - v0) * v, 0.016, 0.03, 0.27, 0.16), 56, 12, mats["knit"], 0.014, 0.29)

    # pillows: two to sleep on, two to look at
    pillows = []
    for i, (x, w, d, t, mat, z, y, tilt, turn, seed) in enumerate((
        (mid - 0.40, 0.70, 0.48, 0.17, mats["sheet"], 0.76, b["y0"] + 0.17, -63, 3, 1),
        (mid + 0.40, 0.70, 0.48, 0.17, mats["sheet"], 0.76, b["y0"] + 0.17, -61, -4, 2),
        (mid - 0.24, 0.46, 0.46, 0.15, mats["mustard"], 0.74, b["y0"] + 0.36, -52, 9, 3),
        (mid + 0.27, 0.46, 0.46, 0.15, mats["sage"], 0.73, b["y0"] + 0.37, -55, -7, 4),
    )):
        pillows.append(at(pillow("pillow", w, d, t, mat, seed), x, y, z, turn, tilt))
    return [plinth, frame, heads, mattress, duvet, throw] + pillows


def pillow(name, w, d, t, mat, seed, n=22):
    """A stuffed case: flat at its seam, full in the middle, its corners poking out."""
    rng = np.random.default_rng(seed); ph = rng.uniform(0, 6.28, 4)
    me = bpy.data.meshes.new(name); bm = bmesh.new()
    def p(u, v, side):
        f = (1 - abs(u) ** 3.2) ** 0.55 * (1 - abs(v) ** 3.2) ** 0.55
        pinch = 1 - 0.07 * (1 - abs(v) ** 2) * abs(u) ** 4 - 0.0 * u
        pinchv = 1 - 0.07 * (1 - abs(u) ** 2) * abs(v) ** 4
        z = side * t / 2 * f * (1 + 0.08 * math.sin(u * 2.3 + ph[0]) * math.sin(v * 1.9 + ph[1]))
        return (u * w / 2 * pinch, v * d / 2 * pinchv, z + 0.01 * f * math.sin(u * 3 + v * 2 + ph[2]))
    grid = {}
    for side in (1, -1):
        for j in range(n + 1):
            for i in range(n + 1):
                u, v = i / n * 2 - 1, j / n * 2 - 1
                edge = i in (0, n) or j in (0, n)
                key = (i, j, 0 if edge else side)
                if key not in grid:
                    grid[key] = bm.verts.new(p(u, v, side))
        for j in range(n):
            for i in range(n):
                q = [grid[(a, c, 0 if a in (0, n) or c in (0, n) else side)] for a, c in ((i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1))]
                bm.faces.new(q if side > 0 else q[::-1])
    bm.normal_update(); bm.to_mesh(me); bm.free()
    o = link(name, me, mat); smooth(o, 70); box_uv(o, 0.3)
    return o


# --------------------------------------------------------------- the desk chair
def chair(mats):
    alu, black, seat = mats["alu"], mats["plastic"], mats["charcoal"]
    parts = [spun("chairbase", [(0, 0.085), (0.05, 0.085), (0.055, 0.105), (0.045, 0.15), (0, 0.15)], black, 32)]
    for k in range(5):
        a = k * 72 + 18
        leg = slab("chairleg", [(0.035, -0.024), (0.30, -0.015), (0.315, 0), (0.30, 0.015), (0.035, 0.024)], 0.085, 0.112, alu, 0.007, 3)
        leg.data.transform(Matrix.Rotation(math.radians(a), 4, "Z")); parts.append(leg)
        c, s = math.cos(math.radians(a)), math.sin(math.radians(a))
        parts.append(at(box("chairleg", -0.012, 0.012, -0.012, 0.012, 0.05, 0.09, black, 0.004), 0.30 * c, 0.30 * s))
        for side in (-1, 1):
            wheel = spun("caster", [(0, -0.006), (0.022, -0.006), (0.025, -0.003), (0.025, 0.003), (0.022, 0.006), (0, 0.006)], black, 24)
            wheel.data.transform(Matrix.Translation((0.30 * c + side * 0.009 * -s, 0.30 * s + side * 0.009 * c, 0.025)) @ Matrix.Rotation(math.radians(a), 4, "Z") @ Matrix.Rotation(math.radians(90), 4, "X"))
            parts.append(wheel)
    parts.append(spun("chairlift", [(0, 0.14), (0.029, 0.14), (0.029, 0.31), (0.022, 0.32), (0, 0.32)], black, 32))
    parts.append(spun("chairpiston", [(0, 0.31), (0.017, 0.31), (0.017, 0.42), (0, 0.42)], alu, 24))
    parts.append(box("chairmech", -0.13, 0.13, -0.16, 0.14, 0.40, 0.45, black, 0.012))
    cushion = slab("chairseat", rounded(0.50, 0.48, 0.07), 0.45, 0.535, seat, 0.032, 4)
    cushion.data.transform(Matrix.Translation((0, 0.01, 0.49)) @ Matrix.Rotation(math.radians(3), 4, "X") @ Matrix.Translation((0, 0, -0.49)))
    parts.append(cushion)
    # the back: a pad bent round the sitter, on a spine from under the seat
    R = 0.62
    back = slab("chairback", rounded(0.47, 0.56, 0.08), 0, 0.055, seat, 0.025, 4)
    me = back.data
    for v in me.vertices:
        x, h, depth = v.co.x, v.co.y, v.co.z
        r = R - depth; a = x / R
        v.co = Vector((r * math.sin(a), R - r * math.cos(a), h))
    me.flip_normals()  # (the bend swaps two axes, which turns the pad inside out: it baked, and showed, pure black)
    back.data.transform(Matrix.Translation((0, -0.27, 0.89)) @ Matrix.Rotation(math.radians(9), 4, "X"))
    parts.append(back)
    parts.append(tube("chairspine", [(0, -0.12, 0.42), (0, -0.25, 0.46), (0, -0.317, 0.58), (0, -0.317, 0.70)], 0.022, black, flat=0.55))
    for side in (-1, 1):
        parts.append(tube("chairarm", [(side * 0.12, 0.0, 0.42), (side * 0.25, 0.0, 0.43), (side * 0.27, 0.0, 0.50), (side * 0.27, 0.0, 0.66)], 0.016, black))
        pad = slab("chairpad", rounded(0.075, 0.25, 0.03), 0.665, 0.695, black, 0.012, 3)
        pad.data.transform(Matrix.Translation((side * 0.27, 0.02, 0))); parts.append(pad)
    groups = [[p for p in parts if p.data.materials[0] == m] for m in (alu, black, seat)]
    metal, plastic, fabric = (join(n, g) for n, g in zip(("chairmetal", "chairplastic", "chairfabric"), groups))
    for o in (metal, plastic, fabric):
        at(o, CHAIR["x"], CHAIR["y"], 0, CHAIR["turn"])
    return [metal, plastic, fabric]


# ------------------------------------------------------------ bedside tables
def nightstand(mats, x, y, lamp_glaze, things):
    w, d, h = 0.42, 0.38, 0.56
    parts = [box("nightstand", x - w / 2, x + w / 2, y - d / 2, y + d / 2, 0.17, h, mats["oak"], 0.007, 1.0, 3),
             box("nightstand", x - w / 2 + 0.025, x + w / 2 - 0.025, y + d / 2, y + d / 2 + 0.006, 0.36, h - 0.03, mats["oak"], 0.003)]
    for sx in (-1, 1):
        for sy in (-1, 1):
            leg = spun("nightstand", [(0, 0), (0.011, 0), (0.017, 0.17), (0, 0.17)], mats["oak"], 16)
            leg.data.transform(Matrix.Translation((x + sx * (w / 2 - 0.045), y + sy * (d / 2 - 0.045), 0)) @ Matrix.Rotation(math.radians(-6 * sx), 4, "Y") @ Matrix.Rotation(math.radians(6 * sy), 4, "X"))
            parts.append(leg)
    stand = join("nightstand", parts)
    knob = spun("knob", [(0, 0), (0.009, 0), (0.011, 0.008), (0.0, 0.013)], mats["brass"], 20)
    knob.data.transform(Matrix.Translation((x, y + d / 2 + 0.006, 0.455)) @ Matrix.Rotation(math.radians(-90), 4, "X"))
    out = [stand, knob]
    # a lamp: a glazed gourd, a brass stem and a linen drum
    base = spun("lampbase", [(0, 0), (0.05, 0), (0.066, 0.02), (0.079, 0.08), (0.075, 0.14), (0.055, 0.20), (0.028, 0.25), (0.016, 0.28), (0, 0.285)], lamp_glaze, 48)
    stem = spun("lampstem", [(0, 0.28), (0.007, 0.28), (0.007, 0.39), (0, 0.39)], mats["brass"], 16)
    shade = spun("shade", [(0.155, 0.30), (0.150, 0.32), (0.135, 0.49), (0.132, 0.50)], mats["shade"], 64)
    for o in (base, stem, shade): o.data.transform(Matrix.Translation((x - 0.06, y - 0.02, h)))
    out += [base, stem, shade]
    return out + things(x, y, h)


# ------------------------------------------------------------------ bookcase
PALETTE = [(0.09, 0.12, 0.20), (0.42, 0.11, 0.07), (0.78, 0.74, 0.64), (0.28, 0.31, 0.19), (0.04, 0.04, 0.045), (0.70, 0.53, 0.17), (0.38, 0.38, 0.40), (0.28, 0.06, 0.09), (0.13, 0.30, 0.33), (0.84, 0.83, 0.79), (0.55, 0.36, 0.25)]


def bookcase(mats, books):
    x0, x1, y0, y1 = 2.05, SIDE - 0.005, -2.97, -1.77
    oak = mats["oak"]; t = 0.022
    parts = [box("bookcase", x0, x1, y0, y0 + t, 0, 2.0, oak, 0.004), box("bookcase", x0, x1, y1 - t, y1, 0, 2.0, oak, 0.004),
             box("bookcase", x0, x1, y0, y1, 2.0 - t, 2.0, oak, 0.004), box("bookcase", x0 + 0.02, x1, y0 + t, y1 - t, 0, 0.09, mats["shadow"], 0.002),
             box("bookcase", x1 - 0.012, x1, y0 + t, y1 - t, 0.09, 2.0 - t, oak)]
    shelves = [0.09, 0.47, 0.85, 1.23, 1.61]
    for z in shelves:
        parts.append(box("bookcase", x0, x1 - 0.012, y0 + t, y1 - t, z, z + t, oak, 0.003))
    frame = join("bookcase", parts)
    rng = np.random.default_rng(21)
    out = [frame]
    # what stands on each shelf: runs of books, and a few things between them
    plan = [[("books", 0.70), ("boxes", 0.40)], [("books", 0.48), ("vase", 0.22), ("books", 0.36)], [("lie", 0.30), ("plant", 0.30), ("books", 0.50)], [("books", 0.62), ("frame", 0.20), ("lie", 0.28)], [("books", 0.40), ("jug", 0.30), ("books", 0.36)]]
    for z, row in zip(shelves, plan):
        y = y0 + t + 0.012; floor = z + t; room_up = 0.36
        for kind, width in row:
            if kind == "books":
                end = y + width
                while y < end - 0.02:
                    th = float(rng.uniform(0.018, 0.048)); tall = float(rng.uniform(0.19, min(0.31, room_up - 0.03))); deep = float(rng.uniform(0.14, 0.22))
                    if y + th > end: break
                    k = int(rng.integers(0, len(PALETTE)))
                    bk = box(f"book{k}", x0 + 0.01 + rng.uniform(0, 0.015), x0 + 0.01 + deep, y, y + th, floor, floor + tall, books[k], 0.0015, 1.0, 1)
                    out.append(bk); y += th + float(rng.uniform(0, 0.004))
                # the last one leans on its neighbour
                lean = out[-1]; lean.data.transform(Matrix.Translation((0, y, floor)) @ Matrix.Rotation(math.radians(-9), 4, "X") @ Matrix.Translation((0, -y, -floor)))
                y += 0.05
            elif kind == "lie":
                zz = floor
                for i in range(int(rng.integers(3, 5))):
                    th = float(rng.uniform(0.022, 0.04)); k = int(rng.integers(0, len(PALETTE)))
                    bk = box(f"book{k}", x0 + 0.02, x0 + 0.02 + rng.uniform(0.15, 0.21), y, y + rng.uniform(0.20, 0.25), zz, zz + th, books[k], 0.0015, 1.0, 1)
                    bk.data.transform(Matrix.Translation((x0 + 0.1, y + 0.11, 0)) @ Matrix.Rotation(math.radians(rng.uniform(-6, 6)), 4, "Z") @ Matrix.Translation((-x0 - 0.1, -y - 0.11, 0)))
                    out.append(bk); zz += th
                y += width
            elif kind == "boxes":
                for i in range(2):
                    out.append(box("basket", x0 + 0.03, x1 - 0.03, y + 0.01, y + 0.18, floor, floor + 0.25, mats["basket"], 0.012, 0.25))
                    y += 0.2
            elif kind == "vase":
                v = spun("vase", [(0, 0), (0.045, 0), (0.06, 0.04), (0.066, 0.09), (0.05, 0.15), (0.028, 0.19), (0.03, 0.21), (0.024, 0.212), (0, 0.17)], mats["stoneware"], 48)
                v.data.transform(Matrix.Translation((x0 + 0.13, y + width / 2, floor))); out.append(v); y += width
            elif kind == "jug":
                v = spun("vase", [(0, 0), (0.06, 0), (0.07, 0.05), (0.072, 0.12), (0.055, 0.2), (0.05, 0.25), (0.056, 0.26), (0, 0.22)], mats["glaze"], 48)
                v.data.transform(Matrix.Translation((x0 + 0.14, y + width / 2, floor))); out.append(v); y += width
            elif kind == "frame":
                f = box("photoframe", x0 + 0.06, x0 + 0.075, y, y + 0.16, floor, floor + 0.21, mats["black"], 0.003)
                f.data.transform(Matrix.Translation((x0 + 0.07, 0, floor)) @ Matrix.Rotation(math.radians(12), 4, "Y") @ Matrix.Translation((-x0 - 0.07, 0, -floor)))
                out.append(f)
                pic = picture("photo", f"{T}/print_shapes/diff.jpg", (x0 + 0.0595, y + 0.025, floor + 0.035), (0, 0.11, 0), (0, 0, 0.14), (-1, 0, 0))
                pic.data.transform(Matrix.Translation((x0 + 0.07, 0, floor)) @ Matrix.Rotation(math.radians(12), 4, "Y") @ Matrix.Translation((-x0 - 0.07, 0, -floor)))
                out.append(pic); y += width
            elif kind == "plant":
                out.append(prop("potted_plant_04", (x0 + 0.15, y + width / 2, floor), 70, 0.26, "shelfplant")); y += width
    return out


def picture(name, file, corner, along, up, facing):
    """A flat picture: `corner` is its bottom left, seen from the side it faces."""
    m = bpy.data.materials.get(name) or material(name, (1, 1, 1), 0.6)
    if not m.node_tree.nodes.get("PIC"):
        n, l = m.node_tree.nodes, m.node_tree.links
        t = n.new("ShaderNodeTexImage"); t.name = "PIC"; t.image = room.image(file)
        uvn = n.new("ShaderNodeUVMap"); uvn.uv_map = "UVMap"; l.new(uvn.outputs[0], t.inputs[0]); l.new(t.outputs[0], n["Principled BSDF"].inputs["Base Color"])
    c, a, u = Vector(corner), Vector(along), Vector(up)
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(c), tuple(c + a), tuple(c + a + u), tuple(c + u)], [], [(0, 1, 2, 3)])
    o = link(name, me, m)
    if me.polygons[0].normal.dot(Vector(facing)) < 0: me.polygons[0].flip()
    uv = me.uv_layers.new(name="UVMap")
    for lp in me.loops:
        uv.data[lp.index].uv = [(0, 0), (1, 0), (1, 1), (0, 1)][lp.vertex_index]
    return o


# ------------------------------------------------------------------- armchair
def armchair(mats):
    oak, fab = mats["oak"], mats["forest"]
    p = []
    for sx in (-1, 1):
        x = sx * 0.345
        p.append(box("armframe", x - 0.022, x + 0.022, 0.29, 0.335, 0, 0.58, oak, 0.006))
        p.append(box("armframe", x - 0.022, x + 0.022, -0.38, -0.335, 0, 0.62, oak, 0.006))
        p.append(box("armframe", x - 0.036, x + 0.036, -0.40, 0.37, 0.58, 0.612, oak, 0.01))
        p.append(box("armframe", x - 0.018, x + 0.018, -0.34, 0.30, 0.19, 0.235, oak, 0.005))
    p.append(box("armframe", -0.33, 0.33, 0.295, 0.33, 0.2, 0.26, oak, 0.005))
    p.append(box("armframe", -0.33, 0.33, -0.375, -0.34, 0.2, 0.26, oak, 0.005))
    p.append(box("armframe", -0.33, 0.33, -0.39, -0.35, 0.50, 0.58, oak, 0.006))
    frame = join("armframe", p)
    seat = box("armseat", -0.325, 0.325, -0.31, 0.345, 0.25, 0.41, fab, 0.045, 0.3, 4)
    back = box("armseat", -0.325, 0.325, -0.36, -0.22, 0.38, 0.88, fab, 0.045, 0.3, 4)
    back.data.transform(Matrix.Translation((0, -0.30, 0.40)) @ Matrix.Rotation(math.radians(13), 4, "X") @ Matrix.Translation((0, 0.30, -0.40)))
    cushions = join("armseat", [seat, back])
    for o in (frame, cushions):
        at(o, 1.96, -1.06, 0, 90)
    return [frame, cushions]


# ------------------------------------------------------------- floor lamp etc.
def floor_lamp(mats):
    x, y, _ = LAMPS["floor"]
    out = []
    for k in range(3):
        a = math.radians(k * 120 + 30)
        out.append(tube("floorlamp", [(x + 0.30 * math.cos(a), y + 0.30 * math.sin(a), 0.0), (x + 0.15 * math.cos(a), y + 0.15 * math.sin(a), 0.60), (x + 0.02 * math.cos(a), y + 0.02 * math.sin(a), 1.16)], 0.012, mats["oak"]))
    out.append(tube("lampstem", [(x, y, 1.12), (x, y, 1.36)], 0.0075, mats["brass"]))
    out.append(spun("lampstem", [(0, 1.14), (0.025, 1.14), (0.025, 1.18), (0, 1.18)], mats["brass"], 20))
    out[-1].data.transform(Matrix.Translation((x, y, 0)))
    s = spun("shade", [(0.225, 1.24), (0.222, 1.26), (0.205, 1.53), (0.202, 1.55)], mats["shade"], 72)
    s.data.transform(Matrix.Translation((x, y, 0)))
    return [join("floorlamp", out[:3])] + out[3:] + [s]


def side_table(mats):
    x, y = 2.12, -1.62
    t = spun("sidetable", [(0, 0), (0.15, 0), (0.155, 0.012), (0.03, 0.03), (0.022, 0.06), (0.022, 0.47), (0.04, 0.49), (0.17, 0.49), (0.175, 0.505), (0.17, 0.52), (0, 0.52)], mats["oak"], 64)
    t.data.transform(Matrix.Translation((x, y, 0)))
    cup = spun("cup", [(0, 0), (0.03, 0), (0.038, 0.012), (0.041, 0.075), (0.039, 0.078), (0.036, 0.075), (0.034, 0.014), (0, 0.012)], mats["glaze"], 48)
    cup.data.transform(Matrix.Translation((x - 0.06, y + 0.05, 0.52)))
    bk = box("book2", x - 0.02, x + 0.13, y - 0.13, y + 0.08, 0.52, 0.548, None, 0.0015, 1.0, 1)
    return [t, cup, bk]


def lantern(mats):
    x, y, z = LAMPS["lantern"]; r = 0.2
    prof = []
    for i in range(41):
        a = math.radians(14 + 152 * i / 40)
        ripple = 1 + 0.010 * math.cos(i * math.pi)  # the wire ribs
        prof.append((r * math.sin(a) * ripple, -r * math.cos(a)))
    paper = spun("lantern", prof, mats["paper"], 72)
    paper.data.transform(Matrix.Translation((x, y, z)))
    cord = tube("cord", [(x, y, z + r * 0.97), (x, y, HIGH)], 0.0032, mats["black"])
    cap = spun("cord", [(0, HIGH - 0.012), (0.05, HIGH - 0.012), (0.05, HIGH), (0, HIGH)], mats["black"], 32); cap.data.transform(Matrix.Translation((x, y, 0)))
    return [paper, join("cord", [cord, cap])]


def planter(mats):
    x, y = 0.66, -3.05
    pot = spun("planter", [(0, 0.0), (0.14, 0.0), (0.16, 0.02), (0.19, 0.30), (0.195, 0.34), (0.185, 0.345), (0.175, 0.31), (0, 0.31)], mats["stoneware"], 64)
    pot.data.transform(Matrix.Translation((x, y, 0)))
    soil = spun("soil", [(0, 0.305), (0.176, 0.305), (0.176, 0.306), (0, 0.306)], material("soil", (0.05, 0.035, 0.025), 0.95), 32)
    soil.data.transform(Matrix.Translation((x, y, 0)))
    tree = prop("pachira_aquatica_01", (x, y, 0.29), 35, None, "tree", only="_c")
    return [pot, soil], tree


def art(mats):
    out = []
    # over the bed, landscape
    cx = (BED["x0"] + BED["x1"]) / 2; z0, z1 = 1.33, 2.03; w = 1.0; y = BACK
    f = [box("artframe", cx - w / 2, cx + w / 2, y, y + 0.035, z0, z0 + 0.024, mats["black"], 0.003), box("artframe", cx - w / 2, cx + w / 2, y, y + 0.035, z1 - 0.024, z1, mats["black"], 0.003),
         box("artframe", cx - w / 2, cx - w / 2 + 0.024, y, y + 0.035, z0, z1, mats["black"], 0.003), box("artframe", cx + w / 2 - 0.024, cx + w / 2, y, y + 0.035, z0, z1, mats["black"], 0.003),
         box("artmat", cx - w / 2 + 0.02, cx + w / 2 - 0.02, y, y + 0.02, z0 + 0.02, z1 - 0.02, mats["mat"])]
    out.append(join("artframe", f[:4])); out.append(f[4])
    pw, phh = 0.80, 0.80 / (1600 / 1120)
    out.append(picture("printhills", f"{T}/print_hills/diff.jpg", (cx - pw / 2, y + 0.0205, (z0 + z1) / 2 - phh / 2), (pw, 0, 0), (0, 0, phh), (0, 1, 0)))
    # over the armchair, portrait
    yc = -1.06; z0, z1 = 1.28, 1.96; w = 0.52; x = SIDE
    f = [box("artframe", x - 0.035, x, yc - w / 2, yc + w / 2, z0, z0 + 0.022, mats["oakdark"], 0.003), box("artframe", x - 0.035, x, yc - w / 2, yc + w / 2, z1 - 0.022, z1, mats["oakdark"], 0.003),
         box("artframe", x - 0.035, x, yc - w / 2, yc - w / 2 + 0.022, z0, z1, mats["oakdark"], 0.003), box("artframe", x - 0.035, x, yc + w / 2 - 0.022, yc + w / 2, z0, z1, mats["oakdark"], 0.003),
         box("artmat", x - 0.02, x, yc - w / 2 + 0.02, yc + w / 2 - 0.02, z0 + 0.02, z1 - 0.02, mats["mat"])]
    out.append(join("artframe", f[:4])); out.append(f[4])
    pw = 0.36; phh = pw * 1.3
    out.append(picture("printshapes", f"{T}/print_shapes/diff.jpg", (x - 0.0205, yc + pw / 2, (z0 + z1) / 2 - phh / 2), (0, -pw, 0), (0, 0, phh), (-1, 0, 0)))
    return out


def door(mats):
    """The door to the kitchen. The frame on this side stays; the leaf, with a lever on each face, is an
    object of its own ('doorleaf'), turning about room.DOOR's hinge into the kitchen (towards -y)."""
    d = room.DOOR; x0, x1 = d["x0"], d["x1"]; top = 2.06; y = BACK
    hx, hy = d["hinge"]; lx1 = 1.88; ly0, ly1 = hy - 0.0175, hy + 0.0175
    parts = [box("doorleaf", hx, lx1, ly0, ly1, 0.008, 2.056, mats["door"], 0.003)]
    kx, kz = lx1 - 0.07, 1.02  # the levers point back towards the hinge, as they do
    for side, face in ((1, ly1), (-1, ly0)):
        rose = spun("doorleaf", [(0, 0), (0.026, 0), (0.026, 0.008), (0.012, 0.014), (0, 0.014)], mats["black"], 32)
        rose.data.transform(Matrix.Translation((kx, face, kz)) @ Matrix.Rotation(math.radians(-90 * side), 4, "X"))
        lever = tube("doorleaf", [(kx, face, kz), (kx, face + side * 0.05, kz), (kx - 0.04, face + side * 0.055, kz), (kx - 0.13, face + side * 0.055, kz)], 0.009, mats["black"])
        parts += [rose, lever]
    leaf = join("doorleaf", parts)
    # the frame on the bedroom side, 4 cm proud of the wall: the leaf sits 5 mm into it, 2 mm clear at each side
    trim = join("doortrim", [box("doortrim", x0, hx - 0.002, y, y + 0.04, 0, top + 0.065, mats["trim"], 0.003), box("doortrim", lx1 + 0.002, x1, y, y + 0.04, 0, top + 0.065, mats["trim"], 0.003),
                             box("doortrim", x0, x1, y, y + 0.04, top, top + 0.065, mats["trim"], 0.003)])
    switch = box("switch", x0 - 0.16, x0 - 0.08, y, y + 0.012, 1.06, 1.14, mats["trim"], 0.003)
    return [leaf, trim, switch]


def skirting(mats):
    s = mats["trim"]; h = 0.085; t = 0.014
    return [join("skirting", [box("skirting", -SIDE, -SIDE + t, BACK, room.WALL, 0, h, s, 0.002), box("skirting", SIDE - t, SIDE, BACK, room.WALL, 0, h, s, 0.002),
                              box("skirting", -SIDE, 1.06, BACK, BACK + t, 0, h, s, 0.002), box("skirting", 1.94, SIDE, BACK, BACK + t, 0, h, s, 0.002),
                              box("skirting", -SIDE, SIDE, room.WALL - t, room.WALL, 0, h, s, 0.002)])]


def rug(mats):
    x0, x1, y0, y1 = -2.08, 0.02, -3.02, -0.22
    r = box("rug", x0, x1, y0, y1, 0.0, 0.009, mats["rug"], 0.003)
    uv = r.data.uv_layers["UVMap"]
    for lp in r.data.loops:
        c = r.data.vertices[lp.vertex_index].co
        uv.data[lp.index].uv = ((c.x - x0) / (x1 - x0), (c.y - y0) / (y1 - y0))
    return [r]


# ------------------------------------------------------------------------ all
def build():
    """Everything above, made. Returns (baked parts, parts lit per vertex)."""
    mats = dict(
        oak=material("oak", tex=f"{T}/oak_wood", scale=1.0, bump=0.4, tint=(1, 1, 1)),
        oakdark=material("oakdark", tex=f"{T}/oak_wood", scale=1.0, bump=0.4, tint=(0.55, 0.45, 0.38)),
        shadow=paint("plinth", (0.025, 0.024, 0.024), 0.7),
        sheet=cloth("sheet", "linen_weave", (0.93, 0.92, 0.89), 3.2, 0.6),
        duvet=cloth("duvet", "linen_weave", (0.88, 0.87, 0.84), 3.0, 0.7),
        oatmeal=cloth("oatmeal", "tweed", (0.70, 0.64, 0.54), 4.0, 0.8),
        mustard=cloth("mustard", "tweed", (0.72, 0.50, 0.14), 4.0, 0.8),
        sage=cloth("sage", "tweed", (0.40, 0.47, 0.37), 4.0, 0.8),
        forest=cloth("forest", "tweed", (0.17, 0.26, 0.20), 4.0, 0.8),
        charcoal=cloth("charcoal", "tweed", (0.033, 0.0335, 0.036), 5.0, 1.1),
        knit=cloth("knit", "knit_chunky", (0.58, 0.24, 0.12), 3.4, 1.0),
        rug=cloth("rug", "rug_berber", (1, 1, 1), 1.0, 0.8),
        basket=cloth("basket", "tweed", (0.55, 0.45, 0.32), 2.5, 1.2),
        alu=material("chairmetal", (0.80, 0.80, 0.82), 0.28, 1.0),
        plastic=paint("chairplastic", (0.018, 0.018, 0.02), 0.45),
        brass=material("lampbrass", (0.78, 0.58, 0.30), 0.3, 1.0),
        black=paint("blackmetal", (0.02, 0.02, 0.022), 0.5, metal=0.3),
        shade=shade_material("shade", (0.86, 0.82, 0.74)),
        paper=shade_material("lantern", (0.92, 0.90, 0.85)),
        stoneware=paint("stoneware", (0.62, 0.58, 0.52), 0.75),
        glaze=material("glaze2", (0.20, 0.28, 0.30), 0.25, Coat_Weight=0.5, Coat_Roughness=0.1),
        terracotta=material("terracotta", (0.55, 0.30, 0.20), 0.35, Coat_Weight=0.4, Coat_Roughness=0.15),
        cream=material("creamglaze", (0.80, 0.77, 0.70), 0.3, Coat_Weight=0.4, Coat_Roughness=0.15),
        mat=paint("artmat", (0.90, 0.89, 0.86), 0.85),
        door=paint("doorpaint", (0.80, 0.78, 0.74), 0.42),
        trim=paint("trim", (0.84, 0.83, 0.80), 0.45),
    )
    books = [paint(f"bookcloth{i}", c, 0.62 + 0.03 * (i % 4)) for i, c in enumerate(PALETTE)]

    def stand_left(x, y, h):
        a = box("book1", x + 0.02, x + 0.18, y - 0.06, y + 0.17, h, h + 0.032, books[1], 0.0015, 1.0, 1)
        a.data.transform(Matrix.Translation((x + 0.1, y + 0.05, 0)) @ Matrix.Rotation(math.radians(-8), 4, "Z") @ Matrix.Translation((-x - 0.1, -y - 0.05, 0)))
        dish = spun("dish", [(0, 0), (0.035, 0), (0.05, 0.012), (0.052, 0.016), (0.047, 0.014), (0.033, 0.005), (0, 0.004)], mats["terracotta"], 40)
        dish.data.transform(Matrix.Translation((x + 0.13, y - 0.09, h)))
        return [a, dish]

    def stand_right(x, y, h):
        a = box("book8", x + 0.0, x + 0.17, y - 0.07, y + 0.16, h, h + 0.028, books[8], 0.0015, 1.0, 1)
        b = box("book2", x + 0.01, x + 0.16, y - 0.06, y + 0.14, h + 0.028, h + 0.05, books[2], 0.0015, 1.0, 1)
        for o in (a, b): o.data.transform(Matrix.Translation((x + 0.08, y, 0)) @ Matrix.Rotation(math.radians(6), 4, "Z") @ Matrix.Translation((-x - 0.08, -y, 0)))
        return [a, b]

    parts = []
    parts += bed(mats)
    parts += chair(mats)
    parts += nightstand(mats, LAMPS["left"][0] + 0.06, -3.19, mats["cream"], stand_left)
    parts += nightstand(mats, LAMPS["right"][0] + 0.06, -3.19, mats["terracotta"], stand_right)
    parts += bookcase(mats, books)
    parts += armchair(mats)
    parts += floor_lamp(mats)
    side = side_table(mats); side[2].data.materials.append(books[6]); parts += side
    parts += lantern(mats)
    pots, tree = planter(mats)
    parts += pots
    parts += art(mats)
    parts += door(mats)
    parts += skirting(mats)
    parts += rug(mats)
    dense = [tree] + [o for o in parts if o.name.startswith("shelfplant")]
    parts = [o for o in parts if o not in dense]
    # one object per name keeps the page's list short
    byname = {}
    for o in parts:
        byname.setdefault(o.name.split(".")[0].rstrip("0123456789") if o.name.startswith("book") else o.name.split(".")[0], []).append(o)
    merged = [join(k, v) if len(v) > 1 else v[0] for k, v in byname.items()]
    for o in merged:
        o.name = o.name.split(".")[0]
        # the light inside a shade comes straight through it: traced through the cloth it only gives grain
        if o.name in ("shade", "lantern"):
            o.visible_shadow = False
    return merged, dense
