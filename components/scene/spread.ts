/*
 * The models are packed tighter than gzip does it alone (3d/tools/pack.py says how): a triangle mostly shares an edge with one already
 * known, and a corner is mostly where the corners round it say it will be, so only the difference is kept. Here they
 * are put back as the plain arrays that the JSON beside each file describes: the same places, the same types.
 */

type Kind = "" | "normal" | "light";
/** Where its numbers go, their type, how many for each corner, how fine they were kept (0: exactly), what they are; then how they were told */
type Told = [offset: number, type: string, each: number, step: number, kind: Kind | "all", ...more: unknown[]];
type Solid = { v: number; t: number; index: [offset: number, type: string]; at: Told[] };
type Rows = { rows: [offset: number, type: string, wide: number]; n: number; like: number[]; name: string; planes: number[] };
type Roofs = { caps: number; n: number; walls: number; nw: number; mesh: Solid; from: number };
type Part = Solid | Rows | Roofs;

const ARRAYS: Record<string, new (b: ArrayBuffer, o: number, n: number) => Float32Array | Int16Array | Uint16Array | Int8Array | Uint8Array | Uint32Array | Int32Array> = {
  f4: Float32Array, i2: Int16Array, u2: Uint16Array, i1: Int8Array, u1: Uint8Array, u4: Uint32Array, i4: Int32Array,
};
const MAGIC = "BORNA3D1";
/** What lies beyond an edge: a new corner, the one before or after it along the rim, or nothing (else any other corner) */
const NEW = 0, LEFT = 1, RIGHT = 2, EDGE = 4;
/** Numbers either side of nothing are kept as 0, -1, 1, -2, 2 ... */
const signed = (z: number) => (z >>> 1) ^ -(z & 1);

/** What is being unpacked: the bytes, where each kind of number has got to in them, and room to work in (made once, for the largest mesh) */
type Work = {
  from: Uint8Array;
  at: Record<string, number>;
  tri: Int32Array;
  /** For every corner, the three it is guessed from: the edge it lies beyond, and the corner on the other side of that */
  pa: Int32Array; pb: Int32Array; po: Int32Array;
  /** The edge of what is known so far, as a ring: who comes after and before whom */
  next: Int32Array; before: Int32Array; gates: Int32Array;
  /** An earlier corner in the very same place, with another normal or another piece of the picture (-1: none) */
  twin: Int32Array;
  /** One column of numbers */
  q: Int32Array;
};

/** The plain arrays again. What is not packed is handed back as it is. */
export function spread(packed: ArrayBuffer): ArrayBuffer {
  const from = new Uint8Array(packed);
  for (let i = 0; i < 8; i++) if (from[i] !== MAGIC.charCodeAt(i)) return packed;
  const long = new DataView(packed).getUint32(8, true);
  const head = JSON.parse(new TextDecoder().decode(from.subarray(12, 12 + long))) as { size: number; at: Record<string, number>; parts: Part[] };
  const at: Record<string, number> = {};
  for (const k in head.at) at[k] = head.at[k] + 12 + long;
  let v = 0, t = 0;
  for (const m of head.parts) {
    const solid = "mesh" in m ? m.mesh : "v" in m ? m : null;
    if (solid) [v, t] = [Math.max(v, solid.v), Math.max(t, solid.t)];
  }
  const ints = (n: number) => new Int32Array(n);
  const work: Work = { from, at, tri: ints(t * 3), pa: ints(v), pb: ints(v), po: ints(v), next: ints(v), before: ints(v), gates: ints(t * 3 + 9), twin: ints(v), q: ints(v) };
  const out = new ArrayBuffer(head.size);
  for (const m of head.parts)
    if ("rows" in m) rows(work, m, out);
    else if ("caps" in m) roofs(work, m, out);
    else mesh(work, m, out);
  return out;
}

/** The next `n` numbers of a kind, kept a byte at a time: the low ones first */
function take({ from, at }: Work, name: string, n: number, planes: number, into: Int32Array) {
  for (let k = 0; k < planes; k++) {
    const o = at[name + k], up = 8 * k;
    at[name + k] += n;
    for (let i = 0; i < n; i++) into[i] |= from[o + i] << up;
  }
  return into;
}

/** Numbers in rows, each guessed from one in the row before, or from one earlier in its own */
function rows(w: Work, m: Rows, out: ArrayBuffer) {
  const wide = m.rows[2], n = m.n;
  const to = new ARRAYS[m.rows[1]](out, m.rows[0], n * wide);
  const d = new Int32Array(n * wide);
  m.planes.forEach((p, k) => take(w, m.name, n, p, d.subarray(k * n, (k + 1) * n)));
  const back = Int32Array.from(m.like, (j) => (j < 0 ? ~j : j - wide));
  for (let i = 0, o = 0; i < n; i++)
    for (let k = 0, a = i; k < wide; k++, o++, a += n) {
      const like = o - k + back[k];
      to[o] = signed(d[a]) + (like < 0 ? 0 : to[like]);
    }
}

/** Roofs: every corner is where a wall begins. Those of buildings were told as a mesh of wall numbers */
function roofs(w: Work, m: Roofs, out: ArrayBuffer) {
  const walls = new Int16Array(out, m.walls, m.nw * 8);
  const to = new Int16Array(out, m.caps, m.n * 8);
  const { v, t } = m.mesh;
  const aside = new ArrayBuffer(v * 4 + t * 12);
  mesh(w, m.mesh, aside);
  const wall = new Int32Array(aside, 0, v);
  const tri = new Uint32Array(aside, v * 4, t * 3);
  const which = new Int32Array(m.n * 3);
  for (let i = 0; i < t * 3; i++) which[i] = wall[tri[i]];
  // (the lids of things on roofs: so many walls on from the one before)
  const [a, b, c] = [0, 1, 2].map(() => take(w, "cap", m.n - t, 2, new Int32Array(m.n - t)));
  for (let i = t, p = m.from; i < m.n; i++) {
    which[i * 3] = p += signed(a[i - t]);
    which[i * 3 + 1] = p + signed(b[i - t]);
    which[i * 3 + 2] = which[i * 3 + 1] + signed(c[i - t]);
  }
  const up = take(w, "up", m.n, 2, new Int32Array(m.n));
  for (let i = 0, o = 0; i < m.n; i++, o += 8) {
    for (let k = 0; k < 3; k++) {
      const j = which[i * 3 + k];
      // (past the last wall: where that one ends)
      const at = j < m.nw ? j * 8 : (j - m.nw) * 8 + 2;
      to[o + 2 * k] = walls[at];
      to[o + 2 * k + 1] = walls[at + 1];
    }
    const last = (which[i * 3 + 2] % m.nw) * 8;
    to[o + 6] = walls[last + 5] + signed(up[i]);
    to[o + 7] = walls[last + 6];
  }
}

function mesh(w: Work, m: Solid, out: ArrayBuffer) {
  const { v: n, t } = m;
  walk(w, n, t);
  new ARRAYS[m.index[1]](out, m.index[0], t * 3).set(w.tri.subarray(0, t * 3));
  const alone = twins(w, n);
  m.at.forEach(([offset, type, each, step, kind, ...more], which) => {
    const to = new ARRAYS[type](out, offset, n * each);
    if (kind === "all") {
      const same = more[0] as number[];
      for (let i = 0; i < to.length; i++) to[i] = same[i % each] * (step || 1);
      return;
    }
    const fixed = more[1] as number | null;
    if (fixed !== null) for (let i = each - 1; i < to.length; i += each) to[i] = fixed * (kind === "light" ? 1 : step || 1);
    if (kind === "normal") {
      normals(w, to as Int8Array, n, each, more[0] as number);
      if (fixed !== null) return;
      column(w, "by", n, 1, 1, 8, true);
      put(to, w.q, n, 3, each);
      return;
    }
    const [how, , name, planes] = more as [number, number | null, string, number];
    const bits = type === "f4" || type === "i4" ? 32 : type === "i2" || type === "u2" ? 16 : 8;
    for (let k = 0; k < (fixed === null ? each : each - 1); k++) {
      // (light: how bright it is, then how much redder and bluer than that)
      const lean = kind === "light" && (k === 1 || k === 2);
      if (which) column(w, name, n, planes, how, bits, type[0] !== "u" || lean);
      else places(w, name, n, alone, planes, how);
      if (lean) for (let i = 0, o = 2 * k - 2; i < n; i++, o += each) to[o] = w.q[i] + to[i * each + 1];
      else put(to, w.q, n, kind === "light" && !k ? 1 : k, each, kind === "light" ? 0 : step);
    }
    if (step && kind === "light") for (let i = 0; i < to.length; i++) to[i] *= step;
  });
}

/** Triangles, each beyond an edge of one already known; gives every corner the three it is guessed from */
function walk({ from, at, tri, pa, pb, po, next, before, gates }: Work, nv: number, nt: number) {
  let met = 0, done = 0, op = at.ops, r0 = at.ref0, r1 = at.ref1;
  while (done < nt * 3) {
    const first = done;
    for (let k = 0; k < 3; k++) {
      const back = from[r0++] | (from[r1++] << 8);
      if (back) tri[done++] = met - back;
      else {
        pa[met] = pb[met] = po[met] = k ? tri[done - 1] : met ? met - 1 : 0;
        tri[done++] = met++;
      }
    }
    let a = tri[first], b = tri[first + 1], c = tri[first + 2];
    next[a] = b; next[b] = c; next[c] = a;
    before[b] = a; before[c] = b; before[a] = c;
    gates[0] = a; gates[1] = b; gates[2] = c;
    gates[3] = b; gates[4] = c; gates[5] = a;
    gates[6] = c; gates[7] = a; gates[8] = b;
    let n = 9;
    while (n) {
      n -= 3;
      a = gates[n];
      b = gates[n + 1];
      if (next[a] !== b || before[b] !== a) continue; // closed meanwhile
      const how = from[op++];
      if (how === EDGE) continue;
      if (how === LEFT) {
        c = before[a];
        next[c] = b;
        before[b] = c;
        gates[n++] = c; gates[n++] = b; gates[n++] = a;
      } else if (how === RIGHT) {
        c = next[b];
        next[a] = c;
        before[c] = a;
        gates[n++] = a; gates[n++] = c; gates[n++] = b;
      } else {
        if (how === NEW) {
          c = met++;
          pa[c] = a;
          pb[c] = b;
          po[c] = gates[n + 2];
        } else c = met - (from[r0++] | (from[r1++] << 8));
        next[a] = c; before[c] = a;
        next[c] = b; before[b] = c;
        gates[n++] = a; gates[n++] = c; gates[n++] = b;
        gates[n++] = c; gates[n++] = b; gates[n++] = a;
      }
      tri[done++] = b;
      tri[done++] = a;
      tri[done++] = c;
    }
  }
  at.ops = op;
  at.ref0 = r0;
  at.ref1 = r1;
  for (; met < nv; met++) pa[met] = pb[met] = po[met] = met ? met - 1 : 0;
}

/** Which corners share an earlier one's place; gives how many do not */
function twins({ from, at, twin }: Work, n: number) {
  const o = at.twin0, p = at.twin1;
  let alone = n;
  for (let i = 0, run = 0; i < n; i++) {
    const z = from[o + i] | (from[p + i] << 8);
    if (z) {
      twin[i] = run += signed(z - 1);
      alone--;
    } else twin[i] = -1;
  }
  at.twin0 += n;
  at.twin1 += n;
  return alone;
}

/** The places' next column: whole numbers as far as they go, and none for a corner that shares another's place */
function places({ from, at, pa, pb, po, twin, q }: Work, name: string, n: number, alone: number, planes: number, how: number) {
  const o = at[`${name}0`], o1 = planes > 1 ? at[`${name}1`] : 0, o2 = planes > 2 ? at[`${name}2`] : 0;
  for (let k = 0; k < planes; k++) at[name + k] += alone;
  for (let i = 0, k = 0; i < n; i++) {
    if (twin[i] >= 0) {
      q[i] = q[twin[i]];
      continue;
    }
    const z = from[o + k] | (o1 && from[o1 + k] << 8) | (o2 && from[o2 + k] << 16);
    const a = i ? q[pa[i]] : 0, b = i ? q[pb[i]] : 0;
    q[i] = signed(z) + (how === 0 ? a : how === 1 ? (a + b) >> 1 : i ? a + b - q[po[i]] : 0);
    k++;
  }
}

/** The next column of anything else, each from how far off the guess was; `bits` is where they go round, `minus` whether they can be below nothing */
function column({ from, at, pa, pb, po, twin, q }: Work, name: string, n: number, planes: number, how: number, bits: number, minus: boolean) {
  const o = at[`${name}0`], o1 = planes > 1 ? at[`${name}1`] : 0, o2 = planes > 2 ? at[`${name}2`] : 0;
  for (let k = 0; k < planes; k++) at[name + k] += n;
  const up = 32 - bits, along = how & 3, beside = how > 3;
  for (let i = 0; i < n; i++) {
    const z = from[o + i] | (o1 && from[o1 + i] << 8) | (o2 && from[o2 + i] << 16);
    const a = i ? q[pa[i]] : 0, b = i ? q[pb[i]] : 0;
    const x = signed(z) + (beside && twin[i] >= 0 ? q[twin[i]] : along === 0 ? a : along === 1 ? (a + b) >> 1 : i ? a + b - q[po[i]] : 0);
    q[i] = up ? (minus ? (x << up) >> up : (x << up) >>> up) : x;
  }
}

type Numbers = InstanceType<(typeof ARRAYS)[string]>;
function put(to: Numbers, q: Int32Array, n: number, first: number, each: number, step = 0) {
  if (step) for (let i = 0, o = first; i < n; i++, o += each) to[o] = q[i] * step;
  else for (let i = 0, o = first; i < n; i++, o += each) to[o] = q[i];
}

/** Ways a surface faces: two numbers of the three and which side it is on give the last, to within a step or so */
function normals({ from, at, pa, pb, twin }: Work, to: Int8Array, n: number, each: number, how: number) {
  const o0 = at.normal0, o1 = o0 + n, o2 = o1 + n;
  at.normal0 += 3 * n;
  for (let v = 0, o = 0; v < n; v++, o += each) {
    const t = how > 3 ? twin[v] : -1;
    const a = (t >= 0 ? t : pa[v]) * each, b = (t >= 0 ? t : pb[v]) * each;
    const x = v ? to[a] + to[b] : 0, y = v ? to[a + 1] + to[b + 1] : 0, w = v ? to[a + 2] + to[b + 2] : 0;
    const ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, aw = w < 0 ? -w : w;
    // (the one that is largest is the one worked out, from the two that come after it, round and round)
    const k = ax >= ay && ax >= aw ? 0 : ay >= aw ? 1 : 2;
    const i = o + (k === 2 ? 0 : k + 1), j = o + (k === 0 ? 2 : k - 1);
    to[i] = ((k === 0 ? y : k === 1 ? w : x) >> 1) + signed(from[o0 + v]);
    to[j] = ((k === 0 ? w : k === 1 ? x : y) >> 1) + signed(from[o1 + v]);
    const one = to[i], two = to[j], left = 16129 - one * one - two * two;
    const last = left > 0 ? Math.floor(Math.sqrt(left) + 0.5) : 0;
    to[o + k] = ((k === 0 ? x : k === 1 ? y : w) < 0 ? -last : last) + signed(from[o2 + v]);
  }
}
