import * as THREE from "three";
import { coffeeMaterial, dialMaterial, steamMaterial, steamTrail } from "./coffee";
import { AIR, MIRROR, type AirUniforms } from "./city/air";
import type { Turn } from "./warm";
import { json } from "./files";
import { rescaled, type Pictures } from "./pictures";
import type { Light } from "./sky/light";
import { roomMatrix } from "./tour";
import { unpack } from "./unpack";

/**
 * The desk by the window. Geometry, textures and light come from
 * 3d/tools/room_bake.py. Light was traced once for each source (sky, sun, lamp,
 * screen) in white, and is mixed here in the colours of the moment. The sunbeam
 * itself is drawn live, so it lies where the sun really puts it.
 */

const BASE = "desk/";
const STATES = ["sky", "sun", "lamp", "screen"] as const;
type State = (typeof STATES)[number];
/** The pictures with the light in them, by what they were made for; the kitchen's door has its own, cut from the kitchen's (door.mjs) */
type Atlas = "shell" | "things" | "room" | "house" | "door";
type Span = [offset: number, count: number];

type MeshInfo = {
  object: string;
  material: string;
  atlas: Atlas | null;
  /** Meshes of the rest of the room are in room.bin, fetched once the desk is up */
  file?: "room" | "house";
  position: Span;
  normal: Span;
  uv: Span;
  uv1?: Span;
  light_sky?: Span;
  light_sun?: Span;
  light_lamp?: Span;
  light_screen?: Span;
  index: Span;
  wide: boolean;
};
type MaterialInfo = {
  color: [number, number, number];
  rough: number;
  metal: number;
  coat: number;
  /** Clear glass, its index of refraction */
  glass?: number;
  /** A light's own surface (a bulb, a strip), and how bright */
  glow?: [number, number, number];
  map?: string;
  arm?: string;
  normal?: string;
  scale?: number;
  tint?: [number, number, number];
  bump?: number;
};
export type DeskInfo = {
  light: Record<string, number>;
  vertexLight: Record<State, number>;
  probe: Record<State, number>;
  corners: [number, number, number][];
  mug: [number, number, number];
  bulb: [number, number, number];
  wall: number;
  desk: number;
  window: { x0: number; x1: number; z0: number; z1: number };
  mullion: number;
  /** Where the window's lever turns */
  lever: [number, number, number];
  room: string;
  camera: { at: [number, number, number]; to: [number, number, number]; fov: number };
  sun: [number, number, number];
  materials: Record<string, MaterialInfo>;
  meshes: MeshInfo[];
};

/** Things a hand can hold */
export type Holdable = "lever" | "chair" | "cup" | "knob" | "carafe";

export type Desk = {
  scene: THREE.Scene;
  info: DeskInfo;
  /** Corners of the MacBook display: top left, top right, bottom right, bottom left */
  corners: THREE.Vector3[];
  /** Where a hand holds the window's lever, the top of the chair's back, or the mug's handle: the middle of
   * the bar, and the way the thumb lies along it. In the room, as things stand now. */
  grip(what: Holdable, point: THREE.Vector3, along: THREE.Vector3): void;
  /** The desk chair: 0 at the desk with you in it, 1 pulled out, 2 pushed in */
  setChair(state: number): void;
  /** The mug: where it stands (0 the desk, 1 the kitchen worktop), how far it is carried (0..1, held in
   * front of you), how far lifted to the lips of this eye (0..1) and tipped there by `tip` degrees */
  setCup(place: number, carry: number, lift: number, tip: number, eye: THREE.Camera): void;
  /** How full the mug is, 0 to 1 */
  setCoffee(level: number): void;
  /** The kitchen door, 0 shut to 1 open; the carafe: its hand's work (0..4) and how far it is tipped to pour */
  setKitchen(door: number, carafe: number, pour: number): void;
  /** The sunbeam that falls in through the window and the light in the kitchen, for other materials to be lit by: uniforms, and `beamAt` */
  readonly sun: { uniforms: Record<string, THREE.IUniform>; glsl: string };
  /** Whether the kitchen has come (it is fetched after the room) */
  readonly kitchen: boolean;
  /** Things the pointer can pick */
  targets: { laptop: THREE.Object3D[]; lamp: THREE.Object3D[]; mug: THREE.Object3D[] };
  /** The light outside, how far the lamp is on, and the colour of the MacBook's display */
  setLight(l: Light, lamp: number, screen: THREE.Color): void;
  /** 0 closed, 1 wide open; `lever` 0 down (locked) to 1 turned up */
  setWindow(open: number, lever: number): void;
  /** Once everything these things are covered with is there (they can be drawn before, in plain colours) */
  dressed(things: THREE.Object3D[]): Promise<void>;
  /** Once the light in the room is there: what everything in it is lit by */
  lit: Promise<void>;
  /** Fetch the rest of the room. It is put in the scene when `place` says so, or else at once. Null if it could not come */
  furnish(place?: Place): Promise<THREE.Object3D | null>;
  /** And the kitchen behind it; or only its door, for someone who will never go in. After the room */
  equip(place?: Place, doorOnly?: boolean): Promise<THREE.Object3D | null>;
  /** The files those two will ask for, to be sent for ahead of them (files.ts) */
  files(part: "room" | "house" | "door"): string[];
  /** The reflections, made ready before anything is drawn (they are part of every surface's shader) */
  reflections(): boolean;
  /** `puff` 0 to 1 adds a burst of steam; `hours` is the visitor's clock, for the watch */
  update(seconds: number, puff: number, hours: number): void;
  dispose(): void;
};

/** The layer for things on the desk that cannot be drawn yet (on a phone): only their shadows can be seen */
export const HELD = 3;

/** Gets a part that came late ready to be seen, and comes back when it may be */
export type Place = (part: THREE.Object3D) => Promise<void>;

const linear = /* glsl */ `
  uniform vec3 uLights[4];
  vec3 mixLight(vec3 sky, vec3 sun, vec3 lamp, vec3 screen, vec4 peak) {
    vec3 g = vec3(2.2);
    vec3 o = vec3(0.); // at the rim of a triangle these can dip below zero
    return pow(max(sky, o), g) * peak.x * uLights[0] + pow(max(sun, o), g) * peak.y * uLights[1] + pow(max(lamp, o), g) * peak.z * uLights[2] + pow(max(screen, o), g) * peak.w * uLights[3];
  }
  /** On a phone, each source by itself: by day the lamp is off, at night there is no sun, and their pictures need not be read */
  vec3 lightOf(vec3 c, float peak, vec3 source) { return pow(max(c, vec3(0.)), vec3(2.2)) * peak * source; }
  bool shines(vec3 source) { return source.x + source.y + source.z > 0.; }
`;

const BEAM = /* glsl */ `
  uniform vec3 uBeam, uBeamDir, uSpecial; uniform float uThin; uniform mat4 uBeamAt; uniform highp sampler2DShadow uBeamMap; varying vec3 vRoom;
  float beamAt(vec3 p, vec3 n) {
    float flat_ = 1. - abs(dot(n, uBeamDir)); vec4 q = uBeamAt * vec4(p + n * (.0012 + .0035 * flat_), 1.); vec3 s = q.xyz * .5 + .5; if (s.x < 0. || s.y < 0. || s.x > 1. || s.y > 1.) return 0.;
    float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), sum = 0.;
    #include <beam_edge>
    for (int i = 0; i < 9; i++) { float r = sqrt((float(i) + .5) / 9.) * .00115, t = a + float(i) * 2.39996; sum += texture(uBeamMap, vec3(s.xy + vec2(cos(t), sin(t)) * r, s.z - .00022)); }
    return sum / 9.;
  }
`;
/** On a phone the outermost three are asked first: where they agree this is no edge, and there is nothing to soften */
const BEAM_EDGE = /* glsl */ `
    for (int i = 6; i < 9; i++) { float r = sqrt((float(i) + .5) / 9.) * .00115, t = a + float(i) * 2.39996; sum += texture(uBeamMap, vec3(s.xy + vec2(cos(t), sin(t)) * r, s.z - .00022)); }
    if (sum < .001 || sum > 2.999) return sum / 3.; sum = 0.;
`;

/** Where the reflections were recorded from, in the room. */
const PROBE = new THREE.Vector3(0.05, 1.02, -0.12);

/* Where the hands hold things, each in the thing's own frame; the thumb lies along the axis. */
/** The lever, between where it turns and its end */
const LEVER_GRIP = new THREE.Vector3(0, -0.052, 0.013);
const LEVER_AXIS = new THREE.Vector3(0, 1, 0);
/** The middle of the rounded top of the chair's back, right of its centre, from the chair's foot (as it was baked) */
const CHAIR_GRIP = new THREE.Vector3(0.134 - 0.05, 1.157, 0.83 - 0.56);
const CHAIR_AXIS = new THREE.Vector3(0.993, 0, 0.122);
/** The mug's handle, its outer upright, from the foot of the mug */
const CUP_GRIP = new THREE.Vector3(0.0547, 0.05, 0.0291);
const CUP_AXIS = new THREE.Vector3(0, 1, 0);
const CUP_HANDLE = new THREE.Vector3(0.883, 0, 0.469).normalize();
/** The kitchen door's lever, on the bedroom side, from the hinge (closed): thumb towards its free end, so
 * the left hand comes down on top of it */
const KNOB_GRIP = new THREE.Vector3(0.62, 1.02, -0.073);
const KNOB_AXIS = new THREE.Vector3(-1, 0, 0);
/** The carafe: its handle (an upright bar on its +x side) and its spout (the far rim), from the middle of its foot */
const CARAFE_GRIP = new THREE.Vector3(0.093, 0.085, 0);
const CARAFE_AXIS = new THREE.Vector3(0, 1, 0);
const CARAFE_SPOUT = new THREE.Vector3(-0.066, 0.15, 0);
/** The mug's inside: radius by height from its foot, for the coffee's surface */
const INSIDE = (h: number) => (h >= 0.03 ? 0.0365 : h >= 0.016 ? 0.0345 + (h - 0.016) / 0.014 * 0.002 : 0.026 + Math.max(0, h - 0.008) / 0.008 * 0.0085);
const UP = new THREE.Vector3(0, 1, 0);
const tv = Array.from({ length: 11 }, () => new THREE.Vector3());
const tm = [new THREE.Matrix4(), new THREE.Matrix4()];
const tq = new THREE.Quaternion();
const tq2 = new THREE.Quaternion();

/** The card has its own copy of a shape: once it has been handed over, and nothing here reads it again, ours can go */
function letGo(geometry: THREE.BufferGeometry) {
  for (const part of [geometry.index, ...Object.values(geometry.attributes)])
    if (part instanceof THREE.BufferAttribute) part.onUpload(() => (part.array = new Uint8Array(0)));
}

export const deskInfo = () => json<DeskInfo>(BASE + "desk.json");

export async function createDesk(renderer: THREE.WebGLRenderer, info: DeskInfo, air: AirUniforms, small: boolean, pictures: Pictures, turn: Turn): Promise<Desk> {
  const bin = await unpack(BASE + "desk.bin");
  (THREE.ShaderChunk as unknown as Record<string, string>).beam_edge = small ? BEAM_EDGE : "";

  const trash: { dispose(): void }[] = [];
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const textures = new Map<string, Promise<THREE.Texture>>();
  const texture = (file: string, color: boolean, repeat = 1) => {
    const key = `${file}:${color}`;
    const known = textures.get(`${key}:${repeat}`) ?? textures.get(key);
    const t = known
      ? known.then((x) => {
          if (x.repeat.x === repeat) return x;
          const twin = rescaled(x, repeat);
          trash.push(twin);
          return twin;
        })
      : pictures.load(BASE + file, (x) => {
          x.wrapS = x.wrapT = THREE.RepeatWrapping;
          x.repeat.setScalar(repeat);
          x.anisotropy = maxAniso;
          x.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
          trash.push(x);
        });
    if (!known) textures.set(key, t);
    textures.set(`${key}:${repeat}`, t);
    return t;
  };
  const plain = (file: string) =>
    pictures.load(BASE + file, (x) => {
      x.anisotropy = maxAniso;
      trash.push(x);
    });
  // (until a picture is there, a single dot stands in for it: the shaders can be got ready with that)
  const plainPicture = (r: number, g: number, b: number, color: boolean) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    trash.push(t);
    return t;
  };
  const white = plainPicture(255, 255, 255, true);
  const flat = plainPicture(128, 128, 255, false);
  const unlit: THREE.Texture = plainPicture(0, 0, 0, false);

  const lights = { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) };
  /** The kitchen's lights, as a share of the lamp light they were baked with: on after dark whatever the desk lamp is */
  const kitchenFill = { value: 0 };
  const kitchenLit = (info as DeskInfo & { kitchen?: { light?: { sky: number[]; lamp: number[] } } }).kitchen?.light ?? null;
  const noFill = { value: 0 };
  /** How far the mug is from its place on the desk, where its light was baked: away, it takes the room's light */
  const cupAway = { value: 0 };
  /** and how far off its coaster, which was baked with the mug's shadow on it */
  const cupGone = { value: 0 };
  /** and whether that is the kitchen, with the light there is on the worktop where it stands (from quiet.py) */
  const inKitchen = { value: 0 };
  /** From the room into the mug's own frame, its foot at the origin */
  const cupFrame = { value: new THREE.Matrix4() };
  const kitchenLight = { value: new THREE.Vector3() };
  const peaks = (of: (s: State) => number) => new THREE.Vector4(...(STATES.map(of) as [number, number, number, number]));
  /** The light as it was recorded for one part of the home; asked for when `there` is first looked at */
  const lightOf = (a: Atlas) => {
    const maps = STATES.map(() => ({ value: unlit }));
    let coming: Promise<unknown> | null = null;
    return {
      maps,
      peak: peaks((s) => info.light[`${a === "door" ? "house" : a}-${s}`]),
      get there() {
        return (coming ??= Promise.all(STATES.map((s, i) => plain(`light-${a}-${s}.webp`).then((t) => (maps[i].value = t)))));
      },
    };
  };
  const atlases = { shell: lightOf("shell"), things: lightOf("things"), room: lightOf("room"), house: lightOf("house"), door: lightOf("door") };
  const probes = STATES.map(() => unlit);
  const lit = Promise.all([atlases.shell.there, atlases.things.there, ...STATES.map((s, i) => plain(`probe-${s}.webp`).then((t) => (probes[i] = t)))]).then(() => {
    shown = ""; // (the reflections are made of these)
  });
  lit.catch(() => undefined); // (whoever waits for it is told)

  /* -------------------------------------------------------- reflections */
  const pmrem = new THREE.PMREMGenerator(renderer);
  const blend = new THREE.WebGLRenderTarget(small ? 512 : 1024, small ? 256 : 512, { type: THREE.HalfFloatType });
  const blendScene = new THREE.Scene();
  const blendCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const { x0, x1, z0, z1 } = info.window;
  const blendMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...air,
      maps: { value: probes },
      peak: { value: peaks((s) => info.probe[s]) },
      uLights: lights,
      uTurn: { value: new THREE.Matrix3().setFromMatrix4(roomMatrix) },
      uFrom: { value: PROBE },
      uHole: { value: new THREE.Vector4(x0, x1, z0, z1) },
      uWall: { value: new THREE.Vector2(info.wall - 0.19, info.mullion) },
    },
    vertexShader: `out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `${AIR} ${MIRROR} ${linear} in vec2 v; out vec4 color; uniform sampler2D maps[4]; uniform vec4 peak, uHole; uniform mat3 uTurn; uniform vec3 uFrom; uniform vec2 uWall;
      void main() {
        vec3 c = mixLight(texture(maps[0], v).rgb, texture(maps[1], v).rgb, texture(maps[2], v).rgb, texture(maps[3], v).rgb, peak);
        // what is behind the glass is not what was there when the room was recorded
        float a = (v.x - .5) * 6.2831853, e = (v.y - .5) * 3.14159265; vec3 d = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
        if (d.z < 0.) { vec3 p = uFrom + d * (uWall.x - uFrom.z) / d.z; if (p.x > uHole.x && p.x < uHole.y && p.y > uHole.z && p.y < uHole.w && abs(p.x - uWall.y) > .04) {
          vec3 w = normalize(uTurn * d); c = w.y > .03 ? sky(w, 2.) : haze(uAround[0] * .30 + uSunLight * .10 + vec3(1., .7, .4) * uLamps * .05, vec3(-1264., 92., -645.) + w * 900.); } }
        color = vec4(c, 1.);
      }`,
    depthTest: false,
  });
  blendScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), blendMaterial));
  blend.texture.mapping = THREE.EquirectangularReflectionMapping;
  let env: THREE.WebGLRenderTarget | null = null;
  /** The light the reflections were last made in */
  let shown = "";
  const scene = new THREE.Scene();
  const reflect = () => {
    const old = renderer.getRenderTarget();
    const tone = renderer.toneMapping;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(blend);
    renderer.render(blendScene, blendCamera);
    renderer.setRenderTarget(old);
    const next = pmrem.fromEquirectangular(blend.texture);
    renderer.toneMapping = tone;
    scene.environment = next.texture;
    env?.dispose();
    env = next;
  };

  /* ------------------------------------------------------------ sunbeam */
  const size = small ? 1024 : 2048;
  // (over the twelve metres of the beam sixteen bits are steps of a fifth of a millimetre)
  const beamDepth = new THREE.DepthTexture(size, size, small ? THREE.UnsignedShortType : THREE.UnsignedIntType);
  beamDepth.compareFunction = THREE.LessEqualCompare;
  beamDepth.minFilter = beamDepth.magFilter = THREE.LinearFilter;
  const beamMap = new THREE.WebGLRenderTarget(size, size, { depthTexture: beamDepth, ...(small && { format: THREE.RedFormat }) });
  trash.push(beamMap, beamDepth);
  const beam = { uBeam: { value: new THREE.Color(0, 0, 0) }, uBeamDir: { value: new THREE.Vector3(0, 1, 0) }, uBeamMap: { value: beamDepth }, uBeamAt: { value: new THREE.Matrix4() } };
  const beamCamera = new THREE.OrthographicCamera(-1.45, 1.45, 1.45, -1.45, 0, 12);
  /** The opening in the wall, inside and out: all the sun there is comes through it */
  const holeCorners = [info.wall, info.wall - 0.24].flatMap((z) =>
    [[info.window.x0, info.window.z0], [info.window.x1, info.window.z0], [info.window.x1, info.window.z1], [info.window.x0, info.window.z1]].map(([x, y]) => new THREE.Vector3(x, y, z))
  );
  const holeMiddle = new THREE.Vector3((info.window.x0 + info.window.x1) / 2, (info.window.z0 + info.window.z1) / 2, info.wall - 0.12);
  const seen = new THREE.Vector3();
  const shadowScene = new THREE.Scene();
  const black = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  trash.push(black);
  // the wall around the window, for the sun to come through
  for (const [l, r, d, t] of [[-5, x0, 0, 6], [x1, 5, 0, 6], [x0, x1, -1, z0], [x0, x1, z1, 6]]) {
    const g = new THREE.BoxGeometry(r - l, t - d, 0.24);
    trash.push(g);
    const wall = new THREE.Mesh(g, black);
    wall.position.set((l + r) / 2, (d + t) / 2, info.wall - 0.12);
    shadowScene.add(wall);
  }
  let beamKey = "";
  let opened = 0;
  const shine = () => {
    const dir = beam.uBeamDir.value;
    const key = [dir.x, dir.y, dir.z, opened, leverTurn.rotation.z, chairAt, cupAt].map((v) => v.toFixed(3)).join();
    // without a sun there is nothing to draw, but the map must exist before anything reads it
    if (key === beamKey || (beamKey && beam.uBeam.value.r + beam.uBeam.value.g < 0.004)) return;
    beamKey = key;
    // look down the sunlight at the window, just wide enough for the light it lets in, wherever in the room that lands
    beamCamera.position.copy(holeMiddle).addScaledVector(dir, 3);
    beamCamera.lookAt(holeMiddle);
    beamCamera.updateMatrixWorld();
    let l = Infinity, r = -Infinity, b = Infinity, t = -Infinity;
    for (const c of holeCorners) {
      seen.copy(c).applyMatrix4(beamCamera.matrixWorldInverse);
      l = Math.min(l, seen.x); r = Math.max(r, seen.x); b = Math.min(b, seen.y); t = Math.max(t, seen.y);
    }
    Object.assign(beamCamera, { left: l - 0.06, right: r + 0.06, bottom: b - 0.06, top: t + 0.06 });
    beamCamera.updateProjectionMatrix();
    beam.uBeamAt.value.multiplyMatrices(beamCamera.projectionMatrix, beamCamera.matrixWorldInverse);
    const old = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(beamMap);
    renderer.clear();
    scene.overrideMaterial = black;
    beamCamera.layers.set(0);
    beamCamera.layers.enable(HELD);
    renderer.render(scene, beamCamera);
    scene.overrideMaterial = null;
    renderer.render(shadowScene, beamCamera);
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };

  /* ---------------------------------------------------------- materials */
  const materials = new Map<string, THREE.Material>();
  /** When the pictures on each of them are there */
  const dressed = new Map<THREE.Material, Promise<unknown>>();
  const materialFor = (m: MeshInfo) => {
    const key = `${m.material}:${m.atlas}`;
    const known = materials.get(key);
    if (known) return known;
    const d = info.materials[m.material];
    const leafy = /^(potted|pachira|shelfplant)/.test(m.material);
    const shade = m.material === "shade" || m.material === "lantern";
    const thin = m.material === "linen" || leafy || shade;
    // clear glass (the carafe): mostly what is behind it, and the reflections on it
    const clear = !!d.glass;
    // a flat painted door, seen from a hand's length: its light is read over a few texels round about, as
    // there is no detail that small in it, only the steps of the picture it is stored in
    const soft = m.material === "doorpaint" && !!m.atlas;
    // the kitchen has no window: its own lights are always on, whether or not the desk lamp is
    const kitchen = m.file === "house" && m.object !== "doorleaf";
    const ceramic = m.material === "ceramic";
    // the desk chair's pads are covered in an office chair's mesh: holes, a seam all round, and it lets some light through
    const mesh_ = m.material === "charcoal";
    // cloth is covered in fine fibres, which catch the light along its edges
    const fuzzy = mesh_ ? 0.025 : /^(forest|sage|mustard|oatmeal|knit)$/.test(m.material) ? 0.05 : 0;
    const mat = new THREE.MeshStandardMaterial({
      transparent: clear,
      opacity: clear ? 0.2 : 1,
      depthWrite: !clear,
      // a varnish is only a smoother surface here
      roughness: d.arm ? 1 : d.rough * (1 - d.coat * 0.35),
      metalness: d.arm ? (m.material.startsWith("desk_lamp") ? 1 : 0) : d.metal,
      // only thin things show both sides; the rest would fight where two parts touch
      side: thin ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: leafy ? 0.5 : 0,
    });
    mat.color.setRGB(...(d.map ? d.tint ?? [1, 1, 1] : d.color));
    // (glass lets the light through rather than catching it: what shows is what it reflects)
    if (clear) mat.color.setScalar(0.02);
    const keys = m.material === "keys";
    // the gaps between the keys are too narrow for the light map to say anything true
    const well = m.material === "keywell";
    mat.map = mat.roughnessMap = mat.metalnessMap = white;
    mat.normalMap = flat;
    const atlas = m.atlas && atlases[m.atlas];
    const pictured = Promise.all([
      d.map && texture(d.map, !keys, d.scale ?? 1).then((t) => (mat.map = t)),
      d.arm && texture(d.arm, false, d.scale ?? 1).then((t) => (mat.roughnessMap = mat.metalnessMap = t)),
      d.normal && texture(d.normal, false, d.scale ?? 1).then((t) => (mat.normalMap = t)),
      atlas && atlas.there,
    ]);
    pictured.catch(() => undefined); // (whoever waits for it is told)
    dressed.set(mat, pictured);
    mat.normalScale.setScalar(d.normal ? d.bump ?? 1 : 0);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, {
        uGlow: { value: shade ? new THREE.Vector3(1.9, 1.25, 0.72) : d.glow ? new THREE.Vector3(...d.glow).multiplyScalar(0.45) : new THREE.Vector3() },
        uSteady: { value: d.glow ? 1 : 0 },
        uFill: kitchen ? kitchenFill : noFill,
        uAway: ceramic ? cupAway : m.material === "cork" ? cupGone : noFill,
        uMug: cupFrame,
        uInKitchen: m.material === "cork" ? noFill : inKitchen, uFuzz: { value: fuzzy },
        uKitchenLight: kitchenLight, uThin: { value: thin ? 0.45 : 0 }, uSpecial: { value: new THREE.Vector3(well ? 0 : 1, well ? 0 : keys ? 0.12 : mesh_ ? 0.2 : 1, keys ? 1 : 0) }, uLights: lights, uPeak: { value: atlas ? atlas.peak : peaks((s) => info.vertexLight[s]) }, ...beam });
      if (atlas) {
        atlas.maps.forEach((t, i) => (shader.uniforms[`uLight${i}`] = t));
      }
      const varyings = atlas
        ? "varying vec2 vLightUv;"
        : "varying vec3 vLightA; varying vec3 vLightB; varying vec3 vLightC; varying vec3 vLightD;";
      shader.vertexShader = shader.vertexShader
        .replace(
          "#include <common>",
          `#include <common>\nvarying vec3 vRoom;\n${varyings}\n${
            atlas
              ? "attribute vec2 lightUv;"
              : "attribute vec3 lightA; attribute vec3 lightB; attribute vec3 lightC; attribute vec3 lightD;"
          }`
        )
        .replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>\nvRoom = (modelMatrix * vec4(transformed, 1.)).xyz;\n${
            atlas ? "vLightUv = lightUv;" : "vLightA = lightA; vLightB = lightB; vLightC = lightC; vLightD = lightD;"
          }`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>\n${linear}\n${varyings}\n${BEAM}\nuniform vec4 uPeak; uniform vec3 uGlow; uniform float uSteady, uFill, uAway, uInKitchen, uFuzz; uniform vec3 uKitchenLight;${ceramic ? " uniform mat4 uMug;" : ""}\n${
            atlas ? "uniform sampler2D uLight0, uLight1, uLight2, uLight3;" : ""
          }`
        )
        .replace(
          "#include <lights_fragment_maps>",
          `vec3 baked = ${
            atlas && soft
              ? // (only from texels close in brightness: one far off belongs to something else, beyond the door's edge)
                "mixLight(texture2D(uLight0, vLightUv).rgb, texture2D(uLight1, vLightUv).rgb, texture2D(uLight2, vLightUv).rgb, texture2D(uLight3, vLightUv).rgb, uPeak); { vec3 sum = baked; float n = 1., c = dot(baked, vec3(.33)) + .002; for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { if (i == 0 && j == 0) continue; vec2 o = vLightUv + vec2(float(i), float(j)) * 5. / vec2(textureSize(uLight0, 0)); vec3 t = mixLight(texture2D(uLight0, o).rgb, texture2D(uLight1, o).rgb, texture2D(uLight2, o).rgb, texture2D(uLight3, o).rgb, uPeak); float w = 1. - smoothstep(.12, .3, abs(dot(t, vec3(.33)) + .002 - c) / c); sum += t * w; n += w; } baked = sum / n; }"
              : atlas && !small
                ? "mixLight(texture2D(uLight0, vLightUv).rgb, texture2D(uLight1, vLightUv).rgb, texture2D(uLight2, vLightUv).rgb, texture2D(uLight3, vLightUv).rgb, uPeak)"
              : atlas
                ? "vec3(0.); if (shines(uLights[0])) baked += lightOf(texture2D(uLight0, vLightUv).rgb, uPeak.x, uLights[0]); if (shines(uLights[1])) baked += lightOf(texture2D(uLight1, vLightUv).rgb, uPeak.y, uLights[1]); if (shines(uLights[2])) baked += lightOf(texture2D(uLight2, vLightUv).rgb, uPeak.z, uLights[2]); if (shines(uLights[3])) baked += lightOf(texture2D(uLight3, vLightUv).rgb, uPeak.w, uLights[3])"
                : "mixLight(vLightA, vLightB, vLightC, vLightD, uPeak)"
          };
          // (lit by lights that are on whatever the desk lamp is: as much of their light as with it on)
          ${small ? "if (uFill > 0.) " : ""}baked += pow(max(${atlas ? "texture2D(uLight2, vLightUv).rgb" : "vLightC"}, vec3(0.)), vec3(2.2)) * uPeak.z * max(vec3(uFill) - uLights[2], vec3(0.));
          #ifdef USE_ENVMAP
          // (a thing carried away from where its light was baked: the light all round, without the shadows of its place)
          // (on the kitchen worktop, the kitchen's own light there: most on top, less on the sides, little underneath)
          if (uAway > 0.) { vec3 around = getIBLIrradiance(geometryNormal) / PI; float up = inverseTransformDirection(geometryNormal, viewMatrix).y; vec3 there = uKitchenLight * max(.06, .42 + .4 * up); baked = mix(baked, mix(around, there, uInKitchen), uAway); }
          ${
            ceramic
              ? // the inside of the mug was baked full of coffee, so it is black below that line: lit from its mouth instead, less the deeper
                "vec3 at_ = (uMug * vec4(vRoom, 1.)).xyz; if (at_.y > .005 && at_.y < .0895 && dot(at_.xz, at_.xz) < .0372 * .0372) { vec3 mouth = normalize((viewMatrix * vec4(uMug[0].y, uMug[1].y, uMug[2].y, 0.)).xyz); vec3 there = mix(getIBLIrradiance(mouth) / PI, uKitchenLight, uInKitchen) * vec3(1., .92, .80) * exp((at_.y - .092) / .05); baked = mix(baked, there, max(uAway, smoothstep(.0888, .0845, at_.y))); }"
              : ""
          }
          #endif
          irradiance += baked * PI;
          reflectedLight.indirectDiffuse += baked * uFuzz * (.2 + pow(1. - saturate(dot(geometryNormal, geometryViewDir)), 3.));
          // a lamp's shade shines with the bulb inside it; a bulb that is always on, always
          totalEmissiveRadiance += uGlow * (uSteady > .5 ? vec3(1.) : uLights[2]);
          if (uBeam.r + uBeam.g > .004) {
            IncidentLight ray; ray.color = uBeam * PI * ${mesh_ ? ".5 * " : ""}beamAt(vRoom, inverseTransformDirection(geometryNormal, viewMatrix)); ray.direction = normalize((viewMatrix * vec4(uBeamDir, 0.)).xyz); ray.visible = true;
            reflectedLight.directDiffuse += ray.color * material.diffuseColor * RECIPROCAL_PI * uThin * max(0., dot(-geometryNormal, ray.direction));
            RE_Direct(ray, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
          }
          // corners the light does not reach should not shine either
          float reach = smoothstep(0., .16, dot(baked, vec3(.33)) / max(.004, dot(uLights[0] + uLights[2] * .35, vec3(.33))));
          #ifdef USE_ENVMAP
          radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * mix(.3, 1., reach);
          #endif
          irradiance *= uSpecial.x; radiance *= uSpecial.y;`
        );
      if (mesh_)
        shader.fragmentShader = shader.fragmentShader.replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          { // (the pads lie flat on their pictures, in metres: the back 47 by 56 cm, the seat 50 by 48)
            vec2 at_ = vMapUv / ${(d.scale ?? 1).toFixed(1)}, rim = abs(at_) - (vRoom.y > .6 ? vec2(.235, .28) : vec2(.25, .24)) + .075; float in_ = length(max(rim, 0.)) + min(max(rim.x, rim.y), 0.) - .075;
            vec2 hole = at_ / vec2(.0062, .0046); hole.x += .5 * mod(floor(hole.y), 2.); float open_ = smoothstep(.34, .16, length((fract(hole) - .5) * vec2(.85, 1.)));
            diffuseColor.rgb *= mix(.80, 1.12 - .85 * open_, smoothstep(.85, .35, max(fwidth(at_.x) / .0062, fwidth(at_.y) / .0046))) * (1. - .65 * exp(-pow((in_ + .026) / .0022, 2.))) * (1. + .35 * smoothstep(.016, 0., abs(in_ + .012)));
          }`
        );
      // the keys' picture only says where the letters are
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        "vec4 drawn = texture2D(map, vMapUv); diffuseColor = uSpecial.z > .5 ? vec4(mix(vec3(.014), vec3(.72), drawn.r), 1.) : diffuseColor * drawn;"
      );
    };
    mat.customProgramCacheKey = () => (atlas ? (soft ? "atlas-soft" : ceramic ? "atlas-mug" : mesh_ ? "atlas-mesh" : "atlas") : "vertex");
    materials.set(key, mat);
    trash.push(mat);
    return mat;
  };

  /* --------------------------------------------------------------- meshes */
  const sash = new THREE.Group();
  const hinge = info.window.x1 - 0.049;
  sash.position.set(hinge, 0, info.wall - 0.16);
  scene.add(sash);
  const targets: Desk["targets"] = { laptop: [], lamp: [], mug: [] };
  const coffee = coffeeMaterial(lights, {
    uWindow: { value: new THREE.Vector4(x0, x1, z0, z1) },
    uPlane: { value: new THREE.Vector2(info.wall - 0.19, info.mullion) },
    uBulb: { value: new THREE.Vector3(...info.bulb) },
    uCup: cupFrame,
    uMiddle: { value: new THREE.Vector3() },
    uInKitchen: inKitchen,
    uKitchenLight: kitchenLight,
  });
  const dial = dialMaterial(lights, beam.uBeam);
  trash.push(coffee, dial);

  // the lever turns where its stem goes through the sash
  const leverTurn = new THREE.Group();
  const pivot = new THREE.Vector3(...info.lever);
  leverTurn.position.copy(pivot).sub(sash.position);
  sash.add(leverTurn);
  let gone = false;
  // the chair and the mug can be moved, each about its own foot
  const CHAIR = new THREE.Vector3(0.05, 0, 0.56);
  const chair = new THREE.Group();
  chair.position.copy(CHAIR);
  let chairAt = 0;
  const CUP = new THREE.Vector3(info.mug[0], info.desk + 0.006, info.mug[2]);
  const cup = new THREE.Group();
  cup.position.copy(CUP);
  scene.add(cup);
  let cupAt = 0;
  // the coffee keeps its own surface level however the mug is held
  const SURFACE = info.mug[1] - CUP.y;
  const liquid = new THREE.Group();
  scene.add(liquid);
  let level = 1;
  // the kitchen door turns on its hinge; the carafe stands on its plate (both come with the kitchen)
  const houseInfo = info as DeskInfo & { door?: { hinge: [number, number, number] }; carafe?: { base: [number, number, number] } };
  const HINGE = new THREE.Vector3(...(houseInfo.door?.hinge ?? [1.12, 0, 3.383]));
  const doorTurn = new THREE.Group();
  doorTurn.position.copy(HINGE);
  const CARAFE = new THREE.Vector3(...(houseInfo.carafe?.base ?? [1.9, 0.94, 7.02]));
  const carafe = new THREE.Group();
  carafe.position.copy(CARAFE);
  const COUNTER = new THREE.Vector3(1.55, 0.92, 7.0);
  let hasKitchen = false;
  // a thin stream of coffee from the spout, while it pours
  const streamGeometry = new THREE.CylinderGeometry(0.0032, 0.0026, 1, 10, 1, true);
  streamGeometry.translate(0, -0.5, 0);
  const stream = new THREE.Mesh(streamGeometry, new THREE.MeshStandardMaterial({ color: 0x2a1408, roughness: 0.15, metalness: 0 }));
  // (seen, but too small to see, until the kitchen is first drawn: so its shader is ready before the first pour)
  stream.scale.setScalar(1e-4);
  scene.add(stream);
  trash.push(streamGeometry, stream.material as THREE.Material);
  const build = (m: MeshInfo, bin: ArrayBuffer, into: THREE.Object3D) => {
    const g = new THREE.BufferGeometry();
    const attr = (name: string, array: THREE.TypedArray, size: number, normalized = false) =>
      g.setAttribute(name, new THREE.BufferAttribute(array, size, normalized));
    attr("position", new Float32Array(bin, m.position[0], m.position[1]), 3);
    attr("normal", new Int8Array(bin, m.normal[0], m.normal[1]), 4, true);
    attr("uv", new Float32Array(bin, m.uv[0], m.uv[1]), 2);
    if (m.uv1) attr("lightUv", new Uint16Array(bin, m.uv1[0], m.uv1[1]), 2, true);
    if (m.light_sky && m.light_sun && m.light_lamp && m.light_screen) {
      attr("lightA", new Uint8Array(bin, ...m.light_sky), 4, true);
      attr("lightB", new Uint8Array(bin, ...m.light_sun), 4, true);
      attr("lightC", new Uint8Array(bin, ...m.light_lamp), 4, true);
      attr("lightD", new Uint8Array(bin, ...m.light_screen), 4, true);
    }
    g.setIndex(
      new THREE.BufferAttribute(
        m.wide ? new Uint32Array(bin, m.index[0], m.index[1]) : new Uint16Array(bin, m.index[0], m.index[1]),
        1
      )
    );
    trash.push(g);
    const material =
      m.object === "coffee"
        ? coffee
        : m.object === "dial"
          ? dial
        : m.object === "display"
          ? new THREE.MeshBasicMaterial({ color: 0x000000 })
          : materialFor(m);
    const mesh = new THREE.Mesh(g, material);
    mesh.name = m.object;
    // see-through things are drawn last, over what is behind them (the stage's second layer)
    if ((material as THREE.Material).transparent) mesh.layers.set(1);
    if (m.object === "sash") {
      mesh.position.copy(sash.position).negate();
      sash.add(mesh);
    } else if (/^chair(metal|plastic|fabric)$/.test(m.object)) {
      mesh.position.copy(CHAIR).negate();
      chair.add(mesh);
    } else if (m.object === "coffee") {
      mesh.position.set(-CUP.x, -CUP.y - SURFACE, -CUP.z);
      liquid.add(mesh);
    } else if (/^(mug|handle)$/.test(m.object)) {
      mesh.position.copy(CUP).negate();
      cup.add(mesh);
    } else if (m.object === "doorleaf") {
      mesh.position.copy(HINGE).negate();
      doorTurn.add(mesh);
    } else if (m.object === "carafe") {
      mesh.position.copy(CARAFE).negate();
      carafe.add(mesh);
    } else if (m.object === "lever") {
      mesh.position.copy(pivot).negate();
      leverTurn.add(mesh);
    } else {
      into.add(mesh);
    }
    if (/^(laptop|lid|keys|display)/.test(m.object)) targets.laptop.push(mesh);
    if (m.object === "lamp") targets.lamp.push(mesh);
    if (/^(mug|handle|coffee|coaster)/.test(m.object)) targets.mug.push(mesh);
    return mesh;
  };
  for (const m of info.meshes) if (!m.file) build(m, bin, scene);
  const dress = async (things: THREE.Object3D[]) => {
    const on = new Set<Promise<unknown> | undefined>();
    for (const thing of things) thing.traverse((o) => o instanceof THREE.Mesh && on.add(dressed.get(o.material)));
    await Promise.all(Array.from(on));
  };

  /* --------------------------------------------- the rest of the room, later */
  // Seen only on the way home and from outside: it need not hold up the desk.
  const furnished = new THREE.Group();
  furnished.add(chair);
  /** Part of the room from a file of its own: built, covered and lit, and then put in the scene */
  const add = async (part: THREE.Object3D, list: MeshInfo[], file: ArrayBuffer, place?: Place) => {
    const make = (m: MeshInfo) => {
      const { geometry } = build(m, file, part);
      geometry.computeBoundingSphere();
      if (small) letGo(geometry);
    };
    // (a phone builds the furniture a piece at a time, between two frames)
    for (const m of list) small ? await turn(() => make(m)) : make(m);
    await dress([part]);
    if (gone) return null;
    await place?.(part);
    if (gone) return null;
    scene.add(part);
    beamKey = ""; // the sun falls on the furniture too
    return part;
  };
  const furnish = (place?: Place) =>
    unpack(BASE + info.room)
      .then((file) => (gone ? null : add(furnished, info.meshes.filter((m) => m.file === "room"), file, place)))
      .catch((error) => {
        console.error("The room could not be furnished:", error);
        return null;
      });
  const equip = async (place?: Place, doorOnly = false) => {
    const house = new THREE.Group();
    house.add(doorTurn, carafe);
    try {
      const [file, list] = await Promise.all([
        unpack(BASE + (doorOnly ? "door.bin" : "house.bin")),
        doorOnly ? json<MeshInfo[]>(BASE + "door.json") : info.meshes.filter((m) => m.file === "house"),
      ]);
      if (gone || !list.length) return null;
      const there = await add(house, list, file, place);
      hasKitchen = !!there && !doorOnly;
      return there;
    } catch (error) {
      console.error("The kitchen could not be fetched:", error);
      return null;
    }
  };

  const files = (part: "room" | "house" | "door") => {
    const list = part === "door" ? ["door.json", "door.bin"] : [part === "room" ? info.room : "house.bin"];
    list.push(...STATES.map((s) => `light-${part}-${s}.webp`));
    for (const m of info.meshes) {
      if (m.file !== part) continue;
      const { map, arm, normal } = info.materials[m.material];
      // (the plant's are on the desk already)
      for (const f of [map, arm, normal]) if (f && !list.includes(f) && !textures.has(`${f}:true`) && !textures.has(`${f}:false`)) list.push(f);
    }
    return list.map((f) => BASE + f);
  };

  /* ---------------------------------------------------------------- glass */
  const glass = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uLights: lights },
    vertexShader: `varying vec3 vPos; varying vec3 vNormalW; void main() {
      vec4 w = modelMatrix * vec4(position, 1.); vPos = w.xyz; vNormalW = normalize(mat3(modelMatrix) * normal);
      gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `varying vec3 vPos; varying vec3 vNormalW; uniform vec3 uLights[4];
      void main() {
        vec3 v = normalize(vPos - cameraPosition);
        float f = .02 + .98 * pow(1. - abs(dot(v, normalize(vNormalW))), 5.);
        // the room behind you, faintly: warm when the lamp is on
        vec3 room = uLights[0] * .05 + uLights[2] * .10;
        gl_FragColor = vec4(room * 1.6 + uLights[0] * .5 * f, clamp(f * .5 + .022, 0., .6));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  trash.push(glass);
  const pane = (a: number, b: number) => {
    const g = new THREE.PlaneGeometry(b - a, z1 - z0 - 0.1);
    trash.push(g);
    const p = new THREE.Mesh(g, glass);
    p.position.set((a + b) / 2, (z0 + z1) / 2, info.wall - 0.19);
    p.renderOrder = 2;
    return p;
  };
  scene.add(pane(x0 + 0.045, info.mullion - 0.026));
  const moving = pane(info.mullion + 0.07, x1 - 0.09);
  moving.position.sub(sash.position);
  sash.add(moving);

  /* ---------------------------------------------------------------- steam */
  const steam = steamMaterial(lights, beam.uBeam);
  const steams: THREE.Mesh[] = [];
  trash.push(steam);
  const puff = new THREE.PlaneGeometry(0.17, 0.3, 1, 24);
  puff.translate(0, 0.15, 0);
  trash.push(puff);
  for (const i of [0, 1]) {
    const p = new THREE.Mesh(puff, steam);
    p.renderOrder = 5 + i;
    // (it is drawn where the coffee was a moment ago, not where it hangs in the scene)
    p.frustumCulled = false;
    p.onBeforeRender = () => {
      steam.uniforms.uSeed.value = i * 7.3;
      steam.uniformsNeedUpdate = true;
    };
    scene.add(p);
    steams.push(p);
  }
  const trail = steamTrail(steam);
  /** How strongly the coffee steams now, and when the steam was last moved on */
  let hot = 1;
  let steamedAt = 0;

  /** Up to the lips, handle to the right, its top tipped towards the face */
  const liftCup = (lift: number, tip: number, eye: THREE.Camera) => {
    const ex = tv[0].set(1, 0, 0).transformDirection(eye.matrixWorld);
    const ey = tv[1].set(0, 1, 0).transformDirection(eye.matrixWorld);
    const ez = tv[2].set(0, 0, 1).transformDirection(eye.matrixWorld);
    const a = THREE.MathUtils.degToRad(tip);
    const up = tv[3].copy(ey).multiplyScalar(Math.cos(a)).addScaledVector(ez, Math.sin(a)).normalize();
    const handle = tv[4].copy(ex).addScaledVector(ez, 0.35);
    handle.addScaledVector(up, -handle.dot(up)).normalize();
    tm[0].makeBasis(handle, up, tv[5].crossVectors(handle, up));
    tm[1].makeBasis(CUP_HANDLE, UP, tv[6].crossVectors(CUP_HANDLE, UP)).transpose();
    tq.setFromRotationMatrix(tm[0].multiply(tm[1]));
    // just under the eyes, where the rim and the coffee in it can be seen
    const mouth = tv[7].set(0.01, -0.06, -0.16).applyMatrix4(eye.matrixWorld);
    const rim = tv[8].set(0, 0.092, 0).applyQuaternion(tq);
    const from = tv[9].copy(cup.position);
    const turned = tq2.copy(cup.quaternion);
    cup.position.copy(from).lerp(mouth.sub(rim), lift);
    cup.quaternion.copy(turned).slerp(tq, lift);
  };
  /** The coffee's surface: level whatever the mug does, as high as it is full, never past the rim */
  const pourInto = () => {
    cup.updateMatrixWorld();
    const axis = tv[10].set(0, 1, 0).applyQuaternion(cup.quaternion);
    const cos = Math.max(0.2, axis.y);
    const h = 0.009 + (SURFACE - 0.009) * level;
    liquid.visible = level > 0.02;
    // across the tipped mug the level surface is an ellipse, longer the more it leans
    const slope = Math.sqrt(1 - cos * cos);
    const rimLow = 0.092 * cos - 0.0405 * slope;
    const y = Math.min(h * cos, rimLow - 0.004);
    liquid.position.copy(cup.position).addScaledVector(axis, y / cos);
    const r = INSIDE(Math.min(h, 0.088)) / 0.0364;
    if (slope > 0.01) {
      const towards = Math.atan2(axis.x, axis.z);
      liquid.rotation.set(0, towards, 0);
      liquid.scale.set(r, 1, r / cos);
    } else {
      liquid.rotation.set(0, 0, 0);
      liquid.scale.set(r, 1, r);
    }
    // what the surface mirrors depends on where it is, and on the mug round it
    cupFrame.value.copy(cup.matrixWorld).invert();
    (coffee.uniforms.uMiddle.value as THREE.Vector3).copy(liquid.position);
  };

  const outward = new THREE.Vector3(0, 0, -1).transformDirection(roomMatrix);
  const toRoom = new THREE.Matrix3().setFromMatrix4(roomMatrix.clone().invert());
  const v = new THREE.Vector3();
  let reflectedAt = -1e9;
  // the sunbeam's map, drawn once now: the curtain and the shades read it, and must find it there even
  // when the shaders are got ready before the first picture
  shine();
  return {
    scene,
    info,
    corners: info.corners.map((c) => new THREE.Vector3(...c)),
    targets,
    dressed: dress,
    lit,
    furnish,
    equip,
    files,
    reflections: () => !!scene.environment,
    sun: { uniforms: { ...beam, uKitchenLight: kitchenLight }, glsl: BEAM },
    setLight(l, lamp, screen) {
      const [sky, sun, bulb, glow] = lights.value;
      // the half of the sky that the window faces
      sky.copy(l.around[0]).addScaledVector(l.around[1], outward.x).addScaledVector(l.around[2], 0.12).addScaledVector(l.around[3], outward.z).multiplyScalar(1.9);
      sky.addScaledVector(v.set(1, 0.66, 0.42), l.lamps * l.night * 0.02);
      const dir = beam.uBeamDir.value.copy(l.key).applyMatrix3(toRoom);
      const facing = Math.max(0, -dir.z) * THREE.MathUtils.smoothstep(dir.y, 0.03, 0.1);
      beam.uBeam.value.copy(l.keyColor).multiplyScalar(0.86 * (facing > 0 ? THREE.MathUtils.smoothstep(dir.y, 0.03, 0.1) : 0) * (1 - 0.45 * THREE.MathUtils.smoothstep(l.now.weather.cloud, 0.25, 0.6)));
      // an eye, or a camera set for the desk, opens up indoors, and takes the blue out of the sky light
      const open = 6;
      sky.lerp(v.set(1.04, 1, 0.94).multiplyScalar(sky.dot(v.clone().set(0.2126, 0.7152, 0.0722))), 0.6);
      sun.set(beam.uBeam.value.r, beam.uBeam.value.g, beam.uBeam.value.b).multiplyScalar((facing / 0.85) * open * 0.6);
      sky.multiplyScalar(open);
      bulb.setScalar(lamp * 1.25);
      // (by day the kitchen's lights come with the daylight bake; after dark with the lamp's)
      kitchenFill.value = 1.25 * (1 - THREE.MathUtils.smoothstep(sky.dot(v.set(0.2126, 0.7152, 0.0722)), 0.5, 2.5));
      if (kitchenLit) {
        const lampOn = Math.max(bulb.x, kitchenFill.value);
        kitchenLight.value.set(...(kitchenLit.sky as [number, number, number])).multiply(sky).add(v.set(...(kitchenLit.lamp as [number, number, number])).multiplyScalar(lampOn));
      }
      dial.uniforms.uLume.value = l.night;
      glow.set(screen.r, screen.g, screen.b).multiplyScalar(0.9);
      shine();
      const key = [...lights.value.flatMap((c) => c.toArray()), dir.x, l.now.weather.cloud].map((c) => c.toFixed(2)).join();
      // (while the lamp or the display changes colour a phone makes new reflections ten times a second, not at every picture)
      const now = performance.now();
      if (key !== shown && (!small || now - reflectedAt > 95)) {
        shown = key;
        reflectedAt = now;
        reflect();
      }
    },
    get kitchen() {
      return hasKitchen;
    },
    grip(what, point, along) {
      const [thing, at_, dir] = {
        lever: [leverTurn, LEVER_GRIP, LEVER_AXIS],
        chair: [chair, CHAIR_GRIP, CHAIR_AXIS],
        cup: [cup, CUP_GRIP, CUP_AXIS],
        knob: [doorTurn, KNOB_GRIP, KNOB_AXIS],
        carafe: [carafe, CARAFE_GRIP, CARAFE_AXIS],
      }[what] as [THREE.Object3D, THREE.Vector3, THREE.Vector3];
      thing.updateWorldMatrix(true, false);
      point.copy(at_).applyMatrix4(thing.matrixWorld);
      along.copy(dir).transformDirection(thing.matrixWorld);
    },
    setChair(state) {
      chairAt = state;
      // seated at the desk, pulled out towards whoever pulls it, or pushed in square
      const k = Math.min(1, state), j = Math.max(0, Math.min(1, state - 1));
      chair.position.set(CHAIR.x + 0.04 * k - 0.06 * j, 0, CHAIR.z + 0.18 * k - 0.34 * j);
      chair.rotation.y = -0.16 * k + 0.28 * j;
    },
    setCup(place, carry, lift, tip, eye) {
      cupAt = place * 7 + carry * 3 + lift + tip * 0.001;
      cupAway.value = Math.min(1, place + carry);
      cupGone.value = Math.min(1, place + carry * 3 + lift * 4);
      inKitchen.value = kitchenLit ? place : 0;
      // steam only gathers over a hot, full mug standing still
      hot = lift < 0.02 && carry < 0.02 ? THREE.MathUtils.smoothstep(level, 0.04, 0.14) : 0;
      const base = place > 0.5 ? COUNTER : CUP;
      eye.updateMatrixWorld();
      // where it stands, or carried upright in front of you, handle to the right
      cup.position.copy(base);
      // (on the worktop it stands as it was carried there, facing into the kitchen: handle to your right)
      if (place > 0.5) cup.quaternion.setFromAxisAngle(UP, Math.PI + 0.2);
      else cup.quaternion.identity();
      if (carry > 0) {
        const held = tv[0].set(0.15, -0.44, -0.36).applyMatrix4(eye.matrixWorld);
        const yaw = Math.atan2(tv[1].set(0, 0, -1).transformDirection(eye.matrixWorld).x, -tv[1].z);
        tq.setFromAxisAngle(UP, -yaw + 0.2);
        cup.position.lerp(held, carry);
        cup.quaternion.slerp(tq, carry);
      }
      if (lift > 0) liftCup(lift, tip, eye);
      pourInto();
    },
    setCoffee(value) {
      level = value;
    },
    setKitchen(door, carafeWork, pour) {
      doorTurn.rotation.y = -door * THREE.MathUtils.degToRad(95);
      // the carafe: up off its plate and over the mug, tipped so its spout is above the mug's middle
      const lift = carafeWork <= 1 || carafeWork >= 3.5 ? 0 : carafeWork < 1.5 ? THREE.MathUtils.smoothstep(carafeWork, 1, 1.5) : carafeWork < 2.5 ? 1 : 1 - THREE.MathUtils.smoothstep(carafeWork, 2.5, 3);
      const tilt = THREE.MathUtils.degToRad(72) * pour;
      tq.setFromAxisAngle(tv[0].set(0, 0, 1), tilt);
      const spout = tv[1].copy(CARAFE_SPOUT).applyQuaternion(tq);
      const over = tv[2].set(COUNTER.x, COUNTER.y + 0.092 + 0.07, COUNTER.z).sub(spout);
      // (first drawn out from under the maker's head, towards you, then up and across)
      const ready = tv[3].set(COUNTER.x + 0.12, COUNTER.y + 0.2, CARAFE.z - 0.16);
      const out = tv[6].copy(CARAFE).add(tv[7].set(0, 0.012, -0.2));
      const aim = tv[4].copy(ready).lerp(over, THREE.MathUtils.smoothstep(pour, 0, 0.35));
      carafe.position.copy(CARAFE).lerp(out, THREE.MathUtils.smoothstep(lift, 0, 0.45)).lerp(aim, THREE.MathUtils.smoothstep(lift, 0.35, 1));
      carafe.quaternion.identity().slerp(tq, lift);
      // the stream, from the spout straight down into the mug
      const flowing = pour > 0.36 && lift > 0.95; // (once the spout is over the mug)
      stream.visible = flowing;
      if (flowing) {
        carafe.updateMatrixWorld();
        const top = tv[5].copy(CARAFE_SPOUT).applyMatrix4(carafe.matrixWorld);
        const bottom = COUNTER.y + 0.009 + (SURFACE - 0.009) * level;
        stream.position.copy(top);
        stream.scale.set(1, Math.max(0.01, top.y - bottom), 1);
      }
    },
    setWindow(open, lever) {
      sash.rotation.y = -open * 1.72; // swings out over the street
      leverTurn.rotation.z = lever * Math.PI * 0.5; // from hanging down to pointing at the hinge
      opened = open;
      shine();
    },
    update(seconds, puff, hours) {
      dial.uniforms.uHours.value = hours;
      coffee.uniforms.uTime.value = seconds;
      steam.uniforms.uTime.value = seconds;
      steam.uniforms.uPuff.value = puff;
      const steaming = trail(v.copy(liquid.position).setY(liquid.position.y - 0.004), hot, seconds - steamedAt);
      steamedAt = seconds;
      for (const p of steams) p.visible = steaming;
    },
    dispose() {
      gone = true;
      trash.forEach((t) => t.dispose());
      blend.dispose();
      env?.dispose();
      pmrem.dispose();
    },
  };
}
