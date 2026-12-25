# Порция 4: Пиромант — «Пепел и Пламя» (`9 файлов`)

> **Образ героя:** мрачный суровый маг огня со щетиной и тлеющими глазами в тёмно-красном капюшоне. Живой треск пламени, жар кузнечного горна, вязкая лава, взрывы углей и пепла.
> **Голосовой тембр (для стонов):** сухой, хрипловатый, напряжённый мужской голос среднего регистра (как у человека, надышавшегося дымом и пеплом).
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` для навыков (`6–15 КБ`), `64 kbps` для стонов (`4–8 КБ`).
* **Громкость:** навыки `-13 LUFS` (пик `≤ -1.0 dBFS`); стоны `-15 LUFS` (пик `≤ -2.0 dBFS`).
* **Тишина в начале:** строго `< 10 мс`. Без встроенной музыки.

---

## Навыки Пироманта (`6 файлов`)

### 1. `skill_pyromancer_fire_bolt.mp3` — Огненный залп (`3× Искра`, 4 ур. + Заряд Огня)
* **Длительность:** `0.55–0.70 с`
* **Звучание:** хлёсткий запуск огненного сгустка («вшух») + резкий сухой хлопок и треск вспыхнувших искр.
* **Prompt:**
  ```text
  Dark fantasy magic SFX: snappy firebolt launch whoosh bursting on impact with crisp snapping flame crackle and popping hot sparks, organic real fire texture, tight and energetic, no sci-fi laser, no music, 0.65 seconds one-shot.
  ```

### 2. `skill_pyromancer_incinerate.mp3` — Испепеление (`4/5× Искра`, 6/8 ур. + Ожог)
* **Длительность:** `0.90–1.20 с`
* **Звучание:** плотная ревущая волна пламени (как мощная вспышка огнемёта/печи) с едким шипением ожога в хвосте.
* **Prompt:**
  ```text
  Fierce fire magic combat SFX: roaring torrential wave of intense wildfire engulfing a target, thick blazing flame rush ending in a hot searing sizzle and crackling embers, visceral elemental heat, no music, 1.05 seconds one-shot.
  ```

### 3. `skill_pyromancer_kindle.mp3` — Разжигание (`3× Пламя`, +4 HP + 2 Заряда Огня + 1 CP)
* **Длительность:** `0.90–1.20 с`
* **Звучание:** раздувание кузнечных мехов → стремительно разгорающееся пламя, густой тёплый треск раскалённых углей и восходящий жар.
* **Prompt:**
  ```text
  Dark fantasy fire buff SFX: deep forge bellows inhale igniting a roaring warm hearth flame surge, rich crackling hot coals and rising energetic fire hum, empowering elemental charge without chimes, no music, 1.05 seconds one-shot.
  ```

### 4. `skill_pyromancer_lava_surge.mp3` — Поток лавы (`2 Искры + 2 Пламени`, 5 ур. + Ожог)
* **Длительность:** `0.85–1.10 с`
* **Звучание:** тяжёлый вязкий выброс расплавленной магмы — глубокое бурление, тяжёлый всплеск и шипение раскалённого камня.
* **Prompt:**
  ```text
  Volcanic magma spell SFX: heavy viscous molten lava eruption splashing forward, deep bubbling rock rumble, thick molten splash and intense steamy searing hiss, dark earthy fire magic, no music, 1.0 second one-shot.
  ```

### 5. `skill_pyromancer_meteor_drop.mp3` — Метеор (`3× Метеор`, 8 неблок. + Ожог)
* **Длительность:** `1.00–1.30 с`
* **Звучание:** короткий нарастающий огненный свист падающего камня (`0.25 с`) → плотный взрыв породы и огня с разлётом горячих осколков.
* **Prompt:**
  ```text
  Fiery meteor strike game SFX: brief screaming flaming rock descent whistling down for 0.25 seconds into a dense fiery explosion with shattering boulder crunch and scattering hot embers, heavy unblockable impact, no music, 1.2 seconds one-shot.
  ```

### 6. `skill_pyromancer_supernova.mp3` — Сверхновая (**УЛЬТА**, 10 неблок. + 2 Ожога + разрядка Зарядов)
* **Длительность:** `1.55–2.00 с`
* **Звучание:** резкий вакуумный вдох/схлопывание жара (`0.30 с`) → колоссальный низкочастотный взрыв сверхновой, ударная волна и осыпающийся шквал углей и пепла.
* **Prompt:**
  ```text
  Colossal dark fantasy fire ultimate SFX: dramatic 0.3-second reverse vacuum flame implosion sucking air inward, then detonating into a massive earth-shaking supernova fire explosion, thunderous sub-bass blast wave and showering crackling ash tail, no music, 1.85 seconds one-shot.
  ```

---

## Стоны получения урона — Пиромант (`3 файла`)

### 7. `hurt_pyromancer_light.mp3` — Лёгкий урон (`1–6 HP` / DoT)
* **Длительность:** `0.25–0.40 с`
* **Prompt:**
  ```text
  Dry studio voice acting SFX: tense raspy mid-range male mage letting out a sharp dry pain gasp "khh!" from a light wound, smoke-roughened ascetic voice, clean dry vocal only, no fire sound, no music, 0.35 seconds.
  ```

### 8. `hurt_pyromancer_heavy.mp3` — Тяжёлый урон (`7+ HP` / Ульта)
* **Длительность:** `0.50–0.75 с`
* **Prompt:**
  ```text
  Dry studio vocal game SFX: hoarse strained mid-range male fire mage crying out in sharp agony "aagh!" from a heavy blow, intense rough dry voice, vocal only, no background noise, no music, 0.65 seconds.
  ```

### 9. `hurt_pyromancer_ko.mp3` — Нокаут / Поражение (`0 HP`)
* **Длительность:** `0.75–1.10 с`
* **Prompt:**
  ```text
  Dry studio vocal SFX: hoarse male mage defeated groan fading into a dry wheezing exhale "uughh...", exhausted collapse, dark fantasy vocal only, no music, 0.95 seconds.
  ```

---

## Чеклист приёмки порции 4
- [ ] Огонь звучит **органично и по-разному** в каждом из 6 навыков (искра / волна пламени / раздувание горна / вязкая лава / падающий камень-метеор / имплозия-взрыв ульты).
- [ ] Нет синтетических лазерных/плазменных свистов.
- [ ] Стоны Пироманта чётко отличаются более сухим и чуть более высоким хриплым тембром от Берсерка и Паладина.
