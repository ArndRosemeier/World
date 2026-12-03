/**
 * The think phase (layer 2, choice): every agent due in [t, t + TICK) thinks against the frozen state at t and
 * appends one intent. Pure: it reads the state and writes only its shard's intents, so shards can think on any
 * number of threads and the result is the same.
 *
 * The choice itself is a utility pick: each need scores the free places of its kind near the agent (urgency,
 * distance, a seeded jitter); roaming and waiting compete at a low fixed score.
 */
import { BEGIN, FINISH, GO, Intents, ROAM, WAIT } from './intents';
import { MEET_SECONDS, NEEDS, needLevel } from './needs';
import type { PlaceIndex } from './places';
import { agentRandom } from './random';
import { ACT, hasRoom, IDLE, NONE, positionAt, TRAVEL, type SimState } from './state';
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

  constructor(readonly state: SimState, readonly index: PlaceIndex) {}

  /** Think for agents [lo, hi) due before the end of the tick that starts at the state's clock. */
  shard(lo: number, hi: number, out: Intents): void {
    const due = this.state.agents.due, t = this.state.t, end = t + TICK;
    out.clear();
    for (let i = lo; i < hi; i++) {
      const d = due[i]!;
      if (d < end) this.one(i, d > t ? d : t, out);
    }
  }

  /** One agent's thought at time `tau`. */
  private one(i: number, tau: number, out: Intents): void {
    const a = this.state.agents, mode = a.mode[i]!;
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

  /** Layer 2: pick the best errand from where the agent is now. */
  private choose(i: number, tau: number, out: Intents): void {
    const s = this.state, a = s.agents;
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
      this.index.near(k, this.px, this.pz, SEARCH_RADIUS, this.score);
      // The place it remembers for this need counts from any distance (a long walk to water it knows beats
      // roaming blind).
      const known = a.known[i * NEEDS + k]!;
      if (known !== NONE) this.consider(known, Infinity);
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
    const dx = p.x[j]! - this.px, dz = p.z[j]! - this.pz;
    const d = Math.sqrt(dx * dx + dz * dz);
    if (d > radius) return;
    const jitter = 0.9 + 0.2 * agentRandom(this.state.seed, this.agent, this.thinks, 16 + j);
    // The more pressing the need, the farther the agent will walk for it: the half distance grows from 800 m to
    // about 5.6 km as the urgency goes to 1.
    const u = this.urgency;
    const s = (u / (1 + d / (HALF_DISTANCE * (1 + 6 * u * u)))) * jitter;
    if (s > this.bestScore) { this.bestScore = s; this.best = j; }
  }
}
