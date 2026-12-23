/**
 * Live 1v1 Session Manager over serverless TransportAdapter.
 * Handles P1/P2/Spectator roles, Commit-Reveal matchSeed & blind hero pick,
 * idempotent handshake retries (immune to relay packet reordering/drops),
 * action sync, stateHash validation, heartbeat, and localStorage reconnect.
 */

import { ACTION_TYPES, PHASES, createAction } from '../engine/actions.js';
import { createCommit, randomHex, verifyCommit } from '../engine/commit-reveal.js';
import { deriveMatchSeed } from '../engine/rng.js';
import { GameEngine } from '../engine/game-engine.js';
import { PROTOCOL_VERSION } from './room-codec.js';

export class SessionManager {
  /**
   * @param {{ transport: object, saveStore: object, localUser: { id: string, name: string }, callbacks: object }} opts
   */
  constructor({ transport, saveStore, localUser, callbacks }) {
    this.transport = transport;
    this.saveStore = saveStore;
    this.localUser = localUser;
    this.cb = callbacks;

    this.room = null;
    this.role = null; // 'P1' | 'P2' | 'Spectator'
    this.localActor = null; // 0 | 1 | null
    this.playersMeta = [null, null]; // [{ id, name }, { id, name }]
    this.spectatorIds = new Set();
    this.spectatorCount = 0;

    this.msgCounter = 0;
    this.engine = null;
    this.actionLog = [];

    // Commit-Reveal state for matchSeed
    this.localNonce = null;
    this.localSeedCommit = null;
    this.remoteSeedCommit = null;
    this.remoteNonce = null;
    this.pendingRemoteSeedReveal = null;
    this.seedRevealedSent = false;
    this.matchSeed = null;

    // Commit-Reveal state for blind hero pick
    this.localHeroCommit = null;
    this.remoteHeroCommit = null;
    this.remoteHeroReveal = null;
    this.pendingRemoteHeroReveal = null;
    this.heroRevealSent = false;

    // Pre-match 60s briefing readiness sync (P1 & P2)
    this.briefingReady = [false, false];

    // Heartbeat & reconnect tracking
    this.lastPeerSeen = 0;
    this.heartbeatTimer = null;
    this.handshakeTimer = null;
    this.disconnectStartedAt = 0;
    this.netStatus = 'connecting';
    this.connectedRelays = 0;

    this._unsubMsg = this.transport.onMessage((env) => this._onEnvelope(env));
    this._unsubStatus = this.transport.onStatus((info) => {
      this.netStatus = info.status;
      this.connectedRelays = info.connectedRelays || 0;
      this.cb.onNetStatus?.(info);
      if ((info.status === 'online' || info.status === 'local') && this.room) {
        this._sendHello();
        if (this.engine) {
          this._send('SYNC_REQ', { lastSeq: this.engine.getState().seq });
        }
      }
      this._notifyLobby();
    });
  }

  /**
   * Host creates a new room (role = P1).
   * @param {object} roomSpec
   */
  async hostRoom(roomSpec) {
    this._resetSessionState();
    this.room = roomSpec;
    this.role = 'P1';
    this.localActor = 0;
    this.playersMeta[0] = { id: this.localUser.id, name: this.localUser.name };

    this.localNonce = randomHex(16);
    this.localSeedCommit = await createCommit({ nonce: this.localNonce });

    await this.transport.connect(roomSpec);
    this._startLoops();
    this._sendHello();
    this._notifyLobby();
  }

  /**
   * Join an existing room via `startapp` token (restores cache if returning, else claims P2 or Spectator).
   * @param {object} roomSpec
   */
  async joinRoom(roomSpec) {
    this._resetSessionState();
    this.room = roomSpec;

    const cached = this.saveStore.loadMatch(roomSpec.roomId, this.localUser.id);
    if (cached && cached.localUserId === this.localUser.id) {
      this.role = cached.role;
      this.localActor = cached.role === 'P1' ? 0 : cached.role === 'P2' ? 1 : null;
      this.playersMeta = cached.playersMeta || [null, null];
      this.matchSeed = cached.matchSeed || null;
      this.actionLog = cached.actionLog || [];
      if (this.matchSeed !== null) {
        this._rebuildEngineFromLog();
      }
      await this.transport.connect(roomSpec);
      this._startLoops();
      this._sendHello();
      if (this.engine) {
        this._send('SYNC_REQ', { lastSeq: this.engine.getState().seq });
      }
      this._notifyLobby();
      return;
    }

    this.localNonce = randomHex(16);
    this.localSeedCommit = await createCommit({ nonce: this.localNonce });

    await this.transport.connect(roomSpec);
    this._startLoops();
    this._sendHello();
    this._notifyLobby();
  }

  /** Local player picks hero (blind Commit-Reveal in online mode). */
  async pickHero(heroId) {
    if (this.localActor === null || !this.room || this.localHeroCommit) return;
    this.localHeroCommit = await createCommit({ heroId });
    this._send('HERO_COMMIT', {
      actor: this.localActor,
      commitHash: this.localHeroCommit.hash,
    });
    this._tryRevealHero();
    this._notifyLobby();
  }

  /** Send a gameplay action (validated locally first, then applied & broadcast). */
  sendAction(type, payload = {}) {
    if (!this.engine || this.localActor === null) return { ok: false, reason: 'NO_ENGINE' };
    const nextSeq = this.engine.peekState().seq + 1;
    const action = createAction(nextSeq, this.localActor, type, payload);
    const res = this.engine.applyAction(action);
    if (!res.ok) return res;

    this.actionLog.push(action);
    if (this.engine.peekState().seq > 2 && !(this.briefingReady[0] && this.briefingReady[1])) {
      this.briefingReady = [true, true];
      this._notifyBriefingState();
    }
    this._persistMatch();
    this._send('ACTION', { action, stateHash: res.stateHash });
    return res;
  }

  /**
   * Advance a stalled remote peer's turn via deterministic TIMEOUT_AUTO after grace buffer elapses.
   * @param {0|1} expectedActor
   */
  sendTimeoutAuto(expectedActor) {
    if (!this.engine || this.localActor === null) return { ok: false, reason: 'NO_ENGINE' };
    if (expectedActor !== 0 && expectedActor !== 1) return { ok: false, reason: 'BAD_ACTOR' };
    const nextSeq = this.engine.peekState().seq + 1;
    const action = createAction(nextSeq, expectedActor, ACTION_TYPES.TIMEOUT_AUTO, {});
    const res = this.engine.applyAction(action);
    if (!res.ok) return res;

    this.actionLog.push(action);
    if (this.engine.peekState().seq > 2 && !(this.briefingReady[0] && this.briefingReady[1])) {
      this.briefingReady = [true, true];
      this._notifyBriefingState();
    }
    this._persistMatch();
    this._send('ACTION', { action, stateHash: res.stateHash });
    return res;
  }

  /** Mark local player as done with pre-match briefing and notify peer. */
  markBriefingReady() {
    if (!this.room || this.localActor === null) return;
    this.briefingReady[this.localActor] = true;
    this._send('BRIEFING_READY', { actor: this.localActor });
    this._notifyBriefingState();
  }

  /** Safety valve: force briefing completion locally (e.g., after 60s+grace cap). */
  forceBriefingComplete() {
    if (this.briefingReady[0] && this.briefingReady[1]) return;
    this.briefingReady = [true, true];
    this._notifyBriefingState();
  }

  /** Whether both players finished briefing (or match already progressed past seq 2). */
  isBriefingBothReady() {
    if (this.engine && this.engine.getState().seq > 2) return true;
    return Boolean(this.briefingReady[0] && this.briefingReady[1]);
  }

  getBriefingState() {
    const bothReady = this.isBriefingBothReady();
    const localReady =
      this.localActor === null ? true : Boolean(this.briefingReady[this.localActor]);
    const peerReady =
      this.localActor === null ? bothReady : Boolean(this.briefingReady[1 - this.localActor]);
    return {
      bothReady,
      localReady,
      peerReady,
      ready: this.briefingReady.slice(),
    };
  }

  _notifyBriefingState() {
    this.cb.onBriefingState?.(this.getBriefingState());
  }

  /** Broadcast ephemeral dice hold preview without incrementing seq. */
  sendPreviewHold(held) {
    if (!this.room || this.localActor === null) return;
    this._send('PREVIEW_HOLD', { actor: this.localActor, held });
  }

  /** Broadcast live E2EE chat message in online duel room. */
  sendChat(text) {
    if (!this.room || !text) return;
    this._send('CHAT', { sender: this.localUser.name, text: String(text).slice(0, 120) });
  }

  /** Handle app returning from background in Telegram WebView. */
  handleResume() {
    if (!this.room) return;
    this._sendHello();
    if (this.engine) {
      this._send('SYNC_REQ', { lastSeq: this.engine.getState().seq });
    }
  }

  /** Claim technical win if peer stayed disconnected past countdown. */
  claimDisconnectWin() {
    if (!this.engine || this.localActor === null) return;
    const opp = 1 - this.localActor;
    const nextSeq = this.engine.getState().seq + 1;
    const action = createAction(nextSeq, opp, ACTION_TYPES.RESIGN, {});
    const res = this.engine.applyAction(action);
    if (res.ok) {
      this.actionLog.push(action);
      this._persistMatch();
      this._send('ACTION', { action, stateHash: res.stateHash });
    }
  }

  leaveRoom() {
    this._stopLoops();
    this.transport.close();
    this._resetSessionState();
  }

  _resetSessionState() {
    this._stopLoops();
    this.room = null;
    this.role = null;
    this.localActor = null;
    this.playersMeta = [null, null];
    this.spectatorIds = new Set();
    this.spectatorCount = 0;
    this.engine = null;
    this.actionLog = [];
    this.localNonce = null;
    this.localSeedCommit = null;
    this.remoteSeedCommit = null;
    this.remoteNonce = null;
    this.pendingRemoteSeedReveal = null;
    this.seedRevealedSent = false;
    this.matchSeed = null;
    this.localHeroCommit = null;
    this.remoteHeroCommit = null;
    this.remoteHeroReveal = null;
    this.pendingRemoteHeroReveal = null;
    this.heroRevealSent = false;
    this.briefingReady = [false, false];
    this.lastPeerSeen = 0;
    this.disconnectStartedAt = 0;
  }

  _startLoops() {
    this._stopLoops();

    // Idempotent handshake retry loop (converges even if packets drop or reorder across relays)
    this.handshakeTimer = setInterval(() => {
      if (!this.room) return;

      if (!this.role || !this.playersMeta[0] || !this.playersMeta[1]) {
        this._sendHello();
        return;
      }

      if (this.localActor !== null && this.matchSeed === null) {
        if (this.localSeedCommit) {
          this._send('SEED_COMMIT', {
            actor: this.localActor,
            commitHash: this.localSeedCommit.hash,
          });
        }
        if (this.seedRevealedSent && this.localSeedCommit) {
          this._send('SEED_REVEAL', {
            actor: this.localActor,
            nonce: this.localNonce,
            salt: this.localSeedCommit.salt,
          });
        }
        return;
      }

      if (this.localActor !== null && this.engine && this.engine.getState().phase === PHASES.HERO_PICK) {
        if (this.localHeroCommit) {
          this._send('HERO_COMMIT', {
            actor: this.localActor,
            commitHash: this.localHeroCommit.hash,
          });
        }
        if (this.heroRevealSent && this.localHeroCommit) {
          this._send('HERO_REVEAL', {
            actor: this.localActor,
            heroId: this.localHeroCommit.payload.heroId,
            salt: this.localHeroCommit.salt,
          });
        }
        return;
      }

      if (
        this.localActor !== null &&
        this.engine &&
        this.engine.getState().phase !== PHASES.HERO_PICK &&
        this.engine.getState().seq <= 2 &&
        this.briefingReady[this.localActor] &&
        !this.isBriefingBothReady()
      ) {
        this._send('BRIEFING_READY', { actor: this.localActor });
      }
    }, 1500);

    this.heartbeatTimer = setInterval(() => {
      if (!this.room || !this.engine) return;
      this._send('PING', { seq: this.engine.getState().seq });

      if (
        this.localActor !== null &&
        this.lastPeerSeen > 0 &&
        this.engine.getState().phase !== PHASES.MATCH_END
      ) {
        const silentMs = Date.now() - this.lastPeerSeen;
        if (silentMs >= 15000) {
          if (!this.disconnectStartedAt) this.disconnectStartedAt = Date.now();
          const elapsed = Math.floor((Date.now() - this.disconnectStartedAt) / 1000);
          const remaining = Math.max(0, 45 - elapsed);
          this.cb.onPeerReconnectState?.({
            visible: true,
            remaining,
            canClaimWin: remaining === 0,
            text:
              remaining > 0
                ? `Соперник переподключается... (${remaining}с)`
                : 'Соперник не вернулся. Можно засчитать победу.',
          });
        } else {
          this.disconnectStartedAt = 0;
          this.cb.onPeerReconnectState?.({
            visible: false,
            remaining: 45,
            canClaimWin: false,
            text: '',
          });
        }
      }
    }, 5000);
  }

  _stopLoops() {
    clearInterval(this.handshakeTimer);
    clearInterval(this.heartbeatTimer);
    this.handshakeTimer = null;
    this.heartbeatTimer = null;
  }

  _send(kind, payload = {}) {
    if (!this.room) return;
    this.msgCounter += 1;
    this.transport.send({
      v: PROTOCOL_VERSION,
      roomId: this.room.roomId,
      msgId: this.msgCounter,
      senderId: this.localUser.id,
      ts: Date.now(),
      kind,
      payload,
    });
  }

  _sendHello() {
    this._send('HELLO', {
      user: this.localUser,
      role: this.role,
      seedCommit: this.localSeedCommit ? this.localSeedCommit.hash : null,
    });
  }

  async _onEnvelope(env) {
    if (!this.room || env.senderId === this.localUser.id) return;

    if (env.v !== PROTOCOL_VERSION) {
      this.cb.onVersionMismatch?.(env.v, PROTOCOL_VERSION);
      return;
    }

    const { kind, payload = {}, senderId } = env;

    const peerActor = this.localActor === 0 ? 1 : this.localActor === 1 ? 0 : null;
    if (peerActor !== null && this.playersMeta[peerActor]?.id === senderId) {
      this.lastPeerSeen = Date.now();
      this.disconnectStartedAt = 0;
      this.cb.onPeerReconnectState?.({
        visible: false,
        remaining: 45,
        canClaimWin: false,
        text: '',
      });
    }

    if (kind === 'HELLO') {
      this._handleHello(payload);
    } else if (kind === 'JOIN_ACCEPT') {
      await this._handleJoinAccept(payload);
    } else if (kind === 'SEED_COMMIT') {
      await this._handleSeedCommit(payload);
    } else if (kind === 'SEED_REVEAL') {
      await this._handleSeedReveal(payload);
    } else if (kind === 'HERO_COMMIT') {
      await this._handleHeroCommit(payload);
    } else if (kind === 'HERO_REVEAL') {
      await this._handleHeroReveal(payload);
    } else if (kind === 'ACTION') {
      this._handleRemoteAction(payload, senderId);
    } else if (kind === 'BRIEFING_READY') {
      this._handleBriefingReady(payload, senderId);
    } else if (kind === 'PREVIEW_HOLD') {
      if (this.playersMeta[payload.actor]?.id === senderId) {
        this.cb.onPreviewHold?.(payload.actor, payload.held);
      }
    } else if (kind === 'CHAT') {
      this.cb.onChatMessage?.({ sender: payload.sender || 'Соперник', text: payload.text || '' });
    } else if (kind === 'PING') {
      this._send('PONG', { seq: this.engine ? this.engine.peekState().seq : 0 });
    } else if (kind === 'SYNC_REQ') {
      this._handleSyncReq(payload);
    } else if (kind === 'SYNC_STATE') {
      this._handleSyncState(payload, senderId);
    }
  }

  _handleHello(payload) {
    const incomingUser = payload.user;
    if (!incomingUser || !incomingUser.id) return;

    if (this.role === 'P1') {
      if (this.playersMeta[1]?.id === incomingUser.id) {
        this.lastPeerSeen = Date.now();
        this._send('JOIN_ACCEPT', {
          targetUserId: incomingUser.id,
          assignedRole: 'P2',
          playersMeta: this.playersMeta,
          seedCommit: this.localSeedCommit ? this.localSeedCommit.hash : null,
        });
        if (this.engine) this._sendSyncState();
        return;
      }

      if (!this.playersMeta[1]) {
        this.playersMeta[1] = { id: incomingUser.id, name: incomingUser.name };
        this.lastPeerSeen = Date.now();
        if (payload.seedCommit) {
          this.remoteSeedCommit = payload.seedCommit;
        }
        this._send('JOIN_ACCEPT', {
          targetUserId: incomingUser.id,
          assignedRole: 'P2',
          playersMeta: this.playersMeta,
          seedCommit: this.localSeedCommit ? this.localSeedCommit.hash : null,
        });
        this._tryRevealSeed();
        this._notifyLobby();
      } else {
        this.spectatorIds.add(incomingUser.id);
        this.spectatorCount = this.spectatorIds.size;
        this._send('JOIN_ACCEPT', {
          targetUserId: incomingUser.id,
          assignedRole: 'Spectator',
          playersMeta: this.playersMeta,
        });
        if (this.engine) this._sendSyncState();
        this._notifyLobby();
      }
    }
  }

  async _handleJoinAccept(payload) {
    if (payload.targetUserId !== this.localUser.id) return;
    if (payload.playersMeta) {
      this.playersMeta = payload.playersMeta;
    }

    if (!this.role) {
      this.role = payload.assignedRole;
      this.localActor = this.role === 'P1' ? 0 : this.role === 'P2' ? 1 : null;
    }

    if (this.role === 'P2') {
      this.lastPeerSeen = Date.now();
      if (payload.seedCommit) {
        this.remoteSeedCommit = payload.seedCommit;
      }
      if (this.localSeedCommit) {
        this._send('SEED_COMMIT', {
          actor: 1,
          commitHash: this.localSeedCommit.hash,
        });
      }
      this._tryRevealSeed();
      // Process any SEED_REVEAL that arrived out of order before JOIN_ACCEPT
      if (this.pendingRemoteSeedReveal) {
        const queued = this.pendingRemoteSeedReveal;
        this.pendingRemoteSeedReveal = null;
        await this._handleSeedReveal(queued);
      }
    } else if (this.role === 'Spectator') {
      this._send('SYNC_REQ', { lastSeq: 0 });
    }

    this._notifyLobby();
  }

  async _handleSeedCommit(payload) {
    if (this.localActor === null || payload.actor === this.localActor) return;
    this.remoteSeedCommit = payload.commitHash;
    if (this.localSeedCommit) {
      this._send('SEED_COMMIT', {
        actor: this.localActor,
        commitHash: this.localSeedCommit.hash,
      });
    }
    this._tryRevealSeed();
    if (this.pendingRemoteSeedReveal) {
      const queued = this.pendingRemoteSeedReveal;
      this.pendingRemoteSeedReveal = null;
      await this._handleSeedReveal(queued);
    }
  }

  _tryRevealSeed() {
    if (
      this.localActor === null ||
      !this.localSeedCommit ||
      !this.remoteSeedCommit ||
      this.seedRevealedSent
    ) {
      return;
    }
    this.seedRevealedSent = true;
    this._send('SEED_REVEAL', {
      actor: this.localActor,
      nonce: this.localNonce,
      salt: this.localSeedCommit.salt,
    });
  }

  async _handleSeedReveal(payload) {
    if (this.localActor === null || !this.remoteSeedCommit) {
      // Queue out-of-order reveal until JOIN_ACCEPT / SEED_COMMIT arrives
      this.pendingRemoteSeedReveal = payload;
      return;
    }
    if (payload.actor === this.localActor) return;

    const valid = await verifyCommit(
      this.remoteSeedCommit,
      { nonce: payload.nonce },
      payload.salt
    );
    if (!valid) {
      this.cb.onError?.('Нарушена проверка честного сида (Commit-Reveal).');
      return;
    }

    this.remoteNonce = payload.nonce;
    this._tryRevealSeed();

    if (this.localNonce && this.remoteNonce && this.matchSeed === null) {
      const nonceA = this.localActor === 0 ? this.localNonce : this.remoteNonce;
      const nonceB = this.localActor === 0 ? this.remoteNonce : this.localNonce;
      this.matchSeed = await deriveMatchSeed(nonceA, nonceB, this.room.roomId);
      this._initEngine();
      this._notifyLobby();
    }
  }

  _initEngine() {
    const firstPlayer = this.matchSeed % 2 === 0 ? 0 : 1;
    this.engine = new GameEngine({
      matchSeed: this.matchSeed,
      presetId: this.room.presetId,
      firstPlayer,
    });
    this.actionLog = [];
    this._persistMatch();
    this.cb.onEngineReady?.(this.engine, {
      role: this.role,
      localActor: this.localActor,
      playersMeta: this.playersMeta,
    });
  }

  _rebuildEngineFromLog() {
    const firstPlayer = this.matchSeed % 2 === 0 ? 0 : 1;
    this.engine = new GameEngine({
      matchSeed: this.matchSeed,
      presetId: this.room.presetId,
      firstPlayer,
    });
    for (const act of this.actionLog) {
      this.engine.applyAction(act);
    }
    if (this.engine.getState().seq > 2) {
      this.briefingReady = [true, true];
    }
    this.cb.onEngineReady?.(this.engine, {
      role: this.role,
      localActor: this.localActor,
      playersMeta: this.playersMeta,
    });
  }

  async _handleHeroCommit(payload) {
    if (this.localActor === null || payload.actor === this.localActor) return;
    this.remoteHeroCommit = payload.commitHash;
    this._tryRevealHero();
    if (this.pendingRemoteHeroReveal) {
      const queued = this.pendingRemoteHeroReveal;
      this.pendingRemoteHeroReveal = null;
      await this._handleHeroReveal(queued);
    }
    this._notifyLobby();
  }

  _tryRevealHero() {
    if (
      this.localActor === null ||
      !this.localHeroCommit ||
      !this.remoteHeroCommit ||
      this.heroRevealSent
    ) {
      return;
    }
    this.heroRevealSent = true;
    this._send('HERO_REVEAL', {
      actor: this.localActor,
      heroId: this.localHeroCommit.payload.heroId,
      salt: this.localHeroCommit.salt,
    });
    this._tryApplyBothHeroes();
  }

  async _handleHeroReveal(payload) {
    if (this.localActor === null || !this.remoteHeroCommit) {
      this.pendingRemoteHeroReveal = payload;
      return;
    }
    if (payload.actor === this.localActor) return;

    const valid = await verifyCommit(
      this.remoteHeroCommit,
      { heroId: payload.heroId },
      payload.salt
    );
    if (!valid) {
      this.cb.onError?.('Подмена выбора героя отклонена (Commit-Reveal).');
      return;
    }
    this.remoteHeroReveal = payload.heroId;
    this._tryRevealHero();
    this._tryApplyBothHeroes();
  }

  _tryApplyBothHeroes() {
    if (!this.engine || !this.localHeroCommit || !this.remoteHeroReveal) return;
    if (this.engine.getState().phase !== PHASES.HERO_PICK) return;

    const p0Hero =
      this.localActor === 0 ? this.localHeroCommit.payload.heroId : this.remoteHeroReveal;
    const p1Hero =
      this.localActor === 1 ? this.localHeroCommit.payload.heroId : this.remoteHeroReveal;

    const a1 = createAction(1, 0, ACTION_TYPES.SELECT_HERO, { heroId: p0Hero });
    const a2 = createAction(2, 1, ACTION_TYPES.SELECT_HERO, { heroId: p1Hero });
    if (this.engine.applyAction(a1).ok) this.actionLog.push(a1);
    if (this.engine.applyAction(a2).ok) this.actionLog.push(a2);

    this._persistMatch();
    if (this.role === 'P1') {
      this._sendSyncState();
    }
    this.cb.onMatchLive?.();
  }

  _isKnownPlayerSender(senderId) {
    if (!senderId) return false;
    return (
      this.playersMeta[0]?.id === senderId || this.playersMeta[1]?.id === senderId
    );
  }

  _handleRemoteAction(payload, senderId) {
    if (!this.engine || !payload.action) return;
    const act = payload.action;

    // Verify sender authorization: only the acting player (or peer for TIMEOUT_AUTO / disconnect RESIGN)
    const ownerId = this.playersMeta[act.actor]?.id;
    const peerId = this.playersMeta[1 - act.actor]?.id;
    if (ownerId || peerId) {
      const canPeerTrigger =
        act.type === ACTION_TYPES.TIMEOUT_AUTO || act.type === ACTION_TYPES.RESIGN;
      const authorized =
        senderId === ownerId || (canPeerTrigger && senderId === peerId);
      if (!authorized) {
        console.warn('[Session] Rejected spoofed ACTION from unauthorized sender');
        return;
      }
    }

    const curSeq = this.engine.peekState().seq;

    if (act.seq <= curSeq) return;
    if (act.seq > curSeq + 1) {
      this._send('SYNC_REQ', { lastSeq: curSeq });
      return;
    }

    const res = this.engine.applyAction(act);
    if (!res.ok) {
      this._send('SYNC_REQ', { lastSeq: curSeq });
      return;
    }

    this.actionLog.push(act);
    if (this.engine.peekState().seq > 2 && !(this.briefingReady[0] && this.briefingReady[1])) {
      this.briefingReady = [true, true];
      this._notifyBriefingState();
    }
    this._persistMatch();

    if (payload.stateHash && payload.stateHash !== res.stateHash) {
      console.warn('[Session] stateHash mismatch -> requesting SYNC_STATE');
      this._send('SYNC_REQ', { lastSeq: 0 });
    }
  }

  _handleBriefingReady(payload, senderId) {
    if (payload.actor !== 0 && payload.actor !== 1) return;
    const ownerId = this.playersMeta[payload.actor]?.id;
    if (ownerId && senderId && senderId !== ownerId) return;
    const changed = !this.briefingReady[payload.actor];
    this.briefingReady[payload.actor] = true;
    if (changed && this.localActor !== null && this.briefingReady[this.localActor]) {
      this._send('BRIEFING_READY', { actor: this.localActor });
    }
    if (changed) {
      this._notifyBriefingState();
    }
  }

  _handleSyncReq(payload) {
    if (!this.engine) return;
    if (
      this.role === 'P1' ||
      (this.role === 'P2' && (payload.lastSeq || 0) < this.engine.getState().seq)
    ) {
      this._sendSyncState();
    }
  }

  _sendSyncState() {
    if (!this.engine || this.matchSeed === null) return;
    this._send('SYNC_STATE', {
      matchSeed: this.matchSeed,
      presetId: this.room.presetId,
      playersMeta: this.playersMeta,
      actionLog: this.actionLog,
      stateHash: this.engine.getStateHash(),
      briefingReady: this.briefingReady.slice(),
    });
  }

  _handleSyncState(payload, senderId) {
    if (payload.matchSeed === undefined || !Array.isArray(payload.actionLog)) return;

    // Ignore SYNC_STATE from spectators once playersMeta is known
    if ((this.playersMeta[0] || this.playersMeta[1]) && senderId && !this._isKnownPlayerSender(senderId)) {
      return;
    }

    const currentSeq = this.engine ? this.engine.peekState().seq : -1;
    const incomingSeq = payload.actionLog.length
      ? payload.actionLog[payload.actionLog.length - 1].seq
      : 0;

    let briefingChanged = false;
    if (Array.isArray(payload.briefingReady) && payload.briefingReady.length === 2) {
      const next0 = this.briefingReady[0] || Boolean(payload.briefingReady[0]);
      const next1 = this.briefingReady[1] || Boolean(payload.briefingReady[1]);
      if (next0 !== this.briefingReady[0] || next1 !== this.briefingReady[1]) {
        this.briefingReady = [next0, next1];
        briefingChanged = true;
      }
    }

    if (this.engine && incomingSeq < currentSeq) {
      if (briefingChanged) this._notifyBriefingState();
      return; // Never roll back a newer local state with a stale SYNC_STATE
    }
    if (
      this.engine &&
      incomingSeq === currentSeq &&
      payload.stateHash === this.engine.getStateHash()
    ) {
      if (briefingChanged) this._notifyBriefingState();
      return;
    }

    // Validate the incoming actionLog on an isolated GameEngine before committing
    const seed = payload.matchSeed >>> 0;
    const firstPlayer = seed % 2 === 0 ? 0 : 1;
    const verifiedEngine = new GameEngine({
      matchSeed: seed,
      presetId: this.room.presetId,
      firstPlayer,
    });
    for (const act of payload.actionLog) {
      const res = verifiedEngine.applyAction(act);
      if (!res.ok) {
        console.warn('[Session] Rejected invalid SYNC_STATE actionLog:', res.reason);
        return;
      }
    }
    if (payload.stateHash && verifiedEngine.getStateHash() !== payload.stateHash) {
      console.warn('[Session] Rejected SYNC_STATE with mismatched stateHash');
      return;
    }

    if (payload.playersMeta) this.playersMeta = payload.playersMeta;
    this.matchSeed = seed;
    this.actionLog = payload.actionLog.slice();
    this.engine = verifiedEngine;
    if (this.engine.peekState().seq > 2) {
      this.briefingReady = [true, true];
    }
    this.cb.onEngineReady?.(this.engine, {
      role: this.role,
      localActor: this.localActor,
      playersMeta: this.playersMeta,
    });
    this._persistMatch();

    if (this.engine.peekState().phase !== PHASES.HERO_PICK) {
      this.cb.onMatchLive?.();
    } else {
      this._notifyLobby();
    }
    if (briefingChanged || this.isBriefingBothReady()) {
      this._notifyBriefingState();
    }
  }

  _persistMatch() {
    if (!this.room) return;
    this.saveStore.saveMatch(this.room.roomId, {
      room: this.room,
      localUserId: this.localUser.id,
      role: this.role,
      playersMeta: this.playersMeta,
      matchSeed: this.matchSeed,
      actionLog: this.actionLog,
      finished: this.engine ? this.engine.getState().phase === PHASES.MATCH_END : false,
      updatedAt: Date.now(),
    });
  }

  _notifyLobby() {
    this.cb.onLobbyUpdate?.({
      room: this.room,
      role: this.role,
      localActor: this.localActor,
      playersMeta: this.playersMeta,
      spectatorCount: this.spectatorCount,
      seedReady: this.matchSeed !== null,
      localHeroPicked: Boolean(this.localHeroCommit),
      localHeroId: this.localHeroCommit ? this.localHeroCommit.payload.heroId : null,
      remoteHeroCommitted: Boolean(this.remoteHeroCommit),
      netStatus: this.netStatus,
      connectedRelays: this.connectedRelays,
    });
  }
}
