// Colour system: one UI palette for menus and HUD, and one theme per sector.
// Themes are presentation only; they never touch the rules.

export const UI = Object.freeze({
  void: '#07070d',
  ink: '#0c0c18',
  panel: '#12122a',
  panelHi: '#1c1c3c',
  line: '#2e2e5a',
  lineHi: '#4a4a86',
  text: '#f4f4fb',
  dim: '#a2a2c8',
  faint: '#5e5e8e',
  cyan: '#29e0ff',
  blue: '#3d7bff',
  green: '#3dff8f',
  amber: '#ffc23d',
  orange: '#ff8a2a',
  red: '#ff3b5c',
  pink: '#ff5fd2',
  purple: '#b06aff',
  white: '#ffffff',
  black: '#000000',
  shadow: '#05050a',
});

export const GRADE_COLORS = ['#ffc23d', '#ff8a2a', '#ff2d55'];
export const GRADE_NAMES = ['STANDARD', 'INTERCEPTOR', 'ELITE'];

const PROP_BASE = {
  metal: '#8a93b8', metalDark: '#4e5680', metalHi: '#c8d0f0', wood: '#8d5b3b', woodDark: '#5b3825',
  woodHi: '#b67c52', fabric: '#3e5cab', fabricDark: '#293f7b', fabricHi: '#5a7ad0', screen: '#0a1a2a',
  glow: '#6fe5ff', plant: '#44b866', plantDark: '#23733c', plantHi: '#8aff9a', pot: '#b0683e',
  accent: '#ff5fd2', paper: '#ecebf6',
};

function theme(definition) {
  return Object.freeze({ ...definition, prop: { ...PROP_BASE, ...(definition.prop || {}) } });
}

export const THEMES = {
  skyline: theme({
    id: 'skyline',
    name: 'SKYLINE OFFICES',
    tagline: 'NIGHT SHIFT ON THE 88TH FLOOR',
    void: '#05060f',
    wall: {
      top: '#2f3a6e', topHi: '#5a6cc0', topLo: '#1c2450', face: '#222a5a', faceHi: '#3c4c96', faceLo: '#161c42',
      base: '#0a0d22', trim: '#7ab4ff', trim2: '#ff8adf', lamp: '#ffc070',
    },
    door: { frame: '#8e9ad0', light: '#7ab4ff' },
    capGlow: false,
    reflect: 'rgba(122,180,255,0.10)',
    ambient: '#7480c4',
    runnerLight: '#8ac8ff',
    floorWash: { color: '#3040a0', alpha: 0.12 },
    prop: { glow: '#7ad8ff', accent: '#ff7ad8' },
    particles: 'dust',
    accent: '#7ab4ff',
    music: { root: 45, tempo: 100, mode: 'minor' },
  }),
  neon: theme({
    id: 'neon',
    name: 'NEON ARCADE',
    tagline: 'A MALL THAT NEVER SLEEPS',
    void: '#08020f',
    wall: {
      top: '#3a1a66', topHi: '#8040d8', topLo: '#240f44', face: '#2a1150', faceHi: '#52249a', faceLo: '#1a0934',
      base: '#0c0418', trim: '#ff4fd8', trim2: '#29e0ff',
    },
    door: { frame: '#c07bff', light: '#29e0ff' },
    capGlow: true,
    reflect: 'rgba(255,79,216,0.14)',
    ambient: '#8a6ac8',
    runnerLight: '#ff9ae8',
    floorWash: { color: '#b030ff', alpha: 0.12 },
    prop: {
      metal: '#9a84d4', metalDark: '#56448a', metalHi: '#dccaff', fabric: '#c23aa8', fabricDark: '#7e2270',
      fabricHi: '#ff6ad8', glow: '#29e0ff', accent: '#ffe23d', screen: '#12062a',
    },
    particles: 'neon',
    accent: '#ff4fd8',
    music: { root: 48, tempo: 112, mode: 'dorian' },
  }),
  greenhouse: theme({
    id: 'greenhouse',
    name: 'GREENHOUSE LAB',
    tagline: 'SOMETHING GREW IN THE VENTS',
    void: '#020905',
    wall: {
      top: '#2c5a36', topHi: '#5aa866', topLo: '#1a3a22', face: '#224a2c', faceHi: '#3c7a48', faceLo: '#15301c',
      base: '#0a1a0e', trim: '#b8ff5a', trim2: '#5affd8',
    },
    door: { frame: '#8fc27a', light: '#b8ff5a' },
    capGlow: false,
    reflect: 'rgba(184,255,90,0.09)',
    ambient: '#7aa888',
    runnerLight: '#caff9a',
    floorWash: { color: '#40c060', alpha: 0.12 },
    prop: { glow: '#b8ff5a', accent: '#ffc23d', fabric: '#3a8a5a', fabricDark: '#27603e', fabricHi: '#5ab87a', screen: '#06200e' },
    particles: 'fireflies',
    accent: '#b8ff5a',
    music: { root: 43, tempo: 96, mode: 'phrygian' },
  }),
  cryo: theme({
    id: 'cryo',
    name: 'CRYO VAULT',
    tagline: 'MINUS FORTY AND DROPPING',
    void: '#0a121e',
    wall: {
      top: '#cfe2f4', topHi: '#ffffff', topLo: '#94b2d2', face: '#86a4c8', faceHi: '#b4cfea', faceLo: '#6684aa',
      base: '#34496a', trim: '#aef4ff', trim2: '#ffffff',
    },
    door: { frame: '#eaf6ff', light: '#aef4ff' },
    capGlow: false,
    reflect: 'rgba(174,244,255,0.16)',
    ambient: '#a8c0e8',
    runnerLight: '#d8f8ff',
    floorWash: { color: '#9ac8ff', alpha: 0.5, mode: 'screen' },
    prop: { glow: '#aef4ff', accent: '#ffffff', metal: '#b8cce2', metalHi: '#f2f8ff', fabric: '#3a6a9a', fabricDark: '#2a4a72' },
    particles: 'snow',
    accent: '#aef4ff',
    music: { root: 50, tempo: 92, mode: 'minor' },
  }),
  foundry: theme({
    id: 'foundry',
    name: 'EMBER FOUNDRY',
    tagline: 'THE FURNACES NEVER COOL',
    void: '#0e0503',
    wall: {
      top: '#5c3420', topHi: '#a2603a', topLo: '#3a1e10', face: '#4a2a18', faceHi: '#744428', faceLo: '#2e180c',
      base: '#160a04', trim: '#ffb020', trim2: '#ff5a1a',
    },
    door: { frame: '#d08a4a', light: '#ffb020' },
    capGlow: false,
    reflect: 'rgba(255,150,40,0.12)',
    ambient: '#b88a6c',
    runnerLight: '#ffd8a8',
    floorWash: { color: '#ff7020', alpha: 0.12 },
    prop: { glow: '#ff9a3a', accent: '#ffe23d', metal: '#a08a78', metalDark: '#665548', metalHi: '#dcc6b2', fabric: '#8a3a1e', fabricDark: '#5e2612', screen: '#1e0c04' },
    particles: 'embers',
    accent: '#ff8a2a',
    music: { root: 40, tempo: 116, mode: 'minor' },
  }),
  core: theme({
    id: 'core',
    name: 'GHOSTLINE CORE',
    tagline: 'THE MAINFRAME DREAMS IN GREEN',
    void: '#010604',
    wall: {
      top: '#0e3a2a', topHi: '#22885a', topLo: '#07241a', face: '#0a2e22', faceHi: '#166444', faceLo: '#051c14',
      base: '#020a06', trim: '#3dff8f', trim2: '#29e0ff',
    },
    door: { frame: '#3dff8f', light: '#3dff8f' },
    capGlow: true,
    reflect: 'rgba(61,255,143,0.12)',
    ambient: '#68a494',
    runnerLight: '#9affd0',
    floorWash: { color: '#20ff90', alpha: 0.07 },
    prop: { glow: '#3dff8f', accent: '#29e0ff', metal: '#4a9a78', metalDark: '#1e5a42', metalHi: '#8affc8', screen: '#010e06', fabric: '#1a6a5a', fabricDark: '#0f4a3e' },
    particles: 'glyphs',
    accent: '#3dff8f',
    music: { root: 38, tempo: 124, mode: 'phrygian' },
  }),
};

export const THEME_ORDER = ['skyline', 'neon', 'greenhouse', 'cryo', 'foundry', 'core'];

// Colour helpers -----------------------------------------------------------
export function hexToRgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}

export function mix(a, b, t) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
