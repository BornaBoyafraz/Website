import * as THREE from "three";
import { ATMOSPHERE, skyTables } from "./atmosphere";
import type { Job } from "../warm";
import type { Light } from "./light";

/**
 * A picture of the whole sky, clouds and all, painted a strip at a time. Two
 * finished pictures are blended while the next one is being painted, so the
 * clouds drift without costing much in any single frame.
 *
 * Across: the compass, from north. Up: the height, closer together near the
 * horizon where there is most to see. Alpha is how much of the stars shows.
 */

/** Cloud shapes, for the sky and for the shadows they throw on the streets. */
const CLOUDS = /* glsl */ `
  uniform highp sampler3D uCloudNoise; uniform vec4 uCloud; // cover, thickness, wind x and z (km)
  float heaps(vec2 km) {
    // where clouds gather: bigger and smaller patches
    vec2 q = km + uCloud.zw; float big = textureLod(uCloudNoise, vec3(q / 31., .37), 0.).b, small_ = textureLod(uCloudNoise, vec3(q / 7.3, .71), 0.).b;
    return big * .5 + small_ * .5;
  }
  /** 0 to 1 at a point; high runs from the base of the clouds to their tops */
  float cloudAt(vec3 km, float high, float lod) {
    float c = uCloud.x, sheet = uCloud.y; vec3 q = vec3(km.x + uCloud.z, km.y * 1.3, km.z + uCloud.w);
    float where_ = mix(heaps(km.xz), .5, sheet);
    vec4 n = textureLod(uCloudNoise, q.xzy / mix(5.4, 8.5, sheet), lod);
    float body = smoothstep(0., mix(.16, .05, sheet), high) * smoothstep(1., mix(.35, .8, sheet), high + (1. - sheet) * .25 * (1. - n.r));
    float cut = 1. - clamp(c * 1.12 + (where_ - .5) * min(1.1, c * 3.2) * (1. - sheet), 0., 1.1);
    float d = clamp((n.r - cut) / max(.12, 1. - cut), 0., 1.) * body;
    if (d <= 0.) return 0.;
    float w = textureLod(uCloudNoise, q.xzy / .92 + .31, lod).g, w2 = textureLod(uCloudNoise, q.xzy / .29, lod).g;
    return clamp(d - (w * .62 + w2 * .38) * mix(.34, .14, sheet) * (1. - d), 0., 1.);
  }
`;

export const DOME = /* glsl */ `
  uniform sampler2D uDomeA, uDomeB; uniform float uDomeMix;
  vec4 dome(vec3 d, float lod) {
    float up = asin(clamp(d.y, 0., 1.)) / 1.5707963; vec2 uv = vec2(atan(d.x, -d.z) / 6.2831853, sqrt(up));
    // the seam at north would otherwise pick the blurriest level
    vec4 a = textureLod(uDomeA, uv, lod); return uDomeMix <= 0. ? a : mix(a, textureLod(uDomeB, uv, lod), uDomeMix);
  }
`;

const paint = /* glsl */ `
  ${ATMOSPHERE}
  ${CLOUDS}
  uniform vec3 uTrueSun, uMoon, uGrey, uCloudTint; uniform float uStrength, uDirect, uNightly, uGlow, uStorm, uMoonlight, uTurn;
  in vec2 v; out vec4 color;
  float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
  float lobes(float c, float g) { return (1. - g * g) / (4. * 3.14159 * pow(1. + g * g - 2. * g * c, 1.5)); }
  void main() {
    float e = v.y * v.y * 1.5707963, a = v.x * 6.2831853; vec3 d = vec3(sin(a) * cos(e), sin(e), -cos(a) * cos(e));
    vec3 left; vec3 clear = clearSky(d, uTrueSun, 1e5, left) * uStrength;
    // after sunset the sky is blue again but for a band over the sun; a few bounces are not quite enough to show it
    float late = smoothstep(.04, -.05, uTrueSun.y), toSun = .5 + .5 * dot(normalize(d.xz), normalize(uTrueSun.xz + 1e-4));
    clear = mix(clear, dot(clear, vec3(.3, .5, .2)) * mix(vec3(.60, .84, 1.55), vec3(1.12, .92, .84), exp(-d.y * 9.) * (.35 + .65 * toSun)), late * mix(.55, .92, smoothstep(.0, .35, d.y + (1. - toSun) * .2)));
    // the city's own light in the night sky
    float low = exp(-d.y * 5.5);
    clear += (vec3(.0045, .0062, .0135) + vec3(.040, .029, .025) * low) * uNightly;

    vec3 sum = vec3(0.); float through = 1., far = 0., weight = 0.;
    const float G = 6360.; float base = mix(1.15, .75, uCloud.y), top = mix(3.0, 2.3, uCloud.y);
    if (uCloud.x > .015) {
      float m = d.y; float t0 = -G * m + sqrt(G * G * m * m + 2. * G * base + base * base), t1 = -G * m + sqrt(G * G * m * m + 2. * G * top + top * top); t1 = min(t1, t0 + 22.);
      const int N = 36; float ds = (t1 - t0) / float(N), t = t0 + ds * (.25 + .5 * fract(dither(gl_FragCoord.xy) + uTurn)); float lod = clamp(log2(t0 * .035), 0., 3.);
      float c = dot(d, uTrueSun), phase = mix(lobes(c, .55), lobes(c, -.18), .45) * 4.4 + lobes(c, .88) * .55;
      vec3 sunny = passing(max(uTrueSun.y, -.02), 2.) * uStrength / 3.14159; sunny = mix(vec3(dot(sunny, vec3(.4, .45, .15))), sunny, mix(1., .55, late)) * smoothstep(-.085, .01, uTrueSun.y);
      for (int i = 0; i < N; i++) {
        if (through < .02) break;
        vec3 p = d * t; float h = sqrt(G * G + t * t + 2. * G * t * m) - G, high = (h - base) / (top - base); p.y = h;
        float n = cloudAt(p, high, lod);
        if (n > .003) {
          float shade = 0., s = .10;
          for (int k = 0; k < 4; k++) { vec3 q = p + uTrueSun * s; float hh = (q.y - base) / (top - base); if (hh > 1.) break; shade += cloudAt(q, hh, lod + float(k) * .5) * s * 1.35; s *= 2.1; }
          float dense = n * mix(5.5, 3.4, uCloud.y);
          // light gets through a cloud by bouncing about in it, so thick parts are dim and not black
          vec3 sun = sunny * uDirectIn(shade) * phase;
          vec3 sky_ = mix(uCloudTint * .62, uCloudTint * 1.25, clamp(high * 1.15, 0., 1.)) * (1. - .30 * n);
          vec3 under = vec3(.078, .060, .050) * uGlow * (1. - high * .6) * (.75 + .5 * n) + vec3(.02, .026, .04) * uMoonlight * high * (1. + 3. * lobes(dot(d, uMoon), .7));
          vec3 lit = sun + sky_ + under; float step_ = exp(-dense * ds * mix(1., 3., uCloud.y));
          sum += lit * through * (1. - step_); far += t * through * (1. - step_); weight += through * (1. - step_); through *= step_;
        }
        t += ds;
      }
      if (weight > .001) { float k = 1. - exp(-(far / weight) / 52.); sum = mix(sum, clear * weight, k); }
    }
    // a closed sheet: even light, darker and lower in the rain
    vec3 sky_ = clear * through + sum;
    float closed = smoothstep(.74, 1., uCloud.x);
    if (closed > 0.) {
      vec2 p = d.xz / (d.y + .13) * 1.6; float n = textureLod(uCloudNoise, vec3(p * .11 + uCloud.zw * .05, .2), 0.).b * .6 + textureLod(uCloudNoise, vec3(p * .37 + uCloud.zw * .08, .6), 0.).r * .28 + textureLod(uCloudNoise, vec3(p * 1.3 + uCloud.zw * .1, .4), 0.).r * .12;
      n = mix(.5, n, smoothstep(0., .22, d.y)); vec3 flat_ = uGrey * (.58 + .42 * d.y) * mix(1., .48 + 1.04 * n, .55 + .35 * uStorm);
      flat_ += vec3(.070, .058, .053) * uGlow * (.45 + .55 * low) * (.6 + .8 * n);
      sky_ = mix(sky_, flat_, closed); through *= 1. - closed;
    }
    color = vec4(max(sky_, 0.), through);
  }
`.replace("uDirectIn(shade)", "(uDirect * (exp(-shade * 2.6) * .72 + exp(-shade * .55) * .28) * (1. - .55 * exp(-shade * 9.)))");

export type Dome = ReturnType<typeof createDome>;

export function createDome(renderer: THREE.WebGLRenderer, noise: THREE.Data3DTexture, small: boolean) {
  const W = small ? 1024 : 2048;
  const H = small ? 384 : 768;
  const STRIPS = 96;
  const tables = skyTables();
  const make = () => {
    const t = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter });
    t.texture.wrapS = THREE.RepeatWrapping;
    return t;
  };
  const maps = [make(), make(), make()];
  const uniforms = {
    uPass: { value: tables.pass }, uAgain: { value: tables.again }, uCloudNoise: { value: noise }, uCloud: { value: new THREE.Vector4() },
    uTrueSun: { value: new THREE.Vector3() }, uMoon: { value: new THREE.Vector3() }, uGrey: { value: new THREE.Vector3() }, uCloudTint: { value: new THREE.Vector3() },
    uStrength: { value: 1 }, uDirect: { value: 1 }, uNightly: { value: 0 }, uGlow: { value: 0 }, uStorm: { value: 0 }, uMoonlight: { value: 0 }, uTurn: { value: 0 },
  };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false,
    vertexShader: "out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `precision highp sampler3D;\n${paint}`,
  });
  const plane = new THREE.PlaneGeometry(2, 2);
  const sceneOf = (m: THREE.Material) => {
    const mesh = new THREE.Mesh(plane, m);
    mesh.frustumCulled = false;
    const scene = new THREE.Scene();
    scene.add(mesh);
    return scene;
  };
  const scene = sceneOf(material);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  /* the sky out of focus, looked up by everything that stands in the haze */
  const soft = new THREE.WebGLRenderTarget(64, 16, { type: THREE.HalfFloatType, depthBuffer: false });
  soft.texture.wrapS = THREE.RepeatWrapping;
  const softUniforms = { uDomeA: { value: null as THREE.Texture | null }, uDomeB: { value: null as THREE.Texture | null }, uDomeMix: { value: 0 }, uFlash: { value: 0 }, uNight: { value: 0 } };
  const softMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: softUniforms, depthTest: false, depthWrite: false,
    vertexShader: "out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `${DOME} uniform float uFlash, uNight; in vec2 v; out vec4 color;
      void main() { float y = v.y * v.y, a = v.x * 6.2831853, c = sqrt(max(0., 1. - y * y)); color = vec4(dome(vec3(sin(a) * c, y, -cos(a) * c), 5.).rgb * (1. + uFlash * 5.) + vec3(.32, .36, .46) * uFlash * uNight, 1.); }`,
  });
  /* shadows of the clouds on seven kilometres of city */
  const shade = new THREE.WebGLRenderTarget(256, 256, { depthBuffer: false, format: THREE.RedFormat });
  const shadeUniforms = { uCloudNoise: uniforms.uCloudNoise, uCloud: uniforms.uCloud, uSun: { value: new THREE.Vector3(0, 1, 0) } };
  const shadeMaterial = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms: shadeUniforms, depthTest: false, depthWrite: false,
    vertexShader: "out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: `precision highp sampler3D; ${CLOUDS} uniform vec3 uSun; in vec2 v; out vec4 color;
      void main() { vec2 km = (v - .5) * 7. + uSun.xz / max(uSun.y, .12) * 1.9; float d = uCloud.x < .05 || uCloud.y > .95 ? 0. : cloudAt(vec3(km.x, 1.9, km.y), .42, 1.5); color = vec4(mix(1., exp(-d * 7.), .88 * (1. - uCloud.y))); }`,
  });
  const softScene = sceneOf(softMaterial);
  const shadeScene = sceneOf(shadeMaterial);
  const small_ = (target: THREE.WebGLRenderTarget, what: THREE.Scene) => {
    const old = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(target);
    renderer.render(what, camera);
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };
  let frame = 0;

  let strip = 0;
  let order = [0, 1, 2]; // shown, next shown, being painted
  let at = 0;
  const strips = (target: THREE.WebGLRenderTarget, from: number, count: number) => {
    const old = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    const h = H / STRIPS;
    target.scissorTest = true;
    target.scissor.set(0, from * h, W, count * h);
    target.viewport.set(0, 0, W, H);
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };
  const finish = (target: THREE.WebGLRenderTarget) => {
    // three only makes smaller copies by itself after every draw, which is far too often here
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const handle = (renderer.properties.get(target.texture) as { __webglTexture: WebGLTexture }).__webglTexture;
    renderer.state.activeTexture(gl.TEXTURE0);
    renderer.state.bindTexture(gl.TEXTURE_2D, handle);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    renderer.state.unbindTexture();
  };
  const drift = new THREE.Vector2(3, 8);
  let turnOf = false;
  return {
    get a() { return maps[order[0]].texture; },
    get b() { return maps[order[1]].texture; },
    get mix() { return strip / STRIPS; },
    jobs: [
      { scene, camera, target: maps[2] },
      { scene: shadeScene, camera, target: shade },
    ] as Job[],
    cloud: uniforms.uCloud.value,
    soft: soft.texture,
    shade: shade.texture,
    /** Refresh the two small pictures; call after update and before drawing. */
    small(flash: number, night: number, sun: THREE.Vector3) {
      softUniforms.uDomeA.value = maps[order[0]].texture;
      softUniforms.uDomeB.value = maps[order[1]].texture;
      softUniforms.uDomeMix.value = strip / STRIPS;
      softUniforms.uFlash.value = flash;
      softUniforms.uNight.value = night;
      small_(soft, softScene);
      shadeUniforms.uSun.value.copy(sun);
      if (frame++ % (small ? 12 : 6) === 0) small_(shade, shadeScene);
    },
    set(l: Light) {
      const w = l.now.weather;
      uniforms.uTrueSun.value.copy(l.sun);
      uniforms.uMoon.value.copy(l.moon);
      uniforms.uGrey.value.copy(l.grey);
      // the light that clouds gather from the rest of the sky
      uniforms.uCloudTint.value.copy(l.around[0]).addScaledVector(l.around[2], 0.5).multiplyScalar(1.05);
      uniforms.uStrength.value = l.strength;
      uniforms.uDirect.value = Math.max(l.direct, 0.25);
      uniforms.uNightly.value = l.night;
      uniforms.uGlow.value = l.lamps * l.night;
      uniforms.uStorm.value = Math.max(w.rain, w.thunder ? 1 : 0);
      uniforms.uMoonlight.value = l.moonLit;
      uniforms.uCloud.value.x = w.cloud;
      uniforms.uCloud.value.y = THREE.MathUtils.smoothstep(w.cloud, 0.55, 0.9);
      const a = THREE.MathUtils.degToRad(w.from + 16.6);
      drift.set(Math.sin(a), -Math.cos(a)).multiplyScalar(Math.max(2, w.wind * 1.8) / 1000);
    },
    /** Paint everything at once: at the start, and when the light has jumped. */
    all() {
      for (const i of [0, 1]) {
        uniforms.uTurn.value = i * 0.5;
        strips(maps[order[i]], 0, STRIPS);
        finish(maps[order[i]]);
      }
      strip = 0;
    },
    update(dt: number) {
      at += dt;
      const cloud = uniforms.uCloud.value;
      cloud.z += drift.x * dt;
      cloud.w += drift.y * dt;
      // (clouds take minutes to change: a phone paints a strip at every second picture)
      if (dt <= 0 || (small && (turnOf = !turnOf))) return;
      strips(maps[order[2]], strip, 1);
      if (++strip < STRIPS) return;
      strip = 0;
      finish(maps[order[2]]);
      uniforms.uTurn.value = (uniforms.uTurn.value + 0.5) % 1; // two neighbours together are smoother than one
      order = [order[1], order[2], order[0]];
    },
    dispose() {
      [...maps, soft, shade, material, softMaterial, shadeMaterial, plane, tables.pass, tables.again].forEach((x) => x.dispose());
    },
  };
}
