"""Scripted reference policies for measuring how much a ruleset rewards stealth.

``RushBot`` is the exploit the design review found: it ignores security
entirely, paths straight to the nearest terminal and the exit, and holds Dash.
Under the released rules it clears Level 3 about 60-75% of the time.  A good
stealth ruleset should push it far below the observation-only teacher, so the
gap between the two is the headline number in ``scripts/stealth_benchmark.py``.

The bots read the simulation directly (they are probes, not fair agents).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Callable

import numpy as np

from ghostline.policies import FairScriptedPolicy, ObservationTeacherPolicy
from ghostline.simulation import GhostlineSimulation, norm
from ghostline.types import Action


class RushBot:
    """Security-blind runner: shortest path, always dashing when it can."""

    name = "rush"

    def __init__(self, *, dash: bool = True, seed: int = 0) -> None:
        self.dash = dash
        self.rng = np.random.default_rng(seed)
        self.reset()

    def reset(self) -> None:
        self._last_position: np.ndarray | None = None
        self._stalled = 0
        self._unstick = 0
        self._unstick_move = 0

    def act_sim(self, sim: GhostlineSimulation) -> int:
        targets = [terminal for terminal in sim.level.terminals if not terminal.completed]
        if sim.quota_met or not targets:
            target = sim.level.extraction
            at_target = False
        else:
            terminal = min(targets, key=lambda item: norm(item.position - sim.player))
            target = terminal.position
            at_target = norm(target - sim.player) <= 26.0
        if at_target:
            return Action().encode()
        moved = self._last_position is None or norm(sim.player - self._last_position) > 1.5
        self._last_position = sim.player.copy()
        self._stalled = 0 if moved else self._stalled + 1
        if self._stalled >= 3 and not self._unstick:
            # Wall-hugging stall: wiggle for a few decisions, as a player would.
            self._unstick = 4
            self._unstick_move = int(self.rng.integers(1, 9))
        if self._unstick:
            self._unstick -= 1
            return Action(self._unstick_move, False, False).encode()
        waypoint = sim._next_path_point(sim.player, target)
        move = FairScriptedPolicy._direction_index(waypoint - sim.player)
        dash = self.dash and move != 0 and sim.dash_energy > 4.0
        return Action(move, dash, False).encode()


class RandomBot:
    name = "random"

    def __init__(self, seed: int = 0) -> None:
        self.rng = np.random.default_rng(seed)

    def reset(self) -> None:
        pass

    def act_obs(self, observation: dict[str, np.ndarray]) -> int:
        return int(self.rng.choice(np.flatnonzero(observation["action_mask"])))


class TeacherBot:
    """The released observation-only teacher (no simulation access)."""

    name = "teacher"

    def __init__(self) -> None:
        self.policy = ObservationTeacherPolicy()

    def reset(self) -> None:
        self.policy.reset()

    def act_obs(self, observation: dict[str, np.ndarray]) -> int:
        return int(self.policy.act(observation))


BOTS: dict[str, Callable[[], Any]] = {
    "teacher": TeacherBot,
    "rush": RushBot,
    "walk": lambda: RushBot(dash=False),
    "random": RandomBot,
}


@dataclass
class EpisodeResult:
    bot: str
    level: int
    seed: int
    success: bool
    fail_reason: str
    duration_seconds: float
    mission_seconds: float
    seen_seconds: float
    detections: int
    lockdown: bool
    damage: int
    max_trace: float
    episode_return: float
    extra: dict[str, Any] = field(default_factory=dict)


def run_episode(env: Any, bot: Any, *, seed: int, max_decisions: int = 20_000) -> EpisodeResult:
    """Play one episode of ``env`` (any Ghostline env) with ``bot``."""

    observation, _ = env.reset(seed=seed)
    bot.reset()
    total = 0.0
    for _ in range(max_decisions):
        if hasattr(bot, "act_sim"):
            action = bot.act_sim(env.sim)
        else:
            action = bot.act_obs(observation)
        if hasattr(bot, "policy") and hasattr(bot.policy, "observe_executed_action"):
            bot.policy.observe_executed_action(action)
        observation, reward, terminated, truncated, _ = env.step(action)
        total += float(reward)
        if terminated or truncated:
            break
    sim = env.sim
    return EpisodeResult(
        bot=getattr(bot, "name", type(bot).__name__),
        level=int(sim.tier),
        seed=int(seed),
        success=bool(sim.extracted),
        fail_reason=str(sim.fail_reason),
        duration_seconds=float(sim.elapsed_seconds),
        mission_seconds=float(sim.level.mission_seconds),
        seen_seconds=float(getattr(sim, "seen_seconds", float("nan"))),
        detections=int(sim.detections),
        lockdown=bool(sim.lockdown),
        damage=int(sim.damage_taken),
        max_trace=float(sim.max_trace),
        episode_return=total,
    )
