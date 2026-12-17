"""Take the speckle out of the light baked per vertex on the keyboard.

    blender.nosync/bin/python tools/calm.py

room_bake.py runs this at the end; it can be run again on its own.
"""
import json, os
import numpy as np
import pack

OUT = os.path.normpath(os.path.dirname(os.path.abspath(__file__)) + "/../../public/scene/desk")


def main():
    d = json.load(open(OUT + "/desk.json")); raw = bytearray(pack.read(OUT + "/desk.bin"))
    for m in d["meshes"]:
        if m["object"] != "keys": continue
        p = np.frombuffer(raw, np.float32, m["position"][1], m["position"][0]).reshape(-1, 3); n = np.frombuffer(raw, np.int8, m["normal"][1], m["normal"][0]).reshape(-1, 4)
        up = (n[:, 1] > 64).astype(int); cell = .004; q = (p[:, [0, 2]] - p[:, [0, 2]].min(0)) / cell; size = np.ceil(q.max(0)).astype(int) + 2; i = q.astype(int)
        for st in d["states"]:
            o, c = m["light_" + st]; light = np.frombuffer(raw, np.uint8, c, o).reshape(-1, 4); lin = (light[:, :3] / 255.) ** 2.2; new = np.zeros_like(lin)
            for g in (0, 1):
                k = up == g
                if not k.any(): continue
                s = np.zeros((*size, 4)); np.add.at(s, (i[k, 0], i[k, 1]), np.c_[np.minimum(lin[k], np.percentile(lin[k], 97)), np.ones(k.sum())])
                for ax in (0, 1):
                    for _ in range(3): s = sum(np.roll(s, r, ax) for r in (-2, -1, 0, 1, 2))
                v = s[i[k, 0], i[k, 1]]; new[k] = v[:, :3] / v[:, 3:]
            grey = new.mean(1, keepdims=True); new = grey + (new - grey) * .6; out = light.copy(); out[:, :3] = np.clip(new ** (1 / 2.2) * 255 + .5, 0, 255); raw[o:o + c] = out.tobytes()
    pack.write(OUT + "/desk.bin", raw); print("keyboard light smoothed")


if __name__ == "__main__": main()
