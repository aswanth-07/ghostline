// Style 1 Architectural Noir Studio UI shell.
// Clean editorial typography (Manrope + JetBrains Mono), unobstructed floating
// corner HUD, docked 60 FPS Neural Policy Inspector, Sector browser, SVG
// Research & Benchmarks studio, and matched Human-vs-AI debrief.

import { Simulation } from '../core/simulation.js';
import { TIERS, TILE_DOOR, TILE_WALL } from '../core/config.js';
import { THEMES } from '../engine/palette.js';
import { moveFromVector } from '../engine/input.js';
import { WorldRenderer } from './world.js';
import { MAPS, randomMap } from './maps.js';
import { PLAY_SHOWCASE_ID, SHOWCASE_ID, humanComparison, playHint } from './experience.js';
import { TACTICAL_SPECS } from './tactical.js';
import { sprites } from './sprites.js';

const MOVE_TAG = ['HOLD', 'N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

const REPO = 'https://github.com/aswanth-07/ghostline';
const SITE = 'https://ghostline-rho.vercel.app/';
const RATES = [99.8, 100.0, 96.4, 98.0, 99.0, 89.6];
const LO_CI = [98.9, 99.2, 94.4, 96.4, 97.7, 86.6];
const HI_CI = [100.0, 100.0, 97.7, 98.9, 99.6, 92.0];
const MEDIANS = [13.0, 12.7, 21.9, 23.2, 27.9, 31.1];

const ICONS = {
  play: '<path d="M5 3.5l8 4.5-8 4.5z" fill="currentColor"/>',
  back: '<path d="M10.5 3.5L6 8l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  next: '<path d="M5.5 3.5L10 8l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  sound: '<path d="M3 6.2h2.6L9 3.5v9L5.6 9.8H3zM11.5 5.6a3.5 3.5 0 010 4.8M13.5 3.8a6 6 0 010 8.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  mute: '<path d="M3 6.2h2.6L9 3.5v9L5.6 9.8H3zM11.5 6l3 4M14.5 6l-3 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  eye: '<path d="M1.8 8s2.3-4.2 6.2-4.2S14.2 8 14.2 8s-2.3 4.2-6.2 4.2S1.8 8 1.8 8z" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="8" cy="8" r="1.9" fill="currentColor"/>',
  grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.4"/><rect x="9" y="9" width="4.5" height="4.5" rx="0.8" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  cpu: '<rect x="4.5" y="4.5" width="7" height="7" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M6.5 2v2.5M9.5 2v2.5M6.5 11.5V14M9.5 11.5V14M2 6.5h2.5M2 9.5h2.5M11.5 6.5H14M11.5 9.5H14" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  ghost: '<path d="M8 2.5a4.2 4.2 0 00-4.2 4.2v6.3l1.7-1.2 1.2 1.2 1.3-1.2 1.3 1.2 1.2-1.2 1.7 1.2V6.7A4.2 4.2 0 008 2.5z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><circle cx="6.6" cy="6.8" r="0.8" fill="currentColor"/><circle cx="9.4" cy="6.8" r="0.8" fill="currentColor"/>',
  radar: '<circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" stroke-width="1.3" opacity="0.5"/><circle cx="8" cy="8" r="2.6" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M8 8l3.8-3.8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
  gear: '<circle cx="8" cy="8" r="2.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6M3.9 3.9l1.1 1.1M11 11l1.1 1.1M12.1 3.9L11 5M5 11l-1.1 1.1" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  link: '<path d="M6.5 9.5l3-3M7.5 4.8l1.2-1.2a2.6 2.6 0 013.7 3.7l-1.2 1.2M8.5 11.2l-1.2 1.2a2.6 2.6 0 01-3.7-3.7l1.2-1.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  restart: '<path d="M3.5 8a4.5 4.5 0 118.2 2.6M3.5 4.5V8H7" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>',
  hand: '<path d="M6.5 8.5V3.5a1 1 0 012 0V7M8.5 6.8V4.2a1 1 0 012 0V7.5M10.5 7.2V5.4a1 1 0 012 0V10a3.8 3.8 0 01-3.8 3.8H7.2a3.2 3.2 0 01-2.6-1.4L3 10.1a1 1 0 011.5-1.3l2 1.7z" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
  dash: '<path d="M9 2L4.2 8.6H8L7 14l4.8-6.6H8z" fill="currentColor"/>',
  pulse: '<circle cx="8" cy="8" r="2" fill="currentColor"/><circle cx="8" cy="8" r="4.8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-dasharray="2 2"/>',
  expand: '<path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
  map: '<path d="M2 3.5l4-1.2 4 1.4 4-1.2v10l-4 1.2-4-1.4-4 1.2zM6 2.3v10M10 3.7v10" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>',
};

function icon(name) {
  return `<svg class="ico" viewBox="0 0 16 16" aria-hidden="true">${ICONS[name] || ICONS.grid}</svg>`;
}

function escape(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function mapTitle(map) {
  return map.id === 'random' ? 'Custom Facility' : THEMES[map.theme].name;
}

function clock(seconds) {
  const s = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function sentence(value) {
  return value.toLowerCase().replace(/(^|[.!?]\s+)\w/g, (s) => s.toUpperCase());
}

function btn(action, label, glyph = null, cls = '', extra = '') {
  const aria = extra.includes('aria-label=') ? '' : `aria-label="${escape(label)}"`;
  return `<button type="button" data-action="${action}" class="btn ${cls}" ${aria} ${extra}>${glyph ? icon(glyph) : ''}<span>${label}</span></button>`;
}

export class ArcadeShell {
  constructor(app) {
    this.app = app;
    this.root = document.getElementById('interface');
    this.panel = null;
    this.inspection = false;
    this.touch = { move: 0, dash: false, pulse: false };
    this.previews = new Map();
    this.elapsed = 0;
    this.returnFocus = null;
    this.stickPointer = null;
    this.hintsHidden = false;
    this.playTactical = true;

    this.root.addEventListener('click', (event) => {
      const chBtn = event.target.closest('[data-tensor-ch]');
      if (chBtn) {
        this.app.inspector.setChannel(chBtn.dataset.tensorCh);
        return;
      }
      const control = event.target.closest('[data-action]');
      if (control && !control.disabled) this.act(control.dataset.action, control);
    });
    this.root.addEventListener('input', (event) => this.setting(event.target));
    this.root.addEventListener('change', (event) => this.setting(event.target));
    this.root.addEventListener('pointerdown', (event) => this.pointer(event, 'down'));
    this.root.addEventListener('pointermove', (event) => this.pointer(event, 'move'));
    this.root.addEventListener('pointerup', (event) => this.pointer(event, 'up'));
    this.root.addEventListener('pointercancel', (event) => this.pointer(event, 'up'));
    window.addEventListener('blur', () => this.clearTouch());
    window.addEventListener('resize', () => { this.clearTouch(); this.syncLayout(); });
    document.addEventListener('keydown', (event) => this.keyboard(event));
    sprites.onLoad(() => {
      if (this.panel?.type === 'sectors') {
        this.previews.clear();
        this.paintPreviews();
      }
    });
  }

  get game() { return this.app.sceneName === 'game' ? this.app.scene : null; }
  get phone() { return window.innerWidth < 1080 || window.innerHeight < 500; }
  get blocking() { return Boolean(this.panel || (this.inspection && this.phone)); }

  render() {
    const app = this.app;
    document.body.classList.toggle('in-game', Boolean(this.game));
    document.body.classList.toggle('in-title', !this.game);
    document.body.classList.toggle('has-panel', Boolean(this.panel));
    document.body.classList.toggle('inspecting', this.inspection);
    document.body.classList.toggle('touch-input', app.input.touchMode);

    this.root.innerHTML = `${this.game ? this.gameMarkup() : this.titleMarkup()}${this.panel ? this.panelMarkup() : ''}${this.game ? this.inspectionMarkup() : ''}<div class="toast" id="toast" role="status" hidden></div>`;

    if (this.game) {
      const human = this.game.session.controller === 'human';
      document.body.classList.toggle('human-playing', human);
      const touchEl = this.root.querySelector('.touch-controls');
      if (touchEl) touchEl.hidden = !human;
    }

    if (this.panel?.type === 'sectors') this.paintPreviews();
    if (this.panel?.type === 'results') this.paintRoute();
    if (this.panel?.type === 'map') this.paintFullMap();
    this.syncLayout();
    this.refreshGame();
    this.refreshControls();
    this.refreshAgent();

    if (this.blocking) {
      const target = this.root.querySelector('[data-focus]') || this.root.querySelector('.sheet button, .inspection button');
      target?.focus({ preventScroll: true });
    }
  }

  // ----------------------------------------------------------------- title
  titleMarkup() {
    return `<main class="title-view"><div class="title-scrim" aria-hidden="true"></div><div class="title-live-chip"><span class="live-dot"></span><span>LIVE · SEC-06 GHOSTLINE CORE</span></div><section class="title-hero" aria-labelledby="title-heading"><div class="wordmark-row"><svg class="brand-mark" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="12" r="3.5" fill="none" stroke="#78B7D8" stroke-width="1.5"/><path d="M12 3v4M12 17v4M3 12h4M17 12h4" stroke="currentColor" stroke-width="1.2" opacity="0.55"/></svg><span class="wordmark-text">GHOSTLINE</span><span class="version-pill">GhostlineEnv-v1</span></div><h1 id="title-heading">Stealth infiltration,<br>played by a <span>recurrent neural network</span>.</h1><p class="title-copy">One deterministic 60 Hz simulation. Identical rules and player-equivalent observations for human and policy. Watch the 1.45M-parameter GRU-384 run locally in your browser, inspect its live internals, or race its hologram ghost.</p><div class="title-metrics"><div class="metric-card"><strong>1.45M</strong><span>FP32 Parameters</span></div><div class="metric-card"><strong>89.6–100%</strong><span>3,000 Held-Out</span></div><div class="metric-card"><strong>6,256 / 6,256</strong><span>ONNX Parity</span></div><div class="metric-card"><strong>Local Worker</strong><span>Zero Cloud API</span></div></div><div class="title-actions">${btn('watch', 'Watch AI Run', 'play', 'btn-primary')}${btn('play', 'Play Mission', 'hand', 'btn-secondary')}${btn('sectors', 'Browse 6 Sectors', 'grid', 'btn-ghost')}</div><p class="title-footnote">Watch AI launches Ghostline Core (L6 · 9 guards, 6 alarm cameras, live drone). Play launches Ember Foundry (L5 · 8 guards, 6 cameras, exact quota).</p></section><footer class="title-footer"><div class="footer-links">${btn('research', 'Research & Benchmarks', 'cpu', 'btn-link')}${btn('settings', 'Settings', 'gear', 'btn-link')}<a class="btn btn-link" href="${REPO}" target="_blank" rel="noopener">${icon('link')}<span>Source & Evidence</span></a><a class="btn btn-link" href="LICENSE.txt" target="_blank" rel="noopener"><span>MIT License</span></a></div><span class="author-credit">A. Aswanth Raj · Procedural Stealth RL Benchmark</span></footer></main>`;
  }

  // ----------------------------------------------------------------- game HUD
  gameMarkup() {
    const scene = this.game;
    const watching = scene.session.controller === 'agent';
    const theme = THEMES[scene.map.theme];
    const s = this.app.store.settings;
    const modeLabel = watching ? 'AI POLICY ACTIVE' : scene.tactical ? 'TACTICAL PLAY' : 'V1 BENCHMARK';
    const middleGroup = watching
      ? `${btn('toggle-vision', 'LiDAR', 'radar', `btn-dock ${s.vision ? 'active' : ''}`, 'id="btn-lidar" data-kbd="V"')}${btn('toggle-sight', 'Sight', 'eye', `btn-dock dock-hide-sm ${s.agentSightOnly ? 'active' : ''}`, 'id="btn-sight" data-kbd="O"')}${btn('toggle-map', 'Map', 'map', 'btn-dock', 'data-kbd="Tab"')}`
      : `${btn('toggle-map', 'Map', 'map', 'btn-dock', 'data-kbd="Tab"')}${btn('toggle-ghost', 'Ghost', 'ghost', `btn-dock dock-hide-sm ${s.ghost ? 'active' : ''}`, 'id="btn-ghost" data-kbd="G"')}`;
    return `<main class="mission-view" aria-label="Active mission"><header class="hud-top"><div class="hud-pill hud-left"><div class="hud-seg">${btn('menu', 'Menu', 'back', 'btn-hud-quiet')}</div><div class="hud-seg hud-identity"><strong>GHOSTLINE</strong><span class="mono-dim">${escape(theme.code || 'SEC')} · ${escape(mapTitle(scene.map))} · L${scene.map.tier}</span></div><div class="hud-seg hud-mode-seg"><span class="mode-dot" id="mode-dot" data-mode="${watching ? 'agent' : 'human'}"></span><span id="controller" class="mono-label">${modeLabel}</span></div></div><div class="hud-pill hud-right"><div class="hud-seg"><span class="hud-k">DATA QUOTA</span><strong id="quota-count" class="hud-v tone-amber">0 / 7</strong></div><div class="hud-seg"><span class="hud-k">INTEGRITY</span><div class="pips" id="integrity-pips"><span class="pip on"></span><span class="pip on"></span><span class="pip on"></span></div></div><div class="hud-seg"><span class="hud-k">TRACE</span><strong id="trace" class="hud-v">0%</strong></div><div class="hud-seg hud-equip" id="hud-equip"><span class="hud-k">DASH · PULSE</span><strong id="equipment" class="hud-v mono-sm">100% · 4</strong></div><div class="hud-seg"><span class="hud-k">CLOCK</span><strong id="clock" class="hud-v">3:25</strong></div><div class="hud-seg hud-icon-seg">${btn('sound', s.sound ? 'Mute' : 'Unmute', s.sound ? 'sound' : 'mute', 'btn-icon', 'id="sound-button"')}${btn('pause', 'Pause', 'pause', 'btn-icon')}${btn('fullscreen', 'Fullscreen', 'expand', 'btn-icon fullscreen-button')}</div></div></header><div class="event-whisper" id="event-whisper"><span id="cue"></span></div><div class="ai-live-strip" id="ai-live-strip" ${watching ? '' : 'hidden'}><span class="ai-phase" id="ai-phase">ACQUIRE</span><span id="ai-action-chip" class="mono-label">SYNCING POLICY…</span><span class="ai-sep">·</span><span id="ai-val-chip" class="mono-dim">V(s) —</span><span class="ai-sep">·</span><span id="ai-threat-chip" class="mono-dim">CLEAR</span></div><aside class="play-hint" id="play-hint" hidden><span id="hint-text"></span>${btn('dismiss-hints', 'Hide', 'close', 'btn-xs')}</aside><div class="hud-bottom"><button type="button" class="minimap-card" data-action="toggle-map" aria-label="Open full facility blueprint map"><div class="minimap-head"><span>FACILITY MAP</span><span class="map-kbd">TAB</span><span id="elapsed-clock">T+0.0s</span></div><canvas id="facility-map" width="448" height="264" aria-label="Facility overview map"></canvas></button><nav class="dock-pill" aria-label="Mission controls"><div class="dock-group">${btn('prev', 'Previous', 'back', 'btn-icon-sm dock-hide-sm', 'aria-label="Previous sector"')}${btn('sectors', 'Sectors', 'grid', 'btn-dock')}${btn('next', 'Next', 'next', 'btn-icon-sm dock-hide-sm', 'aria-label="Next sector"')}</div><span class="dock-sep dock-hide-sm"></span><div class="dock-group">${middleGroup}</div><span class="dock-sep dock-hide-sm"></span><div class="dock-group">${watching ? btn('speed', `${scene.session.speed}×`, null, 'btn-dock mono-btn dock-hide-sm', 'id="speed-button"') : btn('restart', 'Restart', 'restart', 'btn-dock dock-hide-sm', 'data-kbd="R"')}${btn('inspect', 'Inspector', 'cpu', `btn-dock ${this.inspection ? 'active' : ''}`, `id="btn-inspector" aria-expanded="${this.inspection}" aria-controls="ai-inspection" data-kbd="I"`)}${btn('take', watching ? 'Take Control' : 'Let AI Play', watching ? 'hand' : 'cpu', 'btn-dock-primary', 'id="take-button" data-kbd="T"')}</div></nav></div><div class="touch-controls" aria-label="Touch controls"><div class="movement-stick" data-touch="stick" role="group" aria-label="Movement stick"><span class="stick-ring"></span><span class="stick-knob"></span></div><div class="touch-actions"><button type="button" class="touch-action" data-touch="dash" aria-label="Hold to dash">${icon('dash')}<span>Dash</span><small id="dash-charge">100%</small></button><button type="button" class="touch-action pulse-btn" data-touch="pulse" aria-label="Use disruption pulse">${icon('pulse')}<span>Pulse</span><small id="pulse-charge">0</small></button></div></div></main>`;
  }

  // ----------------------------------------------------------------- ML sidebar
  inspectionMarkup() {
    const ch = this.app.inspector.channel;
    return `<aside class="inspection ${this.inspection ? 'open' : ''}" id="ai-inspection" ${this.inspection ? '' : 'hidden'} role="${this.phone ? 'dialog' : 'complementary'}" ${this.phone ? 'aria-modal="true"' : ''} aria-labelledby="inspection-title"><header class="ml-header"><div><h2 id="inspection-title">Neural Policy Inspector</h2><span class="ml-sub">CNN + Masked Attention + GRU-384</span></div><div class="ml-header-right"><span class="ml-badge" id="ml-latency-badge">GRU-384</span>${btn('inspect', 'Close inspector', 'close', 'btn-icon-sm', 'aria-label="Close inspector"')}</div></header><div class="ml-body"><section class="ml-section"><div class="ml-sec-head"><span>01 / Local Tensor (15×15)</span><div class="ch-tabs" role="group" aria-label="Tensor channel"><button type="button" data-tensor-ch="all" class="ch-tab ${ch === 'all' ? 'active' : ''}">ALL</button><button type="button" data-tensor-ch="danger" class="ch-tab ${ch === 'danger' ? 'active' : ''}">DANGER</button><button type="button" data-tensor-ch="geom" class="ch-tab ${ch === 'geom' ? 'active' : ''}">GEOM</button><button type="button" data-tensor-ch="mem" class="ch-tab ${ch === 'mem' ? 'active' : ''}">MEM</button></div></div><div class="ml-card ml-tensor-grid"><canvas id="obs-canvas" class="ml-obs-canvas" data-w="116" data-h="116" aria-label="15 by 15 player-equivalent local occupancy tensor"></canvas><div class="ml-kv-list"><div class="ml-kv"><span>Action</span><strong id="ml-action">—</strong></div><div class="ml-kv"><span>Step</span><strong id="ml-decisions">#0</strong></div><div class="ml-kv"><span>Entropy</span><strong id="ml-entropy">—</strong></div><div class="ml-kv"><span>Params</span><strong>1.45M FP32</strong></div><div class="ml-mask-row"><span id="ml-mask-dash" class="mask-chip">DASH OK</span><span id="ml-mask-pulse" class="mask-chip">PULSE OK</span></div></div></div></section><section class="ml-section"><div class="ml-sec-head"><span>02 / Policy Distribution</span><strong>36 Discrete Actions</strong></div><div class="ml-card ml-compass-grid"><canvas id="compass-canvas" class="ml-compass-canvas" data-w="96" data-h="96" aria-label="Eight-direction action probability compass"></canvas><div class="ml-bars"><div class="ml-bar-row"><span>TOP-1</span><div class="ml-track"><div id="ml-bar-top" class="ml-fill"></div></div><span id="ml-pct-top">—</span></div><div class="ml-bar-row"><span>DASH</span><div class="ml-track"><div id="ml-bar-dash" class="ml-fill amber"></div></div><span id="ml-pct-dash">—</span></div><div class="ml-bar-row"><span>PULSE</span><div class="ml-track"><div id="ml-bar-pulse" class="ml-fill violet"></div></div><span id="ml-pct-pulse">—</span></div></div></div></section><section class="ml-section"><div class="ml-sec-head"><span>03 / Critic Value V(s)</span><div class="ml-val-readout"><strong id="ml-value-now">—</strong><span id="ml-value-delta" class="ml-delta"></span></div></div><div class="ml-card ml-canvas-card"><canvas id="val-canvas" class="ml-wide-canvas" data-w="286" data-h="68" aria-label="Critic value estimate over time"></canvas><div class="ml-legend"><span><i class="lg-dot amber"></i>Data linked</span><span><i class="lg-dot danger"></i>Detected</span><span><i class="lg-dot violet"></i>Pulse</span></div></div></section><section class="ml-section"><div class="ml-sec-head"><span>04 / Recurrent State (384-D)</span><strong id="ml-gru-norm">‖h‖ —</strong></div><div class="ml-card ml-canvas-card"><canvas id="gru-canvas" class="ml-wide-canvas" data-w="286" data-h="88" aria-label="384-unit GRU hidden activation matrix"></canvas><div class="ml-legend"><span><i class="lg-dot steel"></i>Positive</span><span><i class="lg-dot amber"></i>Negative</span><span class="ml-note">Measured activations</span></div></div></section><section class="ml-section"><div class="ml-sec-head"><span>05 / Entity Attention Slots</span><strong>Player-Equivalent</strong></div><div class="ml-card ml-slots" id="ml-entity-slots"><span class="ml-slot-empty">Scanning local percepts…</span></div></section></div><footer class="ml-footer"><p>GhostlineEnv-v1 · SHA-256 verified ONNX parity (6,256/6,256 decisions). No hidden coordinates.</p>${btn('research', 'Research & Benchmarks', 'link', 'btn-xs-wide')}</footer></aside>`;
  }

  // ----------------------------------------------------------------- modals
  panelMarkup() {
    const { type } = this.panel;
    const large = ['sectors', 'research', 'results', 'map'].includes(type);
    const contents = type === 'sectors' ? this.sectorMarkup()
      : type === 'research' ? this.researchMarkup()
      : type === 'settings' ? this.settingsMarkup()
      : type === 'results' ? this.resultsMarkup()
      : type === 'loading' ? this.loadingMarkup()
      : type === 'help' ? this.helpMarkup()
      : type === 'map' ? this.mapMarkup()
      : this.pauseMarkup();
    const headings = {
      sectors: 'Facility Sectors',
      research: 'Architecture & Evaluation',
      settings: 'Studio Settings',
      results: this.game?.debrief?.success ? 'Extraction Confirmed' : 'Mission Terminated',
      loading: 'Loading FP32 Neural Policy',
      help: 'Controls & Mechanics',
      map: `${escape(mapTitle(this.game.map))} · Facility Blueprint`,
      pause: 'Mission Paused',
    };
    return `<div class="panel-backdrop"><section class="sheet ${large ? 'sheet-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="panel-title"><header class="sheet-header"><div><span class="sheet-kicker">GHOSTLINE // STUDIO</span><h2 id="panel-title">${headings[type]}</h2></div>${type === 'loading' ? '' : btn('close-panel', 'Close', 'close', 'btn-icon', 'aria-label="Close panel"')}</header><div class="sheet-content">${contents}</div></section></div>`;
  }

  mapMarkup() {
    const scene = this.game;
    const sim = scene.session.sim;
    const rem = sim.level.terminals.filter((t) => !t.completed).length;
    const modeNote = scene.tactical
      ? `Tactical Play · Exact Quota (${sim.level.terminals.length} required nodes) · ${sim.level.guards.length} Guards · ${sim.level.cameras.length} Cameras`
      : `v1 Benchmark Contract · ${sim.level.guards.length} Guards · ${sim.level.cameras.length} Cameras`;
    return `<div class="bp-bar"><span class="mono-dim">${modeNote}</span><span class="mono-label">${sim.quotaMet ? 'QUOTA SECURED · PROCEED TO EXTRACTION' : `${sim.data}/${sim.level.quota} DATA · ${rem} NODE${rem === 1 ? '' : 'S'} LEFT`}</span></div><div class="bp-frame"><canvas id="full-blueprint" width="900" height="520" aria-label="Full facility tactical blueprint map"></canvas></div><div class="bp-legend"><span><i class="lg-dot white"></i>Runner</span><span><i class="lg-dot amber"></i>Data Node (+N)</span><span><i class="lg-dot green"></i>Extraction</span><span><i class="lg-dot danger"></i>Guard & Patrol</span><span><i class="lg-dot steel"></i>Camera / Doorway</span><span class="bp-tip">Press Tab or Esc to resume</span></div>`;
  }

  sectorMarkup() {
    const tac = this.playTactical;
    return `<div class="sector-top-row"><p class="lead" style="margin:0">Six curated facilities with identical mob density for Watch AI and Play, plus an unbounded seed generator.</p><div class="mode-switch" role="group" aria-label="Mission layout mode"><button type="button" data-action="layout-tactical" class="mode-pill ${tac ? 'active' : ''}">Tactical</button><button type="button" data-action="layout-v1" class="mode-pill ${!tac ? 'active' : ''}">v1 Benchmark</button></div></div><p class="muted-sm" style="margin:8px 0 16px">${tac ? '<strong>Tactical (Watch AI &amp; Play):</strong> Identical high-density patrols, alarm-dispatching cameras, and exact-quota terminals (zero redundant nodes) for both human and AI.' : '<strong>v1 Benchmark (Watch AI &amp; Play):</strong> Exact published GhostlineEnv-v1 evaluation contract — reproduces the recorded 3,000-episode benchmark runs bit-for-bit.'}</p><div class="sector-grid">${MAPS.map((map) => {
      const spec = TIERS[map.tier];
      const tSpec = TACTICAL_SPECS[map.tier];
      const cams = tac ? tSpec.cameras : spec.cameras;
      const guards = tac ? tSpec.guards : spec.guards;
      const brief = tac && map.tier === 1
        ? 'Light tactical intro: two guards, two sweeping cameras, exact quota.'
        : tac && map.tier === 2
          ? 'Corridor patrols and sweeping cameras. Pulse blinds electronics for five seconds.'
          : sentence(map.brief);
      return `<article class="sector-card"><div class="sector-preview-wrap"><canvas data-preview="${map.id}" width="320" height="176" aria-label="${escape(mapTitle(map))} preview"></canvas><span class="sector-pill">LEVEL ${map.tier} · ${spec.name.toUpperCase()}</span><span class="sector-record">${tac ? `${guards}G · ${cams}C` : `AI ${map.record.seconds.toFixed(1)}s`}</span></div><div class="sector-body"><div class="sector-title-row"><h3>${escape(mapTitle(map))}</h3><span class="mono-dim">#${map.seed.toLocaleString()}</span></div><p>${escape(brief)}</p><div class="sector-specs"><span>Quota ${spec.quota}</span><span>·</span><span>${cams} Cam</span><span>·</span><span>${guards} Guard</span><span>·</span><span>${clock(spec.missionSeconds)}</span></div><div class="sector-actions">${btn(`watch:${map.id}`, 'Watch AI', 'play', 'btn-sm-primary')}${btn(`play:${map.id}`, 'Play', 'hand', 'btn-sm-secondary')}</div></div></article>`;
    }).join('')}</div><section class="random-box"><div><h3>Procedural Contract Generator</h3><p>Test the policy or yourself on an unseen facility seed. The neural network is not guaranteed to succeed on arbitrary seeds.</p></div><div class="random-controls"><label><span>Level</span><select id="random-level">${MAPS.map((m) => `<option value="${m.tier}" ${m.tier === 5 ? 'selected' : ''}>L${m.tier} · ${TIERS[m.tier].name}</option>`).join('')}</select></label><label><span>Seed (optional)</span><input id="random-seed" type="number" min="0" max="2147483647" placeholder="Random"></label><div class="random-btns">${btn('random-watch', 'Watch AI', 'play', 'btn-sm-primary')}${btn('random-play', 'Play', 'hand', 'btn-sm-secondary')}</div></div></section>`;
  }

  researchMarkup() {
    const bars = MAPS.map((m, i) => {
      const y = 18 + i * 32;
      const w = (RATES[i] / 100) * 246;
      const xLo = (LO_CI[i] / 100) * 246;
      const xHi = (HI_CI[i] / 100) * 246;
      return `<text x="0" y="${y + 11}" fill="#B4BCC9" font-size="11" font-family="JetBrains Mono,monospace">L${m.tier} ${TIERS[m.tier].name}</text><rect x="136" y="${y + 1}" width="246" height="12" rx="2" fill="#181D27"/><rect x="136" y="${y + 1}" width="${w.toFixed(1)}" height="12" rx="2" fill="#78B7D8" opacity="0.85"/><line x1="${(136 + xLo).toFixed(1)}" y1="${y + 7}" x2="${(136 + xHi).toFixed(1)}" y2="${y + 7}" stroke="#ECEEF2" stroke-width="1.6"/><line x1="${(136 + xLo).toFixed(1)}" y1="${y + 3}" x2="${(136 + xLo).toFixed(1)}" y2="${y + 11}" stroke="#ECEEF2" stroke-width="1.4"/><line x1="${(136 + xHi).toFixed(1)}" y1="${y + 3}" x2="${(136 + xHi).toFixed(1)}" y2="${y + 11}" stroke="#ECEEF2" stroke-width="1.4"/><text x="394" y="${y + 11}" fill="#ECEEF2" font-size="11" font-weight="600" font-family="JetBrains Mono,monospace">${RATES[i].toFixed(1)}%</text><text x="448" y="${y + 11}" fill="#7C8594" font-size="10.5" font-family="JetBrains Mono,monospace">${MEDIANS[i].toFixed(1)}s</text>`;
    }).join('');

    return `<div class="research-hero"><p class="lead">One deterministic stealth simulation. Identical rules and player-equivalent observations for humans and a 1.45M-parameter recurrent neural policy.</p></div><section class="arch-box"><h3>Network Architecture (1,452,839 FP32 Parameters · 10 Hz Decision Loop)</h3><svg class="arch-svg" viewBox="0 0 904 156" role="img" aria-label="Neural policy architecture schematic"><g fill="#151921" stroke="rgba(255,255,255,0.14)" stroke-width="1"><rect x="8" y="10" width="194" height="30" rx="4"/><rect x="8" y="48" width="194" height="30" rx="4"/><rect x="8" y="86" width="194" height="30" rx="4"/><rect x="8" y="124" width="194" height="24" rx="4"/><rect x="244" y="18" width="144" height="36" rx="4"/><rect x="244" y="64" width="144" height="36" rx="4"/><rect x="244" y="110" width="144" height="32" rx="4"/><rect x="434" y="46" width="120" height="64" rx="4" stroke="#78B7D8"/><rect x="598" y="40" width="136" height="76" rx="4" stroke="#DFAA48"/><rect x="776" y="22" width="118" height="44" rx="4" stroke="#4EBE86"/><rect x="776" y="88" width="118" height="44" rx="4"/></g><g fill="#ECEEF2" font-size="10.2" font-family="JetBrains Mono,monospace"><text x="20" y="29">Local Grid 8×15×15</text><text x="20" y="67">Targets 5×10 + Mask</text><text x="20" y="105">Entities 12×13 + Mask</text><text x="20" y="140">Ego 24 + Obj 8 + Rays 24×3</text><text x="258" y="40">3-Layer ConvNet</text><text x="258" y="86">Masked Attention</text><text x="258" y="130">Feature MLP</text><text x="448" y="75">Concat +</text><text x="448" y="91">LayerNorm</text><text x="620" y="73">GRU-384</text><text x="612" y="90" fill="#DFAA48">Recurrent Mem</text><text x="790" y="41">Actor Head</text><text x="790" y="56" fill="#4EBE86">36 Actions</text><text x="790" y="107">Critic Head</text><text x="790" y="122" fill="#9AA3B2">Scalar V(s)</text></g><g stroke="rgba(255,255,255,0.28)" stroke-width="1.2" fill="none"><path d="M202 25h42M202 63h20v19h22M202 101h20V82h22M202 136h42M388 36h22v42h24M388 82h46M388 126h22V78h24M554 78h44M734 66h20V44h22M734 90h20v20h22"/></g></svg></section><div class="research-grid"><section><h3>Held-Out Evaluation (3,000 Missions · 500 / Level)</h3><p class="muted-sm">Exact escape rates with Wilson 95% confidence intervals and median extraction time across unseen test seeds.</p><svg class="bench-svg" viewBox="0 0 502 218" role="img" aria-label="Escape rates across Levels 1 to 6 with 95 percent confidence intervals"><text x="136" y="11" fill="#7C8594" font-size="9.5" font-family="JetBrains Mono,monospace">0%</text><text x="252" y="11" fill="#7C8594" font-size="9.5" font-family="JetBrains Mono,monospace">50%</text><text x="360" y="11" fill="#7C8594" font-size="9.5" font-family="JetBrains Mono,monospace">100%</text><text x="394" y="11" fill="#7C8594" font-size="9.5" font-family="JetBrains Mono,monospace">RATE</text><text x="448" y="11" fill="#7C8594" font-size="9.5" font-family="JetBrains Mono,monospace">MED</text>${bars}</svg></section><section><h3>Training Lineage & Scientific Honesty</h3><p>Trained via player-equivalent scripted-teacher behavior cloning, four Dataset Aggregation (DAgger) recovery rounds, and low-learning-rate consolidation.</p><p><strong>Rejected PPO Pilot:</strong> A Proximal Policy Optimization fine-tuning run degraded validation escape rates and was transparently rejected rather than cherry-picked. The released checkpoint retains the verified BC + DAgger weights.</p><p><strong>Bit-Exact Browser Parity:</strong> This site runs a dependency-free JS port of numpy PCG64, CPython 3.13 math, simulation physics, observations, and the unchanged FP32 ONNX weights — verified across 720 levels and 6,256/6,256 exact policy actions.</p><p class="muted-sm"><strong>Limits:</strong> Escape rate measures extraction, not stealth perfection. Routes are not proven optimal, no matched human study supports a superhuman claim, and archived artifacts do not support full from-scratch retraining.</p></section></div><div class="evidence-links"><a href="${REPO}/blob/main/models/model-card.md" target="_blank" rel="noopener">${icon('link')} Model Card</a><a href="${REPO}/blob/main/benchmarks/neural/champion-final-8m-500.json" target="_blank" rel="noopener">${icon('link')} 3,000-Episode Audit JSON</a><a href="${REPO}/blob/main/benchmarks/neural/ppo-pilot-rejected.json" target="_blank" rel="noopener">${icon('link')} Rejected PPO Pilot</a><a href="${REPO}/blob/main/wiki/training.md" target="_blank" rel="noopener">${icon('link')} Training Notes</a></div><div class="panel-actions">${btn('watch', 'Watch AI Run', 'play', 'btn-primary')}${btn('close-panel', 'Close', null, 'btn-secondary')}</div>`;
  }

  loadingMarkup() {
    return `<p class="lead">Downloading unchanged 5.8 MB FP32 weights directly to your browser’s Web Worker. Zero server inference.</p><div class="loading-track"><div class="loading-bar-outer"><div id="policy-progress-fill" class="loading-bar-fill"></div></div><div class="loading-meta"><span id="policy-state" role="status">Connecting…</span><span id="policy-progress-label" class="mono-dim">0%</span></div></div><p class="danger-note" id="policy-error" hidden></p><div class="panel-actions">${btn('retry', 'Retry Download', 'restart', 'btn-primary', 'id="retry-button" hidden')}${btn('cancel-loading', this.panel.params.takeover ? 'Keep Playing' : 'Play Yourself Instead', 'hand', 'btn-secondary', 'data-focus')}${btn('menu', 'Return to Title', 'back', 'btn-ghost')}</div>`;
  }

  pauseMarkup() {
    return `<p class="lead">Simulation clock suspended.</p><div class="pause-grid">${btn('resume', 'Resume Mission', 'play', 'btn-primary', 'data-focus')}${btn('restart', 'Restart Mission', 'restart', 'btn-secondary')}${btn('help', 'Controls & Mechanics', 'hand', 'btn-secondary')}${btn('settings', 'Studio Settings', 'gear', 'btn-secondary')}${btn('sectors', 'Switch Sector', 'grid', 'btn-secondary')}${btn('menu', 'Return to Title', 'back', 'btn-ghost')}</div>`;
  }

  helpMarkup() {
    return `<div class="controls-grid"><div class="ctrl-item"><kbd>W A S D / Arrows</kbd><span>8-direction tactical movement</span></div><div class="ctrl-item"><kbd>Shift</kbd><span>Dash — fast burst, generates guard-audible noise</span></div><div class="ctrl-item"><kbd>Space / E</kbd><span>Disruption Pulse — blinds cameras & jams radios (5s)</span></div><div class="ctrl-item"><kbd>Tab</kbd><span>Open / close Full Facility Blueprint Map</span></div><div class="ctrl-item"><kbd>T</kbd><span>Switch seamlessly between Manual & AI Policy</span></div><div class="ctrl-item"><kbd>G</kbd><span>Toggle live AI Ghost Race hologram (during Play)</span></div><div class="ctrl-item"><kbd>V / O</kbd><span>AI Watch only: 24-Ray LiDAR &amp; strict Agent Sight</span></div><div class="ctrl-item"><kbd>I</kbd><span>Toggle 60 FPS Neural Policy Inspector sidebar</span></div><div class="ctrl-item"><kbd>Scroll</kbd><span>Adjust tactical camera zoom</span></div><div class="ctrl-item"><kbd>R / Esc</kbd><span>Quick restart / Pause</span></div></div><p class="muted-sm" style="margin-top:16px">Step inside any amber terminal ring to download automatically. Once quota is secured, reach the green extraction pad before integrity or time runs out.</p><div class="panel-actions">${btn('close-panel', 'Back to Mission', 'play', 'btn-primary', 'data-focus')}</div>`;
  }

  settingsMarkup() {
    const s = this.app.store.settings;
    const toggle = (key, label, detail) => `<label class="setting-row"><span><strong>${label}</strong><small>${detail}</small></span><input type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''}></label>`;
    return `<div class="settings-list">${toggle('sound', 'Audio', 'Synthesised WebAudio espionage soundscape and effects.')}<label class="setting-row"><span><strong>Effects Volume</strong><small>Footsteps, terminal telemetry, EMP pulse, alerts</small></span><input type="range" min="0" max="1" step="0.05" value="${s.sfx}" data-setting="sfx" aria-label="Effects volume"></label><label class="setting-row"><span><strong>Ambient Score Volume</strong><small>Adaptive intensity pulse</small></span><input type="range" min="0" max="1" step="0.05" value="${s.music}" data-setting="music" aria-label="Music volume"></label>${toggle('vision', '24-Ray LiDAR Overlay', 'Render the policy’s 24 distance/danger sensor rays and waypoint in-world.')}${toggle('agentSightOnly', 'Agent Sight Only Mode', 'Strictly mask entities outside live analytic line-of-sight.')}${toggle('ghost', 'AI Ghost Racing', 'Display a live translucent hologram of the trained policy on your seed.')}${toggle('shake', 'Impact Camera Shake', 'Subtle recoil on EMP pulse and damage.')}${toggle('reducedMotion', 'Reduced Motion', 'Disable camera shake, floating animations, and ambient motes.')}</div><div class="panel-actions">${btn('close-panel', 'Done', null, 'btn-primary', 'data-focus')}</div>`;
  }

  resultsMarkup() {
    const result = this.game.debrief;
    const comparison = humanComparison(result, this.game.map);
    const ghost = this.game.ghost;
    const who = result.controller === 'agent' ? 'AI Policy Run' : result.controller === 'hybrid' ? 'Human + AI Mixed Run' : result.tactical ? 'Tactical Play Run' : 'Human Run (v1 Contract)';
    const compareText = comparison
      ? `${Math.abs(comparison.delta) < 0.05 ? 'Matched the AI reference time to 0.1s' : comparison.delta < 0 ? `Beat the AI reference by ${(-comparison.delta).toFixed(1)}s` : `AI reference was ${comparison.delta.toFixed(1)}s faster`} on identical Level ${result.tier} seed #${result.seed.toLocaleString()} (AI: ${comparison.referenceSeconds.toFixed(1)}s).`
      : result.tactical && result.controller === 'human' && result.success && ghost?.success
        ? `${result.durationSeconds < ghost.durationSeconds ? `Beat the live AI Ghost by ${(ghost.durationSeconds - result.durationSeconds).toFixed(1)}s` : `AI Ghost was ${(result.durationSeconds - ghost.durationSeconds).toFixed(1)}s faster`} on this exact Tactical layout (AI Ghost: ${ghost.durationSeconds.toFixed(1)}s).`
        : result.controller === 'hybrid'
          ? 'Control switched mid-mission. Mixed runs are excluded from head-to-head benchmarks and personal bests.'
          : result.controller === 'agent'
            ? 'Try this exact verified benchmark contract yourself — or enable AI Ghost [G] to race head-to-head.'
            : result.tactical
              ? 'Tactical Play layout (exact-quota terminals, dense patrols). Toggle AI Ghost [G] to race the neural policy live on this layout, or pick v1 Benchmark in Sectors to race recorded benchmark times.'
              : this.game.map.record
                ? 'Complete a full extraction from start to finish to compare against the recorded AI reference.'
                : 'Procedural contract — watch the AI attempt this exact seed or race its ghost live.';

    return `<div class="result-meta">${who} · ${escape(mapTitle(this.game.map))} · Level ${result.tier} · Seed #${result.seed.toLocaleString()}</div><p class="lead ${result.success ? 'tone-green' : 'tone-danger'}">${result.success ? 'Quota secured and runner extracted.' : result.failReason === 'contract_expired' ? 'Contract clock expired before extraction.' : 'Runner integrity depleted.'}</p><div class="result-grid"><div><dl class="stat-cards"><div><dt>Duration</dt><dd>${result.durationSeconds.toFixed(1)}<span>s</span></dd></div><div><dt>Data Secured</dt><dd class="tone-amber">${result.data}<span>/${result.quota}</span></dd></div><div><dt>Detections</dt><dd>${result.detections}</dd></div><div><dt>Max Trace</dt><dd>${Math.round(result.maxTrace)}<span>%</span></dd></div><div><dt>Integrity Lost</dt><dd>${result.damage}</dd></div><div><dt>Pulses Used</dt><dd>${result.pulseUses}</dd></div></dl><p class="compare-note">${compareText}</p></div><figure class="route-card"><canvas id="route-map" width="420" height="256" aria-label="Mission route replay map"></canvas><figcaption>Facility trajectory · Steel: path · Amber: data · Crimson: detection · Violet: pulse</figcaption></figure></div><div class="panel-actions">${result.controller === 'agent' ? btn('watch-next', 'Watch Next Sector', 'play', 'btn-primary', 'data-focus') : btn('restart', 'Try Again', 'restart', 'btn-primary', 'data-focus')}${result.controller === 'agent' ? btn('race-ghost', 'Race AI Ghost', 'ghost', 'btn-secondary') : btn('watch-current', 'Watch AI', 'play', 'btn-secondary')}${result.controller === 'agent' ? btn('try-mission', 'Play Tactical', 'hand', 'btn-ghost') : ''}${btn('sectors', 'Other Sectors', 'grid', 'btn-ghost')}${btn('share', 'Share Mission', 'link', 'btn-ghost')}</div>`;
  }

  // ----------------------------------------------------------------- actions
  open(type, params = {}) {
    this.returnFocus = document.activeElement?.dataset?.action || null;
    this.returnPanel = this.panel?.type === 'pause' && (type === 'settings' || type === 'help') ? this.panel : null;
    this.clearTouch();
    this.app.input.clear();
    this.panel = { type, params };
    if (this.game) this.game.session.paused = true;
    this.render();
  }

  close() {
    this.panel = this.returnPanel || null;
    this.returnPanel = null;
    if (!this.panel && this.game) this.game.paused = false;
    this.render();
    const target = this.returnFocus && this.root.querySelector(`[data-action="${this.returnFocus}"]`);
    if (target && !target.closest('[inert]')) target.focus({ preventScroll: true });
    else if (this.game) this.focusGame();
  }

  focusGame() {
    if (this.game && !this.blocking) this.app.screen.canvas.focus({ preventScroll: true });
  }

  clearRoute() {
    if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`);
  }

  route() {
    if (location.hash === '#research') this.open('research');
    else if (this.panel?.type === 'research') this.close();
  }

  toggleSetting(key) {
    const next = !this.app.store.settings[key];
    this.app.store.set(key, next);
    this.app.applySettings();
    this.refreshControls();
  }

  act(action) {
    const app = this.app;
    const scene = this.game;
    if (action === 'watch') app.launch(MAPS.find((m) => m.id === SHOWCASE_ID), 'watch', true, { tactical: this.playTactical });
    else if (action === 'play') app.launch(MAPS.find((m) => m.id === PLAY_SHOWCASE_ID), 'play', true, { tactical: this.playTactical });
    else if (action === 'watch-next' && scene) {
      const idx = MAPS.findIndex((m) => m.id === scene.map.id);
      const next = MAPS[((idx < 0 ? 0 : idx) + 1) % MAPS.length];
      app.launch(next, 'watch', true, { tactical: scene.tactical });
    }
    else if (action === 'layout-tactical') { this.playTactical = true; this.render(); }
    else if (action === 'layout-v1') { this.playTactical = false; this.render(); }
    else if (action === 'toggle-map') {
      if (this.panel?.type === 'map') this.close();
      else if (scene) this.open('map');
    } else if (action.startsWith('watch:') || action.startsWith('play:')) {
      const [mode, id] = action.split(':');
      app.launch(MAPS.find((m) => m.id === id), mode, true, { tactical: this.playTactical });
    } else if (action === 'random-watch' || action === 'random-play') {
      const tier = Number(document.getElementById('random-level')?.value || 5);
      const rawSeed = document.getElementById('random-seed')?.value;
      const seed = rawSeed !== '' && rawSeed != null ? Math.max(0, Math.min(2_147_483_647, Math.trunc(Number(rawSeed)))) : undefined;
      const mode = action.endsWith('watch') ? 'watch' : 'play';
      app.launch(randomMap(tier, seed), mode, true, { tactical: this.playTactical });
    } else if (action === 'sectors' || action === 'settings' || action === 'help') this.open(action);
    else if (action === 'research') {
      history.pushState(null, '', `${location.pathname}${location.search}#research`);
      this.open('research');
    } else if (action === 'close-panel') {
      if (this.panel?.type === 'results') app.go('title');
      else if (this.panel?.type === 'research') { this.clearRoute(); this.close(); }
      else this.close();
    } else if (action === 'menu') { this.clearRoute(); app.go('title'); }
    else if (action === 'pause') scene?.pause();
    else if (action === 'resume') scene?.resume();
    else if (action === 'take') { app.audio.unlock(); scene?.toggleController(); }
    else if (action === 'try-mission') app.launch(scene.map, 'play', true, { tactical: scene.tactical });
    else if (action === 'race-ghost') {
      app.store.set('ghost', true);
      app.launch(scene.map, 'play', true, { tactical: scene.tactical });
    } else if (action === 'watch-current') app.launch(scene.map, 'watch', true, { tactical: scene.tactical });
    else if (action === 'restart') scene?.restart();
    else if (action === 'prev' || action === 'next') scene?.switchMap(action === 'prev' ? -1 : 1);
    else if (action === 'speed') scene?.cycleSpeed();
    else if (action === 'inspect') this.toggleInspection();
    else if (action === 'toggle-vision') this.toggleSetting('vision');
    else if (action === 'toggle-sight') this.toggleSetting('agentSightOnly');
    else if (action === 'toggle-ghost') scene?.toggleGhost();
    else if (action === 'sound') this.toggleSound();
    else if (action === 'fullscreen') this.fullscreen();
    else if (action === 'retry') {
      if (scene?.session.controller === 'agent' && scene.session.sim.elapsedTicks > 0) app.launch(scene.map, 'watch');
      else app.loadPolicy(this.panel?.params?.takeover);
    } else if (action === 'cancel-loading') app.cancelLoading();
    else if (action === 'dismiss-hints') { this.hintsHidden = true; this.refreshGame(); }
    else if (action === 'share') this.share();
  }

  setting(control) {
    if (!control.dataset.setting) return;
    const value = control.type === 'checkbox' ? control.checked : Number(control.value);
    this.app.store.set(control.dataset.setting, value);
    this.app.applySettings();
    if (control.dataset.setting === 'sound' && value) this.app.audio.unlock();
    if (control.dataset.setting === 'ghost' && value && this.game?.session.controller === 'human') this.game.ensureGhost();
    this.refreshControls();
  }

  toggleSound() {
    this.app.audio.unlock();
    const next = !this.app.store.settings.sound;
    this.app.store.set('sound', next);
    this.app.applySettings();
    const el = document.getElementById('sound-button');
    if (el) {
      el.innerHTML = `${icon(next ? 'sound' : 'mute')}<span>${next ? 'Mute' : 'Unmute'}</span>`;
      el.setAttribute('aria-label', next ? 'Mute' : 'Unmute');
    }
  }

  toggleInspection() {
    this.clearTouch();
    this.inspection = !this.inspection;
    const el = document.getElementById('ai-inspection');
    if (el) {
      el.hidden = !this.inspection;
      el.classList.toggle('open', this.inspection);
    }
    document.body.classList.toggle('inspecting', this.inspection);
    this.syncLayout();
    this.refreshControls();
    if (this.inspection && this.phone && this.game) this.game.session.paused = true;
    if (!this.inspection && this.game && !this.panel) this.game.session.paused = false;
  }

  keyboard(event) {
    if (event.key === 'Escape' && this.blocking) {
      event.preventDefault();
      event.stopPropagation();
      if (this.inspection && this.phone) this.toggleInspection();
      else if (this.panel?.type === 'loading') this.app.cancelLoading();
      else if (this.panel?.type === 'results') this.app.go('title');
      else this.act('close-panel');
      this.app.input.clear();
      return;
    }
    if (event.key === 'Tab' && this.panel?.type === 'map') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      this.app.input.clear();
      return;
    }
    if (event.key !== 'Tab' || !this.blocking) return;
    const container = this.inspection && this.phone ? this.root.querySelector('.inspection') : this.root.querySelector('.sheet');
    if (!container) return;
    const controls = [...container.querySelectorAll('button:not(:disabled):not([hidden]), a[href], input, select, summary')].filter((e) => e.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
  }

  refreshControls() {
    const s = this.app.store.settings;
    const scene = this.game;
    const lidar = document.getElementById('btn-lidar');
    if (lidar) lidar.classList.toggle('active', s.vision);
    const sight = document.getElementById('btn-sight');
    if (sight) sight.classList.toggle('active', s.agentSightOnly);
    const ghost = document.getElementById('btn-ghost');
    if (ghost) {
      ghost.classList.toggle('active', Boolean(s.ghost));
      const label = scene?.ghostLoading ? 'Ghost…' : 'Ghost';
      const span = ghost.querySelector('span');
      if (span && span.textContent !== label) span.textContent = label;
    }
    const insp = document.getElementById('btn-inspector');
    if (insp) {
      insp.classList.toggle('active', this.inspection);
      insp.setAttribute('aria-expanded', String(this.inspection));
    }
    const speedBtn = document.getElementById('speed-button');
    if (speedBtn && scene) {
      const sp = `${scene.session.speed}×`;
      const span = speedBtn.querySelector('span');
      if (span && span.textContent !== sp) span.textContent = sp;
    }
  }

  refreshAgent() {
    if (this.panel?.type !== 'loading') return;
    const agent = this.app.agent;
    const failed = agent.state === 'failed';
    const pct = Math.round(agent.progress * 100);
    const fill = document.getElementById('policy-progress-fill');
    if (fill) fill.style.width = `${pct}%`;
    this.text('policy-progress-label', `${pct}%`);
    this.text('policy-state', failed ? 'Policy unavailable — manual play is ready.' : agent.progress >= 1 ? 'Initializing Web Worker…' : 'Downloading FP32 weights (5.8 MB)…');
    const retry = document.getElementById('retry-button');
    if (retry) retry.hidden = !failed;
    const error = document.getElementById('policy-error');
    if (error) {
      error.hidden = !failed;
      if (failed) error.textContent = `${agent.error}`;
    }
  }

  text(id, value) {
    const element = document.getElementById(id);
    if (element && element.textContent !== String(value)) element.textContent = value;
  }

  refreshGame() {
    const scene = this.game;
    if (!scene) return;
    const session = scene.session;
    const sim = session.sim;
    const watching = session.controller === 'agent';

    const qEl = document.getElementById('quota-count');
    if (qEl) {
      const qStr = sim.quotaMet ? 'EXTRACT' : `${sim.data} / ${sim.level.quota}`;
      if (qEl.textContent !== qStr) qEl.textContent = qStr;
      qEl.className = `hud-v ${sim.quotaMet ? 'tone-green' : 'tone-amber'}`;
    }

    const pips = document.getElementById('integrity-pips');
    if (pips) {
      const children = pips.children;
      for (let i = 0; i < children.length; i++) children[i].classList.toggle('on', i < sim.integrity);
    }

    const traceEl = document.getElementById('trace');
    if (traceEl) {
      const tVal = `${Math.round(sim.trace)}%`;
      if (traceEl.textContent !== tVal) traceEl.textContent = tVal;
      traceEl.className = `hud-v ${sim.trace >= 70 ? 'tone-danger' : sim.trace >= 35 ? 'tone-amber' : ''}`;
    }

    this.text('clock', clock(sim.remainingSeconds));
    this.text('elapsed-clock', `T+${sim.elapsedSeconds.toFixed(1)}s`);
    const modeLabel = watching ? 'AI POLICY ACTIVE' : session.runMode === 'hybrid' ? 'MIXED RUN' : scene.tactical ? 'TACTICAL PLAY' : 'V1 BENCHMARK';
    this.text('controller', modeLabel);
    const dot = document.getElementById('mode-dot');
    if (dot) dot.dataset.mode = watching ? 'agent' : 'human';
    this.text('cue', scene.cues.current.text);
    this.text('equipment', `${Math.round(sim.dashEnergy)}% · ${sim.pulseCharges}`);
    this.text('dash-charge', `${Math.round(sim.dashEnergy)}%`);
    this.text('pulse-charge', `${sim.pulseCharges}`);

    const pulseBtn = this.root.querySelector('[data-touch="pulse"]');
    if (pulseBtn) pulseBtn.disabled = sim.pulseCharges <= 0;

    const hint = document.getElementById('play-hint');
    if (hint) {
      const showHint = !watching && !this.hintsHidden && !scene.debrief && !this.blocking && (!scene.hasMoved || sim.elapsedSeconds < 9);
      hint.hidden = !showHint;
      if (showHint) {
        const touch = this.app.input.touchMode || window.innerWidth < 760;
        const text = !scene.hasMoved
          ? (touch ? 'Tap Map to inspect facility · Enter amber rings to collect data' : 'WASD move · Shift dash · Space pulse · Tab facility map · Collect all amber nodes')
          : playHint(sim);
        this.text('hint-text', text);
      }
    }

    const aiStrip = document.getElementById('ai-live-strip');
    if (aiStrip) {
      aiStrip.hidden = !watching;
      if (watching) {
        const brain = session.brain;
        const decoded = session.decoded;
        const phase = decoded?.pulse ? 'EMP PULSE'
          : sim.drones.length ? 'EVADE DRONE'
          : sim.seenByGuard || sim.level.cameras.some((c) => c.detected) ? 'EVADE'
          : sim.activeHack !== null ? 'LINKING'
          : sim.quotaMet ? 'EXTRACT' : 'ACQUIRE';
        const phaseEl = document.getElementById('ai-phase');
        if (phaseEl) {
          if (phaseEl.textContent !== phase) phaseEl.textContent = phase;
          phaseEl.dataset.tone = phase === 'EMP PULSE' ? 'violet' : phase.startsWith('EVADE') ? 'danger' : phase === 'EXTRACT' ? 'green' : 'steel';
        }
        if (brain && decoded) {
          const prob = brain.probabilities ? Math.round((brain.probabilities[brain.action] || 0) * 100) : 0;
          const actStr = `${decoded.pulse ? 'PULSE+' : ''}${decoded.dash ? 'DASH ' : ''}${MOVE_TAG[decoded.move]} (${prob}%)`;
          this.text('ai-action-chip', actStr);
          this.text('ai-val-chip', `V(s) ${brain.value.toFixed(2)}`);
        }
        let minD = Infinity;
        let kind = '';
        for (const d of sim.drones) { const dist = Math.hypot(d.position[0] - sim.player[0], d.position[1] - sim.player[1]); if (dist < minD) { minD = dist; kind = 'DRONE'; } }
        for (const g of sim.level.guards) { const dist = Math.hypot(g.position[0] - sim.player[0], g.position[1] - sim.player[1]); if (dist < minD) { minD = dist; kind = 'GUARD'; } }
        for (const c of sim.level.cameras) { if (c.disabledFor > 0) continue; const dist = Math.hypot(c.position[0] - sim.player[0], c.position[1] - sim.player[1]); if (dist < minD) { minD = dist; kind = 'CAM'; } }
        this.text('ai-threat-chip', minD < 360 ? `${kind} ${(minD / 32).toFixed(1)}m` : 'CLEAR');
      }
    }

    this.paintFacilityMap();
  }

  update(dt) {
    this.elapsed += dt;
    if (this.elapsed < 0.08) return;
    this.elapsed = 0;
    this.refreshGame();
    document.body.classList.toggle('touch-input', this.app.input.touchMode);
  }

  syncLayout() {
    const blocked = this.blocking;
    this.root.querySelector('main')?.toggleAttribute('inert', blocked);
    this.app.screen.canvas.inert = blocked || !this.game;
    const panel = document.getElementById('ai-inspection');
    if (panel) {
      panel.setAttribute('role', this.phone ? 'dialog' : 'complementary');
      if (this.phone && this.inspection) panel.setAttribute('aria-modal', 'true');
      else panel.removeAttribute('aria-modal');
    }
  }

  viewInsets() {
    if (!this.game) {
      return { left: this.phone ? 0 : Math.min(540, this.app.screen.width * 0.44), right: 0, top: 0, bottom: 0 };
    }
    const right = this.inspection && !this.phone ? 352 : 0;
    const touches = this.app.input.touchMode && this.game.session.controller === 'human';
    return {
      left: 0,
      right,
      top: this.phone ? 84 : 72,
      bottom: this.phone ? (touches ? 186 : 108) : 84,
    };
  }

  clearTouch() {
    this.touch = { move: 0, dash: false, pulse: false };
    this.stickPointer = null;
    this.actionPointers = new Map();
    const knob = this.root.querySelector('.stick-knob');
    if (knob) knob.style.transform = 'translate(0,0)';
    this.root.querySelectorAll('[data-touch]').forEach((e) => e.classList.remove('pressed'));
  }

  pointer(event, phase) {
    const target = event.target.closest('[data-touch]');
    if (!target || !this.game || this.game.session.controller !== 'human' || this.blocking || this.game.paused || target.disabled) return;
    event.preventDefault();
    if (!this.actionPointers) this.actionPointers = new Map();
    if (phase === 'down') {
      this.app.input.touchMode = event.pointerType !== 'mouse';
      target.setPointerCapture(event.pointerId);
      if (target.dataset.touch === 'stick') this.stickPointer = event.pointerId;
      else this.actionPointers.set(event.pointerId, target.dataset.touch);
      target.classList.add('pressed');
    }
    if (target.dataset.touch === 'stick' && this.stickPointer === event.pointerId) {
      const rect = target.getBoundingClientRect();
      const dx = event.clientX - rect.left - rect.width / 2;
      const dy = event.clientY - rect.top - rect.height / 2;
      const dist = Math.hypot(dx, dy);
      const scale = dist ? Math.min(1, 34 / dist) : 0;
      this.touch.move = phase === 'up' ? 0 : moveFromVector(dx, dy, 12);
      const knob = target.querySelector('.stick-knob');
      if (knob) knob.style.transform = phase === 'up' ? 'translate(0,0)' : `translate(${dx * scale}px,${dy * scale}px)`;
      if (phase === 'up') this.stickPointer = null;
    }
    if (phase === 'up') {
      this.actionPointers.delete(event.pointerId);
      target.classList.remove('pressed');
    }
    this.touch.dash = [...this.actionPointers.values()].includes('dash');
    this.touch.pulse = [...this.actionPointers.values()].includes('pulse');
  }

  paintPreviews() {
    this.root.querySelectorAll('[data-preview]').forEach((canvas) => {
      const map = MAPS.find((m) => m.id === canvas.dataset.preview);
      let preview = this.previews.get(map.id);
      if (!preview) {
        preview = document.createElement('canvas');
        preview.width = 320;
        preview.height = 176;
        const sim = new Simulation(map.seed, map.tier);
        sim.explored.fill(1);
        const world = new WorldRenderer();
        world.reducedMotion = true;
        world.userZoom = 1.05;
        world.setSim(sim, THEMES[map.theme]);
        const anchor = sim.level.terminals[Math.min(1, sim.level.terminals.length - 1)]?.position || [sim.level.worldWidth * 0.5, sim.level.worldHeight * 0.5];
        const focus = [
          Math.max(180, Math.min(sim.level.worldWidth - 180, anchor[0])),
          Math.max(110, Math.min(sim.level.worldHeight - 110, anchor[1])),
        ];
        world.update(0, 320, 176, { focus });
        world.draw(preview.getContext('2d'), 320, 176, { titleMode: true });
        this.previews.set(map.id, preview);
      }
      canvas.getContext('2d').drawImage(preview, 0, 0);
    });
  }

  paintRoute() {
    const canvas = document.getElementById('route-map');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const session = this.game.session;
    const sim = session.sim;
    const cell = Math.min((canvas.width - 24) / sim.width, (canvas.height - 24) / sim.height);
    const ox = (canvas.width - sim.width * cell) * 0.5;
    const oy = (canvas.height - sim.height * cell) * 0.5;
    ctx.fillStyle = '#0A0D12';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < sim.height; y++) {
      for (let x = 0; x < sim.width; x++) {
        ctx.fillStyle = sim.level.grid.cells[y * sim.width + x] === 1 ? '#293140' : '#141922';
        ctx.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell));
      }
    }
    const pt = (p) => [ox + (p[0] / 32) * cell, oy + (p[1] / 32) * cell];
    ctx.strokeStyle = '#78B7D8';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    session.path.forEach((p, i) => {
      const [x, y] = pt(p);
      if (i) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
    });
    ctx.stroke();
    for (const marker of session.markers) {
      const [x, y] = pt([marker.x, marker.y]);
      ctx.fillStyle = marker.kind === 'hack_complete' ? '#DFAA48' : marker.kind === 'pulse' ? '#9D8CE0' : '#D94A5B';
      ctx.beginPath();
      ctx.arc(x, y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  paintFacilityMap() {
    const canvas = document.getElementById('facility-map');
    if (canvas) this.renderBlueprint(canvas, false);
  }

  paintFullMap() {
    const canvas = document.getElementById('full-blueprint');
    if (canvas) this.renderBlueprint(canvas, true);
  }

  // Shared high-contrast architectural CAD facility map for both the live
  // bottom-left HUD minimap and the expandable Full Facility Blueprint [Tab].
  renderBlueprint(canvas, full) {
    const scene = this.game;
    if (!scene) return;
    const sim = scene.session.sim;
    const ctx = canvas.getContext('2d');
    const pad = full ? 28 : 14;
    const cell = Math.min((canvas.width - pad * 2) / sim.width, (canvas.height - pad * 2) / sim.height);
    const ox = (canvas.width - sim.width * cell) * 0.5;
    const oy = (canvas.height - sim.height * cell) * 0.5;
    const toPx = (pos) => [ox + (pos[0] / 32) * cell, oy + (pos[1] / 32) * cell];

    ctx.fillStyle = '#0D131D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle blueprint grid backdrop on full map
    if (full) {
      ctx.strokeStyle = 'rgba(126,184,224,0.05)';
      ctx.lineWidth = 1;
      for (let gx = 0; gx < canvas.width; gx += 24) { ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, canvas.height); ctx.stroke(); }
      for (let gy = 0; gy < canvas.height; gy += 24) { ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(canvas.width, gy); ctx.stroke(); }
    }

    const roleFill = {
      office: '#253145', lounge: '#273244', lab: '#20363E', server: '#1F2C48',
      security: '#362A34', vault: '#363022', utility: '#282E38', corridor: '#1F2735', extraction: '#1C3B31',
    };

    // Room floor fills (clear architectural readability even before exploring!)
    for (const room of sim.level.rooms) {
      ctx.fillStyle = roleFill[room.role] || '#232C3B';
      ctx.fillRect(
        ox + (room.x + 1) * cell,
        oy + (room.y + 1) * cell,
        (room.width - 2) * cell,
        (room.height - 2) * cell,
      );
    }

    // Tile-level explored highlight, walls, doors, and blocking fixtures
    for (let y = 0; y < sim.height; y++) {
      for (let x = 0; x < sim.width; x++) {
        const i = y * sim.width + x;
        const t = sim.level.grid.cells[i];
        const px = ox + x * cell;
        const py = oy + y * cell;
        if (t === TILE_WALL) {
          ctx.fillStyle = '#4B5B76';
          ctx.fillRect(px, py, Math.ceil(cell), Math.ceil(cell));
        } else if (t === TILE_DOOR) {
          ctx.fillStyle = '#74B8DC';
          ctx.fillRect(px + cell * 0.12, py + cell * 0.12, Math.max(2, cell * 0.76), Math.max(2, cell * 0.76));
        } else {
          if (!sim.explored[i]) {
            ctx.fillStyle = 'rgba(8,12,18,0.38)';
            ctx.fillRect(px, py, Math.ceil(cell), Math.ceil(cell));
          }
          if (full && sim.blocked[i]) {
            ctx.fillStyle = 'rgba(13,18,27,0.72)';
            ctx.fillRect(px + 1, py + 1, Math.max(1, cell - 2), Math.max(1, cell - 2));
          }
        }
      }
    }

    // Room role labels on Full Blueprint
    if (full) {
      ctx.font = '600 10px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const room of sim.level.rooms) {
        const cx = ox + (room.x + room.width * 0.5) * cell;
        const cy = oy + (room.y + room.height * 0.5) * cell;
        const label = room.roomId === 0 ? 'START · OFFICE' : room.role === 'extraction' ? 'EXTRACTION' : room.role.toUpperCase();
        ctx.fillStyle = room.role === 'extraction' ? 'rgba(82,199,140,0.68)' : 'rgba(205,220,240,0.42)';
        ctx.fillText(label, cx, cy);
      }
    }

    // Runner explored breadcrumb trail on Full Blueprint
    if (full && scene.session.path.length > 1) {
      ctx.strokeStyle = 'rgba(134,191,224,0.52)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      scene.session.path.forEach((p, idx) => {
        const [x, y] = toPx(p);
        if (idx) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.stroke();
    }

    // Cameras (sweeping wedge indicators)
    for (const cam of sim.level.cameras) {
      const [cx, cy] = toPx(cam.position);
      const r = full ? cell * 3.4 : cell * 2.4;
      ctx.fillStyle = cam.disabledFor > 0 ? 'rgba(157,140,224,0.22)' : cam.detected ? 'rgba(224,82,99,0.42)' : 'rgba(148,176,208,0.24)';
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, cam.angle - 0.55, cam.angle + 0.55);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = cam.disabledFor > 0 ? '#9D8CE0' : '#9EB8D4';
      ctx.beginPath();
      ctx.arc(cx, cy, full ? 3.5 : 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Guards & patrol routes
    for (const g of sim.level.guards) {
      const [gx, gy] = toPx(g.position);
      if (full && g.patrol.length > 1) {
        ctx.save();
        ctx.strokeStyle = 'rgba(224,82,99,0.34)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        g.patrol.forEach((pt, idx) => {
          const [px, py] = toPx(pt);
          if (idx) ctx.lineTo(px, py);
          else ctx.moveTo(px, py);
        });
        ctx.closePath();
        ctx.stroke();
        ctx.restore();
      }
      const col = g.mode === 4 ? '#E05263' : g.awareness > 0.05 ? '#E6B24C' : '#D96B78';
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(gx, gy, full ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = full ? 2 : 1.3;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx + Math.cos(g.facing) * (full ? 12 : 7), gy + Math.sin(g.facing) * (full ? 12 : 7));
      ctx.stroke();
    }

    // Terminals (hide optional leftover ones once quotaMet)
    for (const term of sim.level.terminals) {
      if (!term.completed && sim.quotaMet) continue;
      const [tx, ty] = toPx(term.position);
      if (term.completed) {
        ctx.fillStyle = 'rgba(82,199,140,0.55)';
        ctx.beginPath();
        ctx.arc(tx, ty, full ? 4.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = '#E6B24C';
        ctx.strokeStyle = '#FFF0C2';
        ctx.lineWidth = full ? 1.8 : 1.1;
        const s = full ? 6.5 : 4.2;
        ctx.beginPath();
        ctx.moveTo(tx, ty - s);
        ctx.lineTo(tx + s, ty);
        ctx.lineTo(tx, ty + s);
        ctx.lineTo(tx - s, ty);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        if (full) {
          ctx.font = '700 10px "JetBrains Mono", ui-monospace, monospace';
          ctx.fillStyle = '#FFE8A6';
          ctx.textAlign = 'left';
          ctx.fillText(`+${term.value}`, tx + 9, ty + 1);
        }
      }
    }

    // Extraction Pad
    const [ex, ey] = toPx(sim.level.extraction);
    ctx.strokeStyle = sim.quotaMet ? '#52C78C' : 'rgba(82,199,140,0.55)';
    ctx.lineWidth = full ? 2.4 : 1.8;
    ctx.beginPath();
    ctx.arc(ex, ey, full ? 10 : 6, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = sim.quotaMet ? '#52C78C' : 'rgba(82,199,140,0.45)';
    ctx.beginPath();
    ctx.arc(ex, ey, full ? 4.5 : 2.8, 0, Math.PI * 2);
    ctx.fill();

    // AI Ghost dot
    if (scene.ghost && this.app.store.settings.ghost && scene.session.controller === 'human') {
      const idx = Math.min(Math.floor(scene.ghost.samples.length / 7) - 1, Math.floor(sim.elapsedTicks / scene.ghost.stride));
      if (idx >= 0) {
        const [gx, gy] = toPx([scene.ghost.samples[idx * 7], scene.ghost.samples[idx * 7 + 1]]);
        ctx.strokeStyle = '#8AC4E6';
        ctx.lineWidth = full ? 2.2 : 1.6;
        ctx.beginPath();
        ctx.arc(gx, gy, full ? 6.5 : 4.2, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    // Runner marker + directional heading arrow
    const [px, py] = toPx(sim.player);
    const heading = Math.atan2(sim.heading[1], sim.heading[0]);
    ctx.strokeStyle = 'rgba(236,242,250,0.28)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(px, py, full ? cell * 3.2 : cell * 2.2, 0, Math.PI * 2);
    ctx.stroke();

    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(heading);
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(full ? 8.5 : 6, 0);
    ctx.lineTo(full ? -5.5 : -4, full ? -5 : -3.5);
    ctx.lineTo(full ? -2.8 : -2, 0);
    ctx.lineTo(full ? -5.5 : -4, full ? 5 : 3.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }

  toast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => { el.hidden = true; }, 3400);
  }

  async share() {
    const map = this.game.map;
    const url = new URL(location.href.startsWith('http') ? location.href : SITE);
    url.hash = '';
    url.search = map.id === 'random' ? `?level=${map.tier}&seed=${map.seed}&mode=play` : `?map=${map.id}&mode=play`;
    const link = url.toString();
    try {
      if (navigator.share) { await navigator.share({ title: 'Ghostline', text: `Try ${mapTitle(map)} (Level ${map.tier}) against the neural policy.`, url: link }); return; }
      if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(link); this.toast('Mission link copied to clipboard.'); return; }
    } catch (_) {}
    this.toast(`Share link: ${link}`);
  }
}
