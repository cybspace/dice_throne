/**
 * Procedural Web Audio SFX engine for Dice Throne Lite.
 * Zero external audio assets required; resumes on first user gesture and suspends in background.
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._bindLifecycle();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  unlock() {
    if (this.muted) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  _bindLifecycle() {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.suspend();
      else if (this.ctx && !this.muted && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    });
    window.addEventListener('blur', () => this.suspend());
    window.addEventListener('focus', () => {
      if (this.ctx && !this.muted && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    });
    // Keep a lightweight passive pointer listener so audio always resumes after blur/minimize on iOS/Android
    window.addEventListener(
      'pointerdown',
      () => {
        if (!this.muted && (!this.ctx || this.ctx.state === 'suspended')) {
          this.unlock();
        }
      },
      { passive: true }
    );
  }

  _ready() {
    if (this.muted) return false;
    if (!this.ctx || this.ctx.state === 'suspended') this.unlock();
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  _getNoiseBuffer() {
    const ctx = this.ctx;
    if (!ctx) return null;
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const bufSize = Math.floor(ctx.sampleRate * 0.045);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let s = 0; s < bufSize; s++) {
      data[s] = (Math.random() * 2 - 1) * Math.exp(-s / (bufSize * 0.25));
    }
    this._noiseBuffer = buf;
    return buf;
  }

  /** Realistic wooden/bone dice clatter. */
  playDiceRoll(count = 5) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const n = Math.max(1, Math.min(5, count));
    const noiseBuf = this._getNoiseBuffer();

    for (let i = 0; i < n; i++) {
      const t = now + i * 0.045 + Math.random() * 0.025;
      // Short filtered noise burst (table impact) using shared noise buffer
      if (noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 950 + Math.random() * 900;
        filter.Q.value = 2.6;

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.18, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);

        src.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        src.start(t);
      }

      // Woody click transient
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420 + Math.random() * 260, t);
      osc.frequency.exponentialRampToValueAtTime(140, t + 0.03);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.08, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.032);
      osc.connect(og);
      og.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.035);
    }
  }

  /** Metallic iron chain & padlock clink when locking/unlocking a bone die. */
  playHold(locked) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const freqs = locked ? [1380, 2190, 3280] : [760, 1140];
    freqs.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      const t = now + idx * 0.018;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * (locked ? 0.86 : 0.72), t + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(locked ? 0.075 : 0.055, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.11);
    });
  }

  playHit(heavy = false) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = heavy ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(heavy ? 180 : 220, now);
    osc.frequency.exponentialRampToValueAtTime(46, now + (heavy ? 0.28 : 0.16));

    const g = ctx.createGain();
    g.gain.setValueAtTime(heavy ? 0.24 : 0.16, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.3 : 0.18));

    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.32);
  }

  playUltimate() {
    if (!this._ready()) return;
    this.playHit(true);
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [220, 277.18, 329.63, 440].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now + idx * 0.04);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now + idx * 0.04);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.08, now + idx * 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
      osc.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      osc.start(now + idx * 0.04);
      osc.stop(now + 0.58);
    });
  }

  playBlock() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [520, 780].forEach((freq) => {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.65, now + 0.12);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.06, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    });
  }

  playFate() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + i * 0.055);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.09, now + i * 0.055);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.055 + 0.22);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + i * 0.055);
      osc.stop(now + i * 0.055 + 0.24);
    });
  }

  playTick() {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(980, now);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  }

  playMatchEnd(victory) {
    if (!this._ready()) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = victory ? [293.66, 369.99, 440, 587.33] : [293.66, 261.63, 220, 196];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.11);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.11, now + i * 0.11);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.11 + 0.35);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + i * 0.11);
      osc.stop(now + i * 0.11 + 0.38);
    });
  }
}
