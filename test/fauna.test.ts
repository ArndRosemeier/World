/**
 * The animals (src/sim/fauna.ts, beasts.ts, species.ts): sound kinds; a world that opens with every kind where it would
 * live; a living run and a history run of the same days that give the same animals (M3's gate, day by day); a copy of
 * the world that goes on like the original (nothing of the animals' lives is kept outside the state); a year whose
 * numbers add up; and every group able to say why it is where it is. Fifty years on many seeds, and whether every
 * kind lives through them, is the observatory's (`npm run observe -- --check`, docs/CHECKS.md).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAUSES, DAY, EMPTY, emptyStats, faunaCensus, genesis, grazes, HUNTED, lifeHash, LocalPool, mutable, OVERLAP, passTime, positionAt, PREY, PURPOSES, Sim, SimState,
  SPECIES, SPECIES_COUNT, speciesIndex, type SharedState,
} from '../src/sim';

/** The opening world of seed 1, made once: each test works on its own copy. */
let opening: SimState | null = null;
function world(): SimState {
  opening ??= genesis({ seed: 1, agents: 0 });
  return copyOf(opening);
}

/** A copy of a state: its own tables (and so no caches of the original's). */
function copyOf(state: SimState): SimState {
  const s = state.shared, own = (b: ArrayBufferLike): ArrayBuffer => new Uint8Array(b).slice().buffer;
  const shared: SharedState = {
    ...s, agents: own(s.agents), places: own(s.places), clock: own(s.clock), minds: own(s.minds), dragons: own(s.dragons), field: own(s.field),
    animals: own(s.animals), bodies: own(s.bodies), groups: own(s.groups),
  };
  return new SimState(shared);
}

const sum = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);
const dayOf = (state: SimState): number => Math.round(state.t / DAY);

test('the kinds: every row is sound', () => {
  const keys = new Set<string>();
  SPECIES.forEach((sp, s) => {
    assert.ok(!keys.has(sp.key), `${sp.key} twice`);
    keys.add(sp.key);
    assert.match(sp.colour, /^#[0-9a-f]{6}$/, `${sp.key}: an sRGB hex colour`);
    assert.ok(sp.library.length > 0 && sp.library.every((id) => /^[a-z0-9-]+$/.test(id)), `${sp.key}: library ids are names, never files`);
    const [lo, usual, hi] = sp.group;
    assert.ok(lo >= 1 && lo <= usual && usual <= hi, `${sp.key}: group sizes ${sp.group}`);
    assert.ok(sp.maturity > 0 && sp.maturity < sp.lifespan, `${sp.key}: matures before it is old`);
    assert.ok(sp.birth >= 0 && sp.birth < 1 && sp.litter > 0 && sp.interval >= 1, `${sp.key}: a breeding season`);
    assert.ok(sp.walk > 0 && sp.run > sp.walk && sp.spread > 0 && sp.roam > 0, `${sp.key}: moves`);
    const fo = sum(sp.forage);
    if (grazes(s)) {
      assert.ok(Math.abs(fo - 1) < 1e-9, `${sp.key}: its forage shares sum to 1, not ${fo}`);
      assert.ok(Math.abs(OVERLAP[s * SPECIES_COUNT + s]! - 1) < 1e-9, `${sp.key} shares all its food with itself`);
    } else assert.equal(fo, 0, `${sp.key}: a predator eats no plants`);
    if (sp.hunting) for (const p of Object.keys(sp.hunting.prey)) assert.ok(keys.has(p) || SPECIES.some((o) => o.key === p), `${sp.key} hunts ${p}, a kind`);
    for (let o = 0; o < SPECIES_COUNT; o++) {
      assert.equal(OVERLAP[s * SPECIES_COUNT + o], OVERLAP[o * SPECIES_COUNT + s], `overlap ${sp.key}/${SPECIES[o]!.key} is mutual`);
      if (!sp.hunting) assert.equal(PREY[s * SPECIES_COUNT + o], 0, `${sp.key} hunts nothing`);
    }
  });
  assert.ok(SPECIES.filter((sp) => sp.flies).length >= 4 && SPECIES.filter((sp) => !sp.flies).length >= 11, 'beasts and birds (Arnd: variety from the start)');
});

test('a world opens with every kind, on ground it would live on, the territorial ones each on their own', () => {
  const state = world(), t = state.t, census = faunaCensus(state, t), G = state.groups, field = state.field;
  SPECIES.forEach((sp, s) => assert.ok(census.alive[s]! > 0 && census.groups[s]! > 0, `${sp.key}: ${census.alive[s]} in ${census.groups[s]} groups`));
  assert.ok(sum(census.alive) < 0.9 * state.animalSlots, `${sum(census.alive)} animals in ${state.animalSlots} slots`);
  // Where the groups stand: the chamois high, the ducks and geese by the water; the settled hunters apart.
  const n = state.fieldSide, half = state.size / 2, pos = [0, 0];
  const at = (g: number, column: ArrayLike<number>): number => {
    positionAt(G, g, t, pos);
    const i = Math.min(n - 1, Math.floor((pos[0]! + half) / state.fieldCell)), j = Math.min(n - 1, Math.floor((pos[1]! + half) / state.fieldCell));
    return column[j * n + i]!;
  };
  const mean = (key: string, column: ArrayLike<number>): number => {
    let total = 0, count = 0;
    for (let g = 0; g < state.groupSlots; g++) if (G.species[g] === SPECIES.findIndex((sp) => sp.key === key)) { total += at(g, column); count++; }
    return total / count;
  };
  let landWet = 0, land = 0;
  for (let k = 0; k < n * n; k++) if (field.land[k]) { landWet += field.wet[k]!; land++; }
  assert.ok(mean('chamois', field.height) > 400 && mean('chamois', field.height) > mean('red-deer', field.height) + 150, `chamois at ${mean('chamois', field.height).toFixed(0)} m`);
  for (const key of ['duck', 'goose']) assert.ok(mean(key, field.wet) > landWet / land + 0.1, `${key}: wet ${mean(key, field.wet).toFixed(2)} against the land's ${(landWet / land).toFixed(2)}`);
  SPECIES.forEach((sp, s) => {
    if (sp.territory <= 0) return;
    const settled: number[] = [];
    for (let g = 0; g < state.groupSlots; g++) if (G.species[g] === s && G.settled[g] && G.count[g]! > 0) settled.push(g);
    assert.ok(settled.length > 0, `${sp.key}: settled somewhere`);
    for (const a of settled) for (const b of settled) {
      if (a >= b) continue;
      const d = Math.hypot(G.x0[a]! - G.x0[b]!, G.z0[a]! - G.z0[b]!);
      assert.ok(d >= sp.territory, `${sp.key}: groups ${a} and ${b} settled ${d.toFixed(0)} m apart, within its territory of ${sp.territory} m`);
    }
  });
});

test('a living run and a history run of the same days give the same animals and fields, day by day (the M3 gate)', () => {
  const living = world(), history = copyOf(living), start = dayOf(living);
  const sim = new Sim(living, new LocalPool(living, 3)), stats = emptyStats();
  for (let d = start + 1; d <= start + 2; d++) {
    sim.runUntil(d * DAY);
    passTime(history, d * DAY, stats);
    assert.equal(living.t, history.t);
    assert.equal(lifeHash(living), lifeHash(history), `day ${d}: the living world's animals and fields differ from history's`);
  }
  // The bodies moved in the living world: by their own minds, with their groups.
  let moved = 0;
  for (let i = 0; i < living.animalSlots; i++) if (living.bodies.t1[i]! > start * DAY) moved++;
  assert.ok(moved > 0.5 * sum(faunaCensus(living, living.t).alive), `${moved} bodies moved`);
});

test('a copy of the world goes on exactly like the original: nothing of the animals is kept outside the state', () => {
  const original = world(), stats = emptyStats(), start = dayOf(original);
  // Copies made on days all through a year (the births, the den, the neck open and shut, mid plant step and at its
  // start) go on for a few days beside the original, whose caches are warm.
  for (let d = start + 3; d < start + 365; d += 29) {
    passTime(original, d * DAY, stats);
    const copy = copyOf(original), aside = emptyStats();
    for (let k = 1; k <= 4; k++) {
      passTime(original, (d + k) * DAY, stats);
      passTime(copy, (d + k) * DAY, aside);
      assert.equal(lifeHash(copy), lifeHash(original), `copied on day ${d}: it parts from the original ${k} days on`);
    }
  }
});

test('wanderers over the neck: a copy made on the evening they come goes on like the original', () => {
  // The geese gone, wanderers come over the neck now and then while it is open; they plan from the day they come.
  const original = world(), A = mutable(original).animals, goose = speciesIndex('goose'), stats = emptyStats(), start = dayOf(original);
  for (let i = 0; i < original.animalSlots; i++) if (A.species[i] === goose) A.diesAt[i] = original.t;
  let d = start;
  while (stats.fauna.arrived[goose] === 0) {
    assert.ok(++d < start + 365, 'no geese came over the neck in a year');
    passTime(original, d * DAY, stats);
  }
  const copy = copyOf(original), aside = emptyStats();
  for (let k = 1; k <= 3; k++) {
    passTime(original, (d + k) * DAY, stats);
    passTime(copy, (d + k) * DAY, aside);
    assert.equal(lifeHash(copy), lifeHash(original), `geese came on day ${d}: the copy parts from the original ${k} days on`);
  }
});

test('a year adds up: the living are the first day\'s with the born and the arrived, less the dead; every kill a hunted death', () => {
  const state = world(), stats = emptyStats(), start = dayOf(state), end = start + 365;
  // Day `start`'s step ran at genesis (its births and deaths fall within it): count from the next day's start.
  const first = faunaCensus(state, (start + 1) * DAY).alive;
  passTime(state, end * DAY, stats);
  // The stats hold days start + 1 … end; day `end`'s births and deaths fall before (end + 1) · DAY.
  const last = faunaCensus(state, (end + 1) * DAY).alive, F = stats.fauna, causes = CAUSES.length;
  let kills = 0, hunted = 0;
  SPECIES.forEach((sp, s) => {
    let died = 0;
    for (let c = 1; c < causes; c++) died += F.died[s * causes + c]!;
    assert.equal(F.died[s * causes]!, 0, `${sp.key}: every death has a cause`);
    assert.equal(last[s], first[s]! + F.births[s]! + F.arrived[s]! - died, `${sp.key}: ${first[s]} + ${F.births[s]} born + ${F.arrived[s]} arrived − ${died} died ≠ ${last[s]}`);
    kills += F.kills[s]!;
    hunted += F.died[s * causes + HUNTED]!;
  });
  assert.equal(hunted, kills, 'every kill is a hunted death and every hunted death a kill');
  assert.ok(kills > 0 && sum(F.births) > 0, `a year of ${kills} kills and ${sum(F.births)} births`);
  assert.ok(sum(last) < 0.9 * state.animalSlots, `${sum(last)} animals in ${state.animalSlots} slots`);
});

test('every group can say why it is where it is: its purpose, what its place offers, how safe it is', () => {
  const state = world(), stats = emptyStats(), G = state.groups;
  passTime(state, (dayOf(state) + 120) * DAY, stats); // into summer: hunts, the young, the neck open
  const seen = new Set<number>();
  let groups = 0;
  for (let g = 0; g < state.groupSlots; g++) {
    if (G.count[g] === 0 || G.species[g] === EMPTY) continue;
    groups++;
    const p = G.purpose[g]!;
    assert.ok(p < PURPOSES.length, `group ${g}: purpose ${p}`);
    seen.add(p);
    for (const [what, v] of [['fed', G.fed[g]!], ['safe', G.whySafe[g]!]] as const) assert.ok(v >= 0 && v <= 1, `group ${g}: ${what} ${v}`);
    assert.ok(G.whyFood[g]! >= 0 && Number.isFinite(G.whyFood[g]!) && G.whyMoved[g]! >= 0, `group ${g}: why ${G.whyFood[g]}, ${G.whyMoved[g]}`);
  }
  assert.ok(groups > 100, `${groups} groups`);
  assert.ok(seen.size >= 4, `the groups have their reasons: ${[...seen].map((p) => PURPOSES[p]).join(', ')}`);
});
