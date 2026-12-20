import type { Texture } from "three";

/*
 * Sheets that something is drawn on (canvases). Safari keeps every one until it feels like tidying up, which can be many minutes: after a
 * visit to eight projects an iPhone held a gigabyte of them, and would have closed the page. An empty sheet weighs nothing.
 */

/** Nobody needs what is on this any more */
export const letGo = (sheet: unknown) => {
  if (sheet instanceof HTMLCanvasElement) sheet.width = sheet.height = 0;
};

/** For a texture that is drawn once: its sheet goes as soon as the graphics card has a copy */
export function once<T extends Texture>(t: T) {
  t.onUpdate = () => letGo(t.image);
  return t;
}
