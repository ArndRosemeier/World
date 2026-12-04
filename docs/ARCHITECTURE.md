# Architecture: the seam index

How the code works and where the one place for each thing is. Rows are pointers, checkable against the code; a
landing that adds, moves or deletes a seam updates its row in the same commit. Behaviour lives in tests.

## Layers

| Folder | What | May import | Guard |
| --- | --- | --- | --- |
| `src/sim` | the simulation: state, think, commit, pools. Pure: no three.js, no DOM, no `node:` | `@futuremagic/core`, `src/land` | rules.json layers |
| `src/land` | the world's land: the peninsula, the land on it, the view's ground tiles. Pure | `@futuremagic/core`, `@futuremagic/land` | rules.json layers |
| `src/map` | the plain 2D map's painter, shared by the browser and the observatory. Pure | `src/sim`, `src/land` | rules.json layers |
| `src/host` | makes threads: for the simulation (`node.ts` worker_threads, the web host's Web Workers) and the land workers | `src/sim`, `src/land` | rules.json layers |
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
| state tables (agents, places, clock, minds, dragons, field, animals, bodies, groups) | `src/sim/state.ts` `AGENT` … `ANIMAL`, `BODY`, `GROUP`, `SimState` | columns in one buffer per table (`src/sim/table.ts`); `SharedState` is what a thread is sent |
| the one mutator | `src/sim/commit.ts` `commit` | `mutable()` only here, in the world systems it runs (`src/sim/events.ts`, `plants.ts`, `fauna.ts`), in genesis and in state.ts (rules.json) |
| a world's day | `src/sim/commit.ts` `worldDay` | at every day's start, in the living commit and in history alike: the plant step that ends there, then the animals' day (`faunaDay`) |
| a mind's own row | `src/sim/state.ts` `ownMind` | its thinker writes it in the think phase, the commit in the commit; nobody writes another agent's row |
| when an agent next thinks | `src/sim/state.ts` `rewake` | `wake` = earliest of `due`, `nextSocial`, `nextPlan`, `nextReflect`; whoever changes one calls it |
| memories, relations, inbox | `src/sim/mind/memory.ts` | `remember` (a ring of 192), `befriend` (150, the weakest replaced), `deliver` / `drainInbox` (8) |
| layer 3, plan | `src/sim/mind/plan.ts` `Planner` | every order of the three needs × up to 11 places each; writes `planPlace`, which the choice favours |
| layer 4, social | `src/sim/mind/social.ts` `Socializer` | meets band and friends within 150 m; one piece of news a time (`TELL`, delivered by the commit) |
| layer 5, reflection | `src/sim/mind/reflect.ts` `Reflector` | keeps 64 memories, nudges traits, fades relations |
| layer 1, reflex | `src/sim/mind/reflex.ts` `Reflexes` | visual only: separation and heading for agents near the eye |
| world events | `src/sim/events.ts` `applyDragons`, `dragonStorm` | the testbed's dragons: everyone within the radius takes fright, runs, replans |
| the testbed | `tools/sim/headless.ts` (`npm run testbed`) | per-layer costs, wall per day, slowest tick, deliberation wait; `--check` against docs/CHECKS.md |
| a new world | `src/sim/genesis.ts` `genesis` | places in seeded clusters on the peninsula's dry land (per km² of it), springs within 200 m of a river or lake; agents in bands of ~25 on land that know the nearest place of each kind; a loud error if the land has no room |
| the land of a seed | `src/land/world.ts` `worldLand` → `WorldLand` | one per seed and thread; `land` (its `height`, `biomeAt`, `hydro`), `onPeninsula` (dry, in the map, south of the isthmus's saddle `saddleZ`: where the simulation lives), `byWater` |
| the land's shape | `src/land/shape.ts` `WORLD_SHAPE`, `WORLD_HYDRO` | `@futuremagic/land` data: biomes, landforms, kinds (open, downs, mesa; 5 km stretches); drainage of 500 m cells, rivers from 4 km² |
| the peninsula | `@futuremagic/land` `peninsula` (in `WorldLand`) | 24 km, after Banks Peninsula: a fractal coast, drowned valleys, an isthmus narrowing to 1.8 km at a lifted saddle (600–1,600 m on seeds 1–5; ledger row 16) |
| the view's ground | `src/land/tile.ts` `buildTile`, `groundHeight` | quadtree over 131 km, 64×64 cells a tile, levels 0–8 (8 m cells); the full land within 18 km of the middle, the land's big shape alone past 24 km (no water traced out there); the sea drawn flat at 0, coloured by depth; mesa country's dry tops and banded walls; a sea cliff's face rock down to the water |
| land workers | `src/host/land.ts` `LandWorkers`, `src/host/land.worker.ts` | up to 4 Web Workers build tiles in the order the view wants them |
| the ground in the view | `src/app/terrain.ts` `Terrain` | picks tiles by distance (split within 2 sides, levels 0–3 within 4: 125 m cells at the farthest eye), draws a parent until all four children are built, stitches a fine edge to a coarser neighbour; `drawnHeight` (markers, the eye) reads the finest tile built |
| the ground's cells | `src/land/site.ts` `buildSite` (`WorldLand.site`) | a hectare a cell (`FIELD_CELL`, 240×240): elevation, temperature, moisture, soil, exposure, land, lake, distance to the coast; about 0.75 s a seed |
| the living fields | `src/sim/plants.ts` `growFields`, state.ts `FIELD` | four guilds' cover and room per cell, wetness, last burn, small grazers, what they ate and their pressure; a step every `PLANT_STEP` (5 game days), run by the commit at the tick it ends on; fires, gaps; hashed with the rest |
| the fields a world opens on | `src/sim/plants.ts` `plantFields` (genesis) | 160 years of growth in 2-year steps, then 30 commit steps; cached per `Site` (a second genesis of the seed copies them) |
| history without minds | `src/sim/commit.ts` `passTime` | day to day (`worldDay`), then the bodies put with their groups (`placeBodies`); the same fields and animals as ticking (test/plants.test.ts, test/fauna.test.ts); refuses a world with agents or dragons |
| the animals' kinds | `src/sim/species.ts` `SPECIES` | one row a kind (diet, forage by guild, habitat, groups, breeding, hunting, territory, the library's model ids by name); `OVERLAP` (who eats whose food), `PREY` |
| the animals' lives | `src/sim/fauna.ts` `faunaDay` | one step a game day: who lives, the day's grids, feeding, lives (condition, deaths by a risk drawn at birth, births), splits and joins, arrivals over the neck, each group's plan, grazing; its caches (`Fauna`) are made again from the state (a copy goes on like the original: test/fauna.test.ts) |
| a world's first animals | `src/sim/fauna.ts` `populate` (genesis) | herbivores at half their summer capacity, hunters at their density, territorial kinds apart, ages spread; slots by land area (`slotsFor`) |
| the animals in the living world | `src/sim/beasts.ts` `Beasts` (in `Thinker.shard`) | each body when due: reflex (the chase, the flight, the kill), choice (keep with its group, graze, rest at its kind's hours); never changes a life, so history may skip it |
| the bodies after history | `src/sim/fauna.ts` `placeBodies` | each body a spot off its group's middle for the day, on the group's leg |
| counting the animals | `src/sim/fauna.ts` `faunaCensus`, `aliveAt` | alive, groups and young per kind at a time; `aliveAt` is the one test of an animal alive at `t` |
| counting the fields | `src/sim/plants.ts` `fieldCensus`, `mainCover` | tonnes and hectares per guild, bare land, grazers, pressure |
| the fields' colours | `src/map/paint.ts` `paintMap` (2D), `paintFieldTextures` (3D) | one palette by season; the 3D ground reads `FIELD_TEXTURES` (`src/app/materials.ts`) |
| the views' copy of the fields | `src/app/fields.ts` `FieldCopy`, `FieldTint` | a copy taken between two commits when a plant step passed; `FieldTint` repaints the 3D ground's textures |
| the ground's woods | `src/app/materials.ts` `TERRAIN` | where a vertex is soil (`TileMesh.plants`), the fields' ground layer and @futuremagic/vegetation `woodsFromAfar` crowns by the canopy's cover |
| the 2D map | `src/app/map.ts` `mapPage` (`?map`) | the painted fields, rivers, animals (a legend; a click picks one and the panel says why), places, agents; pan, zoom, `g` for the grazers; speeds to a year a second without minds |
| the observatory | `tools/observatory/observe.ts` (`npm run observe`) | a process per seed, a census of fields and animals each summer, maps, M2's and M3's gates (`--check`, docs/CHECKS.md), `out/observatory/report.html` |
| where an agent, a body or a group is | `src/sim/state.ts` `positionAt`, `movingAt` | a leg (x0, z0, t0) → (x1, z1, t1) in closed form; `setLeg` is the one writing of a leg |
| needs | `src/sim/needs.ts` `needLevel` | closed form from `needAt` and `needRate`; place kind = need index |
| room at a place | `src/sim/state.ts` `hasRoom`, `stockAt` | capacity, and for consumed kinds the stock in closed form |
| places near a point | `src/sim/places.ts` `PlaceIndex.near` | 500 m cells per kind, ids ascending: the scan order is fixed |
| how far a place is | `src/sim/state.ts` `placeDistance2` | squared, m²; genesis, choice, plan and social all measure with it |
| the choice (layer 2) | `src/sim/think.ts` `Thinker.choose` | urgency = level²; foresight before long acts; known places count from any distance |
| randomness | `src/sim/random.ts` | `agentRandom(seed, agent, thinks, n)`; `thinks` counts the agent's applied intents |
| intents | `src/sim/intents.ts` `Intents` | per shard; slot 0 = count; rows [agent, kind, a, b, time] |
| shared buffers | `src/sim/table.ts` `newBuffer` | shared for threads, plain for one-thread runs |
| the state hash | `src/sim/hash.ts` `stateHash`, `lifeHash` | FNV over every word of every table; `lifeHash` the fields, animals and groups alone (what living and history runs must agree on) |
| threads | `src/host/node.ts` `nodePool`, `src/host/web.ts` `webPool` | Node workers run the TS source through tsx; Web Workers are bundled by Vite (nested in the simulation worker) |
| the simulation worker | `src/host/sim.worker.ts`, started by `startWorld` (`src/host/web.ts`) | makes the world, thinks shard 0, commits, runs up to the view's target and sleeps; a world without minds lives tick by tick when slow and near, else runs as history day by day (`runWithoutMinds`) |
| view ↔ simulation | `src/host/link.ts` `Link` | shared block: the target time and the view's rate (`LIVING_UP_TO`: 100x), the stats, a sequence counter (odd while a commit writes) for `readConsistent` |
| the eye | `src/app/camera.ts` `EagleCamera` | zoom to the cursor from 4 m to 60 km (about 55 km across), pan by grabbing the ground (a ray marched over the drawn ground), turn and tilt; keeps above the ground |
| what is drawn | `src/app/view.ts` `WorldView` | agents, places and animals (a block of the kind's size and colour, turned along its leg; birds up while they fly) as instanced markers, sized by `markerScale` to stay a few pixels wide (shrinking above 8 km, `farShrink`, so the land shows from far); dragons as a dart with a ring for their reach; agents running from one in red |
| materials | `src/app/materials.ts` `KINDS` | every material is a Stage kind (warmed before the first frame) |
| the page's error surface | `src/app/page.ts` `showError` | a panel over the view; uncaught errors and rejections land there |
| time | `src/sim/time.ts` | `TICK` = 5 game s; 1x = 60 game s per real s |

## Traps

- **More threads than cores is slower, not faster.** Thinker threads spin before they sleep; a thread without a core
  of its own steals from the others. Measured 2026-12-03 on 4 cores, 10,000 agents: 1 thread 1.0 game days/s,
  4 shards (3 workers + the caller) 1.66; 4 workers + a spinning caller dropped to 0.26.
- **The think phase sees the state at the tick's start**, not at the agent's own due time; only the commit acts at
  the agent's time. Rules that both read (`hasRoom`) must be one function.
- **Commit order is not id order.** Tests that expect "agent 3 wins" must check either agent.
- The browser's main thread may not `Atomics.wait`: the `ThreadPool` caller must be a worker there.
- **Nothing of the animals may live only in a cache.** `Fauna` (fauna.ts) is rebuilt from the state whenever a state
  has none (a copy, a worker's own `SimState`), so anything it carries from one day to the next must be made again
  from the state alone: capacities from the plant step's cover (not from what was eaten since), the day's grids each
  day, a group's first plan on the day it forms. test/fauna.test.ts copies the world through a year and checks it.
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
- **The full land height costs about 100 µs a point** (landforms, water, detail); the land's big shape
  (`skeleton.elevation`) 10 µs. Genesis decides "on land" from the big shape (it differs from the full height's
  coastline by metres); the view's tiles take the full land only where people live.
- **The land traces water on first use, per thread**: 32 km drainage tiles, about 0.2–0.5 s each; the peninsula lies
  in the four round the origin. Anything that reads the full height or the rivers farther out traces more (the view's
  far tiles use the big shape alone for that reason). Worlds of one seed share their traced tiles in a thread only
  when their coasts' keys agree (`Outline.key`, AssetGenerator #226).
- **A small map has no rivers.** Below about 10 km the catchments stay under the 4 km² a river needs and genesis finds
  no water for springs (a loud error); tests use the full 24 km map. The drowned valleys cut catchments up too: at
  15 km² seed 2 had none.
- **Tiles share one index buffer.** A tile let go must drop it before its geometry is disposed (`Terrain.forget`), or
  three frees the GPU buffer under every tile still drawn.

- **A plant step's cost is its grazers and its fires**, not its plants: the plant loop is skipped outside the growing
  season. 2–3 ms a step on one thread (73 a year: a century in about 20 s).
- **Seed rain reaches every cell.** Too much of it and a far meadow fills with woods as fast as the edge advances
  (test/plants.test.ts, "woods advance at their edge"); broadleaf 0.0005 and pine 0.001 a year keep the edge ahead.
- **The fields' settling depends on where they start.** Fewer than about 150 years of spin-up leaves the broadleaf
  growing and the pine shrinking through the first century (5–10 %); 160 keeps the drift under 6 %.
- **An instanced mesh of no instances cannot be drawn** (WebGPU: a zero-size binding): a world without agents adds
  no agents' mesh (`WorldView.meshes`).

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
- **Test agents walk straight lines**, across bays and over mountains, between places on land. Ways over the land
  (and the neck's saddle closed but in good weather, ledger row 13) come with the first animals (M3).
- **The biome follows moisture that changes over hundreds of kilometres**, so most seeds' peninsulas are one biome
  below the uplands (woods, or meadow on seed 4). The plants of M2 grow from fields and will vary it.
