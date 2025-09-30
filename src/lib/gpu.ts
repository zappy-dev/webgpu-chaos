/**
 * WebGPU device management and canvas configuration utilities.
 *
 * Goals:
 * - Provide a shared GPUDevice across Hot Module Reload (HMR) to avoid
 *   "TextureView is associated with [Device]" errors.
 * - Encapsulate canvas context configuration and reconfiguration.
 */

let sharedDevicePromise: Promise<GPUDevice> | null = null;

/**
 * Returns a promise to a shared GPUDevice stored on globalThis so that
 * multiple module reloads refer to the same device instance.
 */
function getGlobalSharedDevicePromise(): Promise<GPUDevice> | null {
	const g = globalThis as unknown as { __webgpuDevicePromise?: Promise<GPUDevice> };
	return g.__webgpuDevicePromise ?? null;
}

/** Stores the shared GPUDevice promise on globalThis for reuse across reloads. */
function setGlobalSharedDevicePromise(promise: Promise<GPUDevice>): void {
	const g = globalThis as unknown as { __webgpuDevicePromise?: Promise<GPUDevice> };
	g.__webgpuDevicePromise = promise;
}

/**
 * Acquire or create the shared GPUDevice.
 * - If a device promise already exists (in-module or on global), reuse it.
 * - Otherwise, request adapter/device, and register a loss handler.
 */
async function getSharedDevice(): Promise<GPUDevice> {
	const existing = sharedDevicePromise ?? getGlobalSharedDevicePromise();
	if (existing) {
		sharedDevicePromise = existing;
		return existing;
	}
	if (!('gpu' in navigator)) {
		throw new Error('WebGPU is not supported in this browser.');
	}
	const adapter = await navigator.gpu.requestAdapter();
	if (!adapter) throw new Error('Failed to acquire GPU adapter.');
	const device = await adapter.requestDevice();
	device.lost.then((info) => {
		console.warn('WebGPU device lost:', info?.message || info);
	});
	sharedDevicePromise = Promise.resolve(device);
	setGlobalSharedDevicePromise(sharedDevicePromise);
	return device;
}

/**
 * Lightweight context returned by initWebGPU.
 */
export type WebGPUContext = {
	device: GPUDevice;
	context: GPUCanvasContext;
	format: GPUTextureFormat;
	configure: () => void;
};

/**
 * Initialize WebGPU for a given canvas element.
 *
 * Notes:
 * - Uses a shared device to avoid mismatched device/view errors after HMR.
 * - Returns a configure() method you should call after any canvas size change
 *   so the swap chain is valid for the current device.
 */
export async function initWebGPU(canvas: HTMLCanvasElement): Promise<WebGPUContext> {
	const device = await getSharedDevice();
	const context = canvas.getContext('webgpu');
	if (!context) throw new Error('Failed to get WebGPU canvas context.');
	const format = navigator.gpu.getPreferredCanvasFormat();

	/**
	 * Configure the canvas swap chain for the current device and format.
	 * Should be re-run when the canvas size changes or after device loss.
	 */
	const configure = () => {
		context.configure({
			device,
			format,
			alphaMode: 'premultiplied',
		});
	};

	configure();
	return { device, context, format, configure };
}


