/**
 * The simulation's threads under Node: one worker_threads thread per shard (headless runs, tests, the observatory).
 * The workers run the TypeScript source through tsx, as the main thread does.
 */
import { Worker } from 'node:worker_threads';
import { ThreadPool, type ThreadHandle } from '../sim/pool';
import type { SimState } from '../sim/state';
import type { ThinkOptions } from '../sim/think';

function nodeThread(): ThreadHandle {
  const w = new Worker(new URL('./thinker.node.ts', import.meta.url), { execArgv: ['--import', 'tsx'] });
  let settled = false;
  const ready = new Promise<void>((resolve, reject) => {
    w.once('message', (m) => { if (m === 'ready') { settled = true; resolve(); } else reject(new Error(`thinker: unexpected first message ${String(m)}`)); });
    w.once('error', (e) => { if (!settled) reject(e); else console.error('thinker thread error:', e); });
    w.once('exit', (code) => { if (!settled) reject(new Error(`thinker thread exited with code ${code} before it was ready`)); });
  });
  return { post: (msg) => w.postMessage(msg), ready: () => ready, terminate: () => void w.terminate() };
}

/** A pool of `n` shards: one on this thread, the others on worker threads. */
export function nodePool(state: SimState, n: number, options: ThinkOptions = {}): Promise<ThreadPool> {
  return ThreadPool.start(state, n, nodeThread, options);
}
