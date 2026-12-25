/**
 * Online 1v1 Session, Chat Lobby & Peer Briefing Controller.
 * Extracted from DiceThroneApp to isolate WSS transport, SessionManager,
 * ChatLobbyDirectory, DuelLobbyUI, room sharing, and reconnect/briefing sync.
 */

import { getPresetById } from '../data/presets.js';
import { createRoomSpec } from '../net/room-codec.js';
import { WssMultiRelayTransport } from '../net/transport-wss.js';
import { SessionManager } from '../net/session-manager.js';
import { ChatLobbyDirectory } from '../net/chat-lobby.js';
import { DuelLobbyUI } from './duel-lobby.js';
import { escapeHtml } from './dom-utils.js';

export class OnlineController {
  constructor(deps) {
    this.deps = deps;

    this.transport = new WssMultiRelayTransport();
    this.session = null;
    this.chatInstance = null;
    this.reconnectInfo = { visible: false, canClaimWin: false, text: '' };
    this.waitingForPeerBriefing = false;
    this.briefingStartedAt = 0;
    this.briefingWaitInterval = null;
    this.briefingWaitRemainingSec = 0;

    const meta = this.deps.getMeta();
    this.lobbyUI = new DuelLobbyUI({
      onShare: () => {
        this.deps.sfx.playClick();
        this.handleShareRoom();
      },
      onCopyToken: () => {
        this.deps.sfx.playClick();
        this.handleCopyToken();
      },
      onLeave: () => {
        this.deps.sfx.playClick();
        this.deps.onLeaveRoom();
      },
      onPickHero: (heroId) => {
        this.deps.sfx.playClick();
        this.deps.tg.haptic('light');
        this.session?.pickHero(heroId);
      },
      onCreateOwnTable: () => {
        this.deps.sfx.playClick();
        this.startOnlineHost(this.deps.getSelectedPresetId());
      },
      onPlayAi: () => {
        this.deps.sfx.playClick();
        this.leaveRoom();
        this.deps.onPlayAi?.();
      },
      onRetryServerFull: () => {
        this.deps.sfx.playClick();
        const prevRoom = this.session?.room;
        const prevRole = this.session?.role;
        if (prevRoom && prevRole === 'P1') {
          this.session.hostRoom(prevRoom);
        } else if (prevRoom) {
          this.session.joinRoom(prevRoom);
        } else {
          this.startOnlineHost(this.deps.getSelectedPresetId());
        }
      },
    });

    this.chatLobby = new ChatLobbyDirectory({
      localUser: { id: meta.clientId, name: meta.displayName },
      onUpdate: (tables, status) => this.renderChatTables(tables, status),
    });
  }

  initSessionManager() {
    const meta = this.deps.getMeta();
    this.session = new SessionManager({
      transport: this.transport,
      saveStore: this.deps.saveStore,
      localUser: { id: meta.clientId, name: meta.displayName },
      appVersion: this.deps.appVersion || null,
      callbacks: {
        onNetStatus: () => {
          if (this.deps.isArenaActive()) this.deps.onRenderArena();
        },
        onLobbyUpdate: (info) => {
          this.lobbyUI.render(info);
          if (info.playersMeta?.[1]) {
            this.chatLobby.stopAdvertising();
          }
        },
        onEngineReady: (engine, info) => {
          this.deps.onEngineReady(engine, info);
        },
        onMatchLive: () => {
          this.chatLobby.stop();
          this.deps.onShowScreen('arena');
          this.deps.onRenderArena();
          this.clearPeerBriefingWait();
          if (!this.deps.isSpectator()) {
            this.session?.markBriefingReady?.();
          }
          this.deps.onRestartPhaseTimer();
        },
        onBriefingState: (info) => {
          if (info.bothReady) {
            const wasWaiting = this.waitingForPeerBriefing;
            this.clearPeerBriefingWait();
            if (wasWaiting && !this.deps.isBriefingActive()) {
              this.deps.onRestartPhaseTimer();
              this.deps.onShowToast('Оба игрока готовы — дуэль началась!');
              this.deps.onRenderArena();
            }
          }
        },
        onPreviewHold: (actor, held) => {
          if (actor !== this.deps.getLocalActor()) {
            this.deps.renderer.setRemotePreviewHeld(held);
            this.deps.onRenderArena();
          }
        },
        onChatMessage: (msg) => {
          this.deps.onRemoteChatMessage(msg);
        },
        onPeerReconnectState: (info) => {
          this.reconnectInfo = info;
          if (this.deps.els.btnClaimWin) {
            this.deps.els.btnClaimWin.style.display = info.canClaimWin ? 'inline-flex' : 'none';
          }
          this.deps.onRenderArena();
        },
        onVersionMismatch: (remoteV, localV) => {
          this.deps.onShowUpdateBanner?.(
            `Версия протокола соперника (v${remoteV}) не совпадает с вашей (v${localV}). Обновите игру.`
          );
        },
        onAppVersionMismatch: ({ localVersion, remoteVersion }) => {
          this.deps.onShowUpdateBanner?.(
            `Разные версии игры: у вас ${localVersion}, у соперника ${remoteVersion}. Обновите игру.`
          );
          this.deps.onShowToast(
            `Несовпадение версий (${localVersion} ≠ ${remoteVersion}) — нажмите «Обновить»`
          );
        },
        onServerFull: () => {
          this.chatLobby.stopAdvertising();
          this.deps.onShowToast('Онлайн-сервер переполнен (4029) — можно сыграть против AI');
        },
        onError: (msg) => this.deps.onShowToast(msg),
      },
    });
  }

  setLocalUser(user) {
    this.chatLobby.setLocalUser(user);
  }

  setChatInstance(chatInstance) {
    this.chatInstance = chatInstance || null;
  }

  handleResume() {
    this.session?.handleResume();
  }

  onHomeShown() {
    if (this.chatInstance) {
      this.renderChatTables(this.chatLobby.getTables(), this.chatLobby.status);
      this.chatLobby.start(this.chatInstance);
    }
  }

  stopChatLobby() {
    this.chatLobby.stop();
  }

  leaveRoom() {
    this.clearPeerBriefingWait();
    this.briefingStartedAt = 0;
    this.chatLobby.stopAdvertising();
    this.session?.leaveRoom();
    this.reconnectInfo = { visible: false, canClaimWin: false, text: '' };
  }

  renderChatTables(tables, status) {
    const box = this.deps.els.homeChatTables;
    if (!box) return;
    if (!this.chatInstance) {
      box.style.display = 'none';
      return;
    }
    box.style.display = 'flex';
    if (this.deps.els.homeChatTablesStatus) {
      if (tables.length > 0) {
        this.deps.els.homeChatTablesStatus.textContent = `активных: ${tables.length}`;
      } else if (status === 'online' || status === 'local') {
        this.deps.els.homeChatTablesStatus.textContent = 'онлайн';
      } else {
        this.deps.els.homeChatTablesStatus.textContent = 'подключение...';
      }
    }
    if (!this.deps.els.homeChatTablesList) return;
    if (!tables.length) {
      this.deps.els.homeChatTablesList.innerHTML =
        '<div class="chat-tables-empty">Пока нет открытых столов — создайте дуэль выше.</div>';
      return;
    }
    this.deps.els.homeChatTablesList.innerHTML = tables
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

  async startOnlineHost(presetId) {
    this.deps.onEnterOnlineMode();
    const spec = createRoomSpec(presetId);
    this.deps.onShowScreen('lobby');
    await this.session.hostRoom(spec);
    if (this.chatInstance) {
      await this.chatLobby.start(this.chatInstance);
      this.chatLobby.startAdvertising(spec);
    }
  }

  async joinOnlineRoom(spec) {
    this.chatLobby.stop();
    this.deps.onEnterOnlineMode();
    this.deps.onShowScreen('lobby');
    await this.session.joinRoom(spec);
  }

  async handleShareRoom() {
    if (!this.session?.room) return;
    const preset = getPresetById(this.session.room.presetId);
    const res = await this.deps.tg.shareChallenge(this.session.room.token, preset.name);
    if (res.method === 'clipboard') {
      this.deps.onShowToast('Ссылка-вызов скопирована в буфер!');
    }
  }

  async handleCopyToken() {
    if (!this.session?.room) return;
    const url = this.deps.tg.buildInviteUrl(this.session.room.token);
    try {
      await navigator.clipboard.writeText(url);
      this.deps.onShowToast('Ссылка дуэли скопирована');
    } catch {
      this.deps.onShowToast('Скопируйте код комнаты вручную');
    }
  }

  sendAction(type, payload) {
    return this.session.sendAction(type, payload);
  }

  sendPreviewHold(held) {
    this.session?.sendPreviewHold(held);
  }

  sendChat(text) {
    this.session?.sendChat(text);
  }

  sendTimeoutAuto(expected) {
    this.session?.sendTimeoutAuto(expected);
  }

  claimDisconnectWin() {
    this.session?.claimDisconnectWin();
  }

  markBriefingReady() {
    this.session?.markBriefingReady();
  }

  isBriefingBothReady() {
    return Boolean(this.session?.isBriefingBothReady?.());
  }

  setBriefingStartedAt(ts) {
    this.briefingStartedAt = ts;
  }

  startPeerBriefingWait() {
    clearInterval(this.briefingWaitInterval);
    this.waitingForPeerBriefing = true;
    if (!this.briefingStartedAt) this.briefingStartedAt = Date.now();
    this.deps.onStopClock();

    const updateWait = () => {
      const engine = this.deps.getEngine();
      if (!this.waitingForPeerBriefing || !engine) {
        this.clearPeerBriefingWait();
        return;
      }
      const st = engine.getState();
      if (st.seq > 2 || this.session?.isBriefingBothReady?.()) {
        this.clearPeerBriefingWait();
        this.deps.onRestartPhaseTimer();
        this.deps.onRenderArena();
        return;
      }
      const elapsedSec = Math.floor((Date.now() - this.briefingStartedAt) / 1000);
      const displayRem = Math.max(0, 60 - elapsedSec);
      this.briefingWaitRemainingSec = displayRem;

      // Safety valve (60s briefing + 3s network grace) so a player never stalls if peer vanishes
      if (elapsedSec >= 63) {
        this.clearPeerBriefingWait();
        this.session?.forceBriefingComplete?.();
        this.deps.onRestartPhaseTimer();
        this.deps.onShowToast('Время подготовки истекло — дуэль началась!');
        this.deps.onRenderArena();
        return;
      }
      this.deps.renderer.updateBriefingPauseTimer?.(displayRem);
    };

    updateWait();
    this.briefingWaitInterval = setInterval(updateWait, 250);
  }

  clearPeerBriefingWait() {
    clearInterval(this.briefingWaitInterval);
    this.briefingWaitInterval = null;
    this.waitingForPeerBriefing = false;
    this.briefingWaitRemainingSec = 0;
  }

  getBriefingPauseProps(isSpectator) {
    return this.waitingForPeerBriefing
      ? {
          active: true,
          remainingSec: this.briefingWaitRemainingSec,
          isSpectator,
        }
      : null;
  }
}
