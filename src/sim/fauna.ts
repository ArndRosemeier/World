/**
 * The animals' lives: a world system of the commit, one step at the start of every game day (`faunaDay`), and the
 * same step in history (`passTime`). So a living run and a history run of the same days give the same animals: the
 * step reads only the animals' lives, their groups and the fields, never where the bodies stand (the living world's
 * detail, beasts.ts), and both runs call it at the same day boundaries (M3's gate: test/fauna.test.ts).
 *
 * A day's step, for the day [t0, t0 + DAY):
 *  1. who lives: the dead of earlier days free their slots; the living are sorted by group (once: the later steps see
 *     the day's births and the groups' splits and joins in the counts, and in the sorting the next day);
 *  2. where the groups are, on a grid of square kilometres: how many of each kind, how much they eat of each other's
 *     food (diets overlap), how many hunters of each prey are near;
 *  3. how well each group feeds: a herbivore's share of what the land offers (capacity from the fields' cover, its
 *     habitat and the season, over how many share it), a hunter's meat in store and the small grazers it catches;
 *  4. each animal: its condition follows its feeding; it dies on the day its risk of death (age, mishap, hunger)
 *     passes a threshold drawn at its birth; females give birth in their kind's season;
 *  5. groups split when too big, join others when too small; young of solitary kinds and packs leave to live alone;
 *  6. wanderers come over the neck where a kind has nearly gone;
 *  7. each group plans as one: herbivores go where food is good and hunters few, hunters pick a herd, walk to it and
 *     attack at dusk (who is singled out, and whether it gets away, is drawn here);
 *  8. what the herbivores ate is taken from the fields (the grazed share, and browsing that checks tree seedlings).
 *
 * Every random number is a hash of the seed, the animal or group and the day (random.ts), so the step is the same
 * however the days are run. And the step keeps nothing from one day to the next outside the state: its caches
 * (`Fauna`) are made again from the state (the capacities from the plant step's cover, the day's grids each day), so
 * a copy of the state, with no cache, goes on the same as the original.
 */
import { clamp, smoothstep } from '@futuremagic/core';
import { BROADLEAF, forageSeason, GRASS, greenAt, HEATH, PINE, PLANT_STEP, standingAt } from './plants';
import { SALT, saltedSeed, streamRandom } from './random';
import { CREPUSCULAR, DIURNAL, grazes, HERBIVORE, NOCTURNAL, OMNIVORE, OVERLAP, PREY, SPECIES, SPECIES_COUNT, type Species } from './species';
import { EMPTY, GUILDS, movingAt, mutable, NONE, positionAt, setLeg, type PublicColumns, type SimState } from './state';

type Groups = PublicColumns['groups'];
import { DAY, HOUR, YEAR, yearsAt } from './time';

export const FEMALE = 0, MALE = 1;

/** Why an animal died (ANIMAL `cause`). */
export const CAUSES = ['', 'old age', 'hunger', 'illness or mishap', 'hunted'] as const;
export const OLD_AGE = 1, HUNGER = 2, MISHAP = 3, HUNTED = 4;

/** What a group's plan for the day is for (GROUP `purpose`). */
export const PURPOSES = ['going to better food', 'staying on good food', 'keeping clear of hunters', 'hunting', 'feeding on a kill', 'looking for prey', 'asleep in its den', 'wandering to new ground', 'scavenging at a kill'] as const;
export const P_FOOD = 0, P_STAY = 1, P_SAFE = 2, P_HUNT = 3, P_FEED = 4, P_SEEK = 5, P_DEN = 6, P_WANDER = 7, P_SCAVENGE = 8;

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
const STARVE = 8, WELL_FED = 0.75;
/** The condition below which a female does not breed, and above which she always does (smoothly between). */
const BREED: readonly [number, number] = [0.45, 0.85];
/** How much a hunter near makes a place unsafe (per hunter in the 3 x 3 km round it). */
const FEAR = 0.15;
/** Small grazers a hectare at which a hunter of them catches half what it could. */
const GRAZERS_HALF = 0.3;
/** Kilograms of a small grazer (hare, rabbit), for what the hunters take from the fields. */
const GRAZER_KG = 1.5;
/** The share of a hunter's store that is still good the next day. */
const KEEPS = 0.95;
/** The share of a carcass the hunters eat. */
const EDIBLE = 0.65;
/** How much one kind feels another's crowding, per unit of diet overlap (Lotka–Volterra's competition coefficient). */
const COMPETE = 0.3;
/** How far a too-small herd looks for another of its kind to join, and a lone wolf for a mate, metres. */
const JOIN = 3_000, MATE = 15_000;
/** Extra deaths a year of a territorial animal that has no ground of its own yet (dispersal is dangerous). */
const ROVING = 0.8;
/** How many of the herds in reach a hunter comes across on a day it hunts. */
const MEETS = 3;
/** Prey a km² (adults, weighted by how much the hunter likes them) at which a hunter finds a chance to attack half its days. */
const FIND_HALF = 4;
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
  /** Animals that came over the neck, per kind. */
  arrived: number[];
}

export function emptyFaunaStats(): FaunaStats {
  return { births: new Array<number>(SPECIES_COUNT).fill(0), died: new Array<number>(SPECIES_COUNT * CAUSES.length).fill(0), kills: new Array<number>(SPECIES_COUNT).fill(0), grazersTaken: 0, arrived: new Array<number>(SPECIES_COUNT).fill(0) };
}

/** Slots for a world's animals and groups: room for about three times the start's animals (fauna's cap, loud when full). */
export function slotsFor(landKm2: number): { animals: number; groups: number } {
  const animals = Math.max(8_192, Math.ceil((landKm2 * 90) / 1_024) * 1_024);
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
  /**
   * Per kind and coarse cell, made with the capacities: the ground layer's and the trees' capacity over the kind's home
   * square (`HOME`), and over the 3 x 3 km round the cell.
   */
  homeG: Float64Array; homeB: Float64Array; nearG: Float64Array; nearB: Float64Array;
  /** The day's season for the ground layer and the trees (`seasonG`, `seasonB`). */
  sG: number; sB: number;
  /**
   * Per kind and coarse cell, made when first asked each day (`dayCell`): the capacity over its home square, its own
   * numbers there, its rivals' crowding, how safe the cell is from hunters. `stamp` says which day each was made on.
   */
  dayKey: number; stamp: Int32Array; dCap: Float64Array; dOwn: Float64Array; dRiv: Float64Array; dSafe: Float64Array;
  /**
   * Summed-area tables per kind, made each day: its own numbers (adult-equivalents); how crowded the other kinds that
   * eat its food are, weighted by the overlap (`competition`); the hunters of it.
   */
  own: Float64Array; rivals: Float64Array; danger: Float64Array;
  /** Per kind and coarse cell: its numbers over its capacity there (the 3 x 3 km round it), at most 1, for the rivals' tables. */
  crowd: Float64Array;
  /** Per kind and coarse cell: adult-equivalents with their middle there at the day's start. */
  grid: Float64Array;
  /** Land field cells, by coarse cell. */
  land: Int32Array; landStart: Int32Array;
  /** The living, by group; per group its count, adult-equivalents, share of young, oldest mature female, mature male. */
  members: Int32Array; start: Int32Array; count: Int32Array;
  equiv: Float64Array; young: Float64Array; breeder: Int32Array; hasMale: Uint8Array;
  /** Groups by the coarse cell of their middle at the day's start (and a cursor to fill them). */
  inCell: Int32Array; cellStart: Int32Array; cellOf: Int32Array; cellFill: Int32Array;
  /** Groups made today that wander off (dispersing young, newcomers). */
  wander: Uint8Array;
  /** Per kind: alive at the day's start, and mature males among them. */
  alive: Int32Array; males: Int32Array;
  /** The animals' and the groups' slots: where to look for a free one, and one past the highest in use. */
  animalAt: Slots; groupAt: Slots;
  /** A hunter's choice of prey: the groups it could go after, and what each is worth. */
  pickG: Int32Array; pickV: Float64Array;
  /** A capacity per kind (no season), for the start's numbers. */
  total: Float64Array;
  /** Coarse grids to work in (one, and one per kind). */
  tmp: Float64Array;
  gridB: Float64Array;
  /** Per grazing kind and land field cell (in `land`'s order): how its ground suits the kind (`groundLike`; it never changes). */
  ground: Float32Array;
  /** Each land hectare's food by guild for the herbivores (grass, heath, broadleaf, pine), and how woody it is (`woodsOf`). */
  foodG: Float64Array; foodH: Float64Array; foodB: Float64Array; foodP: Float64Array; woods: Float64Array;
  /** Per grazing kind, the coarse cells where it is (`grids`), and how many. */
  occupied: Int32Array; occupiedN: Int32Array;
  /** The groups that made a kill today, and how many. */
  killed: Int32Array;
  kills: number;
  /** The world seed under the herds' and the lives' salts. */
  herd: number; life: number;
  /** The state's writable columns (`mutable`: fauna is a world system of the commit). */
  m: PublicColumns;
}

/** A table's slots in use: the lowest that may be free (`next`), and one past the highest in use (`top`). */
interface Slots { next: number; top: number }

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
    capG: new Float64Array(SPECIES_COUNT * sat), capB: new Float64Array(SPECIES_COUNT * sat),
    homeG: new Float64Array(SPECIES_COUNT * cells), homeB: new Float64Array(SPECIES_COUNT * cells), nearG: new Float64Array(SPECIES_COUNT * cells), nearB: new Float64Array(SPECIES_COUNT * cells),
    sG: 1, sB: 1, dayKey: 0, stamp: new Int32Array(SPECIES_COUNT * cells), dCap: new Float64Array(SPECIES_COUNT * cells), dOwn: new Float64Array(SPECIES_COUNT * cells), dRiv: new Float64Array(SPECIES_COUNT * cells), dSafe: new Float64Array(SPECIES_COUNT * cells),
    own: new Float64Array(SPECIES_COUNT * sat), rivals: new Float64Array(SPECIES_COUNT * sat), crowd: new Float64Array(SPECIES_COUNT * cells), danger: new Float64Array(SPECIES_COUNT * sat), grid: new Float64Array(SPECIES_COUNT * cells),
    land, landStart: landCount,
    members: new Int32Array(state.animalSlots), start: new Int32Array(G + 1), count: new Int32Array(G),
    equiv: new Float64Array(G), young: new Float64Array(G), breeder: new Int32Array(G), hasMale: new Uint8Array(G),
    inCell: new Int32Array(G), cellStart: new Int32Array(cells + 1), cellOf: new Int32Array(G).fill(-1), cellFill: new Int32Array(cells), wander: new Uint8Array(G),
    alive: new Int32Array(SPECIES_COUNT), males: new Int32Array(SPECIES_COUNT), animalAt: { next: 0, top: state.animalSlots }, groupAt: { next: 0, top: G },
    pickG: new Int32Array(G), pickV: new Float64Array(G), total: new Float64Array(SPECIES_COUNT),
    tmp: new Float64Array(cells), gridB: new Float64Array(SPECIES_COUNT * cells),
    ground: groundOf(state, land), killed: new Int32Array(G), kills: 0,
    herd: saltedSeed(state.seed, SALT.herd), life: saltedSeed(state.seed, SALT.life), m: mutable(state),
    foodG: new Float64Array(land.length), foodH: new Float64Array(land.length), foodB: new Float64Array(land.length), foodP: new Float64Array(land.length), woods: new Float64Array(land.length),
    occupied: new Int32Array(SPECIES_COUNT * cells), occupiedN: new Int32Array(SPECIES_COUNT),
  };
  FAUNA.set(state, f);
  return f;
}

/** How each grazing kind likes each land hectare's ground (`Fauna.ground`). */
function groundOf(state: SimState, land: Int32Array): Float32Array {
  const L = land.length, out = new Float32Array(SPECIES_COUNT * L);
  for (let s = 0; s < SPECIES_COUNT; s++) {
    if (!grazes(s)) continue;
    const sp = SPECIES[s]!;
    for (let q = 0; q < L; q++) out[s * L + q] = groundLike(sp, state.field, land[q]!);
  }
  return out;
}

/** The small grazers (animals) a hectare on coarse cell `c`'s land, as the fields hold them now. */
function grazersIn(f: Fauna, grazers: ArrayLike<number>, c: number): number {
  const a = f.landStart[c]!, e = f.landStart[c + 1]!;
  let sum = 0;
  for (let q = a; q < e; q++) sum += grazers[f.land[q]!]!;
  return e > a ? sum / (e - a) : 0;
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

/**
 * How a kind likes a field cell's ground, 0..1: wet or dry, and its height, as it wants them. The ground does not
 * change (the land's site), so this is made once (`Fauna.ground`); the trees' part changes with the fields (`woodsLike`).
 */
function groundLike(sp: Species, field: SimState['field'], k: number): number {
  const v = sp.wet, wet = smoothstep(0.55, 0.9, field.wet[k]!);
  let h = v >= 0 ? 1 - v + v * wet : 1 + v * wet;
  if (sp.heights) {
    const [lo, hi] = sp.heights, y = field.height[k]!;
    h *= (lo <= 0 ? 1 : smoothstep(lo - 150, lo + 150, y)) * (1 - smoothstep(hi - 150, hi + 150, y));
  }
  return h;
}

/** How woody a field cell is, 0 open … 1 woods, from its trees' cover. */
function woodsOf(cover: ArrayLike<number>, k: number): number {
  return smoothstep(0.1, 0.6, cover[k * GUILDS + BROADLEAF]! + cover[k * GUILDS + PINE]!);
}

/** How a kind likes ground that is `woods` woody (`woodsOf`): it shuns trees (`woods` < 0), does not care, or wants them. */
function woodsLike(sp: Species, woods: number): number {
  const w = sp.woods;
  return (w >= 0 ? 1 - w : 1) + w * woods;
}

/** What a field cell offers a kind to eat from the ground layer and from the trees (no season), per its diet. */
function foods(sp: Species, field: SimState['field'], k: number, out: number[]): void {
  const b = k * GUILDS, c = field.cover, fo = sp.forage;
  out[0] = (fo[GRASS]! * c[b + GRASS]! * QUALITY[GRASS]! + fo[HEATH]! * c[b + HEATH]! * QUALITY[HEATH]!) * (1 - field.eaten[k]!);
  out[1] = fo[BROADLEAF]! * c[b + BROADLEAF]! * QUALITY[BROADLEAF]! + fo[PINE]! * c[b + PINE]! * QUALITY[PINE]!;
}

const two = [0, 0];

/** How good land hectare `q` (in `land`'s order) is for kind `s` (food and habitat, no season): where in a square kilometre a group settles. */
function suit(f: Fauna, field: SimState['field'], s: number, q: number): number {
  const sp = SPECIES[s]!, k = f.land[q]!;
  foods(sp, field, k, two);
  return (two[0]! + two[1]!) * f.ground[s * f.land.length + q]! * woodsLike(sp, woodsOf(field.cover, k));
}

/** The ground layer's and the trees' forage through the year (winter's dead grass and bare twigs feed less). */
const seasonG = forageSeason;
function seasonB(fy: number): number { return 0.55 + 0.45 * greenAt(fy); }

/**
 * The capacities from the fields' cover in plant step `step`: made at the first day of each step. The cover changes
 * only at the steps' starts (plants.ts `growFields`) and the ground never, so they are a function of the state on any
 * day of the step: a step's capacities are the same whenever they are made (a fresh `Fauna` mid-step makes the same).
 * What the herbivores eat between the steps is counted by their crowding, not here.
 */
function refreshCapacity(state: SimState, f: Fauna, step: number): void {
  const field = state.field, cs = f.cs, cells = f.cells, L = f.land.length, cover = field.cover;
  const grid = f.grid, gridB = f.gridB, landStart = f.landStart, ground = f.ground;
  grid.fill(0); gridB.fill(0);
  // Each land hectare's food by guild, and how woody it is; then each kind's share of it, where it likes the ground.
  const fG = f.foodG, fH = f.foodH, fB = f.foodB, fP = f.foodP, woods = f.woods;
  for (let q = 0; q < L; q++) {
    const k = f.land[q]!, b = k * GUILDS;
    fG[q] = cover[b + GRASS]! * QUALITY[GRASS]!; fH[q] = cover[b + HEATH]! * QUALITY[HEATH]!;
    fB[q] = cover[b + BROADLEAF]! * QUALITY[BROADLEAF]!; fP[q] = cover[b + PINE]! * QUALITY[PINE]!;
    woods[q] = woodsOf(cover, k);
  }
  for (let s = 0; s < SPECIES_COUNT; s++) {
    if (!grazes(s)) continue;
    const sp = SPECIES[s]!, fo = sp.forage, w = SCALE[s]!, aG = w * fo[GRASS]!, aH = w * fo[HEATH]!, aB = w * fo[BROADLEAF]!, aP = w * fo[PINE]!, o = s * L;
    const wa = woodsLike(sp, 0), wb = woodsLike(sp, 1) - wa;
    for (let c = 0; c < cells; c++) {
      let g = 0, t = 0;
      for (let q = landStart[c]!, e = landStart[c + 1]!; q < e; q++) {
        const h = ground[o + q]! * (wa + wb * woods[q]!);
        g += h * (aG * fG[q]! + aH * fH[q]!);
        t += h * (aB * fB[q]! + aP * fP[q]!);
      }
      grid[s * cells + c] = g; gridB[s * cells + c] = t;
    }
  }
  for (let s = 0; s < SPECIES_COUNT; s++) {
    if (!grazes(s)) continue;
    let total = 0;
    for (let c = 0; c < cells; c++) total += grid[s * cells + c]! + gridB[s * cells + c]!;
    f.total[s] = total;
    buildSat(grid, s * cells, f.capG, s * f.sat, cs);
    buildSat(gridB, s * cells, f.capB, s * f.sat, cs);
    const so = s * f.sat, r = HOME[s]!;
    for (let c = 0; c < cells; c++) {
      f.homeG[s * cells + c] = box(f.capG, so, cs, c, r); f.homeB[s * cells + c] = box(f.capB, so, cs, c, r);
      f.nearG[s * cells + c] = box(f.capG, so, cs, c, 1); f.nearB[s * cells + c] = box(f.capB, so, cs, c, 1);
    }
  }
  f.capStep = step;
}

/** Per kind, the kinds that hunt it; and per hunter, the kinds it hunts. */
const HUNTERS_OF = SPECIES.map((_, s) => SPECIES.map((__, h) => h).filter((h) => PREY[h * SPECIES_COUNT + s]! > 0));
const PREY_OF = SPECIES.map((_, h) => SPECIES.map((__, p) => p).filter((p) => PREY[h * SPECIES_COUNT + p]! > 0));

/** A kind's capacity a field cell, per unit of its food and habitat: its density per km² over the hectares in one. */
const SCALE = SPECIES.map((sp) => (grazes(SPECIES.indexOf(sp)) ? sp.density / 100 : 0));

/** A kind's capacity over the square of radius `r` round coarse cell `c` at time of year `fy` (animals). */
function capacity(f: Fauna, s: number, c: number, r: number, fy: number): number {
  return box(f.capG, s * f.sat, f.cs, c, r) * seasonG(fy) + box(f.capB, s * f.sat, f.cs, c, r) * seasonB(fy);
}

/**
 * Kind `s`'s numbers for coarse cell `c` today, made when first asked (the day's tables do not change within the
 * day): its capacity over its home square, its own numbers there, its rivals' crowding and how safe the cell is.
 * Returns the index into the `d...` arrays.
 */
function dayCell(f: Fauna, s: number, c: number): number {
  const k = s * f.cells + c;
  if (f.stamp[k] === f.dayKey) return k;
  f.stamp[k] = f.dayKey;
  const cs = f.cs, r = HOME[s]!, ci = c % cs, cj = (c - ci) / cs, so = s * f.sat;
  const n = (Math.min(cs, ci + r + 1) - Math.max(0, ci - r)) * (Math.min(cs, cj + r + 1) - Math.max(0, cj - r));
  f.dCap[k] = f.homeG[k]! * f.sG + f.homeB[k]! * f.sB;
  f.dOwn[k] = box(f.own, so, cs, c, r);
  f.dRiv[k] = box(f.rivals, so, cs, c, r) / n;
  f.dSafe[k] = Math.exp(-FEAR * box(f.danger, so, cs, c, 1));
  return k;
}

/**
 * How crowded a kind is over its home square round a cell (`dayCell`'s index `k`): its numbers (plus `extra` coming)
 * over its capacity, plus its rivals' crowding (`grids`). Below 1 its food goes round.
 */
function crowding(f: Fauna, k: number, extra: number): number {
  return (f.dOwn[k]! + extra) / Math.max(1e-3, f.dCap[k]!) + f.dRiv[k]!;
}

/**
 * The square a group feeds over (radius in coarse cells): big enough that its kind's usual group finds its food on
 * middling ground (a fifth of its best, half of it in winter) without others. And the farthest it moves its middle in a day.
 */
const HOME = SPECIES.map((sp) => (grazes(SPECIES.indexOf(sp)) ? clamp(Math.ceil((Math.sqrt(sp.group[1] / (sp.density * 0.08)) - 1) / 2), 0, 3) : 1));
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
  const m = f.m, A = m.animals, G = m.groups, N = f.animalAt.top, GN = f.groupAt.top;
  const count = f.count, equiv = f.equiv, young = f.young, breeder = f.breeder, hasMale = f.hasMale, alive = f.alive, males = f.males;
  const species = A.species, diesAt = A.diesAt, group = A.group, born = A.born, sex = A.sex;
  count.fill(0, 0, GN); equiv.fill(0, 0, GN); young.fill(0, 0, GN); breeder.fill(NONE, 0, GN); hasMale.fill(0, 0, GN); alive.fill(0); males.fill(0);
  let top = 0;
  for (let i = 0; i < N; i++) {
    const s = species[i]!;
    if (s === EMPTY) continue;
    if (diesAt[i]! <= t) {
      if (free) { species[i] = EMPTY; group[i] = NONE; } else top = i + 1;
      continue;
    }
    top = i + 1;
    const g = group[i]!, age = (t - born[i]!) / YEAR;
    count[g]!++;
    alive[s]!++;
    if (age < 1) { equiv[g]! += 0.5; young[g]! += 1; continue; }
    equiv[g]! += 1;
    if (age < MATURITY[s]!) continue;
    if (sex[i] === MALE) { males[s]!++; hasMale[g] = 1; }
    else if (breeder[g] === NONE || born[i]! < born[breeder[g]!]!) breeder[g] = i;
  }
  f.animalAt.top = top;
  const start = f.start, fill = f.cellOf; // cellOf borrowed as the fill cursor, then set to the cells below
  start[0] = 0;
  for (let g = 0; g < GN; g++) { start[g + 1] = start[g]! + count[g]!; fill[g] = start[g]!; }
  for (let i = 0; i < top; i++) {
    if (species[i] === EMPTY || diesAt[i]! <= t) continue;
    f.members[fill[group[i]!]!++] = i;
  }
  const cellStart = f.cellStart, cellOf = f.cellOf;
  cellStart.fill(0);
  let gtop = 0;
  for (let g = 0; g < GN; g++) {
    if (G.species[g] !== EMPTY && count[g] === 0) G.species[g] = EMPTY;
    if (G.species[g] === EMPTY) { cellOf[g] = -1; continue; }
    gtop = g + 1;
    G.count[g] = count[g]!;
    young[g] = young[g]! / count[g]!;
    const c = cellAt(state, f, G.x1[g]!, G.z1[g]!);
    cellOf[g] = c;
    cellStart[c + 1]!++;
  }
  f.groupAt.top = gtop;
  for (let c = 0; c < f.cells; c++) cellStart[c + 1]! += cellStart[c]!;
  const at = f.cellFill;
  at.set(cellStart.subarray(0, f.cells));
  for (let g = 0; g < gtop; g++) if (cellOf[g]! >= 0) f.inCell[at[cellOf[g]!]!++] = g;
  f.animalAt.next = 0; f.groupAt.next = 0;
}

/** Each kind's age at first breeding. */
const MATURITY = SPECIES.map((sp) => sp.maturity);

/**
 * Takes the lowest free slot from the cursor on: its `species` EMPTY (and, for a group, no members counted today);
 * the cursor and the top of the slots in use move past it. Loud when none is left: a population ran away (check its
 * kind's capacity).
 */
function takeSlot(species: ArrayLike<number>, count: Int32Array | null, at: Slots, slots: number, what: string): number {
  for (let i = at.next; i < slots; i++) {
    if (species[i] !== EMPTY || (count && count[i] !== 0)) continue;
    at.next = i + 1;
    if (i >= at.top) at.top = i + 1;
    return i;
  }
  throw new Error(`fauna: all ${slots} ${what} slots are taken (a population ran away: check its kind's capacity)`);
}

/** A new group of kind `s` standing at (x, z) from time `t`. */
function newGroup(state: SimState, f: Fauna, s: number, x: number, z: number, t: number): number {
  const G = f.m.groups, g = takeSlot(G.species, f.count, f.groupAt, state.groupSlots, 'group');
  G.species[g] = s; G.purpose[g] = P_WANDER; G.count[g] = 0; G.settled[g] = 0;
  setLeg(G, g, x, z, t, x, z, t);
  G.food[g] = 0; G.fed[g] = 1; G.whyFood[g] = 0; G.whySafe[g] = 1; G.whyMoved[g] = 0;
  G.alarmAt[g] = -Infinity; G.alarmX[g] = 0; G.alarmZ[g] = 0; G.hunter[g] = NONE;
  G.prey[g] = NONE; G.victim[g] = NONE; G.attackAt[g] = -Infinity; G.kill[g] = 0; G.founded[g] = t;
  f.count[g] = 0; f.equiv[g] = 0; f.young[g] = 0; f.wander[g] = 0; f.cellOf[g] = cellAt(state, f, x, z);
  return g;
}

/** A new animal in group `g`. */
function newAnimal(state: SimState, f: Fauna, s: number, g: number, sex: number, born: number, condition: number): number {
  const m = f.m, A = m.animals, i = takeSlot(A.species, null, f.animalAt, state.animalSlots, 'animal');
  A.species[i] = s; A.sex[i] = sex; A.cause[i] = 0; A.group[i] = g;
  A.born[i] = born; A.diesAt[i] = Infinity; A.condition[i] = condition; A.lastBirth[i] = -1_000;
  A.fate[i] = -Math.log(1 - streamRandom(f.life, i, Math.floor(born / DAY), 99)); A.hazard[i] = 0;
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
  f.dayKey++; f.sG = seasonG(fy); f.sB = seasonB(fy);
  index(state, f, t0, true);
  grids(state, f);
  feed(state, f, fy, stats);
  lives(state, f, day, t0, y, fy, stats);
  social(state, f, day, t0);
  arrivals(state, f, day, t0, fy, stats);
  plan(state, f, day, t0, fy, stats);
  graze(state, f, fy);
  const species = state.animals.species, diesAt = state.animals.diesAt, cause = state.animals.cause;
  for (let i = 0; i < f.animalAt.top; i++) {
    const d = diesAt[i]!;
    if (species[i] !== EMPTY && d >= t0 && d < t0 + DAY) stats.died[species[i]! * CAUSES.length + cause[i]!]!++;
  }
}

/**
 * Step 2: the day's grids of who is where, how crowded each kind is, what its rivals for food leave it, and who
 * hunts it. Kinds compete as in Lotka and Volterra's equations: each feels the others in proportion to the share of
 * their own food they eat (numbers over capacity, at most all of it: a kind crowded past its food eats no more than
 * there is), times how much their diets overlap, times `COMPETE`; so each kind's numbers are measured against its own
 * capacity and no kind's size, appetite or breeding swamps another's.
 */
function grids(state: SimState, f: Fauna): void {
  const G = state.groups, cells = f.cells, grid = f.grid, cs = f.cs, crowd = f.crowd;
  grid.fill(0);
  for (let g = 0; g < f.groupAt.top; g++) if (G.species[g] !== EMPTY) grid[G.species[g]! * cells + f.cellOf[g]!] += f.equiv[g]!;
  const occ = f.occupied, occN = f.occupiedN;
  for (let o = 0; o < SPECIES_COUNT; o++) {
    occN[o] = 0;
    if (!grazes(o)) continue;
    buildSat(grid, o * cells, f.own, o * f.sat, cs);
    for (let c = 0; c < cells; c++) {
      const n = grid[o * cells + c]!;
      if (n > 0) { crowd[o * cells + c] = Math.min(1, (9 * n) / Math.max(1e-3, f.nearG[o * cells + c]! * f.sG + f.nearB[o * cells + c]! * f.sB)); occ[o * cells + occN[o]!++] = c; }
    }
  }
  const tmp = f.tmp;
  for (let s = 0; s < SPECIES_COUNT; s++) {
    tmp.fill(0);
    if (grazes(s)) {
      for (let o = 0; o < SPECIES_COUNT; o++) {
        const w = o === s || !grazes(o) ? 0 : COMPETE * OVERLAP[s * SPECIES_COUNT + o]!;
        if (!(w > 0)) continue;
        for (let q = o * cells, e = q + occN[o]!; q < e; q++) tmp[occ[q]!] += w * crowd[o * cells + occ[q]!]!;
      }
      buildSat(tmp, 0, f.rivals, s * f.sat, cs);
      tmp.fill(0);
    }
    for (const h of HUNTERS_OF[s]!) {
      const like = PREY[h * SPECIES_COUNT + s]!;
      for (let c = 0; c < cells; c++) tmp[c] += like * grid[h * cells + c]!;
    }
    buildSat(tmp, 0, f.danger, s * f.sat, f.cs);
  }
}

/** Step 3: how well each group feeds today (GROUP `fed`); hunters eat from their store and catch small grazers. */
function feed(state: SimState, f: Fauna, fy: number, stats: FaunaStats): void {
  const m = f.m, G = m.groups, field = m.field, n = state.fieldSide, half = state.size / 2, cell = state.fieldCell;
  for (let g = 0; g < f.groupAt.top; g++) {
    const s = G.species[g]!;
    if (s === EMPTY) continue;
    const sp = SPECIES[s]!, c = f.cellOf[g]!;
    let fed = 0;
    if (inDen(sp, fy)) fed = 0.85;
    else {
      if (grazes(s)) {
        fed = Math.min(1, 1 / crowding(f, dayCell(f, s, c), 0));
      }
      const hunt = sp.hunting;
      if (hunt && sp.diet !== OMNIVORE) {
        const need = hunt.need * f.equiv[g]!, eat = Math.min(G.food[g]!, need), meat = need > 0 ? eat / need : 1;
        G.food[g] = (G.food[g]! - eat) * KEEPS;
        const gd = grazersIn(f, field.grazers, c);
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
  const m = f.m, A = m.animals, G = m.groups, life = f.life, year = Math.floor(y), N = f.animalAt.top;
  const species = A.species, diesAt = A.diesAt, born = A.born, group = A.group, condition = A.condition, hazard = A.hazard, fate = A.fate;
  const fed = G.fed, settled = G.settled;
  for (let i = 0; i < N; i++) {
    const s = species[i]!;
    if (s === EMPTY || diesAt[i]! <= t0 || born[i]! >= t0) continue;
    const sp = SPECIES[s]!, g = group[i]!, age = (t0 - born[i]!) / YEAR;
    const c = condition[i]! + (fed[g]! - condition[i]!) * CONDITION;
    condition[i] = c;
    // Deaths: mishap and illness (more in the first year), old age past 70 % of the kind's span, hunger below WELL_FED.
    const roving = sp.territory > 0 && !settled[g];
    const mishap = sp.mortality + (age < 1 ? sp.young : 0) + (roving && age >= 1 ? ROVING : 0);
    const o = age / sp.lifespan - 0.7, old = o > 0 ? (3 * o * o) / 0.09 : 0;
    const w = (WELL_FED - c) / WELL_FED, hunger = w > 0 ? STARVE * w * w : 0;
    const total = mishap + old + hunger, h = hazard[i]! + total / 365;
    hazard[i] = h;
    if (h >= fate[i]!) {
      const u = streamRandom(life, i, day, 0) * total;
      diesAt[i] = t0 + streamRandom(life, i, day, 1) * DAY;
      A.cause[i] = u < mishap ? MISHAP : u < mishap + old ? OLD_AGE : HUNGER;
    }
    // Births: a mature female's day in her kind's season (drawn once a year), if she is fed well enough.
    if (A.sex[i] !== FEMALE || age < sp.maturity || y - A.lastBirth[i]! < sp.interval - 0.5) continue;
    if ((((fy - sp.birth + 0.025 + 1 / 365) % 1) + 1) % 1 > 0.05 + 2 / 365) continue; // not her kind's season
    const ownDay = sp.birth - 0.025 + 0.05 * streamRandom(life, i, year, 7);
    if ((((ownDay - fy) % 1) + 1) % 1 >= 1 / 365) continue;
    if (sp.breeders > 0 ? f.breeder[g] !== i || !f.hasMale[g] : f.males[s] === 0) continue;
    if (roving) continue;
    if (streamRandom(life, i, day, 3) >= smoothstep(BREED[0], BREED[1], c)) continue;
    const bt = t0 + streamRandom(life, i, day, 5) * DAY;
    if (diesAt[i]! < bt) continue;
    const young = Math.floor(sp.litter) + (streamRandom(life, i, day, 4) < sp.litter - Math.floor(sp.litter) ? 1 : 0);
    for (let k = 0; k < young; k++) newAnimal(state, f, s, g, streamRandom(life, i, day, 10 + k) < 0.5 ? FEMALE : MALE, bt, c);
    A.lastBirth[i] = y;
    stats.births[s]! += young;
  }
}

/**
 * Step 5: herds too big split, too small join a neighbour; the grown young of solitary kinds and packs leave (a lone
 * wolf finds a mate).
 */
function social(state: SimState, f: Fauna, day: number, t0: number): void {
  const m = f.m, A = m.animals, G = m.groups, herd = f.herd;
  const GN = f.groupAt.top;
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
        if (sp.breeders > 0 && (i === f.breeder[g] || streamRandom(herd, i, day, 500) >= 1 / 200)) continue;
        const h = newGroup(state, f, s, G.x1[g]!, G.z1[g]!, t0);
        f.wander[h] = 1;
        A.group[i] = h;
        f.count[h] = 1; G.count[h] = 1;
      }
    } else if (n > sp.group[2]) {
      // Too big: every second member goes with a new herd.
      const h = newGroup(state, f, s, G.x1[g]!, G.z1[g]!, t0);
      for (let q = a + 1; q < b; q += 2) A.group[f.members[q]!] = h;
      f.count[h] = Math.floor(n / 2); G.count[h] = f.count[h]!;
    }
    // Too small: join the nearest of its kind within reach that has room (a lone wolf: a mate of the other sex).
    const lone = sp.breeders > 0 && n === 1;
    if (!lone && (sp.disperse > 0 || n >= sp.group[0])) continue;
    const reach = lone ? MATE : JOIN, x = G.x1[g]!, z = G.z1[g]!;
    let best = NONE, bestD = reach * reach;
    const n0 = groupsNear(state, f, x, z, reach);
    for (let q = 0; q < n0; q++) {
      const h = f.pickG[q]!;
      if (h === g || G.species[h] !== s || f.count[h] === 0 || G.founded[h] === t0) continue;
      if (lone ? f.count[h] !== 1 || A.sex[f.members[f.start[h]!]!] === A.sex[f.members[a]!] : f.count[h]! + n > sp.group[2]) continue;
      const d = (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2;
      if (d < bestD || (d === bestD && h < best)) { bestD = d; best = h; }
    }
    if (best === NONE) continue;
    G.settled[best] = 0;
    for (let q = a; q < b; q++) A.group[f.members[q]!] = best;
    f.count[best]! += n; G.count[best] = f.count[best]!;
    f.count[g] = 0;
  }
}

/**
 * The groups whose middle was, at the day's start, in a coarse cell within `r` metres of (x, z): into `pickG`, how
 * many returned.
 */
function groupsNear(state: SimState, f: Fauna, x: number, z: number, r: number): number {
  const cs = f.cs, h = state.size / 2, d = Math.ceil(r / COARSE), out = f.pickG;
  const ci = clamp(Math.floor((x + h) / COARSE), 0, cs - 1), cj = clamp(Math.floor((z + h) / COARSE), 0, cs - 1);
  let n = 0;
  for (let j = Math.max(0, cj - d); j <= Math.min(cs - 1, cj + d); j++) {
    for (let i = Math.max(0, ci - d); i <= Math.min(cs - 1, ci + d); i++) {
      const c = j * cs + i;
      for (let q = f.cellStart[c]!; q < f.cellStart[c + 1]!; q++) out[n++] = f.inCell[q]!;
    }
  }
  return n;
}

/** Whether a settled group of kind `s` other than `g` holds ground within its kind's territory of (x, z). */
function held(state: SimState, f: Fauna, s: number, g: number, x: number, z: number): boolean {
  const G = state.groups, r = SPECIES[s]!.territory, n = groupsNear(state, f, x, z, r);
  for (let q = 0; q < n; q++) {
    const h = f.pickG[q]!;
    if (h !== g && G.species[h] === s && G.settled[h] && f.count[h]! > 0 && (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2 < r * r) return true;
  }
  return false;
}

// --- Plans ----------------------------------------------------------------------------------------------------------

const CANDIDATES = 9;

/** Which pass of the plans a kind's groups plan in: plant-eaters, then hunters (to where the herds will be), then scavengers (to the kills). */
const PASS = SPECIES.map((sp) => (sp.scavenges ? 2 : sp.diet === HERBIVORE ? 0 : 1));

/** Step 7: every group plans its day: herbivores first, then hunters, then the scavengers. */
function plan(state: SimState, f: Fauna, day: number, t0: number, fy: number, stats: FaunaStats): void {
  const G = f.m.groups, top = f.groupAt.top;
  f.kills = 0;
  for (let pass = 0; pass < 3; pass++) {
    for (let g = 0; g < top; g++) {
      const s = G.species[g]!;
      if (s === EMPTY || f.count[g] === 0 || PASS[s] !== pass) continue;
      G.prey[g] = NONE; G.victim[g] = NONE; G.attackAt[g] = -Infinity; G.kill[g] = 0;
      const sp = SPECIES[s]!;
      if (inDen(sp, fy)) { standStill(G, g, t0, P_DEN); continue; }
      // A territorial group settles where the ground is free (a pack needs two); until then it wanders.
      if (sp.territory > 0) {
        if (sp.breeders > 0 && f.count[g]! < 2) G.settled[g] = 0;
        else if (!G.settled[g] && !f.wander[g] && !held(state, f, s, g, G.x1[g]!, G.z1[g]!)) G.settled[g] = 1;
        if (!G.settled[g]) f.wander[g] = 1;
      }
      if (f.wander[g]) { wander(state, f, g, day, t0); continue; }
      if (sp.scavenges && scavenge(state, f, g, day, t0)) continue;
      if (sp.hunting && (sp.diet !== OMNIVORE || huntsToday(f, g, day, fy))) {
        if (hunter(state, f, g, day, t0, stats)) continue;
        if (sp.diet !== OMNIVORE) continue;
      }
      forage(state, f, g, day, t0);
    }
  }
}

/** A bear hunts in the calving season, now and then (the young are easy). */
function huntsToday(f: Fauna, g: number, day: number, fy: number): boolean {
  return fy >= 0.36 && fy < 0.55 && streamRandom(f.herd, g, day, 40) < 0.15;
}

function standStill(G: Groups, g: number, t0: number, purpose: number): void {
  setLeg(G, g, G.x1[g]!, G.z1[g]!, t0, G.x1[g]!, G.z1[g]!, t0);
  G.purpose[g] = purpose; G.whyMoved[g] = 0;
}

/** When a kind sets off for the day's place, hours after midnight. */
function departHour(sp: Species): number {
  return sp.activity === CREPUSCULAR ? 5 : sp.activity === NOCTURNAL ? 20.5 : 8;
}

/** Sets the group's leg for the day: leaving at `depart` from its middle, walking (a bird: flying) to (x, z). */
function go(G: Groups, g: number, x: number, z: number, depart: number, walk: number): void {
  const x0 = G.x1[g]!, z0 = G.z1[g]!, d = Math.sqrt((x - x0) * (x - x0) + (z - z0) * (z - z0));
  const sp = SPECIES[G.species[g]!]!, speed = sp.flies ? sp.run : walk;
  setLeg(G, g, x0, z0, depart, x, z, depart + d / speed);
  G.whyMoved[g] = d;
}

/**
 * A spot in coarse cell `c` for kind `s`: the best for it of `tries` land hectares drawn there (any one, for a
 * hunter), somewhere in that hectare. Draws numbers `n0` to `n0 + 5` of (salted, a, b).
 */
function spotIn(state: SimState, f: Fauna, s: number, c: number, salted: number, a: number, b: number, n0: number, out: number[], tries = 4): boolean {
  const lo = f.landStart[c]!, n = f.landStart[c + 1]! - lo;
  if (n === 0) return false;
  let best = lo + Math.floor(streamRandom(salted, a, b, n0) * n);
  if (grazes(s)) {
    let bestV = suit(f, state.field, s, best);
    for (let q = 1; q < tries; q++) {
      const at = lo + Math.floor(streamRandom(salted, a, b, n0 + q) * n), v = suit(f, state.field, s, at);
      if (v > bestV) { bestV = v; best = at; }
    }
  }
  const k = f.land[best]!, fs = state.fieldSide, i = k % fs, j = (k - i) / fs, h = state.size / 2, cell = state.fieldCell;
  out[0] = -h + (i + 0.2 + 0.6 * streamRandom(salted, a, b, n0 + 4)) * cell;
  out[1] = -h + (j + 0.2 + 0.6 * streamRandom(salted, a, b, n0 + 5)) * cell;
  return true;
}

/** The candidate cells of a plan: where it is, its four neighbours, and four drawn within `reach` (numbers `n0` to `n0 + 7`). */
function candidates(f: Fauna, c0: number, reach: number, salted: number, a: number, b: number, n0: number, out: Int32Array): number {
  const cs = f.cs, ci = c0 % cs, cj = (c0 - ci) / cs;
  let n = 0;
  out[n++] = c0;
  if (ci > 0) out[n++] = c0 - 1;
  if (ci < cs - 1) out[n++] = c0 + 1;
  if (cj > 0) out[n++] = c0 - cs;
  if (cj < cs - 1) out[n++] = c0 + cs;
  for (let q = 0; q < 4; q++) {
    const i = ci + Math.round((2 * streamRandom(salted, a, b, n0 + q) - 1) * reach), j = cj + Math.round((2 * streamRandom(salted, a, b, n0 + 4 + q) - 1) * reach);
    if (i >= 0 && j >= 0 && i < cs && j < cs) out[n++] = j * cs + i;
  }
  return n;
}

const cand = new Int32Array(CANDIDATES), spot = [0, 0], pos = [0, 0];

/*
 * A group's numbers of the day (streamRandom(herd, group, day, n)), by plan: forage 0–5 (spot), 20–27 (candidates),
 * 50–58 (choice), 60 (start); a bear's hunting day 40; wander 70–85, 90–95, 110; hunter 100–115, 120–127, 160–168;
 * small game 150–159, 170–177, 190–198; scavenge 400. An animal's (streamRandom(herd, animal, day, n)): 300, 500.
 */

/** A herd looks round for better ground every this many days, and after an attack. */
const LOOK = 4;

/**
 * A plant-eater's day: the cell near it with the best food for the fewest mouths and the fewest hunters. Between the
 * days it looks round (`LOOK`), it grazes on where it is: its plan of the day it looked stands. A new group (at the
 * start, split off, come over the neck) looks round on its first day.
 */
function forage(state: SimState, f: Fauna, g: number, day: number, t0: number): void {
  const G = f.m.groups, s = G.species[g]!, sp = SPECIES[s]!, herd = f.herd;
  const alarmed = t0 - G.alarmAt[g]! < 4 * DAY ? cellAt(state, f, G.alarmX[g]!, G.alarmZ[g]!) : -1;
  if (alarmed < 0 && (g + day) % LOOK !== 0 && G.t1[g]! > t0 - LOOK * DAY && G.founded[g]! < t0) return;
  const c0 = f.cellOf[g]!, cs = f.cs, x = G.x1[g]!, z = G.z1[g]!, half = state.size / 2;
  const k0 = dayCell(f, s, c0), food0 = f.dCap[k0]! > 0 ? Math.min(1.5, 1 / crowding(f, k0, 0)) : 0;
  const n = candidates(f, c0, moveR(sp), herd, g, day, 20, cand);
  let best = c0, bestScore = -1, bestFood = 0, bestSafe = 1, safeHere = 1;
  for (let q = 0; q < n; q++) {
    const c = cand[q]!, k = dayCell(f, s, c);
    if (f.dCap[k]! <= 0) continue;
    const food = c === c0 ? food0 : Math.min(1.5, 1 / crowding(f, k, f.equiv[g]!));
    let safe = f.dSafe[k]!;
    if (c === alarmed) safe *= 0.3;
    if (c === c0) safeHere = safe;
    const dx = (c % cs + 0.5) * COARSE - half - x, dz = (Math.floor(c / cs) + 0.5) * COARSE - half - z, d = Math.sqrt(dx * dx + dz * dz);
    const score = food * safe * Math.exp(-d / (2 * sp.roam)) * (c === c0 ? 1.1 : 1) * (0.9 + 0.2 * streamRandom(herd, g, day, 50 + q));
    if (score > bestScore) { bestScore = score; best = c; bestFood = food; bestSafe = safe; }
  }
  if (!spotIn(state, f, s, best, herd, g, day, 0, spot)) { standStill(G, g, t0, P_STAY); return; }
  go(G, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + 1.5 * streamRandom(herd, g, day, 60)) * HOUR, sp.walk);
  G.purpose[g] = best === c0 ? (bestFood >= 1 ? P_STAY : P_FOOD) : bestSafe > safeHere + 0.1 ? P_SAFE : P_FOOD;
  G.whyFood[g] = bestFood; G.whySafe[g] = bestSafe;
}

/** A new group off to new ground: a cell 3–6 km away where its kind can live. */
function wander(state: SimState, f: Fauna, g: number, day: number, t0: number): void {
  const G = f.m.groups, s = G.species[g]!, sp = SPECIES[s]!, herd = f.herd;
  const c0 = f.cellOf[g]! >= 0 ? f.cellOf[g]! : cellAt(state, f, G.x1[g]!, G.z1[g]!), cs = f.cs, ci = c0 % cs, cj = (c0 - ci) / cs;
  f.wander[g] = 0;
  for (let tries = 0; tries < 8; tries++) {
    const ang = 2 * Math.PI * streamRandom(herd, g, day, 70 + 2 * tries), dist = 3 + 3 * streamRandom(herd, g, day, 71 + 2 * tries);
    const i = Math.round(ci + dist * Math.cos(ang)), j = Math.round(cj + dist * Math.sin(ang));
    if (i < 0 || j < 0 || i >= cs || j >= cs) continue;
    const c = j * cs + i;
    if (grazes(s) && capacity(f, s, c, 0, 0.5) <= 0) continue;
    if (!spotIn(state, f, s, c, herd, g, day, 90, spot)) continue;
    go(G, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + streamRandom(herd, g, day, 110)) * HOUR, sp.walk);
    G.purpose[g] = P_WANDER; G.whyFood[g] = 0; G.whySafe[g] = 1;
    return;
  }
  standStill(G, g, t0, P_WANDER);
}

/** How easy prey it is: the young, the old and the thin are easier. */
const vul = (sp: Species, age: number, c: number): number =>
  1 + (age < 1 ? 1.5 : 0) + (age > 0.75 * sp.lifespan ? 1 : 0) + (c < 0.7 ? (1.5 * (0.7 - c)) / 0.7 : 0);

/** The meat on an animal, kg (the young carry less). */
function edible(sp: Species, age: number): number {
  return EDIBLE * sp.mass * Math.min(1, 0.15 + (0.85 * age) / sp.maturity);
}

/**
 * A hunter's day. Fed for tomorrow too: it stays by its kill. Otherwise it hunts: whether it finds prey today depends
 * on how thick its prey is within reach; if it does, it comes across a few herds (drawn among those in reach, so a
 * kind of few herds is met seldom) and goes after the one worth most (how much it likes the kind, the odds, the meat,
 * the distance). It walks to where that herd will be and attacks at its hour; the one it singles out, and whether that
 * one gets away, are drawn now. Returns false when it is a bear's day off.
 */
function hunter(state: SimState, f: Fauna, g: number, day: number, t0: number, stats: FaunaStats): boolean {
  const m = f.m, G = m.groups, A = m.animals, s = G.species[g]!, sp = SPECIES[s]!, hunt = sp.hunting!, herd = f.herd;
  const c0 = f.cellOf[g]!, cs = f.cs, x = G.x1[g]!, z = G.z1[g]!, need = hunt.need * f.equiv[g]!;
  const omnivore = sp.diet === OMNIVORE;
  if (!omnivore && G.food[g]! >= 2 * need) {
    // Fed for tomorrow too: it stays by its kill.
    standStill(G, g, t0, P_FEED);
    return true;
  }
  // How thick its prey is within reach: prey thin on the ground is seldom met (the chance of meeting it today is its
  // density over the density and its half). A hunter of small game goes after bigger prey only on the days the small
  // game left it hungry.
  const reach = Math.ceil(hunt.radius / COARSE), ci = c0 % cs, cj = (c0 - ci) / cs;
  const i0 = Math.max(0, ci - reach), i1 = Math.min(cs - 1, ci + reach), j0 = Math.max(0, cj - reach), j1 = Math.min(cs - 1, cj + reach);
  const u = streamRandom(herd, g, day, 112), most = hunt.grazers >= 0.5 ? 0.1 * (1 - G.fed[g]!) : 1;
  let find = 0;
  if (u < most) {
    let prey = 0, land = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = j * cs + i;
        land += f.landStart[c + 1]! - f.landStart[c]!;
        for (const ps of PREY_OF[s]!) prey += PREY[s * SPECIES_COUNT + ps]! * f.grid[ps * f.cells + c]!;
      }
    }
    const density = prey / Math.max(1, land / 100);
    find = density / (density + FIND_HALF);
  }
  // A pack hunts better than a lone wolf.
  const success = hunt.success * (sp.breeders > 0 ? Math.min(1, 0.45 + 0.12 * f.equiv[g]!) : 1);
  let best = NONE;
  if (u < find * most) {
    let n = 0;
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const c = j * cs + i;
        for (let q = f.cellStart[c]!; q < f.cellStart[c + 1]!; q++) {
          const h = f.inCell[q]!, ps = G.species[h]!;
          if (ps === EMPTY || f.count[h] === 0) continue;
          const like = PREY[s * SPECIES_COUNT + ps]!;
          if (like <= 0 || (omnivore && f.young[h]! <= 0)) continue;
          const dx = G.x1[h]! - x, dz = G.z1[h]! - z, d2 = dx * dx + dz * dz;
          if (d2 > hunt.radius * hunt.radius) continue;
          const d = Math.sqrt(d2);
          const pp = SPECIES[ps]!, odds = Math.min(0.9, ((success * (1 - pp.wary)) / 0.2) * (1 + 1.5 * f.young[h]!));
          const v = (like * odds * Math.min(EDIBLE * pp.mass, 3 * need) * Math.pow(f.count[h]!, 0.25)) / (1 + d / hunt.radius);
          if (!(v > 0)) continue;
          f.pickG[n] = h; f.pickV[n] = v; n++;
        }
      }
    }
    // The herds it comes across today: `MEETS` drawn among those in reach (a kind of few herds is met seldom); it
    // goes after the one worth most.
    let bestV = 0;
    for (let k = 0; k < MEETS && n > 0; k++) {
      const q = Math.floor(streamRandom(herd, g, day, 113 + k) * n);
      if (f.pickV[q]! > bestV) { bestV = f.pickV[q]!; best = f.pickG[q]!; }
    }
  }
  if (best === NONE) {
    if (omnivore) return false;
    if (hunt.grazers >= 0.5) return smallGame(state, f, g, day, t0);
    // None met: off towards where its prey is thicker.
    const n = candidates(f, c0, moveR(sp), herd, g, day, 120, cand);
    let bc = c0, bs = -1;
    for (let q = 0; q < n; q++) {
      const c = cand[q]!;
      let p = 0;
      for (const ps of PREY_OF[s]!) p += PREY[s * SPECIES_COUNT + ps]! * f.grid[ps * f.cells + c]!;
      const v = (p + 0.01) * (0.8 + 0.4 * streamRandom(herd, g, day, 160 + q));
      if (v > bs && f.landStart[c + 1]! > f.landStart[c]!) { bs = v; bc = c; }
    }
    if (spotIn(state, f, s, bc, herd, g, day, 100, spot)) go(G, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + streamRandom(herd, g, day, 108)) * HOUR, sp.walk);
    else standStill(G, g, t0, P_SEEK);
    G.purpose[g] = P_SEEK; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
    return true;
  }
  // The attack: at its hour, where the herd will be then; it walks there to arrive ten minutes before.
  const hour = sp.activity === NOCTURNAL ? 21.5 : sp.activity === DIURNAL ? 14 : 19;
  let attackAt = t0 + (hour + 1.5 * streamRandom(herd, g, day, 109)) * HOUR;
  positionAt(G, best, attackAt, pos);
  const travel = Math.hypot(pos[0]! - x, pos[1]! - z) / sp.walk;
  let depart = attackAt - 600 - travel;
  if (depart < t0 + 600) { depart = t0 + 600; attackAt = depart + travel + 600; positionAt(G, best, attackAt, pos); }
  if (attackAt > t0 + DAY - 900) {
    go(G, g, pos[0]!, pos[1]!, depart, sp.walk);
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
  go(G, g, pos[0]!, pos[1]!, depart, sp.walk);
  G.purpose[g] = P_HUNT; G.prey[g] = best; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  if (victim === NONE) return true;
  const ps = A.species[victim]!, pp = SPECIES[ps]!;
  const odds = Math.min(0.9, ((success * (1 - pp.wary)) / 0.2) * weak);
  G.victim[g] = victim; G.attackAt[g] = attackAt;
  G.alarmAt[best] = attackAt; G.alarmX[best] = pos[0]!; G.alarmZ[best] = pos[1]!; G.hunter[best] = g;
  if (streamRandom(herd, g, day, 110) < odds) {
    G.kill[g] = 1;
    A.diesAt[victim] = attackAt + 20 + 60 * streamRandom(herd, g, day, 111);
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
  const G = f.m.groups, A = state.animals, x = G.x1[g]!, z = G.z1[g]!;
  let best = NONE, bestD = SCAVENGE * SCAVENGE;
  for (let q = 0; q < f.kills; q++) {
    const h = f.killed[q]!;
    const d = (G.x1[h]! - x) ** 2 + (G.z1[h]! - z) ** 2;
    if (d < bestD) { bestD = d; best = h; }
  }
  if (best === NONE) return false;
  const v = G.victim[best]!, at = A.diesAt[v]!;
  positionAt(G, best, at, pos);
  const sp = SPECIES[G.species[g]!]!, r = streamRandom(f.herd, g, day, 400);
  go(G, g, pos[0]! + 20 + 30 * r, pos[1]! - 15, at + 900 + 1_800 * r, sp.walk);
  if (G.t1[g]! > t0 + DAY) standStill(G, g, t0, P_SCAVENGE);
  G.purpose[g] = P_SCAVENGE; G.prey[g] = best; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  return true;
}

/** A fox's day (and any hunter of the small grazers only): to the cell near with the most of them for the fewest foxes (when it looks round). */
function smallGame(state: SimState, f: Fauna, g: number, day: number, t0: number): boolean {
  const G = f.m.groups, s = G.species[g]!, sp = SPECIES[s]!, herd = f.herd, c0 = f.cellOf[g]!;
  // Fed, it hunts on where it is and looks round every other day.
  if (G.fed[g]! >= 0.8 && (g + day) % 2 !== 0 && G.t1[g]! > t0 - 2 * DAY) { G.purpose[g] = P_SEEK; return true; }
  const n = candidates(f, c0, 1, herd, g, day, 170, cand);
  let best = c0, bs = -1;
  for (let q = 0; q < n; q++) {
    const c = cand[q]!;
    if (f.landStart[c + 1] === f.landStart[c]) continue;
    const gd = grazersIn(f, state.field.grazers, c), rivals = f.grid[s * f.cells + c]! - (c === c0 ? f.equiv[g]! : 0);
    const v = (gd / (1 + rivals)) * (c === c0 ? 1.1 : 1) * (0.85 + 0.3 * streamRandom(herd, g, day, 190 + q));
    if (v > bs) { bs = v; best = c; }
  }
  if (spotIn(state, f, s, best, herd, g, day, 150, spot)) go(G, g, spot[0]!, spot[1]!, t0 + (departHour(sp) + streamRandom(herd, g, day, 159)) * HOUR, sp.walk);
  else standStill(G, g, t0, P_SEEK);
  G.purpose[g] = P_SEEK; G.whyFood[g] = G.fed[g]!; G.whySafe[g] = 1;
  return true;
}

// --- Wanderers, the fields ------------------------------------------------------------------------------------------

/** Step 6: when a kind is nearly gone and the neck is open, a few of it come over now and then. */
function arrivals(state: SimState, f: Fauna, day: number, t0: number, fy: number, stats: FaunaStats): void {
  if (fy < NECK_OPEN[0] || fy >= NECK_OPEN[1]) return;
  const herd = f.herd, [ex, ez] = state.shared.entry;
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
    stats.arrived[s]! += n;
  }
}

/** Step 8: what the plant-eaters eat today comes off the fields round where they spend it (3 x 3 hectares). */
function graze(state: SimState, f: Fauna, fy: number): void {
  const m = f.m, G = m.groups, field = m.field, n = state.fieldSide, half = state.size / 2, cell = state.fieldCell;
  const season = forageSeason(fy);
  for (let g = 0; g < f.groupAt.top; g++) {
    const s = G.species[g]!;
    if (s === EMPTY || !grazes(s) || G.purpose[g] === P_DEN || f.count[g] === 0) continue;
    const sp = SPECIES[s]!, eat = (f.equiv[g]! * sp.intake * G.fed[g]!) / 9 / 1_000;
    const ground = sp.forage[GRASS]! + sp.forage[HEATH]!, trees = 1 - ground;
    const i = clamp(Math.floor((G.x1[g]! + half) / cell), 1, n - 2), j = clamp(Math.floor((G.z1[g]! + half) / cell), 1, n - 2);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const k = (j + dj) * n + i + di;
      if (!field.land[k]) continue;
      const standing = standingAt(field.cover, k, season);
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
  const f = faunaOf(state), herd = f.herd;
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
    for (let placed = 0; placed < target && sum > 0;) {
      const u = rand() * sum;
      let lo = 0, hi = f.cells - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (weights[mid]! > u) hi = mid; else lo = mid + 1; }
      if (!spotIn(state, f, s, lo, herd, -101, draw++, 0, spot)) continue;
      // Territorial kinds start each on ground of its own (and fewer, if the land has no more room).
      if (sp.territory > 0 && heldAtStart(state, s, spot[0]!, spot[1]!)) { if (++crowded > 200) break; continue; }
      const g = newGroup(state, f, s, spot[0]!, spot[1]!, 0);
      f.m.groups.purpose[g] = P_STAY;
      f.m.groups.settled[g] = sp.territory > 0 ? 1 : 0;
      const size = sp.group[1] <= 1 ? 1 : clamp(Math.round(sp.group[1] * (0.6 + 0.8 * rand())), Math.max(1, sp.group[0]), sp.group[2]);
      for (let k = 0; k < size; k++) {
        // The first two of a group are grown (a breeding pair in a pack); the rest of every age, the young most.
        const adult = k < 2 || sp.group[1] <= 1;
        const age = adult ? sp.maturity + (0.5 * sp.lifespan - sp.maturity) * rand() : Math.min(0.95 * sp.lifespan, -Math.log(1 - 0.95 * rand()) * (sp.lifespan / 4));
        const sex = size > 1 && k < 2 ? (k === 0 ? FEMALE : MALE) : rand() < 0.5 ? FEMALE : MALE;
        const i = newAnimal(state, f, s, g, sex, -age * YEAR - rand() * DAY, 0.8);
        if (rand() < 0.5) f.m.animals.lastBirth[i] = yearsAt(0) - 1;
      }
      if (sp.hunting && sp.diet !== OMNIVORE) f.m.groups.food[g] = sp.hunting.need * size;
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
  const f = faunaOf(state), m = f.m, A = m.animals, B = m.bodies, G = m.groups, day = Math.floor(t / DAY), seed = saltedSeed(state.seed, SALT.body);
  for (let i = 0; i < f.animalAt.top; i++) {
    if (A.species[i] === EMPTY || (onlyNew && B.mode[i] !== UNPLACED)) continue;
    const g = A.group[i]!, sp = SPECIES[A.species[i]!]!;
    const a = 2 * Math.PI * streamRandom(seed, i, day, 0), r = sp.spread * Math.sqrt(streamRandom(seed, i, day, 1));
    const dx = r * Math.cos(a), dz = r * Math.sin(a);
    setLeg(B, i, G.x0[g]! + dx, G.z0[g]! + dz, G.t0[g]!, G.x1[g]! + dx, G.z1[g]! + dz, G.t1[g]!);
    if (A.diesAt[i]! <= t) { B.mode[i] = DEAD; B.due[i] = Infinity; continue; }
    B.mode[i] = movingAt(G, g, t) ? WALKING : RESTING;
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
    if (!aliveAt(A, i, t)) continue;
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
