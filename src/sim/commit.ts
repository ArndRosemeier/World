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
import { CARRYING, RUNNING, WALKING } from './bodies';
import { emptyFaunaStats, faunaDay, placeBodies, type FaunaStats } from './fauna';
import { emptyPeopleStats, peopleDay, placeFolk, type PeopleStats } from './people';
import { PEOPLES } from './peoples';
import { growFields, PLANT_STEP, yearsAtStep, STEPS_A_YEAR } from './plants';
import { BEGIN, DASH, DELIBERATE, FINISH, GO, HAUL, Intents, KINDS, NEEDS_SLOT, PAUSE, ROAM, STROLL, TELL, WAIT } from './intents';
import { deliver, MEM_MET_NEED, MEM_REFUSED, remember } from './mind/memory';
import { MEET_SECONDS, NEEDS } from './needs';
import { SALT, agentRandom } from './random';
import { SPECIES } from './species';
import { ACT, CONSUMED, DELIBERATION_UNITS, hasRoom, IDLE, mutable, NONE, ownMind, positionAt, rewake, setLeg, stockAt, TRAVEL, WANDER, type SimState } from './state';
import { DAY, TICK } from './time';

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
  /** The animals (fauna.ts): births, deaths, kills, newcomers. */
  fauna: FaunaStats;
  /** The people (people.ts): births, deaths, food, huts, fields, moves, villages. */
  people: PeopleStats;
}

export function emptyStats(): CommitStats {
  return { intents: 0, byKind: new Array<number>(KINDS).fill(0), refused: 0, granted: 0, waiting: 0, maxWaiting: 0, longestWait: 0, frightened: 0, dropped: 0, fires: 0, burnt: 0, gaps: 0, fauna: emptyFaunaStats(), people: emptyPeopleStats() };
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
      // An agent's intents share its key; the kind breaks the tie (choice before a word to another). Animals' ids
      // follow the agents' (beasts.ts), the people's the animals' (folk.ts), so every id is distinct.
      keys[n] = hash32(s.agent(r) ^ tickSeed) * KINDS + s.kind(r);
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
    if (i >= state.agentCount) { moveBody(state, i - state.agentCount, kind, s.a(r), s.b(r), tau, pos); continue; }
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
  // The world's day: at its start the fields grow (every fifth day) and the animals live it (fauna.ts); the bodies of
  // the newborn and the newcomers join their groups.
  if ((tick + 1) % TICKS_A_DAY === 0) {
    worldDay(state, (tick + 1) / TICKS_A_DAY, stats);
    placeBodies(state, t, true);
    placeFolk(state, t, true);
  }
  grantDeliberation(state, askN, stats);
  clock.t[0] = t;
  clock.tick[0] = tick + 1;
}

const TICKS_A_DAY = DAY / TICK, DAYS_A_PLANT_STEP = PLANT_STEP / DAY;
if (!Number.isInteger(TICKS_A_DAY) || !Number.isInteger(DAYS_A_PLANT_STEP)) throw new Error('commit: a day must be a whole number of ticks, a plant step of days');

/**
 * The world systems at the start of day `day`: the fields' step that ends there (every `DAYS_A_PLANT_STEP` days: step
 * s covers game time [s, s + 1) · PLANT_STEP), then the animals' day, then the people's (they hunt the animals of the
 * day). The one place they are run, by the living commit and by history alike.
 */
function worldDay(state: SimState, day: number, stats: CommitStats): void {
  if (day % DAYS_A_PLANT_STEP === 0) {
    const s = day / DAYS_A_PLANT_STEP - 1;
    growFields(state, s, yearsAtStep(s), 1 / STEPS_A_YEAR, stats);
  }
  faunaDay(state, day, stats.fauna);
  peopleDay(state, day, stats.people, stats.fauna);
}

/**
 * History for a world without minds: the clock jumps from one day's start to the next up to `t` (game seconds, at
 * most), running the world's day at each (the fields, the animals' and the people's lives), and the bodies are put
 * with their groups and bands at the end. The same days as the living commit's (test/fauna.test.ts,
 * test/people.test.ts). A world with test agents or dragons (the testbed's minds) is refused loudly: they have no
 * history.
 */
export function passTime(state: SimState, t: number, stats: CommitStats): void {
  if (state.agentCount > 0 || state.dragonCount > 0) throw new Error(`passTime: the world has ${state.agentCount} agents and ${state.dragonCount} dragons; history without minds is for worlds of plants and animals`);
  const clock = mutable(state).clock;
  for (;;) {
    const tick = clock.tick[0]!, next = (Math.floor(tick / TICKS_A_DAY) + 1) * TICKS_A_DAY;
    if (next * TICK > t) break;
    worldDay(state, next / TICKS_A_DAY, stats);
    clock.tick[0] = next;
    clock.t[0] = next * TICK;
  }
  placeBodies(state, clock.t[0]!, false);
  placeFolk(state, clock.t[0]!, false);
}

/** How much faster than its walk a person runs. */
const FOLK_RUN = 2.4;
/** A person carrying a load walks at this share of their pace. */
const HAUL_PACE = 0.75;

/**
 * A body's intent: an animal's (beasts.ts, body `j` past the agents) or a person's (folk.ts, past the animals): a walk,
 * a run, or a pause.
 */
function moveBody(state: SimState, j: number, kind: number, a: number, b: number, tau: number, pos: Float64Array): void {
  const m = mutable(state), folk = j >= state.animalSlots, i = folk ? j - state.animalSlots : j, B = folk ? m.folk : m.bodies;
  B.thinks[i] = B.thinks[i]! + 1;
  positionAt(B, i, tau, pos);
  const x = pos[0]!, z = pos[1]!;
  switch (kind) {
    case STROLL:
    case DASH: {
      const pe = folk ? PEOPLES[state.persons.people[i]!]! : null, sp = folk ? null : SPECIES[state.animals.species[i]!]!;
      const speed = pe ? (kind === DASH ? FOLK_RUN * pe.walk : pe.walk) : kind === DASH ? sp!.run : sp!.walk;
      setLeg(B, i, x, z, tau, a, b, tau + Math.hypot(a - x, b - z) / speed);
      B.due[i] = Math.max(B.t1[i]!, tau + 1);
      B.mode[i] = kind === DASH ? RUNNING : WALKING;
      break;
    }
    case HAUL: {
      if (!folk) throw new Error(`commit: animal ${i} cannot haul`);
      setLeg(B, i, x, z, tau, a, b, tau + Math.hypot(a - x, b - z) / (HAUL_PACE * PEOPLES[state.persons.people[i]!]!.walk));
      B.due[i] = Math.max(B.t1[i]!, tau + 1);
      B.mode[i] = CARRYING;
      break;
    }
    case PAUSE:
      setLeg(B, i, x, z, tau, x, z, tau);
      B.due[i] = tau + a;
      B.mode[i] = b;
      break;
    default:
      throw new Error(`commit: unknown intent kind ${kind} for ${folk ? 'person' : 'animal'} ${i}`);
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
  setLeg(a, i, x0, z0, t, x1, z1, t + d / a.speed[i]!);
  a.due[i] = a.t1[i]!;
}

/** Standing at (x, z) from `t`; it thinks again at once (callers set a later `due`). */
function stay(a: ReturnType<typeof mutable>['agents'], i: number, x: number, z: number, t: number): void {
  setLeg(a, i, x, z, t, x, z, t);
  a.due[i] = t;
}
