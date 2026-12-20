"""What is in each model file, for pack.squeeze(): from the JSON beside it, and from how the page reads it
(desk.ts, hand.ts, feet.ts, gallery.ts, city/life.ts, city/buildings.ts)."""

# How finely places are kept, in metres: half of it is the most anything moves. That is 0.01 mm on the desk, 0.025 mm further off.
FINE = {"desk": 2e-5, "room": 5e-5, "house": 5e-5, "hand": 2e-5, "feet": 5e-5}


def pictured(info, m):
    """Whether where a desk mesh lies in its picture matters: it has one, or it draws itself by it"""
    d = info["materials"][m["material"]]
    return any(d.get(k) for k in ("map", "arm", "normal")) or m["object"] in ("dial", "coffee")


def desk(info, which, step=None, uv=None, light=0):
    """desk.bin, room.bin or house.bin. uv: how fine, for a mesh; else a 64th of a point of its picture or better. light: in what steps, 0 for exactly; a number, or for a mesh"""
    step = step or FINE[which]; parts = []
    for m in info["meshes"]:
        if (m.get("file") or "desk") != which: continue
        bumpy = info["materials"][m["material"]].get("normal")
        at = [[m["position"][0], "f4", 3, step(m) if callable(step) else step, ""], [m["normal"][0], "i1", 4, 0, "normal"], [m["uv"][0], "f4", 2, uv(m) if uv else 2.0 ** -(16 if bumpy else 14), ""]]
        if m.get("uv1"): at.append([m["uv1"][0], "u2", 2, 0, ""])
        at += [[m["light_" + s][0], "u1", 4, light(m) if callable(light) else light, "light"] for s in ("sky", "sun", "lamp", "screen") if m.get("light_" + s)]
        parts.append(dict(v=m["position"][1] // 3, t=m["index"][1] // 3, index=[m["index"][0], "u4" if m["wide"] else "u2"], at=at))
    return parts


def unread(info, which, raw):
    """Clears what nothing reads: places in a picture, where there is none"""
    for m in info["meshes"]:
        if (m.get("file") or "desk") == which and not pictured(info, m): o, n = m["uv"]; raw[o:o + n * 4] = bytes(n * 4)


def hand(info, step=None):
    parts = []
    for m in info["meshes"]:
        n = m["position"][1] // 3; at = [[m["position"][0], "f4", 3, step or FINE["hand"], ""], [m["normal"][0], "i1", 4, 0, "normal"], [m["skinIndex"][0], "u1", 4, 0, ""], [m["skinWeight"][0], "u1", 4, 0, ""]]
        if m.get("uv"): at.append([m["uv"][0], "u2", 2, 0, ""] if m["name"] == "skin" else [m["uv"][0], "f4", 2, 2.0 ** -14, ""])
        if m.get("colour"): at.append([m["colour"][0], "u1", 3, 0, "light"])
        if m.get("shade"): at.append([m["shade"][0], "u1", m["shade"][1] // n, 0, ""])
        for s in m.get("shift", []): at += [[s["position"][0], "i1", 3, 0, ""], [s["normal"][0], "i1", 3, 0, ""]]
        parts.append(dict(v=n, t=m["index"][1] // 3, index=[m["index"][0], "u2"], at=at))
    return parts


def feet(info, step=None):
    parts = []
    for m in info["meshes"]:
        at = [[m["position"][0], "f4", 3, step or FINE["feet"], ""], [m["normal"][0], "i1", 4, 0, "normal"], [m["skinIndex"][0], "u1", 4, 0, ""], [m["skinWeight"][0], "u1", 4, 0, ""], [m["shade"][0], "u1", 3, 0, "light"]]
        if m.get("uv"): at.append([m["uv"][0], "f4", 2, 2.0 ** -14, ""])
        parts.append(dict(v=m["position"][1] // 3, t=m["index"][1] // 3, index=[m["index"][0], "u2"], at=at))
    return parts


def gallery(info):
    parts = []
    for m in info["meshes"]:
        at = [[m["position"][0], "i2", 4, 0, ""], [m["normal"][0], "i1", 4, 0, "normal"], [m["uv"][0], "i2", 2, 0, ""]]
        if m.get("uv1"): at.append([m["uv1"][0], "u2", 2, 0, ""])
        if m.get("light"): at.append([m["light"][0], "u1", 4, 0, "light"])
        parts.append(dict(v=m["position"][1] // 4, t=m["index"][1] // 3, index=[m["index"][0], "u2"], at=at))
    return parts


def life(info):
    parts = []
    for m in [q for k in info.values() for q in (k, k.get("leaves")) if q]:
        at = [[m["position"][0], "i2", 4, 0, ""], [m["normal"][0], "i1", 4, 0, "normal"]]
        if m.get("uv"): at.append([m["uv"][0], "u1", 2, 0, ""])
        parts.append(dict(v=m["position"][1] // 4, t=m["index"][1] // 3, index=[m["index"][0], "u2"], at=at))
    return parts


def city(info):
    s = info["spans"]; row = lambda k, w, like, t="i2": dict(rows=[s[k][0], t, w], n=s[k][1] // w, like=like, name=k)
    # (a wall begins where the last one ended, and goes as high)
    return [row("walls", 8, [2, 3, ~0, ~1, 4, 5, 6, 7]), dict(caps=s["caps"][0], n=s["caps"][1] // 8, walls=s["walls"][0], nw=s["walls"][1] // 8), row("pieces", 8, [0, 1, 2, 3, 4, ~4, ~5, 7], "u2"), row("trees", 3, [0, 1, 2]),
            dict(v=s["tower"][1] // 3, t=s["towerIndex"][1] // 3, index=[s["towerIndex"][0], "u2"], at=[[s["tower"][0], "i2", 3, 0, ""]])]
