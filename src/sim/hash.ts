/**
 * The state hash: one number for the whole state, for "same seed, same world" (local determinism, decision 2).
 * FNV-1a over every 32-bit word of every table (agents, places, clock, minds, dragons, field, animals, bodies,
 * groups), mixed per table.
 */
import { hash32 } from '@futuremagic/core';
import type { SimState } from './state';

/** FNV-1a over every 32-bit word of the tables, mixed per table, as 8 hex digits. */
function hashOf(tables: readonly ArrayBufferLike[]): string {
  let h = 0x811c9dc5;
  for (const buffer of tables) {
    const w = new Uint32Array(buffer);
    for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i]!, 0x01000193);
    h = hash32(h);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The hash of the state, as 8 hex digits. */
export function stateHash(state: SimState): string {
  const s = state.shared;
  return hashOf([s.agents, s.places, s.clock, s.minds, s.dragons, s.field, s.animals, s.bodies, s.groups]);
}

/**
 * The hash of the world's life alone: the fields, the animals' lives and their groups, not where the bodies stand nor
 * any mind. A living run and a history run of the same days must agree on it (the M3 gate: test/fauna.test.ts).
 */
export function lifeHash(state: SimState): string {
  return hashOf([state.shared.field, state.shared.animals, state.shared.groups]);
}
