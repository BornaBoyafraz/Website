"""Bakes the light of the desk scene and writes it for the browser.

    blender.nosync/bin/python tools/room_bake.py [samples] [texture size]

Light is baked four times and added up live in the page, each in the colour of
the moment: sky, sun (only its bounce; the page draws the sunbeam), lamp and
screen. See room.light.

Writes public/scene/desk/: desk.json, desk.bin, room.bin (the rest of the room,
which the page loads after the desk), house.bin (the kitchen behind the back
door, and the door's leaf), light-<atlas>-<state>.webp, probe-<state>.webp and
the material textures. BAKE_WEB=<folder> writes them somewhere else, for a trial.
"""
import json, math, os, sys, time

ARGS = [a for a in sys.argv[1:]]
sys.argv = sys.argv[:1]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import bpy
import bmesh
import numpy as np
from mathutils import Matrix, Vector
from PIL import Image

import pack
import room

SAMPLES = int(ARGS[0]) if ARGS else 192
SIZE = int(ARGS[1]) if len(ARGS) > 1 else 2048
WEB = os.environ.get("BAKE_WEB") or os.path.normpath(room.HERE + "/../public/scene/desk")
WORK = (WEB + "-work") if os.environ.get("BAKE_WEB") else room.HERE + "/downloads.nosync/room/bake"
os.makedirs(WEB, exist_ok=True); os.makedirs(WORK, exist_ok=True)
STATES = ("sky", "sun", "lamp", "screen")
# cloth only needs its weave to read from a few metres away
FABRIC = {"sheet", "duvet", "oatmeal", "mustard", "sage", "forest", "charcoal", "knit", "basket"}
# fine enough at half the size
SMALL = {"quartz"}


def log(*a): print(f"[{time.strftime('%H:%M:%S')}]", *a, flush=True)


# ---------------------------------------------------------------- sorting out
def cut(o, keep):
    """Delete the faces `keep` says no to."""
    bm = bmesh.new(); bm.from_mesh(o.data); bm.normal_update()
    bad = [f for f in bm.faces if not keep(f, f.calc_center_median())]
    bmesh.ops.delete(bm, geom=bad, context="FACES"); bm.to_mesh(o.data); bm.free()


def split(o, names):
    """Move the faces with these materials into an object of their own."""
    idx = {i for i, m in enumerate(o.data.materials) if m and m.name in names}
    other = o.copy(); other.data = o.data.copy(); bpy.context.scene.collection.objects.link(other)
    for ob, inside in ((o, False), (other, True)):
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bmesh.ops.delete(bm, geom=[f for f in bm.faces if (f.material_index in idx) != inside], context="FACES"); bm.to_mesh(ob.data); bm.free()
    return other


def light_uv(objs, weight):
    """Six-way projected UVs at a density per object, packed into one square."""
    for o in objs:
        me = o.data; uv = me.uv_layers.get("LM") or me.uv_layers.new(name="LM"); k = weight(o.name)
        for p in me.polygons:
            a = max(range(3), key=lambda i: abs(p.normal[i])); s = 1 if p.normal[a] > 0 else -1; off = (a * 2 + (s > 0)) * 10.0
            for li in p.loop_indices:
                c = me.vertices[me.loops[li].vertex_index].co
                u, v = ((c.y * s, c.z), (-c.x * s, c.z), (c.x, c.y * s))[a]
                uv.data[li].uv = (u * k + off, v * k)
        me.uv_layers.active = uv
    for x in bpy.context.selected_objects: x.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.mode_set(mode="EDIT"); bpy.ops.mesh.select_all(action="SELECT")
    # the packer has to see overlapping projections as separate islands
    bpy.context.scene.tool_settings.use_uv_select_sync = False
    bpy.ops.uv.select_all(action="SELECT")
    bpy.ops.uv.pack_islands(rotate=False, scale=True, margin_method="FRACTION", margin=3.0 / SIZE, shape_method="AABB")
    bpy.ops.object.mode_set(mode="OBJECT")


# ------------------------------------------------------------------- baking
def use_light(state): room.light(state)
def passes(state): return {"INDIRECT"} if state == "sun" else {"DIRECT", "INDIRECT"}


def denoise(px):
    """Edge-aware smoothing inside the baked islands."""
    h, w, _ = px.shape; mask = px[..., 3] > 0.5; c = np.log1p(np.maximum(px[..., :3], 0) * 8)
    for step in (1, 2, 4):
        acc = c.copy(); wt = np.ones((h, w, 1), np.float32)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if not (dx or dy): continue
                q = np.roll(c, (dy * step, dx * step), (0, 1)); m = np.roll(mask, (dy * step, dx * step), (0, 1))
                d = ((q - c) ** 2).sum(-1); k = (np.exp(-d / (0.02 if step == 1 else 0.010)) * m * (0.7 if dx and dy else 1.0))[..., None].astype(np.float32)
                acc += q * k; wt += k
        c = np.where(mask[..., None], acc / wt, c)
    return np.expm1(c) / 8


def median(px):
    """Each texel the median of its neighbours in its own island: takes out the single bright ones a few bounces leave."""
    mask = px[..., 3] > 0.5; out = px[..., :3].copy()
    for c in range(3):
        ch = np.where(mask, px[..., c], np.nan)
        stack = np.stack([np.roll(ch, (dy, dx), (0, 1)) for dy in (-1, 0, 1) for dx in (-1, 0, 1)])
        with np.errstate(all="ignore"): m = np.nanmedian(stack, axis=0)
        out[..., c] = np.where(mask & np.isfinite(m), m, px[..., c])
    return np.dstack([out, px[..., 3]])


def bake_atlas(objs, name, state, size):
    img = bpy.data.images.new(f"{name}-{state}", size, size, alpha=True, float_buffer=True, is_data=True); img.generated_color = (0, 0, 0, 0)
    for o in objs:
        for m in o.data.materials:
            n = m.node_tree.nodes; t = n.get("BAKE") or n.new("ShaderNodeTexImage"); t.name = "BAKE"; t.image = img; n.active = t
            for x in n: x.select = x == t
        o.data.uv_layers.active = o.data.uv_layers["LM"]
    for x in bpy.context.selected_objects: x.select_set(False)
    for o in objs: o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=passes(state), margin=6, margin_type="EXTEND", use_clear=True, target="IMAGE_TEXTURES")
    px = np.empty(size * size * 4, np.float32); img.pixels.foreach_get(px); px = px.reshape(size, size, 4)
    np.save(f"{WORK}/{name}-{state}.npy", px.astype(np.float16)); bpy.data.images.remove(img)
    return px


def bake_vertices(o, state):
    a = o.data.color_attributes.new(f"L_{state}", "FLOAT_COLOR", "POINT"); o.data.color_attributes.active_color = a
    for x in bpy.context.selected_objects: x.select_set(False)
    o.select_set(True); bpy.context.view_layer.objects.active = o
    bpy.ops.object.bake(type="DIFFUSE", pass_filter=passes(state), target="VERTEX_COLORS", use_clear=True)
    v = np.empty(len(a.data) * 4, np.float32); a.data.foreach_get("color", v)
    return v.reshape(-1, 4)[:, :3]


def bake_glassy(o, state, glass):
    """Light per vertex on a glass thing: what is in it is lit through clear glass, the glass as if it were frosted."""
    attrs = o.data.color_attributes
    v = bake_vertices(o, state); attrs.remove(attrs[f"L_{state}"])
    b = bpy.data.materials[glass].node_tree.nodes["Principled BSDF"]; clear = b.inputs["Transmission Weight"].default_value
    b.inputs["Transmission Weight"].default_value = 0.0
    w = bake_vertices(o, state); attrs.remove(attrs[f"L_{state}"])
    b.inputs["Transmission Weight"].default_value = clear
    gi = [i for i, m in enumerate(o.data.materials) if m.name == glass][0]
    idx = np.unique([i for p in o.data.polygons if p.material_index == gi for i in p.vertices])
    v[idx] = w[idx]
    return v


def probe(state):
    """What the desk things see around them, for their reflections."""
    s = bpy.context.scene; c = bpy.data.cameras.new("probe"); o = bpy.data.objects.new("probe", c); s.collection.objects.link(o); old = s.camera
    c.type = "PANO"; c.panorama_type = "EQUIRECTANGULAR"; c.clip_start = 0.12
    o.matrix_world = Matrix.Translation((0.05, 0.12, 1.02)) @ Matrix.Rotation(math.radians(90), 4, "X"); s.camera = o
    s.render.resolution_x, s.render.resolution_y = 1024, 512; s.render.image_settings.file_format = "OPEN_EXR"; s.render.filepath = f"{WORK}/probe-{state}.exr"
    bpy.ops.render.render(write_still=True); s.camera = old; bpy.data.objects.remove(o)
    im = bpy.data.images.load(f"{WORK}/probe-{state}.exr"); w, h = im.size; px = np.empty(w * h * 4, np.float32); im.pixels.foreach_get(px)
    return px.reshape(h, w, 4)[..., :3]


# ------------------------------------------------------------------ writing
def encode(px, path, quality=88, pct=99.95):
    """Linear light to 8 bit: (value / peak) ^ (1 / 2.2). Returns the peak."""
    lum = px[..., :3].max(-1); lit = lum[lum > 1e-5]
    peak = float(np.percentile(lit, pct)) if lit.size else 1.0
    v = np.clip(np.maximum(px[..., :3], 0) / peak, 0, 1) ** (1 / 2.2)
    Image.fromarray((np.flipud(v) * 255 + 0.5).astype(np.uint8)).save(path, quality=quality, method=6)
    return round(peak, 5)


def describe(m):
    b = m.node_tree.nodes.get("Principled BSDF"); g = lambda k: b.inputs[k].default_value
    tex = lambda k: next((l.from_node for l in m.node_tree.links if l.to_socket == b.inputs[k]), None)
    out = dict(color=[round(c, 4) for c in g("Base Color")[:3]], rough=round(g("Roughness"), 3), metal=round(g("Metallic"), 3), coat=round(g("Coat Weight"), 2))
    if m.get("glow"): out["glow"] = [round(c * m["glow"], 3) for c in g("Emission Color")[:3]]  # shines when its lights are on
    if g("Transmission Weight") > 0.5: out["glass"] = round(g("IOR"), 3)
    def find(node):
        if node is None: return None
        if node.type == "TEX_IMAGE": return node
        for i in node.inputs:
            for l in i.links:
                r = find(l.from_node)
                if r: return r
    for key, sock in (("map", "Base Color"), ("arm", "Roughness"), ("normal", "Normal")):
        t = find(tex(sock))
        if t: out[key] = bpy.path.abspath(t.image.filepath) or t.image.name; out.setdefault("_img", {})[key] = t.image
    mp = next((n for n in m.node_tree.nodes if n.type == "MAPPING"), None)
    if mp: out["scale"] = round(mp.inputs["Scale"].default_value[0], 4)
    mx = next((n for n in m.node_tree.nodes if n.type == "MIX" and n.blend_type == "MULTIPLY"), None)
    if mx and mx.inputs[7].links == (): out["tint"] = [round(c, 3) for c in mx.inputs[7].default_value[:3]]
    nm = next((n for n in m.node_tree.nodes if n.type == "NORMAL_MAP"), None)
    if nm: out["bump"] = round(nm.inputs[0].default_value, 2)
    return out


class Bin:
    def __init__(s): s.b = bytearray()
    def add(s, a):
        while len(s.b) % 4: s.b.append(0)
        o = len(s.b); s.b += a.tobytes(); return [o, int(a.size)]


def write_mesh(out, o, atlas, verts, peaks):
    """One entry per material, indexed, quantised to 16 bit."""
    me = o.data; me.calc_loop_triangles(); nt = len(me.loop_triangles)
    tl = np.empty(nt * 3, np.int32); me.loop_triangles.foreach_get("loops", tl); tm = np.empty(nt, np.int32); me.loop_triangles.foreach_get("material_index", tm)
    lv = np.empty(len(me.loops), np.int32); me.loops.foreach_get("vertex_index", lv)
    co = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get("co", co); co = co.reshape(-1, 3)
    nr = np.empty(len(me.loops) * 3, np.float32); me.corner_normals.foreach_get("vector", nr); nr = nr.reshape(-1, 3)
    def uv(n):
        a = np.zeros(len(me.loops) * 2, np.float32)
        if n in me.uv_layers: me.uv_layers[n].uv.foreach_get("vector", a)
        return a.reshape(-1, 2)
    base = next((l.name for l in me.uv_layers if l.name != "LM"), None); u0, u1 = uv(base), uv("LM")
    for mi in np.unique(tm):
        loops = tl.reshape(-1, 3)[tm == mi].ravel()
        # Blender is z up with y to the window; the page is y up with -z to it
        p = co[lv[loops]][:, [0, 2, 1]] * (1, 1, -1); n = nr[loops][:, [0, 2, 1]] * (1, 1, -1)
        cols = [np.round(p * 65536).astype(np.int64), np.round(n * 100).astype(np.int64), np.round(u0[loops] * 16384).astype(np.int64)]
        cols.append(np.round(u1[loops] * 32768).astype(np.int64) if atlas else lv[loops][:, None].astype(np.int64))
        _, first, inv = np.unique(np.concatenate(cols, 1), axis=0, return_index=True, return_inverse=True); inv = inv.ravel()
        e = dict(object=o.name, material=me.materials[mi].name, atlas=atlas)
        e["position"] = out.bin.add(p[first].astype(np.float32)); e["normal"] = out.bin.add(np.round(np.c_[n[first], np.zeros(len(first))] * 127).astype(np.int8)); e["uv"] = out.bin.add(u0[loops][first].astype(np.float32) * (1, -1) + (0, 1) if False else (np.c_[u0[loops][first][:, 0], u0[loops][first][:, 1]]).astype(np.float32))
        if atlas: e["uv1"] = out.bin.add(np.clip(np.round(u1[loops][first] * 65535), 0, 65535).astype(np.uint16))
        else:
            for st, v in verts.items():
                c = np.clip(np.maximum(v[lv[loops][first]], 0) / peaks[st], 0, 1) ** (1 / 2.2)
                e["light_" + st] = out.bin.add(np.round(np.c_[c, np.ones(len(c))] * 255).astype(np.uint8))
        e["index"] = out.bin.add(inv.astype(np.uint16 if len(first) < 65536 else np.uint32)); e["wide"] = bool(len(first) >= 65536)
        out.meshes.append(e)


def main():
    parts = room.build(); room.camera(); room.cycles(SAMPLES); s = bpy.context.scene
    s.render.bake.use_selected_to_active = False
    everything = {o.name: o for o in s.objects}
    fixed = parts["fixed"]; names = lambda *p: [o for o in fixed if o.name.split(".")[0] in p]
    laptop = names("laptop")[0]
    keys = split(laptop, {"keys", "holes"}); keys.name = "keys"
    for o in names("desk", "coaster", "cover", "notebook", "phone", "case", "plug", "cable", "watch") + [laptop] + [o for o in fixed if o.name.startswith("book")]:
        cut(o, lambda f, c: not (f.normal.z < -0.9 and c.z < room.DESK + 0.10))
    # the wall is seen from inside only (the tower draws its outside), now right down to the floor
    for o in names("wall", "sill"): cut(o, lambda f, c: f.normal.y < 0.9 and c.z > 0.01 and c.z < 2.9 and abs(c.x) < 2.39)
    # the room: only its inside faces, and nothing that lies on the floor needs a bottom
    for o in names("floor"): cut(o, lambda f, c: f.normal.z > 0.9)
    for o in names("ceiling"): cut(o, lambda f, c: f.normal.z < -0.9)
    for o in names("side"): cut(o, lambda f, c: f.normal.x * c.x < -0.9 * abs(c.x))
    for o in names("back"): cut(o, lambda f, c: f.normal.y > 0.9)
    for o in names("leg") + parts["room"]: cut(o, lambda f, c: not (f.normal.z < -0.9 and c.z < 0.012))
    roomy = names("leg", "floor", "ceiling", "side", "back") + parts["room"]
    shell = names("desk", "wall", "sill", "frame", "mullion", "rail"); things = [o for o in fixed if o not in shell and o not in roomy] + [parts["sash"], parts["lever"]]
    dense = [keys, *parts["curtains"], *parts["props"]]
    plants = parts["plants"]
    # the kitchen behind the back door, and the door's leaf: an atlas and a file of their own
    import house as kitchen
    # faces flat against the kitchen's walls or ceiling are never seen (and would see past them, out into the sky)
    against = lambda f, c: ((f.normal.y < -0.9 and abs(c.y - kitchen.Y0) < 0.003) or (f.normal.y > 0.9 and abs(c.y - kitchen.Y1) < 0.003) or (f.normal.x < -0.9 and abs(c.x - kitchen.X0) < 0.003)
                            or (f.normal.x > 0.9 and abs(c.x - kitchen.X1) < 0.003) or (f.normal.z > 0.9 and abs(c.z - kitchen.H) < 0.003) or (f.normal.z > 0.9 and abs(c.z - (kitchen.TOP - 0.04)) < 0.003))
    for o in parts["house"]:
        if o.get("interior"): cut(o, lambda f, c: kitchen.inside(c + f.normal * 0.02))
        else: cut(o, lambda f, c: not (f.normal.z < -0.9 and (c.z < 0.012 or any(abs(c.z - h) < 0.004 for h in kitchen.REST))) and not against(f, c))
    leaf, carafe = parts["leaf"], parts["carafe"]
    homey = parts["house"] + [leaf]; kplants = parts["houseplants"]
    log("triangles", {g: sum(len(p.vertices) - 2 for o in v for p in o.data.polygons) for g, v in (("shell", shell), ("things", things), ("room", roomy), ("dense", dense + plants), ("house", homey), ("house vertex-lit", kplants + [carafe]))})
    light_uv(shell, lambda n: 2.2 if n.startswith(("desk", "sill")) else 0.55 if n.startswith("wall") else 0.8)
    light_uv(things, lambda n: 0.6 if n.startswith("sash") else 1.6 if n.startswith(("laptop", "lid")) else 1.2)
    light_uv(roomy, lambda n: 0.4 if n.startswith(("floor", "ceiling", "side", "back")) else 0.7 if n.startswith(("rug", "bookcase", "duvet")) else 1.0)
    light_uv(homey, lambda n: 0.45 if n.startswith(("kfloor", "kceiling", "kwall")) else 2.0 if n.startswith(("kmaker", "ktap")) else 0.8 if n.startswith(("doorleaf", "kfridge", "kupper")) else 1.1)
    log("unwrapped")

    class Out: pass
    out = Out(); out.bin = Bin(); out.meshes = []
    lever = bpy.context.scene["lever"]
    info = dict(states=STATES, light={}, probe={}, lever=[lever[0], lever[2], -lever[1]], room="room.bin", corners=[[c[0], c[2], -c[1]] for c in parts["corners"]], vertexLight={}, mug=[room.MUG[0], room.DESK + 0.006 + 0.092 - 0.0108, -room.MUG[1]], watch=dict(x=room.WATCH["x"], z=-room.WATCH["y"], turn=room.WATCH["turn"], r=room.DIAL), bulb=[room.LAMP_HEAD[0], room.LAMP_HEAD[2], -room.LAMP_HEAD[1]], wall=-room.WALL, desk=room.DESK, window={k: v for k, v in room.WIN.items()}, mullion=room.MULLION, camera=dict(at=[room.CAMERA["at"][0], room.CAMERA["at"][2], -room.CAMERA["at"][1]], to=[room.CAMERA["to"][0], room.CAMERA["to"][2], -room.CAMERA["to"][1]], fov=room.CAMERA["fov"]), sun=[room.SUN_DAY[0], room.SUN_DAY[2], -room.SUN_DAY[1]])
    page = lambda x, y, z: [round(x, 4), round(z, 4), round(-y, 4)]  # Blender's axes to the page's
    hx, hy = room.DOOR["hinge"]
    info["house"] = "house.bin"
    # the leaf turns about a vertical axis through `hinge` into the kitchen (towards +z in the page: rotation.y from 0 down to about -95 degrees)
    info["door"] = dict(hinge=page(hx, hy, 0.0), width=0.76, height=2.048, opening=dict(x0=room.DOOR["x0"], x1=room.DOOR["x1"], top=room.DOOR["top"]))
    info["carafe"] = dict(base=page(*kitchen.CARAFE, kitchen.PLATE), coffee=[0.0035, 0.09], height=0.179)  # coffee: from and to, above the base
    info["kitchen"] = dict(cup=page(*kitchen.CUP, kitchen.TOP), plate=page(*kitchen.CARAFE, kitchen.PLATE), maker=page(*kitchen.MAKER, kitchen.TOP), worktop=kitchen.TOP,
                           bounds=dict(x0=kitchen.X0, x1=kitchen.X1, z0=-kitchen.Y1, z1=-kitchen.Y0, y1=kitchen.H), table=page(*kitchen.TABLE),
                           lights=[page(*p) for p in kitchen.PENDANTS] + [page(*kitchen.CEILING, kitchen.H - 0.06)])
    vert = {o.name: {} for o in dense + plants + kplants + [carafe]}
    for st in STATES:
        use_light(st)
        # the carafe is lifted off its plate in the page: it leaves no shadow there
        carafe.hide_render = True
        # with the door shut the sun and the screen never reach the kitchen: only the leaf's near face sees them
        for nm, objs, size in (("shell", shell, SIZE), ("things", things, SIZE), ("room", roomy, SIZE), ("house", homey if st in ("sky", "lamp") else [leaf], SIZE)):
            t = time.time(); px = bake_atlas(objs, nm, st, size)
            if nm == "house": px = median(median(px))  # many small lights: more stray bright texels than quiet.py takes out of the others
            px = np.dstack([denoise(px), px[..., 3]]) if SAMPLES < 2000 else px
            # in the room the lamps' shades are far the brightest, in the kitchen its bulbs; they may clip, the rest keeps its shades of dark
            info["light"][f"{nm}-{st}"] = encode(px, f"{WEB}/light-{nm}-{st}.webp", pct=99.0 if nm in ("room", "house") else 99.95); log(nm, st, f"{time.time() - t:.0f}s peak", info["light"][f"{nm}-{st}"])
        carafe.hide_render = False
        for o in dense + plants + kplants: vert[o.name][st] = bake_vertices(o, st)
        vert[carafe.name][st] = bake_glassy(carafe, st, "carafeglass")
        # one peak for everything lit per vertex, the kitchen's plant and carafe (under its own bulbs) as well as the desk's
        k = np.concatenate([vert[o.name][st].max(-1) for o in kplants + [carafe]])
        info["vertexLight"][st] = float(max(1e-4, np.percentile(np.concatenate([vert[o.name][st].max(-1) for o in dense] + [k]), 99.8)))
        log("dense", st, "kitchen clipped", f"{(k > info['vertexLight'][st]).mean():.1%}")
        info["probe"][st] = encode(probe(st), f"{WEB}/probe-{st}.webp", 90); log("probe", st)
    for o in shell: write_mesh(out, o, "shell", None, None)
    for o in things: write_mesh(out, o, "things", None, None)
    for o in dense: write_mesh(out, o, None, vert[o.name], info["vertexLight"])
    for nm in ("coffee", "display", "dial"): write_mesh(out, parts[nm], None, {}, {})
    # the rest of the room in a file of its own, for the page to fetch once the desk is up
    later = Out(); later.bin = Bin(); later.meshes = []
    for o in roomy: write_mesh(later, o, "room", None, None)
    for o in plants: write_mesh(later, o, None, vert[o.name], info["vertexLight"])
    for e in later.meshes: e["file"] = "room"
    out.meshes += later.meshes
    home = Out(); home.bin = Bin(); home.meshes = []
    for o in homey: write_mesh(home, o, "house", None, None)
    for o in kplants + [carafe]: write_mesh(home, o, None, vert[o.name], info["vertexLight"])
    for e in home.meshes: e["file"] = "house"
    out.meshes += home.meshes

    for f in os.listdir(WEB):
        if f.startswith("tex-") or f.split("-")[-1][:-5] not in (*STATES, f) : os.remove(f"{WEB}/{f}")
    mats = {}; files = {}
    for o in shell + things + dense + roomy + plants + homey + kplants + [carafe, parts["coffee"], parts["display"], parts["dial"]]:
        for m in o.data.materials:
            if m.name in mats: continue
            d = describe(m); imgs = d.pop("_img", {})
            for k, im in imgs.items():
                if im.name not in files:
                    f = f"tex-{len(files):02d}.webp"; px = np.empty(im.size[0] * im.size[1] * 4, np.float32); im.pixels.foreach_get(px); px = np.flipud(px.reshape(im.size[1], im.size[0], 4))
                    alpha = px[..., 3].min() < 0.99; a = Image.fromarray((np.clip(px[..., : 4 if alpha else 3], 0, 1) * 255 + 0.5).astype(np.uint8)); side = 2048 if m.name == "walnut" and k != "arm" else 512 if m.name in FABRIC | SMALL else 1024; a.thumbnail((side, side), Image.LANCZOS); a.save(f"{WEB}/{f}", quality=(80 if side > 1024 else 84) if k != "normal" else 88, method=6); files[im.name] = f
                d[k] = files[im.name]
            mats[m.name] = d
    info["materials"] = mats; info["meshes"] = out.meshes
    pack.write(WEB + "/desk.bin", out.bin.b); pack.write(WEB + "/room.bin", later.bin.b); pack.write(WEB + "/house.bin", home.bin.b); json.dump(info, open(WEB + "/desk.json", "w"), separators=(",", ":"))
    log("written", len(out.bin.b) // 1024, "KB,", len(out.meshes), "meshes"); print(sorted((f, os.path.getsize(WEB + "/" + f) // 1024) for f in os.listdir(WEB)))
    if not os.environ.get("BAKE_WEB"):
        import calm; calm.main()


if __name__ == "__main__": main()
