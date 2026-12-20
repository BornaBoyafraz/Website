import type { CityProject } from "@/lib/cityProjects";
import { letGo } from "./sheet";

/**
 * The print of every project: one series of screen prints, drawn here rather than downloaded.
 * Each says what its project does, in four inks on black paper. The page hangs it large, and the
 * gallery in the city can hang the same one.
 */

/** What the prints are drawn in; they come out at any size, three wide by two high */
const W = 1500;
const H = 1000;

type G = CanvasRenderingContext2D;
type Inks = { ground: string; main: string; second: string; deep: string; cream: string };
type Point = [number, number];
type Draw = (g: G, ink: Inks, random: () => number) => void;

const GROUND = "#140d0d";
const CREAM = "#f8ecd4";
/** The second ink beside each sign colour */
const SECOND: Record<string, string> = {
  "#ffb81c": "#a8213f",
  "#ff4f9a": "#6a2bb0",
  "#45e6a0": "#0d6f6a",
  "#dfe9ff": "#3f5fc4",
};

/* ----------------------------------------------------------------- tools */

function mix(a: string, b: string, k: number) {
  const of = (hex: string, i: number) => parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${[1, 3, 5].map((i) => Math.round(of(a, i) + (of(b, i) - of(a, i)) * k)).join(" ")})`;
}

/** The same numbers every time for the same project */
function randomFrom(text: string) {
  let s = 7;
  for (const ch of text) s = (s * 31 + ch.charCodeAt(0)) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shape(g: G, points: Point[], fill: string) {
  g.beginPath();
  points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  g.fillStyle = fill;
  g.fill();
}

function bar(g: G, x: number, y: number, w: number, h: number, fill: string, r = h / 2) {
  g.beginPath();
  g.roundRect(x, y, w, h, r);
  g.fillStyle = fill;
  g.fill();
}

function disc(g: G, x: number, y: number, r: number, fill: string) {
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fillStyle = fill;
  g.fill();
}

function line(g: G, path: Path2D | Point[], width: number, color: string) {
  g.lineWidth = width;
  g.strokeStyle = color;
  g.lineCap = "round";
  g.lineJoin = "round";
  if (path instanceof Path2D) return g.stroke(path);
  g.beginPath();
  path.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

/** Shade the way a screen print does: dots on a slanted grid, as large as `tone` (0 to 1) says */
function dots(g: G, [x, y, w, h]: [number, number, number, number], step: number, fill: string, tone: (x: number, y: number) => number) {
  const s = step * Math.SQRT1_2;
  g.beginPath();
  for (let j = 0, py = y; py <= y + h; py += s, j++) {
    for (let px = x + (j % 2) * s; px <= x + w; px += s * 2) {
      const r = Math.sqrt(Math.min(1, Math.max(0, tone(px, py)))) * s;
      if (r < 0.9) continue;
      g.moveTo(px + r, py);
      g.arc(px, py, r, 0, Math.PI * 2);
    }
  }
  g.fillStyle = fill;
  g.fill();
}

function inside(g: G, path: Path2D, draw: () => void) {
  g.save();
  g.clip(path);
  draw();
  g.restore();
}

/* ---------------------------------------------------------------- prints */

/** A hard hat, `w` wide, standing on y */
function hat(g: G, x: number, y: number, w: number, fill: string, shade: string) {
  const u = w / 100;
  const dome = new Path2D();
  dome.moveTo(x - 38 * u, y - 9 * u);
  dome.bezierCurveTo(x - 38 * u, y - 72 * u, x + 38 * u, y - 72 * u, x + 38 * u, y - 9 * u);
  dome.closePath();
  g.fillStyle = fill;
  g.fill(dome);
  inside(g, dome, () => dots(g, [x - 40 * u, y - 60 * u, 80 * u, 54 * u], Math.max(9, 4.4 * u), shade, (px, py) => (px - x) / (70 * u) + (py - y) / (140 * u) + 0.1));
  // the ridge over the top, and the brim, longer to the front
  bar(g, x - 8 * u, y - 60 * u, 16 * u, 53 * u, fill, 7 * u);
  line(g, [[x - 11 * u, y - 48 * u], [x - 11 * u, y - 14 * u]], 1.7 * u, shade);
  line(g, [[x + 11 * u, y - 48 * u], [x + 11 * u, y - 14 * u]], 1.7 * u, shade);
  bar(g, x - 47 * u, y - 11 * u, 101 * u, 11 * u, fill);
  line(g, [[x - 40 * u, y - 11.5 * u], [x + 42 * u, y - 11.5 * u]], 1.8 * u, shade);
}

/** One job goes in under the big hat, five of the crew do it side by side, one answer comes out */
const foreman: Draw = (g, ink) => {
  const mid = 560;
  for (const lane of [-2, 2, -1, 1, 0]) {
    const y = mid + lane * 158;
    const p = new Path2D();
    p.moveTo(430, mid);
    p.bezierCurveTo(640, mid, 640, y, 850, y);
    p.lineTo(1130, y);
    p.bezierCurveTo(1300, y, 1260, mid, 1420, mid);
    line(g, p, 22, lane % 2 ? ink.second : ink.deep);
  }
  line(g, [[-40, mid], [430, mid]], 54, ink.cream);
  line(g, [[1400, mid], [1560, mid]], 54, ink.cream);
  for (const lane of [-2, -1, 0, 1, 2]) {
    const y = mid + lane * 158;
    hat(g, 986, y + 34, 176, lane % 2 ? ink.cream : ink.main, lane % 2 ? ink.second : ink.ground);
  }
  disc(g, 420, mid, 250, ink.ground);
  hat(g, 412, 700, 560, ink.main, ink.ground);
};

/** A stream of messages, and the one that is not what it says, caught by an antibody */
const antigen: Draw = (g, ink, random) => {
  for (let row = 0; row < 15; row++) {
    for (let x = -random() * 200; x < W; ) {
      const w = 50 + random() * 190;
      bar(g, x, 22 + row * 66, w, 30, random() < 0.08 ? ink.second : ink.deep);
      x += w + 24;
    }
  }
  const arms: Point[][] = [
    [[750, 1100], [750, 690], [452, 372]],
    [[750, 690], [1048, 372]],
  ];
  for (const [w, c] of [[220, ink.ground], [128, ink.main]] as const) for (const a of arms) line(g, a, w, c);
  // the two lighter chains along the arms
  for (const s of [-1, 1]) {
    const a: Point[] = [[750 + s * 232, 628], [750 + s * 412, 436]];
    line(g, a, 118, ink.ground);
    line(g, a, 78, ink.cream);
  }
  g.save();
  g.beginPath();
  g.rect(686, 640, 128, 400);
  g.clip();
  dots(g, [680, 640, 140, 380], 17, ink.ground, (_, y) => (y - 700) / 330);
  g.restore();
  // the message itself: spikes all round it, and an order hidden in its text
  const spikes = 17;
  const star: Point[] = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (i / spikes) * Math.PI - Math.PI / 2;
    const r = i % 2 ? 176 : 262;
    star.push([750 + Math.cos(a) * r * 1.12, 318 + Math.sin(a) * r]);
  }
  g.lineJoin = "round";
  g.lineWidth = 56;
  g.strokeStyle = ink.ground;
  shape(g, star, ink.ground);
  g.stroke();
  shape(g, star, ink.second);
  g.lineWidth = 12;
  g.strokeStyle = ink.second;
  g.stroke();
  disc(g, 750, 318, 158, ink.cream);
  bar(g, 660, 246, 180, 24, ink.ground);
  bar(g, 636, 296, 130, 24, ink.ground);
  bar(g, 782, 296, 80, 24, ink.second);
  bar(g, 640, 346, 210, 24, ink.second);
  bar(g, 672, 396, 120, 24, ink.ground);
};

/** A dragon of tokens winds through every step; the compiled path goes straight to its head */
const drake: Draw = (g, ink) => {
  const gap = 176;
  const left = 190;
  const right = 1230;
  const path: Point[] = [[70, 886]];
  for (let r = 0; r < 5; r++) {
    const y = 886 - r * gap;
    const [from, to] = r % 2 ? [right, left] : [left, right];
    for (let k = 0; k <= 60; k++) path.push([from + ((to - from) * k) / 60, y]);
    for (let k = 1; k < 18 && r < 4; k++) {
      const a = (k / 18) * Math.PI;
      path.push([to + (r % 2 ? -1 : 1) * Math.sin(a) * (gap / 2), y - gap / 2 + Math.cos(a) * (gap / 2)]);
    }
  }
  // a token every 66, turned the way the path goes, growing from the tail to the neck
  const total = path.reduce((sum, p, i) => (i ? sum + Math.hypot(p[0] - path[i - 1][0], p[1] - path[i - 1][1]) : 0), 0);
  let walked = 0;
  let next = 66;
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1];
    const [bx, by] = path[i];
    const d = Math.hypot(bx - ax, by - ay);
    for (; next <= walked + d; next += 66) {
      const k = (next - walked) / d;
      const s = 22 + 50 * Math.min(1, (next / total) * 1.5);
      g.save();
      g.translate(ax + (bx - ax) * k, ay + (by - ay) * k);
      g.rotate(Math.atan2(by - ay, bx - ax));
      shape(g, [[-s / 2, -s * 0.62], [s * 0.2, -s * 0.62], [s * 0.52, 0], [s * 0.2, s * 0.62], [-s / 2, s * 0.62], [-s * 0.18, 0]], Math.round(next / 66) % 5 ? ink.deep : ink.second);
      g.restore();
    }
    walked += d;
  }
  // straight there
  const tail: Point = [84, 886];
  line(g, [tail, [1040, 296]], 84, ink.ground);
  line(g, [tail, [1040, 296]], 40, ink.main);
  shape(g, [[1122, 246], [1066, 372], [978, 230]], ink.main);
  line(g, [[1066, 372], [1122, 246], [978, 230], [1066, 372]], 12, ink.main);
  disc(g, ...tail, 54, ink.ground);
  disc(g, ...tail, 38, ink.cream);
  // the head
  g.save();
  g.translate(1268, 176);
  g.scale(-1.16, 1.16);
  shape(g, [[92, -74], [196, -120], [130, -34]], ink.cream);
  shape(g, [[40, -78], [156, -140], [96, -40]], ink.cream);
  shape(g, [[118, -62], [10, -78], [-138, -4], [-150, 24], [-20, 34], [-112, 58], [-84, 82], [54, 84], [118, 58]], ink.main);
  shape(g, [[-6, -36], [46, -44], [30, -12]], ink.ground);
  disc(g, -118, 2, 7, ink.ground);
  g.restore();
};

/** A month of doors; one is open */
const opportunity: Draw = (g, ink, random) => {
  const cols = 7;
  const dw = 132;
  const dh = 238;
  const at = (c: number, r: number): Point => [96 + c * 197, 66 + r * 318];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < cols; c++) {
      const [x, y] = at(c, r);
      const i = r * cols + c;
      const fill = i === 4 || i === 12 || i === 15 ? ink.second : ink.deep;
      bar(g, x, y, dw, dh, fill, 6);
      for (const [px, py, ph] of [[16, 18, 84], [72, 18, 84], [16, 122, 96], [72, 122, 96]]) bar(g, x + px, y + py, 44, ph, random() < 0.5 ? mix(GROUND, "#000000", 0.25) : ink.ground, 4);
      disc(g, x + dw - 12, y + 128, 5, ink.main);
      line(g, [[x - 14, y + dh + 10], [x + dw + 14, y + dh + 10]], 4, ink.deep);
    }
  }
  // the light out of the open one, over everything below and beside it
  const [x, y] = at(2, 1);
  const spill = new Path2D();
  spill.moveTo(x, y + dh);
  spill.lineTo(x + dw, y + dh);
  spill.lineTo(x + dw + 470, H + 20);
  spill.lineTo(x - 130, H + 20);
  spill.closePath();
  inside(g, spill, () => {
    g.fillStyle = ink.ground;
    g.globalAlpha = 0.55;
    g.fillRect(0, 0, W, H);
    g.globalAlpha = 1;
    dots(g, [x - 160, y + dh, 800, 300], 15, ink.main, (_, py) => 1.02 - (py - y - dh) / 300);
  });
  bar(g, x - 18, y - 18, dw + 36, dh + 18, ink.ground, 4);
  bar(g, x, y, dw, dh, ink.cream, 2);
  shape(g, [[x + dw, y], [x + dw + 108, y - 34], [x + dw + 108, y + dh + 44], [x + dw, y + dh]], ink.main);
  shape(g, [[x + dw + 20, y + 22], [x + dw + 90, y + 4], [x + dw + 90, y + 104], [x + dw + 20, y + 108]], ink.second);
  shape(g, [[x + dw + 20, y + 134], [x + dw + 90, y + 134], [x + dw + 90, y + 250], [x + dw + 20, y + 218]], ink.second);
  // someone on the way in
  disc(g, x + 66, y + 92, 24, ink.ground);
  bar(g, x + 36, y + 122, 60, 76, ink.ground, 24);
  bar(g, x + 40, y + 170, 23, 68, ink.ground, 8);
  bar(g, x + 69, y + 170, 23, 68, ink.ground, 8);
};

/** Typed lines, all alike, go into the flask; what comes out of its neck is handwriting */
const humanizer: Draw = (g, ink) => {
  const flask = new Path2D();
  flask.moveTo(398, 330);
  flask.lineTo(398, 512);
  flask.lineTo(150, 876);
  flask.quadraticCurveTo(110, 952, 196, 956);
  flask.lineTo(804, 956);
  flask.quadraticCurveTo(890, 952, 850, 876);
  flask.lineTo(602, 512);
  flask.lineTo(602, 330);
  inside(g, flask, () => {
    g.fillStyle = ink.main;
    g.fillRect(0, 600, W, 400);
    dots(g, [100, 600, 800, 380], 18, ink.second, (x) => (x - 520) / 420);
    for (let r = 0; r < 6; r++) bar(g, 110, 648 + r * 52, 780, 22, ink.ground, 0);
  });
  line(g, flask, 26, ink.cream);
  line(g, [[362, 326], [638, 326]], 40, ink.cream);
  // the same line, let go: loops that find their own rhythm
  const hand = new Path2D();
  const steps = 900;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = 500 + 1080 * Math.pow(t, 1.35);
    const y = 470 - 250 * Math.sin(Math.min(1, t * 2.6) * Math.PI * 0.5) + 330 * Math.pow(Math.max(0, t - 0.3), 1.3);
    const size = 10 + 158 * Math.sin(Math.PI * Math.min(1, t * 0.78 + 0.02)) * (0.74 + 0.26 * Math.sin(t * 27));
    const a = t * Math.PI * 2 * 8.5;
    const px = x + Math.cos(a) * size * 0.62;
    const py = y - Math.sin(a) * size;
    if (i) hand.lineTo(px, py);
    else hand.moveTo(px, py);
  }
  line(g, hand, 56, ink.ground);
  line(g, hand, 26, ink.main);
};

/** The quick way goes through the dark; the other way follows the street lamps */
const safewalk: Draw = (g, ink, random) => {
  const turn = -0.29;
  const size = 0.83;
  g.save();
  g.translate(740, 606);
  g.rotate(turn);
  g.scale(size, size);
  g.translate(-875, -900);
  const cw = 250;
  const ch = 200;
  for (let c = -1; c < 9; c++) {
    for (let r = -1; r < 10; r++) {
      // each block split into a few lots
      let x = c * cw + 22;
      const end = (c + 1) * cw - 22;
      while (x < end - 20) {
        const w = Math.min(end - x, 50 + random() * 110);
        bar(g, x, r * ch + 22, w - 6, ch - 44, random() < 0.3 ? mix(GROUND, "#3a2420", 0.9) : "#241817", 4);
        x += w;
      }
    }
  }
  const X = (c: number) => c * cw;
  const Y = (r: number) => r * ch;
  const safe: Point[] = [[X(2), Y(6)], [X(2), Y(5)], [X(3), Y(5)], [X(3), Y(4)], [X(5), Y(4)], [X(5), Y(3)]];
  // every lamp throws a round pool of light on the pavement
  for (let i = 1; i < safe.length; i++) {
    const [ax, ay] = safe[i - 1];
    const [bx, by] = safe[i];
    const n = Math.round(Math.hypot(bx - ax, by - ay) / 125);
    for (let k = 0; k <= n; k++) {
      const x = ax + ((bx - ax) * k) / n;
      const y = ay + ((by - ay) * k) / n;
      dots(g, [x - 110, y - 110, 220, 220], 13, ink.main, (px, py) => 0.5 - Math.hypot(px - x, py - y) / 190);
    }
  }
  g.setLineDash([2, 44]);
  line(g, [[X(2), Y(6)], [X(4), Y(6)], [X(4), Y(5)], [X(5), Y(5)], [X(5), Y(3)]], 20, ink.second);
  g.setLineDash([]);
  line(g, safe, 62, ink.ground);
  line(g, safe, 36, ink.main);
  for (let i = 1; i < safe.length; i++) {
    const [ax, ay] = safe[i - 1];
    const [bx, by] = safe[i];
    const n = Math.round(Math.hypot(bx - ax, by - ay) / 125);
    for (let k = 1; k <= n; k++) disc(g, ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n, 8, ink.cream);
  }
  disc(g, X(2), Y(6), 46, ink.ground);
  disc(g, X(2), Y(6), 32, ink.cream);
  g.restore();
  // the way home, marked upright
  const ex = 740 + size * ((X(5) - 875) * Math.cos(turn) - (Y(3) - 900) * Math.sin(turn));
  const ey = 606 + size * ((X(5) - 875) * Math.sin(turn) + (Y(3) - 900) * Math.cos(turn));
  const pin = new Path2D();
  pin.moveTo(ex, ey + 8);
  pin.bezierCurveTo(ex - 30, ey - 60, ex - 92, ey - 96, ex - 92, ey - 168);
  pin.arc(ex, ey - 168, 92, Math.PI, 0);
  pin.bezierCurveTo(ex + 92, ey - 96, ex + 30, ey - 60, ex, ey + 8);
  line(g, pin, 34, ink.ground);
  g.fillStyle = ink.cream;
  g.fill(pin);
  shape(g, [[ex - 46, ey - 160], [ex, ey - 208], [ex + 46, ey - 160], [ex + 34, ey - 160], [ex + 34, ey - 122], [ex - 34, ey - 122], [ex - 34, ey - 160]], ink.ground);
};

/** A repository as its files: the pulse runs through them all and jumps at the one that will break */
const codepulse: Draw = (g, ink, random) => {
  const hot: [number, number, number, number] = [770, 150, 350, 520];
  const files: [number, number, number, number][] = [hot];
  const split = (x: number, y: number, w: number, h: number, depth: number) => {
    if (depth === 0 || w * h < 16000) {
      files.push([x, y, w, h]);
      return;
    }
    const k = 0.34 + random() * 0.32;
    if (w > h * 1.1) {
      split(x, y, w * k, h, depth - 1);
      split(x + w * k, y, w * (1 - k), h, depth - 1);
    } else {
      split(x, y, w, h * k, depth - 1);
      split(x, y + h * k, w, h * (1 - k), depth - 1);
    }
  };
  split(0, 0, 770, 1000, 4);
  split(770, 0, 350, 150, 1);
  split(770, 670, 350, 330, 1);
  split(1120, 0, 380, 1000, 4);
  for (const f of files) {
    const [x, y, w, h] = f;
    const own = f === hot;
    const warm = !own && random() < 0.16;
    bar(g, x + 7, y + 7, w - 14, h - 14, own ? ink.main : warm ? ink.second : "#2a1b18", 8);
    // the lines of code in it
    let indent = 0;
    for (let py = y + 34; py < y + h - 34; py += 27) {
      indent = Math.max(0, Math.min(3, indent + Math.round(random() * 2.4 - 1.2)));
      const px = x + 28 + indent * 22;
      const pw = Math.min(x + w - 28 - px, 30 + random() * (w * 0.6));
      if (pw > 14 && random() > 0.12) bar(g, px, py, pw, 9, own ? ink.ground : warm ? mix(SECOND[ink.main] ?? ink.main, GROUND, 0.45) : "#4a332c");
    }
  }
  const beat: Point[] = [[-30, 560], [300, 560], [345, 520], [388, 596], [430, 560], [700, 560], [780, 560], [826, 640], [920, 70], [1010, 930], [1074, 500], [1112, 560], [1230, 560], [1270, 528], [1312, 588], [1350, 560], [1530, 560]];
  line(g, beat, 66, ink.ground);
  line(g, beat, 28, ink.cream);
};

/** A shield over the stairs down: each step a smaller debt, the last one nothing */
const debtguard: Draw = (g, ink) => {
  // the bill it stands in front of, hour after hour
  for (let i = 0; i < 12; i++) bar(g, i % 2 ? -30 : 1040 + i * 8, 46 + i * 80, i % 2 ? 420 - i * 10 : 500, 26, i % 5 === 2 ? ink.second : ink.deep);
  const shield = (s: number) => {
    const p = new Path2D();
    const X = (x: number) => 750 + x * s;
    const Y = (y: number) => 490 + y * s;
    p.moveTo(X(0), Y(-450));
    p.bezierCurveTo(X(120), Y(-372), X(250), Y(-340), X(372), Y(-338));
    p.bezierCurveTo(X(392), Y(40), X(300), Y(300), X(0), Y(462));
    p.bezierCurveTo(X(-300), Y(300), X(-392), Y(40), X(-372), Y(-338));
    p.bezierCurveTo(X(-250), Y(-340), X(-120), Y(-372), X(0), Y(-450));
    p.closePath();
    return p;
  };
  g.fillStyle = ink.ground;
  g.fill(shield(1.13));
  g.fillStyle = ink.main;
  g.fill(shield(1));
  g.fillStyle = ink.ground;
  g.fill(shield(0.92));
  inside(g, shield(0.87), () => {
    g.fillStyle = ink.second;
    g.fillRect(0, 0, W, H);
    dots(g, [380, 60, 760, 900], 19, ink.ground, (x, y) => (y - 100) / 900 + (x - 900) / 900);
    const steps: Point[] = [[300, 1000], [300, 376]];
    for (let i = 0; i < 6; i++) steps.push([520 + i * 92, 376 + i * 92], [520 + i * 92, 376 + (i + 1) * 92]);
    steps.push([1200, 928], [1200, 1000]);
    shape(g, steps, ink.main);
    for (let i = 0; i < 6; i++) line(g, [[520 + i * 92 - 80, 376 + i * 92 + 14], [520 + i * 92 - 10, 376 + i * 92 + 14]], 8, ink.cream);
  });
  // the coin, on its way down
  for (const [x, y, r] of [[486, 326, 50], [658, 516, 44]] as const) {
    disc(g, x, y, r + 14, ink.ground);
    disc(g, x, y, r, ink.cream);
    g.lineWidth = r * 0.13;
    g.strokeStyle = ink.second;
    g.beginPath();
    g.arc(x, y, r * 0.72, 0, Math.PI * 2);
    g.stroke();
  }
};

/** Something used, under the scanner: half of it is still a shoe, half of it is already measured */
const qneo: Draw = (g, ink) => {
  const shoe = new Path2D("M222 716 C196 640 204 560 226 490 C234 450 226 408 218 372 C214 340 250 326 280 338 C330 360 350 420 424 428 C492 434 540 392 566 336 C574 314 600 306 620 316 L676 346 C690 354 694 366 700 380 C740 452 800 504 884 534 C980 566 1140 560 1224 612 C1266 640 1284 676 1282 716 Z");
  const sole = new Path2D("M214 700 C420 716 620 690 820 700 L1288 704 C1310 712 1310 752 1292 776 C1276 800 1240 808 1204 808 L270 808 C220 808 198 770 206 722 Z");
  const scan = 742;
  const half = (x: number, w: number, draw: () => void) => {
    const r = new Path2D();
    r.rect(x, 0, w, H);
    inside(g, r, draw);
  };
  const seams = new Path2D("M228 480 C300 500 338 570 340 704 M424 428 C430 520 470 600 560 700 M566 336 C590 440 640 520 720 590 L690 700 M884 534 C850 560 836 600 840 700 M1010 560 C960 600 950 650 960 702");
  // the floor it stands on
  dots(g, [120, 806, 1260, 110], 17, ink.second, (x, y) => 0.8 - (y - 806) / 110 - Math.abs(x - 750) / 900);
  half(0, scan, () => {
    g.fillStyle = ink.main;
    g.fill(shoe);
    inside(g, shoe, () => dots(g, [200, 320, 560, 400], 17, ink.second, (x, y) => (y - 500) / 360));
    g.fillStyle = ink.cream;
    g.fill(sole);
    line(g, seams, 9, ink.ground);
    line(g, [[200, 752], [1300, 752]], 8, ink.second);
  });
  half(scan, W, () => {
    g.save();
    g.clip(shoe);
    for (let x = scan; x < 1320; x += 34) line(g, [[x, 300], [x, 720]], 2.5, ink.deep);
    for (let y = 320; y < 720; y += 34) line(g, [[scan, y], [1320, y]], 2.5, ink.deep);
    g.restore();
    line(g, shoe, 9, ink.main);
    line(g, sole, 9, ink.main);
    line(g, seams, 5, ink.main);
    for (const [x, y] of [[884, 534], [1010, 560], [1224, 612], [960, 704], [840, 702], [1298, 756]]) {
      disc(g, x, y, 17, ink.ground);
      disc(g, x, y, 11, ink.cream);
    }
  });
  // laces
  for (let i = 0; i < 5; i++) line(g, [[594 + i * 26, 408 + i * 42], [676 + i * 30, 376 + i * 37]], 16, i < 3 ? ink.cream : ink.main);
  line(g, [[scan, 170], [scan, 896]], 44, ink.ground);
  line(g, [[scan, 170], [scan, 896]], 16, ink.cream);
  for (const [x, y, sx, sy] of [[100, 120, 1, 1], [1400, 120, -1, 1], [100, 930, 1, -1], [1400, 930, -1, -1]]) line(g, [[x + sx * 130, y], [x, y], [x, y + sy * 130]], 20, ink.main);
};

/** The market so far, and then not one forecast but every move that could follow, with one path learned */
const deepRl: Draw = (g, ink, random) => {
  let price = 720;
  for (let i = 0; i < 13; i++) {
    const open = price;
    price = Math.max(330, Math.min(800, price + (random() - 0.6) * 170));
    if (i === 12) price = 500;
    const x = 46 + i * 50;
    const top = Math.min(open, price);
    const up = price <= open;
    line(g, [[x, top - 24 - random() * 50], [x, Math.max(open, price) + 20 + random() * 50]], 6, up ? ink.cream : ink.second);
    bar(g, x - 17, top, 34, Math.max(16, Math.abs(open - price)), up ? ink.cream : ink.second, 3);
  }
  // each decision opens the next three
  const cols = [690, 900, 1110, 1330];
  const nodes: Point[][] = [[[cols[0], 500]]];
  for (let d = 1; d < 4; d++) {
    const n = [1, 3, 6, 10][d];
    nodes.push(Array.from({ length: n }, (_, i) => [cols[d], 500 + (i - (n - 1) / 2) * [0, 250, 152, 96][d]] as Point));
  }
  const curve = ([ax, ay]: Point, [bx, by]: Point) => {
    const p = new Path2D();
    p.moveTo(ax, ay);
    p.bezierCurveTo((ax + bx) / 2, ay, (ax + bx) / 2, by, bx, by);
    return p;
  };
  for (let d = 1; d < 4; d++) {
    const from = nodes[d - 1];
    nodes[d].forEach((b, i) => {
      // to the one or two it stands closest to
      const place = i / Math.max(1, nodes[d].length - 1);
      from.forEach((a, j) => {
        if (from.length === 1 || Math.abs(place - j / (from.length - 1)) < 0.26) line(g, curve(a, b), 7, ink.second);
      });
    });
  }
  const way = [nodes[0][0], nodes[1][0], nodes[2][1], nodes[3][1]];
  for (const [w, c] of [[60, ink.ground], [30, ink.main]] as const) {
    for (let d = 1; d < 4; d++) line(g, curve(way[d - 1], way[d]), w, c);
    line(g, [way[3], [1560, way[3][1]]], w, c);
  }
  for (const col of nodes) for (const [x, y] of col) {
    const on = way.some(([a, b]) => a === x && b === y);
    disc(g, x, y, on ? 44 : 28, ink.ground);
    disc(g, x, y, on ? 31 : 17, on ? ink.cream : ink.second);
  }
  // the moment it has to decide
  g.setLineDash([3, 26]);
  line(g, [[690, 60], [690, 420]], 9, ink.main);
  line(g, [[690, 580], [690, 940]], 9, ink.main);
  g.setLineDash([]);
};

/** One user in the middle, and everyone they brought: a crowd in the shape of a heart */
const loveable: Draw = (g, ink) => {
  const heart = (x: number, y: number) => {
    const a = (x - 750) / 395;
    const b = (545 - y) / 395;
    return Math.pow(a * a + b * b - 1, 3) - a * a * b * b * b;
  };
  for (let i = 0; i < 2600; i++) {
    const r = 18.4 * Math.sqrt(i);
    const a = i * 2.399963;
    const x = 750 + Math.cos(a) * r;
    const y = 500 + Math.sin(a) * r;
    const h = heart(x, y);
    if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
    if (h > 0) disc(g, x, y, 3.2, ink.deep);
    else disc(g, x, y, Math.min(15.4, 6 + r / 34), i % 13 === 5 ? ink.cream : i % 7 === 3 ? ink.second : ink.main);
  }
  disc(g, 750, 500, 62, ink.ground);
  disc(g, 750, 500, 42, ink.cream);
};

/** A plate, and how much of the day is left on it */
const calories: Draw = (g, ink) => {
  const x = 750;
  const y = 500;
  const ring = (r: number, w: number, from: number, to: number, c: string) => {
    g.beginPath();
    g.arc(x, y, r, (from - 0.25) * Math.PI * 2, (to - 0.25) * Math.PI * 2);
    g.lineWidth = w;
    g.strokeStyle = c;
    g.lineCap = "butt";
    g.stroke();
  };
  disc(g, x, y, 440, ink.deep);
  ring(394, 62, 0, 1, ink.ground);
  ring(394, 62, 0, 0.79, ink.main);
  for (let i = 0; i < 24; i++) ring(394, 64, i / 24 - 0.0012, i / 24 + 0.0012, ink.ground);
  disc(g, x, y, 322, ink.cream);
  const well = new Path2D();
  well.arc(x, y, 322, 0, Math.PI * 2);
  inside(g, well, () => dots(g, [420, 170, 660, 660], 17, mix(CREAM, GROUND, 0.25), (px, py) => (Math.hypot(px - x + 60, py - y + 60) - 250) / 230));
  // an apple, cut open
  const apple = new Path2D("M750 376 C700 316 566 322 552 452 C540 580 634 716 704 712 C728 710 734 700 750 700 C766 700 772 710 796 712 C866 716 960 580 948 452 C934 322 800 316 750 376 Z");
  g.fillStyle = ink.main;
  g.fill(apple);
  g.save();
  g.translate(x, 520);
  g.scale(0.86, 0.85);
  g.translate(-x, -520);
  g.fillStyle = CREAM;
  g.fill(apple);
  inside(g, apple, () => dots(g, [540, 300, 420, 430], 18, mix(ink.main, CREAM, 0.45), (px, py) => (px - 740) / 300 + (py - 590) / 420));
  g.restore();
  for (const s of [-1, 1]) {
    line(g, new Path2D(`M${x} 438 C${x + s * 74} 452 ${x + s * 80} 590 ${x} 622`), 8, ink.main);
    g.save();
    g.translate(x + s * 28, 528);
    g.rotate(s * 0.22);
    g.beginPath();
    g.ellipse(0, 0, 12, 30, 0, 0, Math.PI * 2);
    g.fillStyle = ink.ground;
    g.fill();
    g.restore();
  }
  line(g, new Path2D("M750 396 C748 344 758 306 788 280"), 17, ink.ground);
  shape(g, [[772, 326], [802, 278], [866, 258], [846, 310], [804, 336]], ink.second);
  // fork and knife
  for (const i of [-1.5, -0.5, 0.5, 1.5]) line(g, [[150 + i * 34, 180], [150 + i * 34, 350]], 15, ink.cream);
  line(g, new Path2D("M99 350 C99 440 201 440 201 350"), 15, ink.cream);
  line(g, [[150, 420], [150, 840]], 34, ink.cream);
  g.fillStyle = ink.cream;
  g.fill(new Path2D("M1322 168 C1400 250 1404 420 1382 560 L1322 560 Z"));
  line(g, [[1342, 560], [1342, 840]], 34, ink.cream);
};

/** A sea of pages, and the glass that brings the right ones together into one answer */
const search: Draw = (g, ink, random) => {
  const page = (x: number, y: number, w: number, turn: number, fill: string, words: string, lit = 0) => {
    g.save();
    g.translate(x, y);
    g.rotate(turn);
    bar(g, -w / 2, -w * 0.66, w, w * 1.32, fill, 6);
    for (let i = 0; i < 7; i++) bar(g, -w * 0.36, -w * 0.5 + i * w * 0.155, w * (i === 6 ? 0.4 : 0.72), w * 0.06, i < lit ? ink.second : words);
    g.restore();
  };
  for (let r = 0; r < 6; r++) for (let c = 0; c < 9; c++) page(40 + c * 182 + (r % 2) * 60, 60 + r * 182, 112, (random() - 0.5) * 0.9, random() < 0.14 ? ink.second : "#2b1c19", "#4c352e");
  const x = 640;
  const y = 440;
  line(g, [[x + 262, y + 262], [x + 560, y + 560]], 150, ink.ground);
  line(g, [[x + 262, y + 262], [x + 560, y + 560]], 92, ink.main);
  line(g, [[x + 330, y + 360], [x + 560, y + 590]], 12, ink.second);
  disc(g, x, y, 408, ink.ground);
  disc(g, x, y, 372, ink.main);
  const lens = new Path2D();
  lens.arc(x, y, 312, 0, Math.PI * 2);
  disc(g, x, y, 312, ink.second);
  inside(g, lens, () => {
    dots(g, [320, 120, 640, 640], 18, ink.ground, (px, py) => (Math.hypot(px - x, py - y) - 130) / 230);
    page(x - 170, y + 50, 168, -0.42, ink.main, ink.ground);
    page(x + 170, y + 50, 168, 0.42, ink.main, ink.ground);
    page(x - 96, y + 6, 186, -0.2, mix(ink.main, CREAM, 0.5), ink.ground);
    page(x + 96, y + 6, 186, 0.2, mix(ink.main, CREAM, 0.5), ink.ground);
    page(x, y - 10, 236, 0, ink.cream, ink.ground, 3);
  });
  line(g, new Path2D(`M${x - 236} ${y - 120} A 264 264 0 0 1 ${x - 110} ${y - 240}`), 18, ink.cream);
};

/** Anything new: the building it lives in, with its own pattern of lit windows */
const building: Draw = (g, ink, random) => {
  const x = 440;
  const w = 620;
  for (const [bx, by, bw] of [[-40, 420, 250], [230, 560, 250], [1010, 380, 260], [1290, 520, 260]]) bar(g, bx, by, bw, 700, "#231615", 0);
  bar(g, x, 110, w, 900, ink.main, 0);
  bar(g, x - 26, 92, w + 52, 34, ink.cream, 0);
  g.save();
  g.beginPath();
  g.rect(x, 126, w, 900);
  g.clip();
  dots(g, [x, 126, w, 900], 19, ink.second, (px) => (px - x - 200) / 700);
  g.restore();
  for (let r = 0; r < 6; r++) for (let c = 0; c < 5; c++) {
    const lit = random();
    bar(g, x + 48 + c * 110, 168 + r * 112, 84, 78, lit < 0.3 ? ink.cream : ink.ground, 4);
    line(g, [[x + 90 + c * 110, 168 + r * 112], [x + 90 + c * 110, 246 + r * 112]], 6, ink.main);
  }
  bar(g, x + 210, 846, 200, 170, ink.cream, 4);
  line(g, [[x + 310, 846], [x + 310, 1000]], 8, ink.ground);
};

const PRINTS: Record<string, Draw> = {
  foreman,
  antigen,
  drake,
  opportunityos: opportunity,
  "lab-report-humanizer": humanizer,
  safewalk,
  codepulse,
  debtguard,
  "q-neo": qneo,
  "integrating-deep-reinforcement-learning-dynamic-markets": deepRl,
  "loveable-ai-user-growth-pitch": loveable,
  "calorie-tracker": calories,
  "ai-search-agent": search,
};

/* ------------------------------------------------------------- the press */

/** Ink never lies perfectly even: a fine scatter of specks, the same for every print */
function speckle(g: G, width: number, height: number) {
  const size = 256;
  const tile = document.createElement("canvas");
  tile.width = tile.height = size;
  const t = tile.getContext("2d")!;
  const pixels = t.createImageData(size, size);
  const random = randomFrom("paper");
  for (let i = 0; i < pixels.data.length; i += 4) {
    const r = random();
    const light = random() < 0.5 ? 255 : 0;
    pixels.data.fill(light, i, i + 3);
    pixels.data[i + 3] = r > 0.985 ? 70 : r * 15;
  }
  t.putImageData(pixels, 0, 0);
  // as fine on a small print as on a large one
  const k = width / 1800;
  g.setTransform(k, 0, 0, k, 0, 0);
  g.fillStyle = g.createPattern(tile, "repeat")!;
  g.fillRect(0, 0, width / k, height / k);
  letGo(tile);
}

/**
 * The print of a project, 3:2, as a canvas `width` pixels wide: for an <img>, a CSS background or a
 * texture in the city. The same project always gives the same print.
 */
export async function cover(project: Pick<CityProject, "id" | "color">, width = 1536): Promise<HTMLCanvasElement> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((width * H) / W);
  const g = canvas.getContext("2d")!;
  const main = project.color;
  const ink: Inks = { ground: GROUND, main, second: SECOND[main] ?? mix(main, GROUND, 0.5), deep: mix(main, GROUND, 0.74), cream: CREAM };
  g.fillStyle = ink.ground;
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.scale(canvas.width / W, canvas.height / H);
  (PRINTS[project.id] ?? building)(g, ink, randomFrom(project.id));
  speckle(g, canvas.width, canvas.height);
  return canvas;
}
