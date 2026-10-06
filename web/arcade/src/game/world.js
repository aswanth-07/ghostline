// Draws a running simulation: level, lighting, security, runner, effects and
// the optional AI-vision overlay. Presentation only: it reads the simulation
// and never writes to it (the sticky objective is read through peekObjective).

import {
  CAMERA_VISION_COSINE, CAMERA_VISION_DISTANCE, GUARD_MODE, GUARD_VISION_BASE_DISTANCE, GUARD_VISION_COSINE,
  GUARD_VISION_DISTANCE_PER_ALERT, HACK_RADIUS, LOCAL_GRID_SIZE, PLAYER_PERCEPTION_DISTANCE, PULSE_RADIUS, RAY_COUNT,
  TILE_WALL,
} from '../core/config.js';
import { getFonts } from '../engine/font.js';
import { GRADE_COLORS, UI, rgba } from '../engine/palette.js';
import { arc, fillCircle, fillPolygon, line, makeCanvas, strokeCircle } from '../engine/draw.js';
import { SPRITE_ANCHOR, characterFrames, droneFrames, facingIndex } from './characters.js';
import { prerenderLevel } from './tiles.js';

const CAMERA_HALF = Math.acos(CAMERA_VISION_COSINE);
const GUARD_HALF = Math.acos(GUARD_VISION_COSINE);
const { CHASE, SUSPICIOUS, INVESTIGATE, SEARCH } = GUARD_MODE;
const TAU = Math.PI * 2;

// Soft radial light sprites, one per colour.
const glowCache = new Map();
export function glowSprite(color) {
  let sprite = glowCache.get(color);
  if (sprite) return sprite;
  const [canvas, ctx] = makeCanvas(128, 128);
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, rgba(color, 1));
  gradient.addColorStop(0.25, rgba(color, 0.6));
  gradient.addColorStop(0.6, rgba(color, 0.18));
  gradient.addColorStop(1, rgba(color, 0));
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 128, 128);
  glowCache.set(color, canvas);
  return canvas;
}

function drawGlow(ctx, color, x, y, radius, alpha = 1) {
  if (alpha <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(glowSprite(color), x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = 1;
}

const silhouetteCache = new WeakMap();
function tintedSilhouette(sprite, color) {
  let byColor = silhouetteCache.get(sprite);
  if (!byColor) {
    byColor = new Map();
    silhouetteCache.set(sprite, byColor);
  }
  let out = byColor.get(color);
  if (!out) {
    const [canvas, ctx] = makeCanvas(sprite.width, sprite.height);
    ctx.drawImage(sprite, 0, 0);
    ctx.globalCompositeOperation = 'source-in';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    out = canvas;
    byColor.set(color, out);
  }
  return out;
}

export class WorldRenderer {
  constructor() {
    this.sim = null;
    this.theme = null;
    this.camera = { x: 0, y: 0, shake: 0 };
    this.viewInsets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.time = 0;
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.trail = [];
    this.scarf = [];
    this.flash = { color: UI.white, alpha: 0 };
    this.reducedMotion = false;
    this.shakeEnabled = true;
    this.lightScale = 2;
  }

  setSim(sim, theme) {
    this.sim = sim;
    this.theme = theme;
    const layer = prerenderLevel(sim.level, theme);
    this.layer = layer.canvas;
    this.glow = layer.glow;
    this.bakedLights = layer.lights;
    this.twinkles = layer.twinkles;
    this.doors = layer.doors;
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.trail = [];
    this.scarf = [];
    this.flash = { color: UI.white, alpha: 0 };
    this.guardAnim = sim.level.guards.map(() => ({ phase: 0, alertPop: 0, lastMode: 0 }));
    this.runnerAnim = { phase: 0, facing: 2 };
    this.snapCamera = true;
    this.ambientTimer = 0;
    this.terminalFlash = new Map();
  }

  // -------------------------------------------------------------- events
  ingest(events) {
    for (const event of events) {
      const { x, y } = event;
      switch (event.kind) {
        case 'dash_noise':
          this.rings.push({ x, y, r: 6, max: event.value, color: UI.cyan, life: 0.7, age: 0, dash: 4 });
          break;
        case 'dash':
          this.burst(x, y + 4, 4, '#b8c8f0', 30, 0.4, { gravity: -20 });
          break;
        case 'pulse':
          this.rings.push({ x, y, r: 2, max: PULSE_RADIUS, color: UI.purple, life: 0.6, age: 0, fill: true });
          this.rings.push({ x, y, r: 2, max: PULSE_RADIUS * 0.7, color: '#e0c0ff', life: 0.45, age: 0 });
          this.burst(x, y - 12, 26, UI.purple, 140, 0.7, { glow: true });
          this.shake(5);
          this.flash = { color: UI.purple, alpha: 0.35 };
          break;
        case 'hack_tick':
          this.burst(x, y - 14, 3, UI.amber, 40, 0.5, { glow: true, gravity: -30 });
          break;
        case 'hack_complete':
          this.dataStream(x, y, event.value);
          this.text(`+${event.value} DATA`, x, y - 30, UI.amber, 1.4);
          this.rings.push({ x, y, r: 4, max: 44, color: UI.amber, life: 0.6, age: 0 });
          break;
        case 'quota_met':
          this.rings.push({ x, y, r: 4, max: 120, color: UI.green, life: 1.4, age: 0 });
          this.burst(x, y - 20, 40, UI.green, 120, 1.2, { glow: true });
          break;
        case 'detected':
          this.text('!', x, y - 44, UI.red, 0.9, 2);
          this.flash = { color: UI.red, alpha: 0.2 };
          break;
        case 'damage':
          this.burst(x, y - 12, 22, UI.red, 110, 0.6, { glow: true });
          this.text('-1', x, y - 36, UI.red, 1.1, 2);
          this.shake(8);
          this.flash = { color: UI.red, alpha: 0.5 };
          this.hitStop = 0.08;
          break;
        case 'drone_warning':
          this.text('DRONE INBOUND', x, y - 40, UI.orange, 2.4);
          break;
        case 'drone_deployed':
          this.rings.push({ x, y, r: 2, max: 60, color: UI.red, life: 0.9, age: 0 });
          this.burst(x, y, 30, UI.orange, 90, 0.8, { glow: true });
          break;
        case 'lockdown':
          this.flash = { color: UI.red, alpha: 0.6 };
          this.shake(6);
          break;
        case 'extracted':
          this.burst(x, y - 12, 70, UI.green, 160, 1.5, { glow: true, gravity: -40 });
          this.rings.push({ x, y, r: 2, max: 100, color: UI.green, life: 1.2, age: 0 });
          this.flash = { color: UI.green, alpha: 0.35 };
          break;
        case 'failure':
          this.flash = { color: UI.red, alpha: 0.7 };
          this.shake(10);
          break;
        default:
          break;
      }
    }
  }

  shake(amount) {
    if (this.shakeEnabled && !this.reducedMotion) this.camera.shake = Math.max(this.camera.shake, amount);
  }

  burst(x, y, count, color, speed, life, { glow = false, gravity = 80 } = {}) {
    const n = this.reducedMotion ? Math.ceil(count / 3) : count;
    for (let i = 0; i < n; i++) {
      const angle = Math.random() * TAU;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(angle) * v, vy: Math.sin(angle) * v - speed * 0.2, life: life * (0.5 + Math.random() * 0.5),
        age: 0, color, size: Math.random() < 0.35 ? 2 : 1, drag: 2.5, gravity, glow,
      });
    }
  }

  dataStream(x, y, value) {
    for (let i = 0; i < 14 + value * 8; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 16, y: y - 16 + (Math.random() - 0.5) * 16, vx: (Math.random() - 0.5) * 90,
        vy: -60 - Math.random() * 60, life: 0.8 + Math.random() * 0.5, age: 0, color: Math.random() < 0.5 ? UI.amber : '#fff4b0',
        size: Math.random() < 0.3 ? 2 : 1, drag: 1, homing: true, glow: true,
      });
    }
  }

  text(message, x, y, color, life = 1.2, scale = 1) {
    this.texts.push({ message, x, y, color, life, age: 0, scale });
  }

  // -------------------------------------------------------------- update
  update(dt, viewW, viewH) {
    const sim = this.sim;
    if (!sim) return;
    this.time += dt;
    const px = sim.player[0];
    const py = sim.player[1];
    const inset = this.viewInsets;
    const centerX = (inset.left + viewW - inset.right) / 2;
    const centerY = (inset.top + viewH - inset.bottom) / 2;
    const targetX = px + sim.velocity[0] * 0.35 - centerX;
    const targetY = py + sim.velocity[1] * 0.35 - centerY - 10;
    const levelW = this.layer.width;
    const levelH = this.layer.height;
    const clampX = (value) => (levelW <= viewW - inset.left - inset.right ? levelW / 2 - centerX : Math.max(-inset.left - 16, Math.min(levelW - viewW + inset.right + 16, value)));
    const clampY = (value) => (levelH <= viewH - inset.top - inset.bottom ? levelH / 2 - centerY : Math.max(-inset.top - 24, Math.min(levelH - viewH + inset.bottom + 16, value)));
    if (this.snapCamera) {
      this.camera.x = clampX(targetX);
      this.camera.y = clampY(targetY);
      this.snapCamera = false;
    } else {
      const k = 1 - Math.exp(-dt * 5);
      this.camera.x += (clampX(targetX) - this.camera.x) * k;
      this.camera.y += (clampY(targetY) - this.camera.y) * k;
    }
    this.camera.shake = Math.max(0, this.camera.shake - dt * 30);
    this.flash.alpha = Math.max(0, this.flash.alpha - dt * 1.8);

    const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
    this.runnerAnim.facing = facingIndex(Math.atan2(sim.heading[1], sim.heading[0]));
    this.runnerAnim.phase = speed > 10 ? this.runnerAnim.phase + dt * (speed / 11) : 0;
    if (speed > 170) {
      this.trailTimer = (this.trailTimer || 0) + dt;
      if (this.trailTimer > 0.035) {
        this.trailTimer = 0;
        this.trail.push({ x: px, y: py, facing: this.runnerAnim.facing, frame: Math.floor(this.runnerAnim.phase * 8 / TAU) % 8, age: 0 });
      }
    }
    for (const ghost of this.trail) ghost.age += dt;
    this.trail = this.trail.filter((ghost) => ghost.age < 0.32);

    // Scarf: a short ribbon that trails behind the runner's neck.
    const neck = [px, py - 30];
    this.scarf.unshift({ x: neck[0], y: neck[1] });
    if (this.scarf.length > 12) this.scarf.length = 12;

    sim.level.guards.forEach((guard, index) => {
      const anim = this.guardAnim[index];
      const moving = Math.hypot(guard.velocity[0], guard.velocity[1]) > 4;
      anim.phase = moving ? anim.phase + dt * (Math.hypot(guard.velocity[0], guard.velocity[1]) / 11) : 0;
      if (guard.mode !== anim.lastMode) {
        anim.alertPop = 1;
        anim.lastMode = guard.mode;
      }
      anim.alertPop = Math.max(0, anim.alertPop - dt * 3);
    });

    for (const door of this.doors) {
      const cx = (door.tx + 0.5) * 32;
      const cy = (door.ty + 0.5) * 32;
      let near = Math.hypot(sim.player[0] - cx, sim.player[1] - cy) < 56;
      for (const guard of sim.level.guards) if (Math.hypot(guard.position[0] - cx, guard.position[1] - cy) < 56) near = true;
      for (const drone of sim.drones) if (Math.hypot(drone.position[0] - cx, drone.position[1] - cy) < 56) near = true;
      door.open = Math.max(0, Math.min(1, door.open + (near ? dt * 7 : -dt * 3)));
    }

    for (const ring of this.rings) {
      ring.age += dt;
      const t = Math.min(1, ring.age / (ring.life * 0.8));
      ring.r = ring.max * (1 - (1 - t) ** 3);
    }
    this.rings = this.rings.filter((ring) => ring.age < ring.life);
    for (const text of this.texts) {
      text.age += dt;
      text.y -= dt * 18;
    }
    this.texts = this.texts.filter((text) => text.age < text.life);
    for (const p of this.particles) {
      p.age += dt;
      if (p.homing) {
        p.vx += (px - p.x) * dt * 16;
        p.vy += (py - 18 - p.y) * dt * 16;
      }
      p.vy += (p.gravity || 0) * dt;
      const drag = Math.exp(-(p.drag || 0) * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    if (this.particles.length > 700) this.particles.splice(0, this.particles.length - 700);
    this.ambient(dt, viewW, viewH);
  }

  ambient(dt, viewW, viewH) {
    if (this.reducedMotion) return;
    const kind = this.theme.particles;
    const rate = { dust: 5, neon: 6, fireflies: 5, snow: 26, embers: 16, glyphs: 18 }[kind] || 0;
    this.ambientTimer += dt * rate;
    const cam = this.camera;
    while (this.ambientTimer > 1) {
      this.ambientTimer -= 1;
      const x = cam.x + Math.random() * viewW;
      const y = cam.y + Math.random() * viewH;
      if (kind === 'snow') this.particles.push({ x, y: cam.y - 4, vx: -10 + Math.random() * 6, vy: 24 + Math.random() * 20, life: 8, age: 0, color: '#f4fbff', size: Math.random() < 0.3 ? 2 : 1, wobble: Math.random() * 6 });
      else if (kind === 'embers') this.particles.push({ x, y: cam.y + viewH + 2, vx: -6 + Math.random() * 12, vy: -30 - Math.random() * 30, life: 5, age: 0, color: Math.random() < 0.5 ? '#ffb020' : '#ff5a1a', size: Math.random() < 0.3 ? 2 : 1, glow: true, wobble: Math.random() * 6 });
      else if (kind === 'glyphs') this.particles.push({ x: Math.round(x / 4) * 4, y: cam.y - 12, vx: 0, vy: 90 + Math.random() * 90, life: 4, age: 0, color: Math.random() < 0.2 ? '#caffe0' : '#2ad874', streak: 6 + Math.floor(Math.random() * 10), glow: Math.random() < 0.3 });
      else if (kind === 'fireflies') this.particles.push({ x, y, vx: (Math.random() - 0.5) * 14, vy: (Math.random() - 0.5) * 14, life: 4, age: 0, color: '#d8ff6a', size: 1, blink: true, glow: true, wobble: Math.random() * 6 });
      else if (kind === 'neon') this.particles.push({ x, y, vx: 0, vy: -8, life: 3, age: 0, color: Math.random() < 0.5 ? '#ff4fd8' : '#29e0ff', size: 1, blink: true, glow: true });
      else this.particles.push({ x, y, vx: 3, vy: 2, life: 5, age: 0, color: 'rgba(210,220,255,0.45)', size: 1, wobble: Math.random() * 6 });
    }
  }

  // ---------------------------------------------------------------- draw
  draw(ctx, viewW, viewH, options = {}) {
    const sim = this.sim;
    if (!sim) return;
    const shake = this.camera.shake;
    const cx = Math.round(this.camera.x + (shake ? (Math.random() - 0.5) * shake : 0));
    const cy = Math.round(this.camera.y + (shake ? (Math.random() - 0.5) * shake : 0));
    this.view = { x: cx, y: cy, w: viewW, h: viewH };
    ctx.fillStyle = this.theme.void;
    ctx.fillRect(0, 0, viewW, viewH);

    ctx.save();
    ctx.translate(-cx, -cy);
    const sx = Math.max(0, cx);
    const sy = Math.max(0, cy);
    const sw = Math.min(this.layer.width - sx, viewW - (sx - cx));
    const sh = Math.min(this.layer.height - sy, viewH - (sy - cy));
    if (sw > 0 && sh > 0) ctx.drawImage(this.layer, sx, sy, sw, sh, sx, sy, sw, sh);
    this.drawTwinkles(ctx);
    this.drawDoors(ctx);
    this.drawExtractionFloor(ctx);
    this.drawTerminalFloor(ctx);
    this.drawRings(ctx, false);
    this.drawActors(ctx);
    ctx.restore();

    this.drawLighting(ctx, cx, cy, viewW, viewH);

    ctx.save();
    ctx.translate(-cx, -cy);
    this.drawFog(ctx);
    ctx.globalCompositeOperation = 'lighter';
    this.drawBloom(ctx, cx, cy, viewW, viewH);
    this.drawEmissive(ctx);
    ctx.globalCompositeOperation = 'source-over';
    this.drawConeEdges(ctx);
    this.drawTerminalRings(ctx);
    this.drawRings(ctx, true);
    if (options.observation) this.drawAiVision(ctx, options.observation);
    this.drawIndicators(ctx);
    this.drawParticles(ctx);
    this.drawTexts(ctx);
    ctx.restore();

    this.drawScreenEffects(ctx, viewW, viewH);
  }

  inView(x, y, margin = 32) {
    const v = this.view;
    return x > v.x - margin && x < v.x + v.w + margin && y > v.y - margin && y < v.y + v.h + margin;
  }

  drawTwinkles(ctx) {
    for (const t of this.twinkles) {
      if (!this.inView(t.x, t.y)) continue;
      const cycle = (((this.time / t.period + t.phase) % 1) + 1) % 1;
      ctx.fillStyle = cycle < t.duty ? t.colors[0] : t.colors[1];
      ctx.fillRect(t.x, t.y, t.w, t.h);
    }
  }

  drawDoors(ctx) {
    const theme = this.theme;
    for (const door of this.doors) {
      const x = door.tx * 32;
      const y = door.ty * 32;
      if (!this.inView(x, y)) continue;
      const gap = Math.round(door.open * 12);
      const panel = theme.wall.faceHi;
      const edge = theme.wall.faceLo;
      if (door.orientation === 'h') {
        ctx.fillStyle = edge;
        ctx.fillRect(x + 4, y + 12, 12 - gap, 18);
        ctx.fillRect(x + 16 + gap, y + 12, 12 - gap, 18);
        ctx.fillStyle = panel;
        ctx.fillRect(x + 4, y + 12, 11 - gap, 16);
        ctx.fillRect(x + 17 + gap, y + 12, 11 - gap, 16);
        ctx.fillStyle = door.open > 0.5 ? UI.green : theme.door.light;
        ctx.fillRect(x + 12, y + 8, 8, 2);
      } else {
        ctx.fillStyle = edge;
        ctx.fillRect(x + 12, y + 4, 8, 12 - gap);
        ctx.fillRect(x + 12, y + 16 + gap, 8, 12 - gap);
        ctx.fillStyle = panel;
        ctx.fillRect(x + 13, y + 4, 6, 11 - gap);
        ctx.fillRect(x + 13, y + 17 + gap, 6, 11 - gap);
        ctx.fillStyle = door.open > 0.5 ? UI.green : theme.door.light;
        ctx.fillRect(x + 22, y + 14, 2, 4);
      }
    }
  }

  drawExtractionFloor(ctx) {
    const sim = this.sim;
    const x = Math.round(sim.level.extraction[0]);
    const y = Math.round(sim.level.extraction[1]);
    const active = sim.quotaMet;
    ctx.fillStyle = '#04080a';
    fillCircle(ctx, x, y, 25);
    ctx.fillStyle = active ? '#0c3a26' : '#14201e';
    fillCircle(ctx, x, y, 23);
    ctx.fillStyle = active ? '#1a6a44' : '#22302e';
    strokeCircle(ctx, x, y, 19);
    strokeCircle(ctx, x, y, 23);
    for (let i = 0; i < 8; i++) {
      const a = i * (TAU / 8) + (active ? this.time * 0.8 : 0);
      ctx.fillStyle = active ? (i % 2 ? '#3dff8f' : '#1aa860') : '#2a3a36';
      const r0 = 12;
      for (let k = 0; k < 4; k++) ctx.fillRect(Math.round(x + Math.cos(a) * (r0 + k * 2)) - 1, Math.round(y + Math.sin(a) * (r0 + k * 2)) - 1, 2, 2);
    }
    ctx.fillStyle = active ? '#b8ffd8' : (Math.sin(this.time * 3) > 0 ? '#ff3b5c' : '#4a1020');
    fillCircle(ctx, x, y, 4);
  }

  drawTerminalFloor(ctx) {
    const sim = this.sim;
    const objective = sim.peekObjective();
    for (const terminal of sim.level.terminals) {
      const x = Math.round(terminal.position[0]);
      const y = Math.round(terminal.position[1]);
      if (!this.inView(x, y, 60)) continue;
      ctx.fillStyle = '#05050a';
      ctx.fillRect(x - 11, y + 2, 22, 9);
      ctx.fillStyle = terminal.completed ? '#1a3024' : '#3a2a08';
      ctx.fillRect(x - 10, y + 3, 20, 7);
      ctx.fillStyle = terminal.completed ? '#3dff8f' : '#ffc23d';
      ctx.fillRect(x - 8, y + 5, 16, 1);
      for (let i = 0; i < terminal.value; i++) ctx.fillRect(x - terminal.value * 3 + i * 6 + 1, y + 7, 4, 2);
    }
  }

  drawTerminalRings(ctx) {
    const sim = this.sim;
    const objective = sim.peekObjective();
    for (const terminal of sim.level.terminals) {
      const x = Math.round(terminal.position[0]);
      const y = Math.round(terminal.position[1]);
      if (terminal.completed || !this.inView(x, y, 60)) continue;
      const radius = HACK_RADIUS;
      const focus = terminal === objective;
      ctx.fillStyle = rgba(UI.amber, focus ? 0.85 : 0.35);
      arc(ctx, x, y, radius, this.time * 0.7, this.time * 0.7 + TAU, focus ? 4 : 6);
      if (terminal.progress > 0) {
        const fraction = Math.min(1, terminal.progress / terminal.hackSeconds);
        ctx.fillStyle = '#fff4b0';
        for (let k = 0; k < 3; k++) arc(ctx, x, y, radius - k, -Math.PI / 2, -Math.PI / 2 + fraction * TAU);
      }
    }
  }

  drawFog(ctx) {
    const sim = this.sim;
    const v = this.view;
    const x0 = Math.max(0, Math.floor(v.x / 32));
    const y0 = Math.max(0, Math.floor(v.y / 32));
    const x1 = Math.min(sim.width - 1, Math.floor((v.x + v.w) / 32));
    const y1 = Math.min(sim.height - 1, Math.floor((v.y + v.h) / 32));
    ctx.fillStyle = rgba(this.theme.void, 0.72);
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        if (!sim.explored[ty * sim.width + tx]) ctx.fillRect(tx * 32, ty * 32, 32, 32);
      }
    }
  }

  lightSources() {
    const sim = this.sim;
    const theme = this.theme;
    const lights = [];
    const pulse = (Math.sin(this.time * 3) + 1) / 2;
    lights.push([sim.player[0], sim.player[1] - 10, 150, theme.runnerLight, 1]);
    lights.push([sim.player[0], sim.player[1] - 10, 60, '#ffffff', 0.5]);
    for (const terminal of sim.level.terminals) {
      if (!terminal.completed) lights.push([terminal.position[0], terminal.position[1] - 14, 70 + pulse * 10, '#ffb02a', 0.9]);
    }
    lights.push([sim.level.extraction[0], sim.level.extraction[1], sim.quotaMet ? 130 : 50, sim.quotaMet ? '#3dff8f' : '#ff3b5c', sim.quotaMet ? 1 : 0.5]);
    for (const drone of sim.drones) lights.push([drone.position[0], drone.position[1], 70, '#ff2d55', 0.8]);
    for (const camera of sim.level.cameras) lights.push([camera.position[0], camera.position[1] - 16, 26, camera.detected ? '#ff3b5c' : '#ffe6a0', 0.6]);
    return lights;
  }

  drawLighting(ctx, cx, cy, viewW, viewH) {
    const scale = this.lightScale;
    const lw = Math.ceil(viewW / scale);
    const lh = Math.ceil(viewH / scale);
    if (!this.lightCanvas || this.lightCanvas.width !== lw || this.lightCanvas.height !== lh) {
      [this.lightCanvas, this.lightCtx] = makeCanvas(lw, lh);
    }
    const l = this.lightCtx;
    l.globalCompositeOperation = 'source-over';
    l.fillStyle = this.theme.ambient;
    l.fillRect(0, 0, lw, lh);
    l.globalCompositeOperation = 'lighter';
    const toLight = (x, y) => [(x - cx) / scale, (y - cy) / scale];
    for (const light of this.bakedLights) {
      if (!this.inView(light.x, light.y, light.radius)) continue;
      const [x, y] = toLight(light.x, light.y);
      drawGlow(l, light.color, x, y, light.radius / scale, light.strength);
    }
    for (const [wx, wy, radius, color, strength] of this.lightSources()) {
      if (!this.inView(wx, wy, radius)) continue;
      const [x, y] = toLight(wx, wy);
      drawGlow(l, color, x, y, radius / scale, strength);
    }
    this.drawConeLights(l, cx, cy, scale);
    for (const ring of this.rings) {
      if (!ring.fill) continue;
      const [x, y] = toLight(ring.x, ring.y);
      drawGlow(l, ring.color, x, y, ring.r / scale, 1 - ring.age / ring.life);
    }
    if (this.flash.alpha > 0.02) {
      l.globalAlpha = this.flash.alpha * 0.6;
      l.fillStyle = this.flash.color;
      l.fillRect(0, 0, lw, lh);
      l.globalAlpha = 1;
    }
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.lightCanvas, 0, 0, lw * scale, lh * scale);
    ctx.restore();
    ctx.imageSmoothingEnabled = false;
  }

  coneRay(ox, oy, angle, maxDistance) {
    const sim = this.sim;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let distance = 0;
    while (distance < maxDistance) {
      distance += 5;
      const tx = Math.floor((ox + dx * distance) / 32);
      const ty = Math.floor((oy + dy * distance) / 32);
      if (tx < 0 || ty < 0 || tx >= sim.width || ty >= sim.height) break;
      if (sim.isBlocked(tx, ty) || sim.tileAt(tx, ty) === TILE_WALL) {
        distance -= 2;
        break;
      }
    }
    return Math.min(distance, maxDistance);
  }

  conePoints(origin, angle, half, distance) {
    const points = [[origin[0], origin[1]]];
    const rays = 26;
    for (let i = 0; i <= rays; i++) {
      const a = angle - half + (2 * half * i) / rays;
      const d = this.coneRay(origin[0], origin[1], a, distance);
      points.push([origin[0] + Math.cos(a) * d, origin[1] + Math.sin(a) * d]);
    }
    return points;
  }

  cones() {
    const sim = this.sim;
    const list = [];
    for (const camera of sim.level.cameras) {
      if (camera.disabledFor > 0 || !this.inView(camera.position[0], camera.position[1], 240)) continue;
      const state = camera.detected ? 2 : camera.awareness > 0 ? 1 : 0;
      list.push({ origin: camera.position, angle: camera.angle, half: CAMERA_HALF, distance: CAMERA_VISION_DISTANCE, state, color: ['#fff0b0', UI.orange, UI.red][state] });
    }
    const alert = sim.alertTier;
    for (const guard of sim.level.guards) {
      if (!this.inView(guard.position[0], guard.position[1], 260)) continue;
      const chasing = guard.mode === CHASE;
      const wary = guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH || guard.awareness > 0.05;
      const state = chasing ? 2 : wary ? 1 : 0;
      list.push({
        origin: guard.position, angle: guard.facing, half: GUARD_HALF, state,
        distance: GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT * alert,
        color: ['#ffe8b8', UI.orange, UI.red][state],
      });
    }
    for (const cone of list) cone.points = this.conePoints(cone.origin, cone.angle, cone.half, cone.distance);
    this.coneCache = list;
    return list;
  }

  drawConeLights(l, cx, cy, scale) {
    for (const cone of this.cones()) {
      const ox = (cone.origin[0] - cx) / scale;
      const oy = (cone.origin[1] - cy) / scale;
      const gradient = l.createRadialGradient(ox, oy, 0, ox, oy, cone.distance / scale);
      const strength = [0.3, 0.42, 0.55][cone.state];
      gradient.addColorStop(0, rgba(cone.color, strength));
      gradient.addColorStop(0.7, rgba(cone.color, strength * 0.45));
      gradient.addColorStop(1, rgba(cone.color, 0));
      l.fillStyle = gradient;
      l.beginPath();
      cone.points.forEach(([x, y], i) => {
        const px = (x - cx) / scale;
        const py = (y - cy) / scale;
        if (i === 0) l.moveTo(px, py);
        else l.lineTo(px, py);
      });
      l.closePath();
      l.fill();
    }
  }

  drawConeEdges(ctx) {
    for (const cone of this.coneCache || []) {
      const points = cone.points;
      ctx.fillStyle = rgba(cone.color, cone.state ? 0.14 : 0.06);
      fillPolygon(ctx, points);
      ctx.fillStyle = rgba(cone.color, [0.35, 0.6, 0.85][cone.state]);
      for (let i = 1; i < points.length - 1; i++) line(ctx, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
      ctx.fillStyle = rgba(cone.color, [0.18, 0.35, 0.6][cone.state]);
      line(ctx, points[0][0], points[0][1], points[1][0], points[1][1], 3);
      line(ctx, points[0][0], points[0][1], points[points.length - 1][0], points[points.length - 1][1], 3);
    }
  }

  drawBloom(ctx, cx, cy, viewW, viewH) {
    const glow = this.glow;
    const s = glow.scale;
    const breathe = 0.85 + Math.sin(this.time * 1.7) * 0.1;
    ctx.save();
    ctx.globalAlpha = breathe;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(glow.canvas, cx / s, cy / s, viewW / s, viewH / s, cx, cy, viewW, viewH);
    ctx.restore();
    ctx.imageSmoothingEnabled = false;
  }

  // Additive highlights: holograms, visors, beams, glowing particles.
  drawEmissive(ctx) {
    const sim = this.sim;
    const t = this.reducedMotion ? 0 : this.time;
    for (const terminal of sim.level.terminals) {
      const x = terminal.position[0];
      const y = terminal.position[1];
      if (!this.inView(x, y, 60)) continue;
      if (terminal.completed) {
        drawGlow(ctx, UI.green, x, y + 6, 14, 0.4);
        continue;
      }
      const bob = this.reducedMotion ? 0 : Math.sin(t * 2.5 + terminal.terminalId) * 2;
      const hacking = sim.activeHack === terminal.terminalId;
      drawGlow(ctx, UI.amber, x, y - 16 + bob, hacking ? 34 : 24, hacking ? 0.9 : 0.6);
      this.drawHoloCube(ctx, x, y - 17 + bob, 6 + terminal.value, t * (hacking ? 3 : 1.2) + terminal.terminalId, hacking ? '#fff4b0' : UI.amber);
      ctx.fillStyle = rgba(UI.amber, 0.25);
      ctx.fillRect(Math.round(x) - 5, Math.round(y - 12 + bob), 10, 14);
      if (hacking) {
        ctx.fillStyle = '#ffe28a';
        const tx = sim.player[0];
        const ty = sim.player[1] - 18;
        const steps = 10;
        for (let i = 0; i <= steps; i++) {
          const f = ((i / steps) + t * 2) % 1;
          const lx = x + (tx - x) * f;
          const ly = y - 17 + bob + (ty - (y - 17 + bob)) * f + Math.sin(f * Math.PI) * -8;
          ctx.fillRect(Math.round(lx), Math.round(ly), 2, 2);
        }
      }
    }
    if (sim.quotaMet) {
      const x = Math.round(sim.level.extraction[0]);
      const y = Math.round(sim.level.extraction[1]);
      const pulse = (Math.sin(t * 4) + 1) / 2;
      ctx.fillStyle = rgba(UI.green, 0.18 + pulse * 0.1);
      ctx.fillRect(x - 12, y - 120, 24, 120);
      ctx.fillStyle = rgba('#b8ffd8', 0.5);
      ctx.fillRect(x - 3, y - 120, 6, 120);
      drawGlow(ctx, UI.green, x, y, 50, 0.7);
      for (let i = 0; i < 6; i++) {
        const py = y - (((t * 40 + i * 20) % 120));
        ctx.fillStyle = '#b8ffd8';
        ctx.fillRect(x - 10 + ((i * 7) % 20), Math.round(py), 1, 3);
      }
    }
    // Visors and the runner's scarf.
    this.drawScarf(ctx, true);
    const runnerGlow = sim.damageCooldown > 0 ? UI.red : this.theme.runnerLight;
    drawGlow(ctx, runnerGlow, sim.player[0], sim.player[1] - 28, 12, 0.55);
    sim.level.guards.forEach((guard, index) => {
      if (!this.inView(guard.position[0], guard.position[1])) return;
      const color = guard.mode === CHASE ? UI.red : GRADE_COLORS[guard.grade];
      drawGlow(ctx, color, guard.position[0], guard.position[1] - 27, 10, 0.5);
      // Transponder rim: guards stay readable in dark rooms.
      const sprite = this.guardSprite(guard, index);
      ctx.globalAlpha = 0.28;
      const gx = Math.round(guard.position[0]) - SPRITE_ANCHOR.x;
      const gy = Math.round(guard.position[1]) - SPRITE_ANCHOR.y;
      ctx.drawImage(tintedSilhouette(sprite, color), gx, gy);
      ctx.globalAlpha = 1;
    });
    if (!sim.terminated && !sim.truncated) {
      const frames = characterFrames('runner');
      const moving = Math.hypot(sim.velocity[0], sim.velocity[1]) > 10;
      const facing = this.runnerAnim.facing;
      const sprite = moving ? frames.walk[facing][Math.floor((this.runnerAnim.phase * 8) / TAU) % 8] : frames.idle[facing][0];
      ctx.globalAlpha = 0.18;
      ctx.drawImage(tintedSilhouette(sprite, this.theme.runnerLight), Math.round(sim.player[0]) - SPRITE_ANCHOR.x, Math.round(sim.player[1]) - SPRITE_ANCHOR.y);
      ctx.globalAlpha = 1;
    }
    for (const drone of sim.drones) drawGlow(ctx, '#ff2d55', drone.position[0], drone.position[1] - 16, 18, drone.disabledFor > 0 ? 0.2 : 0.8);
    for (const p of this.particles) {
      if (p.glow && this.inView(p.x, p.y, 8)) drawGlow(ctx, p.color, p.x, p.y, 5, 0.45 * (1 - p.age / p.life));
    }
  }

  drawHoloCube(ctx, x, y, size, angle, color) {
    const points = [];
    for (const [a, b, c] of [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]) {
      const rx = a * Math.cos(angle) - c * Math.sin(angle);
      const rz = a * Math.sin(angle) + c * Math.cos(angle);
      const ry = b * Math.cos(0.5) - rz * Math.sin(0.5);
      points.push([x + rx * size * 0.7, y + ry * size * 0.7]);
    }
    ctx.fillStyle = color;
    for (const [i, j] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) {
      line(ctx, points[i][0], points[i][1], points[j][0], points[j][1]);
    }
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
  }

  drawScarf(ctx, emissive) {
    const points = this.scarf;
    if (points.length < 3 || this.sim.terminated) return;
    const accent = this.theme.accent;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1];
      const b = points[i];
      const wave = Math.sin(this.time * 12 - i * 0.8) * (i * 0.25);
      const t = i / points.length;
      ctx.fillStyle = emissive ? rgba(t < 0.5 ? UI.cyan : accent, 0.5 * (1 - t)) : (t < 0.5 ? '#1a8ab8' : '#6a2a88');
      const width = Math.max(1, Math.round(3 - t * 3));
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y)));
      for (let k = 0; k < steps; k++) {
        const f = k / steps;
        ctx.fillRect(Math.round(a.x + (b.x - a.x) * f + (i > 1 ? wave : 0)), Math.round(a.y + (b.y - a.y) * f + (i > 1 ? wave * 0.5 : 0)), width, width);
      }
    }
  }

  drawRings(ctx, over) {
    for (const ring of this.rings) {
      const alpha = 1 - ring.age / ring.life;
      if (!over) continue;
      ctx.fillStyle = rgba(ring.color, alpha);
      if (ring.dash) arc(ctx, ring.x, ring.y, ring.r, 0, TAU, ring.dash);
      else {
        strokeCircle(ctx, ring.x, ring.y, ring.r);
        if (ring.r > 3) {
          ctx.fillStyle = rgba(ring.color, alpha * 0.4);
          strokeCircle(ctx, ring.x, ring.y, ring.r - 2);
        }
      }
    }
  }

  drawActors(ctx) {
    const sim = this.sim;
    const actors = [];
    for (const camera of sim.level.cameras) actors.push({ y: camera.position[1], draw: () => this.drawCamera(ctx, camera) });
    sim.level.guards.forEach((guard, index) => actors.push({ y: guard.position[1], draw: () => this.drawGuard(ctx, guard, index) }));
    actors.push({ y: sim.player[1], draw: () => this.drawRunner(ctx) });
    for (const drone of sim.drones) actors.push({ y: drone.position[1] + 1000, draw: () => this.drawDrone(ctx, drone) });
    actors.sort((a, b) => a.y - b.y);
    for (const actor of actors) actor.draw();
  }

  drawShadow(ctx, x, y, w) {
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.fillRect(Math.round(x - w / 2) + 1, Math.round(y) - 1, w - 2, 1);
    ctx.fillRect(Math.round(x - w / 2), Math.round(y), w, 2);
    ctx.fillRect(Math.round(x - w / 2) + 1, Math.round(y) + 2, w - 2, 1);
  }

  drawRunner(ctx) {
    const sim = this.sim;
    const frames = characterFrames('runner');
    const x = Math.round(sim.player[0]);
    const y = Math.round(sim.player[1]);
    for (const ghost of this.trail) {
      ctx.globalAlpha = 0.55 * (1 - ghost.age / 0.32);
      const sprite = frames.walk[ghost.facing][ghost.frame];
      ctx.drawImage(tintedSilhouette(sprite, this.theme.accent), Math.round(ghost.x) - SPRITE_ANCHOR.x, Math.round(ghost.y) - SPRITE_ANCHOR.y);
    }
    ctx.globalAlpha = 1;
    this.drawShadow(ctx, x, y, 16);
    if (!sim.terminated && !sim.truncated) {
      // Rotating ground marker so the runner is always findable.
      ctx.fillStyle = '#6fe5ff';
      const spin = this.reducedMotion ? 0 : this.time * 3;
      for (let i = 0; i < 3; i++) {
        const a = spin + (i * TAU) / 3;
        for (let k = 0; k < 5; k++) {
          const b = a + k * 0.12;
          ctx.fillRect(Math.round(x + Math.cos(b) * 13), Math.round(y + 1 + Math.sin(b) * 6), 1, 1);
        }
      }
    }
    const facing = this.runnerAnim.facing;
    const behind = facing >= 5 && facing <= 7;
    if (!behind) this.drawScarf(ctx, false);
    if (!(sim.damageCooldown > 0 && Math.floor(this.time * 18) % 2 === 0)) {
      const moving = Math.hypot(sim.velocity[0], sim.velocity[1]) > 10;
      const sprite = moving ? frames.walk[facing][Math.floor((this.runnerAnim.phase * 8) / TAU) % 8] : frames.idle[facing][0];
      const breathe = moving || this.reducedMotion ? 0 : Math.round(Math.sin(this.time * 2.5) * 0.6);
      const outline = tintedSilhouette(sprite, '#6fe5ff');
      ctx.globalAlpha = 0.75;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) ctx.drawImage(outline, x - SPRITE_ANCHOR.x + dx, y - SPRITE_ANCHOR.y + breathe + dy);
      ctx.globalAlpha = 1;
      ctx.drawImage(sprite, x - SPRITE_ANCHOR.x, y - SPRITE_ANCHOR.y + breathe);
    }
    if (behind) this.drawScarf(ctx, false);
  }

  guardSprite(guard, index) {
    const frames = characterFrames(`guard${guard.grade}`);
    const anim = this.guardAnim[index];
    const facing = facingIndex(guard.facing);
    return anim.phase ? frames.walk[facing][Math.floor((anim.phase * 8) / TAU) % 8] : frames.idle[facing][0];
  }

  drawGuard(ctx, guard, index) {
    const x = Math.round(guard.position[0]);
    const y = Math.round(guard.position[1]);
    const sprite = this.guardSprite(guard, index);
    this.drawShadow(ctx, x, y, 18);
    if (guard.attackWindup > 0 && Math.floor(this.time * 24) % 2 === 0) ctx.drawImage(tintedSilhouette(sprite, UI.red), x - SPRITE_ANCHOR.x, y - SPRITE_ANCHOR.y);
    else ctx.drawImage(sprite, x - SPRITE_ANCHOR.x, y - SPRITE_ANCHOR.y);
  }

  drawCamera(ctx, camera) {
    const x = Math.round(camera.position[0]);
    const y = Math.round(camera.position[1]);
    const disabled = camera.disabledFor > 0;
    this.drawShadow(ctx, x, y + 2, 12);
    ctx.fillStyle = '#07070d';
    ctx.fillRect(x - 2, y - 16, 5, 18);
    ctx.fillStyle = '#5a5a78';
    ctx.fillRect(x - 1, y - 16, 2, 17);
    ctx.fillStyle = '#8a8aa8';
    ctx.fillRect(x - 1, y - 16, 1, 17);
    const hx = Math.cos(camera.angle);
    const hy = Math.sin(camera.angle);
    const cx = x + hx * 3;
    const cy = y - 20 + hy * 2;
    ctx.fillStyle = '#07070d';
    fillCircle(ctx, cx, cy, 6.5);
    ctx.fillStyle = disabled ? '#3a3a4a' : '#c8cce8';
    fillCircle(ctx, cx, cy, 5.2);
    ctx.fillStyle = disabled ? '#2a2a36' : '#8a90b8';
    fillCircle(ctx, cx + 1, cy + 1, 3.5);
    ctx.fillStyle = '#07070d';
    fillCircle(ctx, cx + hx * 3.5, cy + hy * 2.5, 2.6);
    ctx.fillStyle = disabled ? '#1a1a22' : camera.detected ? '#ff3b5c' : '#3a4a8a';
    fillCircle(ctx, cx + hx * 3.5, cy + hy * 2.5, 1.6);
    if (disabled) {
      if (Math.random() < 0.25) this.particles.push({ x: cx, y: cy, vx: (Math.random() - 0.5) * 50, vy: -30, life: 0.35, age: 0, color: UI.purple, size: 1, drag: 2, gravity: 60, glow: true });
    } else if (Math.floor(this.time * 2 + camera.cameraId) % 2 === 0) {
      ctx.fillStyle = '#ff3b5c';
      ctx.fillRect(Math.round(cx - hx * 3) - 1, Math.round(cy - 4), 2, 1);
    }
  }

  drawDrone(ctx, drone) {
    const frames = droneFrames();
    const x = Math.round(drone.position[0]);
    const y = Math.round(drone.position[1]);
    const disabled = drone.disabledFor > 0;
    const hover = disabled ? 6 : 22 + Math.round(Math.sin(this.time * 4) * 2);
    this.drawShadow(ctx, x, y, 14);
    const sprite = frames[disabled ? 0 : Math.floor(this.time * 24) % 4];
    ctx.drawImage(sprite, x - 15, y - hover - 12);
    if (drone.attackWindup > 0 && Math.floor(this.time * 20) % 2) {
      ctx.fillStyle = '#ffffff';
      fillCircle(ctx, x, y - hover + 1, 3);
    }
  }

  drawIndicators(ctx) {
    const sim = this.sim;
    const font = getFonts().large;
    sim.level.guards.forEach((guard, index) => {
      const x = Math.round(guard.position[0]);
      const y = Math.round(guard.position[1]);
      if (!this.inView(x, y)) return;
      const anim = this.guardAnim[index];
      const pop = 1 + anim.alertPop * 0.8;
      const bob = this.reducedMotion ? 0 : Math.round(Math.sin(this.time * 6) * 1);
      if (guard.mode === CHASE) {
        font.draw(ctx, '!', x, y - 54 + bob, UI.red, { align: 'center', outline: UI.shadow, scale: pop > 1.4 ? 3 : 2 });
      } else if (guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH) {
        const color = guard.stimulus === 'radio' ? UI.cyan : guard.stimulus === 'sound' ? UI.purple : UI.amber;
        font.draw(ctx, '?', x, y - 54 + bob, color, { align: 'center', outline: UI.shadow, scale: pop > 1.4 ? 3 : 2 });
      }
      if (guard.awareness > 0.01 && guard.mode !== CHASE) {
        ctx.fillStyle = UI.shadow;
        ctx.fillRect(x - 10, y - 45, 20, 4);
        ctx.fillStyle = guard.awareness > 0.6 ? UI.red : UI.amber;
        ctx.fillRect(x - 9, y - 44, Math.max(1, Math.round(18 * guard.awareness)), 2);
      }
      if (guard.radioJammedFor > 0) {
        ctx.fillStyle = UI.purple;
        for (let i = 0; i < 3; i++) if (Math.floor(this.time * 10 + i) % 3) ctx.fillRect(x + 8 + i * 2, y - 40 - i * 2, 1, 1 + i);
      }
    });
    const objective = sim.peekObjective();
    const target = objective ? objective.position : (sim.quotaMet ? sim.level.extraction : null);
    if (target && !sim.terminated && !sim.truncated) {
      const x = target[0];
      const y = target[1] - 40 + (this.reducedMotion ? 0 : Math.sin(this.time * 4) * 3);
      if (this.inView(x, y, -10)) {
        ctx.fillStyle = sim.quotaMet ? UI.green : UI.amber;
        fillPolygon(ctx, [[x - 5, y - 6], [x + 5, y - 6], [x, y]]);
        ctx.fillStyle = UI.shadow;
        ctx.fillRect(Math.round(x) - 1, Math.round(y) - 5, 2, 1);
      }
    }
  }

  drawParticles(ctx) {
    const font = getFonts().small;
    for (const p of this.particles) {
      if (!this.inView(p.x, p.y, 4)) continue;
      if (p.blink && Math.floor((p.age + p.x) * 5) % 3 === 0) continue;
      const x = Math.round(p.x + (p.wobble ? Math.sin(p.age * 2 + p.wobble) * 3 : 0));
      const y = Math.round(p.y);
      if (p.streak) {
        for (let k = 0; k < p.streak; k++) {
          ctx.fillStyle = rgba(p.color, 0.55 * (1 - k / p.streak));
          ctx.fillRect(x, y - k, 1, 1);
        }
        ctx.fillStyle = '#eaffea';
        ctx.fillRect(x, y, 1, 1);
        continue;
      }
      if (p.glyph) {
        font.draw(ctx, p.glyph, x, y, p.color);
        continue;
      }
      ctx.fillStyle = p.color;
      ctx.fillRect(x, y, p.size, p.size);
    }
  }

  drawTexts(ctx) {
    const font = getFonts().large;
    for (const t of this.texts) {
      if (t.age > t.life - 0.25 && Math.floor(t.age * 20) % 2) continue;
      const pop = t.age < 0.12 ? 1 : 0;
      font.draw(ctx, t.message, t.x, t.y - pop * 3, t.color, { align: 'center', outline: UI.shadow, scale: t.scale + pop });
    }
  }

  drawScreenEffects(ctx, viewW, viewH) {
    const sim = this.sim;
    if (this.flash.alpha > 0.02) {
      ctx.fillStyle = rgba(this.flash.color, this.flash.alpha * 0.35);
      ctx.fillRect(0, 0, viewW, viewH);
    }
    if (!this.vignette || this.vignette.width !== viewW || this.vignette.height !== viewH) {
      const [canvas, vctx] = makeCanvas(viewW, viewH);
      const gradient = vctx.createRadialGradient(viewW / 2, viewH / 2, Math.min(viewW, viewH) * 0.35, viewW / 2, viewH / 2, Math.max(viewW, viewH) * 0.72);
      gradient.addColorStop(0, 'rgba(0,0,0,0)');
      gradient.addColorStop(1, 'rgba(0,0,0,0.55)');
      vctx.fillStyle = gradient;
      vctx.fillRect(0, 0, viewW, viewH);
      this.vignette = canvas;
    }
    ctx.drawImage(this.vignette, 0, 0);
    if (sim.lockdown && !sim.terminated && !sim.truncated) {
      const pulse = (Math.sin(this.time * 7) + 1) / 2;
      ctx.fillStyle = rgba(UI.red, 0.08 + pulse * 0.12);
      ctx.fillRect(0, 0, viewW, viewH);
    }
  }

  // The policy's own observation, drawn where it lives in the world.
  drawAiVision(ctx, obs) {
    const sim = this.sim;
    const px = sim.player[0];
    const py = sim.player[1];
    const tx = Math.floor(px / 32);
    const ty = Math.floor(py / 32);
    const size = LOCAL_GRID_SIZE;
    const half = size >> 1;
    const plane = size * size;
    const grid = obs.local_grid;
    for (let ly = 0; ly < size; ly++) {
      for (let lx = 0; lx < size; lx++) {
        const cell = ly * size + lx;
        const x = (tx + lx - half) * 32;
        const y = (ty + ly - half) * 32;
        const danger = grid[6 * plane + cell];
        if (danger > 0) {
          ctx.fillStyle = rgba(UI.red, 0.2 + danger * 0.35);
          ctx.fillRect(x + 2, y + 2, 28, 28);
        } else if (grid[4 * plane + cell] > 0) {
          ctx.fillStyle = rgba(UI.amber, 0.9);
          ctx.fillRect(x + 2, y + 2, 28, 2);
          ctx.fillRect(x + 2, y + 28, 28, 2);
          ctx.fillRect(x + 2, y + 2, 2, 28);
          ctx.fillRect(x + 28, y + 2, 2, 28);
        } else if (grid[5 * plane + cell] > 0) {
          ctx.fillStyle = rgba(UI.green, 0.45);
          ctx.fillRect(x + 2, y + 2, 28, 28);
        } else if (grid[plane + cell] === 0) {
          ctx.fillStyle = rgba(UI.cyan, grid[3 * plane + cell] ? 0.25 : 0.1);
          ctx.fillRect(x + 15, y + 15, 2, 2);
        }
      }
    }
    ctx.fillStyle = rgba(UI.cyan, 0.4);
    const left = (tx - half) * 32;
    const top = (ty - half) * 32;
    const span = size * 32;
    for (const [x0, y0, x1, y1] of [[left, top, left + span, top], [left, top + span, left + span, top + span], [left, top, left, top + span], [left + span, top, left + span, top + span]]) line(ctx, x0, y0, x1, y1, 4);
    // 24 sensor rays: a lidar-like outline of what the geometry rays hit,
    // with danger-weighted rays drawn in red.
    const ends = [];
    for (let i = 0; i < RAY_COUNT; i++) {
      const angle = (i * TAU) / RAY_COUNT;
      const distance = obs.rays[i * 3] * PLAYER_PERCEPTION_DISTANCE;
      ends.push([px + Math.cos(angle) * distance, py + Math.sin(angle) * distance, obs.rays[i * 3 + 1], angle, distance]);
    }
    ctx.fillStyle = rgba(UI.cyan, 0.35);
    for (let i = 0; i < ends.length; i++) {
      const a = ends[i];
      const b = ends[(i + 1) % ends.length];
      line(ctx, a[0], a[1], b[0], b[1], 2);
    }
    for (const [ex, ey, danger, angle, distance] of ends) {
      if (danger > 0.01) {
        ctx.fillStyle = rgba(UI.red, Math.min(1, 0.5 + danger));
        line(ctx, px, py - 10, ex, ey, 2);
      } else {
        ctx.fillStyle = rgba(UI.cyan, 0.3);
        for (let d = 16; d < distance; d += 14) ctx.fillRect(Math.round(px + Math.cos(angle) * d), Math.round(py - 10 + Math.sin(angle) * d), 1, 1);
      }
      ctx.fillStyle = danger > 0.01 ? UI.red : rgba(UI.cyan, 0.8);
      ctx.fillRect(Math.round(ex) - 1, Math.round(ey) - 1, 3, 3);
    }
    const wx = px + obs.objective[4] * 64;
    const wy = py + obs.objective[5] * 64;
    ctx.fillStyle = UI.green;
    line(ctx, px, py, wx, wy, 2);
    fillPolygon(ctx, [[wx, wy - 6], [wx + 6, wy], [wx, wy + 6], [wx - 6, wy]]);
    ctx.fillStyle = UI.shadow;
    ctx.fillRect(Math.round(wx) - 1, Math.round(wy) - 1, 3, 3);
  }

  toScreen(wx, wy) {
    return [wx - this.view.x, wy - this.view.y];
  }
}
