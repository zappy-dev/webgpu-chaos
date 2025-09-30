/** @type {import('next').NextConfig} */
const nextConfig = {
	// We disable React strict mode to avoid double-invocation of effects in dev,
	// which can create extra GPU devices/contexts during Hot Module Reload and
	// trigger WebGPU validation warnings. Re-enable if desired once device
	// initialization is refactored to be strictly idempotent.
	reactStrictMode: false,
	output: 'export',
	webpack: (config) => {
		// Import WGSL shader files as raw strings
		config.module.rules.push({ test: /\.wgsl$/i, type: 'asset/source' });
		return config;
	},
};

export default nextConfig;
