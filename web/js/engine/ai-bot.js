/**
 * Deterministic EV-based AI opponent for Dice Throne: Дуэли (4-hero roster + CP Cards).
 * Zero DOM or Math.random() usage.
 */

import { HERO_LIST, getHeroById } from '../data/heroes.js';
import { ACTION_TYPES, PHASES, createAction } from './actions.js';
import { countSymbols, evaluateMatchesFast } from './combo-matcher.js';

const defenseStatsCache = new Map();

/** Precompute exact expected block, counter, and heal per defense roll for a hero. */
function getExpectedDefenseStats(hero) {
  if (!hero) return { block: 2.0, counter: 1.0, heal: 0 };
  const cached = defenseStatsCache.get(hero.id);
  if (cached) return cached;

  let blockPerDie = 0;
  let counterPerDie = 0;
  let healPerDie = 0;
  for (const face of hero.faces) {
    const rule = hero.defenseRules?.[face.symbol] || {};
    blockPerDie += (rule.block || 0) / 6;
    counterPerDie += (rule.counter || 0) / 6;
    healPerDie += (rule.heal || 0) / 6;
  }
  const n = hero.defenseDice || 3;
  const stats = {
    block: blockPerDie * n,
    counter: counterPerDie * n,
    heal: healPerDie * n,
  };
  defenseStatsCache.set(hero.id, stats);
  return stats;
}

function contextualSkillScore(state, actor, evalItem) {
  if (!evalItem || !evalItem.matched) return 0;
  const me = state.players[actor];
  const opp = state.players[1 - actor];
  const oppHero = getHeroById(opp.heroId);
  const defStats = getExpectedDefenseStats(oppHero);
  const { skill, effect } = evalItem;

  let dmg = effect.damage || 0;
  if (dmg > 0 && me.statuses.enraged > 0) {
    dmg += me.statuses.enraged * 2;
  }
  if (dmg > 0 && me.statuses.fire_mastery > 0) {
    dmg += effect.consumeFireMastery ? me.statuses.fire_mastery * 2 : me.statuses.fire_mastery;
  }

  let expectedNetDmg = dmg;
  if (dmg > 0) {
    if (!skill.unblockable) {
      expectedNetDmg = Math.max(0, expectedNetDmg - defStats.block);
    }
    if (opp.statuses.evasive > 0 && !skill.ultimate) {
      expectedNetDmg *= 0.67;
    }
    if (opp.statuses.armor > 0 && !effect.ignoreArmor) {
      expectedNetDmg = Math.floor(expectedNetDmg / 2);
    }
  }

  let score = expectedNetDmg * 1.35;
  if (dmg > 0 && !skill.unblockable && defStats.counter > 0 && me.hp <= 4) {
    // Avoid suiciding into counter-damage when critically low HP
    score -= defStats.counter * 1.4;
  }
  if (expectedNetDmg >= opp.hp && opp.hp > 0) score += 35;
  else if (dmg >= opp.hp && skill.unblockable && (effect.ignoreArmor || !opp.statuses.armor)) score += 45;

  const missingHp = me.maxHp - me.hp;
  const effectiveHeal = Math.min(missingHp, effect.heal || 0);
  score += effectiveHeal * (me.hp <= 12 ? 1.8 : 1.15);
  score += (effect.gainCp || 0) * 1.35;

  if (effect.targetStatus) {
    const id = effect.targetStatus.id;
    const stacks = effect.targetStatus.stacks || 1;
    const cur = opp.statuses[id] || 0;
    const maxSt = id === 'poison' ? 3 : id === 'bleed' ? 1 : 2;
    const room = Math.max(0, maxSt - cur);
    const added = Math.min(stacks, room);
    const perStack = id === 'bleed' ? 2.1 : id === 'poison' ? 2.8 : 3.2;
    const statusFactor =
      skill.kind === 'attack' && (effect.damage || 0) > 0 && opp.statuses.evasive > 0 && !skill.ultimate
        ? 0.67
        : 1;
    score += (added > 0 ? added * perStack : 0.4) * statusFactor;
  }
  if (effect.selfStatus) {
    const id = effect.selfStatus.id;
    const stacks = effect.selfStatus.stacks || 1;
    if (id === 'armor') score += me.statuses.armor ? 0.3 : 3.3;
    else if (id === 'enraged') score += (me.statuses.enraged || 0) < 2 ? 2.5 * stacks : 0.3;
    else if (id === 'fire_mastery') {
      const room = Math.max(0, 3 - (me.statuses.fire_mastery || 0));
      score += Math.min(stacks, room) * 2.4;
    } else if (id === 'evasive') {
      const room = Math.max(0, 2 - (me.statuses.evasive || 0));
      score += Math.min(stacks, room) * 2.9;
    }
  }

  return score;
}

function pickBestMatched(state, actor, dice) {
  const hero = getHeroById(state.players[actor].heroId);
  const evals = evaluateMatchesFast(hero, dice);
  let best = null;
  let bestScore = -1;
  for (let i = 0; i < evals.length; i++) {
    const item = evals[i];
    const sc = contextualSkillScore(state, actor, item);
    if (sc > bestScore) {
      bestScore = sc;
      best = item;
    }
  }
  return { best, bestScore };
}

function heuristicKeepScore(hero, keptValues, rollsLeft) {
  const k = 5 - keptValues.length;
  const counts = countSymbols(hero, keptValues);
  const uniqueVals = new Set(keptValues);
  const rollBoost = rollsLeft >= 2 ? 1.18 : 1.0;

  // Ultimate straight target derived dynamically from hero definition
  const ultSkill = hero.skills.find((s) => s.matcher?.type === 'exact_straight');
  const ultWin = ultSkill ? ultSkill.matcher.values : [1, 2, 3, 4, 5];
  let hit = 0;
  for (const v of ultWin) if (uniqueVals.has(v)) hit++;
  const straightScore = hit >= 3 ? hit * 2.25 * rollBoost : 0;

  const baseSym = hero.faces[0].symbol;
  const midSym = hero.faces[3].symbol;
  const rareSym = hero.faces[5].symbol;

  const baseScore = (counts[baseSym] || 0) * 2.15 + k * 0.85;
  const midScore = (counts[midSym] || 0) * 2.0 + k * 0.55;
  const rareScore = (counts[rareSym] || 0) >= 2 ? (counts[rareSym] || 0) * 3.2 : 0;
  const comboScore =
    Math.min(2, counts[baseSym] || 0) * 1.65 + Math.min(2, counts[midSym] || 0) * 1.85;

  return Math.max(straightScore, baseScore, midScore, rareScore, comboScore);
}

function findBestHoldMask(state, actor) {
  const hero = getHeroById(state.players[actor].heroId);
  const dice = state.dice;
  const rollsLeft = state.rollsLeft;

  let bestMask = [true, true, true, true, true];
  let bestEv = pickBestMatched(state, actor, dice).bestScore;

  for (let maskBits = 0; maskBits < 31; maskBits++) {
    const unheld = [];
    const keptVals = [];
    for (let i = 0; i < 5; i++) {
      if ((maskBits >> i) & 1) keptVals.push(dice[i]);
      else unheld.push(i);
    }

    let ev = 0;
    if (unheld.length === 1) {
      const copy = dice.slice();
      const idx = unheld[0];
      let sum = 0;
      for (let v = 1; v <= 6; v++) {
        copy[idx] = v;
        sum += pickBestMatched(state, actor, copy).bestScore;
      }
      ev = (sum / 6) * (rollsLeft >= 2 ? 1.12 : 1.0);
    } else if (unheld.length === 2) {
      const copy = dice.slice();
      const i0 = unheld[0];
      const i1 = unheld[1];
      let sum = 0;
      for (let v0 = 1; v0 <= 6; v0++) {
        copy[i0] = v0;
        for (let v1 = 1; v1 <= 6; v1++) {
          copy[i1] = v1;
          sum += pickBestMatched(state, actor, copy).bestScore;
        }
      }
      ev = (sum / 36) * (rollsLeft >= 2 ? 1.15 : 1.0);
    } else {
      ev = heuristicKeepScore(hero, keptVals, rollsLeft);
    }

    if (ev > bestEv) {
      bestEv = ev;
      bestMask = [0, 1, 2, 3, 4].map((i) => Boolean((maskBits >> i) & 1));
    }
  }

  return { held: bestMask, ev: bestEv };
}

function findBestCardPlay(state, actor, isReaction) {
  const player = state.players[actor];
  if (player.cp < 1 || state.dice.length !== 5) return null;
  if (!isReaction && state.reactionUsedThisTurn) return null;

  const targetActor = isReaction ? state.activePlayer : actor;
  const baseEval = pickBestMatched(state, targetActor, state.dice);
  let best = null;
  let bestGain = 0;

  const copy = state.dice.slice();

  const baseScore = Math.max(0, baseEval.bestScore);
  const atkHero = isReaction ? getHeroById(state.players[targetActor].heroId) : null;
  const pendingId = isReaction ? state.pendingSkill?.skillId : null;
  const curPending =
    isReaction && pendingId
      ? evaluateMatchesFast(atkHero, state.dice).find((e) => e.skill.id === pendingId)
      : null;
  const curThreat = isReaction
    ? curPending
      ? contextualSkillScore(state, targetActor, curPending)
      : baseScore
    : baseScore;

  // Check shift_die (1 CP)
  const hasShift = (player.cardCharges ? player.cardCharges.shift_die || 0 : 0) > 0;
  if (hasShift) {
    for (let i = 0; i < 5; i++) {
      for (const delta of [-1, 1]) {
        const nextVal = copy[i] + delta;
        if (nextVal < 1 || nextVal > 6) continue;
        copy[i] = nextVal;

        if (isReaction) {
          const nextPending = pendingId
            ? evaluateMatchesFast(atkHero, copy).find((e) => e.skill.id === pendingId)
            : null;
          const nextThreat = nextPending
            ? contextualSkillScore(state, targetActor, nextPending)
            : Math.max(0, pickBestMatched(state, targetActor, copy).bestScore);
          const gain = curThreat - nextThreat;
          if (gain > bestGain) {
            bestGain = gain;
            best = { cardId: 'shift_die', dieIndex: i, delta, gain };
          }
        } else {
          const nextBest = Math.max(0, pickBestMatched(state, actor, copy).bestScore);
          const gain = nextBest - baseScore;
          if (gain > bestGain) {
            bestGain = gain;
            best = { cardId: 'shift_die', dieIndex: i, delta, gain };
          }
        }

        copy[i] = state.dice[i];
      }
    }
  }

  // Check reroll_one (1 CP) via exact 6-face EV averaging (used in reaction or final roll)
  const hasReroll = (player.cardCharges ? player.cardCharges.reroll_one || 0 : 0) > 0;
  if (hasReroll && (isReaction || state.rollsLeft === 0)) {
    for (let i = 0; i < 5; i++) {
      const orig = copy[i];
      let evSum = 0;
      for (let v = 1; v <= 6; v++) {
        copy[i] = v;
        if (isReaction) {
          const nextPending = pendingId
            ? evaluateMatchesFast(atkHero, copy).find((e) => e.skill.id === pendingId)
            : null;
          evSum += nextPending
            ? contextualSkillScore(state, targetActor, nextPending)
            : Math.max(0, pickBestMatched(state, targetActor, copy).bestScore);
        } else {
          evSum += Math.max(0, pickBestMatched(state, actor, copy).bestScore);
        }
      }
      copy[i] = orig;
      const ev = evSum / 6;
      const gain = (isReaction ? curThreat - ev : ev - baseScore) - 1.1;
      if (gain > bestGain) {
        bestGain = gain;
        best = { cardId: 'reroll_one', dieIndex: i, gain };
      }
    }
  }

  // Check set_six (2 CP) in offense
  const hasSetSix = (player.cardCharges ? player.cardCharges.set_six || 0 : 0) > 0;
  if (!isReaction && hasSetSix && player.cp >= 2) {
    for (let i = 0; i < 5; i++) {
      if (copy[i] === 6) continue;
      const orig = copy[i];
      copy[i] = 6;
      const nextBest = pickBestMatched(state, actor, copy).bestScore;
      const gain = nextBest - baseEval.bestScore - 1.5; // account for 2 CP cost
      if (gain > bestGain) {
        bestGain = gain;
        best = { cardId: 'set_six', dieIndex: i, gain };
      }
      copy[i] = orig;
    }
  }

  // Check aegis_ward (2 CP) in reaction against heavy/lethal non-ignoreArmor attack
  const hasAegis = (player.cardCharges ? player.cardCharges.aegis_ward || 0 : 0) > 0;
  if (isReaction && hasAegis && player.cp >= 2 && !player.statuses.armor && state.pendingSkill) {
    const eff = state.pendingSkill.effect || {};
    const atkPlayer = state.players[targetActor];
    let incoming = eff.damage || 0;
    if (incoming > 0) {
      incoming += (atkPlayer.statuses?.enraged || 0) * 2;
      if (atkPlayer.statuses?.fire_mastery > 0) {
        incoming += eff.consumeFireMastery
          ? atkPlayer.statuses.fire_mastery * 2
          : atkPlayer.statuses.fire_mastery;
      }
    }
    const isLethalThreat = incoming >= player.hp && incoming >= 5;
    if ((incoming >= 8 || isLethalThreat) && !eff.ignoreArmor && bestGain < 5) {
      return { cardId: 'aegis_ward', gain: isLethalThreat ? 8.5 : 5.5 };
    }
  }

  const threshold = isReaction ? 4.5 : state.rollsLeft === 0 ? 3.8 : 6.2;
  return best && best.gain >= threshold ? best : null;
}

/**
 * Decide the next legal action for `actor` given current engine state.
 * @param {object} state
 * @param {0|1} actor
 * @param {string} [preferredHeroId]
 */
export function decideAiAction(state, actor, preferredHeroId) {
  const nextSeq = state.seq + 1;

  if (state.phase === PHASES.HERO_PICK) {
    const oppHero = state.players[1 - actor].heroId;
    const fallback = HERO_LIST.find((h) => h.id !== oppHero)?.id || 'paladin';
    const heroId = preferredHeroId || fallback;
    return createAction(nextSeq, actor, ACTION_TYPES.SELECT_HERO, { heroId });
  }

  if (state.phase === PHASES.DEFENSE_ROLL) {
    return createAction(nextSeq, actor, ACTION_TYPES.ROLL_DEFENSE, {});
  }

  if (state.phase === PHASES.REACTION_WINDOW) {
    const cardMove = findBestCardPlay(state, actor, true);
    if (cardMove) {
      return createAction(nextSeq, actor, ACTION_TYPES.PLAY_CARD, {
        cardId: cardMove.cardId,
        dieIndex: cardMove.dieIndex,
        delta: cardMove.delta,
      });
    }
    return createAction(nextSeq, actor, ACTION_TYPES.PASS_REACTION, {});
  }

  if (state.phase === PHASES.OFFENSE_ROLL) {
    if (state.dice.length < 5) {
      return createAction(nextSeq, actor, ACTION_TYPES.ROLL_DICE, {
        held: [false, false, false, false, false],
      });
    }

    const { best, bestScore } = pickBestMatched(state, actor, state.dice);
    if (best && (best.skill.ultimate || bestScore >= 28)) {
      return createAction(nextSeq, actor, ACTION_TYPES.SELECT_SKILL, {
        skillId: best.skill.id,
      });
    }

    const cardMove = findBestCardPlay(state, actor, false);
    if (cardMove) {
      return createAction(nextSeq, actor, ACTION_TYPES.PLAY_CARD, {
        cardId: cardMove.cardId,
        dieIndex: cardMove.dieIndex,
        delta: cardMove.delta,
      });
    }

    if (state.rollsLeft > 0) {
      const plan = findBestHoldMask(state, actor);
      const anyUnheld = plan.held.some((h) => !h);
      if (anyUnheld && plan.ev > bestScore + 0.35) {
        return createAction(nextSeq, actor, ACTION_TYPES.ROLL_DICE, {
          held: plan.held,
        });
      }
    }

    if (best) {
      return createAction(nextSeq, actor, ACTION_TYPES.SELECT_SKILL, {
        skillId: best.skill.id,
      });
    }
    return createAction(nextSeq, actor, ACTION_TYPES.SELECT_SKILL, {
      skillId: 'breather',
    });
  }

  if (state.phase === PHASES.SKILL_SELECT) {
    const cardMove = findBestCardPlay(state, actor, false);
    if (cardMove) {
      return createAction(nextSeq, actor, ACTION_TYPES.PLAY_CARD, {
        cardId: cardMove.cardId,
        dieIndex: cardMove.dieIndex,
        delta: cardMove.delta,
      });
    }
    const { best } = pickBestMatched(state, actor, state.dice);
    return createAction(nextSeq, actor, ACTION_TYPES.SELECT_SKILL, {
      skillId: best ? best.skill.id : 'breather',
    });
  }

  return null;
}
