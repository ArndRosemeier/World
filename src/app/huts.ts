/**
 * The peoples' huts near the eye as models, finished and going up (ledger row 34).
 *
 * Far off a hut is a block of its people's shape (view.ts); when the eye comes down to a village, the huts of the
 * sites round the point it looks at are houses: a human's timber cottage under thatch, a dwarf's stone house under
 * slate, an orc's longhouse, a halfling's low house under turf (@futuremagic/settlement's builder, `makeBuilding` and
 * `buildingMesh`), and an elf's flet, a platform up in the trees on four posts under a light roof, with a ladder up
 * (drawn here with the same package's pieces). Each stands where the sim puts it (`hutSpot`).
 *
 * The hut its people are building (SITE `work`, days of work done out of its people's `hutWork`) stands at its stage:
 * the ground cleared and staked out, the footing, the frame (timber walls), the walls rising course by course, the
 * gables and the rafters, the roof laid from the eaves up, while the pile of timber or stone beside it shrinks. Its
 * builders are at it (folk.ts). Coloured per vertex: each material's colour (`MATERIAL`) times the builder's tint.
 */
import { beam, BUILDING_MAT_COUNT, BuildingMat, buildingMesh, Frame, houseShape, makeBuilding, mergeOuts, Out, roofAt, type BuildingMesh, type RGB, type TownBuilding } from '@futuremagic/settlement';
import { deriveSeed, Rng } from '@futuremagic/core';
import type { Stage } from '@futuremagic/stage';
import { BufferAttribute, BufferGeometry, Color, Group, Mesh } from 'three/webgpu';
import { hutSpot, PEOPLES, siteStandsAt, type SimState } from '../sim';
import type { Ground } from './camera';
import { HUT_MODEL } from './materials';
import { NearEye } from './nearEye';

/** How each people builds a house with the settlement package (all but the elves, whose flets are their own). */
interface House {
  readonly wall: TownBuilding['wall'];
  readonly cover: TownBuilding['cover'];
  readonly roof: TownBuilding['roof'];
  /** Wall height (m) and roof pitch (rise per run). */
  readonly floorH: number;
  readonly pitch: number;
}
const HOUSES: Readonly<Record<string, House>> = {
  human: { wall: 'timber', cover: 'thatch', roof: 'gable', floorH: 2.6, pitch: 1.2 },
  dwarf: { wall: 'stone', cover: 'slate', roof: 'hip', floorH: 2.5, pitch: 0.8 },
  orc: { wall: 'timber', cover: 'thatch', roof: 'gable', floorH: 2.4, pitch: 1.0 },
  halfling: { wall: 'plaster', cover: 'thatch', roof: 'hip', floorH: 2.1, pitch: 0.7 },
};

/**
 * Each material's colour (sRGB), in the order of BuildingMat (plaster, rubble, ashlar, oak, thatch, tile, slate,
 * shingle, glass), which the builder's tint multiplies (the town's textures stand behind these in MasterWorld; here a
 * colour each). Per people where theirs differs: a halfling's roof is turf.
 */
const MATERIAL: readonly string[] = ['#ece6d6', '#8d877c', '#b4ad9e', '#b08a62', '#b39558', '#a4553b', '#5a616b', '#7a6a55', '#2a323c'];
if (MATERIAL.length !== BUILDING_MAT_COUNT || BuildingMat.Plaster !== 0 || BuildingMat.Glass !== 8) throw new Error('huts: the colours are not in the order of the building materials');
const TURF = '#5f7a3c';
const COVERS = new Set<number>([BuildingMat.Thatch, BuildingMat.Tile, BuildingMat.Slate, BuildingMat.Shingle]);
/** Tints (sRGB 0..255): bare earth, felled logs, an elf's posts and platform, its roof of bark shingles. */
const EARTH: RGB = [168, 128, 96], LOG: RGB = [128, 102, 80], POST: RGB = [150, 120, 92], DECK: RGB = [190, 160, 120], ROOF: RGB = [200, 210, 170];

/** The eye this near the point it looks at (m) draws the huts round it as models; they reach this far round it (m). */
export const HUTS_NEAR = 450;
const RANGE = 320;
/** Sites whose huts are drawn as models at once, at most; one mesh is built a frame, at most. */
const MOST = 24;
/** A hut going up is drawn anew each time its stage moves on by this much. */
const STAGE_STEP = 1 / 64;

/** One of a site's meshes (its finished huts, or the one going up): what it shows, and what is being made to replace it. */
interface Part {
  shows: string;
  mesh: Mesh | null;
  making: string;
  huts: number;
}

export class HutModels {
  readonly group = new Group();
  /** Per site slot: 1 while its finished huts are models (the view draws no blocks for them). */
  shown = new Uint8Array(0);
  /** Per site: its finished huts [0] and the hut going up [1]. */
  private readonly by = new Map<number, [Part, Part]>();
  /** Per site: its ground's heights under its huts, as a key (made anew when the drawn ground changes). */
  private readonly grounds = new Map<number, string>();
  private groundVersion = -1;
  private readonly spot = new Float64Array(3);
  private readonly near = new NearEye();
  private readonly colours = PEOPLES.map((pe) => MATERIAL.map((hex, m) => new Color(pe.key === 'halfling' && m === BuildingMat.Thatch ? TURF : hex)));

  /** `stage` compiles each mesh before it is drawn (a cache hit: the hut kind is warmed); `onError` hears what fails. */
  constructor(private readonly seed: number, private readonly stage: Stage, private readonly onError: (e: unknown) => void) {}

  /**
   * The sites standing at `t` within reach of (x, z), the point the eye looks at from `eyeDist` metres, get their
   * huts as models (nearest first, one new mesh a frame; a mesh shown stays until its replacement is ready); the
   * others give theirs back. `version` counts changes of the drawn ground (the huts stand anew on it). Reads the
   * state: call it inside the view's consistent read.
   */
  place(st: SimState, t: number, x: number, z: number, eyeDist: number, ground: Ground, version: number): void {
    if (this.shown.length !== st.siteSlots) {
      this.shown = new Uint8Array(st.siteSlots);
      for (const [s, [done]] of this.by) if (done.mesh) this.shown[s] = 1;
    }
    if (version !== this.groundVersion) { this.groundVersion = version; this.grounds.clear(); }
    const S = st.sites;
    const near = eyeDist > HUTS_NEAR ? this.near.clear() : this.near.gather(st.siteSlots, x, z, (s, out) => {
      if (!siteStandsAt(S, s, t) || (S.huts[s]! <= 0 && S.work[s]! <= 0)) return false;
      out[0] = S.x[s]!; out[1] = S.z[s]!;
      return true;
    }, () => RANGE, MOST);
    const keep = new Set(near);
    for (const [s, parts] of this.by) {
      if (keep.has(s)) continue;
      for (const part of parts) if (part.mesh) { this.group.remove(part.mesh); part.mesh.geometry.dispose(); }
      this.by.delete(s);
      this.grounds.delete(s);
      this.shown[s] = 0;
    }
    let built = false;
    for (const s of near) {
      let parts = this.by.get(s);
      if (!parts) { parts = [{ shows: '', mesh: null, making: '', huts: 0 }, { shows: '', mesh: null, making: '', huts: 0 }]; this.by.set(s, parts); }
      let under = this.grounds.get(s);
      if (under === undefined) { under = this.groundKey(st, s, ground); this.grounds.set(s, under); }
      const p = S.people[s]!, huts = S.huts[s]!, stage = Math.floor(S.work[s]! / PEOPLES[p]!.hutWork / STAGE_STEP) * STAGE_STEP;
      const want = [huts > 0 ? `${p}:${huts}:${under}` : '', stage > 0 ? `${p}:${huts}:${stage}:${under}` : ''];
      for (let k = 0; k < 2; k++) {
        const part = parts[k]!;
        if (part.shows === want[k] || part.making === want[k] || built) continue;
        if (!want[k]) { this.swap(s, k, part, null, '', 0); continue; }
        built = true;
        part.making = want[k]!;
        const mesh = k === 0 ? this.finished(st, s, ground) : this.goingUp(st, s, stage, ground), made = want[k]!;
        this.stage.prepare(mesh).then(() => {
          if (this.by.get(s)?.[k] !== part || part.making !== made) { mesh.geometry.dispose(); return; }
          this.swap(s, k, part, mesh, made, k === 0 ? huts : 0);
        }).catch(this.onError);
      }
    }
  }

  /** Huts drawn as models (finished ones). */
  get huts(): number {
    let n = 0;
    for (const [done] of this.by.values()) if (done.mesh) n += done.huts;
    return n;
  }

  /** Puts `mesh` (showing `shows`) in place of what `part` showed. */
  private swap(s: number, k: number, part: Part, mesh: Mesh | null, shows: string, huts: number): void {
    if (part.mesh) { this.group.remove(part.mesh); part.mesh.geometry.dispose(); }
    part.mesh = mesh; part.shows = shows; part.making = ''; part.huts = huts;
    if (mesh) this.group.add(mesh);
    if (k === 0) this.shown[s] = mesh ? 1 : 0;
  }

  /** The drawn ground's heights under site `s`'s middle and its huts (the next one too), to a centimetre, as a key. */
  private groundKey(st: SimState, s: number, ground: Ground): string {
    const S = st.sites, h = [Math.round(ground(S.x[s]!, S.z[s]!) * 100)];
    for (let q = 0; q <= S.huts[s]!; q++) {
      hutSpot(S, s, q, 1, this.spot);
      h.push(Math.round(ground(this.spot[0]!, this.spot[1]!) * 100));
    }
    return h.join(',');
  }

  /** Where site `s`'s meshes are drawn from: its middle on the ground. */
  private origin(st: SimState, s: number, ground: Ground): [number, number, number] {
    const x = st.sites.x[s]!, z = st.sites.z[s]!;
    return [x, ground(x, z), z];
  }

  /** Site `s`'s finished huts as one mesh. */
  private finished(st: SimState, s: number, ground: Ground): Mesh {
    const S = st.sites, p = S.people[s]!, origin = this.origin(st, s, ground), parts: BuildingMesh[] = [];
    for (let q = 0; q < S.huts[s]!; q++) parts.push(this.hut(st, s, q, 1, ground, origin));
    return this.mesh(parts, p, origin);
  }

  /** The hut site `s`'s people are building, at `stage` (0..1) of its work. */
  private goingUp(st: SimState, s: number, stage: number, ground: Ground): Mesh {
    const origin = this.origin(st, s, ground);
    return this.mesh([this.hut(st, s, st.sites.huts[s]!, stage, ground, origin)], st.sites.people[s]!, origin);
  }

  /** Hut `q` of site `s` at `stage` of its building (1: finished), relative to `origin`. */
  private hut(st: SimState, s: number, q: number, stage: number, ground: Ground, origin: [number, number, number]): BuildingMesh {
    const S = st.sites, pe = PEOPLES[S.people[s]!]!, [w, h, l, up] = pe.hutShape, house = HOUSES[pe.key];
    hutSpot(S, s, q, 1, this.spot);
    const x = this.spot[0]!, z = this.spot[1]!, yaw = this.spot[2]!, ux = Math.cos(yaw), uz = -Math.sin(yaw), vx = Math.sin(yaw), vz = Math.cos(yaw);
    if (!house) return flet(x, z, ux, uz, vx, vz, w, l, h, up, ground, origin, stage);
    const r = new Rng(deriveSeed(this.seed, 'hut', s, q));
    const b = makeBuilding(q, 'cottage', x, z, ux, uz, vx, vz, w / 2, l / 2, false, false, true, q, { seed: deriveSeed(this.seed, 'site', s), x: S.x[s]!, z: S.z[s]!, size: 'hamlet', height: ground }, r);
    Object.assign(b, { floors: 1, wall: house.wall, cover: house.cover, roof: house.roof, floorH: house.floorH * (0.95 + 0.1 * r.float()), pitch: house.pitch, ridgeAlongU: false });
    // A hut is entered at the ground before its door: on a slope it is dug in where the ground rises and stands on a
    // footing where it falls (the builder stands a town house's floor over its highest corner, on a footing as high as
    // the slope falls, with steps up to its door).
    b.floorY = (b.doorGroundY ?? b.groundY) + 0.15;
    const whole = buildingMesh(b, origin, true);
    return stage >= 1 ? whole : houseGoingUp(b, whole, origin, stage, ground);
  }

  /** The parts as one mesh coloured per vertex (each material's colour times its tint, made linear). */
  private mesh(parts: readonly BuildingMesh[], p: number, origin: readonly number[]): Mesh {
    const m = mergeMeshes(parts), n = m.mat.length, col = new Float32Array(n * 3), colours = this.colours[p]!, c = new Color();
    for (let k = 0; k < n; k++) {
      const base = colours[m.mat[k]!];
      if (!base) throw new Error(`huts: no colour for building material ${m.mat[k]}`);
      // The base colour is linear (three's Color from hex); the tint is sRGB 0..255, so made linear before it multiplies.
      c.setRGB(m.tint[k * 3]! / 255, m.tint[k * 3 + 1]! / 255, m.tint[k * 3 + 2]! / 255, 'srgb').multiply(base);
      col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(m.position, 3));
    g.setAttribute('normal', new BufferAttribute(m.normal, 3));
    g.setAttribute('color', new BufferAttribute(col, 3));
    g.setIndex(new BufferAttribute(m.index, 1));
    g.computeBoundingSphere();
    const mesh = new Mesh(g, HUT_MODEL.make());
    mesh.position.set(origin[0]!, origin[1]!, origin[2]!);
    return mesh;
  }
}

/** How far `p` is through the span [a, b] of a build, 0..1. */
function span(p: number, a: number, b: number): number {
  return Math.min(1, Math.max(0, (p - a) / (b - a)));
}

/**
 * House `b` (drawn whole as `whole`) at `p` (0..1) of its building. Its stages, by the share of the work done:
 * staked out on cleared ground (to 0.08), the footing (to 0.18), for timber the frame's posts and plates (to 0.4),
 * the walls rising course by course to the eaves (to 0.7, from 0.18 for stone), the gables, chimney and rafters
 * (to 0.8), the boards under the roof (to 0.88), the roof's cover from the eaves up (to 1). The timber or stone
 * still to go in lies by it.
 */
function houseGoingUp(b: TownBuilding, whole: BuildingMesh, origin: [number, number, number], p: number, ground: Ground): BuildingMesh {
  const S = houseShape(b), y0 = b.floorY - origin[1], top = S.top, stone = b.wall === 'stone';
  const down = b.floorY - b.groundY + 0.3, footing = 0.1, wallsFrom = stone ? 0.18 : 0.4;
  let wallsMax = top, roofLow = Infinity, roofHigh = -Infinity;
  for (let i = 0; i < whole.mat.length; i++) {
    const y = whole.position[i * 3 + 1]! - y0;
    if (COVERS.has(whole.mat[i]!)) { roofLow = Math.min(roofLow, y); roofHigh = Math.max(roofHigh, y); } else wallsMax = Math.max(wallsMax, y);
  }
  const walls = p < 0.08 ? -Infinity : p < 0.18 ? -down + (footing + down) * span(p, 0.08, 0.18) : p < 0.7 ? footing + (top - footing) * span(p, wallsFrom, 0.7) : top + (wallsMax - top) * span(p, 0.7, 0.8);
  const boards = p < 0.8 ? -Infinity : top - 1 + (roofHigh - top + 1) * span(p, 0.8, 0.88);
  const cover = p < 0.88 ? -Infinity : roofLow + (roofHigh - roofLow + 0.01) * span(p, 0.88, 1);
  // The boards under the roof (its oak facing down, up under the eaves), laid before the tiles, slates or shingles; a
  // thatch is tied onto the rafters, so what is seen of it from below comes with it.
  const under = (mat: number, ny: number, low: number): boolean => mat === BuildingMat.Oak && ny < -0.2 && low > top - 1.5;
  const cut = (mat: number, ny: number, low: number): number => (COVERS.has(mat) ? cover : under(mat, ny, low) ? (b.cover === 'thatch' ? cover : boards) : walls);
  const built = clipBelow(whole, y0, cut);

  const ux = Math.cos(b.angle), uz = Math.sin(b.angle), o = new Out(new Frame({ cx: b.cx, cz: b.cz, ux, uz, vx: b.vx, vz: b.vz, y: b.floorY }, origin));
  const local = (a: number, bb: number): number => ground(b.cx + ux * a + b.vx * bb, b.cz + uz * a + b.vz * bb) - b.floorY;
  const { hu, hv } = b, timber = S.look.timber;
  // The ground cleared round it.
  const m = 1.2, corners = [[-hu - m, -hv - m], [hu + m, -hv - m], [hu + m, hv + m], [-hu - m, hv + m]];
  o.quad(corners.map(([a, bb]) => [a!, local(a!, bb!) + 0.04, bb!]), [0, 1, 0], corners.map(([a, bb]) => [a!, bb!]), BuildingMat.Rubble, EARTH);
  // Stakes at its corners until the footing is down.
  if (p < 0.18) for (const [a, bb] of [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]] as const) { const g = local(a, bb); beam(o, [a, g - 0.2, bb], [a, g + 0.7, bb], 0.035, LOG); }
  // The frame: posts round the walls one by one, then the plates on them.
  if (!stone && p >= 0.18) {
    // The corners first, then the posts between them.
    const posts: [number, number][] = [[-hu, -hv], [hu, -hv], [hu, hv], [-hu, hv]].map(([a, bb]) => [a! - Math.sign(a!) * 0.14, bb! - Math.sign(bb!) * 0.14]), inset = 0.14;
    for (const [a0, b0, a1, b1] of [[-hu, -hv, hu, -hv], [hu, -hv, hu, hv], [hu, hv, -hu, hv], [-hu, hv, -hu, -hv]] as const) {
      const n = Math.ceil(Math.hypot(a1 - a0, b1 - b0) / 1.4);
      for (let k = 1; k < n; k++) posts.push([a0 + ((a1 - a0) * k) / n - Math.sign(a0) * inset, b0 + ((b1 - b0) * k) / n - Math.sign(b0) * inset]);
    }
    const standing = Math.ceil(posts.length * span(p, 0.18, 0.36));
    for (let k = 0; k < standing; k++) beam(o, [posts[k]![0], footing, posts[k]![1]], [posts[k]![0], top, posts[k]![1]], 0.09, timber);
    if (p >= 0.36) for (const [a0, b0, a1, b1] of [[-hu, -hv, hu, -hv], [hu, -hv, hu, hv], [hu, hv, -hu, hv], [-hu, hv, -hu, -hv]] as const) {
      beam(o, [a0 - Math.sign(a0) * inset, top - 0.1, b0 - Math.sign(b0) * inset], [a1 - Math.sign(a1) * inset, top - 0.1, b1 - Math.sign(b1) * inset], 0.09, timber);
    }
  }
  // The rafters, pair by pair along the ridge, then the ridge beam.
  if (p >= 0.7) {
    const alongU = b.ridgeAlongU, P = alongU ? hu : (S.back - S.front) / 2, Q = alongU ? (S.back - S.front) / 2 : hu, mid = (S.front + S.back) / 2;
    const at = (pp: number, q: number): [number, number] => (alongU ? [pp, mid + q] : [q, mid + pp]);
    const below = b.cover === 'thatch' ? 0.48 : 0.24, n = Math.max(2, Math.round((2 * P) / 0.7) + 1), set = Math.ceil(n * span(p, 0.7, 0.8));
    for (let k = 0; k < set; k++) {
      const pp = -P + 0.15 + (k * (2 * P - 0.3)) / (n - 1);
      for (const side of [-1, 1]) {
        const [a0, b0] = at(pp, side * (Q + 0.45)), [a1, b1] = at(pp, 0);
        beam(o, [a0, roofAt(b, S, a0, b0) - below, b0], [a1, roofAt(b, S, a1, b1) - below, b1], 0.07, timber);
      }
    }
    if (p >= 0.8) {
      const [a0, b0] = at(-P, 0), [a1, b1] = at(P, 0);
      beam(o, [a0, roofAt(b, S, a0, b0) - below, b0], [a1, roofAt(b, S, a1, b1) - below, b1], 0.09, timber);
    }
  }
  // What is still to go in: a stack of logs, for stone a heap of blocks too, shrinking as the work goes on.
  const logs = Math.ceil(9 * (1 - span(p, 0.1, 0.85))), len = Math.min(hv, 2.2), pa = hu + m + 0.4, pg = local(pa + 0.5, 0);
  for (let k = 0, row = 0, inRow = 0; k < logs; k++) {
    const a = pa + (inRow + row * 0.5) * 0.3, y = pg + 0.14 + row * 0.25;
    beam(o, [a, y, -len], [a, y, len], 0.13, LOG);
    if (++inRow >= 4 - row) { row++; inRow = 0; }
  }
  if (stone) {
    const blocks = Math.ceil(14 * (1 - span(p, 0.12, 0.72))), sa = -hu - m - 0.5, sg = local(sa - 0.6, 0);
    for (let k = 0; k < blocks; k++) {
      const row = k < 7 ? 0 : k < 12 ? 1 : 2, i = row === 0 ? k : row === 1 ? k - 7 : k - 12, a = sa - (row % 2) * 0.25 - 0.45 * (i % 2), bb = -1.4 + 0.45 * i + row * 0.2, y = sg + row * 0.34;
      o.box(a - 0.22, a + 0.22, y, y + 0.34, bb - 0.2, bb + 0.2, BuildingMat.Rubble, S.look.stone, true);
    }
  }
  return mergeMeshes([built, mergeOuts([o])]);
}

/**
 * An elf's flet: a platform `w` × `l` at `up` metres on four posts, a rail round it, a light roof of bark shingles
 * `h` metres over it rising to a point, and a ladder up; at `p` (0..1) of its building: the posts one by one (to
 * 0.3), the platform board by board (to 0.55), the rail (to 0.65), the roof's four hip poles (to 0.75), the ladder
 * (to 0.8), the shingles from the eaves up (to 1). In the frame of the hut (u across, v along), relative to `origin`.
 */
function flet(x: number, z: number, ux: number, uz: number, vx: number, vz: number, w: number, l: number, h: number, up: number, ground: Ground, origin: [number, number, number], p: number): BuildingMesh {
  const y = ground(x, z), o = new Out(new Frame({ cx: x, cz: z, ux, uz, vx, vz, y }, origin)), a = w / 2, b = l / 2, top = up + 0.25;
  const posts = [[-a + 0.3, -b + 0.3], [a - 0.3, -b + 0.3], [a - 0.3, b - 0.3], [-a + 0.3, b - 0.3]] as const;
  const eave = top + 1.1, peak = eave + h + 0.8, e = 0.35;
  for (let k = 0; k < Math.ceil(4 * span(p, 0, 0.3)); k++) beam(o, [posts[k]![0], -0.3, posts[k]![1]], [posts[k]![0], eave, posts[k]![1]], 0.14, POST);
  const deck = span(p, 0.3, 0.55);
  if (deck > 0) o.box(-a, -a + 2 * a * Math.ceil(deck * 12) / 12, up, top, -b, b, BuildingMat.Oak, DECK, true);
  const sides = [[[-a, -b], [a, -b]], [[a, -b], [a, b]], [[a, b], [-a, b]], [[-a, b], [-a, -b]]] as const;
  for (let k = 0; k < Math.ceil(4 * span(p, 0.55, 0.65)); k++) beam(o, [sides[k]![0][0], top + 0.9, sides[k]![0][1]], [sides[k]![1][0], top + 0.9, sides[k]![1][1]], 0.05, POST);
  const corners = [[-a - e, -b - e], [a + e, -b - e], [a + e, b + e], [-a - e, b + e]] as const;
  for (let k = 0; k < Math.ceil(4 * span(p, 0.65, 0.75)); k++) beam(o, [corners[k]![0] * 0.9, eave + 0.05, corners[k]![1] * 0.9], [0, peak - 0.1, 0], 0.06, POST);
  if (p >= 0.8) {
    // The ladder: two rails from the ground to the platform's edge, a rung every 30 cm.
    const g = ground(x - vx * (b + 1.2), z - vz * (b + 1.2)) - y;
    for (const s of [-0.25, 0.25]) beam(o, [s, g, -b - 1.2], [s, top + 0.5, -b], 0.03, POST);
    for (let r = 0.3; r < top - g; r += 0.3) { const f = r / (top + 0.5 - g); beam(o, [-0.25, g + r, -b - 1.2 * (1 - f)], [0.25, g + r, -b - 1.2 * (1 - f)], 0.02, POST); }
  }
  const roof = new Out(new Frame({ cx: x, cz: z, ux, uz, vx, vz, y }, origin));
  for (let k = 0; k < 4; k++) {
    const [a0, b0] = corners[k]!, [a1, b1] = corners[(k + 1) % 4]!, nx = (a0 + a1) / 2, nz = (b0 + b1) / 2, len = Math.hypot(nx, nz);
    const n = [nx / len, (Math.abs(nx) + Math.abs(nz)) / (peak - eave), nz / len];
    roof.tri([[a0, eave, b0], [a1, eave, b1], [0, peak, 0]], n, [[0, 0], [1, 0], [0.5, 1]], BuildingMat.Shingle, ROOF);
  }
  const shingles = p < 0.8 ? -Infinity : eave + (peak - eave + 0.01) * span(p, 0.8, 1);
  return mergeMeshes([mergeOuts([o]), clipBelow(mergeOuts([roof]), y - origin[1], () => shingles)]);
}

/**
 * The triangles of `m` below the height `cut` allows each (m over `y0`; from its material, its normal's up part
 * and its lowest point), those across it cut along it.
 */
function clipBelow(m: BuildingMesh, y0: number, cut: (mat: number, ny: number, low: number) => number): BuildingMesh {
  const pos: number[] = [], nrm: number[] = [], mat: number[] = [], tint: number[] = [];
  const P = m.position, N = m.normal, I = m.index;
  const put = (i: number, j: number, f: number): void => {
    for (let c = 0; c < 3; c++) {
      pos.push(P[i * 3 + c]! + (P[j * 3 + c]! - P[i * 3 + c]!) * f);
      nrm.push(N[i * 3 + c]! + (N[j * 3 + c]! - N[i * 3 + c]!) * f);
      tint.push(m.tint[i * 3 + c]!);
    }
    mat.push(m.mat[i]!);
  };
  const ys = [0, 0, 0], kept: [number, number, number][] = [];
  for (let t = 0; t < I.length; t += 3) {
    const v = [I[t]!, I[t + 1]!, I[t + 2]!];
    for (let k = 0; k < 3; k++) ys[k] = P[v[k]! * 3 + 1]! - y0;
    const h = cut(m.mat[v[0]!]!, N[v[0]! * 3 + 1]!, Math.min(ys[0]!, ys[1]!, ys[2]!));
    if (ys[0]! > h && ys[1]! > h && ys[2]! > h) continue;
    // The polygon below the cut (Sutherland–Hodgman against one plane): 3 or 4 corners, as (from, to, share).
    kept.length = 0;
    for (let k = 0; k < 3; k++) {
      const a = v[k]!, b = v[(k + 1) % 3]!, ya = ys[k]!, yb = ys[(k + 1) % 3]!;
      if (ya <= h) kept.push([a, a, 0]);
      if ((ya <= h) !== (yb <= h)) kept.push([a, b, (h - ya) / (yb - ya)]);
    }
    for (let k = 1; k + 1 < kept.length; k++) for (const c of [kept[0]!, kept[k]!, kept[k + 1]!]) put(c[0], c[1], c[2]);
  }
  const n = mat.length, index = new Uint32Array(n);
  for (let i = 0; i < n; i++) index[i] = i;
  return { position: Float32Array.from(pos), normal: Float32Array.from(nrm), uv: new Float32Array(n * 2), mat: Uint8Array.from(mat), tint: Uint8Array.from(tint), index };
}

/** Meshes relative to the same origin as one. */
function mergeMeshes(meshes: readonly BuildingMesh[]): BuildingMesh {
  let nv = 0, ni = 0;
  for (const m of meshes) { nv += m.mat.length; ni += m.index.length; }
  const out: BuildingMesh = { position: new Float32Array(nv * 3), normal: new Float32Array(nv * 3), uv: new Float32Array(nv * 2), mat: new Uint8Array(nv), tint: new Uint8Array(nv * 3), index: new Uint32Array(ni) };
  let v = 0, i = 0;
  for (const m of meshes) {
    out.position.set(m.position, v * 3); out.normal.set(m.normal, v * 3); out.uv.set(m.uv, v * 2); out.mat.set(m.mat, v); out.tint.set(m.tint, v * 3);
    for (let k = 0; k < m.index.length; k++) out.index[i + k] = m.index[k]! + v;
    v += m.mat.length; i += m.index.length;
  }
  return out;
}
