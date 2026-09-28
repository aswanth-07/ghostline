// Sector select: a carousel of the six showcase contracts plus a random
// facility, for watching the AI or playing.

import { TIERS } from '../core/config.js';
import { LevelGenerator } from '../core/generation.js';
import { THEMES, UI, rgba } from '../engine/palette.js';
import { MAPS, randomMap, tierName } from './maps.js';
import { Session } from './session.js';
import { renderMinimap } from './tiles.js';
import { drawIcon } from './ui.js';
import { clock } from './hud.js';

export class SelectScene {
  constructor(app) {
    this.app = app;
    this.index = 5;
    this.mode = 'watch';
    this.previews = new Map();
    this.generator = new LevelGenerator();
    this.randomTier = 6;
    this.random = null;
  }

  enter({ mode = 'watch', index = null } = {}) {
    this.mode = mode;
    if (index !== null) this.index = index;
    this.time = 0;
    this.slide = 0;
    this.random = this.random || randomMap(this.randomTier);
    this.showPreview();
    this.app.audio.setIntensity(0.1);
  }

  entries() {
    return [...MAPS, this.random];
  }

  current() {
    return this.entries()[this.index];
  }

  showPreview() {
    const map = this.current();
    const session = new Session({ seed: map.seed, tier: map.tier, controller: 'human', agent: this.app.agent, mapId: map.id });
    this.previewSession = session;
    this.app.world.setSim(session.sim, THEMES[map.theme]);
  }

  minimap(map) {
    const key = `${map.theme}|${map.tier}|${map.seed}`;
    let canvas = this.previews.get(key);
    if (!canvas) {
      canvas = renderMinimap(this.generator.generate(map.seed, map.tier), THEMES[map.theme], 3);
      this.previews.set(key, canvas);
    }
    return canvas;
  }

  move(delta) {
    const count = this.entries().length;
    this.index = (this.index + delta + count) % count;
    this.slide = delta;
    this.app.audio.play('ui_move');
    this.showPreview();
  }

  update(dt) {
    this.time += dt;
    this.slide *= Math.exp(-dt * 12);
    const input = this.app.input;
    if (input.consume('ArrowLeft', 'KeyA')) this.move(-1);
    if (input.consume('ArrowRight', 'KeyD')) this.move(1);
    const world = this.app.world;
    const { width, height } = this.app.screen;
    // Slow cinematic drift over the facility instead of following anyone.
    const layerW = world.layer.width;
    const layerH = world.layer.height;
    world.update(dt, width, height);
    world.camera.x = (layerW - width) / 2 + Math.sin(this.time * 0.12) * Math.max(0, (layerW - width) / 2);
    world.camera.y = (layerH - height) / 2 + Math.cos(this.time * 0.09) * Math.max(0, (layerH - height) / 2);
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height);
    ctx.fillStyle = 'rgba(4,3,12,0.62)';
    ctx.fillRect(0, 0, width, height);
  }

  drawUi(ui) {
    const app = this.app;
    const w = ui.width;
    const h = ui.height;
    const input = app.input;
    const portrait = h > w * 1.1;
    // Header with mode tabs.
    ui.text('SELECT SECTOR', 10, 9, UI.white, { scale: portrait ? 1 : 2, shadow: UI.shadow });
    const tabW = 62;
    const tabY = portrait ? 22 : 8;
    const tabX = portrait ? 10 : w - tabW * 2 - 14;
    if (ui.button('mode-watch', tabX, tabY, tabW, 15, 'WATCH AI', { icon: 'robot', style: this.mode === 'watch' ? 'primary' : 'chip', color: UI.pink })) this.mode = 'watch';
    if (ui.button('mode-play', tabX + tabW + 4, tabY, tabW, 15, 'PLAY', { icon: 'hand', style: this.mode === 'play' ? 'primary' : 'chip', color: UI.cyan })) this.mode = 'play';

    const map = this.current();
    const theme = THEMES[map.theme];
    const spec = TIERS[map.tier];
    // Card.
    const cardW = Math.min(portrait ? w - 16 : 300, w - 60);
    const pad = 8;
    const preview = this.minimap(map);
    const maxMapW = cardW - pad * 2;
    const available = portrait ? h - 118 : h - 92;
    const maxMapH = Math.max(40, Math.min(portrait ? 150 : 110, available - 136));
    const scale = Math.min(maxMapW / preview.width, maxMapH / preview.height, 2.5);
    const cardH = Math.min(available, Math.round(preview.height * scale) + 138);
    const cardX = Math.round(w / 2 - cardW / 2 + this.slide * 30);
    const cardY = portrait ? 46 : 36;
    ui.panel(cardX, cardY, cardW, cardH, { fill: 'rgba(8,6,20,0.9)', border: theme.accent, accent: UI.white, cut: 4 });
    let y = cardY + pad;
    const number = map.id === 'random' ? 'RND' : String(this.index + 1).padStart(2, '0');
    ui.panel(cardX + pad, y, 26, 18, { fill: rgba(theme.accent, 0.3), border: theme.accent, cut: 2 });
    ui.text(number, cardX + pad + 13, y + 6, UI.white, { align: 'center' });
    ui.text(map.id === 'random' ? 'RANDOM FACILITY' : theme.name, cardX + pad + 32, y + 1, UI.white);
    let tagline = map.id === 'random' ? `A ${theme.name} LAYOUT · SEED ${map.seed}` : theme.tagline;
    while (ui.fonts.small.measure(tagline) > cardW - pad * 2 - 34 && tagline.length > 4) tagline = `${tagline.slice(0, -3).trimEnd()}..`;
    ui.small(tagline, cardX + pad + 32, y + 11, theme.accent);
    y += 26;
    const mw = Math.round(preview.width * scale);
    const mh = Math.round(preview.height * scale);
    ui.ctx.drawImage(preview, Math.round(cardX + cardW / 2 - mw / 2), y, mw, mh);
    y += mh + 7;
    // Level and threats.
    ui.text(`LEVEL ${map.tier}  ${tierName(map.tier)}`, cardX + pad, y, UI.white);
    y += 11;
    const threats = [
      ['data', `${spec.quota} DATA`, UI.amber],
      ['cam', `${spec.cameras} CAM`, '#fff0b0'],
      ['guard', `${spec.guards} GUARD`, UI.orange],
      ['drone', spec.responseDrones ? 'DRONES' : 'NO DRONE', spec.responseDrones ? UI.red : UI.faint],
    ];
    let tx = cardX + pad;
    for (const [icon, label, color] of threats) {
      drawIcon(ui.ctx, icon, tx, y, color);
      ui.small(label, tx + 9, y + 1, color);
      tx += 12 + ui.fonts.small.measure(label) + 6;
      if (tx > cardX + cardW - 50) {
        tx = cardX + pad;
        y += 10;
      }
    }
    y += 12;
    ui.small(`${clock(spec.missionSeconds)} ON THE CLOCK · ${spec.pulseCharges} PULSE${spec.pulseCharges === 1 ? '' : 'S'}`, cardX + pad, y, UI.dim);
    y += 9;
    for (const line of ui.fonts.small.wrap(map.brief, cardW - pad * 2)) {
      ui.small(line, cardX + pad, y, UI.text);
      y += 7;
    }
    y += 3;
    // Records.
    const best = app.store.best(mapKey(map));
    if (map.record) {
      ui.small(`AI RECORD ${map.record.seconds.toFixed(1)}S ✓`, cardX + pad, y, UI.pink);
      if (best) ui.small(`YOUR BEST ${best.seconds.toFixed(1)}S`, cardX + cardW - pad, y, UI.cyan, { align: 'right' });
    } else {
      ui.small('UNSEEN LAYOUT · THE AI MAY FAIL HERE', cardX + pad, y, UI.orange);
    }
    if (map.id === 'random') {
      const rx = cardX + cardW - pad - 78;
      if (ui.button('random-level-down', rx, cardY + cardH - 22, 16, 14, '-', { style: 'chip' })) this.setRandom(Math.max(1, map.tier - 1));
      ui.small(`L${map.tier}`, rx + 24, cardY + cardH - 18, UI.white, { align: 'center' });
      if (ui.button('random-level-up', rx + 32, cardY + cardH - 22, 16, 14, '+', { style: 'chip' })) this.setRandom(Math.min(6, map.tier + 1));
      if (ui.button('random-reroll', rx + 52, cardY + cardH - 22, 26, 14, '', { icon: 'restart', style: 'chip' })) this.setRandom(map.tier, true);
    }

    // Carousel arrows and dots.
    const arrowY = cardY + cardH / 2 - 12;
    if (!portrait) {
      if (ui.button('prev', cardX - 30, arrowY, 22, 24, '', { icon: 'left', style: 'chip', focusable: false })) this.move(-1);
      if (ui.button('next', cardX + cardW + 8, arrowY, 22, 24, '', { icon: 'right', style: 'chip', focusable: false })) this.move(1);
    }
    const count = this.entries().length;
    const dotsY = cardY + cardH + 6;
    const dotW = portrait ? Math.floor((w - 16) / count) - 3 : 30;
    let dx = Math.round(w / 2 - (count * (dotW + 3)) / 2);
    this.entries().forEach((entry, i) => {
      const label = entry.id === 'random' ? 'RND' : String(i + 1).padStart(2, '0');
      if (ui.button(`dot-${i}`, dx, dotsY, dotW, 13, label, { style: i === this.index ? 'primary' : 'chip', color: THEMES[entry.theme].accent, focusable: false })) {
        if (i !== this.index) this.move(i - this.index);
      }
      dx += dotW + 3;
    });

    // Actions.
    const actionY = h - 26;
    const startLabel = this.mode === 'watch' ? 'WATCH AI' : 'START MISSION';
    const bw = Math.min(150, w - 90);
    if (ui.button('back', 8, actionY, 56, 20, 'BACK', { icon: 'back', style: 'ghost', color: UI.dim, hotkey: ['Escape', 'Backspace'] })) {
      app.audio.play('ui_back');
      app.go('title');
    }
    const start = ui.button('start', w - bw - 8, actionY, bw, 20, startLabel, { icon: this.mode === 'watch' ? 'robot' : 'play', style: 'primary', color: this.mode === 'watch' ? UI.pink : UI.cyan });
    if (!ui.focusId) ui.focus('start');
    if (input.consume('KeyQ', 'PageUp', 'BracketLeft')) this.move(-1);
    if (input.consume('KeyE', 'PageDown', 'BracketRight')) this.move(1);
    // Horizontal swipe on touch.
    for (const click of input.clicks) {
      const dxs = click.x - click.startX;
      if (Math.abs(dxs) > 40 * ui.s && Math.abs(click.y - click.startY) < 40 * ui.s) {
        this.move(dxs < 0 ? 1 : -1);
        click.used = true;
      }
    }
    if (start) {
      app.audio.play('start');
      app.go('game', { map, mode: this.mode });
    }
  }

  setRandom(tier, reroll = false) {
    this.randomTier = tier;
    this.random = randomMap(tier, reroll ? Math.floor(Math.random() * 1_000_000) : this.random.seed);
    this.showPreview();
  }
}

export function mapKey(map) {
  return `${map.tier}:${map.seed}`;
}
