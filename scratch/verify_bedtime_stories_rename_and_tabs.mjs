import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderBottomNav } from '../src/components/BottomNav.js';
import { renderWorldAdventureMapView, attachWorldAdventureMapListeners } from '../src/views/WorldAdventureMapView.js';
import { renderStoryLibraryView } from '../src/views/StoryLibraryView.js';
import {
  getDailyJourneySnapshot,
  renderDashboardJourneyMarkup,
  renderDashboardAiSparkQuestsSection
} from '../src/services/journeyCoordinator.js';
import {
  resolveRouteEntry,
  formatDocumentTitle,
  APP_TITLE_SUFFIX
} from '../src/routing/routeManifest.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`  ✅ PASS: ${name}`);
}

console.log('🧪 Verifying Bedtime Stories rename & unified tab switcher...\n');

// 1. Route manifest preserves aliases and renames title to Bedtime Stories, while keeping Pet Sanctuary
check('routeManifest titles bedtime_story as Bedtime Stories and preserves all aliases', () => {
  const bedtime = resolveRouteEntry('/bedtime');
  assert.equal(bedtime?.id, 'bedtime_story');
  assert.equal(bedtime?.title, 'Bedtime Stories');
  assert.equal(formatDocumentTitle('bedtime_story'), `Bedtime Stories - ${APP_TITLE_SUFFIX}`);
  for (const alias of ['bedtime_story', 'bedtime-story', 'bedtime_sanctuary', 'bedtime-sanctuary', 'storybook']) {
    assert.equal(resolveRouteEntry(alias)?.id, 'bedtime_story', `Alias ${alias} must still resolve to bedtime_story`);
  }

  const petSanctuary = resolveRouteEntry('/sanctuary');
  assert.equal(petSanctuary?.id, 'pet_sanctuary');
  assert.equal(petSanctuary?.title, 'Pet Sanctuary');
});

// 2. BottomNav reserves Sanctuary exclusively for pet_sanctuary
check('BottomNav reserves Sanctuary label for pet_sanctuary tab', () => {
  store.state.activeView = 'bedtime_story';
  const navHtml = renderBottomNav();
  assert.ok(navHtml.includes('data-nav-id="pet_sanctuary"'), 'BottomNav includes pet_sanctuary tab');
  assert.ok(navHtml.includes('Sanctuary'), 'BottomNav labels pet_sanctuary as Sanctuary');
});

// 3. TopHeader tooltip and aria-label say Bedtime Stories (no Sanctuary or AI Storybook)
check('TopHeader bedtime shortcut uses Bedtime Stories without Sanctuary or AI Storybook', () => {
  store.completeOnboarding?.({ save: false });
  store.state.activeView = 'dashboard';
  const headerHtml = renderTopHeader();
  const btnMatch = headerHtml.match(/<button[^>]*id="header-bedtime-btn"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(btnMatch, 'TopHeader must render #header-bedtime-btn');
  const btnHtml = btnMatch[0];
  assert.ok(btnHtml.includes('title="Bedtime Stories"'), 'TopHeader tooltip must be Bedtime Stories');
  assert.ok(btnHtml.includes('aria-label="Bedtime Stories"'), 'TopHeader aria-label must be Bedtime Stories');
  assert.ok(!/sanctuary/i.test(btnHtml), 'TopHeader bedtime button must not mention Sanctuary');
  assert.ok(!/ai storybook/i.test(btnHtml), 'TopHeader bedtime button must not mention AI Storybook');
});

// 4. Dashboard evening & daytime bedtime banners use Bedtime Stories (no Sanctuary or AI storybook)
check('Dashboard bedtime banners say Bedtime Stories with no Sanctuary or AI storybook', () => {
  const hero = store.getState().selectedHero;
  const eveningJourney = getDailyJourneySnapshot(store, { now: new Date(2026, 9, 20, 20, 30) });
  const eveningHtml = renderDashboardJourneyMarkup(eveningJourney, hero);
  assert.ok(eveningHtml.includes('Bedtime Stories'), 'Evening banner mentions Bedtime Stories');
  assert.ok(!/bedtime sanctuary/i.test(eveningHtml), 'Evening banner must not mention Bedtime Sanctuary');
  assert.ok(!/ai storybook/i.test(eveningHtml), 'Evening banner must not mention AI storybook');

  const daytimeHtml = renderDashboardAiSparkQuestsSection({
    store,
    hero,
    isEveningOrBedtime: false
  });
  assert.ok(daytimeHtml.includes('Bedtime Stories'), 'Daytime bedtime card mentions Bedtime Stories');
  assert.ok(!/bedtime sanctuary/i.test(daytimeHtml), 'Daytime bedtime card must not mention Bedtime Sanctuary');
  assert.ok(!/ai storybook/i.test(daytimeHtml), 'Daytime bedtime card must not mention AI storybook');
});

// 5. WorldAdventureMapView storybook button says Bedtime Stories (no AI Storybook)
check('WorldAdventureMapView storybook button says Bedtime Stories', () => {
  store.state.activeView = 'world_map';
  document.body.setMockHtml(renderWorldAdventureMapView());
  attachWorldAdventureMapListeners();
  const islandTabBtn = document.getElementById('tab-btn-island');
  if (islandTabBtn) islandTabBtn.click();
  const mapHtml = renderWorldAdventureMapView();
  const btnMatch = mapHtml.match(/<button[^>]*id="island-open-storybook-btn"[^>]*>[\s\S]*?<\/button>/);
  assert.ok(btnMatch, 'WorldAdventureMapView must render #island-open-storybook-btn');
  assert.ok(btnMatch[0].includes('title="Bedtime Stories"'), 'World map button title must be Bedtime Stories');
  assert.ok(!/ai storybook/i.test(btnMatch[0]), 'World map button must not mention AI Storybook');
});

// 6. BedtimeStoryView hub: no Sanctuary/AI/Quest 7/swords, single segmented two-tab bar, button-free welcome banner
check('BedtimeStoryView hub renders Bedtime Stories, calm Step 1 & Step 3, and unified two-tab bar', () => {
  store.state.activeView = 'bedtime_story';
  store.state.bedtimeStoryLibrary = [
    {
      id: 'saved-1',
      title: 'Moonlight Express',
      realmName: 'Cosmic Starlight Space',
      realmEmoji: '🌌',
      isFavorite: false,
      savedAt: Date.now(),
      acts: [{ title: 'Chapter 1', text: 'A gentle train glides through the stars.' }]
    }
  ];

  const html = renderBedtimeStoryView();
  assert.ok(html.includes('Bedtime Stories'), 'Header displays Bedtime Stories');
  assert.ok(!/sanctuary/i.test(html), 'BedtimeStoryView hub must not contain the word Sanctuary');
  assert.ok(!/\bAI\b/.test(html), 'BedtimeStoryView hub must not contain AI branding');
  assert.ok(!/quest 7/i.test(html), 'BedtimeStoryView hub must not contain Quest 7');
  assert.ok(!/sugar fortress/i.test(html), 'BedtimeStoryView hub must not contain Sugar Fortress');
  assert.ok(!html.includes('>swords<'), 'BedtimeStoryView hub must not render swords icon');

  // Step 1 & Step 3 calm copy
  assert.ok(html.includes('Step 1'), 'Step 1 badge renders cleanly');
  assert.ok(html.includes('Evening Toothbrush'), 'Step 1 heading renders');
  assert.ok(html.includes('2-Minute Evening Brush'), 'Step 1 calm subtitle renders');
  assert.ok(html.includes("Tonight's Story"), "Step 3 heading renders as Tonight's Story");

  // No duplicate Bookshelf or Picture Books buttons in header or welcome banner
  assert.ok(!html.includes('id="view-bookshelf-tab-btn"'), 'Removed sticky header #view-bookshelf-tab-btn');
  assert.ok(!html.includes('id="hub-open-bookshelf-btn"'), 'Removed welcome banner #hub-open-bookshelf-btn');
  assert.ok(!html.includes('id="hub-open-picture-books-btn"'), 'Removed welcome banner #hub-open-picture-books-btn');

  // Single segmented two-tab bar
  assert.ok(html.includes('id="bedtime-view-tabs" role="tablist"'), 'Renders segmented tablist');
  assert.ok(html.includes('id="bedtime-tab-routine"') && html.includes("Tonight's Routine"), "Renders Tonight's Routine tab");
  assert.ok(html.includes('id="bedtime-tab-saved"') && html.includes('Saved Stories (1)'), 'Renders Saved Stories (1) tab');
});

// 7. Switching to Saved Stories tab renders album + single More Picture Books on StoryWeaver link navigating to story_library
check('Saved Stories tab renders album and More Picture Books on StoryWeaver link to story_library', () => {
  const html = renderBedtimeStoryView();
  document.body.setMockHtml(html);
  setupBedtimeStoryListeners();

  document.getElementById('bedtime-tab-saved').click();
  const savedHtml = renderBedtimeStoryView();
  assert.ok(!/sanctuary/i.test(savedHtml), 'Saved Stories tab must not contain Sanctuary');
  assert.ok(!/\bAI\b/.test(savedHtml), 'Saved Stories tab must not contain AI branding');
  assert.ok(savedHtml.includes('Moonlight Express'), 'Saved Stories tab displays saved bedtime story');
  assert.ok(savedHtml.includes('id="bookshelf-open-picture-books-btn"'), 'Saved Stories tab renders Picture Books button');
  assert.ok(savedHtml.includes('More Picture Books on StoryWeaver'), 'Secondary button clearly names StoryWeaver');
  assert.ok(savedHtml.includes('new tab'), 'Notes that StoryWeaver books open in a new tab');

  document.body.setMockHtml(savedHtml);
  setupBedtimeStoryListeners();
  let navigatedTo = null;
  const origNav = store.navigate.bind(store);
  store.navigate = (target) => { navigatedTo = target; };
  try {
    document.getElementById('bookshelf-open-picture-books-btn').click();
    assert.equal(navigatedTo, 'story_library', 'Clicking More Picture Books navigates to story_library');
  } finally {
    store.navigate = origNav;
  }

  // Return to routine tab
  document.getElementById('bedtime-tab-routine').click();
});

// 8. StoryLibraryView preserves CC BY 4.0 attribution and indicates external links open in a new tab
check('StoryLibraryView preserves CC BY 4.0 attribution and notes new-tab StoryWeaver links', () => {
  const libHtml = renderStoryLibraryView();
  assert.ok(libHtml.includes('CC BY 4.0'), 'Preserves CC BY 4.0 attribution');
  assert.ok(libHtml.includes('StoryWeaver'), 'Preserves StoryWeaver attribution');
  assert.ok(libHtml.includes('opens in a new tab'), 'External book links clearly note opening in a new tab');
  assert.ok(libHtml.includes('open_in_new'), 'External book links include open_in_new icon');
});

console.log(`\n🎉 ALL ${passed} BEDTIME STORIES RENAME & TAB UNIFICATION CHECKS PASSED!`);
process.exit(0);
