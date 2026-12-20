import { spread } from "./spread";

/** Unpacks models off to the side, so that nothing on the page has to wait for it (see unpack.ts) */
onmessage = async ({ data: { id, packed } }: MessageEvent<{ id: number; packed: ArrayBuffer }>) => {
  try {
    const raw = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    const plain = spread(raw);
    (postMessage as (m: unknown, hand: Transferable[]) => void)({ id, plain }, [plain]);
  } catch (error) {
    postMessage({ id, error: String(error) });
  }
};
// (there is no model 0: this only says that it is there)
postMessage({ id: 0 });
