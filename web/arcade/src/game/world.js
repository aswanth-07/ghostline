// Style 1 Architectural Noir World Renderer:
// - Crisp, bright, readable high-DPI architectural environment
// - Exact analytic straight-line ray-cast vision cones for guards & cameras
// - Exact analytic straight-line 360-deg runner visibility polygon sliding
//   smoothly around walls, pillars, and doorways (never pitch black!)
// - Real cleaned 3/4 pixel-art sprite atlases
// - Strictly hides AI sensor rays, waypoint pointers, and off-screen arrows
//   during human play (enabling them ONLY when the AI policy is playing!)
// - Compact, restrained tactical ripples (no noisy oversized sound rings)

import {
  CAMERA_VISION_COSINE, CAMERA_VISION_DISTANCE, GUARD_MODE, GUARD_VISION_BASE_DISTANCE,
  GUARD_VISION_COSINE, GUARD_VISION_DISTANCE_PER_ALERT, HACK_RADIUS, LOCAL_GRID_SIZE,
  PLAYER_PERCEPTION_DISTANCE, PULSE_RADIUS, RAY_COUNT, TILE_SIZE,
} from '../core/config.js';
import { GRADE_COLORS, UI, rgba } from '../engine/palette.js';
import { makeCanvas } from '../engine/draw.js';
import { prerenderLevel } from './tiles.js';
import { buildOccluders, castVisibilityPolygon, castVisionCone, hasAnalyticLOS } from './visibility.js';
import { facingIndex, sprites } from './sprites.js';

const CAMERA_HALF = Math.acos(CAMERA_VISION_COSINE);
const GUARD_HALF = Math.acos(GUARD_VISION_COSINE);
const { CHASE, SUSPICIOUS, INVESTIGATE, SEARCH } = GUARD_MODE;
const TAU = Math.PI * 2;

export class WorldRenderer {
  constructor() {
    this.sim = null;
    this.theme = null;
    this.occluders = null;
    this.camera = { x: 0, y: 0, shake: 0, zoom: 1.6 };
    this.userZoom = 1.0;
    this.viewInsets = { left: 0, right: 0, top: 0, bottom: 0 };
    this.mousePeek = { x: 0, y: 0 };
    this.time = 0;
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.trail = [];
    this.flash = { color: UI.white, alpha: 0 };
    this.hitStop = 0;
    this.reducedMotion = false;
    this.shakeEnabled = true;
    this.maskCanvas = null;
    this.maskCtx = null;
    this.exploredCanvas = null;
    this.exploredCtx = null;
    this.lastExploredSum = -1;
    this.view = { x: 0, y: 0, w: 800, h: 600, zoom: 1.6 };
  }

  setSim(sim, theme) {
    this.sim = sim;
    this.theme = theme;
    this.occluders = buildOccluders(sim);
    this.bakeLevel();
    this.particles = [];
    this.texts = [];
    this.rings = [];
    this.trail = [];
    this.flash = { color: UI.white, alpha: 0 };
    this.hitStop = 0;
    this.guardAnim = sim.level.guards.map(() => ({ phase: 0, alertPop: 0, lastMode: 0 }));
    this.runnerAnim = { phase: 0, facing: 2 };
    this.snapCamera = true;
    this.ambientTimer = 0;
    this.trailTimer = 0;
    this.lastExploredSum = -1;
    this.initExploredCanvas();
  }

  bakeLevel() {
    if (!this.sim || !this.theme) return;
    const baked = prerenderLevel(this.sim.level, this.theme);
    this.layer = baked.canvas;
    this.layerWidth = baked.width;
    this.layerHeight = baked.height;
    this.bakedLights = baked.lights;
    this.twinkles = baked.twinkles;
    this.doors = baked.doors;
    this.atlasVersion = baked.atlasVersion;
  }

  initExploredCanvas() {
    const sim = this.sim;
    if (!sim) return;
    const scale = 4;
    [this.exploredCanvas, this.exploredCtx] = makeCanvas(sim.width * scale, sim.height * scale);
    this.exploredScale = scale;
    this.syncExploredCanvas(true);
  }

  syncExploredCanvas(force = false) {
    const sim = this.sim;
    if (!sim || !this.exploredCtx) return;
    let sum = 0;
    const exp = sim.explored;
    for (let i = 0; i < exp.length; i++) sum += exp[i];
    if (!force && sum === this.lastExploredSum) return;
    this.lastExploredSum = sum;
    const ctx = this.exploredCtx;
    const s = this.exploredScale;
    ctx.clearRect(0, 0, this.exploredCanvas.width, this.exploredCanvas.height);
    ctx.fillStyle = '#ffffff';
    for (let ty = 0; ty < sim.height; ty++) {
      for (let tx = 0; tx < sim.width; tx++) {
        if (exp[ty * sim.width + tx]) {
          ctx.beginPath();
          ctx.arc((tx + 0.5) * s, (ty + 0.5) * s, s * 0.85, 0, TAU);
          ctx.fill();
        }
      }
    }
  }

  adjustZoom(delta) {
    const factor = delta > 0 ? 0.92 : 1.09;
    this.userZoom = Math.max(0.8, Math.min(1.55, this.userZoom * factor));
  }

  ingest(events) {
    for (const event of events) {
      const { x, y } = event;
      switch (event.kind) {
        case 'dash_noise':
          // Restrained boot-burst ripple instead of an oversized 185px screen-blocking ring
          this.rings.push({ x, y, r: 6, max: 34, color: UI.runner, life: 0.28, age: 0, alphaScale: 0.34 });
          break;
        case 'dash':
          this.burst(x, y + 3, 4, '#B2CCE0', 28, 0.28);
          break;
        case 'pulse':
          // Single clean expanding EMP shockwave ring
          this.rings.push({ x, y, r: 8, max: PULSE_RADIUS, color: UI.violet, life: 0.40, age: 0, emp: true, alphaScale: 0.55 });
          this.burst(x, y - 10, 14, UI.violet, 105, 0.45);
          this.shake(3.5);
          this.flash = { color: UI.violet, alpha: 0.12 };
          break;
        case 'hack_tick':
          this.burst(x, y - 12, 2, UI.amber, 24, 0.35, { gravity: -20 });
          break;
        case 'hack_complete':
          this.dataStream(x, y, event.value);
          this.text(`+${event.value} DATA`, x, y - 28, UI.amber, 1.25);
          this.rings.push({ x, y, r: 6, max: 36, color: UI.amber, life: 0.42, age: 0, alphaScale: 0.48 });
          break;
        case 'quota_met':
          this.rings.push({ x, y, r: 8, max: 62, color: UI.green, life: 0.65, age: 0, alphaScale: 0.52 });
          this.burst(x, y - 16, 20, UI.green, 95, 0.8);
          this.text('QUOTA SECURED', x, y - 34, UI.green, 1.6);
          break;
        case 'detected':
          if (event.value >= 0.5) {
            this.text('CAMERA LOCK', x, y - 34, UI.red, 1.15);
            this.rings.push({ x, y, r: 6, max: 52, color: UI.red, life: 0.45, age: 0, alphaScale: 0.6 });
          } else {
            this.text('DETECTED', x, y - 38, UI.red, 0.95);
          }
          this.flash = { color: UI.red, alpha: 0.14 };
          break;
        case 'damage':
          this.burst(x, y - 12, 18, UI.red, 100, 0.48);
          this.text('-1 INTEGRITY', x, y - 36, UI.red, 1.15);
          this.shake(7);
          this.flash = { color: UI.red, alpha: 0.28 };
          this.hitStop = 0.05;
          break;
        case 'drone_warning':
          this.text('DRONE INBOUND', x, y - 40, UI.orange, 1.8);
          break;
        case 'drone_deployed':
          this.rings.push({ x, y, r: 4, max: 44, color: UI.red, life: 0.55, age: 0, alphaScale: 0.48 });
          this.burst(x, y, 16, UI.orange, 80, 0.6);
          break;
        case 'lockdown':
          this.flash = { color: UI.red, alpha: 0.24 };
          this.shake(4.5);
          break;
        case 'extracted':
          this.burst(x, y - 12, 36, UI.green, 120, 1.1, { gravity: -25 });
          this.rings.push({ x, y, r: 6, max: 72, color: UI.green, life: 0.8, age: 0, alphaScale: 0.55 });
          this.flash = { color: UI.green, alpha: 0.16 };
          break;
        case 'failure':
          this.flash = { color: UI.red, alpha: 0.32 };
          this.shake(8);
          break;
        default:
          break;
      }
    }
  }

  shake(amount) {
    if (this.shakeEnabled && !this.reducedMotion) this.camera.shake = Math.max(this.camera.shake, amount);
  }

  burst(x, y, count, color, speed, life, { gravity = 45 } = {}) {
    const n = this.reducedMotion ? Math.ceil(count / 3) : count;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const v = speed * (0.3 + Math.random() * 0.7);
      this.particles.push({
        x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.15,
        life: life * (0.5 + Math.random() * 0.5), age: 0, color, size: Math.random() < 0.35 ? 2.2 : 1.4, drag: 2.8, gravity,
      });
    }
  }

  dataStream(x, y, value) {
    for (let i = 0; i < 10 + value * 5; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 14, y: y - 14 + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 65, vy: -40 - Math.random() * 40,
        life: 0.6 + Math.random() * 0.35, age: 0, color: Math.random() < 0.45 ? '#F7DC94' : UI.amber,
        size: 2, drag: 1.5, homing: true,
      });
    }
  }

  text(message, x, y, color, life = 1.2) {
    this.texts.push({ message, x, y, color, life, age: 0 });
  }

  computeZoom(viewW, viewH) {
    const availW = Math.max(300, viewW - this.viewInsets.left - this.viewInsets.right);
    const availH = Math.max(240, viewH - this.viewInsets.top - this.viewInsets.bottom);
    const base = Math.max(1.22, Math.min(1.95, Math.min(availW / 680, availH / 410)));
    return base * this.userZoom;
  }

  update(dt, viewW, viewH, options = {}) {
    const sim = this.sim;
    if (!sim) return;
    if (this.atlasVersion !== sprites.loadedCount) this.bakeLevel();

    if (this.hitStop > 0) {
      this.hitStop = Math.max(0, this.hitStop - dt);
      dt *= 0.2;
    }

    this.time += dt;
    const zoom = this.computeZoom(viewW, viewH);
    this.camera.zoom += (zoom - this.camera.zoom) * (1 - Math.exp(-dt * 8));

    const focus = options.focus || [sim.player[0], sim.player[1]];
    const vel = options.focus ? [0, 0] : sim.velocity;
    const inset = this.viewInsets;
    const worldViewW = viewW / this.camera.zoom;
    const worldViewH = viewH / this.camera.zoom;
    const leftW = inset.left / this.camera.zoom;
    const rightW = inset.right / this.camera.zoom;
    const topW = inset.top / this.camera.zoom;
    const botW = inset.bottom / this.camera.zoom;
    const centerX = (leftW + worldViewW - rightW) * 0.5;
    const centerY = (topW + worldViewH - botW) * 0.5;

    const peekX = options.mousePeek ? this.mousePeek.x : 0;
    const peekY = options.mousePeek ? this.mousePeek.y : 0;
    const targetX = focus[0] + vel[0] * 0.26 + peekX - centerX;
    const targetY = focus[1] + vel[1] * 0.26 + peekY - centerY - 6;

    const availW = worldViewW - leftW - rightW;
    const availH = worldViewH - topW - botW;
    const clampX = (v) => (this.layerWidth <= availW ? this.layerWidth * 0.5 - centerX : Math.max(-leftW - 20, Math.min(this.layerWidth - worldViewW + rightW + 20, v)));
    const clampY = (v) => (this.layerHeight <= availH ? this.layerHeight * 0.5 - centerY : Math.max(-topW - 20, Math.min(this.layerHeight - worldViewH + botW + 20, v)));

    if (this.snapCamera) {
      this.camera.x = clampX(targetX);
      this.camera.y = clampY(targetY);
      this.camera.zoom = zoom;
      this.snapCamera = false;
    } else {
      const k = 1 - Math.exp(-dt * 6.5);
      this.camera.x += (clampX(targetX) - this.camera.x) * k;
      this.camera.y += (clampY(targetY) - this.camera.y) * k;
    }

    this.camera.shake = Math.max(0, this.camera.shake - dt * 28);
    this.flash.alpha = Math.max(0, this.flash.alpha - dt * 2.4);

    const speed = Math.hypot(sim.velocity[0], sim.velocity[1]);
    this.runnerAnim.facing = facingIndex(Math.atan2(sim.heading[1], sim.heading[0]));
    this.runnerAnim.phase = speed > 10 ? this.runnerAnim.phase + dt * (speed / 12) : 0;
    if (speed > 170) {
      this.trailTimer += dt;
      if (this.trailTimer > 0.045) {
        this.trailTimer = 0;
        const pose = sprites.resolveRunnerPose(sim, this.runnerAnim);
        this.trail.push({ x: sim.player[0], y: sim.player[1], pose, age: 0 });
      }
    }
    for (const ghost of this.trail) ghost.age += dt;
    this.trail = this.trail.filter((g) => g.age < 0.24);

    sim.level.guards.forEach((guard, i) => {
      const anim = this.guardAnim[i];
      const gSpeed = Math.hypot(guard.velocity[0], guard.velocity[1]);
      anim.phase = gSpeed > 4 ? anim.phase + dt * (gSpeed / 12) : 0;
      if (guard.mode !== anim.lastMode) {
        anim.alertPop = 1;
        anim.lastMode = guard.mode;
      }
      anim.alertPop = Math.max(0, anim.alertPop - dt * 3);
    });

    for (const door of this.doors) {
      const cx = (door.tx + 0.5) * TILE_SIZE;
      const cy = (door.ty + 0.5) * TILE_SIZE;
      let near = Math.hypot(sim.player[0] - cx, sim.player[1] - cy) < 56;
      for (const g of sim.level.guards) if (Math.hypot(g.position[0] - cx, g.position[1] - cy) < 56) near = true;
      for (const d of sim.drones) if (Math.hypot(d.position[0] - cx, d.position[1] - cy) < 56) near = true;
      door.open = Math.max(0, Math.min(1, door.open + (near ? dt * 7 : -dt * 3.5)));
    }

    for (const ring of this.rings) {
      ring.age += dt;
      const t = Math.min(1, ring.age / ring.life);
      ring.r = ring.max * (1 - (1 - t) ** 3);
    }
    this.rings = this.rings.filter((r) => r.age < r.life);

    for (const t of this.texts) {
      t.age += dt;
      t.y -= dt * 16;
    }
    this.texts = this.texts.filter((t) => t.age < t.life);

    const px = sim.player[0];
    const py = sim.player[1];
    for (const p of this.particles) {
      p.age += dt;
      if (p.homing) {
        p.vx += (px - p.x) * dt * 18;
        p.vy += (py - 16 - p.y) * dt * 18;
      }
      p.vy += (p.gravity || 0) * dt;
      const drag = Math.exp(-(p.drag || 0) * dt);
      p.vx *= drag;
      p.vy *= drag;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    this.particles = this.particles.filter((p) => p.age < p.life);
    if (this.particles.length > 360) this.particles.splice(0, this.particles.length - 360);

    this.ambient(dt, worldViewW, worldViewH);
    this.syncExploredCanvas();
  }

  ambient(dt, worldViewW, worldViewH) {
    if (this.reducedMotion) return;
    const kind = this.theme.particles;
    const rate = { dust: 3, motes: 4, spores: 3, frost: 9, embers: 7 }[kind] || 3;
    this.ambientTimer += dt * rate;
    while (this.ambientTimer > 1) {
      this.ambientTimer -= 1;
      const x = this.camera.x + Math.random() * worldViewW;
      const y = this.camera.y + Math.random() * worldViewH;
      if (kind === 'frost') this.particles.push({ x, y: this.camera.y - 6, vx: -5 + Math.random() * 3, vy: 16 + Math.random() * 12, life: 5.5, age: 0, color: 'rgba(220,240,255,0.36)', size: 1.4, wobble: Math.random() * 6 });
      else if (kind === 'embers') this.particles.push({ x, y: this.camera.y + worldViewH + 4, vx: -4 + Math.random() * 8, vy: -18 - Math.random() * 18, life: 4, age: 0, color: Math.random() < 0.5 ? 'rgba(230,178,76,0.45)' : 'rgba(224,132,64,0.38)', size: 1.5, wobble: Math.random() * 6 });
      else if (kind === 'spores') this.particles.push({ x, y, vx: (Math.random() - 0.5) * 8, vy: (Math.random() - 0.5) * 8, life: 4, age: 0, color: 'rgba(130,210,180,0.28)', size: 1.3, wobble: Math.random() * 6 });
      else this.particles.push({ x, y, vx: 2.5 + Math.random() * 2.5, vy: 1.2, life: 5, age: 0, color: 'rgba(200,218,238,0.18)', size: 1.2, wobble: Math.random() * 6 });
    }
  }

  interpolatedPlayer(session) {
    const sim = this.sim;
    if (!session) return [sim.player[0], sim.player[1]];
    const a = session.interpAlpha;
    return [
      session.prevPlayer[0] + (sim.player[0] - session.prevPlayer[0]) * a,
      session.prevPlayer[1] + (sim.player[1] - session.prevPlayer[1]) * a,
    ];
  }

  interpolatedGuard(guard, index, session) {
    if (!session || !session.prevGuards[index]) return [guard.position[0], guard.position[1]];
    const a = session.interpAlpha;
    const prev = session.prevGuards[index];
    return [prev[0] + (guard.position[0] - prev[0]) * a, prev[1] + (guard.position[1] - prev[1]) * a];
  }

  interpolatedDrone(drone, index, session) {
    if (!session || !session.prevDrones[index]) return [drone.position[0], drone.position[1]];
    const a = session.interpAlpha;
    const prev = session.prevDrones[index];
    return [prev[0] + (drone.position[0] - prev[0]) * a, prev[1] + (drone.position[1] - prev[1]) * a];
  }

  inView(x, y, margin = 64) {
    const v = this.view;
    return x > v.x - margin && x < v.x + v.w + margin && y > v.y - margin && y < v.y + v.h + margin;
  }

  // ------------------------------------------------------------------ draw
  draw(ctx, viewW, viewH, options = {}) {
    const sim = this.sim;
    if (!sim) return;
    const session = options.session || null;
    const isAgent = Boolean(session && session.controller === 'agent');
    const zoom = this.camera.zoom;
    const shake = this.camera.shake;
    const sx = shake ? (Math.random() - 0.5) * shake : 0;
    const sy = shake ? (Math.random() - 0.5) * shake : 0;
    const camX = this.camera.x + sx / zoom;
    const camY = this.camera.y + sy / zoom;
    const worldW = viewW / zoom;
    const worldH = viewH / zoom;
    this.view = { x: camX, y: camY, w: worldW, h: worldH, zoom };

    const [px, py] = this.interpolatedPlayer(session);
    const agentSightOnly = isAgent && Boolean(options.agentSightOnly);
    const showVisionPolygon = !options.titleMode;
    const playerVisPoly = showVisionPolygon
      ? castVisibilityPolygon(this.occluders, px, py, PLAYER_PERCEPTION_DISTANCE, 64)
      : null;

    ctx.fillStyle = this.theme.void;
    ctx.fillRect(0, 0, viewW, viewH);

    // 1. Rich Architectural Facility Layer
    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.layer, 0, 0, this.layer.width, this.layer.height, 0, 0, this.layerWidth, this.layerHeight);

    this.drawTwinkles(ctx);
    this.drawDoors(ctx);
    this.drawExtractionPad(ctx);
    this.drawTerminals(ctx, px, py);

    // 2. Exact Straight-Line Analytic Guard & Camera Vision Cones
    this.drawAnalyticCones(ctx, session, px, py, agentSightOnly);

    // 3. Subtle path trail (only in AI Watch mode so manual play stays pure & clean)
    if (isAgent && session.path.length > 1 && !options.titleMode) {
      this.drawPathRibbon(ctx, session.path, 'rgba(126,196,232,0.28)', 1.25);
    }

    // 4. 24-Ray LiDAR & 15x15 tensor overlay ONLY when AI is playing!
    if (isAgent && options.observation && !options.titleMode) {
      this.drawAiVision(ctx, options.observation, px, py);
    }

    // 5. Y-Sorted Actors (Cleaned 3/4 Sprites)
    this.drawActors(ctx, session, px, py, agentSightOnly);

    // 6. Restrained active ripples & particles
    this.drawRings(ctx);
    this.drawParticles(ctx);

    // 7. Crisp warm/cool illumination boost inside live straight-line visibility polygon
    if (playerVisPoly && playerVisPoly.length > 2) {
      ctx.save();
      ctx.beginPath();
      playerVisPoly.forEach(([vx, vy], i) => (i ? ctx.lineTo(vx, vy) : ctx.moveTo(vx, vy)));
      ctx.closePath();
      ctx.clip();
      const rg = ctx.createRadialGradient(px, py - 6, 8, px, py - 6, 260);
      rg.addColorStop(0, 'rgba(210,232,248,0.11)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = rg;
      ctx.fillRect(px - 260, py - 260, 520, 520);
      ctx.restore();
    }

    ctx.restore();

    // 8. TRUE STRAIGHT-LINE VISIBILITY SHADOW VEIL (bright & readable, cuts cleanly around corners!)
    if (playerVisPoly && playerVisPoly.length > 2) {
      this.drawVisibilityVeil(ctx, viewW, viewH, camX, camY, zoom, px, py, playerVisPoly, agentSightOnly);
    }

    // 9. Top-layer AI Ghost hologram, guard states & floating callouts
    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);
    if (options.ghost && !options.titleMode) {
      this.drawGhost(ctx, options.ghost, sim.elapsedTicks);
    }
    this.drawGuardIndicators(ctx, session, px, py, agentSightOnly);
    if (isAgent && !options.titleMode) this.drawObjectiveMarker(ctx);
    this.drawTexts(ctx);
    ctx.restore();

    // 10. Off-screen pointer ONLY when AI is playing (human uses the clean Tactical Facility Map!)
    if (isAgent && !options.titleMode) this.drawOffscreenPointers(ctx, viewW, viewH, camX, camY, zoom);
    this.drawScreenEffects(ctx, viewW, viewH);
  }

  // Smooth straight-line visibility polygon over readable tactical facility shadow.
  drawVisibilityVeil(ctx, viewW, viewH, camX, camY, zoom, px, py, poly, agentSightOnly) {
    const mw = Math.ceil(viewW);
    const mh = Math.ceil(viewH);
    if (!this.maskCanvas || this.maskCanvas.width !== mw || this.maskCanvas.height !== mh) {
      [this.maskCanvas, this.maskCtx] = makeCanvas(mw, mh);
    }
    const m = this.maskCtx;
    m.setTransform(1, 0, 0, 1, 0, 0);
    m.globalCompositeOperation = 'source-over';
    m.clearRect(0, 0, mw, mh);

    // Readable architectural shadow outside live sight (deep only in strict Agent Sight mode)
    m.fillStyle = agentSightOnly ? 'rgba(7,10,15,0.84)' : 'rgba(8,11,17,0.44)';
    m.fillRect(0, 0, mw, mh);

    // Soft feathered explored-room memory lifts shadow further to ~20%
    if (this.exploredCanvas) {
      m.save();
      m.globalCompositeOperation = 'destination-out';
      m.globalAlpha = agentSightOnly ? 0.24 : 0.50;
      m.imageSmoothingEnabled = true;
      m.imageSmoothingQuality = 'high';
      m.scale(zoom, zoom);
      m.translate(-camX, -camY);
      m.drawImage(this.exploredCanvas, 0, 0, this.layerWidth, this.layerHeight);
      m.restore();
    }

    // Razor-sharp straight-line analytic runner visibility polygon (100% clear illumination)
    m.save();
    m.globalCompositeOperation = 'destination-out';
    m.scale(zoom, zoom);
    m.translate(-camX, -camY);
    m.beginPath();
    for (let i = 0; i < poly.length; i++) {
      const [vx, vy] = poly[i];
      if (i === 0) m.moveTo(vx, vy);
      else m.lineTo(vx, vy);
    }
    m.closePath();
    const grad = m.createRadialGradient(px, py, PLAYER_PERCEPTION_DISTANCE * 0.62, px, py, PLAYER_PERCEPTION_DISTANCE);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.88, 'rgba(255,255,255,0.96)');
    grad.addColorStop(1, 'rgba(255,255,255,0.28)');
    m.fillStyle = grad;
    m.fill();
    m.restore();

    ctx.drawImage(this.maskCanvas, 0, 0, viewW, viewH);

    // Clean subtle straight-line sight-cone edge gleam
    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(-camX, -camY);
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      const [vx, vy] = poly[i];
      if (i === 0) ctx.moveTo(vx, vy);
      else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
    ctx.strokeStyle = agentSightOnly ? 'rgba(126,196,232,0.34)' : 'rgba(205,224,244,0.12)';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }

  drawAnalyticCones(ctx, session, px, py, agentSightOnly) {
    const sim = this.sim;
    const drawCone = (ox, oy, angle, half, dist, state, isCamera) => {
      if (!this.inView(ox, oy, dist + 32)) return;
      if (agentSightOnly && (Math.hypot(ox - px, oy - py) > PLAYER_PERCEPTION_DISTANCE + 40 || !hasAnalyticLOS(this.occluders, px, py, ox, oy))) {
        return;
      }
      const pts = castVisionCone(this.occluders, ox, oy, angle, half, dist, 28);
      if (pts.length < 3) return;

      const palette = state === 2
        ? { fill0: 'rgba(224,82,99,0.44)', fill1: 'rgba(224,82,99,0.10)', stroke: 'rgba(224,82,99,0.92)' }
        : state === 1
          ? { fill0: 'rgba(238,158,64,0.36)', fill1: 'rgba(238,158,64,0.08)', stroke: 'rgba(238,158,64,0.82)' }
          : isCamera
            ? { fill0: 'rgba(230,178,76,0.23)', fill1: 'rgba(230,178,76,0.05)', stroke: 'rgba(230,178,76,0.52)' }
            : { fill0: 'rgba(210,228,248,0.21)', fill1: 'rgba(210,228,248,0.04)', stroke: 'rgba(210,228,248,0.44)' };

      const grad = ctx.createRadialGradient(ox, oy, 4, ox, oy, dist);
      grad.addColorStop(0, palette.fill0);
      grad.addColorStop(0.76, palette.fill1);
      grad.addColorStop(1, 'rgba(0,0,0,0)');

      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) {
        if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
        else ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.strokeStyle = palette.stroke;
      ctx.lineWidth = state === 2 ? 1.5 : 1.05;
      ctx.stroke();

      // Dashed electronic laser center beam for sweeping cameras
      if (isCamera) {
        const mid = pts[Math.floor(pts.length * 0.5)];
        ctx.save();
        ctx.strokeStyle = state === 2 ? 'rgba(255,112,128,0.85)' : state === 1 ? 'rgba(250,188,88,0.75)' : 'rgba(230,178,76,0.44)';
        ctx.lineWidth = state === 2 ? 1.4 : 0.9;
        ctx.setLineDash([5, 5]);
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(mid[0], mid[1]);
        ctx.stroke();
        ctx.restore();
      }
    };

    for (const camera of sim.level.cameras) {
      if (camera.disabledFor > 0) continue;
      const state = camera.detected ? 2 : camera.awareness > 0.05 ? 1 : 0;
      drawCone(camera.position[0], camera.position[1], camera.angle, CAMERA_HALF, CAMERA_VISION_DISTANCE, state, true);
      if (camera.detected) {
        ctx.save();
        ctx.strokeStyle = 'rgba(224,82,99,0.82)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(camera.position[0], camera.position[1] - 5);
        ctx.lineTo(px, py - 12);
        ctx.stroke();
        ctx.restore();
      }
    }

    const alert = sim.alertTier;
    const guardDist = GUARD_VISION_BASE_DISTANCE + GUARD_VISION_DISTANCE_PER_ALERT * alert;
    sim.level.guards.forEach((guard, i) => {
      const [gx, gy] = this.interpolatedGuard(guard, i, session);
      const chasing = guard.mode === CHASE;
      const wary = guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH || guard.awareness > 0.05;
      drawCone(gx, gy, guard.facing, GUARD_HALF, guardDist, chasing ? 2 : wary ? 1 : 0, false);
    });
  }

  drawTwinkles(ctx) {
    for (const t of this.twinkles) {
      if (!this.inView(t.x, t.y, 16)) continue;
      const cycle = (((this.time / t.period + t.phase) % 1) + 1) % 1;
      ctx.fillStyle = cycle < 0.35 ? t.colorA : t.colorB;
      ctx.fillRect(t.x, t.y, 2, 1.5);
    }
  }

  drawDoors(ctx) {
    const theme = this.theme;
    for (const door of this.doors) {
      const x = door.tx * TILE_SIZE;
      const y = door.ty * TILE_SIZE;
      if (!this.inView(x, y, 40)) continue;
      const gap = door.open * 11.5;
      if (door.orientation === 'h') {
        const panelW = Math.max(0, 12.5 - gap);
        ctx.fillStyle = '#3C495E';
        ctx.fillRect(x + 3, y + 13, panelW, 6);
        ctx.fillRect(x + 29 - panelW, y + 13, panelW, 6);
        ctx.fillStyle = 'rgba(255,255,255,0.20)';
        ctx.fillRect(x + 3, y + 13, panelW, 1);
        ctx.fillRect(x + 29 - panelW, y + 13, panelW, 1);
        ctx.fillStyle = door.open > 0.4 ? UI.green : theme.doorLight;
        ctx.fillRect(x + 13, y + 10.5, 6, 1.8);
      } else {
        const panelH = Math.max(0, 12.5 - gap);
        ctx.fillStyle = '#3C495E';
        ctx.fillRect(x + 13, y + 3, 6, panelH);
        ctx.fillRect(x + 13, y + 29 - panelH, 6, panelH);
        ctx.fillStyle = door.open > 0.4 ? UI.green : theme.doorLight;
        ctx.fillRect(x + 20.5, y + 13, 1.8, 6);
      }
    }
  }

  drawExtractionPad(ctx) {
    const sim = this.sim;
    const x = sim.level.extraction[0];
    const y = sim.level.extraction[1];
    if (!this.inView(x, y, 48)) return;
    const active = sim.quotaMet;
    const pulse = (Math.sin(this.time * 3.2) + 1) * 0.5;

    ctx.fillStyle = active ? 'rgba(82,199,140,0.18)' : 'rgba(255,255,255,0.04)';
    ctx.beginPath();
    ctx.arc(x, y, 24, 0, TAU);
    ctx.fill();

    ctx.strokeStyle = active ? rgba(UI.green, 0.78 + pulse * 0.2) : 'rgba(155,172,192,0.36)';
    ctx.lineWidth = active ? 1.8 : 1;
    ctx.beginPath();
    ctx.arc(x, y, 23, 0, TAU);
    ctx.stroke();

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(active && !this.reducedMotion ? this.time * 0.75 : 0);
    ctx.strokeStyle = active ? UI.green : 'rgba(155,172,192,0.32)';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4;
      ctx.beginPath();
      ctx.arc(0, 0, 16, a - 0.35, a + 0.35);
      ctx.stroke();
    }
    ctx.restore();

    ctx.fillStyle = active ? UI.green : 'rgba(224,82,99,0.72)';
    ctx.beginPath();
    ctx.arc(x, y, 3.4, 0, TAU);
    ctx.fill();
  }

  drawTerminals(ctx, px, py) {
    const sim = this.sim;
    const objective = sim.peekObjective();
    for (const terminal of sim.level.terminals) {
      const x = terminal.position[0];
      const y = terminal.position[1];
      if (!this.inView(x, y, 64)) continue;

      const activeNeed = !terminal.completed && !sim.quotaMet;
      if (activeNeed) {
        const focus = terminal === objective;
        const hacking = sim.activeHack === terminal.terminalId;
        ctx.save();
        ctx.strokeStyle = hacking ? rgba(UI.amber, 0.82) : rgba(UI.amber, focus ? 0.44 : 0.24);
        ctx.lineWidth = hacking ? 1.4 : 0.9;
        ctx.setLineDash([4, 5]);
        ctx.lineDashOffset = this.reducedMotion ? 0 : -this.time * (hacking ? 18 : 6);
        ctx.beginPath();
        ctx.arc(x, y, HACK_RADIUS, 0, TAU);
        ctx.stroke();
        ctx.restore();

        if (terminal.progress > 0) {
          const frac = Math.min(1, terminal.progress / terminal.hackSeconds);
          ctx.strokeStyle = '#F7DC94';
          ctx.lineWidth = 2.6;
          ctx.beginPath();
          ctx.arc(x, y, HACK_RADIUS - 2, -Math.PI / 2, -Math.PI / 2 + frac * TAU);
          ctx.stroke();
        }

        if (hacking) {
          ctx.strokeStyle = 'rgba(230,178,76,0.36)';
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(x, y - 10);
          ctx.lineTo(px, py - 14);
          ctx.stroke();
          ctx.fillStyle = '#F7DC94';
          for (let k = 0; k < 5; k++) {
            const f = ((k / 5) + this.time * 1.4) % 1;
            const lx = x + (px - x) * f;
            const ly = (y - 10) + ((py - 14) - (y - 10)) * f;
            ctx.beginPath();
            ctx.arc(lx, ly, 1.8, 0, TAU);
            ctx.fill();
          }
        }
      }

      ctx.fillStyle = 'rgba(0,0,0,0.40)';
      ctx.beginPath();
      ctx.ellipse(x, y + 3, 13, 5, 0, 0, TAU);
      ctx.fill();
      sprites.drawTerminal(ctx, x, y, terminal.completed || sim.quotaMet);

      if (activeNeed || terminal.completed) {
        const col = terminal.completed ? UI.green : UI.amber;
        const pipW = terminal.value * 5 - 2;
        for (let i = 0; i < terminal.value; i++) {
          ctx.fillStyle = col;
          ctx.fillRect(x - pipW * 0.5 + i * 5, y - 24, 3, 3);
        }
      }
    }
  }

  drawPathRibbon(ctx, path, color, width) {
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < path.length; i++) {
      if (i === 0) ctx.moveTo(path[i][0], path[i][1]);
      else ctx.lineTo(path[i][0], path[i][1]);
    }
    ctx.stroke();
    ctx.restore();
  }

  drawGhost(ctx, ghost, elapsedTicks) {
    const samples = ghost.samples;
    const fields = 7;
    const totalFrames = Math.floor(samples.length / fields);
    if (totalFrames < 1) return;
    const fExact = Math.min(totalFrames - 1, elapsedTicks / ghost.stride);
    const i0 = Math.floor(fExact);
    const i1 = Math.min(totalFrames - 1, i0 + 1);
    const t = fExact - i0;
    const o0 = i0 * fields;
    const o1 = i1 * fields;
    const gx = samples[o0] + (samples[o1] - samples[o0]) * t;
    const gy = samples[o0 + 1] + (samples[o1 + 1] - samples[o0 + 1]) * t;
    const hx = samples[o0 + 2];
    const hy = samples[o0 + 3];
    const data = Math.round(samples[o0 + 5]);
    const done = samples[o0 + 6] > 0.5;

    ctx.save();
    ctx.strokeStyle = 'rgba(138,196,230,0.48)';
    ctx.lineWidth = 1.25;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    const startIdx = Math.max(0, i0 - 36);
    for (let k = startIdx; k <= i0; k++) {
      const sx = samples[k * fields];
      const sy = samples[k * fields + 1];
      if (k === startIdx) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.lineTo(gx, gy);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = 'rgba(138,196,230,0.72)';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.ellipse(gx, gy + 1, 11, 5, 0, 0, TAU);
    ctx.stroke();

    const angle = Math.atan2(hy, hx);
    const dirPose = { atlas: 'chars', rect: sprites.resolveRunnerPose({ velocity: [0, 0], heading: [hx, hy], damageCooldown: 0, activeHack: null }, { facing: facingIndex(angle), phase: 0 }).rect, flip: hx < -0.1, height: 38 };
    const drawn = sprites.drawSpritePose(ctx, dirPose, gx, gy, { alpha: done ? 0.28 : 0.55, tint: '#8AC4E6' });
    if (!drawn) {
      ctx.globalAlpha = 0.55;
      sprites.drawFallbackRunner(ctx, gx, gy, angle, '#8AC4E6');
    }

    ctx.globalAlpha = 0.90;
    ctx.font = '600 7.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    const label = done ? `AI DONE ${ghost.durationSeconds.toFixed(1)}s` : `AI · ${data}/${ghost.quota}`;
    const w = ctx.measureText(label).width + 8;
    ctx.fillStyle = 'rgba(12,15,20,0.86)';
    ctx.fillRect(gx - w * 0.5, gy - 47, w, 12);
    ctx.strokeStyle = 'rgba(138,196,230,0.48)';
    ctx.lineWidth = 0.7;
    ctx.strokeRect(gx - w * 0.5, gy - 47, w, 12);
    ctx.fillStyle = '#B4DDF4';
    ctx.fillText(label, gx, gy - 38.5);
    ctx.restore();
  }

  drawActors(ctx, session, px, py, agentSightOnly) {
    const sim = this.sim;
    const actors = [];

    for (const camera of sim.level.cameras) {
      if (!this.inView(camera.position[0], camera.position[1], 40)) continue;
      if (agentSightOnly && (Math.hypot(camera.position[0] - px, camera.position[1] - py) > PLAYER_PERCEPTION_DISTANCE || !hasAnalyticLOS(this.occluders, px, py, camera.position[0], camera.position[1]))) continue;
      actors.push({ y: camera.position[1], draw: () => sprites.drawCamera(ctx, camera, camera.position[0], camera.position[1]) });
    }

    sim.level.guards.forEach((guard, i) => {
      const [gx, gy] = this.interpolatedGuard(guard, i, session);
      if (!this.inView(gx, gy, 48)) return;
      const inLos = Math.hypot(gx - px, gy - py) <= PLAYER_PERCEPTION_DISTANCE && hasAnalyticLOS(this.occluders, px, py, gx, gy);
      if (agentSightOnly && !inLos) return;
      actors.push({ y: gy, draw: () => this.drawGuard(ctx, guard, i, gx, gy, inLos) });
    });

    actors.push({ y: py, draw: () => this.drawRunner(ctx, px, py) });

    sim.drones.forEach((drone, i) => {
      const [dx, dy] = this.interpolatedDrone(drone, i, session);
      if (!this.inView(dx, dy, 48)) return;
      const inLos = Math.hypot(dx - px, dy - py) <= PLAYER_PERCEPTION_DISTANCE && hasAnalyticLOS(this.occluders, px, py, dx, dy);
      if (agentSightOnly && !inLos) return;
      actors.push({ y: dy + 800, draw: () => this.drawDrone(ctx, drone, dx, dy) });
    });

    actors.sort((a, b) => a.y - b.y);
    for (const actor of actors) actor.draw();
  }

  drawRunner(ctx, x, y) {
    const sim = this.sim;
    for (const ghost of this.trail) {
      sprites.drawSpritePose(ctx, ghost.pose, ghost.x, ghost.y, { alpha: 0.24 * (1 - ghost.age / 0.24), tint: UI.runner });
    }
    ctx.fillStyle = 'rgba(0,0,0,0.46)';
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 10, 4.5, 0, 0, TAU);
    ctx.fill();

    if (!sim.terminated && !sim.truncated) {
      ctx.strokeStyle = sim.damageCooldown > 0 ? rgba(UI.red, 0.85) : rgba(UI.runner, 0.72);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 12.5, 5.5, 0, 0, TAU);
      ctx.stroke();
    }

    if (sim.damageCooldown > 0 && Math.floor(this.time * 16) % 2 === 0) {
      const pose = sprites.resolveRunnerPose(sim, this.runnerAnim);
      if (!sprites.drawSpritePose(ctx, pose, x, y, { tint: UI.red, alpha: 0.9 })) {
        sprites.drawFallbackRunner(ctx, x, y, Math.atan2(sim.heading[1], sim.heading[0]), UI.red);
      }
      return;
    }

    const moving = Math.hypot(sim.velocity[0], sim.velocity[1]) > 10;
    const bob = moving || this.reducedMotion ? 0 : Math.sin(this.time * 2.8) * 0.6;
    const pose = sprites.resolveRunnerPose(sim, this.runnerAnim);
    if (!sprites.drawSpritePose(ctx, pose, x, y, { bob })) {
      sprites.drawFallbackRunner(ctx, x, y, Math.atan2(sim.heading[1], sim.heading[0]), UI.runner);
    }
  }

  drawGuard(ctx, guard, index, x, y, inLos) {
    ctx.save();
    if (!inLos) ctx.globalAlpha = 0.56;
    ctx.fillStyle = 'rgba(0,0,0,0.45)';
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 10.5, 4.8, 0, 0, TAU);
    ctx.fill();

    if (guard.mode === CHASE || guard.awareness > 0.05) {
      ctx.strokeStyle = guard.mode === CHASE ? rgba(UI.red, 0.85) : rgba(UI.amber, 0.78);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.ellipse(x, y + 1, 13.5, 6, 0, 0, TAU);
      ctx.stroke();
    }

    const pose = sprites.resolveGuardPose(guard, this.guardAnim[index]);
    const flash = guard.attackWindup > 0 && Math.floor(this.time * 20) % 2 === 0;
    if (!sprites.drawSpritePose(ctx, pose, x, y, { tint: flash ? UI.red : null })) {
      sprites.drawFallbackGuard(ctx, x, y, guard);
    }
    ctx.restore();
  }

  drawDrone(ctx, drone, x, y) {
    ctx.fillStyle = 'rgba(0,0,0,0.42)';
    ctx.beginPath();
    ctx.ellipse(x, y + 1, 9, 4, 0, 0, TAU);
    ctx.fill();
    if (drone.attackWindup > 0) {
      ctx.strokeStyle = rgba(UI.red, 0.85);
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(x, y - 20, 14 + Math.sin(this.time * 24) * 2, 0, TAU);
      ctx.stroke();
    }
    sprites.drawDrone(ctx, drone, this.time, x, y);
  }

  drawGuardIndicators(ctx, session, px, py, agentSightOnly) {
    const sim = this.sim;
    ctx.font = '700 8px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    sim.level.guards.forEach((guard, i) => {
      const [gx, gy] = this.interpolatedGuard(guard, i, session);
      if (!this.inView(gx, gy, 40)) return;
      const inLos = Math.hypot(gx - px, gy - py) <= PLAYER_PERCEPTION_DISTANCE && hasAnalyticLOS(this.occluders, px, py, gx, gy);
      if (agentSightOnly && !inLos) return;

      if (inLos) {
        ctx.fillStyle = GRADE_COLORS[guard.grade];
        ctx.globalAlpha = 0.72;
        ctx.fillText(['I', 'II', 'III'][guard.grade], gx, gy + 11);
        ctx.globalAlpha = 1;
      }

      if (guard.mode === CHASE) {
        ctx.fillStyle = 'rgba(12,15,20,0.90)';
        ctx.fillRect(gx - 8, gy - 54, 16, 13);
        ctx.strokeStyle = UI.red;
        ctx.lineWidth = 1;
        ctx.strokeRect(gx - 8, gy - 54, 16, 13);
        ctx.fillStyle = UI.red;
        ctx.fillText('!', gx, gy - 44.5);
      } else if (guard.mode === SUSPICIOUS || guard.mode === INVESTIGATE || guard.mode === SEARCH) {
        const col = guard.stimulus === 'radio' ? UI.runner : guard.stimulus === 'sound' ? UI.violet : UI.amber;
        ctx.fillStyle = 'rgba(12,15,20,0.90)';
        ctx.fillRect(gx - 8, gy - 54, 16, 13);
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.strokeRect(gx - 8, gy - 54, 16, 13);
        ctx.fillStyle = col;
        ctx.fillText('?', gx, gy - 44.5);
      }

      if (guard.awareness > 0.02 && guard.mode !== CHASE) {
        ctx.fillStyle = 'rgba(8,10,14,0.9)';
        ctx.fillRect(gx - 11, gy - 40, 22, 3.5);
        ctx.fillStyle = guard.awareness > 0.65 ? UI.red : UI.amber;
        ctx.fillRect(gx - 10, gy - 39.2, 20 * guard.awareness, 2);
      }

      if (guard.radioJammedFor > 0) {
        ctx.fillStyle = UI.violet;
        ctx.fillText('JAM', gx, gy - 57);
      }
    });

    // Camera live awareness gauges, lock-on alarm badges, and EMP disable timers
    for (const cam of sim.level.cameras) {
      const cx = cam.position[0];
      const cy = cam.position[1];
      if (!this.inView(cx, cy, 40)) continue;
      if (agentSightOnly && (Math.hypot(cx - px, cy - py) > PLAYER_PERCEPTION_DISTANCE || !hasAnalyticLOS(this.occluders, px, py, cx, cy))) continue;
      if (cam.disabledFor > 0) {
        ctx.fillStyle = 'rgba(12,15,20,0.88)';
        ctx.fillRect(cx - 18, cy - 34, 36, 11);
        ctx.strokeStyle = UI.violet;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(cx - 18, cy - 34, 36, 11);
        ctx.fillStyle = UI.violet;
        ctx.fillText(`OFF ${cam.disabledFor.toFixed(1)}s`, cx, cy - 26);
      } else if (cam.detected) {
        ctx.fillStyle = 'rgba(14,10,14,0.92)';
        ctx.fillRect(cx - 17, cy - 38, 34, 13);
        ctx.strokeStyle = UI.red;
        ctx.lineWidth = 1.1;
        ctx.strokeRect(cx - 17, cy - 38, 34, 13);
        ctx.fillStyle = UI.red;
        ctx.fillText('CAM !', cx, cy - 28.5);
      } else if (cam.awareness > 0.02) {
        ctx.fillStyle = 'rgba(8,10,14,0.9)';
        ctx.fillRect(cx - 12, cy - 32, 24, 4);
        ctx.fillStyle = cam.awareness > 0.6 ? UI.red : UI.amber;
        ctx.fillRect(cx - 11, cy - 31.1, 22 * cam.awareness, 2.2);
      }
    }
  }

  drawObjectiveMarker(ctx) {
    const sim = this.sim;
    if (sim.terminated || sim.truncated) return;
    const objective = sim.peekObjective();
    const target = objective ? objective.position : (sim.quotaMet ? sim.level.extraction : null);
    if (!target || !this.inView(target[0], target[1], -10)) return;
    const bob = this.reducedMotion ? 0 : Math.sin(this.time * 4) * 2.5;
    const x = target[0];
    const y = target[1] - 32 + bob;
    const col = sim.quotaMet ? UI.green : UI.amber;
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(x - 4.5, y - 5);
    ctx.lineTo(x + 4.5, y - 5);
    ctx.lineTo(x, y + 1);
    ctx.closePath();
    ctx.fill();
  }

  drawOffscreenPointers(ctx, viewW, viewH, camX, camY, zoom) {
    const sim = this.sim;
    if (sim.terminated || sim.truncated) return;
    const objective = sim.peekObjective();
    const target = objective ? objective.position : (sim.quotaMet ? sim.level.extraction : null);
    if (!target) return;

    const sx = (target[0] - camX) * zoom;
    const sy = (target[1] - camY) * zoom;
    const padL = this.viewInsets.left + 32;
    const padR = viewW - this.viewInsets.right - 32;
    const padT = this.viewInsets.top + 32;
    const padB = viewH - this.viewInsets.bottom - 32;
    if (sx >= padL && sx <= padR && sy >= padT && sy <= padB) return;

    const cx = (padL + padR) * 0.5;
    const cy = (padT + padB) * 0.5;
    const ang = Math.atan2(sy - cy, sx - cx);
    const dx = Math.cos(ang);
    const dy = Math.sin(ang);
    const tx = dx !== 0 ? ((dx > 0 ? padR : padL) - cx) / dx : 1e9;
    const ty = dy !== 0 ? ((dy > 0 ? padB : padT) - cy) / dy : 1e9;
    const t = Math.min(Math.abs(tx), Math.abs(ty));
    const ix = cx + dx * t;
    const iy = cy + dy * t;
    const col = sim.quotaMet ? UI.green : UI.amber;
    const distMeters = Math.round(Math.hypot(target[0] - sim.player[0], target[1] - sim.player[1]) / 32);

    ctx.save();
    ctx.translate(ix, iy);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(12,15,20,0.88)';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, -6);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = col;
    ctx.fillText(`${sim.quotaMet ? 'EXIT' : 'DATA'} ${distMeters}m`, ix, iy + (iy > cy ? -14 : 20));
    ctx.restore();
  }

  // AI-ONLY 24-ray LiDAR + 15x15 local tensor footprint + look-ahead waypoint
  drawAiVision(ctx, obs, px, py) {
    const tx = Math.floor(px / TILE_SIZE);
    const ty = Math.floor(py / TILE_SIZE);
    const size = LOCAL_GRID_SIZE;
    const half = size >> 1;
    const left = (tx - half) * TILE_SIZE;
    const top = (ty - half) * TILE_SIZE;
    const span = size * TILE_SIZE;

    ctx.save();
    ctx.strokeStyle = 'rgba(126,196,232,0.22)';
    ctx.lineWidth = 0.85;
    ctx.setLineDash([6, 6]);
    ctx.strokeRect(left, top, span, span);
    ctx.setLineDash([]);

    for (let i = 0; i < RAY_COUNT; i++) {
      const a = (i * TAU) / RAY_COUNT;
      const dist = obs.rays[i * 3] * PLAYER_PERCEPTION_DISTANCE;
      const danger = obs.rays[i * 3 + 1];
      const ex = px + Math.cos(a) * dist;
      const ey = py + Math.sin(a) * dist;
      ctx.strokeStyle = danger > 0.01 ? rgba(UI.red, Math.min(0.68, 0.34 + danger * 0.4)) : 'rgba(126,196,232,0.18)';
      ctx.lineWidth = danger > 0.01 ? 1.05 : 0.7;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.fillStyle = danger > 0.01 ? UI.red : 'rgba(126,196,232,0.65)';
      ctx.fillRect(ex - 1.4, ey - 1.4, 2.8, 2.8);
    }

    const wx = px + obs.objective[4] * 64;
    const wy = py + obs.objective[5] * 64;
    ctx.strokeStyle = rgba(UI.green, 0.78);
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(wx, wy);
    ctx.stroke();
    ctx.fillStyle = UI.green;
    ctx.beginPath();
    ctx.moveTo(wx, wy - 4.5);
    ctx.lineTo(wx + 4.5, wy);
    ctx.lineTo(wx, wy + 4.5);
    ctx.lineTo(wx - 4.5, wy);
    ctx.closePath();
    ctx.fill();

    // Masked Entity Attention live tethers (top-3 nearest active threats in obs)
    if (obs.entities && obs.entity_mask) {
      let drawn = 0;
      ctx.font = '600 7.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      for (let slot = 0; slot < 12 && drawn < 3; slot++) {
        if (!obs.entity_mask[slot]) continue;
        const off = slot * 13;
        const ex = px + obs.entities[off + 3] * PLAYER_PERCEPTION_DISTANCE;
        const ey = py + obs.entities[off + 4] * PLAYER_PERCEPTION_DISTANCE;
        const dPx = Math.hypot(ex - px, ey - py);
        if (dPx > PLAYER_PERCEPTION_DISTANCE * 0.95) continue;
        const alertVal = (obs.entities[off + 10] + 1) * 0.5;
        const col = alertVal > 0.72 ? UI.red : alertVal > 0.2 ? UI.amber : UI.runner;
        ctx.save();
        ctx.strokeStyle = rgba(col, alertVal > 0.2 ? 0.42 : 0.22);
        ctx.lineWidth = alertVal > 0.72 ? 1.1 : 0.75;
        ctx.setLineDash([2, 4]);
        ctx.beginPath();
        ctx.moveTo(px, py - 8);
        ctx.lineTo(ex, ey - 8);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = rgba(col, 0.78);
        ctx.fillText(`${(dPx / 32).toFixed(1)}m`, (px + ex) * 0.5, (py + ey) * 0.5 - 11);
        ctx.restore();
        drawn += 1;
      }
    }
    ctx.restore();
  }

  drawRings(ctx) {
    for (const ring of this.rings) {
      const alpha = Math.max(0, 1 - ring.age / ring.life) * (ring.alphaScale || 0.5);
      ctx.save();
      ctx.strokeStyle = rgba(ring.color, alpha);
      ctx.lineWidth = ring.emp ? 1.6 : 1.0;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.r, 0, TAU);
      ctx.stroke();
      if (ring.emp) {
        ctx.fillStyle = rgba(ring.color, alpha * 0.10);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawParticles(ctx) {
    for (const p of this.particles) {
      if (!this.inView(p.x, p.y, 12)) continue;
      const alpha = Math.max(0, 1 - p.age / p.life);
      const x = p.x + (p.wobble ? Math.sin(p.age * 2 + p.wobble) * 2.5 : 0);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.fillRect(x - p.size * 0.5, p.y - p.size * 0.5, p.size, p.size);
      ctx.restore();
    }
  }

  drawTexts(ctx) {
    ctx.save();
    ctx.font = '700 8.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    for (const t of this.texts) {
      const alpha = Math.min(1, (t.life - t.age) * 3);
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = 'rgba(8,10,14,0.85)';
      ctx.fillText(t.message, t.x + 0.8, t.y + 0.8);
      ctx.fillStyle = t.color;
      ctx.fillText(t.message, t.x, t.y);
    }
    ctx.restore();
  }

  drawScreenEffects(ctx, viewW, viewH) {
    if (this.flash.alpha > 0.01) {
      ctx.fillStyle = rgba(this.flash.color, this.flash.alpha * 0.28);
      ctx.fillRect(0, 0, viewW, viewH);
    }
    // Whisper-subtle vignette keeps the entire facility bright and crisp
    const vg = ctx.createRadialGradient(viewW * 0.48, viewH * 0.5, Math.min(viewW, viewH) * 0.45, viewW * 0.5, viewH * 0.5, Math.max(viewW, viewH) * 0.78);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(6,8,12,0.20)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, viewW, viewH);

    if (this.sim.lockdown && !this.sim.terminated && !this.sim.truncated) {
      const pulse = (Math.sin(this.time * 6) + 1) * 0.5;
      ctx.strokeStyle = rgba(UI.red, 0.22 + pulse * 0.24);
      ctx.lineWidth = 3.5;
      ctx.strokeRect(2, 2, viewW - 4, viewH - 4);
    }
  }
}
