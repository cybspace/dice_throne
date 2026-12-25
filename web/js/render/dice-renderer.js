/**
 * Real 3D Spinning 6-Face Bone Dice & Tavern Dice Stage Renderer.
 * Extracted from SceneRenderer to isolate persistent 3D cube DOM nodes,
 * spin accumulation, card targeting, and stage overlay updates.
 */

import { getStatusDef } from '../data/statuses.js';
import { getCardById } from '../data/cards.js';
import { PHASES } from '../engine/actions.js';
import { svgIcon } from '../assets/asset-store.js';

// Expressive 3D isometric angles so every bone die shows crisp 3D depth & bevels on the oak table
const FACE_ANGLES = {
  1: { x: -18, y: 18 },
  2: { x: -18, y: -72 },
  3: { x: -18, y: -162 },
  4: { x: -18, y: 108 },
  5: { x: -108, y: 18 },
  6: { x: 72, y: 18 },
};

export class DiceRenderer {
  constructor(els, callbacks) {
    this.els = els;
    this.cb = callbacks;

    this.localHeld = [false, false, false, false, false];
    this.remotePreviewHeld = [false, false, false, false, false];
    this.activeCardId = null;
    this.activeCardDieIndex = null;
    this._lastDiceValues = [];

    this.diceDomHeroId = null;
    this.diceDomCount = 0;
    this.spinCycles = [0, 0, 0, 0, 0];
    this.pendingBounceIndices = [];
    this._showcaseActiveNow = false;
    this._canToggleHoldNow = false;
    this._canPickCardDieNow = false;

    this._bindEvents();
  }

  _bindEvents() {
    this.els.btnCardCancel?.addEventListener('click', () => {
      this.cancelCardTargeting();
      this.cb.onRequestRender();
    });

    this.els.btnCardMinus?.addEventListener('click', () => {
      if (this.activeCardId && this.activeCardDieIndex !== null) {
        const cid = this.activeCardId;
        const idx = this.activeCardDieIndex;
        this.cancelCardTargeting();
        this.cb.onPlayCard(cid, idx, -1);
      }
    });

    this.els.btnCardPlus?.addEventListener('click', () => {
      if (this.activeCardId && this.activeCardDieIndex !== null) {
        const cid = this.activeCardId;
        const idx = this.activeCardDieIndex;
        this.cancelCardTargeting();
        this.cb.onPlayCard(cid, idx, 1);
      }
    });

    this.els.btnCardConfirm?.addEventListener('click', () => {
      if (this.activeCardId && this.activeCardDieIndex !== null) {
        const cid = this.activeCardId;
        const idx = this.activeCardDieIndex;
        this.cancelCardTargeting();
        this.cb.onPlayCard(cid, idx, undefined);
      }
    });
  }

  resetTurnSelection() {
    this.localHeld = [false, false, false, false, false];
    this.remotePreviewHeld = [false, false, false, false, false];
    this.cancelCardTargeting();
  }

  startCardTargeting(cardId) {
    this.activeCardId = cardId;
    this.activeCardDieIndex = null;
  }

  cancelCardTargeting() {
    this.activeCardId = null;
    this.activeCardDieIndex = null;
  }

  /** Advance 3D spin counters for rolled dice so CSS transitions smoothly tumble them in 3D! */
  markDiceRolled(indices) {
    const list = indices && indices.length ? indices : [0, 1, 2, 3, 4];
    for (const idx of list) {
      this.spinCycles[idx] = (this.spinCycles[idx] || 0) + 1;
    }
    this.pendingBounceIndices = list.slice();
  }

  setRemotePreviewHeld(held) {
    if (Array.isArray(held) && held.length === 5) {
      this.remotePreviewHeld = held.map(Boolean);
    }
  }

  /** Lightweight tick update for the pre-match briefing pause timer (M:SS). */
  updateBriefingPauseTimer(remainingSec) {
    if (!this.els.briefingPauseTimer) return;
    const s = Math.max(0, remainingSec | 0);
    const m = Math.floor(s / 60);
    const r = String(s % 60).padStart(2, '0');
    this.els.briefingPauseTimer.textContent = `${m}:${r}`;
  }

  /** Build or reuse persistent 3D 6-face bone dice DOM nodes so CSS 3D spins animate fluidly! */
  _ensureDice3dNodes(hero, count) {
    if (this.diceDomHeroId === hero.id && this.diceDomCount === count) {
      return false;
    }
    this.diceDomHeroId = hero.id;
    this.diceDomCount = count;

    const facesMarkup = hero.faces
      .map(
        (f) => `
        <div class="die3d-face f${f.value}">
          <span class="die3d-pip">${f.value}</span>
          <span class="die3d-sym">${svgIcon(f.icon)}</span>
        </div>
      `
      )
      .join('');

    const html = [];
    for (let i = 0; i < count; i++) {
      html.push(`
        <button type="button" class="die3d-btn" data-die-idx="${i}" aria-label="Куб ${i + 1}">
          <span class="die3d-shadow" aria-hidden="true"></span>
          <div class="die3d-mover">
            <div class="die3d-cube">${facesMarkup}</div>
          </div>
          <span class="die3d-chain" aria-hidden="true">${svgIcon('ui-chain-lock')}</span>
          <span class="die3d-badge" aria-hidden="true"></span>
        </button>
      `);
    }
    this.els.diceRow.innerHTML = html.join('');

    this.els.diceRow.querySelectorAll('.die3d-btn').forEach((btn) => {
      const idx = Number(btn.dataset.dieIdx);
      btn.addEventListener('click', () => {
        if (this._showcaseActiveNow) {
          this.cb.onDismissShowcase?.();
          return;
        }
        if (this._canPickCardDieNow) {
          const card = getCardById(this.activeCardId);
          const val = this._lastDiceValues[idx];
          if (card && card.id === 'reroll_one') {
            const cid = this.activeCardId;
            this.cancelCardTargeting();
            this.cb.onPlayCard(cid, idx, undefined);
            return;
          }
          if (card && card.id === 'set_six') {
            if (val === 6) {
              this.cb.onInvalidCardTarget?.('Этот куб уже на грани 6 — выберите другой');
              return;
            }
            const cid = this.activeCardId;
            this.cancelCardTargeting();
            this.cb.onPlayCard(cid, idx, undefined);
            return;
          }
          if (card && card.id === 'shift_die' && (val === 1 || val === 6)) {
            const cid = this.activeCardId;
            const delta = val === 1 ? 1 : -1;
            this.cancelCardTargeting();
            this.cb.onPlayCard(cid, idx, delta);
            return;
          }
          this.activeCardDieIndex = idx;
          this.cb.onRequestRender();
        } else if (this._canToggleHoldNow) {
          this.localHeld[idx] = !this.localHeld[idx];
          this.cb.onToggleHold(this.localHeld.slice(), this.localHeld[idx]);
        }
      });
    });
    return true;
  }

  _describeDefenseDie(hero, val) {
    const face = hero.faces[val - 1];
    if (!face) return { text: '—', cls: 'badge-miss' };
    const rule = hero.defenseRules?.[face.symbol] || {};
    const parts = [];
    if (rule.block) parts.push(`${rule.block} бл.`);
    if (rule.counter) parts.push(`${rule.counter} отв.`);
    if (rule.heal) parts.push(`+${rule.heal} HP`);
    if (rule.cp) parts.push(`+${rule.cp} CP`);
    if (rule.selfStatus) {
      const def = getStatusDef(rule.selfStatus.id);
      if (def) parts.push(`+${def.short}`);
    }
    if (!parts.length) return { text: '—', cls: 'badge-miss' };
    const cls = rule.block ? 'badge-block' : rule.counter ? 'badge-counter' : 'badge-block';
    return { text: parts.join(' '), cls };
  }

  renderStage(
    state,
    {
      selfIdx,
      names,
      canAct,
      isSpectator,
      activeHero,
      defenderHero,
      timerSample,
      briefingPause,
      cardShowcase,
      defenseShowcase,
      evasionShowcase,
      activeDotBanner,
    }
  ) {
    const rollNum = 3 - state.rollsLeft;
    const isMyTurn = state.activePlayer === selfIdx && !isSpectator;
    const ownerPrefix = isMyTurn ? 'ВАШ ХОД' : `ХОД: ${names[state.activePlayer].toUpperCase()}`;

    const isBriefingPaused = Boolean(briefingPause && briefingPause.active);
    if (this.els.briefingPauseBanner) {
      this.els.briefingPauseBanner.classList.toggle('visible', isBriefingPaused);
      if (isBriefingPaused) {
        if (this.els.briefingPauseTitle) {
          this.els.briefingPauseTitle.textContent = briefingPause.isSpectator
            ? 'ПАУЗА · ПОДГОТОВКА ИГРОКОВ'
            : 'ПАУЗА · ОЖИДАНИЕ СОПЕРНИКА';
        }
        if (this.els.briefingPauseSub) {
          this.els.briefingPauseSub.textContent = briefingPause.isSpectator
            ? 'Дуэлянты изучают правила — первый ход начнётся после готовности обоих.'
            : 'Соперник изучает правила — таймер хода на паузе. Пока можно посмотреть скиллы и Книгу.';
        }
        this.updateBriefingPauseTimer(briefingPause.remainingSec);
      }
    }

    const showCard = Boolean(cardShowcase);
    const showEvasion = !showCard && Boolean(evasionShowcase);
    const showDefenseResult = !showCard && !showEvasion && Boolean(defenseShowcase);
    this._showcaseActiveNow = showCard || showEvasion || showDefenseResult;

    const activeCard = this.activeCardId ? getCardById(this.activeCardId) : null;
    const isQuietCard = Boolean(
      activeCard &&
        (activeCard.id === 'reroll_one' ||
          activeCard.id === 'shift_die' ||
          activeCard.id === 'set_six')
    );

    if (isBriefingPaused) {
      this.els.stageTitle.textContent = briefingPause.isSpectator
        ? 'ПАУЗА • ПОДГОТОВКА ИГРОКОВ'
        : 'ПАУЗА • ОЖИДАНИЕ СОПЕРНИКА';
    } else if (showCard) {
      this.els.stageTitle.textContent = `КАРТА CP • ${cardShowcase.cardName.toUpperCase()}`;
    } else if (showEvasion) {
      if (!evasionShowcase.revealed) {
        this.els.stageTitle.textContent = 'УКЛОНЕНИЕ • БРОСОК КУБА (НУЖНО 5–6)';
      } else if (evasionShowcase.evaded) {
        this.els.stageTitle.textContent = `УКЛОНЕНИЕ УСПЕШНО • КУБ ${evasionShowcase.roll}`;
      } else {
        this.els.stageTitle.textContent = `УКЛОНЕНИЕ ПРОМАХ • КУБ ${evasionShowcase.roll}`;
      }
    } else if (activeDotBanner) {
      this.els.stageTitle.textContent = activeDotBanner;
    } else if (showDefenseResult) {
      this.els.stageTitle.textContent = `ЗАЩИТА: ${defenseShowcase.hero.name.toUpperCase()} • РЕЗУЛЬТАТ`;
    } else if (activeCard && !isQuietCard) {
      this.els.stageTitle.textContent = `КАРТА «${activeCard.name.toUpperCase()}» • ВЫБЕРИТЕ КУБ`;
    } else if (state.phase === PHASES.OFFENSE_ROLL) {
      this.els.stageTitle.textContent = `${ownerPrefix} • БРОСОК (${rollNum}/3)`;
    } else if (state.phase === PHASES.SKILL_SELECT) {
      this.els.stageTitle.textContent = state.reactionUsedThisTurn
        ? `${ownerPrefix} • КУБЫ ЗАФИКСИРОВАНЫ`
        : `${ownerPrefix} • ВЫБОР УМЕНИЯ`;
    } else if (state.phase === PHASES.REACTION_WINDOW) {
      this.els.stageTitle.textContent = 'ОКНО РЕАКЦИИ • КАРТЫ CP';
    } else if (state.phase === PHASES.DEFENSE_ROLL) {
      this.els.stageTitle.textContent = `ЗАЩИТА: ${defenderHero.name.toUpperCase()} (${defenderHero.defenseDice} КУБ.)`;
    } else {
      this.els.stageTitle.textContent = 'ДУЭЛЬ ЗАВЕРШЕНА';
    }

    // Reaction bar replaces #stage-title at the very top of the board so top-row dice digits stay 100% visible
    const inReaction =
      state.phase === PHASES.REACTION_WINDOW && !showCard && !showEvasion && !showDefenseResult;
    this.els.reactionBar.classList.toggle('visible', inReaction);
    this.els.stageTitle.classList.toggle('hidden', inReaction);
    if (inReaction) {
      const defenderIsSelf = 1 - state.activePlayer === selfIdx;
      const skillName = state.pendingSkill ? state.pendingSkill.skill.name : 'Атака';
      this.els.reactionText.textContent =
        defenderIsSelf && canAct
          ? `«${skillName}» — сыграть карту CP?`
          : 'Соперник думает над реакцией...';
      const sec = timerSample && timerSample.active ? timerSample.remainingSec : 0;
      const pct = timerSample && timerSample.active ? Math.round(timerSample.ratio * 100) : 0;
      this.els.reactionTimerText.textContent = `${sec}с`;
      this.els.reactionFill.style.width = `${pct}%`;
    }

    // 3D Dice update (supports normal offense, defense roll, card showcase, and defense result showcase)
    const isDefensePhase = state.phase === PHASES.DEFENSE_ROLL;
    let displayHero = isDefensePhase ? defenderHero : activeHero;
    let dieCount = isDefensePhase ? defenderHero.defenseDice : 5;
    let displayDice = state.dice;
    let hasRolled = !isDefensePhase && state.dice.length === 5;

    if (showCard) {
      displayHero = cardShowcase.hero || activeHero;
      dieCount = 5;
      displayDice = cardShowcase.dice;
      hasRolled = true;
    } else if (showEvasion) {
      displayHero = evasionShowcase.hero || defenderHero;
      dieCount = 1;
      displayDice = [evasionShowcase.roll];
      hasRolled = true;
    } else if (showDefenseResult) {
      displayHero = defenseShowcase.hero;
      dieCount = defenseShowcase.dice.length;
      displayDice = defenseShowcase.dice;
      hasRolled = true;
    }

    this._canToggleHoldNow =
      !this._showcaseActiveNow &&
      !isDefensePhase &&
      canAct &&
      state.activePlayer === selfIdx &&
      state.phase === PHASES.OFFENSE_ROLL &&
      state.dice.length === 5 &&
      state.rollsLeft > 0 &&
      !this.activeCardId;

    this._canPickCardDieNow =
      !this._showcaseActiveNow &&
      !isDefensePhase &&
      Boolean(this.activeCardId) &&
      canAct &&
      state.dice.length === 5;
    this._lastDiceValues = hasRolled ? displayDice.slice() : [];

    const showPicker = Boolean(
      activeCard &&
        this._canPickCardDieNow &&
        (!isQuietCard || this.activeCardDieIndex !== null)
    );

    const diceNodesRecreated = this._ensureDice3dNodes(displayHero, dieCount);
    this.els.diceRow.classList.toggle('defense-row', dieCount <= 4);

    const heldArr =
      state.activePlayer === selfIdx && canAct
        ? this.localHeld
        : this.remotePreviewHeld;

    const btns = this.els.diceRow.querySelectorAll('.die3d-btn');
    btns.forEach((btn, idx) => {
      const val = hasRolled ? displayDice[idx] : ((idx % 6) + 1);
      const isHeld =
        !this._showcaseActiveNow &&
        hasRolled &&
        Boolean(heldArr[idx]) &&
        state.phase === PHASES.OFFENSE_ROLL;
      const isCardTarget = this._canPickCardDieNow && this.activeCardDieIndex === idx;
      const isCardPickable = showPicker && this.activeCardDieIndex === null && !isQuietCard;
      const isCardAffected = showCard && cardShowcase.dieIndex === idx;

      btn.disabled = !this._canToggleHoldNow && !this._canPickCardDieNow && !this._showcaseActiveNow;
      btn.classList.toggle('empty', !hasRolled);
      btn.classList.toggle('held', isHeld);
      btn.classList.toggle('card-pickable', isCardPickable);
      btn.classList.toggle('card-target', isCardTarget);
      btn.classList.toggle('card-affected', isCardAffected);
      btn.classList.toggle('defense-die', showDefenseResult || (isDefensePhase && !showCard && !showEvasion));
      btn.classList.toggle('evade-die', showEvasion);
      btn.classList.toggle('evade-win', Boolean(showEvasion && evasionShowcase.revealed && evasionShowcase.evaded));
      btn.classList.toggle('evade-miss', Boolean(showEvasion && evasionShowcase.revealed && !evasionShowcase.evaded));

      // Per-die badge below the cube (defense effect, evasion outcome, or card value delta)
      const badgeEl = btn.querySelector('.die3d-badge');
      if (badgeEl) {
        if (isCardAffected && cardShowcase.oldVal != null && cardShowcase.newVal != null) {
          badgeEl.className = 'die3d-badge visible badge-card';
          badgeEl.textContent = `${cardShowcase.oldVal} → ${cardShowcase.newVal}`;
        } else if (showEvasion) {
          if (evasionShowcase.revealed) {
            badgeEl.className = evasionShowcase.evaded
              ? 'die3d-badge visible badge-evade-win'
              : 'die3d-badge visible badge-miss';
            badgeEl.textContent = evasionShowcase.evaded ? 'УКЛОНЕНИЕ!' : 'ПРОМАХ (5–6)';
          } else {
            badgeEl.className = 'die3d-badge';
            badgeEl.textContent = '';
          }
        } else if (showDefenseResult) {
          const info = this._describeDefenseDie(displayHero, val);
          badgeEl.className = `die3d-badge visible ${info.cls}`;
          badgeEl.textContent = info.text;
        } else {
          badgeEl.className = 'die3d-badge';
          badgeEl.textContent = '';
        }
      }

      // Smooth 3D rotation to target face + accumulated full spins
      const cube = btn.querySelector('.die3d-cube');
      if (cube) {
        const base = FACE_ANGLES[val] || FACE_ANGLES[1];
        const spins = this.spinCycles[idx] || 0;
        const spinX = spins * (idx % 2 === 0 ? 360 : 720);
        const spinY = spins * (idx % 2 === 0 ? 720 : 360);
        if (diceNodesRecreated && this.pendingBounceIndices.includes(idx)) {
          // Force an initial orientation paint so newly created 3D dice visibly tumble on roll
          cube.style.transition = 'none';
          cube.style.transform = `rotateX(${base.x + spinX - 360}deg) rotateY(${base.y + spinY - 720}deg)`;
          void cube.offsetWidth;
          cube.style.transition = '';
        }
        cube.style.transform = `rotateX(${base.x + spinX}deg) rotateY(${base.y + spinY}deg)`;
      }

      if (this.pendingBounceIndices.includes(idx)) {
        btn.classList.remove('bouncing');
        void btn.offsetWidth;
        btn.classList.add('bouncing');
      }
    });
    this.pendingBounceIndices = [];

    // Stage sub-info strip (card result, evasion roll, defense breakdown, or incoming attack preview)
    const subEl = this.els.stageSubInfo;
    if (subEl) {
      if (showCard) {
        subEl.className = `stage-sub-info visible ${cardShowcase.tone || 'card'}`;
        subEl.textContent = cardShowcase.text;
      } else if (showEvasion) {
        if (!evasionShowcase.revealed) {
          subEl.className = 'stage-sub-info visible card';
          subEl.textContent = `Бросок Уклонения от «${evasionShowcase.skillName}» (${evasionShowcase.damageAvoided} ур.)...`;
        } else if (evasionShowcase.evaded) {
          subEl.className = 'stage-sub-info visible evade-win';
          subEl.textContent = `Выпало ${evasionShowcase.roll} (нужно 5–6) — урон (${evasionShowcase.damageAvoided}) и дебаффы избежены!`;
        } else if (evasionShowcase.goesToDefense) {
          subEl.className = 'stage-sub-info visible evade-miss';
          subEl.textContent = `Выпало ${evasionShowcase.roll} (нужно 5–6) — промах, переходим к броску защиты!`;
        } else {
          subEl.className = 'stage-sub-info visible evade-miss';
          subEl.textContent = `Выпало ${evasionShowcase.roll} (нужно 5–6) — промах, проходит ${evasionShowcase.finalDamage} ур.`;
        }
      } else if (showDefenseResult) {
        subEl.className = 'stage-sub-info visible defense';
        subEl.textContent = defenseShowcase.summaryText;
      } else if (isDefensePhase && state.pendingSkill) {
        const atk = state.players[state.activePlayer];
        const enragedBonus = (atk.statuses?.enraged || 0) * 2;
        const fireBonus = atk.statuses?.fire_mastery || 0;
        const raw = (state.pendingSkill.effect?.damage || 0) + enragedBonus + fireBonus;
        subEl.className = 'stage-sub-info visible defense-hint';
        subEl.textContent = `Атака «${state.pendingSkill.skill.name}» (${raw} ур.) · ${defenderHero.defenseSummary}`;
      } else {
        subEl.className = 'stage-sub-info';
        subEl.textContent = '';
      }
    }

    // Inline card picker bar
    this.els.cardPickerBar.classList.toggle('visible', showPicker);
    if (showPicker) {
      const iconHtml = svgIcon(activeCard.icon);
      if (this.activeCardDieIndex === null) {
        this.els.cardPickerLabel.innerHTML = `${iconHtml}<span><strong>${activeCard.name}</strong> — выберите куб</span>`;
        this.els.btnCardMinus.style.display = 'none';
        this.els.btnCardPlus.style.display = 'none';
        this.els.btnCardConfirm.style.display = 'none';
      } else {
        const val = state.dice[this.activeCardDieIndex];
        this.els.cardPickerLabel.innerHTML = `${iconHtml}<span><strong>${activeCard.name}</strong> · куб #${this.activeCardDieIndex + 1} (${val})</span>`;
        if (activeCard.needsDelta) {
          this.els.btnCardMinus.style.display = 'inline-flex';
          this.els.btnCardPlus.style.display = 'inline-flex';
          this.els.btnCardConfirm.style.display = 'none';
          this.els.btnCardMinus.disabled = val <= 1;
          this.els.btnCardPlus.disabled = val >= 6;
        } else {
          this.els.btnCardMinus.style.display = 'none';
          this.els.btnCardPlus.style.display = 'none';
          this.els.btnCardConfirm.style.display = 'inline-flex';
          this.els.btnCardConfirm.disabled = activeCard.id === 'set_six' && val === 6;
          this.els.btnCardConfirm.textContent =
            activeCard.id === 'set_six' ? 'Поставить 6' : 'Перебросить';
        }
      }
    }
  }
}
