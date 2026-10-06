import { THEMES } from '../engine/palette.js';
import { Session } from './session.js';
import { MAPS, randomMap } from './maps.js';
import { MissionCues } from './experience.js';

const SPEEDS = [1, 2, 4];

export class GameScene {
  constructor(app) { this.app = app; this.speedIndex = 0; }

  enter({ map, mode }) {
    this.map = map;
    this.mode = mode;
    this.start();
  }

  start() {
    if (this.session) this.session.dispose();
    this.app.loadToken += 1;
    this.app.input.clear();
    this.theme = THEMES[this.map.theme];
    this.session = new Session({ seed: this.map.seed, tier: this.map.tier, controller: this.mode === 'watch' ? 'agent' : 'human', agent: this.app.agent, mapId: this.map.id });
    this.session.speed = this.mode === 'watch' ? SPEEDS[this.speedIndex] : 1;
    this.app.world.setSim(this.session.sim, this.theme);
    this.session.onEvents((events) => this.onEvents(events));
    this.cues = new MissionCues();
    this.paused = false;
    this.debrief = null;
    this.doneTime = 0;
    this.stepTimer = 0;
    this.app.audio.playMusic(this.theme.music);
    this.app.announce(`${this.theme.name}. Level ${this.map.tier}. ${this.mode === 'watch' ? 'The AI is playing.' : 'You are playing.'}`);
  }

  exit() { this.session?.dispose(); this.app.audio.setIntensity(0); }
  onHidden() { if (!this.session.done) this.pause(); }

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
      else if (['pulse', 'hack_complete', 'damage', 'guard_clear', 'drone_deployed', 'drone_warning', 'lockdown', 'extracted', 'failure', 'quota_met', 'detected'].includes(event.kind)) audio.play(event.kind);
    }
  }

  humanAction() {
    const input = this.app.input;
    const touch = this.app.shell.touch;
    return { move: input.movement() || touch.move, dash: input.isHeld('ShiftLeft', 'ShiftRight') || touch.dash, pulse: input.isHeld('Space') || touch.pulse };
  }

  takeControl(controller) {
    if (this.session.done) return;
    this.app.input.clear();
    this.app.shell.clearTouch();
    this.session.setController(controller);
    this.session.speed = controller === 'human' ? 1 : SPEEDS[this.speedIndex];
    const mixed = this.session.runMode === 'hybrid';
    this.app.announce(`${controller === 'human' ? 'You have control.' : 'The AI has control.'}${mixed ? ' This is a mixed human and AI run.' : ''}`);
    this.app.shell.render();
    if (controller === 'human') this.app.shell.offerBriefing(mixed);
  }

  toggleController() {
    if (this.session.controller === 'agent') this.takeControl('human');
    else this.app.loadPolicy(true);
  }

  restart() { this.app.launch(this.map, this.session.controller === 'human' ? 'play' : 'watch'); }

  switchMap(delta) {
    const index = MAPS.findIndex((map) => map.id === this.map.id);
    this.app.launch(MAPS[((index < 0 ? 0 : index) + delta + MAPS.length) % MAPS.length], 'watch');
  }

  nextMap() {
    if (this.map.id === 'random') this.app.launch(randomMap(this.map.tier), this.mode);
    else {
      const index = MAPS.findIndex((map) => map.id === this.map.id);
      this.app.launch(MAPS[(index + 1) % MAPS.length], this.mode);
    }
  }

  cycleSpeed() {
    this.speedIndex = (this.speedIndex + 1) % SPEEDS.length;
    this.session.speed = SPEEDS[this.speedIndex];
    this.app.shell.refreshGame();
  }

  update(dt) {
    const app = this.app;
    const input = app.input;
    const session = this.session;
    if (input.consume('Escape', 'KeyP')) this.pause();
    if (!app.shell.blocking && !this.paused && !this.debrief) {
      if (input.consume('KeyR')) { this.restart(); return; }
      if (input.consume('KeyT')) this.toggleController();
      if (input.consume('KeyV', 'KeyB')) app.shell.toggleInspection();
      if (input.consume('KeyM')) app.shell.toggleSound();
      if (input.consume('KeyF')) app.shell.fullscreen();
      if (session.controller === 'agent') {
        if (input.consume('KeyN', 'BracketRight', 'PageDown')) { this.switchMap(1); return; }
        if (input.consume('BracketLeft', 'PageUp')) { this.switchMap(-1); return; }
      }
    }
    session.paused = this.paused || app.shell.blocking || Boolean(this.debrief);
    if (session.controller === 'agent' && app.agent.state === 'failed' && !app.shell.panel && !session.done) app.shell.open('loading', { takeover: false });
    session.update(dt, this.humanAction());
    if (!session.paused) this.cues.update(dt, session.sim);
    const sim = session.sim;
    const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
    if (!session.paused && speed > 30 && !session.done) {
      this.stepTimer -= dt * session.speed;
      if (this.stepTimer <= 0) { this.stepTimer = speed > 170 ? 0.17 : 0.28; app.audio.play('step', speed > 170 ? 1 : 0); }
    }
    app.audio.setIntensity(session.paused || session.done ? 0 : Math.min(1, sim.trace / 60) + (sim.lockdown ? 0.6 : 0));
    if (session.done && !this.debrief) {
      this.doneTime += dt;
      if (this.doneTime > 0.7) {
        this.debrief = session.result;
        if (this.debrief.controller === 'human') app.store.recordHuman(`${this.map.tier}:${this.map.seed}`, this.debrief);
        app.embed.publishRunComplete(this.debrief);
        app.shell.open('results');
        app.announce(this.debrief.success ? `Mission complete in ${this.debrief.durationSeconds.toFixed(1)} seconds.` : 'Mission failed.');
      }
    }
    app.world.update(session.paused ? dt * 0.25 : dt * Math.min(session.speed, 2), app.screen.width, app.screen.height);
  }

  draw(ctx) {
    const app = this.app;
    const observation = app.shell.inspection && app.store.settings.vision && this.session.controller === 'agent' ? this.session.lastObservation : null;
    app.world.draw(ctx, app.screen.width, app.screen.height, { observation });
  }
}
