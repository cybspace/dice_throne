/**
 * Tactical CP Modifier Cards with per-match single-use charges
 * (deterministic, zero hidden deck needed in v1).
 * Available from the bottom `КАРТЫ (X)` dock during offense or REACTION_WINDOW.
 */

export const TACTICAL_CARDS = [
  {
    id: 'shift_die',
    name: 'Сдвиг судьбы',
    cost: 1,
    charges: 2,
    icon: 'ui-fate',
    timing: 'both', // 'offense' | 'reaction' | 'both'
    needsDie: true,
    needsDelta: true,
    shortEffect: '±1 к любому кубу',
    description: 'Изменяет грань любого 1 куба на +1 или −1.',
  },
  {
    id: 'reroll_one',
    name: 'Принудительный переброс',
    cost: 1,
    charges: 2,
    icon: 'ui-reroll',
    timing: 'both',
    needsDie: true,
    needsDelta: false,
    shortEffect: 'Перебросить 1 куб',
    description: 'Перебрасывает 1 выбранный куб заново — для добора комбо или срыва атаки врага.',
  },
  {
    id: 'set_six',
    name: 'Печать шестёрки',
    cost: 2,
    charges: 1,
    icon: 'ui-crit',
    timing: 'offense',
    needsDie: true,
    needsDelta: false,
    shortEffect: 'Повернуть куб на 6',
    description: 'Поворачивает любой 1 ваш куб на грань 6 (Топор, Свет, Метеор или Яд).',
  },
  {
    id: 'aegis_ward',
    name: 'Эгида',
    cost: 2,
    charges: 1,
    icon: 'status-armor',
    timing: 'both',
    needsDie: false,
    needsDelta: false,
    shortEffect: 'Даёт Броню (-50% ур.)',
    description: 'Мгновенно даёт Броню (−50% урона от следующей атаки).',
  },
];

/** @param {string} id */
export function getCardById(id) {
  return TACTICAL_CARDS.find((c) => c.id === id) || null;
}

/** Build initial per-match card charge counts for a player. */
export function createInitialCardCharges() {
  const map = {};
  for (const card of TACTICAL_CARDS) {
    map[card.id] = card.charges;
  }
  return map;
}

/** Sum remaining card charges across all tactical cards for a player. */
export function getTotalCardCharges(cardCharges) {
  if (!cardCharges) return 0;
  let total = 0;
  for (const card of TACTICAL_CARDS) {
    total += Math.max(0, cardCharges[card.id] || 0);
  }
  return total;
}

/**
 * Check if a player has at least one playable card for the given timing window
 * ('offense' | 'reaction'), considering CP cost, charges, dice state, and active statuses.
 */
export function hasPlayableCard(player, windowTiming, hasFiveDice = true, dice = null) {
  if (!player) return false;
  for (const card of TACTICAL_CARDS) {
    const timingOk = card.timing === 'both' || card.timing === windowTiming;
    if (!timingOk) continue;
    if (card.needsDie && !hasFiveDice) continue;
    if (card.id === 'set_six' && Array.isArray(dice) && dice.length === 5 && dice.every((v) => v === 6)) {
      continue;
    }
    if (card.id === 'aegis_ward' && (player.statuses?.armor || 0) > 0) {
      continue;
    }
    const left = player.cardCharges ? player.cardCharges[card.id] || 0 : 0;
    if (left > 0 && player.cp >= card.cost) return true;
  }
  return false;
}
