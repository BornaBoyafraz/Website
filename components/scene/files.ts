import { LIGHTER } from "./lighter";

/**
 * Every file of the scene comes through here: "desk/tex-00.webp" is turned into an address, fetched once,
 * and asked for again if the line drops. What the first picture needs is already on its way by then: a few
 * lines in the head of the page (early.ts) start it with the HTML, and leave it where this finds it.
 */

declare global {
  interface Window {
    /** What those lines leave behind: the files they asked for, by address */
    __early?: Record<string, Promise<ArrayBuffer> | undefined>;
  }
}

/** Changes when anything in public/scene does (next.config.js), so a browser may keep every file for good */
const VERSION = process.env.SCENE_VERSION;

/** The address of a file, and on a phone of its smaller version if it has one */
export const address = (path: string, small = light) => `/scene/${small && LIGHTER.has(path) ? "s/" : ""}${path}${VERSION ? `?v=${VERSION}` : ""}`;
let light = false;
/** Say once, before anything is fetched, whether this is a phone */
export const lighten = (small: boolean) => void (light = small);

/** So long, and then until there is a connection at all, if there is none */
const wait = async (ms: number) => {
  await new Promise((done) => setTimeout(done, ms));
  if (navigator.onLine === false) await new Promise((done) => window.addEventListener("online", done, { once: true }));
};
/** A lower place in the line than the page's own text, styles and code, unless somebody is waiting for it at this moment */
const ask = async (url: string, priority: RequestPriority = "low") => {
  const reply = await fetch(url, { priority });
  if (!reply.ok) throw new Error(`${url}: ${reply.status}`);
  return reply.arrayBuffer();
};
/** A phone loses its connection now and then: twice more, after half a second and after two */
const insist = (url: string, first: Promise<ArrayBuffer>) => first.catch(() => wait(500).then(() => ask(url))).catch(() => wait(2000).then(() => ask(url)));

/** Whether this visitor asked for less data */
export const sparing = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;

/**
 * What is only fetched ahead goes a few at a time, in its order. Today's hosts send all they are asked for side by side:
 * fifty files asked for at once would all come last, the hand that opens the window no sooner than the kitchen's door.
 */
const LINES = 4;
let taken = 0;
const waiting = new Map<string, () => void>();
const next = () => {
  for (const [url, go] of Array.from(waiting)) {
    if (taken >= LINES) return;
    waiting.delete(url);
    go();
  }
};
const inTurn = (url: string) =>
  new Promise<ArrayBuffer>((done) => {
    waiting.set(url, () => {
      taken++;
      const file = ask(url);
      done(file);
      const over = () => (taken--, next());
      file.then(over, over);
    });
  });

/** What is on its way, or has been fetched ahead and not been asked for yet */
const going = new Map<string, Promise<ArrayBuffer>>();
/** What somebody has had already: not to be fetched ahead any more */
const had = new Set<string>();
const start = (url: string, priority?: RequestPriority, patient = false) => {
  const early = window.__early;
  const first = early?.[url];
  if (early) delete early[url];
  const file = insist(url, first ?? (patient ? inTurn(url) : ask(url, priority)));
  going.set(url, file);
  // (a failure is for whoever wants the file; and may be different next time)
  file.catch(() => going.delete(url));
  return file;
};

/** The contents of a file. Whoever asks while it is still on its way gets the same one. */
export function bytes(path: string, priority?: RequestPriority): Promise<ArrayBuffer> {
  const url = address(path);
  const file = going.get(url) ?? start(url, priority);
  had.add(url);
  // (still waiting for its turn: that is now)
  const go = waiting.get(url);
  waiting.delete(url);
  go?.();
  // (once it is there and has been handed out it need not be kept)
  file.then(() => going.delete(url)).catch(() => undefined);
  return file;
}
export const json = async <T>(path: string) => JSON.parse(new TextDecoder().decode(await bytes(path))) as T;

/** Set these on their way, one after the other; `bytes` finds them */
export function ahead(paths: readonly string[]) {
  for (const url of paths.map((p) => address(p))) if (!going.has(url) && !had.has(url)) start(url, "low", true);
  next();
}

/* ------------------------------------------------------------- what is needed when */

const desk = (...names: string[]) => names.map((n) => `desk/${n}`);
const tex = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `desk/tex-${String(from + i).padStart(2, "0")}.webp`);
const STATES = ["sky", "sun", "lamp", "screen"];

/** The desk and what is behind its window: the first picture, whatever the screen */
export const FIRST = [
  ...desk("desk.json", "desk.bin"),
  "city/city.json", "city/city.bin", "sky/clouds.webp", "city/sky-seen.webp", "city/ground.webp",
  ...STATES.flatMap((s) => desk(`light-shell-${s}.webp`, `light-things-${s}.webp`, `probe-${s}.webp`)),
  // the desk's wood, the wall and the sill, the keys
  ...tex(0, 9),
];
/** The plant and the lamp: beside the laptop, so out of the picture on a phone held upright until you get up */
export const BESIDE = tex(10, 15);
/** What can only be told apart from closer by: people and traffic, the surface of the road and the pavement */
export const STREET = ["city/life.json", "city/life.bin", "city/road.webp", "city/paving.webp"];
/** The visitor's own hands and feet */
export const HANDS = ["hand/hand.json", "hand/hand.bin", "hand/skin-relief.webp", "hand/skin-colour.webp", ...tex(30, 30)];
export const FEET = ["feet/feet.json", "feet/feet.bin"];
/** The gallery behind the projects' doors */
export const GALLERY = [
  "gallery/gallery.json", "gallery/gallery.bin",
  ...["lamps", "strip", "day"].flatMap((s) => [`gallery/light-${s}.webp`, `gallery/probe-${s}.webp`]),
  ...["concrete", "leaves", "oak", "plaster-n", "plaster"].map((n) => `gallery/tex-${n}.webp`),
];
