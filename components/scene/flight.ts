import * as THREE from "three";
import { ACTS, AT_REST, atDoor, doorPoint, inKitchen, inRoom, inside, mix, opening, Route, street, type Door, type Moment } from "./tour";

/**
 * Flying straight from one place to another, instead of along the scroll
 * route: up over the roofs and down again, or home: down in front of the tower,
 * level through the open window, onto your feet, to the chair, and sit.
 *
 * Every trip, however long, is one line through moments in time, with a speed
 * that never jumps and only drops to nothing where somebody would really stand
 * still. (Made of separate moves that each ease in and out, the camera would
 * stop and start at every join.)
 */

export type Flight = { at(k: number): Moment; seconds: number };
type HeightAt = (x: number, y: number) => number;

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const wrap = (d: number) => ((((d % 360) + 540) % 360) - 180);
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const ahead = (p: Moment) => ({ x: Math.sin(rad(p.turn)), y: Math.cos(rad(p.turn)) });
const apart = (a: Moment, b: Moment) => Math.hypot(b.x - a.x, b.y - a.y, b.up - a.up);

/** The hands' work, counted 0 to 4: reach, hold, let go; 0 and 4 are both out of sight */
const WORK = ["hand", "grab", "sip", "knob", "carafe", "take"] as const;
const PHASES = new Set<string>(WORK);
/**
 * From one count of a hand's work towards another. Back to rest from something held, the hand carries on
 * and lets go (it never plays its work backwards); from a mere reach it simply draws back. From rest to
 * done, it stays out of sight.
 */
export function phaseMix(a: number, b: number, k: number) {
  if (b <= 1 && a > 1) return k >= 1 ? b : mix(a, 4, k);
  if (a <= 0 && b >= 4) return k >= 1 ? 4 : 0;
  return mix(a, b, k);
}
export const blend = (a: Moment, b: Moment, k: number): Moment => {
  const out: Moment = {
    x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), up: mix(a.up, b.up, k),
    turn: a.turn + wrap(b.turn - a.turn) * k, tilt: mix(a.tilt, b.tilt, k), fov: mix(a.fov, b.fov, k), open: mix(a.open, b.open, k),
  };
  for (const f of ACTS) out[f] = (PHASES.has(f) ? phaseMix : mix)(a[f] ?? AT_REST[f], b[f] ?? AT_REST[f], k);
  return out;
};
/** Out in the city nobody is holding anything, and the chair is pushed in at home. */
const AWAY = { ...AT_REST };

/* ---------------------------------------------------------------- in time */

/** How quickly a flight picks up from standing still, and slows down to it: the time it takes grows with
 * the fourth root of the way, so a short hop is not a crawl and a long one not a blur. */
const PICK_UP = 8;
const SLOW_DOWN = 5.6;
/** The middle of a long way takes about this many seconds, whatever its length; and degrees a second round a bend */
const CRUISE = 3.6;
const BEND = 85;

/**
 * Moments, each with the time it is reached, and a smooth line through them. `to` is a move on the spot,
 * `walk` one with footsteps, `fly` a way through the air at its own pace.
 */
class Trip {
  private keys: (Moment & { s: number })[] = [];
  /** Hands' work that has been done once already: the second time counts on from 4 */
  private done: Partial<Record<(typeof WORK)[number], number>> = {};
  private t = 0;
  at: Moment;
  constructor(from: Moment) {
    this.at = { ...AT_REST, ...from };
    // (a hand that is done with its work is free for the next)
    for (const f of WORK) if (this.at[f]! >= 3.999) this.at[f] = 0;
    this.put(this.at, 0);
  }
  private put(m: Moment, seconds: number) {
    const before = this.keys[this.keys.length - 1];
    this.t += seconds;
    const key = { ...AT_REST, ...m, s: this.t };
    // the short way round, counted on from where the view is
    if (before) key.turn = before.turn + wrap(m.turn - before.turn);
    for (const f of WORK) key[f] = (m[f] ?? 0) + (this.done[f] ?? 0);
    this.keys.push(key);
    this.at = { ...AT_REST, ...m };
  }
  /** Turn, lean, reach, lift: everything not mentioned stays as it is */
  to(more: Partial<Moment>, seconds: number) {
    const next = { ...this.at, ...more };
    // (from wherever an interrupted trip left off: never faster than a person moves)
    this.put(next, Math.max(seconds, inside(this.at) && inside(next) ? apart(this.at, next) / 2.2 : 0, Math.abs(wrap(next.turn - this.at.turn)) / 190));
    return this;
  }
  /** Walking there in a number of steps */
  walk(more: Partial<Moment>, steps: number, seconds: number) {
    return this.to({ ...more, step: (this.at.step ?? 0) + steps }, seconds);
  }
  /** This hand is free again, for more work later */
  again(f: (typeof WORK)[number]) {
    this.done[f] = (this.done[f] ?? 0) + 4;
    this.at = { ...this.at, [f]: 0 };
    return this;
  }
  /** Along a way through the air, setting off at `from` metres a second and arriving at `to` */
  fly(way: Moment[], from: number, to: number) {
    const { hand, grab, sip, knob, carafe, take, step } = this.at;
    const path = [this.at, ...way.map((p) => ({ ...p, hand, grab, sip, knob, carafe, take, step }))];
    const n = path.length;
    const gone = [0];
    for (let i = 1; i < n; i++) gone.push(gone[i - 1] + Math.max(1e-4, apart(path[i - 1], path[i])));
    const whole = gone[n - 1];
    const speed = gone.map((s, i) => {
      const a = path[Math.max(0, i - 1)];
      const b = path[Math.min(n - 1, i + 1)];
      const bend = (Math.abs(wrap(b.turn - a.turn)) + Math.abs(b.tilt - a.tilt)) / Math.max(0.05, gone[Math.min(n - 1, i + 1)] - gone[Math.max(0, i - 1)]);
      return Math.min(Math.max(150, whole / CRUISE), from + PICK_UP * Math.pow(s, 0.75), to + SLOW_DOWN * Math.pow(whole - s, 0.75), BEND / Math.max(1e-4, bend));
    });
    // a bend is seen coming: no braking on the spot
    for (let round = 0; round < 3; round++)
      for (let i = 1; i < n - 1; i++) speed[i] = Math.min(speed[i], (speed[i - 1] + speed[i] + speed[i + 1]) / 3);
    for (let i = 1; i < n; i++) {
      const s = gone[i] - gone[i - 1];
      // (from and to a standstill the mean speed of a stretch is a quarter of its end's: the fourth root again)
      const v = i === 1 && from < 0.5 ? speed[1] / 4 : i === n - 1 && to < 0.5 ? speed[n - 2] / 4 : (speed[i - 1] + speed[i]) / 2;
      this.put(path[i], s / Math.max(0.3, v));
    }
    return this;
  }
  get seconds() {
    return this.t;
  }
  end(): Flight {
    const { keys } = this;
    const route = new Route(keys as ConstructorParameters<typeof Route>[0]);
    const total = Math.max(0.01, this.t);
    /** Where the mug belongs changes at once, while it is in your hand: on from each moment it is the next one's */
    const cupAt = (t: number) => keys[Math.max(0, keys.findIndex((key) => key.s >= t))].cupAt ?? 0;
    return {
      seconds: total,
      at: (k) => {
        const t = Math.min(1, Math.max(0, k)) * total;
        const m = route.at(t);
        m.cupAt = cupAt(t);
        // a hand's second job counts on from 4: back to 0 to 4 (4 is as far out of sight as 0)
        for (const f of WORK) {
          const v = m[f] ?? 0;
          if (v > 4) m[f] = v - 4 * Math.ceil(v / 4 - 1);
        }
        // walking: the head dips a little with each step and sways from foot to foot, as much as you really walk
        const pace = (route.at(t + 0.06).step! - route.at(t - 0.06).step!) / 0.12;
        const much = Math.min(1, Math.max(0, pace / 1.3));
        if (much > 0.01) {
          const step = m.step ?? 0;
          const side = Math.sin(Math.PI * step) * 0.012 * much;
          const a = rad(m.turn);
          m.up -= 0.017 * much * (1 + Math.cos(2 * Math.PI * step)) * 0.5;
          m.x += Math.cos(a) * side;
          m.y -= Math.sin(a) * side;
        }
        return m;
      },
    };
  }
}

/* ------------------------------------------------------------- in the air */

const line = (a: Moment, b: Moment, n: number) => Array.from({ length: n }, (_, i) => blend(a, b, (i + 1) / n));

/** Down in King Street, below the roofs on both sides */
const inStreet = (p: Moment) => p.up < 30 && Math.abs(p.y - street(p.x)) < 22;

/** Over the roofs: up from `a`, across, and down into `b` moving the way it looks. */
function overhead(a: Moment, b: Moment, heightAt: HeightAt, glide?: number): Moment[] {
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  // (into King Street along the street, whichever way you end up looking)
  const down = inStreet(b);
  const f = down ? { x: Math.sign(ahead(b).x) || 1, y: 0 } : ahead(b);
  const back = Math.min(span * 0.38, glide ? 230 : 140);
  const n = 110;
  /** The line at a given height for its middle: straight up at first, and in along the view of `b` at the end */
  const curve = (top: number) => {
    const p1 = { x: a.x, y: a.y, up: top };
    const p2 = { x: b.x - f.x * back, y: down ? street(b.x - f.x * back) : b.y - f.y * back, up: glide ? Math.max(b.up + back * glide, mix(b.up, top, 0.4)) : mix(b.up, top, 0.75) };
    return Array.from({ length: n }, (_, i) => {
      const t = (i + 1) / n;
      const u = 1 - t;
      const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
      return { x: w[0] * a.x + w[1] * p1.x + w[2] * p2.x + w[3] * b.x, y: w[0] * a.y + w[1] * p1.y + w[2] * p2.y + w[3] * b.y, up: w[0] * a.up + w[1] * p1.up + w[2] * p2.up + w[3] * b.up };
    });
  };
  // high enough to pass well over every roof under the line itself, and beside it
  let top = Math.max(a.up, b.up) + Math.min(60, span * 0.1);
  let points = curve(top);
  for (let round = 0; round < 10; round++) {
    let short = 0;
    for (const p of points) {
      const near = Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(p.x - b.x, p.y - b.y));
      // (setting off from a street, or down in front of a wall, there are walls close by, and that is fine)
      if (near < 22) continue;
      const room = mix(5, 24, smooth(22, 130, near));
      const roof = Math.max(heightAt(p.x, p.y), heightAt(p.x + 9, p.y), heightAt(p.x - 9, p.y), heightAt(p.x, p.y + 9), heightAt(p.x, p.y - 9));
      short = Math.max(short, roof + room - p.up);
    }
    if (short <= 0) break;
    top += short * 1.5 + 4;
    points = curve(top);
  }
  const out: Moment[] = points.map((p, i) => {
    const t = (i + 1) / n;
    return { ...p, turn: 0, tilt: 0, fov: mix(mix(a.fov, b.fov, t), Math.max(a.fov, b.fov, 56), smooth(0, 0.3, t) * (1 - smooth(0.65, 1, t))), open: 1, ...AWAY };
  });
  // look where you are going in the middle, and where you arrive at the end
  const path = [a, ...out];
  const looks = path.map((_, i) => {
    const t = i / n;
    const q = path[Math.min(n, i + 6)];
    const p = path[Math.max(0, i - 1)];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const flat = Math.hypot(dx, dy);
    const course: Moment = { ...path[i], turn: flat > 0.5 ? deg(Math.atan2(dx, dy)) : b.turn, tilt: Math.max(-28, Math.min(6, deg(Math.atan2(q.up - p.up, Math.max(flat, 1))) * 0.5 - 6)) };
    const early = blend(a, course, span > 60 ? smooth(0.02, 0.34, t) : 0);
    if (!glide) return blend(early, b, smooth(span > 60 ? 0.6 : 0, 1, t));
    // home: eyes on the window, or on a point a little way in behind it
    const [x, y, up] = [b.x + f.x * 7 - path[i].x, b.y + f.y * 7 - path[i].y, b.up - 0.6 - path[i].up];
    return blend(early, { ...b, turn: deg(Math.atan2(x, y)), tilt: deg(Math.atan2(up, Math.hypot(x, y))) }, smooth(0.42, 0.86, t));
  });
  return out.map((p, i) => ({ ...p, turn: looks[i + 1].turn, tilt: looks[i + 1].tilt }));
}

/** Along the middle of the street, off one pavement and onto the other at the ends */
const along = (a: Moment, b: Moment): Moment[] =>
  line(a, b, 40).map((p, i) => {
    const k = (i + 1) / 40;
    return { ...p, y: mix(p.y, street(p.x), smooth(0, 0.16, k) * (1 - smooth(0.84, 1, k))) };
  });

/** Straight there if it is close, else over the roofs. */
function toward(a: Moment, b: Moment, heightAt: HeightAt) {
  if (Math.hypot(b.x - a.x, b.y - a.y) >= 90 || (Math.abs(b.up - a.up) > 60 && !inside(b))) return overhead(a, b, heightAt);
  return inStreet(a) && inStreet(b) ? along(a, b) : line(a, b, 30);
}

/* ---------------------------------------------------------------- at home */

const FOV = 58;
/** A place in the room, eyes at `y` */
const R = (x: number, y: number, z: number, turn: number, tilt: number, more: Partial<Moment> = {}): Partial<Moment> => ({ ...inRoom(x, y, z, turn, tilt, FOV), ...more });

/** In the middle of the open half of the window, where nothing is nearer than a forearm */
const GAP = 0.91;

/** How long each step of opening the window takes: reaching the lever, turning it, pushing, letting go. */
const HANDWORK = [1.15, 0.5, 0.5, 0.5];

/** Out of the room: open the window by hand, as on the way out by scrolling, then out through it. If it is
 * open already, just go to it. */
function leaving(m: Trip, from: Moment, fov: number) {
  const steps = opening(fov).map(([, p, open, hand, chair]) => ({ ...p, open, hand, grab: 0, sip: 0, chair }));
  const hand = from.hand ?? 0;
  if (from.open > 0.9) {
    // nothing left for the hand to do, so it stays where it is (out of sight)
    m.to({ ...steps[steps.length - 1], hand: hand >= 2 && hand < 4 ? 4 : 0, chair: Math.max(from.chair ?? 2, 1) }, 0.9);
  } else {
    // up from the chair on the way to the lever
    if (hand < 0.2 && (from.chair ?? 2) < 0.5) m.to({ ...inRoom(0.25, 1.52, 0.1, 4, -13, mix(from.fov, fov, 0.5)), hand: 0.04, chair: 0.7 }, 0.6);
    // carry on from wherever the hand and the window have got to (a window already ajar stays as open
    // as it is until the hand pushes it)
    let was = m.at.hand ?? 0;
    for (const p of steps.filter((q) => q.hand > hand + 0.01)) {
      const share = Math.min(1, p.hand - was);
      m.to({ ...p, open: Math.max(p.open, from.open) }, Math.max(0.2, HANDWORK[Math.max(0, Math.ceil(p.hand) - 1)] * (share || 0.8)));
      was = p.hand;
    }
  }
  return m.to({ ...inRoom(GAP, 1.66, -1.3, 0, -4, fov), open: 1, chair: 2 }, 0.42).to({ ...inRoom(GAP, 1.75, -2.6, 0, -4, fov) }, 0.36);
}

/** Standing behind the pushed-in chair, the right hand hooked over its back, pulled out, round it, and sit down at the desk. */
function sitDown(m: Trip, desk: Moment) {
  // (the hand is on its way as the last step lands; the window, if open behind you, swings shut on the way)
  m.walk(R(0.6, 1.61, 1.0, 296, -22, { open: 0.25 }), 1, 0.72)
    .walk(R(0.05, 1.62, 1.18, 358, -38, { open: 0, grab: 0.4 }), 1, 0.82)
    .to({ ...R(0.05, 1.6, 1.16, 360, -42), grab: 1 }, 0.5)
    .to({ ...R(0.05, 1.61, 1.2, 360, -40), grab: 1.5, chair: 1.92 }, 0.28)
    .to({ ...R(0.07, 1.62, 1.46, 362, -33), grab: 3, chair: 1 }, 0.85)
    // letting go on the way round it
    .walk(R(0.56, 1.62, 1.24, 350, -25, { grab: 4 }), 1, 0.66)
    .again("grab")
    .walk(R(0.64, 1.61, 0.62, 344, -24), 1, 0.6)
    .walk(R(0.17, 1.6, 0.36, 357, -28), 1, 0.66);
  // down onto the seat, with the cushion giving a little, then drawn in to the desk
  return m
    .to({ ...R(0.07, 1.36, 0.5, 359, -22) }, 0.36)
    .to({ ...R(0.05, 1.14, 0.585, 360, -13) }, 0.26)
    .to({ ...R(0.05, 1.2, 0.56, 360.4, -11), fov: mix(FOV, desk.fov, 0.5) }, 0.3)
    .to({ ...desk, ...AT_REST, chair: 0, step: m.at.step, door: m.at.door, cupAt: m.at.cupAt, carry: m.at.carry, take: m.at.take, open: 0 }, 0.85);
}

/** A sip from the mug on the desk: the right hand takes it by the handle, up to the lips, and down again. */
function sips(m: Trip) {
  const { tilt } = m.at;
  return m
    .to({ sip: 1 }, 0.85)
    .to({ sip: 1.7, tilt: tilt + 1 }, 0.75)
    .to({ sip: 2.4, tilt: tilt + 3 }, 0.95)
    .to({ sip: 3, tilt }, 0.85)
    .to({ sip: 4 }, 0.6)
    .again("sip");
}

/**
 * Coming home: over the roofs and in along the street to the open window, a steady glide that slows as it
 * nears; level through the open half of the window and over the end of the desk; onto your feet (you see
 * them reach for the floor); round to the chair; pull it out; sit, and draw in; and a sip of coffee.
 */
function arriving(m: Trip, desk: Moment, heightAt: HeightAt, sip: boolean, speed: number) {
  const P = (x: number, y: number, z: number, turn: number, tilt: number, more: Partial<Moment> = {}): Moment => ({ ...inRoom(x, y, z, turn, tilt, FOV), open: 1, ...AWAY, ...more });
  const front = P(GAP, 2.0, -4.2, 180, -5);
  const near = Math.hypot(front.x - m.at.x, front.y - m.at.y) < 60;
  // (from right outside, a little way back and round; from anywhere else over the roofs and in)
  const way = near ? line(m.at, front, 36) : overhead(m.at, front, heightAt, 0.2);
  m.fly(way, speed, 5);
  // (land: -1 in the air with the legs reaching down, 0 as the soles touch, 1 standing)
  m.to(P(GAP, 1.9, -1.15, 180, -9, { land: -1 }), 0.66)
    .to(P(1.06, 1.86, -0.42, 181, -24, { land: -0.85 }), 0.24)
    // the floor, knees giving, and up again, looking down at your own feet
    .to(P(1.36, 1.6, 0.24, 185, -50, { land: 0 }), 0.4)
    .to({ ...R(1.4, 1.39, 0.3, 187, -57), land: 0.5 }, 0.17)
    .to({ ...R(1.4, 1.62, 0.31, 189, -59), land: 1 }, 0.5)
    .to({ ...R(1.4, 1.62, 0.31, 192, -56) }, 0.55)
    .walk(R(1.14, 1.61, 0.62, 238, -24, { open: 0.7 }), 1, 0.85);
  sitDown(m, { ...desk, open: 0 });
  return sip ? sips(m) : m;
}

/** A sip of coffee, at the desk. */
export function drink(seated: Moment): Flight {
  return sips(new Trip({ ...seated, ...AT_REST, chair: 0, open: 0 })).end();
}

/** The worktop in the kitchen where the mug goes, in the room (x, y, z): y is the top of the worktop */
export const COUNTER_CUP = [1.55, 0.92, 7.0] as const;

/**
 * The mug is empty: up from the desk with it, through the door into the kitchen, pour a fresh cup from the
 * carafe, back to the desk, sit, put it down and have a sip.
 */
export function fetchCoffee(seated: Moment): Flight {
  const m = new Trip({ ...seated, ...AT_REST, chair: 0, open: 0 });
  // take the mug and stand up, the chair rolling back
  m.to({ take: 1 }, 0.8)
    .to({ ...R(0.12, 1.4, 0.48, 4, -18), chair: 0.8, take: 1.6, carry: 0.6 }, 0.75)
    .to({ ...R(0.2, 1.62, 0.5, 30, -18), chair: 1, take: 2, carry: 1 }, 0.6)
    // to the door, at the back of the room
    .walk(R(0.66, 1.62, 1.0, 140, -12), 2, 1.25)
    .walk(R(1.12, 1.62, 1.8, 168, -8), 2, 1.05)
    .walk(R(1.5, 1.62, 2.5, 174, -10), 2, 1.0)
    // half a step from the door, its lever in front of the left shoulder, looking down at it
    .walk(R(1.62, 1.6, 2.86, 180, -26, { knob: 0.35 }), 1, 0.75)
    // the left hand on the lever, and the door swings open into the kitchen, a little after it
    .to({ knob: 1 }, 0.55)
    .to({ ...R(1.62, 1.61, 2.9, 180, -22), knob: 2, door: 0.12 }, 0.5)
    .to({ ...R(1.6, 1.62, 3.06, 180, -12), knob: 3, door: 0.75 }, 0.75)
    // through, and to the worktop
    .walk(R(1.53, 1.62, 3.6, 181, -7, { knob: 4, door: 1 }), 1, 0.65)
    .again("knob")
    .walk(R(1.55, 1.62, 4.6, 183, -8), 2, 1.1)
    .walk(R(1.62, 1.62, 5.5, 184, -14), 2, 1.05)
    .walk(R(1.66, 1.62, 6.2, 182, -30), 1, 0.9);
  // put the mug down by the coffee maker
  m.at = { ...m.at, cupAt: 1 };
  m.to({ carry: 0, take: 3 }, 0.85).to({ take: 4 }, 0.5).again("take");
  // the carafe: up, over the mug, pour, and back on the plate
  m.to({ ...R(1.62, 1.6, 6.28, 186, -36), carafe: 1 }, 0.75)
    .to({ carafe: 1.5 }, 0.7)
    .to({ carafe: 1.8, pour: 0.3 }, 0.4)
    .to({ carafe: 2.4, pour: 1 }, 2.1)
    .to({ carafe: 2.5, pour: 0 }, 0.6)
    .to({ carafe: 3 }, 0.75)
    .to({ carafe: 4 }, 0.5)
    .again("carafe");
  // the mug again, full, and back to the room
  m.to({ take: 1 }, 0.75)
    .to({ ...R(1.64, 1.62, 6.12, 188, -18), take: 2, carry: 1 }, 0.85)
    .walk(R(1.6, 1.62, 5.8, 280, -14), 1, 0.85)
    .walk(R(1.56, 1.62, 5.0, 350, -8), 1, 0.85)
    .walk(R(1.5, 1.62, 3.7, 358, -6), 2, 1.25);
  m.at = { ...m.at, cupAt: 0 };
  // the door swings to behind you
  m.walk(R(1.3, 1.62, 2.4, 345, -6, { door: 0.5 }), 2, 1.25)
    .walk(R(0.82, 1.62, 1.25, 338, -14, { door: 0 }), 2, 1.2)
    .walk(R(0.64, 1.61, 0.62, 344, -22), 1, 0.65)
    .walk(R(0.17, 1.6, 0.36, 357, -26), 1, 0.7)
    .to({ ...R(0.07, 1.36, 0.5, 359, -22) }, 0.4)
    .to({ ...R(0.05, 1.14, 0.585, 360, -13) }, 0.28)
    .to({ ...R(0.05, 1.2, 0.56, 360.4, -11), fov: mix(FOV, seated.fov, 0.5) }, 0.32)
    .to({ ...seated, chair: 0, step: m.at.step, take: 2, carry: 1, cupAt: 0, door: 0, open: 0 }, 0.8)
    // down on the coaster, and a sip
    .to({ carry: 0, take: 3 }, 0.85)
    .to({ take: 4 }, 0.5)
    .again("take");
  return sips(m).end();
}

/* ------------------------------------------------------------- the trips */

/** From wherever you are out into the air (by hand, through the window, if you are at home), and how fast
 * you are going by then */
function setOff(from: Moment, fov = 56): [Trip, number] {
  const m = new Trip(from);
  if (!inside(from)) return [m, 0];
  if (inKitchen(from)) backFromKitchen(m);
  leaving(m, inKitchen(from) ? m.at : from, fov);
  return [m, 3.6];
}
function backFromKitchen(m: Trip) {
  m.at = { ...m.at, door: 1, knob: 0, carafe: 0, pour: 0 };
  m.walk(R(1.5, 1.62, 4.2, 360, -6), 2, 1.3).walk(R(1.45, 1.62, 2.9, 360, -6, { cupAt: 0, carry: 0, take: 0 }), 2, 1.2);
}

/** How far out from a door you stand: never where the traffic passes */
const before = (d: Door, most: number) => Math.min(most, Math.max(2.4, d.clear - 0.9));
/** Whether the road runs close by its door, so that the way down to it is steep, from above the streetcars */
const steep = (d: Door) => d.clear < 6.95;

/** Down from over the street to the pavement in front of a door, turning to it on the way */
function down(a: Moment, kerb: Moment, door: Door): Moment[] {
  const far = Math.hypot(kerb.x - a.x, kerb.y - a.y);
  const on = ahead(a);
  const f = { x: Math.sin(rad(door.turn)), y: Math.cos(rad(door.turn)) };
  const go = Math.min(far * 0.45, 14);
  const p1 = { x: a.x + on.x * go, y: a.y + on.y * go, up: a.up - 0.5 };
  // (in over the parked cars, and under the branches)
  const [back, drop] = steep(door) ? [2.6, 6.8] : [5, 3];
  const p2 = { x: kerb.x - f.x * back, y: kerb.y - f.y * back, up: kerb.up + drop };
  return Array.from({ length: 44 }, (_, i) => {
    const t = (i + 1) / 44;
    const u = 1 - t;
    const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    const p = { x: w[0] * a.x + w[1] * p1.x + w[2] * p2.x + w[3] * kerb.x, y: w[0] * a.y + w[1] * p1.y + w[2] * p2.y + w[3] * kerb.y, up: w[0] * a.up + w[1] * p1.up + w[2] * p2.up + w[3] * kerb.up };
    // eyes on the door all the way down
    const aim = { x: door.x - p.x, y: door.y - p.y, up: door.up + 1.7 - p.up };
    const at = { ...kerb, turn: deg(Math.atan2(aim.x, aim.y)), tilt: deg(Math.atan2(aim.up, Math.hypot(aim.x, aim.y))) };
    return { ...blend(a, blend(at, kerb, smooth(0.8, 1, t)), smooth(0, 0.6, t)), ...p };
  });
}

/**
 * Into a project's building: to where its sign is seen from (`view`), down to the pavement in front of its
 * door, which slides open, and on foot into the gallery, to `stand`.
 */
export function into(from: Moment, view: Moment, door: Door, stand: Moment, heightAt: HeightAt): Flight {
  const [m, speed] = setOff(from);
  const D = (x: number, z: number, more: Partial<Moment> = {}): Partial<Moment> => ({ ...atDoor(door, x, 1.68, z, 0, 0, 54), ...more });
  const out = before(door, 6);
  const kerb: Moment = { ...m.at, ...atDoor(door, out < 4 ? 0 : 0.15, 1.72, out, 0, 0, 54), open: 1 };
  const near = Math.hypot(door.x - m.at.x, door.y - m.at.y) < 60 && m.at.up < 40;
  const way = near ? down(m.at, kerb, door) : [...toward(m.at, view, heightAt), ...down(view, kerb, door)];
  m.fly(way, speed, 2.4);
  // the doors notice you a few steps before them
  if (out > 4) m.walk(D(0.08, 3.4, { gate: 0.12 }), Math.round((out - 3.4) / 1.3), (out - 3.4) / 2.2);
  else m.to({ gate: 0.12 }, 0.25);
  m.walk(D(0, 1.3, { gate: 1 }), 2, 1.15).walk(D(0, -1.3), 2, 1.35);
  // and on to the middle of the room, at a stroll
  const { x, z } = doorPoint(door, stand);
  const left = Math.hypot(x - 0.15, z + 3.2);
  return m
    .walk({ ...D(0.15, -3.2), tilt: stand.tilt * 0.5, fov: mix(54, stand.fov, 0.5) }, 2, 1.2)
    .walk({ ...stand, open: 1, gate: 0 }, Math.max(1, Math.round(left / 0.95)), 0.5 + left / 2)
    .end();
}

/** Out again: round, through the door into the street, and up to `to`. */
export function outOf(from: Moment, door: Door, to: Moment, heightAt: HeightAt, sip = true): Flight {
  const m = new Trip({ ...from, step: 0 });
  const D = (x: number, z: number, turn: number, more: Partial<Moment> = {}): Partial<Moment> => ({ ...atDoor(door, x, 1.66, z, turn, 0, 54), ...more });
  // (round by the side where there is nothing to walk into, however far in you had got)
  const { z } = doorPoint(door, from);
  if (z < -3.8) m.walk(D(0.5, -4.4, 110), 1, 0.9);
  if (z < -2) m.walk(D(0.15, -2.6, 174, { gate: 0.1 }), 1, 0.85);
  if (z < 1) m.walk(D(0, 0.2, 180, { gate: 1 }), 2, 1.25);
  const out = before(door, 5);
  m.walk(D(0, Math.min(2.5, out), 180), 2, 1.1);
  if (out > 3) m.to(D(0, out, 178, { gate: 0 }), 0.7);
  else m.to({ gate: 0 }, 0.5);
  // up from the pavement, over the middle of the street, and round to the way you are going
  if (Math.hypot(to.x - m.at.x, to.y - m.at.y) < 60 && to.up < 30) return m.fly(up(m.at, to, steep(door)), 3, 0).end();
  const course = deg(Math.atan2(to.x - m.at.x, to.y - m.at.y));
  const x = m.at.x + Math.sign(to.x - m.at.x) * 9;
  const over: Moment = { ...m.at, x, y: street(x), up: 13, turn: course, tilt: 4, fov: 56 };
  m.fly(up(m.at, over, steep(door)), 3, 14);
  if (inside(to)) return arriving(m, to, heightAt, sip, 14).end();
  return m.fly(overhead(m.at, to, heightAt), 14, 0).end();
}

/** From the pavement out over the street and up, turning towards where it goes */
function up(a: Moment, b: Moment, steeply: boolean): Moment[] {
  const f = ahead(a);
  // (along the street at the end, or it would come in through the house on the corner)
  const g = { x: Math.sign(ahead(b).x) || 1, y: 0 };
  const back = Math.min(12, Math.hypot(b.x - a.x, b.y - a.y) * 0.4);
  const go = steeply ? 1.2 : 7;
  const p1 = { x: a.x + f.x * go, y: a.y + f.y * go, up: steeply ? Math.max(a.up, b.up) : mix(a.up, b.up, 0.6) };
  const p2 = { x: b.x - g.x * back, y: b.y - g.y * back, up: b.up + 0.5 };
  return Array.from({ length: 40 }, (_, i) => {
    const t = (i + 1) / 40;
    const u = 1 - t;
    const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    return { ...blend(a, b, smooth(0.05, 0.9, t)), x: w[0] * a.x + w[1] * p1.x + w[2] * p2.x + w[3] * b.x, y: w[0] * a.y + w[1] * p1.y + w[2] * p2.y + w[3] * b.y, up: w[0] * a.up + w[1] * p1.up + w[2] * p2.up + w[3] * b.up };
  });
}

/** The way from here to there. `heightAt` gives the tallest roof at a plan point; home, `sip` ends it
 * with a sip of coffee. */
export function flight(from: Moment, to: Moment, heightAt: HeightAt, sip = true): Flight {
  if (inside(from) && inside(to)) {
    const m = new Trip(from);
    if (inKitchen(from) && !inKitchen(to)) backFromKitchen(m);
    return m.to({ ...AT_REST, chair: 0, ...to, step: m.at.step }, 1.6).end();
  }
  const [m, speed] = setOff(from);
  if (inside(to)) return arriving(m, to, heightAt, sip, speed).end();
  return m.fly(toward(m.at, to, heightAt), speed, 0).end();
}
