/**
 * The simulation worker: makes the world, starts the thinker threads, then runs ticks up to the view's target and
 * sleeps when it is there. Never returns to its event loop once running (it blocks on Atomics), so it reports through
 * the link; an error ends the loop and is posted to the view.
 *
 * A world without minds (no agents, no dragons) lives tick by tick while the view shows it slowly (its animals'
 * bodies thinking), and runs as history when it is shown fast or must catch up: day by day (`passTime`, the same
 * fields and animals as the ticks), so it runs years in seconds for the 2D map (host/link.ts `LIVING_UP_TO`).
 */
import { riversOf } from '../land/site';
import { worldLand } from '../land/world';
import { emptyStats, passTime } from '../sim/commit';
import { dragonStorm } from '../sim/events';
import { genesis, MAP_SIZE } from '../sim/genesis';
import { LocalPool, type ThinkPool } from '../sim/pool';
import { Sim } from '../sim/sim';
import type { SimState } from '../sim/state';
import { DAY, HOUR } from '../sim/time';
import { Link, type WorldFailed, type WorldReady, type WorldRequest } from './link';
import { webPool } from './web';

/** How long one run of ticks may hold the thread before it looks at the target again, ms. */
const SLICE_MS = 8;

const fail = (e: unknown): void => {
  const msg: WorldFailed = { type: 'error', message: e instanceof Error ? e.stack ?? e.message : String(e) };
  self.postMessage(msg);
};

/** Runs a world with minds: tick by tick up to the view's target. Never returns. */
function runTicks(state: SimState, sim: Sim, link: Link): never {
  for (;;) {
    const target = link.target;
    if (state.t >= target) { link.sleep(50); continue; }
    const until = performance.now() + SLICE_MS;
    while (state.t < target && performance.now() < until) sim.step();
    const s = sim.stats;
    link.report(state.t, s.thinkMs, s.commitMs, s.ticks, s.intents);
  }
}

/**
 * Runs a world without minds. Living while the view is slow and near (`Link.living`, within a day of the target):
 * tick by tick, as a world with minds. Else history, day by day: between day starts the fields and the animals' lives
 * stand still and the bodies follow their groups' legs for the day, so the state stands for every time up to the next
 * day's start, and the target is reached as soon as no day starts before it. Never returns.
 */
function runWithoutMinds(state: SimState, sim: Sim, link: Link): never {
  const stats = emptyStats();
  let reached = state.t, ms = 0, days = 0;
  for (;;) {
    const target = link.target;
    if (reached >= target) { link.sleep(50); continue; }
    const until = performance.now() + SLICE_MS;
    if (link.living && target - state.t <= DAY) {
      while (state.t < target && performance.now() < until) sim.step();
      // Never back: after history the ticks start at the day's start, behind what was shown (the bodies stand on their
      // legs meanwhile, closed form; the catching up takes under a second).
      reached = Math.max(reached, state.t);
      const s = sim.stats;
      link.report(reached, s.thinkMs, s.commitMs, s.ticks, s.intents);
      continue;
    }
    while (reached < target && performance.now() < until) {
      const next = (Math.floor(state.t / DAY) + 1) * DAY;
      if (next > target) { reached = target; break; }
      const t0 = performance.now();
      link.beginCommit();
      passTime(state, next, stats);
      link.endCommit();
      ms += performance.now() - t0; days++;
      reached = next;
    }
    link.report(reached, 0, ms, days, 0, false);
  }
}

self.addEventListener('message', async (e: MessageEvent<WorldRequest>) => {
  let pool: ThinkPool | undefined;
  try {
    const req = e.data;
    const dragons = req.storm === undefined ? [] : dragonStorm(MAP_SIZE, req.storm * HOUR);
    const state = genesis({ seed: req.seed, agents: req.agents, shared: true, dragons });
    const minds = state.agentCount > 0 || state.dragonCount > 0;
    pool = req.shards > 1 ? await webPool(state, req.shards) : new LocalPool(state, 1);
    const control = Link.newControl(), link = new Link(control);
    const land = req.map ? worldLand(req.seed >>> 0, MAP_SIZE) : undefined;
    const ready: WorldReady = { type: 'ready', shared: state.shared, control, ...(land ? { map: { site: land.site, rivers: riversOf(land) } } : {}) };
    self.postMessage(ready);
    // The run never ends; once it reaches the target it sleeps until the view moves it.
    if (minds) runTicks(state, new Sim(state, pool, link), link);
    else runWithoutMinds(state, new Sim(state, pool, link), link);
  } catch (err) {
    pool?.dispose();
    fail(err);
  }
}, { once: true });
