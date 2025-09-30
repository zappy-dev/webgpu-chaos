# WebGPU Chaos

A minimal Next.js (TypeScript) app scaffold to port the Unity Chaos/Attractor simulation to WebGPU.

## Getting started

- Requires Node 18.18+ and a WebGPU-capable browser
- Install deps:
  - npm install
- Dev:
  - npm run dev

## Structure

- src/app — App Router pages
- src/lib/gpu.ts — WebGPU init helper
- src/shaders/compute.wgsl — Compute shader stub for attractor step
- src/shaders/render.wgsl — Render shader stub for points

## Next steps

- Implement particle buffers and bind groups
- Translate Unity attractor math into WGSL in compute.wgsl
- Add a basic point rendering pipeline
