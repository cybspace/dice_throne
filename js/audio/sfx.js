/**
 * Hybrid Web Audio SFX & Ambient BGM engine for Dice Throne Lite.
 * - Uses 57 compact MP3 assets (56 Dark Grimoire foley/skill/voice/BGM files + ui_pluck.mp3)
 *   with seamless procedural Web Audio fallbacks if a sample is still decoding or unavailable.
 * - NEVER creates or resumes AudioContext before a real user gesture (avoids Chromium/WebView2
 *   and iOS WKWebView permanently-pending resume() deadlock).
 * - Calls ctx.resume() synchronously inside user-gesture handlers (required by iOS WebKit),
 *   recovers from 'suspended' & 'interrupted', sets iOS AudioSession ('playback'), and limits output.
 * - Prioritizes loading: core UI/dice/combat SFX load on first unlock; hero skills & hurt vocals
 *   are lazily fetched per active match; BGM loops stream lazily via HTMLAudioElement.
 */

const CORE_SAMPLE_URLS = {
  click: './assets/audio/ui_pluck.mp3',
  diceFull1: './assets/audio/dice_roll_full_1.mp3',
  diceFull2: './assets/audio/dice_roll_full_2.mp3',
  diceFull3: './assets/audio/dice_roll_full_3.mp3',
  diceSingle1: './assets/audio/dice_roll_single_1.mp3',
  diceSingle2: './assets/audio/dice_roll_single_2.mp3',
  chainLock: './assets/audio/dice_chain_lock.mp3',
  chainUnlock: './assets/audio/dice_chain_unlock.mp3',
  shieldBlock1: './assets/audio/shield_block_1.mp3',
  shieldBlock2: './assets/audio/shield_block_2.mp3',
  evadeDodge: './assets/audio/evade_dodge.mp3',
  dotBleed: './assets/audio/dot_bleed.mp3',
  dotBurn: './assets/audio/dot_burn.mp3',
  dotPoison: './assets/audio/dot_poison.mp3',
  cardFate: './assets/audio/card_fate.mp3',
  timerTick: './assets/audio/timer_tick.mp3',
  matchVictory: './assets/audio/match_victory.mp3',
  matchDefeat: './assets/audio/match_defeat.mp3',
};

const HERO_SKILLS = {
  berserker: [
    'sword_strike',
    'berserk_fury',
    'warcry',
    'bloodlet',
    'shieldbreaker',
    'titan_wrath',
  ],
  paladin: [
    'righteous_strike',
    'radiant_blade',
    'iron_prayer',
    'shield_bash',
    'judgment',
    'heaven_wrath',
  ],
  pyromancer: [
    'fire_bolt',
    'incinerate',
    'kindle',
    'lava_surge',
    'meteor_drop',
    'supernova',
  ],
  shadow: [
    'shadow_stab',
    'blade_dance',
    'smoke_veil',
    'venom_lunge',
    'lethal_toxin',
    'shadow_verdict',
  ],
};

const BGM_URLS = {
  home: './assets/audio/bgm_bard_lute.mp3',
  tavern: './assets/audio/bgm_tavern_hearth.mp3',
  forge: './assets/audio/bgm_forge_embers.mp3',
  crypt: './assets/audio/bgm_crypt_cathedral.mp3',
};

const BGM_TARGET_VOLUME = 0.34;
const BGM_FADE_MS = 220;

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this._noiseBuffer = null;
    this._unlocked = false;
    this.samples = new Map();
    this._pendingLoads = new Map();
    this._corePreloaded = false;
    this._preloadedHeroes = new Set();
    this._lastVariant = new Map();

    // Ambient BGM state
    this._ambientKey = null;
    this._desiredAmbientKey = null;
    this._bgmAudio = null;
    this._bgmCache = new Map();
    this._bgmFadeTimer = null;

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
      this._pauseAmbientImmediate();
      this.suspend();
    } else if (fromGesture) {
      this.unlock(true);
      if (this._desiredAmbientKey) {
        this._syncAmbientPlayback(this._desiredAmbientKey);
      }
    }
  }

  _getOrCreateBgmAudio(key) {
    if (!key || !BGM_URLS[key] || typeof Audio !== 'function') return null;
    let audio = this._bgmCache.get(key);
    if (!audio) {
      audio = new Audio(BGM_URLS[key]);
      audio.loop = true;
      audio.preload = 'auto';
      audio.volume = 0;
      try {
        audio.load();
      } catch {
        // ignore
      }
      this._bgmCache.set(key, audio);
    }
    return audio;
  }

  /**
   * Select ambient loop for the active screen/arena.
   * Maps 'cathedral' and 'crypt' to the shared gothic loop.
   * @param {'home'|'tavern'|'forge'|'cathedral'|'crypt'|null} arenaId
   */
  setAmbient(arenaId) {
    let key = null;
    if (arenaId === 'home' || arenaId === 'tavern' || arenaId === 'forge') key = arenaId;
    else if (arenaId === 'cathedral' || arenaId === 'crypt') key = 'crypt';

    this._desiredAmbientKey = key;
    if (!this.muted && key === 'home') {
      // Pre-warm home menu loop so playback starts instantly on first user gesture
      this._getOrCreateBgmAudio(key);
    }
    if (this.muted || !this._unlocked || document.hidden) return;
    this._syncAmbientPlayback(key);
  }

  _clearBgmFade() {
    if (this._bgmFadeTimer) {
      clearInterval(this._bgmFadeTimer);
      this._bgmFadeTimer = null;
    }
  }

  _fadeAudioTo(audio, targetVol, durationMs, onDone) {
    this._clearBgmFade();
    if (!audio) {
      if (onDone) onDone();
      return;
    }
    const startVol = audio.volume;
    const delta = targetVol - startVol;
    if (Math.abs(delta) < 0.01 || durationMs <= 0) {
      audio.volume = Math.max(0, Math.min(1, targetVol));
      if (onDone) onDone();
      return;
    }
    const stepMs = 40;
    const steps = Math.max(1, Math.round(durationMs / stepMs));
    let i = 0;
    this._bgmFadeTimer = setInterval(() => {
      i++;
      const t = Math.min(1, i / steps);
      audio.volume = Math.max(0, Math.min(1, startVol + delta * t));
      if (t >= 1) {
        this._clearBgmFade();
        if (onDone) onDone();
      }
    }, stepMs);
  }

  _pauseAmbientImmediate() {
    this._clearBgmFade();
    if (this._bgmAudio) {
      try {
        this._bgmAudio.pause();
      } catch {
        // ignore
      }
    }
  }

  _syncAmbientPlayback(key) {
    if (!key || !BGM_URLS[key]) {
      const prev = this._bgmAudio;
      this._ambientKey = null;
      if (prev && !prev.paused) {
        this._fadeAudioTo(prev, 0, BGM_FADE_MS, () => {
          try {
            prev.pause();
          } catch {
            // ignore
          }
        });
      }
      return;
    }

    if (this._ambientKey === key && this._bgmAudio) {
      if (this._bgmAudio.paused && !this.muted && !document.hidden) {
        this._bgmAudio.play().then(() => {
          this._fadeAudioTo(this._bgmAudio, BGM_TARGET_VOLUME, BGM_FADE_MS);
        }).catch(() => {});
      }
      return;
    }

    const startNewTrack = () => {
      if (this.muted || document.hidden || this._desiredAmbientKey !== key) return;
      const audio = this._getOrCreateBgmAudio(key);
      if (!audio) return;
      audio.volume = 0;
      this._bgmAudio = audio;
      this._ambientKey = key;
      audio.play().then(() => {
        if (this._bgmAudio === audio && !this.muted && !document.hidden) {
          this._fadeAudioTo(audio, BGM_TARGET_VOLUME, BGM_FADE_MS);
        }
      }).catch(() => {
        // Will retry cleanly on next user gesture
      });
    };

    const prev = this._bgmAudio;
    if (prev && !prev.paused) {
      this._fadeAudioTo(prev, 0, Math.round(BGM_FADE_MS * 0.6), () => {
        try {
          prev.pause();
        } catch {
          // ignore
        }
        startNewTrack();
      });
    } else {
      startNewTrack();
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
      this._pendingLoads.clear();
      this._corePreloaded = false;
      this._preloadedHeroes.clear();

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

  _loadSample(ctx, key, url) {
    if (!ctx || typeof fetch !== 'function') return;
    if (this.samples.has(key) || this._pendingLoads.has(key)) return;
    const p = fetch(url)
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
      })
      .finally(() => {
        if (this._pendingLoads.get(key) === p) {
          this._pendingLoads.delete(key);
        }
      });
    this._pendingLoads.set(key, p);
  }

  /** Lazily fetch and decode core UI/dice/combat MP3 samples. */
  _preloadCoreSamples(ctx) {
    if (!ctx || this._corePreloaded) return;
    this._corePreloaded = true;
    Object.entries(CORE_SAMPLE_URLS).forEach(([key, url]) => {
      this._loadSample(ctx, key, url);
    });
  }

  /**
   * Lazily fetch and decode skills & hurt vocals for the specified hero IDs.
   * Safe to call before AudioContext exists — queues automatically on unlock.
   * @param {string[]} heroIds
   */
  preloadHeroes(heroIds = []) {
    heroIds.forEach((heroId) => {
      if (!heroId || !HERO_SKILLS[heroId]) return;
      this._preloadedHeroes.add(heroId);
      if (this.ctx && this.ctx.state !== 'closed') {
        this._fetchHeroSamples(this.ctx, heroId);
      }
    });
  }

  _fetchHeroSamples(ctx, heroId) {
    const skills = HERO_SKILLS[heroId];
    if (!skills) return;
    skills.forEach((skillId) => {
      this._loadSample(
        ctx,
        `skill:${heroId}:${skillId}`,
        `./assets/audio/skill_${heroId}_${skillId}.mp3`
      );
    });
    ['light', 'heavy', 'ko'].forEach((sev) => {
      this._loadSample(
        ctx,
        `hurt:${heroId}:${sev}`,
        `./assets/audio/hurt_${heroId}_${sev}.mp3`
      );
    });
  }

  _pickVariant(groupKey, keys) {
    if (keys.length <= 1) return keys[0];
    const last = this._lastVariant.get(groupKey);
    const pool = keys.filter((k) => k !== last);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || keys[0];
    this._lastVariant.set(groupKey, chosen);
    return chosen;
  }

  _playSample(ctx, out, key, { gain = 0.92, rateMin = 0.96, rateMax = 1.04, maxDur = 0 } = {}) {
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

    this._preloadCoreSamples(ctx);
    this._preloadedHeroes.forEach((heroId) => this._fetchHeroSamples(ctx, heroId));

    const finishUnlock = () => {
      if (this.ctx === ctx && ctx.state === 'running') {
        this._unlocked = true;
        if (this._desiredAmbientKey && !this.muted && !document.hidden) {
          this._syncAmbientPlayback(this._desiredAmbientKey);
        }
      }
    };

    if (ctx.state === 'running') {
      finishUnlock();
      return Promise.resolve();
    }

    // Call ctx.resume() synchronously (NOT via Promise.resolve().then()) to preserve WebKit user gesture
    try {
      const p = ctx.resume();
      if (p && typeof p.then === 'function') {
        return p.then(finishUnlock).catch(() => {});
      }
    } catch {
      // ignore resume errors
    }
    return null;
  }

  suspend() {
    this._pauseAmbientImmediate();
    if (this.ctx && this.ctx.state === 'running') {
      this.ctx.suspend().catch(() => {});
    }
  }

  _bindLifecycle() {
    const onGesture = () => {
      if (!this.muted && (!this.ctx || this.ctx.state !== 'running' || !this._unlocked)) {
        this.unlock(true);
      } else if (!this.muted && this._desiredAmbientKey && (!this._bgmAudio || this._bgmAudio.paused)) {
        this._syncAmbientPlayback(this._desiredAmbientKey);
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
      } else if (!this.muted) {
        if (this.ctx && this.ctx.state !== 'running') {
          this.unlock(false);
        } else if (this._desiredAmbientKey) {
          this._syncAmbientPlayback(this._desiredAmbientKey);
        }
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

  /** Soft muted short pluck for menus, skills, tabs, and UI controls. */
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

  /** Realistic carved bone dice clatter (3 full variants for 3-5 dice, 2 single variants for 1-2). */
  playDiceRoll(count = 5) {
    this._withContext((ctx, out) => {
      const n = Math.max(1, Math.min(5, count));
      const key =
        n <= 2
          ? this._pickVariant('diceSingle', ['diceSingle1', 'diceSingle2'])
          : this._pickVariant('diceFull', ['diceFull1', 'diceFull2', 'diceFull3']);
      const usedSample = this._playSample(ctx, out, key, {
        gain: n <= 2 ? 0.88 : 0.96,
        rateMin: 0.96,
        rateMax: 1.04,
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
      const key = locked ? 'chainLock' : 'chainUnlock';
      if (this._playSample(ctx, out, key, { gain: locked ? 0.9 : 0.82, rateMin: 0.97, rateMax: 1.03 })) {
        return;
      }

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

  /**
   * Play hero-specific skill SFX with fallback to generic hit/ultimate synth.
   * @param {string} heroId
   * @param {string} skillId
   * @param {boolean} [isUltimate]
   */
  playSkill(heroId, skillId, isUltimate = false) {
    this._withContext((ctx, out) => {
      const key = `skill:${heroId}:${skillId}`;
      const played = this._playSample(ctx, out, key, {
        gain: isUltimate ? 1.0 : 0.92,
        rateMin: 0.98,
        rateMax: 1.02,
      });
      if (played) return;
      if (heroId && skillId && HERO_SKILLS[heroId]?.includes(skillId)) {
        this._loadSample(ctx, key, `./assets/audio/skill_${heroId}_${skillId}.mp3`);
      }
      if (isUltimate) this.playUltimate();
      else this.playHit(false);
    });
  }

  /**
   * Play hero-specific hurt / KO vocalization after a short optional delay so it sits cleanly behind the skill hit.
   * @param {string} heroId
   * @param {'light'|'heavy'|'ko'} [severity]
   * @param {number} [delayMs]
   */
  playHurt(heroId, severity = 'light', delayMs = 0) {
    if (!heroId || !HERO_SKILLS[heroId]) return;
    const trigger = () => {
      this._withContext((ctx, out) => {
        const sev = severity === 'ko' || severity === 'heavy' ? severity : 'light';
        const key = `hurt:${heroId}:${sev}`;
        const played = this._playSample(ctx, out, key, {
          gain: sev === 'ko' ? 0.9 : sev === 'heavy' ? 0.82 : 0.72,
          rateMin: 0.98,
          rateMax: 1.02,
        });
        if (!played) {
          this._loadSample(ctx, key, `./assets/audio/hurt_${heroId}_${sev}.mp3`);
        }
      });
    };
    if (delayMs > 0) setTimeout(trigger, delayMs);
    else trigger();
  }

  playHit(heavy = false) {
    this._withContext((ctx, out) => {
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
      const key = this._pickVariant('block', ['shieldBlock1', 'shieldBlock2']);
      if (this._playSample(ctx, out, key, { gain: 0.9, rateMin: 0.96, rateMax: 1.04 })) {
        return;
      }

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

  playEvade() {
    this._withContext((ctx, out) => {
      if (this._playSample(ctx, out, 'evadeDodge', { gain: 0.92, rateMin: 0.97, rateMax: 1.04 })) {
        return;
      }
      this.playFate();
    });
  }

  /** @param {'bleed'|'burn'|'poison'} status */
  playDot(status) {
    this._withContext((ctx, out) => {
      const key =
        status === 'burn' ? 'dotBurn' : status === 'poison' ? 'dotPoison' : 'dotBleed';
      if (this._playSample(ctx, out, key, { gain: 0.85, rateMin: 0.97, rateMax: 1.03 })) {
        return;
      }
      this.playHit(false);
    });
  }

  playFate() {
    this._withContext((ctx, out) => {
      if (this._playSample(ctx, out, 'cardFate', { gain: 0.9, rateMin: 0.97, rateMax: 1.03 })) {
        return;
      }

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
      if (this._playSample(ctx, out, 'timerTick', { gain: 0.78, rateMin: 0.98, rateMax: 1.02 })) {
        return;
      }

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
      const key = victory ? 'matchVictory' : 'matchDefeat';
      if (this._playSample(ctx, out, key, { gain: 0.95, rateMin: 1.0, rateMax: 1.0 })) {
        return;
      }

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
