/**
 * The world's land: a peninsula drawn from the seed (sea on three sides, one neck to a mainland beyond the map, a high
 * saddle across it) and the land of `@futuremagic/land` on it. Pure: the simulation's genesis, the land workers that
 * build the view's ground and the tests all read the same land from the same seed.
 */
import { Land, drawnOutline, peninsula, type Peninsula } from '@futuremagic/land';
import { WORLD_HYDRO, WORLD_SHAPE } from './shape';
import { buildSite, type Site } from './site';

/** Side of the square map, metres (Arnd, ledger row 1: 24 km). */
export const MAP_SIZE = 24_000;

/** Where the simulation's places may stand: this high above the sea at least (off the beach), metres. */
const DRY = 2;

export class WorldLand {
  readonly land: Land;
  readonly coast: Peninsula;
  /** Where the isthmus is crossed at its saddle (its z): north of it lie the rest of the isthmus and the mainland, drawn but not lived in. */
  readonly saddleZ: number;

  constructor(readonly seed: number, readonly size = MAP_SIZE) {
    this.coast = peninsula(seed, { size, neck: 1_800, ridge: 1 });
    this.land = new Land(seed, WORLD_SHAPE, { outline: drawnOutline(seed, this.coast), hydro: WORLD_HYDRO, brooks: null });
    this.saddleZ = this.coast.saddle[1];
  }

  /**
   * Whether (x, z) is dry land of the peninsula, inside the map: not the sea, nor the isthmus past its saddle or the
   * mainland beyond it.
   * Read off the land's big shape (10 µs, where the full height takes 70): it differs from the height's coastline by
   * metres, and `DRY` keeps off the beach.
   */
  onPeninsula(x: number, z: number): boolean {
    const h = this.size / 2;
    if (Math.abs(x) > h || Math.abs(z) > h || z < this.saddleZ) return false;
    return this.land.skeleton.elevation(x, z) > DRY;
  }

  /** The ground plants grow on, a hectare a cell (site.ts): made on first use (about a second), then kept. */
  get site(): Site {
    return (this.siteMade ??= buildSite(this));
  }

  private siteMade: Site | undefined;

  /** Whether a river runs within `r` metres of (x, z), or a lake's water or shore lies there. */
  byWater(x: number, z: number, r: number): boolean {
    return this.land.hydro.riverEdge(x, z, r, false) <= r || this.land.hydro.lakeNear(x, z) !== null;
  }
}

/** The land of the most recent seeds asked for, so a thread (or a test file) does not build one world twice. */
const recent = new Map<string, WorldLand>();
const RECENT = 4;

/** The world's land for a seed and map size: one per thread, kept while it is among the last few asked for. */
export function worldLand(seed: number, size = MAP_SIZE): WorldLand {
  const key = `${seed >>> 0}|${size}`;
  let w = recent.get(key);
  if (w) { recent.delete(key); recent.set(key, w); return w; }
  w = new WorldLand(seed >>> 0, size);
  recent.set(key, w);
  if (recent.size > RECENT) recent.delete(recent.keys().next().value!);
  return w;
}
