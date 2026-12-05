/**
 * The grass near the eye in 3D (stand.ts draws it): blades in tufts standing up out of the ground where its picture is
 * grass (materials.ts `GROUND`), as much as the ground there shows grass (floor.ts `grassAt`: the weights the ground's
 * shader gives its layers there, in the same patches of noise), in the colour the grass shows there, longer in summer
 * than in winter and where it grows thick.
 */
import { hash2f, smoothstep } from '@futuremagic/core';
import type { BufferGeometry } from 'three/webgpu';
import { greenAt } from '../sim';
import { grassAt, type FloorSource } from './floor';
import { geometryOf } from './geometry';
import { GRASS_LOOK } from './looks';
import { GROUND_DETAIL } from './materials';
import { tuftSpot, type StandKind } from './stand';

/** Tufts in a patch (sixteen a square metre), and their blades near and far. */
const TUFTS = 64, BLADES = { near: 9, far: 5 } as const;
/** A blade's length (m) at full growth, before its tuft's and its own share; its half-width at the root. */
const LENGTH = 0.5, HALF_WIDTH = 0.011;
/** Where no grass is drawn: ground showing less grass than GRASS_FROM (all from GRASS_FULL). */
const GRASS_FROM = 0.1, GRASS_FULL = 0.45;
/** The seed of the blades' shapes (decoration: the same in every world). */
const BLADE_SEED = 0x6a55;

/**
 * A patch of blades (PATCH metres a side, its middle at the origin): the first `tufts` tufts, `blades` blades each of
 * `segments` segments, `widen` times as wide. Per vertex its colour (darker at the root, each blade a little lighter or
 * darker, some dry), its normal (up, tipped the way the blade leans: lit like the ground under it) and its sway (0 at
 * the root).
 */
function bladePatch(tufts: number, blades: number, segments: number, widen: number): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], sway: number[] = [], index: number[] = [];
  const bladeRoll = (k: number, b: number, salt: number): number => hash2f(BLADE_SEED + salt, k, b);
  const spot = [0, 0];
  for (let k = 0; k < tufts; k++) {
    const [tx, tz] = tuftSpot(k, spot) as [number, number];
    const tall = 0.65 + 0.5 * bladeRoll(k, 0, 1);
    for (let b = 0; b < blades; b++) {
      // Out from the tuft's middle, leaning away from it.
      const out = 0.02 + 0.06 * bladeRoll(k, b, 2), around = bladeRoll(k, b, 3) * Math.PI * 2, lean = (0.2 + 0.6 * bladeRoll(k, b, 4)) * (0.8 + 0.4 * bladeRoll(k, b, 9));
      const dx = Math.cos(around), dz = Math.sin(around), x0 = tx + dx * out, z0 = tz + dz * out;
      const length = LENGTH * tall * (0.6 + 0.4 * bladeRoll(k, b, 5)), half = HALF_WIDTH * widen * (0.75 + 0.5 * bladeRoll(k, b, 6));
      const light = 0.85 + 0.3 * bladeRoll(k, b, 7), dry = bladeRoll(k, b, 8) < 0.12 ? 1 : 0;
      const nx = dx * 0.35, nz = dz * 0.35, nl = Math.hypot(nx, 1, nz);
      const first = pos.length / 3;
      for (let s = 0; s <= segments; s++) {
        const t = s / segments, x = x0 + dx * lean * length * t * t, y = length * t * (1 - 0.25 * lean * t * t), z = z0 + dz * lean * length * t * t;
        const w = half * (1 - t) ** 0.85, shade = (0.4 + 0.6 * t ** 0.7) * light;
        const sides = s === segments ? [0] : [-1, 1];
        for (const side of sides) {
          pos.push(x - dz * w * side, y, z + dx * w * side);
          nor.push(nx / nl, 1 / nl, nz / nl);
          col.push(shade * (1 + 0.25 * dry), shade * (1 + 0.1 * dry), shade * (1 - 0.3 * dry));
          sway.push(0.8 * t ** 1.5);
        }
      }
      for (let s = 0; s < segments - 1; s++) {
        const a = first + 2 * s;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const a = first + 2 * (segments - 1);
      index.push(a, a + 1, a + 2);
    }
  }
  return geometryOf({ position: [pos, 3], normal: [nor, 3], color: [col, 3], sway: [sway, 1] }, index);
}

/** The grass's patch: near, every tuft and blade; far, a quarter of the tufts with fewer, wider blades. */
function grassPatch(share: number, far: boolean): BufferGeometry {
  return far ? bladePatch(Math.round((TUFTS / 4) * share), BLADES.far, 2, 2.5) : bladePatch(Math.round(TUFTS * share), BLADES.near, 3, 1);
}

/** The grass's colour now (linear: materials.ts `GROUND_DETAIL.colour`, the fields' grass of the season). */
function grassColour(): readonly number[] {
  const c = GROUND_DETAIL.colour[0]!.value;
  return [c.x, c.y, c.z];
}

/** How much of the ground at (x, z) grows grass standing up (StandKind `survey`): taller where it grows thick. */
function grassIn(f: FloorSource, x: number, z: number, soil: number, tint: number[]): number {
  const share = grassAt(f, x, z, soil, tint);
  tint[3] = 0.7 + 0.3 * share;
  return smoothstep(GRASS_FROM, GRASS_FULL, share);
}

/** The grass (stand.ts `StandView`): where the ground shows grass, in its colour now, longer in summer. */
export const GRASS: StandKind = {
  name: 'grass',
  look: GRASS_LOOK,
  patch: grassPatch,
  survey: grassIn,
  colour: grassColour,
  amount: () => 1,
  height: (year) => 0.55 + 0.45 * greenAt(year - Math.floor(year)),
};
