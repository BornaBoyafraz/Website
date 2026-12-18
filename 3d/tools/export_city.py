"""Pack the city for the web page: public/scene/city.bin and city.json.

Page axes: x runs east along King Street, y runs north, z up, in metres, with
the CN Tower at the origin.
"""
import json, math, os, pickle, sys, zlib
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from city import C, DL, GRID, HERE, axis, cap, levels, outlines, raster, simplify, square  # noqa: F401
import city

OUT = HERE + "/../public/scene"; os.makedirs(OUT, exist_ok=True)
c, s = math.cos(-GRID), math.sin(-GRID)
ROT = np.array([[c, s], [-s, c]], np.float32)  # row vectors
WINDOW = np.array([-1264.0, 672.0])
LAT0, LON0 = 43.6426, -79.3871


def uv(lat, lon):
    x = (lon - LON0) * 111320 * math.cos(math.radians(LAT0)); y = (lat - LAT0) * 111132
    return np.array([x, y]) @ ROT


# style: 0 dark curtain wall, 1 banded glass, 2 red brick grid, 3 grey grid, 4 brown brick, 5 cream fins,
#        6 brick piers, 7 black glass, 8 dark panel, 9 stone piers
KNOWN = [  # lat, lon, radius, minimum height, style, tint, lit share
    (43.64745, -79.38120, 45, 90, 7, (0.35, 0.34, 0.34), .75), (43.64690, -79.38065, 40, 90, 7, (0.35, 0.34, 0.34), .7), (43.64645, -79.38155, 45, 90, 7, (0.35, 0.34, 0.34), .7),
    (43.64885, -79.38170, 60, 120, 5, (1.35, 1.36, 1.38), .7), (43.64945, -79.37945, 50, 120, 6, (1.25, 0.62, 0.50), .6),
    (43.64800, -79.37890, 50, 120, 1, (1.05, 1.08, 1.10), .65), (43.64630, -79.38000, 60, 60, 0, (2.5, 1.75, 0.70), .55),
    (43.65020, -79.38080, 55, 100, 0, (0.85, 1.15, 1.35), .6), (43.64660, -79.37860, 60, 90, 9, (0.80, 0.98, 0.95), .55),
    (43.64590, -79.38150, 65, 30, 2, (1.35, 1.15, 0.90), .5), (43.64400, -79.37810, 60, 100, 0, (1.2, 1.45, 1.6), .6), (43.64900, -79.38630, 45, 90, 0, (0.95, 1.2, 1.3), .45),
]
KNOWN = [(uv(a, b), r, h, st, t, l) for a, b, r, h, st, t, l in KNOWN]


def inside(p, r):
    x, y = p; a = r; b = np.roll(r, -1, 0); k = (a[:, 1] > y) != (b[:, 1] > y)
    if not k.any(): return False
    a, b = a[k], b[k]; return bool(np.sum(x < (b[:, 0] - a[:, 0]) * (y - a[:, 1]) / (b[:, 1] - a[:, 1]) + a[:, 0]) % 2)


def build(tri, tol, minarea, maxlevels):
    lo = tri.reshape(-1, 3).min(0); hi = tri.reshape(-1, 3).max(0); size = max(hi[:2] - lo[:2]); res = 0.5 if size < 420 else 0.8
    x0, y0 = float(lo[0] - 2), float(lo[1] - 2); w, h = int((hi[0] - lo[0] + 4) / res) + 1, int((hi[1] - lo[1] + 4) / res) + 1
    H = raster(tri, x0, y0, w, h, res); Z = levels(H, res)
    if not Z: return []
    if len(Z) > maxlevels:  # keep the lowest, the highest and the widest
        area = [(np.abs(H - z) < 1.5).sum() for z in Z]; keep = set(np.argsort(area)[-maxlevels + 1:]) | {len(Z) - 1}; Z = [z for i, z in enumerate(Z) if i in keep]
    lab = np.where(H > 2.2, 1 + np.searchsorted([(a + b) / 2 for a, b in zip(Z, Z[1:])], H), 0); ang = axis(tri); out = []; below = 0.0
    for k, z in enumerate(Z, 1):
        m = np.ascontiguousarray((lab >= k).astype(np.uint8)); C.clean(m, w, h, int(minarea / res / res)); rings = []
        for r in outlines(m):
            r = square(simplify(r * res, tol), ang)
            if len(r) < 3: continue
            a = 0.5 * float(np.sum(r[:, 0] * np.roll(r[:, 1], -1) - np.roll(r[:, 0], -1) * r[:, 1]))
            if abs(a) > max(12, minarea * .6): rings.append((a, r + [x0, y0]))
        if rings: out.append((below, z, rings)); below = z
    return out


def towers(stack):
    """Give every separate tower in a block its own number, top down."""
    n = 0; ids = [None] * len(stack); info = []
    for k in range(len(stack) - 1, -1, -1):
        rings = [r for a, r in stack[k][2] if a > 0]; area = [a for a, r in stack[k][2] if a > 0]; mine = []
        for r, a in zip(rings, area):
            kids = [(j, ar) for j, (cr, ar) in enumerate(ids[k + 1]["o"]) if inside(cr.mean(0), r)] if k + 1 < len(stack) and ids[k + 1] else []
            big = [j for j, ar in kids if ar > 0.3 * a]
            if len(big) == 1 and len([1 for j, ar in kids if ar > 60]) == 1: mine.append(ids[k + 1]["id"][big[0]])
            else: mine.append(n); info.append(dict(top=stack[k][1], c=r.mean(0), area=a, podium=bool(kids))); n += 1
        ids[k] = dict(o=list(zip(rings, area)), id=mine)
    return ids, info


def style(p, rng, west):
    for q, r, h, st, t, l in KNOWN:
        if p["top"] > h and np.hypot(*(p["c"] - q)) < r: return st, t, l
    h = p["top"]; k = rng.random(); g = rng.uniform(.85, 1.15)
    warm = lambda a=.06: tuple(g * (1 + rng.uniform(-a, a)) for _ in range(3))
    if h > 85:
        st = rng.choice([0, 1, 1, 7, 8, 5, 9], p=[.24, .24, .16, .12, .06, .06, .12]); t = {0: (1.1, 1.3, 1.42), 1: (1.0, 1.06, 1.08), 7: (1.3, 1.4, 1.5), 8: (1.5, 1.55, 1.6), 5: (1.15, 1.12, 1.05), 9: (1.5, 1.45, 1.4)}[int(st)]
        return int(st), tuple(g * x * rng.uniform(.94, 1.06) for x in t), rng.uniform(.3, .6)
    if h > 24:
        st = rng.choice([1, 2, 3, 4, 9, 6, 0, 8], p=[.2, .15, .14, .13, .13, .1, .08, .07]); b = {1: 1.0, 2: 1.0, 3: 1.35, 4: 1.2, 9: 1.8, 6: 1.5, 0: 1.5, 8: 1.8}[int(st)]
        return int(st), tuple(b * x for x in warm()), rng.uniform(.25, .5)
    st = rng.choice([2, 4, 6, 3, 9], p=[.4, .25, .12, .12, .11]); b = {2: .95, 4: 1.15, 6: 1.35, 3: 1.3, 9: 1.6}[int(st)]
    return int(st), tuple(b * x for x in warm(.12)), rng.uniform(.12, .35)


STREETS = [  # name, along axis (0 = x, 1 = y), rough offset, from, to, road half width, (drift allowed)
    ("Queen", 0, 885, -1840, 1560, 6.6), ("Richmond", 0, 790, -1580, 1380, 6.4), ("Adelaide", 0, 648, -1330, 1330, 6.4), ("King", 0, 505, -1980, 1580, 6.6), ("Wellington", 0, 338, -1120, 1350, 6.6), ("Front", 0, 170, -560, 800, 9.0),
    ("Dundas", 0, 1330, -1060, 900, 6.6), ("Lake Shore", 0, -300, -1000, 1500, 13), ("Queens Quay", 0, -400, -500, 860, 7), ("Bremner", 0, -75, -1150, 800, 7), 
    ("Strachan", 1, -1935, 200, 860, 6.4), ("Tecumseth", 1, -1380, 250, 800, 4.6), ("Bathurst", 1, -1160, 170, 1660, 6.8), ("Portland", 1, -940, 200, 800, 4.8), ("Spadina", 1, -520, -280, 1660, 13.5), ("Peter", 1, -290, 170, 790, 5.2),
    ("John", 1, -80, 170, 880, 5.2), ("Simcoe", 1, 230, 170, 860, 5.2), ("University", 1, 300, 800, 1660, 14), ("York", 1, 443, -420, 800, 6.4), ("Bay", 1, 720, -420, 1240, 7), ("Yonge", 1, 915, -60, 1660, 6.4), ("Church", 1, 1015, 200, 1400, 6.2), ("Jarvis", 1, 1210, 200, 1400, 8), ("Sherbourne", 1, 1420, 200, 1660, 6.4),
]


def snap(H, x0, y0):
    """Fit each street to the real gap between buildings."""
    out = []; free = H < 2.2
    for name, ax, off, a, b, hw in STREETS:
        S, M, W = [], [], []
        for t in range(int(a), int(b), 8):
            line = free[:, t - x0] if ax == 0 else free[t - y0, :]; o = y0 if ax == 0 else x0; best = None
            for d in range(0, 26):
                for k in (off + d, off - d):
                    i = int(k - o)
                    if 0 <= i < len(line) and line[max(0, i - 3):i + 4].all(): best = i; break
                if best is not None: break
            if best is None: continue
            l = r = best
            while l > 0 and line[l - 1] and best - l < 40: l -= 1
            while r < len(line) - 1 and line[r + 1] and r - best < 40: r += 1
            if r - l < 60: S.append(t); M.append((l + r + 1) / 2 + o); W.append(r - l + 1)
        S, M, W = np.array(S, float), np.array(M), np.array(W, float)
        if len(S) < 6: print("no fit", name, len(S)); k, m, w = 0.0, off, 24
        else:
            w = float(np.percentile(W, 35)); g = np.abs(W - np.median(W)) < 7; k, m = np.polyfit(S[g], M[g], 1)
            for _ in range(4): e = np.abs(M - (k * S + m)); g = e < max(2.0, np.percentile(e, 60)); k, m = np.polyfit(S[g], M[g], 1)
        p = (a, k * a + m) if ax == 0 else (k * a + m, a); q = (b, k * b + m) if ax == 0 else (k * b + m, b)
        hw = min(hw, max(3.4, w / 2 - 2.6)); out.append(dict(name=name, ax=ax, a=[round(float(v), 2) for v in p], b=[round(float(v), 2) for v in q], half=round(hw, 2), gap=round(w, 1)))
        print(f"{name:12s} gap {w:5.1f} road {2*hw:5.1f} from {out[-1]['a']} to {out[-1]['b']}")
    return out


def main():
    B = pickle.load(open(DL + "/buildings.pkl", "rb")); seen = set(); rng = np.random.default_rng(7)
    walls, caps, pieces, all_tri, land = [], [], [], [], []
    for b in B:
        tri = b["tri"]; key = (b["id"], len(tri))
        if key in seen: continue
        seen.add(key); tri = tri.copy(); tri[..., :2] = tri[..., :2] @ ROT
        v = tri.reshape(-1, 3); lo, hi = v.min(0), v.max(0); mid = (lo + hi) / 2
        if not (-2100 < mid[0] < 2300 and -1150 < mid[1] < 2300): continue
        base = float(np.percentile(v[:, 2], 1)) if b["src"] == "City Planning" else float(lo[2]); tri[..., 2] -= base; h = hi[2] - base
        if b["id"] == 2612: land.append(tri); all_tri.append(tri); continue
        to = mid[:2] - WINDOW; d = float(np.hypot(*to)); ahead = to[0] > -60
        # how closely will anyone look at this one?
        core = -1300 < mid[0] < 1000 and 60 < mid[1] < 1000
        # behind the window only what is seen on the way home: the blocks west to Strachan
        if not ahead and (d > 900 or to[1] > 700 or to[1] < -500): continue
        if h < 9 and (mid[1] > 1250 or mid[0] > 1100) : continue
        if h < 14 and (mid[1] > 1700 or mid[0] > 1700 or mid[1] < -800): continue
        tol, minarea, ml = (0.75, 16, 12) if core and d < 1100 else (1.0, 30, 9) if core else (1.6, 60, 5)
        st = build(tri, tol, minarea, ml)
        if not st: continue
        ids, info = towers(st); first = len(pieces)
        for p in info: pieces.append((*style(p, rng, mid[0] < -600), p))
        for k, (z0, z1, rings) in enumerate(st):
            outer = [r for a, r in rings if a > 0]
            for a, r in rings:
                if a > 0: pid = first + ids[k]["id"][next(i for i, q in enumerate(outer) if q is r)]
                else: pid = first + next((ids[k]["id"][i] for i, q in enumerate(outer) if inside(r.mean(0), q)), 0)
                n = np.roll(r, -1, 0)
                for p, q in zip(r, n):
                    if np.hypot(*(q - p)) > 0.3: walls.append((p[0], p[1], q[0], q[1], z0, z1, pid))
            for i, r in enumerate(outer):
                hs = [(a, q) for a, q in rings if a < 0 and inside(q.mean(0), r)]
                for t in cap([(1.0, r)] + hs): caps.append((*t[0], *t[1], *t[2], z1, first + ids[k]["id"][i]))
        q = []
        for z0, z1, rings in st:
            for t in cap(rings): q.append([(*p, z1) for p in t])
        all_tri.append(np.array(q, np.float32).reshape(-1, 3, 3))
    walls = np.array(walls); caps = np.array(caps); print(len(pieces), "pieces", len(walls), "walls", len(caps), "cap triangles")
    T = np.concatenate(all_tri).astype(np.float32); x0, y0, w, h = -2100, -1200, 4400, 3500
    H = np.maximum(raster(T, x0, y0, w, h, 1.0), 0); np.save(DL + "/height.npy", H)
    # the streets stay where they are: the route and the signs are fitted to them
    old = DL + "/packed.pkl"
    streets = pickle.load(open(old, "rb"))["streets"] if os.path.exists(old) else snap(H, x0, y0)
    pickle.dump(dict(walls=walls, caps=caps, pieces=pieces, land=land, streets=streets, origin=(x0, y0)), open(DL + "/packed.pkl", "wb"))


if __name__ == "__main__": main()
