// Whole-image maps at a fixed size, so glow and clarity never depend on resolution.
struct P { a: vec4f, b: vec4f, c: vec4f, d: vec4f };
@group(0) @binding(0) var<uniform> p: P;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var tA: texture_2d<f32>;
@group(0) @binding(3) var tB: texture_2d<f32>;
@group(0) @binding(4) var tC: texture_2d<f32>;
@group(0) @binding(5) var tD: texture_2d<f32>;
@group(0) @binding(6) var dst: texture_storage_2d<rgba16float, write>;
const O = 0.0018;
const LUMA = vec3f(0.3, 0.59, 0.11);
fn stops(e: f32) -> f32 { return log2((max(e, 0.0) + O) / 0.18); }
fn enc(l: f32) -> f32 { return pow(max(l, 0.0), 1.0 / 2.2); }
fn uvOf(id: vec2u) -> vec2f { return (vec2f(id) + 0.5) / vec2f(textureDimensions(dst)); }
fn spline(t: texture_2d<f32>, uv: vec2f) -> vec4f {
  let n = vec2f(textureDimensions(t));
  let q = uv * n - 0.5;
  let f = fract(q); let b = floor(q);
  let w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
  let w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let w3 = f * f * f / 6.0; let w2 = 1.0 - w0 - w1 - w3;
  let g0 = w0 + w1; let g1 = w2 + w3;
  let h0 = (b - 0.5 + w1 / g0) / n; let h1 = (b + 1.5 + w3 / g1) / n;
  return g0.y * (g0.x * textureSampleLevel(t, samp, vec2f(h0.x, h0.y), 0.0) + g1.x * textureSampleLevel(t, samp, vec2f(h1.x, h0.y), 0.0))
       + g1.y * (g0.x * textureSampleLevel(t, samp, vec2f(h0.x, h1.y), 0.0) + g1.x * textureSampleLevel(t, samp, vec2f(h1.x, h1.y), 0.0));
}
fn inside(id: vec2u) -> bool { return all(id < textureDimensions(dst)); }

// a: rgb gains, lod   (tA = base, tB = pyramid)
@compute @workgroup_size(8, 8) fn scene(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let uv = uvOf(id.xy);
  let h = 0.25 / vec2f(textureDimensions(dst));
  let l = p.a.w - 1.0;
  var c = vec3f(0.0);
  for (var i = 0u; i < 4u; i++) {
    let q = uv + h * (vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0 - 1.0);
    let b = textureSampleLevel(tA, samp, q, 0.0).rgb;
    c += select(select(mix(b, textureSampleLevel(tB, samp, q, 0.0).rgb, l), b, l <= 0.0), textureSampleLevel(tB, samp, q, l - 1.0).rgb, l >= 1.0);
  }
  textureStore(dst, id.xy, vec4f(c * 0.25 * p.a.rgb, 1.0));
}
// ---- recovery: a guided filter splits tone into large shapes and detail, without halos ----
@compute @workgroup_size(8, 8) fn tones(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let t = stops(dot(textureLoad(tA, id.xy, 0).rgb, LUMA));
  textureStore(dst, id.xy, vec4f(t, t * t, 0.0, 1.0));
}
// tA = blurred tones
@compute @workgroup_size(8, 8) fn shapes(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let m = textureLoad(tA, id.xy, 0).rg;
  let v = max(m.y - m.x * m.x, 0.0);
  let a = v / (v + 0.05);
  textureStore(dst, id.xy, vec4f(a, m.x * (1.0 - a), 0.0, 1.0));
}
// Colour of everything that is not clipped, to spread into what is. a: rgb gains of the scene
@compute @workgroup_size(8, 8) fn intact(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let c = textureLoad(tA, id.xy, 0).rgb / p.a.rgb;
  let w = 1.0 - smoothstep(0.88, 0.97, max(c.r, max(c.g, c.b)));
  textureStore(dst, id.xy, 100.0 * vec4f(c * w, w)); // scaled: far away only tiny shares are left
}
// highlights for bloom. a: threshold, knee, expansion
@compute @workgroup_size(8, 8) fn bright(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let c = textureLoad(tA, id.xy, 0).rgb;
  let v = enc(dot(c, LUMA));
  let w = smoothstep(p.a.x - p.a.y, p.a.x + p.a.y + 1e-3, v);
  textureStore(dst, id.xy, vec4f(c * w * (1.0 + 6.0 * p.a.z * smoothstep(0.8, 1.0, v)), 1.0));
}
@compute @workgroup_size(8, 8) fn down(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  textureStore(dst, id.xy, textureSampleLevel(tA, samp, uvOf(id.xy), 0.0));
}
// a: direction xy, sigma
@compute @workgroup_size(8, 8) fn blur(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let hi = vec2i(textureDimensions(tA)) - 1;
  let n = i32(ceil(3.0 * p.a.z));
  var s = vec4f(0.0); var w = 0.0;
  for (var i = -n; i <= n; i++) {
    let g = exp(-0.5 * f32(i * i) / (p.a.z * p.a.z));
    s += g * textureLoad(tA, clamp(vec2i(id.xy) + i * vec2i(p.a.xy), vec2i(0), hi), 0);
    w += g;
  }
  textureStore(dst, id.xy, s / w);
}
// a: weights
@compute @workgroup_size(8, 8) fn gather(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let uv = uvOf(id.xy);
  var s = vec4f(0.0);
  if (p.a.x > 0.0) { s += p.a.x * spline(tA, uv); }
  if (p.a.y > 0.0) { s += p.a.y * spline(tB, uv); }
  if (p.a.z > 0.0) { s += p.a.z * spline(tC, uv); }
  if (p.a.w > 0.0) { s += p.a.w * spline(tD, uv); }
  textureStore(dst, id.xy, max(s, vec4f(-100.0)));
}
// scene + bloom -> tone in stops. a: weights, bloom strength
@compute @workgroup_size(8, 8) fn mono(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let c = textureLoad(tA, id.xy, 0).rgb + p.a.w * textureLoad(tB, id.xy, 0).rgb * step(1e-6, p.a.w);
  textureStore(dst, id.xy, vec4f(stops(dot(c, p.a.xyz)), 0.0, 0.0, 1.0));
}
// squared distance from the local mean (tA tone, tB mean)
@compute @workgroup_size(8, 8) fn spread(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let m = textureLoad(tB, id.xy, 0).r;
  let d = textureLoad(tA, id.xy, 0).r - m;
  textureStore(dst, id.xy, vec4f(min(d * d, 64.0), m, 0.0, 1.0));
}
// clarity gain in stops and halation source.
// tA tone, tB mean, tC spread. a: amount, range, protect. b: halation threshold, expansion, on
@compute @workgroup_size(8, 8) fn local(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  let t = textureLoad(tA, id.xy, 0).r;
  var gain = 0.0;
  if (p.a.x != 0.0) {
    let m = textureLoad(tB, id.xy, 0).r;
    let v = textureLoad(tC, id.xy, 0).r;
    let eps = 3.0 * pow(0.023, p.a.z);
    let edge = v * v / (v * v + eps * eps);
    let d = (t - m) * (1.0 - edge);
    let mid = exp(-0.5 * pow((t + 0.7) / mix(1.0, 5.0, p.a.y), 2.0));
    gain = p.a.x * mid * d / (1.0 + 0.5 * abs(d));
  }
  var h = 0.0;
  if (p.b.z > 0.0) {
    let e = max(0.18 * exp2(t + gain) - O, 0.0);
    let v = enc(e);
    h = e * smoothstep(p.b.x - 0.12, p.b.x + 0.12, v) * (1.0 + 6.0 * p.b.y * smoothstep(0.8, 1.0, v));
  }
  textureStore(dst, id.xy, vec4f(gain, h, 0.0, 1.0));
}
// tA gain, tB blurred halation
@compute @workgroup_size(8, 8) fn join(@builtin(global_invocation_id) id: vec3u) {
  if (!inside(id.xy)) { return; }
  textureStore(dst, id.xy, vec4f(textureLoad(tA, id.xy, 0).r, textureLoad(tB, id.xy, 0).g, 0.0, 1.0));
}
