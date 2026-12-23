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
import { ArcadeModal } from '../src/arcade/ArcadeModal.js';
import { WorldAdventureMapCanvas } from '../src/components/WorldAdventureMapCanvas.js';
import { renderWorldAdventureMapView } from '../src/views/WorldAdventureMapView.js';
import { PetSanctuaryCanvas } from '../src/components/PetSanctuaryCanvas.js';
import {
  renderPetSanctuaryView,
  attachPetSanctuaryListeners
} from '../src/views/PetSanctuaryView.js';
import { destroyActiveCanvas } from '../src/utils/activeViewCanvasRegistry.js';
import { renderBattleView } from '../src/views/BattleView.js';
import { LIVE_REGION_POLITE_ID } from '../src/utils/liveAnnouncer.js';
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

function createMockControlsContainer() {
  let html = '';
  let parsedButtons = [];

  const parseButtons = (markup) => {
    const buttons = [];
    const btnRegex = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    let match;
    while ((match = btnRegex.exec(markup)) !== null) {
      const attrsStr = match[1];
      const inner = match[2];
      const attrs = new Map();
      for (const am of attrsStr.matchAll(/([a-zA-Z0-9-_:]+)=["']([^"']*)["']/g)) {
        attrs.set(am[1], am[2]);
      }
      const listeners = new Map();
      buttons.push({
        tagName: 'BUTTON',
        id: attrs.get('id') || '',
        className: attrs.get('class') || '',
        innerHTML: inner,
        getAttribute(k) {
          return attrs.has(k) ? attrs.get(k) : null;
        },
        addEventListener(type, fn) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push(fn);
        },
        dispatchEvent(evt) {
          const type = typeof evt === 'string' ? evt : evt?.type;
          const eventObj = typeof evt === 'string' ? { type } : evt;
          for (const fn of listeners.get(type) || []) {
            fn(eventObj);
          }
        }
      });
    }
    return buttons;
  };

  return {
    get innerHTML() {
      return html;
    },
    set innerHTML(val) {
      html = String(val);
      parsedButtons = parseButtons(html);
    },
    querySelector(sel) {
      if (sel.startsWith('#')) {
        const id = sel.slice(1);
        return parsedButtons.find((b) => b.id === id) || null;
      }
      if (sel === 'button[data-dpad]') {
        return parsedButtons.find((b) => b.getAttribute('data-dpad') !== null) || null;
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel === 'button[data-dpad]') {
        return parsedButtons.filter((b) => b.getAttribute('data-dpad') !== null);
      }
      return [];
    }
  };
}

check('ArcadeModal: Runner jump button has ARIA semantics, deduplicated pointerdown+click, and keyboard click activation', () => {
  const controls = createMockControlsContainer();
  let jumpCalls = 0;
  const fakeModal = {
    modalEl: {
      querySelector(sel) {
        return sel === '#arcade-touch-controls' ? controls : null;
      }
    },
    gameInstance: {
      jump() {
        jumpCalls += 1;
      }
    },
    bindControlActivation: ArcadeModal.prototype.bindControlActivation
  };

  ArcadeModal.prototype.setupRunnerTouchButton.call(fakeModal);

  assert.match(
    controls.innerHTML,
    /<div[^>]*role="group"[^>]*aria-label="Starlight Runner controls"[^>]*>/,
    'Runner controls must be wrapped in a labeled role="group" container'
  );
  const jumpBtn = controls.querySelector('#touch-runner-jump-btn');
  assert.ok(jumpBtn, '#touch-runner-jump-btn must be rendered');
  assert.equal(jumpBtn.getAttribute('type'), 'button', '#touch-runner-jump-btn must have type="button"');
  assert.equal(jumpBtn.getAttribute('aria-label'), 'Jump', '#touch-runner-jump-btn must have aria-label="Jump"');
  assert.match(jumpBtn.className, /focus-visible:ring-2/, '#touch-runner-jump-btn must include focus-visible ring');
  assert.match(jumpBtn.className, /focus-visible:ring-cyan-400/, '#touch-runner-jump-btn must include cyan focus-visible ring');
  assert.match(jumpBtn.innerHTML, /<span[^>]*aria-hidden="true"[^>]*>⬆️<\/span>/, 'Runner arrow emoji must be aria-hidden="true"');

  // Pointerdown followed by click should fire jump() exactly once (deduplicated)
  let prevented = false;
  let stopped = false;
  jumpBtn.dispatchEvent({
    type: 'pointerdown',
    button: 0,
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; }
  });
  assert.equal(prevented, true, 'pointerdown should call preventDefault()');
  assert.equal(stopped, true, 'pointerdown should call stopPropagation()');
  assert.equal(jumpCalls, 1, 'pointerdown should invoke jump() immediately');

  jumpBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.equal(jumpCalls, 1, 'click immediately following pointerdown must not double-trigger jump()');

  // Keyboard / AT click without prior pointerdown should invoke jump()
  jumpBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.equal(jumpCalls, 2, 'standalone click (keyboard Enter / AT) must invoke jump()');

  // Pointerdown followed by pointercancel must reset deduplication so next click is not dropped
  jumpBtn.dispatchEvent({ type: 'pointerdown', button: 0, preventDefault() {}, stopPropagation() {} });
  assert.equal(jumpCalls, 3);
  jumpBtn.dispatchEvent({ type: 'pointercancel' });
  jumpBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
  assert.equal(jumpCalls, 4, 'click after pointercancel must invoke jump()');
});

check('ArcadeModal: Maze D-pad has ARIA group/labels, aria-hidden emojis, deduplicated pointerdown+click, and keyboard click activation', () => {
  const controls = createMockControlsContainer();
  const moves = [];
  const fakeModal = {
    modalEl: {
      querySelector(sel) {
        return sel === '#arcade-touch-controls' ? controls : null;
      }
    },
    gameInstance: {
      tryMove(dc, dr) {
        moves.push([dc, dr]);
      }
    },
    bindControlActivation: ArcadeModal.prototype.bindControlActivation
  };

  ArcadeModal.prototype.setupMazeTouchDPad.call(fakeModal);

  assert.match(
    controls.innerHTML,
    /<div[^>]*role="group"[^>]*aria-label="Maze directional controls"[^>]*>/,
    'Maze D-pad grid must have role="group" and aria-label="Maze directional controls"'
  );

  const buttons = controls.querySelectorAll('button[data-dpad]');
  assert.equal(buttons.length, 4, 'Maze D-pad must render 4 directional buttons');

  const expected = {
    up: { label: 'Move Up', emoji: '⬆️', delta: [0, -1] },
    left: { label: 'Move Left', emoji: '⬅️', delta: [-1, 0] },
    down: { label: 'Move Down', emoji: '⬇️', delta: [0, 1] },
    right: { label: 'Move Right', emoji: '➡️', delta: [1, 0] }
  };

  for (const btn of buttons) {
    const dir = btn.getAttribute('data-dpad');
    const spec = expected[dir];
    assert.ok(spec, `Unexpected data-dpad direction: ${dir}`);
    assert.equal(btn.getAttribute('type'), 'button', `D-pad ${dir} must have type="button"`);
    assert.equal(btn.getAttribute('aria-label'), spec.label, `D-pad ${dir} must have aria-label="${spec.label}"`);
    assert.match(btn.className, /focus-visible:ring-2/, `D-pad ${dir} must include focus-visible ring`);
    assert.match(btn.className, /focus-visible:ring-cyan-400/, `D-pad ${dir} must include cyan focus-visible ring`);
    assert.ok(
      btn.innerHTML.includes(`<span aria-hidden="true">${spec.emoji}</span>`),
      `D-pad ${dir} must wrap emoji in <span aria-hidden="true">`
    );

    moves.length = 0;
    // pointerdown + click -> single move
    btn.dispatchEvent({ type: 'pointerdown', button: 0, preventDefault() {}, stopPropagation() {} });
    btn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.deepEqual(moves, [spec.delta], `D-pad ${dir} pointerdown+click must invoke tryMove once`);

    // standalone keyboard / AT click -> single move
    btn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.deepEqual(moves, [spec.delta, spec.delta], `D-pad ${dir} standalone click must invoke tryMove`);

    // pointerdown + pointercancel + click -> two moves (cancel clears flag)
    btn.dispatchEvent({ type: 'pointerdown', button: 0, preventDefault() {}, stopPropagation() {} });
    btn.dispatchEvent({ type: 'pointercancel' });
    btn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.equal(moves.length, 4, `D-pad ${dir} click after pointercancel must not be dropped`);
  }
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

check('PetSanctuaryCanvas: applies ARIA semantics, keyboard rotation/head-scratch (+5 Bond XP), Tab pass-through, paused render, and destroy cleanup', () => {
  const container = document.createElement('div');
  const hero = store.getState().selectedHero;
  const petId = hero?.activePetId || '2';
  const sanct = store.getPetSanctuaryState();
  if (!sanct.petBondMap[petId]) {
    sanct.petBondMap[petId] = { xp: 0, level: 1 };
  }
  const startXp = sanct.petBondMap[petId].xp || 0;

  const sanctuary = new PetSanctuaryCanvas(container, { petId });
  const canvas = sanctuary.canvas;
  assert.ok(canvas, 'PetSanctuaryCanvas should create a canvas element');
  assert.equal(canvas.getAttribute('tabindex'), '0');
  assert.equal(canvas.getAttribute('role'), 'application');
  const label = canvas.getAttribute('aria-label') || '';
  assert.match(label, /Pet Sanctuary/i);
  assert.match(label, /Arrow/i);
  assert.match(label, /Enter/i);
  assert.match(label, /Space/i);

  // Pause animation loop (simulating reduced-motion paused mode) and verify rotateBy updates rotY immediately
  sanctuary.stopLoop();
  const initialRot = sanctuary.targetRotY;
  const rightEvt = {
    type: 'keydown',
    key: 'ArrowRight',
    code: 'ArrowRight',
    target: canvas,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
  canvas.dispatchEvent(rightEvt);
  assert.equal(rightEvt.defaultPrevented, true, 'ArrowRight should call preventDefault()');
  assert.ok(Math.abs(sanctuary.targetRotY - (initialRot + Math.PI / 6)) < 1e-6, 'ArrowRight should rotate right by PI/6');
  assert.equal(sanctuary.rotY, sanctuary.targetRotY, 'Paused loop should sync rotY immediately on ArrowRight');

  const leftEvt = {
    type: 'keydown',
    key: 'ArrowLeft',
    code: 'ArrowLeft',
    target: canvas,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
  canvas.dispatchEvent(leftEvt);
  assert.equal(leftEvt.defaultPrevented, true, 'ArrowLeft should call preventDefault()');
  assert.ok(Math.abs(sanctuary.targetRotY - initialRot) < 1e-6, 'ArrowLeft should rotate left by PI/6');
  assert.equal(sanctuary.rotY, sanctuary.targetRotY, 'Paused loop should sync rotY immediately on ArrowLeft');

  // Enter and Space trigger head scratches and award +5 Bond XP each
  const enterEvt = {
    type: 'keydown',
    key: 'Enter',
    code: 'Enter',
    target: canvas,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
  canvas.dispatchEvent(enterEvt);
  assert.equal(enterEvt.defaultPrevented, true, 'Enter should call preventDefault()');
  assert.equal(sanct.petBondMap[petId].xp, startXp + 5, 'Enter should award +5 Bond XP');

  const spaceEvt = {
    type: 'keydown',
    key: ' ',
    code: 'Space',
    target: canvas,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
  canvas.dispatchEvent(spaceEvt);
  assert.equal(spaceEvt.defaultPrevented, true, 'Space should call preventDefault()');
  assert.equal(sanct.petBondMap[petId].xp, startXp + 10, 'Space should award another +5 Bond XP');

  // Live region polite element must exist for WCAG 2.2 SC 4.1.3 announcements
  const politeRegion = document.getElementById(LIVE_REGION_POLITE_ID);
  assert.ok(politeRegion, 'Polite live region should be mounted after announcements');

  // Tab must pass through without preventing default or triggering rotation/scratch
  const xpBeforeTab = sanct.petBondMap[petId].xp;
  const rotBeforeTab = sanctuary.targetRotY;
  const tabEvt = {
    type: 'keydown',
    key: 'Tab',
    code: 'Tab',
    target: canvas,
    defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }
  };
  canvas.dispatchEvent(tabEvt);
  assert.equal(tabEvt.defaultPrevented, false, 'Tab must not be prevented');
  assert.equal(sanct.petBondMap[petId].xp, xpBeforeTab, 'Tab must not trigger head scratch');
  assert.equal(sanctuary.targetRotY, rotBeforeTab, 'Tab must not rotate companion');

  // destroy() must detach keydown listener cleanly
  sanctuary.destroy();
  const xpAfterDestroy = sanct.petBondMap[petId].xp;
  const rotAfterDestroy = sanctuary.targetRotY;
  canvas.dispatchEvent({ type: 'keydown', key: 'ArrowRight', code: 'ArrowRight', target: canvas, preventDefault() {} });
  canvas.dispatchEvent({ type: 'keydown', key: 'Enter', code: 'Enter', target: canvas, preventDefault() {} });
  assert.equal(sanctuary.targetRotY, rotAfterDestroy, 'destroy() must unbind ArrowRight listener');
  assert.equal(sanct.petBondMap[petId].xp, xpAfterDestroy, 'destroy() must unbind Enter listener');
});

check('PetSanctuaryView: renders quick head-scratch & rotate buttons, updated hint, and wires click handlers', () => {
  const html = renderPetSanctuaryView();
  assert.match(html, /Drag, Arrows, or Buttons to Rotate/);
  assert.match(html, /Enter\/Space to Pet/);

  for (const id of [
    'quick-whistle-btn',
    'quick-tickle-btn',
    'quick-head-scratch-btn',
    'quick-rotate-left-btn',
    'quick-rotate-right-btn'
  ]) {
    const btnRegex = new RegExp(`<button[^>]*id="${id}"[^>]*>`, 'i');
    const match = html.match(btnRegex);
    assert.ok(match, `PetSanctuaryView must render #${id}`);
    assert.match(match[0], /type="button"/, `#${id} must have type="button"`);
    assert.match(match[0], /w-11 h-11/, `#${id} must preserve w-11 h-11 size`);
    assert.match(match[0], /aria-label="[^"]+"/, `#${id} must have aria-label`);
    assert.match(match[0], /title="[^"]+"/, `#${id} must have title`);
  }

  // Wire listeners against mock DOM elements and verify button click behavior
  const mount = document.createElement('div');
  mount.id = 'sanctuary-canvas-mount';
  const headScratchBtn = document.createElement('button');
  headScratchBtn.id = 'quick-head-scratch-btn';
  const rotateLeftBtn = document.createElement('button');
  rotateLeftBtn.id = 'quick-rotate-left-btn';
  const rotateRightBtn = document.createElement('button');
  rotateRightBtn.id = 'quick-rotate-right-btn';

  const hero = store.getState().selectedHero;
  const petId = hero?.activePetId || '2';
  const sanct = store.getPetSanctuaryState();
  if (!sanct.petBondMap[petId]) {
    sanct.petBondMap[petId] = { xp: 0, level: 1 };
  }
  const xpBeforeClick = sanct.petBondMap[petId].xp || 0;

  attachPetSanctuaryListeners();
  headScratchBtn.click();
  assert.equal(sanct.petBondMap[petId].xp, xpBeforeClick + 5, '#quick-head-scratch-btn click should award +5 Bond XP');

  // Clicking rotate buttons should not throw and should invoke rotateBy on the active canvas
  rotateLeftBtn.click();
  rotateRightBtn.click();

  destroyActiveCanvas();
});

check('Explorer Color Palette guardrail: zero pink or purple in new controls and accessibility helper', () => {
  const filesToInspect = [
    'src/utils/canvasAccessibility.js',
    'src/arcade/BaseArcadeGame.js',
    'src/arcade/ArcadeModal.js',
    'src/views/WorldAdventureMapView.js',
    'src/components/PetSanctuaryCanvas.js'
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
