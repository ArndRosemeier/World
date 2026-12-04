/**
 * What the eye sees of the simulation: a marker per place, one per agent, one per animal and one per person, and the
 * peoples' huts, standing on the ground (terrain.ts), read straight from the shared state each frame at the display
 * time (agents' and bodies' legs are in closed form, so any time can be drawn). An animal's marker is a block of its
 * kind's size and colour (species.ts), turned the way it goes; a bird's is up in the air while it flies. A person's is
 * a post of its people's height and colour (peoples.ts), a child's smaller; a hut a block of its people's kind (a
 * longhouse long, a smial low, an elf's flet up in the trees). Near the eye the people round the point it looks at are
 * Actors' bodies instead of posts (figures.ts); the library's animal models near the eye come later (docs/BOARD.md).
 */
import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, InstancedBufferAttribute, InstancedMesh, Mesh, RingGeometry } from 'three/webgpu';
import type { Link } from '../host/link';
import { ACT, aliveAt, CONSUMED, dragonAt, FLEE_SECONDS, movingAt, NEEDS, PEOPLES, positionAt, siteStandsAt, RUNNING, SPECIES, stockAt, TRAVEL, WALKING, WANDER, YEAR, type SimState } from '../sim';
import type { Ground } from './camera';
import type { FolkFigures } from './figures';
import { MARKER } from './materials';

// Colours picked by eye, in sRGB (three's Color(hex) converts them to linear).
const AGENT_IDLE = new Color('#e4ddcc');
const AGENT_ROAM = new Color('#b9b195');
/** Per need: walking to meet it, and meeting it. */
const AGENT_ERRAND = [new Color('#4b9be0'), new Color('#e0683f'), new Color('#9a7bd0')];
const AGENT_ACT = [new Color('#9fd0ff'), new Color('#ffb08a'), new Color('#d2c2ff')];
/** Per place kind (sim/state.ts `KIND`), and a used-up place; the 2D map (map.ts) draws them the same. */
export const PLACE_COLOURS = ['#2a74c4', '#c2402a', '#7a5a3a'] as const;
export const PLACE_EMPTY_COLOUR = '#3b2b25';
const PLACE = PLACE_COLOURS.map((h) => new Color(h));
const PLACE_EMPTY = new Color(PLACE_EMPTY_COLOUR);
/** Running from a dragon; the dragon and the reach of its fright. */
const AGENT_FLEE = new Color('#ff2a1f');
const DRAGON = new Color('#3a0d0a');
const DRAGON_REACH = new Color('#e0402a');
/** How high above the ground the dragons fly, metres. */
const DRAGON_ALTITUDE = 80;
/** Each kind's colour (sRGB in species.ts; three's Color(hex) converts it), and how high its birds fly, metres. */
const ANIMAL = SPECIES.map((sp) => new Color(sp.colour));
const BIRD_ALTITUDE = 25;
/** Each people's colour, and its huts' (its colour in the brown of wood, stone and turf). */
const FOLK = PEOPLES.map((pe) => new Color(pe.colour));
const HUT = PEOPLES.map((pe) => new Color(pe.colour).lerp(new Color('#6b5a44'), 0.55));
/** Each people's hut: width, height, length (m), and how high it stands (an elf's flet is up in the trees). */
const HUT_SHAPE: Readonly<Record<string, readonly [number, number, number, number]>> = {
  human: [4, 3, 5, 0], dwarf: [5, 3.5, 5, 0], elf: [4, 1, 4, 7], halfling: [5, 1.6, 5, 0], orc: [5, 3.5, 11, 0],
};
const HUTS = PEOPLES.map((pe) => {
  const shape = HUT_SHAPE[pe.key];
  if (!shape) throw new Error(`view: no hut shape for the ${pe.plural}`);
  return shape;
});
/** At most this many huts are drawn. */
const MAX_HUTS = 8_192;

/**
 * How much a marker of `size` metres across is enlarged so it stays about `pixels` wide when the eye is `height`
 * metres up (a 50 degree view about 800 pixels tall sees about 0.00117 m per pixel per metre of height).
 */
export function markerScale(height: number, size: number, pixels: number): number {
  return Math.max(1, (height * 0.00117 * pixels * farShrink(height)) / size);
}

/**
 * From high up the land is the picture: markers shrink from their full size at FULL_UP metres up to a third of it at
 * 60 km (else 2,000 places and 10,000 people hide the peninsula from the farthest eye).
 */
const FULL_UP = 8_000;
export function farShrink(height: number): number {
  return height <= FULL_UP ? 1 : Math.max(1 / 3, (FULL_UP / height) ** 0.55);
}

export class WorldView {
  readonly agents: InstancedMesh;
  readonly places: InstancedMesh;
  /** A dart per dragon, and a ring as wide as its fright; folded away while it is not in the air. */
  readonly dragons: InstancedMesh;
  readonly reach: InstancedMesh;
  /** A block per living animal (the living packed at the front: `count`). */
  readonly animals: InstancedMesh;
  /** A post per living person, and a block per hut (packed at the front). */
  readonly folk: InstancedMesh;
  readonly huts: InstancedMesh;
  /** The people near the eye as bodies, once they are built (main.ts builds them the first time the eye comes near). */
  figures: FolkFigures | null = null;
  /** Agents running from a dragon at the last update; animals, people and huts drawn. */
  frightened = 0;
  animalsShown = 0;
  folkShown = 0;
  hutsShown = 0;
  private readonly pos = new Float64Array(2);
  private readonly scales = new Float64Array(SPECIES.length);
  private readonly ahead = new Float64Array(2);
  private placesShownAt = -Infinity;
  private placesScale = -1;
  private placesGround = -1;

  /** `ground`: the ground's height as drawn, which the markers stand on. */
  constructor(private readonly state: SimState, private readonly link: Link, private readonly ground: Ground) {
    const person = new CylinderGeometry(0.28, 0.32, 1.8, 6).translate(0, 0.9, 0);
    this.agents = new InstancedMesh(person, MARKER.make(), state.agentCount);
    this.agents.instanceColor = new InstancedBufferAttribute(new Float32Array(state.agentCount * 3), 3);
    this.agents.frustumCulled = false;

    const disc = new CylinderGeometry(4, 4, 0.3, 14).translate(0, 0.15, 0);
    this.places = new InstancedMesh(disc, MARKER.make(), state.placeCount);
    this.places.instanceColor = new InstancedBufferAttribute(new Float32Array(state.placeCount * 3), 3);
    this.places.frustumCulled = false;

    const block = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.animals = new InstancedMesh(block, MARKER.make(), Math.max(1, state.animalSlots));
    this.animals.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(1, state.animalSlots) * 3), 3);
    this.animals.frustumCulled = false;
    this.animals.count = 0;

    this.folk = new InstancedMesh(person, MARKER.make(), Math.max(1, state.personSlots));
    this.folk.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(1, state.personSlots) * 3), 3);
    this.folk.frustumCulled = false;
    this.folk.count = 0;
    this.huts = new InstancedMesh(block, MARKER.make(), MAX_HUTS);
    this.huts.instanceColor = new InstancedBufferAttribute(new Float32Array(MAX_HUTS * 3), 3);
    this.huts.frustumCulled = false;
    this.huts.count = 0;

    const n = Math.max(1, state.dragonCount);
    const dart = new ConeGeometry(5, 24, 3).rotateX(Math.PI / 2);
    this.dragons = new InstancedMesh(dart, MARKER.make(), n);
    this.reach = new InstancedMesh(new RingGeometry(0.95, 1, 128).rotateX(-Math.PI / 2), MARKER.make(), n);
    for (const mesh of [this.dragons, this.reach]) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(n * 3), 3);
      const col = mesh === this.dragons ? DRAGON : DRAGON_REACH;
      for (let k = 0; k < n; k++) col.toArray(mesh.instanceColor.array, k * 3);
      mesh.frustumCulled = false;
      mesh.count = state.dragonCount;
    }
  }

  /** Everything to add to the scene. */
  /** The meshes to add to the stage (an instanced mesh of none cannot be drawn: a world without agents has no agents' mesh). */
  meshes(): Mesh[] {
    return [
      this.places, ...(this.state.agentCount ? [this.agents] : []), ...(this.state.animalSlots ? [this.animals] : []), ...(this.state.personSlots ? [this.folk, this.huts] : []),
      ...(this.state.dragonCount ? [this.dragons, this.reach] : []),
    ];
  }

  /**
   * Moves every marker to game time `t`; `ground` counts changes of the ground (the places stand again when it
   * changed); the eye looks at (`focusX`, `focusZ`) from `eyeDist` metres (the figures go round that point). Returns
   * whether the read of the state was clean (no commit meanwhile).
   */
  update(t: number, eyeHeight: number, ground: number, focusX: number, focusZ: number, eyeDist: number): boolean {
    const s = markerScale(eyeHeight, 0.6, 4), ps = markerScale(eyeHeight, 8, 5);
    const clean = this.link.readConsistent(() => {
      this.readAgents(t, s); this.readAnimals(t, eyeHeight);
      this.figures?.place(this.state, t, focusX, focusZ, eyeDist, this.ground);
      this.readFolk(t, eyeHeight); this.readHuts(t, eyeHeight);
    });
    for (const mesh of [this.agents, this.animals, this.folk, this.huts]) {
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor!.needsUpdate = true;
    }
    if (this.state.dragonCount) this.readDragons(t, markerScale(eyeHeight, 24, 30));
    // Places change slowly: their stock is drawn twice a game hour, or when the scale changes.
    if (Math.abs(t - this.placesShownAt) > 1_800 || ps !== this.placesScale || ground !== this.placesGround) {
      this.readPlaces(t, ps);
      this.placesShownAt = t; this.placesScale = ps; this.placesGround = ground;
      this.places.instanceMatrix.needsUpdate = true;
      this.places.instanceColor!.needsUpdate = true;
    }
    return clean;
  }

  private readAgents(t: number, s: number): void {
    const a = this.state.agents, alarm = this.state.minds.alarm;
    const m = this.agents.instanceMatrix.array as Float32Array, c = this.agents.instanceColor!.array as Float32Array;
    let frightened = 0;
    for (let i = 0; i < this.state.agentCount; i++) {
      positionAt(a, i, t, this.pos);
      const x = this.pos[0]!, z = this.pos[1]!;
      writeMatrix(m, i, x, z, s, this.ground(x, z));
      const mode = a.mode[i]!, act = a.act[i]!;
      const fled = alarm[i]! <= t && t - alarm[i]! < FLEE_SECONDS;
      if (fled) frightened++;
      const col = fled ? AGENT_FLEE : act === WANDER || act >= NEEDS ? (mode === TRAVEL ? AGENT_ROAM : AGENT_IDLE) : mode === ACT ? AGENT_ACT[act]! : AGENT_ERRAND[act]!;
      c[i * 3] = col.r; c[i * 3 + 1] = col.g; c[i * 3 + 2] = col.b;
    }
    this.frightened = frightened;
  }

  /** The living animals at `t`: a block of their kind's size (enlarged with the eye's height), turned along their leg. */
  private readAnimals(t: number, eyeHeight: number): void {
    const st = this.state, A = st.animals, B = st.bodies, m = this.animals.instanceMatrix.array as Float32Array, c = this.animals.instanceColor!.array as Float32Array;
    for (let s = 0; s < SPECIES.length; s++) this.scales[s] = markerScale(eyeHeight, SPECIES[s]!.length, 5);
    let n = 0;
    for (let i = 0; i < st.animalSlots; i++) {
      if (!aliveAt(A.species, A, i, t)) continue;
      const s = A.species[i]!, sp = SPECIES[s]!, k = this.scales[s]!;
      positionAt(B, i, t, this.pos);
      const x = this.pos[0]!, z = this.pos[1]!, dx = B.x1[i]! - B.x0[i]!, dz = B.z1[i]! - B.z0[i]!;
      const mode = B.mode[i]!, flying = sp.flies && (mode === RUNNING || (mode === WALKING && movingAt(B, i, t)));
      const yaw = dx * dx + dz * dz > 1e-6 ? Math.atan2(dx, dz) : 0;
      writeBlock(m, n, x, z, sp.length * 0.35 * k, sp.height * k, sp.length * k, this.ground(x, z) + (flying ? BIRD_ALTITUDE : 0), yaw);
      const col = ANIMAL[s]!;
      c[n * 3] = col.r; c[n * 3 + 1] = col.g; c[n * 3 + 2] = col.b;
      n++;
    }
    this.animals.count = n;
    this.animalsShown = n;
  }

  /** The living people at `t` not drawn as figures: a post of their people's height (a child's smaller), enlarged with the eye's height. */
  private readFolk(t: number, eyeHeight: number): void {
    const st = this.state, P = st.persons, m = this.folk.instanceMatrix.array as Float32Array, c = this.folk.instanceColor!.array as Float32Array;
    const k = markerScale(eyeHeight, 0.6, 4), figured = this.figures?.shown;
    let n = 0;
    for (let i = 0; i < st.clock.folkTop[0]!; i++) {
      if (!aliveAt(P.people, P, i, t) || figured?.[i]) continue;
      const p = P.people[i]!, pe = PEOPLES[p]!, grown = Math.min(1, (t - P.born[i]!) / YEAR / pe.maturity);
      positionAt(st.folk, i, t, this.pos);
      const x = this.pos[0]!, z = this.pos[1]!, h = (pe.height / 1.8) * (0.45 + 0.55 * grown);
      writeBlock(m, n, x, z, k, h * k, k, this.ground(x, z), 0);
      const col = FOLK[p]!;
      c[n * 3] = col.r; c[n * 3 + 1] = col.g; c[n * 3 + 2] = col.b;
      n++;
    }
    this.folk.count = n;
    this.folkShown = n;
  }

  /** The huts of the peoples' sites at `t`: round each site's middle, a block each of its people's shape. */
  private readHuts(t: number, eyeHeight: number): void {
    const st = this.state, S = st.sites, m = this.huts.instanceMatrix.array as Float32Array, c = this.huts.instanceColor!.array as Float32Array;
    const k = markerScale(eyeHeight, 5, 4);
    let n = 0;
    for (let s = 0; s < st.siteSlots && n < MAX_HUTS; s++) {
      if (!siteStandsAt(S, s, t)) continue;
      const p = S.people[s]!, [w, h, l, up] = HUTS[p]!, col = HUT[p]!;
      for (let q = 0; q < S.huts[s]! && n < MAX_HUTS; q++) {
        // A sunflower's spiral: each hut a golden angle on from the last, farther out as there are more.
        const a = q * 2.399963, r = (6 + 7 * Math.sqrt(q)) * Math.min(k, 3), x = S.x[s]! + r * Math.cos(a), z = S.z[s]! + r * Math.sin(a);
        writeBlock(m, n, x, z, w * k, h * k, l * k, this.ground(x, z) + up, a);
        c[n * 3] = col.r; c[n * 3 + 1] = col.g; c[n * 3 + 2] = col.b;
        n++;
      }
    }
    this.huts.count = n;
    this.hutsShown = n;
  }

  /** The dragons in the air at `t`, heading along their flight, and the reach of their fright around them. */
  private readDragons(t: number, s: number): void {
    const d = this.dragons.instanceMatrix.array as Float32Array, r = this.reach.instanceMatrix.array as Float32Array;
    for (let k = 0; k < this.state.dragonCount; k++) {
      const flying = dragonAt(this.state, k, t, this.pos);
      dragonAt(this.state, k, t + 60, this.ahead);
      const yaw = Math.atan2(this.ahead[0]! - this.pos[0]!, this.ahead[1]! - this.pos[1]!);
      const x = this.pos[0]!, z = this.pos[1]!, y = this.ground(x, z);
      writeMatrix(d, k, x, z, flying ? s : 0, y + DRAGON_ALTITUDE, yaw);
      writeMatrix(r, k, x, z, flying ? this.state.dragons.radius[k]! : 0, y + 2);
    }
    this.dragons.instanceMatrix.needsUpdate = true;
    this.reach.instanceMatrix.needsUpdate = true;
  }

  private readPlaces(t: number, s: number): void {
    const p = this.state.places, m = this.places.instanceMatrix.array as Float32Array, c = this.places.instanceColor!.array as Float32Array;
    for (let j = 0; j < this.state.placeCount; j++) {
      writeMatrix(m, j, p.x[j]!, p.z[j]!, s, this.ground(p.x[j]!, p.z[j]!));
      const k = p.kind[j]!;
      const col = CONSUMED[k] && stockAt(p, j, t) < 1 ? PLACE_EMPTY : PLACE[k]!;
      c[j * 3] = col.r; c[j * 3 + 1] = col.g; c[j * 3 + 2] = col.b;
    }
  }
}

/** A uniform scale, a turn about +Y (`yaw`, from +Z towards +X) and a translation, column-major, at instance `i`. */
function writeMatrix(m: Float32Array, i: number, x: number, z: number, s: number, y = 0, yaw = 0): void {
  writeBlock(m, i, x, z, s, s, s, y, yaw);
}

/** A block `w` wide, `h` high and `l` long (x, y, z before the turn), turned by `yaw` about +Y and moved, column-major, at instance `i`. */
function writeBlock(m: Float32Array, i: number, x: number, z: number, w: number, h: number, l: number, y: number, yaw: number): void {
  const o = i * 16, c = Math.cos(yaw), n = Math.sin(yaw);
  m[o] = c * w; m[o + 1] = 0; m[o + 2] = -n * w; m[o + 3] = 0;
  m[o + 4] = 0; m[o + 5] = h; m[o + 6] = 0; m[o + 7] = 0;
  m[o + 8] = n * l; m[o + 9] = 0; m[o + 10] = c * l; m[o + 11] = 0;
  m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
}
