import * as THREE from "three";
import { DOME, type Dome } from "../sky/dome";
import type { Light } from "../sky/light";

/** Everything the whole city shares: sky, sun, haze, shadows, weather, street glow. */

const u = <T>(value: T) => ({ value });
export type AirUniforms = ReturnType<typeof airUniforms>;

export function airUniforms() {
  return {
    uTime: u(0),
    uDomeA: u<THREE.Texture | null>(null),
    uDomeB: u<THREE.Texture | null>(null),
    uDomeMix: u(0),
    uCloudNoise: u<THREE.Data3DTexture | null>(null),
    uAir: u<THREE.Texture | null>(null), // the sky very softly, for haze and dull reflections
    uCloudShade: u<THREE.Texture | null>(null), // shadows of the clouds on the city
    uCloud: u(new THREE.Vector4(0.3, 0, 0, 0)),
    uTrueSun: u(new THREE.Vector3(0, 1, 0)),
    uSun: u(new THREE.Vector3(0, 1, 0)), // the light that throws shadows: sun or moon
    uSunLight: u(new THREE.Color(1, 1, 1)),
    uAround: u([0, 1, 2, 3].map(() => new THREE.Vector3())),
    uNight: u(0), // 0 day, 1 night sky
    uLamps: u(0), // street and window lights
    uLate: u(0), // how many have gone to bed
    uHaze: u(1 / 26000),
    uFog: u(0),
    uWet: u(0),
    uRain: u(0),
    uLying: u(0), // snow on the ground
    uFlash: u(0), // lightning
    uWind: u(new THREE.Vector2(1, 0)),
    uSeen: u<THREE.Data3DTexture | null>(null),
    uNoise: u<THREE.Texture | null>(null), // phones only: see chooseNoise
    uShadowA: u<THREE.Texture | null>(null),
    uShadowB: u<THREE.Texture | null>(null),
    uShadowAm: u(new THREE.Matrix4()),
    uShadowBm: u(new THREE.Matrix4()),
    uShadowT: u(new THREE.Vector2(0.15, 1.5)), // metres per texel, near and far
    // the four neon signs nearest to the camera
    uNeonAt: u(Array.from({ length: 4 }, () => new THREE.Vector3(0, -500, 0))),
    uNeon: u(Array.from({ length: 4 }, () => new THREE.Vector3())),
    // the doorway being visited: where (world x, z), and the way in. Far away: none is
    uWayIn: u(new THREE.Vector4(1e6, 1e6, 0, 1)),
    // every project's door (world x, z): the shop it stands before gives up its sign
    uDoors: u(Array.from({ length: 32 }, () => new THREE.Vector2(1e6, 1e6))),
  };
}

/** Hand the light of the moment to the shaders. */
export function setAir(air: AirUniforms, l: Light, dome: Dome) {
  const w = l.now.weather;
  air.uTrueSun.value.copy(l.sun);
  air.uSun.value.copy(l.key);
  // a light below the horizon throws no shadows, but the maps still need a direction
  if (air.uSun.value.y < 0.02) air.uSun.value.setY(0.02).normalize();
  air.uSunLight.value.copy(l.keyColor);
  l.around.forEach((v, i) => air.uAround.value[i].copy(v));
  air.uNight.value = l.night;
  air.uLamps.value = l.lamps;
  const h = l.now.hours;
  air.uLate.value = h > 12 ? THREE.MathUtils.smoothstep(h, 21.5, 25) : 1 - THREE.MathUtils.smoothstep(h, 4.8, 7);
  air.uHaze.value = l.haze;
  air.uFog.value = w.fog;
  air.uWet.value = w.wet;
  air.uRain.value = w.rain;
  air.uLying.value = w.lying;
  const a = THREE.MathUtils.degToRad(w.from + 16.6 + 180);
  air.uWind.value.set(Math.sin(a), -Math.cos(a)).multiplyScalar(Math.min(1.6, 0.25 + w.wind / 8));
  air.uCloud.value.copy(dome.cloud);
}

/* The unevenness of everything (stains, gravel, lawns) is numbers drawn by lot at the corners of a grid, smoothly joined.
   Working them out takes a dozen sums a corner, and a street takes forty such patches a dot: a phone looks them up in a
   small picture of them instead. `#include` is filled in when the shader is translated, so one text serves both. */
const CHUNKS = THREE.ShaderChunk as unknown as Record<string, string>;
const WORKED_OUT = /* glsl */ `
float noise2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash2(i), hash2(i + vec2(1, 0)), f.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), f.x), f.y); }
`;
const LOTS = 128;
const LOOKED_UP = /* glsl */ `
uniform sampler2D uNoise;
float noise2(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return textureLod(uNoise, (i + f + .5) / ${LOTS}., 0.).r; }
`;
CHUNKS.city_noise = WORKED_OUT;
/* What a window pane shows: the sky, and the towers opposite. A phone only works out the one that shows there. */
const PANES = {
  all: ["vec3 s = sky(vec3(r.x, abs(r.y) + .01, r.z), 2.);", ""],
  one: ["vec3 s;", "if (there < 1.) { s = sky(vec3(r.x, abs(r.y) + .01, r.z), 2.); if (there <= 0.) return s; } else s = uAround[0];"],
};
[CHUNKS.city_mirror_sky, CHUNKS.city_mirror_towers] = PANES.all;

/** Call before any of the city's shaders is translated. Returns the picture to throw away at the end, if there is one. */
export function chooseNoise(air: AirUniforms, small: boolean) {
  CHUNKS.city_noise = small ? LOOKED_UP : WORKED_OUT;
  [CHUNKS.city_mirror_sky, CHUNKS.city_mirror_towers] = small ? PANES.one : PANES.all;
  if (!small) return null;
  const lots = new Uint16Array(LOTS * LOTS);
  for (let i = 0, a = 9; i < lots.length; i++) {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    lots[i] = THREE.DataUtils.toHalfFloat(a / 4294967296);
  }
  const t = new THREE.DataTexture(lots, LOTS, LOTS, THREE.RedFormat, THREE.HalfFloatType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  air.uNoise.value = t;
  return t;
}

/** What every surface needs. World axes: x east, y up, z south. Kept short: each shader carries its own copy. */
export const AIR = /* glsl */ `
precision highp sampler3D;
precision highp sampler2DShadow;
uniform float uTime, uNight, uLamps, uLate, uHaze, uFog, uWet, uRain, uLying, uFlash;
uniform vec3 uSun, uTrueSun, uSunLight, uAround[4];
uniform vec4 uCloud;
uniform sampler3D uSeen;
uniform sampler2D uAir, uCloudShade;
uniform sampler2DShadow uShadowA, uShadowB;
uniform mat4 uShadowAm, uShadowBm;
uniform vec2 uShadowT, uWind;
uniform vec3 uNeonAt[4], uNeon[4];

float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash2(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
#include <city_noise>
float fbm2(vec2 p) { return noise2(p) * .55 + noise2(p * 2.03 + 11.) * .29 + noise2(p * 4.6 + 37.) * .16; }

/** The sky out of focus. */
vec3 softSky(vec3 d) { return texture(uAir, vec2(atan(d.x, -d.z) / 6.2831853, sqrt(clamp(d.y, 0., 1.)))).rgb; }
/** Light of the open sky on a white surface facing n. */
vec3 around(vec3 n) { return max(uAround[0] + uAround[1] * n.x + uAround[2] * n.y + uAround[3] * n.z, 0.) * (1. + uFlash * 5.) + vec3(.20, .23, .30) * uFlash * uNight; }
/** Share of the sky that can be seen from here. */
float skySeen(vec3 p) {
  float k = (log(1. + max(p.y, 1.) / 12.) - .08) * 2.6;
  vec3 q = vec3((p.x + 2100.) / 4400., (-p.z + 1200.) / 3500., (k + .5) / 8.);
  return k > 7. || any(greaterThan(abs(q.xy - .5), vec2(.5))) ? 1. : texture(uSeen, q).r;
}
/** Share of the sun or the moon that gets through to here. */
float sunlight(vec3 p, vec3 n) {
  if (uSunLight.r + uSunLight.b < .004) return 0.;
  float slope = 1. - abs(dot(n, uSun)), shade = texture(uCloudShade, (p.xz - uSun.xz / max(uSun.y, .12) * p.y) / 7000. + .5).r;
  float angle = hash2(gl_FragCoord.xy * .731) * 6.283; vec2 r = vec2(cos(angle), sin(angle)); vec3 s = (uShadowAm * vec4(p + n * uShadowT.x * (1.2 + 3.2 * slope), 1.)).xyz * .5 + .5;
  if (max(abs(s.x - .5), abs(s.y - .5)) < .485 && s.z < 1.) {
    r *= 1.2 / float(textureSize(uShadowA, 0).x); s.z -= .0002 + uShadowT.x * .0013;
    return shade * .25 * (texture(uShadowA, s + vec3(r, 0.)) + texture(uShadowA, s - vec3(r, 0.)) + texture(uShadowA, s + vec3(-r.y, r.x, 0.) * .6) + texture(uShadowA, s + vec3(r.y, -r.x, 0.) * .6));
  }
  s = (uShadowBm * vec4(p + n * uShadowT.y * (1. + 2. * slope), 1.)).xyz * .5 + .5; if (any(greaterThan(abs(s - .5), vec3(.5)))) return shade;
  r *= .8 / float(textureSize(uShadowB, 0).x); s.z -= .0006; return shade * .5 * (texture(uShadowB, s + vec3(r, 0.)) + texture(uShadowB, s - vec3(r, 0.)));
}
/** Light from everywhere but the sun itself, as the radiance a white surface would have. */
vec3 skylight(vec3 p, vec3 n, float seen) {
  // what the streets and walls around send on
  vec3 floor_ = (around(vec3(0., 1., 0.)) * .5 * seen + uSunLight * max(uSun.y, 0.) * .30 * (.3 + .7 * seen)) * mix(.20, .62, uLying);
  vec3 c = around(n) * seen + floor_ * (.62 - .5 * n.y) + (uAround[0] * .34 + uSunLight * .020) * (1. - seen);
  // street light: mostly in pools, a little everywhere; and the neon signs
  c += vec3(1., .74, .50) * uLamps * .085 * exp(-max(p.y, 0.) / 14.) * (1.2 - .55 * seen);
  if (uLamps > .3 && p.y < 60.) { vec3 sum = vec3(0.); for (int i = 0; i < 4; i++) { vec3 v = uNeonAt[i] - p; float q = dot(v, v); sum += uNeon[i] * (.25 + .75 * max(dot(n, v) / sqrt(q + 1.), 0.)) / (q + 24.); } c += sum * 13.2 * uLamps; }
  return c;
}
vec3 daylight(vec3 p, vec3 n, float seen, out float lit) {
  float nl = max(dot(n, uSun), 0.); lit = nl > 0. ? sunlight(p, n) : 0.; return skylight(p, n, seen) + uSunLight * nl * lit;
}
vec3 haze(vec3 c, vec3 p) {
  vec3 v = p - cameraPosition; float l = length(v); vec3 d = v / l;
  // fog lies low, clean air reaches high
  float tall = mix(620., 150., uFog), dy = v.y / tall; float k = exp(-max(cameraPosition.y, 0.) / tall) * (abs(dy) > .001 ? (1. - exp(-dy)) / dy : 1.);
  vec3 a = 1. - exp(-l * uHaze * k * mix(vec3(.72, 1., 1.5), vec3(1.), clamp(uFog * 2. + uCloud.y, 0., 1.)));
  return mix(c, softSky(vec3(d.x, max(d.y, .05), d.z)) + vec3(1., .66, .40) * uLamps * uFog * .10, a);
}
/** Snow that settles on what faces up. */
vec3 snowed(vec3 a, vec3 p, vec3 n, float most) {
  if (uLying < .01) return a;
  float k = smoothstep(.35, .85, n.y + (noise2(p.xz * 1.7) - .5) * .35) * smoothstep(1. - uLying * 1.05, 1.25 - uLying * .9, .35 + .65 * noise2(p.xz * .35)) * most;
  return mix(a, vec3(.80, .82, .86), k);
}
`;

/** For the few surfaces that show a sharp picture of the sky or the city. */
export const MIRROR = /* glsl */ `
${DOME}
vec3 sky(vec3 d, float lod) { return dome(d, lod).rgb * (1. + uFlash * 5.) + vec3(.32, .36, .46) * uFlash * uNight; }
/** Towers standing around, as a window pane would show them; sharp 0 leaves only their shapes. */
vec3 mirrored(vec3 p, vec3 r, float seen, float sharp) {
  #include <city_mirror_sky>
  float az = atan(r.x, -r.z) * 9.5 + p.x * .004 - p.z * .003; float k = floor(az), f = fract(az), h = hash1(k + 3.);
  float top = ((1. - seen) * 1.25 + .05) * (.35 + .9 * h), up = r.y / max(length(r.xz), .05), blur = mix(.22, .02, sharp);
  sharp *= smoothstep(420., 60., distance(p, cameraPosition)); float there = smoothstep(top + blur, top - blur, up);
  #include <city_mirror_towers>
  vec3 wall = mix(vec3(.30, .27, .25), vec3(.16, .19, .23), hash1(k * 7.1)) * mix(.95, .6 + .8 * hash1(k * 3.3), sharp);
  vec2 g = vec2(f * (4. + 5. * h), up * 34.), e = smoothstep(vec2(.12, .16), vec2(.24, .34), fract(g)) * smoothstep(vec2(.9, .92), vec2(.78, .78), fract(g)); float pane = mix(.42, e.x * e.y, sharp);
  vec3 fromSky = uAround[0] * (.55 + .45 * seen) + uSunLight * .08 * max(0., dot(normalize(vec3(-r.x, .2, -r.z)), uSun));
  vec3 town = wall * fromSky * mix(1., .80, pane) + s * .035 * pane + vec3(1., .74, .46) * uLamps * (.022 + .045 * pane * mix(.4, step(.78, hash2(floor(g) + k * 17.)), sharp));
  return mix(s, town, there);
}
`;
/** A quick stand-in for rough or curved things: soft sky above, dim street below. */
export const SHEEN = /* glsl */ `
vec3 sheen(vec3 r, float seen) { float edge = (1. - seen) * .7; return mix(uAround[0] * .26 + vec3(1., .74, .46) * uLamps * .03, softSky(vec3(r.x, abs(r.y), r.z)), smoothstep(edge - .18, edge + .22, r.y + .02)); }
`;
