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

export class CardInspector {
  constructor() {
    this.backdrop = document.getElementById('modal-inspector');
    this.titleEl = document.getElementById('inspector-title');
    this.bodyEl = document.getElementById('inspector-body');
    this.closeBtn = document.getElementById('btn-inspector-close');

    this.closeBtn?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });
  }

  isOpen() {
    return this.backdrop?.classList.contains('open') || false;
  }

  close() {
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
        <div class="book-tabs">
          <button type="button" class="btn btn-sm ${tabIdx === selfIdx ? 'btn-amber' : 'btn-ghost'}" data-book-tab="${selfIdx}">Мои (${getHeroById(state.players[selfIdx].heroId).name})</button>
          <button type="button" class="btn btn-sm ${tabIdx === 1 - selfIdx ? 'btn-amber' : 'btn-ghost'}" data-book-tab="${1 - selfIdx}">Враг (${getHeroById(state.players[1 - selfIdx].heroId).name})</button>
        </div>
        <div style="font-size:11px;color:var(--gold-bright)"><strong>Защита (${hero.defenseDice} куб.):</strong> ${hero.defenseSummary}</div>
        <div style="display:flex;flex-direction:column;gap:6px">${rows}</div>
      `;

      this.bodyEl.querySelectorAll('[data-book-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          tabIdx = Number(btn.dataset.bookTab);
          renderBook();
        });
      });

      this.bodyEl.querySelectorAll('[data-book-apply]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.close();
          onApplySkill(btn.dataset.bookApply);
        });
      });
    };

    renderBook();
    this.backdrop.classList.add('open');
  }

  openCardsDrawer({ state, selfIdx, canAct, onSelectCard }) {
    const player = state.players[selfIdx];
    const isOffensePhase =
      (state.phase === PHASES.OFFENSE_ROLL || state.phase === PHASES.SKILL_SELECT) &&
      state.activePlayer === selfIdx;
    const lockedAfterReaction = isOffensePhase && Boolean(state.reactionUsedThisTurn);
    const isOffense = isOffensePhase && !lockedAfterReaction;
    const isReaction =
      state.phase === PHASES.REACTION_WINDOW && 1 - state.activePlayer === selfIdx;

    this.titleEl.innerHTML = `${svgIcon('ui-cards')}<span>Тактические карты (${player.cp} CP)</span>`;

    const items = TACTICAL_CARDS.map((card) => {
      const left = player.cardCharges ? player.cardCharges[card.id] || 0 : 0;
      const spent = left <= 0;
      const timingOk =
        (isOffense && (card.timing === 'offense' || card.timing === 'both')) ||
        (isReaction && (card.timing === 'reaction' || card.timing === 'both'));
      const diceOk = !card.needsDie || state.dice.length === 5;
      const playable = !spent && canAct && timingOk && diceOk && player.cp >= card.cost;

      return `
        <div class="tactic-card-item ${playable ? 'playable' : ''} ${spent ? 'spent' : ''}">
          <div class="skill-row-icon">${svgIcon(card.icon)}</div>
          <div class="tactic-card-info">
            <strong class="tactic-card-head">
              <span>${card.name} · <span style="color:var(--gold-bright)">${card.cost} CP</span></span>
              <span class="card-charges-pill ${spent ? 'empty' : ''}">${left}/${card.charges}</span>
            </strong>
            <span>${card.description}</span>
          </div>
          <button type="button" class="btn btn-sm ${playable ? 'btn-amber' : 'btn-ghost'}" data-play-card="${card.id}" ${playable ? '' : 'disabled'}>${spent ? 'Пусто' : 'Играть'}</button>
        </div>
      `;
    }).join('');

    const leadNote = lockedAfterReaction
      ? '<p style="margin:0;color:#fbbf24"><strong>После реакции соперника кубы зафиксированы</strong> — менять их картами CP в этот ход уже нельзя. Выберите доступное умение.</p>'
      : '<p style="margin:0">Карты расходуются за дуэль (счётчик оставшихся зарядов справа). CP (+1 в начале хода) тратятся на розыгрыш в свой ход или в Окне реакции.</p>';

    this.bodyEl.innerHTML = `${leadNote}${items}`;

    this.bodyEl.querySelectorAll('[data-play-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cardId = btn.dataset.playCard;
        this.close();
        onSelectCard(cardId);
      });
    });

    this.backdrop.classList.add('open');
  }

  openChatAndLog({ logEntries, chatMessages, hero, isSpectator, onSendChat }) {
    let activeTab = 'chat';

    const renderModal = () => {
      this.titleEl.innerHTML = `${svgIcon('ui-chat')}<span>Чат и Бой</span>`;

      let contentHtml = '';
      if (activeTab === 'battle') {
        const rows = (logEntries || []).length
          ? logEntries
              .slice(-40)
              .reverse()
              .map(
                (l) =>
                  `<div class="log-item ${l.tone || ''}"><strong>Р${l.round || 1}:</strong> ${escapeHtml(l.text)}</div>`
              )
              .join('')
          : '<p style="margin:0">Событий боя пока нет.</p>';
        contentHtml = `<div class="log-list">${rows}</div>`;
      } else {
        const msgs = (chatMessages || []).length
          ? chatMessages
              .slice(-30)
              .reverse()
              .map(
                (c) =>
                  `<div class="log-item chat"><strong>${escapeHtml(c.sender)}:</strong> ${escapeHtml(c.text)}</div>`
              )
              .join('')
          : '<p style="margin:0">Сообщений в чате пока нет.</p>';

        const emotesHtml =
          !isSpectator && hero && Array.isArray(hero.emotes)
            ? `<div class="emote-modal-grid">
                ${hero.emotes
                  .map(
                    (em) =>
                      `<button type="button" class="emote-modal-btn" data-modal-emote="${em.id}" title="${escapeHtml(em.text)}">
                        <span class="emote-modal-ico">${svgIcon(em.icon)}</span>
                        <span class="emote-modal-text">
                          <strong>${em.label}</strong>
                          <span>«${escapeHtml(em.text)}»</span>
                        </span>
                      </button>`
                  )
                  .join('')}
              </div>`
            : '';

        contentHtml = `${emotesHtml}<div class="log-list">${msgs}</div>`;
      }

      this.bodyEl.innerHTML = `
        <div class="book-tabs">
          <button type="button" class="btn btn-sm ${activeTab === 'chat' ? 'btn-amber' : 'btn-ghost'}" data-cl-tab="chat">Чат</button>
          <button type="button" class="btn btn-sm ${activeTab === 'battle' ? 'btn-amber' : 'btn-ghost'}" data-cl-tab="battle">Бой</button>
        </div>
        ${contentHtml}
      `;

      this.bodyEl.querySelectorAll('[data-cl-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.clTab;
          renderModal();
        });
      });

      this.bodyEl.querySelectorAll('[data-modal-emote]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const em = hero.emotes.find((e) => e.id === btn.dataset.modalEmote);
          if (em) {
            onSendChat(em.text);
            this.close();
          }
        });
      });
    };

    renderModal();
    this.backdrop.classList.add('open');
  }
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
