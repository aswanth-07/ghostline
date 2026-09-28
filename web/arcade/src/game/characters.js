// Procedural 3/4-view characters. Each frame is painted from body parts
// (legs, torso, arms, head, gear) for one of eight facings and one of eight
// walk phases, then given a one-pixel outline. Frames are cached, so the
// animation costs one drawImage per actor at runtime.

const W = 32;
const H = 44;
const FOOT_X = 16;
const FOOT_Y = 40;

const LOOKS = {
  runner: {
    outline: '#070818',
    boot: '#0d1030', leg: '#1d2656', legHi: '#2e3c86',
    torso: '#2a3a8a', torsoHi: '#4a68dc', torsoLo: '#18205a',
    arm: '#1f2a66', glove: '#101538',
    head: '#1a2154', headHi: '#3b50b8', headLo: '#10153a',
    visor: '#3af0ff', visorHi: '#eaffff',
    trim: '#3af0ff', pack: '#2b2f5e', packLight: '#ff4fd8',
    kind: 'hood', width: 11,
  },
  guard0: {
    outline: '#0a0c12',
    boot: '#14171d', leg: '#2e3844', legHi: '#46566a',
    torso: '#465a70', torsoHi: '#7090b0', torsoLo: '#2c3848',
    arm: '#344252', glove: '#15181e',
    head: '#4a5a6c', headHi: '#7c93ac', headLo: '#2c3642',
    visor: '#ffc23d', visorHi: '#fff4c8',
    trim: '#ffc23d', pack: '#27313e', packLight: '#ffc23d', pad: '#56687e',
    kind: 'helmet', width: 13,
  },
  guard1: {
    outline: '#120904',
    boot: '#1a0f08', leg: '#4a2a18', legHi: '#6e4024',
    torso: '#6a3a1c', torsoHi: '#a8602c', torsoLo: '#442412',
    arm: '#5a321a', glove: '#1e120a',
    head: '#7a4420', headHi: '#c07a3a', headLo: '#4a2812',
    visor: '#ff8a2a', visorHi: '#ffe2c4',
    trim: '#ff8a2a', pack: '#442412', packLight: '#ff8a2a', pad: '#8a4e26',
    kind: 'helmet', width: 13, antenna: true,
  },
  guard2: {
    outline: '#070306',
    boot: '#0c0609', leg: '#1e1119', legHi: '#33202c',
    torso: '#321c2e', torsoHi: '#643a58', torsoLo: '#1a0e18',
    arm: '#1e1119', glove: '#0c0609',
    head: '#3a2238', headHi: '#744468', headLo: '#1a0e18',
    visor: '#ff2d55', visorHi: '#ffd2dc',
    trim: '#ff2d55', pack: '#150b12', packLight: '#ff2d55', pad: '#3a2032',
    kind: 'helmet', width: 14, crest: true,
  },
};

function makeCanvas(width, height) {
  const element = document.createElement('canvas');
  element.width = width;
  element.height = height;
  return element;
}

function ellipse(ctx, cx, cy, rx, ry, color) {
  ctx.fillStyle = color;
  const top = Math.ceil(cy - ry - 0.5);
  const bottom = Math.floor(cy + ry - 0.5);
  for (let y = top; y <= bottom; y++) {
    const dy = (y + 0.5 - cy) / ry;
    const half = rx * Math.sqrt(Math.max(0, 1 - dy * dy));
    const x0 = Math.round(cx - half);
    const x1 = Math.round(cx + half);
    if (x1 > x0) ctx.fillRect(x0, y, x1 - x0, 1);
  }
}

function limb(ctx, x0, y0, x1, y1, width, color) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  ctx.fillStyle = color;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = Math.round(x0 + (x1 - x0) * t - width / 2);
    const y = Math.round(y0 + (y1 - y0) * t);
    ctx.fillRect(x, y, width, 1);
  }
}

function outline(canvas, color) {
  const ctx = canvas.getContext('2d');
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = image.data;
  const width = canvas.width;
  const height = canvas.height;
  const filled = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) filled[i] = data[i * 4 + 3] > 0 ? 1 : 0;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      if (filled[index]) continue;
      const near = (x > 0 && filled[index - 1]) || (x < width - 1 && filled[index + 1])
        || (y > 0 && filled[index - width]) || (y < height - 1 && filled[index + width]);
      if (near) {
        data[index * 4] = r;
        data[index * 4 + 1] = g;
        data[index * 4 + 2] = b;
        data[index * 4 + 3] = 255;
      }
    }
  }
  ctx.putImageData(image, 0, 0);
}

// facing: 0..7 (0 = east, 2 = south/toward camera, 4 = west, 6 = north).
function paintFrame(look, facing, phase, moving) {
  const canvas = makeCanvas(W, H);
  const ctx = canvas.getContext('2d');
  const angle = (facing * Math.PI) / 4;
  const fx = Math.cos(angle);
  const fy = Math.sin(angle);
  const lx = -fy;
  const ly = fx;
  const swing = moving ? Math.sin(phase) : 0;
  const lift = moving ? Math.cos(phase) : 0;
  const bob = moving ? Math.abs(Math.sin(phase)) * -1 : 0;
  const ox = FOOT_X;
  const oy = FOOT_Y;
  const width = look.width;
  const sideness = Math.abs(fx);
  const torsoW = Math.round(width - sideness * 3);

  // Legs (and their draw order by depth).
  const legs = [-1, 1].map((side) => {
    const stride = side * swing * 3.2;
    const footX = ox + lx * side * 2.6 + fx * stride;
    const footY = oy + ly * side * 1.4 + fy * stride * 0.5 - Math.max(0, side * lift) * 2.2;
    const hipX = ox + lx * side * 2.4;
    const hipY = oy - 11 + bob;
    return { side, footX, footY, hipX, hipY, depth: footY };
  }).sort((a, b) => a.depth - b.depth);

  const arms = [-1, 1].map((side) => {
    const shoulderX = ox + lx * side * (torsoW / 2 - 0.5);
    const shoulderY = oy - 20 + bob + ly * side * 1.2;
    const reach = -side * swing * 2.6;
    const handX = shoulderX + fx * reach + lx * side * 0.8;
    const handY = shoulderY + 8 + fy * reach * 0.5;
    return { side, shoulderX, shoulderY, handX, handY, depth: shoulderY + ly * side * 3 };
  }).sort((a, b) => a.depth - b.depth);

  const torsoX = ox;
  const torsoY = oy - 16 + bob;
  const headX = ox + fx * 0.8;
  const headY = oy - 27 + bob;
  const facingAway = fy < -0.2;

  const drawPack = () => {
    const px = torsoX - fx * 5;
    const py = torsoY - 2 - fy * 2;
    ellipse(ctx, px, py, 4.5, 5, look.pack);
    ctx.fillStyle = look.packLight;
    ctx.fillRect(Math.round(px - fx * 1) - 1, Math.round(py - 3), 2, 2);
    if (look.kind === 'hood') {
      ctx.fillStyle = look.trim;
      ctx.fillRect(Math.round(px), Math.round(py - 9), 1, 5);
    }
  };

  const drawArm = (arm) => {
    limb(ctx, arm.shoulderX, arm.shoulderY, arm.handX, arm.handY, 3, look.arm);
    ellipse(ctx, arm.handX, arm.handY + 1, 1.8, 1.8, look.glove);
    if (look.kind === 'helmet' && arm.side === 1) {
      ctx.fillStyle = '#20242c';
      ctx.fillRect(Math.round(arm.handX + fx * 2) - 1, Math.round(arm.handY + fy * 2) - 1, 3, 3);
      ctx.fillStyle = look.visorHi;
      ctx.fillRect(Math.round(arm.handX + fx * 3), Math.round(arm.handY + fy * 3), 1, 1);
    }
  };

  const drawLeg = (leg) => {
    limb(ctx, leg.hipX, leg.hipY, leg.footX, leg.footY - 2, 4, leg.side === -1 ? look.leg : look.legHi);
    ellipse(ctx, leg.footX + fx * 0.8, leg.footY - 1, 2.6, 1.8, look.boot);
  };

  if (!facingAway) drawPack();
  const farArm = arms[0];
  const nearArm = arms[1];
  if (Math.abs(ly) > 0.3) drawArm(farArm);
  for (const leg of legs) drawLeg(leg);

  // Torso with light from the upper left.
  ellipse(ctx, torsoX, torsoY, torsoW / 2, 7, look.torsoLo);
  ellipse(ctx, torsoX - 0.5, torsoY - 0.8, torsoW / 2 - 1, 6, look.torso);
  ellipse(ctx, torsoX - 2, torsoY - 3, torsoW / 2 - 4, 3, look.torsoHi);
  if (look.kind === 'hood') {
    ctx.fillStyle = look.trim;
    if (!facingAway) {
      ctx.fillRect(Math.round(torsoX + fx * 2), Math.round(torsoY - 4), 1, 8);
      ctx.fillRect(Math.round(torsoX - 3 + fx * 2), Math.round(torsoY + 3), 7, 1);
    } else ctx.fillRect(Math.round(torsoX - 3), Math.round(torsoY + 3), 7, 1);
  } else {
    ctx.fillStyle = look.pad;
    ellipse(ctx, torsoX + lx * (torsoW / 2 - 1), torsoY - 4 + ly, 3, 2.2, look.pad);
    ellipse(ctx, torsoX - lx * (torsoW / 2 - 1), torsoY - 4 - ly, 3, 2.2, look.pad);
    ctx.fillStyle = look.trim;
    ctx.fillRect(Math.round(torsoX - 4), Math.round(torsoY + 2), 8, 1);
  }
  if (Math.abs(ly) <= 0.3) drawArm(farArm);
  if (facingAway) drawPack();

  // Head.
  if (look.kind === 'hood') {
    ellipse(ctx, headX, headY + 1, 7, 6.5, look.headLo);
    ellipse(ctx, headX - 0.5, headY, 6.4, 6, look.head);
    ellipse(ctx, headX - 2, headY - 2.5, 3.4, 2.4, look.headHi);
    if (!facingAway) {
      const vx = headX + fx * 2.6;
      const vy = headY + 1 + Math.max(0, fy) * 1.2;
      const vw = 3 + Math.round(4 * (0.4 + 0.6 * Math.max(0, fy)) + sideness * 1);
      ctx.fillStyle = look.outline;
      ctx.fillRect(Math.round(vx - vw / 2) - 1, Math.round(vy) - 2, vw + 2, 5);
      ctx.fillStyle = look.visor;
      ctx.fillRect(Math.round(vx - vw / 2), Math.round(vy) - 1, vw, 3);
      ctx.fillStyle = look.visorHi;
      ctx.fillRect(Math.round(vx - vw / 2) + 1, Math.round(vy) - 1, 2, 1);
    } else {
      ctx.fillStyle = look.headLo;
      ctx.fillRect(Math.round(headX) - 3, Math.round(headY + 3), 6, 1);
    }
  } else {
    ellipse(ctx, headX, headY + 1, 7, 6.2, look.headLo);
    ellipse(ctx, headX - 0.5, headY, 6.6, 5.8, look.head);
    ellipse(ctx, headX - 2, headY - 2.8, 3.6, 2, look.headHi);
    if (look.crest) {
      ctx.fillStyle = look.trim;
      ctx.fillRect(Math.round(headX) - 1, Math.round(headY - 6), 2, 5);
    }
    if (look.antenna) {
      ctx.fillStyle = look.outline;
      ctx.fillRect(Math.round(headX - fx * 4 + 3), Math.round(headY - 11), 1, 6);
      ctx.fillStyle = look.trim;
      ctx.fillRect(Math.round(headX - fx * 4 + 3), Math.round(headY - 12), 1, 1);
    }
    if (!facingAway) {
      const vx = headX + fx * 2.4;
      const vy = headY + 1;
      const vw = 4 + Math.round(6 * (0.3 + 0.7 * Math.max(0, fy)));
      ctx.fillStyle = look.outline;
      ctx.fillRect(Math.round(vx - vw / 2) - 1, Math.round(vy) - 2, vw + 2, 4);
      ctx.fillStyle = look.visor;
      ctx.fillRect(Math.round(vx - vw / 2), Math.round(vy) - 1, vw, 2);
      ctx.fillStyle = look.visorHi;
      ctx.fillRect(Math.round(vx - vw / 2) + 1, Math.round(vy) - 1, 2, 1);
    }
  }
  if (!(Math.abs(ly) > 0.3)) drawArm(nearArm);
  else drawArm(nearArm);

  outline(canvas, look.outline);
  return canvas;
}

const cache = new Map();

// Frames: { walk: [facing][8], idle: [facing][2] }.
export function characterFrames(kind) {
  let frames = cache.get(kind);
  if (frames) return frames;
  const look = LOOKS[kind];
  frames = { walk: [], idle: [], look };
  for (let facing = 0; facing < 8; facing++) {
    frames.walk.push(Array.from({ length: 8 }, (_, i) => paintFrame(look, facing, (i / 8) * Math.PI * 2, true)));
    frames.idle.push([paintFrame(look, facing, 0, false), paintFrame(look, facing, 0, false)]);
  }
  cache.set(kind, frames);
  return frames;
}

export function facingIndex(angle) {
  return ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
}

export const SPRITE_ANCHOR = { x: FOOT_X, y: FOOT_Y, width: W, height: H };

// Hovering response drone, 8 rotor phases.
export function droneFrames() {
  let frames = cache.get('drone');
  if (frames) return frames;
  frames = Array.from({ length: 4 }, (_, phase) => {
    const canvas = makeCanvas(30, 24);
    const ctx = canvas.getContext('2d');
    const arms = [[-9, -6], [9, -6], [-9, 6], [9, 6]];
    for (const [ax, ay] of arms) {
      ctx.fillStyle = '#2a2a3e';
      const steps = 8;
      for (let i = 0; i <= steps; i++) ctx.fillRect(Math.round(15 + (ax * i) / steps) - 1, Math.round(12 + (ay * i) / steps * 0.7), 2, 2);
    }
    for (const [ax, ay] of arms) {
      const cx = 15 + ax;
      const cy = 12 + ay * 0.7;
      const blade = (phase % 2) === 0;
      ellipse(ctx, cx, cy, 6, 2.2, blade ? 'rgba(210,220,255,0.55)' : 'rgba(210,220,255,0.3)');
      ctx.fillStyle = '#d8dcff';
      if (blade) ctx.fillRect(Math.round(cx - 5), Math.round(cy), 10, 1);
      else ctx.fillRect(Math.round(cx), Math.round(cy - 2), 1, 4);
      ctx.fillStyle = '#16161f';
      ctx.fillRect(Math.round(cx) - 1, Math.round(cy) - 1, 2, 2);
    }
    ellipse(ctx, 15, 13, 7, 5, '#1a1a28');
    ellipse(ctx, 15, 12, 6.5, 4.5, '#3a3a56');
    ellipse(ctx, 14, 10.5, 4, 2, '#5c5c82');
    ellipse(ctx, 15, 13, 2.6, 2.2, '#2a0008');
    ellipse(ctx, 15, 13, 1.8, 1.5, '#ff2d55');
    ctx.fillStyle = '#ffd2dc';
    ctx.fillRect(14, 12, 1, 1);
    outline(canvas, '#07070f');
    return canvas;
  });
  cache.set('drone', frames);
  return frames;
}
