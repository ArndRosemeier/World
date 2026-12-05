/**
 * The people near the eye as Actors' crowd figures (ledger rows 26 and 33): when the eye comes down to a village, the
 * people round the point it looks at are drawn as bodies of their race (Actors' races by name, peoples.ts `actors`),
 * dressed, each with their own skin, hair and clothes' colours, walking, jogging, working and sitting as their body's
 * mode says; everyone farther off stays a post (view.ts). Children are the adult body with child proportions (Actors'
 * `youth`) and never get anatomy, as Actors requires.
 *
 * A few bodies are baked once (a build per people and sex, and one for its children; a kind per build and dress) and
 * drawn as instances, animated on the GPU (Actors' `buildCrowdFigures`): one draw a kind, whatever the number of
 * people. The pack is Actors' release pack in public/packs (`npm run packs`); the figures are built the first time
 * the eye comes near, not before.
 */
import { buildCrowdFigures, Character, randomConfig, type CrowdKindSpec } from '@actors/generator';
import { RACE_STYLES, type HumanParams, type RaceId, type RGB } from '@actors/human';
import HumanWorker from '@actors/human/worker?worker';
import type { CrowdFigures, CrowdMan } from '@actors/three';
import { nodeMaterials } from '@actors/three/webgpu';
import { deriveSeed, Rng } from '@futuremagic/core';
import { Box3, Color, Quaternion, SRGBColorSpace, Vector3, type WebGPURenderer } from 'three/webgpu';
import { aliveAt, BUILDING, CARRYING, DAY, FELLING, FEMALE, HOUR, hutSpot, indoorsAt, movingAt, nightHour, PEOPLES, positionAt, RESTING, RUNNING, WALKING, WORKING, YEAR, type SimState } from '../sim';
import type { Ground } from './camera';
import { NearEye } from './nearEye';
import { SURFACE_TABLES } from './materials';

/** Where the build serves Actors' pack (`npm run packs` fills public/packs). */
const PACK = `${import.meta.env.BASE_URL}packs/human/manifest.json`;
/** The eye this near the point it looks at (m) draws figures; farther, posts only. */
export const FIGURES_NEAR = 450;
/**
 * The figures are built once the eye comes this near (m): building takes seconds (about 20 s on a CPU-only browser,
 * 17 MB of GPU memory), so it starts before the eye is down.
 */
export const FIGURES_BUILD = 3 * FIGURES_NEAR;
/** People within this of the point the eye looks at get a figure (m); one who has one keeps it a little farther. */
const RANGE = 220, KEEP = 1.15;
/** Clips every build bakes: walking, jogging, working the ground, building, and the ways of resting at the camp. */
const CLIPS = ['walk', 'jog', 'harvest', 'repair (kneeling)', 'interact', 'chop wood', 'walk carrying', 'idle', 'talk', 'arms folded', 'get up from lying'] as const;
/** Asleep on the ground (a camp of no huts): the first moment of getting up from lying, held. */
const ASLEEP = 'get up from lying';
/** At the camp each person rests their own way, and at a hut going up builds their own way (one of these each, by their look's numbers). */
const RESTS = ['idle', 'talk', 'arms folded'] as const;
const BUILDS = ['repair (kneeling)', 'interact'] as const;
/** The pack's walk and jog at their own speed for a body 1.75 m tall (m/s; MasterWorld measured them, src/render/hero/clips.ts). */
const PACE = { walk: 1.4, jog: 3.6 } as const, PACE_HEIGHT = 1.75;
/** Clip rates: no slower than this (a slow walk), no faster than this (a blur). */
const RATE = [0.8, 1.8] as const;
/** Most figures of one kind: grown men and women, and children of each sex. */
const MAX_GROWN = 48, MAX_CHILD = 24;
/** A child's proportions at the youngest (Actors' `youth`: 1 a child of about five, 0.5 of about ten). */
const YOUTH = 0.6;

/** What a people wears: men's and women's garments (Actors' pack ids), the garment groups each person dyes, and the dyes. */
interface Dress {
  readonly men: readonly string[];
  readonly women: readonly string[];
  readonly menTints: readonly (readonly string[])[];
  readonly womenTints: readonly (readonly string[])[];
  /** Dyes (sRGB hex) each dyed group picks from, per group. */
  readonly dyes: readonly (readonly string[])[];
}
const EARTH = ['#7a6a52', '#5e5040', '#8c7b5e', '#4f5a3c', '#6e4a32', '#9a8b6a', '#3f4a52', '#7d3b2a'];
const UNDYED = ['#d8cfba', '#c9bfa5', '#b8ab8c', '#e2dccb'];
const DRESS: Readonly<Record<string, Dress>> = {
  human: {
    men: ['briefs', 'med-tunic', 'med-hose', 'med-belt', 'medieval-boots'], women: ['briefs', 'laced-chemise', 'gored-skirt', 'med-belt', 'medieval-boots'],
    menTints: [['med-tunic'], ['med-hose']], womenTints: [['gored-skirt'], ['laced-chemise']], dyes: [EARTH, UNDYED],
  },
  dwarf: {
    men: ['briefs', 'med-tunic', 'med-hose', 'med-jerkin', 'med-belt', 'leather-boots'], women: ['briefs', 'laced-chemise', 'gored-skirt', 'med-belt', 'leather-boots'],
    menTints: [['med-jerkin'], ['med-tunic', 'med-hose']], womenTints: [['gored-skirt'], ['laced-chemise']], dyes: [['#5a3a28', '#6a4a30', '#3c3a36', '#7a2e24', '#4a5560'], EARTH],
  },
  elf: {
    men: ['briefs', 'med-tunic', 'med-hose', 'med-gambeson', 'med-belt', 'medieval-boots'], women: ['briefs', 'laced-chemise', 'gored-skirt', 'med-belt', 'medieval-boots'],
    menTints: [['med-gambeson'], ['med-tunic', 'med-hose']], womenTints: [['gored-skirt'], ['laced-chemise']], dyes: [['#3e5a3a', '#556b3f', '#6b7a4a', '#4a5a50', '#7a6a3a'], ['#cfd8c0', '#a9b89a', '#d8d2b8']],
  },
  halfling: {
    men: ['briefs', 'med-tunic', 'med-hose', 'med-belt'], women: ['briefs', 'laced-chemise', 'gored-skirt', 'med-belt'],
    menTints: [['med-tunic'], ['med-hose']], womenTints: [['gored-skirt'], ['laced-chemise']], dyes: [['#a8742e', '#6f8a3a', '#b5563a', '#c9a24a', '#5a7a5a'], UNDYED],
  },
  orc: {
    men: ['briefs', 'med-tunic', 'med-hose', 'med-jerkin', 'med-belt', 'leather-boots'], women: ['briefs', 'laced-chemise', 'gored-skirt', 'med-belt', 'leather-boots'],
    menTints: [['med-jerkin'], ['med-tunic', 'med-hose']], womenTints: [['gored-skirt'], ['laced-chemise']], dyes: [['#3a2c22', '#4a3a2a', '#2e2a26', '#5a2a20'], ['#6a5a40', '#5a4a36', '#7a6a4c']],
  },
};

/** The kinds of one people: grown man, grown woman, boy, girl (each a kind on its own build but the children's, which share one). */
interface PeopleKinds {
  readonly kinds: readonly [string, string, string, string];
  /** Hairstyles each kind may show (none for a kind without hair options). */
  readonly hair: readonly (readonly string[])[];
  /** Height of each kind's figure as baked (m), to scale it to a person's height. */
  readonly heights: number[];
}

/** A person's figure: their man (Actors' word for an instance), what it plays, which way it faced last, and their own height and way of resting. */
interface Shown {
  man: CrowdMan;
  kind: number;
  /** The clip they play ('' until their first: it starts at once, without a fade, so a paused world shows it too). */
  clip: string;
  /** Where in a looping clip they start, 0..1 of a few seconds (crowds do not move in step). */
  phase: number;
  yaw: number;
  own: number;
  rest: string;
  build: string;
}

export class FolkFigures {
  /** Per person slot: 1 while drawn as a figure (the view draws no post for them). */
  shown = new Uint8Array(0);
  /** Figures drawn at the last placing. */
  count = 0;
  private readonly by = new Map<number, Shown>();
  private readonly pos = new Float64Array(2);
  private readonly hut = new Float64Array(3);
  private readonly near = new NearEye();
  private readonly at = new Vector3();
  private readonly turn = new Quaternion();
  private readonly size = new Vector3();
  private readonly up = new Vector3(0, 1, 0);

  private constructor(readonly figures: CrowdFigures, private readonly peoples: readonly PeopleKinds[], private readonly seed: number) {}

  /** Bakes the figures (seconds: the pack loads and every build's clips are baked). `seed`: the world's, for their looks. */
  static async build(renderer: WebGPURenderer, seed: number, say: (text: string) => void): Promise<FolkFigures> {
    say('Dressing the people: loading the bodies…');
    const workbench = await Character.load({ pack: PACK, renderer, materials: nodeMaterials, worker: new HumanWorker(), clipLibraries: false });
    const catalog = workbench.catalog, garments = new Set(catalog.garments.map((g) => g.id)), clips = new Set(catalog.animations.map((a) => a.id));
    for (const c of CLIPS) if (!clips.has(c)) throw new Error(`figures: Actors' pack has no clip "${c}"`);
    const builds: Record<string, Partial<HumanParams>> = {}, kinds: CrowdKindSpec[] = [], peoples: PeopleKinds[] = [];
    for (const pe of PEOPLES) {
      const dress = DRESS[pe.key];
      if (!dress) throw new Error(`figures: no dress for the ${pe.plural}`);
      for (const g of [...dress.men, ...dress.women, ...dress.menTints.flat(), ...dress.womenTints.flat()]) if (!garments.has(g)) throw new Error(`figures: Actors' pack has no garment "${g}" (the ${pe.plural}' dress)`);
      const race = pe.actors as RaceId;
      if (!RACE_STYLES[race]) throw new Error(`figures: Actors has no race "${pe.actors}" (the ${pe.plural})`);
      const names = [`${pe.key}-man`, `${pe.key}-woman`, `${pe.key}-boy`, `${pe.key}-girl`] as const, hair: string[][] = [];
      for (const [k, name] of names.entries()) {
        const grown = k < 2, male = k % 2 === 0, rng = new Rng(deriveSeed(seed, 'figure', pe.key, k)), r = (): number => rng.float();
        // A typical member of the race (Actors' own ranges and palettes), and three more for their hairstyles.
        const looks = [0, 1, 2, 3].map(() => randomConfig(catalog, workbench.config, { random: r, race, gender: male ? 'male' : 'female', outfit: false }));
        const look = looks[0]!, build = grown ? name : `${pe.key}-child`;
        if (grown) builds[build] = { ...look.body, ageYears: 35 };
        else builds[build] ??= { ...look.body, gender: 0.5, ageYears: 18 };
        const styles = [...new Set(looks.map((l) => l.hair).filter((h): h is string => !!h))];
        hair.push(styles);
        const { hair: _hair, hairColor: _colour, body: _body, animation: _clip, outfit: _outfit, garmentColors: _dyes, ...rest } = look;
        kinds.push({
          id: name, build, max: grown ? MAX_GROWN : MAX_CHILD, options: styles, tints: (male ? dress.menTints : dress.womenTints).map((t) => [...t]),
          look: { ...rest, ...(grown ? {} : { beard: 'none', stubble: 0, tusks: Math.min(rest.tusks, 0.3) }), race, youth: grown ? 0 : YOUTH, outfit: [...(male ? dress.men : dress.women)] },
        });
      }
      peoples.push({ kinds: names, hair, heights: [] });
    }
    say('Dressing the people: baking their bodies…');
    const figures = await buildCrowdFigures(workbench, { surface: SURFACE_TABLES, builds, kinds, clips: [...CLIPS] });
    const box = new Box3();
    for (const p of peoples) for (const name of p.kinds) {
      const kind = figures.kinds.get(name);
      if (!kind) throw new Error(`figures: kind ${name} was not baked`);
      kind.mesh.geometry.computeBoundingBox();
      box.copy(kind.mesh.geometry.boundingBox!);
      p.heights.push(box.max.y - box.min.y);
    }
    workbench.dispose();
    return new FolkFigures(figures, peoples, seed);
  }

  /** What to add to the scene. */
  get object(): CrowdFigures['object'] {
    return this.figures.object;
  }

  /**
   * Places the figures at game time `t`: the people within reach of (x, z), the point the eye looks at from `eyeDist`
   * metres, nearest first while their kind has room. Reads the state: call it inside the view's consistent read.
   */
  place(st: SimState, t: number, x: number, z: number, eyeDist: number, ground: Ground): void {
    if (this.shown.length !== st.personSlots) this.shown = new Uint8Array(st.personSlots);
    const P = st.persons, B = st.folk;
    const near = eyeDist > FIGURES_NEAR ? this.near.clear() : this.near.gather(st.clock.folkTop[0]!, x, z,
      (i, out) => aliveAt(P.people, P, i, t) && !indoorsAt(st, i, t) && (positionAt(B, i, t, out), true), (i) => RANGE * (this.by.has(i) ? KEEP : 1));
    // Who keeps a figure: the nearest, while their kind has room; the rest give theirs back.
    const room = new Map<string, number>();
    for (const [name, kind] of this.figures.kinds) room.set(name, kind.max);
    const keep = new Set<number>();
    for (const i of near) {
      const k = this.kindOf(st, i, t), name = this.peoples[P.people[i]!]!.kinds[k]!, left = room.get(name)!;
      if (left <= 0) continue;
      const had = this.by.get(i);
      if (had && had.kind !== k) { this.figures.remove(had.man); this.by.delete(i); }
      room.set(name, left - 1);
      keep.add(i);
    }
    for (const [i, s] of this.by) if (!keep.has(i)) { this.figures.remove(s.man); this.by.delete(i); this.shown[i] = 0; }
    for (const i of keep) this.show(st, i, t, ground);
    this.count = this.by.size;
  }

  /** Advances every figure's clip by `dt` real seconds (0 while the world is paused). Once a frame, after `place`. */
  tick(dt: number): void {
    this.figures.update(dt);
  }

  /** Which of its people's kinds person `i` is drawn as at `t`: 0 man, 1 woman, 2 boy, 3 girl. */
  private kindOf(st: SimState, i: number, t: number): number {
    const P = st.persons, pe = PEOPLES[P.people[i]!]!, child = t - P.born[i]! < pe.maturity * YEAR;
    return (child ? 2 : 0) + (P.sex[i] === FEMALE ? 1 : 0);
  }

  /** Puts person `i`'s figure where their body is at `t`, facing along their leg, playing what they do. */
  private show(st: SimState, i: number, t: number, ground: Ground): void {
    const P = st.persons, B = st.folk, p = P.people[i]!, pe = PEOPLES[p]!, kinds = this.peoples[p]!, k = this.kindOf(st, i, t);
    let s = this.by.get(i);
    if (!s) {
      // A look of their own (the same each time they are near): skin and hair from their race's palettes, their
      // clothes' dyes, a hairstyle, a little of their own height, their way of resting.
      const race = RACE_STYLES[pe.actors as RaceId], dress = DRESS[pe.key]!, styles = kinds.hair[k]!;
      const rng = new Rng(deriveSeed(this.seed, 'look', i, Math.floor(P.born[i]! / DAY))), share = ([, w]: [RGB, number]): number => w;
      const man = this.figures.add(kinds.kinds[k]!, {
        skin: srgb(rng.weighted(race.skin, share)[0]), hair: srgb(rng.weighted(race.hair, share)[0]),
        tints: dress.dyes.map((d) => rng.pick(d)), show: styles.length ? [rng.pick(styles)] : [],
      });
      const rest = rng.pick(RESTS), build = rng.pick(BUILDS);
      s = { man, kind: k, clip: '', phase: rng.float(), yaw: rng.float() * 2 * Math.PI, own: 0.96 + 0.08 * rng.float(), rest, build };
      this.by.set(i, s);
      this.shown[i] = 1;
    }
    positionAt(B, i, t, this.pos);
    const x = this.pos[0]!, z = this.pos[1]!, moving = movingAt(B, i, t), mode = B.mode[i]!;
    const dx = B.x1[i]! - B.x0[i]!, dz = B.z1[i]! - B.z0[i]!, legT = B.t1[i]! - B.t0[i]!;
    if (moving && dx * dx + dz * dz > 1e-4) s.yaw = Math.atan2(dx, dz);
    else if (mode === BUILDING) {
      // A builder faces the hut going up at their band's site.
      const site = st.bands.site[P.band[i]!]!;
      if (site >= 0) { hutSpot(st.sites, site, st.sites.huts[site]!, 1, this.hut); s.yaw = Math.atan2(this.hut[0]! - x, this.hut[1]! - z); }
    } else if (mode === FELLING) {
      // A feller faces out of the clearing, into the woods.
      const site = st.bands.site[P.band[i]!]!;
      if (site >= 0) s.yaw = Math.atan2(x - st.sites.x[site]!, z - st.sites.z[site]!);
    }
    // Their height: their people's, a child's growing with age (as the posts, view.ts), a little their own.
    const age = (t - P.born[i]!) / YEAR, grown = Math.min(1, age / pe.maturity);
    const height = pe.height * (k < 2 ? 1 : 0.45 + 0.55 * grown) * s.own, scale = height / kinds.heights[k]!;
    const asleep = !moving && mode === RESTING && nightHour((t - Math.floor(t / DAY) * DAY) / HOUR);
    const clip = moving ? (mode === RUNNING ? 'jog' : mode === CARRYING ? 'walk carrying' : 'walk') : asleep ? ASLEEP : mode === WORKING ? 'harvest' : mode === BUILDING ? s.build : mode === FELLING ? 'chop wood' : mode === WALKING ? 'idle' : s.rest;
    const pace = clip === 'walk' || clip === 'walk carrying' ? PACE.walk : clip === 'jog' ? PACE.jog : 0;
    const speed = pace > 0 && legT > 0 ? Math.min(RATE[1], Math.max(RATE[0], Math.sqrt(dx * dx + dz * dz) / legT / (pace * (height / PACE_HEIGHT)))) : 1;
    if (clip !== s.clip) {
      const first = s.clip === '', fade = first ? 0 : 0.3;
      this.figures.play(s.man, clip, clip === ASLEEP ? { fade, time: 0, speed: 0 } : first ? { fade, speed, time: s.phase * 4 } : { fade, speed });
      s.clip = clip;
    }
    this.at.set(x, ground(x, z), z);
    this.turn.setFromAxisAngle(this.up, s.yaw);
    s.man.matrix.compose(this.at, this.turn, this.size.setScalar(scale));
  }
}

/** A colour of Actors' palettes (sRGB 0..1) as three takes it (CLAUDE.md in Actors: picked colours are sRGB). */
function srgb([r, g, b]: RGB): Color {
  return new Color().setRGB(r, g, b, SRGBColorSpace);
}
