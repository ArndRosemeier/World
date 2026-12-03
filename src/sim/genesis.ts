/**
 * Genesis: a new world from a seed. For M0 the land is a flat square (M1 brings the peninsula); the places where
 * needs are met lie in seeded clusters, and the agents start in bands of a few dozen.
 */
import { Noise } from '@futuremagic/core';
import { FATIGUE, HOURS_TO_FULL, HUNGER, NEEDS, THIRST } from './needs';
import { SALT, worldRandom } from './random';
import { DAY, HOUR } from './time';
import { befriend } from './mind/memory';
import { IDLE, mutable, NONE, ownMind, placeDistance2, RELATIONS, rewake, SimState, TRAITS, WANDER } from './state';

export interface GenesisOptions {
  seed: number;
  agents: number;
  /** Side of the square map, metres (Arnd: 24 km). */
  size?: number;
  /** In SharedArrayBuffers, for worker threads. */
  shared?: boolean;
  /** Dragon flights (the testbed's burst of thought, events.ts `dragonStorm`). */
  dragons?: readonly DragonFlight[];
}

export interface DragonFlight {
  t0: number; x0: number; z0: number; x1: number; z1: number;
  /** m/s */
  speed: number;
  /** How close it must pass to frighten someone, metres. */
  radius: number;
}

export const MAP_SIZE = 24_000;

/** Per kind of place (needs.ts): how many per square kilometre, how many at once, stock, regrowth per day. */
const PLACE_KINDS = [
  { need: THIRST, perKm2: 0.55, cap: 8, stock: Infinity, regrowPerDay: 0, scale: 5_000 },
  { need: HUNGER, perKm2: 3.5, cap: 4, stock: 12, regrowPerDay: 10, scale: 2_500 },
  { need: FATIGUE, perKm2: 1.4, cap: 6, stock: Infinity, regrowPerDay: 0, scale: 4_000 },
] as const;

/** Agents per band (contiguous ids). */
export const BAND = 25;

export function genesis(o: GenesisOptions): SimState {
  const size = o.size ?? MAP_SIZE, seed = o.seed >>> 0, km2 = (size / 1000) ** 2;
  const counts = PLACE_KINDS.map((k) => Math.round(k.perKm2 * km2));
  const placeCount = counts.reduce((s, c) => s + c, 0);
  const dragons = o.dragons ?? [];
  const state = SimState.allocate(seed, size, o.agents, placeCount, dragons.length, o.shared ?? false);
  const m = mutable(state), p = m.places, a = m.agents, mind = ownMind(state);
  dragons.forEach((d, k) => {
    m.dragons.t0[k] = d.t0; m.dragons.x0[k] = d.x0; m.dragons.z0[k] = d.z0; m.dragons.x1[k] = d.x1; m.dragons.z1[k] = d.z1;
    m.dragons.speed[k] = d.speed; m.dragons.radius[k] = d.radius;
  });
  const half = size / 2;
  let draw = 0;
  const rnd = (): number => worldRandom(seed, SALT.genesis, draw++, 0);

  // Places: rejection sampling against a noise field per kind, so springs, berry patches and shelters each cluster.
  let j = 0;
  PLACE_KINDS.forEach((k, ki) => {
    const noise = new Noise(seed ^ (0x9e37 * (ki + 1)));
    for (let c = 0; c < counts[ki]!; c++, j++) {
      let x = 0, z = 0;
      for (let tries = 0; ; tries++) {
        x = (rnd() * 2 - 1) * half; z = (rnd() * 2 - 1) * half;
        const dense = 0.15 + 0.85 * Math.max(0, noise.fbm2(x / k.scale, z / k.scale, 3) * 0.5 + 0.5);
        if (rnd() < dense || tries > 50) break;
      }
      p.x[j] = x; p.z[j] = z; p.kind[j] = k.need; p.cap[j] = k.cap; p.claims[j] = 0;
      p.stock[j] = Number.isFinite(k.stock) ? k.stock * (0.5 + 0.5 * rnd()) : Infinity;
      p.stockMax[j] = k.stock; p.stockAt[j] = 0; p.regrow[j] = k.regrowPerDay / 86_400;
    }
  });

  // Agents: bands around seeded centres, needs part-way up, start times spread over the first ten minutes. A band
  // knows the nearest place of each kind to its centre.
  let bx = 0, bz = 0;
  const known = new Int32Array(NEEDS);
  for (let i = 0; i < o.agents; i++) {
    if (i % BAND === 0) {
      bx = (rnd() * 2 - 1) * half * 0.9; bz = (rnd() * 2 - 1) * half * 0.9;
      for (let k = 0; k < NEEDS; k++) known[k] = nearest(state, k, bx, bz);
    }
    const r = 150 * Math.sqrt(rnd()), ang = 2 * Math.PI * rnd();
    const x = bx + r * Math.cos(ang), z = bz + r * Math.sin(ang);
    a.x0[i] = x; a.z0[i] = z; a.t0[i] = 0; a.x1[i] = x; a.z1[i] = z; a.t1[i] = 0;
    a.due[i] = 600 * rnd();
    a.mode[i] = IDLE; a.act[i] = WANDER; a.target[i] = NONE; a.refused[i] = NONE; a.thinks[i] = 0;
    a.band[i] = Math.floor(i / BAND);
    a.speed[i] = 1.1 + 0.4 * rnd();
    for (let k = 0; k < NEEDS; k++) {
      a.needRate[i * NEEDS + k] = 0.85 + 0.3 * rnd();
      a.needAt[i * NEEDS + k] = -rnd() * 0.7 * HOURS_TO_FULL[k]! * HOUR;
      a.known[i * NEEDS + k] = known[k]!;
      mind.planPlace[i * NEEDS + k] = known[k]!;
      mind.heard[i * NEEDS + k] = NONE;
    }
    // The slow layers start spread over their periods, so they do not all think in the first tick.
    mind.nextPlan[i] = 6 * HOUR * rnd();
    mind.nextSocial[i] = 2.4 * HOUR * rnd();
    mind.nextReflect[i] = 7 * DAY * rnd();
    mind.alarm[i] = -Infinity;
    mind.askedAt[i] = -1;
    rewake(mind, a.due, i);
    for (let k = 0; k < TRAITS; k++) mind.traits[i * TRAITS + k] = 0.2 + 0.6 * rnd();
    for (let r = 0; r < RELATIONS; r++) mind.relId[i * RELATIONS + r] = NONE;
  }
  // Everyone starts knowing a few of its band, a little.
  for (let i = 0; i < o.agents; i++) {
    const band0 = a.band[i]! * BAND, size = Math.min(BAND, o.agents - band0);
    for (let n = 0; n < 4 && size > 1; n++) {
      const other = band0 + Math.floor(rnd() * size);
      if (other !== i) befriend(mind, i, other, 0.3, 0);
    }
  }
  return state;
}


/** The place of kind `k` nearest to (x, z), or NONE if there is none (lowest id on a tie). */
function nearest(state: SimState, k: number, x: number, z: number): number {
  const p = state.places;
  let best = NONE, bestD = Infinity;
  for (let j = 0; j < state.placeCount; j++) {
    if (p.kind[j] !== k) continue;
    const d = placeDistance2(p, j, x, z);
    if (d < bestD) { bestD = d; best = j; }
  }
  return best;
}
