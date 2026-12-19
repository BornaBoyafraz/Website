"""What the sleeve (hand.py) and the jeans (feet.py) share: how cloth buckles round a limb, and how much light gets into its folds."""
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def smooth(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def noise(p, seed=0):
    """Smooth random values, -1 to 1, at points in two or three directions."""
    i = np.floor(p).astype(np.int64); f = p - i; f = f * f * (3 - 2 * f); n = p.shape[1]; out = 0
    for c in range(2 ** n):
        o = np.array([(c >> k) & 1 for k in range(n)]); q = i + o + seed * 17
        h = (q[:, 0] * 374761393 + q[:, 1] * 668265263 + (q[:, 2] * 1274126177 if n > 2 else 0)) & 0xFFFFFFFF
        h = ((h ^ (h >> 13)) * 1274126177) & 0xFFFFFFFF; h = ((h ^ (h >> 16)) & 0xFFFF) / 32767.5 - 1
        out = out + h * np.prod(np.where(o, f, 1 - f), axis=1)
    return out


def buckle(a, y, tall, around, seed, wander=1.0, sharp=0.9):
    """Cloth pushed together along a limb gives way along slanting lines that run round it one way, then the other.
    `a` the angle round the limb, `y` along it; the folds are `tall` apart and come round `around` times. About -0.3 to 1."""
    a, y = np.broadcast_arrays(a, y); shape = a.shape
    q = np.stack([np.cos(a), np.sin(a), y / tall * 0.45], -1).reshape(-1, 3)
    w1, w2, m = (noise(q * 1.25 + 31.7 * k, seed + k).reshape(shape) for k in range(3))
    u = 2 * np.pi * y / tall + wander * 2.2 * w1; f = around * a + wander * 1.2 * w2
    ridge = lambda t: np.exp(-(((t + np.pi) % (2 * np.pi) - np.pi) / sharp) ** 2)
    k = smooth(-0.3, 0.3, m)
    return ridge(u + f) * k + ridge(u - f + 2.2) * (1 - k) - 0.3


def hollows(p, n, faces, extra=(), rays=72, reach=0.055):
    """How open each point of a surface is to the light, 0 to 1: its own folds, and what lies near it, take some of it."""
    co = [Vector(v) for v in p]; faces = [tuple(int(i) for i in q) for q in faces]
    for ep, _, et in extra:
        b = len(co); co += [Vector(v) for v in ep]; faces += [tuple(b + int(i) for i in t) for t in et]
    tree = BVHTree.FromPolygons(co, faces); rng = np.random.default_rng(5); u = rng.random((rays, 2))
    dirs = np.c_[np.sqrt(u[:, 0]) * np.cos(2 * np.pi * u[:, 1]), np.sqrt(u[:, 0]) * np.sin(2 * np.pi * u[:, 1]), np.sqrt(1 - u[:, 0])]
    out = np.empty(len(p))
    for i in range(len(p)):
        z = n[i]; t = np.cross(z, (0.31, 0.52, 0.8)); t /= np.linalg.norm(t) + 1e-9; w = np.cross(z, t); d = dirs @ np.stack([t, w, z]); at = Vector(p[i] + z * 0.0006); hit = 0.0
        for q in d:
            r = tree.ray_cast(at, Vector(q), reach)
            if r[0] is not None: hit += (1 - r[3] / reach) ** 0.7
        out[i] = 1 - hit / rays
    return out
