"""Makes the room's own textures: oak, linen, knit, tweed, the rug and two prints.

    blender.nosync/bin/python tools/fabric.py

Every one is drawn from noise, so nothing has to be downloaded. Each lands in
downloads.nosync/textures/<name>/ as diff.jpg, arm.jpg (ambient, roughness,
metal) and nor.jpg (OpenGL normals), the way room.material reads them. All but
the rug and the prints repeat without a seam.
"""
import os

import numpy as np
from PIL import Image

HERE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
OUT = HERE + "/downloads.nosync/textures"


def noise(n, beta, rng, stretch=(1.0, 1.0), m=None):
    """Tileable fractal noise from filtered white noise, scaled to about -1..1."""
    m = m or n
    f = np.fft.fft2(rng.standard_normal((m, n)))
    fx = np.fft.fftfreq(n)[None, :] * stretch[0]
    fy = np.fft.fftfreq(m)[:, None] * stretch[1]
    r = np.sqrt(fx * fx + fy * fy)
    r[0, 0] = 1
    f *= r ** (-beta / 2)
    f[0, 0] = 0
    out = np.real(np.fft.ifft2(f))
    return out / (3 * out.std())


def normals(h, strength):
    """OpenGL normal map from a height field (wrapping at the edges)."""
    dx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 0.5 * strength
    dy = (np.roll(h, 1, 0) - np.roll(h, -1, 0)) * 0.5 * strength  # image rows run down, green points up
    n = np.dstack([-dx, -dy, np.ones_like(h)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    return n * 0.5 + 0.5


def save(name, diff, rough, height, strength, ao=None):
    d = f"{OUT}/{name}"
    os.makedirs(d, exist_ok=True)
    srgb = lambda a: (np.clip(a, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(srgb(diff)).save(f"{d}/diff.jpg", quality=92)
    ao = np.ones_like(rough) if ao is None else ao
    Image.fromarray(srgb(np.dstack([ao, rough, np.zeros_like(rough)]))).save(f"{d}/arm.jpg", quality=92)
    Image.fromarray(srgb(normals(height, strength))).save(f"{d}/nor.jpg", quality=94)
    print(name, diff.shape)


def mixc(a, b, k):
    return np.asarray(a)[None, None, :] * (1 - k[..., None]) + np.asarray(b)[None, None, :] * k[..., None]


# ------------------------------------------------------------------------ oak
def oak(name, planks, seed, light=(0.72, 0.55, 0.38), dark=(0.47, 0.32, 0.19), n=2048):
    """Oak with straight grain. With `planks` it is a floor of that many boards across one tile."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n] / n
    fields = [noise(n, 1.9, rng, (1, 26)) for _ in range(3)]  # long streaks along the board
    pores = [noise(n, 0.6, rng, (1, 9)) for _ in range(2)]
    figure = noise(n, 2.6, rng, (1, 4))  # the slow sway of the grain
    tone = np.ones((n, n)); hue = np.zeros((n, n)); groove = np.zeros((n, n)); pick = np.zeros((n, n), int); roll = np.zeros((n, n), int)
    if planks:
        w = n / planks
        col = np.floor(x * n / w).astype(int)
        for c in range(planks):
            # boards of random length, each its own piece of wood
            start = rng.uniform(0, 1); cuts = [start]
            while cuts[-1] < start + 1:
                cuts.append(cuts[-1] + rng.uniform(0.32, 0.72))
            cuts = np.array(cuts)
            inside = col == c
            yy = (y[inside] - start) % 1 + start
            piece = np.searchsorted(cuts, yy) - 1
            tone[inside] = rng.uniform(0.82, 1.12, len(cuts))[piece]
            hue[inside] = rng.uniform(-1, 1, len(cuts))[piece]
            pick[inside] = rng.integers(0, 3, len(cuts))[piece]
            roll[inside] = rng.integers(0, n, len(cuts))[piece]
            # where two boards meet end to end
            end = np.min(np.abs(yy[:, None] - cuts[None, :]), axis=1) * n
            groove[inside] = np.maximum(groove[inside], np.clip(1.6 - end, 0, 1))
        side = np.abs(((x * n) % w) - w / 2)
        groove = np.maximum(groove, np.clip(1.6 - (w / 2 - side), 0, 1))
    grain = np.zeros((n, n)); pore = np.zeros((n, n))
    for i in range(3):
        m = pick == i
        grain[m] = np.roll(fields[i], 0, 0)[(np.arange(n)[:, None] + roll) % n, np.arange(n)[None, :]][m]
        pore[m] = pores[i % 2][(np.arange(n)[:, None] + roll * 3) % n, np.arange(n)[None, :]][m]
    sway = np.sin((x * 40 + figure * 1.8 + grain * 0.6) * np.pi * 2)
    k = np.clip(0.5 + 0.38 * grain + 0.12 * sway, 0, 1)
    c = mixc(light, dark, k) * tone[..., None]
    c *= 1 + 0.05 * hue[..., None] * np.array([1, 0.4, -0.6])[None, None, :]
    specks = np.clip((pore - 0.55) * 3, 0, 1)
    c *= (1 - 0.35 * specks)[..., None]
    c *= (1 - 0.55 * groove)[..., None]
    rough = np.clip(0.44 + 0.10 * specks + 0.05 * grain + 0.3 * groove, 0, 1)
    height = 0.6 * grain + 0.25 * sway - 3.0 * groove - 0.6 * specks
    save(name, c, rough, height, 1.2, ao=1 - 0.4 * groove)


# --------------------------------------------------------------------- linen
def weave(name, threads, seed, n=1024, slub=0.3, twill=False):
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n] / n
    u, v = x * threads, y * threads
    thick_u = 1 + slub * noise(n, 1.4, rng, (40, 1))  # a warp thread swells and thins along its length
    thick_v = 1 + slub * noise(n, 1.4, rng, (1, 40))
    prof = lambda t, k: np.clip(np.sin(np.pi * (t % 1)) * k, 0, 1.2) ** 0.6
    s = np.sin(np.pi * (u + (v if twill else 0) + 0.5)) * np.sin(np.pi * (v + 0.5)) if not twill else np.sin(np.pi * (u + v) / 1.5)
    warp = prof(u, thick_u) * (0.55 + 0.45 * s)
    weft = prof(v, thick_v) * (0.55 - 0.45 * s)
    h = np.maximum(warp, weft)
    fuzz = noise(n, 0.4, rng)
    tone = 0.9 + 0.1 * h + 0.05 * noise(n, 1.0, rng, (30, 1)) + 0.05 * noise(n, 1.0, rng, (1, 30)) + 0.03 * fuzz
    c = np.dstack([tone] * 3)
    save(name, c, np.clip(0.86 - 0.08 * h + 0.04 * fuzz, 0, 1), h + 0.15 * fuzz, 2.2, ao=0.75 + 0.25 * h)


def tweed(name, seed, n=1024, cells=150):
    """A heathered twill for upholstery: two colours of yarn, one darker than the other."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n] / n
    u, v = x * cells, y * cells
    d = (np.floor(u) + np.floor(v)) % 4
    over = (d < 2).astype(float)
    prof = lambda t: np.sin(np.pi * (t % 1)) ** 0.7
    h = np.where(over > 0.5, prof(u + v * 0.25), prof(v + u * 0.25)) * (0.8 + 0.2 * noise(n, 1.2, rng))
    flecks = np.clip((noise(n, 0.2, rng) - 0.35) * 3, 0, 1)
    tone = 0.84 + 0.16 * h - 0.18 * flecks + 0.05 * noise(n, 1.6, rng, (12, 1))
    save(name, np.dstack([tone] * 3), np.clip(0.9 - 0.05 * h, 0, 1), h - 0.3 * flecks, 2.0, ao=0.7 + 0.3 * h)


# ---------------------------------------------------------------------- knit
def knit(name, seed, n=1024, across=24):
    """Chunky stockinette: columns of leaning loops, each V a stitch."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:n] / n
    u, v = x * across, y * across * 1.25
    fu, fv = u % 1, v % 1
    h = np.zeros((n, n))
    for cx, lean in ((0.28, 0.5), (0.72, -0.5)):
        for dy in (-1, 0, 1):
            px, py = fu - cx, fv - 0.5 - dy * 0.0 + (dy * 1.0)
            a, b = px + lean * py * 0.55, py
            r = (a / 0.21) ** 2 + (b / 0.62) ** 2
            h = np.maximum(h, np.sqrt(np.clip(1 - r, 0, 1)))
    fibre = noise(n, 0.5, rng, (1, 3))
    h = h * (0.9 + 0.1 * noise(n, 1.5, rng)) + 0.08 * fibre
    tone = 0.62 + 0.38 * np.clip(h, 0, None) ** 0.8 + 0.04 * noise(n, 1.2, rng)
    save(name, np.dstack([tone] * 3), np.clip(0.95 - 0.05 * h, 0, 1), h * 1.4, 3.0, ao=0.45 + 0.55 * h)


# ----------------------------------------------------------------------- rug
def rug(name, seed, w=1536, n=2048):
    """Wool, cream, with a hand-drawn diamond lattice and a border. One image covers the whole rug."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:n, 0:w].astype(float)
    mx, my = x / w * 2.1, y / n * 2.8  # metres
    wob = noise(max(w, n), 2.4, rng)[:n, :w] * 0.035
    a, b = (mx + my + wob) / 0.36, (mx - my + wob * 0.7) / 0.36
    line = lambda t: np.clip(1 - np.abs((t % 1) - 0.5) / 0.032, 0, 1)
    lattice = np.maximum(line(a), line(b))
    edge = np.minimum.reduce([mx, 2.1 - mx, my, 2.8 - my])
    border = ((edge > 0.09) & (edge < 0.115)) | ((edge > 0.14) & (edge < 0.152))
    pattern = np.where(edge < 0.18, border.astype(float), lattice)
    pile = noise(max(w, n), 0.3, rng)[:n, :w]
    heather = noise(max(w, n), 1.3, rng)[:n, :w]
    cream = np.array([0.80, 0.76, 0.68]); ink = np.array([0.16, 0.15, 0.14])
    c = mixc(cream, ink, np.clip(pattern * (0.92 + 0.08 * pile), 0, 1)) * (0.94 + 0.05 * heather + 0.04 * pile)[..., None]
    h = 0.5 * pile + 0.2 * heather - 0.25 * pattern
    d = f"{OUT}/{name}"; os.makedirs(d, exist_ok=True)
    srgb = lambda q: (np.clip(q, 0, 1) * 255 + 0.5).astype(np.uint8)
    Image.fromarray(srgb(c)).save(f"{d}/diff.jpg", quality=92)
    Image.fromarray(srgb(np.dstack([0.8 + 0.2 * pile * 0.5 + 0.1, np.full(pile.shape, 0.96), np.zeros(pile.shape)]))).save(f"{d}/arm.jpg", quality=92)
    Image.fromarray(srgb(normals(h, 1.6))).save(f"{d}/nor.jpg", quality=94)
    print(name, c.shape)


# -------------------------------------------------------------------- prints
def hills(name, seed, w=1600, h=1120):
    """A screen print of hills at dusk: flat layers of ink, a sun, and the grain of the paper."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w] / h
    sky = mixc((0.93, 0.80, 0.62), (0.88, 0.58, 0.42), np.clip(y * 1.6, 0, 1))
    c = sky.copy()
    sun = np.hypot(x - 1.02, y - 0.36) < 0.12
    c[sun] = (0.86, 0.38, 0.22)
    inks = [(0.74, 0.47, 0.36), (0.53, 0.36, 0.33), (0.33, 0.27, 0.29), (0.18, 0.17, 0.21)]
    for i, ink in enumerate(inks):
        base = 0.42 + i * 0.14
        ridge = base + 0.06 * np.sin(x * (3 + i * 1.3) + i * 2.1) + 0.03 * np.sin(x * (9 + i * 2) + i)
        c[y > ridge] = ink
    paper = noise(max(w, h), 0.8, rng)[:h, :w]
    c = c * (0.95 + 0.05 * paper)[..., None] + 0.015
    # a white margin, as printed
    m = 0.05
    edge = (x < m) | (x > w / h - m) | (y < m) | (y > 1 - m)
    c[edge] = (0.93, 0.91, 0.87) * (0.97 + 0.03 * paper[edge])[:, None]
    d = f"{OUT}/{name}"; os.makedirs(d, exist_ok=True)
    Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f"{d}/diff.jpg", quality=92)
    print(name, c.shape)


def shapes(name, seed, w=1000, h=1300):
    """Three shapes on warm paper, in the manner of a mid-century poster."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:h, 0:w] / w
    c = np.zeros((h, w, 3)) + (0.92, 0.89, 0.82)
    circle = np.hypot(x - 0.42, y - 0.52) < 0.27
    c[circle] = (0.80, 0.52, 0.18)
    arch = (np.hypot(x - 0.62, y - 0.95) < 0.24) & (y < 0.95)
    c[arch] = (0.20, 0.30, 0.40)
    bar = (x > 0.18) & (x < 0.82) & (y > 0.98) & (y < 1.03)
    c[bar] = (0.15, 0.14, 0.13)
    half = (np.hypot(x - 0.30, y - 0.95) < 0.13) & (x < 0.30) & (y < 0.95)
    c[half] = (0.62, 0.22, 0.17)
    paper = noise(max(w, h), 0.7, rng)[:h, :w]
    c = c * (0.95 + 0.05 * paper)[..., None]
    d = f"{OUT}/{name}"; os.makedirs(d, exist_ok=True)
    Image.fromarray((np.clip(c, 0, 1) * 255 + 0.5).astype(np.uint8)).save(f"{d}/diff.jpg", quality=92)
    print(name, c.shape)


# ------------------------------------------------------------------- kitchen
def tiles(n, cols, rows, grout, bond=False):
    """Which tile each pixel is in, and how far it is from the tile's edge (in pixels)."""
    y, x = np.mgrid[0:n, 0:n].astype(float)
    th, tw = n / rows, n / cols
    row = np.floor(y / th).astype(int)
    xs = (x + (row % 2) * tw / 2 if bond else x) % n
    col = np.floor(xs / tw).astype(int)
    edge = np.minimum.reduce([xs - col * tw, (col + 1) * tw - xs, y - row * th, (row + 1) * th - y]) - grout / 2
    return row * cols + col, edge


def tile_floor(name, seed, n=1024, across=3, grout=2.6):
    """Large honed stone tiles, light grey, in a grid of across x across, with soft grey grout."""
    rng = np.random.default_rng(seed)
    which, edge = tiles(n, across, across, grout)
    count = across * across
    mottle = [noise(n, 2.2, rng) for _ in range(3)]
    fine = noise(n, 0.5, rng)
    veins = [np.abs(noise(n, 2.6, rng, (1, 2.5))) for _ in range(2)]
    pick = rng.integers(0, 3, count)[which]; turn = rng.integers(0, n, count)[which]
    idx = (np.arange(n)[:, None] + turn) % n, (np.arange(n)[None, :] + turn * 3) % n
    m = np.choose(pick, [f[idx] for f in mottle])
    v = np.choose(pick % 2, [f[idx] for f in veins])
    vein = np.clip(1 - v / 0.035, 0, 1) ** 2 * (rng.uniform(0.2, 1.0, count)[which])
    tone = rng.uniform(0.95, 1.04, count)[which] * (1 + 0.035 * m + 0.02 * fine) - 0.05 * vein
    warm = rng.uniform(-1, 1, count)[which]
    c = np.dstack([tone * (0.635 + 0.006 * warm), tone * 0.625, tone * (0.60 - 0.006 * warm)])
    face = np.clip(edge / 2.2, 0, 1)  # 0 in the grout, 1 on the tile, a soft arris between
    c = c * face[..., None] + np.array([0.44, 0.43, 0.41])[None, None, :] * (1 - face[..., None]) * (1 + 0.04 * fine[..., None])
    rough = np.clip(0.50 + 0.06 * m + 0.03 * fine, 0, 1) * face + 0.88 * (1 - face)
    height = face * 1.4 + 0.05 * m + 0.03 * fine
    save(name, c, rough, height, 1.6, ao=0.72 + 0.28 * face)


def tile_wall(name, seed, n=1024, cols=4, rows=8, grout=3.2):
    """Glazed cream subway tiles in a brick bond, a little uneven, as hand-made ones are."""
    rng = np.random.default_rng(seed)
    which, edge = tiles(n, cols, rows, grout, bond=True)
    count = cols * rows + rows
    which = which % count
    wave = noise(n, 2.4, rng); fine = noise(n, 0.8, rng)
    tone = rng.uniform(0.95, 1.03, count)[which]
    pillow = np.clip(edge / 7.0, 0, 1) ** 0.6  # the glaze rounds over each edge
    pool = (1 - np.clip(edge / 10.0, 0, 1)) * (edge > 0)  # and gathers, a shade deeper, near it
    hue = rng.uniform(-1, 1, count)[which]
    base = np.dstack([0.90 + 0.01 * hue, np.full_like(hue, 0.885), 0.84 - 0.012 * hue]) * (tone * (1 + 0.025 * wave))[..., None]
    base *= (1 - 0.07 * pool)[..., None]
    face = np.clip(edge / 1.2, 0, 1)
    c = base * face[..., None] + np.array([0.74, 0.73, 0.70])[None, None, :] * (1 - face[..., None])
    rough = np.clip(0.16 + 0.05 * fine, 0, 1) * face + 0.85 * (1 - face)
    height = pillow * 1.2 + 0.08 * wave * face
    save(name, c, rough, height, 1.6, ao=0.75 + 0.25 * face)


def quartz(name, seed, n=1024):
    """A pale engineered stone: a fine grain of flecks and the faintest cloud."""
    rng = np.random.default_rng(seed)
    cloud = noise(n, 2.4, rng); grain = noise(n, 0.15, rng); mid = noise(n, 1.0, rng)
    flecks = np.clip((grain - 0.62) * 4, 0, 1)
    light = np.clip((-grain - 0.70) * 4, 0, 1)
    tone = 0.905 + 0.012 * cloud + 0.006 * mid - 0.22 * flecks + 0.03 * light
    c = np.dstack([tone * 1.0, tone * 0.99, tone * 0.955])
    save(name, c, np.clip(0.2 + 0.03 * mid + 0.1 * flecks, 0, 1), 0.2 * mid + 0.2 * flecks, 0.4)


JOBS = dict(
    oak_floor=lambda: oak("oak_floor", 10, 1),
    oak_wood=lambda: oak("oak_wood", 0, 2, light=(0.70, 0.53, 0.36), dark=(0.50, 0.35, 0.22)),
    linen_weave=lambda: weave("linen_weave", 140, 3),
    tweed=lambda: tweed("tweed", 4),
    knit_chunky=lambda: knit("knit_chunky", 5),
    rug_berber=lambda: rug("rug_berber", 6),
    print_hills=lambda: hills("print_hills", 7),
    print_shapes=lambda: shapes("print_shapes", 8),
    tile_floor=lambda: tile_floor("tile_floor", 9),
    tile_wall=lambda: tile_wall("tile_wall", 10),
    quartz=lambda: quartz("quartz", 11),
)


if __name__ == "__main__":
    import sys
    # fabric.py                  everything
    # fabric.py tile_floor ...   only these
    for job in sys.argv[1:] or list(JOBS):
        JOBS[job]()
