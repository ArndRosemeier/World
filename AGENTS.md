# World — working agreement for coding agents

A living fantasy world in the browser: a 24 km peninsula where plants, animals and peoples live by their own rules,
watched from above. TypeScript, three.js WebGPU (via `@futuremagic/stage`), a simulation sharded over worker threads.

**Read first:** [docs/DESIGN.md](docs/DESIGN.md) (the design and the plan, with the link to the full proposal),
then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (the seam index: the one way to do X, the layers, the traps).
Decisions and why: [docs/DECISION-LEDGER.md](docs/DECISION-LEDGER.md). What is happening now:
[docs/BOARD.md](docs/BOARD.md).

## The loop

1. `npm install` (clone with `--recurse-submodules`: the shared packages come from `vendor/assetgenerator`).
2. Change the code; keep `src/sim` pure.
3. `bash scripts/gate.sh` — the one gate: typecheck, then `npm test` (tests, guards, determinism). Exit 0 is green.
4. `npm run sim -- --agents 10000 --days 3` — the world without a window: per day its hash and what it cost.
5. `npm run dev` — the view at http://localhost:5300 (WebGPU, desktop).

## Binding rules

1. **Same seed, same world** (local determinism, ledger row 2). Every random number is a hash of the seed and
   where it is used (`src/sim/random.ts`); no `Math.random`, no wall clock in the state, no float atomics, no
   result that depends on thread count or timing. The determinism tests prove it on every run.
2. **The state changes in one place.** Thinkers read the frozen state and write intents; the commit
   (`src/sim/commit.ts`) applies them. `mutable(...)` is banned everywhere else (tools/guards/rules.json).
3. **No silent fallbacks.** When data or a step fails, throw a loud error. No `catch`-and-continue, no placeholder
   standing in for required data. Defaults only for genuine preferences.
4. **Errors are visible**: in the browser on the page (the one error surface, `src/app`), headless on stderr with a
   non-zero exit.
5. **Centralize seams.** When an idea is written twice, make it one seam and route callers through it. Every PR
   description has a `COPIES:` line: `COPIES: n→1 — <the seam that now carries it>` or
   `COPIES: 1 — checked, no duplication (grepped: <what>)`. The guards run the Toolbox duplicate finders over
   `src/` and the shared packages; a new copy goes red (`tools/guards/duplication-baseline.json`).
6. **Shared code comes from the packages** (`@futuremagic/core`, `@futuremagic/stage`, later the land package).
   Do not copy their code. New packages live here first and move to AssetGenerator when a second game uses them
   (ledger row 6).
7. **Build in plan order** ([docs/DESIGN.md](docs/DESIGN.md), milestones M0–M4). Every PR description has a
   `PLAN:` line (`PLAN: M0 sim core`, `PLAN: fix`).
8. **Checks have time budgets** ([docs/CHECKS.md](docs/CHECKS.md)): at most 5 s per test, 70 s for `npm test`.
9. **Every merge is a version** (Arnd, 2026-12-04): add one entry at the top of `src/app/changes.json`, the next
   version (0.001 above main's), today's date and what changed, in plain words for Arnd (what he will see or can now
   do). The page's "What's new" shows it; CI fails a pull request without it (`tools/guards/version.mjs`). When main
   moved on, merge it and renumber yours.

## Canonical spine (the one way to do X)

| If you need to… | Use the ONE seam | Owning module · guard |
| --- | --- | --- |
| change the simulation's state | an intent, applied by `commit` | `src/sim/commit.ts` · rules.json `mutable`, test/sim.test.ts |
| read where an agent is | `positionAt(agents, i, t, out)` | `src/sim/state.ts` |
| decide whether a place takes a claim | `hasRoom(places, j, t)` | `src/sim/state.ts` (think and commit both call it) |
| draw a random number in the sim | `agentRandom` / `worldRandom` | `src/sim/random.ts` · rules.json `Math.random` |
| make a buffer the threads share | `newBuffer` / `allocateTable` | `src/sim/table.ts` |
| run the think phase on threads | `ThreadPool` (via `nodePool` / the web host) | `src/sim/pool.ts`, `src/host/` · rules.json `new Worker` |
| hash the world | `stateHash(state)` | `src/sim/hash.ts` · test/determinism.test.ts |
| make the renderer | `createRenderer` | `@futuremagic/stage` · rules.json `new WebGPURenderer` |

## Standing rule: critique the instruction

Arnd's instructions are intent, not design. Extract the intent; say it plainly when an ask is flawed, with the better
route and the code or measurement that proves it; never substitute silently; decide small frictions in one line; the
decision stays his. A brief tells its writer to report BLOCKED, with evidence, rather than build something it can
prove is wrong.

## Assets and licences

- Library animals (WildMesh3D, from Arnd's private PrivateAssets repo) may ship in the built game with a licence note
  (Arnd, ledger row 10). They are never committed to this public repository.
- Actors: adults-only anatomy; children are the adult body with child proportions and never get anatomy.
- Do not copy MakeHuman/MPFB code (AGPL/GPL); their CC0 data is fine.
