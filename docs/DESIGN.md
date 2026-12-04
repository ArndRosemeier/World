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
- M1 is done with that.

## M2 status

- Done: the living fields (`src/sim/plants.ts`; ledger row 18): every hectare of the map holds four guilds (grass,
  heath, broadleaf and pine woods) as cover, with the room its site gives each (`src/land/site.ts`: warmth, wetness,
  soil, exposure to wind and salt). They grow in the growing season, compete, seed into their neighbours, burn in dry
  summers and come back (succession), and woods fall in gaps. A step every 5 game days, about 2–3 ms for the whole
  map; the world opens on fields settled by 160 years of growth.
- Done: the small grazers (hares, rabbits) in the fields from the start (Arnd: "also consider herbivores, they will play
  a role here"; ledger row 19): they eat the forage by season, breed, die of age, predators, crowding and hunger,
  spread to their neighbours; their grazing pressure keeps tree seedlings and heath down. The deer of M3 eat from the
  same forage.
- Done: the observatory (`npm run observe`): a century of history on many seeds (worlds without minds run their
  fields years in seconds, `passTime`), charts and maps in one HTML report, and M2's gate (`--check`, ledger row 20).
  Seeds 1–4: every guild within 70–146 % of its mean, drift under 6 %, 95–97 % of the land keeps its main cover from
  year 50 to 100, 1.8–3.7 small grazers a hectare; 26 s on 4 cores. In CI.
- Done: the plain 2D map (`?map`): the living land from above in the colours of its season, years in seconds
  without agents, a layer for the grazers, the hectare under the pointer; agents and places when there are agents.
- Done: trees from the fields in the 3D view: the ground takes the fields' colours, and the woods stand on it crown by
  crown, as many as the canopy covers (`woodsFromAfar`: a seeded threshold per tree spot, so woods grow at their edges
  and no tree moves). `?from=Y` starts a world without agents Y years in.
- Not yet: trees as 3D models near the eye (@futuremagic/vegetation's models, drawn instanced); the crowns on the
  ground stand in for them at every height.
- Next is M3, the first animals.

## M3 status

- Done: fifteen kinds from the start (Arnd: *"The pack should have a lot. I think its better to have variety right
  from the start."*, *"What about birds?"*; ledger row 21), as data (`src/sim/species.ts`): red and roe deer, moose,
  wild boar, chamois, wild horse, bison; wolves, brown bears, lynx, red foxes; greylag geese, mallards, pheasants,
  carrion crows. One set of rules for all (`src/sim/fauna.ts`); the hares and rabbits stay in the fields (M2).
- Done: the animals' lives as one step a game day (`faunaDay`), the same in the living world and in history:
  plant-eaters share what the fields offer with the kinds that eat the same food and take it off the fields; hunters
  live on meat in store and the small grazers; condition follows feeding; deaths by age, mishap, hunger and hunters
  when a risk drawn at birth runs out; births in each kind's season; herds split and join, the young of packs and
  solitary kinds leave, territorial kinds hold ground; wanderers come over the neck in the open season when a kind
  is nearly gone. The layers: a herd or pack plans as one each day (where the food is good and the hunters few; a
  hunt: which herd, when, who is singled out, whether it gets away); each body chooses (keep with the group, graze,
  rest at its hours) and reflexes (run from the hunters, chase, feed at the kill) in the living ticks (`beasts.ts`,
  in the shards with the minds). About 1 s a game year for all of them.
- Done: M3's gate, "living and history runs agree" (ledger row 23): the day's step never reads where the bodies
  stand, and the tests run it both ways and compare the fields, the animals and their groups day by day
  (test/fauna.test.ts); a copy of the world goes on exactly like the original (nothing of the animals is kept outside
  the state); a year's births, deaths, arrivals and kills add up.
- Done: "a headless 50-year run shows stable populations": the observatory runs 50 years of fields and animals and
  checks them (ledger row 24): every kind alive in at least 90 % of the summers from year 10, every kind of 100 or
  more within a third and three times its mean and without drift; seeds 1–8 pass (the rarest: wolves and lynx, a
  handful each, as on 200 km² of real land). In CI, a job of its own.
- Done: history mode in the browser (ledger row 25): a world without minds lives tick by tick up to 100x and runs as
  history above it (a day in about 10 ms); the 2D map draws every animal in its kind's colour, with a legend, and a
  click on one tells who it is and why its group is where it is (its plan, what the place offers, how safe it is, a
  hunt and its end); the 3D view draws a block of each kind's size and colour, turned the way it goes, birds in the
  air when they fly.
- Not yet: the library's animal models near the eye (WildMesh3D from the private PrivateAssets repo, with a licence
  note in the built game, never in this repository); farm animals come with the settlements (ledger row 22).
- Next is M4, the first people.

## M4 status

- Done: five peoples from the start (Arnd's pick; ledger row 26), as data (`src/sim/peoples.ts`): humans on the coasts
  and in the valleys, dwarves in the mesas and mountains, elves in the old woods, halflings on the meadows and low
  hills, orcs on the open uplands. Each has its own span of life and pace of children, its own foods (six wild foods
  by guild and season: roots, berries, nuts, pine nuts, the shore, fish), game, tilling, huts and land. One set of
  rules for all (`src/sim/people.ts`). Their bodies are Actors' races by name; children are the adult body with child
  proportions there, never with anatomy.
- Done: the first factions (ledger row 27): a faction id on every band and site and a table of how each stands
  towards each (`STANDING`, −1..1); the first factions are the peoples, and bands keep their camps clear of folk they
  fear. Standings that change with contact, feuds and raids are v2 (conflict).
- Done: the people's lives as one step a game day (`peopleDay`, after the animals'), the same in the living world and
  in history (ledger row 28): the wild food of every square kilometre grows by its season and spoils; each band
  gathers within its people's reach, hunts the animals (taken off their lives), traps the small grazers, reaps its
  fields, eats and stores; condition, deaths (illness, old age, hunger, cold without a roof) and children; bands split
  and join; each band plans its camp as one (stay, or move to the best place it knows within 12 km: food for its
  mouths, water, its people's land, a roof in winter, its fields, safety) and says why.
- Done: villages from needs alone (ledger row 29): where food holds a band stays, builds huts against the winter,
  stores under its roofs, tills fields in spring (its people's way: elves never) and comes back to them; a site lived
  in most of the year (85 %) by 30 or more, with 5 huts or more, is a village. Nothing places a village.
- Done: M4's gate, "villages form from needs alone, on many seeds": the observatory runs 50 years of fields, animals
  and people on seeds 1–4 and checks them (docs/CHECKS.md): every people lives on (each at least 40 % of its own start,
  ledger row 32), no village at the start, the first by year 15, at least 3 on average over the last ten summers, the
  peoples within half and three times their start.
- Done: the people in the living world (`src/sim/folk.ts`): each body walks with its band, goes out to forage twice a
  day if grown, comes back at midday and evening, sleeps at the camp; never changes a life. The 2D map draws camps,
  villages, fields under crops and every person (a click says who they are and why their band is where it is); the 3D
  view draws people as posts of their height and colour and huts round their sites. The view opens without the
  testbed's agents now (`?agents=10000` brings them back; ledger row 30).
- Done: one seam for each idea animals and people share (Arnd: *"I am just worrying about code and function
  duplications"*): a life's mechanics (`src/sim/life.ts`), a body's thinker and placing bodies with their group
  (`src/sim/bodies.ts`), the coarse grids; the duplication guard is green with every baselined pair explained.
- Not yet: Actors' bodies near the eye; farm animals (ledger row 22); trade, conflict and changing standings (v2).
