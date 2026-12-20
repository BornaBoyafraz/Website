import * as THREE from "three";
import { AIR, type AirUniforms } from "./air";
import type { Street } from "./buildings";
import { LAMP_GAP, TRACKS } from "./ground";

/** The wires that streetcars run under: one over each track, held up from side to side. */
export function createWires(streets: Street[], air: AirUniforms) {
  const ends: number[] = [];
  const line = (a: THREE.Vector3, b: THREE.Vector3, sag: number) => {
    const n = sag > 0 ? 4 : 1;
    const at = (k: number) => a.clone().lerp(b, k).setY(a.y + (b.y - a.y) * k - sag * 4 * k * (1 - k));
    for (let i = 0; i < n; i++) ends.push(...at(i / n).toArray(), ...at((i + 1) / n).toArray());
  };
  for (const s of streets) {
    if (!TRACKS.has(s.name)) continue;
    const from = s.a[s.ax];
    const length = s.b[s.ax] - from;
    const o = 1 - s.ax;
    const middle = (t: number) => {
      const k = (t - from) / length;
      return s.a[o] + (s.b[o] - s.a[o]) * k + s.bend * 4 * k * (1 - k);
    };
    const place = (t: number, lat: number, up: number) =>
      s.ax === 0 ? new THREE.Vector3(t, up, -(middle(t) + lat)) : new THREE.Vector3(middle(t) + lat, up, -t);
    for (let i = Math.ceil(from / LAMP_GAP); (i + 1.5) * LAMP_GAP < from + length; i++) {
      const t = (i + 0.5) * LAMP_GAP;
      for (const lat of [-1.75, 1.75]) line(place(t, lat, 5.75), place(t + LAMP_GAP, lat, 5.75), 0.06);
      line(place(t, -s.half - 0.5, 7), place(t, -1.75, 5.85), 0);
      line(place(t, -1.75, 5.85), place(t, 1.75, 5.85), 0);
      line(place(t, 1.75, 5.85), place(t, s.half + 0.5, 7), 0);
    }
  }
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const data = new THREE.InstancedInterleavedBuffer(new Float32Array(ends), 6);
  geometry.setAttribute("aFrom", new THREE.InterleavedBufferAttribute(data, 3, 0));
  geometry.setAttribute("aTo", new THREE.InterleavedBufferAttribute(data, 3, 3));
  geometry.instanceCount = ends.length / 6;
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    // thinner than a pixel from most places, so it is drawn a pixel wide and fainter
    vertexShader: /* glsl */ `
      in vec3 aFrom, aTo; out vec3 vW; out float vFade;
      void main() {
        vec3 p = mix(aFrom, aTo, position.x), to = p - cameraPosition; float d = length(to), px = d * .0011 / projectionMatrix[1][1] * 1.2, w = max(.011, px);
        vFade = min(1., .011 / w * 1.35) * smoothstep(420., 180., d); vW = p + normalize(cross(aTo - aFrom, to)) * position.y * w; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
        // (past where they fade out there is nothing to draw: most of the city's wires, most of the time)
        if (min(distance(aFrom, cameraPosition), distance(aTo, cameraPosition)) > 420.) gl_Position = vec4(2., 2., 2., 1.);
      }`,
    fragmentShader: /* glsl */ `${AIR} in vec3 vW; in float vFade; out vec4 color; void main() { if (vFade < .02) discard; color = vec4(haze(vec3(.012) * uAround[0] + .002, vW), vFade * .9); }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 20;
  return { mesh, dispose: () => (geometry.dispose(), material.dispose()) };
}
