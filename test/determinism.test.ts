/**
 * Decision 2 (local determinism): the same seed gives the same world on one machine, whatever the number of shards
 * and threads that think it. The hash covers every agent, place and the clock (sim/hash.ts).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nodePool } from '../src/host/node';
import { DAY, genesis, LocalPool, Sim, stateHash, type ThinkPool } from '../src/sim';

const AGENTS = 2_000;

async function run(seed: number, pool: (s: ReturnType<typeof genesis>) => ThinkPool | Promise<ThinkPool>, until = DAY / 2, shared = false): Promise<string> {
  const state = genesis({ seed, agents: AGENTS, shared });
  const p = await pool(state);
  try {
    new Sim(state, p).runUntil(until);
  } finally {
    p.dispose();
  }
  return stateHash(state);
}

test('the same seed gives the same world', async () => {
  const a = await run(7, (s) => new LocalPool(s));
  const b = await run(7, (s) => new LocalPool(s));
  assert.equal(a, b);
});

test('another seed gives another world', async () => {
  assert.notEqual(await run(7, (s) => new LocalPool(s)), await run(8, (s) => new LocalPool(s)));
});

test('the number of shards does not change the world', async () => {
  const one = await run(11, (s) => new LocalPool(s, 1));
  assert.equal(await run(11, (s) => new LocalPool(s, 5)), one);
  assert.equal(await run(11, (s) => new LocalPool(s, 13)), one);
});

test('thinking on worker threads gives the same world as thinking on one thread', async () => {
  const until = DAY / 4;
  const local = await run(3, (s) => new LocalPool(s), until);
  const threaded = await run(3, (s) => nodePool(s, 3), until, true);
  assert.equal(threaded, local);
});

test('a world cut into steps reaches the same state as one run straight through', async () => {
  const state = genesis({ seed: 5, agents: AGENTS });
  const sim = new Sim(state, new LocalPool(state));
  for (let t = 1_000; t <= DAY / 4; t += 1_000) sim.runUntil(t);
  sim.runUntil(DAY / 4);
  const straight = genesis({ seed: 5, agents: AGENTS });
  new Sim(straight, new LocalPool(straight)).runUntil(DAY / 4);
  assert.equal(stateHash(state), stateHash(straight));
});
