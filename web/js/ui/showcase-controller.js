/**
 * Visual Showcase & Start-of-Turn DoT Playback Controller.
 * Extracted from DiceThroneApp to isolate card, defense, evasion die showcases,
 * stepped upkeep DoT queues, and combat breakdown formatting.
 */

export class ShowcaseController {
  constructor(deps) {
    this.deps = deps;

    this.cardShowcase = null;
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this._pendingDefenseShowcase = null;
    this._pendingEvasionShowcase = null;
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.showcaseUntil = 0;
    this._restartTimerAfterShowcases = false;

    this.dotQueue = [];
    this.dotTimer = null;
    this.dotPlaybackActive = false;
    this.visualStateOverride = null;
    this.activeDotBanner = null;
    this._restartTimerAfterDots = false;
    this._hotseatTurnToastAfterDots = null;
    this._pendingMatchEndState = null;
  }

  clearDotPlayback() {
    clearTimeout(this.dotTimer);
    this.dotTimer = null;
    this.dotQueue = [];
    this.dotPlaybackActive = false;
    this.visualStateOverride = null;
    this.activeDotBanner = null;
    this._restartTimerAfterDots = false;
    this._hotseatTurnToastAfterDots = null;
    this._pendingMatchEndState = null;
  }

  clearShowcases() {
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.cardShowcase = null;
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this._pendingDefenseShowcase = null;
    this._pendingEvasionShowcase = null;
    this.showcaseUntil = 0;
    this._restartTimerAfterShowcases = false;
    if (!this.dotPlaybackActive) {
      this.visualStateOverride = null;
    }
  }

  clearAll() {
    this.clearShowcases();
    this.clearDotPlayback();
  }

  isEvasionBlockingTurn() {
    return Boolean(this.evasionShowcase || this._pendingEvasionShowcase);
  }

  isBlockingTurn() {
    return this.dotPlaybackActive || this.isEvasionBlockingTurn();
  }

  hasCardOrDefenseShowcase() {
    return Boolean(this.cardShowcase || this.defenseShowcase);
  }

  getAiWaitMs() {
    return this.showcaseUntil > Date.now() ? this.showcaseUntil - Date.now() + 260 : 0;
  }

  getRenderProps() {
    return {
      cardShowcase: this.cardShowcase,
      defenseShowcase: this.defenseShowcase,
      evasionShowcase: this.evasionShowcase,
      visualStateOverride: this.visualStateOverride,
      activeDotBanner: this.activeDotBanner,
      dotPlaybackActive: this.dotPlaybackActive,
      evasionBlocking: this.isEvasionBlockingTurn(),
    };
  }

  enqueueUpkeepDot(payload) {
    if (!this.dotPlaybackActive) {
      this.dotPlaybackActive = true;
      this.deps.onStopClock();
      this.deps.onClearAiTimer();
      this.dotQueue.push(payload);
      if (this.isEvasionBlockingTurn()) {
        // Wait until the visible Evasion die finishes before ticking start-of-turn DoTs
        return;
      }
      this.visualStateOverride = {
        actor: payload.actor,
        hp: payload.hpBefore,
        statuses: payload.statusesBefore ? { ...payload.statusesBefore } : null,
      };
      this.activeDotBanner = null;
      // Distinct pause after strike before start-of-turn DoT (Poison / Burn / Bleed) ticks
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 1150);
    } else {
      this.dotQueue.push(payload);
    }
  }

  _playNextDotTick() {
    const engine = this.deps.getEngine();
    if (!engine || !this.dotPlaybackActive) {
      this.clearDotPlayback();
      return;
    }
    const dot = this.dotQueue.shift();
    if (!dot) {
      this._finishDotPlayback();
      return;
    }

    const state = engine.getState();
    const persp = this.deps.getPerspective(state);
    const targetX = dot.actor === persp ? 0.25 : 0.75;
    const color =
      dot.status === 'burn'
        ? '#f97316'
        : dot.status === 'poison'
          ? '#4ade80'
          : '#e03e4b';
    const label =
      dot.status === 'burn'
        ? `-${dot.damage} ОЖОГ`
        : dot.status === 'poison'
          ? `-${dot.damage} ЯД`
          : `-${dot.damage} КРОВ.`;
    const banner =
      dot.status === 'burn'
        ? `НАЧАЛО ХОДА • ОЖОГ -${dot.damage} HP`
        : dot.status === 'poison'
          ? `НАЧАЛО ХОДА • ЯД -${dot.damage} HP`
          : `НАЧАЛО ХОДА • КРОВОТЕЧЕНИЕ -${dot.damage} HP`;

    this.visualStateOverride = {
      actor: dot.actor,
      hp: dot.hpAfter,
      statuses: dot.statusesAfter ? { ...dot.statusesAfter } : null,
    };
    this.activeDotBanner = banner;
    this.deps.onRenderArena();

    this.deps.fx.burst(targetX, 0.14, color, 22);
    this.deps.fx.floatText(targetX, 0.16, label, color, false);
    this.deps.sfx.playDot(dot.status);
    if (dot.damage > 0) {
      const targetHeroId = engine.peekState()?.players?.[dot.actor]?.heroId;
      if (targetHeroId) {
        this.deps.sfx.playHurt(targetHeroId, dot.hpAfter <= 0 ? 'ko' : 'light', 120);
      }
    }
    this.deps.tg.haptic('light');

    if (this.dotQueue.length > 0) {
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 750);
    } else {
      this.dotTimer = setTimeout(() => this._finishDotPlayback(), 600);
    }
  }

  _finishDotPlayback() {
    const pendingEnd = this._pendingMatchEndState;
    const restartTimer = this._restartTimerAfterDots;
    const hotseatToast = this._hotseatTurnToastAfterDots;
    this.clearDotPlayback();

    if (pendingEnd) {
      this.deps.onHandleMatchEnd(pendingEnd);
      this.deps.onRenderArena();
      return;
    }
    if (restartTimer) {
      this.deps.onRestartPhaseTimer();
    }
    if (hotseatToast) {
      this.deps.onShowToast(hotseatToast);
    }
    this.deps.onRenderArena();
    this.deps.onScheduleAi();
  }

  dismissShowcases() {
    if (!this.cardShowcase && !this.defenseShowcase && !this.evasionShowcase) return;
    if (this.cardShowcase && this._pendingDefenseShowcase) {
      clearTimeout(this.showcaseTimer);
      this.cardShowcase = null;
      const nextDef = this._pendingDefenseShowcase;
      this._pendingDefenseShowcase = null;
      this.activateDefenseShowcase(nextDef, this._pendingEvasionShowcase ? 1850 : 2800);
      this.deps.onRenderArena();
      return;
    }
    if (this.cardShowcase && this._pendingEvasionShowcase) {
      clearTimeout(this.showcaseTimer);
      this.cardShowcase = null;
      const nextEv = this._pendingEvasionShowcase;
      this._pendingEvasionShowcase = null;
      this.activateEvasionShowcase(nextEv);
      return;
    }
    if (this.defenseShowcase && this._pendingEvasionShowcase) {
      clearTimeout(this.showcaseTimer);
      this.defenseShowcase = null;
      const nextEv = this._pendingEvasionShowcase;
      this._pendingEvasionShowcase = null;
      this.activateEvasionShowcase(nextEv);
      return;
    }
    if (this.evasionShowcase) {
      this._finishEvasionShowcase();
      return;
    }
    this.clearShowcases();
    this.deps.onRenderArena();
    this.deps.onScheduleAi();
  }

  activateCardShowcase(data, durationMs) {
    clearTimeout(this.showcaseTimer);
    this.defenseShowcase = null;
    this.evasionShowcase = null;
    this.cardShowcase = data;
    this.showcaseUntil = Date.now() + durationMs;
    this.showcaseTimer = setTimeout(() => {
      this.cardShowcase = null;
      if (this._pendingDefenseShowcase) {
        const nextDef = this._pendingDefenseShowcase;
        this._pendingDefenseShowcase = null;
        this.activateDefenseShowcase(nextDef, this._pendingEvasionShowcase ? 1850 : 2800);
      } else if (this._pendingEvasionShowcase) {
        const nextEv = this._pendingEvasionShowcase;
        this._pendingEvasionShowcase = null;
        this.activateEvasionShowcase(nextEv);
        return;
      } else {
        this.showcaseUntil = 0;
      }
      this.deps.onRenderArena();
      this.deps.onScheduleAi();
    }, durationMs);
  }

  activateDefenseShowcase(data, durationMs = 2800) {
    clearTimeout(this.showcaseTimer);
    this.defenseShowcase = data;
    this.showcaseUntil = Date.now() + durationMs;
    const indices = data.dice.map((_, i) => i);
    this.deps.renderer.markDiceRolled(indices);
    this.showcaseTimer = setTimeout(() => {
      this.defenseShowcase = null;
      if (this._pendingEvasionShowcase) {
        const nextEv = this._pendingEvasionShowcase;
        this._pendingEvasionShowcase = null;
        this.activateEvasionShowcase(nextEv);
        return;
      }
      this.showcaseUntil = 0;
      this.deps.onRenderArena();
      this.deps.onScheduleAi();
    }, durationMs);
  }

  activateEvasionShowcase(evData) {
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.cardShowcase = null;
    this.defenseShowcase = null;
    const durationMs = evData.goesToDefense ? 2150 : 2500;
    this.evasionShowcase = { ...evData, revealed: false };
    this.showcaseUntil = Date.now() + durationMs;
    this.deps.renderer.markDiceRolled([0]);
    this.deps.sfx.playDiceRoll(1);
    this.deps.tg.haptic('medium');
    this.deps.onRenderArena();

    this.evasionRevealTimer = setTimeout(() => {
      this._revealEvasionOutcome();
    }, 720);

    this.showcaseTimer = setTimeout(() => {
      this._finishEvasionShowcase();
    }, durationMs);
  }

  _revealEvasionOutcome() {
    if (!this.evasionShowcase || this.evasionShowcase.revealed) return;
    clearTimeout(this.evasionRevealTimer);
    this.evasionRevealTimer = null;
    this.evasionShowcase.revealed = true;

    if (this.dotPlaybackActive && this.dotQueue.length > 0) {
      const firstDot = this.dotQueue[0];
      this.visualStateOverride = {
        actor: firstDot.actor,
        hp: firstDot.hpBefore,
        statuses: firstDot.statusesBefore ? { ...firstDot.statusesBefore } : null,
      };
    } else {
      this.visualStateOverride = null;
    }

    const engine = this.deps.getEngine();
    if (engine && this.evasionShowcase.combatPayload) {
      this.deps.onPlayCombatImpact(this.evasionShowcase.combatPayload, engine.getState());
    } else if (engine && this.evasionShowcase.goesToDefense) {
      const state = engine.getState();
      const persp = this.deps.getPerspective(state);
      const defX = this.evasionShowcase.defender === persp ? 0.25 : 0.75;
      this.deps.fx.floatText(defX, 0.18, `УКЛ. × (${this.evasionShowcase.roll})`, '#c4b5fd', false);
      this.deps.sfx.playClick();
    }

    if (this._pendingMatchEndState && !this.dotPlaybackActive) {
      const endState = this._pendingMatchEndState;
      this._pendingMatchEndState = null;
      this.deps.onHandleMatchEnd(endState);
    }

    this.deps.onRenderArena();
  }

  _finishEvasionShowcase() {
    if (this.evasionShowcase && !this.evasionShowcase.revealed) {
      this._revealEvasionOutcome();
    }
    clearTimeout(this.showcaseTimer);
    clearTimeout(this.evasionRevealTimer);
    this.showcaseTimer = null;
    this.evasionRevealTimer = null;
    this.evasionShowcase = null;
    this.showcaseUntil = 0;

    if (this.dotPlaybackActive && this.dotQueue.length > 0 && !this.dotTimer) {
      this.dotTimer = setTimeout(() => this._playNextDotTick(), 550);
      this.deps.onRenderArena();
      return;
    }

    const restartTimer = this._restartTimerAfterShowcases;
    const hotseatToast = this._hotseatTurnToastAfterDots;
    this._restartTimerAfterShowcases = false;
    if (!this.dotPlaybackActive) {
      this._hotseatTurnToastAfterDots = null;
      this.visualStateOverride = null;
    }

    if (restartTimer && !this.dotPlaybackActive) {
      this.deps.onRestartPhaseTimer();
    }
    if (hotseatToast && !this.dotPlaybackActive) {
      this.deps.onShowToast(hotseatToast);
    }
    this.deps.onRenderArena();
    this.deps.onScheduleAi();
  }

  scheduleEvasion(evData, defender, hp, statusesBefore) {
    this.visualStateOverride = {
      actor: defender,
      hp,
      statuses: statusesBefore ? { ...statusesBefore } : null,
    };
    this.deps.onStopClock();
    this.deps.onClearAiTimer();

    if (this.cardShowcase) {
      this._pendingEvasionShowcase = evData;
    } else {
      this.activateEvasionShowcase(evData);
    }
  }

  queueDefenseShowcase(data) {
    this._pendingDefenseShowcase = data;
  }

  attachCombatResolved(payload, state, breakdown) {
    const activeEv = this.evasionShowcase || this._pendingEvasionShowcase;
    if (activeEv && !activeEv.goesToDefense) {
      activeEv.combatPayload = payload;
      activeEv.finalDamage = payload.finalDamage;
      activeEv.damageAvoided = payload.evadeDamageAvoided || payload.rawDamage;
      if (this.visualStateOverride && this.visualStateOverride.actor === payload.defender) {
        this.visualStateOverride.hp = payload.defenderHpBefore;
      }
      return true;
    }

    if (this._pendingDefenseShowcase) {
      this._pendingDefenseShowcase.summaryText = breakdown;
      if (!this.cardShowcase) {
        const defData = this._pendingDefenseShowcase;
        this._pendingDefenseShowcase = null;
        this.activateDefenseShowcase(defData, 2800);
      }
    }
    this.deps.onPlayCombatImpact(payload, state);
    return false;
  }

  deferTurnStart(isHotseat, activePlayerName) {
    if (this.dotPlaybackActive) {
      this._restartTimerAfterDots = true;
      if (isHotseat) {
        this._hotseatTurnToastAfterDots = `Ход: ${activePlayerName}`;
      }
      return true;
    }
    if (this.isEvasionBlockingTurn()) {
      this._restartTimerAfterShowcases = true;
      if (isHotseat) {
        this._hotseatTurnToastAfterDots = `Ход: ${activePlayerName}`;
      }
      return true;
    }
    return false;
  }

  deferDefenseOpen() {
    if (this.isEvasionBlockingTurn()) {
      this._restartTimerAfterShowcases = true;
      return true;
    }
    return false;
  }

  deferMatchEnd(state) {
    if (this.dotPlaybackActive || this.isEvasionBlockingTurn()) {
      this._pendingMatchEndState = state;
      return true;
    }
    return false;
  }

  formatCombatBreakdown(combat) {
    if (!combat) return '';
    if (combat.skillId === 'breather') {
      return `Передышка: +${combat.cpGained} CP${combat.attackerHeal ? `, +${combat.attackerHeal} HP` : ''}`;
    }
    const parts = [];
    if (combat.rawDamage > 0) {
      let math = `Атака ${combat.rawDamage}`;
      if (combat.evaded) {
        math += ` → УКЛОНЕНИЕ (куб ${combat.evadeRoll})`;
      } else {
        if (combat.evadeRoll != null) {
          math += ` (Укл. × ${combat.evadeRoll})`;
        }
        if (combat.unblockable) {
          math += ' (неблок.)';
        } else if (combat.blocked > 0) {
          math += ` − ${combat.blocked} блок`;
        } else {
          math += ' − 0 блок';
        }
        if (combat.armorMitigated > 0) {
          math += ` − ${combat.armorMitigated} Броня`;
        }
        math += ` = ${combat.finalDamage} ур.`;
      }
      parts.push(math);
    }
    if (combat.counterDamage > 0) parts.push(`Ответка -${combat.counterDamage}`);
    if (combat.defenderHeal > 0) parts.push(`Защ. +${combat.defenderHeal} HP`);
    if (combat.attackerHeal > 0) parts.push(`Хил +${combat.attackerHeal} HP`);
    if (combat.cpGained > 0) parts.push(`+${combat.cpGained} CP`);
    return parts.join(' · ') || 'Эффект применён';
  }
}
