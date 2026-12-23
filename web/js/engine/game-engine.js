/**
 * Headless Deterministic Game Engine for Dice Throne: Дуэли (30 HP + CP Cards).
 * Zero references to browser globals, storage, audio, or network APIs.
 */

import { getHeroById } from '../data/heroes.js';
import { getPresetById } from '../data/presets.js';
import { getStatusDef } from '../data/statuses.js';
import {
  createInitialCardCharges,
  getCardById,
  hasPlayableCard,
} from '../data/cards.js';
import { createRng, fnv1a32Hex } from './rng.js';
import { evaluateDefense, evaluateSkills } from './combo-matcher.js';
import { ACTION_TYPES, PHASES, validateAction } from './actions.js';

function clonePlayer(p) {
  return {
    index: p.index,
    heroId: p.heroId,
    hp: p.hp,
    maxHp: p.maxHp,
    cp: p.cp,
    maxCp: p.maxCp,
    cardCharges: { ...p.cardCharges },
    statuses: { ...p.statuses },
    stats: { ...p.stats },
  };
}

function clonePendingSkill(ps) {
  if (!ps) return null;
  return {
    skillId: ps.skillId,
    skill: ps.skill,
    tierIndex: ps.tierIndex,
    effect: ps.effect ? { ...ps.effect } : null,
    evasionResult: ps.evasionResult
      ? {
          ...ps.evasionResult,
          statusesBefore: ps.evasionResult.statusesBefore
            ? { ...ps.evasionResult.statusesBefore }
            : null,
          statusesAfter: ps.evasionResult.statusesAfter
            ? { ...ps.evasionResult.statusesAfter }
            : null,
        }
      : null,
  };
}

function cloneState(s) {
  return {
    seq: s.seq,
    matchSeed: s.matchSeed,
    presetId: s.presetId,
    phase: s.phase,
    turnNumber: s.turnNumber,
    roundNumber: s.roundNumber,
    activePlayer: s.activePlayer,
    rngState: s.rngState,
    rollsLeft: s.rollsLeft,
    dice: s.dice.slice(),
    held: s.held.slice(),
    defenseDice: s.defenseDice.slice(),
    reactionUsedThisTurn: s.reactionUsedThisTurn,
    pendingSkill: clonePendingSkill(s.pendingSkill),
    lastCombat: s.lastCombat ? { ...s.lastCombat } : null,
    winner: s.winner,
    draw: s.draw,
    endReason: s.endReason,
    players: [clonePlayer(s.players[0]), clonePlayer(s.players[1])],
    log: s.log.map((entry) => ({ ...entry })),
  };
}

function clone(obj) {
  return typeof structuredClone === 'function'
    ? structuredClone(obj)
    : JSON.parse(JSON.stringify(obj));
}

function createPlayerState(index, maxHp, startCp, maxCp) {
  return {
    index,
    heroId: null,
    hp: maxHp,
    maxHp,
    cp: startCp,
    maxCp,
    cardCharges: createInitialCardCharges(),
    statuses: {},
    stats: {
      damageDealt: 0,
      damageBlocked: 0,
      healed: 0,
      ultimates: 0,
      cardsPlayed: 0,
    },
  };
}

/**
 * Compute deterministic FNV-1a state hash for online sync verification.
 * @param {object} state
 * @returns {string}
 */
export function computeStateHash(state) {
  const canonical = {
    seq: state.seq,
    presetId: state.presetId,
    phase: state.phase,
    turnNumber: state.turnNumber,
    activePlayer: state.activePlayer,
    rngState: state.rngState,
    rollsLeft: state.rollsLeft,
    dice: state.dice,
    held: state.held,
    defenseDice: state.defenseDice,
    reactionUsedThisTurn: state.reactionUsedThisTurn,
    pendingSkill: state.pendingSkill
      ? {
          skillId: state.pendingSkill.skillId,
          tierIndex: state.pendingSkill.tierIndex,
          evadeRoll: state.pendingSkill.evasionResult?.roll ?? null,
        }
      : null,
    winner: state.winner,
    draw: state.draw,
    players: state.players.map((p) => ({
      heroId: p.heroId,
      hp: p.hp,
      cp: p.cp,
      cardCharges: Object.keys(p.cardCharges || {})
        .sort()
        .map((k) => [k, p.cardCharges[k]]),
      statuses: Object.keys(p.statuses)
        .sort()
        .map((k) => [k, p.statuses[k]]),
    })),
  };
  return fnv1a32Hex(JSON.stringify(canonical));
}

export class GameEngine {
  /**
   * @param {{ matchSeed: number, presetId?: string, firstPlayer?: 0|1 }} options
   */
  constructor({ matchSeed, presetId = 'classic', firstPlayer = 0 }) {
    const preset = getPresetById(presetId);
    this.preset = preset;
    this.matchSeed = matchSeed >>> 0;
    this.rng = createRng(this.matchSeed);
    this.listeners = new Set();

    this.state = {
      seq: 0,
      matchSeed: this.matchSeed,
      presetId: preset.id,
      phase: PHASES.HERO_PICK,
      turnNumber: 0,
      roundNumber: 1,
      activePlayer: firstPlayer === 1 ? 1 : 0,
      rngState: this.rng.getState(),
      rollsLeft: 3,
      dice: [],
      held: [false, false, false, false, false],
      defenseDice: [],
      reactionUsedThisTurn: false,
      pendingSkill: null,
      lastCombat: null,
      winner: null,
      draw: false,
      endReason: null,
      players: [
        createPlayerState(0, preset.maxHp, preset.startCp, preset.maxCp),
        createPlayerState(1, preset.maxHp, preset.startCp, preset.maxCp),
      ],
      log: [],
    };
    this.stateHash = computeStateHash(this.state);
  }

  subscribe(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  _emit(type, payload = {}) {
    if (this.listeners.size === 0) return;
    const evt = { type, payload, state: this.getState() };
    for (const cb of this.listeners) cb(evt);
  }

  _pushLog(text, tone = 'neutral') {
    this.state.log.push({
      seq: this.state.seq,
      turn: this.state.turnNumber,
      round: this.state.roundNumber,
      text,
      tone,
    });
    if (this.state.log.length > 50) this.state.log.shift();
  }

  /** Fast deep clone of engine state (avoids JSON round-trip overhead). */
  getState() {
    return cloneState(this.state);
  }

  /** Zero-allocation read-only peek for hot polling loops (do not mutate!). */
  peekState() {
    return this.state;
  }

  getStateHash() {
    return this.stateHash;
  }

  exportSnapshot() {
    return {
      state: this.getState(),
      stateHash: this.stateHash,
    };
  }

  importSnapshot(snapshot) {
    this.state = cloneState(snapshot.state);
    this.preset = getPresetById(this.state.presetId);
    this.matchSeed = this.state.matchSeed >>> 0;
    this.rng = createRng(this.matchSeed);
    this.rng.setState(this.state.rngState);
    this.stateHash = computeStateHash(this.state);
    return this.stateHash;
  }

  applyAction(action) {
    const check = validateAction(this.state, action);
    if (!check.ok) {
      return { ok: false, reason: check.reason, stateHash: this.stateHash };
    }

    this.state.seq = action.seq;
    const { actor, type, payload = {} } = action;

    switch (type) {
      case ACTION_TYPES.RESIGN:
        this._finishMatch(1 - actor, false, 'RESIGN');
        this._pushLog(`Игрок ${actor + 1} сдался.`, 'system');
        break;

      case ACTION_TYPES.SELECT_HERO:
        this._handleSelectHero(actor, payload.heroId);
        break;

      case ACTION_TYPES.ROLL_DICE:
        this._handleRollDice(actor, payload.held);
        break;

      case ACTION_TYPES.FINISH_ROLLING:
        this.state.rollsLeft = 0;
        this.state.phase = PHASES.SKILL_SELECT;
        this._emit('ROLLING_FINISHED', { actor });
        break;

      case ACTION_TYPES.PLAY_CARD:
        this._handlePlayCard(actor, payload);
        break;

      case ACTION_TYPES.SELECT_SKILL:
        this._handleSelectSkill(actor, payload.skillId);
        break;

      case ACTION_TYPES.PASS_REACTION:
        this._handlePassReaction(actor);
        break;

      case ACTION_TYPES.ROLL_DEFENSE:
        this._handleRollDefense(actor);
        break;

      case ACTION_TYPES.TIMEOUT_AUTO:
        this._handleTimeoutAuto(actor);
        break;
    }

    this.state.rngState = this.rng.getState();
    this.stateHash = computeStateHash(this.state);
    return { ok: true, stateHash: this.stateHash, state: this.getState() };
  }

  _handleSelectHero(actor, heroId) {
    this.state.players[actor].heroId = heroId;
    const hero = getHeroById(heroId);
    this._emit('HERO_SELECTED', { actor, heroId });
    this._pushLog(`Игрок ${actor + 1} выбрал класс: ${hero.name}.`, 'system');

    if (this.state.players[0].heroId && this.state.players[1].heroId) {
      this.state.turnNumber = 1;
      this.state.roundNumber = 1;
      this._emit('MATCH_STARTED', {
        heroes: [this.state.players[0].heroId, this.state.players[1].heroId],
        activePlayer: this.state.activePlayer,
      });
      this._beginTurn();
    }
  }

  _beginTurn() {
    const pIdx = this.state.activePlayer;
    const player = this.state.players[pIdx];
    const hero = getHeroById(player.heroId);

    this.state.roundNumber = Math.ceil(this.state.turnNumber / 2);
    this.state.rollsLeft = 3;
    this.state.dice = [];
    this.state.held = [false, false, false, false, false];
    this.state.defenseDice = [];
    this.state.pendingSkill = null;
    this.state.reactionUsedThisTurn = false;

    // Income: +1 CP at start of turn (after turn 1 so P1 doesn't start ahead on turn 1)
    if (this.state.turnNumber > 1) {
      player.cp = Math.min(player.maxCp, player.cp + 1);
    }

    // Upkeep DoT 1: Bleed (2 dmg per stack, roll 5-6 removes 1 stack)
    if (player.statuses.bleed > 0) {
      const hpBefore = player.hp;
      const statusesBefore = { ...player.statuses };
      const dmg = player.statuses.bleed * 2;
      player.hp = Math.max(0, player.hp - dmg);
      this.state.players[1 - pIdx].stats.damageDealt += dmg;
      const roll = this.rng.nextInt(1, 6);
      const cleansed = roll >= 5;
      if (cleansed) {
        player.statuses.bleed -= 1;
        if (player.statuses.bleed <= 0) delete player.statuses.bleed;
      }
      this._pushLog(
        `${hero.name} теряет ${dmg} HP от Кровотечения (куб снятия: ${roll}${cleansed ? ' — снято!' : ''}).`,
        'debuff'
      );
      this._emit('UPKEEP_DOT', {
        actor: pIdx,
        status: 'bleed',
        damage: dmg,
        roll,
        cleansed,
        hpBefore,
        hpAfter: player.hp,
        statusesBefore,
        statusesAfter: { ...player.statuses },
      });
      if (player.hp <= 0) {
        this._finishMatch(1 - pIdx, false, 'DOT_KO');
        return;
      }
    }

    // Upkeep DoT 2: Burn (3 dmg per stack, then 1 stack burns off)
    if (player.statuses.burn > 0) {
      const hpBefore = player.hp;
      const statusesBefore = { ...player.statuses };
      const dmg = player.statuses.burn * 3;
      player.hp = Math.max(0, player.hp - dmg);
      this.state.players[1 - pIdx].stats.damageDealt += dmg;
      player.statuses.burn -= 1;
      if (player.statuses.burn <= 0) delete player.statuses.burn;
      this._pushLog(`${hero.name} теряет ${dmg} HP от Ожога.`, 'debuff');
      this._emit('UPKEEP_DOT', {
        actor: pIdx,
        status: 'burn',
        damage: dmg,
        hpBefore,
        hpAfter: player.hp,
        statusesBefore,
        statusesAfter: { ...player.statuses },
      });
      if (player.hp <= 0) {
        this._finishMatch(1 - pIdx, false, 'DOT_KO');
        return;
      }
    }

    // Upkeep DoT 3: Poison (1 dmg per stack, persistent — never decays on its own)
    if (player.statuses.poison > 0) {
      const hpBefore = player.hp;
      const statusesBefore = { ...player.statuses };
      const dmg = player.statuses.poison;
      player.hp = Math.max(0, player.hp - dmg);
      this.state.players[1 - pIdx].stats.damageDealt += dmg;
      this._pushLog(`${hero.name} теряет ${dmg} HP от Яда.`, 'debuff');
      this._emit('UPKEEP_DOT', {
        actor: pIdx,
        status: 'poison',
        damage: dmg,
        hpBefore,
        hpAfter: player.hp,
        statusesBefore,
        statusesAfter: { ...player.statuses },
      });
      if (player.hp <= 0) {
        this._finishMatch(1 - pIdx, false, 'DOT_KO');
        return;
      }
    }

    this.state.phase = PHASES.OFFENSE_ROLL;
    this._emit('TURN_STARTED', {
      activePlayer: pIdx,
      turnNumber: this.state.turnNumber,
      roundNumber: this.state.roundNumber,
    });
  }

  _handleRollDice(actor, heldInput) {
    const isFirstRoll = this.state.dice.length === 0;
    const held = isFirstRoll
      ? [false, false, false, false, false]
      : heldInput
        ? heldInput.map(Boolean)
        : this.state.held.slice();

    const nextDice = this.state.dice.length === 5 ? this.state.dice.slice() : [1, 1, 1, 1, 1];
    const rolledIndices = [];

    for (let i = 0; i < 5; i++) {
      if (isFirstRoll || !held[i]) {
        nextDice[i] = this.rng.nextInt(1, 6);
        rolledIndices.push(i);
      }
    }

    this.state.dice = nextDice;
    this.state.held = held;
    this.state.rollsLeft -= 1;

    if (this.state.rollsLeft <= 0) {
      this.state.phase = PHASES.SKILL_SELECT;
    }

    const hero = getHeroById(this.state.players[actor].heroId);
    const rollNum = 3 - this.state.rollsLeft;
    this._pushLog(`${hero.name} (бросок ${rollNum}/3): [${nextDice.join(', ')}]`, 'roll');
    this._emit('DICE_ROLLED', {
      actor,
      dice: nextDice.slice(),
      held: held.slice(),
      rolledIndices,
      rollsLeft: this.state.rollsLeft,
    });
  }

  _handlePlayCard(actor, payload) {
    const card = getCardById(payload.cardId);
    const player = this.state.players[actor];
    const hero = getHeroById(player.heroId);
    const inReaction = this.state.phase === PHASES.REACTION_WINDOW;
    const offenseHero = getHeroById(this.state.players[this.state.activePlayer].heroId);

    player.cp -= card.cost;
    if (player.cardCharges) {
      player.cardCharges[card.id] = Math.max(0, (player.cardCharges[card.id] || 0) - 1);
    }
    player.stats.cardsPlayed += 1;

    let detail = '';
    let oldVal = null;
    let newVal = null;
    let oldFaceLabel = '';
    let newFaceLabel = '';

    if (card.id === 'shift_die') {
      const idx = payload.dieIndex;
      oldVal = this.state.dice[idx];
      newVal = oldVal + payload.delta;
      this.state.dice[idx] = newVal;
      oldFaceLabel = offenseHero?.faces[oldVal - 1]?.shortLabel || '';
      newFaceLabel = offenseHero?.faces[newVal - 1]?.shortLabel || '';
      detail = `куб #${idx + 1}: ${oldVal} (${oldFaceLabel}) → ${newVal} (${newFaceLabel})`;
    } else if (card.id === 'reroll_one') {
      const idx = payload.dieIndex;
      oldVal = this.state.dice[idx];
      newVal = this.rng.nextInt(1, 6);
      this.state.dice[idx] = newVal;
      oldFaceLabel = offenseHero?.faces[oldVal - 1]?.shortLabel || '';
      newFaceLabel = offenseHero?.faces[newVal - 1]?.shortLabel || '';
      detail = `переброс куба #${idx + 1}: ${oldVal} (${oldFaceLabel}) → ${newVal} (${newFaceLabel})`;
    } else if (card.id === 'set_six') {
      const idx = payload.dieIndex;
      oldVal = this.state.dice[idx];
      newVal = 6;
      this.state.dice[idx] = 6;
      oldFaceLabel = offenseHero?.faces[oldVal - 1]?.shortLabel || '';
      newFaceLabel = offenseHero?.faces[5]?.shortLabel || '';
      detail = `куб #${idx + 1}: ${oldVal} (${oldFaceLabel}) → 6 (${newFaceLabel})`;
    } else if (card.id === 'aegis_ward') {
      this._applyStatus(player, { id: 'armor', stacks: 1 });
      detail = 'получена Броня (-50% урона)';
    }

    this._pushLog(`${hero.name} разыгрывает «${card.name}» (${card.cost} CP): ${detail}.`, 'fate');

    let outcome = card.needsDie ? 'modified' : 'buff';
    let disruptedName = null;
    let survivedName = null;

    if (inReaction) {
      this.state.reactionUsedThisTurn = true;
      if (card.needsDie && this.state.pendingSkill) {
        const attacker = this.state.activePlayer;
        const atkHero = getHeroById(this.state.players[attacker].heroId);
        const evals = evaluateSkills(atkHero, this.state.dice);
        const stillValid = evals.find(
          (e) => e.skill.id === this.state.pendingSkill.skillId && e.matched
        );
        if (stillValid) {
          outcome = 'survived';
          survivedName = stillValid.skill.name;
          this.state.pendingSkill = {
            skillId: stillValid.skill.id,
            skill: stillValid.skill,
            tierIndex: stillValid.tierIndex,
            effect: stillValid.effect,
          };
        } else {
          outcome = 'disrupted';
          disruptedName = this.state.pendingSkill.skill.name;
          this.state.pendingSkill = null;
          this.state.rollsLeft = 0;
          this.state.phase = PHASES.SKILL_SELECT;
          this._pushLog(`Умение «${disruptedName}» сорвано картой! Атакующий выбирает из оставшихся.`, 'fate');
        }
      }
    }

    this._emit('CARD_PLAYED', {
      actor,
      cardId: card.id,
      cardName: card.name,
      cost: card.cost,
      dieIndex: payload.dieIndex,
      oldVal,
      newVal,
      oldFaceLabel,
      newFaceLabel,
      diceSnapshot: this.state.dice.slice(),
      offenseHeroId: offenseHero?.id || null,
      detail,
      inReaction,
      outcome,
      disruptedName,
      survivedName,
    });

    if (inReaction) {
      if (outcome === 'disrupted') {
        this._emit('SKILL_DISRUPTED', {
          attacker: this.state.activePlayer,
          defender: actor,
          disruptedName,
        });
      } else {
        this._proceedAfterReaction();
      }
    }
  }

  _handleSelectSkill(actor, skillId) {
    const player = this.state.players[actor];
    const hero = getHeroById(player.heroId);

    if (skillId === 'breather') {
      this.state.pendingSkill = {
        skillId: 'breather',
        skill: { id: 'breather', name: 'Передышка', kind: 'utility', unblockable: false, ultimate: false },
        tierIndex: 0,
        effect: { breather: true },
      };
      this._emit('SKILL_SELECTED', { actor, skillId: 'breather', name: 'Передышка' });
      this._resolveCombat(null);
      return;
    }

    const evals = evaluateSkills(hero, this.state.dice);
    const match = evals.find((e) => e.skill.id === skillId && e.matched);
    this.state.pendingSkill = {
      skillId: match.skill.id,
      skill: match.skill,
      tierIndex: match.tierIndex,
      effect: match.effect,
    };

    this._pushLog(`${hero.name} применяет «${match.skill.name}»!`, match.skill.ultimate ? 'ultimate' : 'attack');
    this._emit('SKILL_SELECTED', {
      actor,
      skillId: match.skill.id,
      name: match.skill.name,
      ultimate: match.skill.ultimate,
      unblockable: match.skill.unblockable,
      effect: clone(match.effect),
    });

    // Open REACTION_WINDOW only if defender has a playable reaction card (charges > 0, enough CP, valid target)
    const defender = this.state.players[1 - actor];
    if (
      !this.state.reactionUsedThisTurn &&
      hasPlayableCard(defender, 'reaction', this.state.dice.length === 5, this.state.dice)
    ) {
      this.state.phase = PHASES.REACTION_WINDOW;
      this._emit('REACTION_OPENED', {
        defender: 1 - actor,
        attacker: actor,
        skillName: match.skill.name,
        seconds: this.preset.reactionSeconds,
      });
      return;
    }

    this._proceedAfterReaction();
  }

  _handlePassReaction(actor) {
    this.state.reactionUsedThisTurn = true;
    this._emit('REACTION_PASSED', { defender: actor });
    this._proceedAfterReaction();
  }

  _proceedAfterReaction() {
    const pending = this.state.pendingSkill;
    const eff = pending.effect || {};
    const atkIdx = this.state.activePlayer;
    const defIdx = 1 - atkIdx;
    const attacker = this.state.players[atkIdx];
    const defender = this.state.players[defIdx];

    // Evasive triggers BEFORE Defense Roll on incoming non-ultimate attacks:
    // roll 5-6 avoids all damage completely (skipping defense); roll 1-4 proceeds to Defense Roll
    if (
      pending.skill.kind === 'attack' &&
      (eff.damage || 0) > 0 &&
      !pending.skill.ultimate &&
      defender.statuses.evasive > 0 &&
      !pending.evasionResult
    ) {
      const statusesBefore = { ...defender.statuses };
      const evadeRoll = this.rng.nextInt(1, 6);
      const evaded = evadeRoll >= 5;
      defender.statuses.evasive -= 1;
      if (defender.statuses.evasive <= 0) delete defender.statuses.evasive;

      let incomingDamage = eff.damage || 0;
      if (attacker.statuses.enraged > 0) incomingDamage += attacker.statuses.enraged * 2;
      if (attacker.statuses.fire_mastery > 0) {
        incomingDamage += eff.consumeFireMastery
          ? attacker.statuses.fire_mastery * 2
          : attacker.statuses.fire_mastery;
      }

      pending.evasionResult = {
        roll: evadeRoll,
        evaded,
        incomingDamage,
        statusesBefore,
        statusesAfter: { ...defender.statuses },
      };

      const defHero = getHeroById(defender.heroId);
      this._pushLog(
        evaded
          ? `${defHero.name} бросает Уклонение (куб ${evadeRoll}) — полностью уклоняется от «${pending.skill.name}»!`
          : `${defHero.name} бросает Уклонение (куб ${evadeRoll}) — промах (нужно 5–6).`,
        'defense'
      );

      this._emit('EVASION_ROLLED', {
        defender: defIdx,
        attacker: atkIdx,
        skillId: pending.skillId,
        skillName: pending.skill.name,
        unblockable: Boolean(pending.skill.unblockable),
        roll: evadeRoll,
        evaded,
        incomingDamage,
        statusesBefore,
        statusesAfter: { ...defender.statuses },
      });

      if (evaded) {
        this._resolveCombat(null);
        return;
      }
    }

    if (pending.skill.kind === 'attack' && !pending.skill.unblockable) {
      this.state.phase = PHASES.DEFENSE_ROLL;
      this._emit('DEFENSE_OPENED', {
        defender: defIdx,
        attacker: atkIdx,
      });
      return;
    }
    this._resolveCombat(null);
  }

  _handleRollDefense(actor) {
    const hero = getHeroById(this.state.players[actor].heroId);
    const count = hero.defenseDice;
    const defDice = [];
    for (let i = 0; i < count; i++) {
      defDice.push(this.rng.nextInt(1, 6));
    }
    this.state.defenseDice = defDice;
    const outcome = evaluateDefense(hero, defDice);
    this._pushLog(
      `${hero.name} (защита): [${defDice.join(', ')}] → блок ${outcome.block}${outcome.counter ? `, ответка ${outcome.counter}` : ''}${outcome.cp ? `, +${outcome.cp} CP` : ''}.`,
      'defense'
    );
    this._emit('DEFENSE_ROLLED', {
      defender: actor,
      dice: defDice.slice(),
      outcome,
    });
    this._resolveCombat(outcome);
  }

  _applyStatus(player, statusSpec) {
    if (!statusSpec) return;
    const def = getStatusDef(statusSpec.id);
    if (!def) return;
    const cur = player.statuses[def.id] || 0;
    const next = def.stackable
      ? Math.min(def.maxStacks, cur + (statusSpec.stacks || 1))
      : 1;
    player.statuses[def.id] = next;
  }

  _resolveCombat(defenseOutcome) {
    const atkIdx = this.state.activePlayer;
    const defIdx = 1 - atkIdx;
    const attacker = this.state.players[atkIdx];
    const defender = this.state.players[defIdx];
    const atkHero = getHeroById(attacker.heroId);
    const defHero = getHeroById(defender.heroId);
    const pending = this.state.pendingSkill;
    const eff = pending.effect || {};

    const summary = {
      attacker: atkIdx,
      defender: defIdx,
      skillId: pending.skillId,
      skillName: pending.skill.name,
      ultimate: Boolean(pending.skill.ultimate),
      unblockable: Boolean(pending.skill.unblockable),
      rawDamage: 0,
      blocked: 0,
      armorMitigated: 0,
      evaded: false,
      evadeRoll: null,
      evadeDamageAvoided: 0,
      defenderHpBefore: defender.hp,
      defenderHpAfter: defender.hp,
      defenderStatusesBefore: { ...defender.statuses },
      defenderStatusesAfter: { ...defender.statuses },
      finalDamage: 0,
      counterDamage: 0,
      attackerHeal: 0,
      defenderHeal: 0,
      cpGained: 0,
    };

    if (eff.breather) {
      attacker.cp = Math.min(attacker.maxCp, attacker.cp + 1);
      summary.cpGained = 1;
      const before = attacker.hp;
      attacker.hp = Math.min(attacker.maxHp, attacker.hp + 1);
      summary.attackerHeal = attacker.hp - before;
      attacker.stats.healed += summary.attackerHeal;
      this._pushLog(`${atkHero.name} берёт Передышку: +1 CP и +${summary.attackerHeal} HP.`, 'utility');
    } else {
      if (pending.skill.ultimate) attacker.stats.ultimates += 1;

      let dmg = eff.damage || 0;
      if (dmg > 0) {
        if (attacker.statuses.enraged > 0) {
          dmg += attacker.statuses.enraged * 2;
          delete attacker.statuses.enraged;
        }
        if (attacker.statuses.fire_mastery > 0) {
          const fm = attacker.statuses.fire_mastery;
          if (eff.consumeFireMastery) {
            dmg += fm * 2;
            delete attacker.statuses.fire_mastery;
          } else {
            dmg += fm;
          }
        }
        summary.rawDamage = dmg;

        const evRes = pending.evasionResult || null;
        if (evRes) {
          summary.evadeRoll = evRes.roll;
          if (evRes.evaded) {
            summary.evaded = true;
            summary.evadeDamageAvoided = dmg;
            defender.stats.damageBlocked += dmg;
            dmg = 0;
          }
        }

        if (dmg > 0 && defenseOutcome && !pending.skill.unblockable) {
          const blocked = Math.min(dmg, defenseOutcome.block);
          dmg -= blocked;
          summary.blocked = blocked;
          defender.stats.damageBlocked += blocked;
        }

        // Armor halves damage UNLESS the skill explicitly ignores armor (Ultimate!)
        if (dmg > 0 && defender.statuses.armor > 0 && !eff.ignoreArmor) {
          const afterArmor = Math.floor(dmg / 2);
          summary.armorMitigated = dmg - afterArmor;
          defender.stats.damageBlocked += summary.armorMitigated;
          dmg = afterArmor;
          delete defender.statuses.armor;
        }

        summary.finalDamage = dmg;
        defender.hp = Math.max(0, defender.hp - dmg);
        attacker.stats.damageDealt += dmg;
      }

      if (defenseOutcome) {
        if (defenseOutcome.counter > 0) {
          summary.counterDamage = defenseOutcome.counter;
          attacker.hp = Math.max(0, attacker.hp - defenseOutcome.counter);
          defender.stats.damageDealt += defenseOutcome.counter;
        }
        if (defenseOutcome.heal > 0 && defender.hp > 0) {
          const before = defender.hp;
          defender.hp = Math.min(defender.maxHp, defender.hp + defenseOutcome.heal);
          summary.defenderHeal = defender.hp - before;
          defender.stats.healed += summary.defenderHeal;
        }
        if (defenseOutcome.cp > 0 && defender.hp > 0) {
          defender.cp = Math.min(defender.maxCp, defender.cp + defenseOutcome.cp);
        }
        if (Array.isArray(defenseOutcome.selfStatuses) && defender.hp > 0) {
          for (const st of defenseOutcome.selfStatuses) {
            this._applyStatus(defender, st);
          }
        }
      }

      if (eff.heal > 0 && attacker.hp > 0) {
        const before = attacker.hp;
        attacker.hp = Math.min(attacker.maxHp, attacker.hp + eff.heal);
        summary.attackerHeal = attacker.hp - before;
        attacker.stats.healed += summary.attackerHeal;
      }
      if (eff.gainCp > 0 && attacker.hp > 0) {
        attacker.cp = Math.min(attacker.maxCp, attacker.cp + eff.gainCp);
        summary.cpGained = eff.gainCp;
      }
      if (eff.selfStatus && attacker.hp > 0) {
        this._applyStatus(attacker, eff.selfStatus);
      }
      if (eff.targetStatus && defender.hp > 0) {
        this._applyStatus(defender, eff.targetStatus);
      }
      summary.defenderHpAfter = defender.hp;
      summary.defenderStatusesAfter = { ...defender.statuses };

      const parts = [];
      if (summary.evaded) parts.push(`${defHero.name} УКЛОНЕНИЕ (куб ${summary.evadeRoll})`);
      else {
        if (summary.evadeRoll != null) parts.push(`Укл. × (куб ${summary.evadeRoll})`);
        if (summary.finalDamage > 0) parts.push(`${defHero.name} -${summary.finalDamage} HP`);
      }
      if (summary.armorMitigated > 0) parts.push(`Броня -${summary.armorMitigated}`);
      if (summary.counterDamage > 0) parts.push(`ответка -${summary.counterDamage} HP`);
      if (summary.attackerHeal > 0) parts.push(`${atkHero.name} +${summary.attackerHeal} HP`);
      if (summary.cpGained > 0) parts.push(`+${summary.cpGained} CP`);
      if (parts.length > 0) {
        this._pushLog(`Итог «${pending.skill.name}»: ${parts.join(' · ')}.`, summary.ultimate ? 'ultimate' : 'resolve');
      }
    }

    this.state.lastCombat = summary;
    this._emit('COMBAT_RESOLVED', summary);

    const p0Dead = this.state.players[0].hp <= 0;
    const p1Dead = this.state.players[1].hp <= 0;
    if (p0Dead && p1Dead) {
      this._finishMatch(null, true, 'DOUBLE_KO');
      return;
    }
    if (p0Dead) {
      this._finishMatch(1, false, 'KO');
      return;
    }
    if (p1Dead) {
      this._finishMatch(0, false, 'KO');
      return;
    }

    this.state.activePlayer = defIdx;
    this.state.turnNumber += 1;
    this._beginTurn();
  }

  _handleTimeoutAuto(actor) {
    if (this.state.phase === PHASES.HERO_PICK) {
      this._handleSelectHero(actor, actor === 0 ? 'berserker' : 'paladin');
      return;
    }
    if (this.state.phase === PHASES.REACTION_WINDOW) {
      this._handlePassReaction(actor);
      return;
    }
    if (this.state.phase === PHASES.DEFENSE_ROLL) {
      this._handleRollDefense(actor);
      return;
    }
    if (this.state.phase === PHASES.OFFENSE_ROLL || this.state.phase === PHASES.SKILL_SELECT) {
      if (this.state.dice.length < 5) {
        this._handleRollDice(actor, [false, false, false, false, false]);
      }
      const hero = getHeroById(this.state.players[actor].heroId);
      const matched = evaluateSkills(hero, this.state.dice)
        .filter((e) => e.matched)
        .sort((a, b) => b.score - a.score);
      if (matched.length > 0) {
        this._handleSelectSkill(actor, matched[0].skill.id);
      } else {
        this._handleSelectSkill(actor, 'breather');
      }
    }
  }

  _finishMatch(winner, draw, reason) {
    this.state.phase = PHASES.MATCH_END;
    this.state.winner = winner;
    this.state.draw = draw;
    this.state.endReason = reason;
    this._emit('MATCH_ENDED', { winner, draw, reason });
  }
}
