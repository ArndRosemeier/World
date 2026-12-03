# Architecture: the seam index

How the code works and where the one place for each thing is. Rows are pointers, checkable against the code; a
landing that adds, moves or deletes a seam updates its row in the same commit. Behaviour lives in tests.

## Layers

| Folder | What | May import | Guard |
| --- | --- | --- | --- |
| `src/sim` | the simulation: state, think, commit, pools. Pure: no three.js, no DOM, no `node:` | `@futuremagic/core` | rules.json layers |
| `src/host` | makes threads for the simulation: `node.ts` (worker_threads), the web host (Web Workers) | `src/sim` | rules.json layers |
| `src/app` | the browser view | everything but `node:` | rules.json layers |
| `tools/` | headless runner, guards, the Toolbox finders | anything | |

## The tick

```
clock at t ──► think (each shard, in parallel, reads the frozen state, writes intents) ──► commit (one thread)
                                                                                         │
            ◄─────────────────────────── clock t + TICK ◄── intents applied in seeded order
```

- **Think** (`src/sim/think.ts`, `Thinker.shard`): every agent whose `wake` (the earliest of its clocks) falls
  before `t + TICK` thinks. Its slow layers first when their clocks say so: reflection and plan only with a
  deliberation slot (else it asks for one, a `DELIBERATE` intent), social; then the choice, when `due`, at
  `max(due, t)`, appending one intent. It reads the public tables only through `SimState`'s frozen columns (typed
  `ArrayLike`, so a write does not compile) and writes only its own row of the minds table (`ownMind`).
- **Commit** (`src/sim/commit.ts`): sorts the tick's intents by `hash32(agent ^ tickSeed)` (a bijection, so the
  order is total and fair across ids), then applies each at its own time. A contested place goes to whoever comes
  first in that order; the other is turned away (`refused`) and thinks again 30–90 s later without that place.
  Then the world events (`src/sim/events.ts`: dragons), then the deliberation slots for the next tick.
- **Deliberation** (`grantDeliberation` in commit.ts): `DELIBERATION_UNITS` (40) a tick for the whole world, a plan 1,
  a plan with a reflection 8; served longest-waiting first (`askedAt`), ties in the tick's seeded order. A burst of
  replanning (the dragon's roar: ~800 minds) waits its turn over game time instead of stalling a tick.
- **Pools** (`src/sim/pool.ts`): `LocalPool` thinks all shards on the calling thread; `ThreadPool` thinks shard 0 on
  the calling thread and each other shard on a thread of its own, woken through an Atomics control block (spin, then
  sleep). Thread count never changes the world (test/determinism.test.ts).

## Seams

| Seam | Where | Notes |
| --- | --- | --- |
| state tables (agents, places, clock, minds, dragons) | `src/sim/state.ts` `AGENT`, `PLACE`, `CLOCK`, `MIND`, `DRAGON`, `SimState` | columns in one buffer per table (`src/sim/table.ts`); `SharedState` is what a thread is sent |
| the one mutator | `src/sim/commit.ts` `commit` | `mutable()` only here, in its events (`src/sim/events.ts`), in genesis and in state.ts (rules.json) |
| a mind's own row | `src/sim/state.ts` `ownMind` | its thinker writes it in the think phase, the commit in the commit; nobody writes another agent's row |
| when an agent next thinks | `src/sim/state.ts` `rewake` | `wake` = earliest of `due`, `nextSocial`, `nextPlan`, `nextReflect`; whoever changes one calls it |
| memories, relations, inbox | `src/sim/mind/memory.ts` | `remember` (a ring of 192), `befriend` (150, the weakest replaced), `deliver` / `drainInbox` (8) |
| layer 3, plan | `src/sim/mind/plan.ts` `Planner` | every order of the three needs × up to 11 places each; writes `planPlace`, which the choice favours |
| layer 4, social | `src/sim/mind/social.ts` `Socializer` | meets band and friends within 150 m; one piece of news a time (`TELL`, delivered by the commit) |
| layer 5, reflection | `src/sim/mind/reflect.ts` `Reflector` | keeps 64 memories, nudges traits, fades relations |
| layer 1, reflex | `src/sim/mind/reflex.ts` `Reflexes` | visual only: separation and heading for agents near the eye |
| world events | `src/sim/events.ts` `applyDragons`, `dragonStorm` | the testbed's dragons: everyone within the radius takes fright, runs, replans |
| the testbed | `tools/sim/headless.ts` (`npm run testbed`) | per-layer costs, wall per day, slowest tick, deliberation wait; `--check` against docs/CHECKS.md |
| a new world | `src/sim/genesis.ts` `genesis` | flat 24 km square in M0; places in seeded clusters; agents in bands of ~25 that know the nearest place of each kind |
| where an agent is | `src/sim/state.ts` `positionAt` | a leg (x0, z0, t0) → (x1, z1, t1) in closed form |
| needs | `src/sim/needs.ts` `needLevel` | closed form from `needAt` and `needRate`; place kind = need index |
| room at a place | `src/sim/state.ts` `hasRoom`, `stockAt` | capacity, and for consumed kinds the stock in closed form |
| places near a point | `src/sim/places.ts` `PlaceIndex.near` | 500 m cells per kind, ids ascending: the scan order is fixed |
| how far a place is | `src/sim/state.ts` `placeDistance2` | squared, m²; genesis, choice, plan and social all measure with it |
| the choice (layer 2) | `src/sim/think.ts` `Thinker.choose` | urgency = level²; foresight before long acts; known places count from any distance |
| randomness | `src/sim/random.ts` | `agentRandom(seed, agent, thinks, n)`; `thinks` counts the agent's applied intents |
| intents | `src/sim/intents.ts` `Intents` | per shard; slot 0 = count; rows [agent, kind, a, b, time] |
| shared buffers | `src/sim/table.ts` `newBuffer` | shared for threads, plain for one-thread runs |
| the state hash | `src/sim/hash.ts` `stateHash` | FNV over every word of the three tables |
| threads | `src/host/node.ts` `nodePool`, `src/host/web.ts` `webPool` | Node workers run the TS source through tsx; Web Workers are bundled by Vite (nested in the simulation worker) |
| the simulation worker | `src/host/sim.worker.ts`, started by `startWorld` (`src/host/web.ts`) | makes the world, thinks shard 0, commits, runs up to the view's target and sleeps |
| view ↔ simulation | `src/host/link.ts` `Link` | shared block: the target time, the stats, a sequence counter (odd while a commit writes) for `readConsistent` |
| the eye | `src/app/camera.ts` `EagleCamera` | zoom to the cursor from 4 m to 60 km, pan by grabbing the ground, turn and tilt |
| what is drawn | `src/app/view.ts` `WorldView` | agents and places as instanced markers, sized by `markerScale` to stay a few pixels wide; dragons as a dart with a ring for their reach; agents running from one in red |
| materials | `src/app/materials.ts` `KINDS` | every material is a Stage kind (warmed before the first frame) |
| the page's error surface | `src/app/main.ts` `showError` | a panel over the view; uncaught errors and rejections land there |
| time | `src/sim/time.ts` | `TICK` = 5 game s; 1x = 60 game s per real s |

## Traps

- **More threads than cores is slower, not faster.** Thinker threads spin before they sleep; a thread without a core
  of its own steals from the others. Measured 2026-12-03 on 4 cores, 10,000 agents: 1 thread 1.0 game days/s,
  4 shards (3 workers + the caller) 1.66; 4 workers + a spinning caller dropped to 0.26.
- **The think phase sees the state at the tick's start**, not at the agent's own due time; only the commit acts at
  the agent's time. Rules that both read (`hasRoom`) must be one function.
- **Commit order is not id order.** Tests that expect "agent 3 wins" must check either agent.
- The browser's main thread may not `Atomics.wait`: the `ThreadPool` caller must be a worker there.
- **A per-tick scan must read one number per agent.** Scanning `due` and three layer clocks for 10,000 agents every
  tick cost 3 s per game day on one thread (profiled 2026-12-03); one `wake` column halved the think phase. Closures
  in the timing path cost another 0.4 s of GC.
- **`Stage.add` needs the render loop running.** Builds take turns under the Stage's cap, which frees a turn per
  frame (`stage.frame()`); awaiting the adds before starting the loop waits forever.
- **The display clock never runs ahead of the simulation** (`main.ts`): when the simulation is behind, time slows and
  the HUD says so. The view draws at the display time from legs committed up to the simulation time, so an agent
  that started a new leg after the display time is drawn at its start (a lead of two ticks keeps that small).
- **WebGPU in the cloud container** works only through SwiftShader on Vulkan (`tools/shot/shot.mjs` flags); other
  flag sets lose the device after a few frames.

## Known debt

- Every tick still reads every agent's `wake` (10,000 reads per tick, ~0.5 s per game day on one thread). A timing
  wheel per shard when the agents grow past 20,000.
- **Deliberation still happens inside one tick.** A granted plan or reflection runs on its agent's shard in the next
  tick, so a tick waits for its slowest lump (a 1 ms plan, a 10 ms reflection at full budgets) while the other
  threads idle. With the testbed's `--burn 1`, 4 threads are only 1.2–1.6x faster than one (2,000 and 10,000 agents).
  Today's real thoughts are 30x under budget, so it does not bite yet. The fix, before minds get heavy (M4): slow
  layers as jobs that take game time, as the design says. The commit grants a job with a snapshot of what it reads;
  any idle thread runs it across the following ticks into a staging row; the commit applies the result at a fixed
  later tick. Same world on any thread count.
- The commit runs on one thread (~10–15 % of a tick at 10,000 agents with 4 shards).
