// Restrained tactile espionage soundscape synthesised via WebAudio:
// warm low-passed analog bass pulses, crisp telemetry clicks, damped footsteps,
// and resonant EMP drops — zero shrill 8-bit square beeps, zero audio files.

const NOTE = (midi) => 440 * 2 ** ((midi - 69) / 12);

const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

const PROGRESSION = [0, 5, 2, 6];

export class AudioEngine {
  constructor() {
    this.context = null;
    this.enabled = true;
    this.sfxVolume = 0.65;
    this.musicVolume = 0.25;
    this.music = null;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.lastPlayed = new Map();
  }

  unlock() {
    if (this.context) {
      if (this.context.state === 'suspended') this.context.resume();
      return;
    }
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    const ctx = new Context();
    this.context = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.enabled ? 1 : 0;
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -16;
    compressor.ratio.value = 4;
    this.master.connect(compressor).connect(ctx.destination);

    this.sfx = ctx.createGain();
    this.sfx.gain.value = this.sfxVolume * 0.45;
    this.sfx.connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.28;
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 950;
    this.musicBus.connect(this.musicFilter).connect(this.master);

    const length = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    if (this.pendingMusic) this.playMusic(this.pendingMusic);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.master) this.master.gain.setTargetAtTime(enabled ? 1 : 0, this.context.currentTime, 0.03);
  }

  setVolumes(sfx, music) {
    this.sfxVolume = sfx;
    this.musicVolume = music;
    if (this.sfx) this.sfx.gain.setTargetAtTime(sfx * 0.45, this.context.currentTime, 0.05);
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(music * 0.28, this.context.currentTime, 0.05);
  }

  get ready() {
    return Boolean(this.context) && this.context.state === 'running';
  }

  tone({ type = 'sine', freq = 440, to = null, time = 0, duration = 0.12, volume = 0.22, attack = 0.008, cutoff = 2400, bus = null }) {
    const ctx = this.context;
    const start = ctx.currentTime + time;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(24, to), start + duration);
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoff, start);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(filter).connect(gain).connect(bus || this.sfx);
    osc.start(start);
    osc.stop(start + duration + 0.04);
  }

  noiseBurst({ time = 0, duration = 0.08, volume = 0.2, filter = 'bandpass', freq = 1400, to = null, q = 1.6, bus = null }) {
    const ctx = this.context;
    const start = ctx.currentTime + time;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.frequency.setValueAtTime(freq, start);
    if (to) biquad.frequency.exponentialRampToValueAtTime(Math.max(60, to), start + duration);
    biquad.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(Math.max(0.0002, volume), start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(biquad).connect(gain).connect(bus || this.sfx);
    source.start(start, Math.random() * 0.5);
    source.stop(start + duration + 0.04);
  }

  play(name, value = 0) {
    if (!this.ready || !this.enabled) return;
    const now = performance.now();
    const gap = { step: 110, hack_tick: 75, ui_move: 45, dash: 140 }[name] || 35;
    if (now - (this.lastPlayed.get(name) || 0) < gap) return;
    this.lastPlayed.set(name, now);
    const fn = SOUNDS[name];
    if (fn) fn.call(this, value);
  }

  playMusic(theme) {
    if (!this.context) {
      this.pendingMusic = theme;
      return;
    }
    if (this.music && this.music.theme === theme) return;
    this.stopMusic();
    this.music = { theme, step: 0, nextTime: this.context.currentTime + 0.12, secondsPerStep: 60 / theme.tempo / 4 };
    this.musicTimer = setInterval(() => this.schedule(), 25);
  }

  stopMusic() {
    if (this.musicTimer) clearInterval(this.musicTimer);
    this.musicTimer = null;
    this.music = null;
  }

  setIntensity(value) {
    this.targetIntensity = value;
  }

  schedule() {
    const music = this.music;
    if (!music || !this.context) return;
    this.intensity += (this.targetIntensity - this.intensity) * 0.08;
    if (this.musicFilter) {
      this.musicFilter.frequency.setTargetAtTime(680 + this.intensity * 1100, this.context.currentTime, 0.12);
    }
    while (music.nextTime < this.context.currentTime + 0.12) {
      this.musicStep(music, music.step, music.nextTime - this.context.currentTime);
      music.step += 1;
      music.nextTime += music.secondsPerStep;
    }
  }

  musicStep(music, step, time) {
    if (time < 0) return;
    const { root, mode } = music.theme;
    const scale = MODES[mode] || MODES.minor;
    const bar = Math.floor(step / 16) % PROGRESSION.length;
    const beat = step % 16;
    const degree = PROGRESSION[bar];
    const chordRoot = root + scale[degree % 7];
    const chord = [0, 2, 4].map((offset) => {
      const idx = degree + offset;
      return root + scale[idx % 7] + 12 * Math.floor(idx / 7);
    });
    const bus = this.musicBus;
    const intensity = this.intensity;

    // Warm analog sub-pulse
    if (beat % 4 === 0) {
      this.tone({ type: 'triangle', freq: NOTE(chordRoot - 12), time, duration: music.secondsPerStep * 3.2, volume: 0.34, cutoff: 420, bus });
    }
    // Restrained muted arpeggio
    if (beat % 2 === 0 && (beat % 4 === 2 || intensity > 0.35)) {
      const note = chord[(beat / 2) % 3] + 12;
      this.tone({ type: 'triangle', freq: NOTE(note), time, duration: music.secondsPerStep * 1.4, volume: 0.07 + intensity * 0.04, cutoff: 1400, bus });
    }
    // Tactile percussion under trace pressure
    if (intensity > 0.25 && beat % 4 === 0) {
      this.tone({ type: 'sine', freq: 96, to: 38, time, duration: 0.15, volume: 0.38, cutoff: 300, bus });
    }
    if (intensity > 0.45 && beat % 2 === 1) {
      this.noiseBurst({ time, duration: 0.022, volume: 0.045 * Math.min(1.5, intensity), filter: 'highpass', freq: 5800, bus });
    }
    if (intensity > 0.85 && (beat === 4 || beat === 12)) {
      this.noiseBurst({ time, duration: 0.06, volume: 0.10, filter: 'bandpass', freq: 1600, q: 2.2, bus });
    }
  }
}

const SOUNDS = {
  ui_select() {
    this.tone({ type: 'triangle', freq: 520, to: 680, duration: 0.055, volume: 0.11, cutoff: 1800 });
  },
  step(fast) {
    this.noiseBurst({ duration: 0.028, volume: 0.035 + fast * 0.025, filter: 'bandpass', freq: 640 + Math.random() * 240, q: 2.8 });
  },
  dash() {
    this.noiseBurst({ duration: 0.18, volume: 0.16, filter: 'bandpass', freq: 380, to: 2100, q: 1.8 });
    this.tone({ type: 'triangle', freq: 140, to: 280, duration: 0.13, volume: 0.08, cutoff: 900 });
  },
  pulse() {
    this.tone({ type: 'sine', freq: 155, to: 34, duration: 0.55, volume: 0.55, cutoff: 600 });
    this.tone({ type: 'triangle', freq: 1400, to: 180, duration: 0.36, volume: 0.10, cutoff: 2600 });
    this.noiseBurst({ duration: 0.34, volume: 0.18, filter: 'lowpass', freq: 3200, to: 240 });
  },
  hack_tick(progress) {
    this.tone({ type: 'sine', freq: 520 + progress * 440, duration: 0.035, volume: 0.055, cutoff: 2200 });
  },
  hack_complete() {
    [587.3, 739.9, 880, 1174.7].forEach((f, i) => {
      this.tone({ type: 'triangle', freq: f, time: i * 0.05, duration: 0.14, volume: 0.12, cutoff: 2400 });
    });
  },
  quota_met() {
    [440, 554.4, 659.3, 880].forEach((f, i) => {
      this.tone({ type: 'triangle', freq: f, time: i * 0.08, duration: 0.26, volume: 0.14, cutoff: 2200 });
    });
  },
  detected() {
    this.tone({ type: 'triangle', freq: 880, to: 1175, duration: 0.09, volume: 0.16, cutoff: 2200 });
    this.tone({ type: 'sine', freq: 220, duration: 0.14, volume: 0.14, cutoff: 600 });
  },
  damage() {
    this.noiseBurst({ duration: 0.22, volume: 0.34, filter: 'lowpass', freq: 1800, to: 160 });
    this.tone({ type: 'sine', freq: 180, to: 46, duration: 0.28, volume: 0.34, cutoff: 500 });
  },
  guard_clear() {
    this.tone({ type: 'sine', freq: 520, to: 380, duration: 0.12, volume: 0.06, cutoff: 1200 });
  },
  drone_warning() {
    for (let i = 0; i < 3; i++) this.tone({ type: 'triangle', freq: 520, to: 740, time: i * 0.2, duration: 0.16, volume: 0.16, cutoff: 1800 });
  },
  drone_deployed() {
    this.tone({ type: 'sawtooth', freq: 72, to: 180, duration: 0.55, volume: 0.10, cutoff: 650 });
    this.noiseBurst({ duration: 0.42, volume: 0.12, filter: 'bandpass', freq: 500, to: 1600 });
  },
  lockdown() {
    for (let i = 0; i < 3; i++) this.tone({ type: 'triangle', freq: i % 2 ? 220 : 277, time: i * 0.2, duration: 0.18, volume: 0.18, cutoff: 900 });
  },
  extracted() {
    [523.3, 659.3, 784, 1046.5].forEach((f, i) => this.tone({ type: 'triangle', freq: f, time: i * 0.07, duration: 0.28, volume: 0.14, cutoff: 2600 }));
  },
  failure() {
    [330, 293.7, 246.9].forEach((f, i) => this.tone({ type: 'triangle', freq: f, time: i * 0.14, duration: 0.28, volume: 0.15, cutoff: 1000 }));
  },
};
