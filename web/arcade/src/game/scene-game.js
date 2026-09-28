// The mission screen for both watching the policy and playing.

import { TIERS } from '../core/config.js';
import { THEMES, UI, rgba } from '../engine/palette.js';
import { moveFromVector } from '../engine/input.js';
import { MAPS, randomMap, tierName } from './maps.js';
import { Session } from './session.js';
import { HudState, Minimap, clock, drawBrain, drawTopBar } from './hud.js';
import { drawIcon } from './ui.js';
import { mapKey } from './scene-select.js';

const SPEEDS = [1, 2, 4];
const SITE = 'https://ghostline-rho.vercel.app';

function grade(result) {
  if (!result.success) return 'F';
  if (result.detections === 0 && result.damage === 0) return 'S';
  if (result.damage === 0) return 'A';
  if (result.integrity >= 2) return 'B';
  return 'C';
}

export class GameScene {
  constructor(app) {
    this.app = app;
    this.keyboardNavigation = false;
    this.spaceActivates = false;
    this.speedIndex = 0;
    this.stick = null;
  }

  enter({ map, mode }) {
    this.map = map;
    this.mode = mode;
    this.theme = THEMES[map.theme];
    this.start();
  }

  start() {
    const app = this.app;
    const map = this.map;
    this.session = new Session({
      seed: map.seed, tier: map.tier, controller: this.mode === 'watch' ? 'agent' : 'human', agent: app.agent, mapId: map.id,
    });
    this.session.speed = this.mode === 'watch' ? SPEEDS[this.speedIndex] : 1;
    app.world.setSim(this.session.sim, this.theme);
    this.session.onEvents((events) => this.onEvents(events));
    this.hud = new HudState();
    this.minimap = new Minimap(this.session.sim, this.theme);
    this.time = 0;
    this.paused = false;
    this.debrief = null;
    this.doneTime = 0;
    this.banner = { kind: 'intro', age: 0 };
    this.stepTimer = 0;
    this.shareNote = '';
    this.stick = null;
    this.keyboardNavigation = false;
    this.spaceActivates = false;
    app.audio.playMusic(this.theme.music);
    app.announce(`${this.theme.name}. Level ${map.tier}. ${this.mode === 'watch' ? 'The neural network is playing.' : 'You are playing.'}`);
  }

  exit() {
    this.app.audio.setIntensity(0);
  }

  onHidden() {
    if (this.mode === 'play' && this.session.controller === 'human' && !this.session.done) this.paused = true;
  }

  onEvents(events) {
    const audio = this.app.audio;
    this.app.world.ingest(events);
    for (const event of events) {
      if (event.kind === 'dash_noise') audio.play('dash');
      else if (event.kind === 'hack_tick') audio.play('hack_tick', event.value);
      else if (event.kind === 'quota_met') {
        audio.play('quota_met');
        this.banner = { kind: 'quota', age: 0 };
        this.app.announce('Quota met. Reach the extraction relay.');
      } else if (event.kind === 'detected') {
        audio.play('detected');
        this.app.announce('Detected.');
      } else if (event.kind === 'drone_warning') {
        audio.play('drone_warning');
        this.banner = { kind: 'drone', age: 0 };
      } else if (['pulse', 'hack_complete', 'damage', 'guard_clear', 'drone_deployed', 'lockdown', 'extracted', 'failure'].includes(event.kind)) {
        audio.play(event.kind);
      }
    }
  }

  humanAction() {
    const input = this.app.input;
    let move = input.movement();
    let dash = input.isHeld('ShiftLeft', 'ShiftRight', 'KeyK');
    let pulse = input.isHeld('Space', 'KeyL');
    if (this.touch) {
      if (this.touch.move) move = move || this.touch.move;
      dash = dash || this.touch.dash;
      pulse = pulse || this.touch.pulse;
    }
    return { move, dash, pulse };
  }

  toggleController() {
    const session = this.session;
    if (session.done) return;
    if (session.controller === 'agent') session.setController('human');
    else if (this.app.agent.state === 'ready') session.setController('agent');
    this.app.audio.play('takeover');
    this.app.world.text(session.controller === 'agent' ? 'AI TAKES OVER' : 'YOU HAVE CONTROL', session.sim.player[0], session.sim.player[1] - 50, session.controller === 'agent' ? UI.pink : UI.cyan, 1.6);
  }

  switchMap(delta) {
    const list = MAPS;
    const index = list.findIndex((m) => m.id === this.map.id);
    const next = list[((index < 0 ? 0 : index) + delta + list.length) % list.length];
    this.map = next;
    this.theme = THEMES[next.theme];
    this.app.audio.play('ui_move');
    this.start();
  }

  update(dt) {
    const app = this.app;
    const input = app.input;
    const session = this.session;
    this.time += dt;
    if (this.banner) {
      this.banner.age += dt;
      if (this.banner.age > 2.6) this.banner = null;
    }
    if (!this.debrief) {
      if (input.consume('Escape', 'KeyP')) {
        this.paused = !this.paused;
        app.audio.play(this.paused ? 'ui_back' : 'ui_select');
      }
      if (!this.paused) {
        if (input.consume('KeyR')) this.start();
        if (input.consume('KeyV')) app.store.set('vision', !app.store.settings.vision);
        if (input.consume('KeyB')) app.store.set('brain', !app.store.settings.brain);
        if (input.consume('KeyT')) this.toggleController();
        if (input.consume('KeyM')) {
          app.store.set('sound', !app.store.settings.sound);
          app.applySettings();
        }
        if (this.mode === 'watch' && session.controller === 'agent') {
          if (input.consume('KeyN', 'BracketRight', 'PageDown')) this.switchMap(1);
          if (input.consume('BracketLeft', 'PageUp')) this.switchMap(-1);
          if (input.consume('Digit1')) this.setSpeed(0);
          if (input.consume('Digit2')) this.setSpeed(1);
          if (input.consume('Digit3')) this.setSpeed(2);
        }
      }
    }
    if (input.consume('KeyF')) toggleFullscreen();
    session.paused = this.paused || Boolean(this.debrief);
    // Hit-stop: a few frames of freeze sell an impact (presentation only).
    const world = app.world;
    if (world.hitStop > 0 && !app.world.reducedMotion) {
      world.hitStop -= dt;
    } else {
      session.update(dt, this.humanAction());
    }
    this.hud.update(dt, session);
    const sim = session.sim;
    // Footsteps.
    const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
    if (!session.paused && speed > 30 && !session.done) {
      this.stepTimer -= dt * session.speed;
      if (this.stepTimer <= 0) {
        this.stepTimer = speed > 170 ? 0.17 : 0.28;
        app.audio.play('step', speed > 170 ? 1 : 0);
      }
    }
    let intensity = Math.min(1, sim.trace / 60);
    if (sim.level.guards.some((g) => g.mode === 4)) intensity += 0.8;
    if (sim.lockdown) intensity += 0.6;
    app.audio.setIntensity(session.done ? 0 : intensity);
    if (session.done && !this.debrief) {
      this.doneTime += dt;
      if (this.doneTime > 1.4) this.openDebrief();
    }
    app.world.update(session.paused ? dt * 0.25 : dt * Math.min(session.speed, 2), app.screen.width, app.screen.height);
  }

  setSpeed(index) {
    this.speedIndex = index;
    this.session.speed = SPEEDS[index];
  }

  openDebrief() {
    const result = this.session.result;
    const app = this.app;
    let improved = false;
    if (result.controller === 'human') improved = app.store.recordHuman(mapKey(this.map), result);
    app.embed.publishRunComplete(result);
    this.debrief = { age: 0, result, grade: grade(result), improved };
    this.keyboardNavigation = true;
    this.spaceActivates = true;
    app.ui.focusId = null;
    app.announce(result.success ? `Mission complete in ${result.durationSeconds.toFixed(1)} seconds.` : 'Mission failed.');
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    const settings = this.app.store.settings;
    const session = this.session;
    const showVision = settings.vision && session.controller === 'agent' && !session.done && session.lastObservation;
    this.app.world.draw(ctx, width, height, { observation: showVision ? session.lastObservation : null });
    if (this.paused || this.debrief) {
      const amount = this.debrief ? Math.min(0.72, this.debrief.age * 1.4) : 0.6;
      ctx.fillStyle = `rgba(4,3,12,${amount})`;
      ctx.fillRect(0, 0, width, height);
    }
  }

  drawUi(ui, dt) {
    const w = ui.width;
    const h = ui.height;
    const session = this.session;
    const settings = this.app.store.settings;
    const compact = w < 330;
    const portrait = h > w * 1.1;
    const barH = drawTopBar(ui, session, this.map, this.theme, this.hud, { compact });
    this.barHeight = barH;
    if (this.debrief) {
      this.drawDebrief(ui, dt);
      return;
    }
    const watching = session.controller === 'agent';
    // Controller badge.
    const badge = watching ? 'AI PLAYING' : session.runMode === 'hybrid' ? 'YOU (TAKEOVER)' : 'YOU';
    const badgeColor = watching ? UI.pink : UI.cyan;
    const bw = ui.measure(badge) + 18;
    ui.panel(4, barH + 5, bw, 13, { fill: rgba(badgeColor, 0.18), border: badgeColor, cut: 2 });
    if (!watching || Math.floor(this.time * 2) % 2 === 0) ui.rect(badgeColor, 8, barH + 10, 3, 3);
    ui.text(badge, 14, barH + 8, UI.white);
    if (watching && session.speed > 1) ui.small(`${session.speed}X`, bw + 8, barH + 9, UI.pink);

    // Minimap.
    const miniMaxW = portrait ? 90 : Math.min(150, w * 0.24);
    const brainW = portrait ? w - 8 : 112;
    const showBrain = watching && settings.brain && this.app.agent.state === 'ready';
    const minimapX = showBrain && !portrait ? w - brainW - 4 - Math.round(miniMaxW) - 12 : w - Math.round(miniMaxW) - 7;
    if (!portrait || !showBrain) this.minimap.draw(ui, Math.max(4, minimapX), barH + 8, miniMaxW, portrait ? 60 : 70);

    // Neural panel.
    const controlsH = (this.mode === 'watch' || watching) && w < 360 ? 46 : 26;
    if (showBrain) {
      if (portrait) drawBrain(ui, session, this.hud, 4, h - controlsH - 70, brainW, { compact: true });
      else drawBrain(ui, session, this.hud, w - brainW - 4, barH + 5, brainW, { compact: h < 300 });
    }

    // Context hint.
    const hint = session.sim.contextHint;
    if (hint && !session.done && this.mode === 'play') {
      const hw = ui.fonts.small.measure(hint) + 12;
      const hy = h - (this.touchLayout(ui) ? 96 : controlsH + 16);
      ui.panel(Math.round(w / 2 - hw / 2), hy, hw, 11, { fill: 'rgba(6,6,16,0.8)', border: UI.line, cut: 2 });
      ui.small(hint, w / 2, hy + 3, UI.text, { align: 'center' });
    }

    // Waiting for the network.
    const agent = this.app.agent;
    if (watching && agent.state !== 'ready') {
      const label = agent.state === 'failed' ? 'NEURAL NET UNAVAILABLE · PRESS T TO PLAY' : `LOADING NEURAL NET ${Math.round(agent.progress * 100)}%`;
      const lw = Math.max(150, ui.measure(label) + 20);
      ui.panel(w / 2 - lw / 2, h / 2 - 16, lw, 32, { fill: 'rgba(8,4,20,0.92)', border: UI.purple, cut: 3 });
      ui.text(label, w / 2, h / 2 - 9, UI.white, { align: 'center' });
      ui.bar(w / 2 - lw / 2 + 10, h / 2 + 5, lw - 20, 4, agent.progress, UI.pink);
      const megabytes = ((globalThis.GHOSTLINE_RELEASE && globalThis.GHOSTLINE_RELEASE.weightsBytes) || 0) / 1048576;
      ui.small(`${(agent.parameters / 1e6).toFixed(2)}M PARAMETERS · ${megabytes.toFixed(1)} MB`, w / 2, h / 2 + 11, UI.dim, { align: 'center' });
    }

    this.drawBanner(ui);
    if (this.mode === 'watch' || watching) this.drawWatchControls(ui, controlsH);
    else this.drawPlayControls(ui, controlsH);
    if (this.paused) this.drawPause(ui);
  }

  touchLayout(ui) {
    return this.app.input.touchMode;
  }

  drawBanner(ui) {
    const banner = this.banner;
    if (!banner) return;
    const w = ui.width;
    const h = ui.height;
    const t = banner.age;
    const enter = Math.min(1, t / 0.25);
    const leave = t > 2.2 ? Math.min(1, (t - 2.2) / 0.3) : 0;
    const offset = Math.round(((1 - enter) ** 2) * -w + leave * leave * w);
    const cy = Math.round(h * 0.34);
    const map = this.map;
    const spec = TIERS[map.tier];
    let title;
    let sub;
    let color;
    if (banner.kind === 'intro') {
      title = map.id === 'random' ? 'RANDOM FACILITY' : this.theme.name;
      sub = `LEVEL ${map.tier} ${tierName(map.tier)} · STEAL ${spec.quota} DATA · ESCAPE`;
      color = this.theme.accent;
    } else if (banner.kind === 'quota') {
      title = 'QUOTA MET';
      sub = 'EXTRACTION RELAY ONLINE · GET OUT';
      color = UI.green;
    } else {
      title = 'DRONE INBOUND';
      sub = 'TRACE CRITICAL · RESPONSE DRONE LAUNCHING';
      color = UI.orange;
    }
    const ctx = ui.ctx;
    ctx.fillStyle = 'rgba(4,3,12,0.8)';
    ctx.fillRect(offset, cy - 4, w, 34);
    ctx.fillStyle = color;
    ctx.fillRect(offset, cy - 4, w, 1);
    ctx.fillRect(offset, cy + 29, w, 1);
    for (let x = 0; x < w; x += 8) ctx.fillRect(offset + x + Math.floor(t * 30) % 8, cy - 7, 4, 2);
    const scale = w > 300 ? 2 : 1;
    ui.text(title, w / 2 + offset, cy, UI.white, { align: 'center', scale, shadow: color });
    ui.small(sub, w / 2 + offset, cy + (scale === 2 ? 19 : 12), color, { align: 'center' });
  }

  drawWatchControls(ui, controlsH) {
    const w = ui.width;
    const h = ui.height;
    ui.rect('rgba(5,5,14,0.85)', 0, h - controlsH, w, controlsH);
    ui.rect(rgba(UI.pink, 0.6), 0, h - controlsH, w, 1);
    const session = this.session;
    const settings = this.app.store.settings;
    if (w < 360) {
      this.drawWatchControlsNarrow(ui, controlsH);
      return;
    }
    const narrow = w < 600;
    const y = h - controlsH + 3;
    const bh = controlsH - 6;
    let x = 4;
    const button = (id, label, icon, options = {}) => {
      const width = narrow ? (label && options.keepLabel ? ui.measure(label) + 20 : 24) : (label ? ui.measure(label) + (icon ? 20 : 12) : 24);
      const clicked = ui.button(id, x, y, width, bh, narrow && !options.keepLabel ? '' : label, { icon, style: 'chip', ...options });
      x += width + 3;
      return clicked;
    };
    if (session.controller === 'agent') {
      if (button('map-prev', '', 'left', { color: UI.pink })) this.switchMap(-1);
      const name = this.map.id === 'random' ? 'RANDOM' : this.theme.name;
      const nameW = narrow ? 0 : ui.measure(name) + 12;
      if (!narrow) {
        ui.text(name, x + nameW / 2, y + bh / 2 - 3, this.theme.accent, { align: 'center' });
        x += nameW;
      }
      if (button('map-next', '', 'right', { color: UI.pink })) this.switchMap(1);
      if (button('speed', `${session.speed}X`, 'fast', { color: UI.pink, keepLabel: true })) this.setSpeed((this.speedIndex + 1) % SPEEDS.length);
    }
    if (button('vision', 'AI VISION', 'eye', { color: settings.vision ? UI.cyan : UI.dim })) this.app.store.set('vision', !settings.vision);
    if (session.controller === 'agent' && button('brain', 'BRAIN', 'brain', { color: settings.brain ? UI.purple : UI.dim })) this.app.store.set('brain', !settings.brain);
    const right = w - 4;
    const pauseW = 24;
    if (ui.button('pause', right - pauseW, y, pauseW, bh, '', { icon: 'pause', style: 'chip', color: UI.dim })) this.paused = true;
    const takeLabel = session.controller === 'agent' ? 'TAKE CONTROL' : 'AI TAKEOVER';
    const takeW = ui.measure(takeLabel) + 22;
    if (!session.done && ui.button('take', right - pauseW - takeW - 3, y, takeW, bh, takeLabel, {
      icon: session.controller === 'agent' ? 'hand' : 'robot', style: 'primary', color: session.controller === 'agent' ? UI.cyan : UI.pink,
    })) this.toggleController();
    if (session.controller === 'human') this.handleTouch(ui, controlsH);
  }

  // Phones: map switching on the first row, actions on the second.
  drawWatchControlsNarrow(ui, controlsH) {
    const w = ui.width;
    const h = ui.height;
    const session = this.session;
    const settings = this.app.store.settings;
    const row1 = h - controlsH + 3;
    const row2 = row1 + 21;
    const bh = 18;
    if (session.controller === 'agent') {
      if (ui.button('map-prev', 4, row1, 22, bh, '', { icon: 'left', style: 'chip', color: UI.pink })) this.switchMap(-1);
      const name = this.map.id === 'random' ? 'RANDOM' : this.theme.name;
      ui.text(name, (30 + w - 58) / 2, row1 + 6, this.theme.accent, { align: 'center' });
      if (ui.button('map-next', w - 58, row1, 22, bh, '', { icon: 'right', style: 'chip', color: UI.pink })) this.switchMap(1);
      if (ui.button('speed', w - 33, row1, 29, bh, `${session.speed}X`, { style: 'chip', color: UI.pink })) this.setSpeed((this.speedIndex + 1) % SPEEDS.length);
    } else {
      ui.text('YOU ARE DRIVING', w / 2, row1 + 6, UI.cyan, { align: 'center' });
    }
    let x = 4;
    if (ui.button('vision', x, row2, 24, bh, '', { icon: 'eye', style: settings.vision ? 'primary' : 'chip', color: UI.cyan })) this.app.store.set('vision', !settings.vision);
    x += 27;
    if (session.controller === 'agent') {
      if (ui.button('brain', x, row2, 24, bh, '', { icon: 'brain', style: settings.brain ? 'primary' : 'chip', color: UI.purple })) this.app.store.set('brain', !settings.brain);
      x += 27;
    }
    if (ui.button('pause', w - 28, row2, 24, bh, '', { icon: 'pause', style: 'chip', color: UI.dim })) this.paused = true;
    const takeLabel = session.controller === 'agent' ? 'TAKE CONTROL' : 'AI TAKEOVER';
    if (!session.done && ui.button('take', x, row2, w - x - 31, bh, takeLabel, {
      icon: session.controller === 'agent' ? 'hand' : 'robot', style: 'primary', color: session.controller === 'agent' ? UI.cyan : UI.pink,
    })) this.toggleController();
    if (session.controller === 'human') this.handleTouch(ui, controlsH);
  }

  drawPlayControls(ui, controlsH) {
    const w = ui.width;
    const h = ui.height;
    const touch = this.touchLayout(ui);
    if (!touch) {
      ui.rect('rgba(5,5,14,0.7)', 0, h - 14, w, 14);
      ui.small('WASD/ARROWS MOVE · SHIFT DASH · SPACE PULSE · T AI TAKEOVER · R RESTART · ESC PAUSE', 5, h - 10, UI.dim);
      if (ui.button('pause', w - 26, h - 40, 22, 20, '', { icon: 'pause', style: 'chip', color: UI.dim })) this.paused = true;
      if (!this.session.done && this.app.agent.state === 'ready' && ui.button('take', w - 112, h - 40, 82, 20, 'AI TAKEOVER', { icon: 'robot', style: 'chip', color: UI.pink })) this.toggleController();
      this.touch = null;
      return;
    }
    const top = this.barHeight + 22;
    if (ui.button('pause', 4, top, 22, 18, '', { icon: 'pause', style: 'chip', color: UI.dim })) this.paused = true;
    if (!this.session.done && this.app.agent.state === 'ready' && ui.button('take', 30, top, 64, 18, 'AI', { icon: 'robot', style: 'chip', color: UI.pink })) this.toggleController();
    this.handleTouch(ui, 0);
  }

  // Floating stick on the left, dash and pulse on the right.
  handleTouch(ui, bottomReserve) {
    const input = this.app.input;
    const w = ui.width;
    const h = ui.height;
    const s = ui.s;
    const dash = { x: w - 34, y: h - bottomReserve - 40, r: 20 };
    const pulse = { x: w - 80, y: h - bottomReserve - 28, r: 15 };
    const state = { move: 0, dash: false, pulse: false };
    let stickPointer = null;
    for (const pointer of input.pointers.values()) {
      const sx = pointer.startX / s;
      const sy = pointer.startY / s;
      const px = pointer.x / s;
      const py = pointer.y / s;
      if (Math.hypot(sx - dash.x, sy - dash.y) < dash.r + 6) state.dash = true;
      else if (Math.hypot(sx - pulse.x, sy - pulse.y) < pulse.r + 6) state.pulse = true;
      else if (sx < w * 0.55 && sy > 34 && sy < h - bottomReserve) {
        stickPointer = { sx, sy, px, py };
      }
    }
    if (stickPointer) {
      const dx = stickPointer.px - stickPointer.sx;
      const dy = stickPointer.py - stickPointer.sy;
      state.move = moveFromVector(dx, dy, 6);
    }
    this.touch = state;
    if (!input.touchMode) return;
    const ctx = ui.ctx;
    // Stick.
    const base = stickPointer ? { x: stickPointer.sx, y: stickPointer.sy } : { x: 46, y: h - bottomReserve - 46 };
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    circle(ctx, base.x, base.y, 24);
    ctx.fillStyle = rgba(UI.cyan, 0.35);
    ring(ctx, base.x, base.y, 24);
    let kx = base.x;
    let ky = base.y;
    if (stickPointer) {
      const dx = stickPointer.px - base.x;
      const dy = stickPointer.py - base.y;
      const d = Math.hypot(dx, dy);
      const limit = Math.min(d, 18);
      kx = base.x + (d ? (dx / d) * limit : 0);
      ky = base.y + (d ? (dy / d) * limit : 0);
    }
    ctx.fillStyle = rgba(UI.cyan, stickPointer ? 0.8 : 0.4);
    circle(ctx, kx, ky, 9);
    // Buttons.
    ctx.fillStyle = state.dash ? rgba(UI.cyan, 0.7) : 'rgba(10,20,40,0.6)';
    circle(ctx, dash.x, dash.y, dash.r);
    ctx.fillStyle = UI.cyan;
    ring(ctx, dash.x, dash.y, dash.r);
    drawIcon(ctx, 'bolt', dash.x - 7, dash.y - 9, UI.white, 2);
    ui.small('DASH', dash.x, dash.y + 7, UI.white, { align: 'center' });
    const pulseReady = this.session.sim.pulseCharges > 0;
    ctx.fillStyle = state.pulse ? rgba(UI.purple, 0.7) : 'rgba(20,10,40,0.6)';
    circle(ctx, pulse.x, pulse.y, pulse.r);
    ctx.fillStyle = pulseReady ? UI.purple : UI.faint;
    ring(ctx, pulse.x, pulse.y, pulse.r);
    drawIcon(ctx, 'pulse', pulse.x - 3, pulse.y - 6, pulseReady ? UI.white : UI.faint);
    ui.small(String(this.session.sim.pulseCharges), pulse.x, pulse.y + 4, UI.white, { align: 'center' });
  }

  drawPause(ui) {
    const w = ui.width;
    const h = ui.height;
    const pw = Math.min(200, w - 20);
    const ph = 174;
    const x = Math.round(w / 2 - pw / 2);
    const y = Math.round(h / 2 - ph / 2);
    this.keyboardNavigation = true;
    this.spaceActivates = true;
    ui.panel(x, y, pw, ph, { fill: 'rgba(8,6,20,0.95)', border: UI.cyan, accent: UI.white, cut: 4 });
    ui.text('PAUSED', w / 2, y + 9, UI.white, { align: 'center', scale: 2 });
    const settings = this.app.store.settings;
    let by = y + 32;
    const bw = pw - 24;
    const item = (id, label, icon, color = UI.cyan, style = 'ghost') => {
      const clicked = ui.button(id, x + 12, by, bw, 17, label, { icon, color, style });
      by += 21;
      return clicked;
    };
    if (!ui.focusId) ui.focus('resume');
    if (item('resume', 'RESUME', 'play', UI.cyan, 'primary')) this.resume();
    if (item('restart', 'RESTART', 'restart')) {
      this.resume();
      this.start();
    }
    if (item('sound', settings.sound ? 'SOUND ON' : 'SOUND OFF', settings.sound ? 'sound' : 'mute', UI.dim)) {
      this.app.store.set('sound', !settings.sound);
      this.app.applySettings();
    }
    if (item('crt', settings.crt ? 'CRT SCANLINES ON' : 'CRT SCANLINES OFF', 'full', UI.dim)) {
      this.app.store.set('crt', !settings.crt);
      this.app.applySettings();
    }
    if (fullscreenAvailable() && item('fullscreen', document.fullscreenElement ? 'EXIT FULLSCREEN' : 'FULLSCREEN', 'full', UI.dim)) toggleFullscreen();
    if (item('quit', 'QUIT TO MENU', 'back', UI.red)) {
      this.resume();
      this.app.go('title');
    }
  }

  resume() {
    this.paused = false;
    this.keyboardNavigation = false;
    this.spaceActivates = false;
  }

  drawDebrief(ui, dt) {
    const debrief = this.debrief;
    debrief.age += dt;
    const result = debrief.result;
    const w = ui.width;
    const h = ui.height;
    const portrait = h > w * 1.1;
    const pw = Math.min(portrait ? w - 12 : 420, w - 12);
    const ph = Math.min(portrait ? h - 50 : 226, h - 34);
    const rise = Math.round((1 - Math.min(1, debrief.age / 0.35)) ** 3 * 60);
    const x = Math.round(w / 2 - pw / 2);
    const y = Math.round(h / 2 - ph / 2 + 12 + rise);
    const success = result.success;
    const accent = success ? UI.green : UI.red;
    ui.panel(x, y, pw, ph, { fill: 'rgba(6,5,16,0.96)', border: accent, accent: UI.white, cut: 5 });
    const who = result.controller === 'agent' ? 'THE NEURAL NET' : result.controller === 'hybrid' ? 'HUMAN + AI' : 'YOU';
    ui.small(`${who} · ${this.map.id === 'random' ? 'RANDOM' : this.theme.name} · L${result.tier}`, x + 10, y + 8, UI.dim);
    const title = success ? 'MISSION COMPLETE' : 'MISSION FAILED';
    ui.text(title, x + 10, y + 17, accent, { scale: pw > 260 ? 2 : 1, shadow: UI.shadow });
    if (!success) ui.small(result.failReason === 'contract_expired' ? 'THE CONTRACT CLOCK RAN OUT' : 'INTEGRITY LOST', x + 10, y + 36, UI.text);

    // Grade stamp.
    const g = debrief.grade;
    const stampAge = Math.max(0, debrief.age - 0.6);
    const stampScale = stampAge <= 0 ? 0 : stampAge < 0.15 ? 5 : 4;
    if (stampScale) {
      const gx = x + pw - 38;
      const gy = y + 10;
      const color = { S: UI.pink, A: UI.green, B: UI.cyan, C: UI.amber, F: UI.red }[g];
      ui.panel(gx - 4, gy - 3, 34, 36, { fill: rgba(color, 0.18), border: color, cut: 3 });
      ui.text(g, gx + 13, gy + 2, color, { align: 'center', scale: stampScale, shadow: UI.shadow });
      ui.small('GRADE', gx + 13, gy + 36, UI.dim, { align: 'center' });
    }

    // Stats with count-up.
    const t = Math.min(1, Math.max(0, (debrief.age - 0.25) / 0.9));
    const ease = 1 - (1 - t) ** 3;
    const stats = [
      ['TIME', `${(result.durationSeconds * ease).toFixed(1)}S`, UI.white],
      ['DATA', `${Math.round(result.data * ease)}/${result.quota}`, UI.amber],
      ['DETECTIONS', String(Math.round(result.detections * ease)), result.detections ? UI.orange : UI.green],
      ['DAMAGE', String(Math.round(result.damage * ease)), result.damage ? UI.red : UI.green],
      ['MAX TRACE', `${Math.round(result.maxTrace * ease)}%`, result.maxTrace > 80 ? UI.red : UI.cyan],
      ['PULSES', String(result.pulseUses), UI.purple],
      ['SCORE', String(Math.round(result.score * ease)), UI.pink],
    ];
    const colW = portrait ? pw - 20 : Math.floor(pw * 0.42);
    let sy = y + 48;
    for (const [label, value, color] of stats) {
      ui.small(label, x + 10, sy + 1, UI.dim);
      ui.text(value, x + 10 + colW - 6, sy, color, { align: 'right' });
      ui.rect('rgba(255,255,255,0.06)', x + 10, sy + 9, colW - 6, 1);
      sy += 12;
    }
    // Trace over the mission.
    const curve = this.session.traceCurve;
    const chartW = colW - 6;
    const chartH = 22;
    ui.small('TRACE OVER TIME', x + 10, sy + 2, UI.faint);
    sy += 9;
    ui.rect('rgba(255,255,255,0.05)', x + 10, sy, chartW, chartH);
    const shown = Math.max(1, Math.floor(curve.length * Math.min(1, debrief.age / 1.6)));
    for (let i = 0; i < shown; i++) {
      const value = curve[i] / 100;
      const bx = x + 10 + Math.floor((i / Math.max(1, curve.length - 1)) * (chartW - 1));
      const bh = Math.max(1, Math.round(value * chartH));
      ui.rect(value > 0.75 ? UI.red : value > 0.45 ? UI.orange : UI.cyan, bx, sy + chartH - bh, 1, bh);
    }
    sy += chartH + 4;
    // Route replay.
    const routeX = portrait ? x + 10 : x + 10 + colW + 8;
    const routeY = portrait ? sy + 4 : y + 48;
    const routeW = portrait ? pw - 20 : pw - colW - 28;
    const routeH = portrait ? Math.max(40, ph - (sy - y) - 70) : 110;
    this.drawRoute(ui, routeX, routeY, routeW, routeH, Math.min(1, debrief.age / 1.8));
    // Comparison.
    let cy = routeY + routeH + 6;
    const record = this.map.record;
    let compare;
    if (result.controller === 'agent') compare = [`${result.decisions} DECISIONS AT 10 HZ · SAME RULES AS YOU`, UI.pink];
    else if (record && success) {
      const delta = result.durationSeconds - record.seconds;
      compare = delta < 0 ? [`YOU BEAT THE AI BY ${(-delta).toFixed(1)}S!`, UI.green] : [`AI WAS ${delta.toFixed(1)}S FASTER (${record.seconds.toFixed(1)}S)`, UI.orange];
    } else if (record) compare = [`AI RECORD HERE: ${record.seconds.toFixed(1)}S`, UI.pink];
    else compare = ['A FRESH LAYOUT: NO RECORD YET', UI.dim];
    ui.small(compare[0], routeX, cy, compare[1]);
    if (debrief.improved) ui.small('NEW PERSONAL BEST', routeX, cy + 8, UI.cyan);
    if (this.shareNote) ui.small(this.shareNote, routeX, cy + 16, UI.green);

    // Actions.
    this.keyboardNavigation = true;
    this.spaceActivates = true;
    const actions = [
      ['again', 'REPLAY', 'restart', UI.cyan, 'primary'],
      ['swap', this.mode === 'watch' ? 'PLAY IT' : 'WATCH AI', this.mode === 'watch' ? 'hand' : 'robot', UI.pink, 'ghost'],
      ['next', 'NEXT', 'right', UI.dim, 'ghost'],
      ['share', 'SHARE', 'star', UI.amber, 'ghost'],
      ['menu', 'MENU', 'back', UI.dim, 'ghost'],
    ];
    const gap = 4;
    const aw = Math.floor((pw - 20 - gap * (actions.length - 1)) / actions.length);
    let ax = x + 10;
    const ay = y + ph - 26;
    let chosen = null;
    for (const [id, label, icon, color, style] of actions) {
      if (ui.button(`debrief-${id}`, ax, ay, aw, 18, aw > 56 ? label : '', { icon, color, style })) chosen = id;
      ax += aw + gap;
    }
    if (!ui.focusId) ui.focus('debrief-again');
    if (debrief.age < 0.5) return;
    if (chosen === 'again') this.start();
    else if (chosen === 'swap') {
      this.mode = this.mode === 'watch' ? 'play' : 'watch';
      this.start();
    } else if (chosen === 'next') this.nextMap();
    else if (chosen === 'share') this.share(result);
    else if (chosen === 'menu') this.app.go('title');
  }

  nextMap() {
    if (this.map.id === 'random') {
      this.map = randomMap(this.map.tier);
      this.theme = THEMES[this.map.theme];
      this.start();
      return;
    }
    this.switchMap(1);
  }

  drawRoute(ui, x, y, w, h, progress) {
    const sim = this.session.sim;
    const ctx = ui.ctx;
    const cell = Math.min(w / sim.width, h / sim.height);
    const mw = Math.round(sim.width * cell);
    const mh = Math.round(sim.height * cell);
    const ox = Math.round(x + (w - mw) / 2);
    const oy = Math.round(y + (h - mh) / 2);
    ui.rect('rgba(0,0,0,0.5)', ox - 2, oy - 2, mw + 4, mh + 4);
    ctx.globalAlpha = 0.85;
    ctx.drawImage(this.minimap.base, ox, oy, mw, mh);
    ctx.globalAlpha = 1;
    const path = this.session.path;
    const count = Math.max(1, Math.floor(path.length * progress));
    const to = (p) => [ox + (p[0] / 32) * cell, oy + (p[1] / 32) * cell];
    for (let i = 1; i < count; i++) {
      const [x0, y0] = to(path[i - 1]);
      const [x1, y1] = to(path[i]);
      const t = i / path.length;
      ctx.fillStyle = t < 0.5 ? UI.cyan : UI.pink;
      const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
      for (let k = 0; k <= steps; k++) ctx.fillRect(Math.round(x0 + ((x1 - x0) * k) / steps), Math.round(y0 + ((y1 - y0) * k) / steps), 1, 1);
    }
    const lastTick = this.session.sim.elapsedTicks * progress;
    for (const marker of this.session.markers) {
      if (marker.tick > lastTick) continue;
      const [mx, my] = to([marker.x, marker.y]);
      const color = { detected: UI.red, damage: UI.red, pulse: UI.purple, hack_complete: UI.amber }[marker.kind];
      ctx.fillStyle = color;
      if (marker.kind === 'damage') ctx.fillRect(Math.round(mx) - 2, Math.round(my) - 2, 4, 4);
      else ctx.fillRect(Math.round(mx) - 1, Math.round(my) - 1, 3, 3);
    }
    const [sx, sy] = to(path[0]);
    ctx.fillStyle = UI.white;
    ctx.fillRect(Math.round(sx) - 1, Math.round(sy) - 1, 3, 3);
    ui.small('ROUTE', x, y - 7, UI.faint);
    ui.small('■ DATA', x + 28, y - 7, UI.amber);
    ui.small('■ SEEN', x + 58, y - 7, UI.red);
  }

  async share(result) {
    const who = result.controller === 'agent' ? 'A neural network' : 'I';
    const text = result.success
      ? `${who} cracked ${this.theme.name} (level ${result.tier}) in ${result.durationSeconds.toFixed(1)}s in Ghostline, a pixel-art heist where an RL agent plays by the same rules as you.`
      : `${who} got caught in ${this.theme.name} (level ${result.tier}) in Ghostline. Can you do better than the AI?`;
    const url = this.map.id === 'random' ? `${SITE}/?level=${result.tier}&seed=${result.seed}&mode=play` : `${SITE}/?map=${this.map.id}&mode=play`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Ghostline', text, url });
        this.shareNote = 'SHARED';
      } else {
        await navigator.clipboard.writeText(`${text} ${url}`);
        this.shareNote = 'LINK COPIED TO CLIPBOARD';
      }
    } catch (error) {
      this.shareNote = '';
    }
  }
}

export function fullscreenAvailable() {
  return Boolean(document.documentElement.requestFullscreen);
}

export function toggleFullscreen() {
  try {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (fullscreenAvailable()) document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
  } catch (error) {
    // Fullscreen is optional.
  }
}

function circle(ctx, cx, cy, r) {
  for (let y = -r; y <= r; y++) {
    const half = Math.round(Math.sqrt(r * r - y * y));
    ctx.fillRect(Math.round(cx - half), Math.round(cy + y), half * 2, 1);
  }
}

function ring(ctx, cx, cy, r) {
  let x = r;
  let y = 0;
  let error = 1 - r;
  while (x >= y) {
    for (const [px, py] of [[x, y], [y, x], [-y, x], [-x, y], [-x, -y], [-y, -x], [y, -x], [x, -y]]) ctx.fillRect(Math.round(cx + px), Math.round(cy + py), 1, 1);
    y += 1;
    if (error < 0) error += 2 * y + 1;
    else {
      x -= 1;
      error += 2 * (y - x) + 1;
    }
  }
}
