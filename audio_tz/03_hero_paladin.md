# Порция 3: Паладин — «Клинок Зари» (`9 файлов`)

> **Образ героя:** суровый рыцарь в белом капюшоне и массивных стальных латах. Благородная закалённая сталь, башенный щит, храмовый колокол, строгий небесный свет (не «слащавая фея», а суровый инквизиторский/соборный свет).
> **Голосовой тембр (для стонов):** сдержанный, плотный, твёрдый мужской баритон (сдержанная боль воина в латах).
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` для навыков (`6–15 КБ`), `64 kbps` для стонов (`4–8 КБ`).
* **Громкость:** навыки `-13 LUFS` (пик `≤ -1.0 dBFS`); стоны `-15 LUFS` (пик `≤ -2.0 dBFS`).
* **Тишина в начале:** строго `< 10 мс`. Без встроенной музыки.

---

## Навыки Паладина (`6 файлов`)

### 1. `skill_paladin_righteous_strike.mp3` — Праведный удар (`3× Клинок`, 6 урона)
* **Длительность:** `0.55–0.70 с`
* **Звучание:** чистый, звенящий, точный удар длинным рыцарским мечом с лёгким светлым металлическим резонансом.
* **Prompt:**
  ```text
  Dark fantasy combat one-shot SFX: crisp noble longsword slash with a clean ringing steel impact and subtle bright golden metallic shimmer tail, disciplined knightly strike, punchy and sharp, no music, 0.65 seconds.
  ```

### 2. `skill_paladin_radiant_blade.mp3` — Карающий клинок (`4/5× Клинок`, 9/11 ур. + HP)
* **Длительность:** `0.85–1.10 с`
* **Звучание:** мощный сияющий удар освящённым мечом + тёплый благородный перелив исцеления (мягкий колокольный/хоровой обертон в конце).
* **Prompt:**
  ```text
  Gothic fantasy combat SFX: powerful radiant consecrated greatsword cleave releasing a burst of bright holy energy followed by a warm solemn cathedral chime healing glow tail, strong impact with sacred undertone, no music, 1.0 second one-shot.
  ```

### 3. `skill_paladin_iron_prayer.mp3` — Молитва стали (`3× Щит`, +5 HP + Броня + 1 CP)
* **Длительность:** `1.00–1.30 с`
* **Звучание:** глубокий соборный колокол + чёткое защёлкивание стальных лат/щита и спокойное тёплое сияние исцеления.
* **Prompt:**
  ```text
  Dark gothic paladin buff SFX: single deep solemn bronze church bell toll layered with heavy steel plate armor locking into place and a warm restrained sacred healing harmonic swell, stoic and protective, no music, 1.15 seconds one-shot.
  ```

### 4. `skill_paladin_shield_bash.mp3` — Удар щитом (`2 Клинка + 2 Щита`, 7 ур. + Броня)
* **Длительность:** `0.60–0.85 с`
* **Звучание:** тяжёлый глухой таран массивным стальным щитом в корпус + звонкий отзвук вставшей защиты.
* **Prompt:**
  ```text
  Heavy medieval knight shield bash SFX: weighty blunt metallic slam of a thick iron tower shield hitting solidly, deep chest-thumping low impact followed by crisp armored plate rattle, grounded combat foley, no music, 0.75 seconds one-shot.
  ```

### 5. `skill_paladin_judgment.mp3` — Суд Света (`3× Свет`, 9 неблок. + 2 HP)
* **Длительность:** `0.95–1.25 с`
* **Звучание:** резкий нисходящий свист небесного луча (`0.2 с`) → сокрушительный удар священного света (смесь громового разряда и соборного органного аккорда).
* **Prompt:**
  ```text
  Dark fantasy holy smite SFX: sharp descending beam of celestial light striking like a thunderbolt of divine judgment, bright crackling holy energy blast with deep resonant pipe-organ bass undertone, stern and powerful, no music, 1.1 seconds one-shot.
  ```

### 6. `skill_paladin_heaven_wrath.mp3` — Кара Небес (**УЛЬТА**, 11 неблок. + 2 HP + Броня)
* **Длительность:** `1.50–1.90 с`
* **Звучание:** торжественный тяжёлый удар соборного колокола (`0.25 с`) → обрушение колоссального столпа небесного света с басовым грохотом, звоном стали и величественным мрачно-светлым ревербом.
* **Prompt:**
  ```text
  Epic gothic fantasy ultimate SFX: solemn cathedral bell strike triggering a colossal pillar of heavenly wrath crashing down, booming thunderous impact, shimmering angelic brass-like resonance and ringing armored aura, awe-inspiring dark medieval finisher, no music, 1.75 seconds one-shot.
  ```

---

## Стоны получения урона — Паладин (`3 файла`)

### 7. `hurt_paladin_light.mp3` — Лёгкий урон (`1–6 HP` / DoT)
* **Длительность:** `0.25–0.40 с`
* **Prompt:**
  ```text
  Dry studio voice acting SFX: stoic disciplined male knight baritone letting out a short controlled grunt through clenched teeth "uhh!" from a glancing hit, firm mature voice, clean vocal only, no armor clank, no music, 0.35 seconds.
  ```

### 8. `hurt_paladin_heavy.mp3` — Тяжёлый урон (`7+ HP` / Ульта)
* **Длительность:** `0.50–0.75 с`
* **Prompt:**
  ```text
  Dry studio vocal game SFX: stern armored male paladin baritone groaning deeply in severe pain "grah!" from a heavy strike, restrained yet pained resolute warrior voice, clean dry vocal only, no music, 0.65 seconds.
  ```

### 9. `hurt_paladin_ko.mp3` — Нокаут / Поражение (`0 HP`)
* **Длительность:** `0.75–1.10 с`
* **Prompt:**
  ```text
  Dry studio vocal SFX: mature male knight baritone defeated groan, heavy exhaled collapse "aaah..." with fading breath, solemn dark fantasy tone, clean vocal only, no music, 0.95 seconds.
  ```

---

## Чеклист приёмки порции 3
- [ ] Свет Паладина звучит **строго и готически** (собор, колокол, чистая сталь), а не как мультяшная магия.
- [ ] `shield_bash` звучит именно как глухой тупой таран щитом, отлично от режущего `righteous_strike`.
- [ ] Стоны Паладина заметно сдержаннее и благороднее по тембру, чем у Берсерка.
