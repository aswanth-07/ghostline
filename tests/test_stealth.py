"""Opt-in stealth ruleset, fast observations and the new environment IDs."""

from __future__ import annotations

import gymnasium as gym
import numpy as np
import pytest
from gymnasium.utils.env_checker import check_env

import ghostline
from ghostline.env import GhostlineEnv
from ghostline.model import current_environment_fingerprint
from ghostline.policies import ObservationTeacherPolicy
from ghostline.simulation import GhostlineSimulation
from ghostline.stealth.env import (
    GhostlineFastEnv,
    GhostlineStealthEnv,
    STEALTH_DEV_SEED_START,
    STEALTH_TEST_SEED_START,
    stealth_dev_seed,
    stealth_test_seed,
)
from ghostline.stealth.rules import RulesSpec, StealthSimulation
from ghostline.types import Action, GuardMode

RELEASED_FINGERPRINT = "521c449a8bd9a540977a918f5b094dd3aeff44cc579a55f75e22a74bab20e129"


def test_released_environment_fingerprint_is_unchanged() -> None:
    assert current_environment_fingerprint() == RELEASED_FINGERPRINT


@pytest.mark.parametrize("tier", range(1, 7))
def test_fast_observations_are_bit_identical_to_the_released_env(tier: int) -> None:
    rng = np.random.default_rng(tier)
    for seed in (tier * 11, 1_000_000 + tier):
        released, fast = GhostlineEnv(seed=seed, tier=tier), GhostlineFastEnv(seed=seed, tier=tier)
        observed_released, _ = released.reset(seed=seed)
        observed_fast, _ = fast.reset(seed=seed)
        teacher = ObservationTeacherPolicy()
        for step in range(260):
            for key in observed_released:
                assert np.array_equal(observed_released[key], observed_fast[key]), (tier, seed, step, key)
            # Mix the teacher (realistic states near security) with random moves.
            if step % 3:
                action = teacher.act(observed_released)
            else:
                action = int(rng.choice(np.flatnonzero(observed_released["action_mask"])))
            observed_released, reward_a, done_a, cut_a, _ = released.step(action)
            observed_fast, reward_b, done_b, cut_b, _ = fast.step(action)
            assert (reward_a, done_a, cut_a) == (reward_b, done_b, cut_b)
            if done_a or cut_a:
                break


@pytest.mark.parametrize("tier", (1, 3, 5, 6))
def test_classic_rules_reproduce_the_released_simulation(tier: int) -> None:
    rng = np.random.default_rng(100 + tier)
    released = GhostlineSimulation(seed=tier, tier=tier)
    classic = StealthSimulation(seed=tier, tier=tier, rules="classic")
    for _ in range(1500):
        action = Action.decode(int(rng.integers(36)))
        released.advance(action, ticks=6)
        classic.advance(action, ticks=6)
        assert np.array_equal(released.player, classic.player)
        assert released.trace == classic.trace and released.integrity == classic.integrity
        assert released.detections == classic.detections
        for guard_a, guard_b in zip(released.level.guards, classic.level.guards):
            assert np.array_equal(guard_a.position, guard_b.position) and guard_a.mode == guard_b.mode
        if released.terminated or released.truncated:
            break
    assert (released.terminated, released.truncated, released.fail_reason) == (
        classic.terminated,
        classic.truncated,
        classic.fail_reason,
    )


@pytest.mark.parametrize("env_id", ("GhostlineFast-v1", "GhostlineStealth-v0"))
def test_new_environments_pass_the_gymnasium_checker(env_id: str) -> None:
    assert ghostline.GhostlineEnv is not None  # registration side effect
    env = gym.make(env_id)
    check_env(env.unwrapped, skip_render_check=True)
    released = GhostlineEnv()
    assert env.observation_space == released.observation_space
    assert env.action_space == released.action_space


def test_stealth_timeout_is_terminal_not_truncated() -> None:
    env = GhostlineStealthEnv(level=1, seed=5)
    env.reset(seed=5)
    env.sim.level.mission_seconds = 1
    terminated = truncated = False
    info: dict = {}
    for _ in range(40):
        _, _, terminated, truncated, info = env.step(0)
        if terminated or truncated:
            break
    assert terminated and not truncated
    assert info["timeout"] and info["fail_reason"] == "contract_expired"


def test_stealth_seed_control() -> None:
    env = GhostlineStealthEnv(level=2, num_levels=3, start_level=500)
    seeds = {env.reset()[1]["seed"] for _ in range(30)}
    assert seeds == {500, 501, 502}

    first = GhostlineStealthEnv(level=1)
    second = GhostlineStealthEnv(level=1)
    first.reset(seed=7)
    second.reset(seed=7)
    run_a = [first.reset()[1]["seed"] for _ in range(20)]
    run_b = [second.reset()[1]["seed"] for _ in range(20)]
    assert run_a == run_b and len(set(run_a)) == 20

    assert stealth_test_seed(1, 0) == STEALTH_TEST_SEED_START
    assert stealth_dev_seed(1, 0) == STEALTH_DEV_SEED_START
    assert stealth_test_seed(6, 99_999) < STEALTH_DEV_SEED_START


def test_fog_of_war_hides_security_behind_walls() -> None:
    sim = StealthSimulation(seed=3, tier=6, rules="stealth")
    hidden = [guard for guard in sim.level.guards if not sim.player_can_see(guard.position)]
    assert hidden, "level 6 should start with at least one guard out of sight"
    for guard in hidden:
        assert ("guard", guard.guard_id) not in sim.security_intel
    released = GhostlineSimulation(seed=3, tier=6)
    assert all(("guard", guard.guard_id) in released.security_intel for guard in released.level.guards)


def _guard_facing_player(sim: StealthSimulation) -> None:
    guard = sim.level.guards[0]
    sim.level.guards = [guard]
    sim.level.cameras = []
    guard.position = sim.player + np.asarray((60.0, 0.0), dtype=np.float32)
    guard.facing = float(np.pi)
    guard.patrol = [guard.position.copy()]


def test_pulse_dazzle_breaks_a_chase() -> None:
    for seed in range(40):
        sim = StealthSimulation(seed=seed, tier=3, rules="stealth")
        _guard_facing_player(sim)
        if not sim.visible(sim.level.guards[0].position, np.pi, sim.player, distance=300.0, cosine=0.5):
            continue
        for _ in range(60):
            sim.advance(Action(), ticks=1)
        guard = sim.level.guards[0]
        assert guard.mode == GuardMode.CHASE
        sim.advance(Action(pulse=True), ticks=1)
        modes = []
        for _ in range(60):  # one second inside the dazzle window
            sim.advance(Action(), ticks=1)
            modes.append(guard.mode)
        assert GuardMode.CHASE not in modes
        return
    pytest.skip("no seed with an open line next to spawn")


def test_lockdown_seals_extraction_until_trace_drops() -> None:
    sim = StealthSimulation(seed=4, tier=1, rules="stealth")
    sim.data = sim.level.quota
    sim.player[:] = sim.level.extraction
    sim.trace, sim.lockdown = 100.0, True
    sim.advance(Action(), ticks=1)
    assert sim.lockdown and not sim.extracted
    for _ in range(60 * 12):
        sim.advance(Action(), ticks=1)
        if sim.extracted:
            break
    assert sim.extracted and not sim.lockdown

    classic = StealthSimulation(seed=4, tier=1, rules="classic")
    classic.data = classic.level.quota
    classic.player[:] = classic.level.extraction
    classic.trace, classic.lockdown = 100.0, True
    classic.advance(Action(), ticks=1)
    assert classic.extracted


def test_quota_no_longer_pins_trace_near_the_drone_threshold() -> None:
    for rules, ceiling in (("classic", 70.0), ("stealth", 36.0)):
        sim = StealthSimulation(seed=9, tier=6, rules=rules)
        for terminal in sim.level.terminals:
            sim.player[:] = terminal.position
            for _ in range(int(terminal.hack_seconds * 60) + 2):
                sim._update_hacking(1.0 / 60.0)
        assert sim.trace_floor <= ceiling


def test_rules_spec_switches() -> None:
    assert RulesSpec.from_name("classic").label == "classic"
    assert RulesSpec.from_name(None).label == "stealth"
    assert RulesSpec().with_changes(fog_of_war=False).label == "custom"
    with pytest.raises(ValueError):
        RulesSpec().with_changes(not_a_rule=True)
    with pytest.raises(ValueError):
        RulesSpec.from_name("hard")


def test_stealth_reward_charges_for_being_seen(monkeypatch: pytest.MonkeyPatch) -> None:
    env = GhostlineStealthEnv(level=1, seed=2)
    env.reset(seed=2)
    _, reward_unseen, *_ = env.step(0)
    assert env.reward_components["seen"] == 0.0
    original = env.sim._update_trace

    def seen_trace(dt: float) -> None:
        original(dt)
        env.sim.seen_seconds += dt

    monkeypatch.setattr(env.sim, "_update_trace", seen_trace)
    _, reward_seen, *_ = env.step(0)
    assert env.reward_components["seen"] == pytest.approx(-0.03)
    assert reward_seen < reward_unseen - 0.02


def test_classic_rules_and_reward_match_the_released_env_rewards() -> None:
    rng = np.random.default_rng(3)
    stealth_env = GhostlineStealthEnv(level=3, seed=8, rules="classic", layout="classic", reward="classic", timeout_is_terminal=False)
    released = GhostlineEnv(seed=8, tier=3)
    observed_a, _ = stealth_env.reset(seed=8)
    observed_b, _ = released.reset(seed=8)
    for _ in range(200):
        action = int(rng.choice(np.flatnonzero(observed_b["action_mask"])))
        observed_a, reward_a, done_a, cut_a, _ = stealth_env.step(action)
        observed_b, reward_b, done_b, cut_b, _ = released.step(action)
        assert reward_a == reward_b and (done_a, cut_a) == (done_b, cut_b)
        for key in observed_b:
            assert np.array_equal(observed_a[key], observed_b[key])
        if done_b or cut_b:
            break


def test_play_rules_flag_reaches_the_game(monkeypatch):
    import sys

    from ghostline import app
    from ghostline.cli import main

    observed = {}

    class Player:
        def __init__(self, **kwargs):
            observed.update(kwargs)

        def run(self):
            return 0

    monkeypatch.setattr(app, "GameApp", Player)
    monkeypatch.setattr(sys, "argv", ["ghostline", "play", "--rules", "stealth"])
    with pytest.raises(SystemExit):
        main()
    assert observed["rules"] == "stealth"
