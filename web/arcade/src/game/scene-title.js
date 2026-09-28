// Title screen over a live attract mode: the policy plays the sectors in turn
// behind the logo.

import { THEMES, UI, rgba } from '../engine/palette.js';
import { drawLogo, logoSize } from './logo.js';
import { MAPS, tierName } from './maps.js';
import { Session } from './session.js';
import { drawIcon } from './ui.js';

const REPOSITORY = 'https://github.com/aswanth-07/ghostline';

export class TitleScene {
  constructor(app) {
    this.app = app;
    this.demoIndex = 5;
    this.time = 0;
  }

  enter() {
    this.time = 0;
    this.startDemo(this.demoIndex);
    this.app.audio.playMusic({ root: 45, tempo: 96, mode: 'minor' });
    this.app.audio.setIntensity(0.2);
  }

  startDemo(index) {
    this.demoIndex = index % MAPS.length;
    const map = MAPS[this.demoIndex];
    this.map = map;
    this.session = new Session({ seed: map.seed, tier: map.tier, controller: 'agent', agent: this.app.agent, mapId: map.id });
    this.session.speed = 1.25;
    this.app.world.setSim(this.session.sim, THEMES[map.theme]);
    this.session.onEvents((events) => this.app.world.ingest(events));
    this.doneTimer = 0;
  }

  update(dt) {
    this.time += dt;
    this.session.update(dt, null);
    if (this.session.done) {
      this.doneTimer += dt;
      if (this.doneTimer > 2.6) this.startDemo(this.demoIndex + 1);
    }
    this.app.world.update(dt, this.app.screen.width, this.app.screen.height);
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height);
    const top = ctx.createLinearGradient(0, 0, 0, height * 0.45);
    top.addColorStop(0, 'rgba(4,3,12,0.92)');
    top.addColorStop(1, 'rgba(4,3,12,0)');
    ctx.fillStyle = top;
    ctx.fillRect(0, 0, width, height * 0.45);
    const bottom = ctx.createLinearGradient(0, height * 0.55, 0, height);
    bottom.addColorStop(0, 'rgba(4,3,12,0)');
    bottom.addColorStop(1, 'rgba(4,3,12,0.94)');
    ctx.fillStyle = bottom;
    ctx.fillRect(0, height * 0.55, width, height * 0.45);
  }

  drawUi(ui) {
    const app = this.app;
    const w = ui.width;
    const h = ui.height;
    const portrait = h > w * 1.1;
    const block = Math.max(2, Math.min(7, Math.floor((w * 0.86) / 53)));
    const size = logoSize(block);
    const logoY = portrait ? Math.round(h * 0.09) : Math.max(28, Math.round(h * 0.1));
    const intro = Math.min(1, this.time / 0.6);
    const drop = Math.round((1 - intro) ** 3 * -40);
    drawLogo(ui.ctx, Math.round(w / 2 - size.width / 2), logoY + drop, block, this.time, { reducedMotion: app.world.reducedMotion });
    let y = logoY + size.height + 6;
    const headline = 'A STEALTH HEIST PLAYED BY A NEURAL NETWORK';
    if (ui.measure(headline) < w - 12) {
      ui.text(headline, w / 2, y, UI.text, { align: 'center', shadow: UI.shadow });
      y += 11;
    } else {
      for (const line of ui.fonts.large.wrap(headline, w - 16)) {
        ui.text(line, w / 2, y, UI.text, { align: 'center', shadow: UI.shadow });
        y += 9;
      }
      y += 2;
    }
    const tagline = 'SAME RULES AS YOU · SAME INFORMATION · RUNNING LIVE IN YOUR BROWSER';
    for (const line of ui.fonts.small.wrap(tagline, w - 16)) {
      ui.small(line, w / 2, y, rgba(UI.cyan, 0.9), { align: 'center' });
      y += 7;
    }

    // Live feed badge.
    const agent = app.agent;
    const feedY = portrait ? y + 14 : 6;
    const map = this.map;
    const narrow = w < 300;
    const label = agent.state === 'ready'
      ? (narrow ? `LIVE · ${THEMES[map.theme].name}` : `LIVE  ·  ${THEMES[map.theme].name}  ·  L${map.tier} ${tierName(map.tier)}`)
      : agent.state === 'failed' ? 'NEURAL NET OFFLINE' : `LOADING NEURAL NET ${Math.round(agent.progress * 100)}%`;
    const feedW = ui.measure(label) + 18;
    const feedX = portrait ? Math.round(w / 2 - feedW / 2) : 6;
    ui.panel(feedX, feedY, feedW, 13, { fill: 'rgba(6,4,16,0.8)', border: agent.state === 'ready' ? UI.red : UI.line, cut: 2 });
    if (agent.state === 'ready') {
      if (Math.floor(this.time * 2) % 2 === 0) ui.rect(UI.red, feedX + 5, feedY + 5, 3, 3);
    } else if (agent.state !== 'failed') {
      ui.rect(UI.cyan, feedX + 4, feedY + 11, Math.round((feedW - 8) * agent.progress), 1);
    }
    ui.text(label, feedX + 12, feedY + 3, agent.state === 'ready' ? UI.white : UI.dim);

    // Menu.
    const items = [
      ['watch', 'WATCH THE AI', 'robot', UI.pink, 'primary'],
      ['play', 'PLAY', 'hand', UI.cyan, 'ghost'],
      ['info', 'HOW IT WORKS', 'brain', UI.purple, 'ghost'],
      ['settings', 'SETTINGS', 'gear', UI.dim, 'ghost'],
    ];
    let chosen = null;
    if (portrait) {
      const bw = Math.min(170, w - 24);
      let by = h - items.length * 23 - 26;
      for (const [id, text, icon, color, style] of items) {
        if (ui.button(`title-${id}`, w / 2 - bw / 2, by, bw, 19, text, { icon, color, style })) chosen = id;
        by += 23;
      }
    } else {
      const bw = Math.min(118, Math.floor((w - 40) / items.length) - 6);
      const total = items.length * bw + (items.length - 1) * 6;
      let bx = Math.round(w / 2 - total / 2);
      const by = h - 44;
      for (const [id, text, icon, color, style] of items) {
        if (ui.button(`title-${id}`, bx, by, bw, 20, text, { icon, color, style })) chosen = id;
        bx += bw + 6;
      }
    }
    if (!ui.focusId) ui.focus('title-watch');
    if (ui.button('title-source', w - 58, h - 17, 54, 13, 'SOURCE', { icon: 'code', style: 'chip', color: UI.dim })) {
      window.open(REPOSITORY, '_blank', 'noopener');
    }
    ui.small('BY A. ASWANTH RAJ · MIT LICENSE', 5, h - 11, UI.faint);
    if (!app.audio.context && Math.floor(this.time * 1.5) % 2 === 0) {
      drawIcon(ui.ctx, 'sound', w / 2 - 50, h - 13, UI.faint);
      ui.small('TAP OR PRESS ANY KEY FOR SOUND', w / 2 - 40, h - 12, UI.faint);
    }

    if (chosen === 'watch') app.go('select', { mode: 'watch' });
    else if (chosen === 'play') app.go('select', { mode: 'play' });
    else if (chosen === 'info') app.go('info', {});
    else if (chosen === 'settings') app.go('settings', { back: 'title' });
  }
}
