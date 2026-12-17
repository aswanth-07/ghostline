// Paired with src/ghostline/ops_encounters.py. The classic stream never sees
// this director or its extra RNG draw.
import { GUARD_GRADE, ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TILE_DOOR } from './config.js';

const { ELITE, INTERCEPTOR, STANDARD } = GUARD_GRADE;
const DIRECTIONS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
const ROLE_COUNTS = { 3: [1, 0], 4: [1, 1], 5: [1, 1], 6: [2, 1] };
export const OPENING_POST_CLEARANCE = 10;
export const OPENING_ROUTE_CLEARANCE = 7;
export const POST_SEPARATION = 5;
const key = (p) => `${p[0]},${p[1]}`;
const seamKey = (a, b) => `${Math.min(a, b)}:${Math.max(a, b)}`;
const distance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const square = (x, y) => x * x + y * y;
const compare = (a, b) => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
};

function jitter(salt, ...keys) {
  for (const value of keys) {
    salt = Math.imul(salt ^ value, 0x45D9F3B) >>> 0;
    salt = (salt ^ (salt >>> 16)) >>> 0;
  }
  return salt % 17;
}

function distances(adjacency, start) {
  const steps = new Map([[start, 0]]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const room = queue[i];
    for (const next of adjacency.get(room)) {
      if (!steps.has(next)) {
        steps.set(next, steps.get(room) + 1);
        queue.push(next);
      }
    }
  }
  return steps;
}

function reachableFrom(level, blocked, start, walkable) {
  const seen = new Set([key(start)]);
  const queue = [start];
  for (let i = 0; i < queue.length; i++) {
    const [x, y] = queue[i];
    for (const [dx, dy] of DIRECTIONS) {
      const point = [x + dx, y + dy];
      const id = key(point);
      if (!seen.has(id) && walkable(level.grid, blocked, ...point)) {
        seen.add(id);
        queue.push(point);
      }
    }
  }
  return seen;
}

function outsideWatch(start, heading, objectives) {
  const fx = heading[0] - start[0];
  const fy = heading[1] - start[1];
  for (const objective of objectives) {
    const dx = objective[0] - start[0];
    const dy = objective[1] - start[1];
    const distanceSq = square(dx, dy);
    const dot = dx * fx + dy * fy;
    if (distanceSq <= 49 && (dot >= 0 || 256 * dot * dot <= distanceSq * square(fx, fy))) return false;
  }
  return true;
}

export function stageOpsEncounters(level, blocked, rng, _generator, geometry) {
  if (!level.guards.length) return true;
  const { roomAtTile, tileCenter, walkable, worldToTile } = geometry;
  const [sweeperCount, sentryCount] = ROLE_COUNTS[level.tier];
  const salt = rng.integers(0, 1 << 30);
  const spawn = worldToTile(level.spawn);
  const extraction = worldToTile(level.extraction);
  const exfil = level.rooms.length - 1;
  const objectives = [spawn, extraction, ...level.terminals.map(terminal => worldToTile(terminal.position))];
  const cameraTiles = new Set(level.cameras.map(camera => key(worldToTile(camera.position))));
  const priority = level.terminals.find(t => t.terminalId === level.priorityTerminalId) ?? level.terminals[0];
  const priorityRoom = roomAtTile(level.rooms, ...worldToTile(priority.position));
  const roomDistance = level.rooms.map(room => distances(level.adjacency, room.roomId));
  const doors = new Map(level.doors.map(door => [seamKey(door.roomA, door.roomB), door.tile]));
  const doorTiles = [...doors.values()];
  const bypasses = new Set(level.bypassDoors.map(key));
  const reachable = reachableFrom(level, blocked, spawn, walkable);
  const sockets = new Map();
  const posts = new Map();
  for (const room of level.rooms) {
    if (room.roomId === 0 || room.roomId === exfil) continue;
    const points = [];
    for (let y = room.y + 1; y < room.y + ROOM_HEIGHT_TILES; y++) {
      for (let x = room.x + 1; x < room.x + ROOM_WIDTH_TILES; x++) {
        const point = [x, y];
        if (reachable.has(key(point)) && level.grid.get(x, y) !== TILE_DOOR &&
            distance(point, spawn) >= OPENING_ROUTE_CLEARANCE) points.push(point);
      }
    }
    sockets.set(room.roomId, points);
    posts.set(room.roomId, points.filter(tile =>
      !cameraTiles.has(key(tile)) && distance(tile, spawn) >= OPENING_POST_CLEARANCE
      && objectives.every(target => distance(tile, target) > 4)
      && doorTiles.every(seam => distance(tile, seam) >= 2)));
  }
  const neighbourhood = new Map([...sockets.keys()].map(room => [
    room,
    level.adjacency.get(room).filter(target => sockets.has(target)
      && distance(doors.get(seamKey(room, target)), spawn) >= OPENING_ROUTE_CLEARANCE),
  ]));
  const assignments = [];
  const coverage = new Map();
  const crossings = new Map();
  const count = (map, id) => map.get(id) ?? 0;
  const increment = (map, id) => map.set(id, count(map, id) + 1);
  const roster = [...level.guards].sort((a, b) => jitter(salt, a.guardId, 17) - jitter(salt, b.guardId, 17) || a.guardId - b.guardId);
  const roles = Array(sentryCount).fill(ELITE).concat(Array(sweeperCount).fill(INTERCEPTOR));

  function pressure(room, grade) {
    const degree = neighbourhood.get(room).length;
    const fromPriority = roomDistance[priorityRoom].get(room);
    const fromExit = roomDistance[exfil].get(room);
    if (grade === ELITE) return 4 * degree - 9 * (level.doctrine === 'relay' ? fromExit : fromPriority);
    if (grade === INTERCEPTOR) return (level.layoutArchetype === 'hub' ? 5 : 3) * degree - 2 * fromPriority;
    return 3 * Math.min(3, roomDistance[0].get(room)) + Number(degree > 0);
  }

  function anchor(room, origin, guardId, desired, exclude) {
    let best = null;
    let bestKey = null;
    for (const tile of sockets.get(room)) {
      if (exclude.has(key(tile))) continue;
      const openSides = DIRECTIONS.filter(([dx, dy]) => reachable.has(key([tile[0] + dx, tile[1] + dy]))).length;
      const score = [-5 * Math.abs(distance(origin, tile) - desired) + jitter(salt, guardId, room, ...tile) + openSides, -tile[1], -tile[0]];
      if (best === null || compare(score, bestKey) > 0) {
        best = tile;
        bestKey = score;
      }
    }
    return best;
  }

  for (const [index, guard] of roster.entries()) {
    const grade = roles[index] ?? STANDARD;
    const options = [];
    for (const [room, points] of posts) {
      const separation = assignments.length
        ? Math.min(...assignments.map(([used]) => roomDistance[room].get(used))) : 2;
      const pressureScore = pressure(room, grade) + 9 * Math.min(separation, 3) - 30 * count(coverage, room);
      for (const tile of points) {
        if (assignments.some(([, previous]) => distance(tile, previous) < POST_SEPARATION)) continue;
        options.push({ score: [pressureScore + jitter(salt, guard.guardId, room, ...tile), -room, -tile[1], -tile[0]], room, tile });
      }
    }
    options.sort((a, b) => compare(b.score, a.score));
    let route = [];
    let home, start;
    for (const option of options) {
      home = option.room;
      start = option.tile;
      if (grade === ELITE) {
        const possible = [];
        for (const next of neighbourhood.get(home)) {
          const seam = doors.get(seamKey(home, next));
          if (bypasses.has(key(seam)) || distance(start, seam) < 3 || distance(start, seam) > 7) continue;
          if (outsideWatch(start, seam, objectives)) possible.push({
            score: [4 * pressure(next, grade) + jitter(salt, guard.guardId, ...seam), ...seam], tile: seam,
          });
        }
        possible.sort((a, b) => compare(b.score, a.score));
        let heading = possible[0]?.tile;
        if (!heading) {
          const directions = sockets.get(home)
            .filter(point => distance(start, point) > 0 && outsideWatch(start, point, objectives));
          directions.sort((a, b) => compare(
            [-jitter(salt, guard.guardId, ...a), ...a], [-jitter(salt, guard.guardId, ...b), ...b],
          ));
          heading = directions[0];
        }
        if (!heading) continue;
        route = [start, heading];
      } else {
        route = [start];
      }
      break;
    }
    if (!route.length) return false;
    assignments.push([home, start]);
    increment(coverage, home);
    const exclude = () => new Set(route.map(key));
    const local = anchor(home, start, guard.guardId, 4, exclude());
    if (local) route.push(local);

    let room = home;
    const visited = new Set([home]);
    const legs = grade === INTERCEPTOR && level.tier >= 4 ? 2 : Number(grade !== ELITE);
    for (let i = 0; i < legs; i++) {
      const choices = neighbourhood.get(room).filter(n => !visited.has(n) && sockets.get(n).length);
      if (!choices.length) break;
      const score = (n) => {
        const door = doors.get(seamKey(room, n));
        return [
          pressure(n, grade) - 34 * count(crossings, key(door)) - 12 * count(coverage, n)
          - 18 * Number(bypasses.has(key(door))) + jitter(salt, guard.guardId, room, n),
          -n,
        ];
      };
      choices.sort((a, b) => compare(score(b), score(a)));
      const next = choices[0];
      const door = doors.get(seamKey(room, next));
      const target = anchor(next, door, guard.guardId, 3, exclude());
      if (!target) break;
      route.push(door, target);
      increment(crossings, key(door));
      increment(coverage, next);
      visited.add(next);
      room = next;
    }
    if (route.length < 3) {
      const fallback = anchor(home, start, guard.guardId, 5, exclude());
      if (!fallback) return false;
      route.push(fallback);
    }
    if (visited.size > 1) route.push(...route.slice(1, -1).reverse());
    guard.grade = grade;
    guard.position = tileCenter(...start);
    guard.patrol = route.map(point => tileCenter(...point));
  }
  return true;
}
