# The board: what is happening now

One screen, overwritten in place; true before a report reaches Arnd. Decisions go to the ledger, not here.

```
reconciled: branch claude/project-thread-aqhn7e (M3 first animals, ledger rows 21–25) · 2026-12-04

DONE  | M0 | sim core, headless runner, view, cognition testbed (npm run testbed, in CI) | src=docs/DESIGN.md
DONE  | M1 | @futuremagic/land (AssetGenerator #225, #226), MasterWorld on it (#606, golden unchanged), the peninsula, places on land, ground tiles in the view, eye to 60 km | src=docs/DESIGN.md
DONE  | fix | the land looks like a real place from 60 km: fractal coast, drowned valleys, an isthmus narrowing to its saddle (AssetGenerator #227) | src=ledger row 16
DONE  | fix | dramatic mesas in the mix, rivers from 4 km², sea cliffs drawn as rock, tiles let go keep the shared index (AssetGenerator #228) | src=ledger row 17
DONE  | M2 | living plants: fields of four guilds a hectare, small grazers, fires and succession; the observatory and its gate (in CI); the 2D map; the 3D ground and woods from the fields | src=docs/DESIGN.md
QUEUE | M2+ | trees as 3D models near the eye (@futuremagic/vegetation, instanced) over the crowns on the ground | src=ledger row 18
DONE  | M3 | first animals: 15 kinds (beasts and birds) living from the fields and each other, herds and packs planning as one, history mode; living and history agree (test/fauna.test.ts); 50 years stable in the observatory (in CI); dots, legend and inspector on the map, blocks in 3D | src=docs/DESIGN.md
QUEUE | M3+ | the library's animal models near the eye (WildMesh3D from PrivateAssets, loaded at run time with a licence note; never in this repo) | src=ledger row 21
QUEUE | M4+ | farm animals, with the settlements | src=ledger row 22
QUEUE | M4 | first people: bands settle, villages emerge | src=docs/DESIGN.md
QUEUE | fix | seeds 6 and 7 break the fields' grass bounds (77–153 %, drift +34 %) with or without animals; the gate's seeds 1–4 pass | src=ledger row 24
QUEUE | engine | deliberation as jobs that take game time, off the tick barrier (before M4; testbed --burn 1: 4 threads 1.2-1.6x one) | src=docs/ARCHITECTURE.md
QUEUE | debt | per-shard timing wheel instead of reading every wake each tick (past 20,000 agents) | src=docs/ARCHITECTURE.md
QUEUE | debt | test agents walk straight lines over sea and mountains; ways over the land and the saddle's weather rule (the animals' neck opens by season only: fauna.ts NECK_OPEN) | src=ledger row 13

RECOVERY | repo=https://github.com/ArndRosemeier/World | branch=main | gate=bash scripts/gate.sh
```
