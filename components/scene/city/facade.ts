import * as THREE from "three";
import { AIR, MIRROR } from "./air";
import { once } from "../sheet";
import { BRICK, CONCRETE, PANEL, STONE, SURFACE } from "./surfaces";

/**
 * What a building looks like, and the shader that draws it. Windows are cut
 * into the wall with their real depth, so you look into them at an angle, they
 * throw shadows inside, and from far away they blend without flickering.
 */

/** How a building is put together */
export const MASONRY = 0; // windows punched in a wall
export const GLASS = 1; // a curtain of glass
export const CONDO = 2; // glass behind balconies
export const PIERS = 3; // upright fins with strips of window between them
export const BANDS = 4; // rows of window and wall, right round

type RGB = [number, number, number];
export type Look = {
  kind: number;
  wall: RGB;
  surface: number;
  /** metres */
  bay: number;
  floor: number;
  /** window as a share of bay and floor, and where it starts */
  wide: number;
  tall: number;
  sill: number;
  recess: number;
  panes: [number, number];
  glass: RGB;
  /** how much of a mirror the glass is, looking straight at it */
  mirror: number;
  frame: RGB;
  /** height of the closed panel at each floor, metres */
  panel: number;
  trim: RGB;
  cornice: number;
  office: boolean;
  /** 0 none, else how far balconies reach out */
  balcony: number;
};

const of = <T>(list: T[], k: number): T => list[Math.min(list.length - 1, Math.floor(k * list.length))];
const scale = (c: RGB, k: number): RGB => [c[0] * k, c[1] * k, c[2] * k];

const REDS: RGB[] = [[0.235, 0.105, 0.072], [0.195, 0.085, 0.060], [0.275, 0.135, 0.092], [0.175, 0.090, 0.070]];
const BUFFS: RGB[] = [[0.44, 0.34, 0.21], [0.50, 0.40, 0.27], [0.38, 0.27, 0.16], [0.30, 0.20, 0.13]];
const STONES: RGB[] = [[0.52, 0.48, 0.41], [0.46, 0.43, 0.38], [0.58, 0.55, 0.49], [0.40, 0.38, 0.35]];
const GREYS: RGB[] = [[0.42, 0.42, 0.41], [0.34, 0.34, 0.335], [0.50, 0.495, 0.48], [0.26, 0.265, 0.275]];
const DARKS: RGB[] = [[0.030, 0.032, 0.036], [0.06, 0.058, 0.055], [0.10, 0.10, 0.105], [0.045, 0.04, 0.036]];
const BLUES: RGB[] = [[0.62, 0.80, 0.90], [0.72, 0.86, 0.88], [0.80, 0.86, 0.90], [0.66, 0.84, 0.80], [0.74, 0.76, 0.80]];

/** From the survey's rough style, tint and height to something buildable. `r` gives steady random numbers. */
export function lookOf(style: number, tint: RGB, top: number, r: (i: number) => number): Look {
  const base: Look = {
    kind: MASONRY, wall: of(REDS, r(1)), surface: BRICK, bay: 3.4, floor: 3.9, wide: 0.5, tall: 0.6, sill: 0.22, recess: 0.24, panes: [2, 2], glass: [0.8, 0.86, 0.86], mirror: 0.10,
    frame: of([[0.04, 0.042, 0.045], [0.55, 0.54, 0.50], [0.05, 0.075, 0.06]] as RGB[], r(2)), panel: 0, trim: of(STONES, r(3)), cornice: 0, office: top > 45, balcony: 0,
  };
  const vary = 0.82 + 0.36 * r(4);

  /* a few that everybody knows */
  if (style === 7 && tint[0] < 0.6) return { ...base, kind: GLASS, wall: [0.016, 0.016, 0.017], surface: PANEL, bay: 1.52, floor: 3.95, panes: [1, 1], glass: [0.50, 0.42, 0.34], mirror: 0.16, frame: [0.014, 0.014, 0.015], panel: 1.15, office: true };
  if (style === 5 && tint[0] > 1.3) return { ...base, kind: PIERS, wall: [0.74, 0.73, 0.71], surface: STONE, bay: 3.0, floor: 3.9, wide: 0.56, recess: 0.45, panes: [1, 1], glass: [0.7, 0.78, 0.82], frame: [0.10, 0.105, 0.11], panel: 1.3, office: true };
  if (style === 6 && tint[0] > tint[2] * 2) return { ...base, kind: BANDS, wall: [0.28, 0.105, 0.085], surface: STONE, bay: 3.0, floor: 3.8, tall: 0.52, sill: 0.28, recess: 0.12, panes: [2, 1], office: true, frame: [0.05, 0.04, 0.04] };
  if (style === 0 && tint[0] > 2) return { ...base, kind: GLASS, wall: [0.55, 0.40, 0.14], surface: PANEL, bay: 1.6, floor: 3.9, panes: [1, 1], glass: [1.25, 0.92, 0.38], mirror: 0.55, frame: [0.40, 0.28, 0.09], panel: 1.1, office: true };

  if (top > 60) {
    const k = r(5);
    if (style === 0 || style === 1 || style === 7) {
      // half of the tall glass ones are homes with balconies
      if (k < 0.46 && style !== 7)
        return { ...base, kind: CONDO, wall: of([[0.60, 0.60, 0.585], [0.46, 0.465, 0.47], [0.20, 0.205, 0.215], [0.68, 0.67, 0.64]] as RGB[], r(6)), surface: CONCRETE, bay: 3.1 + r(7) * 1.1, floor: 2.95, wide: 1, tall: 0.86, sill: 0.04, recess: 0.10, panes: [3, 1], glass: of(BLUES, r(8)), mirror: 0.16, frame: of([[0.09, 0.095, 0.10], [0.40, 0.41, 0.42]] as RGB[], r(9)), panel: r(10) < 0.4 ? 0.75 : 0, office: false, balcony: 1.35 + r(11) * 0.5 };
      const dark = style === 7 || r(6) < 0.25;
      return { ...base, kind: GLASS, wall: dark ? of(DARKS, r(7)) : of(GREYS, r(7)), surface: PANEL, bay: of([1.5, 1.5, 1.8, 2.4, 3.0], r(8)), floor: 3.9 + r(9) * 0.25, panes: [1, 1], glass: scale(dark ? ([0.62, 0.66, 0.72] as RGB) : of(BLUES, r(10)), vary), mirror: 0.20 + r(11) * 0.22, frame: dark ? [0.03, 0.032, 0.035] : of([[0.34, 0.35, 0.36], [0.62, 0.63, 0.63], [0.07, 0.075, 0.08]] as RGB[], r(12)), panel: 0.9 + r(13) * 0.5, office: true };
    }
    if (style === 5 || style === 9) return { ...base, kind: PIERS, wall: scale(of(STONES, r(6)), vary), surface: r(7) < 0.5 ? STONE : CONCRETE, bay: 2.4 + r(8) * 1.6, floor: 3.8, wide: 0.6, recess: 0.35, panes: [1, 1], glass: of(BLUES, r(9)), mirror: 0.13, frame: of(DARKS, r(10)), panel: 1.2, office: r(11) < 0.7 };
    return { ...base, kind: BANDS, wall: scale(of(r(6) < 0.6 ? GREYS : STONES, r(7)), vary), surface: CONCRETE, bay: 3.0, floor: 3.7, tall: 0.5, sill: 0.3, recess: 0.16, panes: [2, 1], glass: of(BLUES, r(8)), mirror: 0.12, frame: of(DARKS, r(9)), office: r(10) < 0.7 };
  }
  if (top > 24) {
    if (style === 1 || style === 0 || style === 8) {
      if (r(5) < 0.5) return { ...base, kind: CONDO, wall: of([[0.62, 0.61, 0.59], [0.16, 0.165, 0.175], [0.36, 0.14, 0.09]] as RGB[], r(6)), surface: r(6) > 0.66 ? BRICK : CONCRETE, bay: 3.4, floor: 3.0, wide: 1, tall: 0.86, sill: 0.04, recess: 0.10, panes: [3, 1], glass: of(BLUES, r(8)), mirror: 0.14, frame: [0.08, 0.085, 0.09], office: false, balcony: 1.5, trim: [0.5, 0.5, 0.49] };
      return { ...base, kind: GLASS, wall: of(GREYS, r(7)), surface: PANEL, bay: 1.8, floor: 3.8, panes: [1, 1], glass: scale(of(BLUES, r(8)), vary), mirror: 0.24, frame: [0.16, 0.165, 0.17], panel: 0.9, office: true };
    }
    if (style === 3 || style === 5) return { ...base, kind: r(5) < 0.5 ? BANDS : PIERS, wall: scale(of(GREYS, r(6)), vary), surface: CONCRETE, bay: 3.2, floor: 3.6, wide: 0.62, tall: 0.5, sill: 0.3, recess: 0.28, panes: [2, 1], frame: of(DARKS, r(7)), panel: 1.0, office: r(8) < 0.6, glass: of(BLUES, r(9)) };
    if (style === 9) return { ...base, wall: scale(of(STONES, r(6)), vary), surface: STONE, bay: 3.1, floor: 4.0, wide: 0.46, tall: 0.62, sill: 0.2, recess: 0.32, panes: [2, 3], cornice: 0.75, trim: scale(of(STONES, r(7)), 1.1) };
    // brick lofts: big windows with many small panes
    return { ...base, wall: scale(of(style === 4 || style === 6 ? BUFFS : REDS, r(6)), vary), bay: 3.6 + r(7) * 1.2, floor: 4.0 + r(8) * 0.4, wide: 0.62 + r(9) * 0.1, tall: 0.62, sill: 0.2, recess: 0.26, panes: [3, 4], frame: of([[0.035, 0.037, 0.04], [0.05, 0.08, 0.065], [0.62, 0.60, 0.55]] as RGB[], r(10)), cornice: 0.5 + r(11) * 0.4 };
  }
  /* the low streets: brick, some of it painted */
  const painted = r(5) < 0.16;
  const wall = painted ? of([[0.66, 0.65, 0.61], [0.10, 0.12, 0.14], [0.30, 0.35, 0.33], [0.52, 0.44, 0.34]] as RGB[], r(6)) : scale(of(style === 4 || style === 6 ? BUFFS : style === 9 ? STONES : REDS, r(6)), vary);
  return { ...base, wall, surface: style === 9 ? STONE : BRICK, bay: 2.3 + r(7) * 1.3, floor: 3.4 + r(8) * 0.6, wide: 0.42 + r(9) * 0.12, tall: 0.55 + r(10) * 0.08, sill: 0.22, recess: 0.2, panes: of([[1, 2], [2, 2], [2, 4]] as [number, number][], r(11)), cornice: 0.35 + r(12) * 0.4, trim: painted ? wall : of(STONES, r(13)) };
}

/** Texels per building in the table below */
export const ROW = 7;
/** Pack a look for the shader. */
export function packLook(l: Look, lit: number, seed: number, top: number): number[] {
  return [
    l.kind, lit, seed, top,
    ...l.wall, l.surface,
    l.bay, l.floor, l.wide, l.tall,
    l.sill, l.recess, l.panes[0], l.panes[1],
    ...l.glass, l.mirror,
    ...l.frame, l.panel,
    ...l.trim, (l.office ? 1 : 0) + (l.cornice > 0 ? 2 : 0) + (l.balcony > 0 ? 4 : 0),
  ];
}

/* ------------------------------------------------------------- shop signs */

const SHOPS = [
  "COFFEE", "BOOKS", "PIZZA", "BARBER", "PHARMACY", "FLOWERS", "NOODLES", "BAKERY", "RECORDS", "TAILOR", "DELI", "TACOS", "OPTICIAN", "PHO", "GROCERY", "CYCLES",
  "VINTAGE", "BURGERS", "RAMEN", "DENTIST", "SHOES", "TEA HOUSE", "CAMERAS", "HARDWARE", "FITNESS", "NAILS", "PRINTS", "CAFÉ", "SUSHI", "JEWELLER", "DINER", "ART SUPPLY",
];
/** 4 by 8 little words: every kind of shop, in a few kinds of letters. */
export function shopSigns(fonts: string[]) {
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 1024;
  const g = c.getContext("2d")!;
  g.fillStyle = "#000";
  g.fillRect(0, 0, 1024, 1024);
  g.fillStyle = "#fff";
  g.textAlign = "center";
  g.textBaseline = "middle";
  SHOPS.forEach((word, i) => {
    const face = fonts[(i * 7 + (i >> 2)) % fonts.length];
    const x = (i % 4) * 256 + 128;
    const y = (i >> 2) * 128 + 64;
    g.font = `84px ${face}`;
    const size = Math.min(92, (84 * 224) / g.measureText(word).width);
    g.font = `${size}px ${face}`;
    g.fillText(word, x, y + size * 0.05);
  });
  const t = once(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------- the shader */

/**
 * A visit to a project goes through the wall of its building (see gallery.ts). What is in the way is
 * left out: the wall where the doorway is, and whatever the city's map has standing where the room is,
 * as far as it would be seen through that doorway. Everywhere else the building stays as it is.
 */
export const HOLE = /* glsl */ `
  uniform vec4 uWayIn;
  bool inTheWay(vec3 p) {
    vec2 a = p.xz - uWayIn.xy, side = vec2(-uWayIn.w, uWayIn.z); float deep = dot(a, uWayIn.zw); if (deep < -.03 || deep > 12.8 || p.y > 4.4 || abs(dot(a, side)) > 4.7) return false;
    // where the eye's line to it crosses the wall
    vec2 e = cameraPosition.xz - uWayIn.xy; float from = dot(e, uWayIn.zw); vec3 h = mix(vec3(e, cameraPosition.y), vec3(a, p.y), from / (from - deep - 1e-4)); return abs(dot(h.xy, side)) < .96 && h.z < 2.47;
  }
`;

export const FACADE = /* glsl */ `
  ${AIR} ${MIRROR} ${HOLE}
  precision highp sampler2DArray;
  uniform sampler2DArray uSurface; uniform sampler2D uPieces, uShops; uniform vec2 uDoors[32];
  in vec3 vW; in vec2 vQ; flat in vec3 vN; flat in vec4 vWall; flat in float vId; flat in float vBays;
  out vec4 color;

  /** Share of a pixel w wide that falls in [a, b] of every period: exact, so nothing flickers. */
  float share(float x, float period, float a, float b, float w) {
    float lo = (x - w * .5) / period, hi = (x + w * .5) / period; a /= period; b /= period;
    return (floor(hi) * (b - a) + clamp(fract(hi) - a, 0., b - a) - floor(lo) * (b - a) - clamp(fract(lo) - a, 0., b - a)) / max(hi - lo, 1e-5);
  }
  float box(float x, float a, float b, float w) { return clamp((min(x + w * .5, b) - max(x - w * .5, a)) / w, 0., 1.); }

  /** A room seen through its window: at is where the view enters, d its direction (x along the wall, y up, z in). */
  vec3 room(vec3 at, vec3 d, vec3 size, float h) {
    vec3 q = (step(0., d) * size - at) / (d + vec3(1e-4)); float s = min(q.x, min(q.y, q.z)); vec3 p = at + d * s;
    vec3 lamp = vec3(size.x * (.3 + .4 * h), size.y - .35, size.z * .45), v = p - lamp; float l = 1.5 / (1. + dot(v, v) * .2);
    vec3 wall = mix(vec3(.62, .57, .50), vec3(.46, .45, .43) + .075 * cos(6.283 * (h * 5.3 + vec3(0., .3, .6))), step(.5, fract(h * 7.7)));
    if (q.y < min(q.x, q.z)) return d.y > 0. ? vec3(.72) * l + 3.2 * smoothstep(.55, .25, length(v.xz)) : vec3(.20, .14, .09) * l;
    if (q.z < q.x) {
      // pictures, shelves and doors on the far wall, furniture in front of it
      vec2 g = vec2(p.x / 1.15 + h * 9., p.y); float k = hash2(vec2(floor(g.x), floor(h * 300.))); float f = fract(g.x);
      float item = step(.12, f) * step(f, .88) * step(k < .4 ? 1.1 : 0., p.y) * step(p.y, k < .4 ? 1.9 : k < .7 ? 2.05 : .8) * step(.2, k);
      wall = mix(wall, .12 + .28 * vec3(hash1(k * 9.), hash1(k * 19.), hash1(k * 29.)), item);
    } else wall *= .8;
    return wall * l;
  }
  vec3 lampTone(float h) { return h < .62 ? vec3(1., .70, .40) : h < .86 ? vec3(1., .86, .66) : vec3(.78, .90, 1.); }

  struct Hole { bool in_; bool side; vec2 at; float deep; vec3 n; float sun; float shade; };
  /** Look into an opening lo to hi, reach deep. f is where the view meets the wall. */
  Hole look(vec2 f, vec2 lo, vec2 hi, float reach, vec3 d, vec3 s, vec3 n, vec3 t) {
    Hole h; h.in_ = f.x > lo.x && f.x < hi.x && f.y > lo.y && f.y < hi.y; h.side = false; h.at = f; h.deep = 0.; h.n = n; h.sun = 1.; h.shade = 1.; if (!h.in_) return h;
    vec2 e = vec2(abs(d.x) < 1e-4 ? 1e-4 : d.x, abs(d.y) < 1e-4 ? 1e-4 : d.y); vec2 k = (mix(lo, hi, step(0., e)) - f) / e * max(d.z, 1e-3); float first = min(k.x, k.y);
    if (first < reach) { h.side = true; h.deep = first; h.n = k.x < k.y ? -sign(e.x) * t : vec3(0., -sign(e.y), 0.); h.shade = .50 + .35 * (1. - first / reach); } else h.deep = reach;
    h.at = f + d.xy / max(d.z, 1e-3) * h.deep;
    if (s.z > 0.) { vec2 q = h.at + s.xy / max(s.z, .02) * h.deep, w = vec2(.02 + .03 * h.deep); vec2 a = smoothstep(lo - w, lo + w, q) * smoothstep(hi + w, hi - w, q); h.sun = a.x * a.y; }
    if (!h.side) { vec2 m = min(h.at - lo, hi - h.at); h.shade = .62 + .38 * smoothstep(0., reach * 1.3, min(m.x, m.y)); }
    return h;
  }

  void main() {
    if (inTheWay(vW)) discard;
    vec3 view = normalize(vW - cameraPosition); bool inner = dot(vN, view) > 0.; vec3 n = inner ? -vN : vN, t = vec3(vN.z, 0., -vN.x); float far = distance(vW, cameraPosition);
    vec2 px = max(fwidth(vQ), vec2(1e-4)); float seen = skySeen(vW + n * 6.);
    vec3 d = vec3(dot(view, t), view.y, -dot(view, n)), s = vec3(dot(uSun, t), uSun.y, dot(uSun, n)); // both in the wall's own axes
    vec3 unit = vec3(-1.), unitN = n;
    /*ROOFTOP*/
    int row = int(max(vId, 0.)) * ${ROW}; ivec2 cellAt = ivec2(row % ${ROW * 146}, row / ${ROW * 146});
    vec4 P0 = texelFetch(uPieces, cellAt, 0), P1 = texelFetch(uPieces, cellAt + ivec2(1, 0), 0), P2 = texelFetch(uPieces, cellAt + ivec2(2, 0), 0), P3 = texelFetch(uPieces, cellAt + ivec2(3, 0), 0);
    vec4 P4 = texelFetch(uPieces, cellAt + ivec2(4, 0), 0), P5 = texelFetch(uPieces, cellAt + ivec2(5, 0), 0), P6 = texelFetch(uPieces, cellAt + ivec2(6, 0), 0);
    float lit = dot(n, uSun) > 0. ? sunlight(vW, n) : 0.;
    float kind = P0.x, seed = P0.z; bool office = mod(P6.w, 2.) > .5, balconies = P6.w > 3.5; float len = vWall.x;

    /* ---- the wall itself */
    vec4 tex = texture(uSurface, vec3(vQ / ${SURFACE.toFixed(1)}, P1.w)); float close_ = smoothstep(90., 12., far);
    float stain = fbm2(vQ * vec2(.16, .05) + seed * 40.), streak = noise2(vec2(vQ.x * 1.7, vQ.y * .06 + seed * 9.));
    vec3 wall = P1.rgb * (tex.b * 2.) * (.84 + .32 * stain);
    if (P1.w < .5) wall *= mix(vec3(1.), vec3(1.08, .99, .93), tex.b - .4); // bricks burn to different reds
    wall *= 1. - .20 * smoothstep(.55, .95, streak) * smoothstep(0., 6., vWall.z - vQ.y + 4.);
    vec3 wallN = normalize(n + (t * (tex.r * 2. - 1.) + vec3(0., 1., 0.) * (tex.g * 2. - 1.)) * .8 * close_);

    if (unit.x >= 0.) { wallN = unitN; wall = unit; }
    vec3 amb = skylight(vW, wallN, seen), c;
    bool street = vWall.y < .1 && vQ.y < 4.8, blank = unit.x >= 0. || inner || vBays < .5 || vQ.y > vWall.z - (vWall.z > 8. ? .15 : 0.);
    if (blank) {
      c = wall * (amb + uSunLight * max(dot(wallN, uSun), 0.) * lit) * (inner ? .8 : 1.);
    } else {
      /* ---- one window and the piece of wall around it */
      vec2 cell = street ? vec2(0.) : vec2(len / vBays, P2.y), q = street ? vQ : vec2(vQ.x, vQ.y - 4.8), lo, hi, panes; float reach, rim, panel, shopW = 1., shopK = 0., shopH = 0., h;
      vec3 frame = P5.rgb, trim = P6.rgb; bool tall = street && P0.w > 55.;
      if (street) {
        shopW = len / max(1., floor(len / (tall ? 5.5 : 6.4 + 3. * seed) + .5)); cell = vec2(shopW, 4.8); shopK = floor(q.x / shopW); shopH = h = hash2(vec2(shopK, vWall.w * 91. + seed * 13.));
        lo = vec2(tall ? .10 : .34, tall ? .12 : .46); hi = vec2(shopW - lo.x, tall ? 4.35 : 3.18); reach = tall ? .12 : .30; panes = tall ? vec2(3., 1.) : vec2(4., 1.); rim = .055; panel = 0.; frame = h < .5 ? vec3(.028, .03, .033) : h < .8 ? P5.rgb : vec3(.30, .28, .24);
      } else {
        h = 0.; lo = vec2((1. - P2.z) * .5, P3.x) * cell; hi = vec2(1. - (1. - P2.z) * .5, P3.x + P2.w) * cell;
        if (kind == ${GLASS}. ) { lo = vec2(0.); hi = cell; } if (kind == ${PIERS}.) { lo.y = 0.; hi.y = cell.y; } if (kind == ${BANDS}.) { lo.x = 0.; hi.x = cell.x; }
        reach = P3.y; panes = P3.zw; rim = kind == ${GLASS}. ? .035 : .055; panel = P5.w;
        // every few bays of a block of flats are solid
        if (kind == ${CONDO}.) { float b = floor(q.x / cell.x); if (hash1(b * 3.1 + seed * 77. + floor(vWall.w * 50.)) < .22) { lo.x = .0; hi.x = cell.x * .38; panes.x = 1.; } }
      }
      vec2 id = floor(q / cell), f = q - id * cell; if (!street) h = hash2(id + floor(vec2(seed * 251., vWall.w * 97.)));
      bool open_ = (kind == ${GLASS}. || kind == ${BANDS}.) && !street; // glass runs on past the bay
      float fine = smoothstep(.16, .05, max(px.x, px.y)); // is the depth of a window wider than a pixel?
      Hole w = look(f, open_ ? vec2(-99., lo.y) : lo, open_ ? vec2(99., hi.y) : kind == ${PIERS}. && !street ? vec2(hi.x, 99.) : hi, reach * fine, d, s, n, t);
      vec2 g = mix(f, w.at, fine); if (kind == ${PIERS}. && !street) g.y = mod(g.y, cell.y); if (open_) g.x = mod(g.x, cell.x);
      float hole = (open_ || kind == ${GLASS}. ? 1. : share(q.x, cell.x, lo.x, hi.x, px.x)) * (kind == ${GLASS}. && !street || kind == ${PIERS}. && !street ? 1. : share(q.y, cell.y, lo.y, hi.y, px.y));
      hole = mix(hole, w.in_ ? 1. : 0., fine * step(max(px.x, px.y), .02));

      /* ---- light on the wall; balconies above keep the sun off */
      float shadow = 1., roofed = 1.; float over = balconies && !street ? 1.5 : 0.;
      if (over > 0.) { float up = cell.y - f.y; roofed = .62 + .25 * smoothstep(0., cell.y, up); if (s.z > 0. && s.y > 0.) shadow = mix(1., smoothstep(over - .05, over + .05, up * s.z / max(s.y, .02)), smoothstep(1.2, .3, px.y)); else shadow = 1.; }
      amb *= roofed; vec3 light = amb + uSunLight * max(dot(wallN, uSun), 0.) * lit * shadow;

      /* stone under and over the window */
      if (!street && kind == ${MASONRY}.) {
        float inx = box(f.x, lo.x - .10, hi.x + .10, px.x); float sill = inx * box(f.y, lo.y - .16, lo.y, px.y), lintel = inx * box(f.y, hi.y, hi.y + .24, px.y);
        wall = mix(wall, trim * (tex.b * .6 + .7), max(sill, lintel * step(.3, hash1(seed * 31.))));
        light *= 1. - .30 * inx * box(f.y, lo.y - .30, lo.y - .16, px.y); // the sill's own shadow
        wall *= 1. - .16 * inx * smoothstep(lo.y - 1.1, lo.y - .2, f.y) * step(f.y, lo.y - .16) * (.4 + noise2(vec2(vQ.x * 7., id.y)));
      }
      if (kind == ${GLASS}. && !street) wall = frame;
      c = wall * light;
      if (!street && kind == ${PIERS}.) c *= mix(1., .86, box(f.x, 0., .04, px.x) + box(f.x, cell.x - .04, cell.x, px.x));

      /* ---- what is in the opening */
      if (hole > .002) {
        vec3 inN = w.side ? w.n : n; float litIn = w.sun; vec3 direct = uSunLight * max(dot(inN, uSun), 0.) * lit * shadow * litIn, soft = amb * w.shade;
        vec3 inside;
        if (w.side && fine > .5) {
          vec3 a = street ? frame : kind == ${MASONRY}. ? (w.n.y > .5 ? trim : wall) : mix(frame, wall, .5); inside = a * (soft + direct);
        } else {
          vec2 size = vec2(open_ ? cell.x : hi.x - lo.x, hi.y - lo.y), p = open_ ? vec2(g.x, g.y - lo.y) : g - lo; float low = panel > 0. && !street ? share(kind == ${PIERS}. || kind == ${GLASS}. ? q.y + (g.y - f.y) : p.y, kind == ${PIERS}. || kind == ${GLASS}. ? cell.y : 1e3, 0., panel, px.y) : 0.;
          vec2 one = size / panes; float pane = share(p.x, one.x, rim, one.x - rim, px.x) * share(p.y, one.y, rim * .9, one.y - rim * .9, px.y);
          if (street && !tall) { pane *= 1. - box(p.y, size.y * .80, size.y * .80 + .07, px.y); }
          if (low > 0.) pane = mix(pane, share(p.x, one.x, rim * .6, one.x - rim * .6, px.x) * .98, low);

          /* the glass: what it mirrors, and what is behind it */
          vec2 which = floor(p / one); float melt = smoothstep(.42, 1.1, max(px.x / cell.x, px.y / cell.y)) /* windows stay windows until they are about a pixel */, ph = hash2(which + id * 7. + h * 90.);
          vec3 gn = normalize(n + (1. - melt) * (t * (ph - .5) + vec3(0., 1., 0.) * (hash1(ph * 91.) - .5)) * (office ? .012 : .022));
          float fr = .045 + .955 * pow(1. - max(dot(-view, gn), 0.), 5.); vec3 r = reflect(view, gn); vec3 mirror = mirrored(vW, r, seen, .75);
          float strong = street ? .05 : P4.w; vec3 tint = street ? vec3(.92, .96, .95) : P4.rgb;

          // lights go on one by one; offices by the floor, and a few stay on all night
          float late = uLate; float floorOn = hash2(vec2(id.y, seed * 311.)); float odds = P0.y * (office ? .16 + 1.5 * floorOn * floorOn : .75 + .5 * floorOn) * mix(1., office ? .45 : .22, late);
          float block_ = office ? hash2(vec2(floor(id.x / 4.), id.y) + seed * 90.) : h; float on = mix(step(block_, odds) * step(block_ * .7 + .07, uLamps), odds * uLamps, melt);
          float k = hash1(h * 53. + id.x * .17); vec3 tone = office ? mix(vec3(1., .84, .62), vec3(.90, .96, 1.), hash1(seed * 77.)) : lampTone(k);
          float night_ = 1.75 * (.45 + .75 * mix(k * k, .33, melt)), drawn = step(.48, hash1(h * 23.)) * (office ? .55 : .85), blind = drawn * smoothstep(0., .02, g.y - (lo.y + size.y * (.15 + .75 * hash1(h * 37.))));
          float curtain = office ? 0. : step(.5, hash1(h * 43.)) * smoothstep(.30, .33, abs((g.x - lo.x) / max(size.x, .1) - .5)); float cloth = mix(max(blind, curtain), drawn * .45, melt);
          vec3 behind; float near_ = smoothstep(260., 70., far) * (1. - melt);
          vec3 indoors = (soft + direct * .35) * .055 + (office ? vec3(.05, .052, .05) * step(.35, floorOn) : vec3(0.)) * (1. - uLamps);
          vec3 rm = vec3(.42); if (near_ > 0.) rm = mix(rm, room(vec3(g.x, g.y, .05), d, street ? vec3(shopW, 3.6, tall ? 14. : 8.) : vec3(cell.x, cell.y - .2, office ? 8. : 4.6), street ? shopH : h), near_);
          if (street) {
            vec3 warm = mix(vec3(1., .78, .52), vec3(1., .95, .86), hash1(shopH * 31.)); float shut = step(hash1(shopH * 17.), .18 + .55 * late);
            behind = rm * (.45 + .55 * noise2(vec2(g.x * 1.3 + shopK * 9., g.y * 2.2))) * (indoors * 3. + warm * mix(.30, 1.15, uLamps) * mix(1., .06, shut)); cloth = 0.; strong = .05;
          } else {
            behind = rm * (indoors * 2.2 + tone * on * night_ * 1.25);
            vec3 weave = vec3(.70, .68, .63) * (.86 + .14 * step(.5, fract(g.y * 9.))); behind = mix(behind, weave * ((soft + direct) * .34 + tone * on * night_ * .42), cloth * .94);
          }
          vec3 shine = mirror + uSunLight * lit * litIn * shadow * (pow(max(dot(r, uSun), 0.), 1400.) * 34. + pow(max(dot(r, uSun), 0.), 90.) * .35);
          vec3 seeThrough = behind * tint * (1. - fr); vec3 pan = kind == ${GLASS}. ? tint * vec3(.045, .05, .055) * (soft + direct) : frame * (soft + direct) * 1.2;
          seeThrough = mix(seeThrough, pan, low); float shiny = mix(1., kind == ${GLASS}. ? .9 : .12, low);
          vec3 glassy = seeThrough * (1. - strong * shiny) + shine * mix(fr, 1., strong * .9) * tint * shiny;
          vec3 bars = (street ? frame : frame) * (soft + direct);
          inside = mix(bars, glassy, clamp(pane, 0., 1.));
        }
        c = mix(c, inside, hole);
      }

      /* ---- over the shop window: its sign, or the lobby's canopy */
      if (street) {
        float x = f.x; vec3 boardLight = amb + uSunLight * max(dot(n, uSun), 0.) * lit; h = shopH;
        if (!tall) {
          float plank = box(x, .22, shopW - .22, px.x) * box(vQ.y, 3.34, 4.22, px.y) * step(.12, h); vec3 hue = .5 + .5 * cos(6.283 * (hash1(h * 3.7) + vec3(0., .33, .67))); hue = mix(vec3(dot(hue, vec3(.33))), hue, .62);
          vec3 ground = h < .45 ? vec3(.025, .027, .03) : h < .62 ? vec3(.55, .53, .48) : hue * hue * .34; vec3 ink = h > .45 && h < .62 ? vec3(.05) : mix(vec3(.9), hue, step(.8, hash1(h * 8.)));
          vec2 mid = vW.xz - t.xz * (f.x - shopW * .5); for (int i = 0; i < 32; i++) if (distance(uDoors[i], mid) < shopW * .5 + 1.9) plank = 0.; // the shop with a project's door
          float word = floor(hash1(h * 61.) * 32.); vec2 at = vec2((x - shopW * .5) / 2.5 + .5, (vQ.y - 3.78) / .88 * .70 + .5); float ink_ = 0.;
          if (at.x > 0. && at.x < 1. && at.y > 0. && at.y < 1.) ink_ = texture(uShops, vec2((mod(word, 4.) + at.x) / 4., 1. - (floor(word / 4.) + 1. - at.y) / 8.)).r;
          vec3 board = mix(ground, ink, ink_) * boardLight; float lightbox = step(.5, hash1(h * 19.)); board += uLamps * mix(ink * ink_ * 1.5, mix(ground * 1.1, ink * 1.3, ink_), lightbox * step(.45, h)) * .9; board *= .75 + .25 * smoothstep(3.30, 3.42, vQ.y);
          c = mix(c, board, plank); c *= mix(1., .62, box(vQ.y, 3.18, 3.36, px.y) * hole * 0. + box(vQ.y, 3.18, 3.34, px.y));
        } else c = mix(c, P5.rgb * 1.4 * boardLight + uLamps * vec3(1., .82, .6) * .25 * box(vQ.y, 4.36, 4.42, px.y), box(vQ.y, 4.35, 4.8, px.y));
      }
      if (uLying > .01 && !street && kind == ${MASONRY}.) c = mix(c, vec3(.8, .82, .86) * light * 1.2, uLying * .8 * box(f.y, lo.y - .05, lo.y + .03, px.y) * box(f.x, lo.x - .08, hi.x + .08, px.x));
    }
    // dirt and splashes near the ground; rain darkens stone
    c *= 1. - .30 * smoothstep(2.2, 0., vQ.y - vWall.y) * step(vWall.y, .1); c *= 1. - .22 * uWet * (1. - smoothstep(.3, .6, P4.w)) * (street ? .5 : 1.);
    color = vec4(haze(c, vW), 1.);
  }
`;
