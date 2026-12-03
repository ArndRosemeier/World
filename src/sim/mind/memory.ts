/**
 * The mind's small data structures: the memory ring, the relations list and the inbox. The one place each is written,
 * by the agent's own thinker (think phase) or by the commit.
 */
import { INBOX, MEMORIES, NONE, RELATIONS, type MindColumns } from '../state';

/** What a memory is about (its `place` slot holds a place id, or an agent id for MET). */
export const MEM_MET_NEED = 1;
export const MEM_REFUSED = 2;
export const MEM_MET = 3;
export const MEM_TOLD = 4;
export const MEM_ALARM = 5;
export const MEM_PLANNED = 6;

/** Adds a memory, overwriting the oldest once the ring is full. */
export function remember(m: MindColumns, i: number, kind: number, place: number, t: number, salience: number): void {
  const head = m.memHead[i]!, o = i * MEMORIES + head;
  m.memKind[o] = kind; m.memPlace[o] = place; m.memTime[o] = t; m.memSalience[o] = salience;
  m.memHead[i] = (head + 1) % MEMORIES;
  if (m.memCount[i]! < MEMORIES) m.memCount[i]!++;
}

/** The slot of agent `i`'s relation with `other`, or -1. */
export function relationOf(m: MindColumns, i: number, other: number): number {
  const base = i * RELATIONS, n = m.relCount[i]!;
  for (let r = 0; r < n; r++) if (m.relId[base + r] === other) return r;
  return -1;
}

/**
 * Strengthens (or starts) agent `i`'s relation with `other` by `by`, seen at `t`. A new relation in a full list
 * replaces the weakest, if it is weaker than `by`.
 */
export function befriend(m: MindColumns, i: number, other: number, by: number, t: number): void {
  const base = i * RELATIONS;
  let r = relationOf(m, i, other);
  if (r < 0) {
    const n = m.relCount[i]!;
    if (n < RELATIONS) { r = n; m.relCount[i] = n + 1; }
    else {
      let weakest = 0;
      for (let k = 1; k < RELATIONS; k++) if (m.relAffinity[base + k]! < m.relAffinity[base + weakest]!) weakest = k;
      if (m.relAffinity[base + weakest]! >= by) return;
      r = weakest;
    }
    m.relId[base + r] = other; m.relAffinity[base + r] = 0;
  }
  m.relAffinity[base + r] = Math.min(1, m.relAffinity[base + r]! + by);
  m.relSeen[base + r] = t;
}

/** Puts a message into agent `i`'s inbox (the commit's side); a full inbox drops the newest. Returns whether it fit. */
export function deliver(m: MindColumns, i: number, sender: number, need: number, place: number): boolean {
  const n = m.inCount[i]!;
  if (n >= INBOX) return false;
  const o = i * INBOX + n;
  m.inSender[o] = sender; m.inNeed[o] = need; m.inPlace[o] = place;
  m.inCount[i] = n + 1;
  return true;
}

/** Empties agent `i`'s inbox, calling `read` for each message in order (the owner's side, during think). */
export function drainInbox(m: MindColumns, i: number, read: (sender: number, need: number, place: number) => void): void {
  const n = m.inCount[i]!;
  for (let k = 0; k < n; k++) {
    const o = i * INBOX + k;
    read(m.inSender[o]!, m.inNeed[o]!, m.inPlace[o]!);
    m.inSender[o] = NONE;
  }
  m.inCount[i] = 0;
}
