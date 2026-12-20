import * as THREE from "three";
import { createBillboard, hangSigns, type Sign, type SignInput } from "./boards";
import { createCity } from "./city";
import { airUniforms } from "./city/air";
import { createFall } from "./city/fall";
import { createDesk, deskInfo, HELD } from "./desk";
import { createFilm, type Hole } from "./film";
import { createFeet, type Feet } from "./feet";
import { ahead, FEET, GALLERY, HANDS, lighten, sparing, STREET } from "./files";
import { createGallery } from "./gallery";
import { createHand, fetchHands, type Hand } from "./hand";
import { createPictures } from "./pictures";
import type { Light } from "./sky/light";
import { breathe, createTurns, link, linked, prove, warm, type Place } from "./warm";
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

/** Where the picture begins, so that a phone can make that ready first: what is looked at, and on what shape of screen */
export type Start = { at: Moment; desk: Moment; w: number; h: number; light: Light };

/**
 * On a laptop everything is there before the first picture. On a phone that would take a quarter of a minute, so
 * there it comes in the order it is seen: what the first picture shows; then the rest of what lies round the desk
 * and outside the window (`outing`); then the visitor's hands, the room behind the chair, feet, the kitchen, and
 * the gallery. Each is made ready off to the side (warm.ts) and only put in its place once it can be drawn
 * without a moment's thought, and while nobody is looking there.
 */
export async function createStage(
  canvas: HTMLCanvasElement,
  { small, projects, font, start }: { small: boolean; projects: SignInput[]; font: string; start: Start }
) {
  lighten(small);
  // (see-through where a page lies under it: see film.ts)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true, depth: false, powerPreference: "high-performance" });
  renderer.autoClear = false;
  renderer.setClearColor(0x000000, 1);
  const { turn, live } = createTurns();
  const pictures = createPictures(renderer, turn);
  const camera = new THREE.PerspectiveCamera(50, 1, 0.4, 14000);
  const indoor = new THREE.PerspectiveCamera(50, 1, 0.02, 40);
  const toRoom = roomMatrix.clone().invert();

  const info = await deskInfo();
  const { window: hole, wall: wallAt, mullion } = info;
  const film = createFilm(renderer, small || window.devicePixelRatio >= 1.5 ? 2 : 4, {
    z: wallAt - 0.19, x0: hole.x0 + 0.045, x1: hole.x1 - 0.09, y0: hole.z0 + 0.05, y1: hole.z1 - 0.05, mullion,
  }, small);
  const inCity: Place = { camera, target: film.target };
  /** The shaders for these scenes, while the files for the next are still on their way */
  const linking: Promise<unknown>[] = [];
  const linkAll = (scenes: (Place & { scene: THREE.Scene })[]) => {
    if (small) for (const { scene, ...place } of scenes) linking.push(link(renderer, turn, scene.children, place));
  };
  linkAll(film.jobs);
  const air = airUniforms();
  const [city, desk] = await Promise.all([
    createCity(renderer, { small, air, pictures, turn, fonts: [font, "Georgia, serif", "'Arial Narrow', Impact, sans-serif", "Helvetica, Arial, sans-serif", "'Brush Script MT', cursive"] }).then((made) => {
      linkAll([...made.jobs, { scene: made.scene, ...inCity }]);
      return made;
    }),
    createDesk(renderer, info, air, small, pictures, turn),
  ]);

  const boards = {} as Record<BoardId, ReturnType<typeof createBillboard>>;
  for (const id of BOARDS) {
    boards[id] = createBillboard(city.air, ...SHEET[id], small);
  }
  // (painting a sign is slow work on a phone: one at a time, and once the picture is there)
  const unpainted: (() => void)[] = [];
  const street = hangSigns(city.air, projects, font, small, small ? (paint) => void unpainted.push(paint) : undefined);
  // a street door for every project, and the gallery behind the one being visited
  const gallery = createGallery(renderer, city.air, film.target, { projects, font, small, pictures, turn });
  const fall = createFall(city.air, small);
  /** Too far away, too small or round the corner, seen from the desk */
  const outside = [...BOARDS.map((id) => boards[id].group), street.group, gallery.street, ...city.later];
  // (rain and snow are seen from the desk too, when there are any)
  const { rain, snow } = start.light.now.weather;
  if (small && rain < 0.01 && snow < 0.01) outside.push(fall.group);
  else city.scene.add(fall.group);
  if (!small) city.scene.add(...outside);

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
  let hand: Hand | null = null;
  let right: Hand | null = null;
  let feet: Feet | null = null;
  const fetchBoth = () =>
    fetchHands(pictures, knit ? `desk/${knit}` : null, turn)
      .then(async (made) => [await turn(() => createHand(made, false, desk.sun), true), await turn(() => createHand(made, true, desk.sun), true)] as const)
      .catch((error) => {
        console.error("The hand could not be made:", error);
        return [null, null] as const;
      });
  const fetchFeet = () =>
    createFeet(turn).catch((error) => {
      console.error("The feet could not be made:", error);
      return null;
    });
  if (!small) {
    [[hand, right], feet] = await Promise.all([fetchBoth(), fetchFeet(), desk.lit, desk.dressed([desk.scene])]);
    if (hand) desk.scene.add(hand.group);
    if (right) desk.scene.add(right.group);
    if (feet) desk.scene.add(feet.group);
  }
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
  if (!small)
    desk.furnish().then(async (room) => {
      prepare(room, "room");
      // and the kitchen behind it, which only a trip for coffee needs: later still, and quietly if it is not there
      if (room) prepare(await desk.equip(), "kitchen");
    });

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
  const one = new Uint8Array(4);

  /* ---------------------------------------------- on a phone, one thing after another */
  const atHome: Place = { camera: indoor, target: film.target, like: desk.scene };
  /** Things on the desk that cannot be drawn yet, and the layer each belongs on */
  let held: { mesh: THREE.Mesh; mask: number }[] = [];
  const shown: THREE.Object3D[] = [];
  /** Whether the visitor can see, and tap, the mug from the desk, wherever the page opened: then there will be trips to the kitchen */
  let pours = !small;
  if (small) {
    if (!desk.reflections()) desk.setLight(start.light, 0, new THREE.Color(0, 0, 0));
    // what shows from where the visitor sits (or stands, if the page opens somewhere else), with a little to spare
    const viewFrom = (at: Moment) => {
      const eye = new THREE.PerspectiveCamera(at.fov, (start.w / start.h) * 1.06, 0.02, 40);
      aim(eye, { ...at, fov: at.fov + 3 }, { x: 0, y: 0 });
      return new THREE.Frustum().setFromProjectionMatrix(eye.projectionMatrix.multiply(eye.matrixWorld.premultiply(toRoom).invert()));
    };
    const sees = viewFrom(start.at);
    const box = new THREE.Box3();
    desk.scene.updateMatrixWorld();
    desk.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      // (film.ts's marks are drawn over the whole picture)
      if (o.parent === film.marks || (inside(start.at) && sees.intersectsBox(box.copy(o.geometry.boundingBox!).applyMatrix4(o.matrixWorld)))) return void shown.push(o);
      held.push({ mesh: o, mask: o.layers.mask });
      o.layers.mask = o.layers.mask === 1 ? 1 << HELD : 0;
    });
    const seated = viewFrom(start.desk);
    pours = desk.targets.mug.some((o) => seated.intersectsBox(box.copy((o as THREE.Mesh).geometry.boundingBox!).applyMatrix4(o.matrixWorld)));
    linking.push(link(renderer, turn, shown, atHome));
  }
  /** Somewhere else than at the desk, the street must be there from the start */
  const atDesk = inside(start.at);

  /** A visitor who asked for less data: nothing is fetched for them before it is wanted */
  const saving = sparing();

  const quietly = (what: string, work: () => Promise<unknown>) =>
    work().catch((error) => console.error(`${what} could not be made ready:`, error));
  /** Everything about these things done that takes time, so that drawing them does not */
  const makeReady = async (things: THREE.Object3D[], place: Place) => {
    await link(renderer, turn, things, place);
    await linked(renderer, 4000);
    await prove(renderer, turn, things, place);
  };
  /** What waits for a moment when nobody would see it come: asked before each frame, with how things stand in it */
  type Now = { at: Moment; home: boolean; seated: boolean; looking: boolean };
  let joining: { when: (now: Now) => boolean; join: () => void }[] = [];
  const atAQuietMoment = (when: (now: Now) => boolean) => new Promise<void>((join) => joining.push({ when, join }));
  const idle = ({ at }: Now) => (["hand", "grab", "sip", "knob", "carafe", "take"] as const).every((f) => !((at[f] ?? 0) > 0.3 && at[f]! < 4));
  /** For part of the room: made ready, and then nobody looking at where it goes. From the chair it is all behind you. */
  const unseen = async (part: THREE.Object3D) => {
    await makeReady([part], atHome);
    await atAQuietMoment(({ home, seated, looking }) => (home ? seated : !looking));
  };

  /** The rest of what lies on the desk, and all there is to see on the way out and outside */
  const beside = async () => {
    const things = held.map((h) => h.mesh);
    await link(renderer, turn, things, atHome);
    await linked(renderer, 4000);
    // (one whose pictures never came is left out: nobody will miss a plant, but a white one they would see)
    const all = held;
    held = [];
    const done = await Promise.allSettled(
      all.map(async ({ mesh, mask }) => {
        await desk.dressed([mesh]);
        await prove(renderer, turn, [mesh], atHome);
        mesh.layers.mask = mask;
      })
    );
    for (const d of done) if (d.status === "rejected") throw d.reason;
  };
  const around = async () => {
    for (const paint of unpainted) await turn(paint, true);
    await makeReady(outside, inCity);
    city.scene.add(...outside);
  };
  const people = () =>
    city.enliven(async (parts, casters) => {
      await makeReady([parts], inCity);
      const { camera, target } = city.jobs[city.jobs.length - 1];
      await makeReady([casters], { camera, target });
    });
  let street_: Promise<unknown> | null = null;
  const toTheStreet = () => (street_ ??= Promise.all([quietly("The street", around), quietly("The people", people)]));
  /** Whether there is a room to come home to: until then the way there ends at the desk at once */
  let homely = !small;
  /** Once there are hands (or there never will be) */
  let handed: () => void = () => undefined;
  const withHands = new Promise<void>((done) => (handed = done));
  const settle = async () => {
    // (not before they get up)
    if (saving) await atAQuietMoment(({ home, at }) => !home || (at.chair ?? 2) > 0.02);
    // (the hands' files before the room's: they open the window, and the room is only seen on the way back)
    const hands = fetchBoth();
    await hands;
    const room = desk.furnish(unseen);
    await quietly("The hands", async () => {
      const made = await hands;
      if (!made[0]) return;
      await makeReady(made.map((h) => h!.group), atHome);
      await atAQuietMoment(idle);
      [hand, right] = made;
      desk.scene.add(made[0].group, made[1]!.group);
    });
    handed();
    const furnished = await room.catch(() => null);
    await quietly("The feet", async () => {
      const made = await fetchFeet();
      if (!made) return;
      await makeReady([made.group], atHome);
      await atAQuietMoment(({ home, seated }) => !home || seated);
      feet = made;
      desk.scene.add(made.group);
    });
    await quietly("The kitchen", () => desk.equip(unseen, !pours));
    // (to an empty room nobody goes the long way: run.ts)
    homely = !!furnished;
  };

  return {
    /**
     * After the first picture, everything else, in the order it may be wanted. `outing`: the visitor may get up and go
     * outside. `settled`: there is a whole home to come back to.
     */
    rest() {
      live(false);
      if (!small) return { outing: Promise.resolve(), settled: Promise.resolve() };
      const outing = Promise.all([quietly("The desk", beside), toTheStreet()]);
      const settled = outing.then(settle);
      // (and a hand to open the window with, if it is not long in coming: without one it opens by itself)
      const soon = saving || !atDesk ? null : () => Promise.race([withHands, new Promise((done) => setTimeout(done, 1500))]);
      return { outing: outing.then(soon), settled };
    },
    /** When there is nothing else to do: the room behind the projects' doors, as far as it can be had without building it */
    peek() {
      if (!small) return;
      void gallery.glimpse();
      if (!saving) ahead(GALLERY);
    },
    /** Everything there is to see outside, if it is wanted before its turn */
    street: () => toTheStreet(),
    /** Whether there is a whole home to come back to */
    get homely() {
      return homely;
    },
    /** In a moment when there is time for it */
    turn,
    signs: street.signs as Sign[],
    heightAt: city.heightAt,
    /** The vehicles near the camera, for the ear */
    get traffic() {
      return city.traffic;
    },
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
    /** `ratio`: dots for each dot of the page, to draw; `screen`: to show, where that is more (the film spreads them) */
    resize(w: number, h: number, ratio: number, screen = ratio) {
      size.w = Math.round(w * ratio);
      size.h = Math.round(h * ratio);
      size.tall = h;
      const wide = Math.round(w * screen);
      const tall = Math.round(h * screen);
      renderer.setPixelRatio(1);
      // (even the same size again would empty the canvas)
      if (canvas.width !== wide || canvas.height !== tall) renderer.setSize(wide, tall, false);
      film.resize(size.w, size.h, wide, w);
      // (at once: were its depth read before it is first drawn into, three.js would make that the old size, and nothing
      // could be drawn into the two together)
      renderer.initRenderTarget(film.target);
      camera.aspect = indoor.aspect = w / h;
    },
    /** Leave out what shows least, for a phone that is too slow: 0 nothing, to 3 */
    shed(level: number) {
      city.shed(level);
    },
    /** Wait for the graphics chip to be done with all it was given */
    wait() {
      const gl = renderer.getContext();
      renderer.setRenderTarget(null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, one);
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
    /** Whether the picture just drawn is really there: some of it at least is not clear through. Only right after it was drawn. */
    visible() {
      const gl = renderer.getContext();
      const dot = new Uint8Array(4);
      return [0.3, 0.5, 0.7].some((x) => {
        gl.readPixels(Math.floor(canvas.width * x), Math.floor(canvas.height * 0.8), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, dot);
        return dot[3] > 0;
      });
    },
    /** Have the graphics driver ready for everything; call once there is light and a size. */
    async warm(at: Moment, stopped: () => boolean) {
      aim(camera, at, { x: 0, y: 0 });
      if (small) {
        // what the first picture shows, and no more; it has been in the making since the first file was here
        await Promise.all(linking);
        await linked(renderer);
        for (const { scene, ...place } of [...city.jobs, ...film.jobs]) {
          if (stopped()) return;
          await prove(renderer, turn, scene.children, place);
        }
        city.update(0, 0, camera, focus);
        await prove(renderer, turn, city.scene.children, inCity);
        if (atDesk) await Promise.all([desk.lit, desk.dressed(shown)]);
        // (the line is free now: let the next things come, the hand that opens the window before all the others)
        ahead(saving ? STREET : [...HANDS, ...STREET, ...desk.files("room"), ...FEET, ...desk.files(pours ? "house" : "door")]);
        if (stopped()) return;
        if (light) desk.setLight(light, light.lamps > 0.45 ? 1 : 0, new THREE.Color(0, 0, 0));
        await prove(renderer, turn, shown, atHome);
        if (!atDesk) await toTheStreet();
        return;
      }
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
      const seated = home && (at.chair ?? 2) < 0.02;
      // (at the desk hardly anything moves: a frame that takes a little longer is no loss there)
      if (small) live(seated);
      if (joining.length) {
        // (from forty metres off a room behind its window is a few dots)
        const now: Now = { at, home, seated, looking: seen && far < 40 };
        const [go, stay] = [[] as typeof joining, [] as typeof joining];
        for (const j of joining) (j.when(now) ? go : stay).push(j);
        joining = stay;
        go.forEach((j) => j.join());
      }
      const visiting = gallery.update(camera, dt);
      // only someone in the room looking out of its window has the city out of focus; it clears on the way to the window
      const sitting = smoothstep(onRoom.z, wallAt + 0.02, wallAt + 0.42) * smoothstep(-Math.hypot(onRoom.x, onRoom.y - 1.2, onRoom.z), -2.4, -1) * smoothstep(behind.z, 0.2, 0.75);
      const soft = mix(0.2, 0.5, close) * sitting;
      // on a phone a blurred city is drawn at half the size, by itself, and hung behind the window (see film.ts)
      const apart = room && !visiting && gallery.seesStreet && film.blurred(soft) ? film.afar : null;
      fall.update(camera, smoothstep(onRoom.z, wallAt - 2.5, wallAt + 0.1), weather.rain, weather.snow, apart ? size.h / 2 : size.h);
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
      film.hang(!!apart);
      if (apart) {
        // only as much of it as the opening in the wall lets in
        let x0 = 0, y0 = 0, x1 = 1, y1 = 1;
        const ends = [[hole.x0, hole.z0], [hole.x1, hole.z0], [hole.x0, hole.z1], [hole.x1, hole.z1]].map(([x, y]) => dot.set(x, y, wallAt).applyMatrix4(indoor.matrixWorldInverse).z > -0.05 ? null : dot.applyMatrix4(indoor.projectionMatrix).toArray());
        if (ends.every(Boolean)) {
          [x0, x1] = [Math.min(...ends.map((e) => e![0])), Math.max(...ends.map((e) => e![0]))].map((v) => clamp01(v / 2 + 0.5));
          [y0, y1] = [Math.min(...ends.map((e) => e![1])), Math.max(...ends.map((e) => e![1]))].map((v) => clamp01(v / 2 + 0.5));
        }
        const left = Math.max(0, Math.floor(x0 * apart.width) - 3), low = Math.max(0, Math.floor(y0 * apart.height) - 3);
        apart.scissorTest = true;
        apart.scissor.set(left, low, Math.min(apart.width, Math.ceil(x1 * apart.width) + 3) - left, Math.min(apart.height, Math.ceil(y1 * apart.height) + 3) - low);
        renderer.setRenderTarget(apart);
        renderer.clear();
        renderer.render(city.scene, camera);
      }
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
      // (with the street still to come, the gallery's samples are not to be melted yet either)
      if (gallery.seesStreet) film.target.samples = 0;
      gallery.draw(camera, visiting);
      if (!room && !visit) film.target.samples = samples;
      if (gallery.seesStreet && !apart) renderer.render(city.scene, camera);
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
        soft,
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
