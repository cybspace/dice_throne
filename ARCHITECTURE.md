# ARCHITECTURE.md — Техническая реализация `DICE THRONE: ДУЭЛИ`

> **Актуальная версия:** `v0.7.9` · **Стек:** Zero-Build Vanilla ES2022 + Telegram Mini App + Offline PWA  
> **Связанные документы:** [GAME_DESIGN.md](./GAME_DESIGN.md) (правила и баланс) · [ROADMAP.md](./ROADMAP.md) (бэклог) · [GEMINI.md](./GEMINI.md) (правила работы и грабли) · [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) (эталон визуала)

---

## 1. Структура модулей и границы слоёв

Приложение публикуется как **чистая статика из `web/`** без сборщиков, `node_modules` и бэкенда. Все 3 режима игры работают поверх единого детерминированного headless-ядра `GameEngine`.

```text
web/js/
├── data/       # Чистые конфиги и хелперы без побочных эффектов
├── engine/     # 100% Headless-ядро (зависит только от engine/ и data/)
├── net/        # Serverless Online 1v1 (startapp, AES-GCM, MQTT/WSS, SessionManager)
├── render/     # DOM-рендер арены, 3D CSS-кубы, Canvas 2D эффекты
├── ui/         # Модальные окна и виджеты (инспектор, лобби, 60с инструктаж)
├── platform/   # Ленивый Telegram Mini App Bridge
├── storage/    # Профиль, per-tab clientId, логи матчей для Reconnect
├── audio/      # Процедурный Web Audio синтезатор
├── assets/     # Инъекция sprite.svg + preload изображений через img.decode()
└── app.js      # Главный оркестратор приложения (единый источник APP_VERSION)
```

---

## 2. Контракты слоя данных (`web/js/data/`)

> Игровые значения, формулы урона, скиллы и баланс см. в [GAME_DESIGN.md](./GAME_DESIGN.md).

- **`heroes.js`:** экспорты `HEROES` (`berserker`, `paladin`, `pyromancer`, `shadow`), `HERO_LIST`, `getHeroById(id)`, `getHeroFace(hero, value)`, `getSymbolLabel(hero, symbol)`. Схема героя: `portraitUrl`, `crestIcon`, `defenseDice`, `defenseSummary`, `defenseRules` (поддерживает `block`, `counter`, `heal`, `cp`, `selfStatus`), `faces[6]` (`value`, `symbol`, `label`, `shortLabel`, `icon`), `emotes[5]` (`id`, `label`, `icon`, `text`), `skills[6]` (`matcher`, `effect`, `kind`, `unblockable`, `ultimate`).
- **`presets.js`:** экспорты `PRESETS`, `PRESET_LIST`, `getPresetById(id)`, `getPresetByCode(code)` (числовой код пресета используется в компактном токене `room-codec.js`).
- **`cards.js`:** экспорты `TACTICAL_CARDS`, `getCardById(id)`, `createInitialCardCharges()`, `getTotalCardCharges(map)`, `hasPlayableCard(player, timing, hasFiveDice, dice)` (исключает `aegis_ward` при уже активной Броне и `set_six` при всех шестёрках).
- **`statuses.js`:** экспорты `STATUSES`, `getStatusDef(id)` (`bleed`, `burn`, `poison`, `enraged`, `fire_mastery`, `armor`, `evasive`; каждый статус включает `source` — героя/умения/карту, которые его накладывают).
- **`arenas.js`:** экспорты `ARENAS` (`tavern`, `forge`, `cathedral`, `crypt`), `ARENA_LIST`, `pickArenaForSeed(matchSeed)` — детерминированный автоматический выбор одного из 4 столов `16:9` по общему `matchSeed`, гарантирующий одинаковую арену для обоих игроков и зрителей без изменения сетевого протокола.

---

## 3. Headless-движок (`web/js/engine/`)

**Инвариант чистоты:** модули `web/js/engine/` могут импортировать только `js/engine/` и `js/data/`. Запрещены любые обращения к `window`, `document`, `localStorage`, `sessionStorage`, `WebSocket`, `RTCPeerConnection`, `AudioContext`, `Telegram` и `Math.random` (проверяется автоматически в `tests/verify_project.py`).

### 3.1. Конечный автомат и контракты команд (`actions.js`)
- **`PHASES`:** `HERO_PICK` → `OFFENSE_ROLL` → `SKILL_SELECT` → `REACTION_WINDOW` → `DEFENSE_ROLL` → `MATCH_END` (шаги `Upkeep`, `Resolve`, `Turn End` выполняются детерминированно внутри переходов `game-engine.js`).
- **`ACTION_TYPES`:** `SELECT_HERO`, `ROLL_DICE`, `FINISH_ROLLING`, `SELECT_SKILL`, `PLAY_CARD`, `PASS_REACTION`, `ROLL_DEFENSE`, `TIMEOUT_AUTO`, `RESIGN`.
- **Формат команды:** `{ seq, actor, type, payload }` со строгим последовательным `seq === state.seq + 1`. Ожидаемый актор вычисляется через `getExpectedActor(state)`.
- **Ключевые коды отказов `validateAction` для `PLAY_CARD`:**
  - `NO_CARD_CHARGES` — исчерпаны заряды карты;
  - `NOT_ENOUGH_CP` — не хватает `CP`;
  - `ARMOR_ALREADY_ACTIVE` — запрет сжигания «Эгиды» при уже активной Броне;
  - `DICE_LOCKED_AFTER_REACTION` — атакующему запрещено играть карты модификации после того, как защитник отреагировал в текущий ход (`state.reactionUsedThisTurn === true`).

### 3.2. Детерминизм, события и AI (`game-engine.js`, `rng.js`, `combo-matcher.js`, `clock.js`, `commit-reveal.js`, `ai-bot.js`)
- **PRNG и хеш состояния:** `mulberry32(matchSeed)` (`rng.js`) + `fnv1a32Hex` в `computeStateHash(state)` (хеширует `seq`, `presetId`, `phase`, `turnNumber`, `activePlayer`, `rngState`, `rollsLeft`, `dice`, `held`, `defenseDice`, `reactionUsedThisTurn`, `pendingSkill`, `winner`, `draw`, `players[*].{heroId, hp, cp, cardCharges, statuses}`). Состояние сериализуется через `exportSnapshot()` / `importSnapshot()`; быстрое целевое копирование `cloneState()` и zero-alloc `peekState()` для частых проверок таймера.
- **Окно реакции:** открывается в `_handleSelectSkill` только при `!reactionUsedThisTurn && hasPlayableCard(defender, 'reaction', dice.length === 5, dice)`.
- **События `EventBus` (`engine.subscribe`):** `HERO_SELECTED`, `MATCH_STARTED`, `TURN_STARTED`, `UPKEEP_DOT` (`bleed` / `burn` / `poison`, с `hpBefore`/`hpAfter` и `statusesBefore`/`statusesAfter` для раздельного визуального показа тика), `DICE_ROLLED`, `ROLLING_FINISHED`, `CARD_PLAYED` (`oldVal`, `newVal`, `oldFaceLabel`, `newFaceLabel`, `diceSnapshot`, `offenseHeroId`, `inReaction`, `outcome: 'disrupted'|'survived'|'modified'|'buff'`, `disruptedName`, `survivedName`), `SKILL_DISRUPTED`, `SKILL_SELECTED`, `REACTION_OPENED`, `REACTION_PASSED`, `EVASION_ROLLED` (до защиты: `5–6` избегает урон и пропускает `DEFENSE_ROLL`; `1–4` открывает защиту), `DEFENSE_OPENED`, `DEFENSE_ROLLED` (`defender`, `dice`, `outcome` с `selfStatuses`), `COMBAT_RESOLVED` (`rawDamage`, `blocked`, `armorMitigated`, `evaded`, `evadeRoll`, `finalDamage`, `counterDamage`, `attackerHeal`, `defenderHeal`, `cpGained`, `unblockable`, `ultimate`), `MATCH_ENDED`.
- **Таймер (`clock.js`):** чистый детерминированный `TurnTimer` (`sample()` возвращает `{ active, remainingMs, remainingSec, ratio, expired }`). В `app.js` таймер работает во всех режимах (`online`, `ai`, `hotseat`) и по истечении отправляет `TIMEOUT_AUTO` (в онлайне ожидающий игрок также может детерминированно завершить зависший ход соперника через `session.sendTimeoutAuto()` после grace-буфера), закрывая инспектор и выбор цели карты.
- **AI (`ai-bot.js`):** полный перебор `2^5 = 32` масок `held` по EV поверх быстрого без-аллокационного `evaluateMatchesFast` (`combo-matcher.js`), динамический расчёт матожидания блока/ответки из `defenseRules` соперника, поддержка всех 4 карт (`shift_die`, `reroll_one`, `set_six`, `aegis_ward` с учётом баффов атакующего и летала), `cardCharges`, `reactionUsedThisTurn` и всех 7 статусов (`bleed`, `burn`, `poison`, `enraged`, `fire_mastery`, `armor`, `evasive`).

---

## 4. Serverless Online 1v1 (`web/js/net/` и `web/js/storage/save-store.js`)

- **`room-codec.js`:** кодирует `{ v, roomId, roomKeyHex, presetId }` в строгий Base64URL токен `startapp` длиной `≤ 512` символов.
- **`crypto-room.js`:** шифрование `AES-128-GCM` (Web Crypto API) на базе `roomKeyHex` из токена комнаты — реле-брокер не имеет доступа к содержимому ходов и эмоций; XOR-фоллбэк (`e: 0`) запрещён при доступном `SubtleCrypto` (защита от downgrade).
- **`transport-wss.js`:** Multi-Relay **MQTT 3.1.1 over WSS** (4 независимых публичных брокера, приоритетный — живой порт `443` `wss://public.cloud.shiftr.io/` + `broker.emqx.io:8084`, `broker.hivemq.com:8884`, резерв `mqtt.eclipseprojects.io/mqtt` на порту `443`) + локальное зеркало `BroadcastChannel`; per-socket сборка фрагментированных MQTT-фреймов (`parseMqttStream` с разбором `CONNACK`/`SUBACK`/`PINGRESP`/`PUBLISH`), watchdog полуоткрытых «зомби»-сокетов (`PINGREQ` каждые `10 с`, принудительный recycle при отсутствии `PINGRESP` за `7.5 с`), `ensureConnected()` при возврате из фона/фокуса/TMA `activated`, дедупликация сырого шифротекста до `AES-GCM decrypt`, exponential backoff.
- **`session-manager.js`:**
  - Роли: `P1` (хост), `P2` (соперник), `Spectator` (3-й+ участник; уникальный учёт зрителей через `Set`).
  - Честный старт: `Commit-Reveal` (`SHA-256`) общего `matchSeed` и слепого выбора героев (`HERO_COMMIT` / `HERO_REVEAL`, с защитой от эхо-шторма `SEED_COMMIT`).
  - Эфемерные сигналы без инкремента `seq`: `PREVIEW_HOLD` (живые цепи на кубах соперника с проверкой `senderId`), `CHAT` (E2EE эмоции) и `BRIEFING_READY` (синхронизация готовности после 60-секундного инструктажа с идемпотентной переотправкой в `handshakeTimer` каждые `1.5 с`, эхо-подтверждением, передачей `briefingReady` в `SYNC_STATE` и автозавершением при `seq > 2`).
  - Надёжная доставка и самолечение рассинхрона: `ACTION_ACK` + автоматическая переотправка неподтверждённого `ACTION` каждые `1.5 с` пока `peerKnownSeq < localAction.seq`; `PING`/`PONG` каждые `3.5 с` с передачей `{ seq, stateHash }` и мгновенным обменом `SYNC_REQ`/`SYNC_STATE` при любом расхождении; детерминированный арбитраж конфликта на равном `seq` (приоритет `P1`), ответ свежим `SYNC_STATE` на устаревший `SYNC_STATE`, `handleResume()` форсирует `transport.ensureConnected()`.
  - Безопасность и Reconnect: баннер переподключения (порог `16 с`) с кнопкой `claimDisconnectWin`, `sendTimeoutAuto()` для детерминированного продвижения зависшего хода соперника, проверка авторизации `senderId` для `ACTION` и валидация `actionLog`/`stateHash` на изолированном `GameEngine` перед принятием `SYNC_STATE`, сохранение `actionLog[]` в `localStorage`, защита от отката состояния (`incomingSeq < currentSeq` игнорируется и отвечает свежим `SYNC_STATE`).
- **`save-store.js`:** вне Telegram генерирует **per-tab `clientId` в `sessionStorage`**, чтобы 2 вкладки одного браузера получали разные идентификаторы и могли играть друг с другом.
- **`chat-lobby.js` (`ChatLobbyDirectory`):** эфемерное лобби открытых столов группового чата по `chat_instance` Telegram (или `?chat=<id>` в браузере). Использует `chat_instance` как общий секрет группы (`deriveChatLobbyChannel` → приватный хэшированный MQTT-топик и AES-128-GCM ключ поверх `WssMultiRelayTransport`), чтобы публичный брокер не видел ни ID чата, ни `startapp`-токены; хост публикует `TABLE_ADVERT` каждые `4.5 с` (TTL `15 с`) до подключения соперника, гости запрашивают список через `TABLE_QUERY`, а при занятии/закрытии стола шлётся `TABLE_CLOSED` (с проверкой валидности токена через `decodeRoomToken`).

---

## 5. Рендер, UI, звук и ассеты (`web/js/render/`, `ui/`, `audio/`, `assets/`, `app.js`)

- **Вёрстка (`web/index.html`, `web/css/tokens.css`, `web/css/styles.css`):**
  - Контейнер `#app-shell` (`max-width: 440px`, портретная сетка `9:16`), отступы вырезов через `--tg-safe-top` / `--tg-safe-bottom`; `#screen-arena` жёстко фиксирован по ширине `grid-template-columns: minmax(0, 1fr)` с `overflow: hidden` на `.skills-panel`/`.skill-strip` и фиксированной `height: 44px` у `#btn-primary-cta` (до 1-го броска правый слот полоски скилла не дублирует `shortReq`), чтобы размеры арены и `.dice-stage` никогда не «прыгали» между состояниями.
  - Ключевые зоны арены: `.vs-header` (`#vs-card-left/right` с наложенными на портрет кликабельными бейджами `.portrait-statuses` и DoT-аурой `.portrait-status-fx`, `#vs-timer`, `#vs-round-label`, `#emote-bubble-left/right`), `.dice-stage` (`#dice-row` — единственный flow-элемент с `z-index: 4`, а все всплывающие плашки `#stage-title`, `#reaction-bar` (занимает верхний край `top: 5px` в 1 строку вместо скрываемого `#stage-title`, не перекрывая цифры 1-го ряда кубов), `#spectator-pill`, `#reconnect-banner`, `#briefing-pause-banner`, `#stage-sub-info`, `#card-picker-bar` строго `position: absolute` с `z-index: 14–19` поверх кубов без сдвига геометрии), `.skill-rows` (`50px` полоски), `.action-slot` (`#btn-primary-cta`, `#btn-action-cards`, оверлей `#emote-bar` с `position: absolute; inset: 0`), `.bottom-dock`.
- **`SceneRenderer` (`render/scene-renderer.js`) и витрины (`app.js`):**
  - Автоматический выбор тематического стола через `pickArenaForSeed(state.matchSeed)` (`dataset.arena` на `.dice-stage` переключает фон между `arena_tavern.jpg`, `arena_forge.jpg`, `arena_cathedral.jpg`, `arena_crypt.jpg` и палитру свечения 4 угловых свечей/жаровен `.candle-flicker`).
  - Постоянные DOM-узлы для 3D 6-гранных кубов (`preserve-3d`, `3 + 2` в атаке, `.defense-row` в защите), карточек игроков `.player-card` (сохраняет плавную CSS-анимацию `.hp-bar-fill`, не сбрасывает DoT-ауры и отображает в `.player-name` имя игрока из Telegram / соперника вместо названия класса) и 6 полосок умений `.skill-strip` с делегированными кликами; накладка `#ui-chain-lock`, бейдж `.die3d-badge` под каждым кубом.
  - `cardShowcase` (`1.7–2.1 с`): подсветка `.card-affected` и вращение целевого куба при `shift_die` / `reroll_one` / `set_six`; переходы фаз и ход AI ждут завершения витрины.
  - `defenseShowcase` (`2.8 с`): удержание кубов защиты с покомпонентными бейджами и формулой урона (в превью защиты учитываются `enraged` и `fire_mastery`); `.spell-banner` позиционирован на `top: 60%`; тап по столу или `#btn-primary-cta` досрочно закрывает витрину.
  - `evasionShowcase` (`2.15–2.5 с`, раскрытие на `720 мс`): срабатывает **до** броска защиты (`EVASION_ROLLED`) — на столе появляется и вращается в 3D отдельный увеличенный кубик (`62px`, `playDiceRoll(1)`), удерживая HP/статусы защитника до приземления; при остановке раскрывается исход (`5–6` → бейдж `УКЛОНЕНИЕ!` + фиолетовый вихрь, фаза защиты пропускается; `1–4` → бейдж `ПРОМАХ (5–6)` и переход в `DEFENSE_ROLL` для блокируемых атак либо прохождение урона для неблокируемых), тап по кубу досрочно завершает витрину.
  - Отдельная визуальная фаза тиков начала хода (`dotQueue` + `visualStateOverride` в `app.js`): после удара (`COMBAT_RESOLVED` и завершения `evasionShowcase`, если он был) полоска HP сначала показывает урон самого удара, затем после паузы (`1.15 с` или `0.55 с` после Уклонения) по очереди (`750 мс`) проигрываются тики `UPKEEP_DOT` (Яд / Ожог / Кровотечение) с отдельным шагом полоски HP, всплывающим текстом, баннером `#stage-title` и отложенным стартом таймера/хода AI до завершения тиков.
  - Отображение `#vs-timer` строго при `timerSample.active === true` в виде простого убывающего числа (`45`, `25`, `7`…) в кованой плашке над `VS` (без SVG песочных часов); тики `250 мс` обновляют только таймер и полоску реакции через легковесный `SceneRenderer.updateTimer()` (а паузу ожидания соперника — через `SceneRenderer.updateBriefingPauseTimer()`) без полной перерисовки DOM.
  - Выбор цели карты `CP`: для всех кубовых карт (`reroll_one`, `shift_die`, `set_six`) до тапа по кубу поле с костями не меняется (без верхних/нижних плашек и подсветки кубов) — меняется только пиктограмма и состояние `.card-armed` на кнопке `#btn-action-cards` (повторный клик отменяет выбор); `reroll_one`, `set_six` (на гранях `1–5`; клик по уже стоящей `6` вызывает `onInvalidCardTarget` без снятия выбора) и крайние грани `1`/`6` у `shift_die` применяются мгновенно по клику на куб без подтверждения, а `#card-picker-bar` с `-1`/`+1` появляется только после выбора грани `2–5`.
- **Эффекты и звук:** `ParticleFX` (`render/particles.js` — Canvas 2D анимации скиллов с многослойными штрихами без тяжёлого `shadowBlur` + screen shake), `SoundEngine` (`audio/sfx.js` — гибридный Web Audio движок: лениво декодирует 4 компактных 16-bit mono WAV сэмпла (`dice_roll_1.wav`, `dice_roll_2.wav`, `hit_heavy.wav`, `shield_block.wav`) и сжатый MP3-сэмпл мягкого приглушённого плака `ui_pluck.mp3` для нажатий меню/скиллов/карт/справки из `web/assets/audio/` с рандомизацией `playbackRate` и бесшовным fallback на процедурный синтезатор; мастер-компрессор, capture-разблокировка на `pointerdown`/`touchstart`/`touchend`/`click`/`keydown`, iOS silent-буфер и `navigator.audioSession.type = 'playback'`, восстановление из `suspended` и iOS `interrupted`, асинхронное доигрывание после `resume()` в окне `450 мс`, `suspend()` по `visibilitychange`/`deactivated` без ложных пауз от `window.blur`).
- **UI-контроллеры (`web/js/ui/`):** `dom-utils.js` (единый `escapeHtml` для всех UI и `app.js`), `CardInspector` (`card-inspector.js` — инспектор скиллов/статусов, Книга умений и 3-строчное окно карт `CP` с бейджем `X/5 CP`, тегом тайминга и причиной недоступности на кнопках, включая `Пауза`, `Броня уже есть` и `Все кубы = 6`), `DuelLobbyUI` (`duel-lobby.js` — компактная сетка выбора 4 героев `2×2`), `InteractiveTutorial` (`tutorial.js` — открывается по отдельной плашке `#btn-home-tutorial` на главном экране и из `МЕНЮ` в бою без таймера и без автозапуска при старте матча; включает 5 вкладок: `Ход`, `Скиллы`, `Карты CP`, `Статусы` с полным списком статусов и источников наложения, `Арена`, а также переключатель всех 4 героев `.tut-hero-switcher` с обновлением 6 скиллов, граней, защиты и демо-кубов; в `onMatchLive` отправляется `BRIEFING_READY` для совместимости с клиентами, ожидающими готовность).
- **Ассеты (`assets/asset-store.js`, `web/assets/manifest.json`):** разовая инъекция `sprite.svg` в DOM с cache-bust `?v=<APP_VERSION>` + `{ cache: 'no-store' }` (и офлайн-фоллбэком на кэш SW, чтобы WebView никогда не отдавал старый спрайт после релиза) + `img.decode()` preload для 4 фонов арен (`arena_tavern.jpg`, `arena_forge.jpg`, `arena_cathedral.jpg`, `arena_crypt.jpg`) и 4 портретов (`portrait_berserker.jpg`, `portrait_paladin.jpg`, `portrait_pyromancer.jpg`, `portrait_shadow.jpg`), плюс 5 ленивых аудио-сэмплов в `lazy` (4 WAV + `ui_pluck.mp3`). Суммарный объём (`preload` `287.6 КБ` + `lazy` `60.9 КБ` = **`348.5 КБ`**) при бюджете **`≤ 1024 КБ` (1 МБ)**.

---

## 6. Telegram Bridge, Webhook, PWA / Service Worker и CI/CD

- **Telegram Bridge (`web/js/platform/telegram.js`):** асинхронная загрузка `telegram-web-app.js` с таймаутом `3500 мс` только при признаках WebView; обработка `safe-area`, `HapticFeedback`, `BackButton`, `start_param` / `?startapp=`, `chat_instance` / `?chat=`, `deactivated`/`activated`. Нативные Main Mini App Direct Links (`TELEGRAM_APP_CONFIG.botUsername = 'squol_dicethrone_bot'`): `buildInviteUrl()` формирует `https://t.me/squol_dicethrone_bot?startapp=<token>` в Telegram и на проде, сохраняя fallback на локальный URL для `localhost`/`127.0.0.1`.
- **Опциональный stateless-вебхук (`webhook/worker.js`, `webhook/wrangler.toml`, `webhook/README.md`):** Cloudflare Worker без БД; генерирует совместимый 30-байтовый `startapp`-токен (`room-codec.js`), обслуживает команды `/duel` / `/duel blitz` и inline-вызов `@squol_dicethrone_bot` с проверкой `X-Telegram-Bot-Api-Secret-Token`.
- **Service Worker (`web/sw.js`) и атомарная загрузка ES-модулей (`web/index.html`):**
  - **Import Map (`<script type="importmap">` в `web/index.html`):** мапит все 28 модулей `web/js/**/*.js` на `?v=<APP_VERSION>`, исключая Split-Brain загрузку нового `app.js` со старыми вложенными модулями из HTTP-кэша Telegram WebView.
  - Раздельные версионируемые кэши `dtl-code-<APP_VERSION>` и `dtl-assets-<APP_VERSION>` (`48` precached путей: арт/аудио кладутся сразу в `ASSETS_CACHE_NAME`, код — в `CACHE_NAME`).
  - **Без `cache.addAll()`:** `install` скачивает каждый файл через `?_swv=<CACHE_NAME>` + `{ cache: 'no-store' }` и кладёт под чистым ключом, гарантируя атомарный свежий снапшот в обход HTTP-кэша WebView/CDN.
  - Навигация (`req.mode === 'navigate'`) всегда качает свежий `./index.html?_swv=<timestamp>` с `{ cache: 'no-store' }` (обновляя ключи `./index.html` и `./`), с офлайн fallback на `CACHE_NAME`; запросы с `req.cache === 'reload'` пропускаются напрямую в сеть для обновления дискового HTTP-кэша WebView.
  - Версионированный код (`.js`/`.css` с `?v=<VERSION_NUM>` из `importmap`): `Cache-First` из `CACHE_NAME` для мгновенного повторного запуска. Манифесты и неверсионированные запросы: `Network-First` с `?_swv=<CACHE_NAME>` + `{ cache: 'no-store' }` (таймаут `4500 мс`) + офлайн fallback. Арт/аудио: `Cache-First` из `ASSETS_CACHE_NAME`. Cross-origin и WSS — строгий bypass.
  - Регистрация SW идёт с версионированным URL `./sw.js?v=<APP_VERSION>`, исключая подхват старого `sw.js` из HTTP-кэша WebView (`max-age=600` GitHub Pages).
  - `forceHardRefresh()` (`app.js`, кнопки `#btn-home-refresh`, `#btn-menu-refresh`, `#btn-update-reload`) и `_warmHttpShellCacheOnce()`: очищают `caches`, разрегистрируют старый SW, **перезаписывают HTTP-кэш WebView для чистых URL `./`, `./index.html` и `./sw.js` через `{ cache: 'reload' }`** (чтобы повторное открытие Mini App никогда не откатывалось на старую версию) и перезагружают страницу с `?_r=<timestamp>`. Дополнительно `init()` сверяет `assets/manifest.json#appVersion` с `APP_VERSION` и при расхождении запускает однократное автообновление (`sessionStorage`-guard).
- **CI/CD (`.github/workflows/deploy-pages.yml`):** 2-job pipeline на пуш в `main` — `build` (`verify_project.py` → headless Node.js прогон `web/tests/engine.test.js` → `configure-pages@v5` → `upload-pages-artifact@v5` из `web/`) → `deploy` (`deploy-pages@v5`).

---

## 7. Верификация и автотесты

- **`scripts/bump_version.py`:** атомарный подъём `APP_VERSION` одной командой (`python scripts/bump_version.py vX.Y.Z`) во всех файлах кода, `importmap`, `sw.js`, `assets/manifest.json` и 4 `.md`-документах.
- **`scripts/ship.py`:** единая команда релиза и деплоя (`python scripts/ship.py [--bump patch|minor|major|vX.Y.Z] -m "..."`) — объединяет подъём версии, `verify_project.py`, headless-прогон `web/test.html` (автоматически при изменении `web/js/` или `web/index.html`) и `git add` → `commit` → `push`.
- **`tests/verify_project.py`:** валидация синхронности `APP_VERSION` (`app.js`, `index.html` + `importmap` для всех `web/js/**/*.js`, `sw.js` и шапки всех 4 `.md`-документов), запрета `cache.addAll()` и требования `cache: 'no-store'` в `sw.js`, `manifest.webmanifest`, `PRECACHE_ASSETS`, бюджета `assets/manifest.json`, HTML/security lint + 100% соответствие `getElementById` с `index.html`, графа ESM-импортов и чистоты `js/engine/` (включая `Math.random` и `sessionStorage`), локальный HTTP 200 smoke-test всех файлов в `web/`.
- **`web/test.html` + `web/tests/engine.test.js` (25 проверок / 15 сьютов):**
  1. Комбо-матчер и умные подсказки (`missingHint`).
  2. Калькулятор защиты (3 куба Берсерка, 4 куба Паладина).
  3. `Commit-Reveal` и детерминированный `deriveMatchSeedSync`.
  4. `room-codec` (Base64URL `≤ 512`, round-trip, отсев битых токенов).
  5. `TurnTimer` (таймер и grace-буфер).
  6. Детерминированный реплей `GameEngine` и Reconnect snapshot (`computeStateHash`).
  7. `REACTION_WINDOW`, блокировка кубов (`DICE_LOCKED_AFTER_REACTION`), `set_six` (`ALREADY_SIX`), `aegis_ward` (`ARMOR_ALREADY_ACTIVE`), AI `reroll_one` и конечные заряды (`NO_CARD_CHARGES`).
  8. Механики Пироманта и Тени (`fire_mastery` + разрядка в `supernova`, неснимаемый `poison`, `evasive`, `selfStatuses` в защите).
  9. Симуляция матрицы `4×4` (`360` партий AI vs AI по всем `6` парам героев — контроль баланса и отсутствия зависаний).
  10. `RoomCrypto` (AES-GCM) и полный Online `SessionManager` E2E (`P1 + P2 + Spectator + BRIEFING_READY + E2EE Chat + защита от спуфинга + дедупликация зрителей + remote TIMEOUT_AUTO`).
  11. `parseMqttStream` — сборка фрагментированных MQTT `PUBLISH`-пакетов.
  12. `pickArenaForSeed` — детерминированный выбор одинаковой арены для обоих игроков и покрытие всех 4 столов.
  13. `ChatLobbyDirectory` — изоляция каналов по `chat_instance`, обнаружение открытых столов (`TABLE_QUERY` / `TABLE_ADVERT`), закрытие (`TABLE_CLOSED`) и отсев битых токенов.
  14. Сетевая устойчивость `SessionManager` — авто-лечение потерянного `ACTION` через `PING`/`PONG` и детерминированное разрешение equal-seq split-brain конфликта (приоритет `P1`).
  15. `parseMqttStream` — разбор управляющих MQTT-фреймов `SUBACK` и `PINGRESP` для watchdog зомби-сокетов.
