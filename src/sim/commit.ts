/**
 * The commit: the one place the simulation's state changes. It takes every shard's intents of a tick, puts them in
 * the tick's order and applies them one by one, each at its agent's own time; then the clock moves on one tick.
 *
 * The order is a seeded shuffle of the agents (a bijective hash of the agent id under a per-tick seed), not the id
 * order: when two agents want the last room at a place, which one gets it is fair across ids and the same for any
 * number of shards. The loser is turned away (`refused`) and thinks again a little later, without that place.
 */
import { hash2i, hash32 } from '@futuremagic/core';
import { BEGIN, FINISH, GO, Intents, ROAM, WAIT } from './intents';
import { MEET_SECONDS, NEEDS } from './needs';
import { SALT, agentRandom } from './random';
import { ACT, CONSUMED, hasRoom, IDLE, mutable, NONE, positionAt, stockAt, TRAVEL, WANDER, type SimState } from './state';
import { TICK } from './time';

/** What a commit did, for the runners' reports. */
export interface CommitStats {
  intents: number;
  /** Per intent kind (intents.ts), index = kind. */
  byKind: number[];
  /** Claims turned away because the place was full. */
  refused: number;
}

export function emptyStats(): CommitStats {
  return { intents: 0, byKind: [0, 0, 0, 0, 0, 0], refused: 0 };
}

/** Reused between ticks: the order keys and the (shard, row) of each intent. */
const scratch = { keys: new Float64Array(1024), shard: new Int32Array(1024), row: new Int32Array(1024), order: new Int32Array(1024) };

function grow(n: number): void {
  if (scratch.keys.length >= n) return;
  const m = Math.max(n, scratch.keys.length * 2);
  scratch.keys = new Float64Array(m); scratch.shard = new Int32Array(m); scratch.row = new Int32Array(m); scratch.order = new Int32Array(m);
}

export function commit(state: SimState, shards: readonly Intents[], stats: CommitStats): void {
  const m = mutable(state), a = m.agents, p = m.places, clock = m.clock;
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
      keys[n] = hash32(s.agent(r) ^ tickSeed);
      shard[n] = si; row[n] = r; order[n] = n;
      n++;
    }
  }
  // Distinct keys (the hash is a bijection on 32 bits), so the order is total.
  const ord = order.subarray(0, n).sort((x, y) => keys[x]! - keys[y]!);

  const pos = new Float64Array(2);
  for (let o = 0; o < n; o++) {
    const e = ord[o]!, s = shards[shard[e]!]!, r = row[e]!;
    const i = s.agent(r), kind = s.kind(r), tau = s.time(r);
    stats.intents++;
    stats.byKind[kind]!++;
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
  }
  clock.t[0] = clock.t[0]! + TICK;
  clock.tick[0] = tick + 1;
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
