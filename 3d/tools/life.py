"""Models people, vehicles, trees and street furniture for the city.

    blender.nosync/bin/python tools/life.py [preview]

Writes public/scene/city/life.bin and life.json. Models stand at the origin,
z up, facing +y, in metres. Each vertex carries a small material number.
"""
import json, math, os, sys
import bpy, bmesh
import numpy as np
import pack
from mathutils import Matrix, Vector

HERE = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/..")
OUT = os.path.normpath(HERE + "/../public/scene/city")
PAINT, GLASS, BLACK, HEAD, TAIL, METAL, WHITE, RED, CABIN, SIGNAL = range(10)  # signal uses 9, 10 and 11
TRIM = 12
SKIN, HAIR, TOP, LEGS, SHOES, BAG = range(6)
bpy.ops.wm.read_factory_settings(use_empty=True)
COL = bpy.context.scene.collection
SLOTS = [bpy.data.materials.new(f"slot{i:02d}") for i in range(13)]  # numbers survive joining and cutting only with something behind them


class Mesh:
    """Triangles with a material number and normals smoothed by angle."""
    def __init__(s): s.v, s.f, s.m = [], [], []
    def add(s, verts, faces, mat):
        o = len(s.v); s.v += [tuple(p) for p in verts]
        for i, f in enumerate(faces): s.f.append(tuple(o + k for k in f)); s.m.append(mat[i] if isinstance(mat, list) else mat)
        return s
    def box(s, x0, x1, y0, y1, z0, z1, mat, taper=0.0):
        t = taper; v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0 + t, y0 + t, z1), (x1 - t, y0 + t, z1), (x1 - t, y1 - t, z1), (x0 + t, y1 - t, z1)]
        return s.add(v, [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], mat)
    def wheel(s, x, y, r, w, n=14):
        v, f, m = [], [], []
        for k, (rx, rr) in enumerate(((-w / 2, r * .62), (-w / 2, r * .93), (-w / 2 + .03, r), (w / 2 - .03, r), (w / 2, r * .93), (w / 2, r * .62))):
            v += [(x + rx, y + math.cos(a) * rr, r + math.sin(a) * rr) for a in [2 * math.pi * i / n for i in range(n)]]
        for k in range(5): f += [(k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i) for i in range(n)]; m += [BLACK] * n
        f += [tuple(range(n)), tuple(range(5 * n, 6 * n))[::-1]]; m += [METAL] * 2
        return s.add(v, f, m)
    def loft(s, rings, mats, caps=(None, None)):
        n = len(rings[0]); v = [p for r in rings for p in r]; f, m = [], []
        for k in range(len(rings) - 1):
            for i in range(n): f.append((k * n + i, k * n + (i + 1) % n, (k + 1) * n + (i + 1) % n, (k + 1) * n + i)); m.append(mats(k, i) if callable(mats) else mats)
        if caps[0] is not None: f.append(tuple(range(n))[::-1]); m.append(caps[0])
        if caps[1] is not None: f.append(tuple((len(rings) - 1) * n + i for i in range(n))); m.append(caps[1])
        return s.add(v, f, m)
    def build(s, name, angle=38):
        me = bpy.data.meshes.new(name); me.from_pydata(s.v, [], s.f)
        for q in SLOTS: me.materials.append(q)
        me.polygons.foreach_set("material_index", s.m); me.update()
        bm = bmesh.new(); bm.from_mesh(me); bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=.0005); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
        o = bpy.data.objects.new(name, me); COL.objects.link(o); me.polygons.foreach_set("use_smooth", [True] * len(me.polygons)); me.set_sharp_from_angle(angle=math.radians(angle)); return o


def lerp(y, pts):
    xs = [p[0] for p in pts]; return float(np.interp(y, xs, [p[1] for p in pts]))


KINDS = dict(
    # length, width, belt, roof, hood at the windscreen and at the nose, boot, wheel radius, wheels front and back,
    # then where glass meets body: foot and top of the rear window, top and foot of the windscreen
    sedan=dict(L=4.78, W=1.85, belt=.94, roof=1.45, hood=(.97, .74), boot=1.02, r=.335, axle=(1.42, -1.40), cab=(-1.72, -.98, .42, 1.22), pillars=(-.30, .55)),
    suv=dict(L=4.66, W=1.91, belt=1.08, roof=1.68, hood=(1.10, .92), boot=1.12, r=.37, axle=(1.40, -1.34), cab=(-2.18, -1.86, .42, 1.18), pillars=(-1.02, -.18, .62)),
    hatch=dict(L=4.18, W=1.79, belt=.97, roof=1.50, hood=(1.0, .78), boot=1.05, r=.325, axle=(1.28, -1.26), cab=(-1.98, -1.50, .40, 1.14), pillars=(-.72, .52)),
    van=dict(L=5.35, W=2.02, belt=1.18, roof=2.05, hood=(1.22, .98), boot=1.25, r=.36, axle=(1.72, -1.55), cab=(-2.62, -2.50, 1.02, 1.82), pillars=(-1.6, -.45, 1.05)),
)


def car(kind):
    """One smooth skin from sill to roof, with the wheel arches cut out of it."""
    k = KINDS[kind]; h = k["L"] / 2; W = k["W"] / 2; belt, roof, r = k["belt"], k["roof"], k["r"]; c0, c1, c2, c3 = k["cab"]; hood0, hood1 = k["hood"]; boot = k["boot"]
    def wide(y): return W * float(np.interp(y, [-h, -h + .08, -h + .35, -h + 1.1, h - 1.2, h - .42, h - .12, h], [.80, .90, .965, 1, 1, .95, .84, .70]))
    def deck(y): return float(np.interp(y, [-h, -h + .05, -h + .2, c0, c3, (c3 + h) / 2, h - .28, h - .08, h], [boot - .14, boot - .05, boot - .01, boot, hood0, (hood0 + hood1) / 2 + .035, hood1, hood1 - .045, hood1 - .12]))
    def low(y): return float(np.interp(y, [-h, -h + .25, h - .3, h], [.40, .25, .22, .30]))
    ys = sorted({-h, -h + .03, -h + .10, -h + .22, -h + .45, c0 - .02, c0, (c0 + c1) / 2, c1, c1 + .06, *k["pillars"], *[p + .07 for p in k["pillars"]], (c1 + c2) / 2, c2 - .06, c2, (c2 + c3) / 2, c3, c3 + .03, h - .9, h - .62, h - .42, h - .26, h - .12, h - .04, h}); rings, info = [], []
    for y in ys:
        w, t, b = wide(y), deck(y), low(y); up = float(np.interp(y, [c0, c1, c2, c3], [0, 1, 1, 0])); crown = t + (roof - t) * (up if c0 <= y <= c3 else 0); be = min(t, belt) if up == 0 else belt + (t - belt) * (1 - up) * .6
        tw = W * (.74 if kind != "van" else .84); side = w * .955; e = side - .012 + (tw - side) * up  # the cabin leans in as it rises
        top = be + (crown - be) * .88 if up > .02 else t - .012; mid = b + (be - b) * .52
        half = [(w * .80, b), (w * .95, b + .05), (w * .99, b + .15), (w, mid), (w * .992, be - .13), (side, be - .02), (side - .03, be + .012 * (up > 0)), (side - .045 + (e - side + .02) * .96, top), (e - .06, crown - .035 if up > .02 else t - .004), (e * .62, crown - .006 if up > .02 else t + .012), (0, crown + .006 if up > .02 else t + .02)]
        rings.append([(x, y, z) for x, z in half] + [(-x, y, z) for x, z in half[:-1][::-1]]); info.append(y)
    n = len(rings[0]); pill = k["pillars"]; rear_glass = kind != "van"; blind = {"van": (-9, pill[-1])}.get(kind, (9, 9))
    def mat(q, i):
        a, b = info[q], info[q + 1]; y = (a + b) / 2; j = min(i, n - 2 - i) if i < n - 1 else -1
        if i == n - 1 or j == 0: return BLACK
        if j == 1: return TRIM if -h + .5 < y < h - .5 else PAINT
        if j == 6 and c0 + .10 < y < c3 - .12 and c1 - .6 < y:
            if any(p - .001 <= a and b <= p + .071 for p in pill): return BLACK
            return PAINT if blind[0] < y < blind[1] or a < c1 + .05 and b <= c1 + .061 and kind == "sedan" else GLASS
        if j in (7, 8, 9) and c2 + .02 < y < c3: return GLASS
        if j in (7, 8, 9) and c0 < y < c1 and rear_glass: return GLASS
        if j in (2, 3) and y > h - .14: return BLACK if j == 2 else PAINT
        return PAINT
    m = Mesh(); m.loft(rings, mat, (PAINT, PAINT)); body = m.build("body", 34)
    # arches
    for y in k["axle"]:
        bpy.ops.mesh.primitive_cylinder_add(vertices=28, radius=r + .055, depth=k["W"] + 1, location=(0, y, r + .01), rotation=(0, math.pi / 2, 0)); cut = bpy.context.object
        [cut.data.materials.append(q) for q in SLOTS]; bo = body.modifiers.new("arch", "BOOLEAN"); bo.operation = "DIFFERENCE"; bo.object = cut; bo.solver = "EXACT"; bo.material_mode = "INDEX"
        bpy.context.view_layer.objects.active = body; bpy.ops.object.modifier_apply(modifier="arch"); bpy.data.objects.remove(cut)
    me = body.data; assert [q.name for q in me.materials] == [q.name for q in SLOTS]
    for p in me.polygons:  # the inside of the arches is dark
        c = p.center
        if any(abs(math.hypot(c.y - y, c.z - r - .01) - (r + .055)) < .012 and abs(p.normal.x) < .5 for y in k["axle"]): p.material_index = BLACK
    d = Mesh(); nose = hood1
    for x in (-1, 1):
        def slab(x0, x1, *rest): d.box(min(x * x0, x * x1), max(x * x0, x * x1), *rest)
        # lamps wrap round the corners of the body
        def strip(line, z0, z1, mat, slope=0.0):
            v = [(x * a, y, z) for a, y in line for z in (z0, z1)]; m_ = len(line); lift = [(i // 2) / (m_ - 1) * slope for i in range(len(v))]; v = [(p[0], p[1], p[2] + q) for p, q in zip(v, lift)]
            d.add(v, [(2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1) for i in range(m_ - 1)], mat)
        out = lambda y, e=.010: wide(y) * .995 + e
        strip([(W * .36, h + .008), (W * .56, h + .010), (W * .70, h + .004), (out(h - .04), h - .04), (out(h - .12), h - .12), (out(h - .25), h - .25)], nose - .25, nose - .135, HEAD, .035)
        strip([(W * .40, -h - .008), (W * .60, -h - .010), (W * .80, -h - .004), (out(-h + .04), -h + .04), (out(-h + .12), -h + .12), (out(-h + .26), -h + .26)], boot - .33, boot - .17, TAIL, .01)
        slab(W - .03, W + .16, c3 - .52, c3 - .40, belt + .02, belt + .15, PAINT); slab(W + .01, W + .15, c3 - .405, c3 - .395, belt + .035, belt + .135, BLACK)
        for y in k["axle"]: tyre(d, x * (W - .125), y, r, .23, x)
    d.box(-W * .34, W * .34, h - .05, h + .008, nose - .30, nose - .145, BLACK); d.box(-W * .58, W * .58, h - .06, h + .006, .26, .40, BLACK); d.box(-.26, .26, h - .02, h + .016, .43, .53, WHITE); d.box(-.26, .26, -h - .012, -h + .02, boot - .47, boot - .36, WHITE); d.box(-W * .62, W * .62, -h - .004, -h + .06, .30, .42, BLACK)
    if kind in ("suv", "hatch"): d.box(-W * .60, W * .60, c1 - .28, c1 + .02, roof - .035, roof + .012, PAINT)
    if kind == "suv":
        for x in (-1, 1): d.box(min(x * W * .66, x * (W * .66 + .04)), max(x * W * .66, x * (W * .66 + .04)), c1 + .1, c2 - .05, roof - .01, roof + .045, METAL)
    parts = d.build("parts", 34); return weld(kind, [body, parts])


def tyre(m, x, y, r, w, side, n=22):
    """A tyre, and a rim with spokes on the outside."""
    v, f, t = [], [], []
    for rx, rr in ((-w / 2, r * .60), (-w / 2, r * .92), (-w / 2 + .03, r), (w / 2 - .03, r), (w / 2, r * .92), (w / 2 - .012, r * .68)): v += [(x + rx * side, y + math.cos(a) * rr, r + math.sin(a) * rr) for a in [2 * math.pi * i / n for i in range(n)]]
    for q in range(5): f += [(q * n + i, q * n + (i + 1) % n, (q + 1) * n + (i + 1) % n, (q + 1) * n + i) for i in range(n)]; t += [BLACK] * n
    m.add(v, f, t); o = x + (w / 2 - .035) * side; m.add([(o, y + math.cos(2 * math.pi * i / n) * r * .69, r + math.sin(2 * math.pi * i / n) * r * .69) for i in range(n)], [tuple(range(n))], BLACK)
    for i in range(5):
        a = 2 * math.pi * i / 5 + .3; ca, sa = math.cos(a), math.sin(a); p = lambda u, q, z: (o + z * side, y + ca * u - sa * q, r + sa * u + ca * q); m.add([p(.02, -.032, .022), p(r * .66, -.05, .012), p(r * .66, .05, .012), p(.02, .032, .022)], [(0, 1, 2, 3)], METAL)
    n2 = 10; m.add([(o + .026 * side, y + math.cos(2 * math.pi * i / n2) * .05, r + math.sin(2 * math.pi * i / n2) * .05) for i in range(n2)], [tuple(range(n2))], METAL)
    ring = [(o + .012 * side, y + math.cos(2 * math.pi * i / n) * q, r + math.sin(2 * math.pi * i / n) * q) for q in (r * .62, r * .69) for i in range(n)]; m.add(ring, [(i, (i + 1) % n, n + (i + 1) % n, n + i) for i in range(n)], METAL)


def weld(name, objs):
    """Join without merging, keeping each part's own shading."""
    bpy.context.view_layer.update()
    for x in bpy.context.selected_objects: x.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]; bpy.ops.object.join(); o = bpy.context.view_layer.objects.active; o.name = name; return o


def coach(name, L, W, H, red, doors):
    """Bus or one long streetcar: rounded box, window band, skirts."""
    m = Mesh(); h = L / 2; w = W / 2; ys = [(-h, .30), (-h + .12, .12), (-h + .45, 0), (h - .45, 0), (h - .12, .12), (h, .30)]; z = [.32, .42, 1.05, 1.12, 2.45, 2.55, H - .18, H - .04, H]; rings = []
    for y, e in ys:
        s = [(w - .03, z[0]), (w, z[1]), (w, z[2]), (w, z[3]), (w - .02, z[4]), (w - .03, z[5]), (w - .07, z[6]), (w - .22, z[7]), (w - .45, z[8])]; rings.append([(max(a - e, .1), y, b) for a, b in s] + [(-max(a - e, .1), y, b) for a, b in s[::-1]])
    def mat(k, i):
        i = min(i, 16 - i) if i < 17 else 99
        if i == 99: return BLACK
        if i == 3: return CABIN
        return (RED if i in (0, 1, 2, 4) else WHITE) if red == 1 else (WHITE if i in (0, 1, 2) else RED)
    m.loft(rings, mat, (RED, RED)); n = int(L / 1.6)
    for x in (-1, 1):  # posts between windows
        for i in range(1, n):
            y = -h + L * i / n; m.box(min(x * (w - .05), x * (w + .006)), max(x * (w - .05), x * (w + .006)), y - .05, y + .05, 1.1, 2.48, BLACK)
        for y in doors: m.box(min(x * (w - .05), x * (w + .012)), max(x * (w - .05), x * (w + .012)), y - .68, y + .68, .40, 2.42, CABIN); m.box(min(x * (w - .05), x * (w + .02)), max(x * (w - .05), x * (w + .02)), y - .03, y + .03, .40, 2.42, BLACK)
        m.box(min(x * .55, x * .95), max(x * .55, x * .95), h - .10, h + .02, .62, .80, HEAD); m.box(min(x * .70, x * 1.0), max(x * .70, x * 1.0), -h - .02, -h + .1, .75, .98, TAIL)
    m.box(-w + .34, w - .34, h - .14, h + .012, 1.12, 2.50, GLASS); m.box(-w + .34, w - .34, -h - .012, -h + .14, 1.25, 2.45, GLASS); m.box(-.75, .75, h - .10, h + .016, 2.56, 2.82, HEAD if L > 20 else CABIN)
    if L > 20:
        for y in (-9.3, -3.1, 3.1, 9.3): m.box(-w - .006, w + .006, y - .22, y + .22, .36, H - .10, BLACK)
        for y in (-12, -6.2, 0, 6.2, 12): m.box(-w + .12, w - .12, y - 1.0, y + 1.0, .04, .45, BLACK)
        m.box(-.7, .7, -5, 5, H - .03, H + .26, METAL); m.box(-.8, .8, 1.6, 1.75, H + 1.05, H + 1.10, BLACK); m.box(-.04, .04, .3, .42, H, H + .6, BLACK); m.box(-.03, .03, .4, 1.7, H + .52, H + .60, BLACK)
    else:
        for x in (-1, 1):
            for y in (h - 2.7, -h + 3.2): m.wheel(x * (w - .16), y, .48, .28)
        m.box(-.8, .8, -h + 1.5, -h + 4.5, H - .03, H + .22, WHITE)
    return m.build(name, 30)


def truck():
    m = Mesh(); m.box(-1.15, 1.15, -3.4, 1.55, .85, 3.25, WHITE); m.box(-1.10, 1.10, -3.3, 3.2, .52, .86, BLACK)
    rings = [[(1.04 - e, y, z) for y, z in ((1.7, .5), (1.7 + 0, 2.35 - e), (2.25 + q, 2.40 - e), (3.0 + q, 1.45), (3.45 + q, 1.30 - e), (3.5 + q, .5))] for e, q in ((.08, 0),)]
    side = [(1.70, .5), (1.70, 2.38), (2.35, 2.38), (2.95, 1.50), (3.40, 1.32), (3.48, .5)]; v = [(1.04, y, z) for y, z in side] + [(-1.04, y, z) for y, z in side]; n = len(side)
    m.add(v, [tuple(range(n)), tuple(range(n, 2 * n))[::-1]] + [(i, (i + 1) % n, (i + 1) % n + n, i + n) for i in range(n)], [PAINT] * 2 + [PAINT, PAINT, GLASS, PAINT, PAINT, BLACK])
    for x in (-1, 1):
        m.box(min(x * 1.03, x * 1.05), max(x * 1.03, x * 1.05), 1.95, 2.60, 1.45, 2.15, GLASS); m.box(min(x * .62, x * .95), max(x * .62, x * .95), 3.40, 3.50, .78, .98, HEAD); m.box(min(x * .85, x * 1.1), max(x * .85, x * 1.1), -3.43, -3.38, .9, 1.1, TAIL)
        for y in (2.55, -2.2): m.wheel(x * .95, y, .44, .26)
    return m.build("truck")


def person(name, faces, woman):
    j = {"pelvis": (0, 0, .95, .135 + .012 * woman, .105), "waist": (0, .005, 1.12, .118 - .012 * woman, .088), "chest": (0, 0, 1.34, .152 - .02 * woman, .105), "base": (0, -.01, 1.455, .085, .065), "neck": (0, .0, 1.52, .047, .048), "jaw": (0, .022, 1.585, .060, .078), "head": (0, .012, 1.655, .076, .098), "crown": (0, -.004, 1.738, .058, .076)}
    for s, n in ((1, "L"), (-1, "R")):
        j |= {"hip" + n: (.085 * s, 0, .88, .082, .085), "knee" + n: (.094 * s, .012, .50, .056, .060), "shin" + n: (.096 * s, -.012, .30, .048, .052), "ankle" + n: (.096 * s, -.02, .085, .036, .040), "toe" + n: (.104 * s, .125, .040, .040, .030),
              "shoulder" + n: (.178 * s, -.005, 1.415, .060 - .006 * woman, .058), "elbow" + n: (.222 * s, -.012, 1.135, .043, .043), "wrist" + n: (.236 * s, .040, .895, .029, .032), "hand" + n: (.236 * s, .062, .815, .024, .038)}
    e = [("pelvis", "waist"), ("waist", "chest"), ("chest", "base"), ("base", "neck"), ("neck", "jaw"), ("jaw", "head"), ("head", "crown")]
    for n in "LR": e += [("pelvis", "hip" + n), ("hip" + n, "knee" + n), ("knee" + n, "shin" + n), ("shin" + n, "ankle" + n), ("ankle" + n, "toe" + n), ("base", "shoulder" + n), ("shoulder" + n, "elbow" + n), ("elbow" + n, "wrist" + n), ("wrist" + n, "hand" + n)]
    k = list(j); me = bpy.data.meshes.new(name); me.from_pydata([j[q][:3] for q in k], [(k.index(a), k.index(b)) for a, b in e], []); o = bpy.data.objects.new(name, me); COL.objects.link(o); bpy.context.view_layer.objects.active = o
    sk = o.modifiers.new("skin", "SKIN"); sk.use_smooth_shade = True; sk.branch_smoothing = .4
    for i, q in enumerate(k): me.skin_vertices[0].data[i].radius = j[q][3:]
    me.skin_vertices[0].data[0].use_root = True; o.modifiers.new("sub", "SUBSURF").levels = 2
    d = bpy.context.evaluated_depsgraph_get(); m2 = bpy.data.meshes.new_from_object(o.evaluated_get(d)); o.modifiers.clear(); o.data = m2
    dec = o.modifiers.new("dec", "DECIMATE"); tris = sum(len(p.vertices) - 2 for p in m2.polygons); dec.ratio = faces / tris; dec.use_symmetry = True
    d = bpy.context.evaluated_depsgraph_get(); m3 = bpy.data.meshes.new_from_object(o.evaluated_get(d)); o.modifiers.clear(); o.data = m3
    bm = bmesh.new(); bm.from_mesh(m3); bmesh.ops.triangulate(bm, faces=bm.faces)
    for f in bm.faces:
        c = f.calc_center_median(); f.smooth = True
        f.material_index = (HAIR if (c.z > (1.53 if woman > .5 else 1.60) and c.y < .012) or (c.z > 1.63 and c.y < .05) or c.z > 1.715 else SKIN) if c.z > 1.49 else SKIN if abs(c.x) > .19 and c.z < .90 else SHOES if c.z < .085 else LEGS if c.z < .955 else TOP
    bm.to_mesh(m3); bm.free()
    b = Mesh()
    if faces > 200: b.box(-.14, .14, -.27, -.10, 1.02, 1.44, BAG, .03)
    else: b.box(-.14, .14, -.25, -.10, 1.02, 1.42, BAG)
    bo = b.build("bag"); m = bmesh.new(); m.from_mesh(m3); m.from_mesh(bo.data); m.to_mesh(m3); m.free(); bpy.data.objects.remove(bo); return o


def tree(name, seed, height=8.6, wood=True, cards=260, size=.80):
    """A street tree grown branch by branch. Cards stand at the ends of the twigs: leaves in summer, bare twigs in winter."""
    rng = np.random.default_rng(seed); m = Mesh(); tips = []
    def limb(p, d, length, r0, level):
        n = {0: 8, 1: 5, 2: 3, 3: 3}[level]; steps = {0: 6, 1: 4, 2: 2, 3: 1}[level]; rings = []; q = p.copy(); dd = d.normalized(); kids = []
        for i in range(steps + 1):
            t = i / steps; r = r0 * (1 - t * (.62 if level == 0 else .78)) * (1 + (.55 * (1 - t) ** 12 if level == 0 else 0)); f = dd.to_track_quat("Z", "Y").to_matrix(); rings.append([tuple(q + f @ Vector((math.cos(a) * r, math.sin(a) * r, 0))) for a in [2 * math.pi * k / n for k in range(n)]])
            if i == steps: break
            if level == 0 and t > .26 or level > 0 and t > .18: kids.append((q.copy(), dd.copy(), r, t))
            bend = Vector(rng.normal(0, .055 + .075 * level, 3)); dd = (dd + bend + Vector((0, 0, .10 if level else .02))).normalized(); q = q + dd * (length / steps)
        if wood and level < 3: m.loft(rings, 0)
        if level >= 2: tips.append((q.copy(), dd.copy()))
        if level >= 3: return
        for c, cd, cr, t in kids + [(q.copy(), dd.copy(), r0 * .3, 1.0)]:
            for _ in range({0: 3, 1: 2, 2: 1}[level]):
                a = rng.uniform(0, 2 * math.pi); side = Vector((math.cos(a), math.sin(a), rng.uniform(-.1, .35))); side = (side - cd * side.dot(cd)).normalized(); out = (cd * rng.uniform(.35, .75) + side).normalized()
                limb(c + dd * rng.uniform(-.05, .15) * (length / steps), out, length * {0: .40, 1: .55, 2: .55}[level] * (1.15 - .5 * t) * rng.uniform(.8, 1.15), cr * .62, level + 1)
    limb(Vector((0, 0, -.1)), Vector((.02, .01, 1)), height * .74, .15, 0); o = m.build(name) if wood else Mesh().box(-.12, .12, -.12, .12, 0, height * .5, 0, .04).build(name)
    P = np.array([t[0][:] for t in tips]); D = np.array([t[1][:] for t in tips]); c = np.array([P[:, 0].mean(), P[:, 1].mean(), P[:, 2].mean() - .4]); ext = np.abs(P - c).max(0) + .1; pick = rng.choice(len(P), cards, replace=len(P) < cards); V, N, U, F = [], [], [], []
    for i in pick:
        p = P[i] + rng.normal(0, .10, 3); out = (p - c) / ext; out /= np.linalg.norm(out) + 1e-6; up = D[i] + rng.normal(0, .35, 3); up /= np.linalg.norm(up); f = np.cross(up, rng.normal(0, 1, 3)); f /= np.linalg.norm(f); t = np.cross(up, f); s = size * rng.uniform(.75, 1.2); k = len(V); hh = rng.random()
        for x, y in ((-1, 0), (1, 0), (1, 2), (-1, 2)): V.append(p - up * s * .55 + t * x * s + up * y * s); N.append(out * .75 + f * .25 * (1 if f @ out > 0 else -1) + np.array([0, 0, .25])); U.append((x * .5 + .5, y * .5, hh))
        F += [(k, k + 1, k + 2), (k, k + 2, k + 3)]
    print(name, len(P), "twigs", "crown", np.round(c, 1), np.round(ext, 1)); o["leaves"] = 1; LEAVES[name] = (np.array(V), np.array(N), np.array(U), np.array(F)); return o


def umbrella():
    m = Mesh(); n = 8; rings = [[(math.cos(2 * math.pi * i / n) * r, math.sin(2 * math.pi * i / n) * r, z) for i in range(n)] for r, z in ((.015, 2.17), (.22, 2.145), (.40, 2.06), (.53, 1.93))]
    m.loft(rings, PAINT); m.box(-.007, .007, -.007, .007, 1.12, 2.2, BLACK); return m.build("umbrella", 10)


def street():
    """Small things on the pavement."""
    out = []; R = lambda z, r, n=12, x=0, y=0: [(x + math.cos(2 * math.pi * i / n) * r, y + math.sin(2 * math.pi * i / n) * r, z) for i in range(n)]
    m = Mesh(); m.loft([R(0, .15), R(.06, .15), R(.07, .105), R(.46, .10), R(.48, .135), R(.52, .13), R(.60, .085), R(.66, .03)], RED, (None, RED)); m.box(-.21, .21, -.05, .05, .34, .44, RED); m.box(-.05, .05, .08, .17, .32, .42, RED); out.append(m.build("hydrant"))
    m = Mesh(); m.box(-.34, .34, -.30, .30, .04, 1.18, TRIM, .02); m.box(-.36, .36, -.32, .32, 1.16, 1.24, BLACK, .03); m.box(-.24, .24, .285, .31, .84, 1.02, BLACK); m.box(-.36, .36, -.32, .32, 0, .06, BLACK); out.append(m.build("bin"))
    m = Mesh(); m.box(-.28, .28, -.30, .30, .10, 1.12, RED, .0); v = [(-.28, -.30, 1.12), (.28, -.30, 1.12), (.28, .30, 1.12), (-.28, .30, 1.12), (-.28, -.30, 1.30), (.28, -.30, 1.30), (.28, .12, 1.36), (-.28, .12, 1.36)]; m.add(v, [(4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], RED); m.box(-.20, .20, .27, .315, 1.02, 1.09, BLACK)
    for x in (-.22, .22): m.box(x - .03, x + .03, -.24, .24, 0, .12, BLACK)
    out.append(m.build("mailbox"))
    m = Mesh()
    for y in (-.18, -.06, .06, .18): m.box(-.85, .85, y - .05, y + .05, .43, .47, WHITE)
    for z in (.62, .75, .88): m.box(-.85, .85, -.30 - (z - .62) * .2, -.26 - (z - .62) * .2, z - .05, z + .05, WHITE)
    for x in (-.7, .7): m.box(x - .03, x + .03, -.26, .22, 0, .43, BLACK); m.box(x - .03, x + .03, -.33, -.24, .4, .95, BLACK)
    out.append(m.build("bench"))
    m = Mesh(); m.loft([R(0, .10, 8), R(.9, .085, 8), R(1.0, .05, 8)], BLACK, (None, BLACK)); m.loft([R(1.0, .035, 8), R(1.02, .22, 8), R(1.10, .22, 8), R(1.12, .03, 8)], METAL, (None, METAL)) if False else None; out.append(m.build("bollard"))
    return out


def lamp():
    m = Mesh(); n = 8; R = lambda x, y, z, r: [(x + math.cos(2 * math.pi * i / n) * r, y + math.sin(2 * math.pi * i / n) * r, z) for i in range(n)]
    m.loft([R(0, 0, 0, .13), R(0, 0, .5, .12), R(0, 0, .55, .085), R(0, 0, 7.6, .055)], METAL); m.add([(-.03, 0, 7.45), (.03, 0, 7.45), (.03, 0, 7.55), (-.03, 0, 7.55), (-.025, 1.9, 7.95), (.025, 1.9, 7.95), (.025, 1.9, 8.02), (-.025, 1.9, 8.02)], [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)], METAL)
    m.box(-.15, .15, 1.75, 2.45, 7.94, 8.05, METAL, .03); m.box(-.11, .11, 1.82, 2.38, 7.915, 7.94, HEAD); return m.build("lamp")


def signal():
    m = Mesh(); n = 8; R = lambda z, r: [(math.cos(2 * math.pi * i / n) * r, math.sin(2 * math.pi * i / n) * r, z) for i in range(n)]
    m.loft([R(0, .12), R(.4, .1), R(5.6, .06)], METAL); m.box(-.03, .03, 0, 3.4, 5.35, 5.42, METAL)
    for y, z in ((3.2, 4.75), (0, 3.1)):
        x = 0 if y else .28; m.box(x - .19, x + .19, y - .13, y + .10, z - .12, z + 1.02, RED)
        for i in range(3): m.box(x - .11, x + .11, y - .165, y - .13, z + .02 + i * .31, z + .24 + i * .31, SIGNAL + i)
    return m.build("signal")


LEAVES = {}


def main():
    made = [car("sedan"), car("suv"), car("hatch"), car("van"), truck(), coach("bus", 12.2, 2.55, 3.15, 1, (4.6, -1.0)), coach("streetcar", 30.2, 2.54, 3.45, 2, (-11.5, -5.6, 1.4, 5.6, 11.3)), person("man", 1300, 0), person("woman", 1300, 1), person("far", 170, .4), tree("tree", 3), tree("treefar", 5, wood=False, cards=46, size=1.55), lamp(), signal(), umbrella(), *street()]
    far = Mesh(); far.box(-.9, .9, -2.3, 2.3, .28, .95, PAINT, .06); far.box(-.78, .78, -1.5, 1.1, .95, 1.5, GLASS, .22); far.box(-.55, .55, -1.2, .6, 1.49, 1.52, PAINT); far.box(-.8, .8, 2.27, 2.33, .6, .75, HEAD); far.box(-.8, .8, -2.33, -2.27, .68, .82, TAIL); made.append(far.build("carfar"))
    if "preview" in sys.argv: return preview(made)
    b = bytearray(); info = {}
    def put(a):
        while len(b) % 4: b.append(0)
        o = len(b); b.extend(a.tobytes()); return [o, int(a.size)]
    for o in made:
        me = o.data; me.calc_loop_triangles(); nt = len(me.loop_triangles); tl = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get("loops", tl); tm = np.empty(nt, np.int32); me.loop_triangles.foreach_get("material_index", tm)
        lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv); co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3); nr = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get("vector", nr); nr = nr.reshape(-1, 3)
        p = np.round(co[lv[tl]] * 1000).astype(np.int16); n = np.round(nr[tl] * 127).astype(np.int8); m = np.repeat(tm, 3).astype(np.int8)[:, None]; _, first, inv = np.unique(np.concatenate([p, n, m], 1), axis=0, return_index=True, return_inverse=True)
        pos = np.c_[p[first], np.zeros(len(first), np.int16)].astype(np.int16); nor = np.c_[n[first], m[first]].astype(np.int8); info[o.name] = dict(position=put(pos), normal=put(nor), index=put(inv.ravel().astype(np.uint16)))
        if o.name in LEAVES:
            V, N, U, F = LEAVES[o.name]; N = N / np.linalg.norm(N, axis=1)[:, None]; info[o.name]["leaves"] = dict(position=put(np.c_[np.round(V * 1000), np.round(U[:, 2] * 30000)].astype(np.int16)), normal=put(np.c_[np.round(N * 127), np.zeros(len(N))].astype(np.int8)), uv=put(np.round(U[:, :2] * 255).astype(np.uint8)), index=put(F.astype(np.uint16)))
        print(o.name, len(first), "points", nt, "triangles")
    pack.write(OUT + "/life.bin", b); json.dump(info, open(OUT + "/life.json", "w"), separators=(",", ":")); print(len(b) // 1024, "KB")


def preview(made):
    """Three pictures of everything, for a look before it goes into the page."""
    cols = [(.45, .03, .03), (.02, .025, .03), (.02, .02, .02), (1, 1, .9), (.8, .02, .02), (.4, .4, .42), (.8, .8, .8), (.7, .03, .03), (.05, .06, .07), (.9, 0, 0), (.9, .6, 0), (0, .8, .2), (.06, .06, .065)]; pc = [(.6, .4, .3), (.08, .05, .03), (.2, .25, .4), (.05, .06, .1), (.03, .03, .03), (.4, .1, .05)]; s = bpy.context.scene
    def mats(c, r):
        out = []
        for q in c: m = bpy.data.materials.new("m"); m.use_nodes = True; e = m.node_tree.nodes["Principled BSDF"]; e.inputs["Base Color"].default_value = (*q, 1); e.inputs["Roughness"].default_value = r; out.append(m)
        return out
    A, B = mats(cols, .22), mats(pc, .8); by = {o.name: o for o in made}; leaf = mats([(.05, .09, .02)], .8)[0]
    for o in made:
        who = np.empty(len(o.data.polygons), np.int32); o.data.polygons.foreach_get("material_index", who); o.data.materials.clear()
        for m in (B if o.name in ("man", "woman", "far") else A): o.data.materials.append(m)
        o.data.polygons.foreach_set("material_index", who)
        o.hide_render = True
    pl = Mesh().box(-90, 90, -60, 90, -.1, 0, 0).build("floor"); pl.data.materials.append(mats([(.3, .3, .3)], .9)[0])
    w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (.5, .6, .8, 1); su = bpy.data.lights.new("s", "SUN"); su.energy = 4; so = bpy.data.objects.new("s", su); so.rotation_euler = (.7, .4, 0); COL.objects.link(so)
    c = bpy.data.cameras.new("c"); co = bpy.data.objects.new("c", c); COL.objects.link(co); s.camera = co; s.render.engine = "CYCLES"; s.cycles.samples = 32; s.view_settings.view_transform = "AgX"; s.render.image_settings.file_format = "JPEG"
    p = bpy.context.preferences.addons["cycles"].preferences; p.compute_device_type = "METAL"; p.get_devices(); s.cycles.device = "GPU"
    def shot(name, names, gap, turn, at, tilt, lens, size, cards=False):
        x = -gap * (len(names) - 1) / 2; shown = []
        for k in names:
            o = by[k]; o.hide_render = False; o.location = (x, 0, 0); o.rotation_euler = (0, 0, math.radians(turn)); shown.append(o)
            if cards and k in LEAVES: V, N, U, F = LEAVES[k]; me = bpy.data.meshes.new("l"); me.from_pydata(V.tolist(), [], F.tolist()); me.materials.append(leaf); l = bpy.data.objects.new("l", me); l.location = (x + 9, 0, 0); COL.objects.link(l); shown.append(l)
            x += gap
        co.location = at; co.rotation_euler = (math.radians(tilt), 0, 0); c.lens = lens; s.render.resolution_x, s.render.resolution_y = size; s.render.filepath = f"{HERE}/downloads.nosync/room/life-{name}.jpg"; bpy.ops.render.render(write_still=True)
        for o in shown: o.hide_render = True
    shot("cars", ["sedan", "suv", "hatch", "van"], 4.6, 145, (0, -13, 3.2), 81, 28, (1600, 620)); shot("back", ["sedan", "suv", "hatch", "truck"], 4.6, 35, (0, -13, 3.2), 81, 28, (1600, 620))
    shot("people", ["man", "woman", "far", "hydrant", "bin", "mailbox", "bench", "umbrella"], 1.35, 155, (0, -7, 1.7), 86, 26, (1600, 520)); shot("trees", ["tree"], 10, 0, (4, -20, 4), 90, 30, (1200, 800), True)


main()
