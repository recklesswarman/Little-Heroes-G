import assert from 'node:assert/strict';
import { isWebGLSupported } from '../src/utils/webglSupport.js';
import { AnimatedCanvasBase, createCanvasAnimationLoop } from '../src/utils/canvasAnimationLoop.js';
import {
  resolvePetSpriteKey,
  createPetSpriteCache,
  drawCartoonEye
} from '../src/utils/petCanvasRendering.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}:`, err.message);
  }
}

console.log('🧪 Running Canvas Lifecycle & Rendering Helpers Unit Tests...\n');

// ---------------------------------------------------------------------------
// 1. isWebGLSupported()
// ---------------------------------------------------------------------------

await test('isWebGLSupported returns false when window or document is undefined', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  try {
    delete globalThis.window;
    delete globalThis.document;
    assert.equal(isWebGLSupported(), false);

    // window defined, document undefined
    globalThis.window = { WebGLRenderingContext: function () {} };
    assert.equal(isWebGLSupported(), false);
  } finally {
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

await test('isWebGLSupported checks webgl2, webgl, and experimental-webgl in order', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  try {
    const queried = [];
    globalThis.window = { WebGLRenderingContext: function () {} };
    globalThis.document = {
      createElement(tag) {
        assert.equal(tag, 'canvas');
        return {
          getContext(type) {
            queried.push(type);
            return type === 'experimental-webgl' ? {} : null;
          }
        };
      }
    };
    assert.equal(isWebGLSupported(), true);
    assert.deepEqual(queried, ['webgl2', 'webgl', 'experimental-webgl']);

    // webgl2 short-circuits
    const queried2 = [];
    globalThis.document = {
      createElement() {
        return {
          getContext(type) {
            queried2.push(type);
            return type === 'webgl2' ? {} : null;
          }
        };
      }
    };
    assert.equal(isWebGLSupported(), true);
    assert.deepEqual(queried2, ['webgl2']);

    // Returns false when no context is available
    globalThis.document = {
      createElement() {
        return { getContext: () => null };
      }
    };
    assert.equal(isWebGLSupported(), false);

    // Returns false when createElement/getContext throws
    globalThis.document = {
      createElement() {
        throw new Error('canvas blocked');
      }
    };
    assert.equal(isWebGLSupported(), false);
  } finally {
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }
});

await test('all four active modules re-export the shared isWebGLSupported helper', async () => {
  const [pet3D, dance3D, faceSvc, workoutStage] = await Promise.all([
    import('../src/services/pet3DService.js'),
    import('../src/services/dance3DService.js'),
    import('../src/services/petSkeletalFaceService.js'),
    import('../src/components/WorkoutHero3DStage.js')
  ]);
  assert.equal(pet3D.isWebGLSupported, isWebGLSupported);
  assert.equal(dance3D.isWebGLSupported, isWebGLSupported);
  assert.equal(faceSvc.isWebGLSupported, isWebGLSupported);
  assert.equal(workoutStage.isWebGLSupported, isWebGLSupported);
});

// ---------------------------------------------------------------------------
// 2. createCanvasAnimationLoop()
// ---------------------------------------------------------------------------

await test('createCanvasAnimationLoop clamps ms dt, schedules RAF, and cancels on stop()', () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const scheduled = new Map();
  const cancelled = [];
  let nextId = 1;

  globalThis.requestAnimationFrame = (cb) => {
    const id = nextId++;
    scheduled.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    cancelled.push(id);
    scheduled.delete(id);
  };

  try {
    const frames = [];
    const loop = createCanvasAnimationLoop({
      maxDt: 32,
      unit: 'ms',
      now: () => 1000,
      onFrame: (dt, ts) => frames.push({ dt, ts })
    });

    assert.equal(loop.isRunning, false);
    assert.equal(loop.rafId, null);
    assert.equal(loop.lastTimestamp, 1000);

    loop.start();
    assert.equal(loop.isRunning, true);
    assert.equal(loop.rafId, 1);

    // Calling start() while already running does not double-schedule
    loop.start();
    assert.equal(loop.rafId, 1);
    assert.equal(scheduled.size, 1);

    // Normal 16ms frame
    scheduled.get(1)(1016);
    assert.deepEqual(frames[0], { dt: 16, ts: 1016 });
    assert.equal(loop.lastTimestamp, 1016);
    assert.equal(loop.rafId, 2);

    // Spike frame (500ms) clamped to 32ms
    scheduled.get(2)(1516);
    assert.deepEqual(frames[1], { dt: 32, ts: 1516 });
    assert.equal(loop.lastTimestamp, 1516);
    assert.equal(loop.rafId, 3);

    // Stop cancels pending RAF and ignores subsequent ticks
    loop.stop();
    assert.equal(loop.isRunning, false);
    assert.equal(loop.rafId, null);
    assert.deepEqual(cancelled, [3]);

    loop.tick(1532);
    assert.equal(frames.length, 2);
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancel;
  }
});

await test('createCanvasAnimationLoop supports seconds unit clamping (maxDt: 0.032)', () => {
  const frames = [];
  const loop = createCanvasAnimationLoop({
    maxDt: 0.032,
    unit: 'seconds',
    now: () => 500,
    onFrame: (dt) => frames.push(dt)
  });

  loop.start();
  loop.tick(516); // 16ms => 0.016s
  loop.tick(1516); // 1000ms => clamped to 0.032s
  loop.stop();

  assert.equal(frames.length, 2);
  assert.ok(Math.abs(frames[0] - 0.016) < 1e-9);
  assert.equal(frames[1], 0.032);
});

await test('AnimatedCanvasBase guards null animationLoop and stops previous loop on re-init', () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const cancelled = [];
  let nextId = 50;

  globalThis.requestAnimationFrame = () => nextId++;
  globalThis.cancelAnimationFrame = (id) => { cancelled.push(id); };

  try {
    const base = new AnimatedCanvasBase();
    assert.equal(base.animationLoop, null);
    assert.equal(base.isRunning, false);
    assert.equal(base.rafId, null);
    assert.equal(base.lastTimestamp, null);

    // Calling lifecycle methods before initAnimationLoop must not throw
    base.start();
    base.loop(100);
    base.stop();
    assert.equal(base.isRunning, false);

    const firstFrames = [];
    base.initAnimationLoop({
      maxDt: 32,
      unit: 'ms',
      now: () => 200,
      onFrame: (dt) => firstFrames.push(dt)
    });
    base.start();
    const firstRaf = base.rafId;
    assert.equal(base.isRunning, true);
    assert.equal(firstRaf, 50);

    // Re-initializing stops and cancels the active loop before replacing it
    const secondFrames = [];
    base.initAnimationLoop({
      maxDt: 32,
      unit: 'ms',
      now: () => 300,
      onFrame: (dt) => secondFrames.push(dt)
    });
    assert.deepEqual(cancelled, [firstRaf]);
    assert.equal(base.isRunning, false);
    assert.equal(base.rafId, null);
    assert.equal(base.lastTimestamp, 300);

    base.start();
    base.loop(316);
    assert.deepEqual(firstFrames, []);
    assert.deepEqual(secondFrames, [16]);
    base.stop();
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancel;
  }
});

// ---------------------------------------------------------------------------
// 3. createPetSpriteCache() & resolvePetSpriteKey()
// ---------------------------------------------------------------------------

await test('resolvePetSpriteKey normalizes casing, missing ids, and numeric ids', () => {
  assert.equal(resolvePetSpriteKey('REX'), 'rex');
  assert.equal(resolvePetSpriteKey('Aqua'), 'aqua');
  assert.equal(resolvePetSpriteKey(null), 'rex');
  assert.equal(resolvePetSpriteKey('1', 'rex'), 'rex');
  assert.equal(resolvePetSpriteKey('4', 'aqua'), 'aqua');
  assert.equal(resolvePetSpriteKey(3, 'barnaby'), 'barnaby');
  assert.equal(resolvePetSpriteKey('99', undefined), 'rex');
});

await test('createPetSpriteCache lazily creates Image, reuses cache, and tracks readiness', () => {
  const created = [];
  const cache = createPetSpriteCache({
    createImage() {
      const img = { src: '', complete: false, naturalWidth: 0, onload: null };
      created.push(img);
      return img;
    }
  });

  // First call creates image, not yet loaded
  assert.equal(cache.getReadySprite('Rex', 'rex'), null);
  assert.equal(created.length, 1);
  assert.equal(created[0].src, 'assets/pets/rex.webp');
  assert.equal(cache.currentSrc, 'assets/pets/rex.webp');
  assert.equal(cache.isLoaded, false);

  // Repeated call with same key reuses cached Image without creating another
  assert.equal(cache.getReadySprite('1', 'rex'), null);
  assert.equal(created.length, 1);

  // Simulate load completion
  created[0].complete = true;
  created[0].naturalWidth = 256;
  created[0].onload();
  assert.equal(cache.isLoaded, true);
  assert.equal(cache.getReadySprite('rex', 'rex'), created[0]);

  // Switching pet key invalidates and creates a new Image
  assert.equal(cache.getReadySprite('aqua', 'aqua'), null);
  assert.equal(created.length, 2);
  assert.equal(created[1].src, 'assets/pets/aqua.webp');
  assert.equal(cache.isLoaded, false);

  // Stale onload from previous image must not mark new sprite as loaded
  created[0].onload();
  assert.equal(cache.isLoaded, false);
  assert.equal(cache.getReadySprite('aqua', 'aqua'), null);

  // New image finishes loading
  created[1].complete = true;
  created[1].naturalWidth = 256;
  created[1].onload();
  assert.equal(cache.getReadySprite('aqua', 'aqua'), created[1]);
});

// ---------------------------------------------------------------------------
// 4. drawCartoonEye()
// ---------------------------------------------------------------------------

function createMockCtx() {
  const ops = [];
  return {
    ops,
    strokeStyle: null,
    fillStyle: null,
    lineWidth: null,
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    translate(x, y) { ops.push(['translate', x, y]); },
    beginPath() { ops.push(['beginPath']); },
    arc(x, y, r, start, end) { ops.push(['arc', x, y, r, start, end]); },
    stroke() { ops.push(['stroke', this.strokeStyle, this.lineWidth]); },
    fill() { ops.push(['fill', this.fillStyle]); }
  };
}

await test('drawCartoonEye draws closed blink arc with exact parameters', () => {
  const ctx = createMockCtx();
  drawCartoonEye(ctx, {
    x: -14,
    y: -9,
    radius: 10,
    eyeColor: '#16a085',
    isClosed: true,
    blinkLineWidth: 4.5,
    blinkStartAngle: 0.2 * Math.PI,
    blinkEndAngle: 0.8 * Math.PI
  });

  assert.deepEqual(ctx.ops, [
    ['save'],
    ['translate', -14, -9],
    ['beginPath'],
    ['arc', 0, 0, 8, 0.2 * Math.PI, 0.8 * Math.PI],
    ['stroke', '#0f172a', 4.5],
    ['restore']
  ]);
});

await test('drawCartoonEye draws four-layer open eye (sclera, iris, pupil, gleam)', () => {
  const ctx = createMockCtx();
  drawCartoonEye(ctx, {
    x: 12,
    y: -6,
    radius: 20,
    eyeColor: '#0abde3',
    isClosed: false,
    gleamRatio: 0.22
  });

  assert.deepEqual(ctx.ops, [
    ['save'],
    ['translate', 12, -6],
    ['beginPath'],
    ['arc', 0, 0, 20, 0, Math.PI * 2],
    ['fill', '#ffffff'],
    ['beginPath'],
    ['arc', 0, 0, 13, 0, Math.PI * 2],
    ['fill', '#0abde3'],
    ['beginPath'],
    ['arc', 0, 0, 7, 0, Math.PI * 2],
    ['fill', '#0f172a'],
    ['beginPath'],
    ['arc', -5, -5, 4.4, 0, Math.PI * 2],
    ['fill', '#ffffff'],
    ['restore']
  ]);
});

// ---------------------------------------------------------------------------
// 5. Integration check on Canvas classes' timing, scaling, and destroy()
// ---------------------------------------------------------------------------

await test('PetSkeletalBodyCanvas, PetSkeletalFaceCanvas, and Dance3DInteractiveCanvas preserve dt units, time scaling, and destroy()', async () => {
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const cancelled = [];
  let nextId = 100;

  globalThis.requestAnimationFrame = () => nextId++;
  globalThis.cancelAnimationFrame = (id) => { cancelled.push(id); };

  const noop = () => {};
  const stubCtx = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') {
        return () => ({ addColorStop: noop });
      }
      return noop;
    }
  });
  const stubCanvas = { width: 200, height: 200, getContext: () => stubCtx };

  try {
    const { PetSkeletalBodyCanvas } = await import('../src/services/petSkeletalBodyService.js');
    const { PetSkeletalFaceCanvas } = await import('../src/services/petSkeletalFaceService.js');
    const { Dance3DInteractiveCanvas } = await import('../src/services/dance3DService.js');

    // Body canvas: seconds unit, maxDt 0.032
    const body = new PetSkeletalBodyCanvas(stubCanvas, { petId: 'rex' });
    assert.ok(body instanceof AnimatedCanvasBase);
    const bodyDts = [];
    body.update = (dt) => bodyDts.push(dt);
    body.render = noop;
    const bodyBaseTs = body.lastTimestamp;
    body.loop(bodyBaseTs + 1000);
    assert.equal(bodyDts[0], 0.032);
    const bodyRafBeforeStop = body.rafId;
    body.stop();
    assert.equal(body.isRunning, false);
    assert.equal(body.rafId, null);
    assert.ok(cancelled.includes(bodyRafBeforeStop));
    body.start();
    assert.equal(body.isRunning, true);
    const bodyRaf = body.rafId;
    assert.notEqual(bodyRaf, null);
    body.destroy();
    assert.equal(body.isRunning, false);
    assert.ok(cancelled.includes(bodyRaf));

    // Face canvas: ms unit, maxDt 32, time += dt * 0.002
    const face = new PetSkeletalFaceCanvas(stubCanvas, { petId: 'rex' });
    assert.ok(face instanceof AnimatedCanvasBase);
    const faceDts = [];
    face.update = (dt) => faceDts.push(dt);
    face.render = noop;
    const faceBaseTs = face.lastTimestamp;
    face.loop(faceBaseTs + 20);
    assert.ok(Math.abs(faceDts[0] - 20) < 1e-9);
    assert.ok(Math.abs(face.time - 20 * 0.002) < 1e-9);
    const faceRafBeforeStop = face.rafId;
    face.stop();
    assert.equal(face.isRunning, false);
    assert.equal(face.rafId, null);
    assert.ok(cancelled.includes(faceRafBeforeStop));
    face.start();
    assert.equal(face.isRunning, true);
    const faceRaf = face.rafId;
    assert.notEqual(faceRaf, null);
    face.destroy();
    assert.equal(face.isRunning, false);
    assert.ok(cancelled.includes(faceRaf));

    // Dance canvas: ms unit, maxDt 32, time += dt * 0.001
    const dance = new Dance3DInteractiveCanvas(stubCanvas, { petId: 'rex' });
    assert.ok(dance instanceof AnimatedCanvasBase);
    const danceDts = [];
    dance.update = (dt) => danceDts.push(dt);
    dance.render = noop;
    const danceBaseTs = dance.lastTimestamp;
    dance.loop(danceBaseTs + 50); // clamped to 32ms
    assert.equal(danceDts[0], 32);
    assert.ok(Math.abs(dance.time - 32 * 0.001) < 1e-9);
    const danceRafBeforeStop = dance.rafId;
    dance.stop();
    assert.equal(dance.isRunning, false);
    assert.equal(dance.rafId, null);
    assert.ok(cancelled.includes(danceRafBeforeStop));
    dance.start();
    assert.equal(dance.isRunning, true);
    const danceRaf = dance.rafId;
    assert.notEqual(danceRaf, null);
    dance.destroy();
    assert.equal(dance.isRunning, false);
    assert.ok(cancelled.includes(danceRaf));
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancel;
  }
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed ? 1 : 0);
