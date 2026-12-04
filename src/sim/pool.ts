/**
 * Thinker pools: who runs the think phase. The agents are split into contiguous shards; each shard thinks into its
 * own intents buffer. `LocalPool` thinks every shard on the calling thread; `ThreadPool` gives each shard a thread
 * of its own (worker_threads in Node, Web Workers in the browser: src/host) and wakes them with Atomics.
 *
 * Either way the intents come out the same (test/determinism.test.ts), so the number of threads is a speed setting,
 * never a world setting.
 */
import { Intents, PER_AGENT, PER_ANIMAL } from './intents';
import { PlaceIndex } from './places';
import { SimState, type SharedState } from './state';
import { LAYER_STATS, Thinker, type ShardRange, type ThinkOptions } from './think';

export interface ThinkPool {
  readonly shards: readonly Intents[];
  /** Runs the think phase for the tick starting at the state's clock; blocks until every shard is done. */
  think(): void;
  /** Calls and milliseconds per layer, summed over the shards (think.ts LAYERS). */
  layerStats(): Float64Array;
  dispose(): void;
}

function sumStats(parts: readonly Float64Array[]): Float64Array {
  const out = new Float64Array(LAYER_STATS);
  for (const p of parts) for (let k = 0; k < LAYER_STATS; k++) out[k]! += p[k]!;
  return out;
}

/** The agent range [lo, hi) of each of `n` shards. */
export function shardRanges(agents: number, n: number): [number, number][] {
  const out: [number, number][] = [];
  for (let s = 0; s < n; s++) out.push([Math.floor((agents * s) / n), Math.floor((agents * (s + 1)) / n)]);
  return out;
}

/** Each of `n` shards' agents, animal slots and person slots. */
export function shardsOf(state: SimState, n: number): ShardRange[] {
  const a = shardRanges(state.agentCount, n), b = shardRanges(state.animalSlots, n), c = shardRanges(state.personSlots, n);
  return a.map(([lo, hi], s) => ({ lo, hi, alo: b[s]![0], ahi: b[s]![1], flo: c[s]![0], fhi: c[s]![1] }));
}

/** Room for a shard's intents. */
function capacityOf(r: ShardRange): number {
  return (r.hi - r.lo) * PER_AGENT + (r.ahi - r.alo + r.fhi - r.flo) * PER_ANIMAL;
}

/** Every shard on this thread, one after the other. */
export class LocalPool implements ThinkPool {
  readonly shards: Intents[];
  private readonly ranges: ShardRange[];
  private readonly thinker: Thinker;

  constructor(state: SimState, shards = 1, opts: ThinkOptions = {}) {
    this.ranges = shardsOf(state, shards);
    this.shards = this.ranges.map((r) => new Intents(Intents.allocate(capacityOf(r), false)));
    this.thinker = new Thinker(state, new PlaceIndex(state), undefined, opts);
  }

  think(): void {
    this.ranges.forEach((r, s) => this.thinker.shard(r, this.shards[s]!));
  }

  layerStats(): Float64Array {
    return sumStats([this.thinker.stats]);
  }

  dispose(): void {}
}

// The control block shared with the threads: Int32 slots. EPOCH is the tick the threads are asked to think; each
// thread writes the epoch it last finished into its own slot (FINISHED + its index), then rings DONE. The main thread
// waits until every thread's slot holds the epoch: a count of rings could be fooled by a thread that rang twice.
const EPOCH = 0, DONE = 1, STOP = 2, FAILED = 3, ERR_LEN = 4, FINISHED = 8;
const ERR_BYTES = 2048;
/** A think phase takes milliseconds; this long without a shard finishing means a thread is gone. */
const STALL_MS = 30_000;
/** Polls of the control block before a thread goes to sleep on it (a few tens of microseconds). */
const SPIN = 20_000;

/** What a thinker thread is sent once, before it starts waiting for ticks. */
export interface ThinkerInit {
  readonly state: SharedState;
  readonly intents: ArrayBufferLike;
  readonly range: ShardRange;
  readonly control: SharedArrayBuffer;
  readonly error: SharedArrayBuffer;
  /** The thread's layer stats (LAYER_STATS float64). */
  readonly stats: SharedArrayBuffer;
  readonly options: ThinkOptions;
  /** The thread's index (1 and up; the calling thread thinks shard 0): its FINISHED slot in the control block. */
  readonly index: number;
}

/** A thread as the pool needs it: Node's Worker and the browser's Worker are both wrapped into this (src/host). */
export interface ThreadHandle {
  post(msg: ThinkerInit): void;
  /** Resolves on the thread's "ready"; rejects on its error or exit. */
  ready(): Promise<void>;
  terminate(): void;
}

/**
 * `n` shards: the first is thought on the calling thread, each other on a thread of its own. The calling thread
 * must be allowed to block (Atomics.wait): Node's main thread, or a worker in the browser (the browser's main thread
 * is not). Use at most one shard per core: a spinning thread without a core of its own slows every other.
 */
export class ThreadPool implements ThinkPool {
  private readonly control: Int32Array;
  private readonly error: Uint8Array;
  private disposed = false;

  private constructor(
    readonly shards: Intents[],
    private readonly local: { thinker: Thinker; range: ShardRange },
    private readonly threads: ThreadHandle[],
    control: SharedArrayBuffer,
    error: SharedArrayBuffer,
    private readonly stats: Float64Array[],
  ) {
    this.control = new Int32Array(control);
    this.error = new Uint8Array(error);
  }

  static async start(state: SimState, n: number, spawn: (index: number) => ThreadHandle, options: ThinkOptions = {}): Promise<ThreadPool> {
    if (!(state.shared.agents instanceof SharedArrayBuffer)) throw new Error('ThreadPool: the state must live in SharedArrayBuffers (genesis with shared: true)');
    if (!(n >= 1)) throw new Error(`ThreadPool: needs at least one shard, got ${n}`);
    const control = new SharedArrayBuffer((FINISHED + n) * 4), error = new SharedArrayBuffer(ERR_BYTES);
    const ranges = shardsOf(state, n);
    const buffers = ranges.map((r) => Intents.allocate(capacityOf(r), true));
    const statBuffers = ranges.map(() => new SharedArrayBuffer(LAYER_STATS * 8));
    const threads = ranges.slice(1).map((_, s) => spawn(s + 1));
    const ready = threads.map((t) => t.ready());
    threads.forEach((t, s) => t.post({ state: state.shared, intents: buffers[s + 1]!, range: ranges[s + 1]!, control, error, stats: statBuffers[s + 1]!, options, index: s + 1 }));
    try {
      await Promise.all(ready);
    } catch (err) {
      for (const t of threads) t.terminate();
      throw err;
    }
    const stats = statBuffers.map((b) => new Float64Array(b));
    const local = { thinker: new Thinker(state, new PlaceIndex(state), stats[0], options), range: ranges[0]! };
    return new ThreadPool(buffers.map((b) => new Intents(b)), local, threads, control, error, stats);
  }

  /** Read between ticks (the threads write their stats during think). */
  layerStats(): Float64Array {
    return sumStats(this.stats);
  }

  /** How many threads have not yet finished `epoch`. */
  private pending(epoch: number): number {
    let left = 0;
    for (let s = 1; s <= this.threads.length; s++) if (Atomics.load(this.control, FINISHED + s) !== epoch) left++;
    return left;
  }

  think(): void {
    if (this.disposed) throw new Error('ThreadPool: think after dispose');
    const c = this.control, n = this.threads.length;
    const epoch = Atomics.add(c, EPOCH, 1) + 1;
    Atomics.notify(c, EPOCH);
    this.local.thinker.shard(this.local.range, this.shards[0]!);
    // A shard's think takes tens of microseconds at 1x: spin a little before sleeping, since waking a sleeping
    // thread costs about as much as the work.
    for (let spin = 0; spin < SPIN && this.pending(epoch) > 0; spin++);
    for (let rung = Atomics.load(c, DONE); this.pending(epoch) > 0; rung = Atomics.load(c, DONE)) {
      if (Atomics.wait(c, DONE, rung, STALL_MS) === 'timed-out' && Atomics.load(c, DONE) === rung) {
        throw new Error(`ThreadPool: ${this.pending(epoch)} of ${n} thinker threads gave no answer for ${STALL_MS / 1000} s (a thread died?)`);
      }
    }
    if (Atomics.load(c, FAILED)) {
      const msg = new TextDecoder().decode(this.error.slice(0, Atomics.load(c, ERR_LEN)));
      throw new Error(`thinker thread failed: ${msg}`);
    }
  }

  /** Test seam: a wake-up that comes late, after the threads thought the tick (test/determinism.test.ts). */
  lateWakeForTests(): void {
    Atomics.notify(this.control, EPOCH);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    Atomics.store(this.control, STOP, 1);
    Atomics.add(this.control, EPOCH, 1);
    Atomics.notify(this.control, EPOCH);
    for (const t of this.threads) t.terminate();
  }
}

/**
 * The body of a thinker thread (src/host/thinker.*.ts call it with the init message): builds its view of the state,
 * says ready, then thinks its shard each time the epoch moves, until told to stop.
 */
export function serveThinker(init: ThinkerInit, ready: () => void): void {
  const state = new SimState(init.state);
  const thinker = new Thinker(state, new PlaceIndex(state), new Float64Array(init.stats), init.options);
  const out = new Intents(init.intents);
  const c = new Int32Array(init.control), err = new Uint8Array(init.error);
  let epoch = Atomics.load(c, EPOCH);
  ready();
  for (;;) {
    for (let spin = 0; spin < SPIN && Atomics.load(c, EPOCH) === epoch; spin++);
    // Sleep until the epoch really moves: a wake-up may come late, after this thread already thought that tick (the
    // main thread paused between moving the epoch and waking), and must not make it think the tick again.
    while (Atomics.load(c, EPOCH) === epoch) Atomics.wait(c, EPOCH, epoch);
    epoch = Atomics.load(c, EPOCH);
    if (Atomics.load(c, STOP)) return;
    try {
      thinker.shard(init.range, out);
    } catch (e) {
      const bytes = new TextEncoder().encode(`shard [${init.range.lo}, ${init.range.hi}) + animals [${init.range.alo}, ${init.range.ahi}): ${e instanceof Error ? e.stack ?? e.message : String(e)}`).slice(0, ERR_BYTES);
      if (Atomics.compareExchange(c, FAILED, 0, 1) === 0) { err.set(bytes); Atomics.store(c, ERR_LEN, bytes.length); }
    }
    Atomics.store(c, FINISHED + init.index, epoch);
    Atomics.add(c, DONE, 1);
    Atomics.notify(c, DONE);
  }
}
