/**
 * WebGPU Attractor Simulation setup and frame stepping.
 *
 * - Particles are arranged on a grid like Unity (width*height).
 * - Compute pass integrates velocity using multiple attractors (inverse-square with softening),
 *   applies damping and max speed, and resets to origin if wandering too far.
 * - Render pass draws particles as points by indexing the storage buffer in the vertex shader.
 */

import computeWgsl from '@/shaders/compute.wgsl';
import renderWgsl from '@/shaders/render.wgsl';
import seamsWgsl from '@/shaders/seams.wgsl';
import blitWgsl from '@/shaders/blit.wgsl';

export type AttractorSimParams = {
	// Matches fields in Unity config
	attractionStrength: number;
	softening: number;
	maxForce: number;
	damping: number;
	maxSpeed: number;
	maxDistance: number;
	// Dynamic
	dt: number;
	resolutionX: number;
	resolutionY: number;
	attractorCount: number;
	randomSeed?: number;
};

type Context = {
	device: GPUDevice;
	format: GPUTextureFormat;
	getCurrentView: () => GPUTextureView;
};

export class AttractorSim {
	private device: GPUDevice;
	private format: GPUTextureFormat;
	private computePipeline!: GPUComputePipeline;
	private renderPipeline!: GPURenderPipeline;
	private seamsPipeline!: GPURenderPipeline;
	private capturePipeline: GPURenderPipeline | null = null;
    private blitPipeline!: GPURenderPipeline;
	private particles!: GPUBuffer; // storage buffer of particles
	private attractors!: GPUBuffer; // storage buffer of attractors
	private uniform!: GPUBuffer; // uniform params
	private computeBindGroup!: GPUBindGroup;
	private renderBindGroup!: GPUBindGroup;
	private drawUniform!: GPUBuffer;
	private seamsBindGroup!: GPUBindGroup;
	private seamsUniform!: GPUBuffer;
    private blitBindGroup!: GPUBindGroup;
    private blitSampler!: GPUSampler;
    private offscreenTex!: GPUTexture;
    private offscreenView!: GPUTextureView;
    private offscreenW = 0;
    private offscreenH = 0;
	private panUV: [number, number] = [0, 0];
	private zoom = 1.0;
	private usePos = 0.0;
	private useVelColor = 0.0;
	private particleCount = 0;
	private workgroupSize = 256;
	private cpuAttractors: { pos: [number, number]; color: [number, number, number] }[] = [];
	private currentPalette: [number, number, number][] = [];

	constructor(ctx: Context) {
		this.device = ctx.device;
		this.format = ctx.format;
	}

	/** Initialize pipelines and GPU buffers. */
	async init(params: AttractorSimParams): Promise<void> {
		const device = this.device;
		// 1) Determine particle grid from resolution
		const width = Math.max(1, params.resolutionX);
		const height = Math.max(1, params.resolutionY);
		this.particleCount = width * height;

		// 2) Create shader modules
		const computeModule = device.createShaderModule({ code: computeWgsl });
		const renderModule = device.createShaderModule({ code: renderWgsl });
		const seamsModule = device.createShaderModule({ code: seamsWgsl });
        const blitModule = device.createShaderModule({ code: blitWgsl });

		// 3) Pipelines
		this.computePipeline = device.createComputePipeline({
			layout: 'auto',
			compute: { module: computeModule, entryPoint: 'cs_main' },
		});

		this.renderPipeline = device.createRenderPipeline({
			layout: 'auto',
			vertex: { module: renderModule, entryPoint: 'vs_main' },
			fragment: { module: renderModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
			primitive: { topology: 'point-list' },
		});
		this.capturePipeline = null; // (optional) capture-time pipeline cache
        // Blit pipeline (offscreen -> swapchain)
        this.blitPipeline = device.createRenderPipeline({
            layout: 'auto',
            vertex: { module: blitModule, entryPoint: 'vs_main' },
            fragment: { module: blitModule, entryPoint: 'fs_main', targets: [{ format: this.format }] },
            primitive: { topology: 'triangle-list' },
        });

		// Overlay pipeline (seam lines)
		this.seamsPipeline = device.createRenderPipeline({
			layout: 'auto',
			vertex: { module: seamsModule, entryPoint: 'vs_main' },
			fragment: {
				module: seamsModule,
				entryPoint: 'fs_main',
				targets: [
					{
						format: this.format,
						blend: {
							color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
							alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
						},
					},
				],
			},
			primitive: { topology: 'triangle-list' },
		});

        // 4) Offscreen color target
        this.offscreenW = width;
        this.offscreenH = height;
        this.offscreenTex = device.createTexture({
            label: 'offscreen-color',
            size: { width, height },
            format: this.format,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_SRC,
        });
        this.offscreenView = this.offscreenTex.createView();
        this.blitSampler = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });

        // 5) Buffers
		// Particle struct: vec2 pos, vec2 vel, vec2 origin => 24 bytes per particle
		this.particles = device.createBuffer({
			size: this.particleCount * 24,
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		// Initialize CPU-side
		{
			const bytes = new Float32Array(this.particleCount * 6);
			let idx = 0;
			for (let y = 0; y < height; y++) {
				for (let x = 0; x < width; x++) {
					const ox = x / width;
					const oy = y / height;
					bytes[idx + 0] = ox; // pos.x
					bytes[idx + 1] = oy; // pos.y
					bytes[idx + 2] = 0; // vel.x
					bytes[idx + 3] = 0; // vel.y
					bytes[idx + 4] = ox; // origin.x
					bytes[idx + 5] = oy; // origin.y
					idx += 6;
				}
			}
			device.queue.writeBuffer(this.particles, 0, bytes.buffer);
		}

		// Attractor struct: vec2 pos; vec3 color; pad
		const attractorCount = Math.max(1, params.attractorCount);
		this.attractors = device.createBuffer({
			size: attractorCount * 32, // vec2 (8) + vec3 (12) + padding (12) for alignment to 32
			usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
		});
		{
			// Pack as 8 floats per attractor: pos.xy, pad.pad, color.rgb, pad
			const floatsPer = 8;
			const bytes = new Float32Array(attractorCount * floatsPer);
			this.cpuAttractors = [];
			// Default palette from user config
			const palette: [number, number, number][] = [
				[1.0, 0.7176471, 0.011764706],
				[0.9843137, 0.52156866, 0.0],
				[0.007843138, 0.1882353, 0.2784314],
				[0.12941177, 0.61960787, 0.7372549],
				[0.5568628, 0.7921569, 0.9019608],
				[1.0, 0.7176471, 0.011764706],
			];
			this.currentPalette = [...palette];
			// Seeded RNG (LCG) for deterministic positions
			let seed = (params.randomSeed ?? 123) >>> 0;
			const rng = () => {
				// LCG constants
				seed = (1664525 * seed + 1013904223) >>> 0;
				return (seed >>> 8) / 16777216; // [0,1)
			};
			for (let i = 0; i < attractorCount; i++) {
				// Ensure attractors spawn strictly within [0,1)
				const px = Math.min(0.999999, Math.max(0.0, rng()));
				const py = Math.min(0.999999, Math.max(0.0, rng()));
				const col = palette[i % palette.length];
				const base = i * floatsPer;
				bytes[base + 0] = px;
				bytes[base + 1] = py;
				bytes[base + 2] = 0.0; // pad
				bytes[base + 3] = 0.0; // pad
				bytes[base + 4] = col[0];
				bytes[base + 5] = col[1];
				bytes[base + 6] = col[2];
				bytes[base + 7] = 0.0; // pad
				this.cpuAttractors.push({ pos: [px, py], color: col });
			}
			device.queue.writeBuffer(this.attractors, 0, bytes.buffer);
		}

		// Uniforms with 16-byte alignment. We'll pack floats and uints into an ArrayBuffer.
		this.uniform = device.createBuffer({
			size: 16 * 6, // plenty of space, aligned
			usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
		});
		this.updateUniforms(params);

		// 6) Bind groups (auto layout expects group(0))
		this.computeBindGroup = device.createBindGroup({
			layout: this.computePipeline.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: { buffer: this.particles } },
				{ binding: 1, resource: { buffer: this.attractors } },
				{ binding: 2, resource: { buffer: this.uniform } },
			],
		});

		// Draw uniform (tile offset + pan uv + zoom) — 8 floats = 32 bytes
		this.drawUniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
		// Seams uniform shares same layout (we only use tileOffset and zoom)
		this.seamsUniform = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });

		this.renderBindGroup = device.createBindGroup({
			layout: this.renderPipeline.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: { buffer: this.particles } },
				{ binding: 1, resource: { buffer: this.attractors } },
				{ binding: 2, resource: { buffer: this.uniform } },
				{ binding: 3, resource: { buffer: this.drawUniform } },
			],
		});

		// Seams bind group: params at binding(0), draw/seams uniform at binding(1)
		this.seamsBindGroup = device.createBindGroup({
			layout: this.seamsPipeline.getBindGroupLayout(0),
			entries: [
				{ binding: 0, resource: { buffer: this.uniform } },
				{ binding: 1, resource: { buffer: this.seamsUniform } },
			],
		});

        this.blitBindGroup = device.createBindGroup({
            layout: this.blitPipeline.getBindGroupLayout(0),
            entries: [
                { binding: 0, resource: this.offscreenView },
                { binding: 1, resource: this.blitSampler },
            ],
        });
	}

	/**
	 * Returns CPU-side attractor data (positions in [0,1], colors in 0..1 RGB).
	 */
	getAttractors(): { pos: [number, number]; color: [number, number, number] }[] {
		return this.cpuAttractors;
	}

	updateUniforms(p: AttractorSimParams) {
		// Layout in WGSL we'll mirror:
		// struct SimParams {
		//   dt, attractionStrength, softening, maxForce
		//   damping, maxSpeed, maxDistance, attractorCount (u32)
		//   particleCount (u32), resX (u32), resY (u32), pad (u32)
		// } align 16
		const buf = new ArrayBuffer(16 * 6);
		const f = new Float32Array(buf);
		const u = new Uint32Array(buf);
		f[0] = p.dt;
		f[1] = p.attractionStrength;
		f[2] = p.softening;
		f[3] = p.maxForce;
		f[4] = p.damping;
		f[5] = p.maxSpeed;
		f[6] = p.maxDistance;
		u[7] = p.attractorCount >>> 0;
		u[8] = this.particleCount >>> 0;
		u[9] = p.resolutionX >>> 0;
		u[10] = p.resolutionY >>> 0;
		u[11] = 0;
		this.device.queue.writeBuffer(this.uniform, 0, buf);
	}

	step(encoder: GPUCommandEncoder): void {
		// Compute pass
		const pass = encoder.beginComputePass();
		pass.setPipeline(this.computePipeline);
		pass.setBindGroup(0, this.computeBindGroup);
		const groups = Math.ceil(this.particleCount / this.workgroupSize);
		pass.dispatchWorkgroups(groups);
		pass.end();
	}

	render(encoder: GPUCommandEncoder, view: GPUTextureView): void {
        // 1) Render particles to offscreen
        const off = encoder.beginRenderPass({
            colorAttachments: [ { view: this.offscreenView, loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } } ],
        });
        off.setPipeline(this.renderPipeline);
        off.setBindGroup(0, this.renderBindGroup);
		const buf = new Float32Array([0, 0, this.panUV[0], this.panUV[1], this.zoom, this.usePos, this.useVelColor, 0]).buffer;
		this.device.queue.writeBuffer(this.drawUniform, 0, buf);
		off.draw(this.particleCount, 1, 0, 0);

        off.end();

        // 2) Blit offscreen to swapchain view
        const bl = encoder.beginRenderPass({
            colorAttachments: [ { view, loadOp: 'load', storeOp: 'store' } ],
        });
        bl.setPipeline(this.blitPipeline);
        bl.setBindGroup(0, this.blitBindGroup);
        bl.draw(3, 1, 0, 0);
        bl.end();
	}

	/** Increment pan in UV-space (wrapped). */
	pan(dx: number, dy: number) {
		this.panUV[0] = (this.panUV[0] + dx) % 1;
		this.panUV[1] = (this.panUV[1] + dy) % 1;
		if (this.panUV[0] < 0) this.panUV[0] += 1;
		if (this.panUV[1] < 0) this.panUV[1] += 1;
	}

	/** Adjust zoom with clamping. */
	zoomBy(factor: number) {
		this.zoom = Math.min(4.0, Math.max(0.25, this.zoom * factor));
	}

	/** Current pan and zoom for UI overlays. */
	getPanZoom(): { panUV: [number, number]; zoom: number } {
		return { panUV: [this.panUV[0], this.panUV[1]], zoom: this.zoom };
	}

	/** Toggle rendering at particle positions vs origin. */
	setRenderAtPosition(enabled: boolean) {
		this.usePos = enabled ? 1.0 : 0.0;
	}

	/** Toggle coloring by velocity magnitude vs nearest attractor. */
	setColorByVelocity(enabled: boolean) {
		this.useVelColor = enabled ? 1.0 : 0.0;
	}

	/** Returns the current palette as an array of RGB triples in 0..1. */
	getPalette(): [number, number, number][] {
		return this.currentPalette.map((c) => [c[0], c[1], c[2]] as [number, number, number]);
	}

	/**
	 * Sets the palette; colors are assigned to attractors by index modulo palette length.
	 * Updates both CPU copy and GPU buffer colors in-place.
	 */
	setPalette(newPalette: [number, number, number][]): void {
		if (!newPalette || newPalette.length === 0) return;
		this.currentPalette = newPalette.map((c) => [c[0], c[1], c[2]] as [number, number, number]);
		const floatsPer = 8; // storage packing per attractor (see init)
		const colorOffset = 4; // starting float index of color within one attractor
		const count = this.cpuAttractors.length;
		for (let i = 0; i < count; i++) {
			const col = this.currentPalette[i % this.currentPalette.length];
			this.cpuAttractors[i].color = [col[0], col[1], col[2]];
			const colorFloats = new Float32Array([col[0], col[1], col[2]]);
			const byteOffset = (i * floatsPer + colorOffset) * 4;
			this.device.queue.writeBuffer(this.attractors, byteOffset, colorFloats.buffer);
		}
	}

	/** Render to an offscreen texture and return PNG blob. */
	async capturePng(
		width: number,
		height: number,
		options?: { mosaic?: boolean; panUV?: [number, number]; zoom?: number }
	): Promise<Blob> {
		// Use on-screen format to reuse existing pipeline/bind group
		const captureFormat: GPUTextureFormat = this.format;
		const colorTex = this.device.createTexture({
			size: { width, height },
			format: captureFormat,
			usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
		});
		const view = colorTex.createView();
		const encoder = this.device.createCommandEncoder();

        // If requested size differs, blit offscreen into a temp of requested size
        {
            const pass = encoder.beginRenderPass({
                colorAttachments: [ { view, loadOp: 'clear', clearValue: { r: 0, g: 0, b: 0, a: 1 }, storeOp: 'store' } ],
            });
            const tmpBG = this.device.createBindGroup({
                layout: this.blitPipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: this.offscreenView },
                    { binding: 1, resource: this.blitSampler },
                ],
            });
            pass.setPipeline(this.blitPipeline);
            pass.setBindGroup(0, tmpBG);
            pass.draw(3, 1, 0, 0);
            pass.end();
        }

		// Prepare buffer for readback
		const bytesPerPixel = 4;
		const bytesPerRow = Math.ceil((width * bytesPerPixel) / 256) * 256;
		const readBuffer = this.device.createBuffer({
			size: bytesPerRow * height,
			usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
		});

		encoder.copyTextureToBuffer(
			{ texture: colorTex },
			{ buffer: readBuffer, bytesPerRow },
			{ width, height }
		);

		this.device.queue.submit([encoder.finish()]);
		await this.device.queue.onSubmittedWorkDone();
		await readBuffer.mapAsync(GPUMapMode.READ);
		const mapped = new Uint8Array(readBuffer.getMappedRange());
		// Convert to tightly packed RGBA
		const rgba = new Uint8ClampedArray(width * height * 4);
		const isBGRA = (captureFormat === 'bgra8unorm' || captureFormat === 'bgra8unorm-srgb');
		for (let y = 0; y < height; y++) {
			const srcRow = mapped.subarray(y * bytesPerRow, y * bytesPerRow + width * 4);
			const dstRow = rgba.subarray(y * width * 4, (y + 1) * width * 4);
			if (isBGRA) {
				for (let i = 0; i < width; i++) {
					const b = srcRow[i * 4 + 0];
					const g = srcRow[i * 4 + 1];
					const r = srcRow[i * 4 + 2];
					const a = srcRow[i * 4 + 3];
					dstRow[i * 4 + 0] = r;
					dstRow[i * 4 + 1] = g;
					dstRow[i * 4 + 2] = b;
					dstRow[i * 4 + 3] = a;
				}
			} else {
				dstRow.set(srcRow);
			}
		}
		readBuffer.unmap();

		// Create PNG via canvas
		const canvas = document.createElement('canvas');
		canvas.width = width;
		canvas.height = height;
		const ctx = canvas.getContext('2d');
		if (!ctx) throw new Error('2D context unavailable');
		const imageData = new ImageData(rgba, width, height);
		ctx.putImageData(imageData, 0, 0);
		return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
	}
}


