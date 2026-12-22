/**
 * Data-driven hero definitions for DICE THRONE: ДУЭЛИ — Dark Grimoire Edition.
 * Active v1 roster: Берсерк vs Паладин (51/49 AI-verified balance).
 */

export const HEROES = {
  berserker: {
    id: 'berserker',
    name: 'Берсерк',
    title: 'Кровь и Сталь',
    tagline: 'Кровотечение, ярость и пробивной урон',
    theme: 'berserker',
    portraitUrl: './assets/art/portrait_berserker.jpg',
    crestIcon: 'skill-axe',
    defenseDice: 3,
    defenseSummary: 'Меч = 1 ответка · Ярость = 1 блок · Топор = 2 блока',
    faces: [
      { value: 1, symbol: 'sword', label: 'Меч', shortLabel: 'Меч', icon: 'die-sword' },
      { value: 2, symbol: 'sword', label: 'Меч', shortLabel: 'Меч', icon: 'die-sword' },
      { value: 3, symbol: 'sword', label: 'Меч', shortLabel: 'Меч', icon: 'die-sword' },
      { value: 4, symbol: 'fury', label: 'Ярость', shortLabel: 'Ярость', icon: 'die-fury' },
      { value: 5, symbol: 'fury', label: 'Ярость', shortLabel: 'Ярость', icon: 'die-fury' },
      { value: 6, symbol: 'axe', label: 'Топор', shortLabel: 'Топор', icon: 'die-axe' },
    ],
    defenseRules: {
      sword: { counter: 1 },
      fury: { block: 1 },
      axe: { block: 2 },
    },
    emotes: [
      { id: 'greeting', label: 'Приветствие', icon: 'emote-greeting', text: 'Кровь и сталь! Покажи, на что способен.' },
      { id: 'threat', label: 'Угроза', icon: 'emote-threat', text: 'Мой топор расколет твой щит надвое!' },
      { id: 'cheer', label: 'Ликование', icon: 'emote-cheer', text: 'Ха! Вот это удар — земля дрожит!' },
      { id: 'sad', label: 'Печаль', icon: 'emote-sad', text: 'Проклятые кости отвернулись от меня...' },
      { id: 'surrender', label: 'Сдаюсь', icon: 'emote-surrender', text: 'Ты достоин победы. Я опускаю клинок.' },
    ],
    skills: [
      {
        id: 'sword_strike',
        name: 'Удар мечом',
        reqLabel: '(3× Меч)',
        shortReq: '3× Меч',
        shortEffect: '5 ур.',
        icon: 'skill-swords',
        description: 'Надёжная серия клинком: 3 Меча наносят 5 урона.',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'count', symbol: 'sword', min: 3 },
        effect: { damage: 5 },
      },
      {
        id: 'berserk_fury',
        name: 'Ярость берсерка',
        reqLabel: '(4× Меч)',
        shortReq: '4/5× Меч',
        shortEffect: '8/10 ур. + Кров.',
        icon: 'skill-axe',
        description:
          'Сокрушительный натиск: 4 Меча = 8 урона + Кровотечение; 5 Мечей = 10 урона + Кровотечение.',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: {
          type: 'count_tier',
          symbol: 'sword',
          tiers: [
            { min: 4, effect: { damage: 8, targetStatus: { id: 'bleed', stacks: 1 } } },
            { min: 5, effect: { damage: 10, targetStatus: { id: 'bleed', stacks: 1 } } },
          ],
        },
      },
      {
        id: 'warcry',
        name: 'Боевой клич',
        reqLabel: '(3× Ярость)',
        shortReq: '3× Ярость',
        shortEffect: '+4 HP + Enraged',
        icon: 'skill-horn',
        description:
          'Восстанавливает 4 HP и даёт +1 стак Ярости (Enraged: +2 урона к следующей атаке).',
        kind: 'utility',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'count', symbol: 'fury', min: 3 },
        effect: { heal: 4, selfStatus: { id: 'enraged', stacks: 1 } },
      },
      {
        id: 'bloodlet',
        name: 'Кровопускание',
        reqLabel: '(2 Меча + 2 Ярости)',
        shortReq: '2 Меча + 2 Яр.',
        shortEffect: '5 ур. + Кров.',
        icon: 'skill-dagger',
        description: 'Наносит 5 урона и накладывает Кровотечение (2 неблок. урона в начале хода).',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'combo', req: { sword: 2, fury: 2 } },
        effect: { damage: 5, targetStatus: { id: 'bleed', stacks: 1 } },
      },
      {
        id: 'shieldbreaker',
        name: 'Пролом щита',
        reqLabel: '(3× Топор)',
        shortReq: '3× Топор',
        shortEffect: '9 неблок.',
        icon: 'skill-break',
        description: 'Мощный удар топорами: 9 неблокируемого урона (враг не бросает защиту).',
        kind: 'attack',
        unblockable: true,
        ultimate: false,
        matcher: { type: 'count', symbol: 'axe', min: 3 },
        effect: { damage: 9 },
      },
      {
        id: 'titan_wrath',
        name: 'Гнев Титана',
        reqLabel: '(1-2-3-4-5)',
        shortReq: 'Стрит 1-2-3-4-5',
        shortEffect: '12 небл. + Кров.',
        icon: 'skill-hammer',
        description:
          'УЛЬТА: точный большой стрит 1-2-3-4-5 наносит 12 урона с игнорированием брони и защиты + Кровотечение!',
        kind: 'attack',
        unblockable: true,
        ultimate: true,
        matcher: { type: 'exact_straight', values: [1, 2, 3, 4, 5] },
        effect: { damage: 12, ignoreArmor: true, targetStatus: { id: 'bleed', stacks: 1 } },
      },
    ],
  },

  paladin: {
    id: 'paladin',
    name: 'Паладин',
    title: 'Клинок Зари',
    tagline: 'Броня, лечение и 4 куба защиты',
    theme: 'paladin',
    portraitUrl: './assets/art/portrait_paladin.jpg',
    crestIcon: 'skill-prayer',
    defenseDice: 4,
    defenseSummary: 'Щит = 1 блок · Свет = 2 блока + 1 HP · Клинок = 0',
    faces: [
      { value: 1, symbol: 'blade', label: 'Клинок', shortLabel: 'Клинок', icon: 'die-blade' },
      { value: 2, symbol: 'blade', label: 'Клинок', shortLabel: 'Клинок', icon: 'die-blade' },
      { value: 3, symbol: 'blade', label: 'Клинок', shortLabel: 'Клинок', icon: 'die-blade' },
      { value: 4, symbol: 'shield', label: 'Щит', shortLabel: 'Щит', icon: 'die-shield' },
      { value: 5, symbol: 'shield', label: 'Щит', shortLabel: 'Щит', icon: 'die-shield' },
      { value: 6, symbol: 'light', label: 'Свет', shortLabel: 'Свет', icon: 'die-light' },
    ],
    defenseRules: {
      blade: {},
      shield: { block: 1 },
      light: { block: 2, heal: 1 },
    },
    emotes: [
      { id: 'greeting', label: 'Приветствие', icon: 'emote-greeting', text: 'Да рассудит нас Свет. Честной дуэли!' },
      { id: 'threat', label: 'Угроза', icon: 'emote-threat', text: 'Правосудие Зари сокрушит твою ярость!' },
      { id: 'cheer', label: 'Ликование', icon: 'emote-cheer', text: 'Свет на моей стороне — победа близка!' },
      { id: 'sad', label: 'Печаль', icon: 'emote-sad', text: 'Тяжёлое испытание... но вера не сломлена.' },
      { id: 'surrender', label: 'Сдаюсь', icon: 'emote-surrender', text: 'Воля Света не на моей стороне. Признаю поражение.' },
    ],
    skills: [
      {
        id: 'righteous_strike',
        name: 'Праведный удар',
        reqLabel: '(3× Клинок)',
        shortReq: '3× Клинок',
        shortEffect: '6 ур.',
        icon: 'skill-radiant',
        description: 'Чистый удар клинком: 3 Клинка наносят 6 урона.',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'count', symbol: 'blade', min: 3 },
        effect: { damage: 6 },
      },
      {
        id: 'radiant_blade',
        name: 'Карающий клинок',
        reqLabel: '(4× Клинок)',
        shortReq: '4/5× Клинок',
        shortEffect: '8/10 ур. + HP',
        icon: 'skill-swords',
        description: '4 Клинка = 8 урона и +2 HP; 5 Клинков = 10 урона и +3 HP.',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: {
          type: 'count_tier',
          symbol: 'blade',
          tiers: [
            { min: 4, effect: { damage: 8, heal: 2 } },
            { min: 5, effect: { damage: 10, heal: 3 } },
          ],
        },
      },
      {
        id: 'iron_prayer',
        name: 'Молитва стали',
        reqLabel: '(3× Щит)',
        shortReq: '3× Щит',
        shortEffect: '+5 HP + Броня + 1 CP',
        icon: 'skill-prayer',
        description: 'Восстанавливает 5 HP, накладывает Броню (-50% урона) и даёт +1 CP.',
        kind: 'utility',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'count', symbol: 'shield', min: 3 },
        effect: { heal: 5, gainCp: 1, selfStatus: { id: 'armor', stacks: 1 } },
      },
      {
        id: 'shield_bash',
        name: 'Удар щитом',
        reqLabel: '(2 Клинка + 2 Щита)',
        shortReq: '2 Клин. + 2 Щита',
        shortEffect: '7 ур. + Броня',
        icon: 'skill-break',
        description: 'Наносит 7 урона и накладывает Броню (-50% урона от следующей атаки).',
        kind: 'attack',
        unblockable: false,
        ultimate: false,
        matcher: { type: 'combo', req: { blade: 2, shield: 2 } },
        effect: { damage: 7, selfStatus: { id: 'armor', stacks: 1 } },
      },
      {
        id: 'judgment',
        name: 'Суд Света',
        reqLabel: '(3× Свет)',
        shortReq: '3× Свет',
        shortEffect: '9 небл. + 2 HP',
        icon: 'skill-judgment',
        description: 'Карающий луч небес: 9 неблокируемого урона и +2 HP лечения.',
        kind: 'attack',
        unblockable: true,
        ultimate: false,
        matcher: { type: 'count', symbol: 'light', min: 3 },
        effect: { damage: 9, heal: 2 },
      },
      {
        id: 'heaven_wrath',
        name: 'Кара Небес',
        reqLabel: '(2-3-4-5-6)',
        shortReq: 'Стрит 2-3-4-5-6',
        shortEffect: '11 небл. + Броня',
        icon: 'skill-hammer',
        description:
          'УЛЬТА: точный большой стрит 2-3-4-5-6 наносит 11 урона с игнорированием брони и защиты, лечит 2 HP и даёт Броню!',
        kind: 'attack',
        unblockable: true,
        ultimate: true,
        matcher: { type: 'exact_straight', values: [2, 3, 4, 5, 6] },
        effect: { damage: 11, ignoreArmor: true, heal: 2, selfStatus: { id: 'armor', stacks: 1 } },
      },
    ],
  },
};

export const HERO_LIST = Object.values(HEROES);

/** @param {string} id */
export function getHeroById(id) {
  return HEROES[id] || null;
}

/** @param {object} hero @param {number} value */
export function getHeroFace(hero, value) {
  const idx = Math.max(1, Math.min(6, value | 0)) - 1;
  return hero.faces[idx];
}

/** @param {object} hero @param {string} symbol */
export function getSymbolLabel(hero, symbol) {
  const face = hero.faces.find((f) => f.symbol === symbol);
  return face ? face.shortLabel : symbol;
}
