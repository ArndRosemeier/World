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
