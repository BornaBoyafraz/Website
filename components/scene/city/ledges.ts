import * as THREE from "three";
import { AIR, SHEEN, type AirUniforms } from "./air";
import { Chosen, Standing, type View } from "./cull";
import { doorAt } from "./doors";
import { CONDO, MASONRY, type Look } from "./facade";

/** What sticks out of the walls: balconies with their railings, cornices, and awnings over the shops. */

export type Wall = { a: [number, number]; b: [number, number]; low: number; high: number; /** height of whatever stands right in front */ outside: number; /** the building carries on above it, flush */ goesOn: boolean; look: Look; seed: number; top: number };

const SLAB = 0;
const CORNICE = 1;
const GLASS_RAIL = 2;
const BAR_RAIL = 3;
const AWNING = 4;

const steady = (n: number) => {
  const x = Math.sin(n * 91.7 + 3.1) * 43758.5453;
  return x - Math.floor(x);
};
/** Distance to the way the camera takes along King Street */
const away = (x: number, y: number) => Math.hypot(Math.max(0, -1264 - x, x - 560), y - (x < -1000 ? 560 : 495));

export function createLedges(walls: Wall[], air: AirUniforms, small: boolean) {
  const solid: number[] = [];
  const rails: number[] = [];
  const add = (to: number[], a: [number, number], b: [number, number], y: number, tall: number, deep: number, kind: number, c: readonly number[], seed: number) =>
    to.push(...a, ...b, y, tall, deep, kind, c[0], c[1], c[2], seed);

  walls.forEach((w, i) => {
    const dx = w.b[0] - w.a[0];
    const dy = w.b[1] - w.a[1];
    const len = Math.hypot(dx, dy);
    if (len < 2.5) return;
    const far = away((w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2);
    const at = (s: number): [number, number] => [w.a[0] + (dx * s) / len, w.a[1] + (dy * s) / len];
    const { look, outside } = w;
    if (outside > w.high - 1) return;

    if (look.kind === CONDO && look.balcony && len > 5 && far < (small ? 420 : 1300)) {
      const bays = Math.max(1, Math.round(len / look.bay));
      const bay = len / bays;
      const way = steady(w.seed * 31 + (len > 14 ? 0 : 5));
      // right along the wall, or two by two with a gap, or every other one
      const runs: [number, number][] = [];
      if (way < 0.5 || bays < 3) runs.push([0.25, len - 0.25]);
      else for (let k = 0; k + 1 < bays; k += way < 0.78 ? 3 : 2) runs.push([k * bay + 0.15, Math.min(len - 0.15, (k + (way < 0.78 ? 2 : 1)) * bay - 0.15)]);
      const rail = steady(w.seed * 57) < 0.7 ? GLASS_RAIL : BAR_RAIL;
      const c = steady(w.seed * 83) < 0.75 ? [0.62, 0.615, 0.60] : look.wall;
      const first = Math.ceil((Math.max(w.low, 7, outside + 1.5) - 4.8) / look.floor);
      for (let f = first; 4.8 + (f + 0.8) * look.floor < w.high; f++)
        for (const [p, q] of runs) {
          const y = 4.8 + f * look.floor;
          add(solid, at(p), at(q), y - 0.2, 0.2, look.balcony, SLAB, c, w.seed);
          if (far < (small ? 160 : 700)) add(rails, at(p), at(q), y, 1.08, look.balcony, rail, look.frame, w.seed);
        }
    }
    if (look.kind === MASONRY && far < (small ? 260 : 620)) {
      const roof = w.high + (w.high > 6 ? 0.9 : 0);
      if (look.cornice && !w.goesOn && w.high - w.low > 3.5) {
        add(solid, at(0), at(len), roof - 0.62, 0.66, look.cornice * 0.8, CORNICE, look.trim, w.seed);
        if (w.low < 0.1 && w.high > 9 && outside < 4) add(solid, at(0), at(len), 4.5, 0.3, 0.2, CORNICE, look.trim, w.seed);
      }
      // shops, with the same fronts as the shader draws
      if (w.low < 0.1 && len > 4 && far < 320 && w.top < 55 && outside < 1) {
        const n = Math.max(1, Math.floor(len / (6.4 + 3 * w.seed) + 0.5));
        for (let k = 0; k < n; k++) {
          const h = steady(i * 7.7 + k * 3.3);
          if (h > 0.34) continue;
          // none over a project's own door
          const [mx, my] = at(((k + 0.5) * len) / n);
          if (doorAt(mx, my, len / n / 2 + 1.6)) continue;
          const hue = [[0.22, 0.03, 0.035], [0.035, 0.10, 0.07], [0.04, 0.06, 0.14], [0.05, 0.05, 0.055], [0.42, 0.33, 0.20]][Math.floor(h * 14.7) % 5];
          add(solid, at((k * len) / n + 0.45), at(((k + 1) * len) / n - 0.45), 2.62, 0.78, 1.25, AWNING, hue, h);
        }
      }
    }
  });

  const trash: { dispose(): void }[] = [];
  const listed = (data: number[]) =>
    new Standing(new Float32Array(data), 12, (i, at) => {
      const [ax, ay, bx, by, y, tall, deep] = data.slice(i * 12, i * 12 + 7);
      // (as far as it reaches out from the wall, whichever way that is)
      for (const [x, z] of [[ax, -ay], [bx, -by]]) for (const k of [-1, 1]) at(x + k * (deep + 0.3), k < 0 ? y - 0.3 : y + tall + 0.3, z + k * (deep + 0.3));
    });
  /** Only those picked out of the list: see cull.ts */
  const make = (from: Standing, base: THREE.BufferGeometry) => {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute("position", base.getAttribute("position"));
    g.setAttribute("normal", base.getAttribute("normal"));
    g.setIndex(base.getIndex());
    const some = new Chosen(from);
    g.setAttribute("aSpan", new THREE.InterleavedBufferAttribute(some.buffer, 4, 0));
    g.setAttribute("aBox", new THREE.InterleavedBufferAttribute(some.buffer, 4, 4));
    g.setAttribute("aTint", new THREE.InterleavedBufferAttribute(some.buffer, 4, 8));
    g.instanceCount = 0;
    trash.push(g);
    const pick = (view: View, reach?: number) => {
      some.fill(view, reach);
      g.instanceCount = Math.max(1, some.count); // (see buildings.ts)
    };
    return { g, pick };
  };
  // a box without its back, which is always against the wall: x along, y up, z out
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5);
  const index = Array.from(box.getIndex()!.array);
  box.setIndex(index.filter((_, i) => Math.floor(i / 6) !== 5));
  // a railing: front and both ends
  const rail = new THREE.BufferGeometry();
  const P: number[] = [];
  const N: number[] = [];
  const I: number[] = [];
  for (const [x0, z0, x1, z1, nx, nz] of [[0, 1, 1, 1, 0, 1], [0, 0, 0, 1, -1, 0], [1, 1, 1, 0, 1, 0]]) {
    const o = P.length / 3;
    P.push(x0, 0, z0, x1, 0, z1, x1, 1, z1, x0, 1, z0);
    for (let k = 0; k < 4; k++) N.push(nx, 0, nz);
    I.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  rail.setAttribute("position", new THREE.BufferAttribute(new Float32Array(P), 3));
  rail.setAttribute("normal", new THREE.BufferAttribute(new Float32Array(N), 3));
  rail.setIndex(I);
  trash.push(box, rail);

  const place = /* glsl */ `
    attribute vec4 aSpan, aBox, aTint;
    vec3 ledge(out vec3 q, out vec3 n, out float len) {
      vec2 a = aSpan.xy, b = aSpan.zw; len = distance(a, b); vec2 along = (b - a) / max(len, .01), out_ = vec2(along.y, -along.x); float kind = aBox.w;
      float over = kind == ${CORNICE}. ? aBox.z : 0.; float s = mix(-over, len + over, position.x);
      float y = position.y * aBox.y, z = position.z * aBox.z; n = normal;
      if (kind == ${CORNICE}.) z *= mix(.45, 1., smoothstep(0., 1., position.y)); // leaning out towards the top
      if (kind == ${AWNING}.) { y = position.y * .05 + (1. - position.z) * aBox.y + position.z * (position.y - 1.) * .18; n = normal.y > .5 ? normalize(vec3(0., aBox.z, aBox.y)) : normal.y < -.5 ? -normalize(vec3(0., aBox.z, aBox.y)) : normal; }
      if (kind >= ${GLASS_RAIL}. && kind < ${AWNING}.) { s = mix(.04, len - .04, position.x); z = max(0., z - .06); }
      q = vec3(s, y, z); vec2 p = a + along * s + out_ * z; n = vec3(along.x * n.x + out_.x * n.z, n.y, -(along.y * n.x + out_.y * n.z)); return vec3(p.x, aBox.x + y, -p.y);
    }`;
  // On a phone a balcony half a kilometre away is smaller than a dot: from there on they draw back into the wall, and then they are left out
  const FAR = small ? [620, 860] : [0, Infinity];
  const FAR_RAIL = small ? [300, 430] : [0, Infinity];
  const away_ = ([near, far]: number[], what: string) => (small ? `float gone = smoothstep(${near}., ${far}., distance(vW, cameraPosition)); ${what}` : "");
  const vertexShader = (drawBack: string) => `${place} out vec3 vW, vQ, vN; flat out vec4 vBox, vTint; flat out float vLen; void main() { float len; vW = ledge(vQ, vN, len); ${drawBack} vBox = aBox; vTint = aTint; vLen = len; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);${small ? " if (gone > .9) gl_Position = vec4(2., 2., 2., 1.);" : ""} }`;
  const io = "in vec3 vW, vQ, vN; flat in vec4 vBox, vTint; flat in float vLen; out vec4 color;";
  const solidMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...air },
    vertexShader: vertexShader(away_(FAR, "vec2 to = normalize(aSpan.zw - aSpan.xy); vW -= vec3(to.y, 0., to.x) * vQ.z * gone;")),
    fragmentShader: /* glsl */ `
      ${AIR} ${io}
      void main() {
        vec3 n = normalize(vN), view = normalize(vW - cameraPosition); if (dot(n, view) > 0.) n = -n; float kind = vBox.w, lit; vec3 a = vTint.rgb * (.86 + .26 * fbm2(vec2(vQ.x * .7, vW.y * 2.) + vTint.w * 30.)); float seen = skySeen(vW + n * 5.), shade = 1.;
        if (kind == ${SLAB}.) { shade = n.y < -.5 ? .46 + .3 * vQ.z / vBox.z : n.y > .5 ? .55 + .45 * smoothstep(0., vBox.z, vQ.z) : 1.; a *= 1. - .25 * smoothstep(.6, .9, noise2(vec2(vQ.x * 1.4, 3.))) * step(abs(n.y), .5); }
        if (kind == ${CORNICE}.) { float m = fract(vQ.y / vBox.y * 2.6); if (abs(n.y) < .5) { n = normalize(n + vec3(0., (m < .5 ? -.5 : .4), 0.)); a *= .78 + .22 * smoothstep(.0, .12, m); } shade = n.y < -.3 ? .6 : 1.; }
        if (kind == ${AWNING}.) { a *= step(.5, fract(vTint.w * 41.)) > .5 && fract(vQ.x / .36) > .5 ? vec3(4., 4., 3.8) : vec3(1.); a = min(a, vec3(.62)); }
        a = snowed(a, vW, vN, .9); a *= 1. - .3 * uWet;
        vec3 light = daylight(vW, n, seen * shade, lit); if (kind == ${AWNING}.) light += uSunLight * max(dot(-n, uSun), 0.) * .25;
        color = vec4(haze(a * light, vW), 1.);
      }`,
  });
  const railMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    alphaToCoverage: true,
    uniforms: { ...air },
    vertexShader: vertexShader(away_(FAR_RAIL, "vW.y -= vQ.y * gone;")),
    fragmentShader: /* glsl */ `
      ${AIR} ${SHEEN} ${io}
      void main() {
        vec3 n = normalize(vN), view = normalize(vW - cameraPosition); if (dot(n, view) > 0.) n = -n; float lit, far = distance(vW, cameraPosition), w = max(fwidth(vQ.x) + fwidth(vQ.z), 1e-4); vec3 light = daylight(vW, n, skySeen(vW + n * 5.), lit); float along = vQ.x + vQ.z, y = vQ.y / vBox.y;
        float top = smoothstep(.93, .95, y); vec3 metal = max(vTint.rgb, vec3(.04)) * light; float a; vec3 c;
        if (vBox.w == ${GLASS_RAIL}.) { float post = smoothstep(.02 + w, .02, abs(fract(along / 1.35) - .5) * 1.35) * min(1., .04 / w); float f = .05 + .95 * pow(1. - max(dot(-view, n), 0.), 5.); c = mix(sheen(reflect(view, n), .6) * (f + .10) / .42 + light * .03, metal, max(post, top)); a = max(.42, max(post, top)); }
        else { float bar = mix(smoothstep(.012 + w, .012, abs(fract(along / .12) - .5) * .12), .20, smoothstep(.02, .06, w)); c = metal; a = max(bar, max(top, step(y, .06))); }
        color = vec4(haze(c, vW), a);
      }`,
  });
  const shape = new THREE.ShaderMaterial({ side: THREE.DoubleSide, vertexShader: `${place} void main() { vec3 q, n; float len; gl_Position = projectionMatrix * viewMatrix * vec4(ledge(q, n, len), 1.); }`, fragmentShader: "void main() { gl_FragColor = vec4(1.); }" });
  trash.push(solidMaterial, railMaterial, shape);

  const solids = listed(solid);
  const seen = make(solids, box);
  const railings = make(listed(rails), rail);
  const shading = make(solids, box);
  const meshes = [new THREE.Mesh(seen.g, solidMaterial), new THREE.Mesh(railings.g, railMaterial)];
  meshes[1].renderOrder = 12;
  return {
    meshes,
    casters: [new THREE.Mesh(shading.g, shape)],
    see(sight: View) {
      seen.pick(sight, FAR[1]);
      railings.pick(sight, FAR_RAIL[1]);
    },
    shade: (beam: View) => shading.pick(beam),
    dispose: () => trash.forEach((x) => x.dispose()),
  };
}
