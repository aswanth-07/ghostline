// Settings: sound, visuals and comfort options.

import { UI } from '../engine/palette.js';

export class SettingsScene {
  constructor(app) {
    this.app = app;
  }

  enter({ back = 'title' } = {}) {
    this.back = back;
  }

  update(dt) {
    this.app.world.update(dt, this.app.screen.width, this.app.screen.height);
  }

  draw(ctx) {
    const { width, height } = this.app.screen;
    this.app.world.draw(ctx, width, height);
    ctx.fillStyle = 'rgba(4,3,12,0.82)';
    ctx.fillRect(0, 0, width, height);
  }

  drawUi(ui) {
    const app = this.app;
    const s = app.store.settings;
    const w = ui.width;
    const h = ui.height;
    const pw = Math.min(w - 16, 260);
    const x = Math.round(w / 2 - pw / 2);
    let y = Math.max(10, Math.round(h / 2 - 118));
    ui.panel(x, y, pw, 236, { fill: 'rgba(8,6,20,0.94)', border: UI.cyan, accent: UI.white, cut: 4 });
    ui.text('SETTINGS', x + 10, y + 9, UI.white, { scale: 2, shadow: UI.cyan });
    y += 34;
    const toggle = (id, label, key, icon) => {
      const on = s[key];
      if (ui.button(id, x + 10, y, pw - 20, 17, `${label}: ${on ? 'ON' : 'OFF'}`, { icon, color: on ? UI.cyan : UI.dim })) {
        app.store.set(key, !on);
        app.applySettings();
      }
      y += 21;
    };
    const volume = (id, label, key) => {
      ui.small(label, x + 12, y + 5, UI.dim);
      if (ui.button(`${id}-down`, x + pw - 96, y, 20, 15, '-', { style: 'chip' })) {
        app.store.set(key, Math.max(0, Math.round((s[key] - 0.1) * 10) / 10));
        app.applySettings();
        app.audio.play('ui_move');
      }
      ui.bar(x + pw - 72, y + 6, 40, 4, s[key], UI.cyan, { segments: 10 });
      if (ui.button(`${id}-up`, x + pw - 28, y, 18, 15, '+', { style: 'chip' })) {
        app.store.set(key, Math.min(1, Math.round((s[key] + 0.1) * 10) / 10));
        app.applySettings();
        app.audio.play('ui_move');
      }
      y += 19;
    };
    toggle('set-sound', 'SOUND', 'sound', s.sound ? 'sound' : 'mute');
    volume('set-sfx', 'EFFECTS VOLUME', 'sfx');
    volume('set-music', 'MUSIC VOLUME', 'music');
    toggle('set-crt', 'CRT SCANLINES', 'crt', 'full');
    toggle('set-shake', 'SCREEN SHAKE', 'shake', 'fast');
    toggle('set-motion', 'REDUCED MOTION', 'reducedMotion', 'eye');
    toggle('set-vision', 'AI VISION OVERLAY', 'vision', 'eye');
    y += 4;
    if (ui.button('set-back', x + 10, y, pw - 20, 18, 'DONE', { icon: 'back', style: 'primary', color: UI.cyan, hotkey: ['Escape', 'Backspace'] })) {
      app.audio.play('ui_back');
      app.go(this.back);
    }
    if (!ui.focusId) ui.focus('set-sound');
  }
}
