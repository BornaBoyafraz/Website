import * as THREE from "three";
import { AIR, SHEEN, type AirUniforms } from "./air";
import { CONDO, FACADE, GLASS, HOLE, lookOf, MASONRY, packLook, ROW, shopSigns, type Look } from "./facade";
import { Beam, Chosen, Sight, Standing } from "./cull";
import { createLedges, type Wall } from "./ledges";
import { createSurfaces, GRAVEL, PANEL, PAVERS, SURFACE, TAR } from "./surfaces";

export type CityData = {
  spans: Record<"walls" | "caps" | "pieces" | "tower" | "towerIndex" | "trees", [offset: number, count: number]>;
  streets: Street[];
  origin: [number, number];
  size: [number, number];
  seen: { step: number; z: number[]; w: number; h: number };
  window: [number, number];
};
/** ax 0 runs east, 1 runs north. Plan coordinates: x east, y north. */
export type Street = { name: string; ax: 0 | 1; a: [number, number]; b: [number, number]; half: number; gap: number; bend: number };

export type Buildings = {
  meshes: THREE.Object3D[];
  /** The same shapes for the shadow map, and the small parts for the one near the viewer */
  casters: THREE.Object3D[];
  nearCasters: THREE.Object3D[];
  /** Pick out what this camera sees, and what throws a shadow into the near map; call before drawing with them */
  see(camera: THREE.PerspectiveCamera): void;
  shade(sun: THREE.OrthographicCamera): void;
  /** The tallest roof near a plan point, metres; coarse, for planning flights */
  heightAt(x: number, y: number): number;
  dispose(): void;
};

const steady = (n: number) => {
  const x = Math.sin(n * 127.1) * 43758.5453;
  return x - Math.floor(x);
};

export function createBuildings(
  renderer: THREE.WebGLRenderer,
  data: CityData,
  bin: ArrayBuffer,
  air: AirUniforms,
  small: boolean,
  fonts: string[]
): Buildings {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (trash.push(x), x);
  const surface = keep(createSurfaces(renderer, small));
  const shops = keep(shopSigns(fonts));

  /* ---- what each piece looks like */
  const raw = new Uint16Array(bin, ...data.spans.pieces);
  const count = raw.length / 8;
  const width = ROW * 146;
  const table = new Float32Array(width * Math.ceil((count * ROW) / width) * 4);
  const looks: Look[] = [];
  for (let i = 0; i < count; i++) {
    const o = i * 8;
    const top = raw[o + 3] / 50;
    const look = lookOf(raw[o], [raw[o + 4] / 100, raw[o + 5] / 100, raw[o + 6] / 100], top, (k) => steady(i * 3.17 + k * 11.3 + 0.7));
    looks.push(look);
    table.set(packLook(look, raw[o + 1] / 255, raw[o + 2] / 255, top), i * ROW * 4);
  }
  // Every dot of a wall reads seven of these: half the size is as good, and on a phone much quicker to fetch. But not for
  // the number that says who is at home: it is kept whole, as it came, or other windows would be lit than in the still picture
  if (small) for (let i = 0; i < count; i++) table[i * ROW * 4 + 2] = raw[i * 8 + 2];
  const pieces = keep(new THREE.DataTexture(small ? Uint16Array.from(table, THREE.DataUtils.toHalfFloat) : table, width, table.length / width / 4, THREE.RGBAFormat, small ? THREE.HalfFloatType : THREE.FloatType));
  pieces.needsUpdate = true;

  /* ---- walls: one quad each */
  const wallRaw = new Int16Array(bin, ...data.spans.walls);
  const square = new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]), 3);
  const quads = (from: THREE.InstancedInterleavedBuffer, count: number) => {
    const g = keep(new THREE.InstancedBufferGeometry());
    g.setAttribute("position", square);
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute("aSpan", new THREE.InterleavedBufferAttribute(from, 4, 0));
    g.setAttribute("aRise", new THREE.InterleavedBufferAttribute(from, 4, 4));
    g.instanceCount = count;
    return g;
  };
  const wallCount = wallRaw.length / 8;
  const standing = new Standing(wallRaw, 8, (i, at) => {
    const o = i * 8;
    at(wallRaw[o] / 10, wallRaw[o + 4] / 10, -wallRaw[o + 1] / 10);
    at(wallRaw[o + 2] / 10, wallRaw[o + 5] / 10 + 1, -wallRaw[o + 3] / 10);
  });
  // all of them for the big shadow map; those in view for the picture; those in its box for the near shadow map
  const seenWalls = new Chosen(standing);
  const nearWalls = new Chosen(standing);
  const allQuads = quads(new THREE.InstancedInterleavedBuffer(wallRaw, 8), wallCount);
  const quad = quads(seenWalls.buffer, 0);
  const nearQuads = quads(nearWalls.buffer, 0);

  const place = /* glsl */ `
    attribute vec4 aSpan, aRise;
    vec3 wallPoint(out vec2 q, out float len, out vec2 along) {
      vec2 a = aSpan.xy * .1, b = aSpan.zw * .1; len = distance(a, b); along = (b - a) / max(len, .01);
      // walls stand a little above the roof behind them
      float top = aRise.y * .1 + (aRise.z >= 0. && aRise.y > 60. && aRise.w < 9000. ? .9 : 0.);
      q = vec2(position.x * len, mix(aRise.x * .1, top, position.y));
      vec2 p = mix(a, b, position.x); return vec3(p.x, q.y, -p.y);
    }`;
  const wallVertex = /* glsl */ `
    ${place}
    uniform sampler2D uPieces;
    invariant gl_Position;
    out vec3 vW; out vec2 vQ; flat out vec3 vN; flat out vec4 vWall; flat out float vId; flat out float vBays;
    void main() {
      float len; vec2 along; vW = wallPoint(vQ, len, along); vId = aRise.z; vBays = 0.;
      if (vId >= 0.) { int row = int(vId) * ${ROW}; vec4 p = texelFetch(uPieces, ivec2(row % ${width} + 2, row / ${width}), 0); vBays = floor(len / p.x + .5); }
      vN = vec3(along.y, 0., along.x);
      // a wall that carries on above has no rim
      vWall = vec4(len, aRise.x * .1, aRise.y * .1 + (aRise.w < 9000. ? 0. : .2), fract(aSpan.x * .0173 + aSpan.w * .0291));
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
    }`;
  const rooftop = /* glsl */ `
    if (vId < 0.) {
      // plant on the roof: louvred boxes
      vec3 view = normalize(vW - cameraPosition), n = dot(vN, view) > 0. ? -vN : vN; float far = distance(vW, cameraPosition), y = vQ.y - vWall.y, tall_ = vWall.z - vWall.y; float kind = hash1(vWall.w * 57.);
      vec3 a = mix(vec3(.40, .41, .41), vec3(.56, .55, .52), kind) * (.85 + .2 * noise2(vQ * vec2(2., .4))); float near_ = smoothstep(70., 25., far);
      float inset = step(.16, vQ.x) * step(vQ.x, vWall.x - .16) * step(.22, y) * step(y, tall_ - .18) * step(kind, .7); float slat = fract(y * 9.);
      n = normalize(n + vec3(0., (slat < .5 ? .9 : -.5) * inset * near_, 0.)); a *= 1. - inset * (.30 + .30 * smoothstep(.45, .6, slat) * near_); a = mix(a, vec3(.20, .10, .05), .5 * smoothstep(.62, .9, fbm2(vQ * vec2(1.2, .5) + kind * 9.)) * step(.5, kind));
      // falls through to the light below
      unit = a; unitN = n;
    }`;
  // Who is at home is drawn by lot from a 255th part, and the last bit of it decides. A graphics chip divides a little
  // carelessly, each in its own way; whole numbers it divides as everyone does.
  const WHOLE = /* glsl */ `precision highp int;
    float part(float n) { uint u = uint(n + .5); float k = 1.; if (u < 16u) { u <<= 4; k *= .0625; } if (u < 64u) { u <<= 2; k *= .25; } if (u < 128u) { u <<= 1; k *= .5; } return float(((u << 24) + 127u) / 255u) * 5.9604644775390625e-8 * k; }
  `;
  const facade = FACADE.replace("    /*ROOFTOP*/", rooftop);
  const wallMaterial = keep(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      uniforms: { ...air, uPieces: { value: pieces }, uSurface: { value: surface.texture }, uShops: { value: shops } },
      vertexShader: wallVertex,
      fragmentShader: small ? `${WHOLE}${facade.replace("seed = P0.z", "seed = part(P0.z)")}` : facade,
    })
  );
  const walls = new THREE.Mesh(quad, wallMaterial);

  /* ---- roofs: one triangle each */
  const capRaw = new Int16Array(bin, ...data.spans.caps);
  const capCount = capRaw.length / 8;
  const three_ = new THREE.BufferAttribute(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), 3);
  const tris = (from: THREE.InstancedInterleavedBuffer, count: number) => {
    const g = keep(new THREE.InstancedBufferGeometry());
    g.setAttribute("position", three_);
    g.setAttribute("aAb", new THREE.InterleavedBufferAttribute(from, 4, 0));
    g.setAttribute("aCz", new THREE.InterleavedBufferAttribute(from, 4, 4));
    g.instanceCount = count;
    return g;
  };
  let firstUnit = 0;
  while (firstUnit < capCount && capRaw[firstUnit * 8 + 7] >= 0) firstUnit++;
  const lying = new Standing(
    capRaw,
    8,
    (i, at) => {
      const o = i * 8;
      for (const k of [0, 2, 4]) at(capRaw[o + k] / 10, capRaw[o + 6] / 10, -capRaw[o + k + 1] / 10);
    },
    firstUnit
  );
  const seenCaps = new Chosen(lying);
  const nearCaps = new Chosen(lying);
  const allTris = tris(new THREE.InstancedInterleavedBuffer(capRaw, 8), capCount);
  const tri = tris(seenCaps.buffer, 0);
  const nearTris = tris(nearCaps.buffer, 0);
  /** Where the rooftop units begin among the roofs in view */
  const uFirst = { value: 0 };
  const capPoint = /* glsl */ `attribute vec4 aAb, aCz; vec3 capPoint() { vec2 p = (aAb.xy * position.x + aAb.zw * position.y + aCz.xy * position.z) * .1; return vec3(p.x, aCz.z * .1, -p.y); }`;
  const roofMaterial = keep(
    new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      side: THREE.DoubleSide,
      uniforms: { ...air, uSurface: { value: surface.texture }, uFirst },
      vertexShader: /* glsl */ `uniform int uFirst; ${capPoint} invariant gl_Position; out vec3 vW; out vec2 vTop; flat out float vId; flat out vec2 vSize;
        void main() { vW = capPoint(); vId = aCz.w; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
          // the lid of a rooftop unit is two triangles in a row
          bool second = (gl_InstanceID - uFirst) % 2 != 0; vTop = second ? vec2(position.y, position.y + position.z) : vec2(position.y + position.z, position.z);
          vSize = second ? vec2(distance(aAb.zw, aCz.xy), distance(aAb.xy, aCz.xy)) * .1 : vec2(distance(aAb.xy, aAb.zw), distance(aAb.zw, aCz.xy)) * .1; }`,
      fragmentShader: /* glsl */ `
        ${AIR}
        precision highp sampler2DArray;
        uniform sampler2DArray uSurface;
        in vec3 vW; in vec2 vTop; flat in float vId; flat in vec2 vSize; out vec4 color;
        void main() {
          float k = hash1(vId * .37 + 2.), k2 = hash1(vId * .73 + 5.), far = distance(vW, cameraPosition); vec2 p = vW.xz; vec3 n = vec3(0., 1., 0.), a; float wet = uWet;
          if (vId < 0.) {
            vec2 q = vTop * vSize; float across = min(vSize.x, vSize.y); bool longX = vSize.x > vSize.y; float l = longX ? q.x : q.y, w = longX ? q.y : q.x, n_ = max(1., floor(max(vSize.x, vSize.y) / across + .2)), step_ = max(vSize.x, vSize.y) / n_;
            vec2 f = vec2(mod(l, step_) - step_ * .5, w - across * .5); float r = length(f) / (across * .5); a = vec3(.50, .50, .485) * (.8 + .3 * noise2(p * 1.3));
            if (across > 1.1) { float ring = smoothstep(.80, .78, r); float blade = smoothstep(.2, .5, abs(sin(atan(f.y, f.x) * 2.5 + uTime * 9.))); a = mix(a, vec3(.05) + .10 * blade * smoothstep(60., 20., far), ring); a = mix(a, vec3(.32), smoothstep(.05, .0, abs(r - .80)) + step(r, .14) * ring); }
          } else {
            float layer = k < .40 ? ${GRAVEL}. : k < .68 ? ${TAR}. : k < .86 ? ${PANEL}. : ${PAVERS}.; float turn = floor(k2 * 4.) * 1.5708; vec2 uv = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p / (${SURFACE.toFixed(1)} * (layer == ${GRAVEL}. ? .7 : 1.)); vec4 t = texture(uSurface, vec3(uv, layer));
            vec3 base = k < .40 ? mix(vec3(.42, .39, .34), vec3(.33, .325, .32), k2) : k < .68 ? mix(vec3(.15, .145, .145), vec3(.24, .235, .23), k2) : k < .86 ? mix(vec3(.60, .60, .585), vec3(.44, .445, .44), k2) : vec3(.40, .395, .385);
            // membranes are welded together from strips, and patched
            if (layer == ${PANEL}.) { vec2 s = uv * ${SURFACE.toFixed(1)}; float seam = smoothstep(.05, .0, abs(fract(s.x / 2.1) - .5) * 2.1 - .95 + .9) * 0. + smoothstep(.04, .0, abs(fract(s.x / 2.1) * 2.1 - 1.05)); base *= 1. - .16 * seam * smoothstep(160., 40., far); }
            a = base * (t.b * 2.); n = normalize(vec3((t.r * 2. - 1.) * .7, 1., (t.g * 2. - 1.) * .7) * vec3(smoothstep(60., 10., far), 1., smoothstep(60., 10., far)));
            // stains where water stands and drains away
            float low = fbm2(p * .09 + k * 40.), blot = fbm2(p * .45 + k2 * 70.); a *= .72 + .44 * low; a *= 1. - .28 * smoothstep(.52, .70, blot); a *= 1. - .30 * smoothstep(.66, .74, noise2(p * .13 + k * 9.)) * step(.5, k2);
            if (k2 > .955) { float s = fbm2(p * .5); a = mix(vec3(.085, .10, .035), vec3(.20, .13, .06), s) * (.6 + t.b); }
            wet *= .5 + .5 * smoothstep(.45, .62, low);
          }
          a = snowed(a, vW, n, 1.); a *= 1. - .42 * wet * (1. - uLying);
          float lit, seen = skySeen(vW + vec3(0., 3., 0.)); vec3 c = a * daylight(vW, n, seen, lit);
          if (wet > .05) { vec3 v = normalize(vW - cameraPosition); float pool = wet * smoothstep(.50, .64, fbm2(p * .22 + k * 17.)) * step(0., vId); vec3 m = normalize(vec3((noise2(p * 3. + uTime * 2.) - .5) * .05 * uRain, 1., (noise2(p * 3. - uTime * 2.) - .5) * .05 * uRain)); float f = .03 + .97 * pow(1. - max(dot(-v, m), 0.), 5.); c = mix(c, softSky(reflect(v, m)), f * (pool * .9 + .12 * wet)); }
          color = vec4(haze(c, vW), 1.);
        }`,
    })
  );
  const roofs = new THREE.Mesh(tri, roofMaterial);

  /* ---- balconies, cornices and awnings */
  const list: Wall[] = [];
  for (let i = 0; i < wallCount; i++) {
    const o = i * 8;
    const id = wallRaw[o + 6];
    if (id < 0) continue;
    const look = looks[id];
    const masonry = look.kind === MASONRY;
    if (look.kind !== CONDO && !masonry && !(look.kind === GLASS && wallRaw[o + 4] === 0)) continue;
    list.push({
      a: [wallRaw[o] / 10, wallRaw[o + 1] / 10], b: [wallRaw[o + 2] / 10, wallRaw[o + 3] / 10],
      low: wallRaw[o + 4] / 10, high: wallRaw[o + 5] / 10, outside: (wallRaw[o + 7] % 10000) / 10, goesOn: wallRaw[o + 7] >= 10000, look, seed: raw[id * 8 + 2] / 255, top: raw[id * 8 + 3] / 50,
    });
  }
  const ledges = keep(createLedges(list, air, small));

  /* ---- the CN Tower keeps its own mesh */
  const towerGeometry = keep(new THREE.BufferGeometry());
  const t = new Int16Array(bin, ...data.spans.tower);
  const tp = new Float32Array(t.length);
  for (let i = 0; i < t.length; i += 3) {
    tp[i] = t[i] / 50;
    tp[i + 1] = t[i + 2] / 50;
    tp[i + 2] = -t[i + 1] / 50;
  }
  towerGeometry.setAttribute("position", new THREE.BufferAttribute(tp, 3));
  towerGeometry.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, ...data.spans.towerIndex), 1));
  const tower = new THREE.Mesh(
    towerGeometry,
    keep(
      new THREE.ShaderMaterial({
        glslVersion: THREE.GLSL3,
        side: THREE.DoubleSide,
        uniforms: { ...air },
        vertexShader: `out vec3 vW; void main() { vW = position; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
        fragmentShader: /* glsl */ `
          ${AIR} ${SHEEN}
          in vec3 vW; out vec4 color;
          void main() {
            vec3 view = normalize(vW - cameraPosition), n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, view) > 0.) n = -n;
            float y = vW.y, r = length(vW.xz), far = distance(vW, cameraPosition);
            bool pod = y > 330. && y < 366. && r > 8.5, sky2 = y > 440. && y < 452., mast = y > 457.;
            vec3 a = vec3(.50, .485, .455) * (.86 + .28 * noise2(vec2(atan(vW.z, vW.x) * 9., y * .03)));
            a *= 1. - .10 * smoothstep(.12, .0, abs(fract(y / 6.1) - .5) - .42) * smoothstep(900., 200., far);
            if (mast) a = mix(vec3(.62), vec3(.55, .09, .07), step(.5, fract((y - 457.) / 48.)));
            float ring = 0.;
            if (pod || sky2) { ring = pod ? smoothstep(.2, .8, sin((y - 331.) * 1.45)) : 1.; a = mix(vec3(.62), vec3(.05, .06, .075), ring); }
            float lit; vec3 c = a * daylight(vW, n, 1., lit);
            if (ring > .1) { float f = .05 + .95 * pow(1. - max(dot(-view, n), 0.), 5.); c = mix(c, sheen(reflect(view, n), .9), ring * mix(f, 1., .3)); }
            // the light show: colour climbs the shaft and circles the pod
            float climb = fract(y / 150. - uTime * .05), face = pow(max(0., abs(sin(atan(vW.z, vW.x) * 1.5 + .4))), 3.);
            vec3 show = mix(vec3(1., .06, .16), vec3(1., .55, .08), smoothstep(.2, .8, sin(y * .012 - uTime * .16) * .5 + .5));
            float shaft = y < 330. ? (.35 + .9 * smoothstep(.0, .5, climb) * smoothstep(1., .6, climb)) * face : 0.;
            c += show * uLamps * (shaft * .55 + (pod ? 1.1 * (1. - ring) + .25 : 0.) + (sky2 ? .6 : 0.) + (mast ? .22 : 0.));
            if (pod) c += vec3(1., .8, .5) * ring * uLamps * .35;
            color = vec4(haze(c, vW), 1.);
          }`,
      })
    )
  );

  /* ---- shapes first, colours after: nothing hidden is ever painted */
  const depthOnly = (vertexShader: string, paints: boolean, holed = false) =>
    keep(
      new THREE.ShaderMaterial({
        side: THREE.DoubleSide, colorWrite: paints, vertexShader,
        uniforms: holed ? { uWayIn: air.uWayIn } : {},
        fragmentShader: holed ? `varying vec3 vW; ${HOLE} void main() { if (inTheWay(vW)) discard; gl_FragColor = vec4(1.); }` : "void main() { gl_FragColor = vec4(1.); }",
        // Two programs never quite agree on how far away a wall is, even when told to. The outline
        // stands back a little, or the colours that follow would lose to it and leave black holes.
        polygonOffset: !paints, polygonOffsetFactor: 1, polygonOffsetUnits: 16,
      })
    );
  const wallShape = `${place} invariant gl_Position; varying vec3 vW; void main() { vec2 q, al; float l; vW = wallPoint(q, l, al); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`;
  const capShape = `${capPoint} invariant gl_Position; void main() { vec3 vW = capPoint(); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`;
  // (only a house being visited has a hole in its wall; a graphics chip throws hidden dots away sooner where nothing can be cut out)
  const whole = new THREE.Mesh(quad, depthOnly(wallShape, false));
  const holed = new THREE.Mesh(quad, depthOnly(wallShape, false, true));
  let looked = false;
  const outline = [whole, holed, new THREE.Mesh(tri, depthOnly(capShape, false))];
  outline.forEach((m) => (m.renderOrder = -5));
  const shapes = [depthOnly(wallShape, true), depthOnly(capShape, true), depthOnly("void main() { gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }", true)];
  const casters = [allQuads, allTris, towerGeometry].map((g, i) => new THREE.Mesh(g, shapes[i]));
  const nearCasters = [...[nearQuads, nearTris, towerGeometry].map((g, i) => new THREE.Mesh(g, shapes[i])), ...ledges.casters];
  const meshes = [...outline, walls, roofs, tower, ...ledges.meshes];
  for (const m of [...meshes, ...casters, ...nearCasters]) m.frustumCulled = false;
  // (the tower is one thing in one place: its shadow can be left out as a whole)
  nearCasters[2].frustumCulled = true;
  const sight = new Sight();
  const beam = new Beam();

  /* ---- a coarse map of roof heights */
  const [x0, y0] = data.origin;
  const [w, h] = data.size;
  const CELL = 10;
  const gw = Math.ceil(w / CELL);
  const gh = Math.ceil(h / CELL);
  const roofs_ = new Float32Array(gw * gh);
  for (let i = 0; i < wallRaw.length; i += 8) {
    const ax = wallRaw[i] / 10, ay = wallRaw[i + 1] / 10, bx = wallRaw[i + 2] / 10, by = wallRaw[i + 3] / 10, top = wallRaw[i + 5] / 10;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 4));
    for (let k = 0; k <= steps; k++) {
      const gx = Math.floor((ax + ((bx - ax) * k) / steps - x0) / CELL);
      const gy = Math.floor((ay + ((by - ay) * k) / steps - y0) / CELL);
      if (gx < 0 || gy < 0 || gx >= gw || gy >= gh) continue;
      roofs_[gy * gw + gx] = Math.max(roofs_[gy * gw + gx], top);
    }
  }
  const heightAt = (x: number, y: number) => {
    const gx = Math.floor((x - x0) / CELL);
    const gy = Math.floor((y - y0) / CELL);
    let m = 0;
    for (let j = -1; j <= 1; j++)
      for (let i = -1; i <= 1; i++) {
        const u = gx + i, v = gy + j;
        if (u >= 0 && v >= 0 && u < gw && v < gh) m = Math.max(m, roofs_[v * gw + u]);
      }
    return m;
  };

  return {
    meshes,
    casters,
    nearCasters,
    see(camera) {
      // (both at first, when shaders are got ready)
      if (looked) whole.visible = !(holed.visible = air.uWayIn.value.x < 1e5);
      looked = true;
      if (!sight.look(camera)) return;
      seenWalls.fill(sight);
      seenCaps.fill(sight);
      // (never none at all: the first drawing, before anyone looks, is what gets a shader ready)
      quad.instanceCount = Math.max(1, seenWalls.count);
      tri.instanceCount = Math.max(1, seenCaps.count);
      uFirst.value = seenCaps.before;
      ledges.see(sight);
    },
    shade(sun) {
      if (!beam.look(sun)) return;
      nearWalls.fill(beam);
      nearCaps.fill(beam);
      nearQuads.instanceCount = nearWalls.count;
      nearTris.instanceCount = nearCaps.count;
      ledges.shade(beam);
    },
    heightAt,
    dispose: () => trash.forEach((x) => x.dispose()),
  };
}
