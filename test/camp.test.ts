/**
 * A camp's ground (src/sim/camp.ts): its clearing grows with the trees its people fell, and takes its share of the
 * field cells round it.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clearedShares, clearingRadius, EMPTY, PEOPLES, SimState, SITE, TREE_AREA } from '../src/sim';
import { allocateTable, columns } from '../src/sim/table';

/** Site columns with one site of people `p` at (x, z). */
function oneSite(p: number, x: number, z: number, huts: number, felled: number): SimState['sites'] {
  const S = columns(SITE, allocateTable(SITE, 4, false), 4);
  S.people.fill(EMPTY);
  S.people[0] = p; S.x[0] = x; S.z[0] = z; S.huts[0] = huts; S.felled[0] = felled;
  return S as unknown as SimState['sites'];
}
const people = (key: string): number => PEOPLES.findIndex((pe) => pe.key === key);

test('camp: the clearing grows by the wood felled, beyond the ring of huts; the elves fell none', () => {
  const human = people('human'), elf = people('elf');
  const bare = clearingRadius(oneSite(human, 0, 0, 4, 0), 0), felled = clearingRadius(oneSite(human, 0, 0, 4, 200), 0);
  assert.ok(bare > 10 && bare < 40, `a camp of four huts clears ${bare} m`);
  assert.ok(Math.abs(Math.PI * (felled * felled - bare * bare) - 200 * TREE_AREA) < 1, 'each tree felled clears its share');
  assert.equal(clearingRadius(oneSite(elf, 0, 0, 4, 200), 0), 0);
});

test('camp: the cells a clearing reaches share its area', () => {
  const n = 10, cell = 100, size = n * cell, out = new Float32Array(n * n);
  const S = oneSite(people('human'), 37, -112, 6, 400), R = clearingRadius(S, 0);
  clearedShares(S, n, cell, size, out);
  const area = out.reduce((a, b) => a + b, 0) * cell * cell;
  assert.ok(Math.abs(area / (Math.PI * R * R) - 1) < 0.03, `${area.toFixed(0)} m² shared for a clearing of ${(Math.PI * R * R).toFixed(0)}`);
  assert.ok(out.every((v) => v >= 0 && v <= 1));
});
