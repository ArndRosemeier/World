/** The simulation's invariants: claims, stock, legs, needs, and the commit's rule for a contested place. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACT, CONSUMED, DAY, genesis, GO, HOURS_TO_FULL, Intents, LocalPool, NEEDS, needLevel, NONE, positionAt, Sim, stockAt, TICK, TRAVEL, commit, emptyStats, type SimState,
} from '../src/sim';
import { allocateTable, columns, tableBytes } from '../src/sim/table';

/** A world of people alone (the animals' invariants are fauna.test.ts's), run for `until`. */
function world(seed = 1, agents = 3_000, until = DAY / 2): SimState {
  const state = genesis({ seed, agents, animals: false });
  new Sim(state, new LocalPool(state)).runUntil(until);
  return state;
}

test('every claim belongs to exactly one agent, and no place holds more than it can', () => {
  const s = world();
  const held = new Int32Array(s.placeCount);
  for (let i = 0; i < s.agentCount; i++) if (s.agents.target[i] !== NONE) held[s.agents.target[i]!]!++;
  for (let j = 0; j < s.placeCount; j++) {
    assert.equal(s.places.claims[j], held[j], `place ${j}: claims ${s.places.claims[j]} but ${held[j]} agents hold it`);
    assert.ok(s.places.claims[j]! <= s.places.cap[j]!, `place ${j} over capacity`);
    if (CONSUMED[s.places.kind[j]!]) assert.ok(stockAt(s.places, j, s.t) >= 0, `place ${j}: negative stock`);
  }
});

test('an agent walking to its place ends its leg there, and one at its place stands on it', () => {
  const s = world(2);
  const pos = [0, 0];
  let checked = 0;
  for (let i = 0; i < s.agentCount; i++) {
    const j = s.agents.target[i]!;
    if (j === NONE) continue;
    if (s.agents.mode[i] === TRAVEL) {
      assert.equal(s.agents.x1[i], s.places.x[j]); assert.equal(s.agents.z1[i], s.places.z[j]);
      checked++;
    } else if (s.agents.mode[i] === ACT) {
      positionAt(s.agents, i, s.t, pos);
      assert.ok(Math.hypot(pos[0]! - s.places.x[j]!, pos[1]! - s.places.z[j]!) < 1e-6, `agent ${i} acts away from its place`);
      checked++;
    }
  }
  assert.ok(checked > 100, `too few agents on errands to check (${checked})`);
});

test('nobody thinks later than the tick that was due for them', () => {
  const s = world(2, 1_000, DAY / 8);
  for (let i = 0; i < s.agentCount; i++) assert.ok(s.agents.due[i]! >= s.t - TICK, `agent ${i} overdue: due ${s.agents.due[i]} at ${s.t}`);
});

test('the bands look after themselves: almost nobody is desperate after two days', () => {
  const s = world(1, 3_000, 2 * DAY);
  let desperate = 0;
  for (let i = 0; i < s.agentCount; i++) for (let k = 0; k < NEEDS; k++) if (needLevel(k, s.agents.needAt[i * NEEDS + k]!, s.agents.needRate[i * NEEDS + k]!, s.t) >= 1) desperate++;
  assert.ok(desperate < s.agentCount * 0.05, `${desperate} desperate needs among ${s.agentCount} agents`);
});

test('a need rises in closed form and stops at 1', () => {
  assert.equal(needLevel(0, 0, 1, 0), 0);
  assert.equal(needLevel(0, 0, 1, HOURS_TO_FULL[0]! * 1_800), 0.5);
  assert.equal(needLevel(0, 0, 1, 1e9), 1);
  assert.equal(needLevel(0, 100, 1, 50), 0);
});

test('when two agents want the last room, the commit grants it once and turns the other away', () => {
  const s = genesis({ seed: 2, agents: 50 });
  // A berry patch with one berry left and room for four.
  const j = Array.from({ length: s.placeCount }, (_, k) => k).find((k) => CONSUMED[s.places.kind[k]!])!;
  (s.places.stock as Float64Array)[j] = 1;
  (s.places.regrow as Float32Array)[j] = 0;
  const out = new Intents(Intents.allocate(50, false));
  out.push(3, GO, j, 0, 0);
  out.push(4, GO, j, 0, 0);
  const stats = emptyStats();
  commit(s, [out], stats);
  assert.equal(s.places.claims[j], 1);
  assert.equal(stats.refused, 1);
  const winner = s.agents.target[3] === j ? 3 : 4, loser = 7 - winner;
  assert.equal(s.agents.target[loser], NONE);
  assert.equal(s.agents.refused[loser], j);
  assert.equal(s.agents.mode[winner], TRAVEL);
});

test('a table refuses a buffer of the wrong size, and its columns start on 8-byte boundaries', () => {
  const schema = { a: 'u8', b: 'f64', c: ['u16', 3] } as const;
  assert.equal(tableBytes(schema, 5), 8 + 40 + 32);
  const cols = columns(schema, allocateTable(schema, 5, false), 5);
  assert.equal(cols.b.byteOffset % 8, 0);
  assert.equal(cols.c.length, 15);
  assert.throws(() => columns(schema, new ArrayBuffer(64), 5), /does not hold 5 rows/);
});

test('a shard buffer refuses more intents than it was made for', () => {
  const out = new Intents(Intents.allocate(1, false));
  out.push(0, GO, 1, 0, 0);
  assert.throws(() => out.push(0, GO, 1, 0, 0), /buffer full/);
});
