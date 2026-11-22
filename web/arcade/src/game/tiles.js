// High-resolution (2x = 64 px/tile) richly detailed Architectural Noir facility
// pre-renderer: distinct room-role floor materials (carpet inlays, lab tiles,
// server raised grating & fiber conduits, bolted vault plates, security caution
// strips, corridor runner plates & floor grates), multi-layer 3/4 walls with
// corner pillars, wall sconces casting light pools, floor cables, and cleaned
// environment-atlas props inside exact collision footprints.

import { TILE_DOOR, TILE_SIZE, TILE_WALL } from '../core/config.js';
import { hash2, makeCanvas } from '../engine/draw.js';
import { sprites } from './sprites.js';

export const TILE_PX = TILE_SIZE;
export const BAKE_SCALE = 2;

function isWall(level, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= level.grid.width || ty >= level.grid.height) return true;
  return level.grid.cells[ty * level.grid.width + tx] === TILE_WALL;
}

function isDoor(level, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= level.grid.width || ty >= level.grid.height) return false;
  return level.grid.cells[ty * level.grid.width + tx] === TILE_DOOR;
}

function roomAt(level, tx, ty) {
  for (const room of level.rooms) {
    if (tx >= room.x && tx < room.x + room.width && ty >= room.y && ty < room.y + room.height) return room;
  }
  return null;
}

function drawFloorVent(ctx, x, y) {
  ctx.fillStyle = 'rgba(0,0,0,0.42)';
  ctx.fillRect(x + 5, y + 6, 22, 20);
  ctx.strokeStyle = 'rgba(255,255,255,0.14)';
  ctx.lineWidth = 0.8;
  ctx.strokeRect(x + 5.4, y + 6.4, 21.2, 19.2);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  for (let sy = y + 9; sy < y + 24; sy += 3) ctx.fillRect(x + 7, sy, 18, 1.2);
}

export function prerenderLevel(level, theme) {
  const worldW = level.grid.width * TILE_PX;
  const worldH = level.grid.height * TILE_PX;
  const [canvas, ctx] = makeCanvas(worldW * BAKE_SCALE, worldH * BAKE_SCALE);
  ctx.scale(BAKE_SCALE, BAKE_SCALE);

  const doors = [];
  const twinkles = [];
  const lights = [];

  // 1. Rich room-role floor materials & architectural slab craftsmanship
  for (let ty = 0; ty < level.grid.height; ty++) {
    for (let tx = 0; tx < level.grid.width; tx++) {
      const cell = level.grid.cells[ty * level.grid.width + tx];
      const wx = tx * TILE_PX;
      const wy = ty * TILE_PX;
      if (cell === TILE_WALL) continue;

      const room = roomAt(level, tx, ty);
      const role = room ? room.role : 'corridor';
      const base = theme.floor[role] || theme.floor.corridor;
      ctx.fillStyle = base;
      ctx.fillRect(wx, wy, TILE_PX, TILE_PX);

      // Subtle architectural slab variation
      const h = hash2(tx * 7, ty * 11, level.seed);
      if (h > 0.64) {
        ctx.fillStyle = 'rgba(255,255,255,0.028)';
        ctx.fillRect(wx, wy, TILE_PX, TILE_PX);
      } else if (h < 0.24) {
        ctx.fillStyle = 'rgba(0,0,0,0.065)';
        ctx.fillRect(wx, wy, TILE_PX, TILE_PX);
      }

      // Role-specific rich floor textures
      if (role === 'office' || role === 'lounge') {
        // Subtle 2-plank architectural slate & inset woven carpet inside room interior
        ctx.strokeStyle = theme.gridLine;
        ctx.lineWidth = 0.65;
        ctx.strokeRect(wx + 0.3, wy + 0.3, TILE_PX - 0.6, TILE_PX - 0.6);
        if (room && tx > room.x + 1 && tx < room.x + room.width - 2 && ty > room.y + 1 && ty < room.y + room.height - 2) {
          ctx.fillStyle = theme.rug || 'rgba(255,255,255,0.04)';
          ctx.fillRect(wx, wy, TILE_PX, TILE_PX);
          // Subtle woven texture lines
          ctx.fillStyle = 'rgba(255,255,255,0.03)';
          for (let ry = 2; ry < TILE_PX; ry += 4) ctx.fillRect(wx, wy + ry, TILE_PX, 1);
          // Crisp woven carpet border edges
          ctx.fillStyle = 'rgba(255,255,255,0.11)';
          if (tx === room.x + 2) ctx.fillRect(wx, wy, 1.5, TILE_PX);
          if (tx === room.x + room.width - 3) ctx.fillRect(wx + TILE_PX - 1.5, wy, 1.5, TILE_PX);
          if (ty === room.y + 2) ctx.fillRect(wx, wy, TILE_PX, 1.5);
          if (ty === room.y + room.height - 3) ctx.fillRect(wx, wy + TILE_PX - 1.5, TILE_PX, 1.5);
        }
      } else if (role === 'server') {
        // Raised perforated data-center tile grid + recessed fiber trays
        ctx.strokeStyle = 'rgba(255,255,255,0.08)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(wx + 0.4, wy + 0.4, TILE_PX - 0.8, TILE_PX - 0.8);
        ctx.fillStyle = 'rgba(0,0,0,0.20)';
        for (let py = 5; py < 28; py += 6) {
          for (let px = 5; px < 28; px += 6) ctx.fillRect(wx + px, wy + py, 2.2, 2.2);
        }
        if (tx % 3 === 1) {
          ctx.fillStyle = 'rgba(0,0,0,0.34)';
          ctx.fillRect(wx + 12, wy, 8, TILE_PX);
          ctx.fillStyle = 'rgba(126,196,232,0.28)';
          ctx.fillRect(wx + 14.5, wy, 1.2, TILE_PX);
          ctx.fillStyle = 'rgba(230,178,76,0.20)';
          ctx.fillRect(wx + 17, wy, 1, TILE_PX);
        }
      } else if (role === 'lab') {
        // Crisp 2x2 laboratory ceramic tiles with subtle specular corner highlight
        ctx.strokeStyle = 'rgba(215,240,248,0.085)';
        ctx.lineWidth = 0.65;
        for (let sy = 0; sy < 2; sy++) {
          for (let sx = 0; sx < 2; sx++) {
            ctx.strokeRect(wx + sx * 16 + 0.35, wy + sy * 16 + 0.35, 15.3, 15.3);
          }
        }
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(wx + 2, wy + 2, 4, 1);
        ctx.fillRect(wx + 18, wy + 18, 4, 1);
      } else if (role === 'vault') {
        // Heavy armored steel floor plating with bolted rivets & brass perimeter accents
        ctx.strokeStyle = 'rgba(230,178,76,0.12)';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(wx + 0.5, wy + 0.5, TILE_PX - 1, TILE_PX - 1);
        ctx.fillStyle = 'rgba(230,178,76,0.24)';
        ctx.fillRect(wx + 3, wy + 3, 2, 2);
        ctx.fillRect(wx + 27, wy + 3, 2, 2);
        ctx.fillRect(wx + 3, wy + 27, 2, 2);
        ctx.fillRect(wx + 27, wy + 27, 2, 2);
        ctx.strokeStyle = 'rgba(255,255,255,0.045)';
        ctx.beginPath();
        ctx.moveTo(wx + 6, wy + 16); ctx.lineTo(wx + 26, wy + 16);
        ctx.stroke();
      } else if (role === 'security') {
        // High-contrast tactical dark tread tiles + subtle crimson perimeter stripe
        ctx.fillStyle = (tx + ty) % 2 === 0 ? 'rgba(255,255,255,0.025)' : 'rgba(0,0,0,0.05)';
        ctx.fillRect(wx, wy, TILE_PX, TILE_PX);
        ctx.strokeStyle = 'rgba(224,82,99,0.09)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(wx + 0.4, wy + 0.4, TILE_PX - 0.8, TILE_PX - 0.8);
        if (room && (tx === room.x + 1 || tx === room.x + room.width - 2 || ty === room.y + 1 || ty === room.y + room.height - 2)) {
          ctx.fillStyle = 'rgba(224,82,99,0.14)';
          ctx.fillRect(wx + 4, wy + 15, 24, 1.5);
        }
      } else if (role === 'extraction') {
        // Industrial extraction bay tiles with emerald safety border markings
        ctx.strokeStyle = 'rgba(82,199,140,0.14)';
        ctx.lineWidth = 0.75;
        ctx.strokeRect(wx + 0.4, wy + 0.4, TILE_PX - 0.8, TILE_PX - 0.8);
        ctx.fillStyle = 'rgba(82,199,140,0.08)';
        ctx.fillRect(wx + 2, wy + 2, 4, 1.5);
        ctx.fillRect(wx + 26, wy + 28.5, 4, 1.5);
      } else {
        // Corridor / utility deck plates with clean expansion joints & directional runner
        ctx.strokeStyle = theme.gridLine;
        ctx.lineWidth = 0.7;
        ctx.strokeRect(wx + 0.35, wy + 0.35, TILE_PX - 0.7, TILE_PX - 0.7);
        if (role === 'utility' && hash2(tx, ty, 19) > 0.82) {
          drawFloorVent(ctx, wx, wy);
        } else if (role === 'corridor' && hash2(tx, ty, 23) > 0.88 && !isDoor(level, tx, ty)) {
          drawFloorVent(ctx, wx, wy);
        }
      }

      // Subtle architectural caution threshold near doors
      if (isDoor(level, tx, ty - 1) || isDoor(level, tx, ty + 1) || isDoor(level, tx - 1, ty) || isDoor(level, tx + 1, ty)) {
        ctx.fillStyle = 'rgba(230,178,76,0.08)';
        ctx.fillRect(wx + 2, wy + 2, TILE_PX - 4, TILE_PX - 4);
      }

      // Grounded wall-base ambient occlusion shadows onto floor
      if (isWall(level, tx, ty - 1)) {
        const grad = ctx.createLinearGradient(0, wy, 0, wy + 12);
        grad.addColorStop(0, 'rgba(0,0,0,0.42)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, TILE_PX, 12);
      }
      if (isWall(level, tx - 1, ty)) {
        const grad = ctx.createLinearGradient(wx, 0, wx + 8, 0);
        grad.addColorStop(0, 'rgba(0,0,0,0.28)');
        grad.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(wx, wy, 8, TILE_PX);
      }

      if (cell === TILE_DOOR) {
        const horizontal = isWall(level, tx - 1, ty) || isWall(level, tx + 1, ty);
        doors.push({ tx, ty, orientation: horizontal ? 'h' : 'v', open: 0 });
        ctx.fillStyle = 'rgba(0,0,0,0.34)';
        if (horizontal) ctx.fillRect(wx + 1, wy + 11, TILE_PX - 2, 10);
        else ctx.fillRect(wx + 11, wy + 1, 10, TILE_PX - 2);
      }
    }
  }

  // 2. Subtle architectural room floor stencils + soft overhead ceiling light pools
  ctx.font = '700 7.5px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'top';
  for (const room of level.rooms) {
    if (room.role === 'corridor') continue;
    const rx = (room.x + room.width * 0.5) * TILE_PX;
    const ry = (room.y + room.height * 0.5) * TILE_PX;
    const rad = Math.max(room.width, room.height) * TILE_PX * 0.52;
    const pool = ctx.createRadialGradient(rx, ry, 8, rx, ry, rad);
    pool.addColorStop(0, 'rgba(235,244,255,0.075)');
    pool.addColorStop(0.65, 'rgba(220,234,252,0.025)');
    pool.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = pool;
    ctx.fillRect(room.x * TILE_PX, room.y * TILE_PX, room.width * TILE_PX, room.height * TILE_PX);

    ctx.fillStyle = 'rgba(240,245,255,0.16)';
    ctx.fillText(room.role.toUpperCase(), room.x * TILE_PX + 8, room.y * TILE_PX + 7);
  }

  // 3. Floor power/data cable traces feeding every terminal cleanly from nearest wall
  ctx.strokeStyle = 'rgba(126,196,232,0.18)';
  ctx.lineWidth = 1.5;
  for (const t of level.terminals) {
    const tx = t.position[0];
    const ty = t.position[1];
    ctx.beginPath();
    ctx.moveTo(tx, ty + 4);
    ctx.lineTo(tx, ty - 26);
    ctx.stroke();
    // Soft warm terminal ambient floor glow baked onto floor
    const glow = ctx.createRadialGradient(tx, ty, 4, tx, ty, 54);
    glow.addColorStop(0, 'rgba(230,178,76,0.16)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(tx - 54, ty - 54, 108, 108);
  }

  // 4. Multi-layer 3/4 Architectural Walls with Structural Pillars, Glass Panes & Wall Sconces
  for (let ty = 0; ty < level.grid.height; ty++) {
    for (let tx = 0; tx < level.grid.width; tx++) {
      if (!isWall(level, tx, ty)) continue;
      const wx = tx * TILE_PX;
      const wy = ty * TILE_PX;
      const southFloor = ty + 1 < level.grid.height && !isWall(level, tx, ty + 1);
      const northFloor = ty - 1 >= 0 && !isWall(level, tx, ty - 1);
      const westFloor = tx - 1 >= 0 && !isWall(level, tx - 1, ty);
      const eastFloor = tx + 1 < level.grid.width && !isWall(level, tx + 1, ty);
      const corner = (southFloor || northFloor) && (westFloor || eastFloor);

      // Wall cap slab
      ctx.fillStyle = theme.wallCap;
      ctx.fillRect(wx, wy, TILE_PX, TILE_PX);

      if (southFloor) {
        // 3/4 architectural front elevation
        ctx.fillStyle = theme.wallFace;
        ctx.fillRect(wx, wy + 14, TILE_PX, TILE_PX - 14);
        // Recessed architectural panel inset
        ctx.fillStyle = theme.wallPanel || 'rgba(0,0,0,0.18)';
        ctx.fillRect(wx + 3, wy + 17, TILE_PX - 6, 10);
        // Crown bevel & cap seam
        ctx.fillStyle = theme.wallCrown;
        ctx.fillRect(wx, wy + 13.5, TILE_PX, 1.2);
        ctx.fillStyle = theme.wallJoint;
        ctx.fillRect(wx, wy + 14.8, TILE_PX, 1);
        // Baseboard kick-plate
        ctx.fillStyle = 'rgba(0,0,0,0.44)';
        ctx.fillRect(wx, wy + TILE_PX - 2.5, TILE_PX, 2.5);

        // Periodic subtle architectural wall sconces & glazed partitions
        const southRoom = roomAt(level, tx, ty + 1);
        if ((tx + ty * 3) % 4 === 1 && !corner) {
          // Recessed wall sconce bar casting warm downward light pool onto floor
          ctx.fillStyle = 'rgba(255,242,216,0.65)';
          ctx.fillRect(wx + 11, wy + 19, 10, 2);
          const sGrad = ctx.createRadialGradient(wx + 16, wy + 34, 2, wx + 16, wy + 44, 34);
          sGrad.addColorStop(0, theme.sconce || 'rgba(225,212,185,0.16)');
          sGrad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = sGrad;
          ctx.fillRect(wx - 18, wy + 28, 68, 52);
        } else if (southRoom && (southRoom.role === 'office' || southRoom.role === 'lab') && (tx % 3 === 0) && !corner) {
          // Subtle tinted architectural glass partition panel on office/lab walls
          ctx.fillStyle = 'rgba(110,165,205,0.22)';
          ctx.fillRect(wx + 4, wy + 17.5, TILE_PX - 8, 9);
          ctx.strokeStyle = 'rgba(180,220,248,0.26)';
          ctx.lineWidth = 0.7;
          ctx.strokeRect(wx + 4.3, wy + 17.8, TILE_PX - 8.6, 8.4);
          // Subtle diagonal glass reflection glint
          ctx.strokeStyle = 'rgba(230,245,255,0.18)';
          ctx.beginPath();
          ctx.moveTo(wx + 8, wy + 25.5); ctx.lineTo(wx + 14, wy + 18.5);
          ctx.stroke();
        }
      } else {
        // Solid roof/ceiling slab with crisp recessed architectural coffer
        ctx.fillStyle = 'rgba(10,13,18,0.34)';
        ctx.fillRect(wx + 2, wy + 2, TILE_PX - 4, TILE_PX - 4);
      }

      // Structural architectural pillar accents on exposed corners
      if (corner) {
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.fillRect(wx + 1, wy + 1, 4, 4);
        ctx.fillRect(wx + TILE_PX - 5, wy + 1, 4, 4);
      }

      // Crisp edge crowns facing open floor
      ctx.fillStyle = theme.wallCrown;
      if (northFloor) ctx.fillRect(wx, wy, TILE_PX, 1.2);
      if (westFloor) ctx.fillRect(wx, wy, 1.2, TILE_PX);
      if (eastFloor) ctx.fillRect(wx + TILE_PX - 1.2, wy, 1.2, TILE_PX);
    }
  }

  // 5. Cleaned Environment Atlas Props sorted back-to-front by bottom Y
  const sortedProps = [...level.props].sort((a, b) => (a.tileY + a.height) - (b.tileY + b.height));
  for (const prop of sortedProps) {
    const px = prop.tileX * TILE_PX;
    const py = prop.tileY * TILE_PX;
    const pw = prop.width * TILE_PX;
    const ph = prop.height * TILE_PX;

    // Grounded contact shadow
    ctx.fillStyle = 'rgba(0,0,0,0.40)';
    ctx.beginPath();
    ctx.roundRect(px + 2, py + ph - 5, pw - 3, 7, 2);
    ctx.fill();

    sprites.drawProp(ctx, prop.kind, px, py, pw, ph);

    if (prop.kind === 'server' || prop.kind === 'console') {
      const lx = px + pw * 0.5;
      const ly = py + ph * 0.45;
      lights.push({ x: lx, y: ly, radius: 36, color: theme.accent, strength: 0.16 });
      twinkles.push({
        x: px + Math.round(pw * 0.35),
        y: py + Math.round(ph * 0.36),
        colorA: theme.accent,
        colorB: 'rgba(255,255,255,0.10)',
        period: 1.1 + hash2(prop.tileX, prop.tileY, 7) * 1.8,
        phase: hash2(prop.tileY, prop.tileX, 3),
      });
    }
  }

  return {
    canvas,
    width: worldW,
    height: worldH,
    lights,
    twinkles,
    doors,
    atlasVersion: sprites.loadedCount,
  };
}
