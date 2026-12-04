/**
 * The ground's pictures near the eye: texgen's natural ground layers (@futuremagic/texgen), made once in a Web Worker of
 * their own (about a quarter of a second each) while the world starts, and handed over.
 */
import type { GroundAnswer, GroundAsk } from './texture.worker';

/** A ground layer as made: its pictures (`albedo` sRGB rgb + roughness, `normal` rg + height + occlusion), their mean colour (linear), the metres it spans. */
export interface GroundLayer {
  readonly albedo: Uint8Array;
  readonly normal: Uint8Array;
  readonly mean: readonly [number, number, number];
  readonly metres: number;
}

/** Makes texgen's natural layers `names` (`size` texels a side), in a worker; rejects loudly on a failure. */
export function groundLayers(names: readonly string[], size: number): Promise<GroundLayer[]> {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./texture.worker.ts', import.meta.url), { type: 'module', name: 'ground pictures' });
    w.addEventListener('message', (e: MessageEvent<GroundAnswer>) => {
      w.terminate();
      if (e.data.type === 'error') reject(new Error(`ground pictures: ${e.data.message}`));
      else resolve(e.data.layers);
    });
    w.addEventListener('error', (e) => { w.terminate(); reject(new Error(`ground pictures: ${e.message || 'the worker failed to load'}`)); });
    const ask: GroundAsk = { names, size };
    w.postMessage(ask);
  });
}
