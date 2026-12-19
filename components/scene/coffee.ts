import * as THREE from "three";

const noise = /* glsl */ `
  float hash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
  }
  float fbm(vec2 p) { float a = .5, s = 0.; for (int i = 0; i < 4; i++) { s += a * noise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
`;

/** The watch's face: indices and hands at the visitor's own time, under a crystal. */
export function dialMaterial(lights: Lights, beam: Beam) {
  return new THREE.ShaderMaterial({
    uniforms: { uHours: { value: 0 }, uLume: { value: 0 }, uLights: lights, uBeam: beam },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vW;
      void main() { vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv; varying vec3 vW; uniform float uHours, uLume; uniform vec3 uLights[4], uBeam;
      const float PI = 3.14159265;
      /** Inside a hand pointing at angle a (clockwise from twelve), from -tail to len, w wide at the root. */
      float hand(vec2 p, float a, float tail, float len, float w, float aa) {
        vec2 q = vec2(p.x * cos(a) - p.y * sin(a), p.x * sin(a) + p.y * cos(a));
        float half_ = w * mix(1., .45, clamp(q.y / len, 0., 1.));
        return smoothstep(half_ + aa, half_ - aa, abs(q.x)) * smoothstep(-tail - aa, -tail + aa, q.y) * smoothstep(len + aa, len - aa, q.y);
      }
      void main() {
        vec2 p = (vUv - .5) * 2.; float r = length(p), a = atan(p.x, p.y), aa = fwidth(r) * .9;
        vec3 face = mix(vec3(.010, .016, .030), vec3(.024, .036, .060), smoothstep(1., 0., r)); // a sunburst would be too much this small
        float k = floor(a / (PI / 6.) + .5), d = abs(a - k * PI / 6.) * r, big = mod(k, 3.) == 0. ? 1. : 0.;
        float marks = smoothstep(.035 + .025 * big + aa, .035 + .025 * big - aa, d) * smoothstep(.70 - .08 * big - aa, .70 - .08 * big + aa, r) * smoothstep(.90 + aa, .90 - aa, r);
        float h = mod(uHours, 12.), m = fract(uHours) * 60., s = floor(fract(uHours * 60.) * 60.);
        float hourHand = hand(p, h / 12. * 2. * PI, .14, .50, .060, aa), minuteHand = hand(p, m / 60. * 2. * PI, .16, .80, .045, aa);
        float second = hand(p, s / 60. * 2. * PI, .24, .86, .012, aa), pin = smoothstep(.07 + aa, .07 - aa, r);
        vec3 c = face; c = mix(c, vec3(.82), marks); c = mix(c, vec3(.88), max(hourHand, minuteHand)); c = mix(c, vec3(.75, .12, .06), max(second, pin));
        vec3 light = uLights[0] * .42 + uLights[2] * vec3(1.15, .80, .52) * .9 + uBeam * .35 + uLights[3] * .08;
        vec3 col = c * light + vec3(.25, .9, .55) * (marks + max(hourHand, minuteHand) * .8) * uLume * .03;
        // the crystal mirrors the room and the window
        vec3 v = normalize(cameraPosition - vW); float f = .04 + .96 * pow(1. - max(v.y, 0.), 5.);
        col = mix(col, uLights[0] * .55 + uLights[2] * vec3(.9, .65, .4) * .25, f * .75);
        gl_FragColor = vec4(col, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

type Lights = { value: THREE.Vector3[] };
type Beam = { value: THREE.Color };

/** How many places along its height the steam remembers where it left the coffee, and how strongly */
const TRAIL = 8;

/** Steam: thin sheets that rise, curl and thin out, always facing the viewer. Each height shows what left the
 * coffee a moment ago (`uTrail`), so it trails behind a mug that moves, thins out when the mug is taken away and
 * builds up from the coffee again when it is back. */
export function steamMaterial(lights: Lights, beam: Beam) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uSeed: { value: 0 }, uPuff: { value: 0 }, uTrail: { value: Array.from({ length: TRAIL }, () => new THREE.Vector4()) }, uLights: lights, uBeam: beam },
    vertexShader: /* glsl */ `
      varying vec2 vUv; varying float vStrength; uniform vec4 uTrail[${TRAIL}]; uniform float uSeed;
      void main() {
        vUv = uv;
        float k = uv.y * ${(TRAIL - 1).toFixed(1)}; int i = int(min(k, ${(TRAIL - 2).toFixed(1)}));
        vec4 from = mix(uTrail[i], uTrail[i + 1], k - float(i)); vStrength = from.w;
        // turn around the vertical axis towards the camera
        vec3 base = from.xyz + vec3(0., 0., uSeed > 0. ? .01 : -.01);
        vec3 side = normalize(cross(vec3(0., 1., 0.), cameraPosition - base));
        vec3 w = base + side * position.x + vec3(0., position.y, 0.);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${noise}
      varying vec2 vUv; varying float vStrength; uniform float uTime, uSeed, uPuff; uniform vec3 uLights[4], uBeam;
      float strand(float x, float y, float t, float s) {
        float rise = y * 2.1 - t * .42;
        float bend = (noise(vec2(rise + s, s * 3.1)) - .5) * (.10 + y * .62) + (noise(vec2(rise * 2.3 - s, s)) - .5) * y * .34;
        float d = (x - (s - 1.) * .13 * (1. - y * .4) - bend) / (.045 + y * .13);
        // a curled sheet is bright along one edge and soft behind it
        float sheet = exp(-d * d * 2.4) * .55 + exp(-pow(d - .55, 2.) * 16.) * .8;
        return sheet * (.35 + .9 * fbm(vec2(x * 7. + bend * 6., y * 5. - t * .8 + s * 9.)));
      }
      void main() {
        float y = vUv.y, x = (vUv.x - .5) * 2., t = uTime + uSeed;
        float a = 0.;
        for (int i = 0; i < 3; i++) a += strand(x, y, t * (1. + float(i) * .07), float(i) + uSeed * .13);
        // (it gathers out of nothing just over the coffee, sooner here and later there)
        a *= smoothstep(0., .20, y - .06 * noise(vec2(x * 7. + uSeed, t * .5))) * pow(1. - y, 1.35) * smoothstep(1., .55, abs(x));
        a *= .55 + .45 * noise(vec2(t * .35, uSeed));
        vec3 light = uLights[0] * .55 + uBeam * .55 + vec3(.85, .55, .3) * uLights[2].x + uLights[3] * .05;
        gl_FragColor = vec4(light, clamp(a * (.31 + uPuff * .4), 0., .55) * vStrength);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Moves the steam on: `at` is the coffee's surface, `hot` (0 to 1) how strongly it steams now. */
export function steamTrail(material: THREE.ShaderMaterial) {
  const trail = material.uniforms.uTrail.value as THREE.Vector4[];
  const now = new THREE.Vector4();
  let fresh = true;
  /** Pictures in a row with the clock standing still: someone who asked for less motion */
  let still = 0;
  return (at: THREE.Vector3, hot: number, dt: number) => {
    const base = trail[0];
    // the first time, or put down somewhere else altogether: nothing to trail from
    const jumped = !fresh && Math.hypot(base.x - at.x, base.y - at.y, base.z - at.z) > 0.6;
    still = dt > 0 ? 0 : still + 1;
    if (fresh || jumped || still > 2) {
      for (const p of trail) p.set(at.x, at.y, at.z, jumped ? 0 : hot);
      fresh = false;
    }
    if (dt > 0) {
      // each height takes over from the one below it; it all passes in about half a second
      const follow = 1 - Math.exp(-dt / 0.075);
      for (let i = trail.length - 1; i > 0; i--) trail[i].lerp(now.copy(trail[i - 1]), follow);
      // what is in the air already stays about where it is when the mug goes; it stops rising off the coffee almost
      // at once, and takes a little longer to gather again
      const drag = hot > 0 ? 1 : 1 - Math.exp(-dt / 1.5);
      base.set(base.x + (at.x - base.x) * drag, base.y + (at.y - base.y) * drag, base.z + (at.z - base.z) * drag, base.w + (hot - base.w) * (1 - Math.exp(-dt / (hot > base.w ? 0.3 : 0.09))));
    }
    return Math.max(...trail.map((p) => p.w)) > 0.004;
  };
}

/** What the coffee's surface needs to know of the room and the mug round it. */
export type Surroundings = {
  /** The window's opening: left, right, bottom, top; then its plane and the bar that divides it */
  uWindow: { value: THREE.Vector4 };
  uPlane: { value: THREE.Vector2 };
  /** The desk lamp's bulb */
  uBulb: { value: THREE.Vector3 };
  /** From the room into the mug's own frame, its foot at the origin */
  uCup: { value: THREE.Matrix4 };
  /** The middle of the surface */
  uMiddle: { value: THREE.Vector3 };
  uInKitchen: { value: number };
  uKitchenLight: { value: THREE.Vector3 };
};

/** Black coffee: almost no colour of its own, so what shows is what it mirrors. Each ray off the surface is
 * followed to the mug's own wall, the window or the dark room. */
export function coffeeMaterial(lights: Lights, around: Surroundings) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uLights: lights, ...around },
    vertexShader: /* glsl */ `
      varying vec2 vP; varying vec3 vW;
      void main() { vP = (uv - .5) * 2.; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${noise}
      varying vec2 vP; varying vec3 vW; uniform float uTime, uInKitchen; uniform vec3 uLights[4], uBulb, uMiddle, uKitchenLight; uniform vec4 uWindow; uniform vec2 uPlane; uniform mat4 uCup;
      void main() {
        float r = length(vP); vec2 out_ = vW.xz - uMiddle.xz; vec2 away = out_ / max(length(out_), 1e-5);
        // barely moving: a slow swell and, finer, the last of a tremble
        vec2 q = out_ * 70., s = out_ * 190. + 7.; float t = uTime;
        vec2 wave = vec2(noise(q + vec2(t * .31, 0.)) - noise(q + vec2(t * .31, 5.)), noise(q.yx + vec2(9., t * .27)) - noise(q.yx + vec2(14., t * .27))) * .034
          + vec2(noise(s + t * .5) - .5, noise(s.yx - t * .43 + 3.) - .5) * .014;
        // at the mug's wall it climbs a little
        float climb = smoothstep(.90, 1., r); wave -= away * climb * climb * .75;
        vec3 n = normalize(vec3(wave.x, 1., wave.y)), v = normalize(cameraPosition - vW), ray = reflect(-v, n); ray.y = abs(ray.y) + .001; ray = normalize(ray);
        float f = .02 + .98 * pow(1. - clamp(dot(v, n), 0., 1.), 5.);

        vec3 room = uLights[0] * .030 + uLights[1] * .020 + vec3(1.2, .78, .42) * uLights[2].x * .035;
        vec3 clay = vec3(.80, .77, .71) * mix(uLights[0] * .075 + uLights[1] * .05 + vec3(1.2, .78, .42) * uLights[2].x * .10, uKitchenLight * .25, uInKitchen);
        vec3 seen = mix(room, uKitchenLight * .16, uInKitchen);
        // the window, with the bar between its panes: brightest where it shows the sky
        float far = (uPlane.x - vW.z) / min(ray.z, -1e-3); vec2 hit = vW.xy + ray.xy * far; float soft = .05 + .02 * far;
        vec2 in_ = smoothstep(uWindow.xz - soft, uWindow.xz + soft, hit) * smoothstep(uWindow.yw + soft, uWindow.yw - soft, hit);
        float pane = in_.x * in_.y * smoothstep(.02, .02 + soft, abs(hit.x - uPlane.y)) * step(ray.z, 0.) * (1. - uInKitchen);
        seen = mix(seen, uLights[0] * mix(.13, .42, smoothstep(.02, .16, ray.y)) * (.80 + .4 * noise(hit * 2.3 + 11.)), pane);
        // the lamp's bulb, and the lights over the worktop
        seen += vec3(1.2, .78, .42) * uLights[2].x * 9. * pow(max(dot(ray, normalize(uBulb - vW)), 0.), 220.) * (1. - uInKitchen);
        seen += uKitchenLight * 3. * uInKitchen * (pow(max(dot(ray, normalize(vec3(1.4, 2.69, 5.4) - vW)), 0.), 60.) + pow(max(dot(ray, normalize(vec3(.9, 2.05, 6.6) - vW)), 0.), 300.) * 2.);
        // the mug's own wall stands in the way of what comes in low
        vec3 p = (uCup * vec4(vW, 1.)).xyz, d = mat3(uCup) * ray; float a = dot(d.xz, d.xz), b = dot(p.xz, d.xz), c = dot(p.xz, p.xz) - .0366 * .0366;
        float top = p.y + d.y * (-b + sqrt(max(b * b - a * c, 0.))) / max(a, 1e-5);
        seen = mix(clay * mix(.55, 1., smoothstep(.07, .092, top)), seen, smoothstep(.0895, .0925, top));

        // the coffee itself: nearly black, a warm brown only where it is thin, up against the wall
        vec3 light = mix(uLights[0] * .40 + uLights[1] * .25 + vec3(1.2, .78, .42) * uLights[2].x * .6, uKitchenLight, uInKitchen);
        vec3 body = mix(vec3(.0022, .0010, .0006), vec3(.017, .0075, .003), smoothstep(.94, 1., r));
        gl_FragColor = vec4(body * light + seen * f, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
