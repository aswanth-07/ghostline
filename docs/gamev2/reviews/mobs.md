# Ghostline mob / enemy design review

Scripts: `/tmp/reviews/mobs/` (harness.py, sweep.py, scenarios.py, analyze.py). The scripts wrap the frozen sim instance (method patching at runtime) and edit no repo file. Seeds 7.1M+/8.0M+ (not the evaluation namespace). Data: `scripted.jsonl` (4 policies × T3,T6 × 40), `learned.jsonl` (released ONNX policy + observation teacher × T3,T6 × 16–20), `scenarios.out`, `patrol.out`.

## 1. Summary

- In Python v1, being seen is cheap. The released policy wins 100% of T3 missions while guards spend **39% of their time in CHASE**, trace peaks at 92 and lockdown fires in **75%** of runs. Getting seen, then dashing away, beats sneaking.
- A **security-blind** bot that only pathfinds and holds Dash wins **77.5% (T3) / 50% (T6)**. The "fair" avoidance baseline wins **0%**. The mobs don't reward reading them.
- Three systems do almost nothing. Drones deploy in 88–100% of T6 runs and land **0.00–0.03 hits/episode** (0/152 in isolated pursuit tests). The pulse **never** breaks a chase while the guard can still see you (60/60 re-acquire within one tick). Lockdown is only a flag.
- For RL the enemies are **fully observable**. Exact live guard position, velocity, facing and *AI mode* are in every observation, so the audible and memory code paths in `env.py` never run. Patrols are deterministic 4-node loops of about 19 s.
- The browser **Tactical** mode already fixes about half of this (pulse dazzle, chasers that can't track through walls, cameras that dispatch guards, chase fatigue and bursts, responder caps). The best next step is to port those fixes, plus a partial-observability switch, into a new opt-in Python env.

## 2. Weaknesses, ranked by impact

**W1. Stealth is optional, and a degenerate dash strategy works** (high impact for both fun and RL)
- Chasers top out at 0.95–0.99× walk speed (`config.py:34-35`). Dash is 226 px/s (`config.py:12`), and no guard can match it.
- In isolated pursuit (`scenarios.out`), a walking runner is struck 75–100% of the time. A dashing runner is struck **4/52 (8%)** at every grade, so guard grade has almost no effect.
- Sweep results:

  | Policy | T3 success | T6 success | Guard time in CHASE |
  |---|---:|---:|---:|
  | naive (no avoidance, no dash) | 30% | 12.5% | — |
  | naive + always dash | **77.5%** | **50%** | 22–31% |
  | neural | 100% | 75% | 19–39% |
  | teacher | 100% | 70% | 25–44% |

- Integrity (3 hits) is the only way to lose to security. Trace's only direct cost is a reward of -0.006 per point (`env.py:148`).

**W2. Enemy state is fully observable** (high impact for RL)
- `player_can_track_security` returns `True` unconditionally (`simulation.py:402-414`). Every guard row is therefore a live percept carrying exact position, velocity, facing and `mode/5` (`env.py:410-426`).
- The audible branch (12-sector bearing, 48 px range bands, `simulation.py:424-443`, `env.py:428-443`) and the memory branch (decaying confidence, `env.py:444-446, 485-500`) are dead code.
- The 384-unit GRU never has to remember where a threat went. Exposing `mode` hands the agent the enemy's internal state machine.

**W3. Pulse counterplay is broken against guards** (high impact for fun)
- `_activate_pulse` sets CHASE→SEARCH but leaves `awareness` at 1.0 (`simulation.py:883-889`). The next tick, `has_sight` immediately re-detects and re-chases (`simulation.py:524-543`).
- Measured: **60/60 re-chases, median 1 tick**. `naive_pulse` performs the same as `naive` (32.5% vs 30% at T3), so the pulse only helps through its -14 trace.

**W4. Drones are pure theatre** (high impact for fun)
- There is one drone ever (`not self.drones`, `simulation.py:770`). It spawns at extraction, homes on the true player position through any wall (`simulation.py:780-786`), and moves at 102+6·alert ≤ 126 px/s, which equals walking speed (`simulation.py:792`).
- It needs to stay within 18 px for 0.55 s, and the windup decays 2.5×/s when the runner leaves range (`simulation.py:795-807`). A moving runner is never caught: 0/152 synthetic trials, 0.00 hits/episode for every learned run.
- On T6 the drone deploys at a median of 18 s into a 29 s mission. That is visual noise, not escalation.

**W5. Cameras and lockdown have no tactical consequence**
- A camera lock only adds trace (`simulation.py:928-932`). It never alerts guards. Lockdown sets a flag and an event and changes nothing else (`simulation.py:939-941`).
- Cameras are aimed to *minimise* exposure of objectives (`generation.py:440-459`), and generation requires camera-safe terminal approaches (`generation.py:714`).
- Measured: cameras cover only **8–11%** of floor tiles over a 120 s sweep. **50–59%** of terminals and extraction points are never watched by any camera or patrolling guard. A camera sees the runner during only 0.8–3.1% of ticks.

**W6. Omniscient pursuit and information channels**
- CHASE always targets `self.player` (`simulation.py:561-563`) for 2.6–3.5 s after sight is lost. Measured: **20–32% of all chase ticks have no line of sight**, yet the guard still paths to the true position.
- Dash noise fires every tick through walls and writes the exact player position into `last_known` (`simulation.py:262, 841-849`).
- `_share_alert` runs on every tick the guard sees the runner (`simulation.py:547-548`): **172–4,391 calls per episode**. Recruits therefore get a live position feed, not a report.
- Walking makes no noise at all. Hacking makes none either.

**W7. Thin state machine and search**
- SUSPICIOUS only triggers from PATROL/RETURN (`simulation.py:528`). It occupies **0.1–1.6%** of guard time, and 75–99% of chases start from INVESTIGATE/SEARCH with no reaction beat.
- INVESTIGATE walks to a point and stares in one direction (`simulation.py:566-567`). Only SEARCH spins (`simulation.py:585-587`), and nothing checks rooms or doorways.
- RETURN never returns to PATROL: 0 RETURN→PATROL transitions across all runs (`simulation.py:554-559`). The observation's mode channel and the audibility gate (`simulation.py:420`) are permanently altered after the first incident.

**W8. Low behavioural diversity**
- Every patrol has exactly **4 waypoints** (own room → doorway → one neighbour, `generation.py:461-494`), with a period of **18.5–20 s** (IQR 16.5–21).
- Grades differ only in speed, dwell and search multipliers (`config.py:30-41`, `generation.py:295-314`). Grades 1–4 are all Standard. There is no seeded stochasticity in any mob.
- Pathing itself is solid: **0–0.3 stuck events/episode**.

## 3. Improvements, ranked by value / effort

Python work goes in **new** modules: `src/ghostline/security_v2.py` (`class StealthSimulation(GhostlineSimulation)` overriding `_update_guards`, `_activate_pulse`, `_update_drones`, `_update_cameras`, `_broadcast_noise`, `_share_alert`, `player_can_track_security`) and `src/ghostline/env_stealth.py` (subclass `GhostlineEnv` and swap `self.sim` after `super().__init__`; register a new id such as **`GhostlineStealthEnv-v0`**; do not reuse "v2", which is the historical label). v1 stays byte-identical. Browser work goes in `tactical.js`, `security.js` and `facilities.js` only.

1. **Pulse dazzle** (S effort, high value). Zero awareness and freeze `last_known` for 1.5 s. Port `tactical.js:414-435`.
2. **Partial-observability switch** (S, very high RL value). Gate `player_can_track_security` on `player_can_see` (LOS within 390 px). The existing audible and memory code then turns on as is. Offer `obs_mode={full,los,sound}` as a curriculum. Drop `mode` from the percept, or replace it with a coarse "alerted" bit that a human could read from barks.
3. **No-wallhack chase plus one-shot radio reports** (S–M). Out of sight, a chaser runs to `last_known` and then searches (`tactical.js:509-548`). Share an alert only on the rising edge, with a fixed report point (`tactical.js:437-468`). Dash noise becomes discrete pings every 0.5 s with ±1-tile error, and footsteps become audible within 60 px.
4. **Cameras dispatch guards; lockdown has teeth** (M). A camera lock sends the nearest free guard (`tactical.js:470-507`). Lockdown and trace thresholds escalate: at 50, patrols run at 1.3×; at 75, a reinforcement leaves extraction; at 100, the extraction relay seals for 10 s or needs a terminal re-link. The goal is graded tension instead of a hidden flag.
5. **Drone redesign as a spotter** (M, high fun value). It hunts by LOS search (no homing through walls) and carries a searchlight cone. While it sees the runner, trace rises and it **radios the position every 1 s** to guards. One more drone launches for every 15 trace above the threshold, capped at 3. The pulse downs a drone for 5 s. Its strike either goes away or becomes a slow 1.0 s charged dive that dashing sideways dodges. In Tactical, override `updateDrones` (`tactical.js:78-82`) the same way.
6. **Chase pressure that dash cannot trivialise** (M). Port fatigue and burst (`tactical.js:152-167, 204-213`). Add a dash-noise penalty that grows with use (`DASH_NOISE` already scales in Tactical) and stamina that does not refill while a guard has sight. The target is for always-dash to fall below 20% success while skilled play holds above 85%.
7. **Search behaviour** (M). INVESTIGATE gets a 0.4 s SUSPICIOUS beat first. SEARCH samples 2–3 seeded points within 6 nav-tiles of `last_known`, preferring doorways and unexplored corners, and sweeps at each one. Fix RETURN→PATROL on arrival, as Tactical already does (`tactical.js` step 4).
8. **New archetypes** (M–L each):
   - **Sentry**: stationary, long narrow cone, guards a chokepoint, pulse-blindable. Tactical already has a `routeKind:'sentry'`.
   - **Hound**: follows the runner's breadcrumb trail (last 8 s of positions) and forces route variation.
   - **Motion sensor / laser gate**: timed on/off, triggers trace and dispatch, readable through rhythm.
   - **Watchman**: wanders on a seeded random walk over rooms instead of a loop.

   All four are new classes in `security_v2.py` with new entity kinds 3–6, which needs a new observation spec.
9. **Seeded stochasticity and patrol diversity** (S). Per-episode RNG jitter on dwell (±30%), camera sweep speed (±20%) and route variant (beat/loop/sentry/wander). Report results for both deterministic and stochastic variants.
10. **Objective pressure** (S). Hacking emits a 120 px hum. Bias one guard per level toward patrolling a terminal room, so the 50–59% of objectives that nobody watches become contested.

RL acceptance tests for the new env (add them to `scripts/`, not to frozen tests):
- always-dash ≤ 20% success;
- security-blind ≤ 5%;
- the v1 champion zero-shot drops ≥ 30 points;
- a recurrent policy beats a feed-forward one by a significant margin under `obs_mode=los`.

## 4. Metrics (measured)

| Metric | T3 | T6 |
|---|---|---|
| Success: neural / teacher | 100 / 100% | 75 / 70% (n=20) |
| Success: naive / naive+dash / naive+pulse / FairScripted | 30 / 77.5 / 32.5 / 0% | 12.5 / 50 / 15 / 0% |
| Neural: lockdown rate, mean max trace, detections/ep | 75%, 92, 6.1 | 90%, 96, 8.6 |
| Guard time in CHASE (neural) | 39.3% | 18.9% |
| SUSPICIOUS occupancy (all policies) | 0.1–1.6% | 0.1–0.7% |
| Chase ticks without LOS | 20–25% | 26–32% |
| Drone deployed / drone hits per ep | — | 88–100% / 0.00–0.03 |
| Guard hits per ep (neural) | 0.62 | 1.70 |
| Pulse re-chase while in LOS | 60/60, median 1 tick | |
| Pursuit escapes (walk / dash) | 0–25% / 92% | |
| Patrol nodes / period | 4 / 20 s | 4 / 18.5 s |
| Floor seen by guards / by cameras (120 s) | 50% / 7.7% | 42% / 10.7% |
| Objectives never watched | 50% | 53% |
| Guard stuck events per ep | 0–0.3 | 0–0.3 |
| `_share_alert` calls vs recruits per ep | ~170–4,400 calls / 1–4 recruits | |

Caveats: the learned-policy samples are small (n=16–20). Pursuit tests start with a random guard bearing, so the walking-escape figure is conservative. FairScriptedPolicy failing completely mainly shows that naive repulsion is harmful, not that the mobs are hard.
