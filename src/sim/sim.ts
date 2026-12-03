/**
 * The simulation loop: think (in the pool's shards, against the frozen state), then commit (here, in one order).
 * One `step` is one tick of game time (time.ts).
 */
import { commit, emptyStats, type CommitStats } from './commit';
import type { ThinkPool } from './pool';
import type { SimState } from './state';

export interface RunStats extends CommitStats {
  ticks: number;
  /** Wall milliseconds in the think phase and in the commit. */
  thinkMs: number;
  commitMs: number;
  /** The slowest tick (think and commit), wall milliseconds; a runner may reset it to measure a stretch. */
  worstTickMs: number;
}

/** Called around each commit: a reader on another thread can tell a state being written (host/link.ts). */
export interface CommitGuard {
  beginCommit(): void;
  endCommit(): void;
}

export class Sim {
  readonly stats: RunStats = { ...emptyStats(), ticks: 0, thinkMs: 0, commitMs: 0, worstTickMs: 0 };

  constructor(readonly state: SimState, readonly pool: ThinkPool, private readonly guard?: CommitGuard) {}

  /** Game time of the next tick's start: everything before it is settled. */
  get t(): number {
    return this.state.t;
  }

  /** One tick. */
  step(): void {
    const t0 = performance.now();
    this.pool.think();
    const t1 = performance.now();
    this.guard?.beginCommit();
    try {
      commit(this.state, this.pool.shards, this.stats);
    } finally {
      this.guard?.endCommit();
    }
    const t2 = performance.now();
    this.stats.commitMs += t2 - t1;
    this.stats.thinkMs += t1 - t0;
    if (t2 - t0 > this.stats.worstTickMs) this.stats.worstTickMs = t2 - t0;
    this.stats.ticks++;
  }

  /** Steps until the clock reaches `t` (game seconds). */
  runUntil(t: number): void {
    while (this.state.t < t) this.step();
  }
}
