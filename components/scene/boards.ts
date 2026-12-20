import * as THREE from "three";
import { AIR, type AirUniforms } from "./city/air";
import { SIGN_SITES } from "@/lib/signSites";
import { once } from "./sheet";
import type { Board } from "./tour";

/** Steel, paper and neon: the things in the city that carry words. */

const solidVertex = `out vec3 vW, vN; out vec2 v; void main() { v = uv; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;
export function solid(air: AirUniforms, color: number, glow = 0) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    uniforms: { ...air, uColor: { value: new THREE.Color(color) }, uGlow: { value: glow }, map: { value: null as THREE.Texture | null }, uPrint: { value: 0 } },
    vertexShader: solidVertex,
    fragmentShader: `${AIR} in vec3 vW, vN; in vec2 v; uniform vec3 uColor; uniform float uGlow; uniform sampler2D map; uniform float uPrint; out vec4 color;
      void main() { vec3 n = normalize(vN); if (dot(n, vW - cameraPosition) > 0.) n = -n; vec3 base = uPrint > .5 ? pow(texture(map, v).rgb, vec3(2.2)) : uColor; base = uPrint > .5 ? base : snowed(base, vW, n, 1.); float lit; vec3 c = base * daylight(vW, n, skySeen(vW + n * 4.), lit); color = vec4(haze(c + base * uGlow * (.25 + uLamps), vW), 1.); }`,
  });
}

const box = new THREE.BoxGeometry(1, 1, 1);

/**
 * Everything in a group that is made of the same stuff, joined into one: a dozen bars of steel are then one thing to
 * draw, which a phone's processor notices. Returns the joined shapes, to be thrown away with the group.
 */
export function fuse(group: THREE.Object3D) {
  group.updateMatrixWorld(true);
  const stuff = new Map<THREE.Material, THREE.Mesh[]>();
  group.traverse((o) => {
    if (o instanceof THREE.Mesh) stuff.set(o.material, [...(stuff.get(o.material) ?? []), o]);
  });
  const back = group.matrixWorld.clone().invert();
  const way = new THREE.Matrix4();
  const turn = new THREE.Matrix3();
  const v = new THREE.Vector3();
  group.clear();
  return Array.from(stuff, ([material, meshes]) => {
    const P: number[] = [], N: number[] = [], U: number[] = [], I: number[] = [];
    for (const { geometry: g, matrixWorld } of meshes) {
      const first = P.length / 3;
      const { position, normal, uv } = g.attributes;
      turn.setFromMatrix4(way.multiplyMatrices(back, matrixWorld));
      for (let i = 0; i < position.count; i++) {
        P.push(...v.fromBufferAttribute(position, i).applyMatrix4(way).toArray());
        N.push(...v.fromBufferAttribute(normal, i).applyMatrix3(turn).normalize().toArray());
        U.push(uv.getX(i), uv.getY(i));
      }
      for (let i = 0; i < g.index!.count; i++) I.push(first + g.index!.getX(i));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    g.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    g.setIndex(I);
    group.add(new THREE.Mesh(g, material));
    return g;
  });
}

/** A billboard: steel legs, a frame, lamps on arms, and a sheet the page lays its text over. */
export function createBillboard(air: AirUniforms, sheet: number, glow: number, small = false) {
  const steel = solid(air, 0x1d2027);
  const paper = solid(air, sheet, glow);
  let printed: THREE.CanvasTexture | null = null;
  const bulb = solid(air, 0xffd9a0, 5);
  const group = new THREE.Group();
  let joined: THREE.BufferGeometry[] = [];
  const add = (m: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const o = new THREE.Mesh(box, m);
    o.scale.set(w, h, d);
    o.position.set(x, y, z);
    group.add(o);
  };
  return {
    group,
    place(b: Board) {
      group.clear();
      const { wide: w, tall: h } = b;
      add(paper, w, h, 0.12, 0, h / 2, -0.1);
      add(steel, w + 0.5, h + 0.5, 0.5, 0, h / 2, -0.45);
      if (b.legs) {
        const n = Math.max(2, Math.round(w / 5));
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1) - 0.5) * (w - 1.4);
          add(steel, 0.28, b.legs + 0.4, 0.28, x, -b.legs / 2, -0.45);
          add(steel, 0.16, 0.16, 2.6, x, -b.legs + 0.2, -1.6);
        }
        add(steel, w + 0.5, 0.08, 1.1, 0, -0.5, 0.3); // catwalk
        for (let i = 0; i < n; i++) {
          const x = (i / (n - 1) - 0.5) * (w - 3);
          add(steel, 0.07, 0.07, 1.5, x, -0.42, 0.9);
          add(bulb, 0.5, 0.1, 0.22, x, -0.34, 1.55);
        }
      }
      group.position.set(b.x, b.up, -b.y);
      group.rotation.y = -THREE.MathUtils.degToRad(b.faces - 180);
      group.updateMatrixWorld(true);
      if (small) {
        joined.forEach((g) => g.dispose());
        joined = fuse(group);
        group.updateMatrixWorld(true);
      }
    },
    /** Corners of the sheet in the world: top left, top right, bottom right, bottom left. */
    corners(b: Board) {
      const { wide: w, tall: h } = b;
      return [[-w / 2, h], [w / 2, h], [w / 2, 0], [-w / 2, 0]].map(([x, y]) =>
        new THREE.Vector3(x, y, 0).applyMatrix4(group.matrixWorld)
      );
    },
    /** Print the sheet, so it can be read from across the neighbourhood. */
    print(picture: HTMLCanvasElement) {
      printed?.dispose();
      printed = once(new THREE.CanvasTexture(picture));
      printed.colorSpace = THREE.NoColorSpace;
      printed.anisotropy = 8;
      paper.uniforms.map.value = printed;
      paper.uniforms.uPrint.value = 1;
    },
    dispose: () => [steel, paper, bulb, printed, ...joined].forEach((m) => m?.dispose()),
  };
}

/* ------------------------------------------------------------- neon signs */

export type SignInput = { id: string; lines: string[]; color: string };
export type Sign = {
  id: string;
  mesh: THREE.Group;
  /** Middle, and the corners of the face you see when walking east */
  at: THREE.Vector3;
  corners: THREE.Vector3[];
  wide: number;
  tall: number;
  side: 1 | -1;
  x: number;
  power: { value: number };
};

const PX = 1024;

/** `fine`: how many dots across, for the same sign */
function paint(lines: string[], color: string, font: string, aspect: number, fine = PX) {
  const c = document.createElement("canvas");
  const [w, h] = [PX, Math.round(PX / aspect)];
  const k = fine / PX;
  c.width = fine;
  c.height = Math.round(h * k);
  const g = c.getContext("2d")!;
  g.scale(k, k);
  g.fillStyle = "#07080c";
  g.fillRect(0, 0, w, h);
  g.textAlign = "center";
  g.textBaseline = "middle";
  const room = w * 0.84;
  g.font = `200px ${font}`;
  const longest = Math.max(...lines.map((l) => g.measureText(l).width));
  const size = Math.min((200 * room) / longest, (h * 0.74) / lines.length / 0.92);
  g.font = `${size}px ${font}`;
  g.lineJoin = "round";
  // two tubes around the edge
  const tube = (inset: number, width: number, alpha: number) => {
    g.globalAlpha = alpha;
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    g.roundRect(inset, inset, w - inset * 2, h - inset * 2, 26);
    g.stroke();
    g.globalAlpha = 1;
  };
  g.shadowColor = color;
  g.shadowBlur = 34 * k; // (a blur is counted in dots, whatever the scale)
  tube(24, 9, 1);
  g.shadowBlur = 0;
  tube(24, 3.5, 1);
  lines.forEach((line, i) => {
    const y = h / 2 + (i - (lines.length - 1) / 2) * size * 0.96 + size * 0.04;
    g.shadowColor = color;
    g.shadowBlur = size * 0.32 * k;
    g.fillStyle = color;
    g.fillText(line, w / 2, y);
    g.shadowBlur = 0;
    // the hot middle of the letters
    g.save();
    g.globalAlpha = 0.5;
    g.fillStyle = "#fff";
    g.fillText(line, w / 2, y);
    g.restore();
  });
  const t = once(new THREE.CanvasTexture(c));
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  return t;
}

/** Spread the signs over the street, west to east, as evenly as the buildings allow. */
export function signSpots(count: number) {
  const sites = SIGN_SITES.filter(([x]) => x > -465 && x < 480);
  const n = Math.min(count, sites.length);
  const gap = Math.max(21, Math.min(34, 760 / n));
  const picked: typeof sites = [];
  let want = sites[0][0];
  let lastSide = 0;
  sites.forEach((s, i) => {
    if (picked.length >= n) return;
    const spare = sites.length - i > n - picked.length;
    const close = picked.length > 0 && s[0] - picked[picked.length - 1][0] < gap * 0.62;
    if (spare && (s[0] < want - 8 || close || (s[2] === lastSide && s[0] < want + 10))) return;
    picked.push(s);
    lastSide = s[2];
    want = s[0] + gap;
  });
  return picked;
}

/** Where the middle of a sign hangs, and how wide it is. Plan coordinates. */
export function signPlace([x, y, side, wall]: (typeof SIGN_SITES)[number]) {
  const wide = Math.min(8.4, Math.max(6, wall - 2.6));
  return { x, y: y + side * (wall - 1.2 - wide / 2), side, wide };
}

/** `soon` is told of the painting of each sign, and may put it off: until then the sign is dark. */
export function hangSigns(air: AirUniforms, projects: SignInput[], font: string, small = false, soon: (paint: () => void) => void = (paint) => paint()) {
  const picked = signSpots(projects.length);
  const group = new THREE.Group();
  const trash: { dispose(): void }[] = [];
  const steel = solid(air, 0x24272e);
  const plate = new THREE.PlaneGeometry(1, 1);
  trash.push(steel, plate);
  const signs: Sign[] = picked.map((site, i) => {
    const { x, y, side, wide } = signPlace(site);
    const top = site[4];
    const p = projects[i];
    const aspect = p.lines.length > 1 ? 2.0 : p.lines[0].length > 9 ? 3.4 : 2.7;
    const tall = wide / aspect;
    const up = Math.min(top - tall - 0.6, 10.4 + ((i * 7) % 5) * 1.05);
    const map = { value: null as THREE.Texture | null };
    soon(() => {
      map.value = paint(p.lines, p.color, font, aspect, small ? 640 : PX); // (on a phone none is ever larger than that)
      trash.push(map.value);
    });
    const power = { value: 1 };
    const face = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms: { ...air, map, uPower: power, uTint: { value: new THREE.Color(p.color) } },
      vertexShader: solidVertex,
      fragmentShader: `${AIR} in vec3 vW, vN; in vec2 v; uniform sampler2D map; uniform float uPower; uniform vec3 uTint; out vec4 color;
        void main() { vec3 t = pow(texture(map, v).rgb, vec3(2.2)); float lit; vec3 l = daylight(vW, normalize(vN), skySeen(vW), lit); float d = distance(vW, cameraPosition);
          color = vec4(haze(t * l * .55 + t * uPower * (.85 + 2.1 * uLamps) * smoothstep(1., 9., d), vW), 1.); }`,
    });
    trash.push(face);
    const g = new THREE.Group();
    const front = new THREE.Mesh(plate, face);
    front.scale.set(wide, tall, 1);
    front.position.z = 0.24;
    const rear = front.clone();
    rear.position.z = -0.24;
    rear.rotation.y = Math.PI;
    const body = new THREE.Mesh(box, steel);
    body.scale.set(wide + 0.16, tall + 0.16, 0.44);
    // two arms back to the wall
    const reach = Math.max(0.5, 1.6);
    for (const k of [0.82, 0.18]) {
      const arm = new THREE.Mesh(box, steel);
      arm.scale.set(reach + 0.4, 0.14, 0.14);
      arm.position.set((side === 1 ? -1 : 1) * (wide / 2 + reach / 2), (k - 0.5) * tall, 0);
      g.add(arm);
    }
    g.add(front, rear, body);
    // the face looks west, towards whoever comes down the street
    g.position.set(x, up + tall / 2, -y);
    g.rotation.y = -Math.PI / 2;
    g.updateMatrixWorld(true);
    group.add(g);
    const corners = [[-1, 1], [1, 1], [1, -1], [-1, -1]].map(([a, b]) =>
      new THREE.Vector3((a * wide) / 2, (b * tall) / 2, 0.24).applyMatrix4(g.matrixWorld)
    );
    return { id: p.id, mesh: g, at: g.position, corners, wide, tall, side, x, power };
  });
  if (small) trash.push(...fuse(group));
  return { group, signs, dispose: () => trash.forEach((t) => t.dispose()) };
}
