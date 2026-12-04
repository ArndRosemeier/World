/**
 * The state hash: one number for the whole state, for "same seed, same world" (local determinism, decision 2).
 * FNV-1a over every 32-bit word of every table (agents, places, clock, minds, dragons, field, animals, bodies,
 * groups), mixed per table.
 */
import { hash32 } from '@futuremagic/core';
import type { SimState } from './state';

function words(buffer: ArrayBufferLike, h: number): number {
  const w = new Uint32Array(buffer);
  for (let i = 0; i < w.length; i++) h = Math.imul(h ^ w[i]!, 0x01000193);
  return hash32(h);
}

/** The hash of the state, as 8 hex digits. */
export function stateHash(state: SimState): string {
  let h = 0x811c9dc5;
  h = words(state.shared.agents, h);
  h = words(state.shared.places, h);
  h = words(state.shared.clock, h);
  h = words(state.shared.minds, h);
  h = words(state.shared.dragons, h);
  h = words(state.shared.field, h);
  h = words(state.shared.animals, h);
  h = words(state.shared.bodies, h);
  h = words(state.shared.groups, h);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/**
 * The hash of the world's life alone: the fields, the animals' lives and their groups, not where the bodies stand nor
 * any mind. A living run and a history run of the same days must agree on it (the M3 gate, tools/agree).
 */
export function lifeHash(state: SimState): string {
  let h = 0x811c9dc5;
  h = words(state.shared.field, h);
  h = words(state.shared.animals, h);
  h = words(state.shared.groups, h);
  return (h >>> 0).toString(16).padStart(8, '0');
}
