# Stateless Telegram Webhook (`webhook/worker.js`)

Опциональный Cloudflare Worker (~120 строк, без БД) для мгновенного запуска дуэлей 1v1 из любого группового чата Telegram через:
- команду `/duel` (Классик) или `/duel blitz` (Блиц);
- inline-вызов `@squol_dicethrone_bot` в любом чате.

Токен комнаты генерируется в точном бинарном формате `web/js/net/room-codec.js` (30 байт → 40 символов Base64URL), поэтому серверное состояние не требуется.

## Деплой (Cloudflare Workers Free Tier)

1. В `@BotFather` включите inline-режим (`/setinline` для `@squol_dicethrone_bot`) и добавьте команду `/duel` (`/setcommands`).
2. Задайте секреты в директории `webhook/`:
   ```bash
   npx wrangler secret put BOT_TOKEN
   npx wrangler secret put WEBHOOK_SECRET
   ```
3. Задеплойте Worker:
   ```bash
   npx wrangler deploy
   ```
4. Привяжите вебхук к боту:
   ```bash
   curl -X POST "https://api.telegram.org/bot<BOT_TOKEN>/setWebhook" \
     -H "Content-Type: application/json" \
     -d '{"url":"https://<your-worker>.workers.dev","secret_token":"<WEBHOOK_SECRET>"}'
   ```
