import './setup_mock_env.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import { safeImageUrl } from '../src/utils/safeImageUrl.js';
import { store } from '../src/state/store.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderProfileView } from '../src/views/ProfileView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderPetGearStudioViewer } from '../src/components/PetGearStudioViewer.js';
import { getAllGearForSocket, PET_GEAR_CATALOG } from '../src/data/petGearStudioData.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { renderBattleView, attachBattleListeners } from '../src/views/BattleView.js';
import { renderPetSanctuaryView, attachPetSanctuaryListeners } from '../src/views/PetSanctuaryView.js';
import { renderGiftCrateWidget, renderGiftCrateModal, attachGiftCrateListeners } from '../src/components/GiftCrateModal.js';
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

console.log('\n--- 4. Pet Gear Studio escapes cloud-synced companion names ---');
const originalGetPetWithProgress = store.getPetWithProgress;
store.getPetWithProgress = () => ({ name: XSS_PAYLOAD });
const gearHtml = renderPetGearStudioViewer();
assert(!gearHtml.includes('<img src=x onerror'), 'Pet Gear Studio does not emit a raw companion-name tag');
assert(gearHtml.includes('&lt;img'), 'Pet Gear Studio emits an escaped companion name');
store.getPetWithProgress = originalGetPetWithProgress;

const originalGetCustomGearDyes = store.getCustomGearDyes;
const originalGetEquippedPetStudioGear = store.getEquippedPetStudioGear;
store.getCustomGearDyes = () => ({ back: '#ffffff" onerror="window.__xss_fired = true' });
store.getEquippedPetStudioGear = () => ({ back: getAllGearForSocket('back')[0].id });
const unsafeDyeHtml = renderPetGearStudioViewer();
assert(!unsafeDyeHtml.includes('onerror="window.__xss_fired'), 'Cloud-synced dye values cannot inject HTML attributes');
assert(unsafeDyeHtml.includes('background-color: #475569;'), 'Invalid dye values fall back to a safe color');
store.getCustomGearDyes = originalGetCustomGearDyes;
store.getEquippedPetStudioGear = originalGetEquippedPetStudioGear;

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
assert(openedModalHtml.includes('Use My New 3D GEAR!'), 'opened GiftCrateModal renders safe normalized category label');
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
  const pen = readFileSync(new URL('../src/views/PetPenView.js', import.meta.url), 'utf8');
  assert(!/\$\{item\.statRefillTarget/.test(portal) && !/data-toy-id="\$\{item\.id\}"/.test(portal), 'Parent Portal custom toy card escapes its refill target and id');
  assert(!/\$\{\(toy\.statRefillTarget/.test(pen) && !/data-toy-id="\$\{toy\.id\}"/.test(pen) && !/\$\{toy\.emoji \|\|/.test(pen), 'Pet Pen custom toy button escapes its refill target, id and emoji');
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

console.log('\n(ParentPortalView.js:3775 and ShopView.js:491 were fixed the same way -- verified by direct');
console.log(' code inspection; not re-exercised here since both require simulating extra UI state/clicks.)');

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
