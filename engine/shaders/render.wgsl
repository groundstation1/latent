// Final render: photo -> film -> grain -> print. Used for preview AND export.
struct U {
  m: vec4f,      // source uv = m * pixel + t
  t: vec4f,      // t.xy, film mm per uv
  src: vec4f,    // source size, lod, magnify
  crop: vec4f,   // visible uv rectangle
  wb: vec4f,     // rgb gains including exposure, sharpness
  mixw: vec4f,   // channel weights, bloom strength
  glow: vec4f,   // halation strength, clarity on, sharp radius (source px), background
  g0: vec4f,     // radius mm, spread, radius norm, amount
  g1: vec4f,     // cover, band gain, softness, elongation
  g2: vec4f,     // roughness, clumping, footprint sigma mm, norm
  fin: vec4f,    // vignette, vignette size, paper white, paper black
  tintS: vec4f,
  tintH: vec4f,
  misc: vec4f,   // seed, dither amount, pixel offset
  mode: vec4f,   // 0 image, 1 raw grain field, 2 film exposure, 3 colour photo
  col: vec4f,    // colour on, saturation, grain colour, halation warmth
  dye: vec4f,    // tint style, strength, darkest and lightest level
  dyeAB: vec4f,  // OKLab colour of the tint or darks, and of the lights
  dyeX: vec4f,   // balance exponent, keep white, colour sliders in use, show around the crop
  hueA: vec4f,   // B&W brightness of reds, oranges, yellows, greens
  hueB: vec4f,   // aquas, blues, purples, magentas
  turnA: vec4f, turnB: vec4f, // colour photos: hue, saturation and brightness by colour, same order
  satA: vec4f, satB: vec4f,
  lumA: vec4f, lumB: vec4f,
  grade: vec4f,  // colour controls in use, vibrance
  area: vec4f,   // gradients and circles, brush in use, show areas
  rec: vec4f,    // recover whites, blacks, stops above the look's white, that white in stops
  flare: vec4f,  // colour and brightness of the light, on
  grid: vec4f,   // smallest stored grain size (stops), output pixels per stored grain pixel (zw)
  shapes: array<vec4f, 36>, // see shapeData() in areas.ts
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var base: texture_2d<f32>;
@group(0) @binding(3) var pyr: texture_2d<f32>;
@group(0) @binding(4) var bloomT: texture_2d<f32>;
@group(0) @binding(5) var auxT: texture_2d<f32>;
@group(0) @binding(6) var disc: texture_2d<f32>;
@group(0) @binding(7) var<storage, read> lut: array<f32>;
@group(0) @binding(8) var brushT: texture_2d<f32>;
@group(0) @binding(9) var shapeT: texture_2d<f32>;
@group(0) @binding(10) var intactT: texture_2d<f32>;
@group(0) @binding(11) var flareT: texture_2d<f32>;
@group(0) @binding(12) var grainT: texture_2d_array<f32>;

// Preview: grain comes from grainT, drawn once by fsGrain and kept until it or the view changes
override STORED: bool = false;

const O = 0.0018;
const FILM_N = 2048u;
const PRINT_N = 4096u;
const RESP_N = 256u;
const CELL = 2.7;
const GRAINS = 4u;
const TAU = 6.2831853;

fn cover(i: u32) -> vec4f { return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.0, 1.0); }
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return cover(i); }

fn curve(off: u32, n: u32, t: f32) -> f32 {
  let p = clamp(t, 0.0, 1.0) * f32(n - 1u);
  let i = min(u32(p), n - 2u);
  return mix(lut[off + i], lut[off + i + 1u], p - f32(i));
}
fn film(x: f32) -> f32 { return curve(0u, FILM_N, (x + 7.0) / 14.0); }
fn print(y: f32) -> f32 { return curve(FILM_N, PRINT_N, (y + 10.0) / 18.0); }
fn toLin(e: f32) -> f32 { return select(pow((e + 0.055) / 1.055, 2.4), e / 12.92, e <= 0.04045); }
fn toEnc(l: f32) -> f32 { return select(1.055 * pow(max(l, 1e-9), 1.0 / 2.4) - 0.055, 12.92 * l, l <= 0.0031308); }

// ---- photo sampling -------------------------------------------------------
fn atLod(uv: vec2f, l: f32) -> vec3f {
  if (l <= 0.0) { return textureSampleLevel(base, samp, uv, 0.0).rgb; }
  if (l < 1.0) {
    return mix(textureSampleLevel(base, samp, uv, 0.0).rgb, textureSampleLevel(pyr, samp, uv, 0.0).rgb, l);
  }
  return textureSampleLevel(pyr, samp, uv, l - 1.0).rgb;
}
// Catmull-Rom for enlargements
fn cubic(uv: vec2f) -> vec3f {
  let p = uv * u.src.xy - 0.5;
  let f = fract(p);
  let b = vec2i(floor(p));
  let hi = vec2i(u.src.xy) - 1;
  var wx = array<f32, 4>(); var wy = array<f32, 4>();
  for (var i = 0; i < 4; i++) {
    let dx = abs(f32(i - 1) - f.x); let dy = abs(f32(i - 1) - f.y);
    wx[i] = select(((-0.5 * dx + 2.5) * dx - 4.0) * dx + 2.0, (1.5 * dx - 2.5) * dx * dx + 1.0, dx < 1.0);
    wy[i] = select(((-0.5 * dy + 2.5) * dy - 4.0) * dy + 2.0, (1.5 * dy - 2.5) * dy * dy + 1.0, dy < 1.0);
  }
  var c = vec3f(0.0); var lo = vec3f(1e9); var top = vec3f(0.0);
  for (var j = 0; j < 4; j++) { for (var i = 0; i < 4; i++) {
    let s = textureLoad(base, clamp(b + vec2i(i - 1, j - 1), vec2i(0), hi), 0).rgb;
    c += s * wx[i] * wy[j];
    lo = min(lo, s); top = max(top, s);
  } }
  return clamp(c, lo, top);
}
fn photo(uv: vec2f) -> vec3f {
  if (u.src.w > 0.5) { return cubic(uv); }
  if (u.src.z < 0.02) { return atLod(uv, 0.0); }
  let q = u.m * 0.25;
  let a = vec2f(q.x + q.y, q.z + q.w);
  let b = vec2f(q.x - q.y, q.z - q.w);
  let l = u.src.z - 1.0;
  return 0.25 * (atLod(uv + a, l) + atLod(uv - a, l) + atLod(uv + b, l) + atLod(uv - b, l));
}
fn smoothPhoto(uv: vec2f, radius: f32) -> vec3f {
  let l = max(log2(max(radius, 1e-3)), 0.0);
  let d = radius * 1.4 / u.src.xy;
  var c = atLod(uv, l) * 2.0;
  for (var i = 0; i < 8; i++) {
    let a = TAU * f32(i) / 8.0;
    c += atLod(uv + vec2f(cos(a), sin(a)) * d, l);
  }
  return c / 10.0;
}
// Smooth upsampling of the whole-image glow maps
fn spline(t: texture_2d<f32>, uv: vec2f) -> vec4f {
  let n = vec2f(textureDimensions(t));
  let p = uv * n - 0.5;
  let f = fract(p); let b = floor(p);
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let w3 = f * f * f / 6.0;
  let w2 = 1.0 - w0 - w1 - w3;
  let g0 = w0 + w1; let g1 = w2 + w3;
  let h0 = (b - 0.5 + w1 / g0 ) / n; let h1 = (b + 1.5 + w3 / g1) / n;
  return g0.y * (g0.x * textureSampleLevel(t, samp, vec2f(h0.x, h0.y), 0.0) + g1.x * textureSampleLevel(t, samp, vec2f(h1.x, h0.y), 0.0))
       + g1.y * (g0.x * textureSampleLevel(t, samp, vec2f(h0.x, h1.y), 0.0) + g1.x * textureSampleLevel(t, samp, vec2f(h1.x, h1.y), 0.0));
}

// ---- grain ----------------------------------------------------------------
fn pcg4(vin: vec4u) -> vec4u {
  var v = vin * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4u(16u));
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return v;
}
fn unit(v: vec4u) -> vec4f { return vec4f(v >> vec4u(8u)) / 16777216.0; }

// x = brightness, yz = the same grains with random signs, used as red and blue differences
fn grains(p: vec2f, r: f32, s: f32, seed: u32) -> vec3f {
  let c = CELL * r;
  if (s > 0.95 * c) { return vec3f(0.0); }
  let q = p / c;
  let home = vec2i(floor(q));
  let f = q - floor(q);
  let elong = u.g1.w;
  let rough = u.g2.x;
  let reach = (r * exp(u.g0.y) * u.g0.z * (1.0 + rough) * mix(1.0, elong, 0.6) + 2.6 * s) / c;
  let n = i32(clamp(ceil(reach), 1.0, 2.0));
  var sum = vec3f(0.0);
  for (var j = -n; j <= n; j++) { for (var i = -n; i <= n; i++) {
    // nearest possible distance to this cell
    let o = vec2f(f32(i), f32(j)) - f;
    let near = max(max(o, -o - 1.0), vec2f(0.0));
    if (dot(near, near) > reach * reach) { continue; }
    let cell = home + vec2i(i, j);
    for (var k = 0u; k < GRAINS; k++) {
      let h = pcg4(vec4u(bitcast<vec2u>(cell), k, seed));
      let a = unit(h);
      let d0 = (o + a.xy) * c;
      let rad = r * u.g0.z * exp(u.g0.y * (2.0 * a.z - 1.0));
      let lim = rad * (1.0 + rough) * elong + 3.0 * s;
      let dd = dot(d0, d0);
      if (dd > lim * lim) { continue; }
      let ang = a.w * TAU;
      let cs = vec2f(cos(ang), sin(ang));
      let d1 = vec2f(d0.x * cs.x + d0.y * cs.y, -d0.x * cs.y + d0.y * cs.x);
      let e = 1.0 + (elong - 1.0) * f32(h.x & 255u) / 255.0;
      let s4 = 4.0 * s * s; let r2 = rad * rad;
      let ax = sqrt((r2 * e * e + s4) / (r2 + s4));
      let ay = sqrt((r2 / (e * e) + s4) / (r2 + s4));
      let d2 = vec2f(d1.x / ax, d1.y / ay);
      let d = length(d2);
      // irregular edge: 2nd, 3rd and 5th harmonics with random phases
      let z = d2 / max(d, 1e-9);
      let z2 = vec2f(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y);
      let z3 = vec2f(z2.x * z.x - z2.y * z.y, z2.x * z.y + z2.y * z.x);
      let z5 = vec2f(z3.x * z2.x - z3.y * z2.y, z3.x * z2.y + z3.y * z2.x);
      let ph = vec3f(vec3u(h.y & 255u, h.z & 255u, h.w & 255u)) / 255.0 * TAU;
      let wob = 0.35 * (z2.x * cos(ph.x) + z2.y * sin(ph.x)) + 0.4 * (z3.x * cos(ph.y) + z3.y * sin(ph.y)) + 0.3 * (z5.x * cos(ph.z) + z5.y * sin(ph.z));
      let rr = rad * (1.0 + rough * wob);
      let uv = vec2f(d / (rr + 3.0 * s), s / (rr + s));
      if (uv.x >= 1.0) { continue; }
      sum += textureSampleLevel(disc, samp, (uv * vec2f(127.0, 63.0) + 0.5) / vec2f(128.0, 64.0), 0.0).r / (ax * ay) * vec3f(1.0, f32(h.y & 1u) * 2.0 - 1.0, f32(h.z & 1u) * 2.0 - 1.0);
    }
  } }
  // fades out where the footprint covers whole cells
  return (sum - vec3f(u.g1.x, 0.0, 0.0)) * (1.0 - smoothstep(0.6 * c, 0.95 * c, s));
}

// Coarse unevenness: bands of random dipoles, no energy at zero frequency
fn bands(p: vec2f, r: f32, s: f32, seed: u32) -> f32 {
  let c0 = CELL * r * 1.3;
  let first = max(0, i32(floor(log2(max(s / (1.3 * c0), 1e-6)))));
  var sum = 0.0;
  for (var b = first; b < first + 5; b++) {
    let c = c0 * exp2(f32(b));
    let rot = 0.61 + 1.97 * f32(b);
    let cr = cos(rot); let sr = sin(rot);
    let q = vec2f(p.x * cr - p.y * sr, p.x * sr + p.y * cr) / c;
    let home = vec2i(floor(q));
    let f = q - floor(q);
    let k = 0.3; let ss = s / c;
    let w2 = k * k + ss * ss;
    let gain = (k * k / w2) * (k * k / w2) / k * (1.0 + 1.6 * max(ss - 0.25, 0.0));
    var v = 0.0;
    for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
      let h = unit(pcg4(vec4u(bitcast<vec2u>(home + vec2i(i, j)), 77u + u32(b), seed)));
      let d = vec2f(f32(i), f32(j)) + h.xy - f;
      let dd = dot(d, d);
      if (dd >= 1.0) { continue; }
      let a = h.z * TAU;
      let win = (1.0 - dd) * (1.0 - dd);
      v += (d.x * cos(a) + d.y * sin(a)) * exp(-0.5 * dd / w2) * win;
    } }
    let clump = 1.0 + u.g2.y * 2.5 * exp(-0.5 * f32(b * b));
    sum += v * gain * clump * r / c;
  }
  return sum * u.g1.y * BAND;
}
const BAND = 5.0;

fn field(p: vec2f, r: f32, foot: f32, seed: u32) -> vec3f {
  let s = sqrt(foot * foot + u.g1.z * u.g1.z * r * r);
  var g = grains(p, r, s, seed);
  g.x += bands(p, r, s, seed);
  // Zoomed out, single grains fade and bands carry the colour variation too
  let gone = smoothstep(0.6 * CELL * r, 0.95 * CELL * r, s);
  if (gone > 0.0 && u.col.x * u.col.z > 0.0) {
    let w = sqrt(gone * (2.0 - gone));
    g.y += w * bands(p, r, s, seed + (1u << 24u));
    g.z += w * bands(p, r, s, seed + (2u << 24u));
  }
  return g * u.g2.w;
}
var<private> here: vec2f; // output pixel
fn sized(p: vec2f, l: i32, foot: f32) -> vec3f {
  if (STORED) { return textureSampleLevel(grainT, samp, here / u.grid.zw / vec2f(textureDimensions(grainT)), l - i32(u.grid.x), 0.0).rgb; }
  return field(p, u.g0.x * exp2(f32(l)), foot, u32(u.misc.x) * 16u + 8u + u32(l + 2));
}
// Size changes with tone by cross-fading neighbouring sizes, so grains never stretch
fn grainAt(p: vec2f, sizeStops: f32, foot: f32) -> vec3f {
  let l = floor(sizeStops); let f = sizeStops - l;
  var g = vec3f(0.0);
  if (f < 0.999) { g += sqrt(1.0 - f) * sized(p, i32(l), foot); }
  if (f > 0.001) { g += sqrt(f) * sized(p, i32(l) + 1, foot); }
  return g;
}
// Share of grain contrast that survives a blur of width s
fn kept(s: f32, r: f32) -> f32 {
  let a2 = 0.25 * u.g1.y * u.g1.y / (u.g1.x * 3.14159) * r * r * (1.0 + 0.8 * u.g2.y);
  return 1.14 / (1.0 + s * s / a2);
}

// Soft ceiling for bright specks. sd = strength of the full-size grain, so every zoom shows the same picture
fn capped(g: vec3f, sd: vec3f) -> vec3f {
  if (u.mode.y <= 0.0) { return g; }
  let w = 0.5 * u.mode.y * sd;
  return select(g, w + w * (1.0 - exp(-max(g - w, vec3f(0.0)) / w)), g > w) + u.mode.z * sd;
}
fn fullSd(soft: f32, r: f32) -> f32 { return sqrt(kept(sqrt(soft * soft + u.mode.w * u.mode.w), r)); }

// ---- recovery ----------------------------------------------------------------
// A clipped channel follows the ones that survived, in the colour found nearby.
// Close to white nothing is certain any more, so it stays white.
fn unclipped(c: vec3f, uv: vec2f) -> vec3f {
  let clip = smoothstep(vec3f(0.93), vec3f(0.99), c);
  let lost = max(clip.r, max(clip.g, clip.b));
  if (lost <= 0.0) { return c; }
  let near = spline(intactT, uv);
  let ok = 1.0 - clip;
  let known = dot(near.rgb, ok);
  if (near.a < 1e-4 || known <= 1e-6) { return c; }
  let est = near.rgb * dot(c, ok) / known;
  let sure = 1.0 - smoothstep(0.35, 0.85, min(c.r, min(c.g, c.b)));
  return c + u.rec.x * sure * clip * clamp(est - c, vec3f(0.0), vec3f(1.5));
}
// How much of the glow recovered whites refuse, so it cannot burn them out again.
// Darker surroundings still get all of it.
var<private> hold: f32 = 0.0;
fn recovery(c: vec3f, uv: vec2f) -> f32 {
  let t = log2((max(dot(c, vec3f(0.3, 0.59, 0.11)), 0.0) + O) / 0.18);
  let ab = spline(shapeT, uv).rg;
  let m = ab.r * t + ab.g; // large shapes
  let d = t - m;
  hold = u.rec.x * smoothstep(0.2, 1.9, m);
  let over = u.rec.z;
  // Whites: light beyond white comes back below it, near-white makes room for its detail
  let white = u.rec.w;
  let bend = white - 0.9;
  let near = smoothstep(0.2, bend, m) - 0.85 * smoothstep(bend, white, m);
  let down = over * smoothstep(-0.5, white + over, m) + 0.9 * min(1.0, (bend - 0.2) / 1.7) / (1.0 + over) * near;
  // Blacks: the darkest detail comes up, black itself stays
  let up = 1.8 * smoothstep(1.0, 4.0, -m) * (1.0 - 0.85 * smoothstep(4.0, 6.64, -m));
  return u.rec.x * (0.6 * d * smoothstep(0.5, 1.9, m) - down) + u.rec.y * (up + 0.3 * d * smoothstep(1.5, 4.0, -m) * (1.0 - smoothstep(5.0, 6.5, -m)));
}

// ---- dodge and burn: extra light in stops -----------------------------------
fn areaStops(uv: vec2f) -> f32 {
  var sum = 0.0;
  if (u.area.y > 0.5) { sum = spline(brushT, uv).x; }
  let p = uv * u.src.xy / max(u.src.x, u.src.y);
  for (var i = 0; i < i32(u.area.x); i++) {
    let a = u.shapes[i * 3]; let b = u.shapes[i * 3 + 1]; let c = u.shapes[i * 3 + 2];
    if (a.x < 0.5) {
      let d = b.zw - b.xy;
      sum += a.y * (1.0 - smoothstep(0.0, 1.0, dot(p - b.xy, d) / max(dot(d, d), 1e-9)));
    } else {
      let d = p - b.xy;
      let q = vec2f(d.x * c.x + d.y * c.y, -d.x * c.y + d.y * c.x) / b.zw;
      let m = 1.0 - smoothstep(1.0 - max(a.z, 0.005), 1.0, length(q));
      sum += a.y * select(m, 1.0 - m, a.w > 0.5);
    }
  }
  return sum;
}

const LUMA = vec3f(0.3, 0.59, 0.11);
// at = position in the crop, 0..1
fn vignette(at: vec2f) -> f32 {
  if (u.fin.x == 0.0) { return 0.0; }
  let ctr = at * 2.0 - 1.0;
  return u.fin.x * smoothstep(mix(0.15, 0.75, u.fin.y), 1.15, length(ctr) * 0.70711);
}
fn film3(x: vec3f) -> vec3f { return vec3f(film(x.r), film(x.g), film(x.b)); }
fn print3(y: vec3f) -> vec3f { return vec3f(toLin(print(y.r)), toLin(print(y.g)), toLin(print(y.b))); }

// Value for a hue from eight colour sliders. Neighbouring colours blend smoothly.
fn byHue(lab: vec3f, a: vec4f, b: vec4f) -> f32 {
  let deg = fract(atan2(lab.z, lab.y) / TAU) * 360.0;
  var at = array<f32, 9>(25.0, 60.0, 105.0, 142.0, 195.0, 258.0, 300.0, 340.0, 385.0);
  var v = array<f32, 9>(a.x, a.y, a.z, a.w, b.x, b.y, b.z, b.w, a.x);
  let h = select(deg, deg + 360.0, deg < 25.0);
  var i = 0;
  while (i < 7 && h >= at[i + 1]) { i++; }
  return mix(v[i], v[i + 1], smoothstep(at[i], at[i + 1], h));
}
// Greys have no colour to act on, and colour in near-black is mostly noise
fn colourful(c: vec3f, lab: vec3f) -> f32 {
  let s = length(lab.yz) / max(lab.x, 1e-4);
  let l = dot(c, LUMA);
  return s * s / (s * s + 0.0025) * l / (l + 0.002);
}
// B&W colour sliders: stops of extra light for this colour
fn hueStops(c: vec3f) -> f32 {
  let lab = toLab(c);
  return 2.0 * byHue(lab, u.hueA, u.hueB) * colourful(c, lab);
}
// Colour photos: vibrance, then hue, saturation and brightness by colour
fn graded(c: vec3f) -> vec3f {
  let lab = toLab(c);
  let much = colourful(c, lab);
  let q = pow(max(c, vec3f(1e-9)), vec3f(1.0 / 3.0));
  let full = 1.0 - min(q.r, min(q.g, q.b)) / max(q.r, max(q.g, q.b));
  let skin = cos(clamp((atan2(lab.z, lab.y) - 0.96) / 0.61, -1.0, 1.0) * 1.5708); // around 55 degrees
  let vib = 1.0 + u.grade.y * (1.0 - full) * (1.0 - 0.6 * skin * skin);
  let chroma = max(vib * (1.0 + byHue(lab, u.satA, u.satB)), 0.0);
  let a = 0.5236 * byHue(lab, u.turnA, u.turnB) * much;
  let ab = chroma * vec2f(lab.y * cos(a) - lab.z * sin(a), lab.y * sin(a) + lab.z * cos(a));
  var rgb = fromLab(vec3f(lab.x, ab));
  if (any(rgb < vec3f(0.0))) {
    // More colour than light can have: less colour, same hue
    var lo = 0.0; var hi = 1.0;
    for (var i = 0; i < 7; i++) {
      let k = 0.5 * (lo + hi);
      if (all(fromLab(vec3f(lab.x, ab * k)) >= vec3f(0.0))) { lo = k; } else { hi = k; }
    }
    rgb = max(fromLab(vec3f(lab.x, ab * lo)), vec3f(0.0));
  }
  return rgb * exp2(2.0 * byHue(lab, u.lumA, u.lumB) * much);
}

fn mono(c: vec3f, uv: vec2f, at: vec2f, mm: vec2f, lift: f32) -> f32 {
  let foot = u.g2.z;
  var e = max(dot(c, u.mixw.xyz), 0.0);
  if (u.dyeX.z > 0.0) { e *= exp2(hueStops(max(c, vec3f(0.0)))); }
  // clarity and halation maps
  if (u.glow.x > 0.0 || u.glow.y > 0.0) {
    let a = spline(auxT, uv);
    e = max((e + O) * exp2(a.r) - O, 0.0);
    e += (1.0 - hold) * u.glow.x * max(a.g, 0.0);
  }
  let x = log2((e + O) / 0.18) + lift;
  if (u.mode.x == 2.0) { return toEnc(clamp(exp2(x) * 0.18 - O, 0.0, 1.0)); }

  // film, vignette as print burn-in, grain in density, print
  var y = film(x);
  y -= vignette(at);
  var lin = toLin(print(y));
  let amp = u.g0.w;
  if (amp > 0.0) {
    let tone = print(y);
    let a = amp * curve(FILM_N + PRINT_N, RESP_N, tone);
    if (a > 1e-4) {
      let st = curve(FILM_N + PRINT_N + RESP_N, RESP_N, tone);
      let g = grainAt(mm, st, foot).x;
      let r = u.g0.x * exp2(st);
      let soft = u.g1.z * r;
      // Grain too fine for this pixel still shifts the average tone
      let hidden = sqrt(max(kept(soft, r) - kept(sqrt(soft * soft + foot * foot), r), 0.0)) * 1.732;
      let q = y + a * capped(vec3f(g, g + hidden, g - hidden), vec3f(fullSd(soft, r)));
      lin = 0.6667 * toLin(print(q.x)) + 0.16667 * (toLin(print(q.y)) + toLin(print(q.z)));
    }
  }
  return lin;
}

// Colour film: every layer has the same curve, so contrast also deepens colour.
fn colour(light: vec3f, uv: vec2f, at: vec2f, mm: vec2f, lift: f32) -> vec3f {
  let foot = u.g2.z;
  let l0 = dot(light, LUMA);
  var c = max(vec3f(l0) + (light - l0) * u.col.y, vec3f(0.0));
  if (u.glow.x > 0.0 || u.glow.y > 0.0) {
    let a = spline(auxT, uv);
    c = max((c + O) * exp2(a.r) - O, vec3f(0.0));
    c += (1.0 - hold) * u.glow.x * max(a.g, 0.0) * mix(vec3f(1.0), vec3f(2.2, 0.5, 0.409), u.col.w);
  }
  let burn = vignette(at);
  let y = film3(log2((c + O) / 0.18) + lift) - burn;
  let amp = u.g0.w;
  if (amp <= 0.0) { return print3(y); }
  // Strength and size follow brightness, not single channels, so grain adds no colour cast
  let tone = print(film(log2((dot(c, LUMA) + O) / 0.18) + lift) - burn);
  let a = amp * curve(FILM_N + PRINT_N, RESP_N, tone);
  if (a <= 1e-4) { return print3(y); }
  let st = curve(FILM_N + PRINT_N + RESP_N, RESP_N, tone);
  // Colour differences cancel out in brightness: the visible pattern stays the one from B&W
  let k = 0.7 * u.col.z;
  let n = grainAt(mm, st, foot);
  let g = n.x + k * vec3f(n.y, -(LUMA.r * n.y + LUMA.b * n.z) / LUMA.g, n.z);
  let rad = u.g0.x * exp2(st);
  let soft = u.g1.z * rad;
  let wide = sqrt(1.0 + k * k * vec3f(1.0, 0.293, 1.0));
  let hidden = sqrt(max(kept(soft, rad) - kept(sqrt(soft * soft + foot * foot), rad), 0.0)) * 1.732 * wide;
  let sd = fullSd(soft, rad) * wide;
  return 0.6667 * print3(y + a * capped(g, sd)) + 0.16667 * (print3(y + a * capped(g + hidden, sd)) + print3(y + a * capped(g - hidden, sd)));
}

// ---- tint (OKLab, so tones keep their lightness and blends stay clean) ------
fn toLab(c: vec3f) -> vec3f {
  let m = vec3f(dot(c, vec3f(0.4122214708, 0.5363325363, 0.0514459929)), dot(c, vec3f(0.2119034982, 0.6806995451, 0.1073969566)), dot(c, vec3f(0.0883024619, 0.2817188376, 0.6299787005)));
  let q = pow(max(m, vec3f(0.0)), vec3f(1.0 / 3.0));
  return vec3f(dot(q, vec3f(0.2104542553, 0.7936177850, -0.0040720468)), dot(q, vec3f(1.9779984951, -2.4285922050, 0.4505937099)), dot(q, vec3f(0.0259040371, 0.7827717662, -0.8086757660)));
}
fn fromLab(l: vec3f) -> vec3f {
  let q = vec3f(l.x + 0.3963377774 * l.y + 0.2158037573 * l.z, l.x - 0.1055613458 * l.y - 0.0638541728 * l.z, l.x - 0.0894841775 * l.y - 1.2914855480 * l.z);
  let m = q * q * q;
  return vec3f(dot(m, vec3f(4.0767416621, -3.3077115913, 0.2309699292)), dot(m, vec3f(-1.2684380046, 2.6097574011, -0.3413193965)), dot(m, vec3f(-0.0041960863, -0.7034186147, 1.7076147010)));
}
fn shows(c: vec3f) -> bool { return all(c >= vec3f(-0.00001)) && all(c <= vec3f(1.0005)); }
fn dyed(rgb: vec3f) -> vec3f {
  let src = toLab(clamp(rgb, vec3f(0.0), vec3f(1.0)));
  let t = clamp(src.x, 0.0, 1.0);
  var lab = vec3f(t, u.dyeAB.xy * 2.0 * sqrt(t * (1.0 - t)));
  if (u.dye.x > 1.5) { lab = vec3f(mix(u.dye.z, u.dye.w, t), mix(u.dyeAB.xy, u.dyeAB.zw, pow(t, u.dyeX.x)));
    lab = mix(lab, vec3f(1.0, 0.0, 0.0), u.dyeX.y * smoothstep(0.87, 1.0, t)); }
  lab = mix(src, lab, u.dye.y);
  let full = fromLab(lab);
  if (shows(full)) { return full; }
  // Too colourful for the screen: less colour, same hue and lightness
  var lo = 0.0; var hi = 1.0;
  for (var i = 0; i < 7; i++) {
    let k = 0.5 * (lo + hi);
    if (shows(fromLab(vec3f(lab.x, lab.yz * k)))) { lo = k; } else { hi = k; }
  }
  return fromLab(vec3f(lab.x, lab.yz * lo));
}

struct Layer { @builtin(position) pos: vec4f, @location(0) @interpolate(flat) size: i32 };
@vertex fn vsGrain(@builtin(vertex_index) i: u32, @builtin(instance_index) layer: u32) -> Layer {
  return Layer(cover(i), i32(u.grid.x) + i32(layer));
}
@fragment fn fsGrain(v: Layer) -> @location(0) vec4f {
  let px = v.pos.xy * u.grid.zw;
  let uv = vec2f(dot(u.m.xy, px), dot(u.m.zw, px)) + u.t.xy;
  let rim = 4.0 * vec2f(length(u.m.xy), length(u.m.zw)) * max(u.grid.z, u.grid.w);
  if (any(uv < -rim) || any(uv > 1.0 + rim)) { return vec4f(0.0); }
  return vec4f(field(uv * u.t.zw, u.g0.x * exp2(f32(v.size)), u.g2.z, u32(u.misc.x) * 16u + 8u + u32(v.size + 2)), 0.0);
}

@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  here = pos.xy;
  let px = pos.xy + u.misc.zw;
  let uv = vec2f(dot(u.m.xy, px), dot(u.m.zw, px)) + u.t.xy;
  let mm = uv * u.t.zw;
  let foot = u.g2.z;
  if (u.mode.x == 1.0) { return vec4f(grainAt(mm, 0.0, foot).x, 0.0, 0.0, 1.0); }
  let at = u.crop.xy + px * u.crop.zw;
  let edge = 0.5 / u.src.xy;
  if (any(uv < -edge) || any(uv > 1.0 + edge) || (u.dyeX.w < 0.5 && (any(at < vec2f(-1e-5)) || any(at > vec2f(1.00001))))) { return vec4f(vec3f(u.glow.w), 1.0); }

  // light through the lens
  var c = photo(uv);
  if (u.mode.x == 3.0) { return vec4f(clamp(vec3f(toEnc(c.r), toEnc(c.g), toEnc(c.b)), vec3f(0.0), vec3f(1.0)), 1.0); }
  let sharp = u.wb.w;
  var lift = 0.0;
  if (sharp != 0.0) {
    let soft = smoothPhoto(uv, u.glow.z * (1.0 + 2.0 * max(-sharp, 0.0)));
    if (sharp < 0.0) { c = mix(c, soft, -sharp); }
    else {
      let k = vec3f(0.3, 0.59, 0.11);
      lift = sharp * clamp(log2((dot(c, k) + O) / (dot(soft, k) + O)), -0.6, 0.6);
    }
  }
  if (u.rec.x > 0.0) { c = unclipped(c, uv); }
  c *= u.wb.rgb;
  if (u.rec.x + u.rec.y > 0.0) { c *= exp2(recovery(c, uv)); }
  if (u.mixw.w > 0.0) { c += (1.0 - hold) * u.mixw.w * spline(bloomT, uv).rgb; }
  if (u.flare.w > 0.5) { c += u.flare.rgb * spline(flareT, uv).rgb; }
  var stops = 0.0;
  if (u.area.x + u.area.y > 0.0) { stops = areaStops(uv); c *= exp2(stops); }
  if (u.mode.x == 4.0) { return vec4f(c, 1.0); }
  if (u.grade.x > 0.5) { c = graded(max(c, vec3f(0.0))); }
  let inColour = u.col.x > 0.5 && u.mode.x != 2.0;
  var lin3 = vec3f(0.0);
  if (inColour) { lin3 = colour(c, uv, at, mm, lift); }
  else { lin3 = vec3f(mono(c, uv, at, mm, lift)); }
  if (u.mode.x == 2.0) { return vec4f(lin3, 1.0); }

  // toning and paper
  let enc = toEnc(select(lin3.x, dot(lin3, LUMA), inColour));
  let tint = mix(mix(vec3f(1.0), u.tintS.rgb, u.tintS.w), mix(vec3f(1.0), u.tintH.rgb, u.tintH.w), smoothstep(0.1, 0.9, enc));
  let white = 1.0 - 0.35 * u.fin.z; let black = 0.06 * u.fin.w;
  var rgb = (black + (white - black) * lin3) * tint;
  if (u.dye.x > 0.5 && u.dye.y > 0.0) { rgb = dyed(rgb); }
  var o = vec3f(toEnc(rgb.r), toEnc(rgb.g), toEnc(rgb.b));
  if (u.area.z > 0.5) { o = mix(o, select(vec3f(0.15, 0.45, 1.0), vec3f(1.0, 0.55, 0.1), stops > 0.0), min(abs(stops), 1.0) * 0.6); }
  if (u.misc.y > 0.0) {
    let n = unit(pcg4(vec4u(vec2u(px), 91u, 3u)));
    o += (n.x + n.y - 1.0) * u.misc.y;
  }
  return vec4f(clamp(o, vec3f(0.0), vec3f(1.0)), 1.0);
}
