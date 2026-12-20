import * as THREE from "three";
import type { SignInput } from "./boards";
import type { AirUniforms } from "./city/air";
import { createEntrances, STEP, type Door } from "./entrance";
import { json } from "./files";
import type { Pictures } from "./pictures";
import { letGo, once } from "./sheet";
import { unpack } from "./unpack";
import { link, linked, prove, type Turn } from "./warm";

/**
 * The gallery behind every project's street door. One room, modelled and lit by
 * 3d/tools/gallery.py; what hangs in it, and the colour of its line of light, are the
 * project's. Its light was traced once for each source (its own lamps, the line in white,
 * daylight through the doors) and is mixed here. It is drawn in its own metres: the origin in
 * the doorway on the floor, x to the right as you walk in, y up, -z into the building.
 */

const BASE = "gallery/";
type Span = [offset: number, count: number];
type MeshInfo = { material: string; position: Span; normal: Span; uv: Span; uv1?: Span; light?: Span; index: Span };
type MaterialInfo = { color?: [number, number, number]; rough: number; metal: number; scale?: number; tint?: [number, number, number]; map?: string; normal?: string; leafy?: boolean };
type States = { lamps: number; strip: number; day: number };
type Info = {
  light: States;
  vertex: States;
  probe: States;
  view: { lamps: number; strip: number };
  probeAt: [number, number, number];
  meshes: MeshInfo[];
  materials: Record<string, MaterialInfo>;
};
export type Show = {
  /** The project's colour: the line of light, and what it throws on the walls and the floor */
  color: string;
  /** What hangs on the wall: a picture, or its address; null for a poster with the title on it */
  cover: HTMLCanvasElement | string | null;
  title: string;
};

/** The room, for knowing who is in it: the passage behind the doors, then the gallery. */
const PASSAGE = { half: 1.7, deep: 1.5, high: 2.75 };
const ROOM = { half: 4.5, far: 12.5, high: 4.2 };
/** Where the picture hangs: its middle, its size, and its distance from the back wall */
export const PRINT = { x: -2, y: 1.82, z: -12.455, wide: 3.6, tall: 2.4 };
/** How fine it is printed */
const W = 1200, H = 800;
/** Where a visit ends, looking straight at the back wall */
export const EYE = { x: 0.4, y: 1.62, z: -5.4 };

const vertexShader = /* glsl */ `
  in vec3 position; in vec4 normal; in vec2 uv; in vec2 uv1; in vec4 light;
  uniform mat4 projectionMatrix, viewMatrix;
  out vec3 vP, vN; out vec2 vUv, vLm; out vec4 vLight; out float vDay;
  void main() { vP = position * 13.; vN = normal.xyz; vUv = uv * 16.; vLm = uv1; vLight = light; vDay = normal.w; gl_Position = projectionMatrix * viewMatrix * vec4(vP, 1.); }`;

const fragmentShader = /* glsl */ `
  precision highp float;
  uniform vec3 cameraPosition;
  uniform sampler2D map, uRelief, uLampsMap, uStripMap, uDayMap, uProbeA, uProbeB, uProbeC, uOld, uNew;
  uniform vec3 uPeak, uProbePeak, uProbeAt, uTint, uLine, uDay; uniform vec2 uSurface; uniform float uScale, uLamps, uFade; uniform int uKind;
  in vec3 vP, vN; in vec2 vUv, vLm; in vec4 vLight; in float vDay;
  out vec4 color;
  const int PLAIN = 0, FLOOR = 1, PLASTER = 2, PICTURE = 3, LEAF = 4, LENS = 5, LINE = 6, DARK = 7;
  vec3 lin(vec3 c) { return pow(max(c, 0.), vec3(2.2)); } // (at the rim of a triangle these can dip below zero)

  /** The picture on the wall: the one that is leaving, and the one that comes */
  vec3 picture(vec2 q, float lod) { return mix(lin(textureLod(uOld, q, lod).rgb), lin(textureLod(uNew, q, lod).rgb), uFade); }

  /** What lies in this direction: the empty room as it was recorded, laid on its own walls, and the picture that hangs there now */
  vec3 reflection(vec3 p, vec3 r, float rough) {
    vec3 hi = vec3(${ROOM.half.toFixed(1)}, ${ROOM.high.toFixed(1)}, -${PASSAGE.deep.toFixed(1)}), lo = vec3(-${ROOM.half.toFixed(1)}, 0., -${ROOM.far.toFixed(1)});
    vec3 k = (mix(lo, hi, step(0., r)) - p) / (r + vec3(1e-5)); k = mix(k, vec3(1e3), step(k, vec3(0.))); float t = min(k.x, min(k.y, k.z)); vec3 h = p + r * t, d = normalize(h - uProbeAt);
    vec2 at = vec2(atan(d.x, -d.z) / 6.2831853 + .5, asin(d.y) / 3.14159265 + .5); float blur = rough * t / max(distance(h, uProbeAt), .5), lod = clamp(log2((1. + blur * 120.) * float(textureSize(uProbeA, 0).x) / 1024.), 0., 6.); // (phones have it at half the size)
    vec3 c = lin(textureLod(uProbeA, at, lod).rgb) * uProbePeak.x * uLamps + lin(textureLod(uProbeB, at, lod).rgb) * uProbePeak.y * uLine + lin(textureLod(uProbeC, at, lod).rgb) * uProbePeak.z * uDay;
    float edge = .02 + rough * t * .55; vec2 q = (h.xy - vec2(${PRINT.x.toFixed(2)}, ${PRINT.y.toFixed(2)})) / vec2(${PRINT.wide.toFixed(2)}, ${PRINT.tall.toFixed(2)}) + .5, o = abs(q - .5) * vec2(${PRINT.wide.toFixed(2)}, ${PRINT.tall.toFixed(2)}) - vec2(${(PRINT.wide / 2).toFixed(2)}, ${(PRINT.tall / 2).toFixed(2)});
    if (h.z < -${(ROOM.far - 0.05).toFixed(2)}) c = mix(c, picture(clamp(q, .02, .98), clamp(log2(1. + edge * 260.), 0., 8.)) * uProbePeak.x * .55 * uLamps, smoothstep(edge, -edge, o.x) * smoothstep(edge, -edge, o.y) * step(.001, uFade + .002));
    return c;
  }
  /** How much of what lies that way is hidden by a box in the room */
  float behind(vec3 p, vec3 r, vec3 lo, vec3 hi, float soft) {
    vec3 a = (lo - p) / (r + vec3(1e-5)), b = (hi - p) / (r + vec3(1e-5)), n = min(a, b), f = max(a, b); float s = max(n.x, max(n.y, n.z)), e = min(f.x, min(f.y, f.z));
    return s < e && e > 0. ? smoothstep(0., soft + .02, e - s) : 0.;
  }

  float window(vec3 h, vec2 at, vec2 half_, float soft) { vec2 o = abs(h.xy - at) - half_; vec2 k = smoothstep(vec2(soft), vec2(-soft), o); return k.x * k.y * min(1., half_.y / (soft * .5 + half_.y)); }

  void main() {
    // from the street only what shows through the doorway is worth working out
    if (cameraPosition.z > 0.) { float t = cameraPosition.z / (cameraPosition.z - vP.z); vec3 h = mix(cameraPosition, vP, t); if (vP.z < -.2 && (abs(h.x) > 1.05 || h.y > 2.6)) discard; }
    if (uKind == LENS) { color = vec4(vec3(1., .88, .72) * uLamps * 5., 1.); return; }
    if (uKind == LINE) { color = vec4(uLine * mix(3.4, 1.7, smoothstep(5., 15., distance(vP, cameraPosition))) + .02, 1.); return; }
    if (uKind == DARK) { color = vec4(vec3(.0015) * uLamps, 1.); return; }
    vec3 n = normalize(vN), view = normalize(vP - cameraPosition); if (dot(n, view) > 0.) n = -n;
    vec4 t = uKind == PICTURE ? vec4(mix(lin(texture(uOld, vUv).rgb), lin(texture(uNew, vUv).rgb), uFade), 1.) : texture(map, vUv * uScale);
    if (uKind == LEAF) { t.a = (t.a - .5) / max(fwidth(t.a), .0001) + .5; if (t.a < .05) discard; }
    if (uKind == PLASTER) t.rgb = mix(textureLod(map, vUv, 12.).rgb, t.rgb, .55); // (a photographed wall is blotchier than a fresh one)
    vec3 a = uKind == PICTURE ? t.rgb * .72 : lin(t.rgb) * uTint;
    vec3 lamps, spill; float day;
    if (uPeak.z < 0.) { lamps = lin(vLight.rgb) * uPeak.x; spill = vec3(pow(max(vLight.a, 0.), 2.2) * uPeak.y); day = pow(max(vDay, 0.), 2.2) * -uPeak.z; }
    else { lamps = lin(texture(uLampsMap, vLm).rgb) * uPeak.x; spill = lin(texture(uStripMap, vLm).rgb) * uPeak.y; day = pow(texture(uDayMap, vLm).r, 2.2) * uPeak.z; }
    float rough = uSurface.x, metal = uSurface.y;
    if (uKind == PLASTER) {
      // the lamps graze the walls from above and the line from below, which brings out the trowel's marks
      vec2 relief = texture(uRelief, vUv * uScale).rg * 2. - 1.; lamps *= 1. + relief.y * .75 + relief.x * .25; spill *= 1. - relief.y * .9;
    }
    vec3 light = lamps * uLamps + spill * uLine * 1.7 + day * uDay, c = a * (1. - metal) * light;
    float nv = max(dot(-view, n), 0.), f0 = .04, gloss = max(1. - rough, .04);
    if (uKind == FLOOR) {
      // ground and polished, not a mirror: worn a little differently here and there
      // (sawn joints every three metres)
      vec2 j = abs(fract(vec2(vP.x + 1.5, vP.z + 1.5) / 3.) - .5) * 3., wide = fwidth(vP.xz); float joint = max(smoothstep(1.4975 - wide.x, 1.4985, j.x) * min(1., .004 / wide.x), smoothstep(1.4975 - wide.y, 1.4985, j.y) * min(1., .004 / wide.y)); c *= 1. - .75 * joint;
      rough *= .75 + 1.6 * smoothstep(.40, .62, t.g); vec3 r = reflect(view, n); vec3 m = reflection(vP, r, rough);
      // the bench stands in the way of some of it: its plank, and the steel under it; so does the plinth
      float hidden = behind(vP, r, vec3(-3.25, 0., -5.2), vec3(-2.85, 1., -4.8), .12);
      if (r.z < 0.) { float front = (-9.73 - vP.z) / r.z, mid = (-9.95 - vP.z) / r.z; if (front > 0.) hidden = max(hidden, window(vP + r * front, vec2(-2., .398), vec2(1.35, .0425), .006 + rough * front * .35)); if (mid > 0.) hidden = max(hidden, window(vP + r * mid, vec2(-2., .18), vec2(1.01, .18), .006 + rough * mid * .35)); }
      m = mix(m, vec3(.012, .008, .005) * uLamps, hidden);
      c = mix(c, m, (f0 + (gloss - f0) * pow(1. - nv, 5.)) * .95);
    } else if (uKind != PICTURE) {
      vec3 tone = mix(vec3(f0), a, metal); float there = clamp(dot(light, vec3(.33)) * 6., .15, 1.); vec3 m = reflection(vP, reflect(view, n), max(rough, .12)) * there; c += m * (tone + (max(vec3(gloss), tone) - tone) * pow(1. - nv, 5.)) * (uKind == PLASTER ? .4 : uKind == LEAF ? .2 : .9);
    }
    color = vec4(max(c, 0.), uKind == LEAF ? t.a : 1.);
  }`;

const KINDS: Record<string, number> = { concrete: 1, plaster: 2, paper: 3, lens: 5, strip: 6, void: 7 };

/** A poster for a project that has no picture: its name, large, on its own colour. */
function poster(title: string, color: string, font: string) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 683;
  const g = c.getContext("2d")!;
  g.fillStyle = color;
  g.fillRect(0, 0, 1024, 683);
  const words = title.toUpperCase().split(/\s+/);
  // as many lines as make the letters largest
  let best = { size: 0, lines: [title] };
  for (let n = 1; n <= Math.min(5, words.length); n++) {
    const lines: string[] = [];
    const most = words.join(" ").length / n;
    for (const w of words) {
      const last = lines[lines.length - 1];
      if (last !== undefined && (last.length + w.length / 2 < most || lines.length === n)) lines[lines.length - 1] = `${last} ${w}`;
      else lines.push(w);
    }
    g.font = `100px ${font}`;
    const size = Math.min((100 * 900) / Math.max(...lines.map((l) => g.measureText(l).width)), 540 / lines.length / 0.98, 300);
    if (size > best.size) best = { size, lines };
  }
  // its first letter, far too large for the paper, a shade deeper than the ground
  g.globalAlpha = 0.16;
  g.fillStyle = "#14110f";
  g.font = `1150px ${font}`;
  g.textBaseline = "middle";
  g.textAlign = "right";
  g.fillText(words[0][0], 1090, 300);
  g.globalAlpha = 1;
  g.textAlign = "left";
  g.font = `${best.size}px ${font}`;
  g.textBaseline = "alphabetic";
  best.lines.forEach((l, i) => g.fillText(l, 58, 683 - 70 - (best.lines.length - 1 - i) * best.size * 0.98));
  return c;
}

export function createGallery(
  renderer: THREE.WebGLRenderer,
  air: AirUniforms,
  target: THREE.WebGLRenderTarget,
  { projects, font, small, pictures, turn }: { projects: SignInput[]; font: string; small: boolean; pictures: Pictures; turn: Turn }
) {
  const entrances = createEntrances(air, projects, font, small);
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 40);
  camera.matrixAutoUpdate = camera.matrixWorldAutoUpdate = false;
  const trash: { dispose(): void }[] = [];
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  let gone = false;
  const file = async (name: string, repeat: boolean | "across" = false) => {
    const t = await pictures.load(BASE + name, (x) => {
      x.anisotropy = anisotropy;
      if (repeat) x.wrapS = THREE.RepeatWrapping;
      if (repeat === true) x.wrapT = THREE.RepeatWrapping;
    });
    if (gone) t.dispose();
    trash.push(t);
    return t;
  };

  /* what hangs on the wall */
  const plain = new THREE.DataTexture(new Uint8Array([214, 206, 194, 255]), 1, 1);
  plain.needsUpdate = true;
  trash.push(plain);
  const shared = {
    uOld: { value: plain as THREE.Texture }, uNew: { value: plain as THREE.Texture }, uFade: { value: 1 },
    uLamps: { value: 1 }, uLine: { value: new THREE.Color(1, 0.6, 0.1) }, uDay: { value: new THREE.Color(0, 0, 0) },
  };
  let wanted = "";
  const lineFrom = new THREE.Color(1, 0.6, 0.1);
  const lineTo = lineFrom.clone();
  let shows = 0;
  const hang = (c: CanvasImageSource & { width: number; height: number }) => {
    // the whole picture, as large as the frame lets it be, on its own paper
    const sheet = document.createElement("canvas");
    sheet.width = W;
    sheet.height = H;
    const g = sheet.getContext("2d")!;
    const k = Math.min(W / c.width, H / c.height);
    const most = Math.max(W / c.width, H / c.height);
    // nearly the frame's own shape: let it fill it
    const size = most / k < 1.32 ? most : k * 0.9;
    g.imageSmoothingQuality = "high";
    g.fillStyle = "#e9e3d8";
    g.fillRect(0, 0, W, H);
    g.drawImage(c, (W - c.width * size) / 2, (H - c.height * size) / 2, c.width * size, c.height * size);
    letGo(c);
    const t = once(new THREE.CanvasTexture(sheet));
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = anisotropy;
    if (shared.uOld.value !== plain && shared.uOld.value !== shared.uNew.value) shared.uOld.value.dispose();
    shared.uOld.value = shared.uNew.value;
    shared.uNew.value = t;
    shared.uFade.value = 0;
  };

  /* ------------------------------------------------------------- the room */
  const build = async () => {
    const [info, bin] = await Promise.all([json<Info>(BASE + "gallery.json"), unpack(BASE + "gallery.bin")]);
    const states = ["lamps", "strip", "day"] as const;
    const [lights, probes] = await Promise.all([Promise.all(states.map((s) => file(`light-${s}.webp`))), Promise.all(states.map((s) => file(`probe-${s}.webp`, "across")))]);
    const peaks = (p: States, sign = 1) => new THREE.Vector3(p.lamps, p.strip, p.day * sign);
    const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
    white.needsUpdate = true;
    trash.push(white);
    const pictures = new Map<string, Promise<THREE.Texture>>();
    const picture = (name?: string) => {
      if (!name) return Promise.resolve(white as THREE.Texture);
      if (!pictures.has(name)) pictures.set(name, file(name, true));
      return pictures.get(name)!;
    };
    const room = new THREE.Group();
    await Promise.all(
      info.meshes.map(async (m) => {
        const d = info.materials[m.material];
        const [map, relief] = await Promise.all([picture(d.map), picture(d.normal)]);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.BufferAttribute(new Int16Array(bin, ...m.position), 4, true));
        g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bin, ...m.normal), 4, true));
        g.setAttribute("uv", new THREE.BufferAttribute(new Int16Array(bin, ...m.uv), 2, true));
        if (m.uv1) g.setAttribute("uv1", new THREE.BufferAttribute(new Uint16Array(bin, ...m.uv1), 2, true));
        if (m.light) g.setAttribute("light", new THREE.BufferAttribute(new Uint8Array(bin, ...m.light), 4, true));
        g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, ...m.index), 1));
        const material = new THREE.RawShaderMaterial({
          glslVersion: THREE.GLSL3, vertexShader, fragmentShader,
          side: d.leafy ? THREE.DoubleSide : THREE.FrontSide,
          alphaToCoverage: !!d.leafy,
          uniforms: {
            ...shared, map: { value: map }, uRelief: { value: relief }, uLampsMap: { value: lights[0] }, uStripMap: { value: lights[1] }, uDayMap: { value: lights[2] },
            uProbeA: { value: probes[0] }, uProbeB: { value: probes[1] }, uProbeC: { value: probes[2] }, uProbePeak: { value: peaks(info.probe) }, uProbeAt: { value: new THREE.Vector3(...info.probeAt) },
            // (a day below zero says: this one's light is kept at its corners)
            uPeak: { value: m.light ? peaks(info.vertex, -1) : peaks(info.light) },
            uTint: { value: new THREE.Vector3(...(d.map ? d.tint ?? [1, 1, 1] : d.color ?? [0.5, 0.5, 0.5])) }, uScale: { value: d.map ? d.scale ?? 1 : 0 },
            uSurface: { value: new THREE.Vector2(d.rough, d.metal) }, uKind: { value: d.leafy ? 4 : KINDS[m.material] ?? 0 },
          },
        });
        trash.push(g, material);
        const mesh = new THREE.Mesh(g, material);
        mesh.frustumCulled = false;
        room.add(mesh);
      })
    );
    if (gone) return false;
    // its pictures came one at a time, and its shader is made in the background: nothing may stutter for a room nobody is in yet
    if (small) {
      // (a phone would stand still for its first picture too: so that is had between two frames, a piece at a time)
      await link(renderer, turn, [room], { camera, target });
      await linked(renderer, 4000);
      await prove(renderer, turn, [room], { camera, target });
    } else {
      const old = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      const compiled = renderer.compileAsync(room, camera, scene);
      renderer.setRenderTarget(old);
      await Promise.race([compiled, new Promise((done) => setTimeout(done, 4000))]);
    }
    if (gone) return false;
    scene.add(room);
    return true;
  };
  let loaded = false;
  let loading: Promise<boolean> | null = null;
  let settle: (there: boolean) => void = () => undefined;
  const ready = new Promise<boolean>((done) => (settle = done));
  const load = () =>
    (loading ??= build().then(
      (there) => {
        loaded = there;
        settle(there);
        return there;
      },
      (error) => {
        if (!gone) console.error("The gallery could not be fetched:", error);
        settle(false);
        return false;
      }
    ));
  /** The picture of the room behind the doors that stay shut; without it there is only a warm glow */
  const glimpse = async () => {
    const [info, lamps, strip] = await Promise.all([json<Info>(BASE + "gallery.json"), file("view-lamps.webp"), file("view-strip.webp")]);
    if (!gone) entrances.peek(lamps, strip, [info.view.lamps, info.view.strip]);
  };
  let begun = false;

  /* ------------------------------------------------------------ the visit */
  let at = -1;
  const toWorld = new THREE.Matrix4();
  const toRoom = new THREE.Matrix4();
  const point = new THREE.Vector3();
  const local = (p: { x: number; y: number; up: number }) => point.set(p.x, p.up, -p.y).applyMatrix4(toRoom);
  const inside = (p: { x: number; y: number; up: number }) => {
    if (at < 0) return false;
    const { x, y, z } = local(p);
    if (z > 0 || y < 0) return false;
    return z > -PASSAGE.deep ? Math.abs(x) < PASSAGE.half && y < PASSAGE.high : z > -ROOM.far && Math.abs(x) < ROOM.half && y < ROOM.high;
  };
  const way = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const look = new THREE.Matrix4();
  const doorway = new THREE.Box3(new THREE.Vector3(-1.75, 0, -0.1), new THREE.Vector3(1.75, 3.2, 1.4));
  let lit = { lamps: 1, day: 0 };

  return {
    /** The entrances, for the street's own scene */
    street: entrances.group,
    doors: entrances.doors,
    camera,
    /** Fetch the room (it also does so by itself, once the camera comes near the first door). Safe to call again;
     * true once it is there, false if it cannot come: then `visit` still opens the doors, but there is only the
     * picture of the room behind them, and nothing to walk into */
    load,
    ready,
    /** On a phone, to be asked for: the picture of the room behind the doors that stay shut */
    glimpse: () => glimpse().catch(() => undefined),
    get loaded() {
      return loaded;
    },
    /** Whose building is open: the room stands behind its door */
    visit(id: string | null) {
      at = id === null ? -1 : entrances.doors.findIndex((d) => d?.id === id);
      const d = at < 0 ? null : entrances.doors[at]!;
      if (d) {
        toWorld.makeRotationY(-THREE.MathUtils.degToRad(d.turn)).setPosition(d.x, d.up, -d.y);
        toRoom.copy(toWorld).invert();
        void load();
      }
    },
    get visiting() {
      return at < 0 ? null : projects[at].id;
    },
    /** The sliding doors: 0 shut, 1 open */
    set gate(open: number) {
      entrances.gate = open;
    },
    show({ color, cover, title }: Show) {
      const key = `${color}:${typeof cover === "string" ? cover : cover ? "canvas" : ""}:${title}`;
      if (key === wanted) return;
      const first = !wanted;
      wanted = key;
      lineFrom.copy(first ? lineTo.set(color) : shared.uLine.value);
      lineTo.set(color);
      const mine = ++shows;
      const up = (c: CanvasImageSource & { width: number; height: number }) => {
        if (mine === shows && !gone) hang(c);
      };
      if (!cover) up(poster(title, color, font));
      else if (typeof cover !== "string") up(cover);
      else {
        const img = new Image();
        img.decoding = "async";
        img.onload = () => up(img);
        img.onerror = () => up(poster(title, color, font));
        img.src = cover;
      }
    },
    /** Is this place (plan metres) in the passage or the room? */
    inside,
    /** From the room's own metres (x right, y up, -z into the building) to the plan, for planning where the camera goes */
    toPlan(x: number, y: number, z: number) {
      point.set(x, y, z).applyMatrix4(toWorld);
      return { x: point.x, y: -point.z, up: point.y };
    },
    /** Whether the picture on the wall has finished changing, so that nothing in the room moves */
    get settled() {
      return loaded && shared.uFade.value >= 1;
    },
    /** 0 in the street, 1 once your eyes are used to the room */
    deep: 0,
    /** 0 in the street, 1 at the doorway and beyond it */
    close: 0,
    /** Whether anything of the street can be seen: not when you stand in the room with your back to the doors */
    seesStreet: true,
    /** Call once a frame, after the city's camera is set and before anything is drawn. */
    update(eye: THREE.PerspectiveCamera, dt: number) {
      if (!begun && !small) {
        begun = true;
        glimpse().catch(() => undefined);
      }
      // coming down into the street with the doors: have the room ready before anyone asks for it
      if (!loading && eye.position.y < 30 && entrances.doors.some((d) => d && Math.hypot(d.x - eye.position.x, d.y + eye.position.z) < 60)) void load();
      const lamps = air.uLamps.value;
      const here = at >= 0 && loaded;
      const indoors = here && inside({ x: eye.position.x, y: -eye.position.z, up: eye.position.y });
      const z = at >= 0 ? local({ x: eye.position.x, y: -eye.position.z, up: eye.position.y }).z : 99;
      // an eye opens up as it comes in from the day
      this.deep = here && (indoors || Math.abs(z) < 2) ? THREE.MathUtils.smoothstep(-z, -1.2, 3.5) : 0;
      this.close = here && (indoors || (z > -0.5 && z < 5)) ? 1 - THREE.MathUtils.smoothstep(z, 0.4, 5) : 0;
      const street = THREE.MathUtils.lerp(2.1, 1.25, lamps);
      entrances.gain = street;
      lit.lamps = THREE.MathUtils.lerp(street, 1.9, this.deep);
      shared.uLamps.value = lit.lamps;
      const a = air.uAround.value;
      const day = lit.lamps / street;
      shared.uDay.value.setRGB(a[0].x + air.uSunLight.value.r * 0.12, a[0].y + air.uSunLight.value.g * 0.12, a[0].z + air.uSunLight.value.b * 0.12).multiplyScalar(0.8 * day);
      const k = dt > 0 ? Math.min(1, shared.uFade.value + dt / 0.4) : 1;
      shared.uFade.value = k;
      shared.uLine.value.copy(lineFrom).lerp(lineTo, k);
      if (k >= 1) lineFrom.copy(lineTo);
      // the wall of the house being visited opens where its doorway is
      const hole = air.uWayIn.value;
      if (at < 0) hole.set(1e6, 1e6, 0, 1);
      else {
        way.set(0, 0, -1).transformDirection(toWorld);
        const d = entrances.doors[at]!;
        hole.set(d.x, -d.y, way.x, way.z);
      }
      entrances.visit(at, here);
      this.seesStreet = true;
      if (indoors) {
        // standing inside, the street is only there through the doorway
        camera.matrixWorld.multiplyMatrices(toRoom, eye.matrixWorld);
        look.copy(camera.matrixWorld).invert().premultiply(eye.projectionMatrix);
        this.seesStreet = frustum.setFromProjectionMatrix(look).intersectsBox(doorway);
      }
      return indoors;
    },
    /** Draws the room, before the city: whatever stands in front of it in the street then covers it. `indoors` as `update` said. */
    draw(eye: THREE.PerspectiveCamera, indoors: boolean) {
      if (at < 0 || !loaded) return;
      const gl = renderer.getContext();
      camera.fov = eye.fov;
      camera.aspect = eye.aspect;
      // outside, both cameras must agree on depth to the last bit, so they share their planes
      camera.near = indoors ? 0.02 : eye.near;
      camera.far = indoors ? 40 : eye.far;
      camera.updateProjectionMatrix();
      camera.matrixWorld.multiplyMatrices(toRoom, eye.matrixWorld);
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
      if (indoors) gl.depthRange(0, 0.1);
      renderer.render(scene, camera);
      if (indoors) gl.depthRange(0.1, 1);
    },
    dispose() {
      gone = true;
      if (shared.uNew.value !== plain) shared.uNew.value.dispose();
      if (shared.uOld.value !== plain) shared.uOld.value.dispose();
      entrances.dispose();
      trash.forEach((t) => t.dispose());
    },
  };
}
export type Gallery = ReturnType<typeof createGallery>;
