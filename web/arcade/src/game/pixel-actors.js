// Original Ghostline cels. Native 38x34 pixel camera-facing rigs, drawn once
// per pose and cached. Integer raster fills keep every palette edge crisp.
import { DAMAGE_INVULNERABILITY_SECONDS, GUARD_MODE, GUARD_STRIKE_WINDUP_SECONDS } from '../core/config.js';

const { CHASE, SUSPICIOUS, INVESTIGATE, SEARCH } = GUARD_MODE;
const W = 38;
const H = 34;
const FLOOR = 30;
const SCALE = 1.35;
const INK = '#090E18';
const SHOE = '#101B2B';
const THEME = [
  // shade, mid, panel, edge, lens, core
  ['#183446', '#28546A', '#38798B', '#60AEB6', '#66E6DB', '#E4FFF5'],
  ['#373745', '#585867', '#767887', '#A6ABB4', '#F4BC70', '#FFF0C0'],
  ['#492732', '#6C3A46', '#995565', '#C67F84', '#FF8C73', '#FFE2B3'],
  ['#302F52', '#4D456E', '#73648E', '#9A8FAF', '#C6B1FF', '#F4E9FF'],
];
// contact, recoil, passing, two steps in opposition
const STEP = [2, 2, 0, -2, -2, 0];
const BOB = [0, 1, 0, 0, 1, 0];
const DX = [1, 1, 0, -1, -1, -1, 0, 1];
const DY = [0, 1, 1, 1, 0, -1, -1, -1];

function paletteFor(grade) {
  return grade === 0 || grade === 1 || grade === 2 ? grade + 1 : 1;
}

export function runnerCel(sim, anim, steady) {
  const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
  const pose = sim.damageCooldown > DAMAGE_INVULNERABILITY_SECONDS - 0.25 ? 'hurt'
    : sim.activeHack != null && speed < 12 ? 'link'
      : speed > 170 ? 'dash' : speed > 12 ? 'run' : 'idle';
  const phase = pose === 'run' || pose === 'dash' ? anim.stride : anim.age;
  const frame = steady ? 0 : Math.floor((phase || 0) * (pose === 'idle' ? 3 : pose === 'link' ? 12 : 6)) % (pose === 'hurt' ? 1 : 6);
  return { palette: 0, facing: anim.facing, pose, frame };
}

export function guardCel(guard, anim, facing, steady) {
  const speed = Math.hypot(guard.velocity[0], guard.velocity[1]);
  const pose = guard.attackWindup > 0 ? 'strike' : anim.radio > 1.25 ? 'radio'
    : guard.mode === SEARCH ? 'search'
      : guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE && speed <= 8 ? 'listen'
        : guard.mode === CHASE ? (speed > 8 ? 'run' : 'ready')
          : speed > 8 ? 'walk' : 'idle';
  let frame = 0;
  if (pose === 'strike') {
    frame = Math.min(2, Math.floor(3 * guard.attackWindup / GUARD_STRIKE_WINDUP_SECONDS));
  } else if (!steady) {
    const stride = pose === 'walk' || pose === 'run' || pose === 'search' && speed > 8;
    // Stationary search uses a separate scan cycle, never synthetic footsteps.
    frame = Math.floor((stride ? anim.stride || 0 : anim.age || 0) * (stride ? 6 : 4)) % 6;
    if (!stride && pose === 'search') frame += 6;
  } else if (pose === 'search' && speed <= 8) frame = 6;
  return { palette: paletteFor(guard.grade), facing, pose, frame };
}

function polygon(ctx, color, points) {
  ctx.fillStyle = color;
  const ys = points.map((p) => p[1]);
  for (let y = Math.min(...ys); y < Math.max(...ys); y++) {
    const hits = [];
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [ax, ay] = points[j];
      const [bx, by] = points[i];
      if ((ay > y + 0.5) === (by > y + 0.5)) continue;
      hits.push(ax + (y + 0.5 - ay) * (bx - ax) / (by - ay));
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i + 1 < hits.length; i += 2) {
      const l = Math.ceil(hits[i] - 0.5);
      ctx.fillRect(l, y, Math.ceil(hits[i + 1] - 0.5) - l, 1);
    }
  }
}

export function paintCel(ctx, { palette, facing, pose, frame }) {
  const [dark, mid, plate, edge, lamp, white] = THEME[palette];
  const dx = DX[facing];
  const dy = DY[facing];
  const profile = dy === 0;
  const runner = palette === 0;
  const scout = palette === 2;
  const sentry = palette === 3;
  const foot = pose === 'walk' || pose === 'run' || pose === 'dash' || pose === 'search' && frame < 6;
  const dash = pose === 'dash';
  const strike = pose === 'strike';
  const link = pose === 'link';
  const hurt = pose === 'hurt';
  const low = dash || hurt || link ? 4 : strike ? [1, 0, 3][frame] : pose === 'run' || pose === 'ready' ? 1 : 0;
  const lean = dx * (dash ? 4 : strike ? [-1, 0, 3][frame] : pose === 'run' || pose === 'listen' ? 1 : hurt ? -2 : 0);
  const h = low + (foot ? BOB[frame] : 0);
  const body = W / 2 + lean;
  const head = body + dx * (profile ? 2 : 1) + (pose === 'search' ? [-1, -1, 0, 1, 1, 0][frame % 6] : 0);
  const top = 3 + h - (sentry ? 1 : 0);
  const width = profile ? 4 : runner || scout ? 5 : sentry ? 7 : 6;
  const ink = (x, y, w, a) => rect(INK, x, y, w, a);
  const rect = (c, x, y, w, a) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, a); };
  const shape = (color, xy) => polygon(ctx, color, xy);

  const drawLeg = (side, near) => {
    const cx = W / 2 + side * (profile ? 2 : 3);
    const swing = foot ? side * STEP[frame] : 0;
    const boot = cx + swing * dx * (dash ? 2 : 1) + (link ? side : 0);
    const knee = Math.round((cx + boot) * 0.5) + lean;
    const by = FLOOR - (swing > 0 ? 2 : 0) + dy * swing * (dash ? 2 : 1) - (profile && !near ? 2 : 0);
    shape(INK, [[cx - 3, 18 + h], [cx + 3, 18 + h], [knee + 3, by - 5], [boot + 3, by - 4],
      [boot + 3, by], [boot - 3, by], [boot - 3, by - 5], [knee - 3, by - 5]]);
    shape(near ? mid : dark, [[cx - 2, 20 + h], [cx + 2, 20 + h], [knee + 1, by - 5], [boot + 2, by - 3],
      [boot - 2, by - 3], [knee - 2, by - 5]]);
    rect(SHOE, boot - 2, by - 4, 4, 3);
    if (near) rect(edge, boot - 2, by - 2, 3, 1);
  };

  const drawArm = (side, near) => {
    const sx = body + side * width;
    const swing = foot ? -side * STEP[frame] : 0;
    const reach = strike ? [0, 2, 4][frame] : link ? 2 : pose === 'ready' ? 1 : 0;
    const radio = pose === 'radio' && near;
    const ex = radio ? head + side * (profile ? 3 : 5) : sx + side * (sentry ? 1 : 0) + (dx || side) * (reach + swing);
    const ey = radio ? top + 7 : (link ? 14 : strike ? [16, 10, 15][frame] : pose === 'ready' ? 16 : 20) + h + dy * swing;
    const bend = Math.round((sx + ex) * 0.5) + side;
    shape(INK, [[sx - 3, 12 + h], [sx + 3, 12 + h], [bend + 3, ey - 3], [ex + 3, ey - 2],
      [ex + 3, ey + 2], [ex - 3, ey + 2], [ex - 3, ey - 1], [bend - 3, ey - 2]]);
    rect(near ? plate : mid, sx - 2, 13 + h, sentry ? 5 : 4, sentry ? 5 : 3);
    if (near) rect(sentry ? lamp : edge, sx - 2, 13 + h, sentry ? 4 : 3, 1);
    rect(radio ? lamp : mid, ex - 1, ey - 1, 2, 2);
    if (link && near) {
      const px = ex + (dx || side);
      ink(px - 1, ey - 3, 5, 5);
      rect('#856236', px, ey - 2, 3, 3);
      rect(frame < 3 ? '#FFF1B6' : '#E9AB57', px, ey - 2, 3, 1);
    }
  };

  const near = dx > 0 && dy < 1 ? -1 : 1;
  drawLeg(-near, false);
  drawArm(-near, false);
  drawLeg(near, true);
  shape(INK, [[body - width, 10 + h], [body + width, 10 + h], [body + width + 2, 14 + h],
    [body + width - 1, 22 + h], [body - width + 1, 22 + h], [body - width - 2, 14 + h]]);
  shape(mid, [[body - width + 1, 11 + h], [body + width - 1, 11 + h], [body + width, 14 + h],
    [body + width - 2, 21 + h], [body - width + 1, 21 + h], [body - width - 1, 14 + h]]);
  shape(plate, [[body - width + 1, 13 + h], [body + width - 1, 13 + h], [body + width - 2, 17 + h],
    [body - width + 2, 18 + h]]);
  rect(edge, body - width + 2, 13 + h, width * 2 - 4, 1);
  rect(dark, body - width + 1, 19 + h, width * 2 - 2, 2);
  const front = dy >= 0;
  const chestX = body + (profile ? dx * 2 : 0);
  if (runner && !front) {
    rect(dark, body - 4, 13 + h, 8, 7);
    rect(plate, body - 3, 14 + h, 6, 4);
    rect(lamp, body - 2, 15 + h, 1, 3);
    rect(lamp, body + 1, 15 + h, 1, 3);
  } else {
    rect(dark, chestX - 2, 15 + h, 4, 4);
    if (sentry) rect(lamp, chestX - 1, 16 + h, 3, 2);
    else {
      rect(pose === 'idle' && frame === 5 ? edge : lamp, chestX - 1, 16 + h, 2, 1);
      if (scout) rect(lamp, chestX, 17 + h, 2, 1);
    }
  }
  drawArm(near, true);

  const hw = sentry ? 6 : scout ? 4 : 5;
  shape(INK, [[head - hw + 2, top], [head + hw - 1, top], [head + hw + 1, top + 3],
    [head + hw, top + 8], [head + hw - 2, top + 10], [head - hw + 1, top + 10], [head - hw, top + 7], [head - hw, top + 2]]);
  shape(dark, [[head - hw + 2, top + 1], [head + hw - 1, top + 1], [head + hw, top + 3],
    [head + hw - 1, top + 7], [head + hw - 3, top + 9], [head - hw + 2, top + 9], [head - hw + 1, top + 7], [head - hw + 1, top + 2]]);
  shape(plate, [[head - hw + 2, top + 1], [head + hw - 1, top + 1], [head + hw, top + 3],
    [head + hw - 1, top + 5], [head - hw + 1, top + 4]]);
  rect(edge, head - hw + 2, top + 1, hw * 2 - 4, 1);
  if (front || profile) {
    const vx = dx === 0 ? head - 3 : dx > 0 ? head : head - hw + 1;
    const vw = dx === 0 ? 6 : hw - 1;
    rect(INK, vx - (dx < 1 ? 1 : 0), top + 4, vw + 1, 3);
    rect(lamp, vx, top + 5, vw, 1);
    rect(white, vx + (dx > -1 ? vw - 2 : 0), top + 5, 2, 1);
    if (sentry) rect(lamp, vx + 1, top + 6, vw - 2, 1);
  } else {
    rect(mid, head - 2, top + 4, 5, 4);
    rect(lamp, head + dx * 3, top + 7, 2, 1);
  }
  if (scout) {
    const ear = head - (dx || 1) * 4;
    ink(ear, top - 1, 2, 4);
    rect(edge, ear, top, 1, 2);
  }
  if (runner) {
    // The runner alone has a fabric collar and a trailing coat tab.
    rect(lamp, head - 2, top + 9, 4, 1);
    rect(mid, body - (dx || -1) * 5, 19 + h, 2, 3 + (dash ? 2 : 0));
  }
}

const cels = new Map();
const CACHE_LIMIT = 288;

export function drawPixelCel(ctx, cel, x, y, { alpha = 1, tint = null } = {}) {
  if (typeof document === 'undefined') return false;
  const key = `${cel.palette}:${cel.facing}:${cel.pose}:${cel.frame}:${tint || ''}`;
  let canvas = cels.get(key);
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const frame = canvas.getContext('2d');
    paintCel(frame, cel);
    if (tint) {
      frame.globalCompositeOperation = 'source-in';
      frame.fillStyle = tint;
      frame.fillRect(0, 0, W, H);
    }
    if (cels.size >= CACHE_LIMIT) cels.delete(cels.keys().next().value);
    cels.set(key, canvas);
  }
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.globalAlpha *= alpha;
  ctx.drawImage(canvas, x - W * SCALE / 2, y + 1 - FLOOR * SCALE, W * SCALE, H * SCALE);
  ctx.restore();
  return true;
}
