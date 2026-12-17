/** The models are stored gzipped, because hosts do not compress .bin files themselves. */
export async function unpack(url: string): Promise<ArrayBuffer> {
  const reply = await fetch(url);
  if (!reply.ok || !reply.body) throw new Error(`${url}: ${reply.status}`);
  return new Response(reply.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}
