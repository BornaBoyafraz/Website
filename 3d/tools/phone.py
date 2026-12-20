"""Make the files for phones: public/scene/s/, and the list of them, components/scene/lighter.ts.

    blender.nosync/bin/python tools/phone.py            (a minute or two)

Run it last, whenever anything in public/scene has changed. It does three things:

1. Packs the models tighter, for everybody (pack.py; layout.py says what is in them). A file that is packed already is left alone.
2. Writes a smaller version of whatever costs a phone too much. The page asks for /scene/s/<path> instead of /scene/<path>
   wherever lighter.ts has that path. How small is worked out from how much of it can be seen: a phone's picture is taken to be
   780 by 1688 points, two for each of the page's, and the eye goes where ROOM and the lists after it say (from tour.ts and flight.ts).
     - Pictures: each has its size in PICTURES, chosen by how many of its points land on one of the screen's where the eye comes
       nearest, and by what is lost without them. Colours are shrunk as light, not as numbers; directions are made whole again.
       How rough a thing is is kept as a single number where the picture of it hardly varies.
     - The light that was traced (light-*.webp) lay on pictures that were mostly empty. Every piece of it is cut out, shrunk as far
       as nobody would see (LIGHT_OFF), and all are packed together again; the models' places on them are changed to match.
     - Models: corners that make less than PIXELS points of difference are folded away (phone.c), and parts of the same material that
       are never told apart become one, so there is less to draw. Each comes with a JSON of its own, of the same shape.
3. Writes lighter.ts.

The same input gives the same files, to the byte.
"""
import ctypes, json, math, os, subprocess, sys, tempfile
import numpy as np
from PIL import Image, ImageDraw
import layout, pack

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.normpath(HERE + "/../.."); WEB = ROOT + "/public/scene"; OUT = WEB + "/s"
STATES = ("sky", "sun", "lamp", "screen")
written = {}

# ------------------------------------------------------------- where the eye goes
W, H = 780, 1688
ROOM = [  # in the room: x, y, z, turn, tilt, lens. The desk first
    (-.062, 1.199, .279, 0, -12, 62), (.03, 1.19, .33, .7, -8, 62), (.3, 1.13, .08, 1, -19, 58),
    (.66, 1.66, -.36, -7, -18, 62), (.68, 1.66, -.39, -7, -17, 62), (.72, 1.65, -.45, -4, -14, 62), (.81, 1.64, -.55, -1, -9, 62), (.9, 1.65, -.78, 0, -6, 62),
    # coming home
    (.91, 1.9, -1.15, 180, -9, 58), (1.06, 1.86, -.42, 181, -24, 58), (1.36, 1.6, .24, 185, -50, 58), (1.4, 1.39, .3, 187, -57, 58), (1.4, 1.62, .31, 192, -56, 58), (1.14, 1.61, .62, 238, -24, 58), (.6, 1.61, 1, 296, -22, 58),
    (.05, 1.62, 1.18, 358, -38, 58), (.07, 1.62, 1.46, 362, -33, 58), (.56, 1.62, 1.24, 350, -25, 58), (.64, 1.61, .62, 344, -24, 58), (.17, 1.6, .36, 357, -28, 58), (.07, 1.36, .5, 359, -22, 58), (.05, 1.14, .585, 0, -13, 58),
    # for coffee, and back
    (.2, 1.62, .5, 30, -18, 58), (.45, 1.62, .75, 85, -15, 58), (.66, 1.62, 1, 140, -12, 58), (1.12, 1.62, 1.8, 168, -8, 58), (1.5, 1.62, 2.5, 174, -10, 58), (1.62, 1.6, 2.86, 180, -26, 58), (1.6, 1.62, 3.06, 180, -12, 58), (1.53, 1.62, 3.6, 181, -7, 58),
    (1.55, 1.62, 4.6, 183, -8, 58), (1.62, 1.62, 5.5, 184, -14, 58), (1.66, 1.62, 6.2, 182, -30, 58), (1.62, 1.6, 6.28, 186, -36, 58), (1.62, 1.62, 5.95, 235, -16, 58), (1.6, 1.62, 5.8, 280, -14, 58), (1.58, 1.62, 5.4, 315, -11, 58), (1.56, 1.62, 5, 350, -8, 58),
    (1.5, 1.62, 3.7, 358, -6, 58), (1.3, 1.62, 2.4, 345, -6, 58), (.82, 1.62, 1.25, 338, -14, 58),
]
AT_DESK = [((-.062, 1.199, .279, 0, -12, 62),), ((.3, 1.13, .08, 1, -19, 58),), ((.03, 1.19, .33, .7, -8, 54), 2360, 1640)]  # (where the picture stays longest: what is out of it there should cost nothing)
GALLERY = [(0, 1.62, 1.2, 0, 0, 58), (0, 1.62, -1, 0, 0, 58), (.2, 1.62, -3, 0, 0, 58), (.4, 1.62, -5.4, 0, 0, 58), (3.4, 1.62, -6.3, 0, 2, 62), (2, 1.62, -6.3, 0, 2, 62), (-2, 1.8, -8, 0, 0, 50), (0, 1.8, -5, 0, 0, 50), (3.4, 1.8, -3.5, 0, 0, 50), (.3, 1.62, -4, 180, 0, 58)]
# things that come nearer than where they stand: the mug to your lips, what a hand takes hold of
HELD = {"mug": .17, "handle": .17, "coffee": .17, "lever": .35, "carafe": .4, "chairplastic": .5, "chairfabric": .5}


class Eye:
    def __init__(self, pose, w=W, h=H):
        x, y, z, turn, tilt, fov = pose; t, i = math.radians(turn), math.radians(tilt); ahead = np.array([math.sin(t) * math.cos(i), math.sin(i), -math.cos(t) * math.cos(i)]); right = np.array([math.cos(t), 0, math.sin(t)])
        self.at, self.turn, self.lens, self.w, self.h = np.array([x, y, z]), np.stack([right, np.cross(right, ahead), ahead]), h / 2 / math.tan(math.radians(fov) / 2), w, h

    def depth(self, p, wide=1.25):
        """How far ahead each point is, and whether it is in the picture (or just outside: the eye moves)"""
        q = (p - self.at) @ self.turn.T; z = q[:, 2]; m = np.maximum(z, .15)
        return z, (z > .03) & (np.abs(q[:, 0]) * self.lens < wide * self.w / 2 * m) & (np.abs(q[:, 1]) * self.lens < wide * self.h / 2 * m)

    def misses(self, c, r):
        """Whether a ball is wholly outside the picture"""
        x, y, z = self.turn @ (c - self.at); a, b = self.w / 2 / self.lens, self.h / 2 / self.lens
        return z < -r or any((z * k - s * v) / math.hypot(1, k) < -r for v, k in ((x, a), (y, b)) for s in (1, -1))


def both_ways(poses):
    """The same places as a phone sees them held upright, and as a tablet does held wide (it counts as a phone here, and has as many points to a degree)"""
    return [Eye(p) for p in poses] + [Eye(p, 2360, 1640) for p in poses]


LENS = H / 2 / math.tan(math.radians(62) / 2)


def covering(e, gap=.12):
    """Points all over some triangles (n, 3 corners, x y z), no further apart than that"""
    long = np.linalg.norm(e - np.roll(e, 1, 1), axis=2).max(1); out = [e.reshape(-1, 3)]
    for n in range(2, 33):
        mine = e[(np.ceil(long / gap).clip(1, 32) == n)]
        if len(mine): k = np.array([(i, j, n - i - j) for i in range(n + 1) for j in range(n + 1 - i)]) / n; out.append(np.einsum("ki,nix->nkx", k, mine).reshape(-1, 3))
    return np.concatenate(out)


def nearest(p, eyes, floor=.15):
    best = 1e9
    for e in eyes:
        z, seen = e.depth(p)
        if seen.any(): best = min(best, float(z[seen].min()))
    return max(best, floor)


# ------------------------------------------------------------------ C
def tools():
    d = tempfile.mkdtemp(); subprocess.run(["cc", "-O3", "-shared", "-o", d + "/phone.dylib", HERE + "/phone.c", "-lm"], check=True); c = ctypes.CDLL(d + "/phone.dylib")
    D, F, I = (np.ctypeslib.ndpointer(t, flags="C") for t in (np.float64, np.float32, np.int32)); i, f = ctypes.c_int, ctypes.c_double
    c.simplify.argtypes = [i, i, D, I, i, F, I, i, I, f, i, f, f, f]; c.fill.argtypes = [i, i, i, F, F]; return c


# ----------------------------------------------------------- simpler models
PIXELS = 1.0  # how far off an edge may come to lie, in points of the screen


def spread(pos, uv, tri):
    """How much of a picture a metre of this takes up"""
    e, q = pos[tri], uv[tri]; a, b, c, d = e[:, 1] - e[:, 0], e[:, 2] - e[:, 0], q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]
    return math.sqrt(max(float(np.abs(c[:, 0] * d[:, 1] - c[:, 1] * d[:, 0]).sum()), 1e-12) / max(float(np.linalg.norm(np.cross(a, b), axis=1).sum()), 1e-12))


def simpler(pos, normal, tri, near, uvs=(), lights=(), shifts=(), kind=None, weld=5e-5, pixels=None):
    """Fewer triangles where nobody can tell. uvs: (places in a picture, how much of a slip counts as one point of the screen); lights: 0..255;
    shifts: in metres. Gives the triangles that stay; the corners are the old ones."""
    tol = (pixels or PIXELS) * near / LENS; key, pid = np.unique(np.round(pos / weld).astype(np.int64), axis=0, return_inverse=True); pid = pid.ravel().astype(np.int32); place = np.zeros((len(key), 3)); place[pid] = pos
    at = [normal / .25] + [u / (spread(pos, u, tri) * tol * slip) for u, slip in uvs] + [l / 14 for l in lights] + [s / tol for s in shifts]
    at = np.ascontiguousarray(np.concatenate(at, 1).astype(np.float32)); t = np.ascontiguousarray(tri.astype(np.int32)).copy(); k = np.zeros(len(pos), np.int32) if kind is None else np.ascontiguousarray(kind.astype(np.int32))
    n = C.simplify(len(pos), len(key), np.ascontiguousarray(place / tol), pid, at.shape[1], at, k, len(t), t, 1.0, 0, 2.0, 1.0, 36 / (pixels or PIXELS) ** 2)
    return t[:n].astype(np.int64)


class Bin:
    """Arrays one after another, as the page finds them"""
    def __init__(self): self.b = bytearray()
    def add(self, a):
        self.b += b"\0" * (-len(self.b) % 4); o = len(self.b); self.b += np.ascontiguousarray(a).tobytes(); return [o, int(np.size(a))]


def seen_only(tri):
    """The corners that are used, and the triangles by their new numbers"""
    used, t = np.unique(tri, return_inverse=True); return used, t.reshape(-1, 3)


# --------------------------------------------------------------- the desk, the room, the kitchen
def same(name):
    """Which parts are told apart: what moves, what the pointer can pick (desk.ts, stage.ts). The rest is only there to be seen."""
    if name in ("laptop", "lid"): return "laptop"
    if name in ("sash", "lever", "chairmetal", "chairplastic", "chairfabric", "coffee", "mug", "handle", "doorleaf", "carafe", "keys", "display", "dial", "lamp", "coaster"): return name
    return "frame" if name.startswith(("frame", "mullion")) else ""


def ball(p): lo, hi = p.min(0), p.max(0); c = (lo + hi) / 2; return c, float(np.linalg.norm(p - c, axis=1).max())


def together(parts, desk_eyes):
    """Parts of one material become one, as long as what is out of the picture at the desk stays out of it (what is wholly outside is not drawn)"""
    groups = {}
    for p in parts: groups.setdefault((p["file"], p["material"], p["atlas"], same(p["object"])), []).append(p)
    out = []

    def join(g):
        if len(g) == 1: return [g]
        shown = lambda ps: any(not e.misses(*ball(np.concatenate([q["pos"] for q in ps]))) for e in desk_eyes)
        alone = [shown([p]) for p in g]; a, b = [p for p, s in zip(g, alone) if s], [p for p, s in zip(g, alone) if not s]
        if a and b: return join(a) + join(b)
        if a or not shown(b): return [g]
        # (too far apart to be one: two halves)
        mid = np.array([ball(p["pos"])[0] for p in b]); k = int(np.argmax(np.ptp(mid, axis=0))); order = np.argsort(mid[:, k], kind="stable"); h = len(b) // 2
        return join([b[i] for i in sorted(order[:h])]) + join([b[i] for i in sorted(order[h:])])
    for g in groups.values(): out += join(g)
    return out


def desk():
    info = json.load(open(WEB + "/desk/desk.json")); eyes = both_ways(ROOM); raw = {f: pack.read(f"{WEB}/desk/{f}.bin") for f in ("desk", "room", "house")}; parts = []
    materials = {k: dict(v) for k, v in info["materials"].items()}; scales = settle(materials)
    for m in info["meshes"]:
        f = m.get("file") or "desk"; g = lambda k, t, n: np.frombuffer(raw[f], t, m[k][1], m[k][0]).reshape(-1, n)
        p = dict(file=f, object=m["object"], material=m["material"], atlas=m["atlas"], pos=g("position", np.float32, 3).astype(np.float64), normal=g("normal", np.int8, 4), uv=g("uv", np.float32, 2).astype(np.float64) * scales.get(m["material"], 1), tri=g("index", np.uint32 if m["wide"] else np.uint16, 3).astype(np.int64))
        if m.get("uv1"): p["uv1"] = g("uv1", np.uint16, 2)
        if m.get("light_sky"): p["light"] = [g("light_" + s, np.uint8, 4) for s in STATES]
        d = materials[m["material"]]; p["pale"] = .9 if d.get("map") else max(.06, min(1, 1.6 * float(np.dot(d["color"], (.2, .7, .1)))))
        near = HELD.get(p["object"]) or nearest(covering(p["pos"][p["tri"]]), eyes); p["near"] = near; before = len(p["tri"])
        uvs = [(p["uv"], 2)] if layout.pictured(info, m) else []
        if "uv1" in p: uvs.append((p["uv1"] / 65535.0, 4))
        if p["object"] not in ("coffee", "display", "dial"): p["tri"] = simpler(p["pos"], p["normal"][:, :3] / 127.0, p["tri"], near, uvs, [l[:, :3].mean(1, keepdims=True) for l in p.get("light", [])[:3]])
        used, p["tri"] = seen_only(p["tri"]); p["before"] = before
        for k in ("pos", "normal", "uv", "uv1"):
            if k in p: p[k] = p[k][used]
        if "light" in p: p["light"] = [l[used] for l in p["light"]]
        parts.append(p)
    for p in [p for p in parts if p["object"] == "doorleaf" and p["atlas"]]: parts += two_sided(p, info["light"])
    # the traced light, on pictures without the empty parts
    light = dict(info["light"])
    for name in ("shell", "things", "room", "house"): light.update(relight(name, [p for p in parts if p["atlas"] == name], info["light"], eyes))
    meshes, bins = [], {f: Bin() for f in raw}; groups = together(parts, [Eye(*e) for e in AT_DESK])
    for g in groups:
        n = np.cumsum([0] + [len(p["pos"]) for p in g]); cat = lambda k: np.concatenate([p[k] for p in g]); b = bins[g[0]["file"]]; tri = np.concatenate([p["tri"] + o for p, o in zip(g, n)]); wide_ = int(n[-1]) > 65535
        uv = cat("uv") if layout.pictured(dict(materials=materials), g[0]) else np.zeros((n[-1], 2))
        m = dict(object=g[0]["object"], material=g[0]["material"], atlas=g[0]["atlas"], position=b.add(cat("pos").astype(np.float32)), normal=b.add(cat("normal")), uv=b.add(uv.astype(np.float32)))
        if g[0]["file"] != "desk": m["file"] = g[0]["file"]
        if "uv1" in g[0]: m["uv1"] = b.add(cat("uv1"))
        if "light" in g[0]:
            for k, s in enumerate(STATES): m["light_" + s] = b.add(np.concatenate([p["light"][k] for p in g]))
        m["index"] = b.add(tri.astype(np.uint32 if wide_ else np.uint16)); m["wide"] = wide_; m["_near"] = min(p["near"] for p in g); meshes.append(m)
    small = {**info, "light": light, "materials": materials, "meshes": meshes}; step = lambda m: min(1e-4, max(1e-5, 2.0 ** math.floor(math.log2(.12 * m["_near"] / LENS / 1e-5)) * 1e-5))
    coarse = lambda m: 0 if m["material"] == "linen" else 3  # (in threes each colour is off by its own: nobody sees it under a picture, but the bare curtain was striped green and purple)
    for f in raw:
        ms = [m for m in meshes if (m.get("file") or "desk") == f]; parts_ = layout.desk(small, f, step=step, uv=lambda m: 2.0 ** -14, light=coarse)
        n = write_bin(f"desk/{f}.bin", bins[f].b, parts_); old = [p for p in parts if p["file"] == f]
        print(f"desk/{f}.bin: {sum(p['before'] for p in old)} triangles to {sum(len(p['tri']) for p in old)}, {len(old)} parts to {len(ms)}, {n // 1024} KB")
    for m in meshes: del m["_near"]
    write_json("desk/desk.json", small)


def two_sided(p, peak):
    """The door hangs between a dim room and a bright kitchen. The steps its light is kept in are as coarse as the kitchen is bright, so
    the side towards the room was all blocks: that side goes with the room's light instead. Changes p to what is left, gives the rest."""
    pic = np.asarray(Image.open(f"{WEB}/desk/light-house-sky.webp").convert("L")); n = len(pic); which = pieces(p["uv1"], p["tri"]); uv = p["uv1"] / 65535 * n; dim = np.zeros(len(p["tri"]), bool)
    for k in range(int(which.max()) + 1):
        at = covering(np.concatenate([uv[p["tri"][which == k]], np.zeros((int((which == k).sum()), 3, 1))], 2), 4)[:, :2].astype(int).clip(0, n - 1); dim[which == k] = np.median(pic[n - 1 - at[:, 1], at[:, 0]]) < .12 * 255
    if not dim.any() or dim.all(): return []
    out = []
    for mine in (dim, ~dim): used, t = seen_only(p["tri"][mine]); out.append({**p, "tri": t, **{k: p[k][used] for k in ("pos", "normal", "uv", "uv1")}})
    p.update(out[1]); out[0].update(atlas="room", before=0); out[0]["from"] = "house"; return out[:1]


def settle(materials):
    """The same picture at several sizes is several pictures to the graphics card. So all who share one share its size too (the first one's),
    and their places in it are stretched instead: by how much, for each material. And what hardly varies becomes a number."""
    # (the chair's mesh comes first: its holes are drawn by its own scale, see desk.ts)
    first, stretch = {materials["charcoal"]["map"]: materials["charcoal"]["scale"]}, {}
    for k, d in materials.items():
        # how rough: a picture only where it can be seen to vary
        if d.get("arm") and k not in ROUGH:
            a = np.asarray(Image.open(f"{WEB}/desk/{d['arm']}").convert("RGB")).astype(float) / 255; d["rough"] = round(float(a[..., 1].mean() / (1 - .35 * d.get("coat", 0))), 4); d["metal"] = 0; del d["arm"]
        if k in SMOOTH: d.pop("normal", None)
        if d.get("map") and d.get("scale"):
            s = first.setdefault(d["map"], d["scale"]); stretch[k] = d["scale"] / s; d["scale"] = s
    return stretch


# ---------------------------------------------------------- the traced light
OVER = 10.0, 10.0  # how many times white is as good as any brighter, by day and at night (with half as much the wall round a bedside lamp lost its glow)
LIGHT_OFF = 7.0  # how far off it may come to be at its worst (the 99th of 100 points), in steps of the 255 a screen has
GRID = 4         # it is packed on a grid of this many points
SIZES = (1, .75, .5, .375, .25, .1875, .125)


def half(n0, c0, s, n1):
    """Each of n1 new points as the average of the old ones it covers: from c0 on, 1/s of them each"""
    e = c0 + np.arange(n1 + 1) / s; j = np.arange(n0); lo = np.maximum(e[:-1, None], np.where(j == 0, -1e9, j)[None]); hi = np.minimum(e[1:, None], np.where(j == n0 - 1, 1e9, j + 1)[None])
    return (np.maximum(0, hi - lo) * s).astype(np.float32)


def back(n0, c0, s, n1):
    """The old points again, from the new ones, as the graphics card reads them"""
    m = np.zeros((n0, n1), np.float32); x = (np.arange(n0) + .5 - c0) * s - .5; i = np.floor(x).astype(int); k = np.arange(n0); np.add.at(m, (k, i.clip(0, n1 - 1)), 1 - (x - i)); np.add.at(m, (k, (i + 1).clip(0, n1 - 1)), x - i); return m


def both(my, mx, a):
    h, w, n = a.shape; b = (my @ a.reshape(h, -1)).reshape(len(my), w, n); return np.ascontiguousarray((mx @ b.transpose(1, 0, 2).reshape(w, -1)).reshape(len(mx), len(my), n).transpose(1, 0, 2))


def pieces(uv, tri):
    """The pieces a mesh lies in on its picture: for each triangle, which"""
    _, w = np.unique(uv, axis=0, return_inverse=True); w = w.ravel(); up = list(range(int(w.max()) + 1))

    def root(x):
        while up[x] != x: up[x] = up[up[x]]; x = up[x]
        return x
    t = w[tri].tolist()
    for a, b, c in t: ra = root(a); up[root(b)] = ra; up[root(c)] = ra
    return np.unique([root(a) for a, _, _ in t], return_inverse=True)[1].ravel()


def relight(name, parts, peak, eyes, folder="desk", states=STATES, day=(6, 1.8, 0, .1), night=(.12, 0, 1.25, .9), quality=92):
    """Pack one of the traced light's pictures again, without its empty parts, every piece as small as it can be. Changes the parts' uv1."""
    size = 0; n = len(states) * 3; sheets = {}
    for source in sorted({name} | {p.get("from", name) for p in parts}):
        pics = [(np.asarray(Image.open(f"{WEB}/{light_file(folder, source, s)}").convert("RGB")).astype(np.float32) / 255) ** 2.2 * (peak[f"{source}-{s}" if source else s] / peak[f"{name}-{s}" if name else s]) for s in states]; size = pics[0].shape[0]; sheets[source] = np.concatenate(pics, 2)
    all_ = sheets[name]; weigh = [np.concatenate([np.full(3, w * peak[f"{name}-{s}" if name else s]) for w, s in zip(v, states)]) for v in (day, night)]
    # as a screen would show it, by day and at night, a white thing in the brighter light being half white (and a dark thing that much darker: pale)
    sums = [sum(all_[..., k * 3:k * 3 + 3] * v[k * 3] for k in range(len(states))) for v in weigh]; most = [float(np.percentile(s[s.max(2) > 1e-3], 75)) if (s.max(2) > 1e-3).any() else 1 for s in sums]; del sums

    def shown(a, pale): return np.concatenate([np.clip(sum(a[..., k * 3:k * 3 + 3] * v[k * 3] for k in range(len(states))) / m * .5 * pale, 0, 1.5) ** (1 / 2.2) * 255 for v, m in zip(weigh, most)], 2)
    found = []
    for i, p in enumerate(parts):
        uv = p["uv1"].astype(np.float64) / 65535 * size; t = p["tri"]; which = pieces(p["uv1"], t); e = p["pos"][t]; nrm = np.cross(e[:, 1] - e[:, 0], e[:, 2] - e[:, 0]); area = np.linalg.norm(nrm, axis=1)
        for k in range(int(which.max()) + 1):
            mine = t[which == k]; q = uv[mine]; pts = covering(p["pos"][mine]); near = 1e9; mid = e[which == k].mean(1); nn = nrm[which == k]
            for eye in eyes:
                z, on = eye.depth(pts)
                if on.any() and (np.einsum("ij,ij->i", nn, eye.at - mid) > 0).any(): near = min(near, max(float(z[on].min()), .15))
            if p.get("object") in HELD: near = min(near, HELD[p["object"]])
            c, d = q[:, 1] - q[:, 0], q[:, 2] - q[:, 0]; dens = math.sqrt(max(float(np.abs(c[:, 0] * d[:, 1] - c[:, 1] * d[:, 0]).sum()), 1e-9) / max(float(area[which == k].sum()), 1e-12))
            found.append(dict(part=i, pale=p.get("pale", 1), rim=6 if p.get("material") == "doorpaint" else 1, corners=np.unique(mine), uv=q, lo=q.min((0, 1)), hi=q.max((0, 1)), near=near, points=dens * min(near, 99) / LENS))
    for f in found:
        lo = np.floor(f["lo"] - 3).astype(int).clip(0); hi = np.ceil(f["hi"] + 3).astype(int).clip(max=size); w, h = (int(v) for v in hi - lo)
        mask = Image.new("L", (w, h)); d = ImageDraw.Draw(mask)
        for t in f["uv"]: d.polygon([tuple(v) for v in (t - lo - .5)], fill=1, outline=1)
        on = np.asarray(mask) > 0; a = np.ascontiguousarray(sheets[parts[f["part"]].get("from", name)][size - hi[1]:size - lo[1], lo[0]:hi[0]][::-1]).copy()  # (pictures are the other way up)
        full = on.astype(np.float32); C.fill(w, h, n, a, full); want = shown(a, f["pale"])[on]; dl, dh = f["lo"] - lo, f["hi"] - lo; rim = f["rim"]  # (the door's light is read over five points round about, see desk.ts: none of them may be another's)

        def cut(sx, sy):
            nx, ny = (int(math.ceil((dh[k] - dl[k]) * s - 1e-6)) + 2 * rim for k, s in enumerate((sx, sy))); x0, y0 = dl[0] - rim / sx, dl[1] - rim / sy; return both(half(h, y0, sy, ny), half(w, x0, sx, nx), a), (back(h, y0, sy, ny), back(w, x0, sx, nx))

        def off(sx, sy): c, b = cut(sx, sy); return float(np.percentile(np.abs(shown(both(*b, c), f["pale"])[on] - want), 99)) if on.any() else 0
        if f["near"] > 1e8: s = (.125, .125)
        else:
            sx = min([s for s in SIZES if s * f["points"] >= .7 or off(s, 1) < LIGHT_OFF * .8] or [1]); s = (sx, min([s for s in SIZES if s * f["points"] >= .7 or off(sx, s) < LIGHT_OFF] or [1]))
        f["s"] = s; f["new"] = cut(*s)[0]; q = (f["uv"] - f["lo"]) * s + rim; hh, ww = f["new"].shape[:2]
        mask = Image.new("L", (ww + 2, hh + 2)); d = ImageDraw.Draw(mask)
        for t in q: d.polygon([tuple(v) for v in (t + .5)], fill=1, outline=1)
        m = np.asarray(mask) > 0; m = sum(np.roll(m, (dy, dx), (0, 1)) for dy in range(-rim, rim + 1) for dx in range(-rim, rim + 1)) > 0; f["mask"] = m[1:-1, 1:-1]
        # The colour of light changes slowly; where it seems not to, that is the noise and the blocks of the picture it was kept in.
        # So how bright it is stays as it is, and what colour is taken from a few points round about (of the same piece).
        for k in range(len(states)): f["new"][..., k * 3:k * 3 + 3] = calm(f["new"][..., k * 3:k * 3 + 3], f["mask"])
    where, ww, hh = fit(found)
    sheet = np.zeros((hh, ww, n), np.float32); full = np.zeros((hh, ww), np.float32)
    for f, (x, y) in zip(found, where): m = f["mask"]; h, w = m.shape; sheet[y:y + h, x:x + w][m] = f["new"][m]; full[y:y + h, x:x + w][m] = 1
    full0 = full > 0; C.fill(ww, hh, n, sheet, full)
    for i, p in enumerate(parts): p["new1"] = np.zeros(p["uv1"].shape)
    for f, (x, y) in zip(found, where): p = parts[f["part"]]; c = f["corners"]; p["new1"][c] = ((p["uv1"][c] / 65535 * size - f["lo"]) * f["s"] + f["rim"] + (x, y)) / (ww, hh)
    for p in parts: p["uv1"] = np.round(p.pop("new1") * 65535).clip(0, 65535).astype(np.uint16)
    peaks, halves = {}, []
    for k, s in enumerate(states):
        a = np.ascontiguousarray(sheet[..., k * 3:k * 3 + 3]).copy(); key = f"{name}-{s}" if name else s; gain = max(v[k * 3] / m for v, m in zip(weigh, most)) * .5; over = min(o * 2 * m / max(v[k * 3], 1e-9) for v, m, o in zip(weigh, most, OVER))
        # what is always next to nothing need not be there
        if gain * 2 * float(np.percentile(a, 99.5)) < .01: save(light_file(folder, name, s), np.zeros((4, 4, 3)), quality); continue
        # far beyond white is white: the steps are better spent below it (and what is brighter than that keeps its colour)
        top = min(1.0, max(over, float(np.percentile(a, 99)))); a /= np.maximum(top, a.max(2, keepdims=True)); peaks[key] = round(float(peak[key] * top), 5); gain *= top; w, h = ww, hh
        small = both(half(hh, 0, .5, hh // 2), half(ww, 0, .5, ww // 2), np.ascontiguousarray(a)); again = both(back(hh, 0, .5, hh // 2), back(ww, 0, .5, ww // 2), small)
        # (what only ever changes softly, at half the size)
        off_ = np.abs((np.clip(again * gain, 0, 1) ** (1 / 2.2) - np.clip(a * gain, 0, 1) ** (1 / 2.2)) * 255)[full0]; halves.append(f"{s} {np.sqrt((off_ ** 2).mean()):.1f} {np.percentile(off_, 99):.0f}")
        if np.percentile(off_, 99) < LIGHT_OFF * 2.2: a = small
        save(light_file(folder, name, s), np.clip(a[::-1], 0, 1) ** (1 / 2.2) * 255, quality)
    print(f"light {name or folder}: {len(found)} pieces, {sum(f['near'] > 1e8 for f in found)} never seen, on {ww} by {hh}; brightest now {peaks}; at half the size off by {halves}")
    return peaks


def light_file(folder, name, s): return f"{folder}/light-{name}-{s}.webp" if name else f"{folder}/light-{s}.webp"


def calm(a, mask, r=3):
    """The same brightness at every point, with the colour of those around it"""
    y = a @ np.float32([.3, .6, .1]); on = mask.astype(np.float32)

    def soft(q):
        for ax in (0, 1):
            for _ in (0, 1): c = np.cumsum(np.pad(q, [(r + 1, r) if k == ax else (0, 0) for k in (0, 1)]), ax, dtype=np.float64); n = q.shape[ax]; q = (c.take(range(2 * r + 1, n + 2 * r + 1), ax) - c.take(range(n), ax)).astype(np.float32)
        return q
    w = np.maximum(soft(y * on), 1e-9); return np.where(mask[..., None], np.stack([soft(a[..., k] * on) for k in range(3)], -1) / w[..., None] * y[..., None], a)


def fit(found):
    """Where each piece goes, biggest first, each in the lowest place it fits, round the others; and how large that makes the picture"""
    cells = []
    for f in found:
        h, w = f["mask"].shape; g = np.zeros((-(-(h + 1) // GRID), -(-(w + 1) // GRID)), bool); y, x = np.nonzero(f["mask"])
        for dy in (0, 1):
            for dx in (0, 1): g[(y + dy) // GRID, (x + dx) // GRID] = True
        cells.append(g)
    order = sorted(range(len(found)), key=lambda i: (-cells[i].shape[0] * cells[i].shape[1], i)); biggest = max(c.shape[1] for c in cells); area = sum(int(c.sum()) for c in cells)
    for wide in (256, 384, 512, 640, 768, 896, 1024, 1280):
        if wide // GRID < biggest or wide * wide * 1.1 < area * GRID * GRID: continue
        W_, H_ = wide // GRID, 2048 // GRID; taken = np.zeros((H_, W_), np.float32); spots = {}
        for i in order:
            g = cells[i]; h, w = g.shape; ok = np.flatnonzero(lands(taken, g)[:H_ - h + 1, :W_ - w + 1].ravel() < .5)
            if not len(ok): break
            y, x = divmod(int(ok[0]), W_ - w + 1); taken[y:y + h, x:x + w][g] = 1; spots[i] = (x * GRID, y * GRID)
        else:
            tall = (int(np.nonzero(taken.any(1))[0].max()) + 1) * GRID; tall = -(-tall // 32) * 32
            if tall <= wide * 1.15 or wide == 1280: return [spots[i] for i in range(len(found))], wide, tall
    raise SystemExit("the light does not fit")


def lands(taken, g):
    """For every place, how much of g would land on something"""
    return np.fft.irfft2(np.fft.rfft2(taken) * np.conj(np.fft.rfft2(g, taken.shape)), taken.shape)


# ---------------------------------------------------------------- pictures
# material: (how it is kept, wide, tall, quality) for its colour, its normals and how rough it is. (The keys are not here: that picture is no smaller when it has fewer points, and its letters are read at the desk)
PICTURES = {
    "walnut": dict(map=(2048, 512, 88), normal=(1024, 256, 88), arm=(512, 128, 85)),  # (the grain runs up it: fine across, soft along)
    "plaster": dict(map=(768, 768, 72), normal=(512, 512, 85)),
    "sill": dict(map=(768, 768, 85), normal=(512, 512, 88), arm=(256, 256, 80)),
    "potted_plant_04": dict(map=(512, 512, 85), normal=(384, 384, 88), arm=(128, 128, 80)),
    "desk_lamp_arm_01": dict(map=(768, 768, 85), normal=(512, 512, 88), arm=(512, 512, 80)),
    "floor": dict(map=(1024, 512, 86), normal=(512, 512, 88)),
    "oak": dict(map=(1024, 512, 88), normal=(512, 512, 88)),
    "oatmeal": dict(map=(512, 512, 75), normal=(512, 512, 80)),
    "sheet": dict(map=(128, 128, 85), normal=(128, 128, 85)),
    "knit": dict(map=(256, 256, 85), normal=(512, 512, 85)),  # (the sleeve is knitted the same)
    "photo": dict(map=(256, 332, 88)), "printhills": dict(map=(384, 268, 88)),
    "rug": dict(map=(576, 768, 82), normal=(384, 512, 85)),
    "pachira_aquatica_01_bark": dict(map=(512, 512, 80), normal=(384, 384, 86), arm=(128, 128, 80)),
    "pachira_aquatica_01_leaves": dict(map=(512, 512, 86), normal=(384, 384, 88)),
    "kitchenfloor": dict(map=(512, 512, 90), normal=(384, 384, 90), arm=(256, 256, 85)),
    "quartz": dict(map=(512, 512, 88)),
    "splashtile": dict(map=(512, 512, 90), normal=(512, 512, 90), arm=(256, 256, 85)),
}
ROUGH = {"walnut", "sill", "potted_plant_04", "potted_plant_04.001", "potted_plant_04.002", "desk_lamp_arm_01", "desk_lamp_arm_01_light", "pachira_aquatica_01_bark", "kitchenfloor", "splashtile"}
SMOOTH = {"quartz"}


def shrunk(a, w, h):
    H0, W0, n = a.shape; a = np.ascontiguousarray(a.astype(np.float32))
    return a if (w, h) == (W0, H0) else np.stack([np.asarray(Image.fromarray(a[..., k]).resize((w, h), Image.LANCZOS)) for k in range(n)], -1)


def picture(path, kind, w, h, quality, halves=False, plain=False):
    """kind: "map" a colour, "normal" a direction, "arm" how rough (and how much metal), "data" numbers; halves: two pictures, one above the other"""
    a = np.asarray(Image.open(f"{WEB}/{path}").convert("RGB")).astype(np.float32)
    if halves: k = a.shape[0] // 2; a = np.concatenate([resized(x, kind, w, h // 2) for x in (a[:k], a[k:])])
    else: a = resized(a, kind, w, h)
    if kind == "arm" and not plain: a = np.repeat(a[..., 1:2], 3, 2)  # (only how rough it is is read: grey takes a third of the room)
    save(path, a, quality)


def resized(a, kind, w, h):
    if kind == "map": x = a / 255; x = np.where(x <= .04045, x / 12.92, ((x + .055) / 1.055) ** 2.4); x = shrunk(x, w, h).clip(0, 1); return np.where(x <= .0031308, x * 12.92, 1.055 * x ** (1 / 2.4) - .055) * 255
    if kind == "normal": x = shrunk(a / 127.5 - 1, w, h); return (x / np.maximum(np.linalg.norm(x, axis=2, keepdims=True), 1e-6) + 1) * 127.5
    if kind == "light": return np.clip(shrunk((a / 255) ** 2.2, w, h), 0, 1) ** (1 / 2.2) * 255
    return shrunk(a, w, h)


def save(path, a, quality):
    os.makedirs(os.path.dirname(f"{OUT}/{path}"), exist_ok=True); im = Image.fromarray(np.clip(np.round(a), 0, 255).astype(np.uint8)); im.save(f"{OUT}/{path}", quality=quality, method=6); note(path, im.size)


def note(path, size=None): written[path] = size


def write_bin(path, raw, parts):
    os.makedirs(os.path.dirname(f"{OUT}/{path}"), exist_ok=True); n = pack.squeeze(f"{OUT}/{path}", raw, parts); note(path); return n


def write_json(path, info): json.dump(info, open(f"{OUT}/{path}", "w"), separators=(",", ":")); note(path)


def pictures():
    info = json.load(open(WEB + "/desk/desk.json"))["materials"]; done = set()
    for k, sizes in PICTURES.items():
        for what, (w, h, q) in sizes.items():
            f = info[k].get(what)
            if f and f not in done: done.add(f); picture("desk/" + f, what, w, h, q, plain=k.startswith("desk_lamp"))


# -------------------------------------------------------- the other models
def arrays(raw, m, fields): return {k: np.frombuffer(raw, t, m[k][1], m[k][0]).reshape(-1, n) for k, (t, n) in fields.items() if m.get(k)}


def body(name, near, fields):
    """The hand and the feet: simpler, the bones and the shapes of the hand's poses with them"""
    info = json.load(open(f"{WEB}/{name}/{name}.json")); raw = pack.read(f"{WEB}/{name}/{name}.bin"); b = Bin(); was = now = 0
    for m in info["meshes"]:
        points = m["position"][1] // 3; a = arrays(raw, m, {**fields, "shade": (np.uint8, m["shade"][1] // points if m.get("shade") else 1), **({"uv": (np.uint16, 2)} if m["name"] == "skin" else {})}); tri = a.pop("index").astype(np.int64); was += len(tri)
        shifts = [np.frombuffer(raw, np.int8, s[k][1], s[k][0]).reshape(-1, 3) for s in m.get("shift", []) for k in ("position", "normal")]; far = [s["most"] for s in m.get("shift", [])]
        uvs = [(a["uv"].astype(float) / (65535 if m["name"] == "skin" else 1), 2)] if "uv" in a else []; shade = [a[k].astype(float) for k in ("shade", "colour") if k in a]
        # (what a corner hangs on is as good as a shift: it says where it goes when a joint bends)
        tri = simpler(a["position"].astype(float), a["normal"][:, :3] / 127.0, tri, near, uvs, shade, [s / 127.0 * f for s, f in zip(shifts[::2], far)] + [hang(a)], kind=None); used, tri = seen_only(tri); now += len(tri)
        for k in a: m[k] = b.add(a[k][used])
        for i, s in enumerate(m.get("shift", [])): s["position"], s["normal"] = b.add(shifts[2 * i][used]), b.add(shifts[2 * i + 1][used])
        m["index"] = b.add(tri.astype(np.uint16))
    n = write_bin(f"{name}/{name}.bin", b.b, getattr(layout, name)(info)); write_json(f"{name}/{name}.json", info); print(f"{name}: {was} triangles to {now}, {n // 1024} KB")


def hang(a):
    """What each corner hangs on, as a place of its own for every bone, a few centimetres apart"""
    k = int(a["skinIndex"].max()) + 1; w = np.zeros((len(a["skinIndex"]), k)); r = np.arange(len(w))
    for j in range(4): np.add.at(w, (r, a["skinIndex"][:, j]), a["skinWeight"][:, j] / 255.0)
    return w * .004


def street():
    """Cars, people and trees, as near as the pavement in front of a door; and the CN Tower, never nearer than most of a kilometre"""
    info = json.load(open(f"{WEB}/city/life.json")); raw = pack.read(f"{WEB}/city/life.bin"); b = Bin(); was = now = 0
    for m in [q for k in info.values() for q in (k, k.get("leaves")) if q]:
        a = arrays(raw, m, dict(position=(np.int16, 4), normal=(np.int8, 4), uv=(np.uint8, 2), index=(np.uint16, 3))); tri = a.pop("index").astype(np.int64); was += len(tri)
        if len(tri) > 300 and "uv" not in a: tri = simpler(a["position"][:, :3] / 1000.0, a["normal"][:, :3] / 127.0, tri, 5.0, kind=a["position"][:, 3].astype(np.int64) * 256 + a["normal"][:, 3], weld=1e-3)
        used, tri = seen_only(tri); now += len(tri)
        for k in a: m[k] = b.add(a[k][used])
        m["index"] = b.add(tri.astype(np.uint16))
    n = write_bin("city/life.bin", b.b, layout.life(info)); write_json("city/life.json", info); print(f"city/life.bin: {was} triangles to {now}, {n // 1024} KB")
    info = json.load(open(f"{WEB}/city/city.json")); raw = pack.read(f"{WEB}/city/city.bin"); b = Bin(); s = info["spans"]; old = {k: np.frombuffer(raw, np.uint16 if k in ("pieces", "towerIndex") else np.int16, n, o) for k, (o, n) in s.items()}
    p = old["tower"].reshape(-1, 3); tri = old["towerIndex"].reshape(-1, 3).astype(np.int64); pos = p / 50.0; e = pos[tri]; new = simpler(pos, np.zeros((len(pos), 3)), tri, 800.0, weld=.01); used, t = seen_only(new); print(f"the tower: {len(tri)} triangles to {len(t)}")
    old["tower"], old["towerIndex"] = p[used], t.astype(np.uint16)
    for k in s: s[k] = b.add(old[k])
    write_bin("city/city.bin", b.b, layout.city(info)); write_json("city/city.json", info)


def gallery():
    info = json.load(open(f"{WEB}/gallery/gallery.json")); raw = pack.read(f"{WEB}/gallery/gallery.bin"); b = Bin(); eyes = both_ways(GALLERY); parts = []; was = now = 0
    for m in info["meshes"]:
        a = arrays(raw, m, dict(position=(np.int16, 4), normal=(np.int8, 4), uv=(np.int16, 2), uv1=(np.uint16, 2), light=(np.uint8, 4), index=(np.uint16, 3))); tri = a.pop("index").astype(np.int64); was += len(tri); pos = a["position"][:, :3] / 32767.0 * 13
        near = nearest(covering(pos[tri]), eyes, .5); d = info["materials"][m["material"]]; uvs = [(a["uv"] / 32767.0 * 16, 2)] if d.get("map") else []
        if "uv1" in a: uvs.append((a["uv1"] / 65535.0, 4))
        if len(tri) > 60: tri = simpler(pos, a["normal"][:, :3] / 127.0, tri, near, uvs, [np.concatenate([a["light"][:, :3].mean(1, keepdims=True), a["light"][:, 3:]], 1).astype(float)] if "light" in a else [], weld=4e-4)
        used, tri = seen_only(tri); now += len(tri); a = {k: v[used] for k, v in a.items()}; parts.append(dict(m=m, a=a, tri=tri, pos=pos[used], object=""))
        if "uv1" in a: parts[-1]["uv1"] = a["uv1"]
    lit = [p for p in parts if "uv1" in p]; info["light"].update(relight("", lit, info["light"], eyes, "gallery", ("lamps", "strip", "day"), (1, .35, .5), (1, .6, 0)))
    for p in parts:
        if "uv1" in p: p["a"]["uv1"] = p["uv1"]
        for k, v in p["a"].items(): p["m"][k] = b.add(v)
        p["m"]["index"] = b.add(p["tri"].astype(np.uint16))
    n = write_bin("gallery/gallery.bin", b.b, layout.gallery(info)); write_json("gallery/gallery.json", info); print(f"gallery: {was} triangles to {now}, {n // 1024} KB")
    for f, kind, w, h, q in (("tex-concrete", "map", 512, 512, 90), ("tex-oak", "map", 768, 384, 88), ("tex-plaster", "map", 512, 512, 80), ("tex-plaster-n", "normal", 512, 512, 88), ("tex-leaves", "map", 512, 512, 85), ("view-lamps", "light", 384, 384, 90), ("view-strip", "light", 384, 384, 90),
                             ("probe-lamps", "light", 512, 256, 90), ("probe-strip", "light", 512, 256, 90), ("probe-day", "light", 512, 256, 90)): picture(f"gallery/{f}.webp", kind, w, h, q)


# ------------------------------------------------------------------- all of it
def everybody():
    """The models, packed tighter for all. What moves at all moves less than layout.FINE says"""
    for path, how in (("desk/desk", layout.desk), ("desk/room", layout.desk), ("desk/house", layout.desk), ("hand/hand", layout.hand), ("feet/feet", layout.feet), ("gallery/gallery", layout.gallery), ("city/life", layout.life), ("city/city", layout.city)):
        f = f"{WEB}/{path}.bin"; packed = open(f, "rb").read()
        if pack.is_squeezed(packed): continue
        folder, name = path.split("/"); info = json.load(open(f"{WEB}/desk/desk.json" if folder == "desk" else f"{WEB}/{path}.json")); raw = bytearray(pack.read(f))
        if folder == "desk": layout.unread(info, name, raw); parts = layout.desk(info, name)
        else: parts = how(info)
        print(f"{path}.bin: {len(packed) // 1024} KB to {pack.squeeze(f, raw, parts) // 1024}")


def rest():
    for path, kind, w, h, q in (("city/road.webp", "map", 1024, 1024, 60), ("city/paving.webp", "map", 768, 768, 75), ("hand/skin-colour.webp", "map", 384, 288, 88), *((f"desk/probe-{s}.webp", "light", 512, 256, 90) for s in STATES)): picture(path, kind, w, h, q)
    picture("hand/skin-relief.webp", "data", 640, 960, 88, halves=True)
    for path, q in (("city/sky-seen.webp", 60),): a = np.asarray(Image.open(f"{WEB}/{path}").convert("RGB")); save(path, a, q)
    picture("laptop-site.webp", "map", 1024, 626, 80)


def look():
    total = wire = 0
    for p in sorted(written):
        n = os.path.getsize(f"{OUT}/{p}"); m = os.path.getsize(f"{WEB}/{p}"); s = written[p]; mb = s[0] * s[1] * 4 * 4 / 3 / 1e6 if s else 0; total += mb; wire += n; print(f"  {p:34s} {m / 1024:7.0f} KB to {n / 1024:6.0f}" + (f"   {s[0]} by {s[1]}, {mb:.1f} MB" if s else ""))
    print(f"{len(written)} files, {wire / 1e6:.2f} MB; pictures {total:.0f} MB on the graphics card")


def listed():
    # (what an earlier run wrote and this one did not is out of date)
    for d, _, fs in os.walk(OUT):
        for f in fs:
            if os.path.relpath(f"{d}/{f}", OUT) not in written: os.remove(f"{d}/{f}")
    paths = sorted(written); body_ = "\n".join(f'  "{p}",' for p in paths)
    open(ROOT + "/components/scene/lighter.ts", "w").write(f"/**\n * The files under /scene/ that have a version for phones, at /scene/s/ and the same path.\n * Written by 3d/tools/phone.py; do not edit it by hand.\n */\nexport const LIGHTER: ReadonlySet<string> = new Set([\n{body_}\n]);\n")


if __name__ == "__main__":
    C = tools(); everybody(); desk(); pictures(); gallery(); street()
    body("hand", .3, dict(position=(np.float32, 3), normal=(np.int8, 4), skinIndex=(np.uint8, 4), skinWeight=(np.uint8, 4), colour=(np.uint8, 3), uv=(np.float32, 2), index=(np.uint16, 3)))
    body("feet", 1.2, dict(position=(np.float32, 3), normal=(np.int8, 4), skinIndex=(np.uint8, 4), skinWeight=(np.uint8, 4), uv=(np.float32, 2), index=(np.uint16, 3)))
    rest(); listed(); look()
