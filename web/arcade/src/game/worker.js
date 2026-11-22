// Policy worker: owns the FP32 network weights and recurrent memory so live
// inference and parallel AI Ghost trajectory simulation never block rendering.

import { POLICY_REPEAT, SIM_HZ } from '../core/config.js';
import { PolicyNetwork } from '../core/policy.js';
import { Simulation } from '../core/simulation.js';
import { ObservationEncoder, createObservation } from '../core/observation.js';
import { beforeTacticalTick, generateTacticalLevel, stepTacticalSecurity } from './tactical.js';

const DT = 1 / SIM_HZ;
let network = null;
let sharedBuffer = null;
let sharedManifest = null;

function simulateGhost(seed, tier, tactical = false) {
  // Shares the exact same ArrayBuffer weights with zero extra weight memory.
  const ghostNet = new PolicyNetwork(sharedBuffer, sharedManifest);
  const sim = new Simulation(seed, tier);
  if (tactical) sim.reset(seed, tier, generateTacticalLevel(seed, tier));
  const encoder = new ObservationEncoder(sim);
  encoder.reset();
  const obsBuf = createObservation();
  const samples = [];
  const sampleStride = 3; // 20 Hz ghost keyframes (smoothly interpolated at 60-144 Hz)
  let tick = 0;

  samples.push(sim.player[0], sim.player[1], sim.heading[0], sim.heading[1], 0, sim.data, 0);

  while (!sim.terminated && !sim.truncated && tick < 20000) {
    const obs = encoder.observe(obsBuf);
    const action = ghostNet.step(obs);
    const decoded = ObservationEncoder.sanitize(sim, action);
    for (let step = 0; step < POLICY_REPEAT && !sim.terminated && !sim.truncated; step++) {
      if (tactical) beforeTacticalTick(sim);
      sim.advance(decoded, 1);
      if (tactical) stepTacticalSecurity(sim, DT);
      tick += 1;
      if (tick % sampleStride === 0 || sim.terminated || sim.truncated) {
        const dashing = decoded.dash && sim.dashEnergy > 0 ? 1 : 0;
        const done = sim.terminated || sim.truncated ? 1 : 0;
        samples.push(sim.player[0], sim.player[1], sim.heading[0], sim.heading[1], dashing, sim.data, done);
      }
    }
  }

  return {
    stride: sampleStride,
    ticks: sim.elapsedTicks,
    durationSeconds: sim.elapsedSeconds,
    success: sim.extracted,
    detections: sim.detections,
    damage: sim.damageTaken,
    data: sim.data,
    quota: sim.level.quota,
    samples: new Float32Array(samples),
  };
}

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === 'init') {
    sharedBuffer = message.buffer;
    sharedManifest = message.manifest?.tensors ? message.manifest : globalThis.GHOSTLINE_WORKER_MANIFEST;
    network = new PolicyNetwork(sharedBuffer, sharedManifest);
    self.postMessage({ type: 'ready', parameters: network.parameters });
  } else if (message.type === 'reset') {
    if (network) network.reset();
  } else if (message.type === 'step' && network) {
    const started = performance.now();
    const action = network.step(message.obs);
    self.postMessage({
      type: 'action',
      id: message.id,
      action,
      value: network.value,
      probabilities: network.probabilities.slice(),
      hidden: network.hidden.slice(),
      ms: performance.now() - started,
    });
  } else if (message.type === 'ghost' && sharedBuffer && sharedManifest) {
    const ghost = simulateGhost(message.seed, message.tier, Boolean(message.tactical));
    self.postMessage({ type: 'ghost', id: message.id, ghost }, [ghost.samples.buffer]);
  }
};
