/**
 * The ground pictures' worker (textures.ts): makes texgen's natural layers by name and their mean colours, and hands
 * them over.
 */
import { srgbToLinear } from '@futuremagic/core';
import { generateNaturalLayer, NATURAL_NAMES, NATURAL_TILE_METERS } from '@futuremagic/texgen';
import { postFailure } from './failure';
import type { GroundLayer } from './textures';

export interface GroundAsk { readonly names: readonly string[]; readonly size: number }
export type GroundAnswer = { type: 'layers'; layers: GroundLayer[] } | { type: 'error'; message: string };

self.addEventListener('message', (e: MessageEvent<GroundAsk>) => {
  try {
    const layers = e.data.names.map((name): GroundLayer => {
      const i = NATURAL_NAMES.indexOf(name);
      if (i < 0) throw new Error(`texgen has no natural layer "${name}" (it has ${NATURAL_NAMES.join(', ')})`);
      const t = generateNaturalLayer(i, e.data.size), a = t.albedo, mean = [0, 0, 0];
      for (let p = 0; p < a.length; p += 4) for (let q = 0; q < 3; q++) mean[q] = mean[q]! + srgbToLinear(a[p + q]! / 255);
      const n = a.length / 4;
      return { albedo: t.albedo, normal: t.normal, mean: [mean[0]! / n, mean[1]! / n, mean[2]! / n], metres: NATURAL_TILE_METERS[i]! };
    });
    const answer: GroundAnswer = { type: 'layers', layers };
    self.postMessage(answer, layers.flatMap((l) => [l.albedo.buffer, l.normal.buffer]));
  } catch (err) {
    postFailure(err);
  }
});
