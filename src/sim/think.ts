/**
 * The think phase: every agent due in [t, t + TICK) thinks against the frozen state at t. Its slow layers think first
 * when their clocks say so (5 reflection and 3 plan when the commit granted a deliberation slot, 4 social), then
 * layer 2, choice, when the agent is due, which appends its one intent. Each agent writes only its own mind row; the
 * public tables it only reads. So shards can think on any number of threads and the world is the same.
 *
 * The choice is a utility pick: each need scores the free places of its kind near the agent (urgency, distance,
 * the plan's favourite, a seeded jitter); roaming and waiting compete at a low fixed score. A fresh fright (a dragon)
 * overrides it all: the agent runs.
 */
import { Beasts } from './beasts';
import { Folk } from './folk';
import { BEGIN, DELIBERATE, FINISH, GO, Intents, ROAM, WAIT } from './intents';
import { Planner } from './mind/plan';
import { Reflector } from './mind/reflect';
import { Socializer } from './mind/social';
import { MEET_SECONDS, NEEDS, needLevel } from './needs';
import type { PlaceIndex } from './places';
import { agentRandom } from './random';
import { ACT, BOLDNESS, hasRoom, IDLE, NONE, ownMind, placeDistance2, positionAt, rewake, TRAITS, TRAVEL, type SimState } from './state';
import { TICK } from './time';

/** How far an agent looks for a place, metres. */
export const SEARCH_RADIUS = 3_000;
/** Distance at which a place's appeal halves, metres. */
const HALF_DISTANCE = 800;
/** The score of roaming or idling when no need is pressing. */
const IDLE_SCORE = 0.12;
/** Below this urgency a need does not send the agent anywhere. */
const MIN_URGENCY = 0.04;
/** A need this urgent means its act (and how long it takes) is coming: foresight looks that far ahead. */
const FORESIGHT_URGENCY = 0.25;
/** How much more the plan's chosen place appeals than another. */
const PLAN_BONUS = 1.25;
/** For this long after a fright, an agent that has not yet run away runs, game seconds. */
export const FLEE_SECONDS = 600;

/** The five layers, in the order of the stats (`LayerStats`). */
export const LAYERS = ['reflex', 'choice', 'plan', 'social', 'reflection'] as const;
export const L_REFLEX = 0, L_CHOICE = 1, L_PLAN = 2, L_SOCIAL = 3, L_REFLECT = 4;
/** Each layer's budget per thought, microseconds (docs/DESIGN.md, "Minds"; the testbed checks them). */
export const LAYER_BUDGET_US: readonly number[] = [2, 30, 1_000, 50, 10_000];
/** Per thinker: calls per layer, then milliseconds per layer. */
export const LAYER_STATS = 2 * LAYERS.length;

/** A shard's agents [lo, hi) and animal slots [alo, ahi). */
export interface ShardRange {
  readonly lo: number;
  readonly hi: number;
  readonly alo: number;
  readonly ahi: number;
  /** Person slots (folk.ts). */
  readonly flo: number;
  readonly fhi: number;
}

export interface ThinkOptions {
  /**
   * Extra work per call of each layer, microseconds (index = layer): the testbed's stand-in for the full minds to
   * come, so the engine is measured at the design's budgets. Burns time only; the world is the same with or without.
   */
  readonly burnUs?: readonly number[];
}

/** Scratch for one thinker (one per thread). */
export class Thinker {
  private readonly pos = new Float64Array(2);
  private readonly urg = new Float64Array(NEEDS);
  private best = NONE;
  private bestScore = 0;
  private px = 0;
  private pz = 0;
  private urgency = 0;
  private agent = 0;
  private thinks = 0;
  private refused = NONE;
  private planned = NONE;
  private readonly planner: Planner;
  private readonly socializer: Socializer;
  private readonly reflector: Reflector;
  private readonly beasts: Beasts;
  private readonly folk: Folk;
  /** Calls and milliseconds per layer (LAYER_STATS numbers; shared with the pool when on a thread). */
  readonly stats: Float64Array;
  private readonly burn: readonly number[];

  constructor(readonly state: SimState, readonly index: PlaceIndex, stats?: Float64Array, opts: ThinkOptions = {}) {
    this.planner = new Planner(state, index);
    this.socializer = new Socializer(state);
    this.reflector = new Reflector(state);
    this.beasts = new Beasts(state);
    this.folk = new Folk(state);
    this.stats = stats ?? new Float64Array(LAYER_STATS);
    if (this.stats.length < LAYER_STATS) throw new Error(`Thinker: stats need ${LAYER_STATS} slots`);
    this.burn = opts.burnUs ?? [];
  }

  /**
   * Think for a shard: agents [lo, hi) whose layers are due before the end of the tick that starts at the state's
   * clock, then animals [alo, ahi) and people [flo, fhi) that are due (beasts.ts, folk.ts).
   */
  shard(r: ShardRange, out: Intents): void {
    out.clear();
    this.agents(r.lo, r.hi, out);
    this.beasts.shard(r.alo, r.ahi, out);
    this.folk.shard(r.flo, r.fhi, out);
  }

  private agents(lo: number, hi: number, out: Intents): void {
    const s = this.state, a = s.agents, due = a.due, m = s.minds, own = ownMind(s), t = s.t, end = t + TICK;
    for (let i = lo; i < hi; i++) {
      if (m.wake[i]! >= end) continue;
      if (m.nextPlan[i]! < end || m.nextReflect[i]! < end) {
        if (m.granted[i]) {
          positionAt(a, i, t, this.pos);
          let t0 = performance.now();
          if (m.nextReflect[i]! < end) { this.reflector.reflect(i, t); this.done(L_REFLECT, t0); t0 = performance.now(); }
          this.planner.plan(i, t, this.pos[0]!, this.pos[1]!);
          this.done(L_PLAN, t0);
        } else out.push(i, DELIBERATE, 0, 0, t);
      }
      if (m.nextSocial[i]! < end) {
        const tau = Math.max(m.nextSocial[i]!, t);
        positionAt(a, i, tau, this.pos);
        const t0 = performance.now();
        this.socializer.socialize(i, tau, this.pos[0]!, this.pos[1]!, out);
        this.done(L_SOCIAL, t0);
      }
      const d = due[i]!;
      if (d < end) {
        const t0 = performance.now();
        this.one(i, d > t ? d : t, out);
        this.done(L_CHOICE, t0);
      }
      rewake(own, due, i);
    }
  }

  /** Counts a layer's thought that started at `t0` (and burns the testbed's extra work for it). */
  private done(layer: number, t0: number): void {
    const extra = this.burn[layer] ?? 0;
    if (extra > 0) for (const until = t0 + extra / 1000; performance.now() < until;);
    this.stats[layer]! += 1;
    this.stats[LAYERS.length + layer]! += performance.now() - t0;
  }

  /** One agent's choice at time `tau`. */
  private one(i: number, tau: number, out: Intents): void {
    const a = this.state.agents, mode = a.mode[i]!, m = this.state.minds;
    // A fresh fright overrides everything, until it has run (a leg started after the fright).
    if (tau - m.alarm[i]! < FLEE_SECONDS && a.t0[i]! < m.alarm[i]!) { this.flee(i, tau, out); return; }
    if (mode === ACT) {
      if (tau >= a.t1[i]!) out.push(i, FINISH, 0, 0, tau);
      else out.push(i, WAIT, a.t1[i]! - tau, 0, tau);
      return;
    }
    if (mode === TRAVEL && tau >= a.t1[i]! && a.target[i]! !== NONE) {
      out.push(i, BEGIN, 0, 0, tau);
      return;
    }
    if (mode !== IDLE && mode !== TRAVEL) throw new Error(`think: agent ${i} in unknown mode ${mode}`);
    this.choose(i, tau, out);
  }

  /** Runs from where the dragon was, farther for the less bold. */
  private flee(i: number, tau: number, out: Intents): void {
    const s = this.state, a = s.agents, m = s.minds, th = a.thinks[i]!;
    positionAt(a, i, tau, this.pos);
    const px = this.pos[0]!, pz = this.pos[1]!;
    const away = Math.atan2(pz - m.alarmZ[i]!, px - m.alarmX[i]!) + (agentRandom(s.seed, i, th, 4) - 0.5) * 0.8;
    const dist = (1_000 + 1_000 * agentRandom(s.seed, i, th, 5)) * (1.2 - 0.6 * m.traits[i * TRAITS + BOLDNESS]!);
    const half = s.size / 2 - 1;
    out.push(i, ROAM, Math.min(half, Math.max(-half, px + dist * Math.cos(away))), Math.min(half, Math.max(-half, pz + dist * Math.sin(away))), tau);
  }

  /** Layer 2: pick the best errand from where the agent is now. */
  private choose(i: number, tau: number, out: Intents): void {
    const s = this.state, a = s.agents, m = s.minds;
    positionAt(a, i, tau, this.pos);
    this.px = this.pos[0]!; this.pz = this.pos[1]!;
    this.agent = i; this.thinks = a.thinks[i]!; this.refused = a.refused[i]!;
    this.best = NONE;
    this.bestScore = IDLE_SCORE * (0.8 + 0.4 * agentRandom(s.seed, i, this.thinks, 0));
    // Urgency is the square of a need's level. Foresight: before a long act (a night's sleep) the needs that would
    // run out during it count as pressing now, so it drinks and eats before it lies down.
    const urg = this.urg;
    let mostUrgent = 0, busy = 0;
    for (let k = 0; k < NEEDS; k++) {
      const l = needLevel(k, a.needAt[i * NEEDS + k]!, a.needRate[i * NEEDS + k]!, tau);
      urg[k] = l * l;
      if (urg[k]! > mostUrgent) mostUrgent = urg[k]!;
      if (urg[k]! >= FORESIGHT_URGENCY && MEET_SECONDS[k]! > busy) busy = MEET_SECONDS[k]!;
    }
    if (busy > 0) {
      for (let k = 0; k < NEEDS; k++) {
        // Only a need that would run out during the act, and that a visit now would actually top up.
        if (MEET_SECONDS[k]! >= busy || urg[k]! < 0.01) continue;
        if (needLevel(k, a.needAt[i * NEEDS + k]!, a.needRate[i * NEEDS + k]!, tau + busy) >= 1) urg[k] = Math.max(urg[k]!, 0.9);
      }
    }
    for (let k = 0; k < NEEDS; k++) {
      const u = urg[k]!;
      if (u < MIN_URGENCY || u < this.bestScore) continue;
      this.urgency = u;
      this.planned = m.planPlace[i * NEEDS + k]!;
      this.index.near(k, this.px, this.pz, SEARCH_RADIUS, this.score);
      // The places it remembers or was told of count from any distance (a long walk to water it knows beats
      // roaming blind); the plan's choice is among them.
      const known = a.known[i * NEEDS + k]!, heard = m.heard[i * NEEDS + k]!;
      if (known !== NONE) this.consider(known, Infinity);
      if (heard !== NONE && heard !== known) this.consider(heard, Infinity);
      if (this.planned !== NONE && this.planned !== known && this.planned !== heard) this.consider(this.planned, Infinity);
    }
    if (this.best !== NONE) { out.push(i, GO, this.best, 0, tau); return; }
    const r1 = agentRandom(s.seed, i, this.thinks, 1), r2 = agentRandom(s.seed, i, this.thinks, 2);
    // Nothing worth walking to: a pressing need sends it farther afield; otherwise it roams nearby or rests a while.
    if (mostUrgent < 0.25 && r1 < 0.6) { out.push(i, WAIT, 1_200 + 2_400 * r2, 0, tau); return; }
    const far = mostUrgent >= 0.25;
    const dist = far ? 1_500 + 2_000 * r2 : 60 + 240 * r2;
    const ang = 2 * Math.PI * agentRandom(s.seed, i, this.thinks, 3);
    const half = s.size / 2 - 1;
    const x = Math.min(half, Math.max(-half, this.px + dist * Math.cos(ang)));
    const z = Math.min(half, Math.max(-half, this.pz + dist * Math.sin(ang)));
    out.push(i, ROAM, x, z, tau);
  }

  /** Scores place `j` for the need being looked at (bound: passed to the index as is). */
  private readonly score = (j: number): void => this.consider(j, SEARCH_RADIUS);

  /** Scores place `j` if it lies within `radius` and has room; keeps the best. */
  private consider(j: number, radius: number): void {
    if (j === this.refused) return;
    const p = this.state.places;
    if (!hasRoom(p, j, this.state.t)) return;
    const d = Math.sqrt(placeDistance2(p, j, this.px, this.pz));
    if (d > radius) return;
    const jitter = 0.9 + 0.2 * agentRandom(this.state.seed, this.agent, this.thinks, 16 + j);
    // The more pressing the need, the farther the agent will walk for it: the half distance grows from 800 m to
    // about 5.6 km as the urgency goes to 1.
    const u = this.urgency;
    const s = (u / (1 + d / (HALF_DISTANCE * (1 + 6 * u * u)))) * jitter * (j === this.planned ? PLAN_BONUS : 1);
    if (s > this.bestScore) { this.bestScore = s; this.best = j; }
  }
}
