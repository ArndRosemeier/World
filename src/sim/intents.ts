/**
 * Intents: what the think phase hands the commit. A thinker never writes the state; it appends one intent per agent
 * that thought, and the commit applies them all (commit.ts).
 *
 * One buffer per shard, shared with the shard's thread: slot 0 holds the count, then rows of
 * [agent, kind, a, b, time].
 */
import { newBuffer } from './table';

/** Walk to place `a` and claim it. */
export const GO = 1;
/** Walk to the point (a, b) without an errand. */
export const ROAM = 2;
/** Arrived at the claimed place: start meeting the need. */
export const BEGIN = 3;
/** The need is met: leave the place. */
export const FINISH = 4;
/** Stay where it is for `a` game seconds. */
export const WAIT = 5;

export const INTENT_NAMES = ['', 'go', 'roam', 'begin', 'finish', 'wait'] as const;

const ROW = 5;

export class Intents {
  readonly buf: Float64Array;
  readonly capacity: number;

  /** Over an existing buffer (a thinker's view of its shard's intents). */
  constructor(buffer: ArrayBufferLike) {
    this.buf = new Float64Array(buffer);
    this.capacity = (this.buf.length - 1) / ROW;
  }

  /** A buffer for up to `capacity` intents. */
  static allocate(capacity: number, shared: boolean): ArrayBufferLike {
    return newBuffer((1 + capacity * ROW) * 8, shared);
  }

  get count(): number {
    return this.buf[0]!;
  }

  clear(): void {
    this.buf[0] = 0;
  }

  push(agent: number, kind: number, a: number, b: number, time: number): void {
    const n = this.buf[0]!;
    if (n >= this.capacity) throw new Error(`intents: shard buffer full (${this.capacity}); an agent thought twice in one tick`);
    const o = 1 + n * ROW;
    this.buf[o] = agent; this.buf[o + 1] = kind; this.buf[o + 2] = a; this.buf[o + 3] = b; this.buf[o + 4] = time;
    this.buf[0] = n + 1;
  }

  agent(r: number): number { return this.buf[1 + r * ROW]!; }
  kind(r: number): number { return this.buf[2 + r * ROW]!; }
  a(r: number): number { return this.buf[3 + r * ROW]!; }
  b(r: number): number { return this.buf[4 + r * ROW]!; }
  time(r: number): number { return this.buf[5 + r * ROW]!; }
}
