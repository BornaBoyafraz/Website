import { address, BESIDE, FEET, FIRST, HANDS, STREET } from "./files";

/**
 * Runs with the first bytes of the page, long before its code has arrived: sets the files of the first
 * picture on their way (files.ts finds them in `window.__early`), and the code of the scene before them.
 * Not for a browser that cannot draw the scene, nor for a visitor who asked for less data: there the page
 * itself comes first, and the scene fetches its files when it gets to them.
 *
 * `code` are the addresses of the scene's own scripts, as the build named them.
 */
export function early(code: string[]) {
  const list = (paths: string[], small: boolean) => JSON.stringify(paths.map((p) => address(p, small)));
  // (one of the pictures of the desk has no use on a phone: see 3d/tools/phone.py)
  // (the same rule for a phone as in run.ts; held upright it does not show the lamp and the plant at first)
  // (and only three files at a time until the code is here, then eight: all asked for at once, a host that sends them side by
  // side would have the page's own code and letters, and the still picture, wait for the last of them)
  return `(function (w, d) {
  if (!w.WebGL2RenderingContext || !w.DecompressionStream || !w.fetch || (navigator.connection || {}).saveData) return;
  var code = ${JSON.stringify(code)}, want = [], going = 0, most = code.length ? 3 : 8;
  function next() { while (going < most && want.length) { going++; want.shift()(); } }
  function over() { going--; next(); }
  function here() { if (!--left) { most = 8; next(); } }
  var left = code.length;
  code.forEach(function (src) {
    var l = d.createElement("link"); l.rel = "preload"; l.as = "script"; l.href = src; l.onload = l.onerror = here; l.setAttribute("fetchpriority", "low"); d.head.appendChild(l);
  });
  var small = innerWidth / innerHeight < 0.9 || innerWidth < 820 || matchMedia("(pointer: coarse)").matches, got = {};
  (small ? ${list(FIRST.filter((p) => p !== "desk/tex-04.webp"), true)}.concat(innerWidth / innerHeight < 0.65 ? [] : ${list(BESIDE, true)}) : ${list([...FIRST, ...BESIDE, ...STREET, ...HANDS, ...FEET], false)}).forEach(function (url) {
    got[url] = new Promise(function (ok, no) {
      want.push(function () { fetch(url, { priority: "low" }).then(function (r) { if (!r.ok) throw new Error(url + ": " + r.status); return r.arrayBuffer(); }).then(ok, no).then(over); });
    });
    got[url].catch(function () {});
  });
  next();
  w.__early = got;
})(window, document)`;
}

/** The still pictures that stand in for the scene until it is there, by name: "still-day-tall" */
export const STILLS = ["day", "dusk", "night"].flatMap((s) => [`still-${s}`, `still-${s}-tall`]);
/** Their addresses for the styles, and the one for this hour and this screen asked for at once (sky/first.ts has just said which) */
export const stillStyles = `:root{${STILLS.map((s) => `--${s}:url("${address(`${s}.webp`, false)}")`).join(";")}}`;
export const stillFirst = `(function (d) {
  var c = d.documentElement.classList, l = d.createElement("link"), s = "still-" + (c.contains("at-night") ? "night" : c.contains("at-dusk") ? "dusk" : "day") + (innerWidth / innerHeight <= 0.9 ? "-tall" : "");
  l.rel = "preload"; l.as = "image"; l.href = ${JSON.stringify(Object.fromEntries(STILLS.map((s) => [s, address(`${s}.webp`, false)])))}[s]; l.setAttribute("fetchpriority", "high"); d.head.appendChild(l);
})(document)`;
