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
/** Tell agent `a` about a place for a need: `b` = place * NEEDS_SLOT + need (the social layer). */
export const TELL = 6;
/** Asks for a deliberation slot (its plan or reflection is due); the commit grants slots (commit.ts). */
export const DELIBERATE = 7;

/** An animal walks to (a, b) (beasts.ts; its id is the agent count plus its slot). */
export const STROLL = 8;
/** An animal runs to (a, b): flight and chase. */
export const DASH = 9;
/** An animal stays where it is for `a` game seconds, doing `b` (fauna.ts body modes: grazing, resting, dead). */
export const PAUSE = 10;
/** A person walks to (a, b) carrying a load, more slowly (timber to the hut going up: folk.ts). */
export const HAUL = 11;
/** Kinds are below this: the commit's order key is the shuffled id times it, plus the kind. */
export const KINDS = 16;

export const INTENT_NAMES = ['', 'go', 'roam', 'begin', 'finish', 'wait', 'tell', 'deliberate', 'stroll', 'dash', 'pause', 'haul'] as const;
/** Packing of a TELL's (place, need) into one number. */
export const NEEDS_SLOT = 8;
/** Intents one agent may append in one tick: its choice, one word to another agent, and a request to deliberate. */
export const PER_AGENT = 3;
/** Intents one animal may append in one tick: its one choice. */
export const PER_ANIMAL = 1;

const ROW = 5;

export class Intents {
  readonly buf: Float64Array;
  readonly capacity: number;

  /** Over an existing buffer (a thinker's view of its shard's intents). */
  constructor(buffer: ArrayBufferLike) {
    this.buf = new Float64Array(buffer);
    this.capacity = (this.buf.length - 1) / ROW;
  }

  /** A buffer for up to `capacity` intents (a shard of n agents needs n * PER_AGENT). */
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
    if (n >= this.capacity) throw new Error(`intents: shard buffer full (${this.capacity}); an agent appended more than ${PER_AGENT} intents in one tick`);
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
