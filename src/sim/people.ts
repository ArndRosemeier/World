/**
 * The people's lives: a world system of the commit, one step at the start of every game day (`peopleDay`), after the
 * animals' day, and the same step in history (`passTime`). As the animals' (fauna.ts, ledger row 23): the step reads
 * only lives, bands, sites, tracts, the fields and the animals' lives, never where the bodies stand (the living
 * world's detail, folk.ts), so a living run and a history run of the same days give the same people.
 *
 * Villages are not placed: they come of bands feeding themselves. A day's step, for the day [t0, t0 + DAY):
 *  1. who lives: the dead free their slots; the living are sorted by band and counted (hands, mouths, a grown man);
 *  2. the wild food in every tract grows by its season and spoils (TRACT `stock`);
 *  3. each band feeds (in a seeded order): its foragers gather from the tracts within reach, nearest and richest first,
 *     as far as their hands go; its hunters may bring down an animal; it traps the small grazers; at harvest its
 *     site's fields come in. It eats what it needs, stores what keeps (much more under a roof), and goes short when
 *     there is not enough;
 *  4. each person: condition follows feeding; a death when the risk run since birth passes a threshold drawn then
 *     (age, illness, hunger, cold without a roof); women have children, more often in a band that has settled;
 *  5. bands too big split (mothers keep their children; the new band starts at the same site), too small join
 *     another of their faction;
 *  6. each band plans as one: it stays, or moves its camp to the best place it knows (the sites of its faction, its own
 *     huts among them, and new ground in reach): food in reach for its mouths, fresh water, the land its people like,
 *     a roof in winter, its fields until the harvest, and keeping clear of folk it fears. Where it means to stay it
 *     builds huts; where it has stayed, it tills fields in spring;
 *  7. sites: who lives there and how much of the year; a site lived in the year round by enough people under their
 *     own roofs is a village; huts fall where nobody lives, fields go back to the wild, empty camps are let go.
 *
 * Every random number is a hash of the seed, the person, band or site and the day (random.ts). The step keeps nothing
 * outside the state from one day to the next: its cache (`Kin`) is made from the state again (the tracts' yields from
 * the plant step's cover, the day's tallies each day), so a copy of the state goes on as the original.
 */
import { clamp, hash32, smoothstep } from '@futuremagic/core';
import { placeWithGroups } from './bodies';
import { huntedByPeople, meatOn, type FaunaStats } from './fauna';
import { aliveAt, birthAt, box, buildSat, cellAtPoint, cellsByCoarse, Draws, feedCondition, FEMALE, hungerOf, MALE, oldAge, newLife, riskDay, takeSlot, woodsLike, zeros, type Brood, type Slots } from './life';
import { CONES, FACTION_COUNT, FOOD, FOODS, NUTS, PEOPLE_COUNT, PEOPLES, ROOTS, BERRIES, SHORE, FISH, STANDING, type People } from './peoples';
import { BROADLEAF, GRASS, HEATH, PINE, PLANT_STEP } from './plants';
import { SALT, saltedSeed, streamRandom } from './random';
import { SPECIES_COUNT, speciesIndex } from './species';
import { EMPTY, GUILDS, mutable, NONE, setLeg, type PublicColumns, type SimState } from './state';
import { DAY, HOUR, YEAR, yearsAt } from './time';

/** Why a person died (PERSON `cause`). */
export const DEATHS = ['', 'old age', 'hunger', 'illness or mishap', 'cold'] as const;
export const D_OLD = 1, D_HUNGER = 2, D_ILL = 3, D_COLD = 4;

/** What a band's plan for the day is for (BAND `purpose`). */
export const PLANS = ['staying on good food', 'moving to better food', 'going back to its huts', 'making camp on new ground', 'staying by its fields', 'building to stay', 'keeping clear of folk it fears', 'joining a band of its people', 'new: split from a band grown too big'] as const;
export const B_STAY = 0, B_MOVE = 1, B_HOME = 2, B_NEW = 3, B_FIELDS = 4, B_BUILD = 5, B_FEAR = 6, B_JOIN = 7, B_SPLIT = 8;

/** A tract's side, metres: the grid the people's food is counted on (the animals' too: fauna.ts `COARSE`). */
export const TRACT_SIDE = 1_000;

/** Rations a grown forager gathers in a day at best, near camp; a child's hands count this much of a grown one's. */
const HANDS = 3, CHILD_HANDS = 0.25;
/** A ration gathered this far from camp costs twice the work of one at the camp, metres. */
const LABOUR = 2_500;
/** The share of a tract's standing food one band may take in a day. */
const MAX_TAKE = 0.35;
/** Rations a head a band carries when it moves, and keeps under its own roofs. */
const CARRY = 12, STORE = 180;
/**
 * The share of a store that spoils in a day: out in the open, and under a roof (dried, in pits and lofts). Under a roof
 * about a sixth is lost in a year, inside the 5–20% that traditional granaries lose to pests and rot (FAO; ledger row 32).
 */
const SPOIL = 1 / 40, SPOIL_ROOFED = 1 / 2000;
/** In a plan, a place's standing food counts as food over this many days. */
const HORIZON = 30;
/** Deaths a year of hunger at condition 0 (none above `WELL_FED`). */
const STARVE = 3, WELL_FED = 0.7;
/** Extra deaths a year at the depth of winter without a roof (a baby's; the old take half, the grown a fifth). */
const COLD = 1.2;
/** Small grazers a grown hand traps in a day where they are thick; grazers a hectare at which it is half that. */
const TRAP = 0.3, TRAP_HALF = 0.8;
/** Rations in a kilogram of meat. */
const MEAT = 0.6;
/** Rations a hectare under crops gives at harvest (deep soil), and when in the year it is sown and reaped. */
const CROP = 700;
export const SOW: readonly [number, number] = [0.22, 0.34];
export const HARVEST = 0.64;
/** Hectares a grown hand tills in a day of the sowing season (woods take three times the work), and a head's share of fields a site wants. */
const TILL = 0.012, TILL_HEAD = 0.4;
/** How far a site's fields lie from it, metres. */
const FIELD_REACH = 900;
/** The share of a field the wild takes back in a year nobody tends it. */
const FALLOW = 0.4;
/** Years a hut stands with nobody living in it, on average. */
const HUT_YEARS = 8;
/** A village: people living there, huts standing, and the share of the year it is lived in; it stops being one below the second set. */
const VILLAGE = { people: 30, huts: 5, occupied: 0.85 } as const;
const NO_VILLAGE = { people: 12, occupied: 0.5 } as const;
/** How far a band knows the land and the sites of its faction, metres; how many of the best tracts at a glance it weighs in full. */
const SEE = 12_000, TOP = 5;
/** How far round its band's camp a body sleeps and sits, metres (folk.ts, `placeFolk`). */
export const CAMP_SPREAD = 25;
/** Metres from fresh water (a river's bank, a lake) a camp's middle keeps: its people and huts stand on dry ground. */
const DRY = 60;
/** Kilometres from a tract to the tracts round it within `SEE` (by their offset). */
const AWAY = ((): Float64Array => {
  const R = Math.ceil(SEE / TRACT_SIDE), w = 2 * R + 1, out = new Float64Array(w * w);
  for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) out[j * w + i] = (Math.hypot(i - R, j - R) * TRACT_SIDE) / 1_000;
  return out;
})();
/** Days between a fed band's thoughts about its camp. */
const RETHINK = 3;
/** A band moves only for a place this much better (a share, and a margin), less a little for every kilometre. */
const BETTER = 1.12, MARGIN = 0.04, PER_KM = 0.012;
/** How far a band too small looks for another of its faction to join, and how far it fears folk it fears, metres. */
const JOIN = 15_000, FEAR = 5_000;
/** An existing site this close to a chosen spot is camped at instead of a new one, metres. */
const SAME_SITE = 400;
/** Grown members' days of work a band puts into huts in a day it builds (half their time). */
const BUILD = 0.5;
/** The share of a hut's work that fells and hauls its timber (for a people that needs any: `People.timber`). */
export const FELL = 0.3;
/** Years the woods take to grow back over a clearing nobody keeps (its felled trees, per day: REGROW_DAY). */
const REGROW_YEARS = 25, REGROW_DAY = Math.exp(-1 / (REGROW_YEARS * 365));
/** When a moving band sets off, hours after midnight, and how much slower than its people's walk it goes (children, loads). */
const DEPART = 8, LADEN = 0.8;

/** What the people did, added up (CommitStats `people`). */
export interface PeopleStats {
  /** Per people. */
  births: number[];
  /** Per people and cause: `died[p * DEATHS.length + cause]`. */
  died: number[];
  /** Rations gathered, hunted, trapped and harvested. */
  gathered: number;
  hunted: number;
  trapped: number;
  harvested: number;
  /** Animals killed by people, per kind. */
  kills: number[];
  /** Huts built, hectares tilled, sites made, camps moved, bands split and joined, villages founded and given up. */
  huts: number;
  tilled: number;
  sites: number;
  moves: number;
  splits: number;
  joins: number;
  villages: number;
  lost: number;
  /** Trees felled for timber and firewood. */
  felled: number;
}

export function emptyPeopleStats(): PeopleStats {
  return {
    births: zeros(PEOPLE_COUNT), died: zeros(PEOPLE_COUNT * DEATHS.length),
    gathered: 0, hunted: 0, trapped: 0, harvested: 0, kills: zeros(SPECIES_COUNT),
    huts: 0, tilled: 0, sites: 0, moves: 0, splits: 0, joins: 0, villages: 0, lost: 0, felled: 0,
  };
}

/** Slots for a world's people: room for about thirty times the start's, past any carrying capacity of the land. */
export function peopleSlots(): { persons: number; bands: number; sites: number } {
  return { persons: 32_768, bands: 2_048, sites: 4_096 };
}

// --- The cache ------------------------------------------------------------------------------------------------------

interface Kin {
  /** Tracts a side, field cells a tract side, tracts in all, a summed-area table's size. */
  ts: number; per: number; tracts: number; sat: number;
  /** The plant step the yields were made for. */
  capStep: number;
  /** Land hectares by tract (south of the neck's saddle: where people live). */
  land: Int32Array; landStart: Int32Array;
  /** Per tract: the hectare a camp stands on (by the freshest water), and how far that water is (m). */
  campK: Int32Array; water: Float64Array;
  /** Per tract and food: rations a year (from the fields' cover, the shore, the rivers and lakes); the shore's and the
   *  fresh water's, which never change, apart (`waters`, two a tract). */
  yield: Float64Array; waters: Float64Array;
  /** Per people and land hectare (as `land`): how its people like the hectare's lie (heights, coast, rock), its woods apart. */
  lie: Float32Array;
  /** Per people and tract: how its people like the tract's land (`likes`), with its woods as the fields hold them; and the
   *  tract as a camp at a glance (`fit`: its water and that liking). */
  likes: Float64Array; fit: Float64Array;
  /** Per people and tract, as the day's plans begin: what the land in reach offers it (`offerNear`), and the mouths of the
   *  bands near (`crowd`): the glance over new ground (the bands moving that day are weighed when it is weighed in full). */
  near: Float64Array; crowd: Float64Array;
  /** Per people: a summed-area table of what each tract offers it today in rations a day (regrowth and standing food over `HORIZON`). */
  offer: Float64Array; tmp: Float64Array;
  /** The bands' mouths (rations a day) by the tract of their camp, and its summed-area table: who else eats near a place.
   *  A band that moves moves its mouths at once, so the bands planning after it see where it went. */
  eaters: Float64Array; mouths: Float64Array;
  /** Today's share of a year's yield that grows, per food. */
  grows: Float64Array;
  /** The living by band (and a cursor to fill them); per band its count, hands, mouths (rations a day), grown men. */
  members: Int32Array; start: Int32Array; fill: Int32Array; count: Int32Array; hands: Float64Array; need: Float64Array; men: Int32Array;
  /** Per person, the side of a band's split its household goes to (set for the heads of households of the band splitting). */
  side: Uint8Array;
  /** Per site: bands and people there today. */
  siteBands: Int32Array; siteDwellers: Int32Array;
  /** The bands in today's order (a seeded shuffle), and how many. */
  order: Int32Array; orderN: number;
  /** Per people, how its hunters like each kind of game. */
  game: Float64Array;
  /** A plan's best tracts at a glance, and their values. */
  top: Int32Array; topV: Float64Array;
  personAt: Slots; bandAt: Slots; siteAt: Slots;
  /** Where new people go (life.ts `newLife`). */
  brood: Brood;
  /** The world seed under the lives', the bands' and the hunts' salts. */
  life: number; band: number; hunt: number;
  m: PublicColumns;
}

const KIN = new WeakMap<SimState, Kin>();

function kinOf(state: SimState): Kin {
  let k = KIN.get(state);
  if (k) return k;
  const per = Math.round(TRACT_SIDE / state.fieldCell), n = state.fieldSide;
  if (Math.abs(per * state.fieldCell - TRACT_SIDE) > 1e-6 || n % per !== 0) throw new Error(`people: the fields (${n} cells of ${state.fieldCell} m) do not split into ${TRACT_SIDE} m tracts`);
  const ts = n / per, tracts = ts * ts, sat = (ts + 1) * (ts + 1);
  if (ts !== state.tractSide) throw new Error(`people: ${ts} tracts a side, the state holds ${state.tractSide}`);
  const field = state.field, h = state.size / 2, north = state.shared.entry[1];
  const lives = (q: number): boolean => field.land[q] === 1 && -h + (Math.floor(q / n) + 0.5) * state.fieldCell >= north;
  const { land, start: landStart } = cellsByCoarse(n, per, ts, lives);
  // A tract's camp: the hectare nearest fresh water whose middle lies at least DRY from it (its tents and huts stand on
  // dry ground, not in the river), else the driest.
  const campK = new Int32Array(tracts).fill(NONE), water = new Float64Array(tracts).fill(Infinity), wet = (w: number): number => (w >= DRY ? w : 1e9 - w);
  for (let c = 0; c < tracts; c++) {
    for (let q = landStart[c]!; q < landStart[c + 1]!; q++) {
      const at = land[q]!, w = field.water[at]!;
      if (campK[c] === NONE || wet(w) < wet(water[c]!)) { water[c] = w; campK[c] = at; }
    }
  }
  const waters = new Float64Array(2 * tracts), cell = (state.fieldCell * state.fieldCell) / 1e6;
  for (let c = 0; c < tracts; c++) {
    for (let q = landStart[c]!; q < landStart[c + 1]!; q++) {
      const at = land[q]!;
      waters[2 * c] += (1 - smoothstep(100, 400, field.shore[at]!)) * FOOD[SHORE]!.yield * cell;
      waters[2 * c + 1] += (1 - smoothstep(80, 300, field.water[at]!)) * FOOD[FISH]!.yield * cell;
    }
  }
  const lie = new Float32Array(PEOPLE_COUNT * land.length);
  PEOPLES.forEach((p, i) => { for (let q = 0; q < land.length; q++) lie[i * land.length + q] = lieLike(p, field, land[q]!); });
  const game = new Float64Array(PEOPLE_COUNT * SPECIES_COUNT);
  PEOPLES.forEach((p, i) => { for (const [key, like] of Object.entries(p.game)) game[i * SPECIES_COUNT + speciesIndex(key)] = like; });
  const B = state.bandSlots, m = mutable(state), count = new Int32Array(B), personAt = { next: 0, top: state.personSlots }, life = saltedSeed(state.seed, SALT.people);
  k = {
    ts, per, tracts, sat, capStep: Number.NaN, land, landStart, campK, water, lie,
    yield: new Float64Array(tracts * FOODS), waters, likes: new Float64Array(PEOPLE_COUNT * tracts), fit: new Float64Array(PEOPLE_COUNT * tracts),
    near: new Float64Array(PEOPLE_COUNT * tracts), crowd: new Float64Array(PEOPLE_COUNT * tracts),
    offer: new Float64Array(PEOPLE_COUNT * sat), tmp: new Float64Array(tracts), eaters: new Float64Array(tracts), mouths: new Float64Array(sat), grows: new Float64Array(FOODS),
    members: new Int32Array(state.personSlots), start: new Int32Array(B + 1), fill: new Int32Array(B), count, side: new Uint8Array(state.personSlots), hands: new Float64Array(B), need: new Float64Array(B), men: new Int32Array(B),
    siteBands: new Int32Array(state.siteSlots), siteDwellers: new Int32Array(state.siteSlots),
    order: new Int32Array(B), orderN: 0, game, top: new Int32Array(TOP), topV: new Float64Array(TOP),
    personAt, bandAt: { next: 0, top: B }, siteAt: { next: 0, top: state.siteSlots },
    life, band: saltedSeed(state.seed, SALT.band), hunt: saltedSeed(state.seed, SALT.hunt), m,
    brood: { L: m.persons, kind: m.persons.people, group: m.persons.band, mode: m.folk.mode, count, groupCount: m.bands.count, at: personAt, slots: state.personSlots, what: 'person', life },
  };
  KIN.set(state, k);
  return k;
}

/** A tract's index for a point (clamped to the map). */
function tractAt(state: SimState, k: Kin, x: number, z: number): number {
  return cellAtPoint(state.size, TRACT_SIDE, k.ts, x, z);
}

/** The middle of field cell `q`, into `out`. */
function cellMiddle(state: SimState, q: number, out: number[]): void {
  const n = state.fieldSide, i = q % n, j = (q - i) / n, h = state.size / 2;
  out[0] = -h + (i + 0.5) * state.fieldCell;
  out[1] = -h + (j + 0.5) * state.fieldCell;
}

/**
 * How people `p` likes field cell `q`'s lie, about 0.4..1.7: its heights, the coast near, bare rock (a dwarf's
 * shelter). With its woods (`woodsLike`) its liking of the land; not food: that is counted apart.
 */
function lieLike(p: People, field: SimState['field'], q: number): number {
  const [lo, hi] = p.heights, y = field.height[q]!;
  const height = (lo <= 0 ? 1 : smoothstep(lo - 150, lo + 150, y)) * (1 - smoothstep(hi - 150, hi + 150, y));
  const coast = 1 + 0.3 * p.coast * (1 - smoothstep(200, 1_500, field.shore[q]!));
  const rock = 1 + 0.3 * p.rock * smoothstep(0.3, 0.8, field.rock[q]!);
  return (0.4 + 0.6 * height) * coast * rock;
}


/** A camp's water at a glance: 1 by a river or lake, down to 0.4 three kilometres from one. */
function waterLike(metres: number): number {
  return 1 - 0.6 * smoothstep(800, 3_000, metres);
}

/**
 * The tracts' yields of wild food (rations a year), and how each people likes each tract, from the plant step's cover
 * (it changes only at a plant step: the same for a copy of the state).
 */
function refreshYields(state: SimState, k: Kin, step: number): void {
  const field = state.field, cover = field.cover, Y = k.yield, cell = (state.fieldCell * state.fieldCell) / 1e6;
  Y.fill(0);
  for (let c = 0; c < k.tracts; c++) {
    for (let q = k.landStart[c]!; q < k.landStart[c + 1]!; q++) {
      const at = k.land[q]!, b = at * GUILDS, wild = 1 - field.tilled[at]!;
      Y[c * FOODS + ROOTS] += cover[b + GRASS]! * wild * FOOD[ROOTS]!.yield * cell;
      Y[c * FOODS + BERRIES] += cover[b + HEATH]! * wild * FOOD[BERRIES]!.yield * cell;
      Y[c * FOODS + NUTS] += cover[b + BROADLEAF]! * wild * FOOD[NUTS]!.yield * cell;
      Y[c * FOODS + CONES] += cover[b + PINE]! * wild * FOOD[CONES]!.yield * cell;
    }
    Y[c * FOODS + SHORE] = k.waters[2 * c]!; Y[c * FOODS + FISH] = k.waters[2 * c + 1]!;
    for (let p = 0; p < PEOPLE_COUNT; p++) k.likes[p * k.tracts + c] = 0;
    for (let q = k.landStart[c]!; q < k.landStart[c + 1]!; q++) {
      const at = k.land[q]!, trees = smoothstep(0.1, 0.6, cover[at * GUILDS + BROADLEAF]! + cover[at * GUILDS + PINE]!);
      for (let p = 0; p < PEOPLE_COUNT; p++) k.likes[p * k.tracts + c] += k.lie[p * k.land.length + q]! * woodsLike(PEOPLES[p]!.woods, trees);
    }
    const n = k.landStart[c + 1]! - k.landStart[c]!;
    for (let p = 0; p < PEOPLE_COUNT; p++) {
      const at = p * k.tracts + c;
      k.likes[at] = n > 0 ? k.likes[at]! / n : 0;
      k.fit[at] = waterLike(k.water[c]!) * (0.75 + 0.25 * k.likes[at]!);
    }
  }
  k.capStep = step;
}

/** A food's share of its yearly yield that grows on a day at time of year `fy`: its steady part and its season (a raised cosine round its peak). */
function growsOn(food: number, fy: number): number {
  const F = FOOD[food]!;
  let u = Math.abs(fy - F.peak);
  if (u > 0.5) u = 1 - u;
  const season = u < F.spread ? (1 + Math.cos((Math.PI * u) / F.spread)) / (2 * F.spread) : 0;
  return (F.steady + (1 - F.steady) * season) / 365;
}

/** Step 2: the wild food grows by its season and spoils; then what each tract offers each people today (`offer`). */
function grow(k: Kin, fy: number): void {
  const stock = k.m.tracts.stock, Y = k.yield, grows = k.grows;
  for (let f = 0; f < FOODS; f++) grows[f] = growsOn(f, fy);
  for (let c = 0; c < k.tracts; c++) {
    for (let f = 0; f < FOODS; f++) {
      const at = c * FOODS + f;
      stock[at] = stock[at]! * KEEP[f]! + Y[at]! * grows[f]!;
    }
  }
  for (let p = 0; p < PEOPLE_COUNT; p++) {
    const use = PEOPLES[p]!.foods, tmp = k.tmp;
    for (let c = 0; c < k.tracts; c++) {
      let v = 0;
      for (let f = 0; f < FOODS; f++) v += use[f]! * (Y[c * FOODS + f]! * grows[f]! + stock[c * FOODS + f]! / HORIZON);
      tmp[c] = v;
    }
    buildSat(tmp, 0, k.offer, p * k.sat, k.ts);
  }
}

/** The share of a food's standing stock that keeps from one day to the next. */
const KEEP = FOOD.map((f) => Math.exp(-1 / f.keeps));

// --- Who lives ------------------------------------------------------------------------------------------------------

/** Frees the slots of those dead before `t`, then counts and sorts the living (`count`). */
function rollCall(state: SimState, k: Kin, t: number): void {
  const P = k.m.persons, N = k.personAt.top, people = P.people, diesAt = P.diesAt;
  let top = 0;
  for (let i = 0; i < N; i++) {
    if (people[i] === EMPTY) continue;
    if (diesAt[i]! <= t) { people[i] = EMPTY; P.band[i] = NONE; P.mother[i] = NONE; continue; }
    top = i + 1;
  }
  k.personAt.top = top;
  // A mother's slot freed (or taken since by someone younger than her child) is no mother.
  for (let i = 0; i < top; i++) {
    const mo = P.mother[i]!;
    if (people[i] !== EMPTY && mo !== NONE && (people[mo] === EMPTY || P.born[mo]! >= P.born[i]!)) P.mother[i] = NONE;
  }
  count(state, k, t);
  k.personAt.next = 0; k.bandAt.next = 0; k.siteAt.next = 0;
}

/** The living by band (`members`), and each band's count, hands, mouths and grown men; a band with nobody is let go. */
function count(state: SimState, k: Kin, t: number): void {
  const m = k.m, P = m.persons, Bd = m.bands, top = k.personAt.top, BN = k.bandAt.top;
  const people = P.people, band = P.band, born = P.born, n = k.count, hands = k.hands, need = k.need, men = k.men;
  n.fill(0, 0, BN); hands.fill(0, 0, BN); need.fill(0, 0, BN); men.fill(0, 0, BN);
  for (let i = 0; i < top; i++) {
    if (people[i] === EMPTY) continue;
    const pe = PEOPLES[people[i]!]!, g = band[i]!, age = (t - born[i]!) / YEAR, grown = age >= pe.maturity;
    n[g]!++;
    hands[g]! += grown ? 1 : age >= 5 ? CHILD_HANDS : 0;
    need[g]! += pe.need * (grown ? 1 : 0.5);
    if (grown && P.sex[i] === MALE) men[g]!++;
  }
  const start = k.start, fill = k.fill;
  start[0] = 0;
  for (let g = 0; g < BN; g++) { start[g + 1] = start[g]! + n[g]!; fill[g] = start[g]!; }
  for (let i = 0; i < top; i++) if (people[i] !== EMPTY) k.members[fill[band[i]!]!++] = i;
  let btop = 0;
  for (let g = 0; g < BN; g++) {
    if (Bd.people[g] !== EMPTY && n[g] === 0) Bd.people[g] = EMPTY;
    if (Bd.people[g] === EMPTY) continue;
    btop = g + 1;
    Bd.count[g] = n[g]!;
  }
  k.bandAt.top = btop;
  tally(state, k);
}

/** Bands and dwellers per site, from where the bands camp now. */
function tally(state: SimState, k: Kin): void {
  const Bd = state.bands;
  k.siteBands.fill(0); k.siteDwellers.fill(0);
  for (let g = 0; g < k.bandAt.top; g++) {
    if (Bd.people[g] === EMPTY) continue;
    const s = Bd.site[g]!;
    k.siteBands[s]!++;
    k.siteDwellers[s]! += k.count[g]!;
  }
}

/** A new person in band `g`. */
function newPerson(k: Kin, people: number, g: number, sex: number, born: number, mother: number, condition: number): number {
  const i = newLife(k.brood, people, g, sex, born, condition);
  k.m.persons.mother[i] = mother;
  return i;
}

/** A new band of `people` (faction `faction`) camped at site `s` from time `t`. */
function newBand(state: SimState, k: Kin, people: number, faction: number, s: number, t: number, purpose: number): number {
  const Bd = k.m.bands, g = takeSlot(Bd.people, k.count, k.bandAt, state.bandSlots, 'band');
  const x = state.sites.x[s]!, z = state.sites.z[s]!;
  Bd.people[g] = people; Bd.faction[g] = faction; Bd.purpose[g] = purpose; Bd.count[g] = 0;
  setLeg(Bd, g, x, z, t, x, z, t);
  Bd.site[g] = s; Bd.store[g] = 0; Bd.fed[g] = 1; Bd.whyFood[g] = 1; Bd.whyElse[g] = 0; Bd.whyMoved[g] = 0;
  Bd.gathered[g] = 0; Bd.hunted[g] = 0; Bd.game[g] = EMPTY; Bd.since[g] = t; Bd.founded[g] = t;
  k.count[g] = 0; k.hands[g] = 0; k.need[g] = 0; k.men[g] = 0;
  k.siteBands[s]!++;
  return g;
}

/** A new site of `people` at (x, z), made at time `t`. */
function newSite(state: SimState, k: Kin, people: number, faction: number, x: number, z: number, t: number, stats: PeopleStats | null): number {
  const S = k.m.sites, s = takeSlot(S.people, k.siteBands, k.siteAt, state.siteSlots, 'site');
  S.people[s] = people; S.faction[s] = faction; S.village[s] = 0; S.x[s] = x; S.z[s] = z; S.founded[s] = t; S.lastUsed[s] = t;
  S.huts[s] = 0; S.work[s] = 0; S.building[s] = -1; S.felled[s] = 0; S.fields[s] = 0; S.bands[s] = 0; S.dwellers[s] = 0; S.occupied[s] = 0; S.villageSince[s] = -Infinity;
  k.siteBands[s] = 0; k.siteDwellers[s] = 0;
  if (stats) stats.sites++;
  return s;
}

// --- The day's step -------------------------------------------------------------------------------------------------

/** The people's step for day `day` (game time [day, day + 1) · DAY), at its start, after the animals' (fauna.ts). */
export function peopleDay(state: SimState, day: number, stats: PeopleStats, fauna: FaunaStats): void {
  if (state.personSlots === 0) return;
  const k = kinOf(state), t0 = day * DAY, y = yearsAt(t0), fy = y - Math.floor(y), yb = yearsAt(t0 - DAY), fb = yb - Math.floor(yb);
  const step = Math.floor(t0 / PLANT_STEP);
  if (k.capStep !== step) refreshYields(state, k, step);
  rollCall(state, k, t0);
  grow(k, fy);
  orderBands(k, day);
  const harvest = fb < HARVEST && fy >= HARVEST;
  for (let o = 0; o < k.orderN; o++) gather(state, k, k.order[o]!, day, t0, fy, harvest, stats, fauna);
  lives(state, k, day, t0, y, fy, stats);
  bands(state, k, t0, stats);
  count(state, k, t0);
  orderBands(k, day);
  mouths(state, k);
  for (let o = 0; o < k.orderN; o++) planCamp(state, k, k.order[o]!, day, t0, fy, stats);
  tally(state, k);
  sites(state, k, day, t0, stats);
  k.m.clock.folkTop[0] = k.personAt.top;
}

/** Today's order of the bands: a seeded shuffle, so no band always gathers first. */
function orderBands(k: Kin, day: number): void {
  const Bd = k.m.bands;
  let n = 0;
  for (let g = 0; g < k.bandAt.top; g++) if (Bd.people[g] !== EMPTY && k.count[g]! > 0) k.order[n++] = g;
  const salt = hash32(k.band ^ day);
  k.order.subarray(0, n).sort((a, b) => hash32(a ^ salt) - hash32(b ^ salt) || a - b);
  k.orderN = n;
}

/** The tracts round a camp as offsets (di, dj), nearest first, out to the farthest reach of any people. */
const RING: Int32Array = (() => {
  const R = Math.ceil(Math.max(...PEOPLES.map((p) => p.reach)) / TRACT_SIDE) + 1, out: [number, number][] = [];
  for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) out.push([i, j]);
  out.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || a[1] - b[1] || a[0] - b[0]);
  return Int32Array.from(out.flat());
})();

/**
 * Step 3: band `g` feeds. Its foragers go out from the camp to the tracts in reach, nearest first (a ration far off
 * costs more of a hand's day), and take what their hands and the stock allow: today's need, and what its store can
 * hold. Its hunters may bring down an animal; it traps the small grazers round the camp; at harvest its site's
 * fields come in. It eats from all that and its store.
 */
function gather(state: SimState, k: Kin, g: number, day: number, t0: number, fy: number, harvest: boolean, stats: PeopleStats, fauna: FaunaStats): void {
  const m = k.m, Bd = m.bands, p = Bd.people[g]!, pe = PEOPLES[p]!, s = Bd.site[g]!, n = k.count[g]!;
  const x = Bd.x1[g]!, z = Bd.z1[g]!, need = k.need[g]!, roofed = roofOver(state, k, s);
  const room = Math.max(0, n * (CARRY + roofed * STORE) - Bd.store[g]!);
  let labour = k.hands[g]! * HANDS * (tilling(state, g, fy) ? 0.5 : 1), want = need + room, got = 0;
  // Gather: the tracts within reach, nearest first.
  const stock = m.tracts.stock, c0 = tractAt(state, k, x, z), ts = k.ts, ci = c0 % ts, cj = (c0 - ci) / ts, h = state.size / 2;
  for (let o = 0; o < RING.length && labour > 1e-6 && want > 1e-6; o += 2) {
    const i = ci + RING[o]!, j = cj + RING[o + 1]!;
    if (i < 0 || j < 0 || i >= ts || j >= ts) continue;
    const c = j * ts + i, dx = -h + (i + 0.5) * TRACT_SIDE - x, dz = -h + (j + 0.5) * TRACT_SIDE - z, d = Math.sqrt(dx * dx + dz * dz);
    if (d > pe.reach + TRACT_SIDE / 2 || k.landStart[c + 1] === k.landStart[c]) continue;
    const cost = 1 + d / LABOUR;
    for (let f = 0; f < FOODS && labour > 1e-6 && want > 1e-6; f++) {
      const at = c * FOODS + f, u = pe.foods[f]!;
      if (u <= 0 || stock[at]! <= 0) continue;
      const take = Math.min(stock[at]! * MAX_TAKE, want / u, labour / cost);
      stock[at] = stock[at]! - take;
      got += take * u; want -= take * u; labour -= take * cost;
    }
  }
  Bd.gathered[g] = got;
  stats.gathered += got;
  // Hunt: the grown men and women who are not foraging (a third of the hands), after the game near.
  let hunted = 0;
  Bd.game[g] = EMPTY;
  const hunters = k.hands[g]! / 3, kill = huntedByPeople(state, x, z, pe.reach, k.game.subarray(p * SPECIES_COUNT, (p + 1) * SPECIES_COUNT), pe.hunting, hunters, k.hunt, g, day, t0, fauna);
  if (kill !== NONE) {
    hunted = meatOn(state, kill, t0) * MEAT;
    const sp = state.animals.species[kill]!;
    Bd.game[g] = sp;
    stats.kills[sp]!++;
  }
  // Trap the small grazers in the hectares round the camp.
  const field = m.field, fn = state.fieldSide, ii = clamp(Math.floor((x + h) / state.fieldCell), 2, fn - 3), jj = clamp(Math.floor((z + h) / state.fieldCell), 2, fn - 3);
  let thick = 0, cells = 0;
  for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const q = (jj + dj) * fn + ii + di; if (field.land[q]) { thick += field.grazers[q]!; cells++; } }
  thick = cells > 0 ? thick / cells : 0;
  const caught = (k.hands[g]! * TRAP * thick) / (thick + TRAP_HALF);
  if (caught > 0) {
    for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const q = (jj + dj) * fn + ii + di; if (field.land[q]) field.grazers[q] = Math.max(0, field.grazers[q]! - caught / cells); }
  }
  const trapped = caught * 1.5 * MEAT;
  stats.hunted += hunted; stats.trapped += trapped;
  Bd.hunted[g] = hunted + trapped;
  // The harvest: this band's share (by mouths) of its site's fields.
  let reaped = 0;
  if (harvest && m.sites.fields[s]! > 0 && k.siteDwellers[s]! > 0) {
    reaped = (siteCrop(state, s) * n) / k.siteDwellers[s]!;
    stats.harvested += reaped;
  }
  // Eat; keep what keeps.
  const food = got + hunted + trapped + reaped, store = Bd.store[g]! * (1 - (roofed > 0.5 ? SPOIL_ROOFED : SPOIL));
  const eat = Math.min(need, food + store);
  Bd.fed[g] = need > 0 ? eat / need : 1;
  Bd.store[g] = Math.min(n * (CARRY + roofed * STORE), store + food - eat);
}

/** How much of band `g`'s site's dwellers sleep under its huts, 0..1. */
function roofOver(state: SimState, k: Kin, s: number): number {
  const S = state.sites, d = k.siteDwellers[s]!;
  if (d <= 0) return S.huts[s]! > 0 ? 1 : 0;
  return Math.min(1, (S.huts[s]! * PEOPLES[S.people[s]!]!.hutHolds) / d);
}

/** Whether band `g` tills today: in the sowing season, at a site it has stayed at, whose people till. */
function tilling(state: SimState, g: number, fy: number): boolean {
  const Bd = state.bands, pe = PEOPLES[Bd.people[g]!]!;
  return pe.tills > 0 && fy >= SOW[0] && fy < SOW[1] && Bd.purpose[g] === B_FIELDS;
}

/** Rations site `s`'s fields give at harvest. */
function siteCrop(state: SimState, s: number): number {
  const field = state.field, S = state.sites, pe = PEOPLES[S.people[s]!]!, n = state.fieldSide, r = Math.ceil(FIELD_REACH / state.fieldCell) + 1;
  const h = state.size / 2, i0 = Math.floor((S.x[s]! + h) / state.fieldCell), j0 = Math.floor((S.z[s]! + h) / state.fieldCell);
  let crop = 0;
  for (let j = Math.max(0, j0 - r); j <= Math.min(n - 1, j0 + r); j++) {
    for (let i = Math.max(0, i0 - r); i <= Math.min(n - 1, i0 + r); i++) {
      const q = j * n + i;
      if (field.farm[q] === s) crop += field.tilled[q]! * CROP * (0.35 + 0.65 * (1 - field.rock[q]!)) * (0.6 + 0.4 * pe.tills);
    }
  }
  return crop;
}

/** Step 4: each person's condition, their death if one is drawn today, and the children born today. */
function lives(state: SimState, k: Kin, day: number, t0: number, y: number, fy: number, stats: PeopleStats): void {
  const m = k.m, P = m.persons, Bd = m.bands, life = k.life, N = k.personAt.top;
  const winter = Math.max(0, Math.cos(2 * Math.PI * fy));
  for (let i = 0; i < N; i++) {
    const p = P.people[i]!;
    if (p === EMPTY || P.diesAt[i]! <= t0 || P.born[i]! >= t0) continue;
    const pe = PEOPLES[p]!, g = P.band[i]!, age = (t0 - P.born[i]!) / YEAR;
    const c = feedCondition(P, i, Bd.fed[g]!);
    // Deaths: illness and mishap (more as a baby and a child), old age, hunger, and the cold of a winter without a roof
    // (the young most, the old more than the grown, worse up high).
    const young = age < 1, child = age < pe.maturity, old = oldAge(age, pe.lifespan);
    const ill = pe.mortality + (young ? pe.infant : child ? pe.child : 0), hunger = hungerOf(c, WELL_FED, STARVE);
    const roof = roofOver(state, k, Bd.site[g]!);
    const cold = winter > 0 ? COLD * pe.cold * winter * (1 - roof) * (young ? 1 : old > 0 ? 0.5 : 0.2) * (1 + Math.max(0, state.field.height[campCell(state, g)]!) / 800) : 0;
    const u = riskDay(P, i, ill + old + hunger + cold, life, day, t0);
    if (u >= 0) {
      const cause = u < ill ? D_ILL : u < ill + old ? D_OLD : u < ill + old + hunger ? D_HUNGER : D_COLD;
      P.cause[i] = cause;
      stats.died[p * DEATHS.length + cause]!++;
    }
    // Children: a woman of age, in a band with a grown man, fed well enough; at her people's pace, quicker once settled.
    if (P.sex[i] !== FEMALE || age < pe.maturity || age >= pe.fertileUntil || k.men[g]! === 0) continue;
    const settled = roof >= 0.99 && t0 - Bd.since[g]! > 180 * DAY, interval = settled ? pe.settledInterval : pe.interval;
    if (y - P.lastBirth[i]! < 0.75 * interval) continue;
    const bt = birthAt(P, i, c, 0.25 * interval * 365, life, day, t0);
    if (bt < 0) continue;
    newPerson(k, p, g, streamRandom(life, i, day, 4) < 0.5 ? FEMALE : MALE, bt, i, c);
    P.lastBirth[i] = y;
    stats.births[p]!++;
  }
}

/** The field cell band `g`'s camp stands on. */
function campCell(state: SimState, g: number): number {
  const h = state.size / 2, n = state.fieldSide, Bd = state.bands;
  return clamp(Math.floor((Bd.z1[g]! + h) / state.fieldCell), 0, n - 1) * n + clamp(Math.floor((Bd.x1[g]! + h) / state.fieldCell), 0, n - 1);
}

/** Step 5: bands too big split (a mother and her children stay together), bands too small join another of their faction. */
function bands(state: SimState, k: Kin, t0: number, stats: PeopleStats): void {
  const m = k.m, Bd = m.bands, P = m.persons, BN = k.bandAt.top, side = k.side;
  for (let g = 0; g < BN; g++) {
    const p = Bd.people[g]!;
    if (p === EMPTY || Bd.founded[g] === t0) continue;
    const pe = PEOPLES[p]!, a = k.start[g]!, b = k.start[g + 1]!, n = b - a;
    if (n === 0) continue;
    if (n > pe.band[2]) {
      // Every second household goes with a new band: everyone goes where the head of their line goes. The heads are the
      // women and men with no mother in the band; in a band of one line, its grown children (the eldest stays).
      const root = (i: number): number => { let at = i; while (P.mother[at] !== NONE && P.band[P.mother[at]!] === g) at = P.mother[at]!; return at; };
      let roots = 0, first = NONE;
      for (let q = a; q < b; q++) { const i = k.members[q]!; if (root(i) === i) { roots++; first = i; } }
      const head = (i: number): number => {
        if (roots > 1) return root(i);
        // One line: the person's ancestor who is a grown child of the eldest, or the eldest.
        let at = i, line = first;
        while (at !== first) { const mo = P.mother[at]!; if (mo === first && (t0 - P.born[at]!) / YEAR >= pe.maturity) line = at; at = mo; }
        return line;
      };
      let turn = 0, moved = 0;
      for (let q = a; q < b; q++) { const i = k.members[q]!; if (head(i) === i) side[i] = i === first && roots === 1 ? 0 : turn++ % 2; }
      for (let q = a; q < b; q++) if (side[head(k.members[q]!)] === 1) moved++;
      if (moved === 0 || moved === n) continue;
      const h = newBand(state, k, p, Bd.faction[g]!, Bd.site[g]!, t0, B_SPLIT);
      for (let q = a; q < b; q++) { const i = k.members[q]!; if (side[head(i)] === 1) P.band[i] = h; }
      Bd.store[h] = (Bd.store[g]! * moved) / n; Bd.store[g] = Bd.store[g]! - Bd.store[h]!;
      Bd.since[h] = Bd.since[g]!;
      stats.splits++;
      continue;
    }
    if (n >= pe.band[0]) continue;
    // Too small: join the nearest band of its faction within reach that has room.
    const x = Bd.x1[g]!, z = Bd.z1[g]!;
    let best = NONE, bestD = JOIN * JOIN;
    for (let h = 0; h < BN; h++) {
      if (h === g || Bd.people[h] === EMPTY || Bd.faction[h] !== Bd.faction[g] || k.count[h] === 0 || Bd.founded[h] === t0 || k.count[h]! + n > pe.band[2]) continue;
      const d = (Bd.x1[h]! - x) ** 2 + (Bd.z1[h]! - z) ** 2;
      if (d < bestD) { bestD = d; best = h; }
    }
    if (best === NONE) continue;
    for (let q = a; q < b; q++) P.band[k.members[q]!] = best;
    Bd.store[best] = Bd.store[best]! + Math.min(Bd.store[g]!, n * CARRY);
    k.count[best]! += n; k.count[g] = 0;
    Bd.purpose[best] = B_JOIN;
    stats.joins++;
  }
}

// --- Plans ----------------------------------------------------------------------------------------------------------

/** What a place in tract `c` offers people `p` a day, in rations: the tracts round it, the nearest whole, the rest at half. */
function offerNear(k: Kin, p: number, c: number): number {
  const R = Math.ceil(PEOPLES[p]!.reach / TRACT_SIDE), so = p * k.sat, near = box(k.offer, so, k.ts, c, 1);
  return near + 0.5 * (box(k.offer, so, k.ts, c, R) - near);
}

/**
 * The food a place in tract `c` gives band `g` for its mouths: its share of what the place offers (`offerNear`), shared
 * with the other bands that eat there (their mouths within its reach, counted the same way), at most half again what
 * it needs.
 */
function foodAt(k: Kin, g: number, p: number, c: number, need: number, own: number): number {
  const R = Math.ceil(PEOPLES[p]!.reach / TRACT_SIDE), near = box(k.mouths, 0, k.ts, c, 1);
  const others = Math.max(0, near + 0.5 * (box(k.mouths, 0, k.ts, c, R) - near) - own);
  void g;
  return Math.min(1.5, offerNear(k, p, c) / (need + others));
}

/** The mouths of the bands by the tract of their camp (`Kin.mouths`). */
function mouths(state: SimState, k: Kin): void {
  const Bd = state.bands, e = k.eaters;
  e.fill(0);
  for (let g = 0; g < k.bandAt.top; g++) if (Bd.people[g] !== EMPTY && k.count[g]! > 0) e[tractAt(state, k, Bd.x1[g]!, Bd.z1[g]!)] += k.need[g]!;
  buildSat(e, 0, k.mouths, 0, k.ts);
  for (let p = 0; p < PEOPLE_COUNT; p++) {
    const R = Math.ceil(PEOPLES[p]!.reach / TRACT_SIDE);
    for (let c = 0; c < k.tracts; c++) {
      if (k.campK[c] === NONE) continue;
      const near = box(k.mouths, 0, k.ts, c, 1);
      k.crowd[p * k.tracts + c] = near + 0.5 * (box(k.mouths, 0, k.ts, c, R) - near);
      k.near[p * k.tracts + c] = offerNear(k, p, c);
    }
  }
}

/** How much colder the season is than summer, 0..1. */
function winterOf(fy: number): number {
  return Math.max(0, Math.cos(2 * Math.PI * fy));
}

/** How a camp at (x, z) suits band `g` for fear of others: 1 with nobody it fears near, less the nearer and more feared they are. */
function safety(state: SimState, k: Kin, g: number, x: number, z: number): number {
  const Bd = state.bands, fa = Bd.faction[g]!;
  let safe = 1;
  for (let h = 0; h < k.bandAt.top; h++) {
    if (h === g || Bd.people[h] === EMPTY || k.count[h] === 0) continue;
    const st = STANDING[fa * FACTION_COUNT + Bd.faction[h]!]!;
    if (st >= 0) continue;
    const d = Math.hypot(Bd.x1[h]! - x, Bd.z1[h]! - z);
    if (d < FEAR) safe *= 1 + st * 0.6 * (1 - d / FEAR) * Math.min(1, k.count[h]! / 10);
  }
  return Math.max(0.1, safe);
}

const spot = [0, 0];

/**
 * Step 6: band `g`'s plan. It weighs its camp against the sites of its faction it knows and new ground in reach: the
 * food a place offers for its mouths, the water, the land its people like, a roof (more in winter), its own fields
 * until they are reaped, and how safe it is from folk it fears. It moves for a place clearly better; where it stays
 * it builds and, in spring, tills.
 */
function planCamp(state: SimState, k: Kin, g: number, day: number, t0: number, fy: number, stats: PeopleStats): void {
  const m = k.m, Bd = m.bands, S = m.sites, p = Bd.people[g]!, pe = PEOPLES[p]!, n = k.count[g]!, s0 = Bd.site[g]!, salt = k.band;
  if (n === 0) return;
  const need = Math.max(1e-6, k.need[g]!), x = Bd.x1[g]!, z = Bd.z1[g]!, winter = winterOf(fy), c0 = tractAt(state, k, x, z);
  const growing = fy >= SOW[0] && fy < HARVEST;
  // A place's score: food for its mouths (at most half again), its water, its land, a roof for them, safety.
  const score = (s: number, c: number, px: number, pz: number): number => {
    const food = foodAt(k, g, p, c, need, c === c0 ? need : 0);
    let roof = 0;
    if (s !== NONE) {
      const others = k.siteDwellers[s]! - (s === s0 ? n : 0);
      roof = Math.min(1, (S.huts[s]! * pe.hutHolds) / Math.max(1, others + n));
    }
    let fields = 0;
    if (s !== NONE && S.fields[s]! > 0 && growing) fields = Math.min(1, siteCrop(state, s) / (need * 365));
    return food * k.fit[p * k.tracts + c]! * (1 + (0.1 + 0.4 * winter) * roof) * (1 + 0.8 * fields) * safety(state, k, g, px, pz);
  };
  const here = score(s0, c0, x, z) * 1.05 + Math.min(0.3, Math.max(0, Bd.store[g]! - n * CARRY) / (need * HORIZON));
  let best = NONE, bestC = -1, bestScore = -Infinity, bestX = 0, bestZ = 0;
  // A band fed thinks again about its camp every few days; a hungry one every day.
  const rethink = Bd.fed[g]! < WELL_FED || (day + g) % RETHINK === 0;
  const consider = (s: number, c: number, px: number, pz: number): void => {
    const d = Math.hypot(px - x, pz - z), v = score(s, c, px, pz) - PER_KM * (d / 1_000);
    if (v > bestScore) { bestScore = v; best = s; bestC = c; bestX = px; bestZ = pz; }
  };
  // The sites of its faction it knows of.
  for (let s = 0; rethink && s < k.siteAt.top; s++) {
    if (s === s0 || S.people[s] === EMPTY || S.faction[s] !== Bd.faction[g]) continue;
    const d = Math.hypot(S.x[s]! - x, S.z[s]! - z);
    if (d > SEE) continue;
    consider(s, tractAt(state, k, S.x[s]!, S.z[s]!), S.x[s]!, S.z[s]!);
  }
  // New ground: the land within its knowing, at a glance (food for its mouths, water, its people's liking, the walk);
  // the best few are weighed in full, camped at by their freshest water.
  const ts = k.ts, ci = c0 % ts, cj = (c0 - ci) / ts, R = Math.ceil(SEE / TRACT_SIDE), top = k.top, topV = k.topV, pt = p * k.tracts;
  top.fill(NONE); topV.fill(-Infinity);
  for (let j = Math.max(0, cj - R); rethink && j <= Math.min(ts - 1, cj + R); j++) {
    for (let i = Math.max(0, ci - R); i <= Math.min(ts - 1, ci + R); i++) {
      const c = j * ts + i, km = AWAY[(j - cj + R) * (2 * R + 1) + i - ci + R]!;
      if (c === c0 || km > SEE / 1_000 || k.campK[c] === NONE || 1.5 * k.fit[pt + c]! - PER_KM * km <= topV[TOP - 1]!) continue;
      const v = Math.min(1.5, k.near[pt + c]! / (need + k.crowd[pt + c]!)) * k.fit[pt + c]! - PER_KM * km;
      if (v <= topV[TOP - 1]!) continue;
      let q = TOP - 1;
      while (q > 0 && topV[q - 1]! < v) { topV[q] = topV[q - 1]!; top[q] = top[q - 1]!; q--; }
      topV[q] = v; top[q] = c;
    }
  }
  for (let q = 0; q < TOP; q++) {
    if (top[q] === NONE) continue;
    cellMiddle(state, k.campK[top[q]!]!, spot);
    consider(NONE, top[q]!, spot[0]!, spot[1]!);
  }
  if (rethink) {
    Bd.whyFood[g] = foodAt(k, g, p, c0, need, need);
    Bd.whyElse[g] = Math.max(0, bestScore);
  }
  Bd.whyMoved[g] = 0;
  const roofed = roofOver(state, k, s0);
  const stayReason = S.fields[s0]! > 0 && growing ? B_FIELDS : B_STAY;
  if (bestC < 0 || bestScore <= here * BETTER + MARGIN) {
    // Stay: build where it means to, till in spring.
    setLeg(Bd, g, x, z, t0, x, z, t0);
    Bd.purpose[g] = stayReason;
    // It builds where it means to stay: where the food in reach feeds it, or for the winter.
    const stayed = (t0 - Bd.since[g]!) / DAY;
    if (roofed < 1 && ((stayed >= 10 && Bd.whyFood[g]! >= 1) || (stayed >= 5 && winter > 0.5))) {
      // The first FELL of the work fells and hauls the hut's timber (camp.ts: the clearing grows).
      const was = S.work[s0]!, fell = FELL * pe.hutWork;
      S.work[s0] = was + BUILD * k.hands[g]!;
      S.building[s0] = day;
      const felled = pe.timber * (Math.min(1, S.work[s0]! / fell) - Math.min(1, was / fell));
      S.felled[s0] = S.felled[s0]! + felled;
      stats.felled += felled;
      if (Bd.purpose[g] === B_STAY) Bd.purpose[g] = B_BUILD;
      while (S.work[s0]! >= pe.hutWork) { S.work[s0] = S.work[s0]! - pe.hutWork; S.huts[s0]!++; stats.huts++; }
    }
    if (pe.tills > 0 && fy >= SOW[0] && fy < SOW[1] && t0 - Bd.since[g]! >= 60 * DAY && roofed >= 0.99) {
      Bd.purpose[g] = B_FIELDS;
      till(state, k, g, s0, stats);
    }
    return;
  }
  // Move: to the site it chose, or a new camp there (an old site close by is camped at again).
  let s = best;
  if (s === NONE) {
    for (let o = 0; o < k.siteAt.top; o++) {
      if (S.people[o] === EMPTY || S.faction[o] !== Bd.faction[g]) continue;
      if (Math.hypot(S.x[o]! - bestX, S.z[o]! - bestZ) < SAME_SITE) { s = o; break; }
    }
    if (s === NONE) {
      const jx = (streamRandom(salt, g, day, 40) - 0.5) * 60, jz = (streamRandom(salt, g, day, 41) - 0.5) * 60;
      s = newSite(state, k, p, Bd.faction[g]!, bestX + jx, bestZ + jz, t0, stats);
    }
  }
  const tx = S.x[s]!, tz = S.z[s]!, d = Math.hypot(tx - x, tz - z), depart = t0 + (DEPART + streamRandom(salt, g, day, 42)) * HOUR;
  setLeg(Bd, g, x, z, depart, tx, tz, depart + d / (pe.walk * LADEN));
  Bd.whyMoved[g] = d;
  Bd.purpose[g] = S.huts[s]! > 0 ? B_HOME : best === NONE ? B_NEW : safety(state, k, g, x, z) < 0.8 ? B_FEAR : B_MOVE;
  Bd.site[g] = s; Bd.since[g] = t0;
  Bd.store[g] = Math.min(Bd.store[g]!, n * CARRY);
  k.siteBands[s0]!--; k.siteDwellers[s0]! -= n; k.siteBands[s]!++; k.siteDwellers[s]! += n;
  k.eaters[c0] = k.eaters[c0]! - need; k.eaters[tractAt(state, k, tx, tz)] += need;
  buildSat(k.eaters, 0, k.mouths, 0, k.ts);
  stats.moves++;
}

/** Band `g` tills round site `s`: the best free hectares near it (open ground first; woods only for a people that fells them). */
function till(state: SimState, k: Kin, g: number, s: number, stats: PeopleStats): void {
  const m = k.m, field = m.field, S = m.sites, pe = PEOPLES[S.people[s]!]!, n = state.fieldSide;
  const want = TILL_HEAD * pe.tills * Math.max(k.siteDwellers[s]!, k.count[g]!);
  let work = TILL * k.hands[g]!;
  const r = Math.ceil(FIELD_REACH / state.fieldCell), h = state.size / 2;
  const i0 = Math.floor((S.x[s]! + h) / state.fieldCell), j0 = Math.floor((S.z[s]! + h) / state.fieldCell);
  let have = 0;
  for (let j = Math.max(0, j0 - r); j <= Math.min(n - 1, j0 + r); j++) for (let i = Math.max(0, i0 - r); i <= Math.min(n - 1, i0 + r); i++) { const q = j * n + i; if (field.farm[q] === s) have += field.tilled[q]!; }
  while (work > 1e-6 && have < want) {
    let best = NONE, bestV = 0;
    for (let j = Math.max(0, j0 - r); j <= Math.min(n - 1, j0 + r); j++) {
      for (let i = Math.max(0, i0 - r); i <= Math.min(n - 1, i0 + r); i++) {
        const q = j * n + i;
        if (!field.land[q] || field.tilled[q]! >= 1 || (field.farm[q] !== NONE && field.farm[q] !== s)) continue;
        const trees = field.cover[q * GUILDS + BROADLEAF]! + field.cover[q * GUILDS + PINE]!;
        if (!pe.fells && trees > 0.3) continue;
        const d = Math.hypot(i - i0, j - j0) * state.fieldCell;
        if (d > FIELD_REACH) continue;
        // Finish a field begun; then good soil, not waterlogged, near, open.
        const v = (field.farm[q] === s ? 2 : 1) * (1 - field.rock[q]!) * (1 - smoothstep(0.85, 1, field.wet[q]!)) / (1 + d / 300) / (1 + 2 * trees);
        if (v > bestV) { bestV = v; best = q; }
      }
    }
    if (best === NONE) return;
    const trees = field.cover[best * GUILDS + BROADLEAF]! + field.cover[best * GUILDS + PINE]!, cost = 1 + 2 * trees;
    const was = field.tilled[best]!, add = Math.min(1 - was, work / cost, want - have + 1e-9);
    if (add <= 0) return;
    const now = was + add;
    // The wild gives way to the field: the guilds' cover shrinks with the ground left to it.
    const keep = was < 1 ? (1 - now) / (1 - was) : 0;
    for (let q = 0; q < GUILDS; q++) field.cover[best * GUILDS + q] = field.cover[best * GUILDS + q]! * keep;
    if (field.farm[best] !== s) { field.farm[best] = s; S.fields[s]!++; }
    field.tilled[best] = now;
    work -= add * cost; have += add;
    stats.tilled += add;
  }
}

/**
 * Step 7: the sites. Who lives where and how much of the year; villages made and given up; huts fall where nobody
 * lives; fields nobody tends go back to the wild; a camp with nothing built and nobody in it is let go.
 */
function sites(state: SimState, k: Kin, day: number, t0: number, stats: PeopleStats): void {
  const m = k.m, S = m.sites, field = m.field, n = state.fieldSide;
  let top = 0, untended = false;
  for (let s = 0; s < k.siteAt.top; s++) {
    if (S.people[s] === EMPTY) continue;
    const bands = k.siteBands[s]!, dwellers = k.siteDwellers[s]!;
    if (dwellers === 0 && S.fields[s]! > 0) untended = true;
    S.bands[s] = bands; S.dwellers[s] = dwellers;
    S.occupied[s] = S.occupied[s]! + ((bands > 0 ? 1 : 0) - S.occupied[s]!) / 365;
    if (bands > 0) {
      S.lastUsed[s] = t0;
      // Its hearths burn firewood, felled round it.
      const wood = (S.huts[s]! * PEOPLES[S.people[s]!]!.firewood) / 365;
      S.felled[s] = S.felled[s]! + wood;
      stats.felled += wood;
    } else {
      // Nobody here: a hut begun is given up, the huts fall one by one, and the woods grow back over the clearing.
      S.felled[s] = S.felled[s]! * REGROW_DAY;
      S.work[s] = 0;
      if (S.huts[s]! > 0 && streamRandom(k.life, s, day, 200) < S.huts[s]! / (HUT_YEARS * 365)) S.huts[s]!--;
    }
    const village = S.village[s] === 1;
    if (!village && dwellers >= VILLAGE.people && S.huts[s]! >= VILLAGE.huts && S.occupied[s]! >= VILLAGE.occupied) {
      S.village[s] = 1; S.villageSince[s] = t0; stats.villages++;
    } else if (village && (dwellers < NO_VILLAGE.people || S.occupied[s]! < NO_VILLAGE.occupied)) {
      S.village[s] = 0; S.villageSince[s] = -Infinity; stats.lost++;
    }
    if (bands === 0 && S.huts[s] === 0 && S.fields[s] === 0) { S.people[s] = EMPTY; continue; }
    top = s + 1;
  }
  k.siteAt.top = top;
  // Fields nobody tends lose ground to the wild (a few years back to grass, then the woods' seed). A site with fields
  // is never let go, so every field's site lives.
  for (let q = 0; untended && q < n * n; q++) {
    const s = field.farm[q]!;
    if (s === NONE || k.siteDwellers[s]! > 0) continue;
    const t = field.tilled[q]! - FALLOW / 365;
    if (t > 0.02) { field.tilled[q] = t; continue; }
    field.tilled[q] = 0; field.farm[q] = NONE; S.fields[s]!--;
  }
}

/** The people's bodies (`folk`) put with their bands at time `t`, each at its place in the camp (bodies.ts `placeWithGroups`). */
export function placeFolk(state: SimState, t: number, onlyNew: boolean): void {
  const m = mutable(state), P = m.persons;
  placeWithGroups(m.folk, { kind: P.people, born: P.born, diesAt: P.diesAt }, P.band, m.bands, state.clock.folkTop[0]!, saltedSeed(state.seed, SALT.folk), t, onlyNew, () => CAMP_SPREAD);
}

// --- The start, the census -------------------------------------------------------------------------------------------

/**
 * The people the world begins with: per people, its bands on land its people like, with fresh water near, apart from
 * each other (farther from folk they fear), each in its camp with a little store; ages spread as in a living people,
 * children with their mothers. Genesis.
 */
export function settlePeoples(state: SimState): void {
  const k = kinOf(state), Bd = k.m.bands, P = k.m.persons, life = k.life;
  refreshYields(state, k, 0);
  // The wild food standing at the start: two years of growth.
  for (let d = -730; d < 0; d++) { const y = yearsAt(d * DAY); grow(k, y - Math.floor(y)); }
  rollCall(state, k, 0);
  const draws = new Draws(life, -100);
  // Where each people would camp: land it likes, food near, fresh water within reach.
  const weights = new Float64Array(PEOPLE_COUNT * k.tracts), sums = new Float64Array(PEOPLE_COUNT);
  for (let p = 0; p < PEOPLE_COUNT; p++) {
    let sum = 0;
    for (let c = 0; c < k.tracts; c++) {
      if (k.campK[c] !== NONE && k.water[c]! < 1_500) sum += k.likes[p * k.tracts + c]! ** 2 * offerNear(k, p, c);
      weights[p * k.tracts + c] = sum;
    }
    sums[p] = sum;
  }
  // The peoples take turns, a band at a time, so none fills the best land first.
  const order: number[] = [];
  for (let round = 0; order.length < PEOPLES.reduce((a, pe) => a + pe.bands, 0); round++) PEOPLES.forEach((pe, p) => { if (round < pe.bands) order.push(p); });
  for (const p of order) {
    const pe = PEOPLES[p]!, sum = sums[p]!;
    if (!(sum > 0)) throw new Error(`people: no land with water for ${pe.plural} on seed ${state.seed}`);
    for (let tries = 0; ; tries++) {
      if (tries > 4_000) throw new Error(`people: no room for a band of ${pe.plural} on seed ${state.seed}`);
      const u = draws.next() * sum;
      let lo = 0, hi = k.tracts - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (weights[p * k.tracts + mid]! > u) hi = mid; else lo = mid + 1; }
      cellMiddle(state, k.campK[lo]!, spot);
      if (!crowdedAt(state, k, p, spot[0]!, spot[1]!, Math.max(0.4, 1 - tries / 2_000))) break;
    }
    const s = newSite(state, k, p, p, spot[0]!, spot[1]!, 0, null);
    const g = newBand(state, k, p, p, s, 0, B_STAY);
    const size = clamp(Math.round(pe.band[1] * (0.7 + 0.6 * draws.next())), pe.band[0], pe.band[2]);
    const made: number[] = [];
    for (let q = 0; q < size; q++) {
      // The first two are grown (a woman and a man); the rest of every age, the young most.
      const age = q < 2 ? pe.maturity + (0.45 * pe.lifespan - pe.maturity) * draws.next() : Math.min(0.95 * pe.lifespan, -Math.log(1 - 0.97 * draws.next()) * 0.33 * pe.lifespan);
      const sex = q < 2 ? (q === 0 ? FEMALE : MALE) : draws.next() < 0.5 ? FEMALE : MALE;
      made.push(newPerson(k, p, g, sex, -age * YEAR - draws.next() * DAY, NONE, 0.9));
    }
    // Children with their mothers: a woman of the band old enough to be one.
    for (const i of made) {
      const age = -P.born[i]! / YEAR;
      if (age >= pe.maturity) continue;
      for (const w of made) {
        const gap = (P.born[i]! - P.born[w]!) / YEAR;
        if (P.sex[w] === FEMALE && gap >= pe.maturity && gap <= pe.fertileUntil - pe.maturity * 0.2) { P.mother[i] = w; P.lastBirth[w] = Math.max(P.lastBirth[w]!, yearsAt(P.born[i]!)); break; }
      }
    }
    Bd.store[g] = size * CARRY;
  }
  rollCall(state, k, 0);
}

/**
 * At the start: whether another band camps too near (x, z) for a band of people `p` (2.5 km; 5 km from folk it fears
 * or hates much), the distances shrunk by `scale` when the land is crowded.
 */
function crowdedAt(state: SimState, k: Kin, p: number, x: number, z: number, scale: number): boolean {
  const Bd = state.bands;
  for (let h = 0; h < k.bandAt.top; h++) {
    if (Bd.people[h] === EMPTY) continue;
    const r = (STANDING[p * FACTION_COUNT + Bd.faction[h]!]! < -0.5 || STANDING[Bd.faction[h]! * FACTION_COUNT + p]! < -0.5 ? 5_000 : 2_500) * scale;
    if ((Bd.x1[h]! - x) ** 2 + (Bd.z1[h]! - z) ** 2 < r * r) return true;
  }
  return false;
}

/** The people counted at time `t`. */
export interface PeopleCensus {
  /** Per people: alive, children among them, bands. */
  alive: number[];
  children: number[];
  bands: number[];
  /** Per people: sites with huts, villages, huts, hectares tilled. */
  sites: number[];
  villages: number[];
  huts: number[];
  fields: number[];
}

export function peopleCensus(state: Pick<SimState, 'persons' | 'bands' | 'sites' | 'field' | 'personSlots' | 'bandSlots' | 'siteSlots'>, t: number): PeopleCensus {
  const P = state.persons, Bd = state.bands, S = state.sites, z = (): number[] => new Array<number>(PEOPLE_COUNT).fill(0);
  const c: PeopleCensus = { alive: z(), children: z(), bands: z(), sites: z(), villages: z(), huts: z(), fields: z() };
  for (let i = 0; i < state.personSlots; i++) {
    if (!aliveAt(P.people, P, i, t)) continue;
    const p = P.people[i]!;
    c.alive[p]!++;
    if ((t - P.born[i]!) / YEAR < PEOPLES[p]!.maturity) c.children[p]!++;
  }
  for (let g = 0; g < state.bandSlots; g++) if (Bd.people[g] !== EMPTY && Bd.count[g]! > 0) c.bands[Bd.people[g]!]!++;
  for (let s = 0; s < state.siteSlots; s++) {
    const p = S.people[s]!;
    if (p === EMPTY) continue;
    if (S.huts[s]! > 0) c.sites[p]!++;
    if (S.village[s]) c.villages[p]!++;
    c.huts[p]! += S.huts[s]!;
  }
  for (let q = 0; q < state.field.tilled.length; q++) {
    const s = state.field.farm[q]!;
    if (s !== NONE && S.people[s] !== EMPTY) c.fields[S.people[s]!]! += state.field.tilled[q]!;
  }
  return c;
}

/** Whether site `s` stands at `t` (made by then, not let go). */
export function siteStandsAt(S: SimState['sites'], s: number, t: number): boolean {
  return S.people[s] !== EMPTY && S.founded[s]! <= t;
}
