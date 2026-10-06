import { Simulation } from '../core/simulation.js';
import { THEMES } from '../engine/palette.js';
import { MAPS } from './maps.js';

export class TitleScene {
  constructor(app) { this.app = app; }

  enter() {
    const map = MAPS[4];
    this.sim = new Simulation(map.seed, map.tier);
    this.app.world.setSim(this.sim, THEMES[map.theme]);
    this.app.audio.setIntensity(0);
  }

  update(dt) {
    this.app.world.update(dt, this.app.screen.width, this.app.screen.height);
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height);
  }
}
