/**
 * Layer 5, reflection: about once a week an agent looks back. Its memories are condensed (the most telling kept,
 * weighed by salience and recency), what happened shapes its traits a little (turned away often: thriftier; met many:
 * more sociable; frightened: less bold), and relations not renewed fade and are dropped.
 *
 * Rides on the plan's deliberation slot (commit.ts `grantDeliberation`); writes only its own mind.
 */
import { agentRandom } from '../random';
import { BOLDNESS, MEMORIES, NONE, ownMind, RELATIONS, SOCIABILITY, THRIFT, TRAITS, type SimState } from '../state';
import { DAY } from '../time';
import { MEM_ALARM, MEM_MET, MEM_REFUSED } from './memory';

/** Memories kept after a reflection. */
export const KEEP_MEMORIES = 64;
const REFLECT_EVERY = 7 * DAY;
const REFLECT_SALT = 0x7265666c;
/** Affinity a relation loses per week without a meeting. */
const FADE_PER_WEEK = 0.08;

export class Reflector {
  private readonly score = new Float64Array(MEMORIES);
  private readonly order = new Int32Array(MEMORIES);
  private readonly kind = new Uint8Array(MEMORIES);
  private readonly place = new Int32Array(MEMORIES);
  private readonly time = new Float32Array(MEMORIES);
  private readonly salience = new Float32Array(MEMORIES);

  constructor(private readonly state: SimState) {}

  reflect(i: number, tau: number): void {
    const s = this.state, m = ownMind(s);
    // What the week held.
    const n = m.memCount[i]!, base = i * MEMORIES;
    let refused = 0, met = 0, alarms = 0;
    for (let q = 0; q < n; q++) {
      const o = base + q, k = m.memKind[o]!;
      if (k === MEM_REFUSED) refused++; else if (k === MEM_MET) met++; else if (k === MEM_ALARM) alarms++;
      this.score[q] = m.memSalience[o]! / (1 + (tau - m.memTime[o]!) / (3 * DAY));
      this.order[q] = q;
    }
    // Keep the most telling memories, oldest first, and start the ring after them.
    const keep = Math.min(n, KEEP_MEMORIES);
    const ord = this.order.subarray(0, n).sort((x, y) => this.score[y]! - this.score[x]! || x - y).subarray(0, keep).sort((x, y) => m.memTime[base + x]! - m.memTime[base + y]! || x - y);
    for (let q = 0; q < keep; q++) {
      const o = base + ord[q]!;
      this.kind[q] = m.memKind[o]!; this.place[q] = m.memPlace[o]!; this.time[q] = m.memTime[o]!; this.salience[q] = m.memSalience[o]! * 0.7;
    }
    for (let q = 0; q < MEMORIES; q++) {
      const o = base + q, kept = q < keep;
      m.memKind[o] = kept ? this.kind[q]! : 0; m.memPlace[o] = kept ? this.place[q]! : NONE;
      m.memTime[o] = kept ? this.time[q]! : 0; m.memSalience[o] = kept ? this.salience[q]! : 0;
    }
    m.memCount[i] = keep;
    m.memHead[i] = keep % MEMORIES;

    // Traits drift with experience.
    const t = i * TRAITS;
    const nudge = (k: number, by: number): void => { m.traits[t + k] = Math.min(1, Math.max(0, m.traits[t + k]! + by)); };
    nudge(THRIFT, Math.min(0.05, refused * 0.005) - 0.005);
    nudge(SOCIABILITY, Math.min(0.05, met * 0.001) - 0.01);
    nudge(BOLDNESS, alarms > 0 ? -0.05 : 0.005);

    // Relations fade without meetings; the faded are dropped.
    const rb = i * RELATIONS;
    let w = 0;
    for (let r = 0; r < m.relCount[i]!; r++) {
      const weeks = Math.max(0, (tau - m.relSeen[rb + r]!) / REFLECT_EVERY);
      const aff = m.relAffinity[rb + r]! - FADE_PER_WEEK * Math.min(1, weeks);
      if (aff <= 0.01) continue;
      m.relId[rb + w] = m.relId[rb + r]!; m.relAffinity[rb + w] = aff; m.relSeen[rb + w] = m.relSeen[rb + r]!;
      w++;
    }
    for (let r = w; r < m.relCount[i]!; r++) { m.relId[rb + r] = NONE; m.relAffinity[rb + r] = 0; m.relSeen[rb + r] = 0; }
    m.relCount[i] = w;

    const r = agentRandom(s.seed ^ REFLECT_SALT, i, m.reflections[i]!, 0);
    m.reflections[i] = m.reflections[i]! + 1;
    m.nextReflect[i] = tau + REFLECT_EVERY * (0.9 + 0.2 * r);
  }
}
