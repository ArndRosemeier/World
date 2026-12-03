/** A thinker thread under Node (worker_threads): waits for its init message, then serves its shard (sim/pool.ts). */
import { parentPort } from 'node:worker_threads';
import { serveThinker, type ThinkerInit } from '../sim/pool';

const port = parentPort;
if (!port) throw new Error('thinker.node.ts runs as a worker thread');
port.once('message', (init: ThinkerInit) => serveThinker(init, () => port.postMessage('ready')));
