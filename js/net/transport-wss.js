/**
 * Serverless Multi-Relay WSS TransportAdapter (MQTT 3.1.1 over WSS + local BroadcastChannel mirror).
 * - Uses multiple independent live public MQTT WSS relays (including port-443 for mobile/VPN/firewall)
 * - Detects and kills half-open "zombie" WebSockets via MQTT PINGREQ/PINGRESP watchdog
 * - Reconnects immediately on TMA resume / focus / pageshow / online / visibilitychange
 * - Every message is encrypted with RoomCrypto (AES-GCM) before publishing.
 */

import { fnv1a32Hex, sha256HexSync } from '../engine/rng.js';
import { RoomCrypto } from './crypto-room.js';

const DEFAULT_RELAYS = [
  { url: 'wss://public.cloud.shiftr.io/', username: 'public', password: 'public' },
  { url: 'wss://broker.emqx.io:8084/mqtt' },
  { url: 'wss://broker.hivemq.com:8884/mqtt' },
  { url: 'wss://mqtt.eclipseprojects.io/mqtt' },
];

function normalizeRelay(entry) {
  if (typeof entry === 'string') return { url: entry };
  return {
    url: entry.url,
    username: entry.username || null,
    password: entry.password || null,
  };
}

function encodeRemainingLength(len) {
  const bytes = [];
  let x = len;
  do {
    let digit = x % 128;
    x = Math.floor(x / 128);
    if (x > 0) digit |= 0x80;
    bytes.push(digit);
  } while (x > 0);
  return bytes;
}

function encodeUtf8(str) {
  const data = new TextEncoder().encode(str);
  const out = new Uint8Array(2 + data.length);
  out[0] = (data.length >> 8) & 0xff;
  out[1] = data.length & 0xff;
  out.set(data, 2);
  return out;
}

function concatBytes(parts) {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function buildMqttConnect(clientId, username = null, password = null) {
  const proto = encodeUtf8('MQTT');
  let flags = 0x02; // CleanSession
  const payloadParts = [encodeUtf8(clientId)];
  if (username) {
    flags |= 0x80;
    payloadParts.push(encodeUtf8(username));
  }
  if (password) {
    flags |= 0x40;
    payloadParts.push(encodeUtf8(password));
  }
  const varHeader = concatBytes([
    proto,
    new Uint8Array([0x04, flags, 0x00, 0x19]), // MQTT 3.1.1, KeepAlive 25s
  ]);
  const payload = concatBytes(payloadParts);
  const rem = new Uint8Array(encodeRemainingLength(varHeader.length + payload.length));
  return concatBytes([new Uint8Array([0x10]), rem, varHeader, payload]);
}

function buildMqttSubscribe(packetId, topic) {
  const idBytes = new Uint8Array([(packetId >> 8) & 0xff, packetId & 0xff]);
  const topicBytes = encodeUtf8(topic);
  const qos = new Uint8Array([0x00]);
  const rem = new Uint8Array(encodeRemainingLength(idBytes.length + topicBytes.length + 1));
  return concatBytes([new Uint8Array([0x82]), rem, idBytes, topicBytes, qos]);
}

function buildMqttPublish(topic, payloadStr) {
  const topicBytes = encodeUtf8(topic);
  const payloadBytes = new TextEncoder().encode(payloadStr);
  const rem = new Uint8Array(encodeRemainingLength(topicBytes.length + payloadBytes.length));
  return concatBytes([new Uint8Array([0x30]), rem, topicBytes, payloadBytes]);
}

const MQTT_PINGREQ = new Uint8Array([0xc0, 0x00]);

const MAX_RX_BUFFER_BYTES = 262144;
export const MAX_ENCRYPTED_PAYLOAD_BYTES = 65536;
export const RX_RATE_LIMIT_MAX = 40;
export const RX_RATE_LIMIT_WINDOW_MS = 1000;
export const WS_CLOSE_SERVER_FULL = 4029;
const BASE_BACKOFF_MS = 1500;
const MAX_BACKOFF_MS = 12000;
const PING_INTERVAL_MS = 10000;
const PONG_TIMEOUT_MS = 7500;
const CONNECT_TIMEOUT_MS = 9000;

/**
 * Parse one or more MQTT frames from a binary chunk, returning any trailing
 * incomplete frame in `remaining` so fragmented WebSocket chunks reassemble cleanly.
 * @param {Uint8Array} buf
 * @returns {{ packets: Array<object>, remaining: Uint8Array }}
 */
export function parseMqttStream(buf) {
  const packets = [];
  let pos = 0;
  while (pos < buf.length) {
    const frameStart = pos;
    const header = buf[pos++];
    const type = header >> 4;
    let multiplier = 1;
    let remLen = 0;
    let digit = 0;
    let truncatedHeader = false;
    do {
      if (pos >= buf.length) {
        truncatedHeader = true;
        break;
      }
      digit = buf[pos++];
      remLen += (digit & 127) * multiplier;
      multiplier *= 128;
      if (multiplier > 128 * 128 * 128 * 128) {
        // Malformed varint -> discard corrupt buffer
        return { packets, remaining: new Uint8Array(0) };
      }
    } while ((digit & 128) !== 0);

    if (remLen > MAX_RX_BUFFER_BYTES) {
      // Oversized or corrupt MQTT frame -> discard immediately before allocating/decoding
      return { packets, remaining: new Uint8Array(0) };
    }
    if (truncatedHeader || pos + remLen > buf.length) {
      return { packets, remaining: buf.slice(frameStart) };
    }
    const body = buf.subarray(pos, pos + remLen);
    pos += remLen;

    if (type === 2 && body.length >= 2) {
      packets.push({ type: 'CONNACK', returnCode: body[1] });
    } else if (type === 9) {
      packets.push({ type: 'SUBACK' });
    } else if (type === 13) {
      packets.push({ type: 'PINGRESP' });
    } else if (type === 3 && body.length >= 2) {
      const topicLen = (body[0] << 8) | body[1];
      let payloadStart = 2 + topicLen;
      const qos = (header >> 1) & 0x03;
      if (qos > 0) payloadStart += 2;
      if (payloadStart <= body.length) {
        const topic = new TextDecoder().decode(body.subarray(2, 2 + topicLen));
        const payload = new TextDecoder().decode(body.subarray(payloadStart));
        packets.push({ type: 'PUBLISH', topic, payload });
      }
    }
  }
  return { packets, remaining: new Uint8Array(0) };
}

export class WssMultiRelayTransport {
  /**
   * @param {{
   *   relays?: Array<string | { url: string, username?: string, password?: string }>,
   *   maxPayloadBytes?: number,
   *   rateLimitMax?: number,
   *   rateLimitWindowMs?: number
   * }} [options]
   */
  constructor(options = {}) {
    this.relays = (options.relays || DEFAULT_RELAYS).map(normalizeRelay);
    this.maxPayloadBytes = Number.isFinite(options.maxPayloadBytes)
      ? options.maxPayloadBytes
      : MAX_ENCRYPTED_PAYLOAD_BYTES;
    this.rateLimitMax = Number.isFinite(options.rateLimitMax)
      ? options.rateLimitMax
      : RX_RATE_LIMIT_MAX;
    this.rateLimitWindowMs = Number.isFinite(options.rateLimitWindowMs)
      ? options.rateLimitWindowMs
      : RX_RATE_LIMIT_WINDOW_MS;

    this.crypto = null;
    this.topic = '';
    this.roomId = '';
    this.sockets = new Map();
    this.reconnectTimers = new Map();
    this.backoffByUrl = new Map();
    this.serverFullRelays = new Set();
    this.serverFull = false;
    this.serverFullReason = '';
    this.pingTimer = null;
    this.bc = null;
    this.localPeerActive = false;
    this.seenRaw = new Set();
    this.seenIds = new Set();
    this._rxTimestamps = [];
    this.droppedOversizeCount = 0;
    this.droppedRateLimitCount = 0;
    this.messageListeners = new Set();
    this.statusListeners = new Set();
    this.closed = false;
    this.connectedCount = 0;
    this._onOnline = () => this.ensureConnected();
    this._onFocus = () => this.ensureConnected();
    this._onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        this.ensureConnected();
      }
    };
  }

  onMessage(cb) {
    this.messageListeners.add(cb);
    return () => this.messageListeners.delete(cb);
  }

  onStatus(cb) {
    this.statusListeners.add(cb);
    return () => this.statusListeners.delete(cb);
  }

  _emitStatus() {
    let status = 'connecting';
    if (this.closed) status = 'offline';
    else if (this.connectedCount > 0) status = 'online';
    else if (this.localPeerActive) status = 'local';
    else if (this.serverFull) status = 'server_full';

    const info = {
      status,
      connectedRelays: this.connectedCount,
      totalRelays: this.relays.length,
      localPeerActive: this.localPeerActive,
      serverFull: this.serverFull,
      closeCode: this.serverFull ? WS_CLOSE_SERVER_FULL : null,
      reason: this.serverFull ? this.serverFullReason : '',
    };
    for (const cb of this.statusListeners) cb(info);
  }

  /**
   * Connect to room across all configured WSS relays + BroadcastChannel mirror.
   * @param {{ roomId: string, roomKeyHex: string }} room
   */
  async connect(room) {
    this.close();
    this.closed = false;
    this.roomId = room.roomId;
    this.crypto = new RoomCrypto(room.roomKeyHex);
    const topicHash = sha256HexSync(`dtl:${room.roomId}`).slice(0, 28);
    this.topic = `dtl/v1/${topicHash}`;

    // Local same-browser mirror for instant multi-tab testing (even without internet)
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.bc = new BroadcastChannel(`dtl_room_${topicHash}`);
        this.bc.onmessage = (ev) => {
          if (typeof ev.data === 'string') {
            if (!this.localPeerActive) {
              this.localPeerActive = true;
              this._emitStatus();
            }
            this._handleEncryptedPayload(ev.data);
          }
        };
      } catch {
        this.bc = null;
      }
    }

    this._emitStatus();
    if (typeof window !== 'undefined') {
      window.addEventListener('online', this._onOnline);
      window.addEventListener('focus', this._onFocus);
      window.addEventListener('pageshow', this._onFocus);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibility);
    }
    for (const relay of this.relays) {
      this.backoffByUrl.set(relay.url, BASE_BACKOFF_MS);
      this._openRelay(relay);
    }

    this.pingTimer = setInterval(() => this._watchdogTick(), PING_INTERVAL_MS);
  }

  /**
   * Re-open any dropped relays and immediately ping live ones to expose half-open zombie sockets.
   * Called on TMA `activated`, window `focus`/`pageshow`/`online`, and `visibilitychange`.
   */
  ensureConnected() {
    if (this.closed || this.serverFull || !this.roomId) return;
    const now = Date.now();
    for (const relay of this.relays) {
      if (this.serverFullRelays.has(relay.url)) continue;
      const entry = this.sockets.get(relay.url);
      if (!entry) {
        clearTimeout(this.reconnectTimers.get(relay.url));
        this.reconnectTimers.delete(relay.url);
        this.backoffByUrl.set(relay.url, BASE_BACKOFF_MS);
        this._openRelay(relay);
      } else if (entry.ready && entry.ws.readyState === WebSocket.OPEN) {
        if (!entry.awaitingPongSince) entry.awaitingPongSince = now;
        try {
          entry.ws.send(MQTT_PINGREQ);
        } catch {
          this._forceRecycleSocket(entry);
        }
      } else if (!entry.ready && now - entry.openedAt >= CONNECT_TIMEOUT_MS) {
        this._forceRecycleSocket(entry);
      }
    }
  }

  _watchdogTick() {
    if (this.closed) return;
    const now = Date.now();
    for (const entry of Array.from(this.sockets.values())) {
      if (!entry.ready) {
        if (now - entry.openedAt >= CONNECT_TIMEOUT_MS) {
          this._forceRecycleSocket(entry);
        }
        continue;
      }
      if (entry.ws.readyState !== WebSocket.OPEN) {
        this._forceRecycleSocket(entry);
        continue;
      }
      if (entry.awaitingPongSince > 0 && now - entry.awaitingPongSince >= PONG_TIMEOUT_MS) {
        // Half-open zombie socket (no PINGRESP received) -> kill & reconnect immediately
        this._forceRecycleSocket(entry);
        continue;
      }
      entry.awaitingPongSince = now;
      try {
        entry.ws.send(MQTT_PINGREQ);
      } catch {
        this._forceRecycleSocket(entry);
      }
    }
  }

  _forceRecycleSocket(entry) {
    if (!entry) return;
    if (entry.ready) {
      entry.ready = false;
      this.connectedCount = Math.max(0, this.connectedCount - 1);
      this._emitStatus();
    }
    this.sockets.delete(entry.relay.url);
    try {
      entry.ws.onopen = null;
      entry.ws.onmessage = null;
      entry.ws.onerror = null;
      entry.ws.onclose = null;
      entry.ws.close();
    } catch {
      // ignore
    }
    this._scheduleReconnect(entry.relay);
  }

  _scheduleReconnect(relay) {
    if (this.closed || this.serverFull || this.serverFullRelays.has(relay.url)) return;
    const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (isOffline || isHidden) {
      // Wait for window 'online', 'focus', 'visibilitychange', or TMA 'activated'
      return;
    }
    if (this.reconnectTimers.has(relay.url)) return;
    const base = this.backoffByUrl.get(relay.url) || BASE_BACKOFF_MS;
    const next = Math.min(MAX_BACKOFF_MS, Math.round(base * 1.8));
    this.backoffByUrl.set(relay.url, next);
    const jitter = Math.floor(Math.random() * 500);
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(relay.url);
      this._openRelay(relay);
    }, base + jitter);
    this.reconnectTimers.set(relay.url, timer);
  }

  _handleRelayClose(relay, entry, closeEvent) {
    if (this.sockets.get(relay.url) !== entry) return;
    if (entry.ready) {
      entry.ready = false;
      this.connectedCount = Math.max(0, this.connectedCount - 1);
    }
    this.sockets.delete(relay.url);

    const code = closeEvent && typeof closeEvent.code === 'number' ? closeEvent.code : 0;
    if (code === WS_CLOSE_SERVER_FULL) {
      this.serverFullRelays.add(relay.url);
      this.serverFullReason = (closeEvent && closeEvent.reason) || 'Server Full';
      clearTimeout(this.reconnectTimers.get(relay.url));
      this.reconnectTimers.delete(relay.url);

      if (
        this.connectedCount === 0 &&
        !this.localPeerActive &&
        this.serverFullRelays.size >= this.relays.length
      ) {
        this.serverFull = true;
        clearInterval(this.pingTimer);
        this.pingTimer = null;
        for (const t of this.reconnectTimers.values()) clearTimeout(t);
        this.reconnectTimers.clear();
      }
      this._emitStatus();
      return;
    }

    this._emitStatus();
    this._scheduleReconnect(relay);
  }

  _openRelay(relay) {
    if (this.closed || this.serverFull || this.serverFullRelays.has(relay.url)) return;
    if (this.sockets.has(relay.url)) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const ws = new WebSocket(relay.url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      const now = Date.now();
      const entry = {
        ws,
        ready: false,
        relay,
        openedAt: now,
        lastRxAt: now,
        awaitingPongSince: 0,
        rxBuf: new Uint8Array(0),
      };
      this.sockets.set(relay.url, entry);

      ws.onopen = () => {
        if (this.closed || this.sockets.get(relay.url) !== entry) {
          ws.close();
          return;
        }
        const cid = `dtl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
        ws.send(buildMqttConnect(cid, relay.username, relay.password));
      };

      ws.onmessage = (ev) => {
        if (this.closed || !(ev.data instanceof ArrayBuffer)) return;
        entry.lastRxAt = Date.now();
        entry.awaitingPongSince = 0;
        const incoming = new Uint8Array(ev.data);
        const chunk =
          entry.rxBuf.length > 0 ? concatBytes([entry.rxBuf, incoming]) : incoming;
        if (chunk.length > MAX_RX_BUFFER_BYTES) {
          entry.rxBuf = new Uint8Array(0);
          return;
        }
        const { packets, remaining } = parseMqttStream(chunk);
        entry.rxBuf = remaining;
        for (const pkt of packets) {
          if (pkt.type === 'CONNACK' && pkt.returnCode === 0) {
            if (!entry.ready) {
              entry.ready = true;
              this.backoffByUrl.set(relay.url, BASE_BACKOFF_MS);
              this.connectedCount += 1;
              ws.send(buildMqttSubscribe(1, this.topic));
              this._emitStatus();
            }
          } else if (pkt.type === 'PUBLISH' && pkt.topic === this.topic) {
            this._handleEncryptedPayload(pkt.payload);
          }
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
      ws.onclose = (ev) => this._handleRelayClose(relay, entry, ev);
    } catch {
      this._scheduleReconnect(relay);
    }
  }

  _consumeRxRateLimit(now = Date.now()) {
    if (this.rateLimitMax <= 0) return true;
    const cutoff = now - this.rateLimitWindowMs;
    while (this._rxTimestamps.length > 0 && this._rxTimestamps[0] <= cutoff) {
      this._rxTimestamps.shift();
    }
    if (this._rxTimestamps.length >= this.rateLimitMax) {
      return false;
    }
    this._rxTimestamps.push(now);
    return true;
  }

  async _handleEncryptedPayload(raw) {
    if (!this.crypto || this.closed || typeof raw !== 'string') return false;

    // 1. Strict payload size limit BEFORE hashing or expensive AES-GCM decrypt
    if (raw.length === 0 || raw.length > this.maxPayloadBytes) {
      this.droppedOversizeCount += 1;
      return false;
    }

    // 2. Deduplicate identical ciphertext across multiple relays BEFORE rate-limit & AES-GCM decrypt
    const rawKey = `${raw.length}:${fnv1a32Hex(raw)}`;
    if (this.seenRaw.has(rawKey)) return false;
    this.seenRaw.add(rawKey);
    if (this.seenRaw.size > 1200) {
      const firstRaw = this.seenRaw.values().next().value;
      this.seenRaw.delete(firstRaw);
    }

    // 3. Per-window rate limit BEFORE AES-GCM decrypt to neutralize ciphertext flood attacks
    if (!this._consumeRxRateLimit()) {
      this.droppedRateLimitCount += 1;
      return false;
    }

    const envelope = await this.crypto.decrypt(raw);
    if (!envelope || envelope.roomId !== this.roomId) return false;

    const dedupeKey = `${envelope.senderId}:${envelope.msgId}`;
    if (this.seenIds.has(dedupeKey)) return false;
    this.seenIds.add(dedupeKey);
    if (this.seenIds.size > 1200) {
      const first = this.seenIds.values().next().value;
      this.seenIds.delete(first);
    }

    for (const cb of this.messageListeners) {
      cb(envelope);
    }
    return true;
  }

  /**
   * Encrypt and broadcast an envelope across all connected WSS relays + BroadcastChannel.
   * @param {object} envelope
   */
  async send(envelope) {
    if (this.closed || !this.crypto) return;
    const payload = await this.crypto.encrypt(envelope);
    const frame = buildMqttPublish(this.topic, payload);

    for (const entry of this.sockets.values()) {
      if (entry.ready && entry.ws.readyState === WebSocket.OPEN) {
        try {
          entry.ws.send(frame);
        } catch {
          // ignore single relay failure
        }
      }
    }

    if (this.bc) {
      try {
        this.bc.postMessage(payload);
      } catch {
        // ignore
      }
    }
  }

  close() {
    this.closed = true;
    this.localPeerActive = false;
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this._onOnline);
      window.removeEventListener('focus', this._onFocus);
      window.removeEventListener('pageshow', this._onFocus);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisibility);
    }
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    for (const t of this.reconnectTimers.values()) clearTimeout(t);
    this.reconnectTimers.clear();
    this.backoffByUrl.clear();
    for (const entry of this.sockets.values()) {
      try {
        entry.ws.onopen = null;
        entry.ws.onmessage = null;
        entry.ws.onerror = null;
        entry.ws.onclose = null;
        entry.ws.close();
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
    this.connectedCount = 0;
    if (this.bc) {
      try {
        this.bc.close();
      } catch {
        // ignore
      }
      this.bc = null;
    }
    this.seenRaw.clear();
    this.seenIds.clear();
    this._rxTimestamps = [];
    this.serverFullRelays.clear();
    this.serverFull = false;
    this.serverFullReason = '';
    this._emitStatus();
  }
}
