"""Make what the live sky needs.

    blender.nosync/bin/python tools/sky.py [clouds] [zones]

clouds  public/scene/sky/clouds.webp: a block of noise, 64 x 64 x 64, that
        repeats in every direction, as 8 x 8 slices. Red is the shape of clouds,
        green the wisps at their edges, blue a soft noise for the weather map.
zones   lib/zones.ts: where each time zone's main city lies, from the public
        domain tz database on this computer.
"""
import math, os, re, sys
import numpy as np
from PIL import Image

HERE = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/../..")
N = 64


def worley(cells, rng):
    """1 at scattered points, falling to 0 between them; wraps around."""
    pts = rng.random((cells,) * 3 + (3,)); g = (np.arange(N) + .5) / N * cells
    z, y, x = np.meshgrid(g, g, g, indexing="ij"); p = np.stack([z, y, x], -1); c = np.floor(p).astype(int); best = np.full((N,) * 3, 9.0)
    for dz in (-1, 0, 1):
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                q = c + [dz, dy, dx]; f = pts[q[..., 0] % cells, q[..., 1] % cells, q[..., 2] % cells] + q
                best = np.minimum(best, ((f - p) ** 2).sum(-1))
    return np.clip(1 - np.sqrt(best), 0, 1)


def perlin(cells, rng):
    a = rng.normal(size=(cells,) * 3 + (3,)); a /= np.linalg.norm(a, axis=-1, keepdims=True); g = (np.arange(N) + .5) / N * cells
    z, y, x = np.meshgrid(g, g, g, indexing="ij"); p = np.stack([z, y, x], -1); c = np.floor(p).astype(int); f = p - c; u = f ** 3 * (f * (f * 6 - 15) + 10); out = 0
    for i in (0, 1):
        for j in (0, 1):
            for k in (0, 1):
                g_ = a[(c[..., 0] + i) % cells, (c[..., 1] + j) % cells, (c[..., 2] + k) % cells]; d = (g_ * (f - [i, j, k])).sum(-1)
                out = out + d * np.where(i, u[..., 0], 1 - u[..., 0]) * np.where(j, u[..., 1], 1 - u[..., 1]) * np.where(k, u[..., 2], 1 - u[..., 2])
    return out


def clouds():
    rng = np.random.default_rng(4); unit = lambda a: (a - a.min()) / (a.max() - a.min())
    w = [worley(c, rng) for c in (4, 8, 16)]; fw = w[0] * .625 + w[1] * .25 + w[2] * .125
    p = unit(sum(perlin(c, rng) * k for c, k in ((4, 1), (8, .5), (16, .25), (32, .12))))
    shape = unit(p * .55 + p * fw * .45 + fw * .55)           # rounded heaps, joined up
    d = [worley(c, rng) for c in (8, 16, 32)]; wisps = unit(d[0] * .6 + d[1] * .28 + d[2] * .12)
    soft = unit(sum(perlin(c, rng) * k for c, k in ((2, 1), (4, .6), (8, .3))))
    # spread the values evenly, so a cover of 30% hides 30% of the sky
    rank = lambda a: (np.argsort(np.argsort(a.ravel())) / (a.size - 1)).reshape(a.shape)
    v = np.stack([rank(shape), wisps, rank(soft)], -1)
    sheet = np.concatenate([np.concatenate(list(v[r * 8:r * 8 + 8]), 1) for r in range(8)], 0)
    out = HERE + "/public/scene/sky"; os.makedirs(out, exist_ok=True)
    Image.fromarray((sheet * 255 + .5).astype(np.uint8)).save(out + "/clouds.webp", quality=93, method=6); print(sheet.shape, os.path.getsize(out + "/clouds.webp") // 1024, "KB")


def zones():
    deg = lambda s: (1 if s[0] == "+" else -1) * (int(s[1:-2]) + int(s[-2:]) / 60 if len(s) < 7 else int(s[1:-4]) + int(s[-4:-2]) / 60 + int(s[-2:]) / 3600)
    z = {}
    for line in open("/usr/share/zoneinfo/zone.tab"):
        if line.startswith("#"): continue
        _, c, name = line.rstrip("\n").split("\t")[:3]; a, b = re.match(r"([+-]\d+)([+-]\d+)", c).groups()
        lat = deg(a); lon = (1 if b[0] == "+" else -1) * (int(b[1:4]) + int(b[4:6]) / 60); z[name] = (round(lat, 1), round(lon, 1))
    link = dict(reversed(l.split()[1:3]) for l in open("/usr/share/zoneinfo/tzdata.zi") if l.startswith("L "))
    for old, new in link.items():
        seen = set()
        while new in link and new not in seen: seen.add(new); new = link[new]
        if new in z and old not in z and "/" in old and not old.startswith("Etc"): z[old] = z[new]
    body = "\n".join(f"{k} {v[0]:g} {v[1]:g}" for k, v in sorted(z.items()))
    open(HERE + "/lib/zones.ts", "w").write('/**\n * Latitude and longitude of the main city of every time zone, from the public\n * domain tz database. Made by 3d/tools/sky.py. Only the server loads this.\n */\nconst TABLE = `' + body + '`;\n\nexport const ZONES = new Map(\n  TABLE.split("\\n").map((line) => {\n    const [name, lat, lon] = line.split(" ");\n    return [name, { lat: Number(lat), lon: Number(lon) }] as const;\n  })\n);\n')
    print(len(z), "zones", z["Asia/Shanghai"], z["America/Toronto"], z.get("Asia/Calcutta"), z["Asia/Tehran"])


if __name__ == "__main__":
    for k in sys.argv[1:] or ["clouds", "zones"]: globals()[k]()
