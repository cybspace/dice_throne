/**
 * Arena table registry & deterministic seed-based selector.
 * Every match picks one arena deterministically from `matchSeed`, guaranteeing
 * both players (and spectators) in Online 1v1 see the exact same table with zero protocol changes.
 */

export const ARENAS = {
  tavern: {
    id: 'tavern',
    name: 'Дубовая таверна',
    assetId: 'arena-tavern',
    bgPath: './assets/art/arena_tavern.jpg',
  },
  forge: {
    id: 'forge',
    name: 'Кузница пепла',
    assetId: 'arena-forge',
    bgPath: './assets/art/arena_forge.jpg',
  },
  cathedral: {
    id: 'cathedral',
    name: 'Собор Света',
    assetId: 'arena-cathedral',
    bgPath: './assets/art/arena_cathedral.jpg',
  },
  crypt: {
    id: 'crypt',
    name: 'Лунная крипта',
    assetId: 'arena-crypt',
    bgPath: './assets/art/arena_crypt.jpg',
  },
};

export const ARENA_LIST = [
  ARENAS.tavern,
  ARENAS.forge,
  ARENAS.cathedral,
  ARENAS.crypt,
];

/**
 * Deterministically select an arena from `matchSeed` (identical across P1/P2/Spectator).
 * Uses a fast 32-bit mix so consecutive seeds distribute evenly across all 4 tables.
 * @param {number} matchSeed
 */
export function pickArenaForSeed(matchSeed) {
  let x = (Number(matchSeed) >>> 0) || 1;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  return ARENA_LIST[x % ARENA_LIST.length] || ARENAS.tavern;
}
