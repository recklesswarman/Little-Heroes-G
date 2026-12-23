/**
 * scratch/verify_feedback_notice_channel.mjs
 *
 * Verifies the separated non-celebratory feedbackNotice channel vs RewardModal:
 * 1. Shop insufficient-balance refusal opens FeedbackNoticeModal (no WebGL canvas,
 *    no star icons, no confetti button, rewardModal stays null).
 * 2. Ledger refusal in parent_portal renders a non-blocking top banner immediately
 *    and leaves state.rewardModal null.
 * 3. Publishing a landmark/stash in parent_portal renders a confirmation banner
 *    and clears cleanly on exiting to dashboard (no stale modal).
 * 4. Zero-coin XP rewards (Group Treat Picnic Time! and New Battle Track Unlocked!)
 *    display only the earned XP pill with no "+50 Habit Coins" text.
 * 5. Escape key and backdrop tap dismiss FeedbackNoticeModal and clear state.feedbackNotice.
 * 6. XSS safety in FeedbackNoticeModal (title, message, pill, unsafe image URL).
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { renderFeedbackNoticeModal, attachFeedbackNoticeModalListeners, dismissFeedbackNoticeModal } from '../src/components/FeedbackNoticeModal.js';
import { renderRewardModal } from '../src/components/RewardModal.js';
import { LAZY_MODAL_KEYS } from '../src/components/modalRegistry.js';
import { attachLedgerBridge } from '../src/services/ledgerStoreBridge.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { walletService } from '../src/services/walletService.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';

console.log('🧪 Verifying separated feedbackNotice channel & RewardModal fixes...');

// 0. Lazy modal registry includes feedback_notice
assert.ok(LAZY_MODAL_KEYS.includes('feedback_notice'), 'feedback_notice must be registered in modalRegistry');
console.log('  ✅ feedback_notice registered as lazy modal');

// 1. Shop insufficient-balance refusal opens FeedbackNoticeModal with zero celebration chrome
store.state.activeView = 'shop';
store.state.rewardModal = null;
store.state.feedbackNotice = null;
store.state.selectedHero.coins = 30;
store.state.selectedHero.tokens = 30;

store.state.digitalGear = [
  ...(store.state.digitalGear || []),
  {
    id: 'starlight_shield_test',
    title: 'Starlight Shield',
    category: 'gear',
    costCoins: 75
  }
];
const shopRes = store.buyDigitalGear('starlight_shield_test');

assert.equal(shopRes.success, false, 'purchaseShopItem should refuse insufficient coins');
assert.equal(store.state.rewardModal, null, 'Shop refusal must NOT set state.rewardModal');
assert.ok(store.state.feedbackNotice, 'Shop refusal must set state.feedbackNotice');
assert.equal(store.state.feedbackNotice.tone, 'warning', 'Shop refusal tone should be warning');
assert.ok(
  store.state.feedbackNotice.pill.includes('You have 30') && store.state.feedbackNotice.pill.includes('Need 75'),
  'Shop refusal pill should show current and needed balance'
);

const kidNoticeHtml = renderFeedbackNoticeModal();
assert.ok(kidNoticeHtml.includes('id="feedback-notice-backdrop"'), 'Kid view must render FeedbackNoticeModal backdrop');
assert.ok(kidNoticeHtml.includes('role="dialog"') && kidNoticeHtml.includes('aria-modal="true"'), 'Kid notice must have ARIA dialog attributes');
assert.ok(kidNoticeHtml.includes('Not Enough Habit Coins!'), 'Kid notice must display title');
assert.ok(kidNoticeHtml.includes('You have 30 · Need 75 Habit Coins'), 'Kid notice must display balance pill');
assert.ok(kidNoticeHtml.includes('OK, Got It'), 'Kid notice must render OK, Got It button');
assert.ok(!kidNoticeHtml.includes('<canvas'), 'FeedbackNoticeModal must NOT render a WebGL canvas');
assert.ok(!kidNoticeHtml.includes('reward-celebration-canvas'), 'FeedbackNoticeModal must NOT include celebration canvas');
assert.ok(!kidNoticeHtml.includes('reward-modal-stars-btn'), 'FeedbackNoticeModal must NOT include confetti mini-game button');
assert.ok(!kidNoticeHtml.includes('reward-timer-countdown'), 'FeedbackNoticeModal must NOT include countdown timer');
assert.ok(!kidNoticeHtml.includes('>star<') && !kidNoticeHtml.includes('>auto_awesome<'), 'FeedbackNoticeModal must NOT include floating star icons');
console.log('  ✅ Shop insufficient-balance refusal renders calm FeedbackNoticeModal without celebration effects');

// 2. Backdrop tap & dismiss helper clear state.feedbackNotice
document.body.setMockHtml(kidNoticeHtml);
attachFeedbackNoticeModalListeners();
const backdrop = document.getElementById('feedback-notice-backdrop');
assert.ok(backdrop, 'feedback-notice-backdrop must exist in DOM');
backdrop.dispatchEvent({ type: 'click', target: backdrop });
assert.equal(store.state.feedbackNotice, null, 'Tapping backdrop must clear state.feedbackNotice');

// Dismiss via dismissFeedbackNoticeModal (Escape handler path)
store.showNotice({ title: 'Test Escape', message: 'Press Escape to close', tone: 'info' });
assert.ok(store.state.feedbackNotice, 'Notice should be open before Escape dismiss');
assert.equal(dismissFeedbackNoticeModal(), true, 'dismissFeedbackNoticeModal should return true when dismissing');
assert.equal(store.state.feedbackNotice, null, 'dismissFeedbackNoticeModal must clear state.feedbackNotice');
console.log('  ✅ Backdrop click and Escape dismiss handler clear state.feedbackNotice cleanly');

// 3. Ledger refusal in parent_portal shows non-blocking top banner immediately and leaves rewardModal null
attachLedgerBridge(store);
walletService.setLedgerMode('authoritative');
store.state.activeView = 'parent_portal';
store.state.rewardModal = null;
store.state.feedbackNotice = null;

ledgerClient.setCallableForTest(async () => {
  const err = new Error('Not enough tokens on server');
  err.code = 'functions/failed-precondition';
  throw err;
});
await assert.rejects(
  ledgerClient.run('spendTokens', { heroId: 'hero_1', amount: 999 }, { idemId: 'test_refusal_1' })
);

assert.equal(store.state.rewardModal, null, 'Ledger refusal in parent_portal must leave state.rewardModal null');
assert.ok(store.state.feedbackNotice, 'Ledger refusal must populate state.feedbackNotice');
assert.equal(store.state.feedbackNotice.tone, 'error', 'Ledger refusal should have error tone');

const parentBannerHtml = renderFeedbackNoticeModal();
assert.ok(parentBannerHtml.includes('id="feedback-notice-banner"'), 'parent_portal must render top status banner');
assert.ok(!parentBannerHtml.includes('role="dialog"'), 'parent_portal banner must be non-blocking (not role="dialog")');
assert.ok(!/\brole=/.test(parentBannerHtml), 'parent_portal banner must not mount an inline role (announced via persistent body live region)');
assert.ok(!/\baria-live=/.test(parentBannerHtml), 'parent_portal banner must not mount an inline aria-live attribute');
assert.ok(!/\bfixed\b/.test(parentBannerHtml), 'parent_portal banner must render in normal document flow (not position: fixed)');
assert.ok(parentBannerHtml.includes('Not enough tokens on server'), 'parent_portal banner must display server refusal message');
assert.ok(parentBannerHtml.includes('aria-label="Dismiss notice"'), 'parent_portal banner dismiss button must have accessible label');

// Dismiss parent banner via button click
document.body.setMockHtml(parentBannerHtml);
attachFeedbackNoticeModalListeners();
document.getElementById('feedback-notice-dismiss-btn').click();
assert.equal(store.state.feedbackNotice, null, 'Clicking parent banner dismiss button must clear state.feedbackNotice');

walletService._resetForTest();
ledgerClient._resetForTest();
console.log('  ✅ Ledger refusal in parent_portal renders non-blocking top banner immediately');

// 4. Publishing in parent_portal shows confirmation banner and never leaks into dashboard on exit
store.state.activeView = 'parent_portal';
store.state.rewardModal = null;
store.showNotice({
  title: '3D Landmark Placed on Island!',
  message: 'Created Crystal Spire in Whispering Meadows!',
  tone: 'success',
  icon: 'check_circle'
});
const publishBannerHtml = renderFeedbackNoticeModal();
assert.ok(publishBannerHtml.includes('id="feedback-notice-banner"'), 'Publish confirmation must render top banner in parent_portal');
assert.ok(publishBannerHtml.includes('3D Landmark Placed on Island!'), 'Publish banner must show landmark title');

// Also verify store.showReward inside parent_portal routes to feedbackNotice and never queues rewardModal
store.showReward('Parent Action', 'Saved successfully', 0, 0);
assert.equal(store.state.rewardModal, null, 'store.showReward in parent_portal must NOT queue state.rewardModal');
assert.ok(store.state.feedbackNotice, 'store.showReward in parent_portal should route to feedbackNotice');

// Exiting parent_portal to dashboard clears parent notice so no stale modal appears
store.navigate('dashboard');
assert.equal(store.state.activeView, 'dashboard');
assert.equal(store.state.feedbackNotice, null, 'Navigating out of parent_portal must clear state.feedbackNotice');
assert.equal(store.state.rewardModal, null, 'No stale rewardModal after exiting parent_portal');
assert.equal(renderFeedbackNoticeModal(), '', 'No stale feedback modal HTML on dashboard');
// Also verify parent_studio renders top banner and clears cleanly when exiting to dashboard
store.state.activeView = 'parent_studio';
store.state.rewardModal = null;
store.showNotice({
  title: 'Secret Stash Placed on 3D Map!',
  message: 'Hidden with a 3-day streak requirement!',
  tone: 'success',
  icon: 'check_circle'
});
const studioBannerHtml = renderFeedbackNoticeModal();
assert.ok(studioBannerHtml.includes('id="feedback-notice-banner"'), 'Publish confirmation must render top banner in parent_studio');
store.navigate('dashboard');
assert.equal(store.state.feedbackNotice, null, 'Navigating out of parent_studio to dashboard must clear state.feedbackNotice');
assert.equal(store.state.rewardModal, null, 'No stale rewardModal after exiting parent_studio');
console.log('  ✅ Parent Portal & Parent Studio publish banners clear cleanly when exiting to Dashboard');

// 5. Zero-coin XP rewards render ONLY the XP pill with NO "+50 Habit Coins"
store.state.activeView = 'dashboard';
store.state.selectedHero.coins = 100;
store.state.rewardModal = null;
store.feedAllPetsPicnic();
assert.ok(store.state.rewardModal, 'Group Treat Picnic Time! should open RewardModal');
assert.equal(store.state.rewardModal.coins, 0, 'Picnic reward has 0 coins');
assert.equal(store.state.rewardModal.xp, 25, 'Picnic reward has 25 XP');

const picnicHtml = renderRewardModal();
assert.ok(picnicHtml.includes('+25 XP'), 'Zero-coin XP RewardModal must render +25 XP badge');
assert.ok(!picnicHtml.includes('+50'), 'Zero-coin XP RewardModal must NOT render false +50 fallback');
assert.ok(!picnicHtml.includes('Habit Coins'), 'Zero-coin XP RewardModal must NOT render Habit Coins label');

// Also test New Battle Track Unlocked! (0 coins, 15 XP)
store.state.rewardModal = {
  title: 'New Battle Track Unlocked!',
  message: 'Laser Groove is now in your AR Battle jukebox!',
  coins: 0,
  xp: 15,
  image: null,
  icon: 'music_note'
};
const trackHtml = renderRewardModal();
assert.ok(trackHtml.includes('+15 XP'), 'Battle track RewardModal must render +15 XP badge');
assert.ok(!trackHtml.includes('+50'), 'Battle track RewardModal must NOT render false +50 fallback');
assert.ok(!trackHtml.includes('Habit Coins'), 'Battle track RewardModal must NOT render Habit Coins label');

// Positive coins + XP still renders both segments
store.state.rewardModal = { title: 'Quest Done!', message: 'Nice work!', coins: 20, xp: 10 };
const bothHtml = renderRewardModal();
assert.ok(bothHtml.includes('+20') && bothHtml.includes('Habit Coins') && bothHtml.includes('+10 XP'), 'Positive coins + XP renders both segments');
store.state.rewardModal = null;
console.log('  ✅ Zero-coin XP rewards render only the earned XP pill with no +50 Habit Coins');

// 6. XSS escaping in FeedbackNoticeModal
const xss = '<img src=x onerror=alert(1)>';
store.state.activeView = 'dashboard';
store.showNotice({
  title: xss,
  message: xss,
  pill: xss,
  image: 'javascript:alert(1)',
  tone: 'warning'
});
const xssHtml = renderFeedbackNoticeModal();
assert.ok(!xssHtml.includes(xss), 'FeedbackNoticeModal must escape raw HTML in title/message/pill');
assert.ok(xssHtml.includes(escapeHtml(xss)), 'FeedbackNoticeModal must render escaped text');
assert.ok(!xssHtml.includes('javascript:alert(1)'), 'FeedbackNoticeModal must reject javascript: image URLs');
store.closeNotice();
console.log('  ✅ FeedbackNoticeModal escapes untrusted fields and rejects unsafe URLs');

console.log('✅ All feedback notice channel & RewardModal verification tests passed!');
process.exit(0);
