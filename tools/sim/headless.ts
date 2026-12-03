/**
 * The headless runner: a world without a window, day by day, with its hash and what it cost.
 *
 *   npm run sim -- --seed 1 --agents 10000 --days 3 --threads 4
 *
 * --threads: shards, each on a thread of its own (1: everything on this thread; at most one per core). The hash must
 * not depend on it (test/determinism.test.ts).
 */
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { nodePool } from '../../src/host/node';
import { DAY, genesis, INTENT_NAMES, LocalPool, NEEDS, NEED_NAMES, Sim, stateHash, type ThinkPool, needLevel } from '../../src/sim';

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    agents: { type: 'string', default: '10000' },
    days: { type: 'string', default: '2' },
    threads: { type: 'string', default: String(Math.min(4, availableParallelism())) },
  },
});
const seed = Number(values.seed), agents = Number(values.agents), days = Number(values.days), threads = Number(values.threads);
for (const [k, v] of Object.entries({ seed, agents, days, threads })) if (!Number.isInteger(v) || v < 0) throw new Error(`--${k} must be a whole number >= 0, got ${String(v)}`);
if (threads < 1) throw new Error('--threads must be at least 1');

const t0 = performance.now();
const state = genesis({ seed, agents, shared: threads > 1 });
const pool: ThinkPool = threads > 1 ? await nodePool(state, threads) : new LocalPool(state, 1);
const sim = new Sim(state, pool);
console.log(`seed ${seed} · ${agents} agents · ${state.placeCount} places · ${threads > 1 ? `${threads} threads` : 'one thread'} · ready in ${(performance.now() - t0).toFixed(0)} ms`);

try {
  for (let d = 1; d <= days; d++) {
    const before = { ...sim.stats, byKind: [...sim.stats.byKind] };
    const w0 = performance.now();
    sim.runUntil(d * DAY);
    const wall = performance.now() - w0;
    const s = sim.stats, n = s.intents - before.intents;
    const kinds = INTENT_NAMES.map((name, k) => (k ? `${name} ${s.byKind[k]! - before.byKind[k]!}` : '')).filter(Boolean).join(', ');
    // Mean need levels and how many agents are desperate (a need at 1).
    const mean = new Array(NEEDS).fill(0);
    const desperate = new Array(NEEDS).fill(0);
    for (let i = 0; i < agents; i++) {
      for (let k = 0; k < NEEDS; k++) {
        const l = needLevel(k, state.agents.needAt[i * NEEDS + k]!, state.agents.needRate[i * NEEDS + k]!, state.t);
        mean[k] += l / agents;
        if (l >= 1) desperate[k]++;
      }
    }
    console.log(
      `day ${d}  hash ${stateHash(state)}  ${(wall / 1000).toFixed(2)} s wall (${(DAY / 86_400 / (wall / 1000)).toFixed(2)} days/s)` +
        `  think ${(s.thinkMs - before.thinkMs).toFixed(0)} ms, commit ${(s.commitMs - before.commitMs).toFixed(0)} ms` +
        `  intents ${n} (${(n / agents).toFixed(1)}/agent: ${kinds}), refused ${s.refused - before.refused}` +
        `  needs (mean, at 1): ${NEED_NAMES.map((name, k) => `${name} ${mean[k].toFixed(2)} ${desperate[k]}`).join(', ')}`,
    );
  }
} finally {
  pool.dispose();
}
