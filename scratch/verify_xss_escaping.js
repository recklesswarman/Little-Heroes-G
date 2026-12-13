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

console.log('\n--- 9. DashboardView escapes all cloud-synced expedition, curfew, habit, task, and AI quest fields ---');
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
  avatar: 'https://example.invalid/avatar.png'
};

const canaryCloudState = {
  heroes: [canaryHero],
  selectedHero: canaryHero,
  household: { ...(store.state.household || {}), onboardingStage: 'completed' },
  activeExpeditions: [
    { petName: canaries.expPet, biomeName: canaries.expBiome }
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

for (const [key, value] of Object.entries(canaries)) {
  assert(fullDashHtml.includes(escapeHtml(value)), `DashboardView emits escaped form for ${key}`);
}

// Verify starter dashboard mode also escapes habit/task ids, icons, coins, and points
store.state.household = { ...(store.state.household || {}), onboardingStage: 'first_quest' };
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

// Verify null/undefined fields retain safe fallback defaults
store.state.household = { ...(store.state.household || {}), onboardingStage: 'completed' };
store.state.selectedHero = { ...canaryHero, screenTimeLockMessage: undefined };
store.state.habitIslands = [{ id: 'h_fallback', title: 'Fallback Habit', desc: 'Desc', icon: null, coins: undefined, points: 0 }];
store.state.taskForest = [{ id: 't_fallback', title: 'Fallback Task', desc: 'Desc', icon: undefined, timeWindow: null, coins: 0, points: null }];
store.state.heroAiQuestsMap = {
  [canaryHero.id]: [{ id: 'q_fallback', title: 'Fallback Quest', description: 'Desc', icon: null, timeWindow: undefined, petCheer: null, coinReward: undefined, pointReward: null }]
};
const fallbackDashHtml = renderDashboardView();
assert(fallbackDashHtml.includes('Rex says: Great job today!'), 'Curfew lock message falls back cleanly when undefined');
assert(fallbackDashHtml.includes('+0 Tokens') && fallbackDashHtml.includes('+0 Points'), 'Null/undefined habit & task coins/points fall back to 0');
assert(fallbackDashHtml.includes('Daily') && fallbackDashHtml.includes('Let&#39;s do it!'), 'Null/undefined AI quest timeWindow & petCheer fall back cleanly');
assert(fallbackDashHtml.includes('+25 Tokens') && fallbackDashHtml.includes('+10 Points'), 'Null/undefined AI quest rewards fall back to 25 and 10');

// Restore store state
store.state.heroes = snapshotBeforeDashXss.heroes;
store.state.selectedHero = snapshotBeforeDashXss.selectedHero;
store.state.activeExpeditions = snapshotBeforeDashXss.activeExpeditions;
store.state.habitIslands = snapshotBeforeDashXss.habitIslands;
store.state.taskForest = snapshotBeforeDashXss.taskForest;
store.state.aiQuests = snapshotBeforeDashXss.aiQuests;
store.state.heroAiQuestsMap = snapshotBeforeDashXss.heroAiQuestsMap;
store.state.household = snapshotBeforeDashXss.household;
console.log('\n(ParentPortalView.js:3775 and ShopView.js:491 were fixed the same way -- verified by direct');
console.log(' code inspection; not re-exercised here since both require simulating extra UI state/clicks.)');

console.log('\n=============================================');
console.log(`TEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('=============================================');
process.exit(failed > 0 ? 1 : 0);
