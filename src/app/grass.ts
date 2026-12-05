/**
 * The grass near the eye in 3D: blades in tufts standing up out of the ground where its picture is grass (materials.ts
 * `GROUND`), drawn by the surface (one shader; their look a row of looks.ts), swaying in the wind.
 *
 * The ground round the eye is cut into patches of PATCH metres on a grid. Each patch is drawn as one patch of blades,
 * turned a quarter at a time, bent to the ground's slope: all of its tufts, or the first three quarters, a half, a
 * quarter of them (the tufts are ranked on a low-discrepancy sequence, so every share of them covers the patch
 * evenly), by how much of the ground there shows grass (floor.ts `grassAt`: the weights the ground's shader gives its
 * layers there, in the same patches of noise). Each is tinted to the colour the grass shows there, so blades and
 * picture agree, and grows longer in summer than in winter. Within NEAR metres every blade; beyond, a quarter of the
 * tufts with fewer, wider blades (on the same spots: the two cross over pixel by pixel, @futuremagic/stage
 * `RANGE_FADE`), to END, where they sink into the ground and fade. The camps' middles and the floors of their huts
 * (woods.ts `CampWoods.trodden`) have none.
 *
 * What a patch holds is read once and kept (from the ground as drawn and the fields as painted); read again, a few a
 * frame, when the fields are painted anew, and at once where a finer tile of the ground comes. Each frame the eye has
 * moved or turned enough, the patches in sight are sorted into their draws.
 */
import { clamp, hash2f, smoothstep } from '@futuremagic/core';
import { AT, INSTANCE_STRIDE, RANGE_FADE, writeRange, writeTint, type SurfaceDraw } from '@futuremagic/stage';
import { Frustum, Group, Matrix4, Sphere, Vector3, type BufferGeometry, type PerspectiveCamera } from 'three/webgpu';
import { FIELD_CELL, MAP_SIZE } from '../land';
import { greenAt } from '../sim';
import { yearsAt } from '../sim/time';
import type { FieldTint } from './fields';
import { grassAt, type FloorSource } from './floor';
import { geometryOf } from './geometry';
import { GRASS_LOOK } from './looks';
import { FIELD_TEXTURES, GROUND_DETAIL, PATCH_NOISE, SURFACE_TABLES } from './materials';
import type { Terrain } from './terrain';

/** A patch's side (m). */
const PATCH = 2;
/** Every blade nearer than NEAR metres; a quarter of the tufts to END, sinking into the ground from SINK on. */
const NEAR = 18, END = 70, SINK = 50;
/** Tufts in a patch (sixteen a square metre), and their blades near and far. */
const TUFTS = 64, BLADES = { near: 9, far: 5 } as const;
/** The shares of the tufts a patch may draw: 1/LEVELS, 2/LEVELS, … all. */
const LEVELS = 4;
/** A blade's length (m) at full growth, before its tuft's and its own share; its half-width at the root. */
const LENGTH = 0.5, HALF_WIDTH = 0.011;
/** Where no grass is drawn: ground with less soil than this, and ground showing less grass than GRASS_FROM (all from GRASS_FULL). */
const MIN_SOIL = 0.05, GRASS_FROM = 0.1, GRASS_FULL = 0.45;
/** Metres beyond a trodden circle's edge the grass takes to come back. */
const TRODDEN_EDGE = 1.5;
/** The eye moves this far (m), or turns this much (the cosine of the angle), before the patches are sorted again. */
const RESORT_MOVE = 2, RESORT_TURN = Math.cos((3 * Math.PI) / 180);
/** The fields painted anew are read again at most this often (ms), and for at most READ_MS a frame. */
const FIELDS_MS = 4_000, READ_MS = 2;
/** Floats a patch's record holds: where it stands (x, y, z), the ground's slope (dy/dx, dy/dz), how much grass (0..1), its tint (linear rgb), its blades' length, when it was read. */
const REC = 11;
/** The seed of the blades' shapes (decoration: the same in every world). */
const BLADE_SEED = 0x6a55;

/** The R2 sequence's steps: tuft k's spot in the patch (each prefix covers it evenly). */
const R2 = [0.7548776662466927, 0.5698402909980532] as const;
/** The trodden circles are read again when the eye has gone this far (m) since; they are read this much farther out. */
const TRODDEN_MOVE = 48, TRODDEN_MORE = 64;
/** The eye's reach in patches: the patches round the eye's (di, dj pairs), nearest first (read again in that order). */
const REACH = END + RESORT_MOVE + 2, AROUND = ((): Int16Array => {
  const R = Math.ceil(REACH / PATCH) + 1, out: [number, number, number][] = [];
  for (let dj = -R; dj <= R; dj++) for (let di = -R; di <= R; di++) if (Math.hypot(di, dj) * PATCH <= REACH + 2 * PATCH) out.push([di, dj, Math.hypot(di, dj)]);
  out.sort((a, b) => a[2] - b[2]);
  return Int16Array.from(out.flatMap(([di, dj]) => [di, dj]));
})();

/**
 * A patch of blades (PATCH metres a side, its middle at the origin): the first `tufts` tufts, `blades` blades each of
 * `segments` segments, `widen` times as wide. Per vertex its colour (darker at the root, each blade a little lighter or
 * darker, some dry), its normal (up, tipped the way the blade leans: lit like the ground under it) and its sway (0 at
 * the root).
 */
function bladePatch(tufts: number, blades: number, segments: number, widen: number): BufferGeometry {
  const pos: number[] = [], nor: number[] = [], col: number[] = [], sway: number[] = [], index: number[] = [];
  const bladeRoll = (k: number, b: number, salt: number): number => hash2f(BLADE_SEED + salt, k, b);
  for (let k = 0; k < tufts; k++) {
    const tx = (((0.5 + R2[0] * (k + 1)) % 1) - 0.5) * PATCH, tz = (((0.5 + R2[1] * (k + 1)) % 1) - 0.5) * PATCH;
    const tall = 0.65 + 0.5 * bladeRoll(k, 0, 1);
    for (let b = 0; b < blades; b++) {
      // Out from the tuft's middle, leaning away from it.
      const out = 0.02 + 0.06 * bladeRoll(k, b, 2), around = bladeRoll(k, b, 3) * Math.PI * 2, lean = (0.2 + 0.6 * bladeRoll(k, b, 4)) * (0.8 + 0.4 * bladeRoll(k, b, 9));
      const dx = Math.cos(around), dz = Math.sin(around), x0 = tx + dx * out, z0 = tz + dz * out;
      const length = LENGTH * tall * (0.6 + 0.4 * bladeRoll(k, b, 5)), half = HALF_WIDTH * widen * (0.75 + 0.5 * bladeRoll(k, b, 6));
      const light = 0.85 + 0.3 * bladeRoll(k, b, 7), dry = bladeRoll(k, b, 8) < 0.12 ? 1 : 0;
      const nx = dx * 0.35, nz = dz * 0.35, nl = Math.hypot(nx, 1, nz);
      const first = pos.length / 3;
      for (let s = 0; s <= segments; s++) {
        const t = s / segments, x = x0 + dx * lean * length * t * t, y = length * t * (1 - 0.25 * lean * t * t), z = z0 + dz * lean * length * t * t;
        const w = half * (1 - t) ** 0.85, shade = (0.4 + 0.6 * t ** 0.7) * light;
        const sides = s === segments ? [0] : [-1, 1];
        for (const side of sides) {
          pos.push(x - dz * w * side, y, z + dx * w * side);
          nor.push(nx / nl, 1 / nl, nz / nl);
          col.push(shade * (1 + 0.25 * dry), shade * (1 + 0.1 * dry), shade * (1 - 0.3 * dry));
          sway.push(0.8 * t ** 1.5);
        }
      }
      for (let s = 0; s < segments - 1; s++) {
        const a = first + 2 * s;
        index.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      const a = first + 2 * (segments - 1);
      index.push(a, a + 1, a + 2);
    }
  }
  return geometryOf({ position: [pos, 3], normal: [nor, 3], color: [col, 3], sway: [sway, 1] }, index);
}

/** A level's draw and how many patches went into it at the last sort. */
interface LevelDraw {
  readonly draw: SurfaceDraw;
  count: number;
}

export class GrassView {
  readonly group = new Group();
  /** Patches drawn at the last sort, near and far. */
  shown = { near: 0, far: 0 };
  /** Per level (1/LEVELS of the tufts, 2/LEVELS, …), near and far. */
  private readonly near: LevelDraw[] = [];
  private readonly far: LevelDraw[] = [];
  private readonly patches = new Map<number, Float32Array>();
  private readonly floor: FloorSource;
  private readonly colours: [number, number, number][] = [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]];
  /** The trodden circles near the eye (CampWoods.trodden, three floats each). */
  private trodden: number[] = [];
  /** Where the eye was when the trodden circles were read. */
  private readonly troddenAt = new Vector3(Infinity, 0, 0);
  /** The fields' paint read, and when; patches read before `generation` are read again. */
  private painted = -1;
  private paintedAt = -Infinity;
  private generation = 0;
  private dirty = true;
  private readonly sortedAt = new Vector3(Infinity, 0, 0);
  private readonly lookedAt = new Vector3();
  private readonly look = new Vector3();
  private readonly frustum = new Frustum();
  private readonly matrix = new Matrix4();
  private readonly sphere = new Sphere();
  private readonly tint = [0, 0, 0];

  /** `trodden`: the camps' trodden circles round the eye, as last read (the trees read them: trees.ts `camps`). */
  constructor(private readonly ground: Terrain, private readonly fields: FieldTint, private readonly camps: () => readonly number[]) {
    const side = MAP_SIZE / FIELD_CELL;
    this.floor = {
      mapSize: MAP_SIZE, side, ground: FIELD_TEXTURES.ground.image.data as Uint8Array, floor: FIELD_TEXTURES.floor.image.data as Uint8Array,
      patches: PATCH_NOISE.image.data as Uint8Array, colours: this.colours,
    };
    // As many patches as stand within each level's reach (a little more: the eye moves before the next sort).
    const room = (r: number): number => Math.ceil((Math.PI * (r + RESORT_MOVE + 2 + 2 * PATCH) ** 2) / (PATCH * PATCH));
    for (let l = 1; l <= LEVELS; l++) {
      const share = l / LEVELS;
      this.near.push({ draw: SURFACE_TABLES.draw([{ geometry: bladePatch(Math.round(TUFTS * share), BLADES.near, 3, 1), look: GRASS_LOOK, twoSided: 'same normals' }], room(NEAR)), count: 0 });
      this.far.push({ draw: SURFACE_TABLES.draw([{ geometry: bladePatch(Math.round((TUFTS / 4) * share), BLADES.far, 2, 2.5), look: GRASS_LOOK, twoSided: 'same normals' }], room(END)), count: 0 });
    }
    for (const l of [...this.near, ...this.far]) this.group.add(l.draw.mesh);
    // A finer tile of the ground: the patches on it are read again from what is drawn.
    ground.onReady.push((x0, z0, size) => this.unread(x0, z0, size));
  }

  /** Each frame: reads the fields when they were painted anew (now and then), and sorts the patches in sight when the eye moved or turned. */
  follow(t: number, camera: PerspectiveCamera): void {
    const now = performance.now(), eye = camera.position;
    const painted = this.fields.painted !== this.painted && now - this.paintedAt > FIELDS_MS;
    if (painted) {
      this.painted = this.fields.painted; this.paintedAt = now; this.generation++;
      GROUND_DETAIL.colour.forEach((c, k) => { this.colours[k] = [c.value.x, c.value.y, c.value.z]; });
      this.dirty = true;
    }
    // Every patch is read with the circles near it: within the reach of where the eye was, at most TRODDEN_MOVE from here.
    if (painted || eye.distanceTo(this.troddenAt) > TRODDEN_MOVE) {
      const all = this.camps();
      this.troddenAt.copy(eye);
      this.trodden = [];
      for (let c = 0; c < all.length; c += 3) {
        const dx = all[c]! - eye.x, dz = all[c + 1]! - eye.z, within = REACH + TRODDEN_MOVE + TRODDEN_MORE + all[c + 2]!;
        if (dx * dx + dz * dz < within * within) this.trodden.push(all[c]!, all[c + 1]!, all[c + 2]!);
      }
    }
    camera.getWorldDirection(this.look);
    if (this.dirty || eye.distanceTo(this.sortedAt) > RESORT_MOVE || this.look.dot(this.lookedAt) < RESORT_TURN) this.gatherInSight(t, camera, now);
  }

  /** The patches in the square (x0, z0, size) are read again when next sorted. */
  private unread(x0: number, z0: number, size: number): void {
    const i0 = Math.floor(x0 / PATCH), j0 = Math.floor(z0 / PATCH), i1 = Math.floor((x0 + size) / PATCH), j1 = Math.floor((z0 + size) / PATCH);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > this.patches.size) {
      for (const key of this.patches.keys()) {
        const i = Math.floor(key / 65536) - 32768, j = (key % 65536) - 32768;
        if (i >= i0 && i <= i1 && j >= j0 && j <= j1) this.patches.delete(key);
      }
    } else for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) this.patches.delete(patchKey(i, j));
    this.dirty = true;
  }

  /** Patch (i, j) read from the ground as drawn and the fields as painted, into `r`. */
  private survey(i: number, j: number, r: Float32Array): void {
    const x = (i + 0.5) * PATCH, z = (j + 0.5) * PATCH, g = this.ground, soil = g.drawnSoil(x, z);
    r[0] = x; r[2] = z; r[10] = this.generation;
    r[1] = g.drawnHeight(x, z);
    r[3] = (g.drawnHeight(x + 1, z) - g.drawnHeight(x - 1, z)) / 2;
    r[4] = (g.drawnHeight(x, z + 1) - g.drawnHeight(x, z - 1)) / 2;
    const share = soil < MIN_SOIL ? 0 : grassAt(this.floor, x, z, soil, this.tint);
    let open = 1;
    for (let c = 0; c < this.trodden.length && open > 0; c += 3) {
      const d = Math.hypot(x - this.trodden[c]!, z - this.trodden[c + 1]!);
      open = Math.min(open, smoothstep(this.trodden[c + 2]!, this.trodden[c + 2]! + TRODDEN_EDGE, d));
    }
    r[5] = smoothstep(GRASS_FROM, GRASS_FULL, share) * open;
    r[6] = this.tint[0]!; r[7] = this.tint[1]!; r[8] = this.tint[2]!;
    r[9] = 0.7 + 0.3 * share;
  }

  /** Sorts the patches in sight into their levels' draws: each within its reach, a little more either way (the eye moves before the next sort). */
  private gatherInSight(t: number, camera: PerspectiveCamera, start: number): void {
    const eye = camera.position, m = RESORT_MOVE + 2;
    this.dirty = false;
    this.sortedAt.copy(eye);
    camera.getWorldDirection(this.lookedAt);
    this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.matrix, camera.coordinateSystem, camera.reversedDepth);
    for (const l of [...this.near, ...this.far]) l.count = 0;
    const year = yearsAt(t), grown = LENGTH * (0.55 + 0.45 * greenAt(year - Math.floor(year)));
    const ci = Math.floor(eye.x / PATCH), cj = Math.floor(eye.z / PATCH);
    for (let q = 0; q < AROUND.length; q += 2) {
      const i = ci + AROUND[q]!, j = cj + AROUND[q + 1]!, x = (i + 0.5) * PATCH, z = (j + 0.5) * PATCH;
      const k = patchKey(i, j);
      let r = this.patches.get(k);
      if (!r) { r = new Float32Array(REC); this.survey(i, j, r); this.patches.set(k, r); }
      else if (r[10] !== this.generation) {
        // Read again nearest first, for READ_MS a frame: until all are, the patches are sorted every frame.
        if (performance.now() - start < READ_MS) this.survey(i, j, r);
        else this.dirty = true;
      }
      if (r[5]! <= 0) continue;
      const d = Math.hypot(x - eye.x, r[1]! - eye.y, z - eye.z);
      if (d > REACH || !this.frustum.intersectsSphere(this.sphere.set(this.sphere.center.set(x, r[1]! + 0.3, z), PATCH))) continue;
      const level = Math.min(LEVELS, Math.floor(r[5]! * LEVELS + hash2f(BLADE_SEED, i, j)));
      if (level <= 0) continue;
      if (d < NEAR + m) this.put(this.near[level - 1]!, r, i, j, grown, 0, NEAR);
      if (d > NEAR * (1 - RANGE_FADE.dithered) - m) this.put(this.far[level - 1]!, r, i, j, grown * (1 - 0.85 * smoothstep(SINK, END, d)), NEAR, END);
    }
    let near = 0, far = 0;
    for (const l of this.near) { near += l.count; l.draw.count = l.count; l.draw.send(); }
    for (const l of this.far) { far += l.count; l.draw.count = l.count; l.draw.send(); }
    this.shown = { near, far };
    // Patches well out of reach are forgotten.
    if (this.patches.size > 4 * (AROUND.length / 2)) {
      const far = 2 * Math.ceil(REACH / PATCH);
      for (const [k] of this.patches) {
        const i = Math.floor(k / 65536) - 32768, j = (k % 65536) - 32768;
        if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) > far) this.patches.delete(k);
      }
    }
  }

  /** Patch `r` (i, j) into a level's draw, its blades `length` long, drawn from `near` to `far` metres. */
  private put(l: LevelDraw, r: Float32Array, i: number, j: number, length: number, near: number, far: number): void {
    const n = l.count++;
    if (n >= l.draw.capacity) throw new Error(`grass: more patches in reach than room for them (${l.draw.capacity})`);
    // Turned a quarter at a time (the patch stays on its square), bent to the slope: blades still grow straight up.
    const turn = Math.floor(hash2f(BLADE_SEED + 1, i, j) * 4) * (Math.PI / 2), c = Math.round(Math.cos(turn)), s = Math.round(Math.sin(turn));
    const gx = r[3]!, gz = r[4]!, h = (length / LENGTH) * r[9]! * (0.85 + 0.3 * hash2f(BLADE_SEED + 2, i, j));
    const a = l.draw.data, o = n * INSTANCE_STRIDE + AT.matrix;
    a[o] = c; a[o + 1] = gx * c - gz * s; a[o + 2] = -s; a[o + 3] = 0;
    a[o + 4] = 0; a[o + 5] = h; a[o + 6] = 0; a[o + 7] = 0;
    a[o + 8] = s; a[o + 9] = gx * s + gz * c; a[o + 10] = c; a[o + 11] = 0;
    a[o + 12] = r[0]!; a[o + 13] = r[1]! - 0.03; a[o + 14] = r[2]!; a[o + 15] = 1;
    const v = 0.9 + 0.2 * hash2f(BLADE_SEED + 3, i, j);
    writeTint(a, n, clamp(r[6]! * v, 0, 4), clamp(r[7]! * v, 0, 4), clamp(r[8]! * v, 0, 4));
    writeRange(a, n, near, far);
  }
}

/** A patch's key in the map (patches within ±32768 of the middle: the map is 12 000 patches across). */
function patchKey(i: number, j: number): number {
  return (i + 32768) * 65536 + (j + 32768);
}
