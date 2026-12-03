/**
 * Layer 3, plan: a few times a day an agent plans its next round of errands. It gathers the places it could use for
 * each need (the nearest with room, and the ones it knows or was told about), tries every order of needs and every
 * choice of place, and keeps the round that costs least: walking time, needs left to run high on the way, crowded
 * places. The result is its standing intention (`planPlace`), which the choice layer favours until the next plan.
 *
 * Thinks only when the commit grants it a deliberation slot (commit.ts `grantDeliberation`), so a burst of
 * replanning is spread over game time instead of stalling a tick.
 */
import { MEET_SECONDS, NEEDS, needLevel } from '../needs';
import type { PlaceIndex } from '../places';
import { agentRandom } from '../random';
import { CONSUMED, hasRoom, NONE, ownMind, placeDistance2, stockAt, type SimState } from '../state';
import { HOUR } from '../time';
import { MEM_PLANNED, remember } from './memory';

/** How far the plan looks for places, metres. */
export const PLAN_RADIUS = 4_000;
/** Places kept per need (the nearest with room, plus remembered ones). */
const PER_NEED = 8;
const CAND = PER_NEED + 3;
/** Hours between plans, on average. */
const PLAN_EVERY = 6 * HOUR;
/** Salt for the plan layer's random stream. */
const PLAN_SALT = 0x706c616e;

/** Six orders of the three needs. */
const ORDERS: readonly (readonly number[])[] = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];

export class Planner {
  /** Candidate place ids per need, and their count. */
  private readonly cand = new Int32Array(NEEDS * CAND);
  private readonly count = new Int32Array(NEEDS);
  /** Distance from the agent to each candidate, and between candidates (flattened NEEDS*CAND square). */
  private readonly fromHere = new Float64Array(NEEDS * CAND);
  private readonly between = new Float64Array(NEEDS * CAND * NEEDS * CAND);
  private readonly crowd = new Float64Array(NEEDS * CAND);
  private readonly nearD = new Float64Array(64);
  private readonly nearId = new Int32Array(64);
  private nearN = 0;
  private qx = 0;
  private qz = 0;
  private gatherT = 0;

  constructor(private readonly state: SimState, private readonly index: PlaceIndex) {}

  /** Plans agent `i`'s next round at time `tau` from (x, z). Writes its own mind only. */
  plan(i: number, tau: number, x: number, z: number): void {
    const s = this.state, a = s.agents, p = s.places, m = ownMind(s);
    for (let k = 0; k < NEEDS; k++) {
      this.gather(k, x, z, s.t);
      let n = 0;
      // The nearest with room first, then what it remembers (known, heard, the last plan), without repeats.
      for (let c = 0; c < this.nearN && n < PER_NEED; c++) this.cand[k * CAND + n++] = this.nearId[c]!;
      for (const j of [a.known[i * NEEDS + k]!, m.heard[i * NEEDS + k]!, m.planPlace[i * NEEDS + k]!]) {
        if (j === NONE) continue;
        let dup = false;
        for (let c = 0; c < n; c++) if (this.cand[k * CAND + c] === j) dup = true;
        if (!dup) this.cand[k * CAND + n++] = j;
      }
      this.count[k] = n;
      for (let c = 0; c < n; c++) {
        const j = this.cand[k * CAND + c]!, o = k * CAND + c;
        this.fromHere[o] = Math.sqrt(placeDistance2(p, j, x, z));
        const full = p.claims[j]! / Math.max(1, p.cap[j]!);
        const scarce = CONSUMED[k] ? 1 / Math.max(0.5, stockAt(p, j, s.t) - p.claims[j]!) : 0;
        this.crowd[o] = full * 600 + scarce * 900;
      }
    }
    // Distances between every pair of candidates.
    const W = NEEDS * CAND;
    for (let u = 0; u < W; u++) {
      const ku = Math.floor(u / CAND), cu = u % CAND;
      if (cu >= this.count[ku]!) continue;
      const ju = this.cand[u]!;
      for (let v = 0; v < W; v++) {
        const kv = Math.floor(v / CAND), cv = v % CAND;
        if (cv >= this.count[kv]!) continue;
        const jv = this.cand[v]!;
        this.between[u * W + v] = Math.sqrt(placeDistance2(p, ju, p.x[jv]!, p.z[jv]!));
      }
    }
    // Every order of needs, every choice of place per need.
    const speed = a.speed[i]!;
    let best = Infinity, b0 = -1, b1 = -1, b2 = -1;
    const lvl = (k: number, t: number): number => needLevel(k, a.needAt[i * NEEDS + k]!, a.needRate[i * NEEDS + k]!, t);
    for (const ord of ORDERS) {
      const k0 = ord[0]!, k1 = ord[1]!, k2 = ord[2]!;
      for (let c0 = 0; c0 < this.count[k0]!; c0++) {
        const u0 = k0 * CAND + c0;
        const t0 = tau + this.fromHere[u0]! / speed;
        const cost0 = this.fromHere[u0]! / speed + this.crowd[u0]! + 3_600 * lvl(k0, t0) ** 2;
        if (cost0 >= best) continue;
        const after0 = t0 + MEET_SECONDS[k0]!;
        for (let c1 = 0; c1 < this.count[k1]!; c1++) {
          const u1 = k1 * CAND + c1, d1 = this.between[u0 * W + u1]!;
          const t1 = after0 + d1 / speed;
          const cost1 = cost0 + d1 / speed + this.crowd[u1]! + 3_600 * lvl(k1, t1) ** 2;
          if (cost1 >= best) continue;
          const after1 = t1 + MEET_SECONDS[k1]!;
          for (let c2 = 0; c2 < this.count[k2]!; c2++) {
            const u2 = k2 * CAND + c2, d2 = this.between[u1 * W + u2]!;
            const t2 = after1 + d2 / speed;
            const cost = cost1 + d2 / speed + this.crowd[u2]! + 3_600 * lvl(k2, t2) ** 2;
            if (cost < best) { best = cost; b0 = u0; b1 = u1; b2 = u2; }
          }
        }
      }
    }
    if (b0 >= 0) {
      for (const u of [b0, b1, b2]) m.planPlace[i * NEEDS + Math.floor(u / CAND)] = this.cand[u]!;
      remember(m, i, MEM_PLANNED, this.cand[b0]!, tau, 0.05);
    }
    const r = agentRandom(s.seed ^ PLAN_SALT, i, m.plans[i]!, 0);
    m.plans[i] = m.plans[i]! + 1;
    m.nextPlan[i] = tau + PLAN_EVERY * (0.8 + 0.4 * r);
  }

  /** The nearest places of kind `k` with room within PLAN_RADIUS of (x, z), sorted by distance into nearId/nearD. */
  private gather(k: number, x: number, z: number, t: number): void {
    this.nearN = 0;
    this.qx = x; this.qz = z;
    this.gatherT = t;
    this.index.near(k, x, z, PLAN_RADIUS, this.keepNearest);
  }

  /** Keeps the PER_NEED nearest places with room (insertion into a short sorted list). */
  private readonly keepNearest = (j: number): void => {
    const p = this.state.places;
    if (!hasRoom(p, j, this.gatherT)) return;
    const d = placeDistance2(p, j, this.qx, this.qz);
    if (d > PLAN_RADIUS * PLAN_RADIUS) return;
    let n = this.nearN;
    if (n === PER_NEED && d >= this.nearD[n - 1]!) return;
    if (n < PER_NEED) n++;
    let at = n - 1;
    while (at > 0 && this.nearD[at - 1]! > d) { this.nearD[at] = this.nearD[at - 1]!; this.nearId[at] = this.nearId[at - 1]!; at--; }
    this.nearD[at] = d; this.nearId[at] = j;
    this.nearN = n;
  };
}
