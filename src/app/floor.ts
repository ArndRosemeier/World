/**
 * The ground near the eye as numbers (no three.js, so tests read it): the patches its layers lie in, and how much of
 * it shows grass, read as the ground's shader (materials.ts `GROUND`) reads it, so that the grass standing up out of it
 * (grass.ts) grows where the ground shows grass, in the colour it shows.
 */
import { clamp, srgbToLinear } from '@futuremagic/core';
import { pgrad } from '@futuremagic/texgen/core';

/** The patches' noise repeats every PATCH_TILE metres; PATCH_TEXELS a side (2 m a texel), read between texels. */
export const PATCH_TILE = 512, PATCH_TEXELS = 256;
/** Lattice cells of the noise across a tile: patches about 11 m across. */
const PATCH_CELLS = 46;
/** How strongly the patches of each layer wander round their share (0: as even as the share; 1: from none to twice it). */
export const PATCHES = 0.7;
/** The noise's seed (decoration: the same in every world). */
const PATCH_SEED = 0x9a7c;

/**
 * The patches' noise, RGBA bytes PATCH_TEXELS a side, rows from z = 0: in r the noise grass and soil share (more grass
 * where it is high, more soil where low), in g heath and litter's; each 0..255 for −1..1. It tiles.
 */
export function patchNoise(): Uint8Array {
  const n = PATCH_TEXELS, out = new Uint8Array(n * n * 4), f = PATCH_CELLS / n;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const o = (j * n + i) * 4, x = (i + 0.5) * f, y = (j + 0.5) * f;
    out[o] = Math.round((clamp(pgrad(PATCH_SEED, x, y, PATCH_CELLS, PATCH_CELLS), -1, 1) * 0.5 + 0.5) * 255);
    out[o + 1] = Math.round((clamp(pgrad(PATCH_SEED + 1, x, y, PATCH_CELLS, PATCH_CELLS), -1, 1) * 0.5 + 0.5) * 255);
    out[o + 3] = 255;
  }
  return out;
}

/**
 * An RGBA byte texture `side` texels a side read as the GPU reads it between texels (linear filtering, texel centres
 * at (i + 0.5) / side), at (u, v) in 0..1, wrapping or clamped to its edge: channels 0..3 into `out` (0..1), the first
 * three decoded from sRGB first when `srgb`.
 */
export function readTexture(data: Uint8Array, side: number, u: number, v: number, wrap: boolean, srgb: boolean, out: Float64Array): Float64Array {
  const fx = u * side - 0.5, fy = v * side - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
  const at = (c: number): number => (wrap ? ((c % side) + side) % side : clamp(c, 0, side - 1));
  const i0 = at(x0), i1 = at(x0 + 1), j0 = at(y0), j1 = at(y0 + 1);
  for (let c = 0; c < 4; c++) {
    const texel = (i: number, j: number): number => {
      const b = data[(j * side + i) * 4 + c]! / 255;
      return srgb && c < 3 ? srgbToLinear(b) : b;
    };
    const top = texel(i0, j0) * (1 - tx) + texel(i1, j0) * tx, bottom = texel(i0, j1) * (1 - tx) + texel(i1, j1) * tx;
    out[c] = top * (1 - ty) + bottom * ty;
  }
  return out;
}

/** What the ground near the eye is drawn from (materials.ts): the fields' textures and the patches' noise, and the colours its layers stand for. */
export interface FloorSource {
  /** The map's side (m) and the field textures' texels a side. */
  readonly mapSize: number;
  readonly side: number;
  /** The fields' ground colour (sRGB, alpha: land) and their shares in grass, heath and litter (materials.ts `FIELD_TEXTURES`). */
  readonly ground: Uint8Array;
  readonly floor: Uint8Array;
  /** `patchNoise()`. */
  readonly patches: Uint8Array;
  /** The colours grass, heath, litter and bare soil stand for now (linear rgb). */
  readonly colours: readonly (readonly [number, number, number])[];
}

const G = new Float64Array(4), S = new Float64Array(4), P = new Float64Array(4);

/**
 * How much of the ground near the eye at (x, z) shows grass (0..1), `soil` the ground's soil there (the land's tiles'
 * `plants`, terrain.ts `drawnSoil`), and into `tint` the colour the grass shows there (linear rgb): the weights the
 * ground's shader gives its layers there (grass, heath, litter and soil by their shares in their patches; sand or scree
 * where there is no soil), and the grass's colour now times how far the fields' own colour is from what their shares
 * give (a burn, a crop), as the shader tints its grass picture.
 */
export function grassAt(f: FloorSource, x: number, z: number, soil: number, tint: number[]): number {
  const u = x / f.mapSize + 0.5, v = z / f.mapSize + 0.5;
  const ground = readTexture(f.ground, f.side, u, v, false, true, G), share = readTexture(f.floor, f.side, u, v, false, false, S);
  const noise = readTexture(f.patches, PATCH_TEXELS, x / PATCH_TILE, z / PATCH_TILE, true, false, P);
  const a = (noise[0]! * 2 - 1) * PATCHES, b = (noise[1]! * 2 - 1) * PATCHES;
  const living = soil * ground[3]!, rest = clamp(1 - share[0]! - share[1]! - share[2]!, 0, 1);
  const grass = share[0]! * (1 + a) * living;
  const all = grass + share[1]! * (1 + b) * living + share[2]! * (1 - b) * living + rest * (1 - a) * living + (1 - living);
  const shares = [share[0]!, share[1]!, share[2]!, rest];
  for (let c = 0; c < 3; c++) {
    const expected = shares.reduce((sum, s, k) => sum + s * f.colours[k]![c]!, 0);
    tint[c] = f.colours[0]![c]! * clamp(ground[c]! / Math.max(expected, 0.02), 0.25, 4);
  }
  return all > 1e-6 ? grass / all : 0;
}
