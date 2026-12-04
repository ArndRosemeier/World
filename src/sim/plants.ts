/**
 * The living plants and the small grazers that eat them: fields over the map in cells of a hectare, not entities
 * (the design: "Plant species are biomass fields per grid cell that grow by climate, soil and water, compete, spread
 * seed, burn and recover (succession). Grazers eat the field"). Every `PLANT_STEP` the commit grows them
 * (`growFields`); genesis lets them grow for a century first (`settleFields`), so a world opens on woods, heath and
 * meadows in their own balance, glades and old burns and all.
 *
 * Plants are four guilds, each a cover (0..1) per cell, under the room its site gives it (`capacity`, from the land's
 * soil, wetness, warmth and shelter):
 *  - growth: logistic in the growing season, in the room the others leave it (Lotka–Volterra competition: trees shade
 *    the ground layer, heath crowds out grass on poor ground, broadleaf overtops pine where both can grow);
 *  - seed: into free room, from the neighbours (woods advance at their edges) and from afar (a little everywhere);
 *  - fire: in late summer, more in dry years; it starts where there is fuel and runs cell to cell through it (heath
 *    and pine burn, wet broadleaf woods stop it); grass resprouts, heath and pine come back from seed;
 *  - gaps: an old tree falls or a storm throws a stand, and the glade fills again over decades.
 *
 * The small grazers (hares and rabbits) are a number per hectare: they eat the ground layer's forage (green in summer,
 * dry in winter, `forageAt`), breed in spring and summer as far as they are fed, die of age, predators, crowding and
 * hunger, and spread to their neighbours. What they take (`pressure`) slows the heath and kills tree seedlings, so
 * grazed ground stays open. Deer (M3) will eat the same forage and add to the same pressure.
 *
 * Every random number is a hash of the seed, the step and a cell or a count (random.ts), so the fields are the same
 * world for the same seed; the step reads the fields as they were at its start (neighbours' seed, grazers moving),
 * so the order cells are visited in changes nothing but the fires, which run in a fixed order.
 */
import { clamp, smoothstep } from '@futuremagic/core';
import type { Site } from '../land/site';
import { clearedShares } from './camp';
import { saltedSeed, SALT, streamRandom } from './random';
import { FIELD, GUILDS, mutable, NONE, type SimState } from './state';
import type { Columns } from './table';
import { DAY, YEAR_START } from './time';

/** How often the fields grow: every 5 game days, 73 steps a year (time.ts `YEAR`). */
export const PLANT_STEP = 5 * DAY;
/** Steps a year. */
export const STEPS_A_YEAR = 73;

export const GRASS = 0, HEATH = 1, BROADLEAF = 2, PINE = 3;
export const GUILD_NAMES = ['grass', 'heath', 'broadleaf', 'pine'] as const;

interface Guild {
  /** Logistic growth per year of growing season, into the room it has. */
  readonly growth: number;
  /** Seeding into free room per year, per unit of the neighbours' cover. */
  readonly seed: number;
  /** Seed from afar, per year, into free room. */
  readonly rain: number;
  /** Dry matter at full cover, t/ha. */
  readonly mass: number;
  /** How readily its cover burns. */
  readonly fuel: number;
  /** The share of its cover a fire leaves. */
  readonly survives: number;
}

/** The guilds: grass and herbs, heath and scrub (heather, gorse, bracken), broadleaf woods (oak, ash, alder), pine. */
export const GUILD: readonly Guild[] = [
  { growth: 4, seed: 1, rain: 0.02, mass: 6, fuel: 1, survives: 0.3 },
  { growth: 0.8, seed: 0.3, rain: 0.004, mass: 25, fuel: 1.3, survives: 0.1 },
  { growth: 0.16, seed: 0.06, rain: 0.0005, mass: 280, fuel: 0.25, survives: 0.6 },
  { growth: 0.14, seed: 0.12, rain: 0.001, mass: 220, fuel: 0.9, survives: 0.15 },
];

/**
 * How much of a guild's room (row) another's cover takes (column): competition in units of cover. Trees shade the
 * ground layer; grass and heath only slow the trees' seedlings; broadleaf shades pine more than pine shades it.
 */
const COMPETE: readonly (readonly number[])[] = [
  // (The step writes these sums out for four guilds.)
  [1, 0.7, 0.85, 0.75],
  [0.4, 1, 0.8, 0.7],
  [0.12, 0.25, 1, 0.85],
  [0.12, 0.2, 1.1, 1],
];

/** The least room a guild is reckoned to have (below it, it dies back), so the growth's rate stays finite. */
const MIN_ROOM = 0.005;

/**
 * The room each guild has on a site, 0..1, into `out`: what it covers at most there with nothing else growing.
 * Grass grows wherever there is ground, best on fertile moist lowland and salt-swept coasts; heath on poor, dry and
 * exposed ground; broadleaf woods on deep moist soil, sheltered, below the treeline; pine higher, drier and thinner.
 */
export function capacity(site: Site, k: number, out: Float32Array | number[], at = 0): void {
  const T = site.temperature[k]!, M = site.moisture[k]!, D = site.soil[k]!, E = site.exposure[k]!;
  const ground = smoothstep(0.02, 0.2, D) * smoothstep(-2, 2, T);
  const fertile = D * smoothstep(0.25, 0.55, M) * (1 - 0.5 * smoothstep(0.92, 1, M));
  // Trees: thinned by wind and salt (none on the most exposed ground), and by waterlogging (fen and wet meadow).
  const shelter = 1 - smoothstep(0.25, 0.75, E), drained = 1 - 0.6 * smoothstep(0.88, 1, M);
  out[at + GRASS] = ground * clamp(0.45 + 0.45 * fertile + 0.2 * E, 0, 1);
  out[at + HEATH] = ground * clamp(0.35 + 0.35 * E + 0.3 * (1 - D) + 0.2 * (1 - M) - 0.35 * fertile, 0, 1);
  out[at + BROADLEAF] = smoothstep(6.2, 7.8, T) * smoothstep(0.15, 0.6, D) * smoothstep(0.3, 0.6, M) * shelter * drained;
  out[at + PINE] = smoothstep(4.8, 6.4, T) * smoothstep(0.05, 0.35, D) * smoothstep(0.12, 0.35, M) * (0.25 + 0.75 * shelter) * drained * (1 - smoothstep(0.85, 1, M));
}

// --- The year: when things grow, breed and burn ---------------------------------------------------------------------

/** The growing season: centred on this time of year, a quarter year either side (mid-March to mid-September). */
const GROW_PEAK = 0.45;
/** The breeding season of the small grazers, and the fire season, as times of year. */
const BREED: readonly [number, number] = [0.1, 0.65];
const FIRE: readonly [number, number] = [0.55, 0.8];

/** Years of full growth between y0 and y1 (in `yearsAt` years): a whole year holds exactly one, most of it in summer. */
export function growingYears(y0: number, y1: number): number {
  return Math.floor(y1) - Math.floor(y0) + grownBy(y1 - Math.floor(y1)) - grownBy(y0 - Math.floor(y0));
}

/** The share of a year's growth done by time of year `f` (a cosine season, π·cos over its half year). */
function grownBy(f: number): number {
  const u = f - GROW_PEAK;
  if (u <= -0.25) return 0;
  if (u >= 0.25) return 1;
  return 0.5 * (Math.sin(2 * Math.PI * u) + 1);
}

/** Years of a season [from, to) (times of year) between y0 and y1, counted so a whole year holds exactly one. */
function seasonYears(y0: number, y1: number, season: readonly [number, number]): number {
  const by = (f: number): number => clamp((f - season[0]) / (season[1] - season[0]), 0, 1);
  return Math.floor(y1) - Math.floor(y0) + by(y1 - Math.floor(y1)) - by(y0 - Math.floor(y0));
}

/** How green the ground layer's forage is at time of year `f`, 0..1: greening in spring, browning in autumn. */
export function greenAt(f: number): number {
  return smoothstep(0.18, 0.32, f) * (1 - smoothstep(0.72, 0.92, f));
}

/** How dry a year is: mostly damp (0.25–0.6), one year in five dry (over 1), one in twenty a drought (over 1.5). */
export function dryness(seed: number, year: number): number {
  const u = streamRandom(saltedSeed(seed, SALT.weather), year, 0);
  return 0.25 + 1.5 * u * u * u;
}

// --- The small grazers ----------------------------------------------------------------------------------------------

/** Forage a grazer eats, t of dry matter a year (about 110 g a day: a rabbit, a hare a little more). */
export const INTAKE = 0.04;
/** Young per grazer and year when fully fed through the breeding season. */
const BIRTHS = 7;
/** Deaths per year of age and predators (doubled where the land does not suit them), and of crowding at `CROWD` a hectare. */
const DEATHS = 2;
const CROWD = 4;
/** Deaths per year of hunger, at nothing to eat. */
const STARVE = 6;
/** Forage (t/ha) at which a grazer gets half what it wants: below it, it goes hungry. */
const FORAGE_HALF = 0.3;
/** How fast grazers spread to the neighbours, per year. */
const MOVE = 1;
/** Newcomers from afar, per hectare and year, where the land suits them (so no stretch stays empty for ever). */
const ARRIVE = 0.002;
/** Grazed forage grows back at this rate per year of growing season (in weeks in summer, not at all in winter). */
const REGROW = 8;
/** What grazing does (pressure in t/ha a year): tree seedlings survive exp(−SEEDLINGS·pressure), heath grows exp(−HEATH_BITE·pressure). */
const SEEDLINGS = 25;
const HEATH_BITE = 6;
/** How much a sward grazed down (its `eaten` share) slows the grass. */
const GRASS_BITE = 0.4;
/** Weeks over which `pressure` follows the grazing, as years. */
const PRESSURE_LAG = 0.15;

/**
 * The ground layer's forage in cell `k` at time of year `f`, t/ha: the grass's leaves and a little of the heath's
 * shoots, less in winter (dry and dead), less what has been grazed down. What grazers find to eat.
 */
export function forageAt(field: { readonly cover: ArrayLike<number>; readonly eaten: ArrayLike<number> }, k: number, f: number): number {
  return standingForage(field.cover, k, f) * (1 - field.eaten[k]!);
}

/** The ground layer's standing forage in cell `k` at time of year `f`, t/ha, before grazing (`forageAt` takes off what was eaten). */
export function standingForage(cover: ArrayLike<number>, k: number, f: number): number {
  return standingAt(cover, k, forageSeason(f));
}

/** How much of the ground layer's summer forage stands at time of year `f` (winter's dead grass feeds less). */
export function forageSeason(f: number): number {
  return 0.4 + 0.6 * greenAt(f);
}

/** `standingForage` with the season's factor (`forageSeason`) made once, for loops over many cells. */
export function standingAt(cover: ArrayLike<number>, k: number, season: number): number {
  return (cover[k * GUILDS + GRASS]! * GUILD[GRASS]!.mass * 0.8 + cover[k * GUILDS + HEATH]! * GUILD[HEATH]!.mass * 0.08) * season;
}

/** How well a cell suits the small grazers, 0..1: open grassy ground, not deep in the woods, drier rather than waterlogged. */
function habitat(cover: ArrayLike<number>, wet: number, k: number): number {
  const trees = cover[k * GUILDS + BROADLEAF]! + cover[k * GUILDS + PINE]!;
  return smoothstep(0.05, 0.4, cover[k * GUILDS + GRASS]!) * (1 - 0.75 * smoothstep(0.3, 0.9, trees)) * (1 - 0.5 * smoothstep(0.9, 1, wet));
}

// --- Fire and gaps --------------------------------------------------------------------------------------------------

/** Fires started per hectare of land and fire season, in a year of dryness 1 on full fuel. */
const IGNITE = 3e-4;
/** How readily a fire runs into a neighbouring cell, per unit of dryness and fuel. */
const SPREAD = 0.9;
/** The most cells one fire burns (40 km²); each fire's own limit is drawn between 1 and this, evenly on a log scale. */
const MAX_FIRE = 4_000;
/** Gaps per hectare of woods and year: a fallen tree, a stand thrown by a storm. */
const GAPS = 0.008;
/** The share of the trees' cover a gap leaves. */
const GAP_LEAVES = 0.25;

/** What happened in a step of the fields, added up. */
export interface FieldStats {
  fires: number;
  /** Cells burnt (hectares). */
  burnt: number;
  gaps: number;
}

export function emptyFieldStats(): FieldStats {
  return { fires: 0, burnt: 0, gaps: 0 };
}

// --- The step -------------------------------------------------------------------------------------------------------

interface Scratch {
  cells: Int32Array;
  cover: Float32Array;
  grazers: Float32Array;
  next: Float32Array;
  /** Per cell, the step a fire last reached it in, so a fire visits a cell once a step. */
  seen: Float64Array;
  queue: Int32Array;
  /** Per guild: the neighbours' mean cover, a cell's cover at the step's start, the growth rate, the seedlings' survival. */
  near: Float64Array;
  x: Float64Array;
  rate: Float64Array;
  seedling: Float64Array;
  /** Per cell, the share the camps' clearings take now (camp.ts `clearedShares`). */
  cleared: Float32Array;
}

const SCRATCH = new WeakMap<SimState, Scratch>();

function scratchOf(state: SimState): Scratch {
  let s = SCRATCH.get(state);
  if (!s) {
    const N = state.fieldSide * state.fieldSide, land: number[] = [];
    for (let k = 0; k < N; k++) if (state.field.land[k]) land.push(k);
    s = { cells: Int32Array.from(land), cover: new Float32Array(N * GUILDS), grazers: new Float32Array(N), next: new Float32Array(N), seen: new Float64Array(N).fill(Number.NaN), queue: new Int32Array(N),
      near: new Float64Array(GUILDS), x: new Float64Array(GUILDS), rate: new Float64Array(GUILDS), seedling: new Float64Array(GUILDS).fill(1), cleared: new Float32Array(N) };
    SCRATCH.set(state, s);
  }
  return s;
}

/**
 * The camps' clearings (camp.ts): where one has spread since the last step, the trees felled there are gone from the
 * cover (as many as stood on the share it took of the wild); while it stands, no tree grows back there (the woods'
 * room, `growFields`). Left, it shrinks as its people's felling grows over, and the woods seed back in.
 */
function clearWoods(state: SimState, f: Columns<typeof FIELD>, sc: Scratch): void {
  const n = state.fieldSide, now = sc.cleared, cells = sc.cells;
  clearedShares(state.sites, n, state.size / n, state.size, now);
  for (let c = 0; c < cells.length; c++) {
    const k = cells[c]!, was = f.cleared[k]!, is = now[k]!;
    if (is > was) {
      const wild = 1 - f.tilled[k]!, keep = Math.min(1, Math.max(0, wild - is) / Math.max(1e-6, wild - was));
      f.cover[k * GUILDS + BROADLEAF] = f.cover[k * GUILDS + BROADLEAF]! * keep;
      f.cover[k * GUILDS + PINE] = f.cover[k * GUILDS + PINE]! * keep;
    }
    f.cleared[k] = is;
  }
}

/**
 * Grows the fields over [y0, y0 + dt) (years, time.ts `yearsAt`): grazers eat, breed, die and spread; plants grow,
 * compete and seed; fires and gaps. `step` names the step for its random numbers (the commit's step k covers game time
 * [k, k + 1) · PLANT_STEP). The commit's world system, and genesis's.
 */
export function growFields(state: SimState, step: number, y0: number, dt: number, stats: FieldStats): void {
  const f = mutable(state).field, n = state.fieldSide, sc = scratchOf(state), cells = sc.cells;
  const cover = f.cover, room = f.room, old = sc.cover, oldG = sc.grazers, next = sc.next;
  clearWoods(state, f, sc);
  old.set(cover);
  oldG.set(f.grazers);
  const dry = dryness(state.seed, Math.floor(y0 + dt / 2));
  const vigour = 1.08 - 0.2 * smoothstep(0.7, 1.6, dry);
  const grow = growingYears(y0, y0 + dt), breed = seasonYears(y0, y0 + dt, BREED);
  const fMid = y0 + dt / 2 - Math.floor(y0 + dt / 2);
  const lag = 1 - Math.exp(-dt / PRESSURE_LAG), move = 1 - Math.exp(-MOVE * dt), regrow = Math.exp(-REGROW * grow);

  const eaten = f.eaten, pressure = f.pressure, grazers = f.grazers, wet = f.wet, land = f.land, tilled = f.tilled;
  const green = 0.4 + 0.6 * greenAt(fMid), grassForage = GUILD[GRASS]!.mass * 0.8 * green, heathForage = GUILD[HEATH]!.mass * 0.08 * green;
  // The small grazers eat (what they eat is gone until it grows back), breed and die.
  for (let c = 0; c < cells.length; c++) {
    const k = cells[c]!, b = k * GUILDS, H = oldG[k]!;
    const F = old[b + GRASS]! * grassForage + old[b + HEATH]! * heathForage, A = F * (1 - eaten[k]!);
    const want = H * INTAKE * dt;
    const got = want > 0 ? Math.min(0.9 * A, (want * A) / (A + FORAGE_HALF)) : 0;
    const fed = want > 0 ? got / want : 1;
    if (F > 0) eaten[k] = Math.min(0.95, eaten[k]! + got / F);
    // The big herbivores' browsing (fauna.ts) presses on the seedlings and the heath as the small grazers' grazing does.
    pressure[k] = pressure[k]! + ((got + f.browse[k]!) / dt - pressure[k]!) * lag;
    f.browse[k] = 0;
    const h = habitat(old, wet[k]!, k);
    const deaths = (DEATHS * (2 - h) + (DEATHS * H) / CROWD + STARVE * (1 - fed)) * dt;
    next[k] = H * expm(BIRTHS * breed * fed - deaths) + ARRIVE * h * dt;
  }
  // ... and spread to the neighbours (from where they were at the step's end, on land only).
  for (let c = 0; c < cells.length; c++) {
    const k = cells[c]!, i = k % n, j = (k - i) / n, H = next[k]!;
    let sum = 0;
    sum += i > 0 && land[k - 1] ? next[k - 1]! : H;
    sum += i < n - 1 && land[k + 1] ? next[k + 1]! : H;
    sum += j > 0 && land[k - n] ? next[k - n]! : H;
    sum += j < n - 1 && land[k + n] ? next[k + n]! : H;
    grazers[k] = H + (sum / 4 - H) * move;
  }

  // The plants grow into the room the others leave them, and seed into what is free (from the 3 x 3 cells round it,
  // as they were, and from afar).
  const near = sc.near, X = sc.x, rate = sc.rate, seedling = sc.seedling;
  for (let g = 0; g < GUILDS; g++) rate[g] = GUILD[g]!.growth * grow * vigour;
  // (Out of the growing season nothing grows or seeds, and the grazed forage does not grow back.)
  for (let c = 0; c < (grow > 0 ? cells.length : 0); c++) {
    const k = cells[c]!, b = k * GUILDS, P = pressure[k]!, wild = 1 - tilled[k]!, woods = Math.max(0, wild - f.cleared[k]!);
    for (let g = 0; g < GUILDS; g++) X[g] = old[b + g]!;
    const trees = expm(-SEEDLINGS * P);
    seedling[BROADLEAF] = trees; seedling[PINE] = trees;
    let seeded = false;
    for (let g = 0; g < GUILDS; g++) {
      const x = X[g]!, Kg = room[b + g]! * (g === BROADLEAF || g === PINE ? woods : wild), K = Kg > MIN_ROOM ? Kg : MIN_ROOM, row = COMPETE[g]!;
      // No room and none of it here (trees over the treeline, anything on bare rock): nothing to grow.
      if (Kg <= 0 && x < 1e-9) { cover[b + g] = 0; continue; }
      const keff = Kg - (row[0]! * X[0]! + row[1]! * X[1]! + row[2]! * X[2]! + row[3]! * X[3]! - x);
      let r = rate[g]!;
      if (g === GRASS) r *= 1 - GRASS_BITE * eaten[k]!;
      else if (g === HEATH) r *= expm(-HEATH_BITE * P);
      let x1: number;
      if (keff > -1e-6 && keff < 1e-6) x1 = x / (1 + (r * x) / K);
      else {
        const e = expm((r * keff) / K);
        x1 = (keff * x * e) / (keff + x * (e - 1));
      }
      const free = keff - x1;
      if (free > 1e-5) {
        if (!seeded) { neighbours(old, k, n, near); seeded = true; }
        const G = GUILD[g]!;
        const add = (G.seed * near[g]! + G.rain) * grow * seedling[g]! * free;
        x1 += add < free ? add : free;
      }
      cover[b + g] = x1 < 0 ? 0 : x1 > 1 ? 1 : x1;
    }
    eaten[k] = eaten[k]! * regrow;
  }

  fires(state, f, sc, step, y0, dt, dry, stats);
  gaps(state, f, sc, step, dt, stats);
}

/** e^z: Padé's (2, 2) form near 0 (within 5e-5 of it up to |z| = ½, a few multiplications), `Math.exp` beyond. */
function expm(z: number): number {
  if (z > -0.5 && z < 0.5) {
    const z2 = (z * z) / 12;
    return (1 + z / 2 + z2) / (1 - z / 2 + z2);
  }
  return Math.exp(z);
}

/** The mean cover of each guild over the 3 x 3 cells round cell `k` (cells off the map count as bare), into `out`. */
function neighbours(cover: Float32Array, k: number, n: number, out: Float64Array): void {
  const i = k % n, j = (k - i) / n;
  out[0] = 0; out[1] = 0; out[2] = 0; out[3] = 0;
  for (let jj = j > 0 ? j - 1 : 0; jj <= j + 1 && jj < n; jj++) {
    for (let ii = i > 0 ? i - 1 : 0; ii <= i + 1 && ii < n; ii++) {
      const q = (jj * n + ii) * GUILDS;
      out[0] += cover[q]!; out[1] += cover[q + 1]!; out[2] += cover[q + 2]!; out[3] += cover[q + 3]!;
    }
  }
  out[0] /= 9; out[1] /= 9; out[2] /= 9; out[3] /= 9;
}

/** Fuel in cell `k`: its cover weighted by how readily each guild burns. */
function fuelAt(cover: ArrayLike<number>, k: number): number {
  let s = 0;
  for (let g = 0; g < GUILDS; g++) s += GUILD[g]!.fuel * cover[k * GUILDS + g]!;
  return s;
}

function fires(state: SimState, f: Columns<typeof FIELD>, sc: Scratch, step: number, y0: number, dt: number, dry: number, stats: FieldStats): void {
  const season = seasonYears(y0, y0 + dt, FIRE);
  if (season <= 0) return;
  const cells = sc.cells, n = state.fieldSide, seen = sc.seen, queue = sc.queue;
  const start = saltedSeed(state.seed, SALT.fire), spread = saltedSeed(state.seed, SALT.spread);
  const expected = IGNITE * cells.length * season * dry;
  const count = Math.floor(expected) + (streamRandom(start, step, -1) < expected - Math.floor(expected) ? 1 : 0);
  for (let q = 0; q < count; q++) {
    const k0 = cells[Math.floor(streamRandom(start, step, 3 * q) * cells.length)]!;
    if (seen[k0] === step) continue;
    if (streamRandom(start, step, 3 * q + 1) >= (fuelAt(f.cover, k0) / 1.3) * (1.1 - f.wet[k0]!)) continue;
    // How long the weather lets it burn, as the most cells it can reach: from one to MAX_FIRE, most fires small.
    const most = Math.exp(streamRandom(start, step, 3 * q + 2) * Math.log(MAX_FIRE));
    // The fire runs out from k0 through its four neighbours, each tried once in this step.
    let head = 0, tail = 0, burnt = 0;
    queue[tail++] = k0;
    seen[k0] = step;
    while (head < tail && burnt < most) {
      const k = queue[head++]!, i = k % n, j = (k - i) / n;
      burn(f, k, y0 + dt / 2);
      burnt++;
      for (let d = 0; d < 4; d++) {
        const ii = i + (d === 0 ? -1 : d === 1 ? 1 : 0), jj = j + (d === 2 ? -1 : d === 3 ? 1 : 0);
        if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
        const kk = jj * n + ii;
        if (!f.land[kk] || seen[kk] === step) continue;
        seen[kk] = step;
        const p = Math.min(0.95, SPREAD * dry * fuelAt(f.cover, kk) * (1.1 - f.wet[kk]!));
        if (streamRandom(spread, step, kk) < p) queue[tail++] = kk;
      }
    }
    stats.fires++;
    stats.burnt += burnt;
  }
}

function burn(f: Columns<typeof FIELD>, k: number, year: number): void {
  for (let g = 0; g < GUILDS; g++) f.cover[k * GUILDS + g] = f.cover[k * GUILDS + g]! * GUILD[g]!.survives;
  f.grazers[k] = f.grazers[k]! * 0.5;
  f.burnt[k] = year;
}

function gaps(state: SimState, f: Columns<typeof FIELD>, sc: Scratch, step: number, dt: number, stats: FieldStats): void {
  const cells = sc.cells, rand = saltedSeed(state.seed, SALT.gap);
  const expected = GAPS * cells.length * dt;
  const count = Math.floor(expected) + (streamRandom(rand, step, -1) < expected - Math.floor(expected) ? 1 : 0);
  for (let q = 0; q < count; q++) {
    const k = cells[Math.floor(streamRandom(rand, step, 2 * q) * cells.length)]!;
    const b = k * GUILDS;
    if (streamRandom(rand, step, 2 * q + 1) >= f.cover[b + BROADLEAF]! + f.cover[b + PINE]!) continue;
    f.cover[b + BROADLEAF] = f.cover[b + BROADLEAF]! * GAP_LEAVES;
    f.cover[b + PINE] = f.cover[b + PINE]! * GAP_LEAVES;
    stats.gaps++;
  }
}

// --- Census --------------------------------------------------------------------------------------------------------

/** The fields summed up: what the observatory charts and the gate checks. */
export interface FieldCensus {
  /** Hectares of land the fields live on. */
  land: number;
  /** Dry matter per guild over all the land, tonnes. */
  mass: number[];
  /** Hectares where each guild is the main cover (trees count where their canopy reaches a third), and bare. */
  main: number[];
  bare: number;
  /** Small grazers over all the land, and the most in one hectare. */
  grazers: number;
  grazersPeak: number;
  /** Mean grazing, t/ha a year. */
  pressure: number;
  /** Per cell, the main cover (`GRASS` … `PINE`, or -1 bare; -2 off the land): for comparing two times. */
  mainOf: Int8Array;
}

/** What covers cell `k` most: the trees once their canopy reaches a third, else the ground layer's larger part; -1 bare. */
export function mainCover(cover: ArrayLike<number>, k: number): number {
  const b = k * GUILDS, xb = cover[b + BROADLEAF]!, xp = cover[b + PINE]!;
  if (xb + xp >= 1 / 3) return xb >= xp ? BROADLEAF : PINE;
  const xg = cover[b + GRASS]!, xh = cover[b + HEATH]!;
  if (xg + xh < 0.2) return -1;
  return xg >= xh ? GRASS : HEATH;
}

export function fieldCensus(state: Pick<SimState, 'field' | 'fieldSide' | 'fieldCell'>): FieldCensus {
  const f = state.field, N = state.fieldSide * state.fieldSide, ha = (state.fieldCell * state.fieldCell) / 10_000;
  const c: FieldCensus = { land: 0, mass: [0, 0, 0, 0], main: [0, 0, 0, 0], bare: 0, grazers: 0, grazersPeak: 0, pressure: 0, mainOf: new Int8Array(N).fill(-2) };
  for (let k = 0; k < N; k++) {
    if (!f.land[k]) continue;
    c.land += ha;
    for (let g = 0; g < GUILDS; g++) c.mass[g]! += f.cover[k * GUILDS + g]! * GUILD[g]!.mass * ha;
    const m = mainCover(f.cover, k);
    c.mainOf[k] = m;
    if (m < 0) c.bare += ha;
    else c.main[m]! += ha;
    c.grazers += f.grazers[k]! * ha;
    c.grazersPeak = Math.max(c.grazersPeak, f.grazers[k]!);
    c.pressure += f.pressure[k]! * ha;
  }
  c.pressure /= Math.max(1, c.land);
  return c;
}

// --- Genesis --------------------------------------------------------------------------------------------------------

/**
 * Years the fields grow before the world begins: in steps of `SETTLE_STEP` years (the logistic steps hold for any
 * length), then the last `SETTLE_FINE` steps in the commit's own (from mid-October: the grazers' year settles in them).
 */
export const SETTLE_YEARS = 160;
const SETTLE_STEP = 2, SETTLE_FINE = 30;

/** The settled fields of a site (a seed's are the same every time), as bytes: kept as long as the thread keeps its land. */
const settled = new WeakMap<Site, Uint8Array>();

/**
 * Plants the fields from the site and lets them grow for `SETTLE_YEARS` before the world begins (time 0), ending at
 * time 0 on the step boundary the commit goes on from. A seed's settled fields are kept for the next world made on its site. Genesis only.
 */
export function plantFields(state: SimState, site: Site): void {
  if (site.n !== state.fieldSide) throw new Error(`plants: the site has ${site.n} cells a side, the fields ${state.fieldSide}`);
  const bytes = new Uint8Array(state.shared.field), had = settled.get(site);
  if (had) { bytes.set(had); return; }
  const f = mutable(state).field, N = site.n * site.n, k4 = new Float32Array(GUILDS);
  for (let k = 0; k < N; k++) {
    f.burnt[k] = -1_000;
    f.farm[k] = NONE;
    if (!site.land[k]) continue;
    f.land[k] = 1;
    f.wet[k] = site.moisture[k]!;
    f.height[k] = site.elevation[k]!;
    f.water[k] = site.water[k]!;
    f.shore[k] = site.coast[k]!;
    f.rock[k] = 1 - site.soil[k]!;
    capacity(site, k, k4);
    for (let g = 0; g < GUILDS; g++) { f.room[k * GUILDS + g] = k4[g]!; f.cover[k * GUILDS + g] = 0.25 * k4[g]!; }
    f.grazers[k] = 1;
  }
  const stats = emptyFieldStats(), fine = yearsAtStep(-SETTLE_FINE);
  for (let y = yearsAtStep(0) - SETTLE_YEARS, c = 0; y < fine - 1e-9; y += SETTLE_STEP, c++) growFields(state, -1_000_000 - c, y, Math.min(SETTLE_STEP, fine - y), stats);
  for (let s = -SETTLE_FINE; s < 0; s++) growFields(state, s, yearsAtStep(s), 1 / STEPS_A_YEAR, stats);
  settled.set(site, bytes.slice());
}

/** The years (time.ts `yearsAt`) at the start of the commit's plant step `s` (a year is `STEPS_A_YEAR` steps). */
export function yearsAtStep(s: number): number {
  return s / STEPS_A_YEAR + YEAR_START;
}

