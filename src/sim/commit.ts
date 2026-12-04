/**
 * The commit: the one place the simulation's state changes. It takes every shard's intents of a tick, puts them in
 * the tick's order and applies them one by one, each at its agent's own time; then the clock moves on one tick.
 *
 * The order is a seeded shuffle of the agents (a bijective hash of the agent id under a per-tick seed), not the id
 * order: when two agents want the last room at a place, which one gets it is fair across ids and the same for any
 * number of shards. The loser is turned away (`refused`) and thinks again a little later, without that place.
 */
import { hash2i, hash32 } from '@futuremagic/core';
import { applyDragons } from './events';
import { growFields, PLANT_STEP, yearsAtStep, STEPS_A_YEAR } from './plants';
import { BEGIN, DELIBERATE, FINISH, GO, Intents, NEEDS_SLOT, ROAM, TELL, WAIT } from './intents';
import { deliver, MEM_MET_NEED, MEM_REFUSED, remember } from './mind/memory';
import { MEET_SECONDS, NEEDS } from './needs';
import { SALT, agentRandom } from './random';
import { ACT, CONSUMED, DELIBERATION_UNITS, hasRoom, IDLE, mutable, NONE, ownMind, positionAt, rewake, stockAt, TRAVEL, WANDER, type SimState } from './state';
import { TICK } from './time';

/** Deliberation units (state.ts DELIBERATION_UNITS) a plan costs, and a plan with a reflection. */
export const PLAN_UNITS = 1;
export const REFLECT_UNITS = 8;

/** What a commit did, for the runners' reports. */
export interface CommitStats {
  intents: number;
  /** Per intent kind (intents.ts), index = kind. */
  byKind: number[];
  /** Claims turned away because the place was full. */
  refused: number;
  /** Deliberation slots granted, and requests left waiting summed over ticks (backlog x ticks). */
  granted: number;
  waiting: number;
  /** The longest backlog of minds waiting to deliberate, at the end of a tick. */
  maxWaiting: number;
  /** The longest any mind waited for its deliberation slot, game seconds. */
  longestWait: number;
  /** Agents frightened by dragons. */
  frightened: number;
  /** Messages that found the inbox full. */
  dropped: number;
  /** The living fields (plants.ts): fires, hectares burnt, gaps in the woods. */
  fires: number;
  burnt: number;
  gaps: number;
}

export function emptyStats(): CommitStats {
  return { intents: 0, byKind: [0, 0, 0, 0, 0, 0, 0, 0], refused: 0, granted: 0, waiting: 0, maxWaiting: 0, longestWait: 0, frightened: 0, dropped: 0, fires: 0, burnt: 0, gaps: 0 };
}

/** Reused between ticks: the order keys and the (shard, row) of each intent. */
const scratch = { keys: new Float64Array(1024), shard: new Int32Array(1024), row: new Int32Array(1024), order: new Int32Array(1024) };

function grow(n: number): void {
  if (scratch.keys.length >= n) return;
  const m = Math.max(n, scratch.keys.length * 2);
  scratch.keys = new Float64Array(m); scratch.shard = new Int32Array(m); scratch.row = new Int32Array(m); scratch.order = new Int32Array(m);
}

export function commit(state: SimState, shards: readonly Intents[], stats: CommitStats): void {
  const m = mutable(state), a = m.agents, p = m.places, clock = m.clock, mind = ownMind(state);
  const tick = clock.tick[0]!;
  const tickSeed = hash2i(state.seed ^ SALT.commit, tick % 0x7fffffff, Math.floor(tick / 0x7fffffff));
  let n = 0;
  for (const s of shards) n += s.count;
  grow(n);
  const { keys, shard, row, order } = scratch;
  n = 0;
  for (let si = 0; si < shards.length; si++) {
    const s = shards[si]!;
    for (let r = 0; r < s.count; r++) {
      // An agent's intents share its key; the kind breaks the tie (choice before a word to another).
      keys[n] = hash32(s.agent(r) ^ tickSeed) * 8 + s.kind(r);
      shard[n] = si; row[n] = r; order[n] = n;
      n++;
    }
  }
  // Distinct keys (the hash is a bijection on 32 bits, and an agent appends at most one intent per kind), so the
  // order is total.
  const ord = order.subarray(0, n).sort((x, y) => keys[x]! - keys[y]!);

  const pos = new Float64Array(2);
  if (asks.length < n) asks = new Int32Array(n);
  let askN = 0;
  for (let o = 0; o < n; o++) {
    const e = ord[o]!, s = shards[shard[e]!]!, r = row[e]!;
    const i = s.agent(r), kind = s.kind(r), tau = s.time(r);
    stats.intents++;
    stats.byKind[kind]!++;
    if (kind === TELL) {
      const b = s.b(r);
      if (!deliver(mind, s.a(r), i, b % NEEDS_SLOT, Math.floor(b / NEEDS_SLOT))) stats.dropped++;
      continue;
    }
    if (kind === DELIBERATE) {
      // Already in the tick's order (seeded), which breaks ties between minds that asked at the same time.
      if (mind.askedAt[i]! < 0) mind.askedAt[i] = tau;
      asks[askN++] = i;
      continue;
    }
    const thinks = a.thinks[i]!;
    a.thinks[i] = thinks + 1;
    positionAt(a, i, tau, pos);
    switch (kind) {
      case GO: {
        const j = s.a(r);
        release(state, i);
        if (hasRoom(p, j, tau)) {
          p.claims[j]!++;
          walk(a, i, pos[0]!, pos[1]!, p.x[j]!, p.z[j]!, tau);
          a.mode[i] = TRAVEL; a.target[i] = j; a.act[i] = p.kind[j]!; a.refused[i] = NONE;
        } else {
          stats.refused++;
          stay(a, i, pos[0]!, pos[1]!, tau);
          a.mode[i] = IDLE; a.target[i] = NONE; a.act[i] = WANDER; a.refused[i] = j;
          a.due[i] = tau + 30 + 60 * agentRandom(state.seed, i, thinks, 7);
          remember(mind, i, MEM_REFUSED, j, tau, 0.4);
        }
        break;
      }
      case ROAM:
        release(state, i);
        walk(a, i, pos[0]!, pos[1]!, s.a(r), s.b(r), tau);
        a.mode[i] = TRAVEL; a.target[i] = NONE; a.act[i] = WANDER;
        break;
      case BEGIN: {
        const k = a.act[i]!;
        if (a.target[i] === NONE || k >= NEEDS) throw new Error(`commit: agent ${i} begins without a claimed place`);
        stay(a, i, pos[0]!, pos[1]!, tau);
        a.t1[i] = tau + MEET_SECONDS[k]!;
        a.due[i] = a.t1[i]!;
        a.mode[i] = ACT;
        break;
      }
      case FINISH: {
        const j = a.target[i]!, k = a.act[i]!;
        if (j === NONE || k >= NEEDS) throw new Error(`commit: agent ${i} finishes without a claimed place`);
        if (CONSUMED[k]) {
          p.stock[j] = stockAt(p, j, tau) - 1;
          p.stockAt[j] = Math.max(p.stockAt[j]!, tau);
        }
        p.claims[j]!--;
        a.needAt[i * NEEDS + k] = tau;
        a.known[i * NEEDS + k] = j;
        remember(mind, i, MEM_MET_NEED, j, tau, 0.1);
        stay(a, i, pos[0]!, pos[1]!, tau);
        a.mode[i] = IDLE; a.target[i] = NONE; a.act[i] = WANDER; a.refused[i] = NONE;
        break;
      }
      case WAIT:
        a.due[i] = tau + s.a(r);
        break;
      default:
        throw new Error(`commit: unknown intent kind ${kind} for agent ${i}`);
    }
    rewake(mind, a.due, i);
  }
  const t = clock.t[0]! + TICK;
  stats.frightened += applyDragons(state, t);
  // The living fields grow at the end of each of their steps (a whole number of ticks).
  if ((tick + 1) % TICKS_A_PLANT_STEP === 0) growStep(state, (tick + 1) / TICKS_A_PLANT_STEP - 1, stats);
  grantDeliberation(state, askN, stats);
  clock.t[0] = t;
  clock.tick[0] = tick + 1;
}

const TICKS_A_PLANT_STEP = PLANT_STEP / TICK;
if (!Number.isInteger(TICKS_A_PLANT_STEP)) throw new Error('commit: a plant step must be a whole number of ticks');

/** The fields' step `s`: game time [s, s + 1) · PLANT_STEP. */
function growStep(state: SimState, s: number, stats: CommitStats): void {
  growFields(state, s, yearsAtStep(s), 1 / STEPS_A_YEAR, stats);
}

/**
 * History for a world without agents (the observatory's plants): the clock jumps from one plant step to the next up to
 * `t` (game seconds, at most), growing the fields at each, with nothing else to happen in between. A world with agents
 * or dragons is refused loudly: their history mode comes with the animals (M3).
 */
export function passTime(state: SimState, t: number, stats: CommitStats): void {
  if (state.agentCount > 0 || state.dragonCount > 0) throw new Error(`passTime: the world has ${state.agentCount} agents and ${state.dragonCount} dragons; history without minds is for empty worlds (M2's observatory)`);
  const clock = mutable(state).clock;
  for (;;) {
    const tick = clock.tick[0]!, next = (Math.floor(tick / TICKS_A_PLANT_STEP) + 1) * TICKS_A_PLANT_STEP;
    if (next * TICK > t) break;
    growStep(state, next / TICKS_A_PLANT_STEP - 1, stats);
    clock.tick[0] = next;
    clock.t[0] = next * TICK;
  }
}

/** The agents asking to deliberate this tick, in the tick's order, and their serving order (reused between ticks). */
let asks = new Int32Array(1024);
let serve = new Int32Array(1024);

/**
 * Grants deliberation slots for the coming tick: last tick's grants are used up; the agents that asked are served
 * longest-waiting first (ties in the tick's seeded order) until DELIBERATION_UNITS are spent. Those left ask again
 * next tick. So a burst of replanning is spread over game time, first come first served.
 */
function grantDeliberation(state: SimState, askN: number, stats: CommitStats): void {
  const mind = ownMind(state), clock = mutable(state).clock, now = clock.t[0]!, end = now + 2 * TICK;
  for (let g = 0; g < clock.grantCount[0]!; g++) mind.granted[clock.grants[g]!] = 0;
  if (serve.length < askN) serve = new Int32Array(asks.length);
  for (let o = 0; o < askN; o++) serve[o] = o;
  const asked = mind.askedAt;
  const order = serve.subarray(0, askN).sort((x, y) => asked[asks[x]!]! - asked[asks[y]!]! || x - y);
  let units = DELIBERATION_UNITS, granted = 0;
  for (let o = 0; o < askN && units > 0; o++) {
    const i = asks[order[o]!]!;
    const cost = mind.nextReflect[i]! < end ? REFLECT_UNITS : PLAN_UNITS;
    if (cost > units) continue;
    units -= cost;
    mind.granted[i] = 1;
    clock.grants[granted++] = i;
    if (now + TICK - asked[i]! > stats.longestWait) stats.longestWait = now + TICK - asked[i]!;
    asked[i] = -1;
  }
  clock.grantCount[0] = granted;
  stats.granted += granted;
  stats.waiting += askN - granted;
  if (askN - granted > stats.maxWaiting) stats.maxWaiting = askN - granted;
}

/** Gives up the agent's claim, if it holds one (a change of mind on the way, or at the place). */
function release(state: SimState, i: number): void {
  const m = mutable(state), j = m.agents.target[i]!;
  if (j === NONE) return;
  m.places.claims[j]!--;
  m.agents.target[i] = NONE;
}

/** A leg from (x0, z0) at `t` to (x1, z1) at the agent's speed; it thinks again on arrival. */
function walk(a: ReturnType<typeof mutable>['agents'], i: number, x0: number, z0: number, x1: number, z1: number, t: number): void {
  const d = Math.sqrt((x1 - x0) * (x1 - x0) + (z1 - z0) * (z1 - z0));
  a.x0[i] = x0; a.z0[i] = z0; a.t0[i] = t;
  a.x1[i] = x1; a.z1[i] = z1; a.t1[i] = t + d / a.speed[i]!;
  a.due[i] = a.t1[i]!;
}

/** Standing at (x, z) from `t`; it thinks again at once (callers set a later `due`). */
function stay(a: ReturnType<typeof mutable>['agents'], i: number, x: number, z: number, t: number): void {
  a.x0[i] = x; a.z0[i] = z; a.t0[i] = t;
  a.x1[i] = x; a.z1[i] = z; a.t1[i] = t;
  a.due[i] = t;
}
