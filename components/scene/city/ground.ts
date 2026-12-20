import * as THREE from "three";
import { AIR, MIRROR, type AirUniforms } from "./air";
import type { CityData } from "./buildings";
import type { Light } from "../sky/light";
import { roomPoint } from "../tour";

/** Streets with streetcar tracks down the middle */
export const TRACKS = new Set(["King", "Queen", "Dundas", "Spadina", "Bathurst", "Queens Quay"]);
export const LAMP_GAP = 32;

/* ------------------------------------------------- the city beyond the model */

/** Steady pseudo-random numbers: the same city for everyone */
const steady = (n: number) => {
  const x = Math.sin(n * 127.1 + 11.3) * 43758.5453;
  return x - Math.floor(x);
};

/** Past the modelled buildings the city goes on in neighbourhoods of this many metres, main streets between them. */
const DISTRICT = 480;
/** How far it goes, in neighbourhoods each way from the CN Tower: to the edge of the ground */
const REACH = 25;
type District = { turned: boolean; rows: number; kind: "homes" | "works" | "park"; trees: number };
const district = (i: number, j: number): District => {
  const h = (k: number) => steady(i * 7.31 + j * 157.77 + k * 41.9);
  const kind = h(3);
  return { turned: h(1) > 0.72, rows: 4 + Math.floor(h(2) * 3), kind: kind < 0.1 ? "works" : kind < 0.17 ? "park" : "homes", trees: h(5) };
};

/** The lake's edge as it runs on past the modelled city: Humber Bay to the west, the Port Lands and the Beaches to the east. */
const SHORE: [x: number, y: number][] = [
  [-12000, -3000], [-10000, -1900], [-8300, -560], [-7500, 160], [-6800, 760], [-5800, 900], [-4800, 720], [-4000, 120], [-3400, -440], [-2800, -640], [-2100, -600],
  [2300, -452], [2480, -820], [2900, -1560], [3600, -1720], [4400, -1480], [5000, -900], [5800, -260], [6800, 90], [7900, 450], [10000, 1400], [12000, 2300],
];
const shoreAt = (x: number) => {
  let i = 1;
  while (i < SHORE.length - 1 && SHORE[i][0] < x) i++;
  const [ax, ay] = SHORE[i - 1], [bx, by] = SHORE[i];
  const k = THREE.MathUtils.clamp((x - ax) / (bx - ax), 0, 1);
  return ay + (by - ay) * k;
};

/** Towers that stand out on the horizon, as they do: where, how many, how tall, how far apart */
const CLUSTERS: [x: number, y: number, many: number, tall: number, wide: number][] = [
  [917, 4995, 16, 95, 420], [1192, 7070, 24, 130, 520], [-5740, 3038, 12, 75, 480], [-7435, 470, 22, 150, 420], [-3350, 900, 12, 70, 420],
  [-2500, 3300, 9, 62, 600], [3700, 3700, 14, 70, 800], [5200, 5600, 12, 80, 900], [-900, 3700, 10, 60, 600], [-8800, 1500, 14, 80, 900], [3200, 1100, 16, 75, 620], [-4300, 5600, 12, 70, 1100],
];

/** Houses and blocks of flats beyond the modelled city, so that it goes on in the round: plain shapes in rows
 * along the same streets the ground shows. Each stands on its spot with a colour and a roof of its own. */
function outskirts(data: CityData, air: AirUniforms, picture: CanvasImageSource & { width: number; height: number }, small: boolean) {
  const [ox, oy] = data.origin;
  const [w, h] = data.size;
  // where the model has nothing: the part of its map that is neither built on nor water, far from any building
  const step = 16;
  const gw = Math.round(w / step), gh = Math.round(h / step);
  const canvas = document.createElement("canvas");
  canvas.width = gw;
  canvas.height = gh;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(picture, 0, 0, gw, gh);
  const pixels = ctx.getImageData(0, 0, gw, gh).data;
  const green = (x: number, y: number, r: number) => {
    const gx = Math.floor((x - ox) / step), gy = Math.floor((y - oy) / step), n = Math.ceil(r / step);
    let sum = 0;
    for (let j = -n; j <= n; j++)
      for (let i = -n; i <= n; i++) {
        const u = gx + i, v = gy + j;
        // (off the map there is nothing to stand in the way)
        sum += u < 0 || v < 0 || u >= gw || v >= gh ? 1 : pixels[((gh - 1 - v) * gw + u) * 4 + 1] / 255;
      }
    return sum / (2 * n + 1) ** 2;
  };
  const free = (x: number, y: number, r: number) => {
    if (y < shoreAt(x) + 45 + r) return false;
    if (Math.abs(x) < 2400 && y < 130) return false; // (south of the railway it is parks and yards)
    if (x < ox - 40 || x > ox + w + 40 || y > oy + h + 40) return true;
    if (Math.abs(x) < 1290 && y < 1990) return false; // (in the middle of town a green is a park)
    // plain shapes are for the distance: none near the tower the visitor lives in
    const q = roomPoint({ x, y, up: 0 });
    return Math.hypot(q.x, q.z) > (r > 30 ? 700 : 380) && green(x, y, r) > 0.98 && green(x, y, 64) > 0.66;
  };
  const reach = small ? 900 : 1500;
  const sectors = new Map<string, { at: number[]; form: number[] }>();
  const put = (x: number, y: number, along: number, deep: number, tall: number, ridge: number, tone: number, turned: boolean) => {
    const key = `${Math.floor(x / (DISTRICT * 3))},${Math.floor(y / (DISTRICT * 3))}`;
    let s = sectors.get(key);
    if (!s) sectors.set(key, (s = { at: [], form: [] }));
    s.at.push(x, y, turned ? along : deep, turned ? deep : along);
    s.form.push(tall, ridge, tone);
  };
  for (let i = -REACH; i < REACH; i++)
    for (let j = -REACH; j < REACH; j++) {
      const cx = (i + 0.5) * DISTRICT, cy = (j + 0.5) * DISTRICT;
      const off = Math.max(ox - cx, cx - ox - w, oy - cy, cy - oy - h);
      if (off > reach + DISTRICT / 2 || cy < shoreAt(cx) - DISTRICT) continue;
      const d = district(i, j);
      let seed = (i + 40) * 977 + (j + 40) * 31;
      const next = () => steady(seed++ * 0.713);
      const place = (across: number, up: number) => (d.turned ? [i * DISTRICT + up, j * DISTRICT + across] : [i * DISTRICT + across, j * DISTRICT + up]);
      if (d.kind === "park") continue;
      if (d.kind === "works") {
        for (let a = 0; a < 5; a++)
          for (let b = 0; b < 5; b++) {
            if (next() < 0.25) continue;
            const [x, y] = place(48 + a * 96 + (next() - 0.5) * 12, 48 + b * 96 + (next() - 0.5) * 12);
            if (free(x, y, 40)) put(x, y, 34 + next() * 44, 30 + next() * 40, 6 + next() * 9, 0, 0.75 + next() * 0.25, d.turned);
          }
        continue;
      }
      const width = DISTRICT / d.rows;
      for (let r = 0; r < d.rows; r++)
        for (const side of [-1, 1]) {
          let up = 16;
          while (up < DISTRICT - 22) {
            // a few houses under one roof, then a gap; a street across the middle
            const along = 9 + next() * 17;
            if (up < 252 && up + along > 228) up = 252;
            const deep = 10 + next() * 4;
            const flat = next() < 0.3;
            const [x, y] = place((r + 0.5) * width + side * (10 + deep / 2), up + along / 2);
            if (free(x, y, 16)) put(x, y, along, deep, flat ? 7 + next() * 3 : 5 + next() * 2, flat ? 0 : 2.2 + next() * 1.6, next(), d.turned);
            up += along + 2.5 + next() * 3;
          }
        }
      // along the main street, shops with a floor or two above, and here and there a block of flats
      for (let up = 24; up < DISTRICT - 40; up += 44) {
        const [x, y] = place(17, up + 18);
        if (next() < 0.7 && free(x, y, 26)) put(x, y, 34, 12, 8 + next() * 5, 0, next(), d.turned);
      }
      if (next() < 0.3) {
        const [x, y] = place(DISTRICT * (0.2 + 0.6 * next()), DISTRICT * (0.2 + 0.6 * next()));
        if (free(x, y, 40)) put(x, y, 34 + next() * 30, 17, 26 + next() * 40, 0, 0.3 + next() * 0.7, next() < 0.5);
      }
    }
  CLUSTERS.forEach(([x, y, many, tall, wide], c) => {
    for (let k = 0; k < many; k++) {
      const h = (n: number) => steady(c * 51.7 + k * 3.9 + n * 17.3);
      const a = h(1) * 6.2832, r = Math.sqrt(h(2)) * wide;
      const at = [x + Math.cos(a) * r, y + Math.sin(a) * r];
      if (free(at[0], at[1], 30)) put(at[0], at[1], 22 + h(3) * 22, 20 + h(4) * 8, tall * (0.45 + 0.75 * h(5) * h(5)), 0, 0.3 + h(6) * 0.7, h(7) < 0.5);
    }
  });

  /* one house: four walls, two gable ends and a roof, whose ridge can be let down flat */
  const shape: number[] = [];
  const faces: number[] = []; // 0 to 3 a wall's side, 4 and 5 the slopes
  const tri = (face: number, ...p: [number, number, number][]) => p.forEach((q) => (shape.push(...q), faces.push(face)));
  // x across, y 0 the ground, 1 the eaves, 2 the ridge, z along
  const wall = (face: number, a: [number, number], b: [number, number]) => {
    tri(face, [a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], 1, b[1]]);
    tri(face, [a[0], 0, a[1]], [b[0], 1, b[1]], [a[0], 1, a[1]]);
  };
  wall(0, [0.5, 0.5], [0.5, -0.5]);
  wall(1, [-0.5, -0.5], [-0.5, 0.5]);
  wall(2, [-0.5, 0.5], [0.5, 0.5]);
  wall(3, [0.5, -0.5], [-0.5, -0.5]);
  tri(2, [-0.5, 1, 0.5], [0.5, 1, 0.5], [0, 2, 0.5]);
  tri(3, [0.5, 1, -0.5], [-0.5, 1, -0.5], [0, 2, -0.5]);
  tri(4, [0.5, 1, 0.5], [0.5, 1, -0.5], [0, 2, -0.5]);
  tri(4, [0.5, 1, 0.5], [0, 2, -0.5], [0, 2, 0.5]);
  tri(5, [-0.5, 1, -0.5], [-0.5, 1, 0.5], [0, 2, 0.5]);
  tri(5, [-0.5, 1, -0.5], [0, 2, 0.5], [0, 2, -0.5]);

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air },
    vertexShader: /* glsl */ `
      in float face; in vec4 iAt; in vec3 iForm;
      out vec3 vW; out vec3 vN; out vec2 vUvW; flat out vec4 vKind;
      void main() {
        // the ridge runs along the longer side
        bool longer = iAt.z > iAt.w; vec2 size = longer ? iAt.wz : iAt.zw;
        vec3 q = vec3(position.x * size.x, min(position.y, 1.) * iForm.x + max(position.y - 1., 0.) * iForm.y, position.z * size.y);
        vec3 n = face < .5 ? vec3(1., 0., 0.) : face < 1.5 ? vec3(-1., 0., 0.) : face < 2.5 ? vec3(0., 0., 1.) : face < 3.5 ? vec3(0., 0., -1.) : normalize(vec3(face < 4.5 ? iForm.y : -iForm.y, size.x * .5, 0.));
        vUvW = vec2(face < 1.5 ? q.z : q.x, q.y);
        if (longer) { q = vec3(q.z, q.y, -q.x); n = vec3(n.z, n.y, -n.x); }
        vW = q + vec3(iAt.x, 0., -iAt.y); vN = n;
        vKind = vec4(face > 3.5 ? 1. : 0., iForm.z, fract(iForm.z * 57.31 + iAt.x * .0173), iForm.x);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${AIR}
      in vec3 vW; in vec3 vN; in vec2 vUvW; flat in vec4 vKind; out vec4 color;
      void main() {
        float far = distance(vW, cameraPosition), t = vKind.y, u = vKind.z, tall = step(16., vKind.w), fine = smoothstep(mix(1300., 2600., tall), mix(350., 900., tall), far);
        vec3 wall = t < .34 ? mix(vec3(.20, .098, .066), vec3(.29, .165, .11), u) : t < .66 ? mix(vec3(.30, .26, .20), vec3(.42, .37, .29), u) : mix(vec3(.24, .235, .23), vec3(.46, .45, .43), u);
        vec3 roof = u < .55 ? mix(vec3(.062, .058, .056), vec3(.115, .10, .088), t) : mix(vec3(.20, .195, .19), vec3(.33, .325, .31), t);
        vec3 a = vKind.x > .5 ? roof : wall;
        // windows, storey by storey; from further off only the grey they make of the wall
        vec2 w = vec2(vUvW.x / mix(3.4, 3.1, tall), vUvW.y / 3.05), f = abs(fract(w) - .5), id = floor(w);
        float pane = vKind.x > .5 || vUvW.y > vKind.w ? 0. : mix(.24, smoothstep(.30, .24, f.x) * smoothstep(.31, .25, f.y), fine) * step(.4, vUvW.y);
        a = mix(a, vec3(.045, .05, .056), pane * .85);
        a = snowed(a, vW, vN, .9);
        float lit, seen = mix(.62, 1., clamp(vW.y / 9., 0., 1.)); vec3 c = a * daylight(vW, vN, seen, lit);
        // lamps behind the curtains
        float on = mix(.28 * hash2(floor(id / vec2(2., 3.)) + u * 70.), step(1. - mix(.36, .10, uLate), hash2(id + vec2(u * 91., t * 37.))), fine);
        c += vec3(1., .74, .44) * pane * on * uLamps * mix(.55, 1., tall);
        // (lost in the air where the ground is)
        color = vec4(mix(haze(c, vW), softSky(normalize(vec3(vW.x - cameraPosition.x, far * .05, vW.z - cameraPosition.z))), smoothstep(3200., 10800., far)), 1.);
      }`,
  });
  const base = new THREE.Float32BufferAttribute(shape, 3);
  const face = new THREE.Float32BufferAttribute(faces, 1);
  const trash: { dispose(): void }[] = [material];
  const meshes = Array.from(sectors.values()).map(({ at, form }) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", base);
    g.setAttribute("face", face);
    g.setAttribute("iAt", new THREE.InstancedBufferAttribute(new Float32Array(at), 4));
    g.setAttribute("iForm", new THREE.InstancedBufferAttribute(new Float32Array(form), 3));
    g.instanceCount = at.length / 4;
    // round all of its houses, so a part of the city behind you costs nothing
    const box = new THREE.Box3();
    for (let k = 0; k < at.length; k += 4) box.expandByPoint(new THREE.Vector3(at[k], 0, -at[k + 1])).expandByPoint(new THREE.Vector3(at[k], form[(k / 4) * 3] + 4, -at[k + 1]));
    g.boundingSphere = box.expandByScalar(40).getBoundingSphere(new THREE.Sphere());
    trash.push(g);
    return new THREE.Mesh(g, material);
  });
  return { meshes, dispose: () => trash.forEach((t) => t.dispose()) };
}

/** What the ground needs to know of those neighbourhoods, one texel each, and of the lake's edge. */
function districtMaps() {
  const n = REACH * 2;
  const about = new Uint8Array(n * n * 4);
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const d = district(i - REACH, j - REACH);
      about.set([d.turned ? 255 : 0, d.rows, (d.kind === "works" ? 1 : d.kind === "park" ? 2 : 0) * 100, Math.round(d.trees * 255)], (j * n + i) * 4);
    }
  const districts = new THREE.DataTexture(about, n, n);
  districts.minFilter = districts.magFilter = THREE.NearestFilter;
  districts.needsUpdate = true;
  const edge = new Uint16Array(512);
  for (let i = 0; i < 512; i++) edge[i] = THREE.DataUtils.toHalfFloat(shoreAt(((i + 0.5) / 512 - 0.5) * 24000));
  const shore = new THREE.DataTexture(edge, 512, 1, THREE.RedFormat, THREE.HalfFloatType);
  shore.minFilter = shore.magFilter = THREE.LinearFilter;
  shore.needsUpdate = true;
  return { districts, shore };
}

/** Which street is nearest in each block of 20 m, one running east and one north: a phone looks it up instead of
 * going through them all for every dot. (No two streets that run the same way are close enough to share a block.) */
const BLOCK = 20;
function nearestStreets({ streets, origin, size }: CityData) {
  const w = Math.ceil(size[0] / BLOCK), h = Math.ceil(size[1] / BLOCK);
  const out = new Uint8Array(w * h * 2).fill(255);
  for (const ax of [0, 1]) {
    const best = new Float32Array(w * h).fill(Infinity);
    streets.forEach((s, n) => {
      if (s.ax !== ax) return;
      const a0 = s.a[ax], a1 = s.b[ax], c0 = s.a[1 - ax], c1 = s.b[1 - ax];
      for (let i = 0; i < (ax ? h : w); i++) {
        const along = origin[ax] + (i + 0.5) * BLOCK, k = (along - a0) / (a1 - a0);
        const middle = c0 + (c1 - c0) * k + s.bend * 4 * k * (1 - k), past = Math.max(a0 - along, along - a1);
        for (let j = 0; j < (ax ? w : h); j++) {
          const d = Math.max(Math.abs(origin[1 - ax] + (j + 0.5) * BLOCK - middle) - s.half, past);
          const o = ax ? i * w + j : j * w + i;
          if (d < best[o]) {
            best[o] = d;
            out[o * 2 + ax] = n;
          }
        }
      }
    });
  }
  const t = new THREE.DataTexture(out, w, h, THREE.RGFormat);
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

/** One big plane. Roads, crossings, pavements, parks, rails and lake are drawn by the shader. */
export function createGround(
  data: CityData,
  air: AirUniforms,
  // (`plan` is the picture `ground` was made from)
  maps: { ground: THREE.Texture; plan: HTMLImageElement; road: THREE.Texture; paving: THREE.Texture },
  small: boolean
) {
  const n = data.streets.length;
  const { districts, shore } = districtMaps();
  const nearest = small ? nearestStreets(data) : null;
  /** Leaves on the trees and green in the grass: 1 in summer, 0 in winter */
  const leaf = { value: 1 };
  const geometry = new THREE.PlaneGeometry(24000, 24000).rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...air,
      uStreet: { value: data.streets.map((s) => new THREE.Vector4(s.a[0], s.a[1], s.b[0], s.b[1])) },
      uStreetB: { value: data.streets.map((s) => new THREE.Vector4(s.half, s.ax, TRACKS.has(s.name) ? 1 : 0, s.bend)) },
      uGround: { value: maps.ground },
      uRoad: { value: maps.road },
      uPaving: { value: maps.paving },
      uDistrict: { value: districts },
      uShore: { value: shore },
      uLeaf: leaf,
      ...(nearest && { uNearest: { value: nearest } }),
    },
    vertexShader: `out vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
    fragmentShader: /* glsl */ `
      ${AIR} ${MIRROR}
      uniform vec4 uStreet[${n}]; uniform vec4 uStreetB[${n}];
      uniform sampler2D uGround, uRoad, uPaving, uDistrict, uShore${small ? ", uNearest" : ""}; uniform float uLeaf;
      in vec3 vW; out vec4 color;
      struct Way { float d; float along; float lat; float half_; float track; };
      float line(float x, float w, float aa) { float k = max(aa, w); return (1. - smoothstep(max(w - aa, 0.), w + aa, abs(x))) * min(1., w / aa); }
      /** Far out the land and the lake are lost in the air, so that nothing ends in a line: at the rim of the ground they are the sky's own colour. */
      vec3 melt(vec3 c, vec3 view, float far) { float k = smoothstep(3200., 10800., far); return k > 0. ? mix(c, sky(vec3(view.x, 0., view.z), .6), k) : c; }
      vec3 lampLight(Way w) {
        // pools of light under the street lamps, which stand on alternate sides
        float k = w.along / ${LAMP_GAP.toFixed(1)}, i = floor(k), x = (fract(k) - .5) * ${LAMP_GAP.toFixed(1)}, side = mod(i, 2.) * 2. - 1.;
        float y = w.lat - side * (w.half_ - 1.2), y2 = w.lat + side * (w.half_ - 1.2);
        float a = exp(-(x * x / 52. + y * y / 30.)); float x2 = ${LAMP_GAP.toFixed(1)} - abs(x); a += exp(-(x2 * x2 / 52. + y2 * y2 / 30.));
        return vec3(1., .79, .56) * a * 1.15;
      }
      /** How much of a width f round x lies between a and b: a stripe that never flickers, however thin. */
      float cover(float x, float a, float b, float f) { return clamp((min(x + f * .5, b) - max(x - f * .5, a)) / f, 0., 1.); }
      vec3 trees(vec2 p, float f) { return mix(mix(vec3(.060, .052, .044), vec3(.105, .092, .076), noise2(p * .06)), mix(vec3(.026, .048, .014), vec3(.060, .090, .028), noise2(p * .06)), uLeaf) * mix(1., .7 + .6 * noise2(p * .21), smoothstep(6., 2., f)); }
      vec3 lawn(vec2 p) { return mix(mix(vec3(.098, .088, .052), vec3(.170, .150, .098), fbm2(p * .045)), mix(vec3(.050, .080, .024), vec3(.112, .128, .048), fbm2(p * .045)), uLeaf); }
      /** The city past the modelled part, seen from above: streets, two rows of roofs to each, yards and trees, main
          streets every ${DISTRICT} m; works with big pale roofs, and parks. Everything fades to its own average
          before it gets too small to draw, and slow changes over hundreds of metres keep the distance from looking
          even. glow: what its lamps look like from here at night; shade: how much of the ground lies behind houses. */
      vec3 beyond(vec2 p, vec2 f, vec3 view, out float glow, out float shade) {
        vec2 cell = floor(p / ${DISTRICT}.), q = p - cell * ${DISTRICT}.; vec4 D = texelFetch(uDistrict, clamp(ivec2(cell) + ${REACH}, 0, ${REACH * 2 - 1}), 0);
        vec2 look = abs(normalize(view.xz + 1e-5)), m = min(q, ${DISTRICT}. - q);
        float big = noise2(p * .0034) * .55 + noise2(p * .00097 + 5.) * .45, foot = max(f.x, f.y);
        // looking low, houses hide a street that runs across the view
        float low = 1. - smoothstep(.07, .42, -view.y); vec2 seen = mix(vec2(1.), vec2(look.y * look.y, look.x * look.x), low);
        float main_ = max(cover(m.x, -1., 9., f.x) * seen.x, cover(m.y, -1., 9., f.y) * seen.y);
        if (D.r > .5) { q = q.yx; f = f.yx; seen = seen.yx; }
        float rows = floor(D.g * 255. + .5), kind = D.b * 255., wide = ${DISTRICT}. / rows, row = floor(q.x / wide), x = abs(q.x - (row + .5) * wide), small_ = smoothstep(.25 * wide, .8 * wide, f.x);
        float street = max(mix(cover(x, -1., 4.6, f.x), 9.2 / wide, small_), cover(abs(q.y - 240.), -1., 4.6, f.y)) * seen.x;
        float roofs = mix(cover(x, 10., 23., f.x), 26. / wide, small_) * (1. - cover(abs(q.y - 240.), -1., 8., f.y));
        // each lot its own roof, until they run together
        float lot = hash2(vec2(floor(q.y / 17.), row * 2. + step(0., q.x - (row + .5) * wide)) + cell * 13.7), tone = mix(lot, .5, smoothstep(6., 22., f.y));
        vec3 roof = mix(vec3(.075, .069, .064), vec3(.25, .235, .215), tone * tone), tree = trees(p, foot);
        float leafy = smoothstep(.62 - .34 * D.a, .80 - .24 * D.a, mix(noise2(p * .075), .5, smoothstep(5., 12., foot)) * .6 + big * .55);
        vec3 a = mix(mix(lawn(p) * .9, vec3(.135, .128, .118), .45), tree, leafy * .8);
        a = mix(a, roof, roofs * (1. - leafy * .35));
        if (kind > 50. && kind < 150.) { vec2 b = abs(fract(q / 96.) - .5); float block = mix(smoothstep(.40, .37, max(b.x, b.y)), .55, smoothstep(30., 90., foot)); a = mix(vec3(.125, .12, .115), vec3(.22, .215, .205) + .16 * (hash2(floor(q / 96.) + cell) - .3), block); street *= .3; leafy *= .2; }
        else if (kind > 150.) { a = mix(lawn(p), tree, smoothstep(.42, .62, noise2(p * .012 + 3.) * .7 + noise2(p * .05) * .3)); street = 0.; roofs = 0.; }
        a = mix(a, vec3(.105, .102, .098), max(street * .85, main_));
        // seen low it is mostly walls, gables and bare branches
        a = mix(a, mix(vec3(.17, .145, .122), tree, leafy * .7) * (.72 + .56 * mix(noise2(p * vec2(.031, .027)), .5, smoothstep(25., 70., foot))), low * .55);
        // lamps along the streets, bead by bead while they can be told apart
        float r = max(3., foot * .7), beads = smoothstep(17., 6., foot), homes = kind > 150. ? 0. : 1.;
        vec2 o = vec2(x, mod(q.y, 36.) - 18.), o2 = m.x < m.y ? vec2(m.x - 6., mod(p.y, 40.) - 20.) : vec2(m.y - 6., mod(p.x, 40.) - 20.);
        glow = homes * (.022 + mix(street * .085, .60 * exp(-dot(o, o) / (r * r)), beads)) + mix(main_ * .20, .85 * exp(-dot(o2, o2) / (r * r)), beads);
        shade = homes;
        return a * (.70 + .60 * big);
      }
      void main() {
        vec2 p = vec2(vW.x, -vW.z), foot = clamp(abs(dFdx(p)) + abs(dFdy(p)), vec2(.01), vec2(4000.)); vec3 view = normalize(vW - cameraPosition); float far = distance(vW, cameraPosition);
        float aa = clamp(fwidth(p.x) + fwidth(p.y), .01, 3.) * .6;
        vec2 g = (p - vec2(${data.origin[0]}., ${data.origin[1]}.)) / vec2(${data.size[0]}., ${data.size[1]}.);
        bool mapped = all(greaterThan(g, vec2(.002))) && all(lessThan(g, vec2(.998)));
        Way H = Way(1e3, 0., 0., 1., 0.), V = H;
        ${small ? `if (mapped) for (int j = 0; j < 2; j++) { vec2 which = texelFetch(uNearest, ivec2((p - vec2(${data.origin[0]}., ${data.origin[1]}.)) / ${BLOCK}.), 0).rg * 255. + .5; int i = int(j > 0 ? which.y : which.x); if (i > 200) continue;` : `if (mapped) for (int i = 0; i < ${n}; i++) {`}
          vec4 s = uStreet[i], b = uStreetB[i]; bool ew = b.y < .5;
          float al = ew ? p.x : p.y, a0 = ew ? s.x : s.y, a1 = ew ? s.z : s.w, c0 = ew ? s.y : s.x, c1 = ew ? s.w : s.z;
          float k = (al - a0) / (a1 - a0), lat = (ew ? p.y : p.x) - mix(c0, c1, k) - b.w * 4. * k * (1. - k);
          float d = max(abs(lat) - b.x, max(a0 - al, al - a1));
          if (ew) { if (d < H.d) H = Way(d, al, lat, b.x, b.z); } else if (d < V.d) V = Way(d, al, lat, b.x, b.z);
        }
        // land and water: from the map of the modelled part (its edge roughened), and past it along the real shore
        vec3 zone = vec3(0., .55, 0.); float stone, quay = 0.; vec2 rough = vec2(noise2(p * .030), noise2(p * .030 + 9.)) + .4 * vec2(noise2(p * .11 + 3.), noise2(p * .11 + 17.)) - .7;
        vec2 gx = dFdx(g), gy = dFdy(g); // (asked for here: at the rim of the map neighbouring points part ways)
        // (the picture's compression leaves a trace of water along other edges: banks only where there is a lake near)
        if (mapped) { zone = textureGrad(uGround, g, gx, gy).rgb; zone.r = textureGrad(uGround, g + rough * 11. / vec2(${data.size[0]}., ${data.size[1]}.), gx, gy).r; stone = smoothstep(.04, .3, zone.r) * smoothstep(.06, .2, textureLod(uGround, g, 3.).r); quay = exp(-abs(p.y + 460.) / 90.); }
        else {
          float out_ = smoothstep(0., 500., max(max(${data.origin[0]}. - p.x, p.x - ${data.origin[0] + data.size[0]}.), 0.)), edge = p.y - texture(uShore, vec2(p.x / 24000. + .5, .5)).r - (rough.x * 34. + (noise2(p * .0052) - .5) * 190.) * out_;
          zone.r = edge < 0. ? 1. : 0.; stone = smoothstep(12., 5., edge); quay = .5 * exp(min(edge, 0.) / 90.);
        }
        // the islands across the harbour: low, wooded, cut by lagoons, sand on the lake side
        float isle = 0.;
        if (p.y < -1100. && abs(p.x + 150.) < 2700.) {
          float along = (p.x + 150.) / 2600., wide = 2600. * (.16 + .07 * fbm2(p * .0016)) * sqrt(max(1. - along * along, 0.)), in_ = wide - abs(p.y + 2150. + 260. * sin(p.x * .0011)) + rough.y * 26.;
          in_ = min(in_, (abs(noise2(p * .0027 + 3.) - .47) - .035) * 420.);
          isle = step(0., in_); if (isle > .5) { zone.r = 0.; stone = smoothstep(22., 8., in_); }
        }

        float d = min(H.d, V.d); bool ew = H.d < V.d; Way w = V, o = H; if (ew) { w = H; o = V; }
        float grain = fbm2(p * .21), fine = smoothstep(260., 30., far);
        float wild = 0., glow = 0., shade = 0.;
        vec3 a; float seen = skySeen(vW + vec3(0., 1.5, 0.)); float gloss = 0.;

        if (zone.r > .5) {
          // waves only as long as they can be told apart; further out, what they do to the light all together
          float t = uTime * .6, size = max(foot.x, foot.y), near_ = smoothstep(7., 2., size), fine_ = smoothstep(2.6, .7, size); vec2 q = p * .13;
          float breeze = .7 + .6 * noise2(vec2(p.x * .0021 + p.y * .0007, p.y * .0062 - t * .004));
          vec2 wave = ((vec2(noise2(q + t * .5), noise2(q.yx * 1.1 - t * .4)) - .5) * near_ + .5 * (vec2(noise2(q * 2.7 - t), noise2(q.yx * 2.9 + t)) - .5) * fine_) * .10 * breeze;
          vec3 nn = normalize(vec3(wave.x, 1., wave.y)), r = reflect(view, nn); r.y = abs(r.y) + .11 * breeze * (1. - .6 * near_); r = normalize(r);
          float f = (.02 + .98 * pow(1. - max(dot(-view, nn), 0.), 5.)) * mix(.66, 1., smoothstep(0., .35, -view.y));
          vec3 c = mix(vec3(.020, .040, .046) * (uAround[0] + uAround[2] + uSunLight * .35), sky(r, 2.5), f);
          // the sun on a thousand small slopes: a broad soft path, sparkling where the waves can be seen
          vec3 h = normalize(uSun - view); float slope = dot(h.xz, h.xz) / max(h.y * h.y, 1e-4), sparkle = mix(1., 2.4 * smoothstep(.52, .80, noise2(q * 5.3 + t * 1.3)) * noise2(q * 3.1 - t), fine_);
          if (uSunLight.r > .004) c += uSunLight * exp(-slope / (.026 * breeze)) * (.08 + f) * 1.5 * sparkle * sunlight(vW, vec3(0., 1., 0.));
          c += vec3(1., .6, .3) * uLamps * .05 * quay * (.5 + noise2(vec2(p.x * .08, p.y * .02 + t * .2)));
          color = vec4(melt(haze(c, vW), view, far), 1.); return;
        }

        vec3 paving = pow(texture(uPaving, p * .22).rgb, vec3(2.2));
        if (d < 0.) {
          vec3 tar = pow(texture(uRoad, p * .16).rgb, vec3(2.2));
          a = mix(vec3(.060), tar * .62, .75 * fine + .1) * (.78 + .42 * grain);
          // tyres polish two strips in every lane
          float lane = abs(abs(mod(abs(w.lat), 3.2) - 1.6) - .8); a *= 1. - .16 * smoothstep(.55, .1, lane);
          // repairs, cracks filled with tar, and iron covers
          if (fine > .01) {
            vec2 q = vec2(w.along, w.lat), g1 = floor(q / vec2(7.3, 2.9)); float h1_ = hash2(g1 + 3.), patch_ = step(.80, h1_) * step(abs(fract(q.x / 7.3) - .5), .18 + .25 * hash1(h1_ * 9.)) * step(abs(fract(q.y / 2.9) - .5), .38);
            a *= 1. - .26 * patch_ * fine; float vein = abs(noise2(p * .55) - .5) + abs(noise2(p * 2.2 + 9.) - .5) * .18; a *= 1. - .48 * smoothstep(.016, .006, vein) * fine * step(.45, noise2(p * .09));
            vec2 g2 = floor(q / vec2(23., 3.4)), c = (g2 + .5 + (vec2(hash2(g2), hash2(g2 + 7.)) - .5) * vec2(.7, .2)) * vec2(23., 3.4); float r = length(q - c); float iron = step(.42, hash2(g2 + 1.)) * smoothstep(.37, .35, r); a = mix(a, vec3(.075, .07, .065) * (.7 + .6 * step(.5, fract(r * 9.))), iron * fine);
          }
          bool cross_ = o.d < 0.;
          if (!cross_) {
            if (w.track > .5) {
              float bed = step(abs(abs(w.lat) - 1.75), 1.35); a = mix(a, vec3(.155, .150, .142) * (.8 + .4 * grain), bed * .8);
              float rail = line(abs(abs(w.lat) - 1.75) - .75, .05, aa); a = mix(a, vec3(.30, .29, .28), rail * .85); gloss = rail;
            } else a = mix(a, vec3(.62, .46, .10), (line(w.lat - .13, .05, aa) + line(w.lat + .13, .05, aa)) * step(5., o.d) * step(4.6, w.half_));
            if (w.half_ > 6.2) { float dash = step(fract(w.along / 9.), .36) * step(9., o.d); a = mix(a, vec3(.60), line(abs(w.lat) - (w.track > .5 ? 3.35 : 3.2), .06, aa) * dash * .9); }
            // ladder crossing and stop line
            float bars = step(1.1, o.d) * step(o.d, 4.1) * step(.5, fract(w.lat / 1.2)); float stop = step(4.9, o.d) * step(o.d, 5.4);
            a = mix(a, vec3(.58) * (.75 + .4 * grain), (bars + stop) * smoothstep(1500., 300., far) * step(1.5, -w.d + 1.5) * .85);
          } else if (w.track > .5 || o.track > .5) {
            float r1 = w.track > .5 ? line(abs(abs(w.lat) - 1.75) - .75, .05, aa) : 0., r2 = o.track > .5 ? line(abs(abs(o.lat) - 1.75) - .75, .05, aa) : 0.;
            a = mix(a, vec3(.30, .29, .28), max(r1, r2) * .85);
          }
        } else {
          float curb = step(d, .22);
          vec2 slab = abs(fract(p / 1.55) - .5); float joint = smoothstep(.485, .5, max(slab.x, slab.y)) * fine;
          vec3 walk = vec3(.30, .295, .28) * (.80 + .36 * grain) * (1. - .35 * joint) * (.94 + .12 * hash2(floor(p / 1.55)));
          vec3 yard = mix(paving * .85, vec3(.20, .195, .185), .45) * (.75 + .5 * fbm2(p * .05));
          a = mix(walk, yard, smoothstep(4.4, 5.2, d));
          a = mix(a, vec3(.44, .435, .42), curb);
          float grass = smoothstep(.42, .6, zone.g + (fbm2(p * .3) - .5) * .25) * step(4.5, d);
          a = mix(a, lawn(p) * (.75 + .5 * noise2(p * 3.)), grass);
          float rail = zone.b * step(.4, zone.b);
          if (rail > 0.) {
            float y = mod(p.y, 4.6) - 2.3; vec3 bed = vec3(.16, .135, .115) * (.7 + .6 * noise2(p * 1.6));
            bed = mix(bed, vec3(.10, .08, .065), step(fract(p.x / .65), .38) * step(abs(y), 1.3) * fine); bed = mix(bed, vec3(.34, .33, .33), line(abs(y) - .75, .05, aa)); a = mix(a, bed, rail);
          }
          // where the model stops, the city goes on
          wild = mapped ? smoothstep(.55, .75, textureLod(uGround, g, 4.5).g) * smoothstep(0., 80., max(max(abs(p.x) - 1250., p.y - 1950.), 0.)) * step(zone.b, .4) : 1.;
          if (isle > .5) { a = mix(lawn(p), trees(p, foot.x), smoothstep(.30, .52, noise2(p * .011) * .7 + noise2(p * .05) * .3)); wild = 0.; }
          // (south of the railway it is parks, down to the lake)
          else if (wild > 0. && p.x > -2400. && p.x < 2400. && p.y < 130.) { a = mix(a, trees(p, foot.x), smoothstep(.50, .62, noise2(p * .017 + 8.) * .65 + noise2(p * .06) * .35) * wild); wild = 0.; }
          else if (wild > 0.) a = mix(a, beyond(p, foot, view, glow, shade), wild);
          a = mix(a, mix(vec3(.21, .20, .185), vec3(.36, .34, .30), noise2(p * .4)), stone);
        }
        /* weather underfoot */
        float low = fbm2(p * .13), puddle = smoothstep(.50, .62, low + (d < 0. ? .10 * smoothstep(1.6, .3, -d) : -.03)) * smoothstep(.35, .8, uWet), wet = uWet * (d < 0. ? 1. : .8);
        a *= 1. - .50 * wet * (1. - .4 * uLying);
        if (uLying > .01) {
          // ploughed roads, trodden pavements, clean gardens
          float tyre = d < 0. ? smoothstep(.75, .2, abs(abs(mod(abs(w.lat), 3.2) - 1.6) - .8)) : 0.; float trod = d < 0. ? .75 - .62 * tyre - .45 * step(-d, 99.) * smoothstep(.8, 2.2, -d) : d < 4.2 ? .34 : 1.; float k = uLying * smoothstep(1. - trod * uLying * 1.15, 1.35 - trod * uLying * 1.15, .30 + .75 * fbm2(p * .55)); float bank = d < 0. ? smoothstep(.9, .1, -d) : smoothstep(1.3, .3, d) * .8; k = max(k, bank * uLying * smoothstep(.3, .5, noise2(p * .7)));
          vec3 snow = mix(vec3(.50, .48, .46), vec3(.80, .82, .86), d < 0. ? .35 + .45 * noise2(p * .9) : d < 4.2 ? .72 : 1.) * (.88 + .16 * grain); a = mix(a, snow, clamp(k, 0., 1.)); puddle *= 1. - k; wet *= 1. - .8 * k;
        }
        // drops make rings on the water
        vec2 rip = vec2(0.); if (uRain > .02 && far < 90.) { for (int i = 0; i < 2; i++) { vec2 q = p * (2.6 + float(i)) + float(i) * 11., c = floor(q), f = fract(q) - .5; float h = hash2(c + float(i)), t = fract(uTime * (1.1 + .5 * h) + h * 7.); vec2 o = f - (vec2(hash1(h * 17.), hash1(h * 29.)) - .5) * .6; float r = length(o); rip += normalize(o + 1e-4) * sin((r - t * .42) * 60.) * smoothstep(.08, .0, abs(r - t * .42)) * (1. - t) * step(h, .25 + .75 * uRain); } rip *= smoothstep(90., 25., far); }
        // past the model nothing throws a shadow: there the ground lies in the shade of its houses while the sun is
        // low, and what shows from afar is their walls and roofs, turned towards you
        float lit, low_ = wild * (1. - smoothstep(.07, .42, -view.y)); vec3 up = normalize(vec3(-view.x * low_ * .9, 1., -view.z * low_ * .9)), light = daylight(vW, up, seen, lit);
        if (wild > 0.) { light -= uSunLight * max(dot(up, uSun), 0.) * lit * wild * shade * (1. - low_) * .75 * (1. - smoothstep(.1, .7, uSun.y)); light += vec3(1., .70, .40) * glow * uLamps * wild * mix(5.5, 3.6, uLate); }
        if (uLamps > .01) light += (H.d < 9. ? lampLight(H) : vec3(0.)) * uLamps * .95 * step(-.01, 9. - H.d) + (V.d < 9. ? lampLight(V) : vec3(0.)) * uLamps * .95;
        // shop windows spill onto the pavement
        if (uLamps > .01 && d > 0. && d < 7.) light += vec3(1., .84, .62) * uLamps * mix(.42, .10, uLate) * smoothstep(0., 4.5, d) * smoothstep(7., 5., d) * smoothstep(.25, .75, noise2(vec2(w.along * .13, w.lat > 0. ? 3. : 9.)));
        vec3 c = a * light;
        // asphalt shines at a low angle, and wet asphalt shines back the street
        vec3 m0 = normalize(vec3((noise2(p * 1.9) - .5) * .05 * (1. - puddle) + rip.x * .10, 1., (noise2(p * 1.9 + 31.) - .5) * .05 * (1. - puddle) + rip.y * .10)); vec3 r = reflect(view, m0); r.y = abs(r.y);
        float f = pow(1. - max(dot(-view, m0), 0.), 5.); float shine = f * (d < 0. ? .32 : .12) * (1. - uLying * .7) + gloss * .12; shine = mix(shine, .03 + .97 * f, max(puddle * .96, wet * .42));
        c = mix(c, mirrored(vW, r, seen, 0.), clamp(shine, 0., 1.) * smoothstep(900., 100., far));
        if (uLamps > .3 && far < 420.) {
          // signs and lamps smear down the damp road
          float damp = mix(.30, 1., max(wet, puddle)) * (d < 0. ? .55 + .45 * smoothstep(.35, .7, grain) : .22) * uLamps; vec2 jig = (vec2(noise2(p * 2.1), noise2(p * 2.1 + 40.)) - .5) * .10 * fine * (1. - .7 * puddle);
          vec3 m = normalize(vec3(jig.x + rip.x * .08, 1., jig.y + rip.y * .08)); float tight = mix(420., 900., puddle);
          for (int i = 0; i < 4; i++) { vec3 l = uNeonAt[i] - vW; float q = length(l); vec3 half_ = normalize(l / q - view); c += uNeon[i] * pow(max(dot(half_, m), 0.), tight) * damp * 1.5 * smoothstep(90., 20., q); }
          // the street lamps, too
          Way near_ = V; if (H.d < V.d) near_ = H; if (near_.d < 0. && wet > .05) { float k = near_.along / ${LAMP_GAP.toFixed(1)}; for (int i = -1; i < 3; i++) { float n = floor(k) + float(i), sd = mod(n, 2.) * 2. - 1.; float at = (n + .5) * ${LAMP_GAP.toFixed(1)} - near_.along, ac = sd * (near_.half_ - 1.2) - near_.lat; vec3 l = H.d < V.d ? vec3(at, 7.9, -ac) : vec3(ac, 7.9, -at); vec3 half_ = normalize(normalize(l) - view); c += vec3(1., .74, .46) * pow(max(dot(half_, m), 0.), tight) * damp * wet * 2.2; } }
        }
        color = vec4(melt(haze(c, vW), view, far), 1.);
      }`,
  });
  const plane = new THREE.Mesh(geometry, material);
  plane.frustumCulled = false;
  plane.renderOrder = 5; // after the buildings that hide most of it
  const houses = outskirts(data, air, maps.plan, small);
  const mesh = new THREE.Group().add(plane, ...houses.meshes);
  return {
    mesh,
    set(l: Light) {
      leaf.value = l.now.leaf;
    },
    /** A surface that came after the rest */
    lay(what: "road" | "paving", t: THREE.Texture) {
      material.uniforms[what === "road" ? "uRoad" : "uPaving"].value = t;
    },
    dispose() {
      for (const t of [geometry, material, districts, shore, houses]) t.dispose();
      nearest?.dispose();
    },
  };
}

/** The sky behind everything, with the sun, the moon and the stars in front of the painted dome. */
export function createSky(air: AirUniforms) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const own = { uMoon: { value: new THREE.Vector3(0, -1, 0) }, uMoonLit: { value: 0 }, uDisc: { value: new THREE.Vector3() } };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air, ...own },
    depthWrite: false,
    vertexShader: `out vec3 vD; void main() { vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1., 1.); vD = (inverse(viewMatrix) * vec4(v.xyz / v.w, 0.)).xyz; gl_Position = vec4(position.xy, 1., 1.); }`,
    fragmentShader: /* glsl */ `
      ${AIR} ${MIRROR}
      uniform vec3 uMoon, uDisc; uniform float uMoonLit;
      in vec3 vD; out vec4 color;
      void main() {
        vec3 d = normalize(vD); vec4 q = dome(vec3(d.x, max(d.y, 0.), d.z), .6); vec3 c = q.rgb * (1. + uFlash * 5.) + vec3(.32, .36, .46) * uFlash * uNight;
        float clear = q.a;
        // stars: few, because this is a city
        if (uNight > .02 && d.y > 0.) {
          vec2 s = d.xz / (d.y + .35) * 150.; vec2 i = floor(s); float h = hash2(i); vec2 o = vec2(hash1(h * 91.), hash1(h * 37.)) * .6 + .2;
          float big = hash1(h * 13.); c += mix(vec3(1., .82, .62), vec3(.72, .84, 1.), hash1(h * 57.)) * step(.986, h) * smoothstep(.22, .0, length(fract(s) - o)) * (.10 + .9 * big * big * big * big) * (.75 + .25 * sin(uTime * 3. + h * 900.)) * uNight * clear * clear * smoothstep(.06, .5, d.y) * .5;
        }
        // the moon, lit from where the sun really is
        float m = dot(d, uMoon);
        if (m > .9999 && uMoon.y > -.02) {
          vec3 x = normalize(cross(uMoon, vec3(0., 1., 0.))), y = cross(x, uMoon); vec2 p = vec2(dot(d, x), dot(d, y)) / .0062; float r = length(p);
          if (r < 1.) { vec3 n = normalize(x * p.x + y * p.y - uMoon * sqrt(1. - r * r)); float sun = smoothstep(-.04, .12, dot(n, uTrueSun)); float seas = .72 + .35 * noise2(p * 2.3 + 4.) * noise2(p * 5. + 9.) * 2.; c += vec3(1., .96, .88) * (sun * seas * .9 + .004) * smoothstep(1., .93, r) * clear * mix(.16, 1.15, uNight); }
        }
        c += vec3(.8, .85, 1.) * pow(max(m, 0.), 900.) * .05 * uMoonLit * uNight * (.3 + .7 * clear);
        // the sun, and the glare round it
        float a = acos(min(dot(d, uTrueSun), 1.)) * 57.2958;
        c += uDisc * (smoothstep(.30, .26, a) * 60. * clear * clear + exp(-a * .9) * .55 * (.15 + .85 * clear));
        color = vec4(haze(c, cameraPosition + d * mix(60., 2600., uFog)), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10; // last, so it is only worked out where nothing stands before it
  return {
    mesh,
    set(l: Light) {
      own.uMoon.value.copy(l.moon);
      own.uMoonLit.value = l.moonLit;
      own.uDisc.value.set(l.keyColor.r, l.keyColor.g, l.keyColor.b).multiplyScalar(l.key === l.sun || l.night < 0.5 ? 1 : 0);
    },
    dispose: () => (geometry.dispose(), material.dispose()),
  };
}
