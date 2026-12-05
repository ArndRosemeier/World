/**
 * The people's bodies in the living world: each one thinks when it is due (the think phase, in the shards, against the
 * frozen state) and appends one intent; the commit moves it. The plan is its band's (people.ts, one plan a day); the
 * body only shows it:
 *
 *  - With its band on the move, it walks with the band.
 *  - At night it sleeps by the camp.
 *  - By day a grown one goes out to forage: two trips, morning and afternoon, to a spot in its people's reach, works
 *    there a while, comes back to the camp at midday and at evening. Children and the old keep near the camp.
 *  - On a day its people build at its band's site (SITE `building`), some of the grown ones build instead (as many as
 *    find room round the hut, `ROOM`), at the hut going up (`hutSpot`), going round it from side to side.
 *
 * Nothing here changes a life: births, deaths, food and the band's way are the day's step's, so a history run that
 * skips the bodies reaches the same people (people.ts `placeFolk` puts the bodies where their bands are).
 */
import { BodyThinker, BUILDING, CARRYING, clampToMap, dailySpot, FELLING, GRAZING, RESTING } from './bodies';
import { DASH, HAUL, Intents, PAUSE, STROLL } from './intents';
import { clearingRadius, hutSpot } from './camp';
import { CAMP_SPREAD, FELL } from './people';
import { PEOPLES } from './peoples';
import { SALT } from './random';
import { cellAtPoint } from './life';
import { BROADLEAF, PINE } from './plants';
import { GUILDS, movingAt, positionAt, type SimState } from './state';
import { DAY, HOUR, YEAR } from './time';

/** A body at work (foraging, gathering, tending): the animals' grazing mode (fauna.ts `GRAZING`), named for people. */
export const WORKING = GRAZING;

/** Hours a grown one goes out (morning trip from, back for midday, afternoon trip from, back for the evening). */
const OUT = [7, 12, 13, 18.5] as const;
/** The hour the people go to sleep; they wake an hour before the morning trip. */
const BED = 21;

/** Whether `hour` (0..24) is night for the people: from BED until an hour before they go out, they sleep. */
export function nightHour(hour: number): boolean {
  return hour < OUT[0] - 1 || hour >= BED;
}

/**
 * Whether person `i` is asleep indoors at `t`: resting by night at a camp whose site has huts standing (inside one:
 * the view draws neither their body nor their post). Out in a camp of no huts they sleep on the ground.
 */
export function indoorsAt(st: SimState, i: number, t: number): boolean {
  const F = st.folk;
  if (F.mode[i] !== RESTING || movingAt(F, i, t)) return false;
  const day = Math.floor(t / DAY);
  if (!nightHour((t - day * DAY) / HOUR)) return false;
  const site = st.bands.site[st.persons.band[i]!]!;
  return site >= 0 && st.sites.huts[site]! > 0;
}
/** The share of its people's reach a forager's spot lies within. */
const FORAGE = 0.6;
/** How far out from a hut's walls its builders work (m), and how much of the wall each needs (m). */
const AT_WALL = 0.7, ROOM = 2;
/** How far into the woods beyond its clearing's edge a feller works (m), and the share of its stints that end with a log hauled to the hut. */
const IN_WOODS = 2, HAUL_SHARE = 0.4;
/** Ways out from the camp a feller weighs each day for the most wooded. */
const WAYS = 3;

export class Folk extends BodyThinker {
  private readonly pos = new Float64Array(2);
  private readonly camp = new Float64Array(2);
  private readonly spot = new Float64Array(2);
  private readonly hut = new Float64Array(3);

  constructor(state: SimState) {
    super(state, SALT.folk, 'persons');
  }

  /** No person lives in a slot past the last in use (the people's day sets it). */
  protected override last(hi: number): number {
    return Math.min(hi, this.state.clock.folkTop[0]!);
  }

  /** The share of a band of `count` that builds a hut of `shape` on a building day: about one grown one per `ROOM` metres of its walls. */
  private builders(shape: readonly number[], count: number): number {
    return (2 * (shape[0]! + shape[2]!)) / ROOM / Math.max(1, 0.6 * count);
  }

  /**
   * Felling the timber for the hut going up (`hut`, its spot): at the edge of the site's clearing (camp.ts), a spot
   * of its own for the day, chopping a while; now and then hauling a log to the pile beside the hut, and laying it down.
   */
  private fell(i: number, id: number, tau: number, site: number, day: number, out: Intents): void {
    const S = this.state.sites, mode = this.state.folk.mode[i]!, pos = this.pos, hut = this.hut;
    if (mode === CARRYING) { out.push(id, PAUSE, 90, BUILDING, tau); return; }
    if (mode === FELLING && this.rnd(i, 9) < HAUL_SHARE) {
      // To the pile: out from the hut's side (its width's axis, u), along it at random.
      const [w, , l] = PEOPLES[S.people[site]!]!.hutShape, a = w / 2 + 2.5, b = (this.rnd(i, 10) - 0.5) * 0.6 * l;
      const c = Math.cos(hut[2]!), n = Math.sin(hut[2]!);
      out.push(id, HAUL, hut[0]! + c * a + n * b, hut[1]! - n * a + c * b, tau);
      return;
    }
    // Where the woods are: the most wooded of a few ways out (the day's), a little beyond the edge.
    const r = clearingRadius(S, site) + IN_WOODS, st = this.state, cs = st.fieldSide, cell = st.size / cs;
    let a = 0, most = -1;
    for (let k = 0; k < WAYS; k++) {
      const b = 2 * Math.PI * this.daily(i, day, 9 + k), q = cellAtPoint(st.size, cell, cs, S.x[site]! + (r + 30) * Math.cos(b), S.z[site]! + (r + 30) * Math.sin(b));
      const trees = st.field.cover[q * GUILDS + BROADLEAF]! + st.field.cover[q * GUILDS + PINE]!;
      if (trees > most) { most = trees; a = b; }
    }
    const fx = clampToMap(this.state, S.x[site]! + r * Math.cos(a)), fz = clampToMap(this.state, S.z[site]! + r * Math.sin(a));
    if (Math.hypot(pos[0]! - fx, pos[1]! - fz) > 3) out.push(id, STROLL, fx, fz, tau);
    else out.push(id, PAUSE, (15 + 25 * this.rnd(i, 11)) * 60, FELLING, tau);
  }

  protected think(i: number, id: number, tau: number, out: Intents): void {
    const s = this.state, P = s.persons, F = s.folk, Bd = s.bands;
    const pe = PEOPLES[P.people[i]!]!, g = P.band[i]!, pos = this.pos, camp = this.camp, spot = this.spot;
    positionAt(F, i, tau, pos);
    positionAt(Bd, g, tau, camp);
    const day = Math.floor(tau / DAY), hour = (tau - day * DAY) / HOUR, age = (tau - P.born[i]!) / YEAR;
    dailySpot(this.seed, i, day, CAMP_SPREAD, spot);
    const away = Math.hypot(pos[0]! - camp[0]! - spot[0]!, pos[1]! - camp[1]! - spot[1]!);
    if (movingAt(Bd, g, tau)) {
      this.follow(Bd, g, tau, spot, away > 400, id, out);
      return;
    }
    const grown = age >= pe.maturity && age < 0.85 * pe.lifespan;
    const late = 0.5 * this.daily(i, day, 2);
    const trip = hour >= OUT[0] + late && hour < OUT[1] ? 0 : hour >= OUT[2] + late && hour < OUT[3] ? 1 : -1;
    const site = Bd.site[g]!;
    if (grown && trip >= 0 && site >= 0 && s.sites.building[site] === day && this.daily(i, day, 7) < this.builders(pe.hutShape, Bd.count[g]!)) {
      hutSpot(s.sites, site, s.sites.huts[site]!, 1, this.hut);
      if (pe.timber > 0 && s.sites.work[site]! < FELL * pe.hutWork) { this.fell(i, id, tau, site, day, out); return; }
      // Building: at the hut going up, a while at a side of it, then at another.
      const [w, , l] = pe.hutShape, far = Math.hypot(pos[0]! - this.hut[0]!, pos[1]! - this.hut[1]!);
      if (far > Math.max(w, l) + 4 || F.mode[i] === BUILDING) {
        // A point by one of its walls: along it at random, out from it a little.
        const along = this.rnd(i, 5) < l / (w + l), side = this.rnd(i, 6) < 0.5 ? -1 : 1, at = this.rnd(i, 7) - 0.5;
        const a = along ? side * (w / 2 + AT_WALL) : at * w, b = along ? at * l : side * (l / 2 + AT_WALL);
        const yaw = this.hut[2]!, c = Math.cos(yaw), n = Math.sin(yaw);
        out.push(id, STROLL, this.hut[0]! + c * a + n * b, this.hut[1]! - n * a + c * b, tau);
      } else out.push(id, PAUSE, (10 + 25 * this.rnd(i, 8)) * 60, BUILDING, tau);
      return;
    }
    if (grown && trip >= 0) {
      // Out foraging: to the trip's spot, then a few steps about it, working.
      const a = 2 * Math.PI * this.daily(i, day, 3 + 2 * trip), r = FORAGE * pe.reach * Math.sqrt(this.daily(i, day, 4 + 2 * trip));
      const fx = clampToMap(s, camp[0]! + r * Math.cos(a)), fz = clampToMap(s, camp[1]! + r * Math.sin(a));
      const far = Math.hypot(pos[0]! - fx, pos[1]! - fz);
      if (far > 60) { out.push(id, STROLL, fx, fz, tau); return; }
      if (F.mode[i] === WORKING) {
        const b = 2 * Math.PI * this.rnd(i, 0), step = 5 + 25 * this.rnd(i, 1);
        out.push(id, STROLL, pos[0]! + step * Math.cos(b), pos[1]! + step * Math.sin(b), tau);
      } else out.push(id, PAUSE, (10 + 30 * this.rnd(i, 2)) * 60, WORKING, tau);
      return;
    }
    // At the camp: back to its place there; by day it sits and works about the camp, at night it sleeps.
    if (away > 8) { out.push(id, away > 1_500 ? DASH : STROLL, camp[0]! + spot[0]!, camp[1]! + spot[1]!, tau); return; }
    if (nightHour(hour)) {
      const wake = (hour >= BED ? 24 - hour + OUT[0] - 1 : OUT[0] - 1 - hour) * HOUR;
      out.push(id, PAUSE, Math.max(10 * 60, wake + 20 * 60 * this.rnd(i, 3)), RESTING, tau);
      return;
    }
    out.push(id, PAUSE, (15 + 30 * this.rnd(i, 4)) * 60, grown || age >= 6 ? WORKING : RESTING, tau);
  }
}
