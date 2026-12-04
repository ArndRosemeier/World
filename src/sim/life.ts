/**
 * What the world systems of living things share (the animals, fauna.ts; the people, people.ts): slots in a table that
 * are taken and freed, a life begun (its death's threshold drawn at birth), a day of a life (its condition, the risks
 * of old age and hunger, a death if its threshold is passed), and the coarse grid of square kilometres they count on.
 */
import { smoothstep } from '@futuremagic/core';
import { UNPLACED, type Lives } from './bodies';
import { streamRandom } from './random';
import { EMPTY, positionAt, type Legs, type SimState } from './state';
import { DAY } from './time';

export const FEMALE = 0, MALE = 1;

/** Whether life `i` (its kind in `kind`: species, people) is alive at `t`: in a used slot, born, not yet dead. */
export function aliveAt(kind: ArrayLike<number>, L: { readonly born: ArrayLike<number>; readonly diesAt: ArrayLike<number> }, i: number, t: number): boolean {
  return kind[i] !== EMPTY && L.born[i]! <= t && L.diesAt[i]! > t;
}

/** Calls `f(i)` for each life of a table alive at `t` (its kind in `kind`, slots below `top`), `pos` holding where it is then. */
function eachAlive(kind: ArrayLike<number>, L: Pick<Lives, 'born' | 'diesAt'>, top: number, legs: Legs, t: number, pos: Float64Array, f: (i: number) => void): void {
  for (let i = 0; i < top; i++) {
    if (!aliveAt(kind, L, i, t)) continue;
    positionAt(legs, i, t, pos);
    f(i);
  }
}

/** Calls `f(i)` for each animal alive at `t`, with `pos` holding where it is then ([x, z]). The one walk over the living animals. */
export function eachAnimal(st: SimState, t: number, pos: Float64Array, f: (i: number) => void): void {
  eachAlive(st.animals.species, st.animals, st.animalSlots, st.bodies, t, pos, f);
}

/** Calls `f(i)` for each person alive at `t`, with `pos` holding where they are then ([x, z]). The one walk over the living people. */
export function eachPerson(st: SimState, t: number, pos: Float64Array, f: (i: number) => void): void {
  eachAlive(st.persons.people, st.persons, st.clock.folkTop[0]!, st.folk, t, pos, f);
}

/** How fast condition follows feeding: a day's share (about three weeks to settle). */
export const CONDITION = 1 - Math.exp(-1 / 20);

/** The columns of a life that animals and persons share (state.ts ANIMAL, PERSON), writable. */
export interface LifeColumns {
  sex: Uint8Array; cause: Uint8Array; born: Float64Array; diesAt: Float64Array; condition: Float32Array; lastBirth: Float32Array;
  fate: Float64Array; hazard: Float64Array;
}

/**
 * Where a system's new lives go (the animals', fauna.ts; the people's, people.ts): their lives' columns `L`, their kind
 * (species, people; EMPTY for a free slot) and group (herd, band) columns, their bodies' modes, the groups' counts (the
 * cache's and the state's), the slots and the stream their deaths are drawn from.
 */
export interface Brood {
  readonly L: LifeColumns;
  readonly kind: Uint8Array; readonly group: Int32Array; readonly mode: Uint8Array;
  readonly count: Int32Array; readonly groupCount: Uint16Array;
  readonly at: Slots; readonly slots: number; readonly what: string; readonly life: number;
}

/**
 * A new life of `kind` in group `g`, born at `born`, of `sex`, in `condition`: a free slot taken, its death's threshold
 * drawn (`fateAt`), its body not yet placed (bodies.ts `placeWithGroups`), its group one more. Returns its slot.
 */
export function newLife(b: Brood, kind: number, g: number, sex: number, born: number, condition: number): number {
  const L = b.L, i = takeSlot(b.kind, null, b.at, b.slots, b.what);
  b.kind[i] = kind; b.group[i] = g;
  L.sex[i] = sex; L.cause[i] = 0; L.born[i] = born; L.diesAt[i] = Infinity; L.condition[i] = condition; L.lastBirth[i] = -1_000;
  L.fate[i] = fateAt(b.life, i, born); L.hazard[i] = 0;
  b.mode[i] = UNPLACED;
  b.groupCount[g] = ++b.count[g]!;
  return i;
}

/** Life `i`'s condition after a day fed `fed` (0..1 of its need), stored and returned. */
export function feedCondition(L: LifeColumns, i: number, fed: number): number {
  const c = L.condition[i]! + (fed - L.condition[i]!) * CONDITION;
  L.condition[i] = c;
  return c;
}

/** Deaths a year of old age at `age` of a kind (or people) that lives `lifespan`: none before 70 % of it, then fast. */
export function oldAge(age: number, lifespan: number): number {
  const o = age / lifespan - 0.7;
  return o > 0 ? (3 * o * o) / 0.09 : 0;
}

/** Deaths a year of hunger at condition `c`: `starve` at 0, none from `wellFed` up. */
export function hungerOf(c: number, wellFed: number, starve: number): number {
  const w = (wellFed - c) / wellFed;
  return w > 0 ? starve * w * w : 0;
}

/**
 * A day of risk for life `i`: `total` deaths a year are run on its hazard; if that passes its threshold it dies within
 * day `day` (starting `t0`), and the day's draw over the risks (in [0, total)) is returned to name the cause. Else -1.
 */
export function riskDay(L: LifeColumns, i: number, total: number, life: number, day: number, t0: number): number {
  const h = L.hazard[i]! + total / 365;
  L.hazard[i] = h;
  if (h < L.fate[i]!) return -1;
  L.diesAt[i] = t0 + streamRandom(life, i, day, 1) * DAY;
  return streamRandom(life, i, day, 0) * total;
}

/** Condition below which no young are born, and from which they come at full chance (`birthAt`). */
const BREED: readonly [number, number] = [0.45, 0.85];

/**
 * Whether mother `i`, in condition `c`, gives birth on day `day` (starting `t0`): at full condition one day in `odds`
 * (fed less, less often). Returns the birth's time within the day, or -1 (none today, or she dies first).
 */
export function birthAt(L: LifeColumns, i: number, c: number, odds: number, life: number, day: number, t0: number): number {
  if (streamRandom(life, i, day, 3) >= smoothstep(BREED[0], BREED[1], c) / odds) return -1;
  const bt = t0 + streamRandom(life, i, day, 5) * DAY;
  return L.diesAt[i]! < bt ? -1 : bt;
}

/** Numbers drawn one after another under a salted seed (genesis's placing of the living): the `n`-th is (a, n). */
export class Draws {
  /** Draws made: a caller may count its own draws of other uses here, so all go on one count. */
  n = 0;
  constructor(private readonly salted: number, private readonly a: number) {}
  next(): number {
    return streamRandom(this.salted, this.a, this.n++, 0);
  }
}

/** `n` zeros: a per-kind (or per-people) tally. */
export function zeros(n: number): number[] {
  return new Array<number>(n).fill(0);
}

/** The cell (of `cell` metres, `cs` a side, on a map `size` metres wide) holding the point (x, z), clamped to the map. */
export function cellAtPoint(size: number, cell: number, cs: number, x: number, z: number): number {
  const h = size / 2, i = Math.floor((x + h) / cell), j = Math.floor((z + h) / cell);
  return (j < 0 ? 0 : j >= cs ? cs - 1 : j) * cs + (i < 0 ? 0 : i >= cs ? cs - 1 : i);
}

/** How a kind (or people) that likes trees by `w` (−1..1) likes ground with trees `trees` (0..1): about 0..2. */
export function woodsLike(w: number, trees: number): number {
  return (w >= 0 ? 1 - w : 1) + w * trees;
}

/** A table's slots in use: the lowest that may be free (`next`), and one past the highest in use (`top`). */
export interface Slots { next: number; top: number }

/**
 * Takes the lowest free slot from the cursor on: its kind column EMPTY (and, for a group, no members counted today);
 * the cursor and the top of the slots in use move past it. Loud when none is left: a population ran away.
 */
export function takeSlot(kind: ArrayLike<number>, count: Int32Array | null, at: Slots, slots: number, what: string): number {
  for (let i = at.next; i < slots; i++) {
    if (kind[i] !== EMPTY || (count && count[i] !== 0)) continue;
    at.next = i + 1;
    if (i >= at.top) at.top = i + 1;
    return i;
  }
  throw new Error(`life: all ${slots} ${what} slots are taken (a population ran away: check its capacity)`);
}

/**
 * The threshold of a death, drawn at birth: an exponential draw (mean 1) that the risk run since birth (the summed
 * daily hazards, deaths a year over 365) must pass. So a day's death does not depend on how the days are run.
 */
export function fateAt(life: number, i: number, born: number): number {
  return -Math.log(1 - streamRandom(life, i, Math.floor(born / DAY), 99));
}

/** The coarse cell (of `cs` a side, `per` field cells a side) holding field cell `k` (of `n` a side). */
function coarseOfField(k: number, n: number, per: number, cs: number): number {
  const i = k % n, j = (k - i) / n;
  return Math.floor(j / per) * cs + Math.floor(i / per);
}

/**
 * The field cells (`n` a side) that `keeps`, by coarse cell (`cs` a side, `per` field cells a side): `land` holds them
 * cell by cell, coarse cell `c`'s from `start[c]` to `start[c + 1]`.
 */
export function cellsByCoarse(n: number, per: number, cs: number, keeps: (q: number) => boolean): { land: Int32Array; start: Int32Array } {
  const cells = cs * cs, start = new Int32Array(cells + 1);
  for (let q = 0; q < n * n; q++) if (keeps(q)) start[coarseOfField(q, n, per, cs) + 1]!++;
  for (let c = 0; c < cells; c++) start[c + 1]! += start[c]!;
  const land = new Int32Array(start[cells]!), fill = start.slice(0, cells);
  for (let q = 0; q < n * n; q++) if (keeps(q)) land[fill[coarseOfField(q, n, per, cs)]!++] = q;
  return { land, start };
}

/** A summed-area table (of (cs + 1)² at `so` in `out`) of the coarse grid at `go` in `grid` (cs² cells). */
export function buildSat(grid: Float64Array, go: number, out: Float64Array, so: number, cs: number): void {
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

/** The sum over the coarse cells within `r` of cell `c` (a square, clipped to the map), from a summed-area table. */
export function box(sat: Float64Array, so: number, cs: number, c: number, r: number): number {
  const ci = c % cs, cj = (c - ci) / cs, w = cs + 1;
  const i0 = ci - r < 0 ? 0 : ci - r, j0 = cj - r < 0 ? 0 : cj - r, i1 = ci + r + 1 > cs ? cs : ci + r + 1, j1 = cj + r + 1 > cs ? cs : cj + r + 1;
  return sat[so + j1 * w + i1]! - sat[so + j0 * w + i1]! - sat[so + j1 * w + i0]! + sat[so + j0 * w + i0]!;
}
