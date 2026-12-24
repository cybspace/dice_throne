/**
 * Dark Grimoire & Inked Gothic Renderer with Real 3D Spinning 6-Face Bone Dice.
 * Keeps persistent 3D cube DOM nodes so rolling spins them smoothly in 3D space
 * through all 6 inked bone faces and lands upright on the rolled value.
 */

import { getHeroById } from '../data/heroes.js';
import { getStatusDef } from '../data/statuses.js';
import { getCardById, getTotalCardCharges, hasPlayableCard } from '../data/cards.js';
import { pickArenaForSeed } from '../data/arenas.js';
import { evaluateSkills } from '../engine/combo-matcher.js';
import { PHASES, getExpectedActor } from '../engine/actions.js';
import { svgIcon } from '../assets/asset-store.js';
import { escapeHtml } from '../ui/dom-utils.js';

// Expressive 3D isometric angles so every bone die shows crisp 3D depth & bevels on the oak table
const FACE_ANGLES = {
  1: { x: -18, y: 18 },
  2: { x: -18, y: -72 },
  3: { x: -18, y: -162 },
  4: { x: -18, y: 108 },
  5: { x: -108, y: 18 },
  6: { x: 72, y: 18 },
};

export class SceneRenderer {
  constructor(callbacks) {
    this.cb = callbacks;
    this.localHeld = [false, false, false, false, false];
    this.remotePreviewHeld = [false, false, false, false, false];
    this.activeCardId = null;
    this.activeCardDieIndex = null;
    this._lastDiceValues = [];
    this.emoteBarOpen = false;

    // Persistent 3D dice, VS player cards, and 6 skill rows (no full innerHTML thrashing)
    this.diceDomHeroId = null;
    this.diceDomCount = 0;
    this.spinCycles = [0, 0, 0, 0, 0];
    this.pendingBounceIndices = [];
    this.bubbleTimers = { left: null, right: null };
    this.cardNodes = { left: null, right: null };
    this.skillDomHeroId = null;
    this.skillNodes = [];
    this._currentSkillsHero = null;

    this.els = {
      arena: document.getElementById('screen-arena'),
      diceStage: document.querySelector('#screen-arena .dice-stage'),
      cardLeft: document.getElementById('vs-card-left'),
      cardRight: document.getElementById('vs-card-right'),
      bubbleLeft: document.getElementById('emote-bubble-left'),
      bubbleRight: document.getElementById('emote-bubble-right'),
      roundLabel: document.getElementById('vs-round-label'),
      timer: document.getElementById('vs-timer'),
      stageTitle: document.getElementById('stage-title'),
      reactionBar: document.getElementById('reaction-bar'),
      reactionText: document.getElementById('reaction-text'),
      reactionTimerText: document.getElementById('reaction-timer-text'),
      reactionFill: document.getElementById('reaction-fill'),
      diceRow: document.getElementById('dice-row'),
      stageSubInfo: document.getElementById('stage-sub-info'),
      cardPickerBar: document.getElementById('card-picker-bar'),
      cardPickerLabel: document.getElementById('card-picker-label'),
      btnCardMinus: document.getElementById('btn-card-minus'),
      btnCardPlus: document.getElementById('btn-card-plus'),
      btnCardConfirm: document.getElementById('btn-card-confirm'),
      btnCardCancel: document.getElementById('btn-card-cancel'),
      skillRows: document.getElementById('skill-rows'),
      emoteBar: document.getElementById('emote-bar'),
      btnPrimaryCta: document.getElementById('btn-primary-cta'),
      btnActionCards: document.getElementById('btn-action-cards'),
      btnDockBook: document.getElementById('btn-dock-book'),
      btnDockChat: document.getElementById('btn-dock-chat'),
      btnDockSettings: document.getElementById('btn-dock-settings'),
      spectatorPill: document.getElementById('spectator-pill'),
      reconnectBanner: document.getElementById('reconnect-banner'),
      reconnectText: document.getElementById('reconnect-text'),
      briefingPauseBanner: document.getElementById('briefing-pause-banner'),
      briefingPauseTitle: document.getElementById('briefing-pause-title'),
      briefingPauseTimer: document.getElementById('briefing-pause-timer'),
      briefingPauseSub: document.getElementById('briefing-pause-sub'),
    };

    this._bindStaticEvents();
  }

  _bindStaticEvents() {
    this.els.btnPrimaryCta?.addEventListener('click', () => {
      this.cb.onPrimaryAction({ held: this.localHeld.slice() });
    });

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

    this.els.btnActionCards?.addEventListener('click', () => this.cb.onOpenCards());
    this.els.btnDockBook?.addEventListener('click', () => this.cb.onOpenBook());
    this.els.btnDockChat?.addEventListener('click', () => this.cb.onOpenChat());
    this.els.btnDockSettings?.addEventListener('click', () => this.cb.onOpenSettings());

    // Delegated status badge clicks on both VS player cards
    const onCardClick = (e) => {
      const btn = e.target.closest('[data-status-id]');
      if (btn) this.cb.onInspectStatus(btn.dataset.statusId);
    };
    this.els.cardLeft?.addEventListener('click', onCardClick);
    this.els.cardRight?.addEventListener('click', onCardClick);

    // Delegated clicks on the 6 persistent skill strips
    this.els.skillRows?.addEventListener('click', (e) => {
      const applyBtn = e.target.closest('[data-apply-skill]');
      if (applyBtn) {
        e.stopPropagation();
        this.cb.onApplySkill(applyBtn.dataset.applySkill);
        return;
      }
      const row = e.target.closest('[data-inspect-skill]');
      if (row && this._currentSkillsHero) {
        const found = this._currentSkillsHero.skills.find(
          (s) => s.id === row.dataset.inspectSkill
        );
        if (found) this.cb.onInspectSkill(this._currentSkillsHero, found);
      }
    });
  }

  resetTurnSelection() {
    this.localHeld = [false, false, false, false, false];
    this.remotePreviewHeld = [false, false, false, false, false];
    this.cancelCardTargeting();
  }

  isEmoteBarOpen() {
    return this.emoteBarOpen;
  }

  toggleEmoteBar() {
    this.emoteBarOpen = !this.emoteBarOpen;
    if (this.emoteBarOpen) {
      this.cb.onClearUnreadChat?.();
    }
    this.els.emoteBar?.classList.toggle('open', this.emoteBarOpen);
    this.els.btnDockChat?.classList.toggle('active', this.emoteBarOpen);
  }

  closeEmoteBar() {
    if (!this.emoteBarOpen) return;
    this.emoteBarOpen = false;
    this.els.emoteBar?.classList.remove('open');
    this.els.btnDockChat?.classList.remove('active');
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

  /** Pop up a parchment speech bubble right beneath the left or right hero portrait. */
  showSpeechBubble(side, text) {
    const el = side === 'right' ? this.els.bubbleRight : this.els.bubbleLeft;
    if (!el) return;
    el.textContent = `«${text}»`;
    el.classList.add('visible');
    clearTimeout(this.bubbleTimers[side]);
    this.bubbleTimers[side] = setTimeout(() => {
      el.classList.remove('visible');
    }, 2800);
  }

  /** Lightweight timer-only tick update (avoids full DOM re-renders 4x/sec). */
  updateTimer(timerSample, inReaction = false) {
    const timerActive = Boolean(timerSample && timerSample.active);
    const timerSec = timerActive ? Math.max(0, timerSample.remainingSec | 0) : 0;
    if (this.els.timer) {
      this.els.timer.classList.toggle('active', timerActive);
      this.els.timer.classList.toggle('urgent', Boolean(timerActive && timerSec <= 8));
      this.els.timer.textContent = timerActive ? String(timerSec) : '';
    }
    if (inReaction && this.els.reactionTimerText && this.els.reactionFill) {
      const pct = timerActive ? Math.round(timerSample.ratio * 100) : 0;
      this.els.reactionTimerText.textContent = `${timerSec}с`;
      this.els.reactionFill.style.width = `${pct}%`;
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

  render(ctx) {
    const {
      state,
      perspective,
      names,
      isSpectator,
      canAct,
      timerSample,
      mode,
      unreadChat,
      reconnectInfo,
      briefingPause,
      cardShowcase,
      defenseShowcase,
      evasionShowcase,
      visualStateOverride,
      activeDotBanner,
      dotPlaybackActive,
      evasionBlocking,
    } = ctx;

    const selfIdx = perspective;
    const oppIdx = 1 - perspective;
    const selfP = state.players[selfIdx];
    const oppP = state.players[oppIdx];
    const applyVisualOverride = (p, idx) =>
      visualStateOverride && visualStateOverride.actor === idx
        ? {
            ...p,
            hp: visualStateOverride.hp ?? p.hp,
            statuses: visualStateOverride.statuses || p.statuses,
          }
        : p;
    const selfDisplay = applyVisualOverride(selfP, selfIdx);
    const oppDisplay = applyVisualOverride(oppP, oppIdx);
    const selfHero = getHeroById(selfP.heroId);
    const oppHero = getHeroById(oppP.heroId);
    if (!selfHero || !oppHero) return;

    const expectedActor = getExpectedActor(state);

    this.els.spectatorPill.classList.toggle('visible', Boolean(isSpectator));
    if (reconnectInfo && reconnectInfo.visible) {
      this.els.reconnectBanner.classList.add('visible');
      this.els.reconnectText.textContent = reconnectInfo.text;
    } else {
      this.els.reconnectBanner.classList.remove('visible');
    }

    // 1. Top Gothic VS Header (persistent DOM nodes so HP CSS transitions animate smoothly)
    this._renderPlayerCard(this.els.cardLeft, {
      player: selfDisplay,
      hero: selfHero,
      name: names[selfIdx],
      isActive: expectedActor === selfIdx,
      side: 'left',
    });

    this._renderPlayerCard(this.els.cardRight, {
      player: oppDisplay,
      hero: oppHero,
      name: names[oppIdx],
      isActive: expectedActor === oppIdx,
      side: 'right',
    });

    const arenaDef = pickArenaForSeed(state.matchSeed);
    if (this.els.diceStage && this.els.diceStage.dataset.arena !== arenaDef.id) {
      this.els.diceStage.dataset.arena = arenaDef.id;
      this.els.diceStage.style.backgroundImage = `url('${arenaDef.bgPath}')`;
    }

    this.els.roundLabel.textContent = `РАУНД ${state.roundNumber || 1}`;
    this.updateTimer(timerSample, false);

    // 2. Candlelit Oak Tavern Board + Real 3D Spinning Bone Dice
    const activeHero = getHeroById(state.players[state.activePlayer].heroId);
    const defenderHero = getHeroById(state.players[1 - state.activePlayer].heroId);
    this._renderDiceStage(state, {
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
    });

    // 3. Full-Width 6 Parchment Skill Strips
    const evals =
      state.dice.length === 5
        ? evaluateSkills(activeHero, state.dice)
        : evaluateSkills(activeHero, []);

    const canApplySkill =
      canAct &&
      state.activePlayer === selfIdx &&
      (state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT) &&
      state.dice.length === 5;

    this._renderSkillRows(activeHero, evals, {
      canApplySkill,
      hasRolled: state.dice.length === 5,
    });

    // 4. Primary Action Row (Roll CTA + Tactical CP Cards button)
    this._renderCta(state, {
      canAct,
      isSpectator,
      briefingPause,
      dotPlaybackActive,
      evasionBlocking,
      evals,
    });

    const hasFiveDice = state.dice.length === 5;
    const isSelfOffense =
      (state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT) &&
      state.activePlayer === selfIdx &&
      !state.reactionUsedThisTurn;
    const isSelfReaction =
      state.phase === PHASES.REACTION_WINDOW && 1 - state.activePlayer === selfIdx;
    const canPlayAnyCard =
      canAct &&
      ((isSelfOffense && hasPlayableCard(selfP, 'offense', hasFiveDice, state.dice)) ||
        (isSelfReaction && hasPlayableCard(selfP, 'reaction', hasFiveDice, state.dice)));
    const totalCardsLeft = getTotalCardCharges(selfP.cardCharges);

    const activeCard = this.activeCardId ? getCardById(this.activeCardId) : null;
    if (this.els.btnActionCards) {
      this.els.btnActionCards.classList.toggle('highlight', Boolean(canPlayAnyCard && isSelfReaction));
      this.els.btnActionCards.classList.toggle('ready-offense', Boolean(canPlayAnyCard && isSelfOffense));
      this.els.btnActionCards.classList.toggle('card-armed', Boolean(activeCard));
      this.els.btnActionCards.disabled = Boolean(isSpectator);
      const cpIconId = activeCard ? activeCard.icon : 'ui-cards';
      this.els.btnActionCards.title = activeCard
        ? `Выбрана карта «${activeCard.name}» — выберите куб (повторный клик отменит)`
        : 'Тактические карты CP';
      this.els.btnActionCards.innerHTML = `${svgIcon(cpIconId)}<span>CP (${totalCardsLeft})</span>`;
    }

    // 5. Inline 5-Emote Reaction Bar overlapping the Roll + CP action row
    this._renderEmoteBar(selfHero, isSpectator);

    // 6. Bottom 3-Icon Iron Dock (КНИГА | ЧАТ | МЕНЮ)
    if (this.els.btnDockChat) {
      const unread = unreadChat || 0;
      this.els.btnDockChat.classList.toggle('active', this.emoteBarOpen);
      this.els.btnDockChat.classList.toggle('highlight', !this.emoteBarOpen && unread > 0);
      this.els.btnDockChat.innerHTML = `${svgIcon('ui-chat')}<span>${!this.emoteBarOpen && unread > 0 ? `ЧАТ (${unread})` : 'ЧАТ'}</span>`;
    }
  }

  _renderEmoteBar(selfHero, isSpectator) {
    const bar = this.els.emoteBar;
    if (!bar) return;
    if (isSpectator || !selfHero || !Array.isArray(selfHero.emotes)) {
      this.emoteBarOpen = false;
      bar.classList.remove('open');
      return;
    }

    if (bar.dataset.heroId !== selfHero.id) {
      bar.dataset.heroId = selfHero.id;
      bar.innerHTML = selfHero.emotes
        .map(
          (em) =>
            `<button type="button" class="emote-bar-btn" data-emote-id="${em.id}" title="${em.label}: ${escapeHtml(em.text)}" aria-label="${em.label}">${svgIcon(em.icon)}</button>`
        )
        .join('');

      bar.querySelectorAll('[data-emote-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const found = selfHero.emotes.find((e) => e.id === btn.dataset.emoteId);
          this.closeEmoteBar();
          if (found) this.cb.onSendChat?.(found.text);
        });
      });
    }

    bar.classList.toggle('open', this.emoteBarOpen);
  }

  _ensurePlayerCardNodes(el, side) {
    if (this.cardNodes[side]) return this.cardNodes[side];
    el.innerHTML = `
      <div class="portrait-frame">
        <img class="portrait-img" src="" alt="" />
        <span class="portrait-status-fx" aria-hidden="true" style="display:none"></span>
        <svg class="portrait-frame-svg" aria-hidden="true"><use href="#ui-portrait-frame"></use></svg>
        <div class="portrait-statuses" style="display:none"></div>
      </div>
      <div class="player-info">
        <span class="player-name"></span>
        <div class="hp-bar-track">
          <div class="hp-bar-inner">
            <div class="hp-bar-fill" style="width:100%"></div>
            <div class="hp-bar-text"></div>
          </div>
        </div>
        <div class="player-bottom-meta">
          <span class="cp-plaque"><span class="cp-plaque-rim"><span class="cp-plaque-inner"></span></span></span>
          <span class="player-nick" style="display:none"></span>
        </div>
      </div>
    `;
    const nodes = {
      portraitImg: el.querySelector('.portrait-img'),
      portraitFx: el.querySelector('.portrait-status-fx'),
      statusesWrap: el.querySelector('.portrait-statuses'),
      nameEl: el.querySelector('.player-name'),
      hpFill: el.querySelector('.hp-bar-fill'),
      hpText: el.querySelector('.hp-bar-text'),
      cpInner: el.querySelector('.cp-plaque-inner'),
      nickEl: el.querySelector('.player-nick'),
      heroId: null,
      nameText: '',
      statusSig: '',
      fxSig: '',
    };
    this.cardNodes[side] = nodes;
    return nodes;
  }

  _renderPlayerCard(el, { player, hero, name, isActive, side }) {
    const nodes = this._ensurePlayerCardNodes(el, side);
    el.className = `player-card ${side}${isActive ? ' active-turn' : ''}`;

    if (nodes.heroId !== hero.id) {
      nodes.heroId = hero.id;
      nodes.portraitImg.src = hero.portraitUrl;
      nodes.portraitImg.alt = hero.name;
    }

    const displayName = String(name || '').trim() || hero.name;
    if (nodes.nameText !== displayName) {
      nodes.nameText = displayName;
      nodes.nameEl.textContent = displayName;
      nodes.nameEl.title = `${displayName} (${hero.name})`;
    }

    const hpPct = Math.max(0, Math.min(100, (player.hp / player.maxHp) * 100));
    nodes.hpFill.style.width = `${hpPct}%`;
    nodes.hpText.textContent = `${player.hp}/${player.maxHp}`;
    nodes.cpInner.textContent = `${player.cp} CP`;
    nodes.nickEl.style.display = 'none';

    const fxClasses = [];
    if (player.statuses.burn > 0) fxClasses.push('fx-burn');
    if (player.statuses.poison > 0) fxClasses.push('fx-poison');
    if (player.statuses.bleed > 0) fxClasses.push('fx-bleed');
    const fxSig = fxClasses.join(' ');
    if (fxSig !== nodes.fxSig) {
      nodes.fxSig = fxSig;
      if (fxSig) {
        nodes.portraitFx.className = `portrait-status-fx ${fxSig}`;
        nodes.portraitFx.style.display = '';
      } else {
        nodes.portraitFx.className = 'portrait-status-fx';
        nodes.portraitFx.style.display = 'none';
      }
    }

    const activeStatuses = Object.entries(player.statuses).filter(([, count]) => count > 0);
    const statusSig = activeStatuses.map(([id, c]) => `${id}:${c}`).join(',');
    if (statusSig !== nodes.statusSig) {
      nodes.statusSig = statusSig;
      if (activeStatuses.length > 0) {
        nodes.statusesWrap.innerHTML = activeStatuses
          .map(([id, count]) => {
            const def = getStatusDef(id);
            if (!def) return '';
            const countBadge =
              count > 1 ? `<span class="portrait-status-count">${count}</span>` : '';
            const title = count > 1 ? `${def.name} (${count})` : def.name;
            return `<button type="button" class="portrait-status-badge ${id}" data-status-id="${id}" title="${escapeHtml(title)}" aria-label="${escapeHtml(title)}">${svgIcon(def.icon)}${countBadge}</button>`;
          })
          .join('');
        nodes.statusesWrap.style.display = '';
      } else {
        nodes.statusesWrap.innerHTML = '';
        nodes.statusesWrap.style.display = 'none';
      }
    }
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

  _renderDiceStage(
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

  _ensureSkillNodes(hero) {
    if (this.skillDomHeroId === hero.id && this.skillNodes.length === hero.skills.length) {
      return;
    }
    this.skillDomHeroId = hero.id;
    this.els.skillRows.innerHTML = hero.skills
      .map(
        (s) => `
          <div class="skill-strip${s.ultimate ? ' ultimate' : ''}" data-inspect-skill="${s.id}">
            <div class="skill-strip-left">
              <div class="skill-strip-ico">${svgIcon(s.icon)}</div>
              <div class="skill-strip-text">
                <div class="skill-strip-row1">
                  <span class="ready-chip" style="display:none">ГОТОВО</span>
                  <span class="skill-strip-name">${escapeHtml(s.name)}</span>
                </div>
                <div class="skill-strip-row2">
                  <span class="skill-strip-req">${escapeHtml(s.shortReq)}</span>
                  <span class="skill-strip-eff">· ${escapeHtml(s.shortEffect)}</span>
                </div>
              </div>
            </div>
            <div class="skill-strip-right"></div>
          </div>
        `
      )
      .join('');

    this.skillNodes = Array.from(this.els.skillRows.querySelectorAll('.skill-strip')).map((row) => ({
      row,
      readyChip: row.querySelector('.ready-chip'),
      effEl: row.querySelector('.skill-strip-eff'),
      rightEl: row.querySelector('.skill-strip-right'),
      rightSig: '',
      effText: '',
    }));
  }

  _renderSkillRows(hero, evalItems, { canApplySkill, hasRolled = true }) {
    this._currentSkillsHero = hero;
    this._ensureSkillNodes(hero);

    for (let i = 0; i < evalItems.length; i++) {
      const item = evalItems[i];
      const node = this.skillNodes[i];
      if (!node) continue;
      const s = item.skill;

      node.row.classList.toggle('ready', item.matched);
      node.row.classList.toggle('near-miss', !item.matched && item.nearMiss);
      node.readyChip.style.display = item.matched ? '' : 'none';

      const effectShort =
        item.matched && item.effect?.damage
          ? `· ${item.effect.damage} ур.${s.unblockable ? ' небл.' : ''}`
          : `· ${s.shortEffect}`;
      if (node.effText !== effectShort) {
        node.effText = effectShort;
        node.effEl.textContent = effectShort;
      }

      let rightSig = '';
      if (item.matched) {
        rightSig = canApplySkill ? `apply:${s.id}` : 'empty';
      } else if (hasRolled) {
        rightSig = `hint:${item.hintTone}:${item.missingHint}`;
      } else {
        rightSig = 'empty';
      }

      if (node.rightSig !== rightSig) {
        node.rightSig = rightSig;
        if (item.matched && canApplySkill) {
          node.rightEl.innerHTML = `<button type="button" class="btn-apply-inline" data-apply-skill="${s.id}">ПРИМЕНИТЬ</button>`;
        } else if (!item.matched && hasRolled) {
          node.rightEl.innerHTML = `<span class="missing-hint ${item.hintTone}">${escapeHtml(item.missingHint)}</span>`;
        } else {
          node.rightEl.innerHTML = '';
        }
      }
    }
  }

  _renderCta(state, { canAct, isSpectator, briefingPause, dotPlaybackActive, evasionBlocking, evals }) {
    const btnMain = this.els.btnPrimaryCta;
    const boneL = svgIcon('ui-dice-bone');
    const boneR = svgIcon('ui-dice-bone');

    if (briefingPause && briefingPause.active) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = true;
      btnMain.textContent = isSpectator
        ? 'ИГРОКИ ЧИТАЮТ ПРАВИЛА...'
        : 'СОПЕРНИК ЧИТАЕТ ПРАВИЛА...';
      return;
    }

    if (evasionBlocking) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = true;
      btnMain.textContent = 'БРОСОК УКЛОНЕНИЯ...';
      return;
    }

    if (dotPlaybackActive) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = true;
      btnMain.textContent = 'НАЧАЛО ХОДА...';
      return;
    }

    if (isSpectator) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = true;
      btnMain.textContent = 'НАБЛЮДЕНИЕ ЗА ДУЭЛЬЮ';
      return;
    }

    if (state.phase === PHASES.MATCH_END) {
      btnMain.className = 'btn btn-grimoire';
      btnMain.disabled = false;
      btnMain.textContent = 'ИТОГИ ДУЭЛИ';
      return;
    }

    if (!canAct) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = true;
      btnMain.textContent = 'ХОД СОПЕРНИКА...';
      return;
    }

    if (state.phase === PHASES.REACTION_WINDOW) {
      btnMain.className = 'btn btn-bronze';
      btnMain.disabled = false;
      btnMain.innerHTML = `${svgIcon('ui-step-next')}<span>ПРОПУСТИТЬ РЕАКЦИЮ</span>`;
      return;
    }

    if (state.phase === PHASES.DEFENSE_ROLL) {
      btnMain.className = 'btn btn-grimoire';
      btnMain.disabled = false;
      btnMain.innerHTML = `${boneL}<span>БРОСИТЬ ЗАЩИТУ</span>${boneR}`;
      return;
    }

    if (state.phase === PHASES.OFFENSE_ROLL) {
      btnMain.className = 'btn btn-grimoire';
      btnMain.disabled = false;
      if (state.dice.length < 5) {
        btnMain.innerHTML = `${boneL}<span>БРОСИТЬ КОСТИ (3)</span>${boneR}`;
        return;
      }

      const unheldCount = this.localHeld.filter((h) => !h).length;
      if (unheldCount > 0) {
        btnMain.innerHTML = `${boneL}<span>ПЕРЕБРОСИТЬ (${state.rollsLeft})</span>${boneR}`;
      } else {
        const best = evals.filter((e) => e.matched).sort((a, b) => b.score - a.score)[0];
        btnMain.className = best ? 'btn btn-jade' : 'btn btn-bronze';
        btnMain.innerHTML = best
          ? `<span>ПРИМЕНИТЬ: ${best.skill.name.toUpperCase()}</span>`
          : `<span>ПЕРЕДЫШКА (+1 CP / +1 HP)</span>`;
      }
      return;
    }

    if (state.phase === PHASES.SKILL_SELECT) {
      const best = evals.filter((e) => e.matched).sort((a, b) => b.score - a.score)[0];
      btnMain.disabled = false;
      if (best) {
        btnMain.className = 'btn btn-jade';
        btnMain.innerHTML = `<span>ПРИМЕНИТЬ: ${best.skill.name.toUpperCase()}</span>`;
      } else {
        btnMain.className = 'btn btn-bronze';
        btnMain.innerHTML = `<span>ПЕРЕДЫШКА (+1 CP и +1 HP)</span>`;
      }
    }
  }
}
