/**
 * The ground in the view: the land's tiles (src/land/tile.ts) as a quadtree, finer where the eye is near. Each frame
 * `update` picks the tiles to draw: a tile is split into its four children when the eye is within `split` of its sides
 * and all four are built; until then it is drawn itself, so the ground never has a hole. Tiles still missing are asked
 * of the land workers, coarse ones first, near ones first. The open sea beyond the quadtree is a ring at sea level.
 *
 * `drawnHeight` reads the ground under a point from the finest tile built there: the markers stand on what is drawn.
 */
import { BufferAttribute, BufferGeometry, Group, Mesh, RingGeometry, Sphere, Vector3 } from 'three/webgpu';
import type { Stage } from '@futuremagic/stage';
import { DEEP_SEA, EDGES, MAX_LEVEL, ROOT, SIDE, TILE, tileBounds, tileId, tileIndex, type TileMesh } from '../land';
import type { LandWorkers, TileAsk } from '../host/land';
import { GROUND } from './materials';

/**
 * A tile is split when the eye is within this many of its sides: a cell then stays under about 8 pixels. Coarse tiles
 * (level 3 and up, 16 km and more) split sooner, so even the farthest eye sees cells of 125 m (about 3 pixels) and a
 * coast without steps; they are far out or cheap (beyond the lived land only the land's big shape is sampled).
 */
const split = (level: number): number => (level <= 3 ? 4 : 2);
/** Tiles kept built at most; the longest unused go (the root never). */
const KEEP = 500;

interface Tile {
  readonly level: number;
  readonly i: number;
  readonly j: number;
  readonly heights: Float32Array;
  /** How much of the ground at each vertex is soil (the first SIDE × SIDE: the grid, as `heights`). */
  readonly plants: Float32Array;
  readonly min: number;
  readonly max: number;
  readonly mesh: Mesh;
  /** How far its skirt hangs below its edge, metres. */
  readonly drop: number;
  /** Per side (north, east, south, west): how many levels coarser the tile drawn beside it is, as its edge is now stitched. */
  readonly coarser: number[];
  /** Compiled and ready to draw. */
  ready: boolean;
  /** The frame it was last drawn or passed through. */
  used: number;
}

/**
 * The open sea round the quadtree: a ring at sea level drawn by the ground's shader, so it carries the ground's
 * attributes: the deep sea's colour (linear, as the tiles keep it) and no plants.
 */
function openSea(): BufferGeometry {
  const g = new RingGeometry(ROOT * 0.48, ROOT * 20, 96, 1).rotateX(-Math.PI / 2), n = g.getAttribute('position').count;
  g.deleteAttribute('uv');
  const color = new Float32Array(n * 3);
  for (let v = 0; v < n; v++) color.set(DEEP_SEA, v * 3);
  g.setAttribute('color', new BufferAttribute(color, 3));
  g.setAttribute('plants', new BufferAttribute(new Float32Array(n), 1));
  return g;
}

export class Terrain {
  readonly group = new Group();
  /** The open sea round the quadtree. */
  readonly sea: Mesh;
  private readonly tiles = new Map<number, Tile>();
  private readonly index = new BufferAttribute(tileIndex(), 1);
  private readonly shown = new Set<Tile>();
  private frame = 0;
  /** Counts each change of the drawn ground's heights (a tile ready or let go): markers placed before stand again. */
  version = 0;
  /** Told the square (x0, z0, side) of each tile that becomes ready: what stands on the ground there may stand anew. */
  readonly onReady: ((x0: number, z0: number, side: number) => void)[] = [];
  private asks: (TileAsk & { rank: number })[] = [];
  private readonly box = new Vector3();

  /** `onError`: the page's error surface (a tile that could not be compiled). */
  constructor(private readonly stage: Stage, private readonly workers: LandWorkers, private readonly onError: (e: unknown) => void) {
    this.sea = new Mesh(openSea(), GROUND.make());
    this.sea.position.y = -0.5;
    this.sea.frustumCulled = false;
  }

  /** Tiles drawn, built and still wanted. */
  get counts(): { drawn: number; built: number; wanted: number } {
    return { drawn: this.shown.size, built: this.tiles.size, wanted: this.asks.length };
  }

  /** Whether the coarsest tile is drawn (before it, there is no ground at all). */
  get started(): boolean {
    return this.tiles.get(tileId(0, 0, 0))?.ready ?? false;
  }

  /** A tile from a land worker. */
  add(m: TileMesh): void {
    const id = tileId(m.level, m.i, m.j);
    if (this.tiles.has(id)) return;
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.positions, 3));
    g.setAttribute('normal', new BufferAttribute(m.normals, 3));
    g.setAttribute('color', new BufferAttribute(m.colors, 3));
    g.setAttribute('plants', new BufferAttribute(m.plants, 1));
    g.setIndex(this.index);
    const { x0, z0, size } = tileBounds(m.level, m.i, m.j);
    const lo = Math.max(0, m.min), hi = Math.max(0, m.max);
    g.boundingSphere = new Sphere(new Vector3(x0 + size / 2, (lo + hi) / 2, z0 + size / 2), Math.hypot(size / 2, size / 2, (hi - lo) / 2 + size / TILE));
    const mesh = new Mesh(g, GROUND.make());
    mesh.visible = false;
    const drop = m.positions[(SIDE * SIDE) * 3 + 1]! - m.positions[1]!;
    const t: Tile = { level: m.level, i: m.i, j: m.j, heights: m.heights, plants: m.plants, min: lo, max: hi, mesh, drop: -drop, coarser: [0, 0, 0, 0], ready: false, used: this.frame };
    this.tiles.set(id, t);
    // Its shader is the ground kind's, warmed before the first frame: compiling it here is a cache hit.
    this.stage.prepare(mesh).then(() => {
      if (this.tiles.get(id) !== t) return;
      t.ready = true;
      this.version++;
      this.group.add(mesh);
      for (const f of this.onReady) f(x0, z0, size);
    }).catch(this.onError);
  }

  /** Picks the tiles to draw for an eye at `eye`, and asks for the ones missing. */
  update(eye: Vector3): void {
    this.frame++;
    const asks: (TileAsk & { rank: number })[] = [];
    const draw = new Set<Tile>();
    const visit = (level: number, i: number, j: number): void => {
      const t = this.tiles.get(tileId(level, i, j))!;
      t.used = this.frame;
      if (level < MAX_LEVEL && this.near(t, eye)) {
        let all = true;
        for (let k = 0; k < 4; k++) {
          const ci = i * 2 + (k & 1), cj = j * 2 + (k >> 1), c = this.tiles.get(tileId(level + 1, ci, cj));
          // Wanted: kept while it compiles and while its brothers come (let go here, it would be asked for again and
          // built again, round and round, never all four ready: the eye's ground never finished on a fast GPU).
          if (c) c.used = this.frame;
          if (c?.ready) continue;
          all = false;
          if (!c) asks.push({ id: tileId(level + 1, ci, cj), level: level + 1, i: ci, j: cj, rank: this.rank(level + 1, ci, cj, eye) });
        }
        if (all) { for (let k = 0; k < 4; k++) visit(level + 1, i * 2 + (k & 1), j * 2 + (k >> 1)); return; }
      }
      draw.add(t);
    };
    if (this.started) visit(0, 0, 0);
    else if (!this.tiles.has(tileId(0, 0, 0))) asks.push({ id: tileId(0, 0, 0), level: 0, i: 0, j: 0, rank: 0 });
    const changed = draw.size !== this.shown.size || [...draw].some((t) => !this.shown.has(t));
    for (const t of this.shown) if (!draw.has(t)) t.mesh.visible = false;
    for (const t of draw) t.mesh.visible = true;
    this.shown.clear();
    for (const t of draw) this.shown.add(t);
    if (changed) for (const t of draw) this.stitch(t);
    asks.sort((a, b) => a.rank - b.rank);
    this.asks = asks;
    this.workers.want(asks);
    if (this.tiles.size > KEEP) this.forget();
  }

  /** The ground's height at (x, z) as drawn (the sea's surface over the sea), from the finest tile built there. */
  drawnHeight(x: number, z: number): number {
    return this.drawn(x, z, 'heights');
  }

  /** How much of the ground at (x, z) as drawn is soil plants grow on (0..1; the tiles' `plants`), from the finest tile built there. */
  drawnSoil(x: number, z: number): number {
    return this.drawn(x, z, 'plants');
  }

  /** A tile's grid of values (heights, at least the sea's surface; or soil) at (x, z), from the finest tile built there (0 where none is). */
  private drawn(x: number, z: number, of: 'heights' | 'plants'): number {
    const u = (x + ROOT / 2) / ROOT, v = (z + ROOT / 2) / ROOT;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0;
    let best: Tile | undefined;
    for (let level = 0; level <= MAX_LEVEL; level++) {
      const n = 2 ** level, t = this.tiles.get(tileId(level, Math.floor(u * n), Math.floor(v * n)));
      if (!t?.ready) break;
      best = t;
    }
    if (!best) return 0;
    // Within its cell, on the triangle the mesh draws there (the cell's diagonal runs from its north-east corner).
    const n = 2 ** best.level, fc = (u * n - best.i) * TILE, fr = (v * n - best.j) * TILE;
    const c = Math.min(TILE - 1, Math.floor(fc)), r = Math.min(TILE - 1, Math.floor(fr)), s = fc - c, t = fr - r;
    const h = best[of], a = Math.max(0, h[r * SIDE + c]!), b = Math.max(0, h[r * SIDE + c + 1]!);
    const d = Math.max(0, h[(r + 1) * SIDE + c]!), e = Math.max(0, h[(r + 1) * SIDE + c + 1]!);
    return s + t <= 1 ? a + (b - a) * s + (d - a) * t : e + (d - e) * (1 - s) + (b - e) * (1 - t);
  }

  /**
   * Where a coarser tile is drawn beside `t`, its edge there follows the coarser one's: the points between the coarser
   * tile's vertices are moved onto the straight line between them (the coarser tile's edge), so no crack opens where
   * the finer tile has a vertex the coarser one does not. Both read the same land, so their shared vertices agree.
   */
  private stitch(t: Tile): void {
    const { x0, z0, size } = tileBounds(t.level, t.i, t.j), e = size * 1e-3;
    const outside: [number, number][] = [[x0 + size / 2, z0 - e], [x0 + size + e, z0 + size / 2], [x0 + size / 2, z0 + size + e], [x0 - e, z0 + size / 2]];
    const pos = t.mesh.geometry.getAttribute('position') as BufferAttribute, a = pos.array as Float32Array;
    const y = (v: number): number => Math.max(0, t.heights[v]!);
    let moved = false;
    for (let k = 0; k < 4; k++) {
      const d = this.coarserBeside(t.level, outside[k]![0], outside[k]![1]);
      if (d === t.coarser[k]) continue;
      t.coarser[k] = d;
      moved = true;
      const span = Math.min(TILE, 2 ** d);
      for (let m = 0; m < SIDE; m++) {
        const v = EDGES[k * SIDE + m]!, base = Math.floor(m / span) * span, f = (m - base) / span;
        const h = f === 0 ? y(v) : y(EDGES[k * SIDE + base]!) * (1 - f) + y(EDGES[k * SIDE + base + span]!) * f;
        a[v * 3 + 1] = h;
        a[(SIDE * SIDE + k * SIDE + m) * 3 + 1] = h - t.drop;
      }
    }
    if (moved) pos.needsUpdate = true;
  }

  /** How many levels coarser than `level` the drawn tile holding (x, z) is (0: as fine or finer, or none). */
  private coarserBeside(level: number, x: number, z: number): number {
    const u = (x + ROOT / 2) / ROOT, v = (z + ROOT / 2) / ROOT;
    if (u < 0 || v < 0 || u >= 1 || v >= 1) return 0;
    for (let l = level - 1; l >= 0; l--) {
      const n = 2 ** l, t = this.tiles.get(tileId(l, Math.floor(u * n), Math.floor(v * n)));
      if (t && this.shown.has(t)) return level - l;
    }
    return 0;
  }

  /** Whether the eye is near enough to the tile to want it split: within `split` of its sides of its box. */
  private near(t: Tile, eye: Vector3): boolean {
    const { x0, z0, size } = tileBounds(t.level, t.i, t.j);
    this.box.set(Math.max(x0 - eye.x, 0, eye.x - x0 - size), Math.max(t.min - eye.y, 0, eye.y - t.max), Math.max(z0 - eye.z, 0, eye.z - z0 - size));
    return this.box.length() < size * split(t.level);
  }

  /** The order tiles are built in: coarse before fine (no holes), near before far. */
  private rank(level: number, i: number, j: number, eye: Vector3): number {
    const { x0, z0, size } = tileBounds(level, i, j);
    return level * 1e7 + Math.hypot(x0 + size / 2 - eye.x, z0 + size / 2 - eye.z, eye.y);
  }

  /** Lets go of the tiles longest unused, past KEEP (never one drawn, never one still compiling, never the root). */
  private forget(): void {
    const old = [...this.tiles.entries()].filter(([, t]) => t.level > 0 && t.ready && !this.shown.has(t) && t.used < this.frame).sort((a, b) => a[1].used - b[1].used);
    for (const [id, t] of old.slice(0, this.tiles.size - KEEP)) {
      this.tiles.delete(id);
      this.version++;
      t.mesh.removeFromParent();
      // The index is every tile's (`this.index`): let go of it first, or disposing the geometry frees its GPU buffer
      // under the tiles still drawn ("setIndexBuffer: parameter 1 is not of type 'GPUBuffer'").
      t.mesh.geometry.setIndex(null);
      t.mesh.geometry.dispose();
    }
  }
}
