import buildings from "./buildings.json";

/**
 * The scene is one photograph of Toronto, cut into planes at different
 * distances. Every coordinate here is in photo units: the original frame is
 * 1800 wide and 1200 tall, with the sky extended 300 units above it.
 */
export const PHOTO = { w: 1800, h: 1200, cx: 900, cy: 600 } as const;

/** How far each plane is from the window. Bigger moves less. */
export const DEPTH = { name: 6, far: 4, mid: 1.7, front: 1 } as const;
export type LayerName = "far" | "mid" | "front";
export const LAYER_ORDER: LayerName[] = ["far", "mid", "front"];
export const LAYER_DEPTH = [DEPTH.far, DEPTH.mid, DEPTH.front];

export type Building = {
  id: string;
  /** 1-based index, matching the green channel of /city/data.webp */
  index: number;
  layer: 1 | 2 | 3;
  poly: [number, number][];
  box: { x0: number; y0: number; x1: number; y1: number };
};

export const BUILDINGS: Building[] = Object.entries(buildings).map(
  ([id, raw], i) => {
    const poly = raw.poly as [number, number][];
    const xs = poly.map((p) => p[0]);
    const ys = poly.map((p) => p[1]);
    return {
      id,
      index: i + 1,
      layer: raw.layer as 1 | 2 | 3,
      poly,
      box: {
        x0: Math.min(...xs),
        y0: Math.min(...ys),
        x1: Math.max(...xs),
        y1: Math.max(...ys),
      },
    };
  }
);

export const BUILDING_BY_ID = new Map(BUILDINGS.map((b) => [b.id, b]));
export const BUILDING_SLOTS = BUILDINGS.length + 1;

export type SignSlot = {
  /** Building the sign is fixed to */
  id: string;
  x: number;
  y: number;
  /** Widest the sign may get, and the tallest its capitals may get */
  w: number;
  cap: number;
  /** "roof" letters stand on legs down to `roof`; "face" signs are boxes */
  mount: "roof" | "face" | "blade";
  roof?: number;
  /** Wide enough to keep a long name on one line */
  oneLine?: boolean;
};

/** Sign positions, most prominent first. */
export const SIGN_SLOTS: SignSlot[] = [
  { id: "white-tower", x: 976, y: 283, w: 164, cap: 19, mount: "face" },
  { id: "dark-tower", x: 660, y: 412, w: 238, cap: 22, mount: "blade" },
  { id: "grey-tower", x: 516, y: 359, w: 176, cap: 21, mount: "roof", roof: 380 },
  { id: "glass-condo", x: 1647, y: 563, w: 132, cap: 22, mount: "face" },
  { id: "slab", x: 808, y: 680, w: 262, cap: 24, mount: "roof", roof: 702, oneLine: true },
  { id: "brick", x: 1179, y: 601, w: 150, cap: 15, mount: "face" },
  { id: "glass-slab", x: 958, y: 449, w: 120, cap: 19, mount: "face" },
  { id: "lit-block", x: 811, y: 521, w: 152, cap: 16, mount: "face" },
  { id: "canada-trust", x: 206, y: 552, w: 128, cap: 16, mount: "face" },
  { id: "pale-condo", x: 341, y: 514, w: 92, cap: 20, mount: "roof", roof: 538 },
  { id: "harbour-a", x: 1266, y: 474, w: 128, cap: 15, mount: "roof", roof: 507 },
  { id: "front-long", x: 1528, y: 866, w: 124, cap: 21, mount: "roof", roof: 890 },
  { id: "maroon", x: 166, y: 690, w: 100, cap: 15, mount: "face" },
  { id: "front-mid", x: 548, y: 893, w: 150, cap: 19, mount: "roof", roof: 920 },
  { id: "harbour-b", x: 1446, y: 466, w: 92, cap: 15, mount: "roof", roof: 491 },
  { id: "front-left", x: 264, y: 874, w: 120, cap: 17, mount: "roof", roof: 900 },
  { id: "amber-block", x: 482, y: 644, w: 92, cap: 14, mount: "roof", roof: 664 },
  { id: "balconies", x: 1462, y: 708, w: 100, cap: 14, mount: "face" },
  { id: "hotel", x: 590, y: 786, w: 100, cap: 13, mount: "face" },
];

/* ------------------------------------------------------------------ camera */

/** x, y: sideways position; f: distance travelled out; z: lens zoom */
export type Camera = { f: number; x: number; y: number; z: number };
export type View = {
  w: number;
  h: number;
  /** px per photo unit at the window, before zoom */
  base: number;
  portrait: boolean;
};

const layerScale = (depth: number, f: number) =>
  depth - f > 0.02 ? depth / (depth - f) : 50;

/** Pixel scale and centre of one plane, as seen by the camera. */
export function plane(cam: Camera, view: View, depth: number) {
  const scale = view.base * cam.z * layerScale(depth, cam.f);
  return {
    scale,
    cx: PHOTO.cx + cam.x / depth,
    cy: PHOTO.cy + cam.y / depth,
  };
}

/** Photo position on a plane → screen pixels. */
export function project(
  cam: Camera,
  view: View,
  depth: number,
  x: number,
  y: number
) {
  const p = plane(cam, view, depth);
  return {
    x: view.w / 2 + (x - p.cx) * p.scale,
    y: view.h / 2 + (y - p.cy) * p.scale,
    scale: p.scale,
  };
}

/** Camera that puts (x, y) on a plane at screen centre, at `scale` px/unit. */
export function aim(
  view: View,
  depth: number,
  x: number,
  y: number,
  scale: number,
  z = 1
): Camera {
  const s = Math.max(scale / (view.base * z), 0.4);
  return {
    f: depth * (1 - 1 / s),
    x: (x - PHOTO.cx) * depth,
    y: (y - PHOTO.cy) * depth,
    z,
  };
}

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const ease = (t: number) => {
  const v = clamp01(t);
  return v * v * v * (v * (v * 6 - 15) + 10);
};

export function mixCamera(a: Camera, b: Camera, t: number): Camera {
  return {
    f: mix(a.f, b.f, t),
    x: mix(a.x, b.x, t),
    y: mix(a.y, b.y, t),
    z: mix(a.z, b.z, t),
  };
}

/** Which building is under a screen point? Nearest plane wins. */
export function buildingAt(
  cam: Camera,
  view: View,
  px: number,
  py: number
): Building | null {
  for (let layer = 3; layer >= 1; layer--) {
    const p = plane(cam, view, LAYER_DEPTH[layer - 1]);
    const x = (px - view.w / 2) / p.scale + p.cx;
    const y = (py - view.h / 2) / p.scale + p.cy;
    // Later entries in a plane are drawn in front of earlier ones.
    for (let i = BUILDINGS.length - 1; i >= 0; i--) {
      const b = BUILDINGS[i];
      if (b.layer === layer && inside(b.poly, x, y)) return b;
    }
  }
  return null;
}

function inside(poly: [number, number][], x: number, y: number) {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      hit = !hit;
    }
  }
  return hit;
}

/* --------------------------------------------------------------- the day */

export type Sky = {
  t: number;
  clock: number; // hours
  top: string;
  mid: string;
  low: string;
  haze: string;
  hazeFar: number;
  hazeMid: number;
  tint: string;
  gain: number;
  /** 0 = daylight grade, 1 = the photo as it was taken, after dark */
  night: number;
  /** share of windows that are lit */
  lights: number;
  sun: [number, number];
  sunColor: string;
  sunAmount: number;
  cloud: number;
};

/** The day, from early morning at the window to late night back inside. */
export const DAY: Sky[] = [
  { t: 0, clock: 7.2, top: "#7fa6cf", mid: "#b9c9d8", low: "#f6d3b5", haze: "#e2cfc6", hazeFar: 0.36, hazeMid: 0.1, tint: "#fff6f2", gain: 0.98, night: 0, lights: 0.16, sun: [250, 560], sunColor: "#ffd9a8", sunAmount: 0.5, cloud: 0.5 },
  { t: 0.22, clock: 10.8, top: "#3f83c8", mid: "#86b4da", low: "#d8e6ee", haze: "#c7d8e4", hazeFar: 0.24, hazeMid: 0.05, tint: "#fbfdff", gain: 1.08, night: 0, lights: 0, sun: [700, -300], sunColor: "#ffffff", sunAmount: 0.12, cloud: 0.62 },
  { t: 0.46, clock: 15.5, top: "#3c79ba", mid: "#8db3d2", low: "#f0e6d2", haze: "#dcd6cb", hazeFar: 0.24, hazeMid: 0.05, tint: "#fff5e4", gain: 1.06, night: 0, lights: 0, sun: [1500, 80], sunColor: "#fff0cf", sunAmount: 0.25, cloud: 0.6 },
  { t: 0.64, clock: 17.2, top: "#53609c", mid: "#c9829a", low: "#ff9a4d", haze: "#f08a55", hazeFar: 0.34, hazeMid: 0.1, tint: "#ffbe92", gain: 0.82, night: 0.12, lights: 0.4, sun: [1345, 520], sunColor: "#ffc46b", sunAmount: 1, cloud: 0.8 },
  { t: 0.78, clock: 18.1, top: "#272e5c", mid: "#54507f", low: "#c4677a", haze: "#6d5279", hazeFar: 0.26, hazeMid: 0.06, tint: "#b9a9dd", gain: 0.6, night: 0.55, lights: 0.75, sun: [1380, 640], sunColor: "#ff7a5c", sunAmount: 0.5, cloud: 0.7 },
  { t: 1, clock: 22.4, top: "#14172a", mid: "#2b2f48", low: "#4a4b63", haze: "#3a3c54", hazeFar: 0.1, hazeMid: 0, tint: "#c9cdf0", gain: 0.5, night: 1, lights: 1, sun: [1400, 700], sunColor: "#5a4a70", sunAmount: 0.15, cloud: 0.9 },
];

type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => [
  parseInt(hex.slice(1, 3), 16) / 255,
  parseInt(hex.slice(3, 5), 16) / 255,
  parseInt(hex.slice(5, 7), 16) / 255,
];
const mixRgb = (a: string, b: string, t: number): Rgb => {
  const [x, y] = [rgb(a), rgb(b)];
  return [mix(x[0], y[0], t), mix(x[1], y[1], t), mix(x[2], y[2], t)];
};

export function skyAt(t: number) {
  const v = clamp01(t);
  let i = 0;
  while (i < DAY.length - 2 && v > DAY[i + 1].t) i++;
  const [a, b] = [DAY[i], DAY[i + 1]];
  const k = clamp01((v - a.t) / (b.t - a.t));
  const num = (n: keyof Sky) => mix(a[n] as number, b[n] as number, k);
  const col = (n: keyof Sky) => mixRgb(a[n] as string, b[n] as string, k);
  return {
    clock: num("clock"),
    top: col("top"),
    mid: col("mid"),
    low: col("low"),
    haze: col("haze"),
    hazeFar: num("hazeFar"),
    hazeMid: num("hazeMid"),
    tint: col("tint"),
    gain: num("gain"),
    night: num("night"),
    lights: num("lights"),
    sun: [mix(a.sun[0], b.sun[0], k), mix(a.sun[1], b.sun[1], k)] as [number, number],
    sunColor: col("sunColor"),
    sunAmount: num("sunAmount"),
    cloud: num("cloud"),
  };
}
export type SkyState = ReturnType<typeof skyAt>;

export function formatClock(hours: number): string {
  const total = Math.round((hours * 60) / 5) * 5;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
