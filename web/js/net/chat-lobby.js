/**
 * Ephemeral group-chat open-table directory keyed by Telegram `chat_instance`.
 * Uses `chat_instance` as a shared group secret to derive both the opaque MQTT topic
 * and AES-128-GCM encryption key via WssMultiRelayTransport, so public relays never
 * see group IDs, room IDs, or `startapp` tokens in plaintext.
 */

import { sha256HexSync } from '../engine/rng.js';
import { decodeRoomToken } from './room-codec.js';
import { WssMultiRelayTransport } from './transport-wss.js';

const TABLE_TTL_MS = 15000;
const ADVERT_INTERVAL_MS = 4500;
const PRUNE_INTERVAL_MS = 3000;
const QUERY_REPLY_COOLDOWN_MS = 1500;
export const MAX_CHAT_TABLES = 24;

/**
 * Derive an opaque roomId + AES-128-GCM key for a Telegram `chat_instance`.
 * @param {string} chatInstance
 * @returns {{ roomId: string, roomKeyHex: string } | null}
 */
export function deriveChatLobbyChannel(chatInstance) {
  const clean = String(chatInstance || '').trim();
  if (!clean) return null;
  return {
    roomId: `chat_${sha256HexSync(`dtl:chat-lobby-room:${clean}`).slice(0, 24)}`,
    roomKeyHex: sha256HexSync(`dtl:chat-lobby-key:${clean}`).slice(0, 32),
  };
}

export class ChatLobbyDirectory {
  /**
   * @param {{ transport?: object, localUser: { id: string, name: string }, maxTables?: number, onUpdate?: (tables: Array<object>, status: string) => void }} opts
   */
  constructor({ transport, localUser, maxTables, onUpdate } = {}) {
    this.transport = transport || new WssMultiRelayTransport();
    this.localUser = localUser || { id: 'anon', name: 'Игрок' };
    this.maxTables = Number.isInteger(maxTables) && maxTables > 0 ? maxTables : MAX_CHAT_TABLES;
    this.onUpdate = onUpdate || null;

    this.chatInstance = null;
    this.channel = null;
    this.active = false;
    this.status = 'offline';
    this.msgCounter = 0;

    this.tables = new Map(); // tableRoomId -> { roomId, token, hostId, hostName, presetId, seenAt }
    this.hostedTable = null; // { roomId, token, presetId }
    this._lastQueryReplyAt = 0;
    this.droppedSpamTablesCount = 0;

    this.advertTimer = null;
    this.pruneTimer = null;

    this._unsubMsg = this.transport.onMessage((env) => this._onEnvelope(env));
    this._unsubStatus = this.transport.onStatus((info) => {
      this.status = info.status || 'offline';
      if (this.active && (this.status === 'online' || this.status === 'local')) {
        this._sendQuery();
        if (this.hostedTable) this._sendAdvert();
      }
      this._emit();
    });
  }

  setLocalUser(user) {
    if (user && user.id) {
      this.localUser = { id: user.id, name: user.name || 'Игрок' };
    }
  }

  /**
   * Connect to the encrypted group-chat lobby topic and start discovering open tables.
   * @param {string} chatInstance
   */
  async start(chatInstance) {
    const channel = deriveChatLobbyChannel(chatInstance);
    if (!channel) return false;
    if (this.active && this.chatInstance === chatInstance) {
      this._sendQuery();
      return true;
    }

    this.stop();
    this.chatInstance = chatInstance;
    this.channel = channel;
    this.active = true;
    this.tables.clear();

    await this.transport.connect(channel);
    this._sendQuery();

    this.pruneTimer = setInterval(() => this._pruneExpired(), PRUNE_INTERVAL_MS);
    this._emit();
    return true;
  }

  /**
   * Advertise a locally hosted open table in the current group chat until a peer joins or host leaves.
   * @param {{ roomId: string, token: string, presetId: string }} roomSpec
   */
  startAdvertising(roomSpec) {
    if (!this.active || !this.channel || !roomSpec?.roomId || !roomSpec?.token) return;
    this.hostedTable = {
      roomId: roomSpec.roomId,
      token: roomSpec.token,
      presetId: roomSpec.presetId || 'classic',
    };
    this._sendAdvert();
    clearInterval(this.advertTimer);
    this.advertTimer = setInterval(() => this._sendAdvert(), ADVERT_INTERVAL_MS);
  }

  /** Stop advertising the hosted table and notify chat peers that it is no longer open. */
  stopAdvertising() {
    clearInterval(this.advertTimer);
    this.advertTimer = null;
    if (this.hostedTable && this.active && this.channel) {
      const closedId = this.hostedTable.roomId;
      this.hostedTable = null;
      this._send('TABLE_CLOSED', { tableRoomId: closedId });
    } else {
      this.hostedTable = null;
    }
  }

  /** Disconnect from the chat lobby topic and clear state. */
  stop() {
    this.stopAdvertising();
    clearInterval(this.pruneTimer);
    this.pruneTimer = null;
    this.active = false;
    this.channel = null;
    this.tables.clear();
    this.transport.close();
    this._emit();
  }

  getTables() {
    const now = Date.now();
    const list = [];
    for (const t of this.tables.values()) {
      if (now - t.seenAt <= TABLE_TTL_MS) {
        list.push({ ...t });
      }
    }
    list.sort((a, b) => b.seenAt - a.seenAt);
    return list;
  }

  _send(type, payload = {}) {
    if (!this.active || !this.channel) return;
    this.msgCounter += 1;
    this.transport.send({
      roomId: this.channel.roomId,
      senderId: this.localUser.id,
      msgId: `${this.localUser.id}_${Date.now().toString(36)}_${this.msgCounter}`,
      type,
      ...payload,
    });
  }

  _sendQuery() {
    this._send('TABLE_QUERY', {});
  }

  _sendAdvert() {
    if (!this.hostedTable) return;
    this._send('TABLE_ADVERT', {
      table: {
        roomId: this.hostedTable.roomId,
        token: this.hostedTable.token,
        presetId: this.hostedTable.presetId,
        hostId: this.localUser.id,
        hostName: String(this.localUser.name || 'Дуэлянт').slice(0, 28),
        ts: Date.now(),
      },
    });
  }

  _onEnvelope(env) {
    if (!this.active || !this.channel || !env || env.roomId !== this.channel.roomId) return;
    if (env.senderId === this.localUser.id) return;

    if (env.type === 'TABLE_QUERY') {
      if (this.hostedTable) {
        const now = Date.now();
        if (now - this._lastQueryReplyAt >= QUERY_REPLY_COOLDOWN_MS) {
          this._lastQueryReplyAt = now;
          this._sendAdvert();
        }
      }
      return;
    }

    if (env.type === 'TABLE_CLOSED') {
      const id = env.tableRoomId;
      if (id && this.tables.delete(id)) {
        this._emit();
      }
      return;
    }

    if (env.type === 'TABLE_ADVERT' && env.table && typeof env.table === 'object') {
      const t = env.table;
      if (
        typeof t.token !== 'string' ||
        typeof t.roomId !== 'string' ||
        t.token.length > 512 ||
        t.roomId.length > 64 ||
        t.hostId === this.localUser.id
      ) {
        return;
      }
      const decoded = decodeRoomToken(t.token);
      if (!decoded || decoded.roomId !== t.roomId) return;

      const hostId = String(env.senderId || t.hostId || '').slice(0, 64);
      if (!hostId || hostId === this.localUser.id) return;

      // Enforce 1 open table per hostId so a single spammer cannot flood the directory with fake tables
      for (const [existingId, entry] of this.tables.entries()) {
        if (entry.hostId === hostId && existingId !== t.roomId) {
          this.tables.delete(existingId);
        }
      }

      // Enforce global maxTables cap (prune expired entries first; reject new entries once full)
      if (!this.tables.has(t.roomId) && this.tables.size >= this.maxTables) {
        this._pruneExpired(false);
        if (this.tables.size >= this.maxTables) {
          this.droppedSpamTablesCount += 1;
          return;
        }
      }

      this.tables.set(t.roomId, {
        roomId: t.roomId,
        token: t.token,
        presetId: decoded.presetId,
        hostId,
        hostName: String(t.hostName || 'Дуэлянт').slice(0, 28),
        seenAt: Date.now(),
      });
      this._emit();
    }
  }

  _pruneExpired(emit = true) {
    const now = Date.now();
    let removed = false;
    for (const [id, entry] of this.tables.entries()) {
      if (now - entry.seenAt > TABLE_TTL_MS) {
        this.tables.delete(id);
        removed = true;
      }
    }
    if (removed && emit) this._emit();
  }

  _emit() {
    this.onUpdate?.(this.getTables(), this.status);
  }
}
