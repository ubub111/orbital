// GLSL ES 3.00 sources. The scene is not a polygonal model: for every pixel a ray
// leaves the camera and is tested against the planet sphere, its rings and the Moon.

export const SCREEN_VERT = `#version 300 es
layout(location = 0) in vec2 aPos;
out vec2 vUv;
void main() {
  vUv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

export const SCENE_FRAG = `#version 300 es
precision highp float;
precision highp int;

uniform vec2 uRes;
uniform vec3 uCamPos;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamFwd;
uniform float uTanHalf;
uniform vec2 uNearFar;
uniform vec3 uSun;          // unit vector towards the Sun
uniform mat3 uFrame;        // planet: local axes -> world
uniform vec3 uPos;          // planet centre
uniform float uRad;
uniform int uType;          // 0 Earth, 1 Mars, 2 Saturn
uniform float uRing;        // ring opacity
uniform float uTime;
uniform vec4 uMoon;         // xyz centre, w radius; w = 0 hides the Moon
uniform mat3 uMoonFrame;
uniform float uUniverse;    // star field strength

uniform sampler2D tDay;
uniform sampler2D tNight;
uniform sampler2D tData;    // r clouds, g land mask, b relief
uniform sampler2D tMars;
uniform sampler2D tMoon;

out vec4 fragColor;

const float PI = 3.14159265359;

// ---- noise ----
float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
vec3 hash33(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float hash11(float n) { return fract(sin(n) * 43758.5453123); }

float vnoise(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(hash13(i), hash13(i + vec3(1.0, 0.0, 0.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), f.x), f.y),
    mix(mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), f.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), f.x), f.y),
    f.z);
}
float fbm(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p = p * 2.07 + vec3(11.3);
    a *= 0.5;
  }
  return v;
}
float vnoise1(float x) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(i), hash11(i + 1.0), f);
}

// ---- geometry ----
float sphereHit(vec3 ro, vec3 rd, vec3 c, float r) {
  vec3 oc = c - ro;
  float b = dot(oc, rd);
  float h = b * b - dot(oc, oc) + r * r;
  if (h < 0.0) return -1.0;
  float t = b - sqrt(h);
  return t > 1e-4 ? t : -1.0;
}

vec2 sphereUv(vec3 l) {
  float lon = atan(-l.z, l.x);
  float lat = asin(clamp(l.y, -1.0, 1.0));
  return vec2(0.5 + lon / (2.0 * PI), 0.5 - lat / PI);
}

// Perturbs a sphere normal by the screen-space gradient of a height value.
vec3 bumpNormal(vec3 n, vec3 p, float h, float strength) {
  vec3 dpx = dFdx(p);
  vec3 dpy = dFdy(p);
  float dhx = dFdx(h);
  float dhy = dFdy(h);
  vec3 r1 = cross(dpy, n);
  vec3 r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - strength * grad);
}

// ---- background ----
vec3 starLayer(vec3 rd, float scale, float size, float threshold, float power) {
  vec3 p = rd * scale;
  vec3 id = floor(p);
  vec3 f = fract(p) - 0.5;
  vec3 j = hash33(id);
  float d = length(f - (j - 0.5) * 0.5);
  float core = smoothstep(size, 0.0, d);
  float twinkle = 0.82 + 0.18 * sin(uTime * (1.0 + 4.0 * j.y) + j.z * 6.2831);
  vec3 tint = mix(vec3(0.72, 0.8, 1.0), vec3(1.0, 0.88, 0.72), j.y);
  return tint * core * core * step(threshold, j.x) * twinkle * (0.25 + 1.75 * j.z * j.z) * power;
}

vec3 background(vec3 rd) {
  vec3 col = vec3(0.0045, 0.0065, 0.012);
  // the Milky Way: a band around a great circle, with dust lanes
  vec3 bandNormal = normalize(vec3(0.28, 0.82, 0.5));
  float band = 1.0 - abs(dot(rd, bandNormal));
  float nebula = fbm(rd * 5.5 + 3.1);
  float mw = pow(band, 11.0) * smoothstep(0.3, 0.85, nebula) * 1.3;
  col += vec3(0.17, 0.2, 0.3) * mw * 0.17 + vec3(0.3, 0.22, 0.17) * mw * mw * 0.14;
  col *= 1.0 - 0.55 * pow(band, 30.0) * smoothstep(0.45, 0.7, fbm(rd * 9.0 + 7.0));
  // stars in three depths
  col += starLayer(rd, 55.0, 0.09, 0.93, 1.5);
  col += starLayer(rd, 130.0, 0.1, 0.9, 0.55);
  col += starLayer(rd, 300.0, 0.24, 0.86, 0.2);
  // the Sun: disc, corona, wide haze
  float s = max(dot(rd, uSun), 0.0);
  col += vec3(1.0, 0.93, 0.82) * (pow(s, 2600.0) * 13.0 + pow(s, 700.0) * 1.1 + pow(s, 90.0) * 0.14 + pow(s, 12.0) * 0.012);
  return col;
}

// ---- Earth ----
vec3 shadeEarth(vec3 rd, vec3 n) {
  mat3 inv = transpose(uFrame);
  vec3 l = inv * n;
  vec2 uv = sphereUv(l);
  vec3 day = pow(texture(tDay, uv).rgb, vec3(2.2));
  vec3 dat = texture(tData, uv).rgb;
  float land = smoothstep(0.2, 0.8, dat.g);
  vec3 nn = uFrame * bumpNormal(l, l, dat.b * land, 0.016);
  vec3 L = uSun;
  float ndl = dot(nn, L);
  float ndl0 = dot(n, L);
  float dayMask = smoothstep(-0.06, 0.22, ndl0);

  // clouds cast a shadow a little away from the Sun
  vec2 shadowUv = sphereUv(normalize(l + (inv * L) * 0.016));
  float cloudShadow = smoothstep(0.3, 0.95, texture(tData, shadowUv).r);

  vec3 albedo = mix(day * vec3(0.82, 0.94, 1.08), day, land);
  vec3 col = albedo * (max(ndl, 0.0) * 1.25 + 0.012) * (1.0 - 0.62 * cloudShadow);

  // ocean: mirror highlight of the Sun and grazing reflection
  vec3 h = normalize(L - rd);
  float ndh = max(dot(nn, h), 0.0);
  float ndv = max(dot(n, -rd), 0.0);
  float fres = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
  float water = 1.0 - land;
  float glint = pow(ndh, 520.0) * 2.6 + pow(ndh, 48.0) * 0.12;
  col += water * dayMask * (glint * (0.5 + 2.5 * fres) * vec3(1.0, 0.96, 0.9) + fres * vec3(0.22, 0.36, 0.6) * 0.32);

  float cloud = smoothstep(0.3, 0.95, dat.r);
  vec3 cloudCol = vec3(1.0, 0.985, 0.96) * (max(ndl0, 0.0) * 1.35 + 0.012);
  col = mix(col, cloudCol, cloud * 0.95);

  // cities on the night side
  float lights = pow(texture(tNight, uv).r, 1.6) * 2.4;
  col += vec3(1.0, 0.76, 0.46) * lights * (1.0 - dayMask) * (1.0 - 0.85 * cloud);

  // air: blue at noon, amber along the terminator
  float rim = pow(1.0 - ndv, 3.0);
  float lit = smoothstep(-0.1, 0.42, ndl0);
  vec3 haze = mix(vec3(1.0, 0.5, 0.24), vec3(0.46, 0.68, 1.0), smoothstep(0.0, 0.3, ndl0));
  col = mix(col, haze * 1.2, rim * lit * 0.8);
  col += vec3(0.3, 0.5, 0.95) * rim * (1.0 - lit) * 0.07;
  return col;
}

// ---- Mars ----
vec3 shadeMars(vec3 rd, vec3 n) {
  vec3 l = transpose(uFrame) * n;
  vec2 uv = sphereUv(l);
  vec3 albedo = pow(texture(tMars, uv).rgb, vec3(2.2));
  float lum = dot(albedo, vec3(0.3, 0.59, 0.11));
  vec3 nn = uFrame * bumpNormal(l, l, lum, 0.02);
  float ndl = dot(nn, uSun);
  float ndl0 = dot(n, uSun);
  float ndv = max(dot(n, -rd), 0.0);
  vec3 col = albedo * vec3(1.12, 1.0, 0.9) * (max(ndl, 0.0) * 1.55 + 0.006);
  float rim = pow(1.0 - ndv, 3.2);
  col = mix(col, vec3(0.86, 0.56, 0.4) * 0.85, rim * smoothstep(-0.2, 0.35, ndl0) * 0.42);
  return col;
}

// ---- Saturn ----
// Radial structure of the main rings, in planet radii:
// C 1.24-1.53, B 1.53-1.95, Cassini division 1.95-2.03, A 2.03-2.27 (Encke gap 2.214), F 2.32.
float ringDensity(float r) {
  float d = smoothstep(1.11, 1.24, r) * (1.0 - smoothstep(1.24, 1.53, r)) * 0.14;
  d += smoothstep(1.525, 1.55, r) * (1.0 - smoothstep(1.94, 1.95, r)) * 0.95;
  d += smoothstep(2.025, 2.04, r) * (1.0 - smoothstep(2.26, 2.27, r)) * 0.62;
  d *= 1.0 - (1.0 - smoothstep(0.004, 0.009, abs(r - 2.214))) * 0.92;
  d += (1.0 - smoothstep(0.003, 0.009, abs(r - 2.32))) * 0.22;
  // ringlets: two slow frequencies, fast ones only turn into moire on screen
  float n = vnoise1(r * 70.0) * 0.6 + vnoise1(r * 190.0) * 0.4;
  return d * (0.42 + 1.0 * n);
}

vec3 ringColor(float r) {
  vec3 c = mix(vec3(0.4, 0.36, 0.32), vec3(0.8, 0.7, 0.55), smoothstep(1.2, 1.6, r));
  return mix(c, vec3(0.68, 0.6, 0.5), smoothstep(1.98, 2.06, r));
}

vec3 saturnAlbedo(vec3 l) {
  float t = uTime * 0.012;
  float warp = fbm(l * 3.2 + vec3(0.0, 0.0, t)) - 0.5;
  float y = l.y + warp * 0.07;
  vec3 c = vec3(0.7, 0.6, 0.45);
  c = mix(c, vec3(0.55, 0.47, 0.36), smoothstep(-0.62, -0.5, y) * (1.0 - smoothstep(-0.44, -0.3, y)));
  c = mix(c, vec3(0.92, 0.84, 0.67), smoothstep(-0.3, -0.18, y));
  c = mix(c, vec3(0.95, 0.87, 0.7), smoothstep(-0.06, 0.08, y) * (1.0 - smoothstep(0.2, 0.3, y)) * 0.7);
  c = mix(c, vec3(0.58, 0.49, 0.37), smoothstep(0.33, 0.4, y) * (1.0 - smoothstep(0.52, 0.6, y)));
  c = mix(c, vec3(0.88, 0.8, 0.65), smoothstep(0.62, 0.7, y));
  c = mix(c, vec3(0.56, 0.57, 0.52), smoothstep(0.86, 0.97, y));
  float streak = fbm(vec3(l.x * 5.0 + t * 2.0, y * 90.0, l.z * 5.0));
  return c * (0.92 + 0.16 * streak);
}

vec3 shadeSaturn(vec3 rd, vec3 n) {
  mat3 inv = transpose(uFrame);
  vec3 l = inv * n;
  vec3 sl = inv * uSun;
  float shade = 1.0;
  if (abs(sl.y) > 1e-4) {
    float s = -l.y / sl.y;
    if (s > 0.0) shade *= 1.0 - ringDensity(length((l + sl * s).xz)) * 0.88 * uRing;
  }
  float ndl = dot(n, uSun);
  float ndv = max(dot(n, -rd), 0.0);
  vec3 col = saturnAlbedo(l) * (max(ndl, 0.0) * 0.92 + 0.006) * shade;
  float rim = pow(1.0 - ndv, 3.0);
  col = mix(col, vec3(0.9, 0.8, 0.62), rim * smoothstep(-0.2, 0.3, ndl) * 0.5);
  return col;
}

float ringTranslucency(vec3 lq) { return clamp(1.0 - ringDensity(length(lq.xz)) * 1.25, 0.0, 1.0); }

// Rings seen along the ray: premultiplied colour and coverage, nothing in front of tLimit.
vec4 rings(vec3 ro, vec3 rd, float tLimit) {
  vec3 rn = uFrame * vec3(0.0, 1.0, 0.0);
  float den = dot(rd, rn);
  if (abs(den) < 1e-4) return vec4(0.0);
  float tr = dot(uPos - ro, rn) / den;
  if (tr <= 0.0 || tr >= tLimit) return vec4(0.0);
  vec3 lq = transpose(uFrame) * ((ro + rd * tr - uPos) / uRad);
  float rr = length(lq.xz);
  if (rr < 1.1 || rr > 2.36) return vec4(0.0);
  float dens = ringDensity(rr) * uRing;
  if (dens <= 0.002) return vec4(0.0);
  // the planet's shadow: does the sun ray from this ring point clear the sphere?
  vec3 sl = transpose(uFrame) * uSun;
  float b = length(lq - sl * dot(lq, sl));
  float shadow = smoothstep(0.965, 1.06, b);
  float height = abs(sl.y);
  // the unlit face of the rings is darker and more translucent
  float sameSide = step(0.0, dot(ro - uPos, rn) * dot(uSun, rn));
  vec3 lit = ringColor(rr) * (0.3 + 0.7 * sqrt(height)) * mix(0.3 + 0.6 * ringTranslucency(lq), 1.0, sameSide);
  lit *= mix(0.07, 1.0, shadow);
  float a = clamp(dens * 1.25, 0.0, 1.0);
  return vec4(lit * a, a);
}

// ---- the Moon ----
vec3 shadeMoon(vec3 n) {
  vec3 albedo = pow(texture(tMoon, sphereUv(transpose(uMoonFrame) * n)).rgb, vec3(2.2));
  return albedo * (max(dot(n, uSun), 0.0) * 1.2 + 0.004);
}

// ---- air around a planet, for rays that pass close but miss ----
vec3 atmosphere(vec3 ro, vec3 rd) {
  vec3 oc = uPos - ro;
  float b = dot(oc, rd);
  if (b < 0.0) return vec3(0.0);
  float h = length(ro + rd * b - uPos) / uRad;
  if (h > 1.7) return vec3(0.0);
  float day = smoothstep(-0.4, 0.5, dot(normalize(ro + rd * b - uPos), uSun));
  float x = max(h - 1.0, 0.0);
  if (uType == 0) {
    float dens = exp(-x * 34.0) * 0.75 + exp(-x * 11.0) * 0.045;
    vec3 col = mix(vec3(1.0, 0.45, 0.18), vec3(0.35, 0.62, 1.0), smoothstep(-0.05, 0.5, day));
    return col * dens * (0.08 + 1.7 * day);
  }
  if (uType == 1) {
    return vec3(0.9, 0.6, 0.45) * exp(-x * 55.0) * 0.5 * (0.1 + 1.2 * day);
  }
  return vec3(0.9, 0.8, 0.6) * exp(-x * 40.0) * 0.35 * (0.1 + 1.0 * day);
}

float depthOf(float t) {
  float z = -t;                      // view-space distance along the axis, planet radius = 1
  float n = uNearFar.x;
  float f = uNearFar.y;
  return (-(f + n) - 2.0 * f * n / z) / (n - f) * 0.5 + 0.5;
}

void main() {
  vec2 ndc = (gl_FragCoord.xy / uRes) * 2.0 - 1.0;
  float aspect = uRes.x / uRes.y;
  vec3 rd = normalize(uCamFwd + uCamRight * (ndc.x * uTanHalf * aspect) + uCamUp * (ndc.y * uTanHalf));
  vec3 ro = uCamPos;

  float tP = sphereHit(ro, rd, uPos, uRad);
  float tM = uMoon.w > 0.0 ? sphereHit(ro, rd, uMoon.xyz, uMoon.w) : -1.0;

  vec3 col = background(rd) * uUniverse;
  float depth = 1.0;

  if (tM > 0.0 && (tP < 0.0 || tM < tP)) {
    col = shadeMoon(normalize(ro + rd * tM - uMoon.xyz));
    depth = depthOf(dot(rd, uCamFwd) * tM);
  } else if (tP > 0.0) {
    vec3 n = (ro + rd * tP - uPos) / uRad;
    if (uType == 0) col = shadeEarth(rd, n);
    else if (uType == 1) col = shadeMars(rd, n);
    else {
      col = shadeSaturn(rd, n);
      if (uRing > 0.001) {
        vec4 r = rings(ro, rd, tP);
        col = col * (1.0 - r.a) + r.rgb;
      }
    }
    depth = depthOf(dot(rd, uCamFwd) * tP);
  } else {
    col += atmosphere(ro, rd);
    if (uType == 2 && uRing > 0.001) {
      vec4 r = rings(ro, rd, 1e9);
      col = col * (1.0 - r.a) + r.rgb;
    }
  }

  gl_FragDepth = depth;
  fragColor = vec4(min(col, vec3(14.0)), 1.0);
}`;

// Bloom, level 0: quarter resolution, soft threshold. With uThresh = 0 it is a plain downsample.
export const BRIGHT_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uTexel;      // 1 / source size, pre-scaled for the step
uniform float uThresh;
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(1.0, -1.0)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
  c += texture(uSrc, vUv + uTexel * vec2(1.0, 1.0)).rgb;
  c *= 0.25;
  float l = max(c.r, max(c.g, c.b));
  float knee = uThresh * 0.6;
  float soft = clamp(l - uThresh + knee, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  float w = max(soft, l - uThresh) / max(l, 1e-4);
  fragColor = vec4(min(c * w, vec3(14.0)), 1.0);
}`;

export const BLUR_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uSrc;
uniform vec2 uOffset;     // blur step in uv
in vec2 vUv;
out vec4 fragColor;
void main() {
  vec3 c = texture(uSrc, vUv).rgb * 0.227027;
  c += (texture(uSrc, vUv + uOffset * 1.3846).rgb + texture(uSrc, vUv - uOffset * 1.3846).rgb) * 0.3162162;
  c += (texture(uSrc, vUv + uOffset * 3.2308).rgb + texture(uSrc, vUv - uOffset * 3.2308).rgb) * 0.0702703;
  fragColor = vec4(c, 1.0);
}`;

export const COMPOSITE_FRAG = `#version 300 es
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tB0;
uniform sampler2D tB1;
uniform sampler2D tB2;
uniform vec2 uRes;
uniform float uTime;
uniform float uSmear;      // horizontal motion blur in pixels (camera whip)
uniform float uSunVis;     // 0..1: the Sun is inside the frame and not behind the planet
uniform vec2 uSunScreen;   // Sun position in framebuffer pixels
uniform float uBloom;
uniform float uExposure;
uniform float uGrain;
uniform float uCA;
in vec2 vUv;
out vec4 fragColor;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 srgb(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}

void main() {
  vec2 uv = vUv;
  vec2 px = 1.0 / uRes;
  vec2 d = uv - 0.5;
  vec3 c;

  if (uSmear > 0.75) {
    c = vec3(0.0);
    for (int i = 0; i < 9; i++) {
      float o = (float(i) / 8.0 - 0.5) * uSmear * px.x;
      c += texture(tScene, uv + vec2(o, 0.0)).rgb;
    }
    c /= 9.0;
  } else {
    // a touch of chromatic aberration, growing towards the corners
    vec2 ca = d * dot(d, d) * uCA * 2.0 * px;
    c = vec3(texture(tScene, uv + ca).r, texture(tScene, uv).g, texture(tScene, uv - ca).b);
  }

  vec3 bloom = texture(tB0, uv).rgb * 0.5 + texture(tB1, uv).rgb * 0.8 + texture(tB2, uv).rgb * 1.1;
  c += bloom * uBloom;

  // lens ghosts, mirrored along the line from the Sun through the centre of the frame
  if (uSunVis > 0.0) {
    vec2 f = gl_FragCoord.xy / uRes.y;
    vec2 s = uSunScreen / uRes.y;
    vec2 axis = (uRes * 0.5 - uSunScreen) / uRes.y;
    vec3 ghosts = vec3(0.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float r = length(f - (s + axis * (0.4 + 0.34 * fi))) / (0.045 + 0.03 * mod(fi, 3.0));
      float ring = smoothstep(1.0, 0.9, r) * smoothstep(0.62, 0.95, r);
      vec3 tint = vec3(0.35, 0.85, 0.95);
      if (fi > 0.5 && fi < 1.5) tint = vec3(1.0, 0.72, 0.35);
      if (fi > 1.5 && fi < 2.5) tint = vec3(0.55, 0.75, 1.0);
      if (fi > 2.5) tint = vec3(0.95, 0.9, 0.75);
      ghosts += tint * ring * (0.05 - 0.008 * fi);
    }
    c += ghosts * uSunVis;
    float streak = exp(-abs(f.y - s.y) * 220.0) * exp(-abs(f.x - s.x) * 2.2);
    c += vec3(0.6, 0.75, 1.0) * streak * uSunVis * 0.38;
  }

  c = aces(c * uExposure);
  vec2 vd = d * vec2(uRes.x / uRes.y, 1.0);
  c *= 1.0 - 0.38 * dot(vd, vd) * 0.6;
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c += (hash12(gl_FragCoord.xy + fract(uTime) * 431.0) - 0.5) * uGrain * (1.0 - 0.6 * lum);
  fragColor = vec4(srgb(c), 1.0);
}`;

// Orbit ribbon, perigee / apogee ticks and the satellite marker, drawn in world space
// with the same depth buffer the ray tracer writes, so the planet hides what is behind it.
export const GEO_VERT = `#version 300 es
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aDir;
layout(location = 2) in vec2 aCorner;
layout(location = 3) in float aS;
layout(location = 4) in float aKind;   // 0 orbit, 1 tick, 2 satellite
uniform mat4 uView;
uniform mat4 uProj;
uniform vec2 uRes;
uniform float uWidth;      // half width of a ribbon, pixels
uniform float uSize;       // satellite sprite half size, pixels
out vec2 vCorner;
out float vS;
out float vKind;
void main() {
  vCorner = aCorner;
  vS = aS;
  vKind = aKind;
  vec4 c0 = uProj * uView * vec4(aPos, 1.0);
  vec2 px = 2.0 / uRes;
  if (aKind > 1.5) {
    vec2 off = aCorner * uSize * px;
    gl_Position = vec4((c0.xy / c0.w + off) * c0.w, c0.z, c0.w);
    return;
  }
  vec4 c1 = uProj * uView * vec4(aPos + aDir, 1.0);
  vec2 s0 = c0.xy / c0.w * uRes;
  vec2 s1 = c1.xy / c1.w * uRes;
  vec2 dir = s1 - s0;
  float l = length(dir);
  vec2 nrm = l > 1e-5 ? vec2(-dir.y, dir.x) / l : vec2(1.0, 0.0);
  vec2 off = nrm * (uWidth * aCorner.x) * px;
  gl_Position = vec4((c0.xy / c0.w + off) * c0.w, c0.z, c0.w);
}`;

export const GEO_FRAG = `#version 300 es
precision highp float;
in vec2 vCorner;
in float vS;
in float vKind;
uniform float uSatS;       // where the satellite is along the orbit, 0..1
uniform float uOrbit;      // base opacity of the orbit line
uniform float uShow;       // visibility of the whole lab (chapter weight)
uniform vec3 uColor;
out vec4 fragColor;
void main() {
  if (vKind > 1.5) {
    float r = length(vCorner);
    if (r > 1.0) discard;
    float g = exp(-r * r * 7.0) * 1.6 + exp(-r * r * 60.0) * 9.0;
    fragColor = vec4(uColor * g * uShow, 1.0);
    return;
  }
  if (vKind > 0.5) {
    fragColor = vec4(vec3(0.85, 0.92, 1.0) * 0.9 * uShow, 1.0);
    return;
  }
  // the trail fades with the time the satellite took to cover the path
  float behind = fract(uSatS - vS + 1.0);
  float trail = exp(-behind * 6.0) * 1.8;
  float edge = smoothstep(0.0, 0.75, 1.0 - abs(vCorner.x));
  fragColor = vec4(uColor * (uOrbit * 0.55 + trail * 1.5) * edge * uShow, 1.0);
}`;
