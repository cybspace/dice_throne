/**
 * Versioned localStorage + per-tab sessionStorage persistence (Strict Non-Frame I/O).
 * - Outside Telegram, each browser tab gets a unique `tabClientId` in sessionStorage
 *   so two tabs on the same browser can play a live 1v1 duel against each other,
 *   while refreshing the same tab preserves its identity for reconnect!
 */

const META_KEY = 'dtl_meta_v1';
const TAB_ID_KEY = 'dtl_tab_id_v1';
const MATCH_PREFIX = 'dtl_match_';
const MAX_CACHED_MATCHES = 4;

function getOrCreateTabId() {
  try {
    let id = sessionStorage.getItem(TAB_ID_KEY);
    if (!id) {
      id = `web_${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(TAB_ID_KEY, id);
    }
    return id;
  } catch {
    return `web_${Math.random().toString(36).slice(2, 10)}`;
  }
}

export class SaveStore {
  loadMeta() {
    const tabId = getOrCreateTabId();
    try {
      const raw = localStorage.getItem(META_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          return {
            ...parsed,
            clientId: tabId,
            displayName: parsed.displayName || `Дуэлянт-${tabId.slice(-3).toUpperCase()}`,
          };
        }
      }
    } catch {
      // ignore corrupted storage
    }
    const fresh = {
      v: 1,
      clientId: tabId,
      displayName: `Дуэлянт-${tabId.slice(-3).toUpperCase()}`,
      muted: false,
      presetId: 'classic',
      stats: { wins: 0, losses: 0, draws: 0 },
    };
    this.saveMeta(fresh);
    return fresh;
  }

  saveMeta(meta) {
    try {
      localStorage.setItem(META_KEY, JSON.stringify(meta));
    } catch {
      // ignore quota errors
    }
  }

  /**
   * Key match cache by roomId + localUserId so two tabs on localhost don't overwrite each other's role.
   */
  saveMatch(roomId, payload) {
    try {
      const suffix = payload.localUserId ? `_${payload.localUserId}` : '';
      localStorage.setItem(`${MATCH_PREFIX}${roomId}${suffix}`, JSON.stringify(payload));
      this._pruneOldMatches();
    } catch {
      // ignore quota errors
    }
  }

  loadMatch(roomId, localUserId) {
    try {
      const suffix = localUserId ? `_${localUserId}` : '';
      const raw = localStorage.getItem(`${MATCH_PREFIX}${roomId}${suffix}`);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  _pruneOldMatches() {
    try {
      const entries = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(MATCH_PREFIX)) {
          let updatedAt = 0;
          try {
            const parsed = JSON.parse(localStorage.getItem(key) || '{}');
            updatedAt = parsed.updatedAt || 0;
          } catch {
            updatedAt = 0;
          }
          entries.push({ key, updatedAt });
        }
      }
      entries.sort((a, b) => b.updatedAt - a.updatedAt);
      for (let i = MAX_CACHED_MATCHES * 2; i < entries.length; i++) {
        localStorage.removeItem(entries[i].key);
      }
    } catch {
      // ignore
    }
  }
}
