"""Spatial encounter coverage, opening fairness and paired generation."""
from __future__ import annotations

from collections import Counter
import json
import math
from pathlib import Path
import shutil
import subprocess

import pytest

from ghostline.config import GUARD_VISION_BASE_DISTANCE, GUARD_VISION_COSINE, GUARD_VISION_DISTANCE_PER_ALERT
from ghostline.generation import LevelGenerator, flood_fill, world_to_tile
from ghostline.ops_encounters import OPENING_POST_CLEARANCE, OPENING_ROUTE_CLEARANCE, POST_SEPARATION
from ghostline.ops_generation import OpsLevelGenerator, _blocked
from ghostline.ops_simulation import GhostlineOpsSimulation
from ghostline.types import Action, GuardGrade

ROOT = Path(__file__).resolve().parents[1]


def _snapshot(level):
    return [level.tier, level.seed, level.attempt, [
        [guard.guard_id, int(guard.grade), list(world_to_tile(guard.position)),
         [list(world_to_tile(waypoint)) for waypoint in guard.patrol]]
        for guard in level.guards
    ]]


def _distance(a, b):
    return sum(abs(x - y) for x, y in zip(a, b, strict=True))


def test_room_assignments_and_routes_vary_without_foiling_the_opening():
    generator = OpsLevelGenerator()
    grade_counts = {
        3: Counter({GuardGrade.STANDARD: 2, GuardGrade.INTERCEPTOR: 1}),
        4: Counter({GuardGrade.STANDARD: 1, GuardGrade.INTERCEPTOR: 1, GuardGrade.ELITE: 1}),
        5: Counter({GuardGrade.STANDARD: 1, GuardGrade.INTERCEPTOR: 1, GuardGrade.ELITE: 1}),
        6: Counter({GuardGrade.STANDARD: 2, GuardGrade.INTERCEPTOR: 2, GuardGrade.ELITE: 1}),
    }
    histories = {tier: set() for tier in grade_counts}
    for tier in grade_counts:
        for seed in range(18):
            level = generator.generate(tier=tier, seed=seed)
            spawn = world_to_tile(level.spawn)
            visited = flood_fill(level.grid, spawn, _blocked(level))
            posts = []
            homes = []
            assert Counter(guard.grade for guard in level.guards) == grade_counts[tier]
            for guard in level.guards:
                post = world_to_tile(guard.position)
                route = list(map(world_to_tile, guard.patrol))
                assert route[0] == post and len(set(route)) >= 3
                assert _distance(post, spawn) >= OPENING_POST_CLEARANCE
                assert all(_distance(waypoint, spawn) >= OPENING_ROUTE_CLEARANCE for waypoint in route)
                assert all(generator.room_at_tile(level.rooms, waypoint) not in (0, len(level.rooms) - 1)
                           for waypoint in route)
                assert set(route) <= visited
                assert all(_distance(post, existing) >= POST_SEPARATION for existing in posts)
                home = generator.room_at_tile(level.rooms, post)
                if guard.grade == GuardGrade.ELITE:
                    assert route[1] not in level.bypass_doors
                    # Throughout the authored sentry scan, no objective center
                    # sits in its initial acquisition fan. Verify independently
                    # with angles, instead of invoking the director's test.
                    h = math.atan2(route[1][1] - post[1], route[1][0] - post[0])
                    protected = [level.spawn, level.extraction, *(t.position for t in level.terminals)]
                    for point in protected:
                        dx, dy = point - guard.position
                        span = abs((math.atan2(dy, dx) - h + math.pi) % math.tau - math.pi)
                        assert (
                            math.hypot(dx, dy) > GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT
                            or span > 0.7 + math.acos(GUARD_VISION_COSINE)
                        )
                posts.append(post)
                homes.append(home)
            assert len(set(homes)) >= len(homes) - 1  # Coverage rather than stacks.
            histories[tier].add(tuple((g.grade, world_to_tile(g.position)) for g in level.guards))
    assert all(len(positions) >= 17 for positions in histories.values())


def test_live_simulator_grants_an_idle_opening_and_keeps_classic_dispatch():
    for tier in (3, 4, 5, 6):
        for seed in (0, 37, 179):
            sim = GhostlineOpsSimulation(tier=tier, seed=seed)
            sim.advance(Action(), ticks=120)
            assert sim.detections == 0
            assert sim.damage_taken == 0
        classic = LevelGenerator().generate(tier=tier, seed=37)
        explicit = OpsLevelGenerator().generate(tier=tier, seed=37, ruleset="classic")
        assert not hasattr(explicit, "ruleset")
        assert _snapshot_classic(classic) == _snapshot_classic(explicit)


def _snapshot_classic(level):
    return [
        (guard.guard_id, int(guard.grade), world_to_tile(guard.position), list(map(world_to_tile, guard.patrol)))
        for guard in level.guards
    ]


@pytest.mark.skipif(not shutil.which("node"), reason="browser parity requires Node.js")
def test_spatial_encounter_generation_matches_browser_in_real_entrypoint():
    cases = [[tier, seed] for tier in range(1, 7) for seed in (0, 1, 7, 12, 37, 179, 811, 2027)]
    script = """
import { readFileSync } from 'node:fs';
import { LevelGenerator, worldToTile } from './web/arcade/src/core/generation.js';
const generator = new LevelGenerator();
const cases = JSON.parse(readFileSync(0, 'utf8'));
console.log(JSON.stringify(cases.map(([tier, seed]) => {
  const level = generator.generate(seed, tier, 'ops');
  return [tier, seed, level.attempt, level.guards.map(g => [g.guardId, g.grade, worldToTile(g.position), g.patrol.map(worldToTile)])];
})));
"""
    result = subprocess.run(["node", "--input-type=module", "-e", script], cwd=ROOT,
                            input=json.dumps(cases), text=True, check=True, capture_output=True, timeout=45)
    browser = json.loads(result.stdout)
    generator = OpsLevelGenerator()
    for (tier, seed), actual in zip(cases, browser, strict=True):
        assert _snapshot(generator.generate(tier=tier, seed=seed)) == actual, (tier, seed)
