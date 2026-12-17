"""Behavior and cross-runtime checks for Operations enemies (not v1)."""
from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess

import numpy as np
import pytest

from ghostline.generation import tile_center
from ghostline.ops_simulation import GhostlineOpsSimulation
from ghostline.types import Action, Guard, GuardGrade, GuardMode, Tile

ROOT = Path(__file__).resolve().parents[1]


def fixture(kind: str) -> GhostlineOpsSimulation:
    sim = GhostlineOpsSimulation(seed=37, tier=6)
    level = sim.level
    level.grid.fill(Tile.WALL)
    level.grid[1:13, 1:15] = Tile.FLOOR
    level.grid[1:9, 6] = Tile.WALL
    level.guards.clear()
    level.cameras.clear()
    level.terminals.clear()
    level.extraction = tile_center((4, 4))
    level.response_drones = kind == "drone"
    sim._blocked_tiles.clear()
    sim._ops_guards.clear()
    sim.security_intel.clear()
    sim.player[:] = tile_center((5, 4))

    def guard(x: int, y: int, grade: GuardGrade, facing: float = 0) -> Guard:
        start, end = tile_center((x, y)), tile_center((x + 1, y))
        result = Guard(len(level.guards), start, [start.copy(), end], grade=grade, facing=facing)
        level.guards.append(result)
        return result

    if kind == "drone":
        sim.player[:] = tile_center((8, 4))
        sim.trace = level.drone_trace_threshold
    elif kind == "noise":
        guard(3, 3, GuardGrade.ELITE, -1.6)
        guard(3, 7, GuardGrade.INTERCEPTOR, 2.5)
        sim.player[:] = tile_center((4, 5)) + np.array([4, 7], dtype=np.float32)
    elif kind == "strike":
        attacked = guard(4, 4, GuardGrade.STANDARD)
        sim.player[:] = attacked.position + np.array([19, 0], dtype=np.float32)
        attacked.mode = GuardMode.CHASE
        attacked.awareness = 1.0
        attacked.mode_seconds = 0.8
    else:
        guard(3, 4, GuardGrade.STANDARD)
        if kind == "radio":
            guard(3, 6, GuardGrade.STANDARD, 1.57)
            guard(3, 8, GuardGrade.INTERCEPTOR, 1.57)
            guard(4, 8, GuardGrade.ELITE, 1.57)
    return sim


def until(sim: GhostlineOpsSimulation, name: str, *, ticks: int = 120) -> None:
    for _ in range(ticks):
        sim.advance(Action())
        if any(event.kind == name for event in sim.events):
            return
    pytest.fail(f"No {name!r} within {ticks} ticks")


def test_a_lost_guard_searches_last_sighting_not_player_behind_wall():
    sim = fixture("sight")
    guard = sim.level.guards[0]
    until(sim, "guard_suspect")
    assert guard.mode == GuardMode.SUSPICIOUS and sim.detections == 0
    until(sim, "detected")
    assert guard.mode == GuardMode.CHASE
    fix = guard.last_known.copy()
    sim.player[:] = tile_center((8, 4))
    until(sim, "guard_lost")
    assert guard.mode == GuardMode.SEARCH
    np.testing.assert_array_equal(guard.last_known, fix)
    assert not sim._seen_by_guard and sim.damage_taken == 0
    until(sim, "guard_clear", ticks=230)


def test_radio_waits_for_contact_and_assigns_one_sweeper_not_every_guard():
    sim = fixture("radio")
    until(sim, "detected")
    detected_tick = sim.elapsed_ticks
    assert all(event.kind != "guard_radio" for event in sim.events)
    until(sim, "guard_radio")
    assert sim.elapsed_ticks - detected_tick >= 21
    assert [g.guard_id for g in sim.level.guards if g.stimulus == "radio"] == [2]


def test_pulse_interrupts_radio_and_creates_a_real_escape_window():
    sim = fixture("radio")
    until(sim, "detected")
    assert sim.pulse_charges > 0
    primary = sim.level.guards[0]
    position = primary.position.copy()
    sim.advance(Action(pulse=True))
    sim.advance(Action(), ticks=20)
    np.testing.assert_array_equal(primary.position, position)
    assert primary.awareness == 0.0 and primary.stimulus == "pulse"
    assert all(event.kind != "guard_radio" for event in sim.events)


def test_dash_is_tile_rounded_and_sentry_stays_on_post():
    sim = fixture("noise")
    sentry, sweeper = sim.level.guards
    post = sentry.position.copy()
    sim.advance(Action(move=3, dash=True))
    np.testing.assert_array_equal(sweeper.last_known, tile_center((4, 5)))
    assert sweeper.mode == GuardMode.INVESTIGATE and sweeper.stimulus == "sound"
    assert sentry.mode == GuardMode.SUSPICIOUS and sentry.stimulus == "sound"
    np.testing.assert_array_equal(sentry.position, post)


def test_tackle_commits_without_contact_damage_and_runner_can_dodge():
    sim = fixture("strike")
    guard = sim.level.guards[0]
    origin = guard.position.copy()
    sim.advance(Action(), ticks=9)
    np.testing.assert_array_equal(guard.position, origin)
    assert sim.damage_taken == 0 and 0.0 < guard.attack_windup < 0.42
    sim.advance(Action(move=5, dash=True), ticks=8)
    assert sim.damage_taken == 0 and guard.attack_windup == 0.0
    still = fixture("strike")
    sim_start = still.player.copy()
    until(still, "damage", ticks=40)
    assert still.damage_taken == 1 and not np.array_equal(still.player, sim_start)


def test_drone_does_not_track_through_walls_and_can_be_disabled():
    sim = fixture("drone")
    sim.advance(Action(), ticks=6)
    assert len(sim.drones) == 1 and sim._drone_fix is None
    drone = sim.drones[0]
    np.testing.assert_array_equal(drone.position, sim.level.extraction)
    sim.player[:] = tile_center((4, 7))
    sim.advance(Action(), ticks=5)
    assert sim._drone_fix is not None and drone.position[1] > sim.level.extraction[1]
    sim.advance(Action(pulse=True))
    assert sim._drone_fix is None and drone.disabled_for > 0.0


def snapshot(sim: GhostlineOpsSimulation) -> list:
    def position(point: np.ndarray) -> list[float]:
        return [float(component) for component in point]

    return [
        sim.elapsed_ticks,
        position(sim.player),
        float(sim.trace),
        sim.damage_taken,
        sim.detections,
        [[g.guard_id, int(g.grade), int(g.mode), g.stimulus, position(g.position), position(g.last_known),
          g.awareness, g.attack_windup] for g in sim.level.guards],
        [[position(d.position), d.disabled_for, d.attack_windup] for d in sim.drones],
        [e.kind for e in sim.pop_events()],
    ]


def test_operations_enemy_scenario_parity():
    if not shutil.which("node"):
        pytest.skip("Node.js is needed for cross-runtime validation")
    script = ROOT / "web/arcade/tests/ops-enemy-replay.js"
    cases = [
        ["sight", 37, 6, [[0, 44], [[8, 4], 1], [0, 245]]],
        ["radio", 37, 6, [[0, 75], [18, 1], [0, 130]]],
        ["noise", 37, 6, [[12, 1], [3, 16], [14, 45], [0, 110]]],
        ["strike", 37, 6, [[0, 9], [14, 8], [0, 80]]],
        ["drone", 37, 6, [[0, 6], [[4, 7], 1], [0, 4], [18, 1], [0, 110]]],
    ] + [
        ["generated", seed, tier, [[(1 + i % 8) + (9 if i % 3 == 0 else 0), 30] for i in range(12)]]
        for seed in (37, 179, 2027) for tier in (1, 4, 6)
    ]
    result = subprocess.run(["node", script], input=json.dumps(cases), text=True,
                            check=True, capture_output=True, timeout=30)
    browser = json.loads(result.stdout)
    for case, expected in zip(cases, browser, strict=True):
        kind, seed, tier, actions = case
        sim = GhostlineOpsSimulation(seed=seed, tier=tier) if kind == "generated" else fixture(kind)
        seen_ticks = 0
        for value, count in actions:
            for _ in range(count):
                if isinstance(value, list):
                    sim.player[:] = tile_center(tuple(value))
                    sim.advance(Action())
                else:
                    sim.advance(Action.decode(value))
                if seen_ticks % 5 == 0:
                    actual = snapshot(sim)
                    expected_sample = expected[seen_ticks // 5]
                    assert_nested_close(actual, expected_sample, where=(kind, seed, tier, seen_ticks))
                seen_ticks += 1


def assert_nested_close(actual, expected, *, where) -> None:
    if isinstance(expected, list):
        assert len(actual) == len(expected), (where, actual, expected)
        for index, (left, right) in enumerate(zip(actual, expected)):
            assert_nested_close(left, right, where=(*where, index))
    elif isinstance(expected, float):
        assert actual == pytest.approx(expected, rel=0.0, abs=0.015), where
    else:
        assert actual == expected, where
