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
import { renderShopView, attachShopListeners } from '../src/views/ShopView.js';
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

console.log('\n--- 9. ShopView escapes and validates cloud-synced realLifeRewards, custom gear, and profileThemes ---');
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

  const shopHtml = renderShopView();
  assert(!shopHtml.includes('src="https://example.invalid/x.png" data-src-canary="1"'), 'ShopView rejects attribute-breaking reward.image URLs');
  assert(!shopHtml.includes('data-src-canary="1"'), 'ShopView does not emit unescaped reward.image canary');
  assert(!shopHtml.includes(rewardFallbackIconCanary), 'ShopView escapes fallback reward.icon when reward.image is rejected');
  assert(shopHtml.includes(escapeHtml(rewardFallbackIconCanary)), 'ShopView falls back to escaped reward.icon span when reward.image is rejected');
  assert(!shopHtml.includes(rewardIconCanary), 'ShopView does not emit raw reward.icon HTML');
  assert(shopHtml.includes(escapeHtml(rewardIconCanary)), 'ShopView emits escaped reward.icon text');
  assert(!shopHtml.includes('data-redeem-id="r1" data-id-canary="1"'), 'ShopView escapes reward.id in data-redeem-id');
  assert(shopHtml.includes(`data-redeem-id="${escapeHtml(rewardIdCanary)}"`), 'ShopView emits escaped data-redeem-id attribute');
  assert(shopHtml.includes('src="https://example.invalid/valid.png"'), 'ShopView preserves valid https:// reward.image');
  assert(!shopHtml.includes('javascript:alert(1)'), 'ShopView rejects javascript: reward.image URLs');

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
}

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
