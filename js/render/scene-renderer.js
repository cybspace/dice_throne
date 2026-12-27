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
import { DiceRenderer } from './dice-renderer.js';

export class SceneRenderer {
  constructor(callbacks) {
    this.cb = callbacks;
    this.emoteBarOpen = false;

    // Persistent VS player cards and 6 skill rows (no full innerHTML thrashing)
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

    this.dice = new DiceRenderer(this.els, this.cb);
    this._bindStaticEvents();
  }

  get localHeld() {
    return this.dice.localHeld;
  }

  set localHeld(val) {
    this.dice.localHeld = val;
  }

  get activeCardId() {
    return this.dice.activeCardId;
  }

  _bindStaticEvents() {
    this.els.btnPrimaryCta?.addEventListener('click', () => {
      this.cb.onPrimaryAction({ held: this.dice.localHeld.slice() });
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
    this.dice.resetTurnSelection();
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
    this.dice.startCardTargeting(cardId);
  }

  cancelCardTargeting() {
    this.dice.cancelCardTargeting();
  }

  /** Advance 3D spin counters for rolled dice so CSS transitions smoothly tumble them in 3D! */
  markDiceRolled(indices) {
    this.dice.markDiceRolled(indices);
  }

  setRemotePreviewHeld(held) {
    this.dice.setRemotePreviewHeld(held);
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
    this.dice.updateBriefingPauseTimer(remainingSec);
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
    this.dice.renderStage(state, {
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
