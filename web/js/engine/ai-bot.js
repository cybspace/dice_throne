/**
 * Deterministic EV-based AI opponent for Dice Throne: Дуэли (Воин vs Маг + CP Cards).
 * Zero DOM or Math.random() usage.
 */

import { HERO_LIST, getHeroById } from '../data/heroes.js';
import { ACTION_TYPES, PHASES, createAction } from './actions.js';
import { countSymbols, evaluateSkills } from './combo-matcher.js';

function contextualSkillScore(state, actor, evalItem) {
  if (!evalItem || !evalItem.matched) return 0;
  const me = state.players[actor];
  const opp = state.players[1 - actor];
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
      expectedNetDmg = Math.max(0, expectedNetDmg - 2.4);
    }
    if (opp.statuses.evasive > 0 && !skill.ultimate) {
      expectedNetDmg *= 0.67;
    }
    if (opp.statuses.armor > 0 && !effect.ignoreArmor) {
      expectedNetDmg = Math.floor(expectedNetDmg / 2);
    }
  }

  let score = expectedNetDmg * 1.35;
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
    const maxSt = id === 'poison' ? 3 : 2;
    const room = Math.max(0, maxSt - cur);
    const added = Math.min(stacks, room);
    const perStack = id === 'poison' ? 2.8 : 3.2;
    score += added > 0 ? added * perStack : 0.4;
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
  const evals = evaluateSkills(hero, dice);
  let best = null;
  let bestScore = -1;
  for (const item of evals) {
    if (!item.matched) continue;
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

  // Check shift_die (1 CP)
  const hasShift = (player.cardCharges ? player.cardCharges.shift_die || 0 : 0) > 0;
  if (hasShift) {
    for (let i = 0; i < 5; i++) {
      for (const delta of [-1, 1]) {
        const nextVal = copy[i] + delta;
        if (nextVal < 1 || nextVal > 6) continue;
        copy[i] = nextVal;

        if (isReaction) {
          const atkHero = getHeroById(state.players[targetActor].heroId);
          const pendingId = state.pendingSkill?.skillId;
          const curPending = evaluateSkills(atkHero, state.dice).find((e) => e.skill.id === pendingId && e.matched);
          const nextPending = evaluateSkills(atkHero, copy).find((e) => e.skill.id === pendingId && e.matched);
          const curThreat = curPending ? contextualSkillScore(state, targetActor, curPending) : baseEval.bestScore;
          const nextThreat = nextPending
            ? contextualSkillScore(state, targetActor, nextPending)
            : pickBestMatched(state, targetActor, copy).bestScore;
          const gain = curThreat - nextThreat;
          if (gain > bestGain) {
            bestGain = gain;
            best = { cardId: 'shift_die', dieIndex: i, delta, gain };
          }
        } else {
          const nextBest = pickBestMatched(state, actor, copy).bestScore;
          const gain = nextBest - baseEval.bestScore;
          if (gain > bestGain) {
            bestGain = gain;
            best = { cardId: 'shift_die', dieIndex: i, delta, gain };
          }
        }

        copy[i] = state.dice[i];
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

  // Check aegis_ward (2 CP) in reaction against heavy non-ignoreArmor attack
  const hasAegis = (player.cardCharges ? player.cardCharges.aegis_ward || 0 : 0) > 0;
  if (isReaction && hasAegis && player.cp >= 2 && !player.statuses.armor && state.pendingSkill) {
    const eff = state.pendingSkill.effect || {};
    if ((eff.damage || 0) >= 8 && !eff.ignoreArmor && bestGain < 5) {
      return { cardId: 'aegis_ward', gain: 5.5 };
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
