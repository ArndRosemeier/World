/** A thinker thread in the browser (a Web Worker): waits for its init message, then serves its shard (sim/pool.ts). */
import { serveThinker, type ThinkerInit } from '../sim/pool';

self.addEventListener('message', (e: MessageEvent<ThinkerInit>) => serveThinker(e.data, () => self.postMessage('ready')), { once: true });
