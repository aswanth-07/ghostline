# Ghostline map & level design review

Scripts: `/tmp/reviews/map/{dump,metrics,extra,greedy,sat2}.py` (Python, frozen generator imported read-only) and `{tactical,tactopo,tascii}.mjs` (Node, arcade). 150–300 seeds per level. No repo file was edited.

## 1. Summary

1. The v1 generator (`generation.py`) is a fixed lattice of identical 10×8 boxes joined by 1-tile doors at wall midpoints. Spawn is always top-left and extraction always bottom-right. It is readable and always solvable, but the layouts feel the same from seed to seed.
2. The maps offer almost no route choice. There are on average 1.05–1.37 door-disjoint routes from spawn to exit, and 63–95% of levels have a single door every run must cross. The "loops" requirement exists, but most loops don't create an alternate route.
3. Seed diversity is far smaller than it looks at Levels 1–3. In 300 seeds there are only 22, 8 and 49 distinct wall/door grids. Held-out seeds therefore reuse training topologies, which weakens any generalization claim at those levels.
4. Pacing and risk/reward are weak. The time limit is 6.4–8.6× the optimal route time, cameras are deliberately aimed away from objectives, and quota slack is small with most of it in random rooms. Neither the clock nor the layout creates tension.
5. Tactical (`facilities.js`) has much better architecture: irregular shapes, wide halls and proven twin escape routes from Level 4. But each sector is one blueprint stretched by the seed, with only 1–22 room-connection graphs per sector.

## 2. Weaknesses ranked by impact

**W1. No real route choice: chokepoints by construction (high impact, game and RL).**
- Doors are single tiles placed only at wall midpoints (`generation.py:174-180`).
- Spawn and extraction are pinned to the corner rooms (`:118-121`), which have degree 1 in about 33% of levels.
- `MIN_GRAPH_LOOPS` (`:40`, `:166-168`) counts extra edges anywhere in the graph, not alternate routes between spawn and exit. Result: mean edge-disjoint spawn→exit routes are 1.05 / 1.14 / 1.14 / 1.25 / 1.23 / 1.37 for Levels 1–6.
- Levels with a critical bridge door on the main route: 95 / 86 / 86 / 75 / 77 / 63%.
- This contradicts the comment at `:37-39` ("must still offer another route").

**W2. Low structural diversity at low levels; one template at every level (high impact, RL).**
- Levels 1–2 share the same 3×2 lattice, and Levels 5–6 share the same 5×3 lattice (`config.py:63-70`).
- Distinct wall/door grids per 300 seeds: L1 22, L2 8, L3 49, L4 286, L5 295, L6 293.
- At L2 all 4 interior rooms always hold the 4 terminals, so 150 seeds give exactly 8 distinct graph+terminal-room combinations.
- Terminals use 7 fixed sockets per room (`:364`), with a deterministic ranking (`:378`). One socket, bottom-centre (5,6), takes 27–31% of all terminals, and the top 4 sockets take 75–79%.
- Only 3 furniture variants exist per role (`:43-81`). Spawn and exit rooms are skipped and stay empty boxes (`:321`).

**W3. Weak spatial stealth vocabulary.**
- Mean free sightline is 3.3–3.5 tiles. It is bounded by room walls rather than designed lanes.
- Cover (a floor tile 8-adjacent to a prop) covers 23–31% of floor. Corridor rooms have no props at all (`:79`).
- Cameras are placed away from objectives (`:412-421`, objective clearance 5) and away from doors (clearance 2). Their base angle maximises *negative* objective exposure (`:458`).
- Effect: only 7–11% of floor is ever swept, and only 7–9% of the optimal route passes through a sweep. A camera-free route from spawn to exit exists in 35–55% of L2–L6 levels.
- Guards patrol 4 waypoints: room, room, one doorway, and one tile into a neighbour (`:461-496`). They patrol about 1.3–2.2 doors on the optimal route. Threat is local and static rather than designed around chokepoints.

**W4. No pacing pressure from time.**
- Mission time divided by optimal move-and-hack time averages 7.3 / 8.6 / 7.1 / 6.8 / 6.4 / 6.4 (minimum 3.7).
- The README's policy medians (13–31 s against 115–225 s limits) agree.

**W5. Risk/reward is mostly random.**
- Value promotion favours vault, server and security rooms (`:207-219`), but terminal rooms are shuffled (`:190-194`). Only 9–35% of terminals sit in dead-end rooms.
- Quota slack averages 1.3–2.5 data, so the "optional detour" choice rarely exists. At L6, 31% of levels need all 5 terminals.

**W6. Observation and map-size mismatch (RL).**
- Per-terminal path distance is clipped at 1400 px, or 43.75 tiles (`env.py:396`). 41–43% of terminals at L5–L6 exceed that from spawn, so the policy cannot rank far terminals.
- The objective comes with a shortest-path waypoint oracle (`env.py:596-650`) and a greedy distance/value target picker (`simulation.py:181-184`). Navigation is therefore largely solved by the observation.
- The greedy picker's route is 15–24% longer than the optimal tour on average, and more than 20% longer in 33–50% of levels. That is unexploited planning headroom the benchmark doesn't measure.

**W7. Tactical: one blueprint per sector.**
- The seed only stretches strips (`facilities.js:32-43`) and toggles a few optional halls via `rnd`.
- Distinct room-connection graphs per 200 seeds: L1 2, L2 7, L3 22, L4 1, L5 6, L6 3. Pixel grids are all distinct, but the plan isn't.
- Spawn is always on the west/east edge and the exit on the opposite one.
- A second escape route is enforced only for Level 4 and up (`facilities.js:596`). Levels 1–3 had 0/200 proven alternates.
- Fallback to the signature map after 8 failed attempts happened 0 times. Validation is robust.

## 3. Improvements, ranked by value/effort

All Python work goes in new modules. The frozen simulation reads only `grid`, `props`, terminals, security, spawn and extraction, plus `rooms[0]` in the training lesson (`env.py:290`). Rooms and doors are generator metadata; `_room_id_at` (`simulation.py:749`) is unused. So a generator subclass can emit any grid if it keeps at most 5 terminals and at most 12 entities.

1. **`src/ghostline/generation_v2.py`: `StealthLevelGenerator(LevelGenerator)` + `env_procgen.py` (new id, e.g. `GhostlineProcgen-v0`).** (Value: very high. Effort: medium.)
   - Subclass `GhostlineSimulation`, set `self.generator` before `reset`, and wrap `GhostlineEnv`.
   - Add a post-pass on the base grid:
     - door offset jitter along the shared wall, plus 2–3-tile doors on some edges;
     - merge 2-cell halls, and add interior partitions and column/crate cover clusters;
     - put spawn and exit on any perimeter room pair at at least 60% of the graph diameter;
     - furnish the spawn and exit rooms.
   - Validate with max-flow, requiring 2 or more door-disjoint spawn→exit routes for Level 2 and up, and no critical bridge door.
   - Reuse `LevelGenerator.validate` for the remaining checks.
2. **Explicit difficulty knobs.** (Value: very high. Effort: low–medium.) Add a `ProcgenSpec` dataclass in the new module with independent knobs: lattice size, extra-route count, door width, cover density, camera/guard counts, quota slack, time factor (time = k × optimal tour), and value placement. This enables Procgen-style splits, for example train on 3×2–4×3 and test on 5×3 or 6×3, and curriculum along one axis at a time (`curriculum_v2.py`).
3. **Designed risk/reward.** (Value: high. Effort: low.)
   - In the new generator, put value-3 terminals in dead-end or high-security rooms, and value-1 terminals on the main route.
   - Set quota so the safe set is just short and the player must take one risky room, or take a longer safe detour.
   - Aim one camera at a chokepoint (*maximise* route exposure), guaranteeing a bypass via the extra route.
4. **Topology-disjoint evaluation, built without new missions.** (Value: high for credibility. Effort: low.)
   - Add `scripts/topology_split.py` that hashes `grid` per seed.
   - Report L1–L3 results as "in-distribution topology" today.
   - For any new benchmark, hold out unseen grid hashes and add the metric `route_length / optimal_tour`.
5. **Pacing.** (Value: medium. Effort: low.) In the new env, set `mission_seconds` = 2.5–3.5 × optimal tour time. Optionally fix the path-distance clip with a new observation wrapper (new contract only).
6. **Tactical (JS-only, free to change).** (Value: medium–high. Effort: medium.)
   - Add 2–3 alternative plans per sector, or swappable wings, selected by seed.
   - Run the escape-route check (`facilities.js:596`) at every tier, with a narrower band at Levels 1–3.
   - Let spawn and exit pick among 2–3 edge sockets.
   - Widen key jitter (`objectives(7)-3`, `:228`) or sample keys from per-room socket lists.
7. **Landmarks.** (Value: medium. Effort: low.) Give each new-generator level one set-piece room (vault, atrium or server hall at 2×2 cells) and distinct role colours on the minimap, so players can navigate by memory and not only by compass.

## 4. Metrics (means; v1 over 150 seeds unless noted)

| Level | Rooms | Loops | Disjoint routes | Critical bridge | Detour (tour/direct) | Time ratio | Route swept | Cam-free route | Quota slack | All terminals needed | Grids /300 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | 6 | 0.19 | 1.05 | 95% | 1.58 | 7.3 | 0 | – | 1.98 | 1% | 22 |
| 2 | 6 | 1.04 | 1.14 | 86% | 1.60 | 8.6 | 10% | 49% | 2.52 | 1% | 8 |
| 3 | 8 | 1.25 | 1.14 | 86% | 1.66 | 7.1 | 7% | 50% | 1.64 | 7% | 49 |
| 4 | 12 | 2.62 | 1.25 | 75% | 1.69 | 6.8 | 7% | 55% | 2.47 | 1% | 286 |
| 5 | 15 | 3.75 | 1.23 | 77% | 1.69 | 6.4 | 8% | 41% | 2.22 | 10% | 295 |
| 6 | 15 | 4.23 | 1.37 | 63% | 1.83 | 6.4 | 9% | 35% | 1.33 | 31% | 293 |

Other measurements:
- Sightline: mean ray 3.3–3.5 tiles. Cover: 23–31% of floor tiles.
- Greedy/optimal route: 1.15–1.24.
- Path clip: L5–L6 terminals beyond 1400 px: 41–43%.
- Terminal sockets: 7, with the top 4 holding 75–79%.

Tactical (200 seeds): 0 failures and 0 fallbacks.

| Level | Room graphs | Escape tiles (min–max) | Alternate escape route |
|---|---|---|---|
| 1 | 2 | 30–44 | 0% |
| 2 | 7 | 45–62 | 0% |
| 3 | 22 | 44–59 | 0% |
| 4 | 1 | 54–66 | 100% |
| 5 | 6 | 73–88 | 100% |
| 6 | 3 | 87–109 | 100% |
