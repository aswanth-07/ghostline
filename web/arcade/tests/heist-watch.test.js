// Watch mode with Scout, who learned to play by its own senses: a night comes out
// the same way twice, looking on changes nothing, the page fetches what it learned
// only when somebody watches it, and a file that never comes leaves a game to play.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memory, stubContext } from './heist-stub.js';
import { browser, built, late } from './heist-browser.js';
import '../src/heist/shell/mind.js';
import '../src/heist/shell/brain.js';
import '../src/heist/shell/scout.js';
import { AGENTS } from '../src/heist/shell/agent.js';
import { App } from '../src/heist/shell/app.js';
import { Store } from '../src/heist/shell/store.js';
import { missionQuery } from '../src/heist/shell/share.js';
import { makeLevel, makeSim } from '../src/heist/shell/parts.js';

const { Scout, BRAIN } = globalThis.GHOSTLINE_SCOUT;
function make(query, [W, H] = [1280, 720]) {
  const log = { urls: [], copied: [], hush: false }, audio = { unlock() {}, setEnabled() {}, setVolumes() {}, ui() {}, start() { log.hush = false; }, stop() {}, pause(on) { log.hush = on; }, ingest() {}, update() {} };
  const { ctx, calls } = stubContext(W, H), app = new App({ store: new Store(memory()), seed: 5, audio, host: { copy: (t) => log.copied.push(t), setUrl: (u) => log.urls.push(u), link: () => 'https://x.test/' } });
  if (query) app.open(query); return { app, log, calls, run: (s) => { for (let i = 0; i < Math.max(1, Math.round(s * 60)); i++) app.frame(ctx, W, H, { dt: 1 / 60, dpr: 1 }); } };
}
// One night without any page around it.
function night(seed, difficulty, ticks) {
  const level = makeLevel(seed, difficulty), sim = makeSim(level, { difficulty, seed }), scout = new Scout(BRAIN, seed); scout.reset(sim, level);
  for (let i = 0; i < ticks && !sim.done; i++) { sim.step(scout.act()); scout.after(); } return { sim, scout };
}
const where = (sim) => [sim.tick, sim.outcome, sim.player.x, sim.player.y, sim.player.health, ...sim.actors.flatMap((a) => [a.x, a.y, a.mode])];

test('what Scout learned fits today\'s game: it looks around, uses its hands and gets out', () => {
  let away = 0, used = 0; for (let i = 0; i < 6; i++) { const { sim, scout } = night(700000 + i, 1 + (i % 3), Infinity); assert.ok(scout.looked.share > 0.1, 'never got to see the place'); if (sim.outcome === 'escaped') away++; used += sim.stats.strikes + sim.stats.tools; }
  assert.ok(away >= 5, `${away} of 6 easy nights`); assert.ok(used > 0, 'empty-handed all night');
});

test('a night it plays comes out the same way twice, and the same with the whole page drawn around it', () => {
  const one = night(12, 2, 60 * 25), two = night(12, 2, 60 * 25); assert.deepEqual(where(one.sim), where(two.sim));
  const { app, run } = make(missionQuery({ seed: 12, difficulty: 2 }, 'scout')); while (!app.ready) run(0); while (app.run.sim.tick < 60 * 6) run(0);
  assert.deepEqual(where(app.run.sim), where(night(12, 2, app.run.sim.tick).sim), 'looking on changed the night');
});

test('Scout is told nothing the screen shows a person, and whoever takes over gets the marks', () => {
  const { app, run } = make('?b=2.0-ABC&watch=scout'); run(1); assert.ok(app.watching); assert.equal(app.run.guide, null, 'no marks while it plays');
  const { data, layout } = app.run.driver.senses, names = layout.map((l) => l.name); assert.equal(layout.reduce((n, l) => n + l.columns.length * (l.rows || 1), 0), data.length); assert.ok(names.includes('things')); assert.ok(!layout.some((l) => /route|goal|way|map|guide/.test(l.name)), names.join());
  app.press('take'); run(0.5); assert.ok(app.run.guide); assert.ok(app.run.helped, 'a night an agent began goes in nobody\'s records');
});

test('Watch starts at once with the usual agent, and the night waits while you pick another', () => {
  const { app, run, log } = make(); run(0.1); app.press('watch'); run(1); assert.equal(app.screen, 'play'); assert.equal(app.run.driver.id, AGENTS[0].id); assert.equal(log.urls.at(-1).slice(13), '&watch=1');
  for (const { id } of AGENTS.slice(1)) {
    app.press('agent'); run(0.1); assert.equal(app.screen, 'agents'); assert.ok(log.hush); const { tick } = app.run.sim; run(0.5); assert.equal(app.run.sim.tick, tick, 'the night went on without anybody looking');
    app.press(`pick-${id}`); run(0.05); app.press('go'); run(0.3); assert.equal(app.screen, 'play'); assert.equal(app.run.driver.id, id); assert.equal(log.hush, false); assert.equal(log.urls.at(-1).slice(13), `&watch=${id}`);
    const again = make(log.urls.at(-1)); again.run(0.1); assert.equal(again.app.run.driver.id, id, 'the link brings the same agent');
  }
  const { run: before } = app; app.press('agent'); run(0.1); app.press(`pick-${AGENTS[0].id}`); app.press('back'); run(0.1); assert.equal(app.screen, 'play'); assert.equal(app.run, before, 'going back leaves the night as it was'); assert.equal(app.agentId, AGENTS.at(-1).id); assert.equal(log.hush, false);
});

test('the radio has what the guards say, never more than four lines, and lets it go', () => {
  const { app, run, calls } = make('?b=3.0-00000B&watch=scout'); run(1); let said = 0, most = 0;
  for (let i = 0; i < 60 && !app.run.sim.done; i++) { app.run.sim.player.health = 3; run(0.5); const { lines } = app.run.feed; most = Math.max(most, lines.length); said += lines.length; for (const l of lines) assert.ok(l.name && l.text); }
  assert.ok(said > 0); assert.ok(most <= 4); assert.equal(calls.bad, 0);
});

const out = mkdtempSync(join(tmpdir(), 'ghostline-watch-')), script = built(out); rmSync(out, { recursive: true, force: true });
test('on the built page what an agent learned is fetched when you watch it, and the night waits for it', () => {
  const b = browser(), asked = []; b.doc.head.append = (n) => asked.push(n); script.runInContext(b.g); const here = (n) => { late.get(n.src).runInContext(b.g); n.onload(); }; b.run(0.2); b.settle(); assert.equal(asked.length, 1); here(asked[0]); b.run(1);
  assert.equal(asked.length, 1, 'nobody asked for it yet'); b.control('Watch').fire('click'); b.run(0.5);
  const app = b.g.ghostline; assert.deepEqual(asked.slice(1).map((n) => /heist-(\w+)/.exec(n.src)[1]), [AGENTS[0].id === 'scout' ? 'scout' : 'brain']); b.run(1); assert.equal(app.ready, false); assert.equal(app.run.sim.tick, 0);
  here(asked[1]); b.settle(); b.run(1); assert.ok(app.run.sim.tick > 30); assert.ok(app.watching && app.run.driver.pilot); assert.deepEqual(b.bad, []);
});

test('on the built page a file that never comes leaves you a game to play', async () => {
  for (const [missing, id] of [['scout', 'scout'], ['brain', 'trained']]) {
    const b = browser({ search: `?b=2.0-ABC&watch=${id}` }), own = b.doc.head.append; b.doc.head.append = (n) => { if (n.src.includes(missing)) n.onerror(new Error('offline')); else own.call(b.doc.head, n); }; script.runInContext(b.g); await new Promise((r) => { setTimeout(r, 5); });
    b.run(0.2); b.settle(); b.run(0.5); const app = b.g.ghostline; assert.equal(app.screen, 'play'); assert.equal(app.watching, false); assert.ok(app.run.sim.tick > 5, `stuck without the ${missing}`);
  }
});
