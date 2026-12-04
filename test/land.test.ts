/**
 * The world's land: the peninsula from the seed (sea on three sides, one neck with a high saddle), the simulation's
 * places on its dry land, and the view's ground tiles (they meet without gaps, and the same seed builds the same tile).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineDistance } from '@futuremagic/land';
import { buildTile, EDGES, MAP_SIZE, SIDE, TILE, tileBounds, tileIndex, VERTICES, worldLand } from '../src/land';
import { genesis, THIRST } from '../src/sim';

/** Points along the neck, from the peninsula to the mainland. */
function alongNeck(line: readonly (readonly [number, number])[], n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n, [p, q] = t < 0.5 ? [line[0]!, line[1]!] : [line[1]!, line[2]!], f = t < 0.5 ? t * 2 : t * 2 - 1;
    out.push([p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f]);
  }
  return out;
}

test('the peninsula: sea on three sides of the map, one neck to the mainland, a high saddle across it', () => {
  for (const seed of [1, 2]) {
    const w = worldLand(seed), h = MAP_SIZE / 2;
    let edgeLand = 0;
    for (let k = 0; k <= 48; k++) {
      const u = -h + (k / 48) * MAP_SIZE;
      for (const [x, z] of [[u, h], [-h, u], [h, u], [u, -h]] as const) {
        if (lineDistance(w.coast.neckLine, x, z) < 3_000) continue;
        if (w.land.skeleton.elevation(x, z) > 0) edgeLand++;
      }
    }
    assert.equal(edgeLand, 0, `seed ${seed}: land on the map's edge away from the neck`);
    // Neck and mainland are land, and lie north of where the neck leaves the peninsula: no place stands there.
    let top = 0;
    for (const [x, z] of alongNeck(w.coast.neckLine, 24)) {
      assert.ok(w.land.skeleton.elevation(x, z) > 0, `seed ${seed}: the neck is under water at (${x.toFixed(0)}, ${z.toFixed(0)})`);
      top = Math.max(top, w.land.height(x, z));
      if (z < w.neckStart) assert.equal(w.onPeninsula(x, z), false);
    }
    assert.ok(top > 300, `seed ${seed}: the saddle rises only ${top.toFixed(0)} m`);
  }
});

test('genesis: every place on the peninsula\'s dry land, every spring by a river or a lake', () => {
  const state = genesis({ seed: 1, agents: 500 });
  const w = worldLand(1), p = state.places;
  for (let j = 0; j < state.placeCount; j++) {
    assert.ok(w.onPeninsula(p.x[j]!, p.z[j]!), `place ${j} at (${p.x[j]!.toFixed(0)}, ${p.z[j]!.toFixed(0)}) is off the peninsula`);
    if (p.kind[j] === THIRST) assert.ok(w.byWater(p.x[j]!, p.z[j]!, 200), `spring ${j} is far from water`);
  }
  // Every agent starts on land.
  for (let i = 0; i < state.agentCount; i++) assert.ok(w.onPeninsula(state.agents.x0[i]!, state.agents.z0[i]!), `agent ${i} starts in the sea`);
});

test('ground tiles: neighbours share their edge, a child its parent\'s points, and the same seed builds the same tile', () => {
  const w = worldLand(1);
  // Level 4 (8 km tiles of 125 m cells) over the peninsula's middle: two side by side, and the first one's child.
  const a = buildTile(w, 4, 8, 8), b = buildTile(w, 4, 9, 8), c = buildTile(w, 5, 16, 16);
  for (let m = 0; m < SIDE; m++) assert.equal(a.heights[m * SIDE + TILE], b.heights[m * SIDE], `row ${m}: east edge and west edge differ`);
  for (let r = 0; r < SIDE; r += 2) for (let k = 0; k < SIDE; k += 2) {
    assert.equal(c.heights[r * SIDE + k], a.heights[(r / 2) * SIDE + k / 2], `child (${r}, ${k}) is not its parent's point`);
  }
  const again = buildTile(w, 4, 8, 8);
  assert.deepEqual(again.positions, a.positions);
  assert.deepEqual(again.colors, a.colors);
  // Every vertex where its tile says it is; the skirt hangs under its edge.
  const { x0, z0, step } = tileBounds(4, 8, 8);
  assert.equal(a.positions[0], x0); assert.equal(a.positions[2], z0);
  assert.equal(a.positions[(SIDE * SIDE - 1) * 3], x0 + TILE * step);
  for (let k = 0; k < 4 * SIDE; k++) assert.ok(a.positions[(SIDE * SIDE + k) * 3 + 1]! < a.positions[EDGES[k]! * 3 + 1]!);
  assert.equal(a.positions.length, VERTICES * 3);
});

test('ground tiles: the grid\'s triangles face up, the skirt\'s face out of the tile', () => {
  const w = worldLand(1), t = buildTile(w, 4, 8, 8), idx = tileIndex(), p = t.positions;
  const { x0, z0, size } = tileBounds(4, 8, 8), cx = x0 + size / 2, cz = z0 + size / 2;
  const grid = TILE * TILE * 6;
  for (let k = 0; k < idx.length; k += 3) {
    const [a, b, c] = [idx[k]!, idx[k + 1]!, idx[k + 2]!];
    const ux = p[b * 3]! - p[a * 3]!, uy = p[b * 3 + 1]! - p[a * 3 + 1]!, uz = p[b * 3 + 2]! - p[a * 3 + 2]!;
    const vx = p[c * 3]! - p[a * 3]!, vy = p[c * 3 + 1]! - p[a * 3 + 1]!, vz = p[c * 3 + 2]! - p[a * 3 + 2]!;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (k < grid) assert.ok(ny > 0, `grid triangle ${k / 3} faces down`);
    else assert.ok(nx * (p[a * 3]! - cx) + nz * (p[a * 3 + 2]! - cz) > 0, `skirt triangle ${k / 3} faces into the tile`);
  }
});
