"""Spatial security encounter director for Ghostline Operations only.

Choose posts and beats together. Every role has a plausible assignment, but
neighbouring contracts do not inherit the same posts or doorway traffic.
"""
from __future__ import annotations

from collections import Counter, deque
from typing import TYPE_CHECKING

from ghostline.config import ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES
from ghostline.generation import GUARD_OBJECTIVE_CLEARANCE, flood_fill, tile_center, world_to_tile
from ghostline.types import GuardGrade, Tile

if TYPE_CHECKING:
    import numpy as np
    from ghostline.generation import LevelGenerator
    from ghostline.ops_generation import OpsGeneratedLevel


Point = tuple[int, int]
_DIRECTIONS = ((1, 0), (0, 1), (-1, 0), (0, -1))
_ROLE_COUNTS = {3: (1, 0), 4: (1, 1), 5: (1, 1), 6: (2, 1)}
_MASK = 0xFFFFFFFF
OPENING_POST_CLEARANCE = 10
OPENING_ROUTE_CLEARANCE = 7
POST_SEPARATION = 5


def _distance(a: Point, b: Point) -> int:
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def _seam(a: int, b: int) -> tuple[int, int]:
    return min(a, b), max(a, b)


def _jitter(salt: int, *keys: int) -> int:
    """Integer-only seeded tie-breaker, paired with JS Math.imul."""
    for key in keys:
        salt = ((salt ^ key) * 0x45D9F3B) & _MASK
        salt ^= salt >> 16
    return salt % 17


def _distances(adjacency: dict[int, list[int]], start: int) -> dict[int, int]:
    distances = {start: 0}
    queue = deque([start])
    while queue:
        room = queue.popleft()
        for next_room in adjacency[room]:
            if next_room not in distances:
                distances[next_room] = distances[room] + 1
                queue.append(next_room)
    return distances


def _square(p: Point) -> int:
    return p[0] ** 2 + p[1] ** 2


def _outside_watch(start: Point, heading: Point, objectives: list[Point]) -> bool:
    """Conservatively reserve direct hacking positions against a fixed cone."""
    fx, fy = heading[0] - start[0], heading[1] - start[1]
    for objective in objectives:
        dx, dy = objective[0] - start[0], objective[1] - start[1]
        distance_sq = _square((dx, dy))
        dot = dx * fx + dy * fy
        # Calm/watch max range is 223 px, covered by seven 32 px
        # tiles. The post oscillates by ±0.7 rad around a 0.62 cosine
        # cone, so include a margin beyond its worst ±1.602 rad fan.
        if distance_sq <= 49 and (dot >= 0 or 256 * dot * dot <= distance_sq * _square((fx, fy))):
            return False
    return True


def stage_ops_encounters(
    level: OpsGeneratedLevel,
    blocked: set[Point],
    rng: np.random.Generator,
    generator: LevelGenerator,
) -> bool:
    """Lay out the roster on the final traversable contract, or request retry."""
    if not level.guards:
        return True
    sweeper_count, sentry_count = _ROLE_COUNTS[level.tier]
    salt = int(rng.integers(0, 1 << 30))
    spawn, extraction = world_to_tile(level.spawn), world_to_tile(level.extraction)
    exfil = len(level.rooms) - 1
    forbidden_rooms = {0, exfil}
    terminals = [world_to_tile(terminal.position) for terminal in level.terminals]
    protected = [spawn, extraction, *terminals]
    camera_tiles = {world_to_tile(camera.position) for camera in level.cameras}
    priority = next((t for t in level.terminals if t.terminal_id == level.priority_terminal_id), level.terminals[0])
    priority_room = generator.room_at_tile(level.rooms, world_to_tile(priority.position))
    room_distance = {room.room_id: _distances(level.adjacency, room.room_id) for room in level.rooms}
    doors = {_seam(d.room_a, d.room_b): d.tile for d in level.doors}
    bypasses = set(level.bypass_doors)
    reachable = flood_fill(level.grid, spawn, blocked)
    geometry = getattr(level, "layout_archetype", "")
    sockets = {
        room.room_id: [
            (x, y)
            for y in range(room.y + 1, room.y + ROOM_HEIGHT_TILES)
            for x in range(room.x + 1, room.x + ROOM_WIDTH_TILES)
            if (x, y) in reachable
            and level.grid[y, x] != Tile.DOOR
            and _distance((x, y), spawn) >= OPENING_ROUTE_CLEARANCE
        ]
        for room in level.rooms if room.room_id not in forbidden_rooms
    }
    posts = {
        room: [
            tile for tile in points
            if tile not in camera_tiles
            and _distance(tile, spawn) >= OPENING_POST_CLEARANCE
            and min(_distance(tile, target) for target in protected) > GUARD_OBJECTIVE_CLEARANCE
            and all(_distance(tile, seam) >= 2 for seam in doors.values())
        ]
        for room, points in sockets.items()
    }
    neighbourhood = {
        room: [target for target in level.adjacency[room] if target in sockets
               and _distance(doors[_seam(room, target)], spawn) >= OPENING_ROUTE_CLEARANCE]
        for room in sockets
    }
    assignments: list[tuple[int, Point]] = []
    coverage: Counter[int] = Counter()
    crossings: Counter[Point] = Counter()
    roster = sorted(level.guards, key=lambda g: (_jitter(salt, g.guard_id, 17), g.guard_id))
    roles = [GuardGrade.ELITE] * sentry_count + [GuardGrade.INTERCEPTOR] * sweeper_count

    def pressure(room: int, grade: GuardGrade) -> int:
        degree = len(neighbourhood[room])
        from_priority = room_distance[priority_room][room]
        from_exit = room_distance[exfil][room]
        if grade == GuardGrade.ELITE:
            return 4 * degree - 9 * (from_exit if level.doctrine == "relay" else from_priority)
        if grade == GuardGrade.INTERCEPTOR:
            style = 5 if geometry == "hub" else 3
            return style * degree - 2 * from_priority
        return 3 * min(3, room_distance[0][room]) + int(degree > 0)

    def anchor(room: int, origin: Point, guard_id: int, desired: int, exclude: set[Point]) -> Point | None:
        options = (tile for tile in sockets[room] if tile not in exclude)
        return max(options, default=None, key=lambda tile: (
            -5 * abs(_distance(origin, tile) - desired)
            + _jitter(salt, guard_id, room, *tile)
            + sum((tile[0] + dx, tile[1] + dy) in reachable for dx, dy in _DIRECTIONS),
            -tile[1], -tile[0],
        ))

    for index, guard in enumerate(roster):
        grade = roles[index] if index < len(roles) else GuardGrade.STANDARD
        options = []
        for room, points in posts.items():
            separation = min((room_distance[room][used] for used, _ in assignments), default=2)
            pressure_score = pressure(room, grade) + 9 * min(separation, 3) - 30 * coverage[room]
            for tile in points:
                if any(_distance(tile, previous) < POST_SEPARATION for _, previous in assignments):
                    continue
                score = pressure_score + _jitter(salt, guard.guard_id, room, *tile)
                options.append((score, -room, -tile[1], -tile[0], room, tile))
        options.sort(reverse=True)
        route = []
        for _, _, _, _, home, start in options:
            if grade == GuardGrade.ELITE:
                possible = []
                for nxt in neighbourhood[home]:
                    seam = doors[_seam(home, nxt)]
                    if seam in bypasses or not 3 <= _distance(start, seam) <= 7:
                        continue
                    if _outside_watch(start, seam, protected):
                        possible.append((4 * pressure(nxt, grade) + _jitter(salt, guard.guard_id, *seam), seam))
                directions = [point for _, point in sorted(possible, reverse=True)]
                # If a doorway would put a terminal inside the fixed scan,
                # select a deliberately outward-looking local post instead.
                if not directions:
                    directions = sorted((
                        point for point in sockets[home]
                        if point != start and _outside_watch(start, point, protected)
                    ), key=lambda point: (-_jitter(salt, guard.guard_id, *point), point))
                if not directions:
                    continue
                route = [start, directions[0]]
            else:
                route = [start]
            break
        if not route:
            return False
        assignments.append((home, start))
        coverage[home] += 1
        local = anchor(home, start, guard.guard_id, 4, set(route))
        if local is not None:
            route.append(local)

        room = home
        visited = {home}
        legs = 2 if grade == GuardGrade.INTERCEPTOR and level.tier >= 4 else int(grade != GuardGrade.ELITE)
        for _ in range(legs):
            choices = [n for n in neighbourhood[room] if n not in visited and sockets[n]]
            if not choices:
                break

            def next_score(n: int) -> tuple[int, int]:
                door = doors[_seam(room, n)]
                return (
                    pressure(n, grade) - 34 * crossings[door] - 12 * coverage[n]
                    - 18 * int(door in bypasses) + _jitter(salt, guard.guard_id, room, n),
                    -n,
                )

            nxt = max(choices, key=next_score)
            door = doors[_seam(room, nxt)]
            target = anchor(nxt, door, guard.guard_id, 3, set(route))
            if target is None:
                break
            route.extend((door, target))
            crossings[door] += 1
            coverage[nxt] += 1
            visited.add(nxt)
            room = nxt
        if len(route) < 3:
            fallback = anchor(home, start, guard.guard_id, 5, set(route))
            if fallback is None:
                return False
            route.append(fallback)
        # Return over the same seams. Closing the patrol with a global path
        # would let a guard cut back through the safe opening wing.
        if len(visited) > 1:
            route.extend(reversed(route[1:-1]))
        guard.grade = grade
        guard.position = tile_center(start)
        guard.patrol = [tile_center(tile) for tile in route]
    return True
