/**
 * The headless runner: a world without a window, day by day, with its hash and what it cost.
 *
 *   npm run sim -- --seed 1 --agents 10000 --days 3 --threads 4
 *   npm run testbed            (the M0 cognition testbed: a dragon storm on day 2, budgets checked)
 *
 * --threads: shards, each on a thread of its own (1: everything on this thread; at most one per core). The hash must
 *   not depend on it (test/determinism.test.ts).
 * --storm H: a dragon storm (events.ts `dragonStorm`) starting H game hours in.
 * --burn F: each thought burns F times its layer's budget extra (think.ts LAYER_BUDGET_US), standing in for the
 *   full minds to come. Time only: the hashes stay the same.
 * --check: exit non-zero when a budget is broken (per-thought cost per layer, wall per game day, slowest tick,
 *   longest wait for a deliberation slot).
 */
import { availableParallelism } from 'node:os';
import { parseArgs } from 'node:util';
import { nodePool } from '../../src/host/node';
import {
  DAY, dragonStorm, genesis, HOUR, INTENT_NAMES, L_REFLEX, LAYER_BUDGET_US, LAYERS, LocalPool, MAP_SIZE, NEEDS, NEED_NAMES,
  needLevel, positionAt, Reflexes, Sim, stateHash, type SimState, type ThinkPool,
} from '../../src/sim';

/** The testbed's limits besides the per-layer budgets (docs/DESIGN.md: full minds up to a game day per 10–15 s). */
const DAY_WALL_S = 15;
const WORST_TICK_MS = 250;
const LONGEST_WAIT_S = 30 * 60;
/** Agents the reflex is measured on: a crowd close to the eye. */
const REFLEX_CROWD = 2_000;

const { values } = parseArgs({
  options: {
    seed: { type: 'string', default: '1' },
    agents: { type: 'string', default: '10000' },
    days: { type: 'string', default: '2' },
    threads: { type: 'string', default: String(Math.min(4, availableParallelism())) },
    storm: { type: 'string' },
    burn: { type: 'string', default: '0' },
    check: { type: 'boolean', default: false },
  },
});
const seed = Number(values.seed), agents = Number(values.agents), days = Number(values.days), threads = Number(values.threads);
for (const [k, v] of Object.entries({ seed, agents, days, threads })) if (!Number.isInteger(v) || v < 0) throw new Error(`--${k} must be a whole number >= 0, got ${String(v)}`);
if (threads < 1) throw new Error('--threads must be at least 1');
const storm = values.storm === undefined ? undefined : Number(values.storm);
if (storm !== undefined && !(storm >= 0)) throw new Error(`--storm must be game hours >= 0, got ${values.storm}`);
const burn = Number(values.burn);
if (!(burn >= 0)) throw new Error(`--burn must be a number >= 0, got ${values.burn}`);

const t0 = performance.now();
const state = genesis({ seed, agents, shared: threads > 1, dragons: storm === undefined ? [] : dragonStorm(MAP_SIZE, storm * HOUR) });
const options = { burnUs: LAYER_BUDGET_US.map((b) => b * burn) };
const pool: ThinkPool = threads > 1 ? await nodePool(state, threads, options) : new LocalPool(state, 1, options);
const sim = new Sim(state, pool);
console.log(
  `seed ${seed} · ${agents} agents · ${state.placeCount} places · ${threads > 1 ? `${threads} threads` : 'one thread'}` +
    `${storm === undefined ? '' : ` · dragon storm at hour ${storm}`}${burn ? ` · burning ${burn}x the budgets` : ''} · ready in ${(performance.now() - t0).toFixed(0)} ms`,
);

const broken: string[] = [];
try {
  for (let d = 1; d <= days; d++) {
    const before = { ...sim.stats, byKind: [...sim.stats.byKind] };
    sim.stats.worstTickMs = 0;
    sim.stats.longestWait = 0;
    const layers0 = pool.layerStats();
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
        `  think ${(s.thinkMs - before.thinkMs).toFixed(0)} ms, commit ${(s.commitMs - before.commitMs).toFixed(0)} ms, slowest tick ${s.worstTickMs.toFixed(1)} ms` +
        `  intents ${n} (${(n / agents).toFixed(1)}/agent: ${kinds}), refused ${s.refused - before.refused}` +
        `  needs (mean, at 1): ${NEED_NAMES.map((name, k) => `${name} ${mean[k].toFixed(2)} ${desperate[k]}`).join(', ')}`,
    );
    const layers = pool.layerStats(), L = LAYERS.length;
    const costs: string[] = [];
    for (let k = 0; k < L; k++) {
      if (k === L_REFLEX) continue;
      const calls = layers[k]! - layers0[k]!, ms = layers[L + k]! - layers0[L + k]!;
      if (!calls) continue;
      const us = (ms * 1000) / calls;
      costs.push(`${LAYERS[k]} ${(calls / agents).toFixed(1)}/agent ${us.toFixed(1)} µs`);
      if (us > LAYER_BUDGET_US[k]! * (1 + burn)) broken.push(`day ${d}: ${LAYERS[k]} ${us.toFixed(1)} µs a thought, budget ${LAYER_BUDGET_US[k]! * (1 + burn)} µs`);
    }
    const reflexUs = reflexCost(state);
    costs.unshift(`reflex ${reflexUs.toFixed(2)} µs (${REFLEX_CROWD} near the eye)`);
    if (reflexUs > LAYER_BUDGET_US[L_REFLEX]!) broken.push(`day ${d}: reflex ${reflexUs.toFixed(2)} µs an agent, budget ${LAYER_BUDGET_US[L_REFLEX]} µs`);
    console.log(
      `       ${costs.join(' · ')}  ·  deliberation: granted ${s.granted - before.granted}, backlog up to ${s.maxWaiting}, longest wait ${s.longestWait.toFixed(0)} s` +
        `  ·  frightened ${s.frightened - before.frightened}`,
    );
    if (wall / 1000 > DAY_WALL_S) broken.push(`day ${d}: ${(wall / 1000).toFixed(1)} s for the game day, budget ${DAY_WALL_S} s`);
    if (s.worstTickMs > WORST_TICK_MS) broken.push(`day ${d}: slowest tick ${s.worstTickMs.toFixed(0)} ms, budget ${WORST_TICK_MS} ms`);
    if (s.longestWait > LONGEST_WAIT_S) broken.push(`day ${d}: a mind waited ${s.longestWait.toFixed(0)} s to deliberate, budget ${LONGEST_WAIT_S} s`);
  }
  if (storm !== undefined && storm * HOUR < days * DAY && sim.stats.frightened < agents * 0.05) {
    broken.push(`the dragon storm frightened only ${sim.stats.frightened} agents (expected at least 5%)`);
  }
} finally {
  pool.dispose();
}
if (values.check) {
  if (broken.length) {
    console.error(`testbed: ${broken.length} budget(s) broken:\n  ${broken.join('\n  ')}`);
    process.exitCode = 1;
  } else console.log('testbed: every budget held');
}

/**
 * Layer 1's cost: the reflex for the REFLEX_CROWD agents nearest the most crowded place (what a close eye sees),
 * microseconds an agent a frame.
 */
function reflexCost(state: SimState): number {
  const n = Math.min(REFLEX_CROWD, state.agentCount);
  if (n === 0) return 0;
  const p = state.places, a = state.agents;
  let busiest = 0;
  for (let j = 1; j < state.placeCount; j++) if (p.claims[j]! > p.claims[busiest]!) busiest = j;
  const all = new Float64Array(state.agentCount * 2), q = [0, 0];
  for (let i = 0; i < state.agentCount; i++) { positionAt(a, i, state.t, q); all[i * 2] = q[0]!; all[i * 2 + 1] = q[1]!; }
  const d2 = (i: number): number => (all[i * 2]! - p.x[busiest]!) ** 2 + (all[i * 2 + 1]! - p.z[busiest]!) ** 2;
  const near = Array.from({ length: state.agentCount }, (_, i) => i).sort((x, y) => d2(x) - d2(y) || x - y).slice(0, n);
  const pos = new Float32Array(n * 2), vel = new Float32Array(n * 2), offset = new Float32Array(n * 2), heading = new Float32Array(n);
  near.forEach((i, c) => {
    pos[c * 2] = all[i * 2]!; pos[c * 2 + 1] = all[i * 2 + 1]!;
    const dt = a.t1[i]! - a.t0[i]!;
    if (dt > 0) { vel[c * 2] = (a.x1[i]! - a.x0[i]!) / dt; vel[c * 2 + 1] = (a.z1[i]! - a.z0[i]!) / dt; }
  });
  const reflexes = new Reflexes(), frames = 30;
  reflexes.step(n, pos, vel, offset, heading); // warm
  const w0 = performance.now();
  for (let f = 0; f < frames; f++) reflexes.step(n, pos, vel, offset, heading);
  return ((performance.now() - w0) * 1000) / (frames * n);
}
