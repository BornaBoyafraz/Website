"""Turn the City's building models into light geometry for the web page.

Landmarks keep their real mesh. Everything else is rebuilt as stacked outlines
read from its roof heights, which keeps setbacks and footprints true.
"""
import ctypes, json, math, os, pickle, sys
import numpy as np
import bpy, bmesh  # noqa: F401
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

HERE = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/..")
DL = HERE + "/downloads.nosync"
C = ctypes.CDLL(DL + "/geo.dylib")
fp = np.ctypeslib.ndpointer(np.float32, flags="C"); bp = np.ctypeslib.ndpointer(np.uint8, flags="C"); ip = np.ctypeslib.ndpointer(np.int32, flags="C")
C.raster.argtypes = [fp, ctypes.c_int, fp, ctypes.c_int, ctypes.c_int] + [ctypes.c_float] * 3
C.clean.argtypes = [bp] + [ctypes.c_int] * 3
C.trace.argtypes = [bp, ctypes.c_int, ctypes.c_int, ip, ctypes.c_int, ip, ctypes.c_int]; C.trace.restype = ctypes.c_int
C.sky.argtypes = [fp, ctypes.c_int, ctypes.c_int, ctypes.c_float, ctypes.c_int, fp, ctypes.c_int, bp, ctypes.c_int, ctypes.c_float]

LANDMARKS = {2612}
GRID = math.radians(16.6)  # downtown streets run this far north of east


def raster(tri, x0, y0, w, h, res):
    H = np.full((h, w), -1e3, np.float32)
    C.raster(np.ascontiguousarray(tri, np.float32).reshape(-1), len(tri), H, w, h, x0, y0, res)
    return H


def outlines(mask):
    h, w = mask.shape; cap = int(mask.sum() * 4 + 64); pts = np.empty(cap * 2, np.int32); ln = np.empty(4096, np.int32)
    n = C.trace(np.ascontiguousarray(mask, np.uint8), w, h, pts, cap, ln, 4096)
    out = []; a = 0
    for i in range(max(n, 0)): out.append(pts[2 * a:2 * (a + ln[i])].reshape(-1, 2).astype(np.float64)); a += ln[i]
    return out


def simplify(p, tol):
    """Douglas-Peucker on a closed ring."""
    n = len(p)
    if n < 5: return p
    i = int(np.argmax(((p - p.mean(0)) ** 2).sum(1))); p = np.roll(p, -i, 0); j = int(np.argmax(((p - p[0]) ** 2).sum(1)))
    q = np.concatenate([p, p[:1]]); keep = np.zeros(n + 1, bool); keep[[0, j, n]] = True; st = [(0, j), (j, n)]
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        d = q[b] - q[a]; L = math.hypot(*d); v = q[a + 1:b] - q[a]
        e = np.abs(v[:, 0] * d[1] - v[:, 1] * d[0]) / L if L > 1e-9 else np.hypot(v[:, 0], v[:, 1])
        k = int(np.argmax(e))
        if e[k] > tol: k += a + 1; keep[k] = True; st += [(a, k), (k, b)]
    return q[:-1][keep[:-1]]


def square(p, ang, limit=math.radians(9)):
    """Pull walls that nearly follow the building's own axis onto it."""
    for _ in range(2):
        n = len(p)
        if n < 4: return p
        nx = np.roll(p, -1, 0); d = nx - p; L = np.hypot(d[:, 0], d[:, 1]); a = np.arctan2(d[:, 1], d[:, 0])
        r = (a - ang + math.pi / 4) % (math.pi / 2) - math.pi / 4
        t = np.where((np.abs(r) < limit) & (L > 1.5), a - r, a); mid = (p + nx) / 2
        # each corner is where its two walls now meet
        out = []
        for i in range(n):
            k = i - 1; u = np.array([math.cos(t[k]), math.sin(t[k])]); v = np.array([math.cos(t[i]), math.sin(t[i])]); c = u[0] * v[1] - u[1] * v[0]
            if abs(c) < 0.2: out.append(p[i]); continue
            w = mid[i] - mid[k]; s = (w[0] * v[1] - w[1] * v[0]) / c; q = mid[k] + u * s
            out.append(q if np.hypot(*(q - p[i])) < 3 else p[i])
        p = simplify(np.array(out), 0.25)
    return p


def axis(tri):
    """Main wall direction of a building, from its wall lengths."""
    e = np.concatenate([tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 1], tri[:, 0] - tri[:, 2]])[:, :2]
    L = np.hypot(e[:, 0], e[:, 1]); m = L > 4
    if not m.any(): return GRID
    a = np.arctan2(e[m, 1], e[m, 0]) % (math.pi / 2); h, _ = np.histogram(a, 180, (0, math.pi / 2), weights=L[m]); h = h + np.roll(h, 1) + np.roll(h, -1)
    return (int(np.argmax(h)) + 0.5) * math.pi / 360


def levels(H, res):
    """Cluster roof heights into a few flat levels."""
    z = H[H > 2.2]
    if z.size * res * res < 18: return []
    hist, _ = np.histogram(z, np.arange(0, 600, 0.5)); out = []
    need = max(18, 0.006 * z.size * res * res) / res / res
    h3 = np.convolve(hist, [1, 1, 1], "same").astype(float)
    while len(out) < 14:
        k = int(np.argmax(h3))
        if h3[k] < need: break
        out.append((k + 0.5) * 0.5); h3[max(0, k - 5):k + 6] = 0
    return sorted(out) or [float(np.median(z))]


def prisms(tri, near):
    """Rings per level: list of (z0, z1, [rings])."""
    lo = tri.reshape(-1, 3).min(0); hi = tri.reshape(-1, 3).max(0); size = max(hi[0] - lo[0], hi[1] - lo[1]); res = 0.5 if size < 420 else 0.8
    x0, y0 = lo[0] - 2, lo[1] - 2; w, h = int((hi[0] - lo[0] + 4) / res) + 1, int((hi[1] - lo[1] + 4) / res) + 1
    H = raster(tri, x0, y0, w, h, res); Z = levels(H, res)
    if not Z: return [], None
    mids = [(a + b) / 2 for a, b in zip(Z, Z[1:])]; lab = np.where(H > 2.2, 1 + np.searchsorted(mids, H), 0)
    ang = axis(tri); out = []; below = 0.0; cell = res * res
    for k, z in enumerate(Z, 1):
        m = (lab >= k).astype(np.uint8); m = np.ascontiguousarray(m); C.clean(m, w, h, int((16 if near else 40) / cell))
        rings = []
        for r in outlines(m):
            r = simplify(r * res, 0.75 if near else 1.5); r = square(r, ang)
            if len(r) < 3: continue
            area = 0.5 * float(np.sum(r[:, 0] * np.roll(r[:, 1], -1) - np.roll(r[:, 0], -1) * r[:, 1]))
            if abs(area) > 12: rings.append((area, r + [x0, y0]))
        if rings: out.append((below, z, rings)); below = z
    return out, H


def cap(rings):
    """Triangulate outer rings with their holes."""
    outer = [r for a, r in rings if a > 0]; holes = [r for a, r in rings if a < 0]; tris = []
    for o in outer:
        c = o.mean(0); poly = [[Vector((*(v - c), 0)) for v in o]]; flat = [o]
        lo, hi = o.min(0), o.max(0)
        for q in holes:
            m = q.mean(0)
            if (m > lo).all() and (m < hi).all(): poly.append([Vector((*(v - c), 0)) for v in q]); flat.append(q)
        f = np.concatenate(flat)
        for t in tessellate_polygon(poly):
            p = f[list(t)]; s = (p[1, 0] - p[0, 0]) * (p[2, 1] - p[0, 1]) - (p[1, 1] - p[0, 1]) * (p[2, 0] - p[0, 0])
            tris.append(p if s > 0 else p[[0, 2, 1]])
    return tris


def mesh(stack):
    """(positions, normals) as flat quads and caps."""
    P, N = [], []
    for z0, z1, rings in stack:
        for area, r in rings:
            nx = np.roll(r, -1, 0)
            for a, b in zip(r, nx):
                d = b - a; L = math.hypot(*d)
                if L < 0.05: continue
                n = (d[1] / L, -d[0] / L, 0)
                P += [(a[0], a[1], z0), (b[0], b[1], z0), (b[0], b[1], z1), (a[0], a[1], z1)]; N += [n] * 4
        for t in cap(rings):
            P += [(*t[0], z1), (*t[1], z1), (*t[2], z1), (*t[2], z1)]; N += [(0, 0, 1)] * 4
    return np.array(P, np.float32).reshape(-1, 3), np.array(N, np.float32).reshape(-1, 3)


if __name__ == "__main__":
    B = pickle.load(open(DL + "/buildings.pkl", "rb")); seen = set(); out = []
    cen = np.array([0.0, 450.0])
    for i, b in enumerate(B):
        tri = b["tri"]; v = tri.reshape(-1, 3); lo, hi = v.min(0), v.max(0); key = (b["id"], len(tri))
        if key in seen: continue
        seen.add(key)
        c = (lo + hi) / 2; d = float(np.hypot(*(c[:2] - cen)))
        if d > 3000: continue
        base = float(np.percentile(v[:, 2], 1)) if b["src"] == "City Planning" else float(lo[2])
        tri = tri - np.array([0, 0, base], np.float32)
        if b["id"] in LANDMARKS: out.append(dict(id=b["id"], landmark=tri, base=base, c=c)); continue
        st, _ = prisms(tri, d < 2000)
        if not st: continue
        P, N = mesh(st)
        out.append(dict(id=b["id"], P=P, N=N, stack=st, base=base, c=c, h=st[-1][1], src=b["src"]))
    pickle.dump(out, open(DL + "/city.pkl", "wb"))
    q = sum(len(o["P"]) // 4 for o in out if "P" in o); print(len(out), "buildings", q, "quads")
