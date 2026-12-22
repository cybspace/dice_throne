/**
 * Headless logical turn & reaction timer (no window/setInterval dependencies).
 * Driven by external monotonic timestamps (Date.now() or performance.now()).
 */

export class TurnTimer {
  constructor() {
    this.active = false;
    this.durationMs = 0;
    this.graceMs = 1800;
    this.startedAt = 0;
    this.firedTimeout = false;
  }

  /**
   * Start or restart timer for a turn or reaction window.
   * @param {number} durationSec
   * @param {number} nowMs
   * @param {number} [graceMs]
   */
  start(durationSec, nowMs, graceMs = 1800) {
    this.active = durationSec > 0;
    this.durationMs = Math.max(0, durationSec * 1000);
    this.graceMs = graceMs;
    this.startedAt = nowMs;
    this.firedTimeout = false;
  }

  stop() {
    this.active = false;
    this.firedTimeout = false;
  }

  /**
   * Compute remaining visible time and whether the timeout (including grace buffer) elapsed.
   * @param {number} nowMs
   * @param {boolean} [includeGrace]
   */
  sample(nowMs, includeGrace = false) {
    if (!this.active) {
      return { active: false, remainingMs: 0, remainingSec: 0, ratio: 0, expired: false };
    }
    const elapsed = Math.max(0, nowMs - this.startedAt);
    const remainingMs = Math.max(0, this.durationMs - elapsed);
    const limit = this.durationMs + (includeGrace ? this.graceMs : 0);
    const expired = elapsed >= limit;
    const ratio = this.durationMs > 0 ? remainingMs / this.durationMs : 0;
    return {
      active: true,
      remainingMs,
      remainingSec: Math.ceil(remainingMs / 1000),
      ratio,
      expired,
    };
  }
}
