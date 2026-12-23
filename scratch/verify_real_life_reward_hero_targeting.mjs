import assert from 'node:assert/strict';
import './setup_mock_env.js';

const { store } = await import('../src/state/store.js');
const { isRealLifeRewardForHero, buildRewardSnapshot, buildRexAgentContext } = await import('../shared/familyInsights.js');
const { applyRexActions } = await import('../src/services/rexAgentClient.js');
const { renderShopView } = await import('../src/views/ShopView.js');
const { renderParentPortalView, setActiveAdminTab, attachParentPortalListeners, setSelectedReportKidIdForTest } = await import('../src/views/ParentPortalView.js');
const { buildSlimRealLifeRewards, hydrateRealLifeRewards } = await import('../src/state/catalogSerialization.js');

console.log('🧪 Verifying per-child heroIds targeting for real-life rewards...\n');

// Prepare a 3-child household: Maya (8), Leo (5), Sam (10)
store.completeOnboarding({ save: false });
const state = store.getState();
state.heroes = [
  { ...state.heroes[0], id: 'hero_maya', name: 'Maya', age: 8, points: 200, hasCompletedOnboarding: true },
  { ...state.heroes[0], id: 'hero_leo', name: 'Leo', age: 5, points: 200, hasCompletedOnboarding: true },
  { ...state.heroes[0], id: 'hero_sam', name: 'Sam', age: 10, points: 200, hasCompletedOnboarding: true }
];
state.selectedHero = state.heroes[0];
state.pendingApprovals = [];
store.saveState();

const maya = state.heroes[0];
const leo = state.heroes[1];
const sam = state.heroes[2];

// 1. Backward compatibility: existing default rewards without heroIds are visible to all children
const defaultMovieReward = state.realLifeRewards.find((r) => r.id === 'movie_night_choice');
assert.ok(defaultMovieReward, 'Default movie_night_choice reward should exist');
assert.equal('heroIds' in defaultMovieReward, false, 'Default reward initially omits heroIds');
assert.equal(isRealLifeRewardForHero(defaultMovieReward, 'hero_maya'), true);
assert.equal(isRealLifeRewardForHero(defaultMovieReward, 'hero_leo'), true);
assert.equal(store.isRealLifeRewardForHero(defaultMovieReward, sam), true);
console.log('  ✅ Existing rewards without heroIds remain visible to all children');

// 2. addNewRealLifeReward normalizes heroIds (filters invalid/duplicates, omits when empty or all kids)
store.addNewRealLifeReward({
  title: '30 Min Extra Bedtime',
  costPoints: 60,
  category: 'Privilege',
  icon: 'hotel',
  desc: 'Stay up 30 minutes past normal bedtime on Friday.',
  heroIds: ['hero_maya', 'hero_bogus', 'hero_maya']
});
const bedtimeReward = store.getState().realLifeRewards.find((r) => r.title === '30 Min Extra Bedtime');
assert.ok(bedtimeReward, 'Custom bedtime reward should be added');
assert.deepEqual(bedtimeReward.heroIds, ['hero_maya'], 'addNewRealLifeReward should filter invalid/duplicate IDs');

store.addNewRealLifeReward({
  title: 'Family Ice Cream Night',
  costPoints: 50,
  category: 'Treat',
  heroIds: ['hero_maya', 'hero_leo', 'hero_sam']
});
const allKidsReward = store.getState().realLifeRewards.find((r) => r.title === 'Family Ice Cream Night');
assert.ok(allKidsReward, 'All-kids reward should be added');
assert.equal('heroIds' in allKidsReward, false, 'addNewRealLifeReward must omit heroIds when all children selected');

store.addNewRealLifeReward({
  title: 'Park Picnic',
  costPoints: 40,
  category: 'Outing',
  heroIds: []
});
const emptyHeroReward = store.getState().realLifeRewards.find((r) => r.title === 'Park Picnic');
assert.ok(emptyHeroReward, 'Empty-heroIds reward should be added');
assert.equal('heroIds' in emptyHeroReward, false, 'addNewRealLifeReward must omit heroIds when empty array provided');
console.log('  ✅ addNewRealLifeReward normalizes single, all-kids, empty, and invalid heroIds');

// 3. setRealLifeRewardHeroIds updates default & custom rewards and reverts to All Kids on empty/all
assert.equal(store.setRealLifeRewardHeroIds('nonexistent_reward_id', ['hero_maya']), false);
assert.equal(store.setRealLifeRewardHeroIds('late_bedtime', ['hero_sam']), true);
const lateBedtime = state.realLifeRewards.find((r) => r.id === 'late_bedtime');
assert.deepEqual(lateBedtime.heroIds, ['hero_sam']);

assert.equal(store.setRealLifeRewardHeroIds('late_bedtime', []), true);
assert.equal('heroIds' in lateBedtime, false, 'Empty array deletes heroIds (reverts to All Kids)');

assert.equal(store.setRealLifeRewardHeroIds('late_bedtime', ['hero_maya', 'hero_leo', 'hero_sam']), true);
assert.equal('heroIds' in lateBedtime, false, 'All heroes selected deletes heroIds (reverts to All Kids)');

assert.equal(store.setRealLifeRewardHeroIds('late_bedtime', ['hero_maya', 'hero_sam']), true);
assert.deepEqual(lateBedtime.heroIds, ['hero_maya', 'hero_sam']);
console.log('  ✅ setRealLifeRewardHeroIds updates default & custom rewards and normalizes All Kids');

// 4. Hero Shop (ShopView) filters realLifeRewards for active child before rendering
state.selectedHero = maya;
const mayaShopHtml = renderShopView();
assert.equal(mayaShopHtml.includes('30 Min Extra Bedtime'), true, 'Maya Hero Shop includes Maya-targeted reward');
assert.equal(mayaShopHtml.includes('Friday Movie Night Choice'), true, 'Maya Hero Shop includes All-Kids reward');

state.selectedHero = leo;
const leoShopHtml = renderShopView();
assert.equal(leoShopHtml.includes('30 Min Extra Bedtime'), false, 'Leo Hero Shop hides Maya-only reward');
assert.equal(leoShopHtml.includes('30 Mins Weekend Late Bedtime'), false, 'Leo Hero Shop hides Maya+Sam reward');
assert.equal(leoShopHtml.includes('Friday Movie Night Choice'), true, 'Leo Hero Shop includes All-Kids reward');
console.log('  ✅ ShopView filters real-life rewards by active child');

// 5. Redemption guard in store.redeemRealLifeReward and Rex applyRexActions
state.pendingApprovals = [];
state.selectedHero = leo;
const leoRedeemIneligible = store.redeemRealLifeReward(bedtimeReward.id);
assert.equal(leoRedeemIneligible, false, 'redeemRealLifeReward must reject sibling-only reward');
assert.equal(state.pendingApprovals.length, 0, 'Ineligible redemption must not create pending approval');

const rexBlocked = applyRexActions([{ type: 'request_reward', rewardId: bedtimeReward.id }], store);
assert.equal(rexBlocked.length, 0, 'Rex request_reward must skip sibling-only reward');
assert.equal(state.pendingApprovals.length, 0, 'Blocked Rex request_reward must not create pending approval');

// Eligible child (Maya) can redeem via store and Rex
state.selectedHero = maya;
const rexAllowed = applyRexActions([{ type: 'request_reward', rewardId: bedtimeReward.id }], store);
assert.equal(rexAllowed.length, 1, 'Rex request_reward should succeed for eligible child');
assert.equal(state.pendingApprovals.length, 1, 'Eligible redemption creates one pending approval');
assert.equal(state.pendingApprovals[0].kidId, 'hero_maya');
assert.equal(state.pendingApprovals[0].rewardId, bedtimeReward.id);
console.log('  ✅ store.redeemRealLifeReward and Rex applyRexActions enforce child eligibility');

// 6. Rex buildRewardSnapshot and buildRexAgentContext exclude sibling-only rewards
const mayaRewardsSnap = buildRewardSnapshot(state, maya);
const leoRewardsSnap = buildRewardSnapshot(state, leo);
assert.equal(mayaRewardsSnap.rewards.some((r) => r.id === bedtimeReward.id), true, 'Maya snapshot includes bedtimeReward');
assert.equal(leoRewardsSnap.rewards.some((r) => r.id === bedtimeReward.id), false, 'Leo snapshot excludes bedtimeReward');
assert.equal(leoRewardsSnap.rewards.some((r) => r.id === 'late_bedtime'), false, 'Leo snapshot excludes Maya+Sam late_bedtime');
assert.equal(leoRewardsSnap.rewards.some((r) => r.id === 'movie_night_choice'), true, 'Leo snapshot includes All-Kids reward');

const leoContext = buildRexAgentContext(state, leo);
assert.equal(leoContext.rewards.rewards.some((r) => r.id === bedtimeReward.id), false, 'buildRexAgentContext excludes sibling-only reward');
console.log('  ✅ buildRewardSnapshot and buildRexAgentContext exclude sibling-only rewards');

// 7. ParentPortalView renders Available For chips, All Kids filter bar, and inline Assigned to chips
setActiveAdminTab('rewards');
const portalHtml = renderParentPortalView();
assert.ok(portalHtml.includes('id="new-reward-hero-chips"'), 'Creation card must render #new-reward-hero-chips');
assert.ok(portalHtml.includes('Available For:'), 'Creation card must render Available For label');
assert.ok(portalHtml.includes('data-new-reward-hero-id="all"'), 'Creation card must render All Kids chip');
assert.ok(portalHtml.includes('data-new-reward-hero-id="hero_maya"'), 'Creation card must render Maya chip');
assert.ok(portalHtml.includes('id="admin-reward-filter-bar"'), 'Live rewards section must render #admin-reward-filter-bar');
assert.ok(portalHtml.includes('data-reward-filter-hero="hero_leo"'), 'Filter bar must render Leo pill');
assert.ok(portalHtml.includes(`data-reward-assign-id="${bedtimeReward.id}"`), 'Live reward card must render inline assignment chips');
assert.ok(portalHtml.includes('Assigned to:'), 'Live reward card must render Assigned to label');
assert.ok(portalHtml.includes('admin-reward-hero-chip min-h-[40px]'), 'Reward card chips must meet 40px touch target');
console.log('  ✅ ParentPortalView renders Available For chips, All Kids filter bar, and inline card chips');

// 8. Weekly Report recommendation scopes created reward to the viewed child
setActiveAdminTab('reports');
setSelectedReportKidIdForTest('hero_leo');
const reportHtml = renderParentPortalView();
const matchTitle = reportHtml.match(/id="report-add-reward-btn"[^>]*data-reward-title="([^"]+)"/);
assert.ok(matchTitle, 'Weekly report should render #report-add-reward-btn with data-reward-title');
assert.ok(reportHtml.includes('data-reward-hero-id="hero_leo"'), 'Weekly report button should include data-reward-hero-id for viewed child');
const recommendedTitle = matchTitle[1];

// Simulate clicking #report-add-reward-btn with data-reward-hero-id="hero_leo"
const fakeBtn = {
  attrs: { 'data-reward-title': recommendedTitle, 'data-reward-hero-id': 'hero_leo' },
  listeners: {},
  getAttribute(name) { return this.attrs[name] ?? null; },
  addEventListener(type, fn) { this.listeners[type] = fn; }
};
const origGetById = document.getElementById;
document.getElementById = (id) => (id === 'report-add-reward-btn' ? fakeBtn : origGetById.call(document, id));
try {
  attachParentPortalListeners();
  assert.ok(typeof fakeBtn.listeners.click === 'function', 'Click listener should attach to #report-add-reward-btn');
  fakeBtn.listeners.click();
} finally {
  document.getElementById = origGetById;
}
const reportCreatedReward = store.getState().realLifeRewards.find((r) => r.title === recommendedTitle);
assert.ok(reportCreatedReward, 'Weekly report recommendation should create a reward');
assert.deepEqual(reportCreatedReward.heroIds, ['hero_leo'], 'Weekly report recommendation should scope reward to viewed child');
console.log('  ✅ Weekly report recommendation scopes created reward to viewed child');

// 9. catalogSerialization preserves heroIds on both default and custom rewards and invalidates cache
const slimmed1 = buildSlimRealLifeRewards(state.realLifeRewards);
const slimmedBedtime = slimmed1.find((r) => r.id === bedtimeReward.id);
const slimmedLate = slimmed1.find((r) => r.id === 'late_bedtime');
assert.deepEqual(slimmedBedtime.heroIds, ['hero_maya'], 'Slim serialization preserves heroIds on custom reward');
assert.deepEqual(slimmedLate.heroIds, ['hero_maya', 'hero_sam'], 'Slim serialization preserves heroIds on default reward');
assert.equal('image' in slimmedLate, false, 'Default reward image is still stripped during slimming');

const roundTripped = hydrateRealLifeRewards(JSON.parse(JSON.stringify(slimmed1)));
const hydratedLate = roundTripped.find((r) => r.id === 'late_bedtime');
assert.deepEqual(hydratedLate.heroIds, ['hero_maya', 'hero_sam'], 'Hydration preserves heroIds on default reward');
assert.ok(hydratedLate.image, 'Hydration reattaches default reward image');

// Mutating heroIds invalidates memo cache in buildSlimRealLifeRewards
store.setRealLifeRewardHeroIds('late_bedtime', ['hero_sam']);
const slimmed2 = buildSlimRealLifeRewards(state.realLifeRewards);
assert.deepEqual(slimmed2.find((r) => r.id === 'late_bedtime').heroIds, ['hero_sam'], 'Slim cache invalidates on heroIds update');
console.log('  ✅ catalogSerialization preserves heroIds on custom & default rewards and invalidates cache');

// 10. deleteHero strips deleted hero ID from realLifeRewards
store.setRealLifeRewardHeroIds('late_bedtime', ['hero_maya', 'hero_sam']);
store.setRealLifeRewardHeroIds(bedtimeReward.id, ['hero_sam']);
store.deleteHero('hero_sam');
assert.deepEqual(lateBedtime.heroIds, ['hero_maya'], 'deleteHero retains remaining siblings in multi-child reward');
assert.equal('heroIds' in bedtimeReward, false, 'deleteHero deletes heroIds when sole target child is deleted');
assert.equal(isRealLifeRewardForHero(bedtimeReward, 'hero_leo'), true, 'Reverted reward is visible to remaining siblings');
console.log('  ✅ deleteHero strips deleted hero ID from realLifeRewards cleanly');

console.log('\n🎉 All real-life reward heroIds targeting checks passed!');
process.exit(0);
