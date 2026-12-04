/**
 * The living fields (src/sim/plants.ts): the year's seasons, the room a site gives each guild, the fields a world
 * opens on, woods advancing at their edges (slower where grazers keep the seedlings down), and history without minds
 * growing the same fields as the commit. M2's gate itself (a century on many seeds) is the observatory's
 * (`npm run observe -- --check`, docs/CHECKS.md).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIELD_CELL, worldLand, type Site } from '../src/land';
import {
  BROADLEAF, capacity, DAY, emptyFieldStats, emptyStats, FIELD, genesis, GRASS, growFields, growingYears, GUILDS, HEATH, LocalPool, mainCover, mutable, passTime,
  PINE, PLANT_STEP, Sim, SimState, stateHash, STEPS_A_YEAR, YEAR, yearsAtStep, yearText,
} from '../src/sim';
import type { Columns } from '../src/sim/table';

test('the year: a whole year holds one year of growth from any start, most of it in summer', () => {
  for (const y0 of [0, 0.13, 0.22, 0.5, 0.97, -3.4]) assert.ok(Math.abs(growingYears(y0, y0 + 1) - 1) < 1e-12, `from ${y0}`);
  assert.equal(growingYears(0, 0.15), 0, 'nothing grows in midwinter');
  assert.ok(growingYears(0.3, 0.6) > 0.75, 'most growth falls in late spring and summer');
  assert.equal(STEPS_A_YEAR * PLANT_STEP, YEAR, 'a year is a whole number of plant steps');
  assert.ok(Math.abs(yearsAtStep(STEPS_A_YEAR) - yearsAtStep(0) - 1) < 1e-12);
  assert.equal(yearText(0), 'Year 1, spring', 'the world begins at the spring equinox');
  assert.equal(yearText(40 * YEAR), 'Year 41, spring');
  assert.equal(yearText(0.5 * YEAR), 'Year 1, autumn');
  assert.equal(yearText(0.76 * YEAR), 'Year 1, winter');
});

/** A site of `n` x `n` cells, all of one kind of ground. */
function site(n: number, ground: { temperature: number; moisture: number; soil: number; exposure: number }): Site {
  const N = n * n, fill = (v: number): Float32Array => new Float32Array(N).fill(v);
  return {
    n, cell: FIELD_CELL, size: n * FIELD_CELL, elevation: fill(50), temperature: fill(ground.temperature), moisture: fill(ground.moisture), soil: fill(ground.soil),
    exposure: fill(ground.exposure), land: new Uint8Array(N).fill(1), lake: new Uint8Array(N), coast: fill(5_000), water: fill(Infinity),
  };
}

test('room: deep moist sheltered lowland holds woods, the high fell no trees, bare rock nothing', () => {
  const room = new Float32Array(GUILDS);
  capacity(site(1, { temperature: 9, moisture: 0.65, soil: 1, exposure: 0 }), 0, room);
  assert.ok(room[BROADLEAF]! > 0.9 && room[BROADLEAF]! >= room[PINE]!, `lowland: ${[...room].map((v) => v.toFixed(2))}`);
  capacity(site(1, { temperature: 3, moisture: 0.5, soil: 0.4, exposure: 0.6 }), 0, room);
  assert.equal(room[BROADLEAF], 0, 'no broadleaf over the treeline');
  assert.equal(room[PINE], 0, 'no pine over the treeline');
  assert.ok(room[HEATH]! > 0.5, 'heath on the high fell');
  capacity(site(1, { temperature: 9, moisture: 0.5, soil: 0, exposure: 0.2 }), 0, room);
  assert.deepEqual([...room], [0, 0, 0, 0], 'bare rock holds nothing');
  capacity(site(1, { temperature: 9, moisture: 0.6, soil: 1, exposure: 0.9 }), 0, room);
  assert.ok(room[BROADLEAF]! < 0.05 && room[GRASS]! > 0.7, 'the salt-swept coast is grass, not woods');
});

test('the site: no land where the coarse grid calls it open sea, and the world opens on settled fields', () => {
  const w = worldLand(1), s = w.site, sk = w.land.skeleton;
  for (let k = 0; k < s.n * s.n; k++) {
    if (s.land[k] || s.lake[k]) continue;
    const x = -s.size / 2 + ((k % s.n) + 0.5) * s.cell, z = -s.size / 2 + (Math.floor(k / s.n) + 0.5) * s.cell;
    if (s.elevation[k]! < -100) continue; // deep water: the coarse grid's open sea is about a kilometre out
    assert.ok(sk.elevation(x, z) <= 2, `cell ${k} at (${x}, ${z}) is land, the site says sea`);
  }
  const state = genesis({ seed: 1, agents: 0 }), f = state.field;
  let woods = 0, woodsRoom = 0, treesOver = 0, overRoom = 0, open = 0, openN = 0, shaded = 0, shadedN = 0;
  for (let k = 0; k < s.n * s.n; k++) {
    if (!f.land[k]) { assert.equal(f.cover[k * GUILDS] , 0); continue; }
    for (let g = 0; g < GUILDS; g++) assert.ok(f.cover[k * GUILDS + g]! >= 0 && f.cover[k * GUILDS + g]! <= 1);
    const trees = f.cover[k * GUILDS + BROADLEAF]! + f.cover[k * GUILDS + PINE]!, room = f.room[k * GUILDS + BROADLEAF]! + f.room[k * GUILDS + PINE]!;
    if (room > 0.9) { woods += trees; woodsRoom++; }
    if (room < 0.02) { treesOver += trees; overRoom++; }
    const main = mainCover(f.cover, k);
    if (main === GRASS) { open += f.grazers[k]!; openN++; }
    if (main === BROADLEAF || main === PINE) { shaded += f.grazers[k]!; shadedN++; }
  }
  assert.ok(woods / woodsRoom > 0.6, `woods where they have room: mean cover ${(woods / woodsRoom).toFixed(2)}`);
  assert.ok(treesOver / overRoom < 0.03, `no trees where there is no room: ${(treesOver / overRoom).toFixed(3)}`);
  assert.ok(open / openN > 2 * (shaded / shadedN), `grazers in the open (${(open / openN).toFixed(2)} a ha) more than under trees (${(shaded / shadedN).toFixed(2)})`);
});

/** A small world of good lowland: broadleaf woods along its west edge, grass elsewhere, and `grazers` a hectare to begin with. */
function edgeOfWoods(grazers: number): SimState {
  const n = 24, state = SimState.allocate({ seed: 31, size: n * FIELD_CELL, agents: 0, places: 0, dragons: 0, fieldSide: n, animalSlots: 0, groupSlots: 0, entry: [0, 0] }, false), f: Columns<typeof FIELD> = mutable(state).field;
  const room = new Float32Array(GUILDS);
  capacity(site(1, { temperature: 9, moisture: 0.65, soil: 1, exposure: 0 }), 0, room);
  for (let k = 0; k < n * n; k++) {
    f.land[k] = 1; f.wet[k] = 0.65; f.burnt[k] = -1_000; f.grazers[k] = grazers;
    for (let g = 0; g < GUILDS; g++) f.room[k * GUILDS + g] = room[g]!;
    const west = k % n < 3;
    f.cover[k * GUILDS + BROADLEAF] = west ? 0.9 : 0;
    f.cover[k * GUILDS + GRASS] = west ? 0.1 : 0.9;
  }
  return state;
}

/** Mean broadleaf cover over the columns [i0, i1). */
function woodsIn(state: SimState, i0: number, i1: number): number {
  const n = state.fieldSide;
  let s = 0;
  for (let j = 0; j < n; j++) for (let i = i0; i < i1; i++) s += state.field.cover[(j * n + i) * GUILDS + BROADLEAF]!;
  return s / (n * (i1 - i0));
}

test('woods advance at their edge, and slower where grazers keep the seedlings down from the start', () => {
  const run = (grazers: number): SimState => {
    const s = edgeOfWoods(grazers), stats = emptyFieldStats();
    for (let step = 0; step < 40 * STEPS_A_YEAR; step++) growFields(s, step, yearsAtStep(step), 1 / STEPS_A_YEAR, stats);
    return s;
  };
  const wild = run(0), grazed = run(6);
  const near = woodsIn(wild, 3, 7), far = woodsIn(wild, 16, 24);
  assert.ok(near > 0.25, `forty years on, the woods have grown out from their edge: ${near.toFixed(2)}`);
  assert.ok(near > far + 0.05, `the woods advance from the edge (${near.toFixed(2)}) ahead of the seed from afar (${far.toFixed(2)})`);
  assert.ok(woodsIn(grazed, 3, 7) < 0.6 * near, `grazers hold the woods back: ${woodsIn(grazed, 3, 7).toFixed(2)} against ${near.toFixed(2)}`);
  assert.ok(grazed.field.grazers[12 * 24 + 20]! > 0.5, 'the grazers live on in the open grass');
});

test('history without minds grows the same fields as the commit, and refuses a world with minds', () => {
  // The fields alone (eleven living days of animals cost seconds; living and history with animals: fauna.test.ts).
  const until = 2 * PLANT_STEP + DAY;
  const ticked = genesis({ seed: 1, agents: 0, animals: false });
  new Sim(ticked, new LocalPool(ticked)).runUntil(until);
  const passed = genesis({ seed: 1, agents: 0, animals: false }), stats = emptyStats();
  passTime(passed, until, stats);
  passTime(passed, until, stats);
  assert.equal(passed.field.cover.length, ticked.field.cover.length);
  const a = new Uint32Array(passed.shared.field), b = new Uint32Array(ticked.shared.field);
  assert.ok(a.every((v, i) => v === b[i]), 'the same fields');
  assert.ok(passed.t <= until && passed.t >= until - PLANT_STEP);
  assert.notEqual(stateHash(passed), stateHash(genesis({ seed: 1, agents: 0, animals: false })), 'the fields grew');
  assert.throws(() => passTime(genesis({ seed: 1, agents: 10 }), until, stats), /history without minds/);
});
