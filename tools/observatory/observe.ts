/**
 * The observatory: many worlds without a window, run for a century of history, charted and mapped. M2's plants and
 * small grazers (src/sim/plants.ts); populations, settlements and the rest join it as they arrive (docs/DESIGN.md).
 *
 *   npm run observe                                  seeds 1–6, 100 years, out/observatory/report.html
 *   npm run observe -- --seeds 1-3 --years 50 --maps 0,25,50
 *   npm run observe -- --check                       the M2 gate: the fields stay stable over the century (docs/CHECKS.md)
 *
 * Each seed runs in a process of its own (as many at once as there are cores): its world is made, then history runs
 * without minds (`passTime`), and every year at the height of summer the fields are counted (`fieldCensus`). The maps
 * are the plain 2D map (src/map/paint.ts). The report is one HTML page with the charts, the maps and the gate's table.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { riversOf } from '../../src/land/site';
import { worldLand } from '../../src/land/world';
import { paintMap } from '../../src/map/paint';
import { emptyStats, passTime } from '../../src/sim/commit';
import { genesis } from '../../src/sim/genesis';
import { fieldCensus, GUILD_NAMES } from '../../src/sim/plants';
import { YEAR, YEAR_START } from '../../src/sim/time';
import { encodePng } from './png';

/** When in each year the fields are counted and mapped: early August, the height of summer (heath in flower). */
const SUMMER = 0.6;

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: '1-6' },
    seed: { type: 'string' },
    years: { type: 'string', default: '100' },
    maps: { type: 'string' },
    out: { type: 'string', default: 'out/observatory' },
    scale: { type: 'string', default: '2' },
    check: { type: 'boolean', default: false },
    jobs: { type: 'string', default: String(availableParallelism()) },
  },
});
const years = Number(values.years), scale = Number(values.scale), jobs = Number(values.jobs);
if (!Number.isInteger(years) || years < 2) throw new Error(`--years must be a whole number >= 2, got ${values.years}`);
if (!Number.isInteger(jobs) || jobs < 1) throw new Error(`--jobs must be a whole number >= 1, got ${values.jobs}`);
const maps = (values.maps ?? [0, Math.round(years / 4), Math.round(years / 2), years].join(',')).split(',').map(Number);
if (maps.some((y) => !Number.isInteger(y) || y < 0 || y > years)) throw new Error(`--maps must be years from 0 to ${years}, got ${values.maps}`);
const out = resolve(values.out);

/** A seed's century, as its process writes it (seed-N.json). */
interface SeedRun {
  seed: number;
  years: number;
  /** Seconds to make the world, and to run its history. */
  genesisS: number;
  historyS: number;
  land: number;
  /** Per year (0 = the first summer): tonnes per guild, hectares each covers most, bare, grazers, grazing, fires. */
  mass: number[][];
  main: number[][];
  bare: number[];
  grazers: number[];
  grazersPeak: number[];
  pressure: number[];
  fires: number[];
  burnt: number[];
  gaps: number[];
  /** The share of the land whose main cover is the same in the middle year and the last. */
  sameCover: number;
  /** Whether every number of the fields stayed finite and in range. */
  sound: boolean;
  maps: { year: number; file: string }[];
}

async function main(): Promise<void> {
  const seeds = parseSeeds(values.seeds!);
  mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  console.log(`observatory: seeds ${seeds.join(', ')} · ${years} years · ${Math.min(jobs, seeds.length)} at once · ${out}`);
  const queue = [...seeds];
  const runOne = async (): Promise<void> => {
    for (let s = queue.shift(); s !== undefined; s = queue.shift()) await child(s);
  };
  await Promise.all(Array.from({ length: Math.min(jobs, seeds.length) }, runOne));
  const runs = seeds.map((s) => JSON.parse(readFileSync(join(out, `seed-${s}.json`), 'utf8')) as SeedRun);
  const verdicts = runs.map(judge);
  for (const v of verdicts) console.log(v.lines.join('\n'));
  writeFileSync(join(out, 'report.html'), report(runs, verdicts));
  const failed = verdicts.filter((v) => !v.ok).map((v) => v.seed);
  console.log(`report: ${join(out, 'report.html')} · ${((performance.now() - t0) / 1000).toFixed(0)} s` + (values.check ? ` · gate ${failed.length ? `FAILED on seeds ${failed.join(', ')}` : 'passed'}` : ''));
  if (values.check && failed.length) process.exit(1);
}

function parseSeeds(spec: string): number[] {
  const seeds: number[] = [];
  for (const part of spec.split(',')) {
    const m = /^(\d+)(?:-(\d+))?$/.exec(part.trim());
    if (!m) throw new Error(`--seeds: "${part}" is not a seed or a range like 1-6`);
    for (let s = Number(m[1]); s <= Number(m[2] ?? m[1]); s++) seeds.push(s);
  }
  if (!seeds.length) throw new Error('--seeds names no seed');
  return seeds;
}

function child(seed: number): Promise<void> {
  return new Promise((ok, fail) => {
    const args = ['--import', 'tsx', 'tools/observatory/observe.ts', '--seed', String(seed), '--years', String(years), '--maps', maps.join(','), '--out', out, '--scale', String(scale)];
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', fail);
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`observatory: seed ${seed} failed (exit ${code})`))));
  });
}

async function runSeed(seed: number): Promise<void> {
  mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  const state = genesis({ seed, agents: 0 });
  const t1 = performance.now();
  const w = worldLand(seed), rivers = riversOf(w), stats = emptyStats();
  const run: SeedRun = {
    seed, years, genesisS: (t1 - t0) / 1000, historyS: 0, land: 0, mass: [], main: [], bare: [], grazers: [], grazersPeak: [], pressure: [], fires: [], burnt: [], gaps: [], sameCover: 0, sound: true, maps: [],
  };
  let middle: Int8Array | null = null, last = { fires: 0, burnt: 0, gaps: 0 };
  for (let y = 0; y <= years; y++) {
    passTime(state, (y + SUMMER - YEAR_START) * YEAR, stats);
    const c = fieldCensus(state);
    run.land = c.land;
    run.mass.push(c.mass.map((m) => Math.round(m)));
    run.main.push(c.main.map((m) => Math.round(m)));
    run.bare.push(Math.round(c.bare));
    run.grazers.push(Math.round(c.grazers));
    run.grazersPeak.push(+c.grazersPeak.toFixed(2));
    run.pressure.push(+c.pressure.toFixed(4));
    run.fires.push(stats.fires - last.fires);
    run.burnt.push(stats.burnt - last.burnt);
    run.gaps.push(stats.gaps - last.gaps);
    last = { fires: stats.fires, burnt: stats.burnt, gaps: stats.gaps };
    if (!sound(state)) run.sound = false;
    if (y === Math.round(years / 2)) middle = c.mainOf;
    if (y === years && middle) {
      let same = 0, land = 0;
      for (let k = 0; k < middle.length; k++) if (middle[k]! > -2) { land++; if (middle[k] === c.mainOf[k]) same++; }
      run.sameCover = same / Math.max(1, land);
    }
    if (maps.includes(y)) {
      const img = paintMap(state.field, w.site, { scale, t: state.t, rivers });
      const file = `seed-${seed}-year-${y}.png`;
      writeFileSync(join(out, file), encodePng(img.width, img.height, img.data));
      run.maps.push({ year: y, file });
    }
  }
  run.historyS = (performance.now() - t1) / 1000;
  writeFileSync(join(out, `seed-${seed}.json`), JSON.stringify(run));
  console.log(`seed ${seed}: made in ${run.genesisS.toFixed(1)} s, ${years} years in ${run.historyS.toFixed(1)} s`);
}

/** Every cover in [0, 1], every grazer count finite and not negative. */
function sound(state: ReturnType<typeof genesis>): boolean {
  const f = state.field;
  for (let i = 0; i < f.cover.length; i++) { const v = f.cover[i]!; if (!(v >= 0 && v <= 1)) return false; }
  for (let i = 0; i < f.grazers.length; i++) { const v = f.grazers[i]!; if (!(v >= 0 && Number.isFinite(v))) return false; }
  return true;
}

// --- The gate -------------------------------------------------------------------------------------------------------

/**
 * M2's gate, "fields stay stable over decades of history" (docs/DESIGN.md), made measurable (docs/CHECKS.md):
 *  - sound: every cover in [0, 1] and every grazer count finite, every year;
 *  - bounded: each guild's tonnes stay within half and one and a half times their mean over the run, every year;
 *  - no drift: each guild's mean over the last fifth of the run within 20 % of its mean over the first fifth;
 *  - grazers: they live on (at least 0.05 a hectare on average), within a third and three times their mean;
 *  - the pattern holds: the same main cover on at least 70 % of the land in the middle year and the last.
 */
const BOUND = [0.5, 1.5] as const, DRIFT = 0.2, GRAZERS_MIN = 0.05, GRAZERS_BOUND = [1 / 3, 3] as const, SAME = 0.7;

interface Verdict { seed: number; ok: boolean; lines: string[]; rows: [string, string, boolean][] }

function judge(r: SeedRun): Verdict {
  const rows: [string, string, boolean][] = [];
  const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  rows.push(['sound', r.sound ? 'every cover in [0, 1], every count finite' : 'a field left its range', r.sound]);
  const fifth = Math.max(1, Math.floor(r.mass.length / 5));
  GUILD_NAMES.forEach((name, g) => {
    const series = r.mass.map((m) => m[g]!), m = mean(series), lo = Math.min(...series) / m, hi = Math.max(...series) / m;
    rows.push([`${name}: bounded`, `${(lo * 100).toFixed(0)}–${(hi * 100).toFixed(0)} % of its mean (${kt(m)})`, lo >= BOUND[0] && hi <= BOUND[1]]);
    const drift = mean(series.slice(-fifth)) / mean(series.slice(0, fifth)) - 1;
    rows.push([`${name}: no drift`, `${drift >= 0 ? '+' : ''}${(drift * 100).toFixed(1)} % from the first ${fifth} years to the last`, Math.abs(drift) <= DRIFT]);
  });
  const density = r.grazers.map((g) => g / r.land), gm = mean(density), glo = Math.min(...density) / gm, ghi = Math.max(...density) / gm;
  rows.push(['grazers live on', `${gm.toFixed(2)} a hectare on average, ${(glo * 100).toFixed(0)}–${(ghi * 100).toFixed(0)} % of it`, gm >= GRAZERS_MIN && glo >= GRAZERS_BOUND[0] && ghi <= GRAZERS_BOUND[1]]);
  rows.push(['the pattern holds', `${(r.sameCover * 100).toFixed(1)} % of the land keeps its main cover from year ${Math.round(r.years / 2)} to ${r.years}`, r.sameCover >= SAME]);
  const ok = rows.every((x) => x[2]);
  const lines = [`seed ${r.seed} ${ok ? 'stable' : 'UNSTABLE'} (${(r.land / 100).toFixed(0)} km² of land)`, ...rows.map(([a, b, pass]) => `  ${pass ? 'ok  ' : 'FAIL'} ${a}: ${b}`)];
  return { seed: r.seed, ok, lines, rows };
}

const kt = (t: number): string => (t >= 1e6 ? `${(t / 1e6).toFixed(2)} Mt` : `${(t / 1e3).toFixed(0)} kt`);

// --- The report -----------------------------------------------------------------------------------------------------

const COLOURS = ['#7ea24a', '#8c5f86', '#3d6a2a', '#284733'];

/** A line chart as inline SVG: one line per series over the years. */
function chart(title: string, series: { name: string; colour: string; values: number[] }[], unit: (v: number) => string, w = 520, h = 180): string {
  const n = Math.max(...series.map((s) => s.values.length)), max = Math.max(1e-9, ...series.flatMap((s) => s.values)) * 1.08;
  const L = 56, R = 8, T = 22, B = 22, x = (i: number): number => L + ((w - L - R) * i) / Math.max(1, n - 1), y = (v: number): number => T + (h - T - B) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => `<text x="${L - 6}" y="${y(max * f / 1.08) + 4}" text-anchor="end">${unit((max * f) / 1.08)}</text><line x1="${L}" x2="${w - R}" y1="${y((max * f) / 1.08)}" y2="${y((max * f) / 1.08)}" class="grid"/>`).join('');
  const years = [0, Math.round((n - 1) / 2), n - 1].map((i) => `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">year ${i}</text>`).join('');
  const lines = series.map((s) => `<polyline fill="none" stroke="${s.colour}" stroke-width="1.8" points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"><title>${s.name}</title></polyline>`).join('');
  const legend = series.map((s, i) => `<text x="${L + 6 + i * 92}" y="14" fill="${s.colour}">● ${s.name}</text>`).join('');
  return `<figure><figcaption>${title}</figcaption><svg viewBox="0 0 ${w} ${h}" width="100%">${ticks}${years}${lines}${legend}</svg></figure>`;
}

function report(runs: SeedRun[], verdicts: Verdict[]): string {
  const sections = runs.map((r, i) => {
    const v = verdicts[i]!;
    const mass = chart('Plants, dry matter', GUILD_NAMES.map((name, g) => ({ name, colour: COLOURS[g]!, values: r.mass.map((m) => m[g]!) })), kt);
    const area = chart('Main cover, km²', [...GUILD_NAMES.map((name, g) => ({ name, colour: COLOURS[g]!, values: r.main.map((m) => m[g]! / 100) })), { name: 'bare', colour: '#a39278', values: r.bare.map((b) => b / 100) }], (v) => v.toFixed(0));
    const grazers = chart('Small grazers (hares, rabbits) a hectare, and fires: km² burnt', [{ name: 'grazers', colour: '#c2452a', values: r.grazers.map((g) => g / r.land) }, { name: 'burnt km²/10', colour: '#555', values: r.burnt.map((b) => b / 1000) }], (v) => v.toFixed(2));
    const table = `<table>${v.rows.map(([a, b, ok]) => `<tr class="${ok ? 'ok' : 'bad'}"><td>${ok ? '✓' : '✗'}</td><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;
    const imgs = r.maps.map((m) => `<figure class="map"><img src="${m.file}" alt="seed ${r.seed}, year ${m.year}"><figcaption>year ${m.year}</figcaption></figure>`).join('');
    return `<section><h2>Seed ${r.seed} <span class="${v.ok ? 'ok' : 'bad'}">${v.ok ? 'stable' : 'unstable'}</span></h2>
<p>${(r.land / 100).toFixed(0)} km² of land · made in ${r.genesisS.toFixed(1)} s · ${r.years} years in ${r.historyS.toFixed(1)} s · ${r.fires.reduce((a, b) => a + b, 0)} fires, ${(r.burnt.reduce((a, b) => a + b, 0) / 100).toFixed(0)} km² burnt in all</p>
<div class="maps">${imgs}</div><div class="charts">${mass}${area}${grazers}</div>${table}</section>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Observatory</title><style>
:root{--bg:#f6f4ef;--fg:#222;--muted:#666;--line:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#1b1c1e;--fg:#e8e6e1;--muted:#9a9a9a;--line:#333}}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif;margin:0 auto;max-width:1180px;padding:16px}
h1{font-size:22px}h2{font-size:18px;margin-top:32px}span.ok{color:#3c8a3c}span.bad,.bad td{color:#c0392b}
.maps{display:flex;flex-wrap:wrap;gap:8px}.map{margin:0}.map img{width:270px;max-width:100%;border-radius:4px}figcaption{color:var(--muted);font-size:12px}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}svg text{font-size:11px;fill:var(--muted)}svg .grid{stroke:var(--line)}
table{border-collapse:collapse;margin-top:8px}td{padding:2px 8px;border-bottom:1px solid var(--line)}
</style></head><body><h1>Observatory: ${runs.length} worlds, ${years} years of plants and small grazers</h1>
<p>Each world is made from its seed and runs ${years} years of history without minds; the fields are counted every summer. The gate (docs/CHECKS.md): ${verdicts.every((v) => v.ok) ? 'passed on every seed' : `failed on seeds ${verdicts.filter((v) => !v.ok).map((v) => v.seed).join(', ')}`}.</p>
${sections}</body></html>`;
}

if (values.seed !== undefined) await runSeed(Number(values.seed));
else await main();
