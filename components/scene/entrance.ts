import * as THREE from "three";
import { AIR, SHEEN, type AirUniforms } from "./city/air";
import { signSpots, type SignInput } from "./boards";
import { DOOR_SITES, type DoorSite } from "@/lib/doorSites";
import { SIGN_SITES } from "@/lib/signSites";
import { once } from "./sheet";

/**
 * A way in for every project: a stone and steel portal on the building its sign hangs from, with
 * automatic glass doors, and the gallery glowing behind them. All of them are drawn together, as
 * part of the street. Each is built in its own metres: x to the right as you walk in, y up, z out
 * over the pavement, with the wall at 0.
 */

export type Door = {
  id: string;
  /** Middle of the doorway on the ground, plan metres: x east, y north */
  x: number;
  y: number;
  up: number;
  /** Compass bearing you look when you walk in */
  turn: number;
  /** How far out from the doorway nothing drives or stands: beyond it is the road, so stay above the streetcars there */
  clear: number;
};

/** The floor lies this far above the street */
export const STEP = 0.02;
/** Half the clear opening, its height, and how far the portal stands out of the wall */
export const OPENING = { half: 0.95, high: 2.45 };
const WIDE = 1.7;
const TALL = 3.4;
const OUT = 0.54;
/** The canopy: its underside, how thick, how far it reaches */
const CANOPY = { y: 3.0, thick: 0.085, out: 1.4, wide: 1.86 };
/** How far each leaf slides */
const SLIDE = 0.94;
/** From the middle of King Street to where the traffic's outer side passes */
const LANE = 3.4;
/** Where the kerb runs, and how far a doorstep is built out where there is hardly any pavement */
const KERB = 6.6;
const APRON = 4.25;

const STEEL = 0, STONE = 1, LINE = 2, MAT = 3, LENS = 4, OAK = 5, PLATE = 6, LETTERS = 7, PAVING = 8;

/** The places for this many doors, in the order of the signs. */
export function doorSpots(count: number): (DoorSite | null)[] {
  return signSpots(count).map((s) => DOOR_SITES[SIGN_SITES.indexOf(s)]);
}

class Shape {
  P: number[] = [];
  N: number[] = [];
  U: number[] = [];
  /** what it is made of; which leaf it is part of (-1, 1, or 0); how much light reaches it; 1 only where the pavement is built out */
  K: number[] = [];
  I: number[] = [];
  /** Corners counter-clockwise from the side you see */
  quad(c: number[][], n: number[], kind: number, o: { leaf?: number; shade?: number; uv?: number[][]; built?: number } = {}) {
    const at = this.P.length / 3;
    c.forEach((p, i) => {
      this.P.push(...p);
      this.N.push(...n);
      // along and up the face, in metres
      this.U.push(...(o.uv?.[i] ?? (Math.abs(n[1]) > 0.5 ? [p[0], p[2]] : Math.abs(n[0]) > 0.5 ? [p[2], p[1]] : [p[0], p[1]])));
      this.K.push(kind, o.leaf ?? 0, o.shade ?? 1, o.built ?? 0);
    });
    this.I.push(at, at + 1, at + 2, at, at + 2, at + 3);
  }
  /** A box, without the sides named in `skip` (l r d u b f: left, right, down, up, back, front) */
  box(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, kind: number, skip = "b", o: { leaf?: number; shade?: number; built?: number } = {}) {
    if (!skip.includes("f")) this.quad([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], kind, o);
    if (!skip.includes("b")) this.quad([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], kind, o);
    if (!skip.includes("l")) this.quad([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], kind, o);
    if (!skip.includes("r")) this.quad([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], kind, o);
    if (!skip.includes("u")) this.quad([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], kind, o);
    if (!skip.includes("d")) this.quad([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], kind, o);
  }
  geometry() {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(this.N, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(this.U, 2));
    g.setAttribute("aKind", new THREE.Float32BufferAttribute(this.K, 4));
    g.setIndex(this.I);
    return g;
  }
}

/** Letters on the canopy, and the plate by the door: where they are in the picture that holds them all. */
const SHEET = { w: 1024, row: 136, letters: 780, plate: 204 };
const LETTER_SIZE = { wide: 3.3, tall: (3.3 * 108) / SHEET.letters };
const PLATE_SIZE = { wide: 0.45, tall: 0.3 };

function portal() {
  const s = new Shape();
  const { half: a, high: b } = OPENING;
  for (const k of [-1, 1]) {
    const x = (p: number, q: number): [number, number] => (k < 0 ? [-q, -p] : [p, q]);
    // a blade of steel down each side, stone between it and the doorway
    s.box(...x(WIDE - 0.08, WIDE), 0, TALL, 0, OUT + 0.06, STEEL, "bd");
    s.box(...x(a + 0.05, WIDE - 0.08), 0, TALL - 0.08, 0, OUT - 0.06, STONE, "bdlr");
    // the doorway's own lining, with the line of light in it
    s.box(...x(a, a + 0.05), 0, b + 0.05, 0, OUT, STEEL, "bd", { shade: 0.9 });
    const face = -k;
    s.quad((face > 0 ? [[-a + 0.005, 0.02, 0.31], [-a + 0.005, 0.02, 0.28], [-a + 0.005, b, 0.28], [-a + 0.005, b, 0.31]] : [[a - 0.005, 0.02, 0.28], [a - 0.005, 0.02, 0.31], [a - 0.005, b, 0.31], [a - 0.005, b, 0.28]]), [face, 0, 0], LINE);
  }
  s.box(-a, a, b, b + 0.05, 0, OUT, STEEL, "blr", { shade: 0.9 });
  s.quad([[-a, b - 0.005, 0.28], [a, b - 0.005, 0.28], [a, b - 0.005, 0.31], [-a, b - 0.005, 0.31]], [0, -1, 0], LINE);
  // over the doors, and the blade across the top
  s.box(-a - 0.05, a + 0.05, b + 0.05, TALL - 0.08, 0, OUT - 0.1, STEEL, "bdlr", { shade: 0.8 });
  s.box(-WIDE, WIDE, TALL - 0.08, TALL, 0, OUT + 0.06, STEEL, "b");
  // the canopy: steel outside, oak boards underneath, two lamps in it
  const { y, thick, out, wide } = CANOPY;
  s.box(-wide, wide, y, y + thick, 0, out, STEEL, "bd");
  s.quad([[-wide, y, 0], [wide, y, 0], [wide, y, out], [-wide, y, out]], [0, -1, 0], STEEL, { shade: 0.6 });
  s.quad([[-wide + 0.05, y - 0.004, 0.02], [wide - 0.05, y - 0.004, 0.02], [wide - 0.05, y - 0.004, out - 0.05], [-wide + 0.05, y - 0.004, out - 0.05]], [0, -1, 0], OAK);
  // the project's line again, round the canopy's foot, to be seen from down the street
  s.quad([[-wide - 0.002, y + 0.012, 0], [-wide - 0.002, y + 0.012, out], [-wide - 0.002, y + 0.03, out], [-wide - 0.002, y + 0.03, 0]], [-1, 0, 0], LINE);
  s.quad([[wide + 0.002, y + 0.012, out], [wide + 0.002, y + 0.012, 0], [wide + 0.002, y + 0.03, 0], [wide + 0.002, y + 0.03, out]], [1, 0, 0], LINE);
  s.quad([[-wide, y + 0.012, out + 0.002], [wide, y + 0.012, out + 0.002], [wide, y + 0.03, out + 0.002], [-wide, y + 0.03, out + 0.002]], [0, 0, 1], LINE);
  for (const x of [-0.95, 0.95]) {
    const n = 14;
    const at = s.P.length / 3;
    for (let i = 0; i < n; i++) {
      s.P.push(x + Math.cos((i / n) * 6.2832) * 0.062, y - 0.007, 0.88 + Math.sin((i / n) * 6.2832) * 0.062);
      s.N.push(0, -1, 0);
      s.U.push(0, 0);
      s.K.push(LENS, 0, 1, 0);
      if (i > 1) s.I.push(at, at + i - 1, at + i);
    }
  }
  // the name, standing on the canopy's edge (seen from both sides)
  const { wide: lw, tall: lt } = LETTER_SIZE;
  for (const z of [out - 0.07, out - 0.1])
    s.quad([[-lw / 2, y + thick, z], [lw / 2, y + thick, z], [lw / 2, y + thick + lt, z], [-lw / 2, y + thick + lt, z]], [0, 0, z > out - 0.08 ? 1 : -1], LETTERS, { uv: [[0, 0], [1, 0], [1, 1], [0, 1]] });
  // the plate beside the door with its own small lamp
  const px = 1.325;
  const pz = OUT - 0.06;
  s.box(px - PLATE_SIZE.wide / 2, px + PLATE_SIZE.wide / 2, 1.42, 1.42 + PLATE_SIZE.tall, pz, pz + 0.014, STEEL, "bf");
  s.quad([[px - PLATE_SIZE.wide / 2, 1.42, pz + 0.014], [px + PLATE_SIZE.wide / 2, 1.42, pz + 0.014], [px + PLATE_SIZE.wide / 2, 1.42 + PLATE_SIZE.tall, pz + 0.014], [px - PLATE_SIZE.wide / 2, 1.42 + PLATE_SIZE.tall, pz + 0.014]], [0, 0, 1], PLATE, { uv: [[0, 0], [1, 0], [1, 1], [0, 1]] });
  s.box(px - 0.13, px + 0.13, 1.82, 1.845, pz + 0.05, pz + 0.085, STEEL, "d");
  s.box(px - 0.006, px + 0.006, 1.826, 1.838, pz, pz + 0.05, STEEL, "bf");
  s.quad([[px - 0.12, 1.819, pz + 0.054], [px + 0.12, 1.819, pz + 0.054], [px + 0.12, 1.819, pz + 0.081], [px - 0.12, 1.819, pz + 0.081]], [0, -1, 0], LENS);
  // underfoot: a steel sill and a mat
  s.box(-a, a, 0, STEP, 0, OUT - 0.02, STEEL, "bdlr");
  s.box(-a + 0.04, a - 0.04, 0, 0.03, OUT + 0.06, OUT + 0.98, MAT, "bd");
  // each leaf: a slim frame round its glass, a darker rail at the foot
  for (const k of [-1, 1]) {
    const x = (p: number, q: number): [number, number] => (k < 0 ? [-q, -p] : [p, q]);
    const o = { leaf: k };
    s.box(...x(0.003, 0.043), STEP, b, 0.06, 0.1, STEEL, "", o);
    s.box(...x(a - 0.04, a + 0.005), STEP, b, 0.06, 0.1, STEEL, "", o);
    s.box(...x(0.043, a - 0.04), b - 0.06, b, 0.06, 0.1, STEEL, "lru", o);
    s.box(...x(0.043, a - 0.04), STEP, STEP + 0.09, 0.06, 0.1, STEEL, "lrd", o);
  }
  // where the houses stand at the road's edge: a stone doorstep over the parking lane, with a kerb
  s.box(-2.9, 2.9, 0, 0.016, 0, 1, PAVING, "bd", { built: 1 });
  return s.geometry();
}

const flat = (w: number, z0: number, z1: number, y0: number, y1: number, lying = false) => {
  const s = new Shape();
  if (lying) s.quad([[-w, y0, z1], [w, y0, z1], [w, y0, z0], [-w, y0, z0]], [0, 1, 0], 0, { uv: [[-1, 1], [1, 1], [1, 0], [-1, 0]] });
  else s.quad([[-w, y0, z0], [w, y0, z0], [w, y1, z0], [-w, y1, z0]], [0, 0, 1], 0);
  return s.geometry();
};

/** Every name twice: as letters for the canopy, and on an enamel plate. One row for each door. */
function words(projects: SignInput[], font: string, small: boolean) {
  const k = small ? 0.75 : 1;
  const c = document.createElement("canvas");
  c.width = SHEET.w * k;
  c.height = SHEET.row * projects.length * k;
  const g = c.getContext("2d")!;
  g.scale(k, k);
  g.fillStyle = "#000";
  g.fillRect(0, 0, SHEET.w, SHEET.row * projects.length);
  g.textBaseline = "middle";
  const fit = (text: string, width: number, most: number, family: string) => {
    g.font = `100px ${family}`;
    const size = Math.min(most, (100 * width) / g.measureText(text).width);
    g.font = `${size}px ${family}`;
    return size;
  };
  projects.forEach((p, i) => {
    const y = i * SHEET.row;
    const name = p.lines.join(" ");
    g.fillStyle = "#fff";
    g.textAlign = "center";
    fit(name, SHEET.letters - 24, 96, font);
    // the letters' feet stand on the canopy (or the tail of a Q does)
    g.textBaseline = "alphabetic";
    g.fillText(name, SHEET.letters / 2, y + 14 + 108 - Math.max(3, g.measureText(name).actualBoundingBoxDescent + 2));
    g.textBaseline = "middle";
    // the plate: cream enamel, a dark line round it
    const x = SHEET.letters + 20;
    const { plate: w } = SHEET;
    g.fillStyle = "#efe5d2";
    g.fillRect(x, y, w, SHEET.row);
    g.strokeStyle = "#191512";
    g.lineWidth = 2.5;
    g.strokeRect(x + 6, y + 6, w - 12, SHEET.row - 12);
    g.fillStyle = "#191512";
    g.textAlign = "left";
    g.font = `22px ${font}`;
    g.fillText(`No ${i + 1}`, x + 16, y + 27);
    g.textAlign = "center";
    const lines = p.lines;
    const each = Math.min(...lines.map((l) => fit(l, w - 34, lines.length > 1 ? 30 : 36, font)));
    g.font = `${each}px ${font}`;
    lines.forEach((l, j) => g.fillText(l, x + w / 2, y + 82 + (j - (lines.length - 1) / 2) * each * 1.12));
  });
  const t = once(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

const place = /* glsl */ `
  attribute vec4 aKind, iAt, iTint; attribute vec2 iMore;
  uniform float uVisit, uGate;
  out vec3 vW, vN, vL, vP, vTint; out vec2 vUv; flat out vec4 vKind; flat out float vId, vDeep;
  void main() {
    vec3 p = position; vId = float(gl_InstanceID); vKind = aKind; vTint = iTint.rgb; vUv = uv; vDeep = iMore.x;
    // only the doors of the building being visited open
    p.x += aKind.y * uGate * ${SLIDE.toFixed(3)} * (abs(vId - uVisit) < .5 ? 1. : 0.);
    // the doorstep reaches from the wall to the new kerb; where there is a pavement it is folded away
    if (aKind.w > .5) p *= vec3(iMore.x > .1 ? 1. : 0., 1., iMore.x);
    vP = p; vL = normal; float c = cos(iAt.w), s = sin(iAt.w); vW = iAt.xyz + vec3(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); vN = vec3(c * normal.x + s * normal.z, normal.y, -s * normal.x + c * normal.z);
    gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
  }`;
const IO = "in vec3 vW, vN, vL, vP, vTint; in vec2 vUv; flat in vec4 vKind; flat in float vId, vDeep; out vec4 color;";
const WARM = "vec3(1., .77, .50)";

/** Light from the two lamps in the canopy, and what falls out of the doorway. */
const NEARBY = /* glsl */ `
  vec3 nearby(vec3 p, vec3 n) {
    vec3 sum = vec3(0.);
    for (int i = 0; i < 2; i++) { vec3 l = vec3(i == 0 ? -.95 : .95, ${(CANOPY.y - 0.02).toFixed(2)}, .88) - p; float q = dot(l, l); l /= sqrt(q); sum += ${WARM} * max(dot(n, l), 0.) * pow(max(l.y, 0.), 1.6) * 2.1 / (q + .12); }
    // the doorway is a tall soft lamp
    vec3 d = vec3(clamp(p.x, -.9, .9), clamp(p.y, .1, 2.35), 0.) - p; float r = dot(d, d); d = normalize(d + vec3(0., 0., -.05));
    sum += ${WARM} * max(dot(n, d) * .8 + .2, 0.) * max(-d.z * .8 + .2, 0.) * .85 / (.55 + r);
    return sum;
  }`;

export function createEntrances(air: AirUniforms, projects: SignInput[], font: string, small: boolean) {
  const spots = doorSpots(projects.length);
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const at: number[] = [];
  const tint: number[] = [];
  const more: number[] = [];
  const doors: (Door | null)[] = projects.map((p, i) => {
    const spot = spots[i];
    const c = new THREE.Color(p.color);
    tint.push(c.r, c.g, c.b, 1);
    if (!spot) {
      at.push(0, -500, 0, 0);
      more.push(0, 0);
      return null;
    }
    const [x, y, , wall, turn] = spot;
    at.push(x, 0, -y, -THREE.MathUtils.degToRad(turn));
    air.uDoors.value[i]?.set(x, -y);
    more.push(wall < KERB + 2.2 ? wall - APRON : 0, 0);
    return { id: p.id, x, y, up: STEP, turn, clear: Math.min(7, wall - LANE) };
  });
  const iAt = new THREE.InstancedBufferAttribute(new Float32Array(at), 4);
  const iTint = new THREE.InstancedBufferAttribute(new Float32Array(tint), 4);
  const iMore = new THREE.InstancedBufferAttribute(new Float32Array(more), 2);

  const own = { uVisit: { value: -1 }, uGate: { value: 0 } };
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const peek = { uPeekA: { value: blank as THREE.Texture }, uPeekB: { value: blank as THREE.Texture }, uPeek: { value: new THREE.Vector3(1, 1, 0) }, uGain: { value: 1 } };
  const names = words(projects, font, small);
  trash.push(names, blank);
  const add = (g: THREE.InstancedBufferGeometry, m: THREE.ShaderMaterial, order = 0) => {
    g.setAttribute("iAt", iAt);
    g.setAttribute("iTint", iTint);
    g.setAttribute("iMore", iMore);
    g.instanceCount = projects.length;
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    mesh.renderOrder = order;
    group.add(mesh);
    trash.push(g, m);
    return mesh;
  };

  const solids = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    alphaToCoverage: true,
    uniforms: { ...air, ...own, uWords: { value: names }, uGain: peek.uGain },
    vertexShader: place,
    fragmentShader: /* glsl */ `
      ${AIR} ${SHEEN} ${IO} ${NEARBY}
      uniform sampler2D uWords; uniform float uGain;
      vec4 sheet(vec2 q, float from, float wide, float low, float tall) { return texture(uWords, vec2((from + q.x * wide) / ${SHEET.w}., 1. - (vId * ${SHEET.row}. + low + (1. - q.y) * tall) / ${(SHEET.row * projects.length).toFixed(1)})); }
      void main() {
        int k = int(vKind.x + .5); vec3 n = normalize(vN), view = normalize(vW - cameraPosition), p = vP; float far = distance(vW, cameraPosition), cover = 1.;
        // a leaf that has slid open is inside the wall
        if (abs(vKind.y) > .5 && abs(p.x) > 1.6) discard;
        vec3 a = vec3(.03), glow = vec3(0.); float shine = 0., f0 = .04, fine = smoothstep(30., 6., far);
        if (k == ${STEEL}) { float brushed = noise2(vUv * vec2(3., 90.)) * .5 + noise2(vUv * 2.3) * .5; a = vec3(.060, .050, .043) * (.75 + .5 * brushed); shine = .85; f0 = .20; }
        else if (k == ${STONE}) {
          // travertine: level bands, small holes, a joint every 66 cm
          float band = noise2(vec2(p.x * .9 + vId * 9., p.y * 11.)) * .6 + noise2(vec2(p.x * 3., p.y * 38.)) * .4; a = mix(vec3(.50, .405, .300), vec3(.63, .535, .42), band);
          float hole = smoothstep(.78, .95, noise2(vec2(p.x * 34. + 4., p.y * 120.))) * smoothstep(.45, .7, noise2(p.xy * vec2(2.2, 7.) + 9.)) * smoothstep(9., 3., far); a *= 1. - .38 * hole; float j = abs(fract(p.y / .664) - .5) * .664; a *= 1. - .55 * smoothstep(.326, .330, j) * smoothstep(60., 15., far); shine = .10;
        }
        else if (k == ${LINE}) { a = vec3(.2); glow = mix(vTint, vec3(1.), .12) * mix(1.5, 2.6, uLamps); }
        else if (k == ${MAT}) { a = vec3(.030, .026, .022) * (.6 + .8 * noise2(vUv * vec2(160., 190.)) * fine + .4 * (1. - fine)); }
        else if (k == ${LENS}) { a = vec3(.5); glow = ${WARM} * mix(2.2, 6., uLamps); }
        else if (k == ${OAK}) { float b = floor(vUv.x / .12), g = abs(fract(vUv.x / .12) - .5) * .12; a = vec3(.36, .215, .115) * (.82 + .3 * hash1(b)) * (.85 + .3 * noise2(vec2(vUv.x * 60., vUv.y * 3. + b * 7.))); a *= 1. - .7 * smoothstep(.055, .058, g); }
        else if (k == ${PLATE}) { a = pow(sheet(vUv, ${SHEET.letters + 20}., ${SHEET.plate}., 0., ${SHEET.row}.).rgb, vec3(2.2)); shine = .5; }
        else if (k == ${LETTERS}) { cover = sheet(vUv, 0., ${SHEET.letters}., 14., 108.).r; if (cover < .04) discard; cover = clamp((cover - .45) / max(fwidth(cover), .05) + .5, 0., 1.); a = vec3(.6, .56, .5); glow = vec3(1., .86, .66) * mix(.55, 1.5, uLamps) * (.75 + .5 * vUv.y); }
        else if (k == ${PAVING}) { vec2 q = p.xz / vec2(.62, .42); q.x += .5 * mod(floor(q.y), 2.); vec2 e = abs(fract(q) - .5); float edge = max(step(2.9 - .16, abs(p.x)), step(vDeep - .16, p.z)); a = vec3(.30, .285, .26) * (.80 + .3 * hash2(floor(q)) * (1. - edge)) * (.85 + .3 * noise2(p.xz * 5.)); a *= 1. - .5 * max(smoothstep(.485, .5, e.x), smoothstep(.475, .495, e.y)) * fine * (1. - edge); a = mix(a, vec3(.46, .44, .41), edge); }
        if (k == ${STEEL} || k == ${PAVING}) a = snowed(a, vW, vN, .9);
        a *= 1. - .25 * uWet * step(p.z, 9.) * (k == ${STONE} || k == ${PAVING} ? 1. : 0.);
        // under the canopy, and inside the portal, less of the sky is seen
        float under = k == ${PAVING} ? 0. : smoothstep(${(CANOPY.out + 0.1).toFixed(2)}, .2, p.z) * smoothstep(${(CANOPY.y + 0.05).toFixed(2)}, 2.1, p.y); float seen = skySeen(vW + n * 3.) * vKind.z * (1. - .45 * under), lit; vec3 light = daylight(vW, n, seen, lit);
        if (k == ${OAK} || k == ${LENS}) light *= .55;
        vec3 own_ = nearby(p, vL) * uGain * mix(.45, 1., uLamps);
        if (k == ${PLATE}) own_ += ${WARM} * mix(.5, 1.1, uLamps) * smoothstep(1.3, 1.74, p.y) * exp(-pow((p.x - 1.325) / .22, 2.));
        if (k == ${STONE}) own_ += ${WARM} * mix(.2, .5, uLamps) * smoothstep(.75, 0., abs(p.y - 1.45)) * exp(-pow((p.x - 1.325) / .26, 2.)) * smoothstep(1.86, 1.80, p.y);
        if (k == ${STEEL}) own_ += vTint * exp(-pow((p.z - .295) / .12, 2.)) * step(abs(p.x), .96) * .5;
        vec3 c = a * (light + own_);
        if (shine > 0.) { vec3 r = reflect(view, n); float f = f0 + (1. - f0) * pow(1. - max(dot(-view, n), 0.), 5.); c = mix(c, sheen(r, seen) + own_ * .10, f * shine); c += uSunLight * lit * shine * f0 * pow(max(dot(r, uSun), 0.), 60.) * 2.; }
        color = vec4(haze(c + glow, vW), cover);
      }`,
  });
  // (both sides of the letters and the leaves are modelled, so one side of every face is enough)
  add(portal(), solids);

  /* The gallery, as it is seen through a closed door: a picture taken in the doorway, laid on the
     walls of a box the size of the room, so it moves as a room would. The real one is only drawn
     behind the door being visited. */
  const inside = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air, ...own, ...peek, uReal: { value: 0 } },
    vertexShader: place,
    fragmentShader: /* glsl */ `
      ${AIR} ${IO}
      uniform sampler2D uPeekA, uPeekB; uniform vec3 uPeek; uniform float uGain, uVisit, uReal;
      void main() {
        if (uReal > .5 && abs(vId - uVisit) < .5) discard;
        // the portal's axes: to the right, up, out
        vec3 z = vN, x = vec3(vN.z, 0., -vN.x), v = normalize(vW - cameraPosition), d = vec3(dot(v, x), v.y, dot(v, z)), p = vec3(vP.xy, 0.); d.z = min(d.z, -1e-3);
        // first the passage, then the room
        vec3 q = (vec3(d.x > 0. ? 1.7 : -1.7, d.y > 0. ? 2.75 : 0., -1.5) - p) / d; float s = min(q.x, min(q.y, q.z)); vec3 h = p + d * s;
        if (s == q.z) { q = (vec3(d.x > 0. ? 4.5 : -4.5, d.y > 0. ? 4.2 : 0., -12.5) - p) / d; s = min(q.x, min(q.y, q.z)); h = p + d * s; }
        vec3 e = normalize(h - vec3(0., 1.6, -.2)); vec2 at = vec2(atan(e.x, -e.z) / 3.14159265 + .5, asin(e.y) / 3.14159265 + .5);
        vec3 c = pow(textureLod(uPeekA, at, 0.).rgb, vec3(2.2)) * uPeek.x; float line = pow(textureLod(uPeekB, at, 0.).r, 2.2) * uPeek.y;
        // a print in the project's colour on the far wall
        vec2 o = abs(h.xy - vec2(-2., 1.82)) - vec2(1.8, 1.2); if (h.z < -12.4 && max(o.x, o.y) < 0.) c *= mix(vTint * 1.1, vTint * .35, smoothstep(2.8, .7, h.y)) + .03;
        // and that print in the polished floor
        if (h.y < .01) { vec3 m = h + vec3(e.x, -e.y, e.z) * (-12.45 - h.z) / min(e.z, -1e-3); vec2 k = smoothstep(vec2(.5), vec2(-.3), abs(m.xy - vec2(-2., 1.82)) - vec2(1.8, 1.2)); c *= mix(vec3(1.), vTint * 1.1 + .08, k.x * k.y); }
        c = mix(vec3(1., .60, .28) * .34 * (.5 + .5 * smoothstep(3.4, 0., length(h.xy - vec2(0., 1.6)))), c + line * vTint * 1.3, uPeek.z) * uGain;
        color = vec4(haze(c, vW), 1.);
      }`,
  });
  add(flat(OPENING.half + 0.01, 0.015, 0, 0, OPENING.high + 0.01), inside);

  /* glass: the street on it, thin as it is */
  const leaves = new Shape();
  for (const k of [-1, 1]) leaves.quad([[k < 0 ? -OPENING.half + 0.04 : 0.04, 0.11, 0.08], [k < 0 ? -0.04 : OPENING.half - 0.04, 0.11, 0.08], [k < 0 ? -0.04 : OPENING.half - 0.04, OPENING.high - 0.06, 0.08], [k < 0 ? -OPENING.half + 0.04 : 0.04, OPENING.high - 0.06, 0.08]], [0, 0, 1], 0, { leaf: k });
  const glass = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { ...air, ...own },
    vertexShader: place,
    fragmentShader: /* glsl */ `
      ${AIR} ${SHEEN} ${IO}
      void main() {
        if (abs(vP.x) > 1.6) discard;
        vec3 n = normalize(vN), view = normalize(vW - cameraPosition); bool out_ = dot(n, view) < 0.; if (!out_) n = -n;
        float f = .04 + .96 * pow(1. - max(dot(-view, n), 0.), 5.), seen = skySeen(vW + n * 5.), lit = dot(n, uSun) > 0. ? sunlight(vW, n) : 0.; vec3 r = reflect(view, n);
        // (from inside it is the dim room it shows, not the sky)
        vec3 c = out_ ? sheen(r, seen) * f + uSunLight * lit * pow(max(dot(r, uSun), 0.), 900.) * 8. : vec3(.10, .075, .05) * f;
        // a row of small frosted squares at chest height, so nobody walks into it
        vec2 q = vec2(vP.x / .075, (vP.y - .86) / .075); vec2 e = abs(fract(q) - .5); float w = fwidth(q.x) + .001, dots = (1. - smoothstep(.2 - w, .2 + w, max(e.x, e.y))) * step(0., q.y) * step(q.y, 1.);
        vec3 frost = daylight(vW, n, seen, lit) * .35 + ${WARM} * .16; float a = f * .8 + .03; c = mix(c, frost, dots * .5); a = mix(a, 1., dots * .5);
        color = vec4(c, a);
      }`,
  });
  add(leaves.geometry(), glass, 13);

  /* the light that falls out over the pavement */
  const pool = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uLamps: air.uLamps, uWet: air.uWet, uGain: peek.uGain, ...own },
    vertexShader: place,
    fragmentShader: /* glsl */ `
      ${IO} uniform float uLamps, uWet, uGain;
      void main() {
        float z = vP.z, w = .95 + z * .62, soft = .10 + z * .34; float beam = smoothstep(w + soft, w - soft, abs(vP.x)) * exp(-z * .42) * smoothstep(5.6, 3., z);
        vec2 a = (vP.xz - vec2(-.95, .88)), b = vP.xz - vec2(.95, .88); float lamps = exp(-dot(a, a) / 1.1) + exp(-dot(b, b) / 1.1);
        vec3 c = ${WARM} * (beam * .62 + lamps * .34) + vTint * beam * .16;
        color = vec4(c * .30 * mix(.22, 1., uLamps) * uGain * (1. - .3 * uWet), 1.);
      }`,
  });
  add(flat(3.6, 0.02, 5.6, 0.018, 0, true), pool, 11);

  return {
    group,
    doors,
    /** Which door is the one being visited (-1 none), and whether the real room stands behind it */
    visit(index: number, real: boolean) {
      own.uVisit.value = index;
      inside.uniforms.uReal.value = real ? 1 : 0;
    },
    set gate(open: number) {
      own.uGate.value = open;
    },
    /** How bright the gallery's lamps look from the street */
    set gain(g: number) {
      peek.uGain.value = g;
    },
    /** The picture of the room for the doors that stay shut */
    peek(lamps: THREE.Texture, strip: THREE.Texture, peaks: [number, number]) {
      peek.uPeekA.value = lamps;
      peek.uPeekB.value = strip;
      peek.uPeek.value.set(peaks[0], peaks[1], 1);
    },
    dispose: () => trash.forEach((t) => t.dispose()),
  };
}
export type Entrances = ReturnType<typeof createEntrances>;
