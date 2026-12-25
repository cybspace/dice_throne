# ARCHITECTURE.md — Техническая архитектура `DICE THRONE: ДУЭЛИ`

> **Актуальная версия:** `v0.7.13` · **Стек:** Zero-Build Vanilla ES2022 + Telegram Mini App + Offline PWA
> **Связанные документы:** [GAME_DESIGN.md](./GAME_DESIGN.md) · [ROADMAP.md](./ROADMAP.md) · [GEMINI.md](./GEMINI.md) · [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg)

---

## 1. Слои и границы модулей

Публикуется чистая статика из `web/` без сборщиков и бэкенда. Все 3 режима (`Online 1v1`, `vs AI`, `Hotseat`) работают поверх единого headless-ядра `GameEngine`.

```text
web/js/
├── data/       # Чистые конфиги без побочных эффектов
├── engine/     # 100% Headless-ядро (импорты только из engine/ и data/)
├── net/        # Serverless Online 1v1 (startapp, AES-GCM, MQTT/WSS, SessionManager, ChatLobby)
├── render/     # DOM-рендер арены, 3D CSS-кубы, Canvas 2D FX
├── ui/         # Модалки и виджеты (инспектор, лобби, инструкция, escapeHtml)
├── platform/   # Ленивый Telegram Mini App Bridge
├── storage/    # Профиль, per-tab clientId, кэш матчей для Reconnect
├── audio/      # Гибридный Web Audio SFX-движок (сэмплы + синтезатор)
├── assets/     # Инъекция sprite.svg + img.decode() preload
└── app.js      # Главный оркестратор и единый источник APP_VERSION
```

---

## 2. Контракты данных (`web/js/data/`)

- **`heroes.js`:** `HEROES` (`berserker`, `paladin`, `pyromancer`, `shadow`), `HERO_LIST`, `getHeroById`, `getHeroFace`, `getSymbolLabel`. У каждого героя: `faces[6]`, `defenseDice`, `defenseRules` (`block`, `counter`, `heal`, `cp`, `selfStatus`), `emotes[5]`, `skills[6]`.
- **`presets.js`:** `PRESETS` (`classic`, `blitz`), `getPresetById`, `getPresetByCode` (числовой код для `room-codec.js`).
- **`cards.js`:** `TACTICAL_CARDS` (`shift_die`, `reroll_one`, `set_six`, `aegis_ward`), `createInitialCardCharges`, `getTotalCardCharges`, `hasPlayableCard`.
- **`statuses.js`:** `STATUSES` (`bleed`, `burn`, `poison`, `enraged`, `fire_mastery`, `armor`, `evasive`), `getStatusDef`.
- **`arenas.js`:** `ARENAS` (`tavern`, `forge`, `cathedral`, `crypt`), `pickArenaForSeed(matchSeed)` — детерминированный выбор стола по общему `matchSeed`.

---

## 3. Headless-движок (`web/js/engine/`)

**Инвариант чистоты (проверяется `verify_project.py`):** запрещены обращения к `window`, `document`, `localStorage`, `sessionStorage`, `WebSocket`, `RTCPeerConnection`, `AudioContext`, `Telegram`, `Math.random`.

- **Конечный автомат (`actions.js`, `game-engine.js`):**
  - `PHASES`: `HERO_PICK` → `OFFENSE_ROLL` → `SKILL_SELECT` → `REACTION_WINDOW` → `DEFENSE_ROLL` → `MATCH_END`.
  - `ACTION_TYPES`: `SELECT_HERO`, `ROLL_DICE`, `FINISH_ROLLING`, `SELECT_SKILL`, `PLAY_CARD`, `PASS_REACTION`, `ROLL_DEFENSE`, `TIMEOUT_AUTO`, `RESIGN`.
  - Формат команды: `{ seq, actor, type, payload }` со строгим `seq === state.seq + 1`.
  - Ключевые коды отказа `PLAY_CARD`: `NO_CARD_CHARGES`, `NOT_ENOUGH_CP`, `ARMOR_ALREADY_ACTIVE`, `DICE_LOCKED_AFTER_REACTION`.
- **Детерминизм (`rng.js`, `commit-reveal.js`, `clock.js`):**
  - PRNG `mulberry32(matchSeed)` + хэш состояния `fnv1a32Hex` (`computeStateHash`); сериализация `exportSnapshot()` / `importSnapshot()`; zero-alloc `peekState()`.
  - `TurnTimer` (`clock.js`): чистый таймер, работает во всех режимах (`online`, `ai`, `hotseat`); в онлайне ожидающий игрок может отправить `TIMEOUT_AUTO` после grace-буфера.
- **События `EventBus` (`engine.subscribe`):** `HERO_SELECTED`, `MATCH_STARTED`, `TURN_STARTED`, `UPKEEP_DOT`, `DICE_ROLLED`, `ROLLING_FINISHED`, `CARD_PLAYED`, `SKILL_DISRUPTED`, `SKILL_SELECTED`, `REACTION_OPENED`, `REACTION_PASSED`, `EVASION_ROLLED`, `DEFENSE_OPENED`, `DEFENSE_ROLLED`, `COMBAT_RESOLVED`, `MATCH_ENDED`.
- **AI (`ai-bot.js`, `combo-matcher.js`):** перебор всех `32` масок `held` по EV поверх `evaluateMatchesFast`, учёт `defenseRules`, всех 4 карт `CP`, зарядов, `reactionUsedThisTurn` и всех 7 статусов.

---

## 4. Serverless Online 1v1 (`web/js/net/`, `save-store.js`)

- **`room-codec.js`:** бинарный `startapp`-токен `30` байт → `40` символов Base64URL (`≤ 512`): `[v, presetCode, roomId(12B), roomKey(16B)]`.
- **`crypto-room.js`:** `AES-128-GCM` (Web Crypto) на `roomKeyHex`; XOR-фоллбэк запрещён при доступном `SubtleCrypto`.
- **`transport-wss.js`:** Multi-Relay MQTT 3.1.1 over WSS (4 публичных брокера, приоритет на порту `443` `public.cloud.shiftr.io`) + локальное зеркало `BroadcastChannel`. Включает сборку фрагментированных фреймов (`parseMqttStream`) с отбрасыванием битых/сверхкрупных фреймов (`> 256 КБ`), watchdog зомби-сокетов (`PINGREQ`/`PINGRESP`), `ensureConnected()` при возврате из фона, защиту до `AES-GCM decrypt` (лимит `64 КБ`, дедупликация сырого шифротекста, `rate-limit` `40` пак./с) и обработку кода перегрузки `4029 Server Full` (остановка reconnect-backoff, статус `server_full`).
- **`session-manager.js`:**
  - Роли: `P1` (хост), `P2` (соперник), `Spectator` (учёт через `Set`).
  - Проверка совместимости `APP_VERSION` в `HELLO`/`JOIN_ACCEPT` (и ответе `VERSION_MISMATCH`): при расхождении версий хендшейк останавливается и показывается плашка обновления с `forceHardRefresh()`.
  - Честный старт: `Commit-Reveal` (`SHA-256`) для `matchSeed` и слепого выбора героев (`HERO_COMMIT`/`HERO_REVEAL`).
  - Эфемерные сигналы (без `seq`): `PREVIEW_HOLD`, `CHAT` (E2EE эмоции), `BRIEFING_READY`.
  - Надёжность и Reconnect: `ACTION_ACK` + ретрансмит неподтверждённого `ACTION`, `PING`/`PONG` с `{ seq, stateHash }` и автолечение через `SYNC_REQ`/`SYNC_STATE`, тай-брейк при равном `seq` в пользу `P1`, верификация `actionLog`/`stateHash` на изолированном `GameEngine`, игнор отката `incomingSeq < currentSeq`, сохранение `actionLog[]` в `localStorage`.
- **`chat-lobby.js` (`ChatLobbyDirectory`):** открытые столы группового чата по `chat_instance` (или `?chat=`): приватный хэшированный топик + `AES-128-GCM` ключ из `chat_instance`, `TABLE_ADVERT` / `TABLE_QUERY` / `TABLE_CLOSED` с валидацией токена, throttle ответов на `TABLE_QUERY` и лимитами против спама (`1` стол на `hostId`, глобальный кап `MAX_CHAT_TABLES = 24`).
- **`save-store.js`:** вне Telegram — per-tab `clientId` в `sessionStorage` (для игры 2 вкладок в одном браузере).

---

## 5. UI, рендер, звук и ассеты (`render/`, `ui/`, `audio/`, `assets/`, `app.js`)

- **Вёрстка (`index.html`, `tokens.css`, `base.css`, `home-lobby.css`, `arena.css`, `modals.css`):** портретная сетка `9:16` (`max-width: 440px`), safe-area через `--tg-safe-top`/`--tg-safe-bottom`. В `.dice-stage` единственный flow-элемент — `#dice-row`; все оверлеи (`#stage-title`, `#reaction-bar`, `#card-picker-bar`, баннеры паузы/реконнекта/зрителя) строго `position: absolute`.
- **`SceneRenderer` (`scene-renderer.js`), `DiceRenderer` (`dice-renderer.js`) и `app.js`:** постоянные DOM-узлы 3D-кубов (`DiceRenderer`), карточек игроков и 6 полосок скиллов; тематический стол `dataset.arena`; визуальные очереди витрин вынесены в `ShowcaseController` (`showcase-controller.js`: `cardShowcase`, `evasionShowcase`, `defenseShowcase`, пошаговая очередь тиков `dotQueue`); онлайн-жизненный цикл, чат-лобби и обработка `4029 Server Full` / несовпадения `APP_VERSION` — в `OnlineController` (`online-controller.js`); легковесное обновление таймера `updateTimer()` без полного перерендера.
- **`ParticleFX` (`particles.js`):** Canvas 2D анимации скиллов (без тяжёлого `shadowBlur`) + screen shake.
- **`SoundEngine` (`sfx.js`):** гибридный Web Audio (ленивое декодирование сэмплов из `web/assets/audio/` + процедурный fallback); unlock строго в user-gesture для iOS WKWebView, `audioSession.type = 'playback'`, `suspend()` по `visibilitychange`/`deactivated`.
- **UI-модули (`ui/`):** `dom-utils.js` (`escapeHtml`), `CardInspector` (инспектор скиллов/статусов, Книга, 3-строчное окно карт `CP`), `DuelLobbyUI` (сетка 4 героев `2×2`, плашка переполнения `4029 Server Full` с переходом в `Против AI`), `InteractiveTutorial` (справочник с 5 вкладками и переключателем 4 героев без таймера), `ShowcaseController`, `OnlineController`.
- **Ассеты (`asset-store.js`, `assets/manifest.json`):** инъекция `sprite.svg?v=<APP_VERSION>` (`no-store` + fallback SW) и `img.decode()` preload (4 портрета + 4 арены); 5 ленивых аудио-сэмплов. Бюджет: `≤ 1024 КБ` (сейчас `348.5 КБ`).

---

## 6. Telegram Bridge, Webhook, Service Worker и CI/CD

- **Telegram Bridge (`platform/telegram.js`):** асинхронная загрузка `telegram-web-app.js` (`3500 мс`) только в WebView; Direct Links через `TELEGRAM_APP_CONFIG.botUsername = 'squol_dicethrone_bot'` (`https://t.me/<bot>?startapp=<token>`, локальный fallback на `localhost`).
- **Stateless Webhook (`webhook/`):** Cloudflare Worker без БД; совместимый 30-байтовый токен `startapp`, `/duel [blitz]` и inline `@bot` с проверкой `X-Telegram-Bot-Api-Secret-Token`.
- **Service Worker (`web/sw.js`) и защита от Split-Brain ESM:**
  - `<script type="importmap">` в `index.html` мапит все 31 модуль `web/js/**/*.js` на `?v=<APP_VERSION>`.
  - Кэши `dtl-code-<APP_VERSION>` и `dtl-assets-<APP_VERSION>`. Precache и `navigate` всегда обходят HTTP-кэш WebView (`?_swv=...` + `cache: 'no-store'`, без `cache.addAll()`); запросы `req.cache === 'reload'` идут напрямую в сеть.
  - Версионированный код `?v=<VER>` → `Cache-First`; медиа → `Cache-First`; манифесты → `Network-First`; cross-origin/WSS → bypass.
  - Регистрация SW идёт с `./sw.js?v=<APP_VERSION>`; `forceHardRefresh()` и `_warmHttpShellCacheOnce()` перезаписывают дисковый HTTP-кэш (`./`, `./index.html`, `./sw.js`) через `{ cache: 'reload' }`; `init()` сверяет `assets/manifest.json#appVersion` с `APP_VERSION`.
- **CI/CD (`.github/workflows/deploy-pages.yml`):** на push в `main` — `verify_project.py` → Node.js прогон `web/tests/engine.test.js` → публикация `web/` на GitHub Pages.

---

## 7. Верификация и автотесты

- **`scripts/bump_version.py`:** атомарный подъём версии во всех файлах кода (включая автоскан `web/css/*.css`), `importmap`, `sw.js`, `assets/manifest.json` и 4 `.md`.
- **`scripts/ship.py`:** `bump` → `verify_project.py` → headless `web/test.html` (авто при правках `web/js/` или `web/index.html`) → `git add/commit/push`.
- **`tests/verify_project.py`:** версии (с автосканом `web/css/*.css`), `importmap`, `sw.js` (запрет `cache.addAll()` + `no-store` + `PRECACHE_ASSETS`), `manifest.webmanifest`, `assets/manifest.json` + бюджет + `sprite.svg`, HTML/security/`getElementById`, граф ESM и чистота `engine/`, гигиена репозитория (`≤ 1 МБ` на tracked/unignored файл, запрет локальных заметок/сырых артов, хук бренд-фильтра для P2), HTTP 200 smoke-test.
- **`web/test.html` + `web/tests/engine.test.js` (19 сьютов):** комбо-матчер, защита 3/4 куба, Commit-Reveal, `room-codec`, `TurnTimer`, детерминированный реплей/снапшот, окно реакции/карты `CP`/заряды, механики Пироманта и Тени, матрица баланса `4×4` (`360` боёв AI vs AI), `RoomCrypto` + E2E `SessionManager`, фрагментированный `parseMqttStream`, `pickArenaForSeed`, `ChatLobbyDirectory` (вкл. лимиты спама), автолечение потерянного `ACTION` и split-brain арбитраж, разбор `SUBACK`/`PINGRESP`, несовпадение `APP_VERSION` в хендшейке, защита от флуда/сверхкрупных пакетов до `AES-GCM decrypt`, обработка `4029 Server Full`.
