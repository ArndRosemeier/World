/**
 * The minds' layers on their clocks: the wake column, plan, social news, reflection, and the dragon storm with the
 * deliberation queue that spreads its burst of replanning over game time.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DAY, DELIBERATION_UNITS, dragonStorm, genesis, HOUR, INBOX, LocalPool, MAP_SIZE, MEMORIES, NONE, ownMind, PLAN_UNITS,
  REFLECT_UNITS, RELATIONS, Sim, TELL, TICK, TRAVEL, type SimState,
} from '../src/sim';
import { MEM_TOLD, remember } from '../src/sim/mind/memory';
import { KEEP_MEMORIES, Reflector } from '../src/sim/mind/reflect';

function run(seed: number, agents: number, until: number): { state: SimState; sim: Sim } {
  const state = genesis({ seed, agents });
  const sim = new Sim(state, new LocalPool(state, 3));
  sim.runUntil(until);
  return { state, sim };
}

test("every agent's wake is the earliest of its clocks, tick after tick", () => {
  const state = genesis({ seed: 21, agents: 1_500 });
  const sim = new Sim(state, new LocalPool(state, 3));
  const a = state.agents, m = state.minds;
  for (let k = 1; k <= 4; k++) {
    sim.runUntil((k * DAY) / 16);
    for (let i = 0; i < state.agentCount; i++) {
      const earliest = Math.min(a.due[i]!, m.nextSocial[i]!, m.nextPlan[i]!, m.nextReflect[i]!);
      assert.equal(m.wake[i], earliest, `agent ${i}: wake ${m.wake[i]} but its earliest clock is ${earliest}`);
    }
  }
});

test('a day of minds: plans about four times, news told and heard, everything within its caps', () => {
  const { state, sim } = run(22, 2_000, DAY);
  const m = state.minds, n = state.agentCount;
  let plans = 0, planned = 0, heard = 0, told = 0;
  for (let i = 0; i < n; i++) {
    plans += m.plans[i]!;
    if (m.planPlace[i * 3] !== NONE) planned++;
    for (let k = 0; k < 3; k++) if (m.heard[i * 3 + k] !== NONE) heard++;
    for (let q = 0; q < m.memCount[i]!; q++) if (m.memKind[i * MEMORIES + q] === MEM_TOLD) told++;
    assert.ok(m.relCount[i]! <= RELATIONS && m.memCount[i]! <= MEMORIES && m.inCount[i]! <= INBOX, `agent ${i} over a cap`);
  }
  assert.ok(plans / n > 3 && plans / n < 5.5, `${(plans / n).toFixed(2)} plans an agent a day`);
  assert.ok(planned > n * 0.95, `only ${planned} of ${n} agents have a plan`);
  assert.ok(sim.stats.byKind[TELL]! > n, `only ${sim.stats.byKind[TELL]} pieces of news told`);
  assert.ok(heard > n * 0.1 && told > n * 0.1, `news did not arrive: ${heard} places heard of, ${told} memories of being told`);
});

test('a reflection keeps the most telling memories, oldest first, and drops faded relations', () => {
  const state = genesis({ seed: 23, agents: 100 });
  const m = ownMind(state), i = 7;
  // Fill the ring: salience rises with the index, so the newest are the most telling.
  for (let q = 0; q < MEMORIES; q++) remember(m, i, 1, q, q * 60, q / MEMORIES);
  const relations = m.relCount[i]!;
  assert.ok(relations > 0, 'the agent starts with friends in its band');
  new Reflector(state).reflect(i, 30 * DAY); // a month later: every relation has faded by a week's worth
  assert.equal(m.memCount[i], KEEP_MEMORIES);
  for (let q = 0; q < KEEP_MEMORIES; q++) {
    assert.equal(m.memPlace[i * MEMORIES + q], MEMORIES - KEEP_MEMORIES + q, `memory ${q} is not the expected one`);
  }
  for (let q = KEEP_MEMORIES; q < MEMORIES; q++) assert.equal(m.memKind[i * MEMORIES + q], 0, `slot ${q} not cleared`);
  assert.equal(m.memHead[i], KEEP_MEMORIES);
  for (let r = 0; r < m.relCount[i]!; r++) assert.ok(m.relAffinity[i * RELATIONS + r]! > 0.01, 'a faded relation was kept');
  assert.ok(m.nextReflect[i]! > 30 * DAY + 6 * DAY, 'the next reflection is not about a week away');
});

test('the dragon storm: those under it run, and their replanning waits its turn within the slots', () => {
  const storm = HOUR;
  const state = genesis({ seed: 24, agents: 2_000, dragons: dragonStorm(MAP_SIZE, storm) });
  const sim = new Sim(state, new LocalPool(state, 2));
  const roar = storm + 3 * HOUR;
  sim.runUntil(roar - TICK);
  const m = state.minds, a = state.agents;
  const frightenedBefore = sim.stats.frightened;
  assert.ok(frightenedBefore > state.agentCount * 0.1, `the three passes frightened only ${frightenedBefore}`);
  // The roar and the burst after it, tick by tick: the granted slots never cost more than there are.
  let backlog = 0;
  while (state.t < roar + HOUR) {
    sim.step();
    let units = 0;
    for (let g = 0; g < state.clock.grantCount[0]!; g++) {
      const i = state.clock.grants[g]!;
      units += m.nextReflect[i]! < state.t + TICK ? REFLECT_UNITS : PLAN_UNITS;
    }
    assert.ok(units <= DELIBERATION_UNITS, `${units} deliberation units granted in one tick`);
    if (state.t === roar + 3 * TICK) {
      // Those the roar frightened are running away from it.
      let scared = 0, running = 0;
      for (let i = 0; i < state.agentCount; i++) {
        if (m.alarm[i]! < roar - TICK) continue;
        scared++;
        const ax = m.alarmX[i]!, az = m.alarmZ[i]!;
        const away = Math.hypot(a.x1[i]! - ax, a.z1[i]! - az) > Math.hypot(a.x0[i]! - ax, a.z0[i]! - az);
        if (a.mode[i] === TRAVEL && away) running++;
      }
      // The roar reaches 4 km round the middle: some 50 km² of the peninsula's 230 km² of land.
      assert.ok(scared > state.agentCount * 0.15, `the roar frightened only ${scared}`);
      assert.ok(running > scared * 0.9, `only ${running} of ${scared} frightened agents run away`);
    }
    backlog = Math.max(backlog, sim.stats.maxWaiting);
  }
  assert.ok(backlog > DELIBERATION_UNITS, `no burst: the backlog never passed ${backlog}`);
  // First come, first served: nobody waited much longer than the burst takes to drain.
  const drain = Math.ceil(backlog / DELIBERATION_UNITS) * TICK;
  assert.ok(sim.stats.longestWait <= drain + 4 * TICK, `a mind waited ${sim.stats.longestWait} s; the burst drains in ${drain} s`);
  // After the storm every request was served.
  for (let i = 0; i < state.agentCount; i++) assert.ok(m.askedAt[i]! < 0 || m.askedAt[i]! > roar + HOUR - 2 * TICK, `agent ${i} still waits since ${m.askedAt[i]}`);
});
