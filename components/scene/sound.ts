import { createAmbience, createWayOut, OUTSIDE, type Air, type Ambience, type Outside } from "./ambience";
import { bytes } from "./files";

/**
 * Everything the page lets you hear: the room's few sounds (the window's lever
 * and latch, the chair's castors, a sip of coffee), each played as it happens,
 * and behind them the air and the streets outside (see ambience.ts). All of it
 * is made in 3d/tools/sounds.py.
 *
 * A browser only lets a page make a sound after the visitor has clicked,
 * tapped or pressed a key on it; until then everything here stays quiet.
 */

const NAMES = [
  "lever", "swing", "shut", "door-open", "door-close", "gate-open", "gate-close", "land", "chair", "sit", "sip", "cup-down", "cup-up", "pour", "carafe-down",
  "step-wood-1", "step-wood-2", "step-wood-3", "step-wood-4", "step-tile-1", "step-tile-2", "step-tile-3", "step-tile-4",
] as const;
export type SoundName = (typeof NAMES)[number];
type File = SoundName | Outside;
const KEY = "sound";
/** The way out of the window, the first thing most visitors do; then what is out there, and home again. A phone fetches these before the others. */
const FIRST: File[] = ["chair", "lever", "swing"];
const SOON: File[] = [...FIRST, "wind", "traffic", "land", "shut", "step-wood-1", "step-wood-2", "step-wood-3", "step-wood-4", "sit", "cup-up", "sip", "cup-down"];

export type Sounds = {
  play(name: SoundName, gain?: number): void;
  /** What is outside, as heard from here: call it with every frame */
  air(a: Air): void;
  /** Stop whatever is sounding in the room (the picture has cut away from it) */
  hush(): void;
  /** There is time now to fetch what will be heard: at the very first, or all of it */
  ahead(what: "first" | "all"): void;
  on: boolean;
  stop(): void;
};

/** `sparing`, on a phone, fetches only what comes first until it is told there is time for the rest (`ahead`). */
export function createSounds(sparing = false): Sounds {
  let context: AudioContext | null = null;
  let way: ReturnType<typeof createWayOut> | null = null;
  let ambience: Ambience | null = null;
  const wanted: File[] = sparing ? [] : [...NAMES, ...OUTSIDE];
  const want = (names: readonly File[]) => {
    for (const name of names) if (!wanted.includes(name)) wanted.push(name);
  };
  const buffers = new Map<File, AudioBuffer>();
  /** The files, fetched ahead (that needs no click); a file that fails is fetched again next time */
  const files = new Map<File, Promise<ArrayBuffer>>();
  const decoding = new Set<File>();
  /** Files this browser could not make sense of, and how often it has tried */
  const odd = new Map<File, number>();
  const playing = new Map<AudioBufferSourceNode, GainNode>();
  const kept = (value?: string) => {
    try {
      if (value) localStorage.setItem(KEY, value);
      return localStorage.getItem(KEY);
    } catch {
      return null; // a browser that keeps nothing
    }
  };
  let on = kept() !== "off";
  let gone = false;
  const fetchAll = () => {
    for (const name of wanted) {
      if (buffers.has(name) || files.has(name) || (odd.get(name) ?? 0) > 2) continue;
      const file = bytes(`sound/${name}.${(NAMES as readonly string[]).includes(name) ? "wav" : "m4a"}`, FIRST.includes(name) ? "high" : "low");
      file.catch(() => files.delete(name));
      files.set(name, file);
    }
  };
  const decodeAll = () => {
    const c = context;
    if (!c || gone) return;
    fetchAll();
    files.forEach((file, name) => {
      if (buffers.has(name) || decoding.has(name)) return;
      decoding.add(name);
      file
        .then((b: ArrayBuffer) =>
          c.decodeAudioData(b).catch((error) => {
            odd.set(name, (odd.get(name) ?? 0) + 1);
            throw error;
          })
        )
        .then((b: AudioBuffer) => buffers.set(name, b))
        // (decoding uses the file up: a failed one is fetched again)
        .catch(() => files.delete(name))
        .finally(() => decoding.delete(name));
    });
  };
  // fetched a little after the page starts, so as not to slow the picture down; or at the first press
  const early = window.setTimeout(() => on && !sparing && fetchAll(), 6000);
  let resting = 0;
  let asleep = false;
  const wake = () => {
    if (!on || gone) return;
    if (!context) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      context = new Context();
      way = createWayOut(context);
      want(SOON);
    }
    decodeAll();
    window.clearTimeout(resting);
    way?.volume(1, 0.03);
    // (suspended, or on an iPhone "interrupted" by a call or another app; or just about to be, by us)
    if (context.state !== "running" || asleep) context.resume().catch(() => undefined);
    asleep = false;
  };
  // every kind of press counts: browsers differ in which ones may start sound (Safari wants a click or a tap's end)
  const gestures = ["pointerdown", "pointerup", "click", "keydown", "touchstart", "touchend"] as const;
  for (const g of gestures) window.addEventListener(g, wake, { passive: true });
  /** What is sounding in the room dies away in a few hundredths of a second: cut off dead it would click */
  const silence = () => {
    const now = context?.currentTime ?? 0;
    playing.forEach((level, source) => {
      level.gain.setTargetAtTime(0, now, 0.008);
      try {
        source.stop(now + 0.05);
      } catch {
        // already over
      }
    });
    playing.clear();
  };
  /** All of it quiet at once, and then the whole machinery stopped */
  const rest = () => {
    silence();
    way?.volume(0, 0.01);
    window.clearTimeout(resting);
    resting = window.setTimeout(() => {
      asleep = true;
      context?.suspend().catch(() => undefined);
    }, 80);
  };
  // it pauses with the tab; a tab coming back, or the sound going somewhere else (headphones), can leave it paused: wake it again
  const turned = () => {
    if (!context) return;
    if (document.visibilityState === "hidden") rest();
    else wake();
  };
  document.addEventListener("visibilitychange", turned);
  return {
    play(name, gain = 1) {
      if (!on || !context || !way) return;
      const c = context;
      const to = way.all;
      const buffer = buffers.get(name);
      if (!buffer) return decodeAll(); // not there yet, or lost on the way: try again for next time
      const start = () => {
        const source = c.createBufferSource();
        source.buffer = buffer;
        const level = c.createGain();
        level.gain.value = gain;
        source.connect(level).connect(to);
        source.onended = () => {
          playing.delete(source);
          level.disconnect();
        };
        playing.set(source, level);
        source.start();
      };
      if (c.state === "running") return start();
      // paused: ask it to go on, and play if it does so straight away. A sound only let out much later (a
      // phone allowing sound at the first tap after a swipe) would come out late, all of them at once: those are dropped.
      const asked = performance.now();
      c.resume()
        .then(() => on && performance.now() - asked < 300 && start())
        .catch(() => undefined);
    },
    air(a) {
      if (!on || gone || !context || !way || context.state !== "running") return;
      ambience ??= createAmbience(context, way.all, (name) => buffers.get(name));
      if (a.rain > 0.02 && !wanted.includes("rain")) {
        wanted.push("rain");
        decodeAll();
      }
      ambience.air(a);
    },
    hush: () => silence(),
    ahead(what) {
      if (gone) return;
      want(what === "first" ? FIRST : [...SOON, ...NAMES, ...OUTSIDE]);
      // (before the first press they are only fetched; after it, made ready to be played too)
      if (on && context) decodeAll();
      else if (on) fetchAll();
    },
    get on() {
      return on;
    },
    set on(value) {
      on = value;
      kept(value ? "on" : "off");
      if (value) wake();
      else rest();
    },
    stop() {
      gone = true;
      window.clearTimeout(early);
      window.clearTimeout(resting);
      for (const g of gestures) window.removeEventListener(g, wake);
      document.removeEventListener("visibilitychange", turned);
      silence();
      ambience?.stop();
      context?.close().catch(() => undefined);
    },
  };
}
