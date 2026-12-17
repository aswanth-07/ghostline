# Ghostline Ops learning lab

`GhostlineOps-v0` is opt-in and uses the headless Ops rules, not the
published `GhostlineEnv-v1` benchmark or the live browser Tactical vault
heist. Ops retains the observation layout and 36 legal-action slots, not the
old episode distribution. Existing weights are a zero-shot transfer baseline,
not an Ops release model. Neither its checkpoint nor any published benchmark
ledger is overwritten by these commands.

The current procedural map/encounter wave is a new source contract.
[The previous LOS results](../benchmarks/ops/README.md) are archived under their
old fingerprint and cannot clear a policy for the new maps. The trainer,
benchmark and exporter all bind artifacts to the latest environment
fingerprint; previous Ops weights and cached transfer rows are rejected on a
mismatch. The Classic policy remains available as an explicitly frozen
zero-shot baseline, not as a promoted current Ops policy. See the
[map-overhaul compatibility smoke test](../benchmarks/ops/map-overhaul-smoke.md).

Ops exposes current guard, camera and drone data only when the actor is
within player vision range and unobstructed. The entity rows, grid and ray
danger all use this same set. There are no audible or stale-location tensor
fallbacks in this version. The observation also includes inherited structured
facility geometry and objective guidance; this is not a pixel-only benchmark.

Early development ablations used through-wall transponder data. Their
fingerprint and sensor distribution differ; do not load those artifacts into
this version or compare their raw success counts as if the inputs matched.

## Train, compare, then verify

From the repo root in an environment installed with the locked runtime,
`[train]` and `[build]` extras:

```bash
python -m ghostline.ops_train --tiers 3 6 --updates 16 --rollout 128 \
  --output runs/ops-ppo
python -m ghostline.ops_benchmark --baseline models/ghostline-policy.pt \
  --candidate runs/ops-ppo/ops-ppo-candidate.pt --tiers 1 2 3 4 5 6 \
  --split validation --episodes 10 --workers 2 --output runs/ops-ppo-validation.json
python -m ghostline.ops_export runs/ops-ppo/ops-ppo-candidate.pt \
  runs/ops-ppo/ops-ppo-candidate.onnx --samples 1000
```

The trainer keeps the spatial and entity encoders and GRU frozen and updates
the downstream policy/value heads. This preserves the recurrent architecture
and reuses rollout latents in PPO epochs. A KL cap against the initial and
rollout policies rolls back overshooting epochs. Every episode reset starts a
fresh GRU state. `--teacher-weight 0.03` is an optional contrasting pilot: the
existing observation-only teacher labels the learner's visited observations
without changing the learner's executed action. It is not a privileged oracle.
Optionally, `--stealth-weight 0.025` adds a bounded training-only cost for
staying above 60 trace, derived only from public telemetry. It does not change
the environment reward reported by benchmarks. The reported training
rollouts are not evidence of held-out performance.

The benchmark runs complete, matched-seed episodes and reports pairing,
success rates with Wilson intervals, damage/trace, and action-sequence hashes.
Use `--include-classic` to quantify a same-numeric-seed rules change; those are
not identical maps. `--decision-cap` is only for integration smoke checks;
censored episodes are explicitly excluded from success rates. The PyTorch and
ONNX Runtime baseline options let you either match the candidate's runtime or
test the actual published graph. Never interpret cross-runtime latency as a
difference in strategy.

| Seed namespace | Purpose |
| --- | --- |
| 12M | Training |
| 13M | Checkpoint selection and exploratory comparisons |
| 14M | PyTorch/ORT export parity only |
| 15M | Confirmation of the one selected candidate |
| 16M | Reserved; no final audit is opened by these scripts |

Tier ranges are separated by 100,000 within each namespace. A candidate must
carry the exact Ops source fingerprint to be loaded into Ops benchmark/export
tools. The publish gates are stronger than a parity check: compare clean
extraction, survival and success per tier, then hold out a substantial unseen
confirmation slice, review human-vs-agent information equivalence, and test
the actual browser ORT/WASM integration. The CPU parity tool does not certify
the browser. Don't replace the live model from an exploratory pilot.
