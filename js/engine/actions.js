/**
 * Serializable action contracts and validator for Dice Throne: Дуэли.
 */

import { getHeroById } from '../data/heroes.js';
import { getCardById } from '../data/cards.js';
import { evaluateSkills } from './combo-matcher.js';

export const PHASES = {
  HERO_PICK: 'HERO_PICK',
  OFFENSE_ROLL: 'OFFENSE_ROLL',
  SKILL_SELECT: 'SKILL_SELECT',
  REACTION_WINDOW: 'REACTION_WINDOW',
  DEFENSE_ROLL: 'DEFENSE_ROLL',
  MATCH_END: 'MATCH_END',
};

export const ACTION_TYPES = {
  SELECT_HERO: 'SELECT_HERO',
  ROLL_DICE: 'ROLL_DICE',
  FINISH_ROLLING: 'FINISH_ROLLING',
  SELECT_SKILL: 'SELECT_SKILL',
  PLAY_CARD: 'PLAY_CARD',
  PASS_REACTION: 'PASS_REACTION',
  ROLL_DEFENSE: 'ROLL_DEFENSE',
  TIMEOUT_AUTO: 'TIMEOUT_AUTO',
  RESIGN: 'RESIGN',
};

/**
 * Build a canonical action envelope.
 * @param {number} seq
 * @param {0|1} actor
 * @param {string} type
 * @param {object} [payload]
 */
export function createAction(seq, actor, type, payload = {}) {
  return { seq, actor, type, payload };
}

/**
 * Validate whether an action is legal in the given engine state.
 * @param {object} state
 * @param {object} action
 * @returns {{ ok: boolean, reason?: string }}
 */
export function validateAction(state, action) {
  if (!action || typeof action !== 'object') {
    return { ok: false, reason: 'EMPTY_ACTION' };
  }
  const { seq, actor, type, payload = {} } = action;
  if (seq !== state.seq + 1) {
    return { ok: false, reason: `BAD_SEQ:${seq}!=${state.seq + 1}` };
  }
  if (actor !== 0 && actor !== 1) {
    return { ok: false, reason: 'BAD_ACTOR' };
  }
  if (state.phase === PHASES.MATCH_END) {
    return { ok: false, reason: 'MATCH_ALREADY_ENDED' };
  }

  if (type === ACTION_TYPES.RESIGN) {
    return { ok: true };
  }

  if (type === ACTION_TYPES.SELECT_HERO) {
    if (state.phase !== PHASES.HERO_PICK) {
      return { ok: false, reason: 'NOT_HERO_PICK' };
    }
    if (!getHeroById(payload.heroId)) {
      return { ok: false, reason: 'UNKNOWN_HERO' };
    }
    if (state.players[actor].heroId) {
      return { ok: false, reason: 'HERO_ALREADY_PICKED' };
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.TIMEOUT_AUTO) {
    const expectedActor = getExpectedActor(state);
    if (actor !== expectedActor) {
      return { ok: false, reason: 'WRONG_ACTOR_TIMEOUT' };
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.ROLL_DICE) {
    if (state.phase !== PHASES.OFFENSE_ROLL) {
      return { ok: false, reason: 'NOT_OFFENSE_ROLL' };
    }
    if (actor !== state.activePlayer) {
      return { ok: false, reason: 'NOT_ACTIVE_PLAYER' };
    }
    if (state.rollsLeft <= 0) {
      return { ok: false, reason: 'NO_ROLLS_LEFT' };
    }
    if (payload.held !== undefined) {
      if (!Array.isArray(payload.held) || payload.held.length !== 5) {
        return { ok: false, reason: 'INVALID_HELD_MASK' };
      }
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.FINISH_ROLLING) {
    if (state.phase !== PHASES.OFFENSE_ROLL) {
      return { ok: false, reason: 'NOT_OFFENSE_ROLL' };
    }
    if (actor !== state.activePlayer) {
      return { ok: false, reason: 'NOT_ACTIVE_PLAYER' };
    }
    if (state.dice.length !== 5) {
      return { ok: false, reason: 'MUST_ROLL_FIRST' };
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.PLAY_CARD) {
    const card = getCardById(payload.cardId);
    if (!card) return { ok: false, reason: 'UNKNOWN_CARD' };
    const player = state.players[actor];
    const chargesLeft = player.cardCharges ? player.cardCharges[card.id] || 0 : 0;
    if (chargesLeft <= 0) return { ok: false, reason: 'NO_CARD_CHARGES' };
    if (player.cp < card.cost) return { ok: false, reason: 'NOT_ENOUGH_CP' };

    const isOffensePhase =
      state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT;
    const isReactionPhase = state.phase === PHASES.REACTION_WINDOW;

    if (isOffensePhase) {
      if (actor !== state.activePlayer) return { ok: false, reason: 'NOT_ACTIVE_PLAYER' };
      if (state.reactionUsedThisTurn) {
        return { ok: false, reason: 'DICE_LOCKED_AFTER_REACTION' };
      }
      if (card.timing !== 'offense' && card.timing !== 'both') {
        return { ok: false, reason: 'WRONG_CARD_TIMING' };
      }
    } else if (isReactionPhase) {
      if (actor !== 1 - state.activePlayer) return { ok: false, reason: 'NOT_DEFENDER' };
      if (card.timing !== 'reaction' && card.timing !== 'both') {
        return { ok: false, reason: 'WRONG_CARD_TIMING' };
      }
    } else {
      return { ok: false, reason: 'INVALID_PHASE_FOR_CARD' };
    }

    if (card.id === 'aegis_ward' && (player.statuses?.armor || 0) > 0) {
      return { ok: false, reason: 'ARMOR_ALREADY_ACTIVE' };
    }

    if (card.needsDie) {
      if (state.dice.length !== 5) return { ok: false, reason: 'NO_DICE_ROLLED' };
      const idx = payload.dieIndex;
      if (!Number.isInteger(idx) || idx < 0 || idx > 4) {
        return { ok: false, reason: 'BAD_DIE_INDEX' };
      }
      if (card.needsDelta) {
        if (payload.delta !== 1 && payload.delta !== -1) {
          return { ok: false, reason: 'BAD_DELTA' };
        }
        const nextVal = state.dice[idx] + payload.delta;
        if (nextVal < 1 || nextVal > 6) return { ok: false, reason: 'DIE_OUT_OF_RANGE' };
      }
      if (card.id === 'set_six' && state.dice[idx] === 6) {
        return { ok: false, reason: 'ALREADY_SIX' };
      }
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.SELECT_SKILL) {
    if (state.phase !== PHASES.OFFENSE_ROLL && state.phase !== PHASES.SKILL_SELECT) {
      return { ok: false, reason: 'NOT_SKILL_PHASE' };
    }
    if (actor !== state.activePlayer) {
      return { ok: false, reason: 'NOT_ACTIVE_PLAYER' };
    }
    if (state.dice.length !== 5) {
      return { ok: false, reason: 'MUST_ROLL_FIRST' };
    }
    const skillId = payload.skillId;
    if (skillId === 'breather') {
      return { ok: true };
    }
    const hero = getHeroById(state.players[actor].heroId);
    const evals = evaluateSkills(hero, state.dice);
    const found = evals.find((e) => e.skill.id === skillId && e.matched);
    if (!found) {
      return { ok: false, reason: 'SKILL_NOT_MATCHED' };
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.PASS_REACTION) {
    if (state.phase !== PHASES.REACTION_WINDOW) {
      return { ok: false, reason: 'NOT_REACTION_WINDOW' };
    }
    if (actor !== 1 - state.activePlayer) {
      return { ok: false, reason: 'NOT_DEFENDER' };
    }
    return { ok: true };
  }

  if (type === ACTION_TYPES.ROLL_DEFENSE) {
    if (state.phase !== PHASES.DEFENSE_ROLL) {
      return { ok: false, reason: 'NOT_DEFENSE_ROLL' };
    }
    if (actor !== 1 - state.activePlayer) {
      return { ok: false, reason: 'NOT_DEFENDER' };
    }
    return { ok: true };
  }

  return { ok: false, reason: `UNKNOWN_ACTION:${type}` };
}

/**
 * Determine which player is currently expected to act.
 * @param {object} state
 * @returns {0|1|null}
 */
export function getExpectedActor(state) {
  if (state.phase === PHASES.MATCH_END) return null;
  if (state.phase === PHASES.HERO_PICK) {
    if (!state.players[0].heroId) return 0;
    if (!state.players[1].heroId) return 1;
    return null;
  }
  if (state.phase === PHASES.REACTION_WINDOW || state.phase === PHASES.DEFENSE_ROLL) {
    return 1 - state.activePlayer;
  }
  return state.activePlayer;
}
