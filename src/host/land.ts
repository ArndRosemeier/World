/**
 * The land workers: a few Web Workers that build the view's ground tiles (src/land/tile.ts) while the simulation runs
 * on its own threads. The view asks for tiles in the order it wants them each frame (`want`); a worker free takes the
 * first, and its tile comes back through `onTile`.
 */
import type { TileMesh } from '../land';

export type LandAsk = { type: 'init'; seed: number; size: number } | { type: 'tile'; level: number; i: number; j: number };
export type LandAnswer = { type: 'tile'; mesh: TileMesh; ms: number } | { type: 'error'; message: string };

export interface TileAsk { readonly id: number; readonly level: number; readonly i: number; readonly j: number }

export class LandWorkers {
  private readonly workers: Worker[] = [];
  private readonly busy: (number | null)[] = [];
  private queue: TileAsk[] = [];
  /** Tiles built so far, and the milliseconds they took (summed over the workers). */
  built = 0;
  buildMs = 0;

  /** `onTile` gets each tile built; `onError` a worker's failure (the page's error surface). */
  constructor(seed: number, size: number, count: number, private readonly onTile: (mesh: TileMesh) => void, private readonly onError: (e: Error) => void) {
    for (let k = 0; k < count; k++) {
      const w = new Worker(new URL('./land.worker.ts', import.meta.url), { type: 'module', name: `land ${k}` });
      w.addEventListener('message', (e: MessageEvent<LandAnswer>) => this.answer(k, e.data));
      w.addEventListener('error', (e) => this.onError(new Error(`land worker: ${e.message || 'failed to load'}`)));
      const init: LandAsk = { type: 'init', seed, size };
      w.postMessage(init);
      this.workers.push(w);
      this.busy.push(null);
    }
  }

  /** Tiles being built now (their ids). */
  get building(): number[] {
    return this.busy.filter((b): b is number => b !== null);
  }

  /** The tiles wanted now, most wanted first (replaces the last list); the free workers start on them. */
  want(asks: readonly TileAsk[]): void {
    const going = new Set(this.building);
    this.queue = asks.filter((a) => !going.has(a.id));
    this.dispatch();
  }

  private dispatch(): void {
    for (let k = 0; k < this.workers.length && this.queue.length; k++) {
      if (this.busy[k] !== null) continue;
      const a = this.queue.shift()!;
      this.busy[k] = a.id;
      const ask: LandAsk = { type: 'tile', level: a.level, i: a.i, j: a.j };
      this.workers[k]!.postMessage(ask);
    }
  }

  private answer(k: number, a: LandAnswer): void {
    this.busy[k] = null;
    if (a.type === 'error') { this.onError(new Error(`land worker: ${a.message}`)); return; }
    this.built++;
    this.buildMs += a.ms;
    this.onTile(a.mesh);
    this.dispatch();
  }
}
