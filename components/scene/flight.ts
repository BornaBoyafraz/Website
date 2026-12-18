import * as THREE from "three";
import { inRoom, inside, mix, travel, type Moment } from "./tour";

/**
 * Flying straight from one place to another, instead of along the scroll
 * route: up over the roofs and down again, or round to the front of the tower
 * and in through the window. The pace starts slow, gathers speed, and comes
 * to a gentle stop.
 */

export type Flight = { at(k: number): Moment; seconds: number };

const rad = THREE.MathUtils.degToRad;
const deg = THREE.MathUtils.radToDeg;
const wrap = (d: number) => ((((d % 360) + 540) % 360) - 180);
const blend = (a: Moment, b: Moment, k: number): Moment => ({
  x: mix(a.x, b.x, k), y: mix(a.y, b.y, k), up: mix(a.up, b.up, k),
  turn: a.turn + wrap(b.turn - a.turn) * k, tilt: mix(a.tilt, b.tilt, k), fov: mix(a.fov, b.fov, k), open: mix(a.open, b.open, k),
});
const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const ahead = (p: Moment) => ({ x: Math.sin(rad(p.turn)), y: Math.cos(rad(p.turn)) });

/** Walk dense samples at a pace set by distance and by how far the view turns. */
function walk(samples: Moment[], seconds?: number): Flight {
  const cost = [0];
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1];
    const b = samples[i];
    cost.push(cost[i - 1] + Math.hypot(b.x - a.x, b.y - a.y, b.up - a.up) + Math.abs(wrap(b.turn - a.turn)) * 0.045 + Math.abs(b.tilt - a.tilt) * 0.03);
  }
  const total = cost[cost.length - 1];
  return {
    seconds: seconds ?? Math.min(7.5, Math.max(1.8, 1.8 + 1.05 * Math.log2(1 + total / 60))),
    at(k) {
      const want = total * travel(Math.min(1, Math.max(0, k)));
      let i = 1;
      while (i < cost.length - 1 && cost[i] < want) i++;
      const span = Math.max(1e-6, cost[i] - cost[i - 1]);
      return blend(samples[i - 1], samples[i], Math.min(1, Math.max(0, (want - cost[i - 1]) / span)));
    },
  };
}

const line = (a: Moment, b: Moment, n: number, shape = (k: number) => k) => Array.from({ length: n }, (_, i) => blend(a, b, shape((i + 1) / n)));

/** Over the roofs: up from `a`, across, and down into `b` moving the way it looks. */
function overhead(a: Moment, b: Moment, heightAt: (x: number, y: number) => number): Moment[] {
  const span = Math.hypot(b.x - a.x, b.y - a.y);
  let tallest = 0;
  for (let d = 0; d <= span; d += 8) {
    const k = span ? d / span : 0;
    tallest = Math.max(tallest, heightAt(mix(a.x, b.x, k), mix(a.y, b.y, k)));
  }
  // the middle of the curve must clear the tallest roof on the way
  const clear = Math.max(Math.max(a.up, b.up) + Math.min(40, span * 0.08), tallest + 28);
  const top = Math.max(Math.max(a.up, b.up), (8 * clear - a.up - b.up) / 6);
  const f = ahead(b);
  const back = Math.min(span * 0.35, 140);
  const p1 = { x: a.x, y: a.y, up: top };
  const p2 = { x: b.x - f.x * back, y: b.y - f.y * back, up: mix(b.up, top, 0.75) };
  const n = 90;
  const out: Moment[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    const w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
    const p = { x: w[0] * a.x + w[1] * p1.x + w[2] * p2.x + w[3] * b.x, y: w[0] * a.y + w[1] * p1.y + w[2] * p2.y + w[3] * b.y, up: w[0] * a.up + w[1] * p1.up + w[2] * p2.up + w[3] * b.up };
    out.push({ ...p, turn: 0, tilt: 0, fov: mix(a.fov, Math.max(a.fov, b.fov, 56), smooth(0, 0.3, t) * (1 - smooth(0.65, 1, t))), open: 1 });
  }
  // look where you are going in the middle, and where you arrive at the end
  const path = [a, ...out];
  for (let i = 1; i < path.length; i++) {
    const t = i / n;
    const q = path[Math.min(path.length - 1, i + 6)];
    const p = path[i - 1];
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const flat = Math.hypot(dx, dy);
    const course: Moment = { ...path[i], turn: flat > 0.5 ? deg(Math.atan2(dx, dy)) : b.turn, tilt: Math.max(-28, Math.min(6, deg(Math.atan2(q.up - p.up, Math.max(flat, 1))) * 0.5 - 6)) };
    const early = blend(a, course, span > 60 ? smooth(0.02, 0.3, t) : 0);
    path[i] = { ...path[i], ...blend(early, b, smooth(span > 60 ? 0.62 : 0, 1, t)), x: path[i].x, y: path[i].y, up: path[i].up, fov: path[i].fov, open: 1 };
  }
  return out.map((_, i) => path[i + 1]);
}

/** Leaving the room: turn to the window and go out through the open sash. */
function leaving(from: Moment, fov: number): Moment[] {
  const turned = { ...inRoom(0.92, 1.6, 0.25, 0, -4, fov), open: 1 };
  const sill = { ...inRoom(0.92, 1.65, -2.4, 0, -3, fov), open: 1 };
  const out = { ...inRoom(0.92, 2.4, -16, 0, -4, fov), open: 1 };
  return [...line(from, turned, 24, (k) => k), ...line(turned, sill, 14), ...line(sill, out, 20)];
}

/** Coming home, in three parts: round to the front of the tower, slowing to a stop facing it;
 * in through the open window; and round to sit at the desk, shutting the window. */
function arriving(at: Moment, desk: Moment, heightAt: (x: number, y: number) => number) {
  const fov = 58;
  const front = { ...inRoom(0.92, 2.1, -32, 180, -2, fov), open: 1 };
  const sill = { ...inRoom(0.92, 1.68, -2.2, 180, -4, fov), open: 1 };
  const indoors = { ...inRoom(0.9, 1.6, -0.35, 180, -6, fov), open: 1 };
  const seated = { ...desk };
  const turn = Array.from({ length: 40 }, (_, i) => {
    const k = (i + 1) / 40;
    const p = blend(indoors, seated, smooth(0, 1, k));
    // round past the plant, the short way
    return { ...p, turn: indoors.turn + wrap(seated.turn - indoors.turn - 1e-3) * smooth(0, 0.75, k), open: 1 - smooth(0.35, 1, k) };
  });
  return {
    there: overhead(at, front, heightAt),
    inside: [...line(front, sill, 34, (k) => k), ...line(sill, indoors, 12)],
    sit: turn,
  };
}

/** Several flights one after the other, each easing in and out. */
function chain(parts: Flight[]): Flight {
  const total = parts.reduce((s, f) => s + f.seconds, 0);
  return {
    seconds: total,
    at(k) {
      let t = Math.min(1, Math.max(0, k)) * total;
      for (const f of parts) {
        if (t <= f.seconds || f === parts[parts.length - 1]) return f.at(Math.min(1, t / f.seconds));
        t -= f.seconds;
      }
      return parts[parts.length - 1].at(1);
    },
  };
}

/** The way from here to there. `heightAt` gives the tallest roof at a plan point. */
export function flight(from: Moment, to: Moment, heightAt: (x: number, y: number) => number): Flight {
  const fromIn = inside(from);
  const toIn = inside(to);
  if (fromIn && toIn) return walk([from, ...line(from, to, 40, (k) => k)]);
  const start = fromIn ? leaving(from, 56) : [];
  const off = start.length ? start[start.length - 1] : from;
  if (!toIn) return walk([from, ...start, ...overhead(off, to, heightAt)]);
  const home = arriving(off, to, heightAt);
  const there = [from, ...start, ...home.there];
  const front = there[there.length - 1];
  const door = home.inside[home.inside.length - 1];
  return chain([walk(there), walk([front, ...home.inside], 3.0), walk([door, ...home.sit], 2.2)]);
}
