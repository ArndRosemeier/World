/**
 * The animals near the eye as the library's animals (WildMesh3D, from Arnd's private PrivateAssets; ledger row 44):
 * when the eye comes down, the animals round the point it looks at are drawn as their kind's modelled, animated
 * animal (species.ts `library`: the male's, then the female's), grazing, walking, running, lying down to rest and
 * flying as their body's mode says; everyone farther off stays a block (view.ts).
 *
 * Each library animal is baked once into Actors' crowd figures (`CrowdFigures.addLibrary`, Actors 0.41.0): its coat a
 * layer of the surface's albedo array, its clips frames of the pose atlas, every animal of it an instance of one draw.
 * So the animals add no shader of their own. A kind is loaded and baked the first time one of its animals comes near
 * (a file of 1 to 13 MB, then up to 0.2 s of baking), one at a time; until it is in, its animals stay blocks.
 *
 * The files are licensed for Arnd's games only: `npm run packs` copies the ones species.ts names into
 * public/wildmesh3d (tools/packs/library.mjs, git-ignored) and lists them in its index.json. A build without them (the
 * Pages build without its PRIVATE_ASSETS_TOKEN) says so on the page and draws blocks.
 */
import { CrowdFigures, loadLibraryAnimal, type CrowdKind, type CrowdMan } from '@actors/three';
import type { Stage } from '@futuremagic/stage';
import { deriveSeed, Rng } from '@futuremagic/core';
import { aliveAt, GRAZING, headingOf, heightAt, legSpeed, MALE, movingAt, positionAt, RESTING, RUNNING, SPECIES, YEAR, type SimState } from '../sim';
import type { Ground } from './camera';
import { SURFACE_TABLES } from './materials';
import { NearCrowd } from './nearCrowd';

/** The eye's distance from the point it looks at within which the animals round it are drawn in full (as the people). */
export const BEASTS_NEAR = 450;
/** Metres round that point; a shown animal keeps its body a little farther (no flicker at the edge). */
const RANGE = 220, KEEP = 1.15;
/**
 * Most animals of one library kind round the eye. Enough that a herd or flock is all animals, never animals and
 * blocks at one distance: the biggest flocks on seed 1 are about 57 geese; room for two. More than this near the eye
 * shows on the HUD (`crowded`).
 */
const MAX = 128;
/** The library animals species.ts names (each a kind, baked when one first comes near). */
const LIBRARY = new Set(SPECIES.flatMap((sp) => sp.library));
/** Clips are baked at this many frames a second; the GPU blends between them. */
const FPS = 24;
/** A walk or run plays between these rates of its own pace, so the feet keep with the ground. */
const RATE = [0.6, 1.8] as const;

/** What an animal's body does, drawn. */
type Doing = 'idle' | 'graze' | 'walk' | 'run' | 'rest' | 'fly';

/**
 * Each library animal's clip for what it does: the first of the names it has (the files name them their own way). A
 * kind without `fly` never flies; one without `rest` rests standing (`idle`).
 */
export const CLIPS: Readonly<Record<string, Partial<Record<Doing, readonly string[]>>>> = {
  'red-deer-male': { idle: ['Idle'], graze: ['Idle_Eating'], walk: ['Walk'], run: ['Run'], rest: ['Lying_Breathing_01', 'Lying_Idle_01'] },
  'female-deer': { idle: ['Idle'], graze: ['Idle_Eating_01'], walk: ['Walk'], run: ['Run'], rest: ['Lying_Breathing_01', 'Lying_Idle_01'] },
  buck: { idle: ['Idle'], graze: ['Food_Eating_01_Wolf'], walk: ['Walk_2'], run: ['Run'], rest: ['Lying_Idle_02'] },
  doe: { idle: ['Idle'], graze: ['Food_Eating_01_Wolf'], walk: ['Walk_2'], run: ['Run'], rest: ['Lying_Idle_02'] },
  moose: { idle: ['Idle'], graze: ['GrazingOnSpotA_3', 'GrazingOnSpotA_1'], walk: ['WalkMedium_F', 'WalkFast_F'], run: ['RunFast_F'], rest: ['LyingBreathing'] },
  'wild-boar': { idle: ['Idle'], graze: ['idle_eat_grazing_01'], walk: ['walk_fwd_01'], run: ['run_fwd_01'], rest: ['wild_boar_idle_rest_pos_3ace7a3'] },
  'chamois-male': { idle: ['NeutralStand01', 'Idle'], graze: ['Idle_3'], walk: ['Walk'], run: ['Run'], rest: ['Sleeping'] },
  horse: { idle: ['Idle_03'], graze: ['Idle_Fidget_07'], walk: ['G0_Walk'], run: ['G3_Gallop'] },
  buffalo: { idle: ['Standstraight_Breathing', 'Idle'], graze: ['GrazingOnSpotA_3'], walk: ['WalkMedium_F', 'WalkFast_F'], run: ['RunFast_F'], rest: ['LyingBreathing'] },
  'wolf-1': { idle: ['Idle'], graze: ['Idle_Eating'], walk: ['Walk'], run: ['Run'], rest: ['Lying_Breathing_01', 'Lying_Idle_02'] },
  'brown-bear': { idle: ['Idle_Breathing_01'], graze: ['Idle'], walk: ['Walk'], run: ['Run'], rest: ['Lying_Breathing_01'] },
  lynx: { idle: ['Idle'], graze: ['idle_eat'], walk: ['walk_fwd_01'], run: ['run_fwd_01'] },
  fox: { idle: ['Idle'], graze: ['GrazingOnSpotA_1'], walk: ['WalkMedium_F', 'WalkFast_F'], run: ['RunFast_F'] },
  goose: { idle: ['Idle_Breathing'], graze: ['StandGrazingA'], walk: ['WalkMedium', 'WalkFast'], run: ['RunFast'], fly: ['FlyFlapping'] },
  duck: { idle: ['Idle_Breathing'], graze: ['StandGrazingA'], walk: ['WalkMedium', 'WalkFast'], run: ['RunFast'], fly: ['FlyFlapping'] },
  pheasant: { idle: ['Idle_Breathing'], graze: ['StandGrazingA'], walk: ['WalkMedium_NoRootMotion', 'WalkFast_NoRootMotion'], run: ['RunFast_NoRootMotion'], fly: ['FlyFlapping_NoRootMotion', 'FlyFlapping'] },
  crow: { idle: ['Look'], graze: ['Look2', 'Look'], walk: ['Walk'], run: ['WalkSpeed', 'Walk'], fly: ['Fly'] },
};
/** Meshes a wild animal does not have (the library horse comes saddled). */
const TACK = /saddle|bridle|rein/i;

/** The library animal species `s` is drawn with for an animal of `sex`: the male's (first) or the female's (last). */
export function libraryId(s: number, sex: number): string {
  const ids = SPECIES[s]!.library;
  return ids[sex === MALE ? 0 : ids.length - 1]!;
}

/** What an animal's body does at `t`, drawn (`flying`: a bird on the wing). */
function doingOf(mode: number, moving: boolean, flying: boolean): Doing {
  if (flying) return 'fly';
  if (moving) return mode === RUNNING ? 'run' : 'walk';
  return mode === GRAZING ? 'graze' : mode === RESTING ? 'rest' : 'idle';
}

/** A library animal baked as a kind: its clip for each doing, their paces (m/s at scale 1), its length. */
interface Kind {
  readonly kind: CrowdKind;
  readonly clips: Readonly<Record<Doing, string>>;
  readonly pace: Readonly<Record<string, number>>;
  readonly length: number;
}

/** An animal's body: its man (Actors' word for an instance), what it plays, which way it faced last, its own size. */
interface Shown {
  readonly man: CrowdMan;
  readonly id: string;
  clip: string;
  phase: number;
  yaw: number;
  own: number;
}

/** The animals near the eye as library animals (`shown`: per animal slot, 1 while drawn so; the view draws no block for it). */
export class AnimalFigures extends NearCrowd<Shown> {
  /** What the page should say about them ('' when all is well): the build has no library animals. */
  note = '';
  private readonly kinds = new Map<string, Kind>();
  /** Kinds asked for and not in yet (each loads, bakes and is added to the stage in turn). */
  private readonly asked = new Set<string>();
  private queue: Promise<void> = Promise.resolve();
  /** The library ids this build has (public/wildmesh3d/index.json), once read. */
  private have: Set<string> | null = null;
  private readonly pos = new Float64Array(2);
  /** Where the build serves the library animals (`npm run packs`). */
  private readonly library = `${import.meta.env.BASE_URL}wildmesh3d/`;

  constructor(private readonly stage: Stage, private readonly seed: number, private readonly fail: (e: unknown) => void) {
    super(new CrowdFigures({ surface: SURFACE_TABLES, capacity: LIBRARY.size * MAX, liveSlots: 0, fps: FPS }), RANGE, KEEP);
    fetch(`${this.library}index.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`the library animals' index (${this.library}index.json) answered ${r.status}: run \`npm run packs\``);
        return r.json() as Promise<{ ids: string[] }>;
      })
      .then(({ ids }) => {
        this.have = new Set(ids);
        const missing = [...LIBRARY].filter((id) => !this.have!.has(id));
        if (missing.length) this.note = `${missing.length === LIBRARY.size ? 'No' : 'Some'} animal models in this build (missing ${missing.join(', ')}): those animals stay blocks. The build needs Arnd's PrivateAssets (the PRIVATE_ASSETS_TOKEN secret).`;
      })
      .catch(fail);
  }

  /**
   * Places the animals at game time `t`: those within reach of (x, z), the point the eye looks at from `eyeDist`
   * metres, nearest first while their kind has room. Reads the state: call it inside the view's consistent read.
   */
  place(st: SimState, t: number, x: number, z: number, eyeDist: number, ground: Ground): void {
    const A = st.animals, B = st.bodies, room = new Map<string, number>();
    this.placeNear(st.animalSlots, st.animalSlots, x, z, eyeDist > BEASTS_NEAR || !this.have,
      (i, out) => aliveAt(A.species, A, i, t) && (positionAt(B, i, t, out), true),
      (i) => {
        // Its kind's model, once in (asked for the first time one comes near), while it has room.
        const id = libraryId(A.species[i]!, A.sex[i]!), left = room.get(id) ?? MAX;
        if (!this.kinds.has(id)) { this.ask(id); return false; }
        if (left <= 0) return false;
        room.set(id, left - 1);
        return true;
      },
      (i) => this.showAnimal(st, i, t, ground));
  }

  /** Loads and bakes library animal `id` (once, one at a time), then adds its draw to the stage. */
  private ask(id: string): void {
    if (this.asked.has(id) || !this.have?.has(id)) return;
    this.asked.add(id);
    this.queue = this.queue.then(async () => {
      const animal = await loadLibraryAnimal(id, { baseUrl: this.library, rootMotion: 'in-place' });
      const want = CLIPS[id];
      if (!want) throw new Error(`beasts: no clips named for library animal ${id} (beasts.ts CLIPS)`);
      const pick = (d: Doing): string | undefined => want[d]?.find((n) => animal.clipNames.includes(n));
      const idle = pick('idle');
      if (!idle) throw new Error(`beasts: ${id} has none of the idle clips ${want.idle?.join(', ')} (it has ${animal.clipNames.join(', ')})`);
      const clips = {} as Record<Doing, string>, bake: Record<string, string> = {};
      for (const d of ['idle', 'graze', 'walk', 'run', 'rest', 'fly'] as const) {
        const name = pick(d) ?? (d === 'run' ? pick('walk') : d === 'fly' ? undefined : idle);
        if (!name) continue;
        if (want[d] && !pick(d)) throw new Error(`beasts: ${id} has none of the ${d} clips ${want[d]!.join(', ')}`);
        clips[d] = name;
        bake[name] = name;
      }
      const kind = this.figures.addLibrary(id, animal, { clips: bake, skip: TACK, max: MAX });
      const pace: Record<string, number> = {};
      for (const name of Object.values(bake)) pace[name] = animal.speedOf(name);
      await this.stage.add(kind.mesh);
      this.kinds.set(id, { kind, clips, pace, length: animal.size.z });
    }).catch(this.fail);
  }

  /** Puts animal `i`'s body where it is at `t`, facing along its leg, playing what it does. */
  private showAnimal(st: SimState, i: number, t: number, ground: Ground): void {
    const A = st.animals, B = st.bodies, sp = SPECIES[A.species[i]!]!, id = libraryId(A.species[i]!, A.sex[i]!), k = this.kinds.get(id)!;
    const s = this.bodyOf(i, (): Shown => {
      // Its own size and phase, the same each time it is near.
      const rng = new Rng(deriveSeed(this.seed, 'beast', i, Math.floor(A.born[i]!)));
      return { man: this.figures.add(k.kind), id, clip: '', phase: rng.float(), yaw: rng.float() * 2 * Math.PI, own: 0.94 + 0.12 * rng.float() };
    });
    positionAt(B, i, t, this.pos);
    const x = this.pos[0]!, z = this.pos[1]!, moving = movingAt(B, i, t), up = heightAt(st, i, t);
    if (moving) s.yaw = headingOf(B, i, s.yaw);
    // Its length: its kind's, a young one's growing with age, a little its own.
    const grown = Math.min(1, (t - A.born[i]!) / (sp.maturity * YEAR)), scale = (sp.length * (0.4 + 0.6 * grown) * s.own) / k.length;
    const clip = k.clips[doingOf(B.mode[i]!, moving, up > 0)] ?? k.clips.idle;
    const pace = (k.pace[clip] ?? 0) * scale;
    const leg = legSpeed(B, i), speed = moving && pace > 0 && leg > 0 ? Math.min(RATE[1], Math.max(RATE[0], leg / pace)) : 1;
    if (clip !== s.clip) {
      const first = s.clip === '';
      this.figures.play(s.man, clip, first ? { fade: 0, speed, time: s.phase * 8 } : { fade: 0.4, speed });
      s.clip = clip;
    }
    this.stand(s, x, ground(x, z) + up, z, scale);
  }
}
