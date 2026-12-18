---
title: Improvement plan — fun game and strong RL environment
updated: 2026-12-16
status: proposal (phase 1 and map v2 implemented on branch claude/ghostline-game-rl-review-xa22co)
---

# Improvement plan: a fun stealth game and a strong RL environment

This plan combines five independent reviews of the released game (map and
level design, enemies, core loop and game feel, Gymnasium environment quality,
and from-scratch learnability). Every finding below was measured against the
code, with file references. Phase 1 is implemented as opt-in modules; phases 2
and 3 are proposals.

**Compatibility rule followed everywhere:** the six fingerprinted modules
(`config.py`, `env.py`, `generation.py`, `policies.py`, `simulation.py`,
`types.py`) are untouched, so the environment fingerprint, the released
checkpoint, the ONNX audit and the browser parity suite are unchanged.
`GhostlineEnv-v1` and `ghostline play` behave exactly as before.

The reviews, benchmark tables and screenshots behind this plan are in
[docs/gamev2](../docs/gamev2/README.md).

## 1. What is holding Ghostline back

The game reads as stealth, but the released rules reward sprinting.

| Problem | Evidence | Where |
|---|---|---|
| **Dash beats stealth.** Guards chase at 0.95–0.99× walk speed, so dashing outruns every chase. A bot that ignores security entirely wins 100% at L1–2, 73% at L3 and 53% at L6. | 30 episodes per level on dev seeds | `config.py:34-35` |
| **Enemies are visible through walls.** `player_can_track_security` is always true, so the sound and memory percepts in the observation never activate. There is no fog of war for players or agents. | Always `True` | `simulation.py:402-414`, `env.py:428-446` |
| **Guards also track through walls.** A chasing guard steers toward the live player position without line of sight, and alert sharing and dash noise fire every tick. | — | `simulation.py` guard update |
| **The pulse does not break a chase,** so the only escape tool is the dash. | — | `simulation.py:883-889` |
| **Lockdown is only a flag.** At L6 the quota trace floor alone pins trace near 60 against a lockdown threshold of 72, so the drone deploys in 39 of 40 runs no matter how the player plays. | — | `simulation.py:919` |
| **Time almost never matters.** The teacher uses 9–15% of the clock; timers are 6.4–8.6× the fastest run. | — | `generation.py` mission seconds |
| **Maps repeat.** Every level is the same 10×8 room lattice with middle doors, spawn top-left and exit bottom-right. Only 22, 8 and 49 distinct layouts appear in 300 seeds at L1, L2 and L3. 63–95% of levels have a mandatory door and there are 1.05–1.37 disjoint routes. | 300 seeds per level | `generation.py:118-121, 174-180` |
| **Cameras face away from objectives,** so 35–55% of L2+ levels can be cleared without being seen at all. | — | `generation.py:458` |
| **The observation is slow.** Rays and the local grid are 65–85% of each step; 130–190 steps/s. | profiler | `env.py:352-380, 568-594` |
| **RL protocol gaps.** Timeout is reported as truncation but carries a −6 failure penalty; unseeded envs all start on seed 0; shaping hard-codes γ=0.995; the stealth signal (trace penalty ≈ −0.8 per episode) is drowned by +20 extraction. | — | `env.py` |
| **From-scratch PPO does not learn L1 in 70k steps.** It learns the first reverse-curriculum lesson and stalls at the second. | 0/20 held out | reverse lessons `env.py:281-322` |

The browser Tactical mode already fixes several of these (pulse dazzle,
camera dispatch, sight-based chase in `web/arcade/tactical.js:414-548`), which
is a useful reference for the Python side.

## 2. Phase 1 — implemented on this branch

All new code lives in `src/ghostline/stealth/`.

### Fast observations (`stealth/fastobs.py`)
Vectorised rays and padded static masks for the local grid. The output is
**bit-identical** to the released observation (5,620 random steps over all six
levels with zero mismatches, and a test that compares teacher and random
rollouts). Speed: L1 362 → 940, L3 224 → 409, L6 190 → 325 env steps/s. The
remaining cost is the simulation itself.

Registered as **`GhostlineFast-v1`**: the released env, just faster.

### Stealth rules (`stealth/rules.py`)
`StealthSimulation` subclasses the released simulation; every change is a
named switch on `RulesSpec`, and `RulesSpec.classic()` reproduces the released
game exactly (tested).

| Rule | What it does |
|---|---|
| Fog of war | Guards, cameras and drones are shown only when the runner has line of sight. The existing sound and memory percepts now matter. Rendering follows the same rule, so humans and agents see the same thing. |
| Sight-based chase | A guard that loses sight runs to the last known position and then searches, instead of homing through walls. Detections are counted once per sighting. |
| One alert per sighting | Radio alerts fire when a guard first starts chasing, not every tick. |
| Dash noise pings | Dashing emits a noise ping every 0.6 s with a 200 px radius instead of every tick. |
| Chasers keep up | Chase speed is 1.00 / 1.03 / 1.06× walk by guard tier, so a dash buys distance but does not end a chase. |
| Pulse dazzle | The pulse blinds guards in range for 1.8 s and drops them out of chase. |
| Camera dispatch | A camera lock sends the nearest free guard to investigate. |
| Lockdown with teeth | Lockdown raises a facility alert and **seals the exit** until trace falls back under 60. Breaking line of sight is the way out. |
| Fair quota floor | The trace floor from collecting data is halved, so lockdown and drones respond to play rather than to the quota. |
| Faster drone | Response drones move 1.3× faster. |
| Clock that counts | Mission time is halved, with a 30 s minimum (the teacher now uses 15–29% of it instead of 8–15%). |

### Stealth environment (`stealth/env.py`)
Registered as **`GhostlineStealth-v0`**. Same observation and action spaces as
v1, so any v1 policy can be evaluated on it zero-shot.

- `reward="stealth"` (default): the released shaping plus −0.03 per decision
  while seen, −1 per detection, −4 when lockdown starts, and an extra trace
  penalty. `reward="classic"` and `reward="sparse"` are there for ablations.
- `timeout_is_terminal=True`: a missed contract is a real failure, reported
  as `terminated` with `info["timeout"]`.
- Procgen-style seeding: `num_levels` / `start_level` give a finite training
  set; unseeded envs draw different seeds. Held-out namespaces:
  `stealth_dev_seed(level, i)` (3,900,000+) and `stealth_test_seed(level, i)`
  (3,000,000+), separate from the released training, validation and final test
  ranges.
- `info` adds `seen_seconds`, `chase_seconds`, `detections`, `lockdowns` and
  `camera_dispatches`.

### Game
`ghostline play --rules stealth` plays the stealth ruleset with new captions
("LOCKDOWN // EXIT SEALED — BREAK SIGHT", "LOCKDOWN LIFTED", camera dispatch
and facility alert). Stealth runs do not write to the classic best scores.
Agent Lab stays on classic rules because the bundled policy was trained there.

### Tools
- `scripts/stealth_benchmark.py`: rules × bots × levels table (teacher, a
  security-blind "rush" bot, walk, random).
- `scripts/ppo_quickstart.py`: one-file masked PPO with the reverse curriculum
  and a held-out evaluation; a sanity check, not the release pipeline.
- `tests/test_stealth.py`: fingerprint unchanged, observation parity, classic
  parity, `check_env`, fog, dazzle, sealed exit, quota floor, reward and seed
  control.

### Measured effect (30 episodes per cell, stealth dev seeds)

Success rate:

| Level | Rush, classic | Rush, stealth | Teacher, classic | Teacher, stealth |
|---:|---:|---:|---:|---:|
| 1 | 100% | 100% | 100% | 100% |
| 2 | 100% | 100% | 100% | 100% |
| 3 | 73% | 50% | 97% | 83% |
| 4 | 83% | 53% | 100% | 100% |
| 5 | 87% | 47% | 100% | 100% |
| 6 | 53% | **20%** | 83% | 70% |

Lockdown rate for the teacher at L3–L6 falls from 40–87% to 0–30%, and time
seen falls from 4–12 s to 1–5 s, because sneaking now pays. The skill gap
(teacher minus rush) widens from 13–30 points to 33–53 points at L3–L6.
All failures are lost integrity, not timeouts.

The teacher was written for classic rules, so its 70% at L6 is a lower bound
on what careful play achieves, and it leaves room for RL to beat it.

### PPO sanity check

`scripts/ppo_quickstart.py --env GhostlineStealth-v0 --level 1 --curriculum
--seconds 600` (4 CPU envs, flat MLP) ran 379k steps in 10 minutes at about
640 steps/s, against about 70k steps in the same time during the review. It
solved reverse lesson 1 in 4k steps and then stayed at 0% on lesson 2 for the
rest of the run; held-out full L1 was 0/20. The pipeline works end to end and
the speed-up is real, and the result confirms that the curriculum cliff
between lesson 1 and lesson 2, not compute, is what stops from-scratch PPO.
That makes the climbable ladder below the top RL priority.

## 3. Map v2: the facility layout (implemented on this branch)

The classic generator cuts every level into the same lattice of equal boxes
with one door in the middle of each wall, so levels read as blocks rather than
a building. `ghostline/stealth/facility.py` adds a second layout, `facility`,
built as a floor plan:

- **Halls.** A 2-tile spine corridor runs the length of the building, with one
  or two cross halls (1-tile service corridors from L3) and optional
  full-height wings at either end.
- **Rooms.** The blocks between halls are split (BSP) into rooms of 4×3 to
  11×7 tiles, each given a purpose: office, server, lab, lounge, security,
  utility, a vault in the most remote small room, plus spawn and extraction.
  Spawn and exit sit in far outer rooms that never share a wall.
- **Doors.** Doors sit at jittered positions, some are double width, rooms get
  side doors to their neighbours, and spawn and exit get a second door from L2
  up. A max-flow check guarantees at least two door-disjoint routes from L2.
- **Furniture by role.** Desk rows, rack aisles in server rooms, lab benches,
  security consoles, the vault case, lockers and plants along halls. Furniture
  never blocks a door and never splits a room.
- **Security.** Cameras favour halls and security, server, vault and lab rooms;
  guards patrol from a hall into a neighbouring room and back. Terminals lean
  towards vault, server and security rooms. The classic counts per level, the
  v1 security checks and the grid size are kept, so the observation and action
  spaces are unchanged.

`GhostlineStealth-v0` now uses `layout="facility"` by default (pass
`layout="classic"` for the old lattice). `ghostline play --map facility` plays
it with classic rules, and `--rules stealth` uses it unless `--map classic` is
given. `ghostline play` alone is unchanged. The renderer gives every room type
its own floor (carpet, server raised floor, lab vinyl, vault plates and so on),
draws wall faces with trim and panels, doorways with frames and lights, contact
shadows and ceiling light pools.

Layout statistics, 100 seeds per level:

| Level | Classic routes ≥2 | Facility routes ≥2 | Classic distinct grids | Facility distinct grids | Facility rooms |
|---:|---:|---:|---:|---:|---:|
| 1 | 7% | 3% | 22 | 100 | 11.8 |
| 2 | 15% | 100% | 8 | 100 | 11.0 |
| 3 | 12% | 100% | 39 | 100 | 14.9 |
| 4 | 22% | 100% | 98 | 100 | 25.4 |
| 5 | 24% | 100% | 99 | 100 | 31.5 |
| 6 | 35% | 100% | 100 | 100 | 31.1 |

Bots on the facility layout (30 episodes per cell, stealth dev seeds):

| Level | Rush, classic | Rush, stealth | Teacher, classic | Teacher, stealth |
|---:|---:|---:|---:|---:|
| 1 | 100% | 100% | 100% | 100% |
| 2 | 100% | 100% | 100% | 100% |
| 3 | 90% | 73% | 100% | 97% |
| 4 | 93% | 77% | 97% | 100% |
| 5 | 93% | 83% | 97% | 100% |
| 6 | 83% | 60% | 83% | 90% |

The second routes make the map more forgiving for everyone, so the rush bot
does better than on the classic lattice. Under stealth rules the teacher still
beats rush by 17–30 points at L3–L6 with almost no lockdowns (0–10%), but the
gap is smaller than on the classic map. Tuning security placement on the
facility layout (cameras on chokepoints with a bypass, guarded dead ends for
high-value terminals) is the next step to widen it again.

## 4. Phase 2 — next steps (recommended order)

1. **Map generator v2**: done (section 3). Still open: high-value terminals in
   guarded dead ends and a camera on a chokepoint with a guaranteed bypass, to
   widen the teacher–rush gap on the facility layout.
2. **Explicit difficulty knobs** (`ProcgenSpec`): lattice size, extra routes,
   cover density, guard and camera counts, quota slack, time factor. Enables
   train-small / test-large splits and one-axis curricula.
3. **Climbable curriculum ladder** of 8–10 rungs between the reverse lessons
   and full L3 (a terminal one room away, the exit one room further, a single
   static camera, one slow guard...). PPO solves lesson 1 in 4k steps and
   then sits at 0% on lesson 2 for 375k steps, so this is the top RL
   priority, ahead of the map generator if the RL demo comes first.
4. **Leaderboard and protocol**: fixed dev seeds per level, Wilson intervals,
   time seen, trace above floor, lockdowns and path efficiency; required rows
   for random, rush, teacher, BC+DAgger, PPO from scratch, and PPO from the BC
   checkpoint.
5. **The RL headline**: fine-tune the released BC policy with PPO on
   `GhostlineStealth-v0` (the trainer already supports an anchor KL) and show
   lower time seen and fewer lockdowns at equal success. "Imitation gets you
   out; RL teaches you not to be seen."
6. **Score and medals** that reward stealth (ghost bonus, detections weighted
   up, data weighted down) and par times from teacher medians.
7. **Simulation speed**: guard updates, movement and path features are now the
   bottleneck; caching BFS maps per level is the next 2× step.

## 5. Phase 3 — bigger changes

- New enemy archetypes: sentry (long narrow cone on a chokepoint), hound
  (follows the runner's trail), laser gate (timed), watchman (random walk).
  These need new entity kinds, so a new observation contract and model.
- Drone as a spotter that radios positions to guards instead of a homing
  strike.
- A lure (noise decoy) verb. This changes the action space.
- A harder research track without the shortest-path waypoint in the
  observation, where memory and exploration matter.
- Port the stealth rules to the browser arcade as a third mode.

## 6. Decisions for the project owner

- **Default mode for humans.** Keep classic as `ghostline play`, or make
  stealth the default human mode and keep classic as the benchmark.
- **Benchmark naming.** Whether `GhostlineStealth-v0` becomes the headline RL
  benchmark, with v1 kept as the frozen imitation result.
- **Retraining.** A policy for stealth rules needs a new training run and a new
  model card; the current checkpoint stays valid for v1.
- **Browser.** Whether the arcade gets the stealth ruleset (JS only, no
  parity impact on Benchmark mode).
- **Phase 3 scope.** New archetypes and a lure verb mean a new observation and
  action contract.
