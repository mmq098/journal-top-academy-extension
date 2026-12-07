/*!
 * rain-glass.js — rain-on-glass effect, extracted from metalforge.xyz ("Rain Glass" widget).
 * Drops land on a clean pane, grow, merge and run down the glass; each drop is a little
 * lens showing the scene behind it upside down. WebGL2 simulation + shaders, one file.
 *
 * Exposed as a UMD-ish global `RainGlass` and (if available) as an ES module via
 * `window.RainGlass.create(...)`. No dependencies.
 *
 * Usage:
 *   const handle = RainGlass.create(element, { rain: 1, dropSpeed: 0.7, ... });
 *   handle.set({ rain: 1.2 });
 *   handle.dispose();
 *
 * Options (subset — see README for the full list):
 *   rain        0..1.4   how much rain                     (default 1)
 *   dropSpeed   0.3..1.5  speed of sliding drops            (default 0.7)
 *   arrive      1..40 s   how fast the shower ramps in      (default 15)
 *   mist        0..1      mist on the glass                 (default 0.85)
 *   size        0.6..1.15 widget scale                      (default 1)
 *   refraction  0..60     edge refraction                   (default 30)
 *   radius      12..100   corner radius                     (default 44)
 *   split       0.3..0.8  where the solid side starts       (default 0.535)
 *   dark        true/false force dark mode                  (default: auto)
 *   photo       string    URL or data:URI of a backdrop photo; absent → drawn lake
 */
(function (global) {
  'use strict';

  // ---------------------------------------------------------------- shaders --
  const VS_BG = `#version 300 es
in vec2 a;
void main(){ gl_Position = vec4(a, 0., 1.); }`;

  const NOISE = `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash12(i), hash12(i + vec2(1., 0.)), f.x), mix(hash12(i + vec2(0., 1.)), hash12(i + vec2(1., 1.)), f.x), f.y);
}
float fbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 4; i++){ s += a * vnoise(p); p = p * 2.03 + 17.1; a *= .5; } return s; }
float fbm1(float x){ return fbm(vec2(x, 3.7)); }
`;

  // Drawn-in-code lake: layered mountains, water with reflection, rocks.
  const FS_LAKE = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform float uTime;
uniform float uAsp;
uniform vec3 uC0, uC1, uC2, uC3, uC4;
` + NOISE + `
void main(){
  vec2 uv = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes;
  vec3 col = mix(uC0, uC1, smoothstep(0., .6, uv.y));
  col += uC4 * .4 * exp(-length((uv - vec2(.74, .3)) * vec2(uAsp, 1.) * vec2(1., 1.6)) * 3.2);
  for (int i = 0; i < 6; i++){
    float fi = float(i) / 5.;
    float h = .4 + fi * .12 - (fbm1(uv.x * (1.5 + fi * 1.6) * uAsp + fi * 7.3) - .5) * (.2 - fi * .07) - .035 * sin(uv.x * 4. + fi * 2.1);
    float m = smoothstep(h - .0015, h + .0015, uv.y);
    vec3 hc = mix(uC2, uC3, fi);
    hc = mix(hc, uC1, (1. - fi) * .6);
    float rows = .5 + .5 * sin((uv.y - h) * 900. * (.3 + fi) + uv.x * 40.);
    float trees = fbm(uv * vec2(70., 50.) * (.5 + fi) + fi * 3.);
    hc *= 1. + ((trees - .5) * .35 + (rows - .5) * .06 * fi) * fi;
    col = mix(col, hc, m);
  }
  float f = fbm(vec2(uv.x * 2.2 * uAsp + uTime * .012, uv.y * 7.));
  col = mix(col, uC1 * 1.04, smoothstep(.48, .8, f) * .4 * smoothstep(.3, .75, uv.y));
  o = vec4(col, 1.);
}`;

  // Backdrop photo (cover-fit, tinted).
  const FS_PHOTO = `#version 300 es
precision highp float;
out vec4 o;
uniform vec2 uRes;
uniform sampler2D uPhoto;
uniform vec2 uPhotoSize;
uniform vec2 uPos;
uniform float uZoom, uFade;
uniform vec3 uTint;
void main(){
  vec2 uv = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uRes;
  float ca = uRes.x / uRes.y, pa = uPhotoSize.x / uPhotoSize.y;
  vec2 span = (ca > pa ? vec2(1., pa / ca) : vec2(ca / pa, 1.)) / uZoom;
  vec2 p = (1. - span) * uPos + uv * span;
  o = vec4(texture(uPhoto, p).rgb * uTint, uFade);
}`;

  // Shared "thick glass slab" geometry + optics.
  const GLASS_COMMON = `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uBg;
uniform vec2 uRes;
uniform vec4 uRect;
uniform float uS, uTime, uDark, uAppear;
uniform float uRadius, uBevel, uRefract, uFrost, uClear, uDisp, uRim, uMag, uSoft, uSplit;
uniform vec2 uLight;
uniform vec3 uPanel;
uniform float uOver;
` + NOISE + `
vec3 grade(vec3 c){
  if (uOver <= 0.) return c;
  float l = dot(c, vec3(.299, .587, .114));
  return mix(c, mix(vec3(l), c, .45) * vec3(.87, .91, .98) * .72 + .04, uOver);
}
vec2 bgUV(vec2 p){ return vec2(p.x / uRes.x, 1. - p.y / uRes.y); }
vec3 bgAt(vec2 p){ return grade(texture(uBg, bgUV(p)).rgb); }
vec3 bgBlur(vec2 p, float r){
  if (r < .75) return bgAt(p);
  float lod = max(log2(r) - .7, 0.);
  vec2 uv = bgUV(p), px = 1. / uRes;
  vec3 acc = textureLod(uBg, uv, lod).rgb * .2;
  float jit = fract(52.9829189 * fract(dot(floor(p), vec2(.06711056, .00583715)))) * 6.2832;
  for (int i = 0; i < 8; i++){
    float a = float(i) * .7853982 + jit;
    acc += textureLod(uBg, uv + vec2(cos(a), -sin(a)) * r * .62 * px, lod).rgb * .1;
  }
  return grade(acc);
}
float sdRR(vec2 p, vec2 b, float r){ vec2 q = abs(p) - b + r; return length(max(q, 0.)) + min(max(q.x, q.y), 0.) - r; }
float sdBox(vec2 p, vec4 R, float r){ return sdRR(p - (R.xy + R.zw * .5), R.zw * .5, r); }
vec2 sdN(vec2 p, vec4 R, float r){
  vec2 e = vec2(.75, 0.);
  return normalize(vec2(sdBox(p + e.xy, R, r) - sdBox(p - e.xy, R, r), sdBox(p + e.yx, R, r) - sdBox(p - e.yx, R, r)) + 1e-5);
}
float hair(float d, float w){ return 1. - smoothstep(0., w, abs(d + w * .5)); }

struct Slab { float d, t, sl, cover, inI; vec2 n, off; float disp; };
Slab slabGeom(vec2 p){
  Slab S;
  float R = uRadius * uS, bev = uBevel * uS;
  S.d = sdBox(p, uRect, R); S.n = sdN(p, uRect, R);
  S.t = clamp(-S.d / bev, 0., 1.); S.sl = pow(1. - S.t, 2.2);
  S.cover = 1. - smoothstep(-.75, .75, S.d);
  S.inI = smoothstep(.15, 1., S.t);
  vec2 c = uRect.xy + uRect.zw * .5;
  S.off = mix(-S.n * S.sl * uRefract * uS + (c - p) * .03, (c - p) * uMag, S.inI);
  S.disp = uDisp * S.sl;
  return S;
}
vec3 slabSample(vec2 p, Slab S, vec2 extra, float blurPx){
  vec2 o = S.off + extra;
  float r = blurPx * uS;
  if (S.disp < .003) return bgBlur(p + o, r);
  return vec3(bgBlur(p + o * (1. + S.disp), r).r, bgBlur(p + o, r).g, bgBlur(p + o * (1. - S.disp), r).b);
}
vec3 slabFinish(vec3 col, Slab S){
  float lum = dot(col, vec3(.299, .587, .114));
  col = mix(col, (col - lum) * 1.25 + lum, S.sl * .6) * mix(1., .8, S.sl);
  col = mix(mix(col, vec3(.985, .98, .972), .36), col * .86 + .012, uDark);
  float f = dot(S.n, uLight);
  float rim = pow(S.sl, 2.) * (smoothstep(-.2, 1., f) + .35 * smoothstep(0., 1., -f));
  float glint = pow(max(f, 0.), 26.) * pow(S.sl, 1.1);
  col += (rim * .55 + glint * 1.5) * uRim * vec3(1., .97, .93);
  col += hair(S.d, 1.25 * uS) * .1;
  return col;
}
float panelAt(vec2 p){ return smoothstep(uSplit - uSoft, uSplit + uSoft * .25, (p.x - uRect.x) / uRect.z); }
vec3 panelMix(vec3 g, vec2 p, Slab S){
  vec3 pc = uPanel + pow(S.sl, 2.5) * smoothstep(0., 1., dot(S.n, uLight)) * .09 * uRim * uDark + hair(S.d, 1.25 * uS) * .09 * uDark;
  return mix(g, pc, panelAt(p));
}
float slabShadow(vec2 p){ float d = sdBox(p - vec2(0., 18. * uS), uRect, uRadius * uS); return 1. - smoothstep(-26. * uS, 52. * uS, d); }
vec2 fragPx(){ return vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y); }
`;

  // The rain pass itself: streaks outside the pane, mist wiped by trails,
  // and per-drop refraction/lensing over the blurred backdrop.
  const FS_RAIN = GLASS_COMMON + `
uniform sampler2D uDrops;
uniform sampler2D uWipe;
uniform float uRain, uMist;
float streaks(vec2 p){
  vec2 q = vec2((p.x + p.y * .17) / (2.6 * uS), p.y / (80. * uS) - uTime * 7.5);
  vec2 id = floor(q); float f = fract(q.y);
  return step(.972, hash12(id)) * smoothstep(.5, 0., abs(fract(q.x) - .5)) * smoothstep(0., .35, f) * smoothstep(1., .55, f);
}
void main(){
  vec2 p = fragPx();
  vec3 col = (bgAt(p) + streaks(p) * .07 * uRain) * (1. - .3 * slabShadow(p) * uAppear);
  Slab S = slabGeom(p);
  if (S.cover > .001){
    vec2 uv = (p - uRect.xy) / uRect.zw;
    vec4 d = texture(uDrops, vec2(uv.x, 1. - uv.y));
    float mist = uMist * (1. - texture(uWipe, uv).r);
    vec3 sharp = slabSample(p, S, vec2(0.), mix(uFrost, uClear, S.inI));
    vec3 misty = mix(bgBlur(p + S.off, 9. * uS), vec3(.8, .84, .88), .09);
    vec3 g = slabFinish(mix(sharp, misty, mist) + streaks(p + S.off) * .05 * uRain, S);
    if (d.a > .3){
      float ia = 1. / max(d.a, .05);
      vec2 n = clamp((d.rg * ia - .5) * 2., -1., 1.);
      float h = clamp(d.b * ia, 0., 1.), ew = 1. - h;
      vec3 dc = bgBlur(p + S.off - n * vec2(120., 155.) * uS * (1. + .35 * ew), 1.2 * uS);
      dc = mix(dc, dc * dc * 1.35, .18) * 1.1 + .025;
      dc *= vec3(.97, .994, 1.018);
      dc = mix(mix(dc, vec3(.985, .98, .972), .16), dc * .92 + .01, uDark);
      vec3 N = normalize(vec3(n * .9, h * .85 + .15));
      vec3 L = normalize(vec3(-.45, -.65, .62));
      float caustic = smoothstep(.45, .92, length(n)) * smoothstep(.15, .85, n.y) * (1. - smoothstep(.97, 1., length(n)));
      dc *= mix(1., .58, smoothstep(.62, .96, ew));
      dc += pow(max(dot(N, L), 0.), 140.) * 1.4 + pow(max(dot(N, L), 0.), 14.) * .07 + caustic * .32;
      dc += hair(-(d.a - .3) * 40., .6) * .1;
      g = mix(g, dc, smoothstep(.3, .345, d.a));
    }
    g = panelMix(g, p, S);
    col = mix(col, g, S.cover * uAppear);
  }
  outColor = vec4(col, 1.);
}`;

  // Instanced drop quads → drop "normal map" accumulation texture.
  const VS_DROPS = `#version 300 es
layout(location = 0) in vec2 a;
layout(location = 1) in vec4 i0;
layout(location = 2) in vec4 i1;
uniform vec2 uMap;
out vec2 v;
out vec4 vi;
void main(){
  v = a; vi = i1;
  vec2 px = i0.xy + a * i0.zw;
  gl_Position = vec4(px.x / uMap.x * 2. - 1., 1. - px.y / uMap.y * 2., 0., 1.);
}`;

  const FS_DROPS = `#version 300 es
precision highp float;
in vec2 v;
in vec4 vi;
out vec4 o;
void main(){
  float ang = atan(v.y, v.x);
  float wob = 1. + vi.z * (.6 * sin(ang * 3. + vi.y) + .4 * sin(ang * 5. + vi.y * 2.3) + .35 * sin(ang * 2. + vi.y * .7));
  float al = clamp(1. - length(v) / wob, 0., 1.);
  vec2 n = clamp(v / (.7 * wob), -1., 1.);
  float h = sqrt(max(1. - min(dot(n, n), 1.), 0.));
  float A = al * vi.x;
  o = vec4((n * .5 + .5) * A, h * A, A);
}`;

  // ---------------------------------------------------------------- defaults --
  const DEFAULTS = {
    rain: 1, dropSpeed: 0.7, arrive: 15, mist: 0.85,
    size: 1, widgetX: 0.5, widgetY: 0.5, move: true,
    refraction: 30, bevel: 20, frost: 8, clear: 1.5, magnify: 0.06,
    disp: 0.22, rim: 0.85, radius: 44, split: 0.535, blend: 0.13,
    speed: 1, appear: 0, // appear: 0 → fade in on load
    accent: '#ff4e1a', ink: '#141312', inkDark: '#f4f4f2', panel: '#f4f2ee', panelDark: '#030303',
    sky: '#55687a', haze: '#aab6c0', hills: '#3e4d5b', water: '#2e6f79', rocks: '#7c8081',
    skyDark: '#27323e', hazeDark: '#56636f', hillsDark: '#1c2630', waterDark: '#153940', rocksDark: '#3d4041',
    appearance: 'auto', backdrop: 'drawn', photoX: 0.5, photoY: 0.5, photoZoom: 1, photoTint: '#ffffff'
  };

  const hex3 = (h) => {
    const s = String(h).replace('#', '');
    return [parseInt(s.slice(0, 2), 16) / 255, parseInt(s.slice(2, 4), 16) / 255, parseInt(s.slice(4, 6), 16) / 255];
  };

  // ------------------------------------------------------------- drop sim --
  // A faithful port of the original `sim` closure: spatial-hash grid, drops that
  // land, grow, merge (bigger swallows smaller), exceed a critical radius, then
  // slide and leave bead trails behind.
  function makeSim(opts = {}) {
    const t = Object.assign({ gatherBase: 0.02, gatherRain: 0.04, arrive: 15, speed: 0.7, width: 0.57 }, opts);
    const S = Math.ceil(37.5), W = Math.ceil(35); // grid cells: 38 × 35, cell 16 px
    const rnd = Math.random;
    let drops = [];
    const cells = Array.from({ length: S * W }, () => []);
    const stats = { merges: 0, landed: 0 };
    let acc = 0, shower = 0, wet = 0;

    const cellOf = (d) => {
      d.cell = Math.min(W - 1, Math.max(0, d.y / 16 | 0)) * S + Math.min(S - 1, Math.max(0, d.x / 16 | 0));
    };
    const addCell = (d) => { cellOf(d); cells[d.cell].push(d); };
    const removeCell = (d) => {
      if (d.cell < 0) return;
      const list = cells[d.cell], i = list.indexOf(d);
      if (i >= 0) { list[i] = list[list.length - 1]; list.pop(); }
      d.cell = -1;
    };
    const mkDrop = (x, y, r) => ({
      x, y, r, vx: 0, vy: 0, slide: false, trail: 0, gap: 8,
      crit: 5.2 + 2.8 * rnd(), thin: false, seed: 100 * rnd(),
      w: 0, wv: 0, born: 0, cell: -1, into: null, dead: false
    });

    let near = [];
    function findBiggest(d, collect) {
      const reach = 1.1 * d.r + 10;
      const x0 = Math.max(0, (d.x - reach) / 16 | 0), x1 = Math.min(S - 1, (d.x + reach) / 16 | 0);
      const y0 = Math.max(0, (d.y - reach) / 16 | 0), y1 = Math.min(W - 1, (d.y + reach) / 16 | 0);
      let biggest = null;
      near.length = 0;
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) {
        const list = cells[cy * S + cx];
        for (let i = 0; i < list.length; i++) {
          const o = list[i];
          if (o === d || o.dead || o.into) continue;
          const dx = o.x - d.x, dy = o.y - d.y, rr = 1.1 * (d.r + o.r);
          if (dx * dx + dy * dy < rr * rr) {
            if (collect) near.push(o);
            if (!biggest || o.r > biggest.r) biggest = o;
          }
        }
      }
      return biggest;
    }

    function merge(a, b) {
      let big, small;
      if (a.slide !== b.slide) { big = a.slide ? a : b; small = big === a ? b : a; }
      else { big = a.r >= b.r ? a : b; small = big === a ? b : a; }
      if (big.into || small.into || big.dead || small.dead) return;
      removeCell(small);
      if (small.slide) big.vy = Math.max(big.vy, small.vy);
      small.slide = false;
      small.into = big; small.t = 0;
      small.T = (0.13 + 0.15 * Math.min(1, small.r / 4)) * (big.slide ? 0.7 : 1);
      small.x0 = small.x; small.y0 = small.y;
      small.m0 = small.r * small.r; small.fed = 0;
      big.thin = false;
      stats.merges++;
    }

    return {
      get drops() { return drops; },
      stats,
      step(dt, intensity, view) {
        const raining = intensity > 0.05;
        shower += (!!raining - shower) * (1 - Math.exp(-(0.25 * dt)));
        wet = raining ? Math.min(1, wet + dt / t.arrive) : Math.max(0, wet - dt / 4);
        const h = 0.035 + 0.965 * wet * wet;

        // spawn
        for (acc += 170 * intensity * t.width * h * dt; acc >= 1;) {
          acc -= 1;
          const bigP = 0.035 + 0.3 * (1 - wet) * (1 - wet);
          const r = rnd() < bigP ? 2.4 + 2.2 * rnd() : 0.8 + 1.9 * Math.pow(rnd(), 2.2);
          const d = mkDrop(600 * rnd() * t.width, 560 * rnd(), r);
          const hit = findBiggest(d);
          if (hit || !(drops.length >= 3800)) {
            d.wv = 1.4; drops.push(d); stats.landed++;
            if (hit) {
              if (hit.r >= d.r) addCell(d);
              merge(d, hit);
            } else addCell(d);
          }
        }

        const n = drops.length;
        for (let idx = 0; idx < n; idx++) {
          const d = drops[idx];
          if (d.dead) continue;
          d.born += dt;

          // squash/wobble spring
          if (d.w !== 0 || d.wv !== 0) {
            d.wv += (-700 * d.w - 11 * d.wv) * dt;
            d.w = Math.max(-0.3, Math.min(0.3, d.w + d.wv * dt));
            if (Math.abs(d.w) < 0.002 && Math.abs(d.wv) < 0.05) { d.w = 0; d.wv = 0; }
          }

          // being swallowed by another drop
          if (d.into) {
            let host = d.into;
            if (host.dead) {
              if (host.into && !host.into.dead) host = d.into = host.into;
              else { d.into = null; addCell(d); continue; }
            }
            d.t += dt;
            const a = Math.min(1, d.t / d.T), sm = a * a * (3 - 2 * a);
            const m = d.m0 * sm - d.fed;
            d.fed += m;
            const hostA = host.r * host.r;
            const f = m / (hostA + m);
            host.x += (d.x - host.x) * f * (host.slide ? 0.3 : 1);
            if (!host.slide) host.y += (d.y - host.y) * f;
            host.r = Math.sqrt(hostA + m);
            d.r = Math.sqrt(Math.max(0.01, d.m0 - d.fed));
            const pull = sm * sm * 0.92;
            d.x = d.x0 + (host.x - d.x0) * pull;
            d.y = d.y0 + (host.y - d.y0) * pull;
            if (a >= 1) {
              d.dead = true;
              const ratio = d.m0 / (host.r * host.r);
              if (ratio > 0.06) host.wv += Math.min(2.2, 3.4 * Math.sqrt(ratio));
              // host may now be past critical size → slide
              if (!host.dead && !host.into && !host.slide) {
                removeCell(host);
                if (host.r > host.crit) { host.slide = true; host.vy = Math.max(host.vy, 6); return; }
                addCell(host);
                const hit = findBiggest(host);
                if (hit) merge(host, hit);
              }
            }
            continue;
          }

          // resting: shrink slowly, gather while it rains
          if (!d.slide) {
            if (d.thin) d.r -= 0.18 * dt;
            else {
              d.r -= dt * (raining ? 0.006 : 0.09) * (d.r < 1.3 ? 2 : 1);
              if (raining && d.r > 1.8) {
                d.r += (t.gatherBase + intensity * t.gatherRain) * dt;
                if (d.r > d.crit) { removeCell(d); d.slide = true; d.vy = 4; continue; }
              }
            }
            if (d.r < 0.5) { d.dead = true; removeCell(d); }
            continue;
          }

          // sliding down the pane
          d.ph = (d.ph ?? d.seed) + 1.3 * dt;
          const pulse = 0.84 + 0.1 * Math.sin(d.ph) + 0.06 * Math.sin(2.3 * d.ph + 1.7);
          const term = Math.min(360, Math.max(22, (d.r - 3.2) * 62)) * t.speed * pulse;
          d.vy += (term - d.vy) * (1 - Math.exp(-(3.2 * dt)));
          d.vx += -0.8 * d.vx * dt + 2.2 * Math.sqrt(dt) * (rnd() + rnd() + rnd() - 1.5) * 2;
          const yPrev = d.y;
          d.x += d.vx * dt * Math.min(1, d.vy / 60);
          d.y += d.vy * dt;
          const dy = d.y - yPrev;
          view.wipe(d.x, yPrev, d.y, d.r); // clear mist along the trail

          // thinning as it runs
          const x = Math.min(1, Math.max(0, (d.r - 7) / 2.5));
          d.r = Math.sqrt(Math.max(1, d.r * d.r - dy * d.r * 0.2 * x));

          // overtake-and-swallow nearby drops
          findBiggest(d, true);
          for (let i = 0; i < near.length && !d.into; i++) merge(d, near[i]);

          if (!d.into) {
            // leave beads behind
            d.trail += dy;
            if (d.trail > d.gap) {
              d.trail = 0;
              const x2 = Math.min(1, Math.max(0, (d.r - 7) / 2.5));
              d.gap = d.r * (2.2 + 5 * rnd()) * (1 - 0.6 * x2);
              const r2 = d.r * (0.1 + 0.14 * rnd() + 0.25 * x2);
              if (drops.length < 4000) {
                const bead = mkDrop(d.x + (rnd() - 0.5) * d.r * 0.7, d.y - 1.78 * d.r - r2, r2);
                bead.born = 1; bead.thin = x2 < 0.3;
                drops.push(bead); addCell(bead);
                const hit = findBiggest(bead);
                if (hit) merge(bead, hit);
              }
              d.r = Math.sqrt(Math.max(1, d.r * d.r - r2 * r2));
            }
            if (d.y - d.r > 590) { d.dead = true; continue; }
            if (d.r < 2.4) d.r = 2.4;
          }
        }

        // merge pass between sliding drops
        const sliding = [];
        for (let i = 0; i < drops.length; i++) if (drops[i].slide && !drops[i].dead) sliding.push(drops[i]);
        for (let i = 0; i < sliding.length; i++) {
          const a = sliding[i];
          if (a.into) continue;
          for (let j = i + 1; j < sliding.length; j++) {
            const b = sliding[j];
            if (b.into) continue;
            const dx = a.x - b.x, dy = a.y - b.y, rr = 1.1 * (a.r + b.r);
            if (dx * dx + dy * dy < rr * rr) { merge(a, b); if (a.into) break; }
          }
        }

        // compact dead
        let k = 0;
        for (let i = 0; i < drops.length; i++) if (!drops[i].dead) drops[k++] = drops[i];
        drops.length = k;

        // emit draw list for the instanced renderer
        for (let i = 0; i < drops.length; i++) {
          const d = drops[i];
          const pop = d.born < 0.07 ? 0.35 + 0.65 * (d.born / 0.07) : 1;
          const rw = d.r * pop * (1 + d.w), rh = d.r * pop * (1 - d.w);
          if (d.slide) {
            const stretch = Math.min(1.3, d.vy / (240 * t.speed));
            view.big(d.x, d.y, rw, rh * (1 + 0.18 * stretch), 1, d.seed, 0.035);
            if (stretch > 0.04) view.big(d.x - 0.03 * d.vx, d.y - d.r * (0.75 + 0.85 * stretch), 0.62 * d.r, d.r * (0.75 + 0.9 * stretch), 0.9, d.seed, 0.02);
          } else {
            const e = Math.min(0.08, 0.01 * d.r);
            view.big(d.x, d.y + d.r * e * 0.5, rw, rh * (1 + e), 1, d.seed, d.into ? 0.03 : Math.min(0.2, 0.05 + 0.014 * d.r));
          }
        }
      },
      set: (o) => Object.assign(t, o)
    };
  }

  // ---------------------------------------------------------- GL plumbing --
  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader compile failed');
    return sh;
  }
  function link(gl, vs, fs) {
    const p = gl.createProgram();
    gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
    gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
    gl.bindAttribLocation(p, 0, 'a');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) || 'link failed');
    const loc = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const u = gl.getActiveUniform(p, i);
      loc[u.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, u.name);
    }
    return { p, loc };
  }

  // ------------------------------------------------------------ the effect --
  function makeRainGlass(root, options = {}) {
    const V = Object.assign({}, DEFAULTS, options);
    if (getComputedStyle(root).position === 'static') root.style.position = 'relative';
    root.style.overflow = root.style.overflow === 'visible' ? 'hidden' : root.style.overflow;
    if (!root.style.overflow) root.style.overflow = 'hidden';

    const host = document.createElement('div');
    host.setAttribute('data-rain-glass', '');
    host.style.cssText = 'position:absolute;inset:0;overflow:hidden;container-type:inline-size;touch-action:pan-y;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent';
    root.appendChild(host);

    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none';
    host.appendChild(canvas);

    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: false });
    if (!gl) {
      host.innerHTML = '<div style="position:absolute;inset:0;display:grid;place-items:center;font:500 14px system-ui;color:#888">This needs WebGL2.</div>';
      return { frame() {}, dispose() { host.remove(); } };
    }

    // fullscreen triangle
    const triBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, triBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const triVao = gl.createVertexArray();
    gl.bindVertexArray(triVao);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    const progLake = link(gl, VS_BG, FS_LAKE);
    const progPhoto = link(gl, VS_BG, FS_PHOTO);
    const progRain = link(gl, VS_BG, FS_RAIN);

    // wipe map ("cleared mist") 150×140, matches the original
    const MAPW = 150, MAPH = 140;
    const wipe = {
      tex: gl.createTexture(),
      v: new Float32Array(MAPW * MAPH),
      b: new Uint8Array(MAPW * MAPH)
    };
    gl.bindTexture(gl.TEXTURE_2D, wipe.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MAPW, MAPH, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(MAPW * MAPH));

    // drops accumulation texture 900×840 + instanced quads
    const DROPS_W = 900, DROPS_H = 840;
    const dropsTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, dropsTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, DROPS_W, DROPS_H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const dropsFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, dropsFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, dropsTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    const quadVao = gl.createVertexArray();
    gl.bindVertexArray(quadVao);
    const quadBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quadBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    const instBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
    gl.bufferData(gl.ARRAY_BUFFER, 153600, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 32, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 32, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.bindVertexArray(null);

    const progDrops = link(gl, VS_DROPS, FS_DROPS);
    const instData = new Float32Array(38400); // 4800 drops × 8 floats
    const renderer = { n: 0, K: 1.5, mapW: DROPS_W, mapH: DROPS_H, MAX: 4800, F: 8, m: 0, target: 0, amount: 0, mist: 0, intro: false };

    const sim = makeSim({ speed: V.dropSpeed, arrive: V.arrive, width: Math.min(0.95, V.split + 0.03) });

    // photo (optional)
    let photoTex = null, photoW = 1, photoH = 1, photoFade = 0;
    function setPhotoFromImg(img) {
      photoTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, photoTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.generateMipmap(gl.TEXTURE_2D);
      photoW = img.naturalWidth; photoH = img.naturalHeight;
    }
    if (V.photo) {
      const img = new Image();
      img.decoding = 'async';
      img.crossOrigin = 'anonymous';
      img.onload = () => { setPhotoFromImg(img); photoFade = 1; };
      img.src = V.photo;
    }

    // dark mode
    let dark = false;
    function computeDark() {
      const a = V.appearance;
      if (a === 'dark' || a === 'light') return a === 'dark';
      const cs = getComputedStyle(document.documentElement).colorScheme || '';
      const mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : null;
      return !/^\s*light\s*$/.test(cs) && !!mq && mq.matches;
    }
    let darkSmooth = 0;
    let darkObs = null;
    function watchDark() {
      const upd = () => { dark = computeDark(); };
      upd();
      if (window.matchMedia) {
        matchMedia('(prefers-color-scheme: dark)').addEventListener('change', upd);
        darkObs = () => matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', upd);
      }
      return upd;
    }
    const updDark = watchDark();

    // rain amount envelope (shower arrives over `arrive` seconds)
    function stepSim(dt, view) {
      if (!renderer.intro) { renderer.intro = true; renderer.target = 24; }
      renderer.m += (renderer.target - renderer.m) * (dt > 0 ? 1 - Math.exp(-(3.2 * dt)) : 0);
      renderer.amount += (simAmount(renderer.m) * V.rain - renderer.amount) * (dt > 0 ? 1 - Math.exp(-(1.6 * dt)) : 0);
      renderer.mist += (Math.min(1, 1.5 * renderer.amount) * V.mist - renderer.mist) * (dt > 0 ? 1 - Math.exp(-(0.45 * dt)) : 0);
      sim.set({ speed: V.dropSpeed, arrive: V.arrive, width: Math.min(0.95, V.split + 0.03) });
      sim.step(dt, Math.min(1.4, renderer.amount), view);
    }
    // minute-curve: the original drives rain by "next hour" curve; we approximate
    // with a fixed rain level that the `rain` knob scales.
    const AMOUNTS = Array.from({ length: 61 }, (_, i) => {
      const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
      return Math.max(0, ramp(11, 27, i) * (0.9 - 0.5 * ramp(32, 60, i)) + 0.06 * Math.sin(0.9 * i) * ramp(13, 20, i));
    });
    function simAmount(m) { const t = Math.floor(m), f = m - t; return AMOUNTS[Math.min(60, t)] * (1 - f) + AMOUNTS[Math.min(60, t + 1)] * f; }

    let bgTex = null, bgFbo = null, bgW = 0, bgH = 0;
    let appear = 0, time = 0, raf = 0, running = false, disposed = false, visible = true;

    function resize() {
      const w = Math.max(1, Math.round(host.clientWidth * Math.min(window.devicePixelRatio || 1, 2)));
      const h = Math.max(1, Math.round(host.clientHeight * Math.min(window.devicePixelRatio || 1, 2)));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        if (bgTex) { gl.deleteTexture(bgTex); gl.deleteFramebuffer(bgFbo); bgTex = null; }
      }
    }

    function frame(dt) {
      if (disposed) return;
      time += dt;
      resize();
      const W = canvas.width, H = canvas.height;
      if (W < 2 || H < 2) return;

      const usePhoto = photoTex && V.backdrop !== 'drawn';
      const wantPhoto = photoTex && V.backdrop === 'photo' ? 1 : 0;
      photoFade = dt > 0 ? (wantPhoto > photoFade ? Math.min(wantPhoto, photoFade + dt / 0.45) : Math.max(wantPhoto, photoFade - dt / 0.45)) : wantPhoto;

      // backdrop render target
      if (!bgTex) {
        bgTex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, bgTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        bgFbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, bgFbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, bgTex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        bgW = W; bgH = H;
      }

      // widget rect (600×560 design space, scaled to fit)
      const scale = Math.min(0.86 * host.clientWidth / 600, 0.86 * host.clientHeight / 560, 1) * V.size;
      const sPx = scale * Math.min(window.devicePixelRatio || 1, 2);
      const rect = [0, 0, 600 * sPx, 560 * sPx]; // anchored top-left; simplest for reuse

      appear = Math.min(1, appear + dt / 0.95);
      const appearEase = 1 - Math.pow(1 - appear, 3);
      darkSmooth += (!!dark - darkSmooth) * (dt > 0 ? 1 - Math.exp(-(7 * dt)) : 1);

      // simulation → renderer
      renderer.n = 0;
      const K = renderer.K / 0.7;
      stepSim(dt, {
        wipe(x, y0, y1, r) {
          const cx = x / 600 * MAPW;
          const rr = Math.max(1.2, r / 600 * MAPW * 1.1);
          const yA = Math.max(0, Math.floor(y0 / 560 * MAPH - rr));
          const yB = Math.min(MAPH - 1, Math.ceil(y1 / 560 * MAPH + 0.3 * rr));
          const xA = Math.max(0, Math.floor(cx - rr));
          const xB = Math.min(MAPW - 1, Math.ceil(cx + rr));
          for (let yy = yA; yy <= yB; yy++) for (let xx = xA; xx <= xB; xx++) {
            const v = 0.95 * Math.max(0, 1 - Math.abs(xx + 0.5 - cx) / rr);
            const i = yy * MAPW + xx;
            if (v > wipe.v[i]) wipe.v[i] = v;
          }
        },
        big(x, y, rw, rh, mode, seed, alpha) {
          if (renderer.n >= renderer.MAX) return;
          const c = renderer.n * renderer.F;
          instData[c] = x * K; instData[c + 1] = y * K;
          instData[c + 2] = rw * K; instData[c + 3] = rh * K;
          instData[c + 4] = mode; instData[c + 5] = seed;
          instData[c + 6] = alpha; instData[c + 7] = 0;
          renderer.n++;
        }
      });

      // mist fade + upload wipe
      const decay = 0.2 * dt;
      for (let i = 0; i < wipe.v.length; i++) {
        const v = Math.max(0, wipe.v[i] - decay);
        wipe.v[i] = v;
        wipe.b[i] = (Math.min(255, 255 * v)) | 0;
      }

      // ---- pass 1: backdrop ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, bgFbo);
      gl.viewport(0, 0, W, H);
      gl.bindVertexArray(triVao);
      if (photoFade < 1) {
        const pal = ['sky', 'haze', 'hills', 'water', 'rocks'].map(k => V[k + (dark ? 'Dark' : '')] || V[k]);
        gl.useProgram(progLake.p);
        gl.uniform2f(progLake.loc.uRes, W, H);
        gl.uniform1f(progLake.loc.uTime, time);
        gl.uniform1f(progLake.loc.uAsp, W / H);
        ['uC0', 'uC1', 'uC2', 'uC3', 'uC4'].forEach((u, i) => gl.uniform3fv(progLake.loc[u], hex3(pal[i])));
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
      if (photoFade > 0) {
        gl.useProgram(progPhoto.p);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, photoTex);
        gl.uniform1i(progPhoto.loc.uPhoto, 0);
        gl.uniform2f(progPhoto.loc.uRes, W, H);
        gl.uniform2f(progPhoto.loc.uPhotoSize, photoW, photoH);
        gl.uniform2f(progPhoto.loc.uPos, V.photoX, V.photoY);
        gl.uniform1f(progPhoto.loc.uZoom, Math.max(1, V.photoZoom));
        gl.uniform3fv(progPhoto.loc.uTint, hex3(V.photoTint));
        gl.uniform1f(progPhoto.loc.uFade, photoFade);
        if (photoFade < 1) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.BLEND);
      }

      // ---- pass 2: drops accumulation ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, dropsFbo);
      gl.viewport(0, 0, DROPS_W, DROPS_H);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (renderer.n) {
        gl.useProgram(progDrops.p);
        gl.uniform2f(progDrops.loc.uMap, DROPS_W, DROPS_H);
        gl.bindVertexArray(quadVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, instBuf);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, instData, 0, renderer.n * renderer.F);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, renderer.n);
        gl.disable(gl.BLEND);
      }

      // ---- pass 3: composite onto the page ----
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, W, H);
      gl.useProgram(progRain.p);
      gl.bindVertexArray(triVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, bgTex);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(progRain.loc.uBg, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, wipe.tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MAPW, MAPH, gl.RED, gl.UNSIGNED_BYTE, wipe.b);
      gl.uniform1i(progRain.loc.uWipe, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, dropsTex);
      gl.uniform1i(progRain.loc.uDrops, 2);
      gl.activeTexture(gl.TEXTURE0);

      const L = progRain.loc;
      gl.uniform2f(L.uRes, W, H);
      gl.uniform4f(L.uRect, rect[0], rect[1], rect[2], rect[3]);
      gl.uniform1f(L.uS, sPx);
      gl.uniform1f(L.uTime, time);
      gl.uniform1f(L.uDark, darkSmooth);
      gl.uniform1f(L.uAppear, appearEase);
      gl.uniform1f(L.uRadius, V.radius);
      gl.uniform1f(L.uBevel, V.bevel);
      gl.uniform1f(L.uRefract, V.refraction);
      gl.uniform1f(L.uFrost, V.frost);
      gl.uniform1f(L.uClear, V.clear);
      gl.uniform1f(L.uDisp, V.disp);
      gl.uniform1f(L.uRim, V.rim);
      gl.uniform1f(L.uMag, V.magnify);
      gl.uniform1f(L.uSoft, V.blend);
      gl.uniform1f(L.uSplit, V.split);
      gl.uniform2f(L.uLight, -0.6, -0.8);
      gl.uniform3fv(L.uPanel, hex3(dark ? V.panelDark : V.panel));
      gl.uniform1f(L.uOver, 0.35 + 0.65 * Math.min(1, 1.4 * renderer.amount));
      gl.uniform1f(L.uRain, Math.min(1.4, renderer.amount));
      gl.uniform1f(L.uMist, renderer.mist);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }

    // run loop (pause when off-screen / tab hidden)
    function tick(now) {
      raf = 0;
      if (!running || disposed) return;
      const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
      last = now;
      frame(dt * V.speed);
      raf = requestAnimationFrame(tick);
    }
    let last = performance.now();
    function start() {
      if (running || disposed || !visible || document.hidden) return;
      running = true; last = performance.now();
      raf = requestAnimationFrame(tick);
    }
    function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; }

    const io = new IntersectionObserver((entries) => {
      visible = entries[entries.length - 1].isIntersecting;
      visible ? start() : stop();
    });
    io.observe(host);
    const vis = () => document.hidden ? stop() : start();
    document.addEventListener('visibilitychange', vis);
    const ro = new ResizeObserver(() => frame(0));
    ro.observe(host);
    start();

    return {
      get count() { return sim.drops.length; },
      set(opts) { Object.assign(V, opts); },
      values() { return Object.assign({}, V); },
      dispose() {
        if (disposed) return;
        disposed = true;
        stop();
        io.disconnect(); ro.disconnect();
        document.removeEventListener('visibilitychange', vis);
        if (darkObs) darkObs();
        try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch (e) {}
        host.remove();
      }
    };
  }

  const RainGlass = { create: makeRainGlass, makeSim, DEFAULTS };
  global.RainGlass = RainGlass;
  if (typeof module === 'object' && module.exports) module.exports = RainGlass;
})(typeof window !== 'undefined' ? window : globalThis);
