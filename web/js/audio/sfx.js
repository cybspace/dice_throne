/**
 * Procedural Web Audio SFX engine for Dice Throne Lite.
 * Zero external audio assets required; handles iOS/Android/Desktop Telegram Mini App
 * gesture unlock, 'interrupted' recovery, iOS AudioSession, and master dynamics limiting.
 */

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._unlocked = false;
    this._resumePromise = null;
    this._bindLifecycle();
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.muted) {
      this.suspend();
    } else {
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
      this._resumePromise = null;

      try {
        const master = this.ctx.createGain();
        master.gain.value = 0.9;
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -10;
          comp.knee.value = 12;
          comp.ratio.value = 6;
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
    // iOS WKWebView requires starting a real AudioBufferSourceNode inside touchend/click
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

  unlock(fromGesture = false) {
    if (this.muted) return null;
    if (fromGesture) this._configureAudioSession();
    const ctx = this._ensureContext();
    if (!ctx) return null;

    if (fromGesture && !this._unlocked) {
      this._playSilentUnlockPulse(ctx);
    }

    if (ctx.state === 'running') {
      this._unlocked = true;
      return Promise.resolve();
    }

    // Handle both 'suspended' and iOS WebKit 'interrupted' states
    if (!this._resumePromise) {
      this._resumePromise = Promise.resolve()
        .then(() => ctx.resume())
        .then(() => {
          if (this.ctx === ctx && ctx.state === 'running') {
            this._unlocked = true;
          }
        })
        .catch(() => {})
        .finally(() => {
          this._resumePromise = null;
        });
    }
    return this._resumePromise;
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
    // Capture-phase listeners across pointer/touch/click/key guarantee unlock in iOS WKWebView & TMA Desktop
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
    const ctx = this._ensureContext();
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

    // Resume asynchronously and play if ready within 350ms (prevents dropping first click / post-resume SFX)
    const requestedAt = Date.now();
    const p = this.unlock(false);
    if (p && typeof p.then === 'function') {
      p.then(() => {
        if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
        if (Date.now() - requestedAt > 350) return;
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

  /** Subtle parchment/wooden UI click for menu buttons & sound toggle feedback. */
  playClick() {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(680, now);
      osc.frequency.exponentialRampToValueAtTime(290, now + 0.032);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.18, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.038);
      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.042);
    });
  }

  /** Realistic wooden/bone dice clatter. */
  playDiceRoll(count = 5) {
    this._withContext((ctx, out) => {
      const now = ctx.currentTime;
      const n = Math.max(1, Math.min(5, count));
      const noiseBuf = this._getNoiseBuffer(ctx);

      for (let i = 0; i < n; i++) {
        const t = now + i * 0.052 + Math.random() * 0.022;

        // Crisp table impact noise burst
        if (noiseBuf) {
          const src = ctx.createBufferSource();
          src.buffer = noiseBuf;

          const filter = ctx.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 1150 + Math.random() * 950;
          filter.Q.value = 1.4;

          const gain = ctx.createGain();
          gain.gain.setValueAtTime(0.55, t);
          gain.gain.exponentialRampToValueAtTime(0.002, t + 0.062);

          src.connect(filter);
          filter.connect(gain);
          gain.connect(out);
          src.start(t);
        }

        // Bone/wood click transient
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520 + Math.random() * 340, t);
        osc.frequency.exponentialRampToValueAtTime(185, t + 0.042);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.32, t);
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
        g.gain.setValueAtTime(locked ? 0.24 : 0.18, t);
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
      const now = ctx.currentTime;

      // Body thud (tuned so both desktop & phone speakers reproduce it clearly)
      const osc = ctx.createOscillator();
      osc.type = heavy ? 'sawtooth' : 'triangle';
      osc.frequency.setValueAtTime(heavy ? 240 : 280, now);
      osc.frequency.exponentialRampToValueAtTime(heavy ? 58 : 74, now + (heavy ? 0.28 : 0.17));

      const g = ctx.createGain();
      g.gain.setValueAtTime(heavy ? 0.52 : 0.4, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (heavy ? 0.3 : 0.19));

      osc.connect(g);
      g.connect(out);
      osc.start(now);
      osc.stop(now + 0.32);

      // Mid-range impact slap for phone speaker clarity
      const noiseBuf = this._getNoiseBuffer(ctx);
      if (noiseBuf) {
        const src = ctx.createBufferSource();
        src.buffer = noiseBuf;
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = heavy ? 1600 : 1200;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(heavy ? 0.42 : 0.28, now);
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
        g.gain.setValueAtTime(0.22, t);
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
      const now = ctx.currentTime;
      [560, 840, 1260].forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        osc.type = idx === 2 ? 'triangle' : 'square';
        osc.frequency.setValueAtTime(freq, now);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.68, now + 0.13);
        const g = ctx.createGain();
        g.gain.setValueAtTime(idx === 2 ? 0.16 : 0.2, now);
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
        g.gain.setValueAtTime(0.24, t);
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
      g.gain.setValueAtTime(0.18, now);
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
        g.gain.setValueAtTime(0.28, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
        osc.connect(g);
        g.connect(out);
        osc.start(t);
        osc.stop(t + 0.39);
      });
    });
  }
}
