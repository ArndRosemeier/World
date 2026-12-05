/**
 * The ground near the eye as numbers (src/app/floor.ts): the patches' noise, textures read as the GPU reads them, and
 * how much of the ground shows grass, which decides where the grass stands up (src/app/grass.ts).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fieldAt, grassAt, PATCH_TEXELS, patchNoise, readTexture, type FloorSource } from '../src/app/floor';

const out = new Float64Array(4);

test('floor: a texture is read between its texels, wrapping or clamped at its edges', () => {
  // Two texels a side: red 0 and 255 across, green 0 and 255 down.
  const data = new Uint8Array([0, 0, 0, 255, 255, 0, 0, 255, 0, 255, 0, 255, 255, 255, 0, 255]);
  readTexture(data, 2, 0.25, 0.25, false, false, out);
  assert.deepEqual([out[0], out[1]], [0, 0]);
  readTexture(data, 2, 0.5, 0.75, false, false, out);
  assert.ok(Math.abs(out[0]! - 0.5) < 1e-9 && Math.abs(out[1]! - 1) < 1e-9);
  // Past the edge: clamped stays the edge texel; wrapped is half way back to the first.
  readTexture(data, 2, 1, 0.25, false, false, out);
  assert.ok(Math.abs(out[0]! - 1) < 1e-9);
  readTexture(data, 2, 1, 0.25, true, false, out);
  assert.ok(Math.abs(out[0]! - 0.5) < 1e-9);
  // sRGB is decoded before it is blended.
  readTexture(new Uint8Array([128, 128, 128, 255]), 1, 0.5, 0.5, false, true, out);
  assert.ok(Math.abs(out[0]! - 0.2158) < 1e-3 && out[3] === 1);
});

test('floor: the patches\' noise tiles and wanders round its middle', () => {
  const n = patchNoise(), N = PATCH_TEXELS;
  let sum = 0, seam = 0, step = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) sum += n[(j * N + i) * 4]!;
  for (let j = 0; j < N; j++) {
    seam = Math.max(seam, Math.abs(n[(j * N + N - 1) * 4]! - n[j * N * 4]!));
    step = Math.max(step, Math.abs(n[(j * N + 1) * 4]! - n[j * N * 4]!));
  }
  const mean = sum / (N * N);
  assert.ok(mean > 108 && mean < 148, `mean ${mean.toFixed(1)}`);
  assert.ok(seam <= step + 8, `across the tile's seam the noise steps ${seam}, inside it ${step}`);
  assert.deepEqual(n, patchNoise(), 'the same every time');
});

/** A world one field cell across: every texel of the fields the same. */
function source(ground: readonly number[], floor: readonly number[]): FloorSource {
  const fill = (rgba: readonly number[]): Uint8Array => Uint8Array.from({ length: 16 }, (_, k) => rgba[k % 4]!);
  return {
    mapSize: 200, side: 2, ground: fill(ground), floor: fill(floor), patches: patchNoise(),
    colours: [[0.2, 0.35, 0.05], [0.12, 0.08, 0.05], [0.1, 0.09, 0.04], [0.25, 0.19, 0.12]], crop: [0.6, 0.45, 0.1],
  };
}

test('floor: grass shows where the fields grow grass on soil, nowhere else', () => {
  const tint = [0, 0, 0], green = [126, 162, 74, 255];
  const meadow = source(green, [255, 0, 0, 0]), heath = source(green, [0, 255, 0, 0]), bare = source(green, [0, 0, 0, 0]), sea = source([0, 0, 0, 0], [0, 0, 0, 0]);
  let least = 1, most = 0;
  for (let x = -90; x <= 90; x += 7) for (let z = -90; z <= 90; z += 11) {
    const g = grassAt(meadow, x, z, 1, tint);
    least = Math.min(least, g); most = Math.max(most, grassAt(heath, x, z, 1, tint), grassAt(bare, x, z, 1, tint), grassAt(sea, x, z, 1, tint));
  }
  assert.ok(least > 0.99, `a meadow on soil is grass everywhere (${least})`);
  assert.equal(most, 0, 'heath, bare soil and the sea grow none');
  assert.equal(grassAt(meadow, 0, 0, 0, tint), 0, 'rock (no soil) grows none');
  // Half grass, half heath: grass in patches, more in some, less in others.
  const mixed = source(green, [128, 127, 0, 0]), shares: number[] = [];
  for (let x = 0; x < 200; x += 4) shares.push(grassAt(mixed, x, 37, 1, tint));
  assert.ok(Math.min(...shares) < 0.4 && Math.max(...shares) > 0.6, `patches: ${Math.min(...shares).toFixed(2)} to ${Math.max(...shares).toFixed(2)}`);
});

const toSrgb = (c: number): number => Math.round(255 * (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055));

test('floor: the grass is tinted as the ground tints its grass picture', () => {
  const tint = [0, 0, 0], f = source([0, 0, 0, 255], [255, 0, 0, 0]);
  // The fields' colour as the shares give it: no tint.
  const linear = f.colours[0]!;
  const same = source([toSrgb(linear[0]), toSrgb(linear[1]), toSrgb(linear[2]), 255], [255, 0, 0, 0]);
  grassAt(same, 0, 0, 1, tint);
  tint.forEach((c) => assert.ok(Math.abs(c - 1) < 0.05, `${c} against 1`));
  // A burn (the fields darker than their shares give): darker grass, no darker than a quarter.
  grassAt(f, 0, 0, 1, tint);
  tint.forEach((c) => assert.ok(Math.abs(c - 0.25) < 1e-9));
});

test('floor: a field is a field to its edge, and grows no grass', () => {
  const tint = [0, 0, 0], green = [126, 162, 74, 255];
  // A meadow tilled whole: no grass anywhere, and the crop's colour from afar is what the fields' colour expects.
  const crop = source([toSrgb(0.6), toSrgb(0.45), toSrgb(0.1), 255], [255, 0, 0, 255]);
  let most = 0, least = 1;
  for (let x = -90; x <= 90; x += 7) for (let z = -90; z <= 90; z += 11) { most = Math.max(most, grassAt(crop, x, z, 1, tint)); least = Math.min(least, fieldAt(crop, x, z)); }
  assert.equal(most, 0, 'grass in a field');
  assert.equal(least, 1, 'a tilled hectare is field throughout');
  grassAt(crop, 0, 0, 1, tint);
  tint.forEach((c) => assert.ok(Math.abs(c - 1) < 0.05, `the crop's colour expected: ${c}`));
  // Half tilled: field in patches, sharp at their edges (nearly every point wholly in or out).
  const half = source(green, [255, 0, 0, 128]), inside: number[] = [];
  for (let x = -99; x < 99; x += 1.5) for (let z = -99; z < 99; z += 9) inside.push(fieldAt(half, x, z));
  const share = inside.reduce((a, b) => a + b, 0) / inside.length, edge = inside.filter((v) => v > 0.02 && v < 0.98).length / inside.length;
  assert.ok(share > 0.25 && share < 0.75, `about half of it a field: ${share.toFixed(2)}`);
  assert.ok(edge < 0.03, `edges sharp: ${(edge * 100).toFixed(1)} % of points on one`);
});
