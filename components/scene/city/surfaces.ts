import * as THREE from "three";

/**
 * Brick, stone, concrete, metal and roofing, drawn by the graphics card when
 * the page opens. Every picture repeats and covers SURFACE metres. Red and
 * green lean the surface, blue is how light it is (half is average), alpha is
 * how deep it lies: 1 on the face, 0 in a joint.
 */
export const SURFACE = 2.4;
export const BRICK = 0;
export const STONE = 1;
export const CONCRETE = 2;
export const PANEL = 3;
export const GRAVEL = 4;
export const TAR = 5;
export const PAVERS = 6;
const LAYERS = 7;

const shader = /* glsl */ `
  in vec2 v; out vec4 color; uniform int layer; uniform float px;
  vec2 wrap(vec2 p, float n) { return mod(p, n); }
  float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  vec2 h2(vec2 p) { return vec2(h1(p + 17.3), h1(p + 71.9)); }
  float noise(vec2 p, float n) { p *= n; vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
    return mix(mix(h1(wrap(i, n)), h1(wrap(i + vec2(1, 0), n)), f.x), mix(h1(wrap(i + vec2(0, 1), n)), h1(wrap(i + vec2(1, 1), n)), f.x), f.y); }
  float fbm(vec2 p, float n) { return noise(p, n) * .5 + noise(p + .3, n * 2.) * .25 + noise(p + .7, n * 4.) * .14 + noise(p + .1, n * 8.) * .11; }
  /** Distance to the nearest of scattered points, and which one */
  vec2 stones(vec2 p, float n) { p *= n; vec2 i = floor(p); float best = 9., id = 0.; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 c = i + vec2(x, y); vec2 o = h2(wrap(c, n)); float d = length(c + o - p); if (d < best) { best = d; id = h1(wrap(c, n) + 5.); } } return vec2(best, id); }
  float edge(vec2 f, vec2 size, float joint, float soft) { vec2 d = min(f, 1. - f) * size; return smoothstep(joint, joint + soft, min(d.x, d.y)); }

  /** x: height, y: lightness */
  vec2 at(vec2 p) {
    if (layer == ${BRICK}) {
      vec2 n = vec2(10., 32.); vec2 q = p * n; q.x += mod(floor(q.y), 2.) * .5; vec2 i = wrap(floor(q), 1e4); i = vec2(mod(i.x, n.x), mod(i.y, n.y)); vec2 f = fract(q);
      float a = h1(i), worn = fbm(p, 40.); f += (vec2(noise(p, 60.), noise(p + .5, 60.)) - .5) * vec2(.02, .06); float face = edge(f, vec2(.24, .075), .0045, .004);
      float l = .36 + .28 * a + (worn - .5) * .34 + (h1(i + 9.) > .93 ? -.17 : 0.); return vec2(face * (.75 + .25 * a) + worn * .16, mix(.60 + (worn - .5) * .2, l, face));
    }
    if (layer == ${STONE}) {
      vec2 n = vec2(3., 6.); vec2 q = p * n; q.x += mod(floor(q.y), 2.) * .5; vec2 i = floor(q); i = vec2(mod(i.x, n.x), mod(i.y, n.y)); float face = edge(fract(q), vec2(.8, .4), .005, .006); float a = h1(i), g = fbm(p + a, 12.), fine = fbm(p, 70.);
      return vec2(face * .8 + fine * .12, mix(.34, .42 + .12 * a + (g - .5) * .22 + (fine - .5) * .16, face));
    }
    if (layer == ${CONCRETE}) {
      float g = fbm(p, 5.), fine = fbm(p, 80.); vec2 s = stones(p, 46.); float hole = smoothstep(.10, .04, s.x) * step(.72, s.y);
      return vec2(.6 + fine * .16 - hole * .5, .5 + (g - .5) * .30 + (fine - .5) * .16 - hole * .16);
    }
    if (layer == ${PANEL}) { float fine = noise(p, 160.), g = fbm(p, 4.); return vec2(.5 + fine * .05, .5 + (g - .5) * .12 + (fine - .5) * .04); }
    if (layer == ${GRAVEL}) {
      vec2 a = stones(p, 90.), b = stones(p + .37, 150.); float g = fbm(p, 4.); float big = smoothstep(.55, .1, a.x), small_ = smoothstep(.55, .1, b.x);
      return vec2(max(big, small_ * .6), .28 + .34 * a.y * big + .20 * b.y * small_ + (g - .5) * .26);
    }
    if (layer == ${TAR}) {
      float row = fract(p.y * 2.4), g = fbm(p, 3.), fine = fbm(p, 110.); float lap = smoothstep(.0, .012, row) * smoothstep(1., .985, row); vec2 c = floor(p * vec2(2., 3.)); float patch_ = step(.8, h1(c + 3.));
      return vec2(lap * .5 + fine * .25, .46 + (g - .5) * .44 + (fine - .5) * .22 - (1. - lap) * .16 - patch_ * .10);
    }
    vec2 q = p * 4.; vec2 i = mod(floor(q), 4.); float face = edge(fract(q), vec2(.6), .005, .006), g = fbm(p, 9.), fine = fbm(p, 90.); return vec2(face * .8 + fine * .1, mix(.28, .42 + .16 * h1(i) + (g - .5) * .26 + (fine - .5) * .14, face));
  }
  void main() {
    vec2 c = at(v); float e = px; float x = at(v + vec2(e, 0.)).x - at(v - vec2(e, 0.)).x, y = at(v + vec2(0., e)).x - at(v - vec2(0., e)).x;
    float deep = layer == ${BRICK} ? 2.1 : layer == ${GRAVEL} ? 2.4 : 1.5; vec2 n = clamp(-vec2(x, y) * deep, -1., 1.);
    color = vec4(n * .5 + .5, clamp(c.y, 0., 1.), clamp(c.x, 0., 1.));
  }
`;

export function createSurfaces(renderer: THREE.WebGLRenderer, small: boolean) {
  const size = small ? 512 : 1024;
  const target = new THREE.WebGLArrayRenderTarget(size, size, LAYERS);
  const t = target.texture;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(small ? 4 : 8, renderer.capabilities.getMaxAnisotropy());
  const uniforms = { layer: { value: 0 }, px: { value: 1 / 1024 } };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, uniforms, depthTest: false, depthWrite: false,
    vertexShader: "out vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: shader,
  });
  const plane = new THREE.PlaneGeometry(2, 2);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(plane, material));
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const old = renderer.getRenderTarget();
  const gl = renderer.getContext() as WebGL2RenderingContext;
  // left over from the last picture that was loaded, and not allowed for a stack of them
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
  for (let i = 0; i < LAYERS; i++) {
    uniforms.layer.value = i;
    renderer.setRenderTarget(target, i);
    renderer.render(scene, camera);
  }
  renderer.setRenderTarget(old);
  // smaller copies for the distance, once all layers are there
  const handle = (renderer.properties.get(t) as { __webglTexture: WebGLTexture }).__webglTexture;
  renderer.state.activeTexture(gl.TEXTURE0);
  renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, handle);
  gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  renderer.state.unbindTexture();
  plane.dispose();
  material.dispose();
  return { texture: t, dispose: () => target.dispose() };
}
