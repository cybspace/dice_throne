# Порция 5: Тень — «Клинок Ночи» (`9 файлов`)

> **Образ героя:** ассасин в чёрном капюшоне и **кожаной полумаске** на нижней половине лица. Быстрые тонкие стилеты, шёлковый дым, хрупкие колбы с токсином, шипящий яд, тишина и скорость.
> **Голосовой тембр (для стонов):** приглушённый, сдавленный **сквозь кожаную маску** короткий выдох/стон боли (без открытых громких криков).
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` для навыков (`5–14 КБ`), `64 kbps` для стонов (`4–7 КБ`).
* **Громкость:** навыки `-13 LUFS` (пик `≤ -1.0 dBFS`); стоны `-15 LUFS` (пик `≤ -2.0 dBFS`).
* **Тишина в начале:** строго `< 10 мс`. Без встроенной музыки.

---

## Навыки Тени (`6 файлов`)

### 1. `skill_shadow_shadow_stab.mp3` — Укол из тени (`3× Кинжал`, 5 ур. + Яд)
* **Длительность:** `0.45–0.65 с`
* **Звучание:** молниеносный тонкий свист стилета, сухой точный укол и короткое ядовитое шипение на лезвии.
* **Prompt:**
  ```text
  Dark fantasy assassin melee SFX: lightning-fast thin stiletto dagger thrust with crisp cloth-piercing stab and brief subtle venomous hiss on the blade, sleek deadly precision, dry close foley, no music, 0.55 seconds one-shot.
  ```

### 2. `skill_shadow_blade_dance.mp3` — Танец клинков (`4/5× Кинжал`, 8/10 ур. + Уклонение)
* **Длительность:** `0.85–1.10 с`
* **Звучание:** быстрая акробатическая серия из 3–4 лёгких свистящих взмахов парных кинжалов + шуршащий отскок плаща в тень.
* **Prompt:**
  ```text
  Agile rogue combat combo SFX: rapid rhythmic flurry of four whistling twin dagger slashes crisscrossing quickly, metallic steel swishes ending with a swift cloak swoosh dodge back into shadows, crisp and nimble, no music, 0.95 seconds one-shot.
  ```

### 3. `skill_shadow_smoke_veil.mp3` — Дымовая завеса (`3× Тень`, +4 HP + Уклонение + 1 CP)
* **Длительность:** `0.80–1.05 с`
* **Звучание:** приглушённый мягкий хлопок дымовой бомбы + плотный обволакивающий шипящий туман и лёгкий шёпот тени.
* **Prompt:**
  ```text
  Dark rogue utility SFX: muted soft smoke bomb pop releasing a dense billowing cloud of dark mist, enveloping airy hiss and faint ghostly shadow cloak rustle, stealthy evasive vibe, no music, 0.95 seconds one-shot.
  ```

### 4. `skill_shadow_venom_lunge.mp3` — Отравленный выпад (`2 Кинжала + 2 Тени`, 5 ур. + Яд + Уклонение)
* **Длительность:** `0.60–0.85 с`
* **Звучание:** стремительный выпад тонким клинком + отчётливое разъедающее кислотное шипение яда.
* **Prompt:**
  ```text
  Dark fantasy poison attack SFX: sudden darting shadow lunge and sharp curved blade cut followed immediately by a crisp sizzling acid venom hiss, lethal assassin strike, no music, 0.75 seconds one-shot.
  ```

### 5. `skill_shadow_lethal_toxin.mp3` — Смертельный яд (`3× Яд`, 8 неблок. + 2 Яда)
* **Длительность:** `0.85–1.10 с`
* **Звучание:** чёткий хрупкий треск разбивающейся стеклянной склянки + густое едкое шипение и пара пузырьков токсина.
* **Prompt:**
  ```text
  Alchemical poison attack SFX: small thin glass vial shattering sharply followed by a wet toxic splash, corrosive bubbling poison hiss and dark sinister vapor cloud, tactile dark fantasy foley, no music, 0.95 seconds one-shot.
  ```

### 6. `skill_shadow_shadow_verdict.mp3` — Приговор Тени (**УЛЬТА**, 10 неблок. + 2 Яда + Уклонение)
* **Длительность:** `1.40–1.80 с`
* **Звучание:** ледяной звон выхватываемого лезвия (`0.25 с`) → мгновенный сокрушительный крестообразный разрез со свистом тьмы, глубоким басовым провалом и шипением смертельного яда.
* **Prompt:**
  ```text
  Sinister dark fantasy assassin ultimate SFX: eerie metallic razor blade draw ring followed by a devastating double cross-slash slicing through air with deep dark sub-bass shadow whoosh and lingering corrosive venom hiss, lethal execution finisher, no music, 1.6 seconds one-shot.
  ```

---

## Стоны получения урона — Тень (`3 файла`, голос сквозь кожаную маску)

### 7. `hurt_shadow_light.mp3` — Лёгкий урон (`1–6 HP` / DoT)
* **Длительность:** `0.25–0.40 с`
* **Prompt:**
  ```text
  Dry studio voice acting SFX: hooded assassin wearing a tight leather face mask letting out a brief muffled hissing pain exhale "tss-kh!" from a light hit, quiet suppressed gritty vocal filtered slightly behind leather mask, no music, 0.35 seconds.
  ```

### 8. `hurt_shadow_heavy.mp3` — Тяжёлый урон (`7+ HP` / Ульта)
* **Длительность:** `0.45–0.70 с`
* **Prompt:**
  ```text
  Dry studio vocal game SFX: masked dark rogue letting out a sharp stifled muffled groan of heavy pain "mghh!" behind a leather half-mask, suppressed tense vocal, no impact sound, no music, 0.6 seconds.
  ```

### 9. `hurt_shadow_ko.mp3` — Нокаут / Поражение (`0 HP`)
* **Длительность:** `0.70–1.00 с`
* **Prompt:**
  ```text
  Dry studio vocal SFX: masked assassin defeated muffled choke-exhale fading quietly into silence "khh-uhh...", subdued dark stealth defeat vocal, clean dry voice only, no music, 0.85 seconds.
  ```

---

## Чеклист приёмки порции 5
- [ ] Навыки Тени звучат **быстрее, острее и тише по «массе»**, чем тяжёлые удары Берсерка и Паладина — упор на свист лезвий, стекло и шипение яда.
- [ ] В стонах реально слышен эффект **приглушённости кожаной маской** (отличает Тень от всех 3 открытых мужских голосов).
