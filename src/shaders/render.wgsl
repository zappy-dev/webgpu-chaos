// render.wgsl — simple passthrough for point rendering (stub)
//
// Purpose
// - Render particles as points by interpreting particle position as clip-space.
// - This is a starting point; future versions may scale/transform positions
//   and add color/size based on simulation state.

struct VSOut {
    @builtin(position) position: vec4<f32>,
    @location(0) color: vec3<f32>,
};

struct Particle { pos: vec2f, vel: vec2f, origin: vec2f };
@group(0) @binding(0) var<storage, read> particles: array<Particle>;

// Storage layout: 16-byte aligned
// Matches CPU write: [pos.x, pos.y, pad, pad, color.r, color.g, color.b, pad]
struct Attractor { pos: vec2f, _pad0: vec2f, color: vec3f, _pad1: f32 };
@group(0) @binding(1) var<storage, read> attractors: array<Attractor>;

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
@group(0) @binding(2) var<uniform> params: SimParams;

// Per-draw uniforms for mosaic, panning, zoom, and render modes
// tileOffset: integer tile shift (−1,0,1)
// viewUV: fractional pan offset [0,1)
// zoom: scale around center (1 = default)
// usePos: if > 0.5, render current particle position; else render origin
// useVelColor: if > 0.5, color by velocity; else color by nearest attractor
struct DrawUniform { tileOffset: vec2f, viewUV: vec2f, zoom: f32, usePos: f32, useVelColor: f32, _pad2: f32 };
@group(0) @binding(3) var<uniform> draw: DrawUniform;

// Match compute shader's toroidal metric for nearest-attractor selection
fn torus_delta(a: vec2f, b: vec2f) -> vec2f {
    let d = b - a;
    return d - round(d);
}

// Vertex shader reads particle positions from storage and outputs clip pos
@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
    let p = particles[vid];
    // Map origin [0,1] -> clip [-1,1], flip Y so (0,0) is bottom-left
    // Apply pan+zoom in UV, wrap to [0,1)
    let baseUV = select(p.origin, p.pos, draw.usePos > 0.5);
    let uv = fract(baseUV + draw.viewUV);
    // zoom around 0.5
    var centered = (uv - vec2<f32>(0.5, 0.5)) * draw.zoom + vec2<f32>(0.5, 0.5);
    var clip = centered * 2.0 - vec2<f32>(1.0, 1.0);
    clip.y = -clip.y;
    // Apply mosaic tile offset: shift by whole-screen multiples (2.0 in clip units)
    clip += draw.tileOffset * 2.0;

    // Two color modes: nearest-attractor or velocity-based
    var col = vec3<f32>(1.0, 1.0, 1.0);
    
    // Choose color from nearest attractor in toroidal space to current position
    var bestD2 = 1e9;
    col = vec3<f32>(0.95, 0.95, 0.95);
    let count = params.attractorCount;
    for (var a: u32 = 0u; a < count; a++) {
        let ap = attractors[a].pos;
        let d = torus_delta(ap, p.pos);
        let d2 = dot(d, d);
        if (d2 < bestD2) {
            bestD2 = d2;
            col = attractors[a].color;
        }
    }
    // Apply brightness based on toroidal distance to nearest attractor
    let dist = sqrt(bestD2);
    let brightness = clamp(1.0 - (dist / params.maxDistance), 0.0, 1.0);
    col *= brightness;
    
    if (draw.useVelColor > 0.5) {
        // Speed as grayscale (0..1)
        let spd = length(p.vel);
        let spd2 = dot(p.vel, p.vel);
        //let s01 = clamp(spd / params.maxSpeed, 0.0, 1.0);
        //let s01 = clamp(pow(spd / params.maxSpeed, 3), 0.0, 1.0);
        let test = 0.01;
        let vx = clamp(p.vel.x / test + 0.5, 0.0, 1.0);
        let vy = clamp(p.vel.y / test + 0.5, 0.0, 1.0);
        col = vec3<f32>(vx, vy, 0.9);
    } 

    var o: VSOut;
    o.position = vec4<f32>(clip, 0.0, 1.0);
    o.color = col;
    return o;
}

// Fragment shader just outputs the color
@fragment
fn fs_main(inFrag: VSOut) -> @location(0) vec4<f32> {
    return vec4<f32>(inFrag.color, 1.0);
}


