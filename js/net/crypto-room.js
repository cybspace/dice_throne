/**
 * Client-side AES-128-GCM encryption for serverless relay packets.
 * Uses built-in Web Crypto API with roomKey from Telegram `startapp`.
 */

import { base64UrlToBytes, bytesToBase64Url, hexToBytes } from './room-codec.js';

export class RoomCrypto {
  /** @param {string} roomKeyHex 32-char hex (16 bytes) */
  constructor(roomKeyHex) {
    this.keyBytes = hexToBytes(roomKeyHex);
    this._cryptoKeyPromise = null;
  }

  async _getKey() {
    if (!this._cryptoKeyPromise) {
      const subtle = globalThis.crypto && globalThis.crypto.subtle;
      if (subtle) {
        this._cryptoKeyPromise = subtle
          .importKey('raw', this.keyBytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
          .catch(() => null);
      } else {
        this._cryptoKeyPromise = Promise.resolve(null);
      }
    }
    return this._cryptoKeyPromise;
  }

  /**
   * Encrypt any JSON-serializable envelope into a compact { e: 1, iv, ct } string.
   * @param {object} obj
   * @returns {Promise<string>}
   */
  async encrypt(obj) {
    const plaintext = new TextEncoder().encode(JSON.stringify(obj));
    const key = await this._getKey();

    if (key) {
      const iv = new Uint8Array(12);
      globalThis.crypto.getRandomValues(iv);
      const cipherBuf = await globalThis.crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        plaintext
      );
      return JSON.stringify({
        e: 1,
        iv: bytesToBase64Url(iv),
        ct: bytesToBase64Url(new Uint8Array(cipherBuf)),
      });
    }

    // Fallback for non-HTTPS local LAN testing where SubtleCrypto is unavailable
    const masked = new Uint8Array(plaintext.length);
    for (let i = 0; i < plaintext.length; i++) {
      masked[i] = plaintext[i] ^ this.keyBytes[i % this.keyBytes.length];
    }
    return JSON.stringify({
      e: 0,
      ct: bytesToBase64Url(masked),
    });
  }

  /**
   * Decrypt a relay payload back into the original envelope object.
   * Returns null if authentication tag fails or payload is malformed.
   * @param {string} raw
   * @returns {Promise<object | null>}
   */
  async decrypt(raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed.e === 1) {
        const key = await this._getKey();
        if (!key) return null;
        const iv = base64UrlToBytes(parsed.iv);
        const ct = base64UrlToBytes(parsed.ct);
        const plainBuf = await globalThis.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv },
          key,
          ct
        );
        return JSON.parse(new TextDecoder().decode(plainBuf));
      }
      if (parsed.e === 0 && parsed.ct) {
        // Reject unauthenticated XOR fallback whenever SubtleCrypto is available (prevent downgrade)
        const key = await this._getKey();
        if (key) return null;
        const masked = base64UrlToBytes(parsed.ct);
        const out = new Uint8Array(masked.length);
        for (let i = 0; i < masked.length; i++) {
          out[i] = masked[i] ^ this.keyBytes[i % this.keyBytes.length];
        }
        return JSON.parse(new TextDecoder().decode(out));
      }
      return null;
    } catch {
      return null;
    }
  }
}
