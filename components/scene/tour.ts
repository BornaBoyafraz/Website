import * as THREE from "three";

/**
 * The route: from the desk, out of the window, down King Street, up over the
 * city at night and back to the desk. Plan coordinates are metres, x east and
 * y north of the CN Tower; `up` is height; `turn` is a compass bearing.
 */
export type Pose = { x: number; y: number; up: number; turn: number; tilt: number; fov: number };
export type SectionId = "home" | "about" | "skills" | "latest" | "projects" | "index" | "contact";
export type BoardId = "about" | "skills" | "latest";
export const SECTIONS: SectionId[] = ["home", "about", "skills", "latest", "projects", "index", "contact"];
export const BOARDS: BoardId[] = ["about", "skills", "latest"];

/** The apartment: where the room's origin sits, and which way its window looks. On the empty lot
 * north of Adelaide, between Bathurst and Tecumseth; the room is on the 31st floor. */
export const HOME = { x: -1264, y: 672, up: 92, turn: 110 };

/** The tower around the room, in room metres: across (x), how far out (ahead) and up from the street. */
export const TOWER = { left: -15.22, right: 15.38, front: 1.1, back: -22.9, floor: 92 / 30, floors: 36, bay: 3.4, mid: 0.08 };

/** A board standing in the city: middle of its lower edge, bearing it faces, width in metres. */
export type Board = { x: number; y: number; up: number; faces: number; wide: number; tall: number; legs: number };
export const BOARD_SPOT: Record<BoardId, Omit<Board, "wide" | "tall">> = {
  about: { x: -1084, y: 467, up: 66, faces: 308, legs: 3 },
  skills: { x: -661, y: 510, up: 18.6, faces: 251, legs: 2.6 },
  latest: { x: -497.6, y: 508, up: 19.6, faces: 270, legs: 0 },
};

export type Layout = {
  w: number;
  h: number;
  portrait: boolean;
  boards: Record<BoardId, Board>;
  /** Share of the screen's width at which the board's text has its own size */
  share: Record<BoardId, number>;
};

/** The MacBook's display in the room: top left, top right, bottom right, bottom left. */
export const DISPLAY = [
  [-0.23778, 0.98156, -0.48584],
  [0.10735, 0.98156, -0.50393],
  [0.11135, 0.77163, -0.42762],
  [-0.23378, 0.77163, -0.40954],
].map((p) => new THREE.Vector3(...(p as [number, number, number])));
/** Its height over its width. */
export const DISPLAY_RATIO = 0.6465;

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
export const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
export const mix = (a: number, b: number, k: number) => a + (b - a) * k;
export const ease = (k: number) => k * k * (3 - 2 * k);
/** Sets off slowly, gathers speed, and slows right down to stop. */
export const travel = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2);

/** A point in the room (x right, y up, z towards you) in plan coordinates. */
export function fromRoom(x: number, y: number, z: number) {
  const a = rad(HOME.turn);
  const ahead = -z;
  return {
    x: HOME.x + Math.sin(a) * ahead + Math.cos(a) * x,
    y: HOME.y + Math.cos(a) * ahead - Math.sin(a) * x,
    up: HOME.up + y,
  };
}
/** The other way: a plan point in room metres (x right, y up from the floor, z towards the back). */
export function roomPoint(p: { x: number; y: number; up: number }) {
  const a = rad(HOME.turn);
  const dx = p.x - HOME.x;
  const dy = p.y - HOME.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: p.up - HOME.up, z: -(dx * Math.sin(a) + dy * Math.cos(a)) };
}
/** Inside the room itself, behind the window glass. */
export function inside(p: { x: number; y: number; up: number }) {
  const r = roomPoint(p);
  return r.x > -2.4 && r.x < 2.4 && r.y > 0 && r.y < 2.75 && r.z > -0.95 && r.z < 3.4;
}
/** Under the tower, in plan coordinates. */
export function inTower(x: number, y: number, margin = 0) {
  const r = roomPoint({ x, y, up: 0 });
  return r.x > TOWER.left - margin && r.x < TOWER.right + margin && -r.z < TOWER.front + margin && -r.z > TOWER.back - margin;
}
export const roomMatrix = new THREE.Matrix4()
  .makeRotationY(-rad(HOME.turn))
  .setPosition(HOME.x, HOME.up, -HOME.y);

export const inRoom = (x: number, y: number, z: number, turn: number, tilt: number, fov: number): Pose => ({
  ...fromRoom(x, y, z),
  turn: HOME.turn + turn,
  tilt,
  fov,
});

/** Looking at the desk. Narrow screens stand closer and look a little down. */
export function deskPose({ w, h, portrait }: Layout, night = false): Pose {
  const aspect = w / h;
  if (portrait) {
    const fov = 62;
    // the laptop takes about four fifths of the width
    const far = 0.3456 / 0.86 / (2 * Math.tan(rad(fov / 2)) * aspect);
    return inRoom(-0.062, 0.94 + far * 0.36, -0.44 + far, 0, night ? -13 : -12, fov);
  }
  const fov = aspect < 1.45 ? 54 : 50;
  return inRoom(0.03 + (night ? -0.06 : 0), 1.19, 0.33, 0.7, -8, fov);
}

/** Close enough that the display fills the screen. */
export function screenPose({ w, h }: Layout, fill = 1, fov = 38, under = 0): Pose {
  const corners = DISPLAY;
  const c = corners.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(0.25);
  const right = corners[1].clone().sub(corners[0]);
  const down = corners[3].clone().sub(corners[0]);
  const wide = right.length();
  const tall = down.length();
  const n = down.clone().cross(right).normalize();
  if (n.z < 0) n.negate();
  const t = 2 * Math.tan(rad(fov / 2));
  const fit = Math.max(tall / t, wide / (t * (w / h)));
  const p = c.clone().addScaledVector(n, fit / fill);
  const turn = deg(Math.atan2(-n.x, n.z));
  const tilt = -deg(Math.asin(n.y));
  // `under` pixels at the top belong to the page's own bar
  return inRoom(p.x, p.y, p.z, turn, tilt + (under / 2 / h) * fov, fov);
}

/** Stand in front of a board so that it fills the given share of the screen. */
export function boardPose(l: Layout, id: BoardId): Pose {
  const b = l.boards[id];
  const fov = 46;
  const t = 2 * Math.tan(rad(fov / 2));
  const far = b.wide / (t * (l.w / l.h) * l.share[id]);
  // a little from the side, so it sits in the street instead of on the glass
  const lean = l.portrait ? 0 : { about: 9, skills: -8, latest: -7 }[id];
  const from = rad(b.faces + lean);
  const x = b.x + Math.sin(from) * far;
  const y = b.y + Math.cos(from) * far;
  const mid = b.up + b.tall / 2;
  // push the board aside to leave the street in view
  const aside = l.portrait ? 0 : { about: -9, skills: 9, latest: 8 }[id];
  const tilt = l.portrait ? { about: 0, skills: 1, latest: 1 }[id] : { about: -1.5, skills: -3, latest: -2 }[id];
  return { x, y, up: mid + Math.tan(rad(-tilt)) * far * 0.6, turn: b.faces + lean - 180 + aside, tilt: tilt + (25 / l.h) * fov, fov };
}

/* ------------------------------------------------------------- keyframes */

type Key = Pose & { s: number; open: number };
export type Moment = Pose & { open: number };
const FIELDS = ["x", "y", "up", "turn", "tilt", "fov", "open"] as const;

/** Smooth, never overshooting, through every key (monotone cubic). */
export class Route {
  private slopes: Record<string, number[]> = {};
  constructor(readonly keys: Key[]) {
    for (const f of FIELDS) {
      const n = keys.length;
      const d = keys.slice(1).map((k, i) => (k[f] - keys[i][f]) / Math.max(1e-6, k.s - keys[i].s));
      const m = new Array<number>(n).fill(0);
      for (let i = 1; i < n - 1; i++) {
        if (d[i - 1] * d[i] <= 0) continue;
        const a = keys[i].s - keys[i - 1].s;
        const b = keys[i + 1].s - keys[i].s;
        m[i] = (3 * (a + b)) / ((2 * b + a) / d[i - 1] + (b + 2 * a) / d[i]);
      }
      this.slopes[f] = m;
    }
  }
  at(s: number): Moment {
    const { keys } = this;
    const x = Math.min(keys[keys.length - 1].s, Math.max(keys[0].s, s));
    let i = 0;
    while (i < keys.length - 2 && x > keys[i + 1].s) i++;
    const p = keys[i];
    const q = keys[i + 1];
    const h = Math.max(1e-6, q.s - p.s);
    const k = (x - p.s) / h;
    const out = {} as Moment;
    for (const f of FIELDS) {
      const m = this.slopes[f];
      out[f] =
        p[f] * (2 * k * k * k - 3 * k * k + 1) + m[i] * h * (k * k * k - 2 * k * k + k) +
        q[f] * (-2 * k * k * k + 3 * k * k) + m[i + 1] * h * (k * k * k - k * k);
    }
    return out;
  }
  /** For people who prefer less motion: the nearest place the camera rests. */
  rest(s: number): Moment {
    let best = this.keys[0];
    for (const k of this.keys) if (Math.abs(k.s - s) < Math.abs(best.s - s)) best = k;
    return best;
  }
}

/** A place where the view is worth resting on, as a range of scroll, and how long it takes to get here. */
export type Stop = { from: number; to: number; seconds: number };
export type Marks = {
  /** From the desk to the roofs over the last sign */
  route: Route;
  /** Back at the desk, once the list has covered the screen */
  back: Route;
  /** Scroll range in which the real text lies over each board */
  seen: Record<BoardId, [number, number]>;
  /** Where each sign is in good view */
  signs: number[];
  stops: Stop[];
  /** Out of the window, looking at the city */
  vista: number;
};
export type SignPlace = { x: number; y: number; side: 1 | -1; wide: number };

/** How long a board holds the view, in screens of scrolling */
const REST = 0.24;

export function planRoute(
  l: Layout,
  tops: Record<SectionId, number>,
  signs: SignPlace[],
  street: (x: number) => number
): Marks {
  const H = l.h;
  const keys: Key[] = [];
  const stops: Stop[] = [];
  const put = (s: number, p: Pose, open = 1) => keys.push({ ...p, s, open });
  const rest = (from: number, to: number, seconds: number) => stops.push({ from, to, seconds });
  // nobody stands perfectly still
  const drift = (p: Pose, k: number): Pose => ({ ...p, x: p.x + Math.sin(rad(p.turn)) * k, y: p.y + Math.cos(rad(p.turn)) * k });

  const desk = deskPose(l);
  const lens = l.portrait ? 62 : 54;
  put(0, desk, 0);
  put(H * 0.04, desk, 0);
  rest(0, H * 0.04, 2.6);
  // a phone is too narrow for the coffee, so it gets a moment of its own
  if (l.portrait) {
    const cup = inRoom(0.3, 1.13, 0.08, 1, -19, 58);
    put(H * 0.3, cup, 0);
    put(H * 0.34, cup, 0);
    rest(H * 0.3, H * 0.34, 1.6);
  }
  put(H * 0.55, inRoom(0.60, 1.50, l.portrait ? 0.1 : -0.1, 4, -7, lens), 0.8);
  put(H * 0.78, inRoom(0.88, 1.58, -0.62, 1, -6, lens));
  // out in the air in front of the tower, with the whole city in view
  const vista = inRoom(2.5, 7, -34, 2, -7, l.portrait ? 66 : 58);
  put(H * 0.97, vista);
  put(H * 1.12, drift(vista, 1.2));
  rest(H * 0.97, H * 1.12, 3.6);

  const a = tops.about;
  const about = boardPose(l, "about");
  put(a, about);
  put(a + H * REST, drift(about, 0.9));
  rest(a, a + H * REST, 3.8);

  const k1 = tops.skills;
  const skills = boardPose(l, "skills");
  const wide = l.portrait ? 60 : 50;
  const k0 = a + H * REST;
  put(mix(k0, k1, 0.34), { x: -1004, y: street(-1004) + 2, up: 46, turn: 96, tilt: -14, fov: wide });
  put(mix(k0, k1, 0.66), { x: -838, y: street(-838) + 1, up: 27, turn: 90, tilt: -9, fov: wide });
  put(k1, skills);
  put(k1 + H * REST, drift(skills, 0.8));
  rest(k1, k1 + H * REST, 3.2);

  const k2 = tops.latest;
  const latest = boardPose(l, "latest");
  const k3 = k1 + H * REST;
  // back over the middle of the street before passing the brick building
  put(mix(k3, k2, 0.25), { x: -668, y: street(-668), up: 17, turn: 84, tilt: -5, fov: wide });
  put(mix(k3, k2, 0.55), { x: -604, y: street(-604) - 1, up: 13, turn: 88, tilt: -4, fov: wide });
  put(k2, latest);
  put(k2 + H * REST, drift(latest, 0.7));
  rest(k2, k2 + H * REST, 2.8);

  // down the street, with a glance at every sign
  const p0 = tops.projects;
  const gap = (tops.index - H * 1.15 - p0) / Math.max(1, signs.length - 1);
  const back = l.portrait ? 31 : 24;
  const spots = signs.map((sign, i) => {
    const s = p0 + gap * i;
    // always past the sign before, or it would hang in front of this one
    const x = Math.max(sign.x - back, i ? signs[i - 1].x + 3 : -1e9);
    const far = sign.x - x;
    const fov = l.portrait ? 62 : 50;
    // a phone sees further along the wall, so it stands across the street, clear of the corners
    const y = street(x) - sign.side * (l.portrait ? 5 : 1.2);
    // the sign a little to its own side of the picture, but all of it inside
    const half = deg(Math.atan(Math.tan(rad(fov / 2)) * (l.w / l.h)));
    const aside = Math.min(half * 0.3, half * 0.92 - deg(Math.atan(sign.wide / 2 / far)));
    const turn = 90 - deg(Math.atan2(sign.y - y, far)) + sign.side * aside;
    put(s, { x, y, up: 9.6, turn, tilt: deg(Math.atan(3.4 / far)) * (l.portrait ? 0.75 : 0.5), fov });
    rest(s, s, i ? 1.15 : 2.4);
    return s;
  });

  // up and around, to see where you have been
  const i0 = tops.index;
  const last = signs[signs.length - 1] ?? { x: 300 };
  const x1 = last.x - back;
  put(mix(p0 + gap * (signs.length - 1), i0, 0.5), { x: x1 + 46, y: street(x1 + 46), up: 120, turn: 118, tilt: -10, fov: 52 });
  put(i0, { x: x1 + 70, y: 420, up: 300, turn: 218, tilt: -17, fov: 54 });

  const c0 = tops.contact;
  const again = deskPose(l, true);
  const reading = l.portrait ? again : screenPose(l, 0.72, 42);
  rest(i0, Math.max(i0, c0 - H), 1.6);
  rest(c0 - 2, c0 + H * 2, 1.4);
  return {
    route: new Route(keys),
    back: new Route([
      { ...again, s: i0 + 1, open: 0 },
      { ...again, s: c0 - H * 0.75, open: 0 },
      { ...reading, s: c0 - H * 0.02, open: 0 },
      { ...reading, s: c0 + 1, open: 0 },
    ]),
    seen: {
      about: [a - H * 0.35, a + H * 0.8],
      skills: [k1 - H * 0.35, k1 + H * 0.75],
      latest: [k2 - H * 0.35, k2 + H * 1.1],
    },
    signs: spots,
    stops,
    vista: H * 0.97,
  };
}

/** Stand in the street in front of a sign, leaving room for the panel. */
export function signPose(l: Layout, at: THREE.Vector3, size: { wide: number }, street: (x: number) => number, panel: { w: number; h: number }): Pose {
  const fov = 44;
  const t = Math.tan(rad(fov / 2));
  const aspect = l.w / l.h;
  const freeW = l.portrait ? 1 : Math.max(0.35, 1 - panel.w / l.w);
  const freeH = l.portrait ? Math.max(0.3, 1 - panel.h / l.h) : 1;
  const far = Math.max(11, size.wide / (2 * t * aspect * freeW * (l.portrait ? 0.8 : 0.5)));
  const x = at.x - far;
  // well out in the street, clear of corners that stick out before the sign
  const y = mix(-at.z, street(x), l.portrait ? 1.45 : 0.8);
  const turn = deg(Math.atan2(at.x - x, -at.z - y)) + deg(Math.atan((1 - freeW) * t * aspect));
  const tilt = deg(Math.atan((at.y - 8) / far)) - deg(Math.atan((1 - freeH) * t)) * (l.portrait ? 1 : 0);
  return { x, y, up: 8, turn, tilt, fov };
}

/** Blend two poses, turning the short way round. */
export function mixPose(a: Pose, b: Pose, k: number): Pose {
  const d = ((((b.turn - a.turn) % 360) + 540) % 360) - 180;
  return {
    x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), up: mix(a.up, b.up, k),
    turn: a.turn + d * k, tilt: mix(a.tilt, b.tilt, k), fov: mix(a.fov, b.fov, k),
  };
}

/** CSS transform that lays a w by h element over four screen points (tl, tr, br, bl). */
export function overlay(w: number, h: number, p: { x: number; y: number }[]): string {
  const [a, b, c, d] = p;
  const dx1 = b.x - c.x, dx2 = d.x - c.x, dx3 = a.x - b.x + c.x - d.x;
  const dy1 = b.y - c.y, dy2 = d.y - c.y, dy3 = a.y - b.y + c.y - d.y;
  const z = dx1 * dy2 - dx2 * dy1;
  const g = (dx3 * dy2 - dx2 * dy3) / z;
  const i = (dx1 * dy3 - dx3 * dy1) / z;
  const m = [
    (b.x - a.x + g * b.x) / w, (b.y - a.y + g * b.y) / w, 0, g / w,
    (d.x - a.x + i * d.x) / h, (d.y - a.y + i * d.y) / h, 0, i / h,
    0, 0, 1, 0,
    a.x, a.y, 0, 1,
  ];
  return `matrix3d(${m.map((v) => +v.toFixed(8)).join(",")})`;
}
