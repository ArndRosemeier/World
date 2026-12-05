/**
 * The plain 2D map: the land as seen from straight above, drawn from the living fields into an RGBA image. Pure (no
 * DOM, no three.js), so the browser's map (src/app/map.ts) and the headless observatory (tools/observatory) paint the
 * same picture.
 *
 * Each cell's colour is its ground layer (bare soil or rock, grass, heath) under its trees' canopy (broadleaf, pine),
 * in the colours of the time of year (grass green in summer and straw in autumn, heath in flower in late summer,
 * broadleaf woods turning and bare in winter); a recent burn shows dark; the sea by its depth, lakes and rivers on
 * top, the relief shaded from the north-west. Between cells the colours blend, so the hectare grid does not show.
 */
import { clamp, smoothstep } from '@futuremagic/core';
import type { River } from '@futuremagic/land';
import type { Site } from '../land/site';
import { HARVEST, SOW } from '../sim/people';
import { BROADLEAF, GRASS, greenAt, HEATH, PINE } from '../sim/plants';
import { FIELD, GUILDS } from '../sim/state';
import type { Frozen } from '../sim/table';
import { yearsAt } from '../sim/time';

export interface MapImage {
  readonly width: number;
  readonly height: number;
  /** RGBA, row by row from the map's north-west corner (−x, −z). */
  readonly data: Uint8ClampedArray;
}

export interface PaintOptions {
  /** Pixels a field cell (a hectare) takes. */
  scale: number;
  /** Game time: the colours of its time of year, and how fresh the burns are. */
  t: number;
  /** Rivers to draw (src/land/site.ts `riversOf`). */
  rivers?: readonly River[];
  /** What to show: the plants (default), or how many small grazers live where (a heat tint over the plants). */
  layer?: 'plants' | 'grazers';
}

type Rgb = readonly [number, number, number];
const hex = (h: number): Rgb => [(h >> 16) & 255, (h >> 8) & 255, h & 255];

const SOIL = hex(0x8c7b62), ROCK = hex(0x8d877d);
/** The floor under trees where no grass or heath grows: leaf litter, moss and shade. */
const LITTER = hex(0x5b5439);
const GRASS_SUMMER = hex(0x7ea24a), GRASS_STRAW = hex(0xbcae6a), GRASS_WINTER = hex(0x8e8c60);
const HEATH_LEAF = hex(0x564c36), HEATH_BLOOM = hex(0x7d5276);
const BROAD_SUMMER = hex(0x3d6a2a), BROAD_AUTUMN = hex(0x9a7a32), BROAD_WINTER = hex(0x6a5f4e);
const PINE_GREEN = hex(0x284733);
const BURNT = hex(0x3a302b);
const PLOUGHED = hex(0x6b5639), CROP_GREEN = hex(0x8fae3e), CROP_GOLD = hex(0xd4b658), STUBBLE = hex(0xb9a274);
const SEA_SHALLOW = hex(0x6ea7c4), SEA_DEEP = hex(0x1c4a70), LAKE = hex(0x4f87ad), RIVER = hex(0x4a83ab);
const GRAZERS = hex(0xd8462a);

function mix(a: Rgb, b: Rgb, t: number, out: number[]): void {
  out[0] = a[0] + (b[0] - a[0]) * t; out[1] = a[1] + (b[1] - a[1]) * t; out[2] = a[2] + (b[2] - a[2]) * t;
}

/** The colours of a time of year (sRGB, 0..255): grass, heath and broadleaf crowns change with it, pine does not. */
interface Season {
  readonly year: number;
  readonly grass: number[];
  readonly heath: number[];
  readonly broad: number[];
  readonly crop: Crop;
}

/** The stubble stands until PLOUGH[0] of the year, and the fields are ploughed by PLOUGH[1]; they lie ploughed until the sowing (people.ts `SOW`). */
const PLOUGH = [0.78, 0.84] as const;
/** How tall the crop grows (m), and the stubble left after the harvest. */
const CROP_TALL = 1.0, STUBBLE_TALL = 0.15;

/**
 * What the tilled fields bear at a time of year (`f`, 0..1 of the year; the same on every field: all are sown in the
 * sowing season and reaped at the harvest, people.ts `SOW`, `HARVEST`). `far`: a tilled hectare's colour from afar
 * (sRGB 0..255: ploughed soil, sprouting green, ripening gold, stubble, ploughed again). `stand`: how much of its ground
 * what grows on it covers (0..1; the rest shows the ploughed soil), `height` (m) and `colour` (sRGB 0..255) of what
 * stands: the crop, then the stubble. The map, the ground near the eye and the crops standing up (crops.ts) all read it.
 */
export interface Crop {
  readonly far: Rgb;
  readonly stand: number;
  readonly height: number;
  readonly colour: Rgb;
}

export function cropAt(f: number): Crop {
  const far = [0, 0, 0], colour = [0, 0, 0];
  if (f >= SOW[0] && f < HARVEST) {
    const u = (f - SOW[0]) / (HARVEST - SOW[0]), stand = smoothstep(0, 0.25, u);
    mix(CROP_GREEN, CROP_GOLD, smoothstep(0.55, 1, u), colour);
    mix(PLOUGHED, colour as unknown as Rgb, stand, far);
    return { far: far as unknown as Rgb, stand, height: CROP_TALL * (0.05 + 0.95 * smoothstep(0, 0.6, u)), colour: colour as unknown as Rgb };
  }
  if (f >= HARVEST && f < PLOUGH[1]) {
    const stand = 1 - smoothstep(PLOUGH[0], PLOUGH[1], f);
    mix(PLOUGHED, STUBBLE, stand, far);
    return { far: far as unknown as Rgb, stand, height: STUBBLE_TALL, colour: STUBBLE };
  }
  return { far: PLOUGHED, stand: 0, height: 0, colour: PLOUGHED };
}

/** The share of land cell k that is a field (tilled, outside its camp's cleared middle): the crops grow there. */
export function fieldShare(field: Frozen<typeof FIELD>, k: number): number {
  return field.tilled[k]! * (1 - field.cleared[k]!);
}

function seasonAt(t: number): Season {
  const year = yearsAt(t), f = year - Math.floor(year);
  const g = greenAt(f), grass = [0, 0, 0], heath = [0, 0, 0], broad = [0, 0, 0];
  mix(GRASS_WINTER, GRASS_SUMMER, g, grass);
  if (f > 0.5 && f < 0.85) mix(grass as unknown as Rgb, GRASS_STRAW, smoothstep(0.5, 0.65, f) * (1 - smoothstep(0.75, 0.85, f)), grass);
  mix(HEATH_LEAF, HEATH_BLOOM, smoothstep(0.55, 0.62, f) * (1 - smoothstep(0.66, 0.74, f)), heath);
  if (f < 0.2 || f > 0.85) broad.splice(0, 3, ...BROAD_WINTER);
  else if (f > 0.72) mix(BROAD_AUTUMN, BROAD_WINTER, smoothstep(0.78, 0.85, f), broad);
  else if (f > 0.66) mix(BROAD_SUMMER, BROAD_AUTUMN, smoothstep(0.66, 0.72, f), broad);
  else mix(BROAD_WINTER, BROAD_SUMMER, smoothstep(0.2, 0.3, f), broad);
  return { year, grass, heath, broad, crop: cropAt(f) };
}

/**
 * Land cell k's colours in season `s` (sRGB, 0..255): its ground layer (bare soil, or rock where there is no soil,
 * litter under trees, under its grass and heath) into `ground`, its crowns (broadleaf and pine by their shares) into `crown`, both
 * darkened by a burn in the last three years; into `floor` (if given) the shares of its ground in grass, heath and
 * litter (the rest bare soil), as they are mixed here. Returns its canopy cover (0..1).
 */
function cellColours(field: Frozen<typeof FIELD>, site: Site, k: number, s: Season, ground: number[], crown: number[], floor?: number[]): number {
  const b = k * GUILDS, xg = field.cover[b + GRASS]!, xh = field.cover[b + HEATH]!, xb = field.cover[b + BROADLEAF]!, xp = field.cover[b + PINE]!;
  mix(SOIL, ROCK, 1 - smoothstep(0.05, 0.3, site.soil[k]!), ground);
  const canopy = Math.min(1, xb + xp);
  mix(ground as unknown as Rgb, LITTER, canopy, ground);
  const layer = xg + xh, bare = Math.max(0, 1 - layer), w = Math.min(1, layer);
  if (floor) { floor[0] = layer > 0 ? (xg / layer) * w : 0; floor[1] = layer > 0 ? (xh / layer) * w : 0; floor[2] = bare * canopy; }
  if (layer > 0) for (let q = 0; q < 3; q++) ground[q] = ground[q]! * bare + ((s.grass[q]! * xg + s.heath[q]! * xh) / layer) * w;
  if (canopy > 0) for (let q = 0; q < 3; q++) crown[q] = (s.broad[q]! * xb + PINE_GREEN[q]! * xp) / (xb + xp);
  else for (let q = 0; q < 3; q++) crown[q] = PINE_GREEN[q]!;
  // Its fields: ploughed in winter, sprouting after the sowing, gold by the harvest, stubble after (`cropAt`).
  const tilled = fieldShare(field, k);
  if (tilled > 0) for (let q = 0; q < 3; q++) ground[q] = ground[q]! + (s.crop.far[q]! - ground[q]!) * tilled;
  const since = s.year - field.burnt[k]!;
  if (since >= 0 && since < 3) {
    const t = (1 - since / 3) * 0.8;
    for (let q = 0; q < 3; q++) { ground[q] = ground[q]! + (BURNT[q]! - ground[q]!) * t; crown[q] = crown[q]! + (BURNT[q]! - crown[q]!) * t; }
  }
  return canopy;
}

/**
 * The fields as the 3D view's ground reads them (src/app/materials.ts), a texel a cell, row by row from the map's
 * north-west corner: `ground` the ground layer's colour (sRGB) with alpha 255 on land (0 on the sea and lakes, where
 * the view keeps its own colours), `crowns` the crowns' colour (sRGB) with the canopy cover as alpha, `floor` the
 * ground layer's shares in grass, heath and litter (0..255; the rest is bare soil), which the ground near the eye
 * draws as their own pictures.
 */
export function paintFieldTextures(field: Frozen<typeof FIELD>, site: Site, t: number, ground: Uint8Array, crowns: Uint8Array, floor: Uint8Array): void {
  const N = site.n * site.n;
  if (ground.length !== N * 4 || crowns.length !== N * 4 || floor.length !== N * 4) {
    throw new Error(`paintFieldTextures: textures of ${site.n} x ${site.n} need ${N * 4} bytes each, got ${ground.length}, ${crowns.length} and ${floor.length}`);
  }
  const s = seasonAt(t), g = [0, 0, 0], c = [0, 0, 0], f = [0, 0, 0];
  for (let k = 0; k < N; k++) {
    const p = k * 4;
    if (!field.land[k]) { ground[p + 3] = 0; crowns[p + 3] = 0; floor[p] = floor[p + 1] = floor[p + 2] = floor[p + 3] = 0; continue; }
    const canopy = cellColours(field, site, k, s, g, c, f);
    ground[p] = g[0]!; ground[p + 1] = g[1]!; ground[p + 2] = g[2]!; ground[p + 3] = 255;
    crowns[p] = c[0]!; crowns[p + 1] = c[1]!; crowns[p + 2] = c[2]!; crowns[p + 3] = Math.round(canopy * 255);
    floor[p] = Math.round(f[0]! * 255); floor[p + 1] = Math.round(f[1]! * 255); floor[p + 2] = Math.round(f[2]! * 255);
    floor[p + 3] = Math.round(fieldShare(field, k) * 255);
  }
}

/** What the ground's layers stand for at a time (`floorColours`): their colours (sRGB, 0..255) and the fields' crop. */
export interface FloorColours {
  readonly grass: Rgb;
  readonly heath: Rgb;
  readonly litter: Rgb;
  readonly soil: Rgb;
  /** Ploughed soil, under the crop or bare. */
  readonly ploughed: Rgb;
  readonly crop: Crop;
}

/**
 * The colours the ground's layers stand for at game time `t` (sRGB, 0..255), as `paintFieldTextures` mixes them:
 * grass and heath of the time of year, litter, bare soil, the fields' ploughed soil and their crop. The ground near
 * the eye tints its pictures to them.
 */
export function floorColours(t: number): FloorColours {
  const s = seasonAt(t);
  return { grass: s.grass as unknown as Rgb, heath: s.heath as unknown as Rgb, litter: LITTER, soil: SOIL, ploughed: PLOUGHED, crop: s.crop };
}

/** Paints the map: `field` (a state's frozen field table) on its `site`, `scale` pixels a cell. */
export function paintMap(field: Frozen<typeof FIELD>, site: Site, o: PaintOptions, out?: Uint8ClampedArray): MapImage {
  const n = site.n, S = Math.max(1, Math.round(o.scale)), W = n * S;
  const data = out ?? new Uint8ClampedArray(W * W * 4);
  if (data.length !== W * W * 4) throw new Error(`paintMap: an image of ${W} x ${W} needs ${W * W * 4} bytes, got ${data.length}`);
  const season = seasonAt(o.t), c = [0, 0, 0], tree = [0, 0, 0];

  // Each cell's colour and light.
  const N = n * n, R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), L = new Float32Array(N);
  let maxGrazers = 0;
  if (o.layer === 'grazers') for (let k = 0; k < N; k++) if (field.land[k]) maxGrazers = Math.max(maxGrazers, field.grazers[k]!);
  // Relief: each cell's light from the north-west (land only; the sea lies flat).
  const lx = -0.6, lz = -0.6, ly = 0.53;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, e = site.elevation[k]!;
    if (site.lake[k]) { c[0] = LAKE[0]; c[1] = LAKE[1]; c[2] = LAKE[2]; }
    else if (!field.land[k]) mix(SEA_SHALLOW, SEA_DEEP, smoothstep(0, 400, -e), c);
    else {
      // The canopy shows more than its cover: crowns spread over the gaps when seen from above.
      const show = Math.sqrt(cellColours(field, site, k, season, c, tree));
      for (let q = 0; q < 3; q++) c[q] = c[q]! + (tree[q]! - c[q]!) * show;
      if (o.layer === 'grazers' && maxGrazers > 0) {
        const t = 0.85 * Math.sqrt(field.grazers[k]! / maxGrazers);
        for (let q = 0; q < 3; q++) c[q] = c[q]! * (1 - 0.5 * t) + (GRAZERS[q]! - c[q]! * 0.5) * t;
      }
    }
    R[k] = c[0]!; G[k] = c[1]!; B[k] = c[2]!;
    if (!field.land[k]) { L[k] = 1; continue; }
    const ex = (site.elevation[j * n + Math.min(n - 1, i + 1)]! - site.elevation[j * n + Math.max(0, i - 1)]!) / (2 * site.cell);
    const ez = (site.elevation[Math.min(n - 1, j + 1) * n + i]! - site.elevation[Math.max(0, j - 1) * n + i]!) / (2 * site.cell);
    const len = Math.hypot(ex, 1, ez);
    L[k] = clamp(0.55 + 0.6 * ((-ex * lx + ly - ez * lz) / len), 0.45, 1.25);
  }

  // Blend between cell middles.
  for (let py = 0; py < W; py++) {
    const v = (py + 0.5) / S - 0.5, j0 = clamp(Math.floor(v), 0, n - 1), j1 = Math.min(n - 1, j0 + 1), fy = clamp(v - j0, 0, 1);
    for (let px = 0; px < W; px++) {
      const u = (px + 0.5) / S - 0.5, i0 = clamp(Math.floor(u), 0, n - 1), i1 = Math.min(n - 1, i0 + 1), fx = clamp(u - i0, 0, 1);
      const k00 = j0 * n + i0, k10 = j0 * n + i1, k01 = j1 * n + i0, k11 = j1 * n + i1;
      const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
      const l = L[k00]! * w00 + L[k10]! * w10 + L[k01]! * w01 + L[k11]! * w11;
      const p = (py * W + px) * 4;
      data[p] = (R[k00]! * w00 + R[k10]! * w10 + R[k01]! * w01 + R[k11]! * w11) * l;
      data[p + 1] = (G[k00]! * w00 + G[k10]! * w10 + G[k01]! * w01 + G[k11]! * w11) * l;
      data[p + 2] = (B[k00]! * w00 + B[k10]! * w10 + B[k01]! * w01 + B[k11]! * w11) * l;
      data[p + 3] = 255;
    }
  }

  if (o.rivers) for (const river of o.rivers) drawRiver(data, W, site, river, S);
  return { width: W, height: W, data };
}

/** A river as a line of discs along its course, as wide as it is (at least a pixel). */
function drawRiver(data: Uint8ClampedArray, W: number, site: Site, r: River, S: number): void {
  const toPx = S / site.cell, h = site.size / 2;
  for (let q = 0; q + 1 < r.half.length; q++) {
    const ax = (r.xz[2 * q]! + h) * toPx, az = (r.xz[2 * q + 1]! + h) * toPx, bx = (r.xz[2 * q + 2]! + h) * toPx, bz = (r.xz[2 * q + 3]! + h) * toPx;
    const rad = Math.max(0.6, r.half[q]! * toPx);
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 0.5));
    for (let s = 0; s <= steps; s++) {
      const x = ax + ((bx - ax) * s) / steps, z = az + ((bz - az) * s) / steps;
      for (let py = Math.floor(z - rad); py <= Math.ceil(z + rad); py++) {
        if (py < 0 || py >= W) continue;
        for (let px = Math.floor(x - rad); px <= Math.ceil(x + rad); px++) {
          if (px < 0 || px >= W) continue;
          const d = Math.hypot(px + 0.5 - x, py + 0.5 - z), a = clamp(rad + 0.5 - d, 0, 1);
          if (a <= 0) continue;
          const p = (py * W + px) * 4;
          data[p] = data[p]! + (RIVER[0] - data[p]!) * a;
          data[p + 1] = data[p + 1]! + (RIVER[1] - data[p + 1]!) * a;
          data[p + 2] = data[p + 2]! + (RIVER[2] - data[p + 2]!) * a;
        }
      }
    }
  }
}
