/**
 * Optional stateless Telegram Bot webhook for DICE THRONE: ДУЭЛИ (Cloudflare Workers).
 * Zero database, zero external dependencies.
 *
 * Generates the exact 30-byte Base64URL `startapp` token format used by web/js/net/room-codec.js:
 *   byte 0:       protocol version (1)
 *   byte 1:       preset code (0 = classic, 1 = blitz)
 *   bytes 2..13:  roomId (12 random bytes)
 *   bytes 14..29: roomKey (16 random bytes for AES-128-GCM)
 *
 * Supports:
 *   - /duel [classic|blitz] command in groups & private chats
 *   - Inline @bot query (Classic & Blitz challenge cards in any chat)
 *
 * Required secrets / env vars (see webhook/wrangler.toml & webhook/README.md):
 *   BOT_TOKEN       - Telegram Bot API token (Cloudflare Secret)
 *   WEBHOOK_SECRET  - Secret token set via setWebhook `secret_token` (Cloudflare Secret)
 *   BOT_USERNAME    - Bot username without @ (default: squol_dicethrone_bot)
 *   APP_SHORT_NAME  - Optional named Mini App short_name (empty for Main Mini App)
 */

const PROTOCOL_VERSION = 1;
const PRESETS = {
  classic: { code: 0, title: 'Классик (30 HP · 45с)', short: 'Классик' },
  blitz: { code: 1, title: 'Блиц (22 HP · 25с)', short: 'Блиц' },
};

function createStartAppToken(presetCode = 0) {
  const buf = new Uint8Array(30);
  crypto.getRandomValues(buf);
  buf[0] = PROTOCOL_VERSION;
  buf[1] = presetCode & 0xff;
  let bin = '';
  for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function buildDirectLink(env, token) {
  const bot = String(env.BOT_USERNAME || 'squol_dicethrone_bot').replace(/^@/, '').trim();
  const shortName = String(env.APP_SHORT_NAME || '').trim();
  const encoded = encodeURIComponent(token);
  return shortName
    ? `https://t.me/${bot}/${shortName}?startapp=${encoded}`
    : `https://t.me/${bot}?startapp=${encoded}`;
}

async function callTelegram(env, method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    console.error(`[webhook] Telegram ${method} failed:`, res.status, await res.text());
  }
}

function buildChallengeKeyboard(url, label) {
  return {
    inline_keyboard: [[{ text: label, url }]],
  };
}

export default {
  async fetch(request, env) {
    if (request.method === 'GET') {
      return new Response('DICE THRONE webhook OK', { status: 200 });
    }
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405 });
    }
    if (env.WEBHOOK_SECRET) {
      const incoming = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
      if (incoming !== env.WEBHOOK_SECRET) {
        return new Response('Forbidden', { status: 403 });
      }
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return new Response('Bad Request', { status: 400 });
    }

    // 1. Inline mode: @squol_dicethrone_bot in any chat
    if (update.inline_query) {
      const iq = update.inline_query;
      const classicUrl = buildDirectLink(env, createStartAppToken(PRESETS.classic.code));
      const blitzUrl = buildDirectLink(env, createStartAppToken(PRESETS.blitz.code));
      const results = [
        {
          type: 'article',
          id: `classic_${crypto.randomUUID().slice(0, 8)}`,
          title: '⚔️ Дуэль: Классик (30 HP · 45с)',
          description: 'Создать новый стол 1v1 с картами CP',
          input_message_content: {
            message_text:
              '⚔️ Вызов на дуэль в «Трон кубов»!\nРежим: Классик (30 HP · 45с). Кто готов бросить кости?',
          },
          reply_markup: buildChallengeKeyboard(classicUrl, '🎲 Принять вызов (Классик)'),
        },
        {
          type: 'article',
          id: `blitz_${crypto.randomUUID().slice(0, 8)}`,
          title: '⚡ Дуэль: Блиц (22 HP · 25с)',
          description: 'Быстрый матч 1v1 на коротком таймере',
          input_message_content: {
            message_text:
              '⚡ Быстрый вызов в «Трон кубов»!\nРежим: Блиц (22 HP · 25с). Заходи за стол!',
          },
          reply_markup: buildChallengeKeyboard(blitzUrl, '⚡ Принять вызов (Блиц)'),
        },
      ];
      await callTelegram(env, 'answerInlineQuery', {
        inline_query_id: iq.id,
        results,
        cache_time: 0,
        is_personal: true,
      });
      return new Response('ok');
    }

    // 2. Group / private chat command: /duel [classic|blitz]
    const msg = update.message;
    const text = (msg?.text || '').trim();
    const cmdMatch = text.match(/^\/duel(?:@[A-Za-z0-9_]+)?(?:\s+(\S+))?/i);
    if (msg && cmdMatch) {
      const arg = (cmdMatch[1] || '').toLowerCase();
      const preset =
        arg === 'blitz' || arg === 'блиц' ? PRESETS.blitz : PRESETS.classic;
      const url = buildDirectLink(env, createStartAppToken(preset.code));
      const sender = msg.from?.first_name || 'Дуэлянт';
      await callTelegram(env, 'sendMessage', {
        chat_id: msg.chat.id,
        text: `⚔️ ${sender} открыл стол в «Трон кубов»!\nРежим: ${preset.title}\nЖми кнопку ниже, чтобы зайти в дуэль 1v1:`,
        reply_markup: buildChallengeKeyboard(url, `🎲 Принять вызов (${preset.short})`),
      });
    }

    return new Response('ok');
  },
};
