"""The visitor's own legs and feet, seen when looking down: dark blue jeans and
clean white leather sneakers with laces and a heel tab.

    blender.nosync/bin/python tools/feet.py preview [pose ...]   renders the poses, to check them
    blender.nosync/bin/python tools/feet.py                      writes public/scene/feet/feet.json and feet.bin

Everything is drawn from numbers, here: the shoe from its outline, a cupsole
under it and an upper lofted over it to a line along the top; the jeans as rings down
each leg, the cloth bunched where it breaks on the shoe, creased behind the knee
and drawn in long folds between (cloth.py). Weighted to a skeleton (hips, and per leg thigh, shin,
foot and toe) which the page bends, components/scene/feet.ts.

Axes as Blender's: x right, y the way the body faces, z up, the floor at z = 0,
the middle of the body at x = 0 and the ankles at y = 0. Left is -x. At rest the
legs stand straight and the feet are flat.
"""
import json, math, os, sys

os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")  # (small products: its threads only wait for each other)
import bpy  # before bmesh, which needs it
import bmesh
import numpy as np
from mathutils import Euler, Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import pack
from cloth import buckle, hollows, noise, smooth

HERE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
WEB = os.path.normpath(HERE + "/../public/scene/feet")
OUT = HERE + "/downloads.nosync/room"

# the body, in metres
HALF = 0.09  # hip joints and ankles either side of the middle
ANKLE = 0.095  # the ankle joint above the floor, standing in the shoe
SHIN = 0.40
THIGH = 0.41
KNEE = ANKLE + SHIN
HIP = KNEE + THIGH
BALL = (0.140, 0.034)  # the ball of the foot: ahead of the ankle, above the floor
TOE = 0.205  # where the toes end, ahead of the ankle
HEEL = 0.087  # the back of the shoe, behind the ankle
TIP = 0.219  # the front of the shoe


# ------------------------------------------------------------------ outline
# the right shoe from above (lateral is +x), from the back of the heel round by the outside
SHAPE = [(0.000, -0.087), (0.021, -0.082), (0.033, -0.066), (0.039, -0.038), (0.040, 0.000), (0.042, 0.035), (0.047, 0.075), (0.051, 0.112), (0.053, 0.140),
         (0.050, 0.166), (0.043, 0.188), (0.029, 0.207), (0.011, 0.217), (-0.007, 0.219), (-0.025, 0.214), (-0.040, 0.201), (-0.050, 0.180), (-0.055, 0.151),
         (-0.054, 0.121), (-0.048, 0.082), (-0.039, 0.042), (-0.035, 0.002), (-0.037, -0.036), (-0.034, -0.065), (-0.022, -0.082)]


def catmull(points, per=16):
    p = np.array(points, float); n = len(p); out = []
    for i in range(n):
        p0, p1, p2, p3 = p[(i - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]
        for t in np.linspace(0, 1, per, endpoint=False):
            out.append(0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3))
    return np.array(out)


def resample(line, n, closed=False):
    """n points evenly along a polyline (n + 1 with the end, when open)."""
    pts = np.vstack([line, line[:1]]) if closed else line
    seg = np.linalg.norm(np.diff(pts, axis=0), axis=1); s = np.r_[0, np.cumsum(seg)]
    want = np.linspace(0, s[-1], n + (0 if closed else 1), endpoint=not closed)
    return np.c_[np.interp(want, s, pts[:, 0]), np.interp(want, s, pts[:, 1])]


def inward(loop):
    """Inward normals of a closed loop that runs anticlockwise."""
    t = np.roll(loop, -1, 0) - np.roll(loop, 1, 0); t /= np.linalg.norm(t, axis=1, keepdims=True)
    return np.c_[-t[:, 1], t[:, 0]]


DENSE = catmull(SHAPE)
TIP_AT = int(np.argmax(DENSE[:, 1]))


def spring(y):
    """How far the sole curves up off the floor: at the toe, and a little round the heel."""
    return 0.013 * smooth(0.12, 0.222, y) ** 1.6 + 0.004 * smooth(-0.06, -0.09, y)


def wall(y):
    """Height of the sole's side above its bottom."""
    return 0.026 - 0.004 * smooth(-0.05, 0.12, y)


def sole_top(y):
    return wall(y) + 0.65 * spring(y)


# the line along the top of the upper: where it is from the back, and its height
TOP_Y = [-0.081, -0.060, -0.030, 0.000, 0.030, 0.060, 0.090, 0.115, 0.140, 0.160, 0.178, 0.194, 0.204]
TOP_Z = [0.084, 0.089, 0.093, 0.100, 0.101, 0.096, 0.090, 0.084, 0.077, 0.070, 0.064, 0.057, 0.051]
# how square the upper is across: upright at the heel, rounder over the toes
SQUARE_Y = [-0.09, -0.02, 0.06, 0.13, 0.17, 0.22]
SQUARE_N = [3.6, 3.3, 3.1, 3.0, 2.8, 2.6]


class Mesh:
    """Vertices with bone weights (by name), faces with a material."""

    def __init__(self):
        self.co = []; self.w = []; self.f = []; self.mat = []

    def v(self, p, w):
        self.co.append(tuple(float(c) for c in p)); self.w.append(dict(w)); return len(self.co) - 1

    def face(self, idx, mat):
        self.f.append(tuple(idx)); self.mat.append(mat)

    def tube(self, rings, mat, closed=True):
        for a, b in zip(rings, rings[1:]):
            n = len(a)
            for i in range(n if closed else n - 1):
                self.face((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]), mat)

    def fan(self, ring, centre, mat, flip=False):
        n = len(ring)
        for i in range(n):
            f = (ring[i], ring[(i + 1) % n], centre)
            self.face(f[::-1] if flip else f, mat)


def foot_weights(y, side):
    k = float(smooth(0.105, 0.165, y))
    return {f"foot.{side}": 1 - k, f"toe.{side}": k} if k > 0.001 else {f"foot.{side}": 1.0}


# --------------------------------------------------------------------- shoe
def shoe(m, side):
    """One sneaker, built as the right one and mirrored for the left. Returns where the upper's faces start, to lay things on it."""
    sx = 1 if side == "R" else -1
    x0 = sx * HALF
    P = lambda x, y, z: (x0 + sx * x, y, z)
    # sole: rings round the outline, from the bottom up to a ledge the upper sits in
    NS = 72
    out = resample(DENSE, NS, closed=True); nin = inward(out)
    prof = [(0.004, 0.0, 0.0), (0.0012, 0.0, 0.001), (0.0, 0.0, 0.0035), (0.0, 0.26, 0), (0.0009, 0.29, 0), (0.0002, 0.33, 0),
            (0.0, 1.0, -0.0015), (0.0009, 1.0, 0), (0.0032, 1.0, 0), (0.0055, 1.0, -0.004)]
    rings = []
    for inset, frac, dz in prof:
        r = []
        for p, n in zip(out, nin):
            y = p[1]; zb = spring(y); zt = sole_top(y)
            z = zb + dz if frac == 0 else zb + (zt - zb) * frac + dz
            q = p + n * inset
            r.append(m.v(P(q[0], q[1], z), foot_weights(q[1], side)))
        rings.append(r)
    m.tube(rings[:4], "sole"); m.tube(rings[3:], "rubber")
    c = out.mean(0)
    m.fan(rings[0], m.v(P(c[0], c[1], 0.0), foot_weights(c[1], side)), "sole", flip=True)
    m.fan(rings[-1], m.v(P(c[0], c[1], sole_top(c[1]) - 0.004), foot_weights(c[1], side)), "rubber")

    # upper: stations from the heel to the toe, each a section from the inner edge over the top to the outer
    M, K = 40, 12
    lat = resample(DENSE[: TIP_AT + 1], M); med = resample(np.vstack([DENSE[TIP_AT:], DENSE[:1]])[::-1], M)
    # pull the edge in a little, so the leather sits inside the sole's lip
    loop = np.vstack([lat, med[1:-1][::-1]]); lin = inward(loop) * 0.0026
    lat = lat + lin[: M + 1]; med[1:-1] = med[1:-1] + lin[M + 1:][::-1]
    med[0], med[-1] = lat[0], lat[-1]
    grid = {}
    for j in range(M + 1):
        L, Md = lat[j], med[j]
        mid = (L + Md) / 2
        # the top line runs under the middle of each section, kept a little in from the heel and the toe
        y0, y1 = lat[0][1], lat[-1][1]
        sy = float(np.interp(mid[1], [y0, y0 + 0.02, y1 - 0.03, y1], [TOP_Y[0], y0 + 0.02, y1 - 0.03, TOP_Y[-1]]))
        S = np.array([mid[0] * 0.7, sy]); Sz = float(np.interp(sy, TOP_Y, TOP_Z)) + 0.35 * spring(sy)
        for col in range(2 * K + 1):
            if j in (0, M) and col > K:
                grid[j, col] = grid[j, 2 * K - col]; continue
            k = col if col <= K else 2 * K - col
            E = Md if col <= K else L
            n = float(np.interp(E[1], SQUARE_Y, SQUARE_N))
            t = k / K * math.pi / 2
            hc = max(0.0, math.cos(t)) ** (2 / n); vs = max(0.0, math.sin(t)) ** (2 / n)
            xy = S + (E - S) * hc
            zb = sole_top(E[1]) - 0.0018
            z = zb + (Sz - zb) * vs
            grid[j, col] = m.v(P(xy[0], xy[1], z), foot_weights(xy[1], side))
    first = len(m.f)
    for j in range(M):
        for col in range(2 * K):
            opening = m.co[grid[j, K]][1] < 0.018 and abs(col + 0.5 - K) < 3.2
            m.face((grid[j, col], grid[j + 1, col], grid[j + 1, col + 1], grid[j, col + 1]), "lining" if opening else "leather")
    return first


def lay(m, side, surface):
    """Laces, eyelets, seams and the heel tab, laid on the upper."""
    sx = 1 if side == "R" else -1
    x0 = sx * HALF
    down = Vector((0, 0, -1))
    fw = lambda p: foot_weights(p.y, side)

    def on(x, y):
        hit = surface.ray_cast(Vector((x0 + sx * x, y, 0.3)), down)
        nrm = hit[1] if hit[1].z > 0 else -hit[1]
        return hit[0], nrm

    def strip(path, width, lift, mat, sides=None):
        """A ribbon along points (x, y) on the upper: flat, or a flattened tube when sides is given."""
        pts = [on(x, y) for x, y in path]
        rings = []
        for i, (p, nrm) in enumerate(pts):
            tan = (pts[min(i + 1, len(pts) - 1)][0] - pts[max(i - 1, 0)][0]).normalized()
            up = (nrm - tan * nrm.dot(tan)).normalized(); acr = tan.cross(up)
            l = lift(i / (len(pts) - 1)) if callable(lift) else lift
            if sides:
                w, t = width
                r = [m.v(p + up * l + acr * (math.cos(k / sides * 2 * math.pi) * w / 2) + up * (math.sin(k / sides * 2 * math.pi) * t / 2), fw(p)) for k in range(sides)]
            else:
                r = [m.v(p + up * l + acr * (s * width / 2), fw(p)) for s in (1, -1)]
            rings.append(r if sx > 0 else r[::-1])
        if sides:
            m.tube(rings, mat)
            m.fan(rings[0], m.v(pts[0][0], fw(pts[0][0])), mat, flip=sx > 0)
            m.fan(rings[-1], m.v(pts[-1][0], fw(pts[-1][0])), mat, flip=sx < 0)
        else:
            m.tube(rings, mat, closed=False)

    rows = list(np.linspace(0.108, 0.026, 7))
    gap = list(np.linspace(0.0150, 0.0185, 7))
    holes = [[(-g, y), (g, y)] for y, g in zip(rows, gap)]
    # eyelets: a small dark ring round each hole
    for row in holes:
        for x, y in row:
            p, nrm = on(x, y)
            a = nrm.orthogonal().normalized(); b = nrm.cross(a)
            ring = [m.v(p + nrm * 0.0005 + (a * math.cos(i / 10 * 2 * math.pi) + b * math.sin(i / 10 * 2 * math.pi)) * 0.0027, fw(p)) for i in range(10)]
            m.fan(ring, m.v(p + nrm * 0.0004, fw(p)), "dark")
    # seams: round the lacing, and across the toe
    edge = []
    for i in range(25):
        t = i / 24
        if t < 0.4:  # down the inside
            k = t / 0.4; edge.append((-0.029 - 0.002 * k, 0.020 + k * 0.088))
        elif t < 0.6:  # round the bottom
            k = (t - 0.4) / 0.2; a = math.pi * (1 - k)
            edge.append((0.031 * math.cos(a), 0.108 + 0.016 * math.sin(a)))
        else:
            k = (t - 0.6) / 0.4; edge.append((0.031 + 0.002 * (1 - k) - 0.002, 0.108 - k * 0.088))
    for off in (0.0, 0.0026):
        strip([(x * (1 + off / 0.03), y + (off if y > 0.108 else 0)) for x, y in edge], 0.0011, 0.0005, "stitch")
    toe = [(x, 0.158 - 0.045 * (abs(x) / 0.05) ** 2.2 + (0.002 if x < 0 else 0)) for x in np.linspace(-0.047, 0.044, 21)]
    for off in (0.0, 0.0025):
        strip([(x, y - off) for x, y in toe], 0.0011, 0.0005, "stitch")
    # laces: straight across the bottom pair, then crossing up to the top
    segs = [((0, 0), (0, 1), 0)]
    for i in range(len(rows) - 1):
        segs.append(((i, 0), (i + 1, 1), 1 + (i % 2)))
        segs.append(((i, 1), (i + 1, 0), 2 - (i % 2)))
    for (ra, ca), (rb, cb), over in segs:
        (xa, ya), (xb, yb) = holes[ra][ca], holes[rb][cb]
        path = [(xa + (xb - xa) * t, ya + (yb - ya) * t) for t in np.linspace(0, 1, 8)]
        lift = lambda t, o=over: -0.0012 + 0.0032 * math.sin(math.pi * t) ** 0.35 + (0.0018 if o == 2 else 0) * math.sin(math.pi * t) ** 0.6
        strip(path, (0.0074, 0.0020), lift, "laces", sides=6)
    # heel tab: a short strap up the back of the heel, standing a little above the collar
    grid = []
    for zi in range(7):
        z = 0.048 + zi * 0.0072
        row = []
        for xi in range(5):
            x = (xi / 4 - 0.5) * 0.024 * (1 - 0.3 * max(0, (z - 0.084) / 0.009) ** 2)
            hit = surface.ray_cast(Vector((x0 + sx * x, -0.3, min(z, 0.080))), Vector((0, 1, 0)))
            p = hit[0].copy(); p.z = z
            p.y -= 0.0012 + max(0, z - 0.080) * 0.25
            row.append(p)
        grid.append(row)
    o = [[m.v(p, fw(p)) for p in row] for row in grid]
    i_ = [[m.v(p + Vector((0, 0.0028, 0)), fw(p)) for p in row] for row in grid]
    F = lambda f, flip=False: m.face(f if (sx > 0) != flip else f[::-1], "tab")
    for zi in range(6):
        for xi in range(4):
            F((o[zi][xi], o[zi][xi + 1], o[zi + 1][xi + 1], o[zi + 1][xi]))
            F((i_[zi][xi], i_[zi + 1][xi], i_[zi + 1][xi + 1], i_[zi][xi + 1]))
        F((o[zi][0], o[zi + 1][0], i_[zi + 1][0], i_[zi][0]))
        F((o[zi][4], o[zi + 1][4], i_[zi + 1][4], i_[zi][4]), True)
    for xi in range(4):
        F((o[6][xi], o[6][xi + 1], i_[6][xi + 1], i_[6][xi]), True)


# -------------------------------------------------------------------- jeans
def superellipse(n, rx, ry, e=2.3):
    """Points round an ellipse made squarer by e, starting at the front (+y) and going round by the right."""
    a = np.linspace(0, 2 * np.pi, n, endpoint=False)
    s, c = np.sin(a), np.cos(a)
    return np.c_[np.sign(s) * np.abs(s) ** (2 / e) * rx, np.sign(c) * np.abs(c) ** (2 / e) * ry], a


# height above the hip joints (or the floor, below the knee): centre across and forward, half widths
LEG = [  # (z, cx, cy, rx, ry)  for the right leg; cx from the middle of the body
    (HIP + 0.115, 0.086, -0.022, 0.091, 0.104),
    (HIP + 0.06, 0.087, -0.024, 0.093, 0.109),
    (HIP + 0.00, 0.089, -0.018, 0.092, 0.108),
    (HIP - 0.05, 0.092, -0.010, 0.089, 0.104),
    (HIP - 0.09, 0.097, -0.004, 0.086, 0.095),
    (HIP - 0.13, 0.100, 0.000, 0.083, 0.088),
    (HIP - 0.20, 0.099, 0.002, 0.078, 0.082),
    (HIP - 0.28, 0.096, 0.003, 0.072, 0.076),
    (KNEE + 0.06, 0.092, 0.004, 0.063, 0.067),
    (KNEE + 0.00, 0.090, 0.006, 0.059, 0.063),
    (KNEE - 0.07, 0.090, 0.001, 0.055, 0.060),
    (KNEE - 0.16, 0.090, -0.005, 0.055, 0.061),
    (0.20, 0.090, -0.009, 0.056, 0.063),
    (0.13, 0.090, -0.013, 0.058, 0.068),
    (0.072, 0.090, -0.017, 0.060, 0.076),
]


AROUND = 40


def leg_rings():
    """Heights of the rings, close together where the cloth is creased."""
    parts = ((HIP + 0.115, HIP - 0.10, 5), (HIP - 0.10, KNEE + 0.09, 10), (KNEE + 0.09, KNEE - 0.09, 17), (KNEE - 0.09, 0.27, 8), (0.27, 0.094, 28), (0.094, 0.072, 4))
    return [z for i, (a, b, n) in enumerate(parts) for z in np.linspace(a, b, n + 1)[0 if i == 0 else 1:]]


def cloth_folds(a, z, seed):
    """How far the denim stands off a smooth leg, in metres, at an angle round it (0 in front, a quarter turn outside) and a height."""
    front = np.maximum(0, np.cos(a)); back = np.maximum(0, -np.cos(a)); bump = lambda c, w: np.exp(-((z - c) / w) ** 2)
    mm = 0.001
    # too long by a few centimetres: it piles up on the shoe, most of all in front
    add = buckle(a, z, 0.047, 1, seed, 1.0, 0.8) * 13.0 * mm * smooth(0.29, 0.12, z) * (0.72 + 0.28 * np.cos(a)) * (0.35 + 0.65 * smooth(0.074, 0.105, z))
    add += buckle(a, z, 0.026, 2, seed + 40, 0.8) * 3.0 * mm * smooth(0.21, 0.13, z) * smooth(0.085, 0.105, z)
    # long slanting drapes down the shin and over the thigh
    add += buckle(a, z, 0.12, 1, seed + 10, 1.4, 0.8) * 9.0 * mm * bump(0.33, 0.12) + buckle(a, z, 0.105, 1, seed + 15, 1.4, 0.8) * 10.5 * mm * bump(HIP - 0.19, 0.14)
    # sharp creases in the hollow of the knee, and the knee itself worn out round, with a few lines above and below
    add += buckle(a, z, 0.034, 2, seed + 20, 0.9, 0.75) * 9.0 * mm * bump(KNEE + 0.002, 0.062) * back ** 0.7
    add += 4.5 * mm * front ** 1.5 * bump(KNEE - 0.008, 0.05) + buckle(a, z, 0.044, 2, seed + 25, 0.9, 0.8) * 6.0 * mm * (bump(KNEE + 0.08, 0.036) + bump(KNEE - 0.08, 0.036)) * (0.4 + 0.6 * front)
    # whiskers, where the lap folds when you sit
    add += buckle(a, z, 0.034, 1, seed + 30, 0.8, 0.8) * 6.0 * mm * bump(HIP - 0.06, 0.06) * front
    return add


def jeans(m, side):
    sx = 1 if side == "R" else -1
    N = AROUND; seed = 5 if side == "R" else 71
    tab = np.array(LEG)
    rings = []; colours = []; raw = []
    for z in leg_rings():
        zz = np.clip(z, tab[-1, 0], tab[0, 0])
        cx, cy, rx, ry = (float(np.interp(zz, tab[::-1, 0], tab[::-1, i])) for i in range(1, 5))
        pts, a = superellipse(N, rx, ry)
        add = cloth_folds(a, np.full(N, z), seed); wide = np.hypot(pts[:, 0], pts[:, 1])
        ring = []
        for (px, py), ang, off, far in zip(pts, a, add, wide):
            front = math.cos(ang)  # 1 at the front, -1 behind
            outer = math.sin(ang)  # 1 on the outside of the leg
            # where the hem rests on the shoe: higher at the front, lower behind
            tilt = smooth(0.24, 0.075, z)
            zt = z + tilt * (0.027 * front + 0.004 * front * front - 0.003)
            # the hem is a turned-up band, standing a little proud, and not quite round
            r = 1 + off / far + 0.018 * float(smooth(0.0885, 0.0865, z)) + 0.02 * float(smooth(0.12, 0.075, z)) * math.sin(2 * ang + seed)
            x = sx * (cx + px * r); y = cy + py * r
            # weights: the hips at the top, the thigh, the shin below the knee, a little of the foot at the hem
            # (the knee is a bone of its own that turns half as far as the shin, which keeps the knee round)
            wt = float(smooth(HIP + 0.03, HIP - 0.11, z)); wf = 0.55 * float(smooth(0.17, 0.08, zt)) * (0.6 + 0.4 * front)
            kk = (z - (KNEE - 0.085)) / 0.17
            above = float(smooth(0.45, 1.0, kk)); below = float(smooth(0.55, 0.0, kk)); mid = 1 - above - below
            w = {"hips": 1 - wt, f"thigh.{side}": wt * above, f"knee.{side}": wt * mid, f"shin.{side}": below * (1 - wf), f"foot.{side}": wf}
            ring.append(m.v((x, y, zt), {k: v for k, v in w.items() if v > 1e-4}))
            # lighter where it wears (the front of the thigh, the knee, the tops of the folds, the edge of the hem), darker down in the folds
            fade = 0.16 * max(0.0, front) ** 1.5 * (math.exp(-((z - (HIP - 0.2)) / 0.14) ** 2) + 0.8 * math.exp(-((z - KNEE) / 0.07) ** 2)) + 0.10 * float(smooth(0.0745, 0.072, z))
            colours.append(1.0 + fade + float(np.clip(off / 0.008, -0.6, 1.0)) * 0.26)
        raw.append((ring, sx * cx, cy))
        rings.append(ring if sx > 0 else ring[::-1])

    def out_of(ring, i, ccx, ccy):
        p = Vector(m.co[ring[i]]); t = (Vector(m.co[ring[(i + 1) % N]]) - Vector(m.co[ring[i - 1]])).normalized(); o = Vector((p.x - ccx, p.y - ccy, 0)).normalized()
        return p, t, (o - t * o.dot(t)).normalized()
    # the seams down the outside and the inside of the leg: a narrow ridge, felled
    for i0, width in ((N // 4, 0.0050), (3 * N // 4, 0.0040)):
        strip = []
        for ring, ccx, ccy in raw:
            p, t, out = out_of(ring, i0, ccx, ccy)
            strip.append([m.v(p + out * h + t * (k * width / 2), m.w[ring[i0]]) for k, h in ((-1, 0.0002), (0, 0.0014), (1, 0.0002))]); colours.extend([0.94, 1.10, 0.94])
        m.tube(strip, "seam", closed=False)
    # a line of thread round the top of the hem
    j = int(np.argmin([abs(z - 0.0870) for z in leg_rings()])); strip = []; ring, ccx, ccy = raw[j]
    for i in list(range(N)) + [0]:
        p, t, out = out_of(ring, i, ccx, ccy); strip.append([m.v(p + out * 0.0007 + Vector((0, 0, h)), m.w[ring[i]]) for h in (-0.0008, 0.0008)]); colours.extend([1.0, 1.0])
    m.tube(strip, "thread", closed=False)
    # the hem turns inside, so it has a thickness
    inner = []
    for i in rings[-1]:
        x, y, z = m.co[i]
        cx = sx * 0.090; cy = -0.019
        inner.append(m.v((cx + (x - cx) * 0.93, cy + (y - cy) * 0.93, z + 0.012), m.w[i])); colours.append(0.6)
    rings.append(inner)
    m.tube(rings, "jeans")
    return colours


# ----------------------------------------------------------------- assembly
MATS = ["jeans", "seam", "thread", "leather", "lining", "sole", "rubber", "tab", "laces", "stitch", "dark"]
BONES = ["hips"] + [f"{b}.{s}" for s in ("L", "R") for b in ("thigh", "knee", "shin", "foot", "toe")]


def to_object(m, name):
    me = bpy.data.meshes.new(name)
    me.from_pydata(m.co, [], m.f)
    me.polygons.foreach_set("material_index", np.array([MATS.index(x) for x in m.mat], np.int32))
    # every surface faces out: closed and open tubes by their shape, flat things lying on the shoe away from it
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    flat = {MATS.index("stitch"), MATS.index("dark")}
    for f in bm.faces:
        c = f.calc_center_median()
        if f.material_index in flat:
            inside = Vector((math.copysign(HALF, c.x), 0.06, 0.03))
            if f.normal.dot(c - inside) < 0: f.normal_flip()
        elif f.material_index in (MATS.index("seam"), MATS.index("thread")):
            if f.normal.dot(Vector((c.x - math.copysign(HALF, c.x), c.y, 0))) < 0: f.normal_flip()
    bm.to_mesh(me); bm.free()
    me.update()
    o = bpy.data.objects.new(name, me); bpy.context.scene.collection.objects.link(o)
    for nm in MATS:
        me.materials.append(bpy.data.materials.get(nm) or bpy.data.materials.new(nm))
    for p in me.polygons: p.use_smooth = True
    groups = {b: o.vertex_groups.new(name=b) for b in BONES}
    for i, w in enumerate(m.w):
        for g, v in w.items():
            groups[g].add([i], v, "REPLACE")
    return o


def armature():
    a = bpy.data.armatures.new("legs"); o = bpy.data.objects.new("legs", a); bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    eb = a.edit_bones

    def bone(name, head, tail, parent=None):
        b = eb.new(name); b.head = head; b.tail = tail
        y = (Vector(tail) - Vector(head)).normalized()
        b.align_roll(Vector((1, 0, 0)).cross(y))  # x to the body's right, z = x cross y
        if parent: b.parent = eb[parent]; b.use_connect = False
        return b

    bone("hips", (0, 0, HIP), (0, 0, HIP + 0.15))
    for s, sx in (("L", -1), ("R", 1)):
        x = sx * HALF
        bone(f"thigh.{s}", (x, 0, HIP), (x, 0, KNEE), "hips")
        bone(f"knee.{s}", (x, 0, KNEE), (x, 0, KNEE - 0.08), f"thigh.{s}")
        bone(f"shin.{s}", (x, 0, KNEE), (x, 0, ANKLE), f"thigh.{s}")
        bone(f"foot.{s}", (x, 0, ANKLE), (x, BALL[0], BALL[1]), f"shin.{s}")
        bone(f"toe.{s}", (x, BALL[0], BALL[1]), (x, TOE, BALL[1]), f"foot.{s}")
    bpy.ops.object.mode_set(mode="OBJECT")
    for b in o.pose.bones: b.rotation_mode = "XYZ"
    return o


def build():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    m = Mesh()
    for side in ("L", "R"):
        first = shoe(m, side)
        # a surface to lay the laces on: just this upper
        sub = [m.f[i] for i in range(first, len(m.f))]
        bvh = BVHTree.FromPolygons([Vector(c) for c in m.co], sub)
        lay(m, side, bvh)
    colours = {}
    for side in ("L", "R"):
        before = len(m.co)
        c = jeans(m, side)
        for i, v in enumerate(c): colours[before + i] = v
    o = to_object(m, "legs")
    # vertex shade: the jeans' wear, and darker inside the folds
    col = o.data.color_attributes.new("shade", "BYTE_COLOR", "POINT")
    shade = np.ones((len(m.co), 4), np.float32)
    for i, v in colours.items(): shade[i, :3] = v * 0.8
    shade[[i for i in range(len(m.co)) if i not in colours], :3] = 0.8
    col.data.foreach_set("color", shade.ravel())
    arm = armature()
    mo = o.modifiers.new("arm", "ARMATURE"); mo.object = arm
    return dict(mesh=o, arm=arm)


# ------------------------------------------------------------------ preview
def pose(arm, name):
    """Rough poses for looking at the model; the page works out its own."""
    P = {
        "stand": {},
        "step": {"thigh.R": (24, 0, 0), "shin.R": (-12, 0, 0), "knee.R": (-6, 0, 0), "knee.L": (-4, 0, 0), "foot.R": (6, 0, 0), "thigh.L": (-10, 0, 0), "shin.L": (-8, 0, 0), "foot.L": (-12, 0, 0), "toe.L": (30, 0, 0)},
        "crouch": {"hips": (-14, 0, 0), "thigh.L": (68, 0, 0), "thigh.R": (68, 0, 0), "knee.L": (-51, 0, 0), "knee.R": (-51, 0, 0), "shin.L": (-102, 0, 0), "shin.R": (-102, 0, 0), "foot.L": (34, 0, 0), "foot.R": (34, 0, 0)},
    }[name]
    for b in arm.pose.bones:
        b.rotation_euler = Euler([math.radians(v) for v in P.get(b.name, (0, 0, 0))], "XYZ")
        b.location = (0, 0, 0)
    # stand the lowest point of the soles on the floor (moving the mesh with its skeleton)
    o = bpy.data.objects["legs"]
    arm.location = o.location = (0, 0, 0)
    bpy.context.view_layer.update()
    me = o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh()
    low = min(v.co.z for v in me.vertices)
    o.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh_clear()
    arm.location = o.location = (0, 0, -low)
    bpy.context.view_layer.update()
    return -low


def materials(o):
    import room
    looks = dict(
        jeans=room.material("jeansp", (0.040, 0.055, 0.105), 0.85),
        seam=room.material("seamp", (0.075, 0.090, 0.150), 0.9),
        thread=room.material("threadp", (0.35, 0.20, 0.08), 0.9),
        rubber=room.material("rubberp", (0.72, 0.70, 0.65), 0.6),
        leather=room.material("leatherp", (0.82, 0.80, 0.76), 0.42, Coat_Weight=0.15),
        lining=room.material("liningp", (0.03, 0.03, 0.035), 0.8),
        sole=room.material("solep", (0.40, 0.17, 0.055), 0.55),
        tab=room.material("tabp", (0.40, 0.17, 0.055), 0.6),
        laces=room.material("lacesp", (0.80, 0.79, 0.76), 0.85),
        stitch=room.material("stitchp", (0.62, 0.61, 0.59), 0.8),
        dark=room.material("darkp", (0.05, 0.05, 0.05), 0.4, 0.5),
    )
    # the jeans' shade multiplies their colour
    j = looks["jeans"]; n, l = j.node_tree.nodes, j.node_tree.links
    a = n.new("ShaderNodeVertexColor"); a.layer_name = "shade"
    mx = n.new("ShaderNodeMix"); mx.data_type = "RGBA"; mx.blend_type = "MULTIPLY"; mx.inputs[0].default_value = 1
    mx.inputs[6].default_value = (0.040 / 0.8, 0.055 / 0.8, 0.105 / 0.8, 1); l.new(a.outputs[0], mx.inputs[7]); l.new(mx.outputs[2], n["Principled BSDF"].inputs["Base Color"])
    for i, nm in enumerate(MATS): o.data.materials[i] = looks[nm]


def preview():
    import room
    parts = build(); o, arm = parts["mesh"], parts["arm"]
    materials(o)
    s = bpy.context.scene
    floor = room.material("floorp", tex=room.DL + "/textures/oak_floor", scale=1 / 1.9, bump=0.6, tint=(1, 1, 1))
    bm = bmesh.new(); bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=2.0); me = bpy.data.meshes.new("floor"); bm.to_mesh(me); bm.free()
    fl = bpy.data.objects.new("floor", me); s.collection.objects.link(fl); me.materials.append(floor)
    fl.data.uv_layers.new(name="UVMap")
    for loop in fl.data.loops: fl.data.uv_layers[0].data[loop.index].uv = (fl.data.vertices[loop.vertex_index].co.x / 1.9, fl.data.vertices[loop.vertex_index].co.y / 1.9)
    room.cycles(int(os.environ.get("SPP", 32)))
    w = bpy.data.worlds.new("w"); s.world = w; w.use_nodes = True; w.node_tree.nodes["Background"].inputs[0].default_value = (0.9, 0.93, 1.0, 1); w.node_tree.nodes["Background"].inputs[1].default_value = 0.7
    sun = bpy.data.lights.new("sun", "SUN"); sun.energy = 2.5; sun.angle = math.radians(3); so = bpy.data.objects.new("sun", sun); s.collection.objects.link(so); so.rotation_euler = (math.radians(40), math.radians(-20), math.radians(30))
    c = bpy.data.cameras.new("cam"); co = bpy.data.objects.new("cam", c); s.collection.objects.link(co); s.camera = co; c.sensor_fit = "VERTICAL"; c.angle = math.radians(58); c.clip_start = 0.02
    views = {
        "eye": ((0.0, 0.06, HIP + 0.70), 55),  # (where, how far down it looks)
        "side": ((0.9, 0.35, 0.55), None),
        "close": ((0.35, 0.45, 0.32), None),
        "shoe": ((0.30, 0.40, 0.42), None),
    }
    only = os.environ.get("VIEWS")
    if only: views = {k: v for k, v in views.items() if k in only.split(",")}
    for pname in sys.argv[2:] or ["stand", "step", "crouch"]:
        drop = -pose(arm, pname)
        for vname, (at, down) in views.items():
            at = Vector(at) + Vector((0, 0, -drop if vname == "eye" else 0))
            if down is None:
                to = Vector({"side": (0.05, 0.1, 0.25), "close": (0.05, 0.1, 0.06), "shoe": (0.09, 0.07, 0.05)}[vname])
                co.matrix_world = Matrix.Translation(at) @ (to - at).to_track_quat("-Z", "Y").to_matrix().to_4x4()
            else:
                co.matrix_world = Matrix.Translation(at) @ Euler((math.radians(90 - down), 0, 0)).to_matrix().to_4x4()
            s.render.resolution_x, s.render.resolution_y = (640, 800) if vname == "eye" else (800, 600)
            c.angle = math.radians(58 if vname == "eye" else 30 if vname == "shoe" else 50)
            s.render.filepath = f"{OUT}/feet_{pname}_{vname}.jpg"; s.render.image_settings.file_format = "JPEG"
            bpy.ops.render.render(write_still=True)


# ------------------------------------------------------------------- export
def occlusion(o):
    """How much light reaches each point, into its shade: the folds, the laces on the leather, the shoe under the hem."""
    me = o.data; flat = {MATS.index(x) for x in ("stitch", "dark", "thread", "seam")}
    p = np.array([v.co[:] for v in me.vertices]); polys = [q for q in me.polygons if q.material_index not in flat]
    nrm = np.zeros_like(p)
    for q in me.polygons:
        for i in q.vertices: nrm[i] += np.array(q.normal[:]) * q.area
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True) + 1e-12
    cloth = np.zeros(len(p), bool); cloth[[i for q in me.polygons if q.material_index == 0 for i in q.vertices]] = True
    light = np.empty(len(p)); faces = [tuple(q.vertices) for q in polys]
    # (inside a leg is as dark as it gets, so the cloth looks out from a little further off than the shoes do)
    light[cloth] = hollows(p[cloth], nrm[cloth], [], [(p, None, faces)], rays=48, reach=0.07); light[~cloth] = hollows(p[~cloth], nrm[~cloth], [], [(p, None, faces)], rays=56, reach=0.05)
    shade = np.empty(len(p) * 4, np.float32); me.color_attributes["shade"].data.foreach_get("color", shade); shade = shade.reshape(-1, 4)
    shade[:, :3] *= np.clip(0.12 + 0.88 * light ** 1.3, 0, 1)[:, None]
    me.color_attributes["shade"].data.foreach_set("color", shade.ravel())


def export():
    parts = build(); o, arm = parts["mesh"], parts["arm"]; ab = arm.data.bones
    names = [b.name for b in ab]; index = {n: i for i, n in enumerate(names)}
    bones = []
    for b in ab:
        local = (b.parent.matrix_local.inverted() @ b.matrix_local) if b.parent else b.matrix_local
        p, q, _ = local.decompose()
        bones.append(dict(name=b.name, parent=index[b.parent.name] if b.parent else -1, pos=[round(v, 6) for v in p], quat=[round(q.x, 6), round(q.y, 6), round(q.z, 6), round(q.w, 6)], length=round(b.length, 6)))
    for mo in list(o.modifiers): o.modifiers.remove(mo)
    me = o.data
    occlusion(o)
    me.calc_loop_triangles()
    tri = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get("vertices", tri); tri = tri.reshape(-1, 3)
    tmat = np.empty(len(me.loop_triangles), np.int32); me.loop_triangles.foreach_get("material_index", tmat)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    nr = np.array([v.normal[:] for v in me.vertices], np.float32)
    shade = np.empty(len(me.vertices) * 4, np.float32); me.color_attributes["shade"].data.foreach_get("color", shade); shade = shade.reshape(-1, 4)
    gi = {g.index: index[g.name] for g in o.vertex_groups}
    si = np.zeros((len(me.vertices), 4), np.uint8); sw = np.zeros((len(me.vertices), 4), np.float32)
    for v in me.vertices:
        ws = sorted(((g.weight, gi[g.group]) for g in v.groups if g.weight > 0.002), reverse=True)[:4]
        tot = sum(w for w, _ in ws) or 1
        for j, (w, b) in enumerate(ws): si[v.index, j] = b; sw[v.index, j] = w / tot
    qw = np.round(sw * 255).astype(np.int32); qw[:, 0] += 255 - qw.sum(1)
    data = bytearray(); meshes = []

    def add(a):
        while len(data) % 4: data.append(0)
        off = len(data); data.extend(np.ascontiguousarray(a).tobytes()); return [off, int(a.size)]

    total = 0
    for mi, nm in enumerate(MATS):
        t = tri[tmat == mi]
        if not len(t): continue
        used = np.unique(t); remap = np.full(len(co), -1, np.int32); remap[used] = np.arange(len(used))
        e = dict(name=nm, position=add(co[used]), normal=add(np.round(np.c_[nr[used], np.zeros(len(used))] * 127).astype(np.int8)),
                 skinIndex=add(si[used]), skinWeight=add(qw[used].astype(np.uint8)), index=add(remap[t].astype(np.uint16).ravel()))
        # its shade, at half strength so it can lighten too (the page doubles the colours)
        e["shade"] = add(np.repeat(np.round(np.clip(shade[used, 0] / 0.8 * 0.5, 0, 1) * 255).astype(np.uint8)[:, None], 3, 1))
        if nm == "jeans":
            p = co[used]
            # round each leg from its outside seam to the inside one (mirrored), and down it, for the weave
            lx = np.abs(p[:, 0]) - 0.09
            uv = np.c_[np.abs(np.arctan2(p[:, 1] + 0.01, lx)) / np.pi * 0.42, p[:, 2]].astype(np.float32)
            e["uv"] = add(uv)
        meshes.append(e); total += len(t)
    os.makedirs(WEB, exist_ok=True)
    pack.write(WEB + "/feet.bin", bytes(data))
    body = dict(hip=HIP, knee=KNEE, ankle=ANKLE, half=HALF, thigh=THIGH, shin=SHIN, ball=list(BALL), toe=TOE, heel=HEEL, tip=TIP)
    json.dump(dict(bones=bones, meshes=meshes, body=body), open(WEB + "/feet.json", "w"), separators=(",", ":"))
    print("feet", len(data) // 1024, "KB raw,", os.path.getsize(WEB + "/feet.bin") // 1024, "KB packed,", total, "triangles", [(mm["name"], mm["index"][1] // 3) for mm in meshes])


if __name__ == "__main__":
    preview() if len(sys.argv) > 1 and sys.argv[1] == "preview" else export()
