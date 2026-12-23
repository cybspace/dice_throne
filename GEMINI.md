# GEMINI.md — Навигатор и правила работы над проектом

> **Проект:** `DICE THRONE: ДУЭЛИ` («Трон кубов») · **Текущая версия:** `v0.7.7`

---

## 1. Навигация по документации (Single Source of Truth)

| Слой | Файл | Что внутри |
| :--- | :--- | :--- |
| **Геймдизайн** | [GAME_DESIGN.md](./GAME_DESIGN.md) | Правила дуэли, пресеты, экономика `CP`, карты, статусы, герои, баланс и игровой UX Арены. |
| **Техническая архитектура** | [ARCHITECTURE.md](./ARCHITECTURE.md) | Слои, контракты `GameEngine`, события, онлайн-протокол MQTT/WSS + E2EE, рендер, SW, CI/CD и автотесты. |
| **Дорожная карта** | [ROADMAP.md](./ROADMAP.md) | Только нереализованные задачи будущих релизов (бэклог). |
| **Эталон визуала** | [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) | Утверждённый макет стиля «Тёмный гримуар и тушь» (не удалять). |
| **Инструкция агенту** | `GEMINI.md` *(этот файл)* | Быстрая карта кода, продуктовые запреты, грабли разработки и команды проверки. |

---

## 2. Карта кода — где что искать

| Задача / область | Где искать |
| :--- | :--- |
| Конфиги героев, скиллов, эмоций, пресетов, карт `CP`, статусов, арен | `web/js/data/` (`heroes.js`, `presets.js`, `cards.js`, `statuses.js`, `arenas.js`) |
| Игровая логика, фазы, комбо-матчер, RNG, таймер, AI-бот | `web/js/engine/` (`game-engine.js`, `actions.js`, `combo-matcher.js`, `rng.js`, `commit-reveal.js`, `clock.js`, `ai-bot.js`) |
| Онлайн 1v1, `startapp`, AES-GCM, MQTT/WSS, Reconnect, лобби чата | `web/js/net/` (`room-codec.js`, `crypto-room.js`, `transport-wss.js`, `session-manager.js`, `chat-lobby.js`) |
| Разметка, тема и стили Dark Grimoire (`9:16`, 3D-кубы) | `web/index.html`, `web/css/tokens.css`, `web/css/styles.css` |
| Отрисовка арены, 3D-кубов, витрин защиты/карт и Canvas 2D FX | `web/js/render/scene-renderer.js`, `web/js/render/particles.js` |
| Инспектор/Книга/Карты CP, онлайн-лобби, 60с инструктаж | `web/js/ui/card-inspector.js`, `web/js/ui/duel-lobby.js`, `web/js/ui/tutorial.js`, `web/js/ui/dom-utils.js` |
| Оркестратор, TMA Bridge, звук, ассеты, сохранение | `web/js/app.js`, `platform/telegram.js`, `audio/sfx.js`, `assets/asset-store.js`, `storage/save-store.js` |
| Спрайты, портреты, фоны арен, WAV-сэмплы, PWA-манифест и SW | `web/assets/icons/sprite.svg`, `web/assets/art/`, `web/assets/audio/`, `web/assets/manifest.json`, `web/manifest.webmanifest`, `web/sw.js` |
| Опциональный stateless-вебхук Telegram (`/duel`, inline `@bot`) | `webhook/` (`worker.js`, `wrangler.toml`, `README.md`) |
| Верификатор, автоподъём версий, релизный шиппер, тесты и CI-деплой | `tests/verify_project.py`, `scripts/bump_version.py`, `scripts/ship.py`, `web/test.html`, `web/tests/engine.test.js`, `.github/workflows/deploy-pages.yml` |

---

## 3. Зафиксированные решения пользователя (НЕ НАРУШАТЬ)

> Подробное описание механик и вёрстки — в [GAME_DESIGN.md](./GAME_DESIGN.md) и [ARCHITECTURE.md](./ARCHITECTURE.md). Здесь только жёсткие продуктовые ограничения:

- **Ростер героев:** активны строго 4 героя (`berserker`, `paladin`, `pyromancer`, `shadow`). Новых героев добавлять только по явному запросу.
- **Визуал Арены:** сохранять соответствие [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) (единая верхняя шапка с медальоном `VS`, числовым таймером сверху вместо песочных часов и лентой раунда; все 6 умений видны сразу в 1 колонку без обрезки). **Неподвижность кубов:** никакие интерфейсные надписи, баннеры, плашка окна реакции или выбора `-1`/`+1` не имеют права сдвигать `#dice-row` — все всплывающие плашки внутри `.dice-stage` обязаны быть `position: absolute` поверх (`z-index > 4`) кубов.
- **Панель действий и Чат:** не возвращать текстовый чат и вкладку «Бой»; кнопка `CP (X)` остаётся справа от кнопки броска, нижний док — строго `КНИГА | ЧАТ | МЕНЮ`, где `ЧАТ` открывает 5 пиктограмм-реакций поверх строки действий и сразу скрывается после выбора.
- **Прозрачность защиты и карт `CP`:** сохранять конечные заряды карт, блокировку кубов после реакции соперника (`DICE_LOCKED_AFTER_REACTION`), наглядные витрины `cardShowcase` / `defenseShowcase`, аккуратную 3-строчную карточку в окне карт `CP` с причинами недоступности, смену пиктограммы на кнопке `CP` при выборе кубовой карты (`reroll_one`, `shift_die`, `set_six`) без изменения поля с костями (без верхних/нижних плашек до тапа по кубу) и мгновенное применение «Принудительного переброса», «Печати шестёрки» (`1–5`) и крайних граней `1`/`6` «Сдвига судьбы» без подтверждения (выбор `-1`/`+1` только для `2–5`).
- **Инструкция и просмотр героев:** при старте матча инструктаж **не запускается автоматически** (матч начинается сразу во всех режимах). Интерактивная инструкция доступна отдельной плашкой **«Инструкция и герои»** (`#btn-home-tutorial`) на главном экране и из `МЕНЮ` в бою, без таймера, с переключателем всех 4 героев (можно смотреть 6 скиллов, грани, защиту и тестировать кубы каждого героя).

---

## 4. Технические инварианты и грабли разработки

1. **Zero-Build и headless-чистота:** не вводить сборщики; соблюдать полную изоляцию `web/js/engine/` от браузерных/сетевых API и `Math.random` (контракт — в [ARCHITECTURE.md §3](./ARCHITECTURE.md)).
2. **Ленивый Telegram SDK:** запрещено добавлять синхронный `<script src="https://telegram.org/js/telegram-web-app.js">` в `web/index.html`.
3. **Атомарное версионирование ESM и кэш SW (критично для Telegram WebView):**
   - При **любой** правке кода в `web/` синхронно поднимать версию в `web/js/app.js` (`APP_VERSION`), `web/index.html` (`?v=` у CSS/JS, `#home-version` и **все записи в `<script type="importmap">`**), `web/sw.js` (`CACHE_NAME`, `ASSETS_CACHE_NAME`), `web/assets/manifest.json` (`appVersion`) и в шапках всех 4 документов (`GEMINI.md`, `GAME_DESIGN.md`, `ARCHITECTURE.md`, `ROADMAP.md`) — удобно делать через `python scripts/bump_version.py vX.Y.Z` и сверять в `tests/verify_project.py`.
   - **Защита от Split-Brain ES Modules:** `?v=` только на `app.js` недостаточно — без `<script type="importmap">` в `web/index.html` Telegram WebView может смешать новый `app.js` со старыми вложенными модулями (`scene-renderer.js` и др.) из HTTP-кэша, что вызывает `TypeError` (например, некликабельный выбор героя). Каждый новый файл в `web/js/` обязан попадать и в `importmap`, и в `PRECACHE_ASSETS`.
   - **Запрет голого `cache.addAll()` в `web/sw.js` и перезапись HTTP-кэша WebView:** `cache.addAll()` читает из HTTP-кэша WebView (`max-age=600` GitHub Pages) и отравляет новый `CACHE_NAME` старым `index.html`, а `{ cache: 'no-store' }` не перезаписывает старый чистый `./` в HTTP-кэше (из-за чего после перезахода в Mini App версия откатывалась). Поэтому: precache и `navigate` в `sw.js` обходят HTTP-кэш через `?_swv=...` + `{ cache: 'no-store' }`; регистрация SW в `app.js` идёт с `?v=<APP_VERSION>`; `forceHardRefresh()` и `_warmHttpShellCacheOnce()` принудительно перезаписывают HTTP-кэш для `./`, `./index.html` и `./sw.js` через `{ cache: 'reload' }`; при несовпадении `assets/manifest.json#appVersion !== APP_VERSION` запускается самообновление с `sessionStorage`-защитой от цикла. Бюджет ассетов `≤ 1 МБ (1024 КБ)`.
4. **Градиенты в `web/assets/icons/sprite.svg`:** не вешать `style="display:none"` на корневой `<svg>` (держать `width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden"`) и объявлять все `<linearGradient>` / `<radialGradient>` в верхнеуровневом `<defs>`, а не внутри `<symbol>` — иначе Chrome/Safari/WebView не рисуют `url(#...)` в `<use>`.
5. **Критичные инварианты онлайна:** не ломать per-tab `clientId` в `sessionStorage` (`save-store.js`), защиту от отката `incomingSeq < currentSeq` (`session-manager.js`) и приоритет реле на порту `443` (`transport-wss.js`).
6. **Локальная отладка на Windows:**
   - В Python `http.server` использовать `ThreadingHTTPServer` и явно задавать `.js` → `application/javascript; charset=utf-8` и `.svg` → `image/svg+xml` (иначе реестр Windows может отдавать `.js` как `text/plain` и ломать ES Modules).
   - При автоскриншотах `index.html` в headless Chrome глушить регистрацию `sw.js`, иначе `--virtual-time-budget` зависает на активном Service Worker.
7. **Синхронизация документации (SSOT) перед завершением задачи:** при изменении механик/баланса/UX обновлять [GAME_DESIGN.md](./GAME_DESIGN.md); при изменении модулей, методов рендера/UI, контрактов, SW или тестов — [ARCHITECTURE.md](./ARCHITECTURE.md); при закрытии пункта бэклога — удалять его из [ROADMAP.md](./ROADMAP.md); при новом продуктовом требовании/запрете пользователя — фиксировать в `§3` этого файла.

---

## 5. Обязательные проверки после правок

- **Статика, синхронность версий (код + 4 `.md`), SW, импорты, чистота `engine/`, бюджет ассетов, HTTP 200:**
  ```powershell
  python tests/verify_project.py
  ```
- **Ревизия документации (SSOT):** перед коммитом/пушем проверить, что все изменения правил/UX/архитектуры отражены в `GAME_DESIGN.md`, `ARCHITECTURE.md`, `ROADMAP.md` и `GEMINI.md`.
- **Браузерные автотесты (`web/test.html`, 25/25 / 15 сьютов):** запускать через локальный `ThreadingHTTPServer` в headless Chrome с `--virtual-time-budget=18000 --dump-dom` и проверять маркер `TESTS_PASSED` (состав тестов — в [ARCHITECTURE.md §7](./ARCHITECTURE.md)).
- **Релиз и заливка в Git (1 команда вместо цепочки шагов):** в этом проекте вместо `git ship` и раздельных `git add`/`commit`/`push` использовать `scripts/ship.py` (`BypassSandbox: true`):
  ```powershell
  python scripts/ship.py --bump patch -m "краткое описание релиза"   # при правках в web/
  python scripts/ship.py -m "краткое описание"                       # без смены версии (доки/скрипты)
  ```
  Скрипт сам поднимает версию (если задан `--bump`), прогоняет `tests/verify_project.py` и `web/test.html` (автоматически при правках `web/js/` или `web/index.html`), затем коммитит и пушит в `origin/main` (пуш автоматически запускает публикацию на GitHub Pages через `.github/workflows/deploy-pages.yml`).
