/**
 * The simulation's randomness: every number is a hash of the world seed and where it is used, never a stream that
 * one more call would shift. An agent's numbers come from (seed, agent, thinks, n): `thinks` counts the agent's
 * applied intents, so a thought draws the same numbers on any thread, in any shard layout.
 */
import { hash3i, hashCombine, hashToFloat } from '@futuremagic/core';

/** Salts for the uses of a random number that are not an agent's thought. */
export const SALT = { genesis: 0x67656e65, commit: 0x636f6d6d, weather: 0x77656174, fire: 0x66697265, spread: 0x73707264, gap: 0x67617073, life: 0x6c696665, herd: 0x68657264, beast: 0x62656173, people: 0x70656f70, band: 0x62616e64, hunt: 0x68756e74, folk: 0x666f6c6b } as const;

/** The `n`-th number in [0, 1) of the agent's thought number `thinks`. */
export function agentRandom(seed: number, agent: number, thinks: number, n: number): number {
  return hashToFloat(hash3i(seed, agent, thinks, n));
}

/** A number in [0, 1) for (salt, a, b) under the world seed. */
export function worldRandom(seed: number, salt: number, a: number, b: number): number {
  return streamRandom(saltedSeed(seed, salt), a, b);
}

/** The world seed under a salt, for drawing many numbers of one use in a loop (`streamRandom`). */
export function saltedSeed(seed: number, salt: number): number {
  return hashCombine(seed, salt);
}

/** `worldRandom` with the salted seed made once (`saltedSeed`): the same numbers. `n` numbers several draws of one (a, b). */
export function streamRandom(salted: number, a: number, b: number, n = 0): number {
  return hashToFloat(hash3i(salted, a, b, n));
}
