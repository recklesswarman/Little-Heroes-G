import './setup_mock_env.js';
import fs from 'fs';
import { store } from '../src/state/store.js';
import { prefersReducedMotion, osPrefersReducedMotion } from '../src/utils/reducedMotion.js';
import { renderTopHeader, attachTopHeaderListeners } from '../src/components/TopHeader.js';
import { renderParentPortalView, attachParentPortalListeners } from '../src/views/ParentPortalView.js';
import { playRewardAnimation } from '../src/services/rewardAnimationService.js';
import { burstForItem } from '../src/utils/itemConfetti.js';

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

// Helper to give document.documentElement a working classList in mock env
function ensureDocClassList() {
  const classes = new Set();
  document.documentElement.classList = {
    add: (...c) => c.forEach((x) => classes.add(x)),
    remove: (...c) => c.forEach((x) => classes.delete(x)),
    contains: (c) => classes.has(c),
    toggle: (c, force) => {
      const next = force !== undefined ? Boolean(force) : !classes.has(c);
      if (next) classes.add(c);
      else classes.delete(c);
      return next;
    }
  };
}

console.log('\n--- 1. Shared prefersReducedMotion() utility ---');
assert(prefersReducedMotion() === false, 'Returns false safely in Node without classList or matchMedia');
assert(osPrefersReducedMotion() === false, 'osPrefersReducedMotion() returns false when matchMedia is absent');

ensureDocClassList();
document.documentElement.classList.add('reduced-motion-mode');
assert(prefersReducedMotion() === true, 'Returns true when html.reduced-motion-mode is active');
document.documentElement.classList.remove('reduced-motion-mode');
assert(prefersReducedMotion() === false, 'Returns false when html.reduced-motion-mode is removed');

window.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
assert(osPrefersReducedMotion() === true, 'osPrefersReducedMotion() returns true when OS media query matches');
assert(prefersReducedMotion() === true, 'prefersReducedMotion() returns true when OS media query matches');
window.matchMedia = () => ({ matches: false });
assert(prefersReducedMotion() === false, 'prefersReducedMotion() returns false when OS media query is no-preference');

console.log('\n--- 2. Store per-kid persistence and quick toggle ---');
store.state.heroes = [
  { id: 'k1', name: 'Ava', role: 'Hero', gameDifficulty: 'easy', readingFont: false, reducedMotion: false },
  { id: 'k2', name: 'Leo', role: 'Hero', gameDifficulty: 'medium', readingFont: false, reducedMotion: false }
];
store.state.selectedKidId = 'k1';
store.state.selectedHero = { ...store.state.selectedHero, ...store.state.heroes[0] };

store.setKidReducedMotion('k1', true);
assert(store.state.heroes[0].reducedMotion === true, 'setKidReducedMotion sets reducedMotion on target hero');
assert(store.state.heroes[1].reducedMotion === false, 'setKidReducedMotion leaves sibling hero unchanged');
assert(store.state.selectedHero.reducedMotion === true, 'selectedHero reflects reducedMotion when target is selected');

store.switchHero('k2');
assert(store.state.selectedHero.id === 'k2' && store.state.selectedHero.reducedMotion === false, 'switchHero loads sibling hero with reducedMotion=false');

store.switchHero('k1');
assert(store.state.selectedHero.id === 'k1' && store.state.selectedHero.reducedMotion === true, 'switchHero preserves hero1 reducedMotion=true');

const afterOff = store.toggleSelectedHeroReducedMotion();
assert(afterOff === false && store.state.selectedHero.reducedMotion === false && store.state.heroes[0].reducedMotion === false, 'toggleSelectedHeroReducedMotion turns reducedMotion off');

const afterOn = store.toggleSelectedHeroReducedMotion();
assert(afterOn === true && store.state.selectedHero.reducedMotion === true && store.state.heroes[0].reducedMotion === true, 'toggleSelectedHeroReducedMotion turns reducedMotion on');

store.toggleSelectedHeroReducedMotion();

console.log('\n--- 3. TopHeader Calm Motion toggle button ---');
const headerContainer = document.createElement('div');
headerContainer.setMockHtml(renderTopHeader());
const motionBtn = document.getElementById('header-motion-btn');
assert(Boolean(motionBtn), 'TopHeader renders #header-motion-btn');
assert(motionBtn?.getAttribute('type') === 'button', '#header-motion-btn has type="button"');
assert(motionBtn?.getAttribute('aria-pressed') === 'false', '#header-motion-btn aria-pressed="false" when motion is normal');
assert(Boolean(motionBtn?.getAttribute('aria-label')), '#header-motion-btn has accessible aria-label');

attachTopHeaderListeners();
motionBtn.click();
assert(store.state.selectedHero.reducedMotion === true, 'Clicking #header-motion-btn toggles selectedHero.reducedMotion on');

headerContainer.setMockHtml(renderTopHeader());
const motionBtnOn = document.getElementById('header-motion-btn');
assert(motionBtnOn?.getAttribute('aria-pressed') === 'true', '#header-motion-btn aria-pressed="true" when Calm Motion is active');

// OS override check: even when hero.reducedMotion is false, aria-pressed reflects OS reduced-motion
store.setKidReducedMotion('k1', false);
window.matchMedia = (q) => ({ matches: q === '(prefers-reduced-motion: reduce)' });
headerContainer.setMockHtml(renderTopHeader());
const motionBtnOs = document.getElementById('header-motion-btn');
assert(motionBtnOs?.getAttribute('aria-pressed') === 'true', '#header-motion-btn aria-pressed="true" when OS prefers-reduced-motion is active');
assert((motionBtnOs?.getAttribute('title') || '').includes('System Reduced Motion'), '#header-motion-btn tooltip notes OS override');
window.matchMedia = () => ({ matches: false });

console.log('\n--- 4. ParentPortalView per-kid Calm Motion toggle ---');
store.state.isParentUnlocked = true;
const portalContainer = document.createElement('div');
portalContainer.setMockHtml(renderParentPortalView());
attachParentPortalListeners();
const settingsTabBtn = document.querySelector('[data-admin-tab="settings"]');
if (settingsTabBtn) settingsTabBtn.click();
portalContainer.setMockHtml(renderParentPortalView());
const portalMotionBtns = document.querySelectorAll('.kid-reduced-motion-btn');
assert(portalMotionBtns.length === 2, 'ParentPortalView renders one .kid-reduced-motion-btn per hero');
assert(portalMotionBtns[0]?.getAttribute('aria-pressed') === 'false', 'Kid 1 Calm Motion button starts with aria-pressed="false"');

attachParentPortalListeners();
portalMotionBtns[1].click();
assert(store.state.heroes[1].reducedMotion === true, 'Clicking Kid 2 Calm Motion button enables reducedMotion for Kid 2');
assert(store.state.heroes[0].reducedMotion === false, 'Kid 1 reducedMotion remains false when toggling Kid 2');

console.log('\n--- 5. Lottie & Confetti respect html.reduced-motion-mode ---');
document.documentElement.classList.add('reduced-motion-mode');
const lottiePlayed = await playRewardAnimation('confetti');
const confettiPlayed = await burstForItem({ emoji: '⭐', category: 'loot' });
assert(lottiePlayed === false, 'playRewardAnimation() skips when html.reduced-motion-mode is active');
assert(confettiPlayed === false, 'burstForItem() skips when html.reduced-motion-mode is active');
document.documentElement.classList.remove('reduced-motion-mode');

console.log('\n--- 6. CSS rules cover all 27 custom infinite classes, Tailwind loops & spring buttons ---');
const css = fs.readFileSync('src/styles/index.css', 'utf8');
const expectedClasses = [
  '.animate-float',
  '.animate-pulse-glow',
  '.animate-bounce-slow',
  '.animate-coin',
  '.animate-caramel-pulse',
  '.animate-hero-bubble',
  '.animate-dino-scrub',
  '.animate-tongue-scrub',
  '.animate-villain-hover',
  '.animate-villain-chomp',
  '.animate-villain-lunge',
  '.animate-minion-wiggle',
  '.animate-minion-drill',
  '.animate-minion-chomp',
  '.animate-sugar-drip',
  '.animate-mouth-glow',
  '.animate-bubble-fall',
  '.animate-bubble-float',
  '.animate-wind-gust',
  '.animate-pet-fluff',
  '.animate-water-ripple',
  '.animate-suds-wobble',
  '.animate-sparkle-spin',
  '.glow-effect',
  '.animate-idle-bob',
  '.animate-butterfly',
  '.animate-foot-tap',
  '.animate-bounce',
  '.animate-pulse',
  '.animate-spin',
  '.animate-ping'
];

const reducedMotionIdx = css.indexOf('html.reduced-motion-mode');
const mediaIdx = css.indexOf('@media (prefers-reduced-motion: reduce)');
assert(reducedMotionIdx !== -1, 'index.css defines html.reduced-motion-mode rules');
assert(mediaIdx !== -1, 'index.css defines @media (prefers-reduced-motion: reduce) rules');

const classBlock = css.slice(reducedMotionIdx, mediaIdx);
const mediaBlock = css.slice(mediaIdx);

for (const cls of expectedClasses) {
  assert(classBlock.includes(`html.reduced-motion-mode ${cls}`), `html.reduced-motion-mode disables ${cls}`);
  assert(mediaBlock.includes(cls), `@media (prefers-reduced-motion: reduce) disables ${cls}`);
}

assert(classBlock.includes('button:not(.no-squish)') && classBlock.includes('transition: none !important'), 'html.reduced-motion-mode disables spring button transitions');
assert(mediaBlock.includes('button:not(.no-squish)') && mediaBlock.includes('transition: none !important'), '@media (prefers-reduced-motion: reduce) disables spring button transitions');

console.log('\n--- 7. main.js wires applyReducedMotionMode and prefersReducedMotion ---');
const mainJs = fs.readFileSync('src/main.js', 'utf8');
assert(mainJs.includes('function applyReducedMotionMode()'), 'main.js defines applyReducedMotionMode()');
assert(mainJs.includes('applyReducedMotionMode();'), 'main.js calls applyReducedMotionMode()');
assert(mainJs.includes('!prefersReducedMotion()'), 'main.js uses shared prefersReducedMotion() for view transitions');
assert(!mainJs.includes("matchMedia('(prefers-reduced-motion: reduce)')"), 'main.js no longer duplicates raw matchMedia reduced-motion check');

console.log(`\n=============================================`);
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`=============================================\n`);
process.exit(failed > 0 ? 1 : 0);
