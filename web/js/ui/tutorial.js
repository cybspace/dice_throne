/**
 * Interactive 60-Second Match Briefing & Hero Guide (Dark Grimoire style).
 * Gives each player 1 full minute at match start to explore:
 *   1) Interactive combat loop + live lockable demo dice with their hero's faces
 *   2) All 6 hero skills, custom die faces, and defense rules (click to inspect)
 *   3) All 4 consumable CP tactical cards (with charge counters) & status effects
 *   4) Arena controls cheat-sheet
 * Includes a live 1:00 countdown bar and an instant "Пропустить" button.
 */

import { HERO_LIST, getHeroById } from '../data/heroes.js';
import { TACTICAL_CARDS } from '../data/cards.js';
import { STATUSES } from '../data/statuses.js';
import { evaluateSkills } from '../engine/combo-matcher.js';
import { svgIcon } from '../assets/asset-store.js';
import { escapeHtml } from './dom-utils.js';

const DEFAULT_DURATION_SEC = 60;

function formatTimer(sec) {
  const s = Math.max(0, sec | 0);
  const m = Math.floor(s / 60);
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

export class InteractiveTutorial {
  constructor({ onClick } = {}) {
    this.onClick = onClick || null;
    this.backdrop = document.getElementById('modal-tutorial');
    this.cardEl = document.getElementById('tutorial-card');

    this.active = false;
    this.step = 0;
    this.hero = null;
    this.allowHeroSwitch = true;
    this.playerLabel = '';
    this.nextCtaLabel = 'Закрыть';
    this.durationSec = 0;
    this.remainingSec = 0;
    this.startedAt = 0;
    this.timerId = null;
    this.onDone = null;
    this.onTickSound = null;

    this.backdrop?.addEventListener('click', (e) => {
      if (e.target === this.backdrop && this.durationSec === 0) {
        this.close(true);
      }
    });

    // Interactive state inside tabs
    this.demoDice = [1, 2, 4, 4, 6];
    this.demoHeld = [false, false, true, true, false];
    this.expandedSkillId = null;
    this.selectedCardId = TACTICAL_CARDS[0].id;
  }

  isOpen() {
    return this.active;
  }

  /**
   * Open the 60s interactive briefing for a player & their chosen hero.
   * @param {{
   *   heroId: string,
   *   playerLabel?: string,
   *   nextCtaLabel?: string,
   *   durationSec?: number,
   *   onDone?: () => void,
   *   onTickSound?: () => void
   * }} opts
   */
  open({
    heroId = 'berserker',
    playerLabel = 'Инструкция и герои',
    nextCtaLabel = 'Закрыть',
    durationSec = 0,
    allowHeroSwitch = true,
    initialStep = 0,
    onDone,
    onTickSound,
  } = {}) {
    const hero = getHeroById(heroId) || HERO_LIST[0];
    if (!hero || !this.backdrop || !this.cardEl) {
      onDone?.();
      return;
    }

    this._clearTimer();
    this.active = true;
    this.step = Math.max(0, Math.min(4, initialStep | 0));
    this.hero = hero;
    this.allowHeroSwitch = Boolean(allowHeroSwitch);
    this.playerLabel = playerLabel;
    this.nextCtaLabel = nextCtaLabel;
    this.durationSec = durationSec;
    this.remainingSec = durationSec;
    this.startedAt = Date.now();
    this.onDone = onDone || null;
    this.onTickSound = onTickSound || null;

    // Seed an instructive demo roll matching hero faces (2 base + 2 mid + 1 rare)
    this.demoDice = [1, 2, 4, 5, 6];
    this.demoHeld = [true, true, false, false, false];
    this.expandedSkillId = hero.skills[0]?.id || null;
    this.selectedCardId = TACTICAL_CARDS[0].id;

    this._render();
    this.backdrop.classList.add('open');

    if (durationSec > 0) {
      this.timerId = setInterval(() => this._tick(), 250);
    }
  }

  close(triggerDone = false) {
    this._clearTimer();
    const cb = this.onDone;
    this.onDone = null;
    this.active = false;
    this.backdrop?.classList.remove('open');
    if (triggerDone && cb) cb();
  }

  _clearTimer() {
    if (this.timerId) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  _tick() {
    if (!this.active) return;
    const elapsedSec = Math.floor((Date.now() - this.startedAt) / 1000);
    const nextRem = Math.max(0, this.durationSec - elapsedSec);

    const fillEl = this.cardEl.querySelector('#tut-progress-fill');
    if (fillEl) {
      const elapsedMs = Date.now() - this.startedAt;
      const pct = Math.max(0, Math.min(100, 100 - (elapsedMs / (this.durationSec * 1000)) * 100));
      fillEl.style.width = `${pct}%`;
    }

    if (nextRem !== this.remainingSec) {
      this.remainingSec = nextRem;
      const timerEl = this.cardEl.querySelector('#tut-timer-pill');
      if (timerEl) {
        timerEl.textContent = formatTimer(nextRem);
        timerEl.classList.toggle('urgent', nextRem <= 10);
      }
      if (nextRem > 0 && nextRem <= 5) {
        this.onTickSound?.();
      }
      if (nextRem <= 0) {
        this.close(true);
      }
    }
  }

  _rollDemoDice() {
    const next = this.demoDice.slice();
    for (let i = 0; i < 5; i++) {
      if (!this.demoHeld[i]) {
        next[i] = ((next[i] + i + Math.floor(Date.now() / 37)) % 6) + 1;
      }
    }
    this.demoDice = next;
    this._render();
  }

  _render() {
    const hero = this.hero;
    if (!hero) return;

    const pct =
      this.durationSec > 0
        ? Math.max(0, Math.min(100, (this.remainingSec / this.durationSec) * 100))
        : 100;
    const tabs = [
      { idx: 0, label: 'Ход' },
      { idx: 1, label: 'Скиллы' },
      { idx: 2, label: 'Карты CP' },
      { idx: 3, label: 'Статусы' },
      { idx: 4, label: 'Арена' },
    ];

    let bodyHtml = '';
    if (this.step === 0) bodyHtml = this._renderStepFlow();
    else if (this.step === 1) bodyHtml = this._renderStepSkills();
    else if (this.step === 2) bodyHtml = this._renderStepCards();
    else if (this.step === 3) bodyHtml = this._renderStepStatuses();
    else bodyHtml = this._renderStepControls();

    const isLast = this.step === tabs.length - 1;
    const closeLabel = this.durationSec > 0 ? 'Пропустить' : 'Закрыть';
    const heroSwitcherHtml = this.allowHeroSwitch
      ? `
        <div class="tut-hero-switcher" role="group" aria-label="Выбор героя для просмотра">
          ${HERO_LIST.map(
            (h) => `
              <button type="button" class="tut-hero-chip ${h.id === hero.id ? 'active' : ''}" data-tut-hero="${h.id}">
                <img src="${h.portraitUrl}" alt="${escapeHtml(h.name)}" />
                <span>${escapeHtml(h.name)}</span>
              </button>
            `
          ).join('')}
        </div>
      `
      : '';

    this.cardEl.innerHTML = `
      <div class="tut-header">
        <div class="tut-hero-badge">
          <img class="tut-portrait" src="${hero.portraitUrl}" alt="${escapeHtml(hero.name)}" />
          <div class="tut-hero-meta">
            <span class="tut-player-tag">${escapeHtml(this.playerLabel)}</span>
            <h3 class="tut-hero-name">${escapeHtml(hero.name)}</h3>
            <span class="tut-hero-sub">${escapeHtml(hero.title)}</span>
          </div>
        </div>
        <div class="tut-head-right">
          ${
            this.durationSec > 0
              ? `<span id="tut-timer-pill" class="tut-timer-pill ${this.remainingSec <= 10 ? 'urgent' : ''}">${formatTimer(this.remainingSec)}</span>`
              : ''
          }
          <button type="button" class="btn btn-ghost btn-sm tut-skip-btn" data-tut-skip>${closeLabel}</button>
        </div>
      </div>

      ${
        this.durationSec > 0
          ? `<div class="tut-progress-track"><div id="tut-progress-fill" class="tut-progress-fill" style="width:${pct}%"></div></div>`
          : ''
      }

      ${heroSwitcherHtml}

      <div class="tut-tabs" role="tablist">
        ${tabs
          .map(
            (t) =>
              `<button type="button" role="tab" aria-selected="${this.step === t.idx}" class="tut-tab-btn ${this.step === t.idx ? 'active' : ''}" data-tut-tab="${t.idx}">${t.label}</button>`
          )
          .join('')}
      </div>

      <div class="tut-body">
        ${bodyHtml}
      </div>

      <div class="tut-footer">
        <button type="button" class="btn btn-ghost btn-sm" data-tut-prev ${this.step === 0 ? 'disabled' : ''}>Назад</button>
        <span class="tut-step-counter">Шаг ${this.step + 1} / ${tabs.length}</span>
        ${
          isLast
            ? `<button type="button" class="btn btn-grimoire btn-sm" data-tut-finish>${escapeHtml(this.nextCtaLabel)}</button>`
            : `<button type="button" class="btn btn-amber btn-sm" data-tut-next>Далее</button>`
        }
      </div>
    `;

    this._bindEvents();
  }

  _renderStepFlow() {
    const hero = this.hero;
    const evals = evaluateSkills(hero, this.demoDice);
    const ready = evals.filter((e) => e.matched);
    const bestText = ready.length
      ? `Собрано: ${ready.map((r) => `«${r.skill.name}»`).join(', ')}`
      : 'Попробуй зафиксировать нужные кости и нажать «Перебросить демо»!';

    const demoDiceHtml = this.demoDice
      .map((val, idx) => {
        const face = hero.faces[val - 1];
        const locked = this.demoHeld[idx];
        return `
          <button type="button" class="tut-demo-die ${locked ? 'locked' : ''}" data-tut-die="${idx}">
            <span class="tut-demo-num">${val}</span>
            <span class="tut-demo-ico">${svgIcon(face.icon)}</span>
            ${locked ? `<span class="tut-demo-chain">${svgIcon('ui-chain-lock')}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const leadHtml =
      this.durationSec > 0
        ? 'У вас есть <strong>1 минута</strong>, чтобы изучить правила, скиллы и карты CP. Можно пропустить в любой момент.'
        : 'Изучите правила боя, <strong>скиллы всех 4 героев</strong> и карты CP. Переключайте героя сверху, чтобы проверить его кости и умения.';

    return `
      <div class="tut-section-lead">
        ${leadHtml}
      </div>
      <div class="tut-steps-grid">
        <div class="tut-step-item"><strong>1. До 3 бросков</strong><span>Кидайте 5 кубов и тапайте нужные, чтобы заковать их в цепи перед перебросом.</span></div>
        <div class="tut-step-item"><strong>2. Выбор скилла</strong><span>Готовые умения загораются зелёным — жмите «ПРИМЕНИТЬ» для атаки или баффа.</span></div>
        <div class="tut-step-item"><strong>3. Реакция CP</strong><span>Соперник может потратить карту CP, чтобы сдвинуть куб и сорвать вашу комбу!</span></div>
        <div class="tut-step-item"><strong>4. Защита</strong><span>При блокируемой атаке враг кидает кубы защиты, снижая урон или контратакуя.</span></div>
      </div>

      <div class="tut-sandbox">
        <div class="tut-sandbox-head">
          <span>Интерактивный тест кубов (${escapeHtml(hero.name)})</span>
          <button type="button" class="btn btn-bronze btn-sm" data-tut-demo-roll>Перебросить демо</button>
        </div>
        <div class="tut-demo-row">${demoDiceHtml}</div>
        <div class="tut-demo-result ${ready.length ? 'ready' : ''}">${escapeHtml(bestText)}</div>
      </div>
    `;
  }

  _renderStepSkills() {
    const hero = this.hero;
    const faceLegend = [
      { range: '1–3', face: hero.faces[0] },
      { range: '4–5', face: hero.faces[3] },
      { range: '6', face: hero.faces[5] },
    ]
      .map(
        (g) =>
          `<span class="tut-face-chip">${svgIcon(g.face.icon)}<strong>${g.range}</strong><span>${escapeHtml(g.face.label)}</span></span>`
      )
      .join('');

    const skillsHtml = hero.skills
      .map((s) => {
        const expanded = this.expandedSkillId === s.id;
        const tags = [];
        if (s.ultimate) tags.push('УЛЬТА');
        if (s.unblockable) tags.push('Неблокируемый');
        if (s.effect?.ignoreArmor) tags.push('Игнор Брони');
        if (s.kind === 'utility') tags.push('Усиление/Хил');

        return `
          <button type="button" class="tut-skill-card ${expanded ? 'expanded' : ''} ${s.ultimate ? 'ultimate' : ''}" data-tut-skill="${s.id}">
            <div class="tut-skill-top">
              <span class="tut-skill-ico">${svgIcon(s.icon)}</span>
              <span class="tut-skill-main">
                <strong>${escapeHtml(s.name)}</strong>
                <span>${escapeHtml(s.shortReq)} · <em>${escapeHtml(s.shortEffect)}</em></span>
              </span>
              <span class="tut-skill-caret">${expanded ? '▾' : '▸'}</span>
            </div>
            ${
              expanded
                ? `<div class="tut-skill-desc">
                    ${tags.length ? `<div class="tut-tag-row">${tags.map((t) => `<span class="tut-badge">${t}</span>`).join('')}</div>` : ''}
                    <p>${escapeHtml(s.description)}</p>
                  </div>`
                : ''
            }
          </button>
        `;
      })
      .join('');

    return `
      <div class="tut-faces-bar">${faceLegend}</div>
      <div class="tut-defense-box">
        <strong>Защита класса (${hero.defenseDice} куба):</strong> ${escapeHtml(hero.defenseSummary)}
      </div>
      <div class="tut-hint-line">Нажмите на любой скилл, чтобы раскрыть его описание:</div>
      <div class="tut-skills-list">${skillsHtml}</div>
    `;
  }

  _renderStepCards() {
    const cardsHtml = TACTICAL_CARDS.map((c) => {
      const selected = this.selectedCardId === c.id;
      const timingText = c.timing === 'offense' ? 'Только свой ход' : 'Свой ход и Реакция';
      return `
        <button type="button" class="tut-card-item ${selected ? 'selected' : ''}" data-tut-card="${c.id}">
          <span class="tut-skill-ico">${svgIcon(c.icon)}</span>
          <span class="tut-card-body">
            <span class="tut-card-head">
              <strong>${escapeHtml(c.name)}</strong>
              <span class="tut-card-pills">
                <span class="tut-cp-pill">${c.cost} CP</span>
                <span class="card-charges-pill">${c.charges}/${c.charges}</span>
              </span>
            </span>
            <span class="tut-card-sub">${escapeHtml(c.shortEffect)} · <em>${timingText}</em></span>
            ${selected ? `<span class="tut-card-desc">${escapeHtml(c.description)}</span>` : ''}
          </span>
        </button>
      `;
    }).join('');

    return `
      <div class="tut-section-lead">
        В начале каждого хода вы получаете <strong>+1 CP</strong> (макс. 5). Каждая карта имеет <strong>конечный запас зарядов</strong> на дуэль — тратьте их с умом!
      </div>
      <div class="tut-cards-list">${cardsHtml}</div>
    `;
  }

  _renderStepStatuses() {
    const all = Object.values(STATUSES);
    const debuffs = all.filter((s) => s.kind === 'debuff');
    const buffs = all.filter((s) => s.kind === 'buff');

    const renderGroup = (title, list) => `
      <div class="tut-status-group">
        <div class="tut-status-group-title">${title}</div>
        <div class="tut-status-cards">
          ${list
            .map((st) => {
              const stackText = st.stackable
                ? `до ${st.maxStacks} ст.`
                : st.id === 'bleed'
                  ? '1 ход'
                  : '1 стак';
              const kindLabel = st.kind === 'debuff' ? 'Дебафф' : 'Бафф';
              return `
                <div class="tut-status-card ${st.kind}">
                  <div class="tut-status-head">
                    <span class="tut-status-ico ${st.id}">${svgIcon(st.icon)}</span>
                    <strong class="tut-status-name">${escapeHtml(st.name)}</strong>
                    <span class="tut-status-pill ${st.kind}">${kindLabel} · ${stackText}</span>
                  </div>
                  ${
                    st.source
                      ? `<div class="tut-status-source"><strong>Накладывает:</strong> ${escapeHtml(st.source)}</div>`
                      : ''
                  }
                  <div class="tut-status-text">${escapeHtml(st.description)}</div>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;

    return `
      <div class="tut-section-lead">
        Все <strong>7 статусов</strong> боя: ослабления (дебаффы) наносят урон в начале хода цели, усиления (баффы) усиливают атаку или защиту.
      </div>
      ${renderGroup('Ослабления (Дебаффы)', debuffs)}
      ${renderGroup('Усиления (Баффы)', buffs)}
    `;
  }

  _renderStepControls() {
    return `
      <div class="tut-controls-list">
        <div class="tut-ctrl-row">
          <span class="tut-ctrl-key">Верхний баннер</span>
          <span>Портреты, шкалы HP, бронзовые таблички <strong>CP</strong>, активные статусы и счётчик раунда. Клик по бейджу статуса открывает его эффект.</span>
        </div>
        <div class="tut-ctrl-row">
          <span class="tut-ctrl-key">Стол с 3D-кубами</span>
          <span>Нажимайте на кости, чтобы заковать их в цепи перед перебросом. При розыгрыше карты CP кликните по целевому кубу на столе.</span>
        </div>
        <div class="tut-ctrl-row">
          <span class="tut-ctrl-key">Полоски скиллов</span>
          <span>Все 6 умений видны сразу. Клик по любой полоске открывает описание; на готовом умении жмите <strong>ПРИМЕНИТЬ</strong>.</span>
        </div>
        <div class="tut-ctrl-row">
          <span class="tut-ctrl-key">Бросок и кнопка CP</span>
          <span>Главная кнопка слева бросает кости и применяет умения; кнопка <strong>CP (6)</strong> справа мгновенно открывает ваши тактические карты (подсвечивается в Окне реакции).</span>
        </div>
        <div class="tut-ctrl-row">
          <span class="tut-ctrl-key">Нижний док</span>
          <span><strong>КНИГА</strong> — скиллы обоих героев; <strong>ЧАТ</strong> — быстрая полоска из 5 реакций поверх кнопок броска и CP (скрывается сразу после выбора); <strong>МЕНЮ</strong> — звук, инструкция, обновление и выход.</span>
        </div>
      </div>
    `;
  }

  _bindEvents() {
    this.cardEl.querySelector('[data-tut-skip]')?.addEventListener('click', () => {
      this.onClick?.();
      this.close(true);
    });
    this.cardEl.querySelector('[data-tut-finish]')?.addEventListener('click', () => {
      this.onClick?.();
      this.close(true);
    });
    this.cardEl.querySelector('[data-tut-prev]')?.addEventListener('click', () => {
      if (this.step > 0) {
        this.onClick?.();
        this.step -= 1;
        this._render();
      }
    });
    this.cardEl.querySelector('[data-tut-next]')?.addEventListener('click', () => {
      if (this.step < 4) {
        this.onClick?.();
        this.step += 1;
        this._render();
      }
    });

    this.cardEl.querySelectorAll('[data-tut-hero]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextHero = getHeroById(btn.dataset.tutHero);
        if (!nextHero || nextHero.id === this.hero?.id) return;
        this.onClick?.();
        this.hero = nextHero;
        this.expandedSkillId = nextHero.skills[0]?.id || null;
        this._render();
      });
    });

    this.cardEl.querySelectorAll('[data-tut-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onClick?.();
        this.step = Number(btn.dataset.tutTab);
        this._render();
      });
    });

    this.cardEl.querySelectorAll('[data-tut-die]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onClick?.();
        const idx = Number(btn.dataset.tutDie);
        this.demoHeld[idx] = !this.demoHeld[idx];
        this._render();
      });
    });

    this.cardEl.querySelector('[data-tut-demo-roll]')?.addEventListener('click', () => {
      this.onClick?.();
      this._rollDemoDice();
    });

    this.cardEl.querySelectorAll('[data-tut-skill]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onClick?.();
        const id = btn.dataset.tutSkill;
        this.expandedSkillId = this.expandedSkillId === id ? null : id;
        this._render();
      });
    });

    this.cardEl.querySelectorAll('[data-tut-card]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.onClick?.();
        this.selectedCardId = btn.dataset.tutCard;
        this._render();
      });
    });
  }
}
