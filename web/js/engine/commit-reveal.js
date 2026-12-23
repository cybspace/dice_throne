/**
 * Commit-Reveal primitives (SHA-256) for fair shared RNG seeds
 * and blind simultaneous hero selection without a game server.
 */

import { sha256Hex, sha256HexSync } from './rng.js';

/**
 * Stable JSON stringifier (sorts object keys recursively).
 * @param {unknown} value
 * @returns {string}
 */
export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalJson).join(',') + ']';
  }
  const keys = Object.keys(value).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
}

let fallbackEntropyCounter = 0;

/**
 * Cryptographically strong random hex string (zero Math.random usage for headless purity).
 * @param {number} byteLen
 * @returns {string}
 */
export function randomHex(byteLen = 16) {
  const bytes = new Uint8Array(byteLen);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let hex = '';
  while (hex.length < byteLen * 2) {
    fallbackEntropyCounter += 1;
    hex += sha256HexSync(`dtl-entropy|${Date.now()}|${fallbackEntropyCounter}`);
  }
  return hex.slice(0, byteLen * 2);
}

/**
 * Create an async commit for any JSON payload.
 * @param {unknown} payload
 * @param {string} [salt]
 */
export async function createCommit(payload, salt = randomHex(16)) {
  const preimage = `${canonicalJson(payload)}|${salt}`;
  const hash = await sha256Hex(preimage);
  return { hash, payload, salt };
}

/**
 * Verify a revealed payload + salt against a previously received commit hash.
 * @param {string} commitHash
 * @param {unknown} payload
 * @param {string} salt
 * @returns {Promise<boolean>}
 */
export async function verifyCommit(commitHash, payload, salt) {
  if (!commitHash || typeof salt !== 'string') return false;
  const preimage = `${canonicalJson(payload)}|${salt}`;
  const expected = await sha256Hex(preimage);
  return expected === commitHash;
}

/**
 * Synchronous commit/verify helpers for deterministic headless tests.
 */
export function createCommitSync(payload, salt = randomHex(16)) {
  const preimage = `${canonicalJson(payload)}|${salt}`;
  return { hash: sha256HexSync(preimage), payload, salt };
}

export function verifyCommitSync(commitHash, payload, salt) {
  if (!commitHash || typeof salt !== 'string') return false;
  const preimage = `${canonicalJson(payload)}|${salt}`;
  return sha256HexSync(preimage) === commitHash;
}
