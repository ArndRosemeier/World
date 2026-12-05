/**
 * Where the trees and shrubs near the eye stand (pure: no three.js, so the tests read it). The simulation's woods
 * decide it: its canopy (FIELD `cover`, broadleaf and pine, a hectare a cell) and its scrub (heath). Every spot of a
 * seeded lattice, fixed by where it is, has its own threshold, and a tree stands there while the canopy is above
 * it. So the woods grow and shrink at their edges and no tree moves, as with the ground's woods from afar
 * (materials.ts TERRAIN). Within a hectare the canopy wanders into stands, groves and clumps (as those woods do),
 * each broadleaf species keeps to stands of its own, and nothing grows where the drawn ground is not soil (water,
 * rock, sand: the tiles' `plants`), on tilled land, or in a camp's clearing (`campWoods`: its huts, its middle and
 * the wood its people felled; the woods beyond are as thick as the cell's canopy over what the fields and clearings leave).
 *
 * Squares of any size agree where they overlap: a near square holds every plant on a lattice of NEAR_SPACING, a far
 * square a thinned set of bigger trees that each stand for the near ones round them (drawn as hulls).
 *
 * Record (WOODS_STRIDE floats): x, y, z, scale, yaw, kind (index into WOOD_KINDS).
 */
import { clamp, deriveSeed, hash2f, Noise, smoothstep } from '@futuremagic/core';
import type { Site } from '../land/site';
import { fieldOf, PATCH_TEXELS, PATCH_TILE, patchNoise, readTexture } from './floor';
import { BROADLEAF, clearingRadius, EMPTY, GUILDS, HEATH, hutSpot, PEOPLES, PINE, type SimState } from '../sim';

export const WOODS_STRIDE = 6;

/** A model the woods are drawn with: a species of @futuremagic/vegetation (or its shrub) and a variant. */
export interface WoodKind {
  readonly species: 'oak' | 'linden' | 'maple' | 'birch' | 'chestnut' | 'pine' | 'shrub';
  readonly variant: number;
}

/** The broadleaf guild's species, and where each grows best: its weight in a stand, by the site's climate and soil. */
const BROAD: readonly { readonly species: WoodKind['species']; readonly weight: (t: number, wet: number, soil: number) => number }[] = [
  { species: 'oak', weight: (t, wet) => smoothstep(6.5, 8.5, t) * (1 - 0.6 * smoothstep(0.7, 0.95, wet)) },
  { species: 'linden', weight: (t) => 0.5 * smoothstep(7, 9, t) },
  { species: 'maple', weight: (t) => 0.45 * smoothstep(6.5, 8.5, t) },
  { species: 'chestnut', weight: (t) => 0.6 * smoothstep(8.5, 10.5, t) },
  // The pioneer: where it is cool, wet or poor, and a little everywhere.
  { species: 'birch', weight: (t, wet, soil) => 0.3 + 0.8 * (1 - smoothstep(6.5, 8, t)) + 0.6 * smoothstep(0.65, 0.9, wet) + 0.5 * (1 - smoothstep(0.2, 0.5, soil)) },
];
const VARIANTS = 2;
/** The pine guild is the north's conical pine: the vegetation package's odd pine variants (its even ones are stone pines). */
const PINES = [1, 3];
export const WOOD_KINDS: readonly WoodKind[] = [
  ...BROAD.flatMap(({ species }) => Array.from({ length: VARIANTS }, (_, variant) => ({ species, variant }))),
  ...PINES.map((variant) => ({ species: 'pine' as const, variant })),
  { species: 'shrub', variant: 0 },
  { species: 'shrub', variant: 1 },
];
const PINE_KIND = BROAD.length * VARIANTS, SHRUB_KIND = PINE_KIND + PINES.length;

/** Whether a kind is a tree (drawn with a far hull) or a shrub (near only). */
export const isTree = (kind: number): boolean => kind < SHRUB_KIND;

/** Spacing of the near lattice, metres: at most 625 plants a hectare. */
export const NEAR_SPACING = 4;
/** A mean crown's radius at size 1, metres (the vegetation package's broadleaf models span 3.4 to 8.8, its pines 3.2 to 5.7). */
const CROWN = { broad: 5.5, pine: 4.5 };
/** Highest share of near spots with a tree, and of far ones (each standing for many). */
const MAX_NEAR = 0.6, MAX_FAR = 0.9;
/** Shrubs a square metre per unit of heath cover, at a wood's edge (per unit of 4C(1−C)), and under a closed canopy. */
const SHRUBS = { heath: 0.03, edge: 0.012, under: 0.004 };
/** Ground that is less soil than this (the tiles' `plants`: water, rock, sand) has no plants. */
const MIN_SOIL = 0.5;

/** The fields the woods read (FIELD columns, a hectare a cell). */
export interface WoodsFields {
  readonly cover: ArrayLike<number>;
  readonly tilled: ArrayLike<number>;
  readonly cleared: ArrayLike<number>;
}
export type WoodsSite = Pick<Site, 'n' | 'cell' | 'size' | 'temperature' | 'moisture' | 'soil'>;
/** The ground as drawn (terrain.ts `Terrain`): its height, and how much of it is soil plants grow on (0..1). */
export interface WoodsGround {
  drawnHeight(x: number, z: number): number;
  drawnSoil(x: number, z: number): number;
}

/** The noise fields of a seed: the canopy's stands, groves and clumps, one per broadleaf species for its stands. */
export class WoodsNoise {
  readonly seed: number;
  readonly cover: Noise;
  readonly species: readonly Noise[];

  constructor(seed: number) {
    this.seed = deriveSeed(seed, 'woods');
    this.cover = new Noise(deriveSeed(seed, 'woods', 'cover'));
    this.species = BROAD.map((_, k) => new Noise(deriveSeed(seed, 'woods', 'species', k)));
  }
}

/** The patches' noise (floor.ts `patchNoise`), made once: the fields' edges in it. */
let edges: Uint8Array | null = null;
const EDGE = new Float64Array(4);

/**
 * The fields' covers at (x, z), read between the cells' middles: broadleaf, pine, heath, tilled, cleared and the
 * field's share (tilled outside the clearing, as the ground's texture holds it: src/map/paint.ts `fieldShare`) into `out`.
 */
function fieldsAt(f: WoodsFields, s: WoodsSite, x: number, z: number, out: Float64Array): void {
  const u = (x + s.size / 2) / s.cell - 0.5, v = (z + s.size / 2) / s.cell - 0.5;
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
  out.fill(0);
  for (let c = 0; c < 4; c++) {
    const a = i + (c & 1), b = j + (c >> 1);
    if (a < 0 || b < 0 || a >= s.n || b >= s.n) continue;
    const w = ((c & 1) ? fu : 1 - fu) * ((c >> 1) ? fv : 1 - fv), k = b * s.n + a;
    out[0] += w * f.cover[k * GUILDS + BROADLEAF]!;
    out[1] += w * f.cover[k * GUILDS + PINE]!;
    out[2] += w * f.cover[k * GUILDS + HEATH]!;
    out[3] += w * f.tilled[k]!;
    out[4] += w * f.cleared[k]!;
    out[5] += w * f.tilled[k]! * (1 - f.cleared[k]!);
  }
}

/**
 * The plants of the square from (x0, z0), `side` metres, on the lattice of `spacing` (NEAR_SPACING: every plant;
 * more: fewer, bigger trees, each standing for the near ones round it, and no shrubs).
 */
export function placeWoods(noise: WoodsNoise, fields: WoodsFields, site: WoodsSite, ground: WoodsGround, x0: number, z0: number, side: number, spacing: number): Float32Array {
  const seed = noise.seed, near = spacing === NEAR_SPACING, thin = (spacing / NEAR_SPACING) ** 2, area = NEAR_SPACING ** 2;
  const at = new Float64Array(6), weight = new Float64Array(BROAD.length), out: number[] = [];
  const n = Math.round(side / spacing), gi0 = Math.round(x0 / spacing), gj0 = Math.round(z0 / spacing);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const gi = gi0 + i, gj = gj0 + j, roll = hash2f(seed, gi * 7 + spacing, gj);
    if (roll >= MAX_FAR) continue;
    // Where it stands (the records hold 32-bit floats): read there, so a plant at a field's edge keeps to its side.
    const x = Math.fround((gi + hash2f(seed + 1, gi, gj)) * spacing), z = Math.fround((gj + hash2f(seed + 2, gi, gj)) * spacing);
    fieldsAt(fields, site, x, z, at);
    // A cell's covers are its means, its fields and clearings (no wild there) included: no tree in a field, where the
    // ground draws it and the crops stand (floor.ts `fieldOf`; the clearings are the camps', `campWoods`), and the
    // wild beyond is as thick as the means over what they leave.
    const tilled = at[3]!;
    if (at[5]! > 0) {
      edges ??= patchNoise();
      if (fieldOf(at[5]!, readTexture(edges, PATCH_TEXELS, x / PATCH_TILE, z / PATCH_TILE, true, false, EDGE)[2]!) > 0) continue;
    }
    const wild = Math.max(0.05, 1 - tilled - at[4]!), canopy = Math.min(1, (at[0]! + at[1]!) / wild), heath = Math.min(1, at[2]! / wild);
    // The canopy wanders where the woods are open or thinning (stands of two dozen trees across, groves, clumps);
    // closed woods stay closed and open land open.
    const between = 2 * Math.sqrt(clamp(canopy * (1 - canopy), 0, 0.25)), c = noise.cover;
    const wander = 0.8 * c.n2(x / 168, z / 168) + 0.55 * c.n2(x / 70 + 3.7, z / 70 + 11.2) + 0.4 * c.n2(x / 35 + 17.3, z / 35 + 5.1);
    const local = clamp(canopy + wander * between, 0, 1);
    // Crowns by chance cover 1 − e^(−λπr²) of the ground: λ, the trees a square metre, for the local canopy.
    const pine = at[0]! + at[1]! > 0 ? at[1]! / (at[0]! + at[1]!) : 0, r2 = (1 - pine) * CROWN.broad ** 2 + pine * CROWN.pine ** 2;
    const trees = -Math.log(1 - 0.98 * local) / (Math.PI * r2);
    const pTree = near ? Math.min(MAX_NEAR, trees * area) : Math.min(MAX_FAR, trees * area * thin * 0.6);
    const shrubs = near ? (SHRUBS.heath * heath + SHRUBS.edge * 4 * local * (1 - local) + SHRUBS.under * local) * area : 0;
    if (roll >= Math.min(MAX_NEAR, pTree + shrubs)) continue;
    if (ground.drawnSoil(x, z) < MIN_SOIL) continue;
    let kind: number;
    if (roll >= pTree) kind = SHRUB_KIND + (hash2f(seed + 3, gi, gj) < 0.5 ? 0 : 1);
    else if (hash2f(seed + 4, gi, gj) < pine) kind = PINE_KIND + Math.min(PINES.length - 1, Math.floor(hash2f(seed + 5, gi, gj) * PINES.length));
    else kind = broadleafAt(noise, site, x, z, weight, hash2f(seed + 5, gi, gj)) * VARIANTS + (hash2f(seed + 6, gi, gj) < 0.5 ? 0 : 1);
    const size0 = 0.75 + 0.5 * hash2f(seed + 7, gi, gj);
    // A far stand-in is bigger, to cover about the canopy its near trees would (up to half again as big).
    const scale = near ? size0 : size0 * Math.min(1.5, Math.max(1, Math.sqrt((trees * area * thin * 0.7) / pTree)));
    out.push(x, ground.drawnHeight(x, z) - 0.15 * scale, z, scale, hash2f(seed + 8, gi, gj) * Math.PI * 2, kind);
  }
  return Float32Array.from(out);
}

/** A broadleaf species at (x, z) (index into BROAD): by the site's climate and soil, in stands of its own (each species' noise), picked by `r`. */
function broadleafAt(noise: WoodsNoise, site: WoodsSite, x: number, z: number, weight: Float64Array, r: number): number {
  const i = clamp(Math.floor((x + site.size / 2) / site.cell), 0, site.n - 1), j = clamp(Math.floor((z + site.size / 2) / site.cell), 0, site.n - 1), k = j * site.n + i;
  const t = site.temperature[k]!, wet = site.moisture[k]!, soil = site.soil[k]!;
  let total = 0;
  for (let s = 0; s < BROAD.length; s++) {
    weight[s] = BROAD[s]!.weight(t, wet, soil) * Math.max(0, 1 + 1.4 * noise.species[s]!.n2(x / 90, z / 90));
    total += weight[s]!;
  }
  if (total <= 0) return BROAD.length - 1;
  let acc = 0;
  for (let s = 0; s < BROAD.length; s++) {
    acc += weight[s]! / total;
    if (r < acc) return s;
  }
  return BROAD.length - 1;
}

/** Metres a tree keeps from a hut's walls (its crown), and a shrub; how far a felled clearing's edge wanders (m). */
const TREE_KEEP = 3, SHRUB_KEEP = 1, EDGE_WANDER = 6;
/** Floats a clearing circle holds: x, z, its radius for trees and for shrubs, how far its edge wanders. */
export const CLEARING_STRIDE = 5;
/** Metres beyond a raised hut's platform (an elf's flet) the trees it stands among stand, and their sizes. */
const HOST_OUT = 1.5, HOST_SIZE = [1.05, 1.35] as const;
/** The species an elf's flet stands among. */
const HOSTS = ['oak', 'linden'] as const;

/**
 * The woods round the camps near the eye: where plants keep out (`clearings`), the trees raised huts stand among
 * (`hosts`), and where no grass grows (`trodden`).
 */
export interface CampWoods {
  /** Circles of CLEARING_STRIDE floats (`inClearing`). */
  readonly clearings: number[];
  /** Records (WOODS_STRIDE floats) whose height (y) the caller sets from the ground. */
  readonly hosts: number[];
  /** Circles of three floats (x, z, radius): a camp's middle, and the floor of every hut on the ground standing or going up. */
  readonly trodden: number[];
}

/**
 * The camps' woods within `reach` of (x, z). Clearings, as circles: round every hut standing and the next going up
 * (`hutSpot`) and round each camp's middle, which trees keep their crowns out of; and the wood its people felled
 * (camp.ts `clearingRadius`), its edge wandering, where shrubs come back at the rim. A people whose huts stand up in
 * the trees (an elf's flet, `hutShape`'s height) fells nothing: only the trunks keep off its platforms, and two big
 * trees stand either side of each, their crowns round it (the hosts).
 */
export function campWoods(S: SimState['sites'], x: number, z: number, reach: number, spot: Float64Array): CampWoods {
  const clearings: number[] = [], hosts: number[] = [], trodden: number[] = [];
  for (let s = 0; s < S.people.length; s++) {
    const p = S.people[s]!;
    if (p === EMPTY || Math.hypot(S.x[s]! - x, S.z[s]! - z) > reach) continue;
    const [w, , l, up] = PEOPLES[p]!.hutShape, half = 0.5 * Math.max(w, l), felled = clearingRadius(S, s), raised = up! > 0;
    if (felled > 0) clearings.push(S.x[s]!, S.z[s]!, felled, 0.8 * felled, EDGE_WANDER);
    // The camp's middle: a glade (among a raised camp's trees, a small one).
    clearings.push(S.x[s]!, S.z[s]!, half + 2 + (raised ? 0 : TREE_KEEP), half + 2 + SHRUB_KEEP, 0);
    trodden.push(S.x[s]!, S.z[s]!, half + 2);
    for (let q = 0; q <= S.huts[s]!; q++) {
      hutSpot(S, s, q, 1, spot);
      const r = half * Math.SQRT2;
      clearings.push(spot[0]!, spot[1]!, r + (raised ? 0.3 : TREE_KEEP), r + SHRUB_KEEP, 0);
      if (!raised) { trodden.push(spot[0]!, spot[1]!, r); continue; }
      // Either side of the platform, across its width (u), each its own species, size and turn.
      const c = Math.cos(spot[2]!), n = Math.sin(spot[2]!);
      for (const side of [-1, 1]) {
        const h = (k: number): number => hash2f(s * 977 + q, side, k), out = side * (r + HOST_OUT);
        const species = HOSTS[h(0) < 0.6 ? 0 : 1], variant = h(1) < 0.5 ? 0 : 1;
        const kind = WOOD_KINDS.findIndex((k) => k.species === species && k.variant === variant);
        hosts.push(spot[0]! + c * out, NaN, spot[1]! - n * out, HOST_SIZE[0] + (HOST_SIZE[1] - HOST_SIZE[0]) * h(2), h(3) * Math.PI * 2, kind);
      }
    }
  }
  return { clearings, hosts, trodden };
}

/** Whether a plant of `kind` at (x, z) stands in one of the `circles` (`campWoods`). */
export function inClearing(noise: WoodsNoise, circles: readonly number[], x: number, z: number, kind: number): boolean {
  const tree = isTree(kind);
  for (let c = 0; c < circles.length; c += CLEARING_STRIDE) {
    const wander = circles[c + 4]!, r = circles[c + (tree ? 2 : 3)]! + (wander > 0 ? wander * noise.cover.n2(x / 25 + 7.7, z / 25 - 3.1) : 0);
    const dx = x - circles[c]!, dz = z - circles[c + 1]!;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}
