/**
 * Lazy Telegram Mini App Bridge.
 * Zero external requests outside Telegram WebView; loads telegram-web-app.js asynchronously
 * with a 3500ms timeout only when Telegram WebView markers are detected.
 */

const TG_SDK_URL = 'https://telegram.org/js/telegram-web-app.js';

/**
 * Registered Telegram Bot & Mini App settings for native Direct Links.
 * Main Mini App (Bot API 7.10+): https://t.me/<botUsername>?startapp=<token>
 * Named Mini App (/newapp):      https://t.me/<botUsername>/<appShortName>?startapp=<token>
 */
export const TELEGRAM_APP_CONFIG = {
  botUsername: 'squol_dicethrone_bot',
  appShortName: '',
};

function isLocalDevHost() {
  const host = (window.location.hostname || '').toLowerCase();
  return (
    window.location.protocol === 'file:' ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1'
  );
}

function detectTelegramEnv() {
  if (window.Telegram && window.Telegram.WebApp) return true;
  if (window.TelegramWebviewProxy) return true;
  const search = window.location.search + window.location.hash;
  return /tgWebApp(Data|Platform|Version|StartParam)=/i.test(search);
}

function loadScriptWithTimeout(src, timeoutMs = 3500) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (ok) => {
      if (settled) return;
      settled = true;
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), timeoutMs);
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => {
      clearTimeout(timer);
      done(true);
    };
    script.onerror = () => {
      clearTimeout(timer);
      done(false);
    };
    document.head.appendChild(script);
  });
}

export class TelegramBridge {
  constructor() {
    this.tg = null;
    this.isTelegram = false;
    this.startParam = null;
    this.chatInstance = null;
    this.chatType = null;
    this.user = null;
    this._backHandler = null;
  }

  async init({ onDeactivated, onActivated } = {}) {
    // Also read fallback `?startapp=` and optional `?chat=` (for browser testing of chat_instance lobby)
    const urlParams = new URLSearchParams(window.location.search);
    this.startParam = urlParams.get('startapp') || urlParams.get('tgWebAppStartParam') || null;
    this.chatInstance = urlParams.get('chat') || null;

    if (detectTelegramEnv()) {
      if (!window.Telegram || !window.Telegram.WebApp) {
        await loadScriptWithTimeout(TG_SDK_URL, 3500);
      }
      if (window.Telegram && window.Telegram.WebApp) {
        this.tg = window.Telegram.WebApp;
        this.isTelegram = true;
        this._setupWebApp({ onDeactivated, onActivated });
      }
    }

    return {
      isTelegram: this.isTelegram,
      startParam: this.startParam,
      chatInstance: this.chatInstance,
      chatType: this.chatType,
      user: this.user,
    };
  }

  _setupWebApp({ onDeactivated, onActivated }) {
    const tg = this.tg;
    try {
      tg.ready();
      tg.expand();
      tg.disableVerticalSwipes?.();
      tg.lockOrientation?.();
      tg.setHeaderColor?.('#110f17');
      tg.setBackgroundColor?.('#08070c');
    } catch {
      // ignore unsupported older TMA API calls
    }

    const unsafe = tg.initDataUnsafe || {};
    if (unsafe.start_param) {
      this.startParam = unsafe.start_param;
    }
    if (unsafe.chat_instance) {
      this.chatInstance = unsafe.chat_instance;
    }
    this.chatType = unsafe.chat_type || null;

    if (unsafe.user) {
      this.user = {
        id: `tg_${unsafe.user.id}`,
        name: unsafe.user.first_name || unsafe.user.username || 'Игрок',
      };
    }

    const applySafeArea = () => {
      const top =
        (tg.safeAreaInset?.top || 0) + (tg.contentSafeAreaInset?.top || 0);
      const bottom =
        (tg.safeAreaInset?.bottom || 0) + (tg.contentSafeAreaInset?.bottom || 0);
      document.documentElement.style.setProperty('--tg-safe-top', `${top}px`);
      document.documentElement.style.setProperty('--tg-safe-bottom', `${bottom}px`);
    };
    applySafeArea();

    tg.onEvent?.('safeAreaChanged', applySafeArea);
    tg.onEvent?.('contentSafeAreaChanged', applySafeArea);
    tg.onEvent?.('deactivated', () => onDeactivated?.());
    tg.onEvent?.('activated', () => onActivated?.());
  }

  haptic(kind) {
    const hf = this.tg?.HapticFeedback;
    if (!hf) return;
    try {
      if (kind === 'light' || kind === 'medium' || kind === 'heavy') {
        hf.impactOccurred(kind);
      } else if (kind === 'success' || kind === 'warning' || kind === 'error') {
        hf.notificationOccurred(kind);
      }
    } catch {
      // ignore
    }
  }

  setBackButton(visible, handler) {
    const bb = this.tg?.BackButton;
    if (!bb) return;
    if (this._backHandler) {
      bb.offClick(this._backHandler);
      this._backHandler = null;
    }
    if (visible && handler) {
      this._backHandler = handler;
      bb.onClick(handler);
      bb.show();
    } else {
      bb.hide();
    }
  }

  /**
   * Build invite URL: native Telegram Direct Link on production / inside Telegram,
   * or local static page URL when testing on localhost/127.0.0.1.
   * @param {string} token
   */
  buildInviteUrl(token) {
    const encoded = encodeURIComponent(token);
    const bot = (TELEGRAM_APP_CONFIG.botUsername || '').replace(/^@/, '').trim();
    const shortName = (TELEGRAM_APP_CONFIG.appShortName || '').trim();

    if (bot && (this.isTelegram || !isLocalDevHost())) {
      return shortName
        ? `https://t.me/${bot}/${shortName}?startapp=${encoded}`
        : `https://t.me/${bot}?startapp=${encoded}`;
    }

    const base = `${window.location.origin}${window.location.pathname}`;
    return `${base}?startapp=${encoded}`;
  }

  /**
   * Share challenge directly to a Telegram group chat (100% static flow) or clipboard fallback.
   */
  async shareChallenge(token, presetName) {
    const inviteUrl = this.buildInviteUrl(token);
    const text = `Вызываю на дуэль в «Трон кубов» (${presetName})! Бросай кости!`;

    if (this.tg?.openTelegramLink) {
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteUrl)}&text=${encodeURIComponent(text)}`;
      this.tg.openTelegramLink(shareUrl);
      return { method: 'telegram', url: inviteUrl };
    }

    if (navigator.share) {
      try {
        await navigator.share({ title: 'Трон кубов — Дуэль 1v1', text, url: inviteUrl });
        return { method: 'webshare', url: inviteUrl };
      } catch {
        // user cancelled -> fall through to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(inviteUrl);
      return { method: 'clipboard', url: inviteUrl };
    } catch {
      return { method: 'manual', url: inviteUrl };
    }
  }
}
