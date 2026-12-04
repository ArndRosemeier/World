/**
 * A camp's ground: where its huts stand (`hutSpot`) and the clearing its people fell round them for timber and fire
 * (`clearingRadius`, a share of each field cell in `clearedShares`). The people fell (people.ts), the plants find no
 * room for trees there (plants.ts), the builders and fellers go there (folk.ts), and the view draws it (src/app).
 */
import { PEOPLES } from './peoples';
import { EMPTY, type SimState } from './state';

/**
 * Where hut `q` of site `s` stands (the next one to build is hut `huts`): a sunflower's spiral round the site's
 * middle, each hut a golden angle on from the last and farther out as there are more, spaced for its people's hut;
 * its door faces the middle. `spread` (1 in the world) moves them apart when the view enlarges them, seen from high
 * up. Into `out`: x, z, and the hut's turn (from +Z, its length, towards +X).
 */
export function hutSpot(S: SimState['sites'], s: number, q: number, spread: number, out: Float64Array): void {
  const [w, , l] = PEOPLES[S.people[s]!]!.hutShape, size = Math.max(w, l), a = q * 2.399963;
  const r = (0.5 * size + 3.5 + (0.75 * size + 3.5) * Math.sqrt(q)) * spread;
  out[0] = S.x[s]! + r * Math.cos(a); out[1] = S.z[s]! + r * Math.sin(a); out[2] = Math.PI / 2 - a;
}

/** Square metres of wood a felled tree clears (a grown wood stands about 250 trees a hectare). */
export const TREE_AREA = 40;

/**
 * The radius of site `s`'s clearing (m): the ring its huts take, the next one's included, and beyond it the wood its
 * people felled (`felled` trees of TREE_AREA each). 0 for a people that fells none (the elves' flets stand among the
 * trees).
 */
export function clearingRadius(S: SimState['sites'], s: number): number {
  const pe = PEOPLES[S.people[s]!]!;
  if (pe.timber <= 0) return 0;
  const [w, , l] = pe.hutShape, size = Math.max(w, l);
  const huts = size + 3.5 + (0.75 * size + 3.5) * Math.sqrt(S.huts[s]!);
  return Math.sqrt(huts * huts + (S.felled[s]! * TREE_AREA) / Math.PI);
}

/** Points a cell side the clearings' shares are sampled on. */
const SAMPLES = 8;

/**
 * The share of each field cell (`n` a side of `cell` metres, the map `size` across) the sites' clearings take, 0..1,
 * into `out` (zeroed first): sampled on a grid in each cell a clearing reaches.
 */
export function clearedShares(S: SimState['sites'], n: number, cell: number, size: number, out: Float32Array): void {
  out.fill(0);
  const half = size / 2, step = cell / SAMPLES;
  for (let s = 0; s < S.people.length; s++) {
    if (S.people[s] === EMPTY) continue;
    const R = clearingRadius(S, s);
    if (R <= 0) continue;
    const x = S.x[s]!, z = S.z[s]!, R2 = R * R;
    const i0 = Math.max(0, Math.floor((x - R + half) / cell)), i1 = Math.min(n - 1, Math.floor((x + R + half) / cell));
    const j0 = Math.max(0, Math.floor((z - R + half) / cell)), j1 = Math.min(n - 1, Math.floor((z + R + half) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      let inside = 0;
      for (let b = 0; b < SAMPLES; b++) for (let a = 0; a < SAMPLES; a++) {
        const dx = -half + i * cell + (a + 0.5) * step - x, dz = -half + j * cell + (b + 0.5) * step - z;
        if (dx * dx + dz * dz < R2) inside++;
      }
      if (inside) out[j * n + i] = Math.min(1, out[j * n + i]! + inside / (SAMPLES * SAMPLES));
    }
  }
}
