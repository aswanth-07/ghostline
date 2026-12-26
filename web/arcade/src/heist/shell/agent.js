// Watch mode: an agent plays by the same rules and sees only what the training
// environment lets it see. The playing itself is the training code's own Pilot,
// which arrives in a file of its own (mind.js). What a trained agent learned is
// one more file, fetched only to watch it: Scout's (scout.js) or Prodigy's
// (brain.js). Until then the runner stands still.
import { NO_INPUT } from '../contract.js';

export const AGENTS = [
  { id: 'scout', name: 'Scout', sort: 'Trained agent' }, // the one that Watch opens with
  { id: 'trained', name: 'Prodigy', sort: 'Trained agent' },
  { id: 'skilled', name: 'Expert' },
  { id: 'careful', name: 'Careful' },
  { id: 'rusher', name: 'Bold' },
];

const parcel = (what, name, own) => ({
  get it() { return globalThis[`GHOSTLINE_${what}`]; }, coming: null, lost: false,
  load() {
    const file = globalThis.GHOSTLINE_RELEASE?.[name]; if (this.coming || this.it) return this.coming; this.lost = false;
    const got = file ? new Promise((done, fail) => { const s = document.createElement('script'); s.src = file; s.onload = done; s.onerror = fail; document.head.append(s); }) : own();
    return (this.coming = got.catch(() => { this.lost = true; this.coming = null; })); // the next one to ask tries again
  },
});
const MIND = parcel('MIND', 'heistMind', () => import('./mind.js')), BRAIN = parcel('BRAIN', 'heistBrain', () => import('./brain.js'));
const SCOUT = parcel('SCOUT', 'heistScout', () => import('./scout.js'));
// The second file, once it is here: who there is to watch, and all there is to see over an agent's shoulder.
export const mind = () => MIND.it;
// What shows a person the way, once it is here.
export function guideFor(sim) { const G = mind()?.Guide; if (!G) { MIND.load(); return null; } const g = new G(); g.reset(sim); return g; }

export class Agent {
  constructor(id = 'skilled') { this.id = id; this.pilot = null; this.needs = [MIND, ...({ trained: [BRAIN], scout: [SCOUT] }[id] || [])]; for (const n of this.needs) n.load(); }
  get ready() { return this.needs.every((n) => n.it); }
  get lost() { return this.needs.some((n) => n.lost && !n.it); }
  get doing() { return this.pilot?.doing || ''; }
  reset(sim, level) { this.sim = sim; this.level = level; this.pilot = null; this.wake(); return this; }
  wake() { if (!this.pilot && this.ready) { this.pilot = this.id === 'scout' ? new SCOUT.it.Scout(SCOUT.it.BRAIN, this.sim.seed) : new (mind().Pilot)(this.id === 'trained' ? BRAIN.it : this.id); this.pilot.reset(this.sim, this.level); this.look(); } return this.pilot; }
  act() { return this.wake()?.act() || NO_INPUT; }
  after() { const p = this.pilot; if (!p) return; p.after(); if (p.due) this.look(); }
  // Where it stood when it last looked, so what it saw stays put on the floor.
  look() { this.x = this.sim.player.x; this.y = this.sim.player.y; }
  // What it knows, for the renderer to draw.
  get senses() { const p = this.pilot, M = mind(); return p && { data: p.seen, layout: p.layout || M.LAYOUT, view: p.view || M.VIEW, Lens: M.Senses, x: this.x, y: this.y, choice: p.choice, odds: p.pick?.probs?.[0] }; }
}
