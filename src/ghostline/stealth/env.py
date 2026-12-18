"""Gymnasium environments built on the frozen Ghostline contract.

Two new environment IDs, both opt-in:

``GhostlineFast-v1``
    The released game, reward and observations, bit for bit, built 1.6-2.6x
    faster.  Use it anywhere ``GhostlineEnv-v1`` is used for training.

``GhostlineStealth-v0``
    The stealth ruleset (:mod:`ghostline.stealth.rules`), a reward that pays
    for not being seen, time-outs reported as terminal, and Procgen-style seed
    control.  Observation and action spaces match ``GhostlineEnv-v1``, so the
    existing model, imitation and PPO code run on it unchanged.

``GhostlineEnv-v1`` itself, its fingerprint and the published model are not
touched by anything here.
"""

from __future__ import annotations

from typing import Any

import numpy as np

from ghostline.config import TIERS
from ghostline.env import GhostlineEnv
from ghostline.seeds import TRAINING_SEED_END, TRAINING_SEED_START
from ghostline.stealth.fastobs import FastObservationMixin
from ghostline.stealth.rules import RulesSpec, StealthSimulation

FAST_ENVIRONMENT_ID = "GhostlineFast-v1"
STEALTH_ENVIRONMENT_ID = "GhostlineStealth-v0"

# Held-out seeds for the stealth environment.  They sit above every v1
# namespace (training 0..999,999, validation 1,000,000.., final test
# 2,000,000..) so stealth evaluation never consumes the v1 final-test ledger.
STEALTH_TEST_SEED_START = 3_000_000
STEALTH_TEST_SEEDS_PER_LEVEL = 100_000

# Public development seeds for tuning and quick benchmarks (disjoint from both
# the training namespace and the held-out stealth test seeds).
STEALTH_DEV_SEED_START = 3_900_000
STEALTH_DEV_SEEDS_PER_LEVEL = 10_000

REWARD_MODES = ("stealth", "classic", "sparse")
SPARSE_COMPONENTS = ("extraction", "data", "damage", "failure")

# Stealth reward terms, per 0.1 s decision.  Calibrated so that an episode with
# ten seconds in view and one lockdown costs about as much as the extraction
# bonus is worth, while the released terms keep their meaning.
SEEN_PENALTY_PER_DECISION = -0.03
DETECTION_PENALTY = -1.0
LOCKDOWN_PENALTY = -4.0
EXTRA_TRACE_PENALTY_PER_POINT = -0.014


def stealth_test_seed(level: int, episode: int) -> int:
    """Held-out seed ``episode`` for ``level`` in the stealth benchmark."""

    if level not in TIERS:
        raise ValueError("level must lie in 1..6")
    if not 0 <= episode < STEALTH_TEST_SEEDS_PER_LEVEL:
        raise ValueError(f"episode must lie in 0..{STEALTH_TEST_SEEDS_PER_LEVEL - 1}")
    return STEALTH_TEST_SEED_START + (level - 1) * STEALTH_TEST_SEEDS_PER_LEVEL + episode


def stealth_dev_seed(level: int, episode: int) -> int:
    """Public development seed ``episode`` for ``level`` (safe to tune on)."""

    if level not in TIERS:
        raise ValueError("level must lie in 1..6")
    if not 0 <= episode < STEALTH_DEV_SEEDS_PER_LEVEL:
        raise ValueError(f"episode must lie in 0..{STEALTH_DEV_SEEDS_PER_LEVEL - 1}")
    return STEALTH_DEV_SEED_START + (level - 1) * STEALTH_DEV_SEEDS_PER_LEVEL + episode


class GhostlineFastEnv(FastObservationMixin, GhostlineEnv):
    """The released ``GhostlineEnv-v1`` with vectorized observation builders."""

    def _info(self) -> dict[str, Any]:
        info = super()._info()
        info["contract"] = FAST_ENVIRONMENT_ID
        return info


class GhostlineStealthEnv(FastObservationMixin, GhostlineEnv):
    """Stealth-ruleset environment with fair, controllable seeds.

    Parameters
    ----------
    level:
        Security level 1-6 (``tier`` is accepted for symmetry with v1).
    rules:
        ``"stealth"`` (default), ``"classic"`` or a :class:`RulesSpec`.
    layout:
        ``"facility"`` (default) builds map v2 from
        :mod:`ghostline.stealth.facility`: halls, wings, rooms of different
        sizes and at least two door-disjoint routes from Level 2 up.
        ``"classic"`` uses the released lattice generator.
    reward:
        ``"stealth"`` adds penalties for time in view, new detections, extra
        trace and lockdown; ``"classic"`` is the released reward; ``"sparse"``
        keeps only extraction, data, damage and failure.
    num_levels, start_level:
        Procgen-style seed control for unseeded resets.  ``num_levels=0``
        samples the whole training namespace; ``num_levels=N`` cycles through
        ``start_level .. start_level + N - 1`` so a generalization gap can be
        measured against :func:`stealth_test_seed`.
    timeout_is_terminal:
        The remaining time is observed, so running out of time is a real game
        over.  ``True`` (default) reports it as ``terminated``; the released
        environment reports it as ``truncated``, which makes standard PPO
        implementations bootstrap past it.
    """

    def __init__(
        self,
        *,
        render_mode: str | None = None,
        seed: int | None = None,
        level: int | None = None,
        tier: int = 1,
        rules: RulesSpec | str | None = "stealth",
        layout: str = "facility",
        reward: str = "stealth",
        num_levels: int = 0,
        start_level: int = TRAINING_SEED_START,
        timeout_is_terminal: bool = True,
    ):
        level = int(level if level is not None else tier)
        if level not in TIERS:
            raise ValueError("level must lie in 1..6")
        if reward not in REWARD_MODES:
            raise ValueError(f"reward must be one of {REWARD_MODES}")
        if num_levels < 0:
            raise ValueError("num_levels must be non-negative")
        self.rules = RulesSpec.from_name(rules)
        self.reward_mode = reward
        self.num_levels = int(num_levels)
        self.start_level = int(start_level)
        self.timeout_is_terminal = bool(timeout_is_terminal)
        self._fixed_first_seed = seed
        super().__init__(render_mode=render_mode, seed=0 if seed is None else int(seed), tier=level)
        self.layout = layout
        self.sim = StealthSimulation(seed=self.initial_seed, tier=self.tier, rules=self.rules, layout=layout)
        self._trace_history = [self.sim.trace]
        self._route_lower_bound = 1.0
        self._previous_potential = self._mission_potential()

    # ----------------------------------------------------------------- seeds
    def _draw_episode_seed(self) -> int:
        if self.num_levels:
            return self.start_level + int(self.np_random.integers(0, self.num_levels))
        return int(self.np_random.integers(TRAINING_SEED_START, TRAINING_SEED_END + 1))

    def reset(
        self,
        *,
        seed: int | None = None,
        options: dict[str, Any] | None = None,
    ) -> tuple[dict[str, np.ndarray], dict[str, Any]]:
        if seed is not None:
            # Standard Gymnasium semantics: the seed picks this episode and
            # reseeds the generator that picks every later unseeded episode.
            return super().reset(seed=seed, options=options)
        if not self._seeded_once and self._fixed_first_seed is not None:
            episode_seed = int(self._fixed_first_seed)
        else:
            episode_seed = self._draw_episode_seed()
        generator = self.np_random
        observation, info = super().reset(seed=episode_seed, options=options)
        # Keep the episode-sampling stream independent of the episode seed so
        # consecutive levels never fall into a short deterministic cycle.
        self._np_random = generator
        return observation, info

    # ------------------------------------------------------------------ step
    def _empty_rewards(self) -> dict[str, float]:
        rewards = super()._empty_rewards()
        rewards.update(seen=0.0, detection=0.0, lockdown=0.0, trace_extra=0.0)
        return rewards

    def step(self, action: int) -> tuple[dict[str, np.ndarray], float, bool, bool, dict[str, Any]]:
        sim = self.sim
        before_components = dict(self.reward_components)
        before_seen = sim.seen_seconds
        before_detections = sim.detections
        before_lockdown = sim.lockdown
        before_trace = sim.trace
        observation, reward, terminated, truncated, info = super().step(action)

        extra: dict[str, float] = {}
        if self.reward_mode == "stealth":
            extra["seen"] = SEEN_PENALTY_PER_DECISION if sim.seen_seconds > before_seen else 0.0
            extra["detection"] = DETECTION_PENALTY * max(0, sim.detections - before_detections)
            extra["lockdown"] = LOCKDOWN_PENALTY if sim.lockdown and not before_lockdown else 0.0
            extra["trace_extra"] = EXTRA_TRACE_PENALTY_PER_POINT * max(0.0, sim.trace - before_trace)
            for key, value in extra.items():
                self.reward_components[key] += value
            reward = float(reward + sum(extra.values()))
        elif self.reward_mode == "sparse":
            reward = float(
                sum(self.reward_components[key] - before_components[key] for key in SPARSE_COMPONENTS)
            )

        timed_out = sim.fail_reason == "contract_expired" and (terminated or truncated)
        if timed_out and self.timeout_is_terminal:
            terminated, truncated = True, False
        info["timeout"] = bool(timed_out)
        if terminated or truncated:
            for key, value in self.reward_components.items():
                info[f"reward_{key}"] = float(value)
            info["reward_total"] = float(sum(self.reward_components.values()))
            stats = info.setdefault("episode_extra_stats", {})
            stats.update(
                seen_seconds=float(sim.seen_seconds),
                chase_seconds=float(sim.chase_seconds),
                detections=float(sim.detections),
                lockdown=float(sim.lockdown),
            )
        return observation, reward, terminated, truncated, info

    def _info(self) -> dict[str, Any]:
        info = super()._info()
        info["contract"] = STEALTH_ENVIRONMENT_ID
        info["rules"] = self.rules.label
        info["reward_mode"] = self.reward_mode
        return info
