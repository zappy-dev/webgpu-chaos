// Client-only Next.js page that initializes WebGPU on a full-screen canvas
// and clears the screen each frame. This is the foundation for the attractor
// simulation; compute and render pipelines will build on this loop.
'use client';

import { useEffect, useRef, useState } from 'react';
import { initWebGPU, type WebGPUContext } from '@/lib/gpu';
import { AttractorSim, type AttractorSimParams } from '@/lib/sim';

/**
 * Root page component. Hosts a canvas and runs a minimal render loop.
 */
export default function Page() {
	const canvasRef = useRef<HTMLCanvasElement | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [hud, setHud] = useState<{ fps: number; w: number; h: number }>({ fps: 0, w: 1024, h: 1024 });
	const [showAttractors, setShowAttractors] = useState(true);
	const [attractors, setAttractors] = useState<{ pos: [number, number]; color: [number, number, number] }[]>([]);
	const simRef = useRef<AttractorSim | null>(null);
	const [params, setParams] = useState<AttractorSimParams | null>(null);
	const paramsRef = useRef<AttractorSimParams | null>(null);
	const [panelMinimized, setPanelMinimized] = useState(false);
	// Removed: tiling and seams toggles
	const [renderAtPos, setRenderAtPos] = useState(false);
	const [palette, setPalette] = useState<[number, number, number][]>([]);
	const hudRef = useRef(hud);
	const LS_PARAMS = 'sim_params_v1';
	const LS_HUD = 'sim_hud_v1';
	// Removed: LS keys for tiling and seams
	const LS_RENDER_AT_POS = 'sim_render_at_pos_v1';
	const LS_PALETTE = 'sim_palette_v1';
    const LS_COLOR_BY_VEL = 'sim_color_by_vel_v1';
    // console.log('attractors', attractors);
    const [loaded, setLoaded] = useState(false);

	// Keep a live ref to params for event handlers
	useEffect(() => {
		paramsRef.current = params;
	}, [params]);

	useEffect(() => {
		hudRef.current = hud;
	}, [hud]);

	// Load persisted settings
	useEffect(() => {
		try {
            console.log('loading settings');
			const p = localStorage.getItem(LS_PARAMS);
			const h = localStorage.getItem(LS_HUD);
			// Removed: tiling and seams persistence
			const rp = localStorage.getItem(LS_RENDER_AT_POS);
            const cv = localStorage.getItem(LS_COLOR_BY_VEL);
			if (h) {
				const hv = JSON.parse(h);
				if (hv?.w && hv?.h) setHud((old) => ({ ...old, w: hv.w, h: hv.h }));
			}
			// Removed: apply persisted tiling and seams
			if (p) {
				const pv = JSON.parse(p);
                console.log('params', pv);
				setParams(pv);
			}
			const pal = localStorage.getItem(LS_PALETTE);
			if (pal) {
				try {
					const arr = JSON.parse(pal);
					if (Array.isArray(arr) && arr.length) setPalette(arr);
				} catch {
                    console.log('error loading palette');
                }
			}
			if (rp) setRenderAtPos(rp === '1');
            if (cv) simRef.current?.setColorByVelocity(cv === '1');
		} catch {
            console.log('error loading settings');  
        }
		finally { 
            console.log('loaded settings');
            setLoaded(true); 
        }
	}, []);

	// Persist on change
	useEffect(() => {
		try { if (params) localStorage.setItem(LS_PARAMS, JSON.stringify(params)); } catch {}
	}, [params]);
	useEffect(() => {
		try { localStorage.setItem(LS_HUD, JSON.stringify({ w: hud.w, h: hud.h })); } catch {}
	}, [hud.w, hud.h]);
	useEffect(() => {
		try { localStorage.setItem(LS_PALETTE, JSON.stringify(palette)); } catch {}
	}, [palette]);
	// Removed: tiling/seams persistence hooks
	useEffect(() => {
		try { localStorage.setItem(LS_RENDER_AT_POS, renderAtPos ? '1' : '0'); } catch {}
		simRef.current?.setRenderAtPosition(renderAtPos);
	}, [renderAtPos]);
	const [colorByVel, setColorByVel] = useState(false);
	useEffect(() => {
		try { localStorage.setItem(LS_COLOR_BY_VEL, colorByVel ? '1' : '0'); } catch {}
		simRef.current?.setColorByVelocity(colorByVel);
	}, [colorByVel]);

	// Global key handler: toggle params panel with '/'
	useEffect(() => {
		const onKey = (e: KeyboardEvent) => {
			if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
				e.preventDefault();
				setPanelMinimized((v) => !v);
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, []);

	// Mouse wheel for zoom (ctrl/cmd + wheel) and pan (wheel only horizontally)
	useEffect(() => {
		const onWheel = (e: WheelEvent) => {
			const sim = simRef.current;
			if (!sim) return;
			if (e.ctrlKey || e.metaKey) {
				e.preventDefault();
				const factor = e.deltaY < 0 ? 1.1 : 0.9;
				sim.zoomBy(factor);
			} else {
				// Pan with wheel: horizontal and vertical deltas scaled
				const dx = (e.deltaX / 500);
				const dy = (e.deltaY / 500);
				sim.pan(dx, dy);
			}
		};
		window.addEventListener('wheel', onWheel, { passive: false });
		return () => window.removeEventListener('wheel', onWheel as any);
	}, []);

	// Basic touch support: pinch to zoom, drag to pan
	useEffect(() => {
		let lastDist = 0;
		let lastX = 0, lastY = 0;
		const el = canvasRef.current;
		if (!el) return;
		const onTouchMove = (e: TouchEvent) => {
			const sim = simRef.current;
			if (!sim) return;
			if (e.touches.length === 2) {
				const dx = e.touches[0].clientX - e.touches[1].clientX;
				const dy = e.touches[0].clientY - e.touches[1].clientY;
				const dist = Math.hypot(dx, dy);
				if (lastDist !== 0) {
					const factor = dist > lastDist ? 1.05 : 0.95;
					sim.zoomBy(factor);
				}
				lastDist = dist;
				e.preventDefault();
			} else if (e.touches.length === 1) {
				const x = e.touches[0].clientX;
				const y = e.touches[0].clientY;
				if (lastX || lastY) {
					sim?.pan(-(x - lastX) / 500, -(y - lastY) / 500);
				}
				lastX = x; lastY = y;
			}
		};
		const onTouchEnd = () => { lastDist = 0; lastX = 0; lastY = 0; };
		el.addEventListener('touchmove', onTouchMove, { passive: false });
		el.addEventListener('touchend', onTouchEnd);
		el.addEventListener('touchcancel', onTouchEnd);
		return () => {
			el.removeEventListener('touchmove', onTouchMove as any);
			el.removeEventListener('touchend', onTouchEnd as any);
			el.removeEventListener('touchcancel', onTouchEnd as any);
		};
	}, []);

    // Main sim loop
	useEffect(() => {
		if (!loaded) return;
        console.log('loaded, starting sim');
		// Local handles for the current WebGPU context and RAF id
		let ctx: WebGPUContext | null = null;
		let raf = 0;
		let resized = true;
		let frames = 0;
		let lastHud = performance.now();

		const run = async () => {
            console.log('run');
			try {
				if (!canvasRef.current) return;
				// Initialize WebGPU (shared device) for the canvas
				ctx = await initWebGPU(canvasRef.current);
				// Create simulation
				if (!ctx) return;
				const sim = new AttractorSim({
					device: ctx.device,
					format: ctx.format,
					getCurrentView: () => ctx!.context.getCurrentTexture().createView(),
				});
				// Initialize with HUD-selected export size
				const initW = Math.max(1, hudRef.current.w || 1024);
				const initH = Math.max(1, hudRef.current.h || 1024);
				const baseParams: AttractorSimParams = {
					attractionStrength: 1.0,
					softening: 0.001,
					maxForce: 10.0,
					damping: 0.95,
					maxSpeed: 5.0,
					maxDistance: 0.5,
					dt: 1 / 60,
					resolutionX: initW,
					resolutionY: initH,
					attractorCount: 40,
					randomSeed: 123,
				};
				// Prefer persisted params if available
				const stored = paramsRef.current;
				const initParams: AttractorSimParams = stored ? { ...stored, resolutionX: initW, resolutionY: initH } : baseParams;
				console.log('initParams', initParams);
                await sim.init(initParams);
				simRef.current = sim;
				setParams(initParams);
				setAttractors(sim.getAttractors());
				// Apply persisted toggles and palette
				sim.setRenderAtPosition(renderAtPos);
                sim.setColorByVelocity(colorByVel);
				if (palette.length) sim.setPalette(palette);
				const frame = () => {
                    // console.log('frame');
					if (!ctx || !canvasRef.current) return;
					// Drive canvas size from HUD/export size, not viewport
					const w = Math.max(1, hudRef.current.w || 1);
					const h = Math.max(1, hudRef.current.h || 1);
					// If CSS size changed, update canvas pixel size and reconfigure swap chain
					if (resized || w !== canvasRef.current.width || h !== canvasRef.current.height) {
						canvasRef.current.width = w;
						canvasRef.current.height = h;
						ctx.configure();
						resized = false;
					}
					try {
						const view = ctx.context.getCurrentTexture().createView();
						const encoder = ctx.device.createCommandEncoder();
						const pass = encoder.beginRenderPass({
							colorAttachments: [
								{
									view,
									loadOp: 'clear',
									storeOp: 'store',
									clearValue: { r: 0, g: 0, b: 0, a: 1 },
								},
							],
						});
						pass.end();
						// Compute + render
						const s = simRef.current;
						if (s) {
							s.step(encoder);
							s.render(encoder, view);
						}
						ctx.device.queue.submit([encoder.finish()]);
						// Lightweight HUD update ~2x/second
						frames += 1;
						const now = performance.now();
						if (now - lastHud > 500) {
							const fps = Math.round((frames * 1000) / (now - lastHud));
							setHud({ fps, w, h });
							frames = 0;
							lastHud = now;
						}
					} catch (e) {
						// If the swap chain/view mismatched a previous device, reconfigure and try next frame
						ctx.configure();
					}
					raf = requestAnimationFrame(frame);
				};
				raf = requestAnimationFrame(frame);
			} catch (e: any) {
				setError(e?.message ?? String(e));
			}
		};
		run();

		const onResize = () => {
			// Mark that a reconfiguration is needed on next frame
			resized = true;
			// Recreate simulation using HUD-tracked resolution (already DPR-scaled)
			const current = paramsRef.current;
			if (!canvasRef.current || !current) return;
			const currentHud = hudRef.current;
			const w = Math.max(1, currentHud.w || 1);
			const h = Math.max(1, currentHud.h || 1);
			const newParams = { ...current, resolutionX: w, resolutionY: h };
			(async () => {
				try {
					const ctx2 = await initWebGPU(canvasRef.current!);
					const sim2 = new AttractorSim({ device: ctx2.device, format: ctx2.format, getCurrentView: () => ctx2.context.getCurrentTexture().createView() });
					await sim2.init(newParams);
					simRef.current = sim2;
					setParams(newParams);
					setAttractors(sim2.getAttractors());
					// Reapply toggles and palette after resize
					sim2.setRenderAtPosition(renderAtPos);
                    sim2.setColorByVelocity(colorByVel);
					if (palette.length) sim2.setPalette(palette);
				} catch {}
			})();
		};
		window.addEventListener('resize', onResize);

		return () => {
			window.removeEventListener('resize', onResize);
			if (raf) cancelAnimationFrame(raf);
		};
	}, [loaded]);

	return (
		<div style={{ width: '100vw', height: '100vh', position: 'relative' }}>
			{/* <canvas ref={canvasRef} style={{ width: `${hud.w}px`, height: `${hud.h}px`, display: 'block' }} /> */}
			<canvas ref={canvasRef} style={{ width: `100%`, height: `100%`, display: 'block' }} />
			{/* button moved inside panel */}
			{params && !panelMinimized && (
				<form
					style={{ position: 'absolute', top: 56, right: 12, zIndex: 1, background: 'rgba(0,0,0,0.5)', padding: 12, borderRadius: 8, width: 360 }}
					onSubmit={(e) => e.preventDefault()}
				>
					<h3 style={{ margin: '0 0 8px 0' }}>Simulation Params</h3>
					<div style={{ fontSize: 12, marginBottom: 10, lineHeight: 1.4 }}>
						<div>Resolution: {hud.w} × {hud.h}</div>
						<div>Particles: {hud.w * hud.h}</div>
						<div>FPS: {hud.fps}</div>
					</div>
					<div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
						<button style={{ flex: 1 }} onClick={() => setShowAttractors((v) => !v)}>
							{showAttractors ? 'Hide' : 'Show'} Attractors
						</button>
						<button style={{ flex: 1 }} onClick={() => setPanelMinimized(true)}>Close</button>
					</div>
					<details style={{ borderTop: '1px solid rgba(255,255,255,0.15)', marginTop: 8, paddingTop: 8 }}>
						<summary style={{ cursor: 'pointer', marginBottom: 6 }}>
							<strong>Palette</strong>
						</summary>
						<div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
							<div style={{ display: 'flex', gap: 8 }}>
								<button type="button" onClick={() => {
									setPalette((prev) => [...prev, [1, 1, 1]]);
									const s = simRef.current; if (s) s.setPalette([...palette, [1, 1, 1]]);
								}}>
									Add Color
								</button>
							</div>
						</div>
						{(palette.length ? palette : simRef.current?.getPalette() || []).map((c, idx) => {
							const [r, g, b] = c;
							const toHex = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
							const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
							return (
								<div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
									<input type="color" value={hex} onChange={(e) => {
										const hex = e.target.value;
										const nr = parseInt(hex.slice(1, 3), 16) / 255;
										const ng = parseInt(hex.slice(3, 5), 16) / 255;
										const nb = parseInt(hex.slice(5, 7), 16) / 255;
										setPalette((prev) => {
											const next = [...(prev.length ? prev : (simRef.current?.getPalette() || []))];
											next[idx] = [nr, ng, nb];
											const s = simRef.current; if (s) s.setPalette(next);
											return next;
										});
									}} style={{ width: 36, height: 24, border: 'none', background: 'transparent' }} />
									<button type="button" onClick={() => {
										setPalette((prev) => {
											const base = prev.length ? prev : (simRef.current?.getPalette() || []);
											const next = base.filter((_, i) => i !== idx);
											const s = simRef.current; if (s && next.length) s.setPalette(next);
											return next;
										});
									}}>
										Remove
									</button>
								</div>
							);
						})}
					</details>
					<div style={{ display: 'flex', gap: 12, marginBottom: 8 }}>
						<label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
							<input type="checkbox" checked={renderAtPos} onChange={(e) => setRenderAtPos(e.target.checked)} />
							<span>Render At Particle Position</span>
						</label>
						<label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
							<input type="checkbox" checked={colorByVel} onChange={(e) => setColorByVel(e.target.checked)} />
							<span>Color By Velocity</span>
						</label>
					</div>
					<div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
						<button type="button" onClick={() => simRef.current?.pan(-0.05, 0)} style={{ flex: 1 }}>◀︎</button>
						<button type="button" onClick={() => simRef.current?.pan(0.05, 0)} style={{ flex: 1 }}>▶︎</button>
						<button type="button" onClick={() => simRef.current?.pan(0, -0.05)} style={{ flex: 1 }}>▲</button>
						<button type="button" onClick={() => simRef.current?.pan(0, 0.05)} style={{ flex: 1 }}>▼</button>
					</div>
					<div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
						<label style={{ display: 'block' }}>Attraction Strength
							<input type="number" step="0.01" value={params.attractionStrength} onChange={(e) => setParams({ ...params, attractionStrength: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Softening
							<input type="number" step="0.0001" value={params.softening} onChange={(e) => setParams({ ...params, softening: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Max Force
							<input type="number" step="0.01" value={params.maxForce} onChange={(e) => setParams({ ...params, maxForce: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }} title={"Range 0–1. Controls how quickly particles slow down; acts like friction on velocity."}>Damping
							<input type="number" step="0.001" min="0" max="1" value={params.damping} onChange={(e) => setParams({ ...params, damping: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Max Speed
							<input type="number" step="0.01" value={params.maxSpeed} onChange={(e) => setParams({ ...params, maxSpeed: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Max Distance
							<input type="number" step="0.01" value={params.maxDistance} onChange={(e) => setParams({ ...params, maxDistance: parseFloat(e.target.value) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Attractors
							<input type="number" step="1" min="1" max="512" value={params.attractorCount} onChange={(e) => setParams({ ...params, attractorCount: Math.max(1, Math.floor(parseInt(e.target.value || '1', 10))) })} style={{ width: '100%' }} />
						</label>
						<label style={{ display: 'block' }}>Random Seed
							<input type="number" step="1" value={params.randomSeed ?? 123} onChange={(e) => setParams({ ...params, randomSeed: Math.floor(parseInt(e.target.value || '123', 10)) })} style={{ width: '100%' }} />
						</label>
					</div>
					<label style={{ display: 'block', marginBottom: 6 }}>Export Size
						<select defaultValue={String(hud.w)} onChange={(e) => setHud((h) => ({ ...h, w: parseInt(e.target.value, 10), h: parseInt(e.target.value, 10) }))} style={{ width: '100%' }}>
                        <option value="256">256x256 (low quality)</option>
                        <option value="512">512×512</option>
							<option value="1024">1024×1024 (medium quality)</option>
							<option value="2048">2048×2048 (high quality)</option>
							<option value="4096">4096×4096 (very high quality)</option>
						</select>
					</label>
					<button
						style={{ marginTop: 8, width: '100%' }}
						onClick={async () => {
							if (!simRef.current || !canvasRef.current || !params) return;
							const dpr = Math.min(window.devicePixelRatio || 1, 2);
							const w = Math.max(1, Math.floor(canvasRef.current.clientWidth * dpr));
							const h = Math.max(1, Math.floor(canvasRef.current.clientHeight * dpr));
							const newParams = { ...params, resolutionX: w, resolutionY: h };
							// Recreate sim with new params
							const ctx = await initWebGPU(canvasRef.current);
							const sim = new AttractorSim({ device: ctx.device, format: ctx.format, getCurrentView: () => ctx.context.getCurrentTexture().createView() });
                            await sim.init(newParams);
							simRef.current = sim;
							setParams(newParams);
							setAttractors(sim.getAttractors());
							// Reapply toggles and palette after reset
							sim.setRenderAtPosition(renderAtPos);
                            sim.setColorByVelocity(colorByVel);
							if (palette.length) sim.setPalette(palette);
						}}
					>
						Reset Simulation
					</button>
					<button
						style={{ marginTop: 8, width: '100%' }}
						onClick={async () => {
							const s = simRef.current;
							if (!s) return;
							const size = Math.max(1, hud.w | 0);
							// For export, force a fully filled, tileable image with no black bars
							const blob = await s.capturePng(size, size, { mosaic: true, panUV: [0, 0], zoom: 1 });
							const url = URL.createObjectURL(blob);
							const a = document.createElement('a');
							a.href = url;
							a.download = `capture_${size}.png`;
							a.click();
							URL.revokeObjectURL(url);
						}}
					>
						Save PNG
					</button>
				</form>
			)}
			{params && panelMinimized && (
				<div
					style={{ position: 'absolute', top: 56, right: 12, zIndex: 1, background: 'rgba(0,0,0,0.5)', padding: '8px 12px', borderRadius: 8 }}
				>
					<span style={{ fontSize: 12, opacity: 0.8 }}>Press '/' to open Simulation Params</span>
				</div>
			)}
			{showAttractors && attractors.map((a, i) => {
				const [ax, ay] = a.pos;
				const [r, g, b] = a.color;
				const pz = simRef.current?.getPanZoom();
				const panX = pz?.panUV[0] ?? 0;
				const panY = pz?.panUV[1] ?? 0;
                const zoom = pz?.zoom ?? 1;
                // TODO: bug these positions are calculated based relative window size, not the size of the render texture
				const ux = (ax + panX) % 1;
				const uy = (ay + panY) % 1;
				return (
					<div
						key={i}
						style={{
							position: 'absolute',
							left: `${ux * 100}%`,
							top: `${uy * 100}%`,
							transform: 'translate(-50%, -50%)',
							width: 10,
							height: 10,
							borderRadius: '50%',
							background: `rgb(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)})`,
							boxShadow: '0 0 6px rgba(255,255,255,0.8)',
						}}
					/>
				);
			})}
			{error && (
				<div
					style={{
						position: 'absolute',
						top: 12,
						left: 12,
						background: 'rgba(0,0,0,0.6)',
						padding: '8px 12px',
						borderRadius: 6,
					}}
				>
					{error}
				</div>
			)}
		</div>
	);
}


