import './setup_mock_env.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';
import { safeImageUrl } from '../src/utils/safeImageUrl.js';
import { store } from '../src/state/store.js';
import { renderDashboardView } from '../src/views/DashboardView.js';
import { renderProfileView } from '../src/views/ProfileView.js';
import { renderTopHeader } from '../src/components/TopHeader.js';
import { renderPetGearStudioViewer } from '../src/components/PetGearStudioViewer.js';
import { getAllGearForSocket } from '../src/data/petGearStudioData.js';
import { renderLandingAuthModal, attachLandingAuthModalListeners } from '../src/components/LandingAuthModal.js';
import { renderBattleView, attachBattleListeners } from '../src/views/BattleView.js';
import { renderGiftCrateWidget, renderGiftCrateModal, attachGiftCrateListeners } from '../src/components/GiftCrateModal.js';
import { renderBedtimeStoryView, setupBedtimeStoryListeners } from '../src/views/BedtimeStoryView.js';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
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

console.log('\n--- 9. BedtimeStoryView escapes synced fields, validates image URLs, blocks raw svgArt, and uses safe DOM error fallback ---');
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

  // 9a. Sanctuary hub: pet badge uses DOM error listener instead of inline onerror interpolation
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

  // 9b. Unsafe pet avatar URL is rejected before rendering <img>
  store.state.pets[0].avatar = 'https://example.invalid/pet.png" data-pet-img-canary="1';
  const unsafePetHtml = renderBedtimeStoryView();
  assert(!unsafePetHtml.includes('data-pet-img-canary="1'), 'BedtimeStoryView rejects attribute-breaking pet avatar URLs');
  assert(!unsafePetHtml.includes('data-pet-badge-img="true"'), 'BedtimeStoryView omits pet badge <img> when avatar URL is invalid');

  // 9c. Bookshelf grid & saved story reader with canary payload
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
  document.getElementById('view-bookshelf-tab-btn').click();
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
  assert(savedReaderHtml.includes('Starlight scene loading...'), 'Saved story reader falls back to static placeholder for raw svgArt');

  // Open story3 (safe data:image/svg+xml URL) in Saved Story Reader
  document.body.innerHTML = bookshelfHtml;
  setupBedtimeStoryListeners();
  document.querySelector('[data-open-saved-story="story3"]').click();
  const safeSvgReaderHtml = renderBedtimeStoryView();
  assert(safeSvgReaderHtml.includes(`<img src="${escapeHtml(safeSvgDataUrl)}"`), 'Saved story reader renders valid data:image/svg+xml svgArt as <img>');

  // 9d. Story stage escaping (realmEmoji, pet.name, sticker emoji/name, imageUrl, svgArt)
  document.body.innerHTML = renderBedtimeStoryView();
  setupBedtimeStoryListeners();
  document.getElementById('view-bookshelf-tab-btn').click(); // back to sanctuary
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
  assert(stageHtml.includes('Starlight scene loading...'), 'Story stage falls back to static placeholder when imageUrl and svgArt are unsafe');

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

console.log('\n(ParentPortalView.js:3775 and ShopView.js:491 were fixed the same way -- verified by direct');
console.log(' code inspection; not re-exercised here since both require simulating extra UI state/clicks.)');

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
