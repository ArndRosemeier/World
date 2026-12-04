# Design and plan

The full proposal, with the critical review and every decision, is a Claude Doc:
[World: a living world simulation](https://claude.ai/artifact/WbbedCZbaF44angFx9F58b). This page is the short form
the code is built against; the decisions themselves are rows in [DECISION-LEDGER.md](DECISION-LEDGER.md).

## The world

- A **24 km square** holding a **peninsula**: sea on three sides, one land bridge that is normally impassable (a
  weather-gated saddle or a fen that freezes). Beyond the bridge the land is drawn but not simulated: it is where
  newcomers come from. The sea is a barrier in v1.
- The land comes from MasterWorld's natural land generation, extracted into a shared AssetGenerator package that
  takes a coastline mask and the bridge as input and accepts living fields (plants that grow and are eaten).
- About 2,300–4,600 people at the peninsula's carrying capacity; animals and plants on top. The engine is sized for
  20,000 individuals with full minds.
- The player watches (v1): an eagle's view from the whole map down to a single person, time from paused to history.

## Time

- **1x** = one game day in 24 real minutes. Full minds run up to about one game day per 10–15 s; faster is
  **history mode** (closed-form routines, sampled events), arriving in M3.
- The simulation advances in fixed ticks of 5 game seconds (src/sim/time.ts). Speed only changes how many ticks run
  per real second, never what happens.

## Runtime

- The **render thread** draws (three.js WebGPU via `@futuremagic/stage`) and reads agents' legs straight from shared
  memory.
- The **simulation** runs in workers: agents are split into shards; each tick every shard **thinks** in parallel
  against the frozen state and writes intents; one **commit** applies all intents in a seeded order. Minds live in
  typed arrays in SharedArrayBuffers (the page is cross-origin isolated).
- Headless Node runs use the same code with worker_threads: the observatory, long runs, CI.

## Minds: five layers on their own clocks

| Layer | When | Budget | What |
| --- | --- | --- | --- |
| 1 Reflex | every frame, on-screen agents larger than a few pixels | 2 µs | steering, looking, flinching |
| 2 Choice | at events (~30 a day) | 30 µs | which errand now: utility over needs and places |
| 3 Plan | ~4 a day | 1 ms | the day's plan, routes, who to go with |
| 4 Social | ~10 a day | 50 µs | relations, news, debts |
| 5 Reflection | weekly | 10 ms | what life taught: values, memories condensed |

Slow layers hand down a standing intention; thinking takes game time (a deliberation queue), so when the CPU falls
behind the clock slows instead of minds getting dumber. Caps: ~150 relations, a few hundred memories, ~16 KB a person.

## Milestones (v1 = M0–M4)

| | Milestone | Gate |
| --- | --- | --- |
| **M0** | Foundations: sharded deterministic sim core, clock, headless runner, browser view, 10,000-agent cognition testbed | same seed same hash on any thread count; 10,000 test agents within budget |
| M1 | Land: the shared land package, the peninsula, natural edge, zoom out to 50 km | MasterWorld's land unchanged through the package (golden test) |
| M2 | Living plants: biomass fields, trees from fields, the observatory and 2D map | fields stay stable over decades of history |
| M3 | First animals: deer and wolves, history mode | living and history runs agree |
| M4 | First people: bands settle, villages emerge | villages form from needs alone, on many seeds |
| M5–M7 | v2: economy, conflict, heroes, culture, magic | |

## M0 status

- Done: the sim core (tables in shared memory, the think/commit tick, seeded commit order, thread pool), the choice
  layer for test agents with needs in closed form, the headless runner, determinism tests, guards, the gate.
- Done: the browser view (WebGPU, eagle-eye camera, speeds from pause to 1000x) drawing the agents from shared memory.
- Done: the cognition testbed (`npm run testbed`, in CI): all five layers on their clocks at 10,000 agents, the
  "dragon storm" (three passes and a roar: ~5,000 frights, a burst of ~800 minds replanning at once, served by the
  deliberation queue within 2 game minutes), every budget checked (docs/CHECKS.md). Measured on 4 cores: about 2 s
  per game day, the slowest tick 11 ms, each layer far under its budget. `--burn` adds the budgets' worth of busy
  work per thought, standing in for the full minds to come.
- M0 is done with that; next is M1, the land.

## M1 status

- Done: MasterWorld's natural land moved into `@futuremagic/land` in AssetGenerator (#225, with drawn coastlines and
  `peninsula`); MasterWorld builds on it, its land unchanged (`test/landGolden.test.ts`, 9,800 points; MasterWorld #605,
  #606).
- Done: the peninsula in World (`src/land`): 24 km, about 180–220 km² of land shaped after Banks Peninsula (Arnd,
  2026-12-04; ledger row 16): a fractal coast with islets, drowned valleys and two long harbours, hills and mountains up
  to 0.9–1.8 km, rivers and lakes, a few islands far out, and an isthmus narrowing to 1.8 km at a saddle of
  600–1,600 m (seeds 1–5). Mesa country is a third of the mix (Arnd: "dramatic mesa … maybe a mix"; ledger row 17):
  plateaus of 150–450 m with banded sandstone walls. The simulation lives south of the saddle; the mainland beyond is
  drawn, not lived in.
- Done: places on dry land, springs by rivers and lakes, bands on land (`genesis`).
- Done: the ground in the view, from the whole 55 km down to 8 m cells, built by land workers in the background;
  the sea drawn by depth; the eye zooms to 60 km and stands on the ground.
- Next is M2, living plants.
