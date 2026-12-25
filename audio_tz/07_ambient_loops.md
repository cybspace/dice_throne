# Порция 7: Бесшовные фоновые лупы (`3 файла`)

> **Цель:** создать 3 атмосферных зацикленных фона (меню + 4 арены из `web/js/data/arenas.js`), которые погружают в «Тёмный гримуар», но **никогда не мешают слышать кубы, навыки и стоны** на динамике телефона.
> **Папка вывода:** `web/assets/audio/`

## Технические требования порции
* **Формат:** `MP3`, `44100 Hz`, `Mono` или `Joint Stereo`, `64–80 kbps` (целевой вес **`220–320 КБ`** за файл).
* **Длительность готового лупа:** **`30–36 секунд`** (генерировать `36–45 с`, затем сшивать последние `2 с` поверх начала через кроссфейд, чтобы стык был **100% бесшовным**).
* **Громкость:** ровно **`-23 LUFS`**, True Peak `≤ -6.0 dBFS`, динамический диапазон узкий (`LRA ≤ 5`) — никаких внезапных громких ударов или криков.
* **Частотный баланс:** мягкий `lowpass` на `6.5–7.5 kHz` — освобождаем верхнюю середину и верх для щелчков костей и звона клинков.
* **Строгие запреты:** никакой быстрой ударной перкуссии, никаких ярких соло-мелодий, никакого вокала/речи, никакого «конца трека» с затуханием.

---

## Список лупов и промпты

### 1. `bgm_tavern_hearth.mp3` — «Таверна и очаг»
* **Где играет:** Главное меню, онлайн-лобби + арена **«Дубовая таверна»** (`tavern`).
* **Настроение:** тёплое, приглушённое, чуть мрачное средневековое затишье при свечах перед игрой в кости.
* **Состав:** мягкий ровный треск камина/свечного очага + тихий воздух старого деревянного зала + очень редкие, медленные, приглушённые басовые ноты тёмной средневековой лютни/виолы в миноре.
* **Prompt:**
  ```text
  Seamless dark medieval fantasy tavern ambient loop, 35 seconds, steady cozy gentle fireplace crackling and warm wooden room tone layered with very sparse slow somber medieval lute and low bowed viola sustained notes in D minor, subdued muffled high frequencies, calm brooding candlelit tabletop atmosphere, zero vocals, zero drums, constant low energy with no crescendo or ending, game background loop.
  ```

### 2. `bgm_forge_embers.mp3` — «Кузница пепла»
* **Где играет:** арена **«Кузница пепла»** (`forge`).
* **Настроение:** напряжённый подземный жар, раскалённые угли, предчувствие тяжёлого боя.
* **Состав:** глубокий мрачный виолончельный/струнный дрон + мерное тление углей/жаровен + едва слышный далёкий медленный глухой пульс (как далёкое эхо кузнечного молота или низкого боевого бубна раз в 3–4 секунды, глубоко в фоне).
* **Prompt:**
  ```text
  Seamless dark fantasy underground forge duel ambient loop, 35 seconds, deep brooding bowed cello drone and dark atmospheric pad blended with soft steady glowing forge embers crackle and very distant muffled slow low pulse, grim tense Darkest Dungeon mood, rolled-off treble, zero sharp percussion, zero melody solo, flat steady background intensity suitable for infinite looping.
  ```

### 3. `bgm_crypt_cathedral.mp3` — «Собор и Крипта»
* **Где играет:** арены **«Собор Света»** (`cathedral`) и **«Лунная крипта»** (`crypt`).
* **Настроение:** холодное величие древних каменных сводов, тени и мерцающие свечи.
* **Состав:** тихий гул огромного каменного зала + слабый шёпот ночного сквозняка + глубокие, почти неподвижные готические органные/хоровые тёмные пэды в миноре.
* **Prompt:**
  ```text
  Seamless dark gothic cathedral and moonlit crypt ambient loop, 35 seconds, hollow stone hall air ambience with faint distant night draft and deep slow solemn pipe-organ minor drone pad, cold atmospheric dark fantasy tension, very soft and unobtrusive, muted highs, zero sudden spikes, zero rhythm percussion, seamless infinite background loop.
  ```

---

## Инструкция по бесшовной сшивке (`ffmpeg`)
Чтобы убрать любой щелчок на стыке петли:
1. Взять сгенерированный фрагмент `36 с` без вступления и концовки (`raw.wav`).
2. Сделать кроссфейд последних `2 с` на первые `2 с` (получится ровно `34 с` идеального цикла):
   ```powershell
   ffmpeg -y -i raw_36s.wav -filter_complex "[0:a]atrim=0:34,asetpts=PTS-STARTPTS[main];[0:a]atrim=34:36,asetpts=PTS-STARTPTS[tail];[main][tail]acrossfade=d=2:c1=tri:c2=tri,lowpass=f=7000,loudnorm=I=-23:TP=-6.0:LRA=5" -ac 1 -ar 44100 -b:a 72k bgm_tavern_hearth.mp3
   ```
3. Прослушать точку склейки `32 с → 0 с → 3 с` в режиме Repeat — стык не должен ощущаться вообще.

---

## Чеклист приёмки порции 7
- [ ] Все 3 лупа закольцовываются **без слышимого стыка, паузы или щелчка**.
- [ ] Каждый луп весит `≤ 320 КБ` и держит ровную тихую громкость (`-23 LUFS`).
- [ ] При наложении поверх любого из 3 фонов звуки кубов (`Порция 1`) и стонов (`Порции 2–5`) читаются абсолютно чисто.
