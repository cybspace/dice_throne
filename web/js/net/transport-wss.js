/**
 * Serverless Multi-Relay WSS TransportAdapter (MQTT 3.1.1 over WSS + local BroadcastChannel mirror).
 * Includes standard port-443 WSS relays (NAT/VPN/Firewall friendly) plus fallback brokers.
 * Every message is encrypted with RoomCrypto (AES-GCM) before publishing.
 */

import { sha256HexSync } from '../engine/rng.js';
import { RoomCrypto } from './crypto-room.js';

const DEFAULT_RELAYS = [
  'wss://mqtt.eclipseprojects.io/mqtt',
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081/mqtt',
];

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

function buildMqttConnect(clientId) {
  const proto = encodeUtf8('MQTT');
  const varHeader = concatBytes([
    proto,
    new Uint8Array([0x04, 0x02, 0x00, 0x1e]), // MQTT 3.1.1, CleanSession, KeepAlive 30s
  ]);
  const payload = encodeUtf8(clientId);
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

/**
 * Parse one or more MQTT frames from a binary chunk.
 * @param {Uint8Array} buf
 */
function parseMqttPackets(buf) {
  const packets = [];
  let pos = 0;
  while (pos < buf.length) {
    const header = buf[pos++];
    const type = header >> 4;
    let multiplier = 1;
    let remLen = 0;
    let digit = 0;
    do {
      if (pos >= buf.length) return packets;
      digit = buf[pos++];
      remLen += (digit & 127) * multiplier;
      multiplier *= 128;
    } while ((digit & 128) !== 0);

    if (pos + remLen > buf.length) break;
    const body = buf.subarray(pos, pos + remLen);
    pos += remLen;

    if (type === 2 && body.length >= 2) {
      packets.push({ type: 'CONNACK', returnCode: body[1] });
    } else if (type === 3 && body.length >= 2) {
      const topicLen = (body[0] << 8) | body[1];
      let payloadStart = 2 + topicLen;
      const qos = (header >> 1) & 0x03;
      if (qos > 0) payloadStart += 2;
      const topic = new TextDecoder().decode(body.subarray(2, 2 + topicLen));
      const payload = new TextDecoder().decode(body.subarray(payloadStart));
      packets.push({ type: 'PUBLISH', topic, payload });
    }
  }
  return packets;
}

export class WssMultiRelayTransport {
  /**
   * @param {{ relays?: string[] }} [options]
   */
  constructor(options = {}) {
    this.relays = options.relays || DEFAULT_RELAYS;
    this.crypto = null;
    this.topic = '';
    this.roomId = '';
    this.sockets = new Map();
    this.reconnectTimers = new Map();
    this.pingTimer = null;
    this.bc = null;
    this.localPeerActive = false;
    this.seenIds = new Set();
    this.messageListeners = new Set();
    this.statusListeners = new Set();
    this.closed = false;
    this.connectedCount = 0;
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

    const info = {
      status,
      connectedRelays: this.connectedCount,
      totalRelays: this.relays.length,
      localPeerActive: this.localPeerActive,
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
    for (const url of this.relays) {
      this._openRelay(url);
    }

    this.pingTimer = setInterval(() => {
      for (const entry of this.sockets.values()) {
        if (entry.ready && entry.ws.readyState === WebSocket.OPEN) {
          try {
            entry.ws.send(MQTT_PINGREQ);
          } catch {
            // ignore transient send errors
          }
        }
      }
    }, 20000);
  }

  _openRelay(url) {
    if (this.closed) return;
    try {
      const ws = new WebSocket(url, ['mqtt']);
      ws.binaryType = 'arraybuffer';
      const entry = { ws, ready: false, url };
      this.sockets.set(url, entry);

      ws.onopen = () => {
        if (this.closed) {
          ws.close();
          return;
        }
        const cid = `dtl_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;
        ws.send(buildMqttConnect(cid));
      };

      ws.onmessage = (ev) => {
        if (this.closed || !(ev.data instanceof ArrayBuffer)) return;
        const packets = parseMqttPackets(new Uint8Array(ev.data));
        for (const pkt of packets) {
          if (pkt.type === 'CONNACK' && pkt.returnCode === 0) {
            if (!entry.ready) {
              entry.ready = true;
              this.connectedCount += 1;
              ws.send(buildMqttSubscribe(1, this.topic));
              this._emitStatus();
            }
          } else if (pkt.type === 'PUBLISH' && pkt.topic === this.topic) {
            this._handleEncryptedPayload(pkt.payload);
          }
        }
      };

      const onDrop = () => {
        if (entry.ready) {
          entry.ready = false;
          this.connectedCount = Math.max(0, this.connectedCount - 1);
          this._emitStatus();
        }
        this.sockets.delete(url);
        if (!this.closed) {
          const timer = setTimeout(() => this._openRelay(url), 4500);
          this.reconnectTimers.set(url, timer);
        }
      };

      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // ignore
        }
      };
      ws.onclose = onDrop;
    } catch {
      if (!this.closed) {
        const timer = setTimeout(() => this._openRelay(url), 5000);
        this.reconnectTimers.set(url, timer);
      }
    }
  }

  async _handleEncryptedPayload(raw) {
    if (!this.crypto || this.closed) return;
    const envelope = await this.crypto.decrypt(raw);
    if (!envelope || envelope.roomId !== this.roomId) return;

    const dedupeKey = `${envelope.senderId}:${envelope.msgId}`;
    if (this.seenIds.has(dedupeKey)) return;
    this.seenIds.add(dedupeKey);
    if (this.seenIds.size > 800) {
      const first = this.seenIds.values().next().value;
      this.seenIds.delete(first);
    }

    for (const cb of this.messageListeners) {
      cb(envelope);
    }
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
    clearInterval(this.pingTimer);
    this.pingTimer = null;
    for (const t of this.reconnectTimers.values()) clearTimeout(t);
    this.reconnectTimers.clear();
    for (const entry of this.sockets.values()) {
      try {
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
    this.seenIds.clear();
    this._emitStatus();
  }
}
