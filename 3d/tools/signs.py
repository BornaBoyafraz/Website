"""Find places along King Street where a sign can hang over the pavement.

    blender.nosync/bin/python tools/signs.py

Writes lib/signSites.ts. Run after export_web.py.
"""
import json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from export_web import DL, OUT, middle

H = np.load(DL + "/height.npy"); D = json.load(open(OUT + "/city.json")); x0, y0 = D["origin"]
K = next(s for s in D["streets"] if s["name"] == "King")
h = lambda x, y: float(H[int(y - y0), int(x - x0)])


def face(x, side):
    """Distance to the building line, and the height of the wall there."""
    c = middle(K, x); d = next((k for k in np.arange(5, 24, .5) if h(x, c + side * k) > 8), None)
    return None if d is None else (float(d), min(h(x, c + side * (d + 1.5)), h(x, c + side * (d + 3))))


found = []
for side in (1, -1):
    last = -1e9
    for x in np.arange(-640, 905, 2.0):
        f = [face(x + q, side) for q in (-2, 0, 2)]
        if any(v is None for v in f): continue
        d = max(v[0] for v in f); top = min(v[1] for v in f)
        if d > 17.5 or top < 14.5 or max(v[0] for v in f) - min(v[0] for v in f) > 2: continue
        if x - last < 36: continue
        cross = [s for s in D["streets"] if s["ax"] == 1 and abs(middle(s, middle(K, x)) - x) < s["half"] + 5]
        if cross: continue
        found.append((float(x), side, d, round(top))); last = x
found.sort()
# two signs side by side would hide each other
keep = []
for f in found:
    if keep and keep[-1][1] != f[1] and f[0] - keep[-1][0] < 9: f = (f[0] + 9, *f[1:])
    keep.append(f)
print(len(keep)); [print(k) for k in keep]
rows = ",\n".join(f"  [{x:.0f}, {middle(K, x):.1f}, {s}, {d:.1f}, {t}]" for x, s, d, t in keep)
open(os.path.normpath(OUT + "/../../../lib/signSites.ts"), "w").write(f"""/**
 * Places along King Street where a sign can hang over the pavement, west to
 * east: x, centre of the street, side (1 north, -1 south), distance from the
 * centre to the wall, height of the wall. Made by 3d/tools/signs.py.
 */
export const SIGN_SITES: [x: number, y: number, side: 1 | -1, wall: number, top: number][] = [
{rows},
];
""")
if __name__ == "__main__":
    print("around King and Spadina, north side"); 
    for y in range(530, 486, -3): print(y, [round(h(x, y)) for x in range(-512, -470, 3)])
    print("roof by the window, x -1120..-1030")
    for y in range(500, 400, -8): print(y, [round(h(x, y)) for x in range(-1130, -1020, 8)])
    print("roof for the skills board, x -700..-630")
    for y in range(540, 440, -6): print(y, [round(h(x, y)) for x in range(-730, -600, 8)])
