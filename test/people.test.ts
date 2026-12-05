/**
 * The people (src/sim/people.ts, peoples.ts, folk.ts): sound peoples and standings; a world that opens with every
 * people's bands on land they like, by fresh water, apart from the folk they fear; a living run and a history run of the
 * same days that give the same people (day by day); a copy of the world that goes on like the original (nothing of
 * their lives is kept outside the state); a year whose numbers add up; and every band able to say why it is where it
 * is. Fifty years on many seeds, and whether villages form there from needs alone (M4's gate), is the observatory's
 * (`npm run observe -- --check`, docs/CHECKS.md).
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  aliveAt, copyState, DAY, DEATHS, EMPTY, emptyStats, FACTION_COUNT, FOODS, genesis, HOUR, indoorsAt, KILLED, CAUSES, lifeHash, LocalPool, nightHour, passTime, peopleCensus,
  PEOPLES, PEOPLE_COUNT, PLANS, positionAt, Sim, SimState, SPECIES, speciesIndex, STANDING, TRACT_SIDE,
} from '../src/sim';

/** The opening world of seed 2, made once: each test works on its own copy. */
let opening: SimState | null = null;
function world(): SimState {
  opening ??= genesis({ seed: 2, agents: 0 });
  return copyState(opening);
}

const sum = (a: readonly number[]): number => a.reduce((x, y) => x + y, 0);
const dayOf = (state: SimState): number => Math.round(state.t / DAY);

test('the peoples: every row is sound, every standing set', () => {
  const keys = new Set<string>();
  for (const pe of PEOPLES) {
    assert.ok(!keys.has(pe.key), `${pe.key} twice`);
    keys.add(pe.key);
    assert.match(pe.colour, /^#[0-9a-f]{6}$/, `${pe.key}: an sRGB hex colour`);
    assert.ok(pe.maturity > 0 && pe.maturity < pe.fertileUntil && pe.fertileUntil < pe.lifespan, `${pe.key}: grown, then fertile, then old`);
    assert.ok(pe.settledInterval > 0 && pe.settledInterval <= pe.interval, `${pe.key}: children come no slower settled`);
    const [lo, usual, hi] = pe.band;
    assert.ok(lo >= 2 && lo <= usual && usual <= hi && hi >= 2 * lo, `${pe.key}: band sizes ${pe.band} (a split leaves two bands)`);
    assert.equal(pe.foods.length, FOODS, `${pe.key}: a use for every food`);
    assert.ok(pe.foods.every((f) => f >= 0 && f <= 1) && pe.hunting >= 0 && pe.hunting <= 1 && pe.tills >= 0 && pe.tills <= 1, `${pe.key}: shares in 0..1`);
    for (const key of Object.keys(pe.game)) assert.doesNotThrow(() => speciesIndex(key), `${pe.key} hunts ${key}, a kind that exists`);
    assert.ok(pe.reach >= TRACT_SIDE && pe.walk > 0 && pe.hutHolds > 0 && pe.hutWork > 0 && pe.bands > 0, `${pe.key}: reach, pace, huts, bands`);
    assert.ok(pe.heights[0] < pe.heights[1], `${pe.key}: heights`);
  }
  assert.equal(STANDING.length, FACTION_COUNT * FACTION_COUNT);
  for (let a = 0; a < FACTION_COUNT; a++) {
    assert.ok(STANDING[a * FACTION_COUNT + a]! > 0, `${PEOPLES[a]!.key} stands well with its own`);
    for (let b = 0; b < FACTION_COUNT; b++) assert.ok(Math.abs(STANDING[a * FACTION_COUNT + b]!) <= 1, 'standings in −1..1');
  }
});

test("a world opens with every people's bands on land, by fresh water, apart from the folk they fear", () => {
  const state = world(), Bd = state.bands, c = peopleCensus(state, state.t);
  PEOPLES.forEach((pe, p) => {
    assert.equal(c.bands[p], pe.bands, `${pe.key}: ${c.bands[p]} bands`);
    assert.ok(c.alive[p]! >= pe.bands * pe.band[0], `${pe.key}: ${c.alive[p]} people`);
    assert.ok(c.children[p]! > 0 && c.children[p]! < c.alive[p]!, `${pe.key}: children and grown ones`);
  });
  const h = state.size / 2, n = state.fieldSide, cell = (x: number, z: number): number => Math.floor((z + h) / state.fieldCell) * n + Math.floor((x + h) / state.fieldCell);
  for (let g = 0; g < state.bandSlots; g++) {
    if (Bd.people[g] === EMPTY || Bd.count[g] === 0) continue;
    const q = cell(Bd.x1[g]!, Bd.z1[g]!), key = PEOPLES[Bd.people[g]!]!.key;
    assert.equal(state.field.land[q], 1, `a ${key} band camps on land`);
    assert.ok(state.field.water[q]! < 1_500, `a ${key} band camps within 1.5 km of fresh water (${state.field.water[q]!.toFixed(0)} m)`);
    for (let o = 0; o < state.bandSlots; o++) {
      if (o === g || Bd.people[o] === EMPTY || Bd.count[o] === 0) continue;
      const d = Math.hypot(Bd.x1[o]! - Bd.x1[g]!, Bd.z1[o]! - Bd.z1[g]!), fear = STANDING[Bd.faction[g]! * FACTION_COUNT + Bd.faction[o]!]!;
      if (fear < -0.5) assert.ok(d >= 1_900, `a ${key} band camps ${d.toFixed(0)} m from a ${PEOPLES[Bd.people[o]!]!.key} band it fears`);
    }
  }
});

test('a living run and a history run of the same days give the same people, day by day; the bodies show their bands', () => {
  const living = world(), history = copyState(living), start = dayOf(living);
  const sim = new Sim(living, new LocalPool(living, 3)), stats = emptyStats();
  for (let d = start + 1; d <= start + 2; d++) {
    sim.runUntil(d * DAY);
    passTime(history, d * DAY, stats);
    assert.equal(lifeHash(living), lifeHash(history), `day ${d}: the living world's people differ from history's`);
  }
  // Every living person's body moved by its own mind, and sleeps by its band's camp at midnight (where the camp is
  // now: a band that moves today has not set out yet).
  const P = living.persons, F = living.folk, Bd = living.bands, body = new Float64Array(2), camp = new Float64Array(2);
  let alive = 0, moved = 0, home = 0;
  for (let i = 0; i < living.personSlots; i++) {
    if (!aliveAt(P.people, P, i, living.t)) continue;
    alive++;
    if (F.thinks[i]! > 2) moved++;
    positionAt(F, i, living.t, body);
    positionAt(Bd, P.band[i]!, living.t, camp);
    if (Math.hypot(body[0]! - camp[0]!, body[1]! - camp[1]!) < 200) home++;
  }
  assert.ok(alive > 0 && moved === alive, `${moved} of ${alive} bodies thought`);
  assert.ok(home > 0.9 * alive, `${home} of ${alive} at their camps at midnight`);
});

test('at night the people sleep: indoors where their camp has huts, on the ground where it has none; by day no one is indoors', () => {
  const st = world(), P = st.persons, Bd = st.bands, huts = st.sites.huts as unknown as Uint16Array;
  assert.ok(nightHour(0) && nightHour(22) && !nightHour(7) && !nightHour(12));
  // The opening world at midnight, everyone asleep by their camp; give the first band's site two huts.
  const first = Bd.site[P.band[0]!]!;
  huts[first] = 2;
  let inside = 0, outside = 0, wrong = 0;
  for (let i = 0; i < st.personSlots; i++) {
    if (!aliveAt(P.people, P, i, st.t)) continue;
    const housed = Bd.site[P.band[i]!] === first;
    if (indoorsAt(st, i, st.t)) inside++; else outside++;
    if (indoorsAt(st, i, st.t) !== housed) wrong++;
    if (indoorsAt(st, i, st.t + 12 * HOUR)) wrong++;
  }
  assert.ok(inside > 0 && outside > 0 && wrong === 0, `${inside} indoors, ${outside} out, ${wrong} wrong`);
});

test('a copy of the world goes on exactly like the original: nothing of the people is kept outside the state', () => {
  const original = world(), stats = emptyStats(), start = dayOf(original);
  // Copies made on days all through a year (the seasons' foods, the sowing, the harvest, mid plant step) go on beside
  // the original, whose caches are warm.
  for (let d = start + 5; d < start + 365; d += 47) {
    passTime(original, d * DAY, stats);
    const copy = copyState(original), aside = emptyStats();
    for (let k = 1; k <= 3; k++) {
      passTime(original, (d + k) * DAY, stats);
      passTime(copy, (d + k) * DAY, aside);
      assert.equal(lifeHash(copy), lifeHash(original), `copied on day ${d}: it parts from the original ${k} days on`);
    }
  }
});

test("a year adds up: the living are the first day's with the born, less the dead; every animal killed by people a kill", () => {
  const state = world(), stats = emptyStats(), start = dayOf(state), end = start + 365;
  const first = peopleCensus(state, (start + 1) * DAY).alive;
  passTime(state, end * DAY, stats);
  const last = peopleCensus(state, (end + 1) * DAY).alive, P = stats.people, deaths = DEATHS.length;
  PEOPLES.forEach((pe, p) => {
    let died = 0;
    for (let c = 1; c < deaths; c++) died += P.died[p * deaths + c]!;
    assert.equal(P.died[p * deaths]!, 0, `${pe.key}: every death has a cause`);
    assert.equal(last[p], first[p]! + P.births[p]! - died, `${pe.key}: ${first[p]} + ${P.births[p]} born − ${died} died ≠ ${last[p]}`);
  });
  let killed = 0;
  SPECIES.forEach((_, s) => { killed += stats.fauna.died[s * CAUSES.length + KILLED]!; });
  assert.equal(killed, sum(P.kills), 'every animal killed by people is a kill of theirs');
  assert.ok(sum(P.births) > 0 && P.gathered > 0 && P.huts > 0 && sum(P.kills) > 0, `a year of ${sum(P.births)} births, ${P.huts} huts, ${sum(P.kills)} kills`);
  // Their timber and firewood are felled round their camps, and the clearings take their share of the woods' ground.
  assert.ok(P.felled > 0, 'trees are felled');
  let cleared = 0;
  for (let k = 0; k < state.field.cleared.length; k++) cleared += state.field.cleared[k]!;
  assert.ok(cleared > 0, 'the camps have clearings');
  assert.ok(sum(last) < 0.5 * state.personSlots, `${sum(last)} people in ${state.personSlots} slots`);
  assert.equal(PEOPLE_COUNT, PEOPLES.length);
});

test('every band can say why it is where it is: its plan, the food here, the best elsewhere', () => {
  const state = world();
  passTime(state, state.t + 60 * DAY, emptyStats());
  const Bd = state.bands;
  let bands = 0;
  for (let g = 0; g < state.bandSlots; g++) {
    if (Bd.people[g] === EMPTY || Bd.count[g] === 0) continue;
    bands++;
    assert.ok(Bd.purpose[g]! < PLANS.length && PLANS[Bd.purpose[g]!]!.length > 0, `band ${g}: a plan`);
    assert.ok(Number.isFinite(Bd.whyFood[g]!) && Bd.whyFood[g]! >= 0 && Bd.whyFood[g]! <= 1.5, `band ${g}: the food here, ${Bd.whyFood[g]}`);
    assert.ok(Number.isFinite(Bd.whyElse[g]!) && Bd.whyElse[g]! >= 0, `band ${g}: the best elsewhere, ${Bd.whyElse[g]}`);
    assert.ok(Bd.site[g]! >= 0 && state.sites.people[Bd.site[g]!] === Bd.people[g], `band ${g}: camps at a site of its people`);
  }
  assert.ok(bands >= sum(PEOPLES.map((pe) => pe.bands)) * 0.8, `${bands} bands`);
});
