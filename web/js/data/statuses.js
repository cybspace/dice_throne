/**
 * Status effect definitions for Dice Throne: Дуэли.
 */

export const STATUSES = {
  bleed: {
    id: 'bleed',
    name: 'Кровотечение',
    short: 'Кров.',
    icon: 'status-bleed',
    kind: 'debuff',
    stackable: true,
    maxStacks: 3,
    source: 'Берсерк — «Ярость берсерка», «Кровопускание», «Гнев Титана» (на врага)',
    description:
      'В начале хода наносит по 1 неблокируемому урону за каждый стак (макс. 3) и не снимается само до конца дуэли.',
  },
  burn: {
    id: 'burn',
    name: 'Ожог',
    short: 'Ожог',
    icon: 'status-burn',
    kind: 'debuff',
    stackable: true,
    maxStacks: 2,
    source: 'Пиромант — «Испепеление», «Поток лавы», «Метеор», «Сверхновая» (на врага)',
    description:
      'В начале хода наносит по 3 неблокируемого урона за стак (макс. 2), затем 1 стак Ожога сгорает.',
  },
  poison: {
    id: 'poison',
    name: 'Яд',
    short: 'Яд',
    icon: 'status-poison',
    kind: 'debuff',
    stackable: true,
    maxStacks: 3,
    source: 'Тень — «Укол из тени», «Отравленный выпад», «Смертельный яд», «Приговор Тени» (на врага)',
    description:
      'В начале хода наносит по 1 неблокируемому урону за каждый стак (макс. 3) и не снимается сам до конца дуэли.',
  },
  enraged: {
    id: 'enraged',
    name: 'Ярость',
    short: 'Ярость',
    icon: 'status-fury',
    kind: 'buff',
    stackable: true,
    maxStacks: 2,
    source: 'Берсерк — «Боевой клич» (на себя)',
    description:
      'Каждый стак добавляет +2 урона к следующей атаке (макс. 2 стака). Все стаки сгорают при ударе.',
  },
  fire_mastery: {
    id: 'fire_mastery',
    name: 'Заряд Огня',
    short: 'Огонь',
    icon: 'status-fire',
    kind: 'buff',
    stackable: true,
    maxStacks: 3,
    source: 'Пиромант — «Огненный залп», «Разжигание» и грань «Метеор» в защите (на себя)',
    description:
      'Каждый стак пассивно усиливает все ваши атаки на +1 урона (макс. 3). Ульта «Сверхновая» разряжает стаки по +2 урона за каждый.',
  },
  armor: {
    id: 'armor',
    name: 'Броня',
    short: 'Броня',
    icon: 'status-armor',
    kind: 'buff',
    stackable: false,
    maxStacks: 1,
    source: 'Паладин («Молитва стали», «Удар щитом», «Кара Небес») и карта CP «Эгида» (на себя)',
    description:
      'Снижает урон следующей входящей атаки (кроме Ульты) на 50% (округление защиты вверх), после чего спадает.',
  },
  evasive: {
    id: 'evasive',
    name: 'Уклонение',
    short: 'Укл.',
    icon: 'status-evasive',
    kind: 'buff',
    stackable: true,
    maxStacks: 2,
    source: 'Тень — «Танец клинков», «Дымовая завеса», «Отравленный выпад», «Приговор Тени» (на себя)',
    description:
      'До броска защиты от обычной атаки (не Ульты) тратит 1 стак и бросает 1 куб: на 5–6 полностью избегает урон и накладываемые атакой дебаффы (Ожог, Кровотечение, Яд) без защиты; на 1–4 идёт обычная защита.',
  },
};

/** @param {string} id */
export function getStatusDef(id) {
  return STATUSES[id] || null;
}
