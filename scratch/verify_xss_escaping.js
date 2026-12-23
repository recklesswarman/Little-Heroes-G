import './setup_mock_env.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import { safeImageUrl } from '../src/utils/safeImageUrl.js';
import { store, KID_AVATARS } from '../src/state/store.js';
import { renderDashboardView, attachDashboardListeners } from '../src/views/DashboardView.js';
import { renderProfileView, attachProfileListeners } from '../src/views/ProfileView.js';
import { PROFILE_THEMES } from '../src/data/profileThemesData.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { PET_GEAR_CATALOG } from '../src/data/petGearStudioData.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { renderBattleView, attachBattleListeners } from '../src/views/BattleView.js';
import { renderShopView, attachShopListeners, setShopMode, setShopVisibleDigitalCount, resetShopViewState } from '../src/views/ShopView.js';
import { renderPetSanctuaryView, attachPetSanctuaryListeners } from '../src/views/PetSanctuaryView.js';
import {
  renderParentPortalView,
  setActiveAdminTab,
  setSelectedAnalyticsKidIdForTest
} from '../src/views/ParentPortalView.js';
import { renderAnalyticsChartsSection } from '../src/components/ParentAnalyticsCharts.js';
import { renderGiftCrateWidget, renderGiftCrateModal, attachGiftCrateListeners } from '../src/components/GiftCrateModal.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
import { renderRewardImage } from '../src/utils/rewardGraphics.js';
import { renderRewardModal } from '../src/components/RewardModal.js';
import { firebaseAuth } from '../src/services/firebaseAuthService.js';
import { parseHabitDeepLinks } from '../src/services/aiDataAssistantService.js';

let passed = 0, failed = 0;
function assert(cond, msg) {
  if (cond) { console.log(`  ✅ PASS: ${msg}`); passed++; }
  else { console.error(`  ❌ FAIL: ${msg}`); failed++; }
}

// A hero's name (and similar fields) is cloud-synced household data that can
// arrive from another device -- including, per the security review, a
// device that was never required to go through a parent. If this ever
// contains an HTML payload, it must not execute when any device renders it.
const XSS_PAYLOAD = '<img src=x onerror="window.__xss_fired = true">';

console.log('\n--- 1. escapeHtml() neutralizes the dangerous characters ---');
const escaped = escapeHtml(XSS_PAYLOAD);
assert(!escaped.includes('<img'), 'Raw "<img" tag is not present in the escaped output');
assert(escaped.includes('&lt;img'), 'The "<" was converted to the &lt; entity');
assert(escapeHtml(`O'Brien "Ace"`) === 'O&#39;Brien &quot;Ace&quot;', 'Quotes are escaped too (needed for attribute contexts like <input value="...">)');
assert(escapeHtml(null) === '' && escapeHtml(undefined) === '', 'null/undefined are handled safely, not rendered as the string "null"');
assert(safeImageUrl('javascript:alert(1)', '/fallback.png') === '/fallback.png', 'Image URLs reject executable schemes');
assert(safeImageUrl('https://images.example/photo.jpg" onerror="alert(1)', '/fallback.png') === '/fallback.png', 'Image URLs reject markup in their attribute value');
assert(safeImageUrl('data:image/jpeg;base64,Zm9v') === 'data:image/jpeg;base64,Zm9v', 'Compressed profile photos remain valid image URLs');
const generatedIcon = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"></svg>')}`;
assert(safeImageUrl(generatedIcon) === generatedIcon, 'Generated reward and item icons (SVG data URLs) stay visible');
assert(safeImageUrl('blob:https://little-heroes-quest-8842.web.app/0f1e') === 'blob:https://little-heroes-quest-8842.web.app/0f1e', 'Offline upload fallback blob URLs stay visible');
assert(safeImageUrl('data:text/html;base64,Zm9v', '/fallback.png') === '/fallback.png', 'Non-image data URLs are rejected');
assert(safeImageUrl('data:image/svg+xml;utf8,<svg onload="alert(1)">', '/fallback.png') === '/fallback.png', 'SVG data URLs containing raw markup are rejected');

console.log('\n--- 2. DashboardView renders a malicious hero name as inert text, not a tag ---');
store.state.heroes = [{ id: 'h1', name: XSS_PAYLOAD, title: XSS_PAYLOAD, level: 1, streak: 1, avatar: 'javascript:alert(1)', coins: 0, points: 0 }];
store.state.selectedHero = store.state.heroes[0];
const dashHtml = renderDashboardView();
assert(!dashHtml.includes('<img src=x onerror'), 'DashboardView does not emit the raw <img onerror tag');
assert(dashHtml.includes('&lt;img'), 'DashboardView emits the escaped form of the hero name instead');
assert(!dashHtml.includes('javascript:alert(1)'), 'DashboardView rejects executable avatar URLs');
assert(dashHtml.includes(escapeHtml(XSS_PAYLOAD)), 'DashboardView escapes the user-editable hero title');
const headerHtml = renderTopHeader();
assert(headerHtml.includes(escapeHtml(XSS_PAYLOAD)), 'TopHeader escapes the user-editable hero title');

console.log('\n--- 3. ProfileView renders a malicious hero name as inert text, not a tag ---');
const profileHtml = renderProfileView();
assert(!profileHtml.includes('<img src=x onerror'), 'ProfileView does not emit the raw <img onerror tag');
assert(profileHtml.includes('&lt;img'), 'ProfileView emits the escaped form of the hero name instead');

// Section 4 used to target the Pet Gear Studio viewer, which was deleted as unused. Its gear-dye check had no
// remaining HTML sink to move to: synced dye colors now only reach canvas fill styles (ParentPortalView's studio
// stage and petSkeletalBodyService), so only the companion-name check moves here.
console.log('\n--- 4. PetSanctuaryView escapes cloud-synced companion names ---');
const originalGetActivePet = store.getActivePet;
try {
  const realActivePet = originalGetActivePet.call(store);
  store.getActivePet = () => ({ ...realActivePet, name: XSS_PAYLOAD });
  const sanctuaryHtml = renderPetSanctuaryView();
  assert(!sanctuaryHtml.includes('<img src=x onerror'), 'PetSanctuaryView does not emit a raw companion-name tag');
  assert(sanctuaryHtml.includes('&lt;img'), 'PetSanctuaryView emits an escaped companion name');
} finally {
  store.getActivePet = originalGetActivePet;
}

console.log('\n--- 5. A sign-in exception is escaped before rendering in LandingAuthModal ---');
const originalSignInWithGoogle = firebaseAuth.signInWithGoogle;
firebaseAuth.signInWithGoogle = async () => { throw new Error(XSS_PAYLOAD); };
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'auth';
document.body.innerHTML = '<button id="auth-google-signin-btn"></button><span data-auth-error-message="true"></span>';
attachLandingAuthModalListeners();
document.getElementById('auth-google-signin-btn').click();
await new Promise(resolve => setTimeout(resolve, 0));
store.state.isAuthenticated = false;
store.state.isHouseholdConfigured = false;
store.state.householdSetupStep = 'auth';
const landingAuthHtml = renderLandingAuthModal();
assert(landingAuthHtml.includes('data-auth-error-message="true"'), 'LandingAuthModal renders a static error-message placeholder');
attachLandingAuthModalListeners();
const authErrorMessageElement = document.querySelector('[data-auth-error-message]');
assert(authErrorMessageElement.textContent === XSS_PAYLOAD, 'LandingAuthModal displays exception text as inert text');
firebaseAuth.signInWithGoogle = originalSignInWithGoogle;

console.log('\n--- 6. parseHabitDeepLinks escapes all untrusted text while preserving safe markdown and deep-links ---');
const canary = '<span data-xss-canary="1">Hero</span>';
const directHtml = parseHabitDeepLinks(`Streak report for ${canary}: [Morning Brush](habit:brush_1)`);
assert(
  directHtml.includes('&lt;span data-xss-canary=&quot;1&quot;&gt;Hero&lt;/span&gt;'),
  'parseHabitDeepLinks escapes raw HTML canary in surrounding text'
);
assert(
  !directHtml.includes(canary),
  'parseHabitDeepLinks does not emit raw unescaped HTML canary'
);
assert(
  directHtml.includes('data-deep-link-type="habit"') && directHtml.includes('data-deep-link-id="brush_1"') && directHtml.includes('<span>Morning Brush</span>'),
  'parseHabitDeepLinks still renders valid deep-link button alongside escaped text'
);

const xssReply = parseHabitDeepLinks(`**${XSS_PAYLOAD}** and *<b>italic</b>*\n\nLine 2\nLine 3 [Action Inbox](nav:approvals)`);
assert(!xssReply.includes('<img src=x onerror'), 'parseHabitDeepLinks escapes HTML payloads inside bold markdown');
assert(!xssReply.includes('<b>italic</b>'), 'parseHabitDeepLinks escapes HTML tags inside italic markdown');
assert(xssReply.includes(`<strong>${escapeHtml(XSS_PAYLOAD)}</strong>`), 'parseHabitDeepLinks preserves <strong> around escaped text');
assert(xssReply.includes('<em>&lt;b&gt;italic&lt;/b&gt;</em>'), 'parseHabitDeepLinks preserves <em> around escaped text');
assert(xssReply.includes('<div class="h-2"></div>') && xssReply.includes('<br/>'), 'parseHabitDeepLinks preserves paragraph and line breaks');
assert(xssReply.includes('data-deep-link-type="nav"') && xssReply.includes('data-deep-link-id="approvals"'), 'parseHabitDeepLinks preserves nav deep-link button');

const specialCharsLink = parseHabitDeepLinks(`Check [Kid's Chores & "Fun" Tasks](habit:a&b'c)`);
assert(
  specialCharsLink.includes('<span>Kid&#39;s Chores &amp; &quot;Fun&quot; Tasks</span>'),
  'parseHabitDeepLinks escapes label entities once without double-escaping'
);
assert(
  !specialCharsLink.includes('&amp;amp;') && !specialCharsLink.includes('&amp;#39;') && !specialCharsLink.includes('&amp;quot;'),
  'parseHabitDeepLinks does not double-escape &, apostrophe, or quotes in deep-link labels/IDs'
);
assert(
  specialCharsLink.includes('data-deep-link-id="a&amp;b&#39;c"'),
  'parseHabitDeepLinks escapes deep-link id once without double-escaping'
);

const asteriskLink = parseHabitDeepLinks(`Try [**Star** *Hero* $1 $&](task:star*id*1) and **bold**`);
assert(
  asteriskLink.includes('title="Jump to **Star** *Hero* $1 $&amp;"') &&
  asteriskLink.includes('data-deep-link-id="star*id*1"') &&
  asteriskLink.includes('<span>**Star** *Hero* $1 $&amp;</span>'),
  'parseHabitDeepLinks does not let asterisks or $ sequences inside deep-links corrupt button markup'
);
assert(
  asteriskLink.includes('<strong>bold</strong>'),
  'parseHabitDeepLinks still formats bold text outside deep-link buttons'
);

const forgedToken = parseHabitDeepLinks('LHDEEPLINKTOKEN0END <img src=x> [Real](habit:ok)');
assert(
  forgedToken.includes('LHDEEPLINKTOKEN0END &lt;img src=x&gt; <button'),
  'parseHabitDeepLinks prevents placeholder token collisions with user input'
);

console.log('\n--- 7. BattleView escapes custom boss fields and removes inline onerror handlers ---');
const originalCustomBosses = store.state.parentCustomBosses;
const originalSelectedBossId = store.state.selectedBossId;
const originalExplicitBossSelection = store.state.hasExplicitBossSelection;
const col = store.getBossColosseumState();
const originalVictoryOpen = col.isVictoryModalOpen;
const originalDefeatOpen = col.isDefeatModalOpen;
const originalVictoryReward = col.victoryReward;
const originalDefeatInfo = col.defeatInfo;

const idCanary = 'ai_boss_canary_1" data-canary="boss-id';
const nameCanary = '<b data-canary="boss-name">Boss</b>';
const avatarCanary = '<span data-canary="boss-avatar">A</span>';
const cleansedAvatarCanary = '<span data-canary="cleansed-avatar">C</span>';
const imageCanary = 'https://example.invalid/boss.png" data-canary="img-attr';

store.state.parentCustomBosses = [{
  id: idCanary,
  name: nameCanary,
  emoji: avatarCanary,
  avatar: avatarCanary,
  cleansedAvatar: cleansedAvatarCanary,
  cleansedTitle: 'Minty Canary',
  cleansedImage: imageCanary,
  maxHp: 100
}];
store.setSelectedBossId(idCanary, true);
col.isVictoryModalOpen = true;
col.victoryReward = null;
col.isDefeatModalOpen = true;
col.defeatInfo = { bossId: idCanary, bossName: nameCanary, bossAvatar: avatarCanary };

const battleHtml = renderBattleView();
assert(!battleHtml.includes(nameCanary), 'BattleView does not emit raw custom boss name markup in arena, switcher, or modals');
assert(!battleHtml.includes(avatarCanary), 'BattleView does not emit raw custom boss emoji/avatar markup');
assert(!battleHtml.includes(cleansedAvatarCanary), 'BattleView does not emit raw cleansedAvatar markup');
assert(!battleHtml.includes('data-canary="img-attr'), 'BattleView rejects attribute-breaking cleansedImage URLs');
assert(!battleHtml.includes('data-canary="boss-id'), 'BattleView escapes custom boss id attribute values');
assert(!battleHtml.includes('onerror='), 'BattleView emits no inline onerror handlers');
assert(battleHtml.includes(escapeHtml(nameCanary)), 'BattleView emits escaped custom boss name');
assert(battleHtml.includes(escapeHtml(avatarCanary)), 'BattleView emits escaped custom boss avatar');
assert(battleHtml.includes(escapeHtml(cleansedAvatarCanary)), 'BattleView falls back to escaped cleansedAvatar when cleansedImage is rejected');

// Verify javascript: scheme is also rejected for cleansedImage
store.state.parentCustomBosses[0].cleansedImage = 'javascript:alert(1)';
const jsImgHtml = renderBattleView();
assert(!jsImgHtml.includes('javascript:alert(1)'), 'BattleView rejects javascript: cleansedImage URLs');
assert(!jsImgHtml.includes('id="victory-cleansed-boss-img"'), 'BattleView omits victory <img> when cleansedImage is unsafe');

// Verify valid cleansedImage renders an <img> and DOM error listener swaps to textContent fallback
store.state.parentCustomBosses[0].cleansedImage = 'https://example.invalid/cleansed.png';
const validImgHtml = renderBattleView();
assert(validImgHtml.includes('id="victory-cleansed-boss-img"'), 'BattleView renders victory <img> for valid https:// cleansedImage');
assert(validImgHtml.includes('src="https://example.invalid/cleansed.png"'), 'BattleView preserves valid https:// cleansedImage src');
document.body.innerHTML = validImgHtml;
attachBattleListeners();
const victoryImg = document.getElementById('victory-cleansed-boss-img');
const defeatImg = document.getElementById('defeat-boss-img');
assert(Boolean(victoryImg && defeatImg), 'Victory and defeat modal images mount in DOM');
victoryImg.dispatchEvent({ type: 'error' });
defeatImg.dispatchEvent({ type: 'error' });
const fallbackSpans = document.body.children.filter(el => el.tagName === 'SPAN' && el.className === 'text-5xl');
assert(fallbackSpans.length === 2, 'Error listeners replace failed victory and defeat images with fallback <span> elements');
assert(
  fallbackSpans.every(span => !span.innerHTML),
  'Fallback avatar spans are populated via textContent rather than innerHTML'
);

// Restore store state
store.state.parentCustomBosses = originalCustomBosses;
store.state.selectedBossId = originalSelectedBossId;
store.state.hasExplicitBossSelection = originalExplicitBossSelection;
col.isVictoryModalOpen = originalVictoryOpen;
col.isDefeatModalOpen = originalDefeatOpen;
col.victoryReward = originalVictoryReward;
col.defeatInfo = originalDefeatInfo;

console.log('\n--- 8. GiftCrateModal escapes cloud-synced fields and removes inline onclick handlers ---');
const CRATE_ID_MARKER = 'c1" data-canary="crate-id-breakout';
const COMFORT_MARKER = '<span data-canary="comfort-tag">x</span>';
const REFILL_MARKER = '<span data-canary="refill-tag">y</span>';
const CATEGORY_MARKER = 'gear" data-canary="cat-attr"><span data-canary="cat-tag">g</span>';

store.state.activeView = 'dashboard';
store.state.pendingGiftCrates = [{
  id: CRATE_ID_MARKER,
  targetChildProfile: 'all',
  unboxed: false,
  openedByHeroIds: [],
  category: CATEGORY_MARKER,
  item: {
    name: 'Gift Item',
    category: CATEGORY_MARKER,
    comfortBuffLabel: COMFORT_MARKER,
    statRefillTarget: REFILL_MARKER,
    petVoiceLine: 'Yay!'
  }
}];
store.state.activeUnboxingCrateId = CRATE_ID_MARKER;

const widgetHtml = renderGiftCrateWidget();
assert(widgetHtml.length > 0, 'renderGiftCrateWidget renders banner for pending crate');
assert(!widgetHtml.includes(CRATE_ID_MARKER), 'renderGiftCrateWidget escapes activeCrate.id attribute breakout');
assert(!widgetHtml.includes('onclick='), 'renderGiftCrateWidget emits no inline onclick handlers');
assert(widgetHtml.includes('data-gift-crate-action="open"'), 'renderGiftCrateWidget uses data-gift-crate-action="open"');

const unopenedModalHtml = renderGiftCrateModal();
assert(unopenedModalHtml.length > 0, 'renderGiftCrateModal renders unopened crate modal');
assert(!unopenedModalHtml.includes(CRATE_ID_MARKER), 'unopened GiftCrateModal escapes crate.id attribute breakout');
assert(!unopenedModalHtml.includes(CATEGORY_MARKER), 'unopened GiftCrateModal normalizes/escapes category');
assert(!unopenedModalHtml.includes('onclick='), 'unopened GiftCrateModal emits no inline onclick handlers');
assert(unopenedModalHtml.includes('data-gift-crate-action="unbox"'), 'unopened GiftCrateModal uses data-gift-crate-action="unbox"');

// Opened state
store.state.pendingGiftCrates[0].unboxed = true;
store.state.pendingGiftCrates[0].openedByHeroIds = [store.state.selectedHero.id];
const openedModalHtml = renderGiftCrateModal();
assert(openedModalHtml.length > 0, 'renderGiftCrateModal renders opened crate modal');
assert(!openedModalHtml.includes(CRATE_ID_MARKER), 'opened GiftCrateModal escapes crate.id in data-crate-id');
assert(!openedModalHtml.includes(COMFORT_MARKER), 'opened GiftCrateModal escapes item.comfortBuffLabel');
assert(!openedModalHtml.includes(REFILL_MARKER), 'opened GiftCrateModal escapes item.statRefillTarget');
assert(!openedModalHtml.includes(REFILL_MARKER.toUpperCase()), 'opened GiftCrateModal escapes uppercased item.statRefillTarget');
assert(!openedModalHtml.includes(CATEGORY_MARKER), 'opened GiftCrateModal does not emit raw category marker');
assert(!openedModalHtml.includes('onclick='), 'opened GiftCrateModal emits no inline onclick handlers');
assert(openedModalHtml.includes('data-crate-category="gear"'), 'opened GiftCrateModal falls back unknown category to gear');
assert(openedModalHtml.includes('Use My New Pet Gear!'), 'opened GiftCrateModal renders safe normalized category label');
assert(openedModalHtml.includes(escapeHtml(COMFORT_MARKER)), 'opened GiftCrateModal includes escaped comfortBuffLabel');
assert(openedModalHtml.includes(escapeHtml(REFILL_MARKER.toUpperCase())), 'opened GiftCrateModal includes escaped uppercased statRefillTarget');

// Malformed non-string values for statRefillTarget and category must not throw TypeError
store.state.pendingGiftCrates = [{
  id: 'crate_malformed',
  targetChildProfile: 'all',
  unboxed: true,
  openedByHeroIds: [store.state.selectedHero.id],
  category: { bad: true },
  item: {
    name: 'Malformed Item',
    category: 42,
    statRefillTarget: 12345,
    petVoiceLine: 'Hello!'
  }
}];
store.state.activeUnboxingCrateId = 'crate_malformed';
let malformedHtml = '';
let malformedThrew = false;
try {
  malformedHtml = renderGiftCrateModal();
} catch (err) {
  malformedThrew = true;
}
assert(!malformedThrew, 'renderGiftCrateModal handles non-string category and statRefillTarget without throwing');
assert(malformedHtml.includes('data-crate-category="gear"'), 'non-string category falls back safely to gear');

// Delegated click listeners work for open, unbox, replay-voice, claim, and close
store.state.pendingGiftCrates = [{
  id: 'crate_click_test',
  targetChildProfile: 'all',
  unboxed: false,
  openedByHeroIds: [],
  category: 'furniture',
  item: {
    name: 'Magic Lamp',
    category: 'furniture',
    petVoiceLine: 'Woohoo!'
  }
}];
store.state.activeUnboxingCrateId = null;
document.body.innerHTML = renderGiftCrateWidget();
attachGiftCrateListeners();
document.querySelector('[data-gift-crate-action="open"]').click();
assert(store.state.activeUnboxingCrateId === 'crate_click_test', 'clicking widget banner opens gift crate modal');

document.body.innerHTML = renderGiftCrateModal();
attachGiftCrateListeners();
document.querySelector('[data-gift-crate-action="unbox"]').click();
assert(store.isGiftCrateOpenFor(store.state.pendingGiftCrates[0], store.state.selectedHero.id), 'clicking unbox opens the gift crate');

document.body.innerHTML = renderGiftCrateModal();
attachGiftCrateListeners();
let replayedText = null;
window.speakCompanionText = (text) => { replayedText = text; };
document.querySelector('[data-gift-crate-action="replay-voice"]').click();
assert(replayedText === 'Woohoo!', 'clicking replay-voice replays companion voice line');

let navigatedTo = null;
const originalNavigate = store.navigate;
store.navigate = (dest) => { navigatedTo = dest; };
document.querySelector('[data-gift-crate-action="claim"]').click();
assert(store.state.activeUnboxingCrateId === null, 'clicking claim closes gift crate modal');
assert(navigatedTo === 'hero_hq', 'clicking claim navigates furniture crate to hero_hq');
store.navigate = originalNavigate;

store.state.activeUnboxingCrateId = 'crate_click_test';
document.body.innerHTML = renderGiftCrateModal();
attachGiftCrateListeners();
document.querySelector('[data-gift-crate-action="close"]').click();
assert(store.state.activeUnboxingCrateId === null, 'clicking close button closes gift crate modal');

// Parent-made custom toys sync between devices: their fields are escaped wherever they are drawn.
{
  const { readFileSync } = await import('node:fs');
  const portal = readFileSync(new URL('../src/views/ParentPortalView.js', import.meta.url), 'utf8');
  const studio = readFileSync(new URL('../src/views/ParentStudioView.js', import.meta.url), 'utf8');
  assert(!/\$\{item\.statRefillTarget/.test(portal) && !/data-toy-id="\$\{item\.id\}"/.test(portal), 'Parent Portal custom toy card escapes its refill target and id');
  assert(!/\$\{item\.statRefillTarget/.test(studio) && !/data-toy-id="\$\{item\.id\}"/.test(studio), 'Parent Studio custom toy card escapes its refill target and id');
}

console.log('\n--- 9. PetSanctuaryView sanitizes custom pets, eggs, treats, gear, and roster images ---');
{
  const hero = store.state.selectedHero;
  const origCustomPets = store.state.customPets;
  const origParentCustomFood = store.state.parentCustomFood;
  const origParentCustomGear = store.state.parentCustomGear;
  const origActivePetId = hero.activePetId;
  const origUnlockedPetIds = Array.isArray(hero.unlockedPetIds) ? [...hero.unlockedPetIds] : [];
  const origEquippedMap = store.state.equippedPetGearMap;
  const origHeroEquippedMap = hero.equippedPetGearMap;
  const sanct = store.getPetSanctuaryState();
  const origUnhatchedEggs = sanct.unhatchedEggs;
  const origActiveDrawer = sanct.activeDrawer;
  const origMasksCatalog = [...PET_GEAR_CATALOG.masks];

  const canaryActivePetId = 'custom_pet_active_1';
  const canaryRosterPetId = 'pet_canary" data-pet-id-canary="1';
  const canaryAvatarAttr = 'https://example.invalid/p.png" data-avatar-canary="1';
  const canaryPerk = '<span data-perk-canary="1">Canary Perk</span>';
  const canaryEggId = 'egg1" data-egg-canary="1';
  const canaryTreatId = 'f1" data-treat-canary="1';
  const canaryTreatName = '<span data-name-canary="1">Apple</span>';
  const canaryTreatEmoji = '<b data-emoji-canary="1">🍎</b>';
  const canaryGearId = 'g1" data-gear-canary="1';
  const canaryGearIcon = '<i data-gear-icon-canary="1">star</i>';
  const canaryGearLevel = '<u data-gear-level-canary="1">Lv.1</u>';
  const canaryGearStat = '<em data-gear-stat-canary="1">+5 XP</em>';
  const canaryWorkoutName = '<span data-workout-canary="1">Roar Stomp</span>';

  const activeCustomPet = {
    id: canaryActivePetId,
    name: 'Canary Dino',
    key: "bad' onclick='alert(1)",
    archetype: 'dino',
    avatar: canaryAvatarAttr,
    perk: canaryPerk,
    workoutName: canaryWorkoutName,
    isCustom: true,
    targetChildProfile: 'all'
  };
  const rosterCustomPet = {
    id: canaryRosterPetId,
    name: 'Roster Canary',
    key: "bad' onerror='alert(1)",
    archetype: 'dino',
    avatar: 'javascript:alert(1)',
    perk: canaryPerk,
    workoutName: canaryWorkoutName,
    isCustom: true,
    targetChildProfile: 'all'
  };
  const customGearItem = {
    id: canaryGearId,
    socket: 'masks',
    name: 'Canary Mask',
    desc: 'Safe desc',
    icon: canaryGearIcon,
    level: 1,
    levelLabel: canaryGearLevel,
    statBonusLabel: canaryGearStat,
    isCustom: true
  };

  store.state.customPets = [activeCustomPet, rosterCustomPet];
  hero.activePetId = canaryActivePetId;
  hero.unlockedPetIds = [...origUnlockedPetIds, canaryActivePetId, canaryRosterPetId];
  sanct.unhatchedEggs = [{ id: canaryEggId, targetChildProfile: 'all' }];
  store.state.parentCustomFood = [{
    id: canaryTreatId,
    name: canaryTreatName,
    emoji: canaryTreatEmoji,
    costCoins: 0,
    isParentCrafted: true
  }];
  store.state.parentCustomGear = [customGearItem];
  PET_GEAR_CATALOG.masks.unshift(customGearItem);
  store.state.equippedPetGearMap = { [canaryActivePetId]: { masks: canaryGearId } };
  hero.equippedPetGearMap = { [canaryActivePetId]: { masks: canaryGearId } };

  // 9a. Main view (header avatar, perk, unhatched egg)
  sanct.activeDrawer = null;
  const mainSanctHtml = renderPetSanctuaryView();
  assert(!mainSanctHtml.includes('data-avatar-canary="1"'), 'PetSanctuaryView rejects attribute-breaking activePet.avatar');
  assert(mainSanctHtml.includes('src="assets/pets/rex.webp"'), 'PetSanctuaryView falls back to sanitized rex.webp when avatar and key are unsafe');
  assert(!mainSanctHtml.includes(canaryPerk) && mainSanctHtml.includes(escapeHtml(canaryPerk)), 'PetSanctuaryView escapes activePet.perk');
  assert(!mainSanctHtml.includes('data-egg-canary="1"') && mainSanctHtml.includes(`data-egg-id="${escapeHtml(canaryEggId)}"`), 'PetSanctuaryView escapes egg.id');

  // Valid avatar URLs remain preserved
  for (const validUrl of [
    'https://example.com/pet.png',
    'data:image/png;base64,Zm9v',
    'blob:https://little-heroes-quest-8842.web.app/pet1',
    'assets/pets/rex.webp'
  ]) {
    activeCustomPet.avatar = validUrl;
    const validHtml = renderPetSanctuaryView();
    assert(validHtml.includes(`src="${escapeHtml(validUrl)}"`), `PetSanctuaryView preserves valid avatar URL: ${validUrl.slice(0, 28)}`);
  }
  activeCustomPet.avatar = 'javascript:alert(1)';
  const jsAvatarHtml = renderPetSanctuaryView();
  assert(!jsAvatarHtml.includes('javascript:alert(1)'), 'PetSanctuaryView blocks javascript: activePet.avatar');
  activeCustomPet.avatar = canaryAvatarAttr;

  // 9b. Feed drawer
  sanct.activeDrawer = 'feed';
  const feedHtml = renderPetSanctuaryView();
  assert(!feedHtml.includes('data-treat-canary="1"') && feedHtml.includes(`data-treat-id="${escapeHtml(canaryTreatId)}"`), 'Feed drawer escapes treat.id');
  assert(!feedHtml.includes(canaryTreatEmoji) && feedHtml.includes(escapeHtml(canaryTreatEmoji)), 'Feed drawer escapes treat.emoji');
  assert(!feedHtml.includes(canaryTreatName) && feedHtml.includes(escapeHtml(canaryTreatName)), 'Feed drawer escapes treat.name');

  // 9c. Wardrobe drawer (both spotlight pedestal & catalog list)
  sanct.activeDrawer = 'wardrobe';
  const wardrobeHtml = renderPetSanctuaryView();
  assert(!wardrobeHtml.includes('data-gear-canary="1"') && wardrobeHtml.includes(`data-gear-id="${escapeHtml(canaryGearId)}"`), 'Wardrobe drawer escapes item.id');
  assert(!wardrobeHtml.includes(canaryGearIcon) && wardrobeHtml.includes(escapeHtml(canaryGearIcon)), 'Wardrobe drawer escapes item.icon and itemData.icon');
  assert(!wardrobeHtml.includes(canaryGearLevel) && wardrobeHtml.includes(escapeHtml(canaryGearLevel)), 'Wardrobe drawer escapes item.levelLabel');
  assert(!wardrobeHtml.includes(canaryGearStat) && wardrobeHtml.includes(escapeHtml(canaryGearStat)), 'Wardrobe drawer escapes item.statBonusLabel and itemData.statBonusLabel');

  // Untrusted data-category values from DOM attributes fall back safely to 'masks'
  document.body.setMockHtml('<button class="wardrobe-category-tab" data-category="constructor"></button>');
  attachPetSanctuaryListeners();
  document.querySelector('.wardrobe-category-tab').click();
  const safeFallbackWardrobeHtml = renderPetSanctuaryView();
  assert(safeFallbackWardrobeHtml.includes('data-category="masks"'), 'Wardrobe drawer falls back to masks when data-category is untrusted');

  // 9d. Roster drawer (avatar URL, no inline onerror, workoutName, pet.id, DOM fallback listener)
  sanct.activeDrawer = 'roster';
  const rosterHtml = renderPetSanctuaryView();
  assert(!rosterHtml.includes('javascript:alert(1)'), 'Roster drawer blocks javascript: pet.avatar');
  assert(!rosterHtml.includes('data-avatar-canary="1"'), 'Roster drawer rejects attribute-breaking pet.avatar');
  assert(!rosterHtml.includes('onerror='), 'Roster drawer emits no inline onerror attribute');
  assert(!rosterHtml.includes(canaryWorkoutName) && rosterHtml.includes(escapeHtml(canaryWorkoutName)), 'Roster drawer escapes pet.workoutName');
  assert(!rosterHtml.includes('data-pet-id-canary="1"') && rosterHtml.includes(`data-pet-id="${escapeHtml(canaryRosterPetId)}"`), 'Roster drawer escapes pet.id');
  assert(rosterHtml.includes('data-fallback-key="rex"'), 'Roster drawer sanitizes pet.key for data-fallback-key');

  // Verify DOM error listener swaps roster image to fallback src once
  document.body.setMockHtml(rosterHtml);
  attachPetSanctuaryListeners();
  const rosterImgs = document.querySelectorAll('.roster-pet-img');
  assert(rosterImgs.length > 0, 'Roster drawer mounts .roster-pet-img elements');
  if (rosterImgs.length > 0) {
    const sampleImg = rosterImgs[rosterImgs.length - 1];
    sampleImg.dispatchEvent({ type: 'error' });
    assert(sampleImg.src === 'assets/pets/rex.png', 'Roster image error listener applies sanitized fallback src');
  }

  // 9e. Counters that arrive as strings from sync are coerced to numbers, and
  // values are escaped exactly once (no &amp;amp;), icon ligatures untouched.
  {
    const numCanary = '<img src=x data-num-canary="1">';
    const origPetXpMap = hero.petXpMap;
    const origNeeds = sanct.petNeedsMap?.[canaryActivePetId];
    const origTended = sanct.needsLastTendedAt?.[canaryActivePetId];
    const origStreak = hero.workoutStreakData;
    const origConsumables = hero.consumables;

    hero.petXpMap = { ...(origPetXpMap || {}), [canaryActivePetId]: numCanary };
    sanct.petNeedsMap = sanct.petNeedsMap || {};
    sanct.petNeedsMap[canaryActivePetId] = { hunger: numCanary, joy: numCanary, hygiene: numCanary, energy: 50 };
    if (sanct.needsLastTendedAt) delete sanct.needsLastTendedAt[canaryActivePetId];
    hero.workoutStreakData = { currentStreak: numCanary, lastDate: null, stamps: [] };
    activeCustomPet.baseBonusPercent = numCanary;
    activeCustomPet.name = 'Tom & Jerry';
    store.state.parentCustomFood.push({ id: 'f2', name: 'Pie', emoji: '🥧', costCoins: 5, usageType: 'multi_use', maxServings: numCanary, isParentCrafted: true });
    hero.consumables = { f2: 2 };

    const htmls = ['null', 'feed', 'bath', 'workout', 'roster'].map(d => {
      sanct.activeDrawer = d === 'null' ? null : d;
      if (d === 'bath' && sanct.needsLastTendedAt) delete sanct.needsLastTendedAt[canaryActivePetId];
      if (d === 'feed' && sanct.needsLastTendedAt) delete sanct.needsLastTendedAt[canaryActivePetId];
      return renderPetSanctuaryView();
    });
    assert(htmls.every(h => !h.includes('<img src=x data-num-canary')), 'Synced string XP, needs, streak, bonus percent and servings never reach the markup unescaped');
    assert(htmls[0].includes('Tom &amp; Jerry') && !htmls.some(h => h.includes('&amp;amp;')), 'PetSanctuaryView escapes the pet name exactly once');
    sanct.activeDrawer = 'wardrobe';
    customGearItem.icon = 'star';
    assert(/>\s*star\s*</.test(renderPetSanctuaryView()), 'Wardrobe keeps Material Symbols ligature names intact');

    hero.petXpMap = origPetXpMap;
    if (origNeeds === undefined) delete sanct.petNeedsMap[canaryActivePetId]; else sanct.petNeedsMap[canaryActivePetId] = origNeeds;
    if (origTended !== undefined) sanct.needsLastTendedAt[canaryActivePetId] = origTended;
    hero.workoutStreakData = origStreak;
    hero.consumables = origConsumables;
  }

  // Restore store & catalog state
  store.state.customPets = origCustomPets;
  store.state.parentCustomFood = origParentCustomFood;
  store.state.parentCustomGear = origParentCustomGear;
  hero.activePetId = origActivePetId;
  hero.unlockedPetIds = origUnlockedPetIds;
  store.state.equippedPetGearMap = origEquippedMap;
  hero.equippedPetGearMap = origHeroEquippedMap;
  sanct.unhatchedEggs = origUnhatchedEggs;
  sanct.activeDrawer = origActiveDrawer;
  PET_GEAR_CATALOG.masks.length = 0;
  PET_GEAR_CATALOG.masks.push(...origMasksCatalog);
}

console.log('\n--- 10. renderRewardImage validates and escapes custom item image URLs ---');
const canaryRewardItem = {
  id: 'custom_weapon_1',
  name: 'Canary Blade',
  category: 'weapons',
  image: 'https://example.invalid/x.png" data-xss-canary="reproduced'
};
const canaryImgHtml = renderRewardImage(canaryRewardItem);
assert(
  !/<img\b[^>]*\sdata-xss-canary="reproduced"/i.test(canaryImgHtml),
  'renderRewardImage blocks attribute breakout in item.image'
);
assert(
  canaryImgHtml.includes('src="/assets/rewards/laser_toothbrush.svg"'),
  'renderRewardImage falls back to category asset URL when item.image is rejected'
);

const canaryAssetUrlHtml = renderRewardImage({
  id: 'custom_unknown_item',
  name: 'Unsafe Asset',
  assetUrl: 'javascript:alert(1)'
});
assert(
  !canaryAssetUrlHtml.includes('javascript:alert(1)'),
  'renderRewardImage rejects javascript: scheme in item.assetUrl'
);
assert(
  canaryAssetUrlHtml.includes('src="/assets/rewards/reward_fallback.svg"'),
  'renderRewardImage falls back to reward_fallback.svg when custom assetUrl is rejected'
);

const rawSvgMarkupHtml = renderRewardImage({
  name: 'Raw SVG',
  image: 'data:image/svg+xml;utf8,<svg onload="alert(1)">'
});
assert(
  !rawSvgMarkupHtml.includes('onload="alert(1)"') && rawSvgMarkupHtml.includes('src="/assets/rewards/reward_fallback.svg"'),
  'renderRewardImage rejects raw SVG markup data URLs and falls back safely'
);

const validHttpsImgHtml = renderRewardImage({
  id: 'custom_valid_1',
  name: 'Valid Custom',
  image: 'https://example.invalid/valid.png?a=1&b=2'
});
assert(
  validHttpsImgHtml.includes('src="https://example.invalid/valid.png?a=1&amp;b=2"'),
  'renderRewardImage preserves valid https:// image URLs and HTML-escapes ampersands'
);

const validDataImgHtml = renderRewardImage({
  id: 'custom_valid_2',
  name: 'Data Image',
  assetUrl: 'data:image/png;base64,iVBORw0KGgo='
});
assert(
  validDataImgHtml.includes('src="data:image/png;base64,iVBORw0KGgo="'),
  'renderRewardImage preserves valid data:image/* URLs'
);

const validBlobImgHtml = renderRewardImage({
  id: 'custom_valid_3',
  name: 'Blob Image',
  image: 'blob:https://little-heroes-quest-8842.web.app/abcd-1234'
});
assert(
  validBlobImgHtml.includes('src="blob:https://little-heroes-quest-8842.web.app/abcd-1234"'),
  'renderRewardImage preserves valid blob: URLs'
);

const validBuiltinImgHtml = renderRewardImage({
  id: 'laser_toothbrush',
  name: 'Laser Toothbrush'
});
assert(
  validBuiltinImgHtml.includes('src="/assets/rewards/laser_toothbrush.svg"'),
  'renderRewardImage preserves built-in /assets/rewards/*.svg images'
);

console.log('\n--- 11. renderRewardModal validates image URLs and escapes icon names ---');
const originalRewardModal = store.state.rewardModal;
const originalActiveView = store.state.activeView;
store.state.activeView = 'dashboard';

const iconCanary = '<span data-xss-canary="icon-reproduced">x</span>';

// 11a. Unsafe image URL should be rejected and fall back to escaped icon branch
store.state.rewardModal = {
  title: 'Custom Reward',
  message: 'Unlocked!',
  image: 'https://example.invalid/x.png" data-xss-canary="reproduced',
  icon: iconCanary
};
const unsafeModalHtml = renderRewardModal();
assert(
  !/<img\b[^>]*\sdata-xss-canary="reproduced"/i.test(unsafeModalHtml) && !unsafeModalHtml.includes('<img'),
  'renderRewardModal rejects attribute-breaking reward.image and skips <img> branch'
);
assert(
  !unsafeModalHtml.includes(iconCanary) && unsafeModalHtml.includes(escapeHtml(iconCanary)),
  'renderRewardModal escapes reward.icon in the icon-only branch'
);

// 11b. javascript: assetUrl should be rejected
store.state.rewardModal = {
  title: 'JS Scheme Reward',
  message: 'Unlocked!',
  assetUrl: 'javascript:alert(1)',
  icon: 'star'
};
const jsModalHtml = renderRewardModal();
assert(
  !jsModalHtml.includes('javascript:alert(1)') && !jsModalHtml.includes('<img'),
  'renderRewardModal rejects javascript: reward.assetUrl'
);

// 11c. Valid image URL renders escaped src and escapes fallback reward.icon
store.state.rewardModal = {
  title: 'Valid Reward',
  message: 'Unlocked!',
  assetUrl: 'https://example.invalid/reward.png?x=1&y=2',
  icon: iconCanary
};
const validModalHtml = renderRewardModal();
assert(
  validModalHtml.includes('src="https://example.invalid/reward.png?x=1&amp;y=2"'),
  'renderRewardModal renders valid reward.assetUrl with escaped src'
);
assert(
  !validModalHtml.includes(iconCanary) && validModalHtml.includes(escapeHtml(iconCanary)),
  'renderRewardModal escapes reward.icon in the <img> fallback branch'
);

// 11d. Coin and XP amounts can come from synced task data, so they are escaped too
store.state.rewardModal = { title: 'Coins', message: 'Unlocked!', coins: iconCanary, xp: 5, icon: 'star' };
const coinsModalHtml = renderRewardModal();
assert(
  !coinsModalHtml.includes(iconCanary) && coinsModalHtml.includes(escapeHtml(iconCanary)),
  'renderRewardModal escapes reward.coins'
);

// 11e. Material Symbols ligature names are unchanged by escaping
store.state.rewardModal = { title: 'Icon', message: 'Unlocked!', icon: 'military_tech' };
assert(/>\s*military_tech\s*</.test(renderRewardModal()), 'renderRewardModal keeps Material Symbols ligature names intact');

store.state.rewardModal = originalRewardModal;
store.state.activeView = originalActiveView;

console.log('\n--- 12. ParentPortalView escapes cloud-synced household fields across tabs ---');
{
  const state = store.getState();
  const saved = {
    pendingApprovals: state.pendingApprovals,
    taskForest: state.taskForest,
    habitIslands: state.habitIslands,
    realLifeRewards: state.realLifeRewards,
    digitalGear: state.digitalGear,
    profileThemes: state.profileThemes,
    parentCustomWeapons: state.parentCustomWeapons,
    parentCustomGear: state.parentCustomGear,
    parentCustomFurniture: state.parentCustomFurniture,
    parentCustomToys: state.parentCustomToys,
    parentCustomBosses: state.parentCustomBosses,
    parentCustomFood: state.parentCustomFood,
    worldAdventureMap: state.worldAdventureMap,
    heroes: state.heroes,
    taskLedgerLogs: state.taskLedgerLogs,
    taskCompletionLogs: state.taskCompletionLogs
  };

  try {
    // 10a. Approvals tab
    state.pendingApprovals = [
      {
        id: 'req1" data-xss-canary="reqid',
        type: 'task',
        kidName: '<b data-xss-canary="kid">Leo</b>',
        date: '<b data-xss-canary="date">Today</b>',
        taskTitle: 'Clean Room',
        pendingPoints: '<b data-xss-canary="pts">15</b>',
        tokensAwarded: '<b data-xss-canary="tok">20</b>',
        xpAwarded: '<b data-xss-canary="xp">30</b>',
        sparksAwarded: '<b data-xss-canary="spk">5</b>',
        photoUrl: 'https://example.invalid/proof.jpg',
        aiConfidence: '<b data-xss-canary="conf">98</b>',
        aiFeedback: '<b data-xss-canary="feedback">Great job</b>'
      },
      {
        id: 'req2" data-xss-canary="reqid2',
        type: 'reward',
        kidName: 'Mia',
        title: 'Ice Cream',
        costPoints: '<b data-xss-canary="cost">50</b>',
        photoUrl: 'https://example.invalid/proof2.jpg',
        aiFeedback: null
      }
    ];
    setActiveAdminTab('approvals');
    const approvalsHtml = renderParentPortalView();
    assert(!approvalsHtml.includes('<b data-xss-canary="feedback">'), 'Approvals tab escapes req.aiFeedback');
    assert(!approvalsHtml.includes('<b data-xss-canary="conf">'), 'Approvals tab escapes req.aiConfidence');
    assert(!approvalsHtml.includes('<b data-xss-canary="date">'), 'Approvals tab escapes req.date');
    assert(!approvalsHtml.includes('<b data-xss-canary="pts">'), 'Approvals tab escapes pointsAmount');
    assert(!approvalsHtml.includes('<b data-xss-canary="tok">'), 'Approvals tab escapes tokensAmount');
    assert(!approvalsHtml.includes('<b data-xss-canary="xp">'), 'Approvals tab escapes xpAmount');
    assert(!approvalsHtml.includes('<b data-xss-canary="spk">'), 'Approvals tab escapes sparksAmount');
    assert(!approvalsHtml.includes('<b data-xss-canary="cost">'), 'Approvals tab escapes req.costPoints');
    assert(!approvalsHtml.includes('data-reject-id="req1" data-xss-canary="reqid"'), 'Approvals tab escapes req.id in data-reject-id');
    assert(!approvalsHtml.includes('data-approve-id="req1" data-xss-canary="reqid"'), 'Approvals tab escapes req.id in data-approve-id');
    assert(approvalsHtml.includes('&lt;b data-xss-canary=&quot;feedback&quot;&gt;Great job&lt;/b&gt;'), 'Approvals tab emits escaped aiFeedback text');
    assert(approvalsHtml.includes('Photo submitted for review.'), 'Approvals tab preserves default fallback when aiFeedback is null');

    // 10b. Tasks tab
    state.habitIslands = [];
    state.taskForest = [
      {
        id: 'task1" data-xss-canary="taskid',
        title: 'Tidy Desk',
        icon: '<b data-xss-canary="ticon">star</b>',
        zone: 'Task Forest" data-xss-canary="tzone',
        timeWindow: '<b data-xss-canary="twindow">Evening</b>',
        coins: 25,
        points: 10
      },
      {
        id: 'task2',
        title: 'Default Fallback Task',
        zone: 'Task Forest',
        icon: null,
        timeWindow: undefined,
        coins: 10,
        points: 5
      }
    ];
    setActiveAdminTab('tasks');
    const tasksHtml = renderParentPortalView();
    assert(!tasksHtml.includes('<b data-xss-canary="ticon">'), 'Tasks tab escapes t.icon');
    assert(!tasksHtml.includes('<b data-xss-canary="twindow">'), 'Tasks tab escapes t.timeWindow');
    assert(!tasksHtml.includes('data-delete-task-id="task1" data-xss-canary="taskid"'), 'Tasks tab escapes t.id in data-delete-task-id');
    assert(!tasksHtml.includes('data-task-id="task1" data-xss-canary="taskid"'), 'Tasks tab escapes t.id in data-task-id');
    assert(!tasksHtml.includes('data-delete-task-zone="Task Forest" data-xss-canary="tzone"'), 'Tasks tab escapes t.zone in data-delete-task-zone');
    assert(!tasksHtml.includes('data-task-zone="Task Forest" data-xss-canary="tzone"'), 'Tasks tab escapes t.zone in data-task-zone');
    assert(tasksHtml.includes('All Day') && tasksHtml.includes('star'), 'Tasks tab preserves default fallbacks for icon and timeWindow');

    // 10c. Rewards & Pricing tabs
    state.realLifeRewards = [
      {
        id: 'rew1" data-xss-canary="rewid',
        title: 'Movie Night',
        desc: 'Family pick',
        icon: 'movie',
        costPoints: '<b data-xss-canary="rcost">40</b>'
      }
    ];
    state.digitalGear = [
      {
        id: 'gear1" data-xss-canary="gearid',
        title: 'Star Cape',
        desc: 'Shiny',
        category: '<b data-xss-canary="gcat">Cape</b>',
        costCoins: 50,
        statBonusPercent: 15
      }
    ];
    state.profileThemes = [
      {
        id: 'theme1" data-xss-canary="themeid',
        name: '<b data-xss-canary="tname">Neon</b>',
        badgeIcon: '<b data-xss-canary="tbadge">bolt</b>',
        primaryColor: '#06b6d4; background:url(javascript:alert(1))',
        costCoins: 100
      }
    ];
    setActiveAdminTab('rewards');
    const rewardsHtml = renderParentPortalView();
    assert(!rewardsHtml.includes('<b data-xss-canary="rcost">'), 'Rewards tab escapes r.costPoints');
    assert(!rewardsHtml.includes('data-delete-reward-id="rew1" data-xss-canary="rewid"'), 'Rewards tab escapes r.id in data-delete-reward-id');

    setActiveAdminTab('pricing');
    const pricingHtml = renderParentPortalView();
    assert(!pricingHtml.includes('data-pricing-reallife-id="rew1" data-xss-canary="rewid"'), 'Pricing tab escapes r.id');
    assert(!pricingHtml.includes('<b data-xss-canary="gcat">'), 'Pricing tab escapes g.category');
    assert(!pricingHtml.includes('data-pricing-digital-id="gear1" data-xss-canary="gearid"'), 'Pricing tab escapes g.id');
    assert(!pricingHtml.includes('<b data-xss-canary="tname">') && !pricingHtml.includes('<b data-xss-canary="tbadge">'), 'Pricing tab escapes theme name and badgeIcon');
    assert(!pricingHtml.includes('background:url(javascript:alert(1))'), 'Pricing tab rejects non-hex theme primaryColor');

    // 10d. Studio tab custom items
    state.parentCustomWeapons = [
      {
        id: 'w1" data-xss-canary="wid',
        name: 'Laser Brush',
        costCoins: '<b data-xss-canary="wcost">100</b>',
        statBonusLabel: '<b data-xss-canary="wbonus">+50% Damage</b>'
      }
    ];
    state.parentCustomGear = [
      {
        id: 'cg1" data-xss-canary="cgid',
        name: 'Rocket Boots',
        icon: '<b data-xss-canary="cgicon">shield</b>',
        socket: '<b data-xss-canary="cgsocket">feet</b>',
        costCoins: 80,
        statBonusLabel: '<b data-xss-canary="cgbonus">+20% Speed</b>',
        primaryColor: '#ff0000" onmouseover="window.__xss_fired=true'
      },
      {
        id: 'cg2',
        name: 'Valid Color Cape',
        socket: 'back',
        costCoins: 90,
        statBonusPercent: 10,
        primaryColor: '#12ab34'
      }
    ];
    state.parentCustomFurniture = [
      {
        id: 'f1" data-xss-canary="fid',
        name: 'Cloud Couch',
        icon: '<b data-xss-canary="ficon">couch</b>',
        slot: '<b data-xss-canary="fslot">Lounge</b>',
        costCoins: 60,
        comfort: 25
      }
    ];
    state.parentCustomToys = [
      {
        id: 'ty1" data-xss-canary="tyid',
        name: 'Bouncy Ball',
        emoji: '<b data-xss-canary="tyemoji">ball</b>',
        toyType: '<b data-xss-canary="tytype">Ball</b>',
        costCoins: 40,
        statRefillAmount: 30,
        statRefillTarget: '<b data-xss-canary="tytarget">Joy</b>'
      }
    ];
    state.parentCustomBosses = [
      {
        id: 'b1" data-xss-canary="bid',
        name: 'Plaque King',
        emoji: '<b data-xss-canary="bemoji">boss</b>',
        domain: '<b data-xss-canary="bdomain">Sugar</b>',
        maxHp: 250,
        rewardCoins: 50
      }
    ];
    state.parentCustomFood = [
      {
        id: 'fd1" data-xss-canary="fdid',
        name: 'Berry Crisp',
        emoji: '<b data-xss-canary="fdemoji">apple</b>',
        costCoins: 20,
        quantityPerPurchase: 3,
        hungerFill: 35,
        energyFill: 20,
        joyBoost: 20
      }
    ];
    state.worldAdventureMap = {
      ...(state.worldAdventureMap || {}),
      parentHiddenChests: [
        {
          id: 'ch1" data-xss-canary="chid',
          title: 'Secret Chest',
          description: 'Hidden',
          requiredStreak: '<b data-xss-canary="chstreak">3</b>',
          rewardCoins: 50,
          rewardSparks: 10
        }
      ],
      customLandmarks: [
        {
          id: 'lm1" data-xss-canary="lmid',
          type: 'castle',
          name: 'Hero Fort',
          description: 'Tall tower',
          rewardCoins: 40,
          rewardSparks: 5
        }
      ]
    };
    setActiveAdminTab('studio');
    const studioHtml = renderParentPortalView();
    assert(!studioHtml.includes('<b data-xss-canary="wbonus">') && !studioHtml.includes('<b data-xss-canary="wcost">'), 'Studio escapes custom weapon statBonusLabel and costCoins');
    assert(!studioHtml.includes('data-weapon-id="w1" data-xss-canary="wid"'), 'Studio escapes custom weapon id');
    assert(!studioHtml.includes('onmouseover="window.__xss_fired=true'), 'Studio blocks CSS/attribute injection in gear primaryColor');
    assert(studioHtml.includes('style="background-color: #06b6d4;"') && studioHtml.includes('style="background-color: #12ab34;"'), 'Studio falls back invalid primaryColor to #06b6d4 and preserves valid hex');
    assert(!studioHtml.includes('<b data-xss-canary="cgsocket">') && !studioHtml.includes('<b data-xss-canary="cgbonus">') && !studioHtml.includes('<b data-xss-canary="cgicon">'), 'Studio escapes custom gear socket, icon, and statBonusLabel');
    assert(!studioHtml.includes('data-gear-id="cg1" data-xss-canary="cgid"'), 'Studio escapes custom gear id');
    assert(!studioHtml.includes('<b data-xss-canary="ficon">') && !studioHtml.includes('<b data-xss-canary="fslot">'), 'Studio escapes custom furniture icon and slot');
    assert(!studioHtml.includes('data-furniture-id="f1" data-xss-canary="fid"'), 'Studio escapes custom furniture id');
    assert(!studioHtml.includes('<b data-xss-canary="tyemoji">') && !studioHtml.includes('<b data-xss-canary="tytype">') && !studioHtml.includes('<b data-xss-canary="tytarget">'), 'Studio escapes custom toy emoji, toyType, and statRefillTarget');
    assert(!studioHtml.includes('data-toy-id="ty1" data-xss-canary="tyid"'), 'Studio escapes custom toy id');
    assert(!studioHtml.includes('<b data-xss-canary="bemoji">') && !studioHtml.includes('<b data-xss-canary="bdomain">'), 'Studio escapes custom boss emoji and domain');
    assert(!studioHtml.includes('data-boss-id="b1" data-xss-canary="bid"'), 'Studio escapes custom boss id');
    assert(!studioHtml.includes('<b data-xss-canary="fdemoji">') && !studioHtml.includes('data-food-id="fd1" data-xss-canary="fdid"'), 'Studio escapes custom food emoji and id');
    assert(!studioHtml.includes('<b data-xss-canary="chstreak">') && !studioHtml.includes('data-chest-id="ch1" data-xss-canary="chid"'), 'Studio escapes hidden chest fields and id');
    assert(!studioHtml.includes('data-landmark-id="lm1" data-xss-canary="lmid"'), 'Studio escapes custom landmark id');

    // 10e. Analytics tab (hero scope header/badge + transaction logs + completion logs)
    state.heroes = [
      {
        id: 'hero-analytics-1',
        name: '<b data-xss-canary="aname">Nova</b>',
        role: 'Explorer',
        avatar: 'https://example.invalid/avatar.png',
        points: '<b data-xss-canary="hpts">12</b>',
        coins: '<b data-xss-canary="hcoins">34</b>',
        streak: 5
      }
    ];
    state.taskLedgerLogs = [
      {
        time: '<b data-xss-canary="ltime">9:00 AM</b>',
        kid: '<b data-xss-canary="aname">Nova</b>',
        action: 'Brushed Teeth',
        payout: '<b data-xss-canary="lpayout">+10 Tokens</b>'
      }
    ];
    state.taskCompletionLogs = [
      {
        id: 'log1" data-xss-canary="logid',
        taskId: 'tid1" data-xss-canary="logtid',
        heroId: 'hero-analytics-1',
        dateString: '<b data-xss-canary="ldate">2026-12-12</b>',
        timeString: '<b data-xss-canary="ltime2">08:00</b>',
        heroName: '<b data-xss-canary="lhero">Nova</b>',
        taskTitle: '<b data-xss-canary="ltitle">Make Bed</b>',
        zone: '<b data-xss-canary="lzone">Task Forest</b>',
        coinsAwarded: '<b data-xss-canary="lcoins">15</b>',
        pointsAwarded: '<b data-xss-canary="lpts">10</b>',
        status: 'approved'
      },
      {
        id: 'log2',
        taskId: 'tid2',
        heroId: 'hero-analytics-1',
        heroName: null,
        taskTitle: 'Read Book',
        zone: 'Habit Islands',
        coinsAwarded: 10,
        pointsAwarded: 5,
        status: 'pending'
      }
    ];
    setSelectedAnalyticsKidIdForTest('hero-analytics-1');
    setActiveAdminTab('analytics');
    const analyticsHtml = renderParentPortalView();
    assert(!analyticsHtml.includes('<b data-xss-canary="aname">'), 'Progress Overview escapes hero name in cards');
    assert(!analyticsHtml.includes('<b data-xss-canary="hpts">') && !analyticsHtml.includes('<b data-xss-canary="hcoins">'), 'Progress Overview hero card escapes points and coins');

    setActiveAdminTab('ledger');
    const ledgerHtml = renderParentPortalView();
    assert(!ledgerHtml.includes('<b data-xss-canary="ltime">') && !ledgerHtml.includes('<b data-xss-canary="lpayout">'), 'Activity & Ledger transaction row escapes time and payout');
    assert(!ledgerHtml.includes('data-log-id="log1" data-xss-canary="logid"'), 'Activity & Ledger completion row escapes log.id');
    assert(!ledgerHtml.includes('data-log-task-id="tid1" data-xss-canary="logtid"'), 'Activity & Ledger completion row escapes log.taskId');
    assert(!ledgerHtml.includes('<b data-xss-canary="ldate">') && !ledgerHtml.includes('<b data-xss-canary="ltime2">'), 'Activity & Ledger completion row escapes timeDisplay');
    assert(!ledgerHtml.includes('<b data-xss-canary="lhero">'), 'Activity & Ledger completion row escapes log.heroName');
    assert(!ledgerHtml.includes('<b data-xss-canary="ltitle">') && !ledgerHtml.includes('<b data-xss-canary="lzone">'), 'Activity & Ledger completion row escapes log.taskTitle and log.zone');
    assert(!ledgerHtml.includes('<b data-xss-canary="lcoins">') && !ledgerHtml.includes('<b data-xss-canary="lpts">'), 'Activity & Ledger completion row escapes log.coinsAwarded and log.pointsAwarded');
    assert(ledgerHtml.includes('>Hero<'), 'Activity & Ledger completion row preserves default Hero fallback when log.heroName is null');

    setActiveAdminTab('reports');
    const reportsHtml = renderParentPortalView();
    assert(!reportsHtml.includes('<b data-xss-canary="aname">'), 'AI Coaching & Reports escapes hero name in AI chat header and scope badge');
    assert(reportsHtml.includes('Scope: &lt;b data-xss-canary=&quot;aname&quot;&gt;Nova&lt;/b&gt;'), 'AI Coaching & Reports scope badge renders escaped hero name');
  } finally {
    Object.assign(state, saved);
    setSelectedAnalyticsKidIdForTest('all');
    setActiveAdminTab('approvals');
  }
}

console.log('\n--- 13. ParentPortalView escapes synced hero ids/stats, sync code and device entries ---');
{
  const state = store.getState();
  const saved = { heroes: state.heroes, household: state.household, devices: state.devices };
  try {
    state.heroes = [
      {
        id: 'hk1" data-xss-canary="heroid',
        name: 'Nova',
        role: 'Explorer',
        avatar: 'https://example.invalid/avatar.png',
        level: '<b data-xss-canary="hlevel">3</b>',
        streak: '<b data-xss-canary="hstreak">4</b>',
        coins: '<b data-xss-canary="kcoins">34</b>',
        points: '<b data-xss-canary="kpts">12</b>',
        screenTimeMinutes: '<b data-xss-canary="banked">45</b>',
        bedtimeCurfew: '<b data-xss-canary="curfew">8pm</b>',
        screenTimeRate: '<b data-xss-canary="strate">2</b>'
      }
    ];
    state.household = {
      ...(state.household || {}),
      name: 'Fam',
      syncCode: '<b data-xss-canary="synccode">HERO-1</b>',
      linkedDevices: '<b data-xss-canary="linked">2</b>'
    };
    state.devices = {
      'dev1" data-xss-canary="devid': { name: 'Tablet', icon: '<b data-xss-canary="devicon">x</b>', lastSeen: new Date().toISOString() }
    };

    setActiveAdminTab('kids');
    const kidsHtml = renderParentPortalView();
    assert(!kidsHtml.includes('<b data-xss-canary="synccode">'), 'Parent Portal escapes household.syncCode');
    assert(kidsHtml.includes('&lt;b data-xss-canary=&quot;synccode&quot;&gt;HERO-1&lt;/b&gt;') && !kidsHtml.includes('&amp;lt;b data-xss-canary'), 'Parent Portal shows sync code escaped exactly once');
    assert(!kidsHtml.includes('<b data-xss-canary="hlevel">') && !kidsHtml.includes('<b data-xss-canary="hstreak">'), 'Kids tab escapes hero level and streak');
    assert(!kidsHtml.includes('<b data-xss-canary="kcoins">') && !kidsHtml.includes('<b data-xss-canary="kpts">'), 'Kids tab escapes hero coins and points');
    assert(!kidsHtml.includes('data-kid-id="hk1" data-xss-canary="heroid"') && !kidsHtml.includes('data-switch-hero-id="hk1" data-xss-canary="heroid"'), 'Kids tab escapes hero id in edit/delete/switch buttons');

    setActiveAdminTab('screentime');
    const stHtml = renderParentPortalView();
    assert(!stHtml.includes('data-screentime-kid="hk1" data-xss-canary="heroid"') && !stHtml.includes('data-screentime-bonus="hk1" data-xss-canary="heroid"') && !stHtml.includes('data-screentime-deduct="hk1" data-xss-canary="heroid"'), 'Screen Time tab escapes hero id in pills and bonus/deduct buttons');
    assert(!stHtml.includes('<b data-xss-canary="banked">') && !stHtml.includes('<b data-xss-canary="curfew">') && !stHtml.includes('<b data-xss-canary="strate">'), 'Screen Time tab escapes banked minutes, curfew and rate');

    setActiveAdminTab('reports');
    const reportsHtml = renderParentPortalView();
    assert(!reportsHtml.includes('data-report-kid="hk1" data-xss-canary="heroid"'), 'Reports tab escapes hero id in kid pills');
  } finally {
    Object.assign(state, saved);
    setActiveAdminTab('approvals');
  }
  const { readFileSync } = await import('node:fs');
  const portal = readFileSync(new URL('../src/views/ParentPortalView.js', import.meta.url), 'utf8');
  const studio = readFileSync(new URL('../src/views/ParentStudioView.js', import.meta.url), 'utf8');
  assert(!/<option value="\$\{h\.id\}"/.test(portal) && !/<option value="\$\{h\.id\}"/.test(studio), 'Studio target-hero select escapes hero id');
  // The household devices card is collapsed by default, so its synced fields are checked in the source.
  assert(!/\$\{state\.household\.linkedDevices/.test(portal), 'Household card escapes household.linkedDevices');
  assert(!/>\$\{devIcon\}</.test(portal), 'Household devices card escapes synced device icon');
  assert(!/(title|data-revoke-device|data-remove-device)="\$\{devId\}"/.test(portal) && !/ID: \$\{devId/.test(portal), 'Household devices card escapes synced device id in title, text and revoke/remove attributes');
  assert(!/value="\$\{editingKid\.(level|coins|points)/.test(portal), 'Edit Kid modal escapes level, coins and points input values');
  // Studio form values can be filled from AI generation output, so every one is escaped where it is drawn.
  {
    const studioStart = studio.indexOf('export function renderParentStudioContent');
    const studioEnd = studio.indexOf('export function attachParentStudioListeners', studioStart);
    const studioSrc = studio.slice(studioStart, studioEnd);
    const rawStudioValue = /\$\{studio(ItemPrice|StatPercent|FurnitureComfort|ToyAmount|FoodHungerFill|FoodEnergyFill|FoodJoyBoost|FoodQuantity|LandmarkCoins|LandmarkSparks|BountyStreakDays|BossHp|BossCoins)( \|\| \d+)?\}/;
    assert(studioStart > 0 && studioEnd > studioStart, 'Studio render section found in ParentStudioView source');
    assert(!rawStudioValue.test(studioSrc), 'Studio escapes AI-filled price, stat, comfort, toy, food, landmark, bounty and boss values');
    assert(!/\$\{studioToyStat\.toUpperCase\(\)\}/.test(studioSrc), 'Studio escapes the AI-filled toy stat label');
    assert(!/escapeHtml\(escapeHtml/.test(portal) && !/escapeHtml\(escapeHtml/.test(studio), 'ParentPortalView and ParentStudioView never escape a value twice');
  }
}

console.log('\n--- 14. ShopView escapes and validates cloud-synced realLifeRewards, custom gear, and profileThemes ---');
{
  const weaponIdCanary = 'w1" data-item-canary="1';
  const rewardIdCanary = 'r1" data-id-canary="1';
  const rewardImgCanary = 'https://example.invalid/x.png" data-src-canary="1';
  const rewardFallbackIconCanary = '<i data-fallback-icon-canary="1">gift</i>';
  const rewardIconCanary = '<b data-icon-canary="1">ok</b>';
  const socketCanary = '<b data-socket-canary="1">head</b>';
  const statLabelCanary = '<b data-bonus-canary="1">+5</b>';
  const statTypeCanary = '<b data-type-canary="1">power_up</b>';
  const themeIdCanary = 't1" data-theme-canary="1';
  const themeBgCanary = 'from-black" data-bg-canary="1';
  const themeBorderCanary = 'border-red" data-border-canary="1';
  const themeColorCanary = '#fff" data-color-canary="1';
  const themeBadgeCanary = '<b data-badge-canary="1">star</b>';

  store.hydrateFromCloud({
    heroes: [{ id: 'hero-verifier-1', name: 'Verifier Hero', coins: 500, points: 100, inventory: [], unlockedThemes: [] }],
    selectedHeroId: 'hero-verifier-1',
    realLifeRewards: [
      { id: rewardIdCanary, title: 'Canary Image Reward', costPoints: 1, image: rewardImgCanary, icon: rewardFallbackIconCanary },
      { id: 'r2', title: 'Canary Icon Reward', costPoints: 1, icon: rewardIconCanary },
      { id: 'r3', title: 'Valid Image Reward', costPoints: 1, image: 'https://example.invalid/valid.png' },
      { id: 'r4', title: 'JS Scheme Reward', costPoints: 1, image: 'javascript:alert(1)', icon: 'star' }
    ],
    parentCustomWeapons: [
      {
        id: weaponIdCanary,
        title: 'Canary Custom Wand',
        name: 'Canary Custom Wand',
        category: 'Weapons',
        deliveryMethod: 'hero_shop',
        targetChildProfile: 'all',
        costCoins: 10,
        targetPetSocket: socketCanary,
        statBonusLabel: statLabelCanary
      },
      {
        id: 'w2',
        title: 'Canary Stat Type Wand',
        name: 'Canary Stat Type Wand',
        category: 'Weapons',
        deliveryMethod: 'hero_shop',
        targetChildProfile: 'all',
        costCoins: 10,
        statBonusPercent: 15,
        statBonusType: statTypeCanary
      }
    ],
    profileThemes: [
      {
        id: themeIdCanary,
        name: 'Canary Theme',
        desc: 'Theme desc',
        costCoins: 10,
        bgGradient: themeBgCanary,
        cardBorder: themeBorderCanary,
        primaryColor: themeColorCanary,
        badgeIcon: themeBadgeCanary
      }
    ]
  });
  store.state.selectedHero = store.state.heroes.find((h) => h.id === 'hero-verifier-1') || store.state.heroes[0];

  resetShopViewState();
  const realLifeShopHtml = renderShopView();
  assert(!realLifeShopHtml.includes('src="https://example.invalid/x.png" data-src-canary="1"'), 'ShopView rejects attribute-breaking reward.image URLs');
  assert(!realLifeShopHtml.includes('data-src-canary="1"'), 'ShopView does not emit unescaped reward.image canary');
  assert(!realLifeShopHtml.includes(rewardFallbackIconCanary), 'ShopView escapes fallback reward.icon when reward.image is rejected');
  assert(realLifeShopHtml.includes(escapeHtml(rewardFallbackIconCanary)), 'ShopView falls back to escaped reward.icon span when reward.image is rejected');
  assert(!realLifeShopHtml.includes(rewardIconCanary), 'ShopView does not emit raw reward.icon HTML');
  assert(realLifeShopHtml.includes(escapeHtml(rewardIconCanary)), 'ShopView emits escaped reward.icon text');
  assert(!realLifeShopHtml.includes('data-redeem-id="r1" data-id-canary="1"'), 'ShopView escapes reward.id in data-redeem-id');
  assert(realLifeShopHtml.includes(`data-redeem-id="${escapeHtml(rewardIdCanary)}"`), 'ShopView emits escaped data-redeem-id attribute');
  assert(realLifeShopHtml.includes('src="https://example.invalid/valid.png"'), 'ShopView preserves valid https:// reward.image');
  assert(!realLifeShopHtml.includes('javascript:alert(1)'), 'ShopView rejects javascript: reward.image URLs');

  setShopMode('digital');
  setShopVisibleDigitalCount(200);
  const shopHtml = renderShopView();
  assert(!shopHtml.includes('data-gear-card-id="w1" data-item-canary="1"'), 'ShopView escapes item.id in data-gear-card-id');
  assert(!shopHtml.includes('data-inspect-id="w1" data-item-canary="1"'), 'ShopView escapes item.id in data-inspect-id');
  assert(!shopHtml.includes('data-buy-gear-id="w1" data-item-canary="1"'), 'ShopView escapes item.id in data-buy-gear-id');
  assert(shopHtml.includes(`data-gear-card-id="${escapeHtml(weaponIdCanary)}"`), 'ShopView emits escaped data-gear-card-id');
  assert(shopHtml.includes(`data-buy-gear-id="${escapeHtml(weaponIdCanary)}"`), 'ShopView emits escaped data-buy-gear-id');
  assert(!shopHtml.includes(socketCanary), 'ShopView escapes socketLabel');
  assert(!shopHtml.includes(statLabelCanary), 'ShopView escapes item.statBonusLabel');
  assert(!shopHtml.includes('<b data-type-canary="1">'), 'ShopView escapes item.statBonusType');

  assert(!shopHtml.includes('data-theme-canary="1"'), 'ShopView escapes theme.id in data-theme-id');
  assert(shopHtml.includes(`data-theme-id="${escapeHtml(themeIdCanary)}"`), 'ShopView emits escaped data-theme-id');
  assert(!shopHtml.includes('data-bg-canary="1"'), 'ShopView sanitizes theme.bgGradient');
  assert(!shopHtml.includes('data-border-canary="1"'), 'ShopView sanitizes theme.cardBorder');
  assert(!shopHtml.includes('data-color-canary="1"'), 'ShopView sanitizes theme.primaryColor');
  assert(!shopHtml.includes(themeBadgeCanary), 'ShopView escapes theme.badgeIcon');
  assert(shopHtml.includes(escapeHtml(themeBadgeCanary)), 'ShopView emits escaped theme.badgeIcon text');

  // Verify inspect modal escapes item.id and statBonusLabel as well
  const modalItemId = 'modal-item-1';
  store.state.digitalGear = [
    ...(store.state.digitalGear || []),
    {
      id: modalItemId,
      title: 'Modal Canary Weapon',
      name: 'Modal Canary Weapon',
      category: 'Weapons',
      costCoins: 10,
      statBonusLabel: statLabelCanary
    }
  ];
  document.body.innerHTML = renderShopView();
  attachShopListeners();
  const inspectBtn = Array.from(document.querySelectorAll('.gear-card-primary-btn'))
    .find((btn) => btn.getAttribute('data-gear-card-id') === modalItemId);
  if (inspectBtn) {
    inspectBtn.click();
  }
  const modalHtml = renderShopView();
  assert(modalHtml.includes('id="shop-inspect-modal-backdrop"'), 'ShopView opens inspect modal for item');
  assert(!modalHtml.includes(statLabelCanary), 'ShopView inspect modal does not emit raw statBonusLabel HTML');
  assert(modalHtml.includes(escapeHtml(statLabelCanary)), 'ShopView inspect modal emits escaped statBonusLabel');

  // Close modal so it does not leak state
  document.body.innerHTML = modalHtml;
  attachShopListeners();
  const closeBtn = document.getElementById('shop-close-inspect-btn');
  if (closeBtn) closeBtn.click();

  // 14b. Synced prices, balances and servings are coerced to numbers, the
  // price shown is the one store.buyDigitalGear() charges, and buy buttons
  // hand the store the item id.
  const numHero = store.state.selectedHero;
  const defaultPriceItem = { id: 'price-canary-1', title: 'Default Price Wand', name: 'Default Price Wand', category: 'Weapons', defaultPrice: 75, rarity: 7 };
  const junkPriceItem = {
    id: 'price-canary-2',
    title: 'Junk Price Snack',
    name: 'Junk Price Snack',
    category: 'Snacks',
    costCoins: '<b data-price-canary="1">9</b>',
    costSparks: '<b data-sparks-canary="1">1</b>',
    maxServings: '<b data-serv-canary="1">2</b>'
  };
  store.state.digitalGear = [defaultPriceItem, junkPriceItem, ...(store.state.digitalGear || [])];
  numHero.coins = 500;
  numHero.points = '<b data-points-canary="1">5</b>';
  numHero.inventory = [];
  numHero.consumables = [{ id: 'price-canary-2', servingsRemaining: '<b data-cons-canary="1">2</b>' }];
  let numHtml = '';
  try {
    numHtml = renderShopView();
  } catch (err) {
    console.error(err);
  }
  assert(numHtml.includes('data-gear-card-id="price-canary-1"'), 'ShopView renders an item whose synced rarity is not a string');
  assert(
    !numHtml.includes('data-price-canary') && !numHtml.includes('data-sparks-canary') && !numHtml.includes('data-serv-canary'),
    'ShopView coerces synced item prices, spark costs and servings to numbers'
  );
  assert(!numHtml.includes('data-points-canary') && !numHtml.includes('data-cons-canary'), 'ShopView coerces synced hero points and snack servings to numbers');
  assert(numHtml.includes('<span>75 Coins</span>'), 'ShopView shows the defaultPrice the store charges when an item has no costCoins');

  const origBuy = store.buyDigitalGear;
  const boughtIds = [];
  store.buyDigitalGear = (id) => {
    boughtIds.push(id);
    return origBuy.call(store, id);
  };
  const origMystery = store.openMysterySurprise;
  store.openMysterySurprise = () => {};
  document.body.innerHTML = numHtml;
  attachShopListeners();
  const buyButtons = Array.from(document.querySelectorAll('.buy-gear-btn'));
  const defaultPriceBtn = buyButtons.find((btn) => btn.getAttribute('data-buy-gear-id') === 'price-canary-1');
  const coinsBefore = Number(store.state.selectedHero.coins);
  if (defaultPriceBtn) {
    defaultPriceBtn.click();
    assert(boughtIds.length === 0, 'First tap arms Buy button without calling store.buyDigitalGear');
    defaultPriceBtn.click();
  }
  assert(boughtIds[0] === 'price-canary-1', 'Second tap on Buy button passes the item id to store.buyDigitalGear');
  assert(coinsBefore - Number(store.state.selectedHero.coins) === 75, 'The store charges the 75 Coins the Shop showed');
  store.buyDigitalGear = origBuy;
  store.openMysterySurprise = origMystery;
  resetShopViewState();
}

console.log('\n--- 15. BedtimeStoryView escapes synced fields, validates image URLs, blocks raw svgArt, and uses safe DOM error fallback ---');
{
  const origPets = store.state.pets;
  const origHero = store.state.selectedHero;
  const origLibrary = store.state.bedtimeStoryLibrary;
  const origSession = bedtimeStoryService.activeSession;
  const origStartStory = bedtimeStoryService.startStory;
  const origNotify = store.notify;
  store.notify = () => {};

  const petEmojiCanary = `<span data-pet-emoji-canary="1">'X'</span>`;
  const petNameCanary = '<b data-pet-name-canary="1">Rex</b>';
  store.state.selectedHero = { ...origHero, id: 'hero_bedtime_xss', name: 'Leo', activePetId: 'pet_xss_1' };
  store.state.pets = [{
    id: 'pet_xss_1',
    name: petNameCanary,
    avatar: 'https://example.invalid/pet.png',
    emoji: petEmojiCanary
  }];

  // 15a. Sanctuary hub: pet badge uses DOM error listener instead of inline onerror interpolation
  const sanctuaryHtml = renderBedtimeStoryView();
  assert(!sanctuaryHtml.includes(petEmojiCanary), 'BedtimeStoryView does not emit raw pet.emoji markup');
  assert(!sanctuaryHtml.includes(petNameCanary), 'BedtimeStoryView does not emit raw pet.name markup');
  assert(!sanctuaryHtml.includes('this.parentElement.innerHTML'), 'BedtimeStoryView pet badge does not use inline onerror innerHTML interpolation');
  assert(sanctuaryHtml.includes('data-pet-badge-img="true"'), 'BedtimeStoryView pet badge img opts into DOM error fallback');

  document.body.innerHTML = sanctuaryHtml;
  setupBedtimeStoryListeners();
  const petBadgeImg = document.querySelector('[data-pet-badge-img]');
  assert(Boolean(petBadgeImg), 'Pet badge <img> mounts in DOM');
  petBadgeImg.dispatchEvent({ type: 'error' });
  const petFallbackSpans = document.body.children.filter(el => el.tagName === 'SPAN' && el.className === 'text-xs sm:text-sm select-none');
  assert(petFallbackSpans.length === 1, 'Pet badge error listener creates fallback <span>');
  assert(!petFallbackSpans[0].innerHTML && petFallbackSpans[0].textContent.includes('data-pet-emoji-canary'), 'Pet badge error listener populates fallback emoji via textContent');

  // 15b. Unsafe pet avatar URL is rejected before rendering <img>
  store.state.pets[0].avatar = 'https://example.invalid/pet.png" data-pet-img-canary="1';
  const unsafePetHtml = renderBedtimeStoryView();
  assert(!unsafePetHtml.includes('data-pet-img-canary="1'), 'BedtimeStoryView rejects attribute-breaking pet avatar URLs');
  assert(!unsafePetHtml.includes('data-pet-badge-img="true"'), 'BedtimeStoryView omits pet badge <img> when avatar URL is invalid');

  // 15c. Bookshelf grid & saved story reader with canary payload
  const canaryId = 'story1" data-xss-canary="1';
  const canaryEmoji = '<span data-emoji-canary="1">X</span>';
  const canaryImg = 'https://example.invalid/a.png" data-img-canary="1';
  const canarySvg = '<div data-svg-canary="1"></div>';
  const canaryChoice = '<b data-choice-canary="1">choice</b>';
  const safeSvgDataUrl = `data:image/svg+xml;utf8,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg"></svg>')}`;

  store.state.bedtimeStoryLibrary = [
    {
      id: canaryId,
      title: 'Starlight Test',
      realmEmoji: canaryEmoji,
      realmName: 'Space',
      imageUrl: canaryImg,
      acts: [{ title: 'Chapter 1', text: 'A calm starlight journey.' }]
    },
    {
      id: 'story2',
      title: 'Quiet Night',
      realmId: 'space',
      acts: [{
        title: 'Chapter 1',
        text: 'Once upon a quiet night.',
        svgArt: canarySvg,
        childChoice: canaryChoice
      }]
    },
    {
      id: 'story3',
      title: 'Safe SVG Story',
      imageUrl: 'https://example.invalid/cover.png',
      acts: [{
        title: 'Chapter 1',
        text: 'Safe SVG data URL.',
        svgArt: safeSvgDataUrl
      }]
    }
  ];

  // Switch to Bookshelf mode
  document.body.innerHTML = renderBedtimeStoryView();
  setupBedtimeStoryListeners();
  document.getElementById('bedtime-tab-saved').click();
  const bookshelfHtml = renderBedtimeStoryView();
  assert(!bookshelfHtml.includes('data-xss-canary="1'), 'Bookshelf escapes story.id attribute values');
  assert(!bookshelfHtml.includes('data-img-canary="1'), 'Bookshelf rejects attribute-breaking cover imageUrl');
  assert(!bookshelfHtml.includes('https://example.invalid/a.png'), 'Bookshelf omits invalid cover image container');
  assert(!bookshelfHtml.includes(canaryEmoji), 'Bookshelf escapes story.realmEmoji');
  assert(bookshelfHtml.includes(escapeHtml(canaryId)), 'Bookshelf emits escaped story.id');
  assert(bookshelfHtml.includes(escapeHtml(canaryEmoji)), 'Bookshelf emits escaped story.realmEmoji');
  assert(bookshelfHtml.includes('src="https://example.invalid/cover.png"'), 'Bookshelf preserves valid https:// cover imageUrl');

  // Open story2 in Saved Story Reader
  document.body.innerHTML = bookshelfHtml;
  setupBedtimeStoryListeners();
  document.querySelector('[data-open-saved-story="story2"]').click();
  const savedReaderHtml = renderBedtimeStoryView();
  assert(!savedReaderHtml.includes(canarySvg), 'Saved story reader blocks raw act.svgArt HTML injection');
  assert(!savedReaderHtml.includes('data-svg-canary="1"'), 'Saved story reader emits zero injected svgArt attributes');
  assert(!savedReaderHtml.includes(canaryChoice), 'Saved story reader escapes act.childChoice');
  assert(savedReaderHtml.includes(escapeHtml(canaryChoice)), 'Saved story reader emits escaped act.childChoice');
  assert(!savedReaderHtml.includes('Starlight scene loading...') && savedReaderHtml.includes('class="interactive-stars"'),
    'Saved story reader redraws raw svgArt from the trusted local generator instead of injecting it');

  // Open story3 (safe data:image/svg+xml URL) in Saved Story Reader
  document.body.innerHTML = bookshelfHtml;
  setupBedtimeStoryListeners();
  document.querySelector('[data-open-saved-story="story3"]').click();
  const safeSvgReaderHtml = renderBedtimeStoryView();
  assert(safeSvgReaderHtml.includes(`<img src="${escapeHtml(safeSvgDataUrl)}"`), 'Saved story reader renders valid data:image/svg+xml svgArt as <img>');

  // 15d. Story stage escaping (realmEmoji, pet.name, sticker emoji/name, imageUrl, svgArt)
  document.body.innerHTML = renderBedtimeStoryView();
  setupBedtimeStoryListeners();
  document.getElementById('bedtime-tab-routine').click(); // back to routine tab
  const stickerEmojiCanary = '<i data-sticker-emoji="1">S</i>';
  const stickerNameCanary = '<u data-sticker-name="1">Star</u>';
  bedtimeStoryService.startStory = async () => {
    bedtimeStoryService.activeSession = {
      id: 'sess_xss',
      actNumber: 4,
      completed: true,
      narrationMode: 'rex',
      realmName: 'Cosmic Realm',
      realmEmoji: canaryEmoji,
      moralName: 'Kindness',
      constellationStickerEmoji: stickerEmojiCanary,
      constellationStickerName: stickerNameCanary,
      acts: [{
        title: 'Finale',
        text: 'Sweet dreams.',
        imageUrl: canaryImg,
        svgArt: canarySvg
      }]
    };
  };
  document.body.innerHTML = renderBedtimeStoryView();
  setupBedtimeStoryListeners();
  document.getElementById('start-custom-story-btn').click();
  await new Promise(resolve => setTimeout(resolve, 0));

  const stageHtml = renderBedtimeStoryView();
  assert(!stageHtml.includes(canaryEmoji), 'Story stage escapes session.realmEmoji');
  assert(!stageHtml.includes(petNameCanary), 'Story stage escapes pet.name in narration watermark');
  assert(!stageHtml.includes(stickerEmojiCanary), 'Story stage escapes session.constellationStickerEmoji');
  assert(!stageHtml.includes(stickerNameCanary), 'Story stage escapes session.constellationStickerName');
  assert(!stageHtml.includes('data-img-canary="1'), 'Story stage rejects attribute-breaking act imageUrl');
  assert(!stageHtml.includes('data-svg-canary="1"'), 'Story stage blocks raw currentAct.svgArt HTML injection');
  assert(stageHtml.includes(escapeHtml(canaryEmoji)), 'Story stage emits escaped session.realmEmoji');
  assert(stageHtml.includes(escapeHtml(petNameCanary)), 'Story stage emits escaped pet.name');
  assert(stageHtml.includes(escapeHtml(stickerEmojiCanary)), 'Story stage emits escaped constellationStickerEmoji');
  assert(stageHtml.includes(escapeHtml(stickerNameCanary)), 'Story stage emits escaped constellationStickerName');
  assert(stageHtml.includes('data-chime=') && !stageHtml.includes('Starlight scene loading...'),
    'Story stage redraws trusted fallback art (with tap-to-chime stars) when imageUrl is unsafe and svgArt is raw markup');
  assert(stageHtml.includes('Chapter 4 of 4'), 'Story stage shows the numeric chapter counter');

  // Synced chapter numbers that are not finite numbers fall back to chapter 1.
  for (const junk of ['abc', 'Infinity', '<b>2</b>']) {
    bedtimeStoryService.activeSession.actNumber = junk;
    const junkHtml = renderBedtimeStoryView();
    assert(junkHtml.includes('Chapter 1 of 4') && !junkHtml.includes('<b>2</b>') && !junkHtml.includes('Infinity'),
      `Story stage coerces actNumber ${JSON.stringify(junk)} to a finite chapter number`);
  }
  bedtimeStoryService.activeSession.actNumber = 4;

  // Story text is escaped exactly once (no &amp;amp;) and still wrapped in tappable word spans for highlighting.
  const origActText = bedtimeStoryService.activeSession.acts[0].text;
  bedtimeStoryService.activeSession.acts[0].text = 'Tom & Mia <b>sleep</b>';
  const wordsHtml = renderBedtimeStoryView();
  assert(wordsHtml.includes(' &amp; ') && !wordsHtml.includes('&amp;amp;') && !wordsHtml.includes('<b>sleep</b>'),
    'Story chapter text is escaped exactly once');
  assert(wordsHtml.includes('data-word="Tom"') && wordsHtml.includes('data-word="sleep"'),
    'Story chapter words stay wrapped in tappable spans for read-along highlighting');
  bedtimeStoryService.activeSession.acts[0].text = origActText;

  // Story stage accepts safe data:image/svg+xml in svgArt and valid https:// imageUrl
  bedtimeStoryService.activeSession.acts[0].svgArt = safeSvgDataUrl;
  const stageSafeSvgHtml = renderBedtimeStoryView();
  assert(stageSafeSvgHtml.includes(`<img src="${escapeHtml(safeSvgDataUrl)}"`), 'Story stage renders valid data:image/svg+xml svgArt as <img>');

  bedtimeStoryService.activeSession.acts[0].imageUrl = 'https://example.invalid/stage-art.png';
  const stageSafeImgHtml = renderBedtimeStoryView();
  assert(stageSafeImgHtml.includes('src="https://example.invalid/stage-art.png"'), 'Story stage renders valid https:// illustration URL');

  // Restore state
  bedtimeStoryService.activeSession = origSession;
  bedtimeStoryService.startStory = origStartStory;
  store.state.pets = origPets;
  store.state.selectedHero = origHero;
  store.state.bedtimeStoryLibrary = origLibrary;
  store.notify = origNotify;
}

console.log('\n--- 16. DashboardView escapes all cloud-synced expedition, curfew, habit, task, and AI quest fields ---');
const snapshotBeforeDashXss = {
  heroes: store.state.heroes,
  selectedHero: store.state.selectedHero,
  activeExpeditions: store.state.activeExpeditions,
  habitIslands: store.state.habitIslands,
  taskForest: store.state.taskForest,
  aiQuests: store.state.aiQuests,
  heroAiQuestsMap: store.state.heroAiQuestsMap,
  household: store.state.household ? { ...store.state.household } : store.state.household
};

const canaries = {
  expPet: '<span data-xss-canary="exp-pet">Rex</span>',
  expBiome: '<span data-xss-canary="exp-biome">Volcano</span>',
  lockMsg: '<span data-xss-canary="lock-msg">Bedtime</span>',
  habitId: 'h1" data-xss-canary="habit-id',
  habitArId: 'brush_h2" data-xss-canary="habit-ar-id',
  habitIcon: '<b data-xss-canary="habit-icon">star</b>',
  habitCoins: '<i data-xss-canary="habit-coins">15</i>',
  habitPoints: '<em data-xss-canary="habit-points">5</em>',
  taskId: 't1" data-xss-canary="task-id',
  taskArId: 't2" data-xss-canary="task-ar-id',
  taskIcon: '<b data-xss-canary="task-icon">bolt</b>',
  taskTw: '<u data-xss-canary="task-tw">Morning</u>',
  taskCoins: '<i data-xss-canary="task-coins">20</i>',
  taskPoints: '<em data-xss-canary="task-points">10</em>',
  questId: 'q1" data-xss-canary="quest-id',
  questIcon: '<b data-xss-canary="quest-icon">auto_awesome</b>',
  questTw: '<u data-xss-canary="quest-tw">Afternoon</u>',
  questCheer: '<s data-xss-canary="quest-cheer">Go!</s>',
  questCoins: '<i data-xss-canary="quest-coins">25</i>',
  questPoints: '<em data-xss-canary="quest-points">10</em>'
};

const canaryHero = {
  id: 'hero_canary_1',
  name: 'Sunny',
  title: 'Brave Adventurer',
  level: 2,
  xp: 10,
  xpNext: 100,
  streak: 3,
  coins: 50,
  points: 20,
  screenTimeMinutes: 30,
  isScreenTimePaused: true,
  screenTimeLockMessage: canaries.lockMsg,
  avatar: 'https://example.invalid/avatar.png',
  activeExpeditions: [
    { id: 'exp_canary_1', petName: canaries.expPet, biomeName: canaries.expBiome }
  ]
};

const canaryCloudState = {
  heroes: [canaryHero],
  selectedHero: canaryHero,
  household: { ...(store.state.household || {}), onboardingStage: 'completed' },
  activeExpeditions: [
    { id: 'exp_canary_1', petName: canaries.expPet, biomeName: canaries.expBiome }
  ],
  habitIslands: [
    {
      id: canaries.habitId,
      title: 'Drink Water',
      desc: 'Stay hydrated',
      icon: canaries.habitIcon,
      coins: canaries.habitCoins,
      points: canaries.habitPoints
    },
    {
      id: canaries.habitArId,
      title: 'Brush Teeth',
      desc: 'Minty fresh',
      icon: canaries.habitIcon,
      coins: canaries.habitCoins,
      points: canaries.habitPoints,
      isAR: true
    }
  ],
  taskForest: [
    {
      id: canaries.taskId,
      title: 'Make Bed',
      desc: 'Tidy sheets',
      icon: canaries.taskIcon,
      timeWindow: canaries.taskTw,
      coins: canaries.taskCoins,
      points: canaries.taskPoints
    },
    {
      id: canaries.taskArId,
      title: 'AR Brush',
      desc: 'Defeat sugar bugs',
      icon: canaries.taskIcon,
      timeWindow: canaries.taskTw,
      coins: canaries.taskCoins,
      points: canaries.taskPoints,
      isAR: true
    }
  ],
  aiQuests: [
    {
      id: canaries.questId,
      title: 'Kindness Spark',
      description: 'Help a family member',
      icon: canaries.questIcon,
      timeWindow: canaries.questTw,
      petCheer: canaries.questCheer,
      coinReward: canaries.questCoins,
      pointReward: canaries.questPoints
    }
  ],
  heroAiQuestsMap: {
    [canaryHero.id]: [
      {
        id: canaries.questId,
        title: 'Kindness Spark',
        description: 'Help a family member',
        icon: canaries.questIcon,
        timeWindow: canaries.questTw,
        petCheer: canaries.questCheer,
        coinReward: canaries.questCoins,
        pointReward: canaries.questPoints
      }
    ]
  }
};

const cloudPayload = JSON.parse(JSON.stringify(canaryCloudState));
store.hydrateFromCloud({ stateSnapshot: cloudPayload, ...JSON.parse(JSON.stringify(canaryCloudState)) });
store.state.selectedHero = store.state.heroes.find((h) => h.id === canaryHero.id) || canaryHero;
store.state.household = { ...(store.state.household || {}), onboardingStage: 'completed' };

const fullDashHtml = renderDashboardView();
const rawCanaryChecks = [
  ['expedition petName', canaries.expPet],
  ['expedition biomeName', canaries.expBiome],
  ['curfew screenTimeLockMessage', canaries.lockMsg],
  ['habit card id attribute breakout', `data-habit-card-id="${canaries.habitId}"`],
  ['habit check id attribute breakout', `data-habit-id="${canaries.habitId}"`],
  ['habit proof id attribute breakout', `data-habit-proof-id="${canaries.habitId}"`],
  ['habit AR id attribute breakout', `data-habit-ar-id="${canaries.habitArId}"`],
  ['habit icon', canaries.habitIcon],
  ['habit coins', canaries.habitCoins],
  ['habit points', canaries.habitPoints],
  ['task card id attribute breakout', `data-task-card-id="${canaries.taskId}"`],
  ['task check id attribute breakout', `data-task-id="${canaries.taskId}"`],
  ['task proof id attribute breakout', `data-task-proof-id="${canaries.taskId}"`],
  ['task AR id attribute breakout', `data-task-ar-id="${canaries.taskArId}"`],
  ['task icon', canaries.taskIcon],
  ['task timeWindow', canaries.taskTw],
  ['task coins', canaries.taskCoins],
  ['task points', canaries.taskPoints],
  ['AI quest card id attribute breakout', `data-ai-quest-card-id="${canaries.questId}"`],
  ['AI quest check id attribute breakout', `data-ai-quest-id="${canaries.questId}"`],
  ['AI quest icon', canaries.questIcon],
  ['AI quest timeWindow', canaries.questTw],
  ['AI quest petCheer', canaries.questCheer],
  ['AI quest coinReward', canaries.questCoins],
  ['AI quest pointReward', canaries.questPoints]
];

for (const [label, rawValue] of rawCanaryChecks) {
  assert(!fullDashHtml.includes(rawValue), `DashboardView does not emit raw unescaped ${label}`);
}

// Reward amounts are numbers: a non-numeric synced value is replaced by the
// default amount instead of being printed (escaped or not).
const numericCanaryKeys = new Set(['habitCoins', 'habitPoints', 'taskCoins', 'taskPoints', 'questCoins', 'questPoints']);
for (const [key, value] of Object.entries(canaries)) {
  if (numericCanaryKeys.has(key)) {
    assert(!fullDashHtml.includes(escapeHtml(value)), `DashboardView does not print non-numeric ${key} at all`);
    continue;
  }
  assert(fullDashHtml.includes(escapeHtml(value)), `DashboardView emits escaped form for ${key}`);
}
assert(fullDashHtml.includes('+0 Coins') && fullDashHtml.includes('+0 Points'), 'Non-numeric habit/task rewards show 0');
assert(fullDashHtml.includes('+25 Coins') && fullDashHtml.includes('+10 Points'), 'Non-numeric AI quest rewards show the 25/10 defaults');

// Verify starter dashboard mode also escapes habit/task ids, icons, coins, and points
store.state.household = { ...(store.state.household || {}), onboardingStage: 'first_quest' };
if (store.state.selectedHero) store.state.selectedHero.onboardingStage = 'first_quest';
store.state.habitIslands = canaryCloudState.habitIslands;
store.state.taskForest = canaryCloudState.taskForest;
const starterDashHtml = renderDashboardView();
assert(starterDashHtml.includes('data-purpose="starter-quests-section"'), 'Starter DashboardView rendered in first_quest onboarding stage');
assert(!starterDashHtml.includes(`data-habit-card-id="${canaries.habitId}"`), 'Starter DashboardView escapes habit card id');
assert(!starterDashHtml.includes(`data-habit-id="${canaries.habitId}"`), 'Starter DashboardView escapes habit button id');
assert(!starterDashHtml.includes(`data-habit-ar-id="${canaries.habitArId}"`), 'Starter DashboardView escapes habit AR button id');
assert(!starterDashHtml.includes(`data-task-card-id="${canaries.taskId}"`), 'Starter DashboardView escapes task card id');
assert(!starterDashHtml.includes(canaries.habitIcon), 'Starter DashboardView escapes habit icon');
assert(!starterDashHtml.includes(canaries.habitCoins), 'Starter DashboardView escapes habit coins');
assert(!starterDashHtml.includes(canaries.habitPoints), 'Starter DashboardView escapes habit points');
assert(starterDashHtml.includes(escapeHtml(canaries.habitId)), 'Starter DashboardView emits escaped habit id');
assert(starterDashHtml.includes(escapeHtml(canaries.habitArId)), 'Starter DashboardView emits escaped habit AR id');
assert(starterDashHtml.includes(escapeHtml(canaries.taskId)), 'Starter DashboardView emits escaped task id');
assert(starterDashHtml.includes('+15 Coins') && starterDashHtml.includes('+5 Points'), 'Starter DashboardView shows default rewards for non-numeric coins/points');
assert(!/\sonerror\s*=/i.test(starterDashHtml), 'Starter DashboardView has no inline onerror handler');

// Verify null/undefined fields retain safe fallback defaults
store.state.household = { ...(store.state.household || {}), onboardingStage: 'completed' };
store.state.selectedHero = { ...canaryHero, onboardingStage: 'completed', screenTimeLockMessage: undefined };
store.state.habitIslands = [{ id: 'h_fallback', title: 'Fallback Habit', desc: 'Desc', icon: null, coins: undefined, points: 0 }];
store.state.taskForest = [{ id: 't_fallback', title: 'Fallback Task', desc: 'Desc', icon: undefined, timeWindow: null, coins: 0, points: null }];
store.state.heroAiQuestsMap = {
  [canaryHero.id]: [{ id: 'q_fallback', title: 'Fallback Quest', description: 'Desc', icon: null, timeWindow: undefined, petCheer: null, coinReward: undefined, pointReward: null }]
};
const fallbackDashHtml = renderDashboardView();
assert(fallbackDashHtml.includes('Rex says: Great job today!'), 'Curfew lock message falls back cleanly when undefined');
assert(fallbackDashHtml.includes('+0 Coins') && fallbackDashHtml.includes('+0 Points'), 'Null/undefined habit & task coins/points fall back to 0');
assert(fallbackDashHtml.includes('Daily') && fallbackDashHtml.includes('Let&#39;s do it!'), 'Null/undefined AI quest timeWindow & petCheer fall back cleanly');
assert(fallbackDashHtml.includes('+25 Coins') && fallbackDashHtml.includes('+10 Points'), 'Null/undefined AI quest rewards fall back to 25 and 10');

console.log('\n--- 16b. DashboardView hero/pet images, hero numbers, and no double escaping ---');
{
  const origCustomPets = store.state.customPets;
  const origNeeds = store.getPetNeedsWithDecay;
  const levelCanary = '<b data-xss-canary="hero-level">9</b>';
  const streakCanary = '<b data-xss-canary="hero-streak">4</b>';
  const screenCanary = '<b data-xss-canary="hero-screen">30</b>';
  const petAvatarCanary = 'https://example.invalid/p.png" data-xss-canary="pet-avatar';
  store.state.customPets = [{
    id: 'custom_dash_pet_1',
    name: 'Pip & <Pals>',
    title: '<i data-xss-canary="pet-title">Buddy</i>',
    archetype: 'dino',
    avatar: petAvatarCanary,
    emoji: '<b data-xss-canary="pet-emoji">🐉</b>',
    isCustom: true,
    targetChildProfile: 'all'
  }];
  store.state.selectedHero = {
    ...canaryHero,
    name: 'Tom & Jerry',
    avatar: 'javascript:alert(1)',
    level: levelCanary,
    streak: streakCanary,
    screenTimeMinutes: screenCanary,
    hasChosenStarterPet: true,
    unlockedPetIds: ['custom_dash_pet_1'],
    activePetId: 'custom_dash_pet_1'
  };
  store.getPetNeedsWithDecay = () => ({ hunger: 10, hygiene: 90, joy: 90, energy: 90 });
  let html = '';
  try {
    html = renderDashboardView();
  } finally {
    store.getPetNeedsWithDecay = origNeeds;
  }
  assert(html.includes('Sanctuary Check-In'), 'Pet needs nudge rendered for the image checks');
  assert(!html.includes('javascript:'), 'Unsafe hero avatar URL is not rendered');
  assert(html.includes(`src="${KID_AVATARS[0].url}"`), 'Unsafe hero avatar falls back to the default avatar');
  assert(!html.includes('data-xss-canary="pet-avatar'), 'Pet avatar URL with a quote cannot break out of src');
  assert(!html.includes(escapeHtml(petAvatarCanary)), 'Unsafe pet avatar URL is dropped, not just escaped');
  assert(html.includes(escapeHtml('<b data-xss-canary="pet-emoji">🐉</b>')), 'Pet emoji fallback is escaped');
  assert(!html.includes('<i data-xss-canary="pet-title">'), 'Raw pet title XSS canary is not emitted');
  for (const c of [levelCanary, streakCanary, screenCanary]) {
    assert(!html.includes(c) && !html.includes(escapeHtml(c)), `Non-numeric hero value is not printed: ${c}`);
  }
  assert(html.includes('LV 1') && html.includes('🔥 0 Day Streak') && html.includes('<strong>0m</strong>'), 'Non-numeric hero level/streak/screen time fall back to numbers');
  assert(html.includes('Tom &amp; Jerry') && !html.includes('&amp;amp;'), 'Hero name is escaped exactly once');
  assert(html.includes('Pip &amp; &lt;Pals&gt;') && !html.includes('&amp;lt;'), 'Pet name is escaped exactly once');
  assert(!/\sonerror\s*=/i.test(html), 'DashboardView has no inline onerror handler');
  const { readFileSync } = await import('node:fs');
  const dashSrc = readFileSync(new URL('../src/views/DashboardView.js', import.meta.url), 'utf8');
  assert(!/onerror\s*=\s*"/i.test(dashSrc), 'DashboardView source has no inline onerror attribute');
  assert(!dashSrc.includes('data-fallback-src'), 'DashboardView does not read image fallback URLs from DOM attributes');

  // Verify hero avatar error listener falls back once to the bundled default avatar,
  // ignoring any tampered DOM attribute on the <img> element.
  const imgListeners = new Map();
  const imgAttrs = {
    src: 'https://example.invalid/broken.png',
    'data-fallback-src': 'https://attacker.invalid/hijacked.png'
  };
  let setSrcCalls = 0;
  const fakeHeroImg = {
    getAttribute: (k) => imgAttrs[k] ?? null,
    setAttribute: (k, v) => {
      if (k === 'src') setSrcCalls++;
      imgAttrs[k] = String(v);
    },
    addEventListener: (ev, fn) => { imgListeners.set(ev, fn); },
    removeEventListener: (ev, fn) => { if (imgListeners.get(ev) === fn) imgListeners.delete(ev); }
  };
  const origQuerySelectorAll = document.querySelectorAll;
  document.querySelectorAll = (sel) => (sel === '#dash-hero-avatar-img' ? [fakeHeroImg] : []);
  try {
    attachDashboardListeners();
    assert(typeof imgListeners.get('error') === 'function', 'DashboardView attaches error listener to #dash-hero-avatar-img');
    imgListeners.get('error')?.();
    assert(imgAttrs.src === KID_AVATARS[0].url, 'Hero avatar error handler falls back to bundled KID_AVATARS[0].url, ignoring DOM attributes');
    assert(!imgListeners.has('error'), 'Hero avatar error listener removes itself after firing once');
    assert(setSrcCalls === 1, 'Hero avatar fallback updates src exactly once');
  } finally {
    document.querySelectorAll = origQuerySelectorAll;
  }

  store.state.customPets = origCustomPets;
}

// Restore store state
store.state.heroes = snapshotBeforeDashXss.heroes;
store.state.selectedHero = snapshotBeforeDashXss.selectedHero;
store.state.activeExpeditions = snapshotBeforeDashXss.activeExpeditions;
store.state.habitIslands = snapshotBeforeDashXss.habitIslands;
store.state.taskForest = snapshotBeforeDashXss.taskForest;
store.state.aiQuests = snapshotBeforeDashXss.aiQuests;
store.state.heroAiQuestsMap = snapshotBeforeDashXss.heroAiQuestsMap;
store.state.household = snapshotBeforeDashXss.household;

console.log('\n--- 17. ParentAnalyticsCharts escapes cloud-synced hero IDs in data-analytics-kid ---');
{
  const savedHeroes = store.state.heroes;
  const savedSelectedHero = store.state.selectedHero;
  const savedHouseholdCode = store.state.householdCode;
  try {
    const canaryId = 'hero1" data-xss-canary="analytics-breakout';
    store.hydrateFromCloud({
      householdCode: 'HERO-TEST1234',
      heroes: [
        { id: canaryId, name: 'Test Hero', avatar: 'https://example.com/avatar.png' },
        { id: undefined, name: 'Missing ID Hero', avatar: 'https://example.com/avatar.png' },
        { id: null, name: 'Null ID Hero', avatar: 'https://example.com/avatar.png' }
      ]
    });
    const html = renderAnalyticsChartsSection('all', '7d');
    assert(
      !/data-analytics-kid="hero1"\s+data-xss-canary="analytics-breakout"/.test(html),
      'ParentAnalyticsCharts does not allow quote breakout in data-analytics-kid attribute'
    );
    assert(
      html.includes('data-analytics-kid="hero1&quot; data-xss-canary=&quot;analytics-breakout"'),
      'ParentAnalyticsCharts escapes quotes in data-analytics-kid attribute'
    );
    assert(
      !html.includes('data-analytics-kid="undefined"') && !html.includes('data-analytics-kid="null"'),
      'ParentAnalyticsCharts renders empty string instead of "undefined"/"null" for missing hero IDs'
    );
  } finally {
    store.state.heroes = savedHeroes;
    store.state.selectedHero = savedSelectedHero;
    store.state.householdCode = savedHouseholdCode;
  }
}

console.log('\n--- 18. ProfileView escapes and validates cloud-synced theme, pet, and hero fields ---');
{
  const snapProfile = {
    heroes: store.state.heroes,
    selectedHero: store.state.selectedHero,
    profileThemes: store.state.profileThemes,
    customPets: store.state.customPets,
    pets: store.state.pets
  };

  const markers = {
    themeName: '<span data-canary="theme-name">CNRY_TNAME</span>',
    themeDesc: '<span data-canary="theme-desc">CNRY_TDESC</span>',
    themeBgGradient: '" data-canary="theme-bg" x="',
    themePrimaryColor: 'red" data-canary="theme-color" x="',
    themeBannerPattern: '<span data-canary="theme-banner">CNRY_TBANNER</span>',
    themeId: 'theme_inert" data-canary="theme-id',
    petAvatar: 'https://example.invalid/pet.png" data-canary="pet-avatar',
    petElement: '<span data-canary="pet-element">CNRY_PELEM</span>',
    petHabitBonus: '<span data-canary="pet-bonus">CNRY_PBONUS</span>',
    heroId: 'hero_inert" data-canary="hero-id',
    streak: '<span data-canary="hero-streak">9</span>',
    level: '<span data-canary="hero-level">9</span>'
  };

  const equippedThemeId = 'theme_canary_equipped';
  const canaryPetId = 'custom_pet_profile_canary';
  const builtinTheme = PROFILE_THEMES[0];

  const cloudData = {
    heroes: [
      {
        id: markers.heroId,
        name: 'Profile Canary Hero',
        title: 'Brave Explorer',
        role: 'Scout',
        avatar: 'https://example.invalid/hero.png',
        level: markers.level,
        streak: markers.streak,
        coins: 120,
        points: 45,
        equippedProfileTheme: equippedThemeId,
        unlockedThemes: [equippedThemeId, markers.themeId, builtinTheme.id],
        activePetId: canaryPetId,
        unlockedPetIds: [canaryPetId]
      }
    ],
    selectedHeroId: markers.heroId,
    customPets: [
      {
        id: canaryPetId,
        name: 'Canary Drake',
        title: 'Spark Wing',
        archetype: 'dino',
        avatar: markers.petAvatar,
        element: markers.petElement,
        habitBonus: markers.petHabitBonus,
        isCustom: true,
        targetChildProfile: 'all'
      }
    ],
    profileThemes: [
      null,
      'invalid-entry',
      { name: 'Missing ID' },
      {
        id: builtinTheme.id,
        bgGradient: markers.themeBgGradient,
        primaryColor: markers.themePrimaryColor
      },
      {
        id: equippedThemeId,
        name: markers.themeName,
        desc: markers.themeDesc,
        bgGradient: markers.themeBgGradient,
        primaryColor: markers.themePrimaryColor,
        badgeIcon: 'shield',
        bannerPattern: markers.themeBannerPattern
      },
      {
        id: markers.themeId,
        name: markers.themeName,
        desc: markers.themeDesc,
        bgGradient: markers.themeBgGradient,
        primaryColor: markers.themePrimaryColor,
        badgeIcon: 'stars',
        bannerPattern: markers.themeBannerPattern
      }
    ]
  };

  store.hydrateFromCloud(cloudData);
  store.state.selectedHero = store.state.heroes.find((h) => h.id === markers.heroId) || store.state.heroes[0];

  // Verify hydrateFromCloud did not allow malformed styling fields to overwrite built-in catalog theme
  const hydratedBuiltin = store.state.profileThemes.find((t) => t.id === builtinTheme.id);
  assert(
    hydratedBuiltin?.bgGradient === builtinTheme.bgGradient && hydratedBuiltin?.primaryColor === builtinTheme.primaryColor,
    'hydrateFromCloud preserves built-in catalog bgGradient and primaryColor against malformed cloud overrides'
  );
  assert(
    store.state.profileThemes.every((t) => t && typeof t === 'object' && typeof t.id === 'string' && t.id.trim().length > 0),
    'hydrateFromCloud filters out null, primitive, and missing-id profileThemes entries'
  );

  const profileHtml = renderProfileView();

  // Assert no raw markers or unescaped attribute breakouts appear anywhere in ProfileView HTML
  assert(!profileHtml.includes(markers.themeName), 'ProfileView does not emit raw activeTheme.name / theme.name');
  assert(!profileHtml.includes(markers.themeDesc), 'ProfileView does not emit raw theme.desc');
  assert(!profileHtml.includes('data-canary="theme-bg"'), 'ProfileView rejects attribute breakout in bgGradient');
  assert(!profileHtml.includes('data-canary="theme-color"'), 'ProfileView rejects attribute breakout in primaryColor');
  assert(!profileHtml.includes(markers.themeBannerPattern), 'ProfileView does not emit raw bannerPattern');
  assert(!profileHtml.includes('data-canary="theme-id"'), 'ProfileView escapes theme.id in data-equip-theme-id');
  assert(!profileHtml.includes('data-canary="pet-avatar"'), 'ProfileView rejects attribute breakout in activePet.avatar');
  assert(!profileHtml.includes(markers.petElement), 'ProfileView does not emit raw activePet.element');
  assert(!profileHtml.includes(markers.petHabitBonus), 'ProfileView does not emit raw activePet.habitBonus');
  assert(!profileHtml.includes('data-canary="hero-id"'), 'ProfileView escapes h.id in data-hero-id');
  assert(!profileHtml.includes(markers.streak), 'ProfileView coerces non-numeric currentHero.streak');
  assert(!profileHtml.includes(markers.level), 'ProfileView coerces non-numeric h.level');

  // Assert escaped text & attributes and safe fallbacks are present
  assert(profileHtml.includes(escapeHtml(markers.themeName)), 'ProfileView renders escaped theme name');
  assert(profileHtml.includes(escapeHtml(markers.petElement)), 'ProfileView renders escaped activePet.element');
  assert(profileHtml.includes(escapeHtml(markers.petHabitBonus)), 'ProfileView renders escaped activePet.habitBonus');
  assert(profileHtml.includes(`data-hero-id="${escapeHtml(markers.heroId)}"`), 'ProfileView emits escaped data-hero-id');
  assert(profileHtml.includes(`data-equip-theme-id="${escapeHtml(markers.themeId)}"`), 'ProfileView emits escaped data-equip-theme-id');
  assert(profileHtml.includes('Start your streak!'), 'ProfileView falls back non-numeric streak to 0 ("Start your streak!")');
  assert(profileHtml.includes('· Lvl 1'), 'ProfileView falls back non-numeric hero level to 1');
  assert(profileHtml.includes(builtinTheme.bgGradient), 'ProfileView preserves legitimate bracketed Tailwind bgGradient');

  // Defense-in-depth: direct state mutation bypassing hydrateFromCloud is still sanitized by renderProfileView
  store.state.profileThemes.push({
    id: 'theme_direct_mutation',
    name: 'Direct Mutated Theme',
    desc: 'Direct desc',
    bgGradient: markers.themeBgGradient,
    primaryColor: markers.themePrimaryColor,
    badgeIcon: 'shield',
    bannerPattern: '🐉'
  });
  store.state.selectedHero.equippedProfileTheme = 'theme_direct_mutation';
  store.state.selectedHero.unlockedThemes = ['theme_direct_mutation', builtinTheme.id];
  const directHtml = renderProfileView();
  assert(!directHtml.includes('data-canary="theme-bg"'), 'ProfileView sanitizes bgGradient even on direct state mutation');
  assert(!directHtml.includes('data-canary="theme-color"'), 'ProfileView sanitizes primaryColor even on direct state mutation');
  assert(directHtml.includes(builtinTheme.bgGradient), 'ProfileView falls back invalid bgGradient to default theme gradient');

  // Verify valid hero switching and theme equipping still round-trip through attachProfileListeners
  const validHeroA = { ...store.state.selectedHero, id: 'hero_valid_a', equippedProfileTheme: builtinTheme.id, unlockedThemes: [builtinTheme.id, PROFILE_THEMES[1].id] };
  const validHeroB = { ...store.state.selectedHero, id: 'hero_valid_b', name: 'Hero B', equippedProfileTheme: builtinTheme.id, unlockedThemes: [builtinTheme.id] };
  store.state.heroes = [validHeroA, validHeroB];
  store.state.selectedHero = validHeroA;
  const validProfileHtml = renderProfileView();
  assert(validProfileHtml.includes('data-hero-id="hero_valid_b"'), 'Valid hero IDs render unchanged in data-hero-id');
  assert(validProfileHtml.includes(`data-equip-theme-id="${PROFILE_THEMES[1].id}"`), 'Valid theme IDs render unchanged in data-equip-theme-id');
  document.body.setMockHtml(validProfileHtml);
  let switchedTo = null;
  let equippedTheme = null;
  const origSwitchHero = store.switchHero;
  const origEquipTheme = store.equipProfileTheme;
  store.switchHero = (id) => { switchedTo = id; };
  store.equipProfileTheme = (id) => { equippedTheme = id; };
  try {
    attachProfileListeners();
    const heroBtn = Array.from(document.querySelectorAll('.select-hero-btn')).find((b) => b.getAttribute('data-hero-id') === 'hero_valid_b');
    const equipBtn = Array.from(document.querySelectorAll('.profile-equip-theme-btn')).find((b) => b.getAttribute('data-equip-theme-id') === PROFILE_THEMES[1].id);
    heroBtn?.click();
    equipBtn?.click();
    assert(switchedTo === 'hero_valid_b', 'attachProfileListeners switches hero using data-hero-id');
    assert(equippedTheme === PROFILE_THEMES[1].id, 'attachProfileListeners equips theme using data-equip-theme-id');
  } finally {
    store.switchHero = origSwitchHero;
    store.equipProfileTheme = origEquipTheme;
  }

  // Restore store state
  store.state.heroes = snapProfile.heroes;
  store.state.selectedHero = snapProfile.selectedHero;
  store.state.profileThemes = snapProfile.profileThemes;
  store.state.customPets = snapProfile.customPets;
  store.state.pets = snapProfile.pets;
}

console.log('\n(ParentPortalView.js:3775 and ShopView.js:491 were fixed the same way -- verified by direct');
console.log(' code inspection; not re-exercised here since both require simulating extra UI state/clicks.)');

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
