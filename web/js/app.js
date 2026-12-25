/**
 * Main Application Orchestrator for DICE THRONE: ДУЭЛИ.
 * Coordinates Live 1v1 Online / vs AI / Hotseat, CP Tactical Cards,
 * Skill Book, Live E2EE Chat, Signature Spell Animations, SFX, TMA Bridge, and PWA SW.
 */

import { HERO_LIST, getHeroById } from './data/heroes.js';
import { getPresetById } from './data/presets.js';
import { getCardById } from './data/cards.js';
import { pickArenaForSeed } from './data/arenas.js';
import { AssetStore, svgIcon } from './assets/asset-store.js';
import { ACTION_TYPES, PHASES, createAction, getExpectedActor } from './engine/actions.js';
import { evaluateSkills } from './engine/combo-matcher.js';
import { GameEngine } from './engine/game-engine.js';
import { decideAiAction } from './engine/ai-bot.js';
import { TurnTimer } from './engine/clock.js';
import { createRoomSpec, decodeRoomToken } from './net/room-codec.js';
import { WssMultiRelayTransport } from './net/transport-wss.js';
import { SessionManager } from './net/session-manager.js';
import { ChatLobbyDirectory } from './net/chat-lobby.js';
import { ParticleFX } from './render/particles.js';
import { SceneRenderer } from './render/scene-renderer.js';
import { SoundEngine } from './audio/sfx.js';
import { CardInspector } from './ui/card-inspector.js';
import { DuelLobbyUI, renderHeroCardMarkup } from './ui/duel-lobby.js';
import { InteractiveTutorial } from './ui/tutorial.js';
import { escapeHtml } from './ui/dom-utils.js';
import { TelegramBridge } from './platform/telegram.js';
import { SaveStore } from './storage/save-store.js';

const APP_VERSION = 'v0.7.10';

class DiceThroneApp {
  constructor() {
    this.assets = new AssetStore();
    this.saveStore = new SaveStore();
    this.meta = this.saveStore.loadMeta();
    this.tg = new TelegramBridge();
    this.sfx = new SoundEngine();
    this.sfx.setMuted(this.meta.muted, { fromGesture: false });

    this.fx = new ParticleFX(document.getElementById('fx-canvas'));
    this.inspector = new CardInspector({ onClick: () => this.sfx.playClick() });
    this.tutorial = new InteractiveTutorial({ onClick: () => this.sfx.playClick() });
    this.turnTimer = new TurnTimer();
    this.briefingActive = false;
    this.waitingForPeerBriefing = false;
    this.briefingStartedAt = 0;
    this.briefingWaitInterval = null;
    this.briefingWaitRemainingSec = 0;

    this.mode = null; // 'ai' | 'hotseat' | 'online'
    this.selectedPresetId = this.meta.presetId || 'classic';
    this.engine = null;
    this.unsubEngine = null;
    this.playerNames = ['Вы', 'ИИ'];
    this.localActor = 0;
    this.isSpectator = false;
    this.hotseatPickStep = 0;
    this.hotseatPicks = [null, null];

    this.unreadChat = 0;
    this.aiTimer = null;
    this.clockInterval = null;
    this.lastTickSec = -1;
    this.toastTimer = null;
    this.spellBannerTimer = null;
    this.lastCombatAt = 0;
    this.cardShowcase = null;
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this._pendingDefenseShowcase = null;
    this._pendingEvasionShowcase = null;
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.showcaseUntil = 0;
    this._restartTimerAfterShowcases = false;
    this.dotQueue = [];
    this.dotTimer = null;
    this.dotPlaybackActive = false;
    this.visualStateOverride = null;
    this.activeDotBanner = null;
    this._restartTimerAfterDots = false;
    this._hotseatTurnToastAfterDots = null;
    this._pendingMatchEndState = null;
    this.pendingSwUpdate = false;
    this.reloadingSw = false;
    this.reconnectInfo = { visible: false, canClaimWin: false, text: '' };

    this.screens = {
      home: document.getElementById('screen-home'),
      pick: document.getElementById('screen-pick'),
      lobby: document.getElementById('screen-lobby'),
      arena: document.getElementById('screen-arena'),
    };

    this.els = {
      presetSwitch: document.getElementById('preset-switch'),
      btnModeOnline: document.getElementById('btn-mode-online'),
      btnModeAi: document.getElementById('btn-mode-ai'),
      btnModeHotseat: document.getElementById('btn-mode-hotseat'),
      btnHomeTutorial: document.getElementById('btn-home-tutorial'),
      inputJoinToken: document.getElementById('input-join-token'),
      btnJoinToken: document.getElementById('btn-join-token'),
      homeChatTables: document.getElementById('home-chat-tables'),
      homeChatTablesStatus: document.getElementById('home-chat-tables-status'),
      homeChatTablesList: document.getElementById('home-chat-tables-list'),
      homeStats: document.getElementById('home-stats'),
      homeVersion: document.getElementById('home-version'),
      btnHomeRefresh: document.getElementById('btn-home-refresh'),
      btnPickBack: document.getElementById('btn-pick-back'),
      pickTitle: document.getElementById('pick-title'),
      pickSubtitle: document.getElementById('pick-subtitle'),
      pickHeroCards: document.getElementById('pick-hero-cards'),
      btnClaimWin: document.getElementById('btn-claim-win'),
      modalMenu: document.getElementById('modal-menu'),
      btnMenuTutorial: document.getElementById('btn-menu-tutorial'),
      btnMenuSound: document.getElementById('btn-menu-sound'),
      btnMenuRefresh: document.getElementById('btn-menu-refresh'),
      btnMenuResign: document.getElementById('btn-menu-resign'),
      btnMenuHome: document.getElementById('btn-menu-home'),
      btnMenuClose: document.getElementById('btn-menu-close'),
      modalEnd: document.getElementById('modal-end'),
      endTitle: document.getElementById('end-title'),
      endSubtitle: document.getElementById('end-subtitle'),
      endStats: document.getElementById('end-stats'),
      btnEndRematch: document.getElementById('btn-end-rematch'),
      btnEndHome: document.getElementById('btn-end-home'),
      updateBanner: document.getElementById('update-banner'),
      btnUpdateReload: document.getElementById('btn-update-reload'),
      toast: document.getElementById('toast'),
      spellBanner: document.getElementById('spell-banner'),
      spellBannerTitle: document.getElementById('spell-banner-title'),
      spellBannerSub: document.getElementById('spell-banner-sub'),
    };

    this.renderer = new SceneRenderer({
      onRequestRender: () => this.renderArena(),
      onToggleHold: (held, locked) => {
        this.sfx.playHold(locked);
        this.tg.haptic('light');
        if (this.mode === 'online' && this.session) {
          this.session.sendPreviewHold(held);
        }
        this.renderArena();
      },
      onApplySkill: (skillId) => {
        this.sfx.playClick();
        this.renderer.cancelCardTargeting();
        this.dispatchPlayerAction(ACTION_TYPES.SELECT_SKILL, { skillId });
      },
      onPlayCard: (cardId, dieIndex, delta) => {
        this.dispatchPlayerAction(ACTION_TYPES.PLAY_CARD, { cardId, dieIndex, delta });
      },
      onInvalidCardTarget: (msg) => {
        this.tg.haptic('light');
        this.showToast(msg);
      },
      onPrimaryAction: (ctx) => this.handlePrimaryAction(ctx),
      onInspectSkill: (hero, skill) => {
        this.sfx.playClick();
        this.inspector.openSkill(hero, skill);
      },
      onInspectStatus: (statusId) => {
        this.sfx.playClick();
        this.inspector.openStatus(statusId);
      },
      onOpenBook: () => {
        this.sfx.playClick();
        this.renderer.closeEmoteBar();
        this.openSkillBook();
      },
      onOpenCards: () => {
        this.sfx.playClick();
        this.renderer.closeEmoteBar();
        if (this.renderer.activeCardId) {
          this.renderer.cancelCardTargeting();
          this.renderArena();
          return;
        }
        this.openCardsDrawer();
      },
      onOpenChat: () => {
        this.sfx.playClick();
        this.toggleEmoteBar();
      },
      onSendChat: (text) => {
        this.sfx.playClick();
        this.sendLocalChat(text);
      },
      onClearUnreadChat: () => {
        this.unreadChat = 0;
      },
      onDismissShowcase: () => this._dismissShowcases(),
      onOpenSettings: () => {
        this.sfx.playClick();
        this.renderer.closeEmoteBar();
        this.openSettingsModal();
      },
    });

    this.lobbyUI = new DuelLobbyUI({
      onShare: () => {
        this.sfx.playClick();
        this.handleShareRoom();
      },
      onCopyToken: () => {
        this.sfx.playClick();
        this.handleCopyToken();
      },
      onLeave: () => {
        this.sfx.playClick();
        this.goHome();
      },
      onPickHero: (heroId) => {
        this.sfx.playClick();
        this.tg.haptic('light');
        this.session?.pickHero(heroId);
      },
      onCreateOwnTable: () => {
        this.sfx.playClick();
        this.startOnlineHost();
      },
    });

    this.transport = new WssMultiRelayTransport();
    this.session = null;
    this.chatInstance = null;
    this.chatLobby = new ChatLobbyDirectory({
      localUser: { id: this.meta.clientId, name: this.meta.displayName },
      onUpdate: (tables, status) => this._renderChatTables(tables, status),
    });
  }

  async init() {
    const cameFromRefresh = this._stripRefreshParamFromUrl();
    await this.assets.init(APP_VERSION);

    // Self-heal if WebView served a stale cached index.html while server has a newer appVersion
    const serverVer = this.assets.manifest?.appVersion;
    if (serverVer && serverVer !== APP_VERSION) {
      const guardKey = `dtl_auto_upgraded_${serverVer}`;
      let alreadyTried = false;
      try {
        alreadyTried = sessionStorage.getItem(guardKey) === '1';
        if (!alreadyTried) sessionStorage.setItem(guardKey, '1');
      } catch {
        // ignore restricted sessionStorage
      }
      if (!alreadyTried) {
        await this.forceHardRefresh();
        return;
      }
    }

    // Overwrite WebView HTTP disk cache for clean './' URL once per release so reopening never rolls back
    this._warmHttpShellCacheOnce(cameFromRefresh);

    const tgInfo = await this.tg.init({
      onDeactivated: () => this.sfx.suspend(),
      onActivated: () => {
        this.sfx.unlock();
        this.session?.handleResume();
      },
    });

    if (tgInfo.user) {
      this.meta.clientId = tgInfo.user.id;
      this.meta.displayName = tgInfo.user.name;
      this.saveStore.saveMeta(this.meta);
      this.chatLobby.setLocalUser({ id: this.meta.clientId, name: this.meta.displayName });
    }
    this.chatInstance = tgInfo.chatInstance || null;

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.mode === 'online') {
        this.session?.handleResume();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.tutorial.isOpen()) {
        this.tutorial.close(true);
      } else if (this.renderer.isEmoteBarOpen()) {
        this.renderer.closeEmoteBar();
        this.renderArena();
      } else if (this.inspector.isOpen()) {
        this.inspector.close();
      } else if (this.els.modalMenu.classList.contains('open')) {
        this.els.modalMenu.classList.remove('open');
      } else if (this.renderer.activeCardId) {
        this.renderer.cancelCardTargeting();
        this.renderArena();
      }
    });

    this._initSessionManager();
    this._bindHomeEvents();
    this._registerServiceWorker();
    this._renderHomeMeta();

    if (tgInfo.startParam) {
      const spec = decodeRoomToken(tgInfo.startParam);
      if (spec) {
        await this.joinOnlineRoom(spec);
        return;
      }
    }

    this.showScreen('home');
  }

  _initSessionManager() {
    this.session = new SessionManager({
      transport: this.transport,
      saveStore: this.saveStore,
      localUser: { id: this.meta.clientId, name: this.meta.displayName },
      callbacks: {
        onNetStatus: () => {
          if (this.screens.arena.classList.contains('active')) this.renderArena();
        },
        onLobbyUpdate: (info) => {
          this.lobbyUI.render(info);
          if (info.playersMeta?.[1]) {
            this.chatLobby.stopAdvertising();
          }
        },
        onEngineReady: (engine, meta) => {
          this.localActor = meta.localActor ?? 0;
          this.isSpectator = meta.role === 'Spectator';
          this.playerNames = [
            meta.playersMeta[0]?.name || 'Игрок 1',
            meta.playersMeta[1]?.name || 'Игрок 2',
          ];
          this._attachEngine(engine);
        },
        onMatchLive: () => {
          this.chatLobby.stop();
          this.showScreen('arena');
          this.renderArena();
          this._clearPeerBriefingWait();
          if (!this.isSpectator) {
            this.session?.markBriefingReady?.();
          }
          this._restartPhaseTimer();
        },
        onBriefingState: (info) => {
          if (info.bothReady) {
            const wasWaiting = this.waitingForPeerBriefing;
            this._clearPeerBriefingWait();
            if (wasWaiting && !this.briefingActive) {
              this._restartPhaseTimer();
              this.showToast('Оба игрока готовы — дуэль началась!');
              this.renderArena();
            }
          }
        },
        onPreviewHold: (actor, held) => {
          if (actor !== this.localActor) {
            this.renderer.setRemotePreviewHeld(held);
            this.renderArena();
          }
        },
        onChatMessage: (msg) => {
          if (!this.renderer.isEmoteBarOpen()) {
            this.unreadChat += 1;
          }
          this.renderer.showSpeechBubble('right', msg.text);
          this.renderArena();
        },
        onPeerReconnectState: (info) => {
          this.reconnectInfo = info;
          this.els.btnClaimWin.style.display = info.canClaimWin ? 'inline-flex' : 'none';
          this.renderArena();
        },
        onVersionMismatch: (remoteV, localV) => {
          this.showToast(`Версия протокола соперника (v${remoteV}) не совпадает с вашей (v${localV}).`);
        },
        onError: (msg) => this.showToast(msg),
      },
    });
  }

  _bindHomeEvents() {
    this.els.homeVersion.textContent = APP_VERSION;

    this.els.presetSwitch.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.sfx.playClick();
        this.selectedPresetId = btn.dataset.presetId;
        this.meta.presetId = this.selectedPresetId;
        this.saveStore.saveMeta(this.meta);
        this._renderHomeMeta();
      });
    });

    this.els.btnModeOnline.addEventListener('click', () => {
      this.sfx.playClick();
      this.startOnlineHost();
    });
    this.els.btnModeAi.addEventListener('click', () => {
      this.sfx.playClick();
      this.startOfflinePick('ai');
    });
    this.els.btnModeHotseat.addEventListener('click', () => {
      this.sfx.playClick();
      this.startOfflinePick('hotseat');
    });
    this.els.btnHomeTutorial?.addEventListener('click', () => {
      this.sfx.playClick();
      this.openHomeTutorial();
    });

    this.els.btnJoinToken.addEventListener('click', () => {
      this.sfx.playClick();
      const raw = (this.els.inputJoinToken.value || '').trim();
      const extracted = raw.includes('startapp=')
        ? new URLSearchParams(raw.split('?')[1] || '').get('startapp') || raw
        : raw;
      const spec = decodeRoomToken(extracted);
      if (!spec) {
        this.showToast('Неверный код комнаты');
        return;
      }
      this.joinOnlineRoom(spec);
    });

    this.els.homeChatTablesList?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-join-table-token]');
      if (!btn) return;
      const spec = decodeRoomToken(btn.dataset.joinTableToken || '');
      if (!spec) {
        this.showToast('Стол уже недействителен');
        return;
      }
      this.sfx.playClick();
      this.joinOnlineRoom(spec);
    });

    this.els.btnPickBack.addEventListener('click', () => {
      this.sfx.playClick();
      this.goHome();
    });
    this.els.btnClaimWin.addEventListener('click', () => {
      this.sfx.playClick();
      this.session?.claimDisconnectWin();
    });

    this.els.btnMenuSound.addEventListener('click', () => {
      this.meta.muted = !this.meta.muted;
      this.sfx.setMuted(this.meta.muted, { fromGesture: true });
      if (!this.meta.muted) this.sfx.playClick();
      this.saveStore.saveMeta(this.meta);
      this._updateSoundMenuBtn();
    });
    this.els.btnMenuClose.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalMenu.classList.remove('open');
    });
    this.els.btnMenuHome.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalMenu.classList.remove('open');
      this.goHome();
    });
    this.els.btnMenuTutorial.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalMenu.classList.remove('open');
      this.openTutorialManual();
    });
    this.els.btnHomeRefresh?.addEventListener('click', () => {
      this.sfx.playClick();
      this.forceHardRefresh();
    });
    this.els.btnMenuRefresh?.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalMenu.classList.remove('open');
      this.forceHardRefresh();
    });
    this.els.btnMenuResign.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalMenu.classList.remove('open');
      if (!this.isSpectator && this.engine) {
        this.dispatchPlayerAction(ACTION_TYPES.RESIGN, {});
      }
    });

    this.els.btnEndHome.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalEnd.classList.remove('open');
      this.goHome();
    });
    this.els.btnEndRematch.addEventListener('click', () => {
      this.sfx.playClick();
      this.els.modalEnd.classList.remove('open');
      if (this.mode === 'ai') this.startOfflinePick('ai');
      else if (this.mode === 'hotseat') this.startOfflinePick('hotseat');
      else if (this.mode === 'online') this.startOnlineHost();
    });

    this.els.btnUpdateReload.addEventListener('click', () => this.forceHardRefresh());
  }

  /** Remove temporary `?_r=...` cache-bust param after hard refresh so URL stays clean for sharing. */
  _stripRefreshParamFromUrl() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('_r')) {
        url.searchParams.delete('_r');
        window.history.replaceState(null, '', url.toString());
        return true;
      }
    } catch {
      // ignore history errors in restricted WebViews
    }
    return false;
  }

  /**
   * Overwrite browser/WebView HTTP disk cache for clean entry URLs (`./`, `./index.html`, `./sw.js`)
   * using `{ cache: 'reload' }` (unlike `no-store`, `reload` replaces stale max-age=600 entries).
   */
  async _refreshHttpShellCache() {
    try {
      await Promise.allSettled([
        fetch('./', { cache: 'reload' }),
        fetch('./index.html', { cache: 'reload' }),
        fetch('./sw.js', { cache: 'reload' }),
      ]);
    } catch {
      // ignore offline errors
    }
  }

  _warmHttpShellCacheOnce(force = false) {
    const key = 'dtl_http_warmed_ver';
    try {
      if (!force && localStorage.getItem(key) === APP_VERSION) return;
    } catch {
      // ignore storage errors
    }
    this._refreshHttpShellCache().then(() => {
      try {
        localStorage.setItem(key, APP_VERSION);
      } catch {
        // ignore storage errors
      }
    });
  }

  /** Clear SW caches + unregister stale SW + overwrite HTTP shell cache + reload (works in Telegram WebView). */
  async forceHardRefresh() {
    this.showToast('Обновляем игру...');
    try {
      try {
        localStorage.removeItem('dtl_http_warmed_ver');
      } catch {
        // ignore storage errors
      }
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.unregister()));
      }
      await this._refreshHttpShellCache();
    } catch {
      // ignore storage/SW errors
    }
    const url = new URL(window.location.href);
    url.searchParams.set('_r', String(Date.now()));
    window.location.replace(url.toString());
  }

  _updateSoundMenuBtn() {
    this.els.btnMenuSound.textContent = this.meta.muted ? 'Звук: Выкл' : 'Звук: Вкл';
  }

  _renderHomeMeta() {
    this.els.presetSwitch.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.presetId === this.selectedPresetId);
    });
    const st = this.meta.stats || { wins: 0, losses: 0 };
    this.els.homeStats.textContent = `Побед: ${st.wins} · Поражений: ${st.losses}`;
  }

  _renderChatTables(tables, status) {
    const box = this.els.homeChatTables;
    if (!box) return;
    if (!this.chatInstance) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';
    if (this.els.homeChatTablesStatus) {
      if (tables.length > 0) {
        this.els.homeChatTablesStatus.textContent = `активных: ${tables.length}`;
      } else if (status === 'online' || status === 'local') {
        this.els.homeChatTablesStatus.textContent = 'онлайн';
      } else {
        this.els.homeChatTablesStatus.textContent = 'подключение...';
      }
    }
    if (!this.els.homeChatTablesList) return;
    if (!tables.length) {
      this.els.homeChatTablesList.innerHTML =
        '<div class="chat-tables-empty">Пока нет открытых столов — создайте дуэль выше.</div>';
      return;
    }
    this.els.homeChatTablesList.innerHTML = tables
      .map((t) => {
        const preset = getPresetById(t.presetId);
        return `
          <div class="chat-table-row">
            <div class="chat-table-meta">
              <span class="chat-table-host">${escapeHtml(t.hostName)}</span>
              <span class="chat-table-preset">${escapeHtml(preset.name)} · ${preset.hp} HP · ${preset.turnSeconds}с</span>
            </div>
            <button type="button" class="btn btn-amber btn-sm" data-join-table-token="${escapeHtml(t.token)}">Войти</button>
          </div>
        `;
      })
      .join('');
  }

  showScreen(name) {
    Object.entries(this.screens).forEach(([k, el]) => {
      el.classList.toggle('active', k === name);
    });
    if (name !== 'arena') {
      this.sfx.setAmbient('tavern');
    }
    if (name === 'home' && this.chatInstance) {
      this._renderChatTables(this.chatLobby.getTables(), this.chatLobby.status);
      this.chatLobby.start(this.chatInstance);
    }
    this.tg.setBackButton(name !== 'home', () => {
      if (this.tutorial.isOpen()) this.tutorial.close(true);
      else if (this.renderer.isEmoteBarOpen()) {
        this.renderer.closeEmoteBar();
        this.renderArena();
      } else if (this.inspector.isOpen()) this.inspector.close();
      else if (this.els.modalMenu.classList.contains('open')) this.els.modalMenu.classList.remove('open');
      else if (name === 'arena') this.openSettingsModal();
      else this.goHome();
    });
    this.fx.resize();
  }

  goHome() {
    clearTimeout(this.aiTimer);
    this._stopClock();
    this._clearShowcases();
    this._clearDotPlayback();
    this._clearPeerBriefingWait();
    this.renderer.closeEmoteBar();
    this.briefingActive = false;
    this.briefingStartedAt = 0;
    this.tutorial.close(false);
    this.chatLobby.stopAdvertising();
    this.session?.leaveRoom();
    if (this.unsubEngine) {
      this.unsubEngine();
      this.unsubEngine = null;
    }
    this.engine = null;
    this.mode = null;
    this.unreadChat = 0;
    this.reconnectInfo = { visible: false, canClaimWin: false, text: '' };
    this.els.modalEnd.classList.remove('open');
    this.els.modalMenu.classList.remove('open');
    this._renderHomeMeta();
    this.showScreen('home');

    if (this.pendingSwUpdate && !this.reloadingSw) {
      this.reloadingSw = true;
      window.location.reload();
    }
  }

  // =================== OFFLINE (AI / HOTSEAT) ===================

  startOfflinePick(mode) {
    this.chatLobby.stop();
    this.mode = mode;
    this.isSpectator = false;
    this.localActor = 0;
    this.hotseatPickStep = 0;
    this.hotseatPicks = [null, null];
    this._renderPickScreen();
    this.showScreen('pick');
  }

  _renderPickScreen() {
    if (this.mode === 'ai') {
      this.els.pickTitle.textContent = 'Дуэль против AI';
      this.els.pickSubtitle.textContent = 'Выберите класс — ИИ возьмёт второго чемпиона.';
    } else {
      this.els.pickTitle.textContent =
        this.hotseatPickStep === 0 ? 'Игрок 1: выбор класса' : 'Игрок 2: выбор класса';
      this.els.pickSubtitle.textContent =
        this.hotseatPickStep === 0
          ? 'Первый дуэлянт выбирает чемпиона'
          : 'Передайте экран второму дуэлянту';
    }

    this.els.pickHeroCards.innerHTML = HERO_LIST.map((h) => renderHeroCardMarkup(h, false, false)).join('');
    this.els.pickHeroCards.querySelectorAll('.hero-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        const heroId = btn.dataset.heroId;
        this.sfx.playClick();
        this.tg.haptic('light');
        if (this.mode === 'ai') {
          const others = HERO_LIST.filter((h) => h.id !== heroId);
          const aiHero = others[Math.floor(Math.random() * others.length)]?.id || 'paladin';
          this._startLocalMatch(heroId, aiHero, [this.meta.displayName || 'Вы', 'ИИ-Страж']);
        } else {
          this.hotseatPicks[this.hotseatPickStep] = heroId;
          if (this.hotseatPickStep === 0) {
            this.hotseatPickStep = 1;
            this._renderPickScreen();
          } else {
            this._startLocalMatch(this.hotseatPicks[0], this.hotseatPicks[1], ['Игрок1', 'Игрок2']);
          }
        }
      });
    });
  }

  _startLocalMatch(p0Hero, p1Hero, names) {
    this.playerNames = names;
    this.unreadChat = 0;
    let lastArenaId = null;
    try {
      lastArenaId = sessionStorage.getItem('dtl_last_arena') || null;
    } catch {
      // ignore
    }
    let seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    for (let attempt = 0; attempt < 8; attempt++) {
      if (!lastArenaId || pickArenaForSeed(seed).id !== lastArenaId) break;
      seed = ((seed + 0x9e3779b9) ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    }
    const chosenArena = pickArenaForSeed(seed);
    try {
      sessionStorage.setItem('dtl_last_arena', chosenArena.id);
    } catch {
      // ignore
    }
    const engine = new GameEngine({
      matchSeed: seed,
      presetId: this.selectedPresetId,
      firstPlayer: 0,
    });
    this._attachEngine(engine);
    engine.applyAction(createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: p0Hero }));
    engine.applyAction(createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: p1Hero }));
    this.showScreen('arena');
    this.renderArena();
    this._restartPhaseTimer();
    this._scheduleAiIfNeeded();
  }

  /**
   * Give each player 60 seconds at match start to explore rules, hero skills,
   * and CP cards (with an instant Skip button). In Hotseat, runs for P1 then P2.
   */
  _startMatchBriefing() {
    if (!this.engine) return;
    const st = this.engine.getState();
    const queue = [];

    if (this.mode === 'hotseat') {
      queue.push({
        actor: 0,
        heroId: st.players[0].heroId,
        playerLabel: `${this.playerNames[0] || 'Игрок 1'} · Подготовка (1/2)`,
        nextCtaLabel: 'К Игроку 2',
      });
      queue.push({
        actor: 1,
        heroId: st.players[1].heroId,
        playerLabel: `${this.playerNames[1] || 'Игрок 2'} · Подготовка (2/2)`,
        nextCtaLabel: 'В бой!',
      });
    } else {
      const actor = this.mode === 'online' ? this.localActor ?? 0 : 0;
      queue.push({
        actor,
        heroId: st.players[actor].heroId,
        playerLabel: `${this.playerNames[actor] || 'Игрок'} · Подготовка`,
        nextCtaLabel: 'В бой!',
      });
    }

    this.briefingActive = true;
    this.briefingStartedAt = Date.now();
    this._clearPeerBriefingWait();
    this._stopClock();
    clearTimeout(this.aiTimer);

    const runNext = () => {
      if (!this.engine || !this.screens.arena.classList.contains('active')) {
        this.briefingActive = false;
        this._clearPeerBriefingWait();
        return;
      }
      const next = queue.shift();
      if (!next) {
        this.briefingActive = false;
        if (this.mode === 'online' && this.session && !this.isSpectator) {
          this.session.markBriefingReady();
          if (!this.session.isBriefingBothReady()) {
            this._startPeerBriefingWait();
            this.renderArena();
            return;
          }
        }
        this._clearPeerBriefingWait();
        this._restartPhaseTimer();
        this.renderArena();
        this._scheduleAiIfNeeded();
        return;
      }
      this.tutorial.open({
        heroId: next.heroId,
        playerLabel: next.playerLabel,
        nextCtaLabel: next.nextCtaLabel,
        durationSec: 60,
        onTickSound: () => this.sfx.playTick(),
        onDone: () => runNext(),
      });
    };

    runNext();
  }

  _isBriefingPaused() {
    return this.briefingActive || this.waitingForPeerBriefing;
  }

  _startPeerBriefingWait() {
    clearInterval(this.briefingWaitInterval);
    this.waitingForPeerBriefing = true;
    if (!this.briefingStartedAt) this.briefingStartedAt = Date.now();
    this._stopClock();

    const updateWait = () => {
      if (!this.waitingForPeerBriefing || !this.engine) {
        this._clearPeerBriefingWait();
        return;
      }
      const st = this.engine.getState();
      if (st.seq > 2 || this.session?.isBriefingBothReady?.()) {
        this._clearPeerBriefingWait();
        this._restartPhaseTimer();
        this.renderArena();
        return;
      }
      const elapsedSec = Math.floor((Date.now() - this.briefingStartedAt) / 1000);
      const displayRem = Math.max(0, 60 - elapsedSec);
      this.briefingWaitRemainingSec = displayRem;

      // Safety valve (60s briefing + 3s network grace) so a player never stalls if peer vanishes
      if (elapsedSec >= 63) {
        this._clearPeerBriefingWait();
        this.session?.forceBriefingComplete?.();
        this._restartPhaseTimer();
        this.showToast('Время подготовки истекло — дуэль началась!');
        this.renderArena();
        return;
      }
      this.renderer.updateBriefingPauseTimer?.(displayRem);
    };

    updateWait();
    this.briefingWaitInterval = setInterval(updateWait, 250);
  }

  _clearPeerBriefingWait() {
    clearInterval(this.briefingWaitInterval);
    this.briefingWaitInterval = null;
    this.waitingForPeerBriefing = false;
    this.briefingWaitRemainingSec = 0;
  }

  openHomeTutorial() {
    this.tutorial.open({
      heroId: HERO_LIST[0]?.id || 'berserker',
      playerLabel: 'Инструкция и герои',
      nextCtaLabel: 'Закрыть',
      durationSec: 0,
      allowHeroSwitch: true,
    });
  }

  openTutorialManual() {
    if (!this.engine) {
      this.openHomeTutorial();
      return;
    }
    const st = this.engine.getState();
    const persp = this._currentPerspective(st);
    const heroId = st.players[persp]?.heroId;
    if (!heroId) return;
    this.tutorial.open({
      heroId,
      playerLabel: `${this.playerNames[persp] || 'Игрок'} · Справка`,
      nextCtaLabel: 'Вернуться в бой',
      durationSec: 0,
      allowHeroSwitch: true,
    });
  }

  // =================== ONLINE 1v1 ===================

  async startOnlineHost() {
    this.mode = 'online';
    this.unreadChat = 0;
    const spec = createRoomSpec(this.selectedPresetId);
    this.showScreen('lobby');
    await this.session.hostRoom(spec);
    if (this.chatInstance) {
      await this.chatLobby.start(this.chatInstance);
      this.chatLobby.startAdvertising(spec);
    }
  }

  async joinOnlineRoom(spec) {
    this.chatLobby.stop();
    this.mode = 'online';
    this.unreadChat = 0;
    this.showScreen('lobby');
    await this.session.joinRoom(spec);
  }

  async handleShareRoom() {
    if (!this.session?.room) return;
    const preset = getPresetById(this.session.room.presetId);
    const res = await this.tg.shareChallenge(this.session.room.token, preset.name);
    if (res.method === 'clipboard') {
      this.showToast('Ссылка-вызов скопирована в буфер!');
    }
  }

  async handleCopyToken() {
    if (!this.session?.room) return;
    const url = this.tg.buildInviteUrl(this.session.room.token);
    try {
      await navigator.clipboard.writeText(url);
      this.showToast('Ссылка дуэли скопирована');
    } catch {
      this.showToast('Скопируйте код комнаты вручную');
    }
  }

  // =================== DRAWERS (BOOK / CARDS / CHAT / SETTINGS) ===================

  openSkillBook() {
    if (!this.engine) return;
    const state = this.engine.getState();
    const persp = this._currentPerspective(state);
    this.inspector.openSkillBook({
      state,
      selfIdx: persp,
      canAct: this._canLocalAct(state),
      onApplySkill: (skillId) => this.dispatchPlayerAction(ACTION_TYPES.SELECT_SKILL, { skillId }),
    });
  }

  openCardsDrawer() {
    if (!this.engine) return;
    const state = this.engine.getState();
    const persp = this._currentPerspective(state);
    this.inspector.openCardsDrawer({
      state,
      selfIdx: persp,
      canAct: this._canLocalAct(state),
      isPaused: this._isBriefingPaused(),
      onSelectCard: (cardId) => {
        const card = getCardById(cardId);
        if (!card) return;
        if (!card.needsDie) {
          this.dispatchPlayerAction(ACTION_TYPES.PLAY_CARD, { cardId });
        } else {
          this.renderer.startCardTargeting(cardId);
          this.renderArena();
        }
      },
    });
  }

  sendLocalChat(text) {
    this.renderer.showSpeechBubble('left', text);
    if (this.mode === 'online') {
      this.session?.sendChat(text);
    }
    this.renderArena();
  }

  toggleEmoteBar() {
    if (!this.engine) return;
    if (this.isSpectator) {
      this.showToast('В режиме зрителя реакции недоступны');
      return;
    }
    this.unreadChat = 0;
    this.renderer.toggleEmoteBar();
    this.tg.haptic('light');
    this.renderArena();
  }

  openSettingsModal() {
    this._updateSoundMenuBtn();
    this.els.modalMenu.classList.add('open');
  }

  // =================== ENGINE EVENTS & GAMEPLAY LOOP ===================

  _attachEngine(engine) {
    if (this.unsubEngine) this.unsubEngine();
    this.engine = engine;
    this._clearShowcases();
    this._clearDotPlayback();
    this.renderer.resetTurnSelection();
    this.unsubEngine = engine.subscribe((evt) => this._onEngineEvent(evt));
  }

  _clearDotPlayback() {
    clearTimeout(this.dotTimer);
    this.dotTimer = null;
    this.dotQueue = [];
    this.dotPlaybackActive = false;
    this.visualStateOverride = null;
    this.activeDotBanner = null;
    this._restartTimerAfterDots = false;
    this._hotseatTurnToastAfterDots = null;
    this._pendingMatchEndState = null;
  }

  _enqueueUpkeepDot(payload) {
    if (!this.dotPlaybackActive) {
      this.dotPlaybackActive = true;
      this._stopClock();
      clearTimeout(this.aiTimer);
      this.dotQueue.push(payload);
      if (this._isEvasionBlockingTurn()) {
        // Wait until the visible Evasion die finishes before ticking start-of-turn DoTs
        return;
      }
      this.visualStateOverride = {
        actor: payload.actor,
        hp: payload.hpBefore,
        statuses: payload.statusesBefore ? { ...payload.statusesBefore } : null,
      };
      this.activeDotBanner = null;
      // Distinct pause after strike before start-of-turn DoT (Poison / Burn / Bleed) ticks
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 1150);
    } else {
      this.dotQueue.push(payload);
    }
  }

  _playNextDotTick() {
    if (!this.engine || !this.dotPlaybackActive) {
      this._clearDotPlayback();
      return;
    }
    const dot = this.dotQueue.shift();
    if (!dot) {
      this._finishDotPlayback();
      return;
    }

    const state = this.engine.getState();
    const persp = this._currentPerspective(state);
    const targetX = dot.actor === persp ? 0.25 : 0.75;
    const color =
      dot.status === 'burn'
        ? '#f97316'
        : dot.status === 'poison'
          ? '#4ade80'
          : '#e03e4b';
    const label =
      dot.status === 'burn'
        ? `-${dot.damage} ОЖОГ`
        : dot.status === 'poison'
          ? `-${dot.damage} ЯД`
          : `-${dot.damage} КРОВ.`;
    const banner =
      dot.status === 'burn'
        ? `НАЧАЛО ХОДА • ОЖОГ -${dot.damage} HP`
        : dot.status === 'poison'
          ? `НАЧАЛО ХОДА • ЯД -${dot.damage} HP`
          : `НАЧАЛО ХОДА • КРОВОТЕЧЕНИЕ -${dot.damage} HP`;

    this.visualStateOverride = {
      actor: dot.actor,
      hp: dot.hpAfter,
      statuses: dot.statusesAfter ? { ...dot.statusesAfter } : null,
    };
    this.activeDotBanner = banner;
    this.renderArena();

    this.fx.burst(targetX, 0.14, color, 22);
    this.fx.floatText(targetX, 0.16, label, color, false);
    this.sfx.playDot(dot.status);
    if (dot.damage > 0 && this.engine) {
      const targetHeroId = this.engine.peekState()?.players?.[dot.actor]?.heroId;
      if (targetHeroId) {
        this.sfx.playHurt(targetHeroId, dot.hpAfter <= 0 ? 'ko' : 'light', 120);
      }
    }
    this.tg.haptic('light');

    if (this.dotQueue.length > 0) {
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 750);
    } else {
      this.dotTimer = setTimeout(() => this._finishDotPlayback(), 600);
    }
  }

  _finishDotPlayback() {
    const pendingEnd = this._pendingMatchEndState;
    const restartTimer = this._restartTimerAfterDots;
    const hotseatToast = this._hotseatTurnToastAfterDots;
    this._clearDotPlayback();

    if (pendingEnd) {
      this._handleMatchEnd(pendingEnd);
      this.renderArena();
      return;
    }
    if (restartTimer) {
      this._restartPhaseTimer();
    }
    if (hotseatToast) {
      this.showToast(hotseatToast);
    }
    this.renderArena();
    this._scheduleAiIfNeeded();
  }

  _clearShowcases() {
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.cardShowcase = null;
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this._pendingDefenseShowcase = null;
    this._pendingEvasionShowcase = null;
    this.showcaseUntil = 0;
    this._restartTimerAfterShowcases = false;
    if (!this.dotPlaybackActive) {
      this.visualStateOverride = null;
    }
  }

  _isEvasionBlockingTurn() {
    return Boolean(this.evasionShowcase || this._pendingEvasionShowcase);
  }

  _dismissShowcases() {
    if (!this.cardShowcase && !this.defenseShowcase && !this.evasionShowcase) return;
    if (this.cardShowcase && this._pendingDefenseShowcase) {
      // Advance immediately from card showcase to defense showcase
      clearTimeout(this.showcaseTimer);
      this.cardShowcase = null;
      const nextDef = this._pendingDefenseShowcase;
      this._pendingDefenseShowcase = null;
      this._activateDefenseShowcase(nextDef, this._pendingEvasionShowcase ? 1850 : 2800);
      this.renderArena();
      return;
    }
    if (this.cardShowcase && this._pendingEvasionShowcase) {
      clearTimeout(this.showcaseTimer);
      this.cardShowcase = null;
      const nextEv = this._pendingEvasionShowcase;
      this._pendingEvasionShowcase = null;
      this._activateEvasionShowcase(nextEv);
      return;
    }
    if (this.defenseShowcase && this._pendingEvasionShowcase) {
      clearTimeout(this.showcaseTimer);
      this.defenseShowcase = null;
      const nextEv = this._pendingEvasionShowcase;
      this._pendingEvasionShowcase = null;
      this._activateEvasionShowcase(nextEv);
      return;
    }
    if (this.evasionShowcase) {
      this._finishEvasionShowcase();
      return;
    }
    this._clearShowcases();
    this.renderArena();
    this._scheduleAiIfNeeded();
  }

  _activateCardShowcase(data, durationMs) {
    clearTimeout(this.showcaseTimer);
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this.cardShowcase = data;
    this.showcaseUntil = Date.now() + durationMs;
    this.showcaseTimer = setTimeout(() => {
      this.cardShowcase = null;
      if (this._pendingDefenseShowcase) {
        const nextDef = this._pendingDefenseShowcase;
        this._pendingDefenseShowcase = null;
        this._activateDefenseShowcase(nextDef, this._pendingEvasionShowcase ? 1850 : 2800);
      } else if (this._pendingEvasionShowcase) {
        const nextEv = this._pendingEvasionShowcase;
        this._pendingEvasionShowcase = null;
        this._activateEvasionShowcase(nextEv);
        return;
      } else {
        this.showcaseUntil = 0;
      }
      this.renderArena();
      this._scheduleAiIfNeeded();
    }, durationMs);
  }

  _activateDefenseShowcase(data, durationMs = 2800) {
    clearTimeout(this.showcaseTimer);
    this.defenseShowcase = data;
    this.showcaseUntil = Date.now() + durationMs;
    const indices = data.dice.map((_, i) => i);
    this.renderer.markDiceRolled(indices);
    this.showcaseTimer = setTimeout(() => {
      this.defenseShowcase = null;
      if (this._pendingEvasionShowcase) {
        const nextEv = this._pendingEvasionShowcase;
        this._pendingEvasionShowcase = null;
        this._activateEvasionShowcase(nextEv);
        return;
      }
      this.showcaseUntil = 0;
      this.renderArena();
      this._scheduleAiIfNeeded();
    }, durationMs);
  }

  _activateEvasionShowcase(evData) {
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.cardShowcase = null;
    this.defenseShowcase = null;
    const durationMs = evData.goesToDefense ? 2150 : 2500;
    this.evasionShowcase = { ...evData, revealed: false };
    this.showcaseUntil = Date.now() + durationMs;
    this.renderer.markDiceRolled([0]);
    this.sfx.playDiceRoll(1);
    this.tg.haptic('medium');
    this.renderArena();

    this.evasionRevealTimer = setTimeout(() => {
      this._revealEvasionOutcome();
    }, 720);

    this.showcaseTimer = setTimeout(() => {
      this._finishEvasionShowcase();
    }, durationMs);
  }

  _revealEvasionOutcome() {
    if (!this.evasionShowcase || this.evasionShowcase.revealed) return;
    clearTimeout(this.evasionRevealTimer);
    this.evasionRevealTimer = null;
    this.evasionShowcase.revealed = true;

    if (this.dotPlaybackActive && this.dotQueue.length > 0) {
      const firstDot = this.dotQueue[0];
      this.visualStateOverride = {
        actor: firstDot.actor,
        hp: firstDot.hpBefore,
        statuses: firstDot.statusesBefore ? { ...firstDot.statusesBefore } : null,
      };
    } else {
      this.visualStateOverride = null;
    }

    if (this.engine && this.evasionShowcase.combatPayload) {
      this._playCombatImpact(this.evasionShowcase.combatPayload, this.engine.getState());
    } else if (this.engine && this.evasionShowcase.goesToDefense) {
      // Evasion missed -> proceeding to Defense Roll
      const state = this.engine.getState();
      const persp = this._currentPerspective(state);
      const defX = this.evasionShowcase.defender === persp ? 0.25 : 0.75;
      this.fx.floatText(defX, 0.18, `УКЛ. × (${this.evasionShowcase.roll})`, '#c4b5fd', false);
      this.sfx.playClick();
    }

    if (this._pendingMatchEndState && !this.dotPlaybackActive) {
      const endState = this._pendingMatchEndState;
      this._pendingMatchEndState = null;
      this._handleMatchEnd(endState);
    }

    this.renderArena();
  }

  _finishEvasionShowcase() {
    if (this.evasionShowcase && !this.evasionShowcase.revealed) {
      this._revealEvasionOutcome();
    }
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.evasionShowcase = null;
    this.showcaseUntil = 0;

    if (this.dotPlaybackActive && this.dotQueue.length > 0 && !this.dotTimer) {
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 550);
      this.renderArena();
      return;
    }

    const restartTimer = this._restartTimerAfterShowcases;
    const hotseatToast = this._hotseatTurnToastAfterDots;
    this._restartTimerAfterShowcases = false;
    if (!this.dotPlaybackActive) {
      this._hotseatTurnToastAfterDots = null;
      this.visualStateOverride = null;
    }

    if (restartTimer && !this.dotPlaybackActive) {
      this._restartPhaseTimer();
    }
    if (hotseatToast && !this.dotPlaybackActive) {
      this.showToast(hotseatToast);
    }
    this.renderArena();
    this._scheduleAiIfNeeded();
  }

  _formatCombatBreakdown(combat) {
    if (!combat) return '';
    if (combat.skillId === 'breather') {
      return `Передышка: +${combat.cpGained} CP${combat.attackerHeal ? `, +${combat.attackerHeal} HP` : ''}`;
    }
    const parts = [];
    if (combat.rawDamage > 0) {
      let math = `Атака ${combat.rawDamage}`;
      if (combat.evaded) {
        math += ` → УКЛОНЕНИЕ (куб ${combat.evadeRoll})`;
      } else {
        if (combat.evadeRoll != null) {
          math += ` (Укл. × ${combat.evadeRoll})`;
        }
        if (combat.unblockable) {
          math += ' (неблок.)';
        } else if (combat.blocked > 0) {
          math += ` − ${combat.blocked} блок`;
        } else {
          math += ' − 0 блок';
        }
        if (combat.armorMitigated > 0) {
          math += ` − ${combat.armorMitigated} Броня`;
        }
        math += ` = ${combat.finalDamage} ур.`;
      }
      parts.push(math);
    }
    if (combat.counterDamage > 0) parts.push(`Ответка -${combat.counterDamage}`);
    if (combat.defenderHeal > 0) parts.push(`Защ. +${combat.defenderHeal} HP`);
    if (combat.attackerHeal > 0) parts.push(`Хил +${combat.attackerHeal} HP`);
    if (combat.cpGained > 0) parts.push(`+${combat.cpGained} CP`);
    return parts.join(' · ') || 'Эффект применён';
  }

  _currentPerspective(state) {
    if (this.mode === 'hotseat') {
      const expected = getExpectedActor(state);
      return expected !== null ? expected : 0;
    }
    return this.localActor ?? 0;
  }

  _canLocalAct(state) {
    if (
      this.isSpectator ||
      this._isBriefingPaused() ||
      this.dotPlaybackActive ||
      this._isEvasionBlockingTurn()
    ) {
      return false;
    }
    const expected = getExpectedActor(state);
    if (expected === null) return false;
    return (
      this.mode === 'hotseat' ||
      (this.mode === 'ai' && expected === 0) ||
      (this.mode === 'online' && expected === this.localActor)
    );
  }

  _onEngineEvent(evt) {
    const { type, payload, state } = evt;
    const persp = this._currentPerspective(state);

    if (type === 'TURN_STARTED') {
      this.renderer.resetTurnSelection();
      if (this.dotPlaybackActive) {
        this._restartTimerAfterDots = true;
        if (this.mode === 'hotseat') {
          this._hotseatTurnToastAfterDots = `Ход: ${this.playerNames[payload.activePlayer]}`;
        }
      } else if (this._isEvasionBlockingTurn()) {
        this._restartTimerAfterShowcases = true;
        if (this.mode === 'hotseat') {
          this._hotseatTurnToastAfterDots = `Ход: ${this.playerNames[payload.activePlayer]}`;
        }
      } else {
        this._restartPhaseTimer();
        if (this.mode === 'hotseat') {
          this.showToast(`Ход: ${this.playerNames[payload.activePlayer]}`);
        }
      }
    } else if (type === 'UPKEEP_DOT') {
      this._enqueueUpkeepDot(payload);
    } else if (type === 'DICE_ROLLED') {
      if (this.dotPlaybackActive) this._clearDotPlayback();
      if (this.cardShowcase || this.defenseShowcase || this._isEvasionBlockingTurn()) {
        this._clearShowcases();
      }
      this.renderer.markDiceRolled(payload.rolledIndices);
      this.sfx.playDiceRoll(payload.rolledIndices.length);
      this.tg.haptic('medium');
    } else if (type === 'CARD_PLAYED') {
      if (this.dotPlaybackActive) this._clearDotPlayback();
      if (this._isEvasionBlockingTurn()) this._clearShowcases();
      this.sfx.playFate();
      this.tg.haptic('medium');
      this.fx.burst(0.5, 0.36, '#c084fc', 24);
      this.fx.floatText(0.5, 0.34, payload.cardName.toUpperCase(), '#f3e8ff', false);

      if (payload.dieIndex !== undefined && payload.oldVal != null && payload.newVal != null) {
        this.renderer.markDiceRolled([payload.dieIndex]);
        if (payload.cardId === 'reroll_one') this.sfx.playDiceRoll(1);
        const offHero = getHeroById(payload.offenseHeroId);
        let statusSuffix = '';
        let tone = 'card';
        if (payload.outcome === 'disrupted') {
          statusSuffix = ` · «${payload.disruptedName}» сорвано!`;
          tone = 'disrupted';
        } else if (payload.outcome === 'survived') {
          statusSuffix = ` · «${payload.survivedName}» устояло!`;
          tone = 'survived';
        }
        const text = `Куб #${payload.dieIndex + 1}: ${payload.oldVal} (${payload.oldFaceLabel}) → ${payload.newVal} (${payload.newFaceLabel})${statusSuffix}`;
        this._activateCardShowcase(
          {
            hero: offHero,
            dice: payload.diceSnapshot,
            dieIndex: payload.dieIndex,
            oldVal: payload.oldVal,
            newVal: payload.newVal,
            cardName: payload.cardName,
            text,
            tone,
          },
          payload.inReaction ? 2100 : 1700
        );
      } else if (payload.cardId === 'aegis_ward') {
        this.fx.playSpellAnimation('defense_block', { fromY: 0.16, toY: 0.16 });
        this.showToast(`«${payload.cardName}»: получена Броня (-50% урона)`);
      }
    } else if (type === 'SKILL_DISRUPTED') {
      this.showToast(`Умение «${payload.disruptedName}» сорвано! Кубы врага зафиксированы.`);
      this._restartPhaseTimer();
    } else if (type === 'REACTION_OPENED') {
      this.tg.haptic('warning');
      this._restartPhaseTimer();
    } else if (type === 'EVASION_ROLLED') {
      // Visible 3D Evasion die roll happens BEFORE Defense Roll!
      const defHero = getHeroById(state.players[payload.defender].heroId);
      const goesToDefense = !payload.evaded && !payload.unblockable;
      this.visualStateOverride = {
        actor: payload.defender,
        hp: state.players[payload.defender].hp,
        statuses: payload.statusesBefore ? { ...payload.statusesBefore } : null,
      };
      this._stopClock();
      clearTimeout(this.aiTimer);

      const evData = {
        hero: defHero,
        defender: payload.defender,
        roll: payload.roll,
        evaded: Boolean(payload.evaded),
        goesToDefense,
        damageAvoided: payload.incomingDamage,
        finalDamage: payload.incomingDamage,
        skillName: payload.skillName,
        combatPayload: null,
      };

      if (this.cardShowcase) {
        this._pendingEvasionShowcase = evData;
      } else {
        this._activateEvasionShowcase(evData);
      }
    } else if (type === 'DEFENSE_OPENED') {
      if (this._isEvasionBlockingTurn()) {
        this._restartTimerAfterShowcases = true;
      } else {
        this._restartPhaseTimer();
      }
    } else if (type === 'DEFENSE_ROLLED') {
      if (this._isEvasionBlockingTurn()) this._clearShowcases();
      this.sfx.playDiceRoll(payload.dice.length);
      if (payload.outcome.block > 0) {
        this.sfx.playBlock();
        this.fx.playSpellAnimation('defense_block', { fromY: 0.25, toY: 0.25 });
      }
      const defHero = getHeroById(state.players[payload.defender].heroId);
      const fireGained = (payload.outcome.selfStatuses || []).filter((s) => s.id === 'fire_mastery').length;
      this._pendingDefenseShowcase = {
        hero: defHero,
        dice: payload.dice.slice(),
        outcome: payload.outcome,
        summaryText: `Защита: блок ${payload.outcome.block}${payload.outcome.counter ? ` · ответка ${payload.outcome.counter}` : ''}${payload.outcome.heal ? ` · +${payload.outcome.heal} HP` : ''}${payload.outcome.cp ? ` · +${payload.outcome.cp} CP` : ''}${fireGained ? ` · +${fireGained} Огонь` : ''}`,
      };
    } else if (type === 'COMBAT_RESOLVED') {
      this.lastCombatAt = Date.now();
      const breakdown = this._formatCombatBreakdown(payload);

      // Attach combat outcome to the active/pending Evasion showcase (when evasion dodged or attack was unblockable)
      const activeEv = this.evasionShowcase || this._pendingEvasionShowcase;
      if (activeEv && !activeEv.goesToDefense) {
        activeEv.combatPayload = payload;
        activeEv.finalDamage = payload.finalDamage;
        activeEv.damageAvoided = payload.evadeDamageAvoided || payload.rawDamage;
        if (this.visualStateOverride && this.visualStateOverride.actor === payload.defender) {
          this.visualStateOverride.hp = payload.defenderHpBefore;
        }
      } else {
        if (this._pendingDefenseShowcase) {
          this._pendingDefenseShowcase.summaryText = breakdown;
          if (!this.cardShowcase) {
            const defData = this._pendingDefenseShowcase;
            this._pendingDefenseShowcase = null;
            this._activateDefenseShowcase(defData, 2800);
          }
        }
        this._playCombatImpact(payload, state);
      }
    } else if (type === 'MATCH_ENDED') {
      this._clearPeerBriefingWait();
      this._stopClock();
      if (this.dotPlaybackActive || this._isEvasionBlockingTurn()) {
        this._pendingMatchEndState = state;
      } else {
        this._handleMatchEnd(state);
      }
    }

    this.renderArena();
    this._scheduleAiIfNeeded();
  }

  _playCombatImpact(payload, state) {
    const persp = this._currentPerspective(state);
    const defIsLeft = payload.defender === persp;
    const defX = defIsLeft ? 0.25 : 0.75;
    const atkX = defIsLeft ? 0.75 : 0.25;
    const atkHero = getHeroById(state.players[payload.attacker].heroId);
    const breakdown = this._formatCombatBreakdown(payload);

    this.fx.playSpellAnimation(payload.skillId, {
      fromY: 0.44,
      toY: 0.14,
      ultimate: payload.ultimate,
    });

    this.showSpellBanner({
      title: payload.skillName,
      sub: breakdown,
      crestIcon: atkHero ? atkHero.crestIcon : 'ui-crown',
      theme: atkHero ? atkHero.theme : 'berserker',
      ultimate: payload.ultimate,
    });

    if (payload.evaded) {
      this.fx.playSpellAnimation('evade', { fromY: 0.16, toY: 0.16 });
      this.fx.floatText(defX, 0.16, 'УКЛОНЕНИЕ!', '#c084fc', false);
      this.sfx.playEvade();
    } else {
      const defHeroId = state.players[payload.defender].heroId;
      const atkHeroId = state.players[payload.attacker].heroId;
      if (payload.evadeRoll != null && payload.unblockable) {
        this.fx.floatText(defX, 0.22, `УКЛ. × (${payload.evadeRoll})`, '#c4b5fd', false);
      }
      if (atkHeroId && payload.skillId) {
        this.sfx.playSkill(atkHeroId, payload.skillId, Boolean(payload.ultimate));
      }
      if (payload.finalDamage > 0) {
        const isBig = payload.ultimate || payload.finalDamage >= 8;
        this.fx.floatText(
          defX,
          0.16,
          `-${payload.finalDamage} HP`,
          payload.ultimate ? '#ff7a84' : '#f4d282',
          isBig
        );
        const defHpAfter = state.players[payload.defender].hp;
        const defSev =
          defHpAfter <= 0 ? 'ko' : payload.ultimate || payload.finalDamage >= 7 ? 'heavy' : 'light';
        this.sfx.playHurt(defHeroId, defSev, 180);
        if (isBig) {
          this.fx.shake(this.screens.arena);
          this.tg.haptic('heavy');
        } else {
          this.tg.haptic('medium');
        }
      } else if (payload.blocked > 0 || payload.armorMitigated > 0) {
        this.fx.floatText(defX, 0.16, 'БЛОК!', '#7dd3fc', false);
        this.sfx.playBlock();
      }
    }

    if (payload.counterDamage > 0) {
      this.fx.floatText(atkX, 0.16, `-${payload.counterDamage} ОТВ.`, '#fb923c', false);
      const atkHeroId = state.players[payload.attacker].heroId;
      const atkHpAfter = state.players[payload.attacker].hp;
      if (atkHeroId) {
        this.sfx.playHurt(
          atkHeroId,
          atkHpAfter <= 0 ? 'ko' : payload.counterDamage >= 7 ? 'heavy' : 'light',
          360
        );
      }
    }
    if (payload.attackerHeal > 0) {
      this.fx.burst(atkX, 0.14, '#2fd67c', 16);
      this.fx.floatText(atkX, 0.14, `+${payload.attackerHeal} HP`, '#6ee7b7', false);
    }
  }

  dispatchPlayerAction(type, payload = {}) {
    if (!this.engine || this.isSpectator) return;
    if (this._isBriefingPaused() && type !== ACTION_TYPES.RESIGN) return;
    const state = this.engine.getState();

    if (this.mode === 'online') {
      const res = this.session.sendAction(type, payload);
      if (!res.ok) this.showToast(`Действие недоступно (${res.reason})`);
      return;
    }

    const actor =
      type === ACTION_TYPES.RESIGN
        ? this._currentPerspective(state)
        : getExpectedActor(state);
    if (actor === null) return;
    if (this.mode === 'ai' && actor !== 0 && type !== ACTION_TYPES.RESIGN) return;

    const action = createAction(state.seq + 1, actor, type, payload);
    const res = this.engine.applyAction(action);
    if (!res.ok) this.showToast(`Нельзя выполнить (${res.reason})`);
  }

  handlePrimaryAction({ held }) {
    if (!this.engine || this.isSpectator) return;
    if (this.renderer.activeCardId) {
      this.renderer.cancelCardTargeting();
    }
    if (this.cardShowcase || this.defenseShowcase) {
      this._clearShowcases();
    }
    const state = this.engine.getState();

    if (state.phase === PHASES.MATCH_END) {
      this.sfx.playClick();
      this.els.modalEnd.classList.add('open');
      return;
    }
    if (state.phase === PHASES.REACTION_WINDOW) {
      this.sfx.playClick();
      this.dispatchPlayerAction(ACTION_TYPES.PASS_REACTION, {});
      return;
    }
    if (state.phase === PHASES.DEFENSE_ROLL) {
      this.dispatchPlayerAction(ACTION_TYPES.ROLL_DEFENSE, {});
      return;
    }
    if (state.phase === PHASES.OFFENSE_ROLL) {
      if (state.dice.length < 5) {
        this.dispatchPlayerAction(ACTION_TYPES.ROLL_DICE, {
          held: [false, false, false, false, false],
        });
        return;
      }
      if (held.some((h) => !h)) {
        this.dispatchPlayerAction(ACTION_TYPES.ROLL_DICE, { held });
        return;
      }
      // All 5 held -> apply strongest matched skill or breather
      const hero = getHeroById(state.players[state.activePlayer].heroId);
      const best = evaluateSkills(hero, state.dice)
        .filter((e) => e.matched)
        .sort((a, b) => b.score - a.score)[0];
      this.dispatchPlayerAction(ACTION_TYPES.SELECT_SKILL, {
        skillId: best ? best.skill.id : 'breather',
      });
      return;
    }
    if (state.phase === PHASES.SKILL_SELECT) {
      const hero = getHeroById(state.players[state.activePlayer].heroId);
      const best = evaluateSkills(hero, state.dice)
        .filter((e) => e.matched)
        .sort((a, b) => b.score - a.score)[0];
      this.dispatchPlayerAction(ACTION_TYPES.SELECT_SKILL, {
        skillId: best ? best.skill.id : 'breather',
      });
    }
  }

  _scheduleAiIfNeeded() {
    clearTimeout(this.aiTimer);
    if (this._isBriefingPaused() || this.dotPlaybackActive || this._isEvasionBlockingTurn()) return;
    if (this.mode !== 'ai' || !this.engine) return;
    const st = this.engine.getState();
    if (st.phase === PHASES.MATCH_END) return;
    if (getExpectedActor(st) !== 1) return;

    const baseDelay = Date.now() - this.lastCombatAt < 900 ? 1250 : 650;
    const showcaseWait = this.showcaseUntil > Date.now() ? this.showcaseUntil - Date.now() + 260 : 0;
    const delayMs = Math.max(baseDelay, showcaseWait);
    this.aiTimer = setTimeout(() => {
      if (!this.engine || this.mode !== 'ai') return;
      const cur = this.engine.getState();
      if (getExpectedActor(cur) !== 1) return;
      const action = decideAiAction(cur, 1);
      if (action) {
        if (action.type === ACTION_TYPES.ROLL_DICE && action.payload?.held) {
          this.renderer.setRemotePreviewHeld(action.payload.held);
        }
        this.engine.applyAction(action);
      }
    }, delayMs);
  }

  _restartPhaseTimer() {
    this._stopClock();
    if (this._isBriefingPaused()) return;
    if (!this.engine) return;
    const state = this.engine.getState();
    if (state.phase === PHASES.MATCH_END || state.phase === PHASES.HERO_PICK) return;

    const preset = getPresetById(state.presetId);
    const sec =
      state.phase === PHASES.REACTION_WINDOW
        ? preset.reactionSeconds
        : preset.turnSeconds;
    this.turnTimer.start(sec, Date.now(), this.mode === 'online' ? 1800 : 200);
    this.lastTickSec = sec;
    if (typeof this.renderer.updateTimer === 'function') {
      this.renderer.updateTimer(
        this.turnTimer.sample(Date.now(), false),
        state.phase === PHASES.REACTION_WINDOW && !this.cardShowcase && !this.defenseShowcase
      );
    }

    this.clockInterval = setInterval(() => {
      if (!this.engine) return;
      const cur = this.engine.peekState();
      if (cur.phase === PHASES.MATCH_END) {
        this._stopClock();
        return;
      }
      const isLocalTurn = this._canLocalAct(cur);
      const sample = this.turnTimer.sample(Date.now(), !isLocalTurn);
      if (
        isLocalTurn &&
        sample.remainingSec <= 5 &&
        sample.remainingSec > 0 &&
        sample.remainingSec !== this.lastTickSec
      ) {
        this.lastTickSec = sample.remainingSec;
        this.sfx.playTick();
        this.tg.haptic('light');
      }

      if (sample.expired && !this.turnTimer.firedTimeout) {
        this.turnTimer.firedTimeout = true;
        if (isLocalTurn) {
          this.renderer.cancelCardTargeting();
          this.inspector.close();
          this.dispatchPlayerAction(ACTION_TYPES.TIMEOUT_AUTO, {});
          return;
        }
        // In Online 1v1, if remote peer froze past grace buffer, advance deterministically
        if (this.mode === 'online' && !this.isSpectator && this.session) {
          const expected = getExpectedActor(cur);
          if (expected !== null) {
            this.session.sendTimeoutAuto(expected);
            return;
          }
        }
      }

      const displaySample = this.turnTimer.sample(Date.now(), false);
      const inReaction =
        cur.phase === PHASES.REACTION_WINDOW && !this.cardShowcase && !this.defenseShowcase;
      if (typeof this.renderer.updateTimer === 'function') {
        this.renderer.updateTimer(displaySample, inReaction);
      } else {
        this.renderArena();
      }
    }, 250);
  }

  _stopClock() {
    clearInterval(this.clockInterval);
    this.clockInterval = null;
    this.turnTimer.stop();
  }

  _handleMatchEnd(state) {
    const persp = this._currentPerspective(state);
    const myWon = !state.draw && state.winner === persp;

    if (!this.isSpectator && this.mode !== 'hotseat') {
      if (state.draw) this.meta.stats.draws = (this.meta.stats.draws || 0) + 1;
      else if (myWon) this.meta.stats.wins = (this.meta.stats.wins || 0) + 1;
      else this.meta.stats.losses = (this.meta.stats.losses || 0) + 1;
      this.saveStore.saveMeta(this.meta);
    }

    this.sfx.playMatchEnd(myWon);
    this.tg.haptic(myWon ? 'success' : 'error');

    const p0 = state.players[0];
    const p1 = state.players[1];
    const h0 = getHeroById(p0.heroId);
    const h1 = getHeroById(p1.heroId);

    if (state.draw) {
      this.els.endTitle.textContent = 'Ничья!';
      this.els.endSubtitle.textContent = 'Оба чемпиона пали в одном обмене ударами.';
    } else if (this.isSpectator || this.mode === 'hotseat') {
      this.els.endTitle.textContent = `Победа: ${this.playerNames[state.winner]}`;
      this.els.endSubtitle.textContent =
        state.endReason === 'RESIGN' ? 'Соперник сдался.' : 'Решающий удар завершил дуэль.';
    } else {
      this.els.endTitle.textContent = myWon ? 'Победа!' : 'Поражение';
      this.els.endSubtitle.textContent = myWon
        ? 'Трон кубов принадлежит вам!'
        : 'Судьба отвернулась — возьмите реванш!';
    }

    const safeName0 = escapeHtml(this.playerNames[0]);
    const safeName1 = escapeHtml(this.playerNames[1]);
    this.els.endStats.innerHTML = `
      <div class="stat-box"><span>${safeName0} (${escapeHtml(h0.name)})</span><strong>Урон: ${p0.stats.damageDealt} · Блок: ${p0.stats.damageBlocked}</strong></div>
      <div class="stat-box"><span>${safeName1} (${escapeHtml(h1.name)})</span><strong>Урон: ${p1.stats.damageDealt} · Блок: ${p1.stats.damageBlocked}</strong></div>
      <div class="stat-box"><span>Карты / Ульты (${escapeHtml(h0.name)})</span><strong>Карт: ${p0.stats.cardsPlayed} · Ульт: ${p0.stats.ultimates}</strong></div>
      <div class="stat-box"><span>Карты / Ульты (${escapeHtml(h1.name)})</span><strong>Карт: ${p1.stats.cardsPlayed} · Ульт: ${p1.stats.ultimates}</strong></div>
    `;

    setTimeout(() => {
      if (this.engine && this.engine.getState().phase === PHASES.MATCH_END) {
        this.els.modalEnd.classList.add('open');
      }
    }, 750);
  }

  renderArena() {
    if (!this.engine) return;
    const state = this.engine.getState();
    const perspective = this._currentPerspective(state);

    const activeArena = pickArenaForSeed(state.matchSeed);
    this.sfx.setAmbient(activeArena.id);
    const activeHeroIds = [state.players[0]?.heroId, state.players[1]?.heroId].filter(Boolean);
    if (activeHeroIds.length) this.sfx.preloadHeroes(activeHeroIds);

    this.renderer.render({
      state,
      perspective,
      names: this.playerNames,
      isSpectator: this.isSpectator,
      canAct: this._canLocalAct(state),
      timerSample: this.turnTimer.sample(Date.now(), false),
      isTelegram: this.tg.isTelegram,
      mode: this.mode,
      unreadChat: this.unreadChat,
      reconnectInfo: this.reconnectInfo,
      briefingPause: this.waitingForPeerBriefing
        ? {
            active: true,
            remainingSec: this.briefingWaitRemainingSec,
            isSpectator: this.isSpectator,
          }
        : null,
      cardShowcase: this.cardShowcase,
      defenseShowcase: this.defenseShowcase,
      evasionShowcase: this.evasionShowcase,
      visualStateOverride: this.visualStateOverride,
      activeDotBanner: this.activeDotBanner,
      dotPlaybackActive: this.dotPlaybackActive,
      evasionBlocking: this._isEvasionBlockingTurn(),
    });
  }

  showSpellBanner({ title, sub, crestIcon, theme, ultimate }) {
    const el = this.els.spellBanner;
    if (!el) return;
    el.dataset.theme = theme || 'berserker';
    el.classList.toggle('ultimate', Boolean(ultimate));
    this.els.spellBannerTitle.innerHTML = `${svgIcon(crestIcon)}<span>${title}</span>`;
    this.els.spellBannerSub.textContent = sub || '';
    el.classList.add('visible');
    clearTimeout(this.spellBannerTimer);
    this.spellBannerTimer = setTimeout(() => {
      el.classList.remove('visible');
    }, ultimate ? 1550 : 1200);
  }

  showToast(text) {
    this.els.toast.textContent = text;
    this.els.toast.classList.add('visible');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => {
      this.els.toast.classList.remove('visible');
    }, 2600);
  }

  _registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker
      .register(`./sw.js?v=${encodeURIComponent(APP_VERSION)}`, { updateViaCache: 'none' })
      .then((reg) => reg.update().catch(() => {}))
      .catch(() => {});

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      // Only reload when upgrading from an older SW controller, not on initial claim after hard refresh
      if (!hadController || this.reloadingSw) return;
      const inLiveDuel =
        this.mode === 'online' &&
        this.engine &&
        this.engine.getState().phase !== PHASES.MATCH_END;
      if (inLiveDuel) {
        this.pendingSwUpdate = true;
        this.els.updateBanner.classList.add('visible');
      } else {
        this.reloadingSw = true;
        window.location.reload();
      }
    });
  }
}

const app = new DiceThroneApp();
app.init();
