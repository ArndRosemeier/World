/**
 * The peninsula's land as data for `@futuremagic/land`: a temperate country by a cool sea. Lowland meadows and woods
 * along the coasts, moor on the uplands, bare fell on the high ground of its spine; the neck to the mainland rises to a
 * high saddle. Moisture and temperature change over hundreds of kilometres, so on 24 km the biomes follow height and
 * how far inland a place lies.
 */
import type { HydroOptions, LandShape } from '@futuremagic/land';

export const WORLD_SHAPE: LandShape = {
  continentSpacing: 900_000,
  landFraction: 0.45,
  seaDepth: 2_200,
  // A spine of hills and a few mountains: room for people below, a range to cross, a saddle at the neck.
  mountainHeight: 1_500,
  rangeSpacing: 30_000,
  drama: 0.6,
  baseTemperature: 10,
  northCooling: 0.012,
  // A few islands far out (the coast's own islets come with its roughness): rare, so they do not dot the sea evenly.
  islands: { cell: 6_000, chance: 0.05, radius: [400, 1_100], off: 2_500 },
  biomes: [
    { id: 'fell', temperature: [-40, 4.5], moisture: [0, 1], elevation: [850, 9_000], landforms: { perKm2: 30, relief: 9, mix: { tor: 4, boulders: 4, scarp: 2, gully: 2 } } },
    { id: 'moor', temperature: [-40, 7], moisture: [0, 1], elevation: [450, 9_000], landforms: { perKm2: 40, relief: 7, mix: { knoll: 3, tor: 2, dell: 2, gully: 3, boulders: 2 } } },
    { id: 'woods', temperature: [6, 20], moisture: [0.6, 1], landforms: { perKm2: 46, relief: 8, mix: { knoll: 3, dell: 3, gully: 3, ridge: 1, boulders: 1 } } },
    { id: 'meadow', temperature: [6, 20], moisture: [0.3, 0.6], landforms: { perKm2: 44, relief: 6, mix: { knoll: 4, dell: 3, gully: 2, scarp: 1 } } },
    { id: 'heath', temperature: [6, 20], moisture: [0, 0.3], landforms: { perKm2: 40, relief: 6, mix: { knoll: 3, tor: 2, dell: 2, boulders: 2 } } },
  ],
  landforms: [
    { id: 'knoll', shape: 'knoll', size: [80, 260], height: [4, 14] },
    { id: 'tor', shape: 'tor', size: [70, 200], height: [8, 22], rock: 1 },
    { id: 'dell', shape: 'dell', size: [50, 150], height: [3, 7], pond: 0.3 },
    { id: 'gully', shape: 'gully', size: [150, 400], width: [18, 40], height: [3, 9], rock: 0.2 },
    { id: 'ridge', shape: 'ridge', size: [200, 480], width: [60, 110], height: [8, 22], rock: 0.4 },
    { id: 'scarp', shape: 'scarp', size: [150, 420], width: [14, 28], height: [5, 12], rock: 0.5 },
    { id: 'boulders', shape: 'boulders', size: [30, 90], height: [0, 0], rock: 1 },
  ],
  // Stretches of 5 km: the peninsula holds a mix of them (the land's default, 11 km, gives it one or two).
  kindCell: 5_000,
  kinds: [
    { id: 'open', share: 0.45 },
    { id: 'downs', share: 0.2, swell: { height: 30, size: 1_200 }, bare: 0.99 },
    // Mesa country (Arnd: "dramatic mesa … maybe a mix"): flat-topped plateaus hundreds of metres high, sheer walls
    // in two steps, canyons between, a few ramps of fallen rock up.
    { id: 'mesa', share: 0.35, mesa: { height: [150, 450], cover: 0.45, size: 4_000, steep: [3, 5], passes: 0.15, climbable: 0.3, tiers: 2 } },
  ],
};

/**
 * Drainage for a small world: cells of 500 m, a river from 4 km² of catchment (MasterWorld's 2 km cells and 120 km²
 * drain whole continents; on a 24 km peninsula they leave none, and with its drowned valleys every few kilometres 15 km²
 * left one seed no river or lake at all). Tiles of 32 km with 16 km of margin: the peninsula lies in the four round the
 * origin, traced in about half a second.
 */
export const WORLD_HYDRO: HydroOptions = { cell: 500, core: 64, margin: 32, minArea: 4 };

/**
 * Ground lower than this (m) is the sea or its beach: the simulation's places stand higher, its fields live higher
 * (site.ts), and the ground is drawn as sand below it (tile.ts), as soil above.
 */
export const DRY = 2;
