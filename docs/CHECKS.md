# Checks and their budgets

| Check | Command | Budget |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | the gate's cheap tier |
| Tests, guards, determinism | `npm test` | at most 5 s per test, 70 s in all |
| The one gate | `bash scripts/gate.sh` | typecheck, then `npm test` |
| Cognition testbed | `npm run testbed` | 10,000 agents, two game days, a dragon storm on day 2; fails when a budget breaks (below); CI, at most 2 min |
| Build | `npm run build` | typecheck and bundle |
| The observatory (M2's gate) | `npm run observe -- --seeds 1-4 --years 100 --check` | a century on seeds 1–4, a process each; CI, at most 2 min (26 s on 4 cores) |

The budgets follow MasterWorld's (Arnd, 2026-11-01): a suite that creeps to minutes stops being run. A check that
needs longer (a week of game time, many seeds) is a separate script, never part of `npm test`.

## The testbed's budgets

`tools/sim/headless.ts --check` fails when any of these breaks, per game day:

| What | Budget | Measured 2026-12-03, 4 cores, 4 threads |
| --- | --- | --- |
| a thought of each layer (think.ts `LAYER_BUDGET_US`) | reflex 2 µs an agent a frame, choice 30 µs, plan 1 ms, social 50 µs, reflection 10 ms | 0.15 µs, 1.8 µs, 31–35 µs, 1.2–1.7 µs, 22–24 µs |
| a game day | 15 s wall (docs/DESIGN.md: full minds up to a day per 10–15 s) | 2.1–2.3 s |
| the slowest tick | 250 ms | 8–11 ms |
| the longest wait for a deliberation slot | 30 game minutes | 105 s in the storm (a backlog of 785 minds) |
| the storm | frightens at least 5 % of the agents | 5,366 frights |

`--burn F` adds F times each layer's budget of busy work to every thought (the full minds to come); the hashes stay
the same. At `--burn 1` (2026-12-03, 4 cores): 10,000 agents take 46 s a game day on 4 threads. The budgets add up
to 7.6 ms of thought per agent per game day, 76 CPU-seconds for 10,000, so a day in 10–15 s needs 6–8 cores even if
the threads shared the work perfectly; and they do not yet (see docs/ARCHITECTURE.md, "Known debt": deliberation
inside the tick).

## The observatory's gate

`npm run observe -- --check` (tools/observatory/observe.ts) fails unless every seed's century, counted each summer:

| What | Bound | Seeds 1–4, 2026-12-04 |
| --- | --- | --- |
| sound | every cover in [0, 1], every count finite | ok |
| each guild bounded | within 50–150 % of its mean mass | 70–146 % |
| no drift | the last 20 years' mean within 20 % of the first 20's | −5.6 to +4.7 % |
| the grazers live on | at least 0.05 a hectare on average, within a third and three times their mean | 1.75–3.69 a hectare, 59–151 % |
| the pattern holds | at least 70 % of the land keeps its main cover from year 50 to 100 | 94.6–96.9 % |

## What the tests prove

- `test/determinism.test.ts`: same seed, same hash; another seed, another hash; the hash does not depend on the number
  of shards, on worker threads, or on how the run is cut into steps.
- `test/minds.test.ts`: every agent's `wake` is the earliest of its clocks; a day of minds plans about four times
  an agent, news is told and heard, every mind within its caps; a reflection keeps the most telling memories and
  drops faded relations; the dragon storm makes those under it run, and the deliberation queue never grants more
  than its units and serves first come, first served.
- `test/determinism.test.ts` also runs a dragon storm on 1 and 7 shards.
- `test/sim.test.ts`: the invariants of the state (every claim held by exactly one agent, no place over capacity or
  below zero stock, legs end at their places), the commit's rule for a contested place, the tables' layout.
- `test/plants.test.ts`: the year and its growing season; the room a site gives each guild; a world opens on settled
  fields (woods where there is room for them, grazers in the open); woods advance from their edge, slower where
  grazers eat the seedlings; history without minds grows the same fields as the commit.
- `test/determinism.test.ts` also grows the fields in the commit on 1 and 5 shards.
- `test/map.test.ts`: the map's colours (sea, woods, meadow, a fresh burn, autumn, the grazers' layer).
- `tools/guards/guards.test.mjs`: banned patterns, layers, the duplication ratchet (rules.json).
