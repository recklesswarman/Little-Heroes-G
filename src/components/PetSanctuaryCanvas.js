/**
 * PetSanctuaryCanvas.js
 * 
 * High-performance 3D Canvas Engine for the 3D Hero Pet Sanctuary & Playpark
 * Features:
 * - Living 3D Sanctuary Habitat: Floating meadow island, warm bubble lagoon pond,
 *   solar orange picnic blanket, and starlight evolution pedestal.
 * - Skeletal Procedural 3D Creature Engine supporting 6 archetypes:
 *   (Dino, Dragon, Beast, Aquatic, Robot, Mystic) with squash-and-stretch physics.
 * - Real-Time 360° Touch Orbit Turntable with inertial glide.
 * - Micro-interactions: Head scratch purrs, belly tickle backflips, and joyful cheers.
 * - Dynamic 3D Forged Gear Attachment (Helmets, Wings, Greaves, Shields).
 * - Roaming background companion pets playing in the distance.
 */

import { store } from '../state/store.js';
import { getPetArchetype, PETS_DATABASE, getPetById } from '../data/petsData.js';
import { sanitizeAvatarUrl, sanitizeHexColor } from '../state/petProfileResolver.js';
import { Sound } from '../audio/sfx.js';
import { createCanvasAnimationLoop } from '../utils/canvasAnimationLoop.js';
import { applyCanvasAccessibility, bindCanvasKeydown } from '../utils/canvasAccessibility.js';
import { announceStatus } from '../utils/liveAnnouncer.js';
import { getCappedDpr, createOffscreenCanvas, drawSpriteCentered } from '../utils/offscreenSpriteCache.js';

const PET_SANCTUARY_STORE_SLICES = Object.freeze([
  'pets',
  'pet_sanctuary',
  'heroes',
  'parent_studio',
  'custom_studio',
  'gear',
  'inventory'
]);

const MAX_PLACEHOLDER_SPRITES = 32;

// All 24 pet figurine images plus custom pet avatars in a static memory cache, filled when a sanctuary is drawn.
// (It used to run when this module loaded, which downloaded every pet picture on every screen of the app.)
const PET_SPRITE_CACHE = new Map();
let petSpritesRequested = false;

function cachePetSprite(src) {
  if (!src || PET_SPRITE_CACHE.has(src)) return;
  const img = new Image();
  img.src = src;
  PET_SPRITE_CACHE.set(src, img);
}

export function preloadPetSprites() {
  if (typeof window === 'undefined') return;
  if (!petSpritesRequested) {
    petSpritesRequested = true;
    PETS_DATABASE.forEach((pet) => {
      const src = sanitizeAvatarUrl(pet.avatar) || `assets/pets/${pet.key || 'rex'}.webp`;
      cachePetSprite(src);
    });
  }
  const customPets = store.getState?.()?.customPets;
  if (Array.isArray(customPets)) {
    customPets.forEach((pet) => {
      const safeSrc = sanitizeAvatarUrl(pet?.avatar);
      if (safeSrc) {
        cachePetSprite(safeSrc);
      }
    });
  }
}

export class PetSanctuaryCanvas {
  constructor(container, options = {}) {
    preloadPetSprites();
    this.container = container;
    this.options = options;
    const activePet = store.getActivePet();
    this.petId = String(options.petId || (activePet ? activePet.id : '1'));
    
    // Engine Dimensions
    this.width = 600;
    this.height = 480;
    this.canvas = null;
    this.ctx = null;
    this.isDestroyed = false;
    this._keydownCleanup = null;
    this._tickleIntervalId = null;
    this._storeUnsubscribe = null;

    // Cached Store Snapshot, Gradients & Offscreen Layers
    this._petSnapshot = null;
    this._backdropSprite = null;
    this._backdropWidth = 0;
    this._backdropHeight = 0;
    this._backdropDpr = 1;
    this._sprites = null;
    this._spritesDpr = 0;
    this._placeholderSprites = new Map();
    this._gradCtx = null;
    this._grassGrad = null;
    this._waterGrad = null;
    this._skyGrad = null;
    this._skyGradHeight = 0;

    // Simulation Timing & Animation Clock
    this.clock = 0;
    this.animationLoop = createCanvasAnimationLoop({
      maxDt: 0.1,
      unit: 'seconds',
      pauseOnReducedMotion: true,
      onFrame: (dt) => {
        if (this.isDestroyed) return;
        this.update(dt);
        this.render();
      },
      onStaticFrame: () => {
        if (this.isDestroyed) return;
        this.petY = 0;
        this.petHeadRot = 0;
        this.render();
      }
    });

    // Turntable Orbit Camera State
    this.rotY = 0;
    this.targetRotY = 0;
    this.rotVelocity = 0.003;
    this.isDragging = false;
    this.dragStartX = 0;
    this.dragStartRotY = 0;

    // Pet Physics & Skeletal Animation State
    this.petX = 0;
    this.petY = 0;
    this.petScaleX = 1.0;
    this.petScaleY = 1.0;
    this.petHeadRot = 0;
    this.petTailAngle = 0;
    this.isPettingHead = false;
    this.isTickled = false;
    this.flipProgress = 0;

    // Interactive Particle Systems
    this.floatingBubbles = [];
    this.starlightSparks = [];
    this.floatingHearts = [];

    // Initialize Component
    this._refreshStoreSnapshot();
    if (typeof store.subscribe === 'function') {
      this._storeUnsubscribe = store.subscribe(() => {
        if (this.isDestroyed) return;
        this._refreshStoreSnapshot();
        this.renderIfPaused();
      }, PET_SANCTUARY_STORE_SLICES);
    }
    this.initCanvas();
    this.initPondBubbles();
    this.initStarlightSparks();
    this.bindEvents();
    this.startLoop();
  }

  _refreshStoreSnapshot() {
    const petId = this.petId || store.getActivePet()?.id || '1';
    const activePet = (store.getPet ? store.getPet(petId) : getPetById(petId))
      || store.getActivePet()
      || { id: petId, name: 'Rex', archetype: 'dino', color: '#2ecc71' };
    const archetype = getPetArchetype(activePet);
    const resolvedId = String(activePet.id || petId);
    const isPearly = store.getPearlyGleamStatus ? Boolean(store.getPearlyGleamStatus(activePet.id)) : false;
    const gearMap = this.options.gear
      || (typeof store.getEquippedPetStudioGear === 'function' ? store.getEquippedPetStudioGear(resolvedId) : null)
      || {};
    this._petSnapshot = {
      petId: resolvedId,
      activePet,
      archetype,
      isPearly,
      gearMap
    };
    return this._petSnapshot;
  }

  _ensureGradientCache(ctx) {
    if (!ctx) return;
    if (this._gradCtx !== ctx) {
      this._gradCtx = ctx;
      this._grassGrad = typeof ctx.createRadialGradient === 'function'
        ? ctx.createRadialGradient(0, 0, 40, 0, 0, 240)
        : '#1d7340';
      if (this._grassGrad && typeof this._grassGrad.addColorStop === 'function') {
        this._grassGrad.addColorStop(0, '#2ecc71');
        this._grassGrad.addColorStop(0.6, '#1d7340');
        this._grassGrad.addColorStop(1, '#124828');
      }

      this._waterGrad = typeof ctx.createRadialGradient === 'function'
        ? ctx.createRadialGradient(0, 0, 10, 0, 0, 65)
        : '#00d2d3';
      if (this._waterGrad && typeof this._waterGrad.addColorStop === 'function') {
        this._waterGrad.addColorStop(0, '#48dbfb');
        this._waterGrad.addColorStop(0.8, '#00d2d3');
        this._waterGrad.addColorStop(1, '#008889');
      }
      this._skyGrad = null;
      this._skyGradHeight = 0;
    }

    if (!this._backdropSprite && (this._skyGrad === null || this._skyGradHeight !== this.height)) {
      this._skyGradHeight = this.height;
      this._skyGrad = typeof ctx.createLinearGradient === 'function'
        ? ctx.createLinearGradient(0, 0, 0, this.height)
        : '#09141e';
      if (this._skyGrad && typeof this._skyGrad.addColorStop === 'function') {
        this._skyGrad.addColorStop(0, '#050f18');
        this._skyGrad.addColorStop(0.55, '#09141e');
        this._skyGrad.addColorStop(1, '#0e1c28');
      }
    }
  }

  _drawBatchedBlueprintGrid(targetCtx, w, h) {
    targetCtx.strokeStyle = 'rgba(46, 204, 113, 0.04)';
    targetCtx.lineWidth = 1;
    targetCtx.beginPath();
    for (let x = 0; x < w; x += 36) {
      targetCtx.moveTo(x, 0);
      targetCtx.lineTo(x, h);
    }
    for (let y = 0; y < h; y += 36) {
      targetCtx.moveTo(0, y);
      targetCtx.lineTo(w, y);
    }
    targetCtx.stroke();
  }

  _rebuildBackdropCache(dpr = getCappedDpr()) {
    const w = this.width || 600;
    const h = this.height || 480;
    this._backdropWidth = w;
    this._backdropHeight = h;
    this._backdropDpr = dpr;
    this._backdropSprite = createOffscreenCanvas(w, h, dpr, (octx, width, height) => {
      const skyGrad = typeof octx.createLinearGradient === 'function'
        ? octx.createLinearGradient(0, 0, 0, height)
        : '#09141e';
      if (skyGrad && typeof skyGrad.addColorStop === 'function') {
        skyGrad.addColorStop(0, '#050f18');
        skyGrad.addColorStop(0.55, '#09141e');
        skyGrad.addColorStop(1, '#0e1c28');
      }
      octx.fillStyle = skyGrad;
      octx.fillRect(0, 0, width, height);
      this._drawBatchedBlueprintGrid(octx, width, height);
    });
  }

  _ensureSpriteCaches(dpr = getCappedDpr()) {
    if (this._sprites && this._spritesDpr === dpr) return this._sprites;
    if (this._spritesDpr !== dpr && this._placeholderSprites) {
      this._placeholderSprites.clear();
    }
    this._spritesDpr = dpr;

    const crystal = createOffscreenCanvas(80, 92, dpr, (octx, w, h) => {
      octx.translate(w * 0.5, h * 0.5);
      octx.fillStyle = '#00d2d3';
      octx.shadowColor = '#48dbfb';
      octx.shadowBlur = 18;
      octx.beginPath();
      octx.moveTo(0, -18);
      octx.lineTo(12, 0);
      octx.lineTo(0, 18);
      octx.lineTo(-12, 0);
      octx.closePath();
      octx.fill();
    });

    const pearlyAura = createOffscreenCanvas(212, 226, dpr, (octx, w, h) => {
      octx.translate(w * 0.5, h * 0.5);
      octx.strokeStyle = '#48dbfb';
      octx.lineWidth = 3;
      octx.shadowColor = '#00d2d3';
      octx.shadowBlur = 25;
      octx.beginPath();
      octx.ellipse(0, 0, 68, 75, 0, 0, Math.PI * 2);
      octx.stroke();
    });

    const gearMask = createOffscreenCanvas(84, 72, dpr, (octx, w, h) => {
      octx.translate(w * 0.5, h * 0.5);
      octx.fillStyle = '#f39c12';
      octx.strokeStyle = '#ffb961';
      octx.lineWidth = 2.5;
      octx.shadowColor = '#f1c40f';
      octx.shadowBlur = 10;
      octx.beginPath();
      octx.arc(0, 0, 22, Math.PI * 1.1, Math.PI * 1.9);
      octx.stroke();

      octx.fillStyle = '#00d2d3';
      octx.beginPath();
      octx.arc(-11, 4, 7, 0, Math.PI * 2);
      octx.arc(11, 4, 7, 0, Math.PI * 2);
      octx.fill();
      octx.strokeStyle = '#ffffff';
      octx.lineWidth = 1.5;
      octx.stroke();
    });

    const gearCapeGlow = createOffscreenCanvas(148, 108, dpr, (octx, w) => {
      octx.translate(w * 0.5, 22);
      octx.fillStyle = 'rgba(231, 76, 60, 0.35)';
      octx.shadowColor = '#e74c3c';
      octx.shadowBlur = 12;
      octx.beginPath();
      octx.moveTo(-28, 0);
      octx.quadraticCurveTo(-52, 25, -42, 60);
      octx.lineTo(-24, 45);
      octx.closePath();
      octx.fill();

      octx.beginPath();
      octx.moveTo(28, 0);
      octx.quadraticCurveTo(52, 25, 42, 60);
      octx.lineTo(24, 45);
      octx.closePath();
      octx.fill();
    });
    if (gearCapeGlow) {
      gearCapeGlow.anchorY = 22;
    }

    const gearArmor = createOffscreenCanvas(68, 60, dpr, (octx, w, h) => {
      octx.translate(w * 0.5, h * 0.5);
      octx.fillStyle = '#34495e';
      octx.strokeStyle = '#00d2d3';
      octx.lineWidth = 2;
      octx.shadowColor = '#00d2d3';
      octx.shadowBlur = 8;
      octx.beginPath();
      octx.ellipse(0, 0, 16, 12, 0, 0, Math.PI * 2);
      octx.fill();
      octx.stroke();

      octx.shadowBlur = 0;
      octx.fillStyle = '#f1c40f';
      octx.beginPath();
      octx.arc(0, 0, 4, 0, Math.PI * 2);
      octx.fill();
    });

    const gearBoots = createOffscreenCanvas(96, 44, dpr, (octx, w) => {
      octx.translate(w * 0.5, 18);
      octx.fillStyle = '#2ecc71';
      octx.strokeStyle = '#54e98a';
      octx.lineWidth = 2;
      octx.shadowColor = '#2ecc71';
      octx.shadowBlur = 8;
      octx.beginPath();
      if (typeof octx.roundRect === 'function') {
        octx.roundRect(-30, 0, 16, 8, 4);
        octx.roundRect(14, 0, 16, 8, 4);
      } else {
        octx.rect(-30, 0, 16, 8);
        octx.rect(14, 0, 16, 8);
      }
      octx.fill();
      octx.stroke();
    });
    if (gearBoots) {
      gearBoots.anchorY = 18;
    }

    this._sprites = {
      crystal,
      pearlyAura,
      gearMask,
      gearCapeGlow,
      gearArmor,
      gearBoots
    };
    return this._sprites;
  }

  _getPlaceholderSprite(color, emoji) {
    if (!this._placeholderSprites) return null;
    const key = `${color}|${emoji}`;
    if (this._placeholderSprites.has(key)) {
      return this._placeholderSprites.get(key);
    }
    if (this._placeholderSprites.size >= MAX_PLACEHOLDER_SPRITES) {
      const oldestKey = this._placeholderSprites.keys().next().value;
      this._placeholderSprites.delete(oldestKey);
    }
    const dpr = this._spritesDpr || getCappedDpr();
    const sprite = createOffscreenCanvas(144, 144, dpr, (octx, w, h) => {
      octx.translate(w * 0.5, h * 0.5);
      octx.fillStyle = color;
      octx.shadowColor = '#00d2d3';
      octx.shadowBlur = 15;
      octx.beginPath();
      octx.arc(0, 0, 48, 0, Math.PI * 2);
      octx.fill();
      octx.shadowBlur = 0;
      octx.fillStyle = '#ffffff';
      octx.font = '36px sans-serif';
      octx.textAlign = 'center';
      octx.fillText(emoji, 0, 13);
    });
    this._placeholderSprites.set(key, sprite);
    return sprite;
  }

  initCanvas() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'w-full h-full block cursor-grab active:cursor-grabbing select-none';
    applyCanvasAccessibility(this.canvas, {
      label: '3D Pet Sanctuary stage. Use Left and Right Arrow keys to rotate your companion, and Enter or Space to give a head scratch.'
    });
    this.container.innerHTML = '';
    this.container.appendChild(this.canvas);
    this.ctx = (typeof this.canvas.getContext === 'function') ? this.canvas.getContext('2d') : null;
    this.handleResize();
  }

  handleResize() {
    if (!this.canvas || !this.container) return;
    const rect = (typeof this.container.getBoundingClientRect === 'function')
      ? this.container.getBoundingClientRect()
      : { width: this.container.clientWidth || 600, height: this.container.clientHeight || 480 };
    const dpr = getCappedDpr();
    this.width = rect.width || 600;
    this.height = rect.height || 480;
    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;

    if (this.ctx && typeof this.ctx.resetTransform === 'function') {
      this.ctx.resetTransform();
      this.ctx.scale(dpr, dpr);
    }
    this._rebuildBackdropCache(dpr);
    this._ensureSpriteCaches(dpr);
    this._ensureGradientCache(this.ctx);
    this.renderIfPaused();
  }

  initPondBubbles() {
    this.floatingBubbles = [];
    for (let i = 0; i < 14; i++) {
      this.floatingBubbles.push({
        x: (Math.random() - 0.5) * 110 - 130,
        y: Math.random() * 40 + 70,
        radius: Math.random() * 8 + 6,
        speedY: Math.random() * 0.8 + 0.6,
        phase: Math.random() * Math.PI * 2,
        color: 'rgba(224, 251, 252, 0.75)'
      });
    }
  }

  initStarlightSparks() {
    this.starlightSparks = [];
    for (let i = 0; i < 22; i++) {
      this.starlightSparks.push({
        x: (Math.random() - 0.5) * (this.width * 0.8),
        y: Math.random() * (this.height * 0.7) + 50,
        vx: (Math.random() - 0.5) * 0.3,
        vy: -Math.random() * 0.4 - 0.2,
        radius: Math.random() * 2.5 + 1.2,
        color: ['#00d2d3', '#54e98a', '#ffb961', '#ffffff'][Math.floor(Math.random() * 4)],
        life: Math.random() * 3 + 1
      });
    }
  }

  bindEvents() {
    if (!this.canvas) return;

    this._onPointerDown = (e) => {
      this.isDragging = true;
      this.dragStartX = e.clientX || (e.touches && e.touches[0]?.clientX) || 0;
      this.dragStartRotY = this.rotY;
    };

    this._onPointerMove = (e) => {
      if (!this.isDragging) return;
      const currentX = e.clientX || (e.touches && e.touches[0]?.clientX) || this.dragStartX;
      const deltaX = currentX - this.dragStartX;
      this.targetRotY = this.dragStartRotY + deltaX * 0.008;
      if (!this.isRunning && !this.isDestroyed) {
        this.rotY = this.targetRotY;
        this.render();
      }
    };

    this._onPointerUp = (e) => {
      if (this.isDragging) {
        const currentX = e.clientX || (e.changedTouches && e.changedTouches[0]?.clientX) || this.dragStartX;
        const deltaX = Math.abs(currentX - this.dragStartX);
        if (deltaX < 5) {
          // Tap detected! Inspect tap coordinates for head scratch or belly tickle
          this.handleTapInteraction(e);
        }
      }
      this.isDragging = false;
    };

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    this.canvas.addEventListener('pointermove', this._onPointerMove);
    this.canvas.addEventListener('pointerup', this._onPointerUp);

    this._onKeyDown = (e) => {
      const key = e.key;
      const code = e.code;
      if (key === 'ArrowLeft' || code === 'ArrowLeft') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        this.rotateBy(-Math.PI / 6);
      } else if (key === 'ArrowRight' || code === 'ArrowRight') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        this.rotateBy(Math.PI / 6);
      } else if (key === 'Enter' || code === 'Enter' || key === ' ' || code === 'Space') {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        this.triggerHeadScratch();
      }
    };
    this._keydownCleanup = bindCanvasKeydown(this.canvas, this._onKeyDown, { target: this.canvas });

    this._resizeHandler = () => this.handleResize();
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', this._resizeHandler);
    }
  }

  rotateBy(deltaRadians = Math.PI / 6) {
    if (this.isDestroyed || !Number.isFinite(deltaRadians)) return;
    this.targetRotY += deltaRadians;
    if (!this.isRunning && !this.isDestroyed) {
      this.rotY = this.targetRotY;
      this.render();
    }
    announceStatus(deltaRadians < 0 ? 'Rotated companion left' : 'Rotated companion right');
  }

  handleTapInteraction(e) {
    const rect = (typeof this.canvas.getBoundingClientRect === 'function')
      ? this.canvas.getBoundingClientRect()
      : { left: 0, top: 0, width: this.width, height: this.height };
    const clickX = (e.clientX || 0) - rect.left;
    const clickY = (e.clientY || 0) - rect.top;

    const centerX = this.width * 0.5;
    const centerY = this.height * 0.55;

    // Pet Head Bounds
    if (Math.hypot(clickX - centerX, clickY - (centerY - 60)) < 45) {
      this.triggerHeadScratch();
      return;
    }

    // Pet Belly Bounds
    if (Math.hypot(clickX - centerX, clickY - centerY) < 55) {
      this.triggerBellyTickle();
      return;
    }

    // Generic friendly cheer
    this.triggerCheer();
  }

  triggerHeadScratch() {
    this.isPettingHead = true;
    if (typeof Sound?.bloop === 'function') Sound.bloop();
    else if (typeof Sound?.tap === 'function') Sound.tap();

    // Spawn 5 floating hearts
    for (let i = 0; i < 5; i++) {
      this.floatingHearts.push({
        x: this.width * 0.5 + (Math.random() - 0.5) * 50,
        y: this.height * 0.45,
        vy: -Math.random() * 2 - 1.5,
        vx: (Math.random() - 0.5) * 1.5,
        size: Math.random() * 8 + 14,
        alpha: 1.0
      });
    }

    // Award +5 Bond XP
    const hero = store.getState().selectedHero;
    const petId = hero?.activePetId || '2';
    const sanct = store.getPetSanctuaryState();
    if (sanct.petBondMap[petId]) {
      sanct.petBondMap[petId].xp = (sanct.petBondMap[petId].xp || 0) + 5;
      store.saveState();
    }

    announceStatus('Head scratch! +5 Bond XP');

    this.renderIfPaused();
    setTimeout(() => {
      this.isPettingHead = false;
      this.renderIfPaused();
    }, 800);
  }

  triggerBellyTickle() {
    if (this.isTickled) return;
    this.isTickled = true;
    this.flipProgress = 0;
    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    else if (typeof Sound?.sparkle === 'function') Sound.sparkle();

    // Spawn 8 starburst sparkles
    for (let i = 0; i < 8; i++) {
      this.starlightSparks.push({
        x: this.width * 0.5,
        y: this.height * 0.55,
        vx: (Math.random() - 0.5) * 5,
        vy: (Math.random() - 0.5) * 5,
        radius: Math.random() * 4 + 2,
        color: '#ffb961',
        life: 1.2
      });
    }

    if (this._tickleIntervalId !== null) {
      clearInterval(this._tickleIntervalId);
      this._tickleIntervalId = null;
    }
    this.renderIfPaused();
    this._tickleIntervalId = setInterval(() => {
      if (this.isDestroyed) {
        if (this._tickleIntervalId !== null) {
          clearInterval(this._tickleIntervalId);
          this._tickleIntervalId = null;
        }
        return;
      }
      this.flipProgress += 0.12;
      if (this.flipProgress >= Math.PI * 2) {
        if (this._tickleIntervalId !== null) {
          clearInterval(this._tickleIntervalId);
          this._tickleIntervalId = null;
        }
        this.flipProgress = 0;
        this.isTickled = false;
        this.renderIfPaused();
      }
    }, 16);
  }

  triggerCheer() {
    // Joyful hop
    this.petScaleY = 0.85;
    this.petScaleX = 1.15;
    this.renderIfPaused();
    setTimeout(() => {
      this.petScaleY = 1.15;
      this.petScaleX = 0.9;
      this.renderIfPaused();
      setTimeout(() => {
        this.petScaleY = 1.0;
        this.petScaleX = 1.0;
        this.renderIfPaused();
      }, 150);
    }, 120);
  }

  get isRunning() {
    return this.animationLoop.isRunning;
  }

  get rafId() {
    return this.animationLoop.rafId;
  }

  get animId() {
    return this.animationLoop.rafId;
  }

  get lastTimestamp() {
    return this.animationLoop.lastTimestamp;
  }

  renderIfPaused() {
    if (this.animationLoop && !this.isRunning && !this.isDestroyed) {
      this.render();
    }
  }

  startLoop() {
    if (this.isDestroyed) return;
    this.animationLoop.start();
  }

  stopLoop() {
    this.animationLoop.stop();
  }

  update(dt) {
    this.clock += dt;

    // 1. Smooth Orbit Rotation
    if (!this.isDragging) {
      this.targetRotY += this.rotVelocity * 0.5;
    }
    this.rotY += (this.targetRotY - this.rotY) * 0.08;

    // 2. Pet Gentle Breathing & Tail Wag
    this.petHeadRot = Math.sin(this.clock * 2) * 0.06;
    this.petTailAngle = Math.sin(this.clock * 4) * 0.25;

    // 3. Update Pond Bubbles
    for (const b of this.floatingBubbles) {
      b.y -= b.speedY;
      b.x += Math.sin(this.clock * 2 + b.phase) * 0.3;
      if (b.y < -30) {
        b.y = 80;
      }
    }

    // 4. Update Starlight Sparks
    for (let i = this.starlightSparks.length - 1; i >= 0; i--) {
      const sp = this.starlightSparks[i];
      sp.x += sp.vx;
      sp.y += sp.vy;
      sp.life -= dt * 0.8;
      if (sp.life <= 0 || sp.y < 0) {
        sp.y = this.height * 0.8;
        sp.life = 2.5;
      }
    }

    // 5. Update Floating Hearts
    for (let i = this.floatingHearts.length - 1; i >= 0; i--) {
      const h = this.floatingHearts[i];
      h.y += h.vy;
      h.x += h.vx;
      h.alpha -= dt * 1.2;
      if (h.alpha <= 0) {
        this.floatingHearts.splice(i, 1);
      }
    }
  }

  render() {
    const ctx = this.ctx;
    if (!ctx) return;

    const w = this.width;
    const h = this.height;
    const snapshot = this._petSnapshot || this._refreshStoreSnapshot();
    const { activePet, archetype, isPearly, gearMap } = snapshot;

    this._ensureGradientCache(ctx);
    const sprites = this._sprites || this._ensureSpriteCaches(this._backdropDpr || getCappedDpr());

    // =========================================================================
    // 1. SKY DOME GRADIENT & ATMOSPHERIC STARLIGHT
    // =========================================================================
    if (this._backdropSprite && this._backdropSprite.canvas) {
      ctx.drawImage(this._backdropSprite.canvas, 0, 0, w, h);
    } else {
      ctx.fillStyle = this._skyGrad || '#09141e';
      ctx.fillRect(0, 0, w, h);
      this._drawBatchedBlueprintGrid(ctx, w, h);
    }

    // Starlight Spores drifting upward
    for (const sp of this.starlightSparks) {
      ctx.fillStyle = sp.color;
      ctx.globalAlpha = Math.min(1.0, sp.life);
      ctx.beginPath();
      ctx.arc(w * 0.5 + sp.x, sp.y, sp.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;

    // =========================================================================
    // 2. 3D FLOATING MEADOW SANCTUARY ISLAND (ROTATING TURNTABLE)
    // =========================================================================
    ctx.save();
    ctx.translate(w * 0.5, h * 0.65);

    // Island Turntable Rotation Factor
    const cosR = Math.cos(this.rotY);
    const sinR = Math.sin(this.rotY);

    // Dark Slate Island Underbelly
    ctx.fillStyle = '#121d26';
    ctx.strokeStyle = '#2b3640';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(0, 45, 230, 85, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Rich Emerald Meadow Grass Disk
    ctx.fillStyle = this._grassGrad || '#1d7340';
    ctx.strokeStyle = '#54e98a';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(0, 0, 240, 80, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Grassy Mounds (Tactile rolling hills)
    ctx.fillStyle = '#27ae60';
    ctx.beginPath();
    ctx.ellipse(-140 * cosR, -25, 55, 32, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.beginPath();
    ctx.ellipse(145 * cosR, -28, 65, 38, 0, 0, Math.PI * 2);
    ctx.fill();

    // =========================================================================
    // 3. SANCTUARY HABITAT FIXTURES (LAGOON, PICNIC, STARLIGHT ALTAR)
    // =========================================================================
    // 3a. Warm Bubble Lagoon Pond (Left Side)
    const pondX = -130 * cosR;
    const pondY = 15;
    ctx.save();
    ctx.translate(pondX, pondY);
    
    // Stone Rim
    ctx.fillStyle = '#2b3640';
    ctx.beginPath();
    ctx.ellipse(0, 0, 75, 38, 0, 0, Math.PI * 2);
    ctx.fill();

    // Glowing Cyan Water Surface
    ctx.fillStyle = this._waterGrad || '#00d2d3';
    ctx.beginPath();
    ctx.ellipse(0, -2, 68, 32, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rising Lagoon Bubbles
    for (const b of this.floatingBubbles) {
      ctx.fillStyle = b.color;
      ctx.beginPath();
      ctx.arc(b.x + 130, b.y - 70, b.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // 3b. Solar Orange Picnic Blanket & Fruit Basket (Right Side)
    const picnicX = 130 * cosR;
    const picnicY = 20;
    ctx.save();
    ctx.translate(picnicX, picnicY);
    ctx.rotate(0.15 * cosR);

    // Blanket Rect
    ctx.fillStyle = '#f39c12';
    ctx.strokeStyle = '#ffb961';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(-45, -24, 90, 48, 8);
    ctx.fill();
    ctx.stroke();

    // Blanket Checker Stripes
    ctx.strokeStyle = 'rgba(211, 84, 0, 0.4)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-45, 0); ctx.lineTo(45, 0);
    ctx.moveTo(0, -24); ctx.lineTo(0, 24);
    ctx.stroke();

    // Treat Bowl with Starberries
    ctx.fillStyle = '#2ecc71';
    ctx.beginPath();
    ctx.ellipse(0, -5, 20, 12, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#ffb961';
    ctx.beginPath();
    ctx.arc(-5, -9, 5, 0, Math.PI * 2);
    ctx.arc(6, -8, 6, 0, Math.PI * 2);
    ctx.arc(1, -12, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 3c. Starlight Evolution Pedestal (Back Center)
    ctx.save();
    ctx.translate(0, -45);
    
    // Stone Altar Base
    ctx.fillStyle = '#16212b';
    ctx.strokeStyle = '#00d2d3';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 58, 24, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Glowing Rune Ring
    ctx.strokeStyle = '#2ecc71';
    ctx.lineWidth = 3;
    ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.ellipse(0, -4, 48, 18, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Hovering Starlight Evolution Crystal Shard
    const crystalY = -40 + Math.sin(this.clock * 2.5) * 6;
    ctx.save();
    ctx.translate(0, crystalY);
    ctx.rotate(this.clock * 1.5);
    if (!drawSpriteCentered(ctx, sprites?.crystal, 0, 0)) {
      ctx.fillStyle = '#00d2d3';
      ctx.beginPath();
      ctx.moveTo(0, -18);
      ctx.lineTo(12, 0);
      ctx.lineTo(0, 18);
      ctx.lineTo(-12, 0);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();

    ctx.restore(); // end pedestal

    // 3d. Roaming Companion Buddy in the background
    this.renderRoamingBuddy(ctx, -75 * sinR, -38);

    // =========================================================================
    // 4. MAIN SKELETAL 3D COMPANION PET (CENTER STAGE)
    // =========================================================================
    ctx.save();
    const petBaseY = -12;
    ctx.translate(this.petX, petBaseY + this.petY);

    // Backflip Tickle Physics
    if (this.isTickled) {
      ctx.rotate(this.flipProgress);
      ctx.translate(0, -Math.sin(this.flipProgress) * 45);
    }

    // Squash & Stretch Bounce
    ctx.scale(this.petScaleX, this.petScaleY);

    // Drop Shadow
    ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
    ctx.beginPath();
    ctx.ellipse(0, 24, 52, 16, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pearly Gleam Starlight Halo Aura (if active)
    if (isPearly) {
      ctx.save();
      if (!drawSpriteCentered(ctx, sprites?.pearlyAura, 0, -35)) {
        ctx.strokeStyle = '#48dbfb';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(0, -35, 68, 75, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Sparkle Star Tag
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px "Material Symbols Outlined"';
      ctx.textAlign = 'center';
      ctx.fillText('hotel_class', 52, -85);
      ctx.restore();
    }

    // Render Procedural Skeletal Creature Mesh
    this.renderCreatureMesh(ctx, activePet, archetype);

    // Render 3D Attached Forged Gear
    this.renderEquippedGear(ctx, activePet, gearMap);

    ctx.restore(); // end pet

    ctx.restore(); // end island turntable

    // =========================================================================
    // 5. FLOATING HEARTS (SCREEN SPACE)
    // =========================================================================
    for (const h of this.floatingHearts) {
      ctx.fillStyle = '#ffb961';
      ctx.globalAlpha = h.alpha;
      ctx.font = 'bold ' + h.size + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('❤️', h.x, h.y);
    }
    ctx.globalAlpha = 1.0;
  }

  renderCreatureMesh(ctx, pet) {
    const petImgSrc = pet?.isCustom
      ? sanitizeAvatarUrl(pet.avatar)
      : (sanitizeAvatarUrl(pet?.avatar) || `assets/pets/${pet?.key || 'rex'}.webp`);
    let img = petImgSrc ? PET_SPRITE_CACHE.get(petImgSrc) : null;
    if (petImgSrc && !img) {
      img = new Image();
      img.src = petImgSrc;
      PET_SPRITE_CACHE.set(petImgSrc, img);
    }

    if (img && img.complete && img.naturalWidth > 0) {
      const imgSize = 160;
      ctx.save();
      // Apply subtle procedural head/torso tilt from idle breathing physics
      ctx.rotate(this.petHeadRot * 0.4);
      // Center image right on top of the drop-shadow-sm
      ctx.drawImage(img, -imgSize / 2, -imgSize + 28, imgSize, imgSize);
      ctx.restore();
      return;
    }

    // Modern glowing starlight placeholder if loading on 1st frame (NEVER old procedural body parts!)
    const placeholderColor = sanitizeHexColor(pet?.color || pet?.primaryColor, '#2ecc71');
    const placeholderEmoji = pet?.emoji || '🐾';
    const placeholderSprite = this._getPlaceholderSprite(placeholderColor, placeholderEmoji);
    if (drawSpriteCentered(ctx, placeholderSprite, 0, -48)) {
      return;
    }

    ctx.save();
    ctx.fillStyle = placeholderColor;
    ctx.beginPath();
    ctx.arc(0, -48, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '36px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(placeholderEmoji, 0, -35);
    ctx.restore();
  }

  renderEquippedGear(ctx, pet, cachedGearMap = null) {
    const gearMap = cachedGearMap || this._petSnapshot?.gearMap || this.options.gear || {};
    const sprites = this._sprites;

    // 1. MASKS (Head / Visor / Crown)
    if (gearMap.masks || gearMap.head || gearMap.helmet) {
      ctx.save();
      ctx.translate(0, -112 + this.petHeadRot * 8);
      if (!drawSpriteCentered(ctx, sprites?.gearMask, 0, 0)) {
        // Non-blurred fallback when offscreen canvas is unavailable
        ctx.fillStyle = '#f39c12';
        ctx.strokeStyle = '#ffb961';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(0, 0, 22, Math.PI * 1.1, Math.PI * 1.9);
        ctx.stroke();

        ctx.fillStyle = '#00d2d3';
        ctx.beginPath();
        ctx.arc(-11, 4, 7, 0, Math.PI * 2);
        ctx.arc(11, 4, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2. CAPES (Back / Wings)
    if (gearMap.capes || gearMap.back || gearMap.wings) {
      ctx.save();
      ctx.translate(0, -55);
      drawSpriteCentered(ctx, sprites?.gearCapeGlow, 0, 0);
      const flap = Math.sin(this.clock * 4) * 6;
      ctx.fillStyle = '#e74c3c';
      ctx.strokeStyle = '#f39c12';
      ctx.lineWidth = 2;
      // Flowing superhero cape sides
      ctx.beginPath();
      ctx.moveTo(-28, 0);
      ctx.quadraticCurveTo(-52 + flap, 25, -42, 60);
      ctx.lineTo(-24, 45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(28, 0);
      ctx.quadraticCurveTo(52 - flap, 25, 42, 60);
      ctx.lineTo(24, 45);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3. ARMOR (Chest / Shield)
    if (gearMap.armor || gearMap.chest) {
      ctx.save();
      ctx.translate(0, -32);
      if (!drawSpriteCentered(ctx, sprites?.gearArmor, 0, 0)) {
        ctx.fillStyle = '#34495e';
        ctx.strokeStyle = '#00d2d3';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(0, 0, 16, 12, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#f1c40f';
        ctx.beginPath();
        ctx.arc(0, 0, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 4. BOOTS (Feet / Greaves)
    if (gearMap.boots || gearMap.legs || gearMap.feet) {
      ctx.save();
      ctx.translate(0, 20);
      if (!drawSpriteCentered(ctx, sprites?.gearBoots, 0, 0)) {
        ctx.fillStyle = '#2ecc71';
        ctx.strokeStyle = '#54e98a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') {
          ctx.roundRect(-30, 0, 16, 8, 4);
          ctx.roundRect(14, 0, 16, 8, 4);
        } else {
          ctx.rect(-30, 0, 16, 8);
          ctx.rect(14, 0, 16, 8);
        }
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  renderRoamingBuddy(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y + Math.sin(this.clock * 2) * 4);

    // Little Cloud / Dragon Buddy roaming in distance
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.beginPath();
    ctx.arc(0, 0, 14, 0, Math.PI * 2);
    ctx.arc(-10, 2, 10, 0, Math.PI * 2);
    ctx.arc(10, 2, 10, 0, Math.PI * 2);
    ctx.fill();

    // Friendly face
    ctx.fillStyle = '#09141e';
    ctx.beginPath();
    ctx.arc(-4, -1, 1.5, 0, Math.PI * 2);
    ctx.arc(4, -1, 1.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  
  setPetId(petId) {
    this.petId = String(petId);
    this._refreshStoreSnapshot();
    this.renderIfPaused();
  }

  destroy() {
    this.isDestroyed = true;
    if (typeof this._storeUnsubscribe === 'function') {
      this._storeUnsubscribe();
      this._storeUnsubscribe = null;
    }
    if (this._tickleIntervalId !== null) {
      clearInterval(this._tickleIntervalId);
      this._tickleIntervalId = null;
    }
    this.stopLoop();
    if (typeof this._keydownCleanup === 'function') {
      this._keydownCleanup();
      this._keydownCleanup = null;
    }
    if (this.canvas) {
      if (this._onPointerDown) this.canvas.removeEventListener('pointerdown', this._onPointerDown);
      if (this._onPointerMove) this.canvas.removeEventListener('pointermove', this._onPointerMove);
      if (this._onPointerUp) this.canvas.removeEventListener('pointerup', this._onPointerUp);
    }
    if (this._resizeHandler && typeof window !== 'undefined') {
      window.removeEventListener('resize', this._resizeHandler);
    }
    if (this.container && this.canvas && this.canvas.parentNode === this.container) {
      this.container.removeChild(this.canvas);
    }
    this._backdropSprite = null;
    this._sprites = null;
    if (this._placeholderSprites) {
      this._placeholderSprites.clear();
      this._placeholderSprites = null;
    }
    this._gradCtx = null;
    this._grassGrad = null;
    this._waterGrad = null;
    this._skyGrad = null;
    this._petSnapshot = null;
    this.canvas = null;
    this.ctx = null;
  }
}
