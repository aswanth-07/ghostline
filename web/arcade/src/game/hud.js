// Heads-up display: mission status, minimap and the policy's live "brain".

import { DASH_ENERGY_MAX, TRACE_MAX } from '../core/config.js';
import { UI, rgba } from '../engine/palette.js';
import { makeCanvas } from '../engine/draw.js';
import { drawIcon } from './ui.js';
import { renderMinimap } from './tiles.js';
import { tierName } from './maps.js';

export function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

// Eased display values so bars glide instead of snapping.
export class HudState {
  constructor() {
    this.trace = 0;
    this.dash = 1;
    this.dataFlash = 0;
    this.lastData = 0;
    this.values = [];
    this.lastDecision = -1;
  }

  update(dt, session) {
    const sim = session.sim;
    const k = Math.min(1, dt * 8);
    this.trace += (sim.trace / TRACE_MAX - this.trace) * k;
    this.dash += (sim.dashEnergy / DASH_ENERGY_MAX - this.dash) * k;
    if (sim.data !== this.lastData) {
      this.dataFlash = 1;
      this.lastData = sim.data;
    }
    this.dataFlash = Math.max(0, this.dataFlash - dt * 2);
    if (session.brain && session.decisions !== this.lastDecision) {
      this.lastDecision = session.decisions;
      this.values.push(session.brain.value);
      if (this.values.length > 80) this.values.shift();
    }
  }
}

export function drawTopBar(ui, session, map, theme, hud, { compact = false } = {}) {
  const sim = session.sim;
  const w = ui.width;
  const rows = compact ? 2 : 1;
  const h = rows === 2 ? 30 : 20;
  ui.rect('rgba(5,5,14,0.82)', 0, 0, w, h);
  ui.rect(rgba(theme.accent, 0.8), 0, h, w, 1);
  ui.rect('rgba(0,0,0,0.5)', 0, h + 1, w, 1);

  // Sector badge.
  const sector = map.id === 'random' ? '??' : String(mapIndex(map) + 1).padStart(2, '0');
  ui.panel(3, 3, 17, 13, { fill: rgba(theme.accent, 0.25), border: theme.accent, cut: 2 });
  ui.text(sector, 6, 6, UI.white);
  ui.small(compact && w < 230 ? `LEVEL ${sim.tier}` : `L${sim.tier} ${tierName(sim.tier)}`, 23, 4, theme.accent);
  ui.small(themeName(map, theme), 23, 11, UI.dim);

  // Clock on the right.
  const remaining = sim.remainingSeconds;
  const urgent = remaining < 20 && !session.done;
  const clockColor = urgent ? (Math.floor(ui.time * 4) % 2 ? UI.red : UI.white) : UI.white;
  ui.text(clock(remaining), w - 4, 6, clockColor, { align: 'right', scale: 1 });
  if (!compact) ui.small('TIME', w - 36, 7, UI.faint, { align: 'right' });

  if (compact) {
    drawCompactStatus(ui, session, hud, w);
  } else {
    drawWideStatus(ui, session, hud, w);
  }
  if (sim.lockdown && !session.done) {
    const label = 'LOCKDOWN';
    const lw = ui.measure(label) + 8;
    const lx = Math.round(w / 2 - lw / 2);
    if (Math.floor(ui.time * 3) % 2) ui.panel(lx, h + 4, lw, 11, { fill: UI.red, border: UI.white, cut: 2 });
    ui.text(label, lx + 4, h + 6, UI.white);
  }
  return h;
}

function drawData(ui, sim, hud, x, y) {
  const quota = sim.level.quota;
  const flash = hud.dataFlash;
  for (let i = 0; i < Math.max(quota, sim.data); i++) {
    const got = i < sim.data;
    const color = got ? (i >= quota ? UI.green : UI.amber) : 'rgba(255,194,61,0.22)';
    drawIcon(ui.ctx, 'data', x + i * 7, y + (got && flash > 0 && i === sim.data - 1 ? -Math.round(flash * 3) : 0), color);
  }
  return Math.max(quota, sim.data) * 7;
}

function drawHearts(ui, sim, x, y) {
  for (let i = 0; i < 3; i++) {
    const alive = i < sim.integrity;
    const blink = !alive && sim.damageCooldown > 0 && Math.floor(ui.time * 10) % 2;
    drawIcon(ui.ctx, 'heart', x + i * 8, y, alive ? UI.red : blink ? UI.white : 'rgba(255,59,92,0.2)');
  }
  return 24;
}

function drawTrace(ui, sim, hud, x, y, width) {
  const tracePct = hud.trace;
  const traceColor = tracePct > 0.75 ? UI.red : tracePct > 0.45 ? UI.orange : UI.cyan;
  ui.bar(x, y, width, 4, tracePct, traceColor, {
    marker: sim.level.responseDrones ? sim.level.droneTraceThreshold / TRACE_MAX : null, segments: 4,
  });
  ui.rect(rgba(UI.white, 0.6), x + Math.round((sim.traceFloor / TRACE_MAX) * width), y + 4, 1, 2);
}

function drawDashPulse(ui, sim, hud, x, y) {
  drawIcon(ui.ctx, 'bolt', x, y - 1, hud.dash > 0.04 ? UI.cyan : UI.faint);
  ui.bar(x + 9, y + 1, 16, 4, hud.dash, UI.cyan);
  let used = 28;
  if (sim.level.pulseCharges > 0) {
    drawIcon(ui.ctx, 'pulse', x + used, y - 1, sim.pulseCharges > 0 ? UI.purple : UI.faint);
    for (let i = 0; i < sim.level.pulseCharges; i++) {
      ui.rect(i < sim.pulseCharges ? UI.purple : 'rgba(176,106,255,0.2)', x + used + 9 + i * 4, y + 1, 3, 4);
    }
    used += 10 + sim.level.pulseCharges * 4;
  }
  return used;
}

function drawWideStatus(ui, session, hud, w) {
  const sim = session.sim;
  let x = Math.max(110, Math.round(w / 2 - 150));
  const y = 5;
  x += drawData(ui, sim, hud, x, y) + 2;
  ui.small(`${sim.data}/${sim.level.quota}`, x, y + 1, sim.quotaMet ? UI.green : UI.amber);
  x += 22;
  x += drawHearts(ui, sim, x, y) + 4;
  ui.small('TRACE', x, y + 1, UI.faint);
  drawTrace(ui, sim, hud, x + 22, y + 1, 64);
  x += 22 + 64 + 6;
  drawDashPulse(ui, sim, hud, x, y);
}

function drawCompactStatus(ui, session, hud, w) {
  const sim = session.sim;
  const y = 19;
  let x = 4;
  x += drawData(ui, sim, hud, x, y) + 2;
  ui.small(`${sim.data}/${sim.level.quota}`, x, y + 1, sim.quotaMet ? UI.green : UI.amber);
  x += 20;
  x += drawHearts(ui, sim, x, y) + 3;
  const pulseWidth = sim.level.pulseCharges > 0 ? 10 + sim.level.pulseCharges * 4 : 0;
  const traceWidth = Math.max(18, w - x - 4 - 30 - pulseWidth);
  drawTrace(ui, sim, hud, x, y + 1, traceWidth);
  drawDashPulse(ui, sim, hud, x + traceWidth + 4, y);
}

function mapIndex(map) {
  return ['skyline', 'neon', 'greenhouse', 'cryo', 'foundry', 'core'].indexOf(map.id);
}

function themeName(map, theme) {
  return map.id === 'random' ? `RANDOM ${theme.name}` : theme.name;
}

// ------------------------------------------------------------- minimap
export class Minimap {
  constructor(sim, theme) {
    this.sim = sim;
    this.theme = theme;
    this.base = renderMinimap(sim.level, theme, 1);
    [this.fog, this.fogCtx] = makeCanvas(sim.width, sim.height);
  }

  draw(ui, x, y, maxW, maxH) {
    const sim = this.sim;
    const cell = Math.max(1, Math.min(3, Math.floor(Math.min(maxW / sim.width, maxH / sim.height))));
    const w = sim.width * cell;
    const h = sim.height * cell;
    ui.panel(x - 3, y - 3, w + 6, h + 6, { fill: 'rgba(4,4,12,0.8)', border: UI.line, cut: 2 });
    const ctx = ui.ctx;
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.base, x, y, w, h);
    ctx.globalAlpha = 1;
    const f = this.fogCtx;
    f.clearRect(0, 0, sim.width, sim.height);
    f.fillStyle = 'rgba(4,4,12,0.62)';
    for (let i = 0; i < sim.explored.length; i++) {
      if (!sim.explored[i]) f.fillRect(i % sim.width, Math.floor(i / sim.width), 1, 1);
    }
    ctx.drawImage(this.fog, x, y, w, h);
    const dot = (px, py, color, size = Math.max(2, cell)) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(x + (px / 32) * cell - size / 2), Math.round(y + (py / 32) * cell - size / 2), size, size);
    };
    for (const t of sim.level.terminals) if (!t.completed) dot(t.position[0], t.position[1], UI.amber);
    dot(sim.level.extraction[0], sim.level.extraction[1], sim.quotaMet ? UI.green : '#3a5a4a', Math.max(3, cell + 1));
    for (const c of sim.level.cameras) dot(c.position[0], c.position[1], c.disabledFor > 0 ? UI.purple : '#fff0b0');
    for (const g of sim.level.guards) dot(g.position[0], g.position[1], g.mode === 4 ? UI.red : UI.orange);
    for (const d of sim.drones) dot(d.position[0], d.position[1], UI.red);
    if (Math.floor(ui.time * 4) % 2 === 0) dot(sim.player[0], sim.player[1], UI.white, Math.max(3, cell + 1));
    else dot(sim.player[0], sim.player[1], UI.cyan, Math.max(3, cell + 1));
    return { w: w + 6, h: h + 6 };
  }
}

// ---------------------------------------------------------- AI brain
const MOVE_GRID = [8, 1, 2, 7, 0, 3, 6, 5, 4];
const MOVE_ARROWS = ['↖', '↑', '↗', '←', '·', '→', '↙', '↓', '↘'];

export function moveProbabilities(probabilities) {
  const moves = new Array(9).fill(0);
  let dash = 0;
  let pulse = 0;
  for (let a = 0; a < 36; a++) {
    moves[a % 9] += probabilities[a];
    if (Math.floor(a / 9) % 2) dash += probabilities[a];
    if (a >= 18) pulse += probabilities[a];
  }
  return { moves, dash, pulse };
}

export function drawBrain(ui, session, hud, x, y, w, { compact = false } = {}) {
  const brain = session.brain;
  const h = compact ? 64 : 176;
  ui.panel(x, y, w, h, { fill: 'rgba(8,4,20,0.84)', border: '#5a3a9a', accent: UI.purple, cut: 3 });
  const pad = 5;
  let cy = y + pad;
  drawIcon(ui.ctx, 'brain', x + pad, cy, UI.purple);
  ui.small('NEURAL NET', x + pad + 10, cy + 1, UI.purple);
  const live = session.controller === 'agent' && !session.done;
  ui.small(live ? `${(brain ? brain.ms : 0).toFixed(1)}MS` : 'IDLE', x + w - pad, cy + 1, live ? UI.green : UI.faint, { align: 'right' });
  cy += 11;
  if (!brain) {
    ui.small('WAITING FOR FIRST DECISION', x + pad, cy + 4, UI.dim);
    return h;
  }
  const { moves, dash, pulse } = moveProbabilities(brain.probabilities);
  const chosen = brain.action % 9;
  const cell = compact ? 9 : 11;
  const gx = x + pad;
  const gy = cy + (compact ? 0 : 7);
  if (!compact) ui.small('INTENT', gx, cy, UI.faint);
  MOVE_GRID.forEach((move, index) => {
    const px = gx + (index % 3) * (cell + 1);
    const py = gy + Math.floor(index / 3) * (cell + 1);
    const p = moves[move];
    ui.rect(rgba(UI.purple, 0.12 + Math.min(1, p * 1.2) * 0.85), px, py, cell, cell);
    if (move === chosen) {
      ui.rect(UI.white, px, py, cell, 1);
      ui.rect(UI.white, px, py + cell - 1, cell, 1);
      ui.rect(UI.white, px, py, 1, cell);
      ui.rect(UI.white, px + cell - 1, py, 1, cell);
    }
    ui.text(MOVE_ARROWS[index], px + Math.floor((cell - 5) / 2), py + Math.floor((cell - 7) / 2), p > 0.3 ? UI.white : 'rgba(255,255,255,0.45)');
  });
  const bx = gx + cell * 3 + 8;
  const barW = w - (bx - x) - pad;
  const chosenDash = Math.floor(brain.action / 9) % 2 === 1;
  const chosenPulse = brain.action >= 18;
  ui.small('DASH', bx, gy, chosenDash ? UI.cyan : UI.faint);
  ui.bar(bx, gy + 7, barW, 3, dash, UI.cyan);
  ui.small('PULSE', bx, gy + 13, chosenPulse ? UI.purple : UI.faint);
  ui.bar(bx, gy + 20, barW, 3, pulse, UI.purple);
  ui.small(`#${session.decisions}`, bx, gy + 27, UI.faint);
  cy = gy + cell * 3 + 8;
  if (compact) return h;

  // Critic value over time.
  ui.small('VALUE', x + pad, cy, UI.faint);
  ui.small(brain.value.toFixed(1), x + w - pad, cy, UI.text, { align: 'right' });
  cy += 7;
  const vw = w - pad * 2;
  const vh = 16;
  ui.rect('rgba(255,255,255,0.05)', x + pad, cy, vw, vh);
  const values = hud.values;
  if (values.length > 1) {
    let min = Math.min(...values);
    let max = Math.max(...values);
    if (max - min < 1) {
      max += 0.5;
      min -= 0.5;
    }
    for (let i = 0; i < values.length; i++) {
      const vx = x + pad + Math.round((i / 79) * (vw - 1));
      const vy = cy + vh - 1 - Math.round(((values[i] - min) / (max - min)) * (vh - 1));
      ui.rect(i === values.length - 1 ? UI.white : UI.green, vx, vy, 1, i === values.length - 1 ? 2 : 1);
    }
  }
  cy += vh + 5;
  // GRU memory, 384 units as a 24x16 heatmap.
  ui.small('MEMORY  GRU 384', x + pad, cy, UI.faint);
  cy += 7;
  const hidden = brain.hidden;
  const cols = 24;
  const size = Math.max(2, Math.floor((w - pad * 2) / cols));
  for (let i = 0; i < hidden.length; i++) {
    const v = hidden[i];
    const a = Math.min(1, Math.abs(v));
    ui.rect(v >= 0 ? rgba(UI.pink, 0.15 + a * 0.85) : rgba(UI.cyan, 0.15 + a * 0.85), x + pad + (i % cols) * size, cy + Math.floor(i / cols) * size, size - (size > 2 ? 1 : 0), size - (size > 2 ? 1 : 0));
  }
  return h;
}
