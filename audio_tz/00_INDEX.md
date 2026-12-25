# ТЗ на аудиопакет — Индекс порций (`56 файлов`)

> **Стиль:** «Тёмный гримуар и тушь» (*Darkest Dungeon* / *Diablo II* / *Gwent*) — живые физические материалы (кость, дуб, железо, сталь, огонь, камень, кожа), без 8-bit/аркадных синтезаторов и без встроенной музыки внутри SFX.
> **Папка назначения готовых файлов:** `web/assets/audio/`
> **Оставляем без изменений:** `web/assets/audio/ui_pluck.mp3` (`2.2 КБ`, мягкий клик интерфейса).

---

## Очерёдность порций (для поэтапной обработки в Gemini Helium)

| № | Файл ТЗ | Состав порции | Кол-во файлов | Ориентир веса | Статус |
| :-: | :--- | :--- | :-: | :-: | :-: |
| 1 | [01_dice_and_chains.md](./01_dice_and_chains.md) | Кубы (3–5 и 1–2 кости) + железные цепи | `7` | `~55 КБ` | `[ ]` |
| 2 | [02_hero_berserker.md](./02_hero_berserker.md) | Берсерк: 6 навыков + 3 стона боли | `9` | `~75 КБ` | `[ ]` |
| 3 | [03_hero_paladin.md](./03_hero_paladin.md) | Паладин: 6 навыков + 3 стона боли | `9` | `~80 КБ` | `[ ]` |
| 4 | [04_hero_pyromancer.md](./04_hero_pyromancer.md) | Пиромант: 6 навыков + 3 стона боли | `9` | `~80 КБ` | `[ ]` |
| 5 | [05_hero_shadow.md](./05_hero_shadow.md) | Тень: 6 навыков + 3 стона боли | `9` | `~75 КБ` | `[ ]` |
| 6 | [06_combat_and_system.md](./06_combat_and_system.md) | Блок, уклонение, 3 DoT-тика, карты `CP`, таймер, победа/поражение | `10` | `~85 КБ` | `[ ]` |
| 7 | [07_ambient_loops.md](./07_ambient_loops.md) | 3 бесшовных фоновых лупа (таверна, кузница, собор/крипта) | `3` | `~850 КБ` | `[ ]` |

**Итого:** `56` файлов (`~450 КБ` все SFX + `~850 КБ` 3 фоновых лупа).

---

## Единые технические стандарты (для всех порций)

| Параметр | SFX (порции 1–6) | Голос / стоны (порции 2–5) | Фоновые лупы (порция 7) |
| :--- | :--- | :--- | :--- |
| **Формат в `web/assets/audio/`** | **MP3** (совместимость iOS WKWebView + Android TMA) | **MP3** | **MP3** (исходник хранить в WAV) |
| **Каналы / Частота** | Mono, `44100 Hz` | Mono, `44100 Hz` | Mono или Joint Stereo, `44100 Hz` |
| **Битрейт** | `64–96 kbps` | `64–80 kbps` | `64–96 kbps` |
| **Громкость (LUFS)** | `-14…-12 LUFS` | `-16…-14 LUFS` | `-24…-22 LUFS` |
| **True Peak** | `≤ -1.0 dBFS` | `≤ -2.0 dBFS` | `≤ -6.0 dBFS` |
| **Тишина в начале** | **`< 10 мс`** (мгновенный отклик на тап) | `< 15 мс` | `0 мс` (бесшовный кроссфейд стыка) |
| **Затухание в конце** | Чистый fade-out `20–50 мс`, без щелчка | Чистый fade-out `20–40 мс` | Бесшовный loop (`crossfade 2.0 с`) |

---

## Типовые команды пост-обработки (`ffmpeg`)

### 1. Обрезка тишины + нормализация SFX в MP3 Mono (`80 kbps`):
```powershell
ffmpeg -y -i input.wav -af "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.005,loudnorm=I=-13:TP=-1.0:LRA=7,afade=t=out:st=<END_MINUS_0.03>:d=0.03" -ac 1 -ar 44100 -b:a 80k output.mp3
```

### 2. Нормализация стона боли в MP3 Mono (`64 kbps`):
```powershell
ffmpeg -y -i input.wav -af "silenceremove=start_periods=1:start_threshold=-45dB:start_silence=0.005,loudnorm=I=-15:TP=-2.0:LRA=6" -ac 1 -ar 44100 -b:a 64k output.mp3
```

### 3. Бесшовный фоновый луп (`32–36 с`, low-pass `7 kHz`, кроссфейд `2 с` конца на начало):
```powershell
# Шаг 1: сшить последние 2с файла поверх первых 2с (например, из 36с сделать идеальный 34с луп)
ffmpeg -y -i raw_36s.wav -filter_complex "[0:a]atrim=0:34,asetpts=PTS-STARTPTS[main];[0:a]atrim=34:36,asetpts=PTS-STARTPTS[tail];[main][tail]acrossfade=d=2:c1=tri:c2=tri,lowpass=f=7000,loudnorm=I=-23:TP=-6.0:LRA=5" -ac 1 -ar 44100 -b:a 80k bgm_loop.mp3
```

---

## Важное примечание по репозиторию
* После генерации **не оставлять тяжёлые `.wav`-исходники** внутри `web/` (в `web/assets/audio/` должны лежать только финальные `.mp3`).
* После завершения всех порций обновить `web/js/audio/sfx.js`, `web/assets/manifest.json`, `web/sw.js` и прогнать `python tests/verify_project.py`.
