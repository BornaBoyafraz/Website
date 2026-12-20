import { bytes } from "./files";
import { spread } from "./spread";

/**
 * Fetch a model, by its path as files.ts takes it. They are stored gzipped, because hosts do not compress .bin files themselves, and packed tighter
 * still (spread.ts). Undoing that takes a phone a tenth of a second for a large one, so it is done off to the side, in
 * a worker, where no picture has to wait for it; and here if there is no worker to be had, or it does not answer.
 */
export async function unpack(path: string): Promise<ArrayBuffer> {
  helper(); // (so that it is there by the time the model is)
  const packed = await bytes(path);
  return (await aside(packed)) ?? spread(await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

/** How long a model waits for a worker that has not come yet (its few lines may be stuck on the line, and the first picture must not
 * wait for them), how long one that has may take before the page gives it up, and how long it is kept with nothing to do (ms) */
const COMING = 1000;
const PATIENCE = 6000;
const IDLE = 15000;
let worker: Worker | null | undefined;
/** Whether it has said that it is there; undefined while that may still come, false once a model has waited for it in vain */
let here: boolean | undefined;
let asked = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const waiting = new Map<number, (plain: ArrayBuffer | null) => void>();

/** The worker; null if there is none to be had */
function helper(): Worker | null {
  if (worker === undefined)
    try {
      worker = new Worker(new URL("./spread.worker.ts", import.meta.url));
      worker.onmessage = ({ data }: MessageEvent<{ id: number; plain?: ArrayBuffer }>) => {
        here = true;
        waiting.get(data.id)?.(data.plain ?? null);
      };
      worker.onerror = () => dismiss(null);
    } catch {
      worker = null;
    }
  return worker;
}

/** Send it away: for good (null), or until it is needed again. Whoever still waits for it does without. */
function dismiss(then: null | undefined) {
  worker?.terminate();
  worker = then;
  here = undefined;
  waiting.forEach((done) => done(null));
}

/** Have a model unpacked in the worker; null if that cannot be */
function aside(packed: ArrayBuffer): Promise<ArrayBuffer | null> {
  const at = helper();
  if (!at || here === false) return Promise.resolve(null);
  clearTimeout(idle);
  return new Promise((done) => {
    const id = ++asked;
    let late = setTimeout(() => {
      if (here) return void (late = setTimeout(() => dismiss(null), PATIENCE));
      here = false;
      waiting.get(id)?.(null);
    }, COMING);
    waiting.set(id, (plain) => {
      clearTimeout(late);
      waiting.delete(id);
      if (!waiting.size) idle = setTimeout(() => worker && !waiting.size && dismiss(undefined), IDLE);
      done(plain);
    });
    at.postMessage({ id, packed });
  });
}
