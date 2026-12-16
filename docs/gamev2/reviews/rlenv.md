# Ghostline as an RL environment: review

Reviewer focus: RL environment quality. All numbers were measured in this sandbox (4 vCPU, Python 3.13, gymnasium 1.3.0). Scripts are in `/tmp/reviews/rlenv/`, and the raw output is in `measure.json`. No repo file was edited.

## 1. Summary

1. **The API is clean.** `check_env` passes with no warnings (the render check adds only a human-mode warning), replays are bit-identical, observations stayed in bounds in all ~8k random steps, the mask is exposed in the obs, in `info`, and as `action_masks()`, and the env pickles to 45 KB.
2. **It is too slow for from-scratch RL.** Single-process speed is 130–190 steps/s, reset takes 20–70 ms, and observation building takes 65–85% of each step. Sync×8 manages 242 sps and Async×8 188 sps on 4 cores.
3. **It is less partially observable than the docs say.** `player_can_track_security` always returns `True` (`simulation.py:402-414`), so every guard, camera and drone is in the obs, through walls. Every terminal also gets a full-map BFS distance and waypoint, explored or not (`env.py:382-405`, `596-655`). The sound-estimate and memory code paths (`env.py:428-446`) never run.
4. **Little headroom on success.** A hand-coded, observation-only teacher (`policies.py:45`) succeeds 100/100/100/100/100/80% on L1–L6. The real difficulty is in efficiency and stealth, and the reward barely prices stealth.
5. **Timeouts are reported as truncations.** A timeout reports `truncated=True` with a −6 penalty, though the clock is in the observation. Third-party PPO will bootstrap through a game-over, while the repo's own trainer quietly treats it as terminal.

## 2. Weaknesses ranked by impact

1. **Throughput (blocks the RL demo).** Each step costs 5–7 ms. Building the observation takes 2.5–3.8 ms per decision, against 0.5–2.0 ms for the simulation (6 ticks). Profiling L6 puts `_rays` at 27% of the step: a Python loop of 24 rays × 40 marches plus an entity loop (`env.py:568-594`). `_local_grid` is a further 11.5%: 225 Python iterations with set lookups (`env.py:352-380`). At 150 sps, 10M frames take about 18 core-hours, which is why the only RL attempt ran 153,600 steps (`benchmarks/neural/ppo-pilot-rejected.json`). The released model is BC plus DAgger, so RL on this environment has never been shown from scratch.
2. **Observability claims and the benchmark's difficulty.** Security tracking is global (the transponder rationale is at `simulation.py:402`). Targets list all terminals at spawn: on L6 seed 123, all 5 targets are masked in while none of them is explored. The objective vector is a BFS "GPS" (`env.py:259-279`). In practice this is a fully observed MDP apart from the visited-tiles map, so the 384-unit GRU is mostly unnecessary. Memory, which is the research-interesting axis, is not tested.
3. **Termination semantics.** `contract_expired` sets `sim.truncated` (`simulation.py:289-292`), and the env still adds `failure=-6` (`env.py:153-154`). `remaining_seconds` is `ego[13]`, so a timeout is an MDP terminal. SB3, CleanRL and RLlib all bootstrap `V(s_T)` on truncation, which gives inconsistent targets. The in-repo trainer avoids this only because it uses `done = term | trunc` (`torchrl_train.py:519`).
4. **The reward is misaligned with "stealth".** Trace costs −0.006 per point gained (`env.py:148`), about −0.8 per episode in total, against +20 for extraction. The training wiki itself reports a median max trace of 100 on L3/L4/L6. On scale:
   - Progress shaping per decision is about 0.35 × 12.6 px / 2000 px ≈ +0.002, which is the same size as the time penalty (−0.002).
   - The non-potential exploration bonus (+2.6 to +6.2 per episode) is the dominant dense signal.
   - The shaping is hard-coded to γ=0.995 (`env.py:33-51`), and Φ(terminal) is not zeroed, so the policy-invariance guarantee only holds for that γ.
5. **No generalization protocol for agents.** Training resets sample uniformly from 1M seeds (`env.py:109`), with no Procgen-style `num_levels`, so there is no train/test gap to measure. The seed namespaces (`seeds.py`) and the one-way ledger are excellent for evaluation, but they are not exposed through the env API.
6. **Vector ergonomics.**
   - Unseeded instances all start on seed 0 (`env.py:106-107`; two `gym.make` resets returned seeds 0 and 0), so a `make_vec(...).reset()` gives N identical first episodes.
   - The curriculum object is copied into each async worker, so a promotion requires tearing down and rebuilding the vector env (`torchrl_train.py:663-666`).
   - `options["tier"]` persists across later unseeded resets.
   - No `max_episode_steps` is set in the spec (`__init__.py:49-50`).
7. **Newcomer friction.**
   - Core dependencies are exact pins (`gymnasium==1.3.0`, `numpy==2.5.1`; `pyproject.toml:26-30`), which clash with SB3 and other env stacks.
   - There is no 20-line PPO example, no flat or image observation wrapper, and `local_grid` is float [0,1], so SB3 will not treat it as an image.
   - `render_mode="human"` returns a bool, which triggers a Gymnasium warning (`env.py:175-183`).
   - `torchrl_train.py` does not use TorchRL.
8. **Minor.** Entity deltas saturate at ±390 px, so far entities lose their direction (`env.py:553-555`). Entity slots reorder by priority and distance every step. On L6 up to 11 of the 12 `MAX_ENTITIES` slots are used, leaving one to spare. `ego[14]` tells the agent the tier.

## 3. Improvements ranked by value/effort (all new modules; frozen six untouched)

| # | Value/effort | Addition |
|---|---|---|
| 1 | High/Low | **`ghostline/rl/fast.py`: `FastGhostlineEnv(PublishedGhostlineEnvV1)`.** Overrides only `_rays`, `_local_grid` and `_entities` with NumPy-vectorized versions. Rays: precompute the 24×40 offset table and index `grid`, `explored` and a blocked-tile bool array in one gather; take the first hit with `argmax`. Local grid: one padded slice from cached `wall`, `door` and `blocked` arrays. Register as `GhostlineFast-v1`. Add `tests/rl/test_fast_parity.py`, asserting `np.array_equal` on every key over 10k random and teacher steps on all six tiers. Expected gain is about 2–3× (obs is 65–85% of the step). |
| 2 | High/Low | **`ghostline/rl/wrappers.py`.** `TimeoutAsTermination(env)` maps `fail_reason=="contract_expired"` to `terminated=True`. `RewardWeights(env, weights: dict[str,float], bonus: Callable[[GhostlineSimulation, dict], float] \| None=None)` recomputes reward from per-step diffs of the cumulative `env.unwrapped.reward_components`. `FlattenGhostline(env)` produces a Box of 2,163 floats. `GridImage(env)` produces uint8 HWC for CNN policies. `SeedSpreadOnFirstReset` fixes the "all seed 0" start. |
| 3 | High/Med | **`ghostline/rl/variants.py`: benchmark suite ids.** All subclass the published env, and none changes the simulation. `GhostlineFog-v0` is a true POMDP: entities appear only if `sim.player_can_see(pos)` (`simulation.py:392`), otherwise through the existing aged `_memory_percept` path. Targets are masked until explored, and the objective falls back to Euclidean distance on known tiles. `GhostlineNoGPS-v0` zeroes the waypoint and path features. `GhostlineStealth-v0` adds −2 per detection, −0.03 per trace point and a +5 ghost bonus if `max_trace<25`. `GhostlineSparse-v0` gives +1 on success only. Each id declares `reward_spec` and `obs_spec` in `env.spec.kwargs`. |
| 4 | High/Med | **`ghostline/rl/protocol.py`: Procgen-style splits.** `make_env(level: int\|"mixed", split: Literal["train","val","test"]="train", num_levels: int = 0, start_level: int = 0, variant="v1", fast=True) -> gym.Env` draws from the `seeds.py` namespaces, so `num_levels=200` gives a finite training set. `evaluate(policy_fn, level, split="val", episodes=100) -> BenchmarkResult` reports success with a Wilson CI, return, steps, path efficiency, max trace and a normalized score (random=0, teacher=1). The test split routes through the existing ledger. |
| 5 | Med/Low | **`examples/ppo_maskable_sb3.py` (about 20 lines) and `examples/cleanrl_ppo_lstm.py`.** Uses `sb3_contrib.MaskablePPO("MultiInputPolicy", make_env(1, fast=True))`, since `action_masks()` already exists. Add a `[rl]` extra with ranged pins. |
| 6 | Med/Med | **`ghostline/rl/vector.py`.** `make_vec(num_envs, *, level, variant, seed: int, async_=True)` uses `AutoresetMode.SAME_STEP` (as `torchrl_train.py:115-121` already does) and seeds each rank deterministically. `set_curriculum(vec, tiers: np.ndarray)` goes through `vec.call`, with no rebuild. |
| 7 | Med/Med | **`ghostline/rl/curriculum_plr.py`.** Prioritized Level Replay over (tier, seed, lesson) scored by value loss. It reuses the existing `options={"tier","training_lesson"}`, a strong RL-demo story. |
| 8 | Med/High | **Publish a from-scratch PPO baseline curve on L1–L2 and lessons 1–3 with the fast env.** Without it, "RL benchmark" means an imitation result. |

## 4. Metrics (measured)

**Environment checks**

| Check | Result |
|---|---|
| `check_env` (no render / with render) | PASS / PASS, with one warning: human render returns bool |
| Determinism (same seed and actions, L6, 300 steps) | identical |
| Observation size | 2,163 values: ego 24, objective 8, local_grid 1,800, targets 50 + mask 5, entities 156 + mask 12, rays 72, action_mask 36 |
| Observation bounds violations | 0 in all random steps |
| Pickle | 45 KB |
| `rgb_array` render | 360×640×3 uint8; 492 ms first frame, then 14.7 ms per frame (headless with `SDL_VIDEODRIVER=dummy`) |

**Speed and returns per tier** (random = masked uniform; teacher and fair = 10 episodes each)

| Tier | sps (random) | Reset (ms) | Random return / length | Fair scripted: success / return | Obs teacher: success / return / length |
|---|---:|---:|---|---|---|
| 1 | 191 | 25 | −7.6 / 1150 (timeout) | 100% / +28.0 | 100% / +28.2 / 128 |
| 2 | 190 | 21 | −9.6 / 1350 (timeout) | 60% / +13.9 | 100% / +28.5 / 123 |
| 3 | 145 | 48 | −19.9 / 177 (killed) | 0% / −15.9 | 100% / +30.3 / 299 |
| 4 | 130 | 71 | (no episode finished in 12 s) | 0% / −15.2 | 100% / +32.1 / 256 |
| 5 | 138 | 68 | −19.7 / 181 | 0% / −12.7 | 100% / +32.0 / 267 |
| 6 | 137 | 58 | −21.2 / 613 | 0% / −15.6 | 80% / +26.3 / 321 |

**Other measurements**

- Steps/s for the scripted policies:
  - teacher: 70–215
  - fair scripted: 74–197
- Vectorized throughput on 4 vCPU (8 envs): Sync 242 sps, Async 188 sps. The repo's own figure is 3,194 sps across 22 workers on a 24-thread machine (`benchmarks/system/headless-throughput.json`).
- Time per decision, simulation vs observation:
  - L1: 0.58 vs 2.97 ms
  - L4: 1.95 vs 3.81 ms
- Teacher reward breakdown on L6: extraction 16.0, data 12.0, exploration 6.2, damage −4.2, trace −0.8, progress −0.3, time −0.6.
- A naive 8-line policy that follows the waypoint arrow from `objective[4:6]` scored 0/10 on L1, L2, L3 and L6 because it gets stuck on geometry. Collision-aware movement is part of the real challenge.
