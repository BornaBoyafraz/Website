import * as THREE from "three";
import { TOWER } from "./tour";
import type { Job } from "./warm";

/**
 * From what was drawn to what a camera would have caught: shade where things
 * meet, the focus of the lens, drops on the window pane, glow around bright
 * things, the tone curve, and a little grain.
 *
 * The MacBook's display and the note on the window are real pages that lie
 * underneath this picture, seen through holes cut in it: whatever is nearer (a
 * mug, a hand, steam) covers them by itself. The alpha of the big picture says
 * what each spot is, and being smoothed like the colours, how much of it:
 * 0 the display, 1 the room, 2 the city, 3 the note.
 */

export type Shot = {
  exposure: number;
  seconds: number;
  bloom: number;
  dim: number;
  /** Fuller colours, by day */
  rich: number;
  /** near, far and the tangent of half the view, for the city and for the room */
  city: THREE.PerspectiveCamera;
  /** null when the apartment is out of sight */
  room: THREE.PerspectiveCamera | null;
  /** The room has the nearest tenth of the depth to itself: everything there is nearer than the city */
  apart: boolean;
  /** How far the background is out of focus, 0 to 1 */
  soft: number;
  /** Where the lens is focused, metres */
  focus: number;
  rain: number;
  frost: number;
  /** 0 closed, 1 open */
  open: number;
  /** The light the note throws back, for the light meter */
  paper: THREE.Color;
  /** How much of the glow lies over the MacBook's display, 0 to 1 */
  gleam: number;
  /** The brightness the camera aims for, and how hard it tries */
  key: number;
  give: number;
  /** How much of the shade where things meet: a baked room brings its own, so it goes as you walk up to one */
  hollow: number;
};
export type Pane = { z: number; x0: number; x1: number; y0: number; y1: number; mullion: number };
/** A page seen through the picture: its corners in the room (top left, top right, bottom right, bottom left) */
export type Hole = { corners: THREE.Vector3[]; /** 1 the page, 0 the picture */ alpha: number; /** Radius of its upper corners, metres */ round?: number };

const DEPTH = /* glsl */ `
  uniform sampler2D depthMap; uniform vec4 uCity, uRoom; // near, far, tan x, tan y
  /** Distance along the view; negative inside the room */
  float depthAt(vec2 v) {
    float z = texture(depthMap, v).r;
    if (uRoom.x > 0.) { if (z < .1) { z *= 10.; return -uRoom.x * uRoom.y / (uRoom.y - z * (uRoom.y - uRoom.x)); } z = (z - .1) / .9; }
    return uCity.x * uCity.y / (uCity.y - z * (uCity.y - uCity.x));
  }
`;
const FOCUS = /* glsl */ `
  uniform float soft, focus, blurSize;
  /** How far out of focus things are at this depth: the radius of the blur, in dots of the half size picture */
  float blurAt(float z) { return blurSize * soft * clamp((.6 - focus / abs(z)) * 2., 0., 1.); }
`;

export function createFilm(renderer: THREE.WebGLRenderer, samples: number, pane: Pane) {
  const half = { type: THREE.HalfFloatType, depthBuffer: false } as const;
  const main = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, samples });
  main.depthTexture = new THREE.DepthTexture(4, 4, THREE.UnsignedIntType);
  const rough = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, format: THREE.RedFormat });
  const shade = new THREE.WebGLRenderTarget(4, 4, { depthBuffer: false, format: THREE.RedFormat });
  const ready = new THREE.WebGLRenderTarget(4, 4, half);
  const blur = new THREE.WebGLRenderTarget(4, 4, half);
  const levels = Array.from({ length: 5 }, () => new THREE.WebGLRenderTarget(4, 4, half));
  const ups = Array.from({ length: 4 }, () => new THREE.WebGLRenderTarget(4, 4, half));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const plane = new THREE.PlaneGeometry(2, 2);
  const pass = (fragmentShader: string, uniforms: Record<string, { value: unknown }>, vertexShader = "out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }") => {
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false, toneMapped: false,
      vertexShader,
      fragmentShader: `in vec2 v; out vec4 color;\n${fragmentShader}`,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(plane, material));
    return { material, scene, uniforms };
  };
  const lens = {
    depthMap: { value: main.depthTexture }, uCity: { value: new THREE.Vector4() }, uRoom: { value: new THREE.Vector4() },
    soft: { value: 0 }, focus: { value: 1 }, blurSize: { value: 8 }, uFromRoom: { value: new THREE.Matrix4() },
  };

  /* how closed in each spot is, from the shape of things around it */
  const hollow = pass(
    /* glsl */ `${DEPTH} uniform vec2 px; uniform float far_, visit; uniform mat4 uFromRoom;
    vec3 at(vec2 q) { float z = depthAt(q); return vec3((q * 2. - 1.) * uCity.zw * z, -z); }
    // the room has its shade in its own light already: seen through the window from outside, it is left as it is too
    bool indoors(vec3 p) {
      if (visit < .5) return false; vec3 r = (uFromRoom * vec4(p, 1.)).xyz;
      return (r.z > ${(-TOWER.front + 0.05).toFixed(3)} && r.z < 8. && abs(r.x) < 3.4 && r.y > -.2 && r.y < 3.)
        || (r.z > ${(pane.z - 1.1).toFixed(3)} && r.x > ${(pane.mullion - 0.15).toFixed(3)} && r.x < ${(pane.x1 + 0.08).toFixed(3)} && r.y > ${(pane.y0 - 0.04).toFixed(3)} && r.y < ${(pane.y1 + 0.04).toFixed(3)});
    }
    void main() {
      vec2 c = (floor(v / px) + .5) * px; // the middle of a full size pixel, or neighbours get mixed up
      float z0 = depthAt(c); color = vec4(1.); if (z0 < 0. || z0 > far_) return;
      vec3 p = at(c); if (indoors(p)) return;
      vec3 r1 = at(c + vec2(px.x, 0.)), l1 = at(c - vec2(px.x, 0.)), u1 = at(c + vec2(0., px.y)), d1 = at(c - vec2(0., px.y));
      vec3 dx = abs(r1.z - p.z) < abs(p.z - l1.z) ? r1 - p : p - l1, dy = abs(u1.z - p.z) < abs(p.z - d1.z) ? u1 - p : p - d1; vec3 n = normalize(cross(dx, dy));
      float reach = clamp(.02 * z0 + .9, .9, 5.), size = reach / (z0 * uCity.w * 2.); // share of the picture's height
      size = min(size, .16); float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), jig = fract(turn * 7.13);
      float sum = 0.; vec2 shape = vec2(px.x / px.y, 1.);
      for (int i = 0; i < 12; i++) {
        float k = (float(i) + jig) / 12., a = turn + float(i) * 2.39996; vec2 q = (floor((c + vec2(cos(a), sin(a)) * shape * size * (k * k * .95 + .03)) / px) + .5) * px;
        if (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) continue; float zq = depthAt(q); if (zq < 0.) continue; vec3 w = vec3((q * 2. - 1.) * uCity.zw * zq, -zq); if (indoors(w)) continue; w -= p; float d2 = dot(w, w);
        sum += max(0., dot(w, n) - .012 * z0 * .25 - .02) / (d2 + .02 * reach) * smoothstep(reach * reach, reach * reach * .25, d2) * reach;
      }
      float o = clamp(1. - sum * .30, .12, 1.); color = vec4(mix(o, 1., smoothstep(far_ * .5, far_, z0)));
    }`,
    { ...lens, px: { value: new THREE.Vector2() }, far_: { value: 520 }, visit: { value: 0 } }
  );
  const smooth = pass(
    /* glsl */ `${DEPTH} uniform sampler2D map; uniform vec2 px;
    void main() {
      float z = depthAt(v); if (z < 0.) { color = vec4(1.); return; } float s = 0., w = 0.;
      for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) { vec2 q = v + (vec2(x, y) - .5) * px; float k = exp(-abs(depthAt(q) - z) / (z * .02 + .05)) + 1e-4; s += texture(map, q).r * k; w += k; }
      color = vec4(s / w);
    }`,
    { ...lens, map: { value: rough.texture }, px: { value: new THREE.Vector2() } }
  );

  /* the picture at half size, with how blurred each point should be */
  const prepare = pass(
    /* glsl */ `${DEPTH} ${FOCUS} uniform sampler2D map; uniform vec2 size; uniform vec3 paper;
    void main() {
      if (uRoom.x <= 0. || soft <= 0.) { color = vec4(min(texture(map, v).rgb, vec3(30.)), 0.); return; }
      // where something sharp meets the city behind it, a dot holds both: it is given to the city, for the edge's own sharp dots lie over it
      ivec2 at = ivec2(v * size - .5), last = ivec2(size) - 1; vec4 sum = vec4(0.); float w = 0.;
      for (int i = 0; i < 4; i++) {
        ivec2 p = min(at + ivec2(i & 1, i >> 1), last); vec4 m = texelFetch(map, p, 0); float z = depthAt((vec2(p) + .5) / size), r = blurAt(z);
        float k = r * (z > 0. ? pow(clamp(1. - abs(m.a - 2.), 0., 1.), 4.) : 1.) + .001;
        // (the note is not in the picture, but the light meter should see some paper there)
        sum += vec4(min(m.rgb, vec3(30.)) + max(m.a - 2., 0.) * paper, r) * k; w += k;
      }
      color = sum / w;
    }`,
    { ...lens, map: { value: main.texture }, size: { value: new THREE.Vector2(1, 1) }, paper: { value: new THREE.Color(0, 0, 0) } }
  );
  /* A round lens: rings of points over the whole disc and nowhere else, close enough together to leave no
     pattern. Only what is as far out of focus as this point takes part, so nothing sharp leaves a halo. */
  const defocus = pass(
    /* glsl */ `${FOCUS} uniform sampler2D map; uniform vec2 px;
    void main() {
      vec4 m = texture(map, v); float most = blurSize * soft, me = m.a, w = 0.; vec3 sum = vec3(0.);
      if (me < .25 * most) {
        // sharp itself: only the blur behind its edge is wanted, as seen past it
        if (max(max(texture(map, v + vec2(px.x, 0.)).a, texture(map, v - vec2(px.x, 0.)).a), max(texture(map, v + vec2(0., px.y)).a, texture(map, v - vec2(0., px.y)).a)) < .25 * most) { color = vec4(m.rgb, 1.); return; }
        me = most;
      } else { w = 1. + min(dot(m.rgb, vec3(.12)), 1.5); sum = m.rgb * w; }
      int rings = int(clamp(ceil(me / 1.15), 2., 4.));
      for (int r = 1; r <= rings; r++) {
        float n = float(r * 6), a = 6.2831853 / n; mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a)); vec2 d = vec2(cos(a * .5), sin(a * .5)) * me * float(r) / float(rings);
        for (int i = 0; i < r * 6; i++) { vec4 s = texture(map, v + d * px); float k = smoothstep(.5, .9, s.a / me) * (1. + min(dot(s.rgb, vec3(.12)), 1.5)); sum += s.rgb * k; w += k; d = turn * d; }
      }
      color = vec4(w > 0. ? sum / w : m.rgb, 1.); }`,
    { ...lens, map: { value: ready.texture }, px: { value: new THREE.Vector2() } }
  );

  const down = pass(
    `uniform sampler2D map; uniform vec2 px; uniform float first;
     vec3 s(vec2 o) { vec3 c = texture(map, v + o * px).rgb; return first > .5 ? min(c, vec3(24.)) / (1. + dot(min(c, vec3(24.)), vec3(.2))) : c; }
     void main() {
       vec3 c = s(vec2(0.)) * .125 + (s(vec2(-2., 2.)) + s(vec2(2., 2.)) + s(vec2(-2., -2.)) + s(vec2(2., -2.))) * .03125
         + (s(vec2(0., 2.)) + s(vec2(-2., 0.)) + s(vec2(2., 0.)) + s(vec2(0., -2.))) * .0625 + (s(vec2(-1., 1.)) + s(vec2(1., 1.)) + s(vec2(-1., -1.)) + s(vec2(1., -1.))) * .125;
       color = vec4(c, 1.); }`,
    { map: { value: ready.texture as THREE.Texture }, px: { value: new THREE.Vector2() }, first: { value: 0 } }
  );
  const up = pass(
    `uniform sampler2D map, base; uniform vec2 px; void main() {
       vec3 c = texture(map, v).rgb * 4.; c += (texture(map, v + vec2(px.x, 0.)).rgb + texture(map, v - vec2(px.x, 0.)).rgb + texture(map, v + vec2(0., px.y)).rgb + texture(map, v - vec2(0., px.y)).rgb) * 2.;
       c += texture(map, v + px).rgb + texture(map, v - px).rgb + texture(map, v + vec2(px.x, -px.y)).rgb + texture(map, v + vec2(-px.x, px.y)).rgb;
       color = vec4(mix(texture(base, v).rgb, c / 16., .62), 1.); }`,
    { map: { value: levels[1].texture as THREE.Texture }, base: { value: levels[2].texture as THREE.Texture }, px: { value: new THREE.Vector2() } }
  );

  const out = pass(
    /* glsl */ `${DEPTH} ${FOCUS} uniform sampler2D shadeMap;
     flat in float auto_; uniform sampler2D map, glow, softMap; uniform float exposure, time, bloom, dim, rich, rain, frost, open, gleam, shaded, hollow; uniform vec2 size;
     uniform mat4 uFromRoom; uniform vec4 uPane; uniform vec2 uPaneZ; // x0, x1, y0, y1; z, mullion
     // AgX, after Troy Sobotka; polynomial by Benjamin Wrensch
     vec3 curve(vec3 x) { vec3 x2 = x * x, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232; }
     vec3 agx(vec3 c) {
       c = mat3(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104) * c;
       c = clamp((log2(max(c, 1e-10)) + 12.47393) / (4.026069 + 12.47393), 0., 1.); c = curve(c);
       float l = dot(c, vec3(.2126, .7152, .0722)); c = pow(max(c, 0.), vec3(1.10 + .10 * rich)); c = l + (1.16 + .10 * rich) * (c - l);
       return clamp(mat3(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116) * c, 0., 1.);
     }
     float h(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
     float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }

     /** A bead of water: how it bends the view, and where it is. */
     vec3 bead(vec2 d, float r) { float q = length(d) / r; return q < 1. ? vec3(d / r * (.35 + .65 * q * q), smoothstep(1., .8, q)) : vec3(0.); }
     /** Drops that sit on the glass, and drops that run down it. p in metres. */
     vec3 drops(vec2 p, float amount) {
       vec3 sum = vec3(0.);
       for (int k = 0; k < 3; k++) {
         float cell = k == 0 ? .021 : k == 1 ? .0115 : .0066; vec2 g = p / cell + float(k) * 17.3, i = floor(g); float a = h(i + 3.1);
         float life = fract(time * .035 * (.6 + a) + a * 9.); float grow = smoothstep(0., .25, life) * smoothstep(1., .93, life);
         vec2 at = .5 + (vec2(h(i + 7.7), h(i + 1.3)) - .5) * .5; if (a > .10 + .42 * amount) continue; vec2 d = fract(g) - at; d.y *= .86; sum += bead(d, (.12 + .24 * h(i + 5.5)) * grow + .001) * (1. - sum.z);
       }
       for (int k = 0; k < 2; k++) {
         float w = k == 0 ? .052 : .031; float c = floor(p.x / w + float(k) * .37), a = h(vec2(c, 9. + float(k))); if (a > .12 + .6 * amount) continue;
         float t = time * (.035 + .05 * a) * (.6 + amount) + a * 40., run = t + .16 * sin(t * 7.) + .07 * sin(t * 17. + a * 30.); // it sticks, then lets go
         float y = -fract(run) * 1.9 + 1.75, x = (c + .5 - float(k) * .37) * w + (n2(vec2(p.y * 9., c * 3.)) - .5) * w * .5 + (n2(vec2(p.y * 31., c)) - .5) * .004;
         vec2 d = vec2(p.x - x, (p.y - y) * (p.y > y ? .62 : 1.)); vec3 b = bead(d, .0042 + .0026 * a); sum = mix(sum, b, b.z);
         // the trail it leaves: a clear path with a few small drops behind
         float trail = step(y, p.y) * smoothstep(.55, 0., p.y - y) * smoothstep(.0045, .0015, abs(d.x)); vec2 g = vec2(d.x / .0052 + .5, p.y / .0085); vec3 s = bead(fract(g) - .5 - vec2(h(floor(g)) - .5, 0.) * .3, .30 * h(floor(g) + c)) * step(0., g.x) * step(g.x, 1.);
         sum = mix(sum, s, trail);
       }
       return sum;
     }
     void main() {
       vec2 q = v; float wet = 0., white = 0.;
       if (rain > 0. || frost > 0.) {
         vec3 eye = uFromRoom[3].xyz, ray = mat3(uFromRoom) * vec3((v * 2. - 1.) * uCity.zw, -1.); float t = (uPaneZ.x - eye.z) / ray.z;
         if (t > 0.) {
           vec3 p = eye + ray * t; float z = depthAt(v); bool behind = uRoom.x > 0. && z > 0. || abs(z) > t;
           bool left = p.x < uPaneZ.y; float keep = left ? 1. : 1. - smoothstep(0., .04, open);
           if (behind && keep > 0. && p.x > uPane.x && p.x < uPane.y && p.y > uPane.z && p.y < uPane.w && abs(p.x - uPaneZ.y) > .03) {
             if (rain > 0.) { vec3 d = drops(p.xy, rain) * keep; q = v - d.xy * vec2(size.y / size.x, 1.) * .085 * d.z; wet = d.z; }
             if (frost > 0.) {
               vec2 e = min(p.xy - uPane.xz, uPane.yw - p.xy); e.x = min(e.x, abs(p.x - uPaneZ.y) - .03); float edge = min(e.x * 1.1, e.y); float f = n2(p.xy * 34.) * .5 + n2(p.xy * 90.) * .3 + n2(p.xy * 230.) * .2;
               white = smoothstep(.16 * frost, 0., edge + (f - .5) * .16) * keep; q += (vec2(n2(p.xy * 410.), n2(p.xy * 410. + 9.)) - .5) * .02 * white;
             }
             // water on the pane bends what is beyond it, not the lamp and the note on this side
             if (uRoom.x > 0. && abs(texture(map, q).a - 2.) > .1) q = v;
           }
         }
       }
       vec3 c = texture(map, q).rgb, back = vec3(0.); float hole = 0., screen = 0., behind = 0., own = depthAt(v); if (own > 0. && shaded > .5) c *= mix(1., texture(shadeMap, v).r, hollow);
       if (uRoom.x > 0.) {
         float what = texture(map, v).a, city = clamp(1. - abs(what - 2.), 0., 1.); hole = clamp(what < 1. ? 1. - what : what - 2., 0., 1.); screen = step(what, 1.);
         vec3 s = texture(softMap, q).rgb; float far = smoothstep(.2, 1.1, blurAt(1e4)) * (1. - wet);
         if (city > .03 && city < .97 && what < 2.) {
           // an edge of the room against the city: the two taken apart, to be put together again after the tone curve (mixed
           // before it, a bright sky swallows its half of the dark frame and the edge turns into steps)
           vec4 f = vec4(c, 1.) * 1e-4, b = f;
           for (int i = 0; i < 8; i++) { float a = float(i) * .7853982; vec4 m = texture(map, v + round(vec2(cos(a), sin(a)) * 1.3) / size); float p = clamp(m.a - 1., 0., 1.); if (m.a > 2.01 || m.a < .99) continue; f += vec4(m.rgb, 1.) * pow(1. - p, 4.); b += vec4(m.rgb, 1.) * pow(p, 4.); }
           c = f.rgb / f.w; back = mix(b.rgb / b.w, s, far); behind = city;
         } else if (soft > 0.) {
           // how blurred: the city all alike; things in the room by their depth, smoothed over their edges
           vec4 d = vec4(depthAt(v + vec2(.7, .3) / size), depthAt(v + vec2(-.3, .7) / size), depthAt(v + vec2(-.7, -.3) / size), depthAt(v + vec2(.3, -.7) / size)); float k = 0.;
           for (int i = 0; i < 4; i++) if (d[i] < 0.) k += smoothstep(.2, 1.1, blurAt(d[i])) * .25;
           s *= 1. - hole; c = mix(c, s, mix(k, far, city)); if (white > 0.) c = mix(c, s * .8 + dot(s, vec3(.33)) * .25 + .02, white * .8);
         }
       }
       c *= 1. + wet * .12;
       // (over a page under the picture: no glow on paper, a little on the glass of a screen)
       vec3 shine = texture(glow, v).rgb * 1.6 * bloom; vec2 o = (v - .5) * vec2(size.x / size.y, 1.);
       float lens = exposure * auto_ * dim * (1. - .17 * smoothstep(.35, 1.1, length(o))), body = max(max(1. - hole, 1e-3), screen * smoothstep(.9, 1., hole));
       // along the edge of a hole the picture is thinned out after the tone curve, or the edge would shine; steam in front
       // of the whole of it is light that adds to the page below
       c = agx((c * (1. - bloom) + shine * (1. - hole * (1. - gleam * screen))) * lens / body) * body;
       if (behind > 0.) c = mix(c, agx((back * (1. - bloom) + shine) * lens), behind);
       c += (h(gl_FragCoord.xy + fract(time) * 61.) - .5) * .012 * (1. - hole);
       color = vec4(c, 1. - hole); }`,
    {
      ...lens, map: { value: main.texture }, glow: { value: ups[0].texture as THREE.Texture }, softMap: { value: blur.texture }, shadeMap: { value: shade.texture },
      exposure: { value: 1 }, time: { value: 0 }, bloom: { value: 0.07 }, dim: { value: 1 }, rich: { value: 0 }, rain: { value: 0 }, frost: { value: 0 }, open: { value: 0 }, gleam: { value: 0 }, shaded: { value: 1 }, hollow: { value: 1 },
      size: { value: new THREE.Vector2(1, 1) },
      uPane: { value: new THREE.Vector4(pane.x0, pane.x1, pane.y0, pane.y1) }, uPaneZ: { value: new THREE.Vector2(pane.z, pane.mullion) },
      small: { value: levels[4].texture }, key: { value: 0.3 }, give: { value: 0.5 },
    },
    // like any camera, it opens up for dark scenes and closes for bright ones, but only part of the way
    `out vec2 v; flat out float auto_; uniform sampler2D small; uniform float key, give;
     void main() {
       float sum = 0., w = 0.; for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) { vec2 q = (vec2(x, y) + .5) / vec2(7., 5.); float k = .5 + q.y * 0. + (1. - abs(q.x - .5)) * (1. - abs(q.y - .45)); vec3 c = textureLod(small, q, 0.).rgb; sum += log(max(dot(c, vec3(.2126, .7152, .0722)), 1e-4)) * k; w += k; }
       auto_ = clamp(pow(key / exp(sum / w), give), .62, 2.3); v = uv; gl_Position = vec4(position.xy, 0., 1.); }`
  );

  /* ------------------------------------------------------- what is what */
  /* Drawn with the room's glass, before any of it, in the room's tenth of the depth. First: all that lies beyond
     the room is the city. Then the holes: cards a hair in front of the display and of the note, that take the
     picture away. */
  const marks = new THREE.Group();
  const beyond = new THREE.Mesh(plane, new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, transparent: true, depthWrite: false, depthFunc: THREE.LessDepth, blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
    vertexShader: "void main() { gl_Position = vec4(position.xy, 1., 1.); }",
    fragmentShader: "out vec4 color; void main() { color = vec4(0., 0., 0., 2.); }",
  }));
  beyond.frustumCulled = false;
  beyond.renderOrder = -2;
  marks.add(beyond);
  const card = (onCity: boolean) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(12), 3));
    geometry.setAttribute("at", new THREE.BufferAttribute(new Float32Array(8), 2));
    geometry.setIndex([0, 3, 2, 0, 2, 1]);
    const uniforms = { half_: { value: new THREE.Vector2() }, round: { value: 0 }, alpha: { value: 0 } };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3, uniforms, transparent: true, side: THREE.DoubleSide, blending: THREE.CustomBlending,
      blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      // from 2 to 3 on the city, from 1 to 0 in the room
      blendSrcAlpha: onCity ? THREE.OneFactor : THREE.ZeroFactor, blendDstAlpha: onCity ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor,
      vertexShader: "in vec2 at; out vec2 p; void main() { p = at; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
      // a little smaller than the page, so that nothing but the page shows along its edges
      fragmentShader: `in vec2 p; out vec4 color; uniform vec2 half_; uniform float round, alpha;
        void main() {
          float r = p.y > 0. ? round : 0.; vec2 q = abs(p) - half_ + r; float d = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r;
          float a = clamp(-d / max(length(vec2(dFdx(d), dFdy(d))), 1e-6) - .8, 0., 1.); if (a <= 0.) discard;
          color = vec4(0., 0., 0., a * alpha);
        }`,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    marks.add(mesh);
    return { mesh, geometry, material, uniforms };
  };
  const cards = [card(false), card(true)];
  const ux = new THREE.Vector3();
  const uy = new THREE.Vector3();
  const uz = new THREE.Vector3();
  const corner = new THREE.Vector3();

  const draw = (p: typeof down, target: THREE.WebGLRenderTarget | null) => {
    renderer.setRenderTarget(target);
    renderer.render(p.scene, camera);
  };
  const frame = (c: THREE.PerspectiveCamera | null, to: THREE.Vector4) => {
    if (!c) return to.set(0, 0, 0, 0);
    const t = Math.tan(THREE.MathUtils.degToRad(c.fov / 2));
    return to.set(c.near, c.far, t * c.aspect, t);
  };
  return {
    target: main,
    /** To be put in the room, on the layer of its glass; only to be seen while the room has its part of the depth to itself */
    marks,
    /** Where the holes are: [the display, the note], each or none */
    cut([display, note]: (Hole | null)[]) {
      [display, note].forEach((hole, i) => {
        const { mesh, geometry, uniforms } = cards[i];
        mesh.visible = !!hole && hole.alpha > 0;
        if (!hole) return;
        const [a, b, , d] = hole.corners;
        ux.subVectors(b, a);
        uy.subVectors(a, d);
        uniforms.half_.value.set(ux.length() / 2, uy.length() / 2);
        uniforms.round.value = hole.round ?? 0;
        uniforms.alpha.value = hole.alpha;
        uz.crossVectors(ux, uy).setLength(0.0006);
        const { x, y } = uniforms.half_.value;
        hole.corners.forEach((c, k) => {
          geometry.attributes.position.setXYZ(k, ...corner.copy(c).add(uz).toArray());
          geometry.attributes.at.setXY(k, k === 0 || k === 3 ? -x : x, k < 2 ? y : -y);
        });
        geometry.attributes.position.needsUpdate = geometry.attributes.at.needsUpdate = true;
      });
    },
    jobs: [
      ...([[hollow, rough], [smooth, shade], [prepare, ready], [defocus, blur], [down, levels[0]], [up, ups[0]]] as const).map(([p, target]): Job => ({ scene: p.scene, camera, target })),
      { scene: out.scene, camera, target: null },
    ] as Job[],
    resize(w: number, h: number) {
      main.setSize(w, h);
      const hw = Math.max(2, w >> 1);
      const hh = Math.max(2, h >> 1);
      [rough, shade, ready, blur].forEach((t) => t.setSize(hw, hh));
      let x = hw;
      let y = hh;
      levels.forEach((l, i) => {
        x = Math.max(2, x >> 1);
        y = Math.max(2, y >> 1);
        l.setSize(x, y);
        ups[i]?.setSize(x, y);
      });
      (out.uniforms.size.value as THREE.Vector2).set(w, h);
      (smooth.uniforms.px.value as THREE.Vector2).set(1 / hw, 1 / hh);
      (hollow.uniforms.px.value as THREE.Vector2).set(1 / w, 1 / h);
      (defocus.uniforms.px.value as THREE.Vector2).set(1 / hw, 1 / hh);
      (prepare.uniforms.size.value as THREE.Vector2).set(w, h);
      lens.blurSize.value = hh / 40;
    },
    finish(s: Shot) {
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      frame(s.city, lens.uCity.value);
      frame(s.apart ? s.room : null, lens.uRoom.value);
      if (s.room) lens.uFromRoom.value.copy(s.room.matrixWorld);
      lens.soft.value = s.soft;
      lens.focus.value = s.focus;
      // (from the desk the city is blurred all over, and the room has its shade in its light: nobody would see it)
      const shaded = !s.apart || lens.blurSize.value * s.soft < 1.1;
      out.uniforms.shaded.value = shaded ? 1 : 0;
      hollow.uniforms.visit.value = s.room && !s.apart ? 1 : 0;
      if (shaded) {
        draw(hollow, rough);
        draw(smooth, shade);
      }
      (prepare.uniforms.paper.value as THREE.Color).copy(s.paper);
      draw(prepare, ready);
      if (s.soft > 0) draw(defocus, blur);
      let from: THREE.WebGLRenderTarget = ready;
      levels.forEach((l, i) => {
        down.uniforms.map.value = from.texture;
        (down.uniforms.px.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
        down.uniforms.first.value = i === 0 ? 1 : 0;
        draw(down, l);
        from = l;
      });
      for (let i = 3; i >= 0; i--) {
        up.uniforms.map.value = from.texture;
        up.uniforms.base.value = levels[i].texture;
        (up.uniforms.px.value as THREE.Vector2).set(1 / from.width, 1 / from.height);
        draw(up, ups[i]);
        from = ups[i];
      }
      out.uniforms.glow.value = from.texture;
      out.uniforms.exposure.value = s.exposure;
      out.uniforms.time.value = s.seconds;
      out.uniforms.bloom.value = s.bloom;
      out.uniforms.dim.value = s.dim;
      out.uniforms.rich.value = s.rich;
      out.uniforms.gleam.value = s.gleam;
      out.uniforms.rain.value = s.rain;
      out.uniforms.frost.value = s.frost;
      out.uniforms.open.value = s.open;
      out.uniforms.hollow.value = s.hollow;
      out.uniforms.key.value = s.key;
      out.uniforms.give.value = s.give;
      draw(out, null);
      renderer.autoClear = auto;
    },
    dispose() {
      [main, rough, shade, ready, blur, ...levels, ...ups, plane, hollow.material, smooth.material, prepare.material, defocus.material, down.material, up.material, out.material, beyond.material, ...cards.flatMap((c) => [c.geometry, c.material])].forEach((x) => x.dispose());
    },
  };
}
