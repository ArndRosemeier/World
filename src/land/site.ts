/**
 * The ground plants grow on: the map in cells of a hectare (`FIELD_CELL`), each with what decides what grows there:
 * its height, mean temperature, how wet its soil is, how deep, and how exposed to wind and salt. Pure and static: one
 * per seed (`WorldLand.site`), read by the simulation's plant fields (src/sim/plants.ts) and the maps.
 *
 * Read off the land's big shape (`skeleton.elevation`, one point a cell near land, ~15 µs) and the traced rivers and
 * lakes; the slopes, hollows and ridges come from the grid of heights itself, so the whole map takes under a second.
 */
import { clamp, smoothstep } from '@futuremagic/core';
import { chamfer, SHORE, type River } from '@futuremagic/land';
import type { WorldLand } from './world';

/** Side of a plant field's cell, metres: a hectare. */
export const FIELD_CELL = 100;

/** Ground lower than this (m) is sea or beach: no field there (as `WorldLand.onPeninsula`'s `DRY`). */
const DRY = 2;
/**
 * Where the continent field, read on a grid of `COARSE` cells, is below `OPEN_SEA` the cell is open sea: on a drawn
 * outline (`reach` 8 km) that is a kilometre out from the coast, and the field changes by less than 0.05 over a coarse
 * cell, so no land is missed (test/plants.test.ts checks it against the full sample).
 */
const COARSE = 4, OPEN_SEA = -0.15;

export interface Site {
  /** Cells per side, and their side (m); cell (i, j) is centred on (-size/2 + (i + ½) cell, -size/2 + (j + ½) cell). */
  readonly n: number;
  readonly cell: number;
  readonly size: number;
  /** Per cell, row by row (x fastest): height (m). */
  readonly elevation: Float32Array;
  /** Mean yearly temperature, °C. */
  readonly temperature: Float32Array;
  /** How wet the soil is, 0 dry … 1 waterlogged: the climate, wetter in hollows and by water, drier on steep and sunny slopes and on mesa tops. */
  readonly moisture: Float32Array;
  /** How much soil there is, 0 bare rock … 1 deep: none on cliffs and walls, thin on steep slopes, the high fell, the downs' chalk and the mesas' tops. */
  readonly soil: Float32Array;
  /** How exposed, 0 sheltered … 1 swept by wind and salt: the coast, ridges, the high ground. */
  readonly exposure: Float32Array;
  /** 1 where the cell is dry land inside the map, else 0 (the sea, the beach, a lake). */
  readonly land: Uint8Array;
  /** 1 where a lake's water lies at the cell's middle. */
  readonly lake: Uint8Array;
  /** Metres to the sea (0 in it), along the grid. */
  readonly coast: Float32Array;
  /** Metres to fresh water (a river's edge, a lake), along the grid, up to `FAR_WATER` (Infinity beyond). */
  readonly water: Float32Array;
}

/** How far `Site.water` is measured, metres. */
export const FAR_WATER = 5_000;

/** The cell of a point, or -1 outside the map. */
export function siteCell(s: Site, x: number, z: number): number {
  const i = Math.floor((x + s.size / 2) / s.cell), j = Math.floor((z + s.size / 2) / s.cell);
  return i < 0 || j < 0 || i >= s.n || j >= s.n ? -1 : j * s.n + i;
}

export function buildSite(w: WorldLand): Site {
  const size = w.size, cell = FIELD_CELL, n = Math.round(size / cell);
  if (Math.abs(n * cell - size) > 1e-6) throw new Error(`site: the map (${size} m) is not a whole number of ${cell} m cells`);
  const N = n * n, half = size / 2, sk = w.land.skeleton;
  const elevation = new Float32Array(N), temperature = new Float32Array(N), climate = new Float32Array(N), top = new Float32Array(N), bare = new Float32Array(N);
  const land = new Uint8Array(N);
  // The continent field (−1 deep ocean … 0 coast) on a coarse grid first: most of the map is open sea, where its depth
  // is read off that grid, without sampling the land (a read of the coast costs about 8 µs, a sample two more).
  const C = COARSE, cn = Math.ceil(n / C) + 1, coarse = new Float64Array(cn * cn);
  for (let b = 0; b < cn; b++) for (let a = 0; a < cn; a++) coarse[b * cn + a] = sk.continent(-half + a * C * cell, -half + b * C * cell);
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i, x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
      const u = (i + 0.5) / C, v = (j + 0.5) / C, a = Math.floor(u), b = Math.floor(v), fu = u - a, fv = v - b;
      const c = (coarse[b * cn + a]! * (1 - fu) + coarse[b * cn + a + 1]! * fu) * (1 - fv) + (coarse[(b + 1) * cn + a]! * (1 - fu) + coarse[(b + 1) * cn + a + 1]! * fu) * fv;
      if (c < OPEN_SEA) {
        const d = smoothstep(0, 0.35, -c);
        elevation[k] = -SHORE.shelf - (w.land.shape.seaDepth - SHORE.shelf) * d * d;
        continue;
      }
      // The height in full; the climate (it changes over hundreds of kilometres) from the coarse continent field.
      const e = sk.elevation(x, z);
      elevation[k] = e;
      temperature[k] = sk.temperature(x, z, e);
      climate[k] = sk.moisture(x, z, c);
      if (e <= DRY) continue;
      land[k] = 1;
      // A mesa's top: where its plateau stands at nearly its full height.
      const m = sk.lastMesa;
      if (m.tall > 0) top[k] = sk.mesaWeight(x, z) * smoothstep(0.85, 0.98, m.rise / m.tall);
      bare[k] = sk.bareAt(x, z);
    }
  }

  // Each cell against the land within 300 m (a box of 7 x 7 cells, by a summed-area table): below it lie hollows and
  // valley floors (wetter, sheltered), above it ridges and knolls (drier, windswept).
  const R = 3, sum = new Float64Array((n + 1) * (n + 1));
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) sum[(j + 1) * (n + 1) + i + 1] = Math.max(0, elevation[j * n + i]!) + sum[j * (n + 1) + i + 1]! + sum[(j + 1) * (n + 1) + i]! - sum[j * (n + 1) + i]!;
  const around = (i: number, j: number): number => {
    const i0 = Math.max(0, i - R), j0 = Math.max(0, j - R), i1 = Math.min(n, i + R + 1), j1 = Math.min(n, j + R + 1);
    return (sum[j1 * (n + 1) + i1]! - sum[j0 * (n + 1) + i1]! - sum[j1 * (n + 1) + i0]! + sum[j0 * (n + 1) + i0]!) / ((i1 - i0) * (j1 - j0));
  };

  const coast = new Float32Array(N);
  for (let k = 0; k < N; k++) coast[k] = elevation[k]! <= 0 ? 0 : Infinity;
  spread(coast, n, cell, Infinity);
  const river = riverDistance(riversOf(w), n, cell, size, RIVER_REACH);
  const moisture = new Float32Array(N), soil = new Float32Array(N), exposure = new Float32Array(N), lake = new Uint8Array(N);
  const hydro = w.land.hydro;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (!land[k]) continue;
      const e = elevation[k]!, x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
      const pool = hydro.lakeNear(x, z);
      if (pool?.holds(x, z)) { lake[k] = 1; land[k] = 0; continue; }
      const step = (di: number, dj: number): number => elevation[clamp(j + dj, 0, n - 1) * n + clamp(i + di, 0, n - 1)]!;
      // The steepest step to a neighbour (a mesa's wall or a sea cliff shows whole), and the slope's fall to the
      // south (+z, the sunny side here: the skeleton warms southwards).
      const steep = Math.max(Math.abs(step(1, 0) - e), Math.abs(step(-1, 0) - e), Math.abs(step(0, 1) - e), Math.abs(step(0, -1) - e)) / cell;
      const south = clamp((step(0, -1) - step(0, 1)) / (2 * cell) / 0.3, -1, 1);
      const rel = e - around(i, j);
      const byLake = pool !== null, fromRiver = river[k]!;
      let m = climate[k]! - 0.05;
      m += clamp(-rel / 60, -0.2, 0.25);
      if (fromRiver <= RIVER_REACH) m += 0.3 * (1 - Math.max(0, fromRiver) / RIVER_REACH);
      if (byLake) m += 0.25;
      m -= 0.3 * smoothstep(0.15, 0.6, steep) + 0.06 * south + 0.3 * top[k]!;
      moisture[k] = clamp(m, 0, 1);
      // Soil: thinning on slopes steeper than about 30°, none on cliffs and walls (60°); thin on the high fell, the
      // downs and the tops.
      let d = 1 - smoothstep(0.6, 1.7, steep);
      d *= 1 - 0.6 * bare[k]! - 0.4 * top[k]!;
      d *= 1 - 0.7 * smoothstep(800, 1_400, e);
      soil[k] = clamp(d, 0, 1);
      // Exposure: salt wind along the coast, the wind over ridges and high ground.
      exposure[k] = Math.max(0.85 * (1 - smoothstep(0, 600, coast[k]!)), 0.6 * smoothstep(20, 120, rel), 0.6 * smoothstep(300, 1_000, e));
    }
  }
  // Fresh water: from the rivers' banks (their own distance, under RIVER_REACH) and the lakes, along the grid.
  const water = new Float32Array(N);
  for (let k = 0; k < N; k++) water[k] = lake[k] ? 0 : river[k]! <= RIVER_REACH ? Math.max(0, river[k]!) : Infinity;
  spread(water, n, cell, FAR_WATER);
  return { n, cell, size, elevation, temperature, moisture, soil, exposure, land, lake, coast, water };
}

/** How far from a river its banks are wetter (m). */
const RIVER_REACH = 300;

/** Metres from each cell's middle to the nearest river's edge, up to `reach` (Infinity beyond), from the rivers' polylines. */
function riverDistance(rivers: readonly River[], n: number, cell: number, size: number, reach: number): Float32Array {
  const d = new Float32Array(n * n).fill(Infinity), half = size / 2;
  for (const r of rivers) {
    for (let q = 0; q + 1 < r.half.length; q++) {
      const ax = r.xz[2 * q]!, az = r.xz[2 * q + 1]!, bx = r.xz[2 * q + 2]!, bz = r.xz[2 * q + 3]!;
      const hw = Math.max(r.half[q]!, r.half[q + 1]!), m = reach + hw;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - m + half) / cell)), i1 = Math.min(n - 1, Math.floor((Math.max(ax, bx) + m + half) / cell));
      const j0 = Math.max(0, Math.floor((Math.min(az, bz) - m + half) / cell)), j1 = Math.min(n - 1, Math.floor((Math.max(az, bz) + m + half) / cell));
      const sx = bx - ax, sz = bz - az, l2 = sx * sx + sz * sz || 1;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = -half + (i + 0.5) * cell, z = -half + (j + 0.5) * cell;
        const t = clamp(((x - ax) * sx + (z - az) * sz) / l2, 0, 1);
        const e = Math.hypot(x - ax - sx * t, z - az - sz * t) - (r.half[q]! + (r.half[q + 1]! - r.half[q]!) * t);
        const k = j * n + i;
        if (e <= reach && e < d[k]!) d[k] = e;
      }
    }
  }
  return d;
}

/**
 * Distances along the grid, in place: `d` holds each cell's own distance to what is measured (Infinity where it is
 * not near); the land's two-pass chamfer (@futuremagic/land) carries the nearest to every cell. Past `far`, Infinity.
 */
function spread(d: Float32Array, n: number, cell: number, far: number): void {
  chamfer(d, n, n, cell, cell * Math.SQRT2);
  if (far < Infinity) for (let k = 0; k < n * n; k++) if (d[k]! > far) d[k] = Infinity;
}

/** The rivers over the map (the land's traced rivers, as polylines with their half widths), for maps. */
export function riversOf(w: WorldLand): readonly River[] {
  const h = w.size / 2, hydro = w.land.hydro, out: River[] = [];
  for (const [tx, tz] of hydro.tilesOver(-h, -h, h, h, false)) {
    const side = hydro.o.core * hydro.o.cell;
    out.push(...hydro.tileAt((tx + 0.5) * side, (tz + 0.5) * side).rivers);
  }
  return out;
}
