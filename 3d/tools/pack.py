"""Read and write the model files the web page loads (components/scene/unpack.ts).

A file is gzipped, because hosts do not compress .bin files themselves. Inside it is either
the plain arrays the JSON beside it describes (what write() leaves), or, once phone.py has been
over it, the same arrays packed tighter (squeeze()), which unpack.ts puts back exactly as they
were: the same places, the same types. What is packed starts with MAGIC:

    MAGIC, length of the head (uint32), the head (JSON), then streams of bytes

    head = {size: bytes once unpacked, at: {stream: where it starts}, parts: [...]}

A mesh is walked triangle by triangle, each sharing an edge with one already known. So most
triangles need a single byte (OPS) and most corners can be guessed from the three before them;
only how far the guess was off is kept, low bytes apart from high ones, which is what gzip likes.
Corners come out in the order they are met, and so do the triangles: quick to draw, too.
Cities are rows of numbers, each guessed from the row before.
"""
import gzip, json, zlib
import numpy as np

MAGIC = b"BORNA3D1"
NEW, LEFT, RIGHT, OLD, EDGE = range(5)  # OPS: the corner beyond an edge is new, the neighbour either way, any known one; or there is none
TYPES = {"f4": np.float32, "i2": np.int16, "u2": np.uint16, "i1": np.int8, "u1": np.uint8, "u4": np.uint32, "i4": np.int32}


def write(path, data):
    open(path, "wb").write(gzip.compress(bytes(data), 9, mtime=0))


def read(path):
    raw = open(path, "rb").read()
    raw = gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw
    return unsqueeze(raw) if raw[:8] == MAGIC else raw


def is_squeezed(raw): return gzip.decompress(raw)[:8] == MAGIC if raw[:2] == b"\x1f\x8b" else raw[:8] == MAGIC


# ------------------------------------------------------------------ streams
class Streams:
    def __init__(self): self.s = {}
    def add(self, name, a): self.s.setdefault(name, []).append(np.ascontiguousarray(a).astype(np.uint8).tobytes())

    def planes(self, name, z, n):
        """Whole numbers from 0, a byte at a time, the low bytes first and together."""
        z = np.asarray(z).astype(np.int64); assert z.size == 0 or (z.min() >= 0 and z.max() < 256 ** n), (name, z.min(), z.max(), n)
        for k in range(n): self.add(f"{name}{k}", (z >> (8 * k)) & 255)


def zig(a): a = np.asarray(a).astype(np.int64); return np.where(a >= 0, a * 2, -a * 2 - 1)
def zag(z): z = np.asarray(z).astype(np.int64); return np.where(z & 1, -(z + 1) // 2, z // 2)
def wrap(a, bits): h = 1 << (bits - 1); return ((np.asarray(a).astype(np.int64) + h) & ((1 << bits) - 1)) - h


def gz(blocks):
    """One gzip file out of several blocks, each deflated the way that suits it best."""
    out, crc, n = bytearray(b"\x1f\x8b\x08\0\0\0\0\0\x02\xff"), 0, 0
    for i, b in enumerate(blocks):
        best = None
        for how in (zlib.Z_DEFAULT_STRATEGY, zlib.Z_FILTERED, zlib.Z_HUFFMAN_ONLY, zlib.Z_RLE):
            c = zlib.compressobj(9, zlib.DEFLATED, -15, 9, how); d = c.compress(b) + c.flush(zlib.Z_FINISH if i == len(blocks) - 1 else zlib.Z_FULL_FLUSH)
            if best is None or len(d) < len(best): best = d
        out += best; crc = zlib.crc32(b, crc); n += len(b)
    return bytes(out) + crc.to_bytes(4, "little") + (n & 0xFFFFFFFF).to_bytes(4, "little")


# ------------------------------------------------------------------- meshes
def walk(tri, key):
    """The order to tell the triangles in. key: the same number for corners in the same place.
    Gives the new order of the corners, the triangles in their new order, the ops, the references, and for every corner the three it is guessed from."""
    T = tri.tolist(); n = len(T); by = {}
    for i, (a, b, c) in enumerate(T):
        for e in ((a, b, i), (b, c, i), (c, a, i)): by.setdefault(e[:2], []).append(i)
    at_place = {}
    for i, t in enumerate(T):
        for v in t: at_place.setdefault(key[v], []).append(i)
    done = bytearray(n); seen = set(); new = {}; order = []; ops = bytearray(); refs = []; tris = []; pa, pb, po = [], [], []; nxt, prv = {}, {}; first = 0; here = []

    def meet(v, a, b, o):
        new[v] = len(order); order.append(v); pa.append(a); pb.append(b); po.append(o)

    def beyond(a, b):
        """A triangle not told yet that has the edge from a to b (a, b: old numbers), and its third corner."""
        for i in by.get((a, b), ()):
            if not done[i]:
                t = T[i]; k = t.index(a)
                if t[(k + 1) % 3] != b: k = next(j for j in range(3) if t[j] == a and t[(j + 1) % 3] == b)
                return i, t[(k + 2) % 3]
        return None

    while len(tris) < n:
        # start again beside what was told last, else at the next one in the file
        start = None
        while here and start is None:
            p = here[-1]
            while p and done[p[-1]]: p.pop()
            if p: start = p[-1]
            else: here.pop()
        if start is None:
            while done[first]: first += 1
            start = first
        t = T[start]; done[start] = 1
        # (turned so that it begins with corners in a known place)
        known = [key[v] in seen for v in t]
        k = max(range(3), key=lambda j: (known[j] + known[(j + 1) % 3], known[j])); t = t[k:] + t[:k]
        ids = []
        for v in t:
            if v in new: refs.append(len(order) - new[v]); ids.append(new[v])
            else:
                refs.append(0); p = ids[-1] if ids else max(0, len(order) - 1); meet(v, p, p, p); ids.append(new[v]); here.append(at_place[key[v]]); seen.add(key[v])
        tris.append(ids); a, b, c = ids
        nxt[a], nxt[b], nxt[c] = b, c, a; prv[b], prv[c], prv[a] = a, b, c
        gates = [(a, b, c), (b, c, a), (c, a, b)]
        while gates:
            a, b, o = gates.pop()
            if nxt.get(a) != b or prv.get(b) != a: continue  # closed meanwhile
            hit = beyond(order[b], order[a])
            if not hit: ops.append(EDGE); continue
            i, v = hit; done[i] = 1; c = new.get(v)
            if c is None:
                ops.append(NEW); meet(v, a, b, o); c = new[v]; here.append(at_place[key[v]]); seen.add(key[v])
            elif c == prv.get(a): ops.append(LEFT); nxt[c] = b; prv[b] = c; tris.append([b, a, c]); gates.append((c, b, a)); continue
            elif c == nxt.get(b): ops.append(RIGHT); nxt[a] = c; prv[c] = a; tris.append([b, a, c]); gates.append((a, c, b)); continue
            else: ops.append(OLD); refs.append(len(order) - c)
            nxt[a] = c; prv[c] = a; nxt[c] = b; prv[b] = c
            tris.append([b, a, c]); gates.append((a, c, b)); gates.append((c, b, a))
    return np.array(order), np.array(tris), np.frombuffer(bytes(ops), np.uint8), np.array(refs), np.array(pa), np.array(pb), np.array(po)



def twins(places):
    """For each corner one before it in the very same place (how far back, 0 if there is none), in runs where it can be; and how to tell them: 0, or 1 + the step from the last one."""
    last = {}; out, told = np.zeros((2, len(places)), np.int64); run = 0
    for i, p in enumerate(places):
        h = last.get(p)
        if h:
            j = run + 1 if run + 1 in h else run - 1 if run - 1 in h else h[-1]; out[i] = i - j; told[i] = 1 + 2 * abs(j - run) - (j < run); run = j
            h.append(i)
        else: last[p] = [i]
    return out, told


def guess(q, pa, pb, po, tw, how):
    a, b, o = q[pa], q[pb], q[po]
    p = a if how & 3 == 0 else (a + b) >> 1 if how & 3 == 1 else a + b - o
    p = p.copy(); p[0] = 0
    if how & 4: p = np.where((tw > 0)[:, None] if q.ndim > 1 else tw > 0, q[np.arange(len(q)) - tw], p)
    return p


def cost(z):
    """About how many bits these numbers take"""
    b = np.bincount(np.minimum(np.asarray(z).ravel(), 1 << 16)); b = b[b > 0]; return float(-(b * np.log2(b / b.sum())).sum())


def normal_guess(q, pa, pb, tw, how):
    s = q[pa] + q[pb]; s[0] = 0
    if how & 4: s = np.where((tw > 0)[:, None], 2 * q[np.arange(len(q)) - tw], s)
    k = np.argmax(np.abs(s), 1); r = np.arange(len(q)); i, j = (k + 1) % 3, (k + 2) % 3
    return s, k, i, j, r


def third(x, y, sign): return np.where(sign < 0, -1, 1) * np.floor(np.sqrt(np.maximum(0, 16129 - x * x - y * y)) + .5).astype(np.int64)


def bend(q):
    """Light of three colours as how bright it is and what it leans to, so that only one number in three says much"""
    r, g, b = q.T; return np.stack([g, wrap(r - g, 8), wrap(b - g, 8)], 1)


def mesh(S, raw, m, also=False):
    """m: {v: corners, t: triangles, index: [offset, type], at: [[offset, type, numbers each, step, kind], ...]}, the first of them the places.
    step: how finely to keep it, 0 for exactly. kind: "", "normal", "light"."""
    nv, nt = m["v"], m["t"]; tri = np.frombuffer(raw, TYPES[m["index"][1]], nt * 3, m["index"][0]).reshape(-1, 3).astype(np.int64)
    whole = []
    for off, t, n, step, kind in m["at"]:
        a = np.frombuffer(raw, TYPES[t], nv * n, off).reshape(-1, n)
        whole.append(np.round(a.astype(np.float64) / step).astype(np.int64) if step else a.astype(np.int64))
        if step and t == "u2": whole[-1] = np.minimum(whole[-1], int(65535 // step))
    key = np.unique(whole[0], axis=0, return_inverse=True)[1].ravel().tolist()
    order, tris, ops, refs, pa, pb, po = walk(tri, key)
    # corners nobody uses come last, guessed from the one before
    spare = np.setdiff1d(np.arange(nv), order)
    if len(spare): k = np.arange(len(order), nv) - 1; order = np.concatenate([order, spare]); pa, pb, po = (np.concatenate([p, np.maximum(0, k)]) for p in (pa, pb, po))
    tw, told = twins([key[i] for i in order]); S.add("ops", ops); S.planes("ref", refs, 2); S.planes("twin", told, 2); at = []
    for (off, t, n, step, kind), q in zip(m["at"], whole):
        q = q[order]; name = "xyz" if not at else kind or {"f4": "uv", "i2": "uv", "u2": "uv"}.get(t, "by")
        fixed = None
        if at and n > 1 and (q == q[0]).all(): at.append([off, t, n, step, "all", q[0].tolist()]); continue
        if n == 4 and (q[:, 3] == q[0, 3]).all(): fixed = int(q[0, 3]); q = q[:, :3]
        bits = {"f4": 24, "i4": 24, "i2": 16, "u2": 16}.get(t, 8); planes = bits // 8
        if kind == "normal":
            extra = q[:, 3] if q.shape[1] > 3 else None; q = q[:, :3]; best = None
            for how in (1, 5):
                s, k, i, j, r = normal_guess(q, pa, pb, tw, how); x, y = q[r, i], q[r, j]
                d = [zig(wrap(x - (s[r, i] >> 1), 8)), zig(wrap(y - (s[r, j] >> 1), 8)), zig(wrap(q[r, k] - third(x, y, s[r, k]), 8))]; c = sum(map(cost, d))
                if best is None or c < best[0]: best = (c, how, d)
            for d in best[2]: S.planes("normal", d, 1)
            if extra is not None: S.planes("by", zig(wrap(extra - guess(extra, pa, pb, po, tw, 1), 8)), 1)
            at.append([off, t, n, step, "normal", best[1], fixed]); continue
        if kind == "light": q = np.concatenate([bend(q[:, :3]), q[:, 3:]], 1)
        best = None
        for how in (0, 1, 2, 4, 5, 6) if at else (0, 1, 2):
            d = q - guess(q, pa, pb, po, tw, how); d = zig(wrap(d, bits) if bits < 24 else d); c = cost(d if at else d[tw == 0])
            if best is None or c < best[0] - 1: best = (c, how, d)
        c, how, d = best
        if not at: d = d[tw == 0]  # (a place already known is only pointed at)
        while planes > 1 and d.max(initial=0) < 256 ** (planes - 1): planes -= 1
        for k in range(d.shape[1]): S.planes(name, d[:, k], planes)
        at.append([off, t, n, step, kind, how, fixed, name, planes])
    told = {"v": nv, "t": nt, "index": m["index"], "at": at}
    return (told, order, tris) if also else told


# --------------------------------------------------------------------- rows
def rows(S, raw, m):
    """m: {rows: [offset, type, numbers in a row], n, like: for each number, which one in the row before it is guessed from (or ~k: number k of its own row), name}"""
    off, t, w = m["rows"]; a = np.frombuffer(raw, TYPES[t], m["n"] * w, off).reshape(-1, w).astype(np.int64); before = np.concatenate([np.zeros((1, w), np.int64), a[:-1]]); planes = []
    for k, j in enumerate(m["like"]):
        d = zig(wrap(a[:, k] - (a[:, ~j] if j < 0 else before[:, j]), 16)); p = 1 if d.max(initial=0) < 256 else 2; S.planes(m["name"], d, p); planes.append(p)
    return {**m, "planes": planes}


def caps(S, raw, m):
    """Roofs: triangles whose corners are where walls begin. m: {caps: offset, n, walls: offset, nw}.
    The roofs of buildings are told as a mesh whose corners are the numbers of walls, so their order changes (a number past the
    last wall: where that one ends, for the few that nothing begins at). The lids of things on roofs (no building: below 0) keep
    theirs, two by two and in the order of their walls: each corner as how many walls on from the one before."""
    a = np.frombuffer(raw, np.int16, m["n"] * 8, m["caps"]).reshape(-1, 8).astype(np.int64); w = np.frombuffer(raw, np.int16, m["nw"] * 8, m["walls"]).reshape(-1, 8).astype(np.int64); begin, end = {}, {}
    for i, r in enumerate(w.tolist()): begin.setdefault((r[0], r[1], r[6]), []).append(i); end.setdefault((r[2], r[3], r[6]), []).append(i)
    k = int((a[:, 7] >= 0).sum()); assert (a[:k, 7] >= 0).all(); which = np.zeros((m["n"], 3), np.int64); last = 0
    for i, r in enumerate(a.tolist()):
        for j in range(3):
            p = (r[2 * j], r[2 * j + 1], r[7]); to = begin.get(p) or [q + m["nw"] for q in end[p]]
            # (the same place can be in the walls of two storeys: one that is as high; of those, for a lid, the nearest)
            last = which[i, j] = min(to, key=lambda q: (w[q % m["nw"], 5] != r[6], abs(q - last) if i >= k else q))
        last = which[i, 0]
    used, tri = np.unique(which[:k], return_inverse=True); tri = tri.reshape(-1, 3); scratch = used.astype(np.int32).tobytes() + tri.astype(np.uint32).tobytes()
    tell, order, tris = mesh(S, scratch, dict(v=len(used), t=k, index=[len(used) * 4, "u4"], at=[[0, "i4", 1, 0, ""]]), True)
    # as high as the wall of its last corner, all but a few
    top = {tuple(sorted(t)): z for t, z in zip(which[:k].tolist(), a[:k, 6].tolist())}; now = np.concatenate([used[order][tris], which[k:]])
    S.planes("up", zig([top[tuple(sorted(t))] - w[t[2] % m["nw"], 5] for t in now[:k].tolist()] + (a[k:, 6] - w[which[k:, 2], 5]).tolist()), 2)
    c = which[k:]; start = int(c[0, 0]) if len(c) else 0; S.planes("cap", zig(c[:, 0] - np.concatenate([[start], c[:-1, 0]])[:len(c)]), 2); S.planes("cap", zig(c[:, 1] - c[:, 0]), 2); S.planes("cap", zig(c[:, 2] - c[:, 1]), 2)
    return {**m, "mesh": tell, "from": start}


def squeeze(path, raw, parts):
    """parts: what is in there; see mesh(), rows() and caps(). Says how many bytes the file came to."""
    S = Streams(); head = {"size": len(raw), "parts": []}; raw = bytes(raw)
    for m in parts: head["parts"].append((mesh if "v" in m else caps if "caps" in m else rows)(S, raw, m))
    at, blocks, n = {}, [], 0
    for k in sorted(S.s): b = b"".join(S.s[k]); at[k] = n; blocks.append(b); n += len(b)
    head["at"] = at; text = json.dumps(head, separators=(",", ":")).encode(); text += b" " * (-len(text) % 4)
    data = gz([MAGIC + len(text).to_bytes(4, "little") + text] + blocks); open(path, "wb").write(data)
    return len(data)


# ------------------------------------------------------------------ and back
def unsqueeze(data):
    n = int.from_bytes(data[8:12], "little"); head = json.loads(data[12:12 + n]); base = 12 + n; bytes_ = np.frombuffer(data, np.uint8); out = bytearray(head["size"]); cur = {k: base + v for k, v in head["at"].items()}

    def take(name, n, planes):
        z = np.zeros(n, np.int64)
        for k in range(planes): s = f"{name}{k}"; z |= bytes_[cur[s]:cur[s] + n].astype(np.int64) << (8 * k); cur[s] += n
        return z

    def put(off, t, a, step=0): b = (a * step if step else a).astype(TYPES[t]).tobytes(); out[off:off + len(b)] = b

    def solid(m):
        nv, nt = m["v"], m["t"]; tris = []; pa, pb, po = ([0] * nv for _ in range(3)); nxt, prv = [-1] * nv, [-1] * nv; met = 0

        def ref():
            z = int(bytes_[cur["ref0"]]) | int(bytes_[cur["ref1"]]) << 8; cur["ref0"] += 1; cur["ref1"] += 1; return z
        while len(tris) < nt:
            ids = []
            for _ in range(3):
                r = ref()
                if r: ids.append(met - r)
                else: p = ids[-1] if ids else max(0, met - 1); pa[met] = pb[met] = po[met] = p; ids.append(met); met += 1
            tris.append(ids); a, b, c = ids; nxt[a], nxt[b], nxt[c] = b, c, a; prv[b], prv[c], prv[a] = a, b, c; gates = [(a, b, c), (b, c, a), (c, a, b)]
            while gates:
                a, b, o = gates.pop()
                if nxt[a] != b or prv[b] != a: continue
                op = bytes_[cur["ops"]]; cur["ops"] += 1
                if op == EDGE: continue
                if op == LEFT: c = prv[a]; nxt[c] = b; prv[b] = c; tris.append([b, a, c]); gates.append((c, b, a)); continue
                if op == RIGHT: c = nxt[b]; nxt[a] = c; prv[c] = a; tris.append([b, a, c]); gates.append((a, c, b)); continue
                if op == NEW: c = met; met += 1; pa[c], pb[c], po[c] = a, b, o
                else: c = met - ref()
                nxt[a] = c; prv[c] = a; nxt[c] = b; prv[b] = c; tris.append([b, a, c]); gates.append((a, c, b)); gates.append((c, b, a))
        for k in range(met, nv): pa[k] = pb[k] = po[k] = max(0, k - 1)
        put(m["index"][0], m["index"][1], np.array(tris)); tw = []; run = 0
        for v, z in enumerate(take("twin", nv, 2).tolist()):
            if z: run += int(zag(z - 1)); tw.append(v - run)
            else: tw.append(0)
        for first, (off, t, n, step, kind, *more) in enumerate(m["at"]):
            if kind == "all": put(off, t, np.tile(np.array(more[0]), (nv, 1)), step); continue
            if kind == "normal":
                how, fixed = more; d = np.stack([zag(take("normal", nv, 1)) for _ in range(3)], 1).tolist(); q = []
                for v in range(nv):
                    if how & 4 and tw[v]: s = [2 * x for x in q[v - tw[v]]]
                    elif v: s = [x + y for x, y in zip(q[pa[v]], q[pb[v]])]
                    else: s = [0, 0, 0]
                    k = max(range(3), key=lambda j: (abs(s[j]), -j)); i, j = (k + 1) % 3, (k + 2) % 3; e = [0] * 3
                    e[i] = int(wrap(d[v][0] + (s[i] >> 1), 8)); e[j] = int(wrap(d[v][1] + (s[j] >> 1), 8)); e[k] = int(wrap(d[v][2] + int(third(np.int64(e[i]), np.int64(e[j]), np.int64(s[k]))), 8)); q.append(e)
                q = np.array(q)
                if n == 4:
                    if fixed is None:
                        d = zag(take("by", nv, 1)).tolist(); w = []
                        for v in range(nv): w.append(int(wrap(d[v] + ((w[pa[v]] + w[pb[v]]) >> 1 if v else 0), 8)))
                    else: w = [fixed] * nv
                    q = np.concatenate([q, np.array(w)[:, None]], 1)
                put(off, t, q); continue
            how, fixed, name, planes = more; c = n - (fixed is not None); bits = {"f4": 24, "i4": 24, "i2": 16, "u2": 16}.get(t, 8); number = nv if first else tw.count(0)
            d = [zag(take(name, number, planes)).tolist() for _ in range(c)]; cols = []
            for k in range(c):
                signed = t[0] != "u" or (kind == "light" and k in (1, 2)); q = [0] * nv; e = iter(d[k]); h = how & 3
                for v in range(nv):
                    if tw[v] and not first: q[v] = q[v - tw[v]]; continue
                    if tw[v] and how & 4: p = q[v - tw[v]]
                    elif not v: p = 0
                    else: a, b = q[pa[v]], q[pb[v]]; p = a if h == 0 else (a + b) >> 1 if h == 1 else a + b - q[po[v]]
                    x = next(e) + p; q[v] = x if bits == 24 else x & ((1 << bits) - 1) if not signed else ((x + (1 << bits - 1)) & ((1 << bits) - 1)) - (1 << bits - 1)
                cols.append(q)
            q = np.array(cols).T
            if kind == "light": g = q[:, 0]; q = np.concatenate([np.stack([(g + q[:, 1]) & 255, g, (g + q[:, 2]) & 255], 1), q[:, 3:]], 1)
            if fixed is not None: q = np.concatenate([q, np.full((nv, 1), fixed)], 1)
            put(off, t, q, step)

    for m in head["parts"]:
        if "rows" in m:
            off, t, w = m["rows"]; a = np.zeros((m["n"], w), np.int64); d = [zag(take(m["name"], m["n"], p)) for p in m["planes"]]; row = [0] * w; d = np.stack(d, 1).tolist(); res = []
            for r in d:
                new = [0] * w
                for k, j in enumerate(m["like"]): new[k] = ((r[k] + (new[~j] if j < 0 else row[j]) + 32768) & 65535) - 32768
                res.append(new); row = new
            put(off, t, np.array(res)); continue
        if "caps" in m:
            w = np.frombuffer(bytes(out), np.int16, m["nw"] * 8, m["walls"]).reshape(-1, 8).astype(np.int64); g = m["mesh"]; k = g["t"]; n = m["n"] - k; keep, out = out, bytearray(g["v"] * 4 + k * 12); solid(g)
            first = np.frombuffer(bytes(out), np.int32, g["v"], 0)[np.frombuffer(bytes(out), np.uint32, k * 3, g["v"] * 4)].reshape(-1, 3); out = keep
            d = [zag(take("cap", n, 2)) for _ in range(3)]; a = m["from"] + np.cumsum(d[0]); b = a + d[1]; c = b + d[2]; a, b, c = np.concatenate([first, np.stack([a, b, c], 1)]).T
            w = np.concatenate([w, w[:, [2, 3, 2, 3, 4, 5, 6, 7]]]); to = np.stack([w[a, 0], w[a, 1], w[b, 0], w[b, 1], w[c, 0], w[c, 1], w[c, 5] + zag(take("up", m["n"], 2)), w[c, 6]], 1)
            put(m["caps"], "i2", to); continue
        solid(m)
    return bytes(out)
