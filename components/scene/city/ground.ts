import * as THREE from "three";
import { AIR, MIRROR, type AirUniforms } from "./air";
import type { CityData } from "./buildings";
import type { Light } from "../sky/light";

/** Streets with streetcar tracks down the middle */
export const TRACKS = new Set(["King", "Queen", "Dundas", "Spadina", "Bathurst", "Queens Quay"]);
export const LAMP_GAP = 32;

/** One big plane. Roads, crossings, pavements, parks, rails and lake are drawn by the shader. */
export function createGround(
  data: CityData,
  air: AirUniforms,
  maps: { ground: THREE.Texture; road: THREE.Texture; paving: THREE.Texture }
) {
  const n = data.streets.length;
  const geometry = new THREE.PlaneGeometry(24000, 24000).rotateX(-Math.PI / 2);
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      ...air,
      uStreet: { value: data.streets.map((s) => new THREE.Vector4(s.a[0], s.a[1], s.b[0], s.b[1])) },
      uStreetB: { value: data.streets.map((s) => new THREE.Vector4(s.half, s.ax, TRACKS.has(s.name) ? 1 : 0, s.bend)) },
      uGround: { value: maps.ground },
      uRoad: { value: maps.road },
      uPaving: { value: maps.paving },
    },
    vertexShader: `out vec3 vW; void main() { vW = (modelMatrix * vec4(position, 1.)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
    fragmentShader: /* glsl */ `
      ${AIR} ${MIRROR}
      uniform vec4 uStreet[${n}]; uniform vec4 uStreetB[${n}];
      uniform sampler2D uGround, uRoad, uPaving;
      in vec3 vW; out vec4 color;
      struct Way { float d; float along; float lat; float half_; float track; };
      float line(float x, float w, float aa) { float k = max(aa, w); return (1. - smoothstep(max(w - aa, 0.), w + aa, abs(x))) * min(1., w / aa); }
      vec3 lampLight(Way w) {
        // pools of light under the street lamps, which stand on alternate sides
        float k = w.along / ${LAMP_GAP.toFixed(1)}, i = floor(k), x = (fract(k) - .5) * ${LAMP_GAP.toFixed(1)}, side = mod(i, 2.) * 2. - 1.;
        float y = w.lat - side * (w.half_ - 1.2), y2 = w.lat + side * (w.half_ - 1.2);
        float a = exp(-(x * x / 52. + y * y / 30.)); float x2 = ${LAMP_GAP.toFixed(1)} - abs(x); a += exp(-(x2 * x2 / 52. + y2 * y2 / 30.));
        return vec3(1., .79, .56) * a * 1.15;
      }
      void main() {
        vec2 p = vec2(vW.x, -vW.z); vec3 view = normalize(vW - cameraPosition); float far = distance(vW, cameraPosition);
        float aa = clamp(fwidth(p.x) + fwidth(p.y), .01, 3.) * .6;
        Way H = Way(1e3, 0., 0., 1., 0.), V = H;
        for (int i = 0; i < ${n}; i++) {
          vec4 s = uStreet[i], b = uStreetB[i]; bool ew = b.y < .5;
          float al = ew ? p.x : p.y, a0 = ew ? s.x : s.y, a1 = ew ? s.z : s.w, c0 = ew ? s.y : s.x, c1 = ew ? s.w : s.z;
          float k = (al - a0) / (a1 - a0), lat = (ew ? p.y : p.x) - mix(c0, c1, k) - b.w * 4. * k * (1. - k);
          float d = max(abs(lat) - b.x, max(a0 - al, al - a1));
          if (ew) { if (d < H.d) H = Way(d, al, lat, b.x, b.z); } else if (d < V.d) V = Way(d, al, lat, b.x, b.z);
        }
        vec2 g = (p - vec2(${data.origin[0]}., ${data.origin[1]}.)) / vec2(${data.size[0]}., ${data.size[1]}.);
        vec3 zone = all(greaterThan(g, vec2(.002))) && all(lessThan(g, vec2(.998))) ? texture(uGround, g).rgb
          : vec3(p.y < (p.x < -640. ? -600. : -452.) - 60. * noise2(p * .002) ? 1. : 0., .55, 0.);
        // the islands across the harbour
        float isle = smoothstep(.02, .0, abs(p.y + 2150. + 260. * sin(p.x * .0011)) / 2600. - .16 - .07 * fbm2(p * .0016)) * step(-3000., p.x) * step(p.x, 2600.);
        zone.r *= 1. - isle;

        float d = min(H.d, V.d); bool ew = H.d < V.d; Way w = V, o = H; if (ew) { w = H; o = V; }
        float grain = fbm2(p * .21), fine = smoothstep(260., 30., far);
        vec3 a; float seen = skySeen(vW + vec3(0., 1.5, 0.)); float gloss = 0.;

        if (zone.r > .5) {
          float t = uTime * .6; vec2 q = p * .13;
          vec2 wave = vec2(noise2(q + t * .5) + .5 * noise2(q * 2.7 - t) - .75, noise2(q.yx * 1.1 - t * .4) + .5 * noise2(q.yx * 2.9 + t) - .75) * .10 * smoothstep(5200., 300., far);
          vec3 nn = normalize(vec3(wave.x, 1., wave.y)), r = reflect(view, nn); r.y = abs(r.y);
          float f = .02 + .98 * pow(1. - max(dot(-view, nn), 0.), 5.);
          vec3 c = mix(vec3(.018, .045, .055) * (uAround[0] + uAround[2] + uSunLight * .35), sky(r, 1.5), f);
          c += uSunLight * pow(max(dot(r, uSun), 0.), 260.) * 5.;
          c += vec3(1., .6, .3) * uLamps * .05 * exp(-max(0., p.y + 1100.) * 0. - abs(p.y + 460.) / 90.) * (.5 + noise2(vec2(p.x * .08, p.y * .02 + t * .2)));
          color = vec4(haze(c, vW), 1.); return;
        }

        vec3 paving = pow(texture(uPaving, p * .22).rgb, vec3(2.2));
        if (d < 0.) {
          vec3 tar = pow(texture(uRoad, p * .16).rgb, vec3(2.2));
          a = mix(vec3(.060), tar * .62, .75 * fine + .1) * (.78 + .42 * grain);
          // tyres polish two strips in every lane
          float lane = abs(abs(mod(abs(w.lat), 3.2) - 1.6) - .8); a *= 1. - .16 * smoothstep(.55, .1, lane);
          // repairs, cracks filled with tar, and iron covers
          if (fine > .01) {
            vec2 q = vec2(w.along, w.lat), g1 = floor(q / vec2(7.3, 2.9)); float h1_ = hash2(g1 + 3.), patch_ = step(.80, h1_) * step(abs(fract(q.x / 7.3) - .5), .18 + .25 * hash1(h1_ * 9.)) * step(abs(fract(q.y / 2.9) - .5), .38);
            a *= 1. - .26 * patch_ * fine; float vein = abs(noise2(p * .55) - .5) + abs(noise2(p * 2.2 + 9.) - .5) * .18; a *= 1. - .48 * smoothstep(.016, .006, vein) * fine * step(.45, noise2(p * .09));
            vec2 g2 = floor(q / vec2(23., 3.4)), c = (g2 + .5 + (vec2(hash2(g2), hash2(g2 + 7.)) - .5) * vec2(.7, .2)) * vec2(23., 3.4); float r = length(q - c); float iron = step(.42, hash2(g2 + 1.)) * smoothstep(.37, .35, r); a = mix(a, vec3(.075, .07, .065) * (.7 + .6 * step(.5, fract(r * 9.))), iron * fine);
          }
          bool cross_ = o.d < 0.;
          if (!cross_) {
            if (w.track > .5) {
              float bed = step(abs(abs(w.lat) - 1.75), 1.35); a = mix(a, vec3(.155, .150, .142) * (.8 + .4 * grain), bed * .8);
              float rail = line(abs(abs(w.lat) - 1.75) - .75, .05, aa); a = mix(a, vec3(.30, .29, .28), rail * .85); gloss = rail;
            } else a = mix(a, vec3(.62, .46, .10), (line(w.lat - .13, .05, aa) + line(w.lat + .13, .05, aa)) * step(5., o.d) * step(4.6, w.half_));
            if (w.half_ > 6.2) { float dash = step(fract(w.along / 9.), .36) * step(9., o.d); a = mix(a, vec3(.60), line(abs(w.lat) - (w.track > .5 ? 3.35 : 3.2), .06, aa) * dash * .9); }
            // ladder crossing and stop line
            float bars = step(1.1, o.d) * step(o.d, 4.1) * step(.5, fract(w.lat / 1.2)); float stop = step(4.9, o.d) * step(o.d, 5.4);
            a = mix(a, vec3(.58) * (.75 + .4 * grain), (bars + stop) * smoothstep(1500., 300., far) * step(1.5, -w.d + 1.5) * .85);
          } else if (w.track > .5 || o.track > .5) {
            float r1 = w.track > .5 ? line(abs(abs(w.lat) - 1.75) - .75, .05, aa) : 0., r2 = o.track > .5 ? line(abs(abs(o.lat) - 1.75) - .75, .05, aa) : 0.;
            a = mix(a, vec3(.30, .29, .28), max(r1, r2) * .85);
          }
        } else {
          float curb = step(d, .22);
          vec2 slab = abs(fract(p / 1.55) - .5); float joint = smoothstep(.485, .5, max(slab.x, slab.y)) * fine;
          vec3 walk = vec3(.30, .295, .28) * (.80 + .36 * grain) * (1. - .35 * joint) * (.94 + .12 * hash2(floor(p / 1.55)));
          vec3 yard = mix(paving * .85, vec3(.20, .195, .185), .45) * (.75 + .5 * fbm2(p * .05));
          a = mix(walk, yard, smoothstep(4.4, 5.2, d));
          a = mix(a, vec3(.44, .435, .42), curb);
          float grass = smoothstep(.42, .6, zone.g + (fbm2(p * .3) - .5) * .25) * step(4.5, d);
          a = mix(a, mix(vec3(.050, .088, .022), vec3(.115, .135, .045), fbm2(p * .045)) * (.75 + .5 * noise2(p * 3.)), grass);
          float rail = zone.b * step(.4, zone.b);
          if (rail > 0.) {
            float y = mod(p.y, 4.6) - 2.3; vec3 bed = vec3(.16, .135, .115) * (.7 + .6 * noise2(p * 1.6));
            bed = mix(bed, vec3(.10, .08, .065), step(fract(p.x / .65), .38) * step(abs(y), 1.3) * fine); bed = mix(bed, vec3(.34, .33, .33), line(abs(y) - .75, .05, aa)); a = mix(a, bed, rail);
          }
          if (g.x < 0. || g.y < 0. || g.x > 1. || g.y > 1.) a = mix(vec3(.06, .085, .035), vec3(.22, .21, .2), smoothstep(.45, .6, noise2(p * .012)) * (1. - isle));
        }
        /* weather underfoot */
        float low = fbm2(p * .13), puddle = smoothstep(.50, .62, low + (d < 0. ? .10 * smoothstep(1.6, .3, -d) : -.03)) * smoothstep(.35, .8, uWet), wet = uWet * (d < 0. ? 1. : .8);
        a *= 1. - .50 * wet * (1. - .4 * uLying);
        if (uLying > .01) {
          // ploughed roads, trodden pavements, clean gardens
          float tyre = d < 0. ? smoothstep(.75, .2, abs(abs(mod(abs(w.lat), 3.2) - 1.6) - .8)) : 0.; float trod = d < 0. ? .75 - .62 * tyre - .45 * step(-d, 99.) * smoothstep(.8, 2.2, -d) : d < 4.2 ? .34 : 1.; float k = uLying * smoothstep(1. - trod * uLying * 1.15, 1.35 - trod * uLying * 1.15, .30 + .75 * fbm2(p * .55)); float bank = d < 0. ? smoothstep(.9, .1, -d) : smoothstep(1.3, .3, d) * .8; k = max(k, bank * uLying * smoothstep(.3, .5, noise2(p * .7)));
          vec3 snow = mix(vec3(.50, .48, .46), vec3(.80, .82, .86), d < 0. ? .35 + .45 * noise2(p * .9) : d < 4.2 ? .72 : 1.) * (.88 + .16 * grain); a = mix(a, snow, clamp(k, 0., 1.)); puddle *= 1. - k; wet *= 1. - .8 * k;
        }
        // drops make rings on the water
        vec2 rip = vec2(0.); if (uRain > .02 && far < 90.) { for (int i = 0; i < 2; i++) { vec2 q = p * (2.6 + float(i)) + float(i) * 11., c = floor(q), f = fract(q) - .5; float h = hash2(c + float(i)), t = fract(uTime * (1.1 + .5 * h) + h * 7.); vec2 o = f - (vec2(hash1(h * 17.), hash1(h * 29.)) - .5) * .6; float r = length(o); rip += normalize(o + 1e-4) * sin((r - t * .42) * 60.) * smoothstep(.08, .0, abs(r - t * .42)) * (1. - t) * step(h, .25 + .75 * uRain); } rip *= smoothstep(90., 25., far); }
        float lit; vec3 light = daylight(vW, vec3(0., 1., 0.), seen, lit);
        if (uLamps > .01) light += (H.d < 9. ? lampLight(H) : vec3(0.)) * uLamps * .95 * step(-.01, 9. - H.d) + (V.d < 9. ? lampLight(V) : vec3(0.)) * uLamps * .95;
        // shop windows spill onto the pavement
        if (uLamps > .01 && d > 0. && d < 7.) light += vec3(1., .84, .62) * uLamps * mix(.42, .10, uLate) * smoothstep(0., 4.5, d) * smoothstep(7., 5., d) * smoothstep(.25, .75, noise2(vec2(w.along * .13, w.lat > 0. ? 3. : 9.)));
        vec3 c = a * light;
        // asphalt shines at a low angle, and wet asphalt shines back the street
        vec3 m0 = normalize(vec3((noise2(p * 1.9) - .5) * .05 * (1. - puddle) + rip.x * .10, 1., (noise2(p * 1.9 + 31.) - .5) * .05 * (1. - puddle) + rip.y * .10)); vec3 r = reflect(view, m0); r.y = abs(r.y);
        float f = pow(1. - max(dot(-view, m0), 0.), 5.); float shine = f * (d < 0. ? .32 : .12) * (1. - uLying * .7) + gloss * .12; shine = mix(shine, .03 + .97 * f, max(puddle * .96, wet * .42));
        c = mix(c, mirrored(vW, r, seen, 0.), clamp(shine, 0., 1.) * smoothstep(900., 100., far));
        if (uLamps > .3 && far < 420.) {
          // signs and lamps smear down the damp road
          float damp = mix(.30, 1., max(wet, puddle)) * (d < 0. ? .55 + .45 * smoothstep(.35, .7, grain) : .22) * uLamps; vec2 jig = (vec2(noise2(p * 2.1), noise2(p * 2.1 + 40.)) - .5) * .10 * fine * (1. - .7 * puddle);
          vec3 m = normalize(vec3(jig.x + rip.x * .08, 1., jig.y + rip.y * .08)); float tight = mix(420., 900., puddle);
          for (int i = 0; i < 4; i++) { vec3 l = uNeonAt[i] - vW; float q = length(l); vec3 half_ = normalize(l / q - view); c += uNeon[i] * pow(max(dot(half_, m), 0.), tight) * damp * 1.5 * smoothstep(90., 20., q); }
          // the street lamps, too
          Way near_ = V; if (H.d < V.d) near_ = H; if (near_.d < 0. && wet > .05) { float k = near_.along / ${LAMP_GAP.toFixed(1)}; for (int i = -1; i < 3; i++) { float n = floor(k) + float(i), sd = mod(n, 2.) * 2. - 1.; float at = (n + .5) * ${LAMP_GAP.toFixed(1)} - near_.along, ac = sd * (near_.half_ - 1.2) - near_.lat; vec3 l = H.d < V.d ? vec3(at, 7.9, -ac) : vec3(ac, 7.9, -at); vec3 half_ = normalize(normalize(l) - view); c += vec3(1., .74, .46) * pow(max(dot(half_, m), 0.), tight) * damp * wet * 2.2; } }
        }
        color = vec4(haze(c, vW), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 5; // after the buildings that hide most of it
  return { mesh, dispose: () => (geometry.dispose(), material.dispose()) };
}

/** The sky behind everything, with the sun, the moon and the stars in front of the painted dome. */
export function createSky(air: AirUniforms) {
  const geometry = new THREE.PlaneGeometry(2, 2);
  const own = { uMoon: { value: new THREE.Vector3(0, -1, 0) }, uMoonLit: { value: 0 }, uDisc: { value: new THREE.Vector3() } };
  const material = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: { ...air, ...own },
    depthWrite: false,
    vertexShader: `out vec3 vD; void main() { vec4 v = inverse(projectionMatrix) * vec4(position.xy, 1., 1.); vD = (inverse(viewMatrix) * vec4(v.xyz / v.w, 0.)).xyz; gl_Position = vec4(position.xy, 1., 1.); }`,
    fragmentShader: /* glsl */ `
      ${AIR} ${MIRROR}
      uniform vec3 uMoon, uDisc; uniform float uMoonLit;
      in vec3 vD; out vec4 color;
      void main() {
        vec3 d = normalize(vD); vec4 q = dome(vec3(d.x, max(d.y, 0.), d.z), .6); vec3 c = q.rgb * (1. + uFlash * 5.) + vec3(.32, .36, .46) * uFlash * uNight;
        float clear = q.a;
        // stars: few, because this is a city
        if (uNight > .02 && d.y > 0.) {
          vec2 s = d.xz / (d.y + .35) * 150.; vec2 i = floor(s); float h = hash2(i); vec2 o = vec2(hash1(h * 91.), hash1(h * 37.)) * .6 + .2;
          float big = hash1(h * 13.); c += mix(vec3(1., .82, .62), vec3(.72, .84, 1.), hash1(h * 57.)) * step(.986, h) * smoothstep(.22, .0, length(fract(s) - o)) * (.10 + .9 * big * big * big * big) * (.75 + .25 * sin(uTime * 3. + h * 900.)) * uNight * clear * clear * smoothstep(.06, .5, d.y) * .5;
        }
        // the moon, lit from where the sun really is
        float m = dot(d, uMoon);
        if (m > .9999 && uMoon.y > -.02) {
          vec3 x = normalize(cross(uMoon, vec3(0., 1., 0.))), y = cross(x, uMoon); vec2 p = vec2(dot(d, x), dot(d, y)) / .0062; float r = length(p);
          if (r < 1.) { vec3 n = normalize(x * p.x + y * p.y - uMoon * sqrt(1. - r * r)); float sun = smoothstep(-.04, .12, dot(n, uTrueSun)); float seas = .72 + .35 * noise2(p * 2.3 + 4.) * noise2(p * 5. + 9.) * 2.; c += vec3(1., .96, .88) * (sun * seas * .9 + .004) * smoothstep(1., .93, r) * clear * mix(.16, 1.15, uNight); }
        }
        c += vec3(.8, .85, 1.) * pow(max(m, 0.), 900.) * .05 * uMoonLit * uNight * (.3 + .7 * clear);
        // the sun, and the glare round it
        float a = acos(min(dot(d, uTrueSun), 1.)) * 57.2958;
        c += uDisc * (smoothstep(.30, .26, a) * 60. * clear * clear + exp(-a * .9) * .55 * (.15 + .85 * clear));
        color = vec4(haze(c, cameraPosition + d * mix(60., 2600., uFog)), 1.);
      }`,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 10; // last, so it is only worked out where nothing stands before it
  return {
    mesh,
    set(l: Light) {
      own.uMoon.value.copy(l.moon);
      own.uMoonLit.value = l.moonLit;
      own.uDisc.value.set(l.keyColor.r, l.keyColor.g, l.keyColor.b).multiplyScalar(l.key === l.sun || l.night < 0.5 ? 1 : 0);
    },
    dispose: () => (geometry.dispose(), material.dispose()),
  };
}
