/**
 * The ground's tiles (src/app/terrain.ts): what the eye needs gets built once and drawn, even when a tile takes frames
 * to compile and more tiles are wanted than the terrain keeps.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Stage } from '@futuremagic/stage';
import { Vector3 } from 'three/webgpu';
import { Terrain } from '../src/app/terrain';
import type { LandWorkers, TileAsk } from '../src/host/land';
import { SIDE, VERTICES, type TileMesh } from '../src/land';

/** A flat tile at sea level + 10 m (its arrays only; the terrain reads nothing else). */
function flatTile(a: TileAsk): TileMesh {
  const positions = new Float32Array(VERTICES * 3);
  for (let v = 0; v < VERTICES; v++) positions[v * 3 + 1] = v < SIDE * SIDE ? 10 : 0;
  return {
    level: a.level, i: a.i, j: a.j, positions, normals: new Float32Array(VERTICES * 3), colors: new Float32Array(VERTICES * 3),
    plants: new Float32Array(VERTICES), heights: new Float32Array(SIDE * SIDE).fill(10), min: 10, max: 10,
  };
}

test('terrain: with compiles taking frames, the eye\'s ground is built once and finishes', () => {
  // A stage whose compiles finish `LAG` frames later (one at a time on a real GPU, under the shader cap).
  const LAG = 3;
  let frame = 0;
  const due: { at: number; done: () => void }[] = [];
  const stage = { prepare: () => new Promise<void>((done) => due.push({ at: frame + LAG, done })) } as unknown as Stage;
  // Workers that build whatever is wanted at once.
  let delivered = 0, terrain: Terrain | null = null;
  const workers = { want: (asks: readonly TileAsk[]) => { for (const a of asks) { delivered++; terrain!.add(flatTile(a)); } } } as unknown as LandWorkers;
  terrain = new Terrain(stage, workers, (e) => { throw e; });
  const eye = new Vector3(820, 190, 6330);
  return (async () => {
    for (; frame < 400; frame++) {
      terrain.update(eye);
      for (const d of due.filter((x) => x.at <= frame)) d.done();
      due.splice(0, due.length, ...due.filter((x) => x.at > frame));
      await Promise.resolve(); await Promise.resolve();
    }
    const { built, wanted, drawn } = terrain.counts;
    assert.equal(wanted, 0, `still wanting ${wanted} tiles after 400 frames (${built} built, ${drawn} drawn)`);
    assert.ok(built > 500, `the eye at 190 m wants more tiles than the terrain keeps (${built})`);
    assert.equal(delivered, built, `${delivered} tiles built for ${built} kept: tiles let go while still wanted were built again`);
  })();
});
