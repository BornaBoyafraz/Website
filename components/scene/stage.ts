import * as THREE from "three";
import { createBillboard, hangSigns, type Sign, type SignInput } from "./boards";
import { createCity } from "./city";
import { createFall } from "./city/fall";
import { createDesk } from "./desk";
import { createFilm, type Hole } from "./film";
import { createFeet, type Feet } from "./feet";
import { createGallery } from "./gallery";
import { createHand, type Hand } from "./hand";
import type { Light } from "./sky/light";
import { warm } from "./warm";
import { BOARDS, clamp01, inside, mix, roomMatrix, TOWER, type Board, type BoardId, type Moment } from "./tour";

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
  /** How full the mug is */
  coffee: number;
  /** The pages lying under the picture, seen through holes in it: [the MacBook's display, the note], corners in plan space */
  holes: [display: Hole | null, note: Hole | null];
};

const rad = THREE.MathUtils.degToRad;
const { smoothstep, clamp } = THREE.MathUtils;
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

/** Points over a surface, one for every `patch` square metres of it */
function spread(g: THREE.BufferGeometry, patch: number) {
  const at = g.attributes.position;
  const order = g.index!;
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const corner = new THREE.Triangle(a, b, c);
  const out: THREE.Vector3[] = [];
  let owed = 0;
  for (let i = 0; i < order.count; i += 3) {
    a.fromBufferAttribute(at, order.getX(i));
    b.fromBufferAttribute(at, order.getX(i + 1));
    c.fromBufferAttribute(at, order.getX(i + 2));
    for (owed += corner.getArea() / patch; owed > 1; owed--) {
      // anywhere in the triangle, evenly
      const u = Math.sqrt((out.length * 0.7549) % 1);
      const v = (out.length * 0.5698) % 1;
      out.push(a.clone().multiplyScalar(1 - u).addScaledVector(b, u * (1 - v)).addScaledVector(c, u * v));
    }
  }
  return out;
}

export async function createStage(
  canvas: HTMLCanvasElement,
  { small, projects, font }: { small: boolean; projects: SignInput[]; font: string }
) {
  // (see-through where a page lies under it: see film.ts)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: "high-performance" });
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 1);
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
  // a street door for every project, and the gallery behind the one being visited
  const gallery = createGallery(renderer, city.air, film.target, { projects, font, small });
  city.scene.add(gallery.street);
  const fall = createFall(city.air, small);
  city.scene.add(fall.group);

  const camera = new THREE.PerspectiveCamera(50, 1, 0.4, 14000);
  const indoor = new THREE.PerspectiveCamera(50, 1, 0.02, 40);
  const toRoom = roomMatrix.clone().invert();
  const ray = new THREE.Raycaster();
  const solid: THREE.Object3D[] = [];
  desk.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const m = o.material as THREE.Material;
    if (m.transparent) {
      o.layers.set(CLEAR);
      // glass and steam leave alone what the picture says is there (its alpha, see film.ts)
      m.blending = THREE.CustomBlending;
      m.blendSrcAlpha = THREE.ZeroFactor;
      m.blendDstAlpha = THREE.OneFactor;
    } else if (o.name !== "lamp") solid.push(o);
  });
  film.marks.traverse((o) => o.layers.set(CLEAR));
  desk.scene.add(film.marks);
  const kinds = new Map<THREE.Object3D, Thing>();
  for (const kind of ["laptop", "lamp", "mug"] as const) desk.targets[kind].forEach((o) => kinds.set(o, kind));
  // (the frame is as much the window as the pane in it)
  solid.forEach((o) => /^(frame|mullion|sash|lever)/.test(o.name) && kinds.set(o, "window"));
  /* The lamp's arms are as thin as a finger, with gaps between them, and the mug's handle has a hole in it. So near
     enough is on them: near one of these points, spread over them a centimetre or so apart. (The lamp is all
     points: its fine surface takes a ray longer to go through than all the rest of the desk.) */
  const dots = [...desk.targets.lamp, ...desk.targets.mug].map((mesh) => ({ mesh, points: spread((mesh as THREE.Mesh).geometry, 0.00015) }));

  // the visitor's own hand, for opening the window; without it the window opens by itself
  // (the right one is for the chair and the mug; your feet are for when you look down at them; all fetched at once)
  const knit = desk.info.materials.knit?.normal;
  const [hand, right, feet]: [Hand | null, Hand | null, Feet | null] = await Promise.all([
    createHand(knit ? `/scene/desk/${knit}` : null, false, desk.sun).catch((error) => {
      console.error("The hand could not be made:", error);
      return null;
    }),
    createHand(knit ? `/scene/desk/${knit}` : null, true, desk.sun).catch(() => null),
    createFeet().catch((error) => {
      console.error("The feet could not be made:", error);
      return null;
    }),
  ]);
  if (hand) desk.scene.add(hand.group);
  if (right) desk.scene.add(right.group);
  if (feet) desk.scene.add(feet.group);
  const gripAt = new THREE.Vector3();
  const gripAlong = new THREE.Vector3();
  /** The eye in the room, and which way its right, its up and its back point there */
  const onRoom = new THREE.Vector3();
  const behind = new THREE.Vector3();
  const side = new THREE.Vector3();
  const above = new THREE.Vector3();
  const dot = new THREE.Vector3();
  const paper = new THREE.Color();
  /** The open sash, seen from above: its hinge, and how far it reaches */
  const hinge = { x: hole.x1 - 0.049, z: wallAt - 0.16, reach: hole.x1 - 0.049 - mullion + 0.04 };
  /** How far the eye is from the wall with the window in it, and from the open sash */
  const clearance = (eye: THREE.Vector3, open: number) => {
    const wall = Math.hypot(Math.max(Math.abs(eye.x) - 3, 0), Math.max(-0.5 - eye.y, eye.y - 3.2, 0), Math.max(-TOWER.front - eye.z, eye.z - wallAt, 0));
    const a = open * 1.72;
    const along = clamp((hinge.x - eye.x) * Math.cos(a) + (hinge.z - eye.z) * Math.sin(a), 0, hinge.reach);
    const sash = Math.hypot(hinge.x - Math.cos(a) * along - eye.x, Math.max(hole.z0 - eye.y, eye.y - hole.z1, 0), hinge.z - Math.sin(a) * along - eye.z) - 0.06;
    return Math.max(0, Math.min(wall, sash));
  };
  // shaders for the furniture, before anyone comes home to it
  // (all at once: compileAsync waits forever when a shader is shared with one it has not been asked about)
  /** The reflections first (they are part of every surface's shader), then the shaders for a part that came late */
  const reflectNow = () => {
    if (light && !desk.reflections()) desk.setLight(light, light.lamps > 0.45 ? 1 : 0, new THREE.Color(0, 0, 0));
  };
  const prepare = (part: THREE.Object3D | null, what: string) => {
    if (!part) return;
    try {
      reflectNow();
      // drawn into the film's target, so made for it (the colour space is part of the shader)
      const old = renderer.getRenderTarget();
      renderer.setRenderTarget(film.target);
      renderer.compile(part, indoor, desk.scene);
      renderer.setRenderTarget(old);
    } catch (error) {
      console.error(`The ${what}'s surfaces could not be prepared:`, error);
    }
  };
  desk.furnished.then((room) => prepare(room, "room"));
  desk.kitchenReady.then((house) => prepare(house, "kitchen"));

  const focus = new THREE.Vector3();
  const windowAt = new THREE.Vector3(0.08, 1.58, -1.1).applyMatrix4(roomMatrix);
  const window_ = new THREE.Vector3();
  const frustum = new THREE.Frustum();
  const look = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  const glow = new Map(street.signs.map((s) => [s, new THREE.Color(projects.find((p) => p.id === s.id)!.color)]));
  /** In dots of the picture, and (tall) of the page */
  const size = { w: 1, h: 1, tall: 1 };
  let light: Light | null = null;
  /** The visitor's clock when the light was last read, to run the watch between readings */
  let clock = { hours: 0, at: 0 };
  let flash = 0;
  let nextFlash = 4;

  return {
    signs: street.signs as Sign[],
    heightAt: city.heightAt,
    /** The vehicles near the camera, for the ear */
    traffic: city.traffic,
    doors: gallery.doors,
    gallery,
    /** Whether the kitchen is there to fetch coffee from */
    get kitchen() {
      return desk.kitchen;
    },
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
      size.tall = h;
      renderer.setPixelRatio(1);
      renderer.setSize(size.w, size.h, false);
      film.resize(size.w, size.h);
      camera.aspect = indoor.aspect = w / h;
    },
    /** What is under this point of the picture, in device coordinates (-1 to 1)? */
    pick(x: number, y: number): Thing | null {
      ray.setFromCamera(new THREE.Vector2(x, y), indoor);
      const hit = ray.intersectObjects(solid, false)[0];
      const what = hit ? kinds.get(hit.object) ?? null : "window";
      if (what && what !== "window") return what;
      let nearest = 18;
      let found: Thing | null = what;
      for (const { mesh, points } of dots)
        for (const point of points) {
          dot.copy(point).applyMatrix4(mesh.matrixWorld);
          // (but not through something standing in front of it)
          if (hit && dot.distanceTo(indoor.position) > hit.distance + 0.25) continue;
          dot.project(indoor);
          const off = Math.hypot((dot.x - x) * indoor.aspect, dot.y - y) * (size.tall / 2);
          if (dot.z < 1 && off < nearest) {
            nearest = off;
            found = kinds.get(mesh)!;
          }
        }
      return found;
    },
    /** Where something on the desk is in the picture: its edges, 0 to 1 from the left and from the top. */
    outline(kind: Exclude<Thing, "window">) {
      const edge = { x0: 1, y0: 1, x1: 0, y1: 0 };
      for (const o of desk.targets[kind]) {
        const points = (o as THREE.Mesh).geometry.getAttribute("position");
        // (a few hundred points of each part are plenty for this)
        for (let i = 0; i < points.count; i += Math.ceil(points.count / 400)) {
          onRoom.fromBufferAttribute(points, i);
          o.localToWorld(onRoom).project(indoor);
          if (onRoom.z > 1) continue; // behind you
          const x = clamp01((onRoom.x + 1) / 2);
          const y = clamp01((1 - onRoom.y) / 2);
          edge.x0 = Math.min(edge.x0, x);
          edge.x1 = Math.max(edge.x1, x);
          edge.y0 = Math.min(edge.y0, y);
          edge.y1 = Math.max(edge.y1, y);
        }
      }
      return edge;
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
      reflectNow();
      await warm(renderer, [{ scene: city.scene, camera, target: film.target }, { scene: desk.scene, camera: indoor, target: film.target }, ...film.jobs], stopped);
    },
    draw({ at, lean, lamp, puff, seconds, dt, dim, close, screen, coffee, holes }: Frame) {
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

      const home = inside(at);
      window_.copy(windowAt);
      const far = camera.position.distanceTo(window_);
      onRoom.copy(camera.position).applyMatrix4(toRoom);
      look.multiplyMatrices(toRoom, camera.matrixWorld).extractBasis(side, above, behind);
      frustum.setFromProjectionMatrix(look.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      const seen = far < 480 && frustum.intersectsSphere(sphere.set(window_, 3.5));
      // just outside and looking only outwards there is nothing of the tower in view but the open sash: still
      // the room's picture, or the frame would change in the middle of its way past the eye
      const tall = Math.tan(rad(camera.fov / 2));
      const outwards = -behind.z + Math.abs(side.z) * tall * camera.aspect + Math.abs(above.z) * tall < 0;
      const room = home || (seen && outwards && onRoom.z < wallAt && onRoom.z > wallAt - 4);
      // from further out the room is part of the city, seen through its window in the tower
      const visit = seen && !room;
      // there the near plane comes as close as the frame and the sash do, or they are cut open on the way past
      const near = visit ? clamp(clearance(onRoom, at.open) * 0.45, 0.02, 0.4) : 0.4;
      if (near !== camera.near) {
        camera.near = near;
        camera.updateProjectionMatrix();
      }
      const visiting = gallery.update(camera, dt);
      fall.update(camera, smoothstep(onRoom.z, wallAt - 2.5, wallAt + 0.1), weather.rain, weather.snow, size.h);
      if (gallery.seesStreet) city.update(seconds, dt, camera, focus);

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
        // the hands stay out of the sunbeam's picture, which is only drawn now and then
        if (hand) hand.group.visible = false;
        if (right) right.group.visible = false;
        if (feet) feet.group.visible = false;
        desk.setLight(light, lamp, screen);
        const act = (f: "hand" | "grab" | "sip" | "knob" | "carafe" | "take") => (home ? at[f] ?? 0 : 0);
        const phase = act("hand"), grab = act("grab"), sip = act("sip"), knob = act("knob"), pot = act("carafe"), take = act("take");
        const busy = (v: number) => v > 0 && v < 4;
        const step = smoothstep;
        // the hand turns the lever; once the window is open it stays turned until it shuts
        // (once the hand lets go, the lever is as the window is: turned while it is open, down when it is shut)
        const lever = phase >= 1 && phase <= 3 ? Math.max(step(phase, 1.05, 1.9), step(at.open, 0, 0.06)) : step(at.open, 0, 0.06);
        desk.setWindow(at.open, lever);
        desk.setChair(at.chair ?? 2);
        // the mug: up to the lips, tipped further for the sip itself, and down again
        const lift = sip < 1 || sip >= 3 ? 0 : sip < 1.65 ? step(sip, 1.05, 1.65) : sip < 2.45 ? 1 : 1 - step(sip, 2.45, 2.95);
        desk.setCoffee(coffee);
        desk.setKitchen(home ? at.door ?? 0 : 0, pot, home ? at.pour ?? 0 : 0);
        desk.setCup(home ? at.cupAt ?? 0 : 0, home ? at.carry ?? 0 : 0, lift, 26 + 16 * step(sip, 1.65, 2.1) * (1 - step(sip, 2.2, 2.45)), indoor);
        // the left hand: the window, the kitchen door, the carafe; the right: the chair, the mug
        if (hand) {
          const [what, work] = busy(phase) ? (["lever", phase] as const) : busy(knob) ? (["knob", knob] as const) : busy(pot) ? (["carafe", pot] as const) : ([null, 0] as const);
          if (what) desk.grip(what, gripAt, gripAlong);
          hand.set(work, what ? gripAt : null, gripAlong, indoor, what === "lever" ? "lever" : "grip");
        }
        if (right) {
          const [what, work] = busy(grab) ? (["chair", grab] as const) : busy(sip) ? (["cup", sip] as const) : busy(take) ? (["cup", take] as const) : ([null, 0] as const);
          if (what) desk.grip(what, gripAt, gripAlong);
          // (the chair's grip was made for a left hand; the right one, its mirror, lies the other way along it)
          if (what === "chair") gripAlong.negate();
          right.set(work, what ? gripAt : null, gripAlong, indoor, what === "chair" ? "hook" : "cup");
        }
        // standing and looking down far enough to see them, or coming down on them from the window
        const land = home ? at.land ?? 0 : 0;
        feet?.set(indoor, 0, home ? at.step ?? 0 : 0, land, home && (land < 0 || (indoor.position.y > 1.3 && at.tilt < -24)));
        desk.update(seconds, puff, (clock.hours + (performance.now() - clock.at) / 3.6e6) % 24);
      }
      film.marks.visible = room;
      film.cut(holes.map((h) => h && { ...h, corners: h.corners.map((c) => c.clone().applyMatrix4(toRoom)) }));
      renderer.setRenderTarget(film.target);
      renderer.clear();
      // three.js melts the samples of this picture together, its depth too, after every one of these: the last time is enough
      const { samples } = film.target;
      film.target.samples = room || visit ? 0 : samples;
      if (room) {
        gl.depthRange(0, 0.1);
        indoor.layers.set(0);
        renderer.render(desk.scene, indoor);
        gl.depthRange(0.1, 1);
      }
      gallery.draw(camera, visiting);
      if (gallery.seesStreet) renderer.render(city.scene, camera);
      if (visiting) gl.depthRange(0, 1);
      if (visit) {
        indoor.layers.set(0);
        renderer.render(desk.scene, indoor);
      }
      if (room || visit) {
        if (room) gl.depthRange(0, 0.1);
        indoor.layers.set(CLEAR);
        film.target.samples = samples;
        renderer.render(desk.scene, indoor);
        gl.depthRange(0, 1);
      }
      // only someone in the room looking out of its window has the city out of focus; it clears on the way to the window
      const sitting = smoothstep(onRoom.z, wallAt + 0.02, wallAt + 0.42) * smoothstep(-Math.hypot(onRoom.x, onRoom.y - 1.2, onRoom.z), -2.4, -1) * smoothstep(behind.z, 0.2, 0.75);
      // drops and frost on the pane are too small to see from further off
      const pane = room || visit ? 1 - smoothstep(far, 4, 9) : 0;
      film.finish({
        exposure: 1,
        key: mix(0.38 - 0.09 * smoothstep(weather.cloud, 0.5, 0.95), 0.1, night),
        // (the gallery is lit the same day and night: there the camera keeps its own exposure)
        give: mix(0.55, 0.3, night) * (1 - gallery.deep),
        seconds, dim,
        bloom: mix(mix(0.04, 0.1, night) + weather.fog * 0.06, 0.07, gallery.deep),
        rich: (1 - night) * (1 - weather.cloud * 0.6) * (1 - gallery.deep),
        city: camera,
        room: room || visit ? indoor : null,
        apart: room,
        soft: mix(0.2, 0.5, close) * sitting,
        focus: mix(0.95, 0.5, close),
        rain: Math.max(weather.rain, weather.snow * 0.12) * pane,
        frost: weather.rain < 0.05 ? clamp((-3 - weather.temp) / 12, 0, 1) * (1 - at.open) * pane : 0,
        paper: paper.setRGB(1, 0.7, 0.14).multiplyScalar(0.5 * (city.air.uAround.value[0].y + 0.02)),
        gleam: 0.4 * (1 - close),
        open: at.open,
        hollow: 1 - gallery.close,
      });
    },
    dispose() {
      street.dispose();
      hand?.dispose();
      feet?.dispose();
      right?.dispose();
      for (const id of BOARDS) boards[id].dispose();
      gallery.dispose();
      fall.dispose();
      desk.dispose();
      city.dispose();
      film.dispose();
      renderer.dispose();
    },
  };
}
export type Stage = Awaited<ReturnType<typeof createStage>>;
