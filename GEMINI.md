# GEMINI.md — Навигатор и правила работы над проектом

> **Проект:** `DICE THRONE: ДУЭЛИ` («Трон кубов») · **Текущая версия:** `v0.5.8`

---

## 1. Разделение документации (где что искать)

| Слой | Файл | Что внутри |
| :--- | :--- | :--- |
| **Техническая реализация** | [ARCHITECTURE.md](./ARCHITECTURE.md) | Точная архитектура игры: слои, контракты `GameEngine`, события, онлайн-протокол MQTT/WSS + E2EE, рендер 3D-кубов и витрин, SW/cache-busting, CI/CD v5 и тесты. |
| **Геймдизайн и родмэп** | [GAME_DESIGN_AND_ROADMAP.md](./GAME_DESIGN_AND_ROADMAP.md) | Правила дуэли, пресеты (`Классик` / `Блиц`), баланс и скиллы героев, статусы, карты `CP`, реализованное в v1 и бэклог Инкрементов 3–4. |
| **Эталон визуала** | [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) | Утверждённый макет стиля «Тёмный гримуар и тушь» (не удалять). |
| **Инструкция агенту** | `GEMINI.md` *(этот файл)* | Быстрая карта кода, зафиксированные UX-ограничения, технические инварианты, грабли и команды проверки. |

---

## 2. Карта кода — где что искать

| Задача / область | Где искать |
| :--- | :--- |
| Конфиги героев, скиллов, эмоций, пресетов, карт `CP`, статусов | `web/js/data/` (`heroes.js`, `presets.js`, `cards.js`, `statuses.js`) |
| Игровая логика, фазы, комбо-матчер, RNG, таймер, AI-бот | `web/js/engine/` (`game-engine.js`, `actions.js`, `combo-matcher.js`, `rng.js`, `commit-reveal.js`, `clock.js`, `ai-bot.js`) |
| Онлайн 1v1, кодирование `startapp`, AES-GCM, MQTT over WSS, Reconnect | `web/js/net/` (`room-codec.js`, `crypto-room.js`, `transport-wss.js`, `session-manager.js`) |
| Разметка, тема и стили Dark Grimoire (`9:16`, 3D-кубы, готическая шапка) | `web/index.html`, `web/css/tokens.css`, `web/css/styles.css` |
| Отрисовка арены, 3D-кубов, витрин защиты/карт и Canvas 2D анимаций | `web/js/render/scene-renderer.js`, `web/js/render/particles.js` |
| Инспектор скиллов/статусов/книги/карт CP, лобби онлайн-дуэли, 60с инструктаж | `web/js/ui/card-inspector.js`, `web/js/ui/duel-lobby.js`, `web/js/ui/tutorial.js` |
| Оркестратор, TMA Bridge, звук, ассеты, сохранение | `web/js/app.js`, `platform/telegram.js`, `audio/sfx.js`, `assets/asset-store.js`, `storage/save-store.js` |
| Спрайты, портреты, фон стола, PWA-манифест и Service Worker | `web/assets/icons/sprite.svg`, `web/assets/art/`, `web/assets/manifest.json`, `web/manifest.webmanifest`, `web/sw.js` |
| Автопроверки, браузерные тесты (10/10) и CI-деплой на Pages | `tests/verify_project.py`, `web/test.html`, `web/tests/engine.test.js`, `.github/workflows/deploy-pages.yml` |

---

## 3. Зафиксированные решения пользователя (НЕ НАРУШАТЬ)

- **Герои:** активны строго 2 героя — **Берсерк** (`berserker`) и **Паладин** (`paladin`). Новых героев добавлять только по явному запросу.
- **Визуал Арены:** точное соответствие [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) — единый верхний готический баннер с заклёпками, кованым медальоном `VS` с 4 шипами, песочными часами сверху (без надписи `∞` в офлайне — таймер показывать только при `timerSample.active === true`) и лентой `РАУНД N` снизу; дубовый стол `16:9` с 4 свечами и реальными 3D-кубами (`3 + 2` в атаке, 1 ряд для 3–4 кубов защиты) с цепями при фиксации.
- **Скиллы:** все 6 умений видны одновременно в 1 колонку узкими полосками на всю ширину (`50px`, 2 строки без обрезки); клик открывает описание.
- **Кнопки управления и Чат:** строка действий состоит из укороченной главной кнопки броска слева (`#btn-primary-cta`) и кнопки тактических карт CP справа (`#btn-action-cards`, `CP (X)`); нижний док из 3 кнопок (`КНИГА` | `ЧАТ` | `МЕНЮ`), где `ЧАТ` открывает компактную полоску `#emote-bar` из 5 пиктограмм-реакций ровно поверх участка кнопок броска и `CP` (без вкладки `Бой` и текстовых окон), и выбор реакции сразу её скрывает (облачко под портретом + E2EE).
- **Карты CP и защита:** у карт конечные заряды на дуэль (`2/2/1/1`), после реакции соперника кубы атакующего зафиксированы (`DICE_LOCKED_AFTER_REACTION`); розыгрыш карт CP и бросок защиты обязательно показываются наглядно на столе (`cardShowcase` / `defenseShowcase`, `.spell-banner` на `top: 60%`).
- **Инструктаж:** при старте матча каждому игроку даётся 1 минута (`ui/tutorial.js`) с кнопкой `Пропустить` (в Hotseat по очереди P1 и P2).

---

## 4. Технические инварианты и известные грабли

1. **Zero-Build и чистота `web/js/engine/`:** `web/` публикуется как чистая статика без сборщиков; в `web/js/engine/` запрещены любые обращения к DOM, `window`, `localStorage`, `sessionStorage`, `WebSocket`, `AudioContext`, `Telegram` и `Math.random`.
2. **Ленивый Telegram SDK:** не добавлять синхронный `<script src="https://telegram.org/js/telegram-web-app.js">` в `index.html` — загрузка идёт только из `telegram.js` с таймаутом `3500 мс`.
3. **Версионирование и кэш SW:** при любой правке кода синхронно поднимать `APP_VERSION` в `web/js/app.js`, `?v=` у `tokens.css` / `styles.css` / `app.js` в `web/index.html` и `CACHE_NAME` / `ASSETS_CACHE_NAME` в `web/sw.js`; каждый новый файл в `web/` добавлять в `PRECACHE_ASSETS` в `web/sw.js`. Сохранять `{ ignoreSearch: true }` в `sw.js` и `forceHardRefresh()` для Telegram WebView. Бюджет preload-ассетов `≤ 500 КБ` (сейчас `103.1 КБ`).
4. **Градиенты в `web/assets/icons/sprite.svg`:** не вешать `style="display:none"` на корневой `<svg>` (использовать `width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden"`) и держать все `<linearGradient>` / `<radialGradient>` в верхнеуровневом `<defs>` корневого `<svg>`, а не внутри `<symbol>` — иначе Chrome/Safari/WebView не рисуют `url(#...)` внутри `<use>`.
5. **Онлайн-дуэли:**
   - Вне Telegram `clientId` хранится в `sessionStorage` (`save-store.js`), чтобы 2 вкладки одного браузера могли играть друг с другом.
   - В `session-manager.js` сохранять защиту от отката состояния (`incomingSeq < currentSeq` игнорируется).
   - В `transport-wss.js` сохранять реле на порту `443` (`wss://mqtt.eclipseprojects.io/mqtt`) для обхода файрволов/VPN.
6. **Нюансы локальной отладки на Windows:**
   - В Python `http.server` использовать `ThreadingHTTPServer` и явно задавать `.js` → `application/javascript; charset=utf-8` и `.svg` → `image/svg+xml` (иначе реестр Windows может отдавать `.js` как `text/plain` и ломать ES Modules).
   - При автоскриншотах `index.html` в headless Chrome глушить регистрацию `sw.js`, иначе `--virtual-time-budget` зависает на активном Service Worker.

---

## 5. Обязательные проверки после правок

- **Целостность, SW, импорты, бюджет ассетов, чистота `engine/`, HTTP 200:**
  ```powershell
  python tests/verify_project.py
  ```
- **Браузерные автотесты (`web/test.html`, 10/10 — комбо, реплей, Commit-Reveal, Reconnect, `DICE_LOCKED_AFTER_REACTION`, `NO_CARD_CHARGES`, 100 игр баланса AI vs AI, Online E2E):** запускать через локальный `ThreadingHTTPServer` в headless Chrome с `--virtual-time-budget=18000 --dump-dom` и проверять `TESTS_PASSED`.
- **Деплой:** пуш в `main` автоматически запускает 2-job workflow `build → deploy` (`upload-pages-artifact@v5` + `deploy-pages@v5`) в `.github/workflows/deploy-pages.yml`.
