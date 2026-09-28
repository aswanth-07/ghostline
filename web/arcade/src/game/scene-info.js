// "How it works": five illustrated pages about the game, the policy and this
// browser build. Numbers come from the project's recorded evaluation.

import { UI, rgba } from '../engine/palette.js';
import { THEMES } from '../engine/palette.js';
import { MAPS } from './maps.js';
import { Session } from './session.js';
import { drawIcon } from './ui.js';

const RESULTS = [
  [1, 'ORIENTATION', 99.8, 13.0],
  [2, 'SURVEILLANCE', 100.0, 12.7],
  [3, 'PATROL', 96.4, 21.9],
  [4, 'COUNTERMEASURE', 98.0, 23.2],
  [5, 'LOCKDOWN', 99.0, 27.9],
  [6, 'GHOSTLINE', 89.6, 31.1],
];

const PAGES = [
  {
    title: 'THE HEIST',
    body: 'SNEAK INTO A PROCEDURAL FACILITY, LINK ENOUGH DATA TERMINALS TO MEET THE QUOTA, THEN REACH THE EXTRACTION RELAY BEFORE THE CLOCK OR YOUR THREE INTEGRITY POINTS RUN OUT. CAMERAS SWEEP, GUARDS HEAR DASHES AND RADIO EACH OTHER, AND HIGH TRACE CALLS RESPONSE DRONES.',
  },
  {
    title: 'WHAT THE AI SEES',
    body: 'EXACTLY WHAT YOU COULD SEE. A 15 X 15 TILE MAP AROUND THE RUNNER (8 CHANNELS), 24 SENSOR RAYS, UP TO 12 TRACKED SECURITY UNITS, 5 TERMINALS AND ITS OWN STATUS. NO HIDDEN STATE, NO MAP OF THE FUTURE. BELOW IS ITS LIVE VIEW FROM THE TITLE SCREEN RUN.',
  },
  {
    title: 'THE BRAIN',
    body: 'A CONVOLUTIONAL ENCODER READS THE LOCAL MAP, ATTENTION POOLS THE TARGETS AND THREATS, AND A 384-UNIT GRU REMEMBERS WHAT IT CAN NO LONGER SEE. TEN TIMES A SECOND IT PICKS 1 OF 36 ACTIONS: 9 MOVES X DASH X PULSE.',
  },
  {
    title: 'HOW WELL IT PLAYS',
    body: 'TRAINED BY BEHAVIOUR CLONING FROM A FAIR SCRIPTED TEACHER PLUS FOUR DAGGER RECOVERY ROUNDS. JUDGED ON 3,000 HELD-OUT MISSIONS IT NEVER TRAINED ON, 500 PER LEVEL. IT ESCAPES OFTEN, BUT NOT QUIETLY: HIGH TRACE IS COMMON.',
  },
  {
    title: 'RUNNING IN YOUR BROWSER',
    body: 'NO SERVER, NO PYTHON. THE RULES, LEVEL GENERATOR, OBSERVATIONS AND THE 1.45M-PARAMETER NETWORK WERE PORTED TO PLAIN JAVASCRIPT AND CHECKED AGAINST THE ORIGINAL PYTHON: EVERY OBSERVATION, STATE AND ACTION IN THE RECORDED RUNS MATCHES. SAME SEED, SAME MAP, SAME RUN, EVERY TIME.',
  },
];

export class InfoScene {
  constructor(app) {
    this.app = app;
    this.page = 0;
  }

  enter() {
    this.page = 0;
    this.time = 0;
    const map = MAPS[4];
    this.session = new Session({ seed: map.seed, tier: map.tier, controller: 'agent', agent: this.app.agent, mapId: map.id });
    this.app.world.setSim(this.session.sim, THEMES[map.theme]);
    this.session.onEvents((events) => this.app.world.ingest(events));
  }

  update(dt) {
    this.time += dt;
    this.session.update(dt, null);
    if (this.session.done) this.enter();
    this.app.world.update(dt, this.app.screen.width, this.app.screen.height);
    const input = this.app.input;
    if (input.consume('ArrowRight', 'KeyD')) this.turn(1);
    if (input.consume('ArrowLeft', 'KeyA')) this.turn(-1);
  }

  turn(delta) {
    const next = Math.max(0, Math.min(PAGES.length - 1, this.page + delta));
    if (next !== this.page) {
      this.page = next;
      this.time = 0;
      this.app.audio.play('ui_move');
    }
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height);
    ctx.fillStyle = 'rgba(4,3,12,0.8)';
    ctx.fillRect(0, 0, width, height);
  }

  drawUi(ui) {
    const w = ui.width;
    const h = ui.height;
    const page = PAGES[this.page];
    const pw = Math.min(w - 16, 460);
    const x = Math.round(w / 2 - pw / 2);
    const y = 10;
    const ph = h - 44;
    ui.panel(x, y, pw, ph, { fill: 'rgba(8,6,20,0.92)', border: UI.purple, accent: UI.white, cut: 4 });
    ui.small(`${this.page + 1} / ${PAGES.length}`, x + pw - 10, y + 8, UI.faint, { align: 'right' });
    ui.text(page.title, x + 10, y + 8, UI.white, { scale: pw > 300 ? 2 : 1, shadow: UI.purple });
    let ty = y + (pw > 300 ? 30 : 22);
    const big = pw > 300 && h > 250;
    const font = big ? ui.fonts.large : ui.fonts.small;
    for (const line of font.wrap(page.body, pw - 20)) {
      font.draw(ui.ctx, line, x + 10, ty, UI.text);
      ty += big ? 10 : 8;
    }
    const area = { x: x + 10, y: ty + 6, w: pw - 20, h: y + ph - ty - 14 };
    [this.pageHeist, this.pageVision, this.pageBrain, this.pageResults, this.pagePort][this.page].call(this, ui, area);

    const by = h - 26;
    if (ui.button('info-back', 8, by, 56, 20, 'BACK', { icon: 'back', color: UI.dim, hotkey: ['Escape', 'Backspace'] })) {
      this.app.audio.play('ui_back');
      this.app.go('title');
    }
    if (this.page > 0 && ui.button('info-prev', w / 2 - 62, by, 58, 20, 'PREV', { icon: 'left', color: UI.purple })) this.turn(-1);
    if (this.page < PAGES.length - 1) {
      if (ui.button('info-next', w / 2 + 4, by, 58, 20, 'NEXT', { icon: 'right', color: UI.purple, style: 'primary' })) this.turn(1);
    } else if (ui.button('info-watch', w / 2 + 4, by, 90, 20, 'WATCH IT', { icon: 'robot', color: UI.pink, style: 'primary' })) {
      this.app.go('select', { mode: 'watch' });
    }
    if (!ui.focusId) ui.focus('info-next');
  }

  pageHeist(ui, a) {
    const steps = [['data', 'LINK DATA', UI.amber], ['cam', 'AVOID SIGHT', '#fff0b0'], ['pulse', 'PULSE TECH', UI.purple], ['flag', 'EXTRACT', UI.green]];
    const cw = Math.floor(a.w / steps.length);
    steps.forEach(([icon, label, color], i) => {
      const cx = a.x + i * cw + cw / 2;
      const bob = Math.round(Math.sin(this.time * 3 + i) * 2);
      ui.panel(cx - 16, a.y + 4 + bob, 32, 32, { fill: rgba(color, 0.15), border: color, cut: 3 });
      drawIcon(ui.ctx, icon, cx - 7, a.y + 13 + bob, color, 2);
      ui.small(label, cx, a.y + 42, color, { align: 'center' });
      if (i < steps.length - 1) ui.small('▶', cx + cw / 2 - 2, a.y + 18, UI.faint);
    });
    const keys = [['WASD / ARROWS', 'MOVE'], ['SHIFT', 'DASH (LOUD)'], ['SPACE', 'PULSE'], ['T', 'HAND OVER TO THE AI']];
    let ky = a.y + 58;
    for (const [key, label] of keys) {
      if (ky > a.y + a.h - 6) break;
      ui.panel(a.x, ky - 2, 70, 11, { fill: 'rgba(255,255,255,0.06)', border: UI.line, cut: 2 });
      ui.small(key, a.x + 35, ky + 1, UI.white, { align: 'center' });
      ui.small(label, a.x + 78, ky + 1, UI.dim);
      ky += 13;
    }
  }

  pageVision(ui, a) {
    const obs = this.session.lastObservation;
    const size = Math.max(3, Math.min(11, Math.floor(Math.min(a.w * 0.45, a.h - 12) / 15)));
    const gx = a.x;
    const gy = a.y;
    ui.small('LOCAL MAP 15X15', gx, gy, UI.cyan);
    if (!obs) {
      ui.small('WAITING FOR THE NETWORK', gx, gy + 12, UI.dim);
      return;
    }
    const plane = 225;
    for (let i = 0; i < plane; i++) {
      const px = gx + (i % 15) * size;
      const py = gy + 8 + Math.floor(i / 15) * size;
      let color = obs.local_grid[plane + i] ? '#1a1a2e' : obs.local_grid[3 * plane + i] ? '#3a4a7a' : '#252a44';
      if (obs.local_grid[4 * plane + i]) color = UI.amber;
      if (obs.local_grid[5 * plane + i]) color = UI.green;
      if (obs.local_grid[6 * plane + i]) color = rgba(UI.red, 0.4 + obs.local_grid[6 * plane + i] * 0.6);
      if (i === 112) color = UI.cyan;
      ui.rect(color, px, py, size - 1, size - 1);
    }
    const rx = gx + size * 15 + 18;
    const cy = gy + 8 + (size * 15) / 2;
    const radius = Math.min(a.w - (rx - a.x) - 12, size * 7);
    ui.small('24 RAYS', rx, gy, UI.cyan);
    const cx = rx + radius + 4;
    for (let i = 0; i < 24; i++) {
      const angle = (i * Math.PI * 2) / 24;
      const d = obs.rays[i * 3] * radius;
      const danger = obs.rays[i * 3 + 1];
      ui.ctx.fillStyle = danger > 0.01 ? UI.red : rgba(UI.cyan, 0.6);
      const steps = Math.ceil(d);
      for (let k = 0; k < steps; k += 2) ui.ctx.fillRect(Math.round(cx + Math.cos(angle) * k), Math.round(cy + Math.sin(angle) * k), 1, 1);
      ui.ctx.fillRect(Math.round(cx + Math.cos(angle) * d) - 1, Math.round(cy + Math.sin(angle) * d) - 1, 2, 2);
    }
    ui.rect(UI.white, cx - 1, cy - 1, 3, 3);
  }

  pageBrain(ui, a) {
    const inputs = [['MAP 8X15X15', 'CNN', UI.cyan], ['RAYS 24X3', 'MLP', UI.cyan], ['THREATS 12X13', 'ATTN', UI.orange], ['TERMINALS 5X10', 'ATTN', UI.amber], ['SELF + GOAL', 'MLP', UI.green]];
    const rowH = Math.max(12, Math.min(30, Math.floor((a.h - 4) / inputs.length)));
    const col1 = a.x;
    const col2 = a.x + Math.floor(a.w * 0.34);
    const col3 = a.x + Math.floor(a.w * 0.52);
    const col4 = a.x + Math.floor(a.w * 0.72);
    const midY = a.y + (inputs.length * rowH) / 2 - 6;
    inputs.forEach(([label, block, color], i) => {
      const y = a.y + i * rowH;
      ui.small(label, col1, y + 2, color);
      ui.panel(col2 - 2, y - 1, 26, 11, { fill: rgba(color, 0.2), border: color, cut: 2 });
      ui.small(block, col2 + 11, y + 2, UI.white, { align: 'center' });
      const flow = (this.time * 1.5 + i * 0.2) % 1;
      ui.rect(rgba(color, 0.5), col2 + 25, y + 4, col3 - col2 - 27, 1);
      ui.rect(UI.white, col2 + 25 + Math.round(flow * (col3 - col2 - 27)), y + 3, 2, 3);
    });
    ui.panel(col3 - 2, midY - 8, col4 - col3 - 6, 32, { fill: rgba(UI.purple, 0.25), border: UI.purple, cut: 3 });
    ui.small('FUSE 384', col3 + (col4 - col3 - 8) / 2, midY - 2, UI.white, { align: 'center' });
    ui.small('GRU 384', col3 + (col4 - col3 - 8) / 2, midY + 8, UI.pink, { align: 'center' });
    ui.panel(col4, midY - 8, a.x + a.w - col4, 32, { fill: rgba(UI.pink, 0.2), border: UI.pink, cut: 3 });
    ui.small('36 ACTIONS', col4 + (a.x + a.w - col4) / 2, midY - 2, UI.white, { align: 'center' });
    ui.small('10 PER SEC', col4 + (a.x + a.w - col4) / 2, midY + 8, UI.dim, { align: 'center' });
    const flow = (this.time * 2) % 1;
    ui.rect(UI.pink, col4 - 8 + Math.round(flow * 6), midY + 7, 2, 2);
  }

  pageResults(ui, a) {
    const rowH = Math.max(10, Math.min(26, Math.floor((a.h - 12) / RESULTS.length)));
    const labelW = rowH >= 20 ? 114 : Math.min(90, Math.floor(a.w * 0.34));
    const barW = a.w - labelW - (rowH >= 20 ? 84 : 70);
    ui.small('LEVEL', a.x, a.y, UI.faint);
    ui.small('ESCAPES', a.x + labelW, a.y, UI.faint);
    ui.small('MEDIAN', a.x + a.w, a.y, UI.faint, { align: 'right' });
    const big = rowH >= 20;
    const write = big ? (s, x, y, c, o) => ui.text(s, x, y, c, o) : (s, x, y, c, o) => ui.small(s, x, y, c, o);
    const barH = big ? 8 : 5;
    RESULTS.forEach(([level, name, rate, median], i) => {
      const y = a.y + 10 + i * rowH;
      const grow = Math.min(1, Math.max(0, this.time * 1.5 - i * 0.12));
      write(`L${level} ${name}`, a.x, y, UI.text);
      ui.bar(a.x + labelW, y, barW - (big ? 14 : 0), barH, (rate / 100) * grow, level === 6 ? UI.pink : UI.green);
      write(`${rate.toFixed(1)}%`, a.x + labelW + barW - (big ? 10 : -4), y, UI.white);
      write(`${median.toFixed(1)}S`, a.x + a.w, y, UI.dim, { align: 'right' });
    });
  }

  pagePort(ui, a) {
    const facts = [
      ['720', 'GENERATED LEVELS IDENTICAL'],
      ['6,256', 'AI DECISIONS REPLAYED EXACTLY'],
      ['103,946', 'HUMAN-INPUT TICKS IDENTICAL'],
      ['~85 KB', 'TO START PLAYING'],
    ];
    const cols = a.w > 300 ? 2 : 1;
    const cw = Math.floor(a.w / cols);
    facts.forEach(([number, label], i) => {
      const x = a.x + (i % cols) * cw;
      const y = a.y + Math.floor(i / cols) * 30;
      ui.text(number, x, y, UI.green, { scale: 2 });
      ui.small(label, x, y + 16, UI.dim);
    });
  }
}
