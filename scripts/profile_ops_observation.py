#!/usr/bin/env python3
"""Compare Ops observation kernels against the scalar reference on paired states."""
from __future__ import annotations

from contextlib import closing
import json
from statistics import median
from time import perf_counter

import numpy as np

from ghostline.env import GhostlineEnv
from ghostline.ops_env import GhostlineOpsEnv, ops_environment_fingerprint
from ghostline.ops_seeds import ops_seed


def main() -> None:
    report = {}
    for tier in (1, 3, 6):
        vector_ms, scalar_ms = [], []
        with closing(GhostlineOpsEnv(tier=tier)) as env:
            for sample in (0, 1):
                obs, _ = env.reset(seed=ops_seed("parity", tier, sample))
                for step in range(48):
                    visible = env._perceived_entity_positions(env._security_percepts())
                    results = []
                    for implementation in ((0, 1) if step % 2 else (1, 0)):
                        start = perf_counter()
                        if implementation == 0:
                            result = env._local_grid(visible), env._rays(visible)
                        else:
                            result = GhostlineEnv._local_grid(env, visible), GhostlineEnv._rays(env, visible)
                        elapsed = 1000 * (perf_counter() - start)
                        (vector_ms if implementation == 0 else scalar_ms).append(elapsed)
                        results.append(result)
                    for first, second in zip(*results):
                        np.testing.assert_array_equal(first, second)
                    legal = np.flatnonzero(obs["action_mask"])
                    obs, _, terminated, truncated, _ = env.step(int(legal[step % len(legal)]))
                    if terminated or truncated:
                        break
        report[str(tier)] = {
            "paired_states": len(vector_ms),
            "vector_median_ms": median(vector_ms),
            "scalar_median_ms": median(scalar_ms),
            "ratio_of_medians": median(scalar_ms) / median(vector_ms),
        }
    print(json.dumps({
        "ops_fingerprint": ops_environment_fingerprint(),
        "scope": "local grid + rays only, alternating implementation order",
        "tiers": report,
    }, indent=2))


if __name__ == "__main__":
    main()
