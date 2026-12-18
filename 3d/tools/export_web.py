"""Write the packed city for the browser: public/scene/city/.

    blender.nosync/bin/python tools/export_web.py

Run export_city.py first. Axes in the files: x east along King Street, y north,
z up, metres, CN Tower at the origin. The page turns that into its own y-up.
"""
import ctypes, glob, json, math, os, pickle, sys
import numpy as np
import pack
from PIL import Image

HERE = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/..")
DL = HERE + "/downloads.nosync"
OUT = os.path.normpath(HERE + "/../public/scene/city"); os.makedirs(OUT, exist_ok=True)
WINDOW = np.array([-1264.0, 672.0])


def near(mask, r):
    """Grow a mask by r cells (square brush, good enough here)."""
    s = np.pad(mask.astype(np.int32), ((r + 1, r), (r + 1, r))).cumsum(0).cumsum(1); k = 2 * r + 1
    return (s[k:, k:] - s[:-k, k:] - s[k:, :-k] + s[:-k, :-k]) > 0


def middle(s, t):
    """Centre line of a street at position t along it: a straight line with a slight bend."""
    (ax, ay), (bx, by) = s["a"], s["b"]; a0, a1, c0, c1 = (ax, bx, ay, by) if s["ax"] == 0 else (ay, by, ax, bx); k = (t - a0) / (a1 - a0)
    return c0 + (c1 - c0) * k + s.get("bend", 0) * 4 * k * (1 - k)


def refine(streets, H, x0, y0):
    """Nudge, tilt and bend each street until it runs clear between the buildings."""
    solid = H > 2.2
    for s in streets:
        i = s["ax"]; a0, a1 = s["a"][i], s["b"][i]; T = np.arange(max(a0, (x0, y0)[i] + 2), min(a1, (x0 + H.shape[1], y0 + H.shape[0])[i] - 2), 6.0); R = 26; c = np.array([middle(s, t) for t in T]); o = (y0, x0)[i]
        strip = np.zeros((len(T), 2 * R + 1), bool)
        for j, t in enumerate(T):
            line = solid[:, int(t - x0)] if i == 0 else solid[int(t - y0), :]; k = np.arange(-R, R + 1) + int(round(c[j] - o)); ok = (k >= 0) & (k < len(line)); strip[j, ok] = line[k[ok]]
        need = s["half"] + 3.2; best = (-1e9, 0, 0, 0); k = (T - a0) / (a1 - a0); off = np.arange(-R, R + 1)
        for b in np.arange(-9, 9.1, 1.0):
            for d in np.arange(-5, 5.1, 1.0):
                for e in np.arange(-5, 5.1, 1.0):
                    m = d + (e - d) * k + b * 4 * k * (1 - k); hit = (strip & (np.abs(off[None] - m[:, None]) < need)).sum(); sc = -hit - .15 * (abs(b) + abs(d) + abs(e))
                    if sc > best[0]: best = (sc, b, d, e)
        _, b, d, e = best; s["bend"] = float(b); j = 1 - i; s["a"][j] = round(s["a"][j] + float(d), 2); s["b"][j] = round(s["b"][j] + float(e), 2); m = d + (e - d) * k + b * 4 * k * (1 - k)
        print(f"{s['name']:12s} bend {b:4.0f} ends {d:4.0f} {e:4.0f}  cells in buildings {int((strip & (np.abs(off[None]) < need)).sum())} -> {int((strip & (np.abs(off[None] - m[:, None]) < need)).sum())}")


def road_mask(streets, w, h, x0, y0, extra):
    X = np.arange(w) + x0 + .5; Y = np.arange(h) + y0 + .5; m = np.zeros((h, w), bool)
    for s in streets:
        (ax, ay), (bx, by) = s["a"], s["b"]; hw = s["half"] + extra
        if s["ax"] == 0: m |= (np.abs(Y[:, None] - middle(s, X)[None]) < hw) & (X > ax)[None] & (X < bx)[None]
        else: m |= (np.abs(X[None] - middle(s, Y)[:, None]) < hw) & (Y > ay)[:, None] & (Y < by)[:, None]
    return m


def geometry():
    d = pickle.load(open(DL + "/packed.pkl", "rb")); H = np.load(DL + "/height.npy"); h, w = H.shape; x0, y0 = d["origin"]; rng = np.random.default_rng(11)
    walls, caps, pieces = d["walls"], d["caps"], d["pieces"]

    # keep the streets as they were fitted, if they were
    known = OUT + "/city.json"
    if os.path.exists(known): d["streets"] = json.load(open(known))["streets"]
    else: refine(d["streets"], H, x0, y0)

    # things standing on the roofs
    boxes_w, boxes_c = [], []; by = {}
    for c in caps: by.setdefault(int(c[7]), []).append(c)
    for pid, cs in by.items():
        p = pieces[pid][3]; far = np.hypot(*(p["c"] - WINDOW))
        cs = np.array(cs); ar = 0.5 * np.abs((cs[:, 2] - cs[:, 0]) * (cs[:, 5] - cs[:, 1]) - (cs[:, 4] - cs[:, 0]) * (cs[:, 3] - cs[:, 1])); total = ar.sum()
        if total < 110 or p["top"] < 5 or far > 2400: continue
        # boxes follow the longest edge of the roof
        e = cs[int(np.argmax(ar))]; v = [(e[2] - e[0], e[3] - e[1]), (e[4] - e[2], e[5] - e[3]), (e[0] - e[4], e[1] - e[5])]; L = max(v, key=lambda q: math.hypot(*q)); a = math.atan2(L[1], L[0])
        ux, uy = math.cos(a), math.sin(a)
        for _ in range(min(9, int(1 + total / 260))):
            t = cs[rng.choice(len(cs), p=ar / total)]; r1, r2 = math.sqrt(rng.random()), rng.random(); q = np.array([t[0:2], t[2:4], t[4:6]]); o = q[0] * (1 - r1) + q[1] * r1 * (1 - r2) + q[2] * r1 * r2
            big = rng.random() < .22 and total > 500; sx, sy, sz = (rng.uniform(3, 7), rng.uniform(2.5, 5), rng.uniform(2.4, 4.2)) if big else (rng.uniform(.8, 2.6), rng.uniform(.7, 1.8), rng.uniform(.7, 1.9))
            z = t[6]; cor = [o + np.array([ux * i * sx - uy * j * sy, uy * i * sx + ux * j * sy]) for i, j in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
            ok = all(0 <= int(c[0] - x0) < w and 0 <= int(c[1] - y0) < h and abs(H[int(c[1] - y0), int(c[0] - x0)] - z) < 1.5 for c in cor)
            if not ok: continue
            for i in range(4): boxes_w.append((*cor[i], *cor[(i + 1) % 4], z, z + sz, 65535))
            boxes_c += [(*cor[0], *cor[1], *cor[2], z + sz, 65535), (*cor[0], *cor[2], *cor[3], z + sz, 65535)]
    print(len(boxes_w) // 4, "rooftop units")
    W = np.concatenate([walls, np.array(boxes_w)]); K = np.concatenate([caps, np.array(boxes_c)])
    wi = np.zeros((len(W), 8), np.int16); wi[:, :4] = np.round(W[:, :4] * 10); wi[:, 4:6] = np.round(W[:, 4:6] * 10); wi[:, 6] = W[:, 6].astype(np.uint16).view(np.int16) if False else W[:, 6].astype(np.int64).astype(np.uint16).astype(np.int16)
    # how high it is built up right outside each wall, so nothing is hung on a hidden one
    ax, ay, bx, by__ = W[:, :4].T; L = np.maximum(np.hypot(bx - ax, by__ - ay), .01); nx, ny = (by__ - ay) / L, -(bx - ax) / L; outside = np.zeros((3, len(W)))
    for k, t in enumerate((.2, .5, .8)): X_, Y_ = ax + (bx - ax) * t + nx * 1.6, ay + (by__ - ay) * t + ny * 1.6; outside[k] = H[np.clip((Y_ - y0).astype(int), 0, h - 1), np.clip((X_ - x0).astype(int), 0, w - 1)]
    wi[:, 7] = np.round(np.clip(np.median(outside, 0), 0, 600) * 10)
    # and whether the building simply goes on above, flush with this wall; then it has no edge of its own (+10000)
    above = np.zeros((3, len(W)))
    for k, t in enumerate((.2, .5, .8)): X_, Y_ = ax + (bx - ax) * t - nx * 1.0, ay + (by__ - ay) * t - ny * 1.0; above[k] = H[np.clip((Y_ - y0).astype(int), 0, h - 1), np.clip((X_ - x0).astype(int), 0, w - 1)]
    wi[:, 7] += 10000 * (np.median(above, 0) > W[:, 5] + 1.2)
    ki = np.zeros((len(K), 8), np.int16); ki[:, :7] = np.round(K[:, :7] * 10); ki[:, 7] = K[:, 7].astype(np.int64).astype(np.uint16).astype(np.int16)

    # what each piece looks like: style, lit share, seed, height | tint
    P = np.zeros((len(pieces), 8), np.float32)
    for i, (st, tint, lit, p) in enumerate(pieces): P[i] = (st, lit, rng.random(), p["top"], *tint, 0)
    P = np.clip(np.round(P * np.array([1, 255, 255, 50, 100, 100, 100, 1])), 0, 65535).astype(np.uint16)

    # the tower
    T = d["land"][0].reshape(-1, 3); Q, inv = np.unique(np.round(T * 50).astype(np.int32), axis=0, return_inverse=True); tower = Q.astype(np.int16); tri = inv.ravel().astype(np.uint16); print("tower", len(Q), len(tri) // 3)

    # ground: grass in the open, lake to the south
    solid = H > 2.2; roads = road_mask(d["streets"], w, h, x0, y0, 5.5); Y = np.arange(h) + y0; X = np.arange(w) + x0
    shore = np.where(X < -640, -600, -452)
    south = (Y[:, None] < shore[None, :]); water = south & ~near(solid, 14); water = ~near(~water, 10); water = near(water, 10) & south
    rail = (Y > 22)[:, None] & (Y < 128)[:, None] & (X < 1500)[None] & ~near(solid, 3)
    open_ = ~near(solid, 9) & ~roads & ~water & ~rail; grass = near(~near(~open_, 5), 5)
    res = 4; cut = lambda m: m[: h // res * res, : w // res * res].reshape(h // res, res, w // res, res).mean((1, 3))
    g = np.stack([cut(water), cut(grass), cut(rail)], -1); Image.fromarray((g[::-1] * 255).astype(np.uint8)).save(OUT + "/ground.webp", quality=90, method=6)

    # street trees and park trees
    trees = []
    for s in d["streets"]:
        (ax, ay), (bx, by_) = s["a"], s["b"]; L = math.hypot(bx - ax, by_ - ay); n = int(L / 9)
        for i in range(n):
            for side in (-1, 1):
                if rng.random() < .42: continue
                t = (i + rng.uniform(-.2, .2)) / n; o = side * (s["half"] + 1.35); q = ax + (bx - ax) * t if s["ax"] == 0 else ay + (by_ - ay) * t; x, y = (q, middle(s, q) + o) if s["ax"] == 0 else (middle(s, q) + o, q)
                trees.append((x, y, rng.uniform(.62, 1.0)))
    gy, gx = np.nonzero(grass); pick = rng.choice(len(gy), min(len(gy), 5200), replace=False)
    for k in pick: trees.append((gx[k] + x0 + rng.random(), gy[k] + y0 + rng.random(), rng.uniform(.8, 1.5)))
    roadway = road_mask(d["streets"], w, h, x0, y0, .6); keep = []; busy = near(solid, 2)
    for x, y, s in trees:
        i, j = int(x - x0), int(y - y0)
        if 0 <= i < w and 0 <= j < h and not busy[j, i] and not roadway[j, i] and not water[j, i] and not rail[j, i]: keep.append((x, y, s))
    keep = np.array(keep); order = np.argsort(np.hypot(keep[:, 0] - WINDOW[0], keep[:, 1] - WINDOW[1])); keep = keep[order]; print(len(keep), "trees")
    ti = np.round(keep * [10, 10, 1000]).astype(np.int16)

    # how much sky each spot sees, as slices at rising heights
    C = ctypes.CDLL(DL + "/geo.dylib"); fp = np.ctypeslib.ndpointer(np.float32, flags="C"); bp = np.ctypeslib.ndpointer(np.uint8, flags="C")
    C.sky.argtypes = [fp, ctypes.c_int, ctypes.c_int, ctypes.c_float, ctypes.c_int, fp, ctypes.c_int, bp, ctypes.c_int, ctypes.c_float]
    zs = np.array([1, 8, 18, 32, 52, 80, 120, 180], np.float32); step = 8; gw, gh = w // step, h // step; vol = np.zeros((len(zs), gh, gw), np.uint8)
    C.sky(np.ascontiguousarray(H, np.float32), w, h, 1.0, step, zs, len(zs), vol, 20, 420.0)
    Image.fromarray(vol.reshape(-1, gw)).save(OUT + "/sky-seen.webp", quality=82, method=6)

    spans = {}; b = bytearray()
    for k, a in (("walls", wi), ("caps", ki), ("pieces", P), ("tower", tower), ("towerIndex", tri), ("trees", ti)):
        while len(b) % 4: b.append(0)
        spans[k] = [len(b), int(a.size)]; b += a.tobytes()
    pack.write(OUT + "/city.bin", b)
    json.dump(dict(spans=spans, streets=d["streets"], origin=[x0, y0], size=[w, h], seen=dict(step=step, z=zs.tolist(), w=gw, h=gh), window=WINDOW.tolist()), open(OUT + "/city.json", "w"), separators=(",", ":"))
    for q in ((-1264, 645), (-1230, 600)): print("height near the window", q, H[int(q[1] - y0) - 25:int(q[1] - y0) + 25, int(q[0] - x0) - 25:int(q[0] - x0) + 25].max())


if __name__ == "__main__":
    geometry(); print(sorted((f, os.path.getsize(f"{OUT}/{f}") // 1024) for f in os.listdir(OUT)))
