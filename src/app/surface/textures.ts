/**
 * The albedo array: every picture a look reads is a layer of one 2D array texture (looks.ts `Look.albedo`), so the
 * surface shader samples any of them by number and no look needs a texture slot of its own. Here a few painted on
 * the CPU from a seed for the proof; a game fills layers from its packs (garment maps, photo skins, bark).
 */
import { Noise } from '@futuremagic/core';
import { DataArrayTexture, LinearFilter, RepeatWrapping, SRGBColorSpace, UnsignedByteType } from 'three/webgpu';

export const LAYER_SIZE = 256;
/** The layers painted here, by name: their number in the array. */
export const LAYER = { planks: 0, thatch: 1, leaf: 2, weave: 3 } as const;

type Painter = (x: number, y: number, noise: Noise) => [number, number, number, number];

/** sRGB 0..1 in, a byte out. */
const byte = (v: number): number => Math.max(0, Math.min(255, Math.round(v * 255)));

const PAINTERS: Record<keyof typeof LAYER, Painter> = {
  planks: (x, y, n) => {
    const board = Math.floor(y * 6), grain = n.fbm2(x * 3, (y * 6 - board) * 40 + board * 7.1, 3);
    const seam = (y * 6) % 1 < 0.04 ? 0.45 : 1;
    const v = (0.55 + grain * 0.25) * seam;
    return [v * 0.9, v * 0.68, v * 0.45, 1];
  },
  thatch: (x, y, n) => {
    const straw = n.fbm2(x * 60, y * 4, 3) * 0.5 + 0.5;
    return [0.55 + straw * 0.3, 0.45 + straw * 0.25, 0.22 + straw * 0.12, 1];
  },
  leaf: (x, y, n) => {
    // A leaf on a card: an ellipse round the middle, its veins darker, transparent outside.
    const u = (x - 0.5) * 2, v = (y - 0.5) * 2, inside = u * u / 0.35 + v * v < 1;
    const vein = Math.abs(u) < 0.03 || Math.abs(Math.abs(u) - Math.abs(v - 0.2) * 0.4) < 0.02 ? 0.7 : 1;
    const g = (0.35 + n.fbm2(x * 8, y * 8, 2) * 0.1) * vein;
    return [g * 0.55, g, g * 0.35, inside ? 1 : 0];
  },
  weave: (x, y, n) => {
    const over = (Math.floor(x * 64) + Math.floor(y * 64)) % 2 === 0, fibre = n.fbm2(x * 200, y * 200, 2) * 0.08;
    const v = (over ? 0.82 : 0.7) + fibre;
    return [v, v, v, 1];
  },
};

/** The albedo array, every layer painted. */
export function albedoArray(seed = 1): DataArrayTexture {
  const names = Object.keys(LAYER) as (keyof typeof LAYER)[];
  const s = LAYER_SIZE, data = new Uint8Array(s * s * 4 * names.length), noise = new Noise(seed);
  for (const name of names) {
    const base = LAYER[name] * s * s * 4, paint = PAINTERS[name];
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const [r, g, b, a] = paint((x + 0.5) / s, (y + 0.5) / s, noise), i = base + (y * s + x) * 4;
      data[i] = byte(r); data[i + 1] = byte(g); data[i + 2] = byte(b); data[i + 3] = byte(a);
    }
  }
  const t = new DataArrayTexture(data, s, s, names.length);
  t.type = UnsignedByteType;
  t.colorSpace = SRGBColorSpace;
  t.wrapS = RepeatWrapping; t.wrapT = RepeatWrapping;
  t.magFilter = LinearFilter; t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
