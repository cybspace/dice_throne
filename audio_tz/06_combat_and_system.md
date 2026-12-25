# Порция 6: Боевые, статусные и системные SFX (`10 файлов`)

> **Цель:** закрыть все оставшиеся боевые события (блок щитом, уклонение, 3 вида DoT-тиков в начале хода, карты `CP`, таймер, исход дуэли) живыми сэмплами вместо синтезаторных заглушек.
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` (кроме победных/пораженческих фанфар — `96 kbps`, до `20–25 КБ`).
* **Громкость:** `-13 LUFS` (DoT-тики и `timer_tick` — чуть мягче, `-15 LUFS`), True Peak `≤ -1.0 dBFS`.
* **Тишина в начале:** строго `< 10 мс`.

---

## Список файлов и промпты

### 1. `shield_block_1.mp3` — Блок урона (вариация 1)
* **Длительность:** `0.35–0.50 с`
* **Prompt:**
  ```text
  Realistic medieval combat foley SFX: solid crisp clang of a steel blade deflected off a heavy iron shield, tight metallic ring with weighty wooden-backed thump, dark fantasy defense block, dry close recording, no music, 0.45 seconds one-shot.
  ```

### 2. `shield_block_2.mp3` — Блок урона (вариация 2)
* **Длительность:** `0.35–0.50 с`
* **Prompt:**
  ```text
  Medieval parry defense SFX: blunt iron-on-iron glancing block with brief metallic scrape and firm dull guard resonance, grounded tabletop RPG combat hit block, dry studio foley, no music, 0.45 seconds one-shot.
  ```

### 3. `evade_dodge.mp3` — Успешное «Уклонение» (`5–6`)
* **Длительность:** `0.40–0.55 с`
* **Звучание:** свист вражеского удара, ушедшего в пустоту + быстрый шуршащий уход плаща в сторону.
* **Prompt:**
  ```text
  Dark fantasy dodge evade SFX: sharp missed weapon air whoosh slicing empty air accompanied by a swift silky dark cloak dash rustle, nimble evasion feel, clean and crisp, no music, 0.5 seconds one-shot.
  ```

### 4. `dot_bleed.mp3` — Тик «Кровотечения» в начале хода
* **Длительность:** `0.35–0.50 с`
* **Звучание:** один глухой пульсирующий удар сердца + короткий влажный режущий акцент (ненавязчивый, так как может звучать каждый ход).
* **Prompt:**
  ```text
  Subtle dark fantasy bleed damage-over-time tick SFX: single low ominous heartbeat thump paired with a brief wet flesh drip/cut sting, understated tactical status trigger, dry, no music, 0.45 seconds one-shot.
  ```

### 5. `dot_burn.mp3` — Тик «Ожога» в начале хода
* **Длительность:** `0.35–0.50 с`
* **Звучание:** короткая злая вспышка тлеющего огня и сухое шипение ожога.
* **Prompt:**
  ```text
  Short dark fantasy burn damage-over-time tick SFX: quick sudden flare of hot flame crackling into a crisp searing skin sizzle, tight status effect trigger, no explosion, no music, 0.45 seconds one-shot.
  ```

### 6. `dot_poison.mp3` — Тик «Яда» в начале хода
* **Длительность:** `0.35–0.50 с`
* **Звучание:** тихое едкое шипение токсина и 2–3 вязких пузырька.
* **Prompt:**
  ```text
  Subtle dark fantasy poison damage-over-time tick SFX: brief acidic liquid hiss with two small viscous toxic bubbles popping, eerie restrained alchemical status sting, dry, no music, 0.45 seconds one-shot.
  ```

### 7. `card_fate.mp3` — Розыгрыш тактической карты `CP`
* **Назначение:** «Сдвиг судьбы», «Печать шестёрки», «Эгида» (активация/реакция).
* **Длительность:** `0.50–0.70 с`
* **Звучание:** быстрый шуршащий взмах плотного пергамента/карты + сдержанный мистический металлический перелив гримуара.
* **Prompt:**
  ```text
  Dark grimoire tactical card play SFX: crisp snap of thick aged parchment card flipped on wood blended with a brief mysterious low bronze chime shimmer of altered fate, gothic tabletop feel, not overly bright, no music, 0.6 seconds one-shot.
  ```

### 8. `timer_tick.mp3` — Тик таймера (`≤ 5 с`)
* **Длительность:** `0.15–0.22 с`
* **Звучание:** один сухой, чёткий деревянно-латунный щелчок старинного часового механизма (без раздражающего электронного писка).
* **Prompt:**
  ```text
  Single crisp dry mechanical tick of an antique heavy brass and wooden grandfather clock escapement, subtle urgent countdown tick, clean studio close-mic, no chime, no music, 0.18 seconds one-shot.
  ```

### 9. `match_victory.mp3` — Победа в дуэли
* **Длительность:** `1.60–2.20 с`
* **Звучание:** короткий мрачно-торжественный аккорд победы — глубокий боевой рог/виола в открытой квинте + глухой удар боевого барабана и звон стали.
* **Prompt:**
  ```text
  Dark gothic fantasy victory stinger: short triumphant solemn horn and low cello chord swelling cleanly with a single deep war drum hit and faint ringing bronze bell, Darkest Dungeon style victorious resolution, concise 2.0 seconds one-shot.
  ```

### 10. `match_defeat.mp3` — Поражение в дуэли
* **Длительность:** `1.60–2.20 с`
* **Звучание:** одинокий мрачный удар низкого соборного колокола + затухающий нисходящий минорный аккорд виолончели.
* **Prompt:**
  ```text
  Dark gothic fantasy defeat stinger: solitary heavy low iron church bell toll accompanied by a descending somber minor cello drone fading into silence, tragic grim tabletop defeat cue, concise 2.0 seconds one-shot.
  ```

---

## Чеклист приёмки порции 6
- [ ] `dot_bleed`, `dot_burn`, `dot_poison` мгновенно различимы на слух, но не утомляют при повторении на каждом ходу.
- [ ] `timer_tick` звучит мягко и атмосферно (не пищит как микроволновка).
- [ ] `match_victory` и `match_defeat` укладываются в `≤ 2.2 с` и соответствуют мрачной эстетике, без «радостных фанфар».
