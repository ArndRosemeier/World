/**
 * The crops near the eye in 3D (stand.ts draws them): stalks with their ears standing in the fields, where the ground
 * draws a field (floor.ts `fieldAt`, the same sharp edges), as tall and in the colour the crop has at the time of year
 * (src/map/paint.ts `cropAt`: sprouting after the sowing, green, gold by the harvest; the stubble after it, until the
 * fields are ploughed), tinted as the ground tints its fields (a burn).
 */
import { hash2f } from '@futuremagic/core';
import type { BufferGeometry } from 'three/webgpu';
import { cropAt } from '../map/paint';
import { fieldAt, grassAt, type FloorSource } from './floor';
import { geometryOf } from './geometry';
import { CROP_LOOK } from './looks';
import { GROUND_DETAIL } from './materials';
import { tuftSpot, type StandKind } from './stand';

/** Stalks in a patch near (sixty-four a square metre) and far (fewer, wider: each standing for four). */
const STALKS = { near: 256, far: 64 } as const;
/** A stalk's height (m) at full growth, before its own share; its half-width, and its ear's (the top EAR of it). */
const LENGTH = 1, HALF_WIDTH = 0.0035, EAR_HALF_WIDTH = 0.012, EAR = 0.14;
/** How far a stalk strays from its spot (m). */
const STRAY = 0.035;
/** The seed of the stalks' shapes (decoration: the same in every world). */
const STALK_SEED = 0x51a7;

/**
 * A patch of stalks (stand.ts PATCH metres a side, its middle at the origin): the first `stalks` of them, `widen` times
 * as wide, near with a leaf each. A stalk is a ribbon up to its ear (wider, lighter), leaning a little; per vertex its
 * colour (darker at the root), its normal (up, tipped the way it leans: lit like the ground under it) and its sway (0
 * at the root).
 */
function stalkPatch(stalks: number, near: boolean, widen: number): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], sway: number[] = [], index: number[] = [];
  const stalkRoll = (k: number, salt: number): number => hash2f(STALK_SEED + salt, k, salt);
  // Up the stalk: where (0..1 of its height), how wide (of HALF_WIDTH, or of the ear's), how light.
  const rungs = near
    ? [[0, 1, 0.45], [0.45, 0.9, 0.7], [1 - EAR, 0.8, 0.85], [1 - EAR * 0.85, -1, 1.05], [1 - EAR * 0.15, -0.9, 1.08], [1, 0, 1.1]]
    : [[0, 1, 0.5], [1 - EAR, 0.8, 0.85], [1 - EAR * 0.7, -1, 1.05], [1, 0, 1.1]];
  const spot = [0, 0];
  const ribbon = (x0: number, z0: number, dx: number, dz: number, lean: number, length: number, at: readonly (readonly number[])[], half: (w: number) => number, light: number, up: number): void => {
    const nx = dx * 0.3, nz = dz * 0.3, nl = Math.hypot(nx, 1, nz), first = pos.length / 3;
    // Its flat side faces across the way it leans.
    const sx = -dz, sz = dx;
    for (const [t, w, shade] of at) {
      const x = x0 + dx * lean * length * t! * t!, y = up + length * t! * (1 - 0.15 * lean * t! * t!), z = z0 + dz * lean * length * t! * t!;
      const hw = half(w!) * widen, sides = hw === 0 ? [0] : [-1, 1];
      for (const side of sides) {
        pos.push(x + sx * hw * side, y, z + sz * hw * side);
        nor.push(nx / nl, 1 / nl, nz / nl);
        col.push(shade! * light, shade! * light, shade! * light * 0.96);
        sway.push(0.9 * ((up + length * t!) / LENGTH) ** 1.5);
      }
    }
    const n = (pos.length / 3 - first);
    for (let a = first; a + 3 < first + n; a += 2) index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    if (n % 2 === 1) { const a = first + n - 3; index.push(a, a + 1, a + 2); }
  };
  for (let k = 0; k < stalks; k++) {
    const [sx, sz] = tuftSpot(k, spot) as [number, number];
    const x0 = sx + (stalkRoll(k, 1) - 0.5) * 2 * STRAY, z0 = sz + (stalkRoll(k, 2) - 0.5) * 2 * STRAY;
    const around = stalkRoll(k, 3) * Math.PI * 2, dx = Math.cos(around), dz = Math.sin(around), lean = 0.04 + 0.12 * stalkRoll(k, 4);
    const length = LENGTH * (0.85 + 0.25 * stalkRoll(k, 5)), light = 0.88 + 0.24 * stalkRoll(k, 6);
    ribbon(x0, z0, dx, dz, lean, length, rungs, (w) => (w < 0 ? -w * EAR_HALF_WIDTH : w * HALF_WIDTH), light, 0);
    if (near) {
      // The ear again, across the first (seen from any side), where the stalk's top leans to.
      const top = 1 - EAR, tx = x0 + dx * lean * length * top * top, tz = z0 + dz * lean * length * top * top, ty = length * top * (1 - 0.15 * lean * top * top);
      ribbon(tx, tz, -dz, dx, 0, length * EAR, [[0, 0.3, 0.95], [0.15, 1, 1.05], [0.85, 0.9, 1.08], [1, 0, 1.1]], (w) => w * EAR_HALF_WIDTH, light, ty);
      // A leaf from low on the stalk, out and down.
      const leafAround = around + Math.PI * (0.5 + stalkRoll(k, 7)), lx = Math.cos(leafAround), lz = Math.sin(leafAround);
      ribbon(x0, z0, lx, lz, 0.9 + 0.6 * stalkRoll(k, 8), 0.22 * length, [[0, 0.6, 0.55], [0.5, 1, 0.75], [1, 0, 0.8]], (w) => w * 0.008, light, length * (0.2 + 0.2 * stalkRoll(k, 9)));
    }
  }
  return geometryOf({ position: [pos, 3], normal: [nor, 3], color: [col, 3], sway: [sway, 1] }, index);
}

/** The crops' patch: near, every stalk with its leaf; far, a quarter of them, wider. */
function cropPatch(share: number, far: boolean): BufferGeometry {
  return far ? stalkPatch(Math.round(STALKS.far * share), false, 2.5) : stalkPatch(Math.round(STALKS.near * share), true, 1);
}

/** The crop's colour now (linear: materials.ts `GROUND_DETAIL.crop`, set from src/map/paint.ts `cropAt`). */
function cropColour(): readonly number[] {
  const c = GROUND_DETAIL.crop.colour.value;
  return [c.x, c.y, c.z];
}

/** How much of the ground at (x, z) bears crops: where it is a field (StandKind `survey`). */
function cropsIn(f: FloorSource, x: number, z: number, soil: number, tint: number[]): number {
  grassAt(f, x, z, soil, tint);
  tint[3] = 1;
  return fieldAt(f, x, z);
}

/** The crops (stand.ts `StandView`): in the fields, as the season has them. */
export const CROPS: StandKind = {
  name: 'crops',
  look: CROP_LOOK,
  patch: cropPatch,
  survey: cropsIn,
  colour: cropColour,
  amount: (year) => cropAt(year - Math.floor(year)).stand,
  height: (year) => cropAt(year - Math.floor(year)).height / LENGTH,
};
