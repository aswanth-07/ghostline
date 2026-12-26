// Scout, the runner who finds its own way, on a page that made the game and steps
// it. It is used like any other pilot (rl/pilot.js):
//
//   const pilot = new Scout(BRAIN, seed);  pilot.reset(sim, level);
//   each tick:  sim.step(pilot.act(sim)); pilot.after();
//
// Its mind gets the senses of sense.js and which buttons do something now. The
// route and the goals that the other agents are shown never reach it, and the
// caption only names what it has in sight.
import { rng } from '../../contract.js';
import { HeistEnv } from '../env.js';
import { Pilot } from '../pilot.js';
import { MASK_SIZE, mayPress } from './hands.js';
import { Looked } from './looked.js';
import { Recall } from './recall.js';
import { SENSES, SENSE_SIZE, Senses, VIEW, senseSlot } from './sense.js';

const IN_SIGHT = [['is key', 'sees a key'], ['is vault', 'sees the vault'], ['is exit', 'sees a way out']], ROWS = SENSES.find((l) => l.name === 'things').rows;

export class Scout extends Pilot {
  // It draws its buttons by chance, as it did when it learned, but from the building's
  // own seed: the same night plays out the same way twice.
  constructor(brain, seed = 0) {
    const net = new Recall(brain, rng(seed + 5)), can = new Uint8Array(MASK_SIZE);
    super((env) => { mayPress(env, env.eyes, can, 0); return net.step(this.seen, can); });
    this.net = net; this.env = new HeistEnv({ guide: 'none', shaping: 'none' }); this.env.eyes = new Senses(); this.seen = new Float32Array(SENSE_SIZE);
    this.layout = SENSES; this.view = VIEW; this.looked = new Looked();
  }
  reset(sim, level) { this.net.clear(); super.reset(sim, level); this.looked.reset(this.env, this.env.eyes); return this; }
  // What it has laid eyes on so far is kept for the people watching. It is never told.
  after() { super.after(); if (this.due) this.looked.look(); }
  say() {
    for (const [what, words] of IN_SIGHT) for (let r = 0; r < ROWS; r++) if (this.seen[senseSlot('things', what, r)] > 0) return super.say(words);
    return super.say('looking around');
  }
}
