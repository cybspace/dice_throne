/**
 * Canvas 2D FX & Signature Spell Animations layer (pointer-events: none, DPR capped at 2).
 * Renders distinct dark-fantasy spell animations (slashes, beams, vortexes, shields,
 * blood fangs, holy pillars, screen flashes), sparks, and floating damage/heal text.
 */

export class ParticleFX {
  /** @param {HTMLCanvasElement} canvas */
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.particles = [];
    this.floats = [];
    this.rings = [];
    this.effects = [];
    this.flash = null;
    this.running = false;
    this.lastTime = 0;
    this.dpr = 1;
    this.width = 0;
    this.height = 0;
    this._onResize = () => this.resize();
    window.addEventListener('resize', this._onResize);
    this.resize();
  }

  resize() {
    if (!this.canvas || !this.canvas.parentElement) return;
    const rect = this.canvas.parentElement.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.round(rect.width));
    this.height = Math.max(1, Math.round(rect.height));
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  /**
   * Play a signature Canvas 2D spell animation for any skill in Dice Throne Lite.
   * @param {string} skillId
   * @param {{ fromY: number, toY: number, ultimate?: boolean }} opts normalized Y coords (0..1)
   */
  playSpellAnimation(skillId, { fromY = 0.78, toY = 0.16, ultimate = false } = {}) {
    const cx = this.width * 0.5;
    const y0 = this.height * fromY;
    const y1 = this.height * toY;

    switch (skillId) {
      case 'sword_strike':
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: -0.55, len: 155, color: '#f4d282', life: 0.48, maxLife: 0.48 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: 0.42, len: 135, color: '#ff5c6a', life: 0.42, maxLife: 0.42, delay: 0.08 });
        this.burst(0.5, toY, '#f4d282', 24);
        break;

      case 'berserk_fury':
      case 'bloodlet':
        this.effects.push({ type: 'slash', x: cx - 18, y: y1, angle: -0.75, len: 150, color: '#dc2626', life: 0.56, maxLife: 0.56 });
        this.effects.push({ type: 'slash', x: cx + 18, y: y1, angle: 0.75, len: 150, color: '#f4d282', life: 0.56, maxLife: 0.56, delay: 0.07 });
        this.burst(0.5, toY, '#e03e4b', 32);
        break;

      case 'warcry':
        this.effects.push({ type: 'aura', x: cx, y: y0, color: '#fb923c', color2: '#ef4444', life: 0.72, maxLife: 0.72 });
        this.burst(0.5, fromY, '#fb923c', 26);
        break;

      case 'shieldbreaker':
        this.effects.push({ type: 'beam', x: cx, y0, y1, width: 22, color: '#e03e4b', core: '#fff1d0', life: 0.55, maxLife: 0.55 });
        this.effects.push({ type: 'shatter', x: cx, y: y1, color: '#7dd3fc', life: 0.65, maxLife: 0.65, delay: 0.09 });
        this.burst(0.5, toY, '#ff5c6a', 34);
        break;

      case 'titan_wrath':
        this.flash = { color: '#dc2626', life: 0.42, maxLife: 0.42 };
        this.effects.push({ type: 'beam', x: cx, y0, y1, width: 34, color: '#e03e4b', core: '#fff5d6', life: 0.7, maxLife: 0.7 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: -0.65, len: 215, color: '#ff5263', life: 0.65, maxLife: 0.65, delay: 0.05 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: 0.65, len: 215, color: '#f4d282', life: 0.65, maxLife: 0.65, delay: 0.12 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: 0, len: 220, color: '#ffffff', life: 0.55, maxLife: 0.55, delay: 0.18 });
        this.burst(0.5, toY, '#ff4f5e', 48);
        this.burst(0.5, toY, '#f4d282', 28);
        break;

      case 'righteous_strike':
      case 'radiant_blade':
        this.effects.push({ type: 'beam', x: cx, y0, y1, width: 16, color: '#38bdf8', core: '#fef08a', life: 0.48, maxLife: 0.48 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: -0.45, len: 155, color: '#f4d282', life: 0.45, maxLife: 0.45, delay: 0.06 });
        this.burst(0.5, toY, '#f4d282', 26);
        break;

      case 'shield_bash':
        this.effects.push({ type: 'projectile', x: cx, y0, y1, radius: 22, color: '#38bdf8', core: '#e0f2fe', life: 0.48, maxLife: 0.48 });
        this.effects.push({ type: 'shield', x: cx, y: y0, color: '#38bdf8', life: 0.68, maxLife: 0.68 });
        this.burst(0.5, toY, '#5ec8f8', 24);
        break;

      case 'iron_prayer':
        this.effects.push({ type: 'pillar', x: cx, y: y0, color: '#38bdf8', core: '#fef08a', life: 0.78, maxLife: 0.78 });
        this.effects.push({ type: 'shield', x: cx, y: y0, color: '#7dd3fc', life: 0.74, maxLife: 0.74 });
        this.burst(0.5, fromY, '#6ee7b7', 24);
        break;

      case 'judgment':
        this.effects.push({ type: 'pillar', x: cx, y: y1, color: '#facc15', core: '#ffffff', life: 0.72, maxLife: 0.72 });
        this.burst(0.5, toY, '#fde047', 34);
        break;

      case 'heaven_wrath':
        this.flash = { color: '#38bdf8', life: 0.45, maxLife: 0.45 };
        this.effects.push({ type: 'pillar', x: cx, y: y1, color: '#facc15', core: '#ffffff', life: 0.85, maxLife: 0.85 });
        this.effects.push({ type: 'beam', x: cx - 30, y0: 0, y1, width: 16, color: '#38bdf8', core: '#ffffff', life: 0.68, maxLife: 0.68, delay: 0.06 });
        this.effects.push({ type: 'beam', x: cx + 30, y0: 0, y1, width: 16, color: '#f4d282', core: '#ffffff', life: 0.68, maxLife: 0.68, delay: 0.12 });
        this.effects.push({ type: 'shield', x: cx, y: y0, color: '#facc15', life: 0.75, maxLife: 0.75 });
        this.burst(0.5, toY, '#fde047', 48);
        this.burst(0.5, toY, '#38bdf8', 30);
        break;

      case 'defense_block':
        this.effects.push({ type: 'shield', x: cx, y: y1, color: '#38bdf8', life: 0.58, maxLife: 0.58 });
        this.burst(0.5, toY, '#7dd3fc', 18);
        break;

      case 'evade':
        this.effects.push({ type: 'vortex', x: cx, y0: y1, y1, color: '#c084fc', color2: '#6366f1', life: 0.58, maxLife: 0.58 });
        this.burst(0.5, toY, '#c4b5fd', 20);
        break;

      case 'fire_bolt':
      case 'lava_surge':
        this.effects.push({ type: 'projectile', x: cx, y0, y1, radius: 18, color: '#f97316', core: '#fef08a', life: 0.48, maxLife: 0.48 });
        this.burst(0.5, toY, '#fb923c', 28);
        break;

      case 'incinerate':
        this.effects.push({ type: 'beam', x: cx, y0, y1, width: 22, color: '#f97316', core: '#fef08a', life: 0.56, maxLife: 0.56 });
        this.burst(0.5, toY, '#ea580c', 32);
        break;

      case 'kindle':
        this.effects.push({ type: 'aura', x: cx, y: y0, color: '#f97316', color2: '#fde047', life: 0.72, maxLife: 0.72 });
        this.burst(0.5, fromY, '#fb923c', 26);
        break;

      case 'meteor_drop':
        this.effects.push({ type: 'projectile', x: cx, y0: 0, y1, radius: 26, color: '#dc2626', core: '#fde047', life: 0.54, maxLife: 0.54 });
        this.effects.push({ type: 'shatter', x: cx, y: y1, color: '#fb923c', life: 0.65, maxLife: 0.65, delay: 0.14 });
        this.burst(0.5, toY, '#f97316', 38);
        break;

      case 'supernova':
        this.flash = { color: '#f97316', life: 0.46, maxLife: 0.46 };
        this.effects.push({ type: 'pillar', x: cx, y: y1, color: '#f97316', core: '#fef08a', life: 0.82, maxLife: 0.82 });
        this.effects.push({ type: 'shatter', x: cx, y: y1, color: '#facc15', life: 0.72, maxLife: 0.72, delay: 0.08 });
        this.burst(0.5, toY, '#f97316', 50);
        this.burst(0.5, toY, '#fef08a', 30);
        break;

      case 'shadow_stab':
      case 'blade_dance':
        this.effects.push({ type: 'slash', x: cx - 14, y: y1, angle: -0.7, len: 155, color: '#c084fc', life: 0.48, maxLife: 0.48 });
        this.effects.push({ type: 'slash', x: cx + 14, y: y1, angle: 0.55, len: 145, color: '#4ade80', life: 0.46, maxLife: 0.46, delay: 0.07 });
        this.burst(0.5, toY, '#a855f7', 26);
        break;

      case 'smoke_veil':
        this.effects.push({ type: 'vortex', x: cx, y0, y1: y0, color: '#94a3b8', color2: '#a855f7', life: 0.72, maxLife: 0.72 });
        this.burst(0.5, fromY, '#c4b5fd', 24);
        break;

      case 'venom_lunge':
      case 'lethal_toxin':
        this.effects.push({ type: 'vortex', x: cx, y0, y1, color: '#22c55e', color2: '#a855f7', life: 0.62, maxLife: 0.62 });
        this.burst(0.5, toY, '#4ade80', 34);
        break;

      case 'shadow_verdict':
        this.flash = { color: '#7e22ce', life: 0.44, maxLife: 0.44 };
        this.effects.push({ type: 'vortex', x: cx, y0, y1, color: '#a855f7', color2: '#22c55e', life: 0.72, maxLife: 0.72 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: -0.65, len: 215, color: '#c084fc', life: 0.62, maxLife: 0.62, delay: 0.06 });
        this.effects.push({ type: 'slash', x: cx, y: y1, angle: 0.65, len: 215, color: '#4ade80', life: 0.62, maxLife: 0.62, delay: 0.12 });
        this.burst(0.5, toY, '#a855f7', 46);
        this.burst(0.5, toY, '#4ade80', 32);
        break;

      default:
        this.effects.push({ type: 'aura', x: cx, y: y0, color: ultimate ? '#ff5263' : '#d8a552', color2: '#f4d282', life: 0.55, maxLife: 0.55 });
        this.burst(0.5, fromY, '#d8a552', 18);
        break;
    }

    this._ensureLoop();
  }

  /**
   * Spawn radial burst of sparks/embers.
   */
  burst(normX, normY, color = '#f4d58d', count = 20) {
    const cx = normX * this.width;
    const cy = normY * this.height;
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 65 + Math.random() * 175;
      this.particles.push({
        x: cx,
        y: cy,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 22,
        size: 2.2 + Math.random() * 3.5,
        life: 0.5 + Math.random() * 0.4,
        maxLife: 0.9,
        color,
      });
    }
    this.rings.push({
      x: cx,
      y: cy,
      radius: 10,
      maxRadius: count >= 30 ? 125 : 74,
      life: 0.42,
      maxLife: 0.42,
      color,
    });
    this._ensureLoop();
  }

  /**
   * Spawn floating combat text (damage, block, heal, fate).
   */
  floatText(normX, normY, text, color = '#f4d58d', big = false) {
    this.floats.push({
      x: normX * this.width,
      y: normY * this.height,
      vy: big ? -46 : -36,
      text,
      color,
      big,
      life: big ? 1.3 : 1.0,
      maxLife: big ? 1.3 : 1.0,
    });
    this._ensureLoop();
  }

  /** Trigger short CSS shake on the arena container. */
  shake(el) {
    if (!el) return;
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  _ensureLoop() {
    if (this.running) return;
    this.running = true;
    this.lastTime = performance.now();
    requestAnimationFrame((t) => this._tick(t));
  }

  _drawEffect(ctx, ef) {
    const p = 1 - ef.life / ef.maxLife; // 0 -> 1
    const alpha = Math.sin(Math.min(1, p) * Math.PI);

    ctx.save();

    if (ef.type === 'slash') {
      ctx.translate(ef.x, ef.y);
      ctx.rotate(ef.angle);
      const half = ef.len * 0.5;
      const sweep = Math.min(1, p * 2.2);
      const startX = -half;
      const endX = -half + ef.len * sweep;
      const baseAlpha = Math.max(0, 1 - p * 0.95);
      ctx.lineCap = 'round';

      // Layered glow stroke (avoids costly GPU shadowBlur on mobile WebView)
      ctx.globalAlpha = baseAlpha * 0.34;
      ctx.strokeStyle = ef.color;
      ctx.lineWidth = (1 - p * 0.6) * 20;
      ctx.beginPath();
      ctx.moveTo(startX, -10 * (1 - p));
      ctx.quadraticCurveTo(0, 14, endX, 0);
      ctx.stroke();

      ctx.globalAlpha = baseAlpha;
      ctx.lineWidth = (1 - p * 0.6) * 10;
      ctx.beginPath();
      ctx.moveTo(startX, -10 * (1 - p));
      ctx.quadraticCurveTo(0, 14, endX, 0);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = (1 - p * 0.6) * 3.5;
      ctx.beginPath();
      ctx.moveTo(startX + 10, -6 * (1 - p));
      ctx.quadraticCurveTo(0, 10, endX, 0);
      ctx.stroke();
    } else if (ef.type === 'beam') {
      const curY = ef.y0 + (ef.y1 - ef.y0) * Math.min(1, p * 2.4);
      const baseAlpha = Math.max(0, Math.min(1, (1 - p) * 1.2));
      ctx.lineCap = 'round';

      ctx.globalAlpha = baseAlpha * 0.3;
      ctx.strokeStyle = ef.color;
      ctx.lineWidth = ef.width * 1.9 * (1 - p * 0.45);
      ctx.beginPath();
      ctx.moveTo(ef.x, ef.y0);
      ctx.lineTo(ef.x, curY);
      ctx.stroke();

      ctx.globalAlpha = baseAlpha;
      ctx.lineWidth = ef.width * (1 - p * 0.45);
      ctx.beginPath();
      ctx.moveTo(ef.x, ef.y0);
      ctx.lineTo(ef.x, curY);
      ctx.stroke();

      ctx.strokeStyle = ef.core || '#fff';
      ctx.lineWidth = Math.max(3, ef.width * 0.35 * (1 - p * 0.4));
      ctx.beginPath();
      ctx.moveTo(ef.x, ef.y0);
      ctx.lineTo(ef.x, curY);
      ctx.stroke();
    } else if (ef.type === 'pillar') {
      const w = (44 + 24 * Math.sin(p * Math.PI)) * (1 - p * 0.35);
      ctx.globalAlpha = Math.max(0, alpha * 0.92);
      const grad = ctx.createLinearGradient(ef.x - w, 0, ef.x + w, 0);
      grad.addColorStop(0, 'transparent');
      grad.addColorStop(0.35, ef.color);
      grad.addColorStop(0.5, ef.core || '#ffffff');
      grad.addColorStop(0.65, ef.color);
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.fillRect(ef.x - w, 0, w * 2, this.height);
    } else if (ef.type === 'vortex') {
      const curY = ef.y0 + (ef.y1 - ef.y0) * p;
      const rad = 26 + 44 * Math.sin(p * Math.PI);
      const baseAlpha = Math.max(0, 1 - p * 0.85);
      ctx.translate(ef.x, curY);
      ctx.rotate(p * Math.PI * 5);
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        ctx.rotate((Math.PI * 2) / 3);
        const col = i === 0 ? ef.color : ef.color2;
        ctx.globalAlpha = baseAlpha * 0.32;
        ctx.strokeStyle = col;
        ctx.lineWidth = 11;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 0.85);
        ctx.stroke();

        ctx.globalAlpha = baseAlpha;
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.arc(0, 0, rad, 0, Math.PI * 0.85);
        ctx.stroke();
      }
    } else if (ef.type === 'projectile') {
      const curY = ef.y0 + (ef.y1 - ef.y0) * Math.min(1, p * 1.45);
      const baseAlpha = Math.max(0, 1 - Math.max(0, (p - 0.65) / 0.35));
      const r = ef.radius * (1 + p * 0.3);
      ctx.globalAlpha = baseAlpha * 0.3;
      ctx.fillStyle = ef.color;
      ctx.beginPath();
      ctx.arc(ef.x, curY, r * 1.6, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = baseAlpha;
      ctx.beginPath();
      ctx.arc(ef.x, curY, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = ef.core || '#fff';
      ctx.beginPath();
      ctx.arc(ef.x, curY, ef.radius * 0.55, 0, Math.PI * 2);
      ctx.fill();
    } else if (ef.type === 'shield') {
      const rad = 34 + p * 46;
      const baseAlpha = Math.max(0, (1 - p) * 0.9);
      ctx.translate(ef.x, ef.y);
      ctx.strokeStyle = ef.color;
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (Math.PI / 3) * i - Math.PI / 6;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad * 0.62;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.globalAlpha = baseAlpha * 0.3;
      ctx.lineWidth = 10 * (1 - p * 0.5);
      ctx.stroke();

      ctx.globalAlpha = baseAlpha;
      ctx.lineWidth = 4 * (1 - p * 0.5);
      ctx.stroke();
    } else if (ef.type === 'aura') {
      const rad = 22 + p * 78;
      ctx.globalAlpha = Math.max(0, (1 - p) * 0.85);
      ctx.strokeStyle = ef.color;
      ctx.lineWidth = 5 * (1 - p);
      ctx.beginPath();
      ctx.arc(ef.x, ef.y, rad, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = ef.color2;
      ctx.lineWidth = 3 * (1 - p);
      ctx.beginPath();
      ctx.arc(ef.x, ef.y, rad * 0.65, 0, Math.PI * 2);
      ctx.stroke();
    } else if (ef.type === 'shatter') {
      ctx.globalAlpha = Math.max(0, 1 - p);
      ctx.fillStyle = ef.color;
      for (let i = 0; i < 8; i++) {
        const a = (Math.PI * 2 * i) / 8 + 0.25;
        const dist = 16 + p * 84;
        const sx = ef.x + Math.cos(a) * dist;
        const sy = ef.y + Math.sin(a) * dist;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(a + p * 4);
        ctx.beginPath();
        ctx.moveTo(0, -8);
        ctx.lineTo(6, 0);
        ctx.lineTo(0, 8);
        ctx.lineTo(-6, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  _tick(now) {
    const dt = Math.min(0.1, Math.max(0.001, (now - this.lastTime) / 1000));
    this.lastTime = now;

    const ctx = this.ctx;
    ctx.clearRect(0, 0, this.width, this.height);

    // Full-screen flash (Ultimates)
    if (this.flash) {
      this.flash.life -= dt;
      if (this.flash.life <= 0) {
        this.flash = null;
      } else {
        ctx.save();
        ctx.globalAlpha = (this.flash.life / this.flash.maxLife) * 0.34;
        ctx.fillStyle = this.flash.color;
        ctx.fillRect(0, 0, this.width, this.height);
        ctx.restore();
      }
    }

    // Signature spell effects
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const ef = this.effects[i];
      if (ef.delay && ef.delay > 0) {
        ef.delay -= dt;
        continue;
      }
      ef.life -= dt;
      if (ef.life <= 0) {
        this.effects.splice(i, 1);
        continue;
      }
      this._drawEffect(ctx, ef);
    }

    // Expanding rings
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt;
      if (r.life <= 0) {
        this.rings.splice(i, 1);
        continue;
      }
      const p = 1 - r.life / r.maxLife;
      ctx.save();
      ctx.globalAlpha = (1 - p) * 0.72;
      ctx.strokeStyle = r.color;
      ctx.lineWidth = 3.5 * (1 - p);
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius + (r.maxRadius - r.radius) * p, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Sparks
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vy += 190 * dt;
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Floating combat text
    for (let i = this.floats.length - 1; i >= 0; i--) {
      const f = this.floats[i];
      f.life -= dt;
      if (f.life <= 0) {
        this.floats.splice(i, 1);
        continue;
      }
      f.y += f.vy * dt;
      const alpha = Math.min(1, (f.life / f.maxLife) * 1.4);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.font = f.big
        ? '700 24px Cinzel, Georgia, serif'
        : '700 17px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(8, 7, 12, 0.94)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
      ctx.restore();
    }

    if (
      this.flash ||
      this.effects.length > 0 ||
      this.particles.length > 0 ||
      this.floats.length > 0 ||
      this.rings.length > 0
    ) {
      requestAnimationFrame((t) => this._tick(t));
    } else {
      this.running = false;
    }
  }
}
