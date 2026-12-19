import { clamp01, mix, travel, type Marks, type Moment } from "./tour";

/**
 * How the camera follows the page. While you scroll it hangs on a spring behind
 * the page; let go between two places, and it glides on to the next. Either
 * way its speed never jumps, and a hard flick does not throw you through the
 * city: there is a limit to how fast it flies.
 */

/** Where along the page the picture is, how fast it goes (pixels a second), and how fast that flies (metres a second) */
export type Eye = { y: number; speed: number; flown: number };
/** On from where the picture is to a place along the page; `push` is the speed it has already, against an even pace */
export type Glide = { from: number; to: number; at: number; time: number; push: number };

/** Metres a second at most, and degrees */
const FAST = 200;
const TURN = 110;

const apart = (a: Moment, b: Moment) => Math.hypot(b.x - a.x, b.y - a.y, b.up - a.up);

/** Where a glide has got to, and whether it is there */
export function gliding(g: Glide, now: number): [y: number, done: boolean] {
  const k = clamp01((now - g.at) / g.time);
  // slowly off from a standstill, or on from the speed there was; and gently to a stop
  const on = g.push * (k * k * k - 2 * k * k + k) + k * k * (3 - 2 * k);
  return [mix(g.from, g.to, mix(travel(k), on, Math.min(1, g.push * 4))), k >= 1];
}

/** One frame nearer the page. `H` is the height of the screen; from `free` on the page itself is what is seen, and nothing lags. */
export function follow(eye: Eye, target: number, dt: number, H: number, marks: Marks, free: number) {
  if (dt <= 0) return;
  // a weight on a spring: no jerk when the wheel starts or stops
  const w = 2 / 0.24;
  const e = 1 / (1 + w * dt + 0.48 * w * w * dt * dt + 0.235 * w * w * w * dt * dt * dt);
  const off = eye.y - target;
  const pull = (eye.speed + w * off) * dt;
  let { y, speed } = eye;
  speed = (speed - w * pull) * e;
  let next = target + (off + pull) * e;
  if (Math.max(y, target) < free) {
    const way = Math.sign(next - y) || 1;
    const here = marks.route.at(y);
    const there = marks.route.at(y + way * 6);
    const metres = Math.max(1e-6, apart(here, there) / 6);
    const degrees = Math.max(1e-6, (Math.abs(there.turn - here.turn) + Math.abs(there.tilt - here.tilt)) / 6);
    // picking up over half a second, and braking for the next thing there is to look at
    let stop = -1;
    for (const s of marks.stops) {
      if (way > 0 && s.from > y + 1 && (stop < 0 || s.from < stop)) stop = s.from;
      if (way < 0 && s.to < y - 1 && s.to > stop) stop = s.to;
    }
    const left = stop < 0 ? 1e3 : apart(here, marks.route.at(stop));
    const fly = Math.min(FAST, eye.flown * (1 + 11 * dt) + 420 * dt, 12 + Math.sqrt(900 * left));
    // (further behind than a few screens, it hurries; and it comes in slowly)
    const far = Math.max(1, Math.abs(off) / (H * 2.5));
    const limit = Math.min(Math.min(H * 1.1, fly / metres, TURN / degrees) * far, Math.max(H * 0.3, Math.abs(off) * 3.2));
    if (Math.abs(next - y) > limit * dt) {
      next = y + way * limit * dt;
      speed = way * limit;
    }
    // (the way bends and stretches: what counts is how far this step really goes)
    let gone = apart(here, marks.route.at(next)) / dt;
    for (let i = 0; i < 2 && gone > fly * far && gone > 1; i++) {
      next = y + ((next - y) * fly * far) / gone;
      speed = (next - y) / dt;
      gone = apart(here, marks.route.at(next)) / dt;
    }
    eye.flown = gone;
  }
  y = next;
  if (Math.abs(y - target) < 0.3 && Math.abs(speed) < 4) {
    y = target;
    speed = 0;
  }
  eye.y = y;
  eye.speed = speed;
}
