import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';
import { renderLetterSoundsView } from '../src/views/LetterSoundsView.js';
import { renderReadAlongPanel } from '../src/views/readAlongPanel.js';
import { renderMathLabView, resetSession as resetMathLabSession } from '../src/views/MathLabView.js';
import { renderSpaceCard, renderHistoryCard, renderFridgeBody } from '../src/views/FridgeDisplayView.js';
import { renderCompanionBadgeHtml } from '../src/components/companionDisplay.js';
import { getCompanionGreeting } from '../src/utils/companionGreeting.js';
import { renderDashboardView, setActiveDashboardQuestTab, resetDashboardAsyncState, formatAiQuestsErrorMessage } from '../src/views/DashboardView.js';
import { renderShopView, setShopMode } from '../src/views/ShopView.js';
import { ArcadeModal } from '../src/arcade/ArcadeModal.js';
import { readVoiceLabHeroContext } from '../src/voiceLab/main.js';

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Active Companion UI Bindings Suite\n');

const SIX_FILES = [
  'src/views/LetterSoundsView.js',
  'src/views/readAlongPanel.js',
  'src/services/wordHelperService.js',
  'src/views/MathLabView.js',
  'src/views/FridgeDisplayView.js',
  'src/services/journeyCoordinator.js'
];

check('zero { petId: "rex" } overrides or renderRexSilhouetteSvg remain across the six client files', () => {
  for (const file of SIX_FILES) {
    const src = readFileSync(file, 'utf8');
    assert.ok(!/\{\s*petId\s*:\s*['"]rex['"]\s*\}/.test(src), `${file} still contains { petId: 'rex' }`);
    assert.ok(!src.includes('renderRexSilhouetteSvg'), `${file} still contains renderRexSilhouetteSvg`);
  }
  const readAlongSrc = readFileSync('src/views/readAlongPanel.js', 'utf8');
  assert.ok(!readAlongSrc.includes("voicePrompts.speak('Great reading! You read that all by yourself!', null, 'rex')"), 'readAlongPanel.js still passes explicit rex to voicePrompts.speak');
});

check('explicit Rex voice preview in ParentPortalView.js and voiceService.js stays bound to Rex', () => {
  const voiceSrc = readFileSync('src/services/voiceService.js', 'utf8');
  assert.ok(voiceSrc.includes("speakCompanion(text, 'rex', { engine: 'web-speech' })"), 'previewRexPersona must stay bound to rex');
});

check('all six surfaces reflect a non-Rex built-in pet (Barnaby) and a custom Parent Studio pet (Sparky)', () => {
  const origGetActivePet = store.getActivePet;
  const origSelectedHero = store.state.selectedHero;

  const petsToTest = [
    { id: '23', key: 'barnaby', name: 'Barnaby the Bear', shortName: 'Barnaby', emoji: '🐻' },
    { id: 'parent_pet_123', isCustom: true, name: 'Sparky', shortName: 'Sparky', archetype: 'dragon', emoji: '🐉', avatar: 'https://example.com/sparky.png' }
  ];

  try {
    store.state.selectedHero = { ...(origSelectedHero || {}), id: 'hero_test_1', name: 'Leo', age: 4 };

    for (const pet of petsToTest) {
      store.getActivePet = () => pet;

      // 1. LetterSoundsView
      const lettersHtml = renderLetterSoundsView();
      assert.ok(lettersHtml.includes(`${pet.shortName} will say its sound.`), `LetterSoundsView should mention ${pet.shortName}`);
      assert.ok(lettersHtml.includes(`Quiz me! ${pet.emoji}`), `LetterSoundsView quiz button should show ${pet.emoji}`);
      assert.ok(!/\bRex\b/.test(lettersHtml), 'LetterSoundsView must not mention Rex');

      // 2. ReadAlongPanel
      const raHtml = renderReadAlongPanel({ sentence: 'The cat sat.' }, 'easy');
      assert.ok(raHtml.includes(`Hear ${pet.shortName} read it`), `readAlongPanel should mention ${pet.shortName}`);
      assert.ok(!/\bRex\b/.test(raHtml), 'readAlongPanel must not mention Rex');

      // 3. MathLabView
      resetMathLabSession();
      const mathHtml = renderMathLabView();
      assert.ok(mathHtml.includes(`${pet.shortName}'s Number Dash!`), `MathLabView should show ${pet.shortName}'s Number Dash`);
      assert.ok(!/\bRex\b/.test(mathHtml), 'MathLabView must not mention Rex');

      // Badge helper renders sanitized img when avatar is set, else emoji
      const badgeHtml = renderCompanionBadgeHtml(pet);
      if (pet.avatar) {
        assert.ok(badgeHtml.includes('<img ') && badgeHtml.includes(pet.avatar), 'renderCompanionBadgeHtml should render avatar image');
      } else {
        assert.ok(badgeHtml.includes(pet.emoji), 'renderCompanionBadgeHtml should render companion emoji');
      }

      // 4. FridgeDisplayView
      const snapshot = {
        today: '2026-06-10',
        bedtimeHour: 20,
        heroes: [],
        events: [],
        extras: {
          space: { title: 'Orion Nebula', image: 'https://example.com/orion.jpg', fact: 'Stars form here.', credit: 'NASA' },
          history: { text: 'First moon walk!', source: 'Wikipedia' }
        }
      };
      const spaceHtml = renderSpaceCard(snapshot);
      const historyHtml = renderHistoryCard(snapshot);
      const nightHtml = renderFridgeBody(snapshot, { now: new Date(2026, 5, 10, 22, 0, 0) });
      assert.ok(spaceHtml.includes(`aria-label="${pet.shortName}, read space picture of the day"`), 'Fridge space aria-label should use active companion');
      assert.ok(historyHtml.includes(`aria-label="${pet.shortName}, read on this day"`), 'Fridge history aria-label should use active companion');
      assert.ok(nightHtml.includes(`Goodnight, heroes! ${pet.shortName} is sleeping too.`), 'Fridge bedtime copy should use active companion');
      assert.ok(!/\bRex\b/.test(spaceHtml) && !/\bRex\b/.test(historyHtml) && !/\bRex\b/.test(nightHtml), 'FridgeDisplayView must not mention Rex');

      // 5. DashboardView Spark Quests (live Spark Quests surface)
      resetDashboardAsyncState();
      if (typeof store.completeOnboarding === 'function') {
        store.completeOnboarding();
      }
      store.setAiQuests([], 'hero_test_1');
      setActiveDashboardQuestTab('spark');
      const dashHtml = renderDashboardView();
      const sparkPanelStart = dashHtml.indexOf('id="dash-quest-panel-spark"');
      assert.ok(sparkPanelStart !== -1, 'DashboardView should render #dash-quest-panel-spark');
      const sparkPanelEnd = dashHtml.indexOf('data-purpose="streak-summary-bar"', sparkPanelStart);
      assert.ok(sparkPanelEnd !== -1, 'DashboardView should render streak-summary-bar after Spark panel');
      const dashSparkHtml = dashHtml.slice(sparkPanelStart, sparkPanelEnd);
      assert.ok(dashSparkHtml.includes(`${pet.shortName}'s Quest Ideas`), 'DashboardView Spark Quests header should use active companion');
      assert.ok(!/\bRex\b/.test(dashSparkHtml), 'DashboardView Spark Quests must not mention Rex');
    }
  } finally {
    store.getActivePet = origGetActivePet;
    store.state.selectedHero = origSelectedHero;
  }
});

check('DashboardView, ArcadeModal, ShopView, and Voice Lab bind Raptor and custom pets with zero Rex or dino emoji leaks', () => {
  const origGetActivePet = store.getActivePet;
  const origSelectedHero = store.state.selectedHero;
  const origActiveView = store.state.activeView;
  const origGetPetNeedsWithDecay = store.getPetNeedsWithDecay;

  const petsToTest = [
    { id: '2', key: 'raptor', name: 'Raptor the Velociraptor', shortName: 'Raptor', emoji: '🦎', avatar: '/assets/pets/raptor.png' },
    { id: 'parent_pet_99', isCustom: true, name: 'Sparky the Star Dragon', shortName: 'Sparky', emoji: '🐉', avatar: 'https://example.com/sparky.png' }
  ];

  try {
    if (typeof store.completeOnboarding === 'function') {
      store.completeOnboarding();
    }
    store.getPetNeedsWithDecay = () => ({ hunger: 20, hygiene: 90, joy: 90, energy: 90 });

    for (const pet of petsToTest) {
      store.getActivePet = () => pet;
      store.state.selectedHero = {
        ...(origSelectedHero || {}),
        id: 'hero_test_unified',
        name: 'Leo',
        age: 6,
        activePetId: pet.id,
        isScreenTimePaused: true,
        screenTimeLockMessage: ''
      };

      // 1. DashboardView curfew banner, Sanctuary Check-In banner, and AI quest error message
      const dashHtml = renderDashboardView();
      assert.ok(dashHtml.includes(pet.avatar), `DashboardView banners should render ${pet.shortName} avatar badge`);
      assert.ok(dashHtml.includes(`${pet.shortName} says:`), `DashboardView curfew copy should mention ${pet.shortName}`);
      assert.ok(dashHtml.includes(`${pet.name} is feeling hungry! Swing by the Pet Sanctuary to say hello. ${pet.emoji}`), `DashboardView Sanctuary Check-In should bind ${pet.name} and ${pet.emoji}`);
      assert.ok(!dashHtml.includes('🦖'), 'DashboardView must not leak hardcoded dino emoji');
      const errMsg = formatAiQuestsErrorMessage(pet);
      assert.equal(errMsg, `${pet.shortName} couldn't fetch new quests. Check your connection and try again.`);

      // 2. ShopView item voice-line card icon matches active companion
      setShopMode('digital');
      const shopHtml = renderShopView();
      assert.ok(shopHtml.includes(`${pet.emoji} "`), `ShopView item voice-line card should show ${pet.emoji}`);
      assert.ok(!shopHtml.includes('🦖 "'), 'ShopView must not leak hardcoded dino emoji on item voice lines');

      // 3. ArcadeModal screen-time lock overlay & round-finished bedtime curfew overlay
      store.state.activeView = 'dashboard';
      const outsideModal = new ArcadeModal('starlight_runner');
      outsideModal.renderCurfewLockModal();
      const lockRoot = document.getElementById('arcade-modal-root');
      assert.ok(lockRoot && lockRoot.innerHTML.includes(pet.avatar), 'ArcadeModal curfew lock should show active companion badge');
      assert.ok(lockRoot.innerHTML.includes('CLOSE ARCADE 🌟'), 'ArcadeModal opened outside Movement Hub should use neutral exit label');
      assert.ok(!lockRoot.innerHTML.includes('🦖'), 'ArcadeModal curfew lock must not leak dino emoji');
      outsideModal.close();

      store.state.activeView = 'dance_party';
      const hubModal = new ArcadeModal('starlight_runner');
      hubModal.renderCurfewLockModal();
      const hubLockRoot = document.getElementById('arcade-modal-root');
      assert.ok(hubLockRoot && hubLockRoot.innerHTML.includes('BACK TO MOVEMENT HUB 🌟'), 'ArcadeModal opened from Movement Hub keeps Movement Hub exit label');
      hubModal.close();

      // Round-finished bedtime curfew overlay fallback copy
      const overlayContainer = document.createElement('div');
      overlayContainer.id = 'arcade-gameover-overlay';
      const fakeModalEl = {
        querySelector: (sel) => (sel === '#arcade-gameover-overlay' ? overlayContainer : null)
      };
      const gameOverModal = new ArcadeModal('starlight_runner');
      gameOverModal.modalEl = fakeModalEl;
      gameOverModal.renderGameOverOverlay(120, { locked: true, lockMessage: '' });
      assert.ok(overlayContainer.innerHTML.includes(pet.avatar), 'ArcadeModal bedtime overlay should render active companion badge');
      assert.ok(overlayContainer.innerHTML.includes(`${pet.shortName} says: Time to get cozy for sleep! ${pet.emoji}🌙`), 'ArcadeModal bedtime fallback should use active companion copy');
      assert.ok(!/\bRex\b/.test(overlayContainer.innerHTML), 'ArcadeModal bedtime overlay must not leak Rex');

      // 4. Voice Lab context resolution
      const fakeStorage = {
        getItem: () => JSON.stringify({
          selectedHero: { id: 'hero_vl', name: 'Leo', activePetId: pet.id },
          heroes: [{ id: 'hero_vl', name: 'Leo', activePetId: pet.id }],
          customPets: pet.isCustom ? [pet] : []
        })
      };
      const vlContext = readVoiceLabHeroContext(fakeStorage);
      assert.equal(vlContext.companion.shortName, pet.shortName);
      assert.equal(vlContext.companion.emoji, pet.emoji);

      // 5. Companion greeting helper for Raptor & custom pet
      const greeting = getCompanionGreeting(pet);
      assert.ok(greeting.includes(pet.shortName) && !/\bRex\b/.test(greeting));
    }
  } finally {
    store.getActivePet = origGetActivePet;
    store.state.selectedHero = origSelectedHero;
    store.state.activeView = origActiveView;
    store.getPetNeedsWithDecay = origGetPetNeedsWithDecay;
  }
});

if (failures > 0) {
  console.error(`\n❌ ${failures} active companion UI binding check(s) failed.`);
  process.exit(1);
}
console.log('\n🎉 All active companion UI binding checks passed!');
process.exit(0);
