# Ghostline — core loop, difficulty and game feel review

## 1. Summary
- In v1, the pressure systems have almost no consequence. The best scripted runner never uses more than 29.5% of the timer, cameras only raise trace, and lockdown is a sound cue. Playing "loud" is the dominant strategy.
- A bot that ignores security and dashes everywhere wins 58–80% of L3–L6 runs. It is faster than the stealthy teacher (24.8 s against 33.2 s at L6), so stealth is optional.
- Difficulty is not monotonic: L2 has no threat at all and L3 is harder than L4 and L5. Hacks take 1.0–1.4 s, and optional data is either always worth taking (v1) or absent (Tactical), so there is no greed decision.
- Tactical fixes much of this (camera dispatch, chase fatigue and burst, vault alarm, real time use), but a dash bot that ignores guards still clears Core 50–75% of the time.
- All fixes can go in non-fingerprinted code: scoring and presentation now, and later an opt-in `GhostlineSimulation` subclass plus a new env id (the same pattern as JS `HeistSimulation`). The same fixes would turn a near-saturated benchmark into one with real headroom.

## 2. Weaknesses, ranked by impact

**W1. The timers create no pressure (v1).** Teacher policy, 40 seeds per level, `/tmp/reviews/loop/measure.py`:

| Lvl | Win | Median dur | Median timer use | Worst timer use |
|---|---|---|---|---|
| 1 | 40/40 | 13.4 s / 115 | 11.6% | 29.5% |
| 2 | 40/40 | 12.4 / 135 | 9.2% | 15.0% |
| 3 | 40/40 | 23.9 / 160 | 14.9% | 21.7% |
| 4 | 40/40 | 23.6 / 180 | 13.1% | 20.9% |
| 5 | 39/40 | 30.2 / 205 | 14.7% | 22.3% |
| 6 | 36/40 | 33.2 / 225 | 14.8% | 28.7% |

Every `contract_expired` failure I saw was a bot stuck on geometry. None was a slow run. The `timer assist` (app.py:89, ×1.35) therefore does nothing useful. The HUD clock is ornamental, while the only time pressure that matters is the hidden score term `remaining*18` (app.py:82).

**W2. Stealth is optional: trace has almost no teeth.**
- Camera detection only raises trace (simulation.py:928). `camera.detected` has no other consumer, so L2 ("Surveillance", cameras only) cannot be lost to security. The rush bot never avoids anything there and takes 0 damage at L2.
- Lockdown sets a flag and plays a sound (simulation.py:939–941). The teacher reaches lockdown in 32/40 L3 runs and 36/40 L6 runs and still wins 90–100%. The HUD's "LOCKDOWN // KEEP MOVING" (presentation.py:604) promises a threat that never arrives.
- Guards chase at 0.95–0.99× walk speed (config.py:34). A runner who keeps moving is only caught at doorways or dead ends.
- Ignore-security bots:

| Lvl | Teacher | Rush (always dash, no avoid, no pulse) | Walk (no avoid) |
|---|---|---|---|
| 3 | 40/40 | 25/40 | 11/40 |
| 6 | 36/40 | 23/40 | 3/40 |

  The rush bot is faster than the teacher at every level, so dash, not stealth, is the dominant verb.
- At L6 the drone deploys in 39/40 teacher runs. The quota floor puts trace at ≥60 (simulation.py:919–920), and the threshold is 72, only about 0.7 s of exposure away. The drone is a scheduled event, not a consequence of how you play.

**W3. Difficulty curve.**
- L2 is shorter than L1 (12.4 s against 13.4 s) and has no threat, so it is a dead level.
- L3 is a spike above L4 and L5:
  - Time at trace ≥75: 9.3 s at L3, 1.7 s at L4, 2.2 s at L5.
  - Lockdown: 32/40 at L3, 19/40 at L4.
  - Teacher wins with full integrity: 18 at L3, 21 at L4.
  - The README's neural results agree (96.4% at L3 against 98.0% at L4 and 99.0% at L5).
  - Cause: at L3 the quota (5) is close to the available value (6.7 on average), and 3 guards sit in a small 4×2 map (config.py:75).
- The rule-following FairScripted baseline drops from 33/40 at L2 to 0/40 at L3. That is a cliff, not a ramp.

**W4. No risk/reward decision.**
- Hacks take 0.78+0.22×value s, which is 1.0–1.44 s (generation.py:221). There is no hack tension, and hack progress is kept if you leave the ring.
- Optional data: each unit is worth 900 points, the same as 50 s of time, while each detection costs 80 (app.py:82–86). The "take everything" rush bot outscores the plain rush bot at L2 (11,704 against 9,224). So extra data is always correct and never a gamble.
- In Tactical, keys plus vault sum exactly to the quota (facilities.js:225). There is no optional data at all.
- Only 1.2–2.8 units of value above quota exist per level anyway.

**W5. Scoring and ranks reward the wrong thing.**
- Python score: about 65% data, about 30% time, while stealth (trace) is worth at most 1,300 points (app.py:84), and that is mostly forced, because max_trace is never below the quota floor of about 60.
- Browser v1 rank is speed against par plus detections and lockdown, and ignores data (experience.js:58–66).
- No score breakdown, medals or "ghost" (zero-detection) recognition exist. In v1 that would be easy to earn: 23/40 teacher L2 runs have zero detections.

**W6. Verb set is thin; little to master.**
- The verbs are move, dash and pulse. Hacking is "stand still", and there is no lure, hide, door or takedown.
- Security positions are always visible through walls (simulation.py:402–414, `return True`). This removes uncertainty, the core of stealth tension, and makes the RL task near fully observable.
- What is left to master is dash energy (2.9 s burn, 4.3 s refill) and choosing when to pulse.

**W7. Tactical is better, but sprinting still wins too often.** From `heist-check` (guard-blind bots) and `tactical-eval` (released policy):
- Dash bot: L3 19/20, L6 10/20. With pulse held in reserve: L6 15/20.
- Walk bot: L6 0/20, so here dash is still the escape.
- Released policy: 44/48 random seeds, L6 mean 158 s of 225, trace pinned at 100 for 85 s per L6 run.
- Time use is 40–70% of the timer, so Tactical is where timers actually matter.

**Feel / retry: fine.** Shake on damage, pulse and lockdown (world.js:251–343), audio cues (audio.js:42–45), a countdown, `R` to restart, Retry focused on the debrief, and splits and a route replay on the debrief. Friction is low. The problem is that nothing raises the stakes.

## 3. Improvements, ranked by value ÷ effort

### Quick wins (no fingerprinted files touched)
1. **Rebalance score and rank to reward stealth.**
   - Python (`app.py:79`): measure trace above the floor (`max_trace − trace_floor`), add a Ghost bonus for 0 detections, raise detections to about 300, and halve the data weight.
   - Browser (`experience.js:58–66` for `rankPoints` and the debrief): add data and a ghost bonus.
   - Show an itemised breakdown in the debrief (`presentation.py` result panel, `shell.js:421–456`).
2. **Par medals per level from measured teacher medians.** Gold at about 1.2× the median (L1 16 s, L3 29 s, L6 40 s), stored in `progression.py:182` (`record_success`) and in the browser `storage.js`. This gives v1 a real clock without changing the rules.
3. **HUD honesty.**
   - In v1, show the par or medal split instead of the contract clock (`presentation.py:2235` area, `shell.js` clock box).
   - Retitle lockdown in v1 to "Max alert: guards see further" (presentation.py:604, experience.js lockdown cue). Keep the current wording for Tactical, where lockdown triggers backup.
4. **Hack juice.** A rising pitch ladder per tick, a data-count pop, a short hit-stop on `hack_complete` and `quota_met` (world.js event switch, presentation.py:572–641). This makes the 1 s action land.
5. **Tactical tuning (JS only, tactical.js / facilities.js).**
   - Add optional terminals above quota, guarded and with long hacks, to restore the greed decision.
   - Raise `DASH_NOISE` and the burst pace for L3+ so the guard-blind dash bot drops below about 40% at Core.
   - Re-run `heist-check 600 40 1,2,3,4,5,6` to verify.
6. **Campaign order.** Present v1 L3 after L4 or soften its copy, and make Tactical the default human "Play", with v1 labelled as the benchmark.

### Bigger design changes (new opt-in modules)
7. **`src/ghostline/contract_rules.py` plus a new env id (for example `GhostlineEnv-v3`, in a new `env_v3.py`).** Subclass `GhostlineSimulation`, as JS `HeistSimulation` does, and override:
   - `_update_trace`: camera lock dispatches the nearest guard (port Tactical step 2); lockdown seals one door or extends the extraction hold to 3 s.
   - Drone threshold set as floor + 25, not an absolute value.
   - Timers at about 2.5× the teacher median (L1 35 s, L3 60 s, L6 85 s), so time counts.
   - Value-scaled hacks (value × 2.5 s) that emit noise, with high-value terminals in guarded rooms.
   - The arcade mirrors this as a third mode. The v1 parity suite is untouched.
8. **A new verb with skill depth: a lure (noise decoy) on the existing `_broadcast_noise` path, or "hold still in cover" to bleed awareness.** This changes the action space, so it needs its own contract and model. Do it only inside the v3 contract.
9. **Partial observability of security at L5–6 (transponder dropout) in v3.** It brings back stealth uncertainty and gives a true recurrent-memory test. The GRU is currently under-used because positions are always given.
10. **Reshape the curve in v3.** Give L2 a teeth mechanic (camera to guard), and space quota against available value so that slack grows smoothly instead of collapsing at L3.

## 4. Metrics to track (add to `evaluation.py`-style reports and `tactical-eval.mjs`)
| Metric | Now (v1) | Target |
|---|---|---|
| Timer use, p50 / p90 (teacher) | 9–15% / 13–21% | 45% / 75% |
| Stealth-necessity gap (teacher win − rush-bot win), L6 | 90% − 58% = 32 pts | ≥ 60 pts |
| Rush faster than teacher? | yes, all levels | no |
| Lockdown rate, teacher L3 / L6 | 80% / 90% | ≤ 30% |
| Drone deploy, L6 | 98% | 40–60% |
| Difficulty monotone (teacher hiTrace, dmg, integrity) | L3 > L4 | monotone |
| Zero-detection clears (L3+) | 1–5/40 | rare but achievable |
| Optional data uptake and failure delta when taken | always taken / none (Tactical) | 50% / measurable risk |
| Tactical guard-blind dash-bot win, Core | 50–75% | ≤ 35% |
| Human: retries per first clear, time-to-first-hack | not logged | log via `record_run` telemetry |

Measurement scripts and raw rows: `/tmp/reviews/loop/measure.py`, `/tmp/reviews/loop/rows_*.json`. Rush and walk bots occasionally stalled on geometry; all their `contract_expired` rows are such stalls. JS tests: 85/85 pass.
