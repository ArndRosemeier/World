/**
 * Needs in closed form: a need's level is a function of time since it was last met, so nothing ticks it. An agent
 * keeps, per need, the time it was last met (`needAt`) and its own rate (`needRate`, 1 for an average body).
 *
 *   level(t) = min(1, (t - needAt) * needRate / (HOURS_TO_FULL * 3600))
 *
 * Each need is met at one kind of place (place kind = need index).
 */
import { HOUR } from './time';

export const THIRST = 0;
export const HUNGER = 1;
export const FATIGUE = 2;
export const NEEDS = 3;
export const NEED_NAMES = ['thirst', 'hunger', 'fatigue'] as const;

/** Hours from met to desperate (level 1) at rate 1. */
export const HOURS_TO_FULL: readonly number[] = [10, 16, 18];
/** Game seconds it takes to meet each need at its place: a drink, a meal, a night's sleep. */
export const MEET_SECONDS: readonly number[] = [180, 1_500, 6.5 * HOUR];

/** A need's level in [0, 1] at time `t`. */
export function needLevel(k: number, needAt: number, rate: number, t: number): number {
  const l = ((t - needAt) * rate) / (HOURS_TO_FULL[k]! * HOUR);
  return l < 0 ? 0 : l > 1 ? 1 : l;
}
