import * as THREE from "three";
import { skyColour, sunThrough } from "./atmosphere";
import type { Body, Now } from "./now";

/** Everything the scene needs to know about the light at one moment. */
export type Light = {
  /** Towards the sun, and towards the moon */
  sun: THREE.Vector3;
  moon: THREE.Vector3;
  moonLit: number;
  /** The light that throws shadows: the sun by day, the moon by night */
  key: THREE.Vector3;
  keyColor: THREE.Color;
  /** Sky light on a white surface: the same all round, and per axis */
  around: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3];
  /** Brightness given to the sun, already fitted to what a camera would show */
  strength: number;
  /** 0 by day, 1 at night */
  night: number;
  /** Street lamps and lit windows, 0 to 1 */
  lamps: number;
  /** Share of direct sun that clouds let through everywhere */
  direct: number;
  /** One over the distance at which the air swallows most of the view */
  haze: number;
  /** Colour of an even grey sky */
  grey: THREE.Vector3;
  now: Now;
};

/** King Street runs 16.6 degrees north of east, and is our x axis. */
const GRID = 16.6;
const lum = (c: readonly number[]) => c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
const step = (a: number, b: number, x: number) => {
  const k = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return k * k * (3 - 2 * k);
};
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** World axes: x east along King Street, y up, z south. */
export function towards({ az, up }: Body) {
  const a = THREE.MathUtils.degToRad(az + GRID);
  const e = THREE.MathUtils.degToRad(up);
  return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
}

export function lightAt(now: Now): Light {
  const { weather: w } = now;
  const sun = towards(now.sun);
  const moon = towards(now.moon);
  const up = now.sun.up;
  const through = sunThrough(up).map((v) => v / Math.PI);

  /* add up the clear sky from all sides */
  const around = [0, 1, 2, 3].map(() => new THREE.Vector3()) as Light["around"];
  const d = new THREE.Vector3();
  const rows = 6;
  const cols = 12;
  if (up > -14)
    for (let i = 0; i < rows; i++)
      for (let j = 0; j < cols; j++) {
        const mu = (i + 0.5) / rows;
        const az = ((j + 0.5) / cols) * Math.PI * 2;
        const s = Math.sqrt(1 - mu * mu);
        d.set(Math.sin(az) * s, mu, -Math.cos(az) * s);
        const c = new THREE.Vector3(...skyColour(mu, sun.y, d.dot(sun))).multiplyScalar(1 / (rows * cols));
        // c is a share of the half sphere: 2 pi of 4 pi
        around[0].addScaledVector(c, 0.5);
        around[1].addScaledVector(c, d.x);
        around[2].addScaledVector(c, d.y);
        around[3].addScaledVector(c, d.z);
      }

  /* the eye makes up for the colour of a low sun, and twilight is blue rather than red */
  const low = 1 - step(0, 14, up);
  const gone = 1 - step(-4, 2, up);
  for (const c of around) {
    const l = c.x * 0.2126 + c.y * 0.7152 + c.z * 0.0722;
    c.lerp(new THREE.Vector3(l * mix(1.02, 0.74, gone), l * mix(0.99, 0.93, gone), l * mix(1.0, 1.42, gone)), Math.max(0.3, low * 0.55, gone * 0.9));
  }

  /* clouds spread the light evenly, and swallow some of it */
  const thick = step(0.4, 0.95, w.cloud);
  const direct = 1 - step(0.62, 0.9, w.cloud);
  const onGround = [0, 1, 2].map((i) => through[i] * Math.max(0, sun.y) + around[0].getComponent(i) + around[2].getComponent(i));
  const pass = mix(0.62, 0.34, step(0.8, 1, w.cloud)) * (1 - 0.35 * Math.max(w.rain, w.snow * 0.4) - (w.thunder ? 0.25 : 0));
  const flat = lum(onGround);
  const grey = new THREE.Vector3(...[0.965, 1.0, 1.045].map((t, i) => mix(onGround[i], flat * t, 0.8) * pass)) as THREE.Vector3;
  around[0].lerp(grey.clone().multiplyScalar(0.62), thick);
  around[1].multiplyScalar(1 - thick);
  around[3].multiplyScalar(1 - thick);
  around[2].lerp(grey.clone().multiplyScalar(0.38), thick);

  /* what a camera would make of it: dark days are lifted, but stay dark */
  const seen = lum(through) * (0.35 + 0.65 * Math.max(0, sun.y)) * direct + lum([0, 1, 2].map((i) => around[0].getComponent(i) + around[2].getComponent(i)));
  const shown = 4.1 * Math.pow(Math.max(seen, 1e-9) / 0.27, 0.42) * (1 - 0.3 * thick * step(-2, 12, up));
  const strength = Math.min(4000, shown / Math.max(seen, 1e-9)) * step(-13, -7, up);
  around.forEach((v) => v.multiplyScalar(strength));
  grey.multiplyScalar(strength);

  const night = step(-2, -9.5, up);
  const lamps = step(5 + 9 * thick * pass, -2.5, up);

  /* a night in the city is never quite black */
  const lit = now.moon.lit * step(-1, 12, now.moon.up) * (1 - 0.92 * thick);
  const glow = new THREE.Vector3(0.015, 0.0165, 0.025).lerp(new THREE.Vector3(0.036, 0.034, 0.038), thick).addScaledVector(new THREE.Vector3(0.008, 0.011, 0.018), lit);
  around[0].addScaledVector(glow, night);
  around[2].addScaledVector(glow, night * 0.25);
  grey.addScaledVector(new THREE.Vector3(0.048, 0.045, 0.05), night);

  const byMoon = up < -5;
  const keyColor = byMoon
    ? new THREE.Color(0.05, 0.062, 0.088).multiplyScalar(lit * night)
    : new THREE.Color(...(through as [number, number, number])).multiplyScalar(strength * direct);

  const clear = 1 / mix(mix(26000, 40000, night), 12000, thick);
  return {
    sun, moon, moonLit: now.moon.lit * step(-1, 3, now.moon.up),
    key: byMoon ? moon : sun,
    keyColor, around, strength, night, lamps, direct, grey, now,
    haze: clear + w.rain / 5200 + w.snow / 1500 + (w.fog * w.fog) / 330,
  };
}

/** A moment on the way from one light to another, for when the weather report arrives. */
export function blend(a: Light, b: Light, k: number): Light {
  if (k >= 1) return b;
  const v = (x: THREE.Vector3, y: THREE.Vector3) => x.clone().lerp(y, k);
  const turned = (x: THREE.Vector3, y: THREE.Vector3) => v(x, y).normalize();
  const n = (x: number, y: number) => mix(x, y, k);
  const p = a.now.weather;
  const q = b.now.weather;
  return {
    sun: turned(a.sun, b.sun), moon: turned(a.moon, b.moon), moonLit: n(a.moonLit, b.moonLit),
    key: turned(a.key, b.key), keyColor: a.keyColor.clone().lerp(b.keyColor, k),
    around: a.around.map((x, i) => v(x, b.around[i])) as Light["around"],
    strength: Math.exp(n(Math.log(a.strength + 1e-6), Math.log(b.strength + 1e-6))), night: n(a.night, b.night), lamps: n(a.lamps, b.lamps), direct: n(a.direct, b.direct),
    haze: n(a.haze, b.haze), grey: v(a.grey, b.grey),
    now: {
      ...b.now, leaf: n(a.now.leaf, b.now.leaf), autumn: n(a.now.autumn, b.now.autumn),
      weather: {
        ...q, cloud: n(p.cloud, q.cloud), rain: n(p.rain, q.rain), snow: n(p.snow, q.snow), fog: n(p.fog, q.fog),
        wind: n(p.wind, q.wind), lying: n(p.lying, q.lying), wet: n(p.wet, q.wet),
      },
    },
  };
}
