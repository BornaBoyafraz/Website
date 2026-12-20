import * as THREE from "three";
import { bytes } from "./files";
import type { Turn } from "./warm";

/**
 * Pictures for the graphics card. They are unpacked beside the page rather than in its way, handed over one
 * at a time, and let go of once the card has them: a phone that held a few dozen unpacked pictures twice
 * over would soon run out of room for either.
 */

/** Just as they are stored: the right way up for the card, and neither their see-through parts nor their colours touched */
const AS_STORED: ImageBitmapOptions = { imageOrientation: "flipY", premultiplyAlpha: "none", colorSpaceConversion: "none" };
/** Two by two dots, two of them half see-through, and what they are from the bottom up */
const SAMPLE = "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAG0lEQVR42mM4kWL0n+tOxX+GDwELHGwqtjQAAFFaCMPCgamfAAAAAElFTkSuQmCC";
const DOTS = [240, 80, 160, 64, 60, 120, 180, 128, 200, 100, 50, 255, 10, 220, 120, 255];

/**
 * Not every browser that has createImageBitmap does with it what it is asked to, and the older Safaris keep
 * the memory. So it is tried on a picture whose dots are known; if they do not come out right, pictures are
 * read the older way, which every browser gets right.
 */
async function keepsItsWord(renderer: THREE.WebGLRenderer) {
  const agent = navigator.userAgent;
  // (on an iPhone every browser is Safari underneath, and Chrome there only says which iPhone it is)
  const safari = /iphone|ipad|^((?!chrome|android).)*safari/i.test(agent) ? Number((/version\/(\d+)/i.exec(agent) ?? /\bOS (\d+)_/.exec(agent))?.[1] ?? 0) : 99;
  if (typeof createImageBitmap !== "function" || safari < 17) return false;
  try {
    const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(SAMPLE), (c) => c.charCodeAt(0))], { type: "image/png" }), AS_STORED);
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const [texture, frame, out] = [gl.createTexture(), gl.createFramebuffer(), new Uint8Array(16)];
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.readPixels(0, 0, 2, 2, gl.RGBA, gl.UNSIGNED_BYTE, out);
    gl.deleteFramebuffer(frame);
    gl.deleteTexture(texture);
    bitmap.close();
    renderer.resetState();
    return DOTS.every((v, i) => Math.abs(v - out[i]) < 3);
  } catch {
    return false;
  }
}

/** As the page itself would show it */
export async function asImage(file: Blob) {
  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
  } finally {
    URL.revokeObjectURL(image.src);
  }
  return image;
}

export type Pictures = {
  /** A picture on the graphics card. `dress` says how it is to be read (its colours, how it repeats), before it goes there. */
  load(path: string, dress?: (t: THREE.Texture) => void): Promise<THREE.Texture>;
};

/** `turn` gives out the moments in which one may be handed over. */
export function createPictures(renderer: THREE.WebGLRenderer, turn: Turn): Pictures {
  const bitmaps = keepsItsWord(renderer);
  // only so many lie about unpacked at a time
  let room = 4;
  const queue: (() => void)[] = [];
  const enter = async () => {
    if (room > 0) return void room--;
    await new Promise<void>((done) => queue.push(done));
  };
  const leave = () => {
    const next = queue.shift();
    if (next) next();
    else room++;
  };
  return {
    async load(path, dress) {
      const file = new Blob([await bytes(path)], { type: path.endsWith(".webp") ? "image/webp" : "image/png" });
      await enter();
      try {
        const t = new THREE.Texture();
        if (await bitmaps) {
          t.image = await createImageBitmap(file, AS_STORED);
          t.flipY = false;
        } else t.image = await asImage(file);
        dress?.(t);
        t.needsUpdate = true;
        await turn(() => renderer.initTexture(t), true);
        (t.image as Partial<ImageBitmap>).close?.();
        return t;
      } finally {
        leave();
      }
    },
  };
}

/** The same picture read at another scale: to the card it is the same one, and kept there once */
export function rescaled(t: THREE.Texture, repeat: number) {
  const { version } = t.source;
  const twin = t.clone();
  // (a copy thinks it has to be handed over again)
  t.source.version = version;
  twin.repeat.setScalar(repeat);
  return twin;
}
