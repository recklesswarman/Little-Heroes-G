// Calm Motion (reduced motion): per-device preference that defaults to the OS setting,
// header toggle with an accessible name + state, CSS that stops only decorative loops,
// and JS animation callers (Lottie, item confetti, view transitions) using the same check.
import './setup_mock_env.js';
import fs from 'fs';
import { store } from '../src/state/store.js';
import {
  CALM_MOTION_STORAGE_KEY,
  applyCalmMotionClass,
  getCalmMotionPreference,
  getScrollBehavior,
  osPrefersReducedMotion,
  prefersReducedMotion,
  setCalmMotionPreference,
  subscribeCalmMotion,
  toggleCalmMotion,
  watchOsReducedMotion
} from '../src/utils/reducedMotion.js';
import { renderTopHeader, attachTopHeaderListeners } from '../src/components/TopHeader.js';
import { playRewardAnimation } from '../src/services/rewardAnimationService.js';
import { burstForItem } from '../src/utils/itemConfetti.js';
import { safeConfetti, _setConfettiFnForTest } from '../src/utils/safeConfetti.js';
import { createCanvasAnimationLoop } from '../src/utils/canvasAnimationLoop.js';
import { PetSkeletalFaceCanvas } from '../src/services/petSkeletalFaceService.js';
import { PetSanctuaryCanvas } from '../src/components/PetSanctuaryCanvas.js';
import { Pet3DInteractiveCanvas } from '../src/services/pet3DService.js';
import { scanReducedMotion, scanReducedMotionSource } from '../scripts/check_reduced_motion.mjs';
import { MATERIAL_ICON_NAMES } from '../src/data/materialIconSubset.js';
const isMaterialIconName = (n) => MATERIAL_ICON_NAMES.includes(n);

let passed = 0;
let failed = 0;
function assert(cond, msg) {
  if (cond) {
    console.log(`  ✅ PASS: ${msg}`);
    passed++;
  } else {
    console.error(`  ❌ FAIL: ${msg}`);
    failed++;
  }
}

const classes = new Set();
document.documentElement.classList = {
  add: (...c) => c.forEach((x) => classes.add(x)),
  remove: (...c) => c.forEach((x) => classes.delete(x)),
  contains: (c) => classes.has(c),
  toggle: (c, force) => {
    const next = force !== undefined ? Boolean(force) : !classes.has(c);
    if (next) classes.add(c); else classes.delete(c);
    return next;
  }
};

// Controllable OS media query with change listeners.
let osReduce = false;
const mqlListeners = new Set();
window.matchMedia = (q) => ({
  get matches() { return q === '(prefers-reduced-motion: reduce)' && osReduce; },
  addEventListener: (type, fn) => mqlListeners.add(fn),
  removeEventListener: (type, fn) => mqlListeners.delete(fn)
});
function setOs(value) {
  osReduce = value;
  for (const fn of [...mqlListeners]) fn({ matches: value });
}
function reset() {
  localStorage.removeItem(CALM_MOTION_STORAGE_KEY);
  classes.clear();
  osReduce = false;
}

console.log('\n--- 1. Default follows the OS setting ---');
reset();
assert(getCalmMotionPreference() === 'system', 'No stored choice means "follow the OS"');
assert(prefersReducedMotion() === false, 'OS no-preference -> Calm Motion off');
osReduce = true;
assert(osPrefersReducedMotion() === true && prefersReducedMotion() === true, 'OS reduce -> Calm Motion on by default');
assert(applyCalmMotionClass() === true && classes.has('reduced-motion-mode'), 'html.reduced-motion-mode mirrors the OS default');
assert(!classes.has('motion-allowed'), 'motion-allowed is not set while following the OS');

console.log('\n--- 2. Toggle persists per device (localStorage) and can override the OS both ways ---');
reset();
assert(toggleCalmMotion() === true, 'Toggling with OS off turns Calm Motion on');
assert(localStorage.getItem(CALM_MOTION_STORAGE_KEY) === 'on', 'Choice stored on this device');
assert(classes.has('reduced-motion-mode'), 'Class applied immediately');
setOs(true);
assert(prefersReducedMotion() === true, 'Still on when the OS also asks for less motion');
assert(toggleCalmMotion() === false, 'User can turn motion back on although the OS asks for less');
assert(localStorage.getItem(CALM_MOTION_STORAGE_KEY) === 'off', 'Explicit "off" stored');
assert(!classes.has('reduced-motion-mode') && classes.has('motion-allowed'), 'motion-allowed disables the pre-JS @media copy');
assert(toggleCalmMotion() === true, 'Toggling back to match the OS');
assert(localStorage.getItem(CALM_MOTION_STORAGE_KEY) === null, 'Matching the OS clears the stored choice so later OS changes apply');
setOs(false);
assert(prefersReducedMotion() === false, 'After clearing, an OS change to no-preference is followed');
assert(applyCalmMotionClass() === false && !classes.has('reduced-motion-mode') && !classes.has('motion-allowed'), 'Re-applying after the OS change clears both classes');

console.log('\n--- 3. Not synced: the choice lives outside the household store ---');
reset();
toggleCalmMotion();
const stateJson = JSON.stringify(store.state);
assert(!/reducedMotion|calm_motion|calmMotion/.test(stateJson), 'Store state (synced to the household) carries no Calm Motion field');
const storeSrc = fs.readFileSync('src/state/store.js', 'utf8');
const storeSrcNoImports = storeSrc.replace(/^\s*import\b.*$/gm, '');
assert(!/reducedMotion/.test(storeSrcNoImports), 'store.js has no per-hero reducedMotion');
assert(setCalmMotionPreference('bogus') === true && getCalmMotionPreference() === 'system', 'Unknown values fall back to "system"');

console.log('\n--- 4. watchOsReducedMotion notifies and unsubscribes ---');
reset();
let notified = 0;
const unsubscribe = watchOsReducedMotion(() => { notified++; });
setOs(true);
assert(notified === 1 && classes.has('reduced-motion-mode'), 'OS change triggers onChange and re-applies the class');
unsubscribe();
setOs(false);
assert(notified === 1, 'Unsubscribe stops notifications');

console.log('\n--- 5. Header toggle: accessible name, aria-pressed state, focus kept ---');
reset();
const headerContainer = document.createElement('div');
headerContainer.setMockHtml(renderTopHeader());
let btn = document.getElementById('header-motion-btn');
assert(Boolean(btn), 'TopHeader renders #header-motion-btn');
assert(btn?.getAttribute('type') === 'button', 'type="button"');
assert(btn?.getAttribute('aria-label') === 'Calm Motion', 'Static accessible name "Calm Motion" (state is not in the name)');
assert(btn?.getAttribute('aria-pressed') === 'false', 'aria-pressed="false" when off');
const html = renderTopHeader();
assert(/id="header-motion-btn"[^>]*aria-pressed=/.test(html), 'Rendered through renderToggleButton (aria-pressed on the button)');

let notifyCount = 0;
const prevNotify = store.notify;
store.notify = () => { notifyCount++; };
const rafQueue = [];
const prevRaf = globalThis.requestAnimationFrame;
globalThis.requestAnimationFrame = (fn) => { rafQueue.push(fn); return rafQueue.length; };
attachTopHeaderListeners();
btn.click();
assert(prefersReducedMotion() === true && localStorage.getItem(CALM_MOTION_STORAGE_KEY) === 'on', 'Click turns Calm Motion on for this device');
assert(notifyCount === 1, 'Click re-renders via store.notify() (no cloud save)');
headerContainer.setMockHtml(renderTopHeader());
let focused = false;
const newBtn = document.getElementById('header-motion-btn');
if (newBtn) newBtn.focus = () => { focused = true; };
rafQueue.splice(0).forEach((fn) => fn());
assert(focused, 'Focus moves to the re-rendered toggle');
assert(document.getElementById('header-motion-btn')?.getAttribute('aria-pressed') === 'true', 'aria-pressed="true" when on');
store.notify = prevNotify;
globalThis.requestAnimationFrame = prevRaf;

reset();
osReduce = true;
headerContainer.setMockHtml(renderTopHeader());
btn = document.getElementById('header-motion-btn');
assert(btn?.getAttribute('aria-pressed') === 'true', 'OS reduce shows the toggle as pressed by default');
assert(/reduce-motion setting/.test(btn?.getAttribute('title') || ''), 'Tooltip explains the OS default');
assert(isMaterialIconName('animation') && isMaterialIconName('motion_photos_off'), 'Both icons are in the Material icon subset');

console.log('\n--- 6. Lottie & confetti use the same per-device check ---');
reset();
localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
assert(await playRewardAnimation('confetti') === false, 'playRewardAnimation() skips with Calm Motion on');
assert(await burstForItem({ emoji: '⭐', category: 'loot' }) === false, 'burstForItem() skips with Calm Motion on');
reset();

console.log('\n--- 7. CSS stops decorative loops only, keeps essential feedback ---');
const css = fs.readFileSync('src/styles/index.css', 'utf8');
const start = css.lastIndexOf('/*', css.indexOf('Calm Motion / reduced motion'));
const block = css.slice(start);
const ruleFor = (prefix) => {
  const m = block.match(new RegExp(`${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} :is\\(([^)]*(?:\\([^)]*\\))?[^)]*)\\) \\{\\s*animation: none`));
  return m ? m[1] : '';
};
const inApp = ruleFor('html.reduced-motion-mode');
const media = ruleFor('html:not(.motion-allowed)');
for (const cls of ['.animate-float', '.animate-pulse-glow', '.animate-bounce-slow', '.animate-coin', '.animate-idle-bob', '.glow-effect', '.animate-bounce', '.animate-ping']) {
  assert(inApp.includes(cls) && media.includes(cls), `${cls} stops in both the class and the @media rules`);
}
for (const cls of ['.animate-spin', '.animate-pulse,', '.animate-pulse)', '.animate-fade-in', '.animate-scale-up', '.animate-heart-float', '.animate-giggle', '.animate-backflip']) {
  assert(!inApp.includes(cls) && !media.includes(cls), `${cls.replace(/[,)]$/, '')} keeps running (progress/status/entrance/reaction)`);
}
assert(!/outline|box-shadow|focus/.test(block.replace(/\/\*[\s\S]*?\*\//g, '')), 'No rule touches focus rings');
assert(/@media \(prefers-reduced-motion: reduce\) \{\s*html:not\(\.motion-allowed\)/.test(block), 'Pre-JS @media copy is gated by html:not(.motion-allowed)');
// Every stopped class must be a real class, and none may hide content until an animation ends.
const allCss = [
  css.slice(0, start),
  ...fs.readdirSync('src/styles')
    .filter((f) => f.endsWith('.css') && f !== 'index.css')
    .map((f) => fs.readFileSync(`src/styles/${f}`, 'utf8'))
].join('\n');
for (const cls of inApp.split(',').map((s) => s.trim()).filter((s) => !['.animate-bounce', '.animate-ping'].includes(s))) {
  const def = allCss.match(new RegExp(`\\${cls}\\s*\\{([^}]*)\\}`));
  assert(Boolean(def), `${cls} is defined (no dead selectors)`);
  assert(def && /infinite/.test(def[1]) && !/opacity:\s*0\b/.test(def[1]), `${cls} is an infinite decorative loop with no hidden base state`);
}
const jsSrc = ['src/main.js', 'src/views', 'src/components', 'src/services'].flatMap((p) =>
  fs.statSync(p).isDirectory() ? fs.readdirSync(p).filter((f) => f.endsWith('.js')).map((f) => `${p}/${f}`) : [p]);
const endHandlers = jsSrc.filter((f) => /animationend|transitionend/.test(fs.readFileSync(f, 'utf8')));
assert(endHandlers.length === 0, `No animationend/transitionend handler can stall behind the CSS (found: ${endHandlers.join(', ') || 'none'})`);

console.log('\n--- 8. main.js wiring ---');
const mainSrc = fs.readFileSync('src/main.js', 'utf8');
assert(/applyCalmMotionClass\(\);[\s\S]*watchOsReducedMotion\(\(\) => store\.notify\(\)\)/.test(mainSrc), 'main.js applies the class on boot and follows OS changes');
assert(/!prefersReducedMotion\(\)/.test(mainSrc), 'View transitions use the shared per-device check');
assert(!/selectedHero\?\.reducedMotion/.test(mainSrc), 'No per-hero motion flag');

console.log('\n--- 9. safeConfetti(), getScrollBehavior(), and subscribeCalmMotion() ---');
reset();
assert(getScrollBehavior() === 'smooth', 'getScrollBehavior() returns "smooth" when motion is allowed');
toggleCalmMotion();
assert(getScrollBehavior() === 'auto', 'getScrollBehavior() returns "auto" when Calm Motion is on');
reset();
osReduce = true;
assert(getScrollBehavior() === 'auto', 'getScrollBehavior() returns "auto" when OS prefers reduced motion');

reset();
const confettiCalls = [];
_setConfettiFnForTest((opts) => confettiCalls.push(opts));
try {
  localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
  safeConfetti({ particleCount: 50, spread: 70 });
  assert(confettiCalls.length === 0, 'safeConfetti() triggers zero invocations when Calm Motion is on');

  reset();
  osReduce = true;
  safeConfetti({ particleCount: 50, spread: 70 });
  assert(confettiCalls.length === 0, 'safeConfetti() triggers zero invocations when OS prefers reduced motion');

  reset();
  safeConfetti({ particleCount: 50, spread: 70 });
  assert(confettiCalls.length === 1, 'safeConfetti() invokes confetti when motion is allowed');
  assert(confettiCalls[0]?.disableForReducedMotion === true && confettiCalls[0]?.particleCount === 50, 'safeConfetti() merges disableForReducedMotion: true');
} finally {
  _setConfettiFnForTest(null);
}

reset();
const subEvents = [];
const unsubCalm = subscribeCalmMotion((reduced) => subEvents.push(reduced));
const unsubOsWatch = watchOsReducedMotion();
toggleCalmMotion();
toggleCalmMotion();
setOs(true);
setOs(false);
assert(
  subEvents.length === 4 && subEvents[0] === true && subEvents[1] === false && subEvents[2] === true && subEvents[3] === false,
  'subscribeCalmMotion() fires on toggleCalmMotion() and watchOsReducedMotion() changes'
);
unsubCalm();
toggleCalmMotion();
assert(subEvents.length === 4, 'subscribeCalmMotion() unsubscribe stops further notifications');
unsubOsWatch();

console.log('\n--- 10. Reduced-motion canvas pausing on createCanvasAnimationLoop and all three companion controllers ---');
reset();
{
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const pendingRaf = new Map();
  let nextRafId = 1;
  globalThis.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    pendingRaf.set(id, cb);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    pendingRaf.delete(id);
  };

  const noop = () => {};
  const createStubCtx = () => new Proxy({}, {
    get(_target, prop) {
      if (prop === 'createRadialGradient' || prop === 'createLinearGradient') {
        return () => ({ addColorStop: noop });
      }
      return noop;
    }
  });
  const createStubCanvas = () => ({
    width: 240,
    height: 240,
    getContext: () => createStubCtx(),
    addEventListener: noop,
    removeEventListener: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 240, height: 240 })
  });

  try {
    // 10a. createCanvasAnimationLoop({ pauseOnReducedMotion: true })
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    let staticDraws = 0;
    let animDraws = 0;
    const loop = createCanvasAnimationLoop({
      pauseOnReducedMotion: true,
      onFrame: () => { animDraws++; },
      onStaticFrame: () => { staticDraws++; }
    });
    loop.start();
    assert(staticDraws === 1 && animDraws === 0 && loop.isRunning === false && loop.rafId === null && pendingRaf.size === 0,
      'createCanvasAnimationLoop draws 1 static frame with 0 pending RAF when Calm Motion is on');
    toggleCalmMotion(); // off
    assert(loop.isRunning === true && loop.rafId !== null && pendingRaf.size === 1,
      'createCanvasAnimationLoop resumes RAF when Calm Motion is toggled off');
    toggleCalmMotion(); // on
    assert(staticDraws === 2 && loop.isRunning === false && loop.rafId === null && pendingRaf.size === 0,
      'createCanvasAnimationLoop pauses immediately and cancels RAF when Calm Motion is toggled on');
    loop.stop();
    toggleCalmMotion(); // off again after stop
    assert(loop.isRunning === false && pendingRaf.size === 0,
      'createCanvasAnimationLoop unsubscribes on stop()');

    // 10b. PetSkeletalFaceCanvas
    reset();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    const face = new PetSkeletalFaceCanvas(createStubCanvas(), { petId: 'rex' });
    let faceRenders = 0;
    const origFaceRender = face.render.bind(face);
    face.render = () => { faceRenders++; origFaceRender(); };
    assert(face.isRunning === false && face.rafId === null && pendingRaf.size === 0,
      'PetSkeletalFaceCanvas holds 0 pending RAF while Calm Motion is active');
    face.applyDragOffset(12, 6);
    assert(faceRenders === 1 && pendingRaf.size === 0,
      'PetSkeletalFaceCanvas redraws single frame on interaction without restarting RAF');
    toggleCalmMotion(); // off
    assert(face.isRunning === true && face.rafId !== null && pendingRaf.size === 1,
      'PetSkeletalFaceCanvas resumes RAF when Calm Motion is toggled off');
    toggleCalmMotion(); // on
    assert(face.isRunning === false && face.rafId === null && pendingRaf.size === 0,
      'PetSkeletalFaceCanvas pauses immediately when Calm Motion is toggled on');
    face.destroy();
    toggleCalmMotion(); // off after destroy
    assert(face.isRunning === false && pendingRaf.size === 0,
      'PetSkeletalFaceCanvas destroy() unsubscribes from Calm Motion');

    // 10c. PetSanctuaryCanvas
    reset();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    const mount = document.createElement('div');
    mount.getBoundingClientRect = () => ({ width: 600, height: 480 });
    const origCreateEl = document.createElement.bind(document);
    document.createElement = (tag) => {
      const el = origCreateEl(tag);
      if (tag === 'canvas') {
        el.getContext = () => createStubCtx();
        el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 600, height: 480 });
      }
      return el;
    };
    let sanctuary;
    try {
      sanctuary = new PetSanctuaryCanvas(mount, { petId: '1' });
    } finally {
      document.createElement = origCreateEl;
    }
    let sanctuaryRenders = 0;
    const origSanctuaryRender = sanctuary.render.bind(sanctuary);
    sanctuary.render = () => { sanctuaryRenders++; origSanctuaryRender(); };
    assert(sanctuary.isRunning === false && sanctuary.rafId === null && pendingRaf.size === 0,
      'PetSanctuaryCanvas holds 0 pending RAF while Calm Motion is active');
    sanctuary.setPetId('2');
    assert(sanctuaryRenders === 1 && pendingRaf.size === 0,
      'PetSanctuaryCanvas redraws single frame on interaction without restarting RAF');
    toggleCalmMotion(); // off
    assert(sanctuary.isRunning === true && sanctuary.rafId !== null && pendingRaf.size === 1,
      'PetSanctuaryCanvas resumes RAF when Calm Motion is toggled off');
    toggleCalmMotion(); // on
    assert(sanctuary.isRunning === false && sanctuary.rafId === null && pendingRaf.size === 0,
      'PetSanctuaryCanvas pauses immediately when Calm Motion is toggled on');
    sanctuary.destroy();
    toggleCalmMotion(); // off after destroy
    assert(sanctuary.isRunning === false && pendingRaf.size === 0,
      'PetSanctuaryCanvas destroy() unsubscribes from Calm Motion');

    // 10d. Pet3DInteractiveCanvas
    reset();
    localStorage.setItem(CALM_MOTION_STORAGE_KEY, 'on');
    const pet3d = new Pet3DInteractiveCanvas(createStubCanvas(), { petId: 'rex', stage: 1 });
    let pet3dDraws = 0;
    const origPet3dDraw = pet3d.draw.bind(pet3d);
    pet3d.draw = () => { pet3dDraws++; origPet3dDraw(); };
    assert(pet3d.isRunning === false && pet3d.rafId === null && pendingRaf.size === 0,
      'Pet3DInteractiveCanvas holds 0 pending RAF while Calm Motion is active');
    pet3d.triggerHop();
    assert(pet3dDraws === 1 && pendingRaf.size === 0,
      'Pet3DInteractiveCanvas redraws single frame on interaction without restarting RAF');
    toggleCalmMotion(); // off
    assert(pet3d.isRunning === true && pet3d.rafId !== null && pendingRaf.size === 1,
      'Pet3DInteractiveCanvas resumes RAF when Calm Motion is toggled off');
    toggleCalmMotion(); // on
    assert(pet3d.isRunning === false && pet3d.rafId === null && pendingRaf.size === 0,
      'Pet3DInteractiveCanvas pauses immediately when Calm Motion is toggled on');
    pet3d.destroy();
    toggleCalmMotion(); // off after destroy
    assert(pet3d.isRunning === false && pendingRaf.size === 0,
      'Pet3DInteractiveCanvas destroy() unsubscribes from Calm Motion');
  } finally {
    if (origRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = origRaf;
    if (origCancel === undefined) delete globalThis.cancelAnimationFrame;
    else globalThis.cancelAnimationFrame = origCancel;
    reset();
  }
}

console.log('\n--- 11. Static lint guard (scripts/check_reduced_motion.mjs) ---');
assert(scanReducedMotion().length === 0, 'scanReducedMotion() reports zero violations in src/');
assert(
  scanReducedMotionSource("import confetti from 'canvas-confetti';", 'src/views/FakeView.js').length === 1,
  'Lint guard flags direct canvas-confetti import outside allowlist'
);
assert(
  scanReducedMotionSource("import confetti from 'canvas-confetti';", 'src/utils/safeConfetti.js').length === 0,
  'Lint guard allows canvas-confetti import in src/utils/safeConfetti.js'
);
assert(
  scanReducedMotionSource("window.confetti({ particleCount: 10 });", 'src/views/FakeView.js').length === 1,
  'Lint guard flags window.confetti usage'
);
assert(
  scanReducedMotionSource("el.scrollIntoView({ behavior: 'smooth' });", 'src/views/FakeView.js').length === 1,
  'Lint guard flags hardcoded behavior: \'smooth\''
);

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================\n');
if (failed > 0) process.exit(1);
