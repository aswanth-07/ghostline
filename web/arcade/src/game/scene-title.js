// Live animated architectural stealth facility behind the hero landing page.
// Steps guards, sweeping straight-line vision cones, and ambient particles in
// real time on Level 6 (Ghostline Core) while gliding the camera smoothly
// across active security rooms — immediately alive with zero weights downloaded.

import { SIM_HZ } from '../core/config.js';
import { Simulation } from '../core/simulation.js';
import { THEMES } from '../engine/palette.js';
import { MAPS } from './maps.js';
import { generateTacticalLevel } from './tactical.js';

const DT = 1 / SIM_HZ;
const IDLE = { move: 0, dash: false, pulse: false };

export class TitleScene {
  constructor(app) {
    this.app = app;
    this.accumulator = 0;
    this.orbit = 0;
  }

  enter() {
    const map = MAPS[5]; // Ghostline Core, the Level 6 Tactical layout
    this.sim = new Simulation(map.seed, map.tier);
    this.sim.reset(map.seed, map.tier, generateTacticalLevel(map.seed, map.tier));
    this.theme = THEMES[map.theme];
    // Pre-reveal the whole facility on the title diorama so sweeping cones shine cleanly
    this.sim.explored.fill(1);
    this.app.world.setSim(this.sim, this.theme);
    this.app.world.userZoom = 1.05;
    this.app.audio.setIntensity(0);
    this.app.audio.setAlarmPhase?.(0);
    this.accumulator = 0;
    this.orbit = 0;
    // Focus near an active security junction with patrolling guards & sweeping cameras
    const guardAnchor = this.sim.level.guards[Math.min(2, this.sim.level.guards.length - 1)]?.position;
    const camAnchor = this.sim.level.cameras[Math.min(1, this.sim.level.cameras.length - 1)]?.position;
    const mid = guardAnchor || camAnchor || this.sim.level.terminals[0]?.position || this.sim.player;
    this.anchor = [mid[0], mid[1]];
  }

  update(dt) {
    // Advance security patrols & sweeping cameras live (keep runner safe at spawn)
    this.accumulator = Math.min(this.accumulator + Math.min(dt, 0.05), 0.1);
    while (this.accumulator >= DT) {
      this.sim.advance(IDLE, 1);
      if (this.sim.terminated || this.sim.truncated || this.sim.elapsedSeconds > 120) {
        this.sim.reset(MAPS[5].seed, MAPS[5].tier, generateTacticalLevel(MAPS[5].seed, MAPS[5].tier));
        this.sim.explored.fill(1);
      }
      this.accumulator -= DT;
    }
    this.orbit += dt * 0.22;
    const focus = [
      this.anchor[0] + Math.cos(this.orbit) * 70,
      this.anchor[1] + Math.sin(this.orbit * 0.7) * 44,
    ];
    this.app.world.update(dt, this.app.screen.width, this.app.screen.height, { focus });
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height, { titleMode: true });
  }
}
