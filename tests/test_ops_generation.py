"""Rules and promises that distinguish ops contracts from the release."""
import hashlib
import math
from itertools import combinations

import pytest

from ghostline.config import GUARD_VISION_COSINE, ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TILE_SIZE
from ghostline.generation import LevelGenerator, flood_fill, world_to_tile
from ghostline.ops_generation import OpsLevelGenerator
from ghostline.types import GuardGrade, Tile


def blocked(level):
    return {
        (prop.tile_x + x, prop.tile_y + y)
        for prop in level.props
        if prop.blocking
        for x in range(prop.width)
        for y in range(prop.height)
    }


@pytest.mark.parametrize("seed", [0, 35, 179, 7001001])
@pytest.mark.parametrize("tier", [2, 3, 4, 5, 6])
def test_ops_survives_each_individual_door_blockage(seed, tier):
    # Independent tile flood, not the generator's own quotient graph test.
    level = OpsLevelGenerator().generate(seed=seed, tier=tier)
    start, end = world_to_tile(level.spawn), world_to_tile(level.extraction)
    obstacles = blocked(level)
    for door in level.doors:
        assert end in flood_fill(level.grid, start, obstacles | {door.tile})


@pytest.mark.parametrize("tier,sweepers,sentries", [(3, 1, 0), (4, 1, 1), (5, 1, 1), (6, 2, 1)])
def test_ops_role_ladder_and_optional_quota(tier, sweepers, sentries):
    for seed in (0, 179, 9003):
        level = OpsLevelGenerator().generate(seed=seed, tier=tier)
        grades = [g.grade for g in level.guards]
        assert level.ruleset == "ops"
        assert grades.count(GuardGrade.INTERCEPTOR) == sweepers
        assert grades.count(GuardGrade.ELITE) == sentries
        assert grades.count(GuardGrade.STANDARD) >= 1
        selected = next(t for t in level.terminals if t.terminal_id == level.priority_terminal_id)
        variants = [
            subset
            for count in range(1, len(level.terminals))
            for subset in combinations(level.terminals, count)
            if sum(t.value for t in subset) >= level.quota
        ]
        assert any(all(t is not selected for t in subset) for subset in variants)
        assert any(any(t is selected for t in subset) for subset in variants)
        if tier >= 4:
            assert any(len(g.patrol) > 4 for g in level.guards if g.grade == GuardGrade.INTERCEPTOR)
            sentry = next(g for g in level.guards if g.grade == GuardGrade.ELITE)
            watch = sentry.patrol[1] - sentry.position
            assert math.hypot(*watch) >= TILE_SIZE
            heading = math.atan2(float(watch[1]), float(watch[0]))
            for protected in (level.spawn, level.extraction, *(t.position for t in level.terminals)):
                dx, dy = map(float, protected - sentry.position)
                offset = (math.atan2(dy, dx) - heading + math.pi) % math.tau - math.pi
                assert math.hypot(dx, dy) > 223.0 or abs(offset) > 0.7 + math.acos(GUARD_VISION_COSINE)


def test_both_doctrines_and_a_real_new_seam_exist():
    levels = [OpsLevelGenerator().generate(seed=seed, tier=6) for seed in range(12)]
    assert {l.doctrine for l in levels} == {"relay", "crosswatch"}
    assert any(l.bypass_doors for l in levels)


def test_classic_remains_default_in_released_generator_and_ops_can_fall_back():
    original = LevelGenerator().generate(seed=179, tier=6)
    classic = OpsLevelGenerator().generate(seed=179, tier=6, ruleset="classic")
    assert type(classic) is type(original)
    assert hashlib.sha256(classic.grid.tobytes()).digest() == hashlib.sha256(original.grid.tobytes()).digest()
    assert classic.doors == original.doors
    with pytest.raises(ValueError, match="unknown Ghostline ruleset"):
        OpsLevelGenerator().generate(seed=179, tier=6, ruleset="typo")


def test_ops_archetypes_change_both_room_graphs_and_walkable_silhouettes():
    layouts = {}
    for seed, expected in ((1, "circuit"), (10, "switchback"), (4, "hub")):
        generator = OpsLevelGenerator()
        level = generator.generate(seed=seed, tier=6)
        assert level.layout_archetype == expected
        assert level.layout_axis in ("horizontal", "vertical")
        assert level.baffle_tiles
        assert set(level.baffle_tiles).isdisjoint(blocked(level))
        for x, y in level.baffle_tiles:
            assert level.grid[y, x] == Tile.WALL
        rooms = {generator.room_at_tile(level.rooms, point) for point in level.baffle_tiles}
        for room_id in rooms:
            room = level.rooms[room_id]
            obstacles = blocked(level) | {d.tile for d in level.doors}
            floor = {
                (x, y)
                for y in range(room.y + 1, room.y + ROOM_HEIGHT_TILES)
                for x in range(room.x + 1, room.x + ROOM_WIDTH_TILES)
                if (x, y) not in obstacles and level.grid[y, x] != Tile.WALL
            }
            assert flood_fill(level.grid, min(floor), obstacles) == floor
        edge_signature = frozenset((d.room_a, d.room_b) for d in level.doors)
        layouts[expected] = edge_signature, frozenset(level.baffle_tiles)
    assert len({edges for edges, _ in layouts.values()}) == 3
    assert len({walls for _, walls in layouts.values()}) == 3
