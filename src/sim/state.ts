/**
 * The simulation's state: tables that every thread sees.
 *
 *  - Public tables (agents, places, clock, dragons, the fields, the animals, the people): written only by the commit (commit.ts) and the genesis
 *    (genesis.ts), the only callers of `mutable` (tools/guards/rules.json). Everything else, the thinkers on their
 *    threads and the view included, gets their read-only columns, and the type system refuses a write to them.
 *  - The minds table: each agent's private mind (slow layers' clocks, plan, relations, memories, inbox). During the
 *    think phase an agent's own thinker writes its row (and nobody else reads it); during the commit the commit may
 *    write any row. `ownMind` hands out the writable columns (rules.json).
 */
import { NEEDS } from './needs';
import { FOODS } from './peoples';
import { allocateTable, columns, type Columns, type Frozen } from './table';

/** What an agent is doing. */
export const IDLE = 0;
/** Walking a leg; `target` is the place it walks to, or -1 when it wanders. */
export const TRAVEL = 1;
/** At its place, meeting the need `act` until `t1`. */
export const ACT = 2;

/** `act` of an agent that walks without an errand. */
export const WANDER = NEEDS;
/** No place. */
export const NONE = -1;

/**
 * An agent: where it is as a straight leg in closed form (at (x0, z0) until t0, at (x1, z1) from t1, in between
 * on the line), when it must next think (`due`), and its needs in closed form (needs.ts).
 * Mutate only via commit.ts.
 */
export const AGENT = {
  x0: 'f64', z0: 'f64', t0: 'f64',
  x1: 'f64', z1: 'f64', t1: 'f64',
  /** Game time of the agent's next thought (an arrival, the end of an act, a wait running out). */
  due: 'f64',
  mode: 'u8',
  /** The need it is out to meet (WANDER for none). */
  act: 'u8',
  /** The place it has claimed (walking to it or at it), or NONE. */
  target: 'i32',
  /** The place that last turned it away (left out of its next choice), or NONE. */
  refused: 'i32',
  /** Intents applied so far: the agent's random stream is (seed, agent, thinks). */
  thinks: 'u32',
  /** The band it was born into (agents of a band are contiguous ids). */
  band: 'u32',
  /** Walking speed, m/s. */
  speed: 'f32',
  needAt: ['f64', NEEDS],
  needRate: ['f32', NEEDS],
  /** Per need, the place it last met that need at (or was shown by its band): its memory of where to go. */
  known: ['i32', NEEDS],
} as const;

/**
 * A place where a need is met: a spring, a berry patch, a shelter. `claims` counts the agents walking to it or at
 * it; a claim is only granted while claims < cap and, for a consumed kind, claims < stock. Mutate only via commit.ts.
 */
export const PLACE = {
  x: 'f64', z: 'f64',
  /** The need it meets (needs.ts). */
  kind: 'u8',
  cap: 'u16',
  claims: 'u16',
  /** Stock in closed form: stock(t) = min(stockMax, stock + regrow * (t - stockAt)). */
  stock: 'f64',
  stockAt: 'f64',
  stockMax: 'f32',
  /** Regrowth per game second. */
  regrow: 'f32',
} as const;

/**
 * Deliberation slots granted per tick, for the whole world (commit.ts): a plan costs 1, a plan with a reflection 8.
 * Counted in thoughts, not wall time, so the world is the same on any machine; when more minds want to deliberate
 * than fit, the rest wait for later ticks (thinking takes game time).
 */
export const DELIBERATION_UNITS = 40;

/** The clock, and the deliberation slots granted for the coming tick. Mutate only via commit.ts. */
export const CLOCK = {
  /** Game time of the next tick's start. */
  t: 'f64',
  /** Ticks committed. */
  tick: 'f64',
  /** The agents granted a slot for the coming tick (their mind's `granted` is 1), and how many. */
  grants: ['i32', DELIBERATION_UNITS],
  grantCount: 'u16',
  /** Person slots in use end below this (set by the people's day, people.ts): the folk's thinkers look no further (folk.ts). */
  folkTop: 'i32',
} as const;

/** Relations an agent keeps (the design's cap: ~150). */
export const RELATIONS = 150;
/** Memories an agent keeps between reflections (a ring). */
export const MEMORIES = 192;
/** Messages that can wait in an agent's inbox (older ones are dropped). */
export const INBOX = 8;
/** Personality traits: sociability, boldness, thrift, curiosity, each in [0, 1]. */
export const TRAITS = 4;
export const SOCIABILITY = 0, BOLDNESS = 1, THRIFT = 2, CURIOSITY = 3;

/**
 * An agent's private mind: the clocks and results of the slow layers (3 plan, 4 social, 5 reflection), its relations,
 * memories and inbox. Written by the agent's own thinker during think, and by the commit; read by nobody else during
 * think. Mutate only via `ownMind` (the layers in src/sim/mind, think.ts, commit.ts, genesis.ts).
 */
export const MIND = {
  /** The earliest of `due` and the slow layers' clocks: the think phase looks at this one number (`rewake`). */
  wake: 'f64',
  nextPlan: 'f64', nextSocial: 'f64', nextReflect: 'f64',
  /** Each slow layer's thoughts so far: its random stream is (seed ^ layer salt, agent, count). */
  plans: 'u32', socials: 'u32', reflections: 'u32',
  /** 1 while the commit has granted this agent a deliberation slot for the coming tick (plan, and reflection if due). */
  granted: 'u8',
  /** When the agent first asked for the slot it is still waiting for, game seconds; -1 while it is not waiting. */
  askedAt: 'f64',
  /** The standing intention from the plan layer: where to meet each need. */
  planPlace: ['i32', NEEDS],
  /** Places others told it about, per need. */
  heard: ['i32', NEEDS],
  relId: ['i32', RELATIONS], relAffinity: ['f32', RELATIONS], relSeen: ['f32', RELATIONS],
  relCount: 'u16',
  memKind: ['u8', MEMORIES], memPlace: ['i32', MEMORIES], memTime: ['f32', MEMORIES], memSalience: ['f32', MEMORIES],
  /** Next slot of the ring, and how many slots hold a memory. */
  memHead: 'u16', memCount: 'u16',
  inSender: ['i32', INBOX], inNeed: ['u8', INBOX], inPlace: ['i32', INBOX],
  inCount: 'u8',
  traits: ['f32', TRAITS],
  /** When it last saw a dragon close (written by the commit), and where the dragon was. */
  alarm: 'f64', alarmX: 'f32', alarmZ: 'f32',
} as const;

/**
 * A dragon's flight: from (x0, z0) at t0 to (x1, z1) at `speed` m/s; whoever is within `radius` as it passes takes
 * fright. The testbed's burst of thought (the "dragon storm"). Mutate only via commit.ts and genesis.ts.
 */
export const DRAGON = {
  t0: 'f64', x0: 'f64', z0: 'f64', x1: 'f64', z1: 'f64', speed: 'f32', radius: 'f32',
} as const;

/** Plant guilds (plants.ts): grass and herbs, heath and scrub, broadleaf woods, pine. */
export const GUILDS = 4;

/**
 * The living fields: the map in cells of a hectare (src/land/site.ts `FIELD_CELL`), row by row from the map's
 * north-west corner (x fastest). Plants are not entities but cover per guild; the small grazers (hares, rabbits) are a
 * number per hectare. Grown, grazed, burnt and seeded by plants.ts, which the commit runs every `PLANT_STEP`.
 * Mutate only via commit.ts (and plants.ts, its world system) and genesis.ts.
 */
export const FIELD = {
  /** Cover per guild, 0..1 of the ground (the trees' canopy over the ground layer of grass and heath). */
  cover: ['f32', GUILDS],
  /** The most of each guild the site can hold, 0..1: from its soil, wetness, warmth and shelter (static). */
  room: ['f32', GUILDS],
  /** How wet the soil is, 0..1 (static; fires spread less where it is wet). */
  wet: 'f32',
  /** When it last burnt, in years (`yearsAt`; −1000: not in living memory). */
  burnt: 'f32',
  /** Small grazers (hares and rabbits), animals per hectare. */
  grazers: 'f32',
  /** The share of the ground layer's forage grazed down, 0..1; it grows back. */
  eaten: 'f32',
  /** How hard the ground is grazed, t of forage per hectare and year (smoothed over weeks): what checks heath and tree seedlings. */
  pressure: 'f32',
  /** Forage the big herbivores browsed off the trees and scrub since the last plant step, t/ha (fauna.ts; plants.ts folds it into `pressure`). */
  browse: 'f32',
  /** Height of the ground, m (static: the animals' habitats). */
  height: 'f32',
  /** Metres to fresh water (a river's edge or a lake), up to `FAR_WATER` (Infinity beyond); and to the sea (static: where people camp). */
  water: 'f32',
  shore: 'f32',
  /** How bare and rocky the ground is, 0 deep soil … 1 bare rock (static: the dwarves' land). */
  rock: 'f32',
  /** The share of the hectare under crops, 0..1 (people.ts tills it; it goes back to the wild when nobody tends it), and the site whose field it is (NONE). */
  tilled: 'f32',
  farm: 'i32',
  /** The share of the hectare the camps' clearings take, 0..1 (camp.ts `clearedShares`, as of the last plant step): no trees grow there. */
  cleared: 'f32',
  /** 1: dry land in the map, where the fields live. */
  land: 'u8',
} as const;

/** A free slot of the animals or the groups. */
export const EMPTY = 255;

/**
 * An animal's life (fauna.ts): its kind, its group, when it was born and when it dies, how well fed it is. Written
 * only by the fauna's day step (in the commit and in history), the same in a living run and a history run.
 * Mutate only via commit.ts and its world systems (fauna.ts) and genesis.ts.
 */
export const ANIMAL = {
  /** Its kind (species.ts `SPECIES`), or EMPTY for a free slot. */
  species: 'u8',
  /** 0 female, 1 male. */
  sex: 'u8',
  /** Why it died (fauna.ts `CAUSES`), 0 while it lives. */
  cause: 'u8',
  /** The group it belongs to (GROUP). */
  group: 'i32',
  /** Game time of its birth (before 0 for those the world began with). */
  born: 'f64',
  /** Game time it dies (Infinity while no death is drawn for it): a death is drawn at a day's start for that day. */
  diesAt: 'f64',
  /** How well fed, 0 starving … 1 in good flesh. */
  condition: 'f32',
  /** When it last gave birth, years (`yearsAt`); −1000 never. */
  lastBirth: 'f32',
  /**
   * Its death's threshold, an exponential draw made at its birth, and the risk of death it has run since (its daily
   * deaths-per-year rates over 365, summed): it dies on the day the risk passes the threshold (fauna.ts `lives`).
   */
  fate: 'f64',
  hazard: 'f64',
} as const;

/**
 * An animal's body in the living world (beasts.ts): where it is as a leg in closed form (as an agent's), when it
 * thinks next, what it is doing. Only the living ticks keep it; history places the bodies with their groups
 * (fauna.ts `placeBodies`). Nothing in the animals' lives reads it, so a living run and a history run agree.
 * Mutate only via commit.ts and genesis.ts.
 */
export const BODY = {
  x0: 'f64', z0: 'f64', t0: 'f64',
  x1: 'f64', z1: 'f64', t1: 'f64',
  due: 'f64',
  /** What it is doing (beasts.ts `WALKING` …). */
  mode: 'u8',
  /** Intents applied so far: its random stream in the living world. */
  thinks: 'u32',
} as const;

/**
 * A herd, pack or family: it plans as one (fauna.ts). Its middle moves on one leg a day, in closed form; today's hunt
 * and why it went where it went are kept for the living members and the inspector.
 * Mutate only via commit.ts and its world systems (fauna.ts) and genesis.ts.
 */
export const GROUP = {
  /** Its kind, or EMPTY for a free slot. */
  species: 'u8',
  /** What today's plan is for (fauna.ts `PURPOSES`). */
  purpose: 'u8',
  /** 1 once a territorial group holds its ground (species.ts `territory`); it breeds only then. */
  settled: 'u8',
  /** Members alive at the day's start (and born since). */
  count: 'u16',
  /** The middle's leg for the day. */
  x0: 'f64', z0: 'f64', t0: 'f64',
  x1: 'f64', z1: 'f64', t1: 'f64',
  /** A hunter's meat in store, kg. */
  food: 'f32',
  /** How well it fed today, 0..1 (its share of what it needs). */
  fed: 'f32',
  /** Today's plan: what the place it chose offers in food (share of need), how safe it is (0..1), and how far it went (m). */
  whyFood: 'f32', whySafe: 'f32', whyMoved: 'f32',
  /** When it was last attacked, where, and by which group. */
  alarmAt: 'f64', alarmX: 'f32', alarmZ: 'f32', hunter: 'i32',
  /** Today's hunt (a hunter's): the group it attacks, the one it singles out, when, and how it ended (1 killed, 2 got away). */
  prey: 'i32', victim: 'i32', attackAt: 'f64', kill: 'u8',
  /** When it formed. */
  founded: 'f64',
} as const;

/**
 * A person's life (people.ts): their people, their band, when they were born and when they die, how well fed they
 * are, their mother. Written only by the people's day step (in the commit and in history), the same in a living run
 * and a history run. Mutate only via commit.ts and its world systems (people.ts) and genesis.ts.
 */
export const PERSON = {
  /** Their people (peoples.ts `PEOPLES`), or EMPTY for a free slot. */
  people: 'u8',
  /** 0 female, 1 male. */
  sex: 'u8',
  /** Why they died (people.ts `DEATHS`), 0 while they live. */
  cause: 'u8',
  band: 'i32',
  /** Their mother's slot while she lives (children go where their mother goes), else NONE. */
  mother: 'i32',
  /** Game time of their birth (before 0 for those the world began with), and of their death (Infinity while none is drawn). */
  born: 'f64',
  diesAt: 'f64',
  /** How well fed, 0 starving … 1 well. */
  condition: 'f32',
  /** When she last gave birth, years (`yearsAt`); −1000 never. */
  lastBirth: 'f32',
  /** Their death's threshold, drawn at birth, and the risk of death they have run since (as an animal's: fauna.ts). */
  fate: 'f64',
  hazard: 'f64',
} as const;

/**
 * A band: the people who camp, forage and decide together (a few families). Its camp's middle moves on one leg a day
 * in closed form, to the site it camps at; why it is there is kept for the inspector.
 * Mutate only via commit.ts and its world systems (people.ts) and genesis.ts.
 */
export const BAND = {
  /** Its people, or EMPTY for a free slot. */
  people: 'u8',
  /** The faction it belongs to (peoples.ts `STANDING`; at first one per people). */
  faction: 'u16',
  /** What today's plan is for (people.ts `PLANS`). */
  purpose: 'u8',
  /** Members alive at the day's start (and born since). */
  count: 'u16',
  /** The camp's middle: its leg for the day. */
  x0: 'f64', z0: 'f64', t0: 'f64',
  x1: 'f64', z1: 'f64', t1: 'f64',
  /** The site it camps at (where its leg ends). */
  site: 'i32',
  /** Rations in store. */
  store: 'f32',
  /** How well it fed today, 0..1 (what it ate over what it needs). */
  fed: 'f32',
  /** Today's plan: the food its camp promises (rations a day over its need), the best it saw elsewhere, how far it went (m). */
  whyFood: 'f32', whyElse: 'f32', whyMoved: 'f32',
  /** What it got today: gathered, hunted (rations), and the game it killed (the kind, or EMPTY). */
  gathered: 'f32', hunted: 'f32', game: 'u8',
  /** When it came to its site, and when the band formed. */
  since: 'f64',
  founded: 'f64',
} as const;

/**
 * A site: a place where a band camps, with what its people built there (huts) and tilled round it (fields). A camp
 * nobody built at is let go when its band moves on; one with huts stands until they fall. A village is a site where
 * enough people live the year round (people.ts `VILLAGE`). Mutate only via commit.ts and its world systems (people.ts)
 * and genesis.ts.
 */
export const SITE = {
  /** The people who made it, or EMPTY for a free slot, and their faction. */
  people: 'u8',
  faction: 'u16',
  /** 1 while it is a village. */
  village: 'u8',
  x: 'f64', z: 'f64',
  /** When it was made, and the last day a band camped there. */
  founded: 'f64',
  lastUsed: 'f64',
  /** Huts standing, the days of work done on the next, and the last day its people worked on it. */
  huts: 'u16',
  work: 'f32',
  building: 'f64',
  /** Trees felled round it for timber and fire: its clearing (camp.ts `clearingRadius`), which grows back once it is left. */
  felled: 'f32',
  /** Hectares tilled for it (FIELD `farm`). */
  fields: 'u16',
  /** Bands and people camped there today. */
  bands: 'u8',
  dwellers: 'u16',
  /** How much of the past year bands camped there (smoothed over a year), 0..1. */
  occupied: 'f32',
  /** Since when it has been a village (−Infinity: not one). */
  villageSince: 'f64',
} as const;

/**
 * A tract: a square kilometre of the map as its people use it (people.ts `TRACT_SIDE`): the wild food standing in it
 * for people, by food (peoples.ts `FOODS`), in rations. It grows by the season and is gathered down by the bands near.
 * Mutate only via commit.ts and its world systems (people.ts) and genesis.ts.
 */
export const TRACT = {
  stock: ['f32', FOODS],
} as const;

/** Whether each place kind is used up by meeting its need (food is; a spring and a shelter are not). */
export const CONSUMED: readonly boolean[] = [false, true, false];

/** Everything a thread needs to see the same state: structured-cloneable (SharedArrayBuffers are shared, not copied). */
export interface SharedState {
  readonly seed: number;
  /** Side of the square map in metres; x and z run from -size/2 to size/2. */
  readonly size: number;
  readonly agentCount: number;
  readonly placeCount: number;
  readonly dragonCount: number;
  /** Cells per side of the living fields (FIELD); the cell is the map's side over it. */
  readonly fieldSide: number;
  readonly agents: ArrayBufferLike;
  readonly places: ArrayBufferLike;
  readonly clock: ArrayBufferLike;
  readonly minds: ArrayBufferLike;
  readonly dragons: ArrayBufferLike;
  readonly field: ArrayBufferLike;
  /** Slots for animals and groups (fauna.ts `slotsFor`), and where wanderers come in over the neck (x, z). */
  readonly animalSlots: number;
  readonly groupSlots: number;
  readonly entry: readonly [number, number];
  readonly animals: ArrayBufferLike;
  readonly bodies: ArrayBufferLike;
  readonly groups: ArrayBufferLike;
  /** Slots for persons (and their bodies), bands and sites (people.ts `peopleSlots`), and tracts a side. */
  readonly personSlots: number;
  readonly bandSlots: number;
  readonly siteSlots: number;
  readonly tractSide: number;
  readonly persons: ArrayBufferLike;
  readonly folk: ArrayBufferLike;
  readonly bands: ArrayBufferLike;
  readonly sites: ArrayBufferLike;
  readonly tracts: ArrayBufferLike;
}

/** A copy of a state with tables of its own (and so none of the original's caches): it goes on exactly like the original. */
export function copyState(state: SimState): SimState {
  const shared: Record<string, unknown> = { ...state.shared };
  for (const [key, v] of Object.entries(state.shared)) {
    if (v instanceof ArrayBuffer || (typeof SharedArrayBuffer !== 'undefined' && v instanceof SharedArrayBuffer)) shared[key] = new Uint8Array(v).slice().buffer;
  }
  return new SimState(shared as unknown as SharedState);
}

/** The writable public tables (commit and genesis only). */
export interface PublicColumns {
  agents: Columns<typeof AGENT>;
  places: Columns<typeof PLACE>;
  clock: Columns<typeof CLOCK>;
  dragons: Columns<typeof DRAGON>;
  field: Columns<typeof FIELD>;
  animals: Columns<typeof ANIMAL>;
  bodies: Columns<typeof BODY>;
  groups: Columns<typeof GROUP>;
  persons: Columns<typeof PERSON>;
  folk: Columns<typeof BODY>;
  bands: Columns<typeof BAND>;
  sites: Columns<typeof SITE>;
  tracts: Columns<typeof TRACT>;
}
export type MindColumns = Columns<typeof MIND>;

const MUTABLE = new WeakMap<SimState, PublicColumns>();
const MINDS = new WeakMap<SimState, MindColumns>();

export class SimState {
  readonly seed: number;
  readonly size: number;
  readonly agentCount: number;
  readonly placeCount: number;
  readonly dragonCount: number;
  readonly agents: Frozen<typeof AGENT>;
  readonly places: Frozen<typeof PLACE>;
  readonly clock: Frozen<typeof CLOCK>;
  readonly dragons: Frozen<typeof DRAGON>;
  readonly field: Frozen<typeof FIELD>;
  readonly animals: Frozen<typeof ANIMAL>;
  readonly bodies: Frozen<typeof BODY>;
  readonly groups: Frozen<typeof GROUP>;
  readonly persons: Frozen<typeof PERSON>;
  /** People's bodies in the living world (folk.ts), as the animals' bodies. */
  readonly folk: Frozen<typeof BODY>;
  readonly bands: Frozen<typeof BAND>;
  readonly sites: Frozen<typeof SITE>;
  readonly tracts: Frozen<typeof TRACT>;
  readonly animalSlots: number;
  readonly groupSlots: number;
  readonly personSlots: number;
  readonly bandSlots: number;
  readonly siteSlots: number;
  readonly tractSide: number;
  readonly fieldSide: number;
  /** Side of a field's cell, metres. */
  readonly fieldCell: number;
  /** Read-only view of the minds, for reports and the view (never read another agent's row during think). */
  readonly minds: Frozen<typeof MIND>;

  constructor(readonly shared: SharedState) {
    this.seed = shared.seed >>> 0;
    this.size = shared.size;
    this.agentCount = shared.agentCount;
    this.placeCount = shared.placeCount;
    this.dragonCount = shared.dragonCount;
    this.fieldSide = shared.fieldSide;
    this.fieldCell = shared.size / shared.fieldSide;
    const m: PublicColumns = {
      agents: columns(AGENT, shared.agents, shared.agentCount),
      places: columns(PLACE, shared.places, shared.placeCount),
      clock: columns(CLOCK, shared.clock, 1),
      dragons: columns(DRAGON, shared.dragons, shared.dragonCount),
      field: columns(FIELD, shared.field, shared.fieldSide * shared.fieldSide),
      animals: columns(ANIMAL, shared.animals, shared.animalSlots),
      bodies: columns(BODY, shared.bodies, shared.animalSlots),
      groups: columns(GROUP, shared.groups, shared.groupSlots),
      persons: columns(PERSON, shared.persons, shared.personSlots),
      folk: columns(BODY, shared.folk, shared.personSlots),
      bands: columns(BAND, shared.bands, shared.bandSlots),
      sites: columns(SITE, shared.sites, shared.siteSlots),
      tracts: columns(TRACT, shared.tracts, shared.tractSide * shared.tractSide),
    };
    this.animalSlots = shared.animalSlots;
    this.groupSlots = shared.groupSlots;
    this.personSlots = shared.personSlots;
    this.bandSlots = shared.bandSlots;
    this.siteSlots = shared.siteSlots;
    this.tractSide = shared.tractSide;
    MUTABLE.set(this, m);
    const minds = columns(MIND, shared.minds, shared.agentCount);
    MINDS.set(this, minds);
    this.agents = m.agents;
    this.places = m.places;
    this.clock = m.clock;
    this.dragons = m.dragons;
    this.field = m.field;
    this.animals = m.animals;
    this.bodies = m.bodies;
    this.groups = m.groups;
    this.persons = m.persons;
    this.folk = m.folk;
    this.bands = m.bands;
    this.sites = m.sites;
    this.tracts = m.tracts;
    this.minds = minds;
  }

  /** A new, zeroed state (every animal, group, person, band and site slot free). `shared`: in SharedArrayBuffers, for worker threads. */
  static allocate(o: { seed: number; size: number; agents: number; places: number; dragons: number; fieldSide: number; animalSlots: number; groupSlots: number; entry: readonly [number, number]; personSlots?: number; bandSlots?: number; siteSlots?: number; tractSide?: number }, shared: boolean): SimState {
    const persons = o.personSlots ?? 0, bands = o.bandSlots ?? 0, sites = o.siteSlots ?? 0, tracts = o.tractSide ?? 0;
    const state = new SimState({
      seed: o.seed, size: o.size, agentCount: o.agents, placeCount: o.places, dragonCount: o.dragons, fieldSide: o.fieldSide,
      animalSlots: o.animalSlots, groupSlots: o.groupSlots, entry: o.entry,
      personSlots: persons, bandSlots: bands, siteSlots: sites, tractSide: tracts,
      agents: allocateTable(AGENT, o.agents, shared),
      places: allocateTable(PLACE, o.places, shared),
      clock: allocateTable(CLOCK, 1, shared),
      minds: allocateTable(MIND, o.agents, shared),
      dragons: allocateTable(DRAGON, o.dragons, shared),
      field: allocateTable(FIELD, o.fieldSide * o.fieldSide, shared),
      animals: allocateTable(ANIMAL, o.animalSlots, shared),
      bodies: allocateTable(BODY, o.animalSlots, shared),
      groups: allocateTable(GROUP, o.groupSlots, shared),
      persons: allocateTable(PERSON, persons, shared),
      folk: allocateTable(BODY, persons, shared),
      bands: allocateTable(BAND, bands, shared),
      sites: allocateTable(SITE, sites, shared),
      tracts: allocateTable(TRACT, tracts * tracts, shared),
    });
    const m = MUTABLE.get(state)!;
    m.animals.species.fill(EMPTY);
    m.animals.group.fill(NONE);
    m.animals.diesAt.fill(Infinity);
    m.bodies.due.fill(Infinity);
    m.groups.species.fill(EMPTY);
    m.persons.people.fill(EMPTY);
    m.persons.band.fill(NONE);
    m.persons.mother.fill(NONE);
    m.persons.diesAt.fill(Infinity);
    m.folk.due.fill(Infinity);
    m.bands.people.fill(EMPTY);
    m.bands.site.fill(NONE);
    m.sites.people.fill(EMPTY);
    m.sites.villageSince.fill(-Infinity);
    m.field.farm.fill(NONE);
    return state;
  }

  /** Game time of the next tick's start. */
  get t(): number {
    return this.clock.t[0]!;
  }
}

/** The writable public columns. Only commit.ts and genesis.ts may call this (tools/guards/rules.json). */
export function mutable(s: SimState): PublicColumns {
  return MUTABLE.get(s)!;
}

/**
 * The writable minds. During think, write only the rows of the agents being thought (each agent's own mind); the
 * commit and the genesis may write any row (tools/guards/rules.json).
 */
export function ownMind(s: SimState): MindColumns {
  return MINDS.get(s)!;
}

/**
 * Sets agent `i`'s `wake` to the earliest of its `due` and its slow layers' clocks. Whoever changes one of those
 * calls it after: the commit for an agent it touched, the thinker after an agent's think, the genesis.
 */
export function rewake(m: MindColumns, due: ArrayLike<number>, i: number): void {
  let w = due[i]!;
  if (m.nextSocial[i]! < w) w = m.nextSocial[i]!;
  if (m.nextPlan[i]! < w) w = m.nextPlan[i]!;
  if (m.nextReflect[i]! < w) w = m.nextReflect[i]!;
  m.wake[i] = w;
}

/** Anything that moves on straight legs in closed form: agents, bodies (animals' and people's), groups' and bands' middles. */
export interface Legs {
  readonly x0: ArrayLike<number>; readonly z0: ArrayLike<number>; readonly t0: ArrayLike<number>;
  readonly x1: ArrayLike<number>; readonly z1: ArrayLike<number>; readonly t1: ArrayLike<number>;
}

/** A table's writable legs (`setLeg`). */
export interface LegColumns {
  readonly x0: Float64Array; readonly z0: Float64Array; readonly t0: Float64Array;
  readonly x1: Float64Array; readonly z1: Float64Array; readonly t1: Float64Array;
}

/** Sets row `i`'s leg: from (x0, z0) at `t0` to (x1, z1) at `t1` (standing still when the ends are the same). The one writing of a leg. */
export function setLeg(a: LegColumns, i: number, x0: number, z0: number, t0: number, x1: number, z1: number, t1: number): void {
  a.x0[i] = x0; a.z0[i] = z0; a.t0[i] = t0;
  a.x1[i] = x1; a.z1[i] = z1; a.t1[i] = t1;
}

/** Whether row `i` is on its way at time `t` (between its leg's start and end; standing still otherwise). */
export function movingAt(a: Legs, i: number, t: number): boolean {
  return t >= a.t0[i]! && t < a.t1[i]!;
}

/** Where row `i` of a table of legs (an agent, a body, a group's middle) is at time `t`, into `out` ([x, z]). The one reading of a leg. */
export function positionAt(a: Legs, i: number, t: number, out: Float64Array | number[]): void {
  const t0 = a.t0[i]!, t1 = a.t1[i]!;
  if (t <= t0 || t1 <= t0) { out[0] = a.x0[i]!; out[1] = a.z0[i]!; return; }
  if (t >= t1) { out[0] = a.x1[i]!; out[1] = a.z1[i]!; return; }
  const f = (t - t0) / (t1 - t0);
  out[0] = a.x0[i]! + (a.x1[i]! - a.x0[i]!) * f;
  out[1] = a.z0[i]! + (a.z1[i]! - a.z0[i]!) * f;
}

/** Which way row `i`'s leg heads (radians about +y, 0 along +z, as a body is turned), or `still` for a leg that goes nowhere. */
export function headingOf(a: Legs, i: number, still: number): number {
  const dx = a.x1[i]! - a.x0[i]!, dz = a.z1[i]! - a.z0[i]!;
  return dx * dx + dz * dz > 1e-6 ? Math.atan2(dx, dz) : still;
}

/** How fast row `i` goes along its leg (m/s; 0 for a leg that goes nowhere or takes no time). */
export function legSpeed(a: Legs, i: number): number {
  const dt = a.t1[i]! - a.t0[i]!;
  const dx = a.x1[i]! - a.x0[i]!, dz = a.z1[i]! - a.z0[i]!;
  return dt > 0 ? Math.sqrt(dx * dx + dz * dz) / dt : 0;
}

/** The squared distance from place `j` to (x, z), m². */
export function placeDistance2(p: Frozen<typeof PLACE>, j: number, x: number, z: number): number {
  const dx = p.x[j]! - x, dz = p.z[j]! - z;
  return dx * dx + dz * dz;
}

/** A place's stock at time `t` (times before its last change read as that change). */
export function stockAt(p: Frozen<typeof PLACE>, j: number, t: number): number {
  const dt = t - p.stockAt[j]!;
  const s = p.stock[j]! + p.regrow[j]! * (dt > 0 ? dt : 0);
  const max = p.stockMax[j]!;
  return s < max ? s : max;
}

/** Whether place `j` can take one more claim at time `t`. The one rule for a claim, read by think and commit alike. */
export function hasRoom(p: Frozen<typeof PLACE>, j: number, t: number): boolean {
  const claims = p.claims[j]!;
  if (claims >= p.cap[j]!) return false;
  return !CONSUMED[p.kind[j]!] || claims < Math.floor(stockAt(p, j, t));
}
