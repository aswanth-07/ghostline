# Tactical Ops layouts

Ops is an opt-in procedural contract, distinct from the original released
GhostlineEnv-v1 maps and model. The six source files bound to the published
fingerprint are unchanged. Historical benchmark scores do not measure Ops.

| Tier | What changes in Ops |
| --- | --- |
| 1 Orientation | No guards or cameras; practice routes and quota. |
| 2 Surveillance | Cameras, plus an exfil detour if a doorway is watched. |
| 3 Patrol | One mobile sweeper among regular patrols, and an optional priority terminal in a deeper room. |
| 4 Countermeasure | Adds a sentry with a defined watch angle; sweepers can cover two successive rooms. |
| 5 Lockdown | Keeps differentiated roles, adds surveillance and the trace-triggered drone. |
| 6 Ghostline | Two roaming sweepers, two patrols, a sentry and a lower existing response-drone trace threshold. |

Each seed draws a **Circuit**, **Switchback**, or **Hub** floor plan before any
placement retries. Circuit favors an outer ring; Switchback favors long
horizontal or vertical lanes with staggered crossings; Hub favors a central
axis with branches. These are actual room connections, not cosmetic labels.
Doorways can shift up to two tiles off the shared wall's center, and tiers 2–6
place solid divider, elbow, or T-shaped cover against sightlines. Each cover
placement preserves the entire walkable room; it leaves doorway approach,
terminal, spawn, extraction, and camera cells usable.

Each tier 3+ map draws either **Relay** (routes accent interior junctions
toward extraction) or **Crosswatch** (routes accent the optional high-value
terminal). The encounter director distributes roles across rooms and reduces
shared door traffic. Both doctrines retain the same guard counts, speed rules
and response thresholds. A sentry's first waypoint is its post; the next
supplies its watch bearing, aimed at a doorway when safe or into open room
space otherwise. Its calm/watch scan leaves objective centers clear.
Initial guard positions and planned waypoints exclude insertion and
extraction rooms.

The priority terminal offers more data per stop on tiers 4–6, but the
remaining nodes can always fill the quota without it. Deeper refers to shortest
room-graph distance, a deliberate proxy rather than a guarantee of tactical
risk or human clear rate. It does not imply hidden terminal information is
added to the learned controller. The lowest-ranked terminal remains worth one
point; other terminals may also have three points on tier 6.

From tier 2, insertion remains connected to exfil even if any single doorway
is treated as blocked. The generator adds only clear seams to remove single-door
cuts, validates that connected entrances share reachable floor in each room,
and still applies the released camera, security placement and approach checks.
That is a geometric counterplay guarantee, not a promise of a completely
invisible path or a successful escape at every difficulty.

From the repo root, `PYTHONPATH=src python scripts/audit_ops_generation.py
--seeds 100` generates 100 layouts per tier with the locked Python packages
and Node. It compares canonical level bytes, archetype and axis, attempt,
doctrine, bypass and baffle tiles, and selected priority terminal. Python and Node tests independently
block every doorway on sampled maps and verify tile-level exfil connectivity.

Direct generation: `OpsLevelGenerator().generate(seed=179, tier=6)` in Python
(from `ghostline.ops_generation`), and
`new LevelGenerator().generate(179, 6, 'ops')` in JavaScript.
