# World

A living fantasy world in the browser: a peninsula where plants, animals and peoples live by their own rules, watched from above.

Status: M0 (foundations). The simulation core runs 10,000 test agents with needs, sharded over worker threads, the
same world for the same seed on any number of threads. The view draws them on a flat 24 km map; the land arrives in M1.

## Run it

```sh
git clone --recurse-submodules https://github.com/ArndRosemeier/World && cd World
npm install
npm run dev          # http://localhost:5300 (WebGPU, desktop browser)
npm run sim -- --agents 10000 --days 3   # headless: a hash and the cost per game day
bash scripts/gate.sh # typecheck and all tests
```

In the view: wheel zooms towards the cursor, drag pans, right drag turns, space pauses, 0–4 pick the speed. URL
options: `?seed=1&agents=10000&shards=4&speed=1&eye=x,z,distance`.

Design: [docs/DESIGN.md](docs/DESIGN.md). Working agreement for agents: [AGENTS.md](AGENTS.md).
