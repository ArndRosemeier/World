/**
 * The shader bench, headless (src/app/bench/shaders.ts): opens shaders.html (both ways, or BENCH_MODES=classic or
 * surface), waits for its numbers and prints them as JSON, with a screenshot. `npm run dev` must be serving the page.
 *
 *   node tools/shot/bench.mjs [http://localhost:5300] [shots/bench]
 *
 * SwiftShader on Vulkan in the cloud (as shot.mjs); BENCH_GPU=1 uses the machine's own GPU (a desktop).
 */
import fs from 'node:fs';
import { openBrowser } from './browser.mjs';

const base = process.argv[2] ?? 'http://localhost:5300';
const out = process.argv[3] ?? 'shots/bench';
const browser = await openBrowser(Boolean(process.env.BENCH_GPU));
fs.mkdirSync(out, { recursive: true });
let result = null;
let failed = false;
try {
  const mode = process.env.BENCH_MODES ?? 'both';
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('console', (m) => { if (m.type() === 'error') console.error(m.text().slice(0, 2000)); });
  page.on('pageerror', (e) => console.error(`page error: ${e.message}`));
  await page.goto(`${base}/shaders.html?mode=${mode}${process.env.BENCH_GL ? "&gl" : ""}${process.env.BENCH_FRAMES ? `&frames=${process.env.BENCH_FRAMES}` : ""}`);
  const ok = await page.waitForFunction(() => window.__bench || !document.getElementById('error').hidden, null, { timeout: Number(process.env.BENCH_TIMEOUT ?? 280000) }).then(() => true, () => false);
  const error = await page.evaluate(() => { const e = document.getElementById('error'); return e && !e.hidden ? e.textContent : ''; });
  if (!ok || error) { failed = true; console.error(error || 'no result in time'); }
  result = await page.evaluate(() => window.__bench ?? null);
  await page.screenshot({ path: `${out}/${mode}.png` });
} finally {
  await browser.close();
}
console.log(JSON.stringify(result, null, 1));
process.exit(failed ? 1 : 0);
