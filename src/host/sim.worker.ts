/**
 * The simulation worker: makes the world, starts the thinker threads, then runs ticks up to the view's target and
 * sleeps when it is there. Never returns to its event loop once running (it blocks on Atomics), so it reports through
 * the link; an error ends the loop and is posted to the view.
 */
import { dragonStorm } from '../sim/events';
import { genesis, MAP_SIZE } from '../sim/genesis';
import { LocalPool, type ThinkPool } from '../sim/pool';
import { Sim } from '../sim/sim';
import { HOUR } from '../sim/time';
import { Link, type WorldFailed, type WorldReady, type WorldRequest } from './link';
import { webPool } from './web';

/** How long one run of ticks may hold the thread before it looks at the target again, ms. */
const SLICE_MS = 8;

const fail = (e: unknown): void => {
  const msg: WorldFailed = { type: 'error', message: e instanceof Error ? e.stack ?? e.message : String(e) };
  self.postMessage(msg);
};

self.addEventListener('message', async (e: MessageEvent<WorldRequest>) => {
  let pool: ThinkPool | undefined;
  try {
    const req = e.data;
    const dragons = req.storm === undefined ? [] : dragonStorm(MAP_SIZE, req.storm * HOUR);
    const state = genesis({ seed: req.seed, agents: req.agents, shared: true, dragons });
    pool = req.shards > 1 ? await webPool(state, req.shards) : new LocalPool(state, 1);
    const control = Link.newControl(), link = new Link(control);
    const sim = new Sim(state, pool, link);
    const ready: WorldReady = { type: 'ready', shared: state.shared, control };
    self.postMessage(ready);
    // The run never ends; once it reaches the target it sleeps until the view moves it.
    for (;;) {
      const target = link.target;
      if (state.t >= target) { link.sleep(50); continue; }
      const until = performance.now() + SLICE_MS;
      while (state.t < target && performance.now() < until) sim.step();
      const s = sim.stats;
      link.report(state.t, s.thinkMs, s.commitMs, s.ticks, s.intents);
    }
  } catch (err) {
    pool?.dispose();
    fail(err);
  }
}, { once: true });
