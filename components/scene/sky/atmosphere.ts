import * as THREE from "three";

/**
 * How the Earth's air scatters sunlight. The same sums are done here for the
 * light in the streets and in the shader for the picture of the sky.
 * After Sébastien Hillaire, "A Scalable and Production Ready Sky and
 * Atmosphere Rendering Technique" (2020). Distances are kilometres.
 */

const GROUND = 6360;
const TOP = 6460;
const RAY = [5.802e-3, 13.558e-3, 33.1e-3];
const MIE = 3.996e-3;
const MIE_OUT = 4.44e-3;
const OZONE = [0.65e-3, 1.881e-3, 0.085e-3];

type RGB = [number, number, number];
export const W = 128;
export const H = 32;
const MS_W = 32;
const MS_H = 8;

const thin = (h: number): RGB => [Math.exp(-h / 8), Math.exp(-h / 1.2), Math.max(0, 1 - Math.abs(h - 25) / 15)];

/** Distance to a shell of radius `r` from height `h`, looking up by `mu`. Negative if it is missed. */
function reach(h: number, mu: number, r: number) {
  const a = GROUND + h;
  const d = a * a * (mu * mu - 1) + r * r;
  if (d < 0) return -1;
  const s = Math.sqrt(d);
  return r > a ? -a * mu + s : -a * mu - s;
}

/** Share of sunlight left after coming in from space. */
function passing(h: number, mu: number): RGB {
  if (mu < 0 && reach(h, mu, GROUND) > 0) return [0, 0, 0];
  const far = reach(h, mu, TOP);
  const n = 40;
  const sum = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    // smaller steps where the air is thick
    const a = (i / n) ** 1.6 * far;
    const b = ((i + 1) / n) ** 1.6 * far;
    const t = (a + b) / 2;
    const g = GROUND + h;
    const d = thin(Math.sqrt(g * g + t * t + 2 * g * t * mu) - GROUND);
    for (let c = 0; c < 3; c++) sum[c] += (RAY[c] * d[0] + MIE_OUT * d[1] + OZONE[c] * d[2]) * (b - a);
  }
  return sum.map((v) => Math.exp(-v)) as RGB;
}

const LOW = 0.25;
const toU = (mu: number) => (mu >= 0 ? 0.5 + 0.5 * Math.sqrt(mu) : 0.5 - 0.5 * Math.sqrt(Math.min(1, -mu / LOW)));
const toMu = (u: number) => (u >= 0.5 ? ((u - 0.5) * 2) ** 2 : -LOW * ((0.5 - u) * 2) ** 2);

let tables: { pass: Float32Array; again: Float32Array } | null = null;

function look(table: Float32Array, w: number, h: number, u: number, v: number): RGB {
  const x = Math.min(w - 1, Math.max(0, u * w - 0.5));
  const y = Math.min(h - 1, Math.max(0, v * h - 0.5));
  const x0 = Math.min(w - 2, Math.floor(x));
  const y0 = Math.min(h - 2, Math.floor(y));
  const a = x - x0;
  const b = y - y0;
  const at = (i: number, j: number, c: number) => table[(j * w + i) * 4 + c];
  const out: RGB = [0, 0, 0];
  for (let c = 0; c < 3; c++)
    out[c] = (at(x0, y0, c) * (1 - a) + at(x0 + 1, y0, c) * a) * (1 - b) + (at(x0, y0 + 1, c) * (1 - a) + at(x0 + 1, y0 + 1, c) * a) * b;
  return out;
}

function build() {
  const pass = new Float32Array(W * H * 4);
  for (let j = 0; j < H; j++)
    for (let i = 0; i < W; i++) {
      const t = passing(((j + 0.5) / H) ** 2 * 100, toMu((i + 0.5) / W));
      pass.set([...t, 1], (j * W + i) * 4);
    }
  /* light that has bounced about more than once, taken to come from all sides alike */
  const again = new Float32Array(MS_W * MS_H * 4);
  const rings = 8;
  for (let j = 0; j < MS_H; j++)
    for (let i = 0; i < MS_W; i++) {
      const h = Math.max(0.05, ((j + 0.5) / MS_H) ** 2 * 60);
      const sun = ((i + 0.5) / MS_W) * 1.35 - 0.35;
      const second = [0, 0, 0];
      const keep = [0, 0, 0];
      for (let p = 0; p < rings; p++)
        for (let q = 0; q < rings; q++) {
          const mu = ((p + 0.5) / rings) * 2 - 1;
          const az = ((q + 0.5) / rings) * Math.PI * 2;
          const floor = mu < 0 ? reach(h, mu, GROUND) : -1;
          const far = floor > 0 ? floor : reach(h, mu, TOP);
          const through = [1, 1, 1];
          const n = 14;
          const ds = far / n;
          const g = GROUND + h;
          for (let k = 0; k < n; k++) {
            const t = (k + 0.5) * ds;
            const r = Math.sqrt(g * g + t * t + 2 * g * t * mu);
            const d = thin(r - GROUND);
            // the sun's height as seen from there
            const cos = (g * sun + t * (mu * sun + Math.sqrt(1 - mu * mu) * Math.sqrt(Math.max(0, 1 - sun * sun)) * Math.cos(az))) / r;
            const s = look(pass, W, H, toU(Math.max(-LOW, cos)), Math.sqrt(Math.max(0, r - GROUND) / 100));
            for (let c = 0; c < 3; c++) {
              const scatter = RAY[c] * d[0] + MIE * d[1];
              const out = Math.max(1e-9, RAY[c] * d[0] + MIE_OUT * d[1] + OZONE[c] * d[2]);
              const step = Math.exp(-out * ds);
              const share = (through[c] * (1 - step)) / out;
              second[c] += (scatter * s[c] * share) / (4 * Math.PI);
              keep[c] += scatter * share;
              through[c] *= step;
            }
          }
          if (floor > 0) {
            const s = look(pass, W, H, toU(Math.max(-LOW, sun)), 0);
            for (let c = 0; c < 3; c++) second[c] += (through[c] * s[c] * Math.max(0, sun) * 0.2) / Math.PI;
          }
        }
      const o = (j * MS_W + i) * 4;
      for (let c = 0; c < 3; c++) again[o + c] = second[c] / (rings * rings) / (1 - keep[c] / (rings * rings));
    }
  return { pass, again };
}
const ready = () => (tables ??= build());

/** Share of the sun's light that reaches the ground, with the sun `up` degrees high. */
export function sunThrough(up: number): RGB {
  // half the disc may already be below the horizon
  const at = (deg: number) => look(ready().pass, W, H, toU(Math.max(-LOW, Math.sin((deg * Math.PI) / 180))), 0.04);
  const [a, b, c] = [at(up - 0.25), at(up), at(up + 0.25)];
  return [0, 1, 2].map((i) => (a[i] + b[i] + c[i]) / 3) as RGB;
}

/** Colour of the clear sky in one direction, for a sun of strength 1. `cos` is between it and the sun. */
export function skyColour(mu: number, sunMu: number, cos: number): RGB {
  const { pass, again } = ready();
  const h = 0.1;
  const g = GROUND + h;
  const far = reach(h, mu, TOP);
  const n = 24;
  const through = [1, 1, 1];
  const out: RGB = [0, 0, 0];
  const phaseR = (3 / (16 * Math.PI)) * (1 + cos * cos);
  const k = 0.8;
  const phaseM = ((3 / (8 * Math.PI)) * (1 - k * k) * (1 + cos * cos)) / ((2 + k * k) * Math.pow(1 + k * k - 2 * k * cos, 1.5));
  for (let i = 0; i < n; i++) {
    const a = (i / n) ** 2 * far;
    const b = ((i + 1) / n) ** 2 * far;
    const t = (a + b) / 2;
    const r = Math.sqrt(g * g + t * t + 2 * g * t * mu);
    const d = thin(r - GROUND);
    const s = (g * sunMu + t * cos) / r;
    const v = Math.sqrt(Math.max(0, r - GROUND) / 100);
    const light = look(pass, W, H, toU(Math.max(-LOW, s)), v);
    const more = look(again, MS_W, MS_H, (s + 0.35) / 1.35, Math.sqrt(Math.max(0, r - GROUND) / 60));
    for (let c = 0; c < 3; c++) {
      const ray = RAY[c] * d[0];
      const mie = MIE * d[1];
      const lost = Math.max(1e-9, ray + MIE_OUT * d[1] + OZONE[c] * d[2]);
      const step = Math.exp(-lost * (b - a));
      out[c] += ((ray * phaseR + mie * phaseM) * light[c] + (ray + mie) * more[c]) * ((through[c] * (1 - step)) / lost);
      through[c] *= step;
    }
  }
  return out;
}

/** Both tables as pictures for the shader. */
export function skyTables() {
  const { pass, again } = ready();
  const picture = (data: Float32Array, w: number, h: number) => {
    const half = new Uint16Array(data.length);
    for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(data[i]);
    const t = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.needsUpdate = true;
    return t;
  };
  return { pass: picture(pass, W, H), again: picture(again, MS_W, MS_H) };
}

export const ATMOSPHERE = /* glsl */ `
  uniform sampler2D uPass, uAgain;
  const vec3 RAY = vec3(5.802e-3, 13.558e-3, 33.1e-3), OZONE = vec3(.65e-3, 1.881e-3, .085e-3); const float MIE = 3.996e-3, MIE_OUT = 4.44e-3;
  float toU(float mu) { return mu >= 0. ? .5 + .5 * sqrt(mu) : .5 - .5 * sqrt(min(1., -mu / .25)); }
  vec3 passing(float mu, float h) { return texture(uPass, vec2(toU(max(mu, -.25)), sqrt(max(h, 0.) / 100.))).rgb; }
  /** Sky without clouds, up to the distance stop (km) */
  vec3 clearSky(vec3 d, vec3 sun, float stop, out vec3 left) {
    const float G = 6360.1; float mu = d.y, c = dot(d, sun);
    float far = min(stop, -G * mu + sqrt(G * G * (mu * mu - 1.) + 6460. * 6460.));
    float pr = 3. / (16. * 3.14159) * (1. + c * c), pm = 3. / (8. * 3.14159) * .36 * (1. + c * c) / (2.64 * pow(1.64 - 1.6 * c, 1.5));
    vec3 sum = vec3(0.); left = vec3(1.);
    for (int i = 0; i < 24; i++) {
      float a = float(i) / 24., b = float(i + 1) / 24.; a *= a * far; b *= b * far; float t = (a + b) * .5, r = sqrt(G * G + t * t + 2. * G * t * mu), h = r - 6360.;
      vec3 q = vec3(exp(-h / 8.), exp(-h / 1.2), max(0., 1. - abs(h - 25.) / 15.)); float s = (G * sun.y + t * c) / r;
      vec3 light = passing(s, h), more = texture(uAgain, vec2((s + .35) / 1.35, sqrt(max(h, 0.) / 60.))).rgb;
      vec3 ray = RAY * q.x; float mie = MIE * q.y; vec3 lost = max(vec3(1e-9), ray + MIE_OUT * q.y + OZONE * q.z), step_ = exp(-lost * (b - a));
      sum += ((ray * pr + mie * pm) * light + (ray + mie) * more) * left * (1. - step_) / lost; left *= step_;
    }
    return sum;
  }
`;
