/**
 * What the eye sees of the simulation: a marker per place, one per agent, one per animal and one per person, and the
 * peoples' huts, standing on the ground (terrain.ts), read straight from the shared state each frame at the display
 * time (agents' and bodies' legs are in closed form, so any time can be drawn). An animal's marker is a block of its
 * kind's size and colour (species.ts), turned the way it goes; a bird's is up in the air while it flies. A person's is
 * a post of its people's height and colour (peoples.ts), a child's smaller; a hut a block of its people's kind (a
 * longhouse long, a smial low, an elf's flet up in the trees). Near the eye the people round the point it looks at are
 * Actors' bodies instead of posts (figures.ts), the animals there the library's animals (beasts.ts), and the huts there
 * houses (huts.ts). From high up the people's and animals' markers give way to the overlays' glowing
 * dots (overlay.ts), and the testbed's places are drawn only while their overlay is shown.
 */
import { writeBlock, writeRange, writeScaled, writeTint, type SurfaceDraw } from '@futuremagic/stage';
import { BoxGeometry, Color, ConeGeometry, CylinderGeometry, Mesh, RingGeometry, type BufferGeometry } from 'three/webgpu';
import type { Link } from '../host/link';
import { ACT, hutSpot, CONSUMED, dragonAt, eachAnimal, eachPerson, FLEE_SECONDS, headingOf, heightAt, indoorsAt, NEEDS, PEOPLES, positionAt, siteStandsAt, SPECIES, stockAt, TRAVEL, WANDER, YEAR, type SimState } from '../sim';
import type { Ground } from './camera';
import type { AnimalFigures } from './beasts';
import type { FolkFigures } from './figures';
import type { HutModels } from './huts';
import { MARKER_LOOK } from './looks';
import { SURFACE_TABLES } from './materials';
import { OverlayView, PLACES } from './overlay';
import { TREES_REACH } from './trees';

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
/** Each kind's colour (sRGB in species.ts; three's Color(hex) converts it). */
const ANIMAL = SPECIES.map((sp) => new Color(sp.colour));
/** Each people's colour, and its huts' (its colour in the brown of wood, stone and turf). */
const FOLK = PEOPLES.map((pe) => new Color(pe.colour));
const HUT = PEOPLES.map((pe) => new Color(pe.colour).lerp(new Color('#6b5a44'), 0.55));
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

/** Markers of one shape, drawn by the surface in the marker look, coloured per instance. */
function markers(shape: BufferGeometry, capacity: number): SurfaceDraw {
  return SURFACE_TABLES.draw([{ geometry: shape, look: MARKER_LOOK }], Math.max(1, capacity));
}

export class WorldView {
  readonly agents: SurfaceDraw;
  readonly places: SurfaceDraw;
  /** A dart per dragon, and a ring as wide as its fright; folded away while it is not in the air. */
  readonly dragons: SurfaceDraw;
  readonly reach: SurfaceDraw;
  /** A block per living animal (the living packed at the front: `count`). */
  readonly animals: SurfaceDraw;
  /** A post per living person, and a block per hut (packed at the front). */
  readonly folk: SurfaceDraw;
  readonly huts: SurfaceDraw;
  /** The people near the eye as bodies, once they are built (main.ts builds them the first time the eye comes near). */
  figures: FolkFigures | null = null;
  /** The animals near the eye as the library's animals (beasts.ts); the view draws no blocks for them. */
  beasts: AnimalFigures | null = null;
  /** The huts near the eye as models (huts.ts); the view draws no blocks for the sites they show. */
  hutModels: HutModels | null = null;
  /** Agents running from a dragon at the last update; animals, people and huts drawn. */
  frightened = 0;
  animalsShown = 0;
  folkShown = 0;
  /** People asleep in their huts at the last update (drawn neither as bodies nor as posts: folk.ts `indoorsAt`). */
  folkIndoors = 0;
  hutsShown = 0;
  private readonly pos = new Float64Array(2);
  private readonly scales = new Float64Array(SPECIES.length);
  private readonly ahead = new Float64Array(2);
  private readonly spot = new Float64Array(3);
  private placesShownAt = -Infinity;
  private placesScale = -1;
  private placesGround = -1;

  /** `ground`: the ground's height as drawn, which the markers stand on; `overlays`: which overlays are shown. */
  constructor(private readonly state: SimState, private readonly link: Link, private readonly ground: Ground, private readonly overlays: OverlayView) {
    const person = new CylinderGeometry(0.28, 0.32, 1.8, 6).translate(0, 0.9, 0);
    this.agents = markers(person, state.agentCount);
    this.agents.count = state.agentCount;
    this.places = markers(new CylinderGeometry(4, 4, 0.3, 14).translate(0, 0.15, 0), state.placeCount);
    const block = new BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    this.animals = markers(block, state.animalSlots);
    this.folk = markers(person, state.personSlots);
    this.huts = markers(block, MAX_HUTS);

    const n = state.dragonCount;
    this.dragons = markers(new ConeGeometry(5, 24, 3).rotateX(Math.PI / 2), n);
    this.reach = markers(new RingGeometry(0.95, 1, 128).rotateX(-Math.PI / 2), n);
    for (const draw of [this.dragons, this.reach]) {
      const col = draw === this.dragons ? DRAGON : DRAGON_REACH;
      for (let k = 0; k < n; k++) paint(draw.data, k, col);
      draw.count = n;
    }
  }

  /** The meshes to add to the stage (an instanced mesh of none cannot be drawn: a world without agents has no agents' mesh). */
  meshes(): Mesh[] {
    return [
      this.places, ...(this.state.agentCount ? [this.agents] : []), ...(this.state.animalSlots ? [this.animals] : []), ...(this.state.personSlots ? [this.folk, this.huts] : []),
      ...(this.state.dragonCount ? [this.dragons, this.reach] : []),
    ].map((draw) => draw.mesh);
  }

  /**
   * Moves every marker to game time `t`; `ground` counts changes of the ground (the places stand again when it
   * changed); the eye looks at (`focusX`, `focusZ`) from `eyeDist` metres (the figures go round that point). Returns
   * whether the read of the state was clean (no commit meanwhile).
   */
  update(t: number, eyeHeight: number, ground: number, focusX: number, focusZ: number, eyeDist: number): boolean {
    const s = markerScale(eyeHeight, 0.6, 4), ps = markerScale(eyeHeight, 8, 5);
    const clean = this.link.readConsistent(() => {
      this.readAgents(t, s); this.readAnimals(t, eyeHeight, focusX, focusZ, eyeDist);
      this.figures?.place(this.state, t, focusX, focusZ, eyeDist, this.ground);
      this.hutModels?.place(this.state, t, focusX, focusZ, eyeDist, this.ground, ground);
      this.readFolk(t, eyeHeight); this.readHuts(t, eyeHeight);
    });
    this.giveWay(eyeHeight);
    for (const draw of [this.agents, this.animals, this.folk, this.huts]) draw.send();
    if (this.state.dragonCount) this.readDragons(t, markerScale(eyeHeight, 24, 30));
    // Places change slowly: their stock is drawn twice a game hour, or when the scale changes.
    if (Math.abs(t - this.placesShownAt) > 1_800 || ps !== this.placesScale || ground !== this.placesGround) {
      this.readPlaces(t, ps);
      this.placesShownAt = t; this.placesScale = ps; this.placesGround = ground;
      this.places.send();
    }
    return clean;
  }

  /**
   * From high up the overlays' dots stand for the people and animals (counted still, for the HUD); the testbed's places
   * are drawn while their overlay is shown, near the ground.
   */
  private giveWay(eyeHeight: number): void {
    const far = OverlayView.covers(eyeHeight);
    if (far) this.animals.count = this.folk.count = 0;
    this.places.count = this.overlays.isShown(PLACES.key) && !far ? this.state.placeCount : 0;
  }

  private readAgents(t: number, s: number): void {
    const a = this.state.agents, alarm = this.state.minds.alarm;
    const d = this.agents.data;
    let frightened = 0;
    for (let i = 0; i < this.state.agentCount; i++) {
      positionAt(a, i, t, this.pos);
      const x = this.pos[0]!, z = this.pos[1]!;
      writeScaled(d, i, x, z, s, this.ground(x, z));
      const mode = a.mode[i]!, act = a.act[i]!;
      const fled = alarm[i]! <= t && t - alarm[i]! < FLEE_SECONDS;
      if (fled) frightened++;
      paint(d, i, fled ? AGENT_FLEE : act === WANDER || act >= NEEDS ? (mode === TRAVEL ? AGENT_ROAM : AGENT_IDLE) : mode === ACT ? AGENT_ACT[act]! : AGENT_ERRAND[act]!);
    }
    this.frightened = frightened;
  }

  /**
   * The living animals at `t`: those round (`focusX`, `focusZ`) as the library's animals (beasts.ts), the rest a block
   * of their kind's size (enlarged with the eye's height), turned along their leg.
   */
  private readAnimals(t: number, eyeHeight: number, focusX: number, focusZ: number, eyeDist: number): void {
    this.beasts?.place(this.state, t, focusX, focusZ, eyeDist, this.ground);
    const st = this.state, A = st.animals, B = st.bodies, d = this.animals.data, full = this.beasts?.shown;
    for (let s = 0; s < SPECIES.length; s++) this.scales[s] = markerScale(eyeHeight, SPECIES[s]!.length, 5);
    let n = 0;
    eachAnimal(st, t, this.pos, (i) => {
      if (full?.[i]) return;
      const s = A.species[i]!, sp = SPECIES[s]!, k = this.scales[s]!;
      const x = this.pos[0]!, z = this.pos[1]!, yaw = headingOf(B, i, 0);
      writeBlock(d, n, x, z, sp.length * 0.35 * k, sp.height * k, sp.length * k, this.ground(x, z) + heightAt(st, i, t), yaw);
      paint(d, n, ANIMAL[s]!);
      n++;
    });
    this.animals.count = n;
    this.animalsShown = n + (this.beasts?.count ?? 0);
  }

  /** The living people at `t` not drawn as figures: a post of their people's height (a child's smaller), enlarged with the eye's height. */
  private readFolk(t: number, eyeHeight: number): void {
    const st = this.state, P = st.persons, d = this.folk.data;
    const k = markerScale(eyeHeight, 0.6, 4), figured = this.figures?.shown;
    let n = 0, indoors = 0;
    eachPerson(st, t, this.pos, (i) => {
      if (indoorsAt(st, i, t)) { indoors++; return; }
      if (figured?.[i]) return;
      const p = P.people[i]!, pe = PEOPLES[p]!, grown = Math.min(1, (t - P.born[i]!) / YEAR / pe.maturity);
      const x = this.pos[0]!, z = this.pos[1]!, h = (pe.height / 1.8) * (0.45 + 0.55 * grown);
      writeBlock(d, n, x, z, k, h * k, k, this.ground(x, z), 0);
      paint(d, n, FOLK[p]!);
      n++;
    });
    this.folk.count = n;
    this.folkShown = n;
    this.folkIndoors = indoors;
  }

  /**
   * The huts of the peoples' sites at `t` not drawn as models: round each site's middle (`hutSpot`), a block each of
   * its people's shape, as far from the eye as the trees are drawn in 3D (trees.ts `TREES_REACH`): beyond, the woods
   * are painted on the ground, and the huts thin out with the trees rather than stand in them.
   */
  private readHuts(t: number, eyeHeight: number): void {
    const st = this.state, S = st.sites, d = this.huts.data;
    const k = markerScale(eyeHeight, 5, 4), modelled = this.hutModels?.shown;
    let n = 0;
    for (let s = 0; s < st.siteSlots && n < MAX_HUTS; s++) {
      if (!siteStandsAt(S, s, t) || modelled?.[s]) continue;
      const p = S.people[s]!, [w, h, l, up] = PEOPLES[p]!.hutShape, col = HUT[p]!;
      for (let q = 0; q < S.huts[s]! && n < MAX_HUTS; q++) {
        hutSpot(S, s, q, Math.min(k, 3), this.spot);
        const x = this.spot[0]!, z = this.spot[1]!;
        writeBlock(d, n, x, z, w * k, h * k, l * k, this.ground(x, z) + up, this.spot[2]!);
        paint(d, n, col);
        writeRange(d, n, 0, TREES_REACH);
        n++;
      }
    }
    this.huts.count = n;
    this.hutsShown = n + (this.hutModels?.huts ?? 0);
  }

  /** The dragons in the air at `t`, heading along their flight, and the reach of their fright around them. */
  private readDragons(t: number, s: number): void {
    const d = this.dragons.data, r = this.reach.data;
    for (let k = 0; k < this.state.dragonCount; k++) {
      const flying = dragonAt(this.state, k, t, this.pos);
      dragonAt(this.state, k, t + 60, this.ahead);
      const yaw = Math.atan2(this.ahead[0]! - this.pos[0]!, this.ahead[1]! - this.pos[1]!);
      const x = this.pos[0]!, z = this.pos[1]!, y = this.ground(x, z);
      writeScaled(d, k, x, z, flying ? s : 0, y + DRAGON_ALTITUDE, yaw);
      writeScaled(r, k, x, z, flying ? this.state.dragons.radius[k]! : 0, y + 2);
    }
    this.dragons.send();
    this.reach.send();
  }

  private readPlaces(t: number, s: number): void {
    const p = this.state.places, d = this.places.data;
    for (let j = 0; j < this.state.placeCount; j++) {
      writeScaled(d, j, p.x[j]!, p.z[j]!, s, this.ground(p.x[j]!, p.z[j]!));
      const k = p.kind[j]!;
      paint(d, j, CONSUMED[k] && stockAt(p, j, t) < 1 ? PLACE_EMPTY : PLACE[k]!);
    }
  }
}

/** Instance `i`'s tint in a surface draw's floats: a colour picked by eye (three's Color holds it linear). */
function paint(d: Float32Array, i: number, col: Color): void {
  writeTint(d, i, col.r, col.g, col.b);
}
