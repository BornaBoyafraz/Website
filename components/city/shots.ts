import {
  BUILDING_BY_ID,
  DEPTH,
  LAYER_DEPTH,
  aim,
  clamp01,
  ease,
  mix,
  mixCamera,
  type Camera,
  type View,
} from "@/lib/city";

export const SECTIONS = [
  "home",
  "about",
  "skills",
  "latest",
  "projects",
  "index",
  "contact",
] as const;
export type SectionId = (typeof SECTIONS)[number];

/** The window opening on screen, in px. */
export type Opening = { l: number; t: number; w: number; h: number };

export type BoardId = "about" | "skills" | "latest";

/** Where each board is fixed in the photo. `y` is its bottom edge. */
export const BOARD_SPOT: Record<BoardId, { depth: number; x: number; xPortrait: number; y: number }> = {
  about: { depth: DEPTH.front, x: 310, xPortrait: 205, y: 878 },
  skills: { depth: DEPTH.mid, x: 1200, xPortrait: 1200, y: 886.5 },
  latest: { depth: DEPTH.mid, x: 806, xPortrait: 806, y: 690 },
};

export type Layout = {
  view: View;
  opening: Opening;
  /** px per photo unit at which each board is drawn at its natural size */
  boardScale: Record<BoardId, number>;
  boardSize: Record<BoardId, { w: number; h: number }>;
  /** lens zoom once outside, so the photo fills the screen */
  out: number;
};

export function openingFor(w: number, h: number): Opening {
  const portrait = w / h < 0.9;
  const side = portrait ? 18 : Math.max(36, w * 0.055);
  const top = portrait ? 66 : Math.max(62, h * 0.085);
  const below = portrait ? Math.max(236, h * 0.32) : Math.max(168, h * 0.225);
  return { l: side, t: top, w: w - side * 2, h: Math.max(120, h - top - below) };
}

export function viewFor(w: number, h: number, o: Opening): View {
  const portrait = w / h < 0.9;
  const base = portrait
    ? Math.max(o.w / 1780, o.h / 803)
    : Math.max(o.w / 1780, o.h / 1120);
  return { w, h, base, portrait };
}

/** Nav bar and a little air, kept clear when framing the view. */
const BAR = 64;

/** Phones: sideways camera position, and where the name starts in the sky. */
const PORTRAIT_X = 110;
export const NAME_TOP = 20;

/**
 * Where the name hangs in the sky, in photo units on its own plane. `left` is
 * set on phones only; `top` is the highest it can sit without being cropped.
 */
export type NameSpot = { left: number | null; top: number };

export function nameSpot(l: Layout, shots: Record<SectionId, Range>): NameSpot {
  const { view, opening } = l;
  if (view.portrait) {
    const left = 900 + PORTRAIT_X / DEPTH.name - opening.w / view.base / 2 + 20;
    return { left: Math.round(left), top: NAME_TOP };
  }
  const highest = (c: Camera, px: number) =>
    600 + c.y / DEPTH.name - (view.h / 2 - px) / (view.base * c.z);
  return {
    left: null,
    top: Math.round(
      Math.max(
        highest(shots.home.to, opening.t + 16),
        highest(shots.projects.to, BAR + 4)
      )
    ),
  };
}

type Range = { from: Camera; to: Camera; t0: number; t1: number };

/** Camera and time of day at the start and end of every section. */
export function shotsFor(l: Layout): Record<SectionId, Range> {
  const { view, opening, out } = l;
  const { base, portrait, h } = view;
  const z = out;

  // Put photo point (x, y) at screen height `sy` in the far plane.
  const atHeight = (x: number, y: number, sy: number, zoom: number): Camera => ({
    f: 0,
    x: (x - 900) * 1,
    y: y - (sy - h / 2) / (base * zoom) - 600,
    z: zoom,
  });

  // With f = 0 every plane shares one centre, so shift x and y per plane by
  // solving for the far plane and letting the nearer ones drift slightly.
  const wide = (x: number, y: number, sy: number, zoom: number): Camera => {
    const c = atHeight(x, y, sy, zoom);
    return { ...c, x: c.x, y: c.y };
  };

  // On phones, hang the view from the name so it always sits in the sky.
  const home = portrait
    ? {
        f: 0,
        x: PORTRAIT_X,
        y: DEPTH.name * (NAME_TOP + (h / 2 - opening.t - 14) / base - 600),
        z: 1,
      }
    : wide(900, 552, opening.t + opening.h * 0.5, 1);

  const board = (id: BoardId, lift: number): Camera => {
    const spot = BOARD_SPOT[id];
    const s = l.boardScale[id];
    const size = l.boardSize[id];
    const x = portrait ? spot.xPortrait : spot.x;
    const cy = spot.y - size.h / (2 * s) + (lift * h) / s;
    return aim(view, spot.depth, x, cy, s, z);
  };
  const push = (c: Camera, by: number): Camera => ({ ...c, z: c.z * by });

  const about = board("about", portrait ? 0 : 0.035);
  const skills = board("skills", portrait ? -0.01 : 0.01);
  const latest = board("latest", portrait ? 0 : 0.035);

  const pan = (x: number) => wide(x, 520, h * 0.44, z);
  const projects: [Camera, Camera] = portrait
    ? [pan(300), pan(1500)]
    : [wide(900, 560, h * 0.47, z), wide(900, 560, h * 0.47, z * 1.03)];

  return {
    home: { from: home, to: { ...home, z: 1.04 }, t0: 0, t1: 0.06 },
    about: { from: about, to: push(about, 1.025), t0: 0.2, t1: 0.28 },
    skills: { from: skills, to: push(skills, 1.02), t0: 0.44, t1: 0.52 },
    latest: { from: latest, to: push(latest, 1.02), t0: 0.64, t1: 0.7 },
    projects: { from: projects[0], to: projects[1], t0: 0.93, t1: 1 },
    index: {
      from: { ...projects[1], y: projects[1].y + 60 },
      to: { ...projects[1], y: projects[1].y + 120 },
      t0: 1,
      t1: 1,
    },
    contact: { from: { ...home, z: 1.04 }, to: home, t0: 1, t1: 1 },
  };
}

export type Moment = {
  camera: Camera;
  t: number;
  /** 1 while standing inside the room, 0 once outside */
  room: number;
  /** how far the window is open */
  open: number;
  /** section on screen, and progress through leaving it (0 to 1) */
  at: SectionId;
  hold: number;
  leave: number;
};

/** Everything the scroll position says about the scene. */
export function momentAt(
  y: number,
  tops: Record<SectionId, number>,
  shots: Record<SectionId, Range>,
  vh: number,
  jump: boolean
): Moment {
  let i = 0;
  while (i < SECTIONS.length - 1 && y >= tops[SECTIONS[i + 1]]) i++;
  const id = SECTIONS[i];
  const next = SECTIONS[i + 1];
  const shot = shots[id];
  const top = tops[id];
  if (!next) {
    return { camera: shot.from, t: 1, room: 1, open: 0, at: id, hold: 0, leave: 0 };
  }
  const travel = Math.min(vh, (tops[next] - top) * 0.6);
  const leaveAt = tops[next] - travel;
  const hold = clamp01((y - top) / Math.max(1, leaveAt - top));
  let leave = clamp01((y - leaveAt) / travel);
  if (jump) leave = leave > 0.5 ? 1 : 0;

  const k = ease(leave);
  const here = mixCamera(shot.from, shot.to, jump ? 0 : hold);
  const camera = mixCamera(here, shots[next].from, k);
  const t = mix(mix(shot.t0, shot.t1, hold), shots[next].t0, leave);

  let room = 0;
  let open = 1;
  if (id === "home") {
    room = 1 - clamp01(leave / 0.62);
    open = jump ? leave : ease(clamp01((hold - 0.08) / 0.82));
  } else if (next === "contact") {
    room = clamp01((leave - 0.35) / 0.6);
    open = 1 - ease(clamp01((leave - 0.72) / 0.28));
  }
  return { camera, t, room, open, at: id, hold, leave };
}

/** How present a board is: 1 while its section holds, fading in transit. */
export function boardPresence(id: BoardId, m: Moment): number {
  const i = SECTIONS.indexOf(id);
  const at = SECTIONS.indexOf(m.at);
  if (at === i) return 1 - clamp01((m.leave - 0.3) / 0.12);
  if (at === i - 1) return clamp01((m.leave - 0.5) / 0.12);
  return 0;
}

/** Camera for standing right in front of one building and its sign. */
export function buildingShot(
  l: Layout,
  buildingId: string,
  sign: { y: number; h: number },
  panel: { w: number; h: number }
): Camera {
  const b = BUILDING_BY_ID.get(buildingId)!;
  const { view, out } = l;
  const side = !view.portrait && view.w > 820;
  const availW = side ? view.w - panel.w : view.w;
  const availH = (side ? view.h : view.h - panel.h) - BAR;

  // The part of the facade to frame: from the roof or sign down.
  const span = side ? 340 : 230;
  const roof = Math.min(b.box.y0, sign.y) - 10;
  const top = Math.max(roof, sign.y + sign.h - span * 0.7);
  const tall = Math.min(b.box.y1 - top, span);

  const cover = view.base * out;
  const scale = Math.max(
    Math.min((availW * 0.62) / (b.box.x1 - b.box.x0), (availH * 0.86) / tall, cover * 3.4),
    cover * (b.layer === 2 ? 1.7 : 1.15)
  );

  const depth = LAYER_DEPTH[b.layer - 1];
  const cx = (b.box.x0 + b.box.x1) / 2 + (side ? panel.w / 2 / scale : 0);
  const cy = top + tall / 2 - (BAR + availH / 2 - view.h / 2) / scale;

  // Travel at least past the planes in between, so none of them is in the way;
  // the lens makes up the difference.
  const f = Math.max(depth * (1 - cover / scale), [1.58, 0.93, 0][b.layer - 1]);
  return {
    f,
    x: (cx - 900) * depth,
    y: (cy - 600) * depth,
    z: (scale * (depth - f)) / (depth * view.base),
  };
}
