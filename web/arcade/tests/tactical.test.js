import test from 'node:test';
import assert from 'node:assert/strict';
import { TIERS } from '../src/core/config.js';
import {
  LevelGenerator, blockedTiles, cameraCanSweepPosition, floodFill, worldToTile,
} from '../src/core/generation.js';
import { Simulation } from '../src/core/simulation.js';
import { ObservationEncoder } from '../src/core/observation.js';
import { MAPS } from '../src/game/maps.js';
import {
  TACTICAL_SPECS, beforeTacticalTick, generateTacticalLevel, stepTacticalSecurity,
} from '../src/game/tactical.js';

test('tactical layouts enforce exact-quota terminals, denser well-placed patrols, and fair spawn/hack clearance across all 6 sectors', () => {
  const gen = new LevelGenerator();
  for (const map of MAPS) {
    const level = generateTacticalLevel(map.seed, map.tier);
    const baseSpec = TIERS[map.tier];
    const tacSpec = TACTICAL_SPECS[map.tier];

    // Exact quota: zero redundant extra data points!
    const totalData = level.terminals.reduce((sum, t) => sum + t.value, 0);
    assert.equal(totalData, level.quota, `${map.id} must have exact-quota terminals (${totalData} vs ${level.quota})`);
    assert.ok(level.terminals.length <= 5, `${map.id} terminals must fit MAX_TARGETS`);

    // Denser mobs than baseline v1 (especially L1/L2/L4/L5/L6)
    assert.ok(level.guards.length >= Math.max(2, baseSpec.guards), `${map.id} guards (${level.guards.length}) below target`);
    assert.ok(level.guards.length <= tacSpec.guards);
    assert.ok(level.cameras.length >= Math.max(2, baseSpec.cameras), `${map.id} cameras (${level.cameras.length}) below target`);

    const blocked = blockedTiles(level.props);
    const spawnTile = worldToTile(level.spawn);
    const reachable = floodFill(level.grid, spawnTile, blocked);

    for (const cam of level.cameras) {
      assert.equal(
        cameraCanSweepPosition(level.grid, blocked, cam.position, cam.baseAngle, level.spawn, cam.sweep),
        false,
        `${map.id} camera ${cam.cameraId} must never sweep spawn`,
      );
      assert.equal(
        cameraCanSweepPosition(level.grid, blocked, cam.position, cam.baseAngle, level.extraction, cam.sweep),
        false,
        `${map.id} camera ${cam.cameraId} must never sweep extraction`,
      );
    }

    for (const term of level.terminals) {
      const safeApproaches = gen.terminalApproachTiles(level, term, true, blocked);
      assert.ok(safeApproaches.length >= 2, `${map.id} terminal ${term.terminalId} needs >= 2 camera-safe approaches`);
    }

    for (const guard of level.guards) {
      const tiles = guard.patrol.map((p) => worldToTile(p));
      assert.ok(new Set(tiles.map(([x, y]) => `${x},${y}`)).size >= 3, `${map.id} guard ${guard.guardId} needs >= 3 patrol waypoints`);
      for (const [gx, gy] of tiles) assert.ok(reachable.has(`${gx},${gy}`), `${map.id} patrol waypoint must be reachable`);
    }

    // Live simulation + ObservationEncoder compatibility (AI takeover & Ghost Racing)
    const sim = new Simulation(map.seed, map.tier);
    sim.reset(map.seed, map.tier, level);
    const enc = new ObservationEncoder(sim);
    enc.reset();
    const obs = enc.observe();
    for (const arr of [obs.ego, obs.objective, obs.local_grid, obs.targets, obs.entities, obs.rays]) {
      for (let i = 0; i < arr.length; i++) assert.ok(Number.isFinite(arr[i]), `${map.id} non-finite observation`);
    }
    sim.advance({ move: 3, dash: false, pulse: false }, 30);
    assert.equal(sim.elapsedTicks, 30);
  }
});

test('tactical cameras lock briskly, spike trace, emit alarm, and dispatch nearby guards', () => {
  const map = MAPS[4]; // Ember Foundry
  const level = generateTacticalLevel(map.seed, map.tier);
  const sim = new Simulation(map.seed, map.tier);
  sim.reset(map.seed, map.tier, level);

  // Place player directly in front of the first camera within open sightline
  const cam = sim.level.cameras[0];
  let placed = false;
  for (let d = 32; d <= 140; d += 12) {
    const tx = cam.position[0] + Math.cos(cam.angle) * d;
    const ty = cam.position[1] + Math.sin(cam.angle) * d;
    if (sim.canOccupy(tx, ty, 9, true) && sim.lineOfSight(cam.position[0], cam.position[1], tx, ty)) {
      sim.player[0] = tx;
      sim.player[1] = ty;
      placed = true;
      break;
    }
  }
  assert.ok(placed, 'camera must have an open sightline tile in front of it');

  let sawAlarm = false;
  for (let t = 0; t < 30; t++) {
    beforeTacticalTick(sim);
    sim.advance({ move: 0, dash: false, pulse: false }, 1);
    stepTacticalSecurity(sim, 1 / 60);
    const ev = sim.popEvents();
    if (ev.some((e) => e.kind === 'detected')) sawAlarm = true;
    if (cam.detected) break;
  }

  assert.equal(cam.detected, true, 'camera must lock onto an exposed player within 0.5s');
  assert.equal(sawAlarm, true, 'camera lock-on must emit a detected alarm event');
  assert.ok(sim.trace >= 12, `camera lock-on must spike trace (got ${sim.trace})`);
  const alertedGuards = sim.level.guards.filter((g) => g.stimulus === 'radio' || g.mode > 0);
  assert.ok(alertedGuards.length >= 1, 'camera lock-on must dispatch at least one guard');
});
