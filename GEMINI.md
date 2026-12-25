# GEMINI.md — Навигатор и правила работы

> **Проект:** `DICE THRONE: ДУЭЛИ` («Трон кубов») · **Версия:** `v0.7.13`
> **Документация (SSOT):** [GAME_DESIGN.md](./GAME_DESIGN.md) (правила, баланс, UX) · [ARCHITECTURE.md](./ARCHITECTURE.md) (контракты, сеть, SW, тесты) · [ROADMAP.md](./ROADMAP.md) (бэклог) · [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) (эталон визуала, не удалять)

---

## 1. Карта кода

| Область | Файлы |
| :--- | :--- |
| Данные (герои, пресеты, карты, статусы, арены) | `web/js/data/` (`heroes.js`, `presets.js`, `cards.js`, `statuses.js`, `arenas.js`) |
| Headless-движок и AI | `web/js/engine/` (`game-engine.js`, `actions.js`, `combo-matcher.js`, `rng.js`, `commit-reveal.js`, `clock.js`, `ai-bot.js`) |
| Онлайн 1v1 (E2EE, MQTT/WSS, лобби чата) | `web/js/net/` (`room-codec.js`, `crypto-room.js`, `transport-wss.js`, `session-manager.js`, `chat-lobby.js`) |
| Вёрстка, рендер, 3D-кубы, Canvas FX | `web/index.html`, `web/css/` (`tokens.css`, `base.css`, `home-lobby.css`, `arena.css`, `modals.css`), `web/js/render/` (`scene-renderer.js`, `dice-renderer.js`, `particles.js`) |
| UI-окна, контроллеры, оркестратор, TMA, звук, ассеты, кэш | `web/js/ui/` (`card-inspector.js`, `duel-lobby.js`, `online-controller.js`, `showcase-controller.js`, `tutorial.js`, `dom-utils.js`), `web/js/app.js`, `platform/telegram.js`, `audio/sfx.js`, `assets/asset-store.js`, `storage/save-store.js` |
| Ассеты, PWA, SW, вебхук | `web/assets/`, `web/manifest.webmanifest`, `web/sw.js`, `webhook/` |
| Верификация, версии, релиз, тесты, CI | `tests/verify_project.py`, `scripts/bump_version.py`, `scripts/ship.py`, `web/test.html`, `web/tests/engine.test.js`, `.github/workflows/deploy-pages.yml` |

---

## 2. Жёсткие продуктовые запреты (НЕ НАРУШАТЬ)

- **Ростер:** строго 4 героя (`berserker`, `paladin`, `pyromancer`, `shadow`). Новых добавлять только по запросу.
- **Арена и неподвижность кубов:** сохранять композицию [2_dark_grimoire_v2.jpg](./2_dark_grimoire_v2.jpg) (верхняя шапка с `VS`, числовой таймер сверху без SVG песочных часов, 6 умений в 1 колонку без обрезки). `#dice-row` никогда не сдвигается — любые плашки в `.dice-stage` строго `position: absolute` поверх (`z-index > 4`).
- **Панель действий и чат:** без текстового чата и вкладки «Бой»; кнопка `CP (X)` справа от броска; док — строго `КНИГА | ЧАТ | МЕНЮ`, где `ЧАТ` открывает 5 пиктограмм-реакций поверх строки действий и сразу скрывается.
- **Карты `CP` и защита:** конечные заряды, блокировка кубов после реакции соперника (`DICE_LOCKED_AFTER_REACTION`), наглядные витрины карт/защиты. Выбор кубовой карты меняет только иконку кнопки `CP` без плашек на столе; `reroll_one`, `set_six` (`1–5`) и края `1`/`6` у `shift_die` срабатывают сразу без подтверждения (`-1`/`+1` только для `2–5`).
- **Инструкция:** не запускать автоматически при старте матча; доступна через `#btn-home-tutorial` и `МЕНЮ`, без таймера, с переключателем всех 4 героев.

---

## 3. Технические инварианты

1. **Zero-Build и чистота `engine/`:** без сборщиков; `web/js/engine/` не использует браузерные/сетевые API и `Math.random`.
2. **Ленивый Telegram SDK:** запрещён синхронный `<script src="...telegram-web-app.js">` в `web/index.html`.
3. **Атомарное версионирование и SW:** при правках в `web/` синхронно поднимать версию через `python scripts/bump_version.py vX.Y.Z` (обновляет `app.js`, `index.html` + `importmap`, `sw.js`, `assets/manifest.json` и 4 `.md`). Каждый новый файл в `web/js/` добавлять в `PRECACHE_ASSETS` (`sw.js`) и `importmap`. В `sw.js` запрещён голый `cache.addAll()` (использовать `?_swv=` + `cache: 'no-store'`). Бюджет ассетов `≤ 1024 КБ`.
4. **`sprite.svg`:** корневой `<svg>` без `display:none`; все градиенты объявлять в верхнем `<defs>`, не внутри `<symbol>`.
5. **Онлайн и Windows-отладка:** не ломать per-tab `clientId` (`sessionStorage`), защиту от отката `incomingSeq < currentSeq` и приоритет реле на порту `443`. В локальном Python-сервере использовать `ThreadingHTTPServer` с явным MIME `.js` → `application/javascript; charset=utf-8` и `.svg` → `image/svg+xml`; при скриншотах в headless Chrome глушить `sw.js`.
6. **Экономия токенов на больших файлах:** `app.js`, `arena.css`, `modals.css`, `scene-renderer.js`, `session-manager.js` (> 400 строк) не читать целиком — сначала искать целевую строку поиском, затем читать окно `±80` строк.

---

## 4. Проверки, документация и релиз

- **Документация (SSOT):** обновлять `GAME_DESIGN.md` / `ARCHITECTURE.md` / `ROADMAP.md` только при изменении правил, баланса, контрактов или состава модулей (не на каждый мелкий фикс).
- **Локальная проверка:** запускать `python tests/verify_project.py` **только** при правках в `web/`, `tests/`, `scripts/` или шапках 4 корневых `.md`. Если сразу делается релиз через `ship.py` — вручную заранее не дублировать.
- **Релиз и пуш (1 команда, `BypassSandbox: true`):**
  ```powershell
  python scripts/ship.py --bump patch -m "описание релиза"   # правки в web/
  python scripts/ship.py -m "описание"                       # доки/скрипты без смены версии
  ```
  Скрипт сам поднимает версию (`--bump`), прогоняет `verify_project.py` и `web/test.html` (авто при правках `web/js/` или `web/index.html`), коммитит и пушит в `origin/main` (автодеплой на GitHub Pages).
