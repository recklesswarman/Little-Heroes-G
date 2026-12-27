/**
 * BaseArcadeGame.js
 *
 * Shared base class for Starlight Arcade canvas mini-games.
 * Provides common canvas initialization, animation loop lifecycle,
 * pet avatar loading, scaled pointer coordinates, particle updates/rendering,
 * and rounded rectangle drawing helpers.
 *
 * Complies strictly with the Explorer Palette:
 * #09141e Midnight Slate, #10b981 Emerald, #00d2d3 Cyan, #f59e0b Solar Amber, #ffb961 Warm Amber.
 * ZERO pink or purple.
 */

import {
  applyCanvasAccessibility,
  bindCanvasKeydown,
  focusCanvasSafely
} from '../utils/canvasAccessibility.js';

export const ARCADE_DIFFICULTY_TIERS = Object.freeze(['easy', 'medium', 'hard']);

export function normalizeArcadeDifficulty(tier, fallbackToddlerMode = false) {
  if (typeof tier === 'string' && ARCADE_DIFFICULTY_TIERS.includes(tier)) {
    return tier;
  }
  return fallbackToddlerMode ? 'easy' : 'medium';
}

export class BaseArcadeGame {
  constructor(canvas, options = {}, config = {}) {
    this.canvas = canvas;
    this.ctx = (canvas && typeof canvas.getContext === 'function') ? canvas.getContext('2d') : null;
    this.options = options;
    this.pet = options.pet || { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' };
    this.difficulty = normalizeArcadeDifficulty(options.difficulty, Boolean(options.toddlerMode));
    this.toddlerMode = this.difficulty === 'easy';
    this.ariaLabel = options.ariaLabel || config.ariaLabel || 'Interactive Starlight Arcade game canvas';

    this.width = (canvas && canvas.width) || 640;
    this.height = (canvas && canvas.height) || 400;

    // Simulation timing
    this.running = false;
    this.paused = false;
    this.destroyed = false;
    this.animId = null;
    this.lastTime = 0;
    this.maxDt = typeof config.maxDt === 'number' ? config.maxDt : 0.1;
    this._pausedByVisibility = false;
    this._visibilityListenerAttached = false;

    // Shared visual state
    this.particles = [];
    this.petImage = null;

    // Shared keyboard listener cleanup
    this._keydownCleanup = null;

    this.loop = this.loop.bind(this);
    this._handleVisibilityChange = this._handleVisibilityChange.bind(this);
    this.configureCanvasAccessibility(this.ariaLabel);
    this.loadPetImage();
  }

  configureCanvasAccessibility(label) {
    if (label) this.ariaLabel = label;
    return applyCanvasAccessibility(this.canvas, {
      label: this.ariaLabel,
      role: 'application',
      tabIndex: 0
    });
  }

  focusCanvas() {
    return focusCanvasSafely(this.canvas);
  }

  bindKeyboard(handler, { target = null } = {}) {
    this.unbindKeyboard();
    const resolvedTarget = target || (typeof window !== 'undefined' ? window : this.canvas);
    this._keydownCleanup = bindCanvasKeydown(this.canvas, handler, { target: resolvedTarget });
    return this._keydownCleanup;
  }

  unbindKeyboard() {
    if (typeof this._keydownCleanup === 'function') {
      this._keydownCleanup();
      this._keydownCleanup = null;
    }
  }

  loadPetImage() {
    if (typeof window === 'undefined' || !this.pet) return;
    const src = this.pet.avatar || (this.pet.key ? `assets/pets/${this.pet.key}.webp` : null);
    if (src) {
      const img = new Image();
      img.src = src;
      img.onload = () => { this.petImage = img; };
      this.petImage = img;
    }
  }

  setDifficulty(tier) {
    this.difficulty = normalizeArcadeDifficulty(tier, false);
    this.toddlerMode = this.difficulty === 'easy';
    return this.difficulty;
  }

  setToddlerMode(enabled) {
    return this.setDifficulty(enabled ? 'easy' : 'medium');
  }

  unbindEvents() {
    this.unbindKeyboard();
  }

  getCanvasCoords(e) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = rect.width > 0 ? this.canvas.width / rect.width : 1;
    const scaleY = rect.height > 0 ? this.canvas.height / rect.height : 1;
    const clientX = e.clientX !== undefined ? e.clientX : (e.touches && e.touches[0] ? e.touches[0].clientX : 0);
    const clientY = e.clientY !== undefined ? e.clientY : (e.touches && e.touches[0] ? e.touches[0].clientY : 0);
    return {
      x: (clientX - rect.left) * scaleX,
      y: (clientY - rect.top) * scaleY
    };
  }

  _now() {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
      return performance.now();
    }
    return Date.now();
  }

  _cancelPendingFrame() {
    if (this.animId !== null) {
      if (typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(this.animId);
      }
      this.animId = null;
    }
  }

  _attachVisibilityListener() {
    if (this._visibilityListenerAttached) return;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this._handleVisibilityChange);
      this._visibilityListenerAttached = true;
    }
  }

  _detachVisibilityListener() {
    if (!this._visibilityListenerAttached) return;
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', this._handleVisibilityChange);
    }
    this._visibilityListenerAttached = false;
  }

  _handleVisibilityChange() {
    if (!this.running || this.destroyed || typeof document === 'undefined') return;
    if (document.hidden) {
      if (!this.paused) {
        this._pausedByVisibility = true;
        this.paused = true;
      }
      this._cancelPendingFrame();
    } else if (this._pausedByVisibility) {
      this._pausedByVisibility = false;
      this.resume();
    }
  }

  start() {
    this.running = true;
    this.paused = false;
    this._pausedByVisibility = false;
    this._cancelPendingFrame();
    this._attachVisibilityListener();
    if (typeof document !== 'undefined' && document.hidden) {
      this._pausedByVisibility = true;
      this.paused = true;
      return;
    }
    this.lastTime = this._now();
    if (typeof requestAnimationFrame !== 'undefined') {
      this.animId = requestAnimationFrame(this.loop);
    }
  }

  pause() {
    this.paused = true;
    this._pausedByVisibility = false;
    this._cancelPendingFrame();
  }

  resume() {
    if (this.paused && this.running && !this.destroyed) {
      if (typeof document !== 'undefined' && document.hidden) {
        this._pausedByVisibility = true;
        return;
      }
      this.paused = false;
      this._pausedByVisibility = false;
      this.lastTime = this._now();
      if (this.animId === null && typeof requestAnimationFrame !== 'undefined') {
        this.animId = requestAnimationFrame(this.loop);
      }
    }
  }

  resetLoop() {
    this.running = true;
    this.paused = false;
    this._pausedByVisibility = false;
    this._cancelPendingFrame();
    this._attachVisibilityListener();
    if (typeof this.options?.onScoreUpdate === 'function') {
      this.options.onScoreUpdate(0);
    }
    if (typeof document !== 'undefined' && document.hidden) {
      this._pausedByVisibility = true;
      this.paused = true;
      return;
    }
    this.lastTime = this._now();
    if (typeof requestAnimationFrame !== 'undefined') {
      this.animId = requestAnimationFrame(this.loop);
    }
  }

  destroy() {
    this.running = false;
    this.destroyed = true;
    this._pausedByVisibility = false;
    this._cancelPendingFrame();
    this._detachVisibilityListener();
    this.unbindEvents();
    this.unbindKeyboard();
  }

  loop(timestamp) {
    this.animId = null;
    if (!this.running || this.destroyed) return;
    if (this.paused) return;
    if (typeof document !== 'undefined' && document.hidden) {
      this._pausedByVisibility = true;
      this.paused = true;
      return;
    }

    const dt = Math.max(0, Math.min((timestamp - this.lastTime) / 1000, this.maxDt));
    this.lastTime = timestamp;

    this.update(dt);
    this.render();

    if (this.running && !this.destroyed && !this.paused && typeof requestAnimationFrame !== 'undefined') {
      this.animId = requestAnimationFrame(this.loop);
    }
  }

  updateParticles(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      p.alpha = Math.max(0, p.life / 0.5);
      if (p.life <= 0) {
        this.particles.splice(i, 1);
      }
    }
  }

  renderParticles(ctx) {
    this.particles.forEach(p => {
      ctx.save();
      ctx.globalAlpha = p.alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  roundRect(ctx, x, y, width, height, radius = 8, fill = true, stroke = true) {
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
    if (fill) ctx.fill();
    if (stroke) ctx.stroke();
  }

  renderHudPill(ctx, {
    x = 16,
    y = 12,
    width = 120,
    height = 32,
    radius = 10,
    fillStyle = 'rgba(9, 20, 30, 0.8)',
    strokeStyle = '#00d2d3',
    lineWidth = 1.5,
    text = '',
    textX = null,
    textY = null,
    textColor = '#ffb961',
    font = 'bold 14px "Plus Jakarta Sans", sans-serif',
    textAlign = 'left'
  } = {}) {
    ctx.fillStyle = fillStyle;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    this.roundRect(ctx, x, y, width, height, radius, true, true);

    if (text !== '' && text !== null && text !== undefined) {
      ctx.fillStyle = textColor;
      ctx.font = font;
      ctx.textAlign = textAlign;
      ctx.textBaseline = 'middle';
      const resolvedTextX = typeof textX === 'number'
        ? textX
        : (textAlign === 'center' ? x + width / 2 : (textAlign === 'right' ? x + width - 12 : x + 12));
      const resolvedTextY = typeof textY === 'number' ? textY : y + height / 2;
      ctx.fillText(text, resolvedTextX, resolvedTextY);
    }
  }

  renderTopHud(ctx, {
    scoreText,
    scorePill = {},
    centerPill = null,
    centerLabel = null,
    rightText = '',
    rightColor = '#10b981',
    rightFont = 'bold 12px "Plus Jakarta Sans", sans-serif',
    rightY = null,
    rightMargin = 20
  } = {}) {
    ctx.save();

    const pillConfig = {
      x: 16,
      y: 12,
      width: 120,
      height: 32,
      radius: 10,
      fillStyle: 'rgba(9, 20, 30, 0.8)',
      strokeStyle: '#00d2d3',
      lineWidth: 1.5,
      textColor: '#ffb961',
      font: 'bold 14px "Plus Jakarta Sans", sans-serif',
      textAlign: 'left',
      ...scorePill
    };

    const resolvedScoreText = scoreText !== undefined
      ? scoreText
      : (pillConfig.text !== undefined ? pillConfig.text : `⭐ ${this.score ?? 0}`);
    const defaultBaselineY = pillConfig.y + pillConfig.height / 2;

    this.renderHudPill(ctx, {
      ...pillConfig,
      text: resolvedScoreText
    });

    if (centerPill) {
      const centerWidth = centerPill.width ?? 110;
      const centerHeight = centerPill.height ?? pillConfig.height;
      this.renderHudPill(ctx, {
        x: this.width / 2 - centerWidth / 2,
        y: pillConfig.y,
        width: centerWidth,
        height: centerHeight,
        radius: 10,
        fillStyle: 'rgba(9, 20, 30, 0.8)',
        strokeStyle: '#00d2d3',
        lineWidth: 1.5,
        textColor: '#00d2d3',
        font: 'bold 15px "Plus Jakarta Sans", sans-serif',
        textAlign: 'center',
        ...centerPill
      });
    } else if (centerLabel && centerLabel.text) {
      ctx.fillStyle = centerLabel.color || '#ffb961';
      ctx.font = centerLabel.font || 'bold 12px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = centerLabel.textAlign || 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        centerLabel.text,
        typeof centerLabel.x === 'number' ? centerLabel.x : this.width / 2,
        typeof centerLabel.y === 'number' ? centerLabel.y : defaultBaselineY
      );
    }

    if (rightText) {
      ctx.fillStyle = rightColor;
      ctx.font = rightFont;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        rightText,
        this.width - rightMargin,
        typeof rightY === 'number' ? rightY : defaultBaselineY
      );
    }

    ctx.restore();
  }
}
