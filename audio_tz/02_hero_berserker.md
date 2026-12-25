# Порция 2: Берсерк — «Кровь и Сталь» (`9 файлов`)

> **Образ героя:** суровый бородатый воин в рогатом шлеме. Тяжёлая кованая сталь, двуручный топор, звериная ярость, кровотечение.
> **Голосовой тембр (для стонов):** грубый, низкий, хриплый мужской бас/баритон.
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` для навыков (`6–15 КБ`), `64 kbps` для стонов (`4–8 КБ`).
* **Громкость:** навыки `-13 LUFS` (пик `≤ -1.0 dBFS`); стоны `-15 LUFS` (пик `≤ -2.0 dBFS`).
* **Тишина в начале:** строго `< 10 мс`. Без встроенной музыки.

---

## Навыки Берсерка (`6 файлов`)

### 1. `skill_berserker_sword_strike.mp3` — Удар мечом (`3× Меч`, 5 урона)
* **Длительность:** `0.55–0.70 с`
* **Звучание:** тяжёлый свист широкого клинка + хлёсткий рубящий удар по броне/плоти.
* **Prompt:**
  ```text
  Dark fantasy combat one-shot SFX: heavy broadsword forceful whoosh into a meaty metallic cleave impact against iron armor and flesh, gritty brutal medieval steel hit, crisp punchy low-mid thud, no music, no voice, 0.65 seconds.
  ```

### 2. `skill_berserker_berserk_fury.mp3` — Ярость берсерка (`4/5× Меч`, 8/10 ур. + Кровотечение)
* **Длительность:** `0.85–1.10 с`
* **Звучание:** яростная двойная серия рубящих ударов (быстрый первый рез → тяжёлый второй удар) + сочный режущий акцент кровотечения.
* **Prompt:**
  ```text
  Brutal dark fantasy combat SFX: savage double-slash combo with a heavy greatsword, rapid ferocious first steel swipe followed immediately by a crushing second cleave and subtle wet tearing gore accent, intense visceral impact, no music, 1.0 second one-shot.
  ```

### 3. `skill_berserker_warcry.mp3` — Боевой клич (`3× Ярость`, +4 HP + Ярость)
* **Длительность:** `0.95–1.25 с`
* **Звучание:** короткий низкий гул нордического боевого рога + мощный хриплый мужской рык-клич (утилити-бафф, **никаких магических колокольчиков**).
* **Prompt:**
  ```text
  Dark medieval warrior buff SFX: deep resonant Nordic warhorn blast layered with a short fierce guttural male barbarian battle roar, raw primal adrenaline surge, earthy cinematic percussion thump, zero fantasy chimes, no background music, 1.1 seconds one-shot.
  ```

### 4. `skill_berserker_bloodlet.mp3` — Кровопускание (`2 Меча + 2 Ярости`, 5 ур. + Кровотечение)
* **Длительность:** `0.60–0.80 с`
* **Звучание:** резкий хищный взмах и глубокий разрез зазубренным клинком + короткий влажный всплеск крови.
* **Prompt:**
  ```text
  Gritty dark fantasy melee SFX: razor-sharp vicious dagger slash tearing cleanly through leather followed by a brief visceral wet blood splatter accent, brutal and tight, dry cinematic foley, no music, 0.7 seconds one-shot.
  ```

### 5. `skill_berserker_shieldbreaker.mp3` — Пролом щита (`3× Топор`, 9 неблокируемого урона)
* **Длительность:** `0.80–1.05 с`
* **Звучание:** сокрушительный удар тяжёлого двуручного топора, раскалывающий деревянный щит с железной оковкой.
* **Prompt:**
  ```text
  Massive medieval battle axe impact shattering a reinforced wooden and iron shield, heavy axe swing whoosh into loud splintering wood crack and ringing bent steel crunch, unstoppable armor-piercing smash, dark fantasy game SFX, no music, 0.95 seconds one-shot.
  ```

### 6. `skill_berserker_titan_wrath.mp3` — Гнев Титана (**УЛЬТА**, 12 неблок. + Кровотечение)
* **Длительность:** `1.45–1.85 с`
* **Звучание:** тяжёлый замах (`0.25 с`) → оглушительный удар гигантского молота/топора в землю с басовым раскатом, треском камня, лязгом стали и коротким ревом ярости.
* **Prompt:**
  ```text
  Epic dark fantasy ultimate ability SFX: heavy metallic wind-up swing crashing down like a titan warhammer slam, seismic sub-bass shockwave, shattering stone debris, ringing forged iron resonance and distant thunder rumble, brutal devastating finisher, no music, 1.65 seconds one-shot.
  ```

---

## Стоны получения урона — Берсерк (`3 файла`)

### 7. `hurt_berserker_light.mp3` — Лёгкий урон (`1–6 HP` / DoT)
* **Длительность:** `0.25–0.40 с`
* **Prompt:**
  ```text
  Short dry studio voice acting SFX: gruff deep-voiced bearded barbarian male warrior letting out a brief angry pain grunt "ugh!" from taking a light hit, gritty raspy bass baritone, zero background noise, no music, no reverb, 0.35 seconds.
  ```

### 8. `hurt_berserker_heavy.mp3` — Тяжёлый урон (`7+ HP` / Ульта)
* **Длительность:** `0.50–0.75 с`
* **Prompt:**
  ```text
  Dry studio vocal game SFX: rugged deep-voiced male berserker warrior groaning in heavy sharp pain "aargh!" after a brutal blow, raw raspy baritone growl of agony, clean voice only, no hit SFX, no music, 0.65 seconds.
  ```

### 9. `hurt_berserker_ko.mp3` — Нокаут / Поражение (`0 HP`)
* **Длительность:** `0.75–1.10 с`
* **Prompt:**
  ```text
  Dry studio vocal SFX: deep raspy male barbarian warrior defeat groan, heavy fading exhale of collapse "uughh..." losing strength, grounded dark fantasy tone, clean voice only, no music, 0.95 seconds.
  ```

---

## Чеклист приёмки порции 2
- [ ] Все 6 навыков чётко отличаются друг от друга по характеру (рубка / серия / рог-клич / порез / раскол щита / сейсмическая ульта).
- [ ] У всех 3 стонов слышен **один и тот же мужской низкий хриплый голос** без посторонних ударов на фоне.
- [ ] `titan_wrath` звучит ощутимо масштабнее остальных 5 навыков.
