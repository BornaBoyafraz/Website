"""Minimal reader for Esri File Geodatabase tables, enough for multipatches."""
import os, struct
import numpy as np

class Cur:
    def __init__(s, b, p=0): s.b, s.p = b, p
    def u8(s): v = s.b[s.p]; s.p += 1; return v
    def fmt(s, f): v = struct.unpack_from("<" + f, s.b, s.p); s.p += struct.calcsize("<" + f); return v if len(v) > 1 else v[0]
    def utf16(s, n): v = s.b[s.p:s.p + 2 * n].decode("utf-16le"); s.p += 2 * n; return v
    def uv(s):
        r = sh = 0
        while True:
            c = s.b[s.p]; s.p += 1; r |= (c & 127) << sh
            if c < 128: return r
            sh += 7
    def sv(s):
        c = s.b[s.p]; s.p += 1; neg = c & 64; r = c & 63; sh = 6
        while c & 128:
            c = s.b[s.p]; s.p += 1; r |= (c & 127) << sh; sh += 7
        return -r if neg else r

def signed_varints(raw):
    ends = np.flatnonzero(raw < 128); starts = np.concatenate([[0], ends[:-1] + 1]); size = ends - starts + 1
    first = raw[starts].astype(np.int64); v = first & 63
    for k in range(1, int(size.max())):
        m = size > k; v[m] |= (raw[starts[m] + k].astype(np.int64) & 127) << (6 + 7 * (k - 1))
    return np.where(first & 64, -v, v)

class Table:
    def __init__(s, base):
        s.f = open(base + ".gdbtable", "rb").read()
        c = Cur(s.f, 32); c.p = c.fmt("q")
        c.fmt("i"); c.fmt("i"); fl = c.fmt("I"); s.geomtype = fl & 255; s.utf8 = bool(fl & 256)
        hz, hm = bool(fl >> 31), bool(fl >> 30 & 1)
        s.fields = []
        for _ in range(c.fmt("h")):
            name = c.utf16(c.u8()); c.utf16(c.u8()); t = c.u8(); flag = 1; g = None
            if t == 4:
                c.fmt("i"); flag = c.u8(); n = c.uv()
                if flag & 4: c.p += n
            elif t == 6: c.p += 2; flag = 0
            elif t == 7:
                c.u8(); flag = c.u8(); n = c.fmt("h"); c.p += n; m = c.u8(); g = {}
                g["x0"], g["y0"], g["s"] = c.fmt("ddd")
                if m & 2: c.fmt("dd")
                if m & 4: g["z0"], g["zs"] = c.fmt("dd")
                c.fmt("d")
                if m & 2: c.fmt("d")
                if m & 4: c.fmt("d")
                g["box"] = c.fmt("dddd")
                if hz: c.fmt("dd")
                if hm: c.fmt("dd")
                c.u8(); n = c.fmt("i"); c.p += 8 * n
            elif t in (8,): c.u8(); flag = c.u8()
            elif t in (10, 11, 12): c.u8(); flag = c.u8()
            else:
                c.u8(); flag = c.u8(); n = c.u8()
                if flag & 4: c.p += n
            s.fields.append((name, t, bool(flag & 1), g))
        x = open(base + ".gdbtablx", "rb").read()
        _, blocks, s.n, w = struct.unpack_from("<iiii", x, 0)
        s.off = [int.from_bytes(x[16 + i * w:16 + (i + 1) * w], "little") for i in range(min(s.n, blocks * 1024))]
    def rows(s):
        nn = sum(f[2] for f in s.fields)
        for i, o in enumerate(s.off):
            if not o: continue
            c = Cur(s.f, o); c.fmt("I"); nulls = s.f[c.p:c.p + (nn + 7) // 8]; c.p += (nn + 7) // 8
            k = 0; r = {"_id": i + 1}
            for name, t, nullable, g in s.fields:
                if t == 6: continue
                if nullable:
                    isnull = nulls[k >> 3] >> (k & 7) & 1; k += 1
                    if isnull: r[name] = None; continue
                if t in (4, 12): n = c.uv(); r[name] = s.f[c.p:c.p + n].decode("utf-8" if s.utf8 else "utf-16le", "replace"); c.p += n
                elif t in (7, 8): n = c.uv(); r[name] = (c.p, n, g); c.p += n
                elif t in (10, 11): c.p += 16; r[name] = None
                else: r[name] = c.fmt({0: "h", 1: "i", 2: "f", 3: "d", 5: "d"}[t])
            yield r
    def multipatch(s, ref):
        p, n, g = ref; c = Cur(s.f, p); c.uv(); np_ = c.uv()
        if not np_: return []
        c.uv(); parts = c.uv(); [c.uv() for _ in range(4)]
        cnt = [c.uv() for _ in range(parts - 1)]; cnt.append(np_ - sum(cnt))
        kinds = [c.uv() & 15 for _ in range(parts)]
        raw = np.frombuffer(s.f, np.uint8, p + n - c.p, c.p)
        d = signed_varints(raw)
        xy = np.empty((np_, 3))
        xy[:, 0] = np.cumsum(d[0:2 * np_:2]); xy[:, 1] = np.cumsum(d[1:2 * np_:2]); xy[:, 2] = np.cumsum(d[2 * np_:3 * np_])
        xy[:, 0] = xy[:, 0] / g["s"] + g["x0"]; xy[:, 1] = xy[:, 1] / g["s"] + g["y0"]; xy[:, 2] = xy[:, 2] / g["zs"] + g["z0"]
        out = []; a = 0
        for k, m in zip(kinds, cnt): out.append((k, xy[a:a + m])); a += m
        return out
