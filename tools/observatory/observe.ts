/**
 * The observatory: many worlds without a window, run for decades of history, charted and mapped. M2's plants and
 * small grazers (src/sim/plants.ts), M3's animals (src/sim/fauna.ts), M4's peoples (src/sim/people.ts); the rest joins
 * it as it arrives (docs/DESIGN.md).
 *
 *   npm run observe                                  seeds 1–6, 50 years, out/observatory/report.html
 *   npm run observe -- --seeds 1-3 --years 100 --maps 0,50,100
 *   npm run observe -- --check                       M2's, M3's and M4's gates: the fields and the animals stay stable,
 *                                                    the peoples live on and villages form (docs/CHECKS.md)
 *   npm run observe -- --no-people                   the fields and the animals alone (M3's world)
 *   npm run observe -- --no-animals --years 100      the fields alone (M2's century; no people either: they hunt)
 *
 * Each seed runs in a process of its own (as many at once as there are cores): its world is made, then history runs
 * without minds (`passTime`), and every year at the height of summer the fields, the animals and the peoples are
 * counted (`fieldCensus`, `faunaCensus`, `peopleCensus`). The maps are the plain 2D map (src/map/paint.ts). The report
 * is one HTML page with the charts, the maps and the gates' table.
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
import { CAUSES, faunaCensus, HUNTED } from '../../src/sim/fauna';
import { genesis } from '../../src/sim/genesis';
import { DEATHS, peopleCensus } from '../../src/sim/people';
import { PEOPLES } from '../../src/sim/peoples';
import { fieldCensus, GUILD_NAMES } from '../../src/sim/plants';
import { SPECIES } from '../../src/sim/species';
import { YEAR, YEAR_START } from '../../src/sim/time';
import { encodePng } from './png';

/** When in each year the fields are counted and mapped: early August, the height of summer (heath in flower). */
const SUMMER = 0.6;

const { values } = parseArgs({
  options: {
    seeds: { type: 'string', default: '1-6' },
    seed: { type: 'string' },
    years: { type: 'string', default: '50' },
    maps: { type: 'string' },
    out: { type: 'string', default: 'out/observatory' },
    scale: { type: 'string', default: '2' },
    check: { type: 'boolean', default: false },
    'no-animals': { type: 'boolean', default: false },
    'no-people': { type: 'boolean', default: false },
    jobs: { type: 'string', default: String(availableParallelism()) },
  },
});
const years = Number(values.years), scale = Number(values.scale), jobs = Number(values.jobs), animals = !values['no-animals'], people = animals && !values['no-people'];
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
  /** The animals (empty without them): slots, and per year (0 = the first summer) the living of each kind. */
  slots: number;
  alive: number[][];
  /** Over the whole run, per kind: births, deaths by cause (`CAUSES`, index 0 unused), kills made, arrivals over the neck. */
  births: number[];
  died: number[][];
  kills: number[];
  arrived: number[];
  /** The peoples (empty without them): person slots, and per year (0 = the first summer) per people the living, bands,
   *  villages, huts and hectares tilled; over the run per people its births and deaths by cause (`DEATHS`), and the
   *  animals it killed, per kind. */
  personSlots: number;
  folk: { alive: number[]; bands: number[]; villages: number[]; huts: number[]; fields: number[] }[];
  folkBirths: number[];
  folkDied: number[][];
  folkKills: number[];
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
    const args = ['--import', 'tsx', 'tools/observatory/observe.ts', '--seed', String(seed), '--years', String(years), '--maps', maps.join(','), '--out', out, '--scale', String(scale), ...(animals ? [] : ['--no-animals']), ...(people ? [] : ['--no-people'])];
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit'] });
    p.on('error', fail);
    p.on('exit', (code) => (code === 0 ? ok() : fail(new Error(`observatory: seed ${seed} failed (exit ${code})`))));
  });
}

async function runSeed(seed: number): Promise<void> {
  mkdirSync(out, { recursive: true });
  const t0 = performance.now();
  const state = genesis({ seed, agents: 0, animals, people });
  const t1 = performance.now();
  const w = worldLand(seed), rivers = riversOf(w), stats = emptyStats();
  const run: SeedRun = {
    seed, years, genesisS: (t1 - t0) / 1000, historyS: 0, land: 0, mass: [], main: [], bare: [], grazers: [], grazersPeak: [], pressure: [], fires: [], burnt: [], gaps: [], sameCover: 0, sound: true, maps: [],
    slots: state.animalSlots, alive: [], births: [], died: [], kills: [], arrived: [],
    personSlots: state.personSlots, folk: [], folkBirths: [], folkDied: [], folkKills: [],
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
    if (animals) run.alive.push(faunaCensus(state, state.t).alive);
    if (people) {
      const pc = peopleCensus(state, state.t);
      run.folk.push({ alive: pc.alive, bands: pc.bands, villages: pc.villages, huts: pc.huts, fields: pc.fields.map((f) => Math.round(f)) });
    }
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
  if (animals) {
    const F = stats.fauna;
    run.births = F.births; run.kills = F.kills; run.arrived = F.arrived;
    run.died = SPECIES.map((_, s) => CAUSES.map((_, c) => F.died[s * CAUSES.length + c]!));
  }
  if (people) {
    const P = stats.people;
    run.folkBirths = P.births; run.folkKills = P.kills;
    run.folkDied = PEOPLES.map((_, p) => DEATHS.map((_, c) => P.died[p * DEATHS.length + c]!));
  }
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
 *  - no drift: each guild's mean over the last 20 years within 20 % of its mean over the first 20 (two decades: the
 *    swing of one big fire evens out over them; a shorter run compares its halves);
 *  - grazers: they live on (at least 0.05 a hectare on average), within a third and three times their mean;
 *  - the pattern holds: the same main cover on at least 70 % of the land in the middle year and the last.
 */
const BOUND = [0.5, 1.5] as const, DRIFT = 0.2, DRIFT_YEARS = 20, GRAZERS_MIN = 0.05, GRAZERS_BOUND = [1 / 3, 3] as const, SAME = 0.7;

interface Verdict { seed: number; ok: boolean; lines: string[]; rows: [string, string, boolean][] }

function judge(r: SeedRun): Verdict {
  const rows: [string, string, boolean][] = [];
  const mean = (a: number[]): number => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
  rows.push(['sound', r.sound ? 'every cover in [0, 1], every count finite' : 'a field left its range', r.sound]);
  const span = Math.max(1, Math.min(DRIFT_YEARS, Math.floor(r.mass.length / 2)));
  GUILD_NAMES.forEach((name, g) => {
    const series = r.mass.map((m) => m[g]!), m = mean(series), lo = Math.min(...series) / m, hi = Math.max(...series) / m;
    rows.push([`${name}: bounded`, `${(lo * 100).toFixed(0)}–${(hi * 100).toFixed(0)} % of its mean (${kt(m)})`, lo >= BOUND[0] && hi <= BOUND[1]]);
    const drift = mean(series.slice(-span)) / mean(series.slice(0, span)) - 1;
    rows.push([`${name}: no drift`, `${drift >= 0 ? '+' : ''}${(drift * 100).toFixed(1)} % from the first ${span} years to the last`, Math.abs(drift) <= DRIFT]);
  });
  const density = r.grazers.map((g) => g / r.land), gm = mean(density), glo = Math.min(...density) / gm, ghi = Math.max(...density) / gm;
  rows.push(['grazers live on', `${gm.toFixed(2)} a hectare on average, ${(glo * 100).toFixed(0)}–${(ghi * 100).toFixed(0)} % of it`, gm >= GRAZERS_MIN && glo >= GRAZERS_BOUND[0] && ghi <= GRAZERS_BOUND[1]]);
  rows.push(['the pattern holds', `${(r.sameCover * 100).toFixed(1)} % of the land keeps its main cover from year ${Math.round(r.years / 2)} to ${r.years}`, r.sameCover >= SAME]);
  if (r.alive.length) rows.push(...judgeAnimals(r));
  if (r.folk.length) rows.push(...judgePeople(r));
  const ok = rows.every((x) => x[2]);
  const lines = [`seed ${r.seed} ${ok ? 'stable' : 'UNSTABLE'} (${(r.land / 100).toFixed(0)} km² of land)`, ...rows.map(([a, b, pass]) => `  ${pass ? 'ok  ' : 'FAIL'} ${a}: ${b}`)];
  return { seed: r.seed, ok, lines, rows };
}

/**
 * M3's gate, "a headless 50-year run shows stable populations" (docs/DESIGN.md), made measurable (docs/CHECKS.md),
 * counted from year `SETTLE` (the opening's numbers and ages settle first):
 *  - every kind lives on: alive in at least 90 % of the summers (a kind may die out for a while: wanderers come back
 *    over the neck);
 *  - the many hold steady: a kind of 100 or more on average stays within a third and three times its mean;
 *  - no drift: such a kind's mean over the last quarter within half and twice its mean over the first half;
 *  - room: the living never fill 90 % of the animal slots.
 */
const SETTLE = 10, PRESENT = 0.9, MANY = 100, HERD_BOUND = [1 / 3, 3] as const, HERD_DRIFT = [0.5, 2] as const, ROOM = 0.9;

/** Each kind's numbers from year `SETTLE` on. */
function settled(r: SeedRun): number[][] {
  if (r.alive.length < SETTLE + 10) throw new Error(`observatory: the animals' gate needs at least ${SETTLE + 9} years, the run has ${r.alive.length - 1}`);
  return SPECIES.map((_, s) => r.alive.slice(SETTLE).map((a) => a[s]!));
}

function judgeAnimals(r: SeedRun): [string, string, boolean][] {
  const series = settled(r), mean = (a: number[]): number => a.reduce((x, v) => x + v, 0) / Math.max(1, a.length);
  const presence = series.map((a) => a.filter((n) => n > 0).length / a.length);
  const rarest = presence.indexOf(Math.min(...presence));
  const rows: [string, string, boolean][] = [];
  rows.push(['every kind lives on', `all ${SPECIES.length} kinds alive in ${(presence[rarest]! * 100).toFixed(0)} % of the summers or more (the rarest: ${SPECIES[rarest]!.name})`, presence[rarest]! >= PRESENT]);
  const many = series.map((a, s) => ({ s, a, m: mean(a) })).filter((k) => k.m >= MANY);
  let worst = { name: '', lo: 1, hi: 1, out: 0 };
  for (const k of many) {
    const lo = Math.min(...k.a) / k.m, hi = Math.max(...k.a) / k.m, out = Math.max(HERD_BOUND[0] / lo, hi / HERD_BOUND[1]);
    if (out > worst.out) worst = { name: SPECIES[k.s]!.name, lo, hi, out };
  }
  rows.push(['the many hold steady', `${many.length} kinds of ${MANY}+; the widest swing: ${worst.name} ${(worst.lo * 100).toFixed(0)}–${(worst.hi * 100).toFixed(0)} % of its mean`, worst.out <= 1]);
  const span = series[0]!.length, half = Math.floor(span / 2), quarter = Math.max(1, Math.floor(span / 4));
  let drift = { name: '', ratio: 1, out: 0 };
  for (const k of many) {
    const ratio = mean(k.a.slice(-quarter)) / Math.max(1e-9, mean(k.a.slice(0, half))), out = Math.max(HERD_DRIFT[0] / ratio, ratio / HERD_DRIFT[1]);
    if (out > drift.out) drift = { name: SPECIES[k.s]!.name, ratio, out };
  }
  rows.push(['the animals do not drift', `the most: ${drift.name}, ${(drift.ratio * 100).toFixed(0)} % of its early mean (years ${SETTLE}–${SETTLE + half - 1}) in the last ${quarter} years`, drift.out <= 1]);
  const peak = Math.max(...r.alive.map((a) => a.reduce((x, v) => x + v, 0)));
  rows.push(['room in the tables', `at most ${peak} animals in ${r.slots} slots (${((peak / r.slots) * 100).toFixed(0)} %)`, peak < ROOM * r.slots]);
  return rows;
}

/**
 * M4's gate, "villages form from needs alone, on many seeds" (docs/DESIGN.md), made measurable (docs/CHECKS.md):
 *  - every people lives on: each of them never below `EACH_FLOOR` of its own number at the start, in any summer (the
 *    total alone hid the dwarves thinning to a quarter while the humans grew, ledger row 32);
 *  - villages form: none at the start (the peoples begin as bands of foragers), at least `VILLAGES` on average over the
 *    last ten summers, and some by year `VILLAGES_BY`;
 *  - the peoples hold: all of them together within half and three times their number at the start, every summer;
 *  - room: the living never fill half of the person slots.
 */
const EACH_FLOOR = 0.4, VILLAGES = 3, VILLAGES_BY = 15, FOLK_BOUND = [0.5, 3] as const, FOLK_ROOM = 0.5;

function judgePeople(r: SeedRun): [string, string, boolean][] {
  const rows: [string, string, boolean][] = [], total = (a: number[]): number => a.reduce((x, v) => x + v, 0);
  const floor = PEOPLES.map((_, p) => Math.min(...r.folk.map((f) => f.alive[p]!)) / Math.max(1, r.folk[0]!.alive[p]!));
  const weakest = floor.indexOf(Math.min(...floor)), w = r.folk.map((f) => f.alive[weakest]!);
  rows.push(['every people lives on', `the weakest, the ${PEOPLES[weakest]!.plural}: ${w[0]} at the start, at least ${Math.min(...w)} (${(floor[weakest]! * 100).toFixed(0)} %), ${w[w.length - 1]} at the end`, floor[weakest]! >= EACH_FLOOR && Math.min(...w) > 0]);
  const villages = r.folk.map((f) => total(f.villages)), late = villages.slice(-10), lateMean = total(late) / late.length;
  const first = villages.findIndex((v) => v > 0);
  rows.push(['villages form from needs alone', `${villages[0]} at the start, the first in year ${first < 0 ? '—' : first}, ${lateMean.toFixed(1)} on average over the last ${late.length} summers`, villages[0] === 0 && first >= 0 && first <= VILLAGES_BY && lateMean >= VILLAGES]);
  const alive = r.folk.map((f) => total(f.alive)), lo = Math.min(...alive) / alive[0]!, hi = Math.max(...alive) / alive[0]!;
  rows.push(['the peoples hold', `${alive[0]} at the start, ${(lo * 100).toFixed(0)}–${(hi * 100).toFixed(0)} % of it over the run, ${alive[alive.length - 1]} at the end`, lo >= FOLK_BOUND[0] && hi <= FOLK_BOUND[1]]);
  const peak = Math.max(...alive);
  rows.push(['room for the people', `at most ${peak} people in ${r.personSlots} slots (${((peak / r.personSlots) * 100).toFixed(0)} %)`, peak < FOLK_ROOM * r.personSlots]);
  return rows;
}

const kt = (t: number): string => (t >= 1e6 ? `${(t / 1e6).toFixed(2)} Mt` : `${(t / 1e3).toFixed(0)} kt`);

// --- The report -----------------------------------------------------------------------------------------------------

const COLOURS = ['#7ea24a', '#8c5f86', '#3d6a2a', '#284733'];

/** A line chart as inline SVG: one line per series over the years. */
function chart(title: string, series: { name: string; colour: string; values: number[] }[], unit: (v: number) => string, w = 520, h = 180): string {
  const n = Math.max(...series.map((s) => s.values.length)), max = Math.max(1e-9, ...series.flatMap((s) => s.values)) * 1.08;
  const per = Math.max(1, Math.floor((w - 56) / 92)), T = 22 + 13 * (Math.ceil(series.length / per) - 1);
  const L = 56, R = 8, B = 22, x = (i: number): number => L + ((w - L - R) * i) / Math.max(1, n - 1), y = (v: number): number => T + (h - T - B) * (1 - v / max);
  const ticks = [0, 0.5, 1].map((f) => `<text x="${L - 6}" y="${y(max * f / 1.08) + 4}" text-anchor="end">${unit((max * f) / 1.08)}</text><line x1="${L}" x2="${w - R}" y1="${y((max * f) / 1.08)}" y2="${y((max * f) / 1.08)}" class="grid"/>`).join('');
  const years = [0, Math.round((n - 1) / 2), n - 1].map((i) => `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">year ${i}</text>`).join('');
  const lines = series.map((s) => `<polyline fill="none" stroke="${s.colour}" stroke-width="1.8" points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"><title>${s.name}</title></polyline>`).join('');
  const legend = series.map((s, i) => `<text x="${L + 6 + (i % per) * 92}" y="${14 + 13 * Math.floor(i / per)}" fill="${s.colour}">● ${s.name}</text>`).join('');
  return `<figure><figcaption>${title}</figcaption><svg viewBox="0 0 ${w} ${h}" width="100%">${ticks}${years}${lines}${legend}</svg></figure>`;
}

/** The animals over the years: the big plant-eaters, the hunters, the birds. */
function animalCharts(r: SeedRun): string {
  const kinds = (pick: (s: number) => boolean): { name: string; colour: string; values: number[] }[] =>
    SPECIES.flatMap((sp, s) => (pick(s) ? [{ name: sp.name, colour: sp.colour, values: r.alive.map((a) => a[s]!) }] : []));
  const n = (v: number): string => v.toFixed(0);
  return `<div class="charts">${chart('Plant-eaters, alive each summer', kinds((s) => !SPECIES[s]!.flies && !SPECIES[s]!.hunting), n)}${chart('Hunters and bears', kinds((s) => !SPECIES[s]!.flies && !!SPECIES[s]!.hunting), n)}${chart('Birds', kinds((s) => SPECIES[s]!.flies), n)}</div>`;
}

/** The peoples over the years: each people's living, the villages and huts, the fields; and a table of their lives. */
function peopleCharts(r: SeedRun): string {
  const per = (pick: (f: SeedRun['folk'][number]) => number[]): { name: string; colour: string; values: number[] }[] =>
    PEOPLES.map((pe, p) => ({ name: pe.plural, colour: pe.colour, values: r.folk.map((f) => pick(f)[p]!) }));
  const n = (v: number): string => v.toFixed(0), sum = (a: number[]): number => a.reduce((x, v) => x + v, 0);
  const built = chart('Villages, and huts / 10', [
    { name: 'villages', colour: '#b5523b', values: r.folk.map((f) => sum(f.villages)) },
    { name: 'huts / 10', colour: '#8a7a5a', values: r.folk.map((f) => sum(f.huts) / 10) },
    { name: 'bands', colour: '#5a7a9a', values: r.folk.map((f) => sum(f.bands)) },
  ], n);
  const head = `<tr><th>people</th><th>at the start</th><th>at the end</th><th>born</th>${DEATHS.slice(1).map((d) => `<th>${d}</th>`).join('')}<th>animals killed</th></tr>`;
  const kills = sum(r.folkKills);
  const rows = PEOPLES.map((pe, p) => `<tr><td>${pe.plural}</td><td class="n">${r.folk[0]!.alive[p]}</td><td class="n">${r.folk[r.folk.length - 1]!.alive[p]}</td><td class="n">${r.folkBirths[p]}</td>${DEATHS.slice(1).map((_, c) => `<td class="n">${r.folkDied[p]![c + 1]}</td>`).join('')}<td class="n">${p === 0 ? kills : ''}</td></tr>`).join('');
  return `<div class="charts">${chart('Peoples, alive each summer', per((f) => f.alive), n)}${built}${chart('Fields, hectares tilled', per((f) => f.fields), n)}</div><div class="scroll"><table>${head}${rows}</table></div>`;
}

/** Per kind: its numbers from year SETTLE, and over the run its births, deaths by cause, kills and arrivals. */
function animalTable(r: SeedRun): string {
  const series = settled(r), causes = CAUSES.slice(1);
  const head = `<tr><th>kind</th><th>mean</th><th>range</th><th>born</th>${causes.map((c) => `<th>${c}</th>`).join('')}<th>kills made</th><th>came over the neck</th></tr>`;
  const rows = SPECIES.map((sp, s) => {
    const a = series[s]!, m = a.reduce((x, v) => x + v, 0) / a.length;
    return `<tr><td>${sp.name}</td><td class="n">${m.toFixed(0)}</td><td class="n">${Math.min(...a)}–${Math.max(...a)}</td><td class="n">${r.births[s]}</td>${causes.map((_, c) => `<td class="n">${r.died[s]![c + 1]}</td>`).join('')}<td class="n">${r.kills[s]}</td><td class="n">${r.arrived[s]}</td></tr>`;
  }).join('');
  const hunted = r.died.reduce((x, d) => x + d[HUNTED]!, 0);
  return `<div class="scroll"><table>${head}${rows}</table></div><p>From year ${SETTLE} to ${r.years}; births and deaths over the whole run (${hunted} hunted).</p>`;
}

function report(runs: SeedRun[], verdicts: Verdict[]): string {
  const sections = runs.map((r, i) => {
    const v = verdicts[i]!;
    const mass = chart('Plants, dry matter', GUILD_NAMES.map((name, g) => ({ name, colour: COLOURS[g]!, values: r.mass.map((m) => m[g]!) })), kt);
    const area = chart('Main cover, km²', [...GUILD_NAMES.map((name, g) => ({ name, colour: COLOURS[g]!, values: r.main.map((m) => m[g]! / 100) })), { name: 'bare', colour: '#a39278', values: r.bare.map((b) => b / 100) }], (v) => v.toFixed(0));
    const grazers = chart('Small grazers (hares, rabbits) a hectare, and fires: km² burnt', [{ name: 'grazers', colour: '#c2452a', values: r.grazers.map((g) => g / r.land) }, { name: 'burnt km²/10', colour: '#555', values: r.burnt.map((b) => b / 1000) }], (v) => v.toFixed(2));
    const beasts = r.alive.length ? animalCharts(r) + animalTable(r) : '';
    const folk = r.folk.length ? peopleCharts(r) : '';
    const table = `<table>${v.rows.map(([a, b, ok]) => `<tr class="${ok ? 'ok' : 'bad'}"><td>${ok ? '✓' : '✗'}</td><td>${a}</td><td>${b}</td></tr>`).join('')}</table>`;
    const imgs = r.maps.map((m) => `<figure class="map"><img src="${m.file}" alt="seed ${r.seed}, year ${m.year}"><figcaption>year ${m.year}</figcaption></figure>`).join('');
    return `<section><h2>Seed ${r.seed} <span class="${v.ok ? 'ok' : 'bad'}">${v.ok ? 'stable' : 'unstable'}</span></h2>
<p>${(r.land / 100).toFixed(0)} km² of land · made in ${r.genesisS.toFixed(1)} s · ${r.years} years in ${r.historyS.toFixed(1)} s · ${r.fires.reduce((a, b) => a + b, 0)} fires, ${(r.burnt.reduce((a, b) => a + b, 0) / 100).toFixed(0)} km² burnt in all</p>
<div class="maps">${imgs}</div><div class="charts">${mass}${area}${grazers}</div>${beasts}${folk}${table}</section>`;
  }).join('\n');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Observatory</title><style>
:root{--bg:#f6f4ef;--fg:#222;--muted:#666;--line:#ddd}
@media (prefers-color-scheme:dark){:root{--bg:#1b1c1e;--fg:#e8e6e1;--muted:#9a9a9a;--line:#333}}
body{background:var(--bg);color:var(--fg);font:14px/1.45 system-ui,sans-serif;margin:0 auto;max-width:1180px;padding:16px}
h1{font-size:22px}h2{font-size:18px;margin-top:32px}span.ok{color:#3c8a3c}span.bad,.bad td{color:#c0392b}
.maps{display:flex;flex-wrap:wrap;gap:8px}.map{margin:0}.map img{width:270px;max-width:100%;border-radius:4px}figcaption{color:var(--muted);font-size:12px}
.charts{display:grid;grid-template-columns:repeat(auto-fit,minmax(340px,1fr));gap:12px}svg text{font-size:11px;fill:var(--muted)}svg .grid{stroke:var(--line)}
table{border-collapse:collapse;margin-top:8px}td,th{padding:2px 8px;border-bottom:1px solid var(--line)}th{text-align:left;font-weight:600}
td.n{text-align:right;font-variant-numeric:tabular-nums}.scroll{overflow-x:auto}
</style></head><body><h1>Observatory: ${runs.length} worlds, ${years} years of plants${animals ? ' and animals' : ' and small grazers'}${people ? ' and peoples' : ''}</h1>
<p>Each world is made from its seed and runs ${years} years of history without minds; the fields${animals ? ', the animals' : ''}${people ? ' and the peoples' : ''} are counted every summer. The gate (docs/CHECKS.md): ${verdicts.every((v) => v.ok) ? 'passed on every seed' : `failed on seeds ${verdicts.filter((v) => !v.ok).map((v) => v.seed).join(', ')}`}.</p>
${sections}</body></html>`;
}

if (values.seed !== undefined) await runSeed(Number(values.seed));
else await main();
