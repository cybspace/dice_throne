/**
 * Online Duel Lobby UI (Share challenge to group, P1/P2/Spectator slots, blind hero pick).
 */

import { HERO_LIST } from '../data/heroes.js';
import { getPresetById } from '../data/presets.js';
import { svgIcon } from '../assets/asset-store.js';

export class DuelLobbyUI {
  constructor(callbacks) {
    this.cb = callbacks;
    this.els = {
      netDot: document.getElementById('lobby-net-dot'),
      netLabel: document.getElementById('lobby-net-label'),
      presetBadge: document.getElementById('lobby-preset-badge'),
      slots: document.getElementById('lobby-slots'),
      tokenText: document.getElementById('lobby-token-text'),
      btnShare: document.getElementById('btn-lobby-share'),
      btnCopy: document.getElementById('btn-lobby-copy'),
      btnLeave: document.getElementById('btn-lobby-leave'),
      heroPickWrap: document.getElementById('lobby-hero-wrap'),
      heroCards: document.getElementById('lobby-hero-cards'),
      heroHint: document.getElementById('lobby-hero-hint'),
      spectatorNote: document.getElementById('lobby-spectator-note'),
      btnSpectatorNew: document.getElementById('btn-spectator-new'),
    };

    this.els.btnShare?.addEventListener('click', () => this.cb.onShare());
    this.els.btnCopy?.addEventListener('click', () => this.cb.onCopyToken());
    this.els.btnLeave?.addEventListener('click', () => this.cb.onLeave());
    this.els.btnSpectatorNew?.addEventListener('click', () => this.cb.onCreateOwnTable());
  }

  render(info) {
    if (!info || !info.room) return;
    const preset = getPresetById(info.room.presetId);

    const dotClass =
      info.netStatus === 'online' || info.netStatus === 'local'
        ? 'online'
        : info.netStatus === 'offline'
          ? 'offline'
          : 'connecting';
    this.els.netDot.className = `net-dot ${dotClass}`;
    this.els.netLabel.textContent =
      info.netStatus === 'online'
        ? `WSS-реле активны (${info.connectedRelays || 1}) · E2EE`
        : info.netStatus === 'local'
          ? 'Локальный канал вкладок · E2EE'
          : info.netStatus === 'offline'
            ? 'Нет сети'
            : 'Подключение к реле...';

    this.els.presetBadge.textContent = `${preset.name} · ${preset.maxHp} HP`;
    this.els.tokenText.textContent = info.room.token;

    const p0 = info.playersMeta[0];
    const p1 = info.playersMeta[1];

    const p0State = !p0
      ? 'Ожидание...'
      : !info.seedReady
        ? 'Обмен сидом...'
        : info.localActor === 0
          ? info.localHeroPicked
            ? 'Герой скрыт'
            : 'Выбирает героя'
          : info.remoteHeroCommitted
            ? 'Герой скрыт'
            : 'Выбирает героя';

    const p1State = !p1
      ? 'Ждём соперника...'
      : !info.seedReady
        ? 'Обмен сидом...'
        : info.localActor === 1
          ? info.localHeroPicked
            ? 'Герой скрыт'
            : 'Выбирает героя'
          : info.remoteHeroCommitted
            ? 'Герой скрыт'
            : 'Выбирает героя';

    this.els.slots.innerHTML = `
      <div class="lobby-slot ${p0 ? 'ready' : ''}">
        <span class="lobby-slot-role">Игрок 1 (Хост)</span>
        <span class="lobby-slot-name">${escapeHtml(p0 ? p0.name : 'Свободно')}</span>
        <span class="lobby-slot-state">${p0State}</span>
      </div>
      <div class="lobby-slot ${p1 ? 'ready' : ''}">
        <span class="lobby-slot-role">Игрок 2 (Гость)</span>
        <span class="lobby-slot-name">${escapeHtml(p1 ? p1.name : 'Ожидание...')}</span>
        <span class="lobby-slot-state">${p1State}</span>
      </div>
    `;

    const isSpectator = info.role === 'Spectator';
    this.els.spectatorNote.style.display = isSpectator ? 'flex' : 'none';
    this.els.heroPickWrap.style.display =
      !isSpectator && info.seedReady ? 'flex' : 'none';

    if (!isSpectator && info.seedReady) {
      this.els.heroHint.textContent = info.localHeroPicked
        ? 'Выбор зашифрован (Commit-Reveal). Ждём раскрытия соперника...'
        : 'Слепой выбор героя — соперник не узнает ваш пик до старта!';

      this.els.heroCards.innerHTML = HERO_LIST.map((hero) => {
        const isSel = info.localHeroId === hero.id;
        return renderHeroCardMarkup(hero, isSel, info.localHeroPicked);
      }).join('');

      if (!info.localHeroPicked) {
        this.els.heroCards.querySelectorAll('.hero-card').forEach((btn) => {
          btn.addEventListener('click', () => {
            this.cb.onPickHero(btn.dataset.heroId);
          });
        });
      }
    }
  }
}

export function renderHeroCardMarkup(hero, selected = false, locked = false) {
  const uniqueFaces = [
    { label: `1–3`, title: hero.faces[0].label, icon: hero.faces[0].icon },
    { label: `4–5`, title: hero.faces[3].label, icon: hero.faces[3].icon },
    { label: `6`, title: hero.faces[5].label, icon: hero.faces[5].icon },
  ];

  return `
    <button type="button" class="hero-card ${selected ? 'selected' : ''}" data-hero-id="${hero.id}" data-theme="${hero.theme}" ${locked && !selected ? 'disabled' : ''}>
      <div class="hero-card-head">
        <img class="hero-portrait-pick" src="${hero.portraitUrl}" alt="${hero.name}" />
        <div class="hero-card-title">
          <h3>${hero.name}</h3>
          <span class="hero-card-sub">${hero.title}</span>
        </div>
      </div>
      <p class="hero-card-tagline">${hero.tagline}</p>
      <div class="hero-face-strip">
        ${uniqueFaces.map((f) => `<span class="face-pill" title="${f.label} ${f.title}">${svgIcon(f.icon)}<span>${f.label}</span></span>`).join('')}
      </div>
      <span class="hero-def-line">Защита (${hero.defenseDice}): ${hero.defenseSummary}</span>
    </button>
  `;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
