/**
 * How sharp a phone can afford to draw, and how often.
 *
 * Phones differ by a factor of ten. Each is timed over a few real pictures while nobody sees them, and gets the
 * sharpness it can keep up with: between 1.25 and 2 dots for each dot of the page. One that cannot even do that
 * gives up what shows least (`shed`), and the slowest of all draws thirty even pictures a second rather than sixty
 * ragged ones. At the desk, where thirty are plenty, almost any phone can draw its sharpest. After that this only
 * steps in when the phone gets hot, or turns out faster than it seemed.
 */

/** Dots for each dot of the page */
const SHARP = { least: 1.25, most: 2 };
/** And never more than so many dots in all: a tablet has four times the page of a phone, and not the memory for it */
const DOTS = 2.2e6;
/** The sharpest to draw on a page of so many dots. `usual`: what every screen of this shape was always given, and is still worth trying. */
export const sharpest = (dpr: number, page: number, usual: number) => Math.min(SHARP.most, dpr, Math.max(usual, Math.sqrt(DOTS / page)));
/** The most one picture may take, ms: at sixty a second, and at thirty */
const SIXTY = 14;
const THIRTY = 27;
const HALF = 1000 / 30;

/** How long one picture takes in all, ms: at the desk or out over the city, at so many dots, with so much left out */
export type Timer = (home: boolean, ratio: number, shed: number) => number;

export function createPace(most: number) {
  const least = Math.min(SHARP.least, most);
  const state = {
    /** Dots for each dot of the page, at the desk and away from it */
    home: most,
    out: Math.min(1.5, most),
    /** 0 everything, to 3 the least that still looks right */
    shed: 0,
    /** Between pictures at full speed, ms: 0 as often as the screen can */
    every: 0,
  };
  /** Between two of the screen's own beats, ms */
  let beat = 1000 / 60;
  let beatAt = 0;
  let drawn = -1e9;
  let awake = -1e9;
  /** How long it rests between pictures just now, ms */
  let resting = 0;

  /* what it has been like lately */
  let frames = 0;
  let spent = 0;
  let skip = 40;
  let slow = 0;
  let easy = 0;
  let checked = -1e9;
  let timed = false;
  /** When it last had to give way: a phone that was too warm a minute ago still is */
  let gaveWay = -1e9;

  const step = (v: number) => Math.min(most, Math.round(v * 16) / 16);
  const rest_ = () => {
    frames = spent = slow = easy = 0;
    skip = 30;
  };
  const choose = (time: Timer): Pick<typeof state, "out" | "shed" | "every"> => {
    // (the first picture after a change is slow whatever the phone is like)
    const at = (ratio: number, shed: number) => {
      time(false, ratio, shed);
      return Math.min(time(false, ratio, shed), time(false, ratio, shed));
    };
    const big = at(most, 0);
    if (big < SIXTY) return { out: most, shed: 0, every: 0 };
    // what depends on the size of the picture, and what does not; and how much of that can be given up
    const little = Math.min(big, at(least, 0));
    const dots = Math.max(0.01, (big - little) / (most * most - least * least));
    const whole = Math.max(0, little - dots * least * least);
    const fits = (ms: number, rest: number) => Math.sqrt(Math.max(0, ms - rest) / dots);
    if (fits(SIXTY, whole) >= 1.5) return { out: step(fits(SIXTY, whole)), shed: 0, every: 0 };
    const half = Math.min(whole, Math.max(0, at(least, 2) - dots * least * least));
    const rests = [whole, (whole + half) / 2, half, Math.max(0, half - (whole - half) / 2)];
    for (const shed of [1, 2, 3]) if (fits(SIXTY, rests[shed]) >= (shed < 2 ? 1.5 : shed < 3 ? 1.35 : least)) return { out: step(fits(SIXTY, rests[shed])), shed, every: 0 };
    // not even so: half as many pictures, and those good ones
    for (const shed of [0, 1, 2]) if (fits(THIRTY, rests[shed]) >= 1.6) return { out: step(fits(THIRTY, rests[shed])), shed, every: HALF };
    return { out: step(Math.max(least, fits(THIRTY, rests[3]))), shed: 3, every: HALF };
  };

  return {
    state,
    most,
    /** Time a few pictures, and settle on what to draw. Takes as long as five of them, or ten on a slow phone. The better of two goes counts. */
    measure(time: Timer) {
      const next = choose(time);
      time(true, most, 0);
      const desk = time(true, most, 0);
      const home = desk < THIRTY ? most : step(Math.max(next.out, most * Math.sqrt(THIRTY / desk)));
      const better = next.every !== state.every ? !next.every : next.shed !== state.shed ? next.shed < state.shed : next.out > state.out;
      if (!timed || better) Object.assign(state, next);
      state.home = timed ? Math.max(state.home, home) : home;
      timed = true;
      rest_();
    },
    /** Something was touched or has started to move: full speed, at once */
    wake(now: number) {
      awake = now;
    },
    /**
     * Whether to draw at this beat of the screen. `rest`: how long there may be between pictures while nothing
     * moves but what is small and far away, ms; 0 for no rest.
     */
    due(now: number, rest: number) {
      const gap = now - beatAt;
      beatAt = now;
      // (the screen's beat is the shortest there is: they get longer when the phone is busy, which says nothing; see `tell`)
      if (gap > 4 && gap < beat) beat += (gap - beat) * 0.3;
      const now_ = now - awake > 700 && rest > state.every ? rest : 0;
      if (now_ !== resting) frames = spent = 0;
      resting = now_;
      let every = resting || state.every;
      // a screen that beats 120 times a second gets every second one: more pictures would only make the phone warm
      if (beat < 10.5) every = Math.max(every, 1000 / 60);
      if (now - drawn < every - Math.min(5, beat * 0.45)) return false;
      drawn = now;
      return true;
    },
    /**
     * After a picture: `real` seconds since the one before. True if something has to change. `still`: nothing much
     * moves, so a small change goes unseen. `probe` times one whole picture.
     */
    tell(real: number, now: number, home: boolean, still: boolean, probe: () => number) {
      // (after a pause, or while it hardly draws at all, this says nothing)
      if (real > 0.25 || resting > 50) {
        frames = spent = 0;
        skip = Math.max(skip, 4);
        return false;
      }
      if (skip > 0) {
        skip--;
        return false;
      }
      spent += real * 1000;
      if (++frames < 60) return false;
      const mean = spent / frames;
      frames = spent = 0;
      // (never more than sixty a second: a screen that beats ninety times would cost the picture its sharpness)
      const want = Math.max(resting || state.every, beat, 1000 / 60);
      const key = home ? "home" : "out";
      if (mean > want * 1.22) {
        easy = 0;
        // twice in a row, or once when it is bad; in the middle of a flight only when it is worse than a change would be
        if (++slow < (mean > want * 1.8 ? 1 : 2) || (!still && mean < want * 1.8) || now - checked < 4000) return false;
        checked = now;
        slow = 0;
        // is it the drawing at all? A phone saving its battery beats thirty times a second however little is drawn
        const cost = probe();
        if (cost < want * 0.8) {
          if (!resting && !state.every) beat = Math.min(mean, HALF);
          return false;
        }
        gaveWay = now;
        const before = `${state[key]},${state.shed},${state.every}`;
        if (state[key] > 1.45) state[key] = step(Math.max(1.4, state[key] * Math.min(0.94, Math.max(0.8, Math.sqrt((want * 0.85) / cost)))));
        else if (state.shed < 2) state.shed++;
        else if (state[key] > least) state[key] = step(Math.max(least, state[key] * 0.88));
        else if (state.shed < 3) state.shed++;
        else if (!state.every) Object.assign(state, { every: HALF, out: Math.max(state.out, Math.min(most, 1.5)) });
        rest_();
        return before !== `${state[key]},${state.shed},${state.every}`;
      }
      slow = 0;
      // all is well: see now and then whether there is room for more, but never soon after having had to give way
      if (!still || (state[key] >= most && (home || !state.every)) || ++easy < 12 || now - gaveWay < 120000) return false;
      const room = probe() < (home ? THIRTY : SIXTY) * 0.78;
      rest_();
      if (room && state.every && !home) state.every = 0;
      else if (room) state[key] = step(state[key] * 1.12);
      return room;
    },
  };
}
export type Pace = ReturnType<typeof createPace>;
