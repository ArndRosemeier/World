/**
 * The 2D map's painter (src/map/paint.ts): the land's cover in its colours and the seasons'.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIELD_CELL, type Site } from '../src/land';
import { cropAt, paintMap } from '../src/map/paint';
import { BROADLEAF, FIELD, GRASS, GUILDS, mutable, SimState, YEAR, YEAR_START } from '../src/sim';
import type { Columns } from '../src/sim/table';

/** A row of cells, west to east: deep sea, a lake, woods, grass, grass burnt this year. */
const SEA = 0, LAKE = 1, WOODS = 2, MEADOW = 3, BURNT = 4, n = 5;

function row(): { site: Site; state: SimState } {
  const N = n * n, fill = (v: number): Float32Array => new Float32Array(N).fill(v);
  const site: Site = {
    n, cell: FIELD_CELL, size: n * FIELD_CELL, elevation: Float32Array.from({ length: N }, (_, k) => (k % n === SEA ? -500 : 40)),
    temperature: fill(9), moisture: fill(0.6), soil: fill(1), exposure: fill(0), coast: fill(1_000), water: fill(Infinity),
    land: Uint8Array.from({ length: N }, (_, k) => (k % n > LAKE ? 1 : 0)), lake: Uint8Array.from({ length: N }, (_, k) => (k % n === LAKE ? 1 : 0)),
  };
  const state = SimState.allocate({ seed: 1, size: site.size, agents: 0, places: 0, dragons: 0, fieldSide: n, animalSlots: 0, groupSlots: 0, entry: [0, 0] }, false), f: Columns<typeof FIELD> = mutable(state).field;
  for (let k = 0; k < N; k++) {
    const i = k % n;
    f.land[k] = site.land[k]!; f.burnt[k] = i === BURNT ? 0.3 : -1_000;
    if (i === WOODS) f.cover[k * GUILDS + BROADLEAF] = 0.95;
    if (i >= MEADOW) { f.cover[k * GUILDS + GRASS] = 0.95; f.grazers[k] = i === BURNT ? 0 : 6; }
  }
  return { site, state };
}

/** The colour painted at the middle of cell i of the middle row. */
function at(img: { width: number; data: Uint8ClampedArray }, i: number): [number, number, number] {
  const p = (2 * img.width + i) * 4;
  return [img.data[p]!, img.data[p + 1]!, img.data[p + 2]!];
}

test('the map paints the sea blue, woods dark green, meadows lighter, a fresh burn dark, and woods turn in autumn', () => {
  const { site, state } = row(), summer = (0.55 - YEAR_START) * YEAR, autumn = (0.75 - YEAR_START) * YEAR;
  const img = paintMap(state.field, site, { scale: 1, t: summer });
  assert.equal(img.width, n);
  const sea = at(img, SEA), lake = at(img, LAKE), woods = at(img, WOODS), meadow = at(img, MEADOW), burnt = at(img, BURNT);
  const light = (c: number[]): number => c[0]! + c[1]! + c[2]!;
  assert.ok(sea[2] > sea[0] && lake[2] > lake[0], `water is blue: sea ${sea}, lake ${lake}`);
  assert.ok(woods[1] > woods[0] && woods[1] > woods[2], `woods are green: ${woods}`);
  assert.ok(light(meadow) > light(woods), `a meadow is lighter than the woods: ${meadow} against ${woods}`);
  assert.ok(light(burnt) < 0.6 * light(meadow), `a fresh burn is dark: ${burnt} against ${meadow}`);
  const turned = at(paintMap(state.field, site, { scale: 1, t: autumn }), WOODS);
  assert.ok(turned[0] - turned[1] > woods[0] - woods[1] + 20, `broadleaf woods turn in autumn: ${turned} from ${woods}`);
  const grazed = paintMap(state.field, site, { scale: 1, t: summer, layer: 'grazers' });
  assert.ok(at(grazed, MEADOW)[0] > meadow[0] + 40, `the grazers' layer tints where they live: ${at(grazed, MEADOW)} from ${meadow}`);
  assert.deepEqual(at(grazed, WOODS), woods, 'and leaves the rest as it was');
});

test('map: the fields bear what the time of year has them bear', () => {
  const winter = cropAt(0.05), shoots = cropAt(0.27), ripe = cropAt(0.62), stubble = cropAt(0.7), ploughed = cropAt(0.9);
  assert.equal(winter.stand, 0, 'ploughed over winter');
  assert.equal(winter.height, 0);
  assert.ok(shoots.stand > 0 && shoots.stand < 1 && shoots.height < 0.3, `sprouting: ${shoots.stand.toFixed(2)} of the ground, ${shoots.height.toFixed(2)} m`);
  assert.ok(ripe.stand === 1 && ripe.height > 0.9 && ripe.colour[0] > ripe.colour[1] && ripe.colour[1] > ripe.colour[2], 'tall and gold by the harvest');
  assert.ok(stubble.stand === 1 && stubble.height < 0.2, 'stubble after the harvest');
  assert.equal(ploughed.stand, 0, 'ploughed again before the winter');
  assert.deepEqual([...ploughed.far], [...winter.far], 'ploughed soil from afar, autumn and winter alike');
});
