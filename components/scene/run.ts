import * as THREE from "three";
import type { CityProject } from "@/lib/cityProjects";
import { signPlace, signSpots, type Sign } from "./boards";
import { createPace, sharpest } from "./pace";
import { printPage } from "./print";
import { blend, lightAt, type Light } from "./sky/light";
import { watch } from "./sky/now";
import { blend as blendMoments, drink, fetchCoffee, flight, into, outOf, type Flight } from "./flight";
import { sparing } from "./files";
import { follow, gliding, type Eye, type Glide } from "./follow";
import { createSounds, type SoundName } from "./sound";
import type { Hole } from "./film";
import { aim, createStage, inside, type Stage, type Thing } from "./stage";
import {
  BOARDS,
  BOARD_SPOT,
  clamp01,
  AT_REST,
  atDoor,
  deskPose,
  DISPLAY,
  type Door,
  doorPoint,
  galleryPose,
  ease,
  HOME,
  inKitchen,
  roomPoint,
  mix,
  mixPose,
  overlay,
  planRoute,
  roomMatrix,
  screenPose,
  SECTIONS,
  street,
  type Board,
  type BoardId,
  type Layout,
  type Marks,
  type Moment,
  type SectionId,
  travel,
} from "./tour";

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
  /** The live picture is there */
  ready(): void;
  /** And there is a city to go out into: on a phone a moment later */
  open(): void;
  /** The graphics were taken away: phones do that to a page in the background, to have the room for another */
  lost(): void;
  flat(error: unknown): void;
};
export type Run = {
  go(id: SectionId): void;
  outside(): void;
  /** From the contact page on the MacBook to its own screen, without leaving the desk */
  toLaptop(): void;
  showSign(id: string, gently?: boolean): void;
  /** Sound on or off */
  sound(on: boolean): void;
  stop(): void;
};

export function clockText(hours: number) {
  const m = Math.floor(hours * 60);
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}

const TIP: Record<Thing, string> = {
  window: "Go outside",
  laptop: "Use the laptop",
  lamp: "Switch the lamp",
  mug: "Have a sip",
};
const EMPTY = "Get more coffee";
/** What the display throws on the desk, by what it shows. */
const SHINE: Record<string, [number, number, number]> = { about: [0.8, 0.82, 0.86], contact: [0.8, 0.82, 0.86], "": [0.09, 0.062, 0.048] };
const DARK: [number, number, number] = [0.07, 0.06, 0.08];

/** `again`: it has been running on this page already, and goes on from where it was */
export function run(parts: Parts, hooks: Hooks, projects: CityProject[], font: string, again = false): Run {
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
  const usual = () => (layout.portrait || layout.w < 820 ? 1.5 : layout.w > 1800 ? 1.15 : 1.4);
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, usual()) * quality;
  /** On a phone: how sharp and how often it can draw (made once the layout is known) */
  let phone: ReturnType<typeof createPace> | null = null;
  /** At the desk it may be sharper than out in the city */
  let sharpFor: "home" | "out" = "home";
  /** (a narrow window on a big screen can be pulled wide: then it gets no more dots than a page of that size) */
  const finest = () => sharpest(window.devicePixelRatio || 1, layout.w * layout.h, usual());
  const fitTo = (s: Stage, ratio: number) => s.resize(layout.w, layout.h, Math.min(ratio, finest()), Math.min(phone!.most, finest()));
  const fitStage = (s: Stage) => (phone ? fitTo(s, phone.state[sharpFor]) : s.resize(layout.w, layout.h, pixelRatio()));

  let printing = 0;
  /** Whether the first picture is there: nothing is printed before that */
  let live = false;
  const printBoards = () => {
    clearTimeout(printing);
    printing = window.setTimeout(async () => {
      if (small && !live) return;
      for (const id of BOARDS) {
        const el = parts.boards[id];
        if (!el) continue;
        await Promise.allSettled(
          Array.from(el.querySelectorAll("img"), (img) => {
            // (off the screen it would wait to be scrolled to)
            img.loading = "eager";
            return img.decode();
          })
        );
        if (stopped || !stage) return;
        const print = () => stage?.print(id, printPage(el, Math.min(2, 1280 / Math.max(1, el.offsetWidth))));
        if (small) await stage.turn(print, true);
        else print();
      }
    }, 60);
  };

  const measure = () => {
    const w = root.clientWidth;
    const h = canvas.clientHeight || window.innerHeight;
    const portrait = w / h < 0.9;
    // (a phone turned on its side has a page of another length: the same place in it is somewhere else)
    const turned = stage && phone && sized.w && w !== sized.w ? { y: eye.y, tops: { ...tops } } : null;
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
    if (turned) {
      const i = Math.max(0, SECTIONS.findLastIndex((id) => turned.tops[id] <= turned.y + 1));
      const [id, after] = [SECTIONS[i], SECTIONS[i + 1]];
      const into = turned.y - turned.tops[id];
      const y = Math.min(tops[id] + (after ? (into / Math.max(1, turned.tops[after] - turned.tops[id])) * (tops[after] - tops[id]) : into), root.scrollHeight - window.innerHeight);
      glide = null;
      lastY = eye.y = y;
      eye.speed = 0;
      window.scrollTo({ top: y, behavior: "instant" });
    }
  };
  measure();
  /** A phone, or a window no larger than one */
  const small = layout.portrait || layout.w < 820 || touch.matches;
  if (small) phone = createPace(finest());

  /* Start where the link points, or where the reader was before a reload. The page only got its
     full height a moment ago, so the browser's own jump went to the wrong place. */
  const PLACE = "city-place";
  const linked = SECTIONS.find((id) => location.hash === `#${id}`);
  const how = (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined)?.type;
  const saved = again || how === "reload" || how === "back_forward" ? Number(sessionStorage.getItem(PLACE)) : 0;
  const begin = () => window.scrollTo({ top: saved ? saved * layout.h : linked ? tops[linked] : 0, behavior: "instant" });
  // (someone who has begun to scroll while the page was loading stays where they are)
  let moved = !again && how === "navigate" && !linked && window.scrollY > 2;
  if (!moved) begin();
  const remember = () => sessionStorage.setItem(PLACE, String(window.scrollY / layout.h));
  window.addEventListener("pagehide", remember);
  // (a phone that needs the room ends a page in the background without another word)
  const leaving = () => document.hidden && remember();
  document.addEventListener("visibilitychange", leaving);

  const observer = new ResizeObserver(measure);
  observer.observe(document.body);
  for (const id of BOARDS) if (parts.boards[id]) observer.observe(parts.boards[id]!);
  window.addEventListener("resize", measure);

  /* -------------------------------------------------------------- scroll */
  /* Scrolling moves the camera from stop to stop. Let go between two of them, and it
     flies on to the next one in the same direction instead of hanging in the air. */
  let glide: Glide | null = null;
  /** A flight straight to somewhere, not along the route: to a section ("go"), or into or out of a project's building */
  /** A flight straight to somewhere, not along the route: to a section ("go"), into or out of a project's
   * building, or something done at home ("act": a sip, a trip to the kitchen) */
  let flying: { path: Flight; at: number; kind: "go" | "into" | "out" | "act" } | null = null;
  /** How full the mug is, and as it is shown (it goes down with each sip) */
  let coffee = 1;
  let coffeeShown = 1;
  let lastSip = 0;
  /** How much one sip takes: a real one when you reach for the mug, a little one on getting home */
  let sipSize = 0.34;
  /**
   * Leaving something half done that cannot simply be blended away (up from the desk with the mug, in the
   * kitchen, pouring): the picture dips to black, and comes back with you at the desk, the mug on it.
   */
  let dipping: { at: number; then: () => void; done: boolean; specific: boolean } | null = null;
  let dip = 0;
  const messy = (m: Moment | null) =>
    !!m && ((m.carry ?? 0) > 0.01 || (m.cupAt ?? 0) > 0.01 || (m.door ?? 0) > 0.01 || (m.carafe ?? 0) > 0.01 || (m.pour ?? 0) > 0.01 || (m.knob ?? 0) > 0.01 || inKitchen(m));
  const cut = (then: () => void, specific = true) => {
    // (whatever started meanwhile, after the cut began, is left alone)
    const cutFrom = flying;
    const guarded = () => {
      if (flying === cutFrom) then();
    };
    if (dipping && !dipping.done) {
      // a link, the MacBook or a project, chosen during the dip, is what happens; a scroll does not replace one
      if (specific || !dipping.specific) Object.assign(dipping, { then: guarded, specific });
    } else dipping = { at: performance.now(), then: guarded, done: false, specific };
  };
  let breakOff = (scrolled?: boolean) => undefined as void;
  let heading = 1;
  let quiet = 0;
  let held = false;
  let lastY = window.scrollY;
  const stopGlide = () => {
    moved = true;
    glide = null;
    quiet = performance.now(); // (the page only moves after this: it is not at rest, whatever it looks like)
    breakOff();
  };
  const glideTo = (to: number, seconds: number, since = performance.now()) => {
    // from where the picture is (it follows the page a little behind), at the speed it has: no jump, no stop
    const from = Math.max(eye.y, window.scrollY) > tops.index - layout.h ? window.scrollY : eye.y;
    if (Math.abs(to - from) < 2) return;
    if (still.matches) return window.scrollTo({ top: to, behavior: "instant" });
    heading = Math.sign(to - from);
    glide = { from, to, at: since, time: seconds * 1000, push: Math.min(2.6, Math.max(0, (eye.speed * seconds) / (to - from))) };
  };
  const onScrollOff = () => {
    if (flying && Math.abs(window.scrollY - lastY) > 2) breakOff(true);
  };
  const onScroll = () => {
    onScrollOff();
    const y = window.scrollY;
    if (!glide && Math.abs(y - lastY) > 0.5) {
      heading = Math.sign(y - lastY);
      quiet = performance.now();
      eager = null; // (on their way by themselves)
    }
    lastY = y;
  };
  const settle = (now: number, since: number) => {
    if (glide || flying || held || still.matches || now - quiet < 170) return;
    const at = window.scrollY;
    // (the picture is still catching up with the page)
    if (Math.abs(at - eye.y) > layout.h * 0.12) return;
    const { stops } = marks;
    if (stops.some((s) => at >= s.from - 1.5 && at <= s.to + 1.5)) return;
    // (the end of the page is a stop too: a phone's address bar can leave it a few dots short of the last one)
    if (at >= root.scrollHeight - window.innerHeight - 1.5) return;
    const next = stops.findIndex((s) => s.from > at);
    const i = next < 0 ? stops.length - 1 : next;
    const ahead = stops[i];
    const behind = stops[Math.max(0, i - 1)];
    // (past the last stop there is only the way back to it: there a page bounces off its end, or grows as the address bar goes)
    const on = heading > 0 || next < 0;
    // (no further than the page goes: with a phone's address bar drawn in, the last stop lies a little beyond its end)
    const to = Math.min(on ? ahead.from : behind.to, root.scrollHeight - window.innerHeight);
    // the way there, and how much of it is left
    const leg = Math.max(1, ahead.from - behind.to);
    const left = Math.abs(to - at) / leg;
    glideTo(to, Math.max(0.55, ahead.seconds * Math.pow(left, 0.55)), since);
  };
  const hold = (e: Event) => {
    // (a phone takes the pointer away as soon as the page moves with the finger, which is still on the glass: only its touches count)
    if ("touches" in e) held = (e as TouchEvent).touches.length > 0;
    else if ((e as PointerEvent).pointerType !== "touch") held = false;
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
    if (what === "mug" && stage && now3) {
      // a sip; or, when it is empty, a trip to the kitchen for more (without the kitchen, it simply fills)
      const seated = marks.route.at(0);
      // (without motion, simply: a sip, or a full mug again)
      if (still.matches) coffee = coffee > 0.04 ? Math.max(0, coffee - 0.34) : 0.92;
      else if (coffee > 0.04) {
        sipSize = 0.34;
        flying = { path: drink(seated), at: performance.now(), kind: "act" };
      } else if (stage.kitchen) {
        sipSize = 0.2;
        flying = { path: fetchCoffee(seated), at: performance.now(), kind: "act" };
      } else coffee = 1;
      puff = 1;
      setThing(null);
    }
  };
  window.addEventListener("pointermove", onMove);
  document.addEventListener("click", onClick);
  /** The hint stands beside what it is about, or beside the pointer for the window, and never on the things on the desk. */
  const DESK = ["laptop", "lamp", "mug"] as const;
  let edges: Record<(typeof DESK)[number], { x0: number; y0: number; x1: number; y1: number }> | null = null;
  const placeTip = () => {
    if (!thing || !stage) return;
    edges ??= Object.fromEntries(
      DESK.map((k) => {
        const e = stage!.outline(k);
        return [k, { x0: e.x0 * layout.w, y0: e.y0 * layout.h, x1: e.x1 * layout.w, y1: e.y1 * layout.h }];
      })
    ) as NonNullable<typeof edges>;
    const { offsetWidth: w, offsetHeight: h } = parts.tip;
    const { x, y } = mouse;
    const all = Object.values(edges);
    const pointer = { x0: x - 14, y0: y - 10, x1: x + 18, y1: y + 24 };
    const own = thing !== "window" ? edges[thing] : all.find((e) => x > e.x0 && x < e.x1 && y > e.y0 && y < e.y1) ?? pointer;
    const spots = [
      [x - w / 2, own.y1 + 8],
      [x - w / 2, own.y0 - h - 8],
      [own.x1 + 8, y - h / 2],
      [own.x0 - w - 8, y - h / 2],
    ].map(([a, b]) => {
      const left = Math.min(Math.max(a, 8), layout.w - w - 8);
      const top = Math.min(Math.max(b, 54), layout.h - h - 8);
      const over = [...all, pointer].some((e) => left < e.x1 && left + w > e.x0 && top < e.y1 && top + h > e.y0);
      return { left, top, far: Math.hypot(left + w / 2 - x, top + h / 2 - y) + (over ? 1e4 : 0) };
    });
    const best = spots.reduce((a, b) => (b.far < a.far ? b : a));
    // (between the lamp's arms there is no place for it: the note on the window says the same)
    parts.tip.dataset.on = thing === "window" && best.far > 200 ? "0" : "1";
    parts.tip.style.transform = `translate(${best.left.toFixed(1)}px, ${best.top.toFixed(1)}px)`;
  };
  const setThing = (next: Thing | null) => {
    if (next !== thing) {
      thing = next;
      edges = null; // (measured again: the camera is never twice in quite the same place)
      root.classList.toggle("can-click", !!next);
      if (next) parts.tip.textContent = next === "mug" && coffee <= 0.04 ? EMPTY : TIP[next];
      else parts.tip.dataset.on = "0";
    }
    placeTip();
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
  }, small);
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
    tell(l.now.weather.words);
  };
  /** The clock in the bar, right to the minute; the light only needs reading now and then. */
  let told = -1;
  const tell = (weatherWords: string) => {
    told = performance.now();
    const text = clockText(outside.hours()) + (weatherWords ? `, ${weatherWords}` : "");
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
  /* The boards and the contact page stay readable to screen readers and the Tab key when they are out of
     the camera's sight: set aside instead of hidden. Tabbing into one flies the camera to it. */
  const aside = new Set<HTMLElement>([parts.contact, ...BOARDS.flatMap((id) => (parts.boards[id] ? [parts.boards[id]!] : []))]);
  const hide = (el: HTMLElement) => {
    if (aside.has(el)) {
      if (el.style.opacity === "0" && el.style.visibility === "visible") return;
      el.style.visibility = "visible";
      el.style.opacity = "0";
      el.style.pointerEvents = "none";
      el.style.transform = "translate(-300vw, 0)";
    } else if (el.style.visibility !== "hidden") el.style.visibility = "hidden";
  };
  const lay = (el: HTMLElement, w: number, h: number, p: { x: number; y: number }[] | null, alpha = 1) => {
    const on = p && alpha > 0.01 && area(p) > 400 && Math.max(...p.map((q) => q.x)) > 0 && Math.min(...p.map((q) => q.x)) < layout.w;
    if (!on) {
      hide(el);
      return false;
    }
    el.style.visibility = "visible";
    el.style.opacity = alpha.toFixed(3);
    el.style.pointerEvents = "";
    el.style.transform = overlay(w, h, p);
    return true;
  };
  /* The display's page and the note lie under the picture, seen through holes cut in it (film.ts), so that a mug
     or a hand can pass in front of them. While the still picture fades they lie on top, as they did on it. */
  let under = false;
  const layUnder = (el: HTMLElement, w: number, h: number, corners: THREE.Vector3[] | null, alpha: number, round = 0): Hole | null => {
    if (!lay(el, w, h, corners && points(corners), alpha) || !under) return null;
    // the hole does the fading
    el.style.opacity = "1";
    return { corners: corners!, alpha, round };
  };
  const sought = (id: SectionId) => () => {
    // already there (give or take): nothing to do
    if (Math.abs(window.scrollY - tops[id]) < layout.h * 0.3) return;
    go(id);
  };
  const seekers = [...BOARDS.map((id) => [parts.boards[id], sought(id)] as const), [parts.contact, sought("contact")] as const];
  for (const [el, f] of seekers) el?.addEventListener("focusin", f);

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

  const eye: Eye = { y: window.scrollY, speed: 0, flown: 0 };
  let zoom = 0;
  let visiting: Sign | null = null;
  /** The door of the building you are in, or on your way into or out of */
  let building: Door | null = null;
  /** In front of that door, if there is no room behind it to walk into */
  let doorstep: Moment | null = null;
  let waited = 0;
  /** The place a project's page keeps for its picture: the one on the wall falls right on it. Narrow or low screens
   * show the page's own picture instead, and the bare wall behind it. */
  const roomy = () => layout.w >= 900 && layout.h >= 620 && layout.w / layout.h >= 1.15;
  let kept: { id: string; x: number; y: number; wide: number } | null = null;
  const slot = (id: string) => {
    if (!roomy()) return null;
    // (measured while the page is at its top; the first screen stays where it is as the rest comes up over it)
    const page = parts.panel.querySelector<HTMLElement>(".exhibit");
    if (page?.dataset.id === id && parts.panel.scrollTop < 1) {
      const r = page.querySelector(".print")?.getBoundingClientRect();
      if (r && r.width > 60) kept = { id, x: r.left + r.width / 2, y: r.top + r.height / 2, wide: r.width };
    }
    return kept;
  };
  let laying = 0;
  /** Where you stand in the room just now */
  let spot: { x: number; y: number; z: number; turn: number; tilt: number; fov: number } | null = null;
  let spotDone = false;
  /** What hangs in the gallery: this project's print, in its own light */
  const hang = (s: Sign) => {
    const p = projects.find((q) => q.id === s.id)!;
    import("./covers")
      .then(({ cover }) => cover(p, 1200))
      .catch(() => null)
      .then((picture) => stage?.gallery.show({ color: p.color, cover: picture, title: p.title }));
  };
  /** The sign whose stop the page was moved to, once its building had been entered */
  let settled: Sign | null = null;
  let cover = 0;
  let onWall = false;
  let onGround = false;
  let first = true;
  let from: Moment | null = null; // where the camera was when it set off
  let trip = 1;
  let veil = 1; // black at the start, until the picture is there
  let seconds = 0;
  let last = performance.now();
  let opened = 0;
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

  /* the window, the chair and the mug make their sounds as they happen */
  const sounds = createSounds(small);
  type Heard = Record<"hand" | "open" | "grab" | "chair" | "sip" | "knob" | "door" | "carry" | "pour" | "carafe" | "step" | "land" | "gate" | "eye", number>;
  let stepSound = 0;
  let heard: Heard | null = null;
  let lastHeard = 0;
  const listen = (m: Moment) => {
    const was = heard;
    const home = inside(m);
    heard = {
      hand: m.hand ?? 0, open: m.open, grab: m.grab ?? 0, chair: m.chair ?? 2, sip: m.sip ?? 0, knob: m.knob ?? 0, door: m.door ?? 0,
      carry: m.carry ?? 0, pour: m.pour ?? 0, carafe: m.carafe ?? 0, step: m.step ?? 0, land: m.land ?? 0, gate: m.gate ?? 0, eye: home ? roomPoint(m).y : 9,
    };
    // only near home, as things really move: not when the page jumps somewhere, after a pause, or in steps
    const gap = performance.now() - lastHeard;
    lastHeard = performance.now();
    // (a slow frame is still a frame: a busy computer or a small phone must not lose its sounds; only a real
    // gap, like a tab coming back after a while, is skipped)
    if (!was || still.matches || gap > 1500 || (!building && Math.hypot(m.x - HOME.x, m.y - HOME.y, m.up - HOME.up) > 60)) return;
    if (Math.abs(heard.open - was.open) > 0.5 || (["hand", "grab", "sip", "chair", "knob", "carafe", "step"] as const).some((k) => Math.abs(heard![k] - was[k]) > 1.2)) return;
    const up = (k: keyof Heard, v: number) => was[k] < v && heard![k] >= v;
    const down = (k: keyof Heard, v: number) => was[k] > v && heard![k] <= v;
    // (out in the air the hand is only ever counted from 4 back to 0, which is no lever)
    if (inside(m) && (up("hand", 1.15) || down("hand", 1.85))) sounds.play("lever");
    if (up("open", 0.015)) sounds.play("swing");
    if (down("open", 0.05)) sounds.play("shut");
    if (up("grab", 1.05) || up("chair", 0.25)) sounds.play("chair");
    if (down("chair", 0.8)) sounds.play("chair", 0.6);
    if (home && down("eye", 1.32)) sounds.play("sit");
    if (up("sip", 1.9)) sounds.play("sip");
    if (up("sip", 2.92) || down("carry", 0.06)) sounds.play("cup-down");
    if (up("sip", 1.1) || up("carry", 0.06)) sounds.play("cup-up");
    if (up("gate", 0.14)) sounds.play("gate-open");
    if (down("gate", 0.92)) sounds.play("gate-close");
    if (up("knob", 1.15)) sounds.play("door-open");
    if (down("door", 0.06)) sounds.play("door-close");
    if (up("pour", 0.3)) sounds.play("pour");
    if (up("carafe", 2.92)) sounds.play("carafe-down");
    if (up("land", 0.02)) sounds.play("land");
    // a footstep each time the count goes past a whole number: oak in the room, stone anywhere else
    // (only as the count goes up: a count being wound back after a walk is no walking)
    // (counted a hair before the whole number: standing still at 3, the count wavers between 2.9999 and 3)
    if (Math.floor(heard.step + 0.02) > Math.floor(was.step + 0.02)) {
      stepSound = (stepSound % 4) + 1;
      sounds.play(`step-${home && !inKitchen(m) ? "wood" : "tile"}-${stepSound}` as SoundName, 0.9);
    }
  };

  /* On a phone nothing is drawn more often than it needs: thirty times a second while you sit at the desk or read a
     board, and hardly at all behind a project's page. Whatever is touched, or scrolls, wakes it at once. */
  let rest = 0;
  const WAKES = ["pointerdown", "pointermove", "touchstart", "touchmove", "click", "wheel", "keydown", "scroll", "resize", "popstate", "hashchange", "focusin"];
  const wake = (e: Event) => {
    // (a page read in the gallery is scrolled over a picture that stands still)
    if (rest < 200 || !/touch|scroll|pointer|wheel/.test(e.type)) phone?.wake(performance.now());
  };
  for (const e of WAKES) window.addEventListener(e, wake, { passive: true, capture: true });
  /** What one picture takes, ms. The processor is at work on the next one while the graphics chip still draws this one: half its time is free. */
  const time = (s: Stage, picture: Parameters<Stage["draw"]>[0]) => {
    s.wait();
    const from = performance.now();
    s.draw(picture);
    const told = performance.now();
    s.wait();
    return performance.now() - from - (told - from) / 2;
  };
  /** A phone is timed over a few pictures of the desk and of the city, once everything in them is there; and, unless it
   * did as well as can be, once more when it has had a moment's rest: whatever else it was busy with only made it seem slower */
  let timings = 2;
  /** (not while everything else is still being made ready: see `settled`) */
  let timeAgain = Infinity;
  /** Whether all of the city is there: at the desk a phone starts without the streets */
  let whole = false;
  const fit = () => {
    const s = stage;
    if (!phone || !s || !light) return;
    const desk = marks.route.at(0), city = marks.route.at(marks.vista);
    let was = 0;
    phone.measure((home, ratio, shed) => {
      if (ratio !== was) fitTo(s, (was = ratio));
      s.shed(shed);
      // (the display and the mug as they are: their light on the desk would have to be made anew, and then back again)
      return time(s, { at: home ? desk : city, lean: { x: 0, y: 0 }, lamp, puff: 0, seconds, dt: 0, dim: 1, close: 0, screen, coffee: coffeeShown, holes: [null, null] });
    });
    s.shed(phone.state.shed);
    fitStage(s);
  };
  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    if (phone && !phone.due(now, rest)) return;
    const real = (now - last) / 1000;
    const dt = Math.min(0.05, real);
    last = now;
    const calm = still.matches;
    if (!calm) seconds += dt;
    const state = hooks.state();
    const H = layout.h;

    // (a glide goes on from the frame before: not even one frame stands still)
    if (!glide && !state.openId && !state.laptop) settle(now, now - dt * 1000);
    if (glide) {
      const [to, done] = gliding(glide, now);
      window.scrollTo({ top: to, behavior: "instant" });
      if (dt > 0) eye.speed = (to - eye.y) / dt;
      eye.y = to;
      if (done) {
        glide = null;
        quiet = now;
      }
    } else if (calm) eye.y = window.scrollY;
    else follow(eye, window.scrollY, dt, H, marks, tops.index - H * 0.6);
    let { y } = eye;

    /* where the scroll puts us */
    const back = y > tops.index;
    const track = back ? marks.back : marks.route;
    let at: Moment = calm ? track.rest(y) : track.at(y);

    // (the MacBook comes close only once nothing else is moving the camera)
    const close = state.laptop && !back && y < H * 0.5 && !flying && !dipping ? 1 : 0;
    zoom = calm ? close : clamp01(zoom + (close ? dt / 1.0 : -dt / 0.85));
    if (zoom > 0) at = { ...at, ...mixPose(at, screenPose(layout, 0.96 - 60 / H, 38, 52), ease(zoom)) };

    /* a project: fly to its building and straight in; closed, back out into the street */
    const doorOf = (s: Sign) => stage!.doors.find((d) => d?.id === s.id)!;
    // (one without a sign, or without a wall for a door, has nowhere to fly: it just opens)
    const wanted = state.openId ? stage?.signs.find((s) => s.id === state.openId && doorOf(s)) ?? null : null;
    const stand = (s: Sign): Moment => ({ ...AT_REST, ...galleryPose(doorOf(s), layout, slot(s.id)), open: 1 });
    // (from one project to the next, a step to where its picture is read)
    const standing = (s: Sign): Moment => {
      const d = doorOf(s);
      const to = stand(s);
      const t = { ...doorPoint(d, to), turn: to.turn - d.turn, tilt: to.tilt, fov: to.fov };
      if (!spot || calm) spot = t;
      const k = 1 - Math.exp(-dt * 6);
      spotDone = true;
      for (const f of ["x", "y", "z", "turn", "tilt", "fov"] as const) {
        spotDone &&= Math.abs(t[f] - spot[f]) < 1e-3;
        spot[f] += (t[f] - spot[f]) * k;
      }
      return { ...to, ...atDoor(d, spot.x, spot.y, spot.z, spot.turn, spot.tilt, spot.fov) };
    };
    if (!visiting || flying) spot = null;
    const poseOf = (s: Sign | null): Moment => (s ? doorstep ?? standing(s) : at);
    if (stage && wanted !== visiting && messy(now3) && !calm) {
      // a project opened while up with the mug: back at the desk first
      cut(() => {
        flying = null;
        now3 = { ...marks.route.at(0) };
      });
    } else if (stage && wanted !== visiting) {
      const here = now3 ?? at;
      if (first || calm || (wanted && visiting)) {
        // from one project to the next you stay where you are: it is the same room, with other things in it
        visiting = wanted;
        flying = null;
        trip = 1;
        doorstep = null;
        if (wanted) hang(wanted);
        else settled = null;
      } else if (wanted && roomy() && slot(wanted.id)?.id !== wanted.id && laying < 40) {
        laying++; // its page is still being laid out, and says where its picture goes
      } else if (wanted) {
        laying = 0;
        glide = null;
        trip = 1;
        const view = marks.route.at(marks.signs[projects.findIndex((p) => p.id === wanted.id)] ?? y);
        flying = { path: into(here, view, doorOf(wanted), stand(wanted), stage.heightAt), at: now, kind: "into" };
        visiting = wanted;
        doorstep = null;
        waited = 0;
        hang(wanted);
        // the MacBook is left behind
        if (state.laptop) hooks.closeLaptop();
      } else if (visiting) {
        const d = doorOf(visiting);
        // back out through its door into the street; turned back before getting there, just go back
        trip = 1;
        if (lastSip <= 0 || lastSip >= 4) sipSize = 0.2;
        const there = doorPoint(d, here);
        const reached = Math.abs(there.x) < 5 && there.z < 4 && there.y < 4;
        flying = { path: reached ? outOf(here, d, at, stage.heightAt, coffee > 0.2) : flight(here, at, stage.heightAt, coffee > 0.2), at: now, kind: "out" };
        visiting = null;
        doorstep = null;
        settled = null;
      }
    }
    if (dipping) {
      const t = (now - dipping.at) / 1000;
      if (!dipping.done && (t >= 0.32 || calm)) {
        dipping.done = true;
        // (what was sounding there, a pour or footsteps, stops with the picture)
        sounds.hush();
        dipping.then();
        heard = null; // and what jumps at the cut (the mug, the door) makes no sound of its own
      }
      dip = calm ? 0 : t < 0.32 ? ease(clamp01(t / 0.32)) : 1 - ease(clamp01((t - 0.4) / 0.5));
      if (dipping.done && (t > 0.9 || calm)) {
        dipping = null;
        dip = 0;
      }
    }
    // in and out of a building the page underneath stays where it is
    const travelling = !!flying && (flying.kind === "into" || flying.kind === "out");
    if (travelling !== root.classList.contains("travelling")) root.classList.toggle("travelling", travelling);
    if (flying) {
      const k = (now - flying.at) / (flying.path.seconds * 1000);
      if (k >= 1) {
        const { kind } = flying;
        flying = null;
        // the page moved on meanwhile: on from here to wherever it is now
        const gap = now3 && kind !== "into" ? Math.hypot(at.x - now3.x, at.y - now3.y, at.up - now3.up) : 0;
        if (stage && now3 && gap > 60) {
          flying = { path: flight(now3, at, stage.heightAt, false), at: now, kind: "go" };
          at = now3;
        } else if (now3 && gap > 0.05) {
          from = { ...now3 };
          trip = 0;
        }
      } else {
        now3 = flying.path.at(calm ? 1 : k);
        at = now3;
      }
    }
    // the desk takes over from its own still picture; anywhere else fades in from black
    if (stage && first && !visiting && y < H * 0.1) veil = 0;
    if (stage) first = false;
    veil = !stage ? 1 : clamp01(veil - dt / 0.55);
    if (!flying) at = poseOf(visiting);
    if (trip < 1 && from && !flying) {
      trip = clamp01(trip + dt / 1.25);
      const k = ease(trip);
      // (a hand holding something lets go of it, rather than playing its work backwards; and one that is
      // to be holding something where the route is only reaches for it as you get there)
      const to = at;
      at = blendMoments(from, to, k);
      for (const f of ["hand", "grab", "sip", "knob", "carafe", "take"] as const) {
        const a = from[f] ?? 0;
        const b = to[f] ?? 0;
        if ((a <= 0 && b > 0) || (a >= 4 && b > 0 && b < 4)) at[f] = b * THREE.MathUtils.smoothstep(k, 0.6, 1);
      }
    }
    now3 = at;
    listen(at);
    // the coffee: a third less with each sip, and up again as it is poured
    const sipNow = at.sip ?? 0;
    const pourNow = at.pour ?? 0;
    if (lastSip < 2.1 && sipNow >= 2.1) coffee = Math.max(0, coffee - sipSize);
    lastSip = sipNow;
    if (pourNow > 0.3) coffee = Math.max(coffee, 0.92 * THREE.MathUtils.smoothstep(pourNow, 0.3, 0.95));
    coffeeShown = pourNow > 0.3 || calm ? coffee : coffeeShown + (coffee - coffeeShown) * (1 - Math.exp(-dt * 2.5));

    /* inside the building the project's page comes up as you get to the middle of the room */
    // (a project without a sign of its own has nowhere to fly: it just opens)
    if (stage && visiting) building = doorOf(visiting);
    else if (stage && building && (flying?.kind !== "out" || Math.hypot(at.x - building.x, at.y - building.y) > 40)) building = null;
    const within = building ? doorPoint(building, at) : null;
    /** How far in behind that door, metres (a flight over the roofs is not, wherever it passes) */
    const deep = within && Math.abs(within.x) < 6 && within.y < 5 ? Math.max(0, -within.z) : 0;
    if (stage) {
      const { gallery } = stage;
      const id = building?.id ?? null;
      if (gallery.visiting !== id) {
        gallery.gate = 0;
        gallery.visit(id);
      }
      // the room has not come yet: wait a moment before its door; if it never comes, the project opens out here
      if (flying?.kind === "into" && within && within.z < 3.3 && Math.abs(within.x) < 2 && within.y < 3 && !gallery.loaded) {
        waited += real;
        flying.at += real * 1000;
        if (waited > 6) {
          doorstep = { ...at, gate: 0 };
          flying = null;
        }
      }
      gallery.gate = at.gate ?? 0;
    }
    const want =
      state.openId && !wanted ? 1 : !visiting || !within ? 0 : flying?.kind === "into" ? THREE.MathUtils.smoothstep(deep, 2.6, -doorPoint(building!, stand(visiting)).z - 0.35) : 1;
    if (Math.abs(want - cover) > 0.004 || (want !== cover && (want === 0 || want === 1))) {
      cover = want;
      root.classList.toggle("in-building", cover > 0.98);
    }
    // the picture on the wall is the page's own; and without the room the page stands on its own ground
    // (asked every frame: opened straight from a link, the page is there before the room is)
    const roomThere = !!stage?.gallery.loaded;
    const wall = cover > 0.98 && roomThere && !!kept && roomy();
    const ground = cover > 0 && !roomThere;
    if (wall !== onWall) root.classList.toggle("on-the-wall", (onWall = wall));
    if (ground !== onGround) root.classList.toggle("no-room", (onGround = ground));
    // once in, the page underneath moves to this sign's place in the street, to come out there
    if (visiting && cover > 0.98 && settled !== visiting) {
      settled = visiting;
      const to = marks.signs[projects.findIndex((p) => p.id === visiting!.id)];
      glide = null;
      if (to !== undefined && Math.abs(window.scrollY - to) > 2) {
        lastY = to;
        window.scrollTo({ top: to, behavior: "instant" });
        y = eye.y = to;
        eye.speed = 0;
        quiet = now;
      }
      if (state.laptop) hooks.closeLaptop();
    }

    /* the viewer's head */
    const k = 1 - Math.exp(-dt * 4);
    lean.x += (lean.tx - lean.x) * k;
    lean.y += (lean.ty - lean.y) * k;
    const indoors = inside(at);
    // (out in the open it leans over a metre; by the tower only as far as in the room, or a glance at the
    // button would carry you sideways into the wall beside your window)
    const away = indoors ? 0 : THREE.MathUtils.smoothstep(Math.hypot(at.x - HOME.x, at.y - HOME.y, at.up - HOME.up - 1.6), 4, 55);
    const byDoor = deep > 0 ? 0 : within ? THREE.MathUtils.smoothstep(Math.hypot(within.x, within.y, within.z), 2.5, 16) : 1;
    const reach = calm ? 0 : mix(0.05 * (1 - zoom * 0.92) * (back ? 0.2 : 1), 1.1, away * byDoor);
    const head = {
      x: lean.x * reach + (indoors && !calm ? Math.sin(seconds * 0.5) * 0.0015 * (1 - zoom) : 0),
      y: -lean.y * reach * 0.5 + (indoors && !calm ? Math.sin(seconds * 0.83) * 0.0012 * (1 - zoom) : 0),
    };
    aim(camera, at, head);

    /* what it sounds like from here */
    if (stage && light) {
      const { wind, rain } = light.now.weather;
      const gallery = deep > 0;
      sounds.air({
        eye: { x: camera.position.x, y: -camera.position.z, up: camera.position.y }, turn: at.turn,
        indoors: indoors || gallery, window: gallery ? at.gate ?? 0 : at.open, wind, rain, cars: stage.traffic, dt: real,
      });
    }

    /* lights */
    lightUp(now, false);
    if (now - told > 1000 && light) tell(light.now.weather.words);
    const wantLamp = lampOn ?? (light ? light.lamps > 0.45 : false) ? 1 : 0;
    lamp = calm ? wantLamp : clamp01(lamp + Math.sign(wantLamp - lamp) * Math.min(dt / 0.16, Math.abs(wantLamp - lamp)));
    puff = Math.max(0, puff - dt / 2.4);
    const shows = back ? "" : state.laptop === "desktop" ? "" : state.laptop ?? "";
    screen.lerp(wanted_.setRGB(...(SHINE[shows] ?? DARK)), calm ? 1 : 1 - Math.exp(-dt * 7));

    /* the pages under the picture */
    const shown = stage ? (1 - ease(veil)) * (1 - dip) : 0;
    const { offsetWidth: sw, offsetHeight: sh } = parts.screen;
    const inRoomNow = indoors && !inKitchen(at);
    // (fading out towards the kitchen's doorway, where the room behind is left)
    const doorway = inRoomNow ? 1 - THREE.MathUtils.smoothstep(roomPoint(at).z, 2.7, 3.35) : 0;
    // (once the live picture has faded in over the still one)
    if (stage && !opened) opened = now;
    under = !!stage && !back && now - opened > 1200;
    const holes: [Hole | null, Hole | null] = [
      layUnder(parts.screen, sw, sh, inRoomNow && (!back || layout.portrait) ? displayCorners : null, shown * doorway, 0.0068),
      layUnder(parts.note, 200, 200, inRoomNow && !back && zoom < 0.6 ? noteCorners : null, shown * doorway * (1 - clamp01(zoom * 1.7))),
    ];
    root.classList.toggle("see-through", holes.some(Boolean));

    const covered = back && y < tops.contact - H && !visiting && veil === 0;
    if (stage && !covered) {
      for (const s of stage.signs) {
        const p = projects.find((q) => q.id === s.id)!;
        const hot = s.id === state.hovered || s.id === state.openId;
        const on = hot ? 1.5 : state.matches(p) ? 1 : 0.02;
        s.power.value = calm ? on : mix(on, s.power.value, Math.exp(-dt * 12));
      }
      const s = stage;
      const picture = { at, lean: head, lamp, puff, seconds, dt: calm ? 0 : dt, dim: (1 - ease(veil)) * (1 - dip), close: ease(zoom), screen, coffee: coffeeShown, holes };
      if (phone) {
        // (from the desk's sharpness to the city's as you get up, and back once you sit)
        const place = indoors && !flying && zoom === 0 && (back || y < H * 0.02) ? "home" : indoors && sharpFor === "home" && !flying ? "home" : "out";
        if (place !== sharpFor) {
          resized ||= phone.state[place] !== phone.state[sharpFor];
          sharpFor = place;
        }
      } else if (opened_) tune(real);
      // (before this picture is drawn over it: nobody sees what a phone is timed with)
      if (phone && whole && timings && (timings === 2 || (rest > 0 && now > timeAgain))) {
        fit();
        timings = phone.state.out === phone.most ? 0 : timings - 1;
        timeAgain = Math.max(timeAgain, now + 6000);
      }
      if (resized) fitStage(s);
      resized = false;
      s.draw(picture);
      const changed = opened_ && phone?.tell(real, now, sharpFor === "home", rest > 0, () => time(s, { ...picture, dt: 0 }));
      if (changed) {
        s.shed(phone!.state.shed);
        resized = true;
      }
    }

    /* text laid over the picture */
    steady = zoom === 0 && !glide && !flying && !dipping && Math.abs(eye.speed) < 8 && trip >= 1;
    atDesk = indoors && !back && !visiting && !flying && y < H * 0.06;
    if (phone) {
      const poised = (zoom === 0 || zoom === 1) && !glide && !flying && !dipping && trip >= 1 && Math.abs(eye.speed) < 1 && Math.abs(window.scrollY - eye.y) < 1 && veil === 0;
      // (the still picture has faded, the lamp is on or off, and the steam of a fresh sip is gone)
      const settledHome = poised && indoors && !back && y < H * 0.02 && under && lamp === wantLamp && puff === 0;
      // (a board, or the contact page back at the desk)
      const reading = poised && !visiting && ((back && indoors) || (marks.stops.some((s) => y >= s.from - 1.5 && y <= s.to + 1.5) && BOARDS.some((id) => y > marks.seen[id][0] && y < marks.seen[id][1])));
      const inGallery = poised && !!visiting && cover > 0.98 && stage?.gallery.settled === true && (!spot || spotDone);
      rest = covered ? 120 : inGallery ? 240 : settledHome || reading ? 1000 / 30 : 0;
    }
    // the way home is offered everywhere but at home
    root.classList.toggle("away", !(atDesk || indoors));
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
      // (no further than a little beyond the screen: flying past a sign it would be as wide as the street, and a phone makes room for all of it)
      const EDGE = 60;
      const [x0, x1] = p ? [Math.max(-EDGE, Math.min(...p.map((q) => q.x)) - 4), Math.min(layout.w + EDGE, Math.max(...p.map((q) => q.x)) + 4)] : [0, 0];
      const [y0, y1] = p ? [Math.max(-EDGE, Math.min(...p.map((q) => q.y)) - 4), Math.min(H + EDGE, Math.max(...p.map((q) => q.y)) + 4)] : [0, 0];
      if (!p || size < 260 || x1 <= x0 || y1 <= y0) {
        el.style.pointerEvents = "none";
        el.style.transform = "translate(-9999px, 0)";
        continue;
      }
      el.style.pointerEvents = "auto";
      el.style.transform = `translate(${x0.toFixed(1)}px, ${y0.toFixed(1)}px)`;
      el.style.width = `${(x1 - x0).toFixed(1)}px`;
      el.style.height = `${(y1 - y0).toFixed(1)}px`;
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
  /** Until the live picture has been shown: what draws the first one, and shows it */
  let opening: ((t: number) => void) | null = null;
  const visibility = () => {
    cancelAnimationFrame(raf);
    if (!document.hidden && running) {
      last = performance.now();
      lightRead = -1e9;
      raf = requestAnimationFrame(opening ?? tick);
    }
  };
  document.addEventListener("visibilitychange", visibility);

  /* --------------------------------------------------------------- start */
  const lost = (e: Event) => {
    e.preventDefault();
    remember();
    hooks.lost();
  };
  canvas.addEventListener("webglcontextlost", lost);
  (async () => {
    try {
      // (the signs are painted with it; without it, with the next best)
      await document.fonts.load(`40px ${font}`).catch(() => undefined);
      // a moment's grace for the weather, so the first sky is already the right one
      const grace = Promise.race([weather, new Promise((done) => setTimeout(done, 2500))]);
      const y = window.scrollY;
      const [made] = await Promise.all([
        createStage(canvas, {
          small,
          font,
          projects: projects.map((p) => ({ id: p.id, lines: p.sign, color: p.color })),
          start: { at: (y > tops.index ? marks.back : marks.route).at(y), desk: marks.route.at(0), w: layout.w, h: layout.h, light: light! },
        }),
        grace,
      ]);
      if (stopped) return made.dispose();
      stage = made;
      turning = null;
      sized = { w: 0, h: 0 };
      measure();
      fitStage(stage);
      resized = false;
      lightUp(performance.now(), false);
      await made.warm(marks.route.at(0), () => stopped);
      // (somebody who could not wait is out there already)
      if (window.scrollY > layout.h * 0.25) {
        await made.street();
        whole = true;
      }
      if (stopped) return;
      lightUp(performance.now(), true);
      lamp = lampOn ?? light!.lamps > 0.45 ? 1 : 0;
      if (!moved) begin();
      eye.y = window.scrollY;
      running = true;
      let tries = 5;
      opening = (t) => {
        last = t;
        tick(t);
        // the still picture stays until there really is another one to take its place
        if (!made.visible()) {
          if (!--tries) return hooks.flat(new Error("The picture stays empty"));
          resized = true;
          cancelAnimationFrame(raf);
          raf = requestAnimationFrame(opening!);
          return;
        }
        opening = null;
        hooks.ready();
        live = true;
        const { outing, settled } = made.rest();
        if (!small) return open();
        printBoards();
        // (nobody is kept in for long: what is not there by then comes while they are on their way)
        Promise.race([outing, new Promise((done) => setTimeout(done, 5000))]).then(open);
        outing.then(() => sounds.ahead("first"));
        settled.then(() => {
          if (stopped) return;
          timeAgain = performance.now() + 1000;
          if (!sparing()) sounds.ahead("all");
          made.peek();
        });
      };
      raf = requestAnimationFrame(opening);
    } catch (error) {
      if (!stopped) hooks.flat(error);
    }
  })();

  /** On a phone the picture is there a moment before the rest of the city is. Whoever asks to go somewhere by then sets off as soon as it is. */
  let opened_ = false;
  let eager: (() => void) | null = null;
  const open = () => {
    if (stopped) return;
    opened_ = whole = true;
    // (a phone asks with a dialog over everything: not before there is something to see behind it)
    if (small) outside.locate();
    hooks.open();
    // (unless they have turned to something else meanwhile)
    const { openId, laptop } = hooks.state();
    if (!openId && !laptop) eager?.();
    eager = null;
  };
  /** Out of the window to look at the city: up from the chair and open the window, then out */
  const toCity = () => (stage ? flyTo(marks.vista) : glideTo(marks.vista, 4.2));
  breakOff = (scrolled = false) => {
    // going in or out of a building is not something a scroll wheel can stop halfway
    if (!flying || (flying.kind !== "go" && flying.kind !== "act")) return;
    // a sip or a trip to the kitchen goes on through a tap or a key: only the page itself moving stops it
    if (flying.kind === "act" && !scrolled) return;
    // nor is the middle of the window: in or out, it is gone through first, and the page followed from there
    const to = (eye.y > tops.index ? marks.back : marks.route).at(window.scrollY);
    if (flying.kind === "go" && inside(now3 ?? to) !== inside(to)) return;
    // nor is a mug in your hand or a carafe mid-pour: back at the desk, the route takes over from there
    if (messy(now3)) {
      return cut(() => {
        flying = null;
        from = { ...marks.route.at(0) };
        now3 = from;
        trip = 0;
      }, false);
    }
    // the camera picks up the route from wherever the flight was
    from = { ...(now3 ?? flying.path.at(1)) };
    trip = 0;
    flying = null;
  };
  /** Straight to a place along the page, and the page with it */
  const flyTo = (target: number) => {
    if (stage && now3 && !opened_) return void (eager = () => flyTo(target));
    if (!stage || !now3 || still.matches) return window.scrollTo({ top: target, behavior: "instant" });
    if (messy(now3)) {
      return cut(() => {
        flying = null;
        now3 = { ...marks.route.at(0) };
        flyTo(target);
      });
    }
    const to = (target > tops.index ? marks.back : marks.route).at(target);
    // (home before there are chairs and a floor to land on, on a phone with a slow line: there at once, at the desk)
    if (!stage.homely && inside(to) && !inside(now3)) {
      return cut(() => {
        flying = null;
        now3 = { ...to };
        arrive(target);
      });
    }
    glide = null;
    // already there
    if (Math.hypot(to.x - now3.x, to.y - now3.y, to.up - now3.up) < 0.3) return window.scrollTo({ top: target, behavior: "instant" });
    trip = 1; // a blend still on its way would take over again when the flight ends
    if (lastSip <= 0 || lastSip >= 4) sipSize = 0.2; // (a sip already under way is the size it was)
    flying = { path: flight(now3, to, stage.heightAt, coffee > 0.2), at: performance.now(), kind: "go" };
    arrive(target);
  };
  /** The page itself is there at once; the picture may still be on its way */
  const arrive = (target: number) => {
    lastY = target;
    window.scrollTo({ top: target, behavior: "instant" });
    eye.y = target;
    eye.speed = 0;
    quiet = performance.now();
  };
  const go = (id: SectionId) => {
    const target = id === "home" ? 0 : tops[id];
    if (stage && !still.matches && now3) return flyTo(target);
    const far = Math.abs(tops[id] - window.scrollY) / layout.h;
    const near = id === "about" && window.scrollY < layout.h * 0.4;
    glideTo(target, near ? 4.6 : Math.min(5.2, 1.4 + far * 0.55));
  };

  const toLaptop = (): void => {
    if (messy(now3) && !still.matches) {
      return cut(() => {
        flying = null;
        now3 = { ...marks.route.at(0) };
        toLaptop();
      });
    }
    // the camera is at the MacBook already: it only has to come a little closer
    const here = now3;
    glide = null;
    flying = null;
    zoom = 1;
    lastY = 0;
    window.scrollTo({ top: 0, behavior: "instant" });
    eye.y = 0;
    eye.speed = 0;
    quiet = performance.now();
    if (here && !still.matches) {
      from = { ...here };
      trip = 0;
    }
  };

  return {
    go,
    outside: toCity,
    toLaptop,
    showSign(id, gently) {
      const to = marks.signs[projects.findIndex((p) => p.id === id)];
      if (to === undefined) return;
      if (gently) glideTo(to, Math.min(4, 1 + (Math.abs(to - window.scrollY) / layout.h) * 0.5));
      else window.scrollTo({ top: to, behavior: "instant" });
    },
    sound(on) {
      sounds.on = on;
    },
    stop() {
      stopped = true;
      sounds.stop();
      outside.stop();
      clearTimeout(printing);
      history.scrollRestoration = restoration;
      cancelAnimationFrame(raf);
      observer.disconnect();
      for (const e of WAKES) window.removeEventListener(e, wake, { capture: true });
      window.removeEventListener("pagehide", remember);
      document.removeEventListener("visibilitychange", leaving);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("wheel", stopGlide);
      for (const e of ["touchstart", "touchend", "touchcancel", "pointerup", "pointercancel"]) window.removeEventListener(e, hold);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onMouse);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("click", onClick);
      document.removeEventListener("visibilitychange", visibility);
      for (const [el, f] of seekers) el?.removeEventListener("focusin", f);
      canvas.removeEventListener("webglcontextlost", lost);
      root.classList.remove("see-through", "can-click", "portrait", "on-street", "keys", "travelling", "in-building", "on-the-wall", "no-room");
      // give the texts back to the ordinary page
      for (const el of [parts.screen, parts.note, parts.contact, ...BOARDS.map((id) => parts.boards[id]), ...Array.from(parts.signs.values())])
        el?.removeAttribute("style");
      stage?.dispose();
    },
  };
}
