import * as THREE from "three";
import type { Job } from "./warm";

/**
 * From what was drawn to what a camera would have caught: shade where things
 * meet, the focus of the lens, drops on the window pane, glow around bright
 * things, the tone curve, and a little grain.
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
  /** How far the background is out of focus, 0 to 1 */
  soft: number;
  /** Where the lens is focused, metres */
  focus: number;
  rain: number;
  frost: number;
  /** 0 closed, 1 open */
  open: number;
  /** The brightness the camera aims for, and how hard it tries */
  key: number;
  give: number;
};
export type Pane = { z: number; x0: number; x1: number; y0: number; y1: number; mullion: number };

const DEPTH = /* glsl */ `
  uniform sampler2D depthMap; uniform vec4 uCity, uRoom; // near, far, tan x, tan y
  /** Distance along the view; negative inside the room */
  float depthAt(vec2 v) {
    float z = texture(depthMap, v).r;
    if (uRoom.x > 0.) { if (z < .1) { z *= 10.; return -uRoom.x * uRoom.y / (uRoom.y - z * (uRoom.y - uRoom.x)); } z = (z - .1) / .9; }
    return uCity.x * uCity.y / (uCity.y - z * (uCity.y - uCity.x));
  }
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
  const lens = { depthMap: { value: main.depthTexture }, uCity: { value: new THREE.Vector4() }, uRoom: { value: new THREE.Vector4() } };

  /* how closed in each spot is, from the shape of things around it */
  const hollow = pass(
    /* glsl */ `${DEPTH} uniform vec2 px; uniform float far_;
    vec3 at(vec2 q) { float z = depthAt(q); return vec3((q * 2. - 1.) * uCity.zw * z, -z); }
    void main() {
      vec2 c = (floor(v / px) + .5) * px; // the middle of a full size pixel, or neighbours get mixed up
      float z0 = depthAt(c); color = vec4(1.); if (z0 < 0. || z0 > far_) return;
      vec3 p = at(c), r1 = at(c + vec2(px.x, 0.)), l1 = at(c - vec2(px.x, 0.)), u1 = at(c + vec2(0., px.y)), d1 = at(c - vec2(0., px.y));
      vec3 dx = abs(r1.z - p.z) < abs(p.z - l1.z) ? r1 - p : p - l1, dy = abs(u1.z - p.z) < abs(p.z - d1.z) ? u1 - p : p - d1; vec3 n = normalize(cross(dx, dy));
      float reach = clamp(.02 * z0 + .9, .9, 5.), size = reach / (z0 * uCity.w * 2.); // share of the picture's height
      size = min(size, .16); float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))), jig = fract(turn * 7.13);
      float sum = 0.; vec2 shape = vec2(px.x / px.y, 1.);
      for (int i = 0; i < 12; i++) {
        float k = (float(i) + jig) / 12., a = turn + float(i) * 2.39996; vec2 q = (floor((c + vec2(cos(a), sin(a)) * shape * size * (k * k * .95 + .03)) / px) + .5) * px;
        if (q.x < 0. || q.y < 0. || q.x > 1. || q.y > 1.) continue; float zq = depthAt(q); if (zq < 0.) continue; vec3 w = vec3((q * 2. - 1.) * uCity.zw * zq, -zq) - p; float d2 = dot(w, w);
        sum += max(0., dot(w, n) - .012 * z0 * .25 - .02) / (d2 + .02 * reach) * smoothstep(reach * reach, reach * reach * .25, d2) * reach;
      }
      float o = clamp(1. - sum * .30, .12, 1.); color = vec4(mix(o, 1., smoothstep(far_ * .5, far_, z0)));
    }`,
    { ...lens, px: { value: new THREE.Vector2() }, far_: { value: 520 } }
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
    /* glsl */ `${DEPTH} uniform sampler2D map; uniform float soft, focus;
    void main() { float z = abs(depthAt(v)); float c = soft * clamp((1. - focus / z) * 1.15, -.5, 1.); color = vec4(min(texture(map, v).rgb, vec3(30.)), c); }`,
    { ...lens, map: { value: main.texture }, soft: { value: 0 }, focus: { value: 1 } }
  );
  const defocus = pass(
    /* glsl */ `uniform sampler2D map; uniform vec2 px; uniform float size;
    void main() {
      vec4 m = texture(map, v); vec3 sum = m.rgb; float w = 1., turn = .4;
      for (int i = 1; i < 30; i++) { float r = sqrt(float(i) / 30.), a = float(i) * 2.39996 + turn; vec4 s = texture(map, v + vec2(cos(a), sin(a)) * r * size * px);
        // a sharp thing in front must not smear over what is behind it
        float k = smoothstep(r - .25, r + .05, abs(s.a)) * step(s.a, m.a + .3); sum += s.rgb * k * (1. + min(dot(s.rgb, vec3(.12)), 1.5)); w += k * (1. + min(dot(s.rgb, vec3(.12)), 1.5)); }
      color = vec4(sum / w, m.a); }`,
    { map: { value: ready.texture }, px: { value: new THREE.Vector2() }, size: { value: 8 } }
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
    /* glsl */ `${DEPTH} uniform sampler2D shadeMap;
     flat in float auto_; uniform sampler2D map, glow, softMap; uniform float exposure, time, bloom, dim, rich, soft, rain, frost, open; uniform vec2 size;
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
       vec2 q = v; float wet = 0., white = 0.; float through = soft;
       if (uRoom.x > 0. && (rain > 0. || frost > 0.)) {
         vec3 eye = uFromRoom[3].xyz, ray = mat3(uFromRoom) * vec3((v * 2. - 1.) * uRoom.zw, -1.); float t = (uPaneZ.x - eye.z) / ray.z;
         if (t > 0. && ray.z < 0.) {
           vec3 p = eye + ray * t; float z = depthAt(v); bool behind = z > 0. || -z > t;
           bool left = p.x < uPaneZ.y; float keep = left ? 1. : 1. - smoothstep(0., .04, open);
           if (behind && keep > 0. && p.x > uPane.x && p.x < uPane.y && p.y > uPane.z && p.y < uPane.w && abs(p.x - uPaneZ.y) > .03) {
             if (rain > 0.) { vec3 d = drops(p.xy, rain) * keep; q = v - d.xy * vec2(size.y / size.x, 1.) * .085 * d.z; wet = d.z; }
             if (frost > 0.) {
               vec2 e = min(p.xy - uPane.xz, uPane.yw - p.xy); e.x = min(e.x, abs(p.x - uPaneZ.y) - .03); float edge = min(e.x * 1.1, e.y); float f = n2(p.xy * 34.) * .5 + n2(p.xy * 90.) * .3 + n2(p.xy * 230.) * .2;
               white = smoothstep(.16 * frost, 0., edge + (f - .5) * .16) * keep; q += (vec2(n2(p.xy * 410.), n2(p.xy * 410. + 9.)) - .5) * .02 * white;
             }
           }
         }
       }
       vec3 c = texture(map, q).rgb; float own = texture(depthMap, v).r; if (!(uRoom.x > 0. && own < .1)) c *= texture(shadeMap, v).r;
       if (soft > 0.) { vec4 s = texture(softMap, q); c = mix(c, s.rgb, smoothstep(.05, .22, s.a) * (1. - wet)); if (white > 0.) c = mix(c, s.rgb * .8 + dot(s.rgb, vec3(.33)) * .25 + .02, white * .8); }
       c *= 1. + wet * .12;
       c = mix(c, texture(glow, v).rgb * 1.6, bloom) * exposure * auto_;
       vec2 o = (v - .5) * vec2(size.x / size.y, 1.); c *= 1. - .17 * smoothstep(.35, 1.1, length(o));
       c = agx(c * dim); c += (h(gl_FragCoord.xy + fract(time) * 61.) - .5) * .012;
       color = vec4(c, 1.); }`,
    {
      ...lens, map: { value: main.texture }, glow: { value: ups[0].texture as THREE.Texture }, softMap: { value: blur.texture }, shadeMap: { value: shade.texture },
      exposure: { value: 1 }, time: { value: 0 }, bloom: { value: 0.07 }, dim: { value: 1 }, rich: { value: 0 }, soft: { value: 0 }, rain: { value: 0 }, frost: { value: 0 }, open: { value: 0 },
      size: { value: new THREE.Vector2(1, 1) }, uFromRoom: { value: new THREE.Matrix4() },
      uPane: { value: new THREE.Vector4(pane.x0, pane.x1, pane.y0, pane.y1) }, uPaneZ: { value: new THREE.Vector2(pane.z, pane.mullion) },
      small: { value: levels[4].texture }, key: { value: 0.3 }, give: { value: 0.5 },
    },
    // like any camera, it opens up for dark scenes and closes for bright ones, but only part of the way
    `out vec2 v; flat out float auto_; uniform sampler2D small; uniform float key, give;
     void main() {
       float sum = 0., w = 0.; for (int y = 0; y < 5; y++) for (int x = 0; x < 7; x++) { vec2 q = (vec2(x, y) + .5) / vec2(7., 5.); float k = .5 + q.y * 0. + (1. - abs(q.x - .5)) * (1. - abs(q.y - .45)); vec3 c = textureLod(small, q, 0.).rgb; sum += log(max(dot(c, vec3(.2126, .7152, .0722)), 1e-4)) * k; w += k; }
       auto_ = clamp(pow(key / exp(sum / w), give), .62, 2.3); v = uv; gl_Position = vec4(position.xy, 0., 1.); }`
  );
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
      defocus.uniforms.size.value = hh / 78;
    },
    finish(s: Shot) {
      const auto = renderer.autoClear;
      renderer.autoClear = false;
      frame(s.city, lens.uCity.value);
      frame(s.room, lens.uRoom.value);
      draw(hollow, rough);
      draw(smooth, shade);
      prepare.uniforms.soft.value = s.soft;
      prepare.uniforms.focus.value = s.focus;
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
      out.uniforms.soft.value = s.soft;
      out.uniforms.rain.value = s.rain;
      out.uniforms.frost.value = s.frost;
      out.uniforms.open.value = s.open;
      out.uniforms.key.value = s.key;
      out.uniforms.give.value = s.give;
      if (s.room) (out.uniforms.uFromRoom.value as THREE.Matrix4).copy(s.room.matrixWorld);
      draw(out, null);
      renderer.autoClear = auto;
    },
    dispose() {
      [main, rough, shade, ready, blur, ...levels, ...ups, plane, hollow.material, smooth.material, prepare.material, defocus.material, down.material, up.material, out.material].forEach((x) => x.dispose());
    },
  };
}
