"""Vectorized observation builders that reproduce the released observation bytes.

``GhostlineEnv`` builds its local grid and its 24 perception rays with Python
loops, which made observation construction 65-85% of every environment step.
This mixin computes the same arrays with NumPy.  Every value is produced by the
same float32/float64 operations in the same order as the released code, so the
result is bit-identical; ``tests/test_stealth.py`` checks that against the
released environment on every level.

The released modules stay untouched: this file only overrides two methods in a
subclass, so the environment fingerprint and the published model are unchanged.
"""

from __future__ import annotations

import math
from typing import Any

import numpy as np

from ghostline.config import (
    LOCAL_GRID_SIZE,
    MAX_TARGETS,
    PLAYER_PERCEPTION_DISTANCE,
    RAY_COUNT,
    TILE_SIZE,
)
from ghostline.env import GhostlineEnv
from ghostline.generation import world_to_tile
from ghostline.simulation import angle_vector, norm
from ghostline.types import GuardGrade, Tile

_RAY_STEPS = 40
_RAY_STEP_PIXELS = 8.0
# float32 copies of ``step * 8.0`` (exact integers) so ``direction * distance``
# matches the released ``float32 array * Python float`` product bit for bit.
_RAY_DISTANCES_F32 = (np.arange(1, _RAY_STEPS + 1, dtype=np.float32) * np.float32(_RAY_STEP_PIXELS))
# The released code divides Python floats; keep the same float64 values.
_RAY_DISTANCES_F64 = [step * _RAY_STEP_PIXELS for step in range(1, _RAY_STEPS + 1)]
_RAY_DIRECTIONS = np.stack(
    [angle_vector(float(angle)) for angle in np.linspace(0.0, math.tau, RAY_COUNT, endpoint=False)]
)
# Danger uses ``np.dot(unit, direction) > 0.94``.  The vectorized product can
# differ from ``np.dot`` in the last bit, so any ray within this margin of the
# threshold is re-evaluated with the released expression.
_DOT_RECHECK_MARGIN = 1e-4


class _StaticLevelArrays:
    """Per-level tile masks; the simulation never edits the grid after reset."""

    __slots__ = ("level", "padded_open", "padded_solid", "padded_door", "blocking")

    def __init__(self, sim: Any) -> None:
        grid = sim.level.grid
        half = LOCAL_GRID_SIZE // 2
        walls = grid == Tile.WALL
        blocked = np.zeros(grid.shape, dtype=bool)
        height, width = grid.shape
        for x, y in sim._blocked_tiles:
            if 0 <= y < height and 0 <= x < width:
                blocked[y, x] = True
        self.level = sim.level
        pad = ((half, half), (half, half))
        self.padded_open = np.pad(~walls, pad, constant_values=False)
        self.padded_solid = np.pad(walls | blocked, pad, constant_values=True)
        self.padded_door = np.pad(grid == Tile.DOOR, pad, constant_values=False)
        # Ray occlusion: ``tile in _blocked_tiles or grid == 1`` (WALL == 1).
        self.blocking = blocked | (grid == 1)


def _clip1(value: Any) -> Any:
    """``np.clip(value, -1.0, 1.0)`` for one scalar without the dispatch cost.

    Comparisons are exact, so the returned scalar (and its float32 cast) is the
    same value ``np.clip`` would produce.
    """

    if value < -1.0:
        return -1.0
    if value > 1.0:
        return 1.0
    return value


class FastObservationMixin:
    """Drop-in replacements for the released observation builders.

    Overrides ``_local_grid``, ``_rays``, ``_targets`` and ``_entity_record``.
    """

    _fast_static: _StaticLevelArrays | None = None

    def _fast_arrays(self) -> _StaticLevelArrays:
        static = self._fast_static
        if static is None or static.level is not self.sim.level:
            static = _StaticLevelArrays(self.sim)
            self._fast_static = static
        return static

    def _local_grid(self, visible_positions: list[tuple[np.ndarray, float]]) -> np.ndarray:
        sim = self.sim
        size = LOCAL_GRID_SIZE
        half = size // 2
        static = self._fast_arrays()
        px, py = world_to_tile(sim.player)
        height, width = sim.level.grid.shape
        result = np.zeros((8, size, size), dtype=np.float32)
        # Padded coordinates: tile (tx, ty) sits at (tx + half, ty + half).
        x0, y0 = px, py
        window = (slice(y0, y0 + size), slice(x0, x0 + size))
        if 0 <= x0 and 0 <= y0 and x0 + size <= width + 2 * half and y0 + size <= height + 2 * half:
            result[0] = static.padded_open[window]
            result[1] = static.padded_solid[window]
            result[2] = static.padded_door[window]
            explored = np.pad(sim.explored, ((half, half), (half, half)), constant_values=False)
            result[3] = explored[window]
        else:  # The runner can never stand this far outside the map; keep a safe path.
            return GhostlineEnv._local_grid(self, visible_positions)
        for terminal in sim.level.terminals:
            if terminal.completed:
                continue
            tx, ty = world_to_tile(terminal.position)
            lx, ly = tx - px + half, ty - py + half
            if 0 <= lx < size and 0 <= ly < size and 0 <= tx < width and 0 <= ty < height:
                result[4, ly, lx] = 1.0
        if sim.quota_met:
            tx, ty = world_to_tile(sim.level.extraction)
            lx, ly = tx - px + half, ty - py + half
            if 0 <= lx < size and 0 <= ly < size and 0 <= tx < width and 0 <= ty < height:
                result[5, ly, lx] = 1.0
        result[7, half, half] = 1.0
        for entity_pos, dangerous in visible_positions:
            tx, ty = world_to_tile(entity_pos)
            lx, ly = tx - px + half, ty - py + half
            if 0 <= lx < size and 0 <= ly < size:
                result[6, ly, lx] = max(result[6, ly, lx], dangerous)
        return result

    def _rays(self, visible_positions: list[tuple[np.ndarray, float]]) -> np.ndarray:
        sim = self.sim
        static = self._fast_arrays()
        max_distance = PLAYER_PERCEPTION_DISTANCE
        height, width = sim.level.grid.shape
        player = sim.player
        # (rays, steps, 2) sample points, float32 exactly as the released loop.
        points = player + _RAY_DIRECTIONS[:, None, :] * _RAY_DISTANCES_F32[None, :, None]
        tiles = np.floor_divide(points, TILE_SIZE).astype(np.int64)
        tx, ty = tiles[..., 0], tiles[..., 1]
        outside = (ty < 0) | (ty >= height) | (tx < 0) | (tx >= width)
        cx, cy = np.clip(tx, 0, width - 1), np.clip(ty, 0, height - 1)
        blocking = static.blocking[cy, cx] & ~outside
        unexplored = ~sim.explored[cy, cx] & ~outside
        stop = outside | blocking
        any_stop = stop.any(axis=1)
        first_stop = np.where(any_stop, stop.argmax(axis=1), _RAY_STEPS)
        result = np.zeros((RAY_COUNT, 3), dtype=np.float32)
        step_index = np.arange(_RAY_STEPS)[None, :]
        # Unexplored samples count up to and including a blocking stop, but not
        # an out-of-bounds stop (the released loop breaks before that check).
        counted = (step_index < first_stop[:, None]) | (
            (step_index == first_stop[:, None]) & blocking
        )
        unexplored_counted = unexplored & counted
        has_unexplored = unexplored_counted.any(axis=1)
        first_unexplored = unexplored_counted.argmax(axis=1)

        entity_terms = []
        for entity_pos, pressure in visible_positions:
            delta = entity_pos - player
            distance = norm(delta)
            if not distance:
                continue
            unit = delta / distance
            dots = unit[0] * _RAY_DIRECTIONS[:, 0] + unit[1] * _RAY_DIRECTIONS[:, 1]
            hits = dots > 0.94
            borderline = np.abs(dots - 0.94) < _DOT_RECHECK_MARGIN
            for index in np.flatnonzero(borderline):
                hits[index] = float(np.dot(unit, _RAY_DIRECTIONS[index])) > 0.94
            entity_terms.append((hits, pressure * (1.0 - min(1.0, distance / max_distance))))

        for index in range(RAY_COUNT):
            stop_at = int(first_stop[index])
            geometry_distance = _RAY_DISTANCES_F64[stop_at] if stop_at < _RAY_STEPS else max_distance
            explored_fraction = 1.0
            if has_unexplored[index]:
                explored_fraction = min(1.0, _RAY_DISTANCES_F64[int(first_unexplored[index])] / max_distance)
            danger = 0.0
            for hits, value in entity_terms:
                if hits[index]:
                    danger = max(danger, value)
            result[index] = (geometry_distance / max_distance, danger, explored_fraction)
        return result

    def _targets(self) -> tuple[np.ndarray, np.ndarray]:
        sim = self.sim
        result = np.zeros((MAX_TARGETS, 10), dtype=np.float32)
        mask = np.zeros(MAX_TARGETS, dtype=np.int8)
        world_width, world_height = sim.level.world_width, sim.level.world_height
        for index, terminal in enumerate(sim.level.terminals[:MAX_TARGETS]):
            delta = terminal.position - sim.player
            path_distance, next_delta = self._path_features(terminal.position)
            row = np.asarray(
                [
                    terminal.value / 3.0 * 2.0 - 1.0,
                    float(terminal.completed) * 2.0 - 1.0,
                    min(1.0, terminal.progress / terminal.hack_seconds) * 2.0 - 1.0,
                    _clip1(delta[0] / world_width),
                    _clip1(delta[1] / world_height),
                    min(1.0, norm(delta) / 900.0) * 2.0 - 1.0,
                    min(1.0, path_distance / 1400.0) * 2.0 - 1.0,
                    _clip1(next_delta[0] / (TILE_SIZE * 2)),
                    _clip1(next_delta[1] / (TILE_SIZE * 2)),
                    min(1.0, terminal.hack_seconds / 3.0) * 2.0 - 1.0,
                ],
                dtype=np.float32,
            )
            np.clip(row, -1.0, 1.0, out=row)
            result[index] = row
            mask[index] = 1
        return result, mask

    def _entity_record(
        self,
        kind: int,
        delta: np.ndarray,
        velocity: np.ndarray,
        facing: float | None,
        alert: float,
        confidence: float,
        grade: GuardGrade,
    ) -> np.ndarray:
        types = [-1.0, -1.0, -1.0]
        types[kind] = 1.0
        facing_sin = 0.0 if facing is None else math.sin(facing)
        facing_cos = 0.0 if facing is None else math.cos(facing)
        grade_value = float(grade) - 1.0 if kind == 0 else -1.0
        clipped_alert = 0.0 if alert < 0.0 else (1.0 if alert > 1.0 else alert)
        raw = np.asarray(
            [
                *types,
                _clip1(delta[0] / PLAYER_PERCEPTION_DISTANCE),
                _clip1(delta[1] / PLAYER_PERCEPTION_DISTANCE),
                min(1.0, norm(delta) / PLAYER_PERCEPTION_DISTANCE) * 2.0 - 1.0,
                _clip1(velocity[0] / 120.0),
                _clip1(velocity[1] / 120.0),
                facing_sin,
                facing_cos,
                clipped_alert * 2.0 - 1.0,
                confidence * 2.0 - 1.0,
                grade_value,
            ],
            dtype=np.float32,
        )
        np.clip(raw, -1.0, 1.0, out=raw)
        return raw
