import * as THREE from "three";
import { json } from "./files";
import type { Pictures } from "./pictures";
import { unpack } from "./unpack";
import type { Turn } from "./warm";

/**
 * The visitor's own hands. The left one turns the window's lever and pushes the
 * sash open, opens the kitchen door and pours; the right one (the same hand,
 * seen in a mirror) pulls the chair out and lifts the mug. Modelled and weighted
 * in 3d/tools/hand.py; here the bones are turned, and the flesh follows: for each
 * way of holding something the model brings the shape the hand has then, and how
 * much light reaches into it. The arm bends at the elbow between a shoulder just
 * below the eyes and wherever the hand has to be.
 *
 * Whatever it does, a hand's work runs from 0 to 4: 0 to 1 reaching for the
 * bar it holds, 1 to 3 holding it wherever it goes, 3 to 4 letting go and
 * taking the hand back out of sight.
 */

const BASE = "hand/";
type Span = [offset: number, count: number];
type Pose = "relaxed" | "reach" | "grip" | "hook" | "cup" | "push";
type HandInfo = {
  bones: { name: string; parent: number; pos: number[]; quat: number[]; length: number }[];
  meshes: {
    name: "skin" | "nail" | "sleeve"; position: Span; normal: Span; skinIndex: Span; skinWeight: Span; index: Span; uv?: Span; colour?: Span;
    /** How open each point is to the light: the skin in an open hand and in each of the poses in `shaped`; the sleeve, and where it is ribbed */
    shade?: Span;
    /** How the surface shifts in a pose, at most `most` metres */
    shift?: { name: Pose; most: number; position: Span; normal: Span }[];
  }[];
  poses: Record<Pose, Record<string, number[]>>;
  grips: Record<"grip" | "hook" | "cup" | "push", { at: number[] }>;
  shaped: Pose[];
};

/**
 * How the hand holds: closed round a thin bar; the same for a window's lever, then flat against the sash to
 * push it; hooked over a thick edge; or a mug by its handle, two fingers through it.
 */
export type Shape = "grip" | "lever" | "hook" | "cup";

export type Hand = {
  group: THREE.Group;
  /** Pose it: how far its work has got, the middle of the bar it holds and the way the thumb lies along it
   * (all in the room), and the eye it belongs to. With no bar it stays out of sight. */
  set(phase: number, hold: THREE.Vector3 | null, along: THREE.Vector3 | null, eye: THREE.Camera, shape?: Shape): void;
  dispose(): void;
};
/** The sun that falls in through the window (`beamAt`) and the light in the kitchen (`uKitchenLight`), for a material to be lit by (desk.ts) */
export type Sunbeam = { uniforms: Record<string, THREE.IUniform>; glsl: string };

/** The light in the room was recorded over the desk; away from the window there is less of it: as a share of that. */
export const brightness = (z: number) => 0.42 + 0.58 * Math.min(1.3, 1.25 / (0.7 + (z + 0.86) ** 2));
/**
 * In a shader, after three.js has read the light all round: as much of it as there is here. `uLit` is that share and
 * how far into the kitchen this is, behind the back wall, which has light of its own (desk.ts), most from above.
 */
export const dimmed = (kitchen: boolean) => `#include <lights_fragment_maps>
  #ifdef USE_ENVMAP
  // (indoors an eye takes most of the blue, or the orange, out of what comes through the window; desk.ts does the same)
  iblIrradiance = mix(iblIrradiance, dot(iblIrradiance, vec3(.2126, .7152, .0722)) * vec3(1.04, 1., .94), .5) * uLit.x; radiance *= uLit.x;
  ${kitchen ? "vec3 there = uKitchenLight * max(.06, .42 + .4 * inverseTransformDirection(geometryNormal, viewMatrix).y); iblIrradiance = mix(iblIrradiance, there * PI, uLit.y); radiance = mix(radiance, there * .7, uLit.y);" : ""}
  #ifdef USE_CLEARCOAT
  clearcoatRadiance *= uLit.x;
  #endif
  #endif`;

const UPPER = 0.3;
const FORE = 0.27;
/** In the eye's frame: where the hand rests out of sight */
const AWAY = new THREE.Vector3(-0.15, -0.5, -0.16);
type Arm = { shoulder: THREE.Vector3; pole: THREE.Vector3; away: THREE.Vector3 };
/**
 * For each way of holding. In the eye's frame: the left shoulder, which way the elbow goes, and where the hand rests
 * out of sight. Then, in degrees, how far the hand is bent back at the wrist, and how far it lies across the bar
 * rather than square to it, the fingers up; and where it comes from on its way there and goes to when it lets go:
 * along the thumb, back along the fingers, and out from its back.
 */
const HOW: Record<Shape, Arm & { pose: Pose; bend: number; slant: number; near: THREE.Vector3 }> = {
  grip: { pose: "grip", shoulder: new THREE.Vector3(-0.17, -0.25, 0.06), pole: new THREE.Vector3(-0.45, -0.75, 0.1), away: AWAY, bend: 0, slant: 0, near: new THREE.Vector3(0.025, -0.085, 0) },
  // (round the left of the lamp that stands there)
  lever: { pose: "grip", shoulder: new THREE.Vector3(-0.06, -0.2, 0), pole: new THREE.Vector3(-0.31, -0.2, -0.2), away: new THREE.Vector3(-0.42, -0.4, -0.05), bend: 0, slant: 0, near: new THREE.Vector3(0.02, -0.08, 0.01) },
  hook: { pose: "hook", shoulder: new THREE.Vector3(-0.19, -0.23, 0.06), pole: new THREE.Vector3(-0.6, -0.6, 0.2), away: AWAY, bend: 24, slant: 0, near: new THREE.Vector3(0, -0.035, 0.08) },
  cup: { pose: "cup", shoulder: new THREE.Vector3(-0.19, -0.3, 0.05), pole: new THREE.Vector3(-0.9, -0.45, 0.1), away: AWAY, bend: 0, slant: 20, near: new THREE.Vector3(0.005, -0.075, 0.03) },
};
/** Pushing the window: straight ahead over the lamp, to the right of the window's post, and down again on that side */
const PUSH: Arm = { shoulder: new THREE.Vector3(-0.06, -0.19, 0.03), pole: new THREE.Vector3(0.04, -0.12, 0.7), away: new THREE.Vector3(0, -0.46, 0.04) };

const smooth = (a: number, b: number, x: number) => THREE.MathUtils.smoothstep(x, a, b);

/** The finest lines of the skin: a net of little cells, as which way it faces */
async function pores(turn: Turn): Promise<THREE.DataTexture> {
  const n = 128;
  const cells = 11;
  let seed = 11;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const spots = Array.from({ length: cells * cells }, () => [rand() * 0.9, rand() * 0.9]);
  const h = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    // (a few rows at a time: this is slow work for a phone)
    if (y % 16 === 15) await turn(() => undefined);
    for (let x = 0; x < n; x++) {
      const [u, v] = [(x / n) * cells, (y / n) * cells];
      let [a, b] = [9, 9];
      for (let j = -1; j <= 1; j++)
        for (let i = -1; i <= 1; i++) {
          const [cx, cy] = [Math.floor(u) + i, Math.floor(v) + j];
          const s = spots[((cy + cells) % cells) * cells + ((cx + cells) % cells)];
          const d = Math.hypot(cx + s[0] - u, cy + s[1] - v);
          if (d < a) [a, b] = [d, a];
          else if (d < b) b = d;
        }
      h[y * n + x] = Math.min(1, (b - a) * 3.2);
    }
  }
  const out = new Uint8Array(n * n * 4).fill(255);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const at = (i: number, j: number) => h[((y + j + n) % n) * n + ((x + i + n) % n)];
      out[(y * n + x) * 4] = 128 - 64 * (at(1, 0) - at(-1, 0));
      out[(y * n + x) * 4 + 1] = 128 - 64 * (at(0, 1) - at(0, -1));
    }
  const t = new THREE.DataTexture(out, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** What both hands are made from, fetched once: the model, the skin's two pictures, and a knitted normal map for the sleeve, `knitAt` */
export async function fetchHands(pictures: Pictures, knitAt: string | null, turn: Turn) {
  const fine = (t: THREE.Texture) => void (t.anisotropy = 4);
  const [info, bin, knit, relief, colour] = await Promise.all([
    json<HandInfo>(BASE + "hand.json"),
    unpack(BASE + "hand.bin"),
    knitAt
      ? pictures
          .load(knitAt, (t) => {
            t.wrapS = t.wrapT = THREE.RepeatWrapping;
            t.anisotropy = 4;
          })
          .catch(() => null)
      : null,
    pictures.load(BASE + "skin-relief.webp", fine),
    pictures.load(BASE + "skin-colour.webp", (t) => {
      fine(t);
      t.colorSpace = THREE.SRGBColorSpace;
    }),
  ]);
  return { info, bin, knit, relief, colour, grain: await pores(turn) };
}
export type Made = Awaited<ReturnType<typeof fetchHands>>;

/** `right` makes it a right hand; `sun` is the sun that falls into the room. */
export function createHand({ info, bin, knit: knitMap, relief, colour, grain }: Made, right = false, sun?: Sunbeam): Hand {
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
  const rest = bones.map((b) => b.quaternion.clone());
  const byName = new Map(bones.map((b, i) => [b.name, i]));
  const root = bones[0];
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  trash.push(skeleton);

  /* ------------------------------------------------------------ surfaces */
  trash.push(relief, colour, grain);
  /** Which of the hand's shapes it has now: open, and each of the poses it was shaped for */
  const shapes = { value: new THREE.Vector4(1, 0, 0, 0) };
  const lit = { value: new THREE.Vector2(1, 0) };
  /** The sunbeam, when there is one: on top of the light all round */
  const beam = sun
    ? `if (uBeam.r + uBeam.g > .004) { IncidentLight ray; ray.color = uBeam * PI * beamAt(vRoom, inverseTransformDirection(geometryNormal, viewMatrix)); ray.direction = normalize((viewMatrix * vec4(uBeamDir, 0.)).xyz); ray.visible = true;
       RE_Direct(ray, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight); }`
    : "";
  const dress = (m: THREE.Material, vertex: string, at: string, uniforms: Record<string, THREE.IUniform>, parts: [string, string][], key: string) => {
    m.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms, { uLit: lit }, sun?.uniforms);
      shader.vertexShader = shader.vertexShader
        .replace("#include <common>", `#include <common>\n${vertex}\n${sun ? "varying vec3 vRoom;" : ""}`)
        .replace("#include <project_vertex>", `#include <project_vertex>\n${at}\n${sun ? "vRoom = (modelMatrix * vec4(transformed, 1.)).xyz;" : ""}`);
      shader.fragmentShader = parts
        .reduce((f, [from, to]) => f.replace(from, to), shader.fragmentShader)
        .replace("#include <lights_fragment_begin>", `#include <lights_fragment_begin>\n${beam}`)
        .replace("#include <lights_fragment_maps>", dimmed(!!sun))
        .replace("#include <common>", `#include <common>\nuniform vec2 uLit;\n${sun ? `uniform vec3 uKitchenLight;\n${sun.glsl}` : ""}`);
    };
    m.customProgramCacheKey = () => key + (sun ? "-sun" : "");
    trash.push(m);
    return m;
  };
  const skin = dress(
    new THREE.MeshPhysicalMaterial({ map: colour, normalMap: relief, roughness: 0.56, specularIntensity: 0.75, sheen: 0.2, sheenColor: new THREE.Color(0xffc9b0), sheenRoughness: 0.5 }),
    "attribute vec4 shade; uniform vec4 uShape; varying float vOpen;",
    "vOpen = dot(shade, uShape);",
    { uShape: shapes, uGrain: { value: grain } },
    [
      ["#include <common>", "#include <common>\nvarying float vOpen; uniform sampler2D uGrain;"],
      // which way the skin faces: across and up, one above the other in a grey picture; and its pores
      [
        "#include <normal_fragment_maps>",
        `vec2 fine = texture2D(uGrain, vNormalMapUv * vec2(32., 24.)).xy * 2. - 1.;
         vec2 n2 = vec2(texture2D(normalMap, vec2(vNormalMapUv.x, .5 + .5 * vNormalMapUv.y)).r, texture2D(normalMap, vec2(vNormalMapUv.x, .5 * vNormalMapUv.y)).r) * 2. - 1.;
         n2 = n2 * 1.15 + fine * .3; normal = normalize(tbn * vec3(n2, sqrt(max(.1, 1. - dot(n2, n2)))));`,
      ],
      ["#include <roughnessmap_fragment>", "float roughnessFactor = roughness + .10 * (1. - vOpen);"],
      // light that goes into skin comes out a little further on, and redder: so shade between fingers is warm, not grey
      [
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
         vec3 into = pow(vec3(clamp(vOpen, .02, 1.)), vec3(1.05, 1.25, 1.35)); reflectedLight.indirectDiffuse *= into; reflectedLight.directDiffuse *= mix(vec3(1.), into, .45);
         reflectedLight.indirectSpecular *= vOpen * vOpen; reflectedLight.directSpecular *= smoothstep(.1, .7, vOpen);
         #ifdef USE_SHEEN
         sheenSpecularIndirect *= vOpen * vOpen;
         #endif`,
      ],
    ],
    "hand-skin"
  );
  const nail = dress(new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.38, specularIntensity: 0.8 }), "", "", {}, [["#include <lights_fragment_end>", "#include <lights_fragment_end>\nreflectedLight.indirectDiffuse *= .86; reflectedLight.indirectSpecular *= .7;"]], "hand-nail");
  const knit = knitMap;
  if (knit) trash.push(knit);
  const sleeve = dress(
    new THREE.MeshPhysicalMaterial({ color: 0x2b2e35, roughness: 0.96, specularIntensity: 0.4, normalMap: knit, sheen: 0.35, sheenColor: new THREE.Color(0x666a74), sheenRoughness: 0.7 }),
    "attribute vec2 shade; varying vec2 vShade; varying vec2 vKnit;",
    "vShade = shade; vKnit = uv;",
    {},
    [
      ["#include <common>", "#include <common>\nvarying vec2 vShade; varying vec2 vKnit;"],
      // the cuff is knitted in ribs: round ridges with a deep furrow between
      [
        "#include <normal_fragment_maps>",
        knit
          ? `float turn = vKnit.x * 6.2831853 * 9., rib = vShade.y * smoothstep(1.4, .5, fwidth(turn));
             vec3 stitch = texture2D(normalMap, vNormalMapUv).xyz * 2. - 1.; stitch.xy *= mix(1.1, .55, vShade.y); stitch.x += rib * sin(turn) * .95;
             normal = normalize(tbn * stitch); float hole = smoothstep(.35, .95, normalize(stitch).z) * mix(1., .55 + .45 * smoothstep(-.9, .3, cos(turn)), rib);`
          : "float hole = 1.;",
      ],
      [
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
         float open = vShade.x * vShade.x * mix(.55, 1., hole); reflectedLight.indirectDiffuse *= open; reflectedLight.directDiffuse *= mix(.6, 1., hole) * smoothstep(.1, .6, vShade.x); reflectedLight.indirectSpecular *= open; reflectedLight.directSpecular *= open;
         #ifdef USE_SHEEN
         sheenSpecularIndirect *= open; sheenSpecularDirect *= open;
         #endif`,
      ],
    ],
    "hand-sleeve" + (knit ? "" : "-plain")
  );
  const look = { skin, nail, sleeve };

  const group = new THREE.Group();
  group.name = right ? "right hand" : "hand";
  // the right hand is the left one worked out in a mirror (the eye's own left and right swapped), and shown through it
  group.matrixAutoUpdate = false;
  const mirror = new THREE.Matrix4();
  const flip = new THREE.Matrix4().makeScale(-1, 1, 1);
  const flesh: THREE.SkinnedMesh[] = [];
  for (const m of info.meshes) {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(bin, m.position[0], m.position[1]), 3));
    g.setAttribute("normal", new THREE.BufferAttribute(new Int8Array(bin, m.normal[0], m.normal[1]), 4, true));
    g.setAttribute("skinIndex", new THREE.BufferAttribute(new Uint8Array(bin, m.skinIndex[0], m.skinIndex[1]), 4));
    g.setAttribute("skinWeight", new THREE.BufferAttribute(new Uint8Array(bin, m.skinWeight[0], m.skinWeight[1]), 4, true));
    // (the skin's place in its pictures, 0 to 1, is kept in 16 bits; the sleeve's pattern repeats)
    if (m.uv) g.setAttribute("uv", m.name === "skin" ? new THREE.BufferAttribute(new Uint16Array(bin, m.uv[0], m.uv[1]), 2, true) : new THREE.BufferAttribute(new Float32Array(bin, m.uv[0], m.uv[1]), 2));
    if (m.colour) g.setAttribute("color", new THREE.BufferAttribute(new Uint8Array(bin, m.colour[0], m.colour[1]), 3, true));
    const points = m.position[1] / 3;
    if (m.shade) g.setAttribute("shade", new THREE.BufferAttribute(new Uint8Array(bin, m.shade[0], m.shade[1]), m.shade[1] / points, true));
    if (m.shift) {
      // kept in whole numbers; here they are metres, and turns of the normal, again
      const real = (s: Span, by: number) => new THREE.BufferAttribute(Float32Array.from(new Int8Array(bin, s[0], s[1]), (v) => (v / 127) * by), 3);
      g.morphTargetsRelative = true;
      g.morphAttributes.position = m.shift.map((s) => real(s.position, s.most));
      g.morphAttributes.normal = m.shift.map((s) => real(s.normal, 2));
    }
    // (in the mirror every triangle turns round; three.js sees the mirror in the matrix and turns them back)
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(bin, m.index[0], m.index[1]), 1));
    trash.push(g);
    const mesh = new THREE.SkinnedMesh(g, look[m.name]);
    mesh.frustumCulled = false; // the bones carry it far from where it was made
    mesh.bind(skeleton, new THREE.Matrix4());
    if (m.shift) flesh.push(mesh);
    group.add(mesh);
  }
  // the bones live in the room, and the surfaces are made from them
  group.add(root);

  /* ---------------------------------------------------------------- poses */
  const poses = Object.fromEntries(
    (Object.keys(info.poses) as Pose[]).map((name) => [
      name,
      bones.map((b) => {
        const q = info.poses[name][b.name];
        return q ? new THREE.Quaternion().fromArray(q) : new THREE.Quaternion();
      }),
    ])
  ) as Record<Pose, THREE.Quaternion[]>;
  const fingers = bones.map((_, i) => i).filter((i) => i > 2);
  const q1 = new THREE.Quaternion();
  /** The fingers between two poses, and the flesh with them */
  const shape = (a: Pose, b: Pose, k: number) => {
    for (const i of fingers) bones[i].quaternion.copy(rest[i]).multiply(q1.copy(poses[a][i]).slerp(poses[b][i], k));
    const much = info.shaped.map((s) => (s === a ? 1 - k : 0) + (s === b ? k : 0));
    for (const m of flesh) much.forEach((v, i) => (m.morphTargetInfluences![i] = v));
    shapes.value.set(1 - much[0] - much[1] - much[2], much[0], much[1], much[2]);
  };

  /* ----------------------------------------------------------- placement */
  const holds = Object.fromEntries(Object.entries(info.grips).map(([k, g]) => [k, new THREE.Vector3(...(g.at as [number, number, number]))])) as Record<Pose, THREE.Vector3>;
  const where = { grip: new THREE.Matrix4(), near: new THREE.Matrix4(), away: new THREE.Matrix4(), push: new THREE.Matrix4(), left: new THREE.Matrix4(), off: new THREE.Matrix4() };
  /** Whether `where.left` is where the hand stopped pushing the window this time */
  let stopped = false;
  const v = new THREE.Vector3();
  const axis = new THREE.Vector3();
  const ahead = new THREE.Vector3();
  const side = new THREE.Vector3();
  const grip = new THREE.Vector3();
  const shoulder = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const across = new THREE.Vector3();
  const inward = new THREE.Vector3();
  const tall = new THREE.Vector3();
  const held = new THREE.Vector3();
  /** A hand's frame from the way its thumb (x) and its fingers (y) lie, and the point it holds, which is at `at` in the hand */
  const handAt = (out: THREE.Matrix4, x: THREE.Vector3, y: THREE.Vector3, hold: THREE.Vector3, at: THREE.Vector3) => {
    side.crossVectors(x, y).normalize();
    out.makeBasis(x, y, side);
    held.copy(at).applyMatrix4(out);
    return out.setPosition(hold.x - held.x, hold.y - held.y, hold.z - held.z);
  };
  const pos = [new THREE.Vector3(), new THREE.Vector3()];
  const rot = [new THREE.Quaternion(), new THREE.Quaternion()];
  const scale = new THREE.Vector3();
  const blendFrames = (out: THREE.Matrix4, a: THREE.Matrix4, b: THREE.Matrix4, kPos: number, kRot: number) => {
    a.decompose(pos[0], rot[0], scale);
    b.decompose(pos[1], rot[1], scale);
    return out.compose(pos[0].lerp(pos[1], kPos), rot[0].slerp(rot[1], kRot), scale.set(1, 1, 1));
  };
  const target = new THREE.Matrix4();

  /* ------------------------------------------------------------------ arm */
  const wrist = new THREE.Vector3();
  const elbow = new THREE.Vector3();
  const pole = new THREE.Vector3();
  const u = new THREE.Vector3();
  const w = new THREE.Vector3();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const world = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
  const frameQ = (out: THREE.Quaternion, along: THREE.Vector3, hint: THREE.Vector3) => {
    Y.copy(along).normalize();
    X.copy(hint).addScaledVector(Y, -hint.dot(Y));
    if (X.lengthSq() < 1e-8) X.set(1, 0, 0).addScaledVector(Y, -Y.x);
    X.normalize();
    Z.crossVectors(X, Y);
    return out.setFromRotationMatrix(m.makeBasis(X, Y, Z));
  };
  const handX = new THREE.Vector3();
  /** The arm's own way of going about it, in the eye's frame */
  const arm: Arm = { shoulder: new THREE.Vector3(), pole: new THREE.Vector3(), away: new THREE.Vector3() };
  const reach = (frame: THREE.Matrix4, eye: THREE.Camera) => {
    frame.decompose(wrist, world[2], scale);
    handX.set(1, 0, 0).applyQuaternion(world[2]);
    shoulder.copy(arm.shoulder).applyMatrix4(eye.matrixWorld);
    pole.copy(arm.pole).applyMatrix4(eye.matrixWorld);
    // too far: the body leans after the hand, a little; past that, the hand stops short (an arm never leaves the body)
    let d = shoulder.distanceTo(wrist);
    const most = (UPPER + FORE) * 0.995;
    if (d > most) {
      u.subVectors(wrist, shoulder).normalize();
      shoulder.addScaledVector(u, Math.min(d - most, 0.3));
      d = shoulder.distanceTo(wrist);
      if (d > most) {
        wrist.copy(shoulder).addScaledVector(u, most);
        d = most;
      }
    }
    d = Math.max(d, Math.abs(UPPER - FORE) + 0.02);
    u.subVectors(wrist, shoulder).normalize();
    const a = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
    w.subVectors(pole, shoulder);
    w.addScaledVector(u, -w.dot(u)).normalize();
    elbow.copy(shoulder).addScaledVector(u, a).addScaledVector(w, h);
    // the forearm turns with the hand; the upper arm follows less
    frameQ(world[1], v.subVectors(wrist, elbow), handX);
    frameQ(world[0], v.subVectors(elbow, shoulder), X.set(1, 0, 0).applyQuaternion(world[1]));
    root.position.copy(shoulder);
    root.quaternion.copy(world[0]);
    bones[1].position.set(0, UPPER, 0);
    bones[1].quaternion.copy(world[0]).invert().multiply(world[1]);
    bones[2].position.set(0, FORE, 0);
    bones[2].quaternion.copy(world[1]).invert().multiply(world[2]);
  };

  return {
    group,
    set(phase, hold, along, eye, shape_ = "grip") {
      const how = HOW[shape_];
      const shown = !!hold && !!along && phase > 0.002 && phase < 3.998;
      group.visible = shown;
      if (!shown) return void (stopped = false);
      eye.updateMatrixWorld();
      grip.copy(hold);
      lit.value.set(brightness(hold.z), smooth(3.3, 3.8, hold.z));
      axis.copy(along).normalize();
      if (right) {
        mirror.copy(eye.matrixWorld).multiply(flip).multiply(m.copy(eye.matrixWorld).invert());
        grip.applyMatrix4(mirror);
        axis.transformDirection(mirror);
      } else mirror.identity();
      group.matrix.copy(mirror);
      const lever = shape_ === "lever";
      if (lever) {
        // into the room from the sash, whichever way the lever lies on it
        across.crossVectors(UP, axis);
        if (across.lengthSq() < 0.1) across.setFromMatrixColumn(eye.matrixWorld, 2).setY(0);
        inward.copy(across).normalize();
        // the wrist does not turn as far as the lever: the fingers slip round it
        tall.copy(UP).addScaledVector(axis, -UP.dot(axis));
        const turned = Math.acos(THREE.MathUtils.clamp(axis.dot(UP), -1, 1));
        if (turned > 0.02) axis.multiplyScalar(Math.cos(turned * 0.35)).addScaledVector(tall.normalize(), Math.sin(turned * 0.35));
      }
      const pushing = lever ? smooth(1.95, 2.6, phase) : 0;
      for (const part of ["shoulder", "pole", "away"] as const) arm[part].lerpVectors(how[part], PUSH[part], pushing);
      shoulder.copy(arm.shoulder).applyMatrix4(eye.matrixWorld);
      // fingers point from the shoulder through the bar, square to it, bent back at the wrist as far as suits it
      ahead.subVectors(grip, shoulder);
      ahead.addScaledVector(axis, -ahead.dot(axis)).normalize();
      ahead.applyAxisAngle(axis, THREE.MathUtils.degToRad(how.bend));
      if (how.slant) {
        side.crossVectors(axis, ahead).normalize();
        axis.applyAxisAngle(side, THREE.MathUtils.degToRad(-how.slant));
        ahead.applyAxisAngle(side, THREE.MathUtils.degToRad(-how.slant));
      }
      const at = holds[how.pose];
      handAt(where.grip, axis, ahead, grip, at);
      // a little off it, on the way in and out
      side.crossVectors(axis, ahead);
      handAt(where.near, axis, ahead, v.copy(grip).addScaledVector(axis, how.near.x).addScaledVector(ahead, how.near.y).addScaledVector(side, how.near.z), at);
      // down by the side, palm down, out of sight
      const rightward = X.set(1, 0, 0).transformDirection(eye.matrixWorld).clone();
      const fwd = Y.set(0, -0.45, -1).normalize().transformDirection(eye.matrixWorld).clone();
      handAt(where.away, rightward, fwd, v.copy(arm.away).applyMatrix4(eye.matrixWorld), holds.grip);

      let frame: THREE.Matrix4;
      if (phase < 1) {
        const k = phase;
        // up and towards the bar, slowing as it gets there, and round onto it at the end
        frame = k < 0.72 ? blendFrames(target, where.away, where.near, smooth(0, 0.72, k), smooth(0.05, 0.7, k)) : blendFrames(target, where.near, where.grip, smooth(0.72, 1, k), 1);
        if (k < 0.5) shape("relaxed", "reach", smooth(0, 0.45, k));
        else shape("reach", how.pose, smooth(0.74, 1, k));
      } else if (lever && phase > 1.7) {
        // the lever is up: off it, and the flat of the hand against the sash beside it; pushed as far as the arm
        // likes, it stays behind while the window swings on, and drops away
        // (fingers up, leaning in a little, the heel of the hand against it and the palm just off it)
        across.crossVectors(UP, inward).normalize();
        tall.copy(UP).multiplyScalar(Math.cos(0.3)).addScaledVector(across, Math.sin(0.3));
        v.crossVectors(tall, inward).normalize();
        tall.applyAxisAngle(v, -0.22);
        handAt(where.push, v.clone(), tall, grip.clone().addScaledVector(inward, 0.02).addScaledVector(across, 0.012).addScaledVector(UP, 0.025), holds.push);
        if (phase <= 3) {
          const k = smooth(1.75, 2.35, phase);
          frame = blendFrames(target, where.grip, where.push, k, k);
          // (clear of the sash while the fingers open)
          const off = 0.04 * Math.sin(Math.PI * smooth(1.7, 2.3, phase));
          frame.setPosition(pos[0].addScaledVector(inward, off));
          if (phase < 2) shape("grip", "reach", smooth(1.7, 2, phase));
          else shape("reach", "push", smooth(2, 2.3, phase));
          where.left.copy(frame);
          stopped = true;
        } else {
          const k = phase - 3;
          const from = stopped ? blendFrames(where.off, where.push, where.left, smooth(0, 0.08, k), smooth(0, 0.08, k)) : where.push;
          frame = blendFrames(target, from, where.away, smooth(0.12, 1, k), smooth(0.1, 0.85, k));
          shape("push", "relaxed", smooth(0.05, 0.5, k));
        }
      } else if (phase < 3) {
        frame = where.grip;
        shape(how.pose, how.pose, 0);
      } else {
        const k = phase - 3;
        frame = k < 0.3 ? blendFrames(target, where.grip, where.near, smooth(0.08, 0.3, k), 0) : blendFrames(target, where.near, where.away, smooth(0.3, 1, k), smooth(0.3, 0.9, k));
        if (k < 0.5) shape(how.pose, "reach", smooth(0, 0.2, k));
        else shape("reach", "relaxed", smooth(0.5, 1, k));
      }
      reach(frame, eye);
      group.updateMatrixWorld(true);
    },
    dispose() {
      trash.forEach((t) => t.dispose());
    },
  };
}
