// Paired with src/ghostline/ops_generation.py. The classic stream is untouched.
import { ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TILE_DOOR, TILE_WALL } from './config.js';
import { Generator, SeedSequence } from './pcg64.js';
import { stageOpsEncounters } from './ops-encounters.js';

const layoutArchetypes = ['circuit', 'switchback', 'hub'];
const layoutDomain = 0x4F50534D;
const minGraphLoops = [0, 0, 1, 1, 2, 2, 3];

const specialist = new Set(['security', 'server', 'vault']);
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

function stageTopology(level, blocked, rng, { worldToTile, walkable }) {
  const byCoords = new Map(level.rooms.map((r) => [tileKey(r.column, r.row), r]));
  const maxCol = level.rooms.at(-1).column;
  const maxRow = level.rooms.at(-1).row;
  const security = level.cameras.map((camera) => worldToTile(camera.position));
  const horizontal = level.layoutAxis === 'horizontal';
  const handed = rng.integers(0, 2);
  const transverseEnd = horizontal ? maxRow : maxCol;
  const longitudinalEnd = horizontal ? maxCol : maxRow;
  const center = Math.floor((transverseEnd + handed) / 2);
  const midpoint = Math.floor((longitudinalEnd + handed) / 2);
  const ranked = [];
  for (const r of level.rooms) {
    for (const [acrossColumns, col, row, x, y] of [
      [true, r.column + 1, r.row, r.x + ROOM_WIDTH_TILES, r.y + Math.floor(ROOM_HEIGHT_TILES / 2)],
      [false, r.column, r.row + 1, r.x + Math.floor(ROOM_WIDTH_TILES / 2), r.y + ROOM_HEIGHT_TILES],
    ]) {
      const neighbour = byCoords.get(tileKey(col, row));
      if (!neighbour) continue;
      const perimeter = acrossColumns ? r.row === 0 || r.row === maxRow : r.column === 0 || r.column === maxCol;
      const along = acrossColumns === horizontal;
      const long = horizontal ? r.column : r.row;
      const short = horizontal ? r.row : r.column;
      let priority;
      if (level.layoutArchetype === 'circuit') priority = perimeter ? 5 : 1;
      else if (level.layoutArchetype === 'switchback') {
        const turnAt = (short + handed) % 2 ? longitudinalEnd : 0;
        priority = along || long === turnAt ? 5 : (long === 0 || long === longitudinalEnd ? 2 : 0);
      } else priority = along ? (short === center ? 5 : 1) : (long === midpoint ? 5 : 2);
      const offsets = [1, -1, 2, -2];
      const first = rng.integers(0, offsets.length);
      const tie = rng.integers(0, 2 ** 31);
      for (const delta of [...offsets.slice(first), ...offsets.slice(0, first), 0]) {
        const tile = acrossColumns ? [x, y + delta] : [x + delta, y];
        const door = { tile, roomA: r.roomId, roomB: neighbour.roomId };
        if (security.some(([sx, sy]) => Math.abs(tile[0] - sx) + Math.abs(tile[1] - sy) <= 2)) continue;
        if (approaches(level, door).every(([a, b]) => walkable(level.grid, blocked, a, b))) {
          ranked.push([-priority, tie, door.roomA, door.roomB, door]);
          break;
        }
      }
    }
  }
  ranked.sort((a, b) => compare(a.slice(0, 4), b.slice(0, 4)));
  const parents = level.rooms.map((room) => room.roomId);
  const root = (room) => {
    while (parents[room] !== room) {
      parents[room] = parents[parents[room]];
      room = parents[room];
    }
    return room;
  };
  const tree = [], optional = [];
  for (const [, , , , door] of ranked) {
    const a = root(door.roomA), b = root(door.roomB);
    if (a !== b) {
      tree.push(door);
      parents[b] = a;
    } else optional.push(door);
  }
  if (tree.length !== level.rooms.length - 1) return false;
  for (const door of level.doors) level.grid.set(...door.tile, TILE_WALL);
  level.doors = [];
  level.adjacency = new Map(level.rooms.map((room) => [room.roomId, []]));
  const loopTarget = minGraphLoops[level.tier] + +(level.tier >= 3 && level.layoutArchetype === 'hub');
  for (const door of [...tree, ...optional.slice(0, loopTarget)]) openDoor(level, door);
  return level.tier === 1 || openBypasses(level, optional.slice(loopTarget));
}

function openDoor(level, door) {
  level.grid.set(...door.tile, TILE_DOOR);
  level.doors.push(door);
  level.adjacency.get(door.roomA).push(door.roomB);
  level.adjacency.get(door.roomB).push(door.roomA);
}

function openBypasses(level, candidates) {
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
    openDoor(level, door);
    level.bypassDoors.push(door.tile);
  }
}

function stageBaffles(level, blocked, rng, { walkable, worldToTile }) {
  level.baffleTiles = [];
  if (level.tier === 1) return true;
  const motif = {
    circuit: [[-1, 0], [0, 0], [1, 0]],
    switchback: [[-1, 0], [0, 0], [0, 1]],
    hub: [[-1, 0], [0, 0], [1, 0], [0, 1]],
  }[level.layoutArchetype];
  const vertical = level.layoutAxis === 'vertical';
  const rooms = level.rooms.slice(1, -1);
  rng.shuffle(rooms);
  const essential = [level.spawn, level.extraction, ...level.cameras.map(c => c.position),
    ...level.terminals.map(t => t.position)].map(worldToTile);
  let budget = Math.floor(level.tier / 2);
  for (const room of rooms) {
    const anchors = [];
    for (const y of [3, 4, 5]) for (const x of [3, 5, 7]) anchors.push([x, y]);
    rng.shuffle(anchors);
    const mirrored = rng.integers(0, 2) ? -1 : 1;
    const walk = new Map();
    for (let y = room.y + 1; y < room.y + ROOM_HEIGHT_TILES; y++) {
      for (let x = room.x + 1; x < room.x + ROOM_WIDTH_TILES; x++) {
        if (walkable(level.grid, blocked, x, y)) walk.set(tileKey(x, y), [x, y]);
      }
    }
    for (const [cx, cy] of anchors) {
      const walls = motif.map(([dx, dy]) => [
        room.x + cx + (vertical ? dy * mirrored : dx),
        room.y + cy + (vertical ? dx : dy * mirrored),
      ]);
      if (!walls.every(([x, y]) => walk.has(tileKey(x, y)))) continue;
      if (walls.some(([x, y]) => essential.some(([tx, ty]) => Math.abs(x - tx) + Math.abs(y - ty) <= 1))) continue;
      const floor = new Map(walk);
      for (const [x, y] of walls) floor.delete(tileKey(x, y));
      const queue = [floor.values().next().value];
      const seen = new Set([tileKey(...queue[0])]);
      for (let i = 0; i < queue.length; i++) {
        const [x, y] = queue[i];
        for (const [a, b] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          const key = tileKey(a, b);
          if (floor.has(key) && !seen.has(key)) {
            seen.add(key);
            queue.push([a, b]);
          }
        }
      }
      if (seen.size !== floor.size) continue;
      for (const [x, y] of walls) level.grid.set(x, y, TILE_WALL);
      level.baffleTiles.push(...walls);
      budget--;
      break;
    }
    if (budget === 0) break;
  }
  return level.baffleTiles.length > 0;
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
  const layoutSeed = new SeedSequence([level.seed, tier, layoutDomain]).generateState32(1)[0];
  const layoutRng = new Generator(layoutSeed);
  level.ruleset = 'ops';
  level.layoutArchetype = layoutArchetypes[layoutRng.integers(0, layoutArchetypes.length)];
  level.layoutAxis = layoutRng.integers(0, 2) ? 'vertical' : 'horizontal';
  level.doctrine = tier === 1 ? 'orientation' : tier === 2 ? 'watch' : rng.integers(0, 2) ? 'crosswatch' : 'relay';
  level.priorityTerminalId = null;
  level.bypassDoors = [];
  const blocked = geometry.blockedTiles(level.props);
  if (!stageTopology(level, blocked, rng, geometry)) return false;
  if (!stageBaffles(level, blocked, rng, geometry)) return false;
  stageObjectives(level, geometry);
  if (!stageOpsEncounters(level, blocked, rng, generator, geometry)) return false;
  return validateRoutes(level, blocked, geometry);
}
