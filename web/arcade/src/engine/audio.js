// Chiptune audio synthesised with WebAudio: every sound effect and the
// adaptive score are generated at runtime, so the game ships no audio files.

const NOTE = (midi) => 440 * 2 ** ((midi - 69) / 12);

const MODES = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  phrygian: [0, 1, 3, 5, 7, 8, 10],
};

// Chord roots as scale degrees; a dark heist loop in any mode.
const PROGRESSION = [0, 5, 2, 6];

export class AudioEngine {
  constructor() {
    this.context = null;
    this.enabled = true;
    this.sfxVolume = 0.8;
    this.musicVolume = 0.55;
    this.music = null;
    this.intensity = 0;
    this.targetIntensity = 0;
    this.lastPlayed = new Map();
    this.stepTimer = 0;
  }

  // Must be called from a user gesture.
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
    compressor.threshold.value = -14;
    compressor.ratio.value = 4;
    this.master.connect(compressor).connect(ctx.destination);
    this.sfx = ctx.createGain();
    this.sfx.gain.value = this.sfxVolume * 0.5;
    this.sfx.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = this.musicVolume * 0.32;
    this.musicBus.connect(this.master);
    this.waves = {};
    for (const duty of [0.125, 0.25, 0.5]) this.waves[duty] = this.pulseWave(duty);
    const length = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    if (this.pendingMusic) this.playMusic(this.pendingMusic);
  }

  pulseWave(duty) {
    const n = 64;
    const real = new Float32Array(n);
    const imag = new Float32Array(n);
    for (let k = 1; k < n; k++) {
      real[k] = (2 / (k * Math.PI)) * Math.sin(2 * k * Math.PI * duty) * 0.5;
      imag[k] = (2 / (k * Math.PI)) * (1 - Math.cos(2 * k * Math.PI * duty)) * 0.5;
    }
    return this.context.createPeriodicWave(real, imag);
  }

  setEnabled(enabled) {
    this.enabled = enabled;
    if (this.master) this.master.gain.setTargetAtTime(enabled ? 1 : 0, this.context.currentTime, 0.02);
  }

  setVolumes(sfx, music) {
    this.sfxVolume = sfx;
    this.musicVolume = music;
    if (this.sfx) this.sfx.gain.setTargetAtTime(sfx * 0.5, this.context.currentTime, 0.05);
    if (this.musicBus) this.musicBus.gain.setTargetAtTime(music * 0.32, this.context.currentTime, 0.05);
  }

  get ready() {
    return Boolean(this.context) && this.context.state === 'running';
  }

  // ---------------------------------------------------------- primitives
  tone({ type = 'square', duty = 0.5, freq = 440, to = null, time = 0, duration = 0.1, volume = 0.3, attack = 0.004, bus = null, vibrato = 0 }) {
    const ctx = this.context;
    const start = ctx.currentTime + time;
    const osc = ctx.createOscillator();
    if (type === 'square') osc.setPeriodicWave(this.waves[duty] || this.waves[0.5]);
    else osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (to) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), start + duration);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(volume, start + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    if (vibrato) {
      const lfo = ctx.createOscillator();
      const depth = ctx.createGain();
      lfo.frequency.value = 7;
      depth.gain.value = vibrato;
      lfo.connect(depth).connect(osc.frequency);
      lfo.start(start);
      lfo.stop(start + duration + 0.05);
    }
    osc.connect(gain).connect(bus || this.sfx);
    osc.start(start);
    osc.stop(start + duration + 0.05);
  }

  noiseBurst({ time = 0, duration = 0.1, volume = 0.3, filter = 'highpass', freq = 2000, to = null, q = 1, bus = null }) {
    const ctx = this.context;
    const start = ctx.currentTime + time;
    const source = ctx.createBufferSource();
    source.buffer = this.noise;
    source.loop = true;
    const biquad = ctx.createBiquadFilter();
    biquad.type = filter;
    biquad.frequency.setValueAtTime(freq, start);
    if (to) biquad.frequency.exponentialRampToValueAtTime(to, start + duration);
    biquad.Q.value = q;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, start);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    source.connect(biquad).connect(gain).connect(bus || this.sfx);
    source.start(start, Math.random() * 0.5);
    source.stop(start + duration + 0.05);
  }

  // ---------------------------------------------------------------- sfx
  play(name, value = 0) {
    if (!this.ready || !this.enabled) return;
    const now = performance.now();
    const gap = { step: 90, hack_tick: 60, ui_move: 40, dash: 120 }[name] || 30;
    if (now - (this.lastPlayed.get(name) || 0) < gap) return;
    this.lastPlayed.set(name, now);
    const fn = this.sounds[name];
    if (fn) fn.call(this, value);
  }

  get sounds() {
    return SOUNDS;
  }

  // ----------------------------------------------------------- music
  playMusic(theme) {
    if (!this.context) {
      this.pendingMusic = theme;
      return;
    }
    if (this.music && this.music.theme === theme) return;
    this.stopMusic();
    const tempo = theme.tempo;
    this.music = { theme, step: 0, nextTime: this.context.currentTime + 0.1, secondsPerStep: 60 / tempo / 4 };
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
    this.intensity += (this.targetIntensity - this.intensity) * 0.1;
    while (music.nextTime < this.context.currentTime + 0.12) {
      this.musicStep(music, music.step, music.nextTime - this.context.currentTime);
      music.step += 1;
      music.nextTime += music.secondsPerStep * (this.intensity > 1.5 ? 0.86 : 1);
    }
  }

  musicStep(music, step, time) {
    if (time < 0) return;
    const { root, mode } = music.theme;
    const scale = MODES[mode] || MODES.minor;
    const bar = Math.floor(step / 16) % PROGRESSION.length;
    const beat = step % 16;
    const degree = PROGRESSION[bar];
    const chordRoot = root + scale[degree % 7] + (degree >= 7 ? 12 : 0);
    const chord = [0, 2, 4].map((offset) => {
      const index = degree + offset;
      return root + scale[index % 7] + 12 * Math.floor(index / 7);
    });
    const bus = this.musicBus;
    const intensity = this.intensity;
    // Bass: pulsing eighths with an octave hop.
    if (beat % 2 === 0) {
      const note = chordRoot - 12 + (beat % 8 === 6 ? 12 : 0);
      this.tone({ type: 'triangle', freq: NOTE(note), time, duration: music.secondsPerStep * 1.8, volume: 0.42, bus });
    }
    // Arpeggio: 12.5% pulse, climbing the chord.
    const arpNote = chord[beat % 3] + 12 + (beat >= 8 && intensity > 0.5 ? 12 : 0);
    if (beat % (intensity > 0.8 ? 1 : 2) === 0) {
      this.tone({ type: 'square', duty: 0.125, freq: NOTE(arpNote), time, duration: music.secondsPerStep * 0.9, volume: 0.07 + intensity * 0.02, bus });
    }
    // Drums arrive with pressure.
    if (intensity > 0.35) {
      if (beat % 4 === 0) this.tone({ type: 'sine', freq: 120, to: 40, time, duration: 0.14, volume: 0.5, bus });
      if (beat % 2 === 1) this.noiseBurst({ time, duration: 0.03, volume: 0.07, freq: 8000, bus });
    } else if (beat === 0 || beat === 10) {
      this.tone({ type: 'sine', freq: 90, to: 40, time, duration: 0.2, volume: 0.3, bus });
    }
    if (intensity > 0.9 && (beat === 4 || beat === 12)) this.noiseBurst({ time, duration: 0.09, volume: 0.18, filter: 'bandpass', freq: 1800, bus });
    // Lead line under chase.
    if (intensity > 1.3 && beat % 4 === 0) {
      const lead = chord[(bar + beat / 4) % 3] + 24;
      this.tone({ type: 'square', duty: 0.25, freq: NOTE(lead), time, duration: music.secondsPerStep * 3, volume: 0.06, bus, vibrato: 4 });
    }
  }
}

const SOUNDS = {
  ui_move() {
    this.tone({ freq: 880, duration: 0.04, volume: 0.12, duty: 0.25 });
  },
  ui_select() {
    this.tone({ freq: 660, duration: 0.05, volume: 0.16, duty: 0.25 });
    this.tone({ freq: 990, time: 0.05, duration: 0.08, volume: 0.16, duty: 0.25 });
  },
  ui_back() {
    this.tone({ freq: 660, duration: 0.05, volume: 0.14, duty: 0.25 });
    this.tone({ freq: 440, time: 0.05, duration: 0.08, volume: 0.14, duty: 0.25 });
  },
  start() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone({ freq: f, time: i * 0.06, duration: 0.14, volume: 0.16, duty: 0.25 }));
    this.noiseBurst({ time: 0.2, duration: 0.3, volume: 0.1, filter: 'highpass', freq: 3000, to: 9000 });
  },
  step(value) {
    this.noiseBurst({ duration: 0.035, volume: 0.05 + value * 0.03, filter: 'bandpass', freq: 900 + Math.random() * 500, q: 3 });
  },
  dash() {
    this.noiseBurst({ duration: 0.22, volume: 0.22, filter: 'bandpass', freq: 400, to: 3200, q: 2 });
    this.tone({ type: 'sawtooth', freq: 180, to: 520, duration: 0.14, volume: 0.06 });
  },
  pulse() {
    this.tone({ type: 'sine', freq: 180, to: 38, duration: 0.5, volume: 0.6 });
    this.tone({ type: 'sawtooth', freq: 2400, to: 160, duration: 0.35, volume: 0.1 });
    this.noiseBurst({ duration: 0.4, volume: 0.25, filter: 'lowpass', freq: 5000, to: 300 });
  },
  hack_tick(progress) {
    this.tone({ freq: 520 + progress * 700, duration: 0.04, volume: 0.07, duty: 0.125 });
  },
  hack_complete() {
    [784, 988, 1175, 1568].forEach((f, i) => this.tone({ freq: f, time: i * 0.045, duration: 0.1, volume: 0.14, duty: 0.25 }));
    this.tone({ type: 'triangle', freq: 2093, time: 0.2, duration: 0.25, volume: 0.1 });
  },
  quota_met() {
    [523, 659, 784, 1047, 784, 1047].forEach((f, i) => this.tone({ freq: f, time: i * 0.09, duration: 0.16, volume: 0.15, duty: 0.25 }));
  },
  detected() {
    this.tone({ freq: 1320, duration: 0.07, volume: 0.2, duty: 0.25 });
    this.tone({ freq: 1760, time: 0.08, duration: 0.14, volume: 0.2, duty: 0.25 });
  },
  damage() {
    this.noiseBurst({ duration: 0.25, volume: 0.45, filter: 'lowpass', freq: 3000, to: 200 });
    this.tone({ freq: 300, to: 60, duration: 0.3, volume: 0.25, duty: 0.5 });
  },
  guard_clear() {
    this.tone({ freq: 700, to: 420, duration: 0.12, volume: 0.06, duty: 0.25 });
  },
  drone_warning() {
    for (let i = 0; i < 3; i++) this.tone({ type: 'triangle', freq: 620, to: 920, time: i * 0.22, duration: 0.2, volume: 0.25 });
  },
  drone_deployed() {
    this.tone({ type: 'sawtooth', freq: 80, to: 240, duration: 0.6, volume: 0.15 });
    this.noiseBurst({ duration: 0.5, volume: 0.15, filter: 'bandpass', freq: 600, to: 2000 });
  },
  lockdown() {
    for (let i = 0; i < 4; i++) this.tone({ freq: i % 2 ? 250 : 320, time: i * 0.18, duration: 0.17, volume: 0.22, duty: 0.5 });
  },
  extracted() {
    [659, 784, 988, 1319, 988, 1319, 1568].forEach((f, i) => this.tone({ freq: f, time: i * 0.08, duration: 0.18, volume: 0.16, duty: 0.25 }));
    this.tone({ type: 'triangle', freq: 330, time: 0.3, duration: 0.6, volume: 0.25 });
    this.noiseBurst({ time: 0.5, duration: 0.6, volume: 0.08, filter: 'highpass', freq: 6000 });
  },
  failure() {
    [440, 392, 349, 262].forEach((f, i) => this.tone({ freq: f, time: i * 0.16, duration: 0.3, volume: 0.18, duty: 0.5, vibrato: 6 }));
    this.noiseBurst({ duration: 0.8, volume: 0.15, filter: 'lowpass', freq: 1200, to: 100 });
  },
  takeover() {
    this.tone({ type: 'sawtooth', freq: 200, to: 1200, duration: 0.25, volume: 0.08 });
    this.tone({ freq: 1200, time: 0.25, duration: 0.1, volume: 0.12, duty: 0.125 });
  },
};
