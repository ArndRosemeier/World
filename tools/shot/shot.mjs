/**
 * A headless look at the running view: opens the page, waits, prints the HUD (and the error panel, if shown) and
 * saves a screenshot.
 *
 *   npm run dev &            # the view must be served (cross-origin isolated)
 *   npm run shot -- "http://localhost:5300/?eye=0,0,3000&speed=100" shots/x.png 20000
 *
 * WebGPU without a GPU: Chromium's SwiftShader, through Vulkan. Other flag sets give a device that is lost after a
 * few frames (measured in the cloud container, 2026-12-03). CHROMIUM_PATH picks the browser binary.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const url = process.argv[2] ?? 'http://localhost:5300/';
const out = process.argv[3] ?? 'shots/view.png';
const wait = Number(process.argv[4] ?? 15000);
/** Device pixel ratio: 2 for a picture a person will look at. */
const scale = Number(process.env.SHOT_SCALE ?? 1);
const SWIFTSHADER_WEBGPU = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=vulkan', '--enable-unsafe-swiftshader'];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined, args: SWIFTSHADER_WEBGPU });
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: scale });
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`console ${m.type()}:`, m.text().slice(0, 1500)); });
  page.on('pageerror', (e) => console.log('page error:', e.message));
  await page.goto(url);
  await page.waitForTimeout(wait);
  const hud = await page.evaluate(() => document.getElementById('hud')?.textContent ?? '');
  const error = await page.evaluate(() => { const e = document.getElementById('error'); return e && !e.hidden ? e.textContent : ''; });
  console.log(hud || '(no HUD yet)');
  if (error) { console.log(`ERROR PANEL:\n${error}`); failed = true; }
  fs.mkdirSync(path.dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log(`saved ${out}`);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
