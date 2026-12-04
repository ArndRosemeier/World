/**
 * The animals in the living world: each body thinks when it is due (the think phase, in the shards, against the frozen
 * state) and appends one intent; the commit moves it. Simpler minds than the people's: a reflex and a choice, and the
 * plan is their group's (fauna.ts, one plan a day for the herd or pack).
 *
 *  - Reflex: when its group is attacked it runs from the hunters; when its group hunts, it chases the one singled
 *    out, and after a kill it feeds by the carcass. The hunt's end was drawn by the day's step; the chase shows it.
 *  - Choice: it keeps with its group's middle (catching up, walking with the group when the group moves), grazes in
 *    short walks and long pauses while its kind is about, and lies down to rest when it is not.
 *
 * Nothing here changes an animal's life: births, deaths and the group's way are the day's step's, so a history run
 * that skips the bodies reaches the same animals.
 */
import { DASH, Intents, PAUSE, STROLL } from './intents';
import { inDen, DEAD, GRAZING, RESTING } from './fauna';
import { agentRandom, SALT, saltedSeed } from './random';
import { CREPUSCULAR, NOCTURNAL, SPECIES, type Species } from './species';
import { EMPTY, movingAt, NONE, positionAt, type SimState } from './state';
import { DAY, HOUR, TICK, yearsAt } from './time';

/** How long the hunters chase, and the hunted run, game seconds. */
export const CHASE = 90;
/** How often a chaser looks again where its quarry is, game seconds. */
const AIM = 8;
/** How long after a kill the hunters stay by the carcass, game seconds. */
export const FEED = 6 * HOUR;

/** Whether a kind is about (grazing, hunting) at hour `h` of the day; otherwise it rests. */
export function activeAt(sp: Species, h: number): boolean {
  if (sp.activity === CREPUSCULAR) return (h >= 4 && h < 9) || (h >= 17 && h < 23);
  if (sp.activity === NOCTURNAL) return h >= 19 || h < 5;
  return h >= 7 && h < 18;
}

/** Hours from hour `h` until the kind is next about (0 if it is). */
function untilActive(sp: Species, h: number): number {
  for (let d = 0; d < 24; d += 0.25) if (activeAt(sp, (h + d) % 24)) return d;
  return 24;
}

export class Beasts {
  private readonly pos = new Float64Array(2);
  private readonly mid = new Float64Array(2);
  private readonly tgt = new Float64Array(2);
  private readonly seed: number;

  constructor(readonly state: SimState) {
    this.seed = saltedSeed(state.seed, SALT.beast);
  }

  /** Think for animal slots [lo, hi) due before the end of the tick that starts at the state's clock. */
  shard(lo: number, hi: number, out: Intents): void {
    const s = this.state, B = s.bodies, t = s.t, end = t + TICK;
    for (let i = lo; i < hi; i++) {
      const d = B.due[i]!;
      if (d >= end) continue;
      this.one(i, d > t ? d : t, out);
    }
  }

  private rnd(i: number, n: number): number {
    return agentRandom(this.seed, i, this.state.bodies.thinks[i]!, n);
  }

  private one(i: number, tau: number, out: Intents): void {
    const s = this.state, A = s.animals, B = s.bodies, G = s.groups, id = s.agentCount + i;
    if (A.species[i] === EMPTY || tau >= A.diesAt[i]!) { out.push(id, PAUSE, Infinity, DEAD, tau); return; }
    if (tau < A.born[i]!) { out.push(id, PAUSE, A.born[i]! - tau, RESTING, tau); return; }
    const sp = SPECIES[A.species[i]!]!, g = A.group[i]!, pos = this.pos, mid = this.mid, tgt = this.tgt;
    positionAt(B, i, tau, pos);
    positionAt(G, g, tau, mid);

    // Reflex: the hunt.
    const ta = G.attackAt[g]!, v = G.victim[g]!;
    if (v !== NONE && tau >= ta && tau < ta + CHASE && A.diesAt[v]! > ta) {
      // Its group hunts: after the one singled out, where it will be a moment from now.
      positionAt(B, v, Math.min(tau + AIM, A.diesAt[v]!), tgt);
      out.push(id, DASH, tgt[0]!, tgt[1]!, tau);
      return;
    }
    if (v !== NONE && G.kill[g] === 1 && tau >= A.diesAt[v]! && tau < A.diesAt[v]! + FEED) {
      // A kill: to the carcass, and eat.
      positionAt(B, v, A.diesAt[v]!, tgt);
      const ang = 2 * Math.PI * this.rnd(i, 0), x = tgt[0]! + 2.5 * Math.cos(ang), z = tgt[1]! + 2.5 * Math.sin(ang);
      if (Math.hypot(x - pos[0]!, z - pos[1]!) > 4) out.push(id, STROLL, x, z, tau);
      else out.push(id, PAUSE, (20 + 40 * this.rnd(i, 1)) * 60, GRAZING, tau);
      return;
    }
    const alarm = G.alarmAt[g]!, h = G.hunter[g]!;
    if (tau >= alarm && tau < alarm + CHASE && h !== NONE) {
      // Its group is attacked: away from the hunters (the one singled out runs until it is caught, or gets away).
      positionAt(G, h, tau, tgt);
      let ax = pos[0]! - tgt[0]!, az = pos[1]! - tgt[1]!;
      const len = Math.hypot(ax, az) || 1, jit = (this.rnd(i, 2) - 0.5) * 1.2;
      const c = Math.cos(jit), sn = Math.sin(jit);
      [ax, az] = [(ax * c - az * sn) / len, (ax * sn + az * c) / len];
      const run = sp.run * (alarm + CHASE - tau) * (0.7 + 0.3 * this.rnd(i, 3));
      out.push(id, DASH, this.clampX(pos[0]! + ax * run), this.clampX(pos[1]! + az * run), tau);
      return;
    }

    // Choice: keep with the group; graze or rest.
    const day = Math.floor(tau / DAY), hour = (tau - day * DAY) / HOUR;
    const fy = yearsAt(tau) % 1;
    const spot = this.placeInGroup(i, day, sp.spread);
    const moving = movingAt(G, g, tau);
    const away = Math.hypot(pos[0]! - mid[0]!, pos[1]! - mid[1]!);
    if (moving) {
      // With the group: towards where its middle will be in five minutes (a bird flies with its flock).
      positionAt(G, g, Math.min(G.t1[g]!, tau + 300), tgt);
      out.push(id, sp.flies || away > 400 ? DASH : STROLL, tgt[0]! + spot[0]!, tgt[1]! + spot[1]!, tau);
      return;
    }
    if (away > Math.max(4 * sp.spread, 200)) {
      out.push(id, away > 600 ? DASH : STROLL, mid[0]! + spot[0]!, mid[1]! + spot[1]!, tau);
      return;
    }
    if (!inDen(sp, fy) && (activeAt(sp, hour) || (G.attackAt[g]! > tau && G.attackAt[g]! - tau < HOUR))) {
      if (B.mode[i] === GRAZING) {
        // A few steps on, staying within the group's spread.
        const ang = 2 * Math.PI * this.rnd(i, 4), step = 10 + 40 * this.rnd(i, 5);
        let x = pos[0]! + step * Math.cos(ang), z = pos[1]! + step * Math.sin(ang);
        if (Math.hypot(x - mid[0]!, z - mid[1]!) > sp.spread) { x = mid[0]! + spot[0]!; z = mid[1]! + spot[1]!; }
        out.push(id, STROLL, x, z, tau);
      } else out.push(id, PAUSE, (5 + 15 * this.rnd(i, 6)) * 60, GRAZING, tau);
      return;
    }
    const sleep = Math.max(10 * 60, Math.min(untilActive(sp, hour) * HOUR, (30 + 60 * this.rnd(i, 7)) * 60));
    out.push(id, PAUSE, sleep, RESTING, tau);
  }

  /** Its place in the group for the day: an offset from the middle, within the kind's spread. */
  private placeInGroup(i: number, day: number, spread: number): [number, number] {
    const a = 2 * Math.PI * agentRandom(this.seed, i, -1 - day, 0), r = spread * Math.sqrt(agentRandom(this.seed, i, -1 - day, 1));
    return [r * Math.cos(a), r * Math.sin(a)];
  }

  private clampX(v: number): number {
    const h = this.state.size / 2 - 1;
    return v < -h ? -h : v > h ? h : v;
  }
}
