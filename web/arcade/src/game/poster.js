// Social preview (og:image) composed from a real frame of the game. Only
// used from the debug build to regenerate public/og.png.

import { THEMES, UI, rgba } from '../engine/palette.js';
import { getFonts } from '../engine/font.js';
import { makeCanvas } from '../engine/draw.js';
import { drawLogo, logoSize } from './logo.js';
import { MAPS } from './maps.js';
import { Session } from './session.js';
import { WorldRenderer } from './world.js';
import { drawIcon } from './ui.js';

export function renderPoster(agent, { mapIndex = 4, seconds = 24.2 } = {}) {
  const W = 600;
  const H = 315;
  const [canvas, ctx] = makeCanvas(W, H);
  const map = MAPS[mapIndex];
  const session = new Session({ seed: map.seed, tier: map.tier, controller: 'agent', agent, mapId: map.id });
  const world = new WorldRenderer();
  world.setSim(session.sim, THEMES[map.theme]);
  session.onEvents((events) => world.ingest(events));
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) {
    session.update(1 / 60, null);
    world.update(1 / 60, W + 160, H);
  }
  // Offset the camera so the action sits right of the title block.
  world.camera.x -= 90;
  world.draw(ctx, W, H, { observation: session.lastObservation });
  const fade = ctx.createLinearGradient(0, 0, W * 0.62, 0);
  fade.addColorStop(0, 'rgba(5,3,14,0.96)');
  fade.addColorStop(0.7, 'rgba(5,3,14,0.75)');
  fade.addColorStop(1, 'rgba(5,3,14,0)');
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, W, H);
  const fonts = getFonts();
  const block = 5;
  const size = logoSize(block);
  drawLogo(ctx, 22, 58, block, 1.1, { glitch: false });
  let y = 58 + size.height + 12;
  fonts.large.draw(ctx, 'WATCH A NEURAL NETWORK', 24, y, UI.white, { shadow: UI.shadow });
  y += 11;
  fonts.large.draw(ctx, 'PULL OFF A PIXEL-ART HEIST', 24, y, UI.white, { shadow: UI.shadow });
  y += 17;
  fonts.small.draw(ctx, 'SAME RULES AS YOU · SAME INFORMATION', 24, y, UI.cyan);
  y += 8;
  fonts.small.draw(ctx, '1.45M-PARAMETER RECURRENT POLICY · LIVE IN YOUR BROWSER', 24, y, UI.cyan);
  y += 16;
  const chips = [['robot', 'WATCH THE AI', UI.pink], ['hand', 'OR BEAT IT', UI.cyan]];
  let x = 24;
  for (const [icon, label, color] of chips) {
    const w = fonts.large.measure(label) + 22;
    ctx.fillStyle = rgba(color, 0.9);
    ctx.fillRect(x, y, w, 15);
    ctx.fillStyle = UI.white;
    ctx.fillRect(x, y, w, 1);
    drawIcon(ctx, icon, x + 5, y + 4, UI.shadow);
    fonts.large.draw(ctx, label, x + 15, y + 4, UI.shadow);
    x += w + 6;
  }
  // Live badge.
  ctx.fillStyle = 'rgba(6,4,16,0.85)';
  ctx.fillRect(22, 22, 150, 15);
  ctx.fillStyle = UI.red;
  ctx.fillRect(22, 22, 150, 1);
  ctx.fillRect(22, 36, 150, 1);
  ctx.fillRect(28, 28, 4, 4);
  fonts.large.draw(ctx, `LIVE · ${THEMES[map.theme].name}`, 37, 26, UI.white);
  fonts.small.draw(ctx, 'GHOSTLINE-RHO.VERCEL.APP', W - 10, H - 12, rgba(UI.white, 0.7), { align: 'right' });
  const [big, bctx] = makeCanvas(W * 2, H * 2);
  bctx.imageSmoothingEnabled = false;
  bctx.drawImage(canvas, 0, 0, W * 2, H * 2);
  return big;
}
