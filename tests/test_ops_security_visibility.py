"""Operations exposes no current enemy state behind cover or out of range."""
from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess

import numpy as np
import pytest

from ghostline.env import GhostlineEnv
from ghostline.generation import tile_center
from ghostline.ops_env import GhostlineOpsEnv
from ghostline.types import Action, Camera, Drone, GuardGrade, GuardMode
from test_ops_enemy_simulation import fixture

ROOT = Path(__file__).resolve().parents[1]


def scene(*, classic=False):
    sim = fixture("sight")
    sim.explored.fill(False)
    sim.level.cameras = [Camera(0, tile_center((8, 4)), 0.4, 0.4)]
    sim.drones = [Drone(0, tile_center((8, 5)), 0.8, disabled_for=1)]
    guard = sim.level.guards[0]
    guard.position[:] = tile_center((7, 4))
    guard.velocity[:] = (20, 5)
    guard.mode = GuardMode.CHASE
    guard.facing = 1.1
    guard.grade = GuardGrade.INTERCEPTOR
    guard.patrol = [tile_center((7, 4))]
    if classic:
        env = GhostlineEnv(seed=37, tier=6)
        env.sim.level = sim.level
        env.sim.player[:] = sim.player
        env.sim.drones = sim.drones
        env.sim._blocked_tiles.clear()
    else:
        env = GhostlineOpsEnv(seed=37, tier=6)
        env.sim = sim
        sim._update_player_intel()
    env._distance_cache.clear()
    env.sim.objective_terminal()
    return env


def perturb(sim):
    guard, camera, drone = sim.level.guards[0], sim.level.cameras[0], sim.drones[0]
    guard.position[:] = tile_center((7, 5))
    guard.facing = -0.8
    guard.mode = GuardMode.SEARCH
    guard.grade = GuardGrade.ELITE
    camera.position[:] = tile_center((8, 3))
    camera.angle = 0.2
    camera.detected = True
    drone.position[:] = tile_center((8, 7))
    drone.facing = -0.9


def expose(sim):
    sim.level.guards[0].position[:] = tile_center((4, 4))
    sim.level.cameras[0].position[:] = tile_center((4, 5))
    sim.drones[0].position[:] = tile_center((5, 6))


def test_no_hidden_or_stale_actor_records_enter_any_observation_tensor():
    env = scene()
    sim = env.sim
    actors = [sim.level.guards[0], sim.level.cameras[0], sim.drones[0]]
    assert not any(sim.player_can_track_security(actor.position) for actor in actors)
    assert not sim.player_can_track_security(tile_center((14, 12)))
    before = env._observation()
    assert sum(before["entity_mask"]) == 0
    assert not sim.security_intel
    perturb(sim)
    for key, value in env._observation().items():
        np.testing.assert_array_equal(value, before[key], err_msg=key)

    expose(sim)
    assert all(sim.player_can_track_security(actor.position) for actor in actors)
    sim._update_player_intel()
    visible = env._observation()
    assert sum(visible["entity_mask"]) == 3 and len(sim.security_intel) == 3
    assert not np.array_equal(visible["local_grid"][6], before["local_grid"][6])
    assert not np.array_equal(visible["rays"][:, 1], before["rays"][:, 1])

    sim.player[:] = tile_center((8, 4))
    sim.advance(Action())
    assert not sim.security_intel
    assert sum(env._observation()["entity_mask"]) == 0


def test_classic_full_facility_observation_still_differs_on_hidden_actor_perturbation():
    env = scene(classic=True)
    before = env._observation()
    assert sum(before["entity_mask"]) == 3
    perturb(env.sim)
    assert not np.array_equal(before["entities"], env._observation()["entities"])


@pytest.mark.skipif(not shutil.which("node"), reason="cross-runtime test requires Node.js")
def test_ops_all_sensor_tensors_match_browser_on_directed_and_generated_runs():
    cases = [
        [seed, tier, [12, 12, 13, 14, 14, 6, 7, 1, 1, 18, 0, 0, 13, 4, 5, 5]]
        for seed, tier in ((179, 1), (811, 3), (37, 6), (13500000, 6))
    ]
    script = '''
import {readFileSync} from 'node:fs';
import {visibilitySamples} from './web/arcade/tests/ops-visibility.fixture.js';
console.log(JSON.stringify(visibilitySamples(JSON.parse(readFileSync(0,'utf8')))));
'''
    command = ["node", "--input-type=module", "-e", script]
    result = subprocess.run(command, cwd=ROOT, input=json.dumps(cases), text=True,
                            check=True, capture_output=True, timeout=40)
    browser = json.loads(result.stdout)

    def compare(samples, expected, label):
        assert len(samples) == len(expected)
        for i, (actual, wanted) in enumerate(zip(samples, expected)):
            for key, tensor in actual.items():
                np.testing.assert_allclose(tensor.ravel(), wanted[key], rtol=0.0, atol=2e-6,
                                           err_msg=f"{label} decision {i} {key}")

    env = scene()
    sim = env.sim
    controlled = [env._observation()]
    perturb(sim)
    sim._update_player_intel()
    controlled.append(env._observation())
    expose(sim)
    sim._update_player_intel()
    controlled.append(env._observation())
    sim.player[:] = tile_center((8, 4))
    sim._update_player_intel()
    controlled.append(env._observation())
    compare(controlled, browser[0], "fixture")
    for (seed, tier, actions), checks in zip(cases, browser[1:]):
        env = GhostlineOpsEnv(seed=seed, tier=tier)
        initial, _ = env.reset(seed=seed)
        snapshots = [initial] + [env.step(action)[0] for action in actions]
        compare(snapshots, checks, (seed, tier))


def test_native_operations_threat_cues_depend_on_current_sight(monkeypatch):
    monkeypatch.setenv("SDL_VIDEODRIVER", "dummy")
    monkeypatch.setenv("SDL_AUDIODRIVER", "dummy")
    import pygame

    from ghostline.presentation import GhostlineRenderer
    from ghostline.types import SimEvent

    env = scene()
    sim = env.sim
    renderer = GhostlineRenderer(sim, visible=False)
    try:
        renderer.logical.fill((0, 0, 0))
        hint = renderer._player_context_hint()
        guard, camera = sim.level.guards[0], sim.level.cameras[0]
        guard.mode = GuardMode.CHASE
        guard.awareness = 1.0
        camera.awareness = 0.6
        renderer._draw_detection_status()
        renderer._draw_alert_indicators()
        assert not pygame.surfarray.array3d(renderer.logical).any()
        assert renderer._player_context_hint() == hint
        renderer.ingest_events([SimEvent("guard_clear", tuple(guard.position))])
        assert renderer.security_clear_life == 0.0
        expose(sim)
        renderer._draw_detection_status()
        assert pygame.surfarray.array3d(renderer.logical).any()
        assert "SURVEILLANCE RISING" in renderer._player_context_hint()
    finally:
        renderer.close()
