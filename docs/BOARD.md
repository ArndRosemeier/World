# The board: what is happening now

One screen, overwritten in place; true before a report reaches Arnd. Decisions go to the ledger, not here.

```
reconciled: branch claude/project-thread-aqhn7e (fields and crops up close; ledger row 43) · 2026-12-05

DONE  | M0 | sim core, headless runner, view, cognition testbed (npm run testbed, in CI) | src=docs/DESIGN.md
DONE  | M1 | @futuremagic/land (AssetGenerator #225, #226), MasterWorld on it (#606, golden unchanged), the peninsula, places on land, ground tiles in the view, eye to 60 km | src=docs/DESIGN.md
DONE  | fix | the land looks like a real place from 60 km: fractal coast, drowned valleys, an isthmus narrowing to its saddle (AssetGenerator #227) | src=ledger row 16
DONE  | fix | dramatic mesas in the mix, rivers from 4 km², sea cliffs drawn as rock, tiles let go keep the shared index (AssetGenerator #228) | src=ledger row 17
DONE  | M2 | living plants: fields of four guilds a hectare, small grazers, fires and succession; the observatory and its gate (in CI); the 2D map; the 3D ground and woods from the fields | src=docs/DESIGN.md
DONE  | M2+ | trees as 3D models near the eye (src/app/trees.ts): full to 60 m, hulls to 1 km thinning into the painted woods, on the surface shader (ranges, wind, leaf cards with mips, translucency); elf flets between host trees; huts drawn only as far as the trees, so none stands in painted woods | src=ledger row 36
DONE  | site | the world on GitHub Pages (main, after CI) with a version a merge and "What's new" | src=ledger row 38
DONE  | view | the overlays: from 400 m up a glowing dot per person and animal, a ring per camp, picked in a panel; the markers give way to them | src=ledger row 39
DONE  | M3 | first animals: 15 kinds (beasts and birds) living from the fields and each other, herds and packs planning as one, history mode; living and history agree (test/fauna.test.ts); 50 years stable in the observatory (in CI); dots, legend and inspector on the map, blocks in 3D | src=docs/DESIGN.md
DONE  | M3+ | the library's animal models near the eye (WildMesh3D from PrivateAssets, baked into Actors' crowd figures: no new shader; a licence note; never in this repo; Pages needs the PRIVATE_ASSETS_TOKEN secret) | src=ledger row 44
DONE  | M4 | first people: five peoples (humans, dwarves, elves, halflings, orcs) as data, factions and standings, bands that gather, hunt and move by need, villages with huts, stores and fields from needs alone; living and history agree (test/people.test.ts); the gate on seeds 1–4 (villages from year 2, 11–14 late; in CI, a job per seed); camps, villages, crops and people on the map, huts and people in 3D | src=docs/DESIGN.md
QUEUE | M4+ | farm animals, with the settlements | src=ledger row 22
DONE  | M4+ | the people near the eye as Actors' crowd figures: five races, men, women and children, dressed and walking, working, resting (Actors 0.39.3) | src=ledger row 33
DONE  | M4+ | huts are built: builders at the hut going up, its stages near the eye; each people's houses (settlement package) and the elves' flets | src=ledger row 34
DOING | M4+ | timber felled round the camps (the sim: clearings, fellers, haulers done); near the eye: stumps, the log pile filling, chopping and carrying figures, with the trees' drawing; a fallen hut a ruin | src=ledger row 36
DOING | M4+ | the ground up close: pictures of grass, heath, litter, soil, sand and scree near the eye (done); grass standing up in tufts to 70 m (done); fields with crops standing, stubble and furrows, the beach ending where the fields begin (done); trodden paths, hedges, people working the fields (next) | src=ledger rows 40, 41, 43
DONE  | M4+ | people by the clock: the world opens in its first morning; asleep by night, in their huts or on the ground; camps out of the rivers | src=ledger row 42
DONE  | fix | the ground's tiles: a tile still compiling, or waiting for its brothers, is never let go (on a fast GPU the eye's ground never finished: built again and again, memory up 6 MB/s, 37 to 11 fps in two minutes; test/terrain.test.ts) | src=docs/ARCHITECTURE.md
DONE  | fix | stores under a roof keep (a sixth spoils in a year, not 70 %): the dwarves hold (72–85 to 70–133 after 50 years); the gate checks every people against its own start | src=ledger row 32
QUEUE | tune | the elves drift down on three seeds (65–82 % of their start after 50 years, under one elf generation); the humans triple on seed 2 | src=ledger row 32
QUEUE | v2 | standings that change with contact, feuds and raids (conflict); trade (economy) | src=ledger row 27
QUEUE | fix | seeds 6 and 7 break the fields' grass bounds (77–153 %, drift +34 %) with or without animals; the gate's seeds 1–4 pass | src=ledger row 24
QUEUE | engine | deliberation as jobs that take game time, off the tick barrier (before full minds for heroes, v2; M4's people think in the day step; testbed --burn 1: 4 threads 1.2-1.6x one) | src=ledger row 28
QUEUE | debt | per-shard timing wheel instead of reading every wake each tick (past 20,000 agents) | src=docs/ARCHITECTURE.md
QUEUE | debt | test agents walk straight lines over sea and mountains; ways over the land and the saddle's weather rule (the animals' neck opens by season only: fauna.ts NECK_OPEN) | src=ledger row 13

RECOVERY | repo=https://github.com/ArndRosemeier/World | branch=main | gate=bash scripts/gate.sh
```
