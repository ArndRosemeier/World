/**
 * What the bodies' thinkers share (the animals', beasts.ts; the people's, folk.ts): each body thinks when it is due
 * (the think phase, in the shards, against the frozen state) and appends one intent, drawing its numbers from its own
 * thoughts' count, so a thought draws the same numbers on any thread. A body whose life is over lies still; one not yet
 * born waits for its birth; a body whose group or band is on the move goes with it. The place a body keeps by its group
 * or band for a day; and the map's edge.
 */
import { DASH, PAUSE, STROLL, type Intents } from './intents';
import { agentRandom, saltedSeed, streamRandom } from './random';
import { SPECIES } from './species';
import { EMPTY, movingAt, positionAt, setLeg, type LegColumns, type Legs, type SimState } from './state';
import { DAY, TICK } from './time';

/** What a body is doing (BODY `mode`): set by the living ticks (the thinkers, the commit) and by `placeWithGroups`. */
export const UNPLACED = 0, WALKING = 1, RUNNING = 2, GRAZING = 3, RESTING = 4, DEAD = 5, BUILDING = 6, FELLING = 7, CARRYING = 8;
export const MODES = ['', 'walking', 'running', 'grazing', 'resting', 'dead', 'building', 'felling', 'carrying'] as const;

/** How high a bird in flight is drawn over the ground (m). */
export const FLIGHT_HEIGHT = 25;
/** How high animal `i` is over the ground at `t` (m): FLIGHT_HEIGHT for a bird on the wing (running, or walking a leg), else 0. */
export function heightAt(st: SimState, i: number, t: number): number {
  const B = st.bodies, mode = B.mode[i]!;
  return SPECIES[st.animals.species[i]!]!.flies && (mode === RUNNING || (mode === WALKING && movingAt(B, i, t))) ? FLIGHT_HEIGHT : 0;
}

/** Bodies' lives as their thinkers read them: their kind (EMPTY for a free slot), their births and their deaths. */
export interface Lives { readonly kind: ArrayLike<number>; readonly born: ArrayLike<number>; readonly diesAt: ArrayLike<number> }

/** Whose bodies: the animals' (their lives in `animals`, their bodies in `bodies`) or the people's (`persons`, `folk`). */
export type Bodies = 'animals' | 'persons';

export abstract class BodyThinker {
  protected readonly seed: number;
  private readonly ahead = new Float64Array(2);
  private readonly table: 'bodies' | 'folk';
  private readonly lives: Lives;
  /** The intents' id of body 0: the animals' follow the agents', the people's the animals' (commit.ts `moveBody`). */
  private readonly firstId: number;

  constructor(readonly state: SimState, salt: number, whose: Bodies) {
    this.seed = saltedSeed(state.seed, salt);
    const animals = whose === 'animals';
    this.table = animals ? 'bodies' : 'folk';
    this.lives = animals ? { kind: state.animals.species, born: state.animals.born, diesAt: state.animals.diesAt } : { kind: state.persons.people, born: state.persons.born, diesAt: state.persons.diesAt };
    this.firstId = state.agentCount + (animals ? 0 : state.animalSlots);
  }

  /** Think for slots [lo, hi) due before the end of the tick that starts at the state's clock. */
  shard(lo: number, hi: number, out: Intents): void {
    const due = this.state[this.table].due, t = this.state.t, end = t + TICK, L = this.lives;
    for (let i = lo, last = this.last(hi); i < last; i++) {
      const d = due[i]!;
      if (d >= end) continue;
      const tau = d > t ? d : t, id = this.firstId + i;
      if (L.kind[i] === EMPTY || tau >= L.diesAt[i]!) out.push(id, PAUSE, Infinity, DEAD, tau);
      else if (tau < L.born[i]!) out.push(id, PAUSE, L.born[i]! - tau, RESTING, tau);
      else this.think(i, id, tau, out);
    }
  }

  /** One past the last slot worth looking at, below `hi`. */
  protected last(hi: number): number {
    return hi;
  }

  /** Living body `i`'s (intent id `id`) thought at time `tau`: one intent into `out`. */
  protected abstract think(i: number, id: number, tau: number, out: Intents): void;

  /** Goes with its group's (or band's) leg `g` of `legs`: towards where `g` will be in five minutes, at its place `spot`, running if `run`. */
  protected follow(legs: Legs, g: number, tau: number, spot: Float64Array, run: boolean, id: number, out: Intents): void {
    positionAt(legs, g, Math.min(legs.t1[g]!, tau + 300), this.ahead);
    out.push(id, run ? DASH : STROLL, this.ahead[0]! + spot[0]!, this.ahead[1]! + spot[1]!, tau);
  }

  /** The `n`-th number of body `i`'s current thought. */
  protected rnd(i: number, n: number): number {
    return agentRandom(this.seed, i, this.state[this.table].thinks[i]!, n);
  }

  /** The `n`-th number of body `i`'s day `day` (the same all day, whatever it thinks). */
  protected daily(i: number, day: number, n: number): number {
    return agentRandom(this.seed, i, -1 - day, n);
  }
}

/**
 * Puts bodies (`B`, writable) with their groups or bands (`group`, their legs `G`) at time `t`: each at its place by
 * the group for the day (`dailySpot` within `spreadOf(i)` metres, as its thinker keeps it), on the group's leg
 * (walking if the group walks), thinking again within two minutes; a body whose life is over lies dead. Slots [0, top);
 * with `onlyNew`, only the bodies not yet placed (the newborn). History places every body when it stops, the living
 * commit the newborn after the world's day, genesis all at the start; nothing in a life reads the bodies, so a living
 * run and a history run agree.
 */
export function placeWithGroups(B: LegColumns & { readonly mode: Uint8Array; readonly due: Float64Array }, lives: Lives, group: ArrayLike<number>, G: Legs, top: number, seed: number, t: number, onlyNew: boolean, spreadOf: (i: number) => number): void {
  const day = Math.floor(t / DAY), off = new Float64Array(2);
  for (let i = 0; i < top; i++) {
    if (onlyNew && B.mode[i] !== UNPLACED) continue;
    if (lives.kind[i] === EMPTY || lives.diesAt[i]! <= t) { B.mode[i] = DEAD; B.due[i] = Infinity; continue; }
    const g = group[i]!;
    dailySpot(seed, i, day, spreadOf(i), off);
    setLeg(B, i, G.x0[g]! + off[0]!, G.z0[g]! + off[1]!, G.t0[g]!, G.x1[g]! + off[0]!, G.z1[g]! + off[1]!, G.t1[g]!);
    B.mode[i] = movingAt(G, g, t) ? WALKING : RESTING;
    B.due[i] = Math.max(t, lives.born[i]!) + 120 * streamRandom(seed, i, day, 2);
  }
}

/** A body's place by its group (or band) for the day: an offset from the middle within `spread` metres, into `out`. */
export function dailySpot(seed: number, i: number, day: number, spread: number, out: Float64Array): Float64Array {
  const a = 2 * Math.PI * agentRandom(seed, i, -1 - day, 0), r = spread * Math.sqrt(agentRandom(seed, i, -1 - day, 1));
  out[0] = r * Math.cos(a); out[1] = r * Math.sin(a);
  return out;
}

/** A coordinate kept a metre inside the map. */
export function clampToMap(state: SimState, v: number): number {
  const h = state.size / 2 - 1;
  return v < -h ? -h : v > h ? h : v;
}
