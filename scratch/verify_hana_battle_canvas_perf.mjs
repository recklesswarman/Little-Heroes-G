import assert from 'node:assert/strict';
import { HanaBattle3DService } from '../src/services/hanaBattle3DService.js';

let passed = 0;
let failed = 0;

function check(cond, msg) {
  if (cond) {
    passed++;
    console.log(`  ✅ PASS: ${msg}`);
  } else {
    failed++;
    console.error(`  ❌ FAIL: ${msg}`);
  }
}

function createMock2DContext() {
  const counts = {
    createLinearGradient: 0,
    createRadialGradient: 0,
    shadowBlurNonZero: 0,
    save: 0,
    restore: 0,
    drawImage: 0
  };
  let _shadowBlur = 0;

  const makeGrad = () => ({ addColorStop() {} });

  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    get shadowBlur() {
      return _shadowBlur;
    },
    set shadowBlur(val) {
      _shadowBlur = val;
      if (val > 0) counts.shadowBlurNonZero++;
    },
    createLinearGradient() {
      counts.createLinearGradient++;
      return makeGrad();
    },
    createRadialGradient() {
      counts.createRadialGradient++;
      return makeGrad();
    },
    save() { counts.save++; },
    restore() { counts.restore++; },
    clearRect() {},
    fillRect() {},
    strokeRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    roundRect() {},
    fill() {},
    stroke() {},
    clip() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    resetTransform() {},
    fillText() {},
    measureText(text) { return { width: String(text || '').length * 7 }; },
    drawImage() { counts.drawImage++; }
  };

  const resetCounts = () => {
    for (const key of Object.keys(counts)) {
      counts[key] = 0;
    }
  };

  return { ctx, counts, resetCounts };
}

function createMockCanvas(ctx, width = 600, height = 420) {
  let rectW = width;
  let rectH = height;
  return {
    width,
    height,
    parentElement: {
      getBoundingClientRect: () => ({ width: rectW, height: rectH })
    },
    setViewport(w, h) {
      rectW = w;
      rectH = h;
    },
    getContext(kind) {
      return kind === '2d' ? ctx : null;
    }
  };
}

console.log('🧪 Running HanaBattle3DService Canvas Perf & Allocation Regression Tests...\n');

// ---------------------------------------------------------------------------
// 1. Steady-state battle loop (120 frames): zero per-frame gradients, zero shadowBlur, zero splice
// ---------------------------------------------------------------------------
console.log('--- 1. 120-frame battle loop with laser foam, shields, bombs, and hazards ---');
{
  const service = new HanaBattle3DService();
  const { ctx, counts, resetCounts } = createMock2DContext();
  const canvas = createMockCanvas(ctx, 640, 440);

  service.canvas = canvas;
  service.ctx = ctx;
  service.width = 640;
  service.height = 440;
  service.isInitialized = true;
  service.isDestroyed = false;
  service.hasLaserEquipped = true;
  service.setEquippedWeapon({ weapon: { title: 'Laser Toothbrush Saber', icon: '⚔️' }, multiplier: 1.25 });
  service.isScrubbing = true;
  service.isDeflectActive = true;
  service.deflectTimer = 999;
  service.setMintyShieldState({ active: true, integrity: 3, maxIntegrity: 3, remainingSec: 999 });
  service.warriorTeeth[0].cleanPct = 100;
  service.warriorTeeth[1].cleanPct = 65;
  service.warriorTeeth[2].cleanPct = 100;
  service.warriorTeeth[2].fireFlash = 1.0;
  service.warriorTeeth[3].cleanPct = 20;
  service.warriorTeeth[4].cleanPct = 100;
  service.warriorTeeth.forEach((t) => { t.shieldRaised = true; });
  service.caramelBombs = [
    {
      x: 300, y: 180, z: 60, vx: 0, vy: 0, vz: 0, radius: 18, color: '#f97316',
      hazard: { id: 'cinnamon_fireballs', color: '#f97316' },
      trail: Array.from({ length: 7 }, (_, i) => ({ x: 300 - i * 3, y: 180 - i * 3, radius: 18 }))
    },
    {
      x: 240, y: 200, z: 55, vx: 0, vy: 0, vz: 0, radius: 16, color: '#84cc16',
      hazard: { id: 'sour_apple_acid_drops', color: '#84cc16' },
      trail: Array.from({ length: 7 }, (_, i) => ({ x: 240 - i * 3, y: 200 - i * 3, radius: 16 }))
    }
  ];

  // Instrument splice on foamParticles array to verify zero splice calls
  let foamSpliceCalls = 0;
  const origSplice = Array.prototype.splice;
  service.foamParticles.splice = function patchedSplice(...args) {
    foamSpliceCalls++;
    return origSplice.apply(this, args);
  };

  // Fill foam pool to 100-particle cap via onFoamStream & onFoamSplashImpact
  for (let i = 0; i < 16; i++) {
    service.onFoamStream(1.0, true, 0);
  }
  service.onFoamSplashImpact();
  check(service.foamParticles.length === 100, `foamParticles stays capped at 100 slots (got ${service.foamParticles.length})`);
  check(foamSpliceCalls === 0, `onFoamStream/onFoamSplashImpact perform 0 splice calls (got ${foamSpliceCalls})`);

  // Frame 1: initial cache warm-up
  service.clock += 0.016;
  service.renderProceduralScene(0.016);
  const warmupLinear = counts.createLinearGradient;
  const warmupRadial = counts.createRadialGradient;
  check(warmupLinear > 0 && warmupRadial > 0, `initial frame warms gradient cache (linear=${warmupLinear}, radial=${warmupRadial})`);

  // Frames 2..121 (120 steady-state frames)
  resetCounts();
  let maxFoamLen = 0;
  let expiredAndRecycled = 0;

  for (let frame = 0; frame < 120; frame++) {
    service.clock += 0.016;
    service.deflectTimer = 999;
    service.mintyShieldState.remainingSec = 999;
    service.warriorTeeth[2].fireFlash = 1.0;
    service.caramelBombs.forEach((b) => { b.z = 55; b.x = 280; b.y = 180; });

    // Force some particles to expire every few frames and replenish via pool
    if (frame % 10 === 0 && service.foamParticles.length >= 20) {
      for (let k = 0; k < 20; k++) {
        service.foamParticles[k].life = 0.01;
      }
      expiredAndRecycled += 20;
    }
    service.onFoamStream(1.0, frame % 2 === 0, 0);
    if (frame % 15 === 0) {
      service.onFoamSplashImpact();
    }
    maxFoamLen = Math.max(maxFoamLen, service.foamParticles.length);

    service.renderProceduralScene(0.016);
  }

  check(counts.createLinearGradient === 0, `120 steady-state battle frames allocate 0 linear gradients (got ${counts.createLinearGradient})`);
  check(counts.createRadialGradient === 0, `120 steady-state battle frames allocate 0 radial gradients (got ${counts.createRadialGradient})`);
  check(counts.shadowBlurNonZero === 0, `120 steady-state battle frames set 0 non-zero shadowBlur values (got ${counts.shadowBlurNonZero})`);
  check(foamSpliceCalls === 0, `120 frames of recycling 100 foam particles perform 0 splice calls (got ${foamSpliceCalls})`);
  check(maxFoamLen === 100 && expiredAndRecycled > 0, `foam pool recycled expired particles cleanly at 100-slot cap (max=${maxFoamLen}, recycled=${expiredAndRecycled})`);

  // Resize triggers cache rebuild once, then 0 allocations on subsequent frames
  resetCounts();
  canvas.setViewport(800, 520);
  service.handleResize();
  const resizeLinear = counts.createLinearGradient;
  const resizeRadial = counts.createRadialGradient;
  check(resizeLinear > 0 && resizeRadial > 0, `handleResize() rebuilds cached gradients once (linear=${resizeLinear}, radial=${resizeRadial})`);

  resetCounts();
  for (let frame = 0; frame < 30; frame++) {
    service.clock += 0.016;
    service.renderProceduralScene(0.016);
  }
  check(
    counts.createLinearGradient === 0 && counts.createRadialGradient === 0,
    `30 post-resize frames allocate 0 gradients (linear=${counts.createLinearGradient}, radial=${counts.createRadialGradient})`
  );

  // Boss switch rebuilds cache once, then 0 allocations
  resetCounts();
  service.setBoss({ id: 'plaque_kraken', name: 'Plaque Kraken', color: '#06b6d4' });
  service.renderProceduralScene(0.016);
  const bossRebuildGrads = counts.createLinearGradient + counts.createRadialGradient;
  check(bossRebuildGrads > 0, `setBoss() triggers gradient cache rebuild (${bossRebuildGrads} gradients)`);

  resetCounts();
  for (let frame = 0; frame < 20; frame++) {
    service.clock += 0.016;
    service.renderProceduralScene(0.016);
  }
  check(
    counts.createLinearGradient === 0 && counts.createRadialGradient === 0,
    `20 post-boss-switch frames allocate 0 gradients (linear=${counts.createLinearGradient}, radial=${counts.createRadialGradient})`
  );

  // Victory transition rebuilds cache once, then 0 allocations across 60 victory frames
  resetCounts();
  service.onCleanseVictory();
  service.clock += 0.016;
  service.renderProceduralScene(0.016);
  const victoryWarmupGrads = counts.createLinearGradient + counts.createRadialGradient;
  check(victoryWarmupGrads > 0, `onCleanseVictory() warms victory gradient cache (${victoryWarmupGrads} gradients)`);

  resetCounts();
  for (let frame = 0; frame < 60; frame++) {
    service.clock += 0.016;
    service.renderProceduralScene(0.016);
  }
  check(
    counts.createLinearGradient === 0 && counts.createRadialGradient === 0,
    `60 steady-state victory frames allocate 0 gradients (linear=${counts.createLinearGradient}, radial=${counts.createRadialGradient})`
  );
  check(counts.shadowBlurNonZero === 0, `60 steady-state victory frames set 0 non-zero shadowBlur values (got ${counts.shadowBlurNonZero})`);

  service.destroy();
  check(service._renderCache === null, 'destroy() clears _renderCache');
  check(service._glowSpriteCache.size === 0 && service._dropShadowSprite === null, 'destroy() clears offscreen sprite caches');
}

// ---------------------------------------------------------------------------
// 2. Offscreen glow sprite stamping when document.createElement('canvas') exists
// ---------------------------------------------------------------------------
console.log('\n--- 2. Pre-rendered offscreen glow sprite stamping & destroy cleanup ---');
{
  const prevDocument = globalThis.document;
  let offscreenCanvasesCreated = 0;
  const createdSprites = [];

  globalThis.document = {
    createElement(tag) {
      assert.equal(tag, 'canvas');
      offscreenCanvasesCreated++;
      const { ctx: sctx } = createMock2DContext();
      const el = {
        width: 0,
        height: 0,
        getContext(kind) { return kind === '2d' ? sctx : null; }
      };
      createdSprites.push(el);
      return el;
    }
  };

  try {
    const service = new HanaBattle3DService();
    const { ctx, counts, resetCounts } = createMock2DContext();
    service.ctx = ctx;
    service.width = 600;
    service.height = 420;

    for (let i = 0; i < 15; i++) {
      service.onFoamStream(1.0, true, 0);
    }
    resetCounts();
    service.renderFoamParticles(ctx, 0.016);
    const firstFrameDrawImages = counts.drawImage;
    const spritesAfterFrame1 = offscreenCanvasesCreated;

    service.renderFoamParticles(ctx, 0.016);
    check(firstFrameDrawImages > 0, `renderFoamParticles stamps laser glow sprites with drawImage (calls=${firstFrameDrawImages})`);
    check(
      offscreenCanvasesCreated === spritesAfterFrame1 && spritesAfterFrame1 === 1,
      `laser glow sprite is pre-rendered once and reused across particles/frames (created=${offscreenCanvasesCreated})`
    );
    check(counts.shadowBlurNonZero === 0, `renderFoamParticles sets 0 shadowBlur with sprite path (got ${counts.shadowBlurNonZero})`);
    check(counts.save === 0 && counts.restore === 0, `renderFoamParticles runs 0 per-particle save/restore calls (save=${counts.save}, restore=${counts.restore})`);

    service.destroy();
    check(
      createdSprites.every((el) => el.width === 0 && el.height === 0),
      'destroy() zeroes offscreen sprite canvas dimensions to release backing memory'
    );
  } finally {
    globalThis.document = prevDocument;
  }
}

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);

if (failed > 0) {
  process.exit(1);
}
