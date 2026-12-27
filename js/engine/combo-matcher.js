/**
 * Dice combination evaluator, dynamic missing-dice hint generator,
 * skill panel ranker, and defense calculator (pure headless functions).
 */

import { getHeroFace, getSymbolLabel } from '../data/heroes.js';

/**
 * Count hero symbols across dice values.
 * @param {object} hero
 * @param {number[]} dice
 * @returns {Record<string, number>}
 */
export function countSymbols(hero, dice) {
  const counts = {};
  for (const val of dice) {
    const face = getHeroFace(hero, val);
    counts[face.symbol] = (counts[face.symbol] || 0) + 1;
  }
  return counts;
}

/**
 * Test if `dice` matches a single skill's matcher using precomputed symbol counts & unique bitmask.
 * @param {object} skill
 * @param {Record<string, number>} symCounts
 * @param {number} uniqueMask bitmask where bit `v` is set if face value `v` is present
 */
function matchSkillPrecomputed(skill, symCounts, uniqueMask) {
  const m = skill.matcher;

  if (m.type === 'count_tier') {
    const c = symCounts[m.symbol] || 0;
    let bestIdx = -1;
    for (let i = 0; i < m.tiers.length; i++) {
      if (c >= m.tiers[i].min) bestIdx = i;
    }
    if (bestIdx >= 0) {
      return { matched: true, tierIndex: bestIdx, effect: { ...m.tiers[bestIdx].effect } };
    }
    return { matched: false, tierIndex: -1, effect: null };
  }

  if (m.type === 'count') {
    const c = symCounts[m.symbol] || 0;
    if (c >= m.min) {
      return { matched: true, tierIndex: 0, effect: { ...skill.effect } };
    }
    return { matched: false, tierIndex: -1, effect: null };
  }

  if (m.type === 'combo') {
    for (const [sym, reqCount] of Object.entries(m.req)) {
      if ((symCounts[sym] || 0) < reqCount) {
        return { matched: false, tierIndex: -1, effect: null };
      }
    }
    return { matched: true, tierIndex: 0, effect: { ...skill.effect } };
  }

  if (m.type === 'straight') {
    const len = m.length;
    for (let start = 1; start <= 7 - len; start++) {
      let ok = true;
      for (let v = start; v < start + len; v++) {
        if ((uniqueMask & (1 << v)) === 0) {
          ok = false;
          break;
        }
      }
      if (ok) {
        return { matched: true, tierIndex: 0, effect: { ...skill.effect } };
      }
    }
    return { matched: false, tierIndex: -1, effect: null };
  }

  if (m.type === 'exact_straight') {
    for (let i = 0; i < m.values.length; i++) {
      if ((uniqueMask & (1 << m.values[i])) === 0) {
        return { matched: false, tierIndex: -1, effect: null };
      }
    }
    return { matched: true, tierIndex: 0, effect: { ...skill.effect } };
  }

  return { matched: false, tierIndex: -1, effect: null };
}

/**
 * Test if `dice` matches a single skill's matcher.
 * @param {object} hero
 * @param {object} skill
 * @param {number[]} dice
 */
export function matchSkill(hero, skill, dice) {
  if (!dice || dice.length < 5) {
    return { matched: false, tierIndex: -1, effect: null };
  }
  const symCounts = countSymbols(hero, dice);
  let uniqueMask = 0;
  for (let i = 0; i < dice.length; i++) uniqueMask |= 1 << dice[i];
  return matchSkillPrecomputed(skill, symCounts, uniqueMask);
}

/**
 * Fast allocation-light skill matcher (no Russian missing-hint strings) for AI EV simulations.
 * @param {object} hero
 * @param {number[]} dice
 */
export function evaluateMatchesFast(hero, dice) {
  const matched = [];
  if (!dice || dice.length < 5) return matched;
  const symCounts = {};
  let uniqueMask = 0;
  for (let i = 0; i < 5; i++) {
    const val = dice[i];
    uniqueMask |= 1 << val;
    const sym = hero.faces[val - 1].symbol;
    symCounts[sym] = (symCounts[sym] || 0) + 1;
  }
  for (let i = 0; i < hero.skills.length; i++) {
    const skill = hero.skills[i];
    const res = matchSkillPrecomputed(skill, symCounts, uniqueMask);
    if (res.matched) {
      matched.push({
        skill,
        matched: true,
        tierIndex: res.tierIndex,
        effect: res.effect,
      });
    }
  }
  return matched;
}

/**
 * Compute dynamic human-readable missing hint & exact distance (number of dice needed).
 * e.g. "Требуется еще 1 Меч" or "Нужны 3 и 5".
 */
export function computeMissingInfo(hero, skill, dice) {
  if (!dice || dice.length < 5) {
    return { distance: 5, missingHint: skill.shortReq, hintTone: 'muted' };
  }
  const m = skill.matcher;
  const symCounts = countSymbols(hero, dice);

  if (m.type === 'count' || m.type === 'count_tier') {
    const targetMin = m.type === 'count' ? m.min : m.tiers[0].min;
    const have = symCounts[m.symbol] || 0;
    const need = Math.max(0, targetMin - have);
    const label = getSymbolLabel(hero, m.symbol);
    return {
      distance: need,
      missingHint: need > 0 ? `Ещё ${need} ${label}` : 'Готово',
      hintTone: need === 1 ? 'warn' : 'muted',
    };
  }

  if (m.type === 'combo') {
    const parts = [];
    let totalNeed = 0;
    for (const [sym, reqCount] of Object.entries(m.req)) {
      const need = Math.max(0, reqCount - (symCounts[sym] || 0));
      if (need > 0) {
        totalNeed += need;
        parts.push(`${need} ${getSymbolLabel(hero, sym)}`);
      }
    }
    return {
      distance: totalNeed,
      missingHint: parts.length ? `Ещё ${parts.join(' + ')}` : 'Готово',
      hintTone: totalNeed === 1 ? 'warn' : 'muted',
    };
  }

  if (m.type === 'exact_straight') {
    const unique = new Set(dice);
    const missing = m.values.filter((v) => !unique.has(v));
    const listText =
      missing.length === 1
        ? `Нужна ${missing[0]}`
        : missing.length === 2
          ? `Нужны ${missing[0]} и ${missing[1]}`
          : `Нужны ${missing.slice(0, 3).join(', ')}`;
    return {
      distance: missing.length,
      missingHint: missing.length ? listText : 'Готово',
      hintTone: missing.length <= 2 ? 'gold' : 'muted',
    };
  }

  if (m.type === 'straight') {
    const unique = new Set(dice);
    let bestMissing = [1, 2, 3, 4];
    for (let start = 1; start <= 7 - m.length; start++) {
      const missing = [];
      for (let v = start; v < start + m.length; v++) {
        if (!unique.has(v)) missing.push(v);
      }
      if (missing.length < bestMissing.length) bestMissing = missing;
    }
    return {
      distance: bestMissing.length,
      missingHint:
        bestMissing.length === 1
          ? `Нужна ${bestMissing[0]}`
          : `Нужны ${bestMissing.join(' и ')}`,
      hintTone: bestMissing.length === 1 ? 'gold' : 'muted',
    };
  }

  return { distance: 5, missingHint: skill.shortReq, hintTone: 'muted' };
}

/**
 * Rough scalar value of a skill effect for ranking and AI.
 */
export function scoreSkillEffect(skill, effect) {
  if (!effect) return 0;
  let score = 0;
  const dmg = effect.damage || 0;
  score += skill.unblockable ? dmg * 1.38 : dmg;
  score += (effect.heal || 0) * 1.15;
  score += (effect.gainCp || 0) * 1.4;
  if (effect.targetStatus) {
    const st = effect.targetStatus.stacks || 1;
    if (effect.targetStatus.id === 'bleed') score += 3.1 * st;
    if (effect.targetStatus.id === 'burn') score += 2.9 * st;
    if (effect.targetStatus.id === 'poison') score += 2.6 * st;
  }
  if (effect.selfStatus) {
    const st = effect.selfStatus.stacks || 1;
    if (effect.selfStatus.id === 'armor') score += 3.2;
    if (effect.selfStatus.id === 'enraged') score += 2.3 * st;
    if (effect.selfStatus.id === 'fire_mastery') score += 2.1 * st;
    if (effect.selfStatus.id === 'evasive') score += 2.7 * st;
  }
  return score;
}

/**
 * Evaluate all skills of a hero against current dice.
 * @param {object} hero
 * @param {number[]} dice
 */
export function evaluateSkills(hero, dice) {
  return hero.skills.map((skill) => {
    const res = matchSkill(hero, skill, dice);
    const miss = res.matched
      ? { distance: 0, missingHint: 'Готово', hintTone: 'ready' }
      : computeMissingInfo(hero, skill, dice);
    const score = res.matched ? scoreSkillEffect(skill, res.effect) : 0;
    return {
      skill,
      matched: res.matched,
      nearMiss: !res.matched && miss.distance === 1,
      distance: miss.distance,
      missingHint: miss.missingHint,
      hintTone: miss.hintTone,
      tierIndex: res.tierIndex,
      effect: res.effect,
      score,
    };
  });
}

/**
 * Rank skills for the compact 3-row main panel:
 * Ready skills first (strongest first), then closest chase targets (always highlighting straight/ult if close).
 * @param {Array} evals
 * @param {number} [limit]
 */
export function rankSkillsForPanel(evals, limit = 3) {
  const ready = evals
    .filter((e) => e.matched)
    .sort((a, b) => b.score - a.score);
  const notReady = evals
    .filter((e) => !e.matched)
    .sort((a, b) => {
      if (a.distance !== b.distance) return a.distance - b.distance;
      // Prefer ultimate or higher base effect when equally close
      if (a.skill.ultimate !== b.skill.ultimate) return a.skill.ultimate ? -1 : 1;
      return 0;
    });
  return [...ready, ...notReady].slice(0, limit);
}

/**
 * Compute defense roll outcome for a hero.
 * @param {object} hero
 * @param {number[]} defenseDice
 */
export function evaluateDefense(hero, defenseDice) {
  let block = 0;
  let counter = 0;
  let heal = 0;
  let cp = 0;
  const selfStatuses = [];
  const breakdown = [];

  for (const val of defenseDice) {
    const face = getHeroFace(hero, val);
    const rule = hero.defenseRules[face.symbol] || {};
    const b = rule.block || 0;
    const c = rule.counter || 0;
    const h = rule.heal || 0;
    const gcp = rule.cp || 0;
    block += b;
    counter += c;
    heal += h;
    cp += gcp;
    if (rule.selfStatus) {
      selfStatuses.push({ ...rule.selfStatus });
    }
    breakdown.push({
      value: val,
      symbol: face.symbol,
      icon: face.icon,
      block: b,
      counter: c,
      heal: h,
      cp: gcp,
      selfStatus: rule.selfStatus || null,
    });
  }

  return { block, counter, heal, cp, selfStatuses, breakdown };
}
