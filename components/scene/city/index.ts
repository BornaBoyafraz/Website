import * as THREE from "three";
import { airUniforms, setAir, type AirUniforms } from "./air";
import { createBuildings, type CityData } from "./buildings";
import { createGround, createSky } from "./ground";
import { createHome } from "./home";
import { createLife, type Traffic } from "./life";
import { createWires } from "./wires";
import type { Job } from "../warm";
import { unpack } from "../unpack";
import { HOME, inTower } from "../tour";
import { createDome } from "../sky/dome";
import type { Light } from "../sky/light";

const BASE = "/scene/city/";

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
  traffic: Traffic;
  /** What the graphics driver should prepare first: the sky and the shadows */
  jobs: Job[];
  /** Set the light and the weather. `jump` repaints the whole sky at once. */
  setLight(l: Light, jump: boolean): void;
  /** Call once a frame before drawing. `focus` is where the sharp shadows go. */
  update(seconds: number, dt: number, camera: THREE.PerspectiveCamera, focus: THREE.Vector3): void;
  dispose(): void;
};

async function pixels(url: string, size?: number, flip = false) {
  const img = await createImageBitmap(await (await fetch(url)).blob());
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
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

export async function createCity(renderer: THREE.WebGLRenderer, { small, fonts }: { small: boolean; fonts: string[] }): Promise<City> {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(x: T) => (trash.push(x), x);
  const anisotropy = Math.min(small ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const loader = new THREE.TextureLoader().setPath(BASE);
  const picture = async (file: string, wrap = false) => {
    const t = keep(await loader.loadAsync(file));
    t.colorSpace = THREE.NoColorSpace;
    if (wrap) {
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.anisotropy = anisotropy;
    }
    return t;
  };
  const [data, bin, puffs, seen, ground, road, paving] = await Promise.all([
    fetch(BASE + "city.json").then((r) => r.json() as Promise<CityData>),
    unpack(BASE + "city.bin"),
    pixels("/scene/sky/clouds.webp"),
    pixels(BASE + "sky-seen.webp"),
    picture("ground.webp"),
    picture("road.webp", true),
    picture("paving.webp", true),
  ]);
  const air = airUniforms();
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
  const dome = keep(createDome(renderer, noise, small));

  const scene = new THREE.Scene();
  const sky = keep(createSky(air));
  const land = keep(createGround(data, air, { ground, road, paving }, small));
  const buildings = keep(createBuildings(renderer, data, bin, air, small, fonts));
  const home = keep(createHome(air));
  scene.add(sky.mesh, land.mesh, ...buildings.meshes, home.mesh);

  /* -------------------------------------------------------------- shadows */
  const shadowMap = (size: number) => {
    const depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType);
    depthTexture.compareFunction = THREE.LessEqualCompare;
    depthTexture.minFilter = depthTexture.magFilter = THREE.LinearFilter;
    return keep(new THREE.WebGLRenderTarget(size, size, { depthTexture }));
  };
  const casters = new THREE.Scene();
  casters.add(...buildings.casters, home.caster);
  const nearCasters = new THREE.Scene();
  const life = keep(await createLife(data, bin, air, small));
  scene.add(life.group, keep(createWires(data.streets, air)).mesh);
  nearCasters.add(life.casters, ...buildings.nearCasters);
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
    renderer.setRenderTarget(old);
    renderer.autoClear = auto;
  };

  let farSun = new THREE.Vector3();
  let frame = -1;
  const middle = new THREE.Vector3(-150, 0, -450);

  return {
    scene,
    data,
    air,
    bin,
    nearCasters,
    heightAt: (x, y) => (inTower(x, y, 12) ? HOME.up + 20 : buildings.heightAt(x, y)),
    traffic: life.traffic,
    jobs: [...dome.jobs, { scene: casters, camera: far.camera, target: far.map }, { scene: nearCasters, camera: near.camera, target: near.map }],
    setLight(l, jump) {
      dome.set(l);
      setAir(air, l, dome);
      sky.set(l);
      land.set(l);
      life.setMood(l.now);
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
      life.update(seconds, dt, camera);
      // no shadows without a sun, but the maps must exist before anything reads them
      if (air.uSunLight.value.g < 0.004 && farSun.lengthSq() > 0) return;
      if (farSun.distanceToSquared(air.uSun.value) > 1e-6) {
        farSun = air.uSun.value.clone();
        aim(far, middle, 3200, air.uShadowBm.value);
        shoot(far, [casters]);
      }
      // nothing in the street moves far enough in one frame for its shadow to fall behind
      if (++frame % 2 && dt) return;
      aim(near, focus, 900, air.uShadowAm.value);
      shoot(near, [casters, nearCasters]);
    },
    dispose() {
      trash.forEach((x) => x.dispose());
    },
  };
}
