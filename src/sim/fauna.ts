/**
 * The animals' lives: a world system of the commit, one step at the start of every game day (`faunaDay`), and the
 * same step in history (`passTime`). So a living run and a history run of the same days give the same animals: the
 * step reads only the animals' lives, their groups and the fields, never where the bodies stand (the living world's
 * detail, beasts.ts), and both runs call it at the same day boundaries (test/fauna.test.ts, tools/agree: M3's gate).
 *
 * A day's step, for the day [t0, t0 + DAY):
 *  1. who lives: the dead of earlier days free their slots; the living are sorted by group;
 *  2. where the groups are, on a grid of square kilometres: how many of each kind, how much they eat of each other's
 *     food (diets overlap), how many hunters of each prey are near;
 *  3. how well each group feeds: a herbivore's share of what the land offers (capacity from the fields' cover, its
 *     habitat and the season, over how many share it), a hunter's meat in store and the small grazers it catches;
 *  4. each animal: its condition follows its feeding; deaths (age, mishap, hunger) are drawn with their time in the
 *     day; females give birth in their kind's season;
 *  5. groups split when too big, join others when too small; young of solitary kinds and packs leave to live alone;
 *  6. each group plans as one: herbivores go where food is good and hunters few, hunters pick a herd, walk to it and
 *     attack at dusk (who is singled out, and whether it gets away, is drawn here);
 *  7. wanderers come over the neck where a kind has nearly gone;
 *  8. what the herbivores ate is taken from the fields (the grazed share, and browsing that checks tree seedlings).
 *
 * Every random number is a hash of the seed, the animal or group and the day (random.ts), so the step is the same
 * however the days are run.
 */
import { clamp, smoothstep } from '@futuremagic/core';
import { BROADLEAF, GRASS, greenAt, HEATH, PINE, PLANT_STEP, standingForage, STEPS_A_YEAR } from './plants';
import { SALT, saltedSeed, streamRandom } from './random';
import { CREPUSCULAR, DIURNAL, grazes, HERBIVORE, NOCTURNAL, OMNIVORE, OVERLAP, PREDATOR, PREY, SPECIES, SPECIES_COUNT, type Species } from './species';
import { EMPTY, GUILDS, mutable, NONE, positionAt, type SimState } from './state';
import { DAY, HOUR, YEAR, yearsAt } from './time';

export const FEMALE = 0, MALE = 1;

/** Why an animal died (ANIMAL `cause`). */
export const CAUSES = ['', 'old age', 'hunger', 'illness or mishap', 'hunted'] as const;
export const OLD_AGE = 1, HUNGER = 2, MISHAP = 3, HUNTED = 4;

/** What a group's plan for the day is for (GROUP `purpose`). */
export const PURPOSES = ['going to better food', 'staying on good food', 'keeping clear of hunters', 'hunting', 'feeding on a kill', 'looking for prey', 'asleep in its den', 'wandering to new ground', 'resting', 'scavenging at a kill'] as const;
export const P_FOOD = 0, P_STAY = 1, P_SAFE = 2, P_HUNT = 3, P_FEED = 4, P_SEEK = 5, P_DEN = 6, P_WANDER = 7, P_REST = 8, P_SCAVENGE = 9;

/** What a body is doing (BODY `mode`): set by the living ticks (beasts.ts), and by `placeBodies`. */
export const UNPLACED = 0, WALKING = 1, RUNNING = 2, GRAZING = 3, RESTING = 4, DEAD = 5;
export const MODES = ['', 'walking', 'running', 'grazing', 'resting', 'dead'] as const;

/** The grid the groups are counted on, metres a side. */
export const COARSE = 1_000;
/** Forage quality of each guild's cover (grass, heath, broadleaf, pine) for the herbivores. */
const QUALITY = [1, 0.6, 0.9, 0.45];
/** How fast condition follows feeding: a day's share (about three weeks to settle). */
const CONDITION = 1 - Math.exp(-1 / 20);
/** Deaths per year of hunger at condition 0 (none above `WELL_FED`). */
const STARVE = 6, WELL_FED = 0.55;
/** How much a hunter near makes a place unsafe (per hunter in the 3 x 3 km round it). */
const FEAR = 0.15;
/** Small grazers a hectare at which a hunter of them catches half what it could. */
const GRAZERS_HALF = 0.6;
/** Kilograms of a small grazer (hare, rabbit), for what the hunters take from the fields. */
const GRAZER_KG = 1.5;
/** The share of a hunter's store that is still good the next day. */
const KEEPS = 0.9;
/** The share of a carcass the hunters eat. */
const EDIBLE = 0.65;
/** How much one kind feels another's crowding, per unit of diet overlap (Lotka–Volterra's competition coefficient). */
const COMPETE = 0.3;
/** How far a too-small herd looks for another of its kind to join, and a lone wolf for a mate, metres. */
const JOIN = 3_000, MATE = 15_000;
/** Extra deaths a year of a territorial animal that has no ground of its own yet (dispersal is dangerous). */
const ROVING = 0.4;
/** Prey a km² (adults, weighted by how much the hunter likes them) at which a hunter finds a chance to attack half its days. */
const FIND_HALF = 2;
/** What a scavenger gets from yesterday's kill, as a share of its day's food. */
const SCRAPS = 0.5;
/** How far a scavenger sees a kill, metres. */
const SCAVENGE = 5_000;
/** Wanderers over the neck: chance a day while a kind is below its `immigrate` count and the neck is open. */
const ARRIVALS = 1 / 45;
const NECK_OPEN: readonly [number, number] = [0.3, 0.85];
/** At the start, herbivores fill this share of their summer capacity. */
const FILL = 0.5;

/** What the animals did, added up (CommitStats `fauna`). */
export interface FaunaStats {
  /** Per kind. */
  births: number[];
  /** Per kind and cause: `died[s * CAUSES.length + cause]`. */
  died: number[];
  /** Kills per hunting kind, and small grazers taken from the fields. */
  kills: number[];
  grazersTaken: number;
  /** Groups that came over the neck, per kind. */
  arrived: number[];
}

export function emptyFaunaStats(): FaunaStats {
  return { births: new Array<number>(SPECIES_COUNT).fill(0), died: new Array<number>(SPECIES_COUNT * CAUSES.length).fill(0), kills: new Array<number>(SPECIES_COUNT).fill(0), grazersTaken: 0, arrived: new Array<number>(SPECIES_COUNT).fill(0) };
}

/** Slots for a world's animals and groups: room for three times the start's herbivores (fauna's cap, loud when full). */
export function slotsFor(landKm2: number): { animals: number; groups: number } {
  const animals = Math.max(8_192, Math.ceil((landKm2 * 70) / 1_024) * 1_024);
  return { animals, groups: animals / 2 };
}

// --- The grid and its caches ----------------------------------------------------------------------------------------

interface Fauna {
  /** Coarse cells a side, field cells a coarse side, coarse cells in all, a summed-area table's size. */
  cs: number; per: number; cells: number; sat: number;
  /** The plant step the capacities were made for. */
  capStep: number;
  /** Summed-area tables per kind: capacity of the ground layer and of the trees (animals of the kind, at full green). */
  capG: Float64Array; capB: Float64Array;
  /** Summed-area table of the small grazers (animals). */
  graz: Float64Array;
  /**
   * Summed-area tables per kind, made each day: its own numbers (adult-equivalents); how crowded the other kinds that
   * eat its food are, weighted by the overlap (`competition`); the hunters of it.
   */
  own: Float64Array; rivals: Float64Array; danger: Float64Array;
  /** Per kind and coarse cell: its numbers over its capacity there (the 3 x 3 km round it), for the rivals' tables. */
  crowd: Float64Array;
  /** Per kind and coarse cell: adult-equivalents with their middle there at the day's start. */
  grid: Float64Array;
  /** Land field cells, by coarse cell. */
  land: Int32Array; landStart: Int32Array;
  /** The living, by group; per group its count, adult-equivalents, share of young, oldest mature female, mature male. */
  members: Int32Array; start: Int32Array; count: Int32Array;
  equiv: Float64Array; young: Float64Array; breeder: Int32Array; hasMale: Uint8Array;
  /** Groups by the coarse cell of their middle at the day's start. */
  inCell: Int32Array; cellStart: Int32Array; cellOf: Int32Array;
  /** Groups made today that wander off (dispersing young, newcomers). */
  wander: Uint8Array;
  /** Per kind: alive at the day's start, and mature males among them. */
  alive: Int32Array; males: Int32Array;
  /** Free-slot cursors (lowest free first). */
  nextAnimal: number; nextGroup: number;
  /** A capacity per kind (no season), for the start's numbers. */
  total: Float64Array;
  /** Coarse grids to work in (one, and one per kind). */
  tmp: Float64Array;
  gridB: Float64Array;
  /** Per kind and land field cell (in `land`'s order): how its habitat suits the kind; and the plant step it was made at. */
  hab: Float32Array;
  habStep: number;
  /** The groups that made a kill today, and how many. */
  killed: Int32Array;
  kills: number;
}

const FAUNA = new WeakMap<SimState, Fauna>();

function faunaOf(state: SimState): Fauna {
  let f = FAUNA.get(state);
  if (f) return f;
  const per = Math.round(COARSE / state.fieldCell), n = state.fieldSide;
  if (Math.abs(per * state.fieldCell - COARSE) > 1e-6 || n % per !== 0) throw new Error(`fauna: the fields (${n} cells of ${state.fieldCell} m) do not split into ${COARSE} m squares`);
  const cs = n / per, cells = cs * cs, sat = (cs + 1) * (cs + 1);
  const landCount = new Int32Array(cells + 1);
  for (let k = 0; k < n * n; k++) if (state.field.land[k]) landCount[coarseOfField(k, n, per, cs) + 1]!++;
  for (let c = 0; c < cells; c++) landCount[c + 1]! += landCount[c]!;
  const land = new Int32Array(landCount[cells]!), fill = landCount.slice(0, cells);
  for (let k = 0; k < n * n; k++) if (state.field.land[k]) land[fill[coarseOfField(k, n, per, cs)]!++] = k;
  const G = state.groupSlots;
  f = {
    cs, per, cells, sat, capStep: Number.NaN,
    capG: new Float64Array(SPECIES_COUNT * sat), capB: new Float64Array(SPECIES_COUNT * sat), graz: new Float64Array(sat),
    own: new Float64Array(SPECIES_COUNT * sat), rivals: new Float64Array(SPECIES_COUNT * sat), crowd: new Float64Array(SPECIES_COUNT * cells), danger: new Float64Array(SPECIES_COUNT * sat), grid: new Float64Array(SPECIES_COUNT * cells),
    land, landStart: landCount,
    members: new Int32Array(state.animalSlots), start: new Int32Array(G + 1), count: new Int32Array(G),
    equiv: new Float64Array(G), young: new Float64Array(G), breeder: new Int32Array(G), hasMale: new Uint8Array(G),
    inCell: new Int32Array(G), cellStart: new Int32Array(cells + 1), cellOf: new Int32Array(G), wander: new Uint8Array(G),
    alive: new Int32Array(SPECIES_COUNT), males: new Int32Array(SPECIES_COUNT), nextAnimal: 0, nextGroup: 0, total: new Float64Array(SPECIES_COUNT),
    tmp: new Float64Array(cells), gridB: new Float64Array(SPECIES_COUNT * cells),
    hab: new Float32Array(SPECIES_COUNT * land.length), habStep: Number.NaN, killed: new Int32Array(G), kills: 0,
  };
  FAUNA.set(state, f);
  return f;
}

function coarseOfField(k: number, n: number, per: number, cs: number): number {
  const i = k % n, j = (k - i) / n;
  return Math.floor(j / per) * cs + Math.floor(i / per);
}

/** The coarse cell of a point (clamped to the map). */
function cellAt(state: SimState, f: Fauna, x: number, z: number): number {
  const h = state.size / 2, ci = clamp(Math.floor((x + h) / COARSE), 0, f.cs - 1), cj = clamp(Math.floor((z + h) / COARSE), 0, f.cs - 1);
  return cj * f.cs + ci;
}

function buildSat(grid: Float64Array, go: number, out: Float64Array, so: number, cs: number): void {
  const w = cs + 1;
  for (let i = 0; i < w; i++) out[so + i] = 0;
  for (let j = 0; j < cs; j++) {
    let row = 0;
    out[so + (j + 1) * w] = 0;
    for (let i = 0; i < cs; i++) {
      row += grid[go + j * cs + i]!;
      out[so + (j + 1) * w + i + 1] = out[so + j * w + i + 1]! + row;
    }
  }
}

/** The sum over the coarse cells within `r` of cell `c` (a square, clipped to the map). */
function box(sat: Float64Array, so: number, cs: number, c: number, r: number): number {
  const ci = c % cs, cj = (c - ci) / cs, w = cs + 1;
  const i0 = ci - r < 0 ? 0 : ci - r, j0 = cj - r < 0 ? 0 : cj - r, i1 = ci + r + 1 > cs ? cs : ci + r + 1, j1 = cj + r + 1 > cs ? cs : cj + r + 1;
  return sat[so + j1 * w + i1]! - sat[so + j0 * w + i1]! - sat[so + j1 * w + i0]! + sat[so + j0 * w + i0]!;
}

/** How a kind likes a field cell's habitat, 0..1: trees, wet ground and height as it wants them. */
function habitat(sp: Species, field: SimState['field'], k: number): number {
  const b = k * GUILDS, trees = field.cover[b + BROADLEAF]! + field.cover[b + PINE]!, woods = smoothstep(0.1, 0.6, trees);
  const w = sp.woods, v = sp.wet, wet = smoothstep(0.55, 0.9, field.wet[k]!);
  let h = (w >= 0 ? 1 - w + w * woods : 1 + w * woods) * (v >= 0 ? 1 - v + v * wet : 1 + v * wet);
  if (sp.heights) {
    const [lo, hi] = sp.heights, y = field.height[k]!;
    h *= (lo <= 0 ? 1 : smoothstep(lo - 150, lo + 150, y)) * (1 - smoothstep(hi - 150, hi + 150, y));
  }
  return h;
}

/** What a field cell offers a kind to eat from the ground layer and from the trees (no season), per its diet. */
function foods(sp: Species, field: SimState['field'], k: number, out: number[]): void {
  const b = k * GUILDS, c = field.cover, fo = sp.forage;
  out[0] = (fo[GRASS]! * c[b + GRASS]! * QUALITY[GRASS]! + fo[HEATH]! * c[b + HEATH]! * QUALITY[HEATH]!) * (1 - field.eaten[k]!);
  out[1] = fo[BROADLEAF]! * c[b + BROADLEAF]! * QUALITY[BROADLEAF]! + fo[PINE]! * c[b + PINE]! * QUALITY[PINE]!;
}

/** How good a field cell is for a kind (food and habitat, no season): where in a square kilometre a group settles. */
function suit(sp: Species, field: SimState['field'], k: number, tmp: number[]): number {
  if (sp.diet === PREDATOR) return 1;
  foods(sp, field, k, tmp);
  return (tmp[0]! + tmp[1]!) * habitat(sp, field, k);
}

/** The ground layer's and the trees' forage through the year (winter's dead grass and bare twigs feed less). */
function seasonG(fy: number): number { return 0.4 + 0.6 * greenAt(fy); }
function seasonB(fy: number): number { return 0.55 + 0.45 * greenAt(fy); }

/**
 * The capacities from the fields as they are now: made again after every plant step. How each kind likes each hectare
 * (its habitat: trees, wet, height) changes slowly and is made again once a year.
 */
function refreshCapacity(state: SimState, f: Fauna, step: number): void {
  const field = state.field, cs = f.cs, cells = f.cells, L = f.land.length, cover = field.cover, eaten = field.eaten;
  if (!(step >= f.habStep && step < f.habStep + STEPS_A_YEAR)) {
    for (let s = 0; s < SPECIES_COUNT; s++) {
      if (!grazes(s)) continue;
      const sp = SPECIES[s]!;
      for (let q = 0; q < L; q++) f.hab[s * L + q] = habitat(sp, field, f.land[q]!);
    }
    f.habStep = step;
  }
  const grid = f.grid, gridB = f.gridB;
  grid.fill(0); gridB.fill(0); f.tmp.fill(0);
  for (let c = 0; c < cells; c++) {
    for (let q = f.landStart[c]!; q < f.landStart[c + 1]!; q++) {
      const k = f.land[q]!, b = k * GUILDS, left = 1 - eaten[k]!;
      const g0 = cover[b + GRASS]! * QUALITY[GRASS]! * left, g1 = cover[b + HEATH]! * QUALITY[HEATH]! * left;
      const b2 = cover[b + BROADLEAF]! * QUALITY[BROADLEAF]!, b3 = cover[b + PINE]! * QUALITY[PINE]!;
      for (let s = 0; s < SPECIES_COUNT; s++) {
        const h = f.hab[s * L + q]!;
        if (!(h > 0)) continue;
        const fo = SPECIES[s]!.forage, w = h * SCALE[s]!;
        grid[s * cells + c] += w * (fo[GRASS]! * g0 + fo[HEATH]! * g1);
        gridB[s * cells + c] += w * (fo[BROADLEAF]! * b2 + fo[PINE]! * b3);
      }
      f.tmp[c] += field.grazers[k]!;
    }
  }
  for (let s = 0; s < SPECIES_COUNT; s++) {
    if (!grazes(s)) continue;
    let total = 0;
    for (let c = 0; c < cells; c++) total += grid[s * cells + c]! + gridB[s * cells + c]!;
    f.total[s] = total;
    buildSat(grid, s * cells, f.capG, s * f.sat, cs);
    buildSat(gridB, s * cells, f.capB, s * f.sat, cs);
  }
  buildSat(f.tmp, 0, f.graz, 0, cs);
  f.capStep = step;
}

/** A kind's capacity a field cell, per unit of its food and habitat: its density per km² over the hectares in one. */
const SCALE = SPECIES.map((sp) => (grazes(SPECIES.indexOf(sp)) ? sp.density / 100 : 0));

/** A kind's capacity over the square of radius `r` round coarse cell `c` at time of year `fy` (animals). */
function capacity(f: Fauna, s: number, c: number, r: number, fy: number): number {
  return box(f.capG, s * f.sat, f.cs, c, r) * seasonG(fy) + box(f.capB, s * f.sat, f.cs, c, r) * seasonB(fy);
}

/**
 * How crowded kind `s` is over the square of radius `r` round coarse cell `c`: its numbers (plus `extra` coming)
 * over its capacity, plus its rivals' crowding (`grids`). Below 1 its food goes round.
 */
function crowding(f: Fauna, s: number, c: number, r: number, fy: number, extra: number): number {
  const cs = f.cs, ci = c % cs, cj = (c - ci) / cs;
  const cells = (Math.min(cs, ci + r + 1) - Math.max(0, ci - r)) * (Math.min(cs, cj + r + 1) - Math.max(0, cj - r));
  const own = (box(f.own, s * f.sat, cs, c, r) + extra) / Math.max(1e-3, capacity(f, s, c, r, fy));
  return own + box(f.rivals, s * f.sat, cs, c, r) / cells;
}

/**
 * The square a group feeds over (radius in coarse cells): big enough that its kind's usual group finds its food on
 * middling ground (a fifth of its best, half of it in winter) without others. And the farthest it moves its middle in a day.
 */
const HOME = SPECIES.map((sp) => (grazes(SPECIES.indexOf(sp)) ? clamp(Math.ceil((Math.sqrt(sp.group[1] / (sp.density * 0.08)) - 1) / 2), 0, 3) : 1));
const homeR = (sp: Species): number => HOME[SPECIES.indexOf(sp)]!;
const moveR = (sp: Species): number => clamp(Math.round(sp.roam / COARSE), 1, 3);

/** Whether a kind sleeps through time of year `fy` in its den. */
export function inDen(sp: Species, fy: number): boolean {
  const h = sp.hibernates;
  if (!h) return false;
  return h[0] < h[1] ? fy >= h[0] && fy < h[1] : fy >= h[0] || fy < h[1];
}

// --- Who lives ------------------------------------------------------------------------------------------------------

/** Sorts the animals alive at `t` by group (and frees the slots of those dead before it, when asked). */
function index(state: SimState, f: Fauna, t: number, free: boolean): void {
  const m = mutable(state), A = m.animals, G = m.groups, N = state.animalSlots, GN = state.groupSlots, count = f.count;
  count.fill(0); f.equiv.fill(0); f.young.fill(0); f.breeder.fill(NONE); f.hasMale.fill(0); f.alive.fill(0); f.males.fill(0);
  for (let i = 0; i < N; i++) {
    const s = A.species[i]!;
    if (s === EMPTY) continue;
    if (A.diesAt[i]! <= t) {
      if (free) { A.species[i] = EMPTY; A.group[i] = NONE; }
      continue;
    }
    const g = A.group[i]!, sp = SPECIES[s]!, age = (t - A.born[i]!) / YEAR;
    count[g]!++;
    f.equiv[g]! += age < 1 ? 0.5 : 1;
    if (age < 1) f.young[g]! += 1;
    f.alive[s]!++;
    if (age >= sp.maturity) {
      if (A.sex[i] === MALE) { f.males[s]!++; f.hasMale[g] = 1; }
      else if (f.breeder[g] === NONE || A.born[i]! < A.born[f.breeder[g]!]!) f.breeder[g] = i;
    }
  }
  const start = f.start;
  start[0] = 0;
  for (let g = 0; g < GN; g++) start[g + 1] = start[g]! + count[g]!;
  const fill = f.cellOf; // borrowed as the fill cursor, then set to the cells below
  for (let g = 0; g < GN; g++) fill[g] = start[g]!;
  for (let i = 0; i < N; i++) {
    if (A.species[i] === EMPTY || A.diesAt[i]! <= t) continue;
    f.members[fill[A.group[i]!]!++] = i;
  }
  const cellCount = f.cellStart;
  cellCount.fill(0);
  for (let g = 0; g < GN; g++) {
    if (G.species[g] === EMPTY) continue;
    if (count[g] === 0) { G.species[g] = EMPTY; continue; }
    G.count[g] = count[g]!;
    if (count[g]! > 0) f.young[g] = f.young[g]! / count[g]!;
    const c = cellAt(state, f, G.x1[g]!, G.z1[g]!);
    f.cellOf[g] = c;
    cellCount[c + 1]!++;
  }
  for (let g = 0; g < GN; g++) if (G.species[g] === EMPTY) f.cellOf[g] = -1;
  for (let c = 0; c < f.cells; c++) cellCount[c + 1]! += cellCount[c]!;
  const at = cellCount.slice(0, f.cells);
  for (let g = 0; g < GN; g++) if (f.cellOf[g]! >= 0) f.inCell[at[f.cellOf[g]!]!++] = g;
  f.nextAnimal = 0; f.nextGroup = 0;
}

function takeAnimal(state: SimState, f: Fauna): number {
  const A = mutable(state).animals;
  for (let i = f.nextAnimal; i < state.animalSlots; i++) if (A.species[i] === EMPTY) { f.nextAnimal = i + 1; return i; }
  throw new Error(`fauna: all ${state.animalSlots} animal slots are taken (a population ran away: check its kind's capacity)`);
}

function takeGroup(state: SimState, f: Fauna): number {
  const G = mutable(state).groups;
  for (let g = f.nextGroup; g < state.groupSlots; g++) if (G.species[g] === EMPTY && f.count[g] === 0) { f.nextGroup = g + 1; return g; }
  throw new Error(`fauna: all ${state.groupSlots} group slots are taken`);
}

/** A new group of kind `s` standing at (x, z) from time `t`. */
function newGroup(state: SimState, f: Fauna, s: number, x: number, z: number, t: number): number {
  const G = mutable(state).groups, g = takeGroup(state, f);
  G.species[g] = s; G.purpose[g] = P_WANDER; G.count[g] = 0; G.settled[g] = 0;
  G.x0[g] = x; G.z0[g] = z; G.t0[g] = t; G.x1[g] = x; G.z1[g] = z; G.t1[g] = t;
  G.food[g] = 0; G.fed[g] = 1; G.whyFood[g] = 0; G.whySafe[g] = 1; G.whyMoved[g] = 0;
  G.alarmAt[g] = -Infinity; G.alarmX[g] = 0; G.alarmZ[g] = 0; G.hunter[g] = NONE;
  G.prey[g] = NONE; G.victim[g] = NONE; G.attackAt[g] = -Infinity; G.kill[g] = 0; G.founded[g] = t;
  f.count[g] = 0; f.wander[g] = 0;
  return g;
}

/** A new animal in group `g`. */
function newAnimal(state: SimState, f: Fauna, s: number, g: number, sex: number, born: number, condition: number): number {
  const m = mutable(state), A = m.animals, i = takeAnimal(state, f);
  A.species[i] = s; A.sex[i] = sex; A.cause[i] = 0; A.group[i] = g;
  A.born[i] = born; A.diesAt[i] = Infinity; A.condition[i] = condition; A.lastBirth[i] = -1_000;
  m.bodies.mode[i] = UNPLACED;
  f.count[g]!++;
  m.groups.count[g] = f.count[g]!;
  return i;
}

// --- The day's step -------------------------------------------------------------------------------------------------

/** The animals' step for day `day` (game time [day, day + 1) · DAY), at its start. */
export function faunaDay(state: SimState, day: number, stats: FaunaStats): void {
  if (state.animalSlots === 0) return;
  const f = faunaOf(state), t0 = day * DAY, y = yearsAt(t0), fy = y - Math.floor(y);
  const step = Math.floor(t0 / PLANT_STEP);
  if (f.capStep !== step) refreshCapacity(state, f, step);
  index(state, f, t0, true);
  grids(state, f, fy);
  feed(state, f, fy, stats);
  lives(state, f, day, t0, y, fy, stats);
  index(state, f, t0, false);
  if (social(state, f, day, t0)) index(state, f, t0, false);
  plan(state, f, day, t0, fy, stats);
  arrivals(state, f, day, t0, fy, stats);
  graze(state, f, fy);
  const A = state.animals;
  for (let i = 0; i < state.animalSlots; i++) {
    const d = A.diesAt[i]!;
    if (A.species[i] !== EMPTY && d >= t0 && d < t0 + DAY) stats.died[A.species[i]! * CAUSES.length + A.cause[i]!]!++;
  }
}

/**
 * Step 2: the day's grids of who is where, how crowded each kind is, what its rivals for food leave it, and who
 * hunts it. Kinds compete as in Lotka and Volterra's equations: each feels the others in proportion to how crowded
 * they are on their own food (numbers over capacity), times how much their diets overlap, times `COMPETE`; so each
 * kind's numbers are measured against its own capacity and no kind's size or appetite swamps another's.
 */
function grids(state: SimState, f: Fauna, fy: number): void {
  const G = state.groups, cells = f.cells, grid = f.grid, cs = f.cs, crowd = f.crowd;
  grid.fill(0);
  for (let g = 0; g < state.groupSlots; g++) if (G.species[g] !== EMPTY) grid[G.species[g]! * cells + f.cellOf[g]!] += f.equiv[g]!;
  for (let o = 0; o < SPECIES_COUNT; o++) {
    if (!grazes(o)) continue;
    buildSat(grid, o * cells, f.own, o * f.sat, cs);
    for (let c = 0; c < cells; c++) {
      const n = grid[o * cells + c]!;
      crowd[o * cells + c] = n > 0 ? (9 * n) / Math.max(1e-3, capacity(f, o, c, 1, fy)) : 0;
    }
  }
  const tmp = f.tmp;
  for (let s = 0; s < SPECIES_COUNT; s++) {
    tmp.fill(0);
    if (grazes(s)) {
      for (let o = 0; o < SPECIES_COUNT; o++) {
        const w = o === s || !grazes(o) ? 0 : COMPETE * OVERLAP[s * SPECIES_COUNT + o]!;
        if (w > 0) for (let c = 0; c < cells; c++) tmp[c] += w * crowd[o * cells + c]!;
      }
      buildSat(tmp, 0, f.rivals, s * f.sat, cs);
      tmp.fill(0);
    }
    for (let h = 0; h < SPECIES_COUNT; h++) {
      const like = PREY[h * SPECIES_COUNT + s]!;
      if (like > 0) for (let c = 0; c < cells; c++) tmp[c] += like * grid[h * cells + c]!;
    }
    buildSat(tmp, 0, f.danger, s * f.sat, f.cs);
  }
}

/** Step 3: how well each group feeds today (GROUP `fed`); hunters eat from their store and catch small grazers. */
function feed(state: SimState, f: Fauna, fy: number, stats: FaunaStats): void {
  const m = mutable(state), G = m.groups, field = m.field, n = state.fieldSide, half = state.size / 2, cell = state.fieldCell;
  for (let g = 0; g < state.groupSlots; g++) {
    const s = G.species[g]!;
    if (s === EMPTY) continue;
    const sp = SPECIES[s]!, c = f.cellOf[g]!;
    let fed = 0;
    if (inDen(sp, fy)) fed = 0.85;
    else {
      if (grazes(s)) {
        fed = Math.min(1, 1 / crowding(f, s, c, homeR(sp), fy, 0));
      }
      const hunt = sp.hunting;
      if (hunt && sp.diet !== OMNIVORE) {
        const need = hunt.need * f.equiv[g]!, eat = Math.min(G.food[g]!, need), meat = need > 0 ? eat / need : 1;
        G.food[g] = (G.food[g]! - eat) * KEEPS;
        const gd = box(f.graz, 0, f.cs, c, 0) / Math.max(1, f.landStart[c + 1]! - f.landStart[c]!);
        const small = Math.min(1 - meat, (hunt.grazers * gd) / (gd + GRAZERS_HALF));
        fed = meat + small;
        // The small grazers it caught come off the fields round its middle (3 x 3 hectares).
        const caught = (small * need) / GRAZER_KG;
        if (caught > 0) {
          const i = clamp(Math.floor((G.x1[g]! + half) / cell), 1, n - 2), j = clamp(Math.floor((G.z1[g]! + half) / cell), 1, n - 2);
          for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
            const k = (j + dj) * n + i + di;
            if (field.land[k]) field.grazers[k] = Math.max(0, field.grazers[k]! - caught / 9);
          }
          stats.grazersTaken += caught;
        }
      } else if (sp.scavenges && G.purpose[g] === P_SCAVENGE) fed = Math.min(1, fed + SCRAPS);
      else if (hunt && G.food[g]! > 0) {
        // A bear's kill tops up what the land gives it.
        const need = hunt.need * f.equiv[g]!, eat = Math.min(G.food[g]!, need);
        G.food[g] = (G.food[g]! - eat) * KEEPS;
        fed = Math.min(1, fed + eat / need);
      }
    }
    G.fed[g] = clamp(fed, 0, 1);
  }
}

/** Step 4: each animal's condition, its death if one is drawn today, and the young born today. */
function lives(state: SimState, f: Fauna, day: number, t0: number, y: number, fy: number, stats: FaunaStats): void {
  const m = mutable(state), A = m.animals, G = m.groups, life = saltedSeed(state.seed, SALT.life), year = Math.floor(y);
  const N = state.animalSlots;
  for (let i = 0; i < N; i++) {
    const s = A.species[i]!;
    if (s === EMPTY || A.diesAt[i]! <= t0 || A.born[i]! >= t0) continue;
    const sp = SPECIES[s]!, g = A.group[i]!, age = (t0 - A.born[i]!) / YEAR;
    const c = A.condition[i]! + (G.fed[g]! - A.condition[i]!) * CONDITION;
    A.condition[i] = c;
    // Deaths: mishap and illness (more in the first year), old age past 70 % of the kind's span, hunger below WELL_FED.
    const roving = sp.territory > 0 && !G.settled[g];
    const mishap = sp.mortality + (age < 1 ? sp.young : 0) + (roving && age >= 1 ? ROVING : 0);
    const old = age > 0.7 * sp.lifespan ? 3 * ((age / sp.lifespan - 0.7) / 0.3) ** 2 : 0;
    const hunger = c < WELL_FED ? STARVE * ((WELL_FED - c) / WELL_FED) ** 2 : 0;
    const total = mishap + old + hunger, p = 1 - Math.exp(-total / 365);
    const u = streamRandom(life, i, day, 0);
    if (u < p) {
      A.diesAt[i] = t0 + streamRandom(life, i, day, 1) * DAY;
      A.cause[i] = u < (p * mishap) / total ? MISHAP : u < (p * (mishap + old)) / total ? OLD_AGE : HUNGER;
    }
    // Births: a mature female's day in her kind's season (drawn once a year), if she is fed well enough.
    if (A.sex[i] !== FEMALE || age < sp.maturity || y - A.lastBirth[i]! < sp.interval - 0.5) continue;
    const ownDay = sp.birth - 0.025 + 0.05 * streamRandom(life, i, year, 7);
    if ((((ownDay - fy) % 1) + 1) % 1 >= 1 / 365) continue;
    if (sp.breeders > 0 ? f.breeder[g] !== i || !f.hasMale[g] : f.males[s] === 0) continue;
    if (roving) continue;
    if (streamRandom(life, i, day, 3) >= smoothstep(0.3, 0.7, c)) continue;
    const bt = t0 + streamRandom(life, i, day, 5) * DAY;
    if (A.diesAt[i]! < bt) continue;
    const young = Math.floor(sp.litter) + (streamRandom(life, i, day, 4) < sp.litter - Math.floor(sp.litter) ? 1 : 0);
    for (let k = 0; k < young; k++) newAnimal(state, f, s, g, streamRandom(life, i, day, 10 + k) < 0.5 ? FEMALE : MALE, bt, c);
    A.lastBirth[i] = y;
    stats.births[s]! += young;
  }
}

/**
 * Step 5: herds too big split, too small join a neighbour; the grown young of solitary kinds and packs leave (a lone
 * wolf finds a mate). Returns whether any group changed.
 */
function social(state: SimState, f: Fauna, day: number, t0: number): boolean {
  const m = mutable(state), A = m.animals, G = m.groups, herd = saltedSeed(state.seed, SALT.herd);
  let changed = false;
  const GN = state.groupSlots;
  for (let g = 0; g < GN; g++) {
    const s = G.species[g]!;
    if (s === EMPTY || f.wander[g]) continue;
    const sp = SPECIES[s]!, a = f.start[g]!, b = f.start[g + 1]!, n = b - a;
    if (n === 0) continue;
    if (sp.disperse > 0) {
      // The oldest stays; the young of age leave (from a pack, one now and then, never the breeding pair).
      let head = f.members[a]!;
      for (let q = a; q < b; q++) if (A.born[f.members[q]!]! < A.born[head]!) head = f.members[q]!;
      for (let q = a; q < b; q++) {
        const i = f.members[q]!;
        if (i === head || A.diesAt[i]! < Infinity || (t0 - A.born[i]!) / YEAR < sp.disperse) continue;
        if (sp.breeders > 0 && (i === f.breeder[g] || streamRandom(herd, i, day, 1) >= 1 / 200)) continue;
        const h = newGroup(state, f, s, G.x1[g]!, G.z1[g]!, t0);
        f.wander[h] = 1;
        A.group[i] = h;
        f.count[h] = 1; G.count[h] = 1;
        changed = true;
      }
    } else if (n > sp.group[2]) {
      // Too big: every second member goes with a new herd.
      const h = newGroup(state, f, s, G.x1[g]!, G.z1[g]!, t0);
      for (let q = a + 1; q < b; q += 2) A.group[f.members[q]!] = h;
      f.count[h] = Math.floor(n / 2); G.count[h] = f.count[h]!;
      changed = true;
    }
    // Too small: join the nearest of its kind within reach that has room (a lone wolf: a mate of the other sex).
    const lone = sp.breeders > 0 && n === 1;
    if (!lone && (sp.disperse > 0 || n >= sp.group[0])) continue;
    const reach = lone ? MATE : JOIN, x = G.x1[g]!, z = G.z1[g]!;
    let best = NONE, bestD = reach * reach;
    near(f, x, z, reach, state.size, (h) => {
      if (h === g || G.species[h] !== s || f.count[h] === 0 || G.founded[h] === t0) return;
      if (lone ? f.count[h] !== 1 || A.sex[f.members[f.start[h]!]!] === A.sex[f.members[a]!] : f.count[h]! + n > sp.group[2]) return;
      const d = (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2;
      if (d < bestD || (d === bestD && h < best)) { bestD = d; best = h; }
    });
    if (best === NONE) continue;
    G.settled[best] = 0;
    for (let q = a; q < b; q++) A.group[f.members[q]!] = best;
    f.count[best]! += n; G.count[best] = f.count[best]!;
    f.count[g] = 0;
    changed = true;
  }
  return changed;
}

/** Calls `visit` for every group whose middle was, at the day's start, in a coarse cell within `r` metres of (x, z). */
function near(f: Fauna, x: number, z: number, r: number, size: number, visit: (g: number) => void): void {
  const cs = f.cs, h = size / 2, d = Math.ceil(r / COARSE);
  const ci = clamp(Math.floor((x + h) / COARSE), 0, cs - 1), cj = clamp(Math.floor((z + h) / COARSE), 0, cs - 1);
  for (let j = Math.max(0, cj - d); j <= Math.min(cs - 1, cj + d); j++) {
    for (let i = Math.max(0, ci - d); i <= Math.min(cs - 1, ci + d); i++) {
      const c = j * cs + i;
      for (let q = f.cellStart[c]!; q < f.cellStart[c + 1]!; q++) visit(f.inCell[q]!);
    }
  }
}

/** Whether a settled group of kind `s` other than `g` holds ground within its kind's territory of (x, z). */
function held(state: SimState, f: Fauna, s: number, g: number, x: number, z: number): boolean {
  const G = state.groups, r = SPECIES[s]!.territory;
  let found = false;
  near(f, x, z, r, state.size, (h) => {
    if (!found && h !== g && G.species[h] === s && G.settled[h] && f.count[h]! > 0 && (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2 < r * r) found = true;
  });
  return found;
}

// --- Plans ----------------------------------------------------------------------------------------------------------

const CANDIDATES = 13;

/** Which pass of the plans a kind's groups plan in: plant-eaters, then hunters (to where the herds will be), then scavengers (to the kills). */
const PASS = SPECIES.map((sp) => (sp.scavenges ? 2 : sp.diet === HERBIVORE ? 0 : 1));

/** Step 6: every group plans its day: herbivores first, then hunters, then the scavengers. */
function plan(state: SimState, f: Fauna, day: number, t0: number, fy: number, stats: FaunaStats): void {
  const G = mutable(state).groups;
  f.kills = 0;
  for (let pass = 0; pass < 3; pass++) {
    for (let g = 0; g < state.groupSlots; g++) {
      const s = G.species[g]!;
      if (s === EMPTY || f.count[g] === 0 || PASS[s] !== pass) continue;
      G.prey[g] = NONE; G.victim[g] = NONE; G.attackAt[g] = -Infinity; G.kill[g] = 0;
      const sp = SPECIES[s]!;
      if (inDen(sp, fy)) { stay(state, g, t0, P_DEN); continue; }
      // A territorial group settles where the ground is free (a pack needs two); until then it wanders.
      if (sp.territory > 0) {
        if (sp.breeders > 0 && f.count[g]! < 2) G.settled[g] = 0;
        else if (!G.settled[g] && !f.wander[g] && !held(state, f, s, g, G.x1[g]!, G.z1[g]!)) G.settled[g] = 1;
        if (!G.settled[g]) f.wander[g] = 1;
      }
      if (f.wander[g]) { wander(state, f, g, day, t0); continue; }
      if (sp.scavenges && scavenge(state, f, g, day, t0)) continue;
      if (sp.hunting && (sp.diet !== OMNIVORE || huntsToday(state, g, day, fy))) {
        if (hunter(state, f, g, day, t0, stats)) continue;
        if (sp.diet !== OMNIVORE) continue;
      }
      forage(state, f, g, day, t0, fy);
    }
  }
}

/** A bear hunts in the calving season, now and then (the young are easy). */
function huntsToday(state: SimState, g: number, day: number, fy: number): boolean {
  return fy >= 0.36 && fy < 0.55 && streamRandom(saltedSeed(state.seed, SALT.herd), g, day, 40) < 0.15;
}

function stay(state: SimState, g: number, t0: number, purpose: number): void {
  const G = mutable(state).groups;
  G.x0[g] = G.x1[g]!; G.z0[g] = G.z1[g]!; G.t0[g] = t0; G.t1[g] = t0;
  G.purpose[g] = purpose; G.whyMoved[g] = 0;
}

/** When a kind sets off for the day's place, hours after midnight. */
function departHour(sp: Species): number {
  return sp.activity === CREPUSCULAR ? 5 : sp.activity === NOCTURNAL ? 20.5 : 8;
}

/** Sets the group's leg for the day: leaving at `depart` from its middle, walking (a bird: flying) to (x, z). */
function go(state: SimState, g: number, x: number, z: number, depart: number, walk: number): void {
  const G = mutable(state).groups, x0 = G.x1[g]!, z0 = G.z1[g]!, d = Math.hypot(x - x0, z - z0);
  const sp = SPECIES[G.species[g]!]!, speed = sp.flies ? sp.run : walk;
  G.x0[g] = x0; G.z0[g] = z0; G.t0[g] = depart;
  G.x1[g] = x; G.z1[g] = z; G.t1[g] = depart + d / speed;
  G.whyMoved[g] = d;
}

/** A spot in coarse cell `c`: the best for the kind of four land hectares drawn there, somewhere in that hectare. */
function spotIn(state: SimState, f: Fauna, sp: Species, c: number, rand: (n: number) => number, out: number[]): boolean {
  const a = f.landStart[c]!, n = f.landStart[c + 1]! - a;
  if (n === 0) return false;
  const tmp = [0, 0];
  let best = -1, bestV = -1;
  for (let q = 0; q < 4; q++) {
    const k = f.land[a + Math.floor(rand(q) * n)]!, v = suit(sp, state.field, k, tmp);
    if (v > bestV) { bestV = v; best = k; }
  }
  const fs = state.fieldSide, i = best % fs, j = (best - i) / fs, h = state.size / 2, cell = state.fieldCell;
  out[0] = -h + (i + 0.2 + 0.6 * rand(4)) * cell;
  out[1] = -h + (j + 0.2 + 0.6 * rand(5)) * cell;
  return true;
}

/** The candidate cells of a plan: where it is, its eight neighbours, and four drawn within `reach`. */
function candidates(f: Fauna, c0: number, reach: number, rand: (n: number) => number, out: Int32Array): number {
  const cs = f.cs, ci = c0 % cs, cj = (c0 - ci) / cs;
  let n = 0;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const i = ci + di, j = cj + dj;
    if (i >= 0 && j >= 0 && i < cs && j < cs) out[n++] = j * cs + i;
  }
  for (let q = 0; q < 4; q++) {
    const i = ci + Math.round((2 * rand(20 + q) - 1) * reach), j = cj + Math.round((2 * rand(30 + q) - 1) * reach);
    if (i >= 0 && j >= 0 && i < cs && j < cs) out[n++] = j * cs + i;
  }
  return n;
}

const cand = new Int32Array(CANDIDATES), spot = [0, 0];

/** A plant-eater's day: the cell near it with the best food for the fewest mouths and the fewest hunters. */
function forage(state: SimState, f: Fauna, g: number, day: number, t0: number, fy: number): void {
  const G = mutable(state).groups, s = G.species[g]!, sp = SPECIES[s]!, herd = saltedSeed(state.seed, SALT.herd);
  const rand = (n: number): number => streamRandom(herd, g, day, n);
  const c0 = f.cellOf[g]!, r = homeR(sp), cs = f.cs, x = G.x1[g]!, z = G.z1[g]!;
  const n = candidates(f, c0, moveR(sp), rand, cand);
  const alarmed = t0 - G.alarmAt[g]! < 4 * DAY ? cellAt(state, f, G.alarmX[g]!, G.alarmZ[g]!) : -1;
  let best = c0, bestScore = -1, bestFood = 0, bestSafe = 1, safeHere = 1;
  for (let q = 0; q < n; q++) {
    const c = cand[q]!;
    if (capacity(f, s, c, r, fy) <= 0) continue;
    const food = Math.min(1.5, 1 / crowding(f, s, c, r, fy, c === c0 ? 0 : f.equiv[g]!));
    let safe = Math.exp(-FEAR * box(f.danger, s * f.sat, cs, c, 1));
    if (c === alarmed) safe *= 0.3;
    if (c === c0) safeHere = safe;
    const ci = c % cs, cj = (c - ci) / cs, d = Math.hypot((ci + 0.5) * COARSE - state.size / 2 - x, (cj + 0.5) * COARSE - state.size / 2 - z);
    const score = food * safe * Math.exp(-d / (2 * sp.roam)) * (c === c0 ? 1.1 : 1) * (0.9 + 0.2 * rand(50 + q));
    if (score > bestScore) { bestScore = score; best = c; bestFood = food; bestSafe = safe; }
  }
  if (!spotIn(state, f, sp, best, rand, spot)) { stay(state, g, t0, P_STAY); return; }
  go(state, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + 1.5 * rand(60)) * HOUR, sp.walk);
  G.purpose[g] = best === c0 ? (bestFood >= 1 ? P_STAY : P_FOOD) : bestSafe > safeHere + 0.1 ? P_SAFE : P_FOOD;
  G.whyFood[g] = bestFood; G.whySafe[g] = bestSafe;
}

/** A new group off to new ground: a cell 3–6 km away where its kind can live. */
function wander(state: SimState, f: Fauna, g: number, day: number, t0: number): void {
  const G = mutable(state).groups, s = G.species[g]!, sp = SPECIES[s]!, herd = saltedSeed(state.seed, SALT.herd);
  const rand = (n: number): number => streamRandom(herd, g, day, 70 + n);
  const c0 = f.cellOf[g]! >= 0 ? f.cellOf[g]! : cellAt(state, f, G.x1[g]!, G.z1[g]!), cs = f.cs, ci = c0 % cs, cj = (c0 - ci) / cs;
  f.wander[g] = 0;
  for (let tries = 0; tries < 8; tries++) {
    const ang = 2 * Math.PI * rand(2 * tries), dist = 3 + 3 * rand(2 * tries + 1);
    const i = Math.round(ci + dist * Math.cos(ang)), j = Math.round(cj + dist * Math.sin(ang));
    if (i < 0 || j < 0 || i >= cs || j >= cs) continue;
    const c = j * cs + i;
    if (grazes(s) && capacity(f, s, c, 0, 0.5) <= 0) continue;
    if (!spotIn(state, f, sp, c, (n) => rand(20 + n), spot)) continue;
    go(state, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + rand(40)) * HOUR, sp.walk);
    G.purpose[g] = P_WANDER; G.whyFood[g] = 0; G.whySafe[g] = 1;
    return;
  }
  stay(state, g, t0, P_WANDER);
}

/** How easy prey it is: the young, the old and the thin are easier. */
const vul = (sp: Species, age: number, c: number): number =>
  1 + (age < 1 ? 1.5 : 0) + (age > 0.75 * sp.lifespan ? 1 : 0) + (c < 0.7 ? (1.5 * (0.7 - c)) / 0.7 : 0);

/** The meat on an animal, kg (the young carry less). */
function edible(sp: Species, age: number): number {
  return EDIBLE * sp.mass * Math.min(1, 0.15 + (0.85 * age) / sp.maturity);
}

/**
 * A hunter's day. Fed: it rests by its kill or nearby. Hungry: it picks the herd within reach worth most (how much
 * it likes the kind, the odds, the meat, the distance), walks to where that herd will be and attacks at its hour;
 * the one it singles out, and whether that one gets away, are drawn now. Returns false when it is a bear's day off.
 */
function hunter(state: SimState, f: Fauna, g: number, day: number, t0: number, stats: FaunaStats): boolean {
  const m = mutable(state), G = m.groups, A = m.animals, s = G.species[g]!, sp = SPECIES[s]!, hunt = sp.hunting!;
  const herd = saltedSeed(state.seed, SALT.herd), rand = (n: number): number => streamRandom(herd, g, day, 100 + n);
  const c0 = f.cellOf[g]!, cs = f.cs, x = G.x1[g]!, z = G.z1[g]!, need = hunt.need * f.equiv[g]!;
  const omnivore = sp.diet === OMNIVORE;
  if (!omnivore && G.food[g]! >= need) {
    // Fed: stays by its kill, or moves a little within its square kilometre.
    if (G.food[g]! >= 2 * need) stay(state, g, t0, P_FEED);
    else if (spotIn(state, f, sp, c0, rand, spot)) { go(state, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + rand(7)) * HOUR, sp.walk); G.purpose[g] = P_REST; }
    else stay(state, g, t0, P_REST);
    return true;
  }
  // The herds within reach (their middles where they will be today), and how thick its prey is there.
  const reach = Math.ceil(hunt.radius / COARSE), ci = c0 % cs, cj = (c0 - ci) / cs;
  // A pack hunts better than a lone wolf.
  const success = hunt.success * (sp.breeders > 0 ? Math.min(1, 0.45 + 0.12 * f.equiv[g]!) : 1);
  let best = NONE, bestV = 0, prey = 0, land = 0;
  for (let j = Math.max(0, cj - reach); j <= Math.min(cs - 1, cj + reach); j++) {
    for (let i = Math.max(0, ci - reach); i <= Math.min(cs - 1, ci + reach); i++) {
      const c = j * cs + i;
      land += f.landStart[c + 1]! - f.landStart[c]!;
      for (let ps = 0; ps < SPECIES_COUNT; ps++) prey += PREY[s * SPECIES_COUNT + ps]! * f.grid[ps * f.cells + c]!;
      for (let q = f.cellStart[c]!; q < f.cellStart[c + 1]!; q++) {
        const h = f.inCell[q]!, ps = G.species[h]!;
        if (ps === EMPTY || f.count[h] === 0) continue;
        const like = PREY[s * SPECIES_COUNT + ps]!;
        if (like <= 0 || (omnivore && f.young[h]! <= 0)) continue;
        const d = Math.hypot(G.x1[h]! - x, G.z1[h]! - z);
        if (d > hunt.radius) continue;
        const pp = SPECIES[ps]!, odds = Math.min(0.9, ((success * (1 - pp.wary)) / 0.2) * (1 + 1.5 * f.young[h]!));
        const v = (like * odds * Math.min(EDIBLE * pp.mass, 3 * need) * Math.pow(f.count[h]!, 0.25)) / (1 + d / hunt.radius) * (0.9 + 0.2 * rand(200 + (h % 64)));
        if (v > bestV) { bestV = v; best = h; }
      }
    }
  }
  // Prey that is thin on the ground is seldom met: the chance of an attack today is the prey's density over its half.
  // A hunter of small game goes after bigger prey only on the days the small game left it hungry.
  const density = prey / Math.max(1, land / 100), find = density / (density + FIND_HALF);
  if (best !== NONE && rand(12) >= find * (hunt.grazers >= 0.5 ? 0.1 * (1 - G.fed[g]!) : 1)) best = NONE;
  if (best === NONE) {
    if (omnivore) return false;
    if (hunt.grazers >= 0.5) return smallGame(state, f, g, day, t0);
    // None met: off towards where its prey is thicker.
    const n = candidates(f, c0, moveR(sp), rand, cand);
    let bc = c0, bs = -1;
    for (let q = 0; q < n; q++) {
      const c = cand[q]!;
      let prey = 0;
      for (let ps = 0; ps < SPECIES_COUNT; ps++) prey += PREY[s * SPECIES_COUNT + ps]! * f.grid[ps * f.cells + c]!;
      const v = (prey + 0.01) * (0.8 + 0.4 * rand(60 + q));
      if (v > bs && f.landStart[c + 1]! > f.landStart[c]!) { bs = v; bc = c; }
    }
    if (spotIn(state, f, sp, bc, rand, spot)) go(state, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + rand(8)) * HOUR, sp.walk);
    else stay(state, g, t0, P_SEEK);
    G.purpose[g] = P_SEEK; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
    return true;
  }
  // The attack: at its hour, where the herd will be then; it walks there to arrive ten minutes before.
  const pos = [0, 0];
  const hour = sp.activity === NOCTURNAL ? 21.5 : sp.activity === DIURNAL ? 14 : 19;
  let attackAt = t0 + (hour + 1.5 * rand(9)) * HOUR;
  positionAt(G, best, attackAt, pos);
  const travel = Math.hypot(pos[0]! - x, pos[1]! - z) / sp.walk;
  let depart = attackAt - 600 - travel;
  if (depart < t0 + 600) { depart = t0 + 600; attackAt = depart + travel + 600; positionAt(G, best, attackAt, pos); }
  if (attackAt > t0 + DAY - 900) {
    go(state, g, pos[0]!, pos[1]!, depart, sp.walk);
    G.purpose[g] = P_SEEK; G.prey[g] = best; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
    return true;
  }
  // The one it singles out: the weakest it can see (the young, the old, the thin), give or take.
  let victim = NONE, vv = 0, weak = 0;
  for (let q = f.start[best]!; q < f.start[best + 1]!; q++) {
    const i = f.members[q]!;
    if (A.born[i]! > attackAt || A.diesAt[i]! <= attackAt || A.cause[i] === HUNTED) continue;
    const age = (attackAt - A.born[i]!) / YEAR;
    if (omnivore && age >= 1) continue;
    const w = vul(SPECIES[A.species[i]!]!, age, A.condition[i]!), v = w * (0.7 + 0.6 * streamRandom(herd, i, day, 300));
    if (v > vv) { vv = v; victim = i; weak = w; }
  }
  go(state, g, pos[0]!, pos[1]!, depart, sp.walk);
  G.purpose[g] = P_HUNT; G.prey[g] = best; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  if (victim === NONE) return true;
  const ps = A.species[victim]!, pp = SPECIES[ps]!;
  const odds = Math.min(0.9, ((success * (1 - pp.wary)) / 0.2) * weak);
  G.victim[g] = victim; G.attackAt[g] = attackAt;
  G.alarmAt[best] = attackAt; G.alarmX[best] = pos[0]!; G.alarmZ[best] = pos[1]!; G.hunter[best] = g;
  if (rand(10) < odds) {
    G.kill[g] = 1;
    A.diesAt[victim] = attackAt + 20 + 60 * rand(11);
    A.cause[victim] = HUNTED;
    G.food[g] = G.food[g]! + edible(pp, (attackAt - A.born[victim]!) / YEAR);
    stats.kills[s]!++;
    f.killed[f.kills++] = g;
  } else G.kill[g] = 2;
  return true;
}

/**
 * A scavenger's day (crows): the nearest kill made today within sight draws it; it flies there as the hunters eat.
 * Returns false when there is none (it forages).
 */
function scavenge(state: SimState, f: Fauna, g: number, day: number, t0: number): boolean {
  const G = mutable(state).groups, A = state.animals, x = G.x1[g]!, z = G.z1[g]!, pos = [0, 0];
  let best = NONE, bestD = SCAVENGE * SCAVENGE;
  for (let q = 0; q < f.kills; q++) {
    const h = f.killed[q]!;
    const d = (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2;
    if (d < bestD) { bestD = d; best = h; }
  }
  if (best === NONE) return false;
  const v = G.victim[best]!, at = A.diesAt[v]!;
  positionAt(G, best, at, pos);
  const sp = SPECIES[G.species[g]!]!, rand = streamRandom(saltedSeed(state.seed, SALT.herd), g, day, 400);
  go(state, g, pos[0]! + 20 + 30 * rand, pos[1]! - 15, at + 900 + 1_800 * rand, sp.walk);
  if (G.t1[g]! > t0 + DAY) stay(state, g, t0, P_SCAVENGE);
  G.purpose[g] = P_SCAVENGE; G.prey[g] = best; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  return true;
}

/** A fox's day (and any hunter of the small grazers only): to the cell near with the most of them for the fewest foxes. */
function smallGame(state: SimState, f: Fauna, g: number, day: number, t0: number): boolean {
  const G = mutable(state).groups, s = G.species[g]!, sp = SPECIES[s]!, herd = saltedSeed(state.seed, SALT.herd);
  const rand = (n: number): number => streamRandom(herd, g, day, 150 + n), c0 = f.cellOf[g]!;
  const n = candidates(f, c0, 1, rand, cand);
  let best = c0, bs = -1;
  for (let q = 0; q < n; q++) {
    const c = cand[q]!, land = f.landStart[c + 1]! - f.landStart[c]!;
    if (!land) continue;
    const gd = box(f.graz, 0, f.cs, c, 0) / land, rivals = f.grid[s * f.cells + c]! - (c === c0 ? f.equiv[g]! : 0);
    const v = (gd / (1 + rivals)) * (c === c0 ? 1.1 : 1) * (0.85 + 0.3 * rand(40 + q));
    if (v > bs) { bs = v; best = c; }
  }
  if (spotIn(state, f, sp, best, rand, spot)) go(state, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + rand(9)) * HOUR, sp.walk);
  else stay(state, g, t0, P_SEEK);
  G.purpose[g] = P_SEEK; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  return true;
}

// --- Wanderers, the fields ------------------------------------------------------------------------------------------

/** Step 7: when a kind is nearly gone and the neck is open, a few of it come over now and then. */
function arrivals(state: SimState, f: Fauna, day: number, t0: number, fy: number, stats: FaunaStats): void {
  if (fy < NECK_OPEN[0] || fy >= NECK_OPEN[1]) return;
  const herd = saltedSeed(state.seed, SALT.herd), [ex, ez] = state.shared.entry;
  for (let s = 0; s < SPECIES_COUNT; s++) {
    const sp = SPECIES[s]!;
    if (f.alive[s]! >= sp.immigrate || streamRandom(herd, -1 - s, day, 0) >= ARRIVALS) continue;
    const g = newGroup(state, f, s, ex, ez, t0);
    f.wander[g] = 1;
    // A pair at least, so they can breed (the solitary part ways the next day: `social`).
    const n = Math.max(2, Math.min(4, sp.group[1]));
    for (let k = 0; k < n; k++) {
      const age = sp.maturity + 3 * streamRandom(herd, -1 - s, day, 1 + k);
      newAnimal(state, f, s, g, k % 2 === 0 ? FEMALE : MALE, t0 - age * YEAR, 0.7);
    }
    stats.arrived[s]!++;
  }
}

/** Step 8: what the plant-eaters eat today comes off the fields round where they spend it (3 x 3 hectares). */
function graze(state: SimState, f: Fauna, fy: number): void {
  const m = mutable(state), G = m.groups, field = m.field, n = state.fieldSide, half = state.size / 2, cell = state.fieldCell;
  for (let g = 0; g < state.groupSlots; g++) {
    const s = G.species[g]!;
    if (s === EMPTY || !grazes(s) || G.purpose[g] === P_DEN || f.count[g] === 0) continue;
    const sp = SPECIES[s]!, eat = (f.equiv[g]! * sp.intake * G.fed[g]!) / 9 / 1_000;
    const ground = sp.forage[GRASS]! + sp.forage[HEATH]!, trees = 1 - ground;
    const i = clamp(Math.floor((G.x1[g]! + half) / cell), 1, n - 2), j = clamp(Math.floor((G.z1[g]! + half) / cell), 1, n - 2);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const k = (j + dj) * n + i + di;
      if (!field.land[k]) continue;
      const standing = standingForage(field.cover, k, fy);
      if (standing > 0.01) field.eaten[k] = Math.min(0.95, field.eaten[k]! + (ground * eat) / standing);
      field.browse[k] = field.browse[k]! + trees * eat;
    }
  }
}

// --- The start, the bodies, the census ------------------------------------------------------------------------------

/**
 * The animals the world begins with: per kind, groups of its usual size where the land suits it (herbivores at half
 * their summer capacity; hunters at their `density` per km² of land), ages spread as in a living population. Genesis.
 */
export function populate(state: SimState): void {
  const f = faunaOf(state), herd = saltedSeed(state.seed, SALT.herd);
  refreshCapacity(state, f, 0);
  index(state, f, 0, true);
  const landKm2 = f.land.length * state.fieldCell * state.fieldCell / 1e6, weights = new Float64Array(f.cells);
  let draw = 0;
  const rand = (): number => streamRandom(herd, -100, draw++, 0);
  for (let s = 0; s < SPECIES_COUNT; s++) {
    const sp = SPECIES[s]!;
    let sum = 0;
    for (let c = 0; c < f.cells; c++) {
      sum += grazes(s) ? capacity(f, s, c, 0, 0.5) : f.landStart[c + 1]! - f.landStart[c]!;
      weights[c] = sum;
    }
    const target = grazes(s) ? FILL * f.total[s]! : sp.density * landKm2;
    let crowded = 0;
    if (process.env.FAUNA_DEBUG) console.log('populate', sp.key, Math.round(target));
    for (let placed = 0; placed < target && sum > 0;) {
      const u = rand() * sum;
      let lo = 0, hi = f.cells - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (weights[mid]! > u) hi = mid; else lo = mid + 1; }
      if (!spotIn(state, f, sp, lo, () => rand(), spot)) continue;
      // Territorial kinds start each on ground of its own (and fewer, if the land has no more room).
      if (sp.territory > 0 && heldAtStart(state, s, spot[0]!, spot[1]!)) { if (++crowded > 200) break; continue; }
      const g = newGroup(state, f, s, spot[0]!, spot[1]!, 0);
      mutable(state).groups.purpose[g] = P_STAY;
      mutable(state).groups.settled[g] = sp.territory > 0 ? 1 : 0;
      const size = sp.group[1] <= 1 ? 1 : clamp(Math.round(sp.group[1] * (0.6 + 0.8 * rand())), Math.max(1, sp.group[0]), sp.group[2]);
      for (let k = 0; k < size; k++) {
        // The first two of a group are grown (a breeding pair in a pack); the rest of every age, the young most.
        const adult = k < 2 || sp.group[1] <= 1;
        const age = adult ? sp.maturity + (0.5 * sp.lifespan - sp.maturity) * rand() : Math.min(0.95 * sp.lifespan, -Math.log(1 - 0.95 * rand()) * (sp.lifespan / 4));
        const sex = size > 1 && k < 2 ? (k === 0 ? FEMALE : MALE) : rand() < 0.5 ? FEMALE : MALE;
        const i = newAnimal(state, f, s, g, sex, -age * YEAR - rand() * DAY, 0.8);
        if (rand() < 0.5) mutable(state).animals.lastBirth[i] = yearsAt(0) - 1;
      }
      if (sp.hunting && sp.diet !== OMNIVORE) mutable(state).groups.food[g] = sp.hunting.need * size;
      placed += size;
    }
  }
}

/** At the start: whether a group of kind `s` already holds ground near (x, z). */
function heldAtStart(state: SimState, s: number, x: number, z: number): boolean {
  const G = state.groups, r = SPECIES[s]!.territory;
  for (let h = 0; h < state.groupSlots; h++) if (G.species[h] === s && (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2 < r * r) return true;
  return false;
}

/**
 * Puts bodies with their groups at time `t`: each a little off its group's middle (a spot drawn for the day), on the
 * group's leg for the day. History does it for every body when it stops; the living commit for new ones (`onlyNew`).
 */
export function placeBodies(state: SimState, t: number, onlyNew: boolean): void {
  const m = mutable(state), A = m.animals, B = m.bodies, G = m.groups, day = Math.floor(t / DAY), seed = saltedSeed(state.seed, SALT.body);
  for (let i = 0; i < state.animalSlots; i++) {
    if (A.species[i] === EMPTY || (onlyNew && B.mode[i] !== UNPLACED)) continue;
    const g = A.group[i]!, sp = SPECIES[A.species[i]!]!;
    const a = 2 * Math.PI * streamRandom(seed, i, day, 0), r = sp.spread * Math.sqrt(streamRandom(seed, i, day, 1));
    const dx = r * Math.cos(a), dz = r * Math.sin(a);
    B.x0[i] = G.x0[g]! + dx; B.z0[i] = G.z0[g]! + dz; B.t0[i] = G.t0[g]!;
    B.x1[i] = G.x1[g]! + dx; B.z1[i] = G.z1[g]! + dz; B.t1[i] = G.t1[g]!;
    if (A.diesAt[i]! <= t) { B.mode[i] = DEAD; B.due[i] = Infinity; continue; }
    B.mode[i] = t >= G.t0[g]! && t < G.t1[g]! ? WALKING : RESTING;
    B.due[i] = Math.max(t, A.born[i]!) + 120 * streamRandom(seed, i, day, 2);
  }
}

/** The animals counted at time `t`: alive per kind, groups per kind, young (under a year) per kind. */
export interface FaunaCensus {
  alive: number[];
  groups: number[];
  young: number[];
}

export function faunaCensus(state: Pick<SimState, 'animals' | 'groups' | 'animalSlots' | 'groupSlots'>, t: number): FaunaCensus {
  const A = state.animals, G = state.groups, c: FaunaCensus = { alive: new Array<number>(SPECIES_COUNT).fill(0), groups: new Array<number>(SPECIES_COUNT).fill(0), young: new Array<number>(SPECIES_COUNT).fill(0) };
  for (let i = 0; i < state.animalSlots; i++) {
    const s = A.species[i]!;
    if (s === EMPTY || A.born[i]! > t || A.diesAt[i]! <= t) continue;
    c.alive[s]!++;
    if (t - A.born[i]! < YEAR) c.young[s]!++;
  }
  for (let g = 0; g < state.groupSlots; g++) if (G.species[g] !== EMPTY && G.count[g]! > 0) c.groups[G.species[g]!]!++;
  return c;
}

/** Whether animal `i` is alive at `t` (born, not yet dead, in a used slot). */
export function aliveAt(A: SimState['animals'], i: number, t: number): boolean {
  return A.species[i] !== EMPTY && A.born[i]! <= t && A.diesAt[i]! > t;
}
