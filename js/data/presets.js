/**
 * Duel presets for Dice Throne: Дуэли (30 HP Classic / 22 HP Blitz + CP economy).
 */

export const PRESETS = {
  classic: {
    id: 'classic',
    code: 0,
    name: 'Классик',
    maxHp: 30,
    startCp: 1,
    maxCp: 5,
    turnSeconds: 45,
    reactionSeconds: 7,
    description: '30 HP · 45с ход · Карты за CP',
  },
  blitz: {
    id: 'blitz',
    code: 1,
    name: 'Блиц',
    maxHp: 22,
    startCp: 2,
    maxCp: 5,
    turnSeconds: 25,
    reactionSeconds: 5,
    description: '22 HP · 25с ход · Быстрая дуэль',
  },
};

export const PRESET_LIST = Object.values(PRESETS);

/** @param {string} id */
export function getPresetById(id) {
  return PRESETS[id] || PRESETS.classic;
}

/** @param {number} code */
export function getPresetByCode(code) {
  return PRESET_LIST.find((p) => p.code === code) || PRESETS.classic;
}
