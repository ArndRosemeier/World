/**
 * The shader check (docs/SHADERS.md): opens the view in a village up close (the huts, the people's bodies, the
 * markers, the ground and the sea all in sight), waits for everything to be built, and fails if the view built a
 * shader outside its fixed set or built one shader twice alike. Prints the Stage's shader report.
 *
 *   npm run dev &              # the view must be served, with Actors' packs (npm run packs)
 *   npm run check:shaders      # [base url] [screenshot]; about 4 minutes on SwiftShader
 *
 * The set: the ground, the surface and the glow (src/app/materials.ts; Actors' crowd figures draw through the surface
 * too; the glow is the overlays' dots), and three's output colour transform. A new shader is a decision (docs/SHADERS.md), so it is added here by hand.
 */
import fs from 'node:fs';
import path from 'node:path';
import { openBrowser } from './browser.mjs';

const SHADERS = ['ground', 'surface', 'glow', 'outputColorTransform'];
/** Seed 1 in year 6 has a village of 10 huts here (camps keep out of rivers since 0.008); 4 minutes lets the bodies bake on SwiftShader. */
// Year 6 at midday (6.00142 years: day 2190, 12:26), the people back at the village from the morning's work, not asleep indoors.
// SHADERS_WHERE looks elsewhere (`?from=10.400856&speed=0&eye=4925,5135,22,2.5,0.5`: a red deer herd grazing, the
// library animals in full); then the people's bodies are not required.
const WHERE = process.env.SHADERS_WHERE ?? '?from=6.00142&speed=0&eye=571,7039,60';
const WAIT = Number(process.env.SHADERS_WAIT ?? 240_000);

const base = process.argv[2] ?? 'http://localhost:5300/';
const out = process.argv[3] ?? 'shots/shaders.png';
const browser = await openBrowser();
const problems = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.goto(base + WHERE);
  await page.waitForTimeout(WAIT);
  const r = await page.evaluate(() => ({
    hud: document.getElementById('hud')?.textContent ?? '',
    error: document.getElementById('error')?.hidden === false ? document.getElementById('error').textContent : '',
    report: window.shaders?.report() ?? '',
    built: window.shaders?.events.filter((e) => e.kind.startsWith('node')).map((e) => e.what) ?? [],
    repeats: window.shaders?.repeats().length ?? 0,
  }));
  console.log(`${r.hud}\n${r.report}`);
  if (r.error) problems.push(`error panel: ${r.error}`);
  if (!process.env.SHADERS_WHERE && !r.hud.includes('as bodies')) problems.push('no people drawn as bodies: the check did not see the crowd figures (are the packs served?)');
  const stray = [...new Set(r.built.filter((what) => !SHADERS.includes(what)))];
  if (stray.length) problems.push(`shaders outside the set (${SHADERS.join(', ')}): ${stray.join(', ')}`);
  if (r.repeats) problems.push(`${r.repeats} shaders built again alike`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  // A software GPU (the cloud's) takes long over a frame of grass and woods.
  await page.screenshot({ path: out, timeout: 300_000 });
  console.log(`saved ${out}`);
} finally {
  await browser.close();
}
for (const p of problems) console.error(p);
process.exit(problems.length ? 1 : 0);
