import * as THREE from "three";
import { AIR, type AirUniforms } from "./air";

/** Rain and snow: a box of drops that goes where the viewer goes. */
export function createFall(air: AirUniforms, small: boolean) {
  const count = small ? 2600 : 7000;
  const seeds = new Float32Array(count * 4);
  for (let i = 0; i < seeds.length; i++) seeds[i] = Math.random();
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  geometry.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seeds, 4));
  const make = (snow: boolean) => {
    const uniforms = { ...air, uMiddle: { value: new THREE.Vector3() }, uAmount: { value: 0 }, uPixel: { value: 0.001 } };
    const material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      uniforms,
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        in vec4 aSeed; uniform vec3 uMiddle; uniform float uTime, uAmount, uPixel; uniform vec2 uWind; uniform vec4 uWayIn; out vec2 v; out float vFade; out vec3 vW;
        const vec3 BOX = vec3(${snow ? "34., 22., 34." : "46., 30., 46."});
        void main() {
          if (aSeed.w > uAmount) { gl_Position = vec4(0., 0., 2., 1.); return; }
          ${
            snow
              ? `float fall = 1.0 + aSeed.x * .7; vec3 p = aSeed.xyz * BOX; float t = uTime + aSeed.w * 90.;
                 p.y -= uTime * fall; p.xz += uWind * uTime * 1.6 + vec2(sin(t * (.6 + aSeed.y) + aSeed.z * 40.), cos(t * (.5 + aSeed.z) + aSeed.x * 40.)) * .55;`
              : `float fall = 8.2 + aSeed.x * 2.6; vec3 p = aSeed.xyz * BOX; p.y -= uTime * fall; p.xz += uWind * uTime * 2.4;`
          }
          p = mod(p - uMiddle + BOX * .5, BOX) - BOX * .5 + uMiddle;
          // it does not rain in the building being visited
          vec2 q = p.xz - uWayIn.xy; float deep = dot(q, uWayIn.zw); if (deep > -.5 && deep < 12.6 && abs(dot(q, vec2(-uWayIn.w, uWayIn.z))) < 4.6 && p.y < 4.4) { gl_Position = vec4(0., 0., 2., 1.); return; }
          vec3 to = p - cameraPosition; float d = length(to);
          vFade = smoothstep(BOX.x * .5, BOX.x * .3, length(p - uMiddle)) * smoothstep(.6, 2.2, d); v = position.xy;
          ${
            snow
              ? `vec3 x = normalize(cross(to, vec3(0., 1., 0.))), y = normalize(cross(x, to)); float r = max(.011 + .014 * aSeed.y, d * uPixel * .9); vFade *= min(1., (.011 + .014 * aSeed.y) / r * 1.3); vW = p + x * position.x * r + y * (position.y * 2. - 1.) * r;`
              : `vec3 along = normalize(vec3(uWind.x * 2.4, -fall, uWind.y * 2.4)); vec3 side = normalize(cross(along, to)); float w = max(.0028, d * uPixel * .55); vFade *= min(1., .0075 / w); vW = p + side * position.x * w - along * position.y * (.22 + .22 * aSeed.y);`
          }
          gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
        }`,
      fragmentShader: /* glsl */ `
        ${AIR}
        in vec2 v; in float vFade; in vec3 vW; out vec4 color;
        void main() {
          vec3 light = uAround[0] * 1.2 + uAround[2] * .5 + uSunLight * .25 + vec3(1., .68, .40) * uLamps * .34 * exp(-max(vW.y - 5., 0.) / 9.);
          ${
            snow
              ? "float a = smoothstep(1., .35, length(vec2(v.x, v.y * 2. - 1.))) * .92; color = vec4(light * .95, a * vFade);"
              : "float a = (1. - v.x * v.x) * smoothstep(0., .25, v.y) * smoothstep(1., .6, v.y) * .34; color = vec4(light * 1.25 + .012, a * vFade);"
          }
        }`,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 30;
    mesh.visible = false;
    return { mesh, material, uniforms };
  };
  const rain = make(false);
  const snow = make(true);
  const group = new THREE.Group();
  group.add(rain.mesh, snow.mesh);
  const ahead = new THREE.Vector3();
  return {
    group,
    /** `indoors` 1 at the desk to 0 out in the air */
    update(camera: THREE.PerspectiveCamera, indoors: number, rainy: number, snowy: number, height: number) {
      rain.mesh.visible = rainy > 0.01;
      snow.mesh.visible = snowy > 0.01;
      camera.getWorldDirection(ahead).setY(ahead.y * 0.5).normalize();
      for (const [f, amount, reach] of [[rain, rainy, 23], [snow, snowy, 17]] as const) {
        // from the desk, it all falls on the other side of the glass
        f.uniforms.uMiddle.value.copy(camera.position).addScaledVector(ahead, THREE.MathUtils.lerp(reach * 0.45, reach + 1.2, indoors));
        f.uniforms.uAmount.value = Math.min(1, 0.12 + amount * 0.88);
        f.uniforms.uPixel.value = (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2))) / height;
      }
    },
    dispose: () => [geometry, rain.material, snow.material].forEach((x) => x.dispose()),
  };
}
