/**
 * Status effect definitions for Dice Throne: Дуэли (Воин vs Маг).
 */

export const STATUSES = {
  bleed: {
    id: 'bleed',
    name: 'Кровотечение',
    short: 'Кровотечение',
    icon: 'status-bleed',
    kind: 'debuff',
    stackable: true,
    maxStacks: 2,
    description:
      'В начале хода наносит по 2 неблокируемого урона за стак. Затем бросается 1 куб: на 5–6 снимается 1 стак.',
  },
  burn: {
    id: 'burn',
    name: 'Ожог',
    short: 'Ожог',
    icon: 'status-burn',
    kind: 'debuff',
    stackable: true,
    maxStacks: 2,
    description:
      'В начале хода наносит по 3 неблокируемого урона за стак, затем 1 стак Ожога сгорает.',
  },
  enraged: {
    id: 'enraged',
    name: 'Ярость',
    short: 'Enraged',
    icon: 'status-fury',
    kind: 'buff',
    stackable: true,
    maxStacks: 2,
    description:
      'Каждый стак добавляет +2 урона к следующей атаке (макс. 2 стака). Все стаки сгорают при ударе.',
  },
  armor: {
    id: 'armor',
    name: 'Броня',
    short: 'Броня',
    icon: 'status-armor',
    kind: 'buff',
    stackable: false,
    maxStacks: 1,
    description:
      'Снижает урон следующей входящей атаки на 50% (округление защиты вверх), после чего спадает.',
  },
};

/** @param {string} id */
export function getStatusDef(id) {
  return STATUSES[id] || null;
}
