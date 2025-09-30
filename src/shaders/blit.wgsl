// blit.wgsl — sample a texture and draw full screen

@group(0) @binding(0) var blitTex: texture_2d<f32>;
@group(0) @binding(1) var blitSamp: sampler;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  var p = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0),
    vec2<f32>( 3.0,  1.0),
    vec2<f32>(-1.0,  1.0)
  );
  var t = array<vec2<f32>, 3>(
    vec2<f32>(0.0, 2.0),
    vec2<f32>(2.0, 0.0),
    vec2<f32>(0.0, 0.0)
  );
  var o: VSOut;
  o.pos = vec4<f32>(p[vid], 0.0, 1.0);
  o.uv = t[vid];
  return o;
}

@fragment
fn fs_main(inF: VSOut) -> @location(0) vec4<f32> {
  return textureSample(blitTex, blitSamp, inF.uv);
}


