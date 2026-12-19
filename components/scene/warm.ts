import * as THREE from "three";

/** A scene to prepare, and where it will be drawn. */
export type Job = { scene: THREE.Scene; camera: THREE.Camera; target: THREE.WebGLRenderTarget | null };

/** Let the browser draw a frame. A message is never held back the way a timer is in a hidden tab. */
const breathe = () =>
  new Promise<void>((done) => {
    const c = new MessageChannel();
    c.port1.onmessage = () => done();
    c.port2.postMessage(0);
  });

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
      const material = (o as THREE.Mesh).material as THREE.ShaderMaterial;
      // one of each kind is enough
      const m = material as unknown as THREE.MeshPhysicalMaterial;
      const kind = material.isShaderMaterial
        ? `${material.vertexShader}${material.fragmentShader}`
        : [
            m.type, m.customProgramCacheKey(), (o as THREE.SkinnedMesh).isSkinnedMesh, m.vertexColors, m.side, m.transparent, m.alphaTest > 0,
            !!m.map, !!m.normalMap, !!m.alphaMap, !!m.roughnessMap, !!m.metalnessMap, !!m.emissiveMap, !!m.sheenColorMap, m.sheen > 0, m.clearcoat > 0, m.transmission > 0,
          ].join(":");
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
