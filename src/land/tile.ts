/**
 * The ground as tiles for the view: a quadtree over a square `ROOT` metres wide, centred on the origin. A tile at level
 * L is ROOT / 2^L wide and `TILE` cells a side; the finest (`MAX_LEVEL`) has 8 m cells. `buildTile` samples one and
 * builds its mesh (pure, so a land worker builds it and hands the arrays over): positions, normals, colours, and a
 * skirt hanging from its edges that hides the cracks where it meets a coarser neighbour.
 *
 * The lived land (the map and a margin round it) is the full land; farther out, where only the mainland and the open
 * sea are seen from afar, the land's big shape alone (`groundHeight`): it needs no rivers traced out there.
 */
import { Noise, smoothstep } from '@futuremagic/core';
import { DRY, WORLD_SHAPE } from './shape';
import type { WorldLand } from './world';

/** The quadtree's side, metres (2^17: 131 km, the eye sees about 60 km across at most). */
export const ROOT = 131_072;
/** Cells per tile side. */
export const TILE = 64;
/** The finest level: cells of ROOT / 2^MAX_LEVEL / TILE = 8 m. */
export const MAX_LEVEL = 8;
/** Vertices per tile side, and vertices in all (the grid and its skirt). */
export const SIDE = TILE + 1;
export const VERTICES = SIDE * SIDE + 4 * SIDE;

/** The full land out to this far from the middle (on either axis), the big shape alone from FAR on, blended between. */
const NEAR = 18_000, FAR = 24_000;

/** The ground's height at (x, z) as the view draws it (the lived land is the full land). */
export function groundHeight(w: WorldLand, x: number, z: number): number {
  const d = Math.max(Math.abs(x), Math.abs(z));
  if (d <= NEAR) return w.land.height(x, z);
  const big = w.land.skeleton.elevation(x, z);
  if (d >= FAR) return big;
  return big + (w.land.height(x, z) - big) * (1 - smoothstep(NEAR, FAR, d));
}

/** A tile's place in the quadtree: level, column (x) and row (z), each 0 .. 2^level - 1. */
export interface TileKey { readonly level: number; readonly i: number; readonly j: number }

/** One number per tile (levels up to 9). */
export const tileId = (level: number, i: number, j: number): number => (level * 1024 + i) * 1024 + j;

/** A tile's west and north edge, its side and its cell, metres. */
export function tileBounds(level: number, i: number, j: number): { x0: number; z0: number; size: number; step: number } {
  const size = ROOT / 2 ** level;
  return { x0: -ROOT / 2 + i * size, z0: -ROOT / 2 + j * size, size, step: size / TILE };
}

/** What a land worker hands the view for a tile. */
export interface TileMesh extends TileKey {
  /** Positions, normals and linear colours, VERTICES each (the grid row by row, then the skirt). */
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly colors: Float32Array;
  /**
   * How much of each vertex's ground the living cover shows on, 0..1: the land's soil (1), not its sand, rock, snow,
   * water or the sea (the view lays the fields' colours and woods over it, src/app/materials.ts).
   */
  readonly plants: Float32Array;
  /** The grid's heights, SIDE × SIDE (row by row): the view reads the ground under its markers here. */
  readonly heights: Float32Array;
  /** Lowest and highest ground, metres. */
  readonly min: number;
  readonly max: number;
}

// Ground colours, picked by eye in sRGB, kept linear (`linear`).
const linear = (hex: number): [number, number, number] => {
  const c = (v: number): number => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return [c((hex >> 16) & 255), c((hex >> 8) & 255), c(hex & 255)];
};
/** Per biome of WORLD_SHAPE, by id. */
const BIOME_COLOURS: Readonly<Record<string, number>> = { fell: 0x8a877c, moor: 0x8d8a5c, woods: 0x4b6a33, meadow: 0x7d9a4c, heath: 0x958b55 };
const BIOME = WORLD_SHAPE.biomes.map((b) => {
  const c = BIOME_COLOURS[b.id];
  if (c === undefined) throw new Error(`land: no colour for the biome ${b.id}`);
  return linear(c);
});
const SAND = linear(0xd6c597), ROCK = linear(0x77726a), SNOW = linear(0xeef1f3), WATER = linear(0x3f6d86);
/** The sea seen from above: over sand in the shallows, darkening with depth to the open sea. */
const SHALLOWS = linear(0x5fa3a6), OFFSHORE = linear(0x2b6283);
/** The open sea's colour (linear): the view's sea beyond the tiles has it too. */
export const DEEP_SEA = linear(0x1c405c);
/** How a biome's edge frays (the same for every seed: it only shifts where its colour is read). */
const FRAY = new Noise(0x5eed);
/** Mesa country: the plateaus' dry tops, and their walls in bands of sandstone by height (red, cream, dark red, pale). */
const MESA_TOP = linear(0xa59466);
const STRATA = [0xb4673f, 0xcf9d6c, 0x8f4b31, 0xd9bb8c].map(linear);
/** How high a band of the walls' rock is, metres. */
const STRATUM = 24;
/** Snow lies from here up (fading in over 150 m), metres. */
const SNOW_LINE = 1_250;

const mixTo = (out: number[], c: readonly number[], t: number): void => {
  out[0] += (c[0]! - out[0]!) * t; out[1] += (c[1]! - out[1]!) * t; out[2] += (c[2]! - out[2]!) * t;
};

/** Samples the tile (level, i, j) of the world's ground and builds its mesh. */
export function buildTile(w: WorldLand, level: number, i: number, j: number): TileMesh {
  const { x0, z0, step } = tileBounds(level, i, j);
  // Heights with a ring of one sample round the grid: the normals at its edges then agree with the next tile's.
  const B = SIDE + 2, h = new Float64Array(B * B);
  for (let r = 0; r < B; r++) for (let c = 0; c < B; c++) h[r * B + c] = groundHeight(w, x0 + (c - 1) * step, z0 + (r - 1) * step);
  const positions = new Float32Array(VERTICES * 3), normals = new Float32Array(VERTICES * 3), colors = new Float32Array(VERTICES * 3);
  const plants = new Float32Array(VERTICES);
  const heights = new Float32Array(SIDE * SIDE);
  const hydro = w.land.hydro, col = [0, 0, 0];
  // Rivers are drawn where the grid can show them: on fine tiles their own width, a little wider on coarse ones.
  const widen = Math.min(step * 0.6, 60);
  let min = Infinity, max = -Infinity;
  for (let r = 0; r < SIDE; r++) {
    for (let c = 0; c < SIDE; c++) {
      const v = r * SIDE + c, x = x0 + c * step, z = z0 + r * step, y = h[(r + 1) * B + c + 1]!;
      heights[v] = y;
      min = Math.min(min, y); max = Math.max(max, y);
      const dx = (h[(r + 1) * B + c + 2]! - h[(r + 1) * B + c]!) / (2 * step), dz = (h[(r + 2) * B + c + 1]! - h[r * B + c + 1]!) / (2 * step);
      const n = 1 / Math.hypot(dx, 1, dz);
      // The sea is drawn as its surface: flat at 0, coloured by the depth below it. At the foot of a sea cliff (high
      // ground beside it) it is the cliff's foot instead: the face between them is rock down to the water, lit as a
      // slope (else it showed the sea's colour and light, as streaks hanging from the cliff).
      const foot = y < 0 ? cliffFoot(h, B, r + 1, c + 1) : 0;
      positions[v * 3] = x; positions[v * 3 + 1] = Math.max(y, 0); positions[v * 3 + 2] = z;
      if (y < 0 && foot === 0) { normals[v * 3] = 0; normals[v * 3 + 1] = 1; normals[v * 3 + 2] = 0; }
      else { normals[v * 3] = -dx * n; normals[v * 3 + 1] = n; normals[v * 3 + 2] = -dz * n; }
      plants[v] = paint(w, x, z, y, Math.hypot(dx, dz), step, widen, hydro, col);
      if (foot > 0) mixTo(col, footRock(w, x, z), foot);
      colors[v * 3] = col[0]!; colors[v * 3 + 1] = col[1]!; colors[v * 3 + 2] = col[2]!;
    }
  }
  // The skirt: each edge vertex again, hanging below it (deeper on coarse tiles, whose neighbours differ more).
  const drop = step * 0.5 + 4;
  let s = SIDE * SIDE;
  for (const v of EDGES) {
    positions[s * 3] = positions[v * 3]!; positions[s * 3 + 1] = positions[v * 3 + 1]! - drop; positions[s * 3 + 2] = positions[v * 3 + 2]!;
    for (let k = 0; k < 3; k++) { normals[s * 3 + k] = normals[v * 3 + k]!; colors[s * 3 + k] = colors[v * 3 + k]!; }
    plants[s] = plants[v]!;
    s++;
  }
  return { level, i, j, positions, normals, colors, plants, heights, min, max };
}

/** How much the sea point at row r, column c of the heights `h` (B a side) is the foot of a sea cliff, 0..1: high ground beside it. */
function cliffFoot(h: Float64Array, B: number, r: number, c: number): number {
  let high = 0;
  for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
    const rr = r + dr, cc = c + dc;
    if (rr >= 0 && cc >= 0 && rr < B && cc < B) high = Math.max(high, h[rr * B + cc]!);
  }
  return smoothstep(CLIFF_FOOT, CLIFF_FOOT * 4, high);
}

/** A sea cliff's rock at its foot: grey, or sandstone in mesa country. */
const footColour = [0, 0, 0];
function footRock(w: WorldLand, x: number, z: number): number[] {
  footColour[0] = ROCK[0]; footColour[1] = ROCK[1]; footColour[2] = ROCK[2];
  mixTo(footColour, STRATA[0]!, w.land.skeleton.mesaWeight(x, z));
  return footColour;
}

/** Ground this high beside a point of the sea makes it a cliff's foot (fully at four times it), metres. */
const CLIFF_FOOT = 15;

/** The grid's edge vertices in skirt order: the north edge west to east, the east edge, the south edge, the west edge. */
export function edgeVertices(): number[] {
  const out: number[] = [];
  for (let c = 0; c < SIDE; c++) out.push(c);
  for (let r = 0; r < SIDE; r++) out.push(r * SIDE + TILE);
  for (let c = 0; c < SIDE; c++) out.push(TILE * SIDE + c);
  for (let r = 0; r < SIDE; r++) out.push(r * SIDE);
  return out;
}

/** The grid's edge vertices in skirt order (`edgeVertices`): side k's m-th vertex is EDGES[k * SIDE + m]. */
export const EDGES = edgeVertices();

/** The triangles of a tile (the same for every tile): the grid's cells, then the skirt's strips. */
export function tileIndex(): Uint32Array {
  const out: number[] = [];
  for (let r = 0; r < TILE; r++) for (let c = 0; c < TILE; c++) {
    const a = r * SIDE + c, b = a + 1, d = a + SIDE, e = d + 1;
    out.push(a, d, b, b, d, e);
  }
  // Each skirt strip hangs from one edge; wound so its face looks out of the tile.
  const edges = EDGES;
  for (let k = 0; k < 4; k++) {
    const outward = k === 0 || k === 1;
    for (let m = 0; m < TILE; m++) {
      const e0 = k * SIDE + m, e1 = e0 + 1, top0 = edges[e0]!, top1 = edges[e1]!, low0 = SIDE * SIDE + e0, low1 = SIDE * SIDE + e1;
      if (outward) out.push(top0, top1, low0, top1, low1, low0);
      else out.push(top0, low0, top1, top1, low0, low1);
    }
  }
  return Uint32Array.from(out);
}

/**
 * Mesa country's colours at (x, z), over `out`: the plateaus' tops dry, set apart from the green floors between them;
 * their walls in level bands of sandstone (the bands wander a little, as layers of rock do). Returns how much is wall.
 */
function mesa(w: WorldLand, x: number, z: number, y: number, out: number[]): number {
  const sk = w.land.skeleton, k = sk.mesaWeight(x, z);
  if (k <= 0.05) return 0;
  const r = sk.mesaRise(x, z), tall = sk.lastMesa.tall;
  if (r <= 0 || tall <= 0) return 0;
  const f = r / tall;
  mixTo(out, MESA_TOP, k * 0.8 * smoothstep(0.9, 1, f));
  const wall = k * smoothstep(0.03, 0.12, f) * (1 - smoothstep(0.93, 0.99, f));
  if (wall <= 0) return 0;
  const band = Math.floor(y / STRATUM + FRAY.fbm2(x / 2_000 - 3.3, z / 2_000 + 8.1, 2) * 1.5);
  mixTo(out, STRATA[((band % STRATA.length) + STRATA.length) % STRATA.length]!, wall * 0.9);
  return wall * 0.9;
}

/**
 * The ground's colour at (x, z): the sea floor by depth, sand on the beach, the biome, rock where steep, snow high up,
 * water in rivers and lakes. Returns how much of it is soil the living cover shows on (TileMesh `plants`).
 */
function paint(w: WorldLand, x: number, z: number, y: number, slope: number, step: number, widen: number, hydro: WorldLand['land']['hydro'], out: number[]): number {
  if (y < 0) {
    out[0] = SHALLOWS[0]; out[1] = SHALLOWS[1]; out[2] = SHALLOWS[2];
    mixTo(out, OFFSHORE, smoothstep(0, 25, -y));
    mixTo(out, DEEP_SEA, smoothstep(25, 250, -y));
    return 0;
  }
  // Read a little off the point, so the edge between two biomes frays instead of running as a line.
  const b = w.land.biomeAt(x + FRAY.fbm2(x / 900, z / 900, 2) * 500, z + FRAY.fbm2(x / 900 + 17.3, z / 900 - 4.1, 2) * 500);
  const base = BIOME[b < 0 ? 0 : b]!;
  out[0] = base[0]; out[1] = base[1]; out[2] = base[2];
  // The beach: sand up to DRY, where the fields begin (site.ts), a metre's climb from sand to soil.
  const sand = 1 - smoothstep(DRY - 1, DRY, y), rock = smoothstep(0.55, 0.9, slope);
  mixTo(out, SAND, sand);
  mixTo(out, ROCK, rock);
  const wall = mesa(w, x, z, y, out), snow = smoothstep(SNOW_LINE, SNOW_LINE + 150, y) * (1 - smoothstep(0.7, 1.1, slope));
  mixTo(out, SNOW, snow);
  const soil = (1 - sand) * (1 - rock) * (1 - wall) * (1 - snow);
  // Rivers and lakes are traced only for the lived land (far out the land's big shape has none).
  if (Math.max(Math.abs(x), Math.abs(z)) > FAR) return soil;
  const q = hydro.query(x, z);
  let water = 0;
  if (!Number.isNaN(q.lake) && y < q.lake) water = 0.9;
  // A river narrower than the grid's cells is only a tint (else it shows as a row of dashes, a vertex wide each).
  else if (q.river && q.dist < q.half + widen) water = 0.9 * Math.min(1, (2 * (q.half + widen)) / step);
  if (water > 0) mixTo(out, WATER, water);
  return soil * (1 - water / 0.9);
}
