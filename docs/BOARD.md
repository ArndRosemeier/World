# The board: what is happening now

One screen, overwritten in place; true before a report reaches Arnd. Decisions go to the ledger, not here.

```
reconciled: branch claude/project-thread-aqhn7e (mesas, ledger row 17) · 2026-12-04

DONE  | M0 | sim core, headless runner, view, cognition testbed (npm run testbed, in CI) | src=docs/DESIGN.md
DONE  | M1 | @futuremagic/land (AssetGenerator #225, #226), MasterWorld on it (#606, golden unchanged), the peninsula, places on land, ground tiles in the view, eye to 60 km | src=docs/DESIGN.md
DONE  | fix | the land looks like a real place from 60 km: fractal coast, drowned valleys, an isthmus narrowing to its saddle (AssetGenerator #227) | src=ledger row 16
DONE  | fix | dramatic mesas in the mix, rivers from 4 km², sea cliffs drawn as rock, tiles let go keep the shared index (AssetGenerator #228) | src=ledger row 17
QUEUE | M2 | living plants: biomass fields, trees from fields, the observatory and 2D map | src=docs/DESIGN.md
QUEUE | engine | deliberation as jobs that take game time, off the tick barrier (before M4; testbed --burn 1: 4 threads 1.2-1.6x one) | src=docs/ARCHITECTURE.md
QUEUE | debt | per-shard timing wheel instead of reading every wake each tick (past 20,000 agents) | src=docs/ARCHITECTURE.md
QUEUE | debt | test agents walk straight lines over sea and mountains; ways over the land and the saddle's weather rule with M3 | src=ledger row 13

RECOVERY | repo=https://github.com/ArndRosemeier/World | branch=main | gate=bash scripts/gate.sh
```
