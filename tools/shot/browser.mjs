/**
 * The headless browsers the shot tools open (shot.mjs, bench.mjs, shaders.mjs): one place for their flags.
 *
 * WebGPU without a GPU: Chromium's SwiftShader, through Vulkan. Other flag sets give a device that is lost after a
 * few frames (measured in the cloud container, 2026-12-03). CHROMIUM_PATH picks the browser binary. `gpu`: the
 * machine's own GPU, in a window (a desktop's real numbers).
 */
import { chromium } from 'playwright';

const SWIFTSHADER_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=vulkan', '--enable-unsafe-swiftshader'];
const GPU = ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];

export function openBrowser(gpu = false) {
  return chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: gpu ? GPU : SWIFTSHADER_WEBGPU, headless: !gpu || undefined });
}
