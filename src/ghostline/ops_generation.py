"""Versioned tactical contracts; the released generator remains byte-identical."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass, fields

import numpy as np

from ghostline.config import ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TIERS
from ghostline.generation import LevelGenerator, tile_center, world_to_tile
from ghostline.types import Door, GeneratedLevel, GuardGrade, Tile


@dataclass
class OpsGeneratedLevel(GeneratedLevel):
    ruleset: str = "ops"
    doctrine: str = "orientation"
    bypass_doors: tuple[tuple[int, int], ...] = ()
    priority_terminal_id: int | None = None
    attempt: int = 0


_SPECIALIST = frozenset(("security", "server", "vault"))
# Adding roles and route coverage, not increasing actor speeds or health.
_ROLES = {
    1: (0, 0),
    2: (0, 0),
    3: (1, 0),
    4: (1, 1),
    5: (1, 1),
    6: (2, 1),
}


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
            )
            blocked = _blocked(level)
            if tier > 1 and not self._open_bypasses(level, blocked):
                continue
            self._stage_objectives(level)
            self._stage_guards(level, blocked)
            if self.validate(level) and self._validate_routes(level, blocked):
                return level
        raise RuntimeError(f"could not generate a valid ops tier {tier} level for seed {seed}")

    def _open_bypasses(self, level: OpsGeneratedLevel, blocked: set[tuple[int, int]]) -> bool:
        """Bypass each door whose loss would otherwise block exfil completely."""
        by_coords = {(r.column, r.row): r for r in level.rooms}
        security = [world_to_tile(u.position) for u in [*level.guards, *level.cameras]]
        candidates = []
        for room in level.rooms:
            for col, row, tile in (
                (room.column + 1, room.row, (room.x + ROOM_WIDTH_TILES, room.y + ROOM_HEIGHT_TILES // 2)),
                (room.column, room.row + 1, (room.x + ROOM_WIDTH_TILES // 2, room.y + ROOM_HEIGHT_TILES)),
            ):
                neighbour = by_coords.get((col, row))
                if neighbour is None or level.grid[tile[1], tile[0]] != Tile.WALL:
                    continue
                door = Door(tile, room.room_id, neighbour.room_id)
                if not all(self._walkable(level.grid, blocked, cell) for cell in _door_approaches(level, door)):
                    continue
                if any(abs(tile[0] - x) + abs(tile[1] - y) <= 2 for x, y in security):
                    continue
                candidates.append(door)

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
            # Authored room order is a deterministic tie-break across platforms.
            def score(door: Door) -> int:
                return sum((door.room_a in side) != (door.room_b in side) for side in cuts)

            if not candidates:
                return False
            door = max(candidates, key=score)
            if not score(door):
                return False
            candidates.remove(door)
            level.grid[door.tile[1], door.tile[0]] = Tile.DOOR
            level.doors.append(door)
            level.adjacency[door.room_a].append(door.room_b)
            level.adjacency[door.room_b].append(door.room_a)
            additions.append(door.tile)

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

    def _stage_guards(self, level: OpsGeneratedLevel, blocked: set[tuple[int, int]]) -> None:
        if not level.guards:
            return
        extraction = len(level.rooms) - 1
        home = {
            guard.guard_id: self.room_at_tile(level.rooms, world_to_tile(guard.position))
            for guard in level.guards
        }
        priority = next(t for t in level.terminals if t.terminal_id == level.priority_terminal_id)
        priority_room = self.room_at_tile(level.rooms, world_to_tile(priority.position))
        distance = _distances(level.adjacency, priority_room)
        exfil_distance = _distances(level.adjacency, extraction)

        def pressure(room: int) -> tuple[int, int, int]:
            # Relay teams watch hub corridors toward exfil. Crosswatch guards
            # rotate toward the valuable optional node from different wings.
            degree = sum(n not in (0, extraction) for n in level.adjacency[room])
            if level.doctrine == "relay":
                return degree, -exfil_distance[room], -room
            return -distance[room], degree, -room

        sweepers, sentries = _ROLES[level.tier]
        roster = sorted(level.guards, key=lambda guard: (pressure(home[guard.guard_id]), -guard.guard_id), reverse=True)
        sentry_ids = {guard.guard_id for guard in roster[:sentries]}
        # Start the sweeper far from the stationary guard's post, favoring a
        # genuinely different zone rather than stacking a doorway.
        from_sentry = _distances(level.adjacency, home[roster[0].guard_id]) if sentries else {}
        available = sorted(
            roster[sentries:],
            key=lambda guard: (from_sentry.get(home[guard.guard_id], 0), pressure(home[guard.guard_id]), -guard.guard_id),
            reverse=True,
        )
        sweeper_ids = {guard.guard_id for guard in available[:sweepers]}
        door_tiles = {frozenset((d.room_a, d.room_b)): d.tile for d in level.doors}
        crossings: dict[frozenset[int], int] = {}
        for guard in sorted(level.guards, key=lambda g: (g.guard_id not in sweeper_ids, g.guard_id)):
            start = world_to_tile(guard.position)
            room = home[guard.guard_id]
            guard.grade = (
                GuardGrade.ELITE if guard.guard_id in sentry_ids else
                GuardGrade.INTERCEPTOR if guard.guard_id in sweeper_ids else GuardGrade.STANDARD
            )
            local = self._room_anchor(level.rooms[room], level.grid, blocked, away_from=start, prefer_far=True)
            route = [start, local]
            visited = {0, extraction, room}
            # Ops simulation reads the second waypoint as the sentry's watch
            # direction. Point it at an interior approach, never at spawn.
            legs = 2 if guard.grade == GuardGrade.INTERCEPTOR and level.tier >= 4 else 1
            if guard.grade == GuardGrade.ELITE:
                choices = [n for n in level.adjacency[room] if n not in visited]
                if choices:
                    target = max(choices, key=pressure)
                    route.insert(1, door_tiles[frozenset((room, target))])
            else:
                for _ in range(legs):
                    choices = [n for n in level.adjacency[room] if n not in visited]
                    if not choices:
                        break
                    target = max(
                        choices, key=lambda n: (-crossings.get(frozenset((room, n)), 0), *pressure(n))
                    )
                    seam = frozenset((room, target))
                    doorway = door_tiles[seam]
                    crossings[seam] = crossings.get(seam, 0) + 1
                    route += [doorway, self._room_anchor(
                        level.rooms[target], level.grid, blocked, away_from=doorway, prefer_far=False
                    )]
                    visited.add(target)
                    room = target
            # Classic geometry's validator expects at least 3 distinct points.
            if len(set(route)) < 3:
                local_room = level.rooms[room]
                sockets = [
                    (x, y)
                    for y in range(local_room.y + 1, local_room.y + ROOM_HEIGHT_TILES)
                    for x in range(local_room.x + 1, local_room.x + ROOM_WIDTH_TILES)
                    if (x, y) not in route and self._walkable(level.grid, blocked, (x, y))
                ]
                if sockets:
                    route.append(min(sockets, key=lambda p: abs(p[0] - local[0]) + abs(p[1] - local[1])))
            guard.patrol = [tile_center(tile) for tile in dict.fromkeys(route)]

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
