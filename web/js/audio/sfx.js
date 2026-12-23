/**
 * Hybrid Web Audio SFX engine for Dice Throne Lite.
 * - Lazily decodes compact audio samples (WAV dice/combat + compressed MP3 muted UI pluck)
 *   for rich tactile acoustics while seamlessly falling back to procedural Web Audio synthesis.
 * - NEVER creates or resumes AudioContext before a real user gesture (avoids Chromium/WebView2
 *   and iOS WKWebView permanently-pending resume() deadlock).
 * - Calls ctx.resume() synchronously inside user-gesture handlers (required by iOS WebKit),
 *   recovers from 'suspended' & 'interrupted', sets iOS AudioSession ('playback'), and limits output.
 */

const SAMPLE_URLS = {
  dice1: './assets/audio/dice_roll_1.wav',
  dice2: './assets/audio/dice_roll_2.wav',
  hitHeavy: './assets/audio/hit_heavy.wav',
  block: './assets/audio/shield_block.wav',
  click: './assets/audio/ui_pluck.mp3',
};

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._unlocked = false;
    this.samples = new Map();
    this._samplesLoading = false;
    this._lastDiceSample = 0;
    this._bindLifecycle();
  }

  /**
   * Toggle mute state. Only attempts gesture unlock when explicitly triggered by a user action.
   * @param {boolean} muted
   * @param {{ fromGesture?: boolean }} [opts]
   */
  setMuted(muted, { fromGesture = false } = {}) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this.suspend();
    } else if (fromGesture) {
      this.unlock(true);
    }
  }

  _configureAudioSession() {
    // iOS 17+ Safari / WKWebView: allow game SFX even when hardware Silent switch is on
    try {
      if (navigator.audioSession && navigator.audioSession.type !== 'playback') {
        navigator.audioSession.type = 'playback';
      }
    } catch {
      // ignore unsupported browsers
    }
  }

  _ensureContext() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx || this.ctx.state === 'closed') {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return null;
      }
      this._noiseBuffer = null;
      this._unlocked = false;
      this.samples.clear();
      this._samplesLoading = false;

      try {
        const master = this.ctx.createGain();
        master.gain.value = 1.0;
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -8;
          comp.knee.value = 12;
          comp.ratio.value = 5;
          comp.attack.value = 0.003;
          comp.release.value = 0.12;
          master.connect(comp);
          comp.connect(this.ctx.destination);
        } else {
          master.connect(this.ctx.destination);
        }
        this.master = master;
      } catch {
        this.master = this.ctx.destination;
      }
    }
    return this.ctx;
  }

  _playSilentUnlockPulse(ctx) {
    // iOS WKWebView requires starting a real AudioBufferSourceNode synchronously inside touchend/click
    try {
      const buf = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // ignore
    }
  }

  /** Lazily fetch and decode optional WAV samples into AudioBuffers (non-blocking, SW-cached). */
  _preloadSamples(ctx) {
    if (!ctx || this._samplesLoading || typeof fetch !== 'function') return;
    this._samplesLoading = true;
    Object.entries(SAMPLE_URLS).forEach(([key, url]) => {
      if (this.samples.has(key)) return;
      fetch(url)
        .then((res) => (res && res.ok ? res.arrayBuffer() : null))
        .then((arr) => {
          if (!arr || this.ctx !== ctx || ctx.state === 'closed') return null;
          return ctx.decodeAudioData(arr);
        })
        .then((decoded) => {
          if (decoded && this.ctx === ctx) {
            this.samples.set(key, decoded);
          }
        })
        .catch(() => {
          // Procedural fallback remains active seamlessly
        });
    });
  }

  _playSample(ctx, out, key, { gain = 0.92, rateMin = 0.95, rateMax = 1.05, maxDur = 0 } = {}) {
    const buf = this.samples.get(key);
    if (!buf) return false;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const rate = rateMin + Math.random() * (rateMax - rateMin);
    src.playbackRate.setValueAtTime(rate, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, now);
    if (maxDur > 0 && maxDur < buf.duration / rate) {
      const fadeStart = now + Math.max(0.02, maxDur - 0.055);
      g.gain.setValueAtTime(gain, fadeStart);
      g.gain.exponentialRampToValueAtTime(0.002, now + maxDur);
    }

    src.connect(g);
    g.connect(out);
    src.start(now);
    if (maxDur > 0 && maxDur < buf.duration / rate) {
      src.stop(now + maxDur + 0.01);
    }
    return true;
  }

  /**
   * Synchronously create/resume AudioContext (MUST be called directly in user gesture stack for iOS).
   * Never caches a pending resume promise so a blocked non-gesture call can never deadlock later taps.
   */
  unlock(fromGesture = false) {
    if (this.muted) return null;
    if (!fromGesture && !this.ctx) return null;
    if (fromGesture) this._configureAudioSession();

    const ctx = this._ensureContext();
    if (!ctx) return null;

    if (fromGesture && !this._unlocked) {
      this._playSilentUnlockPulse(ctx);
    }

    this._preloadSamples(ctx);

    if (ctx.state === 'running') {
      this._unlocked = true;
      return Promise.resolve();
    }

    // Call ctx.resume() synchronously (NOT via Promise.resolve().then()) to preserve WebKit user gesture
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        return p
          .then(() => {
            if (this.ctx === ctx && ctx.state === 'running') {
              this._unlocked = true;
            }
          })
          .catch(() => {});
      }
    } catch {
      // ignore resume errors
    }
    return null;
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  _bindLifecycle() {
    const onGesture = () => {
      if (!this.muted && (!this.ctx || this.ctx.state !== 'running' || !this._unlocked)) {
        this.unlock(true);
      }
    };
    // Capture-phase listeners across pointer/touch/click/key guarantee synchronous unlock in iOS WKWebView & TMA
    const gestureOpts = { capture: true, passive: true };
    window.addEventListener('pointerdown', onGesture, gestureOpts);
    window.addEventListener('touchstart', onGesture, gestureOpts);
    window.addEventListener('touchend', onGesture, gestureOpts);
    window.addEventListener('click', onGesture, gestureOpts);
    window.addEventListener('keydown', onGesture, gestureOpts);

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.suspend();
      } else if (this.ctx && !this.muted && this.ctx.state !== 'running') {
        this.unlock(false);
      }
    });
    // Do NOT suspend on window blur: in Telegram Desktop/Mobile Mini App iframes blur fires on chrome taps
    window.addEventListener('focus', () => {
      if (this.ctx && !this.muted && this.ctx.state !== 'running') {
        this.unlock(false);
      }
    });
    window.addEventListener('pageshow', () => {
      if (this.ctx && !this.muted && this.ctx.state !== 'running') {
        this.unlock(false);
      }
    });
  }

  _withContext(fn) {
    if (this.muted) return;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.unlock(true);
    }
    const ctx = this.ctx;
    if (!ctx) return;

    const run = (activeCtx) => {
      try {
        fn(activeCtx, this.master || activeCtx.destination);
      } catch {
        // never let audio glitches break gameplay
      }
    };

    if (ctx.state === 'running') {
      run(ctx);
      return;
    }

    // Resume synchronously and play once running within 450ms (prevents dropping first click / post-resume SFX)
    const requestedAt = Date.now();
    const p = this.unlock(true);
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        if (Date.now() - requestedAt > 450) return;
        run(this.ctx);
      }).catch(() => {});
    }
  }

  _getNoiseBuffer(ctx) {
    if (!ctx) return null;
    if (this._noiseBuffer && this._noiseBuffer.sampleRate === ctx.sampleRate) {
      return this._noiseBuffer;
    }
    const bufSize = Math.floor(ctx.sampleRate * 0.065);
    const buf = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let s = 0; s < bufSize; s++) {
      data[s] = (Math.random() * 2 - 1) * Math.exp(-s / (bufSize * 0.55));
    }
    this._noiseBuffer = buf;
    return buf;
  }

  /** Soft muted short pluck for menus, skills, tabs, and UI controls (MP3 sample + procedural fallback). */
  playClick() {
    this._withContext((ctx, out) => {
      const usedSample = this._playSample(ctx, out, 'click', {
        gain: 0.72,
        rateMin: 0.96,
        rateMax: 1.04,
      });
      if (usedSample) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(452, now);
      osc.frequency.exponentialRampToValueAtTime(438, now + 0.014);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, now);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.24, now + 0.003);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      osc.connect(filter);
      filter.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.095);
    });
  }

  /** Realistic wooden/bone dice clatter (decoded WAV sample with procedural fallback). */
  playDiceRoll(count = 5) {
    this._withContext((ctx, out) => {
      const n = Math.max(1, Math.min(5, count));
      this._lastDiceSample = this._lastDiceSample === 1 ? 2 : 1;
      const key = this._lastDiceSample === 1 ? 'dice1' : 'dice2';
      const usedSample = this._playSample(ctx, out, key, {
        gain: n <= 2 ? 0.78 : 0.94,
        rateMin: n <= 2 ? 1.06 : 0.94,
        rateMax: n <= 2 ? 1.16 : 1.06,
        maxDur: n === 1 ? 0.16 : n === 2 ? 0.24 : 0,
      });
      if (usedSample) return;

      const now = ctx.currentTime;
      const noiseBuf = this._getNoiseBuffer(ctx);
      for (let i = 0; i < n; i++) {
        const t = now + i * 0.052 + Math.random() * 0.022;
        if (noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;
          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1150 + Math.random() * 950;
          filter.Q.value = 1.4;
          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.58, t);
          gain.gain.exponentialRampToValueAtTime(0.002, t + 0.062);
          src.connect(filter);
          filter.connect(gain);
          gain.connect(out);
          src.start(t);
        }
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520 + Math.random() * 340, t);
        osc.frequency.exponentialRampToValueAtTime(185, t + 0.042);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.35, t);
        og.gain.exponentialRampToValueAtTime(0.002, t + 0.046);
        osc.connect(og);
        og.connect(out);
        osc.start(t);
        osc.stop(t + 0.05);
      }
    });
  }

  /** Metallic iron chain & padlock clink when locking/unlocking a bone die. */
  playHold(locked) {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      const freqs = locked ? [1260, 1980, 2960] : [760, 1140];
      freqs.forEach((f, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const t = now + idx * 0.018;
        osc.frequency.setValueAtTime(f, t);
        osc.frequency.exponentialRampToValueAtTime(f * (locked ? 0.86 : 0.72), t + 0.095);
        const g = ctx.createGain();
        g.gain.setValueAtTime(locked ? 0.26 : 0.2, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.105);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.115);
      });
    });
  }

  playHit(heavy = false) {
    this._withContext((ctx, out) => {
      const usedSample = this._playSample(ctx, out, 'hitHeavy', {
        gain: heavy ? 0.94 : 0.72,
        rateMin: heavy ? 0.92 : 1.18,
        rateMax: heavy ? 1.04 : 1.32,
        maxDur: heavy ? 0 : 0.22,
      });
      if (usedSample) return;

      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = heavy ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(heavy ? 240 : 280, now);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 58 : 74, now + (heavy ? 0.28 : 0.17));

      const g = ctx.createGain();
      g.gain.setValueAtTime(heavy ? 0.55 : 0.44, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.3 : 0.19));

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.32);

      const noiseBuf = this._getNoiseBuffer(ctx);
      if (noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = heavy ? 1600 : 1200;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(heavy ? 0.45 : 0.3, now);
        ng.gain.exponentialRampToValueAtTime(0.002, now + 0.062);
        src.connect(filter);
        filter.connect(ng);
        ng.connect(out);
        src.start(now);
      }
    });
  }

  playUltimate() {
    this.playHit(true);
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      [220, 277.18, 329.63, 440].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = 'sawtooth';
        const t = now + idx * 0.04;
        osc.frequency.setValueAtTime(freq, t);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(1850, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.56);
        osc.connect(filter);
        filter.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(now + 0.59);
      });
    });
  }

  playBlock() {
    this._withContext((ctx, out) => {
      const usedSample = this._playSample(ctx, out, 'block', {
        gain: 0.85,
        rateMin: 0.94,
        rateMax: 1.07,
      });
      if (usedSample) return;

      const now = ctx.currentTime;
      [560, 840, 1260].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 2 ? 'triangle' : 'square';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.68, now + 0.13);
        const g = ctx.createGain();
        g.gain.setValueAtTime(idx === 2 ? 0.18 : 0.22, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
        osc.connect(g);
        g.connect(out);
        osc.start(now);
        osc.stop(now + 0.16);
      });
    });
  }

  playFate() {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const t = now + i * 0.052;
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.26, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    });
  }

  playTick() {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1020, now);
      osc.frequency.exponentialRampToValueAtTime(760, now + 0.036);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.2, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.048);
    });
  }

  playMatchEnd(victory) {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      const notes = victory ? [293.66, 369.99, 440, 587.33] : [293.66, 261.63, 220, 196];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        const t = now + i * 0.11;
        osc.frequency.setValueAtTime(freq, t);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.3, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.39);
      });
    });
  }
}
