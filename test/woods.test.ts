/**
 * The woods near the eye (src/app/woods.ts): where the trees and shrubs stand, from the simulation's canopy.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { campWoods, inClearing, isTree, NEAR_SPACING, placeWoods, WOOD_KINDS, WOODS_STRIDE, WoodsNoise, type WoodsFields, type WoodsGround, type WoodsSite } from '../src/app/woods';
import { BROADLEAF, EMPTY, GUILDS, HEATH, hutSpot, PEOPLES, PINE, SITE, type SimState } from '../src/sim';
import { allocateTable, columns } from '../src/sim/table';

/** A square of 8 × 8 hectares: one cover everywhere unless `cell` sets it per cell. */
const n = 8, CELL = 100, SIZE = n * CELL;
function world(cover: (k: number, g: number) => number, tilled = 0): { fields: WoodsFields; site: WoodsSite } {
  const N = n * n, fill = (v: number): Float32Array => new Float32Array(N).fill(v);
  const c = new Float32Array(N * GUILDS);
  for (let k = 0; k < N; k++) for (let g = 0; g < GUILDS; g++) c[k * GUILDS + g] = cover(k, g);
  return { fields: { cover: c, tilled: fill(tilled), cleared: fill(0) }, site: { n, cell: CELL, size: SIZE, temperature: fill(9), moisture: fill(0.6), soil: fill(1) } };
}
const flat: WoodsGround = { drawnHeight: () => 10, drawnSoil: () => 1 };
const noise = new WoodsNoise(7);

/** Trees and shrubs in a record set. */
function count(d: Float32Array): { trees: number; shrubs: number } {
  let trees = 0, shrubs = 0;
  for (let r = 0; r < d.length; r += WOODS_STRIDE) if (isTree(d[r + 5]!)) trees++; else shrubs++;
  return { trees, shrubs };
}

test('woods: a closed wood is thick with trees, open grass has none', () => {
  const wood = world((_, g) => (g === BROADLEAF ? 0.9 : 0)), grass = world(() => 0);
  const t = count(placeWoods(noise, wood.fields, wood.site, flat, -200, -200, 400, NEAR_SPACING)).trees / 16; // per hectare
  assert.ok(t > 120 && t < 400, `a closed wood has ${t} trees a hectare`);
  assert.equal(placeWoods(noise, grass.fields, grass.site, flat, -200, -200, 400, NEAR_SPACING).length, 0);
});

test('woods: more canopy, more trees, and every tree of the thinner wood still stands', () => {
  const at = (c: number) => world((_, g) => (g === BROADLEAF ? c : 0));
  const key = (d: Float32Array) => { const s = new Set<string>(); for (let r = 0; r < d.length; r += WOODS_STRIDE) if (isTree(d[r + 5]!)) s.add(`${d[r]},${d[r + 2]}`); return s; };
  const thin = at(0.3), thick = at(0.7);
  const a = key(placeWoods(noise, thin.fields, thin.site, flat, -128, -128, 256, NEAR_SPACING));
  const b = key(placeWoods(noise, thick.fields, thick.site, flat, -128, -128, 256, NEAR_SPACING));
  assert.ok(b.size > a.size * 1.5, `${a.size} trees at 0.3 canopy, ${b.size} at 0.7`);
  for (const k of a) assert.ok(b.has(k), `the tree at ${k} is gone as the wood thickened`);
});

test('woods: squares agree where they overlap', () => {
  const w = world((k, g) => (g === BROADLEAF ? 0.2 + 0.08 * (k % n) : g === HEATH ? 0.3 : 0));
  const whole = placeWoods(noise, w.fields, w.site, flat, 0, 0, 128, NEAR_SPACING);
  const parts = [0, 64].flatMap((x) => [0, 64].map((z) => placeWoods(noise, w.fields, w.site, flat, x, z, 64, NEAR_SPACING)));
  const rows = (d: Float32Array) => Array.from({ length: d.length / WOODS_STRIDE }, (_, r) => Array.from(d.subarray(r * WOODS_STRIDE, (r + 1) * WOODS_STRIDE)).join(',')).sort();
  assert.deepEqual(rows(parts.reduce((a, b) => Float32Array.from([...a, ...b]))), rows(whole));
});

test('woods: every tree a pine where the pine guild grows, shrubs on the heath, nothing off the soil or on tilled land', () => {
  const pines = world((_, g) => (g === PINE ? 0.8 : 0)), heath = world((_, g) => (g === HEATH ? 0.6 : 0));
  const d = placeWoods(noise, pines.fields, pines.site, flat, -100, -100, 200, NEAR_SPACING);
  for (let r = 0; r < d.length; r += WOODS_STRIDE) if (isTree(d[r + 5]!)) assert.equal(WOOD_KINDS[d[r + 5]!]!.species, 'pine');
  const h = count(placeWoods(noise, heath.fields, heath.site, flat, -100, -100, 200, NEAR_SPACING));
  assert.ok(h.shrubs > 50 && h.trees === 0, `the heath has ${h.shrubs} shrubs and ${h.trees} trees`);
  const water: WoodsGround = { drawnHeight: () => 0, drawnSoil: () => 0 }, tilled = world((_, g) => (g === BROADLEAF ? 0.9 : 0), 1);
  assert.equal(placeWoods(noise, pines.fields, pines.site, water, -100, -100, 200, NEAR_SPACING).length, 0);
  assert.equal(placeWoods(noise, tilled.fields, tilled.site, flat, -100, -100, 200, NEAR_SPACING).length, 0);
});

test('woods: far squares hold fewer, bigger trees and no shrubs', () => {
  const w = world((_, g) => (g === BROADLEAF ? 0.5 : g === HEATH ? 0.5 : 0));
  const near = placeWoods(noise, w.fields, w.site, flat, -256, -256, 512, NEAR_SPACING), far = placeWoods(noise, w.fields, w.site, flat, -256, -256, 512, 16);
  const f = count(far), nr = count(near);
  assert.equal(f.shrubs, 0);
  assert.ok(f.trees < nr.trees / 4 && f.trees > nr.trees / 40, `${nr.trees} near trees, ${f.trees} far`);
  let big = 0;
  for (let r = 0; r < far.length; r += WOODS_STRIDE) big += far[r + 3]!;
  assert.ok(big / f.trees > 1, 'far trees stand for several and are bigger');
});

test('woods: plants keep out of a camp\'s clearings, trees further than shrubs', () => {
  const hut = [0, 0, 7, 5, 0];
  assert.ok(inClearing(noise, hut, 6, 0, 0), 'a tree 2 m off a hut keeps its crown away');
  assert.ok(!inClearing(noise, hut, 6, 0, WOOD_KINDS.length - 1), 'a shrub 2 m off a hut may stand');
  assert.ok(!inClearing(noise, hut, 9, 0, 0));
  // A felled clearing's edge wanders, but no further than it says.
  const felled = [0, 0, 50, 40, 6];
  assert.ok(inClearing(noise, felled, 0, 43, 0) && !inClearing(noise, felled, 0, 57, 0));
  let out = 0;
  for (let a = 0; a < 64; a++) if (!inClearing(noise, felled, 50 * Math.cos(a / 10), 50 * Math.sin(a / 10), 0)) out++;
  assert.ok(out > 8 && out < 56, `the edge wanders: ${out} of 64 points on the circle stand outside`);
});

test('woods: an elf\'s flets stand among two big trees each, clear of their platforms; other huts in a clearing', () => {
  const T = columns(SITE, allocateTable(SITE, 4, false), 4), S = T as unknown as SimState['sites'];
  T.people.fill(EMPTY);
  const at = (s: number, key: string, x: number, huts: number): void => {
    T.people[s] = PEOPLES.findIndex((pe) => pe.key === key); T.x[s] = x; T.z[s] = 0; T.huts[s] = huts; T.felled[s] = 0;
  };
  at(0, 'elf', 0, 3); at(1, 'human', 400, 3);
  const spot = new Float64Array(3), { clearings, hosts, trodden } = campWoods(S, 0, 0, 1000, spot);
  // The grass keeps off each camp's middle and the floors of the huts on the ground (the next going up too), not under flets.
  assert.equal(trodden.length / 3, 2 + 4);
  hutSpot(S, 1, 3, 1, spot);
  assert.ok(trodden.some((_, c) => c % 3 === 0 && Math.hypot(trodden[c]! - spot[0]!, trodden[c + 1]! - spot[1]!) < 1e-6));
  // Two for each flet, the next one going up included; only the elves'.
  assert.equal(hosts.length / WOODS_STRIDE, 2 * 4);
  const [w, , l] = PEOPLES[S.people[0]!]!.hutShape, platform = 0.5 * Math.max(w, l) * Math.SQRT2;
  for (let r = 0; r < hosts.length; r += WOODS_STRIDE) {
    assert.ok(isTree(hosts[r + 5]!) && ['oak', 'linden'].includes(WOOD_KINDS[hosts[r + 5]!]!.species));
    let nearest = Infinity;
    for (let q = 0; q <= 3; q++) { hutSpot(S, 0, q, 1, spot); nearest = Math.min(nearest, Math.hypot(hosts[r]! - spot[0]!, hosts[r + 2]! - spot[1]!)); }
    assert.ok(nearest > platform && nearest < platform + 3, `a host tree ${nearest.toFixed(1)} m from its flet's middle`);
    assert.ok(!inClearing(noise, clearings, hosts[r]!, hosts[r + 2]!, hosts[r + 5]!), 'a host tree stands in a clearing');
  }
  // A tree's crown keeps 3 m off a human's hut; beside a flet only its trunk keeps off the platform.
  hutSpot(S, 1, 1, 1, spot);
  assert.ok(inClearing(noise, clearings, spot[0]! + 6, spot[1]!, 0));
  hutSpot(S, 0, 1, 1, spot);
  assert.ok(!inClearing(noise, clearings, spot[0]! + platform + 1, spot[1]!, 0) && inClearing(noise, clearings, spot[0]! + 1, spot[1]!, 0));
});
