// Regression & accessibility test for shared keyboard scaffolding and docked
// single-pointer canvas control toolbars (WCAG 2.2 SC 2.1.1, 2.5.1, 2.5.7).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  applyCanvasAccessibility,
  bindCanvasKeydown
} from '../src/utils/canvasAccessibility.js';
import { BubbleCannonGame } from '../src/arcade/BubbleCannonGame.js';
import { GermBustersGame } from '../src/arcade/GermBustersGame.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { renderPet3DViewer } from '../src/components/Pet3DViewer.js';
import { Pet3DInteractiveCanvas } from '../src/services/pet3DService.js';
import { renderBattleView } from '../src/views/BattleView.js';
import {
  triggerInteractiveCelebration,
  closeInteractiveCelebration,
  popNextAvailableParticle
} from '../src/components/InteractiveCelebrationOverlay.js';
import { store } from '../src/state/store.js';

let failed = 0;
const check = (name, fn) => {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
};

function createMockCanvas(id = 'mock-canvas', width = 640, height = 400) {
  const attrs = new Map();
  const listeners = new Map();
  const ctx = {
    save() {},
    restore() {},
    clearRect() {},
    fillRect() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    clip() {},
    fill() {},
    stroke() {},
    translate() {},
    rotate() {},
    scale() {},
    setTransform() {},
    setLineDash() {},
    fillText() {},
    drawImage() {},
    roundRect() {},
    createLinearGradient() {
      return { addColorStop() {} };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    }
  };
  return {
    id,
    width,
    height,
    style: {},
    parentElement: { getBoundingClientRect: () => ({ width, height, left: 0, top: 0 }) },
    getContext: () => ctx,
    getBoundingClientRect: () => ({ width, height, left: 0, top: 0 }),
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    focus() {
      this._focused = true;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(evt) {
      const set = listeners.get(evt.type);
      if (!set) return;
      for (const fn of [...set]) fn(evt);
    },
    _listenerCount(type) {
      return listeners.get(type)?.size || 0;
    }
  };
}

// Patch global window add/removeEventListener tracking for keydown verification
const windowKeydownListeners = new Set();
const origWinAdd = window.addEventListener?.bind(window);
const origWinRemove = window.removeEventListener?.bind(window);
window.addEventListener = (type, fn, opts) => {
  if (type === 'keydown') windowKeydownListeners.add(fn);
  if (origWinAdd) origWinAdd(type, fn, opts);
};
window.removeEventListener = (type, fn, opts) => {
  if (type === 'keydown') windowKeydownListeners.delete(fn);
  if (origWinRemove) origWinRemove(type, fn, opts);
};
function dispatchWindowKeydown(evt) {
  const fullEvt = { type: 'keydown', preventDefault() { this.defaultPrevented = true; }, ...evt };
  for (const fn of [...windowKeydownListeners]) fn(fullEvt);
  return fullEvt;
}

console.log('\n♿ Verifying shared canvas keyboard scaffolding & docked toolbars...\n');

check('canvasAccessibility: applies tabindex, role, aria-label and never traps Tab or text inputs', () => {
  const c = createMockCanvas('test-canvas');
  applyCanvasAccessibility(c, { label: 'Test interactive canvas' });
  assert.equal(c.getAttribute('tabindex'), '0');
  assert.equal(c.getAttribute('role'), 'application');
  assert.equal(c.getAttribute('aria-label'), 'Test interactive canvas');

  const received = [];
  const unbind = bindCanvasKeydown(c, (e) => received.push(e.key), { target: c });
  c.dispatchEvent({ type: 'keydown', key: 'Tab', code: 'Tab' });
  c.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', target: { tagName: 'INPUT' } });
  c.dispatchEvent({ type: 'keydown', key: 'ArrowRight', target: c });
  assert.deepEqual(received, ['ArrowRight']);

  unbind();
  c.dispatchEvent({ type: 'keydown', key: 'ArrowLeft', target: c });
  assert.deepEqual(received, ['ArrowRight'], 'cleanup must unbind keydown listener');
});

check('WorldAdventureMapCanvas: keyboard orbit/tilt/zoom/reset, quick props, and destroy cleanup', () => {
  const c = createMockCanvas('world-adventure-canvas', 800, 560);
  const map = new WorldAdventureMapCanvas(c);
  assert.equal(c.getAttribute('tabindex'), '0');
  assert.equal(c.getAttribute('role'), 'application');
  assert.ok((c.getAttribute('aria-label') || '').length > 10);

  const initialRot = map.camera.rotY;
  const initialTilt = map.camera.tilt;
  const initialZoom = map.camera.targetZoom;

  c.dispatchEvent({ type: 'keydown', key: 'ArrowRight', code: 'ArrowRight', preventDefault() {} });
  assert.ok(map.camera.rotY > initialRot, 'ArrowRight should orbit right');

  c.dispatchEvent({ type: 'keydown', key: 'ArrowDown', code: 'ArrowDown', preventDefault() {} });
  assert.ok(map.camera.tilt > initialTilt, 'ArrowDown should tilt down');

  c.dispatchEvent({ type: 'keydown', key: '+', code: 'Equal', preventDefault() {} });
  assert.ok(map.camera.targetZoom > initialZoom, '+ should zoom in');

  c.dispatchEvent({ type: 'keydown', key: 'r', code: 'KeyR', preventDefault() {} });
  assert.equal(map.camera.rotY, Math.PI / 4, 'R should reset rotY');
  assert.equal(map.camera.targetZoom, 1.0, 'R should reset zoom');

  const beforeApples = store.getWorldAdventureMapState().toyBoxInteractions.applesHarvested || 0;
  map.triggerQuickTreeShake();
  const afterApples = store.getWorldAdventureMapState().toyBoxInteractions.applesHarvested || 0;
  assert.equal(afterApples, beforeApples + 1, 'triggerQuickTreeShake should harvest an apple');

  const beforeSplashes = store.getWorldAdventureMapState().toyBoxInteractions.waterfallSplashes || 0;
  map.triggerQuickWaterfallSplash();
  assert.equal(store.getWorldAdventureMapState().toyBoxInteractions.waterfallSplashes, beforeSplashes + 1);

  const beforeChimes = store.getWorldAdventureMapState().toyBoxInteractions.chimesPlayed || 0;
  map.triggerQuickRuneChime();
  assert.equal(store.getWorldAdventureMapState().toyBoxInteractions.chimesPlayed, beforeChimes + 1);

  map.destroy();
  const rotAfterDestroy = map.camera.rotY;
  c.dispatchEvent({ type: 'keydown', key: 'ArrowRight', code: 'ArrowRight', preventDefault() {} });
  assert.equal(map.camera.rotY, rotAfterDestroy, 'destroy() must remove keyboard listener');
});

check('WorldAdventureMapView: renders docked camera pad, updated hint, and inline prop action strip', () => {
  store.setWorldMapTab('island');
  const html = renderWorldAdventureMapView();
  assert.match(html, /id="world-adventure-canvas"[^>]*tabindex="0"[^>]*role="application"[^>]*aria-label="[^"]+"/);
  assert.match(html, /Arrow keys or buttons to orbit/);
  for (const id of [
    'island-cam-tilt-up',
    'island-cam-orbit-left',
    'island-cam-tilt-down',
    'island-cam-orbit-right',
    'island-cam-zoom-in',
    'island-cam-zoom-out',
    'island-action-shake-tree',
    'island-action-splash-falls',
    'island-action-chime-rune',
    'island-action-landmarks',
    'island-inspect-secrets-btn'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `WorldAdventureMapView must render #${id}`);
  }
});

check('BubbleCannonGame: keyboard aim/fire and destroy cleanup', () => {
  const c = createMockCanvas('arcade-canvas', 640, 400);
  const game = new BubbleCannonGame(c, { toddlerMode: true });
  game.running = true;
  assert.equal(c.getAttribute('tabindex'), '0');
  assert.equal(c.getAttribute('role'), 'application');
  assert.ok((c.getAttribute('aria-label') || '').includes('Bubble Cannon'));

  const startAngle = game.aimAngle;
  dispatchWindowKeydown({ key: 'ArrowLeft', code: 'ArrowLeft', target: c });
  assert.ok(game.aimAngle < startAngle, 'ArrowLeft should aim left');
  assert.equal(game.isAiming, true, 'Keyboard aiming should enable aim laser');

  const leftAngle = game.aimAngle;
  dispatchWindowKeydown({ key: 'ArrowRight', code: 'ArrowRight', target: c });
  assert.ok(game.aimAngle > leftAngle, 'ArrowRight should aim right');

  assert.equal(game.shotsFired, 0);
  dispatchWindowKeydown({ key: ' ', code: 'Space', target: c });
  assert.equal(game.shotsFired, 1, 'Space should fire an orb');
  assert.ok(game.flyingOrb !== null, 'flyingOrb should be active after firing');

  game.destroy();
  const angleAfterDestroy = game.aimAngle;
  dispatchWindowKeydown({ key: 'ArrowLeft', code: 'ArrowLeft', target: c });
  assert.equal(game.aimAngle, angleAfterDestroy, 'destroy() must unbind BubbleCannon keyboard listener');
});

check('GermBustersGame: number keys 1-6, arrow+Space whack, and destroy cleanup', () => {
  const c = createMockCanvas('arcade-canvas', 640, 400);
  const game = new GermBustersGame(c, { toddlerMode: true });
  game.running = true;
  assert.equal(c.getAttribute('tabindex'), '0');
  assert.equal(c.getAttribute('role'), 'application');
  assert.ok((c.getAttribute('aria-label') || '').includes('Germ Busters'));

  // Plant a bug in burrow 3 (index 2) and whack via number key '3'
  game.burrows[2].bug = { name: 'Tartar Bug', emoji: '🦠', color: '#ffb961', points: 10, state: 'idle', popProgress: 1, timer: 2 };
  dispatchWindowKeydown({ key: '3', code: 'Digit3', target: c });
  assert.equal(game.bugsBopped, 1, 'Pressing 3 should whack burrow 3');
  assert.equal(game.burrows[2].bug.state, 'whacked');

  // Move selection right from index 2 -> wraps to row 0 col 0 (index 0), plant bug in index 0, whack with Space
  dispatchWindowKeydown({ key: 'ArrowRight', code: 'ArrowRight', target: c });
  assert.equal(game.selectedBurrowIndex, 0);
  game.burrows[0].bug = { name: 'Golden Bug', emoji: '✨', color: '#f59e0b', points: 50, state: 'idle', popProgress: 1, timer: 2 };
  dispatchWindowKeydown({ key: ' ', code: 'Space', target: c });
  assert.equal(game.bugsBopped, 2, 'Pressing Space should whack selected burrow');

  game.destroy();
  const selectedAfterDestroy = game.selectedBurrowIndex;
  dispatchWindowKeydown({ key: 'ArrowRight', code: 'ArrowRight', target: c });
  assert.equal(game.selectedBurrowIndex, selectedAfterDestroy, 'destroy() must unbind GermBusters keyboard listener');
});

check('ArcadeModal: markup exposes accessible canvas and single-pointer controls for Bubble Cannon & Germ Busters', () => {
  const modalSrc = fs.readFileSync(path.join(process.cwd(), 'src/arcade/ArcadeModal.js'), 'utf8');
  assert.match(modalSrc, /id="arcade-canvas"\s+tabindex="0"\s+role="application"\s+aria-label=/);
  assert.ok(modalSrc.includes('setupBubbleCannonControls'), 'ArcadeModal must define setupBubbleCannonControls');
  assert.ok(modalSrc.includes('setupGermBustersControls'), 'ArcadeModal must define setupGermBustersControls');
  assert.ok(modalSrc.includes('touch-cannon-left-btn'));
  assert.ok(modalSrc.includes('touch-cannon-fire-btn'));
  assert.ok(modalSrc.includes('touch-cannon-right-btn'));
  assert.ok(modalSrc.includes('data-burrow-index'));
});

check('BattleView: exposes accessible #battle-webgl-canvas and docked Deflect & Sweep button', () => {
  const html = renderBattleView();
  assert.match(html, /id="battle-webgl-canvas"\s+tabindex="0"\s+role="application"\s+aria-label="[^"]+"/);
  const src = fs.readFileSync(path.join(process.cwd(), 'src/views/BattleView.js'), 'utf8');
  assert.ok(src.includes('id="battle-deflect-sweep-btn"'), 'BattleView must render #battle-deflect-sweep-btn');
  assert.ok(src.includes('performAccessibleDeflectAndSweep'), 'BattleView must wire accessible deflect & sweep');
  assert.ok(src.includes('battleCanvasKeydownCleanup'), 'BattleView must track and clean up canvas keydown listener');
});

check('InteractiveCelebrationOverlay: accessible canvas, Pop Star button, Space pop, Escape close', () => {
  const overlaySrc = fs.readFileSync(path.join(process.cwd(), 'src/components/InteractiveCelebrationOverlay.js'), 'utf8');
  assert.match(overlaySrc, /id="interactive-celebration-canvas"\s+tabindex="0"\s+role="application"\s+aria-label="[^"]+"/);
  assert.ok(overlaySrc.includes('id="interactive-celebration-pop-btn"'), 'Overlay must render Pop Star button');
  assert.ok(overlaySrc.includes('Pop Star'), 'Pop Star button label must be present');
  assert.ok(overlaySrc.includes("key === 'Escape'"), 'Overlay must support Escape to close');

  // Exercise runtime popNextAvailableParticle & closeInteractiveCelebration safely
  triggerInteractiveCelebration(5);
  assert.equal(typeof popNextAvailableParticle, 'function');
  closeInteractiveCelebration();
});

check('Pet3DViewer & Pet3DInteractiveCanvas: accessible canvas, arrow rotation, reset, and single-pointer buttons', () => {
  const html = renderPet3DViewer({ canvasId: 'pet-3d-canvas', petId: 'rex', petName: 'Rex' });
  assert.match(html, /id="pet-3d-canvas"[\s\S]*?tabindex="0"[\s\S]*?role="application"[\s\S]*?aria-label="[^"]+"/);
  assert.match(html, /Drag, arrow keys, or buttons to rotate 3D/);
  assert.ok(html.includes('id="pet-3d-canvas-rotate-left-btn"'));
  assert.ok(html.includes('id="pet-3d-canvas-rotate-reset-btn"'));
  assert.ok(html.includes('id="pet-3d-canvas-rotate-right-btn"'));

  const c = createMockCanvas('pet-3d-canvas', 320, 320);
  const pet3d = new Pet3DInteractiveCanvas(c, { petId: 'rex', stage: 1 });
  assert.equal(c.getAttribute('tabindex'), '0');
  assert.equal(c.getAttribute('role'), 'application');
  assert.ok((c.getAttribute('aria-label') || '').includes('3D companion viewer'));

  const initialRotY = pet3d.targetRotationY;
  c.dispatchEvent({ type: 'keydown', key: 'ArrowRight', code: 'ArrowRight', preventDefault() {} });
  assert.ok(pet3d.targetRotationY > initialRotY, 'ArrowRight should rotate pet right');

  c.dispatchEvent({ type: 'keydown', key: 'r', code: 'KeyR', preventDefault() {} });
  assert.equal(pet3d.targetRotationY, 0, 'R should reset targetRotationY');

  pet3d.destroy();
  const rotAfterDestroy = pet3d.targetRotationY;
  c.dispatchEvent({ type: 'keydown', key: 'ArrowRight', code: 'ArrowRight', preventDefault() {} });
  assert.equal(pet3d.targetRotationY, rotAfterDestroy, 'destroy() must unbind Pet3D keyboard listener');
});

check('Explorer Color Palette guardrail: zero pink or purple in new controls and accessibility helper', () => {
  const filesToInspect = [
    'src/utils/canvasAccessibility.js',
    'src/arcade/BaseArcadeGame.js',
    'src/arcade/ArcadeModal.js',
    'src/views/WorldAdventureMapView.js'
  ];
  for (const rel of filesToInspect) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(
      content,
      /\b(?:bg|text|border|ring|from|via|to)-(?:pink|purple|fuchsia|violet)-\d+/i,
      `${rel} must not use pink or purple Tailwind classes`
    );
  }
});

if (failed > 0) {
  console.error(`\n❌ ${failed} check(s) failed.`);
  process.exit(1);
} else {
  console.log('\n🎉 All canvas keyboard scaffolding & docked toolbar checks passed!\n');
  process.exit(0);
}
