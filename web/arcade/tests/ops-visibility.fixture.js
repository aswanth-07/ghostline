import { GUARD_MODE, TILE_FLOOR, TILE_WALL } from '../src/core/config.js';
import { tileCenter } from '../src/core/generation.js';
import { ObservationEncoder } from '../src/core/observation.js';
import { OpsSimulation } from '../src/core/ops-simulation.js';
import { Simulation } from '../src/core/simulation.js';

export const IDLE = { move: 0, dash: false, pulse: false };

export function visibilityFixture(Sim = OpsSimulation) {
  const sim = new Sim(37, 6);
  sim.level.grid.cells.fill(TILE_WALL);
  for (let y = 1; y < 13; y++) for (let x = 1; x < 15; x++) sim.level.grid.set(x, y, TILE_FLOOR);
  for (let y = 1; y < 9; y++) sim.level.grid.set(6, y, TILE_WALL);
  sim.blocked.fill(0);
  sim.level.responseDrones = false;
  sim.level.terminals.length = 0;
  sim.level.extraction = tileCenter(4, 4);
  sim.explored.fill(0);
  sim.player.set(tileCenter(5, 4));
  const guard = sim.level.guards[0];
  sim.level.guards = [guard];
  guard.position.set(tileCenter(7, 4));
  guard.velocity.set([20, 5]);
  guard.mode = GUARD_MODE.CHASE;
  guard.facing = 1.1;
  guard.grade = 1;
  guard.patrol = [tileCenter(7, 4)];
  const camera = sim.level.cameras[0];
  sim.level.cameras = [camera];
  camera.position.set(tileCenter(8, 4));
  camera.angle = 0.4;
  camera.detected = false;
  sim.drones = [{ droneId: 0, position: tileCenter(8, 5), facing: 0.8, disabledFor: 1, hitCooldown: 0, attackWindup: 0 }];
  const encoder = new ObservationEncoder(sim);
  encoder.reset();
  return { sim, encoder, guard, camera, drone: sim.drones[0] };
}

export function perturb({ guard, camera, drone }) {
  guard.position.set(tileCenter(7, 5));
  guard.facing = -0.8;
  guard.mode = GUARD_MODE.SEARCH;
  guard.grade = 2;
  camera.position.set(tileCenter(8, 3));
  camera.angle = 0.2;
  camera.detected = true;
  drone.position.set(tileCenter(8, 7));
  drone.facing = -0.9;
}

export function expose({ guard, camera, drone }) {
  guard.position.set(tileCenter(4, 4));
  camera.position.set(tileCenter(4, 5));
  drone.position.set(tileCenter(5, 6));
}

const flatten = state => Object.fromEntries(Object.entries(state).map(([name, array]) => [name, Array.from(array)]));
export function visibilitySamples(cases) {
  const combat = visibilityFixture();
  const { sim, encoder } = combat;
  const samples = [flatten(encoder.observe())];
  perturb(combat);
  samples.push(flatten(encoder.observe()));
  expose(combat);
  samples.push(flatten(encoder.observe()));
  sim.player.set(tileCenter(8, 4));
  samples.push(flatten(encoder.observe()));
  return [
    samples,
    ...cases.map(([seed, tier, actions]) => {
      const actual = new OpsSimulation(seed, tier);
      const runner = new ObservationEncoder(actual);
      runner.reset();
      return [flatten(runner.observe()), ...actions.map(action => flatten(runner.step(action)))];
    }),
  ];
}

export { Simulation };
