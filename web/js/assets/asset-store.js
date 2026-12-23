/**
 * Universal Asset Store:
 * - Injects SVG sprite cleanly into DOM
 * - Pre-decodes all preload raster images (portraits / tavern art) via img.decode()
 *   before entering the game scene so there are zero frame hitches in Telegram WebView.
 */

export class AssetStore {
  constructor() {
    this.manifest = null;
    this.images = new Map();
    this.loaded = false;
  }

  _withVersion(path, version) {
    if (!version) return path;
    const sep = path.includes('?') ? '&' : '?';
    return `${path}${sep}v=${encodeURIComponent(version)}`;
  }

  async _fetchFreshOrCached(url) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res && res.ok) return res;
    } catch {
      // Offline PWA fallback -> let Service Worker serve from cache
    }
    return fetch(url);
  }

  async init(version = '') {
    if (this.loaded) return;
    try {
      const mRes = await this._fetchFreshOrCached(
        this._withVersion('./assets/manifest.json', version)
      );
      if (mRes && mRes.ok) {
        this.manifest = await mRes.json();
      }
      const items = this.manifest?.preload || [];

      const spriteEntry = items.find((a) => a.type === 'svg-sprite');
      const spritePath = spriteEntry ? spriteEntry.path : './assets/icons/sprite.svg';
      const sRes = await this._fetchFreshOrCached(this._withVersion(spritePath, version));
      if (sRes && sRes.ok) {
        const svgText = await sRes.text();
        let host = document.getElementById('svg-sprite-host');
        if (!host) {
          host = document.createElement('div');
          host.id = 'svg-sprite-host';
          host.setAttribute('aria-hidden', 'true');
          host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none;';
          document.body.prepend(host);
        }
        host.innerHTML = svgText;
      }

      // Pre-decode all raster images cleanly
      const imageEntries = items.filter((a) => a.type === 'image');
      await Promise.all(
        imageEntries.map(
          (entry) =>
            new Promise((resolve) => {
              const img = new Image();
              img.src = entry.path;
              img
                .decode()
                .then(() => {
                  this.images.set(entry.id, img);
                  resolve();
                })
                .catch(() => resolve());
            })
        )
      );

      this.loaded = true;
    } catch (err) {
      console.warn('[AssetStore] preload warning:', err);
    }
  }
}

/**
 * Inline SVG <use> helper.
 * @param {string} iconId
 * @param {string} [cls]
 */
export function svgIcon(iconId, cls = 'ico') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#${iconId}"></use></svg>`;
}
