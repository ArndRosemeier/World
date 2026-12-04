/**
 * The state hash: one number for the whole state, for "same seed, same world" (local determinism, decision 2).
 * FNV-1a over every 32-bit word of every table (agents, places, clock, minds, dragons, field, animals, bodies,
 * groups, persons, folk, bands, sites, tracts), mixed per table.
 */
import { hash32 } from '@futuremagic/core';
import type { SimState } from './state';

/** The tables of the whole state, and of the world's life alone (`lifeHash`), by their names in the shared state. */
const STATE_TABLES = ['agents', 'places', 'clock', 'minds', 'dragons', 'field', 'animals', 'bodies', 'groups', 'persons', 'folk', 'bands', 'sites', 'tracts'] as const;
const LIFE_TABLES = ['field', 'animals', 'groups', 'persons', 'bands', 'sites', 'tracts'] as const;

/** FNV-1a over every 32-bit word of the named tables of `state`, mixed per table, as 8 hex digits. */
function hashOf(state: SimState, tables: readonly (typeof STATE_TABLES)[number][]): string {
  let h = 0x811c9dc5;
  for (const name of tables) {
    const w = new Uint32Array(state.shared[name]);
    for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i]!, 0x01000193);
    h = hash32(h);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** The hash of the state, as 8 hex digits. */
export function stateHash(state: SimState): string {
  return hashOf(state, STATE_TABLES);
}

/**
 * The hash of the world's life alone: the fields, the animals' lives and their groups, the people's lives, bands,
 * sites and tracts; not where the bodies stand nor any mind. A living run and a history run of the same days must
 * agree on it (the M3 and M4 gates: test/fauna.test.ts, test/people.test.ts).
 */
export function lifeHash(state: SimState): string {
  return hashOf(state, LIFE_TABLES);
}
