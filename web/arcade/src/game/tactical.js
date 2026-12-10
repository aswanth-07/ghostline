// Tactical layout and security rules. The released v1 generator and
// simulation stay untouched: this module rewrites a v1 level's terminals,
// cameras and guards, and adds a rules pass around every core tick.
//
// Layout
//   - Exact-quota terminals (at most three) spread over distinct wings.
//   - Readable guard routes: two-room beats, four-room loops, corridor walkers
//     through three rooms, and sentries posted in high-value rooms. Routes
//     spread over different rooms, start phase-offset, and never post a guard
//     in the spawn room, the extraction room or on the extraction doorway.
//   - Wall-mounted cameras that ease between the ends of a stored sweep arc
//     (sweepCenter +/- sweepRange) and hold at each end. No sweep ever covers
//     spawn, extraction or a spawn doorway, and every terminal keeps at least
//     two approach tiles outside every sweep.
//
// Rules (Tactical only; v1 never calls these)
//   - beforeTacticalTick snapshots sensor state and steers each camera.
//   - stepTacticalSecurity runs after the core tick: a pulse briefly dazzles
//     nearby guards, a per-level cap on the guards answering one incident
//     (radioed guards past the cap keep to their route), radio reports that
//     stay fixed at the reported point, camera locks that send the nearest
//     free guard to investigate, chasers that cannot track through walls and
//     tire below the runner's pace, natural look-around dwells at patrol
//     points, and separation so guards never overlap.

import {
  CAMERA_VISION_DISTANCE, GUARD_CHASE_SPEED_RATIOS, GUARD_GRADE_SPEED_MULTIPLIERS, GUARD_MODE, GUARD_PATROL_DWELL_SECONDS,
  GUARD_SEARCH_DURATION_MULTIPLIERS, PLAYER_SPEED, PULSE_RADIUS, ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, SIM_HZ, TAU, TILE_FLOOR, TILE_SIZE, TILE_WALL,
} from '../core/config.js';
import { Generator, SeedSequence } from '../core/pcg64.js';
import {
  LevelGenerator, blockedTiles, cameraCanSweepPosition, floodFill, roomAtTile, tileCenter, worldToTile,
} from '../core/generation.js';

// guards/cameras: placed counts (never below the v1 tier). responders: most
// guards answering one incident at once, chasing or radio-dispatched; guards
// radioed past the cap keep to their route. cameraDispatch: guards a camera
// lock sends to the reported point.
export const TACTICAL_SPECS = Object.freeze({
  1: Object.freeze({ guards: 1, cameras: 1, pulseCharges: 1, drones: false, droneTrace: 101, responders: 1, cameraDispatch: 1 }),
  2: Object.freeze({ guards: 1, cameras: 2, pulseCharges: 2, drones: false, droneTrace: 101, responders: 1, cameraDispatch: 1 }),
  3: Object.freeze({ guards: 3, cameras: 2, pulseCharges: 2, drones: false, droneTrace: 101, responders: 1, cameraDispatch: 1 }),
  4: Object.freeze({ guards: 3, cameras: 3, pulseCharges: 3, drones: true, droneTrace: 90, responders: 2, cameraDispatch: 1 }),
  5: Object.freeze({ guards: 4, cameras: 4, pulseCharges: 4, drones: true, droneTrace: 84, responders: 2, cameraDispatch: 1 }),
  6: Object.freeze({ guards: 5, cameras: 5, pulseCharges: 4, drones: true, droneTrace: 74, responders: 2, cameraDispatch: 1 }),
});

const { PATROL, INVESTIGATE, SEARCH, CHASE, RETURN } = GUARD_MODE;
const DT = 1 / SIM_HZ;
const CARDINALS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const AROUND = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const MAX_TERMINALS = 3;
const CAMERA_RANGES = [0.8, 0.65, 0.5];
const CAMERA_NOTICE_FREEZE = 0.35;
const DISPATCH_RADIUS = 440;
const GUARD_SPACING = 22;
const SPACING_STEP = 2.0;
// Core walking paces (px/s) before the grade multiplier.
const PATROL_SPEED = 54.0;
const SEARCH_SPEED = 69.0;
// Chasers run at 90% of the core chase pace (below the runner's walk), then
// tire from 2 s into a sprint down to 60% of it by 6 s.
const CHASE_SPEED_SCALE = 0.9;
const FATIGUE_START = 2.0;
const FATIGUE_END = 6.0;
const FATIGUE_FLOOR = 0.6;
// A pulse dazzles guards within its radius for this long; a chaser it breaks
// searches for the core pulse time.
const GUARD_DAZZLE_SECONDS = 1.5;
const PULSE_SEARCH_SECONDS = 2.5;
// A chaser that reaches the last sighting without seeing the runner turns on
// the spot like a core search (radius px, turn rad/s).
const LOST_RADIUS = 18;
const LOST_TURN_SPEED = 1.45;
// Route weight of a data room on levels 1-2: the first patrols teach reading a
// route without standing over the objective.
const EARLY_TERMINAL_ROOM_WEIGHT = -1.5;

const specFor = (tier) => TACTICAL_SPECS[tier] || TACTICAL_SPECS[6];
const key = (x, y) => `${x},${y}`;
const manhattan = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
const ease = (u) => u * u * (3 - 2 * u);
const wrapAngle = (a) => a - TAU * Math.floor((a + Math.PI) / TAU);
const same = (a, b) => a[0] === b[0] && a[1] === b[1];

// Camera sweep position in [-1, 1] after t seconds: ease across, hold, ease back, hold.
export function cameraSweepOffset(t, move, hold) {
  const period = 2 * (move + hold);
  let u = t - period * Math.floor(t / period);
  if (u < move) return -1 + 2 * ease(u / move);
  u -= move;
  if (u < hold) return 1;
  u -= hold;
  if (u < move) return 1 - 2 * ease(u / move);
  return -1;
}

// Whether any angle of the camera's full sweep can see `point`.
export function cameraSweepCovers(level, blocked, camera, point) {
  const center = camera.sweepCenter ?? camera.baseAngle;
  const range = camera.sweepRange ?? camera.sweep;
  return cameraCanSweepPosition(level.grid, blocked, camera.position, center, point, range);
}

function walkable(ctx, x, y) {
  return ctx.grid.inside(x, y) && ctx.grid.get(x, y) !== TILE_WALL && !ctx.blocked.has(key(x, y));
}

function openAround(ctx, x, y) {
  let open = 0;
  for (const [dx, dy] of AROUND) if (walkable(ctx, x + dx, y + dy)) open += 1;
  return open;
}

function clearLine(ctx, a, b) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const distance = Math.hypot(dx, dy);
  for (let s = 12; s < distance; s += 12) {
    const tx = Math.floor((a[0] + (dx * s) / distance) / TILE_SIZE);
    const ty = Math.floor((a[1] + (dy * s) / distance) / TILE_SIZE);
    if (!walkable(ctx, tx, ty)) return false;
  }
  return true;
}

function rayLength(ctx, origin, angle) {
  const cx = Math.cos(angle);
  const cy = Math.sin(angle);
  let d = 0;
  while (d < CAMERA_VISION_DISTANCE) {
    d += 14;
    if (!walkable(ctx, Math.floor((origin[0] + cx * d) / TILE_SIZE), Math.floor((origin[1] + cy * d) / TILE_SIZE))) break;
  }
  return Math.min(d, CAMERA_VISION_DISTANCE);
}

// First maximal element in iteration order.
function pick(points, score) {
  let best = null;
  let bestScore = -Infinity;
  for (const point of points) {
    const s = score(point);
    if (s > bestScore) {
      best = point;
      bestScore = s;
    }
  }
  return best;
}

function roomCells(room, visit) {
  for (let y = room.y + 1; y < room.y + ROOM_HEIGHT_TILES; y++) {
    for (let x = room.x + 1; x < room.x + ROOM_WIDTH_TILES; x++) visit(x, y);
  }
}

// ------------------------------------------------------------------ terminals
// Select well-spaced terminals and assign values summing exactly to quota.
function pruneExactQuotaTerminals(level, spawnTile) {
  const quota = level.quota;
  const targetCount = Math.min(
    level.terminals.length,
    Math.max(Math.ceil(quota / 3), Math.min(MAX_TERMINALS, Math.ceil(quota / 2))),
  );
  const scored = level.terminals.map((t) => {
    const tile = worldToTile(t.position);
    const room = level.rooms[roomAtTile(level.rooms, tile[0], tile[1])];
    const specBonus = (room.role === 'vault' || room.role === 'server' || room.role === 'security') ? 10 : room.role === 'lab' ? 5 : 0;
    return { t, tile, score: manhattan(tile, spawnTile) + specBonus };
  }).sort((a, b) => b.score - a.score);

  const chosen = [scored[0]];
  const rest = scored.slice(1);
  while (chosen.length < targetCount && rest.length) {
    let bestIdx = 0;
    let bestVal = -Infinity;
    for (let i = 0; i < rest.length; i++) {
      let minSep = Infinity;
      for (const c of chosen) minSep = Math.min(minSep, manhattan(rest[i].tile, c.tile));
      const val = minSep * 1.6 + rest[i].score * 0.4;
      if (val > bestVal) {
        bestVal = val;
        bestIdx = i;
      }
    }
    chosen.push(rest.splice(bestIdx, 1)[0]);
  }

  chosen.sort((a, b) => b.score - a.score);
  const values = new Array(chosen.length).fill(1);
  let remaining = quota - chosen.length;
  for (let pass = 0; pass < 3 && remaining > 0; pass++) {
    for (let i = 0; i < values.length && remaining > 0; i++) {
      if (values[i] < 3) {
        values[i] += 1;
        remaining -= 1;
      }
    }
  }
  return chosen.map((entry, idx) => ({
    terminalId: idx,
    position: new Float32Array(entry.t.position),
    value: values[idx],
    hackSeconds: 0.78 + 0.22 * values[idx],
    progress: 0.0,
    completed: false,
  }));
}

// ------------------------------------------------------------------- cameras
// Rooms ranked for surveillance: terminal rooms, extraction neighbours, junctions.
function cameraRooms(ctx) {
  const { level, rng } = ctx;
  const exitNeighbours = new Set(level.adjacency.get(ctx.exitId) || []);
  return level.rooms.slice(1, -1).map((room) => {
    let priority = (level.adjacency.get(room.roomId) || []).length * 2 + rng.random();
    if (ctx.terminalRooms.has(room.roomId)) priority += 12;
    if (exitNeighbours.has(room.roomId)) priority += 6;
    if (room.role === 'security' || room.role === 'vault' || room.role === 'server') priority += 4;
    return { room, priority };
  }).sort((a, b) => b.priority - a.priority).map((entry) => entry.room);
}

function cameraKeepsFairness(ctx, probe, cameras) {
  const { level, blocked } = ctx;
  if (cameraSweepCovers(level, blocked, probe, level.spawn)) return false;
  if (cameraSweepCovers(level, blocked, probe, level.extraction)) return false;
  for (const door of ctx.spawnDoors) if (cameraSweepCovers(level, blocked, probe, tileCenter(door[0], door[1]))) return false;
  for (const approaches of ctx.approaches) {
    let safe = 0;
    for (const point of approaches) {
      if (cameraSweepCovers(level, blocked, probe, point)) continue;
      if (cameras.some((camera) => cameraSweepCovers(level, blocked, camera, point))) continue;
      safe += 1;
    }
    if (safe < 2) return false;
  }
  return true;
}

function bestCameraIn(ctx, room, cameras) {
  const { level, rng } = ctx;
  const tiles = [];
  roomCells(room, (x, y) => {
    if (ctx.grid.get(x, y) !== TILE_FLOOR || ctx.blocked.has(key(x, y)) || !ctx.reachable.has(key(x, y))) return;
    const tile = [x, y];
    if (manhattan(tile, ctx.spawnTile) < 7 || manhattan(tile, ctx.exitTile) < 5) return;
    if (ctx.terminalTiles.some((t) => manhattan(tile, t) < 3)) return;
    if (ctx.doorTiles.some((d) => manhattan(tile, d) < 2)) return;
    if (cameras.some((c) => manhattan(tile, worldToTile(c.position)) < 5)) return;
    let walls = 0;
    for (const [dx, dy] of CARDINALS) if (ctx.grid.get(x + dx, y + dy) === TILE_WALL) walls += 1;
    if (walls) tiles.push({ tile, walls, order: rng.random() });
  });
  tiles.sort((a, b) => b.walls - a.walls || a.order - b.order);
  const roomDoors = level.doors.filter((d) => d.roomA === room.roomId || d.roomB === room.roomId);
  const phase = rng.uniform(0.0, TAU / 16);
  let best = null;
  for (const { tile } of tiles.slice(0, 8)) {
    const position = tileCenter(tile[0], tile[1]);
    for (let i = 0; i < 16; i++) {
      const center = phase + (i * TAU) / 16;
      const reach = rayLength(ctx, position, center);
      if (reach < 96) continue;
      for (const range of CAMERA_RANGES) {
        const probe = { position, sweepCenter: center, sweepRange: range };
        let doors = 0;
        for (const d of roomDoors) if (cameraSweepCovers(level, ctx.blocked, probe, tileCenter(d.tile[0], d.tile[1]))) doors += 1;
        const score = doors * 120 + reach + 0.4 * (rayLength(ctx, position, center - range) + rayLength(ctx, position, center + range)) + range * 60;
        if (best && score <= best.score) continue;
        if (!cameraKeepsFairness(ctx, probe, cameras)) continue;
        best = { score, position, center, range };
      }
    }
  }
  return best;
}

function placeCameras(ctx, count) {
  const cameras = [];
  const rooms = cameraRooms(ctx);
  const usedRooms = new Set();
  for (let pass = 0; pass < 2 && cameras.length < count; pass++) {
    for (const room of rooms) {
      if (cameras.length >= count) break;
      if (pass === 0 && usedRooms.has(room.roomId)) continue;
      const best = bestCameraIn(ctx, room, cameras);
      if (!best) continue;
      usedRooms.add(room.roomId);
      const move = ctx.rng.uniform(2.3, 3.5);
      const hold = ctx.rng.uniform(0.8, 1.4);
      const phase = ctx.rng.uniform(0, 2 * (move + hold));
      const angle = best.center + best.range * cameraSweepOffset(phase, move, hold);
      cameras.push({
        cameraId: cameras.length,
        position: best.position,
        angle,
        baseAngle: angle,
        sweep: 0.0,
        speed: 0.0,
        disabledFor: 0.0,
        detected: false,
        awareness: 0.0,
        sweepCenter: best.center,
        sweepRange: best.range,
        sweepMove: move,
        sweepHold: hold,
        sweepPhase: phase,
      });
    }
  }
  return cameras;
}

// -------------------------------------------------------------------- guards
// Tiles a guard may stop and look around from.
function lookPoints(ctx, room, strict) {
  const points = [];
  roomCells(room, (x, y) => {
    if (ctx.grid.get(x, y) !== TILE_FLOOR || ctx.blocked.has(key(x, y)) || !ctx.reachable.has(key(x, y))) return;
    const tile = [x, y];
    if (manhattan(tile, ctx.spawnTile) < 8 || manhattan(tile, ctx.exitTile) < 6) return;
    if (ctx.terminalTiles.some((t) => manhattan(tile, t) < (strict ? 3 : 2))) return;
    if (ctx.doorTiles.some((d) => manhattan(tile, d) < 2)) return;
    if (ctx.exitDoors.some((d) => manhattan(tile, d) < 4)) return;
    if (ctx.cameraTiles.some((c) => same(c, tile))) return;
    if (openAround(ctx, x, y) < (strict ? 6 : 4)) return;
    if (strict) {
      const c = tileCenter(x, y);
      if (Math.hypot(c[0] - ctx.level.spawn[0], c[1] - ctx.level.spawn[1]) < 330 && clearLine(ctx, c, ctx.level.spawn)) return;
    }
    points.push(tile);
  });
  return points;
}

function central(room, points) {
  const [cx, cy] = room.centerTile;
  return pick(points, (p) => -manhattan(p, [cx, cy]));
}

function beatRoute(pts, a, b, door) {
  const A = pts.get(a);
  const B = pts.get(b);
  if (!A.length || !B.length) return null;
  const a1 = pick(A, (p) => manhattan(p, door));
  const b1 = pick(B, (p) => manhattan(p, door));
  const b2 = pick(B.filter((p) => manhattan(p, door) >= 3 && manhattan(p, b1) >= 3), (p) => manhattan(p, b1));
  const a2 = pick(A.filter((p) => manhattan(p, door) >= 3 && manhattan(p, a1) >= 3), (p) => manhattan(p, a1));
  const points = [a1, b1];
  const dwell = [2.0, 1.8];
  for (const extra of [b2, a2]) {
    if (!extra) continue;
    points.push(extra);
    dwell.push(1.1);
  }
  return points.length < 3 ? null : { kind: 'beat', rooms: [a, b], points, dwell, amp: 0.85 };
}

function loopRoute(level, pts, ids) {
  const points = [];
  for (const id of ids) {
    const p = central(level.rooms[id], pts.get(id));
    if (!p) return null;
    points.push(p);
  }
  return { kind: 'loop', rooms: ids, points, dwell: [1.5, 1.5, 1.5, 1.5], amp: 0.8 };
}

function walkerRoute(level, pts, ids, doorAB, doorBC) {
  const [a, b, c] = ids;
  const pa = pick(pts.get(a), (p) => manhattan(p, doorAB));
  const pb = pick(pts.get(b), (p) => -(manhattan(p, doorAB) + manhattan(p, doorBC)));
  const pc = pick(pts.get(c), (p) => manhattan(p, doorBC));
  if (!pa || !pb || !pc) return null;
  return { kind: 'walker', rooms: ids, points: [pa, pb, pc, pb], dwell: [1.9, 0, 1.9, 0], amp: 0.9 };
}

function sentryRoute(level, pts, id) {
  const R = pts.get(id);
  const post = central(level.rooms[id], R);
  if (!post) return null;
  const near = R.filter((p) => manhattan(p, post) >= 2 && manhattan(p, post) <= 4);
  const s1 = pick(near, (p) => manhattan(p, post) * 4 + Math.abs(p[0] - post[0]));
  if (!s1) return null;
  const s2 = pick(near.filter((p) => manhattan(p, s1) >= 3), (p) => manhattan(p, s1));
  if (!s2) return null;
  return { kind: 'sentry', rooms: [id], points: [post, s1, s2], dwell: [3.0, 1.3, 1.3], amp: 1.1 };
}

function sweepRoute(level, pts, id) {
  const R = pts.get(id);
  const center = level.rooms[id].centerTile;
  const p1 = pick(R, (p) => manhattan(p, center));
  if (!p1) return null;
  const p2 = pick(R, (p) => manhattan(p, p1));
  const p3 = pick(R, (p) => Math.min(manhattan(p, p1), manhattan(p, p2)));
  if (!p3 || manhattan(p3, p1) < 3 || manhattan(p3, p2) < 3) return null;
  return { kind: 'sweep', rooms: [id], points: [p1, p2, p3], dwell: [1.5, 1.5, 1.5], amp: 0.9 };
}

function routeCandidates(ctx, tier, strict) {
  const { level } = ctx;
  const cols = Math.max(...level.rooms.map((r) => r.column)) + 1;
  const interior = (id) => id > 0 && id < ctx.exitId;
  const pts = new Map(level.rooms.map((room) => [room.roomId, interior(room.roomId) ? lookPoints(ctx, room, strict) : []]));
  const doorOf = new Map(level.doors.map((d) => [key(Math.min(d.roomA, d.roomB), Math.max(d.roomA, d.roomB)), d.tile]));
  const door = (a, b) => doorOf.get(key(Math.min(a, b), Math.max(a, b)));
  const routes = [];
  for (const d of level.doors) {
    if (!interior(d.roomA) || !interior(d.roomB)) continue;
    routes.push(beatRoute(pts, d.roomA, d.roomB, d.tile), beatRoute(pts, d.roomB, d.roomA, d.tile));
  }
  for (const room of level.rooms) {
    const id = room.roomId;
    if (!interior(id)) continue;
    if (room.column + 1 < cols && level.rooms[id + cols]) {
      const ids = [id, id + 1, id + cols + 1, id + cols];
      const doors = [door(ids[0], ids[1]), door(ids[1], ids[2]), door(ids[2], ids[3]), door(ids[3], ids[0])];
      if (ids.every(interior) && doors.every(Boolean)) routes.push(loopRoute(level, pts, ids));
    }
    for (const step of [1, cols]) {
      const a = id - step;
      const c = id + step;
      if (step === 1 && (room.column === 0 || room.column === cols - 1)) continue;
      if (!interior(a) || !interior(c) || !level.rooms[c]) continue;
      const ab = door(a, id);
      const bc = door(id, c);
      if (ab && bc) routes.push(walkerRoute(level, pts, [a, id, c], ab, bc));
    }
    if (tier >= 3 && ctx.terminalRooms.has(id)) routes.push(sentryRoute(level, pts, id));
    routes.push(sweepRoute(level, pts, id));
  }
  return routes.filter(Boolean).map((route) => ({ ...route, jitter: ctx.rng.random() * 0.4, used: 0 }));
}

const KIND_BONUS = { beat: 1.0, loop: 1.3, walker: 0.9, sentry: 1.2, sweep: 0.1 };

function chooseRoutes(ctx, count, tier) {
  const { level } = ctx;
  let candidates = routeCandidates(ctx, tier, true);
  if (candidates.length < Math.min(count, 2)) candidates = candidates.concat(routeCandidates(ctx, tier, false));
  const highValue = (id) => ['vault', 'server', 'security'].includes(level.rooms[id].role);
  const weight = (id) => 1 + (ctx.terminalRooms.has(id) ? (tier <= 2 ? EARLY_TERMINAL_ROOM_WEIGHT : 2) : 0) + ((level.adjacency.get(id) || []).length >= 3 ? 0.6 : 0);
  const covered = new Map();
  const kinds = new Map();
  const chosen = [];
  while (chosen.length < count && candidates.length) {
    let best = null;
    let bestScore = -Infinity;
    for (const route of candidates) {
      let score = KIND_BONUS[route.kind] - 0.9 * (kinds.get(route.kind) || 0) + route.jitter - 20 * route.used;
      if (route.kind === 'loop' && tier < 4) score -= 1.5;
      if (route.kind === 'sentry' && highValue(route.rooms[0])) score += 0.8;
      for (const id of route.rooms) score += covered.has(id) ? -3.5 * covered.get(id) : weight(id);
      if (score > bestScore) {
        best = route;
        bestScore = score;
      }
    }
    best.used += 1;
    chosen.push(best);
    kinds.set(best.kind, (kinds.get(best.kind) || 0) + 1);
    for (const id of best.rooms) covered.set(id, (covered.get(id) || 0) + 1);
  }
  return chosen;
}

function guardGrade(tier, index, total) {
  const fromEnd = total - 1 - index;
  if (tier === 4) return fromEnd === 0 ? 1 : 0;
  if (tier === 5) return fromEnd === 0 ? 2 : fromEnd === 1 ? 1 : 0;
  if (tier >= 6) return fromEnd === 0 ? 2 : fromEnd <= 2 ? 1 : 0;
  return 0;
}

function placeGuards(ctx, count, tier) {
  const routes = chooseRoutes(ctx, count, tier);
  const starts = [];
  const guards = [];
  routes.forEach((route, index) => {
    const n = route.points.length;
    let startIndex = 0;
    let bestScore = -Infinity;
    for (let k = 0; k < n; k++) {
      const tile = route.points[k];
      if (starts.some((s) => same(s.tile, tile))) continue;
      const c = tileCenter(tile[0], tile[1]);
      let spread = 640;
      for (const s of starts) spread = Math.min(spread, Math.hypot(c[0] - s.c[0], c[1] - s.c[1]));
      const fromSpawn = Math.min(900, Math.hypot(c[0] - ctx.level.spawn[0], c[1] - ctx.level.spawn[1]));
      const score = spread + 0.25 * fromSpawn - (route.dwell[k] === 0 ? 400 : 0);
      if (score > bestScore) {
        bestScore = score;
        startIndex = k;
      }
    }
    const start = route.points[startIndex];
    starts.push({ tile: start, c: tileCenter(start[0], start[1]) });
    const order = [];
    for (let k = 1; k <= n; k++) order.push((startIndex + k) % n);
    guards.push({
      guardId: index,
      position: tileCenter(start[0], start[1]),
      patrol: order.map((k) => tileCenter(route.points[k][0], route.points[k][1])),
      patrolDwell: order.map((k) => route.dwell[k]),
      lookAmp: route.amp,
      routeKind: route.kind,
      grade: guardGrade(tier, index, routes.length),
    });
  });
  return guards;
}

export function generateTacticalLevel(seed, tier) {
  const gen = new LevelGenerator();
  const level = gen.generate(seed, tier);
  const spec = specFor(tier);
  const rng = new Generator(new SeedSequence([seed, tier, 9001]).generateState32(1)[0]);
  const blocked = blockedTiles(level.props);
  const spawnTile = worldToTile(level.spawn);
  const exitId = level.rooms.length - 1;
  const touching = (id) => level.doors.filter((d) => d.roomA === id || d.roomB === id).map((d) => d.tile);

  level.terminals = pruneExactQuotaTerminals(level, spawnTile);
  level.pulseCharges = Math.max(level.pulseCharges, spec.pulseCharges);
  level.responseDrones = spec.drones;
  level.droneTraceThreshold = spec.droneTrace;

  const terminalTiles = level.terminals.map((t) => worldToTile(t.position));
  const ctx = {
    level, gen, rng, blocked, grid: level.grid, spawnTile, exitId,
    exitTile: worldToTile(level.extraction),
    reachable: floodFill(level.grid, spawnTile, blocked),
    doorTiles: level.doors.map((d) => d.tile),
    exitDoors: touching(exitId),
    spawnDoors: touching(0),
    terminalTiles,
    terminalRooms: new Set(terminalTiles.map(([x, y]) => roomAtTile(level.rooms, x, y))),
    approaches: level.terminals.map((t) => gen.terminalApproachTiles(level, t, false, blocked).map(([x, y]) => tileCenter(x, y))),
    cameraTiles: [],
  };

  level.cameras = placeCameras(ctx, spec.cameras);
  ctx.cameraTiles = level.cameras.map((c) => worldToTile(c.position));
  level.guards = placeGuards(ctx, spec.guards, tier);
  level.tactical = true;
  return level;
}

// ------------------------------------------------------------------- runtime
function tacticalState(sim) {
  const level = sim.level;
  let state = sim._tac;
  if (state && state.level === level) return state;
  const cams = level.cameras.length;
  const n = level.guards.length;
  state = {
    level,
    spec: specFor(level.tier),
    camAw: new Float64Array(cams),
    camDet: new Uint8Array(cams),
    camT: Float64Array.from(level.cameras, (c) => c.sweepPhase || 0),
    camFreeze: new Float64Array(cams),
    camNoticed: new Uint8Array(cams),
    mode: new Int8Array(n),
    modeSeconds: new Float64Array(n),
    lastX: new Float64Array(n),
    lastY: new Float64Array(n),
    pause: new Float64Array(n),
    index: new Int16Array(n),
    awareness: new Float64Array(n),
    facing: new Float64Array(n),
    x: new Float64Array(n),
    y: new Float64Array(n),
    stimulus: new Array(n).fill('patrol'),
    dwell: new Float64Array(n),
    lookFrom: new Float64Array(n),
    lookTo: new Float64Array(n),
    chaseTime: new Float64Array(n),
    fresh: [],
    pulses: sim.pulsesUsed,
    dazzle: new Float64Array(n),
  };
  sim._tac = state;
  return state;
}

// Snapshot sensor state right before the core tick and steer every camera.
export function beforeTacticalTick(sim) {
  if (!sim.level.tactical) return;
  const state = tacticalState(sim);
  const cams = sim.level.cameras;
  for (let i = 0; i < cams.length; i++) {
    const cam = cams[i];
    state.camAw[i] = cam.awareness;
    state.camDet[i] = cam.detected ? 1 : 0;
    if (cam.sweepRange === undefined || cam.disabledFor > 0) continue;
    if (state.camFreeze[i] > 0) state.camFreeze[i] = Math.max(0, state.camFreeze[i] - DT);
    else state.camT[i] += DT;
    cam.baseAngle = cam.sweepCenter + cam.sweepRange * cameraSweepOffset(state.camT[i], cam.sweepMove, cam.sweepHold);
  }
  const guards = sim.level.guards;
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    state.mode[i] = g.mode;
    state.modeSeconds[i] = g.modeSeconds;
    state.lastX[i] = g.lastKnown[0];
    state.lastY[i] = g.lastKnown[1];
    state.pause[i] = g.patrolPauseSeconds;
    state.index[i] = g.patrolIndex;
    state.awareness[i] = g.awareness;
    state.facing[i] = g.facing;
    state.x[i] = g.position[0];
    state.y[i] = g.position[1];
    state.stimulus[i] = g.stimulus;
  }
}

const isRadioed = (mode, stimulus) => mode === INVESTIGATE && stimulus === 'radio';

// Walk `g` one step toward `target` (walls respected), facing the step.
function stepToward(sim, g, target, speed) {
  const next = sim.nextPathPoint(g.position, target);
  let dx = next[0] - g.position[0];
  let dy = next[1] - g.position[1];
  const d = Math.hypot(dx, dy);
  if (d < 0.5 || speed <= 0) {
    g.velocity[0] = 0;
    g.velocity[1] = 0;
    return;
  }
  dx /= d;
  dy /= d;
  const move = Math.min(d, speed * DT);
  sim.moveMobile(g.position, dx * move, dy * move, 7);
  g.facing = Math.atan2(dy, dx);
  g.velocity[0] = dx * speed;
  g.velocity[1] = dy * speed;
}

// Undo a radio call this tick: the guard keeps doing what it was doing (its
// route, or its own search) instead of joining the incident.
function holdPost(sim, state, g, i) {
  g.mode = state.mode[i];
  g.modeSeconds = state.modeSeconds[i];
  g.lastKnown = new Float32Array([state.lastX[i], state.lastY[i]]);
  g.patrolPauseSeconds = state.pause[i];
  g.patrolIndex = state.index[i];
  g.stimulus = state.stimulus[i];
  g.facing = state.facing[i];
  g.position[0] = state.x[i];
  g.position[1] = state.y[i];
  g.velocity = new Float32Array(2);
  const pace = GUARD_GRADE_SPEED_MULTIPLIERS[g.grade];
  if (g.mode === PATROL || g.mode === RETURN) {
    if (g.patrolPauseSeconds > 0) {
      g.patrolPauseSeconds = Math.max(0, g.patrolPauseSeconds - DT);
      if (g.patrolPauseSeconds <= 0) g.patrolIndex = (g.patrolIndex + 1) % g.patrol.length;
      return;
    }
    const target = g.patrol[g.patrolIndex];
    if (Math.hypot(target[0] - g.position[0], target[1] - g.position[1]) < 14) {
      g.patrolPauseSeconds = GUARD_PATROL_DWELL_SECONDS[g.grade];
      return;
    }
    stepToward(sim, g, target, PATROL_SPEED * pace);
    return;
  }
  if (g.mode === CHASE) return;
  g.modeSeconds -= DT;
  if (g.modeSeconds <= 0) {
    g.mode = RETURN;
    g.stimulus = 'patrol';
    return;
  }
  if (g.mode === INVESTIGATE || g.mode === SEARCH) stepToward(sim, g, g.lastKnown, SEARCH_SPEED * pace);
}

function dispatch(sim, g, index, point) {
  g.mode = INVESTIGATE;
  g.modeSeconds = 3.0 * GUARD_SEARCH_DURATION_MULTIPLIERS[g.grade];
  g.lastKnown = new Float32Array([point[0], point[1]]);
  g.patrolPauseSeconds = 0.0;
  g.stimulus = 'radio';
  sim.emit('radio', g.position, index);
}

// Chase speed relative to the core pace: slower than the runner from the
// start, and winded after a few seconds of sprinting.
export function chasePace(seconds) {
  const k = Math.min(1, Math.max(0, (seconds - FATIGUE_START) / (FATIGUE_END - FATIGUE_START)));
  return CHASE_SPEED_SCALE * (1 - (1 - FATIGUE_FLOOR) * k);
}

// Tactical rules pass, applied identically for Watch AI, Play and ghost runs.
// `dt` is the fixed core step; the rules here run once per core tick.
export function stepTacticalSecurity(sim, dt = DT) {
  const state = sim._tac;
  if (!sim.level.tactical || !state || state.level !== sim.level || sim.terminated || sim.truncated) return;
  const spec = state.spec;
  const guards = sim.level.guards;
  const cams = sim.level.cameras;

  // 0. A pulse dazzles the guards around the runner for a moment: a chase it
  //    breaks stays broken, and a dazzled guard neither builds awareness nor
  //    updates where it last saw the runner.
  const pulsed = sim.pulsesUsed !== state.pulses;
  state.pulses = sim.pulsesUsed;
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    if (pulsed && Math.hypot(g.position[0] - sim.player[0], g.position[1] - sim.player[1]) <= PULSE_RADIUS) {
      state.dazzle[i] = GUARD_DAZZLE_SECONDS;
      g.attackWindup = 0;
      if (g.mode === CHASE) {
        g.mode = SEARCH;
        g.modeSeconds = PULSE_SEARCH_SECONDS;
      }
    } else if (state.dazzle[i] > 0) {
      state.dazzle[i] = Math.max(0, state.dazzle[i] - DT);
      g.lastKnown = new Float32Array([state.lastX[i], state.lastY[i]]);
    } else {
      continue;
    }
    g.awareness = 0;
  }

  // 1. Pursuit coordination: cap the guards answering one incident. Guards
  //    radioed past the cap keep to their own route or search.
  let responders = 0;
  const fresh = state.fresh;
  fresh.length = 0;
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    const radioed = isRadioed(g.mode, g.stimulus);
    if (radioed && !isRadioed(state.mode[i], state.stimulus[i])) {
      fresh.push(i);
    } else if (g.mode === CHASE || radioed) {
      responders += 1;
      // A radio report is a fixed point: only the guard's own eyes update it.
      if (radioed && g.awareness <= state.awareness[i] && (g.lastKnown[0] !== state.lastX[i] || g.lastKnown[1] !== state.lastY[i])) {
        g.lastKnown = new Float32Array([state.lastX[i], state.lastY[i]]);
      }
    }
  }
  if (fresh.length > 1) {
    const reach = (i) => Math.hypot(guards[i].position[0] - guards[i].lastKnown[0], guards[i].position[1] - guards[i].lastKnown[1]);
    fresh.sort((a, b) => reach(a) - reach(b) || a - b);
  }
  for (const i of fresh) {
    if (responders < spec.responders) {
      responders += 1;
      sim.emit('radio', guards[i].position, i);
    } else {
      holdPost(sim, state, guards[i], i);
    }
  }

  // 2. Cameras: a brief freeze when they start noticing; a lock alarms and
  //    sends the nearest free guard to the reported point.
  for (let i = 0; i < cams.length; i++) {
    const cam = cams[i];
    if (cam.disabledFor > 0) {
      state.camNoticed[i] = 0;
      continue;
    }
    if (cam.awareness > state.camAw[i]) {
      if (!state.camNoticed[i]) {
        state.camNoticed[i] = 1;
        state.camFreeze[i] = CAMERA_NOTICE_FREEZE;
      }
    } else if (cam.awareness <= 0) {
      state.camNoticed[i] = 0;
    }
    if (!cam.detected || state.camDet[i]) continue;
    sim.emit('detected', cam.position, 1.0);
    let sends = Math.min(spec.cameraDispatch, spec.responders - responders);
    while (sends > 0) {
      let best = -1;
      let bestDistance = DISPATCH_RADIUS;
      for (let j = 0; j < guards.length; j++) {
        const g = guards[j];
        if (g.mode === CHASE || g.radioJammedFor > 0 || isRadioed(g.mode, g.stimulus)) continue;
        const d = Math.hypot(g.position[0] - sim.player[0], g.position[1] - sim.player[1]);
        if (d < bestDistance) {
          best = j;
          bestDistance = d;
        }
      }
      if (best < 0) break;
      dispatch(sim, guards[best], best, sim.player);
      responders += 1;
      sends -= 1;
    }
  }

  // 3. Chases: no tracking through walls (out of sight, a chaser runs to
  //    where it last saw the runner) and a pace below the runner's walk.
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    if (g.mode !== CHASE) {
      state.chaseTime[i] = 0;
      continue;
    }
    state.chaseTime[i] += DT;
    const pace = chasePace(state.chaseTime[i]);
    const seen = g.awareness > state.awareness[i] || (g.awareness >= 1 && state.awareness[i] >= 1);
    if (!seen && state.mode[i] === CHASE) {
      g.position[0] = state.x[i];
      g.position[1] = state.y[i];
      // At the spot and still no runner: look around until the chase lapses.
      if (Math.hypot(g.lastKnown[0] - g.position[0], g.lastKnown[1] - g.position[1]) < LOST_RADIUS) {
        g.facing = state.facing[i] + (i % 2 === 0 ? LOST_TURN_SPEED : -LOST_TURN_SPEED) * DT;
        g.velocity = new Float32Array(2);
        continue;
      }
      stepToward(sim, g, g.lastKnown, PLAYER_SPEED * GUARD_CHASE_SPEED_RATIOS[g.grade] * pace);
      continue;
    }
    const dx = g.position[0] - state.x[i];
    const dy = g.position[1] - state.y[i];
    if (dx * dx + dy * dy < 1e-6) continue;
    g.position[0] = state.x[i];
    g.position[1] = state.y[i];
    sim.moveMobile(g.position, dx * pace, dy * pace, 7);
    g.velocity[0] *= pace;
    g.velocity[1] *= pace;
  }

  // 4. Patrol dwells: glance left and right, then turn toward the next leg.
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    if ((g.mode !== PATROL && g.mode !== RETURN) || g.patrolPauseSeconds <= 0) continue;
    if (state.pause[i] <= 0) {
      const index = g.patrolIndex;
      g.patrolPauseSeconds = Math.max(g.patrolDwell ? g.patrolDwell[index] : g.patrolPauseSeconds, DT * 0.5);
      state.dwell[i] = g.patrolPauseSeconds;
      state.lookFrom[i] = state.facing[i];
      const step = sim.nextPathPoint(g.position, g.patrol[(index + 1) % g.patrol.length]);
      const dx = step[0] - g.position[0];
      const dy = step[1] - g.position[1];
      state.lookTo[i] = dx * dx + dy * dy > 1 ? Math.atan2(dy, dx) : state.lookFrom[i];
      if (g.mode === RETURN) {
        g.mode = PATROL;
        g.stimulus = 'patrol';
      }
    }
    const total = state.dwell[i];
    if (total < 0.2) continue;
    const u = Math.min(1, Math.max(0, 1 - g.patrolPauseSeconds / total));
    const side = (i + g.patrolIndex) % 2 === 0 ? 1 : -1;
    g.facing = state.lookFrom[i] + wrapAngle(state.lookTo[i] - state.lookFrom[i]) * ease(u)
      + side * (g.lookAmp ?? 0.8) * Math.sin(TAU * u);
  }

  // 5. Separation: guards never overlap, and walls still hold.
  for (let i = 0; i < guards.length; i++) {
    const a = guards[i].position;
    for (let j = i + 1; j < guards.length; j++) {
      const b = guards[j].position;
      let dx = b[0] - a[0];
      let dy = b[1] - a[1];
      const d = Math.hypot(dx, dy);
      if (d >= GUARD_SPACING) continue;
      if (d < 1e-3) {
        const angle = i * 2.399 + j;
        dx = Math.cos(angle);
        dy = Math.sin(angle);
      } else {
        dx /= d;
        dy /= d;
      }
      const push = Math.min(SPACING_STEP, (GUARD_SPACING - d) * 0.5);
      sim.moveMobile(a, -dx * push, -dy * push, 7);
      sim.moveMobile(b, dx * push, dy * push, 7);
    }
  }
}
