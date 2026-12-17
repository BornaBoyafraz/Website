"""Download the CC0 textures, props and skies into 3d/downloads.nosync."""
import io, json, os, sys, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "downloads.nosync")
UA = {"User-Agent": "asset-fetch/1.0"}

def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=180).read()

def save(path, data):
    path = os.path.normpath(os.path.join(ROOT, path))
    assert path.startswith(os.path.normpath(ROOT) + os.sep), path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "wb").write(data)
    return len(data)

FACADES = "001 002 006 018A 019A 020A 021A 022A 023A 024A 025A".split()
TEXTURES = ["walnut_veneer", "white_plaster_02", "asphalt_02", "patterned_paving", "concrete_wall_003"]
MODELS = ["desk_lamp_arm_01", "potted_plant_04", "pachira_aquatica_01", "book_encyclopedia_set_01",
          "stationery_supplies", "street_lamp_02"]
SKIES = ["kloofendal_48d_partly_cloudy_puresky", "qwantani_sunrise_puresky", "belfast_sunset_puresky", "qwantani_dusk_2_puresky"]

def facade(i):
    z = zipfile.ZipFile(io.BytesIO(get(f"https://ambientcg.com/get?file=Facade{i}_1K-JPG.zip")))
    n = 0
    for m in z.infolist():
        if m.filename.lower().endswith(".jpg"):
            n += save(f"facades/{i}/{os.path.basename(m.filename)}", z.read(m))
    return f"Facade{i}", n

def texture(i):
    f = json.loads(get(f"https://api.polyhaven.com/files/{i}"))
    n = 0
    for k, name in (("Diffuse", "diff"), ("nor_gl", "nor"), ("arm", "arm")):
        n += save(f"textures/{i}/{name}.jpg", get(f[k]["2k"]["jpg"]["url"]))
    return i, n

def model(i):
    g = json.loads(get(f"https://api.polyhaven.com/files/{i}"))["gltf"]["1k"]["gltf"]
    n = save(f"models/{i}/{i}.gltf", get(g["url"]))
    for rel, inc in g["include"].items():
        n += save(f"models/{i}/{rel}", get(inc["url"]))
    return i, n

def sky(i):
    f = json.loads(get(f"https://api.polyhaven.com/files/{i}"))
    return i, save(f"skies/{i}.hdr", get(f["hdri"]["2k"]["hdr"]["url"]))

with ThreadPoolExecutor(6) as ex:
    jobs = [ex.submit(fn, i) for fn, ids in ((facade, FACADES), (texture, TEXTURES), (model, MODELS), (sky, SKIES)) for i in ids]
    total = 0
    for j in jobs:
        try:
            name, n = j.result(); total += n; print(f"{name:45s}{n/1e6:6.1f} MB")
        except Exception as e:
            print("FAILED", e)
    print(f"total {total/1e6:.1f} MB")
