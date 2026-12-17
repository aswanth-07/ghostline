"""Versioned tactical contracts; the released generator remains byte-identical."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass, fields

import numpy as np

from ghostline.config import ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TIERS
from ghostline.generation import MIN_GRAPH_LOOPS, LevelGenerator, world_to_tile
from ghostline.ops_encounters import stage_ops_encounters
from ghostline.types import Door, GeneratedLevel, Tile


@dataclass
class OpsGeneratedLevel(GeneratedLevel):
    ruleset: str = "ops"
    doctrine: str = "orientation"
    bypass_doors: tuple[tuple[int, int], ...] = ()
    priority_terminal_id: int | None = None
    attempt: int = 0
    layout_archetype: str = "circuit"
    layout_axis: str = "horizontal"
    baffle_tiles: tuple[tuple[int, int], ...] = ()


LAYOUT_ARCHETYPES = ("circuit", "switchback", "hub")
LAYOUT_DOMAIN = 0x4F50534D  # "OPSM": an independent RNG stream for the map identity.

_SPECIALIST = frozenset(("security", "server", "vault"))


def _distances(
    adjacency: dict[int, list[int]], start: int, omit: tuple[int, int] | None = None
) -> dict[int, int]:
    distance = {start: 0}
    queue = deque([start])
    while queue:
        room = queue.popleft()
        for nxt in adjacency[room]:
            if nxt in distance or omit in ((room, nxt), (nxt, room)):
                continue
            distance[nxt] = distance[room] + 1
            queue.append(nxt)
    return distance


def _blocked(level: GeneratedLevel) -> set[tuple[int, int]]:
    return {
        (p.tile_x + dx, p.tile_y + dy)
        for p in level.props
        if p.blocking
        for dx in range(p.width)
        for dy in range(p.height)
    }


def _door_approaches(level: GeneratedLevel, door: Door) -> tuple[tuple[int, int], tuple[int, int]]:
    x, y = door.tile
    if level.rooms[door.room_a].row == level.rooms[door.room_b].row:
        return (x - 1, y), (x + 1, y)
    return (x, y - 1), (x, y + 1)


class OpsLevelGenerator(LevelGenerator):
    """Opt-in generator with tactical encounters and route guarantees."""

    def generate(self, *, seed: int, tier: int, ruleset: str = "ops") -> GeneratedLevel:
        if ruleset == "classic":
            return LevelGenerator().generate(seed=seed, tier=tier)
        if ruleset != "ops":
            raise ValueError(f"unknown Ghostline ruleset: {ruleset}")
        if tier not in TIERS:
            raise ValueError(f"tier must be 1..6, got {tier}")
        layout_seed = int(np.random.SeedSequence([seed, tier, LAYOUT_DOMAIN]).generate_state(1)[0])
        layout_rng = np.random.default_rng(layout_seed)
        archetype = LAYOUT_ARCHETYPES[int(layout_rng.integers(0, len(LAYOUT_ARCHETYPES)))]
        axis = "vertical" if layout_rng.integers(0, 2) else "horizontal"
        for attempt in range(32):
            attempt_seed = int(np.random.SeedSequence([seed, tier, attempt]).generate_state(1)[0])
            rng = np.random.default_rng(attempt_seed)
            classic = self._build(seed=seed, tier=tier, rng=rng)
            doctrine = "orientation" if tier == 1 else "watch" if tier == 2 else (
                "crosswatch" if rng.integers(0, 2) else "relay"
            )
            level = OpsGeneratedLevel(
                **{field.name: getattr(classic, field.name) for field in fields(GeneratedLevel)},
                doctrine=doctrine,
                attempt=attempt,
                layout_archetype=archetype,
                layout_axis=axis,
            )
            blocked = _blocked(level)
            if not self._stage_topology(level, blocked, rng):
                continue
            if not self._stage_baffles(level, blocked, rng):
                continue
            self._stage_objectives(level)
            if not stage_ops_encounters(level, blocked, rng, self):
                continue
            if self.validate(level) and self._validate_routes(level, blocked):
                return level
        raise RuntimeError(f"could not generate a valid ops tier {tier} level for seed {seed}")

    def _stage_topology(
        self, level: OpsGeneratedLevel, blocked: set[tuple[int, int]], rng: np.random.Generator
    ) -> bool:
        """Draw real door junctions, touring routes and short cuts on authored rooms."""
        by_coords = {(r.column, r.row): r for r in level.rooms}
        max_col, max_row = max(c for c, _ in by_coords), max(r for _, r in by_coords)
        security = [world_to_tile(camera.position) for camera in level.cameras]
        horizontal = level.layout_axis == "horizontal"
        handed = int(rng.integers(0, 2))
        transverse_end = max_row if horizontal else max_col
        longitudinal_end = max_col if horizontal else max_row
        center = (transverse_end + handed) // 2
        midpoint = (longitudinal_end + handed) // 2

        ranked: list[tuple[int, int, Door]] = []
        for room in level.rooms:
            for across_columns, col, row, x, y in (
                (True, room.column + 1, room.row, room.x + ROOM_WIDTH_TILES, room.y + ROOM_HEIGHT_TILES // 2),
                (False, room.column, room.row + 1, room.x + ROOM_WIDTH_TILES // 2, room.y + ROOM_HEIGHT_TILES),
            ):
                neighbour = by_coords.get((col, row))
                if neighbour is None:
                    continue
                perimeter = room.row in (0, max_row) if across_columns else room.column in (0, max_col)
                along = across_columns == horizontal
                long = room.column if horizontal else room.row
                short = room.row if horizontal else room.column
                if level.layout_archetype == "circuit":
                    priority = 5 if perimeter else 1
                elif level.layout_archetype == "switchback":
                    # Blend long uninterrupted lanes with staggered end crossings.
                    turn_at = longitudinal_end if (short + handed) % 2 else 0
                    priority = 5 if along or long == turn_at else (2 if long in (0, longitudinal_end) else 0)
                else:
                    # A high-degree junction with local branches and optional loops.
                    priority = (5 if short == center else 1) if along else (5 if long == midpoint else 2)

                # Real apertures slide along each shared wall, then fall back
                # to the centre when a bevel would intersect props or security.
                offsets = (1, -1, 2, -2)
                first = int(rng.integers(0, len(offsets)))
                tie = int(rng.integers(0, 2**31))
                for delta in (*offsets[first:], *offsets[:first], 0):
                    tile = (x, y + delta) if across_columns else (x + delta, y)
                    door = Door(tile, room.room_id, neighbour.room_id)
                    if any(abs(tile[0] - sx) + abs(tile[1] - sy) <= 2 for sx, sy in security):
                        continue
                    if all(self._walkable(level.grid, blocked, cell) for cell in _door_approaches(level, door)):
                        ranked.append((-priority, tie, door))
                        break

        ranked.sort(key=lambda entry: (entry[0], entry[1], entry[2].room_a, entry[2].room_b))
        parents = list(range(len(level.rooms)))

        def root(room: int) -> int:
            while parents[room] != room:
                parents[room] = parents[parents[room]]
                room = parents[room]
            return room

        tree, optional = [], []
        for _, _, door in ranked:
            a, b = root(door.room_a), root(door.room_b)
            if a != b:
                tree.append(door)
                parents[b] = a
            else:
                optional.append(door)
        if len(tree) != len(level.rooms) - 1:
            return False
        for door in level.doors:
            x, y = door.tile
            level.grid[y, x] = Tile.WALL
        level.doors = []
        level.adjacency = {room.room_id: [] for room in level.rooms}
        loop_target = MIN_GRAPH_LOOPS[level.tier] + int(level.tier >= 3 and level.layout_archetype == "hub")
        for door in tree + optional[:loop_target]:
            self._open_door(level, door)
        return level.tier == 1 or self._open_bypasses(level, optional[loop_target:])

    @staticmethod
    def _open_door(level: OpsGeneratedLevel, door: Door) -> None:
        x, y = door.tile
        level.grid[y, x] = Tile.DOOR
        level.doors.append(door)
        level.adjacency[door.room_a].append(door.room_b)
        level.adjacency[door.room_b].append(door.room_a)

    def _open_bypasses(self, level: OpsGeneratedLevel, candidates: list[Door]) -> bool:
        """Bypass each door whose loss would otherwise block exfil completely."""
        extraction = len(level.rooms) - 1
        additions = []
        while True:
            cuts = [
                _distances(level.adjacency, 0, (door.room_a, door.room_b))
                for door in level.doors
            ]
            cuts = [side for side in cuts if extraction not in side]
            if not cuts:
                level.bypass_doors = tuple(additions)
                return True
            # Add the seam that eliminates the most current single-door cuts.
            # The same seed-ranked seam order breaks ties in Python and JS.
            def score(door: Door) -> int:
                return sum((door.room_a in side) != (door.room_b in side) for side in cuts)

            if not candidates:
                return False
            door = max(candidates, key=score)
            if not score(door):
                return False
            candidates.remove(door)
            self._open_door(level, door)
            additions.append(door.tile)

    def _stage_baffles(
        self, level: OpsGeneratedLevel, blocked: set[tuple[int, int]], rng: np.random.Generator
    ) -> bool:
        """Create physical cover while preserving every room's walkable component."""
        if level.tier == 1:
            return True
        motifs = {
            "circuit": ((-1, 0), (0, 0), (1, 0)),
            "switchback": ((-1, 0), (0, 0), (0, 1)),
            "hub": ((-1, 0), (0, 0), (1, 0), (0, 1)),
        }
        motif = motifs[level.layout_archetype]
        vertical = level.layout_axis == "vertical"
        rooms = level.rooms[1:-1].copy()
        rng.shuffle(rooms)
        security = [world_to_tile(camera.position) for camera in level.cameras]
        essential = [
            *security, world_to_tile(level.spawn), world_to_tile(level.extraction),
            *(world_to_tile(node.position) for node in level.terminals),
        ]
        placed = []
        budget = level.tier // 2
        for room in rooms:
            anchors = [(x, y) for y in (3, 4, 5) for x in (3, 5, 7)]
            rng.shuffle(anchors)
            mirrored = -1 if rng.integers(0, 2) else 1
            walk = {
                (x, y) for y in range(room.y + 1, room.y + ROOM_HEIGHT_TILES)
                for x in range(room.x + 1, room.x + ROOM_WIDTH_TILES)
                if self._walkable(level.grid, blocked, (x, y))
            }
            for cx, cy in anchors:
                walls = [
                    (room.x + cx + (dy * mirrored if vertical else dx),
                     room.y + cy + (dx if vertical else dy * mirrored))
                    for dx, dy in motif
                ]
                if any(p not in walk for p in walls):
                    continue
                if any(abs(x - tx) + abs(y - ty) <= 1 for x, y in walls for tx, ty in essential):
                    continue
                floor = walk.difference(walls)
                seen = {min(floor)}
                queue = deque(seen)
                while queue:
                    x, y = queue.popleft()
                    for p in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                        if p in floor and p not in seen:
                            seen.add(p)
                            queue.append(p)
                if len(seen) != len(floor):
                    continue
                for x, y in walls:
                    level.grid[y, x] = Tile.WALL
                placed.extend(walls)
                budget -= 1
                break
            if budget == 0:
                break
        level.baffle_tiles = tuple(placed)
        return bool(placed)

    def _stage_objectives(self, level: OpsGeneratedLevel) -> None:
        if level.tier < 3:
            return
        distance = _distances(level.adjacency, 0)
        by_depth = sorted(
            level.terminals,
            key=lambda terminal: (
                distance[room_id := self.room_at_tile(level.rooms, world_to_tile(terminal.position))],
                level.rooms[room_id].role in _SPECIALIST,
                -terminal.terminal_id,
            ),
        )
        priority = by_depth[-1]
        level.priority_terminal_id = priority.terminal_id
        by_depth[0].value = 1
        priority.value = 2 if level.tier == 3 else 3
        for terminal in by_depth[1:-1]:
            terminal.value = 2
        # The deep node makes a shorter quota possible but is never mandatory.
        # Top up the next-deepest alternatives only when that is necessary.
        supply = sum(terminal.value for terminal in by_depth[:-1])
        for terminal in reversed(by_depth[:-1]):
            if supply >= level.quota:
                break
            extra = min(3 - terminal.value, level.quota - supply)
            terminal.value += extra
            supply += extra
        for terminal in level.terminals:
            terminal.hack_seconds = 0.78 + 0.22 * terminal.value

    def _validate_routes(self, level: OpsGeneratedLevel, blocked: set[tuple[int, int]]) -> bool:
        """Validate the room graph on floor geometry, not just logical doors."""
        if level.tier == 1:
            return True
        entrances: dict[int, list[tuple[int, int]]] = {room.room_id: [] for room in level.rooms}
        for door in level.doors:
            a, b = _door_approaches(level, door)
            entrances[door.room_a].append(a)
            entrances[door.room_b].append(b)
        entrances[0].append(world_to_tile(level.spawn))
        entrances[len(level.rooms) - 1].append(world_to_tile(level.extraction))
        for room in level.rooms:
            required = entrances[room.room_id]
            seen = {required[0]}
            queue = deque(seen)
            while queue:
                x, y = queue.popleft()
                for p in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                    if p in seen or not (room.x < p[0] < room.x + ROOM_WIDTH_TILES
                                         and room.y < p[1] < room.y + ROOM_HEIGHT_TILES):
                        continue
                    if self._walkable(level.grid, blocked, p):
                        seen.add(p)
                        queue.append(p)
            if not all(tile in seen for tile in required):
                return False
        return True
