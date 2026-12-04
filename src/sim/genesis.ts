/**
 * Genesis: a new world from a seed. The land is the peninsula (src/land): the places where needs are met lie on its
 * dry land in seeded clusters (water by its rivers and lakes), and the agents start in bands of a few dozen on it.
 */
import { Noise } from '@futuremagic/core';
import { MAP_SIZE, worldLand, type WorldLand } from '../land/world';
import { FATIGUE, HOURS_TO_FULL, HUNGER, NEED_NAMES, NEEDS, THIRST } from './needs';
import { SALT, worldRandom } from './random';
import { DAY, HOUR } from './time';
import { befriend } from './mind/memory';
import { faunaDay, emptyFaunaStats, placeBodies, populate, slotsFor } from './fauna';
import { emptyPeopleStats, peopleDay, peopleSlots, placeFolk, settlePeoples, TRACT_SIDE } from './people';
import { plantFields } from './plants';
import { IDLE, mutable, NONE, ownMind, placeDistance2, RELATIONS, rewake, setLeg, SimState, TRAITS, WANDER } from './state';

export { MAP_SIZE };

export interface GenesisOptions {
  seed: number;
  agents: number;
  /** Side of the square map the peninsula fills, metres (Arnd: 24 km). */
  size?: number;
  /** In SharedArrayBuffers, for worker threads. */
  shared?: boolean;
  /** Dragon flights (the testbed's burst of thought, events.ts `dragonStorm`). */
  dragons?: readonly DragonFlight[];
  /** Whether the world has its animals (fauna.ts); a testbed of minds alone can leave them out. Default: yes. */
  animals?: boolean;
  /** Whether the world has its peoples (people.ts). Default: yes. */
  people?: boolean;
}

export interface DragonFlight {
  t0: number; x0: number; z0: number; x1: number; z1: number;
  /** m/s */
  speed: number;
  /** How close it must pass to frighten someone, metres. */
  radius: number;
}

/**
 * Per kind of place (needs.ts): how many per square kilometre of the peninsula's land, how many at once, stock,
 * regrowth per day, the scale of its clusters, and how near running water or a lake it lies (metres; 0: anywhere).
 */
const PLACE_KINDS = [
  { need: THIRST, perKm2: 1.1, cap: 8, stock: Infinity, regrowPerDay: 0, scale: 5_000, water: 200 },
  { need: HUNGER, perKm2: 7, cap: 4, stock: 12, regrowPerDay: 10, scale: 2_500, water: 0 },
  { need: FATIGUE, perKm2: 2.8, cap: 6, stock: Infinity, regrowPerDay: 0, scale: 4_000, water: 0 },
] as const;

/** Draws of a spot for a place or a band before genesis gives up on the land (loudly). */
const MAX_TRIES = 20_000;

/** Square kilometres of the peninsula's dry land in the map, counted on a 250 m grid. */
export function landArea(w: WorldLand): number {
  const n = Math.round(w.size / 250), step = w.size / n, h = w.size / 2;
  let dry = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (w.onPeninsula(-h + (i + 0.5) * step, -h + (j + 0.5) * step)) dry++;
  return (dry * step * step) / 1e6;
}

/** Test agents per band (contiguous ids). */
export const TEST_BAND = 25;

export function genesis(o: GenesisOptions): SimState {
  const size = o.size ?? MAP_SIZE, seed = o.seed >>> 0, land = worldLand(seed, size), km2 = landArea(land);
  const counts = PLACE_KINDS.map((k) => Math.round(k.perKm2 * km2));
  const placeCount = counts.reduce((s, c) => s + c, 0);
  const dragons = o.dragons ?? [];
  const site = land.site, slots = o.animals === false ? { animals: 0, groups: 0 } : slotsFor(km2);
  const folk = o.people === false ? { persons: 0, bands: 0, sites: 0 } : peopleSlots();
  const state = SimState.allocate({
    seed, size, agents: o.agents, places: placeCount, dragons: dragons.length, fieldSide: site.n, animalSlots: slots.animals, groupSlots: slots.groups, entry: entryOf(land),
    personSlots: folk.persons, bandSlots: folk.bands, siteSlots: folk.sites, tractSide: folk.persons > 0 ? Math.round(size / TRACT_SIDE) : 0,
  }, o.shared ?? false);
  plantFields(state, site);
  // Day 0's step runs here (the commit runs day 1's at its start).
  const fauna = emptyFaunaStats();
  if (slots.animals > 0) {
    populate(state);
    faunaDay(state, 0, fauna);
    placeBodies(state, 0, false);
  }
  if (folk.persons > 0) {
    settlePeoples(state);
    peopleDay(state, 0, emptyPeopleStats(), fauna);
    placeFolk(state, 0, false);
  }
  const m = mutable(state), p = m.places, a = m.agents, mind = ownMind(state);
  dragons.forEach((d, k) => {
    m.dragons.t0[k] = d.t0; m.dragons.x0[k] = d.x0; m.dragons.z0[k] = d.z0; m.dragons.x1[k] = d.x1; m.dragons.z1[k] = d.z1;
    m.dragons.speed[k] = d.speed; m.dragons.radius[k] = d.radius;
  });
  const half = size / 2;
  let draw = 0;
  const roll = (): number => worldRandom(seed, SALT.genesis, draw++, 0);

  /** A spot on the peninsula's dry land (and by water, if asked), or a loud error if the land has none. */
  const spot = (what: string, water: number, accept: (x: number, z: number) => boolean): [number, number] => {
    for (let tries = 0; tries < MAX_TRIES; tries++) {
      const x = (roll() * 2 - 1) * half, z = (roll() * 2 - 1) * half;
      if (land.onPeninsula(x, z) && (!water || land.byWater(x, z, water)) && accept(x, z)) return [x, z];
    }
    throw new Error(`genesis: no spot for ${what} on the peninsula of seed ${seed} (${size} m) in ${MAX_TRIES} tries`);
  };

  // Places: rejection sampling against a noise field per kind, so springs, berry patches and shelters each cluster.
  let j = 0;
  PLACE_KINDS.forEach((k, ki) => {
    const noise = new Noise(seed ^ (0x9e37 * (ki + 1)));
    for (let c = 0; c < counts[ki]!; c++, j++) {
      let tries = 0;
      const [x, z] = spot(`a place to meet ${NEED_NAMES[k.need]}`, k.water, (x, z) => {
        const dense = 0.15 + 0.85 * Math.max(0, noise.fbm2(x / k.scale, z / k.scale, 3) * 0.5 + 0.5);
        return roll() < dense || ++tries > 50;
      });
      p.x[j] = x; p.z[j] = z; p.kind[j] = k.need; p.cap[j] = k.cap; p.claims[j] = 0;
      p.stock[j] = Number.isFinite(k.stock) ? k.stock * (0.5 + 0.5 * roll()) : Infinity;
      p.stockMax[j] = k.stock; p.stockAt[j] = 0; p.regrow[j] = k.regrowPerDay / 86_400;
    }
  });

  // Agents: bands around seeded centres, needs part-way up, start times spread over the first ten minutes. A band
  // knows the nearest place of each kind to its centre.
  let bx = 0, bz = 0;
  const known = new Int32Array(NEEDS);
  for (let i = 0; i < o.agents; i++) {
    if (i % TEST_BAND === 0) {
      [bx, bz] = spot('a band', 0, () => true);
      for (let k = 0; k < NEEDS; k++) known[k] = nearest(state, k, bx, bz);
    }
    // Round the band's middle, on land (a band on a cape keeps to it; one that finds none stands at the middle).
    let x = bx, z = bz;
    for (let tries = 0; tries < 64; tries++) {
      const r = 150 * Math.sqrt(roll()), ang = 2 * Math.PI * roll();
      if (land.onPeninsula(bx + r * Math.cos(ang), bz + r * Math.sin(ang))) { x = bx + r * Math.cos(ang); z = bz + r * Math.sin(ang); break; }
    }
    setLeg(a, i, x, z, 0, x, z, 0);
    a.due[i] = 600 * roll();
    a.mode[i] = IDLE; a.act[i] = WANDER; a.target[i] = NONE; a.refused[i] = NONE; a.thinks[i] = 0;
    a.band[i] = Math.floor(i / TEST_BAND);
    a.speed[i] = 1.1 + 0.4 * roll();
    for (let k = 0; k < NEEDS; k++) {
      a.needRate[i * NEEDS + k] = 0.85 + 0.3 * roll();
      a.needAt[i * NEEDS + k] = -roll() * 0.7 * HOURS_TO_FULL[k]! * HOUR;
      a.known[i * NEEDS + k] = known[k]!;
      mind.planPlace[i * NEEDS + k] = known[k]!;
      mind.heard[i * NEEDS + k] = NONE;
    }
    // The slow layers start spread over their periods, so they do not all think in the first tick.
    mind.nextPlan[i] = 6 * HOUR * roll();
    mind.nextSocial[i] = 2.4 * HOUR * roll();
    mind.nextReflect[i] = 7 * DAY * roll();
    mind.alarm[i] = -Infinity;
    mind.askedAt[i] = -1;
    rewake(mind, a.due, i);
    for (let k = 0; k < TRAITS; k++) mind.traits[i * TRAITS + k] = 0.2 + 0.6 * roll();
    for (let r = 0; r < RELATIONS; r++) mind.relId[i * RELATIONS + r] = NONE;
  }
  // Everyone starts knowing a few of its band, a little.
  for (let i = 0; i < o.agents; i++) {
    const band0 = a.band[i]! * TEST_BAND, size = Math.min(TEST_BAND, o.agents - band0);
    for (let n = 0; n < 4 && size > 1; n++) {
      const other = band0 + Math.floor(roll() * size);
      if (other !== i) befriend(mind, i, other, 0.3, 0);
    }
  }
  return state;
}


/** Where wanderers come onto the peninsula: the first dry land south of the neck's saddle. */
function entryOf(land: WorldLand): [number, number] {
  const [x] = land.coast.saddle;
  for (let z = land.saddleZ + 100; z < land.saddleZ + 6_000; z += 100) if (land.onPeninsula(x, z)) return [x, z];
  throw new Error(`genesis: no dry land within 6 km south of the neck's saddle (seed ${land.seed})`);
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
