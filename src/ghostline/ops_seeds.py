"""Reserved campaign seeds; never reused by another campaign phase.

The release audit only opened slices through 8M (8.6M including tier stride).
Ops uses disjoint, bounded ranges; this module cannot open a final audit.
"""
from __future__ import annotations

from operator import index

OPS_TIER_STRIDE = 100_000
OPS_TRAIN_SEED_START = 12_000_000
OPS_VALIDATION_SEED_START = 13_000_000
OPS_PARITY_SEED_START = 14_000_000
OPS_CONFIRMATION_SEED_START = 15_000_000
OPS_RESERVED_FINAL_SEED_START = 16_000_000
OPS_SEED_STARTS = {
    "train": OPS_TRAIN_SEED_START,
    "validation": OPS_VALIDATION_SEED_START,
    "parity": OPS_PARITY_SEED_START,
    "confirmation": OPS_CONFIRMATION_SEED_START,
}


def ops_seed(split: str, tier: int, episode_index: int) -> int:
    """Map one bounded split/tier/index to a reproducible unsigned seed."""
    if split not in OPS_SEED_STARTS:
        raise ValueError("Ops split must be train, validation, parity or confirmation")
    tier, episode_index = index(tier), index(episode_index)
    if tier not in range(1, 7):
        raise ValueError("Ops tier must lie in 1..6")
    if not 0 <= episode_index < OPS_TIER_STRIDE:
        raise ValueError("Ops episode index is outside its tier's seed reservation")
    return OPS_SEED_STARTS[split] + (tier - 1) * OPS_TIER_STRIDE + episode_index
