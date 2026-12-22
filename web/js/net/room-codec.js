/**
 * Compact Base64URL codec for Telegram `startapp` parameter (strictly <= 512 chars, [A-Za-z0-9_-]).
 * Binary layout (30 bytes -> 40 Base64URL chars):
 *   byte 0:      protocol version (1)
 *   byte 1:      preset code (0 = classic, 1 = blitz)
 *   bytes 2..13: roomId (12 random bytes)
 *   bytes 14..29: roomKey (16 random bytes for AES-128-GCM)
 */

import { getPresetByCode, getPresetById } from '../data/presets.js';

export const PROTOCOL_VERSION = 1;
const TOKEN_BYTE_LEN = 30;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

function randomBytes(len) {
  const out = new Uint8Array(len);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(out);
  } else {
    for (let i = 0; i < len; i++) out[i] = Math.floor(Math.random() * 256);
  }
  return out;
}

export function bytesToHex(bytes) {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0) {
    throw new Error('INVALID_HEX');
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(str) {
  if (typeof str !== 'string' || !BASE64URL_RE.test(str)) {
    throw new Error('INVALID_BASE64URL');
  }
  let b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Create a brand-new room descriptor + encoded Telegram `startapp` token.
 * @param {string} [presetId]
 */
export function createRoomSpec(presetId = 'classic') {
  const preset = getPresetById(presetId);
  const roomIdBytes = randomBytes(12);
  const roomKeyBytes = randomBytes(16);
  const spec = {
    v: PROTOCOL_VERSION,
    presetId: preset.id,
    presetCode: preset.code,
    roomId: bytesToHex(roomIdBytes),
    roomKeyHex: bytesToHex(roomKeyBytes),
  };
  return {
    ...spec,
    token: encodeRoomToken(spec),
  };
}

/**
 * Encode room spec into a <= 512-char Base64URL token.
 * @param {{ v?: number, presetId?: string, presetCode?: number, roomId: string, roomKeyHex: string }} spec
 * @returns {string}
 */
export function encodeRoomToken(spec) {
  const v = (spec.v ?? PROTOCOL_VERSION) & 0xff;
  const preset =
    spec.presetCode !== undefined
      ? getPresetByCode(spec.presetCode)
      : getPresetById(spec.presetId || 'classic');
  const idBytes = hexToBytes(spec.roomId);
  const keyBytes = hexToBytes(spec.roomKeyHex);
  if (idBytes.length !== 12 || keyBytes.length !== 16) {
    throw new Error('BAD_ROOM_FIELD_LENGTH');
  }
  const buf = new Uint8Array(TOKEN_BYTE_LEN);
  buf[0] = v;
  buf[1] = preset.code & 0xff;
  buf.set(idBytes, 2);
  buf.set(keyBytes, 14);
  const token = bytesToBase64Url(buf);
  if (token.length > 512) {
    throw new Error('TOKEN_TOO_LONG');
  }
  return token;
}

/**
 * Decode and validate a `startapp` token.
 * @param {string} token
 */
export function decodeRoomToken(token) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 512) {
    return null;
  }
  if (!BASE64URL_RE.test(token)) return null;
  try {
    const buf = base64UrlToBytes(token);
    if (buf.length !== TOKEN_BYTE_LEN) return null;
    const v = buf[0];
    const preset = getPresetByCode(buf[1]);
    const roomId = bytesToHex(buf.slice(2, 14));
    const roomKeyHex = bytesToHex(buf.slice(14, 30));
    return {
      v,
      presetId: preset.id,
      presetCode: preset.code,
      roomId,
      roomKeyHex,
      token,
    };
  } catch {
    return null;
  }
}
