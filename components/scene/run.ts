import * as THREE from "three";
import type { CityProject } from "@/lib/cityProjects";
import { signPlace, signSpots, type Sign } from "./boards";
import { printPage } from "./print";
import { blend, lightAt, type Light } from "./sky/light";
import { watch } from "./sky/now";
import { flight, type Flight } from "./flight";
import { aim, createStage, inside, type Stage, type Thing } from "./stage";
import {
  BOARDS,
  BOARD_SPOT,
  clamp01,
  deskPose,
  DISPLAY,
  ease,
  mix,
  mixPose,
  overlay,
  planRoute,
  roomMatrix,
  screenPose,
  SECTIONS,
  signPose,
  type Board,
  type BoardId,
  type Layout,
  type Marks,
  type Moment,
  type SectionId,
  travel,
} from "./tour";

/** Centre line of King Street (see public/scene/city/city.json). */
const KING = { x0: -1980, x1: 1580, y0: 503.72, y1: 488.88, bend: -9 };
const street = (x: number) => {
  const k = (x - KING.x0) / (KING.x1 - KING.x0);
  return KING.y0 + (KING.y1 - KING.y0) * k + KING.bend * 4 * k * (1 - k);
};
/** Widths of the boards in metres. */
const WIDE: Record<BoardId, [wide: number, portrait: number]> = {
  about: [15, 10],
  skills: [14, 10],
  latest: [18, 12],
};
/** The note stuck to the window: top left, top right, bottom right, bottom left. */
const note = (x: number, y: number, size: number, lean: number) =>
  [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) => {
    const c = Math.cos(lean);
    const s = Math.sin(lean);
    return new THREE.Vector3(x + (a * c - b * s) * (size / 2), y + (a * s + b * c) * (size / 2), -0.984);
  });

export type Filtered = (p: CityProject) => boolean;
export type State = {
  matches: Filtered;
  hovered: string | null;
  openId: string | null;
  /** What the laptop shows up close, or null when it is just standing on the desk */
  laptop: string | null;
};
export type Parts = {
  canvas: HTMLCanvasElement;
  clock: HTMLElement;
  screen: HTMLElement;
  note: HTMLElement;
  tip: HTMLElement;
  contact: HTMLElement;
  panel: HTMLElement;
  boards: Partial<Record<BoardId, HTMLElement | null>>;
  signs: Map<string, HTMLElement>;
};
export type Hooks = {
  state(): State;
  section(id: SectionId): void;
  openLaptop(): void;
  closeLaptop(): void;
  ready(): void;
  flat(error: unknown): void;
};
export type Run = { go(id: SectionId): void; outside(): void; showSign(id: string, gently?: boolean): void; stop(): void };

export function clockText(hours: number) {
  const m = Math.floor(hours * 60);
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

const TIP: Record<Thing, string> = {
  window: "Go outside",
  laptop: "Use the laptop",
  lamp: "Switch the lamp",
  mug: "Careful, it's hot",
};
/** What the display throws on the desk, by what it shows. */
const SHINE: Record<string, [number, number, number]> = { about: [0.8, 0.82, 0.86], contact: [0.8, 0.82, 0.86], "": [0.09, 0.062, 0.048] };
const DARK: [number, number, number] = [0.07, 0.06, 0.08];

export function run(parts: Parts, hooks: Hooks, projects: CityProject[], font: string): Run {
  const { canvas } = parts;
  const root = document.documentElement;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const touch = window.matchMedia("(pointer: coarse)");
  const spots = signSpots(projects.length).map(signPlace);

  // the camera decides where we are, not the browser's memory of an older visit
  const restoration = history.scrollRestoration;
  history.scrollRestoration = "manual";

  let stage: Stage | null = null;
  let stopped = false;
  let raf = 0;
  let layout!: Layout;
  let marks!: Marks;
  const tops = {} as Record<SectionId, number>;
  let boardCorners = {} as Record<BoardId, THREE.Vector3[]>;
  const boardSize = {} as Record<BoardId, { w: number; h: number }>;
  let noteCorners: THREE.Vector3[] = [];
  let sized = { w: 0, h: 0 };
  let quality = 1;
  /** A new size empties the canvas, so it waits until just before the next drawing. */
  let resized = false;
  let preview: (() => void) | null = null;
  const camera = new THREE.PerspectiveCamera(50, 1, 0.02, 14000);
  const displayCorners = DISPLAY.map((v) => v.clone().applyMatrix4(roomMatrix));

  /* ------------------------------------------------------------- measure */
  const v = new THREE.Vector3();
  const points = (corners: THREE.Vector3[]) => {
    const out: { x: number; y: number }[] = [];
    for (const c of corners) {
      v.copy(c).applyMatrix4(camera.matrixWorldInverse);
      if (v.z > -0.05) return null;
      v.applyMatrix4(camera.projectionMatrix);
      out.push({ x: ((v.x + 1) / 2) * layout.w, y: ((1 - v.y) / 2) * layout.h });
    }
    return out;
  };
  const cornersOf = (b: Board) => {
    const a = THREE.MathUtils.degToRad(b.faces);
    // to the right as seen from in front
    const rx = -Math.cos(a);
    const rz = -Math.sin(a);
    return [[-1, 1], [1, 1], [1, 0], [-1, 0]].map(
      ([u, v]) => new THREE.Vector3(b.x + (rx * u * b.wide) / 2, b.up + v * b.tall, -b.y + (rz * u * b.wide) / 2)
    );
  };
  const pixelRatio = () =>
    Math.min(window.devicePixelRatio || 1, layout.portrait || layout.w < 820 ? 1.5 : layout.w > 1800 ? 1.15 : 1.4) * quality;

  let printing = 0;
  const printBoards = () => {
    clearTimeout(printing);
    printing = window.setTimeout(async () => {
      for (const id of BOARDS) {
        const el = parts.boards[id];
        if (!el) continue;
        await Promise.allSettled(Array.from(el.querySelectorAll("img"), (img) => img.decode()));
        if (stopped || !stage) return;
        stage.print(id, printPage(el, Math.min(2, 1280 / Math.max(1, el.offsetWidth))));
      }
    }, 60);
  };

  const measure = () => {
    const w = root.clientWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const portrait = w / h < 0.9;
    root.classList.toggle("portrait", portrait);
    const boards = {} as Record<BoardId, Board>;
    const share = {} as Record<BoardId, number>;
    let changed = false;
    for (const id of BOARDS) {
      const el = parts.boards[id];
      const bw = el?.offsetWidth || w * 0.6;
      const bh = el?.offsetHeight || h * 0.6;
      changed ||= boardSize[id]?.w !== bw || boardSize[id]?.h !== bh;
      boardSize[id] = { w: bw, h: bh };
      const wide = WIDE[id][portrait ? 1 : 0];
      boards[id] = { ...BOARD_SPOT[id], wide, tall: (wide * bh) / bw };
      share[id] = (bw / w) * Math.min(1, ((h - 46) * (portrait ? 0.88 : 0.9)) / bh);
    }
    layout = { w, h, portrait, boards, share };
    for (const id of SECTIONS) {
      const el = document.getElementById(id);
      tops[id] = el ? el.getBoundingClientRect().top + window.scrollY : 0;
    }
    marks = planRoute(layout, tops, spots, street);
    boardCorners = Object.fromEntries(BOARDS.map((id) => [id, cornersOf(boards[id])])) as typeof boardCorners;
    camera.aspect = w / h;
    // stick the note as high as the page's bar allows
    aim(camera, { ...deskPose(layout), open: 0 }, { x: 0, y: 0 });
    const [size, lean_] = portrait ? [0.16, 0.05] : [0.175, 0.05];
    let side = portrait ? -0.2 : -0.47;
    for (let up = 1.6; up > 1.1; up -= 0.01) {
      noteCorners = note(side, up, size, lean_).map((c) => c.applyMatrix4(roomMatrix));
      const on = points(noteCorners);
      if (!on) break;
      // and as far in as a narrow window needs
      if (side < 0.1 && Math.min(...on.map((c) => c.x)) < w * 0.03 + 8) {
        side += 0.01;
        up += 0.01;
        continue;
      }
      if (Math.min(...on.map((c) => c.y)) > 46 + h * 0.035) break;
    }
    if (stage) {
      stage.place(boards);
      if (w !== sized.w || h !== sized.h) resized = true;
      if (changed || !sized.w) printBoards();
    }
    sized = { w, h };
    if (!stage) preview?.();
  };
  measure();

  /* Start where the link points, or where the reader was before a reload. The page only got its
     full height a moment ago, so the browser's own jump went to the wrong place. */
  const PLACE = "city-place";
  const linked = SECTIONS.find((id) => location.hash === `#${id}`);
  const how = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
  const saved = how === "reload" || how === "back_forward" ? Number(sessionStorage.getItem(PLACE)) : 0;
  const begin = () => window.scrollTo({ top: saved ? saved * layout.h : linked ? tops[linked] : 0, behavior: "instant" });
  begin();
  let moved = false;
  const remember = () => sessionStorage.setItem(PLACE, String(window.scrollY / layout.h));
  window.addEventListener("pagehide", remember);

  const observer = new ResizeObserver(measure);
  observer.observe(document.body);
  for (const id of BOARDS) if (parts.boards[id]) observer.observe(parts.boards[id]!);
  window.addEventListener("resize", measure);

  /* -------------------------------------------------------------- scroll */
  /* Scrolling moves the camera from stop to stop. Let go between two of them, and it
     flies on to the next one in the same direction instead of hanging in the air. */
  let glide: { from: number; to: number; at: number; time: number } | null = null;
  /** A flight straight to somewhere, not along the route */
  let flying: { path: Flight; at: number } | null = null;
  let breakOff = () => undefined as void;
  let heading = 1;
  let quiet = 0;
  let held = false;
  let lastY = window.scrollY;
  const stopGlide = () => {
    moved = true;
    glide = null;
    breakOff();
  };
  const glideTo = (to: number, seconds: number) => {
    const from = window.scrollY;
    if (Math.abs(to - from) < 2) return;
    if (still.matches) return window.scrollTo({ top: to, behavior: "instant" });
    heading = Math.sign(to - from);
    glide = { from, to, at: performance.now(), time: seconds * 1000 };
  };
  const onScrollOff = () => {
    if (flying && Math.abs(window.scrollY - lastY) > 2) breakOff();
  };
  const onScroll = () => {
    onScrollOff();
    const y = window.scrollY;
    if (!glide && Math.abs(y - lastY) > 0.5) {
      heading = Math.sign(y - lastY);
      quiet = performance.now();
    }
    lastY = y;
  };
  const settle = (now: number) => {
    if (glide || flying || held || still.matches || now - quiet < 170) return;
    const at = window.scrollY;
    const { stops } = marks;
    if (stops.some((s) => at >= s.from - 1.5 && at <= s.to + 1.5)) return;
    const next = stops.findIndex((s) => s.from > at);
    const i = next < 0 ? stops.length - 1 : next;
    const ahead = stops[i];
    const behind = stops[Math.max(0, i - 1)];
    const on = heading > 0;
    const to = on ? ahead.from : behind.to;
    // the way there, and how much of it is left
    const leg = Math.max(1, ahead.from - behind.to);
    const left = Math.abs(to - at) / leg;
    glideTo(to, Math.max(0.55, ahead.seconds * Math.pow(left, 0.55)));
  };
  const hold = (e: Event) => {
    held = e.type !== "pointerup" && e.type !== "pointercancel" && e.type !== "touchend" && e.type !== "touchcancel";
    if (e.type === "touchstart") stopGlide();
    quiet = performance.now();
  };
  const onKey = (e: KeyboardEvent) => {
    if (["ArrowDown", "ArrowUp", "PageDown", "PageUp", " ", "Home", "End"].includes(e.key)) stopGlide();
    if (e.key === "Tab" || e.key.startsWith("Arrow")) root.classList.add("keys");
  };
  const onMouse = () => root.classList.remove("keys");
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("wheel", stopGlide, { passive: true });
  for (const e of ["touchstart", "touchend", "touchcancel", "pointerup", "pointercancel"]) window.addEventListener(e, hold, { passive: true });
  window.addEventListener("keydown", onKey);
  window.addEventListener("pointerdown", onMouse);

  /* ------------------------------------------------------------- pointer */
  const lean = { x: 0, y: 0, tx: 0, ty: 0 };
  const mouse = { x: 0, y: 0, moved: false, free: false };
  let atDesk = true;
  let thing: Thing | null = null;
  /** null: on when it gets dark */
  let lampOn: boolean | null = null;
  let lamp = 0;
  let puff = 0;
  let steady = true;
  const free = (e: Event) =>
    e.target instanceof Element && !e.target.closest("a,button,dialog,.board,.index,.contact-text,.hoarding,.bar,.screen");
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    if (e.buttons === 0) held = false;
    lean.tx = e.clientX / layout.w - 0.5;
    lean.ty = e.clientY / layout.h - 0.5;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.moved = true;
    mouse.free = free(e);
  };
  const look = (x: number, y: number) => stage?.pick((x / layout.w) * 2 - 1, 1 - (y / layout.h) * 2) ?? null;
  const onClick = (e: MouseEvent) => {
    if (!atDesk || !free(e) || hooks.state().openId) return;
    if (hooks.state().laptop) return hooks.closeLaptop();
    if (!steady) return;
    const what = look(e.clientX, e.clientY);
    if (what === "window") toCity();
    if (what === "laptop") hooks.openLaptop();
    if (what === "lamp") lampOn = lamp < 0.5;
    if (what === "mug") puff = 1;
  };
  window.addEventListener("pointermove", onMove);
  document.addEventListener("click", onClick);
  const setThing = (next: Thing | null) => {
    if (next !== thing) {
      thing = next;
      root.classList.toggle("can-click", !!next);
      if (next) parts.tip.textContent = TIP[next];
      parts.tip.dataset.on = next ? "1" : "0";
    }
    if (next) parts.tip.style.transform = `translate(${Math.min(mouse.x + 18, layout.w - 170)}px, ${mouse.y + 22}px)`;
  };

  /* --------------------------------------------------- the light outside */
  let light: Light | null = null;
  let turning: { from: Light; at: number } | null = null;
  let lightRead = -1e9;
  let arrived: () => void = () => undefined;
  const weather = new Promise<void>((done) => (arrived = done));
  const outside = watch(() => {
    arrived();
    if (stage && light) turning = { from: light, at: performance.now() };
    lightRead = -1e9;
  });
  let words = "";
  const lightUp = (now: number, jump: boolean) => {
    const due = now - lightRead > 20000;
    if (!due && !turning && !jump) return;
    let l = lightAt(outside.now());
    if (turning) {
      const k = clamp01((now - turning.at) / 5000);
      l = blend(turning.from, l, ease(k));
      if (k >= 1) turning = null;
    }
    light = l;
    lightRead = now;
    stage?.setLight(l, jump);
    root.style.setProperty("--night", l.night.toFixed(2));
    const text = clockText(l.now.hours) + (l.now.weather.words ? `, ${l.now.weather.words}` : "");
    if (text !== words) {
      words = text;
      const [time, ...rest] = text.split(", ");
      parts.clock.textContent = time;
      if (rest.length) {
        const span = document.createElement("span");
        span.textContent = `, ${rest.join(", ")}`;
        parts.clock.append(span);
      }
    }
  };
  lightUp(performance.now(), false);

  /* ---------------------------------------------------------------- loop */
  const area = (p: { x: number; y: number }[]) =>
    p.reduce((s, a, i) => {
      const b = p[(i + 1) % 4];
      return s + a.x * b.y - b.x * a.y;
    }, 0) / 2;
  const hide = (el: HTMLElement) => {
    if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
  };
  const lay = (el: HTMLElement, w: number, h: number, p: { x: number; y: number }[] | null, alpha = 1) => {
    const on = p && alpha > 0.01 && area(p) > 400 && Math.max(...p.map((q) => q.x)) > 0 && Math.min(...p.map((q) => q.x)) < layout.w;
    if (!on) return hide(el);
    el.style.visibility = "visible";
    el.style.opacity = alpha.toFixed(3);
    el.style.transform = overlay(w, h, p);
  };

  /* While the city loads, the laptop's words already lie on the still picture. */
  preview = () => {
    const { w, h, portrait } = layout;
    // the tall picture was taken on a screen of this shape and covers the page
    const plate = portrait ? { w: 780, h: 1688 } : { w, h };
    camera.aspect = plate.w / plate.h;
    aim(camera, { ...deskPose({ ...layout, ...plate }), open: 0 }, { x: 0, y: 0 });
    const size = Math.max(w / plate.w, h / plate.h);
    const onPicture = (corners: THREE.Vector3[]) =>
      points(corners)?.map((p) => ({
        x: w / 2 + (p.x / w - 0.5) * plate.w * size,
        y: h / 2 + (p.y / h - 0.5) * plate.h * size,
      })) ?? null;
    lay(parts.screen, parts.screen.offsetWidth, parts.screen.offsetHeight, onPicture(displayCorners));
    lay(parts.note, 200, 200, onPicture(noteCorners));
    camera.aspect = w / h;
  };
  preview();

  let y = window.scrollY;
  let speed = 0;
  let zoom = 0;
  let visiting: Sign | null = null;
  let first = true;
  let from: Moment | null = null; // where the camera was when it set off
  let trip = 1;
  let veil = 1; // black at the start, until the picture is there
  let cutting = false;
  let seconds = 0;
  let last = performance.now();
  let lastSection: SectionId | null = null;
  const screen = new THREE.Color(...SHINE[""]);
  const wanted_ = new THREE.Color();

  /* fewer pixels if this machine cannot keep up, unless that does not help */
  const pace = { wait: 60, frames: 0, time: 0, before: 0, done: false };
  const tune = (real: number) => {
    if (pace.done || document.hidden || real > 0.2) return;
    if (pace.wait > 0) return void pace.wait--;
    pace.time += real;
    if (++pace.frames < 45) return;
    const mean = pace.time / pace.frames;
    const set = (q: number) => {
      quality = q;
      resized = true;
      Object.assign(pace, { wait: 12, frames: 0, time: 0 });
    };
    if (pace.before && mean > pace.before * 0.88) {
      // the screen itself runs at this rate
      set(Math.min(1, quality / 0.78));
      pace.done = true;
    } else if (mean > 1 / 42 && quality > 0.5) {
      pace.before = mean;
      set(quality * 0.78);
    } else {
      pace.before = 0;
      pace.frames = pace.time = 0;
    }
  };
  let now3: Moment | null = null;

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const real = (now - last) / 1000;
    const dt = Math.min(0.05, real);
    last = now;
    const calm = still.matches;
    if (!calm) seconds += dt;
    const state = hooks.state();
    const H = layout.h;

    if (glide) {
      const k = clamp01((now - glide.at) / glide.time);
      const to = mix(glide.from, glide.to, travel(k));
      window.scrollTo({ top: to, behavior: "instant" });
      speed = (to - y) / Math.max(dt, 0.001);
      y = to;
      if (k >= 1) {
        glide = null;
        quiet = now;
      }
    } else {
      if (!state.openId && !state.laptop) settle(now);
      const target = window.scrollY;
      if (calm) y = target;
      else {
        // a weight on a spring: no jerk when the wheel starts or stops
        const w = 2 / 0.24;
        const e = 1 / (1 + w * dt + 0.48 * w * w * dt * dt + 0.235 * w * w * w * dt * dt * dt);
        const off = y - target;
        const pull = (speed + w * off) * dt;
        speed = (speed - w * pull) * e;
        y = target + (off + pull) * e;
        if (Math.abs(y - target) < 0.3 && Math.abs(speed) < 4) {
          y = target;
          speed = 0;
        }
      }
    }

    /* where the scroll puts us */
    const back = y > tops.index;
    const track = back ? marks.back : marks.route;
    let at: Moment = calm ? track.rest(y) : track.at(y);

    const close = state.laptop && !back && y < H * 0.5 ? 1 : 0;
    zoom = calm ? close : clamp01(zoom + (close ? dt / 1.0 : -dt / 0.85));
    if (zoom > 0) at = { ...at, ...mixPose(at, screenPose(layout, 0.96 - 60 / H, 38, 52), ease(zoom)) };

    /* visiting a sign: glide there if it is near, or blink if it is far */
    const wanted = state.openId ? stage?.signs.find((s) => s.id === state.openId) ?? null : null;
    const poseOf = (s: Sign | null): Moment =>
      s ? { ...signPose(layout, s.at, s, street, { w: parts.panel.offsetWidth, h: parts.panel.offsetHeight }), open: 1 } : at;
    // a flight takes over from a visit without blinking
    if (flying && wanted !== visiting) visiting = wanted;
    if (stage && wanted !== visiting) {
      const goal = poseOf(wanted);
      const here = now3 ?? at;
      const far = Math.hypot(goal.x - here.x, goal.y - here.y, goal.up - here.up) > 130;
      if (first || calm) {
        visiting = wanted;
      } else if (far) {
        cutting = true;
        if (veil >= 1) {
          visiting = wanted;
          trip = 1;
          cutting = false;
        }
      } else {
        from = { ...here };
        trip = 0;
        visiting = wanted;
        cutting = false;
      }
    } else cutting = false;
    if (flying) {
      // a flight goes where it goes; a project opened on the way waits
      const k = (now - flying.at) / (flying.path.seconds * 1000);
      if (k >= 1) flying = null;
      else {
        now3 = flying.path.at(calm ? 1 : k);
        at = now3;
      }
    }
    // the desk takes over from its own still picture; anywhere else fades in from black
    if (stage && first && !visiting && y < H * 0.1) veil = 0;
    if (stage) first = false;
    veil = !stage ? 1 : clamp01(veil + (cutting ? dt / 0.28 : -dt / 0.55));
    if (!flying) at = poseOf(visiting);
    if (trip < 1 && from && !flying) {
      trip = clamp01(trip + dt / 1.25);
      const k = ease(trip);
      at = { ...mixPose(from, at, k), open: mix(from.open, at.open, k) };
    }
    now3 = at;

    /* the viewer's head */
    const k = 1 - Math.exp(-dt * 4);
    lean.x += (lean.tx - lean.x) * k;
    lean.y += (lean.ty - lean.y) * k;
    const indoors = inside(at);
    const reach = calm ? 0 : indoors ? 0.05 * (1 - zoom * 0.92) * (back ? 0.2 : 1) : 1.1;
    const head = {
      x: lean.x * reach + (indoors && !calm ? Math.sin(seconds * 0.5) * 0.0015 * (1 - zoom) : 0),
      y: -lean.y * reach * 0.5 + (indoors && !calm ? Math.sin(seconds * 0.83) * 0.0012 * (1 - zoom) : 0),
    };
    aim(camera, at, head);

    /* lights */
    lightUp(now, false);
    const wantLamp = lampOn ?? (light ? light.lamps > 0.45 : false) ? 1 : 0;
    lamp = calm ? wantLamp : clamp01(lamp + Math.sign(wantLamp - lamp) * Math.min(dt / 0.16, Math.abs(wantLamp - lamp)));
    puff = Math.max(0, puff - dt / 2.4);
    const shows = back ? "" : state.laptop === "desktop" ? "" : state.laptop ?? "";
    screen.lerp(wanted_.setRGB(...(SHINE[shows] ?? DARK)), calm ? 1 : 1 - Math.exp(-dt * 7));

    const covered = back && y < tops.contact - H && !visiting && veil === 0;
    if (stage && !covered) {
      for (const s of stage.signs) {
        const p = projects.find((q) => q.id === s.id)!;
        const hot = s.id === state.hovered || s.id === state.openId;
        const on = hot ? 1.5 : state.matches(p) ? 1 : 0.02;
        s.power.value = calm ? on : mix(on, s.power.value, Math.exp(-dt * 12));
      }
      tune(real);
      if (resized) stage.resize(layout.w, layout.h, pixelRatio());
      resized = false;
      stage.draw({ at, lean: head, lamp, puff, seconds, dt: calm ? 0 : dt, dim: 1 - ease(veil), close: ease(zoom), screen });
    }

    /* text laid over the picture */
    const shown = stage ? 1 - ease(veil) : 0;
    steady = zoom === 0 && !glide && !flying && Math.abs(speed) < 8 && trip >= 1;
    atDesk = indoors && !back && !visiting && !flying && y < H * 0.06;
    // the way home is offered everywhere but at home
    root.classList.toggle("away", !(atDesk || (indoors && !flying)));
    const { offsetWidth: sw, offsetHeight: sh } = parts.screen;
    lay(parts.screen, sw, sh, indoors && (!back || layout.portrait) ? points(displayCorners) : null, shown);
    lay(parts.note, 200, 200, indoors && !back && zoom < 0.6 ? points(noteCorners) : null, shown * (1 - clamp01(zoom * 1.7)));
    if (layout.portrait) {
      parts.contact.style.transform = "";
      parts.contact.style.visibility = back ? "visible" : "hidden";
      parts.contact.style.opacity = "1";
    } else {
      lay(parts.contact, parts.contact.offsetWidth, parts.contact.offsetHeight, back && !visiting ? points(displayCorners) : null, shown);
    }
    for (const id of BOARDS) {
      const el = parts.boards[id];
      if (!el) continue;
      const [a, b] = marks.seen[id];
      const on = !visiting && !flying && trip >= 1 && y > a && y < b;
      lay(el, boardSize[id].w, boardSize[id].h, on ? points(boardCorners[id]) : null, shown * clamp01((y - a) / (H * 0.1)) * clamp01((b - y) / (H * 0.1)));
    }

    /* signs you can tab to and click */
    const s0 = marks.signs[0] ?? 0;
    const s1 = marks.signs[marks.signs.length - 1] ?? 0;
    const onStreet = !back && y > s0 - H * 0.3 && y < s1 + H * 0.3;
    root.classList.toggle("on-street", onStreet && shown > 0.5);
    for (const s of stage?.signs ?? []) {
      const el = parts.signs.get(s.id);
      if (!el) continue;
      const p = onStreet && !visiting ? points(s.corners) : null;
      const size = p ? Math.abs(area(p)) : 0;
      if (!p || size < 260) {
        el.style.pointerEvents = "none";
        el.style.transform = "translate(-9999px, 0)";
        continue;
      }
      const xs = p.map((q) => q.x);
      const ys = p.map((q) => q.y);
      const x0 = Math.min(...xs) - 4;
      const y0 = Math.min(...ys) - 4;
      el.style.pointerEvents = "auto";
      el.style.transform = `translate(${x0.toFixed(1)}px, ${y0.toFixed(1)}px)`;
      el.style.width = `${(Math.max(...xs) - x0 + 4).toFixed(1)}px`;
      el.style.height = `${(Math.max(...ys) - y0 + 4).toFixed(1)}px`;
      el.style.zIndex = String(Math.round(Math.min(900, size / 50)));
    }

    const pointing = atDesk && steady && mouse.free && !state.laptop && !state.openId && !touch.matches;
    if (!pointing) setThing(null);
    else if (mouse.moved) {
      mouse.moved = false;
      setThing(look(mouse.x, mouse.y));
    }

    let current: SectionId = "home";
    for (const id of SECTIONS) if (y >= tops[id] - H * 0.45) current = id;
    if (current !== lastSection) {
      lastSection = current;
      hooks.section(current);
    }
  };

  let running = false;
  const visibility = () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && running) {
      last = performance.now();
      lightRead = -1e9;
      raf = requestAnimationFrame(tick);
    }
  };
  document.addEventListener("visibilitychange", visibility);

  /* --------------------------------------------------------------- start */
  const lost = (e: Event) => {
    e.preventDefault();
    hooks.flat(new Error("The graphics context was lost"));
  };
  canvas.addEventListener("webglcontextlost", lost);
  (async () => {
    try {
      await document.fonts.load(`40px ${font}`);
      const made = await createStage(canvas, {
        small: layout.portrait || layout.w < 820 || touch.matches,
        font,
        projects: projects.map((p) => ({ id: p.id, lines: p.sign, color: p.color })),
      });
      // a moment's grace for the weather, so the first sky is already the right one
      await Promise.race([weather, new Promise((done) => setTimeout(done, 1500))]);
      if (stopped) return made.dispose();
      stage = made;
      turning = null;
      sized = { w: 0, h: 0 };
      measure();
      stage.resize(layout.w, layout.h, pixelRatio());
      resized = false;
      lightUp(performance.now(), false);
      await made.warm(marks.route.at(0), () => stopped);
      if (stopped) return;
      lightUp(performance.now(), true);
      lamp = lampOn ?? light!.lamps > 0.45 ? 1 : 0;
      if (!moved) begin();
      y = window.scrollY;
      running = true;
      raf = requestAnimationFrame((t) => {
        last = t;
        tick(t);
        hooks.ready();
      });
    } catch (error) {
      if (!stopped) hooks.flat(error);
    }
  })();

  /** Out of the window to look at the city */
  const toCity = () => glideTo(marks.vista, 4.2);
  breakOff = () => {
    if (!flying) return;
    // the camera picks up the route from wherever the flight was
    from = { ...(now3 ?? flying.path.at(1)) };
    trip = 0;
    flying = null;
  };
  const go = (id: SectionId) => {
    const target = id === "home" ? 0 : tops[id];
    if (stage && !still.matches && now3) {
      const back = target > tops.index;
      const to = (back ? marks.back : marks.route).at(target);
      glide = null;
      // already there
      if (Math.hypot(to.x - now3.x, to.y - now3.y, to.up - now3.up) < 0.3) return window.scrollTo({ top: target, behavior: "instant" });
      flying = { path: flight(now3, to, stage.heightAt), at: performance.now() };
      lastY = target;
      window.scrollTo({ top: target, behavior: "instant" });
      y = target;
      speed = 0;
      quiet = performance.now();
      return;
    }
    const far = Math.abs(tops[id] - window.scrollY) / layout.h;
    const near = id === "about" && window.scrollY < layout.h * 0.4;
    glideTo(id === "home" ? 0 : tops[id], near ? 4.6 : Math.min(5.2, 1.4 + far * 0.55));
  };

  return {
    go,
    outside: toCity,
    showSign(id, gently) {
      const to = marks.signs[projects.findIndex((p) => p.id === id)];
      if (to === undefined) return;
      if (gently) glideTo(to, Math.min(4, 1 + (Math.abs(to - window.scrollY) / layout.h) * 0.5));
      else window.scrollTo({ top: to, behavior: "instant" });
    },
    stop() {
      stopped = true;
      outside.stop();
      clearTimeout(printing);
      history.scrollRestoration = restoration;
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener("pagehide", remember);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", stopGlide);
      for (const e of ["touchstart", "touchend", "touchcancel", "pointerup", "pointercancel"]) window.removeEventListener(e, hold);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onMouse);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("click", onClick);
      document.removeEventListener("visibilitychange", visibility);
      canvas.removeEventListener("webglcontextlost", lost);
      root.classList.remove("can-click", "portrait", "on-street", "keys");
      // give the texts back to the ordinary page
      for (const el of [parts.screen, parts.note, parts.contact, ...BOARDS.map((id) => parts.boards[id]), ...Array.from(parts.signs.values())])
        el?.removeAttribute("style");
      stage?.dispose();
    },
  };
}
