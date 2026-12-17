// Cross-runtime fixture runner. This and tests/test_ops_enemy_simulation.py
// exercise equivalent fixtures via the real fixed-tick .advance() APIs.
import { readFileSync } from 'node:fs';
import { GUARD_MODE, TILE_FLOOR, TILE_WALL } from '../src/core/config.js';
import { tileCenter } from '../src/core/generation.js';
import { OpsSimulation } from '../src/core/ops-simulation.js';
import { decodeAction } from '../src/core/simulation.js';

function fixture(kind) {
  const sim = new OpsSimulation(37, 6);
  const level = sim.level;
  level.grid.cells.fill(TILE_WALL);
  for (let y = 1; y < 13; y++) for (let x = 1; x < 15; x++) level.grid.set(x, y, TILE_FLOOR);
  for (let y = 1; y < 9; y++) level.grid.set(6, y, TILE_WALL);
  level.guards.length = 0;
  level.cameras.length = 0;
  level.terminals.length = 0;
  level.extraction = tileCenter(4, 4);
  level.responseDrones = kind === 'drone';
  sim.blocked.fill(0);
  sim.opsGuards.clear();
  sim.player.set(tileCenter(5, 4));

  function guard(x, y, grade, facing = 0) {
    const position = tileCenter(x, y);
    const result = {
      guardId: level.guards.length, position, grade, facing, patrol: [copy(position), tileCenter(x + 1, y)],
      patrolIndex: 0, mode: GUARD_MODE.PATROL, modeSeconds: 0.0, lastKnown: new Float32Array(2),
      velocity: new Float32Array(2), hitCooldown: 0.0, radioJammedFor: 0.0, awareness: 0.0,
      stuckSeconds: 0.0, attackWindup: 0.0, patrolPauseSeconds: 0.0, stimulus: 'patrol',
    };
    level.guards.push(result);
    return result;
  }

  if (kind === 'drone') {
    sim.player.set(tileCenter(8, 4));
    sim.trace = level.droneTraceThreshold;
  } else if (kind === 'noise') {
    guard(3, 3, 2, -1.6);
    guard(3, 7, 1, 2.5);
    sim.player.set(tileCenter(4, 5));
    sim.player[0] += 4;
    sim.player[1] += 7;
  } else if (kind === 'strike') {
    const attacked = guard(4, 4, 0);
    sim.player.set(attacked.position);
    sim.player[0] += 19;
    attacked.mode = GUARD_MODE.CHASE;
    attacked.awareness = 1.0;
    attacked.modeSeconds = 0.8;
  } else {
    guard(3, 4, 0);
    if (kind === 'radio') {
      guard(3, 6, 0, 1.57);
      guard(3, 8, 1, 1.57);
      guard(4, 8, 2, 1.57);
    }
  }
  return sim;
}
const copy = point => new Float32Array(point);
const p = point => Array.from(point);

function snapshot(sim) {
  return [
    sim.elapsedTicks, p(sim.player), sim.trace, sim.damageTaken, sim.detections,
    sim.level.guards.map(g => [g.guardId, g.grade, g.mode, g.stimulus, p(g.position),
      p(g.lastKnown), g.awareness, g.attackWindup]),
    sim.drones.map(d => [p(d.position), d.disabledFor, d.attackWindup]),
    sim.popEvents().map(e => e.kind),
  ];
}

const cases = JSON.parse(readFileSync(0, 'utf8'));
const result = cases.map(([kind, seed, tier, actions]) => {
  const sim = kind === 'generated' ? new OpsSimulation(seed, tier) : fixture(kind);
  const samples = [];
  let seenTicks = 0;
  for (const [value, count] of actions) {
    for (let i = 0; i < count; i++) {
      if (Array.isArray(value)) sim.player.set(tileCenter(...value));
      sim.advance(decodeAction(Array.isArray(value) ? 0 : value));
      if (seenTicks % 5 === 0) samples.push(snapshot(sim));
      seenTicks++;
    }
  }
  return samples;
});
console.log(JSON.stringify(result));
