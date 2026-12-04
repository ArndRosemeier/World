/**
 * Game time: game seconds since the world began, in a float64 (exact for whole seconds far past any run).
 */

/** One game day in game seconds. */
export const DAY = 86_400;
export const HOUR = 3_600;

/**
 * The commit step in game seconds. Every agent due in [t, t + TICK) thinks against the state at t; the commit then
 * applies all their intents at once, each at the agent's own due time. Fixed, so playback speed never changes what
 * happens: a world run at 1x and one run at 1000x reach the same state (test/determinism.test.ts).
 */
export const TICK = 5;

/** 1x speed: one game day in 24 real minutes (Arnd, decision 5 in the design doc). */
export const GAME_SECONDS_PER_REAL_SECOND = DAY / (24 * 60);

/** One game year: 365 game days. */
export const YEAR = 365 * DAY;

/** Where in its year the world begins: the spring equinox (0 is the year's first day, in midwinter). */
export const YEAR_START = 0.22;

/** Years since the start of the world's first year at game time `t`: the whole part counts years from 0, the fraction is the time of year. */
export function yearsAt(t: number): number {
  return t / YEAR + YEAR_START;
}

const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;

/** "Year 1, spring" for a game time. */
export function yearText(t: number): string {
  // A whole number of years after the start is still its day (a year's fraction is not exact in floating point).
  const y = yearsAt(t) + 1e-9, f = y - Math.floor(y);
  // Spring from the equinox (0.22), summer from the solstice (0.47), autumn from 0.72, winter from 0.97.
  const season = f < 0.22 ? 0 : f < 0.47 ? 1 : f < 0.72 ? 2 : f < 0.97 ? 3 : 0;
  return `Year ${Math.floor(y) + 1}, ${SEASONS[season]!}`;
}
