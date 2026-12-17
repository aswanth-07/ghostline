// Cleaned 3/4 sprite atlas manager for set props, wall cameras and drones.
// Eight-way runner and guard cels are authored in pixel-actors.js.

import { GUARD_MODE } from '../core/config.js';
import { GRADE_COLORS, UI } from '../engine/palette.js';

const { CHASE, SUSPICIOUS, INVESTIGATE, SEARCH } = GUARD_MODE;
const TAU = Math.PI * 2;

export const ENV_REGIONS = Object.freeze({
  desk: { rect: [26, 444, 76, 72], maxW: 64 },
  console: { rect: [120, 442, 74, 73], maxW: 72 },
  chair: { rect: [210, 437, 39, 73], maxW: 32 },
  plant: { rect: [322, 432, 47, 79], maxW: 32 },
  sofa: { rect: [436, 442, 124, 67], maxW: 96 },
  lab_bench: { rect: [27, 538, 77, 79], maxW: 72 },
  server: { rect: [660, 532, 67, 86], maxW: 52 },
  locker: { rect: [854, 447, 36, 61], maxW: 32 },
  camera: { rect: [1362, 451, 55, 41], maxW: 26 },
  terminal: { rect: [1338, 371, 77, 49], maxW: 30 },
  vault_case: { rect: [26, 649, 86, 90], maxW: 96 },
  crate: { rect: [657, 659, 62, 81], maxW: 64 },
  generator: { rect: [135, 772, 85, 101], maxW: 72 },
  // Mapped architectural equivalents for secondary prop kinds
  meeting_table: { rect: [436, 442, 124, 67], maxW: 96 },
  coffee_table: { rect: [26, 444, 76, 72], maxW: 52 },
  monitor: { rect: [120, 442, 74, 73], maxW: 34 },
  cabinet: { rect: [854, 447, 36, 61], maxW: 34 },
  tv: { rect: [120, 442, 74, 73], maxW: 56 },
});

export const CHAR_REGIONS = Object.freeze({
  drone_s: [41, 536, 94, 77],
  drone_se: [187, 536, 84, 77],
  drone_e: [324, 537, 81, 77],
  drone_n: [575, 541, 88, 73],
  drone_ne: [715, 539, 80, 79],
  drone_flight: [1004, 524, 89, 101],
  drone_charge: [1316, 495, 119, 135],
  drone_recoil: [1523, 511, 105, 113],
  camera_active: [191, 726, 97, 107],
  camera_detected: [500, 730, 77, 107],
  camera_suspicious: [797, 730, 95, 102],
  camera_disabled: [1245, 731, 93, 103],
  camera_damaged: [1532, 732, 101, 123],
});

const DIR_MAP = [
  ['e', false], ['se', false], ['s', false], ['se', true],
  ['e', true], ['ne', true], ['n', false], ['ne', false],
];

export function facingIndex(angle) {
  return ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
}

class SpriteAtlasBank {
  constructor() {
    this.env = null;
    this.chars = null;
    this.loadedCount = 0;
    this.listeners = new Set();
    this.started = false;
  }

  get ready() {
    return Boolean(this.env && this.chars);
  }

  onLoad(listener) {
    this.listeners.add(listener);
    if (this.loadedCount > 0) listener(this);
    return () => this.listeners.delete(listener);
  }

  emit() {
    for (const listener of this.listeners) listener(this);
  }

  load() {
    if (this.started || typeof Image === 'undefined') return;
    this.started = true;
    const urls = globalThis.GHOSTLINE_RELEASE?.atlases;
    if (!urls) return;
    for (const [key, url] of [['env', urls.env], ['chars', urls.chars]]) {
      if (!url) continue;
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        this[key] = img;
        this.loadedCount += 1;
        this.emit();
      };
      img.src = url;
    }
  }

  drawProp(ctx, kind, px, py, pw, ph) {
    const spec = ENV_REGIONS[kind];
    if (this.env && spec) {
      const [sx, sy, sw, sh] = spec.rect;
      const aspect = sw / sh;
      let dw = Math.min(pw, spec.maxW * 1.15);
      let dh = dw / aspect;
      if (dh > ph * 1.24) {
        dh = ph * 1.24;
        dw = dh * aspect;
      }
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.env, sx, sy, sw, sh, px + (pw - dw) * 0.5, py + ph - dh, dw, dh);
      ctx.restore();
      return true;
    }
    // Crisp architectural fallback before atlas decode finishes
    ctx.fillStyle = '#202834';
    ctx.fillRect(px + 2, py + 4, pw - 4, ph - 6);
    ctx.strokeStyle = 'rgba(200,218,240,0.22)';
    ctx.lineWidth = 1;
    ctx.strokeRect(px + 2.5, py + 4.5, pw - 5, ph - 7);
    return false;
  }

  drawTerminal(ctx, x, y, completed) {
    if (this.env) {
      const [sx, sy, sw, sh] = ENV_REGIONS.terminal.rect;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(this.env, sx, sy, sw, sh, x - 17, y - 19, 34, 22);
      ctx.restore();
      return;
    }
    ctx.fillStyle = completed ? '#1F3B2E' : '#352A18';
    ctx.fillRect(x - 10, y - 10, 20, 14);
    ctx.strokeStyle = completed ? UI.green : UI.amber;
    ctx.lineWidth = 1;
    ctx.strokeRect(x - 9.5, y - 9.5, 19, 13);
  }

  // LED language: slow green heartbeat when scanning, fast amber blink while
  // noticing, solid red on lock, dim violet flicker while knocked offline.
  // steady (reduced motion) keeps every LED lit without blinking.
  drawCamera(ctx, camera, x, y, time = 0, steady = false) {
    const disabled = camera.disabledFor > 0;
    const noticing = camera.awareness > 0.05;
    const key = disabled ? 'camera_disabled' : camera.detected ? 'camera_detected' : noticing ? 'camera_suspicious' : 'camera_active';
    const flip = Math.cos(camera.angle) < 0;
    const lit = camera.detected || steady
      || (disabled ? Math.sin(time * 37) > 0.2 : noticing ? Math.floor(time * 8) % 2 === 0 : (time * 0.7 + camera.cameraId * 0.31) % 1 < 0.22);
    const ledColor = !lit ? '#2A303B' : disabled ? UI.violet : camera.detected ? UI.red : noticing ? UI.amber : UI.green;
    if (this.chars) {
      const [sx, sy, sw, sh] = CHAR_REGIONS[key];
      const dh = 24;
      const dw = (sw / sh) * dh;
      ctx.save();
      ctx.globalAlpha = disabled ? 0.62 : 1;
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(x, y + 2);
      if (flip) ctx.scale(-1, 1);
      ctx.drawImage(this.chars, sx, sy, sw, sh, -dw * 0.5, -dh, dw, dh);
      ctx.restore();
    }
    // Directional barrel along camera.angle with a status LED at the lens
    const lx = Math.cos(camera.angle) * 10;
    const ly = Math.sin(camera.angle) * 10;
    ctx.save();
    ctx.translate(x, y - 5);
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#141A23';
    ctx.lineWidth = 3.2;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(lx, ly);
    ctx.stroke();
    ctx.strokeStyle = disabled ? 'rgba(164,146,232,0.45)' : 'rgba(205,220,240,0.42)';
    ctx.lineWidth = 1;
    ctx.stroke();
    if (lit) {
      ctx.fillStyle = ledColor;
      ctx.globalAlpha = 0.28;
      ctx.beginPath();
      ctx.arc(lx, ly, camera.detected ? 5.5 : 4.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = ledColor;
    ctx.beginPath();
    ctx.arc(lx, ly, camera.detected ? 2.4 : 1.8, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  drawDrone(ctx, drone, time, x, y, steady = false) {
    const disabled = drone.disabledFor > 0;
    const hover = disabled ? 6 : 20 + (steady ? 0 : Math.sin(time * 4.5) * 2.5);
    const angle = typeof drone.facing === 'number' ? drone.facing : 0;
    const [dir, flip] = DIR_MAP[facingIndex(angle)];
    const key = drone.attackWindup > 0 ? 'drone_charge' : `drone_${dir}`;
    if (this.chars) {
      const [sx, sy, sw, sh] = CHAR_REGIONS[key];
      const dh = 26;
      const dw = (sw / sh) * dh;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.translate(x, y - hover);
      if (flip) ctx.scale(-1, 1);
      ctx.drawImage(this.chars, sx, sy, sw, sh, -dw * 0.5, -dh * 0.5, dw, dh);
      ctx.restore();
      return;
    }
    ctx.fillStyle = disabled ? '#3B424E' : UI.violet;
    ctx.beginPath();
    ctx.arc(x, y - hover, 7, 0, TAU);
    ctx.fill();
  }

  drawFallbackRunner(ctx, x, y, angle, color = UI.runner) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.fillStyle = '#0D1117';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 8.5, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(6, -4.5);
    ctx.lineTo(6, 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  drawFallbackGuard(ctx, x, y, guard) {
    const col = guard.mode === CHASE ? UI.red : (guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH) ? UI.amber : GRADE_COLORS[guard.grade];
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(guard.facing);
    ctx.fillStyle = '#11151C';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, 9, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(13, 0);
    ctx.lineTo(6, -4);
    ctx.lineTo(6, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}

export const sprites = new SpriteAtlasBank();
