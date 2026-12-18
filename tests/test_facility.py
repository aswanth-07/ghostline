"""Map v2 ("facility" layout): validity, determinism and RL wiring."""

from __future__ import annotations

import numpy as np
import pytest
from gymnasium.utils.env_checker import check_env

from ghostline.generation import LevelGenerator
from ghostline.stealth import LAYOUTS, FacilityLevelGenerator
from ghostline.stealth.bots import TeacherBot, run_episode
from ghostline.stealth.env import GhostlineStealthEnv
from ghostline.stealth.facility import door_disjoint_routes
from ghostline.stealth.rules import StealthSimulation

TIER_SEEDS = {tier: [tier * 7 + n for n in range(12)] + [1_000_000 + tier, 2_000_000 + tier] for tier in range(1, 7)}


def _levels(tier: int):
    generator = FacilityLevelGenerator()
    for seed in TIER_SEEDS[tier]:
        yield seed, generator.generate(seed=seed, tier=tier)


@pytest.mark.parametrize("tier", range(1, 7))
def test_facility_levels_are_valid_and_match_classic_size(tier: int) -> None:
    generator = FacilityLevelGenerator()
    classic = LevelGenerator().generate(seed=1, tier=tier)
    for seed, level in _levels(tier):
        assert generator.validate(level), (tier, seed)
        assert level.grid.shape == classic.grid.shape
        assert len(level.terminals) == len(classic.terminals)
        assert len(level.cameras) == len(classic.cameras)
        assert len(level.guards) == len(classic.guards)
        assert level.quota == classic.quota
        rooms = [room for room in level.rooms if room.role != "corridor"]
        assert len(rooms) >= 8, (tier, seed)
        assert any(room.role == "corridor" for room in level.rooms)
        roles = {room.role for room in rooms}
        assert {"server", "security", "extraction"} <= roles
        if tier >= 2:
            assert door_disjoint_routes(level) >= 2, (tier, seed)


@pytest.mark.parametrize("tier", (1, 4, 6))
def test_facility_generation_is_deterministic(tier: int) -> None:
    first = FacilityLevelGenerator().generate(seed=4242, tier=tier)
    second = FacilityLevelGenerator().generate(seed=4242, tier=tier)
    other = FacilityLevelGenerator().generate(seed=4243, tier=tier)
    assert np.array_equal(first.grid, second.grid)
    assert [p.kind for p in first.props] == [p.kind for p in second.props]
    assert [tuple(t.position) for t in first.terminals] == [tuple(t.position) for t in second.terminals]
    assert np.array_equal(first.spawn, second.spawn)
    assert not np.array_equal(first.grid, other.grid)


def test_layout_choice_reaches_the_simulation() -> None:
    assert LAYOUTS == ("classic", "facility")
    classic = StealthSimulation(seed=9, tier=3, rules="classic", layout="classic")
    facility = StealthSimulation(seed=9, tier=3, rules="classic", layout="facility")
    reference = LevelGenerator().generate(seed=9, tier=3)
    assert np.array_equal(classic.level.grid, reference.grid)
    assert not np.array_equal(facility.level.grid, reference.grid)
    with pytest.raises(ValueError):
        StealthSimulation(seed=9, tier=3, layout="maze")


def test_facility_env_passes_the_gymnasium_checker() -> None:
    env = GhostlineStealthEnv(level=4, seed=12)
    assert env.layout == "facility"
    check_env(env, skip_render_check=True)


@pytest.mark.parametrize("level", (1, 3, 5))
def test_teacher_clears_facility_levels(level: int) -> None:
    wins = 0
    for seed in range(3):
        env = GhostlineStealthEnv(level=level, seed=seed, rules="classic")
        result = run_episode(env, TeacherBot(), seed=seed)
        wins += int(result.success)
    assert wins >= 2


def test_play_map_flag_reaches_the_game(monkeypatch) -> None:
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
    monkeypatch.setattr(sys, "argv", ["ghostline", "play", "--map", "facility"])
    with pytest.raises(SystemExit):
        main()
    assert observed["layout"] == "facility"
