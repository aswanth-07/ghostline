// Paired with src/ghostline/ops_generation.py. The classic stream is untouched.
import { GUARD_GRADE, ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TILE_DOOR, TILE_WALL } from './config.js';

const specialist = new Set(['security', 'server', 'vault']);
const roles = [[0, 0], [0, 0], [0, 0], [1, 0], [1, 1], [1, 1], [2, 1]];
const tileKey = (x, y) => `${x},${y}`;
const seamKey = (a, b) => a < b ? `${a}:${b}` : `${b}:${a}`;

function compare(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

function distances(adjacency, start, omit = '') {
  const distance = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const room = queue[i];
    for (const next of adjacency.get(room)) {
      if (distance.has(next) || seamKey(room, next) === omit) continue;
      distance.set(next, distance.get(room) + 1);
      queue.push(next);
    }
  }
  return distance;
}

function approaches(level, door) {
  const [x, y] = door.tile;
  if (level.rooms[door.roomA].row === level.rooms[door.roomB].row) return [[x - 1, y], [x + 1, y]];
  return [[x, y - 1], [x, y + 1]];
}

function openBypasses(level, blocked, { worldToTile, walkable }) {
  const byCoords = new Map(level.rooms.map((r) => [tileKey(r.column, r.row), r]));
  const security = [...level.guards, ...level.cameras].map((unit) => worldToTile(unit.position));
  const candidates = [];
  for (const r of level.rooms) {
    for (const [col, row, tile] of [
      [r.column + 1, r.row, [r.x + ROOM_WIDTH_TILES, r.y + Math.floor(ROOM_HEIGHT_TILES / 2)]],
      [r.column, r.row + 1, [r.x + Math.floor(ROOM_WIDTH_TILES / 2), r.y + ROOM_HEIGHT_TILES]],
    ]) {
      const neighbour = byCoords.get(tileKey(col, row));
      if (!neighbour || level.grid.get(...tile) !== TILE_WALL) continue;
      const door = { tile, roomA: r.roomId, roomB: neighbour.roomId };
      if (!approaches(level, door).every(([x, y]) => walkable(level.grid, blocked, x, y))) continue;
      if (security.some(([x, y]) => Math.abs(tile[0] - x) + Math.abs(tile[1] - y) <= 2)) continue;
      candidates.push(door);
    }
  }
  const exfil = level.rooms.length - 1;
  while (true) {
    const cuts = level.doors
      .map((d) => distances(level.adjacency, 0, seamKey(d.roomA, d.roomB)))
      .filter((side) => !side.has(exfil));
    if (!cuts.length) return true;
    let best = -1;
    let largest = 0;
    for (const [i, door] of candidates.entries()) {
      const score = cuts.filter((side) => side.has(door.roomA) !== side.has(door.roomB)).length;
      if (score > largest) {
        best = i;
        largest = score;
      }
    }
    if (best < 0) return false;
    const [door] = candidates.splice(best, 1);
    level.grid.set(...door.tile, TILE_DOOR);
    level.doors.push(door);
    level.adjacency.get(door.roomA).push(door.roomB);
    level.adjacency.get(door.roomB).push(door.roomA);
    level.bypassDoors.push(door.tile);
  }
}

function stageObjectives(level, { roomAtTile, worldToTile }) {
  if (level.tier < 3) return;
  const distance = distances(level.adjacency, 0);
  const score = (t) => {
    const id = roomAtTile(level.rooms, ...worldToTile(t.position));
    return [distance.get(id), +specialist.has(level.rooms[id].role), -t.terminalId];
  };
  const byDepth = [...level.terminals].sort((a, b) => compare(score(a), score(b)));
  const priority = byDepth.at(-1);
  level.priorityTerminalId = priority.terminalId;
  byDepth[0].value = 1;
  priority.value = level.tier === 3 ? 2 : 3;
  for (const terminal of byDepth.slice(1, -1)) terminal.value = 2;
  let supply = byDepth.slice(0, -1).reduce((sum, t) => sum + t.value, 0);
  for (let i = byDepth.length - 2; i >= 0 && supply < level.quota; i--) {
    const terminal = byDepth[i];
    const extra = Math.min(3 - terminal.value, level.quota - supply);
    terminal.value += extra;
    supply += extra;
  }
  for (const terminal of level.terminals) terminal.hackSeconds = 0.78 + 0.22 * terminal.value;
}

function stageGuards(level, blocked, generator, { roomAtTile, worldToTile, tileCenter, walkable }) {
  if (!level.guards.length) return;
  const exfil = level.rooms.length - 1;
  const home = new Map(level.guards.map((g) => [g.guardId, roomAtTile(level.rooms, ...worldToTile(g.position))]));
  const priority = level.terminals.find((t) => t.terminalId === level.priorityTerminalId);
  const priorityRoom = roomAtTile(level.rooms, ...worldToTile(priority.position));
  const distance = distances(level.adjacency, priorityRoom);
  const exfilDistance = distances(level.adjacency, exfil);
  const pressure = (room) => {
    const degree = level.adjacency.get(room).filter((n) => n !== 0 && n !== exfil).length;
    return level.doctrine === 'relay' ? [degree, -exfilDistance.get(room), -room] : [-distance.get(room), degree, -room];
  };
  const [sweepers, sentries] = roles[level.tier];
  const roster = [...level.guards].sort((a, b) => compare(
    [...pressure(home.get(b.guardId)), -b.guardId],
    [...pressure(home.get(a.guardId)), -a.guardId],
  ));
  const sentryIds = new Set(roster.slice(0, sentries).map((g) => g.guardId));
  const fromSentry = sentries ? distances(level.adjacency, home.get(roster[0].guardId)) : new Map();
  const score = (g) => [fromSentry.get(home.get(g.guardId)) || 0, ...pressure(home.get(g.guardId)), -g.guardId];
  const available = roster.slice(sentries).sort((a, b) => compare(score(b), score(a)));
  const sweeperIds = new Set(available.slice(0, sweepers).map((g) => g.guardId));
  const doors = new Map(level.doors.map((d) => [seamKey(d.roomA, d.roomB), d.tile]));
  const crossings = new Map();
  const order = (g) => [+!sweeperIds.has(g.guardId), g.guardId];
  for (const guard of [...level.guards].sort((a, b) => compare(order(a), order(b)))) {
    const start = worldToTile(guard.position);
    let room = home.get(guard.guardId);
    guard.grade = sentryIds.has(guard.guardId) ? GUARD_GRADE.ELITE
      : sweeperIds.has(guard.guardId) ? GUARD_GRADE.INTERCEPTOR : GUARD_GRADE.STANDARD;
    const local = generator.roomAnchor(level.rooms[room], level.grid, blocked, start, true);
    const route = [start, local];
    const visited = new Set([0, exfil, room]);
    const legs = guard.grade === GUARD_GRADE.INTERCEPTOR && level.tier >= 4 ? 2 : 1;
    if (guard.grade === GUARD_GRADE.ELITE) {
      const choices = level.adjacency.get(room).filter((n) => !visited.has(n));
      if (choices.length) {
        const target = choices.sort((a, b) => compare(pressure(b), pressure(a)))[0];
        route.splice(1, 0, doors.get(seamKey(room, target)));
      }
    } else {
      for (let i = 0; i < legs; i++) {
        const choices = level.adjacency.get(room).filter((n) => !visited.has(n));
        if (!choices.length) break;
        const score = (n) => [-(crossings.get(seamKey(room, n)) || 0), ...pressure(n)];
        const target = choices.sort((a, b) => compare(score(b), score(a)))[0];
        const seam = seamKey(room, target);
        const door = doors.get(seam);
        crossings.set(seam, (crossings.get(seam) || 0) + 1);
        route.push(door, generator.roomAnchor(level.rooms[target], level.grid, blocked, door, false));
        visited.add(target);
        room = target;
      }
    }
    const unique = new Map(route.map((tile) => [tileKey(...tile), tile]));
    if (unique.size < 3) {
      const localRoom = level.rooms[room];
      let nearest = null;
      let distance = Infinity;
      for (let y = localRoom.y + 1; y < localRoom.y + ROOM_HEIGHT_TILES; y++) {
        for (let x = localRoom.x + 1; x < localRoom.x + ROOM_WIDTH_TILES; x++) {
          if (unique.has(tileKey(x, y)) || !walkable(level.grid, blocked, x, y)) continue;
          const d = Math.abs(x - local[0]) + Math.abs(y - local[1]);
          if (d < distance) {
            distance = d;
            nearest = [x, y];
          }
        }
      }
      if (nearest) unique.set(tileKey(...nearest), nearest);
    }
    guard.patrol = [...unique.values()].map(([x, y]) => tileCenter(x, y));
  }
}

function validateRoutes(level, blocked, { walkable, worldToTile }) {
  if (level.tier === 1) return true;
  const entrances = level.rooms.map(() => []);
  for (const door of level.doors) {
    const [a, b] = approaches(level, door);
    entrances[door.roomA].push(a);
    entrances[door.roomB].push(b);
  }
  entrances[0].push(worldToTile(level.spawn));
  entrances.at(-1).push(worldToTile(level.extraction));
  for (const r of level.rooms) {
    const required = entrances[r.roomId];
    const queue = [required[0]];
    const seen = new Set([tileKey(...required[0])]);
    for (let i = 0; i < queue.length; i++) {
      const [x, y] = queue[i];
      for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const key = tileKey(a, b);
        if (seen.has(key) || a <= r.x || a >= r.x + ROOM_WIDTH_TILES || b <= r.y || b >= r.y + ROOM_HEIGHT_TILES) continue;
        if (walkable(level.grid, blocked, a, b)) {
          seen.add(key);
          queue.push([a, b]);
        }
      }
    }
    if (!required.every((tile) => seen.has(tileKey(...tile)))) return false;
  }
  return true;
}

export function stageOpsLayout(level, rng, generator, geometry) {
  const { tier } = level;
  level.ruleset = 'ops';
  level.doctrine = tier === 1 ? 'orientation' : tier === 2 ? 'watch' : rng.integers(0, 2) ? 'crosswatch' : 'relay';
  level.priorityTerminalId = null;
  level.bypassDoors = [];
  const blocked = geometry.blockedTiles(level.props);
  if (tier > 1 && !openBypasses(level, blocked, geometry)) return false;
  stageObjectives(level, geometry);
  stageGuards(level, blocked, generator, geometry);
  return validateRoutes(level, blocked, geometry);
}
