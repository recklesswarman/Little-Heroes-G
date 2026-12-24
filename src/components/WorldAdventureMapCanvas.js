/**
 * WorldAdventureMapCanvas.js
 * High-Performance Procedural 3D Floating Archipelago Engine
 * 4 Living Biomes, 360° Touch Turntable Orbit, Isometric Tilt, Pinch Zoom,
 * Real-world Sky Cycle (Sunrise, Daytime, Sunset, Bedtime Twilight with Fireflies),
 * Toy-Box Touch Physics (Tree shaking, waterfall splashes, musical rune chimes, mystery chests),
 * Walking Hero & Pet Companion navigation along the Path of Valor.
 *
 * Strictly adheres to Explorer Design System: Zero pink or purple.
 */

import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import {
  SECRET_SHRINES,
  TOY_BOX_ENTITIES
} from '../data/worldMapData.js';
import { registerActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import { applyCanvasAccessibility, bindCanvasKeydown } from '../utils/canvasAccessibility.js';
import { createCanvasAnimationLoop } from '../utils/canvasAnimationLoop.js';

export const WORLD_MAP_CANVAS_SUBSCRIBED_SLICES = Object.freeze([
  'world_map',
  'adventure_games',
  'adaptive_mastery',
  'custom_studio',
  'habits',
  'habitIslands',
  'chores',
  'taskForest',
  'domains',
  'heroes',
  'pets',
  'parentSettings'
]);

export class WorldAdventureMapCanvas {
  constructor(canvasElement, options = {}) {
    this.canvas = canvasElement;
    this.ctx = canvasElement.getContext('2d');
    this.options = options;

    // Viewport & Scale
    this.width = 0;
    this.height = 0;
    this.pixelRatio = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;

    // 3D Camera Controls
    this.camera = {
      rotY: Math.PI / 4, // 45° initial turntable angle
      tilt: 0.65, // Camera pitch (elevation angle in radians ~37°)
      zoom: 1.0,
      targetZoom: 1.0,
      centerX: 0,
      centerY: 0,
      distance: 380
    };

    // Interaction Drag State
    this.isDragging = false;
    this.lastPointerX = 0;
    this.lastPointerY = 0;
    this.dragDistance = 0;
    this.pinchStartDist = 0;

    // Animation & Particle State
    this.isDestroyed = false;
    this.time = 0;
    this.animationLoop = createCanvasAnimationLoop({
      maxDt: 100,
      unit: 'ms',
      pauseOnReducedMotion: true,
      onFrame: (dt) => {
        if (this.isDestroyed) return;
        this.time += dt * 0.001;

        // Smooth zoom lerp
        this.camera.zoom += (this.camera.targetZoom - this.camera.zoom) * 0.12;

        this._syncClockAndEnvironment();
        this.update(dt, this._cachedSeason);
        this.render();
      },
      onStaticFrame: () => {
        if (this.isDestroyed) return;
        this.camera.zoom = this.camera.targetZoom;
        this._syncClockAndEnvironment();
        this.render();
      }
    });

    // Toy-Box Interactive Animations
    this.shakingTrees = new Map(); // id -> { remainingMs: 0 }
    this.splashes = []; // array of active splash particles
    this.fireflies = []; // array of nighttime fireflies
    this.stars = []; // sky stars
    this.clouds = []; // sky clouds
    this.floatingNotes = []; // chime particles
    this.seasonalParticles = []; // seasonal weather particles (petals, leaves, snow)
    this.lighthouseBeamAngle = 0;

    // Dynamic waypoint & environment caches (invalidated on store updates or throttled clock checks)
    this._cachedWaypoints = [];
    this._cachedWaypointKey = '';
    this._waypointsDirty = true;
    this._environmentDirty = true;
    this._dayKeyDirty = true;
    this._cachedDayKey = '';
    this._cachedSeason = null;
    this._cachedTimeOfDay = null;
    this._lastClockCheckMs = -Infinity;
    this._clockCheckIntervalMs = 60000;
    this._unsubscribeStore = null;
    this._suppressStoreRender = false;
    this.handleVisibilityChange = null;

    // Cached canvas linear gradients (invalidated on resize or camera projection changes)
    this._skyGradients = new Map();
    this._skyGradientsHeight = -1;
    this._auroraGradients = null;
    this._auroraGradientsHeight = -1;
    this._waterGradient = null;
    this._waterGradientCoords = null;

    // Hero & Pet Walking Path State
    const initialWaypoints = this.getWaypoints();
    const startCoords = initialWaypoints[0]?.coordinates || { x: 0, y: 2.0, z: 0 };
    this.heroPos = { x: startCoords.x, y: startCoords.y, z: startCoords.z };
    this.petPos = { x: startCoords.x - 2.5, y: startCoords.y, z: startCoords.z - 2.5 };
    this.targetWaypointIdx = 0;
    this.pathProgress = 0;

    // Raycast Clickable Entities & Keyboard Target Cycle
    this.renderedHitTargets = [];
    this.focusedTargetIndex = -1;
    this._keydownCleanup = null;

    applyCanvasAccessibility(this.canvas, {
      label: '3D Adventure Island map. Use Arrow keys to orbit and tilt, Plus and Minus to zoom, Bracket or N and P keys to cycle targets, Enter or Space to activate, and R or 0 to reset view.'
    });

    this.initEnvironment();
    this.bindEvents();
    this.resize();

    // Register canvas with global registry to kill RAF loops on view transitions
    registerActiveCanvas(this);

    // Start 60fps render loop
    this.startLoop();
  }

  initEnvironment() {
    // Generate static night stars
    this.stars = Array.from({ length: 45 }, () => ({
      x: Math.random(),
      y: Math.random() * 0.6,
      size: Math.random() * 2 + 1,
      twinkleOffset: Math.random() * Math.PI * 2
    }));

    // Generate daytime clouds
    this.clouds = Array.from({ length: 6 }, (_, i) => ({
      x: (i / 6) * 1.5 - 0.25,
      y: 0.1 + Math.random() * 0.25,
      speed: 0.0003 + Math.random() * 0.0003,
      size: 40 + Math.random() * 30
    }));

    // Generate floating fireflies for twilight/bedtime
    this.fireflies = Array.from({ length: 28 }, () => ({
      x: (Math.random() - 0.5) * 80,
      y: Math.random() * 8 + 1,
      z: (Math.random() - 0.5) * 80,
      speed: Math.random() * 0.8 + 0.4,
      phase: Math.random() * Math.PI * 2
    }));

    // Generate 45 seasonal 3D weather particles
    this.seasonalParticles = Array.from({ length: 45 }, () => ({
      x: (Math.random() - 0.5) * 90,
      y: Math.random() * 25 + 5,
      z: (Math.random() - 0.5) * 90,
      vx: (Math.random() - 0.5) * 0.4,
      vy: Math.random() * 0.3 + 0.15,
      rot: Math.random() * Math.PI * 2,
      rotSpeed: (Math.random() - 0.5) * 0.06,
      size: Math.random() * 3.5 + 2,
      phase: Math.random() * Math.PI * 2
    }));
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.parentElement 
      ? this.canvas.parentElement.getBoundingClientRect()
      : { width: 800, height: 600 };

    this.width = rect.width || 800;
    this.height = Math.max(500, rect.height || 620);

    this.canvas.width = Math.round(this.width * this.pixelRatio);
    this.canvas.height = Math.round(this.height * this.pixelRatio);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;

    this.ctx.setTransform(this.pixelRatio, 0, 0, this.pixelRatio, 0, 0);

    // Invalidate size-dependent cached gradients
    this._skyGradients.clear();
    this._skyGradientsHeight = -1;
    this._auroraGradients = null;
    this._auroraGradientsHeight = -1;
    this._waterGradient = null;
    this._waterGradientCoords = null;
  }

  bindEvents() {
    this.handlePointerDown = this.onPointerDown.bind(this);
    this.handlePointerMove = this.onPointerMove.bind(this);
    this.handlePointerUp = this.onPointerUp.bind(this);
    this.handleWheel = this.onWheel.bind(this);
    this.handleKeyDown = this.onKeyDown.bind(this);
    this.handleResize = () => {
      this.resize();
      this.renderIfPaused();
    };
    this.handleVisibilityChange = () => {
      if (this.isDestroyed) return;
      if (typeof document !== 'undefined' && document.hidden) {
        if (this.animationLoop) {
          this.animationLoop.stop();
        }
      } else {
        this._environmentDirty = true;
        this.startLoop();
      }
    };

    this.canvas.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.canvas.addEventListener('wheel', this.handleWheel, { passive: false });
    window.addEventListener('resize', this.handleResize);
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', this.handleVisibilityChange);
    }
    this._keydownCleanup = bindCanvasKeydown(this.canvas, this.handleKeyDown, { target: this.canvas });

    if (typeof store.subscribe === 'function') {
      this._unsubscribeStore = store.subscribe(() => {
        if (this.isDestroyed) return;
        this._waypointsDirty = true;
        this._environmentDirty = true;
        this._dayKeyDirty = true;
        if (!this._suppressStoreRender) {
          this.renderIfPaused();
        }
      }, WORLD_MAP_CANVAS_SUBSCRIBED_SLICES);
    }

    // Touch Pinch Zoom
    this.handleTouchStart = (e) => {
      if (e.touches.length === 2) {
        this.pinchStartDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    };
    this.handleTouchMove = (e) => {
      if (e.touches.length === 2 && this.pinchStartDist > 0) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const factor = dist / this.pinchStartDist;
        this.camera.targetZoom = Math.max(0.65, Math.min(1.85, this.camera.targetZoom * factor));
        this.pinchStartDist = dist;
        this.renderIfPaused();
      }
    };
    this.canvas.addEventListener('touchstart', this.handleTouchStart, { passive: true });
    this.canvas.addEventListener('touchmove', this.handleTouchMove, { passive: true });
  }

  orbitBy(deltaRad = 0.22) {
    this.camera.rotY += deltaRad;
    this.renderIfPaused();
  }

  tiltBy(deltaRad = 0.12) {
    this.camera.tilt = Math.max(0.35, Math.min(1.15, this.camera.tilt + deltaRad));
    this.renderIfPaused();
  }

  zoomBy(delta = 0.18) {
    this.camera.targetZoom = Math.max(0.65, Math.min(1.85, this.camera.targetZoom + delta));
    this.camera.zoom = this.camera.targetZoom;
    this.renderIfPaused();
  }

  cycleFocusTarget(step = 1) {
    const targets = this.renderedHitTargets || [];
    if (targets.length === 0) {
      this.focusedTargetIndex = -1;
      return null;
    }
    if (this.focusedTargetIndex < 0) {
      this.focusedTargetIndex = step >= 0 ? 0 : targets.length - 1;
    } else {
      this.focusedTargetIndex = (this.focusedTargetIndex + step + targets.length) % targets.length;
    }
    const target = targets[this.focusedTargetIndex];
    this._suppressStoreRender = true;
    try {
      if (target && target.type === 'waypoint' && target.data?.id) {
        store.setWorldWaypointSelected?.(target.data.id);
      }
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
    return target || null;
  }

  activateFocusedTarget() {
    const targets = this.renderedHitTargets || [];
    if (targets.length > 0) {
      const idx = this.focusedTargetIndex >= 0 && this.focusedTargetIndex < targets.length
        ? this.focusedTargetIndex
        : 0;
      const target = targets[idx];
      if (target) {
        this.onEntityTapped(target);
        return target;
      }
    }
    return this.triggerQuickTreeShake();
  }

  triggerQuickTreeShake() {
    const rendered = (this.renderedHitTargets || []).find((t) => t.type === 'fruit_tree');
    const entity = rendered || TOY_BOX_ENTITIES.find((e) => e.type === 'fruit_tree') || { id: 'tree_apple_1' };
    const sx = rendered?.screenX ?? (this.width * 0.4 || 260);
    const sy = rendered?.screenY ?? (this.height * 0.45 || 220);
    this._suppressStoreRender = true;
    try {
      this.shakeTree(entity.id, sx, sy);
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
    return entity;
  }

  triggerQuickWaterfallSplash() {
    const rendered = (this.renderedHitTargets || []).find((t) => t.type === 'waterfall');
    const sx = rendered?.screenX ?? (this.width * 0.65 || 420);
    const sy = rendered?.screenY ?? (this.height * 0.48 || 240);
    this._suppressStoreRender = true;
    try {
      this.triggerWaterfallSplash(sx, sy);
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
    return rendered || { id: 'waterfall_cascade', type: 'waterfall' };
  }

  triggerQuickRuneChime() {
    const rendered = (this.renderedHitTargets || []).find((t) => t.type === 'rune_monolith');
    const entity = rendered?.data || TOY_BOX_ENTITIES.find((e) => e.type === 'rune_monolith') || { id: 'monolith_rune_1', pitch: 261.63 };
    const sx = rendered?.screenX ?? (this.width * 0.52 || 340);
    const sy = rendered?.screenY ?? (this.height * 0.6 || 280);
    this._suppressStoreRender = true;
    try {
      this.chimeRune(entity, sx, sy);
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
    return entity;
  }

  triggerQuickLandmark() {
    const rendered = (this.renderedHitTargets || []).find((t) => t.type === 'custom_landmark');
    const mapState = store.getWorldAdventureMapState ? store.getWorldAdventureMapState() : {};
    const activeHeroId = store.getState?.()?.selectedHero?.id || null;
    const customLandmarks = typeof store.getVisibleCustomLandmarks === 'function'
      ? store.getVisibleCustomLandmarks()
      : (mapState.customLandmarks || []).filter((l) => !l?.targetChildProfile || l.targetChildProfile === 'all' || String(l.targetChildProfile) === String(activeHeroId));
    const landmark = rendered?.data || customLandmarks[0] || null;
    if (landmark) {
      const sx = rendered?.screenX ?? (this.width * 0.5 || 320);
      const sy = rendered?.screenY ?? (this.height * 0.5 || 240);
      this._suppressStoreRender = true;
      try {
        this.tapCustomLandmark(landmark, sx, sy);
      } finally {
        this._suppressStoreRender = false;
      }
      this.renderIfPaused();
      return landmark;
    }
    if (typeof Sound?.tap === 'function') Sound.tap();
    this._suppressStoreRender = true;
    try {
      store.showReward?.(
        'Island Landmarks',
        'Ask a grown-up in Parent Portal to build custom AI Hero Landmarks on your 3D Adventure Island!',
        0,
        0
      );
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
    return null;
  }

  onKeyDown(e) {
    const key = e.key;
    const code = e.code;

    if (key === 'ArrowLeft' || code === 'ArrowLeft') {
      if (e.preventDefault) e.preventDefault();
      this.orbitBy(-0.22);
    } else if (key === 'ArrowRight' || code === 'ArrowRight') {
      if (e.preventDefault) e.preventDefault();
      this.orbitBy(0.22);
    } else if (key === 'ArrowUp' || code === 'ArrowUp') {
      if (e.preventDefault) e.preventDefault();
      this.tiltBy(-0.12);
    } else if (key === 'ArrowDown' || code === 'ArrowDown') {
      if (e.preventDefault) e.preventDefault();
      this.tiltBy(0.12);
    } else if (key === '+' || key === '=' || code === 'NumpadAdd' || code === 'Equal') {
      if (e.preventDefault) e.preventDefault();
      this.zoomBy(0.18);
    } else if (key === '-' || key === '_' || code === 'NumpadSubtract' || code === 'Minus') {
      if (e.preventDefault) e.preventDefault();
      this.zoomBy(-0.18);
    } else if (key === ']' || key === 'n' || key === 'N') {
      if (e.preventDefault) e.preventDefault();
      this.cycleFocusTarget(1);
    } else if (key === '[' || key === 'p' || key === 'P') {
      if (e.preventDefault) e.preventDefault();
      this.cycleFocusTarget(-1);
    } else if (key === 'Enter' || code === 'Enter' || key === ' ' || code === 'Space') {
      if (e.preventDefault) e.preventDefault();
      this.activateFocusedTarget();
    } else if (key === 'r' || key === 'R' || key === '0' || key === 'Home') {
      if (e.preventDefault) e.preventDefault();
      this.recenter();
    }
  }

  onPointerDown(e) {
    this.isDragging = true;
    this.dragDistance = 0;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  }

  onPointerMove(e) {
    if (!this.isDragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.dragDistance += Math.hypot(dx, dy);

    // Horizontal drag = Turntable Yaw Rotation
    this.camera.rotY += dx * 0.007;

    // Vertical drag = Pitch Tilt
    this.camera.tilt = Math.max(0.35, Math.min(1.15, this.camera.tilt + dy * 0.004));

    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.renderIfPaused();
  }

  onPointerUp(e) {
    if (!this.isDragging) return;
    this.isDragging = false;

    // If drag distance was minimal (< 8px), treat as a tap/click on 3D elements!
    if (this.dragDistance < 8) {
      const rect = this.canvas.getBoundingClientRect();
      const clickX = e.clientX - rect.left;
      const clickY = e.clientY - rect.top;
      this.handleCanvasClick(clickX, clickY);
    }
  }

  onWheel(e) {
    e.preventDefault();
    const zoomDelta = e.deltaY * -0.0015;
    this.camera.targetZoom = Math.max(0.65, Math.min(1.85, this.camera.targetZoom + zoomDelta));
    this.renderIfPaused();
  }

  handleCanvasClick(clickX, clickY) {
    // Check raycasted hit targets in order of Z depth (closest first)
    const sortedTargets = [...this.renderedHitTargets].sort((a, b) => b.depth - a.depth);

    for (const target of sortedTargets) {
      const dist = Math.hypot(clickX - target.screenX, clickY - target.screenY);
      if (dist <= target.radius) {
        this.onEntityTapped(target);
        return;
      }
    }
  }

  onEntityTapped(target) {
    this._suppressStoreRender = true;
    try {
      switch (target.type) {
        case 'waypoint':
          if (typeof Sound?.tap === 'function') Sound.tap();
          store.setWorldWaypointSelected(target.data.id);
          if (this.options.onWaypointClick) {
            this.options.onWaypointClick(target.data);
          }
          break;

        case 'fruit_tree':
          this.shakeTree(target.id, target.screenX, target.screenY);
          break;

        case 'waterfall':
          this.triggerWaterfallSplash(target.screenX, target.screenY);
          break;

        case 'rune_monolith':
          this.chimeRune(target.data, target.screenX, target.screenY);
          break;

        case 'secret_shrine':
          this.discoverShrine(target.data);
          break;

        case 'parent_chest':
          this.tapParentChest(target.data);
          break;

        case 'custom_landmark':
          this.tapCustomLandmark(target.data, target.screenX, target.screenY);
          break;

        default:
          break;
      }
    } finally {
      this._suppressStoreRender = false;
    }
    this.renderIfPaused();
  }

  tapCustomLandmark(landmark, screenX, screenY) {
    if (typeof Sound?.fanfare === 'function') Sound.fanfare();
    else if (typeof Sound?.chirp === 'function') Sound.chirp();

    const res = store.interactWithCustomLandmark(landmark.id);

    // Floating text particle
    this.floatingNotes.push({
      x: screenX,
      y: screenY - 20,
      vy: -1.6,
      life: 1.2,
      text: `🌟 +${landmark.rewardCoins || 25} Coins & +${landmark.rewardSparks || 10} Sparks!`,
      color: landmark.color || '#2ecc71'
    });

    if (this.options.onLandmarkClick) {
      this.options.onLandmarkClick(landmark, res);
    } else {
      store.showReward(
        landmark.name || 'AI Hero Landmark',
        `${landmark.description}\n\n"${landmark.voiceLine || 'Great job exploring!'}"`,
        landmark.rewardCoins || 25,
        Math.round((landmark.rewardCoins || 25) / 2)
      );
    }
  }

  shakeTree(treeId, screenX, screenY) {
    this.shakingTrees.set(treeId, { remainingMs: 600 });
    if (typeof Sound?.crunch === 'function') Sound.crunch();
    else if (typeof Sound?.pop === 'function') Sound.pop();

    store.recordToyBoxInteraction('apple');

    // Spawn falling apple fruit particle
    this.floatingNotes.push({
      x: screenX + (Math.random() - 0.5) * 20,
      y: screenY - 20,
      vy: 1.5,
      life: 1.0,
      text: '🍎 +2 Coins',
      color: '#2ecc71'
    });
  }

  triggerWaterfallSplash(screenX, screenY) {
    if (typeof Sound?.splash === 'function') Sound.splash();
    else if (typeof Sound?.bloop === 'function') Sound.bloop();

    store.recordToyBoxInteraction('splash');

    // Spawn 15 water droplet particles
    for (let i = 0; i < 15; i++) {
      this.splashes.push({
        x: screenX,
        y: screenY,
        vx: (Math.random() - 0.5) * 6,
        vy: -Math.random() * 6 - 2,
        size: Math.random() * 4 + 2,
        life: 1.0,
        color: '#00d2d3'
      });
    }

    // Leaping fish
    this.floatingNotes.push({
      x: screenX,
      y: screenY - 10,
      vy: -2.0,
      life: 1.0,
      text: '🐟 Splish!',
      color: '#00d2d3'
    });
  }

  chimeRune(runeData, screenX, screenY) {
    if (typeof Sound?.chirp === 'function') Sound.chirp();
    store.recordToyBoxInteraction('chime');

    this.floatingNotes.push({
      x: screenX,
      y: screenY - 20,
      vy: -1.5,
      life: 1.0,
      text: '🎵 Chime!',
      color: '#ffb961'
    });
  }

  discoverShrine(shrineData) {
    const res = store.discoverWorldSecret(shrineData.id);
    if (res.alreadyDiscovered) {
      if (typeof Sound?.bloop === 'function') Sound.bloop();
      store.showReward('Secret Already Discovered!', `You unlocked ${shrineData.name}!`, 0, 0);
    } else if (res.success) {
      store.showReward(
        `Secret Unlocked: ${shrineData.name}!`,
        shrineData.speechDiscovery || 'Legendary explorer discovery!',
        shrineData.rewardCoins,
        Math.round(shrineData.rewardCoins / 2)
      );
    }
  }

  tapParentChest(chestData) {
    const isUnlocked = store.isParentChestUnlocked
      ? store.isParentChestUnlocked(chestData.id)
      : Boolean(chestData.unlocked);
    if (isUnlocked) {
      if (typeof Sound?.bloop === 'function') Sound.bloop();
      store.showReward('Mystery Stash Unlocked', 'You already claimed this secret stash!', 0, 0);
      return;
    }

    const res = store.unlockParentWorldChest(chestData.id);
    if (res.success) {
      store.showReward(
        'Mystery Stash Unlocked!',
        `Incredible streak dedication! You opened ${chestData.title}!`,
        chestData.rewardCoins,
        Math.round(chestData.rewardCoins / 2)
      );
    } else {
      store.showNotice({
        title: 'Locked Secret Stash',
        message: res.reason || `Requires a ${chestData.requiredStreak}-day streak to open! Keep going!`,
        tone: 'warning',
        icon: 'lock'
      });
    }
  }

  // 3D Point to 2D Screen Projection Matrix
  project3D(x, y, z) {
    const cosY = Math.cos(this.camera.rotY);
    const sinY = Math.sin(this.camera.rotY);
    const cosT = Math.cos(this.camera.tilt);
    const sinT = Math.sin(this.camera.tilt);

    // Orbit Turntable Yaw
    const rotX = x * cosY - z * sinY;
    const rotZ = x * sinY + z * cosY;

    // Camera Pitch Tilt (Isometric Angle)
    const projY = -y * cosT + rotZ * sinT;
    const projZ = y * sinT + rotZ * cosT;

    // Perspective depth divisor
    const perspective = 480 / (480 + projZ * 1.5);
    const scale = this.camera.zoom * perspective;

    const screenX = this.width / 2 + rotX * 5.2 * scale;
    const screenY = this.height / 2 + 30 + projY * 4.4 * scale;

    return { screenX, screenY, scale, depth: projZ };
  }

  getTimeOfDay() {
    const mapState = store.getWorldAdventureMapState();
    if (mapState.islandTimeOverride) {
      return mapState.islandTimeOverride;
    }
    const hour = new Date().getHours();
    if (hour >= 6 && hour < 11) return 'morning';
    if (hour >= 11 && hour < 17) return 'day';
    if (hour >= 17 && hour < 20) return 'sunset';
    return 'bedtime';
  }

  get isRunning() {
    return this.animationLoop ? this.animationLoop.isRunning : false;
  }

  get rafId() {
    return this.animationLoop ? this.animationLoop.rafId : null;
  }

  get animFrameId() {
    return this.animationLoop ? this.animationLoop.rafId : null;
  }

  get lastTimestamp() {
    return this.animationLoop ? this.animationLoop.lastTimestamp : null;
  }

  _syncClockAndEnvironment(force = false) {
    const nowMs = Date.now();
    const clockExpired = (nowMs - this._lastClockCheckMs) >= this._clockCheckIntervalMs;
    if (!force && !this._environmentDirty && !clockExpired) {
      return;
    }

    if (clockExpired) {
      this._lastClockCheckMs = nowMs;
      const nextDayKey = typeof store.householdDayKey === 'function' ? store.householdDayKey() : '';
      this._dayKeyDirty = false;
      if (nextDayKey !== this._cachedDayKey) {
        this._cachedDayKey = nextDayKey;
        this._waypointsDirty = true;
      }
    }

    this._cachedSeason = typeof store.getEffectiveSeason === 'function'
      ? store.getEffectiveSeason()
      : 'spring';
    this._cachedTimeOfDay = this.getTimeOfDay();
    this._environmentDirty = false;
  }

  renderIfPaused() {
    if (typeof document !== 'undefined' && document.hidden) return;
    if (this.animationLoop && !this.isRunning && !this.isDestroyed) {
      this.animationLoop.renderFrame();
    }
  }

  startLoop() {
    if (this.isDestroyed) return;
    if (typeof document !== 'undefined' && document.hidden) {
      if (this.animationLoop) {
        this.animationLoop.stop();
      }
      return;
    }
    this.animationLoop.start();
  }

  update(dt, effectiveSeason = null) {
    // Update tree shake animations
    for (const [treeId, shake] of this.shakingTrees.entries()) {
      shake.remainingMs -= dt;
      if (shake.remainingMs <= 0) {
        this.shakingTrees.delete(treeId);
      }
    }

    // Update splash particles
    for (let i = this.splashes.length - 1; i >= 0; i--) {
      const s = this.splashes[i];
      s.x += s.vx;
      s.y += s.vy;
      s.vy += 0.25; // gravity
      s.life -= 0.025;
      if (s.life <= 0) {
        this.splashes.splice(i, 1);
      }
    }

    // Update floating note labels
    for (let i = this.floatingNotes.length - 1; i >= 0; i--) {
      const note = this.floatingNotes[i];
      note.y += note.vy;
      note.life -= 0.02;
      if (note.life <= 0) {
        this.floatingNotes.splice(i, 1);
      }
    }

    // Update Lighthouse beam angle
    this.lighthouseBeamAngle = (this.lighthouseBeamAngle || 0) + dt * 0.0018;

    // Update Seasonal Weather Particles
    if (!effectiveSeason) {
      this._syncClockAndEnvironment();
    }
    const season = effectiveSeason || this._cachedSeason;
    if (this.seasonalParticles && this.seasonalParticles.length > 0) {
      this.seasonalParticles.forEach((sp) => {
        if (season === 'spring') {
          sp.x += Math.cos(this.time + sp.phase) * 0.15 + 0.1;
          sp.y -= 0.08;
          sp.z += Math.sin(this.time + sp.phase) * 0.12;
          sp.rot += sp.rotSpeed;
          if (sp.y <= 0) sp.y = 25;
        } else if (season === 'summer') {
          sp.y += 0.06;
          sp.x += Math.sin(this.time * 2 + sp.phase) * 0.08;
          if (sp.y >= 30) sp.y = 2;
        } else if (season === 'autumn') {
          sp.x += 0.22 + Math.cos(this.time * 1.5 + sp.phase) * 0.18;
          sp.y -= 0.14;
          sp.z += Math.sin(this.time * 1.5 + sp.phase) * 0.15;
          sp.rot += sp.rotSpeed * 2;
          if (sp.y <= 0) {
            sp.y = 28;
            sp.x = (Math.random() - 0.5) * 90;
          }
        } else if (season === 'winter') {
          sp.x += Math.sin(this.time + sp.phase) * 0.06;
          sp.y -= 0.12;
          sp.z += Math.cos(this.time + sp.phase) * 0.06;
          sp.rot += sp.rotSpeed * 0.5;
          if (sp.y <= 0) {
            sp.y = 26;
            sp.x = (Math.random() - 0.5) * 90;
          }
        }
      });
    }

    // Hero & Pet Path Walking Lerp
    const waypoints = this.getWaypoints();
    const clampedIdx = waypoints.length > 0 ? Math.min(this.targetWaypointIdx, waypoints.length - 1) : 0;
    const targetCoords = waypoints[clampedIdx]?.coordinates || { x: 0, y: 2.0, z: 0 };
    this.heroPos.x += (targetCoords.x - this.heroPos.x) * 0.04;
    this.heroPos.y += (targetCoords.y - this.heroPos.y) * 0.04;
    this.heroPos.z += (targetCoords.z - this.heroPos.z) * 0.04;

    this.petPos.x += (this.heroPos.x - 2.5 - this.petPos.x) * 0.03;
    this.petPos.y += (this.heroPos.y - this.petPos.y) * 0.03;
    this.petPos.z += (this.heroPos.z - 2.5 - this.petPos.z) * 0.03;
  }

  render() {
    this.ctx.clearRect(0, 0, this.width, this.height);
    this.renderedHitTargets = [];

    this._syncClockAndEnvironment();
    const timeOfDay = this._cachedTimeOfDay;
    const effectiveSeason = this._cachedSeason;

    // 1. Draw Sky & Lighting Atmosphere
    this.drawSky(timeOfDay, effectiveSeason);

    // 2. Draw Floating Archipelago Island Strata (4 Biomes)
    this.drawIslandBase();

    // 3. Draw Cobblestone Path of Valor Waypoint Trail
    this.drawPathTrail();

    // 4. Draw Biome Props & Interactive Toy-Box Entities
    this.drawBiomeProps();

    // 5. Draw Hero & Active Pet Companion Walkers
    this.drawHeroAndPet();

    // 6. Draw Waypoint Pins & Shrines
    this.drawWaypointsAndShrines(effectiveSeason);

    // 7. Draw Mystery Chests & Custom Landmarks
    this.drawParentStashes();
    this.drawCustomLandmarks();

    // 8. Draw Atmosphere Particles (Fireflies / Splashes / Floating Text / Seasonal Weather)
    this.drawAtmosphere(timeOfDay, effectiveSeason);
  }

  drawSky(timeOfDay = this._cachedTimeOfDay, effectiveSeason = this._cachedSeason) {
    const ctx = this.ctx;
    const skyKey = (timeOfDay === 'morning' || timeOfDay === 'day' || timeOfDay === 'sunset')
      ? timeOfDay
      : 'bedtime';

    if (this._skyGradientsHeight !== this.height) {
      this._skyGradients.clear();
      this._skyGradientsHeight = this.height;
    }

    let grad = this._skyGradients.get(skyKey);
    if (!grad) {
      grad = ctx.createLinearGradient(0, 0, 0, this.height);
      if (skyKey === 'morning') {
        grad.addColorStop(0, '#0a2318');
        grad.addColorStop(0.5, '#134731');
        grad.addColorStop(1, '#1b6946');
      } else if (skyKey === 'day') {
        grad.addColorStop(0, '#051824');
        grad.addColorStop(0.5, '#0b324a');
        grad.addColorStop(1, '#0e4a6d');
      } else if (skyKey === 'sunset') {
        grad.addColorStop(0, '#261205');
        grad.addColorStop(0.5, '#4a2208');
        grad.addColorStop(1, '#6e340a');
      } else {
        // Bedtime Twilight
        grad.addColorStop(0, '#03080d');
        grad.addColorStop(0.5, '#08141e');
        grad.addColorStop(1, '#0e2233');
      }
      this._skyGradients.set(skyKey, grad);
    }

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Draw Stars (at night or morning)
    if (timeOfDay === 'bedtime' || timeOfDay === 'morning') {
      ctx.fillStyle = '#ffb961';
      for (const s of this.stars) {
        const alpha = Math.sin(this.time * 2 + s.twinkleOffset) * 0.4 + 0.6;
        ctx.globalAlpha = alpha;
        ctx.beginPath();
        ctx.arc(s.x * this.width, s.y * this.height, s.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1.0;
    }

    // Draw Aurora Borealis in winter night/bedtime
    const currentSeason = effectiveSeason || this._cachedSeason;
    if (currentSeason === 'winter' && (timeOfDay === 'bedtime' || timeOfDay === 'sunset' || store.getWorldAdventureMapState().bedtimeLullabyActive)) {
      this.drawAurora();
    }
  }

  drawAurora() {
    const ctx = this.ctx;
    if (!this._auroraGradients || this._auroraGradientsHeight !== this.height) {
      const grad0 = ctx.createLinearGradient(0, 0, 0, this.height * 0.35);
      grad0.addColorStop(0, 'rgba(46, 204, 113, 0)');
      grad0.addColorStop(0.5, 'rgba(46, 204, 113, 0.22)');
      grad0.addColorStop(1, 'rgba(0, 210, 211, 0)');

      const grad1 = ctx.createLinearGradient(0, 0, 0, this.height * 0.35);
      grad1.addColorStop(0, 'rgba(0, 210, 211, 0)');
      grad1.addColorStop(0.5, 'rgba(0, 210, 211, 0.28)');
      grad1.addColorStop(1, 'rgba(56, 189, 248, 0)');

      const grad2 = ctx.createLinearGradient(0, 0, 0, this.height * 0.35);
      grad2.addColorStop(0, 'rgba(56, 189, 248, 0)');
      grad2.addColorStop(0.5, 'rgba(134, 239, 172, 0.18)');
      grad2.addColorStop(1, 'rgba(46, 204, 113, 0)');

      this._auroraGradients = [grad0, grad1, grad2];
      this._auroraGradientsHeight = this.height;
    }

    ctx.save();
    for (let layer = 0; layer < 3; layer++) {
      ctx.beginPath();
      ctx.moveTo(0, this.height * 0.12 + layer * 16);
      for (let x = 0; x <= this.width; x += 40) {
        const wave = Math.sin(x * 0.007 + this.time * 1.5 + layer * 1.2) * 22
                   + Math.cos(x * 0.014 - this.time * 0.8) * 12;
        ctx.lineTo(x, this.height * 0.16 + wave + layer * 16);
      }
      ctx.lineTo(this.width, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();

      ctx.fillStyle = this._auroraGradients[layer];
      ctx.fill();
    }
    ctx.restore();
  }

  drawIslandBase() {
    const ctx = this.ctx;

    // 4 Biome Quadrants:
    // Q1: Meadows (-X, -Z)
    // Q2: Lagoon (+X, -Z)
    // Q3: Volcano (-X, +Z)
    // Q4: Summit (+X, +Z)
    const quadrants = [
      { name: 'Whispering Meadows', color: '#1b4332', edge: '#2ecc71', x1: -42, z1: -42, x2: -2, z2: -2, yBase: 0, yTop: 2.2 },
      { name: 'Sunken Lagoon', color: '#042a38', edge: '#00d2d3', x1: 2, z1: -42, x2: 42, z2: -2, yBase: 0, yTop: 1.8 },
      { name: 'Molten Volcano', color: '#3d1c06', edge: '#f39c12', x1: -42, z1: 2, x2: -2, z2: 42, yBase: 0, yTop: 3.8 },
      { name: 'Crystal Summit', color: '#16222f', edge: '#ffb961', x1: 2, z1: 2, x2: 42, z2: 42, yBase: 0, yTop: 6.2 }
    ];

    quadrants.forEach((q) => {
      // Under-island floating rock strata (dark drop cliff)
      const p1 = this.project3D(q.x1, q.yBase - 8, q.z1);
      const p2 = this.project3D(q.x2, q.yBase - 8, q.z1);
      const p3 = this.project3D(q.x2, q.yBase - 8, q.z2);
      this.project3D(q.x1, q.yBase - 8, q.z2);

      const t1 = this.project3D(q.x1, q.yTop, q.z1);
      const t2 = this.project3D(q.x2, q.yTop, q.z1);
      const t3 = this.project3D(q.x2, q.yTop, q.z2);
      const t4 = this.project3D(q.x1, q.yTop, q.z2);

      // Draw subterranean rock wall
      ctx.fillStyle = '#061019';
      ctx.beginPath();
      ctx.moveTo(p1.screenX, p1.screenY);
      ctx.lineTo(p2.screenX, p2.screenY);
      ctx.lineTo(t2.screenX, t2.screenY);
      ctx.lineTo(t1.screenX, t1.screenY);
      ctx.closePath();
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(p2.screenX, p2.screenY);
      ctx.lineTo(p3.screenX, p3.screenY);
      ctx.lineTo(t3.screenX, t3.screenY);
      ctx.lineTo(t2.screenX, t2.screenY);
      ctx.closePath();
      ctx.fill();

      // Draw Plateau Surface
      ctx.fillStyle = q.color;
      ctx.beginPath();
      ctx.moveTo(t1.screenX, t1.screenY);
      ctx.lineTo(t2.screenX, t2.screenY);
      ctx.lineTo(t3.screenX, t3.screenY);
      ctx.lineTo(t4.screenX, t4.screenY);
      ctx.closePath();
      ctx.fill();

      // Stylized edge glow
      ctx.strokeStyle = q.edge;
      ctx.lineWidth = 2.5 * t1.scale;
      ctx.stroke();
    });

    // Draw Lagoon Water Surface in Q2
    const w1 = this.project3D(10, 1.9, -34);
    const w2 = this.project3D(34, 1.9, -34);
    const w3 = this.project3D(34, 1.9, -10);
    const w4 = this.project3D(10, 1.9, -10);

    if (
      !this._waterGradient ||
      !this._waterGradientCoords ||
      this._waterGradientCoords.x1 !== w1.screenX ||
      this._waterGradientCoords.y1 !== w1.screenY ||
      this._waterGradientCoords.x2 !== w3.screenX ||
      this._waterGradientCoords.y2 !== w3.screenY
    ) {
      const waterGrad = ctx.createLinearGradient(w1.screenX, w1.screenY, w3.screenX, w3.screenY);
      waterGrad.addColorStop(0, '#00d2d3');
      waterGrad.addColorStop(1, '#057a8a');
      this._waterGradient = waterGrad;
      this._waterGradientCoords = {
        x1: w1.screenX,
        y1: w1.screenY,
        x2: w3.screenX,
        y2: w3.screenY
      };
    }
    ctx.fillStyle = this._waterGradient;
    ctx.beginPath();
    ctx.moveTo(w1.screenX, w1.screenY);
    ctx.lineTo(w2.screenX, w2.screenY);
    ctx.lineTo(w3.screenX, w3.screenY);
    ctx.lineTo(w4.screenX, w4.screenY);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#55efc4';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  getWaypoints() {
    const nowMs = Date.now();
    const clockExpired = (nowMs - this._lastClockCheckMs) >= this._clockCheckIntervalMs;

    if (clockExpired) {
      this._lastClockCheckMs = nowMs;
      const nextDayKey = typeof store.householdDayKey === 'function' ? store.householdDayKey() : '';
      this._dayKeyDirty = false;
      if (nextDayKey !== this._cachedDayKey) {
        this._cachedDayKey = nextDayKey;
        this._waypointsDirty = true;
      }
      this._environmentDirty = true;
    }

    if (!this._waypointsDirty) {
      return this._cachedWaypoints;
    }

    if (this._dayKeyDirty) {
      this._cachedDayKey = typeof store.householdDayKey === 'function' ? store.householdDayKey() : '';
      this._dayKeyDirty = false;
    }

    const state = store.getState();
    const hero = state.selectedHero;
    const habits = state.habitIslands || [];
    const tasks = state.taskForest || [];
    const landmarks = state.worldAdventureMap?.customLandmarks || [];
    const today = this._cachedDayKey;
    const key = [
      hero?.id || '',
      hero?.gameDifficulty || '',
      hero?.schoolGroup || '',
      hero?.age ?? '',
      today,
      habits.length,
      tasks.length,
      landmarks.length,
      habits.map((h) => `${h.id}:${h.schoolDaysOnly ? 1 : 0}:${(h.heroIds || []).join(',')}`).join('|'),
      tasks.map((t) => `${t.id}:${t.schoolDaysOnly ? 1 : 0}:${t.calendarShowOn || ''}:${(t.heroIds || []).join(',')}`).join('|')
    ].join('#');

    if (key !== this._cachedWaypointKey) {
      this._cachedWaypointKey = key;
      this._cachedWaypoints = typeof store.getDynamicWaypoints === 'function'
        ? store.getDynamicWaypoints(hero, today ? { todayKey: today } : undefined)
        : [];
      if (this._cachedWaypoints.length > 0 && this.targetWaypointIdx >= this._cachedWaypoints.length) {
        this.targetWaypointIdx = this._cachedWaypoints.length - 1;
      }
    }

    this._waypointsDirty = false;
    return this._cachedWaypoints;
  }

  drawPathTrail() {
    const ctx = this.ctx;
    const waypoints = this.getWaypoints();
    if (waypoints.length < 2) return;

    // Draw Cobblestone Waypoint Trail
    ctx.save();
    ctx.beginPath();
    waypoints.forEach((wp, idx) => {
      const p = this.project3D(wp.coordinates.x, wp.coordinates.y + 0.1, wp.coordinates.z);
      if (idx === 0) ctx.moveTo(p.screenX, p.screenY);
      else ctx.lineTo(p.screenX, p.screenY);
    });
    ctx.strokeStyle = '#050f18';
    ctx.lineWidth = 14 * this.camera.zoom;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Inner bright dashed trail
    ctx.strokeStyle = '#2ecc71';
    ctx.lineWidth = 4 * this.camera.zoom;
    ctx.setLineDash([8, 8]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  drawBiomeProps() {
    const ctx = this.ctx;

    // Render interactive toy-box entities
    TOY_BOX_ENTITIES.forEach((entity) => {
      const p = this.project3D(entity.coordinates.x, entity.coordinates.y, entity.coordinates.z);

      if (entity.type === 'fruit_tree') {
        const isShaking = this.shakingTrees.has(entity.id);
        const shakeAngle = isShaking ? Math.sin(this.time * 25) * 0.15 : 0;

        ctx.save();
        ctx.translate(p.screenX, p.screenY);
        ctx.rotate(shakeAngle);
        ctx.scale(p.scale, p.scale);

        // Trunk
        ctx.fillStyle = '#4a2800';
        ctx.fillRect(-4, -14, 8, 14);

        // Foliage Foliar Blob
        ctx.fillStyle = entity.color;
        ctx.beginPath();
        ctx.arc(0, -22, 16, 0, Math.PI * 2);
        ctx.fill();

        // Apples
        ctx.fillStyle = entity.fruitType === 'apple' ? '#e74c3c' : '#00d2d3';
        [-6, 4, -2].forEach((ox, i) => {
          ctx.beginPath();
          ctx.arc(ox, -22 + (i * 4 - 4), 3, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();

        // Register hit target for shaking
        this.renderedHitTargets.push({
          type: 'fruit_tree',
          id: entity.id,
          screenX: p.screenX,
          screenY: p.screenY - 18 * p.scale,
          radius: 24 * p.scale,
          depth: p.depth
        });
      } else if (entity.type === 'waterfall') {
        // Waterfall Cascade
        ctx.fillStyle = '#00d2d3';
        // Water flow offset removed (unused)
        ctx.fillRect(p.screenX - 8 * p.scale, p.screenY - 15 * p.scale, 16 * p.scale, 25 * p.scale);

        this.renderedHitTargets.push({
          type: 'waterfall',
          id: entity.id,
          screenX: p.screenX,
          screenY: p.screenY,
          radius: 26 * p.scale,
          depth: p.depth
        });
      } else if (entity.type === 'rune_monolith') {
        // Glowing Obelisk Monolith
        ctx.save();
        ctx.translate(p.screenX, p.screenY);
        ctx.scale(p.scale, p.scale);

        ctx.fillStyle = '#0b1e2c';
        ctx.beginPath();
        ctx.moveTo(-6, 0);
        ctx.lineTo(6, 0);
        ctx.lineTo(4, -28);
        ctx.lineTo(0, -34);
        ctx.lineTo(-4, -28);
        ctx.closePath();
        ctx.fill();

        // Rune Glyph
        ctx.fillStyle = '#ffb961';
        ctx.shadowColor = '#ffb961';
        ctx.shadowBlur = 6;
        ctx.font = '10px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('ᚱ', 0, -14);
        ctx.restore();

        this.renderedHitTargets.push({
          type: 'rune_monolith',
          id: entity.id,
          data: entity,
          screenX: p.screenX,
          screenY: p.screenY - 16 * p.scale,
          radius: 20 * p.scale,
          depth: p.depth
        });
      }
    });
  }

  drawHeroAndPet() {
    const ctx = this.ctx;
    const heroProj = this.project3D(this.heroPos.x, this.heroPos.y + 0.8, this.heroPos.z);
    const petProj = this.project3D(this.petPos.x, this.petPos.y + 0.6, this.petPos.z);

    // 1. Hero Avatar (Skeletal Walker with Shield & Cape)
    ctx.save();
    ctx.translate(heroProj.screenX, heroProj.screenY);
    ctx.scale(heroProj.scale, heroProj.scale);

    const bob = Math.sin(this.time * 8) * 2;

    // Hero Drop Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 10, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cape (Billowing)
    ctx.fillStyle = '#2ecc71';
    ctx.beginPath();
    ctx.moveTo(-6, -14 + bob);
    ctx.lineTo(-12 + Math.sin(this.time * 6) * 3, -4 + bob);
    ctx.lineTo(-4, -6 + bob);
    ctx.closePath();
    ctx.fill();

    // Body Armor
    ctx.fillStyle = '#09141e';
    ctx.fillRect(-6, -18 + bob, 12, 14);

    // Head / Helmet
    ctx.fillStyle = '#f39c12';
    ctx.beginPath();
    ctx.arc(0, -22 + bob, 7, 0, Math.PI * 2);
    ctx.fill();

    // Golden Crest
    ctx.fillStyle = '#ffb961';
    ctx.fillRect(-2, -31 + bob, 4, 6);
    ctx.restore();

    // 2. Active Companion Pet (Running alongside)
    const activePet = store.getActivePet();
    ctx.save();
    ctx.translate(petProj.screenX, petProj.screenY);
    ctx.scale(petProj.scale * 0.85, petProj.scale * 0.85);

    const petBob = Math.cos(this.time * 8) * 2.5;

    // Pet Shadow
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.beginPath();
    ctx.ellipse(0, 0, 8, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    // Pet Body
    ctx.fillStyle = activePet.color || '#2ecc71';
    ctx.beginPath();
    ctx.arc(0, -12 + petBob, 9, 0, Math.PI * 2);
    ctx.fill();

    // Pet Ears / Horns
    ctx.fillStyle = '#ffb961';
    ctx.beginPath();
    ctx.arc(-5, -20 + petBob, 3, 0, Math.PI * 2);
    ctx.arc(5, -20 + petBob, 3, 0, Math.PI * 2);
    ctx.fill();

    // Pet Happy Eyes
    ctx.fillStyle = '#09141e';
    ctx.beginPath();
    ctx.arc(-3, -13 + petBob, 1.5, 0, Math.PI * 2);
    ctx.arc(3, -13 + petBob, 1.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawWaypointsAndShrines(effectiveSeason = this._cachedSeason) {
    const ctx = this.ctx;
    const waypoints = this.getWaypoints();
    const mapState = store.getWorldAdventureMapState();
    const selectedWpId = mapState.selectedWaypointId;
    const activeTargetIdx = waypoints.length > 0 ? Math.min(this.targetWaypointIdx, waypoints.length - 1) : -1;

    // Draw Dynamic Waypoints
    waypoints.forEach((wp, idx) => {
      const p = this.project3D(wp.coordinates.x, wp.coordinates.y + 1.2, wp.coordinates.z);
      const isSelected = selectedWpId === wp.id;
      const isNext = idx === activeTargetIdx;

      ctx.save();
      ctx.translate(p.screenX, p.screenY);
      ctx.scale(p.scale, p.scale);

      // Pulsing Ring for Next or Selected Waypoint
      if (isSelected || isNext) {
        ctx.strokeStyle = wp.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        const pulse = 18 + Math.sin(this.time * 6) * 4;
        ctx.arc(0, -18, pulse, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Waypoint Stem
      ctx.fillStyle = '#050f18';
      ctx.fillRect(-2, -6, 4, 8);

      // Waypoint Chunky Marker Pin
      ctx.fillStyle = wp.color;
      ctx.beginPath();
      ctx.arc(0, -18, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#050f18';
      ctx.lineWidth = 3;
      ctx.stroke();

      // Step Number Text
      ctx.fillStyle = '#050f18';
      ctx.font = 'bold 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(wp.stepNumber), 0, -18);

      ctx.restore();

      // Register hit target for tap
      this.renderedHitTargets.push({
        type: 'waypoint',
        id: wp.id,
        data: wp,
        screenX: p.screenX,
        screenY: p.screenY - 18 * p.scale,
        radius: 24 * p.scale,
        depth: p.depth
      });
    });

    // Draw Secret Discovery Shrines (season-exclusive shrines only render
    // when the current effective season matches, same signal already used
    // elsewhere in this file for the island's seasonal theming)
    const currentSeasonForShrines = effectiveSeason || this._cachedSeason;
    SECRET_SHRINES.filter(shrine => !shrine.seasonId || shrine.seasonId === currentSeasonForShrines).forEach((shrine) => {
      const p = this.project3D(shrine.coordinates.x, shrine.coordinates.y + 0.8, shrine.coordinates.z);
      const isDiscovered = (mapState.discoveredSecrets || []).includes(shrine.id);

      ctx.save();
      ctx.translate(p.screenX, p.screenY);
      ctx.scale(p.scale, p.scale);

      // Shrine Pedestal
      ctx.fillStyle = isDiscovered ? shrine.color : '#1c3144';
      ctx.beginPath();
      ctx.arc(0, -10, isDiscovered ? 12 : 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffb961';
      ctx.lineWidth = isDiscovered ? 3 : 1;
      ctx.stroke();

      // Golden Star Badge
      ctx.fillStyle = '#050f18';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isDiscovered ? '★' : '?', 0, -10);

      ctx.restore();

      this.renderedHitTargets.push({
        type: 'secret_shrine',
        id: shrine.id,
        data: shrine,
        screenX: p.screenX,
        screenY: p.screenY - 10 * p.scale,
        radius: 20 * p.scale,
        depth: p.depth
      });
    });
  }

  drawParentStashes() {
    const ctx = this.ctx;
    const mapState = store.getWorldAdventureMapState();
    const activeHeroId = store.getState?.()?.selectedHero?.id || null;
    const chests = typeof store.getVisibleParentWorldChests === 'function'
      ? store.getVisibleParentWorldChests()
      : (mapState.parentHiddenChests || []).filter((c) => !c?.targetChildProfile || c.targetChildProfile === 'all' || String(c.targetChildProfile) === String(activeHeroId));

    chests.forEach((chest) => {
      const p = this.project3D(chest.coordinates.x, chest.coordinates.y + 0.8, chest.coordinates.z);
      const isUnlocked = store.isParentChestUnlocked
        ? store.isParentChestUnlocked(chest.id)
        : Boolean(chest.unlocked);

      ctx.save();
      ctx.translate(p.screenX, p.screenY);
      ctx.scale(p.scale, p.scale);

      // Chest Base Box
      ctx.fillStyle = isUnlocked ? '#2ecc71' : '#f39c12';
      ctx.fillRect(-10, -14, 20, 14);
      ctx.strokeStyle = '#ffb961';
      ctx.lineWidth = 2;
      ctx.strokeRect(-10, -14, 20, 14);

      // Chest Lock Icon
      ctx.fillStyle = '#050f18';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(isUnlocked ? '🔓' : '🔒', 0, -7);

      ctx.restore();

      this.renderedHitTargets.push({
        type: 'parent_chest',
        id: chest.id,
        data: chest,
        screenX: p.screenX,
        screenY: p.screenY - 7 * p.scale,
        radius: 22 * p.scale,
        depth: p.depth
      });
    });
  }

  drawCustomLandmarks() {
    const ctx = this.ctx;
    const mapState = store.getWorldAdventureMapState();
    const activeHeroId = store.getState?.()?.selectedHero?.id || null;
    const landmarks = typeof store.getVisibleCustomLandmarks === 'function'
      ? store.getVisibleCustomLandmarks()
      : (mapState.customLandmarks || []).filter((l) => !l?.targetChildProfile || l.targetChildProfile === 'all' || String(l.targetChildProfile) === String(activeHeroId));

    landmarks.forEach((landmark) => {
      const coords = landmark.coordinates || { x: 0, y: 2, z: 0 };
      const p = this.project3D(coords.x, coords.y, coords.z);

      ctx.save();
      ctx.translate(p.screenX, p.screenY);
      ctx.scale(p.scale, p.scale);

      const color = landmark.color || '#2ecc71';
      const type = landmark.type || 'fort';

      // 1. Soft Ground Shadow
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.beginPath();
      ctx.ellipse(0, 0, 16, 8, 0, 0, Math.PI * 2);
      ctx.fill();

      // 2. Archetype Geometry
      if (type === 'fort') {
        // Stone Fortress Tower
        ctx.fillStyle = '#1c3144';
        ctx.fillRect(-12, -28, 24, 28);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.strokeRect(-12, -28, 24, 28);

        // Crenellations (battlements)
        ctx.fillStyle = color;
        [-12, -4, 4].forEach(bx => {
          ctx.fillRect(bx, -34, 6, 6);
        });

        // Slit Window
        ctx.fillStyle = '#ffb961';
        ctx.fillRect(-2, -18, 4, 8);

        // Pennant flag waving in wind
        const wave = Math.sin(this.time * 6) * 4;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(1, -34);
        ctx.lineTo(14, -30 + wave);
        ctx.lineTo(1, -26);
        ctx.closePath();
        ctx.fill();

      } else if (type === 'lighthouse') {
        // Beacon Tower (Striped)
        ctx.fillStyle = '#0b2536';
        ctx.beginPath();
        ctx.moveTo(-10, 0);
        ctx.lineTo(10, 0);
        ctx.lineTo(6, -36);
        ctx.lineTo(-6, -36);
        ctx.closePath();
        ctx.fill();

        // Stripes
        ctx.fillStyle = color;
        ctx.fillRect(-8, -12, 16, 6);
        ctx.fillRect(-7, -26, 14, 6);

        // Lantern Room
        ctx.fillStyle = '#ffb961';
        ctx.fillRect(-6, -42, 12, 6);

        // Rotating Beacon Light Cone
        const beamAngle = this.lighthouseBeamAngle;
        const beamDx = Math.cos(beamAngle) * 60;
        const beamDy = Math.sin(beamAngle) * 20;

        ctx.save();
        const beamGrad = ctx.createRadialGradient(0, -39, 2, beamDx, -39 + beamDy, 70);
        beamGrad.addColorStop(0, 'rgba(255, 185, 97, 0.7)');
        beamGrad.addColorStop(0.6, 'rgba(0, 210, 211, 0.2)');
        beamGrad.addColorStop(1, 'rgba(0, 210, 211, 0)');
        ctx.fillStyle = beamGrad;
        ctx.beginPath();
        ctx.moveTo(0, -39);
        ctx.lineTo(beamDx - 20, -39 + beamDy - 15);
        ctx.lineTo(beamDx + 20, -39 + beamDy + 15);
        ctx.closePath();
        ctx.fill();
        ctx.restore();

      } else if (type === 'observatory') {
        // Dome Base
        ctx.fillStyle = '#1c3144';
        ctx.fillRect(-12, -14, 24, 14);

        // Observatory Spherical Dome
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(0, -14, 14, Math.PI, 0);
        ctx.fill();
        ctx.strokeStyle = '#050f18';
        ctx.lineWidth = 2;
        ctx.stroke();

        // Brass Telescope Tube
        ctx.save();
        ctx.rotate(-0.5 + Math.sin(this.time * 2) * 0.08);
        ctx.fillStyle = '#ffb961';
        ctx.fillRect(-3, -32, 6, 20);
        ctx.restore();

      } else if (type === 'fossil_dig') {
        // Pit Rim
        ctx.fillStyle = '#3a200a';
        ctx.beginPath();
        ctx.ellipse(0, -2, 18, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();

        // Dino Footprint
        ctx.fillStyle = '#1a0e04';
        [-6, 0, 6].forEach((ox, i) => {
          ctx.beginPath();
          ctx.ellipse(ox, -4 + (i === 1 ? -2 : 1), 2.5, 4.5, 0, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.beginPath();
        ctx.ellipse(0, 0, 6, 4, 0, 0, Math.PI * 2);
        ctx.fill();

        // Fossil Rib Bones
        ctx.strokeStyle = '#fef08a';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(-8, -6, 6, 0.2, Math.PI - 0.2);
        ctx.arc(8, -6, 6, 0.2, Math.PI - 0.2);
        ctx.stroke();

      } else if (type === 'launchpad') {
        // Gantry Tower
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 2;
        ctx.strokeRect(-16, -32, 6, 32);

        // Rocket Fuselage
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(-5, -26, 10, 22);

        // Fins
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-5, -10);
        ctx.lineTo(-10, -4);
        ctx.lineTo(-5, -4);
        ctx.closePath();
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(5, -10);
        ctx.lineTo(10, -4);
        ctx.lineTo(5, -4);
        ctx.closePath();
        ctx.fill();

        // Nose Cone
        ctx.fillStyle = '#f39c12';
        ctx.beginPath();
        ctx.moveTo(-5, -26);
        ctx.lineTo(0, -35);
        ctx.lineTo(5, -26);
        ctx.closePath();
        ctx.fill();

      } else if (type === 'crystal_tree') {
        // Crystal Spire Trunk
        ctx.fillStyle = '#064e3b';
        ctx.fillRect(-3, -12, 6, 12);

        // Faceted Gems
        const gemPulse = Math.sin(this.time * 4) * 2;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(0, -32 + gemPulse);
        ctx.lineTo(14, -18);
        ctx.lineTo(0, -8);
        ctx.lineTo(-14, -18);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#a7f3d0';
        ctx.lineWidth = 2;
        ctx.stroke();

      } else {
        // Hearth Cabin
        ctx.fillStyle = '#78350f';
        ctx.fillRect(-14, -14, 28, 14);

        // Pitched Roof
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(-16, -14);
        ctx.lineTo(0, -28);
        ctx.lineTo(16, -14);
        ctx.closePath();
        ctx.fill();

        // Stone Chimney
        ctx.fillStyle = '#334155';
        ctx.fillRect(6, -26, 5, 12);

        // Chimney Smoke Puff
        const smokeOffset = (this.time * 20) % 16;
        const smokeAlpha = 1 - (smokeOffset / 16);
        ctx.fillStyle = `rgba(226, 232, 240, ${smokeAlpha})`;
        ctx.beginPath();
        ctx.arc(8.5, -28 - smokeOffset, 4, 0, Math.PI * 2);
        ctx.fill();

        // Glowing Window
        ctx.fillStyle = '#ffb961';
        ctx.fillRect(-4, -10, 8, 6);
      }

      // 3. Floating Landmark Name & Icon Badge
      ctx.fillStyle = '#09141e';
      ctx.fillRect(-28, -48, 56, 14);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-28, -48, 56, 14);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const labelText = landmark.name.length > 10 ? landmark.name.slice(0, 9) + '…' : landmark.name;
      ctx.fillText(labelText, 0, -41);

      ctx.restore();

      // 4. Hit target registration
      this.renderedHitTargets.push({
        type: 'custom_landmark',
        id: landmark.id,
        data: landmark,
        screenX: p.screenX,
        screenY: p.screenY - 20 * p.scale,
        radius: 28 * p.scale,
        depth: p.depth
      });
    });
  }

  drawAtmosphere(timeOfDay = this._cachedTimeOfDay, effectiveSeason = this._cachedSeason) {
    const ctx = this.ctx;

    // Draw Seasonal Weather Particles & Sunbeams
    const currentSeason = effectiveSeason || this._cachedSeason;
    this.drawSeasonalWeather(currentSeason);

    // Draw Water Splash Droplets
    for (const s of this.splashes) {
      ctx.fillStyle = s.color;
      ctx.globalAlpha = s.life;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1.0;

    // Draw Floating Notes / Harvest Text
    for (const note of this.floatingNotes) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, note.life);
      ctx.fillStyle = note.color;
      ctx.font = 'bold 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(note.text, note.x, note.y);
      ctx.restore();
    }

    // Draw Fireflies at Twilight / Bedtime
    if (timeOfDay === 'bedtime' || store.getWorldAdventureMapState().bedtimeLullabyActive) {
      ctx.fillStyle = '#2ecc71';
      for (const fly of this.fireflies) {
        const flyX = fly.x + Math.sin(this.time * fly.speed + fly.phase) * 8;
        const flyZ = fly.z + Math.cos(this.time * fly.speed + fly.phase) * 8;
        const p = this.project3D(flyX, fly.y, flyZ);

        const glow = Math.sin(this.time * 4 + fly.phase) * 0.4 + 0.6;
        ctx.globalAlpha = glow;
        ctx.shadowColor = '#2ecc71';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.arc(p.screenX, p.screenY, 2.5 * p.scale, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
      }
      ctx.globalAlpha = 1.0;
    }
  }

  drawSeasonalWeather(season) {
    const ctx = this.ctx;

    if (season === 'summer') {
      // Golden Sunbeams Radiating from Sky
      ctx.save();
      const numRays = 5;
      const sunCenterX = this.width * 0.8;
      const sunCenterY = this.height * 0.12;

      for (let i = 0; i < numRays; i++) {
        const rayAngle = (i / numRays) * 0.9 + Math.PI * 0.55 + Math.sin(this.time * 0.8 + i) * 0.05;
        const rayLength = this.height * 0.85;
        const rx1 = sunCenterX + Math.cos(rayAngle - 0.08) * rayLength;
        const ry1 = sunCenterY + Math.sin(rayAngle - 0.08) * rayLength;
        const rx2 = sunCenterX + Math.cos(rayAngle + 0.08) * rayLength;
        const ry2 = sunCenterY + Math.sin(rayAngle + 0.08) * rayLength;

        const rayGrad = ctx.createLinearGradient(sunCenterX, sunCenterY, (rx1 + rx2) / 2, (ry1 + ry2) / 2);
        rayGrad.addColorStop(0, 'rgba(255, 185, 97, 0.18)');
        rayGrad.addColorStop(0.7, 'rgba(255, 185, 97, 0.06)');
        rayGrad.addColorStop(1, 'rgba(255, 185, 97, 0)');

        ctx.fillStyle = rayGrad;
        ctx.beginPath();
        ctx.moveTo(sunCenterX, sunCenterY);
        ctx.lineTo(rx1, ry1);
        ctx.lineTo(rx2, ry2);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // 3D Projected Particles: Petals (Spring), Leaves (Autumn), Snow (Winter)
    if (this.seasonalParticles && this.seasonalParticles.length > 0) {
      this.seasonalParticles.forEach((sp) => {
        const p = this.project3D(sp.x, sp.y, sp.z);
        if (p.screenX < -20 || p.screenX > this.width + 20 || p.screenY < -20 || p.screenY > this.height + 20) return;

        ctx.save();
        ctx.translate(p.screenX, p.screenY);
        ctx.rotate(sp.rot);
        ctx.scale(p.scale, p.scale);

        if (season === 'spring') {
          // Mint & Blossom Petal
          ctx.fillStyle = '#86efac';
          ctx.globalAlpha = 0.75;
          ctx.beginPath();
          ctx.ellipse(0, 0, sp.size * 1.5, sp.size * 0.8, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (season === 'autumn') {
          // Amber Harvest Leaf
          ctx.fillStyle = sp.phase > Math.PI ? '#f39c12' : '#e67e22';
          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(0, -sp.size * 1.6);
          ctx.lineTo(sp.size, 0);
          ctx.lineTo(0, sp.size * 1.6);
          ctx.lineTo(-sp.size, 0);
          ctx.closePath();
          ctx.fill();
        } else if (season === 'winter') {
          // Crystalline Snowflake
          ctx.fillStyle = '#e0f2fe';
          ctx.globalAlpha = 0.8;
          ctx.beginPath();
          ctx.arc(0, 0, sp.size * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      });
      ctx.globalAlpha = 1.0;
    }
  }

  setWaypoint(idx) {
    const waypoints = this.getWaypoints();
    const maxIdx = Math.max(0, waypoints.length - 1);
    this.targetWaypointIdx = Math.max(0, Math.min(maxIdx, idx));
    this.renderIfPaused();
  }

  recenter() {
    this.camera.rotY = Math.PI / 4;
    this.camera.tilt = 0.65;
    this.camera.targetZoom = 1.0;
    this.renderIfPaused();
  }

  destroy() {
    this.isDestroyed = true;
    if (this.animationLoop) {
      this.animationLoop.stop();
    }
    if (typeof this._unsubscribeStore === 'function') {
      this._unsubscribeStore();
      this._unsubscribeStore = null;
    }
    if (typeof this._keydownCleanup === 'function') {
      this._keydownCleanup();
      this._keydownCleanup = null;
    }
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function' && this.handleVisibilityChange) {
      document.removeEventListener('visibilitychange', this.handleVisibilityChange);
      this.handleVisibilityChange = null;
    }
    if (this.canvas) {
      this.canvas.removeEventListener('pointerdown', this.handlePointerDown);
      this.canvas.removeEventListener('wheel', this.handleWheel);
      if (this.handleTouchStart) this.canvas.removeEventListener('touchstart', this.handleTouchStart);
      if (this.handleTouchMove) this.canvas.removeEventListener('touchmove', this.handleTouchMove);
    }
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    window.removeEventListener('resize', this.handleResize);
  }
}
