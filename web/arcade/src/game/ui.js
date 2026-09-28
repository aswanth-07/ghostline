// Immediate-mode arcade UI. Everything is drawn in "UI pixels": the game
// canvas divided by an integer UI scale, so text stays readable on phones.

import { getFonts } from '../engine/font.js';
import { UI, rgba } from '../engine/palette.js';

const ICONS = {
  play: '.#...../.##..../.###.../.####../.###.../.##..../.#.....',
  pause: '.......//.##.##./.##.##./.##.##./.##.##./.##.##./.......',
  eye: '......./..###../.#...#./#..#..#/.#...#./..###../.......',
  brain: '..###../.#.#.#./#.###.#/#.#.#.#/#.###.#/.#.#.#./..###..',
  restart: '..###../.#...#./#....../#..###./#...##./.#..#.#/..##...',
  left: '...#.../..##.../.######/#######/.######/..##.../...#...',
  right: '...#.../...##../######./#######/######./...##../...#...',
  hand: '..#.#../.##.##./.#####./.#####./..####./..###../..###..',
  robot: '...#.../.#####./#.#.#.#/#######/#.###.#/.#####./.#...#.',
  sound: '...#.../..##..#/####.#./####..#/####.#./..##..#/...#...',
  mute: '...#.../..##.../####.#.#/####..#./####.#.#/..##.../...#...',
  full: '###.###/#.....#/#.....#/......./#.....#/#.....#/###.###',
  gear: '..#.#../.#####./##...##/.#...#./##...##/.#####./..#.#..',
  info: '...#.../......./..##.../...#.../...#.../...#.../..###..',
  code: '......./.#...#./#..#..#/#..#..#/#.#...#/.#...#./.......',
  back: '...#.../..#..../.######/#......./.######/..#..../...#...',
  close: '#.....#/.#...#./..#.#../...#.../..#.#../.#...#./#.....#',
  star: '...#.../...#.../#######/.#####./..###../.##.##./##...##',
  bolt: '....##./...##../..##.../.#####./...##../..##.../.##....',
  pulse: '..###../.#...#./#..#..#/#.###.#/#..#..#/.#...#./..###..',
  heart: '.##.##./#######/#######/.#####./..###../...#.../.......',
  data: '...#.../..###../.#####./#######/.#####./..###../...#...',
  cam: '......./######./#....##/#.##.##/#....##/######./.....#.',
  guard: '..###../.#####./.#.#.#./..###../.#####./.#.#.#./.#...#.',
  drone: '#.....#/.#.#.#./..###../.##.##./..###../.#.#.#./#.....#',
  flag: '#######/#.#.#.#/##.#.##/#.#.#.#/#....../#....../#......',
  fast: '#..#.../##.##../#######/#######/##.##../#..#.../.......',
};

export function drawIcon(ctx, name, x, y, color, scale = 1) {
  const rows = (ICONS[name] || ICONS.info).split('/');
  ctx.fillStyle = color;
  rows.forEach((row, dy) => {
    for (let dx = 0; dx < row.length; dx++) if (row[dx] === '#') ctx.fillRect(x + dx * scale, y + dy * scale, scale, scale);
  });
}

export class UIKit {
  constructor(input, audio) {
    this.input = input;
    this.audio = audio;
    this.fonts = getFonts();
    this.focusables = [];
    this.previous = [];
    this.focusId = null;
    this.hoverAmount = new Map();
    this.navigation = true;
    this.time = 0;
    this.usingKeys = false;
  }

  begin(ctx, screen, scale, dt) {
    this.ctx = ctx;
    this.screen = screen;
    this.s = scale;
    this.dt = dt;
    this.time += dt;
    this.width = Math.floor(screen.width / scale);
    this.height = Math.floor(screen.height / scale);
    this.previous = this.focusables;
    this.focusables = [];
    this.activated = null;
    ctx.save();
    ctx.scale(scale, scale);
    if (this.navigation) this.navigate();
    if (this.input.hover || this.input.pointers.size) this.usingKeys = false;
  }

  end() {
    this.ctx.restore();
    if (this.focusId && !this.focusables.some((f) => f.id === this.focusId)) this.focusId = null;
  }

  // ------------------------------------------------------------ geometry
  toUi(x, y) {
    return [x / this.s, y / this.s];
  }

  clicked(x, y, w, h) {
    const s = this.s;
    return this.input.clicked(x * s, y * s, w * s, h * s);
  }

  hovering(x, y, w, h) {
    const s = this.s;
    return this.input.hovering(x * s, y * s, w * s, h * s);
  }

  pressing(x, y, w, h) {
    const s = this.s;
    return this.input.pressedIn(x * s, y * s, w * s, h * s);
  }

  // Arrow keys move focus to the nearest focusable in that direction.
  navigate() {
    const input = this.input;
    const directions = { ArrowUp: [0, -1], KeyW: [0, -1], ArrowDown: [0, 1], KeyS: [0, 1], ArrowLeft: [-1, 0], KeyA: [-1, 0], ArrowRight: [1, 0], KeyD: [1, 0] };
    for (const [code, [dx, dy]] of Object.entries(directions)) {
      if (!input.consume(code)) continue;
      this.usingKeys = true;
      const list = this.previous.filter((f) => !f.disabled);
      if (!list.length) return;
      const current = list.find((f) => f.id === this.focusId);
      if (!current) {
        this.focusId = list[0].id;
        this.audio.play('ui_move');
        return;
      }
      const cx = current.x + current.w / 2;
      const cy = current.y + current.h / 2;
      let best = null;
      let bestScore = Infinity;
      for (const candidate of list) {
        if (candidate === current) continue;
        const ox = candidate.x + candidate.w / 2 - cx;
        const oy = candidate.y + candidate.h / 2 - cy;
        const along = ox * dx + oy * dy;
        if (along <= 2) continue;
        const across = Math.abs(ox * dy) + Math.abs(oy * dx);
        const score = along + across * 2.5;
        if (score < bestScore) {
          bestScore = score;
          best = candidate;
        }
      }
      if (best) {
        this.focusId = best.id;
        this.audio.play('ui_move');
      }
    }
    if (input.consume('Enter', 'NumpadEnter') || (this.spaceActivates !== false && input.consume('Space'))) {
      if (this.focusId) this.activated = this.focusId;
      else if (this.previous.length) this.focusId = this.previous[0].id;
    }
  }

  focus(id) {
    this.focusId = id;
  }

  // --------------------------------------------------------------- drawing
  text(string, x, y, color = UI.text, options = {}) {
    return this.fonts.large.draw(this.ctx, string, x, y, color, options);
  }

  small(string, x, y, color = UI.dim, options = {}) {
    return this.fonts.small.draw(this.ctx, string, x, y, color, options);
  }

  measure(string, scale = 1) {
    return this.fonts.large.measure(String(string), scale);
  }

  rect(color, x, y, w, h) {
    this.ctx.fillStyle = color;
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  // Cut-corner panel with a lit top edge.
  panel(x, y, w, h, { fill = 'rgba(10,10,26,0.86)', border = UI.line, accent = null, cut = 3 } = {}) {
    x = Math.round(x);
    y = Math.round(y);
    w = Math.round(w);
    h = Math.round(h);
    const ctx = this.ctx;
    ctx.fillStyle = fill;
    ctx.fillRect(x + cut, y, w - cut * 2, h);
    ctx.fillRect(x, y + cut, w, h - cut * 2);
    for (let i = 1; i < cut; i++) {
      ctx.fillRect(x + cut - i, y + i, w - (cut - i) * 2, 1);
      ctx.fillRect(x + cut - i, y + h - 1 - i, w - (cut - i) * 2, 1);
    }
    ctx.fillStyle = border;
    ctx.fillRect(x + cut, y, w - cut * 2, 1);
    ctx.fillRect(x + cut, y + h - 1, w - cut * 2, 1);
    ctx.fillRect(x, y + cut, 1, h - cut * 2);
    ctx.fillRect(x + w - 1, y + cut, 1, h - cut * 2);
    for (let i = 1; i < cut; i++) {
      ctx.fillRect(x + cut - i, y + i, 1, 1);
      ctx.fillRect(x + w - cut + i - 1, y + i, 1, 1);
      ctx.fillRect(x + cut - i, y + h - 1 - i, 1, 1);
      ctx.fillRect(x + w - cut + i - 1, y + h - 1 - i, 1, 1);
    }
    if (accent) {
      ctx.fillStyle = accent;
      ctx.fillRect(x + cut, y, Math.min(w - cut * 2, 12), 1);
      ctx.fillRect(x + w - cut - Math.min(w - cut * 2, 12), y + h - 1, Math.min(w - cut * 2, 12), 1);
    }
  }

  bar(x, y, w, h, fraction, color, { back = 'rgba(255,255,255,0.08)', marker = null, segments = 0 } = {}) {
    const ctx = this.ctx;
    ctx.fillStyle = UI.shadow;
    ctx.fillRect(x - 1, y - 1, w + 2, h + 2);
    ctx.fillStyle = back;
    ctx.fillRect(x, y, w, h);
    const fill = Math.round(w * Math.max(0, Math.min(1, fraction)));
    ctx.fillStyle = color;
    ctx.fillRect(x, y, fill, h);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(x, y, fill, 1);
    if (segments) {
      ctx.fillStyle = UI.shadow;
      for (let i = 1; i < segments; i++) ctx.fillRect(x + Math.round((w * i) / segments), y, 1, h);
    }
    if (marker !== null) {
      ctx.fillStyle = UI.white;
      ctx.fillRect(x + Math.round(w * marker), y - 1, 1, h + 2);
    }
  }

  // Returns true when activated by click, tap, Enter or a hotkey.
  button(id, x, y, w, h, label, { icon = null, style = 'ghost', color = UI.cyan, hotkey = null, disabled = false, focusable = true, subtitle = null, scale = 1, badge = null } = {}) {
    x = Math.round(x);
    y = Math.round(y);
    if (focusable && !disabled) this.focusables.push({ id, x, y, w, h, disabled });
    const hover = !disabled && this.hovering(x, y, w, h);
    const pressed = !disabled && this.pressing(x, y, w, h);
    const focused = this.focusId === id && this.usingKeys;
    let activated = false;
    if (!disabled) {
      if (this.clicked(x, y, w, h)) activated = true;
      if (this.activated === id) activated = true;
      if (hotkey && this.input.consume(...[].concat(hotkey))) activated = true;
    }
    if (hover && this.input.hover) this.focusId = id;
    const target = hover || focused ? 1 : 0;
    const amount = (this.hoverAmount.get(id) || 0) + (target - (this.hoverAmount.get(id) || 0)) * Math.min(1, this.dt * 14);
    this.hoverAmount.set(id, amount);
    const lift = pressed ? 1 : 0;
    const ctx = this.ctx;
    const hot = amount > 0.5;
    if (style === 'primary') {
      this.panel(x, y + lift, w, h, { fill: disabled ? UI.panel : hot ? color : rgba(color, 0.82), border: hot ? UI.white : color, cut: 3 });
    } else if (style === 'chip') {
      this.panel(x, y + lift, w, h, { fill: hot ? rgba(color, 0.3) : 'rgba(8,8,20,0.8)', border: hot ? color : UI.line, cut: 2 });
    } else {
      this.panel(x, y + lift, w, h, { fill: hot ? rgba(color, 0.22) : 'rgba(8,8,20,0.82)', border: hot ? color : UI.lineHi, cut: 3, accent: hot ? color : null });
    }
    const textColor = disabled ? UI.faint : style === 'primary' ? (hot ? UI.shadow : UI.shadow) : hot ? UI.white : UI.text;
    const lineHeight = 7 * scale;
    const iconWidth = icon ? 7 * scale + (label ? 4 : 0) : 0;
    const labelWidth = label ? this.measure(label, scale) : 0;
    const contentWidth = iconWidth + labelWidth;
    let cx = Math.round(x + (w - contentWidth) / 2);
    const cy = Math.round(y + lift + (h - lineHeight) / 2 - (subtitle ? 3 : 0));
    if (icon) {
      drawIcon(ctx, icon, cx, cy, style === 'primary' ? UI.shadow : hot ? UI.white : color, scale);
      cx += iconWidth;
    }
    if (label) this.text(label, cx, cy, textColor, { scale });
    if (subtitle) this.small(subtitle, x + w / 2, cy + lineHeight + 3, style === 'primary' ? UI.shadow : UI.dim, { align: 'center' });
    if (hot && style !== 'primary' && Math.floor(this.time * 3) % 2 === 0 && w > 40) {
      drawIcon(ctx, 'play', x + 3, Math.round(y + lift + h / 2 - 3), color, 1);
    }
    if (badge) {
      const bw = this.fonts.small.measure(badge) + 4;
      this.rect(UI.red, x + w - bw - 1, y - 3, bw, 7);
      this.small(badge, x + w - bw + 1, y - 2, UI.white);
    }
    if (activated) this.audio.play('ui_select');
    return activated;
  }
}
