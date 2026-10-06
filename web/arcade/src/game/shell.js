import { Simulation, decodeAction } from '../core/simulation.js';
import { TIERS } from '../core/config.js';
import { THEMES } from '../engine/palette.js';
import { moveFromVector } from '../engine/input.js';
import { drawLogo, logoSize } from './logo.js';
import { WorldRenderer } from './world.js';
import { MAPS, randomMap } from './maps.js';
import { SHOWCASE_ID, humanComparison, missionGoal, playHint } from './experience.js';

const REPO = 'https://github.com/aswanth-07/ghostline';
const SITE = 'https://ghostline-rho.vercel.app/';
const RATES = [99.8, 100, 96.4, 98, 99, 89.6];
const INTERVALS = ['98.9–100.0', '99.2–100.0', '94.4–97.7', '96.4–98.9', '97.7–99.6', '86.6–92.0'];
const ICONS = {
  play: 'M5 2h2v2h2v2h2v4H9v2H7v2H5z',
  robot: 'M7 0h2v3h5v10H2V3h5zM0 6h2v5H0zm14 0h2v5h-2z',
  hand: 'M6 1h2v7h1V3h2v5h1V5h2v7h-2v3H5v-2H3v-2H1V7h2v2h3z',
  pause: 'M3 2h4v12H3zm6 0h4v12H9z',
  back: 'M6 2h2v3h6v2H8v7H6v-3H4V9H2V7h2V5h2z',
  next: 'M8 2h2v3h2v2h2v2h-2v2h-2v3H8V9H2V7h6z',
  sound: 'M2 6h3V4h2V2h2v12H7v-2H5v-2H2zm9-2h2v2h2v4h-2v2h-2v-2h2V6h-2z',
  mute: 'M2 6h3V4h2V2h2v12H7v-2H5v-2H2zm9-1h2v2h2v2h-2v2h-2V9h2V7h-2z',
  eye: 'M4 3h8v2h2v2h2v2h-2v2h-2v2H4v-2H2V9H0V7h2V5h2zm2 3v4h4V6z',
  pulse: 'M7 0h2v4h2v2h5v2h-5v2H9v5H7v-5H5V8H0V6h5V4h2z',
  dash: 'M8 0h5l-5 6h5L3 16l3-8H2z',
  gear: 'M6 0h4v2h3v3h3v6h-3v3h-3v2H6v-2H3v-3H0V5h3V2h3zm0 5v6h4V5z',
  link: 'M1 3h7v2H3v6h5v2H1zm7 0h7v10H8v-2h5V5H8zm-3 4h6v2H5z',
  grid: 'M1 1h6v6H1zm8 0h6v6H9zm-8 8h6v6H1zm8 0h6v6H9z',
  close: 'M2 0l6 6 6-6 2 2-6 6 6 6-2 2-6-6-6 6-2-2 6-6-6-6z',
};

function icon(name) { return `<svg class="pixel-icon" viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[name] || ICONS.grid}" fill="currentColor" fill-rule="evenodd"/></svg>`; }
function escape(value) { return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'); }
function name(map) { return map.id === 'random' ? 'Random facility' : THEMES[map.theme].name.toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function clock(seconds) { const s = Math.max(0, Math.ceil(seconds)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function button(action, label, glyph, style = '', extra = '') { return `<button type="button" data-action="${action}" class="btn ${style}" ${extra.includes('aria-label=') ? '' : `aria-label="${escape(label)}"`} ${extra}>${glyph ? icon(glyph) : ''}<span>${label}</span></button>`; }
function sentence(value) { return value.toLowerCase().replace(/(^|[.!?]\s+)\w/g, (s) => s.toUpperCase()); }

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
    this.root.addEventListener('click', (event) => {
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
  }

  get game() { return this.app.sceneName === 'game' ? this.app.scene : null; }
  get phone() { return window.innerWidth < 800 || window.innerHeight < 500; }
  get blocking() { return Boolean(this.panel || (this.inspection && this.phone)); }

  render() {
    const app = this.app;
    document.body.classList.toggle('in-game', Boolean(this.game));
    document.body.classList.toggle('in-title', !this.game);
    document.body.classList.toggle('has-panel', Boolean(this.panel));
    document.body.classList.toggle('inspecting', this.inspection);
    document.body.classList.toggle('touch-input', app.input.touchMode);
    this.root.innerHTML = `${this.game ? this.gameMarkup() : this.titleMarkup()}${this.panel ? this.panelMarkup() : ''}${this.inspection ? this.inspectionMarkup() : ''}<div class="toast" id="toast" role="status" hidden></div>`;
    if (this.game) {
      const human = this.game.session.controller === 'human';
      document.body.classList.toggle('human-playing', human);
      this.root.querySelector('.touch-controls').hidden = !human;
      this.root.querySelector('main').insertAdjacentHTML('beforeend', '<aside class="facility-map"><canvas id="facility-map" width="144" height="96" aria-label="Facility overview: cyan runner, amber terminals and green extraction"></canvas><span><b class="runner-key">Runner</b> · <b class="data-tone">data</b> · <b class="success-tone">exit</b></span><p id="equipment" hidden></p></aside>');
    }
    this.root.querySelectorAll('[data-logo]').forEach((canvas) => this.logo(canvas));
    if (this.panel?.type === 'sectors') this.paintPreviews();
    if (this.panel?.type === 'results') this.paintRoute();
    this.syncLayout();
    this.refreshGame();
    this.refreshAgent();
    if (this.blocking) {
      const target = this.root.querySelector('[data-focus]') || this.root.querySelector('.sheet button, .inspection button');
      target?.focus({ preventScroll: true });
    }
  }

  titleMarkup() {
    return `<main class="title-view"><div class="title-art-label">${icon('eye')} Ember Foundry · facility preview</div><section class="title-copy" aria-labelledby="title-heading"><canvas data-logo class="wordmark" aria-hidden="true"></canvas><h1 class="sr-only">Ghostline</h1><h2 id="title-heading">The heist is real.<br><span>The runner is AI.</span></h2><p class="title-description">Steal the data. Dodge security. Get out.<br>Watch a trained neural network play by the same rules you do, then take the mission yourself.</p><div class="title-actions">${button('watch', 'Watch the AI', 'robot', 'primary ai')}${button('play', 'Play yourself', 'hand', 'human')}</div><p class="start-note">A selected 29-second heist. AI downloads when you choose Watch (5.8 MB).</p><nav class="title-links" aria-label="Explore Ghostline">${button('sectors', 'Browse sectors', 'grid', 'quiet')}${button('research', 'How the AI works', 'eye', 'quiet')}${button('settings', 'Settings', 'gear', 'quiet')}</nav></section><footer class="title-footer"><span>By A. Aswanth Raj</span><div><a href="${REPO}" target="_blank" rel="noopener">Source & evidence ${icon('link')}</a><a href="LICENSE.txt" target="_blank" rel="noopener">MIT license</a></div></footer></main>`;
  }

  gameMarkup() {
    const scene = this.game;
    const watching = scene.session.controller === 'agent';
    return `<main class="mission-view" aria-label="Active mission"><header class="mission-header"><div class="mission-name">${button('menu', 'Menu', 'back', 'compact quiet')}<div><strong>${escape(name(scene.map))}</strong><span>Level ${scene.map.tier} · ${TIERS[scene.map.tier].name}</span></div></div><div class="mission-goal"><span id="goal">Link the data quota</span><strong id="quota-count" class="data-tone"></strong></div><div class="mission-resources"><span class="resource" title="Integrity remaining"><span>Integrity</span><strong id="integrity"></strong></span><span class="resource"><span>Trace</span><strong id="trace"></strong></span><span class="resource"><span>Time left</span><strong id="clock"></strong></span></div></header><div class="mission-caption"><span id="controller" class="controller">${watching ? 'AI playing' : 'You are playing'}</span><p id="cue" aria-hidden="true"></p></div><div class="mission-tools">${button('sound', this.app.store.settings.sound ? 'Mute' : 'Sound on', this.app.store.settings.sound ? 'sound' : 'mute', 'compact quiet', 'id="sound-button"')}${button('pause', 'Pause', 'pause', 'compact quiet')}${button('fullscreen', 'Fullscreen', 'grid', 'compact quiet fullscreen-button')}</div><aside class="play-hint" id="play-hint" hidden><span id="hint-text"></span>${button('dismiss-hints', 'Hide hints', 'close', 'compact quiet')}</aside><nav class="mission-controls" aria-label="Mission controls"><div class="watch-navigation" ${watching ? '' : 'hidden'}>${button('prev', 'Previous sector', 'back', 'icon-button', 'aria-label="Previous sector"')}${button('sectors', 'Sectors', 'grid', 'quiet')}${button('next', 'Next sector', 'next', 'icon-button', 'aria-label="Next sector"')}${button('speed', `${scene.session.speed}× speed`, null, 'quiet', 'id="speed-button"')}</div><div class="mission-secondary">${button('inspect', 'Inspect AI', 'eye', 'quiet', `aria-expanded="${this.inspection}" aria-controls="ai-inspection"`)}${button('help', 'Controls', 'hand', 'quiet')}</div>${button('take', watching ? 'Take control' : 'Let AI play', watching ? 'hand' : 'robot', `primary ${watching ? 'human' : 'ai'}`, 'id="take-button"')}</nav><div class="touch-controls" aria-label="Touch controls"><div class="movement-stick" data-touch="stick" role="group" aria-label="Movement stick"><span class="stick-cross"></span><span class="stick-knob"></span><span class="stick-label">Move</span></div><div class="touch-actions"><button type="button" class="touch-action dash-action" data-touch="dash" aria-label="Hold to dash">${icon('dash')}<span>Dash</span><small id="dash-charge"></small></button><button type="button" class="touch-action pulse-action" data-touch="pulse" aria-label="Hold to use disruption pulse">${icon('pulse')}<span>Pulse</span><small id="pulse-charge"></small></button></div></div></main>`;
  }

  open(type, params = {}) {
    this.returnFocus = document.activeElement?.dataset?.action || null;
    this.returnPanel = this.panel?.type === 'pause' && (type === 'settings' || type === 'help') ? this.panel : null;
    this.inspection = false;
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
    else this.root.querySelector('[data-action="watch"]')?.focus({ preventScroll: true });
  }

  offerBriefing(takeover = false) {
    if (!this.app.store.guidanceSeen) this.open('briefing', { takeover });
    else this.focusGame();
  }

  focusGame() { if (this.game && !this.blocking) this.app.screen.canvas.focus({ preventScroll: true }); }
  clearRoute() { if (location.hash) history.replaceState(null, '', `${location.pathname}${location.search}`); }
  route() { if (location.hash === '#research') this.open('research'); else if (this.panel?.type === 'research') this.close(); }

  panelMarkup() {
    const { type, params } = this.panel;
    const large = ['sectors', 'research', 'results'].includes(type);
    const contents = type === 'sectors' ? this.sectorMarkup() : type === 'research' ? this.researchMarkup() : type === 'settings' ? this.settingsMarkup() : type === 'results' ? this.resultsMarkup() : type === 'loading' ? this.loadingMarkup() : type === 'briefing' || type === 'help' ? this.briefingMarkup(params, type === 'help') : this.pauseMarkup();
    const headings = { sectors: 'Choose your facility', research: 'How the AI works', settings: 'Settings', results: this.game?.debrief?.success ? 'Mission complete' : 'Mission ended', loading: 'Preparing the AI', briefing: params.takeover ? 'You have the controls' : 'Your mission briefing', help: 'How to play', pause: 'Mission paused' };
    return `<div class="panel-backdrop"><section class="sheet ${large ? 'sheet-wide' : ''} ${type === 'sectors' || type === 'research' ? 'browse-sheet' : ''}" role="dialog" aria-modal="true" aria-labelledby="panel-title"><header class="sheet-header"><h2 id="panel-title">${headings[type]}</h2>${type === 'loading' ? '' : button('close-panel', 'Close', 'close', 'icon-button', 'aria-label="Close panel"')}</header><div class="sheet-content">${contents}</div></section></div>`;
  }

  sectorMarkup() {
    return `<p class="lead">Six facilities. Six kinds of trouble. Watch the agent or take a mission yourself.</p><div class="sector-grid">${MAPS.map((map) => `<article class="sector" style="--sector-color:${THEMES[map.theme].accent}"><canvas data-preview="${map.id}" width="320" height="180" aria-label="${escape(name(map))} facility preview"></canvas><div class="sector-description"><span class="sector-level">Level ${map.tier} · ${TIERS[map.tier].name}</span><h3>${name(map)}</h3><p>${escape(sentence(map.brief))}</p><div class="sector-actions">${button(`watch:${map.id}`, 'Watch', 'robot', 'ai')}${button(`play:${map.id}`, 'Play', 'hand', 'human')}</div></div></article>`).join('')}</div><section class="random-facility"><div><h3>Random facility</h3><p>A fresh training-range seed. The AI can fail here.</p></div><label>Security level<select id="random-level">${MAPS.map((map) => `<option value="${map.tier}">${map.tier} · ${TIERS[map.tier].name}</option>`).join('')}</select></label><div class="random-actions">${button('random-watch', 'Watch', 'robot', 'ai')}${button('random-play', 'Play', 'hand', 'human')}</div></section>`;
  }

  briefingMarkup(params, help) {
    const touch = this.app.input.touchMode;
    return `<p class="lead">Steal ${this.game?.session.sim.level.quota || 'the required'} data, then reach the green extraction relay. The mission clock is paused.</p><ol class="briefing-steps"><li><strong>Move</strong><span>${touch ? 'Use the visible stick on the left.' : 'Use WASD or the arrow keys.'} You have three integrity points.</span></li><li><strong class="data-tone">Link the data</strong><span>Enter an amber terminal ring. The download starts automatically; stay inside until it finishes.</span></li><li><strong>Stay out of sight</strong><span>Security raises your trace. Leave vision cones and move behind walls to recover.</span></li><li><strong>Dash and disrupt</strong><span>${touch ? 'Hold Dash' : 'Hold Shift'} to move faster, but make noise. ${touch ? 'Use Pulse' : 'Press Space'} to disrupt nearby electronics when you have charges.</span></li><li><strong class="success-tone">Extract</strong><span>When the data quota is met, the green relay opens. Reach it before time or integrity runs out.</span></li></ol><p class="muted">${params.takeover ? 'You are continuing the same mission. This run will be labeled Human + AI.' : 'Context hints stay visible during your first run. You can hide them at any time.'}</p><div class="panel-actions">${button('start-play', help ? 'Resume mission' : 'Ready — let’s play', 'play', 'primary human', 'data-focus')}${!help ? button('start-play', 'Skip briefing', null, 'quiet') : ''}</div>`;
  }

  loadingMarkup() {
    return `<p class="lead">The trained policy runs on your device. Downloading its unchanged 5.8 MB weights.</p><div class="loading-track"><progress id="policy-progress" max="1" value="0" aria-label="AI policy download"></progress><span id="policy-progress-label">Starting download…</span></div><p id="policy-state" role="status">Preparing the neural network.</p><p class="muted" id="policy-error" hidden>The AI could not start. You can retry or play this facility yourself.</p><div class="panel-actions">${button('retry', 'Retry download', 'next', 'primary ai', 'id="retry-button" hidden')}${button('cancel-loading', this.panel.params.takeover ? 'Keep playing' : 'Play instead', 'hand', 'human', 'data-focus')}${button('menu', 'Back to menu', 'back', 'quiet')}</div>`;
  }

  pauseMarkup() {
    return `<p class="lead">Take a breath. Simulation time is stopped.</p><div class="pause-actions">${button('resume', 'Resume mission', 'play', 'primary human', 'data-focus')}${button('help', 'Controls & objective', 'hand')}${button('settings', 'Settings', 'gear')}${button('restart', 'Restart this mission', 'next')}${button('sectors', 'Choose another sector', 'grid')}${button('menu', 'Return to title', 'back', 'quiet')}</div>`;
  }

  settingsMarkup() {
    const s = this.app.store.settings;
    const toggle = (key, label, detail) => `<label class="setting-row"><span><strong>${label}</strong><small>${detail}</small></span><input type="checkbox" data-setting="${key}" ${s[key] ? 'checked' : ''}></label>`;
    return `<div class="settings-list">${toggle('sound', 'Sound', 'Music and effects begin only after you interact.')}<label class="setting-row"><span>Effects volume</span><input type="range" min="0" max="1" step="0.1" value="${s.sfx}" data-setting="sfx" aria-label="Effects volume"></label><label class="setting-row"><span>Music volume</span><input type="range" min="0" max="1" step="0.1" value="${s.music}" data-setting="music" aria-label="Music volume"></label>${toggle('reducedMotion', 'Reduced motion', 'Remove screen shake and animated accents.')}${toggle('shake', 'Screen shake', 'Small impact effects during a mission.')}${toggle('crt', 'CRT scanlines', 'Optional retro display texture.')}${toggle('vision', 'AI vision overlay', 'Show the policy’s observation while Inspect AI is open.')}</div><div class="panel-actions">${button('close-panel', 'Done', 'back', 'primary human')}</div>`;
  }

  researchMarkup() {
    return `<div class="research-intro"><p class="lead">One stealth game. The same rules and information for you and the neural policy.</p><p>The released runner chooses among 36 movement, dash, and pulse combinations ten times a second. Its local map, sensor rays, terminal information, and tracked security observations represent information available to a human player.</p></div><div class="research-columns"><section><h3>What the network does</h3><p>A convolution reads the local map. Attention pools observed targets and threats. A recurrent layer with 384 memory units carries information between decisions.</p><p>Inspect AI shows these observations and measured network outputs during a run. Action probabilities and value estimates are model outputs, rather than a transcript of its reasoning.</p><h3>How it learned</h3><p>Behavior cloning from a player-equivalent scripted teacher, four Dataset Aggregation recovery rounds, and a final consolidation stage. The released policy does not claim improvement from reinforcement learning: a Proximal Policy Optimization pilot performed worse and was rejected.</p></section><section><h3>What was measured</h3><p>3,000 held-out missions: 500 at each security level. The six showcase facilities are selected validation examples.</p><div class="table-scroll"><table><caption>Successful escapes and Wilson 95% intervals</caption><thead><tr><th scope="col">Level</th><th scope="col">Escapes</th><th scope="col">95% interval</th></tr></thead><tbody>${MAPS.map((map, i) => `<tr><th scope="row">${map.tier} · ${TIERS[map.tier].name}</th><td>${RATES[i].toFixed(1)}%</td><td>${INTERVALS[i]}%</td></tr>`).join('')}</tbody></table></div></section></div><section class="research-limits"><h3>What the result does not establish</h3><p>The policy often extracts with high trace. Its routes are not proven optimal, there is no matched human study supporting a superhuman claim, and the archived training artifacts do not support complete reproduction from scratch.</p></section><div class="evidence-links"><a href="${REPO}/blob/main/models/model-card.md" target="_blank" rel="noopener">Model card ${icon('link')}</a><a href="${REPO}/blob/main/benchmarks/neural/champion-final-8m-500.json" target="_blank" rel="noopener">Evaluation report ${icon('link')}</a><a href="${REPO}/blob/main/wiki/training.md" target="_blank" rel="noopener">Training & limitations ${icon('link')}</a></div><div class="panel-actions">${button('watch', 'Watch the AI', 'robot', 'primary ai')}</div>`;
  }

  resultsMarkup() {
    const result = this.game.debrief;
    const comparison = humanComparison(result, this.game.map);
    const who = result.controller === 'agent' ? 'AI run' : result.controller === 'hybrid' ? 'Human + AI run' : 'Your run';
    const compare = comparison ? `<p class="comparison">${Math.abs(comparison.delta) < 0.05 ? `Your time matched the AI reference to a tenth of a second` : comparison.delta < 0 ? `You finished ${(-comparison.delta).toFixed(1)} seconds faster` : `The AI reference was ${comparison.delta.toFixed(1)} seconds faster`}. Same level and seed; selected AI reference: ${comparison.referenceSeconds.toFixed(1)} seconds.</p>` : result.controller === 'hybrid' ? '<p class="comparison">Control changed during this mission. Mixed runs are excluded from human/AI comparisons and personal bests.</p>' : result.controller === 'agent' ? '<p class="comparison">Now try this exact facility from the beginning. The rules and information stay the same.</p>' : this.game.map.record ? '<p class="comparison">Complete this mission from the beginning to compare it with its AI reference.</p>' : '<p class="comparison">This generated facility has no recorded AI reference. You can watch the policy try the same mission.</p>';
    return `<p class="result-identity">${who} · ${escape(name(this.game.map))} · Level ${result.tier} · Seed ${result.seed}</p><p class="lead ${result.success ? 'success-tone' : 'danger-tone'}">${result.success ? 'Data secured. Runner extracted.' : result.failReason === 'contract_expired' ? 'The mission clock ran out.' : 'The runner lost its integrity.'}</p><div class="result-layout"><div><dl class="result-stats"><div><dt>Mission time</dt><dd>${result.durationSeconds.toFixed(1)}<span> s</span></dd></div><div><dt>Data collected</dt><dd class="data-tone">${result.data} / ${result.quota}</dd></div><div><dt>Detections</dt><dd>${result.detections}</dd></div><div><dt>Damage</dt><dd>${result.damage}</dd></div></dl><details><summary>More mission details</summary><dl class="detail-stats"><div><dt>Maximum trace</dt><dd>${Math.round(result.maxTrace)}%</dd></div><div><dt>Pulses used</dt><dd>${result.pulseUses}</dd></div><div><dt>Score</dt><dd>${result.score}</dd></div></dl><p>Success measures extraction. A successful mission can still be noisy.</p></details></div><figure class="route-figure"><canvas id="route-map" width="360" height="230" aria-label="Runner route with data, detection and pulse events"></canvas><figcaption>Route through the facility. Amber: data. Red: detection or damage. Purple: pulse.</figcaption></figure></div>${compare}<div class="panel-actions">${result.controller === 'agent' ? button('try-mission', 'Try this mission', 'hand', 'primary human', 'data-focus') : button('restart', 'Try again', 'next', 'primary human', 'data-focus')}${button('watch-current', 'Watch AI', 'robot', 'ai')}${button('sectors', 'Other facilities', 'grid', 'quiet')}${button('share', 'Share mission', 'link', 'quiet')}</div>`;
  }

  inspectionMarkup() {
    return `<aside class="inspection" id="ai-inspection" role="${this.phone ? 'dialog' : 'complementary'}" ${this.phone ? 'aria-modal="true"' : ''} aria-labelledby="inspection-title"><header><h2 id="inspection-title">Inspect AI</h2>${button('inspect', 'Close inspection', 'close', 'icon-button', 'aria-label="Close inspection" data-focus')}</header><p>The policy’s actual observation and network outputs.</p><figure><canvas id="observation-map" width="225" height="225" aria-label="15 by 15 local observation: runner, walls, terminals, extraction and danger"></canvas><figcaption>Local map · amber data · green extraction · red danger</figcaption></figure><h3>Current action</h3><p id="network-action">Waiting for an AI decision.</p><p class="muted" id="network-latency"></p><details><summary>Action probabilities & memory</summary><div class="probability-bars" id="probabilities"></div><p id="network-value"></p><canvas id="network-memory" width="192" height="128" aria-label="384 recurrent memory values"></canvas><p class="muted">Color shows the sign and strength of each memory value. These values are not a readable explanation.</p></details><label class="inspection-toggle"><input type="checkbox" data-setting="vision" ${this.app.store.settings.vision ? 'checked' : ''}>Overlay this observation on the facility</label>${button('research', 'Read the research', 'link', 'quiet')}</aside>`;
  }

  act(action, control) {
    const app = this.app;
    const scene = this.game;
    if (action === 'watch') app.launch(MAPS.find((map) => map.id === SHOWCASE_ID), 'watch');
    else if (action === 'play') app.launch(MAPS.find((map) => map.id === SHOWCASE_ID), 'play');
    else if (action.startsWith('watch:') || action.startsWith('play:')) { const [mode, id] = action.split(':'); app.launch(MAPS.find((map) => map.id === id), mode); }
    else if (action === 'random-watch' || action === 'random-play') app.launch(randomMap(Number(document.getElementById('random-level').value)), action.endsWith('watch') ? 'watch' : 'play');
    else if (action === 'sectors' || action === 'settings' || action === 'help') this.open(action);
    else if (action === 'research') { history.pushState(null, '', `${location.pathname}${location.search}#research`); this.open('research'); }
    else if (action === 'close-panel') { if (this.panel.type === 'results') { app.go('title'); } else if (this.panel.type === 'research') { this.clearRoute(); this.close(); } else this.close(); }
    else if (action === 'menu') { this.clearRoute(); app.go('title'); }
    else if (action === 'pause') scene.pause();
    else if (action === 'resume') scene.resume();
    else if (action === 'start-play') { app.audio.unlock(); app.store.rememberGuidance(); scene.paused = false; this.returnPanel = null; this.close(); }
    else if (action === 'take') { app.audio.unlock(); scene.toggleController(); }
    else if (action === 'try-mission') app.launch(scene.map, 'play');
    else if (action === 'watch-current') app.launch(scene.map, 'watch');
    else if (action === 'restart') scene.restart();
    else if (action === 'prev' || action === 'next') scene.switchMap(action === 'prev' ? -1 : 1);
    else if (action === 'speed') scene.cycleSpeed();
    else if (action === 'inspect') this.toggleInspection();
    else if (action === 'sound') this.toggleSound();
    else if (action === 'fullscreen') this.fullscreen();
    else if (action === 'retry') {
      if (scene.session.controller === 'agent' && scene.session.sim.elapsedTicks > 0) app.launch(scene.map, 'watch');
      else app.loadPolicy(this.panel.params.takeover);
    }
    else if (action === 'cancel-loading') app.cancelLoading();
    else if (action === 'dismiss-hints') { this.hintsHidden = true; this.refreshGame(); this.focusGame(); }
    else if (action === 'share') this.share();
  }

  setting(control) {
    if (!control.dataset.setting) return;
    const value = control.type === 'checkbox' ? control.checked : Number(control.value);
    this.app.store.set(control.dataset.setting, value);
    this.app.applySettings();
    if (control.dataset.setting === 'sound' && value) this.app.audio.unlock();
  }

  toggleSound() {
    this.app.audio.unlock(); this.app.store.set('sound', !this.app.store.settings.sound); this.app.applySettings();
    const element = document.getElementById('sound-button');
    const label = this.app.store.settings.sound ? 'Mute' : 'Sound on';
    if (element) { element.innerHTML = `${icon(this.app.store.settings.sound ? 'sound' : 'mute')}<span>${label}</span>`; element.setAttribute('aria-label', label); }
    this.focusGame();
  }

  toggleInspection() {
    this.clearTouch();
    this.app.input.clear();
    this.inspection = !this.inspection;
    if (this.inspection && this.phone) this.game.session.paused = true;
    this.render();
    if (!this.inspection) this.focusGame();
  }

  keyboard(event) {
    if (event.key === 'Escape' && this.blocking) {
      event.preventDefault();
      if (this.inspection) this.toggleInspection();
      else if (this.panel.type === 'loading') this.app.cancelLoading();
      else if (this.panel.type === 'results') this.app.go('title');
      else this.act('close-panel');
    }
    if (event.key !== 'Tab' || !this.blocking) return;
    const container = this.inspection && this.phone ? this.root.querySelector('.inspection') : this.root.querySelector('.sheet');
    const controls = [...container.querySelectorAll('button:not(:disabled):not([hidden]), a[href], input, select, summary')].filter((element) => element.getClientRects().length);
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && (document.activeElement === first || !container.contains(document.activeElement))) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && (document.activeElement === last || !container.contains(document.activeElement))) { event.preventDefault(); first?.focus(); }
  }

  refreshAgent() {
    if (this.panel?.type !== 'loading') return;
    const agent = this.app.agent;
    const failed = agent.state === 'failed';
    const progress = document.getElementById('policy-progress');
    if (progress) progress.value = agent.progress;
    this.text('policy-progress-label', `${Math.round(agent.progress * 100)}% downloaded`);
    this.text('policy-state', failed ? 'AI unavailable. Human play is ready.' : agent.progress >= 1 ? 'Download complete. Starting the policy…' : 'Downloading the AI policy…');
    const retry = document.getElementById('retry-button');
    if (retry) retry.hidden = !failed;
    if (retry && this.game.session.sim.elapsedTicks > 0 && this.game.session.controller === 'agent') { retry.querySelector('span').textContent = 'Restart AI run'; retry.setAttribute('aria-label', 'Restart AI run'); }
    const error = document.getElementById('policy-error');
    if (error) { error.hidden = !failed; if (failed) error.textContent = `${agent.error} You can retry or play this facility yourself.`; }
  }

  text(id, value) { const element = document.getElementById(id); if (element && element.textContent !== String(value)) element.textContent = value; }

  refreshGame() {
    const scene = this.game;
    if (!scene) return;
    const session = scene.session;
    const sim = session.sim;
    const watching = session.controller === 'agent';
    this.text('goal', sim.quotaMet ? 'Extraction is open' : 'Steal the data quota');
    this.text('quota-count', missionGoal(sim));
    this.text('integrity', `${sim.integrity} / 3`);
    this.text('trace', `${Math.round(sim.trace)}%`);
    this.text('clock', clock(sim.remainingSeconds));
    this.text('controller', watching ? 'AI playing' : session.runMode === 'hybrid' ? 'You · mixed run' : 'You are playing');
    const badge = document.getElementById('controller');
    if (badge) badge.dataset.mode = watching ? 'agent' : 'human';
    this.text('cue', scene.cues.current.text);
    this.text('speed-button', `${session.speed}× speed`);
    document.getElementById('speed-button')?.setAttribute('aria-label', `${session.speed}× speed`);
    this.text('dash-charge', `${Math.round(sim.dashEnergy)}%`);
    this.text('pulse-charge', `${sim.pulseCharges} left`);
    this.text('equipment', `Dash ${Math.round(sim.dashEnergy)}% · Pulse ${sim.pulseCharges}`);
    const equipment = document.getElementById('equipment');
    if (equipment) equipment.hidden = watching;
    const pulse = this.root.querySelector('[data-touch="pulse"]');
    if (pulse) pulse.disabled = sim.pulseCharges <= 0;
    const hint = document.getElementById('play-hint');
    if (hint) { hint.hidden = watching || Boolean(this.hintsHidden) || Boolean(scene.debrief) || this.blocking; this.text('hint-text', playHint(sim)); }
    if (this.inspection) this.paintInspection();
    this.paintFacilityMap();
  }

  update(dt) {
    this.elapsed += dt;
    if (this.elapsed < 0.1) return;
    this.elapsed = 0;
    this.refreshGame();
    document.body.classList.toggle('touch-input', this.app.input.touchMode);
  }

  syncLayout() {
    const blocked = this.blocking;
    this.root.querySelector('main')?.toggleAttribute('inert', blocked);
    this.app.screen.canvas.inert = blocked || !this.game;
    if (this.inspection && this.phone && this.game) this.game.session.paused = true;
    if (this.inspection) {
      const panel = this.root.querySelector('.inspection');
      panel?.setAttribute('role', this.phone ? 'dialog' : 'complementary');
      if (this.phone) panel?.setAttribute('aria-modal', 'true'); else panel?.removeAttribute('aria-modal');
    }
  }

  viewInsets() {
    const factor = this.app.screen.dpr / this.app.screen.scale;
    if (!this.game) return { left: this.phone ? 0 : this.app.screen.width * 0.42, right: 0, top: this.phone ? this.app.screen.height * 0.36 : 0, bottom: 0 };
    const header = this.root.querySelector('.mission-header');
    const controls = this.root.querySelector('.mission-controls');
    const touches = this.app.input.touchMode && this.game.session.controller === 'human';
    const landscape = window.innerHeight < 500 && window.innerWidth > window.innerHeight;
    return { left: 0, right: this.inspection && !this.phone ? 350 * factor : 0, top: ((header?.offsetHeight || 74) + (landscape ? 44 : 58)) * factor, bottom: ((controls?.offsetHeight || 72) + (touches ? landscape ? 100 : 130 : 0)) * factor };
  }

  clearTouch() {
    this.touch = { move: 0, dash: false, pulse: false };
    this.stickPointer = null;
    this.actionPointers = new Map();
    const knob = this.root.querySelector('.stick-knob');
    if (knob) knob.style.transform = 'translate(0,0)';
    this.root.querySelectorAll('[data-touch]').forEach((element) => element.classList.remove('pressed'));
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
      const distance = Math.hypot(dx, dy);
      const scale = distance ? Math.min(1, 32 / distance) : 0;
      this.touch.move = phase === 'up' ? 0 : moveFromVector(dx, dy, 12);
      target.querySelector('.stick-knob').style.transform = phase === 'up' ? 'translate(0,0)' : `translate(${dx * scale}px,${dy * scale}px)`;
      if (phase === 'up') this.stickPointer = null;
    }
    if (phase === 'up') { this.actionPointers.delete(event.pointerId); target.classList.remove('pressed'); }
    this.touch.dash = [...this.actionPointers.values()].includes('dash');
    this.touch.pulse = [...this.actionPointers.values()].includes('pulse');
  }

  logo(canvas) {
    const size = logoSize(7);
    canvas.width = size.width + 4;
    canvas.height = size.height + 4;
    drawLogo(canvas.getContext('2d'), 2, 2, 7, 1.1, { glitch: false, reducedMotion: true });
  }

  paintPreviews() {
    this.root.querySelectorAll('[data-preview]').forEach((canvas) => {
      const map = MAPS.find((m) => m.id === canvas.dataset.preview);
      let preview = this.previews.get(map.id);
      if (!preview) {
        preview = document.createElement('canvas'); preview.width = 320; preview.height = 180;
        const world = new WorldRenderer(); world.reducedMotion = true;
        world.setSim(new Simulation(map.seed, map.tier), THEMES[map.theme]);
        world.update(0, 320, 180); world.draw(preview.getContext('2d'), 320, 180);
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
    const cell = Math.min((canvas.width - 20) / sim.width, (canvas.height - 20) / sim.height);
    const ox = (canvas.width - sim.width * cell) / 2;
    const oy = (canvas.height - sim.height * cell) / 2;
    ctx.fillStyle = '#080b18'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < sim.height; y++) for (let x = 0; x < sim.width; x++) { ctx.fillStyle = sim.level.grid.cells[y * sim.width + x] === 1 ? '#3b405e' : '#141c2b'; ctx.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell)); }
    const point = (p) => [ox + p[0] / 32 * cell, oy + p[1] / 32 * cell];
    ctx.strokeStyle = '#6fe5ff'; ctx.lineWidth = 2; ctx.beginPath();
    session.path.forEach((p, i) => { const [x, y] = point(p); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
    for (const marker of session.markers) { const [x, y] = point([marker.x, marker.y]); ctx.fillStyle = marker.kind === 'hack_complete' ? '#ffc23d' : marker.kind === 'pulse' ? '#c795ff' : '#ff6e83'; ctx.fillRect(Math.round(x) - 2, Math.round(y) - 2, 5, 5); }
  }

  paintFacilityMap() {
    const canvas = document.getElementById('facility-map');
    if (!canvas) return;
    const sim = this.game.session.sim;
    const ctx = canvas.getContext('2d');
    const cell = Math.min((canvas.width - 8) / sim.width, (canvas.height - 8) / sim.height);
    const ox = (canvas.width - sim.width * cell) / 2;
    const oy = (canvas.height - sim.height * cell) / 2;
    ctx.fillStyle = '#080914'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (let y = 0; y < sim.height; y++) for (let x = 0; x < sim.width; x++) {
      const i = y * sim.width + x;
      ctx.fillStyle = sim.level.grid.cells[i] === 1 ? '#424a70' : sim.explored[i] ? '#202d43' : '#111427';
      ctx.fillRect(ox + x * cell, oy + y * cell, Math.ceil(cell), Math.ceil(cell));
    }
    const dot = (position, color, size) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(ox + position[0] / 32 * cell - size / 2), Math.round(oy + position[1] / 32 * cell - size / 2), size, size);
    };
    for (const terminal of sim.level.terminals) if (!terminal.completed) dot(terminal.position, '#ffd16a', 3);
    dot(sim.level.extraction, sim.quotaMet ? '#7dffaa' : '#4c7668', 4);
    dot(sim.player, '#6fe5ff', 4);
  }

  paintInspection() {
    const session = this.game.session;
    const obs = session.lastObservation;
    const canvas = document.getElementById('observation-map');
    if (!obs || !canvas) return;
    const ctx = canvas.getContext('2d'); const plane = 225;
    for (let i = 0; i < 225; i++) { let color = obs.local_grid[plane + i] ? '#090d18' : '#3b4867'; if (obs.local_grid[4 * plane + i]) color = '#ffc23d'; if (obs.local_grid[5 * plane + i]) color = '#3dff8f'; if (obs.local_grid[6 * plane + i]) color = '#ff5c75'; if (i === 112) color = '#6fe5ff'; ctx.fillStyle = color; ctx.fillRect((i % 15) * 15, Math.floor(i / 15) * 15, 14, 14); }
    const brain = session.brain;
    if (!brain) return;
    const decoded = decodeAction(brain.action);
    const directions = ['Stay', 'North', 'Northeast', 'East', 'Southeast', 'South', 'Southwest', 'West', 'Northwest'];
    this.text('network-action', `${directions[decoded.move]}${decoded.dash ? ' · dash' : ''}${decoded.pulse ? ' · pulse' : ''}`);
    this.text('network-latency', `Last inference: ${brain.ms.toFixed(1)} ms · ${session.decisions} decisions`);
    this.text('network-value', `Value estimate: ${brain.value.toFixed(2)} (expected return, not a success percentage)`);
    const memory = document.getElementById('network-memory').getContext('2d');
    brain.hidden.forEach((value, i) => { memory.fillStyle = value < 0 ? `rgba(255,95,210,${Math.min(1, Math.abs(value) + 0.15)})` : `rgba(111,229,255,${Math.min(1, Math.abs(value) + 0.15)})`; memory.clearRect(i % 24 * 8, Math.floor(i / 24) * 8, 8, 8); memory.fillRect(i % 24 * 8, Math.floor(i / 24) * 8, 7, 7); });
    const bars = document.getElementById('probabilities');
    if (!bars.children.length) bars.innerHTML = directions.map((d) => `<label>${d}<progress max="1" value="0"></progress><span></span></label>`).join('');
    const probabilities = new Array(9).fill(0);
    brain.probabilities.forEach((value, i) => { probabilities[i % 9] += value; });
    [...bars.children].forEach((row, i) => { row.querySelector('progress').value = probabilities[i]; row.querySelector('span').textContent = `${Math.round(probabilities[i] * 100)}%`; });
  }

  async fullscreen() { try { if (document.fullscreenElement) await document.exitFullscreen(); else if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen(); else this.toast('Fullscreen is unavailable. The game remains playable.'); } catch { this.toast('Fullscreen is unavailable. The game remains playable.'); } }

  toast(text) { const element = document.getElementById('toast'); if (element) { element.textContent = text; element.hidden = false; clearTimeout(this.toastTimer); this.toastTimer = setTimeout(() => { element.hidden = true; }, 4000); } }

  async share() {
    const map = this.game.map;
    const url = new URL(SITE);
    if (map.id === 'random') { url.searchParams.set('level', map.tier); url.searchParams.set('seed', map.seed); } else url.searchParams.set('map', map.id);
    url.searchParams.set('mode', 'play');
    try { if (navigator.share) await navigator.share({ title: 'Ghostline', text: `Try ${name(map)} in Ghostline. Steal the data and extract.`, url: url.href }); else { await navigator.clipboard.writeText(url.href); this.toast('Mission link copied.'); } } catch (error) { if (error.name !== 'AbortError') this.toast(`Copy this mission link: ${url.href}`); }
  }
}
