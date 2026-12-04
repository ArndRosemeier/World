/**
 * Decision 2 (local determinism): the same seed gives the same world on one machine, whatever the number of shards
 * and threads that think it. The hash covers every agent, place, mind, the clock, the living fields and the animals
 * (sim/hash.ts); the animals think in the shards too (beasts.ts).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { nodePool } from '../src/host/node';
import { DAY, dragonStorm, genesis, HOUR, LAYERS, LocalPool, MAP_SIZE, PLANT_STEP, Sim, stateHash, type ThinkPool } from '../src/sim';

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
  const a = await run(7, (s) => new LocalPool(s), DAY / 4);
  const b = await run(7, (s) => new LocalPool(s), DAY / 4);
  assert.equal(a, b);
});

test('another seed gives another world', async () => {
  assert.notEqual(await run(7, (s) => new LocalPool(s), DAY / 4), await run(8, (s) => new LocalPool(s), DAY / 4));
});

test('the number of shards does not change the world', async () => {
  const one = await run(8, (s) => new LocalPool(s, 1));
  assert.equal(await run(8, (s) => new LocalPool(s, 5)), one);
  assert.equal(await run(8, (s) => new LocalPool(s, 13)), one);
});

test('thinking on worker threads gives the same world as thinking on one thread', async () => {
  const until = DAY / 4;
  const local = await run(7, (s) => new LocalPool(s), until);
  const threaded = await run(7, (s) => nodePool(s, 3), until, true);
  assert.equal(threaded, local);
});

test('a thinker thread thinks a tick once, even when its wake-up comes late', async () => {
  // The main thread can be paused between moving the tick on and waking the threads (a loaded machine). A thread that
  // already thought that tick and went to sleep then gets the late wake-up; it must sleep on, not think the tick
  // again: a second think once counted as another thread's, and the commit took that thread's intents from the tick
  // before (World PR 20). Here the late wake-up is sent by hand, between ticks, and the threads' layer counts show
  // whether anyone thought.
  const state = genesis({ seed: 7, agents: AGENTS, shared: true });
  const pool = await nodePool(state, 3);
  try {
    pool.think();
    const before = Array.from(pool.layerStats().subarray(0, LAYERS.length));
    assert.ok(before.some((n) => n > 0), 'the first tick has thinkers');
    await sleep(200); // the threads spin a few tens of microseconds, then sleep on the epoch
    pool.lateWakeForTests();
    await sleep(200);
    assert.deepEqual(Array.from(pool.layerStats().subarray(0, LAYERS.length)), before, 'no thread thought again');
  } finally {
    pool.dispose();
  }
});

test('a world cut into steps reaches the same state as one run straight through', async () => {
  const state = genesis({ seed: 8, agents: AGENTS });
  const sim = new Sim(state, new LocalPool(state));
  for (let t = 1_000; t <= DAY / 4; t += 1_000) sim.runUntil(t);
  sim.runUntil(DAY / 4);
  const straight = genesis({ seed: 8, agents: AGENTS });
  new Sim(straight, new LocalPool(straight)).runUntil(DAY / 4);
  assert.equal(stateHash(state), stateHash(straight));
});

test('a dragon storm thinks the same on any number of shards', () => {
  const hashes = [1, 7].map((shards) => {
    const state = genesis({ seed: 7, agents: AGENTS, dragons: dragonStorm(MAP_SIZE, HOUR / 2) });
    new Sim(state, new LocalPool(state, shards)).runUntil(4 * HOUR);
    return stateHash(state);
  });
  assert.equal(hashes[1], hashes[0]);
});

test('the fields grow in the commit, the same on any number of shards', () => {
  // Without animals: five living days of them cost seconds, and their days in the commit are fauna.test.ts's.
  const run = (shards: number): string => {
    const state = genesis({ seed: 8, agents: 100, animals: false });
    new Sim(state, new LocalPool(state, shards)).runUntil(PLANT_STEP + HOUR);
    return stateHash(state);
  };
  const cover = Array.from(genesis({ seed: 8, agents: 100, animals: false }).field.cover);
  const one = run(1);
  assert.equal(run(5), one);
  const after = genesis({ seed: 8, agents: 100, animals: false });
  new Sim(after, new LocalPool(after)).runUntil(PLANT_STEP + HOUR);
  assert.ok(cover.some((v, i) => v !== after.field.cover[i]), 'the fields grew at their step');
});
