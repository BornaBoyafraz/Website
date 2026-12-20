import * as THREE from "three";

/**
 * The walls, the roofs and the balconies of the city each come as one long list, and most of it is behind you
 * or off to the side. Here the map is cut into squares, and only what stands in the squares in view goes to the
 * graphics card, in the order it always had: the picture stays the same to the last dot, for a fraction of the
 * corners to work out.
 */
const SQUARE = 150;

/** How far the eye may move and turn before the lists are made again; they reach that much further than the view. */
const STEP = 22;
const TURN = THREE.MathUtils.degToRad(4);
/** The same for the box of the sharp shadows, metres */
const SLACK = 36;

type Numbers = Int16Array | Float32Array;
/** Tell `at` every corner of the i-th thing, world metres */
export type Corners = (i: number, at: (x: number, y: number, z: number) => void) => void;

/** One long list of things that stand still, `size` numbers each. `pairs` from the given one on stay together. */
export class Standing {
  /** Things that follow each other in the list and share a square: first, end, square */
  readonly runs: Int32Array;
  /** Round everything in a square: x0, y0, z0, x1, y1, z1 */
  readonly boxes: Float32Array;
  readonly words: Int32Array;
  readonly wide: number;

  constructor(readonly list: Numbers, readonly size: number, corners: Corners, readonly pairs = Infinity) {
    const bytes = size * list.BYTES_PER_ELEMENT;
    this.wide = bytes / 4;
    // (copied four bytes at a time, whatever the numbers are)
    const whole = list.byteOffset % 4 ? list.slice() : list;
    this.words = new Int32Array(whole.buffer, whole.byteOffset, whole.byteLength >> 2);
    const squares = new Map<string, number>();
    const boxes: number[] = [];
    const runs: number[] = [];
    const count = list.length / size;
    let last = -1;
    for (let i = 0; i < count; i++) {
      let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
      corners(i, (x, y, z) => {
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z);
        x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z);
      });
      let at = last;
      if (i < pairs || (i - pairs) % 2 === 0) {
        const key = `${Math.floor((x0 + x1) / 2 / SQUARE)},${Math.floor((z0 + z1) / 2 / SQUARE)}`;
        at = squares.get(key) ?? -1;
        if (at < 0) {
          squares.set(key, (at = boxes.length / 6));
          boxes.push(Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity);
        }
      }
      const o = at * 6;
      boxes[o] = Math.min(boxes[o], x0); boxes[o + 1] = Math.min(boxes[o + 1], y0); boxes[o + 2] = Math.min(boxes[o + 2], z0);
      boxes[o + 3] = Math.max(boxes[o + 3], x1); boxes[o + 4] = Math.max(boxes[o + 4], y1); boxes[o + 5] = Math.max(boxes[o + 5], z1);
      // (a run also ends where the pairs begin, so that those before can be counted)
      if (at === last && i !== pairs) runs[runs.length - 2] = i + 1;
      else runs.push(i, i + 1, at);
      last = at;
    }
    this.runs = new Int32Array(runs);
    this.boxes = new Float32Array(boxes);
  }
}

/** Those of a list that are in view just now, as a buffer for the graphics card. */
export class Chosen {
  readonly buffer: THREE.InstancedInterleavedBuffer;
  /** How many there are, and how many of them come before the pairs */
  count = 0;
  before = 0;
  private words: Int32Array;
  private on: Uint8Array;

  constructor(readonly from: Standing) {
    const list = new (from.list.constructor as Float32ArrayConstructor)(from.list.length);
    this.buffer = new THREE.InstancedInterleavedBuffer(list, from.size);
    this.buffer.setUsage(THREE.DynamicDrawUsage);
    this.words = new Int32Array(list.buffer);
    this.on = new Uint8Array(from.boxes.length / 6);
  }

  /** Keep what is on the inner side of all these planes, give or take `slack` metres, and no further from `eye` than `reach` */
  fill({ planes, slack, eye }: View, reach = Infinity) {
    const { runs, boxes, words, wide, pairs } = this.from;
    const { on, words: to } = this;
    for (let k = 0, o = 0; k < on.length; k++, o += 6) {
      let inside = 1;
      for (const { normal: n, constant } of planes) {
        // the corner of the box furthest along the plane's normal
        const d = n.x * boxes[o + (n.x > 0 ? 3 : 0)] + n.y * boxes[o + (n.y > 0 ? 4 : 1)] + n.z * boxes[o + (n.z > 0 ? 5 : 2)] + constant;
        if (d < -slack) {
          inside = 0;
          break;
        }
      }
      if (inside && reach < Infinity) {
        const dx = Math.max(boxes[o] - eye.x, eye.x - boxes[o + 3], 0), dy = Math.max(boxes[o + 1] - eye.y, eye.y - boxes[o + 4], 0), dz = Math.max(boxes[o + 2] - eye.z, eye.z - boxes[o + 5], 0);
        if (dx * dx + dy * dy + dz * dz > (reach + slack) ** 2) inside = 0;
      }
      on[k] = inside;
    }
    let w = 0;
    let before = 0;
    for (let r = 0; r < runs.length; r += 3) {
      if (!on[runs[r + 2]]) continue;
      for (let i = runs[r] * wide, end = runs[r + 1] * wide; i < end; i++) to[w++] = words[i];
      if (runs[r] < pairs) before = w;
    }
    this.count = w / wide;
    this.before = before / wide;
    this.buffer.clearUpdateRanges();
    this.buffer.addUpdateRange(0, this.count * this.from.size);
    this.buffer.needsUpdate = true;
  }
}

/** Planes that look inwards, how much to look past them, and from where */
export type View = { planes: THREE.Plane[]; slack: number; eye: THREE.Vector3 };
const four = () => Array.from({ length: 4 }, () => new THREE.Plane());

/** What the eye sees: says when the lists have to be made again. */
export class Sight implements View {
  readonly planes = four();
  readonly slack = STEP;
  readonly eye = new THREE.Vector3(Infinity);
  private turned = new THREE.Quaternion();
  private fov = 0;
  private aspect = 0;

  /** True if the planes are new */
  look(camera: THREE.PerspectiveCamera) {
    const { fov, aspect, quaternion } = camera;
    if (this.eye.distanceTo(camera.position) < STEP && this.turned.angleTo(quaternion) < TURN && aspect === this.aspect && fov <= this.fov && fov > this.fov - 8) return false;
    this.eye.copy(camera.position);
    this.turned.copy(quaternion);
    this.aspect = aspect;
    this.fov = fov + 1.5;
    const up = THREE.MathUtils.degToRad(this.fov / 2);
    // (turning the head by so much moves nothing in the picture by more)
    const v = Math.min(1.5, up + TURN * 1.2);
    const h = Math.min(1.5, Math.atan(Math.tan(up) * aspect) + TURN * 1.2);
    const [left, right, low, high] = this.planes;
    left.normal.set(Math.cos(h), 0, -Math.sin(h));
    right.normal.set(-Math.cos(h), 0, -Math.sin(h));
    low.normal.set(0, Math.cos(v), -Math.sin(v));
    high.normal.set(0, -Math.cos(v), -Math.sin(v));
    for (const p of this.planes) {
      p.normal.applyQuaternion(quaternion);
      p.constant = -p.normal.dot(this.eye);
    }
    return true;
  }
}

/** What the sun or the moon sees through the box of the sharp shadows. */
export class Beam implements View {
  readonly planes = four();
  readonly slack = SLACK;
  readonly eye = new THREE.Vector3(Infinity);
  private turned = new THREE.Quaternion();
  private v = new THREE.Vector3();

  look(camera: THREE.OrthographicCamera) {
    const v = this.v.copy(camera.position).sub(this.eye);
    // (how far it moved along its own ray makes no difference)
    const along = v.dot(this.planes[0].normal) ** 2 + v.dot(this.planes[2].normal) ** 2;
    // over the box's longest shadows a hair's turn is a metre
    if (along < (SLACK * 0.8) ** 2 && this.turned.angleTo(camera.quaternion) < 0.004) return false;
    this.eye.copy(camera.position);
    this.turned.copy(camera.quaternion);
    const [left, right, low, high] = this.planes;
    left.normal.set(1, 0, 0);
    right.normal.set(-1, 0, 0);
    low.normal.set(0, 1, 0);
    high.normal.set(0, -1, 0);
    const reach = [-camera.left, camera.right, -camera.bottom, camera.top];
    this.planes.forEach((p, i) => {
      p.normal.applyQuaternion(camera.quaternion);
      p.constant = reach[i] - p.normal.dot(this.eye);
    });
    return true;
  }
}
