"""The visitor's own left hand and sleeve: it opens the window, pours the coffee, and in a mirror it is
the right one, for the chair and the mug.

    blender.nosync/bin/python tools/hand.py preview [pose ...]   renders the poses, to check them
    blender.nosync/bin/python tools/hand.py                      writes public/scene/hand: hand.json, hand.bin and its pictures

The hand is a shape made of numbers: each bone of a finger carries a flattened rod with the pads, knuckles
and tapers of that bone, and they melt into each other and into the palm. A cage (palm, four fingers, a
thumb) is smoothed, laid on that shape and weighted to a skeleton, which the page turns. For every way the
hand holds something the shape is worked out again with the bones where they are then, and the difference
is kept: knuckles that stand out in a fist, flesh that gives in a palm. Its creases and wrinkles are drawn
into a small picture of which way the skin faces, and its colours into another.

Axes as Blender's: the arm lies along +y with the wrist at the origin, the palm faces down (-z) and the
thumb is at +x. Poses are stored as rotations of each bone from where it rests (hand flat).
"""
import json, math, os, sys

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # (small products: its threads only wait for each other)
import bpy  # before bmesh, which needs it
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack
from cloth import buckle, hollows, noise, smooth

HERE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
WEB = os.path.normpath(HERE + "/../public/scene/hand")
OUT = os.environ.get("OUT", HERE + "/downloads.nosync/room")

SHOULDER, ELBOW = -0.57, -0.27
MM = 0.001
# across the knuckles, a column between and in the middle of each finger; the thumb is at +x
XS = np.array([-46, -34.5, -23, -11.5, 0, 11.5, 23, 34.5, 46]) * MM
MCP_Y = np.interp(XS, np.array([-46, -23, 0, 23, 46]) * MM, np.array([80, 92, 98, 96, 88]) * MM)
# index, middle, ring, little: middle column, bones' lengths, size, splay
FINGERS = [
    dict(name="f0", col=7, bones=(0.040, 0.024, 0.020), size=1.00, splay=3),
    dict(name="f1", col=5, bones=(0.045, 0.027, 0.021), size=1.04, splay=0),
    dict(name="f2", col=3, bones=(0.042, 0.026, 0.021), size=0.97, splay=-3),
    dict(name="f3", col=1, bones=(0.033, 0.019, 0.018), size=0.84, splay=-8),
]
THUMB = dict(root=Vector((0.030, 0.022, -0.006)), dir=Vector((0.48, 0.78, -0.40)).normalized(), hint=Vector((0.6, -0.2, 0.75)), bones=(0.046, 0.031, 0.027))


# ---------------------------------------------------------------- the bones
def joints():
    """Each chain: where it starts, the way it lies, the way its back faces, across it, and its bones' lengths."""
    out = {}
    for f in FINGERS:
        a = math.radians(f["splay"]); d = Vector((math.sin(a), math.cos(a), 0)); up = Vector((0, 0, 1))
        out[f["name"]] = (Vector((XS[f["col"]], MCP_Y[f["col"]], 0.0)), d, up, d.cross(up).normalized(), f["bones"])
    d = THUMB["dir"]; up = (THUMB["hint"] - d * THUMB["hint"].dot(d)).normalized()
    out["t"] = (THUMB["root"], d, up, d.cross(up).normalized(), THUMB["bones"])
    return out


J = joints()


# ---------------------------------------------------------------- the shape
class Rod:
    """A flattened rod along a bone: how wide, how thick above and below, at even steps along it (millimetres)."""

    def __init__(self, bone, at, d, up, length, wide, top, under, start=None, end=None, power=2.0):
        self.bone = bone; self.at = np.array(at[:]); self.d = np.array(d[:]); self.up = np.array(up[:]); self.side = np.cross(self.d, self.up)
        self.length = length; self.power = power
        self.s = np.linspace(0, length, len(wide)); self.wide, self.top, self.under = (np.array(a) * MM for a in (wide, top, under))
        # past its ends it closes like a ball; a fingertip closes inside its own length
        self.start = (start or wide[0]) * MM; self.end = (end or wide[-1]) * MM
        self.closes = length if end is None else length - self.end
        self.big = max(self.wide.max(), self.top.max(), self.under.max(), self.start, self.end)

    def local(self, p):
        r = p - self.at
        return r @ self.side, r @ self.d, r @ self.up

    def dist(self, p):
        x, s, z = self.local(p)
        c = np.clip(s, 0, self.length)
        w = np.interp(c, self.s, self.wide)
        t = np.where(z > 0, np.interp(c, self.s, self.top), np.interp(c, self.s, self.under))
        e = np.maximum(0, -s) / self.start + np.maximum(0, s - self.closes) / self.end
        el = np.where(s < 0, self.start, self.end)
        a, b = np.abs(x) / w, np.abs(z) / t
        # the distance to an ellipse, near enough close by
        if self.power != 2.0:
            q = (a ** self.power + b ** self.power) ** (2 / self.power)
        else:
            q = a * a + b * b
        k0 = np.sqrt(q + e * e) + 1e-9
        k1 = np.sqrt((x / w ** 2) ** 2 + (z / t ** 2) ** 2 + (e / el) ** 2) + 1e-9
        return k0 * (k0 - 1) / k1


def melt(a, b, k):
    """The nearer of two shapes, flowing into each other over a width k."""
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def finger_rods(f):
    c, d, up, side, (p1, p2, p3) = J[f["name"]]; n = f["name"]; g = f["size"]
    k = lambda *v: [g * q for q in v]
    return [
        Rod(n + "_1", c, d, up, p1, k(9.9, 9.8, 9.5, 9.3, 9.3), k(10.0, 9.0, 8.4, 8.3, 8.6), k(9.8, 10.2, 9.9, 8.9, 8.0)),
        Rod(n + "_2", c + d * p1, d, up, p2, k(9.3, 9.0, 8.7, 8.5, 8.3), k(8.6, 7.9, 7.3, 6.9, 6.8), k(8.0, 8.9, 9.0, 8.3, 7.2)),
        Rod(n + "_3", c + d * (p1 + p2), d, up, p3, k(8.3, 8.5, 8.4, 7.9, 7.1), k(6.8, 6.3, 5.8, 5.2, 4.7), k(7.2, 8.2, 8.4, 7.6, 6.6), end=8.5 * g, power=2.2),
    ]


def thumb_rods():
    c, d, up, side, (m, p, q) = J["t"]
    return [
        Rod("t1", c, d, up, m, (13, 13.5, 13.2, 12.4, 11.9), (12.5, 12.4, 11.6, 11, 10.6), (14, 16, 15.5, 13.2, 11.8)),
        Rod("t2", c + d * m, d, up, p, (11.8, 11.4, 11.1, 11.1, 11.2), (10.6, 10.0, 9.4, 9.2, 9.3), (11.8, 11.6, 10.8, 9.8, 9.2)),
        Rod("t3", c + d * (m + p), d, up, q, (11.1, 11.6, 11.5, 10.6, 9.3), (9.2, 8.2, 7.3, 6.3, 5.6), (9.2, 10.4, 10.6, 9.4, 7.8), end=10.5, power=2.2),
    ]


def palm_rods():
    """The bones of the palm, the flesh at the thumb's root and along the little finger's side, the wrist."""
    out = []
    for f, (cx, w) in zip(FINGERS, ((17, 1.0), (6.5, 1.0), (-5, 0.98), (-16, 0.92))):
        at = Vector((cx * MM, 0.004, 0.001)); to = J[f["name"]][0]; d = (to - at); n = d.length; d.normalize()
        up = (Vector((0, 0, 1)) - d * d.z).normalized()
        out.append(Rod("hand", at, d, up, n, [w * v for v in (13, 12.5, 12, 11.6, 11.4)], [w * v for v in (14, 13.2, 12.4, 11.8, 11.6)], [w * v for v in (17, 15, 14, 15, 14.5)]))
    # what lies between and over them
    out.append(Rod("hand", Vector((0, 0.012, 0.001)), Vector((0.02, 1, 0)), Vector((0, 0, 1)), 0.074, (26, 31, 35, 37, 38), (14.4, 13.8, 12.9, 11.6, 9.5), (15, 14, 13, 13, 12), start=8, end=10, power=3.2))
    return out


def lump(bone, at, d, up, r):
    """An egg of flesh: half its length along d, half its width, half its thickness."""
    d = Vector(d).normalized(); up = Vector(up); up = (up - d * up.dot(d)).normalized()
    L, w, t = r
    o = Rod(bone, Vector(at) * MM, d, up, 1e-5, (w, w), (t, t), (t, t), start=L, end=L)
    o.closes = 1e-5
    return o


class Shape:
    """The whole hand with its bones where a pose puts them."""

    def __init__(self, turns=None):
        self.turns = turns  # bone -> 4x4 from rest to posed
        self.chains = {f["name"]: finger_rods(f) for f in FINGERS}
        self.chains["t"] = thumb_rods()
        self.palm = palm_rods()
        td = THUMB["dir"]
        self.flesh = [
            (lump("hand", (25, 41, -9), (0.40, 0.88, -0.22), (0.2, 0, 1), (33, 15, 13)), 14),
            (lump("hand", (-27, 37, -8), (-0.08, 1, 0), (0, 0, 1), (34, 12, 13)), 12),
            # the muscle between thumb and forefinger, and the skin stretched from one to the other
            (lump("hand", (36, 58, -2), (0.0, 1, 0), (0, 0, 1), (26, 10, 9)), 14),
            (lump("hand", (42, 52, -10), (0.35, 1, -0.15), (-0.5, 0, 1), (15, 8, 7)), 10),
        ]
        self.wrist = Rod("fore", Vector((0, -0.10, 0)), Vector((0, 1, 0)), Vector((0, 0, 1)), 0.112, (31, 29.5, 28, 27.5, 28, 27), (23, 21, 19, 17.5, 16.5, 14), (22, 21, 20, 19, 18, 16), power=2.3)
        self.ulna = lump("fore", (-19, -18, 10), (0, 1, 0), (0, 0, 1), (10, 8, 8))
        # sinews on the back, from the wrist to each knuckle
        self.sinews = []
        for f, cx in zip(FINGERS, (7, 3, -2, -8)):
            at = Vector((cx * MM, 0.012, 0.0112)); to = J[f["name"]][0] + Vector((0, -0.006, 0.0098)); d = to - at; n = d.length; d.normalize()
            self.sinews.append(Rod("hand", at, d, Vector((0, 0, 1)), n, (1.4, 1.5, 1.6, 2.0), (1.1, 1.2, 1.3, 1.5), (1.4, 1.5, 1.6, 1.8)))
        # skin between the fingers, up to a third of the way along their first bones
        self.webs = []
        for a, b in (("f0", "f1"), ("f1", "f2"), ("f2", "f3")):
            at = (J[a][0] + J[b][0]) / 2; d = (J[a][1] + J[b][1]).normalized()
            self.webs.append((Rod(b + "_1", at, d, Vector((0, 0, 1)), 0.013, (7, 6, 5), (6.5, 5, 3), (10, 9, 6), start=8), a, b))

    def add(self, d, o, p, k):
        """Melt one more rod into the distance so far. Only where it is near enough to matter."""
        if self.turns is not None:
            m = self.turns[o.bone]; p = (p - m[:3, 3]) @ m[:3, :3]
        if d is None: return o.dist(p)
        r = p - o.at; s = np.clip(r @ o.d, 0, o.length); r = r - s[:, None] * o.d
        near = np.sqrt((r * r).sum(1)) - o.big < d + k
        if near.any():
            d = d.copy(); d[near] = melt(d[near], o.dist(p[near]), k)
        return d

    def chain(self, name, p):
        a, b, c = self.chains[name]
        if self.turns is None:
            return self.add(self.add(self.add(None, a, p, 0), b, p, 1.2 * MM), c, p, 1.2 * MM)
        # bent, the first and the last bone may touch, but they do not flow together
        two = self.add(None, b, p, 0)
        return np.minimum(self.add(two, a, p, 2.5 * MM), self.add(two, c, p, 2 * MM))

    def body(self, p):
        d = None
        for o in self.palm: d = self.add(d, o, p, 11 * MM)
        for o, k in self.flesh: d = self.add(d, o, p, k * MM)
        d = self.add(d, self.wrist, p, 16 * MM)
        d = self.add(d, self.ulna, p, 7 * MM)
        for o in self.sinews: d = self.add(d, o, p, 6 * MM)
        return d

    def dist(self, p, who):
        """Distance to the part `who` belongs to: a finger and the palm it grows from, or (for the palm) everything."""
        d = self.body(p)
        for o, a, b in self.webs:
            if who in (a, b, "palm"): d = self.add(d, o, p, 8 * MM)
        for n in self.chains:
            if who in (n, "palm"): d = melt(d, self.chain(n, p), (10 if n == "t" else 7) * MM)
        return d

    def slope(self, p, who):
        """The distance, and which way it grows, from four points round each."""
        e = 0.2 * MM; t = np.array([(1, -1, -1), (-1, -1, 1), (-1, 1, -1), (1, 1, 1)], float)
        d = self.dist((p[None] + t[:, None] * e).reshape(-1, 3), who).reshape(4, -1)
        return d.mean(0), (d[..., None] * t[:, None]).sum(0) / (4 * e)

    def settle(self, p, who, rounds=14, most=0.0025):
        """Walk points onto the surface, the shortest way."""
        p = p.copy()
        for _ in range(rounds):
            d, g = self.slope(p, who); n2 = (g * g).sum(1) + 1e-6
            step = np.clip(d / np.sqrt(n2), -most, most)
            p -= g / np.sqrt(n2)[:, None] * step[:, None] * 0.9
        return p

    def normal(self, p, who):
        g = self.slope(p, who)[1]
        return g / (np.linalg.norm(g, axis=1, keepdims=True) + 1e-9)


# ----------------------------------------------------------------- the cage
# the skin laid flat, in millimetres: where each part sits in the pictures
PAGE = (292, 219)
FLAT = {"f0": (3, 3), "f1": (61, 3), "f2": (119, 3), "f3": (177, 3), "t": (231, 3), "back": (3, 112), "palm": (103, 112), "wrist": (203, 124)}
ROUND = 56  # a finger's girth, laid flat


class Cage:
    def __init__(self):
        self.bm = bmesh.new(); self.w = {}; self.uv = self.bm.loops.layers.uv.new("UVMap")

    def v(self, co, weights):
        x = self.bm.verts.new(co); self.w[x] = weights; return x

    def quad(self, vs, uv):
        f = self.bm.faces.new(vs)
        for l, t in zip(f.loops, uv): l[self.uv].uv = (t[0] / PAGE[0], t[1] / PAGE[1])


def skin_cage():
    k = Cage()
    levels = [0.0, 0.021, 0.043, 0.064, 0.079, None, "web"]
    thick = [0.034, 0.035, 0.034, 0.032, 0.030, 0.026, 0.020]
    narrow = [0.62, 0.82, 0.94, 1.0, 1.0, 1.0, 1.0]
    V = []
    for j, lv in enumerate(levels):
        row = []
        for i, x in enumerate(XS):
            y = MCP_Y[i] + (0.0165 if 0 < i < 8 else 0.013) if lv == "web" else MCP_Y[i] if lv is None else lv
            mine = [f["name"] + "_1" for f in FINGERS if abs(i - f["col"]) <= 1]
            own = {0: 0.0, 1: 0.0, 2: 0.0, 3: 0.0, 4: 0.10, 5: 0.5, 6: 1.0}[j]
            w = {"hand": 1 - own} if own < 1 else {}
            if own: w.update({n: own / len(mine) for n in mine})
            if j == 0: w = {"hand": 0.55, "fore": 0.45}
            if j == 1: w = {"hand": 0.92, "fore": 0.08}
            xx = x * narrow[j]
            if lv == "web":  # leaning the way its finger lies
                f = min(FINGERS, key=lambda f: abs(i - f["col"])); xx += math.sin(math.radians(f["splay"])) * 0.0165
            t = thick[j] * (0.8 if i in (0, 8) else 1)
            row.append((k.v(Vector((xx, y, t / 2)), w), k.v(Vector((xx, y, -t / 2)), dict(w))))
        V.append(row)
    ux = lambda i, j: XS[i] / MM * narrow[j]
    # laid flat: the back, and the palm in a mirror so it reads the same way round
    flat = {0: lambda i, j: (FLAT["back"][0] + 47 + ux(i, j), FLAT["back"][1] + V[j][i][0].co.y / MM * 0.9),
            1: lambda i, j: (FLAT["palm"][0] + 47 - ux(i, j), FLAT["palm"][1] + V[j][i][1].co.y / MM * 0.9)}
    for j in range(len(levels) - 1):
        for i in range(8):
            for s in (0, 1):
                if s and i == 7 and j in (1, 2): continue  # (the thumb grows here, from the side and from under it)
                c = [(i, j), (i + 1, j), (i + 1, j + 1), (i, j + 1)]
                k.quad([V[b][a][s] for a, b in c], [flat[s](a, b) for a, b in c])
        # the sides: a strip beside the palm's picture
        for i in (0, 8):
            if i == 8 and j < 3: continue
            c = [(j, 0), (j + 1, 0), (j + 1, 1), (j, 1)]
            e = 1 if i == 0 else -1
            k.quad([V[a][i][s] for a, s in c], [(flat[1](i, a)[0] + (0 if s else e * 12), flat[1](i, a)[1]) for a, s in c])
    # the wrist, carrying on under the cuff
    loop = [V[0][i][0] for i in range(9)] + [V[0][i][1] for i in range(8, -1, -1)]
    rings = [loop]
    for y, sx, sz, w in ((-0.02, 0.98, 1.04, {"fore": 0.85, "hand": 0.15}), (-0.05, 1.0, 1.1, {"fore": 1.0}), (-0.085, 1.04, 1.18, {"fore": 1.0})):
        rings.append([k.v(Vector((v.co.x * sx, y, v.co.z * sz)), dict(w)) for v in loop])
    n = len(loop); ys = (0, 10, 25, 42)
    for a in range(3):
        for i in range(n):
            at = lambda q, r: (FLAT["wrist"][0] + q * 4.4, FLAT["wrist"][1] + 44 - ys[r])
            k.quad([rings[a][i], rings[a][(i + 1) % n], rings[a + 1][(i + 1) % n], rings[a + 1][i]], [at(i, a), at(i + 1, a), at(i + 1, a + 1), at(i, a + 1)])

    def limb(name, base, steps, wide, thick, start):
        """A finger: rings along it of as many points as the one it grows from; laid flat, its seam down one side."""
        c, d, up, side, bones = J[name]; N = len(base)
        rings = [base]; along = [start]
        for s, fw, ft, w, *lean in steps:
            ring = []
            for a in range(N):
                q = math.radians(180 / N + a * 360 / N); ring.append(k.v(c + d * (s - (lean[0] if lean else 0) * math.cos(q)) + side * (math.cos(q) * wide * fw) + up * (math.sin(q) * thick * ft), dict(w)))
            rings.append(ring); along.append(s / MM)
        ox, oy = FLAT[name]; g = ROUND if name != "t" else 58
        for r, (a, b) in enumerate(zip(rings, rings[1:])):
            for i in range(N):
                at = lambda q, e: (ox + q / N * g, oy + along[e] - start)
                k.quad([a[i], a[(i + 1) % N], b[(i + 1) % N], b[i]], [at(i, r), at(i + 1, r), at(i + 1, r + 1), at(i, r + 1)])
        t = rings[-1]; e = along[-1] - start
        for c4 in ((0, 1, 2, 5), (2, 3, 4, 5)) if N == 6 else ((0, 1, 2, 3), (0, 3, 4, 9), (9, 4, 5, 8), (8, 5, 6, 7)):
            k.quad([t[i] for i in c4], [(ox + (i + 0.5) / N * g, oy + e + 0.4) for i in c4])

    for f in FINGERS:
        n = f["name"]; i = f["col"]; p1, p2, p3 = f["bones"]; g = f["size"]
        one, two, three = {n + "_1": 1}, {n + "_2": 1}, {n + "_3": 1}
        mix = lambda a, b, q: {**{x: v * (1 - q) for x, v in a.items()}, **{x: v * q for x, v in b.items()}}
        steps = [(0.62 * p1, 1, 1, one), (p1 - 0.0065, 1, 1, mix(one, two, 0.1)), (p1, 1, 1, mix(one, two, 0.5)), (p1 + 0.0062, 0.97, 1, mix(one, two, 0.9)),
                 (p1 + 0.5 * p2, 0.93, 0.9, two), (p1 + p2 - 0.0055, 0.92, 0.88, mix(two, three, 0.1)), (p1 + p2, 0.92, 0.88, mix(two, three, 0.5)), (p1 + p2 + 0.005, 0.9, 0.88, mix(two, three, 0.92)),
                 (p1 + p2 + 0.6 * p3, 0.88, 0.85, three), (p1 + p2 + 0.86 * p3, 0.72, 0.7, three), (p1 + p2 + p3 * 0.985, 0.34, 0.34, three)]
        base = [V[6][i + 1][0], V[6][i][0], V[6][i - 1][0], V[6][i - 1][1], V[6][i][1], V[6][i + 1][1]]
        limb(n, base, steps, 0.0098 * g, 0.0092 * g, 16.5)
    # the thumb, from the side of the palm by the wrist
    base = [V[j][8][0] for j in range(4)] + [V[3][8][1], V[3][7][1], V[2][7][1], V[1][7][1], V[1][8][1], V[0][8][1]]; N = len(base)
    k.bm.verts.remove(V[2][8][1]); del k.w[V[2][8][1]]
    c, d, up, side, (m, p, q) = J["t"]
    want = [c + d * 0.02 + side * (math.cos(a) * 0.016) + up * (math.sin(a) * 0.016) for a in (np.arange(N) + 0.5) * 2 * math.pi / N]
    base = min(([base[(s + i) % N] for i in range(N)][::r] for s in range(N) for r in (1, -1)), key=lambda o: sum((a.co - b).length for a, b in zip(o, want)))
    t1, t2, t3 = {"t1": 1}, {"t2": 1}, {"t3": 1}
    mix = lambda a, b, q: {**{x: v * (1 - q) for x, v in a.items()}, **{x: v * q for x, v in b.items()}}
    steps = [(0.041, 1.1, 1.14, {"hand": 0.1, "t1": 0.9}, 0.0125), (0.0475, 1.05, 1.04, mix(t1, t2, 0.4), 0.0075), (m + 0.007, 1, 1, mix(t1, t2, 0.9), 0.0025),
             (m + 0.55 * p, 0.95, 0.92, t2), (m + p - 0.006, 1, 0.9, mix(t2, t3, 0.1)), (m + p, 1, 0.88, mix(t2, t3, 0.5)), (m + p + 0.0055, 1, 0.86, mix(t2, t3, 0.92)),
             (m + p + 0.55 * q, 1, 0.84, t3), (m + p + 0.84 * q, 0.84, 0.7, t3), (m + p + q * 0.985, 0.42, 0.36, t3)]
    limb("t", base, steps, 0.0118, 0.0108, 14)
    for v in base: k.w[v] = {**{b: w * 0.7 for b, w in k.w[v].items()}, "t1": 0.3}
    return k


def to_object(k, name, level):
    me = bpy.data.meshes.new(name); k.bm.normal_update()
    bmesh.ops.recalc_face_normals(k.bm, faces=k.bm.faces)
    k.bm.verts.index_update(); k.bm.to_mesh(me)
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    groups = {}
    for v in k.bm.verts:
        for g, w in k.w[v].items():
            if g not in groups: groups[g] = o.vertex_groups.new(name=g)
            groups[g].add([v.index], w, "REPLACE")
    k.bm.free()
    m = o.modifiers.new("smooth", "SUBSURF"); m.levels = m.render_levels = level
    bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True)
    bpy.ops.object.modifier_apply(modifier="smooth")
    for p in o.data.polygons: p.use_smooth = True
    return o


# ---------------------------------------------------------------- skeleton
def skeleton():
    """Every bone: its parent, its length, and where it rests (y along it, z to its back)."""
    def rest(at, y, z):
        y, z = Vector(y).normalized(), Vector(z); z = (z - y * z.dot(y)).normalized(); m = np.eye(4)
        m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = y.cross(z)[:], y[:], z[:], at[:]
        return m
    Y, Z = (0, 1, 0), (0, 0, 1)
    out = {"upper": (None, ELBOW - SHOULDER, rest((0, SHOULDER, 0), Y, Z)), "fore": ("upper", -ELBOW, rest((0, ELBOW, 0), Y, Z)), "hand": ("fore", 0.098, rest((0, 0, 0), Y, Z))}
    for n, (c, d, up, side, bones) in J.items():
        mum = "hand"; at = c
        for i, q in enumerate(bones):
            b = f"t{i + 1}" if n == "t" else f"{n}_{i + 1}"; out[b] = (mum, q, rest(at, d, up)); mum = b; at = at + d * q
    return out


BONES = skeleton()


def turn(r):
    """Degrees about a bone's own axes, x first."""
    x, y, z = (math.radians(a) for a in r); c, s = math.cos, math.sin
    return (np.array([[c(z), -s(z), 0], [s(z), c(z), 0], [0, 0, 1]]) @ np.array([[c(y), 0, s(y)], [0, 1, 0], [-s(y), 0, c(y)]]) @ np.array([[1, 0, 0], [0, c(x), -s(x)], [0, s(x), c(x)]]))


def posed(p):
    """What a pose does to each bone's surroundings: from where they rest to where they are then."""
    at = {}; out = {}
    for n, (mum, _, rest) in BONES.items():
        m = np.linalg.inv(BONES[mum][2]) @ rest if mum else rest
        t = np.eye(4); t[:3, :3] = turn(p.get(n, (0, 0, 0)))
        at[n] = (at[mum] @ m if mum else m) @ t; out[n] = at[n] @ np.linalg.inv(rest)
    return out


# Each pose: bone -> (x, y, z) degrees from rest. Fingers curl about their own x.
def curl(a, b, c, spread=0.0):
    return [(-a, 0, spread), (-b, 0, 0), (-c, 0, 0)]


def fingers(*each):
    return {f"f{i}_{k + 1}": r for i, e in enumerate(each) for k, r in enumerate(curl(*e))}


def wrap(f, at, r, most=(75, 105, 62)):
    """How far each joint of a finger bends for its bones to lie against a round bar across the hand."""
    (p1, p2, p3), g = f["bones"], f["size"]; P = np.array([J[f["name"]][0].y, 0.0]); C = np.array(at[1:]); way = 0.0; out = []
    for length, flesh, top in zip((p1, p2, p3), (9.8, 8.8, 8.0), most):
        v = C - P; far = np.hypot(*v); R = min(flesh * g * MM + r - 0.0006, far * 0.999)
        to = math.atan2(-v[1], v[0]) - math.asin(R / far)  # (down from straight ahead)
        bend = min(math.radians(top), (to - way + 0.3) % (2 * math.pi) - 0.3); way += bend; out.append(math.degrees(bend))
        P = P + np.array([math.cos(way), -math.sin(way)]) * length
    return out


def thumb(pad, against, start=(-15, 0, 8, -20, -20), like=None):
    """Turn the thumb so the pad of its tip is at a point, pressing a given way; staying near how a thumb likes to lie."""
    lo, hi = np.array([-50, -45, -35, -55, -65]), np.array([15, 45, 40, 6, 10]); like = np.array(like or start, float); rng = np.random.default_rng(1)
    rod = thumb_rods()[2]; at = rod.at + rod.d * 0.6 * rod.length - rod.up * 0.0098; n = -rod.up; pad, against = np.array(pad), np.array(against, float) / np.linalg.norm(against)

    def cost(a):
        m = posed({"t1": a[:3], "t2": (a[3], 0, 0), "t3": (a[4], 0, 0)})["t3"]
        return ((m[:3, :3] @ at + m[:3, 3] - pad) ** 2).sum() / 1e-6 + 40 * (1 - m[:3, :3] @ n @ against) + 0.004 * ((a - like) ** 2).sum()
    best = np.array(start, float); c = cost(best); step = 14.0
    for i in range(1500):
        a = np.clip(best + rng.normal(0, step, 5) * (rng.random(5) < 0.5), lo, hi); q = cost(a)
        if q < c: best, c = a, q
        step = max(0.25, step * 0.996)
    return {"t1": tuple(best[:3].round(1)), "t2": (round(best[3], 1), 0, 0), "t3": (round(best[4], 1), 0, 0)}


# Where the held thing lies in the hand, in the hand bone's space: the middle of a round bar across it, and how thick that is
GRIPS = {
    "grip": dict(at=[0.0, 0.1005, -0.0325], axis=[1.0, 0.0, 0.0], bar=0.0075),  # the window's lever, the door's, the carafe's handle
    "hook": dict(at=[0.0, 0.0860, -0.0335], axis=[1.0, 0.0, 0.0], bar=0.0165),  # the rounded top of the chair's back
    "cup": dict(at=[0.020, 0.0990, -0.0300], axis=[1.0, 0.0, 0.0], bar=0.0052),  # the outer upright of the mug's handle
    "push": dict(at=[0.0, 0.0620, -0.0190], axis=[1.0, 0.0, 0.0]),  # flat against something
}


def poses():
    G = {n: (g["at"], g.get("bar", 0)) for n, g in GRIPS.items()}; F = FINGERS
    round_ = lambda n, **k: [wrap(f, *G[n], **k) for f in F]
    grip, hook, cup = round_("grip"), round_("hook", most=(80, 60, 24)), round_("cup")
    cup[2] = (64, 98, 50); cup[3] = (72, 96, 50)  # (under the handle, tucked in)
    y, z = G["cup"][0][1:]
    return {
        # hanging, as a hand does when it does nothing
        "relaxed": {**fingers((16, 28, 14), (20, 32, 16), (24, 35, 18), (28, 36, 20)), "t1": (-8, 0, -4), "t2": (-10, 0, 0), "t3": (-12, 0, 0)},
        # on its way to take something: nearly open, the fingers not quite alike
        "reach": {**fingers((10, 18, 8, 3), (13, 21, 10), (17, 24, 12, -2), (20, 24, 12, -5)), "t1": (-4, 0, 6), "t2": (-8, 0, 0), "t3": (-8, 0, 0)},
        # round a thin bar, the thumb closing over the forefinger
        "grip": {**fingers(*grip), **thumb((0.032, 0.100, -0.058), (-0.2, 0.45, 0.85))},
        # over the top of a chair's back: fingers down its far side, the thumb on the near one
        "hook": {**fingers(*hook), **thumb((0.061, 0.0500, -0.064), (0, 1, 0.0), start=(-16, 0, 0, -12, -12))},
        # a mug by its handle: two fingers through it, two curled under, the thumb along the top
        "cup": {**fingers(*cup), **thumb((0.0515, y + 0.006, z - 0.009), (-1, 0, 0), start=(-20, -20, 10, -15, -15))},
        # flat against something to push it
        "push": {**fingers((-15, 13, 8, 4), (-14, 14, 9), (-13, 16, 10, -3), (-11, 18, 12, -6)), "t1": (4, 0, 14), "t2": (-4, 0, 0), "t3": (-6, 0, 0)},
    }


POSES = poses()
# the poses the shape is worked out again for; every other lies between these and the open hand
SHAPED = ["grip", "hook", "cup"]


# ------------------------------------------------------------ onto the shape
def read(o):
    me = o.data
    co = np.empty(len(me.vertices) * 3); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    names = [g.name for g in o.vertex_groups]
    w = np.zeros((len(co), len(names)))
    for v in me.vertices:
        for g in v.groups: w[v.index, g.group] = g.weight
    w /= w.sum(1, keepdims=True)
    return co, w, names


LIMBS = ("f0", "f1", "f2", "f3", "t")


def owners(w, names):
    """How far each vertex belongs to each limb (the rest is the palm's)."""
    return {c: smooth(0.55, 0.98, sum(w[:, i] for i, n in enumerate(names) if n.startswith(c))) for c in LIMBS}


def by_part(shape, f, p, own, *a):
    """The palm is laid on everything; a limb only on itself and the palm, so it may touch its neighbours."""
    out = getattr(shape, f)(p, "palm", *a)
    if shape.turns is None: return out
    for c, k in own.items():
        i = k > 0
        r = getattr(shape, f)(p[i], c, *a); out[i] += (r - out[i]) * k[i].reshape(-1, *[1] * (r.ndim - 1))
    return out


def blend(turns, w, names):
    return np.einsum("vb,bij->vij", w, np.stack([turns[n] for n in names]))


def neighbours(me):
    a = np.empty(len(me.edges) * 2, np.int64); me.edges.foreach_get("vertices", a); return a.reshape(-1, 2)


def relax(x, edges, n, rounds, much=0.5):
    """Draw each point towards the middle of its neighbours."""
    for _ in range(rounds):
        s = np.zeros_like(x); c = np.zeros(n)
        np.add.at(s, edges[:, 0], x[edges[:, 1]]); np.add.at(s, edges[:, 1], x[edges[:, 0]])
        np.add.at(c, edges[:, 0], 1); np.add.at(c, edges[:, 1], 1)
        x = x + much * (s / c[:, None] - x)
    return x


def face_normals(p, quads):
    """Normals at the vertices, by the faces round each."""
    a = np.cross(p[quads[:, 2]] - p[quads[:, 0]], p[quads[:, 3]] - p[quads[:, 1]]); n = np.zeros_like(p)
    for i in range(4): np.add.at(n, quads[:, i], a)
    return n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12)


import time
def lay(shape, p, own, quads, edges, rounds, most):
    """Walk a surface onto the shape, outwards or inwards as it faces, keeping its points evenly spread on the way."""
    n = len(p); near = np.zeros(n); np.add.at(near, edges[:, 0], 1); np.add.at(near, edges[:, 1], 1)
    for k in range(rounds):
        f = face_normals(p, quads); d = by_part(shape, "dist", p, own)
        p = p - f * np.clip(d, -most, most)[:, None] * 0.8
        s = np.zeros_like(p); np.add.at(s, edges[:, 0], p[edges[:, 1]]); np.add.at(s, edges[:, 1], p[edges[:, 0]]); s = s / near[:, None] - p
        p = p + 0.5 * (s - f * (s * f).sum(1, keepdims=True))
    return by_part(shape, "settle", p, own, 3, 0.0004)


def fit(skin):
    """Lay the smoothed cage on the shape, flat and in each pose that is worked out again."""
    co, w, names = read(skin); own = owners(w, names); edges = neighbours(skin.data); quads = np.array([q.vertices[:] for q in skin.data.polygons])
    # between the thumb and the forefinger the cage is a tight fold: filled out first, and its weights made gradual, as skin there stretches
    web = np.linalg.norm(co - np.array([0.046, 0.066, -0.010]), axis=1); n = len(co)
    co = relax(co, edges, n, 30, (0.9 * smooth(0.021, 0.010, web))[:, None]); w = relax(w, edges, n, 30, (0.9 * smooth(0.042, 0.016, web))[:, None]); w /= w.sum(1, keepdims=True); own = owners(w, names)
    flat = Shape(); p = lay(flat, co, own, quads, edges, 16, 0.002)
    skin.data.vertices.foreach_set("co", p.ravel()); skin.data.update()
    normal = by_part(flat, "normal", p, own); shapes = {}
    for name in SHAPED:
        turns = posed(POSES[name]); m = blend(turns, w, names)
        there = np.einsum("vij,vj->vi", m[:, :3, :3], p) + m[:, :3, 3]
        # the difference, evened out a little: where skin folds onto itself there is no one right answer
        diff = relax(lay(Shape(turns), there, own, quads, edges, 7, 0.0012) - there, edges, len(p), 2)
        diff *= np.minimum(1, 0.008 / np.maximum(np.linalg.norm(diff, axis=1, keepdims=True), 1e-9))
        shapes[name] = dict(move=np.einsum("vij,vj->vi", np.linalg.inv(m[:, :3, :3]), diff), posed=there + diff, m=m)
    return dict(p=p, w=w, names=names, own=own, normal=normal, shapes=shapes, edges=edges)


def build():
    T0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    skin = to_object(skin_cage(), "skin", 2)
    fitted = fit(skin)
    return dict(skin=skin, fit=fitted)


# ------------------------------------------------------------------ nails
def nails():
    """A curved plate on each last bone: pink, paler where it comes out of the skin, whitish where it is free of it."""
    flat = Shape(); out = dict(p=[], n=[], tri=[], bone=[], col=[], ring=[])
    rows = np.array([0, 0.07, 0.18, 0.32, 0.5, 0.7, 0.89, 0.91, 1.0]); cols = np.linspace(-1, 1, 11)
    tint = {0: (0.55, 0.36, 0.29), 0.18: (0.64, 0.45, 0.38), 0.32: (0.60, 0.37, 0.30), 0.89: (0.60, 0.36, 0.29), 0.91: (0.68, 0.54, 0.43), 1.0: (0.70, 0.57, 0.46)}
    for c in LIMBS:
        rod = flat.chains[c][2]; g = next((f["size"] for f in FINGERS if f["name"] == c), None)
        half, long, over = (6.1 * g, 10.6 * g, -0.7) if g else (7.9, 12.8, -0.8)
        base = len(out["p"]); end = rod.length / MM + over
        S, U = np.meshgrid(end - long + rows * long, cols, indexing="ij"); R = np.repeat(rows[:, None], len(cols), 1)
        # square-ish where it grows, rounded at its end
        W = half * (1 - 0.10 * smooth(0.16, 0, R)) * (1 - 0.05 * smooth(0.7, 1, R)); S = S - 2.2 * np.abs(U) ** 2.6 * smooth(0.55, 1, R) + 1.4 * np.abs(U) ** 2.2 * smooth(0.35, 0, R)
        on = lambda h: (rod.at + rod.side * (U * W).ravel()[:, None] * MM + rod.d * S.ravel()[:, None] * MM + rod.up * np.asarray(h).ravel()[:, None])
        h = np.full(S.size, 0.014)
        for _ in range(40): h -= np.clip(flat.dist(on(h), c), -0.002, 0.002) * 0.8
        h = h.reshape(S.shape)
        # (past the fingertip there is no skin under it: it carries on the way it was going)
        i = int(np.searchsorted(rows, 0.69)); slope = (h[i] - h[i - 2]) / (rows[i] - rows[i - 2])
        for j in range(i, len(rows)): h[j] = np.maximum(h[j], h[i] + slope * (rows[j] - rows[i]) * 1.6)
        lift = (0.30 - 0.50 * np.abs(U) ** 4 - 0.45 * smooth(0.1, 0, R)) * MM
        p = on(h + lift).reshape(*S.shape, 3)
        n = np.cross(np.gradient(p, axis=1), np.gradient(p, axis=0)); n /= np.linalg.norm(n, axis=2, keepdims=True); n *= np.sign((n @ rod.up).mean())
        col = np.stack([np.interp(R, list(tint), [t[i] for t in tint.values()]) for i in range(3)], 2)
        # its free edge has a thickness, and a shadow under it
        lip = p[-1] - rod.up * 0.0007; P = np.concatenate([p.reshape(-1, 3), lip]); N = np.concatenate([n.reshape(-1, 3), np.repeat(rod.d[None], len(cols), 0)]); C = np.concatenate([col.reshape(-1, 3), np.repeat([[0.40, 0.25, 0.19]], len(cols), 0)])
        k = len(cols)
        for a in range(len(rows)):
            for b in range(k - 1):
                q = [a * k + b, a * k + b + 1, (a + 1) * k + b + 1, (a + 1) * k + b]
                for t in ((q[0], q[1], q[2]), (q[0], q[2], q[3])):
                    f = np.cross(P[t[1]] - P[t[0]], P[t[2]] - P[t[0]]); t = t if f @ N[t[0]] >= 0 else t[::-1]; out["tri"].append([base + v for v in t])
        out["p"] += list(P); out["n"] += list(N); out["col"] += list(C); out["bone"] += [rod.bone] * len(P)
        out["ring"].append((c, half, end - long, end))
    return {k: np.array(v) if k in ("p", "n", "tri", "col") else v for k, v in out.items()}


# --------------------------------------------------------------- the pictures
SIZE = (1024, 768)


def laid(p, uv, tri):
    """For every point of the page: which point of the hand lies there (and whether any does)."""
    w, h = SIZE; at = np.zeros((h, w, 3)); on = np.zeros((h, w), bool)
    px = uv * (w, h)
    for t, u in zip(tri, range(0, len(tri) * 3, 3)):
        a, b, c = px[u], px[u + 1], px[u + 2]
        x0, x1, y0, y1 = int(min(a[0], b[0], c[0]) - 1), int(max(a[0], b[0], c[0]) + 2), int(min(a[1], b[1], c[1]) - 1), int(max(a[1], b[1], c[1]) + 2)
        det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
        if abs(det) < 1e-6: continue
        gx, gy = np.meshgrid(np.arange(max(x0, 0), min(x1, w)) + 0.5, np.arange(max(y0, 0), min(y1, h)) + 0.5)
        v = ((gx - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (gy - a[1])) / det; q = ((b[0] - a[0]) * (gy - a[1]) - (gx - a[0]) * (b[1] - a[1])) / det
        e = 0.02; ok = (v >= -e) & (q >= -e) & (v + q <= 1 + e)
        if not ok.any(): continue
        z = p[t[0]] + v[ok][:, None] * (p[t[1]] - p[t[0]]) + q[ok][:, None] * (p[t[2]] - p[t[0]])
        yy, xx = (gy[ok] - 0.5).astype(int), (gx[ok] - 0.5).astype(int); at[yy, xx] = z; on[yy, xx] = True
    return at, on


def to_line(x, y, pts):
    """Distance to a line through some points, and how far along it."""
    pts = np.array(pts, float); best = np.full(len(x), 1e9); along = np.zeros(len(x)); sofar = 0
    for a, b in zip(pts, pts[1:]):
        d = b - a; n = np.hypot(*d); t = np.clip(((x - a[0]) * d[0] + (y - a[1]) * d[1]) / n ** 2, 0, 1); r = np.hypot(x - a[0] - t * d[0], y - a[1] - t * d[1])
        k = r < best; best[k] = r[k]; along[k] = sofar + t[k] * n; sofar += n
    return best, along / sofar


def bowed(*pts):
    """A smooth line through a few points."""
    p = np.array(pts, float); t = np.arange(len(p)); u = np.linspace(0, len(p) - 1, 24)
    out = []
    for v in u:
        i = min(int(v), len(p) - 2); f = v - i; a, b, c, d = p[max(i - 1, 0)], p[i], p[i + 1], p[min(i + 2, len(p) - 1)]
        out.append(0.5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3))
    return out


def detail(P, nail_ring):
    """The skin's relief (millimetres) and colour (as the eye sees it, 0 to 1) at points of the hand."""
    m = P / MM; h = np.zeros(len(P)); n1 = noise(m / 1.3, 1); n2 = noise(m / 3.2, 2); n3 = noise(m / 14.0, 3); n4 = noise(m / 0.75, 4)
    back, palm = np.array([0.765, 0.590, 0.490]), np.array([0.835, 0.640, 0.555])
    flat = Shape()
    # how far each point is on the palm's side
    nz = np.zeros(len(P)); red = np.zeros(len(P)); dark = np.zeros(len(P)); pale = np.zeros(len(P)); blue = np.zeros(len(P))
    own = np.full(len(P), -1); near = np.full(len(P), 1e9); L = {}
    for i, c in enumerate(LIMBS):
        for j, o in enumerate(flat.chains[c]):
            x, s, z = o.local(P); s0 = sum(J[c][4][:j]) / MM
            d = np.hypot(np.hypot(x, z), np.maximum(0, np.maximum(-s, s - o.length))); k = d < near; near[k] = d[k]
            own[k] = i; L.setdefault("x", np.zeros(len(P)))[k] = (x / MM)[k]; L.setdefault("s", np.zeros(len(P)))[k] = s0 + (s / MM)[k]; L.setdefault("z", np.zeros(len(P)))[k] = (z / MM)[k]
    x, s, z = L["x"], L["s"], L["z"]; ang = np.arctan2(x, z)  # 0 on the back of a finger, +-pi on its pad
    top, pad = smooth(0.05, 0.75, np.cos(ang)), smooth(-0.1, 0.45, -np.cos(ang))

    def groove(d, deep, wide):
        return -deep * np.exp(-(d / wide) ** 2) + deep * 0.28 * np.exp(-((np.abs(d) - 2.1 * wide) / (1.1 * wide)) ** 2)
    for i, c in enumerate(LIMBS):
        p1, p2, p3 = (v / MM for v in J[c][4]); mine = own == i; g = next((f["size"] for f in FINGERS if f["name"] == c), 1.1)
        finger = mine & (s > (17 if c != "t" else 30)); wob = 0.55 * noise(np.c_[x / 3.0, s / 9.0 + i * 7], 5 + i) + 0.22 * noise(np.c_[x / 1.2, s / 3 + i * 3], 9 + i)
        F = np.where(finger, 1.0, 0.0)
        # the loose skin over a joint: a fan of wrinkles, bowing away from its middle
        big, small = ((p1 + p2, None) if c == "t" else (p1, p1 + p2))
        for at, marks, deep in ((big, (-7.0, -5.2, -3.7, -2.4, -1.2, 0.1, 1.4, 2.8, 4.4, 6.2), 0.20), (small, (-2.8, -1.5, -0.2, 1.1, 2.5), 0.13)):
            if at is None: continue
            for q, o in enumerate(marks):
                o *= g; line = at + o * (1 + 0.035 * x * x / g) + wob * 1.1
                fade = np.exp(-(x / (6.6 * g)) ** 4) * (0.65 + 0.35 * noise(np.c_[x / 2.2, np.full(len(x), q * 5.0 + i)], 21)) * math.exp(-(o / (6.5 * g)) ** 2)
                h += F * top * fade * groove(s - line, deep, 0.36)
            red += F * top * np.exp(-((s - at) / 5.5) ** 2) * 0.75; dark += F * top * np.exp(-((s - at) / 4.5) ** 2) * 0.25
        # creases on the inside, where it folds
        folds = [(p1 - 1.4, 0.42), (p1 + 1.5, 0.36), (p1 + p2, 0.42), (19.5, 0.36), (22.0, 0.22)] if c != "t" else [(p1, 0.35), (p1 + 2.6, 0.25), (p1 + p2 + 0.3, 0.42), (p1 + p2 - 2.0, 0.2)]
        for at, deep in folds:
            d = s - at - wob * 0.7 + 0.018 * x * x; h += F * smooth(-0.35, 0.3, -np.cos(ang)) * groove(d, deep, 0.5); red += F * pad * 0.5 * np.exp(-(d / 1.1) ** 2); dark += F * pad * 0.45 * np.exp(-(d / 0.6) ** 2)
        # fingertips: pinker
        red += F * smooth(p1 + p2 + 2, p1 + p2 + p3, s) * (0.35 + 0.45 * pad)
        # the fold of skin round the nail
        _, half, n0, n1_ = next(r for r in nail_ring if r[0] == c); ss = s - p1 - p2
        edge = np.maximum(np.abs(x) - half, np.where(ss < (n0 + n1_) / 2, n0 - ss + 0.5 - 0.02 * x * x, -9)); on = F * (ss > 0) * (np.cos(ang) > -0.2) * smooth(n1_ + 0.5, n1_ - 2.5, ss)
        h += on * (0.30 * np.exp(-((edge - 0.95) / 0.75) ** 2) - 0.20 * np.exp(-(edge / 0.45) ** 2)); red += on * 0.5 * np.exp(-((edge - 0.5) / 1.1) ** 2); dark += on * 0.25 * np.exp(-((edge - 0.1) / 0.45) ** 2)
    # the palm's lines, and the wrist's
    limb = own >= 0; bodyish = ~(limb & (s > np.where(own == 4, 34, 20)) & (near < 0.016)); X, Y, Z = m.T; under = smooth(1.5, -5.0, Z) * bodyish; over = smooth(1.0, 5.0, Z) * bodyish
    xx, yy = X + 1.2 * n2 + 0.5 * n1, Y + 1.2 * noise(m / 3.0, 12)
    for pts, deep, wide in ((bowed((-44, 70), (-28, 65), (-8, 69), (8, 79), (15, 88)), 0.42, 0.75), (bowed((43, 66), (24, 60), (0, 50), (-26, 36)), 0.42, 0.75), (bowed((42, 63), (22, 54), (11, 38), (9, 16)), 0.5, 0.85),
                            (bowed((34, 84), (20, 80), (2, 84)), 0.16, 0.5), (bowed((-40, 82), (-26, 77), (-14, 80)), 0.16, 0.5), (bowed((4, 20), (0, 44), (-4, 66)), 0.14, 0.5), (bowed((30, -1), (0, 1), (-30, -2)), 0.35, 0.7), (bowed((30, -7), (0, -5), (-30, -8)), 0.25, 0.7)):
        d, t = to_line(xx, yy, pts); k = under * smooth(0, 0.08, t) * smooth(1, 0.85, t); h += k * groove(d, deep, wide); red += k * 0.5 * np.exp(-(d / 1.6) ** 2); dark += k * 0.4 * np.exp(-(d / 0.8) ** 2)
    # veins on the back, and the knuckles' looser, redder skin
    for pts in (bowed((-13, 4), (-9, 32), (-20, 52), (-23, 74)), bowed((-9, 32), (2, 52), (1, 76)), bowed((15, 8), (21, 36), (23, 72)), bowed((2, 52), (14, 60), (21, 48))):
        d, t = to_line(X + 1.6 * n3 + 0.6 * n2, Y, pts); k = over * smooth(0, 0.12, t) * smooth(1, 0.8, t); h += k * 0.34 * np.exp(-(d / 1.9) ** 2); blue += k * 0.8 * np.exp(-(d / 2.4) ** 2)
    for f in FINGERS:
        c = J[f["name"]][0]; q = np.hypot((X - c.x / MM) / 9, (Y - c.y / MM) / 9); red += over * 0.75 * np.exp(-q ** 2); w = over * np.exp(-q ** 4)
        for o in (-5, -2.6, -0.4, 1.8, 4.2): h += w * groove(Y - c.y / MM - o * (1 + 0.006 * (X - c.x / MM) ** 2) - 1.3 * noise(np.c_[X / 3.5, Y / 8], 31) , 0.10, 0.5)
    # the skin's own grain: coarser over the back than in the palm
    rough = 0.6 + 0.4 * over + 0.2 * top * (1 - bodyish); h += rough * (0.030 * n4 + 0.040 * n1 + 0.05 * n2)
    side = np.clip(np.where(bodyish, under, pad), 0, 1)
    col = back + (palm - back) * side[:, None]; red = np.clip(red + 0.12 * n3 + 0.10 * n2, 0, 1.2)[:, None]; dark = np.clip(dark, 0, 1)[:, None]; blue = np.clip(blue, 0, 1)[:, None]
    col = col * (1 + np.array([0.015, -0.125, -0.13]) * red) * (1 + np.array([-0.085, -0.02, 0.005]) * blue) * (1 - np.array([0.20, 0.30, 0.32]) * dark)
    col *= 1 + 0.025 * n3[:, None] + 0.018 * n1[:, None]
    return h, np.clip(col, 0, 1)


def spread(a, on, rounds=6):
    """Carry the edges of each piece outwards, so nothing from between them shows."""
    a = a.copy(); on = on.copy()
    for _ in range(rounds):
        s = np.zeros_like(a); c = np.zeros(on.shape)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            o = np.roll(on, (dy, dx), (0, 1)); s += np.roll(a, (dy, dx), (0, 1)) * (o[..., None] if a.ndim == 3 else o); c += o
        k = ~on & (c > 0); a[k] = s[k] / (c[k][:, None] if a.ndim == 3 else c[k]); on |= k
    return a


def pictures(p, uv, tri, ring):
    from PIL import Image
    at, on = laid(p, uv, tri); h = np.zeros(on.shape); col = np.zeros((*on.shape, 3))
    h[on], col[on] = detail(at[on], ring)
    slope = []
    for ax in (1, 0):  # along the page, and up it
        step = np.zeros(on.shape); rise = np.zeros(on.shape); ok = on & np.roll(on, -1, ax) & np.roll(on, 1, ax)
        d = np.linalg.norm((np.roll(at, -1, ax) - np.roll(at, 1, ax)) / MM, axis=2); ok &= (d > 1e-3) & (d < 4)
        rise[ok] = ((np.roll(h, -1, ax) - np.roll(h, 1, ax))[ok]) / np.maximum(d[ok], 0.12); slope.append(-rise)
    n = np.dstack([*slope, np.ones(on.shape)]); n /= np.linalg.norm(n, axis=2, keepdims=True)
    # which way it faces, across and up, one above the other in a single grey picture: small, and neither blurs the other
    flat = np.array([0.0, 0.0]); xy = spread(np.where(on[..., None], n[..., :2], flat), on)
    two = np.vstack([xy[::-1, :, 0], xy[::-1, :, 1]])
    Image.fromarray(np.round(np.clip(two * 0.5 + 0.5, 0, 1) * 255).astype(np.uint8), "L").save(WEB + "/skin-relief.webp", quality=84, method=6)
    mean = col[on].mean(0); c = spread(np.where(on[..., None], col, mean), on, 10); miss = c.sum(2) == 0; c[miss] = mean
    Image.fromarray(np.round(c[::-1] * 255).astype(np.uint8)).resize((768, 576), Image.LANCZOS).save(WEB + "/skin-colour.webp", quality=84, method=6)


# ----------------------------------------------------------------- preview
def box(c, size):
    c, h = np.array(c), np.array(size) / 2; v = np.array([[x, y, z] for x in (-1, 1) for y in (-1, 1) for z in (-1, 1)]) * h + c
    return v, None, [t for q in ((0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)) for t in ((q[0], q[1], q[2]), (q[0], q[2], q[3]))]


def bar(c, axis, r, long, n=20):
    ax = np.array(axis, float); e = np.cross(ax, (0.3, 0.5, 0.8)); e /= np.linalg.norm(e); g = np.cross(ax, e); a = np.arange(n) / n * 2 * math.pi
    v = np.concatenate([np.array(c) + ax * s * long + (e * np.cos(a)[:, None] + g * np.sin(a)[:, None]) * r for s in (-0.5, 0.5)])
    return v, None, [t for i in range(n) for t in ((i, i + n, (i + 1) % n), ((i + 1) % n, i + n, (i + 1) % n + n))]


VIEWS = {"back": (0.02, -0.06, 0.36), "palm": (0.0, 0.05, -0.36), "thumb": (0.33, 0.06, 0.10), "front": (0.05, 0.36, 0.10)}


def preview():
    import room
    parts = build(); f = parts["fit"]; s = bpy.context.scene; skin = parts["skin"]; room.cycles(int(os.environ.get("SPP", 24)))
    w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[1].default_value = 0.5
    sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 3; so = bpy.data.objects.new("sun", sun); s.collection.objects.link(so); so.rotation_euler = (0.7, 0.5, 0.8)
    c = bpy.data.cameras.new("cam"); co = bpy.data.objects.new("cam", c); s.collection.objects.link(co); s.camera = co; c.lens = 50; c.clip_start = 0.01
    skin.data.materials.append(room.material("skinpreview", (0.55, 0.36, 0.27), 0.55)); grey = room.material("held", (0.15, 0.17, 0.2), 0.4)
    for name in sys.argv[2:] or ["reach", "push", *SHAPED]:
        if name in f["shapes"]: p = f["shapes"][name]["posed"]
        else:
            m = blend(posed(POSES.get(name, {})), f["w"], f["names"]); p = np.einsum("vij,vj->vi", m[:, :3, :3], f["p"]) + m[:, :3, 3]
        skin.data.vertices.foreach_set("co", p.ravel()); skin.data.update(); things = []
        for v, _, t in held(name)[1:]:
            me = bpy.data.meshes.new("held"); me.from_pydata(v.tolist(), [], t); me.materials.append(grey); o = bpy.data.objects.new("held", me); s.collection.objects.link(o); things.append(o)
        for view, at in VIEWS.items():
            co.matrix_world = Matrix.Translation(at) @ (Vector((0.005, 0.07, -0.01)) - Vector(at)).to_track_quat("-Z", "Y").to_matrix().to_4x4()
            s.render.resolution_x, s.render.resolution_y = 520, 520; s.render.filepath = f"{OUT}/hand_{name}_{view}.jpg"; s.render.image_settings.file_format = "JPEG"
            bpy.ops.render.render(write_still=True)
        for o in things: bpy.data.objects.remove(o)


# ------------------------------------------------------------------ sleeve
CUFF = (-0.022, -0.074)  # the ribbed cuff, from its hem to where the sleeve blouses over it
AROUND = 40


def sleeve_shape(a, y):
    """Half the sleeve's width at an angle round the arm (0 at the thumb, a quarter turn at the back of the hand) and a place along it."""
    ys = [-0.62, -0.50, -0.36, -0.27, -0.20, -0.14, -0.105, -0.088, -0.078, -0.070, -0.045, -0.026, -0.022]
    rx = [66, 65, 60, 57, 53.5, 50, 47.5, 45, 40, 35.2, 34.2, 34.6, 34.0]; rz = [64, 63, 58, 54, 50, 45.5, 42.5, 39.5, 34, 29.0, 28.0, 28.4, 27.8]
    w, t = np.interp(y, ys, rx) * MM, np.interp(y, ys, rz) * MM
    r = 1 / np.sqrt((np.cos(a) / w) ** 2 + (np.sin(a) / t) ** 2)
    free = smooth(-0.074, -0.090, y); bump = lambda c, w: np.exp(-((y - c) / w) ** 2); inner = smooth(-0.35, 0.9, np.cos(a))
    # pushed together above the cuff; squeezed in the crook of the elbow; drawn in long lines round its outside and up the arm
    add = buckle(a, y, 0.036, 1, 3) * (6.0 * smooth(-0.185, -0.095, y) + 1.2) * MM * smooth(-0.24, -0.18, y)
    add += buckle(a, y, 0.033, 2, 7, 0.8) * 7.0 * MM * bump(-0.272, 0.052) * inner + buckle(a, y, 0.075, 2, 12) * 3.2 * MM * bump(-0.275, 0.085) * (1 - inner)
    add += buckle(a, y, 0.11, 1, 17, 1.2, 1.1) * 4.5 * MM * smooth(-0.29, -0.36, y)
    # hanging a little away from the arm below it
    add += 5 * MM * smooth(0.1, -1, np.sin(a)) * bump(-0.19, 0.09)
    return r + add * free


def sleeve_mesh(out, index):
    """A knitted sleeve with folds at the wrist and the elbow, gathered into a ribbed cuff."""
    ys = np.r_[CUFF[0], -0.0235, np.linspace(-0.029, -0.070, 5), np.linspace(-0.0765, -0.20, 22), np.linspace(-0.206, -0.345, 22), np.linspace(-0.365, -0.62, 11)]
    a = np.linspace(0, 2 * np.pi, AROUND + 1); Y, A = np.meshgrid(ys, a, indexing="ij"); R = sleeve_shape(A, Y)
    # the hem turns in, so the cuff has a thickness
    turned = [(0.0, 0.965), (-0.004, 0.925), (-0.020, 0.90)]
    Y = np.vstack([np.full(len(a), CUFF[0] + d) for d, _ in turned[::-1]] + [Y]); R = np.vstack([R[0] * k for _, k in turned[::-1]] + [R]); A = np.vstack([A[:3], A])
    p = np.stack([R * np.cos(A), Y, R * np.sin(A)], 2); m, k = p.shape[:2]
    # its own closing: the last column is the first again, with the pattern a whole number of times round
    n = np.cross(np.gradient(p, axis=1), np.gradient(p, axis=0)); e = (n[:, 0] + n[:, -1]); n[:, 0] = n[:, -1] = e; n /= np.linalg.norm(n, axis=2, keepdims=True)
    if (n[10] * (p[10] - [0, p[10, 0, 1], 0])).sum() < 0: n = -n
    q = np.array([[i * k + j, i * k + j + 1, (i + 1) * k + j + 1, (i + 1) * k + j] for i in range(m - 1) for j in range(k - 1)])
    P, N = p.reshape(-1, 3), n.reshape(-1, 3)
    if np.cross(P[q[200, 1]] - P[q[200, 0]], P[q[200, 2]] - P[q[200, 0]]) @ N[q[200, 0]] < 0: q = q[:, ::-1]
    long = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p, axis=0), axis=2).mean(1))]
    uv = np.stack([np.repeat((a / (2 * np.pi) * 4)[None], m, 0), np.repeat((-long / 0.082)[:, None], k, 1)], 2).reshape(-1, 2)
    shade = hollows(P, N, q, [], rays=56, reach=0.030); rib = smooth(CUFF[1] - 0.004, CUFF[1] + 0.002, P[:, 1])
    y = P[:, 1]; up = smooth(-0.225, -0.315, y); w = np.zeros((len(P), len(index))); w[:, index["upper"]] = up; w[:, index["fore"]] = 1 - up
    si, sw = bytes4(w, list(range(len(index)))); tri = np.r_[q[:, :3], q[:, [0, 2, 3]]]
    return dict(name="sleeve", position=out.add(P.astype(np.float32)), normal=out.add(unit(N)), skinIndex=out.add(si), skinWeight=out.add(sw), index=out.add(tri.astype(np.uint16)), uv=out.add(uv.astype(np.float32)),
                shade=out.add(np.round(np.clip(np.c_[shade, rib], 0, 1) * 255).astype(np.uint8)))


# ------------------------------------------------------------------- export
def held(name):
    """What is in the hand in a pose, roughly, and the end of the sleeve: they shade it."""
    out = [tube([(-0.16, 0.046, 0.040), (-0.032, 0.041, 0.035)])]; g = GRIPS.get(name)
    if name == "grip": out.append(bar(g["at"], g["axis"], g["bar"], 0.12))
    if name == "hook": out += [bar(g["at"], g["axis"], g["bar"], 0.24), box((0, g["at"][1], g["at"][2] - 0.06), (0.24, 0.033, 0.12))]
    if name == "cup":
        y, z = g["at"][1:]; out += [bar((0.0155, y, z - 0.066), (1, 0, 0), 0.0405, 0.092), bar((0.02, y, z), (1, 0, 0), 0.0052, 0.045)]
    return out


def tube(rings, n=20):
    p = np.array([[rx * math.cos(a), y, rz * math.sin(a)] for y, rx, rz in rings for a in np.linspace(0, 2 * math.pi, n, endpoint=False)]); t = []
    for r in range(len(rings) - 1):
        for i in range(n): a, b = r * n + i, r * n + (i + 1) % n; t += [(a, b, b + n), (a, b + n, a + n)]
    return p, np.zeros_like(p), t


class File:
    """Numbers one after the other, each list where a page can read it."""

    def __init__(self): self.data = bytearray()

    def add(self, a):
        while len(self.data) % 4: self.data.append(0)
        o = len(self.data); a = np.ascontiguousarray(a); self.data.extend(a.tobytes()); return [o, int(a.size)]


def bytes4(w, index):
    """The four bones that matter most to each point, and how much; they add up to exactly 255, or the surface is pulled towards the origin."""
    order = np.argsort(-w, axis=1)[:, :4]; v = np.take_along_axis(w, order, 1); v[v < 0.004] = 0; v /= v.sum(1, keepdims=True)
    q = np.round(v * 255).astype(np.int32); q[:, 0] += 255 - q.sum(1)
    return np.where(q > 0, np.array(index)[order], 0).astype(np.uint8), q.astype(np.uint8)


def unit(n):
    return np.round(np.c_[n, np.zeros(len(n))] * 127).astype(np.int8)


def skin_mesh(parts, f, out, index):
    """The skin: where it is and how it shifts in the poses that hold something, with the shade in each."""
    me = parts["skin"].data; quads = np.array([q.vertices[:] for q in me.polygons]); uv = np.empty(len(me.loops) * 2); me.uv_layers[0].data.foreach_get("uv", uv)
    # (what the cuff hides is left out)
    seen = f["p"][quads][:, :, 1].max(1) > -0.080; quads = quads[seen]; uv = uv.reshape(-1, 4, 2)[seen].reshape(-1, 2); loops = quads.ravel()
    # a point where the flat picture is cut has two places in it
    key = np.c_[loops, np.round(uv * 8192)].astype(np.int64); _, first, back = np.unique(key, axis=0, return_index=True, return_inverse=True); back = back.reshape(-1, 4)
    at = loops[first]; U = uv[first]; tri = np.r_[back[:, :3], back[:, [0, 2, 3]]]
    p, w = f["p"], f["w"]; ring = nails(); pictures(p, uv[np.arange(len(uv)).reshape(-1, 4)[:, [0, 1, 2, 0, 2, 3]].ravel()], quads[:, [0, 1, 2, 0, 2, 3]].reshape(-1, 3), ring["ring"])
    si, sw = bytes4(w[at], [index[n] for n in f["names"]])
    e = dict(name="skin", position=out.add(p[at].astype(np.float32)), normal=out.add(unit(f["normal"][at])), skinIndex=out.add(si), skinWeight=out.add(sw), index=out.add(tri.astype(np.uint16)), uv=out.add(np.round(np.clip(U, 0, 1) * 65535).astype(np.uint16)))
    open_ = blend(posed(POSES["reach"]), w, f["names"]); pr = np.einsum("vij,vj->vi", open_[:, :3, :3], p) + open_[:, :3, 3]
    shade = [hollows(pr, face_normals(pr, quads), quads, held(None))]; shift = []
    for name in SHAPED:
        x = f["shapes"][name]; n = face_normals(x["posed"], quads)
        if (n * np.einsum("vij,vj->vi", x["m"][:, :3, :3], f["normal"])).sum() < 0: n = -n
        shade.append(hollows(x["posed"], n, quads, held(name)))
        # its normals as they are then, brought back to where the skin rests
        r = np.einsum("vji,vj->vi", x["m"][:, :3, :3], n); r /= np.linalg.norm(r, axis=1, keepdims=True)
        most = np.abs(x["move"]).max(); shift.append(dict(name=name, most=round(float(most), 6), position=out.add(np.round(x["move"][at] / most * 127).astype(np.int8)), normal=out.add(np.round(np.clip((r - f["normal"])[at] / 2, -1, 1) * 127).astype(np.int8))))
    e["shade"] = out.add(np.round(np.clip(np.stack(shade, 1)[at], 0, 1) * 255).astype(np.uint8)); e["shift"] = shift
    return e, ring, [float(np.mean(v)) for v in shade]


def export():
    os.makedirs(WEB, exist_ok=True)
    parts = build(); f = parts["fit"]; out = File(); names = list(BONES); index = {n: i for i, n in enumerate(names)}; bones = []
    for n, (mum, length, rest) in BONES.items():
        m = Matrix((np.linalg.inv(BONES[mum][2]) @ rest if mum else rest).tolist()); p, q, _ = m.decompose()
        bones.append(dict(name=n, parent=index[mum] if mum else -1, pos=[round(v, 6) for v in p], quat=[round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)], length=round(length, 6)))
    skin, nail, mean = skin_mesh(parts, f, out, index)
    k = len(nail["p"]); si = np.zeros((k, 4), np.uint8); si[:, 0] = [index[b] for b in nail["bone"]]; sw = np.zeros((k, 4), np.uint8); sw[:, 0] = 255
    nail_ = dict(name="nail", position=out.add(nail["p"].astype(np.float32)), normal=out.add(unit(nail["n"])), skinIndex=out.add(si), skinWeight=out.add(sw), index=out.add(nail["tri"].astype(np.uint16).ravel()), colour=out.add(np.round(nail["col"] * 255).astype(np.uint8)))
    meshes = [skin, nail_, sleeve_mesh(out, index)]

    def quat(r):
        q = Matrix(turn(r).tolist()).to_quaternion()
        return [round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)]
    pack.write(WEB + "/hand.bin", bytes(out.data))
    json.dump(dict(bones=bones, meshes=meshes, poses={p: {b: quat(r) for b, r in v.items()} for p, v in POSES.items()}, grips={n: dict(at=g["at"], axis=g["axis"]) for n, g in GRIPS.items()}, shaped=SHAPED, shoulder=SHOULDER, elbow=ELBOW), open(WEB + "/hand.json", "w"), separators=(",", ":"))
    print("hand", len(out.data) // 1024, "KB raw,", [(n, os.path.getsize(f"{WEB}/{n}") // 1024) for n in sorted(os.listdir(WEB))], "KB", [(m["name"], m["index"][1] // 3) for m in meshes], "triangles; mean light", [round(v, 2) for v in mean])


if __name__ == "__main__":
    preview() if len(sys.argv) > 1 and sys.argv[1] == "preview" else export()
