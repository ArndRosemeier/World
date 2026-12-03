/**
 * The simulation's state: three tables (agents, places, the clock) that every thread sees.
 *
 * Mutate only via the commit (commit.ts) and the genesis (genesis.ts): they alone call `mutable`
 * (tools/guards/rules.json). Everything else, the thinkers on their threads and the view included, gets the
 * read-only columns of `SimState`, and the type system refuses a write to them.
 */
import { NEEDS } from './needs';
import { allocateTable, columns, type Columns, type Frozen } from './table';

/** What an agent is doing. */
export const IDLE = 0;
/** Walking a leg; `target` is the place it walks to, or -1 when it wanders. */
export const TRAVEL = 1;
/** At its place, meeting the need `act` until `t1`. */
export const ACT = 2;

/** `act` of an agent that walks without an errand. */
export const WANDER = NEEDS;
/** No place. */
export const NONE = -1;

/**
 * An agent: where it is as a straight leg in closed form (at (x0, z0) until t0, at (x1, z1) from t1, in between
 * on the line), when it must next think (`due`), and its needs in closed form (needs.ts).
 * Mutate only via commit.ts.
 */
export const AGENT = {
  x0: 'f64', z0: 'f64', t0: 'f64',
  x1: 'f64', z1: 'f64', t1: 'f64',
  /** Game time of the agent's next thought (an arrival, the end of an act, a wait running out). */
  due: 'f64',
  mode: 'u8',
  /** The need it is out to meet (WANDER for none). */
  act: 'u8',
  /** The place it has claimed (walking to it or at it), or NONE. */
  target: 'i32',
  /** The place that last turned it away (left out of its next choice), or NONE. */
  refused: 'i32',
  /** Intents applied so far: the agent's random stream is (seed, agent, thinks). */
  thinks: 'u32',
  /** Walking speed, m/s. */
  speed: 'f32',
  needAt: ['f64', NEEDS],
  needRate: ['f32', NEEDS],
  /** Per need, the place it last met that need at (or was shown by its band): its memory of where to go. */
  known: ['i32', NEEDS],
} as const;

/**
 * A place where a need is met: a spring, a berry patch, a shelter. `claims` counts the agents walking to it or at
 * it; a claim is only granted while claims < cap and, for a consumed kind, claims < stock. Mutate only via commit.ts.
 */
export const PLACE = {
  x: 'f64', z: 'f64',
  /** The need it meets (needs.ts). */
  kind: 'u8',
  cap: 'u16',
  claims: 'u16',
  /** Stock in closed form: stock(t) = min(stockMax, stock + regrow * (t - stockAt)). */
  stock: 'f64',
  stockAt: 'f64',
  stockMax: 'f32',
  /** Regrowth per game second. */
  regrow: 'f32',
} as const;

/** The clock. Mutate only via commit.ts. */
export const CLOCK = {
  /** Game time of the next tick's start. */
  t: 'f64',
  /** Ticks committed. */
  tick: 'f64',
} as const;

/** Whether each place kind is used up by meeting its need (food is; a spring and a shelter are not). */
export const CONSUMED: readonly boolean[] = [false, true, false];

/** Everything a thread needs to see the same state: structured-cloneable (SharedArrayBuffers are shared, not copied). */
export interface SharedState {
  readonly seed: number;
  /** Side of the square map in metres; x and z run from -size/2 to size/2. */
  readonly size: number;
  readonly agentCount: number;
  readonly placeCount: number;
  readonly agents: ArrayBufferLike;
  readonly places: ArrayBufferLike;
  readonly clock: ArrayBufferLike;
}

const MUTABLE = new WeakMap<SimState, { agents: Columns<typeof AGENT>; places: Columns<typeof PLACE>; clock: Columns<typeof CLOCK> }>();

export class SimState {
  readonly seed: number;
  readonly size: number;
  readonly agentCount: number;
  readonly placeCount: number;
  readonly agents: Frozen<typeof AGENT>;
  readonly places: Frozen<typeof PLACE>;
  readonly clock: Frozen<typeof CLOCK>;

  constructor(readonly shared: SharedState) {
    this.seed = shared.seed >>> 0;
    this.size = shared.size;
    this.agentCount = shared.agentCount;
    this.placeCount = shared.placeCount;
    const m = {
      agents: columns(AGENT, shared.agents, shared.agentCount),
      places: columns(PLACE, shared.places, shared.placeCount),
      clock: columns(CLOCK, shared.clock, 1),
    };
    MUTABLE.set(this, m);
    this.agents = m.agents;
    this.places = m.places;
    this.clock = m.clock;
  }

  /** A new, zeroed state. `shared`: in SharedArrayBuffers, for worker threads. */
  static allocate(seed: number, size: number, agentCount: number, placeCount: number, shared: boolean): SimState {
    return new SimState({
      seed, size, agentCount, placeCount,
      agents: allocateTable(AGENT, agentCount, shared),
      places: allocateTable(PLACE, placeCount, shared),
      clock: allocateTable(CLOCK, 1, shared),
    });
  }

  /** Game time of the next tick's start. */
  get t(): number {
    return this.clock.t[0]!;
  }
}

/** The writable columns. Only commit.ts and genesis.ts may call this (tools/guards/rules.json). */
export function mutable(s: SimState): { agents: Columns<typeof AGENT>; places: Columns<typeof PLACE>; clock: Columns<typeof CLOCK> } {
  return MUTABLE.get(s)!;
}

/** Where agent `i` is at time `t`, written into `out` ([x, z]). The one reading of a leg. */
export function positionAt(a: Frozen<typeof AGENT>, i: number, t: number, out: Float64Array | number[]): void {
  const t0 = a.t0[i]!, t1 = a.t1[i]!;
  if (t <= t0 || t1 <= t0) { out[0] = a.x0[i]!; out[1] = a.z0[i]!; return; }
  if (t >= t1) { out[0] = a.x1[i]!; out[1] = a.z1[i]!; return; }
  const f = (t - t0) / (t1 - t0);
  out[0] = a.x0[i]! + (a.x1[i]! - a.x0[i]!) * f;
  out[1] = a.z0[i]! + (a.z1[i]! - a.z0[i]!) * f;
}

/** A place's stock at time `t` (times before its last change read as that change). */
export function stockAt(p: Frozen<typeof PLACE>, j: number, t: number): number {
  const dt = t - p.stockAt[j]!;
  const s = p.stock[j]! + p.regrow[j]! * (dt > 0 ? dt : 0);
  const max = p.stockMax[j]!;
  return s < max ? s : max;
}

/** Whether place `j` can take one more claim at time `t`. The one rule for a claim, read by think and commit alike. */
export function hasRoom(p: Frozen<typeof PLACE>, j: number, t: number): boolean {
  const claims = p.claims[j]!;
  if (claims >= p.cap[j]!) return false;
  return !CONSUMED[p.kind[j]!] || claims < Math.floor(stockAt(p, j, t));
}
