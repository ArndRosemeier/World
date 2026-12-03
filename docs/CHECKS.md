# Checks and their budgets

| Check | Command | Budget |
| --- | --- | --- |
| Typecheck | `npm run typecheck` | the gate's cheap tier |
| Tests, guards, determinism | `npm test` | at most 5 s per test, 70 s in all |
| The one gate | `bash scripts/gate.sh` | typecheck, then `npm test` |
| Headless world | `npm run sim -- --agents 10000 --days 1` | CI smoke run, at most 2 min |
| Build | `npm run build` | typecheck and bundle |

The budgets follow MasterWorld's (Arnd, 2026-11-01): a suite that creeps to minutes stops being run. A check that
needs longer (a week of game time, many seeds) is a separate script, never part of `npm test`.

## What the tests prove

- `test/determinism.test.ts`: same seed, same hash; another seed, another hash; the hash does not depend on the number
  of shards, on worker threads, or on how the run is cut into steps.
- `test/sim.test.ts`: the invariants of the state (every claim held by exactly one agent, no place over capacity or
  below zero stock, legs end at their places), the commit's rule for a contested place, the tables' layout.
- `tools/guards/guards.test.mjs`: banned patterns, layers, the duplication ratchet (rules.json).
