// compute.wgsl — Attractor compute step (stub)
//
// Purpose
// - Update particle positions/velocities according to an attractor model.
// - This stub applies simple damping and integrates velocity into position.
//
// Porting Notes (Unity HLSL -> WGSL)
// - RWStructuredBuffer<T> -> var<storage, read_write> array<T>
// - CBuffers/constants -> @group/@binding uniform buffers
// - [numthreads(x)] -> @compute @workgroup_size(x)

// Particle storage: each item is 3 vec2s packed back-to-back: pos, vel, origin
struct Particle { pos: vec2f, vel: vec2f, origin: vec2f };
@group(0) @binding(0) var<storage, read_write> particles: array<Particle>;

// Attractor storage: position and color (color currently unused by compute)
struct Attractor { pos: vec2f, color: vec3f, _pad: f32 };
@group(0) @binding(1) var<storage, read> attractors: array<Attractor>;

// Simulation uniforms - mirror JS packing in sim.ts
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

// Helper: shortest wrapped vector from a -> b on unit torus, in [-0.5,0.5]
fn torus_delta(a: vec2f, b: vec2f) -> vec2f {
    let d = b - a;
    return d - round(d);
}

// One thread per particle index
@compute @workgroup_size(256)
fn cs_main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let i = gid.x;
    if (i >= arrayLength(&particles)) { return; }

    var p = particles[i];

    // Compute total force toward multiple attractors (inverse-square with softening)
    // with toroidal wrapping: distance computed on a unit torus.
    var totalForce = vec2f(0.0, 0.0);
    let count = params.attractorCount;
    for (var a: u32 = 0u; a < count; a++) {
        let ap = attractors[a].pos;
        let dir = torus_delta(p.pos, ap);
        //let dir = ap - p.pos;
        let dist2 = max(dot(dir, dir) + params.softening, 1e-6);
        let fmag = params.attractionStrength / dist2;
        let n = normalize(dir);
        totalForce += n * fmag;
    }
    // Clamp total force magnitude
    let tfLen = length(totalForce);
    if (tfLen > params.maxForce) {
        totalForce *= params.maxForce / tfLen;
    }

    // Integrate velocity with damping and clamp speed
    p.vel = (p.vel + totalForce * params.dt) * (1.0 - params.damping);
    let spd2 = dot(p.vel, p.vel);
    let maxSpd2 = params.maxSpeed * params.maxSpeed;
    if (spd2 > maxSpd2) {
        let s = params.maxSpeed * inverseSqrt(spd2);
        p.vel *= s;
    }

    // Integrate position and wrap into [0,1) to tile
    p.pos += p.vel * params.dt;
    p.pos = fract(p.pos);

    particles[i] = p;
}