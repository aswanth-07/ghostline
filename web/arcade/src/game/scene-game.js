// Active mission scene: coordinates deterministic simulation, smooth mouse-peek
// camera, wheel zoom, live AI Ghost Racing, read-only human sensor previews,
// and crisp zero-friction keyboard/touch controls.

import { THEMES } from '../engine/palette.js';
import { createObservation } from '../core/observation.js';
import { Session } from './session.js';
import { MAPS, randomMap } from './maps.js';
import { MissionCues } from './experience.js';

const SPEEDS = [1, 2, 4];

export class GameScene {
  constructor(app) {
    this.app = app;
    this.speedIndex = 0;
    this.previewObs = createObservation();
    this.previewTick = -1;
    this.ghost = null;
    this.ghostLoading = false;
    this.ghostToken = 0;
  }

  enter({ map, mode, tactical = false }) {
    this.map = map;
    this.mode = mode;
    this.tactical = Boolean(tactical);
    this.start();
  }

  start() {
    if (this.session) this.session.dispose();
    this.app.loadToken += 1;
    this.ghostToken += 1;
    this.ghost = null;
    this.ghostLoading = false;
    this.app.input.clear();
    this.theme = THEMES[this.map.theme];
    this.session = new Session({
      seed: this.map.seed,
      tier: this.map.tier,
      controller: this.mode === 'watch' ? 'agent' : 'human',
      agent: this.app.agent,
      mapId: this.map.id,
      tactical: this.tactical,
    });
    this.session.speed = this.mode === 'watch' ? SPEEDS[this.speedIndex] : 1;
    this.app.world.setSim(this.session.sim, this.theme);
    this.app.inspector.reset();
    this.session.onEvents((events) => this.onEvents(events));
    this.cues = new MissionCues();
    this.paused = false;
    this.debrief = null;
    this.doneTime = 0;
    this.stepTimer = 0;
    this.previewTick = -1;
    this.hasMoved = false;
    this.app.audio.playMusic(this.theme.music);
    this.app.announce(`${this.theme.name}. Level ${this.map.tier}. ${this.mode === 'watch' ? 'Neural policy active.' : 'Manual control active.'}`);
    if (this.mode === 'play' && this.app.store.settings.ghost) this.ensureGhost();
  }

  exit() {
    this.ghostToken += 1;
    this.session?.dispose();
    this.app.audio.setIntensity(0);
  }

  onHidden() {
    if (!this.session.done) this.pause();
  }

  pause() {
    this.paused = true;
    this.session.paused = true;
    this.app.input.clear();
    this.app.shell.open('pause');
  }

  resume() {
    this.paused = false;
    this.app.shell.close();
    this.app.shell.focusGame();
  }

  onEvents(events) {
    const audio = this.app.audio;
    this.app.world.ingest(events);
    const previous = this.cues.current;
    this.cues.ingest(events);
    if (previous !== this.cues.current) this.app.announce(this.cues.current.text);
    for (const event of events) {
      if (event.kind === 'dash_noise') audio.play('dash');
      else if (event.kind === 'hack_tick') audio.play('hack_tick', event.value);
      else if (['pulse', 'hack_complete', 'damage', 'guard_clear', 'drone_deployed', 'drone_warning', 'lockdown', 'extracted', 'failure', 'quota_met', 'detected'].includes(event.kind)) {
        audio.play(event.kind);
      }
    }
  }

  humanAction() {
    const input = this.app.input;
    const touch = this.app.shell.touch;
    const move = input.movement() || touch.move;
    if (move) this.hasMoved = true;
    return {
      move,
      dash: input.isHeld('ShiftLeft', 'ShiftRight') || touch.dash,
      pulse: input.isHeld('Space', 'KeyE') || touch.pulse,
    };
  }

  takeControl(controller) {
    if (this.session.done) return;
    this.app.input.clear();
    this.app.shell.clearTouch();
    this.session.setController(controller);
    this.session.speed = controller === 'human' ? 1 : SPEEDS[this.speedIndex];
    const mixed = this.session.runMode === 'hybrid';
    this.app.announce(`${controller === 'human' ? 'Manual control.' : 'Neural policy active.'}${mixed ? ' Mixed run.' : ''}`);
    this.app.shell.render();
    if (controller === 'human' && this.app.store.settings.ghost) this.ensureGhost();
    this.app.shell.focusGame();
  }

  toggleController() {
    if (this.session.controller === 'agent') this.takeControl('human');
    else this.app.loadPolicy(true);
  }

  toggleGhost() {
    const next = !this.app.store.settings.ghost;
    this.app.store.set('ghost', next);
    if (next) {
      if (this.session.controller === 'agent') {
        this.app.shell.toast('Switch to Play or Take Control [T] to race against the AI ghost.');
      } else {
        this.ensureGhost();
      }
    } else {
      this.ghost = null;
      this.ghostLoading = false;
    }
    this.app.shell.refreshControls();
  }

  ensureGhost() {
    if (this.ghost || this.ghostLoading) return;
    const token = ++this.ghostToken;
    this.ghostLoading = true;
    this.app.shell.refreshControls();
    this.app.agent.recordGhost(this.map.seed, this.map.tier, this.tactical).then((ghost) => {
      if (token !== this.ghostToken || this.app.scene !== this) return;
      this.ghost = ghost;
      this.ghostLoading = false;
      this.app.shell.toast(`AI Ghost ready (${ghost.durationSeconds.toFixed(1)}s on this layout)`);
      this.app.shell.refreshControls();
    }).catch(() => {
      if (token !== this.ghostToken) return;
      this.ghostLoading = false;
      this.app.store.set('ghost', false);
      this.app.shell.toast('AI Ghost unavailable — check connection to download policy weights.');
      this.app.shell.refreshControls();
    });
  }

  restart() {
    this.app.launch(this.map, this.session.controller === 'human' ? 'play' : 'watch', true, { tactical: this.tactical });
  }

  switchMap(delta) {
    const index = MAPS.findIndex((map) => map.id === this.map.id);
    const nextMap = MAPS[((index < 0 ? 0 : index) + delta + MAPS.length) % MAPS.length];
    this.app.launch(nextMap, this.session.controller === 'human' ? 'play' : 'watch', true, { tactical: this.tactical });
  }

  nextMap() {
    if (this.map.id === 'random') this.app.launch(randomMap(this.map.tier), this.mode, true, { tactical: this.tactical });
    else {
      const index = MAPS.findIndex((map) => map.id === this.map.id);
      this.app.launch(MAPS[(index + 1) % MAPS.length], this.mode, true, { tactical: this.tactical });
    }
  }

  cycleSpeed() {
    this.speedIndex = (this.speedIndex + 1) % SPEEDS.length;
    this.session.speed = SPEEDS[this.speedIndex];
    this.app.shell.refreshControls();
  }

  // Read-only live sensor observation so LiDAR [V] and the 15x15 local tensor
  // stay alive during human play without mutating sticky objective state.
  currentObservation() {
    if (this.session.controller === 'agent') return this.session.lastObservation;
    const sim = this.session.sim;
    if (this.previewTick !== sim.elapsedTicks) {
      this.previewTick = sim.elapsedTicks;
      const savedObj = sim.objectiveTerminalId;
      this.session.encoder.observe(this.previewObs);
      sim.objectiveTerminalId = savedObj;
    }
    return this.previewObs;
  }

  update(dt) {
    const app = this.app;
    const input = app.input;
    const session = this.session;

    if (input.consume('Escape', 'KeyP')) {
      this.pause();
      return;
    }
    if (!app.shell.blocking && !this.paused && !this.debrief) {
      if (input.consume('KeyR')) { this.restart(); return; }
      if (input.consume('KeyT')) this.toggleController();
      if (input.consume('Tab')) { app.shell.open('map'); return; }
      if (input.consume('KeyV') && session.controller === 'agent') app.shell.toggleSetting('vision');
      if (input.consume('KeyO') && session.controller === 'agent') app.shell.toggleSetting('agentSightOnly');
      if (input.consume('KeyG')) this.toggleGhost();
      if (input.consume('KeyI', 'KeyB')) app.shell.toggleInspection();
      if (input.consume('KeyM')) app.shell.toggleSound();
      if (input.consume('KeyF')) app.shell.fullscreen();
      if (input.consume('KeyX') && session.controller === 'agent') this.cycleSpeed();
      if (input.consume('BracketRight', 'PageDown')) { this.switchMap(1); return; }
      if (input.consume('BracketLeft', 'PageUp')) { this.switchMap(-1); return; }
      const wheel = input.consumeWheel();
      if (wheel) app.world.adjustZoom(wheel);
    }

    session.paused = this.paused || app.shell.blocking || Boolean(this.debrief);
    if (session.controller === 'agent' && app.agent.state === 'failed' && !app.shell.panel && !session.done) {
      app.shell.open('loading', { takeover: false });
    }
    session.update(dt, this.humanAction());
    if (!session.paused) this.cues.update(dt, session.sim);

    const sim = session.sim;
    const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
    if (!session.paused && speed > 30 && !session.done) {
      this.stepTimer -= dt * session.speed;
      if (this.stepTimer <= 0) {
        this.stepTimer = speed > 170 ? 0.18 : 0.30;
        app.audio.play('step', speed > 170 ? 1 : 0);
      }
    }
    app.audio.setIntensity(session.paused || session.done ? 0 : Math.min(1, sim.trace / 60) + (sim.lockdown ? 0.55 : 0));

    // Gentle cursor peek lookahead during desktop manual play
    if (session.controller === 'human' && input.mouseScreen && !input.touchMode && !session.paused) {
      const inset = app.world.viewInsets;
      const cx = (inset.left + app.screen.width - inset.right) * 0.5;
      const cy = (inset.top + app.screen.height - inset.bottom) * 0.5;
      const nx = Math.max(-1, Math.min(1, (input.mouseScreen.x - cx) / (app.screen.width * 0.45)));
      const ny = Math.max(-1, Math.min(1, (input.mouseScreen.y - cy) / (app.screen.height * 0.45)));
      const k = 1 - Math.exp(-dt * 5);
      app.world.mousePeek.x += (nx * 36 - app.world.mousePeek.x) * k;
      app.world.mousePeek.y += (ny * 26 - app.world.mousePeek.y) * k;
    } else {
      app.world.mousePeek.x *= 0.9;
      app.world.mousePeek.y *= 0.9;
    }

    if (session.done && !this.debrief) {
      this.doneTime += dt;
      if (this.doneTime > 0.65) {
        this.debrief = session.result;
        if (this.debrief.controller === 'human') app.store.recordHuman(`${this.map.tier}:${this.map.seed}`, this.debrief);
        app.embed.publishRunComplete(this.debrief);
        app.shell.open('results');
        app.announce(this.debrief.success ? `Mission complete in ${this.debrief.durationSeconds.toFixed(1)} seconds.` : 'Mission ended.');
      }
    }

    app.world.update(
      session.paused ? dt * 0.2 : dt * Math.min(session.speed, 2),
      app.screen.width,
      app.screen.height,
      { mousePeek: session.controller === 'human' },
    );

    // Smooth 60 FPS Neural Policy Inspector update
    if (app.shell.inspection) {
      app.inspector.update(dt, session, this.currentObservation());
    }
  }

  draw(ctx) {
    const app = this.app;
    const s = app.store.settings;
    const isAgent = this.session.controller === 'agent';
    const observation = isAgent && s.vision ? this.currentObservation() : null;
    const ghost = s.ghost && !isAgent ? this.ghost : null;
    app.world.draw(ctx, app.screen.width, app.screen.height, {
      session: this.session,
      observation,
      agentSightOnly: isAgent && s.agentSightOnly,
      ghost,
    });
  }
}
