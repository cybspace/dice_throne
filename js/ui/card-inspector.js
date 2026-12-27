/**
 * Modals & Drawers for Dice Throne: Дуэли:
 *  - Skill Inspector (full description & defense rules)
 *  - Status Inspector
 *  - Skill Book (all 6 skills of both heroes with live READY badges & inline Apply)
 *  - Tactical CP Cards Drawer (4 deterministic CP cards)
 *  - Live Chat & Combat Log Drawer (real E2EE chat + quick emotes + battle history)
 */

import { getHeroById } from '../data/heroes.js';
import { getStatusDef } from '../data/statuses.js';
import { TACTICAL_CARDS } from '../data/cards.js';
import { evaluateSkills } from '../engine/combo-matcher.js';
import { PHASES } from '../engine/actions.js';
import { svgIcon } from '../assets/asset-store.js';
import { escapeHtml } from './dom-utils.js';

export class CardInspector {
  constructor({ onClick } = {}) {
    this.onClick = onClick || null;
    this.backdrop = document.getElementById('modal-inspector');
    this.titleEl = document.getElementById('inspector-title');
    this.bodyEl = document.getElementById('inspector-body');
    this.closeBtn = document.getElementById('btn-inspector-close');
    this._activeView = null;

    this.closeBtn?.addEventListener('click', () => {
      this.onClick?.();
      this.close();
    });
    this.backdrop?.addEventListener('click', (e) => {
      if (e.target === this.backdrop) {
        this.onClick?.();
        this.close();
      }
    });
  }

  isOpen() {
    return this.backdrop?.classList.contains('open') || false;
  }

  isCardsDrawerOpen() {
    return this.isOpen() && this._activeView === 'cards';
  }

  close() {
    this._activeView = null;
    this.backdrop?.classList.remove('open');
  }

  openSkill(hero, skill) {
    this.titleEl.innerHTML = `${svgIcon(skill.icon)}<span>${skill.name}</span>`;
    const badges = [];
    if (skill.ultimate) badges.push('Ульта');
    if (skill.unblockable) badges.push('Игнорирует бросок защиты');
    if (skill.effect?.ignoreArmor) badges.push('Игнорирует Броню');
    if (skill.kind === 'utility') badges.push('Усиление / Лечение');

    this.bodyEl.innerHTML = `
      <p style="margin:0"><strong>Класс:</strong> ${hero.name} (${hero.title})</p>
      <p style="margin:0"><strong>Комбинация:</strong> ${skill.shortReq}</p>
      ${badges.length ? `<p style="margin:0;color:var(--gold-bright)"><strong>Свойства:</strong> ${badges.join(' · ')}</p>` : ''}
      <p style="margin:4px 0 0;color:var(--ink-primary)">${skill.description}</p>
      <hr style="border:0;border-top:1px solid var(--border-slate);margin:6px 0">
      <p style="margin:0;font-size:11px;color:var(--ink-muted)"><strong>Защита класса (${hero.defenseDice} куб.):</strong> ${hero.defenseSummary}</p>
    `;
    this.backdrop.classList.add('open');
  }

  openStatus(statusId) {
    const def = getStatusDef(statusId);
    if (!def) return;
    this.titleEl.innerHTML = `${svgIcon(def.icon)}<span>${def.name}</span>`;
    this.bodyEl.innerHTML = `
      <p style="margin:0"><strong>Тип:</strong> ${def.kind === 'debuff' ? 'Ослабление' : 'Усиление'}${def.stackable ? ` (до ${def.maxStacks} стаков)` : ' (не суммируется)'}</p>
      ${def.source ? `<p style="margin:0;color:var(--gold-bright)"><strong>Накладывает:</strong> ${escapeHtml(def.source)}</p>` : ''}
      <p style="margin:0;color:var(--ink-primary)">${def.description}</p>
    `;
    this.backdrop.classList.add('open');
  }

  openSkillBook({ state, selfIdx, canAct, onApplySkill }) {
    let tabIdx = selfIdx;
    const renderBook = () => {
      const p = state.players[tabIdx];
      const hero = getHeroById(p.heroId);
      const isBoardActive = tabIdx === state.activePlayer && state.dice.length === 5;
      const evals = evaluateSkills(hero, isBoardActive ? state.dice : []);
      const canApplyNow =
        canAct &&
        tabIdx === selfIdx &&
        state.activePlayer === selfIdx &&
        (state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT) &&
        state.dice.length === 5;

      this.titleEl.innerHTML = `${svgIcon('ui-book')}<span>Книга умений</span>`;
      const rows = evals
        .map((item) => {
          const s = item.skill;
          return `
            <div class="skill-row ${item.matched ? 'ready' : ''} ${s.ultimate ? 'ultimate' : ''}" data-book-info="${s.id}">
              <div class="skill-row-icon">${svgIcon(s.icon)}</div>
              <div class="skill-row-body">
                <span class="skill-row-title">${s.name} ${s.reqLabel}</span>
                <span class="skill-row-sub">${s.description}</span>
              </div>
              <div class="skill-row-right">
                ${
                  item.matched && canApplyNow
                    ? `<button type="button" class="btn-apply-inline" data-book-apply="${s.id}">[ПРИМЕНИТЬ]</button>`
                    : `<span class="missing-hint ${item.hintTone}">${item.matched ? 'ГОТОВО' : item.missingHint}</span>`
                }
              </div>
            </div>
          `;
        })
        .join('');

      this.bodyEl.innerHTML = `
        <div class="gothic-tabs book-tabs">
          <button type="button" class="gothic-tab-btn ${tabIdx === selfIdx ? 'active' : ''}" data-book-tab="${selfIdx}">Мои (${getHeroById(state.players[selfIdx].heroId).name})</button>
          <button type="button" class="gothic-tab-btn ${tabIdx === 1 - selfIdx ? 'active' : ''}" data-book-tab="${1 - selfIdx}">Враг (${getHeroById(state.players[1 - selfIdx].heroId).name})</button>
        </div>
        <div style="font-size:11px;color:var(--gold-bright)"><strong>Защита (${hero.defenseDice} куб.):</strong> ${hero.defenseSummary}</div>
        <div style="display:flex;flex-direction:column;gap:6px">${rows}</div>
      `;

      this.bodyEl.querySelectorAll('[data-book-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.onClick?.();
          tabIdx = Number(btn.dataset.bookTab);
          renderBook();
        });
      });

      this.bodyEl.querySelectorAll('[data-book-apply]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.onClick?.();
          this.close();
          onApplySkill(btn.dataset.bookApply);
        });
      });
    };

    renderBook();
    this.backdrop.classList.add('open');
  }

  openCardsDrawer({ state, selfIdx, canAct, isPaused = false, onSelectCard }) {
    this._activeView = 'cards';
    const player = state.players[selfIdx];
    const isOffensePhase =
      (state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT) &&
      state.activePlayer === selfIdx;
    const lockedAfterReaction = isOffensePhase && Boolean(state.reactionUsedThisTurn);
    const isOffense = isOffensePhase && !lockedAfterReaction;
    const isReaction =
      state.phase === PHASES.REACTION_WINDOW && 1 - state.activePlayer === selfIdx;

    this.titleEl.innerHTML = `${svgIcon('ui-cards')}<span class="modal-title-text">Тактические карты</span><span class="modal-cp-pill">${player.cp}/${player.maxCp} CP</span>`;

    const items = TACTICAL_CARDS.map((card) => {
      const left = player.cardCharges ? player.cardCharges[card.id] || 0 : 0;
      const spent = left <= 0;
      const timingOk =
        (isOffense && (card.timing === 'offense' || card.timing === 'both')) ||
        (isReaction && (card.timing === 'reaction' || card.timing === 'both'));
      const diceOk = !card.needsDie || state.dice.length === 5;
      const allSixes =
        card.id === 'set_six' &&
        state.dice.length === 5 &&
        state.dice.every((v) => v === 6);
      const hasArmor = card.id === 'aegis_ward' && (player.statuses?.armor || 0) > 0;
      const enoughCp = player.cp >= card.cost;
      const playable = !spent && canAct && timingOk && diceOk && !allSixes && !hasArmor && enoughCp;

      const timingLabel =
        card.timing === 'offense'
          ? 'Только свой ход'
          : card.timing === 'reaction'
            ? 'Только реакция'
            : 'Свой ход и реакция';

      let btnLabel = 'Играть';
      if (spent) btnLabel = 'Нет зарядов';
      else if (isPaused) btnLabel = 'Пауза';
      else if (!canAct) btnLabel = 'Чужой ход';
      else if (lockedAfterReaction) btnLabel = 'Заблокировано';
      else if (!timingOk) btnLabel = isReaction ? 'Не в реакцию' : 'Не сейчас';
      else if (hasArmor) btnLabel = 'Броня уже есть';
      else if (!enoughCp) btnLabel = `Нужно ${card.cost} CP`;
      else if (!diceOk) btnLabel = 'Сначала бросок';
      else if (allSixes) btnLabel = 'Все кубы = 6';

      return `
        <div class="tactic-card-item ${playable ? 'playable' : ''} ${spent ? 'spent' : ''}">
          <div class="tactic-card-top">
            <div class="tactic-card-ico">${svgIcon(card.icon)}</div>
            <div class="tactic-card-title">${escapeHtml(card.name)}</div>
            <div class="tactic-card-badges">
              <span class="card-cost-pill ${enoughCp ? '' : 'lack'}">${card.cost} CP</span>
              <span class="card-charges-pill ${spent ? 'empty' : ''}" title="Осталось зарядов на дуэль">${left}/${card.charges}</span>
            </div>
          </div>
          <p class="tactic-card-desc">${escapeHtml(card.description)}</p>
          <div class="tactic-card-foot">
            <span class="card-timing-tag ${card.timing}">${timingLabel}</span>
            <button type="button" class="btn btn-sm btn-plaque tactic-card-btn ${playable ? 'btn-plaque-ember' : 'btn-plaque-iron'}" data-play-card="${card.id}" ${playable ? '' : 'disabled'}>${btnLabel}</button>
          </div>
        </div>
      `;
    }).join('');

    const leadNote = lockedAfterReaction
      ? '<div class="cards-lead-note warn"><strong>Кубы зафиксированы после реакции врага</strong> — менять их картами в этот ход уже нельзя.</div>'
      : '<div class="cards-lead-note">Заряды на дуэль · <strong>+1 CP</strong> в начале хода (до 5 CP).</div>';

    this.bodyEl.innerHTML = `${leadNote}<div class="tactic-cards-list">${items}</div>`;

    this.bodyEl.querySelectorAll('[data-play-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cardId = btn.dataset.playCard;
        this.onClick?.();
        this.close();
        onSelectCard(cardId);
      });
    });

    this.backdrop.classList.add('open');
  }
}
