/**
 * The woods near the eye in 3D: every tree and shrub woods.ts places, drawn by the surface (one shader; their looks
 * are rows of looks.ts) from @futuremagic/vegetation's models: in full (bark and leaf cards, swaying) within FULL
 * metres of the eye, as hulls beyond (a crown of about a hundred triangles with a ragged rim, and its trunk and main
 * limbs). The two cross over pixel by pixel (@futuremagic/stage `RANGE_FADE`, each instance's range: `writeRange`), so no tree pops. Out to NEAR_END every tree
 * is drawn; beyond, the far squares' fewer, bigger trees stand for them, out to HULL_END, where they thin out one by
 * one into the woods painted on the ground (materials.ts `PAINTED_WOODS`). Shrubs are near only.
 *
 * Where they stand comes from the simulation's fields (a copy, taken every few seconds while time runs), the ground as
 * drawn (its height and soil) and the camps' clearings: squares round the eye are placed on the main thread, a few a
 * frame (@futuremagic/instances `CameraCells`), placed again when the fields are copied or a finer tile of the
 * ground comes. Each frame the eye has moved or turned enough, the trees in sight are sorted into their level's draw.
 */
import { CameraCells, type PlacedCell } from '@futuremagic/instances/cells';
import { hash2f } from '@futuremagic/core';
import { BARK_STRIPS as STRIPS, shrubModel, treeModel, vegetationTextures, type TreeModel } from '@futuremagic/vegetation';
import { Box3, BufferGeometry, Float32BufferAttribute, Frustum, Group, Matrix4, Vector3, type Camera, type PerspectiveCamera } from 'three/webgpu';
import { RANGE_FADE, writeRange, writeScaled, writeTint, type Piece, type Stage, type SurfaceDraw } from '@futuremagic/stage';
import type { Link } from '../host/link';
import type { Site } from '../land/site';
import type { SimState } from '../sim';
import { FieldCopy } from './fields';
import { BARK_LOOKS, CROWN_FAR_LOOK, LEAF_LOOK, NEEDLE_LOOK, TRUNK_FAR_LOOK, WOOD_LAYERS } from './looks';
import { PAINTED_WOODS, SURFACE_TABLES } from './materials';
import type { Terrain } from './terrain';
import { campWoods, inClearing, isTree, NEAR_SPACING, placeWoods, WOOD_KINDS, WOODS_STRIDE, WoodsNoise, type CampWoods, type WoodsGround } from './woods';

/** Metres from the eye: trees in full nearer than FULL, hulls of every tree to NEAR_END, the far squares' to HULL_END. */
const FULL = 60, NEAR_END = 340, HULL_END = 1000;
/**
 * How far from the eye things are drawn in 3D among the trees (m): beyond, the woods are painted on the ground, and
 * what stands in them (huts) is not drawn, thinning out with the trees, so nothing stands in painted woods.
 */
export const TREES_REACH = HULL_END;
/** Shrubs in full nearer than SHRUB_FULL, as hulls to SHRUB_END. */
const SHRUB_FULL = 35, SHRUB_END = 150;
/** The squares placed round the eye: near (every plant) and far (the stand-ins), their side (m) and how many either way. */
const NEAR = { side: 64, reach: 6 }, FAR = { side: 512, reach: 2, spacing: 16 };
/** The eye moves this far (m), or turns this much (the cosine of the angle), before the trees are sorted again. */
const RESORT_MOVE = 6, RESORT_TURN = Math.cos((2 * Math.PI) / 180);
/** The fields are copied for the woods at most this often while time runs (ms): every square is then placed again. */
const FIELDS_MS = 4_000;
/** How far from the eye the camps' clearings are read (m): past the farthest square, until the eye has gone a far square on. */
const CLEARINGS = (FAR.reach + 2) * FAR.side;
/** Main-thread time a frame gives to placing squares (ms). */
const PLACE_MS = 3;
/** Draws start with room for this many trees each, and grow. */
const START = { full: 256, hull: 2_048 };

/** A tree's or shrub's two levels, drawn by the surface. */
interface KindDraws {
  full: SurfaceDraw;
  hull: SurfaceDraw;
  /** Instances sorted into each at the last sort (more than its room: it grows). */
  fullCount: number;
  hullCount: number;
}

/** A square's placements and the box they stand in (for the eye's frustum). */
interface Square {
  readonly data: Float32Array;
  readonly box: Box3;
}

/** A model's wood as a piece: per vertex its bark strip's look (uv.x is strip · 16 + u: back to u), its wind weight as its sway, its crown shade as its colour. */
function barkPiece(wood: BufferGeometry): Piece {
  const g = wood.clone(), uv = g.getAttribute('uv'), occ = g.getAttribute('aOcc'), wind = g.getAttribute('aWind'), n = uv.count;
  const look = new Float32Array(n), color = new Float32Array(n * 3), sway = new Float32Array(n), u = new Float32Array(n * 2);
  for (let v = 0; v < n; v++) {
    const strip = Math.floor(uv.getX(v) / 16), id = BARK_LOOKS.get(strip);
    if (id === undefined) throw new Error(`trees: the bark strip ${strip} has no look`);
    look[v] = id; u[v * 2] = uv.getX(v) - strip * 16; u[v * 2 + 1] = uv.getY(v);
    color.fill(1 - 0.6 * occ.getX(v), v * 3, v * 3 + 3);
    sway[v] = wind.getX(v);
  }
  g.setAttribute('uv', new Float32BufferAttribute(u, 2));
  g.setAttribute('look', new Float32BufferAttribute(look, 1));
  g.setAttribute('color', new Float32BufferAttribute(color, 3));
  g.setAttribute('sway', new Float32BufferAttribute(sway, 1));
  return { geometry: g };
}

/**
 * A model's leaf cards as a piece, seen from both sides with the crown's normals: each card's tint (lighter or
 * darker, a little yellower) and its crown shade as its colour, as the vegetation package's leaf material colours them.
 */
function leafPiece(leaves: BufferGeometry, look: number): Piece {
  const g = leaves.clone(), tint = g.getAttribute('aLeafTint'), occ = g.getAttribute('aOcc'), wind = g.getAttribute('aWind'), n = tint.count;
  const color = new Float32Array(n * 3), sway = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const t = tint.getX(v) - 0.5, light = (1 + 0.4 * t) * (1 - 0.62 * occ.getX(v)), warm = Math.max(t, 0) * 0.5;
    color[v * 3] = light * (1 + 0.12 * warm); color[v * 3 + 1] = light * (1 + 0.06 * warm); color[v * 3 + 2] = light * (1 - 0.3 * warm);
    sway[v] = wind.getX(v);
  }
  g.setAttribute('color', new Float32BufferAttribute(color, 3));
  g.setAttribute('sway', new Float32BufferAttribute(sway, 1));
  return { geometry: g, look, twoSided: 'same normals' };
}

/** A model's far hull as a piece: its crown (uv.x 1) in the far crown's look, its trunk and limbs (0) in the far trunk's; its own colours. */
function hullPiece(far: BufferGeometry): Piece {
  const g = far.clone(), uv = g.getAttribute('uv'), wind = g.getAttribute('aWind'), n = uv.count;
  const look = new Float32Array(n), sway = new Float32Array(n);
  for (let v = 0; v < n; v++) { look[v] = uv.getX(v) > 0.5 ? CROWN_FAR_LOOK : TRUNK_FAR_LOOK; sway[v] = wind.getX(v); }
  g.setAttribute('look', new Float32BufferAttribute(look, 1));
  g.setAttribute('sway', new Float32BufferAttribute(sway, 1));
  return { geometry: g };
}

/**
 * A picture into `out` (a layer, `size` a side): the `w` × `h` texels of `src` (rgba bytes, rows of `stride` texels)
 * from column `x0`, stretched over it, read between texels and wrapping at its sides (the pictures repeat).
 */
function stretch(src: ArrayLike<number>, stride: number, x0: number, w: number, h: number, size: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const fy = ((y + 0.5) * h) / size - 0.5, y0 = Math.floor(fy), ty = fy - y0;
    const r0 = (((y0 % h) + h) % h) * stride, r1 = ((((y0 + 1) % h) + h) % h) * stride;
    for (let x = 0; x < size; x++) {
      const fx = ((x + 0.5) * w) / size - 0.5, xa = Math.floor(fx), tx = fx - xa;
      const c0 = x0 + (((xa % w) + w) % w), c1 = x0 + ((((xa + 1) % w) + w) % w), o = (y * size + x) * 4;
      for (let c = 0; c < 4; c++) {
        const top = src[(r0 + c0) * 4 + c]! * (1 - tx) + src[(r0 + c1) * 4 + c]! * tx;
        const bottom = src[(r1 + c0) * 4 + c]! * (1 - tx) + src[(r1 + c1) * 4 + c]! * tx;
        out[o + c] = Math.round(top * (1 - ty) + bottom * ty);
      }
    }
  }
  return out;
}

/** The woods' pictures (looks.ts `WOOD_LAYERS`), painted from @futuremagic/vegetation's leaf and bark atlases. */
function paintWoodLayers(): void {
  const albedo = SURFACE_TABLES.albedo, size = albedo.size, { leaves, bark } = vegetationTextures();
  const L = leaves.image, B = bark.image, strip = B.width / STRIPS;
  albedo.paint(WOOD_LAYERS.leaves, stretch(L.data as Uint8Array, L.width, 0, L.width, L.height, size));
  for (const [k, layer] of WOOD_LAYERS.bark) albedo.paint(layer, stretch(B.data as Uint8Array, B.width, k * strip, strip, B.height, size));
}

/** The model of a wood kind (woods.ts `WOOD_KINDS`). */
function modelOf(kind: number): TreeModel {
  const k = WOOD_KINDS[kind]!;
  return k.species === 'shrub' ? shrubModel(k.variant) : treeModel(k.species, k.variant);
}

export class TreeView {
  readonly group = new Group();
  /** Trees and shrubs drawn at the last sort, in full and as hulls. */
  shown = { full: 0, hull: 0 };
  private readonly draws: KindDraws[] = [];
  private readonly noise: WoodsNoise;
  private readonly fields: FieldCopy;
  private readonly near: CameraCells;
  private readonly far: CameraCells;
  private readonly squares = new WeakMap<PlacedCell, Square>();
  private readonly queue: { x0: number; z0: number; side: number; spacing: number; done: (d: Float32Array) => void }[] = [];
  private readonly ground: WoodsGround;
  /** The camps' woods round the eye, as last read (the grass, grass.ts, keeps off what they tread). */
  camps: CampWoods = { clearings: [], hosts: [], trodden: [] };
  private copiedAt = -Infinity;
  private dirty = true;
  private readonly sortedAt = new Vector3(Infinity, 0, 0);
  private readonly lookedAt = new Vector3();
  private readonly look = new Vector3();
  private readonly corner = new Vector3();
  /** Where the eye was when the camps' clearings were last read (they reach far beyond it). */
  private readonly clearedAt = new Vector3(Infinity, 0, 0);
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly spot = new Float64Array(3);

  /** `onError`: the page's error surface (a draw that could not be grown). */
  constructor(seed: number, private readonly state: SimState, private readonly link: Link, private readonly site: Site, terrain: Terrain, private readonly stage: Stage, private readonly onError: (e: unknown) => void) {
    this.noise = new WoodsNoise(seed);
    this.fields = new FieldCopy(state, link);
    this.ground = terrain;
    paintWoodLayers();
    for (let k = 0; k < WOOD_KINDS.length; k++) {
      const m = modelOf(k), conifer = WOOD_KINDS[k]!.species === 'pine';
      const full = SURFACE_TABLES.draw([barkPiece(m.wood), leafPiece(m.leaves, conifer ? NEEDLE_LOOK : LEAF_LOOK)], START.full);
      const hull = SURFACE_TABLES.draw([hullPiece(m.far)], isTree(k) ? START.hull : START.full);
      this.draws.push({ full, hull, fullCount: 0, hullCount: 0 });
      this.group.add(full.mesh, hull.mesh);
    }
    const fetch = (spacing: number) => (x0: number, z0: number, side: number) => new Promise<Float32Array>((done) => { this.queue.push({ x0, z0, side, spacing, done }); });
    const placed = { placed: (c: PlacedCell) => this.keep(c) };
    this.near = new CameraCells(NEAR.side, NEAR.reach, fetch(NEAR_SPACING), placed);
    this.far = new CameraCells(FAR.side, FAR.reach, fetch(FAR.spacing), placed);
    // A finer tile of the ground: the squares on it stand again on what is drawn.
    terrain.onReady.push((x0, z0, side) => this.placeAnew((a0, b0, a1, b1) => a0 < x0 + side && a1 > x0 && b0 < z0 + side && b1 > z0));
    // The woods painted on the ground begin where the hulls thin out.
    PAINTED_WOODS.start.value = HULL_END * (1 - RANGE_FADE.thinned);
    PAINTED_WOODS.width.value = HULL_END * RANGE_FADE.thinned;
  }

  /** Each frame: copies the fields now and then (every square placed again), places a few squares, and sorts the trees in sight when the eye moved or turned. */
  drawFor(t: number, camera: PerspectiveCamera): void {
    const eye = camera.position, now = performance.now();
    SURFACE_TABLES.eye.value.copy(eye);
    const copied = now - this.copiedAt > FIELDS_MS && this.fields.refresh(t, this.copiedAt === -Infinity);
    if (copied) this.copiedAt = now;
    // The clearings reach CLEARINGS beyond the eye; read again when the fields are, or the eye has gone a far square on.
    if (copied || Math.hypot(eye.x - this.clearedAt.x, eye.z - this.clearedAt.z) > FAR.side) {
      this.clearedAt.copy(eye);
      this.link.readConsistent(() => { this.camps = campWoods(this.state.sites, eye.x, eye.z, CLEARINGS, this.spot); });
    }
    if (copied) this.placeAnew(() => true);
    this.near.askAround(eye.x, eye.z);
    this.far.askAround(eye.x, eye.z);
    this.placeQueued(now, eye);
    camera.getWorldDirection(this.look);
    if (this.dirty || eye.distanceTo(this.sortedAt) > RESORT_MOVE || this.look.dot(this.lookedAt) < RESORT_TURN) this.sort(camera);
  }

  /**
   * The placed squares `touches` names are placed again. Not those still waiting in the queue: they are placed when
   * their turn comes, from the fields and the ground as they are then (asked again, CameraCells would drop that placing).
   */
  private placeAnew(touches: (x0: number, z0: number, x1: number, z1: number) => boolean): void {
    for (const cells of [this.near, this.far]) {
      const s = cells.side;
      cells.placeAnew((x0, z0, x1, z1) => !cells.cells.get(`${Math.round(x0 / s)},${Math.round(z0 / s)}`)?.pending && touches(x0, z0, x1, z1));
    }
  }

  /**
   * Places queued squares for PLACE_MS (at least one a frame): first those not yet placed at all, then those placed
   * again (a finer tile of the ground, fields copied anew), each nearest the eye first (far squares after the near
   * ones round them).
   */
  private placeQueued(start: number, eye: Vector3): void {
    for (let once = true; this.queue.length && (once || performance.now() - start < PLACE_MS); once = false) {
      let best = 0, near = Infinity;
      this.queue.forEach((j, k) => {
        const cells = j.spacing === NEAR_SPACING ? this.near : this.far, again = cells.cells.get(`${Math.round(j.x0 / j.side)},${Math.round(j.z0 / j.side)}`)?.data ? 1e6 : 0;
        const d = again + Math.hypot(j.x0 + j.side / 2 - eye.x, j.z0 + j.side / 2 - eye.z) + (cells === this.near ? 0 : NEAR.side * NEAR.reach);
        if (d < near) { near = d; best = k; }
      });
      const job = this.queue.splice(best, 1)[0]!;
      const d = placeWoods(this.noise, this.fields.fields, this.site, this.ground, job.x0, job.z0, job.side, job.spacing);
      job.done(this.settle(d, job.x0, job.z0, job.side, job.spacing === NEAR_SPACING));
    }
  }

  /**
   * The placements of a square round the camps (`campWoods`): without the plants in their clearings, and, in a near
   * square, with the trees raised huts stand among, on the ground.
   */
  private settle(d: Float32Array, x0: number, z0: number, side: number, near: boolean): Float32Array {
    const { clearings, hosts } = this.camps;
    if (!clearings.length) return d;
    const out: number[] = [];
    for (let r = 0; r < d.length; r += WOODS_STRIDE) {
      if (inClearing(this.noise, clearings, d[r]!, d[r + 2]!, d[r + 5]!)) continue;
      for (let k = 0; k < WOODS_STRIDE; k++) out.push(d[r + k]!);
    }
    for (let r = 0; near && r < hosts.length; r += WOODS_STRIDE) {
      const x = hosts[r]!, z = hosts[r + 2]!;
      if (x < x0 || x >= x0 + side || z < z0 || z >= z0 + side) continue;
      out.push(x, this.ground.drawnHeight(x, z) - 0.15 * hosts[r + 3]!, z, hosts[r + 3]!, hosts[r + 4]!, hosts[r + 5]!);
    }
    return Float32Array.from(out);
  }

  /** A square's placements came: their box (up to the tallest crown), for the frustum. */
  private keep(c: PlacedCell): void {
    const d = c.data!, box = new Box3();
    for (let r = 0; r < d.length; r += WOODS_STRIDE) {
      box.expandByPoint(this.corner.set(d[r]!, d[r + 1]!, d[r + 2]!));
      box.expandByPoint(this.corner.set(d[r]!, d[r + 1]! + 35 * d[r + 3]!, d[r + 2]!));
    }
    box.expandByScalar(12);
    this.squares.set(c, { data: d, box });
    this.dirty = true;
  }

  /** Sorts the trees and shrubs in sight into their levels' draws: each within its level's range, a little more either way (the eye moves before the next sort). */
  private sort(camera: Camera): void {
    const eye = camera.position;
    this.dirty = false;
    this.sortedAt.copy(eye);
    camera.getWorldDirection(this.lookedAt);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix, camera.coordinateSystem, camera.reversedDepth);
    for (const k of this.draws) { k.fullCount = 0; k.hullCount = 0; }
    const m = RESORT_MOVE + 2;
    for (const [cells, end] of [[this.near, NEAR_END], [this.far, HULL_END]] as const) {
      const near = cells === this.near;
      for (const c of cells.cells.values()) {
        const sq = c.data ? this.squares.get(c) : undefined;
        if (!sq || sq.box.distanceToPoint(eye) > end + m || !this.frustum.intersectsBox(sq.box)) continue;
        const d = sq.data;
        for (let r = 0; r < d.length; r += WOODS_STRIDE) {
          const x = d[r]!, y = d[r + 1]!, z = d[r + 2]!, kind = d[r + 5]!, dist = Math.hypot(x - eye.x, y - eye.y, z - eye.z);
          const tree = isTree(kind);
          if (!near) { if (dist > NEAR_END * (1 - RANGE_FADE.thinned) - m && dist < HULL_END + m) this.sortInto(kind, false, r, d, NEAR_END, HULL_END); continue; }
          const full = tree ? FULL : SHRUB_FULL, last = tree ? NEAR_END : SHRUB_END;
          if (dist < full + m) this.sortInto(kind, true, r, d, 0, full);
          if (dist > full * (1 - RANGE_FADE.dithered) - m && dist < last + m) this.sortInto(kind, false, r, d, full, last);
        }
      }
    }
    let full = 0, hull = 0;
    for (const k of this.draws) {
      for (const [draw, n] of [[k.full, k.fullCount], [k.hull, k.hullCount]] as const) {
        draw.count = Math.min(n, draw.capacity);
        draw.send();
        if (n > draw.capacity) this.enlarge(k, draw === k.full, n);
      }
      full += k.fullCount; hull += k.hullCount;
    }
    this.shown = { full, hull };
  }

  /** One plant (record `r` of `d`) into its kind's full or hull draw, drawn from `near` to `far` metres. */
  private sortInto(kind: number, full: boolean, r: number, d: Float32Array, near: number, far: number): void {
    const k = this.draws[kind]!, draw = full ? k.full : k.hull, i = full ? k.fullCount++ : k.hullCount++;
    if (i >= draw.capacity) return;
    const x = d[r]!, z = d[r + 2]!, a = draw.data;
    writeScaled(a, i, x, z, d[r + 3]!, d[r + 1]!, d[r + 4]!);
    // Each plant a little lighter or darker, greener or yellower (from where it stands, so both its levels agree).
    const h = hash2f(7, Math.round(x * 4), Math.round(z * 4));
    writeTint(a, i, 0.84 + 0.3 * h, 0.9 + 0.18 * h, 0.92);
    writeRange(a, i, near, far);
  }

  /** A draw with room for `n` and more, built from the same pieces, in place of one that ran out (once its shader is ready: the surface's, so at once). */
  private enlarge(k: KindDraws, full: boolean, n: number): void {
    const old = full ? k.full : k.hull, kind = this.draws.indexOf(k), m = modelOf(kind);
    const pieces = full ? [barkPiece(m.wood), leafPiece(m.leaves, WOOD_KINDS[kind]!.species === 'pine' ? NEEDLE_LOOK : LEAF_LOOK)] : [hullPiece(m.far)];
    const draw = SURFACE_TABLES.draw(pieces, 2 ** Math.ceil(Math.log2(n * 1.25)));
    if (full) k.full = draw; else k.hull = draw;
    this.dirty = true;
    this.stage.prepare(draw.mesh).then(() => {
      this.group.remove(old.mesh);
      old.mesh.geometry.dispose();
      this.group.add(draw.mesh);
    }).catch(this.onError);
  }
}
