import * as THREE from "three";
import { HOME, roomMatrix, TOWER } from "../tour";
import { AIR, type AirUniforms } from "./air";

/**
 * The tower the apartment is in: concrete, a window in every bay, a glass
 * lobby, plant on the roof. One window is left open: the real room is behind it.
 * Built in room metres (x across, y up from the room's floor, z towards the
 * back) and placed in the city by the room's matrix.
 */
const FRONT = 0, BACK = 1, LEFT = 2, RIGHT = 3, ROOF = 4, BOX = 5;

export function createHome(air: AirUniforms) {
  const T = TOWER;
  const top = T.floor * T.floors;
  const base = -HOME.up;
  const roofY = top + base;
  const P: number[] = [];
  const F: number[] = [];
  const S: number[] = [];
  const I: number[] = [];
  /** A quad from four corners (counter-clockwise seen from outside), with wall coordinates (u across, v up). */
  const quad = (c: number[][], uv: number[][], side: number) => {
    const o = P.length / 3;
    c.forEach((p, i) => {
      P.push(...p);
      F.push(...uv[i]);
      S.push(side);
    });
    I.push(o, o + 2, o + 1, o, o + 3, o + 2); // wound to face outwards
  };
  const zf = -T.front;
  const zb = -T.back;
  const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, side: number, walls: number[]) => {
    const v = (y: number) => y - base; // height above the street
    if (walls.includes(FRONT)) quad([[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0]], [[x0, v(y0)], [x1, v(y0)], [x1, v(y1)], [x0, v(y1)]], side === BOX ? BOX : FRONT);
    if (walls.includes(BACK)) quad([[x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1]], [[-x1, v(y0)], [-x0, v(y0)], [-x0, v(y1)], [-x1, v(y1)]], side === BOX ? BOX : BACK);
    if (walls.includes(LEFT)) quad([[x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1]], [[-z1, v(y0)], [-z0, v(y0)], [-z0, v(y1)], [-z1, v(y1)]], side === BOX ? BOX : LEFT);
    if (walls.includes(RIGHT)) quad([[x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0]], [[z0, v(y0)], [z1, v(y0)], [z1, v(y1)], [z0, v(y1)]], side === BOX ? BOX : RIGHT);
    if (walls.includes(ROOF)) quad([[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]], [[x0, -z0], [x1, -z0], [x1, -z1], [x0, -z1]], side === BOX ? BOX : ROOF);
  };
  box(T.left, T.right, base, roofY, zf, zb, 0, [FRONT, BACK, LEFT, RIGHT, ROOF]);
  // plant room and lift motor on the roof
  box(-7, 6, roofY, roofY + 4.6, -T.front + 7, -T.front + 17, BOX, [FRONT, BACK, LEFT, RIGHT, ROOF]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
  geometry.setAttribute("aF", new THREE.Float32BufferAttribute(F, 2));
  geometry.setAttribute("aSide", new THREE.Float32BufferAttribute(S, 1));
  geometry.setIndex(I);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();

  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air },
    vertexShader: /* glsl */ `
      in vec2 aF; in float aSide; out vec3 vW, vN; out vec2 vF; flat out float vSide;
      void main() { vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vF = aF; vSide = aSide; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      ${AIR}
      in vec3 vW, vN; in vec2 vF; flat in float vSide; out vec4 color;
      const float FLOOR = ${T.floor.toFixed(6)}, BAY = ${T.bay.toFixed(3)}, TOP = ${top.toFixed(3)};
      float box(float x, float a, float b, float w) { return clamp((min(x + w * .5, b) - max(x - w * .5, a)) / w, 0., 1.); }
      void main() {
        vec3 n = normalize(vN), view = normalize(vW - cameraPosition); float far = distance(vW, cameraPosition);
        float side = vSide, u = vF.x, v = vF.y; vec2 px = max(fwidth(vF), vec2(1e-4));
        float seen = skySeen(vW + n * 5.), lit, grain = noise2(vF * vec2(1.3, .9)) * .6 + noise2(vF * 7.) * .4;
        vec3 concrete = vec3(.58, .565, .54) * (.86 + .22 * grain) * (1. - .16 * smoothstep(.55, .9, noise2(vec2(u * .8, v * .05))));
        vec3 c;
        if (side > 3.5) {
          // roof and plant room: gravel and painted metal
          vec3 a = side > 4.5 ? vec3(.44, .45, .45) * (1. - .25 * step(.5, fract(v * 2.5)) * step(abs(n.y), .5)) : vec3(.33, .32, .30) * (.8 + .3 * noise2(vF * 3.));
          c = snowed(a, vW, n, 1.) * daylight(vW, n, seen, lit);
        } else {
          // bays line up with the room's own window on the front
          float mid = side < .5 ? ${T.mid.toFixed(3)} : side < 1.5 ? -${T.mid.toFixed(3)} : (side < 2.5 ? -1. : 1.) * ${((T.front + T.back) / 2).toFixed(3)};
          float cu = (u - mid) / BAY + .5, k = floor(cu), fu = fract(cu) * BAY, level = floor(v / FLOOR), fv = v - level * FLOOR;
          bool lobby = level < 2.;
          float wx0 = lobby ? .15 : .40, wx1 = lobby ? BAY - .15 : 3.0, wy0 = lobby ? .25 - FLOOR * level : .80, wy1 = lobby ? FLOOR * 2. - .35 - FLOOR * level : 2.36;
          bool parapet = v > TOP - 1.1;
          float hole = (side < .5 && k == 0. && level == 30. && fu > .40 && fu < 3.0 && fv > .80 && fv < 2.36) ? 1. : 0.;
          if (hole > .5) discard;
          float win = parapet ? 0. : box(fu, wx0, wx1, px.x) * box(fv, wy0, wy1, px.y);
          // slab edges, panel joints and the shadow under each sill
          vec3 wall = concrete * (1. - .10 * box(fv, 0., .24, px.y) - .18 * box(fu, BAY - .03, BAY + .03, px.x) - .25 * box(fv, wy0 - .12, wy0, px.y) * box(fu, wx0, wx1, px.x) * (lobby ? 0. : 1.));
          wall = snowed(wall, vW, n, .6);
          vec3 light = daylight(vW, n, seen, lit);
          c = wall * light;
          if (win > 0.) {
            float h = hash2(vec2(k + side * 31., level)), fx = fu - wx0, fy = fv - wy0, ww = wx1 - wx0, wh = wy1 - wy0;
            float frame = 1. - box(fx, .055, ww - .055, px.x) * box(fy, .055, wh - .055, px.y);
            frame = max(frame, lobby ? box(fract(fx / 1.6) * 1.6, 0., .06, px.x) : box(fx, 1.65, 1.71, px.x));
            float f = .04 + .96 * pow(1. - max(dot(-view, n), 0.), 5.);
            vec3 mirror = softSky(reflect(view, n)) * (.35 + .65 * seen);
            // rooms behind: dark by day, some lit at night, curtains here and there
            float home = step(h, mix(.55, .22, uLate)) * uLamps, curtain = step(.55, hash1(h * 17.));
            vec3 tone = mix(vec3(1., .72, .45), vec3(1., .88, .70), hash1(h * 29.));
            vec3 room = mix(vec3(.025, .022, .02) * (light * .4 + .02), tone * (.55 + .9 * hash1(h * 7.)) * (curtain > .5 ? .6 : 1.), home);
            // blinds, pulled down to different heights
            float down = step(.45, hash1(h * 13.)) * hash1(h * 41.) * .9, blind = step(wh * (1. - down), fy) * (1. - frame);
            room = mix(room, vec3(.66, .62, .55) * (light * .55 + tone * home * 1.4) * (.85 + .15 * step(.5, fract(fy * 14.))), blind * (lobby ? 0. : 1.));
            if (lobby) room = mix(vec3(.05) * light * .5, vec3(1., .86, .66) * 1.2, max(uLamps, .25)) * (.6 + .4 * noise2(vec2(fx * .6, fy * .8)));
            vec3 glass = room * (1. - f) + mirror * mix(f, 1., .18) + uSunLight * lit * pow(max(dot(reflect(view, n), uSun), 0.), 600.) * 18.;
            vec3 frameC = vec3(.035, .036, .04) * light;
            c = mix(c, mix(glass, frameC, frame), win);
          }
        }
        color = vec4(haze(c, vW), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(roomMatrix);
  const shape = new THREE.ShaderMaterial({ vertexShader: "void main() { gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.); }", fragmentShader: "void main() { gl_FragColor = vec4(1.); }" });
  const caster = new THREE.Mesh(geometry, shape);
  caster.matrixAutoUpdate = false;
  caster.matrix.copy(roomMatrix);
  for (const m of [mesh, caster]) m.updateMatrixWorld(true);
  return { mesh, caster, top: top, dispose: () => [geometry, material, shape].forEach((x) => x.dispose()) };
}
