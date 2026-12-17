"""Pull the downtown buildings out of the City's model, in local metres."""
import glob, math, os, sys, pickle
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from gdb import Table

HERE = os.path.dirname(os.path.abspath(__file__)) + "/.."
ORIGIN = (-8837331.547554689, 5410299.271277285)  # CN Tower, Web Mercator
K = math.cos(math.radians(43.6426))
RADIUS = 3600

def triangulate(parts):
    """Multipatch parts to an (n, 3, 3) array of triangles."""
    out = []; rings = []
    def flush():
        if rings:
            out.append(poly(rings)); rings.clear()
    for kind, p in parts:
        if kind in (2, 4): flush(); rings.append(p)
        elif kind in (3, 5): rings.append(p)
        else:
            flush(); n = len(p)
            if kind == 6: out.append(p[: n // 3 * 3].reshape(-1, 3, 3))
            elif kind == 1 and n > 2: out.append(np.stack([np.repeat(p[:1], n - 2, 0), p[1:-1], p[2:]], 1))
            elif kind == 0 and n > 2:
                t = np.stack([p[:-2], p[1:-1], p[2:]], 1); t[1::2] = t[1::2][:, [1, 0, 2]]; out.append(t)
    flush()
    out = [o for o in out if len(o)]
    return np.concatenate(out) if out else np.zeros((0, 3, 3))

def poly(rings):
    rs = [r[:-1] if len(r) > 1 and abs(r[0] - r[-1]).max() < 1e-4 else r for r in rings]
    rs = [r for r in rs if len(r) > 2]
    if not rs: return np.zeros((0, 3, 3))
    flat = np.concatenate(rs)
    if len(flat) == 3: return flat.reshape(1, 3, 3)
    c = flat.mean(0); a = rs[0] - c; nx = np.roll(a, -1, 0)
    want = np.array([(a[:, 1] * nx[:, 2] - a[:, 2] * nx[:, 1]).sum(), (a[:, 2] * nx[:, 0] - a[:, 0] * nx[:, 2]).sum(), (a[:, 0] * nx[:, 1] - a[:, 1] * nx[:, 0]).sum()])
    def normals(t):
        u, v = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        return np.stack([u[:, 1] * v[:, 2] - u[:, 2] * v[:, 1], u[:, 2] * v[:, 0] - u[:, 0] * v[:, 2], u[:, 0] * v[:, 1] - u[:, 1] * v[:, 0]], 1)
    if len(flat) == 4 and len(rs) == 1:
        for q in ((0, 1, 2, 0, 2, 3), (1, 2, 3, 1, 3, 0)):
            t = flat[list(q)].reshape(2, 3, 3)
            if (normals(t) @ want > 0).all(): return t
    from mathutils import Vector
    from mathutils.geometry import tessellate_polygon
    idx = tessellate_polygon([[Vector(v - c) for v in r] for r in rs])
    if not len(idx): return np.zeros((0, 3, 3))
    t = flat[np.array(idx)]; flip = normals(t) @ want < 0
    t[flip] = t[flip][:, [0, 2, 1]]
    return t

def main():
    import bpy  # noqa: F401  (provides mathutils)
    d = glob.glob(HERE + "/downloads.nosync/massing/gdb/*.gdb")[0]
    out = []
    for r in list(Table(d + "/a00000001").rows()):
        b = f"{d}/a{r['_id']:08x}"
        if not r["Name"].startswith("Multipatch") or not os.path.exists(b + ".gdbtable"): continue
        t = Table(b); g = next(f[3] for f in t.fields if f[3]); x0, y0, x1, y1 = g["box"]; R = RADIUS / K
        if x1 < ORIGIN[0] - R or x0 > ORIGIN[0] + R or y1 < ORIGIN[1] - R or y0 > ORIGIN[1] + R: continue
        n = 0
        for row in t.rows():
            if not row["SHAPE"]: continue
            parts = t.multipatch(row["SHAPE"])
            if not parts or math.hypot(*(parts[0][1][0, :2] - ORIGIN)) * K > RADIUS + 200: continue
            tri = triangulate(parts)
            if not len(tri): continue
            tri[..., 0] = (tri[..., 0] - ORIGIN[0]) * K; tri[..., 1] = (tri[..., 1] - ORIGIN[1]) * K
            c = tri.reshape(-1, 3).mean(0)
            if math.hypot(c[0], c[1]) > RADIUS: continue
            out.append(dict(id=row["buildingid"], src=row["source"], h=row["bldheight"], tile=r["Name"], tri=tri.astype(np.float32))); n += 1
        print(r["Name"], n, flush=True)
    pickle.dump(out, open(HERE + "/downloads.nosync/buildings.pkl", "wb"))
    print(len(out), sum(len(b["tri"]) for b in out), "triangles")

if __name__ == "__main__": main()
