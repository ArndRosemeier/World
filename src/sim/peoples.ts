/**
 * The peoples, as data: one set of rules (people.ts) for all of them, and a row here for each (as the animals' kinds,
 * species.ts). Arnd (M4) chose five to start with: humans, dwarves, elves, halflings and orcs. Each has its own span of
 * life, its own pace of children, its own way of feeding itself and its own land: humans on the coasts and in the
 * valleys, dwarves in the mesas and the mountains, elves in the old woods, halflings on the meadows and low hills,
 * orcs on the open uplands, hunting the big herds. Their bodies are Actors' races (by name: `actors`); children are
 * the adult body with child proportions there.
 *
 * Food is counted in rations: what an adult human eats in a day (about 2,200 kcal).
 */

/** The wild foods people gather, per square kilometre (a tract, people.ts): the four guilds' fruits, the shore, fresh water. */
export const ROOTS = 0, BERRIES = 1, NUTS = 2, CONES = 3, SHORE = 4, FISH = 5;
export const FOODS = 6;
export const FOOD_NAMES = ['roots and greens', 'berries', 'nuts and acorns', 'pine nuts', 'shellfish and sea fish', 'river and lake fish'] as const;

export interface Food {
  /** Rations a km² gives in a year at full cover of its guild (or all shore, all river bank). */
  readonly yield: number;
  /** When in the year it comes (a time of year, `yearsAt`), and over how long either side (years). */
  readonly peak: number;
  readonly spread: number;
  /** The share of its yield that comes whatever the season (the rest by the season). */
  readonly steady: number;
  /** Days it stands before it rots or the animals have it (the standing stock's keeping). */
  readonly keeps: number;
}

/**
 * The wild foods. Rough values, bent so a band of foragers needs more land than it can reach from one camp in a year
 * (it moves with the seasons) while a stretch of shore or a river with its fish runs feeds it the year round: roots and greens from the grass in spring and summer; berries and hazel from the heath in late
 * summer; nuts and acorns from the broadleaf woods in autumn (they keep through winter); a little from the pines; the
 * shore's shellfish, fish and eggs all year; fish in rivers and lakes, most in the autumn runs.
 */
export const FOOD: readonly Food[] = [
  { yield: 150, peak: 0.42, spread: 0.2, steady: 0.15, keeps: 25 },
  { yield: 250, peak: 0.62, spread: 0.1, steady: 0, keeps: 30 },
  { yield: 500, peak: 0.75, spread: 0.08, steady: 0, keeps: 120 },
  { yield: 80, peak: 0.75, spread: 0.12, steady: 0.1, keeps: 120 },
  { yield: 5_000, peak: 0.45, spread: 0.25, steady: 0.6, keeps: 30 },
  { yield: 3_500, peak: 0.72, spread: 0.1, steady: 0.45, keeps: 20 },
];

export interface People {
  readonly key: string;
  readonly name: string;
  readonly plural: string;
  /** Actors' race id: the body they are drawn with. */
  readonly actors: string;
  /** The marker's colour, sRGB. */
  readonly colour: string;
  /** A grown one's height, m (the markers). */
  readonly height: number;
  /** Age at which one is grown (works, has children), years. */
  readonly maturity: number;
  /** Deaths of old age climb past 70 % of this age, years. */
  readonly lifespan: number;
  /** A woman has children from `maturity` to this age. */
  readonly fertileUntil: number;
  /** Years between a woman's children on the move, and once her band lives in one place with a store (the settled life). */
  readonly interval: number;
  readonly settledInterval: number;
  /** Deaths a year of a grown one (illness, mishap), and extra deaths a year of a baby (first year) and a child. */
  readonly mortality: number;
  readonly infant: number;
  readonly child: number;
  /** Rations a grown one eats a day (a child half). */
  readonly need: number;
  /** Walking speed, m/s. */
  readonly walk: number;
  /** Band sizes: below `min` a band joins another, above `max` it splits. */
  readonly band: readonly [min: number, usual: number, max: number];
  /** How far its foragers go from camp, metres. */
  readonly reach: number;
  /** How well it uses each wild food (FOODS), 0..1. */
  readonly foods: readonly number[];
  /** How well it hunts the animals, 0..1, and which (by kind key, how much it likes each). */
  readonly hunting: number;
  readonly game: Readonly<Record<string, number>>;
  /** How well it tills the ground, 0..1 (0: it never does), and whether it fells woods for its fields. */
  readonly tills: number;
  readonly fells: boolean;
  /** What its shelters are called; how many live in one; days of a grown one's work to build one. */
  readonly hut: string;
  readonly hutHolds: number;
  readonly hutWork: number;
  /** Its shelter's width, height and length (m), and how high it stands (an elf's flet is up in the trees). */
  readonly hutShape: readonly [number, number, number, number];
  /** Trees it fells for a hut's timber, and a hut's hearth burns a year (none: it gathers dead wood, or builds without). */
  readonly timber: number;
  readonly firewood: number;
  /** Its land: the heights it likes (smoothly), how it likes trees' cover (−1..1, as an animal's: life.ts `woodsLike`), the coast (0..1) and steep rock (0..1). */
  readonly heights: readonly [number, number];
  readonly woods: number;
  readonly coast: number;
  readonly rock: number;
  /** How much the cold of winter without a roof hurts it, 0..1. */
  readonly cold: number;
  /** Bands at the start. */
  readonly bands: number;
}

const foods = (roots: number, berries: number, nuts: number, cones: number, shore: number, fish: number): number[] => [roots, berries, nuts, cones, shore, fish];

/** The peoples, in a fixed order: their index is the `people` column of persons, bands and sites (state.ts). */
export const PEOPLES: readonly People[] = [
  {
    key: 'human', name: 'human', plural: 'humans', actors: 'human', colour: '#e8c39e', height: 1.72,
    maturity: 16, lifespan: 72, fertileUntil: 42, interval: 3.6, settledInterval: 2.6,
    mortality: 0.012, infant: 0.16, child: 0.012, need: 1, walk: 1.25, band: [10, 24, 44], reach: 4_000,
    foods: foods(1, 0.9, 0.9, 0.6, 1, 1), hunting: 0.8, game: { 'red-deer': 1, 'roe-deer': 0.8, 'wild-boar': 0.8, moose: 0.6, 'wild-horse': 0.5, bison: 0.4, goose: 0.2, duck: 0.2, pheasant: 0.2 },
    tills: 1, fells: true, hut: 'hut', hutHolds: 6, hutWork: 40, hutShape: [4, 3, 5, 0], timber: 14, firewood: 3,
    heights: [-50, 450], woods: 0, coast: 0.6, rock: 0, cold: 1, bands: 12,
  },
  {
    key: 'dwarf', name: 'dwarf', plural: 'dwarves', actors: 'dwarf', colour: '#c0504d', height: 1.35,
    maturity: 30, lifespan: 220, fertileUntil: 140, interval: 9, settledInterval: 6,
    mortality: 0.006, infant: 0.1, child: 0.006, need: 1, walk: 1, band: [8, 20, 40], reach: 4_000,
    foods: foods(1, 0.9, 0.8, 1, 0.3, 0.8), hunting: 0.9, game: { chamois: 1, 'red-deer': 0.8, 'wild-boar': 0.7, 'roe-deer': 0.6, 'wild-horse': 0.4, bison: 0.5 },
    tills: 0.9, fells: true, hut: 'stone house', hutHolds: 8, hutWork: 70, hutShape: [5, 3.5, 5, 0], timber: 5, firewood: 2,
    heights: [150, 1_300], woods: -0.1, coast: 0, rock: 1, cold: 0.3, bands: 4,
  },
  {
    key: 'elf', name: 'elf', plural: 'elves', actors: 'elf', colour: '#7fb069', height: 1.85,
    maturity: 80, lifespan: 650, fertileUntil: 420, interval: 20, settledInterval: 15,
    mortality: 0.003, infant: 0.04, child: 0.002, need: 0.6, walk: 1.35, band: [6, 14, 30], reach: 5_000,
    foods: foods(0.8, 1, 1, 0.8, 0.5, 0.9), hunting: 1, game: { 'red-deer': 1, 'roe-deer': 1, 'wild-boar': 0.6, moose: 0.7, pheasant: 0.2 },
    tills: 0, fells: false, hut: 'flet', hutHolds: 5, hutWork: 25, hutShape: [4, 1, 4, 7], timber: 0, firewood: 0,
    heights: [-50, 700], woods: 0.5, coast: 0.1, rock: 0, cold: 0.5, bands: 3,
  },
  {
    key: 'halfling', name: 'halfling', plural: 'halflings', actors: 'halfling', colour: '#e3b04b', height: 1.05,
    maturity: 22, lifespan: 110, fertileUntil: 55, interval: 3.4, settledInterval: 2.5,
    mortality: 0.009, infant: 0.1, child: 0.008, need: 0.8, walk: 1, band: [8, 20, 40], reach: 3_500,
    foods: foods(1, 1, 0.9, 0.5, 0.6, 0.9), hunting: 0.4, game: { 'roe-deer': 1, pheasant: 0.4, duck: 0.3, goose: 0.3 },
    tills: 1, fells: true, hut: 'smial', hutHolds: 6, hutWork: 35, hutShape: [5, 1.6, 5, 0], timber: 6, firewood: 2,
    heights: [0, 500], woods: -0.15, coast: 0.2, rock: 0, cold: 0.8, bands: 4,
  },
  {
    key: 'orc', name: 'orc', plural: 'orcs', actors: 'orc', colour: '#5d7a3a', height: 1.92,
    maturity: 14, lifespan: 55, fertileUntil: 38, interval: 3, settledInterval: 2.4,
    mortality: 0.016, infant: 0.16, child: 0.012, need: 1.1, walk: 1.35, band: [10, 26, 50], reach: 5_500,
    foods: foods(0.9, 0.7, 0.6, 0.5, 0.8, 0.9), hunting: 1, game: { bison: 1, 'wild-horse': 1, 'red-deer': 0.9, moose: 0.8, 'wild-boar': 0.9, chamois: 0.5 },
    tills: 0.6, fells: true, hut: 'longhouse', hutHolds: 10, hutWork: 50, hutShape: [5, 3.5, 11, 0], timber: 22, firewood: 4,
    heights: [0, 900], woods: -0.2, coast: 0.15, rock: 0.4, cold: 0.4, bands: 4,
  },
];

export const PEOPLE_COUNT = PEOPLES.length;

/** A people's index by its key, or a loud error. */
export function peopleIndex(key: string): number {
  const i = PEOPLES.findIndex((p) => p.key === key);
  if (i < 0) throw new Error(`peoples: no people "${key}" (known: ${PEOPLES.map((p) => p.key).join(', ')})`);
  return i;
}

/**
 * How each people stands towards each other, −1 (fear, hatred) … 1 (kin): `STANDINGS[a][b]` is how `a` feels about `b`
 * (not always what `b` feels about `a`). The first factions are the peoples themselves (BAND and SITE `faction`): bands
 * keep their camps clear of the folk they fear (people.ts). Standings that change with contact, alliances and feuds
 * come with conflict (v2).
 */
export const STANDINGS: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  human: { human: 1, dwarf: 0.3, elf: 0.2, halfling: 0.5, orc: -0.6 },
  dwarf: { human: 0.3, dwarf: 1, elf: -0.3, halfling: 0.6, orc: -0.7 },
  elf: { human: 0.2, dwarf: -0.3, elf: 1, halfling: 0.4, orc: -0.9 },
  halfling: { human: 0.5, dwarf: 0.6, elf: 0.4, halfling: 1, orc: -0.8 },
  orc: { human: -0.4, dwarf: -0.6, elf: -0.8, halfling: -0.2, orc: 0.6 },
};

/** Factions at the start: one per people, its index the people's (BAND and SITE `faction`). */
export const FACTION_COUNT = PEOPLE_COUNT;

/** How faction `a` stands towards faction `b`, −1..1 (`STANDING[a * FACTION_COUNT + b]`). */
export const STANDING: Float64Array = (() => {
  const out = new Float64Array(FACTION_COUNT * FACTION_COUNT);
  PEOPLES.forEach((a, i) => PEOPLES.forEach((b, j) => {
    const v = STANDINGS[a.key]?.[b.key];
    if (v === undefined) throw new Error(`peoples: no standing of ${a.key} towards ${b.key}`);
    out[i * FACTION_COUNT + j] = v;
  }));
  return out;
})();
