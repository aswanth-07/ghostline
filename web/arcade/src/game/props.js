// Procedural 32 px pixel art for every furniture kind. Each prop stays inside
// its exact collision footprint. Screens, LEDs and liquids are emissive
// (they bloom) and several cast baked light onto the floor.

import { hash2 } from '../engine/draw.js';

const INK = '#07070d';
const SHADE = 'rgba(0,0,0,0.38)';

function ellipse(p, color, cx, cy, rx, ry, emissive = false) {
  for (let y = Math.ceil(cy - ry); y <= Math.floor(cy + ry); y++) {
    const dy = (y + 0.5 - cy) / ry;
    const half = rx * Math.sqrt(Math.max(0, 1 - dy * dy));
    const x0 = Math.round(cx - half);
    const x1 = Math.round(cx + half);
    if (emissive) p.G(color, x0, y, x1 - x0, 1);
    else p.R(color, x0, y, x1 - x0, 1);
  }
}

// A 3/4 block: lit top, darker front face, ink outline, floor shadow.
function block(p, x, y, w, h, face, top, front, highlight) {
  p.ctx.fillStyle = SHADE;
  p.ctx.fillRect(x + 2, y + h - 1, w - 2, 2);
  p.R(INK, x, y, w, h);
  p.R(top, x + 1, y + 1, w - 2, h - face - 1);
  p.R(front, x + 1, y + h - face, w - 2, face - 1);
  if (highlight) p.R(highlight, x + 1, y + 1, w - 2, 1);
  p.R(INK, x + 1, y + h - face - 1, w - 2, 1);
}

function screen(p, x, y, w, h, c, seed, strength = 0.35) {
  p.R(INK, x - 1, y - 1, w + 2, h + 2);
  p.R(c.screen, x, y, w, h);
  for (let row = 1; row < h - 1; row += 2) {
    const length = 2 + Math.floor(hash2(x + row, y, seed) * (w - 3));
    p.G(hash2(row, x, seed) > 0.8 ? c.accent : c.glow, x + 1, y + row, length, 1);
  }
  p.G(c.glow, x, y + h - 1, w, 1);
  p.twinkle({ x, y: y + Math.floor(hash2(x, y, seed) * h), w, h: 1, colors: ['rgba(255,255,255,0.45)', 'rgba(0,0,0,0)'], period: 1.2 + hash2(y, x, seed) * 2, phase: hash2(x, x, seed), duty: 0.08 });
  p.light(x + w / 2, y + h + 6, 26 + w, c.glow, strength);
}

const PROPS = {
  desk(p, x, y, w, h, c, seed) {
    block(p, x + 2, y + 8, w - 4, h - 9, 9, c.wood, c.woodDark, c.woodHi);
    for (let dx = 8; dx < w - 10; dx += 18) {
      p.R(c.woodHi, x + dx, y + h - 8, 10, 1);
      p.R(c.metalHi, x + dx + 3, y + h - 6, 4, 1);
    }
    p.R(c.metalDark, x + 12, y + 14, 6, 3);
    screen(p, x + 6, y + 1, 18, 12, c, seed);
    p.R(c.metal, x + 26, y + 15, 14, 4);
    for (let k = 0; k < 6; k++) p.R(c.metalHi, x + 27 + k * 2, y + 16, 1, 1);
    p.R(c.paper, x + w - 16, y + 11, 8, 6);
    p.R(c.metalDark, x + w - 15, y + 13, 5, 1);
    ellipse(p, c.accent, x + w - 22, y + 14, 2, 2);
    p.R('#1a1a24', x + w - 8, y + 4, 2, 8);
    p.G('#ffd896', x + w - 11, y + 3, 6, 2);
    p.light(x + w - 8, y + 12, 34, '#ffc070', 0.45);
  },
  chair(p, x, y, w, h, c) {
    p.ctx.fillStyle = SHADE;
    p.ctx.fillRect(x + 7, y + 26, 18, 4);
    p.R(c.metalDark, x + 9, y + 25, 14, 2);
    p.R(c.metalDark, x + 15, y + 20, 2, 8);
    p.R(INK, x + 7, y + 6, 18, 17);
    p.R(c.fabricDark, x + 8, y + 7, 16, 6);
    p.R(c.fabric, x + 8, y + 13, 16, 8);
    p.R(c.fabricHi || c.fabric, x + 9, y + 14, 6, 1);
    p.R(c.fabricDark, x + 8, y + 21, 16, 1);
    p.R(INK, x + 6, y + 12, 2, 8);
    p.R(INK, x + 24, y + 12, 2, 8);
  },
  plant(p, x, y, w, h, c, seed) {
    p.ctx.fillStyle = SHADE;
    p.ctx.fillRect(x + 8, y + 28, 17, 3);
    p.R(INK, x + 9, y + 18, 14, 12);
    p.R(c.pot, x + 10, y + 19, 12, 10);
    p.R(c.woodHi, x + 10, y + 19, 12, 2);
    p.R(INK, x + 10, y + 21, 12, 1);
    const leaves = [[16, 4, 4], [10, 7, 4], [22, 7, 4], [7, 12, 4], [14, 10, 5], [24, 12, 4], [11, 15, 4], [20, 15, 4]];
    for (const [lx, ly, r] of leaves) ellipse(p, INK, x + lx, y + ly, r + 1, r * 0.7 + 1);
    for (const [lx, ly, r] of leaves) {
      ellipse(p, hash2(lx, ly, seed) > 0.5 ? c.plant : c.plantDark, x + lx, y + ly, r, r * 0.7);
      p.R(c.plantHi || c.plant, x + lx - 1, y + ly - 1, 2, 1);
    }
  },
  meeting_table(p, x, y, w, h, c, seed) {
    for (let cx = x + 14; cx < x + w - 18; cx += 24) {
      for (const cy of [y + 2, y + h - 12]) {
        p.R(INK, cx, cy, 14, 10);
        p.R(cy < y + 10 ? c.fabricDark : c.fabric, cx + 1, cy + 1, 12, 8);
      }
    }
    block(p, x + 6, y + 11, w - 12, h - 22, 7, c.wood, c.woodDark, c.woodHi);
    p.R('rgba(255,255,255,0.12)', x + 12, y + 14, w - 40, 2);
    for (let i = 0; i < 3; i++) {
      const lx = x + 18 + i * 32;
      if (lx + 14 > x + w - 12) break;
      p.R(INK, lx - 1, y + 17, 16, 11);
      p.R(c.metalDark, lx, y + 18, 14, 9);
      p.G(c.glow, lx + 1, y + 19, 12, 5);
      p.R(c.metal, lx, y + 25, 14, 2);
      p.light(lx + 7, y + 22, 26, c.glow, 0.3);
    }
    ellipse(p, c.paper, x + w - 22, y + 24, 3, 2);
    p.R(c.paper, x + 12, y + 30, 10, 6);
  },
  tv(p, x, y, w, h, c, seed) {
    block(p, x + 3, y + h - 20, w - 6, 19, 8, c.woodDark, c.wood, c.woodHi);
    p.R(INK, x + 2, y + 2, w - 4, h - 22);
    p.R(c.screen, x + 3, y + 3, w - 6, h - 24);
    for (let row = y + 5; row < y + h - 22; row += 2) p.G(hash2(row, x, seed) > 0.6 ? c.accent : c.glow, x + 4, row, w - 8 - Math.floor(hash2(x, row, seed) * 6), 1);
    p.twinkle({ x: x + 3, y: y + 3, w: w - 6, h: h - 24, colors: ['rgba(255,255,255,0.22)', 'rgba(0,0,0,0)'], period: 0.8, phase: hash2(x, y, seed), duty: 0.12 });
    p.light(x + w / 2, y + h / 2, 56, c.glow, 0.55);
  },
  sofa(p, x, y, w, h, c, seed, room) {
    if (w === 32 && h === 32) {
      const backLeft = room ? (x / 32 - room.x) < 6 : true;
      p.R(INK, x + 4, y, 24, 32);
      p.R(c.fabric, x + 5, y + 1, 22, 30);
      p.R(c.fabricDark, backLeft ? x + 5 : x + 19, y + 1, 8, 30);
      p.R(c.fabricDark, x + 5, y + 30, 22, 1);
      p.R(c.fabricHi || c.fabric, backLeft ? x + 14 : x + 6, y + 3, 1, 26);
      ellipse(p, c.accent, backLeft ? x + 18 : x + 12, y + 16, 3, 4);
      return;
    }
    block(p, x + 2, y + 4, w - 4, h - 6, 8, c.fabric, c.fabricDark, c.fabricHi || c.fabric);
    p.R(c.fabricDark, x + 3, y + 5, w - 6, 8);
    p.R(c.fabricDark, x + 3, y + 5, 6, h - 12);
    p.R(c.fabricDark, x + w - 9, y + 5, 6, h - 12);
    for (let cx = x + 32; cx < x + w - 8; cx += 32) p.R(c.fabricDark, cx, y + 13, 1, 9);
    ellipse(p, c.accent, x + 16, y + 15, 4, 3);
    ellipse(p, c.paper, x + w - 18, y + 15, 3, 3);
  },
  coffee_table(p, x, y, w, h, c, seed) {
    block(p, x + 4, y + 6, w - 8, h - 9, 4, c.metalDark, c.metal, c.metalHi);
    p.R('rgba(170,220,255,0.35)', x + 6, y + 8, w - 12, h - 18);
    p.R('rgba(255,255,255,0.5)', x + 8, y + 9, 6, 1);
    p.R(c.paper, x + 12, y + 12, 9, 7);
    p.R(c.accent, x + 13, y + 13, 7, 2);
    ellipse(p, '#f0f0f8', x + w - 14, y + 14, 3, 3);
    p.R('#5a3a24', x + w - 15, y + 13, 3, 2);
  },
  lab_bench(p, x, y, w, h, c, seed) {
    block(p, x + 2, y + 4, w - 4, h - 5, 9, '#e6f0f6', '#8aa0b0', '#ffffff');
    for (let i = 0; i < Math.floor((w - 20) / 12); i++) {
      const bx = x + 8 + i * 12;
      const liquid = [c.glow, c.accent, '#3dff8f', '#ffc23d'][Math.floor(hash2(bx, y, seed) * 4)];
      p.R(INK, bx, y + 5, 7, 12);
      p.R('#d8eef8', bx + 1, y + 6, 5, 10);
      p.G(liquid, bx + 1, y + 11, 5, 5);
      p.R('#ffffff', bx + 1, y + 6, 1, 4);
      p.twinkle({ x: bx + 2 + (i % 3), y: y + 11, w: 1, h: 1, colors: ['#ffffff', liquid], period: 0.9 + hash2(bx, y, seed + 2), phase: hash2(y, bx, seed), duty: 0.4 });
      p.light(bx + 3, y + 16, 20, liquid, 0.3);
    }
    p.R(INK, x + w - 14, y + 6, 8, 13);
    p.R(c.metalDark, x + w - 13, y + 7, 6, 11);
    p.R(c.metalHi, x + w - 12, y + 7, 2, 4);
    if (h >= 64) {
      p.R('#9ab4c4', x + 8, y + 26, 22, 14);
      p.R('#6a8494', x + 10, y + 28, 18, 10);
    }
  },
  monitor(p, x, y, w, h, c, seed) {
    p.ctx.fillStyle = SHADE;
    p.ctx.fillRect(x + 5, y + 27, 22, 3);
    p.R(INK, x + 13, y + 18, 6, 8);
    p.R(c.metalDark, x + 14, y + 18, 4, 7);
    p.R(INK, x + 8, y + 24, 16, 5);
    p.R(c.metal, x + 9, y + 25, 14, 3);
    screen(p, x + 5, y + 3, 22, 14, c, seed, 0.45);
  },
  cabinet(p, x, y, w, h, c) {
    block(p, x + 4, y + 2, w - 8, h - 3, 5, c.metal, c.metalDark, c.metalHi);
    for (let dy = 18; dy < h - 8; dy += 20) {
      p.R(c.metalDark, x + 5, y + dy, w - 10, 2);
      p.R(c.metalHi, x + 12, y + dy - 8, 8, 2);
      p.R(c.paper, x + 13, y + dy - 13, 6, 3);
    }
  },
  server(p, x, y, w, h, c, seed) {
    p.R(INK, x + 2, y, w - 4, h);
    p.R('#11131c', x + 3, y + 1, w - 6, h - 2);
    p.R(c.metal, x + 3, y + 1, w - 6, 2);
    p.R(c.metalDark, x + 3, y + 3, w - 6, 2);
    for (let row = y + 7; row < y + h - 4; row += 4) {
      p.R('#1e2230', x + 5, row, w - 10, 3);
      p.R('#2c3244', x + 5, row, w - 10, 1);
      const count = 1 + Math.floor(hash2(x, row, seed) * 3);
      for (let k = 0; k < count; k++) {
        const lx = x + 7 + k * 5 + Math.floor(hash2(row, k, seed) * 3);
        const colors = [['#3dff8f', '#0b2a16'], ['#ffc23d', '#2a2008'], [c.glow, '#081820'], ['#ff3b5c', '#2a0810']][Math.floor(hash2(k, row + x, seed) * 4)];
        p.G(colors[0], lx, row + 1, 2, 1);
        p.twinkle({ x: lx, y: row + 1, w: 2, h: 1, colors, period: 0.3 + hash2(lx, row, seed) * 1.8, phase: hash2(row, lx, seed), duty: 0.6 });
      }
    }
    p.G(c.glow, x + w - 7, y + 7, 1, h - 12);
    p.light(x + w / 2, y + h, 24, c.glow, 0.25);
  },
  console(p, x, y, w, h, c, seed) {
    block(p, x + 2, y + 10, w - 4, h - 11, 7, c.metalDark, '#15161f', c.metal);
    const screens = Math.max(1, Math.floor((w - 6) / 26));
    const span = (w - 6) / screens;
    for (let i = 0; i < screens; i++) {
      const sx = Math.round(x + 5 + i * span);
      screen(p, sx + 1, y + 2, Math.floor(span) - 6, Math.min(12, h - 20), c, seed + i, 0.4);
    }
    for (let bx = x + 6; bx < x + w - 6; bx += 4) {
      const color = [c.accent, '#3dff8f', '#ff3b5c', c.glow, '#ffc23d'][Math.floor(hash2(bx, y, seed) * 5)];
      p.G(color, bx, y + h - 13, 2, 2);
      if (hash2(bx, y + 3, seed) > 0.65) p.twinkle({ x: bx, y: y + h - 13, w: 2, h: 2, colors: [color, '#101018'], period: 0.5 + hash2(bx, y, seed + 4), phase: hash2(y, bx, seed), duty: 0.5 });
    }
  },
  locker(p, x, y, w, h, c) {
    block(p, x + 4, y + 1, w - 8, h - 2, 3, c.metal, c.metalDark, c.metalHi);
    for (let v = 4; v < 12; v += 2) p.R(c.metalDark, x + 8, y + v, 16, 1);
    p.R(c.metalHi, x + 21, y + 16, 2, 6);
    p.R(c.paper, x + 9, y + 16, 6, 3);
    p.R(c.metalDark, x + 4, y + 1, 1, h - 3);
  },
  vault_case(p, x, y, w, h, c, seed) {
    block(p, x + 3, y + 10, w - 6, h - 11, 9, '#5a1020', '#3a0812', '#8a2032');
    p.R(INK, x + 5, y + 2, w - 10, h - 16);
    p.R('rgba(160,220,255,0.18)', x + 6, y + 3, w - 12, h - 18);
    for (let gx = x + 10; gx + 12 < x + w - 8; gx += 14) {
      for (let row = 0; row < 3; row++) {
        const gy = y + h - 26 - row * 5;
        if (row > 0 && hash2(gx, row, seed) > 0.55) break;
        p.R('#7a5a0a', gx, gy, 12, 5);
        p.G('#ffcc33', gx, gy, 12, 3);
        p.G('#fff2a0', gx + 1, gy, 4, 1);
      }
    }
    const dx = x + Math.floor(w / 2);
    const dy = y + 10;
    for (let i = 0; i < 5; i++) p.G(i % 2 ? '#aef4ff' : '#ffffff', dx - 4 + i, dy - Math.abs(2 - i) + 2, 1, 4 - Math.abs(2 - i));
    p.twinkle({ x: dx - 1, y: dy, w: 2, h: 2, colors: ['#ffffff', 'rgba(0,0,0,0)'], period: 1.8, phase: hash2(x, y, seed), duty: 0.15 });
    p.R('rgba(255,255,255,0.45)', x + 8, y + 4, 2, h - 22);
    p.light(dx, y + h / 2, 44, '#ffd23d', 0.55);
  },
  crate(p, x, y, w, h, c, seed) {
    block(p, x + 2, y + 2, w - 4, h - 3, 12, c.wood, c.woodDark, c.woodHi);
    for (let py = y + 8; py < y + h - 16; py += 7) p.R(c.woodDark, x + 3, py, w - 6, 1);
    const span = w - 12;
    const rise = h - 22;
    for (let i = 0; i <= span; i++) {
      p.R(c.woodDark, x + 6 + i, y + 5 + Math.round((i * rise) / span), 2, 1);
      p.R(c.woodDark, x + 6 + i, y + 5 + rise - Math.round((i * rise) / span), 2, 1);
    }
    for (const [cx, cy] of [[x + 3, y + 3], [x + w - 7, y + 3]]) p.R(c.metalHi, cx, cy, 4, 4);
    p.R(c.accent, x + 8, y + h - 9, 14, 3);
    p.R(INK, x + 10, y + h - 8, 2, 1);
  },
  generator(p, x, y, w, h, c, seed) {
    block(p, x + 2, y + 4, w - 4, h - 5, 14, c.metal, c.metalDark, c.metalHi);
    const cx = x + Math.floor(w / 2);
    const cy = y + 18;
    ellipse(p, INK, cx, cy, 13, 11);
    ellipse(p, '#1e1e28', cx, cy, 12, 10);
    for (let i = -8; i <= 8; i += 3) p.R(c.metalDark, cx - 11, cy + i, 22, 1);
    ellipse(p, '#ffb020', cx, cy, 3, 3, true);
    p.twinkle({ x: cx - 1, y: cy - 1, w: 2, h: 2, colors: ['#ffffff', '#ffb020'], period: 0.4, phase: 0, duty: 0.5 });
    for (let i = 0; i < w - 8; i += 6) {
      p.R('#ffc23d', x + 4 + i, y + h - 11, 3, 5);
      p.R('#181818', x + 7 + i, y + h - 11, 3, 5);
    }
    p.G('#ff3b5c', x + w - 9, y + 6, 4, 3);
    p.twinkle({ x: x + w - 9, y: y + 6, w: 4, h: 3, colors: ['#ff3b5c', '#3a0810'], period: 1.1, phase: hash2(x, y, seed), duty: 0.5 });
    p.light(cx, cy + 10, 48, '#ffb020', 0.5);
  },
};

export function drawProp(painter, prop, theme, room) {
  const x = prop.tileX * 32;
  const y = prop.tileY * 32;
  const w = prop.width * 32;
  const h = prop.height * 32;
  const seed = (prop.tileX * 31 + prop.tileY * 17) | 0;
  const draw = PROPS[prop.kind];
  if (draw) draw(painter, x, y, w, h, theme.prop, seed, room);
  else block(painter, x + 2, y + 2, w - 4, h - 4, 6, theme.prop.metal, theme.prop.metalDark, theme.prop.metalHi);
}
