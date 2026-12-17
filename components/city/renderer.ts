import {
  BUILDING_SLOTS,
  DEPTH,
  LAYER_DEPTH,
  PHOTO,
  plane,
  type Camera,
  type SkyState,
  type View,
} from "@/lib/city";
import type { NameArt } from "./signs";

const VERT = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;
uniform vec2 uRes; uniform float uPx;
uniform vec4 uPlane[3];            // cx, cy, scale, alpha
uniform vec4 uNamePlane; uniform vec4 uNameRect; uniform float uNameOn;
uniform sampler2D uFar, uMid, uFront, uLit, uData, uGlass, uCloud, uSigns, uLookup, uName;
uniform vec3 uTop, uMidSky, uLow, uHaze, uTint, uSunColor;
uniform float uHazeFar, uHazeMid, uGain, uNight, uLights, uSunAmt, uCloudAmt, uTime, uDim;
uniform vec2 uSun;
uniform float uLitOf[${BUILDING_SLOTS}];
uniform float uSignOf[${BUILDING_SLOTS}];

float hash(vec2 v){ return fract(sin(dot(v, vec2(12.9898,78.233)))*43758.5453); }

// Sample with a known footprint, so plane edges and mirrored seams stay clean.
vec4 tap(sampler2D t, vec2 uv, vec2 size, float scale){
  vec2 d = 1./(size*scale*uPx);
  return textureGrad(t, uv, vec2(d.x, 0.), vec2(0., d.y));
}

// Photo position of this pixel on a plane.
vec2 at(vec4 pl, vec2 px){ return (px - uRes*.5)/pl.z + pl.xy; }
// Reflect past the left and right edges so a wide view never runs out of city.
float wrapX(float x){ float m = mod(x, 3600.); return m > 1800. ? 3600. - m : m; }

vec3 skyColor(vec2 q){
  float g = clamp((690. - q.y)/950., 0., 1.);
  vec3 c = mix(uLow, uMidSky, smoothstep(0., .34, g));
  c = mix(c, uTop, smoothstep(.22, 1., g));
  vec2 cu = vec2(wrapX(q.x + uTime*2.2)/1800., (q.y + 300.)/940.);
  float cl = texture(uCloud, vec2(cu.x, clamp(cu.y, 0., 1.))).r - .5;
  float cl2 = texture(uCloud, vec2(wrapX(q.x*.6 + 900. - uTime*3.5)/1800., clamp(cu.y*.8, 0., 1.))).r - .5;
  vec3 tint = mix(vec3(1.), normalize(uLow + .001)*1.6, .45);
  c += (cl*.75 + cl2*.4) * uCloudAmt * .55 * tint * mix(.8, .55, uNight);
  float d = length((q - uSun)*vec2(1., 1.5));
  c += uSunColor * uSunAmt * (exp(-d/70.)*.55 + exp(-d/330.)*.42);
  return c;
}

// Relight one pixel of the photograph for the current time of day.
vec3 relight(vec3 photo, vec2 q, float layer, float scale, float haze, vec2 sunQ){
  vec2 uv = vec2(wrapX(q.x)/1800., q.y/1200.);
  float lit = 0., on = 0., own = 0.;
  if (uv.y > 0. && uv.y < 1.) {
    vec3 d = texture(uData, uv).rgb;
    float sameLayer = step(abs(d.b*255. - layer*80.), 30.);
    int id = int(d.g*25.5 + .5);
    own = uLitOf[clamp(id, 0, ${BUILDING_SLOTS - 1})];
    lit = tap(uLit, uv, vec2(1800., 1200.), scale).r * sameLayer;
    float thr = d.r*255./240.;
    float wander = .05*sin(uTime*.13 + thr*91.);
    float level = own > 1. ? 1.2 : uLights*1.12 + wander*step(.05, uLights);
    on = smoothstep(thr - .03, thr + .03, level) * min(own, 1.);
  }
  float glass = texture(uGlass, clamp(uv, 0., 1.)).r;
  vec3 off = mix(photo, vec3(.92, 1., 1.13)*glass*1.1, lit);
  // lamplight spilling around a window that is now switched off
  float spill = clamp((off.r - off.b - .07)*7., 0., 1.)*(1. - on);
  off = mix(off, vec3(.9, .97, 1.06)*min(dot(off, vec3(.3333)), glass*1.2 + .04), spill);
  vec3 day = (1. - exp(-off*2.7)) * uTint * uGain;
  vec3 dark = off * mix(vec3(1.), uTint, .5) * .92;
  vec3 c = mix(day, dark, uNight);
  float sunNear = exp(-length(sunQ - uSun)/420.) * uSunAmt;
  vec3 hz = mix(uHaze, uSunColor, sunNear*.5);
  c = mix(c, hz, clamp(haze + sunNear*haze*.9, 0., .9));
  vec3 lamp = photo * lit * on;
  c = c*(1. - lit*on*.85) + lamp*mix(.95, 1.1, uNight);
  if (own > 1.) c += photo*.10 + lamp*.35;
  return c;
}

// Below the rooftops each plane sinks into street-level mist.
vec3 mist(){ return mix(uHaze*.82, vec3(.16, .15, .2), uNight); }
vec3 street(vec3 c, float y, float from, float to){ return mix(c, mist(), smoothstep(from, to, y)); }

vec4 over(vec4 top, vec4 under){ return vec4(top.rgb + under.rgb*(1. - top.a), 1.); }

vec4 signAt(vec2 q, float layer, float scale){
  if (q.x < 0. || q.x > 1800. || q.y < 0. || q.y > 1200.) return vec4(0.);
  vec2 uv = q/vec2(1800., 1200.);
  vec3 k = texture(uLookup, uv).rgb;
  if (abs(k.r*255. - layer*80.) > 20.) return vec4(0.);
  float power = uSignOf[clamp(int(k.g*25.5 + .5), 0, ${BUILDING_SLOTS - 1})];
  float shown = clamp(power + 1., 0., 1.);      // below 0 the sign is hidden
  power = max(power, 0.);
  vec4 s = tap(uSigns, uv, vec2(1800., 1200.), scale);
  vec4 near = textureLod(uSigns, uv, 2.6), wide = textureLod(uSigns, uv, 4.3);
  vec3 day = s.rgb*mix(.92, .5, uNight);
  vec3 c = mix(day, mix(s.rgb, vec3(s.a), .1*step(.35, max(s.r, s.g))), min(power, 1.));
  vec3 glow = (near.rgb*.4 + wide.rgb*.8)*power*(.35 + .65*uNight);
  return vec4((c + glow*(1. - s.a*.92))*shown, s.a*shown);
}

void main(){
  vec2 px = vec2(gl_FragCoord.x, uRes.y*uPx - gl_FragCoord.y)/uPx;
  vec2 sunQ = (px - uRes*.5)/max(uPlane[0].z*.8, .2) + vec2(${PHOTO.cx}., ${PHOTO.cy}.) + (uPlane[0].xy - vec2(${PHOTO.cx}., ${PHOTO.cy}.))*.8;
  vec4 c = vec4(skyColor(sunQ), 1.);

  if (uNameOn > .001) {
    vec2 q = at(uNamePlane, px);
    vec2 uv = (q - uNameRect.xy)/(uNameRect.zw - uNameRect.xy);
    if (all(greaterThan(uv, vec2(0.))) && all(lessThan(uv, vec2(1.)))) {
      float a = tap(uName, uv, uNameRect.zw - uNameRect.xy, uNamePlane.z).r, gl = textureLod(uName, uv, 5.).r;
      vec3 col = mix(vec3(1.), vec3(1., .93, .78), uNight);
      float fog = smoothstep(.45, 1., uv.y)*(1. - uNight)*.22;
      c.rgb = mix(c.rgb, mix(col, uHaze, fog), a*uNameOn*mix(.96, .98, uNight));
      c.rgb += vec3(1., .8, .5)*gl*uNight*.22*uNameOn*(1. - a);
    }
  }

  vec2 q = at(uPlane[0], px);
  if (q.y > -300. && q.y < 988.) {
    vec4 t = tap(uFar, vec2(wrapX(q.x)/1800., (q.y + 300.)/1290.), vec2(1800., 1290.), uPlane[0].z);
    if (t.a > .003) c = over(vec4(street(relight(t.rgb, q, 1., uPlane[0].z, uHazeFar*(.75 + .5*smoothstep(300., 800., q.y)), sunQ), q.y, 890., 985.)*t.a, t.a), c);
  } else if (q.y >= 988.) c = vec4(mist(), 1.);
  c = over(signAt(q, 1., uPlane[0].z), c);

  q = at(uPlane[1], px);
  if (uPlane[1].w > .001 && q.y > 541. && q.y < 1300.) {
    vec4 t = tap(uMid, vec2(wrapX(q.x)/1800., (min(q.y, 1118.) - 540.)/580.), vec2(1800., 580.), uPlane[1].z);
    float a = t.a*uPlane[1].w;
    if (a > .003) c = over(vec4(street(relight(t.rgb, q, 2., uPlane[1].z, uHazeMid, sunQ), q.y, 1030., 1112.)*a, a), c);
  }
  c = over(signAt(q, 2., uPlane[1].z)*uPlane[1].w, c);

  q = at(uPlane[2], px);
  if (uPlane[2].w > .001 && q.y > 781.) {
    vec4 t = tap(uFront, vec2(wrapX(q.x)/1800., (min(q.y, 1199.) - 780.)/420.), vec2(1800., 420.), uPlane[2].z);
    float a = t.a*uPlane[2].w;
    if (a > .003) c = over(vec4(relight(t.rgb, q, 3., uPlane[2].z, 0., sunQ)*a, a), c);
  }
  c = over(signAt(q, 3., uPlane[2].z)*uPlane[2].w, c);

  vec3 o = c.rgb * (1. - uDim);
  float grain = hash(gl_FragCoord.xy + fract(uTime)*61.) - .5;
  o += grain*mix(.028, .04, uNight);
  outColor = vec4(o, 1.);
}`;

export type Frame = {
  camera: Camera;
  view: View;
  sky: SkyState;
  time: number;
  layerAlpha: [number, number, number];
  nameOn: number;
  dim: number;
  /** per building index: 0 dark, 1 normal, above 1 every window on */
  lit: Float32Array;
  /** per building index: -1 hidden, 0 unlit, 1 lit */
  signs: Float32Array;
};

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = "async";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

export async function createCity(
  canvas: HTMLCanvasElement,
  small: boolean,
  art: { signs: HTMLCanvasElement; lookup: HTMLCanvasElement; name: NameArt }
) {
  const gl = canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    powerPreference: "high-performance",
  });
  if (!gl) return null;

  const s = small ? "-sm" : "";
  const [far, mid, front, lit, data, glass, cloud] = await Promise.all(
    [`far${s}`, `mid${s}`, `front${s}`, "lit", "data", "glass", "cloud"].map((n) =>
      loadImage(`/city/${n}.webp`)
    )
  );

  const compile = (type: number, src: string) => {
    const sh = gl.createShader(type)!;
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      throw new Error(gl.getShaderInfoLog(sh) ?? "Shader failed to compile");
    }
    return sh;
  };
  const program = gl.createProgram()!;
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(gl.getProgramInfoLog(program) ?? "Shader failed to link");
  }
  gl.useProgram(program);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, "p");
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);

  const u = (name: string) => gl.getUniformLocation(program, name);
  const textures: WebGLTexture[] = [];
  const bind = (
    name: string,
    source: TexImageSource,
    opts: { mip?: boolean; nearest?: boolean; gray?: boolean; premultiply?: boolean } = {}
  ) => {
    const unit = textures.length;
    const tex = gl.createTexture()!;
    textures.push(tex);
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, !!opts.premultiply);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, opts.nearest ? gl.NONE : gl.BROWSER_DEFAULT_WEBGL);
    if (opts.gray) gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    if (opts.mip) gl.generateMipmap(gl.TEXTURE_2D);
    const min = opts.nearest ? gl.NEAREST : opts.mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, min);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, opts.nearest ? gl.NEAREST : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(u(name), unit);
    return unit;
  };
  bind("uFar", far, { mip: true });
  bind("uMid", mid, { mip: true });
  bind("uFront", front, { mip: true });
  bind("uLit", lit, { mip: true, gray: true });
  bind("uData", data, { nearest: true });
  bind("uGlass", glass, { gray: true });
  bind("uCloud", cloud, { gray: true });
  bind("uSigns", art.signs, { mip: true, premultiply: true });
  bind("uLookup", art.lookup, { nearest: true });
  const nameUnit = bind("uName", art.name.art, { mip: true, premultiply: true });

  const cache: Record<string, WebGLUniformLocation | null> = {};
  const at = (n: string) => (n in cache ? cache[n] : (cache[n] = u(n)));
  let rect = art.name.rect;

  return {
    setName(next: NameArt) {
      gl.activeTexture(gl.TEXTURE0 + nameUnit);
      gl.bindTexture(gl.TEXTURE_2D, textures[nameUnit]);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, next.art);
      gl.generateMipmap(gl.TEXTURE_2D);
      rect = next.rect;
    },
    draw(f: Frame) {
      const { camera, view, sky } = f;
      const ratio = canvas.width / view.w;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(at("uRes"), view.w, view.h);
      gl.uniform1f(at("uPx"), ratio);
      const planes = new Float32Array(12);
      LAYER_DEPTH.forEach((depth, i) => {
        const p = plane(camera, view, depth);
        planes.set([p.cx, p.cy, p.scale, f.layerAlpha[i]], i * 4);
      });
      gl.uniform4fv(at("uPlane[0]"), planes);
      const n = plane(camera, view, DEPTH.name);
      gl.uniform4f(at("uNamePlane"), n.cx, n.cy, n.scale, 1);
      gl.uniform4f(at("uNameRect"), ...rect);
      gl.uniform1f(at("uNameOn"), f.nameOn);
      gl.uniform3fv(at("uTop"), sky.top);
      gl.uniform3fv(at("uMidSky"), sky.mid);
      gl.uniform3fv(at("uLow"), sky.low);
      gl.uniform3fv(at("uHaze"), sky.haze);
      gl.uniform3fv(at("uTint"), sky.tint);
      gl.uniform3fv(at("uSunColor"), sky.sunColor);
      gl.uniform1f(at("uHazeFar"), sky.hazeFar);
      gl.uniform1f(at("uHazeMid"), sky.hazeMid);
      gl.uniform1f(at("uGain"), sky.gain);
      gl.uniform1f(at("uNight"), sky.night);
      gl.uniform1f(at("uLights"), sky.lights);
      gl.uniform1f(at("uSunAmt"), sky.sunAmount);
      gl.uniform1f(at("uCloudAmt"), sky.cloud);
      gl.uniform2f(at("uSun"), sky.sun[0], sky.sun[1]);
      gl.uniform1f(at("uTime"), f.time);
      gl.uniform1f(at("uDim"), f.dim);
      gl.uniform1fv(at("uLitOf[0]"), f.lit);
      gl.uniform1fv(at("uSignOf[0]"), f.signs);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    destroy() {
      textures.forEach((t) => gl.deleteTexture(t));
      gl.deleteProgram(program);
      gl.deleteBuffer(quad);
    },
  };
}

export type City = NonNullable<Awaited<ReturnType<typeof createCity>>>;
