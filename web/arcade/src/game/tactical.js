// Tactical Play layout enhancer:
// Keeps core GhostlineEnv-v1 generation/simulation 100% untouched for exact
// benchmark parity, while offering Human Play an exact-quota, high-density
// tactical mission pass:
//   - Exact-quota terminals: sum(t.value) === level.quota (zero redundant nodes)
//   - Strategically positioned guards & sweeping cameras covering terminal rooms,
//     central junctions, and extraction approaches (never camping spawn)
//   - Guaranteed reachable multi-room patrol loops and fair hack approaches

import {
  CAMERA_SWEEP_RADIANS, CAMERA_VISION_DISTANCE, GUARD_MODE, ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES,
  TAU, TILE_FLOOR, TILE_WALL, TRACE_MAX,
} from '../core/config.js';
import { Generator, SeedSequence } from '../core/pcg64.js';
import {
  LevelGenerator, blockedTiles, cameraCanSweepPosition, floodFill, roomAtTile, tileCenter, worldToTile,
} from '../core/generation.js';

export const TACTICAL_SPECS = Object.freeze({
  1: { guards: 2, cameras: 2, pulseCharges: 1, drones: false, droneTrace: 101 },
  2: { guards: 3, cameras: 3, pulseCharges: 2, drones: false, droneTrace: 101 },
  3: { guards: 4, cameras: 4, pulseCharges: 2, drones: true, droneTrace: 74 },
  4: { guards: 6, cameras: 5, pulseCharges: 3, drones: true, droneTrace: 70 },
  5: { guards: 8, cameras: 6, pulseCharges: 4, drones: true, droneTrace: 62 },
  6: { guards: 9, cameras: 6, pulseCharges: 4, drones: true, droneTrace: 55 },
});

const CARDINALS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const key = (x, y) => `${x},${y}`;

function manhattan(a, b) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
}

function rayLen(grid, blocked, origin, angle, limit) {
  const cx = Math.cos(angle);
  const cy = Math.sin(angle);
  let d = 0;
  while (d < limit) {
    d += 14;
    const tx = Math.floor((origin[0] + cx * d) / 32);
    const ty = Math.floor((origin[1] + cy * d) / 32);
    if (!grid.inside(tx, ty) || blocked.has(key(tx, ty)) || grid.get(tx, ty) === TILE_WALL) break;
  }
  return Math.min(d, limit);
}

// Select K well-spaced terminals and assign values summing EXACTLY to quota.
function pruneExactQuotaTerminals(level, spawnTile) {
  const quota = level.quota;
  const targetCount = Math.min(
    level.terminals.length,
    Math.max(Math.ceil(quota / 3), Math.min(4, Math.ceil(quota / 2))),
  );

  const scored = level.terminals.map((t) => {
    const tile = worldToTile(t.position);
    const room = level.rooms[roomAtTile(level.rooms, tile[0], tile[1])];
    const specBonus = (room.role === 'vault' || room.role === 'server' || room.role === 'security') ? 10 : room.role === 'lab' ? 5 : 0;
    const dist = manhattan(tile, spawnTile);
    return { t, tile, room, score: dist + specBonus };
  }).sort((a, b) => b.score - a.score);

  // Greedy max-min spread so objectives cover distinct wings of the facility.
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

  // Assign exact values summing to quota (deepest / specialist rooms get larger values).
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

function tacticalGrade(tier, index, total) {
  if (tier <= 2) return 0;
  if (tier === 3) return index === total - 1 ? 1 : 0;
  if (tier === 4) return index >= total - 2 ? 1 : 0;
  if (tier === 5) return index >= total - 2 ? 2 : index >= total - 5 ? 1 : 0;
  return index >= total - 3 ? 2 : index >= total - 6 ? 1 : 0;
}

// Rank rooms strategically: terminal rooms, extraction approach, central junctions first.
function prioritizeRooms(level, terminalRoomIds, rng) {
  const exitId = level.rooms.length - 1;
  const exitNeighbors = new Set(level.adjacency.get(exitId) || []);
  const interior = level.rooms.slice(1, -1);
  const ranked = interior.map((room) => {
    const degree = (level.adjacency.get(room.roomId) || []).length;
    let priority = degree * 2 + rng.random();
    if (terminalRoomIds.has(room.roomId)) priority += 12;
    if (exitNeighbors.has(room.roomId)) priority += 9;
    if (room.role === 'security' || room.role === 'vault' || room.role === 'server') priority += 4;
    return { room, priority };
  });
  ranked.sort((a, b) => b.priority - a.priority);
  return ranked.map((r) => r.room);
}

function bestCameraAngle(tile, level, blocked, generator, phase) {
  const origin = tileCenter(tile[0], tile[1]);
  const room = level.rooms[roomAtTile(level.rooms, tile[0], tile[1])];
  const roomDoors = level.doors.filter((d) => d.roomA === room.roomId || d.roomB === room.roomId);

  let bestAngle = null;
  let bestScore = -Infinity;

  for (let i = 0; i < 12; i++) {
    const angle = phase + (i * TAU) / 12;
    if (cameraCanSweepPosition(level.grid, blocked, origin, angle, level.spawn, CAMERA_SWEEP_RADIANS)) continue;
    if (cameraCanSweepPosition(level.grid, blocked, origin, angle, level.extraction, CAMERA_SWEEP_RADIANS)) continue;

    // Ensure every terminal still has >= 2 camera-safe approach tiles with this camera added.
    let blocksTerminal = false;
    for (const term of level.terminals) {
      const approaches = generator.terminalApproachTiles(level, term, false, blocked);
      let safe = 0;
      for (const [ax, ay] of approaches) {
        const pt = tileCenter(ax, ay);
        const hitExisting = level.cameras.some((c) => cameraCanSweepPosition(level.grid, blocked, c.position, c.baseAngle, pt, c.sweep));
        const hitThis = cameraCanSweepPosition(level.grid, blocked, origin, angle, pt, CAMERA_SWEEP_RADIANS);
        if (!hitExisting && !hitThis) safe += 1;
      }
      if (safe < 2) {
        blocksTerminal = true;
        break;
      }
    }
    if (blocksTerminal) continue;

    // Reward watching doors & long open corridors rather than staring into a corner.
    let doorWatch = 0;
    for (const d of roomDoors) {
      if (cameraCanSweepPosition(level.grid, blocked, origin, angle, tileCenter(d.tile[0], d.tile[1]), CAMERA_SWEEP_RADIANS)) {
        doorWatch += 1;
      }
    }
    const openDist = rayLen(level.grid, blocked, origin, angle, CAMERA_VISION_DISTANCE)
      + 0.4 * rayLen(level.grid, blocked, origin, angle - 0.55, CAMERA_VISION_DISTANCE)
      + 0.4 * rayLen(level.grid, blocked, origin, angle + 0.55, CAMERA_VISION_DISTANCE);
    const score = doorWatch * 140 + openDist;
    if (score > bestScore) {
      bestScore = score;
      bestAngle = angle;
    }
  }
  return bestAngle;
}

function buildPatrol(generator, start, roomId, level, blocked, terminalRoomIds, routeIndex) {
  const room = level.rooms[roomId];
  const local = generator.roomAnchor(room, level.grid, blocked, start, true);
  const route = [start];
  if (local[0] !== start[0] || local[1] !== start[1]) route.push(local);

  // Prefer patrolling into an adjacent terminal room or non-spawn neighbor.
  const neighbors = [...(level.adjacency.get(roomId) || [])].filter((id) => id !== 0);
  neighbors.sort((a, b) => {
    const scoreA = (terminalRoomIds.has(a) ? 2 : 0) + (a === level.rooms.length - 1 ? 1 : 0);
    const scoreB = (terminalRoomIds.has(b) ? 2 : 0) + (b === level.rooms.length - 1 ? 1 : 0);
    return scoreB - scoreA || a - b;
  });

  if (neighbors.length) {
    const pick = neighbors[routeIndex % neighbors.length];
    const door = level.doors.find((d) => (d.roomA === roomId && d.roomB === pick) || (d.roomA === pick && d.roomB === roomId));
    if (door) {
      const targetRoom = level.rooms[pick];
      const anchor = generator.roomAnchor(targetRoom, level.grid, blocked, door.tile, false);
      route.push(door.tile, anchor);
    }
  }

  const unique = [];
  const has = (t) => unique.some((u) => u[0] === t[0] && u[1] === t[1]);
  for (const t of route) if (!has(t)) unique.push(t);
  if (unique.length < 3) {
    const fallback = generator.roomAnchor(room, level.grid, blocked, local, true);
    if (!has(fallback)) unique.push(fallback);
  }
  return unique;
}

export function generateTacticalLevel(seed, tier) {
  const generator = new LevelGenerator();
  const level = generator.generate(seed, tier);
  const spec = TACTICAL_SPECS[tier] || TACTICAL_SPECS[5];
  const rng = new Generator(new SeedSequence([seed, tier, 9001]).generateState32(1)[0]);

  const blocked = blockedTiles(level.props);
  const spawnTile = worldToTile(level.spawn);
  const exitTile = worldToTile(level.extraction);
  const reachable = floodFill(level.grid, spawnTile, blocked);
  const doorTiles = level.doors.map((d) => d.tile);

  // 1. Exact-quota terminals (remove all redundant extra data points).
  level.terminals = pruneExactQuotaTerminals(level, spawnTile);
  level.pulseCharges = Math.max(level.pulseCharges, spec.pulseCharges);
  level.responseDrones = spec.drones;
  level.droneTraceThreshold = spec.droneTrace;

  const terminalTiles = level.terminals.map((t) => worldToTile(t.position));
  const terminalRoomIds = new Set(terminalTiles.map(([tx, ty]) => roomAtTile(level.rooms, tx, ty)));
  const roomOrder = prioritizeRooms(level, terminalRoomIds, rng);

  // 2. Strategic sweeping cameras watching doorways, terminals, and choke corridors.
  level.cameras = [];
  const usedSec = [];
  const pickCameraTile = (room) => {
    const candidates = [];
    for (let y = room.y + 1; y < room.y + ROOM_HEIGHT_TILES; y++) {
      for (let x = room.x + 1; x < room.x + ROOM_WIDTH_TILES; x++) {
        if (level.grid.get(x, y) !== TILE_FLOOR || blocked.has(key(x, y)) || !reachable.has(key(x, y))) continue;
        if (manhattan([x, y], spawnTile) < 7 || manhattan([x, y], exitTile) < 5) continue;
        if (terminalTiles.some((t) => manhattan([x, y], t) < 3)) continue;
        if (doorTiles.some((d) => manhattan([x, y], d) < 2)) continue;
        if (usedSec.some((s) => manhattan([x, y], s) < 4)) continue;
        let walls = 0;
        for (const [dx, dy] of CARDINALS) if (level.grid.inside(x + dx, y + dy) && level.grid.get(x + dx, y + dy) === TILE_WALL) walls += 1;
        if (walls >= 1) candidates.push({ tile: [x, y], walls });
      }
    }
    if (!candidates.length) return null;
    const bestWalls = Math.max(...candidates.map((c) => c.walls));
    const pool = candidates.filter((c) => c.walls === bestWalls);
    return pool[rng.integers(0, pool.length)].tile;
  };

  for (let pass = 0; pass < 2 && level.cameras.length < spec.cameras; pass++) {
    for (const room of roomOrder) {
      if (level.cameras.length >= spec.cameras) break;
      const tile = pickCameraTile(room);
      if (!tile) continue;
      const phase = rng.uniform(0.0, TAU);
      const baseAngle = bestCameraAngle(tile, level, blocked, generator, phase);
      if (baseAngle === null) continue;
      usedSec.push(tile);
      level.cameras.push({
        cameraId: level.cameras.length,
        position: tileCenter(tile[0], tile[1]),
        angle: baseAngle,
        baseAngle,
        sweep: CAMERA_SWEEP_RADIANS,
        speed: 0.92,
        disabledFor: 0.0,
        detected: false,
        awareness: 0.0,
      });
    }
  }

  // 3. Denser, tactically placed patrolling guards across terminal rooms & chokepoints.
  level.guards = [];
  const guardRoomCount = new Map();
  const pickGuardTile = (room, minTermDist) => {
    const candidates = [];
    for (let y = room.y + 1; y < room.y + ROOM_HEIGHT_TILES; y++) {
      for (let x = room.x + 1; x < room.x + ROOM_WIDTH_TILES; x++) {
        if (level.grid.get(x, y) !== TILE_FLOOR || blocked.has(key(x, y)) || !reachable.has(key(x, y))) continue;
        if (manhattan([x, y], spawnTile) < 7 || manhattan([x, y], exitTile) < 4) continue;
        if (terminalTiles.some((t) => manhattan([x, y], t) < minTermDist)) continue;
        if (doorTiles.some((d) => manhattan([x, y], d) < 2)) continue;
        if (usedSec.some((s) => manhattan([x, y], s) < 3)) continue;
        candidates.push([x, y]);
      }
    }
    if (!candidates.length) return null;
    return candidates[rng.integers(0, candidates.length)];
  };

  for (let pass = 0; pass < 3 && level.guards.length < spec.guards; pass++) {
    const maxPerRoom = pass === 0 ? 1 : 2;
    const minTermDist = pass < 2 ? 3 : 2;
    for (const room of roomOrder) {
      if (level.guards.length >= spec.guards) break;
      if ((guardRoomCount.get(room.roomId) || 0) >= maxPerRoom) continue;
      const tile = pickGuardTile(room, minTermDist);
      if (!tile) continue;
      const patrolTiles = buildPatrol(generator, tile, room.roomId, level, blocked, terminalRoomIds, level.guards.length);
      if (patrolTiles.length < 3 || patrolTiles.some(([px, py]) => !reachable.has(key(px, py)))) continue;
      usedSec.push(tile);
      guardRoomCount.set(room.roomId, (guardRoomCount.get(room.roomId) || 0) + 1);
      level.guards.push({
        guardId: level.guards.length,
        position: tileCenter(tile[0], tile[1]),
        patrol: patrolTiles.map(([x, y]) => tileCenter(x, y)),
        grade: tacticalGrade(tier, level.guards.length, spec.guards),
      });
    }
  }

  level.tactical = true;
  return level;
}

// Snapshot camera/guard awareness right before sim.advance() so Tactical Play
// can tell which sensors had live sight on this exact tick.
export function beforeTacticalTick(sim) {
  let state = sim._tac;
  if (!state) {
    state = {
      camAw: sim.level.cameras.map(() => 0),
      camDet: sim.level.cameras.map(() => false),
      grdAw: sim.level.guards.map(() => 0),
    };
    sim._tac = state;
  }
  const cams = sim.level.cameras;
  for (let i = 0; i < cams.length; i++) {
    state.camAw[i] = cams[i].awareness;
    state.camDet[i] = cams[i].detected;
  }
  const guards = sim.level.guards;
  for (let i = 0; i < guards.length; i++) state.grdAw[i] = guards[i].awareness;
}

// Tactical security escalation layer (runs identically for Tactical Watch AI & Play,
// never for v1 Benchmark parity runs):
// - Cameras lock briskly (~0.30s), emit visible/audible alarms, spike trace +12%,
//   and radio-dispatch the 2 nearest guards directly to the spotted coordinates.
// - Guards spot sharper (~0.48s) and close faster than walking speed during CHASE
//   (128-133 px/s vs 126 px/s walk), requiring LOS breaks, Dash, or EMP Pulse,
//   while remaining calibrated so the trained GRU-384 policy extracts cleanly.
export function stepTacticalSecurity(sim, dt) {
  if (!sim.level.tactical || sim.terminated || sim.truncated || !sim._tac) return;
  const { INVESTIGATE, CHASE } = GUARD_MODE;
  const state = sim._tac;
  const px = sim.player[0];
  const py = sim.player[1];

  // 1. Active cameras: brisk lock-on, alarm burst, and 2-guard radio dispatch
  const cams = sim.level.cameras;
  for (let i = 0; i < cams.length; i++) {
    const cam = cams[i];
    if (cam.disabledFor > 0) continue;
    const seeing = cam.awareness > state.camAw[i] + 1e-5 || (cam.detected && state.camDet[i]);
    if (seeing && cam.awareness < 1.0) {
      cam.awareness = Math.min(1.0, cam.awareness + dt * 1.0);
      if (cam.awareness >= 1.0) cam.detected = true;
    }
    if (cam.detected && !state.camDet[i]) {
      sim.detections += 1;
      sim.trace = Math.min(TRACE_MAX, sim.trace + 12.0);
      sim.maxTrace = Math.max(sim.maxTrace, sim.trace);
      sim.emit('detected', cam.position, 1.0);
      const nearby = sim.level.guards
        .filter((g) => g.radioJammedFor <= 0 && g.mode !== CHASE)
        .map((g) => [Math.hypot(g.position[0] - px, g.position[1] - py), g])
        .filter(([d]) => d <= 440)
        .sort((a, b) => a[0] - b[0]);
      for (const [, g] of nearby.slice(0, 2)) {
        g.mode = INVESTIGATE;
        g.modeSeconds = Math.max(g.modeSeconds, 3.6);
        g.lastKnown = new Float32Array([px, py]);
        g.patrolPauseSeconds = 0;
        g.stimulus = 'radio';
      }
    }
  }

  // 2. Active guards: sharper spotting and faster-than-walk chase closure
  const guards = sim.level.guards;
  for (let i = 0; i < guards.length; i++) {
    const g = guards[i];
    if (g.awareness > state.grdAw[i] + 1e-5 && g.awareness < 1.0) {
      g.awareness = Math.min(1.0, g.awareness + dt * 0.4);
    }
    if (g.mode === CHASE) {
      const sp = Math.hypot(g.velocity[0], g.velocity[1]);
      if (sp > 10) {
        const boost = 8.0 * dt;
        sim.moveMobile(g.position, (g.velocity[0] / sp) * boost, (g.velocity[1] / sp) * boost, 7);
      }
    }
  }
}
