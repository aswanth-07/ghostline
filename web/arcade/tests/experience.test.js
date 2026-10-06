import test from 'node:test';
import assert from 'node:assert/strict';
import { MAPS } from '../src/game/maps.js';
import { Session } from '../src/game/session.js';
import { AgentClient } from '../src/game/agent.js';
import { humanComparison, MissionCues } from '../src/game/experience.js';

const map = MAPS[1];
const human = { controller: 'human', success: true, seed: map.seed, tier: map.tier, durationSeconds: 16 };
const passive = { state: 'ready', reset() {}, decideSync: () => null };

test('only successful complete human runs on the identical contract receive a comparison', () => {
  assert.equal(humanComparison(human, map).referenceSeconds, 17.4);
  for (const result of [{ ...human, controller: 'hybrid' }, { ...human, controller: 'agent' }, { ...human, success: false }, { ...human, seed: map.seed + 1 }, { ...human, tier: 3 }]) assert.equal(humanComparison(result, map), null);
  assert.equal(humanComparison(human, { ...map, record: null }), null);
});

test('important mission events win captions and expire into the current goal', () => {
  const cues = new MissionCues();
  cues.ingest([{ kind: 'detected' }, { kind: 'quota_met' }, { kind: 'hack_complete' }]);
  assert.match(cues.current.text, /extraction relay is open/);
  cues.ingest([{ kind: 'detected' }]);
  assert.match(cues.current.text, /extraction relay is open/);
  cues.update(4, { quotaMet: true });
  assert.match(cues.current.text, /can now extract/);
});

test('briefing pauses consume neither simulation ticks nor policy decisions', () => {
  let requests = 0;
  const session = new Session({ ...map, controller: 'agent', agent: { ...passive, decide() { requests += 1; return Promise.resolve({ action: 0 }); } } });
  session.paused = true;
  for (let i = 0; i < 120; i++) session.update(1 / 60, null);
  assert.equal(session.sim.elapsedTicks, 0);
  assert.equal(requests, 0);
  assert.equal(session.accumulator, 0);
});

test('human fallback before the first tick remains a pure human run', () => {
  const session = new Session({ ...map, controller: 'agent', agent: passive });
  session.setController('human');
  assert.equal(session.runMode, 'human');
  session.update(1 / 60, { move: 0, dash: false, pulse: false });
  session.setController('agent');
  assert.equal(session.runMode, 'hybrid');
});

test('an old decision cannot enter a new controller generation at the same tick', async () => {
  let resolveOld;
  const session = new Session({ ...map, controller: 'agent', agent: { ...passive, decide: () => new Promise((resolve) => { resolveOld = resolve; }) } });
  session.update(1 / 60, null);
  session.setController('human');
  session.setController('agent');
  resolveOld({ action: 3 });
  await Promise.resolve();
  assert.equal(session.decisions, 0);
  assert.equal(session.sim.elapsedTicks, 0);
});

test('a disposed mission ignores its outstanding policy reply', async () => {
  let resolveOld;
  const session = new Session({ ...map, controller: 'agent', agent: { ...passive, decide: () => new Promise((resolve) => { resolveOld = resolve; }) } });
  session.update(1 / 60, null);
  session.dispose();
  resolveOld({ action: 3 });
  await Promise.resolve();
  assert.equal(session.decisions, 0);
  assert.equal(session.sim.elapsedTicks, 0);
});

test('a failed policy load can be retried instead of reusing a rejected promise', async () => {
  const client = new AgentClient();
  let attempts = 0;
  client.fetchAndStart = async () => { attempts += 1; if (attempts === 1) throw new Error('download interrupted'); client.state = 'ready'; };
  await assert.rejects(client.load(), /download interrupted/);
  assert.equal(client.state, 'failed');
  await client.load();
  assert.equal(attempts, 2);
  assert.equal(client.state, 'ready');
});

test('worker failure rejects pending calls and permits a fresh load', async () => {
  const client = new AgentClient();
  let stopped = false;
  client.worker = { terminate() { stopped = true; } };
  client.readyPromise = Promise.resolve();
  const pending = new Promise((resolve, reject) => client.pending.set(1, { resolve, reject }));
  const rejected = assert.rejects(pending, /worker stopped/);
  client.fail('worker stopped');
  await rejected;
  assert.equal(stopped, true);
  assert.equal(client.readyPromise, null);
  assert.equal(client.pending.size, 0);
});

test('a stalled download fails with retry guidance instead of waiting forever', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (_, { signal }) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true }));
  try {
    const client = new AgentClient({ downloadTimeoutMs: 5 });
    await assert.rejects(client.download({ weights: '/policy.bin', weightsBytes: 4 }), /stopped responding/);
  } finally { globalThis.fetch = originalFetch; }
});

test('a worker that never replies rejects the decision and releases the client', async () => {
  const client = new AgentClient({ decisionTimeoutMs: 5 });
  client.state = 'ready';
  let stopped = false;
  client.worker = { postMessage() {}, terminate() { stopped = true; } };
  await assert.rejects(client.decide({ ego: new Float32Array(1) }), /stopped responding/);
  assert.equal(client.state, 'failed');
  assert.equal(client.pending.size, 0);
  assert.equal(stopped, true);
});
