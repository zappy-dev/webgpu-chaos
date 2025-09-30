// seams.wgsl — overlay to draw debug seam lines at tile boundaries
//
// Draws thin lines where UV wraps (at integer boundaries), accounting for
// current pan/zoom and optional mosaic tile offsets.

struct SimParams {
    dt: f32,
    attractionStrength: f32,
    softening: f32,
    maxForce: f32,
    damping: f32,
    maxSpeed: f32,
    maxDistance: f32,
    attractorCount: u32,
    particleCount: u32,
    resX: u32,
    resY: u32,
    _pad: u32,
};
@group(0) @binding(0) var<uniform> params: SimParams;

// Reuse draw uniform packing from render.wgsl
// tileOffset: integer tile shift (−1,0,1)
// viewUV: fractional pan offset [0,1) — not needed here because we reconstruct
//         already-pan-shifted uv from clip coords
// zoom: scale around center (1 = default)
// usePos: unused here
struct DrawUniform { tileOffset: vec2f, viewUV: vec2f, zoom: f32, usePos: f32, _pad1: f32, _pad2: f32 };
@group(0) @binding(1) var<uniform> draw: DrawUniform;

struct VSOut { @builtin(position) position: vec4<f32> };

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
    // Fullscreen triangle (no vertex buffers)
    var pos = array<vec2f, 3>(
        vec2f(-1.0, -3.0),
        vec2f( 3.0,  1.0),
        vec2f(-1.0,  1.0)
    );
    var outv: VSOut;
    outv.position = vec4f(pos[vid], 0.0, 1.0);
    return outv;
}

@fragment
fn fs_main(@builtin(position) fragPos: vec4<f32>) -> @location(0) vec4<f32> {
    // Convert fragment pixel position to clip space [-1,1]
    let res = vec2<f32>(f32(params.resX), f32(params.resY));
    let pix = fragPos.xy; // origin top-left
    let clip = vec2<f32>(
        (pix.x / res.x) * 2.0 - 1.0,
        1.0 - (pix.y / res.y) * 2.0
    );

    // Compute local clip coordinates for the selected mosaic tile
    let localClip = clip - draw.tileOffset * 2.0;

    // Reconstruct uv used by render shader (already pan-shifted)
    let uvx = 0.5 + localClip.x / (2.0 * draw.zoom);
    let uvy = 0.5 - localClip.y / (2.0 * draw.zoom);
    let uv = vec2<f32>(uvx, uvy);

    // Distance in UV to nearest integer seam (repeats every 1.0)
    let fx = fract(uv.x);
    let fy = fract(uv.y);
    let dx = min(fx, 1.0 - fx);
    let dy = min(fy, 1.0 - fy);

    // Screen-space aware threshold: use derivatives for ~N pixel thickness
    let px = 1.5; // desired line thickness in pixels
    let sx = fwidth(uv.x); // ~ UV delta across 1 pixel
    let sy = fwidth(uv.y);
    let threshX = px * sx;
    let threshY = px * sy;

    let isLine = (dx <= threshX) || (dy <= threshY);
    if (isLine) {
        // Bright cyan seams
        return vec4<f32>(0.1, 1.0, 1.0, 0.9);
    } else {
        discard;
    }
}