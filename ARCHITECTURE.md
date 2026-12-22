# ARCHITECTURE.md — Техническая реализация `DICE THRONE: ДУЭЛИ`

> **Актуальная версия:** `v0.5.8` · **Стек:** Zero-Build Vanilla ES2022 + Telegram Mini App + Offline PWA  
> **Связанные документы:** [GEMINI.md](./GEMINI.md) (правила и грабли) · [GAME_DESIGN_AND_ROADMAP.md](./GAME_DESIGN_AND_ROADMAP.md) (геймдизайн и родмэп) · [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) (эталон визуала)

---

## 1. Общая архитектура и слои

Приложение публикуется как **чистая статика из `web/`** (без сборщиков, `node_modules` и бэкенда). Все 3 режима игры (**Live Online 1v1**, **vs AI**, **Hotseat**) работают на одном детерминированном headless-ядре `GameEngine`.

```text
web/js/
├── data/       # Чистые конфиги (герои, скиллы, эмоции, пресеты, карты CP, статусы)
├── engine/     # 100% Headless-ядро (0 DOM/window/storage/network/Math.random)
├── net/        # Serverless Online 1v1 (Base64URL startapp, AES-128-GCM, MQTT over WSS, SessionManager)
├── render/     # DOM + 3D CSS-кубы + Canvas 2D анимации скиллов
├── ui/         # Инспектор/Книга/Карты CP, онлайн-лобби, 60с интерактивный инструктаж
├── platform/   # Ленивый Telegram Mini App Bridge
├── storage/    # Профиль, per-tab clientId, сохранение actionLog[] для Reconnect
├── audio/      # Процедурный Web Audio синтезатор
├── assets/     # Инъекция sprite.svg + img.decode() preload
└── app.js      # Главный оркестратор приложения (APP_VERSION = 'v0.5.8')
```

---

## 2. Слой данных (`web/js/data/`)

- **`heroes.js`:** `HEROES = { berserker, paladin }`, `HERO_LIST`. Каждый герой содержит `portraitUrl`, `crestIcon`, `defenseDice` (`3` / `4`), `defenseSummary`, `defenseRules`, `faces[6]` (`value`, `symbol`, `label`, `shortLabel`, `icon`), `emotes[5]` (`id`, `label`, `icon`, `text`) и `skills[6]` (`matcher`, `effect`, `kind`, `unblockable`, `ultimate`).
- **`presets.js`:** `classic` (`30 HP`, старт `1 CP`, макс `5 CP`, ход `45с`, реакция `7с`) и `blitz` (`22 HP`, старт `2 CP`, макс `5 CP`, ход `25с`, реакция `5с`).
- **`cards.js`:** 4 расходуемые карты с конечными зарядами на дуэль (`shift_die: 2`, `reroll_one: 2`, `set_six: 1`, `aegis_ward: 1` = `6` зарядов). Хелперы `createInitialCardCharges()`, `getTotalCardCharges(map)`, `hasPlayableCard(player, timing, hasFiveDice)`.
- **`statuses.js`:** `bleed` (до 2 стаков), `burn` (до 2 стаков), `enraged` (до 2 стаков), `armor` (1 стак).

---

## 3. Headless-движок (`web/js/engine/`)

> **Инвариант чистоты:** внутри `web/js/engine/` запрещены любые импорты вне `js/engine/` и `js/data/`, а также обращения к `window`, `document`, `localStorage`, `sessionStorage`, `WebSocket`, `RTCPeerConnection`, `AudioContext`, `Telegram`, `Math.random`. Проверяется автоматически в `tests/verify_project.py`.

### 3.1. Конечный автомат и контракты команд (`actions.js`)
- **`PHASES`:** `HERO_PICK` → `OFFENSE_ROLL` → `SKILL_SELECT` → `REACTION_WINDOW` → `DEFENSE_ROLL` → `MATCH_END` (шаги `Upkeep`, `Resolve`, `Turn End` выполняются детерминированно внутри переходов `game-engine.js`).
- **`ACTION_TYPES`:** `SELECT_HERO`, `ROLL_DICE`, `FINISH_ROLLING`, `SELECT_SKILL`, `PLAY_CARD`, `PASS_REACTION`, `ROLL_DEFENSE`, `TIMEOUT_AUTO`, `RESIGN`.
- **Формат команды:** `{ seq, actor, type, payload }` (строгий последовательный `seq === state.seq + 1`).
- **Ключевые правила валидации `PLAY_CARD`:**
  - `NO_CARD_CHARGES`: запрещено играть карту, если `player.cardCharges[card.id] <= 0`.
  - `NOT_ENOUGH_CP`: проверка `player.cp >= card.cost`.
  - `DICE_LOCKED_AFTER_REACTION`: после того как защитник отреагировал в `REACTION_WINDOW` (`state.reactionUsedThisTurn === true`), атакующий больше **не может** менять кубы картами `CP` в фазе `SKILL_SELECT` — он выбирает только из доступных на новых кубах умений или *Передышку*.

### 3.2. Движок, RNG, хеш и события (`game-engine.js`, `rng.js`, `combo-matcher.js`, `clock.js`, `commit-reveal.js`)
- **Детерминизм:** `mulberry32(matchSeed)` (`rng.js`), `fnv1a32Hex` для `computeStateHash(state)` (включает `seq`, `phase`, `rngState`, `dice`, `held`, `defenseDice`, `reactionUsedThisTurn`, `pendingSkill`, `players[*].{heroId, hp, cp, cardCharges, statuses}`).
- **Окно реакции:** открывается в `_handleSelectSkill`, только если `!reactionUsedThisTurn && hasPlayableCard(defender, 'reaction', dice.length === 5)`.
- **События `EventBus` (`engine.subscribe`):** `TURN_STARTED`, `UPKEEP_DOT`, `DICE_ROLLED`, `CARD_PLAYED` (несёт `oldVal`, `newVal`, `oldFaceLabel`, `newFaceLabel`, `diceSnapshot`, `offenseHeroId`, `inReaction`, `outcome: 'disrupted'|'survived'|'modified'|'buff'`, `disruptedName`, `survivedName`), `SKILL_DISRUPTED`, `SKILL_SELECTED`, `REACTION_OPENED`, `REACTION_PASSED`, `DEFENSE_OPENED`, `DEFENSE_ROLLED` (`defender`, `dice`, `outcome`), `COMBAT_RESOLVED` (`rawDamage`, `blocked`, `armorMitigated`, `finalDamage`, `counterDamage`, `attackerHeal`, `defenderHeal`, `cpGained`, `unblockable`, `ultimate`), `MATCH_ENDED`.
- **AI (`ai-bot.js`):** полный перебор `2^5 = 32` масок `held` по EV (точный расчёт для 1–2 нефиксированных кубов, эвристика для 3–5), учёт конечных `cardCharges` и запрета `reactionUsedThisTurn`. Подтверждённый баланс (100 игр AI vs AI): **Берсерк 48 / Паладин 47 / Ничьи 5**.

---

## 4. Serverless Online 1v1 (`web/js/net/` и `web/js/storage/save-store.js`)

- **`room-codec.js`:** кодирует `{ v, roomId, roomKeyHex, presetId }` в Base64URL токен `startapp` (`≤ 512` символов).
- **`crypto-room.js`:** `AES-128-GCM` (Web Crypto API) поверх `roomKeyHex` из токена комнаты — реле не видит содержимое ходов и эмоций.
- **`transport-wss.js`:** Multi-Relay **MQTT 3.1.1 over WSS** (4 публичных брокера, первым идёт порт 443 `wss://mqtt.eclipseprojects.io/mqtt` для прохождения VPN/файрволов + `broker.emqx.io:8084`, `broker.hivemq.com:8884`, `test.mosquitto.org:8081`) + локальное зеркало `BroadcastChannel` для мгновенного обмена между вкладками одного браузера.
- **`session-manager.js`:**
  - Роли: `P1` (хост), `P2` (соперник), `Spectator` (3-й+ участник).
  - Честный старт: `Commit-Reveal` (`SHA-256`) общего `matchSeed` и слепого выбора героев (`HERO_COMMIT` / `HERO_REVEAL`).
  - Эфемерные сигналы без инкремента `seq`: `PREVIEW_HOLD` (живые цепи на кубах соперника) и `CHAT` (E2EE эмоции).
  - Reconnect: `PING/PONG`, баннер переподключения, сохранение `actionLog[]` в `localStorage`, восстановление через `SYNC_REQ` / `SYNC_STATE` с защитой от отката состояния (`incomingSeq < currentSeq` игнорируется).
- **`save-store.js`:** вне Telegram генерирует **per-tab `clientId` в `sessionStorage`**, чтобы 2 вкладки одного браузера могли играть онлайн друг против друга (иначе `senderId === localUser.id` отбрасывал бы сообщения).

---

## 5. Рендер, UX-механики и ассеты (`web/js/render/`, `web/js/ui/`, `web/js/app.js`, `web/assets/`)

- **Визуал «Тёмный гримуар и тушь» (`web/css/tokens.css`, `web/css/styles.css`, `web/index.html`):**
  - Портретная сетка `9:16` (`#app-shell` max-width `440px`, `safe-area` переменные `--tg-safe-top` / `--tg-safe-bottom`).
  - **Верхний баннер (`.vs-header`):** сплошная грифельная полоса `.vs-banner-bar` с бронзовыми рейками, портреты с SVG-рамкой `#ui-portrait-frame` (4 угловые накладки + заклёпки), HP со стальной фаской, скошенные бронзовые таблички `CP` (`.cp-plaque`), центральный шипастый медальон `#ui-vs-medallion`, песочные часы `#ui-hourglass-art` (без `∞` в офлайне — таймер виден только при `timerSample.active === true`), изогнутая лента `#ui-round-ribbon` (`РАУНД N`), облачка реплик `#emote-bubble-left/right`.
  - **Дубовый стол `16:9` (`.dice-stage`):** фон `arena_tavern.jpg` (56.4 КБ) + 4 мерцающих свечи + постоянные DOM-узлы 3D 6-гранных кубов (`preserve-3d`, `3 + 2` для атаки, 1 горизонтальный ряд `.defense-row` для 3–4 кубов защиты) + накладка цепей `#ui-chain-lock` + подокно-бейдж `.die3d-badge` под каждым кубом + строка статуса `#stage-sub-info`.
  - **Визуальные витрины в `app.js` / `scene-renderer.js`:**
    - `cardShowcase` (`1.7–2.1с`): при розыгрыше `shift_die` / `reroll_one` / `set_six` целевой 3D-куб вращается, светится `.card-affected`, показывает `old → new` под кубом и результат (`сорвано` / `устояло`) в `#stage-sub-info`; переход к защите и ход AI ждут завершения.
    - `defenseShowcase` (`2.8с`): после броска защиты 3–4 3D-куба защиты вращаются и остаются на столе с бейджем эффекта под каждым кубом (`1 бл.`, `2 бл. +1 HP`, `1 отв.`, `—`) и формулой урона (`Атака X − Y блок − Z Броня = N ур.`). Баннер `.spell-banner` смещён на `top: 60%`, чтобы не перекрывать кубы. Тап по столу или главной кнопке сразу закрывает витрину.
  - **6 полосок скиллов (`.skill-rows`):** 1 колонка на всю ширину (`50px`, 2 строки, клик → `CardInspector`).
  - **Строка действий + Полоска реакций (`.action-slot`):** слева укороченная шестигранная кнопка броска (`#btn-primary-cta`), справа кованая кнопка тактических карт `#btn-action-cards` (`CP (X)`, пульсирует фиолетовым в `REACTION_WINDOW`). Поверх них (`position: absolute; inset: 0`) при нажатии `ЧАТ` открывается `#emote-bar` из 5 пиктограмм-эмоций (без вкладки `Бой` и текстовых окон); выбор реакции сразу скрывает `#emote-bar`.
  - **Нижний док (`.bottom-dock`):** 3 кнопки — `КНИГА` | `ЧАТ` | `МЕНЮ`.
- **Canvas FX (`particles.js`) и звук (`sfx.js`):** фирменные 2D-анимации для каждого скилла, `screen shake`, процедурный Web Audio (стук 5 костей, металлический звон цепей, удары, блок, ульта, тик таймера) с `suspend()` при сворачивании.
- **Интерактивный 60с инструктаж (`ui/tutorial.js`):** запускается при старте каждого матча (в Hotseat по очереди для P1 и P2; в онлайне на новом матче `seq <= 2`, кроме зрителей), ставит на паузу таймер хода и AI, даёт `1:00` с прогресс-баром, кнопкой `Пропустить` и 4 вкладками (вкл. интерактивный тест 5 кубов героя с цепями). Доступен повторно из `МЕНЮ`.
- **Ассеты (`web/assets/manifest.json`):** `sprite.svg` + `arena_tavern.jpg` + `portrait_berserker.jpg` + `portrait_paladin.jpg` = **`103.1 КБ / 500 КБ`**. Все градиенты в `sprite.svg` лежат в верхнеуровневом `<defs>` (без `display:none` на корневом `<svg>`).

---

## 6. Telegram Mini App, PWA, кэш и CI/CD

- **Telegram Bridge (`web/js/platform/telegram.js`):** ленивая загрузка `telegram-web-app.js` с таймаутом `3500 мс` только при признаках WebView; `safe-area`, `HapticFeedback`, `BackButton`, `start_param` / `?startapp=`. *(Примечание: `buildInviteUrl()` сейчас строит веб-URL; для нативных Telegram Direct Link достаточно прописать `https://t.me/<bot>/<short_name>?startapp=...`.)*
- **Service Worker (`web/sw.js`):**
  - Версии кэша `dtl-code-v0.5.8` / `dtl-assets-v0.5.8` синхронизируются с `APP_VERSION` (`app.js`) и `?v=0.5.8` (`index.html`).
  - Навигация (`req.mode === 'navigate'`) всегда маппится на `./index.html`.
  - Код: `Network-First` (`{ cache: 'reload' }`, таймаут `4500 мс`) + офлайн fallback `caches.match(req, { ignoreSearch: true })`. Арт: `Cache-First`. Внешние домены и WSS строго в bypass.
  - **`forceHardRefresh()` (`app.js`):** кнопки `Обновить` в футере главного экрана (`#btn-home-refresh`), в `МЕНЮ` (`#btn-menu-refresh`) и в баннере обновлений — удаляют все `caches`, разрегистрируют SW и перезагружают страницу с `&_r=<timestamp>`, пробивая кэш Telegram WebView.
- **CI/CD (`.github/workflows/deploy-pages.yml`):** двухэтапный workflow `build` (`verify_project.py` → `configure-pages@v5` → `upload-pages-artifact@v5` из `web/`) → `deploy` (`needs: build` → `deploy-pages@v5`).

---

## 7. Верификация и тесты

- **`python tests/verify_project.py`:** проверяет `manifest.webmanifest`, `sw.js` (`PRECACHE_ASSETS` покрывает все `.js/.css` — сейчас 35 путей), `assets/manifest.json` (`103.1 KB / 500 KB`), отсутствие синхронного TG SDK и токенов, 100% совпадение всех `getElementById` с `index.html`, граф ESM-импортов + чистоту `js/engine/`, локальный HTTP 200 smoke-test (41 файл).
- **`web/test.html` + `web/tests/engine.test.js` (10/10 тестов):** комбо-матчер и подсказки, защита 3/4 куба, Commit-Reveal, `room-codec`, `TurnTimer`, детерминированный реплей + Reconnect snapshot, `REACTION_WINDOW` + `DICE_LOCKED_AFTER_REACTION` + `NO_CARD_CHARGES`, 100 игр баланса AI vs AI, полный Online `SessionManager` E2E (`P1 + P2 + Spectator + E2EE Chat`).
