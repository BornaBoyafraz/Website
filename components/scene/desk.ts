import * as THREE from "three";
import { coffeeMaterial, dialMaterial, steamMaterial } from "./coffee";
import { AIR, MIRROR, type AirUniforms } from "./city/air";
import type { Light } from "./sky/light";
import { roomMatrix } from "./tour";
import { unpack } from "./unpack";

/**
 * The desk by the window. Geometry, textures and light come from
 * 3d/tools/room_bake.py. Light was traced once for each source (sky, sun, lamp,
 * screen) in white, and is mixed here in the colours of the moment. The sunbeam
 * itself is drawn live, so it lies where the sun really puts it.
 */

const BASE = "/scene/desk/";
const STATES = ["sky", "sun", "lamp", "screen"] as const;
type State = (typeof STATES)[number];
type Span = [offset: number, count: number];

type MeshInfo = {
  object: string;
  material: string;
  atlas: "shell" | "things" | null;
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
  camera: { at: [number, number, number]; to: [number, number, number]; fov: number };
  sun: [number, number, number];
  materials: Record<string, MaterialInfo>;
  meshes: MeshInfo[];
};

export type Desk = {
  scene: THREE.Scene;
  info: DeskInfo;
  /** Corners of the MacBook display: top left, top right, bottom right, bottom left */
  corners: THREE.Vector3[];
  /** Things the pointer can pick */
  targets: { laptop: THREE.Object3D[]; lamp: THREE.Object3D[]; mug: THREE.Object3D[] };
  /** The light outside, how far the lamp is on, and the colour of the MacBook's display */
  setLight(l: Light, lamp: number, screen: THREE.Color): void;
  /** 0 closed, 1 wide open */
  setWindow(open: number): void;
  /** `puff` 0 to 1 adds a burst of steam; `hours` is the visitor's clock, for the watch */
  update(seconds: number, puff: number, hours: number): void;
  dispose(): void;
};

const linear = /* glsl */ `
  uniform vec3 uLights[4];
  vec3 mixLight(vec3 sky, vec3 sun, vec3 lamp, vec3 screen, vec4 peak) {
    vec3 g = vec3(2.2);
    vec3 o = vec3(0.); // at the rim of a triangle these can dip below zero
    return pow(max(sky, o), g) * peak.x * uLights[0] + pow(max(sun, o), g) * peak.y * uLights[1] + pow(max(lamp, o), g) * peak.z * uLights[2] + pow(max(screen, o), g) * peak.w * uLights[3];
  }
`;

const BEAM = /* glsl */ `
  uniform vec3 uBeam, uBeamDir, uSpecial; uniform float uThin; uniform mat4 uBeamAt; uniform highp sampler2DShadow uBeamMap; varying vec3 vRoom;
  float beamAt(vec3 p, vec3 n) {
    float flat_ = 1. - abs(dot(n, uBeamDir)); vec4 q = uBeamAt * vec4(p + n * (.0012 + .0035 * flat_), 1.); vec3 s = q.xyz * .5 + .5; if (s.x < 0. || s.y < 0. || s.x > 1. || s.y > 1.) return 0.;
    float a = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), sum = 0.;
    for (int i = 0; i < 9; i++) { float r = sqrt((float(i) + .5) / 9.) * .00115, t = a + float(i) * 2.39996; sum += texture(uBeamMap, vec3(s.xy + vec2(cos(t), sin(t)) * r, s.z - .00022)); }
    return sum / 9.;
  }
`;

/** Where the reflections were recorded from, in the room. */
const PROBE = new THREE.Vector3(0.05, 1.02, -0.12);

export async function createDesk(renderer: THREE.WebGLRenderer, air: AirUniforms, small: boolean): Promise<Desk> {
  const [info, bin] = await Promise.all([
    fetch(BASE + "desk.json").then((r) => r.json() as Promise<DeskInfo>),
    unpack(BASE + "desk.bin"),
  ]);

  const loader = new THREE.TextureLoader().setPath(BASE);
  const trash: { dispose(): void }[] = [];
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const textures = new Map<string, Promise<THREE.Texture>>();
  const texture = (file: string, color: boolean, repeat = 1) => {
    const key = `${file}:${color}:${repeat}`;
    let t = textures.get(key);
    if (!t) {
      t = loader.loadAsync(file).then((x) => {
        x.wrapS = x.wrapT = THREE.RepeatWrapping;
        x.repeat.setScalar(repeat);
        x.anisotropy = maxAniso;
        x.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        trash.push(x);
        return x;
      });
      textures.set(key, t);
    }
    return t;
  };
  const plain = async (file: string) => {
    const x = await loader.loadAsync(file);
    x.colorSpace = THREE.NoColorSpace;
    x.anisotropy = maxAniso;
    trash.push(x);
    return x;
  };

  const lights = { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) };
  const peaks = (of: (s: State) => number) => new THREE.Vector4(...(STATES.map(of) as [number, number, number, number]));
  const [atlases, probes] = await Promise.all([
    Promise.all(
      (["shell", "things"] as const).map(async (a) => ({
        name: a,
        maps: await Promise.all(STATES.map((s) => plain(`light-${a}-${s}.webp`))),
        peak: peaks((s) => info.light[`${a}-${s}`]),
      }))
    ),
    Promise.all(STATES.map((s) => plain(`probe-${s}.webp`))),
  ]);

  /* -------------------------------------------------------- reflections */
  const pmrem = new THREE.PMREMGenerator(renderer);
  const blend = new THREE.WebGLRenderTarget(1024, 512, { type: THREE.HalfFloatType });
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
  const beamDepth = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
  beamDepth.compareFunction = THREE.LessEqualCompare;
  beamDepth.minFilter = beamDepth.magFilter = THREE.LinearFilter;
  const beamMap = new THREE.WebGLRenderTarget(size, size, { depthTexture: beamDepth });
  trash.push(beamMap, beamDepth);
  const beam = { uBeam: { value: new THREE.Color(0, 0, 0) }, uBeamDir: { value: new THREE.Vector3(0, 1, 0) }, uBeamMap: { value: beamDepth }, uBeamAt: { value: new THREE.Matrix4() } };
  const beamCamera = new THREE.OrthographicCamera(-1.45, 1.45, 1.45, -1.45, 0, 8);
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
    const key = [dir.x, dir.y, dir.z, opened].map((v) => v.toFixed(3)).join();
    // without a sun there is nothing to draw, but the map must exist before anything reads it
    if (key === beamKey || (beamKey && beam.uBeam.value.r + beam.uBeam.value.g < 0.004)) return;
    beamKey = key;
    beamCamera.position.set(0.08, info.desk + 0.1, -0.5).addScaledVector(dir, 4);
    beamCamera.lookAt(0.08, info.desk + 0.1, -0.5);
    beamCamera.updateMatrixWorld();
    beamCamera.updateProjectionMatrix();
    beam.uBeamAt.value.multiplyMatrices(beamCamera.projectionMatrix, beamCamera.matrixWorldInverse);
    const old = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(beamMap);
    renderer.clear();
    scene.overrideMaterial = black;
    beamCamera.layers.set(0);
    renderer.render(scene, beamCamera);
    scene.overrideMaterial = null;
    renderer.render(shadowScene, beamCamera);
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };

  /* ---------------------------------------------------------- materials */
  const plainPicture = (r: number, g: number, b: number, color: boolean) => {
    const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1);
    t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.needsUpdate = true;
    trash.push(t);
    return t;
  };
  const white = plainPicture(255, 255, 255, true);
  const flat = plainPicture(128, 128, 255, false);
  const materials = new Map<string, THREE.Material>();
  const materialFor = async (m: MeshInfo) => {
    const key = `${m.material}:${m.atlas}`;
    const known = materials.get(key);
    if (known) return known;
    const d = info.materials[m.material];
    const mat = new THREE.MeshStandardMaterial({
      // a varnish is only a smoother surface here
      roughness: d.arm ? 1 : d.rough * (1 - d.coat * 0.35),
      metalness: d.arm ? (m.material.startsWith("desk_lamp") ? 1 : 0) : d.metal,
      // only thin things show both sides; the rest would fight where two parts touch
      side: m.material === "linen" || m.material.startsWith("potted") ? THREE.DoubleSide : THREE.FrontSide,
      alphaTest: m.material.startsWith("potted") ? 0.5 : 0,
    });
    mat.color.setRGB(...(d.map ? d.tint ?? [1, 1, 1] : d.color));
    const keys = m.material === "keys";
    // the gaps between the keys are too narrow for the light map to say anything true
    const well = m.material === "keywell";
    const [map, arm, normal] = await Promise.all([
      d.map ? texture(d.map, !keys, d.scale ?? 1) : white,
      d.arm ? texture(d.arm, false, d.scale ?? 1) : white,
      d.normal ? texture(d.normal, false, d.scale ?? 1) : flat,
    ]);
    mat.map = map;
    mat.roughnessMap = arm;
    mat.metalnessMap = arm;
    mat.normalMap = normal;
    mat.normalScale.setScalar(d.normal ? d.bump ?? 1 : 0);
    const atlas = atlases.find((a) => a.name === m.atlas);
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, { uThin: { value: m.material === "linen" || m.material.startsWith("potted") ? 0.45 : 0 }, uSpecial: { value: new THREE.Vector3(well ? 0 : 1, well ? 0 : keys ? 0.12 : 1, keys ? 1 : 0) }, uLights: lights, uPeak: { value: atlas ? atlas.peak : peaks((s) => info.vertexLight[s]) }, ...beam });
      if (atlas) {
        atlas.maps.forEach((t, i) => (shader.uniforms[`uLight${i}`] = { value: t }));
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
          `#include <common>\n${linear}\n${varyings}\n${BEAM}\nuniform vec4 uPeak;\n${
            atlas ? "uniform sampler2D uLight0, uLight1, uLight2, uLight3;" : ""
          }`
        )
        .replace(
          "#include <lights_fragment_maps>",
          `vec3 baked = ${
            atlas
              ? "mixLight(texture2D(uLight0, vLightUv).rgb, texture2D(uLight1, vLightUv).rgb, texture2D(uLight2, vLightUv).rgb, texture2D(uLight3, vLightUv).rgb, uPeak)"
              : "mixLight(vLightA, vLightB, vLightC, vLightD, uPeak)"
          };
          irradiance += baked * PI;
          if (uBeam.r + uBeam.g > .004) {
            IncidentLight ray; ray.color = uBeam * PI * beamAt(vRoom, inverseTransformDirection(geometryNormal, viewMatrix)); ray.direction = normalize((viewMatrix * vec4(uBeamDir, 0.)).xyz); ray.visible = true;
            reflectedLight.directDiffuse += ray.color * material.diffuseColor * RECIPROCAL_PI * uThin * max(0., dot(-geometryNormal, ray.direction));
            RE_Direct(ray, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
          }
          // corners the light does not reach should not shine either
          float reach = smoothstep(0., .16, dot(baked, vec3(.33)) / max(.004, dot(uLights[0] + uLights[2] * .35, vec3(.33))));
          radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness) * mix(.3, 1., reach);
          irradiance *= uSpecial.x; radiance *= uSpecial.y;`
        );
      // the keys' picture only says where the letters are
      shader.fragmentShader = shader.fragmentShader.replace(
        "#include <map_fragment>",
        "vec4 drawn = texture2D(map, vMapUv); diffuseColor = uSpecial.z > .5 ? vec4(mix(vec3(.014), vec3(.72), drawn.r), 1.) : diffuseColor * drawn;"
      );
    };
    mat.customProgramCacheKey = () => (atlas ? "atlas" : "vertex");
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
  const coffee = coffeeMaterial(lights, beam.uBeam);
  const dial = dialMaterial(lights, beam.uBeam);
  trash.push(coffee, dial);

  await Promise.all(
    info.meshes.map(async (m) => {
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
            : await materialFor(m);
      const mesh = new THREE.Mesh(g, material);
      mesh.name = m.object;
      if (m.object === "sash") {
        mesh.position.copy(sash.position).negate();
        sash.add(mesh);
      } else {
        scene.add(mesh);
      }
      if (/^(laptop|lid|keys|display)/.test(m.object)) targets.laptop.push(mesh);
      if (m.object === "lamp") targets.lamp.push(mesh);
      if (/^(mug|handle|coffee|coaster)/.test(m.object)) targets.mug.push(mesh);
    })
  );

  /* ------------------------------------------- the rest of the room, plain */
  // Not traced: only seen from outside, through the window
  {
    const backdrop = new THREE.ShaderMaterial({
      uniforms: { uLights: lights },
      vertexShader: `varying vec3 vP; varying vec3 vN; void main() { vP = position; vN = normal; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`,
      fragmentShader: `varying vec3 vP; varying vec3 vN; uniform vec3 uLights[4];
        float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float box(vec2 p, vec2 a, vec2 b) { return step(a.x, p.x) * step(p.x, b.x) * step(a.y, p.y) * step(p.y, b.y); }
        void main() {
          vec3 P = vP, a = vec3(.74, .72, .69); float glow = 0.;
          if (vN.y > .5) {
            // oak boards, and a rug where the chair stands
            float board = floor(P.x / .19), plank = h(vec2(board, floor((P.z + board * .7) / 1.3)));
            a = vec3(.26, .17, .10) * (.78 + .4 * plank) * (1. - .35 * smoothstep(.012, 0., abs(fract(P.x / .19) - .5) * .19 - .088));
            float rug = box(P.xz, vec2(-.75, -.1), vec2(.95, 1.9)); a = mix(a, vec3(.32, .07, .06) * (.85 + .15 * step(.5, fract((P.x + P.z) * 6.))) * (1. - .45 * box(P.xz, vec2(-.65, 0.), vec2(.85, 1.8)) * step(.12, abs(fract(P.x * 2.) - .5) - .3)), rug);
          } else if (vN.y < -.5) {
            a = vec3(.82, .81, .79); glow = smoothstep(.22, .18, length(P.xz - vec2(0., 1.3)));
          } else {
            a *= 1. - .03 * step(.5, fract(P.y * 7. + P.x)); // a little texture in the paint
            if (P.y < .1) a = vec3(.86, .85, .82); // skirting
            if (vN.z < -.5) {
              float door = box(P.xy, vec2(1.05, 0.), vec2(1.95, 2.1)), frame_ = door * (1. - box(P.xy, vec2(1.12, 0.), vec2(1.88, 2.03)));
              a = mix(a, mix(vec3(.30, .20, .13) * (.9 + .1 * step(.5, fract(P.y * 3.))), vec3(.85, .84, .81), frame_), door);
              float print_ = box(P.xy, vec2(-1.55, 1.05), vec2(-.35, 1.85)), inner = box(P.xy, vec2(-1.5, 1.1), vec2(-.4, 1.8));
              vec3 art = mix(vec3(.85, .60, .30), vec3(.12, .20, .34), smoothstep(1.2, 1.7, P.y + .2 * sin(P.x * 5.))) * (1. - .5 * step(P.y, 1.25 + .1 * step(.4, fract(P.x * 4.))));
              a = mix(a, mix(vec3(.04), art, inner), print_);
            }
          }
          // corners gather shade
          float edge = min(min(P.x + 2.4, 2.4 - P.x), min(min(P.y, 2.75 - P.y), min(P.z + .86, 3.4 - P.z)));
          a *= .62 + .38 * smoothstep(0., .45, edge);
          vec3 lamp = vec3(.66, 1.24, -.645) - P; float window_ = exp(-(P.z + .86) * .32) * (.55 + .45 * smoothstep(0., 2.5, P.y));
          vec3 l = uLights[0] * .32 * window_ + uLights[2] * vec3(1., .72, .46) * (1.3 / (1. + dot(lamp, lamp) * .9) + .10) + uLights[3] * .03 * exp(-length(P - vec3(-.06, .9, -.45)));
          gl_FragColor = vec4(a * l + vec3(1., .9, .75) * glow * (.6 + 2. * uLights[2].x), 1.);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    trash.push(backdrop);
    const W = 2.4, H = 2.75, front = info.wall, back = 3.4;
    const plane = (w: number, h: number, at: [number, number, number], turn: [number, number, number]) => {
      const g = new THREE.PlaneGeometry(w, h);
      trash.push(g);
      const p = new THREE.Mesh(g, backdrop);
      p.position.set(...at);
      p.rotation.set(...turn);
      scene.add(p);
    };
    plane(2 * W, back - front, [0, 0, (front + back) / 2], [-Math.PI / 2, 0, 0]); // floor
    plane(2 * W, back - front, [0, H, (front + back) / 2], [Math.PI / 2, 0, 0]); // ceiling
    plane(2 * W, H, [0, H / 2, back], [0, Math.PI, 0]); // back wall
    plane(back - front, H, [-W, H / 2, (front + back) / 2], [0, Math.PI / 2, 0]);
    plane(back - front, H, [W, H / 2, (front + back) / 2], [0, -Math.PI / 2, 0]);
  }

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
  trash.push(steam);
  const puff = new THREE.PlaneGeometry(0.17, 0.3, 1, 24);
  puff.translate(0, 0.15, 0);
  trash.push(puff);
  for (const i of [0, 1]) {
    const p = new THREE.Mesh(puff, steam);
    p.position.set(info.mug[0], info.mug[1] - 0.004, info.mug[2] + (i - 0.5) * 0.02);
    p.renderOrder = 5 + i;
    p.onBeforeRender = () => {
      steam.uniforms.uSeed.value = i * 7.3;
      steam.uniformsNeedUpdate = true;
    };
    scene.add(p);
  }

  const outward = new THREE.Vector3(0, 0, -1).transformDirection(roomMatrix);
  const toRoom = new THREE.Matrix3().setFromMatrix4(roomMatrix.clone().invert());
  const v = new THREE.Vector3();
  let shown = "";
  return {
    scene,
    info,
    corners: info.corners.map((c) => new THREE.Vector3(...c)),
    targets,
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
      dial.uniforms.uLume.value = l.night;
      glow.set(screen.r, screen.g, screen.b).multiplyScalar(0.9);
      shine();
      const key = [...lights.value.flatMap((c) => c.toArray()), dir.x, l.now.weather.cloud].map((c) => c.toFixed(2)).join();
      if (key !== shown) {
        shown = key;
        reflect();
      }
    },
    setWindow(open) {
      sash.rotation.y = -open * 1.72; // swings out over the street
      opened = open;
      shine();
    },
    update(seconds, puff, hours) {
      dial.uniforms.uHours.value = hours;
      coffee.uniforms.uTime.value = seconds;
      steam.uniforms.uTime.value = seconds;
      steam.uniforms.uPuff.value = puff;
    },
    dispose() {
      trash.forEach((t) => t.dispose());
      blend.dispose();
      env?.dispose();
      pmrem.dispose();
    },
  };
}
