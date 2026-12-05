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
| state tables (agents, places, clock, minds, dragons, field, animals, bodies, groups, persons, folk, bands, sites, tracts) | `src/sim/state.ts` `AGENT` … `ANIMAL`, `BODY`, `GROUP`, `PERSON`, `BAND`, `SITE`, `TRACT`, `SimState` | columns in one buffer per table (`src/sim/table.ts`); `SharedState` is what a thread is sent; the people's bodies (`folk`) are a second `BODY` table |
| copying a world | `src/sim/state.ts` `copyState` | every buffer copied; the caches are made again from the copy (the copy tests of fauna and people) |
| the one mutator | `src/sim/commit.ts` `commit` | `mutable()` only here, in the world systems it runs (`src/sim/events.ts`, `plants.ts`, `fauna.ts`, `people.ts`), in genesis and in state.ts (rules.json) |
| a world's day | `src/sim/commit.ts` `worldDay` | at every day's start, in the living commit and in history alike: the plant step that ends there, the animals' day (`faunaDay`), then the people's (`peopleDay`); the living commit then places the newborn's bodies |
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
| the ground in the view | `src/app/terrain.ts` `Terrain` | picks tiles by distance (split within 2 sides, levels 0–3 within 4: 125 m cells at the farthest eye), draws a parent until all four children are built, stitches a fine edge to a coarser neighbour; keeps `KEEP` tiles, letting go the longest unused, never one drawn, wanted or still compiling (test/terrain.test.ts); `drawnHeight` (markers, the eye) reads the finest tile built |
| the ground's cells | `src/land/site.ts` `buildSite` (`WorldLand.site`) | a hectare a cell (`FIELD_CELL`, 240×240): elevation, temperature, moisture, soil, exposure, land, lake, distance to the coast; about 0.75 s a seed |
| the living fields | `src/sim/plants.ts` `growFields`, state.ts `FIELD` | four guilds' cover and room per cell, wetness, last burn, small grazers, what they ate and their pressure; a step every `PLANT_STEP` (5 game days), run by the commit at the tick it ends on; fires, gaps; hashed with the rest |
| the fields a world opens on | `src/sim/plants.ts` `plantFields` (genesis) | 160 years of growth in 2-year steps, then 30 commit steps; cached per `Site` (a second genesis of the seed copies them) |
| history without minds | `src/sim/commit.ts` `passTime` | day to day (`worldDay`), then the bodies put with their groups and bands (`placeBodies`, `placeFolk`); the same fields, animals and people as ticking (test/plants.test.ts, fauna.test.ts, people.test.ts); refuses a world with agents or dragons |
| the animals' kinds | `src/sim/species.ts` `SPECIES` | one row a kind (diet, forage by guild, habitat, groups, breeding, hunting, territory, the library's model ids by name); `OVERLAP` (who eats whose food), `PREY` |
| the animals' lives | `src/sim/fauna.ts` `faunaDay` | one step a game day: who lives, the day's grids, feeding, lives (condition, deaths by a risk drawn at birth, births), splits and joins, arrivals over the neck, each group's plan, grazing; its caches (`Fauna`) are made again from the state (a copy goes on like the original: test/fauna.test.ts) |
| a world's first animals | `src/sim/fauna.ts` `populate` (genesis) | herbivores at half their summer capacity, hunters at their density, territorial kinds apart, ages spread; slots by land area (`slotsFor`) |
| the animals in the living world | `src/sim/beasts.ts` `Beasts` (in `Thinker.shard`) | each body when due: reflex (the chase, the flight, the kill), choice (keep with its group, graze, rest at its kind's hours); never changes a life, so history may skip it |
| a body's thinker | `src/sim/bodies.ts` `BodyThinker` (`Beasts`, `Folk`) | the loop over the due bodies; a dead or empty slot lies still, an unborn one waits; `follow` (with the group or band on the move), `rnd` (a thought's numbers), `daily` and `dailySpot` (the day's place by the group), `clampToMap`; the body modes (`WALKING` …) |
| the bodies after history | `src/sim/bodies.ts` `placeWithGroups` (via `placeBodies`, `placeFolk`) | each body at its day's spot by its group or band, on the group's leg; the dead lie still; with `onlyNew`, the newborn alone (the living commit) |
| counting the animals | `src/sim/fauna.ts` `faunaCensus`; `src/sim/life.ts` `aliveAt` | alive, groups and young per kind at a time; `aliveAt` is the one test of a life (animal or person) at `t` |
| a life's mechanics | `src/sim/life.ts` | shared by the animals and the people: `newLife` (a slot, a fate drawn at birth, the body unplaced, the group counted; through each system's `Brood`), `feedCondition`, `oldAge`, `hungerOf`, `riskDay` (a death when the risk run passes the fate), `birthAt`, `takeSlot`; their grids: `cellsByCoarse`, `cellAtPoint`, `buildSat` / `box`, `woodsLike`; `Draws` (genesis's numbers) |
| the peoples | `src/sim/peoples.ts` `PEOPLES`, `FOOD`, `STANDING` | one row a people (lives, pace of children, foods, game, tilling, huts, the land it likes, its Actors race by name); the wild foods by guild and season; how each faction stands towards each (the first factions are the peoples) |
| the people's lives | `src/sim/people.ts` `peopleDay` | one step a game day after the animals': who lives, the tracts' wild food (1 km, by season), each band feeds (gathering, a hunt taken off the animals: fauna.ts `huntedByPeople`, the kinds thick in reach counted from a daily grid; trapping, the harvest, a store under a roof), lives (condition, deaths, children), splits and joins, each band's camp (`planCamp`: its sites and new ground within 12 km, food for its mouths, water, land, roof, fields, safety), sites (huts, fields, villages); its cache (`Kin`) is made again from the state |
| a world's first people | `src/sim/people.ts` `settlePeoples` (genesis) | each people's bands on land it likes, by fresh water, apart from folk it fears; ages spread |
| the people in the living world | `src/sim/folk.ts` `Folk` (in `Thinker.shard`, up to `clock.folkTop`) | each body when due: with its band on the move, out foraging twice a day if grown, back at camp, asleep at night (`nightHour`: from 21:00 to an hour before the morning trip); never changes a life |
| whether a person sleeps indoors | `src/sim/folk.ts` `indoorsAt` | resting by night at a camp whose site has huts: the view draws neither their body nor their post (view.ts `folkIndoors`, figures.ts); out in a camp of no huts they lie on the ground (figures.ts `ASLEEP`) |
| a site, a village | `src/sim/people.ts` `siteStandsAt`, `peopleCensus` | camps, huts, fields and villages per people at a time; the map's rings and squares, the view's huts |
| where a hut stands | `src/sim/camp.ts` `hutSpot` | hut `q` of a site (the next to build is hut `huts`): a sunflower's spiral round its middle spaced for its people's `hutShape`, its door to the middle; the view's blocks (spread when enlarged), the models and the builders (folk.ts) all read it |
| a camp's clearing | `src/sim/camp.ts` `clearingRadius`, `clearedShares`; SITE `felled`, FIELD `cleared` | the ring of its huts and the wood its people felled for timber (the first `FELL` of a hut's work, `People.timber`) and firewood (`People.firewood` a hut a year), growing back once it is left; the plants give trees no room in a cell's cleared share (plants.ts `clearWoods`), the fellers work at its edge towards the woods (folk.ts `fell`), and the view's woods keep out of it, an elf's flets standing between host trees instead (src/app/woods.ts `campWoods`) |
| fields under crops | state.ts `FIELD` `tilled`, `farm`; people.ts `SOW`, `HARVEST` | the share of a hectare tilled and whose site it is; sown in spring, reaped at harvest, back to the wild when untended; the map blends the ground towards the crop's colour |
| counting the fields | `src/sim/plants.ts` `fieldCensus`, `mainCover` | tonnes and hectares per guild, bare land, grazers, pressure |
| the fields' colours | `src/map/paint.ts` `paintMap` (2D), `paintFieldTextures` (3D) | one palette by season; the 3D ground reads `FIELD_TEXTURES` (`src/app/materials.ts`) |
| the views' copy of the fields | `src/app/fields.ts` `FieldCopy`, `FieldTint` | a copy taken between two commits when a plant step passed; `FieldTint` repaints the 3D ground's textures |
| the ground's woods | `src/app/materials.ts` `GROUND` | where a vertex is soil (`TileMesh.plants`), the fields' ground layer and @futuremagic/vegetation `woodsFromAfar` crowns by the canopy's cover, from `PAINTED_WOODS` (a distance from the eye, in 3D) on |
| the ground near the eye | `src/app/materials.ts` `GROUND_LAYERS`, `GROUND_DETAIL`, `showGroundPictures`, `setFloorColours`, `PATCH_NOISE`; `src/host/textures.ts` `groundLayers`; `src/map/paint.ts` `floorColours`, FIELD_TEXTURES `floor` | within 60 m (fading out by 200 m) the ground is pictures: @futuremagic/texgen's natural layers (grass, heather, forest floor, mud; sand and scree where there is no soil), made once in a worker; the fields' shares of grass, heath and litter (the painter's own split, `cellColours`) in wandering patches (a tile of noise, floor.ts `patchNoise`), the higher relief showing where two meet; in a field (`fieldOf`) what stands on it (the grass's picture in the crop's colour, shaded under the crops near the eye) and its ploughed soil (the mud's, furrowed 0.8 m apart, each hectare its own way); each tinted to its layer's colour of the season and by how far the fields' colour is from what the shares give (burns, rock, crops), so near and far agree; water keeps its colour |
| how much of the ground near the eye shows grass, read on the CPU | `src/app/floor.ts` `grassAt`, `readTexture` | the ground shader's weights and tint, from the same bytes (field textures, patch noise) read as the GPU reads them; anything that stands on the ground's grass (the grass blades) asks here, never reads the textures itself |
| whether a point near the eye is in a field | `src/app/floor.ts` `fieldOf`, `fieldAt`; src/map/paint.ts `fieldShare` (FIELD_TEXTURES `floor` alpha) | the field's share of the hectare (tilled, outside its camp's cleared middle), read between cells, against the edges' noise (`patchNoise` b): sharp edges along a tilled hectare's border, wandering a little; patches in a half-tilled one. The ground's shader, the crops (crops.ts) and the trees (woods.ts: none in a field) all decide by it |
| what the fields bear at a time of year | `src/map/paint.ts` `cropAt` (via `floorColours`, materials.ts `GROUND_DETAIL.crop`) | ploughed soil, sprouting after the sowing, green, gold by the harvest, stubble to the ploughing (`PLOUGH`), ploughed through the winter: a field's colour from afar, how much of it what stands covers, how tall and in what colour; the map, the ground near the eye and the crops all read it |
| where the beach ends | `src/land/shape.ts` `DRY` | 2 m above the sea: the simulation's places and fields stand higher (world.ts, site.ts), the ground is drawn as sand below it and soil above (tile.ts) |
| a geometry from the view's own arrays | `src/app/geometry.ts` `geometryOf` | per-vertex arrays and an index into an indexed BufferGeometry (the surface's meshes are indexed: part of its shader's key); huts, grass and crop patches build theirs through it |
| what stands up out of the ground near the eye | `src/app/stand.ts` `StandView`, `StandKind`, `tuftSpot`; woods.ts `CampWoods.trodden` | 2 m patches round the eye on the surface, each one patch of its kind (a quarter to all of its ranked tufts, by how much of the ground there the kind covers), turned a quarter at a time, sheared to the ground's slope, tinted per patch as the ground tints the kind's picture there, as tall as the kind grows now; every tuft to 18 m, a quarter of them wider to 70 m, sinking into the ground from 50 m; none on the camps' middles and hut floors; patches read once and kept, read again a few a frame when the fields are painted anew. A new kind is a `StandKind`, not a new view |
| the grass near the eye | `src/app/grass.ts` `GRASS`; looks.ts `GRASS_LOOK` | blades in tufts where the ground shows grass (`grassAt`), longer in summer |
| the crops near the eye | `src/app/crops.ts` `CROPS`; looks.ts `CROP_LOOK` | stalks with their ears (a cross of two ribbons) and a leaf, where the ground draws a field (`fieldAt`), as `cropAt` has them: shoots, green, gold, stubble, none once ploughed |
| the trees near the eye | `src/app/trees.ts` `TreeView`, `TREES_REACH`; `src/app/woods.ts` `placeWoods`, `campWoods` | every tree and shrub in squares round the eye (@futuremagic/instances `CameraCells`), placed from a copy of the fields, the drawn ground and the camps' clearings; @futuremagic/vegetation's models in full (bark, leaf cards: looks.ts `BARK_LOOKS`, `LEAF_LOOK`, pictures painted into kept albedo layers) to 60 m, as hulls to 1 km, thinning into the painted woods; their levels cross over by each instance's range (`writeRange`); things that stand among trees are drawn as far as they are (`TREES_REACH`), so nothing stands in painted woods |
| the 2D map | `src/app/map.ts` `mapPage` (`?map`) | the painted fields and crops, rivers, animals and people (a legend; a click picks one and the panel says why: a band's plan and its food), camps and villages, places, agents; pan, zoom, `g` for the grazers; speeds to a year a second without minds |
| the observatory | `tools/observatory/observe.ts` (`npm run observe`) | a process per seed, a census of fields, animals and people each summer, maps, M2's, M3's and M4's gates (`--check`, docs/CHECKS.md), `out/observatory/report.html` |
| where an agent, a body or a group is | `src/sim/state.ts` `positionAt`, `movingAt`, `headingOf`, `legSpeed` | a leg (x0, z0, t0) → (x1, z1, t1) in closed form, which way it heads and how fast; `setLeg` is the one writing of a leg |
| the living animals and people at a time | `src/sim/life.ts` `eachAnimal`, `eachPerson`; `src/sim/bodies.ts` `heightAt` | the one walk over the living (alive by `aliveAt`, where by `positionAt`): the 3D view's markers, the overlays, the 2D map; how high an animal is drawn (a bird on the wing at `FLIGHT_HEIGHT`) |
| needs | `src/sim/needs.ts` `needLevel` | closed form from `needAt` and `needRate`; place kind = need index |
| room at a place | `src/sim/state.ts` `hasRoom`, `stockAt` | capacity, and for consumed kinds the stock in closed form |
| places near a point | `src/sim/places.ts` `PlaceIndex.near` | 500 m cells per kind, ids ascending: the scan order is fixed |
| how far a place is | `src/sim/state.ts` `placeDistance2` | squared, m²; genesis, choice, plan and social all measure with it |
| the choice (layer 2) | `src/sim/think.ts` `Thinker.choose` | urgency = level²; foresight before long acts; known places count from any distance |
| randomness | `src/sim/random.ts` | `agentRandom(seed, agent, thinks, n)`; `thinks` counts the agent's applied intents |
| intents | `src/sim/intents.ts` `Intents` | per shard; slot 0 = count; rows [agent, kind, a, b, time] |
| shared buffers | `src/sim/table.ts` `newBuffer` | shared for threads, plain for one-thread runs |
| the state hash | `src/sim/hash.ts` `stateHash`, `lifeHash` | FNV over every word of every table (`STATE_TABLES`); `lifeHash` the lives alone (`LIFE_TABLES`: fields, animals, groups, persons, bands, sites, tracts): what living and history runs must agree on |
| threads | `src/host/node.ts` `nodePool`, `src/host/web.ts` `webPool` | Node workers run the TS source through tsx; Web Workers are bundled by Vite (nested in the simulation worker) |
| the simulation worker | `src/host/sim.worker.ts`, started by `startWorld` (`src/host/web.ts`) | makes the world, thinks shard 0, commits, runs up to the view's target and sleeps; a world without minds lives tick by tick when slow and near, else runs as history day by day (`runWithoutMinds`) |
| view ↔ simulation | `src/host/link.ts` `Link` | shared block: the target time and the view's rate (`LIVING_UP_TO`: 100x), the stats, a sequence counter (odd while a commit writes) for `readConsistent` |
| the overlays | `src/app/overlay.ts` `OverlayView`; materials.ts `GLOW` | from `OVERLAY_FROM` (400 m up; fading in from 300 m) a glowing dot per living person (their people's colour) and animal (by way of life; birds blue), a ring per camp in its people's colour, the testbed's places; picked in the panel bottom left (remembered by the browser), with counts; the people's and animals' markers give way to them there (`WorldView.giveWay`); one draw, dots a fixed size in pixels, shrinking from 1.5 km up |
| the eye | `src/app/camera.ts` `EagleCamera` | zoom to the cursor from 4 m to 60 km (about 55 km across), pan by grabbing the ground (a ray marched over the drawn ground), turn and tilt; keeps above the ground |
| what is drawn | `src/app/view.ts` `WorldView` | agents, places, animals (a block of the kind's size and colour, turned along its leg; birds up while they fly), people (a post of their height and their people's colour, children smaller) and huts (each people's shape, round their site; only within `TREES_REACH`, thinning out with the trees) as markers on the surface (`SurfaceDraw`, look `marker`, coloured per instance), sized by `markerScale` to stay a few pixels wide (shrinking above 8 km, `farShrink`, so the land shows from far); dragons as a dart with a ring for their reach; agents running from one in red |
| the people's bodies near the eye | `src/app/figures.ts` `FolkFigures` (`WorldView.figures`) | Actors' crowd figures (`buildCrowdFigures`): a build per people and sex and one for its children, a kind each for man, woman, boy and girl, each people's dress (`DRESS`) and race (peoples.ts `actors`); each person's look from core's `Rng` seeded by their slot and birth day, so it is the same whenever they come near; the clip from their body's mode (walk, jog, harvest while working, a way of resting at the camp, lying asleep by night), a new figure's first clip without a fade (a paused world shows it). Built once, the first time the eye comes within `FIGURES_BUILD`; drawn round the point the eye looks at while it is within `FIGURES_NEAR`; those drawn get no post (`shown`). The pack is Actors' release pack in `public/packs` (`npm run packs`, also before `npm run dev`; git-ignored) |
| the animals near the eye | `src/app/beasts.ts` `AnimalFigures` (`WorldView.beasts`), `libraryId`, `CLIPS`; species.ts `library` | the library's animals (WildMesh3D, from the private PrivateAssets) baked into Actors' crowd figures (`CrowdFigures.addLibrary`, Actors 0.41.0): their coats layers of the surface's albedo array, their clips frames of its pose atlas, no shader of their own. A kind per library animal (species.ts `library`: the male's, then the female's), loaded and baked the first time one comes near, one at a time; its clip for each doing named in `CLIPS` (graze, walk, run, rest lying down, fly for a bird on the wing), a walk or run at the pace of its leg. Drawn round the point the eye looks at while it is within `BEASTS_NEAR`, like the people; those drawn get no block (`shown`). The files are copied into `public/wildmesh3d` by `npm run packs` (tools/packs/library.mjs, from `$PRIVATE_ASSETS`, `vendor/private-assets` or `../PrivateAssets`; git-ignored, never committed); the Pages build checks PrivateAssets out with the `PRIVATE_ASSETS_TOKEN` secret, and a build without it says so on the page |
| who is near the eye | `src/app/nearEye.ts` `NearEye.gather` | the slots within their reach of the point the eye looks at, nearest first; the figures and the huts' models pick through it |
| a crowd near the eye | `src/app/nearCrowd.ts` `NearCrowd` (`placeNear`, `bodyOf`, `stand`, `tick`) | Actors' crowd bodies for the slots near the eye: who keeps a body (a little beyond the reach it came in at), who gives it back, `shown` and `count` for the view; the people (figures.ts) and the animals (beasts.ts) are its two crowds |
| the huts near the eye | `src/app/huts.ts` `HutModels` (`WorldView.hutModels`) | per site near the eye a mesh of its finished huts (@futuremagic/settlement `makeBuilding` + `buildingMesh`, an elf's flet from its pieces) and one of the hut going up at its stage (`work` / `hutWork`: clipped by height per part, plus stakes, frame, rafters and the pile still to go in); built one a frame, compiled by the Stage before they are drawn, swapped in when ready, built anew when the drawn ground under them changes; drawn by the surface, a look per building material (looks.ts `BUILDING_LOOKS`, a halfling's thatch turf) × the builder's tint per vertex, back faces as triangles of their own; sites drawn so get no blocks (`shown`) |
| shaders (materials) | `src/app/materials.ts` `GROUND`, `SURFACE`, `GLOW` · rules.json `material`, `npm run check:shaders` | the view's fixed set: the ground (tiles and sea), the surface (every solid thing, Actors' crowd figures too), the glow (the overlays' dots); a new thing is a look row (`src/app/looks.ts` `LOOKS.add`), never a material (docs/SHADERS.md) |
| the surface shader | @futuremagic/stage `Surface`, `surfaceMaterial`, `SurfaceDraw`; World's tables `src/app/materials.ts` `SURFACE_TABLES` | looks as table rows, one shader for every solid thing; one vertex layout (wind weight `sway` included), the wind World's own (vegetation's `swayed`); per instance a range from the eye (`writeRange`); bench `shaders.html` (docs/SHADERS.md) |
| the page's error surface | `src/app/page.ts` `showError` | a panel over the view; uncaught errors and rejections land there |
| the page's parts | `src/app/page.ts` `$`, `element`, `panelButton` | find an element, make one, a button that opens a panel (and lets go of the focus: the space bar pauses) |
| the version and what's new | `src/app/changes.json` (newest first, 0.001 a merge); `src/app/page.ts` `VERSION`, `whatsNew` · `tools/guards/version.mjs` | the button bottom right with the version, lit until this browser has seen the newest changes; the history and the assets' credits (`credits.txt`, vite.config.ts `credits`); CI fails a pull request that adds no entry |
| the site | `.github/workflows/pages.yml`; vite.config.ts `isolate` | main on GitHub Pages once CI passed; Pages sends no headers, so a service worker (coi-serviceworker) adds COOP and COEP, reloading a first visit once (`needIsolation` waits for it) |
| time | `src/sim/time.ts` | `TICK` = 5 game s; 1x = 60 game s per real s |

## Traps

- **More threads than cores is slower, not faster.** Thinker threads spin before they sleep; a thread without a core
  of its own steals from the others. Measured 2026-12-03 on 4 cores, 10,000 agents: 1 thread 1.0 game days/s,
  4 shards (3 workers + the caller) 1.66; 4 workers + a spinning caller dropped to 0.26.
- **The think phase sees the state at the tick's start**, not at the agent's own due time; only the commit acts at
  the agent's time. Rules that both read (`hasRoom`) must be one function.
- **Commit order is not id order.** Tests that expect "agent 3 wins" must check either agent.
- The browser's main thread may not `Atomics.wait`: the `ThreadPool` caller must be a worker there.
- **Nothing of the animals or the people may live only in a cache.** `Fauna` (fauna.ts) and `Kin` (people.ts) are
  rebuilt from the state whenever a state has none (a copy, a worker's own `SimState`), so anything they carry from
  one day to the next must be made again from the state alone: capacities and yields from the plant step's cover (not
  from what was eaten since), the day's grids each day, a group's first plan on the day it forms. test/fauna.test.ts
  and test/people.test.ts copy the world through a year and check it.
- **Bands that plan on one picture pile onto one place.** Every band scoring the same tracts against the same mouths
  goes to the same best one; the mouths are counted again after every band that moves (people.ts `planCamp`).
- **A band's plan must not cost a scan of the map each day.** The tracts within 12 km are glanced at from numbers made
  once a day (`near`, `crowd`), only the best five weighed in full, and a fed band thinks again every three days:
  about 1 ms a day for the people.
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
  Today's real thoughts are 30x under budget, so it does not bite yet. M4's people think slowly in the day's step (a
  band's plan, its people's lives), not in the ticks, so they did not need it (ledger row 28); it comes before full
  minds for heroes (v2). The fix: slow layers as jobs that take game time, as the design says. The commit grants a job with a snapshot of what it reads;
  any idle thread runs it across the following ticks into a staging row; the commit applies the result at a fixed
  later tick. Same world on any thread count.
- The commit runs on one thread (~10–15 % of a tick at 10,000 agents with 4 shards).
- **Test agents walk straight lines**, across bays and over mountains, between places on land. Ways over the land
  (and the neck's saddle closed but in good weather, ledger row 13) come with the first animals (M3).
- **The biome follows moisture that changes over hundreds of kilometres**, so most seeds' peninsulas are one biome
  below the uplands (woods, or meadow on seed 4). The plants of M2 grow from fields and will vary it.
