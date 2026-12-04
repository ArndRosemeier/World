/**
 * The simulation's threads in the browser. The view starts one simulation worker (`startWorld`); that worker thinks
 * shard 0 and runs the commit, and starts a Web Worker for each other shard (`webPool`). The browser's main thread
 * never blocks: only workers may Atomics.wait.
 */
import { ThreadPool, type ThreadHandle } from '../sim/pool';
import { SimState } from '../sim/state';
import { Link, type MapGround, type WorldFailed, type WorldReady, type WorldRequest } from './link';

function webThread(): ThreadHandle {
  const w = new Worker(new URL('./thinker.web.ts', import.meta.url), { type: 'module', name: 'thinker' });
  let settled = false;
  const ready = new Promise<void>((resolve, reject) => {
    w.addEventListener('message', (e) => { settled = true; if (e.data === 'ready') resolve(); else reject(new Error(`thinker: unexpected first message ${String(e.data)}`)); }, { once: true });
    w.addEventListener('error', (e) => { if (!settled) reject(new Error(`thinker failed to start: ${e.message}`)); }, { once: true });
  });
  return { post: (msg) => w.postMessage(msg), ready: () => ready, terminate: () => w.terminate() };
}

/** A pool of `n` shards: one on the calling worker, the others on Web Workers. */
export function webPool(state: SimState, n: number): Promise<ThreadPool> {
  return ThreadPool.start(state, n, webThread);
}

/** The simulation as the view sees it: the state to draw from and the link to steer it. */
export interface World {
  readonly state: SimState;
  readonly link: Link;
  /** Rejects when the simulation stops with an error (its message, for the page's error surface). */
  readonly failed: Promise<never>;
  /** The ground the 2D map draws, when it was asked for. */
  readonly map?: MapGround;
}

/** Starts the simulation worker and resolves once the world exists. */
export function startWorld(req: WorldRequest): Promise<World> {
  const w = new Worker(new URL('./sim.worker.ts', import.meta.url), { type: 'module', name: 'simulation' });
  return new Promise((resolve, reject) => {
    let fail: (e: Error) => void = reject;
    const failed = new Promise<never>((_, rej) => { fail = rej; });
    failed.catch(() => {}); // observed by the caller once it has the world; before that, `reject` carries the error
    w.addEventListener('message', (e: MessageEvent<WorldReady | WorldFailed>) => {
      if (e.data.type === 'ready') resolve({ state: new SimState(e.data.shared), link: new Link(e.data.control), failed, ...(e.data.map ? { map: e.data.map } : {}) });
      else { const err = new Error(`simulation: ${e.data.message}`); reject(err); fail(err); }
    });
    w.addEventListener('error', (e) => { const err = new Error(`simulation worker: ${e.message || 'failed to load'}`); reject(err); fail(err); });
    w.postMessage(req);
  });
}
