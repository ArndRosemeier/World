/**
 * The animals' kinds, as data: one set of rules (fauna.ts) for all of them, and a row here for each. Arnd (M3): "The
 * pack should have a lot. I think its better to have variety right from the start." So the first animals are eleven
 * kinds of the library's realistic mammals, four of its birds (Arnd: "What about birds?"), and the hares and rabbits
 * that live in the fields as numbers (plants.ts). Farm animals come with the settlements (docs/BOARD.md).
 *
 * Numbers are rough field values (Europe's deer, boar, wolves and the rest), bent where a 200 km² peninsula needs it:
 * predators are denser than they would be on so little land, so they meet; when they die out, wanderers come over
 * the neck (`immigrate`).
 */
import { BROADLEAF, GRASS, HEATH, PINE } from './plants';
import { GUILDS } from './state';

/** Plant-eaters: their capacity comes from the fields' cover (fauna.ts). */
export const HERBIVORE = 0;
/** Meat-eaters: they hunt the herbivores (`prey`) and the fields' small grazers (`grazers`). */
export const PREDATOR = 1;
/** Bears: they eat the fields like a herbivore and now and then take a young one. */
export const OMNIVORE = 2;

/** When in the day a kind is about (the members' routine in living mode, fauna.ts `activeAt`). */
export const CREPUSCULAR = 0, NOCTURNAL = 1, DIURNAL = 2;

export interface Hunting {
  /** Prey kinds (by key) and how much it likes each (0..1). */
  readonly prey: Readonly<Record<string, number>>;
  /** The small grazers of the fields (hares, rabbits): how much of its food they can be, 0..1. */
  readonly grazers: number;
  /** Food an adult needs a day, kg of meat. */
  readonly need: number;
  /** How far it goes to a hunt from where its group is, metres. */
  readonly radius: number;
  /** The chance that one attack on a healthy adult of its main prey succeeds. */
  readonly success: number;
}

export interface Species {
  readonly key: string;
  readonly name: string;
  /** What a group of them is called: herd, sounder, pack, band... */
  readonly groupName: string;
  /**
   * WildMesh3D ids to draw it with near the eye: the male's, then the female's where they differ (names only: the
   * models live in the private PrivateAssets repo; app/beasts.ts draws them).
   */
  readonly library: readonly string[];
  /** The marker's colour, sRGB. */
  readonly colour: string;
  /** Shoulder height and body length, m (the markers' size). */
  readonly height: number;
  readonly length: number;
  readonly diet: 0 | 1 | 2;
  /** Adult weight, kg. */
  readonly mass: number;
  /** Plant food per guild (grass, heath, broadleaf, pine), shares summing to 1; zeros for a predator. */
  readonly forage: readonly number[];
  /** Dry matter an adult eats a day, kg (how hard it presses on the fields and on the others that share its food). */
  readonly intake: number;
  /**
   * A plant-eater: animals per km² where its habitat suits it fully and the ground is all its food, uneaten, in summer
   * (the scale of its capacity; real ground offers a fifth of that or less). A hunter: animals per km² of land at the start.
   */
  readonly density: number;
  /** Habitat: how it likes the trees' cover (−1 shuns them, 0 does not care, 1 wants woods) and wet ground (−1..1). */
  readonly woods: number;
  readonly wet: number;
  /** Heights it lives between, metres (smoothly), or null for anywhere. */
  readonly heights: readonly [number, number] | null;
  /** Group sizes: below `min` a group looks for another to join, above `max` it splits. */
  readonly group: readonly [min: number, usual: number, max: number];
  /** How far its members keep from the group's middle, and how far the middle moves in a day at most, metres. */
  readonly spread: number;
  readonly roam: number;
  /** Walking and running speed, m/s (a bird: running is flying). */
  readonly walk: number;
  readonly run: number;
  /** A bird: its group flies to the day's place (at `run`), and its members take off when they run. */
  readonly flies: boolean;
  /** It follows the hunters: a kill near draws the group to it for the scraps (crows). */
  readonly scavenges: boolean;
  readonly activity: 0 | 1 | 2;
  /** Age at first breeding, and the age at which its kind is old (deaths climb past 70 % of it), years. */
  readonly maturity: number;
  readonly lifespan: number;
  /** Young per birth on average, years between births, and when in the year they are born (time of year, `yearsAt`). */
  readonly litter: number;
  readonly interval: number;
  readonly birth: number;
  /** Only this many females of a group breed in a year (a wolf pack's one pair); 0: all. */
  readonly breeders: number;
  /** Deaths per year of an adult, and extra deaths per year in the first year, of everything but hunger and hunters. */
  readonly mortality: number;
  readonly young: number;
  /** Age at which the young leave their mother's group to live on their own (solitary kinds and packs), years; 0: they stay. */
  readonly disperse: number;
  /** As prey: the chance that a healthy adult gets away from an attack, 0..1 (multiplies the hunter's `success`). */
  readonly wary: number;
  readonly hunting: Hunting | null;
  /**
   * A territorial kind: a group (a pack, or a solitary animal) settles only where no settled one of its kind is within
   * this many metres, and breeds only once settled; until then it wanders. 0: not territorial.
   */
  readonly territory: number;
  /** Times of year it sleeps through in a den: no food, no moves (bears). */
  readonly hibernates: readonly [number, number] | null;
  /** When fewer than this are left, wanderers come over the neck now and then. */
  readonly immigrate: number;
}

const f = (grass: number, heath: number, broadleaf: number, pine: number): number[] => {
  const out = new Array<number>(GUILDS).fill(0);
  out[GRASS] = grass; out[HEATH] = heath; out[BROADLEAF] = broadleaf; out[PINE] = pine;
  return out;
};

/** The kinds, in a fixed order: their index is the `species` column of the animals and groups (state.ts). */
export const SPECIES: readonly Species[] = [
  {
    key: 'red-deer', name: 'red deer', groupName: 'herd', library: ['red-deer-male', 'female-deer'], colour: '#a0522d', height: 1.2, length: 2.2,
    diet: HERBIVORE, mass: 110, forage: f(0.55, 0.25, 0.15, 0.05), intake: 3, density: 28, woods: 0.2, wet: 0, heights: null,
    group: [3, 10, 24], spread: 70, roam: 2_000, walk: 1.2, run: 13, flies: false, scavenges: false, activity: CREPUSCULAR,
    maturity: 2, lifespan: 16, litter: 0.9, interval: 1, birth: 0.45, breeders: 0, mortality: 0.06, young: 0.25, disperse: 0,
    wary: 0.8, hunting: null, territory: 0, hibernates: null, immigrate: 6,
  },
  {
    key: 'roe-deer', name: 'roe deer', groupName: 'family', library: ['buck', 'doe'], colour: '#c08040', height: 0.75, length: 1.2,
    diet: HERBIVORE, mass: 25, forage: f(0.25, 0.2, 0.45, 0.1), intake: 1, density: 80, woods: 0.6, wet: 0, heights: null,
    group: [1, 3, 6], spread: 40, roam: 700, walk: 1, run: 14, flies: false, scavenges: false, activity: CREPUSCULAR,
    maturity: 1, lifespan: 10, litter: 1.7, interval: 1, birth: 0.42, breeders: 0, mortality: 0.12, young: 0.3, disperse: 1,
    wary: 0.7, hunting: null, territory: 0, hibernates: null, immigrate: 6,
  },
  {
    key: 'moose', name: 'moose', groupName: 'cow and calf', library: ['moose'], colour: '#4a3a2a', height: 2, length: 2.8,
    diet: HERBIVORE, mass: 400, forage: f(0.1, 0.15, 0.45, 0.3), intake: 10, density: 4.5, woods: 0.7, wet: 0.8, heights: [0, 500],
    group: [1, 1, 3], spread: 50, roam: 1_500, walk: 1.2, run: 12, flies: false, scavenges: false, activity: CREPUSCULAR,
    maturity: 2, lifespan: 18, litter: 1.3, interval: 1, birth: 0.4, breeders: 0, mortality: 0.06, young: 0.25, disperse: 1,
    wary: 0.9, hunting: null, territory: 0, hibernates: null, immigrate: 4,
  },
  {
    key: 'wild-boar', name: 'wild boar', groupName: 'sounder', library: ['wild-boar'], colour: '#3b3b3b', height: 0.9, length: 1.5,
    diet: HERBIVORE, mass: 80, forage: f(0.3, 0.1, 0.55, 0.05), intake: 2.5, density: 12, woods: 0.8, wet: 0.3, heights: [0, 700],
    group: [2, 8, 20], spread: 50, roam: 1_500, walk: 1, run: 11, flies: false, scavenges: false, activity: NOCTURNAL,
    maturity: 1.5, lifespan: 10, litter: 4.5, interval: 1, birth: 0.27, breeders: 0, mortality: 0.2, young: 1.2, disperse: 0,
    wary: 0.75, hunting: null, territory: 0, hibernates: null, immigrate: 6,
  },
  {
    key: 'chamois', name: 'chamois', groupName: 'herd', library: ['chamois-male'], colour: '#8a6a4a', height: 0.8, length: 1.2,
    diet: HERBIVORE, mass: 35, forage: f(0.45, 0.45, 0.05, 0.05), intake: 1.3, density: 70, woods: -0.7, wet: -0.5, heights: [450, 1_400],
    group: [3, 12, 30], spread: 60, roam: 1_200, walk: 0.9, run: 12, flies: false, scavenges: false, activity: DIURNAL,
    maturity: 2.5, lifespan: 15, litter: 0.9, interval: 1, birth: 0.42, breeders: 0, mortality: 0.07, young: 0.3, disperse: 0,
    wary: 0.85, hunting: null, territory: 0, hibernates: null, immigrate: 6,
  },
  {
    key: 'wild-horse', name: 'wild horse', groupName: 'band', library: ['horse'], colour: '#b08a5a', height: 1.4, length: 2.3,
    diet: HERBIVORE, mass: 300, forage: f(0.8, 0.15, 0.03, 0.02), intake: 7, density: 9, woods: -0.8, wet: 0, heights: [0, 800],
    group: [3, 9, 20], spread: 80, roam: 3_000, walk: 1.3, run: 15, flies: false, scavenges: false, activity: DIURNAL,
    maturity: 3, lifespan: 22, litter: 0.75, interval: 1, birth: 0.33, breeders: 0, mortality: 0.04, young: 0.25, disperse: 0,
    wary: 0.9, hunting: null, territory: 0, hibernates: null, immigrate: 5,
  },
  {
    key: 'bison', name: 'bison', groupName: 'herd', library: ['buffalo'], colour: '#5a3a22', height: 1.8, length: 3,
    diet: HERBIVORE, mass: 600, forage: f(0.75, 0.1, 0.1, 0.05), intake: 14, density: 5, woods: -0.2, wet: 0, heights: [0, 600],
    group: [4, 14, 30], spread: 90, roam: 3_000, walk: 1.1, run: 12, flies: false, scavenges: false, activity: DIURNAL,
    maturity: 3, lifespan: 20, litter: 0.75, interval: 1, birth: 0.33, breeders: 0, mortality: 0.035, young: 0.25, disperse: 0,
    wary: 0.95, hunting: null, territory: 0, hibernates: null, immigrate: 6,
  },
  {
    key: 'wolf', name: 'wolf', groupName: 'pack', library: ['wolf-1'], colour: '#7c7c84', height: 0.8, length: 1.5,
    diet: PREDATOR, mass: 40, forage: f(0, 0, 0, 0), intake: 0, density: 0.045, woods: 0.2, wet: 0, heights: null,
    group: [2, 6, 12], spread: 40, roam: 5_000, walk: 1.6, run: 15, flies: false, scavenges: false, activity: CREPUSCULAR,
    maturity: 2, lifespan: 10, litter: 5, interval: 1, birth: 0.33, breeders: 1, mortality: 0.12, young: 0.9, disperse: 2,
    wary: 1, hunting: { prey: { 'red-deer': 1, 'roe-deer': 0.4, 'wild-boar': 0.6, moose: 0.5, chamois: 0.4, 'wild-horse': 0.4, bison: 0.2 }, grazers: 0.1, need: 2.5, radius: 6_000, success: 0.4 },
    territory: 6000, hibernates: null, immigrate: 2,
  },
  {
    key: 'brown-bear', name: 'brown bear', groupName: 'sow and cubs', library: ['brown-bear'], colour: '#6b4423', height: 1.2, length: 2.2,
    diet: OMNIVORE, mass: 250, forage: f(0.35, 0.3, 0.3, 0.05), intake: 6, density: 0.6, woods: 0.5, wet: 0, heights: null,
    group: [1, 1, 4], spread: 30, roam: 2_500, walk: 1.1, run: 13, flies: false, scavenges: false, activity: CREPUSCULAR,
    maturity: 5, lifespan: 28, litter: 2, interval: 2.5, birth: 0.05, breeders: 0, mortality: 0.04, young: 0.4, disperse: 2,
    wary: 1, hunting: { prey: { 'red-deer': 0.6, moose: 0.5, 'wild-boar': 0.5, 'roe-deer': 0.4 }, grazers: 0, need: 4, radius: 2_500, success: 0.12 },
    territory: 4000, hibernates: [0.9, 0.24], immigrate: 2,
  },
  {
    key: 'lynx', name: 'lynx', groupName: 'mother and kittens', library: ['lynx'], colour: '#c9a46a', height: 0.65, length: 1.1,
    diet: PREDATOR, mass: 22, forage: f(0, 0, 0, 0), intake: 0, density: 0.015, woods: 0.7, wet: 0, heights: null,
    group: [1, 1, 4], spread: 25, roam: 3_000, walk: 1, run: 13, flies: false, scavenges: false, activity: NOCTURNAL,
    maturity: 2, lifespan: 15, litter: 2, interval: 1, birth: 0.42, breeders: 0, mortality: 0.1, young: 1, disperse: 1,
    wary: 1, hunting: { prey: { 'roe-deer': 1, chamois: 0.5, 'red-deer': 0.2, pheasant: 0.1 }, grazers: 0.4, need: 1.4, radius: 3_000, success: 0.25 },
    territory: 12_000, hibernates: null, immigrate: 1,
  },
  {
    key: 'fox', name: 'red fox', groupName: 'vixen and cubs', library: ['fox'], colour: '#d2691e', height: 0.4, length: 0.9,
    diet: PREDATOR, mass: 7, forage: f(0, 0, 0, 0), intake: 0, density: 0.8, woods: 0.1, wet: 0, heights: null,
    group: [1, 1, 6], spread: 30, roam: 1_500, walk: 1.1, run: 13, flies: false, scavenges: false, activity: NOCTURNAL,
    maturity: 1, lifespan: 7, litter: 4.5, interval: 1, birth: 0.27, breeders: 0, mortality: 0.3, young: 1.1, disperse: 0.6,
    wary: 1, hunting: { prey: { pheasant: 0.7, duck: 0.6, goose: 0.3 }, grazers: 1, need: 0.5, radius: 1_500, success: 0.2 },
    territory: 800, hibernates: null, immigrate: 6,
  },
  // Birds: the library's four realistic wild ones (Arnd: "What about birds?"). They fly to the day's place.
  {
    key: 'goose', name: 'greylag goose', groupName: 'flock', library: ['goose'], colour: '#9a9a8a', height: 0.7, length: 0.9,
    diet: HERBIVORE, mass: 3.3, forage: f(0.9, 0.1, 0, 0), intake: 0.35, density: 20, woods: -0.9, wet: 0.7, heights: [0, 400],
    group: [4, 25, 70], spread: 30, roam: 3_000, walk: 0.6, run: 16, flies: true, scavenges: false, activity: DIURNAL,
    maturity: 2, lifespan: 15, litter: 5, interval: 1, birth: 0.38, breeders: 0, mortality: 0.15, young: 0.9, disperse: 0,
    wary: 0.75, hunting: null, territory: 0, hibernates: null, immigrate: 10,
  },
  {
    key: 'duck', name: 'mallard', groupName: 'flock', library: ['duck'], colour: '#3f6f4f', height: 0.35, length: 0.6,
    diet: HERBIVORE, mass: 1.1, forage: f(0.7, 0.3, 0, 0), intake: 0.12, density: 30, woods: -0.3, wet: 1, heights: [0, 500],
    group: [3, 12, 40], spread: 25, roam: 2_000, walk: 0.5, run: 18, flies: true, scavenges: false, activity: CREPUSCULAR,
    maturity: 1, lifespan: 8, litter: 8, interval: 1, birth: 0.36, breeders: 0, mortality: 0.35, young: 1.2, disperse: 0,
    wary: 0.7, hunting: null, territory: 0, hibernates: null, immigrate: 10,
  },
  {
    key: 'pheasant', name: 'pheasant', groupName: 'brood', library: ['pheasant'], colour: '#b5651d', height: 0.35, length: 0.8,
    diet: HERBIVORE, mass: 1.2, forage: f(0.5, 0.3, 0.2, 0), intake: 0.07, density: 30, woods: 0.3, wet: -0.3, heights: [0, 600],
    group: [1, 5, 14], spread: 25, roam: 600, walk: 0.7, run: 10, flies: true, scavenges: false, activity: DIURNAL,
    maturity: 1, lifespan: 5, litter: 7, interval: 1, birth: 0.4, breeders: 0, mortality: 0.35, young: 1, disperse: 0,
    wary: 0.6, hunting: null, territory: 0, hibernates: null, immigrate: 10,
  },
  {
    key: 'crow', name: 'carrion crow', groupName: 'flock', library: ['crow'], colour: '#222228', height: 0.3, length: 0.45,
    diet: OMNIVORE, mass: 0.5, forage: f(0.75, 0.15, 0.1, 0), intake: 0.05, density: 15, woods: 0.2, wet: 0, heights: null,
    group: [2, 10, 40], spread: 40, roam: 4_000, walk: 0.6, run: 14, flies: true, scavenges: true, activity: DIURNAL,
    maturity: 2, lifespan: 10, litter: 4, interval: 1, birth: 0.38, breeders: 0, mortality: 0.25, young: 0.9, disperse: 0,
    wary: 0.9, hunting: null, territory: 0, hibernates: null, immigrate: 10,
  },
];

export const SPECIES_COUNT = SPECIES.length;

/** A kind's index by its key, or a loud error. */
export function speciesIndex(key: string): number {
  const i = SPECIES.findIndex((s) => s.key === key);
  if (i < 0) throw new Error(`species: no kind "${key}" (known: ${SPECIES.map((s) => s.key).join(', ')})`);
  return i;
}

/**
 * How much two kinds eat the same food, 0..1: the overlap of their diets over the guilds; a tenth of it between a bird
 * and a beast (seeds, shoots and grubs against leaves and grass), and three tenths between two kinds of bird (each
 * picks its own seeds and grubs from the same ground) (`OVERLAP[a * SPECIES_COUNT + b]`).
 */
export const OVERLAP: Float64Array = (() => {
  const out = new Float64Array(SPECIES_COUNT * SPECIES_COUNT);
  for (let a = 0; a < SPECIES_COUNT; a++) {
    for (let b = 0; b < SPECIES_COUNT; b++) {
      let o = 0;
      for (let g = 0; g < GUILDS; g++) o += Math.min(SPECIES[a]!.forage[g]!, SPECIES[b]!.forage[g]!);
      const fa = SPECIES[a]!.flies, fb = SPECIES[b]!.flies;
      out[a * SPECIES_COUNT + b] = o * (fa !== fb ? 0.1 : fa && a !== b ? 0.3 : 1);
    }
  }
  return out;
})();

/** How much hunter `h` likes prey `p` (0 when it does not hunt it): `PREY[h * SPECIES_COUNT + p]`. */
export const PREY: Float64Array = (() => {
  const out = new Float64Array(SPECIES_COUNT * SPECIES_COUNT);
  SPECIES.forEach((s, h) => {
    if (!s.hunting) return;
    for (const [key, like] of Object.entries(s.hunting.prey)) out[h * SPECIES_COUNT + speciesIndex(key)] = like;
  });
  return out;
})();

/** Whether a kind eats the fields' plants (herbivores and bears). */
export const grazes = (s: number): boolean => SPECIES[s]!.diet !== PREDATOR;
