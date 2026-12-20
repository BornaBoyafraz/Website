import * as THREE from "three";
import { brightness, dimmed } from "./hand";
import { json } from "./files";
import { unpack } from "./unpack";
import type { Turn } from "./warm";

/**
 * The visitor's own legs and feet: dark blue jeans and white leather sneakers,
 * seen when looking down. Modelled and weighted in 3d/tools/feet.py; here the
 * bones are turned.
 *
 * The body stands behind the eye, as it does when you lean your head forward to
 * look at your shoes, so only the legs are in the picture. Each foot is put down
 * somewhere on the floor and stays there while the other one steps; a leg is
 * then a hip, a knee and an ankle, the knee bent forward as far as it has to
 * be for the foot to reach the floor. `walk` counts steps: each time it passes
 * a whole number the foot that was swinging is put down and the other lifts,
 * heel first, and swings through to land on its heel half a stride ahead. When
 * `walk` stops changing the feet step back together under the body, and they
 * step round when it turns.
 *
 * `land` is a jump down: from -1, just off the sill, the knees drawn up and the
 * lower legs hanging, to 0, when the toes touch, the legs reach down for the
 * floor; from 0 to 1 they take the weight, deepest at 0.5 (the eye is lower
 * then, and the hips with it), and stand up. The feet stay where they came down.
 */

const BASE = "feet/";
type Span = [offset: number, count: number];
type FeetInfo = {
  bones: { name: string; parent: number; pos: number[]; quat: number[]; length: number }[];
  meshes: { name: string; position: Span; normal: Span; skinIndex: Span; skinWeight: Span; index: Span; shade: Span; uv?: Span }[];
  /** In metres: joints' heights standing, half the width between the legs, bones' lengths, and the shoe along the foot from the ankle */
  body: { hip: number; knee: number; ankle: number; half: number; thigh: number; shin: number; ball: [number, number]; toe: number; heel: number; tip: number };
};

export type Feet = {
  group: THREE.Group;
  /** `eye` is in the room (x right, y up); `floor` the floor's height; `walk` counts steps; `land` -1..0 coming
   * down through the air, 0..1 the landing (0 and 1 are both just standing) */
  set(eye: THREE.Camera, floor: number, walk: number, land: number, shown: boolean): void;
  dispose(): void;
};

/** Hip joints below the eye, and behind it; further behind, the steeper the eye looks down past the body */
const DROP = 0.79;
const BACK = 0.15;
/** Ankles ahead of the eye, standing; feet turned out a little */
const AHEAD = 0.25;
const TURN_OUT = 0.07;
/** In the air: how far ahead of the eye the ankles are (just off the sill, and touching the floor, where the body has
 * yet to come over them), how high the feet are drawn up, and how far the toes point down */
const REACHING = [0.48, 0.33];
const TUCK = 0.3;
const POINTED = 0.34;
/** The right foot leads, a little */
const LEADS = 0.013;
/** How straight a standing leg gets (of its full length) */
const STRAIGHT = 0.996;
/** A stance foot is dragged along rather than left further than this from where it would stand */
const REACH = 0.45;
/** Walking: a stride is at most this long, the foot lifts this high, the heel rises this far before it leaves */
const STRIDE = 0.5;
const LIFT = 0.045;
const HEEL_UP = 0.32;
/** Standing: feet further than this from where they belong step back, taking this long */
const SETTLE = 0.13;
const SETTLE_TURN = 0.45;
const SETTLE_TIME = 0.5;
/** How far through a step the heel comes down; after that the foot rolls flat */
const DOWN = 0.86;

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);
const clamp = THREE.MathUtils.clamp;
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/** Denim: slubby threads running down the leg, some paler than others, and the diagonal of the twill, as a colour and a normal map */
async function denim(turn: Turn): Promise<[THREE.DataTexture, THREE.DataTexture]> {
  const n = 256;
  const col = new Uint8Array(n * n * 4);
  const nor = new Uint8Array(n * n * 4);
  const h = new Float32Array(n * n);
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  // each thread its own shade, and bands of them together; both thicken and thin along their length
  const thread = Array.from({ length: n }, () => [rand(), rand() * 6.28, 1 + Math.floor(rand() * 4)]);
  const bands = Array.from({ length: 14 }, () => [rand() * n, 2 + rand() * 7, rand() * 6.28, 1 + Math.floor(rand() * 3), rand() - 0.45]);
  /** Twenty rows at a time: a phone takes a tenth of a second over all of it */
  const rest = (i: number) => (i % 20 === 19 ? turn(() => undefined) : undefined);
  for (let x = 0; x < n; x++) {
    await rest(x);
    for (let y = 0; y < n; y++) {
      const round = (y / n) * 6.283;
      const [a, ph, f] = thread[x];
      let streak = 0;
      for (const [at, wide, p, g, much] of bands) {
        const d = Math.abs(((x - at + 1.5 * n) % n) - n / 2) / wide;
        if (d < 2.5) streak += much * Math.exp(-d * d) * (0.6 + 0.4 * Math.sin(round * g + p));
      }
      const slub = (a - 0.5) * 0.6 + 0.25 * Math.sin(round * f + ph);
      const rib = Math.sin(((x + y) / 4) * 6.283);
      h[y * n + x] = rib * 0.5 + slub * 0.5;
      // (linear, so it scales the colour directly: about 0.85 on the whole)
      const v = clamp(0.85 + slub * 0.2 + rib * 0.025 + streak * 0.32, 0, 1);
      col.set([v * 255, v * 255, v * 255, 255], (y * n + x) * 4);
    }
  }
  for (let y = 0; y < n; y++) {
    await rest(y);
    for (let x = 0; x < n; x++) {
      const dx = h[y * n + ((x + 1) % n)] - h[y * n + ((x + n - 1) % n)];
      const dy = h[((y + 1) % n) * n + x] - h[((y + n - 1) % n) * n + x];
      const l = Math.hypot(dx, dy, 2);
      nor.set([(-dx / l / 2 + 0.5) * 255, (-dy / l / 2 + 0.5) * 255, (1 / l + 0.5) * 255, 255], (y * n + x) * 4);
    }
  }
  return [col, nor].map((d) => {
    const t = new THREE.DataTexture(d, n, n);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = 4;
    // a tile is 16 cm round the leg (the map runs 0.42 to half way round) and 16 cm down it
    t.repeat.set(1 / (0.16 * 1.9), 1 / 0.16);
    t.needsUpdate = true;
    return t;
  }) as [THREE.DataTexture, THREE.DataTexture];
}

/** A soft oval, for the shadow each shoe throws on the floor right under it (an alpha map: read from green) */
function blob(): THREE.DataTexture {
  const n = 64;
  const d = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const r = Math.hypot((x + 0.5) / n - 0.5, (y + 0.5) / n - 0.5) * 2;
      d.fill(255 * clamp(1 - r * r, 0, 1) ** 2, (y * n + x) * 4, (y * n + x) * 4 + 4);
    }
  const t = new THREE.DataTexture(d, n, n);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

type Foot = {
  side: -1 | 1;
  thigh: THREE.Bone;
  knee: THREE.Bone;
  shin: THREE.Bone;
  foot: THREE.Bone;
  toe: THREE.Bone;
  shadow: THREE.Mesh;
  /** On the floor under the ankle (were the foot flat), and which way it points */
  at: THREE.Vector3;
  yaw: number;
  /** Toe up (+) or heel up (-), radians, and how high it is off the floor */
  pitch: number;
  lift: number;
};

/** A step under way: which foot, where it left from, and how far it has got */
type Step = { foot: Foot; from: THREE.Vector3; to: THREE.Vector3; yaw: number; pitch: number; k: number; walking: boolean; start: number };

export async function createFeet(turn: Turn): Promise<Feet> {
  const [info, bin] = await Promise.all([json<FeetInfo>(BASE + "feet.json"), unpack(BASE + "feet.bin")]);
  const B = info.body;
  const trash: { dispose(): void }[] = [];

  /* ------------------------------------------------------------ skeleton */
  const bones = info.bones.map((b) => {
    const bone = new THREE.Bone();
    bone.name = b.name;
    bone.position.fromArray(b.pos);
    bone.quaternion.fromArray(b.quat);
    return bone;
  });
  info.bones.forEach((b, i) => b.parent >= 0 && bones[b.parent].add(bones[i]));
  const byName = new Map(bones.map((b) => [b.name, b]));
  const bone = (name: string) => byName.get(name)!;
  const hips = bone("hips");
  hips.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  trash.push(skeleton);

  /* ------------------------------------------------------------ surfaces */
  const [weave, twill] = await denim(turn);
  const shadowMap = blob();
  trash.push(weave, twill, shadowMap);
  // every surface is shaded by its vertices (ambient occlusion, worn denim) at half strength, so the colours are doubled
  const x2 = (hex: number) => new THREE.Color(hex).multiplyScalar(2);
  const lit = { value: new THREE.Vector2(1, 0) };
  const look: Record<string, THREE.Material> = {
    jeans: new THREE.MeshPhysicalMaterial({
      color: x2(0x39434f),
      map: weave,
      normalMap: twill,
      normalScale: new THREE.Vector2(0.3, 0.3),
      roughness: 0.9,
      sheen: 0.3,
      sheenColor: new THREE.Color(0x5a6478),
      sheenRoughness: 0.7,
      side: THREE.DoubleSide,
    }),
    seam: new THREE.MeshStandardMaterial({ color: x2(0x3d4856), roughness: 0.9, side: THREE.DoubleSide }),
    thread: new THREE.MeshStandardMaterial({ color: x2(0x9a7a4c), roughness: 0.8, side: THREE.DoubleSide }),
    leather: new THREE.MeshPhysicalMaterial({ color: x2(0xe6e3dc), roughness: 0.5, clearcoat: 0.2, clearcoatRoughness: 0.5 }),
    lining: new THREE.MeshStandardMaterial({ color: x2(0x2c2d31), roughness: 0.9 }),
    sole: new THREE.MeshStandardMaterial({ color: x2(0x8a6540), roughness: 0.7 }),
    rubber: new THREE.MeshStandardMaterial({ color: x2(0xd9d5ca), roughness: 0.62 }),
    tab: new THREE.MeshStandardMaterial({ color: x2(0x8f6a45), roughness: 0.7, side: THREE.DoubleSide }),
    laces: new THREE.MeshStandardMaterial({ color: x2(0xf1efe9), roughness: 0.9 }),
    stitch: new THREE.MeshStandardMaterial({ color: x2(0xb4b2ab), roughness: 0.85, side: THREE.DoubleSide }),
    dark: new THREE.MeshStandardMaterial({ color: x2(0x38383a), roughness: 0.4, metalness: 0.5, side: THREE.DoubleSide }),
  };
  for (const m of Object.values(look)) {
    (m as THREE.MeshStandardMaterial).vertexColors = true;
    m.onBeforeCompile = (shader) => {
      shader.uniforms.uLit = lit;
      shader.fragmentShader = shader.fragmentShader.replace("#include <common>", "#include <common>\nuniform vec2 uLit;").replace("#include <lights_fragment_maps>", dimmed(false));
    };
    trash.push(m);
  }

  const group = new THREE.Group();
  group.name = "feet";
  for (const m of info.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bin, m.position[0], m.position[1]), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bin, m.normal[0], m.normal[1]), 4, true));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint8Array(bin, m.skinIndex[0], m.skinIndex[1]), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(new Uint8Array(bin, m.skinWeight[0], m.skinWeight[1]), 4, true));
    g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(bin, m.shade[0], m.shade[1]), 3, true));
    if (m.uv) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(bin, m.uv[0], m.uv[1]), 2));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, m.index[0], m.index[1]), 1));
    trash.push(g);
    const mesh = new THREE.SkinnedMesh(g, look[m.name] ?? look.leather);
    mesh.name = m.name;
    mesh.frustumCulled = false; // the bones carry it far from where it was made
    mesh.bind(skeleton, new THREE.Matrix4());
    group.add(mesh);
  }
  // the bones live in the room, and the surfaces are made from them
  group.add(hips);

  const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  trash.push(shadowGeo);

  const shadowOn = (name: string) => {
    const shade = new THREE.MeshBasicMaterial({ color: 0x000000, alphaMap: shadowMap, transparent: true, opacity: 0.5, depthWrite: false });
    trash.push(shade);
    const shadow = new THREE.Mesh(shadowGeo, shade);
    shadow.name = name;
    shadow.renderOrder = 1;
    group.add(shadow);
    return shadow;
  };
  /** The wide, faint one the legs throw */
  const pool = shadowOn("legs' shadow");
  const feet: Foot[] = (["L", "R"] as const).map((s) => {
    const shadow = shadowOn("shoe shadow");
    return {
      side: s === "L" ? -1 : 1,
      thigh: bone(`thigh.${s}`),
      knee: bone(`knee.${s}`),
      shin: bone(`shin.${s}`),
      foot: bone(`foot.${s}`),
      toe: bone(`toe.${s}`),
      shadow,
      at: new THREE.Vector3(),
      yaw: 0,
      pitch: 0,
      lift: 0,
    };
  });
  const LEG = B.thigh + B.shin;

  /* --------------------------------------------------------------- scratch */
  const up = new THREE.Vector3(0, 1, 0);
  const eyeAt = new THREE.Vector3();
  const look3 = new THREE.Vector3();
  const head = new THREE.Vector3();
  const fwd = new THREE.Vector3();
  const right = new THREE.Vector3();
  const ground = new THREE.Vector3();
  const lastGround = new THREE.Vector3();
  const stride = new THREE.Vector3();
  const moved = new THREE.Vector3();
  const v = new THREE.Vector3();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const hipsQ = new THREE.Quaternion();
  const thighQ = new THREE.Quaternion();
  const kneeQ = new THREE.Quaternion();
  const shinQ = new THREE.Quaternion();
  const footQ = new THREE.Quaternion();
  const toeQ = new THREE.Quaternion();
  const hip = new THREE.Vector3();
  const ankle = new THREE.Vector3();
  const ball = new THREE.Vector3();
  const knee = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const tipDir = new THREE.Vector3();
  const target = new THREE.Vector3();
  const pelvis = new THREE.Vector3();

  /** A frame whose y runs along `y` and whose x is as near `hint` as it can be; a bone's own axes in feet.py */
  const frame = (out: THREE.Quaternion, y: THREE.Vector3, hint: THREE.Vector3) => {
    Y.copy(y).normalize();
    X.copy(hint).addScaledVector(Y, -hint.dot(Y));
    if (X.lengthSq() < 1e-8) X.set(1, 0, 0).addScaledVector(Y, -Y.x);
    X.normalize();
    Z.crossVectors(X, Y);
    return out.setFromRotationMatrix(m4.makeBasis(X, Y, Z));
  };
  const ahead = (out: THREE.Vector3, yaw: number) => out.set(Math.sin(yaw), 0, -Math.cos(yaw));
  const rightOf = (out: THREE.Vector3, yaw: number) => out.set(Math.cos(yaw), 0, Math.sin(yaw));

  /** Where a foot would stand, and which way it would point */
  const restAt = (out: THREE.Vector3, f: Foot, wide: number) =>
    out.copy(ground).addScaledVector(right, f.side * (B.half + wide)).addScaledVector(fwd, AHEAD + f.side * LEADS);

  /* ---------------------------------------------------------------- state */
  let was = false;
  let lastWalk = 0;
  let lastTime = 0;
  let still = 1e3;
  let index = 0;
  let bodyYaw = 0;
  let step: Step | null = null;
  let lastSwing: Foot | null = null;
  let lead = 0; // 1 while walking: steps land half a stride ahead
  let flying = false; // in the air a moment ago
  let fell = false; // came down through the air: the toes touch first

  const reset = (floor: number, wide: number) => {
    for (const f of feet) {
      restAt(f.at, f, wide);
      f.at.y = floor;
      f.yaw = bodyYaw + f.side * TURN_OUT;
      f.pitch = 0;
      f.lift = 0;
    }
    step = null;
    stride.set(0, 0, 0);
    lead = 0;
  };
  /** The foot furthest behind, going the way the body goes */
  const trailing = () => feet.reduce((a, b) => (v.subVectors(a.at, ground).dot(stride) <= v.subVectors(b.at, ground).dot(stride) ? a : b));
  /** Lift a foot; a step that starts part way through a stride takes the rest of it */
  const begin = (f: Foot, walking: boolean, start = 0) => {
    step = { foot: f, from: f.at.clone(), to: f.at.clone(), yaw: f.yaw, pitch: f.pitch, k: 0, walking, start: Math.min(start, 0.8) };
    lastSwing = f;
  };

  /** Pose one foot on the floor: its ankle and ball (in the room) and the turn of the foot and toe bones */
  const placeFoot = (f: Foot, toeBend: number) => {
    ahead(along, f.yaw);
    rightOf(across, f.yaw);
    const c = Math.cos(f.pitch);
    const s = Math.sin(f.pitch);
    // toe up pivots on the heel, heel up on the ball
    const pivot = f.pitch > 0 ? -B.heel * 0.85 : B.ball[0];
    // a point (forward, up) of the flat foot, turned about the pivot
    const put = (out: THREE.Vector3, a: number, h: number) => {
      const da = a - pivot;
      return out
        .copy(f.at)
        .addScaledVector(along, pivot + da * c - h * s)
        .addScaledVector(up, da * s + h * c + f.lift);
    };
    put(ankle, 0, B.ankle);
    put(ball, B.ball[0], B.ball[1]);
    frame(footQ, v.subVectors(ball, ankle), across);
    const t = f.pitch + toeBend;
    tipDir.copy(along).multiplyScalar(Math.cos(t)).addScaledVector(up, Math.sin(t));
    frame(toeQ, tipDir, across);
  };

  /** Bend a leg from its hip joint to the ankle, the knee forward */
  const bendLeg = (f: Foot) => {
    let d = hip.distanceTo(ankle);
    u.subVectors(ankle, hip).divideScalar(d || 1);
    d = clamp(d, Math.abs(B.thigh - B.shin) + 0.02, LEG * 0.9995);
    const a = (B.thigh * B.thigh - B.shin * B.shin + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, B.thigh * B.thigh - a * a));
    ahead(pole, f.yaw).add(fwd);
    w.copy(pole).addScaledVector(u, -pole.dot(u));
    if (w.lengthSq() < 1e-8) w.copy(fwd);
    w.normalize();
    knee.copy(hip).addScaledVector(u, a).addScaledVector(w, h);
    // the leg's own right: square to the plane it bends in
    across.crossVectors(u, w).normalize();
    frame(thighQ, v.subVectors(knee, hip), across);
    frame(shinQ, v.copy(hip).addScaledVector(u, d).sub(knee), across);
    kneeQ.copy(thighQ).slerp(shinQ, 0.5);
  };

  return {
    group,
    set(eye, floor, walk, land, shown) {
      group.visible = shown;
      const now = performance.now() / 1000;
      const dt = clamp(now - lastTime, 0, 0.1);
      lastTime = now;
      if (!shown) {
        was = false;
        return;
      }
      eye.updateMatrixWorld();
      const e = eye.matrixWorld.elements;
      eyeAt.setFromMatrixPosition(eye.matrixWorld);
      // which way the eye faces, level: straight down it is the way the top of the view points
      look3.set(-e[8], -e[9], -e[10]);
      head.set(e[4], e[5], e[6]);
      fwd.set(look3.x + head.x * Math.max(0, -look3.y), 0, look3.z + head.z * Math.max(0, -look3.y));
      if (fwd.lengthSq() > 1e-6) bodyYaw = Math.atan2(fwd.x, -fwd.z);
      ahead(fwd, bodyYaw);
      rightOf(right, bodyYaw);

      const landing = Math.sin(Math.PI * clamp(land, 0, 1));
      lit.value.x = brightness(eyeAt.z) * 0.9; // (down on the floor a little less still)
      const wide = 0.02 * landing;
      ground.copy(eyeAt);
      ground.y = floor;
      let hipY = Math.max(eyeAt.y - DROP, floor + B.ankle + 0.25);
      // in the air: 1 just off the sill to 0 touching the floor (an eye higher than anyone stands is in the air too)
      const high = Math.max(0, hipY - (floor + B.ankle + LEG * 0.94));
      const air = land < 0 ? Math.min(1, -land) : smooth(0.02, 0.3, high);

      /* ------------------------------------------------------- the steps */
      const jumped = was && ground.distanceTo(lastGround) > 0.9;
      if (!was || jumped || Math.abs(walk - lastWalk) > 3 || air > 0) {
        reset(floor, wide);
        lastWalk = walk;
        index = Math.floor(walk);
        lastGround.copy(ground);
        still = 1e3;
        lastSwing = null;
      }
      was = true;
      // (should the picture have stopped just then, the feet come down under the eye where it is now)
      if (!air && flying && ground.distanceTo(lastGround) > 0.06) {
        reset(floor, wide);
        for (const f of feet) f.at.addScaledVector(fwd, (REACHING[1] - AHEAD) * (1 - clamp(land, 0, 1)));
      }
      flying = air > 0;
      if (flying) {
        fell = true;
        // the legs swing down from in front, the right one first, and reach for where the floor will be
        for (const f of feet) {
          const t = clamp(air + (f.side < 0 ? 0.08 * Math.sin(Math.PI * air) : 0), 0, 1);
          f.at.addScaledVector(fwd, THREE.MathUtils.lerp(REACHING[1], REACHING[0], t) - AHEAD);
          f.lift = TUCK * smooth(0.1, 1, t) + high * smooth(0, 0.3, t);
          f.pitch = -POINTED * smooth(-0.25, 0.4, t) * (1 - 0.35 * smooth(0.5, 1, t));
        }
      } else if (land <= 0 || land >= 1) fell = false;
      const dw = walk - lastWalk;
      if (Math.abs(dw) > 1e-6) {
        // metres the body goes in a step, from how far it went for how much walking
        if (Math.abs(dw) > 1e-4) {
          moved.subVectors(ground, lastGround).divideScalar(Math.abs(dw));
          if (moved.length() > STRIDE) moved.setLength(STRIDE);
          stride.lerp(moved, 1 - Math.exp(-Math.abs(dw) * 5));
        }
        still = 0;
      } else still += dt;
      const walking = still < 0.15 && air === 0;
      lead += ((walking ? 1 : 0) - lead) * (1 - Math.exp(-dt * 6));
      // how far through this stride: forwards or backwards
      const through = (x: number) => (dw >= 0 ? x - Math.floor(x) : 1 - (x - Math.floor(x)));

      if (walking) {
        // each whole number the swinging foot goes down and the other lifts
        let turns = 0;
        while (Math.floor(walk) !== index && turns++ < 2) {
          index += Math.floor(walk) > index ? 1 : -1;
          if (step) {
            step.foot.lift = 0;
            step.foot.pitch = 0;
          }
          // the one that went last stays down; failing that, the one furthest behind goes
          begin(lastSwing ? feet.find((f) => f !== lastSwing)! : trailing(), true);
        }
        // setting off part way through a stride
        if (!step) begin(lastSwing ? feet.find((f) => f !== lastSwing)! : trailing(), true, through(walk));
        if (step!.walking) step!.k = clamp((through(walk) - step!.start) / (1 - step!.start), 0, 1);
        else step!.k = Math.min(1, step!.k + dt / SETTLE_TIME);
      } else if (step && step.walking) {
        // stopped mid stride: the step finishes in its own time
        step.walking = false;
      }
      index = Math.floor(walk);
      if (!walking) {
        if (step) step.k = Math.min(1, step.k + dt / SETTLE_TIME);
        if (step && step.k >= 1) {
          step.foot.lift = 0;
          step.foot.pitch = 0;
          step = null;
        }
        // standing (and not landing): whichever foot is furthest from where it belongs steps there
        if (!step && landing < 0.05 && air === 0) {
          let worst: Foot | null = null;
          let most = 1;
          for (const f of feet) {
            restAt(target, f, wide);
            const off = Math.max(Math.hypot(target.x - f.at.x, target.z - f.at.z) / SETTLE, Math.abs(wrap(bodyYaw + f.side * TURN_OUT - f.yaw)) / SETTLE_TURN);
            if (off > most) {
              most = off;
              worst = f;
            }
          }
          if (worst) begin(worst, false);
        }
      }

      // the swinging foot: up off its toes, through the air, down on its heel
      for (const f of feet) {
        if ((step && step.foot === f) || air > 0) continue;
        // a planted foot stays where it is, unless the body has gone too far from it
        restAt(target, f, wide);
        target.y = floor;
        f.at.y = floor;
        v.subVectors(f.at, target);
        if (v.length() > REACH) f.at.copy(target).addScaledVector(v.normalize(), REACH);
        const turn = wrap(bodyYaw + f.side * TURN_OUT - f.yaw);
        if (Math.abs(turn) > 0.7) f.yaw += turn - Math.sign(turn) * 0.7;
        // and while the other is in the air its heel comes up, late on
        const k = step && step.walking ? step.k : 0;
        f.pitch = -HEEL_UP * smooth(0.45, 1, k) * lead;
        f.lift = 0;
        // touching down on the balls of the feet, the heels follow
        if (fell) f.pitch = -POINTED * smooth(-0.25, 0.4, 0) * (1 - smooth(0, 0.2, land));
      }
      const toeBend = [0, 0];
      if (step) {
        const f = step.foot;
        const k = step.k;
        // where it is going follows the body until the heel is about to touch, and then stays put
        if (k < DOWN) {
          restAt(step.to, f, wide).addScaledVector(stride, step.walking ? 0.5 * lead : 0);
          step.to.y = floor;
        }
        const g = clamp(k / DOWN, 0, 1);
        f.at.lerpVectors(step.from, step.to, g - Math.sin(2 * Math.PI * g) / (2 * Math.PI));
        f.yaw = step.yaw + wrap(bodyYaw + f.side * TURN_OUT - step.yaw) * smooth(0.1, DOWN, k);
        const far = clamp(step.from.distanceTo(step.to) / 0.25, 0.35, 1);
        const high = (step.walking ? LIFT : LIFT * 0.6) * far;
        // heel off first (pivoting on the ball), up, toe raised to meet the floor, heel down, foot flat
        const air = Math.sin(Math.PI * g);
        f.lift = high * air;
        const off = step.walking ? Math.min(step.pitch, -0.12) : -0.12;
        f.pitch =
          k < 0.2 ? THREE.MathUtils.lerp(step.pitch, off - 0.12 * far, smooth(0, 0.2, k))
          : k < 0.55 ? THREE.MathUtils.lerp(off - 0.12 * far, -0.05, smooth(0.2, 0.55, k))
          : k < DOWN ? THREE.MathUtils.lerp(-0.05, 0.22 * far, smooth(0.55, DOWN, k))
          : THREE.MathUtils.lerp(0.22 * far, 0, smooth(DOWN, 1, k));
        // the toes stay flat on the floor as the heel comes up, then follow the foot
        toeBend[f.side < 0 ? 0 : 1] = -Math.min(0, f.pitch) * (1 - smooth(0.12, 0.4, k));
        if (step.walking && k >= 1) f.lift = 0;
      }
      for (const f of feet) if (!(step && step.foot === f)) toeBend[f.side < 0 ? 0 : 1] = -Math.min(0, f.pitch) * (air > 0 ? 0.35 : 1);

      /* ------------------------------------------------------------ the body */
      // the hips: under the eye and behind it, leaning forward when the knees bend
      const crouch = air > 0 ? 0.6 * air : clamp((eyeAt.y - floor - DROP - (B.ankle + LEG * STRAIGHT) + 0.12) / -0.3, 0, 1);
      const lean = 0.32 * Math.max(crouch, landing * 0.6);
      pelvis.copy(up).multiplyScalar(Math.cos(lean)).addScaledVector(fwd, Math.sin(lean));
      // and turning a little with the stride, the swinging leg's hip going forward
      let twist = 0;
      if (step && step.walking) twist = step.foot.side * 0.07 * Math.sin(Math.PI * step.k) * lead;
      frame(hipsQ, pelvis, v.copy(right).applyAxisAngle(up, twist));
      hips.quaternion.copy(hipsQ);
      // behind the eye, out of the picture: further, when it looks so steeply down that its lower edge turns back past the body
      const under = Math.asin(clamp(-look3.y, -1, 1)) + THREE.MathUtils.degToRad((eye as THREE.PerspectiveCamera).fov ?? 58) / 2 - Math.PI / 2;
      const back = Math.max(BACK + 0.05 * landing, Math.min(0.36, 0.1 + 0.68 * Math.tan(clamp(under, 0, 0.6))));
      // the feet first: a leg can only reach so far, and the hips come down to let it
      for (const f of feet) {
        placeFoot(f, toeBend[f.side < 0 ? 0 : 1]);
        hips.position.set(eyeAt.x, hipY, eyeAt.z).addScaledVector(fwd, -back);
        hips.updateMatrix();
        hip.copy(f.thigh.position).applyMatrix4(hips.matrix);
        const flat = Math.hypot(ankle.x - hip.x, ankle.z - hip.z);
        const most = LEG * STRAIGHT;
        const high = ankle.y + Math.sqrt(Math.max(0, most * most - flat * flat));
        if (hip.y > high) hipY -= hip.y - high;
      }
      hips.position.set(eyeAt.x, hipY, eyeAt.z).addScaledVector(fwd, -back);
      hips.updateMatrix();
      for (const f of feet) {
        placeFoot(f, toeBend[f.side < 0 ? 0 : 1]);
        hip.copy(f.thigh.position).applyMatrix4(hips.matrix);
        bendLeg(f);
        f.thigh.quaternion.copy(hipsQ).invert().multiply(thighQ);
        f.knee.quaternion.copy(thighQ).invert().multiply(kneeQ);
        f.shin.quaternion.copy(thighQ).invert().multiply(shinQ);
        f.foot.quaternion.copy(shinQ).invert().multiply(footQ);
        f.toe.quaternion.copy(footQ).invert().multiply(toeQ);
        // its shadow, on the floor under the middle of the shoe, fading as it lifts
        const height = Math.max(f.lift, ankle.y - floor - B.ankle);
        ahead(along, f.yaw);
        f.shadow.position.copy(f.at).addScaledVector(along, (B.tip - B.heel) / 2);
        f.shadow.position.z += 0.02 + height * 0.15;
        f.shadow.position.y = floor + 0.0025;
        f.shadow.rotation.set(0, -f.yaw, 0);
        f.shadow.scale.set(0.2 + height * 0.5, 1, B.tip + B.heel + 0.13 + height * 0.5);
        (f.shadow.material as THREE.MeshBasicMaterial).opacity = 0.75 * (1 - smooth(0, 0.3, height)) + 0.08 * (1 - smooth(0.2, 0.7, height));
      }
      // the light comes from the window (z is away from it), so the legs' own shadow falls further into the room
      pool.position.lerpVectors(feet[0].at, feet[1].at, 0.5);
      pool.position.z += 0.2 + 0.2 * air;
      pool.position.y = floor + 0.002;
      pool.rotation.set(0, 0, 0);
      pool.scale.set(0.8, 1, 1.15);
      (pool.material as THREE.MeshBasicMaterial).opacity = 0.46 * (1 - 0.55 * air);
      lastWalk = walk;
      lastGround.copy(ground);
      group.updateMatrixWorld(true);
    },
    dispose() {
      trash.forEach((t) => t.dispose());
    },
  };
}
