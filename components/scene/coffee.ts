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

/** Steam: thin sheets that rise, curl and thin out, always facing the viewer. */
type Lights = { value: THREE.Vector3[] };
type Beam = { value: THREE.Color };

export function steamMaterial(lights: Lights, beam: Beam) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uSeed: { value: 0 }, uPuff: { value: 0 }, uLights: lights, uBeam: beam },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        // turn around the vertical axis towards the camera
        vec3 base = (modelMatrix * vec4(0., 0., 0., 1.)).xyz;
        vec3 side = normalize(cross(vec3(0., 1., 0.), cameraPosition - base));
        vec3 w = base + side * position.x + vec3(0., position.y, 0.);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */ `
      ${noise}
      varying vec2 vUv; uniform float uTime, uSeed, uPuff; uniform vec3 uLights[4], uBeam;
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
        a *= smoothstep(0., .07, y) * pow(1. - y, 1.35) * smoothstep(1., .55, abs(x));
        a *= .55 + .45 * noise(vec2(t * .35, uSeed));
        vec3 light = uLights[0] * .55 + uBeam * .55 + vec3(.85, .55, .3) * uLights[2].x + uLights[3] * .05;
        gl_FragColor = vec4(light, clamp(a * (.34 + uPuff * .4), 0., .6));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

/** Coffee just off the boil: turning crema and bubbles that rise and burst. */
export function coffeeMaterial(lights: Lights, beam: Beam) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uLights: lights, uBeam: beam },
    vertexShader: /* glsl */ `
      varying vec2 vP; varying vec3 vW;
      void main() { vP = (uv - .5) * 2.; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${noise}
      varying vec2 vP; varying vec3 vW; uniform float uTime; uniform vec3 uLights[4], uBeam;
      void main() {
        float r = length(vP), t = uTime;
        float turn = t * .22 * (1.2 - r) + r * 2.2; mat2 m = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
        vec2 p = m * vP;
        float crema = smoothstep(.42, .72, fbm(p * 3.2 + fbm(p * 5. + t * .05) * 1.6) + smoothstep(.62, 1., r) * .42);
        vec3 c = mix(vec3(.030, .010, .004), vec3(.30, .135, .045), crema * .85);
        // bubbles
        float rim = 0., glint = 0.;
        for (int k = 0; k < 2; k++) {
          float s = 9. + float(k) * 8.; vec2 g = vP * s, i = floor(g);
          for (int dy = -1; dy <= 1; dy++) for (int dx = -1; dx <= 1; dx++) {
            vec2 q = i + vec2(dx, dy); float h = hash(q + float(k) * 31.), life = fract(t * (.16 + h * .3) + h * 7.);
            vec2 at = q + .5 + (vec2(hash(q + 3.1), hash(q + 8.7)) - .5) * .7;
            float edge = length(at / s); if (edge > .95 || h > .16 + smoothstep(.5, .9, edge) * .34) continue;
            float size = (.16 + .28 * h) * smoothstep(0., .3, life) * step(life, .94); vec2 d = g - at; float l = length(d) / max(size, .001);
            rim += smoothstep(.25, 0., abs(l - .86)) * step(.02, size); glint += smoothstep(.3, 0., length(d / max(size, .001) - vec2(-.35, .38))) * step(.02, size);
          }
        }
        c += vec3(.32, .19, .09) * min(rim, 1.) * .5;
        vec3 light = uLights[0] * .50 + uLights[1] * .25 + vec3(1.2, .78, .42) * uLights[2].x * .7;
        vec3 v = normalize(cameraPosition - vW); float f = .03 + .5 * pow(1. - max(v.y, 0.), 4.);
        vec3 sky = uLights[0] * .45 + vec3(.25, .14, .07) * uLights[2].x;
        float shade = smoothstep(1.06, .78, r) * .55 + .45;
        c = c * light * shade + sky * f * (.6 + .4 * noise(vP * 4. + t * .6)) + light * glint * .45;
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}
