// How well does each agent of watch mode play? The same nights for every one of
// them, played the way the page plays them.
//   node src/heist/rl/nights.mjs [agents] [difficulties] [nights] [first building]
//   node src/heist/rl/nights.mjs scout,trained 1,2,3,4,5,6 100 700000
// Agents: scout, trained, and the players in rl/bots.js and rl/teacher.js by name
// (skilled, careful, rusher, expert). Buildings from 700,000 up were never trained on.
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { generateLevel } from '../level/index.js';
import { HeistSim } from '../sim/index.js';
import { BRAIN } from './brain.js';
import { Pilot } from './pilot.js';
import { Policy } from './policy.js';
import { BRAIN as LEARNED } from './scout/brain.js';
import { Scout } from './scout/pilot.js';

const COUNTED = ['spotted', 'screams', 'seenTicks', 'hides', 'vents', 'tools', 'strikes', 'floored', 'takedowns', 'tucked', 'lifts', 'hits'];
export function night(agent, difficulty, seed) {
  const level = generateLevel(seed, difficulty), sim = new HeistSim(level, { difficulty, seed }), pilot = agent === 'scout' ? new Scout(LEARNED, seed) : new Pilot(agent === 'trained' ? new Policy(BRAIN) : agent); pilot.reset(sim, level);
  let armed = 0, held = false; while (!sim.done) { sim.step(pilot.act(sim)); pilot.after(); const now = Boolean(sim.player.weapon); if (now && !held) armed++; held = now; }
  return { agent, difficulty, seed, end: sim.outcome, secs: sim.time, armed, ...Object.fromEntries(COUNTED.map((k) => [k, sim.stats[k]])) };
}

if (isMainThread && process.argv[1] === fileURLToPath(import.meta.url)) {
  const [agents = 'scout,trained', difficulties = '1,2,3,4,5,6', nights = 30, first = 700000] = process.argv.slice(2), jobs = [], done = [];
  for (const d of difficulties.split(',')) for (const a of agents.split(',')) for (let i = 0; i < +nights; i++) jobs.push([a, +d, +first + i]);
  await Promise.all(Array.from({ length: Math.min(availableParallelism(), jobs.length) }, () => new Promise((ok, no) => {
    const w = new Worker(fileURLToPath(import.meta.url)), next = () => { const j = jobs.shift(); if (j) w.postMessage(j); else { w.terminate(); ok(); } };
    w.on('message', (r) => { done.push(r); next(); }); w.on('error', no); next();
  })));
  for (const a of agents.split(',')) {
    console.log(`${a}, ${nights} nights a setting from building ${first}; the rest is per night`);
    for (const d of difficulties.split(',')) {
      const r = done.filter((q) => q.agent === a && q.difficulty === +d), n = r.length, count = (e) => r.filter((q) => q.end === e).length, mean = (k) => (r.reduce((s, q) => s + q[k], 0) / n).toFixed(1);
      console.log(`  ${d}: away ${count('escaped')}, caught ${count('caught')}, out of time ${count('timeout')} of ${n}; ${Math.round(mean('secs'))} s, made out ${mean('spotted')}, hides ${mean('hides')}, vents ${mean('vents')}, tools ${mean('tools')}, blows ${mean('strikes')} (floored ${mean('floored')}), put to sleep ${mean('takedowns')}, tucked away ${mean('tucked')}, weapons taken ${mean('armed')}, pockets ${mean('lifts')}, hearts lost ${mean('hits')}`);
    }
  }
} else if (!isMainThread) parentPort.on('message', (j) => parentPort.postMessage(night(...j)));
