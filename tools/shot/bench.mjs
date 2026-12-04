/**
 * The shader bench, headless (src/app/bench/shaders.ts): opens shaders.html in each mode, waits for its numbers and
 * prints them as JSON (and a screenshot per mode). `npm run dev` must be serving the page.
 *
 *   node tools/shot/bench.mjs [http://localhost:5300] [shots/bench]
 *
 * SwiftShader on Vulkan in the cloud (as shot.mjs); BENCH_GPU=1 uses the machine's own GPU (a desktop).
 */
import { chromium } from 'playwright';
import fs from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:5300';
const out = process.argv[3] ?? 'shots/bench';
const SWIFTSHADER_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=vulkan', '--enable-unsafe-swiftshader'];
const GPU = ['--enable-unsafe-webgpu', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-vsync', '--disable-frame-rate-limit'];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: process.env.BENCH_GPU ? GPU : SWIFTSHADER_WEBGPU, headless: !process.env.BENCH_GPU || undefined });
fs.mkdirSync(out, { recursive: true });
const results = [];
let failed = false;
try {
  for (const mode of (process.env.BENCH_MODES ?? 'classic,surface').split(',')) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    page.on('console', (m) => { if (m.type() === 'error') console.error(`[${mode}] ${m.text().slice(0, 2000)}`); });
    page.on('pageerror', (e) => console.error(`[${mode}] page error: ${e.message}`));
    await page.goto(`${base}/shaders.html?mode=${mode}`);
    const ok = await page.waitForFunction(() => window.__bench || !document.getElementById('error').hidden, null, { timeout: Number(process.env.BENCH_TIMEOUT ?? 280000) }).then(() => true, () => false);
    const error = await page.evaluate(() => { const e = document.getElementById('error'); return e && !e.hidden ? e.textContent : ''; });
    if (!ok || error) { failed = true; console.error(`[${mode}] ${error || 'no result in time'}`); }
    const r = await page.evaluate(() => window.__bench ?? null);
    await page.screenshot({ path: `${out}/${mode}.png` });
    if (r) { results.push(r); console.error(r.report); }
    await page.close();
  }
} finally {
  await browser.close();
}
console.log(JSON.stringify(results.map(({ report, ...r }) => r), null, 1));
process.exit(failed ? 1 : 0);
