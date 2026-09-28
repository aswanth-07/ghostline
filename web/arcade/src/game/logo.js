// The GHOSTLINE wordmark: extruded, bevelled pixel blocks with a vertical
// gradient, a travelling shine and occasional glitch slices.

import { glyphMask } from '../engine/font.js';

const GRADIENT = ['#eafcff', '#9af0ff', '#3fd4ff', '#39a4ff', '#7a6aff', '#c24fff', '#ff4fd8'];
const EXTRUDE = ['#3a1a78', '#2a1258', '#1c0c3c', '#12082a'];

const mask = glyphMask('GHOSTLINE');
const MASK_W = mask[0].length;
const MASK_H = mask.length;
const filled = (x, y) => y >= 0 && y < MASK_H && x >= 0 && x < MASK_W && mask[y][x];

export function logoSize(block) {
  return { width: MASK_W * block + EXTRUDE.length, height: MASK_H * block + EXTRUDE.length + 2 };
}

export function drawLogo(ctx, x, y, block, time, { glitch = true, reducedMotion = false } = {}) {
  const shine = reducedMotion ? -99 : ((time * 0.45) % 1.6) * (MASK_W + MASK_H) - 8;
  const slice = glitch && !reducedMotion && (time % 4.3) < 0.14 ? Math.floor((time * 37) % MASK_H) : -1;
  // Extrusion (depth) first.
  for (let d = EXTRUDE.length; d >= 1; d--) {
    ctx.fillStyle = EXTRUDE[d - 1];
    for (let my = 0; my < MASK_H; my++) {
      for (let mx = 0; mx < MASK_W; mx++) {
        if (mask[my][mx]) ctx.fillRect(x + mx * block + d, y + my * block + d, block, block);
      }
    }
  }
  // Outline.
  ctx.fillStyle = '#05030c';
  for (let my = 0; my < MASK_H; my++) {
    for (let mx = 0; mx < MASK_W; mx++) {
      if (!mask[my][mx]) continue;
      ctx.fillRect(x + mx * block - 1, y + my * block - 1, block + 2, block + 2);
    }
  }
  for (let my = 0; my < MASK_H; my++) {
    const offset = my === slice ? (Math.random() < 0.5 ? -3 : 3) * Math.max(1, block / 2) : 0;
    for (let mx = 0; mx < MASK_W; mx++) {
      if (!mask[my][mx]) continue;
      const px = x + mx * block + offset;
      const py = y + my * block;
      ctx.fillStyle = GRADIENT[my];
      ctx.fillRect(px, py, block, block);
      if (block >= 3) {
        if (!filled(mx, my - 1)) {
          ctx.fillStyle = 'rgba(255,255,255,0.65)';
          ctx.fillRect(px, py, block, 1);
        }
        if (!filled(mx - 1, my)) {
          ctx.fillStyle = 'rgba(255,255,255,0.3)';
          ctx.fillRect(px, py, 1, block);
        }
        if (!filled(mx, my + 1)) {
          ctx.fillStyle = 'rgba(20,0,60,0.45)';
          ctx.fillRect(px, py + block - 1, block, 1);
        }
        if (!filled(mx + 1, my)) {
          ctx.fillStyle = 'rgba(20,0,60,0.3)';
          ctx.fillRect(px + block - 1, py, 1, block);
        }
      }
      const distance = Math.abs(mx + my - shine);
      if (distance < 1.6) {
        ctx.fillStyle = `rgba(255,255,255,${0.75 - distance * 0.4})`;
        ctx.fillRect(px, py, block, block);
      }
      if (offset) {
        ctx.fillStyle = 'rgba(255,40,120,0.6)';
        ctx.fillRect(px - offset, py, block, block);
      }
    }
  }
}
