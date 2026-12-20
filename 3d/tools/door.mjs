// The kitchen's door, cut out of the kitchen: node 3d/tools/door.mjs [folder for the pieces]
// Somebody on a phone held upright never goes into the kitchen, but walks past its door on the way to the chair. So the
// door is kept once more by itself: its shape (door.bin, described in door.json the way desk.json describes the rest) and
// the part of the kitchen's light pictures that lies on it. Run again whenever the kitchen has been baked again.
// Needs dwebp and cwebp.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { spread } from "../../components/scene/spread.ts";

const DESK = new URL("../../public/scene/desk/", import.meta.url).pathname;
const TMP = process.argv[2] ?? "/tmp/door";
mkdirSync(TMP, { recursive: true });
const info = JSON.parse(readFileSync(DESK + "desk.json", "utf8"));
const raw = gunzipSync(readFileSync(DESK + "house.bin"));
// (as the kitchen's baking writes it, or packed by phone.py since: both will do)
const bin = spread(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
const doors = info.meshes.filter((m) => m.file === "house" && m.object === "doorleaf");

const read = (file) => {
  execFileSync("dwebp", ["-quiet", "-ppm", file, "-o", `${TMP}/in.ppm`]);
  const b = readFileSync(`${TMP}/in.ppm`);
  const [, w, h] = /^P6\s+(\d+)\s+(\d+)\s+255\s/.exec(b.subarray(0, 40).toString("latin1")).map(Number);
  return { w, h, data: b.subarray(b.length - w * h * 3) };
};
const maps = ["sky", "sun", "lamp", "screen"].map((s) => [s, read(`${DESK}light-house-${s}.webp`)]);
const { w: W, h: H } = maps[0][1];

/* The door has a few small patches all over the kitchen's pictures. Each is moved, with the dots round it (the door's
   light is read over five of them, desk.ts), to a small sheet of its own. Rows are counted from the top, v from the bottom. */
const SHEET = 256, ROUND = { doorpaint: 9 }; // (its handle: three)
const patches = [];
doors.forEach((m, d) => {
  const uv = new Uint16Array(bin, ...m.uv1), index = new (m.wide ? Uint32Array : Uint16Array)(bin, ...m.index);
  const n = uv.length / 2, up = Array.from({ length: n }, (_, i) => i), top = (i) => (up[i] === i ? i : (up[i] = top(up[i])));
  for (let i = 0; i < index.length; i += 3) { up[top(index[i])] = top(index[i + 1]); up[top(index[i + 1])] = top(index[i + 2]); }
  const found = new Map();
  for (let i = 0; i < n; i++) {
    const p = found.get(top(i)) ?? { d, points: [], x0: W, y0: H, x1: 0, y1: 0 };
    const x = (uv[i * 2] / 65535) * W, y = (1 - uv[i * 2 + 1] / 65535) * H;
    p.points.push(i);
    p.x0 = Math.min(p.x0, Math.floor(x)); p.y0 = Math.min(p.y0, Math.floor(y)); p.x1 = Math.max(p.x1, Math.ceil(x)); p.y1 = Math.max(p.y1, Math.ceil(y));
    found.set(top(i), p);
  }
  patches.push(...found.values());
});
for (const p of patches) {
  const round = ROUND[doors[p.d].material] ?? 3;
  Object.assign(p, { x0: p.x0 - round, y0: p.y0 - round, w: p.x1 - p.x0 + 2 * round, h: p.y1 - p.y0 + 2 * round });
}
// in rows, the tallest first
let [x, y, row] = [0, 0, 0];
for (const p of patches.sort((a, b) => b.h - a.h)) {
  if (x + p.w > SHEET) [x, y, row] = [0, y + row, 0];
  if (y + p.h > SHEET) throw new Error("The sheet is too small");
  [p.x, p.y] = [x, y];
  x += p.w;
  row = Math.max(row, p.h);
}
for (const [s, { data }] of maps) {
  const out = Buffer.alloc(SHEET * SHEET * 3);
  for (const p of patches)
    for (let j = 0; j < p.h; j++)
      for (let i = 0; i < p.w; i++) {
        const from = (Math.min(H - 1, Math.max(0, p.y0 + j)) * W + Math.min(W - 1, Math.max(0, p.x0 + i))) * 3;
        data.copy(out, ((p.y + j) * SHEET + p.x + i) * 3, from, from + 3);
      }
  writeFileSync(`${TMP}/out.ppm`, Buffer.concat([Buffer.from(`P6\n${SHEET} ${SHEET}\n255\n`), out]));
  execFileSync("cwebp", ["-quiet", "-q", "96", "-m", "6", "-sharp_yuv", `${TMP}/out.ppm`, "-o", `${DESK}light-door-${s}.webp`]);
}
const moved = doors.map((m) => new Uint16Array(new Uint16Array(bin, ...m.uv1)));
for (const p of patches)
  for (const i of p.points) {
    const uv = moved[p.d];
    uv[i * 2] = Math.round((65535 * ((uv[i * 2] / 65535) * W - p.x0 + p.x)) / SHEET);
    uv[i * 2 + 1] = Math.round(65535 * (1 - ((1 - uv[i * 2 + 1] / 65535) * H - p.y0 + p.y) / SHEET));
  }

const parts = [];
let at = 0;
const put = (array) => {
  const bytes = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
  const span = [at, array.length];
  parts.push(bytes, Buffer.alloc((4 - (bytes.length % 4)) % 4));
  at += bytes.length + ((4 - (bytes.length % 4)) % 4);
  return span;
};
const list = doors.map(({ file, ...m }, d) => ({
  ...m, atlas: "door",
  position: put(new Float32Array(bin, ...m.position)), normal: put(new Int8Array(bin, ...m.normal)), uv: put(new Float32Array(bin, ...m.uv)), uv1: put(moved[d]),
  index: put(new (m.wide ? Uint32Array : Uint16Array)(bin, ...m.index)),
}));
writeFileSync(DESK + "door.bin", gzipSync(Buffer.concat(parts), { level: 9 }));
writeFileSync(DESK + "door.json", JSON.stringify(list));
console.log(`door: ${at} bytes, ${patches.length} patches of light, ${y + row} rows of the sheet used`);
