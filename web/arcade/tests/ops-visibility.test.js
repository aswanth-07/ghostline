import test from 'node:test';
import assert from 'node:assert/strict';
import { GUARD_MODE } from '../src/core/config.js';
import { tileCenter } from '../src/core/generation.js';
import { expose, IDLE, perturb, Simulation, visibilityFixture } from './ops-visibility.fixture.js';

test('Operations only encodes current sight for guard, camera and response drone', () => {
  const scene = visibilityFixture();
  const { sim, encoder, guard, camera, drone } = scene;
  const outside = tileCenter(14, 12);
  assert.equal(sim.playerCanTrackSecurity(outside), false);
  for (const actor of [guard, camera, drone]) assert.equal(sim.playerCanTrackSecurity(actor.position), false);
  const before = encoder.observe();
  perturb(scene);
  assert.deepEqual(encoder.observe(), before);
  assert.equal(before.entity_mask.reduce((a, b) => a + b, 0), 0);

  expose(scene);
  for (const actor of [guard, camera, drone]) assert.equal(sim.playerCanTrackSecurity(actor.position), true);
  const seen = encoder.observe();
  assert.equal(seen.entity_mask.reduce((a, b) => a + b, 0), 3);
  assert.notDeepEqual(seen.local_grid, before.local_grid);
  assert.notDeepEqual(seen.rays, before.rays);

  sim.player.set(tileCenter(8, 4));
  guard.mode = GUARD_MODE.SEARCH;
  sim.advance(IDLE);
  assert.equal(encoder.observe().entity_mask.reduce((a, b) => a + b, 0), 0);
});

test('classic mode still observes full facility telemetry', () => {
  const scene = visibilityFixture(Simulation);
  const before = scene.encoder.observe();
  assert.equal(before.entity_mask.reduce((a, b) => a + b, 0), 3);
  perturb(scene);
  assert.notDeepEqual(scene.encoder.observe().entities, before.entities);
});
