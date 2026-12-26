import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { PetSanctuaryCanvas } from '../src/components/PetSanctuaryCanvas.js';
import { Dance3DInteractiveCanvas } from '../src/services/dance3DService.js';
import { store } from '../src/state/store.js';

let passed = 0;
let failed = 0;

function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  ✅ PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ FAIL: ${name}\n     ${err.stack || err.message}`);
  }
}

// Deterministic RAF stubs so animation loops never run asynchronously
globalThis.requestAnimationFrame = () => 1;
globalThis.cancelAnimationFrame = () => {};

function createInstrumentedContext(canvasEl) {
  const counts = {
    createLinearGradient: 0,
    createRadialGradient: 0,
    drawImage: 0,
    stroke: 0,
    shadowBlurSet: 0,
    filterSet: 0,
    drawImageSources: []
  };

  const base = {
    canvas: canvasEl,
    clearRect: () => {},
    fillRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    ellipse: () => {},
    rect: () => {},
    roundRect: () => {},
    fill: () => {},
    stroke: () => { counts.stroke += 1; },
    save: () => {},
    restore: () => {},
    scale: () => {},
    translate: () => {},
    rotate: () => {},
    setLineDash: () => {},
    setTransform: () => {},
    resetTransform: () => {},
    measureText: (t) => ({ width: (t || '').length * 8 }),
    fillText: () => {},
    strokeText: () => {},
    drawImage: (src) => {
      counts.drawImage += 1;
      counts.drawImageSources.push(src);
    },
    createLinearGradient: () => {
      counts.createLinearGradient += 1;
      return { addColorStop: () => {} };
    },
    createRadialGradient: () => {
      counts.createRadialGradient += 1;
      return { addColorStop: () => {} };
    },
    _shadowBlur: 0,
    _filter: 'none'
  };

  const ctx = new Proxy(base, {
    set(target, prop, value) {
      if (prop === 'shadowBlur') {
        counts.shadowBlurSet += 1;
        target._shadowBlur = value;
        return true;
      }
      if (prop === 'filter') {
        counts.filterSet += 1;
        target._filter = value;
        return true;
      }
      target[prop] = value;
      return true;
    },
    get(target, prop) {
      if (prop === 'shadowBlur') return target._shadowBlur;
      if (prop === 'filter') return target._filter;
      if (prop in target) return target[prop];
      return () => {};
    }
  });

  return {
    ctx,
    counts,
    reset() {
      counts.createLinearGradient = 0;
      counts.createRadialGradient = 0;
      counts.drawImage = 0;
      counts.stroke = 0;
      counts.shadowBlurSet = 0;
      counts.filterSet = 0;
      counts.drawImageSources = [];
    }
  };
}

function createContainer(width = 600, height = 480) {
  const el = document.createElement('div');
  el.width = width;
  el.height = height;
  el.clientWidth = width;
  el.clientHeight = height;
  el.getBoundingClientRect = () => ({ width: el.width, height: el.height, left: 0, top: 0 });
  return el;
}

console.log('\n--- 1. PetSanctuaryCanvas steady-state caching & zero hot-loop allocations/blurs ---');

check('PetSanctuaryCanvas.render makes 0 store reads, 0 gradient allocs, and 0 blur/filter calls over 60 steady frames', () => {
  window.devicePixelRatio = 2;
  const sanct = store.getPetSanctuaryState();
  sanct.petBondMap['1'] = { level: 3, xp: 120, pearlyGleamUntil: Date.now() + 60_000 };

  let getPetCalls = 0;
  let getPearlyCalls = 0;
  let getGearCalls = 0;
  const origGetPet = store.getPet.bind(store);
  const origGetPearly = store.getPearlyGleamStatus.bind(store);
  const origGetGear = store.getEquippedPetStudioGear.bind(store);

  store.getPet = (...args) => { getPetCalls += 1; return origGetPet(...args); };
  store.getPearlyGleamStatus = (...args) => { getPearlyCalls += 1; return origGetPearly(...args); };
  store.getEquippedPetStudioGear = (...args) => { getGearCalls += 1; return origGetGear(...args); };

  try {
    const container = createContainer(600, 480);
    // Omit options.gear so fallback store.getEquippedPetStudioGear path is also exercised
    const canvas = new PetSanctuaryCanvas(container, { petId: '1' });
    canvas.stopLoop();

    // Verify initial snapshot loaded once in constructor
    assert.equal(getPetCalls, 1, 'constructor loads pet snapshot once');
    assert.equal(getPearlyCalls, 1, 'constructor loads pearly gleam status once');
    assert.equal(getGearCalls, 1, 'constructor loads equipped gear once');

    // Swap main ctx to instrumented context and warm up gradient cache once
    const tracked = createInstrumentedContext(canvas.canvas);
    canvas.ctx = tracked.ctx;
    canvas._ensureGradientCache(tracked.ctx);
    tracked.reset();
    getPetCalls = 0;
    getPearlyCalls = 0;
    getGearCalls = 0;

    for (let i = 0; i < 60; i++) {
      canvas.update(0.016);
      canvas.render();
    }

    assert.equal(getPetCalls, 0, 'zero store.getPet calls during 60 steady frames');
    assert.equal(getPearlyCalls, 0, 'zero store.getPearlyGleamStatus calls during 60 steady frames');
    assert.equal(getGearCalls, 0, 'zero store.getEquippedPetStudioGear calls during 60 steady frames');
    assert.equal(tracked.counts.createLinearGradient, 0, 'zero createLinearGradient calls during 60 steady frames');
    assert.equal(tracked.counts.createRadialGradient, 0, 'zero createRadialGradient calls during 60 steady frames');
    assert.equal(tracked.counts.shadowBlurSet, 0, 'zero shadowBlur writes during 60 steady frames');
    assert.equal(tracked.counts.filterSet, 0, 'zero filter writes during 60 steady frames');

    const backdropBlits = tracked.counts.drawImageSources.filter((src) => src === canvas._backdropSprite.canvas).length;
    assert.equal(backdropBlits, 60, 'backdrop offscreen canvas blitted exactly once per frame');

    canvas.destroy();
  } finally {
    store.getPet = origGetPet;
    store.getPearlyGleamStatus = origGetPearly;
    store.getEquippedPetStudioGear = origGetGear;
  }
});

console.log('\n--- 2. PetSanctuaryCanvas snapshot invalidation, resize rebuilds & destroy cleanup ---');

check('PetSanctuaryCanvas refreshes snapshot on setPetId and subscribed store slices, ignores unrelated slices, and unsubscribes on destroy', () => {
  const sanct = store.getPetSanctuaryState();
  sanct.petBondMap['1'] = { level: 1, xp: 0, pearlyGleamUntil: 0 };
  sanct.petBondMap['2'] = { level: 2, xp: 50, pearlyGleamUntil: Date.now() + 60_000 };

  let getPetCalls = 0;
  const origGetPet = store.getPet.bind(store);
  store.getPet = (...args) => { getPetCalls += 1; return origGetPet(...args); };

  try {
    const container = createContainer(600, 480);
    const canvas = new PetSanctuaryCanvas(container, { petId: '1' });
    canvas.stopLoop();

    assert.equal(canvas._petSnapshot.petId, '1');
    assert.equal(canvas._petSnapshot.isPearly, false);
    getPetCalls = 0;

    // Unrelated slice should not trigger snapshot refresh
    store.notify(['battle']);
    store.notify(['world_map']);
    assert.equal(getPetCalls, 0, 'unrelated store slices do not invalidate snapshot');

    // Subscribed slice updates pearly gleam immediately
    sanct.petBondMap['1'].pearlyGleamUntil = Date.now() + 60_000;
    store.notify(['pet_sanctuary']);
    assert.equal(getPetCalls, 1, 'pet_sanctuary slice refreshes snapshot');
    assert.equal(canvas._petSnapshot.isPearly, true, 'pearly gleam status updated immediately');

    // setPetId updates snapshot immediately
    canvas.setPetId('2');
    assert.equal(getPetCalls, 2, 'setPetId refreshes snapshot');
    assert.equal(canvas._petSnapshot.petId, '2');
    assert.equal(canvas._petSnapshot.isPearly, true);

    // destroy unsubscribes and releases references
    canvas.destroy();
    assert.equal(canvas._storeUnsubscribe, null, 'store unsubscribe cleared on destroy');
    assert.equal(canvas._backdropSprite, null, 'backdrop sprite released on destroy');
    assert.equal(canvas._sprites, null, 'sprite cache released on destroy');
    assert.equal(canvas._placeholderSprites, null, 'placeholder sprite map released on destroy');
    assert.equal(canvas._grassGrad, null, 'grassGrad released on destroy');
    assert.equal(canvas._waterGrad, null, 'waterGrad released on destroy');
    assert.equal(canvas._petSnapshot, null, 'pet snapshot released on destroy');

    getPetCalls = 0;
    store.notify(['pets', 'pet_sanctuary']);
    assert.equal(getPetCalls, 0, 'no store reads after destroy');
  } finally {
    store.getPet = origGetPet;
  }
});

check('PetSanctuaryCanvas.handleResize rebuilds offscreen backdrop at new dimensions and capped DPR', () => {
  window.devicePixelRatio = 3; // Should cap at 2
  const container = createContainer(600, 480);
  const canvas = new PetSanctuaryCanvas(container, { petId: '1' });
  canvas.stopLoop();

  const initialBackdrop = canvas._backdropSprite.canvas;
  assert.equal(canvas._backdropSprite.dpr, 2, 'DPR capped at 2');
  assert.equal(initialBackdrop.width, 1200, 'initial backdrop width = 600 * 2');
  assert.equal(initialBackdrop.height, 960, 'initial backdrop height = 480 * 2');

  container.width = 800;
  container.height = 500;
  canvas.handleResize();

  assert.notEqual(canvas._backdropSprite.canvas, initialBackdrop, 'backdrop canvas rebuilt on resize');
  assert.equal(canvas._backdropSprite.width, 800, 'rebuilt backdrop logical width = 800');
  assert.equal(canvas._backdropSprite.height, 500, 'rebuilt backdrop logical height = 500');
  assert.equal(canvas._backdropSprite.canvas.width, 1600, 'rebuilt backdrop backing width = 800 * 2');
  assert.equal(canvas._backdropSprite.canvas.height, 1000, 'rebuilt backdrop backing height = 500 * 2');

  canvas.destroy();
  window.devicePixelRatio = 1;
});

console.log('\n--- 3. Dance3DInteractiveCanvas zero hot-loop allocations/blurs & destroy cleanup ---');

check('Dance3DInteractiveCanvas.render makes 0 filter, 0 shadowBlur, and 0 gradient allocs across Normal, Fever + Starbursts, and Freeze modes', () => {
  window.devicePixelRatio = 3; // Should cap at 2
  const canvasEl = document.createElement('canvas');
  canvasEl.width = 320;
  canvasEl.height = 320;
  const tracked = createInstrumentedContext(canvasEl);
  canvasEl.getContext = () => tracked.ctx;

  const dance = new Dance3DInteractiveCanvas(canvasEl, {
    petId: 'rex',
    stage: 2,
    currentMove: 'star_jump',
    bpm: 120
  });
  dance.stop();

  assert.ok(dance._sprites.turntableShadowNormal, 'pre-baked normal turntable shadow');
  assert.ok(dance._sprites.turntableShadowFever, 'pre-baked fever turntable shadow');
  assert.ok(dance._sprites.turntableRimNormal, 'pre-baked normal turntable rim');
  assert.ok(dance._sprites.turntableRimFever, 'pre-baked fever turntable rim');
  assert.ok(dance._sprites.petBody, 'pre-baked pet body glow');
  assert.ok(dance._sprites.freezeAura, 'pre-baked freeze aura');
  assert.ok(dance._sprites.discoBall, 'pre-baked disco ball');
  assert.equal(dance._spritesDpr, 2, 'offscreen sprites DPR capped at 2');
  assert.equal(dance._starburstSprites.size, 4, 'all 4 starburst colors pre-baked');

  tracked.reset();

  // 20 frames normal mode
  for (let i = 0; i < 20; i++) {
    dance.time += 0.016;
    dance.update(16);
    dance.render();
  }

  // 20 frames Fever mode with 35 starburst particles
  dance.isFeverActive = true;
  dance.spawnStarBurst(35);
  for (let i = 0; i < 20; i++) {
    dance.time += 0.016;
    dance.update(16);
    dance.render();
  }

  // 20 frames Freeze Statue mode
  dance.triggerFreeze(true);
  for (let i = 0; i < 20; i++) {
    dance.render();
  }

  assert.equal(tracked.counts.filterSet, 0, 'zero ctx.filter writes across all 60 frames');
  assert.equal(tracked.counts.shadowBlurSet, 0, 'zero ctx.shadowBlur writes across all 60 frames');
  assert.equal(tracked.counts.createRadialGradient, 0, 'zero createRadialGradient calls across all 60 frames');
  assert.equal(tracked.counts.createLinearGradient, 0, 'zero createLinearGradient calls across all 60 frames');
  assert.ok(tracked.counts.drawImage > 60, 'pre-baked sprites blitted via drawImage');

  dance.destroy();
  assert.equal(dance._sprites, null, 'sprites released on destroy');
  assert.equal(dance._starburstSprites, null, 'starburst sprite map released on destroy');
  assert.equal(dance._bodyGrad, null, 'bodyGrad released on destroy');
  assert.equal(dance._headGrad, null, 'headGrad released on destroy');
  assert.equal(dance._ballGrad, null, 'ballGrad released on destroy');
  assert.equal(dance._gradCtx, null, 'gradCtx released on destroy');
  window.devicePixelRatio = 1;
});

console.log('\n--- 4. Clean fallback when offscreen canvas creation is unavailable ---');

check('Both canvases fall back cleanly to cached gradients and non-blurred draws when offscreen canvases are unavailable', () => {
  const origCreateElement = document.createElement;
  let canvasCount = 0;

  // Allow only the primary mount canvas for PetSanctuaryCanvas; return null-context canvases for offscreen requests
  document.createElement = (tag) => {
    const el = origCreateElement(tag);
    if (String(tag).toLowerCase() === 'canvas') {
      canvasCount += 1;
      if (canvasCount > 1) {
        el.getContext = () => null;
      }
    }
    return el;
  };

  try {
    const container = createContainer(600, 480);
    const petCanvas = new PetSanctuaryCanvas(container, { petId: '1' });
    petCanvas.stopLoop();
    assert.equal(petCanvas._backdropSprite, null, 'backdrop sprite is null in constrained env');

    const petTracked = createInstrumentedContext(petCanvas.canvas);
    petCanvas.ctx = petTracked.ctx;
    petCanvas._ensureGradientCache(petTracked.ctx);
    petTracked.reset();

    for (let i = 0; i < 10; i++) {
      petCanvas.update(0.016);
      petCanvas.render();
    }
    assert.equal(petTracked.counts.createLinearGradient, 0, 'fallback reuses cached skyGrad');
    assert.equal(petTracked.counts.createRadialGradient, 0, 'fallback reuses cached grassGrad/waterGrad');
    assert.equal(petTracked.counts.shadowBlurSet, 0, 'fallback performs non-blurred draws');
    petCanvas.destroy();

    // Dance3D with unavailable offscreen canvases
    const danceEl = origCreateElement('canvas');
    danceEl.width = 320;
    danceEl.height = 320;
    const danceTracked = createInstrumentedContext(danceEl);
    danceEl.getContext = () => danceTracked.ctx;

    const dance = new Dance3DInteractiveCanvas(danceEl, { petId: 'rex', stage: 1 });
    dance.stop();
    assert.equal(dance._sprites.turntableShadowNormal, null, 'dance offscreen sprites null in constrained env');
    dance.isFeverActive = true;
    dance.spawnStarBurst(15);
    danceTracked.reset();

    for (let i = 0; i < 10; i++) {
      dance.time += 0.016;
      dance.update(16);
      dance.render();
    }
    dance.triggerFreeze(true);
    dance.render();

    assert.equal(danceTracked.counts.createRadialGradient, 0, 'dance fallback reuses cached gradients');
    assert.equal(danceTracked.counts.shadowBlurSet, 0, 'dance fallback performs non-blurred draws');
    assert.equal(danceTracked.counts.filterSet, 0, 'dance fallback performs zero ctx.filter blurs');
    dance.destroy();
  } finally {
    document.createElement = origCreateElement;
  }
});

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================`);
if (failed > 0) {
  process.exit(1);
}
