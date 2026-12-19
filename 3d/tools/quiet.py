"""Take the grain and the stray bright specks out of the baked light, after room_bake.py.

    blender.nosync/bin/python tools/quiet.py [state ...] [atlas ...]
    (default: every state in every atlas, which is what to run after a bake; `quiet.py lamp house`
    for one. It always starts from the bake's own numbers, so running it again changes nothing.)

Most of the light in the room arrives by bouncing. A bake of a few hundred
samples leaves single texels where a bounce got lucky, many times too bright,
and a smoothing that respects edges takes each of them for an edge and keeps
it: on the floor, the armchair and the dark window frame they were soft bright
dots. So, on each island of the map by itself:

 1. despeckle: a texel far above its own surroundings (the middle and the upper
    quarter of what lies within 2 and 4 texels) comes down to what they allow,
    three times over, so that small clusters go as well;
 2. settle: the grain is averaged away over ever wider steps, only between
    texels as bright as each other give or take the grain measured there.
    Shadow edges stay. (The sunbeam itself is not in these maps at all.)
 3. margin: the island's light is carried a few texels past its edge.

A wall built from several pieces is cleaned as one, so no line shows where they
meet. A few flat painted things are seen from a hand's length away (the kitchen
door, as you open it): their light is smoothed further, since paint on a flat
panel has no detail of its own for the noise to hide in. On them and on the
walls around them the light keeps one tint: a tint that drifts across a flat
white surface comes out of the picture compression as coloured squares.

The window sill's picture is cleaned here too (window_sill below).

Each map's count of specks left (texels a tenth above their surroundings, as
they will be shown) is printed before and after.
"""
import gzip, json, os, sys

import numpy as np

ATLASES = ("shell", "things", "room", "house")
args = sys.argv[1:]
sys.argv = sys.argv[:1]
states = [a for a in args if a not in ATLASES] or ["sky", "sun", "lamp", "screen"]
atlases = [a for a in args if a in ATLASES] or list(ATLASES)
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import room_bake as rb


def faces(info, atlas):
    """Every mesh of an atlas: object, material, where its corners lie on the map (0 to 1, from the bottom) and in
    the room, and the three corners of each triangle."""
    bin_ = {}
    for m in info["meshes"]:
        if m.get("atlas") != atlas or "uv1" not in m:
            continue
        f = {"room": "room.bin", "house": "house.bin"}.get(m.get("file"), "desk.bin")
        if f not in bin_:
            bin_[f] = gzip.decompress(open(f"{rb.WEB}/{f}", "rb").read())
        read = lambda kind, span, n: np.frombuffer(bin_[f], kind, span[1], span[0]).reshape(-1, n)
        uv = read(np.uint16, m["uv1"], 2) / 65535.0
        idx = read(np.uint32 if m.get("wide") else np.uint16, m["index"], 3).astype(np.int64)
        yield m["object"], m["material"], uv, read(np.float32, m["position"], 3), idx


def fill(tri, shape):
    """The texels a triangle covers (their middles in it), as rows and columns."""
    h, w = shape
    x0, y0 = np.maximum(np.floor(tri.min(0)).astype(int), 0)
    x1, y1 = np.minimum(np.ceil(tri.max(0)).astype(int) + 1, (w, h))
    if x1 <= x0 or y1 <= y0:
        return None
    ys, xs = np.mgrid[y0:y1, x0:x1]
    a, b, c = tri
    d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(d) < 1e-12:
        return None
    l1 = ((b[1] - c[1]) * (xs + 0.5 - c[0]) + (c[0] - b[0]) * (ys + 0.5 - c[1])) / d
    l2 = ((c[1] - a[1]) * (xs + 0.5 - c[0]) + (a[0] - c[0]) * (ys + 0.5 - c[1])) / d
    inside = (l1 >= -1e-4) & (l2 >= -1e-4) & (1 - l1 - l2 >= -1e-4)
    return ys[inside], xs[inside]


def islands(info, atlas, shape):
    """Which island each texel belongs to: 0 none, then 1, 2, 3 ... Faces that share an edge on the map are one."""
    out = np.zeros(shape, np.int32)
    count = 0
    for _, _, uv, _, idx in faces(info, atlas):
        q, inv = np.unique(np.round(uv * 65535).astype(np.int64), axis=0, return_inverse=True)
        tri = inv.ravel()[idx]
        at = np.arange(len(q))
        while True:
            low = at[tri].min(1)
            new = at.copy()
            np.minimum.at(new, tri.ravel(), np.repeat(low, 3))
            new = new[new]
            if (new == at).all():
                break
            at = new
        names, which = np.unique(at[tri[:, 0]], return_inverse=True)
        for t, k in zip(uv[idx] * [shape[1], shape[0]], which):
            got = fill(t, shape)
            if got:
                out[got] = count + 1 + k
        count += len(names)
    return out


LUMA = np.array([0.2126, 0.7152, 0.0722], np.float32)


class Map:
    """The texels of an atlas that show, in one long list, and how to find their neighbours in the same island."""

    def __init__(self, label):
        self.shape = label.shape
        self.label = np.pad(label, 24).ravel()  # (a rim of nothing, so that no neighbour is off the map)
        self.wide = label.shape[1] + 48
        self.at = np.flatnonzero(self.label)
        self.own = self.label[self.at]
        self.back = np.zeros(self.label.size, np.int32)  # from a place on the map to its number in the list
        self.back[self.at] = np.arange(len(self.at))

    def take(self, picture):
        """A picture's texels in the list's order."""
        return picture.reshape(-1, *picture.shape[2:])[self.flat()]

    def flat(self):
        ys, xs = np.divmod(self.at, self.wide)
        return (ys - 24) * self.shape[1] + xs - 24

    def put(self, values):
        out = np.zeros((self.shape[0] * self.shape[1], *values.shape[1:]), np.float32)
        out[self.flat()] = values
        return out.reshape(*self.shape, *values.shape[1:])

    def near(self, dy, dx, part=slice(None)):
        """For each texel the number of the one this far off, and whether that is in the same island."""
        there = self.at[part] + dy * self.wide + dx
        return self.back[there], self.label[there] == self.own[part]

    def round_about(self, values, part, r, step=1):
        """The values round each texel, sorted, the island's own only (the rest infinite), and how many there are."""
        got = np.empty((len(self.at[part]), (2 * r + 1) ** 2), np.float32)
        for i, (dy, dx) in enumerate((dy * step, dx * step) for dy in range(-r, r + 1) for dx in range(-r, r + 1)):
            there, same = self.near(dy, dx, part)
            got[:, i] = np.where(same, values[there], np.inf)
        got.sort(1)
        return got, np.isfinite(got).sum(1)

    def parts(self, size=150000):
        return [slice(i, i + size) for i in range(0, len(self.at), size)]


def rank(got, n, share):
    return np.take_along_axis(got, np.minimum((n * share).astype(int), np.maximum(n - 1, 0))[:, None], 1)[:, 0]


def level(light, m, faint):
    """How bright it is round each texel however few of them caught any light: the middle one of nine averages,
    so that no single lucky texel decides it. For the laptop's faint glow, which hardly any sample found, also the
    middle one of nine averages three times as wide."""
    def average(a, step):
        total, n = np.zeros_like(a), np.zeros_like(a)
        reach = range(-2, 3) if step == 1 else range(-1, 2)
        for dy in reach:
            for dx in reach:
                there, same = m.near(dy * step, dx * step)
                total += a[there] * same
                n += same
        return total / n

    def middle(a, step):
        out = np.empty_like(a)
        for part in m.parts():
            got, many = m.round_about(a, part, 1, step)
            out[part] = rank(got, many, 0.5)
        return out

    near = average(light, 1)
    usual = middle(near, 5)
    return np.maximum(usual, 0.9 * middle(average(near, 5), 15)) if faint else usual


def despeckle(rgb, m, faint=False, rounds=3):
    """Bring down every texel that is far above what its own island looks like round about, near and wide.
    Also says how strong the grain is, texel by texel, where the light is so thin that most texels caught none,
    and how bright it is there all the same."""
    rgb = rgb.copy()
    grain, thin = np.zeros(len(rgb), np.float32), np.zeros(len(rgb), np.float32)
    usual = level(rgb @ LUMA, m, faint)
    for turn in range(rounds):
        light = rgb @ LUMA
        for part in m.parts():
            top = np.full(len(light[part]), np.inf, np.float32)
            for step in (1, 2):
                got, n = m.round_about(light, part, 2, step)
                mid, high = rank(got, n, 0.5), rank(got, n, 0.78)
                # where most texels caught nothing at all, the few that did are the light there, not specks
                share = mid / np.maximum(usual[part], 1e-12)
                sparse = np.clip(1.6 - 2.4 * share if faint else 1.4 - 6 * share, 0, 1)
                allowed = mid + 3.0 * (high - mid) + 0.04 * mid + 10 * sparse * usual[part] + 1e-7
                top = np.where(n >= 8, np.minimum(top, allowed), top)
                if step == 2 and turn == rounds - 1:
                    seen = np.where(np.isfinite(got), np.minimum(got, allowed[:, None]), 0)
                    mean = seen.sum(1) / n
                    spread = np.sqrt(np.maximum((seen ** 2).sum(1) / n - mean ** 2, 0))
                    thin[part] = sparse
                    grain[part] = (1 - sparse) * (rank(got, n, 0.75) - rank(got, n, 0.25)) / 1.35 + sparse * spread
            rgb[part] *= np.minimum(1, top / np.maximum(light[part], 1e-12))[:, None]
    return rgb, grain, thin, usual


def settle(rgb, m, grain, thin, usual, steps=(1, 2, 4, 8, 12)):
    """Average the grain away, wider each time, over the island and over what is as bright as here give or take
    the grain: so the edge of a shadow stays, and the light inside it and outside it comes out smooth.
    Where the light is thin, single texels say nothing: there likeness is judged by the light round about."""
    kernel = np.array([1, 4, 6, 4, 1], np.float32) / 16
    noise = grain

    def soft(a):  # a little blur inside the island, to judge likeness by
        s, t = np.zeros_like(a), np.zeros_like(a)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                there, same = m.near(dy, dx)
                k = same * np.float32(0.5 ** (abs(dy) + abs(dx)))
                s += a[there] * k
                t += k
        return s / t

    for i, step in enumerate(steps):
        light = (1 - thin) * soft(rgb @ LUMA) + thin * usual
        width = (1 - thin) * 2.2 * soft(noise) * (0.5 if i == 0 else 1.0) + thin * 0.9 * usual + (0.02 if i < 2 else 0.06) * light + 1e-7
        acc, total, spread = np.zeros_like(rgb), np.zeros_like(light), np.zeros_like(light)
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                there, same = m.near(dy * step, dx * step)
                d = (light[there] - light) / width
                k = (same * kernel[dy + 2] * kernel[dx + 2] * np.exp(-0.5 * d * d)).astype(np.float32)
                acc += rgb[there] * k[:, None]
                spread += (noise[there] * k) ** 2
                total += k
        rgb = acc / total[:, None]
        noise = np.sqrt(spread) / total
    # (the last steps between like and not quite like, rounded off)
    light = rgb @ LUMA
    acc, total = np.zeros_like(rgb), np.zeros_like(light)
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            there, same = m.near(dy, dx)
            d = (light[there] - light) / (0.15 * light + 1e-7)
            k = (same * np.exp(-0.5 * d * d)).astype(np.float32)
            acc += rgb[there] * k[:, None]
            total += k
    return acc / total[:, None]


def margin(rgb, label, wide=6):
    """Carry each island's light a few texels past its edge, where the page's smoothing between texels reads."""
    rgb = np.where(label[..., None] > 0, rgb, 0).astype(np.float32)
    have = label > 0
    for _ in range(wide):
        acc, n = np.zeros_like(rgb), np.zeros(have.shape, np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                k = np.roll(have, (dy, dx), (0, 1)).astype(np.float32)
                acc += np.roll(rgb, (dy, dx), (0, 1)) * k[..., None]
                n += k
        new = ~have & (n > 0)
        rgb[new] = acc[new] / n[new][:, None]
        have |= new
    return np.dstack([rgb, have.astype(np.float32)])


# a finer picture for the room's big plain walls; the laptop's glow hardly reaches them
QUALITY = {"room": 92, "room-screen": 60}
# how much of a map may clip, so that its darks keep enough steps of grey: in the room the insides of the lamps'
# shades, in the kitchen its bulbs
KEPT = {"room": 99.0, "room-lamp": 98.3, "house": 99.0}
# flat panels to smooth further, by atlas: (object, material)
SMOOTH = {"house": [("doorleaf", "doorpaint")]}
# flat painted surfaces seen up close, whose light keeps one tint (each group its own)
TINT = {
    "house": [[("doorleaf", "doorpaint")], [("kframe", "trim")], [("kwall", "wallpaint")]],
    "room": [[("back", "wallpaint"), ("back.001", "wallpaint"), ("back.002", "wallpaint")], [("doortrim", "trim")]],
}
# one wall in several pieces: their objects, the axis the wall faces along (x, y, z) and which way
WALLS = {"room": [(("back", "back.001", "back.002"), 2, -1)], "shell": [(("wall", "wall.001", "wall.002", "wall.003"), 2, 1)]}


def panel_mask(info, atlas, shape, wanted):
    """The texels of the listed objects' islands in an atlas."""
    mask = np.zeros(shape, bool)
    for name, material, uv, _, idx in faces(info, atlas):
        if (name, material) in wanted:
            for tri in uv[idx] * [shape[1], shape[0]]:
                got = fill(tri, shape)
                if got:
                    mask[got] = True
    return mask


def one_wall(px, label, info, atlas):
    """Light across a wall made of several pieces, put together in the room's own measure, softened by a texel
    and laid back on each piece, margins and all: it runs on across the joins."""
    h, w = label.shape
    for names, axis, way in WALLS.get(atlas, []):
        u, v = [k for k in (0, 1, 2) if k != axis]
        pieces = {}
        for name, _, uv, pos, idx in faces(info, atlas):
            if name not in names:
                continue
            for t in idx:
                p = pos[t]
                n = np.cross(p[1] - p[0], p[2] - p[0])
                if n[axis] * way <= 0.9 * np.linalg.norm(n) or np.linalg.norm(n) < 1e-9:
                    continue
                q = uv[t] * [w, h]
                got = fill(q, label.shape)
                if not got or not len(got[0]):
                    continue
                # from the map to the wall: the same for both triangles of a piece
                turn = np.linalg.solve(np.c_[q, np.ones(3)], p[:, [u, v]])
                island = label[got[0][0], got[1][0]]
                box = pieces.setdefault(island, [turn, np.inf, np.inf, -np.inf, -np.inf])
                box[1:] = min(box[1], q[:, 0].min()), min(box[2], q[:, 1].min()), max(box[3], q[:, 0].max()), max(box[4], q[:, 1].max())
        if len(pieces) < 2:
            continue
        pitch = max(np.abs(b[0][:2]).max() for b in pieces.values())  # metres per texel
        spots = {}
        for island, (turn, x0, y0, x1, y1) in pieces.items():
            ys, xs = np.mgrid[max(0, int(y0) - 5):min(h, int(y1) + 6), max(0, int(x0) - 5):min(w, int(x1) + 6)]
            mine = label[ys, xs]
            ok = (mine == island) | (mine == 0)
            ys, xs = ys[ok], xs[ok]
            spots[island] = ys, xs, np.c_[xs + 0.5, ys + 0.5, np.ones(len(xs))] @ turn / pitch, label[ys, xs] == island
        low = np.min([s[2].min(0) for s in spots.values()], 0) - 3
        size = np.ceil(np.max([s[2].max(0) for s in spots.values()], 0) - low).astype(int) + 4
        sheet, n = np.zeros((*size, 3)), np.zeros(size)
        for ys, xs, at, real in spots.values():
            g = (at[real] - low)
            i = np.floor(g).astype(int)
            f = g - i
            for a in (0, 1):
                for b in (0, 1):
                    k = np.abs(1 - a - f[:, 0]) * np.abs(1 - b - f[:, 1])
                    np.add.at(sheet, (i[:, 0] + a, i[:, 1] + b), px[ys[real], xs[real], :3] * k[:, None])
                    np.add.at(n, (i[:, 0] + a, i[:, 1] + b), k)
        for axis_ in (0, 1):
            sheet, n = [sum(np.roll(x, r, axis_) * k for r, k in ((-1, 0.25), (0, 0.5), (1, 0.25))) for x in (sheet, n)]
        # (past the wall's own edge, the light of its edge)
        for _ in range(7):
            empty = n < 0.05
            near = sum(np.roll(np.where(empty[..., None], 0, sheet / np.maximum(n, 1e-6)[..., None]), r, (0, 1)) for r in ((0, 1), (0, -1), (1, 0), (-1, 0)))
            many = sum(np.roll(~empty, r, (0, 1)).astype(float) for r in ((0, 1), (0, -1), (1, 0), (-1, 0)))
            new = empty & (many > 0)
            sheet[new], n[new] = near[new] / many[new][:, None], 1
        sheet = sheet / np.maximum(n, 1e-6)[..., None]
        for ys, xs, at, _ in spots.values():
            g = at - low
            i = np.floor(g).astype(int)
            f = g - i
            px[ys, xs, :3] = sum(sheet[i[:, 0] + a, i[:, 1] + b] * (np.abs(1 - a - f[:, 0]) * np.abs(1 - b - f[:, 1]))[:, None] for a in (0, 1) for b in (0, 1))
            px[ys, xs, 3] = 1
    return px


def smooth(rgb, mask, passes=6):
    """A wide blur inside the mask, only from texels inside it."""
    if not mask.any():
        return rgb
    out, m = rgb.copy(), mask.astype(np.float32)
    for _ in range(passes):
        acc = np.zeros_like(out)
        wsum = np.zeros(m.shape, np.float32)
        for dy in range(-2, 3):
            for dx in range(-2, 3):
                acc += np.roll(out * m[..., None], (dy, dx), (0, 1))
                wsum += np.roll(m, (dy, dx), (0, 1))
        out = np.where(mask[..., None], acc / np.maximum(wsum, 1e-6)[..., None], out)
    return out


def one_tint(px, info, atlas, label):
    """Each listed group's light in a single tint: its brightness stays, its colour is the group's average."""
    for group in TINT.get(atlas, []):
        m = panel_mask(info, atlas, label.shape, group)
        if not m.any() or px[..., :3][m].max() <= 1e-8:
            continue
        mean = px[..., :3][m].mean(0)
        px[..., :3][m] = (px[..., :3][m] @ LUMA)[:, None] * (mean / max(float(mean @ LUMA), 1e-8))[None, :]
    return px


def specks(rgb, m, peak):
    """How many texels stand out as dots, as the page will show them: brighter than what is round about, and than
    what lies either side of them whichever way you look (along an edge one way would be as bright)."""
    shown = np.clip(rgb @ LUMA / peak, 0, 1) ** (1 / 2.2) * 255
    dot = np.ones(len(shown), bool)
    for dy, dx in ((0, 3), (3, 0), (2, 2), (2, -2)):
        for way in (1, -1):
            there, same = m.near(dy * way, dx * way)
            dot &= ~same | (shown > shown[there] * 1.08 + 3)
    count = 0
    for part in m.parts():
        got, n = m.round_about(shown, part, 3)
        count += int((dot[part] & (shown[part] > rank(got, n, 0.5) * 1.1 + 4) & (n > 20)).sum())
    return count


def kitchen_light(info):
    """The kitchen's light where the mug is put down on the worktop, per state, as the page reads it:
    the mug's own light was baked at the desk, so there it is lit with this instead."""
    from PIL import Image
    spot = np.array(info["kitchen"]["cup"], float)
    bin_ = gzip.decompress(open(f"{rb.WEB}/house.bin", "rb").read())
    out = {}
    for st in ("sky", "lamp"):
        img = np.asarray(Image.open(f"{rb.WEB}/light-house-{st}.webp").convert("RGB")).astype(np.float64) / 255
        h, w = img.shape[:2]
        peak = info["light"][f"house-{st}"]
        acc, n = np.zeros(3), 0
        for m in info["meshes"]:
            if m["object"] != "kworktop" or "uv1" not in m:
                continue
            pos = np.frombuffer(bin_, np.float32, m["position"][1], m["position"][0]).reshape(-1, 3)
            uv = np.frombuffer(bin_, np.uint16, m["uv1"][1], m["uv1"][0]).reshape(-1, 2) / 65535.0
            idx = np.frombuffer(bin_, np.uint32 if m.get("wide") else np.uint16, m["index"][1], m["index"][0]).reshape(-1, 3)
            for tri in idx:
                P, T = pos[tri], uv[tri] * [w, h]
                if np.linalg.norm(P.mean(0)[[0, 2]] - spot[[0, 2]]) > 0.6 or P[:, 1].min() < spot[1] - 0.02:
                    continue
                x0, y0 = np.floor(T.min(0)).astype(int)
                x1, y1 = np.ceil(T.max(0)).astype(int)
                xs, ys = np.meshgrid(np.arange(max(0, x0), min(w, x1 + 1)) + 0.5, np.arange(max(0, y0), min(h, y1 + 1)) + 0.5)
                a, b, c = T
                d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
                if abs(d) < 1e-12:
                    continue
                l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
                l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
                l3 = 1 - l1 - l2
                ok = (l1 >= 0) & (l2 >= 0) & (l3 >= 0)
                if not ok.any():
                    continue
                wp = l1[ok, None] * P[0] + l2[ok, None] * P[1] + l3[ok, None] * P[2]
                near = np.hypot(wp[:, 0] - spot[0], wp[:, 2] - spot[2]) < 0.12
                if not near.any():
                    continue
                rows = h - 1 - ys[ok][near].astype(int)  # the picture is stored top row first
                cols = xs[ok][near].astype(int)
                acc += (img[rows, cols] ** 2.2 * peak).sum(0)
                n += int(near.sum())
        out[st] = [round(float(v), 5) for v in (acc / max(n, 1))]
        print("kitchen light at the mug", st, out[st], n, "texels", flush=True)
    info["kitchen"]["light"] = out


def window_sill(info):
    """The sill's picture is a photograph of a mouldy wall; in this room it is a painted stone sill. Its grain and
    its hair cracks stay, the stains go. (From the photograph each time, like the light.)"""
    from PIL import Image, ImageFilter
    path = f"{rb.room.DL}/textures/concrete_wall_003/diff.jpg"
    if not os.path.exists(path):
        return
    grey = Image.open(path).convert("L").resize((1024, 1024), Image.LANCZOS)
    wide = np.asarray(Image.fromarray(np.tile(np.asarray(grey), (3, 3))).filter(ImageFilter.GaussianBlur(14)), np.float32)[1024:2048, 1024:2048]
    fine = np.clip(np.asarray(grey, np.float32) / np.maximum(wide, 1) - 1, -0.45, 0.12)
    tone = 1 + 0.26 * fine + 0.05 * (wide / wide.mean() - 1)
    out = np.clip(np.array([219, 213, 202]) * tone[..., None], 0, 255)
    Image.fromarray((out + 0.5).astype(np.uint8)).save(f"{rb.WEB}/{info['materials']['sill']['map']}", quality=84, method=6)


def main():
    info = json.load(open(rb.WEB + "/desk.json"))
    for nm in atlases:
        label = None
        for st in states:
            if not os.path.exists(f"{rb.WORK}/{nm}-{st}.npy"):
                continue
            raw = np.load(f"{rb.WORK}/{nm}-{st}.npy").astype(np.float32)[..., :3]
            if label is None:
                label = islands(info, nm, raw.shape[:2])
                m = Map(label)
                soft = panel_mask(info, nm, label.shape, SMOOTH.get(nm, []))
            before = m.take(raw)
            calm, *how = despeckle(before, m, st == "screen")
            rgb = smooth(m.put(settle(calm, m, *how)), soft)
            # the tint before the margins, so that they have it too
            px = margin(one_tint(rgb, info, nm, label), label)
            px = one_wall(px, label, info, nm)
            # (the door's blocks are dealt with in the page)
            path = f"{rb.WEB}/light-{nm}-{st}.webp"
            peak = info["light"][f"{nm}-{st}"] = rb.encode(px, path, quality=QUALITY.get(f"{nm}-{st}", QUALITY.get(nm, 88)), pct=KEPT.get(f"{nm}-{st}", KEPT.get(nm, 99.95)))
            print(nm, st, "peak", peak, os.path.getsize(path) // 1024, "KB, light kept", round(float(m.take(px)[:, :3].sum() / max(before.sum(), 1e-9)), 3),
                  "specks", specks(before, m, peak), "->", specks(m.take(px)[:, :3], m, peak), flush=True)
    if "house" in atlases and "kitchen" in info:
        kitchen_light(info)
    if "shell" in atlases:
        window_sill(info)
    # (written whole, then put in place: a run stopped half way never leaves a broken desk.json)
    json.dump(info, open(rb.WEB + "/desk.json.tmp", "w"), separators=(",", ":"))
    os.replace(rb.WEB + "/desk.json.tmp", rb.WEB + "/desk.json")


if __name__ == "__main__":
    main()
