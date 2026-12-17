"""Opt-in Gymnasium environment for the Ghostline Ops rules.

The published benchmark keeps its exact simulator and checkpoint fingerprint.
Ops currently preserves tensor dimensions and action encoding so a classic
policy can be evaluated as a transfer baseline, not as an Ops champion.
"""
from __future__ import annotations

import hashlib
import math
from pathlib import Path
from typing import Any

import numpy as np

from ghostline.config import LOCAL_GRID_SIZE, PLAYER_PERCEPTION_DISTANCE, RAY_COUNT, TILE_SIZE
from ghostline.env import GhostlineEnv
from ghostline.generation import world_to_tile
from ghostline.onnx_contract import environment_fingerprint
from ghostline.ops_simulation import GhostlineOpsSimulation
from ghostline.simulation import angle_vector, norm
from ghostline.types import Tile

OPS_ENVIRONMENT_ID = "GhostlineOps-v0"
OPS_RULESET = "ops"
# Runtime mechanics only. Add imported layout/encounter helpers and any
# mechanics data here; do not add training, reporting or presentation files.
OPS_EXTRA_SOURCE = (
    "ops_env.py",
    "ops_simulation.py",
    "ops_generation.py",
    "ops_encounters.py",
)
OPS_FINGERPRINT_SCHEMA = b"ghostline-ops-source-contract-v2"
_LOCAL_OFFSETS = np.arange(LOCAL_GRID_SIZE) - LOCAL_GRID_SIZE // 2
_RAY_DIRECTIONS = np.stack([angle_vector(float(a)) for a in np.linspace(0, math.tau, RAY_COUNT, endpoint=False)])
_RAY_DISTANCES = np.arange(1, 41, dtype=np.float32) * 8
_RAY_OFFSETS = _RAY_DIRECTIONS[:, None, :] * _RAY_DISTANCES[None, :, None]
_RAY_FRACTIONS = _RAY_DISTANCES / PLAYER_PERCEPTION_DISTANCE


def ops_environment_fingerprint(package: Path | None = None) -> str:
    """Bind learned artifacts to inherited mechanics and all Ops runtime inputs."""
    package = package or Path(__file__).resolve().parent
    digest = hashlib.sha256(OPS_FINGERPRINT_SCHEMA + b"\0" + OPS_ENVIRONMENT_ID.encode())
    digest.update(bytes.fromhex(environment_fingerprint(package)))
    for name in OPS_EXTRA_SOURCE:
        source = (package / name).read_bytes().replace(b"\r\n", b"\n").replace(b"\r", b"\n")
        digest.update(b"\0" + name.encode() + b"\0")
        digest.update(len(source).to_bytes(8, "big"))
        digest.update(source)
    return digest.hexdigest()


class GhostlineOpsEnv(GhostlineEnv):
    """Player-equivalent observations and fixed 10 Hz decisions on Ops levels."""

    def __init__(self, *, render_mode: str | None = None, seed: int = 0, tier: int = 1):
        super().__init__(render_mode=render_mode, seed=seed, tier=tier)
        self.sim = GhostlineOpsSimulation(seed=self.initial_seed, tier=self.tier)
        self._distance_cache.clear()
        self._trace_history = [self.sim.trace]
        self._previous_potential = self._mission_potential()

    def reset(self, *, seed: int | None = None, options: dict[str, Any] | None = None):
        if (options or {}).get("training_lesson", 0):
            raise ValueError("Classic scripted lessons are not part of the Ghostline Ops contract")
        return super().reset(seed=seed, options=options)

    def _info(self) -> dict[str, Any]:
        return super()._info() | {"contract": OPS_ENVIRONMENT_ID, "ruleset": OPS_RULESET}

    def telemetry(self) -> dict[str, Any]:
        return super().telemetry() | {"contract": OPS_ENVIRONMENT_ID, "ruleset": OPS_RULESET}

    def _blocked_map(self) -> np.ndarray:
        blocked = self.sim.level.grid == Tile.WALL
        for x, y in self.sim._blocked_tiles:
            if 0 <= y < blocked.shape[0] and 0 <= x < blocked.shape[1]:
                blocked[y, x] = True
        return blocked

    def _local_grid(self, visible_positions: list[tuple[np.ndarray, float]]) -> np.ndarray:
        # The same view as the classic scalar implementation, without running
        # 225 Python tile iterations for every training observation.
        sim = self.sim
        size, half = LOCAL_GRID_SIZE, LOCAL_GRID_SIZE // 2
        px, py = world_to_tile(sim.player)
        height, width = sim.level.grid.shape
        tx, ty = px + _LOCAL_OFFSETS[None, :], py + _LOCAL_OFFSETS[:, None]
        valid = (0 <= tx) & (tx < width) & (0 <= ty) & (ty < height)
        indices = np.clip(ty, 0, height - 1), np.clip(tx, 0, width - 1)
        tiles = sim.level.grid[indices]
        result = np.zeros((8, size, size), dtype=np.float32)
        result[0] = valid & (tiles != Tile.WALL)
        result[1] = ~valid | self._blocked_map()[indices]
        result[2] = valid & (tiles == Tile.DOOR)
        result[3] = valid & sim.explored[indices]

        def put(channel: int, position: np.ndarray, value: float, *, allow_outside: bool = False):
            x, y = world_to_tile(position)
            lx, ly = x - px + half, y - py + half
            if 0 <= lx < size and 0 <= ly < size and (allow_outside or valid[ly, lx]):
                result[channel, ly, lx] = max(result[channel, ly, lx], value)

        for terminal in sim.level.terminals:
            if not terminal.completed:
                put(4, terminal.position, 1.0)
        if sim.quota_met:
            put(5, sim.level.extraction, 1.0)
        for position, danger in visible_positions:
            put(6, position, danger, allow_outside=True)
        result[7, half, half] = 1.0
        return result

    def _rays(self, visible_positions: list[tuple[np.ndarray, float]]) -> np.ndarray:
        sim = self.sim
        height, width = sim.level.grid.shape
        tiles = np.floor_divide(sim.player + _RAY_OFFSETS, TILE_SIZE).astype(np.intp)
        tx, ty = tiles[..., 0], tiles[..., 1]
        valid = (0 <= tx) & (tx < width) & (0 <= ty) & (ty < height)
        indices = np.clip(ty, 0, height - 1), np.clip(tx, 0, width - 1)
        stops = ~valid | self._blocked_map()[indices]
        # Padding implements the classic no-hit distance (390 px, not the
        # sampler's last 320 px); unknown on a blocking tile still counts.
        first_stop = np.argmax(np.pad(stops, ((0, 0), (0, 1)), constant_values=True), axis=1)
        before_or_at_wall = np.arange(_RAY_DISTANCES.size)[None, :] <= first_stop[:, None]
        unknown = valid & before_or_at_wall & ~sim.explored[indices]
        result = np.empty((RAY_COUNT, 3), dtype=np.float32)
        result[:, 0] = np.append(_RAY_FRACTIONS, np.float32(1))[first_stop]
        result[:, 1] = 0.0
        result[:, 2] = np.min(np.where(unknown, _RAY_FRACTIONS, 1.), axis=1)
        for position, pressure in visible_positions:
            delta = position - sim.player
            distance = norm(delta)
            if distance:
                toward = np.sum(_RAY_DIRECTIONS * (delta / distance), axis=1) > 0.94
                danger = pressure * (1.0 - min(1.0, distance / PLAYER_PERCEPTION_DISTANCE))
                result[toward, 1] = np.maximum(result[toward, 1], danger)
        return result
