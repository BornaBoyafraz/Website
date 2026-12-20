import * as THREE from "three";
import { airUniforms, chooseNoise, setAir, type AirUniforms } from "./air";
import { createBuildings, type CityData } from "./buildings";
import { createGround, createSky } from "./ground";
import { createHome } from "./home";
import { createLife, type Life, type Traffic } from "./life";
import { createWires } from "./wires";
import { ahead, bytes, json } from "../files";
import { asImage, type Pictures } from "../pictures";
import type { Job, Turn } from "../warm";
import { letGo } from "../sheet";
import { unpack } from "../unpack";
import { HOME, inTower } from "../tour";
import { createDome } from "../sky/dome";
import type { Light } from "../sky/light";

const BASE = "city/";

export type City = {
  scene: THREE.Scene;
  data: CityData;
  air: AirUniforms;
  bin: ArrayBuffer;
  /** Extra things that throw shadows near the camera */
  nearCasters: THREE.Scene;
  /** The tallest roof near a plan point, the tower included */
  heightAt(x: number, y: number): number;
  /** The vehicles near the camera, for the ear */
  readonly traffic: Traffic;
  /** On a phone: what does not show from the desk, still to be put in the scene */
  later: THREE.Object3D[];
  /** On a phone: people and traffic, trees and street lamps, and the surface of the streets, which from the desk are
   * too far out of focus to be missed. `place` gets them (and what throws their shadows) ready to be seen. */
  enliven(place: (parts: THREE.Object3D, casters: THREE.Object3D) => Promise<void>): Promise<void>;
  /** What the graphics driver should prepare first: the sky and the shadows */
  jobs: Job[];
  /** Leave out what shows least, for a phone that is too slow: 0 nothing, to 3 */
  shed(level: number): void;
  /** Set the light and the weather. `jump` repaints the whole sky at once. */
  setLight(l: Light, jump: boolean): void;
  /** Call once a frame before drawing. `focus` is where the sharp shadows go. */
  update(seconds: number, dt: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3): void;
  dispose(): void;
};

async function pixels(path: string, size?: number, flip = false) {
  const img = await createImageBitmap(new Blob([await bytes(path)]));
  const w = size ?? img.width;
  const h = size ?? img.height;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  if (flip) {
    ctx.translate(0, h);
    ctx.scale(1, -1);
  }
  ctx.drawImage(img, 0, 0, w, h);
  img.close();
  const { data } = ctx.getImageData(0, 0, w, h);
  letGo(canvas);
  return { w, h, data };
}

export async function createCity(
  renderer: THREE.WebGLRenderer,
  { small, fonts, air = airUniforms(), pictures, turn }: { small: boolean; fonts: string[]; air?: AirUniforms; pictures: Pictures; turn: Turn }
): Promise<City> {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (trash.push(x), x);
  const anisotropy = Math.min(small ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const picture = (file: string, wrap = false) =>
    pictures.load(BASE + file, (t) => {
      keep(t);
      if (!wrap) return;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = anisotropy;
    });
  /** The mean colour of a picture, until it is there: all there is to see of it from far away */
  const dot = (r: number, g: number, b: number) => {
    const t = keep(new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1));
    t.needsUpdate = true;
    return t;
  };
  const [data, bin, puffs, seen, ground, plan, road, paving] = await Promise.all([
    json<CityData>(BASE + "city.json"),
    unpack(BASE + "city.bin"),
    pixels("sky/clouds.webp"),
    pixels(BASE + "sky-seen.webp"),
    picture("ground.webp"),
    // (once more, as a picture to be drawn small: a bitmap comes out a little differently, and the houses on it elsewhere)
    bytes(BASE + "ground.webp").then((file) => asImage(new Blob([file], { type: "image/webp" }))),
    small ? dot(90, 90, 84) : picture("road.webp", true),
    small ? dot(88, 83, 77) : picture("paving.webp", true),
  ]);
  // (the line is nearly free: the people next)
  if (small) ahead(["city/life.json", "city/life.bin"]);
  const lots = chooseNoise(air, small);
  if (lots) keep(lots);
  const one = new Uint8Array(seen.w * seen.h);
  for (let i = 0; i < one.length; i++) one[i] = seen.data[i * 4];
  const volume = keep(new THREE.Data3DTexture(one, data.seen.w, data.seen.h, data.seen.z.length));
  volume.format = THREE.RedFormat;
  volume.minFilter = volume.magFilter = THREE.LinearFilter;
  volume.unpackAlignment = 1;
  volume.needsUpdate = true;
  air.uSeen.value = volume;

  /* ------------------------------------------------------------------ sky */
  const N = 64;
  const block = new Uint8Array(N * N * N * 4);
  for (let z = 0, o = 0; z < N; z++)
    for (let y = 0; y < N; y++) {
      const from = (((z >> 3) * N + y) * N * 8 + (z & 7) * N) * 4;
      block.set(puffs.data.subarray(from, from + N * 4), o);
      o += N * 4;
    }
  const noise = keep(new THREE.Data3DTexture(block, N, N, N));
  noise.wrapS = noise.wrapT = noise.wrapR = THREE.RepeatWrapping;
  noise.minFilter = THREE.LinearMipmapLinearFilter;
  noise.magFilter = THREE.LinearFilter;
  noise.generateMipmaps = true;
  noise.needsUpdate = true;
  air.uCloudNoise.value = noise;
  const dome = await turn(() => keep(createDome(renderer, noise, small)));

  const scene = new THREE.Scene();
  const sky = keep(createSky(air));
  const streets = { ground, plan, road, paving };
  const land = await turn(() => keep(createGround(data, air, streets, small)));
  const buildings = await turn(() => keep(createBuildings(renderer, data, bin, air, small, fonts)));
  const home = keep(createHome(air));
  const wires = keep(createWires(data.streets, air));
  scene.add(sky.mesh, land.mesh, ...buildings.meshes);

  /* -------------------------------------------------------------- shadows */
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const shadowMap = (size: number) => {
    // (sixteen bits are steps of a hand's width over the whole city, and shadows are lifted off their walls by more)
    const depthTexture = new THREE.DepthTexture(size, size, small ? THREE.UnsignedShortType : THREE.UnsignedIntType);
    depthTexture.compareFunction = THREE.LessEqualCompare;
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    // (only the depth is ever read: the colours that have to come with it may as well be small)
    return keep(new THREE.WebGLRenderTarget(size, size, { depthTexture, ...(small && { format: THREE.RedFormat }) }));
  };
  const casters = new THREE.Scene();
  casters.add(...buildings.casters, home.caster);
  const nearCasters = new THREE.Scene();
  const ownShade = home.caster.clone();
  ownShade.updateMatrixWorld(true);
  let life: Life | null = null;
  /** What to dress everyone for, if they come later */
  let today: Light["now"] | null = null;
  const nobody: Traffic = { near: [], busy: 0 };
  const settle = (l: Life) => {
    life = l;
    if (small) l.shed(spare);
    scene.add(l.group);
    nearCasters.add(l.casters);
  };
  nearCasters.add(...buildings.nearCasters, ownShade);
  if (!small) {
    settle(keep(await createLife(data, bin, air, small, turn)));
    scene.add(wires.mesh, home.mesh);
  }
  const near = { map: shadowMap(small ? 1024 : 2048), half: small ? 190 : 260, camera: new THREE.OrthographicCamera() };
  const far = { map: shadowMap(small ? 2048 : 4096), half: 2300, camera: new THREE.OrthographicCamera() };
  air.uShadowA.value = near.map.depthTexture;
  air.uShadowB.value = far.map.depthTexture;
  air.uShadowT.value.set((2 * near.half) / near.map.width, (2 * far.half) / far.map.width);

  const aim = (s: typeof near, centre: THREE.Vector3, reach: number, matrix: THREE.Matrix4) => {
    const c = s.camera;
    c.left = c.bottom = -s.half;
    c.right = c.top = s.half;
    c.near = 0;
    c.far = reach * 2;
    c.up.set(0, 1, 0);
    c.position.copy(air.uSun.value);
    c.lookAt(0, 0, 0);
    c.updateMatrixWorld();
    // whole texels only, or edges crawl while the camera moves
    const step = (2 * s.half) / s.map.width;
    const local = centre.clone().applyQuaternion(c.quaternion.clone().invert());
    local.x = Math.round(local.x / step) * step;
    local.y = Math.round(local.y / step) * step;
    c.position.copy(local.applyQuaternion(c.quaternion)).addScaledVector(air.uSun.value, reach);
    c.updateMatrixWorld();
    c.updateProjectionMatrix();
    matrix.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
  };
  const shoot = (s: typeof near, scenes: THREE.Scene[]) => {
    const old = renderer.getRenderTarget();
    const auto = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setRenderTarget(s.map);
    renderer.clear();
    for (const x of scenes) renderer.render(x, s.camera);
    if (small) gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };

  let farSun = new THREE.Vector3();
  let frame = -1;
  let spare = 0;
  const middle = new THREE.Vector3(-150, 0, -450);

  return {
    scene,
    data,
    air,
    bin,
    nearCasters,
    heightAt: (x, y) => (inTower(x, y, 12) ? HOME.up + 20 : buildings.heightAt(x, y)),
    get traffic() {
      return life?.traffic ?? nobody;
    },
    later: small ? [wires.mesh, home.mesh] : [],
    async enliven(place) {
      // (these can come when they like: from any height there is nothing of them to see but their colour)
      for (const k of ["road", "paving"] as const)
        picture(`${k}.webp`, true).then(
          (t) => land.lay(k, t),
          (error) => console.error(`The ${k} stays plain:`, error)
        );
      const l = keep(await createLife(data, bin, air, small, turn));
      if (today) l.setMood(today);
      await place(l.group, l.casters);
      settle(l);
    },
    jobs: [...dome.jobs, { scene: casters, camera: far.camera, target: far.map }, { scene: nearCasters, camera: near.camera, target: near.map }],
    shed(level) {
      spare = level;
      life?.shed(level);
    },
    setLight(l, jump) {
      dome.set(l);
      setAir(air, l, dome);
      sky.set(l);
      land.set(l);
      today = l.now;
      life?.setMood(l.now);
      if (jump) dome.all();
    },
    update(seconds, dt, camera, focus) {
      air.uTime.value = seconds;
      dome.update(dt);
      air.uDomeA.value = dome.a;
      air.uDomeB.value = dome.b;
      air.uDomeMix.value = dome.mix;
      air.uCloud.value.copy(dome.cloud);
      dome.small(air.uFlash.value, air.uNight.value, air.uSun.value);
      air.uAir.value = dome.soft;
      air.uCloudShade.value = dome.shade;
      life?.update(seconds, dt, camera);
      buildings.see(camera);
      // no shadows without a sun, but the maps must exist before anything reads them
      if (air.uSunLight.value.g < 0.004 && farSun.lengthSq() > 0) return;
      // (a phone draws the whole city's shadows again only once the sun has moved as far as it does in a minute or two)
      if (farSun.distanceToSquared(air.uSun.value) > (small ? 4e-5 : 1e-6)) {
        farSun = air.uSun.value.clone();
        aim(far, middle, 3200, air.uShadowBm.value);
        shoot(far, [casters]);
      }
      // nothing in the street moves far enough in one frame for its shadow to fall behind
      // (on a phone that cannot keep up it may, a little)
      if (++frame % (spare ? 3 : 2) && dt) return;
      aim(near, focus, 900, air.uShadowAm.value);
      buildings.shade(near.camera);
      shoot(near, [nearCasters]);
    },
    dispose() {
      trash.forEach((x) => x.dispose());
    },
  };
}
