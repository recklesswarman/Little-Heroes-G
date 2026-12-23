import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

function readFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function assertNoNestedButtons(html, label) {
  let depth = 0;
  const tagRe = /<\/?button\b[^>]*>/gi;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    const tag = match[0];
    if (tag.startsWith('</')) {
      depth = Math.max(0, depth - 1);
    } else {
      depth++;
      assert.equal(depth, 1, `Nested <button> detected inside ${label}: ${tag}`);
    }
  }
}

console.log('♿ Verifying WCAG 2.2 native buttons & stretched primary-action cards...\n');

// 1. Verify global CSS utilities in src/styles/index.css
const css = readFile('src/styles/index.css');
assert.match(css, /\.btn-reset\s*\{/, 'index.css must define .btn-reset utility');
assert.match(css, /text-align:\s*left/, '.btn-reset must reset text-align: left');
assert.match(css, /background:\s*transparent/, '.btn-reset must reset background: transparent');
assert.match(css, /border:\s*0/, '.btn-reset must reset border: 0');
assert.match(css, /font:\s*inherit/, '.btn-reset must reset font: inherit');
assert.match(css, /\.stretched-action::after\s*\{/, 'index.css must define .stretched-action::after');
assert.match(css, /\.interactive-card:has\(\.stretched-action:focus-visible\)/, 'index.css must define :has(.stretched-action:focus-visible) card focus ring');
assert.match(css, /\.focus-ring:focus-visible/, 'index.css must define .focus-ring:focus-visible');
assert.match(css, /button:not\(\.no-squish\):not\(\.stretched-action\)/, 'squish rule must exclude .stretched-action to avoid trapping ::after containing block');
console.log('  ✅ src/styles/index.css defines .btn-reset, .stretched-action, .interactive-card, and :focus-visible rules');

// 2. Verify zero <div ... onclick=...> across all audited files
const auditedFiles = [
  'src/views/HeroHQView.js',
  'src/views/DashboardView.js',
  'src/components/dashboardQuestCard.js',
  'src/views/DancePartyView.js',
  'src/views/ParentPortalView.js',
  'src/views/PetSanctuaryView.js',
  'src/views/ShopView.js',
  'src/views/BedtimeStoryView.js',
  'src/components/GiftCrateModal.js',
  'src/components/MysterySurpriseModal.js'
];

for (const file of auditedFiles) {
  const src = readFile(file);
  assert.doesNotMatch(src, /<div\b[^>]*\bonclick=/i, `${file} must not have <div onclick=...>`);
}
console.log(`  ✅ Zero <div onclick=...> handlers across all ${auditedFiles.length} audited files`);

// 3. Verify HeroHQView.js (12 interactive slots/pedestals/showcase items)
const heroHq = readFile('src/views/HeroHQView.js');
for (const pattern of [
  /<button\s+type="button"[^>]*data-inspect-trophy-id="/,
  /<button\s+type="button"[^>]*data-pin-slot="/,
  /<button\s+type="button"[^>]*id="hq-weapon-spotlight-pedestal"/,
  /<button\s+type="button"[^>]*id="hq-slot-rug"/,
  /<button\s+type="button"[^>]*id="hq-roaming-pet"/,
  /<button\s+type="button"[^>]*id="hq-slot-bed"/,
  /<button\s+type="button"[^>]*id="hq-slot-petLounge"/,
  /<button\s+type="button"[^>]*id="hq-slot-desk"/,
  /<button\s+type="button"[^>]*id="hq-slot-decor"/,
  /<button\s+type="button"[^>]*id="hq-showcase-weapon-pedestal-slot"/,
  /<button\s+type="button"[^>]*hq-gear-spotlight-slot/
]) {
  assert.match(heroHq, pattern, `HeroHQView.js missing native button matching ${pattern}`);
}
assert.equal((heroHq.match(/<button\s+type="button"[^>]*hq-inspect-from-showcase-btn/g) || []).length, 2, 'HeroHQView.js must convert both showcase inspect divs to buttons');
console.log('  ✅ HeroHQView.js: all interactive room slots, pedestals, and showcase items are native buttons');

// 4. Verify DashboardView.js (leaf trigger + 3 composite cards)
const dashboard = readFile('src/views/DashboardView.js');
assert.equal((dashboard.match(/<button\s+type="button"[^>]*id="dash-hero-avatar-trigger"[^>]*aria-label=/g) || []).length, 2, 'DashboardView.js must convert both #dash-hero-avatar-trigger branches to buttons with aria-label');
assert.doesNotMatch(dashboard, /id="dash-active-pet-trigger"/, 'DashboardView.js removed duplicate Sanctuary shortcut pet trigger');
assert.doesNotMatch(dashboard, /activePetImg\.addEventListener\('click'/, 'DashboardView.js must not bind click handler on pet img');
assert.doesNotMatch(dashboard, /querySelectorAll\('\.habit-card-item'\)/);
assert.doesNotMatch(dashboard, /querySelectorAll\('\.task-card-item'\)/);
assert.doesNotMatch(dashboard, /querySelectorAll\('\.ai-quest-card-item'\)/);
assert.match(dashboard, /cardClass:\s*'ai-quest-card-item'/, 'DashboardView.js must render Spark Quest cards with .ai-quest-card-item');
assert.match(dashboard, /primaryBtnClass:\s*'ai-quest-card-primary-btn'/, 'DashboardView.js must render Spark Quest primary buttons with .ai-quest-card-primary-btn');
assert.match(dashboard, /querySelectorAll\('\.ai-quest-card-primary-btn'\)/, 'DashboardView.js must bind Spark Quest listeners to .ai-quest-card-primary-btn');
console.log('  ✅ DashboardView.js: leaf triggers converted, pet handler unified, card listeners target primary buttons');

// 5. Verify DancePartyView, ParentPortalView, PetSanctuaryView, GiftCrateModal, MysterySurpriseModal

const danceParty = readFile('src/views/DancePartyView.js');
assert.match(danceParty, /<button\s+type="button"[^>]*id="arcade-pet-actor"[^>]*aria-label="\$\{escapeHtml\(buildLabelInName\('Tap to Warm Up!',/);

const parentPortal = readFile('src/views/ParentPortalView.js');
assert.match(parentPortal, /<button\s+type="button"[^>]*admin-proof-thumb[^>]*aria-label=/);

const petSanctuary = readFile('src/views/PetSanctuaryView.js');
assert.match(petSanctuary, /<button\s+type="button"[\s\S]*?id="magic-egg-pedestal"[\s\S]*?aria-label=/);

const giftCrate = readFile('src/components/GiftCrateModal.js');
assert.match(giftCrate, /<button\s+type="button"\s+id="floating-gift-crate-banner"/);
assert.match(giftCrate, /<button\s+type="button"[^>]*aria-label="\$\{escapeHtml\(buildLabelInName\('TAP ME!', 'Open surprise gift box'\)\)\}"/);

const mysteryModal = readFile('src/components/MysterySurpriseModal.js');
assert.match(mysteryModal, /<button\s+type="button"\s+id="mystery-tap-target"[^>]*aria-label=/);
assert.doesNotMatch(mysteryModal, /addEventListener\('pointerdown'/, 'MysterySurpriseModal.js must not use pointerdown-only listener');
assert.match(mysteryModal, /target\.addEventListener\('click'/, 'MysterySurpriseModal.js must use click listener on #mystery-tap-target');
assert.match(mysteryModal, /mystery-claim-reward-btn'\)\?\.focus\(\)/, 'MysterySurpriseModal.js must move focus to claim button on reveal');
console.log('  ✅ Leaf controls in DanceParty, ParentPortal, PetSanctuary, GiftCrateModal, and MysterySurpriseModal verified');

// 6. Verify ShopView and BedtimeStoryView composite containers
const shop = readFile('src/views/ShopView.js');
assert.match(shop, /class="gear-card-item interactive-card/);
assert.match(shop, /<button\s+type="button"[^>]*class="stretched-action btn-reset gear-card-primary-btn/);
assert.doesNotMatch(shop, /querySelectorAll\('\.gear-card-item'\)/);

const bedtime = readFile('src/views/BedtimeStoryView.js');
assert.match(bedtime, /id="interactive-illustration-container"\s+class="interactive-card/);
assert.match(bedtime, /<button\s+type="button"\s+id="interactive-illustration-trigger"\s+class="stretched-action/);
assert.match(bedtime, /id="dual-scene-toggle-pill"[^>]*z-10/);
assert.match(bedtime, /getElementById\('interactive-illustration-trigger'\)/);
assert.doesNotMatch(bedtime, /getElementById\('interactive-illustration-container'\)/);
console.log('  ✅ Composite containers in ShopView and BedtimeStoryView use stretched-action with z-10 secondary buttons');

// 7. Verify zero nested <button> tags in any static template chunk across all 11 files
for (const file of auditedFiles) {
  const src = readFile(file);
  // Check literal template segments do not directly nest <button> inside <button>
  const nestedRe = /<button\b[^>]*>(?:(?!<\/button>)[\s\S])*?<button\b/gi;
  // Exclude ternary branches inside a single template expression by checking rendered views below,
  // and check obvious static nesting in non-interpolated HTML
  const stripped = src.replace(/\$\{[\s\S]*?\}/g, '');
  assert.doesNotMatch(stripped, nestedRe, `Static nested <button> found in ${file}`);
}

// 8. Behavioral & rendered-DOM verification for MysterySurpriseModal, PetSanctuaryView, HeroHQView, DashboardView, and ShopView
await import('./setup_mock_env.js');
const { store } = await import('../src/state/store.js');
const { renderMysterySurpriseModal } = await import('../src/components/MysterySurpriseModal.js');
const { renderPetSanctuaryView } = await import('../src/views/PetSanctuaryView.js');
const { renderHeroHQView } = await import('../src/views/HeroHQView.js');
const { renderDashboardView } = await import('../src/views/DashboardView.js');
const { renderShopView } = await import('../src/views/ShopView.js');

store.state.mysterySurprise = { isOpen: true, type: 'chest', title: 'Star Cape', desc: 'Shiny cape!' };
const mysteryHtml = renderMysterySurpriseModal();
assert.match(mysteryHtml, /<button\s+type="button"\s+id="mystery-tap-target"/);
assertNoNestedButtons(mysteryHtml, 'MysterySurpriseModal');

const sanctuaryHtml = renderPetSanctuaryView();
assertNoNestedButtons(sanctuaryHtml, 'PetSanctuaryView');

const hqHtml = renderHeroHQView();
assertNoNestedButtons(hqHtml, 'HeroHQView');

const prevHouseholdStage = store.state.household?.onboardingStage;
const prevHeroStage = store.state.selectedHero?.onboardingStage;
const prevHeroName = store.state.selectedHero?.name;

if (store.state.household) store.state.household.onboardingStage = 'first_quest';
if (store.state.selectedHero) store.state.selectedHero.onboardingStage = 'first_quest';
const starterDashHtml = renderDashboardView();
assert.match(starterDashHtml, /<button\s+type="button"\s+id="dash-hero-avatar-trigger"[^>]*aria-label=/);
assertNoNestedButtons(starterDashHtml, 'DashboardView (starter)');

// Edge case: empty hero name falls back to action label and HTML characters are escaped
if (store.state.selectedHero) {
  store.state.selectedHero.name = '';
  const emptyNameStarterHtml = renderDashboardView();
  assert.match(emptyNameStarterHtml, /<button\s+type="button"\s+id="dash-hero-avatar-trigger"[^>]*aria-label="Tap to giggle or do a backflip"/);

  store.state.selectedHero.name = 'Leo & "Mia" <3';
  const specialNameStarterHtml = renderDashboardView();
  assert.match(specialNameStarterHtml, /<button\s+type="button"\s+id="dash-hero-avatar-trigger"[^>]*aria-label="Leo &amp; &quot;Mia&quot; &lt;3, Tap to giggle or do a backflip"/);
  store.state.selectedHero.name = prevHeroName;
}

if (store.state.household) store.state.household.onboardingStage = 'completed';
if (store.state.selectedHero) store.state.selectedHero.onboardingStage = 'completed';
const heroId = store.state.selectedHero?.id;
const prevAiQuests = typeof store.getAiQuests === 'function' ? [...store.getAiQuests(heroId)] : null;
if (typeof store.setAiQuests === 'function' && heroId) {
  store.setAiQuests([
    {
      id: 'a11y_spark_quest_1',
      title: 'Tidy Reading Corner',
      description: 'Stack your storybooks neatly!',
      icon: 'auto_stories',
      coinReward: 20,
      pointReward: 10,
      timeWindow: 'Daily',
      petCheer: 'You got this!'
    }
  ], heroId);
}
const { ensureCatalog } = await import('../src/state/storeCatalogs.js');
await ensureCatalog('journeyCoordinator');
const dashHtml = renderDashboardView();
assert.match(dashHtml, /<button\s+type="button"\s+id="dash-hero-avatar-trigger"[^>]*aria-label=/);
assert.match(dashHtml, /class="habit-card-item interactive-card/);
assert.match(dashHtml, /<button\s+type="button"[^>]*class="stretched-action btn-reset habit-card-primary-btn/);
assert.match(dashHtml, /class="task-card-item interactive-card/);
assert.match(dashHtml, /<button\s+type="button"[^>]*class="stretched-action btn-reset task-card-primary-btn/);
assert.match(dashHtml, /class="ai-quest-card-item interactive-card/);
assert.match(dashHtml, /<button\s+type="button"[^>]*class="stretched-action btn-reset ai-quest-card-primary-btn/);
assertNoNestedButtons(dashHtml, 'DashboardView');
if (prevAiQuests !== null && typeof store.setAiQuests === 'function' && heroId) {
  store.setAiQuests(prevAiQuests, heroId);
}

if (store.state.household) store.state.household.onboardingStage = prevHouseholdStage;
if (store.state.selectedHero) store.state.selectedHero.onboardingStage = prevHeroStage;

const shopHtml = renderShopView();
assertNoNestedButtons(shopHtml, 'ShopView');

console.log('  ✅ Rendered HTML checks passed with zero nested <button> elements');
console.log('\n🎉 All accessibility native-button and stretched-action checks passed!');
