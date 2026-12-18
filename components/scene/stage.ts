import * as THREE from "three";
import { createBillboard, hangSigns, type Sign, type SignInput } from "./boards";
import { createCity } from "./city";
import { createFall } from "./city/fall";
import { createDesk } from "./desk";
import { createFilm } from "./film";
import type { Light } from "./sky/light";
import { warm } from "./warm";
import { BOARDS, HOME, inside, mix, roomMatrix, type Board, type BoardId, type Moment } from "./tour";

export type Thing = "window" | "laptop" | "lamp" | "mug";
export type Frame = {
  at: Moment;
  /** Small shift of the viewer's head, metres to the right and up */
  lean: { x: number; y: number };
  lamp: number;
  puff: number;
  seconds: number;
  dt: number;
  /** 1 lit, 0 black */
  dim: number;
  /** Looking closely at the laptop, 0 to 1 */
  close: number;
  /** What colour the laptop's display throws on the desk */
  screen: THREE.Color;
};

const rad = THREE.MathUtils.degToRad;
/** The layer for glass and steam */
const CLEAR = 1;

/** Point a camera according to a pose. Shared by the picture and the text laid over it. */
export function aim(camera: THREE.PerspectiveCamera, p: Moment, lean: { x: number; y: number }) {
  camera.fov = p.fov;
  camera.rotation.set(rad(p.tilt), -rad(p.turn), 0, "YXZ");
  const a = rad(p.turn);
  camera.position.set(p.x + Math.cos(a) * lean.x, p.up + lean.y, -p.y + Math.sin(a) * lean.x);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
}

export { inside };

const SHEET: Record<BoardId, [color: number, glow: number]> = {
  about: [0xe9edf4, 0],
  skills: [0x1a0c12, 0.35],
  latest: [0x0b0c14, 1.1],
};

export async function createStage(
  canvas: HTMLCanvasElement,
  { small, projects, font }: { small: boolean; projects: SignInput[]; font: string }
) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
  renderer.autoClear = false;
  const city = await createCity(renderer, { small, fonts: [font, "Georgia, serif", "'Arial Narrow', Impact, sans-serif", "Helvetica, Arial, sans-serif", "'Brush Script MT', cursive"] });
  const desk = await createDesk(renderer, city.air, small);
  const { window: hole, wall: wallAt, mullion } = desk.info;
  const film = createFilm(renderer, small || window.devicePixelRatio >= 1.5 ? 2 : 4, {
    z: wallAt - 0.19, x0: hole.x0 + 0.045, x1: hole.x1 - 0.09, y0: hole.z0 + 0.05, y1: hole.z1 - 0.05, mullion,
  });

  const boards = {} as Record<BoardId, ReturnType<typeof createBillboard>>;
  for (const id of BOARDS) {
    boards[id] = createBillboard(city.air, ...SHEET[id]);
    city.scene.add(boards[id].group);
  }
  const street = hangSigns(city.air, projects, font);
  city.scene.add(street.group);
  const fall = createFall(city.air, small);
  city.scene.add(fall.group);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.4, 14000);
  const indoor = new THREE.PerspectiveCamera(50, 1, 0.02, 40);
  const toRoom = roomMatrix.clone().invert();
  const ray = new THREE.Raycaster();
  const solid: THREE.Object3D[] = [];
  desk.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    if ((o.material as THREE.Material).transparent) o.layers.set(CLEAR);
    else solid.push(o);
  });
  const kinds = new Map<THREE.Object3D, Thing>();
  for (const kind of ["laptop", "lamp", "mug"] as const) desk.targets[kind].forEach((o) => kinds.set(o, kind));

  // the room ends under the window sill, and the model does not
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.8), new THREE.MeshBasicMaterial({ color: 0x0b0a0a }));
  wall.position.set(0, 0.395, -0.8);
  desk.scene.add(wall);

  const focus = new THREE.Vector3();
  const windowAt = new THREE.Vector3(0.08, 1.58, -1.1).applyMatrix4(roomMatrix);
  const window_ = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const look = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const glow = new Map(street.signs.map((s) => [s, new THREE.Color(projects.find((p) => p.id === s.id)!.color)]));
  const size = { w: 1, h: 1 };
  let light: Light | null = null;
  /** The visitor's clock when the light was last read, to run the watch between readings */
  let clock = { hours: 0, at: 0 };
  let flash = 0;
  let nextFlash = 4;

  return {
    signs: street.signs as Sign[],
    heightAt: city.heightAt,
    place(all: Record<BoardId, Board>) {
      for (const id of BOARDS) boards[id].place(all[id]);
    },
    /** What is printed on a board, for reading it from afar. */
    print(id: BoardId, picture: HTMLCanvasElement) {
      boards[id].print(picture);
    },
    resize(w: number, h: number, ratio: number) {
      size.w = Math.round(w * ratio);
      size.h = Math.round(h * ratio);
      renderer.setPixelRatio(1);
      renderer.setSize(size.w, size.h, false);
      film.resize(size.w, size.h);
      camera.aspect = indoor.aspect = w / h;
    },
    /** What is under this point of the picture, in device coordinates (-1 to 1)? */
    pick(x: number, y: number): Thing | null {
      ray.setFromCamera(new THREE.Vector2(x, y), indoor);
      const hit = ray.intersectObjects(solid, false)[0];
      return hit ? kinds.get(hit.object) ?? null : "window";
    },
    /** The light outside. `jump` when it did not get here by itself. */
    setLight(l: Light, jump: boolean) {
      light = l;
      clock = { hours: l.now.hours, at: performance.now() };
      city.setLight(l, jump);
    },
    /** Have the graphics driver ready for everything; call once there is light and a size. */
    async warm(at: Moment, stopped: () => boolean) {
      aim(camera, at, { x: 0, y: 0 });
      await warm(renderer, city.jobs, stopped);
      if (stopped()) return;
      // the shadows and the small pictures of the sky must exist before anything is drawn with them
      city.update(0, 0, camera, focus);
      await warm(renderer, [{ scene: city.scene, camera, target: film.target }, { scene: desk.scene, camera: indoor, target: film.target }, ...film.jobs], stopped);
    },
    draw({ at, lean, lamp, puff, seconds, dt, dim, close, screen }: Frame) {
      if (!light) return;
      aim(camera, at, lean);
      const { weather } = light.now;
      const { night } = light;
      camera.getWorldDirection(focus);
      const ground = focus.y < -0.02 ? camera.position.y / -focus.y : 160;
      focus.multiplyScalar(Math.min(160, ground)).add(camera.position);
      [...street.signs]
        .sort((a, b) => a.at.distanceToSquared(focus) - b.at.distanceToSquared(focus))
        .slice(0, 4)
        .forEach((s, i) => {
          const c = glow.get(s)!;
          city.air.uNeonAt.value[i].copy(s.at);
          city.air.uNeon.value[i].set(c.r, c.g, c.b).multiplyScalar(Math.min(1.4, s.power.value));
        });

      // lightning: a few quick flickers, now and then
      if (weather.thunder && dt > 0) {
        nextFlash -= dt;
        if (nextFlash < 0) {
          flash = 1;
          nextFlash = Math.random() < 0.4 ? 0.12 : 5 + Math.random() * 9;
        }
        flash *= Math.exp(-dt * 7);
      } else flash = 0;
      city.air.uFlash.value = flash;

      const room = inside(at);
      // from outside the room is part of the city, seen through its window in the tower
      window_.copy(windowAt);
      const near = Math.max(0.03, Math.min(0.4, camera.position.distanceTo(window_) * 0.35));
      frustum.setFromProjectionMatrix(look.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const visit = !room && camera.position.distanceTo(window_) < 480 && frustum.intersectsSphere(sphere.set(window_, 3.5));
      const wantNear = room ? 0.4 : near;
      if (wantNear !== camera.near) {
        camera.near = wantNear;
        camera.updateProjectionMatrix();
      }
      fall.update(camera, room, weather.rain, weather.snow, size.h);
      city.update(seconds, dt, camera, focus);

      /* The room goes first, squeezed into the nearest tenth of the depth buffer. The city is then
         only worked out where it can be seen: through the window. Glass and steam come last. */
      const gl = renderer.getContext();
      if (room || visit) {
        indoor.fov = at.fov;
        // outside, both cameras must agree on depth to the last bit, so they share their planes
        indoor.near = room ? 0.02 : camera.near;
        indoor.far = room ? 40 : camera.far;
        indoor.matrixWorld.multiplyMatrices(toRoom, camera.matrixWorld);
        indoor.matrixWorld.decompose(indoor.position, indoor.quaternion, indoor.scale);
        indoor.updateProjectionMatrix();
        indoor.updateMatrixWorld();
        desk.setLight(light, lamp, screen);
        desk.setWindow(at.open);
        desk.update(seconds, puff, (clock.hours + (performance.now() - clock.at) / 3.6e6) % 24);
      }
      renderer.setRenderTarget(film.target);
      renderer.clear();
      if (room) {
        gl.depthRange(0, 0.1);
        indoor.layers.set(0);
        renderer.render(desk.scene, indoor);
        gl.depthRange(0.1, 1);
      }
      renderer.render(city.scene, camera);
      if (visit) {
        indoor.layers.set(0);
        renderer.render(desk.scene, indoor);
      }
      if (room || visit) {
        if (room) gl.depthRange(0, 0.1);
        indoor.layers.set(CLEAR);
        renderer.render(desk.scene, indoor);
        gl.depthRange(0, 1);
      }
      const out = Math.hypot(at.x - HOME.x, at.y - HOME.y, at.up - HOME.up - 1.2);
      film.finish({
        exposure: 1,
        key: mix(0.38 - 0.09 * THREE.MathUtils.smoothstep(weather.cloud, 0.5, 0.95), 0.1, night),
        give: mix(0.55, 0.3, night),
        seconds, dim,
        bloom: mix(0.04, 0.1, night) + weather.fog * 0.06,
        rich: (1 - night) * (1 - weather.cloud * 0.6),
        city: camera,
        room: room ? indoor : null,
        soft: room ? mix(0.2, 0.9, close) * THREE.MathUtils.smoothstep(2.4 - out, 0, 1.4) : 0,
        focus: mix(0.95, 0.5, close),
        rain: room ? Math.max(weather.rain, weather.snow * 0.12) : 0,
        frost: room && weather.rain < 0.05 ? THREE.MathUtils.clamp((-3 - weather.temp) / 12, 0, 1) * (1 - at.open) : 0,
        open: at.open,
      });
    },
    dispose() {
      street.dispose();
      for (const id of BOARDS) boards[id].dispose();
      fall.dispose();
      desk.dispose();
      city.dispose();
      film.dispose();
      renderer.dispose();
    },
  };
}
export type Stage = Awaited<ReturnType<typeof createStage>>;
