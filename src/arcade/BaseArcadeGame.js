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

export class BaseArcadeGame {
  constructor(canvas, options = {}, config = {}) {
    this.canvas = canvas;
    this.ctx = (canvas && typeof canvas.getContext === 'function') ? canvas.getContext('2d') : null;
    this.options = options;
    this.pet = options.pet || { id: '1', name: 'Rex', color: '#10b981', emoji: '🦖' };
    this.toddlerMode = Boolean(options.toddlerMode);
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

    // Shared visual state
    this.particles = [];
    this.petImage = null;

    // Shared keyboard listener cleanup
    this._keydownCleanup = null;

    this.loop = this.loop.bind(this);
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

  setToddlerMode(enabled) {
    this.toddlerMode = Boolean(enabled);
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

  start() {
    this.running = true;
    this.paused = false;
    this.lastTime = performance.now();
    this.animId = requestAnimationFrame(this.loop);
  }

  pause() {
    this.paused = true;
  }

  resume() {
    if (this.paused && this.running) {
      this.paused = false;
      this.lastTime = performance.now();
      this.animId = requestAnimationFrame(this.loop);
    }
  }

  resetLoop() {
    this.running = true;
    this.paused = false;
    this.lastTime = performance.now();
    if (this.animId) cancelAnimationFrame(this.animId);
    this.animId = requestAnimationFrame(this.loop);
  }

  destroy() {
    this.running = false;
    this.destroyed = true;
    if (this.animId) {
      cancelAnimationFrame(this.animId);
      this.animId = null;
    }
    this.unbindEvents();
    this.unbindKeyboard();
  }

  loop(timestamp) {
    if (!this.running || this.destroyed) return;
    if (this.paused) return;

    const dt = Math.min((timestamp - this.lastTime) / 1000, this.maxDt);
    this.lastTime = timestamp;

    this.update(dt);
    this.render();

    this.animId = requestAnimationFrame(this.loop);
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
}
