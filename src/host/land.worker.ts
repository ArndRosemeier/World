/**
 * A land worker: builds the view's ground tiles (src/land/tile.ts) for one seed and hands their arrays over. Each
 * worker reads its own copy of the land (traced water and all), the same from the same seed.
 */
import { buildTile, worldLand, type WorldLand } from '../land';
import type { LandAnswer, LandAsk } from './land';

let world: WorldLand | null = null;

self.addEventListener('message', (e: MessageEvent<LandAsk>) => {
  const ask = e.data;
  try {
    if (ask.type === 'init') { world = worldLand(ask.seed, ask.size); return; }
    if (!world) throw new Error('land worker: a tile was asked for before the world');
    const t0 = performance.now();
    const mesh = buildTile(world, ask.level, ask.i, ask.j);
    const answer: LandAnswer = { type: 'tile', mesh, ms: performance.now() - t0 };
    self.postMessage(answer, [mesh.positions.buffer, mesh.normals.buffer, mesh.colors.buffer, mesh.plants.buffer, mesh.heights.buffer]);
  } catch (err) {
    const answer: LandAnswer = { type: 'error', message: err instanceof Error ? err.stack ?? err.message : String(err) };
    self.postMessage(answer);
  }
});
