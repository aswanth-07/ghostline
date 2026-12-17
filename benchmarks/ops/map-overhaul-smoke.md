# Randomized Operations: frozen transfer smoke test

Mechanics snapshot: `a0eb9310e5238dd4cd1f0d71d1ee5478586e6622`.
Ops source fingerprint:
`fd13d1bbc922bff1d6bc6bde59fcdfbf5a5904cb8477a3f20f63a6ad9dd9ec08`.
The Classic fingerprint remains
`521c449a8bd9a540977a918f5b094dd3aeff44cc579a55f75e22a74bab20e129`.

The **frozen Classic ONNX** policy completed two fresh validation maps each
on tiers 1, 3 and 6. The 480-decision cap was not reached in any run. Clean
means an extraction with no detections and no damage.

| Tier | Extracted | Clean | Decisions (two runs) |
| --- | ---: | ---: | --- |
| 1 | 2/2 | 2/2 | 187, 219 |
| 3 | 2/2 | 0/2 | 155, 201 |
| 6 | 2/2 | 0/2 | 210, 340 |

[Per-episode receipt](map-overhaul-smoke.json). Runtime: Python 3.12.16,
Gymnasium 1.3.0, NumPy 2.5.1, ONNX Runtime CPU 1.27.0. This is a
compatibility smoke test, not a balanced map-performance estimate or
evidence that a new model is better. No candidate weights were trained,
promoted or added to the game, and no confirmation/final-test seeds were
opened.

Reproduce with locked runtime dependencies from the repository root:

```bash
python -m ghostline.ops_benchmark --baseline models/ghostline-policy.onnx \
  --tiers 1 3 6 --offset 2500 --episodes 2 --workers 2 --decision-cap 480 \
  --output runs/ops-map-overhaul-smoke.json
python -m pytest -q tests/test_ops_fingerprint.py tests/test_ops_rl.py
```

[Archived pre-randomization results](README.md) are stamped with their older
fingerprint and cannot verify new maps or the new encounter director.
