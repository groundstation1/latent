struct Surf { z: f32, r: f32, ap: f32, tuned: f32, n: array<vec4f, 2> };
struct P {
  light: vec2f, half: vec2f, // film mm from the centre
  focal: f32, film: f32, stop: f32, fnum: f32,
  count: f32, coating: f32, blades: f32, sun: f32,
  ghosts: f32, star: f32, haze: f32, grid: f32,
  surf: array<Surf, 16>,
  pairs: array<vec4f, 80>,
  waves: array<vec4f, 6>, // share of red, green and blue; wavelength in micrometres
  detail: vec4f,          // wavelengths in use, film mm per pixel
};
@group(0) @binding(0) var<storage, read> p: P;
const PI = 3.14159265;

struct Ray { o: vec3f, d: vec3f, w: f32, rel: f32, s0: vec2f, s1: vec2f, s2: vec2f, passes: i32 };

// Share of light reflected. Coating: one quarter-wave layer, exact thin-film formula for each polarisation.
fn mirror(c0: f32, n0: f32, n2: f32, tuned: f32, l: f32) -> f32 {
  let s0 = sqrt(max(1.0 - c0 * c0, 0.0));
  let s2 = s0 * n0 / n2;
  if (s2 >= 1.0) { return 1.0; }
  let c2 = sqrt(1.0 - s2 * s2);
  let rs = (n0 * c0 - n2 * c2) / (n0 * c0 + n2 * c2);
  let rp = (n2 * c0 - n0 * c2) / (n2 * c0 + n0 * c2);
  let bare = 0.5 * (rs * rs + rp * rp);
  // Glass cemented to glass has no coating
  if (min(n0, n2) > 1.01 || p.coating <= 0.0) { return bare; }
  let n1 = max(sqrt(n0 * n2), 1.38);
  let s1 = min(s0 * n0 / n1, 0.9999);
  let c1 = sqrt(1.0 - s1 * s1);
  let phase = cos(PI * tuned / l * c1);
  let a = vec2f((n0 * c0 - n1 * c1) / (n0 * c0 + n1 * c1), (n1 * c0 - n0 * c1) / (n1 * c0 + n0 * c1));
  let b = vec2f((n1 * c1 - n2 * c2) / (n1 * c1 + n2 * c2), (n2 * c1 - n1 * c2) / (n2 * c1 + n1 * c2));
  let R = (a * a + b * b + 2.0 * a * b * phase) / (1.0 + a * a * b * b + 2.0 * a * b * phase);
  return mix(bare, 0.5 * (R.x + R.y), p.coating);
}
// One surface. back = the ray travels towards the front of the lens.
fn cross_(ray: ptr<function, Ray>, i: i32, back: bool, bounce: bool, ch: i32) {
  let s = p.surf[i];
  if (s.r == 0.0) {
    let t = (s.z - (*ray).o.z) / (*ray).d.z;
    (*ray).o += t * (*ray).d;
    let q = (*ray).o.xy / p.stop;
    if ((*ray).passes == 0) { (*ray).s0 = q; } else if ((*ray).passes == 1) { (*ray).s1 = q; } else { (*ray).s2 = q; }
    (*ray).passes++;
    return;
  }
  let ctr = vec3f(0.0, 0.0, s.z + s.r);
  let m = (*ray).o - ctr;
  let b = dot(m, (*ray).d);
  let h = b * b - dot(m, m) + s.r * s.r;
  if (h <= 0.0) { (*ray).rel = 9.0; }
  let q = sqrt(max(h, 0.0));
  let t = select(-b + q, -b - q, (s.r > 0.0) == ((*ray).d.z > 0.0));
  (*ray).o += t * (*ray).d;
  (*ray).rel = max((*ray).rel, length((*ray).o.xy) / s.ap);
  var n = ((*ray).o - ctr) / s.r;
  if (dot(n, (*ray).d) > 0.0) { n = -n; }
  var front = 1.0;
  if (i > 0) { front = p.surf[i - 1].n[ch / 4][ch % 4]; }
  let behind = s.n[ch / 4][ch % 4];
  let n0 = select(front, behind, back);
  let n1 = select(behind, front, back);
  let c = -dot(n, (*ray).d);
  let R = mirror(c, n0, n1, s.tuned, p.waves[ch].w);
  if (bounce) {
    (*ray).w *= R;
    (*ray).d = normalize((*ray).d + 2.0 * c * n);
  } else {
    let e = n0 / n1;
    let k = 1.0 - e * e * (1.0 - c * c);
    if (k <= 0.0) { (*ray).rel = 9.0; }
    (*ray).w *= 1.0 - R;
    (*ray).d = normalize(e * (*ray).d + (e * c - sqrt(max(k, 0.0))) * n);
  }
}
fn trace(at: vec2f, i: i32, j: i32, ch: i32) -> Ray {
  var r = Ray(vec3f(at, 0.0), normalize(vec3f(p.light / p.focal, 1.0)), 1.0, 0.0, vec2f(0.0), vec2f(0.0), vec2f(0.0), 0);
  let n = i32(p.count);
  for (var k = 0; k < j; k++) { cross_(&r, k, false, false, ch); }
  cross_(&r, j, false, true, ch);
  for (var k = j - 1; k > i; k--) { cross_(&r, k, true, false, ch); }
  cross_(&r, i, true, true, ch);
  for (var k = i + 1; k < n; k++) { cross_(&r, k, false, false, ch); }
  r.o += (p.film - r.o.z) / r.d.z * r.d;
  return r;
}

// One traced ray where it meets the film
struct Hit { at: vec2f, s0: vec2f, s1: vec2f, s2: vec2f, rel: f32, area: f32, w: f32, pad: f32 };
@group(0) @binding(1) var<storage, read_write> traced: array<Hit>;
@group(0) @binding(2) var<storage, read> hits: array<Hit>;

@compute @workgroup_size(7, 7) fn traceAll(@builtin(global_invocation_id) id: vec3u) {
  let g = u32(p.grid) + 1u;
  if (id.x >= g || id.y >= g) { return; }
  let ch = i32(id.z % u32(p.detail.x));
  let pair = p.pairs[id.z / u32(p.detail.x)];
  let R = p.surf[0].ap;
  let at = (vec2f(id.xy) / p.grid * 2.0 - 1.0) * R * 1.02;
  let h = R * 0.01;
  let a = trace(at, i32(pair.x), i32(pair.y), ch);
  let dx = (trace(at + vec2f(h, 0.0), i32(pair.x), i32(pair.y), ch).o.xy - a.o.xy) / h;
  let dy = (trace(at + vec2f(0.0, h), i32(pair.x), i32(pair.y), ch).o.xy - a.o.xy) / h;
  traced[(id.z * g + id.y) * g + id.x] = Hit(a.o.xy, a.s0, a.s1, a.s2, a.rel, dx.x * dy.y - dx.y * dy.x, a.w, 0.0);
}

struct V {
  @builtin(position) pos: vec4f,
  @location(0) s01: vec4f,
  @location(1) s2: vec4f, // third pass through the stop, height in the glass, area ratio
  @location(2) w: f32,
  @location(3) @interpolate(flat) ch: u32,
};
fn corner(v: u32, inst: u32) -> Hit {
  let g = u32(p.grid) + 1u;
  let cell = v / 6u;
  var off = array<vec2u, 6>(vec2u(0u, 0u), vec2u(1u, 0u), vec2u(0u, 1u), vec2u(1u, 0u), vec2u(1u, 1u), vec2u(0u, 1u));
  let q = vec2u(cell % (g - 1u), cell / (g - 1u)) + off[v % 6u];
  return hits[(inst * g + q.y) * g + q.x];
}
@vertex fn ghostV(@builtin(vertex_index) v: u32, @builtin(instance_index) inst: u32) -> V {
  let first = v - v % 3u;
  let A = corner(first, inst);
  let B = corner(first + 1u, inst);
  let C = corner(first + 2u, inst);
  var o: V;
  // Skip triangles that bring no light. A ray that missed the glass has no meaningful place on the film.
  let missed = !(max(A.rel, max(B.rel, C.rel)) < 3.0);
  let blocked = min(A.rel, min(B.rel, C.rel)) > 1.0
    || min(length(A.s0), min(length(B.s0), length(C.s0))) > 2.0
    || min(length(A.s1), min(length(B.s1), length(C.s1))) > 2.0
    || min(length(A.s2), min(length(B.s2), length(C.s2))) > 2.0;
  if (missed || blocked) {
    o.pos = vec4f(2.0, 2.0, 0.5, 1.0);
    return o;
  }
  let a = corner(v, inst);
  // The film picture is upside down and so is this one: both are shown the right way up
  o.pos = vec4f(a.at.x / p.half.x, -a.at.y / p.half.y, 0.5, 1.0);
  o.s01 = vec4f(a.s0, a.s1);
  o.s2 = vec4f(a.s2, a.rel, a.area);
  o.w = a.w;
  o.ch = inst % u32(p.detail.x);
  return o;
}
// 1 inside the aperture. Blades are slightly rounded.
fn opening(q: vec2f) -> f32 {
  let r = length(q);
  let a = 2.0 * PI / p.blades;
  let t = atan2(q.y, q.x) + 0.3;
  let k = abs(fract(t / a) - 0.5) * a;
  let flat_ = r * cos(k) / cos(0.5 * a);
  let d = mix(flat_, r, 0.35);
  let e = max(fwidth(d), 0.035);
  return 1.0 - smoothstep(1.0 - e, 1.0 + 0.3 * e, d);
}
@fragment fn ghostF(v: V) -> @location(0) vec4f {
  let open = opening(v.s01.xy) * opening(v.s01.zw) * opening(v.s2.xy) * (1.0 - smoothstep(0.97, 1.0, v.s2.z));
  let j = v.s2.w;
  // The light is not a point, so nothing focuses to infinite brightness
  let tight = 0.004 + 40.0 * p.sun * p.sun;
  let e = p.ghosts * 4.0 * p.fnum * p.fnum * v.w * open / sqrt(j * j + tight * tight);
  return vec4f(min(max(e, 0.0), 1000.0) * p.waves[v.ch].rgb, 0.0);
}

@vertex fn glareV(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i & 1u) * 4.0 - 1.0, f32(i >> 1u) * 4.0 - 1.0, 0.5, 1.0);
}
@fragment fn glareF(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let mm = p.detail.y;
  let v = pos.xy * mm - p.half - p.light;
  let r = length(v);
  let src = p.focal * p.sun; // radius of the light on film
  // Scattered light
  let r0 = 0.5;
  var c = vec3f(p.haze * PI * p.focal * p.focal / (PI * log(1.0 + 900.0 / (r0 * r0))) / (r * r + r0 * r0));
  // Diffraction: every straight blade edge sends light out at right angles, longer waves further.
  // Averaged over its fringes, which a real light source blurs away.
  let a = p.focal / (2.0 * p.fnum);
  let edge = 2.0 * a * sin(PI / p.blades);
  let lam = vec3f(0.605, 0.55, 0.465) * 0.001 * p.focal;
  var sum = 0.0;
  for (var i = 0.0; i < p.blades; i += 1.0) {
    // Real blades never sit perfectly evenly (up to about 1.5 degrees off)
    let t = (i + 0.5) / p.blades * 2.0 * PI - 0.3 + 0.026 * sin(i * 2.4 + 1.0);
    let n = vec2f(cos(t), sin(t));
    let w = sqrt(src * src * 0.25 + pow(0.018 * r, 2.0) + mm * mm);
    let across = dot(v, vec2f(-n.y, n.x));
    sum += exp(-0.5 * across * across / (w * w)) / (2.5066 * w);
  }
  c += p.star * 4.0 * p.fnum * p.fnum * edge * lam * sum / (4.0 * PI * PI * (r * r + src * src));
  return vec4f(min(c, vec3f(1000.0)), 0.0);
}
