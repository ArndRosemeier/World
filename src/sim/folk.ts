/**
 * The people's bodies in the living world: each one thinks when it is due (the think phase, in the shards, against the
 * frozen state) and appends one intent; the commit moves it. The plan is its band's (people.ts, one plan a day); the
 * body only shows it:
 *
 *  - With its band on the move, it walks with the band.
 *  - At night it sleeps by the camp.
 *  - By day a grown one goes out to forage: two trips, morning and afternoon, to a spot in its people's reach, works
 *    there a while, comes back to the camp at midday and at evening. Children and the old keep near the camp.
 *
 * Nothing here changes a life: births, deaths, food and the band's way are the day's step's, so a history run that
 * skips the bodies reaches the same people (people.ts `placeFolk` puts the bodies where their bands are).
 */
import { BodyThinker, clampToMap, dailySpot, GRAZING, RESTING } from './bodies';
import { DASH, Intents, PAUSE, STROLL } from './intents';
import { CAMP_SPREAD } from './people';
import { PEOPLES } from './peoples';
import { SALT } from './random';
import { movingAt, positionAt, type SimState } from './state';
import { DAY, HOUR, YEAR } from './time';

/** A body at work (foraging, gathering, tending): the animals' grazing mode (fauna.ts `GRAZING`), named for people. */
export const WORKING = GRAZING;

/** Hours a grown one goes out (morning trip from, back for midday, afternoon trip from, back for the evening). */
const OUT = [7, 12, 13, 18.5] as const;
/** The share of its people's reach a forager's spot lies within. */
const FORAGE = 0.6;

export class Folk extends BodyThinker {
  private readonly pos = new Float64Array(2);
  private readonly camp = new Float64Array(2);
  private readonly spot = new Float64Array(2);

  constructor(state: SimState) {
    super(state, SALT.folk, 'persons');
  }

  /** No person lives in a slot past the last in use (the people's day sets it). */
  protected override last(hi: number): number {
    return Math.min(hi, this.state.clock.folkTop[0]!);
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
    const night = hour < OUT[0] - 1 || hour >= 21;
    if (night) {
      const wake = (hour >= 21 ? 24 - hour + OUT[0] - 1 : OUT[0] - 1 - hour) * HOUR;
      out.push(id, PAUSE, Math.max(10 * 60, wake + 20 * 60 * this.rnd(i, 3)), RESTING, tau);
      return;
    }
    out.push(id, PAUSE, (15 + 30 * this.rnd(i, 4)) * 60, grown || age >= 6 ? WORKING : RESTING, tau);
  }
}
