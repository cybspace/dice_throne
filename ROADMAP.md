# ROADMAP.md — Дорожная карта `DICE THRONE: ДУЭЛИ`

> **Текущая версия:** `v0.7.10` · **Связанные документы:** [GAME_DESIGN.md](./GAME_DESIGN.md) · [ARCHITECTURE.md](./ARCHITECTURE.md) · [GEMINI.md](./GEMINI.md)
>
> Здесь ведутся **только нереализованные задачи** будущих релизов. Всё реализованное описано в [GAME_DESIGN.md](./GAME_DESIGN.md) и [ARCHITECTURE.md](./ARCHITECTURE.md). Когда все пункты будут выполнены, список очищается.

---

## P0 — Системная защита клиента, протокола и репозитория

- [ ] **Проверка `APP_VERSION` при онлайн-хендшейке (`session-manager.js`, `app.js`):** передавать версию клиента (или хэш баланса) в `HELLO`/`JOIN_ACCEPT`; при расхождении версий показывать плашку обновления с кнопкой `forceHardRefresh()` вместо скрытого `stateHash`-рассинхрона.
- [ ] **Клиентская защита от флуда и битых пакетов (`transport-wss.js`, `chat-lobby.js`):** лимит размера входящего пакета и `rate-limit` до `AES-GCM decrypt`, ограничение числа записей в `ChatLobbyDirectory` для защиты от спама фейковыми столами.
- [ ] **Гигиена Git и верификатора (`.gitignore`, `tests/verify_project.py`):** исключить случайную заливку локальных заметок и тяжёлых исходников арта (`> 1 МБ`) через `scripts/ship.py` (`git add -A`); добавить в `verify_project.py` проверку размера файлов и (после ребрендинга) запрет устаревших бренд-строк.
- [ ] **Обработка отказа сервера (`4029 Server Full`) в транспорте (`transport-wss.js`, `app.js`):** различать кастомный код перегрузки (не уходить в бесконечный reconnect-backoff), показывать плашку переполнения и предлагать `Против AI`.
- [ ] **Декомпозиция монолитных файлов (`styles.css`, `app.js`, `scene-renderer.js`):** отдельным коммитом чистого рефакторинга разбить `styles.css` на 4 CSS-модуля (`base.css`, `home-lobby.css`, `arena.css`, `modals.css`) с автосканом `web/css/*.css` в `bump_version.py`/`verify_project.py`, вынести из `app.js` контроллеры `showcase-controller.js` и `online-controller.js`, а из `scene-renderer.js` — `dice-renderer.js` (с обновлением `PRECACHE_ASSETS` и `importmap`).

---

## P1 — Своя сетевая инфраструктура (`wss://` на VPS + домен/TLS)

- [ ] **Поддомен и TLS (`duel.<domain>`):** отдельная `A`-запись на VPS, Let's Encrypt на порту `443`, в Cloudflare режим **DNS only** (серое облако) для стабильного WebSocket в РФ; статика `web/` остаётся на GitHub Pages (офлайн-режимы `vs AI` и `Hotseat` независимы от VPS).
- [ ] **Тонкий Node.js/Go WebSocket-релей на VPS (`VDSina`, без Docker):** запуск за `Nginx`/`Caddy` с лимитами по числу комнат, приоритетом игроков над зрителями, свободным пропуском для Reconnect в открытые комнаты, антифлудом и кастомным кодом закрытия `4029` (`Server Full`); базовая настройка VPS (`LimitNOFILE=65536`, `zram`/`swap`, `logrotate` + `journald`).
- [ ] **Оптимизация соединений на клиенте:** переход с 4 публичных MQTT-брокеров на 1 основной `wss://`-релей (плюс опциональный резерв) и объединение `ChatLobbyDirectory` и `SessionManager` в единый WebSocket-канал (снижение числа сокетов на клиента в 4–8 раз).

---

## P2 — Юридическая защита и ребрендинг в `Bone & Ash` («Кость и Пепел»)

- [ ] **Очистка UI, манифестов, иконок и текстов:** заменить старое название во всех публичных текстах (`web/index.html`, `web/manifest.webmanifest`, `app.js`, `telegram.js`, `webhook/*`) на **Bone & Ash** («Кость и Пепел»), убрать англицизм `Enraged` в `heroes.js` и документации; заменить иконки с короной (`#ui-crown`, `web/icons/icon.svg`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) на сжатые ассеты `Bone & Ash` в рамках бюджета `≤ 1024 КБ`.
- [ ] **Очистка внутренних идентификаторов, SW, CI и документации:** переименовать `DiceThroneApp` → `BoneAshApp`, синхронно обновить имена кэшей (`sw.js`, `verify_project.py`, `bump_version.py`), префиксы топиков/хранилища (`ba/v1/...`, `ba_meta_v1`), workflow `deploy-pages.yml` и все 4 SSOT `.md`-документа.
- [ ] **Чистая площадка публичного релиза (Telegram Bot + GitHub):** завести чистого бота в `@BotFather` (например, `@boneash_bot`) с новым сжатым аватаром, обновить `botUsername` в `telegram.js` и `webhook/wrangler.toml`; переименовать/создать чистый GitHub-репозиторий (`bone_ash`) с опциональной привязкой поддомена (`CNAME`) к GitHub Pages.

---

## P3 — Античит, мета-прогрессия и геймплейное развитие

- [ ] **Authoritative-арбитр и честный серверный RNG:** перенос генерации бросков и валидации `ACTION` в Node.js на VPS поверх готового headless `web/js/engine/` (закрывает предсказание `mulberry32` через DevTools и заменяет приоритет `P1` нейтральным арбитром).
- [ ] **Облачный профиль, статистика и ELO-рейтинг чата:** сменный адаптер хранения (VPS SQLite / D1) с серверной `HMAC`-проверкой `tgInitData` и таблицей лидеров.
- [ ] **Скрытые мини-колоды «Тактика»:** личные 10-карточные скрытые колоды модификаторов с добором в руку, криптографическим коммитом колоды `deckCommit` (`SHA-256`) для онлайна и шторкой передачи экрана в Hotseat.
