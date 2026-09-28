// Pre-renders a generated facility at one pixel per world unit (32 px tiles):
// a base colour layer, an emissive layer that becomes blurred bloom, and
// baked light sources (lamps, windows, screens) for the dynamic light map.

import { ROOM_HEIGHT_TILES, ROOM_WIDTH_TILES, TILE_DOOR, TILE_WALL } from '../core/config.js';
import { hash2, makeCanvas } from '../engine/draw.js';
import { drawProp } from './props.js';

export const TILE_PX = 32;

export class Painter {
  constructor(width, height) {
    [this.canvas, this.ctx] = makeCanvas(width, height);
    [this.emitCanvas, this.emit] = makeCanvas(width, height);
    this.lights = [];
    this.twinkles = [];
  }

  R(color, x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, w, h);
  }

  // Emissive: painted on the base and into the bloom source.
  G(color, x, y, w, h) {
    if (w <= 0 || h <= 0) return;
    this.ctx.fillStyle = color;
    this.ctx.fillRect(x, y, w, h);
    this.emit.fillStyle = color;
    this.emit.fillRect(x, y, w, h);
  }

  light(x, y, radius, color, strength = 1) {
    this.lights.push({ x, y, radius, color, strength });
  }

  twinkle(entry) {
    this.twinkles.push(entry);
  }
}

// ------------------------------------------------------------ materials
function rng(tx, ty, salt) {
  return hash2(tx * 7 + salt * 13, ty * 11 - salt * 5, salt * 31 + 7);
}

const FLOORS = {
  office(p, x, y, tx, ty) {
    const tones = ['#6d4628', '#7a5130', '#86593a', '#63401f', '#734a2a'];
    for (let row = 0; row < 4; row++) {
      const py = y + row * 8;
      const offset = (ty * 4 + row) % 2 ? 16 : 0;
      for (let local = -offset; local < 32; local += 32) {
        const start = Math.max(0, local);
        const end = Math.min(32, local + 32);
        const plank = Math.floor((tx * 32 + local) / 32);
        p.R(tones[Math.floor(hash2(plank, ty * 4 + row, 3) * tones.length)], x + start, py, end - start, 8);
        if (local >= 0) p.R('#3e2614', x + local, py, 1, 8);
      }
      p.R('#9a6c46', x, py, 32, 1);
      p.R('#4a2e18', x, py + 7, 32, 1);
      for (let i = 0; i < 3; i++) p.R('#5a381e', x + Math.floor(rng(tx, ty * 4 + row, i) * 30), py + 3 + (i % 2), 3, 1);
    }
  },
  lounge(p, x, y, tx, ty) {
    p.R('#561a2c', x, y, 32, 32);
    for (let i = 0; i < 32; i++) {
      const a = (i + tx * 32 + ty * 32) % 16;
      p.R('#6c2238', x + i, y + a, 1, 1);
      p.R('#6c2238', x + i, y + 15 - a, 1, 1);
      p.R('#6c2238', x + i, y + 16 + a, 1, 1);
      p.R('#6c2238', x + i, y + 31 - a, 1, 1);
    }
    for (const [dx, dy] of [[8, 8], [24, 24], [8, 24], [24, 8]]) p.R('#c39a3c', x + dx, y + dy, 1, 1);
    for (let i = 0; i < 5; i++) p.R('#4a1424', x + Math.floor(rng(tx, ty, i) * 31), y + Math.floor(rng(ty, tx, i) * 31), 1, 1);
  },
  lab(p, x, y, tx, ty) {
    for (let sy = 0; sy < 2; sy++) {
      for (let sx = 0; sx < 2; sx++) {
        const px = x + sx * 16;
        const py = y + sy * 16;
        const tint = rng(tx * 2 + sx, ty * 2 + sy, 1) > 0.85 ? '#9ab6c4' : '#a8c2ce';
        p.R('#6f8e9c', px, py, 16, 16);
        p.R(tint, px + 1, py + 1, 15, 15);
        p.R('#cfe2ec', px + 1, py + 1, 15, 1);
        p.R('#cfe2ec', px + 1, py + 1, 1, 15);
        p.R('#9cb8c6', px + 1, py + 15, 15, 1);
        p.R('#f4fbff', px + 3, py + 3, 3, 1);
      }
    }
  },
  server(p, x, y, tx, ty) {
    p.R('#10151f', x, y, 32, 32);
    p.R('#1c2638', x + 1, y + 1, 31, 31);
    p.R('#2a3854', x + 1, y + 1, 31, 1);
    for (let py = 4; py < 30; py += 4) for (let px = 4; px < 30; px += 4) p.R('#121a28', x + px, y + py, 2, 2);
    if (tx % 3 === 1) {
      p.R('#0a0f18', x + 14, y, 4, 32);
      p.G('#1560a0', x + 15, y, 2, 32);
      if ((ty + tx) % 2 === 0) {
        p.G('#6fe5ff', x + 15, y + 12, 2, 3);
        p.twinkle({ x: x + 15, y: y + 12, w: 2, h: 3, colors: ['#e8ffff', '#6fe5ff'], period: 1.4, phase: rng(tx, ty, 9), duty: 0.2 });
      }
    }
  },
  security(p, x, y, tx, ty) {
    const dark = (tx + ty) % 2 === 0;
    p.R('#170a0d', x, y, 32, 32);
    p.R(dark ? '#2b1419' : '#341a20', x + 1, y + 1, 31, 31);
    p.R(dark ? '#3c2128' : '#46262e', x + 1, y + 1, 31, 1);
    p.R(dark ? '#3c2128' : '#46262e', x + 1, y + 1, 1, 31);
    if (rng(tx, ty, 4) > 0.82) {
      for (let i = 0; i < 3; i++) {
        for (let k = 0; k < 6; k++) p.R('#8a1c2c', x + 8 + i * 6 + k % 3, y + 13 + k, 2, 1);
      }
    }
  },
  vault(p, x, y, tx, ty) {
    for (let sy = 0; sy < 2; sy++) {
      for (let sx = 0; sx < 2; sx++) {
        const px = x + sx * 16;
        const py = y + sy * 16;
        p.R('#3e2c0e', px, py, 16, 16);
        p.R(rng(tx * 2 + sx, ty * 2 + sy, 2) > 0.5 ? '#7c5c22' : '#866428', px + 1, py + 1, 14, 14);
        p.R('#b89040', px + 1, py + 1, 14, 1);
        p.R('#b89040', px + 1, py + 1, 1, 14);
        p.R('#56401a', px + 1, py + 14, 14, 1);
        for (const [rx, ry] of [[3, 3], [12, 3], [3, 12], [12, 12]]) {
          p.R('#e0c070', px + rx, py + ry, 1, 1);
          p.R('#4a3610', px + rx + 1, py + ry + 1, 1, 1);
        }
      }
    }
  },
  utility(p, x, y, tx, ty, level) {
    p.R('#46464c', x, y, 32, 32);
    for (let i = 0; i < 18; i++) {
      p.R(rng(tx, ty, i) > 0.5 ? '#525258' : '#3c3c42', x + Math.floor(rng(tx, ty, i + 30) * 31), y + Math.floor(rng(ty, tx, i + 60) * 31), 1 + (i % 2), 1);
    }
    if (rng(tx, ty, 5) > 0.8) {
      for (let i = 0; i < 9; i++) p.R('#2e2e33', x + 6 + i + Math.floor(Math.sin(i) * 2), y + 10 + i, 2, 1);
    }
    if (rng(tx, ty, 6) > 0.86) {
      p.R('#2b2b30', x + 10, y + 16, 12, 6);
      p.R('#232328', x + 12, y + 17, 8, 4);
    }
    const wallAbove = isWall(level, tx, ty - 1);
    if (wallAbove) {
      for (let i = -8; i < 32; i += 8) {
        for (let k = 0; k < 4; k++) {
          p.R('#e0b020', x + Math.max(0, i + k), y + 3 + k, Math.min(4, 32 - Math.max(0, i + k)), 1);
        }
      }
      p.R('#1c1c1c', x, y + 2, 32, 1);
      p.R('#1c1c1c', x, y + 7, 32, 1);
    }
  },
  corridor(p, x, y, tx, ty) {
    p.R('#1f2432', x, y, 32, 32);
    p.R('#2c3346', x + 1, y + 1, 31, 31);
    p.R('#3a4460', x + 1, y + 1, 31, 1);
    p.R('#3a4460', x + 1, y + 1, 1, 31);
    p.R('#242a3a', x + 1, y + 31, 31, 1);
    if ((tx + ty) % 2 === 0) {
      p.R('#151822', x + 14, y + 14, 4, 4);
      p.G('#4a8aff', x + 15, y + 15, 2, 2);
    }
  },
  extraction(p, x, y, tx, ty) {
    p.R('#0c2622', x, y, 32, 32);
    p.R('#123430', x + 1, y + 1, 31, 31);
    p.R('#1c4a44', x + 1, y + 1, 31, 1);
    p.R('#1c4a44', x + 1, y + 1, 1, 31);
    if ((tx + ty) % 2 === 0) p.G('#1a6a4a', x + 15, y + 15, 2, 2);
  },
};

export function isWall(level, tx, ty) {
  const grid = level.grid;
  if (tx < 0 || ty < 0 || tx >= grid.width || ty >= grid.height) return true;
  return grid.get(tx, ty) === TILE_WALL;
}

export function roomAt(level, tx, ty) {
  const columns = Math.max(...level.rooms.map((room) => room.column)) + 1;
  const rows = Math.max(...level.rooms.map((room) => room.row)) + 1;
  const col = Math.min(columns - 1, Math.max(0, Math.floor(tx / ROOM_WIDTH_TILES)));
  const row = Math.min(rows - 1, Math.max(0, Math.floor(ty / ROOM_HEIGHT_TILES)));
  return level.rooms[row * columns + col];
}

// ---------------------------------------------------------------- walls
function paintWall(p, theme, level, x, y, tx, ty) {
  const w = theme.wall;
  const below = !isWall(level, tx, ty + 1);
  const above = !isWall(level, tx, ty - 1);
  const left = !isWall(level, tx - 1, ty);
  const right = !isWall(level, tx + 1, ty);
  const cap = below ? 12 : 32;
  p.R(w.top, x, y, 32, cap);
  // Cap texture: tech grooves.
  for (let gy = 4; gy < cap - 2; gy += 8) p.R(w.topLo, x + 2, y + gy, 28, 1);
  for (let i = 0; i < 4; i++) p.R(w.topHi, x + Math.floor(rng(tx, ty, i) * 30), y + 2 + Math.floor(rng(ty, tx, i) * (cap - 4)), 2, 1);
  if (above) {
    p.R(w.topHi, x, y, 32, 2);
    if (theme.capGlow) p.G(w.trim, x, y, 32, 1);
  }
  if (left) {
    p.R(w.topLo, x, y, 2, cap);
    if (theme.capGlow) p.G(w.trim, x, y, 1, cap);
  }
  if (right) {
    p.R(w.topLo, x + 30, y, 2, cap);
    if (theme.capGlow) p.G(w.trim, x + 31, y, 1, cap);
  }
  if (!below) return;
  p.R(w.topHi, x, y + 11, 32, 1);
  p.R(w.faceHi, x, y + 12, 32, 2);
  p.R(w.face, x, y + 14, 32, 15);
  p.R(w.faceLo, x, y + 27, 32, 2);
  p.R(w.base, x, y + 29, 32, 3);
  p.R(w.faceLo, x + (tx % 2 ? 0 : 16), y + 14, 1, 13);
  p.G(w.trim, x, y + 16, 32, 1);
  if (theme.id === 'core' || theme.id === 'neon') p.G(w.trim2, x, y + 26, 32, 1);
  decorateFace(p, theme, x, y, tx, ty);
}

function decorateFace(p, theme, x, y, tx, ty) {
  const r = rng(tx, ty, 21);
  const w = theme.wall;
  switch (theme.id) {
    case 'skyline': {
      if (r > 0.45) {
        p.R('#060812', x + 3, y + 18, 26, 9);
        p.R('#0c1430', x + 4, y + 19, 24, 7);
        for (let i = 0; i < 12; i++) {
          const bx = x + 4 + Math.floor(rng(tx, ty, i + 40) * 22);
          const bh = 2 + Math.floor(rng(ty, tx, i + 40) * 5);
          p.R('#141c3c', bx, y + 26 - bh, 3, bh);
          if (rng(tx, ty, i + 70) > 0.5) p.G(rng(tx, ty, i) > 0.5 ? '#ffd27a' : '#7ad8ff', bx + 1, y + 26 - bh + 1, 1, 1);
        }
        p.R('#3a4468', x + 15, y + 18, 1, 9);
        p.light(x + 16, y + 44, 40, '#6a90ff', 0.35);
      } else if (r < 0.2) {
        p.R('#1a1a24', x + 13, y + 19, 6, 4);
        p.G('#ffd28a', x + 14, y + 22, 4, 2);
        p.light(x + 16, y + 40, 56, '#ffc070', 0.7);
      }
      break;
    }
    case 'neon': {
      if (r > 0.6) {
        const color = r > 0.8 ? '#ff4fd8' : '#29e0ff';
        const shape = Math.floor(rng(tx, ty, 5) * 3);
        if (shape === 0) {
          for (let i = 0; i < 6; i++) p.G(color, x + 10 + i, y + 19 + Math.abs(3 - i), 2, 1);
        } else if (shape === 1) {
          p.G(color, x + 9, y + 19, 14, 1);
          p.G(color, x + 9, y + 24, 14, 1);
          p.G(color, x + 9, y + 19, 1, 6);
          p.G(color, x + 22, y + 19, 1, 6);
        } else {
          for (let i = 0; i < 5; i++) p.G(color, x + 8 + i * 4, y + 20 + (i % 2) * 3, 2, 2);
        }
        p.light(x + 16, y + 42, 60, color, 0.8);
        p.twinkle({ x: x + 8, y: y + 18, w: 16, h: 8, colors: ['rgba(0,0,0,0)', 'rgba(0,0,0,0.55)'], period: 3 + r * 4, phase: r, duty: 0.94 });
      }
      break;
    }
    case 'greenhouse': {
      if (r > 0.35) {
        for (let i = 0; i < 6; i++) {
          const vx = x + Math.floor(rng(tx, ty, i + 3) * 30);
          const length = 4 + Math.floor(rng(ty, tx, i + 3) * 16);
          for (let k = 0; k < length; k++) p.R(k % 3 ? '#3a8a3a' : '#5ad65a', vx + Math.round(Math.sin(k / 2 + i) * 1), y + 12 + k, 1, 1);
          if (length > 12) p.R('#6ae86a', vx - 1, y + 12 + length, 3, 2);
        }
        if (r > 0.82) {
          p.G('#b8ff5a', x + 8, y + 24, 2, 2);
          p.G('#5affd8', x + 20, y + 22, 2, 2);
          p.light(x + 16, y + 40, 44, '#9aff6a', 0.55);
        }
      }
      break;
    }
    case 'cryo': {
      for (let i = 0; i < 8; i++) {
        const length = 1 + Math.floor(rng(tx, ty, i + 11) * 5);
        p.R('#f2faff', x + 2 + i * 4, y + 29, 1, length);
        p.R('#c8e8ff', x + 2 + i * 4, y + 29 + length, 1, 1);
      }
      if (r > 0.65) {
        p.R('#2a4a6a', x + 6, y + 18, 20, 7);
        for (let i = 0; i < 5; i++) p.G('#aef4ff', x + 8 + i * 4, y + 20, 2, 3);
        p.light(x + 16, y + 42, 48, '#9ae8ff', 0.6);
      }
      break;
    }
    case 'foundry': {
      if (r > 0.62) {
        p.R('#1a0e08', x + 6, y + 18, 20, 9);
        for (let i = 0; i < 4; i++) p.G(i % 2 ? '#ff6a1a' : '#ffb020', x + 8 + i * 4, y + 20, 3, 5);
        p.light(x + 16, y + 44, 70, '#ff7a2a', 0.95);
        p.twinkle({ x: x + 8, y: y + 20, w: 15, h: 5, colors: ['rgba(255,220,120,0.5)', 'rgba(0,0,0,0)'], period: 0.5 + r, phase: r, duty: 0.3 });
      } else if (r < 0.3) {
        p.R('#3a2618', x, y + 19, 32, 4);
        p.R('#6a4a30', x, y + 19, 32, 1);
        p.R('#24160e', x, y + 22, 32, 1);
        for (let i = 4; i < 32; i += 12) p.R('#8a6040', x + i, y + 18, 3, 6);
      }
      break;
    }
    case 'core': {
      if (r > 0.4) {
        p.R('#021008', x + 4, y + 18, 24, 7);
        for (let i = 0; i < 10; i++) {
          const color = rng(tx, ty, i) > 0.8 ? '#eaffea' : '#3dff8f';
          const lx = x + 5 + (i % 5) * 5;
          const ly = y + 19 + Math.floor(i / 5) * 3;
          p.G(color, lx, ly, 2, 1);
          p.twinkle({ x: lx, y: ly, w: 2, h: 1, colors: ['#021008', color], period: 0.6 + rng(tx, ty, i + 5) * 2, phase: rng(ty, tx, i), duty: 0.35 });
        }
        p.light(x + 16, y + 40, 44, '#3dff8f', 0.45);
      }
      break;
    }
    default:
      break;
  }
  if (w.lamp && r > 0.2 && r < 0.3) p.light(x + 16, y + 40, 50, w.lamp, 0.5);
}

function paintDoor(p, theme, level, x, y, tx, ty) {
  const horizontal = isWall(level, tx - 1, ty) && isWall(level, tx + 1, ty);
  p.R('#101218', x, y, 32, 32);
  p.R('#262a36', x + 2, y + 2, 28, 28);
  for (let i = 4; i < 28; i += 4) p.R('#1c1f28', horizontal ? x + 3 : x + i, horizontal ? y + i : y + 3, horizontal ? 26 : 1, horizontal ? 1 : 26);
  const frame = theme.door.frame;
  if (horizontal) {
    p.R(theme.wall.faceLo, x, y, 4, 32);
    p.R(theme.wall.faceLo, x + 28, y, 4, 32);
    p.R(frame, x + 1, y, 2, 32);
    p.R(frame, x + 29, y, 2, 32);
    p.G(theme.door.light, x + 2, y + 16, 1, 3);
    p.G(theme.door.light, x + 29, y + 16, 1, 3);
  } else {
    p.R(theme.wall.faceLo, x, y, 32, 4);
    p.R(theme.wall.faceLo, x, y + 28, 32, 4);
    p.R(frame, x, y + 1, 32, 2);
    p.R(frame, x, y + 29, 32, 2);
    p.G(theme.door.light, x + 15, y + 2, 3, 1);
    p.G(theme.door.light, x + 15, y + 29, 3, 1);
  }
  return horizontal ? 'h' : 'v';
}

// Ambient occlusion and wall reflections on floors.
function floorShading(p, theme, level, x, y, tx, ty) {
  if (isWall(level, tx, ty - 1)) {
    p.ctx.fillStyle = 'rgba(0,0,0,0.42)';
    p.ctx.fillRect(x, y, 32, 3);
    p.ctx.fillStyle = 'rgba(0,0,0,0.22)';
    p.ctx.fillRect(x, y + 3, 32, 3);
    if (theme.reflect) {
      p.ctx.fillStyle = theme.reflect;
      p.ctx.fillRect(x, y + 8, 32, 1);
    }
  }
  if (isWall(level, tx - 1, ty)) {
    p.ctx.fillStyle = 'rgba(0,0,0,0.3)';
    p.ctx.fillRect(x, y, 3, 32);
  }
  if (isWall(level, tx + 1, ty)) {
    p.ctx.fillStyle = 'rgba(0,0,0,0.18)';
    p.ctx.fillRect(x + 30, y, 2, 32);
  }
}

function floorDecal(p, theme, x, y, tx, ty) {
  const r = rng(tx, ty, 77);
  const ox = Math.floor(rng(tx, ty, 78) * 18) + 4;
  const oy = Math.floor(rng(ty, tx, 79) * 18) + 4;
  switch (theme.id) {
    case 'cryo':
      if (r > 0.55) {
        for (let i = 0; i < 12; i++) {
          p.R(i % 3 ? '#e8f6ff' : '#ffffff', x + ox + Math.floor(rng(tx + i, ty, 80) * 10) - 5, y + oy + Math.floor(rng(ty, tx + i, 81) * 6) - 3, 1 + (i % 2), 1);
        }
      }
      break;
    case 'greenhouse':
      if (r > 0.7) {
        for (let i = 0; i < 7; i++) p.R(i % 2 ? '#3f8a3a' : '#5ab04a', x + ox + (i % 4) * 2, y + oy + Math.floor(i / 2), 3, 1);
      } else if (r < 0.1) {
        p.R('#6ab83a', x + ox, y + oy, 2, 3);
        p.R('#8ad84a', x + ox + 1, y + oy - 1, 2, 1);
      }
      break;
    case 'foundry':
      if (r > 0.82) {
        for (let i = 0; i < 8; i++) p.G(i % 3 ? '#ff6a1a' : '#ffb020', x + ox + i, y + oy + Math.round(Math.sin(i * 1.3) * 2), 1, 1);
        p.light(x + ox + 4, y + oy, 20, '#ff6a1a', 0.3);
      } else if (r < 0.2) {
        p.ctx.fillStyle = 'rgba(0,0,0,0.25)';
        p.ctx.fillRect(x + ox - 3, y + oy - 2, 9, 5);
      }
      break;
    case 'neon':
      if (r > 0.7) {
        for (let i = 0; i < 4; i++) p.R(['#ff4fd8', '#29e0ff', '#ffe23d', '#7aff6a'][i], x + Math.floor(rng(tx, ty, 90 + i) * 28) + 2, y + Math.floor(rng(ty, tx, 94 + i) * 28) + 2, 1, 1);
      }
      break;
    case 'core':
      if (tx % 4 === 2) {
        p.R('#051a10', x + 20, y, 3, 32);
        p.R('#0c3a22', x + 21, y, 1, 32);
      }
      break;
    case 'skyline':
      if (r > 0.9) {
        p.R('#e6e6f2', x + ox, y + oy, 6, 5);
        p.R('#a0a0b8', x + ox + 1, y + oy + 1, 4, 1);
      }
      break;
    default:
      break;
  }
}

// Blur the emissive layer at quarter resolution into a bloom texture.
function buildGlow(emitCanvas) {
  const scale = 4;
  const [small, sctx] = makeCanvas(Math.ceil(emitCanvas.width / scale), Math.ceil(emitCanvas.height / scale));
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(emitCanvas, 0, 0, small.width, small.height);
  const image = sctx.getImageData(0, 0, small.width, small.height);
  const { data, width, height } = image;
  const buffer = new Float32Array(data.length);
  for (let i = 0; i < data.length; i++) buffer[i] = data[i];
  const temp = new Float32Array(data.length);
  const radius = 2;
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < 4; c++) {
          let sum = 0;
          for (let k = -radius; k <= radius; k++) {
            const xx = Math.min(width - 1, Math.max(0, x + k));
            sum += buffer[(y * width + xx) * 4 + c];
          }
          temp[(y * width + x) * 4 + c] = sum / (radius * 2 + 1);
        }
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        for (let c = 0; c < 4; c++) {
          let sum = 0;
          for (let k = -radius; k <= radius; k++) {
            const yy = Math.min(height - 1, Math.max(0, y + k));
            sum += temp[(yy * width + x) * 4 + c];
          }
          buffer[(y * width + x) * 4 + c] = sum / (radius * 2 + 1);
        }
      }
    }
  }
  for (let i = 0; i < data.length; i += 4) {
    const alpha = buffer[i + 3] / 255;
    const boost = Math.min(1, alpha * 2.2);
    data[i] = alpha > 0 ? Math.min(255, buffer[i] / alpha) : 0;
    data[i + 1] = alpha > 0 ? Math.min(255, buffer[i + 1] / alpha) : 0;
    data[i + 2] = alpha > 0 ? Math.min(255, buffer[i + 2] / alpha) : 0;
    data[i + 3] = Math.round(boost * 255);
  }
  sctx.putImageData(image, 0, 0);
  return { canvas: small, scale };
}

export function prerenderLevel(level, theme) {
  const grid = level.grid;
  const painter = new Painter(grid.width * 32, grid.height * 32);
  const doors = [];
  for (let ty = 0; ty < grid.height; ty++) {
    for (let tx = 0; tx < grid.width; tx++) {
      const x = tx * 32;
      const y = ty * 32;
      const cell = grid.get(tx, ty);
      if (cell === TILE_WALL) paintWall(painter, theme, level, x, y, tx, ty);
      else if (cell === TILE_DOOR) doors.push({ tx, ty, orientation: paintDoor(painter, theme, level, x, y, tx, ty), open: 0 });
      else {
        const role = roomAt(level, tx, ty).role;
        (FLOORS[role] || FLOORS.corridor)(painter, x, y, tx, ty, level);
        floorShading(painter, theme, level, x, y, tx, ty);
      }
    }
  }
  // Sector mood: a colour wash over the floors and scattered floor decals.
  const wash = theme.floorWash;
  for (let ty = 0; ty < grid.height; ty++) {
    for (let tx = 0; tx < grid.width; tx++) {
      if (grid.get(tx, ty) === TILE_WALL) continue;
      if (wash) {
        painter.ctx.globalCompositeOperation = wash.mode || 'source-over';
        painter.ctx.globalAlpha = wash.alpha;
        painter.ctx.fillStyle = wash.color;
        painter.ctx.fillRect(tx * 32, ty * 32, 32, 32);
        painter.ctx.globalCompositeOperation = 'source-over';
        painter.ctx.globalAlpha = 1;
      }
      if (grid.get(tx, ty) !== TILE_DOOR) floorDecal(painter, theme, tx * 32, ty * 32, tx, ty);
    }
  }
  for (const prop of level.props) drawProp(painter, prop, theme, roomAt(level, prop.tileX, prop.tileY));
  return {
    canvas: painter.canvas,
    glow: buildGlow(painter.emitCanvas),
    lights: painter.lights,
    twinkles: painter.twinkles,
    doors,
  };
}

// Top-down overview used by the map selector and the HUD minimap.
const MINIMAP_ROLE = {
  office: '#7a5130', lounge: '#6c2238', lab: '#9cb8c6', server: '#26365a', security: '#46262e',
  vault: '#9a7430', utility: '#56565c', corridor: '#343c52', extraction: '#1a5a4a',
};

export function renderMinimap(level, theme, cell = 3) {
  const grid = level.grid;
  const [canvas, ctx] = makeCanvas(grid.width * cell, grid.height * cell);
  const blocked = new Set();
  for (const prop of level.props) {
    for (let dx = 0; dx < prop.width; dx++) for (let dy = 0; dy < prop.height; dy++) blocked.add((prop.tileY + dy) * grid.width + prop.tileX + dx);
  }
  for (let ty = 0; ty < grid.height; ty++) {
    for (let tx = 0; tx < grid.width; tx++) {
      const value = grid.get(tx, ty);
      let color;
      if (value === TILE_WALL) color = theme.wall.top;
      else if (value === TILE_DOOR) color = theme.door.light;
      else {
        color = MINIMAP_ROLE[roomAt(level, tx, ty).role] || '#343c52';
        if (blocked.has(ty * grid.width + tx)) color = '#0e0e16';
      }
      ctx.fillStyle = color;
      ctx.fillRect(tx * cell, ty * cell, cell, cell);
    }
  }
  return canvas;
}
