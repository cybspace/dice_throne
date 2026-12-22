/**
 * Tactical CP Modifier Cards (deterministic, zero hidden deck needed in v1).
 * Available from the bottom `КАРТЫ (X CP)` dock during offense or REACTION_WINDOW.
 */

export const TACTICAL_CARDS = [
  {
    id: 'shift_die',
    name: 'Сдвиг судьбы',
    cost: 1,
    icon: 'ui-fate',
    timing: 'both', // 'offense' | 'reaction' | 'both'
    needsDie: true,
    needsDelta: true,
    shortEffect: '±1 к любому кубу',
    description:
      'Измените грань любого 1 куба на +1 или -1. Работает в свой ход и в Окне реакции против врага.',
  },
  {
    id: 'reroll_one',
    name: 'Принудительный переброс',
    cost: 1,
    icon: 'ui-reroll',
    timing: 'both',
    needsDie: true,
    needsDelta: false,
    shortEffect: 'Перебросить 1 куб',
    description:
      'Перебрасывает 1 выбранный куб заново. Можно дотянуть свою комбинацию или сломать ульту сопернику.',
  },
  {
    id: 'set_six',
    name: 'Печать шестёрки',
    cost: 2,
    icon: 'ui-crit',
    timing: 'offense',
    needsDie: true,
    needsDelta: false,
    shortEffect: 'Повернуть куб на 6',
    description:
      'Поворачивает любой 1 ваш куб на грань 6 (Топор или Свет). Только в свой ход.',
  },
  {
    id: 'aegis_ward',
    name: 'Эгида',
    cost: 2,
    icon: 'status-armor',
    timing: 'both',
    needsDie: false,
    needsDelta: false,
    shortEffect: 'Даёт Броню (-50% ур.)',
    description:
      'Мгновенно накладывает Броню (-50% урона от следующей атаки). Можно сыграть в ответ на атаку врага!',
  },
];

/** @param {string} id */
export function getCardById(id) {
  return TACTICAL_CARDS.find((c) => c.id === id) || null;
}
