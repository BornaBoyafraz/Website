"""Find the place for a street door on every building that can carry a sign.

    python3 tools/doors.py

Writes lib/doorSites.ts, one line for each line of lib/signSites.ts. Run after signs.py.
A door wants a flat piece of wall at street level, under its sign or a little past it (you
come from the west, 10 m up: nearer than the sign it would be below the picture), off the
building's corners, with no lamp post in front, and in sight from where the sign is read.
"""
import array, gzip, json, math, os, re

HERE = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "../.."))
CITY = HERE + "/public/scene/city"
D = json.load(open(CITY + "/city.json")); raw = open(CITY + "/city.bin", "rb").read()
if raw[:2] == b"\x1f\x8b": raw = gzip.decompress(raw)


def part(name, kind):
    o, n = D["spans"][name]; a = array.array(kind); a.frombytes(raw[o:o + n * a.itemsize]); return a


w = part("walls", "h"); c = part("caps", "h"); t = part("trees", "h")
KING = next(s for s in D["streets"] if s["name"] == "King")
HALF = KING["half"]  # from the middle of the street to the kerb
def middle(s, at):
    a = s["ax"]; o = 1 - a; k = (at - s["a"][a]) / (s["b"][a] - s["a"][a]); return s["a"][o] + (s["b"][o] - s["a"][o]) * k + s["bend"] * 4 * k * (1 - k)
street = lambda x: middle(KING, x)
near = lambda y: 440 < y < 540
WALLS = [tuple(v / 10 for v in w[i:i + 6]) + (w[i + 6],) for i in range(0, len(w), 8) if near(w[i + 1] / 10) or near(w[i + 3] / 10)]
CAPS = [tuple(v / 10 for v in c[i:i + 7]) for i in range(0, len(c), 8) if c[i + 6] < 46 and near(c[i + 1] / 10)]
TREES = [(t[i] / 10, t[i + 1] / 10, t[i + 2] / 1000) for i in range(0, len(t), 3) if near(t[i + 1] / 10)]
# lamp posts and crossings, as ground.ts and life.ts place them
CROSS = [(middle(s, street(s["a"][0])), s["half"]) for s in D["streets"] if s["ax"] == 1]
POSTS = [((i + 0.5) * 32, (i % 2) * 2 - 1) for i in range(-62, 50) if not any(abs(x - (i + 0.5) * 32) < h + 4 for x, h in CROSS)]
SIGNS = [(float(a), float(b), int(s), float(d), float(h)) for a, b, s, d, h in re.findall(r"\[(-?\d+), ([\d.]+), (-?1), ([\d.]+), (\d+)\]", open(HERE + "/lib/signSites.ts").read())]


LOW = [q for q in WALLS if q[4] <= 0.5 and q[6] >= 0 and abs(q[2] - q[0]) >= 0.05]
BY = {}  # those walls, by the metres of street they stand along
for q in LOW:
    for k in range(math.floor(min(q[0], q[2])), math.floor(max(q[0], q[2])) + 1): BY.setdefault(k, []).append(q)


def front(x, side):
    """The wall at street level that stands nearest to the street at x: how far, and the wall."""
    best = None; y0 = street(x)
    for q in BY.get(math.floor(x), []):
        ax, ay, bx, by = q[:4]
        if not min(ax, bx) <= x <= max(ax, bx): continue
        d = (ay + (by - ay) * (x - ax) / (bx - ax) - y0) * side
        if d > 3 and (best is None or d < best[0]): best = (d, q)
    return best


def sees(eye, p):
    """Is nothing built between the two (x, y, up)?"""
    x0, x1 = min(eye[0], p[0]), max(eye[0], p[0])
    for ax, ay, bx, by, low, high, _ in WALLS:
        if max(ax, bx) < x0 or min(ax, bx) > x1: continue
        ex, ey, dx, dy = bx - ax, by - ay, p[0] - eye[0], p[1] - eye[1]; k = dx * ey - dy * ex
        if abs(k) < 1e-9: continue
        s = ((ax - eye[0]) * ey - (ay - eye[1]) * ex) / k; u = ((ax - eye[0]) * dy - (ay - eye[1]) * dx) / k
        if 0.01 < s < 0.99 and 0 < u < 1 and low <= eye[2] + (p[2] - eye[2]) * s <= high: return False
    return True


def door(sign):
    sx, _, side, _, _ = sign; best = None; own = front(sx, side); home = own and own[1][6]  # the building the sign hangs from
    for i in range(-36, 41):
        x = round(sx + i * 0.25, 2); f = front(x, side)
        if not f or f[1][5] < 5.2: continue
        d, q = f; ax, ay, bx, by = q[:4]; slope = (by - ay) / (bx - ax)
        if abs(slope) > 0.12: continue
        y = street(x) + side * d; at = lambda k: front(round(x + k, 2), side)
        # the same flat wall all the way across, with something to spare at the corners
        flat = [at(k) for k in (-2.1, -1.8, -0.9, 0.9, 1.8, 2.1)]
        if any(g is None or abs(street(x + k) + side * g[0] - y - slope * k) > 0.06 for g, k in zip(flat, (-2.1, -1.8, -0.9, 0.9, 1.8, 2.1))): continue
        if any(s == side and abs(px - x) < 2.4 for px, s in POSTS): continue
        eye = (sx - 24, street(sx - 24) - side * 1.2, 9.6); spots = [(x + k, y - side * out, z) for k, out, z in ((-0.8, 0.5, 0.6), (0.8, 0.5, 0.6), (-0.8, 0.5, 2.4), (0.8, 0.5, 2.4), (-1.5, 1.35, 3.2), (1.5, 1.35, 3.2))]
        seen = sum(sees(eye, p) for p in spots) / 6; later = sum(sees((sx - 14, street(sx - 14), 6), p) for p in spots) / 6
        trees = sum(abs(tx - x) < 2.3 and 4 < (ty - street(tx)) * side < d for tx, ty, _ in TREES)
        roofs = sum(min(abs(cx - x) for cx in q_[:6:2]) < 4.7 and any(0 < (cy - y) * side < 12.8 for cy in q_[1:6:2]) for q_ in CAPS)
        away = math.hypot(x - eye[0], y - eye[1])  # nearer than about 27 m, and it is out of the bottom of the picture
        score = 6 * seen + 3 * later + 1.4 * (q[6] == home) - 0.2 * trees - 4 * (roofs > 0) - 0.22 * abs(x - (sx + 2.5)) - (3 if d < HALF + 0.9 else 0) - 0.5 * max(0, 27 - away) - 0.4 * max(0, d - 15.5)
        turn = math.degrees(math.atan2(-slope * side, side)) % 360
        if best is None or score > best[0]: best = (score, x, y, side, d, turn, seen, later, trees, roofs, q[5])
    return best


def main():
    rows = []
    for s in SIGNS:
        b = door(s)
        if b is None: print("NO DOOR for", s); rows.append("  null"); continue
        score, x, y, side, d, turn, seen, later, trees, roofs, high = b
        print(f"sign {s[0]:6.0f} {'N' if side > 0 else 'S'}  door {x - s[0]:+6.2f}  wall {d:5.2f}  seen {seen:.2f} {later:.2f}  trees {trees}  low roofs {roofs}  turn {turn:.2f}  wall height {high}")
        rows.append(f"  [{x:g}, {y:.2f}, {side}, {d:.2f}, {turn:.2f}]")
    body = ",\n".join(rows)
    open(HERE + "/lib/doorSites.ts", "w").write(f"""/**
 * Where a project's street door goes, for each place a sign can hang (the same order as
 * SIGN_SITES): the middle of the doorway in the wall (plan metres, x east, y north), the side of
 * the street (1 north, -1 south), how far the wall is from the middle of the street, and the
 * bearing you look when you walk in. null where no wall will take a door. Made by 3d/tools/doors.py.
 */
export type DoorSite = [x: number, y: number, side: 1 | -1, wall: number, turn: number];
export const DOOR_SITES: (DoorSite | null)[] = [
{body},
];
""")


if __name__ == "__main__": main()
