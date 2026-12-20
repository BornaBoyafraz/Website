import * as THREE from "three";

/** A scene to prepare, and where it will be drawn. */
export type Job = { scene: THREE.Scene; camera: THREE.Camera; target: THREE.WebGLRenderTarget | null };

/** Let the browser draw a frame. A message is never held back the way a timer is in a hidden tab. */
export const breathe = () =>
  new Promise<void>((done) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => done();
    c.port2.postMessage(0);
  });

/** What decides which shader a thing is drawn with: one of each kind is enough to have it ready */
function kindOf(o: THREE.Mesh) {
  const material = o.material as THREE.ShaderMaterial;
  if (material.isShaderMaterial) return `${material.vertexShader}${material.fragmentShader}`;
  const m = material as unknown as THREE.MeshPhysicalMaterial;
  return [
    m.type, m.customProgramCacheKey(), (o as THREE.SkinnedMesh).isSkinnedMesh, m.vertexColors, m.side, m.transparent, m.alphaTest > 0,
    !!m.map, !!m.normalMap, !!m.alphaMap, !!m.roughnessMap, !!m.metalnessMap, !!m.emissiveMap, !!m.sheenColorMap, m.sheen > 0, m.clearcoat > 0, m.transmission > 0,
  ].join(":");
}

/**
 * The first time a surface is drawn, the graphics driver has to translate its
 * shader, and that can take a while. All at once they get in each other's way
 * and freeze the page; so they go one after the other, while the still picture
 * is showing, with a pause for the browser in between.
 */
export async function warm(renderer: THREE.WebGLRenderer, jobs: Job[], stopped: () => boolean) {
  for (const { scene, camera, target } of jobs) {
    // nobody is looking: no need to be gentle, and a hidden tab would take its time over every pause
    if (document.hidden) {
      renderer.setRenderTarget(target);
      renderer.compile(scene, camera);
      renderer.setRenderTarget(null);
      continue;
    }
    const things: THREE.Object3D[] = [];
    scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.visible) things.push(o);
    });
    const layers = things.map((o) => o.layers.mask);
    const auto = renderer.autoClear;
    const viewport = target?.viewport.clone();
    const seen = new Set<string>();
    things.forEach((o) => (o.visible = false));
    for (const o of things) {
      if (stopped()) break;
      // one of each kind is enough
      const kind = kindOf(o as THREE.Mesh);
      if (seen.has(kind)) continue;
      seen.add(kind);
      o.visible = true;
      o.layers.enableAll();
      renderer.setRenderTarget(target);
      if (document.hidden) renderer.compile(o, camera, scene);
      else await renderer.compileAsync(o, camera, scene); // the whole scene would mean everything in it, hidden or not
      if (!stopped()) {
        // drawing a single point makes the driver finish the job
        renderer.autoClear = false;
        target?.viewport.set(0, 0, 1, 1);
        renderer.setRenderTarget(target);
        renderer.render(scene, camera);
        renderer.autoClear = auto;
      }
      if (viewport) target!.viewport.copy(viewport);
      renderer.setRenderTarget(null);
      o.visible = false;
      await breathe();
    }
    things.forEach((o, i) => {
      o.visible = true;
      o.layers.mask = layers[i];
    });
  }
}

/* ------------------------------------------------------------- a little at a time */

/** Do this when there is a moment for it. `heavy` work (a large picture for the card) gets a moment of its own. */
export type Turn = <T>(work: () => T, heavy?: boolean) => Promise<T>;

/**
 * Gives out moments for work, one after the other. While the still picture shows, as many as there are, with
 * the browser let in between them. Once the scene is live, a few thousandths of a second after each frame:
 * whatever else has to be made ready then, nobody sees it being done.
 */
export function createTurns() {
  const waiting: { run: () => void; heavy: boolean }[] = [];
  let live = false;
  /** Thousandths of a second for each frame */
  let share = 14;
  let busy = false;
  const frame = () =>
    new Promise<void>((done) => {
      // (a tab nobody looks at draws no frames)
      const late = setTimeout(done, 300);
      requestAnimationFrame(() => {
        clearTimeout(late);
        breathe().then(done);
      });
    });
  const go = async () => {
    busy = true;
    while (waiting.length) {
      await (live && !document.hidden ? frame() : breathe());
      const until = performance.now() + share;
      let first = true;
      while (waiting.length && performance.now() < until) {
        const { run, heavy } = waiting[0];
        if (heavy && !first && share < 5) break;
        waiting.shift();
        run();
        first = false;
        if (heavy && share < 5) break;
      }
    }
    busy = false;
  };
  const turn: Turn = (work, heavy = false) =>
    new Promise((done, fail) => {
      waiting.push({
        heavy,
        run: () => {
          try {
            done(work());
          } catch (error) {
            fail(error);
          }
        },
      });
      if (!busy) void go();
    });
  return {
    turn,
    /** The picture is live: from now on between its frames. `brisk` while it hardly moves and somebody waits for what is being made */
    live(brisk: boolean) {
      live = true;
      share = brisk ? 10 : 3;
    },
  };
}

/** Where things will be drawn: with which camera, into what, and in the light of which scene */
export type Place = { camera: THREE.Camera; target: THREE.WebGLRenderTarget | null; like?: THREE.Scene };

/** These things alone, lit as they will be among the others; they stay where they are */
function alone(things: THREE.Object3D[], like?: THREE.Scene) {
  const scene = new THREE.Scene();
  scene.environment = like?.environment ?? null;
  scene.matrixWorldAutoUpdate = false;
  scene.children = things;
  return scene;
}
const meshes = (root: THREE.Object3D) => {
  const out: THREE.Mesh[] = [];
  root.traverse((o) => o instanceof THREE.Mesh && out.push(o));
  return out;
};

/**
 * Gives the graphics driver the shaders these things need, a kind at a time, and does not wait: most drivers
 * translate them beside the page, while files are still on their way. (No compileAsync: it waits for ever when
 * a shader is shared with a thing it has not been asked about.)
 */
export async function link(renderer: THREE.WebGLRenderer, turn: Turn, things: THREE.Object3D[], { camera, target, like }: Place) {
  const seen = new Set<string>();
  for (const mesh of things.flatMap(meshes)) {
    const kind = kindOf(mesh);
    if (seen.has(kind)) continue;
    seen.add(kind);
    await turn(() => {
      const old = renderer.getRenderTarget();
      renderer.setRenderTarget(target);
      const scene = alone([mesh], like);
      renderer.compile(scene, camera);
      scene.children = [];
      renderer.setRenderTarget(old);
    });
  }
}

/** Once the driver has translated all it was given (or will not say) */
export async function linked(renderer: THREE.WebGLRenderer, most = 8000) {
  const programs = () => renderer.info.programs as unknown as { isReady(): boolean }[] | null;
  for (const until = performance.now() + most; performance.now() < until; ) {
    if (!programs()?.some((p) => !p.isReady())) return;
    await new Promise((done) => setTimeout(done, 10));
  }
}

/**
 * Draws each of these things once, into a single dot: so the driver finishes their shaders, and has their shapes,
 * before they are really to be seen.
 */
export async function prove(renderer: THREE.WebGLRenderer, turn: Turn, things: THREE.Object3D[], { camera, target, like }: Place) {
  const kinds = new Set<string>();
  const shapes = new Set<string>();
  for (const mesh of things.flatMap(meshes)) {
    const kind = kindOf(mesh);
    const known = kinds.has(kind);
    // (the same shape in the same stuff is no news)
    if (known && shapes.has(mesh.geometry.uuid)) continue;
    kinds.add(kind);
    shapes.add(mesh.geometry.uuid);
    await turn(() => {
      const { visible, frustumCulled } = mesh;
      const mask = mesh.layers.mask;
      const old = renderer.getRenderTarget();
      const auto = renderer.autoClear;
      const samples = target?.samples ?? 0;
      const viewport = target?.viewport.clone();
      mesh.visible = true;
      mesh.frustumCulled = false;
      mesh.layers.mask = camera.layers.mask;
      const scene = alone([mesh], like);
      const { children } = mesh;
      mesh.children = [];
      renderer.autoClear = false;
      target?.viewport.set(0, 0, 1, 1);
      renderer.setRenderTarget(target);
      // (its samples need not be melted together for one dot)
      if (target) target.samples = 0;
      try {
        renderer.render(scene, camera);
      } finally {
        if (target) target.samples = samples;
        if (viewport) target!.viewport.copy(viewport);
        renderer.setRenderTarget(old);
        renderer.autoClear = auto;
        mesh.children = children;
        scene.children = [];
        Object.assign(mesh, { visible, frustumCulled });
        mesh.layers.mask = mask;
      }
    }, !known);
  }
}
