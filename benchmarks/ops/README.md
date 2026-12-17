# Archived Ghostline Ops pilot evidence

**Scope:** The LOS pilot and longer high-tier run below apply only to the
pre-randomization maps (source fingerprint
`bc10ee4a9f1137cdc435bb803627878fc36a44b707148e48e27751664c1ee4c2`).
Neither is a benchmark for redesigned maps or encounters. Evidence is kept
byte-identical in the linked receipts, and prior Ops checkpoints are rejected
by the new source-contract check even though the tensors have the same shapes.
The frozen Classic fingerprint and its published benchmark are unchanged.
See the separate [map-overhaul smoke test](map-overhaul-smoke.md) for a small
headless compatibility probe on the new rules.

To reproduce these archived results, check out the pre-randomization snapshot
`bc108f6cf8fea9eb4f5a105b556c09f193a0dea1` before running the recipe below.

These are **validation-only**, not the published v1 audit. The two modes use
different maps and sensors. Current Ops dynamic security observations require
unobstructed player sight, within range. Early with-transponder ablations used
a different source fingerprint and are not part of this report.

## Held-out pilot

An anchored recurrent-head update from the frozen classic policy processed
2,304 Ops decisions across tiers 3, 4, and 6. The encoders and GRU were frozen;
actor/critic heads were updated with PPO and a 0.03 observation-only teacher
loss. PPO used 16 accepted epochs. The original 3,000-episode benchmark
remains v1 evidence and is not reinterpreted as Ops.

[Validation receipt](los-pilot-validation.json). Four independent held-out
maps per listed tier, same tiers/seeds/rules/PyTorch backend per arm. No
episode was capped. A clean extraction means success with no detection and
no damage.

| Tier | Frozen → adapted extractions | Frozen → adapted clean | Median max trace |
| --- | ---: | ---: | ---: |
| 3 | 4/4 → 4/4 | 1/4 → 1/4 | 67.54 → 67.39 |
| 4 | 4/4 → 4/4 | 1/4 → 1/4 | 59.91 → 59.91 |
| 6 | 4/4 → 4/4 | 0/4 → 0/4 | 61.69 → 61.46 |

There were zero discordant success pairs and zero discordant clean pairs.
Mean damage was unchanged at each tier. Per-tier Wilson 95% success
intervals for 4/4 are 51.0% to 100%, so these results are not release
evidence. **The candidate was not promoted.** No confirmation or final-test
slice was opened, and the live game was not wired to the pilot weights.

## Engineering checks

- [Observation profile](observation-profile.json): 288 alternating
  same-state comparisons across tiers 1, 3 and 6, with exact equality between
  the vectorized and scalar observation kernels. The median for local grid +
  rays fell from 7.30–10.82 ms to 0.55–0.80 ms (13.1–13.6×). This is
  kernel timing, not environment throughput or game FPS.
- [CPU ONNX parity](los-pilot-onnx-parity.json): 0 argmax disagreements in
  1,000 recurrent transitions spanning six tiers, with maximum absolute logit
  difference 2.67e-5. CPU ONNX Runtime median 1.15 ms in this run. It does not
  verify browser/WASM parity or improvement in game outcomes.

Run `python scripts/profile_ops_observation.py` for a fresh profile. See
[the Ops learning guide](../../wiki/ops-learning.md) for the training, paired
validation and ONNX export entry points.

## Longer high-tier validation

The strongest clean-extraction hypothesis was tested separately: 16,384
LOS decisions on tiers 5/6, 64 accepted epochs, with extraction still the
primary reward and small training-only trace and detection penalties. Run
time was 173 seconds on the CPU execution host. The training offsets differ
from the first pilot; validation offsets 600–605 were not used in that pilot.
See [training receipt](los-extended-training.json),
[pre-scoring selection plan](selection-plan.md), and the
[paired validation receipt](los-extended-validation.json).

| Tier | Frozen → adapted extractions | Frozen → adapted clean | Median max trace |
| --- | ---: | ---: | ---: |
| 5 | 6/6 → 6/6 | 2/6 → 1/6 | 59.91 → 59.91 |
| 6 | 6/6 → 6/6 | 1/6 → 1/6 | 76.49 → 59.91 |

There was a single frozen-only clean extraction, no candidate-only clean
extractions, and zero paired success discordance or damage. The lower
tier-6 trace on this small slice did not deliver a cleaner win. The
pre-scoring promotion gate failed, so this checkpoint was also **not
promoted**; no confirmation/final slice was opened. Keep frozen transfer as
the headless research reference, not as a claim of a new Ops champion.

Reproducible held-out recipe (launch from the repo root):

```bash
OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1 python -m ghostline.ops_train \
  --tiers 5 6 5 6 --rollout 128 --updates 32 --max-transitions 16384 \
  --train-offset 2048 --teacher-weight 0.03 --stealth-weight 0.015 \
  --detection-weight 0.25 --output runs/ops-los-extended
python -m ghostline.ops_benchmark --baseline models/ghostline-policy.pt \
  --candidate runs/ops-los-extended/ops-ppo-candidate.pt --tiers 5 6 \
  --offset 600 --episodes 6 --workers 2 --output runs/ops-los-extended/validation.json
```
