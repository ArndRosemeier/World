/**
 * The link between the view and the simulation worker: one small shared block. The view says how far the simulation
 * should run (`target`) and how fast it shows it; the worker runs up to it and reports what it costs. A sequence
 * counter, odd while a commit writes, lets the view read the agents without a torn leg (`readConsistent`).
 *
 * A world without minds runs living (tick by tick, the animals' bodies each thinking) up to `LIVING_UP_TO`, and as
 * history above it (day by day, the bodies following their groups): docs/DESIGN.md, "1x … full minds to about a day
 * per 10–15 s, faster is history". Both give the same animals (test/fauna.test.ts), so the view may switch any time.
 */
import type { River } from '@futuremagic/land';
import type { Site } from '../land/site';
import type { SharedState } from '../sim/state';
import { newBuffer } from '../sim/table';
import { GAME_SECONDS_PER_REAL_SECOND } from '../sim/time';

/** The fastest a world without minds runs living, game seconds a real second (100x: a game day in about 14 s). */
export const LIVING_UP_TO = 100 * GAME_SECONDS_PER_REAL_SECOND;

// Float64 slots.
const TARGET = 0, SIM_T = 1, THINK_MS = 2, COMMIT_MS = 3, TICKS = 4, INTENTS = 5, RATE = 6, LIVING = 7;
const F64 = 8;
// Int32 slots, after the Float64 ones.
const SEQ = 0, WAKE = 1;
const I32 = 4;

/** What the simulation worker is asked to make. */
export interface WorldRequest {
  readonly seed: number;
  readonly agents: number;
  /** Shards: the worker thinks one, each other gets a thread. */
  readonly shards: number;
  /** The testbed's dragon storm (sim/events.ts `dragonStorm`), starting this many game hours in; none if left out. */
  readonly storm?: number;
  /** Whether the view draws the 2D map, which needs the ground's cells and the rivers (`WorldReady.map`). */
  readonly map?: boolean;
}

/** What the 2D map draws besides the shared state: the ground's cells (land/site.ts) and the rivers. */
export interface MapGround {
  readonly site: Site;
  readonly rivers: readonly River[];
}

/** The worker's first answer: the state to draw from and the link's block. */
export interface WorldReady {
  readonly type: 'ready';
  readonly shared: SharedState;
  readonly control: SharedArrayBuffer;
  /** Sent when the request asked for the map. */
  readonly map?: MapGround;
}

export interface WorldFailed {
  readonly type: 'error';
  readonly message: string;
}

export class Link {
  private readonly f: Float64Array;
  private readonly i: Int32Array;

  constructor(readonly control: SharedArrayBuffer) {
    this.f = new Float64Array(control, 0, F64);
    this.i = new Int32Array(control, F64 * 8, I32);
  }

  /** A new shared block for a link. */
  static newControl(): SharedArrayBuffer {
    return newBuffer(F64 * 8 + I32 * 4, true) as SharedArrayBuffer;
  }

  // The view's side.

  /** Asks the worker to simulate up to game time `t`, to be shown at `rate` game seconds a real second (and wakes it). */
  setTarget(t: number, rate: number): void {
    this.f[TARGET] = t;
    this.f[RATE] = rate;
    Atomics.add(this.i, WAKE, 1);
    Atomics.notify(this.i, WAKE);
  }

  /**
   * Runs `read` so that no commit wrote the state meanwhile: tries a few times, then reads anyway (a leg torn in one
   * frame is drawn a little off for that frame). Returns whether the read was clean.
   */
  readConsistent(read: () => void): boolean {
    for (let attempt = 0; attempt < 3; attempt++) {
      const s0 = Atomics.load(this.i, SEQ);
      if (s0 & 1) continue;
      read();
      if (Atomics.load(this.i, SEQ) === s0) return true;
    }
    read();
    return false;
  }

  // The worker's side.

  get target(): number { return this.f[TARGET]!; }

  /** Whether a world without minds runs living now (the view shows it at `LIVING_UP_TO` or slower). */
  get living(): boolean { return this.f[RATE]! <= LIVING_UP_TO; }

  /** Sleeps until the view moves the target, or `ms` pass. */
  sleep(ms: number): void {
    Atomics.wait(this.i, WAKE, Atomics.load(this.i, WAKE), ms);
  }

  beginCommit(): void { Atomics.add(this.i, SEQ, 1); }
  endCommit(): void { Atomics.add(this.i, SEQ, 1); }

  /** What the run reached and cost; `living`: ticks (else `ticks` counts the days of history). */
  report(simT: number, thinkMs: number, commitMs: number, ticks: number, intents: number, living = true): void {
    this.f[SIM_T] = simT; this.f[THINK_MS] = thinkMs; this.f[COMMIT_MS] = commitMs; this.f[TICKS] = ticks; this.f[INTENTS] = intents; this.f[LIVING] = living ? 1 : 0;
  }

  // Both.

  get simT(): number { return this.f[SIM_T]!; }
  get stats(): { thinkMs: number; commitMs: number; ticks: number; intents: number; living: boolean } {
    return { thinkMs: this.f[THINK_MS]!, commitMs: this.f[COMMIT_MS]!, ticks: this.f[TICKS]!, intents: this.f[INTENTS]!, living: this.f[LIVING] === 1 };
  }
}
