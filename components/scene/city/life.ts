import * as THREE from "three";
import { AIR, SHEEN, type AirUniforms } from "./air";
import type { CityData, Street } from "./buildings";
import { doorAt, hidesDoor } from "./doors";
import { LAMP_GAP, TRACKS } from "./ground";
import type { Now } from "../sky/now";
import { inTower } from "../tour";
import { json } from "../files";
import { once } from "../sheet";
import { unpack } from "../unpack";
import type { Turn } from "../warm";

/** Everything that moves or grows: traffic, people, trees, lamps and signals. */

type Span = [number, number];
type Part = { position: Span; normal: Span; index: Span; uv?: Span };
type Models = Record<string, Part & { leaves?: Part }>;

/** A vehicle near the camera, for the ear (see ambience.ts). Plan metres, `turn` in radians clockwise from north. */
export type Passing = {
  /** Which one it is */
  car: object;
  kind: "car" | "truck" | "bus" | "streetcar";
  x: number;
  y: number;
  turn: number;
  /** Metres a second, and how hard it is pulling away, 0 to 1 */
  v: number;
  pull: number;
  /** How long it is, and how far off it can be told apart from the rest */
  long: number;
  reach: number;
};
/** `busy`: how much of the day's traffic is out, 0 to 1 */
export type Traffic = { near: Passing[]; busy: number };

export type Life = {
  group: THREE.Group;
  casters: THREE.Group;
  /** The vehicles nearest to the camera, kept up to date with every update */
  traffic: Traffic;
  /** Dress everyone for the weather, and the trees for the season */
  setMood(now: Now): void;
  /** For a phone that is too slow: 0 everyone is out, 3 fewer than half of them, and the plain models a little closer by */
  shed(level: number): void;
  update(seconds: number, dt: number, camera: THREE.PerspectiveCamera): void;
  dispose(): void;
};

/* ------------------------------------------------------------- instances */

class Crowd {
  readonly a: Float32Array;
  readonly b: Float32Array;
  n = 0;
  /** The first so many stand still, and were sent before */
  private fixed = 0;
  private sent = 0;
  /** The shape that throws their shadows, where that is another one */
  shade: THREE.InstancedBufferGeometry | null = null;
  private ia: THREE.InstancedBufferAttribute;
  private ib: THREE.InstancedBufferAttribute;
  readonly geometry = new THREE.InstancedBufferGeometry();
  constructor(readonly max: number, bin: ArrayBuffer, part: Part) {
    this.a = new Float32Array(max * 4);
    this.b = new Float32Array(max * 4);
    this.ia = new THREE.InstancedBufferAttribute(this.a, 4);
    this.ib = new THREE.InstancedBufferAttribute(this.b, 4);
    this.ia.setUsage(THREE.DynamicDrawUsage);
    this.ib.setUsage(THREE.DynamicDrawUsage);
    const g = this.geometry;
    // three expects the plain names to be vec3, and these carry a fourth number
    g.setAttribute("aPos", new THREE.BufferAttribute(new Int16Array(bin, ...part.position), 4));
    g.setAttribute("aNor", new THREE.BufferAttribute(new Int8Array(bin, ...part.normal), 4));
    if (part.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Uint8Array(bin, ...part.uv), 2, true));
    g.setAttribute("iA", this.ia);
    g.setAttribute("iB", this.ib);
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, ...part.index), 1));
    g.instanceCount = 0;
  }
  /** A plainer shape for the shadows of the same crowd */
  shaded(bin: ArrayBuffer, part: Part) {
    const g = (this.shade = new THREE.InstancedBufferGeometry());
    g.setAttribute("aPos", new THREE.BufferAttribute(new Int16Array(bin, ...part.position), 4));
    g.setAttribute("aNor", new THREE.BufferAttribute(new Int8Array(bin, ...part.normal), 4));
    g.setAttribute("iA", this.ia);
    g.setAttribute("iB", this.ib);
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, ...part.index), 1));
    g.instanceCount = 0;
    return g;
  }
  /** Start over, but for those that stand still; or with them too */
  clear(all = true) {
    if (all) this.fixed = this.sent = 0;
    this.n = this.fixed;
  }
  /** All so far stay where they are until the next time everything is cleared */
  hold() {
    this.fixed = this.n;
  }
  add(x: number, y: number, z: number, turn: number, b0: number, b1: number, b2: number, b3: number) {
    if (this.n >= this.max) return;
    const o = this.n++ * 4;
    this.a[o] = x;
    this.a[o + 1] = y;
    this.a[o + 2] = z;
    this.a[o + 3] = turn;
    this.b[o] = b0;
    this.b[o + 1] = b1;
    this.b[o + 2] = b2;
    this.b[o + 3] = b3;
  }
  send() {
    this.geometry.instanceCount = this.n;
    if (this.shade) this.shade.instanceCount = this.n;
    const { sent } = this;
    this.sent = this.fixed;
    if (this.n <= sent) return;
    for (const x of [this.ia, this.ib]) {
      x.clearUpdateRanges();
      x.addUpdateRange(sent * 4, (this.n - sent) * 4);
      x.needsUpdate = true;
    }
  }
}

/* --------------------------------------------------------------- shaders */

/** Models are millimetres, z up, facing north. */
const PLACE = /* glsl */ `
  attribute vec4 iA, iB;
  mat2 turn(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
  vec3 stand(vec3 p, float a) { p.xy = turn(a) * p.xy; return vec3(p.x, p.z, -p.y); }
`;
const STRIDE = /* glsl */ `
  /** A walk: thighs swing, knees fold on the way forward, arms go the other way. */
  void walk(inout vec3 p, inout vec3 n, float phase, float stride) {
    float side = p.x > 0. ? 0. : 3.14159, a = phase + side;
    float arm = step(.175, abs(p.x)) * step(.75, p.z) * step(p.z, 1.47);
    if (arm > .5) {
      float k = smoothstep(1.46, 1.36, p.z), s = -sin(a) * .42 * stride * k - .05; vec2 c = vec2(0., 1.415); vec2 q = p.yz - c;
      float fold = smoothstep(1.17, 1.08, p.z) * (.28 + .28 * max(0., sin(a + 3.14159))) * (.3 + .7 * stride);
      q.x += fold * max(0., 1.14 - p.z); mat2 r = turn(-s); p.yz = r * q + c; n.yz = r * n.yz;
    } else if (p.z < .98) {
      float k = smoothstep(.98, .84, p.z), s = sin(a) * .50 * stride * k;
      float bend = max(0., sin(a + 1.45)) * 1.05 * stride * smoothstep(.56, .44, p.z); vec2 kn = vec2(.01, .50), q = p.yz - kn; mat2 b = turn(bend); p.yz = b * q + kn; n.yz = b * n.yz;
      vec2 hip = vec2(0., .90); q = p.yz - hip; mat2 r = turn(-s); p.yz = r * q + hip; n.yz = r * n.yz;
    }
    p.z += (abs(cos(phase)) - .7) * .035 * stride; p.x += sin(phase) * .012 * stride;
  }
`;

type Kind = "vehicle" | "person" | "leaf" | "thing";
function vertex(kind: Kind) {
  return /* glsl */ `
    attribute vec4 aPos, aNor;
    ${PLACE} ${kind === "person" ? STRIDE : ""}
    out vec3 vW, vN, vP; out vec2 vUv; flat out float vMat; flat out vec4 vB; flat out float vRand;
    uniform float uTime, uCold, uLeafy; uniform vec2 uWind;
    void main() {
      vec3 p = aPos.xyz * .001, n = aNor.xyz / 127.; vMat = floor(aNor.w + .5); vB = iB; vP = p; vUv = vec2(0.);
      ${
        kind === "person"
          ? `// a winter coat is thicker and longer
             float coat = step(fract(iB.w * 13.7), uCold * .85) * (vMat > 1.5 && vMat < 3.5 ? 1. : 0.); p += n * coat * (.016 + .022 * smoothstep(1.0, .72, p.z) * step(.60, p.z)) * step(.60, p.z) * step(abs(p.x), .20);
             walk(p, n, iB.x, iB.y); if (vMat > 4.5 && fract(iB.w * 7.31) > .38) p = vec3(0., 0., 1.2); p *= iB.z;`
          : ""
      }
      ${
        kind === "leaf"
          ? `float card = aPos.w / 30000.; bool leafy = fract(card * 7.7 + iB.y) < uLeafy; vUv = vec2((uv.x + (leafy ? 0. : 1.)) * .5, uv.y); vRand = leafy ? card : -1. - card;
             float sway = uTime * (1.2 + .5 * length(uWind)) + iA.x * .21 + p.z; p *= iB.x; p.xy += (vec2(sin(sway), cos(sway * .83)) * .03 + vec2(sin(sway * 3.1 + card * 40.), cos(sway * 2.7 + card * 30.)) * .010) * (p.z * .3) * (.4 + length(uWind));`
          : "vRand = 0.;"
      }
      ${kind === "thing" ? "p *= iB.x;" : ""}
      vW = iA.xyz + stand(p, iA.w); vN = stand(n, iA.w);
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
    }`;
}
const FRAG_IO = "in vec3 vW, vN, vP; in vec2 vUv; flat in float vMat; flat in vec4 vB; flat in float vRand; out vec4 color;";

const VEHICLE = /* glsl */ `
  ${AIR} ${SHEEN} ${FRAG_IO}
  void main() {
    vec3 n = normalize(vN), view = normalize(vW - cameraPosition); if (dot(n, view) > 0.) n = -n; float far = distance(vW, cameraPosition);
    float seen = skySeen(vW + vec3(0., 1., 0.)), lit; vec3 light = daylight(vW, n, seen, lit);
    light *= .35 + .65 * smoothstep(.05, .95, vP.z + .25 * max(n.y, 0.)); // less sky reaches under the sills
    vec3 a = vec3(.03), glow = vec3(0.); float shine = .0, f0 = .04, gloss = 1.;
    int m = int(vMat);
    if (m == 0) {
      a = vB.rgb; shine = 1.; float px = fwidth(vP.y) + fwidth(vP.z);
      // gaps round the doors, and their handles
      if (px < .03 && abs(vP.z - .72) < .5) { float g = min(abs(vP.y - .62), min(abs(vP.y + .34), abs(vP.y + 1.22))); float side = step(.72, abs(vP.x)) * step(.34, vP.z); float gap = smoothstep(.006 + px, .004, g) * side * step(vP.z, .98); gap = max(gap, smoothstep(.006 + px, .004, abs(vP.z - .36)) * side * step(-1.22, vP.y) * step(vP.y, .62)); a *= 1. - .85 * gap * min(1., .012 / px); }
      a = mix(a, vec3(.17, .15, .13), smoothstep(.62, .25, vP.z) * .35 * noise2(vP.yz * 4. + vB.r * 40.)); // road dirt
    }
    else if (m == 1) { a = vec3(.012, .014, .016); shine = 1.; f0 = .07; glow = vec3(.02) * seen * uAround[0]; }
    else if (m == 2) { a = vec3(.020); shine = .12; }
    else if (m == 3) { a = vec3(.62, .64, .66); glow = vec3(1., .95, .86) * mix(.5 * step(.35, fract(vB.r * 91.7 + vB.b * 37.)), 5.5, uLamps) * step(.5, vB.w); shine = .8; }
    else if (m == 4) { a = vec3(.34, .012, .010); float brake = step(1.5, vB.w); glow = vec3(1., .05, .02) * (uLamps * 1.1 * step(.5, vB.w) + brake * 1.9); shine = .8; }
    else if (m == 5) { a = vec3(.42, .43, .44); shine = .7; f0 = .4; }
    else if (m == 6) { a = vec3(.70, .70, .68); shine = .3; }
    else if (m == 7) { a = vec3(.52, .016, .02); shine = .9; }
    else if (m == 8) { a = vec3(.015); shine = 1.; f0 = .06; float seat = .55 + .45 * noise2(vec2(vP.y * 2.4, vP.z * 3.)); glow = vec3(1., .90, .72) * mix(.06, .62, uLamps) * seat; }
    else if (m == 12) { a = vec3(.032); shine = .25; }
    if (m != 3 && m != 4) a = snowed(a, vW, n, vB.w < .5 ? 1. : .55);
    float white = smoothstep(.5, .7, a.g) * uLying * max(n.y, 0.); shine *= 1. - white;
    vec3 c = a * light;
    if (shine > 0.) {
      vec3 r = reflect(view, n); float f = f0 + (1. - f0) * pow(1. - max(dot(-view, n), 0.), 5.); vec3 m_ = r.y > -.05 ? sheen(r, mix(seen, 1., .35)) : light * .12;
      c = mix(c, m_, f * shine); c += uSunLight * lit * shine * (pow(max(dot(r, uSun), 0.), 700.) * 10. + pow(max(dot(r, uSun), 0.), 40.) * .08);
    }
    color = vec4(haze(c + glow, vW), 1.);
  }`;

const PERSON = /* glsl */ `
  ${AIR} ${FRAG_IO}
  uniform float uCold, uWarm;
  vec3 cloth(float k) {
    if (k < .24) return vec3(.018, .019, .023); if (k < .36) return vec3(.045, .052, .085); if (k < .46) return vec3(.17, .165, .155); if (k < .55) return vec3(.40, .37, .32);
    if (k < .62) return vec3(.20, .022, .025); if (k < .69) return vec3(.035, .085, .060); if (k < .76) return vec3(.30, .19, .10); if (k < .83) return vec3(.48, .30, .045);
    if (k < .90) return vec3(.055, .13, .26); if (k < .95) return vec3(.58, .56, .54); return vec3(.38, .10, .14);
  }
  void main() {
    vec3 n = normalize(vN), view = normalize(vW - cameraPosition); if (dot(n, view) > 0.) n = -n;
    float s = vB.w; int m = int(vMat); vec3 a, skin = mix(vec3(.62, .40, .28), vec3(.16, .085, .050), pow(hash1(s * 17.), 1.3)); bool coat = fract(s * 13.7) < uCold * .85, light_ = fract(s * 23.1) < uWarm;
    vec3 top = cloth(hash1(s * 41.)), legs; { float h = hash1(s * 59.); legs = h < .42 ? vec3(.035, .050, .095) : h < .78 ? vec3(.02) : h < .9 ? vec3(.24, .19, .13) : vec3(.12); }
    if (m == 0) a = skin;
    else if (m == 1) { float h = hash1(s * 31.); a = h < .55 ? vec3(.022, .016, .013) : h < .8 ? vec3(.10, .055, .028) : h < .93 ? vec3(.36, .24, .11) : vec3(.4); a *= .75 + .5 * noise2(vP.xz * 60.); if (hash1(s * 77.) > .86 - .45 * uCold) a = cloth(hash1(s * 5.)); }
    else if (m == 2) { a = top; if (!coat && hash1(s * 9.) > .6 && abs(vP.x) < .035 && vP.y > .05) a = cloth(hash1(s * 3.)); if (coat && abs(vP.x) < .008 && vP.y > .05) a *= .4; a *= .82 + .3 * noise2(vP.xz * vec2(14., 9.)); if (light_ && abs(vP.x) > .185 && vP.z < 1.22) a = skin; }
    else if (m == 3) { a = legs; if (coat && vP.z > .60) a = top * (.82 + .3 * noise2(vP.xz * vec2(14., 9.))); if (light_ && fract(s * 5.3) < .55 && vP.z < .56) a = skin; }
    else if (m == 4) a = hash1(s * 67.) > .6 ? vec3(.55) : vec3(.03); else a = cloth(hash1(s * 91.)) * .8;
    float seen = skySeen(vW + vec3(0., 1., 0.)), lit; vec3 c = a * daylight(vW, n, seen, lit);
    c *= .55 + .45 * smoothstep(0., .9, vP.z);
    c += a * uSunLight * lit * .25 * pow(1. - max(dot(-view, n), 0.), 3.);
    color = vec4(haze(c, vW), 1.);
  }`;

const LEAF = /* glsl */ `
  ${AIR} ${FRAG_IO}
  uniform sampler2D uLeaf; uniform float uAutumn;
  void main() {
    vec4 t = texture(uLeaf, vUv); float far = distance(vW, cameraPosition); bool twig = vRand < -.5;
    float cut = twig ? t.a * mix(.95, .55, smoothstep(60., 400., far)) : smoothstep(.28, .52, t.a * mix(1., 1.35, smoothstep(40., 300., far))); if (cut < .04) discard;
    vec3 n = normalize(vN); float h = hash1(vB.y * 13.7), seen = skySeen(vW + vec3(0., 2., 0.)), lit; vec3 a;
    if (twig) { a = vec3(.115, .088, .068) * (.7 + .5 * t.r); a = mix(a, vec3(.75, .77, .8), uLying * .55 * smoothstep(.2, .9, t.g)); color = vec4(haze(a * daylight(vW, vec3(0., 1., 0.), seen, lit) * .85, vW), cut); return; }
    a = mix(vec3(.044, .070, .026), vec3(.088, .102, .034), h); vec3 turned = h < .35 ? vec3(.40, .20, .025) : h < .7 ? vec3(.36, .085, .022) : vec3(.42, .29, .045); a = mix(a, turned, smoothstep(h * .6, h * .6 + .4, uAutumn) * (.75 + .5 * hash1(vRand * 91.)));
    a *= .35 + 1.25 * t.r; a *= .8 + .4 * hash1(floor(vUv.x * 4.) + vP.z * 3.);
    float inside = smoothstep(.2, 2.6, length((vP - vec3(0., 0., 4.8)) / vec3(1., 1., .95)));
    vec3 l = daylight(vW, n, seen, lit); float through = max(dot(-n, uSun), 0.) * .5 + .12;
    vec3 c = a * (l * mix(.42, 1.1, inside) + uSunLight * through * lit * vec3(1.0, 1.05, .45));
    color = vec4(haze(c, vW), cut);
  }`;

const THING = /* glsl */ `
  ${AIR} ${FRAG_IO}
  void main() {
    vec3 n = normalize(vN), view = normalize(vW - cameraPosition); if (dot(n, view) > 0.) n = -n; int m = int(vMat); vec3 a = vec3(.10, .105, .11), glow = vec3(0.); float bark = vB.y > .5 && vB.y < 1.5 ? 1. : 0.;
    if (bark > .5) a = vec3(.135, .110, .088) * (.55 + .9 * noise2(vec2(atan(vP.y, vP.x) * 5., vP.z * 2.4)));
    else if (vB.y > 1.5 && vB.y < 2.5) { // things on the pavement
      a = m == 7 ? vec3(.42, .025, .025) : m == 12 ? vec3(.075, .085, .08) : m == 6 ? vec3(.30, .185, .095) * (.7 + .5 * noise2(vP.xz * vec2(3., 60.))) : m == 2 ? vec3(.025) : vec3(.18); if (m == 7 && vB.z > .5) a = vec3(.50, .33, .02);
    } else if (vB.y > 2.5) { float h = fract(vB.w * 17.3); a = m == 2 ? vec3(.03) : h < .62 ? vec3(.016) : h < .75 ? vec3(.04, .05, .14) : h < .88 ? vec3(.35, .03, .04) : vec3(.5, .48, .42); }
    else if (m == 3) { a = vec3(.7); glow = vec3(1., .78, .50) * uLamps * 7.; }
    else if (m == 7) a = vec3(.42, .30, .02);
    else if (m >= 9 && m < 12) { float on = abs(vB.z - float(m - 9)) < .5 ? 1. : 0.; vec3 k = m == 9 ? vec3(.06, 1., .42) : m == 10 ? vec3(1., .52, .03) : vec3(1., .05, .03); a = k * .06; glow = k * on * (1.8 + uLamps * 2.0); }
    if (m < 9 || m == 12) a = snowed(a, vW, n, 1.); a *= 1. - .3 * uWet * bark;
    float lit, seen = skySeen(vW); vec3 l = daylight(vW, n, seen, lit); if (vB.y > 2.5) l += uSunLight * max(dot(-n, uSun), 0.) * lit * .3; vec3 c = a * l;
    if (bark < .5) { float f = .03 + .5 * pow(1. - max(dot(-view, n), 0.), 5.); c = mix(c, softSky(reflect(view, n)), f * .5); }
    color = vec4(haze(c + glow, vW), 1.);
  }`;

/* ------------------------------------------------------------- the streets */

type Crossing = { at: number; half: number; key: number; other: Street };
type Way = Street & { length: number; from: number; crossings: Crossing[] };
const CYCLE = 46;

/** 0 green, 1 amber, 2 red for traffic along the given axis. */
function signal(key: number, ax: 0 | 1, time: number) {
  const t = (time + key) % CYCLE;
  const p = ax === 0 ? t : (t + CYCLE / 2) % CYCLE;
  return p < 18 ? 0 : p < 21 ? 1 : 2;
}

type Vehicle = { s: number; v: number; want: number; len: number; model: string; color: [number, number, number]; lane: Lane; brake: number; pull: number; luck: number };
/** `owed`: how long ago its cars last took a step, on a phone: see drive */
type Lane = { way: Way; dir: 1 | -1; lat: number; cars: Vehicle[]; owed: number };
type Walker = { way: Way; s: number; dir: 1 | -1; lat: number; v: number; phase: number; stride: number; size: number; seed: number; woman: boolean; luck: number; /** as for the lanes */ owed: number };

const PAINTS: [number, number, number][] = [
  [0.62, 0.62, 0.61], [0.62, 0.62, 0.61], [0.025, 0.026, 0.029], [0.025, 0.026, 0.029], [0.16, 0.17, 0.18], [0.16, 0.17, 0.18], [0.34, 0.35, 0.36],
  [0.05, 0.055, 0.065], [0.3, 0.016, 0.018], [0.022, 0.06, 0.17], [0.03, 0.085, 0.07], [0.18, 0.12, 0.08],
];
const BECK: [number, number, number] = [0.75, 0.22, 0.02]; // the orange and green cabs

function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Left, the end of a twig in leaf; right, the same twig bare. */
function leafTexture() {
  const size = 512;
  const c = document.createElement("canvas");
  c.width = size * 2;
  c.height = size;
  const x = c.getContext("2d")!;
  const rnd = random(5);
  x.lineCap = "round";
  const tips: [number, number, number][] = [];
  const twig = (px: number, py: number, a: number, length: number, width: number, level: number, at: number) => {
    const n = 7;
    for (let i = 0; i < n; i++) {
      const qx = px + (Math.cos(a) * length) / n;
      const qy = py + (Math.sin(a) * length) / n;
      const g = Math.round(110 + rnd() * 110);
      x.strokeStyle = `rgb(${g},${Math.max(0, Math.sin(a) < -0.2 ? 40 : 200)},${g})`;
      x.lineWidth = width * (1 - (i / n) * 0.7);
      x.beginPath();
      x.moveTo(px + at, py);
      x.lineTo(qx + at, qy);
      x.stroke();
      px = qx;
      py = qy;
      a += (rnd() - 0.5) * 0.42;
      if (level < 3 && i > 0 && rnd() < 0.86) twig(px, py, a + (rnd() < 0.5 ? -1 : 1) * (0.45 + rnd() * 0.5), length * (0.42 + rnd() * 0.2), width * 0.6, level + 1, at);
      if (level > 0) tips.push([px, py, a]);
    }
  };
  twig(size / 2, size - 6, -Math.PI / 2, size * 0.86, 9, 0, size);
  tips.sort(() => rnd() - 0.5);
  for (const [px, py, a] of tips.slice(0, 190)) {
    const g = Math.round(95 + rnd() * 160);
    const r = 15 + rnd() * 13;
    x.save();
    x.beginPath();
    x.rect(0, 0, size, size);
    x.clip();
    x.translate(px, py);
    x.rotate(a + (rnd() - 0.5) * 2.2);
    x.fillStyle = `rgb(${g},${g},${g})`;
    x.beginPath();
    x.moveTo(0, 0);
    x.bezierCurveTo(r * 0.5, -r * 0.95, r * 1.5, -r * 0.65, r * 2, 0);
    x.bezierCurveTo(r * 1.5, r * 0.65, r * 0.5, r * 0.95, 0, 0);
    x.fill();
    x.strokeStyle = `rgba(40,40,40,.35)`;
    x.lineWidth = 1.4;
    x.beginPath();
    x.moveTo(0, 0);
    x.lineTo(r * 1.8, 0);
    x.stroke();
    x.restore();
  }
  const t = once(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 4;
  return t;
}

export async function createLife(data: CityData, cityBin: ArrayBuffer, air: AirUniforms, small: boolean, turn: Turn): Promise<Life> {
  // (all of it at once takes a phone a sixth of a second: there it stops for breath now and then)
  const rest = () => (small ? turn(() => undefined) : undefined);
  const [models, bin] = await Promise.all([json<Models>("city/life.json"), unpack("city/life.bin")]);
  const group = new THREE.Group();
  const casters = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const rnd = random(20);

  /* ---- drawing */
  const mood = { uCold: { value: 0 }, uWarm: { value: 0 }, uLeafy: { value: 1 }, uAutumn: { value: 0 } };
  const material = (kind: Kind, fragmentShader: string, extra = {}) => {
    const m = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { ...air, ...mood, ...extra },
      vertexShader: vertex(kind),
      fragmentShader,
      side: kind === "leaf" ? THREE.DoubleSide : THREE.FrontSide,
      alphaToCoverage: kind === "leaf",
    });
    trash.push(m);
    return m;
  };
  await rest();
  const leaf = leafTexture();
  trash.push(leaf);
  await rest();
  const looks = {
    vehicle: material("vehicle", VEHICLE),
    person: material("person", PERSON),
    leaf: material("leaf", LEAF, { uLeaf: { value: leaf } }),
    thing: material("thing", THING),
  };
  const shadowLooks = Object.fromEntries(
    (["vehicle", "person", "leaf", "thing"] as const).map((k) => {
      const m = new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        uniforms: { uTime: air.uTime, uWind: air.uWind, uLeaf: { value: leaf }, ...mood },
        vertexShader: looks[k].vertexShader,
        fragmentShader: `in vec2 vUv; uniform sampler2D uLeaf; out vec4 color; void main() { ${k === "leaf" ? "if (texture(uLeaf, vUv).a < .45) discard;" : ""} color = vec4(1.); }`,
      });
      trash.push(m);
      return [k, m];
    })
  ) as Record<keyof typeof looks, THREE.ShaderMaterial>;
  const crowds: Record<string, Crowd> = {};
  const add = (name: string, max: number, look: keyof typeof looks, part: Part = models[name], shadow = true) => {
    const c = new Crowd(max, bin, part);
    const mesh = new THREE.Mesh(c.geometry, looks[look]);
    mesh.frustumCulled = false;
    group.add(mesh);
    if (shadow) {
      // (a phone's shadow map has a dot for every 40 cm: the plain car and the plain person will do)
      const plain = small && (["sedan", "suv", "hatch", "van"].includes(name) ? models.carfar : name === "man" || name === "woman" ? models.far : null);
      const s = new THREE.Mesh(plain ? c.shaded(bin, plain) : c.geometry, shadowLooks[look]);
      if (c.shade) trash.push(c.shade);
      s.frustumCulled = false;
      casters.add(s);
    }
    trash.push(c.geometry);
    return c;
  };
  const near = small ? 0.5 : 1;
  for (const k of ["sedan", "suv", "hatch", "van", "truck"]) crowds[k] = add(k, 220, "vehicle");
  crowds.bus = add("bus", 40, "vehicle");
  crowds.streetcar = add("streetcar", 40, "vehicle");
  crowds.carfar = add("carfar", 1600, "vehicle", undefined, false);
  crowds.man = add("man", 260 * near, "person");
  crowds.woman = add("woman", 260 * near, "person");
  crowds.far = add("far", 1800 * near, "person");
  crowds.treeLeaf = add("treeLeaf", 420 * near, "leaf", models.tree.leaves!);
  crowds.treeWood = add("treeWood", 420 * near, "thing", models.tree);
  crowds.treefarLeaf = add("treefarLeaf", 5200 * near, "leaf", models.treefar.leaves!, false);
  if (small) {
    // half of its twigs, for trees half a kilometre away (they are in no order, so half is half everywhere)
    const { index, ...rest } = models.treefar.leaves!;
    crowds.treedimLeaf = add("treedimLeaf", 2600, "leaf", { ...rest, index: [index[0], Math.floor(index[1] / 12) * 6] }, false);
  }
  for (const k of ["hydrant", "bin", "mailbox", "bench", "bollard"]) crowds[k] = add(k, 200, "thing");
  crowds.umbrella = add("umbrella", 420 * near, "thing", undefined, false);
  crowds.lamp = add("lamp", 700, "thing");
  crowds.signal = add("signal", 420, "thing");

  await rest();

  /* pools of headlight on the road */
  const beamGeometry = new THREE.InstancedBufferGeometry();
  beamGeometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  beamGeometry.setIndex([0, 1, 2, 0, 2, 3]);
  const beamA = new THREE.InstancedBufferAttribute(new Float32Array(700 * 4), 4);
  beamGeometry.setAttribute("iA", beamA);
  beamGeometry.instanceCount = 0;
  const beamMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
    uniforms: { uLamps: air.uLamps },
    vertexShader: `${PLACE.replace(", iB", "")} out vec2 v; void main() { v = position.xy; vec3 p = vec3(position.x * mix(1.1, 4.6, position.y), position.y * 17., .05); gl_Position = projectionMatrix * viewMatrix * vec4(iA.xyz + stand(p, iA.w), 1.); }`,
    fragmentShader: `in vec2 v; uniform float uLamps; out vec4 color; void main() { float w = exp(-v.x * v.x * 5.) * smoothstep(1., .6, abs(v.x)); float l = smoothstep(0., .12, v.y) * pow(max(1. - v.y, 0.), 1.7); color = vec4(vec3(1., .93, .80) * w * l * uLamps * .11, 1.); }`,
  });
  const beams = new THREE.Mesh(beamGeometry, beamMaterial);
  beams.frustumCulled = false;
  group.add(beams);
  trash.push(beamGeometry, beamMaterial);

  /* ---- streets and where they cross */
  const ways: Way[] = data.streets.map((s) => ({ ...s, from: s.a[s.ax], length: s.b[s.ax] - s.a[s.ax], crossings: [] }));
  const centre = (w: Street, s: number) => {
    const o = w.ax === 0 ? 1 : 0;
    const k = (s - w.a[w.ax]) / (w.b[w.ax] - w.a[w.ax]);
    return w.a[o] + (w.b[o] - w.a[o]) * k + w.bend * 4 * k * (1 - k);
  };
  const corners: { x: number; y: number; h: Way; v: Way; key: number }[] = [];
  for (const h of ways.filter((w) => w.ax === 0)) {
    for (const v of ways.filter((w) => w.ax === 1)) {
      const x = centre(v, centre(h, v.a[0]));
      const y = centre(h, x);
      if (x < h.a[0] - 8 || x > h.b[0] + 8 || y < v.a[1] - 8 || y > v.b[1] + 8) continue;
      const key = (x * 0.055 + y * 0.083 + 500) % CYCLE; // a rolling green wave
      h.crossings.push({ at: x, half: v.half, key, other: v });
      v.crossings.push({ at: y, half: h.half, key, other: h });
      corners.push({ x, y, h, v, key });
    }
  }
  ways.forEach((w) => w.crossings.sort((a, b) => a.at - b.at));
  const spot = (w: Way, s: number, lat: number, out: THREE.Vector2) => (w.ax === 0 ? out.set(s, centre(w, s) + lat) : out.set(centre(w, s) + lat, s));

  /* ---- traffic */
  const q = new THREE.Vector2();
  const parked: { x: number; z: number; turn: number; model: string; color: [number, number, number] }[] = [];
  const lanes: Lane[] = [];
  const gapMean = small ? 70 : 38;
  for (const way of ways) {
    const tracks = TRACKS.has(way.name);
    // on most streets cars are parked along the kerb
    const parks = way.half > 6.1 && way.half < 11;
    const offsets = way.half > 11 ? [1.75, 5.2, 8.6] : parks ? [1.95] : [way.half * 0.5];
    if (parks)
      for (const side of [1, -1] as const)
        for (let s = way.from + 8; s < way.from + way.length - 8; s += 5.6 + rnd() * 1.4) {
          if (rnd() < 0.36 || way.crossings.some((c) => Math.abs(c.at - s) < c.half + 14)) continue;
          const r = rnd();
          spot(way, s, side * (way.half - 1.12), q);
          const dir = way.ax === 0 ? -side : side;
          const turn = way.ax === 0 ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : dir > 0 ? 0 : Math.PI;
          const car = { x: q.x, z: -q.y, turn, model: r < 0.36 ? "sedan" : r < 0.74 ? "suv" : r < 0.9 ? "hatch" : "van", color: PAINTS[Math.floor(rnd() * PAINTS.length)] };
          if (!doorAt(q.x, q.y, 5)) parked.push(car);
        }
    let lastTram = -1e9;
    for (const dir of [1, -1] as const) {
      offsets.forEach((o, i) => {
        lastTram = -1e9;
        // keep right: south side going east, east side going north
        const lane: Lane = { way, dir, lat: (way.ax === 0 ? -dir : dir) * o, cars: [], owed: 0 };
        let s = way.from + rnd() * 20;
        while (s < way.from + way.length) {
          const r = rnd();
          let model = r < 0.34 ? "sedan" : r < 0.72 ? "suv" : r < 0.85 ? "hatch" : r < 0.93 ? "van" : "truck";
          let len = model === "truck" ? 7.2 : model === "van" ? 5.6 : 4.8;
          let color = PAINTS[Math.floor(rnd() * PAINTS.length)];
          let want = 9 + rnd() * 4;
          if (model === "van" && rnd() < 0.7) color = PAINTS[0];
          if (model === "sedan" && rnd() < 0.2) color = BECK;
          if (tracks && i === 0 && s - lastTram > 330 && rnd() < 0.3) {
            [model, len, want] = ["streetcar", 31, 9];
            lastTram = s;
          }
          else if (!tracks && i === offsets.length - 1 && rnd() < 0.05) [model, len, want] = ["bus", 12.6, 9];
          if (model === "streetcar" || model === "bus") s += len * 0.7;
          lane.cars.push({ s, v: want * 0.7, want, len, model, color, lane, brake: 0, pull: 0, luck: model === "streetcar" ? 0 : rnd() });
          s += len * 0.6 + 7 + -Math.log(1 - rnd() * 0.97) * gapMean;
        }
        if (dir === -1) lane.cars.reverse();
        lanes.push(lane); // cars[0] is the last in line
      });
    }
  }
  const drive = (lane: Lane, time: number, dt: number) => {
    const { way, dir, cars } = lane;
    const n = cars.length;
    if (!n) return;
    const end = dir === 1 ? way.from + way.length : way.from;
    for (let i = 0; i < n; i++) {
      const c = cars[i];
      if (c.luck > driving) continue; // at home, asleep
      let j = i + 1;
      while (j < n && cars[j].luck > driving) j++;
      const lead = cars[j % n];
      let gap = (lead.s - c.s) * dir - (lead.len + c.len) / 2;
      let leadV = lead.v;
      if (j >= n) gap = 1e3; // first in line
      // the next stop line
      for (const x of way.crossings) {
        const d = (x.at - c.s) * dir - x.half - 5.4 - c.len / 2;
        if (d < -0.5 || d > 70) continue;
        const light = signal(x.key, way.ax, time);
        if (light === 2 || (light === 1 && d > (c.v * c.v) / 7)) {
          if (d < gap) {
            gap = Math.max(d, 0.02);
            leadV = 0;
          }
        }
      }
      const want = 1.9 + c.v * 1.25 + (c.v * (c.v - leadV)) / 5.2;
      const a = 1.7 * (1 - Math.pow(c.v / c.want, 4) - Math.pow(Math.max(want, 0) / Math.max(gap, 0.05), 2));
      const acc = Math.max(-6.5, a);
      c.v = Math.max(0, c.v + acc * dt);
      c.brake += ((acc < -0.5 || c.v < 0.25 ? 1 : 0) - c.brake) * Math.min(1, dt * 8);
      c.pull += (Math.max(0, acc / 1.7) - c.pull) * Math.min(1, dt * 3);
      c.s += c.v * dir * dt;
    }
    // off the far end, back on at the start
    const first = cars[n - 1];
    if ((first.s - end) * dir > 0) {
      const back = cars[0];
      const start = dir === 1 ? way.from : way.from + way.length;
      if ((back.s - start) * dir > (back.len + first.len) / 2 + 4) {
        first.s = start;
        cars.unshift(cars.pop()!);
      } else first.s = end;
    }
  };

  await rest();

  /* ---- people */
  const walkers: Walker[] = [];
  const busy = (w: Way, s: number) => {
    const p = spot(w, s, 0, new THREE.Vector2());
    const core = Math.exp(-((p.x - 250) ** 2 / 900 ** 2 + (p.y - 480) ** 2 / 420 ** 2));
    const king = w.name === "King" || w.name === "Queen" || w.name === "Spadina" ? 1 : 0.45;
    return king * (0.35 + 0.65 * core);
  };
  const people = small ? 1300 : 4200;
  for (let tries = 0; walkers.length < people && tries < people * 8; tries++) {
    const way = ways[Math.floor(rnd() * ways.length)];
    const s = way.from + rnd() * way.length;
    if (rnd() > busy(way, s) || way.name === "Lake Shore") continue;
    const woman = rnd() < 0.5;
    walkers.push({
      way, s, dir: rnd() < 0.5 ? 1 : -1, lat: (rnd() < 0.5 ? 1 : -1) * (way.half + 2.2 + rnd() * 1.9), v: 1.05 + rnd() * 0.6, phase: rnd() * 6.28,
      stride: 1, size: (woman ? 0.93 : 1) * (0.95 + rnd() * 0.1), seed: rnd(), woman, luck: rnd(), owed: 0,
    });
  }
  const stroll = (w: Walker, time: number, dt: number) => {
    let go = 1;
    for (const x of w.way.crossings) {
      const d = (x.at - w.s) * w.dir - x.half;
      if (d < 0.1 || d > 1.5) continue;
      // cross with the cars beside you, and only with time to finish
      const t = (time + x.key) % CYCLE;
      const p = w.way.ax === 0 ? t : (t + CYCLE / 2) % CYCLE;
      if (p > 8.5 && d > 0.2 + (w.seed * 1.1)) continue;
      if (p > 8.5) go = 0;
    }
    // nobody walks across the way of someone going in
    const { x: wx, y: wz, w: iz } = air.uWayIn.value;
    if (w.way.ax === 0 && Math.abs(w.s - wx) < 2.6) {
      const z = -centre(w.way, w.s) - w.lat - wz;
      const ahead = (wx - w.s) * w.dir;
      if (z * iz < 0.5 && z * iz > -12 && ahead > 1.3 && ahead < 2.5) go = 0;
    }
    w.stride += (go - w.stride) * Math.min(1, dt * 6);
    w.s += w.v * w.dir * w.stride * dt;
    w.phase += (w.v * w.stride * dt * 6.283) / (1.42 * w.size);
    const a = w.way.from;
    if (w.s > a + w.way.length) w.s = a;
    else if (w.s < a) w.s = a + w.way.length;
  };

  await rest();

  /* ---- things that stand still */
  const treeData = new Int16Array(cityBin, ...data.spans.trees);
  const planted = Array.from({ length: treeData.length / 3 }, (_, i) => ({ x: treeData[i * 3] / 10, z: -treeData[i * 3 + 1] / 10, size: treeData[i * 3 + 2] / 1000, turn: rnd() * 6.28, seed: rnd() }));
  const trees: typeof planted = [];
  for (let i = 0; i < planted.length; i += 600) {
    trees.push(...planted.slice(i, i + 600).filter((t) => !inTower(t.x, -t.z, 3) && !hidesDoor(t.x, -t.z))); // nothing grows inside the apartment tower, or before a project's door
    await rest();
  }
  await rest();
  const posts: { x: number; z: number; turn: number }[] = [];
  for (const w of ways) {
    for (let i = Math.ceil(w.from / LAMP_GAP); (i + 0.5) * LAMP_GAP < w.from + w.length; i++) {
      const s = (i + 0.5) * LAMP_GAP;
      if (w.crossings.some((c) => Math.abs(c.at - s) < c.half + 4)) continue;
      const side = (((i % 2) + 2) % 2) * 2 - 1;
      spot(w, s, side * (w.half + 0.55), q);
      // the arm reaches over the road
      posts.push({ x: q.x, z: -q.y, turn: w.ax === 0 ? (side > 0 ? Math.PI : 0) : side > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  const things: { x: number; z: number; turn: number; model: string; tint: number }[] = [];
  for (const w of ways) {
    if (w.name === "Lake Shore") continue;
    for (const side of [1, -1] as const)
      for (let s = w.from + 10; s < w.from + w.length; s += 9 + rnd() * 16) {
        if (w.crossings.some((c) => Math.abs(c.at - s) < c.half + 5)) continue;
        const r = rnd();
        const model = r < 0.26 ? "bin" : r < 0.36 ? "hydrant" : r < 0.44 ? "mailbox" : r < 0.62 ? "bench" : "bollard";
        // facing the pavement, with the road behind
        const turn = w.ax === 0 ? (side > 0 ? 0 : Math.PI) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
        for (let k = 0; k < (model === "bollard" ? 3 : 1); k++) {
          spot(w, s + k * 1.6, side * (w.half + (model === "bench" ? 1.15 : 0.8)), q);
          const thing = { x: q.x, z: -q.y, turn, model, tint: model === "hydrant" && rnd() < 0.5 ? 1 : 0 };
          if (!doorAt(q.x, q.y, 3)) things.push(thing);
        }
      }
  }
  const lights = corners.flatMap(({ x, y, h, v, key }) =>
    ([[1, 1, 0], [-1, -1, 0], [1, -1, 1], [-1, 1, 1]] as const).map(([i, j, ax]) => ({
      x: x + i * (v.half + 1.0), z: -(y + j * (h.half + 1.0)), key, ax: ax as 0 | 1,
      // heads face the drivers they speak to
      turn: ax === 0 ? (i > 0 ? Math.PI / 2 : -Math.PI / 2) : j > 0 ? 0 : Math.PI,
    }))
  );

  /* ---- who is near enough to be heard by themselves, in view or not */
  const REACH = 130;
  const traffic: Traffic = { near: [], busy: 1 };
  const ears = Array.from({ length: 10 }, () => ({ d: 0, p: { car: {}, kind: "car", x: 0, y: 0, turn: 0, v: 0, pull: 0, long: 5, reach: REACH } as Passing }));
  let earshot = 0;
  const hear = (c: Vehicle, d: number, x: number, y: number, turn: number, moving: boolean) => {
    if (earshot === ears.length && d >= ears[earshot - 1].d) return;
    // nearest first; the last place is the new one's, or the one it pushes out
    let i = earshot < ears.length ? earshot++ : earshot - 1;
    const slot = ears[i];
    for (; i > 0 && ears[i - 1].d > d; i--) ears[i] = ears[i - 1];
    ears[i] = slot;
    slot.d = d;
    const kind = c.model === "streetcar" || c.model === "bus" || c.model === "truck" ? c.model : "car";
    Object.assign(slot.p, { car: c, kind, x, y, turn, v: moving ? c.v : 0, pull: moving ? c.pull : 0, long: c.len });
  };

  /* ---- every frame */
  const frustum = new THREE.Frustum();
  const matrix = new THREE.Matrix4();
  const p2 = new THREE.Vector2();
  const ahead = new THREE.Vector3();
  const side = new THREE.Vector3();
  const all = Object.values(crowds);
  let raining = false;
  let out = 1;
  let driving = 1;
  let turnOf = 0;
  // settle the queues before anyone looks
  for (let i = 0; i < 240; i++) for (const l of lanes) drive(l, i * 0.1 - 24, 0.1);

  /** The sides of the view, and how much further out to look */
  const sides = new Float64Array(24);
  let wider = 0;
  const sees = (x: number, z: number, r: number) => {
    const y = r * 0.5;
    for (let i = 0; i < 24; i += 4) if (sides[i] * x + sides[i + 1] * y + sides[i + 2] * z + sides[i + 3] < -r - wider) return false;
    return true;
  };
  let cx = 0;
  let cy = 0;
  let cz = 0;
  /** How much further a zoomed lens sees */
  let zoomed = 1;
  /* On a phone what stands still is only gone through again once the eye has moved a little; until then a little
     more of it is drawn than is in view. */
  const STEP = 3;
  const TURN = 0.03;
  const seenFrom = { at: new THREE.Vector3(Infinity), turned: new THREE.Quaternion(), zoomed: 0 };
  /** How far off a car is drawn in full, moving or parked; and a person */
  const FULL = small ? [190, 120, 70] : [260, 170, 85];
  let few = 1;
  let close = 1;

  /** Cars at the kerb, street furniture, trees, lamps */
  const standing = () => {
    for (const c of parked) {
      const dx = c.x - cx, dz = c.z - cz;
      const d = Math.sqrt(dx * dx + dz * dz + cy * cy) / zoomed;
      if (d > (small ? 700 : 1100) || !sees(c.x, c.z, 5)) continue;
      (d < FULL[1] * close ? crowds[c.model] : crowds.carfar).add(c.x, 0, c.z, c.turn, c.color[0], c.color[1], c.color[2], 0);
    }
    const reach = small ? 90 : 190;
    for (const t of things) {
      const dx = t.x - cx, dz = t.z - cz;
      if (dx * dx + dz * dz < reach * reach && sees(t.x, t.z, 2)) crowds[t.model].add(t.x, 0.12, t.z, t.turn, 1, 2, t.tint, 0);
    }
    for (const t of trees) {
      const dx = t.x - cx, dz = t.z - cz;
      const d = Math.sqrt(dx * dx + dz * dz + cy * cy * 0.25) / zoomed;
      if (d > 2400 || !sees(t.x, t.z, 9)) continue;
      if (d < (small ? 60 : 115)) {
        crowds.treeLeaf.add(t.x, 0.1, t.z, t.turn, t.size, t.seed, 0, 0);
        crowds.treeWood.add(t.x, 0.1, t.z, t.turn, t.size, 1, 0, 0);
      } else (small && d > 450 ? crowds.treedimLeaf : crowds.treefarLeaf).add(t.x, 0.1, t.z, t.turn, t.size, t.seed, 0, 0);
    }
    for (const l of posts) {
      const dx = l.x - cx, dz = l.z - cz;
      if (dx * dx + dz * dz < 810000 && sees(l.x, l.z, 9)) crowds.lamp.add(l.x, 0.1, l.z, l.turn, 1, 0, 0, 0);
    }
  };

  return {
    group,
    casters,
    traffic,
    shed(level) {
      few = [1, 0.75, 0.55, 0.4][level];
      close = [1, 0.95, 0.88, 0.85][level]; // (the plain cars have no wheels, and no shadow)
      seenFrom.at.set(Infinity, 0, 0);
    },
    setMood(now: Now) {
      mood.uCold.value = THREE.MathUtils.smoothstep(10 - now.weather.temp, 0, 8);
      mood.uWarm.value = THREE.MathUtils.smoothstep(now.weather.temp, 17, 25);
      mood.uLeafy.value = now.leaf;
      mood.uAutumn.value = now.autumn;
      raining = now.weather.rain > 0.12 || now.weather.snow > 0.7;
      // fewer people late at night and in bad weather, and fewer cars
      const h = now.hours;
      const awake = Math.max(0.1, Math.min(1, THREE.MathUtils.smoothstep(h, 5, 8.5) * (1 - 0.85 * THREE.MathUtils.smoothstep(h, 21.5, 25.5)) + (h < 4 ? 0.12 * (1 - h / 4) : 0)));
      out = awake * (1 - 0.45 * Math.max(now.weather.rain, now.weather.snow * 0.8));
      traffic.busy = driving = 0.22 + 0.78 * Math.min(1, awake * 1.25);
    },
    update(time, step, camera) {
      const dt = Math.min(step, 0.06);
      frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      frustum.planes.forEach((p, i) => sides.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4));
      ({ x: cx, y: cy, z: cz } = camera.position);
      const tall = 0.5 / Math.tan((camera.fov * Math.PI) / 360); // zoomed lenses see further
      zoomed = tall * 1.07;
      if (small) {
        const stale = seenFrom.at.distanceTo(camera.position) > STEP || seenFrom.turned.angleTo(camera.quaternion) > TURN || Math.abs(zoomed / seenFrom.zoomed - 1) > 0.02;
        for (const c of all) c.clear(stale);
        if (stale) {
          seenFrom.at.copy(camera.position);
          seenFrom.turned.copy(camera.quaternion);
          seenFrom.zoomed = zoomed;
          // the four sides of the view leaned outwards, by more than it may turn or zoom meanwhile
          wider = STEP;
          camera.getWorldDirection(ahead);
          frustum.planes.forEach((p, i) => {
            side.copy(p.normal).addScaledVector(ahead, i < 4 ? 0.075 : 0).normalize();
            sides.set([side.x, side.y, side.z, i < 4 ? -side.dot(camera.position) : p.constant], i * 4);
          });
          standing();
          for (const c of all) c.hold();
          wider = 0;
          frustum.planes.forEach((p, i) => sides.set([p.normal.x, p.normal.y, p.normal.z, p.constant], i * 4));
        }
      } else for (const c of all) c.clear();
      let beam = 0;
      const ba = beamA.array as Float32Array;

      earshot = 0;
      turnOf++;
      for (let k = 0; k < lanes.length; k++) {
        const lane = lanes[k];
        const { way, dir } = lane;
        if (dt > 0) {
          // On a phone the streets further off take their steps in turn, one in four each time; in between their cars
          // are drawn rolling on at the speed they have
          lane.owed += dt;
          const off = way.ax === 0 ? -cz - way.a[1] : cx - way.a[0];
          if (!small || Math.abs(off) < 160 || (turnOf + k) % 4 === 0) {
            drive(lane, time, Math.min(lane.owed, 0.25));
            lane.owed = 0;
          }
        }
        const turn = way.ax === 0 ? (dir > 0 ? Math.PI / 2 : -Math.PI / 2) : dir > 0 ? 0 : Math.PI;
        for (const c of lane.cars) {
          if (c.luck > driving) continue;
          spot(way, lane.owed ? c.s + c.v * dir * lane.owed : c.s, lane.lat, p2);
          const z = -p2.y;
          const dx = p2.x - cx, dz = z - cz;
          const away = Math.sqrt(dx * dx + dz * dz + cy * cy);
          if (away < REACH) hear(c, away, p2.x, p2.y, turn, dt > 0);
          const d = away / zoomed;
          if (d > (small ? 1600 : 2600) || !sees(p2.x, z, c.len)) continue;
          const long = c.model === "streetcar" || c.model === "bus";
          const crowd = long || d < FULL[0] * close ? crowds[c.model] : crowds.carfar;
          crowd.add(p2.x, 0, z, turn, c.color[0], c.color[1], c.color[2], 1 + (c.brake > 0.5 ? 1 : 0));
          if (d < 620 && beam < 700 && air.uLamps.value > 0.02) {
            const o = beam++ * 4;
            const f = c.len / 2 + 0.3;
            ba[o] = p2.x + Math.sin(turn) * f;
            ba[o + 1] = 0;
            ba[o + 2] = z - Math.cos(turn) * f;
            ba[o + 3] = turn;
          }
        }
      }
      traffic.near.length = earshot;
      for (let i = 0; i < earshot; i++) traffic.near[i] = ears[i].p;
      if (beam || beamGeometry.instanceCount) {
        beamGeometry.instanceCount = beam;
        beamA.clearUpdateRanges();
        beamA.addUpdateRange(0, beam * 4);
        beamA.needsUpdate = beam > 0;
      }
      if (!small) standing();

      const reach = 520 * zoomed;
      for (const w of walkers) {
        if (w.luck > out * few) continue;
        if (small) {
          // (too far away to be seen: they walk on once you come nearer)
          w.owed += dt;
          spot(w.way, w.s, w.lat, p2);
          const dx = p2.x - cx, dz = -p2.y - cz;
          if (dx * dx + dz * dz + cy * cy > (reach + 60) ** 2) continue;
          if (w.owed > dt) {
            const { from, length } = w.way;
            w.s = from + ((((w.s - from + w.v * w.dir * (w.owed - dt)) % length) + length) % length);
          }
          w.owed = 0;
        }
        if (dt > 0) stroll(w, time, dt);
        spot(w.way, w.s, w.lat, p2);
        if (small) {
          const dx = p2.x - cx, dz = -p2.y - cz;
          if (dx * dx + dz * dz + cy * cy > reach * reach || !sees(p2.x, -p2.y, 6)) continue;
        }
        const door = w.way.ax === 0 ? doorAt(p2.x, p2.y, 6) ?? (doorAt(p2.x, p2.y - Math.sign(w.lat) * 5, 6) ? null : undefined) : undefined;
        // (someone who would be walking inside the house, behind the portal)
        if (door === null) continue;
        // round a portal, not through it
        if (door) p2.y -= door[2] * Math.max(0, 1.1 - (door[1] - p2.y) * door[2]) * THREE.MathUtils.smoothstep(6 - Math.abs(p2.x - door[0]), 0, 3.4);
        const z = -p2.y;
        const dx = p2.x - cx, dz = z - cz;
        const d = Math.sqrt(dx * dx + dz * dz + cy * cy) / zoomed;
        if (d > 520 || !sees(p2.x, z, 2)) continue;
        const turn = w.way.ax === 0 ? (w.dir > 0 ? Math.PI / 2 : -Math.PI / 2) : w.dir > 0 ? 0 : Math.PI;
        const crowd = d < FULL[2] * close ? (w.woman ? crowds.woman : crowds.man) : crowds.far;
        crowd.add(p2.x, 0.12, z, turn, w.phase, w.stride, w.size, w.seed);
        if (raining && w.seed < 0.7) crowds.umbrella.add(p2.x, 0.12, z, turn, w.size, 3, 0, w.seed);
      }
      for (const l of lights) {
        const dx = l.x - cx, dz = l.z - cz;
        if (dx * dx + dz * dz < 810000 && sees(l.x, l.z, 7)) crowds.signal.add(l.x, 0.1, l.z, l.turn, 1, 0, signal(l.key, l.ax, time), 0);
      }
      // before the first picture: one of each kind, deep under the ground, so that no shader waits for its first sight
      if (!time && !step) for (const c of all) if (!c.n) c.add(0, -900, 0, 0, 1, 1, 1, 1);
      for (const c of all) c.send();
    },
    dispose: () => trash.forEach((t) => t.dispose()),
  };
}
