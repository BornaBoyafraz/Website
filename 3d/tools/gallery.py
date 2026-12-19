"""The gallery behind every project's street door: models it, bakes its light, writes it for the browser.

    blender.nosync/bin/python tools/gallery.py preview [samples] [view ...]   quick pictures (view: end, door, middle, out)
    blender.nosync/bin/python tools/gallery.py bake [samples] [texture size]  the light maps and the model

One room for all projects. Metres, x right as you walk in, y into the building, z up; the
origin is on the floor in the middle of the doorway. (The page is y up with -z into the
building.) An oak-lined passage, 1.5 m deep, then a room 9 m wide, 11 m deep and 4.2 m high.

Light is traced three times and mixed live in the page:
    lamps   the gallery's own spotlights, in their own warm colour
    strip   the line of light along the floor, in white: the page gives it the project's colour
    day     an even white sky in the street, through the glass doors

Writes public/scene/gallery/: gallery.json, gallery.bin, light-<state>.webp, probe-<state>.webp
(what the polished floor reflects), view-<state>.webp (the room as it is seen through the doors of
the projects nobody is visiting) and tex-<name>.webp. Only the lamps' light has a colour; the other
two are kept in grey.
"""
import json, math, os, sys, time

ARGS = sys.argv[1:]
sys.argv = sys.argv[:1]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image

import room
# the models and textures are kept beside the tools, or wherever GALLERY_DL says (a copy without them)
if os.environ.get("GALLERY_DL"): room.DL = os.environ["GALLERY_DL"]
import pack
from room import apply, box, box_uv, lathe, link, material, prop, smooth

T = room.DL + "/textures"
WEB = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../../public/scene/gallery"))
WORK = os.environ.get("GALLERY_WORK") or room.DL + "/gallery"
STATES = ("lamps", "strip", "day")

DOOR = dict(half=0.95, high=2.45)  # the clear opening
PASS = dict(half=1.7, deep=1.5, high=2.75)  # the oak passage
HALF, NEAR, FAR, HIGH = 4.5, 1.5, 12.5, 4.2  # the room: x -HALF..HALF, y NEAR..FAR
GAP = 0.055  # the shadow gap under the walls, where the line of light runs
PRINT = dict(x=-2.0, z=1.82, wide=3.6, tall=2.4)
BENCH = dict(x0=-3.35, x1=-0.65, y=9.95, high=0.44, deep=0.44)
PLANT = (4.02, 9.95)
PLINTH = (-3.05, 5.0)
TRACK = 10.35  # the track the print's lamps hang on
EYE = (0.4, 5.4, 1.62)  # where the visit ends
PROBE = (0.0, 7.0, 1.7)  # where the reflections are recorded from
PEEK = (0.0, 0.2, 1.6)  # and the view through a closed door
WARM = (1.0, 0.85, 0.68)
ART = (1.0, 0.92, 0.80)  # lamps on pictures are a little whiter


def log(*a): print(f"[{time.strftime('%H:%M:%S')}]", *a, flush=True)


# ------------------------------------------------------------------- helpers
def quad(name, pts, mat, cuts=(1, 1)):
    """A flat piece with corners a, b, c, d (counter-clockwise from the side you see)."""
    a, b, c, d = (Vector(p) for p in pts); nu, nv = cuts
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(a.lerp(b, i / nu).lerp(d.lerp(c, i / nu), j / nv)) for j in range(nv + 1) for i in range(nu + 1)], [],
                   [(j * (nu + 1) + i, j * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i + 1, (j + 1) * (nu + 1) + i) for j in range(nv) for i in range(nu)])
    o = link(name, me, mat); box_uv(o)
    return o


def turned(o, deg, axis="Z"):
    """Turn the grain of a texture by swapping its axes."""
    uv = o.data.uv_layers["UVMap"]
    for d in uv.data: d.uv = (d.uv[1], -d.uv[0])
    return o


def put(o, m):
    o.data.transform(m); return o


def aimed(at, to):
    return Matrix.Translation(at) @ (Vector(to) - Vector(at)).to_track_quat("-Z", "Y").to_matrix().to_4x4()


def cloud(n, lo, hi, power, seed):
    """Noise that repeats, between lo and hi waves across the picture; mean 0, spread 1."""
    rng = np.random.default_rng(seed); f = np.fft.fftfreq(n) * n; r = np.hypot(*np.meshgrid(f, f)); r[0, 0] = 1
    a = np.where((r >= lo) & (r <= hi), r ** -power, 0); v = np.fft.ifft2(a * np.exp(2j * np.pi * rng.random((n, n)))).real
    return (v - v.mean()) / v.std()


def concrete():
    """Ground and polished concrete: soft clouds, fine grit, a few pale stones. 3 m across, repeats. Made here: a photographed one is too dirty."""
    n = 1024; os.makedirs(WORK, exist_ok=True); path = f"{WORK}/concrete.png"
    v = 1 + 0.075 * cloud(n, 1, 7, 1.3, 1) + 0.045 * cloud(n, 6, 60, 1.2, 2) + 0.03 * cloud(n, 60, 500, 0.2, 3)
    stones = cloud(n, 90, 260, 0, 4); v += 0.13 * np.clip(stones - 2.1, 0, 1) - 0.11 * np.clip(-stones - 2.2, 0, 1)
    warm = 0.02 * cloud(n, 1, 12, 1.4, 5)
    c = np.stack([v * (1 + warm), v, v * (1 - warm)], -1) * (0.215, 0.205, 0.192)
    Image.fromarray((np.clip(c, 0, 1) ** (1 / 2.2) * 255 + 0.5).astype(np.uint8)).save(path)
    m = material("concrete", (0.2, 0.2, 0.2), 0.16); nt = m.node_tree; uv = nt.nodes.new("ShaderNodeUVMap"); uv.uv_map = "UVMap"
    mp = nt.nodes.new("ShaderNodeMapping"); mp.inputs["Scale"].default_value = (1 / 3.0, 1 / 3.0, 1); t = nt.nodes.new("ShaderNodeTexImage"); t.image = bpy.data.images.load(path)
    nt.links.new(uv.outputs[0], mp.inputs[0]); nt.links.new(mp.outputs[0], t.inputs[0]); nt.links.new(t.outputs[0], nt.nodes["Principled BSDF"].inputs["Base Color"])
    return m


# --------------------------------------------------------------------- model
def materials():
    return dict(
        plaster=material("plaster", tex=f"{T}/white_plaster_02", scale=1 / 2.4, bump=0.55, tint=(0.205, 0.165, 0.150)),
        concrete=concrete(),
        oak=material("oak", tex=f"{T}/oak_wood", scale=1.0, bump=0.4, tint=(0.86, 0.80, 0.72)),
        slat=material("slat", tex=f"{T}/oak_wood", scale=1.0, bump=0.4, tint=(0.64, 0.57, 0.50)),
        black=material("black", (0.018, 0.017, 0.017), 0.42, 0.3),
        void=material("void", (0.006, 0.006, 0.006), 0.9),
        steel=material("steel", (0.10, 0.095, 0.09), 0.35, 0.7),
        paper=material("paper", (0.80, 0.80, 0.80), 0.55),
        bronze=material("bronze", (0.30, 0.19, 0.105), 0.33, 0.85),
        pot=material("pot", (0.13, 0.12, 0.112), 0.62),
        soil=material("soil", (0.05, 0.035, 0.025), 0.95),
        lens=material("lens", (0.9, 0.88, 0.84), 0.4),
        strip=material("strip", (0.9, 0.9, 0.9), 0.5),
    )


def spot_head(m, at, to):
    """A matt black can on a short stem under its track, looking at `to`."""
    at = Vector(at); turn = aimed(at, to)
    can = lathe("spot", [(0, 0.07), (0.036, 0.07), (0.040, 0.062), (0.040, -0.085), (0.0335, -0.085), (0.0315, -0.06), (0, -0.06)], m["black"], (0, 0, 0), 14)
    lens = lathe("lens", [(0.031, -0.0605), (0, -0.0605)], m["lens"], (0, 0, 0), 12)
    for o in (can, lens): put(o, turn)
    stem = box("spot", at.x - 0.011, at.x + 0.011, at.y - 0.011, at.y + 0.011, at.z, HIGH - 0.03, m["black"])
    return [can, stem], [lens]


# every lamp: where it hangs, what it looks at, how strong, how wide (degrees), its colour
def lamps():
    p = PRINT; out = []
    for x in (-1.5, -0.5, 0.5, 1.5): out.append(((p["x"] + x * 1.08, TRACK, 3.93), (p["x"] + x * 0.95, FAR, p["z"] - 0.42), 200, 104, ART))
    for x in (1.5, 3.3): out.append(((x, TRACK, 3.93), (x, FAR, 1.55), 120, 118, WARM))  # the calm wall on the right, where the words lie
    for side in (-1, 1):
        for y in (3.3, 5.7, 8.1): out.append(((side * 2.3, y, 3.93), (side * HALF, y, 1.6), 190, 112, WARM))
    out.append(((-2.0, 8.2, 3.93), (-2.0, BENCH["y"], 0.4), 120, 52, WARM))
    out.append(((PLINTH[0] + 0.9, PLINTH[1] + 0.8, 3.93), (*PLINTH, 1.35), 170, 26, ART))
    out.append(((3.15, 8.75, 3.93), (*PLANT, 1.2), 170, 50, WARM))
    for y in (3.4, 7.0): out.append(((0.6, y, 3.93), (0.6, y + 0.3, 0), 150, 96, WARM))
    return out


def tower(m):
    """The CN Tower, cast in bronze at about 1:600."""
    parts = []
    x, y = PLINTH; k = 0.92 / 553; at = lambda o: put(o, Matrix.Translation((x, y, 1.02)))
    parts.append(at(lathe("tower", [(11 * k, 0), (8.2 * k, 60 * k), (6.2 * k, 180 * k), (5.2 * k, 330 * k)], m["bronze"], (0, 0, 0), 12)))
    for i in range(3):  # its three legs, thin and wide at the foot
        me = bpy.data.meshes.new("tower"); prof = [(33, 0), (24, 40), (16, 120), (11, 220), (7.5, 330)]; t = 3.2 * k
        v = [(r * k, s * t * (1 - 0.5 * z / 330), z * k) for r, z in prof for s in (-1, 1)]; n = len(prof)
        v += [(0, s * t * (1 - 0.5 * z / 330), z * k) for _, z in prof for s in (-1, 1)]; f = []
        for j in range(n - 1):
            a = j * 2; f.append((a, a + 1, a + 3, a + 2)); b = n * 2
            f.append((a, a + 2, b + a + 2, b + a)); f.append((a + 1, b + a + 1, b + a + 3, a + 3))
        me.from_pydata(v, [], f); o = link("tower", me, m["bronze"]); put(o, Matrix.Rotation(math.radians(120 * i + 30), 4, "Z")); box_uv(o); parts.append(at(o))
    pod = [(5.2, 326), (14, 334), (21.5, 338), (23.5, 342), (23, 346), (19, 349), (18, 356), (14.5, 360), (8, 364), (4.6, 366), (4.2, 440), (7.2, 444), (7.2, 448), (4, 452), (2.3, 458), (1.9, 510), (0.9, 553), (0, 553)]
    parts.append(at(lathe("tower", [(r * k, z * k) for r, z in pod], m["bronze"], (0, 0, 0), 24)))
    parts.append(box("tower", x - 0.075, x + 0.075, y - 0.075, y + 0.075, 1.0, 1.022, m["bronze"], 0.003, 1, 1))
    return parts


def build():
    """Makes it all. Returns what is lit by the atlas, per vertex, and what shines."""
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    m = materials(); P, D = PASS, DOOR
    solid, dense, glow = [], [], []
    add = solid.append
    # the floor, one piece from the doorstep to the back wall
    add(quad("floor", [(-P["half"], -0.14, 0), (P["half"], -0.14, 0), (P["half"], NEAR, 0), (-P["half"], NEAR, 0)], m["concrete"]))
    add(quad("floor", [(-HALF, NEAR, 0), (HALF, NEAR, 0), (HALF, FAR, 0), (-HALF, FAR, 0)], m["concrete"]))

    # the passage: oak boards on both sides and overhead, with a fine groove between them
    h, w, deep = P["high"], P["half"], P["deep"]
    boards = 8; step = deep / boards
    for s in (-1, 1):
        for i in range(boards): add(box("boards", min(s * w, s * (w + 0.03)), max(s * w, s * (w + 0.03)), i * step + 0.003, (i + 1) * step - 0.003, 0.03, h, m["oak"]))
        add(quad("behind", [(s * (w + 0.012), 0, 0), (s * (w + 0.012), deep, 0), (s * (w + 0.012), deep, h), (s * (w + 0.012), 0, h)][::-s], m["void"]))
    n = 10; step = 2 * w / n
    for i in range(n): add(box("boards", -w + i * step + 0.003, -w + (i + 1) * step - 0.003, 0, deep, h, h + 0.03, m["oak"]))
    add(quad("behind", [(-w, 0, h + 0.012), (-w, deep, h + 0.012), (w, deep, h + 0.012), (w, 0, h + 0.012)], m["void"]))
    # the wall the doors are in, seen from inside: left, right, over the doors, and how thick it is
    a, b = D["half"], D["high"]
    for s in (-1, 1):
        for i in range(4): k = a + i * (w - a) / 4; add(quad("front", [(s * (k + (w - a) / 4 - 0.006), 0.0, 0.03), (s * k, 0.0, 0.03), (s * k, 0.0, h), (s * (k + (w - a) / 4 - 0.006), 0.0, h)][::s], m["oak"]))
        add(quad("front", [(s * a, 0.0, 0), (s * a, -0.14, 0), (s * a, -0.14, b), (s * a, 0.0, b)][::s], m["black"]))
    add(quad("front", [(a, 0.0, b), (-a, 0.0, b), (-a, 0.0, h), (a, 0.0, h)], m["oak"]))
    add(quad("behind", [(w, -0.012, 0), (-w, -0.012, 0), (-w, -0.012, 0.03), (w, -0.012, 0.03)], m["void"]))
    add(quad("front", [(-a, -0.14, b), (-a, 0.0, b), (a, 0.0, b), (a, -0.14, b)], m["black"]))
    for x in (-0.85, 0.85):  # two small downlights
        add(lathe("rim", [(0.052, h - 0.004), (0.060, h - 0.004), (0.060, h), (0.045, h + 0.02), (0.045, h + 0.001)], m["black"], (x, 0.78, 0), 20))
        glow.append(lathe("lens", [(0.046, h - 0.002), (0, h - 0.002)], m["lens"], (x, 0.78, 0), 16))

    # the room's walls float over a shadow gap; behind it a dark recess
    g, r = GAP, 0.03
    wall = lambda name, p, q: add(quad(name, [(*p, g), (*q, g), (*q, HIGH + 0.12), (*p, HIGH + 0.12)], m["plaster"]))
    wall("wall", (-HALF, FAR), (HALF, FAR)); wall("wall", (HALF, FAR), (HALF, NEAR)); wall("wall", (-HALF, NEAR), (-HALF, FAR))
    wall("wall", (-w - 0.03, NEAR), (-HALF, NEAR)); wall("wall", (HALF, NEAR), (w + 0.03, NEAR))
    add(quad("wall", [(w + 0.03, NEAR, h + 0.03), (-w - 0.03, NEAR, h + 0.03), (-w - 0.03, NEAR, HIGH + 0.12), (w + 0.03, NEAR, HIGH + 0.12)], m["plaster"]))
    for p, q, nx, ny in (((-HALF, FAR), (HALF, FAR), 0, 1), ((HALF, FAR), (HALF, NEAR), 1, 0), ((-HALF, NEAR), (-HALF, FAR), -1, 0), ((-w, NEAR), (-HALF, NEAR), 0, -1), ((HALF, NEAR), (w, NEAR), 0, -1)):
        P0, Q0 = (p[0] + nx * r, p[1] + ny * r), (q[0] + nx * r, q[1] + ny * r)
        add(quad("recess", [(*P0, 0), (*Q0, 0), (*Q0, g + 0.02), (*P0, g + 0.02)], m["void"]))
        add(quad("recess", [(*p, g), (*P0, g), (*Q0, g), (*q, g)], m["plaster"]))
        add(quad("floor", [(*p, 0), (*q, 0), (*Q0, 0), (*P0, 0)], m["concrete"]))
    # the line of light: from the passage along the right wall, and across the foot of the back wall
    y = FAR + r - 0.004; x = HALF + r - 0.004; z0, z1 = 0.016, 0.034
    glow.append(quad("strip", [(-HALF, y, z0), (HALF, y, z0), (HALF, y, z1), (-HALF, y, z1)], m["strip"]))
    glow.append(quad("strip", [(x, FAR, z0), (x, NEAR, z0), (x, NEAR, z1), (x, FAR, z1)], m["strip"]))

    # overhead: oak slats running towards the print, and the dark above them
    add(quad("void", [(-HALF, FAR, HIGH + 0.12), (HALF, FAR, HIGH + 0.12), (HALF, NEAR, HIGH + 0.12), (-HALF, NEAR, HIGH + 0.12)], m["void"]))
    n = 60; pitch = 2 * HALF / n
    for i in range(n):
        x = -HALF + (i + 0.5) * pitch; s = 0.023; cuts = (1, 10); top = HIGH + 0.1
        parts = [quad("slats", [(x - s, FAR, HIGH), (x + s, FAR, HIGH), (x + s, NEAR, HIGH), (x - s, NEAR, HIGH)], m["slat"], cuts),
                 quad("slats", [(x - s, FAR, top), (x - s, FAR, HIGH), (x - s, NEAR, HIGH), (x - s, NEAR, top)], m["slat"], cuts),
                 quad("slats", [(x + s, FAR, HIGH), (x + s, FAR, top), (x + s, NEAR, top), (x + s, NEAR, HIGH)], m["slat"], cuts)]
        for o in parts:
            if abs(o.data.polygons[0].normal.x) > 0.5: turned(o, 90)  # the grain runs along a slat on every side
            for d in o.data.uv_layers["UVMap"].data: d.uv = (d.uv[0] + i * 0.377 % 1, d.uv[1] + i * 0.713 % 1)
        dense += parts

    # tracks and lamps
    for p in ((-3.4, 3.4, TRACK - 0.017, TRACK + 0.017), (-2.317, -2.283, 2.4, 9.0), (2.283, 2.317, 2.4, 9.0), (0.583, 0.617, 2.8, 7.6), (-2.017, -1.983, 7.6, 8.8), (PLINTH[0] + 0.883, PLINTH[0] + 0.917, 5.3, 6.4)):
        add(box("track", *p, HIGH - 0.036, HIGH - 0.001, m["black"]))
    for at, to, *_ in lamps():
        a_, b_ = spot_head(m, at, to); solid.extend(a_); glow.extend(b_)

    # the print: a deep black frame, a pale paper edge, the picture
    p = PRINT; x0, x1, z0, z1 = p["x"] - p["wide"] / 2, p["x"] + p["wide"] / 2, p["z"] - p["tall"] / 2, p["z"] + p["tall"] / 2; t = 0.034; y0, y1 = FAR - 0.075, FAR - 0.012
    for q in ((x0 - t, x1 + t, z1, z1 + t), (x0 - t, x1 + t, z0 - t, z0), (x0 - t, x0, z0, z1), (x1, x1 + t, z0, z1)): add(box("frame", q[0], q[1], y0, y1, q[2], q[3], m["black"], 0.003, 1, 1))
    pic = quad("print", [(x0, FAR - 0.045, z0), (x1, FAR - 0.045, z0), (x1, FAR - 0.045, z1), (x0, FAR - 0.045, z1)], m["paper"], (1, 1))
    for d, uv in zip(pic.data.uv_layers["UVMap"].data, ((0, 0), (1, 0), (1, 1), (0, 1))): d.uv = uv
    add(pic)

    # the bench: a thick oak plank on two blackened steel blades
    b = BENCH; y = b["y"]; dp = b["deep"] / 2
    add(turned(box("bench", b["x0"], b["x1"], y - dp, y + dp, b["high"] - 0.085, b["high"], m["oak"], 0.006, 1, 2), 90))
    for x in (b["x0"] + 0.35, b["x1"] - 0.35): add(box("benchleg", x - 0.008, x + 0.008, y - dp + 0.05, y + dp - 0.05, 0, b["high"] - 0.085, m["black"], 0.002, 1, 1))
    add(box("benchleg", b["x0"] + 0.35, b["x1"] - 0.35, y - 0.008, y + 0.008, 0.16, b["high"] - 0.085, m["black"]))

    # a plinth with the tower on it
    x, y = PLINTH
    add(box("plinth", x - 0.2, x + 0.2, y - 0.2, y + 0.2, 0.02, 1.0, m["pot"], 0.004, 1, 1)); add(box("plinth", x - 0.18, x + 0.18, y - 0.18, y + 0.18, 0, 0.02, m["void"]))
    dense += tower(m)

    # a tree in a big pot
    x, y = PLANT
    add(lathe("pot", [(0, 0.0), (0.20, 0.0), (0.225, 0.02), (0.27, 0.42), (0.272, 0.46), (0.262, 0.465), (0.25, 0.44), (0.24, 0.40)], m["pot"], (x, y, 0), 36))
    add(lathe("soil", [(0.245, 0.405), (0.12, 0.42), (0, 0.42)], m["soil"], (x, y, 0), 20))
    tree = prop("pachira_aquatica_01", (x, y, 0.40), 115, 1.85, "tree", only="_c")
    dense.append(tree)
    for o in solid + glow + dense: room.apply_transform(o)
    return solid, dense, glow


# -------------------------------------------------------------------- lights
def light(state, lenses=0.0):
    """One state's lights. The lamps' own lenses only shine in pictures: in a bake they are specks of noise."""
    s = bpy.context.scene
    for o in [o for o in s.objects if o.type == "LIGHT"]: bpy.data.objects.remove(o)
    w = bpy.data.worlds.new(state); s.world = w; w.use_nodes = True; bg = w.node_tree.nodes["Background"]; bg.inputs[1].default_value = 0
    def lamp(kind, name, energy, color, where, **k):
        l = bpy.data.lights.new(name, kind); l.energy = energy; l.color = color
        for a, b in k.items(): setattr(l, a, b)
        o = bpy.data.objects.new(name, l); s.collection.objects.link(o); o.matrix_world = where
    for name, power in (("lens", lenses if state in ("lamps", "preview") else 0), ("strip", lenses if state == "strip" else 0)):
        e = bpy.data.materials[name].node_tree.nodes["Principled BSDF"]; e.inputs["Emission Color"].default_value = (*ART, 1) if name == "lens" else (1, 1, 1, 1); e.inputs["Emission Strength"].default_value = power
    if state in ("lamps", "preview"):
        for i, (at, to, power, wide, color) in enumerate(lamps()):
            d = (Vector(to) - Vector(at)).normalized()
            lamp("SPOT", f"spot{i}", power, color, aimed(Vector(at) + d * 0.09, to), spot_size=math.radians(wide), spot_blend=1.0, shadow_soft_size=0.04)
        for x in (-0.85, 0.85): lamp("SPOT", "down", 95, WARM, aimed((x, 0.78, PASS["high"] - 0.02), (x * 0.9, 0.78, 0)), spot_size=math.radians(105), spot_blend=0.8, shadow_soft_size=0.04)
        # what the street's lamps and the sky over a city at night leave in a dark corner
        bg.inputs[0].default_value = (1, 0.8, 0.6, 1); bg.inputs[1].default_value = 0.05
    if state in ("strip", "preview"):
        k = 1.0 if state == "strip" else 0.6
        color = (1, 1, 1) if state == "strip" else (1.0, 0.45, 0.03)
        # lying along the gap, facing out and a little down
        lamp("AREA", "line", 26 * k, color, Matrix.Translation((0, FAR + 0.024, 0.030)) @ Matrix.Rotation(math.radians(-72), 4, "X"), shape="RECTANGLE", size=2 * HALF, size_y=0.02)
        lamp("AREA", "line", 32 * k, color, Matrix.Translation((HALF + 0.024, (NEAR + FAR) / 2, 0.030)) @ Matrix.Rotation(math.radians(-90), 4, "Z") @ Matrix.Rotation(math.radians(-72), 4, "X"), shape="RECTANGLE", size=FAR - NEAR, size_y=0.02)
    if state == "day":
        # the street in front of the doors: sky above, lit pavement and houses below
        lamp("AREA", "street", 4 * math.pi * 1.9 * 2.45 / 4, (1, 1, 1), Matrix.Translation((0, -0.12, DOOR["high"] / 2)) @ Matrix.Rotation(math.radians(90), 4, "X"), shape="RECTANGLE", size=1.9, size_y=DOOR["high"])


# ------------------------------------------------------------------- preview
def camera(at, to, fov, w, h):
    s = bpy.context.scene; c = bpy.data.cameras.new("cam"); o = bpy.data.objects.new("cam", c); s.collection.objects.link(o); s.camera = o
    c.sensor_fit = "VERTICAL"; c.angle = math.radians(fov); c.clip_start = 0.02; o.matrix_world = aimed(at, to)
    s.render.resolution_x, s.render.resolution_y = w, h


VIEWS = dict(end=(EYE, (EYE[0], FAR, EYE[2]), 50), door=((0, -1.2, 1.62), (0, FAR, 1.7), 50), middle=((0, 2.6, 1.62), (0, FAR, 1.6), 50), out=((0.6, 10, 1.6), (0, 0, 1.4), 50))


def preview(samples, views):
    build(); light("preview", 5.0); room.cycles(samples); s = bpy.context.scene
    os.makedirs(WORK, exist_ok=True)
    for v in views:
        camera(*VIEWS[v], 800, 500); s.render.image_settings.file_format = "JPEG"; s.render.filepath = f"{WORK}/preview-{v}.jpg"
        t = time.time(); bpy.ops.render.render(write_still=True); log(v, f"{time.time() - t:.0f}s")


# ---------------------------------------------------------------------- bake
GREY = np.array([0.2126, 0.7152, 0.0722], np.float32)
FLAT = {"void", "lens", "strip"}  # these take no light from a bake


def panorama(at, w, h, crop=None):
    """All that can be seen from one place. (h, w, 3), bottom row first."""
    s = bpy.context.scene; c = bpy.data.cameras.new("all round"); o = bpy.data.objects.new("all round", c); s.collection.objects.link(o); s.camera = o
    c.type = "PANO"; c.panorama_type = "EQUIRECTANGULAR"; c.clip_start = 0.02; o.matrix_world = Matrix.Translation(at) @ Matrix.Rotation(math.radians(90), 4, "X")
    s.render.resolution_x, s.render.resolution_y = w, h; s.render.image_settings.file_format = "OPEN_EXR"; s.render.filepath = f"{WORK}/all-round.exr"
    bpy.ops.render.render(write_still=True); bpy.data.objects.remove(o)
    im = bpy.data.images.load(s.render.filepath); px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px); bpy.data.images.remove(im); px = px.reshape(h, w, 4)[..., :3]
    return px[:, w // 4: w * 3 // 4] if crop else px


def save(rb, px, name, state, quality):
    """Linear light to a small picture; returns its peak."""
    if state != "lamps": px = np.repeat((px[..., :3] @ GREY)[..., None], 3, -1)
    return rb.encode(px, f"{WEB}/{name}-{state}.webp", quality, 99.9)


def pack_mesh(out, name, objs, lit, peaks):
    """Everything of one material in one piece, in small numbers: positions to 0.4 mm, light per vertex where there is no light map."""
    P, N, U, L, V = [], [], [], [], []
    for o in objs:
        me = o.data; me.calc_loop_triangles(); tris = [t for t in me.loop_triangles if me.materials[t.material_index].name == name]
        if not tris: continue
        loops = np.array([t.loops[:] for t in tris]).ravel(); lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv); vi = lv[loops]
        co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); nr = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get("vector", nr)
        P.append(co.reshape(-1, 3)[vi]); N.append(nr.reshape(-1, 3)[loops])
        base = next((l.name for l in me.uv_layers if l.name != "LM"), None)
        for layer, to in ((base, U), ("LM", L)):
            a = np.zeros(len(me.loops) * 2, np.float32)
            if layer in me.uv_layers: me.uv_layers[layer].uv.foreach_get("vector", a)
            to.append(a.reshape(-1, 2)[loops])
        if o.name in lit:
            code = lambda v, st: np.clip(np.maximum(v, 0) / peaks[st], 0, 1) ** (1 / 2.2)
            a, b, c = (lit[o.name][st][vi] for st in STATES); V.append(np.c_[code(a, "lamps"), code(b @ GREY, "strip"), code(c @ GREY, "day")])
    if not P: return
    P, N, U, L = (np.concatenate(x) for x in (P, N, U, L)); P = P[:, [0, 2, 1]] * (1, 1, -1); N = N[:, [0, 2, 1]] * (1, 1, -1)
    p = np.round(P / 13 * 32767).astype(np.int16); n = np.round(N * 127).astype(np.int8); u = np.round(np.clip(U / 16, -1, 1) * 32767).astype(np.int16)
    last = np.round(np.concatenate(V) * 255).astype(np.uint8) if V else np.round(np.clip(L, 0, 1) * 65535).astype(np.uint16)
    # (the light of the day goes where a fourth number of the normal would be)
    n4 = np.c_[n, (last[:, 4] // 2).astype(np.int8) if V else np.zeros(len(n), np.int8)]; last = last[:, :4] if V else last
    key = np.concatenate([p, n4, u, last.astype(np.int32)], 1); _, first, inv = np.unique(key, axis=0, return_index=True, return_inverse=True); inv = inv.ravel()
    # in the order they are used, which packs and draws better than sorted by place
    order = np.argsort(first); rank = np.empty(len(order), int); rank[order] = np.arange(len(order)); first = first[order]; inv = rank[inv]
    e = dict(material=name, position=out.add(np.c_[p[first], np.zeros(len(first), np.int16)]), normal=out.add(n4[first]), uv=out.add(u[first]))
    e["light" if V else "uv1"] = out.add(last[first]); e["index"] = out.add(inv.astype(np.uint16)); assert len(first) < 65536
    return e


def bake(samples, size):
    os.makedirs(WEB, exist_ok=True); os.makedirs(WORK, exist_ok=True)
    import room_bake as rb
    rb.SIZE, rb.WORK, rb.WEB = size, WORK, WEB
    solid, dense, glow = build(); room.cycles(samples); s = bpy.context.scene; s.render.bake.use_selected_to_active = False
    # faces nobody can see take no room in the light map: undersides on the floor, backs against walls
    for o in solid:
        n = o.name.split(".")[0]
        if n in ("bench", "benchleg", "plinth", "pot"): rb.cut(o, lambda f, c: not (f.normal.z < -0.9 and c.z < 0.03))
        if n == "frame": rb.cut(o, lambda f, c: f.normal.y < 0.9)
        if n == "track": rb.cut(o, lambda f, c: f.normal.z < 0.9)
        if n == "boards": rb.cut(o, lambda f, c: f.normal.x * c.x < 0.5 * abs(c.x) and f.normal.z < 0.5 and abs(f.normal.y) < 0.5)
    mapped = [o for o in solid if o.data.materials[0].name not in FLAT]
    weight = {"floor": 0.75, "wall": 0.62, "print": 0.9, "bench": 1.5, "boards": 0.8, "front": 0.35, "spot": 0.9, "track": 0.5, "recess": 0.5, "behind": 0.3, "plinth": 1.1, "pot": 1.2}
    rb.light_uv(mapped, lambda n: weight.get(n.split(".")[0], 0.9))
    # one thing to bake instead of hundreds (each is a job of its own)
    for o in dense: o.data.uv_layers[0].name = "UVMap"
    named = lambda objs, *n: [o for o in objs if o.name.split(".")[0] in n]
    standing = ("bench", "benchleg", "plinth", "pot", "soil", "spot", "track")
    flat_ = [o for o in solid if o not in mapped]; tree = named(dense, "tree")
    piles = dict(shell=[o for o in mapped if o.name.split(".")[0] not in standing], things=named(mapped, *standing), slats=named(dense, "slats"), tower=named(dense, "tower"), strip=named(glow, "strip"), lens=named(glow, "lens"))
    one = {n: room.join(n, objs) for n, objs in piles.items()}
    mapped, dense, glow = [one["shell"], one["things"]], [one["slats"], one["tower"], *tree], [one["strip"], one["lens"]]
    clutter = [one["things"], one["tower"], one["lens"], *tree]  # what stands in the room
    log("triangles", {g: sum(len(p.vertices) - 2 for o in v for p in o.data.polygons) for g, v in (("mapped", mapped), ("per vertex", dense), ("shining", glow))})
    info = dict(light={}, vertex={}, probe={}, view={}, probeAt=[PROBE[0], PROBE[2], -PROBE[1]], peekAt=[PEEK[0], PEEK[2], -PEEK[1]],
                door=DOOR, passage=PASS, room=dict(half=HALF, near=NEAR, far=FAR, high=HIGH), print=dict(**PRINT, y=FAR - 0.045), eye=[EYE[0], EYE[2], -EYE[1]])
    lit = {o.name: {} for o in dense}
    for st in STATES:
        light(st); t = time.time()
        px = rb.median(rb.bake_atlas(mapped, "gallery", st, size)); px = np.dstack([rb.denoise(px), px[..., 3]])
        info["light"][st] = save(rb, px, "light", st, 90); log(st, "light map", f"{time.time() - t:.0f}s, peak", info["light"][st])
        for o in dense: lit[o.name][st] = rb.bake_vertices(o, st)
        one = [lit[o.name][st] if st == "lamps" else (lit[o.name][st] @ GREY)[:, None] for o in dense]
        info["vertex"][st] = round(float(max(1e-4, np.percentile(np.concatenate([v.max(-1) for v in one]), 99.7))), 5)
        # what is recorded for reflections leaves out what stands in the room: they are worked out as if it were an empty box
        if st != "day": light(st, 1.2 if st == "lamps" else 6.0); s.cycles.samples = 320; info["view"][st] = save(rb, panorama(PEEK, 2048, 1024, True), "view", st, 93)
        light(st, 6.0); s.cycles.samples = 160
        for o in clutter: o.hide_render = True
        info["probe"][st] = save(rb, panorama(PROBE, 1024, 512), "probe", st, 88)
        for o in clutter: o.hide_render = False
        s.cycles.samples = samples; log(st, "done", f"{time.time() - t:.0f}s")
    write(rb, info, mapped, dense, glow + flat_, lit)


def write(rb, info, mapped, dense, glow, lit):
    out = rb.Bin(); meshes = []; names = {}
    for g, objs in (("map", mapped), ("vertex", dense), ("none", glow)):
        for m in dict.fromkeys(m.name for o in objs for m in o.data.materials): meshes.append(pack_mesh(out, m, objs, lit if g == "vertex" else {}, info["vertex"])); names[m] = 1
    info["meshes"] = [e for e in meshes if e]; mats = {}
    for f in os.listdir(WEB):
        if f.startswith("tex-"): os.remove(f"{WEB}/{f}")
    def texture(im, name, side, quality, flatten=None):
        px = np.empty(im.size[0] * im.size[1] * 4, np.float32); im.pixels.foreach_get(px); px = np.flipud(px.reshape(im.size[1], im.size[0], 4))
        a = Image.fromarray((np.clip(px[..., :4 if px[..., 3].min() < 0.99 else 3], 0, 1) * 255 + 0.5).astype(np.uint8)); a.thumbnail((side, side), Image.LANCZOS)
        a.save(f"{WEB}/tex-{name}.webp", quality=quality, method=6); return f"tex-{name}.webp"
    for n in names:
        d = rb.describe(bpy.data.materials[n]); im = d.pop("_img", {}); e = {k: d[k] for k in ("color", "rough", "metal", "scale", "tint", "bump") if k in d}
        if n == "concrete": e.update(map=texture(im["map"], "concrete", 1024, 90), tint=[1, 1, 1])
        elif n == "plaster": e.update(map=texture(im["map"], "plaster", 512, 84), normal=texture(im["normal"], "plaster-n", 512, 88), rough=0.72)
        elif n in ("oak", "slat"): e.update(map="tex-oak.webp" if os.path.exists(f"{WEB}/tex-oak.webp") else texture(im["map"], "oak", 768, 86), rough=0.46)
        elif "leaves" in n: e.update(map=texture(im["map"], "leaves", 512, 80), rough=0.45, tint=[0.62, 0.60, 0.50], leafy=True)
        elif "map" in im:  # bark: from here only its colour shows
            px = np.empty(im["map"].size[0] * im["map"].size[1] * 4, np.float32); im["map"].pixels.foreach_get(px); px = px.reshape(-1, 4); c = (px[px[:, 3] > 0.5][:, :3] ** 2.2).mean(0); e = dict(color=[round(float(v), 4) for v in c], rough=0.85, metal=0)
        if "map" in e: e.pop("color", None)
        mats[n] = e
    info["materials"] = mats; pack.write(WEB + "/gallery.bin", out.b); json.dump(info, open(WEB + "/gallery.json", "w"), separators=(",", ":"))
    files = {f: os.path.getsize(f"{WEB}/{f}") // 1024 for f in sorted(os.listdir(WEB))}; log("written", sum(files.values()), "KB", files)


if __name__ == "__main__":
    what = ARGS[0] if ARGS else "bake"
    if what == "preview": preview(int(ARGS[1]) if len(ARGS) > 1 else 48, ARGS[2:] or list(VIEWS))
    if what == "bake": bake(int(ARGS[1]) if len(ARGS) > 1 else 400, int(ARGS[2]) if len(ARGS) > 2 else 1024)
