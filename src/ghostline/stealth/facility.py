"""Facility layout generator (map v2).

The released generator (``ghostline.generation``) lays every contract out as a
fixed lattice of identical 10x8 boxes joined by one-tile doors at wall
midpoints.  It is readable, but it looks like a spreadsheet and offers almost
no route choice.  This module builds the same contracts (same tiers, counts,
quota, timers and security budget) on a facility plan instead:

* a two-tile main hall runs across the building, with cross halls (some of
  them narrow service corridors) cutting through the wings;
* the wings are split into rooms of different sizes, so there are big labs
  and server halls next to small offices, closets and vaults;
* rooms open onto the halls through doors at varied positions, some of them
  double doors, and rooms link to each other through side doors, which gives
  a quiet route through the rooms next to the fast, watched route down the
  halls;
* every room is furnished by role: desk rows, server aisles, lab benches,
  security consoles, vault cases, plant and locker cover along the halls;
* spawn and extraction sit in rooms on the outside of the building, far apart
  and in a different place every seed;
* from Level 2 up every contract has at least two door-disjoint routes from
  spawn to extraction, so no single door or guard can force a detection.

The output is an ordinary :class:`~ghostline.types.GeneratedLevel` with the
same grid size as the released generator for each tier, so the frozen
simulation, the observation contract and the observation teacher work on it
unchanged.  Nothing in the frozen modules is edited.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import math

import numpy as np

from ghostline.config import ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TIERS
from ghostline.generation import (
    CAMERA_OBJECTIVE_CLEARANCE,
    DOOR_SECURITY_CLEARANCE,
    GUARD_OBJECTIVE_CLEARANCE,
    LevelGenerator,
    flood_fill,
    tile_center,
    world_to_tile,
)
from ghostline.types import Camera, Door, GeneratedLevel, Guard, Prop, Room, Terminal, Tile

__all__ = ["FacilityLevelGenerator", "LAYOUTS", "door_disjoint_routes"]

LAYOUTS = ("classic", "facility")

# Keeps facility seeds statistically independent of the classic layouts that
# share the same seed number.
FACILITY_SALT = 0x6AC117E5

MIN_ROOM_W, MIN_ROOM_H = 4, 3
MAX_ROOM_W, MAX_ROOM_H = 11, 7

# Extra side doors between rooms: the "quiet route" density per level.
SIDE_DOOR_CHANCE = {1: 0.15, 2: 0.3, 3: 0.35, 4: 0.4, 5: 0.4, 6: 0.45}
CAMERA_ROOMS = ("security", "server", "vault", "lab")


@dataclass(frozen=True)
class _Rect:
    """A room or hall: wall lines at x0/x1 and y0/y1, interior strictly inside."""

    x0: int
    y0: int
    x1: int
    y1: int

    @property
    def iw(self) -> int:
        return self.x1 - self.x0 - 1

    @property
    def ih(self) -> int:
        return self.y1 - self.y0 - 1

    @property
    def area(self) -> int:
        return self.iw * self.ih

    def interior(self) -> list[tuple[int, int]]:
        return [(x, y) for y in range(self.y0 + 1, self.y1) for x in range(self.x0 + 1, self.x1)]

    def contains(self, tile: tuple[int, int]) -> bool:
        return self.x0 < tile[0] < self.x1 and self.y0 < tile[1] < self.y1


def _room_rect(room: Room) -> _Rect:
    return _Rect(room.x, room.y, room.x + room.width - 1, room.y + room.height - 1)


def _shared_wall(a: _Rect, b: _Rect) -> list[tuple[int, int]]:
    """Wall tiles where a door would join the interiors of ``a`` and ``b``."""

    if a.x1 == b.x0 or b.x1 == a.x0:
        x = a.x1 if a.x1 == b.x0 else a.x0
        low, high = max(a.y0, b.y0) + 1, min(a.y1, b.y1) - 1
        return [(x, y) for y in range(low, high + 1)]
    if a.y1 == b.y0 or b.y1 == a.y0:
        y = a.y1 if a.y1 == b.y0 else a.y0
        low, high = max(a.x0, b.x0) + 1, min(a.x1, b.x1) - 1
        return [(x, y) for x in range(low, high + 1)]
    return []


def _door_sides(grid: np.ndarray, tile: tuple[int, int]) -> tuple[tuple[int, int], tuple[int, int]]:
    x, y = tile
    if 0 < x < grid.shape[1] - 1 and grid[y, x - 1] != Tile.WALL and grid[y, x + 1] != Tile.WALL:
        return (x - 1, y), (x + 1, y)
    return (x, y - 1), (x, y + 1)


def _room_map(rooms: list[Room], shape: tuple[int, int]) -> np.ndarray:
    """Room id of every interior tile; walls, doors and junctions are -1."""

    result = np.full(shape, -1, dtype=np.int32)
    for room in rooms:
        rect = _room_rect(room)
        result[rect.y0 + 1 : rect.y1, rect.x0 + 1 : rect.x1] = room.room_id
    return result


def door_disjoint_routes(level: GeneratedLevel, *, limit: int = 2) -> int:
    """Count door-disjoint spawn-to-extraction routes, up to ``limit``.

    Rooms are nodes and each door opening (a double door counts once) is an
    edge.  All halls are joined to each other without doors, so they form one
    node.  Two routes may share a room or the hall network but never a door.
    """

    grid = level.grid
    room_map = _room_map(level.rooms, grid.shape)
    hall_ids = {room.room_id for room in level.rooms if room.role == "corridor"}

    def node(tile: tuple[int, int]) -> int:
        room_id = int(room_map[tile[1], tile[0]])
        if room_id < 0:
            # Junction cells between halls belong to the hall network.
            return -2
        return -2 if room_id in hall_ids else room_id

    door_tiles = sorted({door.tile for door in level.doors})
    seen: set[tuple[int, int]] = set()
    openings: list[tuple[int, int]] = []
    for tile in door_tiles:
        if tile in seen:
            continue
        group = [tile]
        seen.add(tile)
        queue = deque([tile])
        while queue:
            x, y = queue.popleft()
            for nxt in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if nxt in seen or nxt not in door_tiles:
                    continue
                seen.add(nxt)
                group.append(nxt)
                queue.append(nxt)
        side_a, side_b = _door_sides(grid, tile)
        a, b = node(side_a), node(side_b)
        if a != b:
            openings.append((a, b))

    capacity: dict[tuple[int, int], int] = {}
    neighbours: dict[int, set[int]] = {}
    for a, b in openings:
        capacity[(a, b)] = capacity.get((a, b), 0) + 1
        capacity[(b, a)] = capacity.get((b, a), 0) + 1
        neighbours.setdefault(a, set()).add(b)
        neighbours.setdefault(b, set()).add(a)
    source = node(world_to_tile(level.spawn))
    sink = node(world_to_tile(level.extraction))
    if source == sink:
        return limit
    flow = 0
    while flow < limit:
        parent = {source: source}
        queue = deque([source])
        while queue and sink not in parent:
            current = queue.popleft()
            for nxt in sorted(neighbours.get(current, ())):
                if nxt not in parent and capacity.get((current, nxt), 0) > 0:
                    parent[nxt] = current
                    queue.append(nxt)
        if sink not in parent:
            break
        current = sink
        while current != source:
            previous = parent[current]
            capacity[(previous, current)] -= 1
            capacity[(current, previous)] = capacity.get((current, previous), 0) + 1
            current = previous
        flow += 1
    return flow


class FacilityLevelGenerator(LevelGenerator):
    """Facility-plan generator with the same contract as ``LevelGenerator``."""

    attempts = 96

    def generate(self, *, seed: int, tier: int) -> GeneratedLevel:
        if tier not in TIERS:
            raise ValueError(f"tier must be 1..6, got {tier}")
        for attempt in range(self.attempts):
            state = np.random.SeedSequence([seed, tier, attempt, FACILITY_SALT]).generate_state(1)[0]
            level = self._build(seed=seed, tier=tier, rng=np.random.default_rng(int(state)))
            if level is not None and self.validate(level):
                return level
        raise RuntimeError(f"could not generate a valid tier {tier} facility for seed {seed}")

    # ------------------------------------------------------------------
    # Plan: halls, wings and rooms
    # ------------------------------------------------------------------

    def _plan(self, width: int, height: int, tier: int, rng: np.random.Generator):
        spine_choices = [a for a in range(6, height - 9) if abs((a - 1) - (height - a - 5)) <= 3]
        a = int(rng.choice(spine_choices))
        sx0, sx1 = 0, width - 1
        end_blocks: list[_Rect] = []
        # Sometimes the main hall stops short of a gable end, which becomes a
        # full-height wing (a lab block, a vault annex) instead.
        if rng.random() < 0.35:
            cut = int(rng.integers(6, 10))
            end_blocks.append(_Rect(0, 0, cut, height - 1))
            sx0 = cut
        if rng.random() < 0.35 and sx1 - sx0 > 30:
            cut = int(rng.integers(6, 10))
            end_blocks.append(_Rect(width - 1 - cut, 0, width - 1, height - 1))
            sx1 = width - 1 - cut
        halls: list[_Rect] = [_Rect(sx0, a, sx1, a + 3)]
        junctions: list[tuple[int, int]] = []

        cross_count = 1 if width < 40 else (2 if width > 50 else 1 + int(rng.random() < 0.5))
        span = sx1 - sx0
        positions: list[tuple[int, int]] = []
        for index in range(cross_count):
            hall_width = 1 if tier >= 3 and rng.random() < 0.3 else 2
            ideal = sx0 + (index + 1) * span // (cross_count + 1)
            c = ideal - (hall_width + 1) // 2 + int(rng.integers(-3, 4))
            low = (positions[-1][0] + positions[-1][1] + 1 if positions else sx0) + 7
            high = sx1 - 7 - (hall_width + 1)
            c = max(low, min(high, c))
            if c < low or c > high:
                continue
            positions.append((c, hall_width))

        band_cuts: dict[str, list[tuple[int, int]]] = {"top": [], "bottom": []}
        for c, hall_width in positions:
            upper = rng.random() < 0.75
            lower = rng.random() < 0.75
            if not upper and not lower:
                upper = lower = True
            right = c + hall_width + 1
            if upper:
                halls.append(_Rect(c, 0, right, a))
                band_cuts["top"].append((c, right))
                junctions.extend((x, a) for x in range(c + 1, right))
            if lower:
                halls.append(_Rect(c, a + 3, right, height - 1))
                band_cuts["bottom"].append((c, right))
                junctions.extend((x, a + 3) for x in range(c + 1, right))

        blocks: list[_Rect] = list(end_blocks)
        for band, (y0, y1) in (("top", (0, a)), ("bottom", (a + 3, height - 1))):
            left = sx0
            for c, right in band_cuts[band]:
                blocks.append(_Rect(left, y0, c, y1))
                left = right
            blocks.append(_Rect(left, y0, sx1, y1))

        rooms: list[_Rect] = []
        for block in blocks:
            self._split(block, rng, rooms, depth=0)
        return halls, junctions, rooms

    def _split(self, rect: _Rect, rng: np.random.Generator, out: list[_Rect], *, depth: int) -> None:
        can_v = rect.iw >= 2 * MIN_ROOM_W + 1
        can_h = rect.ih >= 2 * MIN_ROOM_H + 1
        must = rect.iw > MAX_ROOM_W or rect.ih > MAX_ROOM_H
        optional = rect.area > 36 and rng.random() < 0.3
        if not (can_v or can_h) or not (must or optional):
            out.append(rect)
            return
        if can_v and can_h:
            wide = rect.iw / max(1, rect.ih)
            vertical = rng.random() < (0.8 if wide > 1.3 else 0.5 if wide > 0.8 else 0.2)
        else:
            vertical = can_v
        if vertical:
            cut = int(rng.integers(rect.x0 + MIN_ROOM_W + 1, rect.x1 - MIN_ROOM_W))
            first, second = _Rect(rect.x0, rect.y0, cut, rect.y1), _Rect(cut, rect.y0, rect.x1, rect.y1)
        else:
            cut = int(rng.integers(rect.y0 + MIN_ROOM_H + 1, rect.y1 - MIN_ROOM_H))
            first, second = _Rect(rect.x0, rect.y0, rect.x1, cut), _Rect(rect.x0, cut, rect.x1, rect.y1)
        self._split(first, rng, out, depth=depth + 1)
        self._split(second, rng, out, depth=depth + 1)

    # ------------------------------------------------------------------
    # Build
    # ------------------------------------------------------------------

    def _build(self, *, seed: int, tier: int, rng: np.random.Generator) -> GeneratedLevel | None:  # type: ignore[override]
        spec = TIERS[tier]
        width = spec.room_columns * ROOM_WIDTH_TILES + 1
        height = spec.room_rows * ROOM_HEIGHT_TILES + 1
        grid = np.full((height, width), Tile.WALL, dtype=np.int8)
        halls, junctions, room_rects = self._plan(width, height, tier, rng)
        for rect in [*halls, *room_rects]:
            grid[rect.y0 + 1 : rect.y1, rect.x0 + 1 : rect.x1] = Tile.FLOOR
        for x, y in junctions:
            grid[y, x] = Tile.FLOOR

        rects = [*room_rects, *halls]
        hall_index = set(range(len(room_rects), len(rects)))
        hall_node = -1

        def node_of(index: int) -> int:
            return hall_node if index in hall_index else index

        pairs: list[tuple[int, int, list[tuple[int, int]]]] = []
        for i in range(len(rects)):
            for j in range(i + 1, len(rects)):
                if i in hall_index and j in hall_index:
                    continue
                candidates = [
                    tile
                    for tile in _shared_wall(rects[i], rects[j])
                    if grid[tile[1], tile[0]] == Tile.WALL
                    and all(grid[s[1], s[0]] == Tile.FLOOR for s in _door_sides(grid, tile))
                ]
                if candidates:
                    pairs.append((i, j, candidates))

        door_tiles: dict[tuple[int, int], tuple[int, int]] = {}
        linked: set[tuple[int, int]] = set()
        parent: dict[int, int] = {hall_node: hall_node, **{i: i for i in range(len(room_rects))}}

        def root(value: int) -> int:
            while parent[value] != value:
                parent[value] = parent[parent[value]]
                value = parent[value]
            return value

        def add_door(i: int, j: int, candidates: list[tuple[int, int]], *, wide_ok: bool) -> bool:
            usable = [
                tile
                for tile in candidates
                if all(abs(tile[0] - d[0]) + abs(tile[1] - d[1]) > 2 for d in door_tiles)
            ]
            if len(usable) >= 4:
                usable = usable[1:-1]
            if not usable:
                return False
            start = int(rng.integers(0, len(usable)))
            chosen = [usable[start]]
            if wide_ok and len(usable) >= 3 and rng.random() < 0.4:
                partner = usable[start + 1] if start + 1 < len(usable) else usable[start - 1]
                if abs(partner[0] - chosen[0][0]) + abs(partner[1] - chosen[0][1]) == 1:
                    chosen.append(partner)
            for tile in chosen:
                grid[tile[1], tile[0]] = Tile.DOOR
                door_tiles[tile] = (i, j)
            linked.add((i, j))
            ra, rb = root(node_of(i)), root(node_of(j))
            if ra != rb:
                parent[rb] = ra
            return True

        order = list(range(len(pairs)))
        rng.shuffle(order)
        hall_pairs = [pairs[k] for k in order if (pairs[k][0] in hall_index) != (pairs[k][1] in hall_index)]
        room_pairs = [pairs[k] for k in order if pairs[k][0] not in hall_index and pairs[k][1] not in hall_index]

        # Most rooms open onto a hall; big rooms sometimes get double doors.
        connected_to_hall: set[int] = set()
        for i, j, candidates in hall_pairs:
            room = i if j in hall_index else j
            chance = 0.8 if room not in connected_to_hall else 0.2
            if rng.random() < chance:
                if add_door(i, j, candidates, wide_ok=rects[room].area >= 24):
                    connected_to_hall.add(room)
        # Then side doors until everything is one building.
        for i, j, candidates in room_pairs:
            if root(i) != root(j):
                add_door(i, j, candidates, wide_ok=False)
        for i, j, candidates in hall_pairs:
            if root(node_of(i)) != root(node_of(j)):
                room = i if j in hall_index else j
                add_door(i, j, candidates, wide_ok=rects[room].area >= 24)
        if len({root(node_of(i)) for i in range(len(rects))}) != 1:
            return None
        # Extra side doors give the quiet route through the rooms.
        for i, j, candidates in room_pairs:
            if (i, j) not in linked and rng.random() < SIDE_DOOR_CHANCE[tier]:
                add_door(i, j, candidates, wide_ok=False)

        # Spawn and extraction: outside rooms, far apart.
        outer = [
            index
            for index, rect in enumerate(room_rects)
            if (rect.x0 == 0 or rect.y0 == 0 or rect.x1 == width - 1 or rect.y1 == height - 1)
            and rect.iw >= 4
            and rect.ih >= 3
        ]
        if len(outer) < 2:
            return None
        spawn_index = int(outer[int(rng.integers(0, len(outer)))])
        spawn_rect = room_rects[spawn_index]
        spawn_tile = (spawn_rect.x0 + 1 + spawn_rect.iw // 2, spawn_rect.y0 + 1 + spawn_rect.ih // 2)
        distance = self._distance_map(grid, spawn_tile)
        far = sorted(
            (
                int(distance[room_rects[index].y0 + 1 + room_rects[index].ih // 2, room_rects[index].x0 + 1 + room_rects[index].iw // 2]),
                index,
            )
            for index in outer
            if index != spawn_index and not _shared_wall(spawn_rect, room_rects[index])
        )
        far = [item for item in far if item[0] > 0]
        if not far:
            return None
        threshold = far[-1][0] * 0.8
        exit_choices = [index for dist, index in far if dist >= threshold]
        exit_index = int(exit_choices[int(rng.integers(0, len(exit_choices)))])

        # Spawn and extraction need a second way out from Level 2 up.
        if tier >= 2:
            for special in (spawn_index, exit_index):
                if sum(special in key for key in linked) >= 2:
                    continue
                options = [
                    pair
                    for pair in pairs
                    if special in pair[:2] and pair[:2] not in linked and {spawn_index, exit_index} != set(pair[:2])
                ]
                for i, j, candidates in options:
                    if add_door(i, j, candidates, wide_ok=False):
                        break

        # Roles.
        roles = self._assign_roles(room_rects, spawn_index, exit_index, door_tiles, hall_index, rng)

        # Final room order: spawn first, extraction last (the released
        # convention the training curriculum relies on), halls before it.
        others = [index for index in range(len(room_rects)) if index not in (spawn_index, exit_index)]
        others.sort(key=lambda index: (room_rects[index].y0, room_rects[index].x0))
        order_ids = [spawn_index, *others, *sorted(hall_index), exit_index]
        new_id = {old: new for new, old in enumerate(order_ids)}
        rooms: list[Room] = []
        for new, old in enumerate(order_ids):
            rect = rects[old]
            role = "corridor" if old in hall_index else roles[old]
            rooms.append(
                Room(
                    new,
                    min(rect.x0 // ROOM_WIDTH_TILES, spec.room_columns - 1),
                    min(rect.y0 // ROOM_HEIGHT_TILES, spec.room_rows - 1),
                    role,
                    rect.x0,
                    rect.y0,
                    rect.x1 - rect.x0 + 1,
                    rect.y1 - rect.y0 + 1,
                    int(rng.integers(0, 3)),
                )
            )
        doors = [Door(tile, new_id[i], new_id[j]) for tile, (i, j) in sorted(door_tiles.items())]
        adjacency: dict[int, list[int]] = {room.room_id: [] for room in rooms}
        for door in doors:
            if door.room_b not in adjacency[door.room_a]:
                adjacency[door.room_a].append(door.room_b)
                adjacency[door.room_b].append(door.room_a)
        hall_ids = [new_id[index] for index in sorted(hall_index)]
        for a_id in hall_ids:
            for b_id in hall_ids:
                if a_id < b_id and self._halls_touch(rooms[a_id], rooms[b_id], junctions):
                    adjacency[a_id].append(b_id)
                    adjacency[b_id].append(a_id)
        for neighbours in adjacency.values():
            neighbours.sort()

        spawn_room, exit_room = rooms[0], rooms[-1]
        exit_tile = (exit_room.x + 1 + (exit_room.width - 2) // 2, exit_room.y + 1 + (exit_room.height - 2) // 2)
        lesson_corner = (spawn_room.x + spawn_room.width - 2, spawn_room.y + spawn_room.height - 2)
        reserved = {
            (spawn_tile[0] + dx, spawn_tile[1] + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)
        } | {(exit_tile[0] + dx, exit_tile[1] + dy) for dx in (-1, 0, 1) for dy in (-1, 0, 1)} | {lesson_corner}
        props = self._furnish(rooms, grid, set(door_tiles), set(junctions), reserved, rng)
        blocked = {(p.tile_x + dx, p.tile_y + dy) for p in props if p.blocking for dx in range(p.width) for dy in range(p.height)}

        terminal_rooms = [room for room in rooms[1:-1] if room.role != "corridor"]
        if len(terminal_rooms) < spec.terminal_count:
            return None
        # High-value rooms are worth more but sit deeper in the building.
        rng.shuffle(terminal_rooms)
        terminal_rooms.sort(key=lambda room: room.role not in ("vault", "server", "security"))
        picked = terminal_rooms[: max(1, spec.terminal_count // 2)]
        rest = terminal_rooms[len(picked) :]
        rng.shuffle(rest)
        picked += rest[: spec.terminal_count - len(picked)]
        rng.shuffle(picked)
        door_list = sorted(door_tiles)
        terminals: list[Terminal] = []
        for index, room in enumerate(picked):
            tile = self._facility_terminal_tile(room, grid, blocked, door_list, reserved, rng)
            if tile is None:
                return None
            high_value_room = room.role in ("server", "security", "vault")
            value = 1 + int(high_value_room or rng.random() > 0.58)
            value += int(tier >= 5 and high_value_room and rng.random() > 0.62)
            terminals.append(Terminal(index, tile_center(tile), min(3, value), hack_seconds=0.0))
        room_map = _room_map(rooms, grid.shape)
        promotion_order = sorted(
            terminals,
            key=lambda terminal: (
                rooms[int(room_map[world_to_tile(terminal.position)[1], world_to_tile(terminal.position)[0]])].role
                not in ("vault", "server", "security"),
                terminal.terminal_id,
            ),
        )
        while sum(terminal.value for terminal in terminals) < spec.quota:
            promotable = next((terminal for terminal in promotion_order if terminal.value < 3), None)
            if promotable is None:
                break
            promotable.value += 1
        for terminal in terminals:
            terminal.hack_seconds = 0.78 + 0.22 * terminal.value

        objective_tiles = {world_to_tile(terminal.position) for terminal in terminals} | {spawn_tile, exit_tile}
        security_doors = set(door_tiles) | set(junctions)
        halls_first = [room for room in rooms if room.role == "corridor"]
        rng.shuffle(halls_first)
        watched = [room for room in rooms[1:-1] if room.role in CAMERA_ROOMS]
        rng.shuffle(watched)
        camera_pool = self._interleave(halls_first, watched) + [
            room for room in rooms[1:-1] if room.role not in CAMERA_ROOMS and room.role != "corridor"
        ]
        camera_tiles = self._pick_security_tiles(
            camera_pool, grid, blocked, spec.cameras, rng,
            avoid=objective_tiles, avoid_radius=CAMERA_OBJECTIVE_CLEARANCE,
            doors=security_doors, taken=[], prefer_perimeter=True,
        )
        cameras: list[Camera] = []
        for index, tile in enumerate(camera_tiles):
            base_angle = self._camera_base_angle(
                tile, grid, blocked, objective_tiles, phase=float(rng.uniform(0.0, math.tau))
            )
            cameras.append(Camera(index, tile_center(tile), angle=base_angle, base_angle=base_angle))

        patrol_rooms = [room for room in rooms[1:-1] if room.role != "corridor"]
        rng.shuffle(patrol_rooms)
        halls_again = [room for room in rooms if room.role == "corridor"]
        rng.shuffle(halls_again)
        guard_pool = self._interleave(halls_again, patrol_rooms)
        guard_tiles = self._pick_security_tiles(
            guard_pool, grid, blocked | set(camera_tiles), spec.guards, rng,
            avoid=objective_tiles, avoid_radius=GUARD_OBJECTIVE_CLEARANCE,
            doors=security_doors, taken=list(camera_tiles), prefer_perimeter=False,
        )
        guards: list[Guard] = []
        for index, tile in enumerate(guard_tiles):
            room = rooms[int(room_map[tile[1], tile[0]])]
            route = self._facility_patrol(tile, room, rooms, doors, grid, blocked, room_map, index)
            guards.append(
                Guard(index, tile_center(tile), [tile_center(p) for p in route], grade=self._guard_grade(tier, index, spec.guards))
            )

        return GeneratedLevel(
            seed=seed,
            tier=tier,
            grid=grid,
            rooms=rooms,
            doors=doors,
            props=props,
            terminals=terminals,
            cameras=cameras,
            guards=guards,
            spawn=tile_center(spawn_tile),
            extraction=tile_center(exit_tile),
            quota=spec.quota,
            mission_seconds=spec.mission_seconds,
            pulse_charges=spec.pulse_charges,
            response_drones=spec.response_drones,
            drone_trace_threshold=spec.drone_trace_threshold,
            adjacency=adjacency,
        )

    @staticmethod
    def _interleave(first: list[Room], second: list[Room]) -> list[Room]:
        result: list[Room] = []
        for index in range(max(len(first), len(second))):
            if index < len(first):
                result.append(first[index])
            if index < len(second):
                result.append(second[index])
        return result

    @staticmethod
    def _halls_touch(a: Room, b: Room, junctions: list[tuple[int, int]]) -> bool:
        ra, rb = _room_rect(a), _room_rect(b)
        for x, y in junctions:
            near_a = any(ra.contains(t) for t in ((x, y - 1), (x, y + 1)))
            near_b = any(rb.contains(t) for t in ((x, y - 1), (x, y + 1)))
            if near_a and near_b:
                return True
        return False

    @staticmethod
    def _distance_map(grid: np.ndarray, start: tuple[int, int]) -> np.ndarray:
        distance = np.full(grid.shape, -1, dtype=np.int32)
        distance[start[1], start[0]] = 0
        queue = deque([start])
        while queue:
            x, y = queue.popleft()
            for nxt in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if 0 <= nxt[1] < grid.shape[0] and 0 <= nxt[0] < grid.shape[1]:
                    if distance[nxt[1], nxt[0]] < 0 and grid[nxt[1], nxt[0]] != Tile.WALL:
                        distance[nxt[1], nxt[0]] = distance[y, x] + 1
                        queue.append(nxt)
        return distance

    # ------------------------------------------------------------------
    # Roles and furniture
    # ------------------------------------------------------------------

    def _assign_roles(self, rects, spawn_index, exit_index, door_tiles, hall_index, rng) -> dict[int, str]:
        roles: dict[int, str] = {spawn_index: "office", exit_index: "extraction"}
        degree: dict[int, int] = {}
        on_hall: set[int] = set()
        for i, j in door_tiles.values():
            for a, b in ((i, j), (j, i)):
                degree[a] = degree.get(a, 0) + 1
                if b in hall_index:
                    on_hall.add(a)
        remaining = [index for index in range(len(rects)) if index not in roles]
        # A vault is the deepest small room: off the halls, one way in.
        vault_candidates = sorted(
            (index for index in remaining if rects[index].area <= 40),
            key=lambda index: (index in on_hall, degree.get(index, 0), rects[index].area, rng.random()),
        )
        if vault_candidates and len(remaining) >= 4:
            vault = vault_candidates[0]
            roles[vault] = "vault"
            remaining.remove(vault)
        # Deal a role bag in facility proportions, then hand the big rooms the
        # roles that need floor space (server halls, labs, open-plan offices).
        mix = (("office", 0.24), ("server", 0.16), ("lab", 0.16), ("lounge", 0.12), ("utility", 0.17), ("security", 0.15))
        bag: list[str] = []
        for role, share in mix:
            bag.extend([role] * int(share * len(remaining)))
        while len(bag) < len(remaining):
            bag.append(mix[int(rng.integers(0, len(mix)))][0])
        size_rank = {"server": 0, "lab": 1, "office": 2, "lounge": 3, "utility": 4, "security": 5}
        bag.sort(key=lambda role: size_rank[role] + float(rng.uniform(-1.6, 1.6)))
        by_size = sorted(remaining, key=lambda item: (-rects[item].area, rng.random()))
        for index, role in zip(by_size, bag):
            roles[index] = role
        # Every facility has a security office and a server room when it is
        # big enough to hold them.
        for must in ("security", "server"):
            if must not in roles.values() and len(remaining) >= 3:
                spare = [item for item in by_size if list(roles.values()).count(roles[item]) > 1]
                if spare:
                    roles[spare[-1] if must == "security" else spare[0]] = must
        return roles

    def _furnish(self, rooms, grid, door_tiles, junctions, reserved, rng) -> list[Prop]:
        props: list[Prop] = []
        blocked: set[tuple[int, int]] = set()
        keep_clear = door_tiles | junctions
        for room in rooms:
            rect = _room_rect(room)
            interior = rect.interior()
            interior_set = set(interior)
            room_doors = [
                tile
                for tile in sorted(keep_clear)
                if any(side in interior_set for side in _door_sides(grid, tile))
                or any((tile[0] + dx, tile[1] + dy) in interior_set for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            ]
            # Keep each doorway and the two tiles straight in from it clear.
            door_keepout: set[tuple[int, int]] = set()
            for door in room_doors:
                door_keepout.update((door[0] + dx, door[1] + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
                for side in _door_sides(grid, door):
                    if side in interior_set:
                        step = (side[0] - door[0], side[1] - door[1])
                        door_keepout.add((side[0] + step[0], side[1] + step[1]))
                        if room.role == "corridor":
                            door_keepout.update((side[0] + dx, side[1] + dy) for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)))
            budget = int(len(interior) * (0.12 if room.role == "corridor" else 0.38))
            used = 0

            def place(kind: str, x: int, y: int, w: int, h: int) -> bool:
                nonlocal used
                tiles = [(x + dx, y + dy) for dy in range(h) for dx in range(w)]
                if used + len(tiles) > budget:
                    return False
                for tile in tiles:
                    if tile not in interior_set or tile in blocked or tile in reserved:
                        return False
                    if tile in door_keepout:
                        return False
                trial = blocked | set(tiles)
                free = [tile for tile in interior if tile not in trial]
                if not free or not self._connected(free):
                    return False
                blocked.update(tiles)
                used += len(tiles)
                props.extend(self._expand_visible_fixture(kind, x, y, w, h))
                return True

            self._furnish_room(room, rect, place, rng)
        return props

    @staticmethod
    def _connected(free: list[tuple[int, int]]) -> bool:
        free_set = set(free)
        start = free[0]
        seen = {start}
        queue = deque([start])
        while queue:
            x, y = queue.popleft()
            for nxt in ((x + 1, y), (x - 1, y), (x, y + 1), (x, y - 1)):
                if nxt in free_set and nxt not in seen:
                    seen.add(nxt)
                    queue.append(nxt)
        return len(seen) == len(free_set)

    @staticmethod
    def _furnish_room(room: Room, rect: _Rect, place, rng: np.random.Generator) -> None:
        x0, y0 = rect.x0 + 1, rect.y0 + 1
        x1, y1 = rect.x1 - 1, rect.y1 - 1
        w, h = rect.iw, rect.ih
        role = room.role
        corners = [(x0, y0), (x1, y0), (x0, y1), (x1, y1)]
        rng.shuffle(corners)
        if role == "corridor":
            if w >= 2 and h >= 2:
                long_x = w >= h
                length = w if long_x else h
                step = int(rng.integers(5, 8))
                offset = int(rng.integers(2, 5))
                side = int(rng.integers(0, 2))
                for k in range(offset, length - 1, step):
                    kind = ("plant", "locker", "crate")[int(rng.integers(0, 3))]
                    if long_x:
                        place(kind, x0 + k, y0 if side == 0 else y1, 1, 1)
                    else:
                        place(kind, x0 if side == 0 else x1, y0 + k, 1, 1)
                    side = 1 - side
            return
        if role == "office" and room.room_id == 0:
            # The spawn office: a desk and a plant, centre kept clear.
            place("desk", x0, y0, 2, 1)
            place("plant", x1, y0, 1, 1)
            place("locker", x0, y1, 1, 1)
            return
        if role == "extraction":
            place("console", x0, y0, 2, 1) or place("console", x1 - 1, y1, 2, 1)
            place("crate", x1, y0, 1, 1)
            place("locker", x0, y1, 1, 1)
            return
        if role == "office":
            if w >= 6 and h >= 4 and rng.random() < 0.35:
                tw = max(2, w - 4)
                place("meeting_table", x0 + (w - tw) // 2, y0 + (h - 2) // 2, tw, 2)
                place("tv", x1, y0 + max(0, (h - 2) // 2), 1, 2)
            else:
                for y in range(y0 + 1, y1, 3):
                    x = x0 + 1
                    while x + 1 < x1 + 1:
                        if place("desk", x, y, 2, 1):
                            place("chair", x, y + 1, 1, 1)
                            x += 3
                        else:
                            x += 1
            for cx, cy in corners[:2]:
                place("plant", cx, cy, 1, 1)
        elif role == "lounge":
            if rng.random() < 0.5:
                place("sofa", x0 + 1, y0, min(3, w - 2), 1)
                place("coffee_table", x0 + 1, y0 + 2, 2, 1)
                place("tv", x0 + 1, y1, 2, 1) or place("tv", x1, y0 + 1, 1, 2)
            else:
                place("sofa", x0, y0 + 1, 1, min(3, h - 1))
                place("coffee_table", x0 + 2, y0 + 1, 2, 2) or place("coffee_table", x0 + 2, y0 + 1, 2, 1)
                place("tv", x1, y0 + 1, 1, 2)
            for cx, cy in corners[:2]:
                place("plant", cx, cy, 1, 1)
        elif role == "lab":
            bench = 3 if w >= 8 else 2
            for y in range(y0 + 1, y1, 3):
                x = x0 + 1
                while x + 1 < x1:
                    if place("lab_bench", x, y, min(bench, x1 - x), 1):
                        x += bench + 1
                    else:
                        x += 1
            place("cabinet", x1, y0, 1, min(3, h - 1)) or place("cabinet", x0, y0, 1, min(2, h - 1))
            place("monitor", corners[0][0], corners[0][1], 1, 1)
        elif role == "server":
            for x in range(x0 + 1, x1 + 1, 2):
                if rng.random() < 0.15:
                    continue
                for y in range(y0 + 1, y1):
                    place("server", x, y, 1, 1)
            place("console", x0, y1, 1, 1) or place("console", x1, y0, 1, 1)
        elif role == "security":
            for x in range(x0 + 1, x1):
                place("console", x, y0, 1, 1)
            for y in range(y0 + 2, y1 + 1):
                place("locker", x1, y, 1, 1)
            place("desk", x0, y1, 2, 1)
        elif role == "vault":
            cx, cy = x0 + (w - 2) // 2, y0 + (h - 2) // 2
            if not place("vault_case", cx, cy, 2, 2):
                place("vault_case", cx, cy, 2, 1)
            for sx, sy in corners:
                place("server", sx, sy, 1, 1)
            place("console", x0 + 1, y1, 1, 1)
        elif role == "utility":
            placed_generator = place("generator", corners[0][0] - (1 if corners[0][0] == x1 else 0), corners[0][1] - (1 if corners[0][1] == y1 else 0), 2, 2)
            if not placed_generator:
                place("generator", x0, y0, 1, 1)
            cx, cy = corners[1]
            place("crate", cx - (1 if cx == x1 else 0), cy - (1 if cy == y1 else 0), 2, 2) or place("crate", cx, cy, 1, 1)
            for y in range(y0, y1 + 1):
                place("locker", corners[2][0], y, 1, 1)

    # ------------------------------------------------------------------
    # Objectives and security
    # ------------------------------------------------------------------

    def _facility_terminal_tile(self, room, grid, blocked, door_list, reserved, rng):
        rect = _room_rect(room)
        props_near: set[tuple[int, int]] = set()
        for x, y in blocked:
            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                props_near.add((x + dx, y + dy))
        ranked = []
        for tile in rect.interior():
            if not self._walkable(grid, blocked, tile) or tile in reserved:
                continue
            open_cardinals = sum(
                self._walkable(grid, blocked, (tile[0] + dx, tile[1] + dy))
                for dx, dy in ((0, 0), (1, 0), (-1, 0), (0, 1), (0, -1))
            )
            if open_cardinals < 4:
                continue
            door_distance = min((abs(tile[0] - x) + abs(tile[1] - y) for x, y in door_list), default=20)
            ranked.append((open_cardinals >= 5, tile in props_near, min(door_distance, 6), float(rng.random()), tile))
        if not ranked:
            return None
        return max(ranked)[-1]

    def _pick_security_tiles(self, pool, grid, blocked, count, rng, *, avoid, avoid_radius, doors, taken, prefer_perimeter):
        results: list[tuple[int, int]] = []
        used_rooms: set[int] = set()
        for pass_index in range(2):
            for room in pool:
                if len(results) >= count:
                    return results
                if pass_index == 0 and room.room_id in used_rooms:
                    continue
                rect = _room_rect(room)
                candidates = [
                    (x, y)
                    for x, y in rect.interior()
                    if grid[y, x] == Tile.FLOOR
                    and (x, y) not in blocked
                    and all(abs(x - ax) + abs(y - ay) > avoid_radius for ax, ay in avoid)
                    and all(abs(x - dx) + abs(y - dy) > DOOR_SECURITY_CLEARANCE for dx, dy in doors)
                    and all(abs(x - px) + abs(y - py) > 3 for px, py in [*results, *taken])
                ]
                if not candidates:
                    continue
                if prefer_perimeter:
                    score = {
                        tile: sum(
                            grid[tile[1] + dy, tile[0] + dx] == Tile.WALL
                            for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
                        )
                        for tile in candidates
                    }
                    best = max(score.values())
                    candidates = [tile for tile in candidates if score[tile] == best]
                results.append(candidates[int(rng.integers(0, len(candidates)))])
                used_rooms.add(room.room_id)
        return results

    def _anchor(self, room: Room, grid, blocked, *, away_from, prefer_far: bool) -> tuple[int, int]:
        candidates = [tile for tile in _room_rect(room).interior() if self._walkable(grid, blocked, tile)]
        if not candidates:
            return away_from

        def score(tile):
            distance = abs(tile[0] - away_from[0]) + abs(tile[1] - away_from[1])
            clearance = sum(
                self._walkable(grid, blocked, (tile[0] + dx, tile[1] + dy))
                for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1))
            )
            preferred = distance if prefer_far else -abs(distance - 3)
            return preferred, clearance, -tile[1], -tile[0]

        return max(candidates, key=score)

    def _facility_patrol(self, start, room, rooms, doors, grid, blocked, room_map, route_index):
        """Halls: walk the hall, then look into a room off it. Rooms: sweep, then the next room."""

        far = self._anchor(room, grid, blocked, away_from=start, prefer_far=True)
        route = [start]
        if far != start:
            route.append(far)
        own = [door for door in doors if room.room_id in (door.room_a, door.room_b)]
        if own:
            door = own[route_index % len(own)]
            other = rooms[door.room_b if door.room_a == room.room_id else door.room_a]
            peek = self._anchor(other, grid, blocked, away_from=door.tile, prefer_far=False)
            route.extend((door.tile, peek))
        unique: list[tuple[int, int]] = []
        for tile in route:
            if tile not in unique:
                unique.append(tile)
        if len(unique) < 3:
            extra = self._anchor(room, grid, blocked, away_from=far, prefer_far=True)
            middle = ((start[0] + far[0]) // 2, (start[1] + far[1]) // 2)
            for tile in (extra, middle):
                if tile not in unique and self._walkable(grid, blocked, tile):
                    unique.append(tile)
        return unique

    @staticmethod
    def room_at_tile(rooms: list[Room], tile: tuple[int, int]) -> int:
        for room in rooms:
            if _room_rect(room).contains(tile):
                return room.room_id
        for room in rooms:
            rect = _room_rect(room)
            if rect.x0 <= tile[0] <= rect.x1 and rect.y0 <= tile[1] <= rect.y1:
                return room.room_id
        return 0

    # ------------------------------------------------------------------
    # Validation
    # ------------------------------------------------------------------

    def validate(self, level: GeneratedLevel) -> bool:
        spec = TIERS[level.tier]
        expected_shape = (spec.room_rows * ROOM_HEIGHT_TILES + 1, spec.room_columns * ROOM_WIDTH_TILES + 1)
        if level.grid.shape != expected_shape:
            return False
        if len(level.cameras) != spec.cameras or len(level.guards) != spec.guards:
            return False
        if len(level.terminals) != spec.terminal_count:
            return False
        if sum(terminal.value for terminal in level.terminals) < level.quota:
            return False
        blocked = {(p.tile_x + dx, p.tile_y + dy) for p in level.props if p.blocking for dx in range(p.width) for dy in range(p.height)}
        start = world_to_tile(level.spawn)
        reachable = flood_fill(level.grid, start, blocked)
        required = [world_to_tile(level.extraction), *(world_to_tile(t.position) for t in level.terminals)]
        open_tiles = int(np.count_nonzero(level.grid != Tile.WALL)) - len(blocked)
        if not all(tile in reachable for tile in required) or len(reachable) < open_tiles:
            return False
        for door in level.doors:
            if not all(self._walkable(level.grid, blocked, tile) for tile in (door.tile, *_door_sides(level.grid, door.tile))):
                return False
        if level.tier >= 2 and door_disjoint_routes(level) < 2:
            return False
        # Extraction is a trek, not the room next door.
        route = self._distance_map(level.grid, start)
        exit_tile = world_to_tile(level.extraction)
        if route[exit_tile[1], exit_tile[0]] < (level.grid.shape[0] + level.grid.shape[1]) // 2:
            return False

        objectives = required + [start]
        camera_tiles = [world_to_tile(camera.position) for camera in level.cameras]
        guard_tiles = [world_to_tile(guard.position) for guard in level.guards]
        if len(set(camera_tiles + guard_tiles)) != len(camera_tiles) + len(guard_tiles):
            return False
        if any(tile not in reachable for tile in camera_tiles + guard_tiles):
            return False
        if any(
            min((abs(x - sx) + abs(y - sy) for sx, sy in camera_tiles), default=99) <= CAMERA_OBJECTIVE_CLEARANCE
            for x, y in objectives
        ):
            return False
        if any(
            min((abs(x - sx) + abs(y - sy) for sx, sy in guard_tiles), default=99) <= GUARD_OBJECTIVE_CLEARANCE
            for x, y in objectives
        ):
            return False
        if any(len(self.terminal_approach_tiles(level, terminal)) < 3 for terminal in level.terminals):
            return False
        if any(not self.terminal_approach_tiles(level, terminal, camera_safe_only=True) for terminal in level.terminals):
            return False
        if any(
            self._camera_can_sweep_position(level.grid, blocked, camera.position, camera.base_angle, objective, sweep=camera.sweep)
            for camera in level.cameras
            for objective in (level.spawn, level.extraction)
        ):
            return False
        for guard in level.guards:
            patrol_tiles = [world_to_tile(point) for point in guard.patrol]
            if len(set(patrol_tiles)) < 3 or any(tile not in reachable for tile in patrol_tiles):
                return False
        return True
