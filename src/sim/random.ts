/**
 * The simulation's randomness: every number is a hash of the world seed and where it is used, never a stream that
 * one more call would shift. An agent's numbers come from (seed, agent, thinks, n): `thinks` counts the agent's
 * applied intents, so a thought draws the same numbers on any thread, in any shard layout.
 */
import { hash3i, hashCombine, hashToFloat } from '@futuremagic/core';

/** Salts for the uses of a random number that are not an agent's thought. */
export const SALT = { genesis: 0x67656e65, commit: 0x636f6d6d } as const;

/** The `n`-th number in [0, 1) of the agent's thought number `thinks`. */
export function agentRandom(seed: number, agent: number, thinks: number, n: number): number {
  return hashToFloat(hash3i(seed, agent, thinks, n));
}

/** A number in [0, 1) for (salt, a, b) under the world seed. */
export function worldRandom(seed: number, salt: number, a: number, b: number): number {
  return hashToFloat(hash3i(hashCombine(seed, salt), a, b, 0));
}
