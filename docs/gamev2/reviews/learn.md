# Ghostline as an RL demo: learnability review

## 1. Summary
- The headline agent comes from imitation, not RL. Its teacher (`policies.py:145`) mostly follows a breadth-first-search waypoint that the environment computes over the **whole** map (`env.py:596-617`, `objective[4:6]`). The released "PPO rejected" result was a BC-warm-started, KL-anchored fine-tune (`ppo-pilot-rejected.json`), not from-scratch RL. The 2.98M-step pure-PPO failure has no artifact and predates the current fingerprint (`model-card.md:43`).
- From-scratch PPO made **no measurable progress** on Level 1 in my budget: 0/60 training episodes, 0/20 held-out. Reverse-curriculum lesson 1 was learned in about 10k steps. Lesson 2 was not (section 4).
- The biggest practical blocker is throughput. The env runs about 180 decisions/s on one core here (148/worker in `benchmarks/system/headless-throughput.json`). A from-scratch demo needs millions of steps, which takes hours rather than minutes.
- The reward pays almost nothing for stealth. The trace penalty totals −0.38 to −0.84 per episode, against +20 for extraction and +8–12 for data. The shipped agent hits lockdown (max trace ≥ 99.9) in 78% of Level 3 and 84% of Level 6 final-test episodes and still escapes.
- Baselines are far apart (random 0%, return −8.7; teacher and neural 100%, about +28) with nothing in between: no RL baseline, no human data, no "noop" floor. Levels 1 and 2 are statistically identical for every competent policy.

## 2. Weaknesses, ranked by impact

1. **No RL result behind the "RL benchmark" framing.** BC+DAgger from an observation-only expert is the entire learning story (`wiki/training.md:31-47`). A viewer cannot tell what reinforcement learning contributes.
2. **The env is too slow for from-scratch RL.** Measured here: 182 decisions/s single-process on Level 1 and 135 on Level 3, falling to about 110 per run with 4 workers under contention. Per-step Python loops dominate: rays are 24×40 samples (`env.py:567-594`), the local grid is 225 cells (`env.py:396-418`), and there is a BFS per new goal. At 150 decisions/s/core, 10M steps is about 18 core-hours.
3. **The reward does not encode the game's fantasy (stealth).** The trace penalty is `-0.006·Δtrace` (`env.py:148`), so even a fully exposed run costs only about −3. The exploration bonus (+2.6 to +6.3 per episode, `env.py:147`) is larger than the trace penalty and is not potential-based. Measured component means from the 8M final-test CSV: trace −0.73 vs exploration +3.93 on Level 3, and trace −0.84 vs exploration +6.29 on Level 6. The degenerate "tank trace, sprint, extract" strategy is optimal under this reward, and the documented saturated-trace behaviour (`training.md:107-109`) is the result.
4. **The `max_trace` stealth metric is polluted by the trace floor.** Completing hacks forces `trace = floor + 4`, and the floor reaches 56 at quota (`simulation.py:919-920`). On Level 1, with zero security, the teacher's median max trace is **59.9**. A perfect ghost cannot score below 60, so this metric cannot measure stealth.
5. **The difficulty ladder has a flat step and a cliff.** Level 2's cameras never matter: teacher and neural are both at 100%, max trace never reaches 99.9, and returns are 28.2 vs 28.8 for Levels 1 and 2. Level 3 adds 3 guards and shared alerts all at once, and damage appears in 55% of neural Level 3 episodes. There is no intermediate rung that an RL curve could visibly climb.
6. **Navigation is handed out, so "emergent" behaviour is limited to evasion.** The objective vector contains an oracle next-waypoint through unexplored space. That is fine for a game HUD, but it leaves memory and exploration nearly unused, and it means a viewer sees arrow-following.
7. **The sparse-reward horizon is long.** A random agent on Level 1 never succeeds (0/20), collects 0.2 data per episode, and always times out at 1,150 decisions. Learning depends entirely on dense shaping. Progress shaping is only about 0.009 per tile (`0.35·32/diag`, with diag 1246 px on Level 1), smaller than the exploration bonus and comparable to the −0.002/step time penalty. That gradient is weak toward the objective.
8. **The evaluation protocol is single-shot.** The final-test ledger is consumed one-way, there is no training-seed variance, and validation window 7100 was reused three times (`training.md:115-118`). There is no reusable public leaderboard split.

## 3. Improvements, ranked by value/effort (all new opt-in files; frozen modules untouched)

| # | Add | Why | Effort |
|---|---|---|---|
| 1 | `src/ghostline/rl/fastobs.py` + `GhostlineFast-v0` wrapper | Vectorised numpy for rays and local grid (one precomputed wall raster, `np.take` sampling), and caching of BFS maps per level. Target ≥1k decisions/s/core. Check bit-identity against `env._observation()` in tests so the fingerprint is unaffected. This unlocks everything below. | M |
| 2 | `src/ghostline/rl/wrappers.py`: `StealthReward`, `SparseReward`, `FlatObs`, `CurriculumReset` | Opt-in reward variants. `StealthReward` penalises **time seen** (`camera.detected or _seen_by_guard`) and trace above the floor, adds a lockdown penalty (−5), and swaps the exploration bonus for a potential-based one. `SparseReward` is extraction plus failure only, for ablations. Report all variants on one table so reward hacking is visible. | S |
| 3 | `scripts/train_ppo_scratch.py` (single-file CleanRL style, masked logits, flat MLP or small CNN over the 8×15×15 grid) | A one-command quick-start with TensorBoard and CSV curves. My 170-line version (`/tmp/reviews/learn/ppo_min.py`) is a starting point. | S |
| 4 | `src/ghostline/rl/ladder.py`: an 8–10 rung climbable curriculum | Build on the existing reverse lessons (`env.py:281-322`, `lesson_tiers` at `env.py:102`). Lesson 1, then terminal 1 room away, then the full Level 1, then Level 2 with a **single static camera on the route**, then 1 slow guard with no alert sharing, then Level 3, and so on. Promote at 80% rolling success. The resulting "rung vs steps" plot is the demo's hero curve. | M |
| 5 | `benchmarks/rl/leaderboard.md` + `scripts/eval_leaderboard.py` | Public dev seeds (fixed 200/level from the validation range, e.g. offsets 9000+), with the final ledger kept for releases. Metrics: success, Wilson CI, **time-seen seconds**, trace-above-floor, lockdowns, damage, path efficiency. Ask for ≥3 training seeds with IQM (rliable-style). Required rows: noop, random, teacher, BC+DAgger, PPO-scratch, PPO+curriculum, and human once collected. | S |
| 6 | `scripts/record_comparison.py` | A side-by-side video on the same seed: random / PPO at 0, 25, 50 and 100% of training / teacher / human. Overlay guard cones and a "seen" timer. Pair it with the existing browser inspector for value and attention traces. | M |
| 7 | `GhostlineNoOracle-v0` wrapper (zero `objective[4:6]` and `[3]`, mask unexplored tiles in BFS) | A harder research track where memory (the GRU) and exploration (RND, already in `rnd.py`) actually matter. Keep the default for the game. | S |
| 8 | Stealth-variant ablation of the shipped policy | Re-score existing episodes under `StealthReward` to quantify the "tanking" gap. Use it as a target for RL fine-tuning, where RL can plausibly *beat* the imitation teacher on a stealth metric. That gives the most honest RL win available. | S |

The demo story I would build is: "imitation gets you to escape; RL teaches you to *not be seen*." Concretely, run PPO with `StealthReward` from the BC checkpoint (the trainer already supports an anchor KL, `torchrl_train.py:766-768`). The metric is time-seen and lockdown rate at an equal or lower success cost, evaluated on the dev leaderboard across 3 seeds. Alongside it, show a from-scratch PPO climbing the ladder on Levels 1–3 to establish that the env is genuinely learnable.

## Risks
- **Reward hacking:** exploration farming before objectives, and data over-collection (data reward is uncapped per episode). Tanking trace is already the observed optimum.
- **Degenerate play:** permanent dash where there is no detection penalty (the teacher dashes on Levels 1–2 by rule, `policies.py:116`). Greedy policies can collapse: my agent's argmax eval collected 0 data while its sampled training rollouts collected 0.66.
- **Seed overfitting:** the generator is procedural with 1M training seeds, so this risk is low. Selection-set reuse is the real leak.
- **The oracle waypoint makes results look better than the agent's competence;** state this in any RL claim.

## 4. PPO run results (measured)
Setup: my own masked PPO (CleanRL-style), MLP 256-256 tanh over the concatenated observation (2,163 features plus a 36-dim mask), γ=0.995, λ=0.95, clip 0.2, 4 epochs, 4 minibatches, entropy 0.01, lr 3e-4. 4 async envs × 128 steps, Level 1, training seeds from the env RNG. Held-out eval was greedy on `validation_seed(1, 7000..7019)`. The CPU was shared with other jobs (load average about 18 on 4 cores), so throughput was about 110 steps/s per run.

**Run A: full L1, shipped reward, 660 s, 71,680 steps**

| steps | eps | succ (last 50) | data | return |
|---:|---:|---:|---:|---:|
| 10k | 8 | 0.00 | 0.00 | −9.02 |
| 30k | 24 | 0.00 | 0.08 | −8.7 |
| 46k | 40 | 0.00 | 0.35 | −8.28 |
| 72k | 60 | 0.00 | 0.66 | −7.64 |

Held-out: **0/20 success, mean data 0.0**. An aborted earlier run (36k steps, 256-step rollouts) was also flat at 0%, return −7.1 to −7.9.

**Run B: reverse curriculum (lesson 1, then 2, then full L1), 660 s, 69,120 steps**

| steps | lesson | succ (last 50) | len | return |
|---:|---|---:|---:|---:|
| 7.7k | 1 | 0.44 | 288 | +5.3 |
| 10.2k | 1 | 0.61 | 220 | +10.0 |
| 10.8k | promoted to 2 (rolling 20 ≥ 0.8) | | | |
| 35.8k | 2 | 0.28 | 530 | +0.4 |
| 69.1k | 2 | 0.00 | 750 | −7.4 |

Held-out full L1: **0/20**. For calibration, random success is 23% on lesson 1 (n=30) and 0% on lesson 2 (n=15). Lesson 1 therefore shows real but modest learning (from 23% to over 80%). The lesson 1 to lesson 2 jump is a cliff: the terminal is near, but extraction stays at the far relay with a 75 s limit.

**Baselines** (`/tmp/reviews/learn/base_*.json`, n=20, Level 1 validation seeds):
- Random: 0% success, return −8.7, 1,150 steps, data 0.2.
- Teacher: 100% success, return +28.2, 159 steps, max trace 59.9.
- Teacher on Level 2: 100%, return +28.8.
- Neural on the 8M final test: 99.8%, return +27.9.

**Verdict:** at under 100k steps, from-scratch PPO does not solve Level 1 and only learns the easiest reverse lesson. This does not prove the task is unlearnable; the budget was 1–2 orders of magnitude short. It does show that a convincing from-scratch demo needs (i) much faster stepping and (ii) a smoother ladder. Scripts and logs are in `/tmp/reviews/learn/` (`ppo_min.py`, `run_*.log`, `run_*.json`, `rand_lesson.py`, `baselines.py`).
