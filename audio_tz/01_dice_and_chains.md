# Порция 1: Кубы и железные цепи (`7 файлов`)

> **Цель:** заменить ненатуральный короткий клик броска и синтезаторный звук фиксации на реалистичный, тактильный foley-звук тяжёлых костяных кубов на массивном дубовом столе и звон железных цепей.
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `Mono`, `44100 Hz`, `80 kbps` (целевой вес `4–10 КБ` на файл).
* **Громкость:** `-13 LUFS`, True Peak `≤ -1.0 dBFS`.
* **Тишина в начале:** строго `< 10 мс` — звук должен стартовать мгновенно по кнопке «Бросить кости» и тапу по кубу.
* **Акустика:** сухой близкий foley (close-mic dry recording), без длинного эха, без музыки и без синтетического белого шума.

---

## Список файлов и промпты

### 1. `dice_roll_full_1.mp3` — Бросок 3–5 кубов (вариация 1)
* **Длительность:** `0.75–0.90 с`
* **Структура звука:** `0.00–0.12 с` — короткий сухой перестук 4–5 костяных кубиков в ладонях; `0.12–0.22 с` — плотный удар о массивный дубовый стол; `0.22–0.85 с` — естественная затухающая россыпь перекатов и финальных сухих щелчков останавливающихся граней.
* **Prompt:**
  ```text
  Realistic close-mic foley recording of five heavy carved bone dice quickly rattled once in hand and tossed onto a thick solid oak wooden tavern table, crisp resonant wooden clacks, natural bouncing and tumbling settling to a clean stop, dark medieval tabletop feel, dry studio acoustic, zero music, zero reverb, no white noise, 0.8 seconds one-shot game SFX.
  ```
* **Negative / избегать:** пластиковый треск, шум стакана для костей на 3 секунды, синтетический шум, музыка, эхо зала.

### 2. `dice_roll_full_2.mp3` — Бросок 3–5 кубов (вариация 2)
* **Длительность:** `0.70–0.85 с`
* **Структура звука:** чуть более резкий и плотный бросок 4–5 костяных кубов с другим ритмом отскоков (слышен двойной перестук двух столкнувшихся друг с другом костей на столе).
* **Prompt:**
  ```text
  Realistic foley sound of four heavy ivory bone dice thrown onto a worn hardwood oak board, distinct sharp clack of dice colliding mid-roll followed by uneven natural wooden bounces and a crisp final tumble stop, tactile tabletop gaming sound, dry close microphone, no background ambience, no music, 0.8 seconds one-shot SFX.
  ```

### 3. `dice_roll_full_3.mp3` — Бросок 3–5 кубов (вариация 3)
* **Длительность:** `0.75–0.90 с`
* **Структура звука:** более раскатистый бросок по дубовой поверхности, где одна последняя кость катится чуть дольше остальных и чётко щёлкает в финале (`~0.80 с`).
* **Prompt:**
  ```text
  Close-up foley SFX of five heavy bone RPG dice rolling across a thick rustic oak table, initial weighty wooden impact followed by staggered rolling clatters with one final die doing two quick clicks before settling completely, crisp organic bone-on-wood transients, completely dry, no music, no synth, 0.85 seconds.
  ```

### 4. `dice_roll_single_1.mp3` — Бросок 1–2 кубов (вариация 1)
* **Назначение:** переброс 1–2 костей, карта «Принудительный переброс», 1 куб «Уклонения».
* **Длительность:** `0.38–0.50 с`
* **Структура звука:** одиночный чёткий удар тяжёлого костяного куба о дерево + 2–3 быстрых затухающих подскока.
* **Prompt:**
  ```text
  Single heavy carved bone die dropped and rolled briefly on a solid oak wooden table, one crisp woody impact followed by three quick decaying clicks as it lands flat, dry close-mic foley, authentic tabletop bone-on-wood tone, no music, no reverb, 0.45 seconds one-shot SFX.
  ```

### 5. `dice_roll_single_2.mp3` — Бросок 1–2 кубов (вариация 2)
* **Длительность:** `0.38–0.50 с`
* **Структура звука:** 2 тяжёлых костяных куба с коротким столкновением и быстрым чётким приземлением.
* **Prompt:**
  ```text
  Two heavy ivory dice tossed softly onto a thick oak tabletop, brief double clack and quick rolling settle, sharp dry wooden transients, dark fantasy board game foley, no ambience, no music, 0.45 seconds one-shot SFX.
  ```

### 6. `dice_chain_lock.mp3` — Фиксация куба железной цепью
* **Длительность:** `0.25–0.35 с`
* **Структура звука:** `0.00–0.12 с` — короткое тугое натяжение/лязг тяжёлых железных звеньев; `0.12–0.30 с` — увесистый механический щелчок средневекового железного замка.
* **Prompt:**
  ```text
  Short crisp foley sound of heavy medieval iron chain links tightening abruptly followed by a solid mechanical padlock latch click, dark wrought iron metal texture, snappy UI feedback SFX, dry recording, no music, no ringing tail longer than 0.35 seconds.
  ```

### 7. `dice_chain_unlock.mp3` — Снятие цепи с куба
* **Длительность:** `0.20–0.30 с`
* **Структура звука:** быстрый щелчок открытия защёлки + мягкий короткий спад звеньев цепи на дерево (тише и легче, чем `lock`).
* **Prompt:**
  ```text
  Brief realistic foley sound of a small iron latch releasing and light medieval chain links slackening onto wood, subtle metallic clink, clean quick release UI feedback SFX, dry recording, no music, 0.25 seconds.
  ```

---

## Чеклист приёмки порции 1
- [ ] Все 3 полных броска реально звучат как **кость по дереву** и заметно различаются ритмом при повторении подряд.
- [ ] Одиночные броски (`single_1/2`) не звучат как «обрезанная толпа кубов» — слышно именно 1–2 кости.
- [ ] `dice_chain_lock` и `dice_chain_unlock` звучат как настоящее железо, без звонкого синтезаторного писка.
- [ ] У всех 7 файлов нет тихой паузы в начале (`< 10 мс`) и вес каждого файла `≤ 12 КБ`.
