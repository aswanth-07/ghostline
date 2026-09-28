// Application shell: services, scene switching with a pixel wipe, the frame
// loop, deep links and the portfolio embed contract.

import { AudioEngine } from '../engine/audio.js';
import { Store } from '../engine/storage.js';
import { UI } from '../engine/palette.js';
import { EmbedBridge } from './embed.js';
import { MAPS, mapById, randomMap } from './maps.js';
import { UIKit } from './ui.js';
import { WorldRenderer } from './world.js';
import { TitleScene } from './scene-title.js';
import { SelectScene } from './scene-select.js';
import { GameScene } from './scene-game.js';
import { InfoScene } from './scene-info.js';
import { SettingsScene } from './scene-settings.js';
import { renderPoster } from './poster.js';

export class App {
  constructor({ screen, input, agent }) {
    this.screen = screen;
    this.input = input;
    this.agent = agent;
    this.audio = new AudioEngine();
    this.store = new Store();
    this.ui = new UIKit(input, this.audio);
    this.world = new WorldRenderer();
    this.embed = new EmbedBridge();
    this.query = new URLSearchParams(location.search);
    this.debug = this.query.get('debug') === '1';
    this.scenes = {
      title: new TitleScene(this),
      select: new SelectScene(this),
      game: new GameScene(this),
      info: new InfoScene(this),
      settings: new SettingsScene(this),
    };
    this.scene = null;
    this.transition = null;
    this.last = 0;
    this.fps = 60;
    this.applySettings();
  }

  get uiScale() {
    const cssPerPixel = this.screen.scale / this.screen.dpr;
    return Math.max(1, Math.round(1.9 / cssPerPixel));
  }

  applySettings() {
    const s = this.store.settings;
    this.audio.setEnabled(s.sound);
    this.audio.setVolumes(s.sfx, s.music);
    this.screen.setCrt(s.crt);
    this.world.shakeEnabled = s.shake;
    this.world.reducedMotion = s.reducedMotion;
  }

  start() {
    const unlock = () => {
      this.audio.unlock();
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.scene && this.scene.onHidden) this.scene.onHidden();
    });
    this.agent.onChange(() => {
      if (this.agent.state === 'ready') this.embed.markReady(true);
      if (this.agent.state === 'failed') this.embed.markReady(false);
    });
    // Load the network as soon as the first frame is up, at low priority.
    setTimeout(() => this.agent.load().catch(() => {}), this.debug ? 0 : 150);
    const map = mapById(this.query.get('map'));
    const mode = this.query.get('mode');
    const autoplay = this.query.get('autoplay') === '1';
    if (map && (mode === 'play' || mode === 'watch')) this.go('game', { map, mode }, true);
    else if (autoplay) this.go('game', { map: MAPS[5], mode: 'watch' }, true);
    else if (this.query.get('level') && this.query.get('seed')) {
      const tier = Math.max(1, Math.min(6, Number(this.query.get('level')) || 1));
      const seed = Math.max(0, Math.min(2_147_483_647, Number(this.query.get('seed')) || 0));
      this.go('game', { map: randomMap(tier, seed), mode: mode === 'play' ? 'play' : 'watch' }, true);
    } else this.go('title', {}, true);
    requestAnimationFrame((time) => this.frame(time));
  }

  go(name, params = {}, immediate = false) {
    if (immediate || !this.scene) {
      if (this.scene && this.scene.exit) this.scene.exit();
      this.scene = this.scenes[name];
      this.scene.enter(params);
      this.ui.focusId = null;
      return;
    }
    if (this.transition) return;
    this.transition = { name, params, t: 0, switched: false };
  }

  announce(message) {
    const element = document.getElementById('announce');
    if (element) element.textContent = message;
  }

  frame(time) {
    const raw = this.last ? (time - this.last) / 1000 : 1 / 60;
    this.last = time;
    const dt = Math.min(0.1, Math.max(0, raw));
    this.fps += (1 / Math.max(0.001, raw) - this.fps) * 0.05;
    this.step(dt);
    requestAnimationFrame((next) => this.frame(next));
  }

  step(dt) {
    const { ctx } = this.screen;
    if (this.transition) {
      const tr = this.transition;
      tr.t += dt / 0.28;
      if (tr.t >= 1 && !tr.switched) {
        tr.switched = true;
        if (this.scene.exit) this.scene.exit();
        this.scene = this.scenes[tr.name];
        this.scene.enter(tr.params);
        this.ui.focusId = null;
      }
      if (tr.t >= 2) this.transition = null;
    }
    const scene = this.scene;
    scene.update(dt);
    scene.draw(ctx, dt);
    this.ui.navigation = scene.keyboardNavigation !== false;
    this.ui.spaceActivates = scene.spaceActivates !== false;
    this.ui.begin(ctx, this.screen, this.uiScale, dt);
    scene.drawUi(this.ui, dt);
    if (this.debug) this.ui.small(`${Math.round(this.fps)} FPS`, 2, this.ui.height - 7, UI.green);
    this.ui.end();
    if (this.transition) this.drawWipe(ctx);
    this.input.endFrame();
  }

  poster(options) {
    return renderPoster(this.agent, options);
  }

  // Deterministic QA hook (used with ?debug=1): advance fixed frames.
  debugStep(seconds) {
    const frames = Math.max(1, Math.round(seconds * 60));
    for (let i = 0; i < frames; i++) this.step(1 / 60);
    const session = this.scene && this.scene.session;
    return session ? { t: session.sim.elapsedSeconds, done: session.done } : {};
  }

  // Diagonal pixel-block wipe.
  drawWipe(ctx) {
    const { width, height } = this.screen;
    const t = this.transition.t;
    const coverage = t < 1 ? t : 2 - t;
    const block = 12;
    ctx.fillStyle = UI.void;
    const span = width / block + height / block;
    for (let by = 0; by < height / block; by++) {
      for (let bx = 0; bx < width / block; bx++) {
        const phase = (bx + by) / span;
        const size = Math.max(0, Math.min(1, coverage * 2.2 - phase * 1.2)) * block;
        if (size <= 0) continue;
        const s = Math.ceil(size);
        ctx.fillRect(bx * block + (block - s) / 2, by * block + (block - s) / 2, s, s);
      }
    }
  }
}
