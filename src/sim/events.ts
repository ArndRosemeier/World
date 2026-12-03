/**
 * World events the commit applies each tick. In M0 only the testbed's dragons: a dragon flies a straight line, and
 * everyone within its radius as it passes takes fright (their choice thinks at once and runs; their plan is
 * redone). The burst of thought it causes is the "dragon storm" the engine must ride out.
 */
import type { DragonFlight } from './genesis';
import { MEM_ALARM, remember } from './mind/memory';
import { mutable, ownMind, positionAt, rewake, type SimState } from './state';
import { TICK } from './time';

/** Where dragon `k` is at time `t` (clamped to its flight), into `out`; returns whether it is in the air then. */
export function dragonAt(state: SimState, k: number, t: number, out: Float64Array | number[]): boolean {
  const d = state.dragons;
  const len = Math.sqrt((d.x1[k]! - d.x0[k]!) ** 2 + (d.z1[k]! - d.z0[k]!) ** 2), dur = len / d.speed[k]!;
  const f = Math.min(1, Math.max(0, (t - d.t0[k]!) / dur));
  out[0] = d.x0[k]! + (d.x1[k]! - d.x0[k]!) * f;
  out[1] = d.z0[k]! + (d.z1[k]! - d.z0[k]!) * f;
  return t >= d.t0[k]! && t <= d.t0[k]! + dur;
}

/**
 * Frightens everyone the dragons pass over during the tick [t, t + TICK). Returns how many took fright. The commit's
 * part: it writes the agents' `due` and their minds.
 */
export function applyDragons(state: SimState, t: number): number {
  if (state.dragonCount === 0) return 0;
  const a = mutable(state).agents, m = ownMind(state);
  const p0 = [0, 0], p1 = [0, 0], q = [0, 0];
  let frightened = 0;
  for (let k = 0; k < state.dragonCount; k++) {
    const startsInAir = dragonAt(state, k, t, p0), endsInAir = dragonAt(state, k, t + TICK, p1);
    if (!startsInAir && !endsInAir) continue;
    const r = state.dragons.radius[k]!, r2 = r * r;
    const sx = p1[0]! - p0[0]!, sz = p1[1]! - p0[1]!, len2 = sx * sx + sz * sz;
    for (let i = 0; i < state.agentCount; i++) {
      positionAt(a, i, t, q);
      // Closest point of this tick's stretch of flight.
      const f = len2 > 0 ? Math.min(1, Math.max(0, ((q[0]! - p0[0]!) * sx + (q[1]! - p0[1]!) * sz) / len2)) : 0;
      const cx = p0[0]! + sx * f, cz = p0[1]! + sz * f;
      if ((q[0]! - cx) ** 2 + (q[1]! - cz) ** 2 > r2) continue;
      if (t - m.alarm[i]! < 600) continue; // still shaken from this pass
      m.alarm[i] = t; m.alarmX[i] = cx; m.alarmZ[i] = cz;
      if (a.due[i]! > t + TICK) a.due[i] = t + TICK;
      if (m.nextPlan[i]! > t + TICK) m.nextPlan[i] = t + TICK;
      rewake(m, a.due, i);
      remember(m, i, MEM_ALARM, -1, t, 1);
      frightened++;
    }
  }
  return frightened;
}

/**
 * The testbed's dragon storm: three passes across the map, an hour apart from `t0`, each frightening everyone within
 * `radius` of its line; an hour after the last it lands in the middle and roars, frightening everyone within
 * `roar` at once (the burst: hundreds of minds replanning in one tick).
 */
export function dragonStorm(size: number, t0: number, radius = 1_500, roar = 4_000): DragonFlight[] {
  const h = size / 2;
  return [
    { t0, x0: -h, z0: -h * 0.6, x1: h, z1: h * 0.4, speed: 40, radius },
    { t0: t0 + 3_600, x0: h * 0.3, z0: -h, x1: -h * 0.2, z1: h, speed: 40, radius },
    { t0: t0 + 7_200, x0: -h, z0: h * 0.5, x1: h, z1: -h * 0.7, speed: 40, radius },
    // The landing: a minute on the spot (60 m at 1 m/s).
    { t0: t0 + 10_800, x0: 0, z0: 0, x1: 60, z1: 0, speed: 1, radius: roar },
  ];
}
