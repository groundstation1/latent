@group(0) @binding(0) var samp: sampler;
@group(0) @binding(1) var src: texture_2d<f32>;
struct V { @builtin(position) p: vec4f, @location(0) uv: vec2f };
@vertex fn vs(@builtin(vertex_index) i: u32) -> V {
  let q = vec2f(f32(i & 1u), f32(i >> 1u)) * 2.0;
  return V(vec4f(q.x * 2.0 - 1.0, 1.0 - q.y * 2.0, 0.0, 1.0), q);
}
// 4-tap tent: a little wider than a box, avoids aliasing on fine texture
@fragment fn fs(v: V) -> @location(0) vec4f {
  let d = 0.5 / vec2f(textureDimensions(src));
  return 0.25 * (textureSampleLevel(src, samp, v.uv + d * vec2f(0.5, 0.5), 0.0) + textureSampleLevel(src, samp, v.uv + d * vec2f(-0.5, 0.5), 0.0)
    + textureSampleLevel(src, samp, v.uv + d * vec2f(0.5, -0.5), 0.0) + textureSampleLevel(src, samp, v.uv + d * vec2f(-0.5, -0.5), 0.0));
}
