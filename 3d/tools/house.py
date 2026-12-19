"""The kitchen behind the bedroom's back door.

Called from room.build, after the furniture. Same axes: x right, y towards the
bedroom's window, z up, metres. Inside, the kitchen spans x X0..X1, y Y0..Y1,
z 0..H; its front wall is the bedroom's back wall (kitchen face at y = Y1), with
the doorway room.DOOR in it.

    build()     makes it: dict(fixed=[...] for the 'house' light atlas,
                carafe=<the coffee pot, its own object>, plants=[lit per vertex])
    light(s)    adds its lights to the scene; room.light calls it whenever they are on

Along the back wall: a fridge, oak base cupboards under a pale quartz worktop
with a sink and a black glass hob, a tiled splashback, white wall cupboards,
and between them an open nook for the coffee maker. A round table and two
chairs on the left.
"""
import math

import bmesh
import bpy
from mathutils import Matrix, Vector

import room
from room import DL, box, join, lathe, material, prop, slab, smooth, box_uv, link, rounded, tube

X0, X1, Y0, Y1, H = -0.6, 3.4, -7.4, -3.45, 2.75  # the inside faces of the walls
T = DL + "/textures"
TOP = 0.92  # the worktop
EDGE = -6.78  # its front edge
FRONT = -6.80  # the faces of the base cupboards' doors
SINK = (0.68, 1.12, -7.22, -6.88)  # the hole in the worktop
HOB = (2.50, 3.10)
NOOK = (1.45, 2.35)  # no wall cupboard here: the coffee maker's corner, with an open shelf
MAKER = (1.90, -7.10)  # the coffee maker's body, centred
PLATE = TOP + 0.030  # its warming plate, where the carafe stands
CARAFE = (1.90, -7.02)  # the carafe's base, centred
CUP = (1.55, -7.00)  # kept clear on the worktop, for a cup
SHELF = 1.83  # top of the open shelf
TABLE = (0.25, -4.90, 0.76)  # centre and height of the table
BOOKS = 1.475  # top of the shelf of cookbooks
REST = (TOP, TABLE[2], SHELF, BOOKS)  # what things stand on (besides the floor)
PENDANTS = [(0.9, -6.6, 2.05), (2.6, -6.6, 2.05)]
CEILING = (1.4, -5.4)
WARM = (1.0, 0.78, 0.57)  # the bulbs, about 2900 K


def inside(p):
    return X0 < p.x < X1 and Y0 < p.y < Y1 and 0 < p.z < H


def at(o, x, y, z=0.0, turn=0.0, tilt=0.0, roll=0.0):
    o.data.transform(Matrix.Translation((x, y, z)) @ Matrix.Rotation(math.radians(turn), 4, "Z") @ Matrix.Rotation(math.radians(tilt), 4, "X") @ Matrix.Rotation(math.radians(roll), 4, "Y"))
    return o


def spun(name, profile, mat, n=48, where=(0, 0, 0)):
    o = lathe(name, profile, mat, (0, 0, 0), n)
    room.apply_transform(o)
    o.data.transform(Matrix.Translation(where))
    return o


def flip(o):
    for p in o.data.polygons: p.flip()
    return o


def grid_slab(name, xs, ys, skip, z0, z1, mat, b=0.0):
    """A slab over a grid of cells, some left out (a worktop round a sink), bevelled only where it turns."""
    me = bpy.data.meshes.new(name); bm = bmesh.new(); V = {}
    def v(i, j, k):
        if (i, j, k) not in V: V[(i, j, k)] = bm.verts.new((xs[i], ys[j], (z0, z1)[k]))
        return V[(i, j, k)]
    cells = {(i, j) for i in range(len(xs) - 1) for j in range(len(ys) - 1)} - set(skip)
    for i, j in sorted(cells):
        bm.faces.new((v(i, j, 1), v(i + 1, j, 1), v(i + 1, j + 1, 1), v(i, j + 1, 1)))
        bm.faces.new((v(i, j + 1, 0), v(i + 1, j + 1, 0), v(i + 1, j, 0), v(i, j, 0)))
        if (i, j - 1) not in cells: bm.faces.new((v(i, j, 0), v(i + 1, j, 0), v(i + 1, j, 1), v(i, j, 1)))
        if (i, j + 1) not in cells: bm.faces.new((v(i + 1, j + 1, 0), v(i, j + 1, 0), v(i, j + 1, 1), v(i + 1, j + 1, 1)))
        if (i - 1, j) not in cells: bm.faces.new((v(i, j + 1, 0), v(i, j, 0), v(i, j, 1), v(i, j + 1, 1)))
        if (i + 1, j) not in cells: bm.faces.new((v(i + 1, j, 0), v(i + 1, j + 1, 0), v(i + 1, j + 1, 1), v(i + 1, j, 1)))
    bm.normal_update(); bm.to_mesh(me); bm.free()
    o = link(name, me, mat)
    if b: room.bevel(o, b, 3)
    bpy.context.view_layer.update(); box_uv(o)
    return o


def panel(name, x0, x1, z0, z1, y, mat):
    """A flat piece of wall at y, facing -y (into the kitchen from its front wall)."""
    me = bpy.data.meshes.new(name)
    me.from_pydata([(x0, y, z0), (x1, y, z0), (x1, y, z1), (x0, y, z1)], [], [(0, 1, 2, 3)])
    o = link(name, me, mat); box_uv(o)
    return o


def shift_uv(o, du, dv):
    uv = o.data.uv_layers["UVMap"]
    for d in uv.data: d.uv = (d.uv[0] + du, d.uv[1] + dv)


def bar(name, x0, x1, z, y, mat, off=0.03, t=0.010):
    """A slim pull: a bar on two posts, `off` out from a front whose face is at y."""
    parts = [box(name, x0, x1, y + off - t, y + off, z - t / 2, z + t / 2, mat, 0.002, 1.0, 2)]
    for x in (x0 + 0.012, x1 - 0.012):
        parts.append(box(name, x - 0.004, x + 0.004, y, y + off - t, z - 0.004, z + 0.004, mat, 0.0015, 1.0, 1))
    return parts


def upright(name, x, z0, z1, y, mat, off=0.035, t=0.018):
    """A tall pull for the fridge: an upright bar on two posts."""
    parts = [box(name, x - t / 2, x + t / 2, y + off - t, y + off, z0, z1, mat, 0.004, 1.0, 3)]
    for z in (z0 + 0.03, z1 - 0.03):
        parts.append(box(name, x - 0.006, x + 0.006, y, y + off - t, z - 0.006, z + 0.006, mat, 0.002, 1.0, 1))
    return parts


# ------------------------------------------------------------------- materials
def materials():
    get = bpy.data.materials.get
    glow = material("kitchenglow", (0.9, 0.88, 0.84), 0.6, Emission_Color=(*WARM, 1))
    glow["glow"] = 9.0  # room.light turns it up to this when the lights are on
    return dict(
        paint=get("wallpaint"), ceiling=get("ceiling"), oak=get("oak"), trim=get("trim"), black=get("blackmetal"), shadow=get("plinth"),
        cream=get("creamglaze"), stoneware=get("stoneware"), terracotta=get("terracotta"), books=[get(f"bookcloth{i}") for i in range(11)], mat=get("artmat"),
        floor=material("kitchenfloor", tex=f"{T}/tile_floor", scale=1 / 1.8, bump=0.6, tint=(1, 1, 1)),
        splash=material("splashtile", tex=f"{T}/tile_wall", scale=1 / 0.6, bump=0.7, tint=(1, 1, 1)),
        quartz=material("quartz", tex=f"{T}/quartz", scale=1 / 0.8, bump=0.3, tint=(1, 1, 1)),
        white=material("kitchenwhite", (0.80, 0.79, 0.765), 0.38),
        carcass=material("carcass", (0.70, 0.69, 0.67), 0.6),
        steel=material("stainless", (0.62, 0.62, 0.63), 0.27, 0.82),
        chrome=material("chrome", (0.78, 0.78, 0.79), 0.10, 0.9),
        darksteel=material("darksteel", (0.06, 0.06, 0.065), 0.35, 0.6),
        glass=material("blackglass", (0.008, 0.008, 0.009), 0.05, Coat_Weight=1.0, Coat_Roughness=0.02),
        mark=material("hobmark", (0.20, 0.20, 0.21), 0.3),
        plastic=material("makerblack", (0.016, 0.016, 0.018), 0.32),
        smoke=material("smokeglass", (0.05, 0.055, 0.06), 0.08, Coat_Weight=1.0),
        rubber=material("kitchenrubber", (0.02, 0.02, 0.02), 0.8),
        soil=get("soil"),
        apple=material("apple", (0.40, 0.035, 0.025), 0.32, Coat_Weight=0.4, Coat_Roughness=0.2),
        green=material("greenapple", (0.36, 0.48, 0.09), 0.34, Coat_Weight=0.4, Coat_Roughness=0.2),
        lemon=material("lemon", (0.80, 0.56, 0.05), 0.48),
        glow=glow,
    )


# ------------------------------------------------------------------- the room
def shell(m):
    out = []
    floor = box("kfloor", X0, X1, Y0, Y1, -0.05, 0, m["floor"]); shift_uv(floor, 0.0, -0.15)  # laid from the doorway, a tile centred on it
    out += [floor, box("kceiling", X0, X1, Y0, Y1, H, H + 0.05, m["ceiling"])]
    # walls, overlapping at the corners so no light finds a crack
    out += [box("kwall", X0 - 0.1, X0, Y0 - 0.1, -3.40, 0, H, m["paint"]), box("kwall", X1, X1 + 0.1, Y0 - 0.1, -3.40, 0, H, m["paint"]),
            box("kwall", X0 - 0.1, X1 + 0.1, Y0 - 0.1, Y0, 0, H, m["paint"])]
    # the front wall's kitchen face; where the bedroom ends (x > 2.4) it is the whole wall
    d = room.DOOR
    for x0, x1, z0, z1 in ((X0, d["x0"], 0, H), (d["x1"], X1, 0, H), (d["x0"], d["x1"], d["top"], H)):
        out.append(panel("kwall", x0, x1, z0, z1, Y1, m["paint"]))
    for o in out: o["interior"] = True
    return out


def doorway(m):
    """The lining of the opening, the casing on this side, a threshold and a switch."""
    d = room.DOOR; x0, x1, top = d["x0"], d["x1"], d["top"]; y0, y1 = Y1, -3.40
    parts = [box("kframe", x0, x0 + 0.04, y0, y1, 0, top, m["trim"]), box("kframe", x1 - 0.04, x1, y0, y1, 0, top, m["trim"]), box("kframe", x0, x1, y0, y1, top - 0.035, top, m["trim"])]
    c = 0.065; t = 0.018
    parts += [box("kframe", x0 - c + 0.01, x0 + 0.01, y0 - t, y0, 0, top + c - 0.01, m["trim"], 0.003), box("kframe", x1 - 0.01, x1 + c - 0.01, y0 - t, y0, 0, top + c - 0.01, m["trim"], 0.003),
              box("kframe", x0 - c + 0.01, x1 + c - 0.01, y0 - t, y0, top - 0.01, top + c - 0.01, m["trim"], 0.003)]
    parts.append(box("kframe", x0, x1, y0, y1, -0.02, 0, m["oak"]))  # threshold, flush with both floors
    parts.append(box("kframe", x1 + 0.14, x1 + 0.22, y0 - 0.012, y0, 1.06, 1.14, m["white"], 0.003))  # the light switch
    return parts


def skirting(m):
    s = m["trim"]; h = 0.085; t = 0.014; d = room.DOOR; c = 0.065
    return [box("kskirting", X0, X0 + t, -6.75, Y1 - t, 0, h, s, 0.002), box("kskirting", X1 - t, X1, FRONT - 0.06, Y1 - t, 0, h, s, 0.002),
            box("kskirting", X0, d["x0"] - c + 0.01, Y1 - t, Y1, 0, h, s, 0.002), box("kskirting", d["x1"] + c - 0.01, X1, Y1 - t, Y1, 0, h, s, 0.002)]


# ------------------------------------------------------------------ the counter
def counter(m):
    out = []
    # carcass and kick, set back under the doors
    out.append(box("kplinth", 0.15, X1, Y0, FRONT - 0.06, 0, 0.10, m["shadow"]))
    out.append(box("kcarcass", 0.15, X1, Y0, FRONT - 0.018, 0.10, TOP - 0.04, m["carcass"]))
    # worktop: one slab of quartz with the sink let into it
    xs = [0.15, SINK[0], SINK[1], X1]; ys = [Y0, SINK[2], SINK[3], EDGE]
    out.append(grid_slab("kworktop", xs, ys, [(1, 1)], TOP - 0.04, TOP, m["quartz"], 0.002))
    # the doors: (x0, x1, kind)
    lo, hi = 0.105, TOP - 0.048
    runs = [(0.15, 0.60, "drawers"), (0.60, 0.90, "door"), (0.90, 1.20, "door"), (1.20, 1.80, "door"), (1.80, 2.50, "drawers"), (HOB[0], HOB[1], "oven"), (3.10, 3.35, "door")]
    g = 0.0015  # half the gap between fronts
    for x0, x1, kind in runs:
        a, b = x0 + g, x1 - g
        if kind == "door":
            out.append(box("kfront", a, b, FRONT - 0.018, FRONT, lo, hi, m["oak"], 0.0015, 1.0, 2))
            w = min(0.16, (b - a) - 0.08); out += bar("khandle", (a + b) / 2 - w / 2, (a + b) / 2 + w / 2, hi - 0.04, FRONT, m["black"])
        elif kind == "drawers":
            for z0, z1 in ((lo, 0.402), (0.405, 0.702), (0.705, hi)):
                out.append(box("kfront", a, b, FRONT - 0.018, FRONT, z0, z1, m["oak"], 0.0015, 1.0, 2))
                w = 0.16 if b - a < 0.6 else 0.32; out += bar("khandle", (a + b) / 2 - w / 2, (a + b) / 2 + w / 2, z1 - 0.04, FRONT, m["black"])
        elif kind == "oven":
            out.append(box("kfront", a, b, FRONT - 0.018, FRONT, lo, 0.176, m["oak"], 0.0015, 1.0, 2))
            out += bar("khandle", (a + b) / 2 - 0.08, (a + b) / 2 + 0.08, 0.176 - 0.035, FRONT, m["black"])
            out.append(box("koven", a, b, FRONT - 0.02, FRONT, 0.179, hi, m["steel"], 0.002))
            out.append(box("koven", a + 0.012, b - 0.012, FRONT - 0.002, FRONT + 0.004, 0.19, 0.765, m["glass"], 0.003))
            out.append(box("koven", a + 0.17, a + 0.29, FRONT - 0.002, FRONT + 0.003, 0.795, 0.835, m["glass"], 0.002))  # the clock
            for kx in (a + 0.075, b - 0.075):
                k = spun("koven", [(0, 0), (0.019, 0), (0.019, 0.016), (0.016, 0.022), (0, 0.022)], m["steel"], 32)
                k.data.transform(Matrix.Translation((kx, FRONT, 0.815)) @ Matrix.Rotation(math.radians(-90), 4, "X")); out.append(k)
            out += bar("koven", a + 0.06, b - 0.06, 0.735, FRONT + 0.004, m["steel"], 0.04, 0.014)
    out.append(box("kfront", 3.35 + g, X1, FRONT - 0.018, FRONT, lo, hi, m["oak"], 0.0015, 1.0, 2))  # filler to the wall
    # the sink, let in under the worktop, and its tap
    sx0, sx1, sy0, sy1 = SINK; cx, cy = (sx0 + sx1) / 2, (sy0 + sy1) / 2
    basin = box("ksink", sx0, sx1, sy0, sy1, 0.72, TOP - 0.04, m["steel"])
    bm = bmesh.new(); bm.from_mesh(basin.data); bm.normal_update()
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.normal.z > 0.9], context="FACES"); bm.to_mesh(basin.data); bm.free()
    flip(basin); out.append(basin)
    out.append(spun("ksink", [(0.034, 0.7208), (0, 0.7208)], m["darksteel"], 32, (cx, cy, 0)))
    tx, ty = cx, -7.315
    out.append(spun("ktap", [(0, TOP), (0.027, TOP), (0.027, TOP + 0.004), (0.022, TOP + 0.012), (0.021, TOP + 0.055), (0, TOP + 0.058)], m["chrome"], 40, (tx, ty, 0)))
    out.append(tube("ktap", [(tx, ty, TOP + 0.05), (tx, ty, TOP + 0.30), (tx, ty + 0.06, TOP + 0.385), (tx, ty + 0.15, TOP + 0.37), (tx, ty + 0.19, TOP + 0.29), (tx, ty + 0.195, TOP + 0.26)], 0.011, m["chrome"], res=16))
    out.append(tube("ktap", [(tx + 0.02, ty, TOP + 0.038), (tx + 0.05, ty + 0.004, TOP + 0.06), (tx + 0.075, ty + 0.008, TOP + 0.075)], 0.0045, m["chrome"]))
    # hob: black glass with its rings
    hx0, hx1 = HOB
    out.append(box("khob", hx0, hx1, -7.33, -6.86, TOP, TOP + 0.006, m["glass"], 0.002))
    for x, y, r in ((hx0 + 0.15, -7.19, 0.095), (hx1 - 0.15, -7.19, 0.075), (hx0 + 0.15, -6.99, 0.075), (hx1 - 0.15, -6.99, 0.095)):
        for rr in (r, r - 0.035):
            ring = spun("khob", [(rr, TOP + 0.0063), (rr - 0.0025, TOP + 0.0063)], m["mark"], 48, (x, y, 0))
            out.append(ring)
    for i in range(4):  # touch controls along the front
        out.append(spun("khob", [(0.007, TOP + 0.0063), (0.0055, TOP + 0.0063)], m["mark"], 24, (hx0 + 0.21 + i * 0.06, -6.895, 0)))
    # splashback: tiled from the worktop to the wall cupboards, and up the back of the nook
    sp = [box("ksplash", 0.15, X1, Y0, Y0 + 0.01, TOP, 1.45, m["splash"]), box("ksplash", NOOK[0], NOOK[1], Y0, Y0 + 0.01, 1.45, 2.20, m["splash"])]
    for o in sp: shift_uv(o, -0.15, -TOP)
    out += sp
    for x in (0.48, 2.43):  # sockets
        out.append(box("ksocket", x - 0.073, x + 0.073, Y0 + 0.01, Y0 + 0.019, 1.04, 1.126, m["white"], 0.003))
        for dx in (-0.035, 0.035):
            out.append(spun("ksocket", [(0.017, 0), (0.017, 0.002), (0, 0.002)], m["carcass"], 20, (0, 0, 0)))
            out[-1].data.transform(Matrix.Translation((x + dx, Y0 + 0.019, 1.083)) @ Matrix.Rotation(math.radians(-90), 4, "X"))
    return out


def wall_cupboards(m):
    out = []
    z0, z1, yf = 1.45, 2.20, -7.05
    for x0, x1, n in ((0.15, NOOK[0], 3), (NOOK[1], X1, 2)):
        out.append(box("kupper", x0, x1, Y0, yf - 0.018, z0, z1, m["white"], 0.002))
        xe = 3.35 if x1 == X1 else x1
        w = (xe - x0) / n
        for i in range(n):
            a, b = x0 + i * w + 0.0015, x0 + (i + 1) * w - 0.0015
            out.append(box("kupperfront", a, b, yf - 0.018, yf, z0 + 0.002, z1 - 0.002, m["white"], 0.0015, 1.0, 2))
            out += bar("khandle", (a + b) / 2 - 0.06, (a + b) / 2 + 0.06, z0 + 0.04, yf, m["black"], 0.025)
        if x1 == X1: out.append(box("kupperfront", 3.35 + 0.0015, X1, yf - 0.018, yf, z0 + 0.002, z1 - 0.002, m["white"], 0.0015, 1.0, 2))
    # over the fridge, to the same line
    out.append(box("kupper", -0.55, 0.15, Y0, -6.818, 2.03, z1, m["white"], 0.002))
    out.append(box("kupperfront", -0.548, 0.148, -6.818, -6.80, 2.032, z1 - 0.002, m["white"], 0.0015, 1.0, 2))
    out += bar("khandle", -0.26, -0.14, 2.065, -6.80, m["black"], 0.025)
    # an extractor drawn out from under the cupboards over the hob
    out.append(box("khood", HOB[0] + 0.03, HOB[1] - 0.03, -7.36, -7.035, 1.418, 1.45, m["steel"], 0.002))
    for x in (HOB[0] + 0.15, HOB[1] - 0.15):
        out.append(spun("khoodlamp", [(0, 1.4165), (0.022, 1.4165), (0.022, 1.418)], m["glow"], 24, (x, -7.28, 0)))
    # a strip of light under the left cupboards
    out.append(box("kstrip", 0.20, NOOK[0] - 0.05, -7.11, -7.095, 1.446, 1.45, m["glow"]))
    # the nook: an open oak shelf, lit underneath
    out.append(box("kshelf", NOOK[0] + 0.01, NOOK[1] - 0.01, Y0 + 0.01, -7.16, SHELF - 0.03, SHELF, m["oak"], 0.003))
    out.append(box("kstrip", NOOK[0] + 0.05, NOOK[1] - 0.05, -7.19, -7.178, SHELF - 0.034, SHELF - 0.03, m["glow"]))
    return out


def fridge(m):
    x0, x1 = -0.55, 0.15; s = m["steel"]
    out = [box("kfridge", x0, x1, Y0, -6.80, 0.012, 2.0, s, 0.008), box("kfridge", x0 + 0.03, x1 - 0.03, -6.86, -6.80, 0, 0.04, m["shadow"])]
    out += [box("kfridge", x0 + 0.002, x1 - 0.002, -6.80, -6.752, 0.80, 1.996, s, 0.006, 1.0, 3), box("kfridge", x0 + 0.002, x1 - 0.002, -6.80, -6.752, 0.045, 0.79, s, 0.006, 1.0, 3)]
    out += upright("kfridgehandle", x1 - 0.06, 1.0, 1.62, -6.752, m["steel"])
    out += bar("kfridgehandle", x0 + 0.12, x1 - 0.12, 0.735, -6.752, m["steel"], 0.035, 0.018)
    return out


# ------------------------------------------------------------- coffee maker
def coffee_maker(m):
    k = m["plastic"]; mx, my = MAKER; w, d = 0.22, 0.35
    parts = [slab("kmaker", [(x + mx, y + my) for x, y in rounded(w, d, 0.02)], TOP, TOP + 0.028, k, 0.004, 3)]
    ty = Y0 + 0.12 + 0.085  # the tower holds the water, at the back
    parts.append(slab("kmaker", [(x + mx, y + ty) for x, y in rounded(w, 0.17, 0.02)], TOP + 0.02, 1.32, k, 0.006, 3))
    parts.append(slab("kmaker", [(x + mx, y + my) for x, y in rounded(w, d, 0.025)], 1.18, 1.32, k, 0.008, 3))
    parts.append(spun("kmaker", [(0, PLATE - 0.003), (0.074, PLATE - 0.003), (0.075, PLATE - 0.001), (0.073, PLATE), (0, PLATE)], m["darksteel"], 48, (*CARAFE, 0)))
    parts.append(spun("kmaker", [(0, 1.165), (0.011, 1.165), (0.013, 1.18), (0, 1.18)], k, 24, (*CARAFE, 0)))  # where the coffee drips
    fy = my + d / 2
    parts.append(box("kmaker", mx - 0.075, mx + 0.075, fy - 0.001, fy + 0.004, 1.21, 1.29, m["steel"], 0.002))
    b = spun("kmaker", [(0, 0), (0.0085, 0), (0.0085, 0.004), (0.007, 0.006), (0, 0.006)], m["darksteel"], 24)
    b.data.transform(Matrix.Translation((mx + 0.045, fy + 0.004, 1.25)) @ Matrix.Rotation(math.radians(-90), 4, "X")); parts.append(b)
    parts.append(box("kmaker", mx + w / 2 - 0.001, mx + w / 2 + 0.003, ty - 0.05, ty + 0.04, 1.0, 1.26, m["smoke"], 0.0015))  # the water gauge
    return [join("kmaker", parts)]


def carafe(m):
    """The coffee pot: glass, a black collar, handle and lid, and coffee to 60 %. Base centre at the origin, then moved."""
    glass = material("carafeglass", (1, 1, 1), 0.02, Transmission_Weight=1.0, IOR=1.5)
    black = material("carafeblack", (0.02, 0.02, 0.022), 0.35)
    coffee = material("carafecoffee", (0.045, 0.016, 0.006), 0.08)
    outer = [(0.062, 0), (0.068, 0.004), (0.0705, 0.02), (0.0695, 0.06), (0.064, 0.095), (0.0565, 0.12), (0.0555, 0.15)]
    inner = [(r - 0.0025, z) for r, z in outer[1:]][::-1]
    inner = [(0.053, 0.15)] + inner[1:] + [(0.060, 0.0025)]
    parts = [lathe("carafe", [(0, 0)] + outer + inner + [(0, 0.0025)], glass, (0, 0, 0), 64)]
    parts.append(lathe("carafe", [(0, 0.0035), (0.0595, 0.0035), (0.0648, 0.008), (0.0668, 0.02), (0.066, 0.06), (0.0612, 0.09), (0, 0.09)], coffee, (0, 0, 0), 64))
    parts.append(lathe("carafe", [(0.0578, 0.110), (0.0612, 0.112), (0.0612, 0.136), (0.0578, 0.138), (0.0578, 0.110)], black, (0, 0, 0), 64))
    parts.append(lathe("carafe", [(0, 0.134), (0.0515, 0.134), (0.0515, 0.147), (0.0595, 0.148), (0.0595, 0.156), (0.045, 0.164), (0.016, 0.168), (0, 0.168)], black, (0, 0, 0), 48))
    parts.append(lathe("carafe", [(0, 0.1675), (0.009, 0.1675), (0.0095, 0.176), (0.007, 0.179), (0, 0.179)], black, (0, 0, 0), 24))
    parts.append(tube("carafe", [(0.059, 0, 0.128), (0.098, 0, 0.127), (0.114, 0, 0.098), (0.108, 0, 0.052), (0.069, 0, 0.034)], 0.0065, black, flat=1.7, res=16))
    for p in parts: room.apply_transform(p)
    o = join("carafe", parts)
    o.data.transform(Matrix.Translation((*CARAFE, PLATE)))
    return o


# ---------------------------------------------------------------- the table
def table(m):
    x, y, top = TABLE; oak = m["oak"]
    out = [spun("ktable", [(0, top - 0.026), (0.392, top - 0.026), (0.399, top - 0.021), (0.40, top - 0.013), (0.399, top - 0.005), (0.393, top), (0, top)], oak, 72, (x, y, 0))]
    out.append(spun("kpedestal", [(0, 0), (0.22, 0), (0.222, 0.008), (0.205, 0.018), (0.06, 0.045), (0.036, 0.075), (0.034, top - 0.07), (0.05, top - 0.045), (0.11, top - 0.026), (0, top - 0.026)], m["black"], 48, (x, y, 0)))
    for cx, cy, turn in ((x + 0.02, y + 0.58, 186), (x - 0.03, y - 0.59, 4)):
        out += chair(m, cx, cy, turn)
    # a bowl of fruit
    bx, by = x + 0.07, y + 0.06
    out.append(spun("kbowl", [(0, 0), (0.05, 0), (0.058, 0.004), (0.105, 0.045), (0.124, 0.074), (0.121, 0.077), (0.10, 0.05), (0.055, 0.011), (0, 0.0095)], m["cream"], 64, (bx, by, top)))
    apple = [(0, 0.008), (0.012, 0.001), (0.027, 0.003), (0.037, 0.016), (0.040, 0.034), (0.036, 0.054), (0.024, 0.066), (0.011, 0.066), (0.004, 0.060), (0, 0.059)]
    for a, mat, tilt in ((90, "apple", -6), (210, "green", 7), (330, "apple", 5)):  # three apples, and a lemon on them
        out.append(at(spun("kfruit", apple, m[mat], 24), bx + 0.047 * math.cos(math.radians(a)), by + 0.047 * math.sin(math.radians(a)), top + 0.010, a * 1.7, tilt))
    lemon = [(0, -0.048), (0.006, -0.044), (0.019, -0.034), (0.029, -0.016), (0.031, 0), (0.029, 0.016), (0.019, 0.034), (0.006, 0.044), (0, 0.048)]
    out.append(at(spun("kfruit", lemon, m["lemon"], 24), bx, by - 0.004, top + 0.094, 30, 0, 90))
    return out


def chair(m, x, y, turn):
    """A plain oak chair: the sitter faces +y before it is turned."""
    oak = m["oak"]; p = []
    for sx in (-1, 1):
        p.append(box("kchair", sx * 0.175 - 0.015, sx * 0.175 + 0.015, 0.145, 0.175, 0, 0.43, oak, 0.003))  # front legs
        back = box("kchair", sx * 0.175 - 0.015, sx * 0.175 + 0.015, -0.18, -0.15, 0, 0.86, oak, 0.003)
        back.data.transform(Matrix.Translation((0, -0.165, 0.43)) @ Matrix.Rotation(math.radians(5), 4, "X") @ Matrix.Translation((0, 0.165, -0.43)))
        p.append(back)
        p.append(box("kchair", sx * 0.175 - 0.012, sx * 0.175 + 0.012, -0.15, 0.145, 0.16, 0.185, oak, 0.002))  # stretchers
    p.append(slab("kchair", [(px, py) for px, py in rounded(0.43, 0.41, 0.03)], 0.43, 0.458, oak, 0.006, 3))
    rail = box("kchair", -0.20, 0.20, -0.205, -0.183, 0.64, 0.83, oak, 0.005)
    bm = bmesh.new(); bm.from_mesh(rail.data)
    bmesh.ops.subdivide_edges(bm, edges=[e for e in bm.edges if abs(e.verts[0].co.x - e.verts[1].co.x) > 0.3], cuts=8, use_grid_fill=True)
    bm.to_mesh(rail.data); bm.free()
    for v in rail.data.vertices: v.co.y += 0.045 * (v.co.x / 0.2) ** 2  # a broad back, curved round the sitter
    smooth(rail, 30); box_uv(rail)
    rail.data.transform(Matrix.Translation((0, -0.165, 0.43)) @ Matrix.Rotation(math.radians(5), 4, "X") @ Matrix.Translation((0, 0.165, -0.43)))
    p.append(rail)
    for o in p: at(o, x, y, 0, turn)
    return p


# ------------------------------------------------------------- small things
def things(m):
    out = []
    # a pour-over kettle, between the coffee maker and the hob
    kx, ky = 2.27, -7.19
    out.append(spun("kkettle", [(0, 0), (0.085, 0), (0.087, 0.006), (0.087, 0.014), (0.085, 0.016), (0, 0.016)], m["plastic"], 48, (kx, ky, TOP)))
    out.append(spun("kkettle", [(0, 0.016), (0.07, 0.016), (0.075, 0.022), (0.077, 0.06), (0.074, 0.11), (0.062, 0.135), (0.04, 0.146), (0, 0.148)], m["steel"], 48, (kx, ky, TOP)))
    out.append(spun("kkettle", [(0, 0.146), (0.012, 0.146), (0.014, 0.162), (0.009, 0.17), (0, 0.171)], m["oak"], 24, (kx, ky, TOP)))
    a = math.radians(150); u = Vector((math.cos(a), math.sin(a), 0))
    pt = lambda r, z, lift=0.0: tuple(Vector((kx, ky, TOP + z)) + u * r + Vector((0, 0, lift)))
    out.append(tube("kkettle", [pt(0.07, 0.035), pt(0.11, 0.06), pt(0.135, 0.14), pt(0.16, 0.168), pt(0.19, 0.16), pt(0.2, 0.15)], 0.0055, m["steel"], res=16))
    b = -u
    hp = lambda r, z: tuple(Vector((kx, ky, TOP + z)) + b * r)
    out.append(tube("kkettle", [hp(0.068, 0.125), hp(0.11, 0.124), hp(0.125, 0.09), hp(0.115, 0.05), hp(0.072, 0.04)], 0.007, m["plastic"], flat=1.6, res=16))
    # a cutting board leaning on the tiles
    board = slab("kboard", rounded(0.22, 0.36, 0.025), 0, 0.019, m["oak"], 0.004, 3)
    hole = spun("kboard", [(0.017, 0.0195), (0.014, 0.0195)], m["shadow"], 24, (0, 0.14, 0))
    for o in (board, hole):
        o.data.transform(Matrix.Translation((1.31, -7.335, TOP)) @ Matrix.Rotation(math.radians(96), 4, "X") @ Matrix.Translation((0, 0.18, 0)))
    out += [board, hole]
    # a crock of wooden spoons at the end of the counter
    cx, cy = 3.25, -7.24
    out.append(spun("kcrock", [(0, 0), (0.055, 0), (0.058, 0.008), (0.058, 0.155), (0.054, 0.158), (0.051, 0.155), (0.051, 0.012), (0, 0.012)], m["stoneware"], 48, (cx, cy, TOP)))
    for dx, dy, lean, h in ((-0.015, 0.01, (-14, 6), 0.29), (0.018, -0.008, (10, -8), 0.31), (0.002, 0.02, (3, 16), 0.27)):
        sp = [tube("kspoon", [(0, 0, 0.01), (0, 0, h)], 0.006, m["oak"]), spun("kspoon", [(0, -0.03), (0.016, -0.026), (0.022, -0.01), (0.022, 0.012), (0.014, 0.03), (0, 0.034)], m["oak"], 16, (0, 0, h + 0.025))]
        sp[1].data.transform(Matrix.Translation((0, 0, h + 0.025)) @ Matrix.Scale(0.32, 4, Vector((0, 1, 0))) @ Matrix.Translation((0, 0, -h - 0.025)))
        for o in sp: o.data.transform(Matrix.Translation((cx + dx, cy + dy, TOP)) @ Matrix.Rotation(math.radians(lean[0]), 4, "X") @ Matrix.Rotation(math.radians(lean[1]), 4, "Y"))
        out += sp
    # on the open shelf: mugs, and two canisters with oak lids
    mug = [(0, 0), (0.033, 0), (0.036, 0.003), (0.0385, 0.09), (0.036, 0.093), (0.0335, 0.09), (0.032, 0.008), (0, 0.007)]
    for i, x in enumerate((1.52, 1.635, 1.75)):
        mat = m["cream"] if i != 1 else m["terracotta"]
        out.append(spun("kmug", mug, mat, 40, (x, -7.27, SHELF)))
        out.append(tube("kmug", [(x + 0.036, -7.27, SHELF + 0.075), (x + 0.058, -7.27, SHELF + 0.07), (x + 0.06, -7.27, SHELF + 0.035), (x + 0.036, -7.27, SHELF + 0.022)], 0.0048, mat))
    for x, h in ((2.04, 0.17), (2.20, 0.13)):
        out.append(spun("kcanister", [(0, 0), (0.055, 0), (0.058, 0.006), (0.058, h - 0.004), (0.055, h), (0, h)], m["stoneware"], 48, (x, -7.27, SHELF)))
        out.append(spun("kcanister", [(0, h), (0.06, h), (0.06, h + 0.022), (0.057, h + 0.025), (0, h + 0.025)], m["oak"], 48, (x, -7.27, SHELF)))
    # a clock over the table
    out += clock(m)
    # cookbooks on a short shelf on the right wall
    sx = X1
    out.append(box("kbookshelf", sx - 0.21, sx, -5.45, -4.65, BOOKS - 0.026, BOOKS, m["oak"], 0.003))
    y = -5.42
    for i, (th, tall, deep, k) in enumerate(((0.032, 0.25, 0.19, 0), (0.026, 0.235, 0.18, 5), (0.041, 0.27, 0.2, 9), (0.022, 0.22, 0.17, 1), (0.035, 0.26, 0.19, 3), (0.028, 0.24, 0.18, 7))):
        out.append(box("kbook", sx - deep - 0.008, sx - 0.008, y, y + th, BOOKS, BOOKS + tall, m["books"][k], 0.0015, 1.0, 1)); y += th + 0.002
    out.append(spun("kvase", [(0, 0), (0.04, 0), (0.05, 0.03), (0.052, 0.08), (0.035, 0.13), (0.022, 0.15), (0.025, 0.162), (0.02, 0.163), (0, 0.13)], m["terracotta"], 40, (sx - 0.1, -4.82, BOOKS)))
    return out


def clock(m):
    """A wall clock on the left wall, at ten past ten. Built facing +z, then turned to face +x."""
    p = [lathe("kclock", [(0, -0.001), (0.158, -0.001), (0.16, 0.004), (0.16, 0.034), (0.157, 0.038), (0.147, 0.038), (0.145, 0.02), (0, 0.02)], m["oak"], (0, 0, 0), 64)]
    p.append(lathe("kclock", [(0.146, 0.0205), (0, 0.0205)], m["mat"], (0, 0, 0), 64))
    for i in range(12):
        a = math.radians(i * 30); big = i % 3 == 0
        tk = box("kclockhands", -0.003 if big else -0.0015, 0.003 if big else 0.0015, 0.112 if big else 0.122, 0.134, 0.021, 0.0218, m["black"])
        tk.data.transform(Matrix.Rotation(-a, 4, "Z")); p.append(tk)
    for ang, w, l, z in ((-305, 0.0045, 0.075, 0.0222), (-60, 0.003, 0.115, 0.0228)):  # hour hand at ten, minutes at two
        hd = box("kclockhands", -w / 2, w / 2, -0.015, l, z, z + 0.0012, m["black"]); hd.data.transform(Matrix.Rotation(math.radians(ang), 4, "Z")); p.append(hd)
    p.append(lathe("kclockhands", [(0, 0.0215), (0.006, 0.0215), (0.006, 0.025), (0, 0.025)], m["black"], (0, 0, 0), 16))
    for o in p:
        room.apply_transform(o)
        o.data.transform(Matrix.Translation((X0, TABLE[1], 1.92)) @ Matrix.Rotation(math.radians(90), 4, "Y") @ Matrix.Rotation(math.radians(90), 4, "Z"))
    return p


# ---------------------------------------------------------------- lights
def fittings(m):
    out = []
    for x, y, z in PENDANTS:
        out.append(spun("kpendant", [(0.143, z - 0.11), (0.146, z - 0.11), (0.135, z - 0.05), (0.11, z + 0.01), (0.065, z + 0.05), (0.03, z + 0.062), (0, z + 0.062)], m["black"], 64, (x, y, 0)))
        out.append(spun("kpendantin", [(0, z + 0.058), (0.03, z + 0.058), (0.063, z + 0.047), (0.107, z + 0.008), (0.132, z - 0.05), (0.143, z - 0.11)], m["white"], 64, (x, y, 0)))
        out.append(spun("kbulb", [(0, z - 0.045), (0.016, z - 0.04), (0.026, z - 0.02), (0.026, z + 0.0), (0.012, z + 0.02), (0.012, z + 0.03), (0, z + 0.03)], m["glow"], 24, (x, y, 0)))
        out.append(tube("kcord", [(x, y, z + 0.06), (x, y, H)], 0.003, m["black"]))
        out.append(spun("kcord", [(0, H - 0.014), (0.045, H - 0.014), (0.048, H - 0.004), (0.048, H), (0, H)], m["black"], 32, (x, y, 0)))
    cx, cy = CEILING
    out.append(spun("kceilinglight", [(0.186, H - 0.031), (0.196, H - 0.029), (0.201, H - 0.02), (0.201, H), (0, H)], m["white"], 72, (cx, cy, 0)))
    out.append(spun("kdiffuser", [(0, H - 0.058), (0.09, H - 0.055), (0.16, H - 0.043), (0.187, H - 0.031)], m["glow"], 72, (cx, cy, 0)))
    return out


def light(s):
    """The kitchen's lights: two pendants over the worktop, one on the ceiling, a strip under the cupboards."""
    def add(name, kind, power, at, size=0.0, size_y=None):
        li = bpy.data.lights.new(name, kind); li.energy = power; li.color = WARM
        if kind == "POINT": li.shadow_soft_size = size
        if kind == "AREA":
            li.shape = "RECTANGLE" if size_y else "DISK"; li.size = size
            if size_y: li.size_y = size_y
        o = bpy.data.objects.new(name, li); s.collection.objects.link(o); o.location = at
        return o
    for i, (x, y, z) in enumerate(PENDANTS):
        add(f"pendant{i}", "POINT", 13, (x, y, z - 0.012), 0.022)
    add("ceilinglight", "AREA", 26, (*CEILING, H - 0.061), 0.33)
    add("understrip", "AREA", 3.5, ((0.20 + NOOK[0] - 0.05) / 2, -7.103, 1.444), NOOK[0] - 0.05 - 0.20, 0.012)
    add("nookstrip", "AREA", 2, (sum(NOOK) / 2, -7.184, SHELF - 0.036), NOOK[1] - NOOK[0] - 0.10, 0.01)
    add("hoodlamps", "AREA", 2.5, (sum(HOB) / 2, -7.28, 1.414), 0.36, 0.05)


# ---------------------------------------------------------------- all
def build():
    m = materials()
    parts = shell(m) + doorway(m) + skirting(m) + counter(m) + wall_cupboards(m) + fridge(m) + coffee_maker(m) + table(m) + things(m) + fittings(m)
    plant = prop("potted_plant_04", (0.33, -7.2, TOP), 25, 0.36, "kplant")
    pot = carafe(m)
    # one object per name
    byname = {}
    for o in parts:
        byname.setdefault(o.name.split(".")[0], []).append(o)
    merged = []
    for k, v in byname.items():
        flags = v[0].get("interior")
        o = join(k, v) if len(v) > 1 else v[0]
        o.name = k
        if flags: o["interior"] = True
        merged.append(o)
    for o in merged:
        if any(mm and mm.name == "kitchenglow" for mm in o.data.materials):
            o.visible_shadow = False  # the lights sit inside the bulbs and diffusers
    return dict(fixed=merged, carafe=pot, plants=[plant])
