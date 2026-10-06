// Per-visitor conveniences in localStorage: settings and personal bests.
// Every access is guarded; the game works identically when storage is denied.

const KEY = 'ghostline.arcade.v1';

const DEFAULTS = {
  settings: { sound: true, sfx: 0.7, music: 0.3, crt: false, shake: true, reducedMotion: false, vision: false, brain: false },
  best: {},
  runs: 0,
  guidanceSeen: false,
};

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return structuredClone(DEFAULTS);
    const parsed = JSON.parse(raw);
    return {
      settings: { ...DEFAULTS.settings, ...(parsed.settings || {}) },
      best: parsed.best && typeof parsed.best === 'object' ? parsed.best : {},
      runs: Number(parsed.runs) || 0,
      guidanceSeen: parsed.guidanceSeen === true,
    };
  } catch (error) {
    return structuredClone(DEFAULTS);
  }
}

export class Store {
  constructor() {
    this.data = read();
    const media = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (media && media.matches && !localStorageHas('reducedMotion')) this.data.settings.reducedMotion = true;
  }

  get settings() {
    return this.data.settings;
  }

  get guidanceSeen() {
    return this.data.guidanceSeen;
  }

  rememberGuidance() {
    this.data.guidanceSeen = true;
    this.save();
  }

  set(key, value) {
    this.data.settings[key] = value;
    this.save();
  }

  best(mapKey) {
    return this.data.best[mapKey] || null;
  }

  // Keeps the fastest successful human run per contract.
  recordHuman(mapKey, result) {
    if (!result.success) return false;
    const previous = this.data.best[mapKey];
    const improved = !previous || result.durationSeconds < previous.seconds;
    if (improved) this.data.best[mapKey] = { seconds: result.durationSeconds, score: result.score };
    this.data.runs += 1;
    this.save();
    return improved;
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.data));
    } catch (error) {
      // Storage can be unavailable in private windows or embeds.
    }
  }
}

function localStorageHas(setting) {
  try {
    const raw = localStorage.getItem(KEY);
    return Boolean(raw && JSON.parse(raw).settings && setting in JSON.parse(raw).settings);
  } catch (error) {
    return false;
  }
}
