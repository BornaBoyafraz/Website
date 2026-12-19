import type { Passing, Traffic } from "./city/life";

/**
 * What is outside, as it sounds from where you are. High up it is the wind in
 * your ears, coming in gusts, with the city a hum far below; the faster you go
 * the more the air rushes; down in the street the traffic leads, with the cars
 * you see going by on their own side; behind the shut window hardly anything.
 *
 * The recordings are loops made in 3d/tools/sounds.py. They hold only texture:
 * everything slow (gusts, the ebb of the traffic, speed, height, the window) is
 * worked out here, so nothing is ever heard twice. Every value glides to where
 * it should be, so nothing clicks or jumps, whatever the camera does.
 */

export type Air = {
  /** The viewer's head, in plan metres: x east, y north, up from the street */
  eye: { x: number; y: number; up: number };
  /** Which way they look: a compass bearing in degrees */
  turn: number;
  indoors: boolean;
  /** The window, 0 shut to 1 open */
  window: number;
  /** The weather's wind, metres a second */
  wind: number;
  /** 0 dry to 1 pouring */
  rain: number;
  cars: Traffic;
  /** Seconds since the last call, as they really passed */
  dt: number;
};

/** The loops and how many seconds each goes round in */
const LOOPS = { wind: 24, rush: 18, traffic: 30, tyres: 9, engine: 8, streetcar: 12, rain: 11 } as const;
type Loop = keyof typeof LOOPS;
export type Outside = Loop | "gong" | "horn" | "squeal" | "hiss";
/** Everything but the rain, which is only fetched when it rains */
export const OUTSIDE: Outside[] = ["wind", "rush", "traffic", "tyres", "engine", "streetcar", "gong", "horn", "squeal", "hiss"];
/** Seconds of itself each file repeats before and after the loop */
const LEAD = 0.25;

export type Ambience = { air(a: Air): void; stop(): void };

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (a: number, b: number, x: number) => {
  const k = clamp((x - a) / (b - a), 0, 1);
  return k * k * (3 - 2 * k);
};

/** A value of a node that only ever glides. Asked for (nearly) the same again, it does nothing. */
function glider(c: BaseAudioContext, param: AudioParam, start: number) {
  param.value = start;
  let asked = start;
  return (to: number, seconds: number) => {
    if (Math.abs(to - asked) <= Math.abs(asked) * 0.005 + 1e-6) return;
    asked = to;
    param.setTargetAtTime(to, c.currentTime, seconds);
  };
}

/** Something that wanders between -1 and 1 without a pattern, about every `slow` seconds. */
function drift(slow: number) {
  let to = 0;
  let mid = 0;
  let at = 0;
  let wait = 0;
  return (dt: number) => {
    if ((wait -= dt) < 0) {
      wait = slow * (0.4 + Math.random() * 1.2);
      to = Math.random() * 2 - 1;
    }
    const k = 1 - Math.exp(-dt / (slow * 0.3));
    mid += (to - mid) * k;
    return (at += (mid - at) * k);
  };
}

/** The way out of the page: a volume for all of it, and a limiter that only ever holds back the loudest moments. */
export function createWayOut(c: BaseAudioContext) {
  const all = c.createGain();
  const limit = c.createDynamicsCompressor();
  limit.threshold.value = -7;
  limit.knee.value = 6;
  limit.ratio.value = 14;
  limit.attack.value = 0.002;
  limit.release.value = 0.2;
  // (a compressor makes up for what it may take away by playing everything louder: taken back here)
  const back = c.createGain();
  back.gain.value = 0.73;
  all.connect(limit).connect(back).connect(c.destination);
  return { all, volume: glider(c, all.gain, 0) };
}

export function createAmbience(c: BaseAudioContext, to: AudioNode, sound: (name: Outside) => AudioBuffer | undefined): Ambience {
  const sources: AudioBufferSourceNode[] = [];
  const gain = (value = 0) => {
    const node = c.createGain();
    return { node, set: glider(c, node.gain, value) };
  };
  const lowpass = (value: number) => {
    const node = c.createBiquadFilter();
    node.type = "lowpass";
    node.Q.value = -3;
    // (once a block is often enough for a filter that glides, and much less work)
    if ("automationRate" in node.frequency) node.frequency.automationRate = "k-rate";
    return { node, set: glider(c, node.frequency, value) };
  };
  const panner = () => {
    const node = c.createStereoPanner();
    return { node, set: glider(c, node.pan, 0) };
  };

  /** The file with its loop's end running into its beginning; worked on where it lies, they are big */
  const joined = new Set<AudioBuffer>();
  const ring = (name: Loop) => {
    const file = sound(name);
    if (!file || joined.has(file)) return file;
    const from = Math.round(LEAD * file.sampleRate);
    const n = LOOPS[name] * file.sampleRate;
    const over = Math.round(0.06 * file.sampleRate);
    for (let ch = 0; ch < file.numberOfChannels; ch++) {
      const data = file.getChannelData(ch);
      for (let i = 0; i < over; i++) data[from + i] += (data[from + n + i] - data[from + i]) * (1 - i / over);
    }
    joined.add(file);
    return file;
  };
  /** A loop that starts, softly, once its file is there. Gives back how to change its pace. */
  const play = (name: Loop, into: AudioNode) => {
    let pace: ((rate: number, seconds: number) => void) | null = null;
    return () => {
      if (pace) return pace;
      const buffer = ring(name);
      if (!buffer) return null;
      const source = c.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = LEAD;
      source.loopEnd = LEAD + LOOPS[name];
      const arrive = gain();
      source.connect(arrive.node).connect(into);
      source.start(0, LEAD + Math.random() * LOOPS[name]);
      arrive.set(1, 0.5);
      sources.push(source);
      return (pace = glider(c, source.playbackRate, 1));
    };
  };

  /* ---- from the ears inwards: the window or its glass, and before it each thing's own path */
  const glass = [lowpass(400), lowpass(400)];
  const outside = gain(0);
  outside.node.connect(glass[0].node).connect(glass[1].node).connect(to);
  const path = (name: Loop, into: AudioNode, top: number) => {
    const filter = lowpass(top);
    const side = panner();
    const level = gain();
    filter.node.connect(side.node).connect(level.node).connect(into);
    return { top: filter.set, side: side.set, level: level.set, start: play(name, filter.node) };
  };
  const wind = path("wind", outside.node, 600);
  const rush = path("rush", outside.node, 400);
  const traffic = path("traffic", outside.node, 600);
  let rain: ReturnType<typeof path> | null = null; // (it has its own way through the glass: it drums on it)

  /* ---- the vehicles nearest by, each on its own side, with its own voice */
  const street = gain(1);
  const voice = (tram: boolean) => {
    const top = lowpass(4000);
    const side = panner();
    const level = gain();
    top.node.connect(side.node).connect(level.node).connect(street.node);
    const body = gain();
    const motor = gain();
    body.node.connect(top.node);
    motor.node.connect(top.node);
    return {
      tram, top: top.set, side: side.set, level: level.set, body: body.set, motor: motor.set,
      roll: play(tram ? "streetcar" : "tyres", body.node),
      fire: tram ? () => null : play("engine", motor.node),
      /** The one it belongs to, how long it has been left, and what makes it unlike the next */
      car: null as object | null, idle: 0, odd: 1, fastest: 0, v: 0,
    };
  };
  const voices = [voice(false), voice(false), voice(false), voice(false), voice(true)];
  let linked = false;
  let empty = 0;

  /** Something a street does once in a while, from one side */
  const once = (name: Outside, level: number, side: number, pace = 1) => {
    const buffer = sound(name);
    if (!buffer) return false;
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = pace;
    const loud = c.createGain();
    loud.gain.value = level;
    const pan = c.createStereoPanner();
    pan.pan.value = side;
    source.connect(loud).connect(pan).connect(outside.node);
    source.onended = () => pan.disconnect();
    source.start();
    return true;
  };
  const since = { gong: 20, horn: 0, brakes: 0 };
  let nextHorn = 20 + Math.random() * 50;

  /* ---- the gusts, and the slow ebb of the streets */
  const gusts = [drift(7), drift(2.6), drift(0.9)];
  const veer = drift(5);
  const ebb = [drift(14), drift(4)];

  let was: Air["eye"] | null = null;
  const moved = { x: 0, y: 0, up: 0 };
  const going = { x: 0, y: 0, up: 0 };
  let speed = 0;
  let passed = 0;
  /** 0 with your head in the room, 1 out in the open; in between as you go through the window */
  let free = 0;

  /** How loud a vehicle is from here, where from, and the rise or drop of its pitch */
  const heard = { level: 0, far: 0, side: 0, ahead: 0, pitch: 1 };
  const listen = (p: Passing, eye: Air["eye"], turn: number) => {
    const ax = Math.sin(p.turn);
    const ay = Math.cos(p.turn);
    let dx = p.x - eye.x;
    let dy = p.y - eye.y;
    // the nearest part of it: a streetcar is thirty metres long
    const along = clamp(-(dx * ax + dy * ay), -p.long / 2, p.long / 2);
    dx += ax * along;
    dy += ay * along;
    const up = 0.6 - eye.up;
    const flat = Math.hypot(dx, dy);
    const far = Math.max(1, Math.hypot(flat, up));
    const bearing = Math.atan2(dx, dy) - turn;
    const spread = flat / far;
    heard.far = far;
    heard.level = Math.pow(10 / Math.max(far, 5), 1.15) * (1 - Math.pow(Math.min(1, far / p.reach), 3));
    heard.side = Math.sin(bearing) * spread * 0.85;
    heard.ahead = Math.cos(bearing) * spread;
    const nearing = clamp(-(p.v * (ax * dx + ay * dy)) / far, -30, 30);
    const meeting = clamp((going.x * dx + going.y * dy + going.up * up) / far, -90, 90);
    heard.pitch = (343 + meeting) / (343 - nearing);
    return heard;
  };
  const loudness = (p: Passing) => (p.kind === "car" ? 1 : 1.5) * (0.25 + p.v / 12);
  const picked: { p: Passing; level: number }[] = [];

  const vehicles = (a: Air, turn: number, dt: number) => {
    for (const tram of [false, true]) {
      const mine = voices.filter((v) => v.tram === tram);
      picked.length = 0;
      for (const p of a.cars.near) {
        if ((p.kind === "streetcar") !== tram) continue;
        // (whoever has a voice keeps it unless another is clearly louder)
        picked.push({ p, level: listen(p, a.eye, turn).level * loudness(p) * (mine.some((v) => v.car === p.car) ? 1.6 : 1) });
      }
      picked.sort((x, y) => y.level - x.level).splice(mine.length);
      for (const v of mine) {
        const p = v.car && picked.find((x) => x.p.car === v.car)?.p;
        if (!p) {
          v.level(0, 0.14);
          if ((v.idle += dt) > 0.7) v.car = null;
          continue;
        }
        v.idle = 0;
        sing(v, p, listen(p, a.eye, turn));
      }
      for (const { p } of picked) {
        if (mine.some((v) => v.car === p.car)) continue;
        const spare = mine.find((v) => !v.car);
        if (!spare) break;
        Object.assign(spare, { car: p.car, idle: 0, odd: 0.88 + Math.random() * 0.26, fastest: p.v, v: p.v });
      }
    }
    // nothing near for a while: these voices are not even worked out
    empty = a.cars.near.length && !(a.indoors && a.window < 0.02) ? 0 : empty + dt;
    if (linked !== empty < 3) {
      linked = !linked;
      if (linked) street.node.connect(outside.node);
      else street.node.disconnect();
    }
  };

  const sing = (v: (typeof voices)[number], p: Passing, h: typeof heard) => {
    const heavy = p.kind === "truck" || p.kind === "bus";
    v.side(h.side, 0.05);
    // the top goes first with distance, and a little of it behind your head
    v.top((11000 / (1 + h.far / 35)) * (0.8 + 0.2 * h.ahead), 0.08);
    const pace = p.v / 12;
    if (v.tram) {
      v.level(0.8 * h.level, 0.07);
      v.body(0.1 + 0.9 * Math.pow(Math.min(1.2, pace), 1.2), 0.15);
      v.roll()?.((0.72 + 0.34 * pace) * h.pitch, 0.06);
      // away from a stop, or someone in the way: the gong
      if (since.gong > 34 && h.far < 85 && p.v > 0.7 && (v.v <= 0.7 || Math.random() < 0.0006) && once("gong", 0.34 * Math.min(1, 14 / h.far), h.side)) since.gong = Math.random() * 12;
    } else {
      v.level(0.68 * h.level * (heavy ? 1.25 : 1), 0.07);
      v.body(Math.pow(pace, 1.4), 0.1);
      v.roll()?.(Math.pow(0.35 + 0.65 * pace, 0.45) * (2 - v.odd) * h.pitch, 0.06);
      // up through the gears
      const gears = [0, 4.2, 7.6, 11, 19];
      const g = p.v < gears[1] ? 0 : p.v < gears[2] ? 1 : p.v < gears[3] ? 2 : 3;
      const turns = (g ? 0.78 : 0.5) + (g ? 0.36 : 0.72) * ((p.v - gears[g]) / (gears[g + 1] - gears[g]));
      v.motor((0.18 + 0.28 * Math.min(1, pace) + 0.55 * p.pull) * (heavy ? 1.3 : 1), 0.15);
      v.fire()?.(turns * v.odd * (heavy ? 0.64 : 1) * h.pitch, 0.1);
      // coming to a stop close by: now and then the brakes
      if (p.v < 0.6 && v.fastest > 4) {
        if (since.brakes > 11 && h.far < 48 && Math.random() < (heavy ? 0.75 : 0.14) && once(heavy ? "hiss" : "squeal", (heavy ? 0.3 : 0.17) * Math.min(1, 12 / h.far), h.side, 0.93 + Math.random() * 0.14)) since.brakes = 0;
        v.fastest = 0;
      }
      v.fastest = Math.max(v.fastest, p.v);
    }
    v.v = p.v;
  };

  return {
    air(a) {
      /* how fast the head really moves; a cut to somewhere else is not a movement */
      passed += a.dt;
      const { eye } = a;
      if (was) {
        const d = [eye.x - was.x, eye.y - was.y, eye.up - was.up] as const;
        if (Math.hypot(...d) < Math.max(30, 900 * a.dt)) {
          moved.x += d[0];
          moved.y += d[1];
          moved.up += d[2];
        }
      }
      was = { x: eye.x, y: eye.y, up: eye.up };
      if (passed < 1 / 32) return;
      const dt = Math.min(passed, 0.25);
      const k = 1 - Math.exp(-dt / 0.1);
      for (const f of ["x", "y", "up"] as const) {
        going[f] += (moved[f] / passed - going[f]) * k;
        moved[f] = 0;
      }
      passed = 0;
      const now = Math.hypot(going.x, going.y, going.up);
      speed += (now - speed) * (1 - Math.exp(-dt / (now > speed ? 0.14 : 0.38)));
      const turn = (a.turn * Math.PI) / 180;
      free += ((a.indoors ? 0 : 1) - free) * (1 - Math.exp(-dt / 0.28));
      const mix = (inside: number, outside: number) => inside + (outside - inside) * free;

      /* the wind: stronger up high, sheltered in the street, less of it inside; in gusts, that brighten as they swell */
      const gust = 0.85 * gusts[0](dt) + 0.5 * gusts[1](dt) + 0.28 * gusts[2](dt);
      const high = smooth(4, 85, eye.up) + 0.12 * smooth(85, 320, eye.up);
      const blow = 0.74 + 0.8 * Math.min(1, a.wind / 14);
      wind.start();
      wind.level(0.34 * blow * (0.66 + 0.34 * high) * Math.exp(0.44 * gust) * mix(0.4, 1), 0.12);
      wind.top((1300 + 1500 * high) * blow * Math.exp(0.6 * gust), 0.12);
      wind.side(0.22 * veer(dt), 0.4);

      /* the air going past: it grows and opens up with speed, and never quite evenly */
      rush.start();
      rush.level(1.25 * free * (speed / (speed + 48)) * (0.62 + 0.38 * Math.min(1, high)) * (1 + 0.16 * gust), 0.08);
      rush.top(260 + 6800 * (speed / (speed + 150)) * (1 + 0.2 * gust), 0.08);

      /* the streets: a roar between the fronts, a hum from high above */
      const low = Math.exp(-Math.max(0, eye.up - 7) / 38);
      const tide = 1 + 0.2 * ebb[0](dt) + 0.12 * ebb[1](dt);
      traffic.start();
      traffic.level(0.29 * (0.3 + 0.7 * a.cars.busy) * (0.3 + 0.7 * low) * tide * (1 - 0.35 * (speed / (speed + 48))) * mix(1.6, 1), 0.15);
      traffic.top(420 + 8600 * Math.exp(-Math.max(0, eye.up - 7) / 46), 0.15);
      vehicles(a, turn, dt);

      /* the window: shut, only the lowest rumble gets through; a gap already lets in a lot */
      const gap = clamp(a.window, 0, 1);
      outside.set(mix(0.08 + 0.34 * Math.pow(gap, 0.75), 0.72), 0.1);
      for (const g of glass) g.set(mix(400 + 8400 * Math.pow(gap, 0.9), 20000), 0.1);

      if (a.rain > 0.02 && !rain) rain = path("rain", to, 1500);
      if (rain) {
        rain.start();
        rain.level(0.36 * Math.pow(a.rain, 0.7) * mix(0.14 + 0.45 * gap, 0.6 + 0.4 * low), 0.15);
        rain.top(mix(1500 + 8000 * gap, 14000), 0.15);
      }

      /* once in a while, streets away, somebody leans on a horn */
      for (const s of ["gong", "horn", "brakes"] as const) since[s] += dt;
      if (since.horn > nextHorn) {
        since.horn = 0;
        nextHorn = 45 + Math.random() * 110;
        if (a.cars.busy > 0.5 && low > 0.25) once("horn", 0.16 + Math.random() * 0.16, Math.random() * 1.4 - 0.7, 0.92 + Math.random() * 0.16);
      }
    },
    stop() {
      for (const s of sources) s.stop();
      sources.length = 0;
    },
  };
}
