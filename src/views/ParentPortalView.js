import { store, KID_AVATARS, UNLIMITED_COMPANION_TURNS, MAX_COMPANION_PHRASES } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { processProfilePhoto } from '../utils/photoUploader.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import {
  renderTabList,
  renderToggleButton,
  renderToggleGroup,
  attachTabListKeyboard
} from '../utils/ariaControls.js';
import { getBuildLabel } from '../components/TopHeader.js';
import { setFridgeMode } from '../services/fridgeModeService.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderFormField, renderAccessibleImage } from '../utils/formFieldHelpers.js';
import { registerPasskey, isPasskeySupported } from '../services/passkeyClient.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { walletService } from '../services/walletService.js';
import { firestoreSync, getDeviceFriendlyName, getDeviceIcon } from '../services/firestoreSyncService.js';
import { cloudFunctionsService } from '../services/cloudFunctionsService.js';
import { aiDevelopmentalReportService } from '../services/aiDevelopmentalReportService.js';
import {
  HERO_FOCUS_HABIT_OPTIONS,
  READING_LEVEL_OPTIONS,
  MAX_HERO_INTERESTS,
  MAX_HERO_INTEREST_LENGTH,
  MAX_HERO_FOCUS_HABITS,
  sanitizeInterests,
  sanitizeInterestTag,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  mapSuggestedHabitToSlug,
  formatFocusHabitLabel,
  resolveEffectiveFocusHabits
} from '../../shared/heroPersonalization.js';
import { preserveScrollPosition as preserveScrollBarPosition } from '../utils/scrollPreserve.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { renderStoryControlsTab, bindStoryControlsTab, storyLooksToRedraw, checkStoryLooks } from './StoryControlsPanel.js';

import { renderMealPlannerTab, bindMealPlannerTab } from './MealPlannerPanel.js';
import { renderWeeklyReportCard, bindWeeklyReportCard } from './WeeklyReportCard.js';
import { renderTabletInternetCard, bindTabletInternetCard, refreshTabletInternetCard } from './TabletInternetCard.js';
import { speakCompanion, previewRexPersona, prewarmPhrasesAudio } from '../services/voiceService.js';
import { REX_VOICE_PERSONAS, getRexVoicePersona } from '../data/rexVoicePersonas.js';
import {
  renderAnalyticsChartsSection,
  initAnalyticsCharts,
  disposeAnalyticsCharts
} from '../components/ParentAnalyticsCharts.js';
import {
  streamChatWithData,
  parseHabitDeepLinks
} from '../services/aiDataAssistantService.js';
import { AVOID_MAX, cleanTopic } from '../../shared/storyEngine/controls.js';

// The Portal re-renders on every change; the story-look checks only need starting once per app session (each sheet is checked once, ever).
let storyLooksChecked = false;
function checkStoryLooksOnce() {
  if (storyLooksChecked) return;
  storyLooksChecked = true;
  checkStoryLooks().catch(() => {});
}

// Five top-level Parent Portal domains and legacy tab compatibility map.
const LEGACY_TAB_MAP = {
  approvals: { domain: 'inbox', subTab: 'approvals' },
  inbox: { domain: 'inbox', subTab: 'approvals' },
  family: { domain: 'family', subTab: 'kids' },
  kids: { domain: 'family', subTab: 'kids' },
  tasks: { domain: 'family', subTab: 'tasks' },
  meals: { domain: 'family', subTab: 'meals' },
  rewards: { domain: 'rewards', subTab: 'rewards' },
  pricing: { domain: 'rewards', subTab: 'pricing' },
  safety: { domain: 'safety', subTab: 'screentime' },
  screentime: { domain: 'safety', subTab: 'screentime' },
  settings: { domain: 'safety', subTab: 'settings' },
  story: { domain: 'safety', subTab: 'story' },
  insights: { domain: 'insights', subTab: 'analytics' },
  analytics: { domain: 'insights', subTab: 'analytics' },
  reports: { domain: 'insights', subTab: 'reports' },
  studio: { domain: 'rewards', subTab: 'studio' }
};

let activeAdminDomain = 'inbox'; // inbox, family, rewards, safety, insights
let activeAdminTab = 'approvals'; // active sub-tab id (approvals, kids, tasks, meals, rewards, pricing, screentime, settings, story, analytics, reports, or legacy studio)
let isCurrencyPolicyOpen = false;
let editingCompanionPhraseId = null;
let isHouseholdDevicesExpanded = false;
export function setActiveAdminTab(tab) {
  const mapped = LEGACY_TAB_MAP[tab];
  if (mapped) {
    activeAdminDomain = mapped.domain;
    activeAdminTab = mapped.subTab;
  } else {
    activeAdminDomain = 'inbox';
    activeAdminTab = 'approvals';
  }
}

// Resolve ParentStudioView synchronously ONLY in Node.js unit tests that call legacy setActiveAdminTab('studio')
// or setStudioCategoryForTest(). Never statically imported so opening Parent Portal does not download 3D Studio.
function getLoadedStudioModule() {
  try {
    const nodeMod = globalThis.process?.getBuiltinModule?.('node:module');
    if (nodeMod && typeof nodeMod.createRequire === 'function') {
      return nodeMod.createRequire(import.meta.url)('./ParentStudioView.js');
    }
  } catch { /* browser environment: studio loads lazily via viewRegistry */ }
  return null;
}

function renderLegacyStudioCompat() {
  const mod = getLoadedStudioModule();
  if (mod && typeof mod.renderParentStudioContent === 'function') {
    return mod.renderParentStudioContent();
  }
  return '';
}

/** Test hook: jump the Studio to a category without clicking (delegates to lazy ParentStudioView). */
export function setStudioCategoryForTest(category) {
  const mod = getLoadedStudioModule();
  if (mod && typeof mod.setStudioCategoryForTest === 'function') {
    mod.setStudioCategoryForTest(category);
  }
}

export function studioDeliveryFields() {
  const mod = getLoadedStudioModule();
  if (mod && typeof mod.studioDeliveryFields === 'function') {
    return mod.studioDeliveryFields();
  }
  return {
    deliveryMethod: 'instant_gift',
    targetChildProfile: 'all',
    bountyRequirement: { habitId: 'brush_teeth', targetStreakDays: 3 }
  };
}

export function savedLabel() {
  const health = store.getSyncHealth ? store.getSyncHealth() : { mode: 'local' };
  if (health.mode === 'ok' || health.mode === 'local') return 'Saved';
  if (health.mode === 'paused') return 'Saved on this device only. Cloud sync is paused (quota).';
  const code = health.lastErrorCode || health.error;
  return code
    ? `Saved on this device only. Cloud sync is failing (${code}).`
    : 'Saved on this device only. Cloud sync is failing.';
}

// Show a short confirmation in an element looked up after any re-render.
function flashFeedback(id, text, { error = false, ms = 3500 } = {}) {
  const el = document.getElementById(id);
  if (!el) return;
  el.textContent = text;
  el.classList.remove('hidden', 'text-primary', 'text-error');
  el.classList.add(error ? 'text-error' : 'text-primary');
  clearTimeout(el._flashTimer);
  el._flashTimer = setTimeout(() => { if (el.isConnected) el.classList.add('hidden'); }, ms);
}

let isAddKidModalOpen = false;
let isAddParentModalOpen = false;
let editingKid = null;
let deletingKid = null;
let isNewHouseholdModalOpen = false;
let selectedAvatarUrl = KID_AVATARS[0].url;
let activeParentInsights = null;
let isLoadingInsights = false;



// Screen Time & Privileges Bank State
let selectedScreenTimeKidId = 'all';

// 4-Pillar AI Developmental Reports State
let selectedReportKidId = 'all';
let selectedReportWeekOffset = 0;
let currentDevelopmentalReport = null;
let isLoadingReport = false;
let zoomedProofPhotoUrl = null;
let steeringDraftHeroId = null;
let steeringDraft = null;
let steeringSaveFeedback = '';

export function setSelectedReportKidIdForTest(kidId) {
  selectedReportKidId = kidId || 'all';
  currentDevelopmentalReport = null;
  steeringDraftHeroId = null;
  steeringDraft = null;
}

export function setSelectedReportWeekOffsetForTest(offset) {
  selectedReportWeekOffset = Number(offset) || 0;
  currentDevelopmentalReport = null;
}

function getOrInitSteeringDraft(hero, parentSettings) {
  if (!hero || !hero.id) return null;
  if (steeringDraftHeroId !== hero.id || !steeringDraft) {
    steeringDraftHeroId = hero.id;
    const heroHabits = sanitizeFocusHabits(hero.focusHabits);
    steeringDraft = {
      focusHabits: heroHabits.length > 0 ? heroHabits : resolveEffectiveFocusHabits(hero, parentSettings),
      gameDifficulty: ['easy', 'medium', 'hard'].includes(hero.gameDifficulty) ? hero.gameDifficulty : 'medium',
      readingLevel: sanitizeReadingLevel(hero.readingLevel),
      interests: sanitizeInterests(hero.interests),
      hasExplicitFocusHabits: heroHabits.length > 0
    };
  }
  return steeringDraft;
}

function isRewardInHeroShop(title, realLifeRewards = []) {
  const target = String(title || '').trim().toLowerCase();
  if (!target) return false;
  return (Array.isArray(realLifeRewards) ? realLifeRewards : []).some(
    (r) => String(r?.title || '').trim().toLowerCase() === target
  );
}

function addRecommendedRewardToShopOnce(rewardTitle) {
  const cleanTitle = String(rewardTitle || '').trim();
  if (!cleanTitle) return false;
  const currentRewards = store.getState().realLifeRewards || [];
  if (isRewardInHeroShop(cleanTitle, currentRewards)) return false;
  store.addNewRealLifeReward({
    title: cleanTitle,
    costPoints: 50,
    category: 'Experience',
    icon: 'camping',
    desc: 'Added from Weekly Developmental Report recommendation.'
  });
  return true;
}

async function syncHeroCompanionRules(heroId) {
  if (!heroId) return { status: 'skipped' };
  const rules = store.getCompanionRules(heroId);
  const householdCode = store.getState().household?.syncCode || '';
  return cloudFunctionsService.updateCompanionSettings({
    householdCode,
    heroId,
    settings: rules
  }).catch(() => ({ status: 'local', updated: rules }));
}

// Parent & Developmental Analytics State
let selectedAnalyticsKidId = 'all';
let selectedAnalyticsTimeframe = '7d';
let analyticsChatMessages = [];
let isAssistantStreaming = false;

export function renderParentPortalView() {
  const state = store.getState();
  const heroes = state.heroes;
  const pending = state.pendingApprovals;
  const taskForest = state.taskForest;
  const habitIslands = state.habitIslands;
  const realLifeRewards = state.realLifeRewards;
  const digitalGear = state.digitalGear;
  const settings = state.parentSettings;
  const logs = state.taskLedgerLogs;
  const completionLogs = state.taskCompletionLogs || [];

  const storyRedrawCount = storyLooksToRedraw(heroes).length;
  const domains = [
    { id: 'inbox', defaultSubTab: 'approvals', label: 'Inbox', icon: 'inbox', count: pending.length },
    { id: 'family', defaultSubTab: 'kids', label: 'Family & Habits', icon: 'diversity_1', count: heroes.length },
    { id: 'rewards', defaultSubTab: 'rewards', label: 'Rewards & Shop', icon: 'card_giftcard', count: 0 },
    { id: 'safety', defaultSubTab: 'screentime', label: 'Safety & Screen Time', icon: 'shield', count: storyRedrawCount },
    { id: 'insights', defaultSubTab: 'analytics', label: 'Insights', icon: 'monitoring', count: 0 }
  ];

  const domainSubTabs = {
    family: [
      { id: 'kids', label: 'Kids & Household', icon: 'diversity_1', count: heroes.length },
      { id: 'tasks', label: 'Tasks & Routines', icon: 'checklist', count: 0 },
      { id: 'meals', label: 'Meal Planner', icon: 'restaurant', count: 0 }
    ],
    safety: [
      { id: 'screentime', label: 'Screen Time & Bedtime', icon: 'schedule', count: 0 },
      { id: 'settings', label: 'Safety, Rex & Troubleshooting', icon: 'tune', count: 0 },
      { id: 'story', label: 'Story Controls', icon: 'auto_stories', count: storyLooksToRedraw(heroes).length }
    ],
    insights: [
      { id: 'analytics', label: 'Analytics & Ledger', icon: 'monitoring', count: 0 },
      { id: 'reports', label: 'AI Growth Reports', icon: 'psychology', count: 0 }
    ]
  };
  const currentSubTabs = domainSubTabs[activeAdminDomain] || [];
  const isPinConfigured = Boolean(settings?.pinConfigured);
  const showQuickSetup = pending.length === 0 && (!isPinConfigured || heroes.length <= 1);
  const setupStepCount = (!isPinConfigured ? 1 : 0) + (heroes.length <= 1 ? 1 : 0) + 1;

  return `
    <div class="max-w-6xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-6 animate-fade-in">
      
      <!-- Top Title & Navigation -->
      <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b-2 border-surface-container-highest pb-3">
        <div class="flex items-center gap-3">
          <div class="w-12 h-12 rounded-full bg-secondary text-on-secondary flex items-center justify-center text-2xl shadow-md shrink-0">
            <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">shield_person</span>
          </div>
          <div class="min-w-0">
            <h1 class="font-headline text-2xl sm:text-3xl font-black text-secondary leading-tight">Parent Admin Portal</h1>
            <p class="text-xs text-on-surface-variant font-bold truncate">Household: ${escapeHtml(state.household.name)} • Code: ${state.household.syncCode}</p>
          </div>
        </div>

        <!-- Header Action Buttons -->
        <div class="flex items-center gap-2.5 flex-wrap">
          <button id="admin-open-studio-header-btn" type="button" class="bg-surface-container hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-headline text-xs font-black px-4 py-2.5 rounded-full flex items-center gap-1.5 active:scale-95 shadow-xs min-h-[44px] transition-colors">
            <span class="material-symbols-outlined text-base text-secondary">auto_awesome</span>
            <span>Open 3D Studio</span>
          </button>
          <button id="admin-lock-exit-btn" type="button" class="bg-error/20 hover:bg-error/30 text-error border-2 border-error/40 font-headline text-xs font-black px-5 py-2.5 rounded-full flex items-center gap-1.5 chunky-btn-sm active:scale-95 shadow-xs min-h-[44px]" title="Lock Parent Dashboard and return to Kid Mode">
            <span class="material-symbols-outlined text-base">lock</span>
            <span>Lock &amp; Exit to Kids</span>
          </button>
        </div>
      </div>

      <!-- Five-Domain Navigation Bar (fits on one row at 1280px desktop without horizontal scrolling) -->
      <nav id="admin-tab-bar" aria-label="Parent Portal Sections" class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        ${domains
          .map((domain) => {
            const isDomainActive = activeAdminDomain === domain.id && activeAdminTab !== 'studio';
            return `
            <button id="admin-domain-${domain.id}" type="button" data-admin-domain="${domain.id}" data-admin-tab="${domain.defaultSubTab}" ${isDomainActive ? 'aria-current="page"' : ''} class="admin-tab-btn px-4 py-2.5 rounded-full font-headline text-xs font-black flex items-center justify-center gap-2 whitespace-nowrap transition-all min-h-[44px] ${
              isDomainActive
                ? 'bg-secondary text-on-secondary chunky-btn-sm border-secondary-container shadow-sm'
                : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
            }">
              <span class="material-symbols-outlined text-base shrink-0">${domain.icon}</span>
              <span>${domain.label}</span>
              ${domain.count > 0 ? `<span class="bg-error text-on-error text-[10px] font-black px-1.5 py-0.2 rounded-full">${domain.count}</span>` : ''}
            </button>
          `;
          })
          .join('')}
      </nav>

      <!-- Inline Sub-Navigation Pills for Multi-Panel Domains -->
      ${
        currentSubTabs.length > 0 && activeAdminTab !== 'studio'
          ? renderTabList({
              id: 'admin-subtab-bar',
              ariaLabel: 'Section sub-navigation',
              className: 'flex flex-wrap items-center gap-2 -mt-2',
              items: currentSubTabs.map((sub) => {
                const isSubActive = activeAdminTab === sub.id;
                return {
                  id: `admin-tab-${sub.id}`,
                  controls: `admin-tabpanel-${sub.id}`,
                  selected: isSubActive,
                  dataAttrs: { 'data-admin-subtab': sub.id },
                  className: `admin-subtab-btn px-3.5 py-2 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 transition-all min-h-[40px] ${
                    isSubActive
                      ? 'bg-secondary/20 text-secondary border-2 border-secondary/50 shadow-xs'
                      : 'bg-surface-container-high/60 hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                  }`,
                  content: `
                    <span class="material-symbols-outlined text-sm">${sub.icon}</span>
                    <span>${sub.label}</span>
                    ${sub.count > 0 ? `<span class="bg-error text-on-error text-[10px] font-black px-1.5 py-0.2 rounded-full">${sub.count}</span>` : ''}
                  `
                };
              })
            })
          : ''
      }

      <div id="admin-tabpanel-${escapeHtml(activeAdminTab)}" role="tabpanel" aria-labelledby="${currentSubTabs.length > 0 && activeAdminTab !== 'studio' ? `admin-tab-${escapeHtml(activeAdminTab)}` : `admin-domain-${escapeHtml(activeAdminDomain)}`}">

      <!-- DOMAIN 1: Inbox (Pending Sign-off Requests) -->
      ${
        activeAdminTab === 'approvals'
          ? `
        <section class="flex flex-col gap-3.5 animate-fade-in">
          ${
            showQuickSetup
              ? `
            <div id="quick-family-setup-card" class="bg-surface-container rounded-2xl p-3.5 border-2 border-surface-container-highest card-shadow flex flex-col gap-2.5">
              <div class="flex items-center justify-between gap-2">
                <h2 class="font-headline text-sm font-black text-inverse-surface">Quick Family Setup</h2>
                <span class="text-[11px] font-bold text-on-surface-variant">${setupStepCount} steps</span>
              </div>
              <div class="flex flex-col gap-2">
                ${
                  !isPinConfigured
                    ? `
                  <div class="flex items-center justify-between gap-3 bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5">
                    <div class="min-w-0">
                      <p class="font-headline text-xs font-black text-inverse-surface truncate">Set Parent PIN</p>
                      <p class="text-[11px] text-on-surface-variant font-medium truncate">Currently using default 1234</p>
                    </div>
                    <button id="quick-setup-pin-btn" type="button" class="shrink-0 min-h-[36px] bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-3 py-1.5 rounded-lg active:scale-95 transition-all">
                      Set Parent PIN
                    </button>
                  </div>
                `
                    : ''
                }
                <div class="flex items-center justify-between gap-3 bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5">
                  <div class="min-w-0">
                    <p class="font-headline text-xs font-black text-inverse-surface truncate">Add New Kid</p>
                    <p class="text-[11px] text-on-surface-variant font-medium truncate">${heroes.length} ${heroes.length === 1 ? 'starter profile active' : 'child profiles active'}</p>
                  </div>
                  <button id="quick-setup-add-kid-btn" type="button" class="shrink-0 min-h-[36px] bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black px-3 py-1.5 rounded-lg active:scale-95 transition-all">
                    + Add New Kid
                  </button>
                </div>
                <div class="flex items-center justify-between gap-3 bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5">
                  <div class="min-w-0">
                    <p class="font-headline text-xs font-black text-inverse-surface truncate">Review Routines</p>
                    <p class="text-[11px] text-on-surface-variant font-medium truncate">Customize daily chores &amp; reward points</p>
                  </div>
                  <button id="quick-setup-routines-btn" type="button" class="shrink-0 min-h-[36px] bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-3 py-1.5 rounded-lg border border-surface-container-highest active:scale-95 transition-all">
                    Review Routines
                  </button>
                </div>
              </div>
            </div>
          `
              : ''
          }

          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                <span class="material-symbols-outlined text-secondary">inbox</span>
                Pending Sign-off Requests (${pending.length})
              </h2>
              <span class="text-xs font-bold text-on-surface-variant">Review task submissions &amp; rewards</span>
            </div>

            <!-- Inbox Toolbar: Approve All + Collapsible Currency Policy Tip -->
            <div class="flex items-center gap-3 w-full sm:w-auto flex-wrap">
              ${
                pending.length > 0
                  ? `
                <button id="admin-approve-all-btn" type="button" class="flex-1 sm:flex-none bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-primary-container chunky-btn-sm active:scale-95 shadow-xs flex items-center gap-1.5 hover:brightness-110 min-h-[44px]">
                  <span class="material-symbols-outlined text-base">done_all</span>
                  <span>Approve All (${pending.length})</span>
                </button>
              `
                  : ''
              }

              <button id="inbox-currency-info-toggle" type="button" aria-expanded="${isCurrencyPolicyOpen ? 'true' : 'false'}" aria-controls="inbox-currency-info-panel" class="inline-flex items-center gap-1.5 text-xs font-bold text-on-surface-variant hover:text-secondary transition-colors py-2 min-h-[44px]">
                <span class="material-symbols-outlined text-base">info</span>
                <span>How Tokens &amp; Points work</span>
              </button>
            </div>
          </div>

          <!-- Collapsible Currency Policy Tip (Inbox domain only) -->
          ${
            isCurrencyPolicyOpen
              ? `
            <div id="inbox-currency-info-panel" class="bg-surface-container/70 border border-secondary-container/50 rounded-2xl p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs animate-fade-in">
              <div class="flex flex-col gap-1">
                <span class="font-headline font-black text-secondary flex items-center gap-1">
                  <span class="material-symbols-outlined text-sm">account_balance_wallet</span>
                  Verified Currency &amp; Parent Approval System
                </span>
                <span class="text-on-surface-variant font-medium">
                  <strong>Tokens (🪙):</strong> Auto-issued immediately to kids for digital gear.<br/>
                  <strong>Points (⭐):</strong> Placed in this Inbox and <em>ONLY</em> credited upon parent approval.
                </span>
              </div>
              <span class="bg-secondary/15 text-secondary px-3 py-1.5 rounded-xl font-black text-[11px] border border-secondary/30 shrink-0">
                ${pending.length} Pending Approval(s)
              </span>
            </div>
          `
              : ''
          }

          ${
            pending.length === 0
              ? `
            <div class="bg-surface-container rounded-3xl px-6 py-16 text-center border-2 border-surface-container-highest card-shadow flex flex-col items-center justify-center gap-3">
              <div class="w-10 h-10 rounded-full bg-primary flex items-center justify-center shadow-md">
                <span class="material-symbols-outlined text-2xl text-on-primary">check</span>
              </div>
              <h3 class="font-headline text-lg font-black text-inverse-surface">Inbox is Clear!</h3>
              <p class="text-xs text-on-surface-variant max-w-md">All completed chores have been verified and rewards signed off.</p>
            </div>
          `
              : `
            <div class="grid grid-cols-1 gap-4">
              ${pending
                .map((req) => {
                  const isTaskPointApproval = req.type === 'task_point_approval' || req.type === 'task';
                  const pointsAmount = req.pendingPoints ?? req.rewardPoints ?? req.points ?? 10;
                  const tokensAmount = req.tokensAwarded ?? req.coinsAwarded ?? req.tokens ?? req.rewardCoins ?? 0;
                  const xpAmount = req.xpAwarded ?? req.xp ?? req.rewardXp ?? 0;
                  const sparksAmount = req.sparksAwarded ?? req.sparks ?? req.rewardSparks ?? 0;

                  return `
                  <div class="bg-surface-container rounded-3xl p-5 border-2 ${isTaskPointApproval ? 'border-tertiary-container/80' : 'border-secondary-container/80'} card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div class="flex items-start gap-3.5 flex-1">
                      <div class="w-14 h-14 rounded-2xl ${isTaskPointApproval ? 'bg-tertiary-container/20 text-tertiary border-2 border-tertiary-container' : 'bg-secondary-container/20 text-secondary border-2 border-secondary-container'} flex items-center justify-center text-2xl shrink-0 mt-0.5">
                        <span class="material-symbols-outlined">${isTaskPointApproval ? 'stars' : 'card_giftcard'}</span>
                      </div>
                      <div class="flex flex-col flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-[10px] font-black uppercase text-secondary">${escapeHtml(req.kidName)}</span>
                          <span class="text-[10px] text-on-surface-variant font-bold">• ${req.date}</span>
                          <span class="text-[9px] font-black px-2 py-0.2 rounded-md ${isTaskPointApproval ? 'bg-tertiary/20 text-tertiary' : 'bg-secondary/20 text-secondary'}">
                            ${isTaskPointApproval ? 'Chore Point Request' : 'Reward Redemption'}
                          </span>
                          ${req.hasPhotoProof || req.photoUrl ? `
                            <span class="text-[9px] font-black px-2 py-0.2 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                              <span class="material-symbols-outlined text-[11px]">photo_camera</span> Photo Proof
                            </span>
                          ` : ''}
                        </div>
                        <h3 class="font-headline text-base font-black text-inverse-surface mt-0.5">${escapeHtml(req.taskTitle || req.title || 'Chore Submission')}</h3>
                        
                        <div class="text-xs font-bold mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                          ${
                            isTaskPointApproval
                              ? `<span class="text-tertiary">⭐ Pending Approval: <strong>+${pointsAmount} Gold Points</strong></span> &nbsp;•&nbsp; <span class="text-amber-300 font-bold">+${tokensAmount} Tokens 🪙</span> &nbsp;•&nbsp; <span class="text-emerald-300 font-bold">+${xpAmount} XP</span> &nbsp;•&nbsp; <span class="text-sky-300 font-bold">+${sparksAmount} Sparks ⚡</span>`
                              : `<span class="text-error">🎁 Redemption Cost: <strong>-${req.costPoints} Gold Points ⭐</strong></span>`
                          }
                        </div>

                        <!-- Optional Chore Photo Proof & Gemini AI Vision Badge -->
                        ${
                          req.photoUrl
                            ? `
                        <div class="mt-3 flex flex-col sm:flex-row items-start sm:items-center gap-3 bg-surface-container-high/60 p-3 rounded-2xl border border-secondary-container/30">
                          <button type="button" class="btn-reset relative w-24 h-18 sm:w-28 sm:h-20 rounded-xl overflow-hidden border-2 border-primary/50 cursor-pointer hover:scale-105 active:scale-95 transition-transform shrink-0 shadow-xs admin-proof-thumb" data-full-img="${escapeHtml(safeImageUrl(req.photoUrl))}" title="Click to view full photo proof" aria-label="View full photo proof for ${escapeHtml(req.taskTitle || req.title || 'chore submission')}">
                            <img src="${escapeHtml(safeImageUrl(req.photoUrl))}" alt="Proof Thumbnail" class="w-full h-full object-cover" />
                            <div class="absolute inset-0 bg-black/25 hover:bg-transparent flex items-center justify-center transition-colors">
                              <span class="material-symbols-outlined text-white text-base drop-shadow-sm">zoom_in</span>
                            </div>
                          </button>

                          <div class="flex flex-col gap-1">
                            <div class="flex items-center gap-2 flex-wrap">
                              ${
                                req.aiConfidence
                                  ? `<span class="inline-flex items-center gap-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-black px-2.5 py-0.5 rounded-full shadow-xs">
                                      <span class="material-symbols-outlined text-xs">auto_awesome</span>
                                      ✨ AI Check: ${req.aiConfidence}% Confidence
                                    </span>`
                                  : `<span class="inline-flex items-center gap-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-black px-2.5 py-0.5 rounded-full shadow-xs">
                                      <span class="material-symbols-outlined text-xs">visibility</span>
                                      👀 Manual Review Needed
                                    </span>`
                              }
                              <span class="text-[10px] text-amber-300 font-bold bg-amber-400/15 px-2 py-0.5 rounded-full border border-amber-400/30">
                                +5 Extra 🪙 Photo Bonus
                              </span>
                            </div>
                            <p class="text-xs text-on-surface-variant font-medium leading-tight mt-0.5">
                              <span class="font-bold text-inverse-surface">AI Assessment:</span> <em>"${req.aiFeedback || 'Photo submitted for review.'}"</em>
                            </p>
                          </div>
                        </div>
                        `
                            : ''
                        }
                      </div>
                    </div>

                    <!-- Action Buttons -->
                    <div class="flex items-center gap-2 w-full sm:w-auto">
                      <button data-reject-id="${req.id}" class="admin-reject-btn flex-1 sm:flex-none bg-surface-container-high hover:bg-error/20 text-error font-headline text-xs font-black px-4 py-3 rounded-xl border border-error/30 chunky-btn-sm active:scale-95 min-h-[44px]">
                        ✕ Reject (0 Points)
                      </button>
                      
                      <button data-approve-id="${req.id}" class="admin-approve-btn flex-1 sm:flex-none ${isTaskPointApproval ? 'bg-tertiary text-on-tertiary border-tertiary-container' : 'bg-primary text-on-primary border-primary-container'} font-headline text-xs font-black px-5 py-3 rounded-xl chunky-btn shadow-xs hover:brightness-110 active:scale-95 min-h-[44px]">
                        ${isTaskPointApproval ? `✓ Approve (+${pointsAmount} Gold Points)` : `✓ Fulfill & Deduct (-${req.costPoints} ⭐)`}
                      </button>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          `
          }
        </section>
      `
          : ''
      }

      <!-- TAB: Screen Time & Privileges Bank -->
      ${
        activeAdminTab === 'screentime'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in">
          ${renderTabletInternetCard()}
          
          <!-- Header Banner -->
          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-sky-500/40 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3.5">
              <div class="w-12 h-12 rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center justify-center text-2xl shadow-sm shrink-0">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">schedule</span>
              </div>
              <div>
                <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Screen Time & Privileges Bank</h2>
                <p class="text-xs text-on-surface-variant font-bold">Reward verified habits with screen privileges, daily caps, and automated bedtime curfews</p>
              </div>
            </div>

            <!-- Currency Exchange Rule Badge -->
            <div class="bg-sky-500/10 text-sky-300 border border-sky-500/30 px-3.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 self-stretch sm:self-auto justify-center">
              <span class="material-symbols-outlined text-sm">currency_exchange</span>
              <span>Rate guide: 1 Habit Point ⭐ = ${(selectedScreenTimeKidId === 'all' ? heroes[0] : heroes.find((h) => h.id === selectedScreenTimeKidId))?.screenTimeRate ?? 2} min (grant minutes below)</span>
            </div>
          </div>

          <!-- Multi-Kid Selector Pills -->
          <div id="screentime-kid-pill-bar" class="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar">
            <button data-screentime-kid="all" class="screentime-kid-pill shrink-0 px-4 py-2.5 rounded-2xl text-xs font-headline font-black transition-all ${
              selectedScreenTimeKidId === 'all'
                ? 'bg-sky-500 text-white chunky-btn-sm shadow-xs'
                : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
            }">
              👨‍👩‍👧‍👦 All Kids (${heroes.length})
            </button>
            ${heroes
              .map(
                (h) => `
              <button data-screentime-kid="${h.id}" class="screentime-kid-pill shrink-0 px-4 py-2.5 rounded-2xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
                selectedScreenTimeKidId === h.id
                  ? 'bg-sky-500 text-white chunky-btn-sm shadow-xs'
                  : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
              }">
                ${renderAccessibleImage({
                  src: h.avatar,
                  fallbackSrc: KID_AVATARS[0].url,
                  decorative: true,
                  className: 'w-5 h-5 rounded-full object-cover border border-white/40'
                })}
                <span>${escapeHtml(h.name)}</span>
              </button>
            `
              )
              .join('')}
          </div>

          <!-- Kid Screen Time Bank Cards -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${heroes
              .filter((h) => selectedScreenTimeKidId === 'all' || h.id === selectedScreenTimeKidId)
              .map((h) => {
                const isPaused = h.isScreenTimePaused || false;
                const bankedMins = h.screenTimeMinutes !== undefined ? h.screenTimeMinutes : 45;
                const usedToday = h.screenTimeUsageDate === new Date().toDateString() ? (Number(h.screenTimeUsedToday) || 0) : 0;
                const dailyCap = Number.isFinite(Number(h.dailyMaxScreenTime)) && h.dailyMaxScreenTime !== null && h.dailyMaxScreenTime !== undefined ? Number(h.dailyMaxScreenTime) : 60;
                const rate = h.screenTimeRate ?? 2;
                const curfew = h.bedtimeCurfew ? h.bedtimeCurfew : 'None';
                const usagePercent = dailyCap <= 0 ? 100 : Math.min(100, Math.round((usedToday / dailyCap) * 100));

                return `
                <div class="bg-surface-container rounded-3xl p-5 border-2 ${
                  isPaused ? 'border-amber-500/50 bg-amber-500/5' : 'border-surface-container-highest'
                } card-shadow flex flex-col gap-4">
                  <!-- Kid Top Row -->
                  <div class="flex items-center justify-between">
                    <div class="flex items-center gap-3">
                      ${renderAccessibleImage({
                        src: h.avatar,
                        fallbackSrc: KID_AVATARS[0].url,
                        decorative: true,
                        className: 'w-12 h-12 rounded-2xl border-2 border-primary object-cover'
                      })}
                      <div>
                        <h3 class="font-headline text-base font-black text-inverse-surface">${escapeHtml(h.name)}</h3>
                        <span class="text-[10px] font-black uppercase text-secondary">${escapeHtml(h.role)}</span>
                      </div>
                    </div>

                    <span class="text-[10px] font-black px-2.5 py-1 rounded-full uppercase tracking-wider ${
                      isPaused
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 flex items-center gap-1'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 flex items-center gap-1'
                    }">
                      <span class="material-symbols-outlined text-xs">${isPaused ? 'pause_circle' : 'check_circle'}</span>
                      ${isPaused ? 'Locked / Paused' : 'Bank Active'}
                    </span>
                  </div>

                  <!-- Big Screen Time Vitals -->
                  <div class="grid grid-cols-3 gap-2 bg-surface-container-lowest/80 p-3.5 rounded-2xl border border-surface-container-highest text-center">
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant font-black uppercase">Banked Balance</span>
                      <span class="font-headline text-2xl font-black text-sky-400">${bankedMins}m</span>
                    </div>
                    <div class="flex flex-col border-x border-surface-container-highest px-1">
                      <span class="text-[9px] text-on-surface-variant font-black uppercase">Daily Used</span>
                      <span class="font-headline text-2xl font-black text-inverse-surface">${usedToday}m</span>
                    </div>
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant font-black uppercase">Daily Limit</span>
                      <span class="font-headline text-2xl font-black text-secondary">${dailyCap}m</span>
                    </div>
                  </div>

                  <!-- Daily Cap Progress Bar -->
                  <div class="flex flex-col gap-1">
                    <div class="flex justify-between text-[10px] font-bold text-on-surface-variant">
                      <span>Daily Cap Progress</span>
                      <span>${usedToday} / ${dailyCap} mins (${usagePercent}%)</span>
                    </div>
                    <div class="w-full bg-surface-container-lowest h-2.5 rounded-full overflow-hidden border border-surface-container-highest">
                      <div class="h-full rounded-full transition-all duration-500 ${
                        usagePercent >= 90 ? 'bg-error' : usagePercent >= 70 ? 'bg-amber-400' : 'bg-sky-400'
                      }" style="width: ${usagePercent}%;"></div>
                    </div>
                  </div>

                  <!-- Curfew & Conversion Rate Details -->
                  <div class="flex items-center justify-between text-xs font-bold text-on-surface-variant bg-surface-container-high/50 px-3.5 py-2 rounded-xl border border-surface-container-highest">
                    <span class="flex items-center gap-1">
                      <span class="material-symbols-outlined text-sm text-amber-400">bedtime</span>
                      Bedtime Curfew: <strong class="text-inverse-surface">${curfew}</strong>
                    </span>
                    <span class="flex items-center gap-1">
                      <span class="material-symbols-outlined text-sm text-tertiary">star</span>
                      Rate: <strong class="text-inverse-surface">1 pt = ${rate} min</strong>
                    </span>
                  </div>

                  <!-- Quick 1-Tap Parental Actions -->
                  <div class="grid grid-cols-3 gap-2 pt-1 border-t border-surface-container-highest">
                    <button data-screentime-bonus="${h.id}" class="admin-screentime-bonus-btn bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-headline text-xs font-black py-2 rounded-xl border border-emerald-500/40 active:scale-95 flex items-center justify-center gap-1 shadow-xs" title="Add 15 bonus minutes">
                      <span class="material-symbols-outlined text-sm">add_circle</span> +15m Bonus
                    </button>
                    <button data-screentime-deduct="${h.id}" class="admin-screentime-deduct-btn bg-error/15 hover:bg-error/25 text-error font-headline text-xs font-black py-2 rounded-xl border border-error/30 active:scale-95 flex items-center justify-center gap-1 shadow-xs" title="Deduct 15 minutes">
                      <span class="material-symbols-outlined text-sm">remove_circle</span> -15m
                    </button>
                    ${renderToggleButton({
                      pressed: Boolean(isPaused),
                      dataAttrs: { 'data-screentime-toggle': h.id },
                      title: isPaused ? 'Resume screen time' : 'Pause screen time',
                      ariaLabel: `${isPaused ? 'Resume' : 'Pause'} screen time for ${h.name}`,
                      className: `admin-screentime-toggle-btn ${
                        isPaused ? 'bg-sky-500/20 text-sky-300 border-sky-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      } font-headline text-xs font-black py-2 rounded-xl border active:scale-95 flex items-center justify-center gap-1 shadow-xs`,
                      content: `<span class="material-symbols-outlined text-sm">${isPaused ? 'play_arrow' : 'lock'}</span> ${isPaused ? 'Resume' : 'Pause'}`
                    })}
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>

          <!-- Screen Time Policy & Governance Customizer Card -->
          ${(() => {
            const policyKid = (selectedScreenTimeKidId === 'all' ? heroes[0] : heroes.find((h) => h.id === selectedScreenTimeKidId)) || {};
            const pRate = policyKid.screenTimeRate ?? 2;
            const pCap = policyKid.dailyMaxScreenTime ?? 60;
            const pCurfew = policyKid.bedtimeCurfew ?? '20:00';
            const pMsg = policyKid.screenTimeLockMessage || 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
            const policyKey = (h) => JSON.stringify([h.screenTimeRate ?? 2, h.dailyMaxScreenTime ?? 60, h.bedtimeCurfew ?? '20:00', h.screenTimeLockMessage || '']);
            const kidsDiffer = selectedScreenTimeKidId === 'all' && heroes.length > 1 && new Set(heroes.map(policyKey)).size > 1;
            const rateOptions = [
              { v: 1, label: '1 Point ⭐ = 1 Minute' },
              { v: 2, label: '1 Point ⭐ = 2 Minutes (Recommended)' },
              { v: 3, label: '1 Point ⭐ = 3 Minutes' },
              { v: 5, label: '1 Point ⭐ = 5 Minutes' }
            ];
            const capOptions = [0, 15, 30, 45, 60, 90, 120, 240];
            if (!capOptions.includes(Number(pCap))) capOptions.push(Number(pCap));
            capOptions.sort((a, b) => a - b);
            return `
          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
            <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
              <div class="flex items-center gap-2">
                <span class="material-symbols-outlined text-secondary text-2xl">tune</span>
                <h3 class="font-headline text-base font-black text-inverse-surface">Screen Time Governance Settings</h3>
              </div>
              <span class="text-xs font-bold text-on-surface-variant">Applies to: ${selectedScreenTimeKidId === 'all' ? 'All Kids' : escapeHtml(heroes.find(h => h.id === selectedScreenTimeKidId)?.name || 'Selected Kid')}</span>
            </div>
            ${kidsDiffer ? `<p class="text-[11px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">Kids have different settings. Showing ${escapeHtml(policyKid.name || 'the first kid')}'s. Saving applies these values to all kids.</p>` : ''}

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <!-- Conversion Rate -->
              <div class="flex flex-col gap-1.5">
                <label for="screentime-rate-select" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                  <span class="material-symbols-outlined text-sm text-tertiary">star</span>
                  Conversion Rate (Minutes per Point)
                </label>
                <select data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-rate-select" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary outline-hidden">
                  ${rateOptions.map((o) => `<option value="${o.v}" ${Number(pRate) === o.v ? 'selected' : ''}>${o.label}</option>`).join('')}
                </select>
              </div>

              <!-- Daily Maximum Cap -->
              <div class="flex flex-col gap-1.5">
                <label for="screentime-cap-select" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                  <span class="material-symbols-outlined text-sm text-sky-400">timer</span>
                  Daily Maximum Cap
                </label>
                <select data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-cap-select" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary outline-hidden">
                  ${capOptions.map((c) => `<option value="${c}" ${Number(pCap) === c ? 'selected' : ''}>${c === 0 ? 'No screen time (0 min)' : `${c} Minutes / Day${c === 60 ? ' (Recommended)' : ''}`}</option>`).join('')}
                </select>
              </div>
            </div>

            <!-- Co-Located Bedtime Schedule Card (Bedtime Curfew Lock + Rex Bedtime Hour) -->
            <div id="bedtime-schedule-card" class="bg-surface-container-high rounded-2xl p-4 sm:p-5 border-2 border-amber-500/30 flex flex-col gap-4">
              <div class="flex items-center gap-2 border-b border-surface-container-highest pb-2.5">
                <span class="material-symbols-outlined text-amber-400 text-xl">bedtime</span>
                <div>
                  <h4 class="font-headline text-sm font-black text-inverse-surface">Bedtime Schedule</h4>
                  <p class="text-[11px] text-on-surface-variant font-medium">Configure screen curfew lock and Rex companion bedtime together in one place.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- Bedtime Curfew Lock -->
                <div class="flex flex-col gap-1.5 bg-surface-container rounded-xl p-3.5 border border-surface-container-highest">
                  <label for="screentime-curfew-input" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                    <span class="material-symbols-outlined text-sm text-amber-400">bedtime</span>
                    Bedtime Curfew Lock
                  </label>
                  <input type="time" data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-curfew-input" value="${escapeHtml(pCurfew || '20:00')}" ${pCurfew === '' ? 'disabled' : ''} class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-primary outline-hidden ${pCurfew === '' ? 'opacity-50' : ''}" />
                  <label class="flex items-center gap-1.5 text-[11px] font-bold text-on-surface-variant cursor-pointer">
                    <input type="checkbox" data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-curfew-off" ${pCurfew === '' ? 'checked' : ''} class="accent-amber-400" />
                    No curfew
                  </label>
                </div>

                <!-- Rex Bedtime Hour -->
                <div class="flex flex-col gap-1.5 bg-surface-container rounded-xl p-3.5 border border-surface-container-highest">
                  <label class="text-xs font-black text-inverse-surface flex items-center justify-between">
                    <span>🌙 Rex Bedtime Hour</span>
                    <span class="text-[10px] font-bold text-secondary">${settings.bedtimeHour || 20}:00 (${(settings.bedtimeHour || 20) > 12 ? (settings.bedtimeHour || 20) - 12 + ' PM' : (settings.bedtimeHour || 20) + ' AM'})</span>
                  </label>
                  <div class="grid grid-cols-4 gap-2">
                    ${[19, 20, 21, 22].map((hour) => {
                      const isSelected = (settings.bedtimeHour ?? 20) === hour;
                      const label = hour === 19 ? '7 PM' : hour === 20 ? '8 PM' : hour === 21 ? '9 PM' : '10 PM';
                      return `
                      <button type="button" data-companion-bedtime="${hour}" class="companion-bedtime-btn py-2 px-1 rounded-xl text-xs font-headline font-black transition-all border ${
                        isSelected
                          ? 'bg-secondary text-on-secondary border-secondary-container shadow-xs'
                          : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                      }">
                        ${label}
                      </button>
                    `;
                    }).join('')}
                  </div>
                  <span class="text-[10px] text-on-surface-variant">After this hour, Rex rests in his cave until morning.</span>
                </div>
              </div>
            </div>

            <!-- Gentle Rex Bedtime/Curfew Message -->
            <div class="flex flex-col gap-1.5">
              <label for="screentime-lockout-msg" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                <span class="material-symbols-outlined text-sm text-primary">chat_bubble</span>
                Rex Gentle Curfew & Pause Message (Shown to Child)
              </label>
              <input type="text" data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-lockout-msg" maxlength="160" value="${escapeHtml(pMsg)}" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3.5 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary outline-hidden" />
            </div>

            <div class="flex items-center justify-end gap-3 pt-2">
              <span id="screentime-save-feedback" role="status" class="text-[11px] font-bold text-primary hidden"></span>
              <button id="screentime-save-settings-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-6 py-2.5 rounded-xl chunky-btn-sm active:scale-95 shadow-xs flex items-center gap-1.5 hover:brightness-110">
                <span class="material-symbols-outlined text-sm">save</span>
                <span>Save Screen Time Policy</span>
              </button>
            </div>
          </div>`;
          })()}

        </section>
      `
          : ''
      }

      <!-- TAB: 4-Pillar Weekly AI Developmental Growth Reports -->
      ${
        activeAdminTab === 'reports'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in printable-report-area">
          ${renderWeeklyReportCard()}
          
          <!-- Header Banner -->
          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/40 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3.5">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/30 flex items-center justify-center text-2xl shadow-sm shrink-0">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">psychology</span>
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Weekly AI Developmental Summaries</h2>
                  <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2 py-0.5 rounded-full border border-primary/40">Gemini 2.5 Flash</span>
                </div>
                <p class="text-xs text-on-surface-variant font-bold">Holistic 4-pillar evaluation: Independence, Cognitive Milestones, Emotional Wellness & Parenting Advice</p>
              </div>
            </div>

            <div class="flex items-center gap-2 w-full sm:w-auto">
              <button id="report-regenerate-btn" class="flex-1 sm:flex-none bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm border border-primary-container shadow-xs flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95">
                <span class="material-symbols-outlined text-sm ${isLoadingReport ? 'animate-spin' : ''}">refresh</span>
                <span>${isLoadingReport ? 'Analyzing...' : 'Regenerate Analysis'}</span>
              </button>
              <button id="report-print-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-xl border border-surface-container-highest active:scale-95 flex items-center gap-1" title="Export or print report">
                <span class="material-symbols-outlined text-sm">print</span>
                <span>Print / Export</span>
              </button>
            </div>
          </div>

          <!-- Controls: Kid Selector & Week Selector -->
          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <!-- Multi-Kid Pills -->
            <div id="report-kid-pill-bar" class="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar w-full sm:w-auto">
              <button data-report-kid="all" class="report-kid-pill shrink-0 px-4 py-2 rounded-2xl text-xs font-headline font-black transition-all ${
                selectedReportKidId === 'all'
                  ? 'bg-primary text-on-primary chunky-btn-sm shadow-xs'
                  : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
              }">
                👨‍👩‍👧‍👦 All Kids
              </button>
              ${heroes
                .map(
                  (h) => `
                <button data-report-kid="${h.id}" class="report-kid-pill shrink-0 px-4 py-2 rounded-2xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
                  selectedReportKidId === h.id
                    ? 'bg-primary text-on-primary chunky-btn-sm shadow-xs'
                    : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                }">
                  ${renderAccessibleImage({
                    src: h.avatar,
                    fallbackSrc: KID_AVATARS[0].url,
                    decorative: true,
                    className: 'w-5 h-5 rounded-full object-cover border border-white/40'
                  })}
                  <span>${escapeHtml(h.name)}</span>
                </button>
              `
                )
                .join('')}
            </div>

            <!-- Week Selector -->
            ${renderFormField({
              id: 'report-week-select',
              label: 'Timeframe:',
              labelClass: 'text-xs font-bold text-on-surface-variant',
              wrapperClass: 'flex items-center gap-2 self-end sm:self-auto',
              controlHtml: `<select id="report-week-select" class="bg-surface-container border border-surface-container-highest rounded-xl px-3 py-1.5 text-xs font-bold text-inverse-surface outline-hidden">
                <option value="0" ${selectedReportWeekOffset === 0 ? 'selected' : ''}>This Week (Current)</option>
                <option value="1" ${selectedReportWeekOffset === 1 ? 'selected' : ''}>Last Week</option>
                <option value="2" ${selectedReportWeekOffset === 2 ? 'selected' : ''}>2 Weeks Ago</option>
              </select>`
            })}
          </div>

          <!-- 4 Pillars Cards & Per-Child Journey Steering Sidebar -->
          ${(() => {
            const reportHero = selectedReportKidId === 'all' ? null : heroes.find((h) => h.id === selectedReportKidId);
            const reportPetId = String(reportHero?.activePetId || '1');
            const reportPetStats = reportHero?.petStatsMap?.[reportPetId] || state.petStatsMap?.[reportPetId] || {};

            const report = currentDevelopmentalReport || aiDevelopmentalReportService.buildLocalWeeklyReport({
              state,
              hero: reportHero,
              heroes,
              completionLogs,
              movementSessionHistory: state.movementSessionHistory || [],
              pendingApprovals: pending,
              petStats: reportPetStats,
              weekOffset: selectedReportWeekOffset
            });

            const draft = reportHero ? getOrInitSteeringDraft(reportHero, settings) : null;
            const suggestedHabits = Array.isArray(report.habitFocusAreas) ? report.habitFocusAreas : [];
            const suggestedSlugs = new Set(suggestedHabits.map((h) => h?.slug).filter(Boolean));
            const rewardAlreadyAdded = isRewardInHeroShop(report.recommendedReward, realLifeRewards);

            // Build per-child focus habit chip list (standard options + any active/suggested valid slugs)
            const habitOptionsMap = new Map(HERO_FOCUS_HABIT_OPTIONS.map((opt) => [opt.id, opt]));
            for (const slug of [...(draft?.focusHabits || []), ...suggestedSlugs]) {
              if (slug && !habitOptionsMap.has(slug)) {
                habitOptionsMap.set(slug, { id: slug, label: formatFocusHabitLabel(slug), emoji: '✨' });
              }
            }
            const allHabitOptions = Array.from(habitOptionsMap.values());

            return `
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <!-- Left Column (~65%): Summary Banner, 2x2 Pillar Cards & Recommended Reward Strip -->
              <div class="lg:col-span-8 flex flex-col gap-4">
                <!-- Compact Summary Banner -->
                <div class="bg-surface-container rounded-2xl px-5 py-4 border border-surface-container-highest card-shadow flex flex-wrap items-center justify-between gap-3">
                  <div class="flex items-center gap-3 min-w-0">
                    <span class="w-2.5 h-2.5 rounded-full shrink-0 ${report.isEmpty ? 'bg-on-surface-variant' : 'bg-primary'}"></span>
                    <div class="min-w-0">
                      <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface truncate">
                        ${escapeHtml(report.childName)} — ${escapeHtml(report.overallRating)}${report.isEmpty ? '' : ` (${report.consistencyScore}% Consistency)`}
                      </h3>
                      <p class="text-[11px] text-on-surface-variant font-bold">${escapeHtml(report.weekLabel)} • ${escapeHtml(report.weekKey)} • Verified from 7-day logs</p>
                    </div>
                  </div>

                  <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-black border ${
                    report.isEmpty
                      ? 'bg-surface-container-low border-surface-container-highest text-on-surface-variant'
                      : 'bg-primary/10 border-primary/40 text-primary'
                  }">
                    <span class="material-symbols-outlined text-sm">${report.isEmpty ? 'hourglass_empty' : 'verified'}</span>
                    <span>${report.isEmpty ? 'No Activity Yet' : `${report.consistencyScore}% Consistency`}</span>
                  </span>
                </div>

                ${report.isEmpty ? `
                  <div id="report-empty-state" class="bg-surface-container-low border border-dashed border-surface-container-highest rounded-2xl p-4 flex items-start gap-3">
                    <span class="material-symbols-outlined text-on-surface-variant text-xl shrink-0">info</span>
                    <div class="text-xs text-on-surface-variant font-semibold leading-relaxed">
                      <span class="font-black text-inverse-surface block mb-0.5">Quiet week so far for ${escapeHtml(report.childName)}</span>
                      Zero routines, brushing battles, reading sessions, or workouts were logged in this 7-day window. All counts below reflect real logs — use the Journey Steering panel to pick focus habits and adventure interests for next week.
                    </div>
                  </div>
                ` : ''}

                <!-- 2x2 Grid of 4-Pillar Developmental Cards -->
                <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                  ${report.pillars.map((pillar) => {
                    const isWellness = pillar.id === 'pillar_emotional';
                    const isCoaching = pillar.id === 'pillar_actionable';
                    const iconWrapClass = isWellness
                      ? 'bg-secondary/15 text-secondary border-secondary/30'
                      : isCoaching
                        ? 'bg-tertiary/15 text-tertiary border-tertiary/30'
                        : 'bg-primary/15 text-primary border-primary/30';
                    const badgeClass = isWellness
                      ? 'bg-surface-container-low text-secondary border-secondary/30'
                      : isCoaching
                        ? 'bg-surface-container-low text-tertiary border-tertiary/30'
                        : 'bg-surface-container-low text-primary border-primary/30';
                    return `
                    <article class="bg-surface-container rounded-2xl p-5 border border-surface-container-highest card-shadow flex flex-col justify-between gap-4">
                      <div class="flex flex-col gap-3">
                        <div class="flex items-center justify-between gap-2">
                          <div class="flex items-center gap-2.5 min-w-0">
                            <div class="w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${iconWrapClass}">
                              <span class="material-symbols-outlined text-lg">${pillar.icon}</span>
                            </div>
                            <h4 class="font-headline text-sm font-black text-inverse-surface truncate">${escapeHtml(pillar.name)}</h4>
                          </div>
                          <span class="text-[10px] font-black px-2.5 py-0.5 rounded-full border shrink-0 ${badgeClass}">
                            ${escapeHtml(pillar.status)}
                          </span>
                        </div>

                        ${pillar.metrics ? `
                          <div class="grid ${pillar.metrics.length === 2 ? 'grid-cols-2' : 'grid-cols-3'} gap-2.5">
                            ${pillar.metrics.map((m, idx) => `
                              <div class="bg-surface-container-low border border-surface-container-highest rounded-xl p-3">
                                <p class="font-headline text-lg font-black whitespace-nowrap ${
                                  isWellness && idx === 0 ? 'text-primary' : isWellness && idx === 2 ? 'text-secondary' : 'text-inverse-surface'
                                }">${escapeHtml(m.value)}</p>
                                <p class="text-[11px] text-on-surface-variant font-semibold mt-0.5 leading-tight">${escapeHtml(m.label)}</p>
                              </div>
                            `).join('')}
                          </div>
                        ` : ''}

                        ${isCoaching ? `
                          <div class="bg-surface-container-low border border-surface-container-highest rounded-xl p-3.5 flex flex-col gap-2">
                            <p class="text-xs font-bold text-inverse-surface leading-relaxed">${escapeHtml(pillar.summary)}</p>
                            ${Array.isArray(pillar.recommendations) && pillar.recommendations.length > 0 ? `
                              <p class="text-[11px] text-on-surface-variant font-medium leading-relaxed">${escapeHtml(pillar.recommendations[0])}</p>
                            ` : ''}
                            ${suggestedHabits.length > 0 ? `
                              <div class="pt-1.5 border-t border-surface-container-highest flex flex-wrap items-center gap-1.5">
                                <span class="text-[10px] font-black uppercase text-tertiary mr-1">Focus Next:</span>
                                ${suggestedHabits.map((item) => {
                                  const slug = item.slug;
                                  const alreadyActive = Boolean(slug && draft?.focusHabits?.includes(slug));
                                  return `
                                    <button
                                      type="button"
                                      class="report-apply-suggested-habit-btn px-2.5 py-1 rounded-full text-[11px] font-bold border transition-all ${
                                        alreadyActive
                                          ? 'bg-primary/20 border-primary text-primary'
                                          : 'bg-surface-container border-tertiary/40 text-tertiary hover:bg-tertiary/10'
                                      }"
                                      data-habit-slug="${escapeHtml(slug || '')}"
                                      ${!reportHero || !slug ? 'disabled' : ''}
                                      title="${reportHero ? `Apply to ${escapeHtml(reportHero.name)}'s Focus Habits` : 'Select a child above to apply'}"
                                    >
                                      ${escapeHtml(formatFocusHabitLabel(slug) || item.label)} ${alreadyActive ? '✓' : '+ Apply'}
                                    </button>
                                  `;
                                }).join('')}
                              </div>
                            ` : ''}
                          </div>
                        ` : `
                          <p class="text-[11px] text-on-surface-variant font-medium leading-relaxed">${escapeHtml(pillar.summary)}</p>
                        `}
                      </div>
                    </article>
                    `;
                  }).join('')}
                </div>

                <!-- Recommended Reward Strip -->
                ${report.recommendedReward ? `
                  <div class="bg-surface-container border border-secondary/40 rounded-2xl px-5 py-4 flex flex-wrap items-center justify-between gap-3 card-shadow">
                    <div class="flex items-center gap-3.5 min-w-0">
                      <div class="w-10 h-10 rounded-xl bg-secondary/15 border border-secondary/30 flex items-center justify-center shrink-0">
                        <span class="material-symbols-outlined text-secondary text-xl">camping</span>
                      </div>
                      <div class="min-w-0">
                        <p class="text-[10px] font-black uppercase tracking-wider text-secondary">Recommended Reward</p>
                        <p class="font-headline text-sm sm:text-base font-black text-inverse-surface truncate">${escapeHtml(report.recommendedReward)}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      id="report-add-reward-btn"
                      data-reward-title="${escapeHtml(report.recommendedReward)}"
                      ${rewardAlreadyAdded ? 'disabled' : ''}
                      class="px-4 py-2 rounded-xl font-headline text-xs font-black transition-all flex items-center gap-1.5 ${
                        rewardAlreadyAdded
                          ? 'bg-primary/20 text-primary border border-primary/40 cursor-default'
                          : 'bg-secondary text-on-secondary hover:brightness-110 active:scale-95 chunky-btn-sm'
                      }"
                    >
                      <span class="material-symbols-outlined text-base">${rewardAlreadyAdded ? 'check_circle' : 'add_shopping_cart'}</span>
                      <span>${rewardAlreadyAdded ? 'Added to Hero Shop' : 'Add to Hero Shop'}</span>
                    </button>
                  </div>
                ` : ''}
              </div>

              <!-- Right Column (~35%): Per-Child Journey Steering Sidebar -->
              <aside class="lg:col-span-4">
                <div id="journey-steering-panel" class="bg-surface-container border border-surface-container-highest border-t-4 border-t-primary rounded-2xl p-5 flex flex-col gap-5 card-shadow">
                  ${!reportHero ? `
                    <div class="flex flex-col gap-3">
                      <div class="flex items-center gap-2.5">
                        <div class="w-10 h-10 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
                          <span class="material-symbols-outlined">tune</span>
                        </div>
                        <div>
                          <h3 class="font-headline text-base font-black text-inverse-surface">Steer a Child's Journey</h3>
                          <p class="text-[11px] text-on-surface-variant font-bold">Personalize Rex coaching per child</p>
                        </div>
                      </div>
                      <p class="text-xs text-on-surface-variant font-medium leading-relaxed">
                        Select an individual child below to tune their Focus Habits, Learning Level, Reading Level, and Adventure Interests without changing siblings' settings.
                      </p>
                      <div class="flex flex-wrap gap-2 pt-1">
                        ${heroes.map((h) => `
                          <button type="button" data-report-kid="${escapeHtml(h.id)}" class="report-kid-pill flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface-container-low border border-surface-container-highest hover:border-primary text-xs font-headline font-black text-inverse-surface transition-all">
                            <img src="${escapeHtml(safeImageUrl(h.avatar, KID_AVATARS[0].url))}" alt="" class="w-5 h-5 rounded-full object-cover" />
                            <span>Steer ${escapeHtml(h.name)}</span>
                          </button>
                        `).join('')}
                      </div>
                    </div>
                  ` : `
                    <!-- Header with Child Avatar Badge -->
                    <div class="flex items-center gap-3 pb-3 border-b border-surface-container-highest">
                      <img
                        src="${escapeHtml(safeImageUrl(reportHero.avatar, KID_AVATARS[0].url))}"
                        alt="${escapeHtml(reportHero.name)}"
                        class="w-10 h-10 rounded-full object-cover border-2 border-primary shrink-0"
                      />
                      <div class="min-w-0">
                        <h3 class="font-headline text-base font-black text-inverse-surface truncate">Steer ${escapeHtml(reportHero.name)}'s Journey</h3>
                        <p class="text-[11px] text-on-surface-variant font-bold">Personalize pace &amp; focus</p>
                      </div>
                    </div>

                    <!-- 1. Per-Child Focus Habits (Rex Coaching) -->
                    <div class="flex flex-col gap-2">
                      <div class="flex items-center justify-between">
                        <h4 class="text-xs font-black text-inverse-surface">Per-Child Focus Habits (Rex Coaching)</h4>
                        <span class="text-[10px] font-bold text-on-surface-variant">${draft.focusHabits.length}/${MAX_HERO_FOCUS_HABITS}</span>
                      </div>
                      <div class="flex flex-wrap gap-2" id="steering-focus-habits-group">
                        ${allHabitOptions.map((opt) => {
                          const isActive = draft.focusHabits.includes(opt.id);
                          const isSuggested = !isActive && suggestedSlugs.has(opt.id);
                          return `
                            <button
                              type="button"
                              class="steering-habit-chip px-3 py-1.5 rounded-full text-[11px] font-bold border flex items-center gap-1.5 transition-all ${
                                isActive
                                  ? 'bg-primary/20 border-primary text-primary'
                                  : isSuggested
                                    ? 'bg-surface-container-low border-tertiary/40 text-tertiary hover:bg-tertiary/10'
                                    : 'bg-surface-container-low border-surface-container-highest text-on-surface-variant hover:text-inverse-surface'
                              }"
                              data-habit-slug="${escapeHtml(opt.id)}"
                              data-active="${isActive ? 'true' : 'false'}"
                            >
                              <span>${escapeHtml(opt.label)}</span>
                              ${isActive ? '<span>✓</span>' : (isSuggested ? '<span>+ Suggested</span>' : '')}
                            </button>
                          `;
                        }).join('')}
                      </div>
                      <p class="text-[11px] text-on-surface-variant font-medium">
                        Applies to ${escapeHtml(reportHero.name)} only${draft.hasExplicitFocusHabits ? '' : ' • starts from household defaults'}
                      </p>
                    </div>

                    <!-- 2. Learning Level (gameDifficulty) -->
                    <div class="flex flex-col gap-2">
                      <h4 class="text-xs font-black text-inverse-surface">Learning Level</h4>
                      <div class="grid grid-cols-3 gap-1.5 bg-surface-container-low p-1 rounded-xl border border-surface-container-highest">
                        ${[
                          { id: 'easy', label: 'Easy' },
                          { id: 'medium', label: 'Medium' },
                          { id: 'hard', label: 'Hard' }
                        ].map((lvl) => `
                          <button
                            type="button"
                            class="steering-difficulty-btn py-1.5 rounded-lg text-xs font-black transition-all ${
                              draft.gameDifficulty === lvl.id
                                ? 'bg-primary text-on-primary shadow-xs'
                                : 'text-on-surface-variant hover:text-inverse-surface'
                            }"
                            data-difficulty="${lvl.id}"
                          >${lvl.label}</button>
                        `).join('')}
                      </div>
                    </div>

                    <!-- 3. Reading Level (readingLevel) -->
                    <div class="flex flex-col gap-2">
                      <h4 class="text-xs font-black text-inverse-surface">Reading Level</h4>
                      <div class="grid grid-cols-3 gap-1.5 bg-surface-container-low p-1 rounded-xl border border-surface-container-highest">
                        ${READING_LEVEL_OPTIONS.map((lvl) => `
                          <button
                            type="button"
                            class="steering-reading-btn py-1.5 rounded-lg text-xs font-black transition-all ${
                              draft.readingLevel === lvl.id
                                ? 'bg-primary text-on-primary shadow-xs'
                                : 'text-on-surface-variant hover:text-inverse-surface'
                            }"
                            data-reading-level="${lvl.id}"
                          >${lvl.label}</button>
                        `).join('')}
                      </div>
                    </div>

                    <!-- 4. Adventure Interests -->
                    <div class="flex flex-col gap-2">
                      <div class="flex items-center justify-between">
                        <h4 class="text-xs font-black text-inverse-surface">Adventure Interests</h4>
                        <span class="text-[10px] font-bold text-on-surface-variant">${draft.interests.length}/${MAX_HERO_INTERESTS}</span>
                      </div>
                      <div class="flex flex-wrap gap-2" id="steering-interests-container">
                        ${draft.interests.length === 0
                          ? `<span class="text-[11px] text-on-surface-variant italic">No interests added yet (e.g. Dinosaurs, Space, Soccer)</span>`
                          : draft.interests.map((tag) => `
                            <span class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-surface-container-low border border-surface-container-highest text-xs font-bold text-inverse-surface">
                              <span>${escapeHtml(tag)}</span>
                              <button type="button" class="steering-remove-interest-btn text-on-surface-variant hover:text-error leading-none" data-interest="${escapeHtml(tag)}" aria-label="Remove ${escapeHtml(tag)}">×</button>
                            </span>
                          `).join('')}
                      </div>
                      <div class="flex items-center gap-2">
                        <input
                          id="steering-add-interest-input"
                          type="text"
                          aria-label="Add adventure interest"
                          maxlength="${MAX_HERO_INTEREST_LENGTH}"
                          placeholder="+ Add interest"
                          ${draft.interests.length >= MAX_HERO_INTERESTS ? 'disabled' : ''}
                          class="flex-1 bg-surface-container-low border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface placeholder:text-on-surface-variant focus:outline-hidden focus:border-primary"
                        />
                        <button
                          type="button"
                          id="steering-add-interest-btn"
                          ${draft.interests.length >= MAX_HERO_INTERESTS ? 'disabled' : ''}
                          class="px-3 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-xs font-black text-inverse-surface"
                        >Add</button>
                      </div>
                    </div>

                    <!-- Save & Sync CTA -->
                    <div class="flex flex-col gap-1.5 pt-1">
                      <button
                        type="button"
                        id="steering-save-journey-btn"
                        data-hero-id="${escapeHtml(reportHero.id)}"
                        class="w-full py-2.5 px-4 rounded-xl bg-primary text-on-primary font-headline text-xs font-black hover:brightness-110 active:scale-95 transition-all chunky-btn-sm flex items-center justify-center gap-1.5"
                      >
                        <span class="material-symbols-outlined text-base">sync</span>
                        <span>Save &amp; Sync ${escapeHtml(reportHero.name)}'s Journey</span>
                      </button>
                      <span id="steering-save-feedback" class="text-[11px] font-bold text-primary text-center min-h-4">${escapeHtml(steeringSaveFeedback)}</span>
                    </div>
                  `}
                </div>
              </aside>
            </div>
            `;
          })()}

        </section>
      `
          : ''
      }

      <!-- TAB: Kids Roster & Household Management -->
      ${
        activeAdminTab === 'kids'
          ? `
        <section class="flex flex-col gap-5 animate-fade-in">
          <!-- Kids Adventurers Roster Header (at top for quick mobile access) -->
          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                <span class="material-symbols-outlined text-primary">diversity_1</span>
                Children & Adventurer Profiles (${heroes.length})
              </h2>
              <p class="text-xs text-on-surface-variant font-bold">Manage each child's name, role, avatar, learning difficulty, and reward balances.</p>
            </div>

            <button id="admin-open-add-kid-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn border-primary-container flex items-center gap-1.5 active:scale-95 hover:brightness-110 shadow-sm">
              <span class="material-symbols-outlined text-base">person_add</span>
              Add New Kid
            </button>
          </div>

          <!-- Kids Grid -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            ${heroes.map(h => {
              const isActiveHero = state.selectedHero.id === h.id;
              const kidDiff = h.gameDifficulty || 'medium';
              return `
                <div class="bg-surface-container rounded-3xl p-5 border-2 ${isActiveHero ? 'border-primary shadow-[0_0_20px_rgba(84,233,138,0.25)] ring-2 ring-primary/40' : 'border-surface-container-highest'} card-shadow flex flex-col justify-between gap-4 transition-all">
                  
                  <!-- Top: Avatar & Info -->
                  <div class="flex items-start gap-3.5">
                    <div class="relative shrink-0">
                      <div class="w-14 h-14 rounded-full overflow-hidden border-3 border-primary bg-surface-variant flex items-center justify-center shadow-inner">
                        <img class="w-full h-full object-cover" src="${escapeHtml(safeImageUrl(h.avatar, KID_AVATARS[0].url))}" alt="${escapeHtml(h.name)}" />
                      </div>
                      ${isActiveHero ? `
                        <div class="absolute -bottom-1 -right-1 bg-primary text-on-primary text-[8px] font-black uppercase px-1.5 py-0.5 rounded-full shadow-sm">
                          Active
                        </div>
                      ` : ''}
                    </div>

                    <div class="flex flex-col flex-1 min-w-0">
                      <div class="flex items-center justify-between gap-1">
                        <h3 class="font-headline text-base font-black text-inverse-surface truncate">${escapeHtml(h.name)}</h3>
                        <span class="text-[9px] font-black uppercase px-2 py-0.5 rounded-md ${
                          kidDiff === 'easy' ? 'bg-primary/20 text-primary border border-primary/40' :
                          kidDiff === 'hard' ? 'bg-error/20 text-error border border-error/40' :
                          'bg-secondary/20 text-secondary border border-secondary/40'
                        }">
                          ${kidDiff === 'easy' ? '🟢 Toddler' : kidDiff === 'hard' ? '🔵 Hard' : '🟡 Medium'}
                        </span>
                      </div>
                      <span class="text-xs text-on-surface-variant font-bold truncate">${escapeHtml(h.role)}</span>
                      <span class="text-[10px] text-primary font-black mt-0.5">Level ${h.level} • ${h.streak || 1} Day Streak</span>
                    </div>
                  </div>

                  <!-- Middle: Coins & Points Stats -->
                  <div class="bg-surface-container-high rounded-2xl p-3 flex items-center justify-between border border-surface-container-highest text-xs font-black">
                    <div class="flex items-center gap-1.5 text-secondary">
                      <span class="material-symbols-outlined text-base" style="font-variation-settings: 'FILL' 1;">monetization_on</span>
                      <span>${(h.coins || 0).toLocaleString()} Tokens</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-tertiary">
                      <span class="material-symbols-outlined text-base">star</span>
                      <span>${h.points || 0} Points</span>
                    </div>
                  </div>

                  <!-- Bottom: Actions -->
                  <div class="pt-2 border-t border-surface-container-highest flex items-center justify-between gap-2">
                    ${isActiveHero ? `
                      <span class="text-primary text-xs font-black flex items-center gap-1">
                        <span class="material-symbols-outlined text-sm">check_circle</span> Currently Playing
                      </span>
                    ` : `
                      <button data-switch-hero-id="${h.id}" class="admin-switch-hero-btn bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-[11px] font-black px-3 py-1.5 rounded-xl chunky-btn-sm active:scale-95">
                        Set Active
                      </button>
                    `}

                    <div class="flex items-center gap-1">
                      <button data-kid-id="${h.id}" class="admin-edit-kid-btn bg-surface-container-high hover:bg-surface-bright text-secondary font-headline text-xs font-black px-3 py-1.5 rounded-xl border border-surface-container-highest flex items-center gap-1 active:scale-95" title="Edit Kid Profile">
                        <span class="material-symbols-outlined text-sm">edit</span>
                        Edit
                      </button>
                      <button data-kid-id="${h.id}" class="admin-delete-kid-btn bg-surface-container-high hover:bg-error/20 text-error font-headline text-xs font-black px-2.5 py-1.5 rounded-xl border border-surface-container-highest flex items-center gap-1 active:scale-95" title="Delete Kid Profile">
                        <span class="material-symbols-outlined text-sm">delete</span>
                      </button>
                    </div>
                  </div>

                </div>
              `;
            }).join('')}
          </div>

          <!-- Collapsed Household & Devices Accordion -->
          <div class="bg-surface-container/80 rounded-3xl border-2 border-surface-container-highest overflow-hidden">
            <div class="px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
              <button id="admin-household-devices-toggle" type="button" aria-expanded="${isHouseholdDevicesExpanded ? 'true' : 'false'}" class="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-3 text-left hover:bg-surface-bright/40 rounded-2xl px-1.5 py-1 transition-colors">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-9 h-9 rounded-xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center shrink-0">
                    <span class="material-symbols-outlined text-lg" style="font-variation-settings: 'FILL' 1;">home</span>
                  </div>
                  <div class="min-w-0">
                    <h3 class="font-headline text-sm sm:text-base font-black text-inverse-surface truncate">Household &amp; Devices</h3>
                    <p class="text-[11px] text-on-surface-variant font-bold truncate">${escapeHtml(state.household.name)} • Code ${state.household.syncCode} • ${(state.household.parents || []).length} Admin(s) • ${Object.values(state.devices || {}).filter(d => d && !d.revoked).length || 1} Device(s)</p>
                  </div>
                </div>
                <span class="material-symbols-outlined text-xl text-on-surface-variant transition-transform duration-200 shrink-0 ${isHouseholdDevicesExpanded ? 'rotate-180' : ''}">expand_more</span>
              </button>
              <button id="admin-link-household-btn" type="button" class="shrink-0 min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-3 py-2 rounded-xl border border-surface-container-highest flex items-center gap-1.5 active:scale-95 transition-colors">
                <span class="material-symbols-outlined text-sm">devices</span>
                <span>Device Link</span>
              </button>
            </div>

            ${
              isHouseholdDevicesExpanded
                ? `
            <div class="px-4 pb-5 pt-2 flex flex-col gap-5 border-t border-surface-container-highest/60">
              <!-- Household Management Card -->
              <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div class="flex items-center gap-3.5">
                  <div class="w-12 h-12 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-2xl shadow-sm shrink-0">
                    <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">home</span>
                  </div>
                  <div>
                    <div class="flex items-center gap-2 flex-wrap">
                      <h2 class="font-headline text-lg font-black text-inverse-surface">${escapeHtml(state.household.name)}</h2>
                      <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2 py-0.5 rounded-md border border-primary/30">Active</span>
                      ${(() => {
                        const syncHealth = store.getSyncHealth ? store.getSyncHealth() : { mode: 'local' };
                        if (syncHealth.mode === 'error') {
                          const code = escapeHtml(syncHealth.lastErrorCode || syncHealth.error || 'unknown');
                          return `<span id="admin-sync-health-badge" class="bg-error/20 text-error text-[10px] font-black px-2 py-0.5 rounded-md border border-error/30" title="Last cloud push error">Sync error: ${code}${syncHealth.retrying ? ' (retrying)' : ''}</span>`;
                        }
                        if (syncHealth.mode === 'paused') {
                          return `<span id="admin-sync-health-badge" class="bg-tertiary/20 text-tertiary text-[10px] font-black px-2 py-0.5 rounded-md border border-tertiary/30">Sync paused: quota</span>`;
                        }
                        if (syncHealth.mode === 'ok') {
                          return `<span id="admin-sync-health-badge" class="bg-primary/15 text-primary text-[10px] font-bold px-2 py-0.5 rounded-md border border-primary/25">${escapeHtml(state.household?.lastSync || 'Synced just now')}</span>`;
                        }
                        return '';
                      })()}
                    </div>
                    <p class="text-xs text-on-surface-variant font-bold mt-0.5">
                      Sync Code: <span class="text-secondary font-black tracking-wider">${state.household.syncCode}</span> • ${state.household.linkedDevices || 1} Device(s) Linked
                    </p>
                  </div>
                </div>

                <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                  <button id="admin-create-household-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm border-secondary-container flex items-center gap-1.5 active:scale-95 hover:brightness-110 shadow-xs">
                    <span class="material-symbols-outlined text-sm">add_home</span>
                    Create New Household
                  </button>
                  <button id="admin-sync-now-btn" class="bg-primary/20 hover:bg-primary/30 text-primary border border-primary/40 font-headline text-xs font-black px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all shadow-xs" title="Perform a real-time data pull to verify device data is synced across all family devices">
                    <span class="material-symbols-outlined text-sm">sync</span>
                    Sync Now
                  </button>
                  <button id="admin-remove-test-data-btn" class="bg-surface-container-high hover:bg-error/20 hover:text-error text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-xl border border-surface-container-highest flex items-center gap-1.5 active:scale-95 transition-colors" title="Remove all default test kids and start with fresh family">
                    <span class="material-symbols-outlined text-sm">mop</span>
                    Remove Test Kids
                  </button>
                  <button id="admin-signout-household-btn" class="bg-error/20 hover:bg-error/30 text-error border border-error/40 font-headline text-xs font-black px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all shadow-xs" title="Disconnect device from household and return to Google sign-in">
                    <span class="material-symbols-outlined text-sm">logout</span>
                    Sign Out / Switch Family
                  </button>
                </div>
              </div>

              <!-- Parent Administrators & Access Control Card -->
              <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
                <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-surface-container-highest pb-3">
                  <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-xl shadow-xs shrink-0">
                      <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">shield_person</span>
                    </div>
                    <div>
                      <div class="flex items-center gap-2">
                        <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Parent Administrators (${(state.household.parents || []).length})</h3>
                        <span class="bg-secondary/20 text-secondary text-[10px] font-black uppercase px-2 py-0.5 rounded-md border border-secondary/30">Admins</span>
                      </div>
                      <p class="text-xs text-on-surface-variant font-bold">Authorized adult users who can approve quests, adjust ⭐ balances, and edit safety settings.</p>
                    </div>
                  </div>

                  <button id="admin-add-parent-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm border-secondary-container flex items-center gap-1.5 active:scale-95 hover:brightness-110 shadow-xs">
                    <span class="material-symbols-outlined text-sm">person_add</span>
                    Add Parent User
                  </button>
                </div>

                <!-- Parents List Grid -->
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${(state.household.parents || []).map((p) => {
                    const isCurrent = (state.household.parentUser?.email && p.email && state.household.parentUser.email.toLowerCase() === p.email.toLowerCase()) || (state.household.parentUser?.uid && p.uid && state.household.parentUser.uid === p.uid);
                    const isOwner = p.role === 'owner';
                    const canRemove = (state.household.parents || []).length > 1;
                    return `
                      <div class="bg-surface-container-high rounded-2xl p-3.5 border-2 border-surface-container-highest flex items-center justify-between gap-3 shadow-inner">
                        <div class="flex items-center gap-2.5 min-w-0">
                          <div class="w-10 h-10 rounded-full bg-secondary text-on-secondary flex items-center justify-center font-black text-sm shrink-0 shadow-xs">
                            ${escapeHtml((p.displayName || p.email || 'P')[0].toUpperCase())}
                          </div>
                          <div class="flex flex-col min-w-0">
                            <div class="flex items-center gap-1.5 flex-wrap">
                              <span class="font-headline text-xs font-black text-inverse-surface truncate">${escapeHtml(p.displayName || 'Parent Admin')}</span>
                              ${isCurrent ? `<span class="bg-primary/20 text-primary text-[9px] font-black px-1.5 py-0.2 rounded border border-primary/40">You</span>` : ''}
                            </div>
                            <span class="text-[10px] text-on-surface-variant truncate">${escapeHtml(p.email || 'Admin')}</span>
                            <span class="text-[9px] font-bold text-secondary uppercase tracking-wider">${isOwner ? '👑 Household Owner' : '🛡️ Co-Parent Admin'}</span>
                          </div>
                        </div>

                        ${canRemove ? `
                          <button data-remove-parent="${p.uid || p.email}" class="remove-parent-btn text-on-surface-variant hover:text-error p-1.5 rounded-lg active:scale-95 transition-colors" title="Remove parent administrator access">
                            <span class="material-symbols-outlined text-base">delete</span>
                          </button>
                        ` : ''}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>

              <!-- Connected Household Devices & Session Management Card -->
              <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
                <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-surface-container-highest pb-3">
                  <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-xl shadow-xs shrink-0">
                      <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">devices</span>
                    </div>
                    <div>
                      <div class="flex items-center gap-2">
                        <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">
                          Connected Household Devices (${Object.values(state.devices || {}).filter(d => d && !d.revoked).length || 1})
                        </h3>
                        <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2 py-0.5 rounded-md border border-primary/30">Live Sync</span>
                      </div>
                      <p class="text-xs text-on-surface-variant font-bold">Review phones and tablets currently logged into this household. Log out any device to require re-entering the household sync code.</p>
                    </div>
                  </div>
                </div>

                <!-- Devices Grid -->
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  ${(() => {
                    const myDeviceId = firestoreSync.getDeviceId ? firestoreSync.getDeviceId() : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : 'this_device');
                    const allDevs = { ...(state.devices || {}) };
                    if (!allDevs[myDeviceId]) {
                      allDevs[myDeviceId] = {
                        deviceId: myDeviceId,
                        name: 'Hero Device (This Device)',
                        lastSeen: new Date().toISOString(),
                        revoked: false
                      };
                    }
                    const devEntries = Object.entries(allDevs);
                    return devEntries.map(([devId, dev]) => {
                      const isThisDevice = devId === myDeviceId;
                      const isRevoked = dev?.revoked === true;
                      const friendlyFallback = isThisDevice ? `${getDeviceFriendlyName()} (This Device)` : getDeviceFriendlyName();
                      const devName = dev?.name || friendlyFallback;
                      const devIcon = dev?.icon || getDeviceIcon(devName);
                      let lastSeenStr = 'Just now';
                      if (dev?.lastSeen) {
                        const diffMs = Date.now() - new Date(dev.lastSeen).getTime();
                        if (!isNaN(diffMs) && diffMs > 0) {
                          const diffSec = Math.floor(diffMs / 1000);
                          if (diffSec < 60) lastSeenStr = 'Just now';
                          else if (diffSec < 3600) lastSeenStr = `${Math.floor(diffSec / 60)}m ago`;
                          else if (diffSec < 86400) lastSeenStr = `${Math.floor(diffSec / 3600)}h ago`;
                          else lastSeenStr = `${Math.floor(diffSec / 86400)}d ago`;
                        }
                      }

                      return `
                        <div class="bg-surface-container-high rounded-2xl p-4 border-2 ${isThisDevice ? 'border-primary/60 shadow-xs ring-1 ring-primary/30' : 'border-surface-container-highest'} flex flex-col justify-between gap-3 shadow-inner">
                          <div class="flex items-start justify-between gap-2 min-w-0">
                            <div class="flex items-center gap-3 min-w-0">
                              <div class="w-10 h-10 rounded-xl ${isThisDevice ? 'bg-primary text-slate-950' : 'bg-surface-container-highest text-on-surface'} flex items-center justify-center text-xl shrink-0 shadow-xs">
                                <span class="material-symbols-outlined">${devIcon}</span>
                              </div>
                              <div class="flex flex-col min-w-0">
                                <div class="flex items-center gap-1.5 flex-wrap">
                                  <span class="font-headline text-xs font-black text-inverse-surface truncate">${escapeHtml(devName)}</span>
                                  ${isThisDevice ? `<span class="bg-primary/20 text-primary text-[9px] font-black px-1.5 py-0.5 rounded border border-primary/40">This Device</span>` : ''}
                                </div>
                                <span class="text-[10px] text-on-surface-variant font-mono truncate" title="${devId}">ID: ${devId.length > 18 ? devId.substring(0, 16) + '…' : devId}</span>
                                <span class="text-[9px] text-on-surface-variant font-bold">Last active: ${lastSeenStr}</span>
                              </div>
                            </div>
                          </div>

                          <div class="flex items-center justify-between pt-2 border-t border-surface-container-highest/60 gap-2">
                            <span class="text-[10px] font-bold ${isRevoked ? 'text-error flex items-center gap-1' : 'text-primary flex items-center gap-1'}">
                              <span class="w-1.5 h-1.5 rounded-full ${isRevoked ? 'bg-error' : 'bg-primary animate-pulse'}"></span>
                              ${isRevoked ? 'Logged Out' : 'Active Session'}
                            </span>

                            <div class="flex items-center gap-1.5">
                              ${!isRevoked ? `
                                <button 
                                  data-revoke-device="${devId}" 
                                  data-device-name="${escapeHtml(devName)}"
                                  class="revoke-device-btn bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-[11px] font-black px-2.5 py-1.5 rounded-lg active:scale-95 transition-all flex items-center gap-1"
                                  title="Log this device out of the household"
                                >
                                  <span class="material-symbols-outlined text-xs">logout</span>
                                  ${isThisDevice ? 'Log Out This Device' : 'Log Out'}
                                </button>
                              ` : `
                                <button 
                                  data-remove-device="${devId}" 
                                  data-device-name="${escapeHtml(devName)}"
                                  class="remove-device-btn text-[10px] text-on-surface-variant hover:text-error font-bold flex items-center gap-1 border border-surface-container-highest px-2 py-1 rounded-lg hover:bg-surface-container-highest transition-all"
                                  title="Remove this device from the list"
                                >
                                  <span class="material-symbols-outlined text-xs">delete</span>
                                  Remove
                                </button>
                              `}
                            </div>
                          </div>
                        </div>
                      `;
                    }).join('');
                  })()}
                </div>
              </div>
            </div>
            `
                : ''
            }
          </div>

        </section>
      `
          : ''
      }

      <!-- TAB 3: Task & Routines Manager (With Add Task Form) -->
      ${
        activeAdminTab === 'tasks'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in">
          <div class="flex justify-between items-center">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                <span class="material-symbols-outlined text-primary">add_task</span>
                Task & Routines Manager
              </h2>
              <p class="text-xs text-on-surface-variant">Create and assign new chores, routines, and daily habits for your kids.</p>
            </div>
          </div>

          <!-- Create New Task Form Card -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary-container card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-base font-black text-primary flex items-center gap-2">
              <span class="material-symbols-outlined">playlist_add</span>
              Add New Task or Habit
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              ${renderFormField({
                id: 'new-task-title',
                label: 'Task / Routine Title',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                wrapperClass: 'sm:col-span-2',
                controlHtml: `<input id="new-task-title" type="text" placeholder="e.g. Put Away Laundry & Clothes" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-primary" />`
              })}

              ${renderFormField({
                id: 'new-task-zone',
                label: 'Zone Assignment',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-task-zone" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-primary">
                  <option value="Task Forest">Task Forest (Scheduled Chores)</option>
                  <option value="Habit Islands">Habit Islands (Daily Habits)</option>
                </select>`
              })}

              <div>
                ${renderFormField({
                  id: 'new-task-time',
                  label: 'Time Window / Schedule',
                  labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                  wrapperClass: null,
                  controlHtml: `<input id="new-task-time" type="text" placeholder="e.g. Afternoon 4:00 PM" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-primary" />`
                })}
                <label class="mt-2 flex items-center gap-2 text-[11px] font-bold text-on-surface-variant cursor-pointer">
                  <input id="new-task-school-days" type="checkbox" class="accent-primary" />
                  🏫 School days only (rests on weekends, holidays and vacations)
                </label>
              </div>

              ${renderFormField({
                id: 'new-task-tokens',
                label: 'Tokens (🪙 Auto-Issued)',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-task-tokens" type="number" value="25" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-secondary focus:outline-hidden focus:border-secondary" />`
              })}

              ${renderFormField({
                id: 'new-task-points',
                label: 'Points (⭐ Parent-Approved)',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-task-points" type="number" value="10" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-tertiary focus:outline-hidden focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-task-desc',
                label: 'Description & Guidance',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                wrapperClass: 'sm:col-span-2 lg:col-span-2',
                controlHtml: `<input id="new-task-desc" type="text" placeholder="e.g. Fold shirts and put socks into drawer neatly." class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-primary" />`
              })}

              ${renderFormField({
                id: 'new-task-icon',
                label: 'Icon Style',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-task-icon" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-primary">
                  <option value="checkroom">👕 Checkroom / Laundry</option>
                  <option value="menu_book">📚 Reading / Homework</option>
                  <option value="toys">🧸 Toys & Blocks</option>
                  <option value="park">🌳 Outdoor Play</option>
                  <option value="pets">🐶 Pet Feeding / Care</option>
                  <option value="music_note">🎵 Music / Instrument</option>
                  <option value="cleaning_services">🧹 Cleaning / Chores</option>
                </select>`
              })}
            </div>

            <button id="admin-create-task-btn" class="bg-primary text-on-primary font-headline text-xs font-black py-3.5 rounded-xl chunky-btn border-primary-container self-end px-8 mt-2 active:scale-95 hover:brightness-110">
              + Add Task to Kid Dashboard
            </button>
          </div>

          <!-- Existing Active Tasks & Chores -->
          <div class="flex flex-col gap-3">
            <h3 class="font-headline text-sm font-black text-inverse-surface">Currently Active Tasks (${habitIslands.length + taskForest.length})</h3>
            
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${[...habitIslands, ...taskForest]
                .map((t) => {
                  return `
                  <div class="bg-surface-container rounded-2xl p-4 border border-surface-container-highest flex items-center justify-between card-shadow">
                    <div class="flex items-center gap-3.5">
                      <div class="flex items-center justify-center w-12 h-12 rounded-xl bg-slate-800 text-emerald-400 border border-slate-700/50 shadow-inner shrink-0">
                        <span class="material-symbols-outlined text-2xl select-none" style="font-variation-settings: 'FILL' 1;">
                          ${t.icon || 'star'}
                        </span>
                      </div>
                      <div class="flex flex-col">
                        <span class="text-xs font-black text-inverse-surface">${escapeHtml(t.title)}</span>
                        <span class="text-[10px] text-on-surface-variant font-bold">${t.zone} • ${t.timeWindow || 'All Day'}</span>
                        ${t.calendarShowOn ? '' : `<button type="button" data-school-days-task-id="${escapeHtml(t.id)}" data-school-days-zone="${escapeHtml(t.zone || 'Task Forest')}" data-school-days-on="${t.schoolDaysOnly ? '1' : '0'}" class="admin-school-days-btn mt-1 self-start text-[10px] font-black px-2 py-0.5 rounded-lg border ${t.schoolDaysOnly ? 'bg-primary/20 border-primary text-primary' : 'border-surface-container-highest text-on-surface-variant'}" title="Rest this chore on weekends and no-school days">🏫 ${t.schoolDaysOnly ? 'School days only' : 'Every day'}</button>`}
                        <div class="flex items-center gap-2 text-[11px] font-black mt-1.5 flex-wrap">
                          <label class="flex items-center gap-1 bg-surface-container-high px-2 py-0.5 rounded-lg border border-surface-container-highest" title="Habit Token Reward (Auto-awarded)">
                            <span class="text-secondary text-xs">🪙</span>
                            <span class="text-[10px] text-on-surface-variant font-bold">Tokens:</span>
                            <input type="number" min="0" max="500" value="${t.id === 'toothbrush_adventure_battle' && state.parentSettings?.toothbrushBattleTokens !== undefined ? state.parentSettings.toothbrushBattleTokens : (t.coins || 0)}" data-task-id="${t.id}" data-task-zone="${t.zone}" class="task-tokens-input w-12 bg-transparent text-secondary font-black text-[11px] text-center focus:outline-hidden border-b border-secondary/40 focus:border-secondary" />
                          </label>
                          <label class="flex items-center gap-1 bg-surface-container-high px-2 py-0.5 rounded-lg border border-surface-container-highest" title="Points (Requires Parent Approval)">
                            <span class="text-tertiary text-xs">⭐</span>
                            <span class="text-[10px] text-on-surface-variant font-bold">Points:</span>
                            <input type="number" min="0" max="500" value="${t.id === 'toothbrush_adventure_battle' && state.parentSettings?.toothbrushBattlePoints !== undefined ? state.parentSettings.toothbrushBattlePoints : (t.points || 0)}" data-task-id="${t.id}" data-task-zone="${t.zone}" class="task-points-input w-12 bg-transparent text-tertiary font-black text-[11px] text-center focus:outline-hidden border-b border-tertiary/40 focus:border-tertiary" />
                          </label>
                        </div>
                      </div>
                    </div>

                    <button data-delete-task-id="${t.id}" data-delete-task-zone="${t.zone}" class="admin-delete-task-btn text-on-surface-variant hover:text-error p-2 rounded-xl border border-transparent hover:border-error/30 transition-colors">
                      <span class="material-symbols-outlined text-lg">delete</span>
                    </button>
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- DOMAIN 3: Rewards & Shop (Merged Real-Life Rewards + Shop Pricing Editor + 3D Studio Launch Card) -->
      ${
        activeAdminDomain === 'rewards' && activeAdminTab !== 'studio'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in">
          <!-- Prominent Open 3D Studio Launch Card -->
          <div id="rewards-studio-launch-card" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container/70 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shrink-0">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">auto_awesome</span>
              </div>
              <div>
                <h2 class="font-headline text-base sm:text-lg font-black text-inverse-surface">3D Studio &amp; AI Crafting</h2>
                <p class="text-xs text-on-surface-variant font-medium">Craft custom 3D gear, weapons, HQ furniture, pet companions, snacks, and secret map stashes in a dedicated creative workspace.</p>
              </div>
            </div>
            <button id="admin-open-studio-card-btn" type="button" class="bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-3 rounded-xl chunky-btn-sm active:scale-95 shadow-sm flex items-center gap-2 shrink-0 hover:brightness-110 min-h-[44px]">
              <span class="material-symbols-outlined text-base">auto_awesome</span>
              <span>Open 3D Studio</span>
            </button>
          </div>

          <div class="flex justify-between items-center">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                <span class="material-symbols-outlined text-tertiary">card_giftcard</span>
                Real-Life Reward Privileges
              </h2>
              <p class="text-xs text-on-surface-variant">Create tangible real-world privileges that require Points (⭐) and your sign-off to redeem.</p>
            </div>
          </div>

          <!-- Create Custom Real-Life Reward Card -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-tertiary-container card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-base font-black text-tertiary flex items-center gap-2">
              <span class="material-symbols-outlined">add_circle</span>
              Add New Real-Life Privilege to Shop
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              ${renderFormField({
                id: 'new-reward-title',
                label: 'Reward Title',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-reward-title" type="text" placeholder="e.g. 1 Hour Trampoline Park" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-reward-cost',
                label: 'Gold Points Cost (⭐)',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-reward-cost" type="number" placeholder="60" value="60" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-tertiary focus:outline-hidden focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-reward-category',
                label: 'Category',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-reward-category" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-tertiary">
                  <option value="Experience">Experience</option>
                  <option value="Outing">Outing</option>
                  <option value="Treat">Treat / Food</option>
                  <option value="Privilege">Privilege / Bedtime</option>
                </select>`
              })}

              ${renderFormField({
                id: 'new-reward-desc',
                label: 'Description & Terms',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                wrapperClass: 'sm:col-span-2',
                controlHtml: `<input id="new-reward-desc" type="text" placeholder="e.g. Visit the local trampoline park on Saturday afternoon." class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-reward-icon',
                label: '3D Graphic Motif',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-reward-icon" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:outline-hidden focus:border-tertiary">
                  <option value="park">🌳 Park / Adventure</option>
                  <option value="icecream">🍦 Ice Cream / Treat</option>
                  <option value="tv">🎮 Screen Time / Gaming</option>
                  <option value="movie">🍿 Movie Night</option>
                  <option value="hotel">🌙 Late Bedtime</option>
                  <option value="local_pizza">🍕 Pizza Night</option>
                  <option value="stars">⭐ Special Privilege</option>
                </select>`
              })}
            </div>

            <button id="admin-create-reward-btn" class="bg-tertiary text-on-tertiary font-headline text-xs font-black py-3.5 rounded-xl chunky-btn border-tertiary-container self-end px-8 mt-2 active:scale-95 hover:brightness-110">
              + Publish to Hero Shop
            </button>
          </div>

          <!-- Existing Real-Life Rewards List -->
          <div class="flex flex-col gap-3">
            <h3 class="font-headline text-sm font-black text-inverse-surface">Live Real-Life Rewards in Shop (${realLifeRewards.length})</h3>
            
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              ${realLifeRewards
                .map((r) => {
                  return `
                  <div class="bg-surface-container rounded-2xl p-4 border border-surface-container-highest flex items-center justify-between card-shadow">
                    <div class="flex items-center gap-3.5">
                      <div class="w-12 h-12 rounded-xl bg-surface-container-high text-tertiary flex items-center justify-center text-2xl overflow-hidden p-1 border border-surface-container-highest">
                        ${r.image ? renderAccessibleImage({ src: r.image, decorative: true, className: 'w-full h-full object-contain' }) : `<span class="material-symbols-outlined">${escapeHtml(r.icon)}</span>`}
                      </div>
                      <div class="flex flex-col">
                        <span class="text-xs font-black text-inverse-surface">${escapeHtml(r.title)}</span>
                        <span class="text-[10px] text-on-surface-variant font-bold">${escapeHtml(r.desc)}</span>
                        <span class="text-xs font-black text-tertiary mt-0.5">${r.costPoints} Gold Points ⭐</span>
                      </div>
                    </div>

                    <button data-delete-reward-id="${r.id}" class="admin-delete-reward-btn text-on-surface-variant hover:text-error p-2 rounded-xl border border-transparent hover:border-error/30 transition-colors">
                      <span class="material-symbols-outlined text-lg">delete</span>
                    </button>
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- Shop Pricing & Cost Editor (merged inside Rewards & Shop domain) -->
      ${
        activeAdminDomain === 'rewards' && activeAdminTab !== 'studio'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in pt-4 border-t-2 border-surface-container-highest">
          <div class="flex justify-between items-center">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                <span class="material-symbols-outlined text-secondary">payments</span>
                Shop Pricing & Cost Editor
              </h2>
              <p class="text-xs text-on-surface-variant">Adjust prices for every Real-Life reward (Points ⭐) and Digital Goodie (Tokens 🪙).</p>
            </div>
            
            <button id="admin-save-pricing-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-6 py-3 rounded-xl chunky-btn border-primary-container shadow-md active:scale-95 hover:brightness-110">
              💾 Save All Pricing
            </button>
          </div>

          <!-- Section 1: Real-Life Rewards Pricing (Points ⭐) -->
          <div class="bg-surface-container rounded-3xl p-5 border-2 border-tertiary-container/60 card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-sm font-black text-tertiary flex items-center gap-2">
              <span class="material-symbols-outlined">star</span>
              Real-Life Privileges Pricing (Cost in Gold Points ⭐)
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              ${realLifeRewards
                .map(
                  (r) => `
                <div class="bg-surface-container-high rounded-xl p-3 border border-surface-container-highest flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2 truncate">
                    <span class="text-xs font-bold text-inverse-surface truncate">${escapeHtml(r.title)}</span>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <input type="number" data-pricing-reallife-id="${r.id}" aria-label="${escapeHtml(r.title)} price in Gold Points" value="${r.costPoints}" class="w-16 bg-surface-container-lowest border border-tertiary/40 rounded-lg p-1.5 text-xs font-black text-tertiary text-center" />
                    <span class="text-xs text-tertiary font-bold">⭐</span>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>

          <!-- Section 2: Digital Goods Pricing & Stat Bonus Multipliers (Tokens 🪙) -->
          <div class="bg-surface-container rounded-3xl p-5 border-2 border-secondary-container/60 card-shadow flex flex-col gap-4">
            <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
              <div>
                <h3 class="font-headline text-sm font-black text-secondary flex items-center gap-2">
                  <span class="material-symbols-outlined">monetization_on</span>
                  Digital Goodies & Gear (Pricing & Stat Bonus Multipliers)
                </h3>
                <p class="text-[11px] text-on-surface-variant font-bold">Configure token prices and stat bonus percentages for each digital gear item.</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
              ${digitalGear
                .map(
                  (g) => {
                    const bonusPercent = g.statBonusPercent !== undefined ? g.statBonusPercent : 15;
                    const bonusType = g.statBonusType || 'coin_boost';

                    return `
                <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col justify-between gap-3 shadow-xs">
                  <div class="flex items-start justify-between gap-2">
                    <div class="flex flex-col truncate">
                      <span class="font-headline text-xs font-black text-inverse-surface truncate">${escapeHtml(g.title)}</span>
                      <span class="text-[10px] text-on-surface-variant line-clamp-1">${escapeHtml(g.desc)}</span>
                    </div>
                    <span class="text-[9px] font-black uppercase text-secondary bg-secondary/15 px-2 py-0.5 rounded-md shrink-0">${g.category || 'Gear'}</span>
                  </div>

                  <!-- Price & Stat Bonus Settings -->
                  <div class="grid grid-cols-2 gap-2 pt-2 border-t border-surface-container-highest/60">
                    <!-- Price Input -->
                    ${renderFormField({
                      id: `pricing-digital-${g.id}`,
                      label: 'Price (🪙 Tokens)',
                      labelClass: 'text-[9px] font-black uppercase text-on-surface-variant',
                      wrapperClass: 'flex flex-col gap-1',
                      controlHtml: `<div class="flex items-center gap-1">
                        <input id="pricing-digital-${escapeHtml(g.id)}" type="number" data-pricing-digital-id="${g.id}" value="${g.costCoins}" min="1" max="5000" class="w-full bg-surface-container-lowest border border-secondary/40 rounded-lg p-1.5 text-xs font-black text-secondary text-center focus:border-secondary focus:outline-hidden" />
                        <span class="text-xs text-secondary font-bold">🪙</span>
                      </div>`
                    })}

                    <!-- Stat Bonus Percentage Input -->
                    ${renderFormField({
                      id: `statbonus-digital-${g.id}`,
                      label: 'Stat Bonus (%)',
                      labelClass: 'text-[9px] font-black uppercase text-on-surface-variant',
                      wrapperClass: 'flex flex-col gap-1',
                      controlHtml: `<div class="flex items-center gap-1">
                        <input id="statbonus-digital-${escapeHtml(g.id)}" type="number" data-statbonus-digital-id="${g.id}" value="${bonusPercent}" min="0" max="200" step="5" class="w-full bg-surface-container-lowest border border-tertiary/40 rounded-lg p-1.5 text-xs font-black text-tertiary text-center focus:border-tertiary focus:outline-hidden" />
                        <span class="text-xs text-tertiary font-bold">%</span>
                      </div>`
                    })}
                  </div>

                  <!-- Stat Boost Type Selector -->
                  ${renderFormField({
                    id: `statbonus-type-${g.id}`,
                    label: 'Bonus Benefit',
                    labelClass: 'text-[9px] font-black uppercase text-on-surface-variant',
                    wrapperClass: 'flex flex-col gap-1',
                    controlHtml: `<select id="statbonus-type-${escapeHtml(g.id)}" data-statbonus-type-id="${g.id}" class="w-full bg-surface-container-lowest border border-surface-container-highest rounded-lg p-1.5 text-[10px] font-bold text-inverse-surface focus:outline-hidden">
                      <option value="coin_boost" ${bonusType === 'coin_boost' ? 'selected' : ''}>🪙 Extra Token Drops</option>
                      <option value="xp_boost" ${bonusType === 'xp_boost' ? 'selected' : ''}>⭐ Adventure XP Multiplier</option>
                      <option value="defense_boost" ${bonusType === 'defense_boost' ? 'selected' : ''}>🛡️ Defense & Armor</option>
                      <option value="damage_boost" ${bonusType === 'damage_boost' ? 'selected' : ''}>⚔️ AR Toothbrush Damage</option>
                      <option value="speed_boost" ${bonusType === 'speed_boost' ? 'selected' : ''}>⚡ Quest Speed Haste</option>
                      <option value="joy_boost" ${bonusType === 'joy_boost' ? 'selected' : ''}>❤️ Happiness & Joy</option>
                      <option value="energy_boost" ${bonusType === 'energy_boost' ? 'selected' : ''}>🔋 Energy Regeneration</option>
                      <option value="hygiene_boost" ${bonusType === 'hygiene_boost' ? 'selected' : ''}>🫧 Cleanliness Recovery</option>
                    </select>`
                  })}

                </div>
              `;
                  }
                )
                .join('')}
            </div>
          </div>

          <!-- Section 3: Profile Themes Pricing (Tokens 🪙) -->
          <div class="bg-surface-container rounded-3xl p-5 border-2 border-primary/40 card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-sm font-black text-primary flex items-center gap-2">
              <span class="material-symbols-outlined">palette</span>
              Kids Profile Themes Pricing (Cost in Habit Tokens 🪙)
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              ${(state.profileThemes || [])
                .map(
                  (t) => `
                <div class="bg-surface-container-high rounded-xl p-3 border border-surface-container-highest flex items-center justify-between gap-3">
                  <div class="flex items-center gap-2 truncate">
                    <span class="material-symbols-outlined text-sm" style="color: ${t.primaryColor}">${t.badgeIcon}</span>
                    <span class="text-xs font-bold text-inverse-surface truncate">${t.name}</span>
                  </div>
                  <div class="flex items-center gap-1 shrink-0">
                    <input type="number" data-pricing-theme-id="${t.id}" aria-label="${escapeHtml(t.name)} price in Habit Tokens" value="${t.costCoins}" class="w-20 bg-surface-container-lowest border border-primary/40 rounded-lg p-1.5 text-xs font-black text-secondary text-center" />
                    <span class="text-xs text-secondary font-bold">🪙</span>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- TAB 5: Multi-Category 3D Studio & AI Crafting Engine -->
      <!-- Legacy test-compat studio view (loaded lazily only if explicitly requested via setActiveAdminTab) -->
      ${activeAdminTab === 'studio' ? renderLegacyStudioCompat() : ''}

      <!-- TAB 6: Analytics & Ledger -->
      ${
        activeAdminTab === 'analytics'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in">
          <div class="flex items-center justify-between">
            <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
              <span class="material-symbols-outlined text-secondary">monitoring</span>
              Parent & Developmental Analytics Dashboard
            </h2>
          </div>

          <!-- Multi-Kid Performance Summary Cards -->
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            ${heroes
              .filter((h) => selectedAnalyticsKidId === 'all' || h.id === selectedAnalyticsKidId)
              .map((h) => {
                return `
                <div class="bg-surface-container rounded-3xl p-4 border-2 border-surface-container-highest card-shadow flex flex-col items-center text-center gap-2">
                  <img class="w-14 h-14 rounded-full border-2 border-primary object-cover" src="${escapeHtml(safeImageUrl(h.avatar, KID_AVATARS[0].url))}" alt="${escapeHtml(h.name)}" />
                  <span class="font-headline text-base font-black text-inverse-surface">${escapeHtml(h.name)}</span>
                  <span class="text-[10px] font-black text-secondary bg-surface-container-high px-2 py-0.5 rounded-full">${escapeHtml(h.role)}</span>
                  
                  <div class="w-full grid grid-cols-3 gap-1 mt-2 pt-2 border-t border-surface-container-highest text-xs font-black">
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant uppercase">Points ⭐</span>
                      <span class="text-tertiary">${h.points}</span>
                    </div>
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant uppercase">Tokens 🪙</span>
                      <span class="text-secondary">${h.coins}</span>
                    </div>
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant uppercase">Streak 🔥</span>
                      <span class="text-amber-400">${h.streak || 1}d</span>
                    </div>
                  </div>
                </div>
              `;
              })
              .join('')}
          </div>

          <!-- Apache ECharts Data Visualizations -->
          ${renderAnalyticsChartsSection(selectedAnalyticsKidId, selectedAnalyticsTimeframe)}

          <!-- Embedded AI "Chat with Your Data" Assistant Panel -->
          <div id="parent-data-chat-panel" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/40 card-shadow flex flex-col gap-4">
            <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
              <div class="flex items-center gap-3">
                <div class="w-10 h-10 rounded-2xl bg-primary/20 text-primary flex items-center justify-center text-xl shadow-inner">
                  <span class="material-symbols-outlined text-2xl" style="font-variation-settings: 'FILL' 1;">psychology</span>
                </div>
                <div>
                  <h3 class="font-headline text-base font-black text-inverse-surface flex items-center gap-2">
                    <span>"Chat with Your Data" Assistant</span>
                    <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/30">Gemini Grounded</span>
                  </h3>
                  <p class="text-xs text-on-surface-variant font-bold">Ask questions grounded in verified routine logs, streaks, and screen time balance for ${
                    selectedAnalyticsKidId === 'all' ? 'all children' : (heroes.find(h => h.id === selectedAnalyticsKidId)?.name || 'this child')
                  }</p>
                </div>
              </div>
              <span class="text-xs font-black text-on-surface-variant bg-surface-container-high px-3 py-1 rounded-xl hidden sm:inline-block">
                ${selectedAnalyticsKidId === 'all' ? 'Scope: Household' : `Scope: ${heroes.find(h => h.id === selectedAnalyticsKidId)?.name || 'Kid'}`}
              </span>
            </div>

            <!-- Quick Suggested Query Chips -->
            <div class="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar" id="analytics-chat-suggestions">
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>🔥 How are routine streaks going?</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>⚖️ Analyze screen time balance vs habits</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>⏳ Are there any pending approvals?</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>👨‍👩‍👧‍👦 Sibling consistency summary</span>
              </button>
            </div>

            <!-- Scrollable Chat Messages Container -->
            <div id="analytics-chat-thread" class="min-h-48 max-h-80 overflow-y-auto p-4 rounded-2xl bg-surface-container-lowest/80 border border-surface-container-highest flex flex-col gap-3">
              ${analyticsChatMessages.length === 0 ? `
                <div class="text-center py-6 flex flex-col items-center gap-2 text-on-surface-variant text-xs">
                  <span class="material-symbols-outlined text-3xl text-primary/60">forum</span>
                  <p class="font-bold">Ask anything about daily habit logs, streak milestones, or media time balance.</p>
                  <p class="text-[11px] opacity-80">Click any suggestion chip above or type your question below.</p>
                </div>
              ` : analyticsChatMessages.map(msg => `
                <div class="flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}">
                  <span class="text-[10px] font-black uppercase text-on-surface-variant mb-1 px-1">${msg.role === 'user' ? 'Parent' : 'AI Data Assistant'}</span>
                  <div class="p-3.5 rounded-2xl max-w-xl text-xs sm:text-sm font-semibold leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-primary text-on-primary rounded-br-none shadow-xs'
                      : 'bg-surface-container-high text-inverse-surface border border-surface-container-highest rounded-bl-none shadow-xs'
                  }">
                    ${parseHabitDeepLinks(msg.text)}
                  </div>
                </div>
              `).join('')}

              <!-- Active Streaming Container (Direct DOM target, non-destructive) -->
              <div id="chat-streaming-bubble" class="flex flex-col items-start ${isAssistantStreaming ? '' : 'hidden'}">
                <span class="text-[10px] font-black uppercase text-primary mb-1 px-1 flex items-center gap-1">
                  <span class="w-2 h-2 rounded-full bg-primary animate-ping"></span>
                  <span>AI Data Assistant (Streaming...)</span>
                </span>
                <div id="chat-streaming-content" class="p-3.5 rounded-2xl max-w-xl text-xs sm:text-sm font-semibold leading-relaxed bg-surface-container-high text-inverse-surface border border-primary/30 rounded-bl-none shadow-xs">
                </div>
              </div>
            </div>

            <!-- Input Bar -->
            <form id="analytics-chat-form" class="flex items-center gap-2">
              <input
                id="analytics-chat-input"
                type="text"
                aria-label="Ask AI Data Assistant"
                autocomplete="off"
                placeholder="Ask about routines, screen balance, streaks, or pending chores..."
                class="flex-1 bg-surface-container-high border border-surface-container-highest focus:border-primary focus:ring-1 focus:ring-primary rounded-2xl px-4 py-3 text-xs sm:text-sm text-on-surface placeholder:text-on-surface-variant/60 font-semibold transition-all outline-none"
              />
              <button
                type="submit"
                id="analytics-chat-send-btn"
                class="bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black px-4 sm:px-5 py-3 rounded-2xl chunky-btn shadow-md active:scale-95 flex items-center gap-1.5 shrink-0 transition-all cursor-pointer"
              >
                <span class="material-symbols-outlined text-base">send</span>
                <span class="hidden sm:inline">Ask AI</span>
              </button>
            </form>
          </div>

          <!-- AI Pediatric Habit Insights & Coaching Card (Powered by Gemini) -->
          ${
            isLoadingInsights
              ? `
            <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/40 card-shadow flex flex-col items-center justify-center gap-3 text-center py-10 animate-pulse">
              <div class="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
              <span class="font-headline text-sm font-black text-primary">Gemini is analyzing family habits and sibling consistency...</span>
              <span class="text-xs text-on-surface-variant font-medium">Generating positive reinforcement and pediatric advice</span>
            </div>
          `
              : activeParentInsights
              ? `
            <div class="bg-linear-to-br from-primary/15 via-surface-container to-secondary/10 rounded-3xl p-6 border-2 border-primary/50 card-shadow flex flex-col gap-4 animate-fade-in">
              <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
                <div class="flex items-center gap-2.5">
                  <span class="text-2xl">✨</span>
                  <div>
                    <h3 class="font-headline text-base font-black text-inverse-surface">AI Pediatric Habit Insights & Coaching</h3>
                    <p class="text-[11px] text-on-surface-variant font-bold">Personalized psychological feedback powered by Gemini 3.7 Flash</p>
                  </div>
                </div>
                <button id="admin-refresh-insights-btn" class="bg-surface-container-high hover:bg-surface-bright text-primary border border-primary/30 font-headline text-xs font-black px-3 py-1.5 rounded-xl chunky-btn-sm active:scale-95 flex items-center gap-1.5 shadow-xs">
                  <span class="material-symbols-outlined text-sm">refresh</span>
                  <span>Refresh Analysis</span>
                </button>
              </div>

              <!-- Executive Summary -->
              <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-surface-container-highest">
                <span class="text-[10px] font-black uppercase text-secondary tracking-wider block mb-1">Family Momentum Summary</span>
                <p class="text-xs sm:text-sm font-bold text-inverse-surface leading-relaxed">${escapeHtml(activeParentInsights.executiveSummary || 'Your little heroes are making steady progress!')}</p>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <!-- Praise Highlights -->
                <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-emerald-500/30 flex flex-col gap-2">
                  <span class="text-[10px] font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1">
                    <span class="material-symbols-outlined text-xs">emoji_events</span>
                    <span>Praise & Celebrate</span>
                  </span>
                  <ul class="flex flex-col gap-1.5 text-xs font-semibold text-inverse-surface">
                    ${(activeParentInsights.praiseHighlights || ['Consistent daily habit completion']).map(p => `<li class="flex items-start gap-1.5"><span class="text-emerald-400">✓</span><span>${escapeHtml(p)}</span></li>`).join('')}
                  </ul>
                </div>

                <!-- Parent Coaching Tips -->
                <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-sky-500/30 flex flex-col gap-2">
                  <span class="text-[10px] font-black uppercase text-sky-400 tracking-wider flex items-center gap-1">
                    <span class="material-symbols-outlined text-xs">lightbulb</span>
                    <span>Pediatric Advice</span>
                  </span>
                  <ul class="flex flex-col gap-1.5 text-xs font-semibold text-inverse-surface">
                    ${(activeParentInsights.parentTips || ['Praise small daily efforts']).map(t => `<li class="flex items-start gap-1.5"><span class="text-sky-400">💡</span><span>${escapeHtml(t)}</span></li>`).join('')}
                  </ul>
                </div>
              </div>

              <!-- Habit Focus Areas (Actionable Steering) -->
              ${Array.isArray(activeParentInsights.habitFocusAreas) && activeParentInsights.habitFocusAreas.length > 0 ? (() => {
                const targetInsightsHero = selectedAnalyticsKidId === 'all'
                  ? (state.selectedHero || heroes[0])
                  : (heroes.find((h) => h.id === selectedAnalyticsKidId) || state.selectedHero || heroes[0]);
                const activeHeroFocus = resolveEffectiveFocusHabits(targetInsightsHero, settings);
                return `
                  <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-primary/30 flex flex-col gap-2.5">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-[10px] font-black uppercase text-primary tracking-wider flex items-center gap-1">
                        <span class="material-symbols-outlined text-xs">target</span>
                        <span>Recommended Focus Habits</span>
                      </span>
                      ${targetInsightsHero ? `<span class="text-[10px] font-bold text-on-surface-variant">Applies to ${escapeHtml(targetInsightsHero.name)}</span>` : ''}
                    </div>
                    <div class="flex flex-wrap gap-2">
                      ${activeParentInsights.habitFocusAreas.map((area) => {
                        const slug = mapSuggestedHabitToSlug(String(area));
                        const isApplied = Boolean(slug && targetInsightsHero?.focusHabits?.includes(slug));
                        const fallbackApplied = Boolean(slug && !targetInsightsHero?.focusHabits?.length && activeHeroFocus.includes(slug));
                        return `
                          <button
                            type="button"
                            class="insights-apply-habit-btn px-3 py-1.5 rounded-full text-xs font-bold border transition-all flex items-center gap-1.5 ${
                              isApplied
                                ? 'bg-primary/20 border-primary text-primary'
                                : 'bg-surface-container border-tertiary/40 text-tertiary hover:bg-tertiary/10'
                            }"
                            data-habit-slug="${escapeHtml(slug || '')}"
                            data-hero-id="${escapeHtml(targetInsightsHero?.id || '')}"
                            ${!slug || !targetInsightsHero ? 'disabled' : ''}
                          >
                            <span>${escapeHtml(String(area))}</span>
                            <span>${isApplied ? '✓ Applied' : (fallbackApplied ? '+ Pin to Child' : '+ Apply')}</span>
                          </button>
                        `;
                      }).join('')}
                    </div>
                  </div>
                `;
              })() : ''}

              <!-- Recommended Bonding Reward -->
              ${activeParentInsights.recommendedReward ? (() => {
                const insightsRewardAdded = isRewardInHeroShop(activeParentInsights.recommendedReward, realLifeRewards);
                return `
                  <div class="bg-amber-500/10 border border-amber-500/30 p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                      <span class="text-2xl">🎁</span>
                      <div class="flex flex-col min-w-0">
                        <span class="text-[10px] font-black uppercase text-amber-400">Suggested Real-World Bonding Reward</span>
                        <span class="text-xs font-bold text-inverse-surface">${escapeHtml(activeParentInsights.recommendedReward)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      class="insights-add-reward-btn px-3.5 py-2 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 transition-all ${
                        insightsRewardAdded
                          ? 'bg-primary/20 text-primary border border-primary/40 cursor-default'
                          : 'bg-secondary text-on-secondary hover:brightness-110 active:scale-95'
                      }"
                      data-reward-title="${escapeHtml(activeParentInsights.recommendedReward)}"
                      ${insightsRewardAdded ? 'disabled' : ''}
                    >
                      <span class="material-symbols-outlined text-sm">${insightsRewardAdded ? 'check_circle' : 'add_shopping_cart'}</span>
                      <span>${insightsRewardAdded ? 'Added to Hero Shop' : 'Add to Hero Shop'}</span>
                    </button>
                  </div>
                `;
              })() : ''}
            </div>
          `
              : `
            <div class="bg-linear-to-r from-primary/10 via-surface-container to-secondary/10 rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col sm:flex-row items-center justify-between gap-4">
              <div class="flex items-center gap-3.5">
                <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary flex items-center justify-center text-2xl shadow-inner">
                  <span class="material-symbols-outlined text-3xl">psychology</span>
                </div>
                <div>
                  <h3 class="font-headline text-base font-black text-inverse-surface">AI Pediatric Habit Insights</h3>
                  <p class="text-xs text-on-surface-variant font-bold">Generate real-time family momentum analysis, positive reinforcement coaching, and bonding ideas.</p>
                </div>
              </div>
              <button id="admin-generate-insights-btn" class="w-full sm:w-auto bg-primary text-on-primary font-headline text-xs font-black px-5 py-3 rounded-2xl chunky-btn shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap">
                <span class="material-symbols-outlined text-base">auto_awesome</span>
                <span>Generate AI Insights</span>
              </button>
            </div>
          `
          }

          <!-- Activity Ledger Log Table -->
          <div class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col gap-3">
            <h3 class="font-headline text-sm font-black text-inverse-surface">Verified Transaction History</h3>
            <div class="overflow-x-auto">
              <table class="w-full text-left text-xs font-bold">
                <thead>
                  <tr class="border-b border-surface-container-highest text-on-surface-variant text-[10px] uppercase">
                    <th class="py-2">Time</th>
                    <th class="py-2">Hero</th>
                    <th class="py-2">Action</th>
                    <th class="py-2 text-right">Value / Status</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-surface-container-highest/40">
                  ${logs
                    .filter((log) => {
                      if (selectedAnalyticsKidId === 'all') return true;
                      const targetHero = heroes.find((h) => h.id === selectedAnalyticsKidId);
                      return targetHero && log.kid && log.kid.includes(targetHero.name);
                    })
                    .map(
                      (log) => `
                    <tr class="hover:bg-surface-container-high/40 transition-colors">
                      <td class="py-2 text-on-surface-variant font-medium">${log.time}</td>
                      <td class="py-2 text-primary font-black">${escapeHtml(log.kid)}</td>
                      <td class="py-2 text-inverse-surface font-semibold">${escapeHtml(log.action)}</td>
                      <td class="py-2 text-right font-black ${log.payout?.includes('Points ⭐') ? 'text-tertiary' : 'text-secondary'}">${log.payout || log.status}</td>
                    </tr>
                  `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          </div>

          <!-- Task & Routine Completion Audit Log (Decoupled Repeatable History) -->
          <div class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex flex-col gap-3">
            <div class="flex items-center justify-between">
              <div>
                <h3 class="font-headline text-sm font-black text-inverse-surface flex items-center gap-2">
                  <span class="material-symbols-outlined text-primary text-base">history</span>
                  Routine & Task Completion Audit Log (${
                    completionLogs.filter((l) => selectedAnalyticsKidId === 'all' || !l.heroId || l.heroId === selectedAnalyticsKidId).length
                  })
                </h3>
                <p class="text-[11px] text-on-surface-variant font-bold">Every recurring cycle is recorded with an exact timestamp for parental review.</p>
              </div>
            </div>

            ${(() => {
              const filteredList = completionLogs.filter(
                (l) => selectedAnalyticsKidId === 'all' || !l.heroId || l.heroId === selectedAnalyticsKidId
              );
              if (filteredList.length === 0) {
                return `
                  <div class="p-6 text-center text-xs text-on-surface-variant">
                    No routine completions logged yet for this selection. When kids complete chores or habits, individual records with timestamps appear here.
                  </div>
                `;
              }
              return `
                <div class="overflow-x-auto">
                  <table class="w-full text-left text-xs font-bold">
                    <thead>
                      <tr class="border-b border-surface-container-highest text-on-surface-variant text-[10px] uppercase">
                        <th class="py-2">Date & Time</th>
                        <th class="py-2">Hero</th>
                        <th class="py-2">Routine / Chore</th>
                        <th class="py-2">Zone</th>
                        <th class="py-2">Tokens 🪙</th>
                        <th class="py-2">Points ⭐ Status</th>
                        <th class="py-2 text-right">Signed Off</th>
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-surface-container-highest/40">
                      ${filteredList
                        .map((log) => {
                          const isApproved = log.status === 'approved';
                          const isPending = log.status === 'pending';
                          const statusPill = isApproved
                            ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-primary/20 text-primary border border-primary/30">✓ +${log.pointsAwarded} ⭐ Approved</span>`
                            : isPending
                            ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/20 text-amber-400 border border-amber-500/30">⏳ +${log.pointsAwarded} ⭐ Pending</span>`
                            : `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-error/20 text-error border border-error/30">✕ Declined</span>`;

                          const timeDisplay = log.timeString && log.dateString
                            ? `${log.dateString} ${log.timeString}`
                            : log.completedAt
                            ? new Date(log.completedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
                            : 'Just now';

                          const approvedDisplay = log.approvedAt
                            ? new Date(log.approvedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                            : isPending
                            ? 'Awaiting Sign-off'
                            : 'Declined';

                          return `
                          <tr id="log-row-${log.id}" data-log-id="${log.id}" data-log-task-id="${log.taskId}" class="hover:bg-surface-container-high/40 transition-colors">
                            <td class="py-2 text-on-surface-variant font-medium text-[11px] whitespace-nowrap">${timeDisplay}</td>
                            <td class="py-2 text-primary font-black whitespace-nowrap">${log.heroName || 'Hero'}</td>
                            <td class="py-2 text-inverse-surface font-bold">${log.taskTitle}</td>
                            <td class="py-2 text-on-surface-variant text-[11px]">${log.zone}</td>
                            <td class="py-2 text-secondary font-black">+${log.coinsAwarded}</td>
                            <td class="py-2">${statusPill}</td>
                            <td class="py-2 text-right font-medium text-on-surface-variant text-[11px] whitespace-nowrap">${approvedDisplay}</td>
                          </tr>
                        `;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `;
            })()}
          </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- TAB: Story Controls (reading level, tone, pronouns, avoid-topics, research, own ideas, safety log) -->
      ${activeAdminTab === 'story' ? renderStoryControlsTab() : ''}

      <!-- TAB: Meal Planner (school breakfast/lunch + family meals, MealPlannerPanel.js) -->
      ${activeAdminTab === 'meals' ? renderMealPlannerTab() : ''}

      <!-- TAB 7: Sliders & Settings -->
      ${
        activeAdminTab === 'settings'
          ? `
        <section class="flex flex-col gap-6 animate-fade-in">
          
          <!-- Credits for third-party art, models and sounds used in the Studio and Shop -->
          <details id="credits-section" class="bg-surface-container rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest card-shadow">
            <summary class="cursor-pointer font-headline text-sm font-black text-inverse-surface select-none flex items-center gap-2">
              <span class="material-symbols-outlined text-primary">favorite</span> Credits
            </summary>
            <ul class="mt-3 text-[11px] text-on-surface-variant font-bold list-disc pl-5 flex flex-col gap-1">
              <li>Icons by game-icons.net (Lorc, Delapouite), CC BY 3.0</li>
              <li>Emoji art by OpenMoji, CC BY-SA 4.0</li>
              <li>3D viewer: Google model-viewer (Apache 2.0)</li>
              <li>3D models: Kenney (kenney.nl, CC0) and Quaternius (quaternius.com, CC0 and Quaternius Asset License)</li>
              <li>Studio, Sunny, Cozy and Forest lighting: Poly Haven HDRIs (polyhaven.com, CC0)</li>
              <li>3D models you pick in the Studio show their own credit line on the item</li>
            </ul>
          </details>

          <!-- Fridge Display mode (per-device kiosk board) -->
          <div class="bg-surface-container rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest card-shadow flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-2xl bg-surface-container-high text-cyan-300 flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">kitchen</span>
              </div>
              <div class="min-w-0">
                <h3 class="font-headline text-sm font-black text-inverse-surface">Fridge Display</h3>
                <p class="text-[11px] text-on-surface-variant font-bold">Turn this device into the family Fridge Display board. Saved on this device only.</p>
              </div>
            </div>
            <button id="parent-fridge-mode-btn" type="button" class="shrink-0 bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border border-cyan-400/40 font-headline text-xs font-black px-4 py-2.5 rounded-2xl chunky-btn-sm flex items-center justify-center gap-1.5 active:scale-95">
              <span class="material-symbols-outlined text-base" style="font-variation-settings: 'FILL' 1;">kitchen</span> Turn on Fridge Mode
            </button>
          </div>

          <!-- App build + clean reload -->
          <div class="bg-surface-container rounded-3xl p-4 sm:p-5 border-2 border-surface-container-highest card-shadow flex items-center justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <div class="w-10 h-10 rounded-2xl bg-surface-container-high text-primary flex items-center justify-center shrink-0">
                <span class="material-symbols-outlined">system_update</span>
              </div>
              <div class="min-w-0">
                <h3 class="font-headline text-sm font-black text-inverse-surface">App build <span class="text-primary">${escapeHtml(getBuildLabel())}</span></h3>
                <p class="text-[11px] text-on-surface-variant font-bold">Not seeing the newest quests or features? Reload with a clean cache.</p>
              </div>
            </div>
            <button id="parent-reload-latest-btn" type="button" class="shrink-0 bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 rounded-2xl chunky-btn-sm flex items-center gap-1.5 active:scale-95">
              <span class="material-symbols-outlined text-base">refresh</span> Reload latest
            </button>
          </div>

          <!-- Mini Games Difficulty Configuration Individually for Each Kid -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-2xl shadow-sm">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">psychology</span>
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Mini Games Difficulty Levels (Configured Per Kid)</h3>
                <p class="text-xs text-on-surface-variant font-bold">Select individual learning levels for each child across all 6 Quest Map mini-games.</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${heroes.map((h) => {
                const currentDiff = h.gameDifficulty || 'medium';
                return `
                  <div class="bg-surface-container-high rounded-2xl p-4 border-2 border-surface-container-highest flex flex-col gap-3">
                    <div class="flex items-center justify-between">
                      <div class="flex items-center gap-2.5">
                        ${renderAccessibleImage({
                          src: h.avatar,
                          fallbackSrc: KID_AVATARS[0].url,
                          decorative: true,
                          className: 'w-10 h-10 rounded-full border-2 border-primary object-cover'
                        })}
                        <div class="flex flex-col">
                          <span class="font-headline text-sm font-black text-inverse-surface">${escapeHtml(h.name)}</span>
                          <span class="text-[10px] text-on-surface-variant font-bold">${escapeHtml(h.role)}</span>
                        </div>
                      </div>
                      <span class="text-[10px] font-black uppercase px-2.5 py-1 rounded-full ${
                        currentDiff === 'easy' ? 'bg-primary/20 text-primary border border-primary/40' :
                        currentDiff === 'hard' ? 'bg-error/20 text-error border border-error/40' :
                        'bg-secondary/20 text-secondary border border-secondary/40'
                      }">
                        ${currentDiff === 'easy' ? '🟢 Easy (Pre-K & K)' : currentDiff === 'hard' ? '🔵 Hard (2nd Grade)' : '🟡 Medium (Kindergarten Stretch)'}
                      </span>
                    </div>

                    <!-- 3 Difficulty Toggle Buttons for this Child -->
                    ${renderToggleGroup({
                      ariaLabel: `Difficulty level for ${h.name}`,
                      className: 'grid grid-cols-3 gap-2 text-center',
                      items: [
                        {
                          pressed: currentDiff === 'easy',
                          dataAttrs: { 'data-kid-id': h.id, 'data-diff-level': 'easy' },
                          className: `kid-diff-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                            currentDiff === 'easy' ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Easy</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'easy' ? 'text-on-primary/90' : 'text-on-surface-variant'}">Pre-K & K · Voice Prompts</span>
                      `
                        },
                        {
                          pressed: currentDiff === 'medium',
                          dataAttrs: { 'data-kid-id': h.id, 'data-diff-level': 'medium' },
                          className: `kid-diff-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                            currentDiff === 'medium' ? 'bg-secondary text-on-secondary border-secondary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Medium</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'medium' ? 'text-on-secondary/90' : 'text-on-surface-variant'}">Kindergarten Stretch</span>
                      `
                        },
                        {
                          pressed: currentDiff === 'hard',
                          dataAttrs: { 'data-kid-id': h.id, 'data-diff-level': 'hard' },
                          className: `kid-diff-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                            currentDiff === 'hard' ? 'bg-error text-on-error border-error-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                          }`,
                          content: `
                        <span class="text-xs font-headline font-black">Hard</span>
                        <span class="text-[9px] leading-tight ${currentDiff === 'hard' ? 'text-on-error/90' : 'text-on-surface-variant'}">2nd Grade · Advanced</span>
                      `
                        }
                      ]
                    })}

                    <div class="flex items-center justify-between pt-2 border-t border-surface-container-highest">
                      <p class="text-[10px] text-on-surface-variant italic">
                        ${currentDiff === 'easy' ? '✨ Realistic toddler voice narration.' : currentDiff === 'hard' ? '🧠 Advanced math & logic.' : '📚 Phonics & counting.'}
                      </p>
                      <div class="flex items-center gap-1">
                        <button data-kid-id="${h.id}" data-reading-font="${h.readingFont ? 'off' : 'on'}" class="kid-reading-font-btn ${h.readingFont ? 'bg-primary text-on-primary border-primary-container' : 'bg-surface-container hover:bg-surface-bright text-primary border-surface-container-highest'} font-headline text-[10px] font-black px-2.5 py-1 rounded-lg border flex items-center gap-1 active:scale-95" title="Easy-reading font (Atkinson Hyperlegible)" aria-pressed="${h.readingFont ? 'true' : 'false'}">
                          <span class="material-symbols-outlined text-xs">format_size</span> ${h.readingFont ? 'Easy Font On' : 'Easy Font'}
                        </button>
                        <button data-kid-id="${h.id}" class="admin-edit-kid-btn bg-surface-container hover:bg-surface-bright text-secondary font-headline text-[10px] font-black px-2.5 py-1 rounded-lg border border-surface-container-highest flex items-center gap-1 active:scale-95" title="Edit Kid Profile">
                          <span class="material-symbols-outlined text-xs">edit</span> Edit
                        </button>
                        <button data-kid-id="${h.id}" class="admin-delete-kid-btn bg-surface-container hover:bg-error/20 text-error font-headline text-[10px] font-black px-2 py-1 rounded-lg border border-surface-container-highest flex items-center gap-1 active:scale-95" title="Delete Kid Profile">
                          <span class="material-symbols-outlined text-xs">delete</span>
                        </button>
                      </div>
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Toothbrush AR Battle Duration Slider -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-5">
            <div class="flex flex-col gap-1">
              <h3 class="font-headline text-base font-black text-inverse-surface">Toothbrush Battle Length</h3>
              <p class="text-xs text-on-surface-variant font-medium">The default for every boss. A boss you craft in the Studio keeps the length you picked for it.</p>
            </div>

            ${renderToggleGroup({
              ariaLabel: 'Toothbrush battle length',
              className: 'flex gap-3',
              items: [
                {
                  pressed: settings.arBattleDuration === 60,
                  dataAttrs: { 'data-duration': '60' },
                  className: `ar-duration-btn flex-1 py-3 rounded-xl font-headline text-xs font-black ${
                    settings.arBattleDuration === 60 ? 'bg-primary text-on-primary chunky-btn-sm' : 'bg-surface-container-high text-on-surface-variant'
                  }`,
                  content: '1 Minute'
                },
                {
                  pressed: settings.arBattleDuration === 120,
                  dataAttrs: { 'data-duration': '120' },
                  className: `ar-duration-btn flex-1 py-3 rounded-xl font-headline text-xs font-black ${
                    settings.arBattleDuration === 120 ? 'bg-primary text-on-primary chunky-btn-sm' : 'bg-surface-container-high text-on-surface-variant'
                  }`,
                  content: '2 Minutes (Recommended)'
                },
                {
                  pressed: settings.arBattleDuration === 180,
                  dataAttrs: { 'data-duration': '180' },
                  className: `ar-duration-btn flex-1 py-3 rounded-xl font-headline text-xs font-black ${
                    settings.arBattleDuration === 180 ? 'bg-primary text-on-primary chunky-btn-sm' : 'bg-surface-container-high text-on-surface-variant'
                  }`,
                  content: '3 Minutes'
                }
              ]
            })}

            <div class="flex flex-col gap-2 pt-3 border-t border-surface-container-highest">
              <div class="flex flex-col gap-0.5">
                <span class="text-xs font-black text-inverse-surface">Camera Brushing Sensitivity</span>
                <span class="text-[10px] text-on-surface-variant">How much movement the camera needs to count brushing. Try High if brushing isn't being noticed.</span>
              </div>
              <div class="flex gap-2">
                ${[['low', 'Low'], ['medium', 'Medium (Default)'], ['high', 'High']].map(([v, label]) => `
                  <button data-motion-sensitivity="${v}" class="motion-sensitivity-btn flex-1 py-2 rounded-xl font-headline text-xs font-black ${
                    (settings.motionSensitivity || 'medium') === v ? 'bg-primary text-on-primary chunky-btn-sm' : 'bg-surface-container-high text-on-surface-variant'
                  }">${label}</button>
                `).join('')}
              </div>
            </div>
          </div>

          <!-- Floss & Mouthwash Daily Reminders (Per Kid) -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">health_and_safety</span>
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Floss & Mouthwash Reminders</h3>
                <p class="text-xs text-on-surface-variant font-bold">Pick which kids need a reminder today. Floss reminders show before the Toothbrush Battle starts; mouthwash reminders show right after it's won.</p>
              </div>
            </div>

            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${heroes.map((h) => {
                const flossOn = store.isHygieneReminderActive(h.id, 'floss');
                const mouthwashOn = store.isHygieneReminderActive(h.id, 'mouthwash');
                return `
                  <div class="bg-surface-container-high rounded-2xl p-4 border-2 border-surface-container-highest flex flex-col gap-3">
                    <div class="flex items-center gap-2.5">
                      ${renderAccessibleImage({
                        src: h.avatar,
                        fallbackSrc: KID_AVATARS[0].url,
                        decorative: true,
                        className: 'w-10 h-10 rounded-full border-2 border-primary object-cover'
                      })}
                      <div class="flex flex-col">
                        <span class="font-headline text-sm font-black text-inverse-surface">${escapeHtml(h.name)}</span>
                        <span class="text-[10px] text-on-surface-variant font-bold">Today's Reminders</span>
                      </div>
                    </div>

                    <div class="grid grid-cols-2 gap-2">
                      ${renderToggleButton({
                        pressed: Boolean(flossOn),
                        dataAttrs: { 'data-kid-id': h.id, 'data-reminder-type': 'floss' },
                        ariaLabel: `Floss reminder for ${h.name}`,
                        className: `hygiene-reminder-toggle-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                          flossOn ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                        }`,
                        content: `
                        <span class="material-symbols-outlined text-lg" style="font-variation-settings: 'FILL' 1;">health_and_safety</span>
                        <span class="text-[11px] font-headline font-black">Floss${flossOn ? ' ✓' : ''}</span>
                      `
                      })}

                      ${renderToggleButton({
                        pressed: Boolean(mouthwashOn),
                        dataAttrs: { 'data-kid-id': h.id, 'data-reminder-type': 'mouthwash' },
                        ariaLabel: `Mouthwash reminder for ${h.name}`,
                        className: `hygiene-reminder-toggle-btn rounded-xl p-2.5 flex flex-col items-center justify-center gap-1 border-2 transition-all ${
                          mouthwashOn ? 'bg-secondary text-on-secondary border-secondary-container shadow-xs font-black' : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                        }`,
                        content: `
                        <span class="material-symbols-outlined text-lg" style="font-variation-settings: 'FILL' 1;">water_drop</span>
                        <span class="text-[11px] font-headline font-black">Mouthwash${mouthwashOn ? ' ✓' : ''}</span>
                      `
                      })}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Rex AI Companion Voice Persona -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs">
                🦖
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Rex AI Companion Voice Persona</h3>
                <p class="text-xs text-on-surface-variant font-bold">Pick Rex's voice. Tap ▶ to hear it. Used everywhere Rex speaks and in Live Rex.</p>
              </div>
            </div>

            <div id="rex-voice-persona-grid" class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3">
              ${(() => {
                const currentVoice = getRexVoicePersona(settings.rexVoice).id;
                return REX_VOICE_PERSONAS.map((v) => {
                  const isSelected = currentVoice === v.id;
                  return `
                  <div class="relative">
                    <button type="button" data-voice-id="${v.id}" aria-pressed="${isSelected}" class="rex-voice-select-btn w-full rounded-2xl p-3 flex flex-col items-center justify-center gap-1.5 border-2 transition-all active:scale-95 ${
                      isSelected ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-surface-container-highest'
                    }">
                      <span class="material-symbols-outlined text-2xl">${v.icon}</span>
                      <span class="font-headline text-xs font-black">${v.label}</span>
                      <span class="text-[9px] text-center leading-tight ${isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'}">${v.desc}</span>
                    </button>
                    <button type="button" data-rex-voice-preview="${v.id}" aria-label="Preview ${v.label} voice" title="Preview ${v.label}" class="rex-voice-preview-btn absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-surface-container-lowest/90 text-primary border border-primary/40 flex items-center justify-center text-xs font-black active:scale-90">▶</button>
                  </div>
                `;
                }).join('');
              })()}
            </div>
            <p class="text-[10px] text-on-surface-variant">On GitHub Pages and web.app, Rex uses the closest voice built into this device. The exact Gemini voice plays in Live Rex on the app server and the family Pi.</p>
          </div>

          <!-- Companion Phrases Manager (Zero-Lag Tap-to-Speak Rotation) -->
          ${(() => {
            const companionPhrases = store.getCompanionPhrases ? store.getCompanionPhrases() : [];
            return `
              <div id="parent-companion-phrases-section" class="bg-surface-container rounded-3xl p-6 border-2 border-[#00d2d3]/40 card-shadow flex flex-col gap-5">
                <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div class="flex items-center gap-3">
                    <div class="w-12 h-12 rounded-2xl bg-[#00d2d3]/15 text-[#00d2d3] border border-[#00d2d3]/40 flex items-center justify-center text-2xl shadow-xs">
                      💬
                    </div>
                    <div>
                      <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Companion Phrases</h3>
                      <p class="text-xs text-on-surface-variant font-bold">Edit or add preset phrases spoken instantly when your child taps their floating companion widget. Use <code class="text-[#00d2d3]">{name}</code> to insert your child's name.</p>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <span class="px-3 py-1 rounded-full text-[11px] font-headline font-black bg-[#10b981]/15 text-[#10b981] border border-[#10b981]/30">
                      ${companionPhrases.length} Active Phrases
                    </span>
                    <button id="parent-precache-phrases-btn" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-headline font-black bg-[#0f2334] hover:bg-[#16324a] text-[#00d2d3] border border-[#00d2d3]/40 flex items-center gap-1 active:scale-95 transition-all cursor-pointer">
                      <span class="material-symbols-outlined text-sm">bolt</span>
                      <span>Pre-Cache Voices</span>
                    </button>
                    <button id="parent-reset-phrases-btn" type="button" class="px-3 py-1.5 rounded-xl text-[11px] font-headline font-black bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest flex items-center gap-1 active:scale-95 transition-all cursor-pointer">
                      <span class="material-symbols-outlined text-sm">restart_alt</span>
                      <span>Reset Defaults</span>
                    </button>
                  </div>
                </div>

                <!-- Add New Phrase Form -->
                <div class="bg-surface-container-high rounded-2xl p-3.5 border border-surface-container-highest flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <select id="parent-new-phrase-category" aria-label="Phrase Category" class="bg-surface-container-lowest text-inverse-surface text-xs font-bold rounded-xl px-3 py-2.5 border border-surface-container-highest focus:outline-none focus:border-[#00d2d3]">
                    <option value="encouragement">Encouragement</option>
                    <option value="playful">Playful</option>
                    <option value="hygiene">Hygiene</option>
                    <option value="habits">Habits</option>
                    <option value="kindness">Kindness</option>
                    <option value="calm">Calm</option>
                    <option value="custom">Custom</option>
                  </select>
                  <input
                    id="parent-new-phrase-input"
                    type="text"
                    aria-label="New companion phrase"
                    maxlength="220"
                    placeholder="Type a new companion phrase (e.g. Awesome job today, {name}!)..."
                    class="flex-1 bg-surface-container-lowest text-inverse-surface text-xs sm:text-sm font-semibold rounded-xl px-3.5 py-2.5 border border-surface-container-highest focus:outline-none focus:border-[#00d2d3]"
                  />
                  <button
                    id="parent-add-phrase-btn"
                    type="button"
                    ${(store.getCompanionPhrases?.() || []).length >= MAX_COMPANION_PHRASES ? `disabled title="The list is full (${MAX_COMPANION_PHRASES} phrases). Delete one to add another." aria-disabled="true"` : ''}
                    class="disabled:opacity-50 px-4 py-2.5 rounded-xl bg-primary text-on-primary font-headline text-xs font-black border border-primary-container shadow-xs flex items-center justify-center gap-1.5 active:scale-95 transition-all cursor-pointer"
                  >
                    <span class="material-symbols-outlined text-sm">add_circle</span>
                    <span>Add Phrase</span>
                  </button>
                </div>

                <!-- Scrollable Phrase List -->
                <div id="parent-phrases-list" class="max-h-80 overflow-y-auto pr-1 flex flex-col gap-2">
                  ${companionPhrases.map((phrase) => {
                    const isEditing = editingCompanionPhraseId === phrase.id;
                    return `
                      <div data-phrase-row="${escapeHtml(phrase.id)}" class="bg-surface-container-high rounded-2xl px-3.5 py-2.5 border border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                        ${isEditing ? `
                          <div class="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                            <input
                              id="parent-edit-phrase-input"
                              type="text"
                              aria-label="Edit companion phrase"
                              maxlength="220"
                              value="${escapeHtml(phrase.text)}"
                              class="flex-1 bg-surface-container-lowest text-inverse-surface text-xs sm:text-sm font-semibold rounded-xl px-3 py-2 border border-[#00d2d3] focus:outline-none"
                            />
                            <div class="flex items-center gap-1.5">
                              <button id="parent-save-edit-phrase-btn" data-phrase-id="${escapeHtml(phrase.id)}" type="button" class="px-3 py-1.5 rounded-xl bg-[#10b981] text-slate-950 font-headline text-xs font-black active:scale-95 cursor-pointer">
                                Save
                              </button>
                              <button id="parent-cancel-edit-phrase-btn" type="button" class="px-3 py-1.5 rounded-xl bg-surface-container-lowest text-on-surface-variant font-headline text-xs font-bold border border-surface-container-highest active:scale-95 cursor-pointer">
                                Cancel
                              </button>
                            </div>
                          </div>
                        ` : `
                          <div class="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                            <span class="px-2 py-0.5 rounded-lg text-[10px] font-black uppercase bg-[#09141e] text-[#ffb961] border border-[#ffb961]/30 shrink-0">
                              ${escapeHtml(phrase.category || 'phrase')}
                            </span>
                            <span class="text-xs sm:text-sm font-semibold text-inverse-surface break-words">
                              ${escapeHtml(phrase.text)}
                            </span>
                          </div>
                          <div class="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                            <button
                              type="button"
                              data-phrase-text="${escapeHtml(phrase.text)}"
                              class="parent-preview-phrase-btn w-8 h-8 rounded-xl bg-[#09141e] hover:bg-[#0f2334] text-[#00d2d3] border border-[#00d2d3]/30 flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                              title="Preview Voice"
                            >
                              <span class="material-symbols-outlined text-sm">volume_up</span>
                            </button>
                            <button
                              type="button"
                              data-phrase-id="${escapeHtml(phrase.id)}"
                              class="parent-edit-phrase-btn w-8 h-8 rounded-xl bg-surface-container-lowest hover:bg-surface-bright text-inverse-surface border border-surface-container-highest flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                              title="Edit Phrase"
                            >
                              <span class="material-symbols-outlined text-sm">edit</span>
                            </button>
                            <button
                              type="button"
                              data-phrase-id="${escapeHtml(phrase.id)}"
                              class="parent-delete-phrase-btn w-8 h-8 rounded-xl bg-surface-container-lowest hover:bg-red-500/20 text-amber-400 hover:text-red-400 border border-surface-container-highest flex items-center justify-center active:scale-95 transition-all cursor-pointer"
                              title="Delete Phrase"
                            >
                              <span class="material-symbols-outlined text-sm">delete</span>
                            </button>
                          </div>
                        `}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>
            `;
          })()}

          <!-- Bedtime AI Storybook Narrator Voice -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col gap-5">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/40 flex items-center justify-center text-2xl shadow-xs">
                📖
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Bedtime Storybook Narrator Voice</h3>
                <p class="text-xs text-on-surface-variant font-bold">Choose which companion voice reads bedtime stories aloud, regardless of which pet the child has active.</p>
              </div>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2.5">
              ${(() => {
                const sanctuary = store.getBedtimeSanctuaryState();
                const selectedVoicePetId = store.getBedtimeNarratorPetId() || '';
                const options = [
                  { id: '', emoji: '🔄', name: 'Match Active Companion', desc: 'Default' },
                  ...PETS_DATABASE.map(p => ({ id: p.id, emoji: p.emoji || '🦖', name: p.shortName || p.name, desc: p.archetype || '' }))
                ];
                return options.map(opt => {
                  const isSelected = selectedVoicePetId === opt.id;
                  return `
                    <button data-bedtime-voice-pet-id="${escapeHtml(opt.id)}" class="bedtime-voice-select-btn rounded-2xl p-3 flex flex-col items-center justify-center gap-1 border-2 transition-all active:scale-95 ${
                      isSelected ? 'bg-primary text-on-primary border-primary-container shadow-xs font-black' : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border-surface-container-highest'
                    }">
                      <span class="text-2xl">${opt.emoji}</span>
                      <span class="font-headline text-[11px] font-black text-center leading-tight">${escapeHtml(opt.name)}</span>
                      <span class="text-[9px] text-center leading-tight capitalize ${isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'}">${escapeHtml(opt.desc)}</span>
                    </button>
                  `;
                }).join('');
              })()}
            </div>
          </div>

          <!-- Parental Security & Biometric Locking Settings -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-5">
            <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shadow-xs">
                  <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">security</span>
                </div>
                <div>
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Parent Dashboard Security & Lock Settings</h3>
                  <p class="text-xs text-on-surface-variant font-bold">The PIN always unlocks the Parent Panel. Fingerprint is an optional faster way in. The panel locks itself after 10 minutes without use.</p>
                </div>
              </div>

              <!-- Quick Status Badge -->
              <span class="text-[10px] font-black uppercase px-3 py-1.5 rounded-full bg-secondary/15 text-secondary border border-secondary/30 flex items-center gap-1.5 shadow-xs">
                <span class="w-2 h-2 rounded-full bg-secondary animate-pulse"></span>
                ${settings.biometricsEnabled !== false ? 'PIN + Fingerprint' : 'PIN only'}
              </span>
            </div>

            <!-- 2 Lock Options Grid (Fingerprint Passkey & PIN) -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">

              <!-- OPTION 1: WebAuthn Fingerprint / Passkey -->
              <div class="bg-surface-container-high rounded-2xl p-4.5 border-2 ${
                settings.biometricsEnabled !== false
                  ? 'border-primary/60 bg-primary/5 shadow-xs'
                  : 'border-surface-container-highest opacity-70'
              } flex flex-col justify-between gap-4 transition-all">
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <span class="font-headline text-sm font-black text-inverse-surface flex items-center gap-1.5">
                      <span class="material-symbols-outlined text-base text-primary">fingerprint</span>
                      Fingerprint / Passkey
                    </span>

                    <!-- Toggle Button -->
                    ${renderToggleButton({
                      role: 'switch',
                      checked: settings.biometricsEnabled !== false,
                      dataAttrs: { 'data-lock-toggle': 'biometrics' },
                      ariaLabel: 'Fingerprint / Passkey unlock',
                      className: `lock-option-toggle-btn px-3 py-1 rounded-full text-[10px] font-black uppercase transition-all chunky-btn-sm ${
                        settings.biometricsEnabled !== false
                          ? 'bg-primary text-on-primary border-primary-container shadow-xs'
                          : 'bg-surface-container-lowest text-on-surface-variant border-surface-container'
                      }`,
                      content: settings.biometricsEnabled !== false ? '✓ Active' : 'Off'
                    })}
                  </div>
                  <p class="text-xs text-on-surface-variant">Server-verified Touch ID, Face ID, fingerprint, or Windows Hello passkey.</p>
                </div>

                <div class="flex flex-col gap-2 pt-2 border-t border-surface-container-highest/60">
                  <button id="test-biometric-btn" ${settings.biometricsEnabled === false || !isPasskeySupported() ? 'disabled' : ''} class="w-full ${
                    settings.biometricsEnabled !== false && isPasskeySupported()
                      ? 'bg-primary/20 hover:bg-primary/30 text-primary border-primary/40 active:scale-95'
                      : 'bg-surface-container-lowest text-on-surface-variant/40 border-transparent cursor-not-allowed'
                  } font-headline text-xs font-black py-2.5 px-3 rounded-xl border flex items-center justify-center gap-1.5 transition-all">
                    <span class="material-symbols-outlined text-sm">fingerprint</span>
                    Set up fingerprint on this device
                  </button>
                  <span id="biometric-test-feedback" class="text-[9px] font-bold text-on-surface-variant text-center">${isPasskeySupported() ? 'Passkeys are bound to this address (HTTPS required)' : 'Unavailable on plain HTTP (use PIN on this device)'}</span>
                </div>
              </div>

              <!-- OPTION 2: Security PIN -->
              <div class="bg-surface-container-high rounded-2xl p-4.5 border-2 border-secondary/60 bg-secondary/5 shadow-xs flex flex-col justify-between gap-4 transition-all">
                <div class="flex flex-col gap-2">
                  <div class="flex items-center justify-between">
                    <span class="font-headline text-sm font-black text-inverse-surface flex items-center gap-1.5">
                      <span class="material-symbols-outlined text-base text-secondary">pin</span>
                      Parent PIN Gate
                    </span>

                    <span class="px-3 py-1 rounded-full text-[10px] font-black uppercase bg-secondary text-on-secondary border-secondary-container shadow-xs">✓ Always on</span>
                  </div>
                  <p class="text-xs text-on-surface-variant">Require entering your secret 4–8 digit PIN code to unlock the Parent Portal.</p>
                  ${
                    !isPasskeySupported()
                      ? `<p id="pin-http-fallback-note" class="text-[10px] font-bold text-secondary bg-secondary/10 border border-secondary/30 rounded-xl px-2.5 py-1.5 leading-snug">${
                          settings.pinLockEnabled === false
                            ? 'Plain HTTP device detected: PIN fallback stays active on this device because Fingerprint passkeys require HTTPS.'
                            : 'Plain HTTP device detected: this device uses PIN fallback when Fingerprint passkeys are unavailable.'
                        }</p>`
                      : ''
                  }
                </div>

                <div class="flex flex-col gap-2 pt-2 border-t border-surface-container-highest/60">
                  <div class="flex items-center gap-2">
                    <input type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="new-password" aria-label="New parent PIN (4 to 8 digits)" id="parent-setting-pin-input" maxlength="8" placeholder="New 4–8 digit PIN" value="" class="w-full bg-surface-container border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-headline font-black text-secondary tracking-widest text-center focus:border-secondary focus:outline-hidden" />
                    <button id="save-parent-pin-btn" class="bg-secondary text-on-secondary border-secondary-container active:scale-95 font-headline text-xs font-black px-3.5 py-2 rounded-xl chunky-btn-sm whitespace-nowrap">
                      Save PIN
                    </button>
                  </div>
                  <span id="pin-save-feedback" role="status" class="text-[9px] font-bold text-primary text-center hidden">✓ PIN updated!</span>
                  <span id="pin-save-error" role="alert" class="text-[9px] font-bold text-error text-center hidden"></span>
                </div>
              </div>

            </div>

            ${(() => {
              const members = walletService.getMembers();
              if (!members || members.length === 0) return '';
              return `
                <div class="mt-2 pt-4 border-t border-surface-container-highest flex flex-col gap-2">
                  <h4 class="font-headline text-xs font-black uppercase tracking-wider text-on-surface-variant">Joined Household Devices (${members.length})</h4>
                  <div class="flex flex-col gap-2">
                    ${members.map((m) => `
                      <div class="flex items-center justify-between gap-2 bg-surface-container-high rounded-xl px-3 py-2 border border-surface-container-highest">
                        <div class="min-w-0">
                          <div class="text-xs font-black text-inverse-surface truncate">${escapeHtml(m.deviceLabel || 'Hero Device')} <span class="text-[10px] font-bold text-secondary">(${escapeHtml(m.role || 'device')})</span></div>
                          <div class="text-[10px] text-on-surface-variant truncate">${escapeHtml(describeLastSeen(m.lastSeenAt))}</div>
                          <details class="text-[10px] text-on-surface-variant"><summary class="cursor-pointer">Details</summary><span class="break-all">ID: ${escapeHtml(m.uid || '')}</span></details>
                          <div data-revoke-error-for="${escapeHtml(m.uid || '')}" role="alert" class="text-[10px] font-bold text-error hidden"></div>
                        </div>
                        <button data-revoke-member-uid="${escapeHtml(m.uid || '')}" data-revoke-member-device="${escapeHtml(m.deviceId || '')}" class="revoke-ledger-member-btn px-2.5 py-1 rounded-lg bg-error/15 text-error border border-error/30 text-[10px] font-black hover:bg-error/25 active:scale-95"><span>Revoke</span></button>
                      </div>
                    `).join('')}
                  </div>
                </div>
              `;
            })()}
          </div>

          <!-- Task & Button Diagnostics & Clearing Stuck Approvals -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-secondary-container card-shadow flex flex-col gap-4">
            <div class="flex items-center gap-3">
              <div class="w-12 h-12 rounded-2xl bg-secondary text-on-secondary flex items-center justify-center text-2xl shadow-sm">
                <span class="material-symbols-outlined" style="font-variation-settings: 'FILL' 1;">cleaning_services</span>
              </div>
              <div>
                <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Troubleshooting &amp; Button Reset Controls</h3>
                <p class="text-xs text-on-surface-variant font-bold">Clear stuck pending parent approval notifications off buttons if they ever get stuck showing.</p>
              </div>
            </div>

            <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div>
                <h4 class="font-headline text-sm font-black text-inverse-surface">Clear Stuck Pending Approvals</h4>
                <p class="text-xs text-on-surface-variant font-medium">Instantly clears all pending approval badges off buttons and returns all habits and chores to ready status across all child accounts.</p>
              </div>
              <button id="admin-settings-clear-pending-btn" class="bg-error text-on-error font-headline text-xs font-black px-4 py-3 rounded-xl chunky-btn-sm active:scale-95 whitespace-nowrap shadow-xs flex items-center gap-1.5 hover:brightness-110">
                <span class="material-symbols-outlined text-base">mop</span>
                <span>Clear All Pending Approvals</span>
              </button>
            </div>
          </div>

          <!-- Rex the Dino Live AI Voice Companion Settings (Gemini Live & Interactions API) -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary/40 card-shadow flex flex-col gap-5">
            <div class="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
              <div class="flex items-center gap-3">
                <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border-2 border-primary flex items-center justify-center text-2xl shadow-sm">
                  🦖
                </div>
                <div>
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Rex the Dino Live AI Companion</h3>
                  <p class="text-xs text-on-surface-variant font-bold">Configure Google Gemini Live API & Interactions API for real-time toddler voice guidance.</p>
                </div>
              </div>

              <!-- Status Pill -->
              <span class="text-[10px] font-black uppercase px-3 py-1.5 rounded-full bg-primary/20 text-primary border border-primary/40 flex items-center gap-1.5 shadow-xs">
                <span class="w-2 h-2 rounded-full bg-primary animate-pulse"></span>
                Cloud Secret Protection Active
              </span>
            </div>

            <!-- Server-Side Secret Management Architecture Notice -->
            <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col gap-2.5">
              <div class="flex items-center gap-2 text-primary font-headline text-xs font-black">
                <span class="material-symbols-outlined text-base">verified_user</span>
                <span>Server-Side Secret Manager Integration</span>
              </div>
              <p class="text-[11px] text-on-surface-variant leading-relaxed">
                Gemini AI and Voice models are authenticated securely through server-side environment secrets (<code class="font-mono text-inverse-surface bg-surface-container-lowest px-1.5 py-0.5 rounded">GEMINI_API_KEY</code>). API keys are never exposed to client browsers, public URLs, or local storage.
              </p>
            </div>

            <!-- Auto-Listen During Quests Toggle -->
            <div class="bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex items-center justify-between gap-3">
              <div class="flex flex-col gap-0.5">
                <span class="font-headline text-xs font-black text-inverse-surface">Auto-Wake Rex in Easy Mode</span>
                <span class="text-[11px] text-on-surface-variant">Automatically activates Rex's microphone & live voice when a toddler starts any Quest Map mini-game.</span>
              </div>
              ${renderToggleButton({
                id: 'admin-rex-autolisten-toggle',
                role: 'switch',
                checked: Boolean(store.getRexAutoWake()),
                ariaLabel: 'Auto-Wake Rex in Easy Mode',
                className: `px-3.5 py-1.5 rounded-full text-xs font-black uppercase transition-all chunky-btn-sm ${
                  store.getRexAutoWake()
                    ? 'bg-primary text-on-primary border-primary-container shadow-xs'
                    : 'bg-surface-container-lowest text-on-surface-variant border-surface-container'
                }`,
                content: store.getRexAutoWake() ? '✓ Enabled' : 'Disabled'
              })}
            </div>

            <!-- DEDICATED PARENTAL CONTROLS SUITE (Bedtime, Tone, Chat Limits & Topic Restrictions) -->
            <div class="bg-surface-container-high rounded-2xl p-5 border-2 border-secondary-container/60 flex flex-col gap-4">
              <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
                <div class="flex items-center gap-2.5">
                  <span class="material-symbols-outlined text-secondary text-xl">tune</span>
                  <div>
                    <h4 class="font-headline text-sm font-black text-inverse-surface">Parental Rules & Screen-Time Guardrails</h4>
                    <p class="text-[10px] text-on-surface-variant font-bold">Enforced by Rex before every chat prompt</p>
                  </div>
                </div>
                <span id="companion-rules-feedback" role="status" class="text-[10px] font-bold text-primary hidden"></span>
                <button id="admin-save-companion-rules-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn-sm active:scale-95 shadow-xs hover:brightness-110 flex items-center gap-1.5">
                  <span class="material-symbols-outlined text-sm">verified_user</span>
                  <span>Save Rules</span>
                </button>
              </div>

              <!-- 0. Rex chat on/off -->
              <div class="flex items-center justify-between gap-3">
                <div class="flex flex-col gap-0.5">
                  <span class="text-xs font-black text-inverse-surface">🦖 Rex Chat</span>
                  <span class="text-[10px] text-on-surface-variant">When off, Rex rests and won't chat with any kid until you turn him back on.</span>
                </div>
                <button id="admin-companion-enabled-toggle" aria-pressed="${settings.companionEnabled !== false}" class="px-3.5 py-1.5 rounded-full text-xs font-black uppercase transition-all chunky-btn-sm ${
                  settings.companionEnabled !== false
                    ? 'bg-primary text-on-primary border-primary-container shadow-xs'
                    : 'bg-surface-container-lowest text-on-surface-variant border-surface-container'
                }">${settings.companionEnabled !== false ? '✓ On' : 'Off'}</button>
              </div>

              <!-- 1. Companion Tone Style (Bedtime Hour is co-located in Safety & Screen Time -> Bedtime Schedule) -->
              <div class="flex flex-col gap-1.5 pt-2 border-t border-surface-container-highest">
                <label class="text-xs font-black text-inverse-surface">🎭 Companion Tone & Personality</label>
                <div class="grid grid-cols-3 gap-2">
                  ${[
                    { id: 'energetic', label: '⚡ Energetic', desc: 'Bouncy & Adventurous' },
                    { id: 'gentle', label: '🌸 Gentle', desc: 'Soothing & Loving' },
                    { id: 'focused', label: '🎯 Focused', desc: 'Study & Habit Helper' }
                  ].map((t) => {
                    const isSelected = (settings.tone || 'energetic') === t.id;
                    return `
                    <button data-companion-tone="${t.id}" class="companion-tone-btn p-2 rounded-xl text-left border flex flex-col gap-0.5 transition-all ${
                      isSelected
                        ? 'bg-primary text-on-primary border-primary-container shadow-xs'
                        : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                    }">
                      <span class="text-xs font-headline font-black">${t.label}</span>
                      <span class="text-[9px] ${isSelected ? 'text-on-primary/90' : 'text-on-surface-variant'}">${t.desc}</span>
                    </button>
                  `;
                  }).join('')}
                </div>
              </div>

              <!-- 3. Maximum Daily Chat Turns Limit -->
              <div class="flex flex-col gap-1.5 pt-2 border-t border-surface-container-highest">
                <label class="text-xs font-black text-inverse-surface">⏳ Daily Chat Turn Limit (Screen Time)</label>
                <div class="grid grid-cols-4 gap-2">
                  ${[10, 20, 30, UNLIMITED_COMPANION_TURNS].map((limit) => {
                    const isSelected = (settings.maxDailyTurns ?? 30) === limit;
                    const label = limit === UNLIMITED_COMPANION_TURNS ? 'Unlimited' : `${limit} Turns`;
                    return `
                    <button data-companion-turns="${limit}" class="companion-turns-btn py-2 px-1 rounded-xl text-xs font-headline font-black transition-all border ${
                      isSelected
                        ? 'bg-secondary text-on-secondary border-secondary-container shadow-xs'
                        : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border-surface-container-highest'
                    }">
                      ${label}
                    </button>
                  `;
                  }).join('')}
                </div>
              </div>

              <!-- 4. Focus Areas Checkable Tags -->
              <div class="flex flex-col gap-1.5 pt-2 border-t border-surface-container-highest">
                <label class="text-xs font-black text-inverse-surface">🌟 Priority Habit Focus Areas</label>
                <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  ${[
                    { id: 'brushing_teeth', label: '🪥 Brushing Teeth' },
                    { id: 'cleaning_toys', label: '🧸 Cleaning Toys' },
                    { id: 'healthy_meals', label: '🥦 Healthy Veggies' },
                    { id: 'drinking_water', label: '💧 Drinking Water' },
                    { id: 'reading_homework', label: '📚 Reading & Stories' },
                    { id: 'bedtime_rest', label: '😴 Bedtime Routine' }
                  ].map((item) => {
                    const focusList = settings.focusAreas || ['brushing_teeth', 'cleaning_toys'];
                    const isChecked = focusList.includes(item.id);
                    return `
                    <button data-focus-area="${item.id}" class="companion-focus-tag-btn p-2 rounded-xl text-xs font-headline font-black border flex items-center justify-between transition-all ${
                      isChecked
                        ? 'bg-primary/20 text-primary border-primary/50 shadow-xs'
                        : 'bg-surface-container text-on-surface-variant border-surface-container-highest opacity-70'
                    }">
                      <span>${item.label}</span>
                      <span class="text-xs">${isChecked ? '✓' : '+'}</span>
                    </button>
                  `;
                  }).join('')}
                </div>
              </div>

              <!-- 5. Unified Household Blocked Topics (Updates both Rex chat and Bedtime Stories) -->
              <div class="flex flex-col gap-2 pt-2 border-t border-surface-container-highest">
                <label for="blocked-topics-input" class="text-xs font-black text-inverse-surface">🚫 Household Blocked Topics (Rex &amp; Stories)</label>
                <p class="text-[11px] text-on-surface-variant">Adding or removing a topic updates both Rex voice chat restrictions and Bedtime Story topic filters immediately (up to ${AVOID_MAX}).</p>
                <div id="blocked-topics-chips" class="flex flex-wrap gap-2">
                  ${(store.getUnifiedBlockedTopics ? store.getUnifiedBlockedTopics() : (settings.restrictedTopics || []))
                    .map(
                      (t) => `<span class="inline-flex items-center gap-1 bg-secondary/15 text-secondary border border-secondary/30 rounded-full pl-3 pr-1 py-1 text-xs font-bold">${escapeHtml(t)}<button type="button" data-remove-blocked-topic="${escapeHtml(t)}" class="w-7 h-7 rounded-full hover:bg-secondary/20 flex items-center justify-center" aria-label="Remove ${escapeHtml(t)}"><span class="material-symbols-outlined text-sm">close</span></button></span>`
                    )
                    .join('') || '<span class="text-xs text-on-surface-variant">None yet.</span>'}
                </div>
                <div class="flex gap-2">
                  <input
                    type="text"
                    id="blocked-topics-input"
                    data-keep-draft="rex-topics"
                    maxlength="30"
                    placeholder="e.g. scary monsters, spiders"
                    class="flex-1 bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3.5 py-2.5 text-xs text-inverse-surface focus:outline-hidden focus:border-secondary font-medium min-h-[44px]"
                  />
                  <button id="blocked-topics-add" type="button" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 rounded-xl min-h-[44px] active:scale-95">Add</button>
                </div>
              </div>
            </div>

            <!-- Diagnostics / Test Button -->
            <div class="flex items-center justify-between pt-1">
              <span class="text-[11px] text-on-surface-variant italic">Test bidirectional voice audio to ensure microphone and speakers are functioning.</span>
              <button id="admin-test-rex-voice-btn" class="bg-secondary/20 hover:bg-secondary/30 text-secondary border border-secondary/40 font-headline text-xs font-black px-4 py-2.5 rounded-xl flex items-center gap-1.5 chunky-btn-sm active:scale-95 shadow-xs">
                <span class="material-symbols-outlined text-base">record_voice_over</span>
                <span>Test Live Rex Voice</span>
              </button>
            </div>
          </div>

        </section>
      `
          : ''
      }

      </div>

      <!-- Modals for Kids & Household Management -->
      ${renderAddKidModal()}
      ${renderEditKidModal()}
      ${renderDeleteKidModal()}
      ${renderNewHouseholdModal()}
      ${renderAddParentModal()}
      ${renderPhotoProofZoomModal()}

    </div>
  `;
}

function renderPhotoProofZoomModal() {
  if (!zoomedProofPhotoUrl) return '';
  return `
    <div id="admin-proof-zoom-backdrop" class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-primary rounded-4xl max-w-xl w-full card-shadow-lg flex flex-col overflow-hidden animate-scale-up">
        <div class="bg-linear-to-r from-primary to-emerald-600 p-4 text-white flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            <span class="material-symbols-outlined text-xl">photo_camera</span>
            <h3 class="font-headline text-base font-black">Chore Proof Verification Photo</h3>
          </div>
          <button id="admin-proof-zoom-close-btn" class="w-8 h-8 rounded-full bg-black/20 hover:bg-black/40 text-white flex items-center justify-center">
            <span class="material-symbols-outlined text-lg">close</span>
          </button>
        </div>

        <div class="p-4 bg-black flex items-center justify-center min-h-[300px]">
          <img src="${escapeHtml(safeImageUrl(zoomedProofPhotoUrl))}" class="max-h-[60vh] max-w-full object-contain rounded-xl shadow-inner" alt="Full Chore Proof Photo" />
        </div>

        <div class="p-4 bg-surface-container flex items-center justify-between border-t border-surface-container-highest">
          <span class="text-xs text-on-surface-variant font-bold">✨ High resolution proof captured by hero</span>
          <button id="admin-proof-zoom-dismiss-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-2.5 rounded-xl chunky-btn-sm active:scale-95 shadow-sm">
            Done Inspecting
          </button>
        </div>
      </div>
    </div>
  `;
}

function renderAddParentModal() {
  if (!isAddParentModalOpen) return '';
  return `
    <div id="add-parent-modal-backdrop" class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col gap-4">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-secondary text-2xl">person_add</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Add Parent Administrator</h2>
          </div>
          <button id="add-parent-modal-close-btn" class="text-on-surface-variant hover:text-error text-2xl p-1">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>

        <div class="flex flex-col gap-4">
          <div>
            ${renderFormField({
              id: 'new-parent-email',
              label: 'Parent Email Address *',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              wrapperClass: null,
              controlHtml: `<input type="email" id="new-parent-email" placeholder="e.g. parent@family.com" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
            })}
            <span class="text-[10px] text-on-surface-variant font-medium mt-1 block">Used for Google Sign-In and adult authorization permissions</span>
          </div>

          ${renderFormField({
            id: 'new-parent-name',
            label: 'Parent Name / Nickname',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-parent-name" placeholder="e.g. Mom, Dad, Grandma" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
          })}

          ${renderFormField({
            id: 'new-parent-role',
            label: 'Administrator Role',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<select id="new-parent-role" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden">
              <option value="admin">Co-Parent Admin (Approvals, Balances & Settings)</option>
              <option value="owner">Household Co-Owner (Full Authority)</option>
            </select>`
          })}
        </div>

        <div class="flex gap-2.5 pt-3 border-t border-surface-container-highest">
          <button id="add-parent-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button id="add-parent-submit-btn" class="flex-1 bg-secondary text-on-secondary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
            Authorize Parent
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderAddKidModal() {
  if (!isAddKidModalOpen) return '';
  return `
    <div id="add-kid-modal-backdrop" class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-primary rounded-4xl p-6 max-w-lg w-full card-shadow-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-primary text-2xl">person_add</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Add New Adventurer</h2>
          </div>
          <button id="add-kid-modal-close-btn" class="text-on-surface-variant hover:text-error text-2xl p-1">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>

        <div class="flex flex-col gap-4">
          ${renderFormField({
            id: 'new-kid-name',
            label: "Child's Name",
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-kid-name" placeholder="e.g. Liam, Leo, Noah" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-primary focus:outline-hidden" />`
          })}

          ${renderFormField({
            id: 'new-kid-role',
            label: 'Adventurer Title / Role',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-kid-role" placeholder="e.g. Dragon Explorer, Cyber Knight" value="Dragon Explorer" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-primary focus:outline-hidden" />`
          })}

          <!-- Photo Upload Option -->
          <div class="flex items-center gap-3 p-3 bg-surface-container-high rounded-2xl border-2 border-surface-container-highest">
            <div class="w-14 h-14 rounded-full border-2 border-primary overflow-hidden shrink-0 bg-surface-variant relative shadow-inner">
              ${renderAccessibleImage({
                id: 'new-kid-avatar-preview',
                src: selectedAvatarUrl,
                fallbackSrc: KID_AVATARS[0].url,
                alt: 'Selected child avatar preview',
                className: 'w-full h-full object-cover'
              })}
            </div>
            <div class="flex flex-col flex-1 min-w-0">
              <span class="text-xs font-headline font-black text-inverse-surface">Upload Child's Photo</span>
              <span class="text-[10px] text-on-surface-variant font-bold">Upload a photo or pick an avatar below</span>
            </div>
            <label for="new-kid-photo-input" class="bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2.5 rounded-xl chunky-btn-sm border-primary-container cursor-pointer hover:brightness-110 active:scale-95 flex items-center gap-1.5 shadow-xs">
              <span class="material-symbols-outlined text-sm">photo_camera</span>
              Upload
            </label>
            <input type="file" id="new-kid-photo-input" accept="image/*" class="hidden" />
          </div>

          <div>
            <label class="block text-xs font-black text-on-surface-variant uppercase mb-1">Or Select 3D Preset Avatar</label>
            <div class="grid grid-cols-4 gap-2.5">
              ${KID_AVATARS.map((av) => `
                <button type="button" data-avatar-id="${escapeHtml(av.id)}" data-avatar-url="${escapeHtml(safeImageUrl(av.url))}" class="new-kid-avatar-choice rounded-2xl p-1.5 border-3 transition-all flex flex-col items-center gap-1 ${selectedAvatarUrl === av.url ? 'border-primary bg-primary/20 scale-102 ring-2 ring-primary' : 'border-surface-container-highest bg-surface-container-high hover:border-primary/50'}">
                  ${renderAccessibleImage({
                    src: av.url,
                    decorative: true,
                    className: 'w-12 h-12 rounded-full object-cover'
                  })}
                  <span class="text-[9px] font-bold text-white truncate w-full text-center">${av.label}</span>
                </button>
              `).join('')}
            </div>
            <input type="hidden" id="new-kid-avatar-val" value="${escapeHtml(safeImageUrl(selectedAvatarUrl, KID_AVATARS[0].url))}" />
          </div>

          <div>
            <label class="block text-xs font-black text-on-surface-variant uppercase mb-1">Learning Difficulty Level (Quest Map Games)</label>
            <div class="grid grid-cols-3 gap-2">
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 border-surface-container-highest bg-surface-container-high cursor-pointer text-center new-diff-choice-label hover:border-primary/60">
                <input type="radio" name="new-kid-diff" value="easy" class="hidden" />
                <span class="text-xs font-black text-primary">🟢 Easy</span>
                <span class="text-[9px] text-on-surface-variant font-bold">Age 3–4 (Voice)</span>
              </label>
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 border-secondary bg-secondary/15 cursor-pointer text-center new-diff-choice-label">
                <input type="radio" name="new-kid-diff" value="medium" class="hidden" checked />
                <span class="text-xs font-black text-secondary">🟡 Medium</span>
                <span class="text-[9px] text-on-surface-variant font-bold">Age 5–6 (Reading)</span>
              </label>
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 border-surface-container-highest bg-surface-container-high cursor-pointer text-center new-diff-choice-label hover:border-error/60">
                <input type="radio" name="new-kid-diff" value="hard" class="hidden" />
                <span class="text-xs font-black text-error">🔵 Hard</span>
                <span class="text-[9px] text-on-surface-variant font-bold">Age 7–9 (Math)</span>
              </label>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            ${renderFormField({
              id: 'new-kid-coins',
              label: 'Starting Tokens 🪙',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="new-kid-coins" value="50" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-secondary focus:border-secondary focus:outline-hidden" />`
            })}
            ${renderFormField({
              id: 'new-kid-points',
              label: 'Starting Points ⭐',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="new-kid-points" value="0" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-tertiary focus:border-tertiary focus:outline-hidden" />`
            })}
          </div>
        </div>

        <div class="flex gap-2.5 pt-3 border-t border-surface-container-highest">
          <button id="add-kid-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button id="add-kid-submit-btn" class="flex-1 bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-primary-container shadow-sm hover:brightness-110 active:scale-95">
            Create Adventurer
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderEditKidModal() {
  if (!editingKid) return '';
  return `
    <div id="edit-kid-modal-backdrop" class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-lg w-full card-shadow-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-secondary text-2xl">edit</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Edit ${escapeHtml(editingKid.name)}</h2>
          </div>
          <button id="edit-kid-modal-close-btn" class="text-on-surface-variant hover:text-error text-2xl p-1">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>

        <div class="flex flex-col gap-4">
          ${renderFormField({
            id: 'edit-kid-name',
            label: "Child's Name",
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="edit-kid-name" value="${escapeHtml(editingKid.name)}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
          })}

          ${renderFormField({
            id: 'edit-kid-role',
            label: 'Adventurer Title / Role',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="edit-kid-role" value="${escapeHtml(editingKid.role)}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
          })}

          <!-- Photo Upload Option -->
          <div class="flex items-center gap-3 p-3 bg-surface-container-high rounded-2xl border-2 border-surface-container-highest">
            <div class="w-14 h-14 rounded-full border-2 border-secondary overflow-hidden shrink-0 bg-surface-variant relative shadow-inner">
              ${renderAccessibleImage({
                id: 'edit-kid-avatar-preview',
                src: editingKid.avatar,
                fallbackSrc: KID_AVATARS[0].url,
                alt: `${editingKid.name || 'Child'} avatar preview`,
                className: 'w-full h-full object-cover'
              })}
            </div>
            <div class="flex flex-col flex-1 min-w-0">
              <span class="text-xs font-headline font-black text-inverse-surface">Custom Profile Photo</span>
              <span class="text-[10px] text-on-surface-variant font-bold">Upload a photo of your child from this device</span>
            </div>
            <label for="edit-kid-photo-input" class="bg-secondary text-on-secondary font-headline text-xs font-black px-3.5 py-2.5 rounded-xl chunky-btn-sm border-secondary-container cursor-pointer hover:brightness-110 active:scale-95 flex items-center gap-1.5 shadow-xs">
              <span class="material-symbols-outlined text-sm">photo_camera</span>
              Upload
            </label>
            <input type="file" id="edit-kid-photo-input" accept="image/*" class="hidden" />
          </div>

          <div>
            <label class="block text-xs font-black text-on-surface-variant uppercase mb-1">Or Select 3D Preset Avatar</label>
            <div class="grid grid-cols-4 gap-2.5">
              ${KID_AVATARS.map((av) => `
                <button type="button" data-avatar-id="${escapeHtml(av.id)}" data-avatar-url="${escapeHtml(safeImageUrl(av.url))}" class="edit-kid-avatar-choice rounded-2xl p-1.5 border-3 transition-all flex flex-col items-center gap-1 ${editingKid.avatar === av.url ? 'border-secondary bg-secondary/20 scale-102 ring-2 ring-secondary' : 'border-surface-container-highest bg-surface-container-high hover:border-secondary/50'}">
                  ${renderAccessibleImage({
                    src: av.url,
                    decorative: true,
                    className: 'w-12 h-12 rounded-full object-cover'
                  })}
                  <span class="text-[9px] font-bold text-white truncate w-full text-center">${av.label}</span>
                </button>
              `).join('')}
            </div>
            <input type="hidden" id="edit-kid-avatar-val" value="${escapeHtml(safeImageUrl(editingKid.avatar, KID_AVATARS[0].url))}" />
          </div>

          <div>
            <label class="block text-xs font-black text-on-surface-variant uppercase mb-1">Learning Difficulty Level</label>
            <div class="grid grid-cols-3 gap-2">
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'easy' ? 'border-primary bg-primary/20 text-primary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}">
                <input type="radio" name="edit-kid-diff" value="easy" class="hidden" ${editingKid.gameDifficulty === 'easy' ? 'checked' : ''} />
                <span class="text-xs font-black">🟢 Easy</span>
                <span class="text-[9px] font-bold">Age 3–4 (Voice)</span>
              </label>
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'medium' ? 'border-secondary bg-secondary/20 text-secondary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}">
                <input type="radio" name="edit-kid-diff" value="medium" class="hidden" ${editingKid.gameDifficulty === 'medium' ? 'checked' : ''} />
                <span class="text-xs font-black">🟡 Medium</span>
                <span class="text-[9px] font-bold">Age 5–6 (Reading)</span>
              </label>
              <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'hard' ? 'border-error bg-error/20 text-error' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}">
                <input type="radio" name="edit-kid-diff" value="hard" class="hidden" ${editingKid.gameDifficulty === 'hard' ? 'checked' : ''} />
                <span class="text-xs font-black">🔵 Hard</span>
                <span class="text-[9px] font-bold">Age 7–9 (Math)</span>
              </label>
            </div>
          </div>

          <div class="grid grid-cols-3 gap-3">
            ${renderFormField({
              id: 'edit-kid-level',
              label: 'Level ★',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-level" value="${editingKid.level}" min="1" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
            })}
            ${renderFormField({
              id: 'edit-kid-coins',
              label: 'Tokens 🪙',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-coins" value="${editingKid.coins || 0}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-secondary focus:border-secondary focus:outline-hidden" />`
            })}
            ${renderFormField({
              id: 'edit-kid-points',
              label: 'Points ⭐',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-points" value="${editingKid.points || 0}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-tertiary focus:border-tertiary focus:outline-hidden" />`
            })}
          </div>

          <!-- Per-Child Reading Level -->
          <div>
            <label class="block text-xs font-black text-on-surface-variant uppercase mb-1">Reading Level</label>
            <div class="grid grid-cols-3 gap-2">
              ${READING_LEVEL_OPTIONS.map((lvl) => {
                const currentReading = sanitizeReadingLevel(editingKid.readingLevel);
                const checked = currentReading === lvl.id;
                return `
                  <label class="flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-reading-choice-label ${checked ? 'border-primary bg-primary/20 text-primary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}">
                    <input type="radio" name="edit-kid-reading" value="${lvl.id}" class="hidden" ${checked ? 'checked' : ''} />
                    <span class="text-xs font-black">${lvl.label}</span>
                    <span class="text-[9px] font-bold">${lvl.shortDesc}</span>
                  </label>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Per-Child Focus Habits (Rex Coaching) -->
          <div>
            <div class="flex items-center justify-between mb-1">
              <label class="block text-xs font-black text-on-surface-variant uppercase">Focus Habits (Rex Coaching)</label>
              <span class="text-[10px] font-bold text-on-surface-variant">Max ${MAX_HERO_FOCUS_HABITS}</span>
            </div>
            <div class="flex flex-wrap gap-2" id="edit-kid-focus-habits-group">
              ${HERO_FOCUS_HABIT_OPTIONS.map((opt) => {
                const currentHabits = sanitizeFocusHabits(editingKid.focusHabits);
                const isSelected = currentHabits.includes(opt.id);
                return `
                  <button
                    type="button"
                    data-edit-habit="${opt.id}"
                    data-active="${isSelected ? 'true' : 'false'}"
                    class="edit-kid-habit-chip px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                      isSelected
                        ? 'bg-primary/20 border-primary text-primary'
                        : 'bg-surface-container-high border-surface-container-highest text-on-surface-variant hover:text-inverse-surface'
                    }"
                  >${opt.emoji} ${opt.label}${isSelected ? ' ✓' : ''}</button>
                `;
              }).join('')}
            </div>
          </div>

          <!-- Per-Child Adventure Interests -->
          <div>
            <div class="flex items-center justify-between mb-1">
              <label for="edit-kid-add-interest-input" class="block text-xs font-black text-on-surface-variant uppercase">Adventure Interests</label>
              <span class="text-[10px] font-bold text-on-surface-variant">Max ${MAX_HERO_INTERESTS} tags (${MAX_HERO_INTEREST_LENGTH} chars)</span>
            </div>
            <div class="flex flex-wrap gap-1.5 mb-2" id="edit-kid-interests-container">
              ${sanitizeInterests(editingKid.interests).map((tag) => `
                <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-surface-container-high border border-surface-container-highest text-xs font-bold text-inverse-surface">
                  <span>${escapeHtml(tag)}</span>
                  <button type="button" class="edit-kid-remove-interest-btn text-on-surface-variant hover:text-error leading-none" data-interest="${escapeHtml(tag)}" aria-label="Remove ${escapeHtml(tag)}">×</button>
                </span>
              `).join('')}
            </div>
            <div class="flex items-center gap-2">
              <input
                type="text"
                id="edit-kid-add-interest-input"
                maxlength="${MAX_HERO_INTEREST_LENGTH}"
                placeholder="e.g. Dinosaurs, Space, Soccer"
                class="flex-1 bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-secondary focus:outline-hidden"
              />
              <button type="button" id="edit-kid-add-interest-btn" class="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-xs font-black text-inverse-surface">Add</button>
            </div>
          </div>
        </div>

        <div class="flex gap-2.5 pt-3 border-t border-surface-container-highest">
          <button id="edit-kid-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button id="edit-kid-submit-btn" class="flex-1 bg-secondary text-on-secondary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
            Save Changes
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderDeleteKidModal() {
  if (!deletingKid) return '';
  return `
    <div id="delete-kid-modal-backdrop" class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-error rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col items-center text-center gap-4 animate-scale-up">
        
        <div class="w-16 h-16 rounded-3xl bg-error/20 text-error flex items-center justify-center text-3xl border-2 border-error/40 shadow-sm">
          <span class="material-symbols-outlined text-4xl">delete_forever</span>
        </div>

        <div>
          <h2 class="font-headline text-xl font-black text-inverse-surface">Delete ${escapeHtml(deletingKid.name)}?</h2>
          <p class="text-xs text-on-surface-variant font-bold mt-1.5 leading-relaxed">
            Are you sure you want to remove <strong>${escapeHtml(deletingKid.name)}</strong> from the family roster? Their quest records, level, and coin balances will be removed.
          </p>
        </div>

        <div class="flex gap-2.5 w-full pt-2">
          <button id="delete-kid-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Keep Kid
          </button>
          <button id="delete-kid-confirm-btn" class="flex-1 bg-error text-on-error font-headline text-xs font-black py-3 rounded-xl chunky-btn border-error-container shadow-sm hover:brightness-110 active:scale-95">
            Yes, Delete
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderNewHouseholdModal() {
  if (!isNewHouseholdModalOpen) return '';
  return `
    <div id="new-household-modal-backdrop" class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col gap-4 animate-scale-up">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            <span class="material-symbols-outlined text-secondary text-2xl">add_home</span>
            <h2 class="font-headline text-xl font-black text-inverse-surface">Create New Household</h2>
          </div>
          <button id="new-household-close-btn" class="text-on-surface-variant hover:text-error text-2xl p-1">
            <span class="material-symbols-outlined">close</span>
          </button>
        </div>

        <div class="flex flex-col gap-3">
          <p class="text-xs text-on-surface-variant font-bold leading-relaxed">
            Creating a new household will generate a brand new unique family cloud sync code so you can link all your family's devices cleanly.
          </p>

          ${renderFormField({
            id: 'new-household-name-input',
            label: 'Family Household Name',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-household-name-input" placeholder="e.g. The Miller Family" value="The Hero Family" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary focus:outline-hidden" />`
          })}
        </div>

        <div class="flex gap-2.5 pt-2 border-t border-surface-container-highest">
          <button id="new-household-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button id="new-household-submit-btn" class="flex-1 bg-secondary text-on-secondary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95">
            Create Household
          </button>
        </div>

      </div>
    </div>
  `;
}

export function attachParentPortalListeners() {
  document.getElementById('parent-fridge-mode-btn')?.addEventListener('click', () => {
    Sound.click();
    setFridgeMode(true);
    store.navigate('fridge');
  });
  document.getElementById('parent-reload-latest-btn')?.addEventListener('click', () => {
    Sound.click();
    if (typeof window.forceAppHardRefresh === 'function') window.forceAppHardRefresh();
    else window.location.reload();
  });
  const lockExitBtn = document.getElementById('admin-lock-exit-btn');
  if (lockExitBtn) {
    lockExitBtn.addEventListener('click', () => {
      Sound.click();
      store.lockParentSession();
    });
  }

  // Security & Biometric gate toggle settings
  document.querySelectorAll('.lock-option-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const type = btn.getAttribute('data-lock-toggle');
      const settings = store.getState().parentSettings || {};

      // The PIN is always on (it is the way in on every device, and the only one
      // on plain-HTTP devices like the Pi). Only Fingerprint can be switched off.
      if (type !== 'biometrics') return;
      Sound.click();
      store.updateParentSettings({ biometricsEnabled: settings.biometricsEnabled === false });
    });
  });

  // Security PIN and Passkey registration
  const savePinBtn = document.getElementById('save-parent-pin-btn');
  const settingPinInput = document.getElementById('parent-setting-pin-input');
  if (savePinBtn && settingPinInput) {
    const submitPin = async () => {
      const val = String(settingPinInput.value || '').trim();
      // Same result shape on the legacy system and the ledger: { success, error }.
      const res = await store.setParentPin(val);
      if (!res.success) {
        Sound.hit();
        const errEl = document.getElementById('pin-save-error');
        if (errEl) {
          errEl.textContent = res.error || 'Could not update PIN.';
          errEl.classList.remove('hidden');
        }
        return;
      }
      Sound.fanfare();
      const input = document.getElementById('parent-setting-pin-input');
      if (input) input.value = '';
      // Saving may have re-rendered the panel: flashFeedback looks the element up again.
      flashFeedback('pin-save-feedback', `✓ PIN ${savedLabel()}`);
    };
    savePinBtn.addEventListener('click', submitPin);
    settingPinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPin();
      }
    });
  }

  const testBioBtn = document.getElementById('test-biometric-btn');
  const bioFeedback = document.getElementById('biometric-test-feedback');
  if (testBioBtn) {
    testBioBtn.addEventListener('click', async () => {
      Sound.click();
      try {
        const label = getDeviceFriendlyName();
        const res = await registerPasskey(label);
        if (res && res.registered) {
          Sound.fanfare();
          if (bioFeedback) {
            bioFeedback.textContent = '✓ Fingerprint passkey registered on this device!';
            bioFeedback.className = 'text-[10px] font-black text-primary';
          }
        }
      } catch (err) {
        Sound.hit();
        if (bioFeedback) {
          bioFeedback.textContent = '✕ ' + (err.message || 'Passkey setup failed.');
          bioFeedback.className = 'text-[10px] font-bold text-error';
        }
      }
    });
  }

  document.querySelectorAll('.revoke-ledger-member-btn').forEach((btn) => {
    attachTwoTapConfirm(btn, async () => {
      const targetUid = btn.getAttribute('data-revoke-member-uid') || '';
      const deviceId = btn.getAttribute('data-revoke-member-device') || '';
      const errorEl = document.querySelector(`[data-revoke-error-for="${CSS.escape(targetUid)}"]`);
      Sound.click();
      try {
        await ledgerClient.run('revokeDevice', { targetUid, deviceId }, { queueOnNetworkError: false });
        Sound.fanfare();
      } catch (err) {
        Sound.hit();
        if (errorEl) {
          errorEl.textContent = err?.message || 'Could not remove this device. Try again.';
          errorEl.classList.remove('hidden');
        }
      }
    }, { armedLabel: 'Tap again' });
  });

  // Rex the Dino Live AI Settings Listeners (Server-Side Managed)


  document.querySelectorAll('.rex-voice-select-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const voice = btn.getAttribute('data-voice-id');
      if (voice) {
        Sound.click();
        store.setRexVoicePersona(voice);
      }
    });
  });

  document.querySelectorAll('.rex-voice-preview-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Listening to a voice doesn't pick it: only tapping the voice card saves.
      const persona = getRexVoicePersona(btn.getAttribute('data-rex-voice-preview'));
      previewRexPersona(persona, `Rawr! Hi, I'm Rex! This is my ${persona.label} voice!`).catch(() => {});
    });
  });

  document.querySelectorAll('.bedtime-voice-select-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const petId = btn.getAttribute('data-bedtime-voice-pet-id') || '';
      Sound.click();
      store.setBedtimeNarratorPetId(petId || null);
    });
  });

  // Companion Phrases Manager Listeners
  const addPhraseBtn = document.getElementById('parent-add-phrase-btn');
  const newPhraseInput = document.getElementById('parent-new-phrase-input');
  const newPhraseCat = document.getElementById('parent-new-phrase-category');
  const submitNewPhrase = () => {
    const val = (newPhraseInput?.value || '').trim();
    if (!val) return;
    Sound.coin?.();
    if (newPhraseInput) newPhraseInput.value = '';
    store.addCompanionPhrase(val, newPhraseCat?.value || 'custom'); // saves and re-renders
  };
  addPhraseBtn?.addEventListener('click', submitNewPhrase);
  newPhraseInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      submitNewPhrase();
    }
  });

  document.getElementById('parent-precache-phrases-btn')?.addEventListener('click', (e) => {
    Sound.chirp?.();
    const btn = e.currentTarget;
    const phrases = (store.getCompanionPhrases?.() || []).map((p) => p.text).filter(Boolean);
    if (btn) {
      btn.innerHTML = '<span class="material-symbols-outlined text-sm animate-spin">sync</span><span>Caching...</span>';
    }
    const show = (icon, label) => {
      if (btn && btn.isConnected) btn.innerHTML = `<span class="material-symbols-outlined text-sm">${icon}</span><span>${escapeHtml(label)}</span>`;
    };
    // Report what actually happened instead of a fixed "done" timer.
    prewarmPhrasesAudio(phrases, store.getActivePet?.()?.id || 'rex')
      .then((count) => {
        if (count > 0) show('check_circle', `${count} voice line${count === 1 ? '' : 's'} ready`);
        else show('error', 'Nothing to cache');
      })
      .catch(() => show('error', "Couldn't cache voices"));
  });

  attachTwoTapConfirm(document.getElementById('parent-reset-phrases-btn'), () => {
    Sound.click();
    editingCompanionPhraseId = null;
    store.resetCompanionPhrasesToDefault();
  }, { armedLabel: 'Tap again to reset' });

  document.querySelectorAll('.parent-preview-phrase-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rawText = btn.getAttribute('data-phrase-text') || '';
      if (!rawText) return;
      Sound.pop?.();
      const kidName = store.getSelectedHero?.()?.name || 'Little Hero';
      const activePetId = store.getActivePet?.()?.id || 'rex';
      speakCompanion(rawText.replace(/\{name\}/gi, kidName), activePetId);
    });
  });

  document.querySelectorAll('.parent-edit-phrase-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click();
      editingCompanionPhraseId = btn.getAttribute('data-phrase-id') || null;
      store.notify();
    });
  });

  document.getElementById('parent-cancel-edit-phrase-btn')?.addEventListener('click', () => {
    Sound.click();
    editingCompanionPhraseId = null;
    store.notify();
  });

  const saveEditPhraseBtn = document.getElementById('parent-save-edit-phrase-btn');
  const editPhraseInput = document.getElementById('parent-edit-phrase-input');
  const commitPhraseEdit = () => {
    const id = saveEditPhraseBtn?.getAttribute('data-phrase-id') || editingCompanionPhraseId;
    const nextVal = (editPhraseInput?.value || '').trim();
    editingCompanionPhraseId = null;
    let saved = false;
    if (id && nextVal) {
      Sound.coin?.();
      saved = store.updateCompanionPhrase(id, nextVal); // saves and re-renders
    }
    if (!saved) store.notify(); // still close the editor
  };
  saveEditPhraseBtn?.addEventListener('click', commitPhraseEdit);
  editPhraseInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitPhraseEdit();
    } else if (e.key === 'Escape') {
      editingCompanionPhraseId = null;
      store.notify();
    }
  });

  document.querySelectorAll('.parent-delete-phrase-btn').forEach((btn) => {
    attachTwoTapConfirm(btn, () => {
      const id = btn.getAttribute('data-phrase-id');
      if (!id) return;
      Sound.click();
      if (editingCompanionPhraseId === id) editingCompanionPhraseId = null;
      if (!store.deleteCompanionPhrase(id)) store.notify(); // nothing deleted (last phrase): put the button back
    }, { armedHtml: '<span class="material-symbols-outlined text-sm text-red-400">check</span>', armedTitle: 'Tap again to delete' });
  });

  const autoListenToggle = document.getElementById('admin-rex-autolisten-toggle');
  if (autoListenToggle) {
    autoListenToggle.addEventListener('click', () => {
      Sound.click();
      store.setRexAutoWake(!store.getRexAutoWake());
    });
  }

  const testRexBtn = document.getElementById('admin-test-rex-voice-btn');
  if (testRexBtn) {
    testRexBtn.addEventListener('click', () => {
      Sound.chirp();
      const persona = store.getRexVoicePersona();
      // Open Live Rex only after the voice check ends, so two voices never play at once.
      let opened = false;
      const openLive = () => {
        if (opened) return;
        opened = true;
        clearTimeout(fallback);
        store.toggleLiveRexModal(true);
      };
      // In case the device never reports the end of speech.
      const fallback = setTimeout(openLive, 8000);
      speakCompanion(`Rex voice check with my ${persona.label} voice! Can you hear me?`, 'rex', openLive)
        .catch(openLive);
    });
  }

  const openStudioFromHeader = document.getElementById('admin-open-studio-header-btn');
  if (openStudioFromHeader) {
    openStudioFromHeader.addEventListener('click', () => {
      Sound.click();
      store.navigate('parent_studio');
    });
  }

  const openStudioFromCard = document.getElementById('admin-open-studio-card-btn');
  if (openStudioFromCard) {
    openStudioFromCard.addEventListener('click', () => {
      Sound.click();
      store.navigate('parent_studio');
    });
  }

  const currencyInfoToggle = document.getElementById('inbox-currency-info-toggle');
  if (currencyInfoToggle) {
    currencyInfoToggle.addEventListener('click', () => {
      isCurrencyPolicyOpen = !isCurrencyPolicyOpen;
      Sound.click();
      store.notify();
    });
  }

  document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const domain = btn.getAttribute('data-admin-domain');
      const tab = btn.getAttribute('data-admin-tab');
      if (domain) {
        activeAdminDomain = domain;
        activeAdminTab = tab || (LEGACY_TAB_MAP[domain]?.subTab || 'approvals');
      } else if (tab) {
        setActiveAdminTab(tab);
      }
      Sound.click();
      store.notify();
    });
  });

  const householdDevicesToggle = document.getElementById('admin-household-devices-toggle');
  if (householdDevicesToggle) {
    householdDevicesToggle.addEventListener('click', () => {
      isHouseholdDevicesExpanded = !isHouseholdDevicesExpanded;
      Sound.click();
      store.notify();
    });
  }

  const selectSubTab = (subTab) => {
    if (!subTab) return;
    setActiveAdminTab(subTab);
    Sound.click();
    store.notify();
  };

  document.querySelectorAll('.admin-subtab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectSubTab(btn.getAttribute('data-admin-subtab'));
    });
  });

  attachTabListKeyboard('admin-subtab-bar', (tabEl) => {
    selectSubTab(tabEl.getAttribute('data-admin-subtab'));
  });

  const quickSetupPinBtn = document.getElementById('quick-setup-pin-btn');
  if (quickSetupPinBtn) {
    quickSetupPinBtn.addEventListener('click', () => {
      setActiveAdminTab('settings');
      Sound.click();
      store.notify();
      setTimeout(() => {
        const input = document.getElementById('parent-setting-pin-input');
        if (input) {
          input.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
          input.focus();
        }
      }, 60);
    });
  }

  const quickSetupAddKidBtn = document.getElementById('quick-setup-add-kid-btn');
  if (quickSetupAddKidBtn) {
    quickSetupAddKidBtn.addEventListener('click', () => {
      setActiveAdminTab('kids');
      isAddKidModalOpen = true;
      selectedAvatarUrl = KID_AVATARS[0].url;
      Sound.click();
      store.notify();
    });
  }

  const quickSetupRoutinesBtn = document.getElementById('quick-setup-routines-btn');
  if (quickSetupRoutinesBtn) {
    quickSetupRoutinesBtn.addEventListener('click', () => {
      setActiveAdminTab('tasks');
      Sound.click();
      store.notify();
    });
  }

  if (activeAdminTab === 'story') bindStoryControlsTab();
  // Story looks saved before the picture check existed are checked once (the Story Controls tab lists any to redraw).
  checkStoryLooksOnce();
  if (activeAdminTab === 'meals') bindMealPlannerTab();
  if (activeAdminTab === 'reports') bindWeeklyReportCard();
  if (activeAdminTab === 'screentime') bindTabletInternetCard();

  // Safety & Screen Time -> Troubleshooting (single Clear Pending recovery button)
  const settingsClearPendingBtn = document.getElementById('admin-settings-clear-pending-btn');
  if (settingsClearPendingBtn) attachTwoTapConfirm(settingsClearPendingBtn, () => store.clearAllPendingApprovals());

  const approveAllBtn = document.getElementById('admin-approve-all-btn');
  if (approveAllBtn) {
    approveAllBtn.addEventListener('click', () => {
      store.approveAllPendingRequests();
    });
  }

  document.querySelectorAll('.admin-approve-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-approve-id');
      store.approveParentRequest(id);
    });
  });

  document.querySelectorAll('.admin-reject-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-reject-id');
      store.rejectParentRequest(id);
    });
  });

  // ACTION INBOX: Photo Proof Zoom Modal Listeners
  document.querySelectorAll('.admin-proof-thumb').forEach((thumb) => {
    thumb.addEventListener('click', (e) => {
      e.stopPropagation();
      zoomedProofPhotoUrl = thumb.getAttribute('data-full-img');
      Sound.click();
      store.notify();
    });
  });

  const zoomCloseBtn = document.getElementById('admin-proof-zoom-close-btn');
  if (zoomCloseBtn) {
    zoomCloseBtn.addEventListener('click', () => {
      zoomedProofPhotoUrl = null;
      Sound.click();
      store.notify();
    });
  }

  const zoomDismissBtn = document.getElementById('admin-proof-zoom-dismiss-btn');
  if (zoomDismissBtn) {
    zoomDismissBtn.addEventListener('click', () => {
      zoomedProofPhotoUrl = null;
      Sound.click();
      store.notify();
    });
  }

  const zoomBackdrop = document.getElementById('admin-proof-zoom-backdrop');
  if (zoomBackdrop) {
    zoomBackdrop.addEventListener('click', (e) => {
      if (e.target === zoomBackdrop) {
        zoomedProofPhotoUrl = null;
        Sound.click();
        store.notify();
      }
    });
  }

  // SCREEN TIME BANK: Multi-Kid Pills
  document.querySelectorAll('.screentime-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      selectedScreenTimeKidId = pill.getAttribute('data-screentime-kid');
      Sound.click();
      store.notify();
    });
  });
  preserveScrollBarPosition('screentime-kid-pill-bar');

  // SCREEN TIME BANK: Quick Overrides
  document.querySelectorAll('.admin-screentime-bonus-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-screentime-bonus');
      store.grantScreenTimeBonus(kidId, 15);
    });
  });

  document.querySelectorAll('.admin-screentime-deduct-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-screentime-deduct');
      store.deductScreenTime(kidId, 15);
    });
  });

  document.querySelectorAll('.admin-screentime-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-screentime-toggle');
      store.toggleScreenTimePause(kidId);
    });
  });

  // SCREEN TIME BANK: Save Settings
  const curfewOffToggle = document.getElementById('screentime-curfew-off');
  if (curfewOffToggle) {
    curfewOffToggle.addEventListener('change', () => {
      const curfewInput = document.getElementById('screentime-curfew-input');
      if (curfewInput) {
        curfewInput.disabled = curfewOffToggle.checked;
        curfewInput.classList.toggle('opacity-50', curfewOffToggle.checked);
      }
    });
  }

  const saveScreenTimeSettingsBtn = document.getElementById('screentime-save-settings-btn');
  if (saveScreenTimeSettingsBtn) {
    saveScreenTimeSettingsBtn.addEventListener('click', () => {
      const rateSelect = document.getElementById('screentime-rate-select');
      const capSelect = document.getElementById('screentime-cap-select');
      const curfewInput = document.getElementById('screentime-curfew-input');
      const curfewOff = document.getElementById('screentime-curfew-off');
      const lockoutMsgInput = document.getElementById('screentime-lockout-msg');

      // The store validates every value (rate 1/2/3/5, cap 0-240, HH:MM or no curfew, 1-160 char message).
      store.updateScreenTimeSettings(selectedScreenTimeKidId, {
        screenTimeRate: rateSelect ? rateSelect.value : 2,
        dailyMaxScreenTime: capSelect ? capSelect.value : 60,
        bedtimeCurfew: curfewOff?.checked ? '' : (curfewInput ? curfewInput.value : '20:00'),
        screenTimeLockMessage: lockoutMsgInput ? lockoutMsgInput.value : ''
      });
      // A new curfew is also the kid's tablet internet-off time (Pi-hole): push it to the Pi.
      refreshTabletInternetCard();

      Sound.fanfare();
      flashFeedback('screentime-save-feedback', `✓ Screen Time Policy ${savedLabel()}`);
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Multi-Kid Pills
  document.querySelectorAll('.report-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      selectedReportKidId = pill.getAttribute('data-report-kid');
      currentDevelopmentalReport = null;
      steeringDraftHeroId = null;
      steeringDraft = null;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify();
    });
  });
  preserveScrollBarPosition('report-kid-pill-bar');

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Week Selector
  const reportWeekSelect = document.getElementById('report-week-select');
  if (reportWeekSelect) {
    reportWeekSelect.addEventListener('change', (e) => {
      selectedReportWeekOffset = Number(e.target.value);
      currentDevelopmentalReport = null;
      Sound.click();
      store.notify();
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Regenerate with Gemini
  const reportRegenerateBtn = document.getElementById('report-regenerate-btn');
  if (reportRegenerateBtn) {
    reportRegenerateBtn.addEventListener('click', async () => {
      if (isLoadingReport) return;
      isLoadingReport = true;
      Sound.click();
      store.notify();

      try {
        const state = store.getState();
        const hero = selectedReportKidId === 'all' ? null : state.heroes.find(h => h.id === selectedReportKidId);
        const reportPetId = String(hero?.activePetId || '1');
        const report = await aiDevelopmentalReportService.getWeeklyReport({
          state,
          hero,
          heroes: state.heroes,
          completionLogs: state.taskCompletionLogs || [],
          movementSessionHistory: state.movementSessionHistory || [],
          pendingApprovals: state.pendingApprovals || [],
          petStats: hero?.petStatsMap?.[reportPetId] || state.petStatsMap?.[reportPetId] || {},
          weekOffset: selectedReportWeekOffset,
          forceRefresh: true
        });
        currentDevelopmentalReport = report;
        Sound.fanfare();
      } catch (err) {
        console.warn('Failed to regenerate report:', err);
      } finally {
        isLoadingReport = false;
        store.notify();
      }
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: One-tap Add Recommended Reward to Hero Shop
  const reportAddRewardBtn = document.getElementById('report-add-reward-btn');
  if (reportAddRewardBtn) {
    reportAddRewardBtn.addEventListener('click', () => {
      const title = reportAddRewardBtn.getAttribute('data-reward-title');
      if (addRecommendedRewardToShopOnce(title)) {
        store.notify();
      }
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: One-tap Apply Suggested Focus Habit from AI Coaching card
  document.querySelectorAll('.report-apply-suggested-habit-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const slug = btn.getAttribute('data-habit-slug');
      const state = store.getState();
      const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
      if (!slug || !reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      const nextHabits = draft.focusHabits.includes(slug)
        ? draft.focusHabits
        : sanitizeFocusHabits([...draft.focusHabits, slug]);
      draft.focusHabits = nextHabits;
      draft.hasExplicitFocusHabits = true;
      store.editHero(reportHero.id, { focusHabits: nextHabits });
      store.updateHeroProfile(reportHero.id, { focusHabits: nextHabits });
      await syncHeroCompanionRules(reportHero.id);
      steeringSaveFeedback = `✓ Applied ${formatFocusHabitLabel(slug)} for ${reportHero.name}`;
      store.notify();
    });
  });

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Journey Steering Sidebar Controls
  document.querySelectorAll('.steering-habit-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const slug = chip.getAttribute('data-habit-slug');
      const state = store.getState();
      const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
      if (!slug || !reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      if (draft.focusHabits.includes(slug)) {
        draft.focusHabits = draft.focusHabits.filter((h) => h !== slug);
      } else if (draft.focusHabits.length < MAX_HERO_FOCUS_HABITS) {
        draft.focusHabits = sanitizeFocusHabits([...draft.focusHabits, slug]);
      }
      draft.hasExplicitFocusHabits = true;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.steering-difficulty-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const diff = btn.getAttribute('data-difficulty');
      const state = store.getState();
      const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
      if (!diff || !reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      draft.gameDifficulty = diff;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.steering-reading-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const lvl = btn.getAttribute('data-reading-level');
      const state = store.getState();
      const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
      if (!lvl || !reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      draft.readingLevel = sanitizeReadingLevel(lvl);
      steeringSaveFeedback = '';
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.steering-remove-interest-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTag = btn.getAttribute('data-interest');
      const state = store.getState();
      const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
      if (!targetTag || !reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      draft.interests = draft.interests.filter((t) => t !== targetTag);
      steeringSaveFeedback = '';
      Sound.click();
      store.notify();
    });
  });

  const addSteeringInterestFromInput = () => {
    const input = document.getElementById('steering-add-interest-input');
    const state = store.getState();
    const reportHero = selectedReportKidId === 'all' ? null : state.heroes.find((h) => h.id === selectedReportKidId);
    if (!input || !reportHero) return;
    const clean = sanitizeInterestTag(input.value);
    if (!clean) return;
    const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
    draft.interests = sanitizeInterests([...draft.interests, clean]);
    input.value = '';
    steeringSaveFeedback = '';
    Sound.click();
    store.notify();
  };

  const steeringAddInterestInput = document.getElementById('steering-add-interest-input');
  if (steeringAddInterestInput) {
    steeringAddInterestInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addSteeringInterestFromInput();
      }
    });
  }
  const steeringAddInterestBtn = document.getElementById('steering-add-interest-btn');
  if (steeringAddInterestBtn) {
    steeringAddInterestBtn.addEventListener('click', addSteeringInterestFromInput);
  }

  const saveJourneyBtn = document.getElementById('steering-save-journey-btn');
  if (saveJourneyBtn) {
    saveJourneyBtn.addEventListener('click', async () => {
      const heroId = saveJourneyBtn.getAttribute('data-hero-id');
      const state = store.getState();
      const reportHero = state.heroes.find((h) => h.id === heroId);
      if (!reportHero) return;
      const draft = getOrInitSteeringDraft(reportHero, state.parentSettings);
      const patch = {
        focusHabits: sanitizeFocusHabits(draft.focusHabits),
        gameDifficulty: draft.gameDifficulty,
        readingLevel: sanitizeReadingLevel(draft.readingLevel),
        interests: sanitizeInterests(draft.interests)
      };
      store.editHero(reportHero.id, patch);
      store.updateHeroProfile(reportHero.id, patch);
      const syncRes = await syncHeroCompanionRules(reportHero.id);
      steeringSaveFeedback = syncRes?.status === 'success'
        ? `✓ Synced ${reportHero.name}'s Journey`
        : `✓ Saved ${reportHero.name}'s Journey (${savedLabel()})`;
      store.notify();
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Print / Export
  const reportPrintBtn = document.getElementById('report-print-btn');
  if (reportPrintBtn) {
    reportPrintBtn.addEventListener('click', () => {
      Sound.click();
      window.print();
    });
  }

  // TASKS TAB - Create Task
  const createTaskBtn = document.getElementById('admin-create-task-btn');
  if (createTaskBtn) {
    createTaskBtn.addEventListener('click', () => {
      const title = document.getElementById('new-task-title')?.value;
      const zone = document.getElementById('new-task-zone')?.value;
      const time = document.getElementById('new-task-time')?.value;
      const tokens = document.getElementById('new-task-tokens')?.value;
      const points = document.getElementById('new-task-points')?.value;
      const desc = document.getElementById('new-task-desc')?.value;
      const icon = document.getElementById('new-task-icon')?.value;
      const schoolDaysOnly = document.getElementById('new-task-school-days')?.checked === true;

      if (title && title.trim()) {
        store.addNewTask({
          title: title.trim(),
          zone: zone || 'Task Forest',
          timeWindow: time || 'Daily',
          coins: tokens || 25,
          points: points || 10,
          desc: desc || '',
          icon: icon || 'checklist',
          schoolDaysOnly
        });
      }
    });
  }

  document.querySelectorAll('.admin-school-days-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click();
      store.setTaskSchoolDaysOnly(btn.getAttribute('data-school-days-task-id'), btn.getAttribute('data-school-days-zone'), btn.getAttribute('data-school-days-on') !== '1');
    });
  });

  document.querySelectorAll('.admin-delete-task-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-task-id');
      const zone = btn.getAttribute('data-delete-task-zone');
      store.deleteTask(id, zone);
    });
  });

  const syncRateToLedger = (id, habit, chore) => {
    if (walletService.isLegacyLedger()) return;
    if (id === 'toothbrush_adventure_battle') {
      const ps = store.getState().parentSettings || {};
      ledgerClient.run('saveRewardRule', {
        ruleId: 'toothbrush_battle',
        activityType: 'toothbrush_battle',
        autoTokens: Number(ps.toothbrushBattleTokens) || 0,
        pendingGoldPoints: Number(ps.toothbrushBattlePoints) || 0,
        requiresApproval: true,
        active: true
      }).catch((err) => console.warn('[ParentPortal] saveRewardRule error:', err?.message || err));
      return;
    }
    if (habit) {
      ledgerClient.run('saveRewardRule', {
        ruleId: `habit:${habit.id}`,
        activityType: 'habit',
        autoTokens: Number(habit.coins) || 0,
        autoXp: Number(habit.xp) || 0,
        autoSparks: Number(habit.sparks) || 0,
        pendingGoldPoints: Number(habit.points) || 0,
        requiresApproval: true,
        active: true
      }).catch((err) => console.warn('[ParentPortal] saveRewardRule error:', err?.message || err));
    }
    if (chore) {
      ledgerClient.run('saveRewardRule', {
        ruleId: `task:${chore.id}`,
        activityType: 'task',
        autoTokens: Number(chore.coins) || 0,
        autoXp: Number(chore.xp) || 0,
        autoSparks: Number(chore.sparks) || 0,
        pendingGoldPoints: Number(chore.points) || 0,
        requiresApproval: true,
        active: true
      }).catch((err) => console.warn('[ParentPortal] saveRewardRule error:', err?.message || err));
    }
  };

  document.querySelectorAll('.task-tokens-input').forEach((input) => {
    input.addEventListener('change', (e) => {
      const id = input.getAttribute('data-task-id');
      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
      e.target.value = val;
      const habit = (store.getState().habitIslands || []).find((h) => h.id === id);
      const chore = (store.getState().taskForest || []).find((t) => t.id === id);
      if (habit) habit.coins = val;
      if (chore) chore.coins = val;
      if (id === 'toothbrush_adventure_battle') {
        store.updateParentSettings({ toothbrushBattleTokens: val });
      } else {
        store.saveState();
      }
      syncRateToLedger(id, habit, chore);
    });
  });

  document.querySelectorAll('.task-points-input').forEach((input) => {
    input.addEventListener('change', (e) => {
      const id = input.getAttribute('data-task-id');
      const val = Math.max(0, parseInt(e.target.value, 10) || 0);
      e.target.value = val;
      const habit = (store.getState().habitIslands || []).find((h) => h.id === id);
      const chore = (store.getState().taskForest || []).find((t) => t.id === id);
      if (habit) habit.points = val;
      if (chore) chore.points = val;
      if (id === 'toothbrush_adventure_battle') {
        store.updateParentSettings({ toothbrushBattlePoints: val });
      } else {
        store.saveState();
      }
      syncRateToLedger(id, habit, chore);
    });
  });

  // REWARDS TAB - Create Real-Life Reward
  const createRewardBtn = document.getElementById('admin-create-reward-btn');
  if (createRewardBtn) {
    createRewardBtn.addEventListener('click', () => {
      const title = document.getElementById('new-reward-title')?.value;
      const cost = document.getElementById('new-reward-cost')?.value;
      const category = document.getElementById('new-reward-category')?.value;
      const desc = document.getElementById('new-reward-desc')?.value;
      const icon = document.getElementById('new-reward-icon')?.value;

      if (title && title.trim()) {
        store.addNewRealLifeReward({
          title: title.trim(),
          costPoints: cost || 50,
          category: category || 'Experience',
          desc: desc || '',
          icon: icon || 'card_giftcard'
        });
      }
    });
  }

  document.querySelectorAll('.admin-delete-reward-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-delete-reward-id');
      store.deleteRealLifeReward(id);
    });
  });

  // PRICING TAB - Save All Pricing
  const savePricingBtn = document.getElementById('admin-save-pricing-btn');
  if (savePricingBtn) {
    savePricingBtn.addEventListener('click', () => {
      const realLifeMap = {};
      document.querySelectorAll('[data-pricing-reallife-id]').forEach((input) => {
        const id = input.getAttribute('data-pricing-reallife-id');
        realLifeMap[id] = input.value;
      });

      const digitalMap = {};
      document.querySelectorAll('[data-pricing-digital-id]').forEach((input) => {
        const id = input.getAttribute('data-pricing-digital-id');
        digitalMap[id] = input.value;
      });

      const themesMap = {};
      document.querySelectorAll('[data-pricing-theme-id]').forEach((input) => {
        const id = input.getAttribute('data-pricing-theme-id');
        themesMap[id] = input.value;
      });

      const statBonusMap = {};
      document.querySelectorAll('[data-statbonus-digital-id]').forEach((input) => {
        const id = input.getAttribute('data-statbonus-digital-id');
        const typeSelect = document.querySelector(`[data-statbonus-type-id="${id}"]`);
        statBonusMap[id] = {
          percent: parseInt(input.value) || 0,
          type: typeSelect?.value || 'coin_boost'
        };
      });

      store.updateAllPricing(realLifeMap, digitalMap, themesMap, statBonusMap);
    });
  }

  // KID MANAGEMENT LISTENERS
  const openAddKidBtn = document.getElementById('admin-open-add-kid-btn');
  if (openAddKidBtn) {
    openAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = true;
      selectedAvatarUrl = KID_AVATARS[0].url;
      Sound.click();
      store.notify();
    });
  }

  const closeAddKidBtn = document.getElementById('add-kid-modal-close-btn');
  if (closeAddKidBtn) {
    closeAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const cancelAddKidBtn = document.getElementById('add-kid-cancel-btn');
  if (cancelAddKidBtn) {
    cancelAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const addKidBackdrop = document.getElementById('add-kid-modal-backdrop');
  if (addKidBackdrop) {
    addKidBackdrop.addEventListener('click', (e) => {
      if (e.target === addKidBackdrop) {
        isAddKidModalOpen = false;
        store.notify();
      }
    });
  }

  document.querySelectorAll('.new-kid-avatar-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedAvatarUrl = KID_AVATARS.find((avatar) => avatar.id === btn.getAttribute('data-avatar-id'))?.url || KID_AVATARS[0].url;
      const avatarInput = document.getElementById('new-kid-avatar-val');
      if (avatarInput) avatarInput.value = selectedAvatarUrl;
      const preview = document.getElementById('new-kid-avatar-preview');
      if (preview) preview.src = selectedAvatarUrl;
      document.querySelectorAll('.new-kid-avatar-choice').forEach((b) => {
        b.classList.remove('border-primary', 'bg-primary/20', 'scale-102', 'ring-2', 'ring-primary');
        b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
      });
      btn.classList.remove('border-surface-container-highest', 'bg-surface-container-high');
      btn.classList.add('border-primary', 'bg-primary/20', 'scale-102', 'ring-2', 'ring-primary');
      Sound.click();
    });
  });

  const newKidPhotoInput = document.getElementById('new-kid-photo-input');
  if (newKidPhotoInput) {
    newKidPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await processProfilePhoto(file);
        selectedAvatarUrl = dataUrl;
        const avatarInput = document.getElementById('new-kid-avatar-val');
        if (avatarInput) avatarInput.value = dataUrl;
        const preview = document.getElementById('new-kid-avatar-preview');
        if (preview) preview.src = safeImageUrl(dataUrl, KID_AVATARS[0].url);
        document.querySelectorAll('.new-kid-avatar-choice').forEach((b) => {
          b.classList.remove('border-primary', 'bg-primary/20', 'scale-102', 'ring-2', 'ring-primary');
          b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
        });
        Sound.fanfare();
      } catch (err) {
        alert(err.message || 'Unable to upload photo.');
      }
    });
  }

  document.querySelectorAll('.new-diff-choice-label').forEach((label) => {
    label.addEventListener('click', () => {
      document.querySelectorAll('.new-diff-choice-label').forEach((l) => {
        l.classList.remove('border-primary', 'bg-primary/15', 'border-secondary', 'bg-secondary/15', 'border-error', 'bg-error/15');
        l.classList.add('border-surface-container-highest', 'bg-surface-container-high');
      });
      const input = label.querySelector('input');
      if (input) {
        input.checked = true;
        if (input.value === 'easy') label.classList.add('border-primary', 'bg-primary/15');
        else if (input.value === 'hard') label.classList.add('border-error', 'bg-error/15');
        else label.classList.add('border-secondary', 'bg-secondary/15');
      }
      Sound.click();
    });
  });

  const submitAddKidBtn = document.getElementById('add-kid-submit-btn');
  if (submitAddKidBtn) {
    submitAddKidBtn.addEventListener('click', () => {
      const name = document.getElementById('new-kid-name')?.value;
      const role = document.getElementById('new-kid-role')?.value;
      const avatar = safeImageUrl(document.getElementById('new-kid-avatar-val')?.value || selectedAvatarUrl, KID_AVATARS[0].url);
      const diffInput = document.querySelector('input[name="new-kid-diff"]:checked');
      const diff = diffInput ? diffInput.value : 'medium';
      const coins = parseInt(document.getElementById('new-kid-coins')?.value || '50', 10);
      const points = parseInt(document.getElementById('new-kid-points')?.value || '0', 10);

      if (!name || !name.trim()) {
        const input = document.getElementById('new-kid-name');
        if (input) {
          input.classList.add('border-error');
          input.focus();
        }
        return;
      }

      store.addHero({
        name: name.trim(),
        role: role ? role.trim() : 'Dragon Explorer',
        avatar,
        gameDifficulty: diff,
        coins,
        points
      });

      isAddKidModalOpen = false;
      store.notify();
    });
  }

  // EDIT KID
  document.querySelectorAll('.admin-edit-kid-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const kidId = btn.getAttribute('data-kid-id');
      const kid = store.getState().heroes.find((h) => h.id === kidId);
      if (kid) {
        editingKid = { ...kid };
        Sound.click();
        store.notify();
      }
    });
  });

  const closeEditKidBtn = document.getElementById('edit-kid-modal-close-btn');
  if (closeEditKidBtn) {
    closeEditKidBtn.addEventListener('click', () => {
      editingKid = null;
      Sound.click();
      store.notify();
    });
  }

  const cancelEditKidBtn = document.getElementById('edit-kid-cancel-btn');
  if (cancelEditKidBtn) {
    cancelEditKidBtn.addEventListener('click', () => {
      editingKid = null;
      Sound.click();
      store.notify();
    });
  }

  const editKidBackdrop = document.getElementById('edit-kid-modal-backdrop');
  if (editKidBackdrop) {
    editKidBackdrop.addEventListener('click', (e) => {
      if (e.target === editKidBackdrop) {
        editingKid = null;
        store.notify();
      }
    });
  }

  document.querySelectorAll('.edit-kid-avatar-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = KID_AVATARS.find((avatar) => avatar.id === btn.getAttribute('data-avatar-id'))?.url || KID_AVATARS[0].url;
      const avatarInput = document.getElementById('edit-kid-avatar-val');
      if (avatarInput) avatarInput.value = url;
      const preview = document.getElementById('edit-kid-avatar-preview');
      if (preview) preview.src = url;
      document.querySelectorAll('.edit-kid-avatar-choice').forEach((b) => {
        b.classList.remove('border-secondary', 'bg-secondary/20', 'scale-102', 'ring-2', 'ring-secondary');
        b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
      });
      btn.classList.remove('border-surface-container-highest', 'bg-surface-container-high');
      btn.classList.add('border-secondary', 'bg-secondary/20', 'scale-102', 'ring-2', 'ring-secondary');
      Sound.click();
    });
  });

  const editKidPhotoInput = document.getElementById('edit-kid-photo-input');
  if (editKidPhotoInput && editingKid) {
    editKidPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await processProfilePhoto(file);
        editingKid.avatar = dataUrl;
        const avatarInput = document.getElementById('edit-kid-avatar-val');
        if (avatarInput) avatarInput.value = dataUrl;
        const preview = document.getElementById('edit-kid-avatar-preview');
        if (preview) preview.src = safeImageUrl(dataUrl, KID_AVATARS[0].url);
        document.querySelectorAll('.edit-kid-avatar-choice').forEach((b) => {
          b.classList.remove('border-secondary', 'bg-secondary/20', 'scale-102', 'ring-2', 'ring-secondary');
          b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
        });
        Sound.fanfare();
      } catch (err) {
        alert(err.message || 'Unable to upload photo.');
      }
    });
  }

  document.querySelectorAll('.edit-diff-choice-label').forEach((label) => {
    label.addEventListener('click', () => {
      document.querySelectorAll('.edit-diff-choice-label').forEach((l) => {
        l.classList.remove('border-primary', 'bg-primary/20', 'text-primary', 'border-secondary', 'bg-secondary/20', 'text-secondary', 'border-error', 'bg-error/20', 'text-error');
        l.classList.add('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      });
      const input = label.querySelector('input');
      if (input) {
        input.checked = true;
        if (input.value === 'easy') label.classList.add('border-primary', 'bg-primary/20', 'text-primary');
        else if (input.value === 'hard') label.classList.add('border-error', 'bg-error/20', 'text-error');
        else label.classList.add('border-secondary', 'bg-secondary/20', 'text-secondary');
        label.classList.remove('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      }
      Sound.click();
    });
  });

  document.querySelectorAll('.edit-reading-choice-label').forEach((label) => {
    label.addEventListener('click', () => {
      document.querySelectorAll('.edit-reading-choice-label').forEach((l) => {
        l.classList.remove('border-primary', 'bg-primary/20', 'text-primary');
        l.classList.add('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      });
      const input = label.querySelector('input');
      if (input) {
        input.checked = true;
        if (editingKid) editingKid.readingLevel = sanitizeReadingLevel(input.value);
        label.classList.add('border-primary', 'bg-primary/20', 'text-primary');
        label.classList.remove('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      }
      Sound.click();
    });
  });

  document.querySelectorAll('.edit-kid-habit-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!editingKid) return;
      const slug = chip.getAttribute('data-edit-habit');
      if (!slug) return;
      const cur = sanitizeFocusHabits(editingKid.focusHabits);
      if (cur.includes(slug)) {
        editingKid.focusHabits = cur.filter((h) => h !== slug);
      } else if (cur.length < MAX_HERO_FOCUS_HABITS) {
        editingKid.focusHabits = sanitizeFocusHabits([...cur, slug]);
      }
      Sound.click();
      store.notify();
    });
  });

  document.querySelectorAll('.edit-kid-remove-interest-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!editingKid) return;
      const tag = btn.getAttribute('data-interest');
      editingKid.interests = sanitizeInterests(editingKid.interests).filter((t) => t !== tag);
      Sound.click();
      store.notify();
    });
  });

  const addEditKidInterestFromInput = () => {
    if (!editingKid) return;
    const input = document.getElementById('edit-kid-add-interest-input');
    if (!input) return;
    const clean = sanitizeInterestTag(input.value);
    if (!clean) return;
    editingKid.interests = sanitizeInterests([...sanitizeInterests(editingKid.interests), clean]);
    input.value = '';
    Sound.click();
    store.notify();
  };

  const editKidAddInterestInput = document.getElementById('edit-kid-add-interest-input');
  if (editKidAddInterestInput) {
    editKidAddInterestInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addEditKidInterestFromInput();
      }
    });
  }
  const editKidAddInterestBtn = document.getElementById('edit-kid-add-interest-btn');
  if (editKidAddInterestBtn) {
    editKidAddInterestBtn.addEventListener('click', addEditKidInterestFromInput);
  }

  const submitEditKidBtn = document.getElementById('edit-kid-submit-btn');
  if (submitEditKidBtn && editingKid) {
    submitEditKidBtn.addEventListener('click', () => {
      const name = document.getElementById('edit-kid-name')?.value;
      const role = document.getElementById('edit-kid-role')?.value;
      const avatar = safeImageUrl(document.getElementById('edit-kid-avatar-val')?.value || editingKid.avatar, KID_AVATARS[0].url);
      const diffInput = document.querySelector('input[name="edit-kid-diff"]:checked');
      const diff = diffInput ? diffInput.value : editingKid.gameDifficulty;
      const readingInput = document.querySelector('input[name="edit-kid-reading"]:checked');
      const readingLevel = sanitizeReadingLevel(readingInput ? readingInput.value : editingKid.readingLevel);
      const focusHabits = sanitizeFocusHabits(editingKid.focusHabits);
      const interests = sanitizeInterests(editingKid.interests);
      const level = parseInt(document.getElementById('edit-kid-level')?.value || '1', 10);
      const coins = parseInt(document.getElementById('edit-kid-coins')?.value || '0', 10);
      const points = parseInt(document.getElementById('edit-kid-points')?.value || '0', 10);
      const targetHeroId = editingKid.id;

      store.editHero(targetHeroId, {
        name: name || editingKid.name,
        role: role || editingKid.role,
        avatar,
        gameDifficulty: diff,
        readingLevel,
        focusHabits,
        interests,
        level,
        coins,
        points
      });
      store.updateHeroProfile(targetHeroId, { readingLevel, focusHabits, interests });
      syncHeroCompanionRules(targetHeroId);
      if (steeringDraftHeroId === targetHeroId) {
        steeringDraftHeroId = null;
        steeringDraft = null;
      }

      editingKid = null;
      store.notify();
    });
  }

  // DELETE KID
  document.querySelectorAll('.admin-delete-kid-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const kidId = btn.getAttribute('data-kid-id');
      const kid = store.getState().heroes.find((h) => h.id === kidId);
      if (kid) {
        deletingKid = kid;
        Sound.click();
        store.notify();
      }
    });
  });

  const closeDeleteKidBtn = document.getElementById('delete-kid-cancel-btn');
  if (closeDeleteKidBtn) {
    closeDeleteKidBtn.addEventListener('click', () => {
      deletingKid = null;
      Sound.click();
      store.notify();
    });
  }

  const deleteKidBackdrop = document.getElementById('delete-kid-modal-backdrop');
  if (deleteKidBackdrop) {
    deleteKidBackdrop.addEventListener('click', (e) => {
      if (e.target === deleteKidBackdrop) {
        deletingKid = null;
        store.notify();
      }
    });
  }

  const confirmDeleteKidBtn = document.getElementById('delete-kid-confirm-btn');
  if (confirmDeleteKidBtn && deletingKid) {
    confirmDeleteKidBtn.addEventListener('click', () => {
      store.deleteHero(deletingKid.id);
      deletingKid = null;
      store.notify();
    });
  }

  // SWITCH HERO
  document.querySelectorAll('.admin-switch-hero-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const heroId = btn.getAttribute('data-switch-hero-id');
      store.switchHero(heroId);
      store.notify();
    });
  });

  // CREATE NEW HOUSEHOLD
  const openNewHouseholdBtn = document.getElementById('admin-create-household-btn');
  if (openNewHouseholdBtn) {
    openNewHouseholdBtn.addEventListener('click', () => {
      isNewHouseholdModalOpen = true;
      Sound.click();
      store.notify();
    });
  }

  const closeNewHouseholdBtn = document.getElementById('new-household-close-btn');
  if (closeNewHouseholdBtn) {
    closeNewHouseholdBtn.addEventListener('click', () => {
      isNewHouseholdModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const cancelNewHouseholdBtn = document.getElementById('new-household-cancel-btn');
  if (cancelNewHouseholdBtn) {
    cancelNewHouseholdBtn.addEventListener('click', () => {
      isNewHouseholdModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const newHouseholdBackdrop = document.getElementById('new-household-modal-backdrop');
  if (newHouseholdBackdrop) {
    newHouseholdBackdrop.addEventListener('click', (e) => {
      if (e.target === newHouseholdBackdrop) {
        isNewHouseholdModalOpen = false;
        store.notify();
      }
    });
  }

  const submitNewHouseholdBtn = document.getElementById('new-household-submit-btn');
  if (submitNewHouseholdBtn) {
    submitNewHouseholdBtn.addEventListener('click', () => {
      const name = document.getElementById('new-household-name-input')?.value;
      store.createNewHousehold(name || 'The Hero Family');
      isNewHouseholdModalOpen = false;
      store.notify();
    });
  }

  // SYNC NOW (REAL-TIME DATA PULL & VERIFICATION)
  const syncNowBtn = document.getElementById('admin-sync-now-btn');
  if (syncNowBtn) {
    syncNowBtn.addEventListener('click', async () => {
      syncNowBtn.disabled = true;
      syncNowBtn.innerHTML = `
        <span class="material-symbols-outlined text-sm animate-spin">sync</span>
        Verifying...
      `;
      const res = await firestoreSync.syncNow();
      syncNowBtn.disabled = false;

      if (res && res.verified) {
        Sound.fanfare();
        syncNowBtn.innerHTML = `
          <span class="material-symbols-outlined text-sm text-primary">check_circle</span>
          Verified In Sync!
        `;
        alert(`✅ Cloud Sync Verified!\n\nHousehold: ${res.householdName} (${res.code})\nKids Synced: ${res.kids?.join(', ') || res.kidCount + ' kid(s)'}\nConnected Devices: ${res.deviceCount}\n\nAll devices in this household are verified in real time.`);
      } else {
        Sound.hit();
        syncNowBtn.innerHTML = `
          <span class="material-symbols-outlined text-sm text-error">error</span>
          Sync Error
        `;
        alert(`Cloud Sync Note: ${res?.error || 'Local mode active.'}`);
      }

      setTimeout(() => {
        syncNowBtn.innerHTML = `
          <span class="material-symbols-outlined text-sm">sync</span>
          Sync Now
        `;
      }, 3000);
    });
  }

  // LINK / DEVICE SYNC
  const linkHouseholdBtn = document.getElementById('admin-link-household-btn');
  if (linkHouseholdBtn) {
    linkHouseholdBtn.addEventListener('click', () => {
      window.dispatchEvent(new CustomEvent('open-household-modal'));
    });
  }

  // REMOVE TEST KIDS
  const removeTestDataBtn = document.getElementById('admin-remove-test-data-btn');
  if (removeTestDataBtn) {
    removeTestDataBtn.addEventListener('click', () => {
      store.removeTestKids();
      store.notify();
    });
  }

  // SIGN OUT / SWITCH HOUSEHOLD
  const signOutHouseholdBtn = document.getElementById('admin-signout-household-btn');
  if (signOutHouseholdBtn) {
    signOutHouseholdBtn.addEventListener('click', async () => {
      const confirmSignOut = window.confirm(
        'Are you sure you want to sign out and disconnect this device from your household?\n\nYou will be returned to the Welcome screen.'
      );
      if (confirmSignOut) {
        Sound.click();
        await store.signOutHousehold();
      }
    });
  }

  // LOG OUT / REVOKE DEVICE FROM HOUSEHOLD
  document.querySelectorAll('.revoke-device-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const devId = btn.getAttribute('data-revoke-device');
      const devName = btn.getAttribute('data-device-name') || 'Device';
      const myDeviceId = firestoreSync.getDeviceId ? firestoreSync.getDeviceId() : localStorage.getItem('stitch_device_id');
      const isSelf = devId === myDeviceId;

      const confirmMsg = isSelf
        ? `Are you sure you want to log THIS device out of your household?\n\nYou will be returned to the Welcome screen and will need to re-enter your family sync code (${store.getState().household?.syncCode || 'HERO-XXXX'}) to reconnect.`
        : `Are you sure you want to log out device "${devName}" (${devId.length > 16 ? devId.substring(0, 14) + '…' : devId}) from this household?\n\nThis device will be immediately logged out and required to re-enter the family sync code to reconnect.`;

      if (window.confirm(confirmMsg)) {
        Sound.click();
        await store.revokeDevice(devId);
        if (!isSelf) {
          store.notify();
        }
      }
    });
  });

  // REMOVE / DISMISS OLD OR REVOKED DEVICE FROM HOUSEHOLD LIST
  document.querySelectorAll('.remove-device-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const devId = btn.getAttribute('data-remove-device');
      const devName = btn.getAttribute('data-device-name') || 'Device';
      if (window.confirm(`Remove device "${devName}" from the household list?`)) {
        Sound.click();
        await store.removeDevice(devId);
      }
    });
  });

  // KID EASY-READING FONT TOGGLE (Settings Tab)
  document.querySelectorAll('.kid-reading-font-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-kid-id');
      store.setKidReadingFont(kidId, btn.getAttribute('data-reading-font') === 'on');
    });
  });

  // KID DIFFICULTY SELECTION (Settings Tab)
  document.querySelectorAll('.kid-diff-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-kid-id');
      const diff = btn.getAttribute('data-diff-level');
      store.setKidDifficulty(kidId, diff);
    });
  });

  // SLIDERS TAB
  document.querySelectorAll('.ar-duration-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dur = parseInt(btn.getAttribute('data-duration'));
      if (!Number.isFinite(dur)) return;
      Sound.click();
      store.updateParentSettings({ arBattleDuration: dur });
    });
  });

  document.querySelectorAll('.motion-sensitivity-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.getAttribute('data-motion-sensitivity');
      if (!['low', 'medium', 'high'].includes(v)) return;
      Sound.click();
      store.updateParentSettings({ motionSensitivity: v });
    });
  });

  // FLOSS & MOUTHWASH DAILY REMINDER TOGGLES (Settings Tab, per kid)
  document.querySelectorAll('.hygiene-reminder-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-kid-id');
      const type = btn.getAttribute('data-reminder-type');
      const isActive = store.isHygieneReminderActive(kidId, type);
      store.setHygieneReminder(kidId, type, !isActive);
      Sound.click();
    });
  });

  // PARENT ADMINISTRATOR MANAGEMENT LISTENERS
  const addParentBtn = document.getElementById('admin-add-parent-btn');
  if (addParentBtn) {
    addParentBtn.addEventListener('click', () => {
      isAddParentModalOpen = true;
      Sound.click();
      store.notify();
    });
  }

  const closeAddParentBtn = document.getElementById('add-parent-modal-close-btn');
  if (closeAddParentBtn) {
    closeAddParentBtn.addEventListener('click', () => {
      isAddParentModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const cancelAddParentBtn = document.getElementById('add-parent-cancel-btn');
  if (cancelAddParentBtn) {
    cancelAddParentBtn.addEventListener('click', () => {
      isAddParentModalOpen = false;
      Sound.click();
      store.notify();
    });
  }

  const addParentBackdrop = document.getElementById('add-parent-modal-backdrop');
  if (addParentBackdrop) {
    addParentBackdrop.addEventListener('click', (e) => {
      if (e.target === addParentBackdrop) {
        isAddParentModalOpen = false;
        store.notify();
      }
    });
  }

  const submitAddParentBtn = document.getElementById('add-parent-submit-btn');
  if (submitAddParentBtn) {
    submitAddParentBtn.addEventListener('click', () => {
      const email = document.getElementById('new-parent-email')?.value?.trim();
      const name = document.getElementById('new-parent-name')?.value?.trim();
      const role = document.getElementById('new-parent-role')?.value || 'admin';

      if (!email || !email.includes('@')) {
        alert('Please enter a valid email address for the parent user.');
        return;
      }

      const res = store.addParentUser({ email, displayName: name, role });
      if (res.success) {
        Sound.click();
        isAddParentModalOpen = false;
        firestoreSync.pushStateToCloud(true);
        store.notify();
      } else {
        Sound.hit();
        alert(res.error || 'Failed to add parent user.');
      }
    });
  }

  document.querySelectorAll('.remove-parent-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const targetId = btn.getAttribute('data-remove-parent');
      if (!targetId) return;
      if (confirm('Are you sure you want to remove this parent administrator from the household?')) {
        const res = store.removeParentUser(targetId);
        if (res.success) {
          Sound.click();
          firestoreSync.pushStateToCloud(true);
          store.notify();
        } else {
          alert(res.error || 'Cannot remove parent.');
        }
      }
    });
  });

  // AI PEDIATRIC INSIGHTS GENERATION LISTENERS (Analytics Tab)
  const generateInsightsHandler = async () => {
    Sound.chirp();
    isLoadingInsights = true;
    store.notify();

    try {
      const state = store.getState();
      const targetHeroes = selectedAnalyticsKidId === 'all'
        ? (state.heroes || [])
        : (state.heroes || []).filter((h) => h.id === selectedAnalyticsKidId);
      const payload = {
        householdName: state.household?.name || 'The Hero Family',
        heroes: targetHeroes.map((h) => ({
          name: h.name,
          level: Number.isFinite(Number(h.level)) ? Number(h.level) : 1,
          points: Number.isFinite(Number(h.points)) ? Number(h.points) : 0,
          coins: Number.isFinite(Number(h.coins)) ? Number(h.coins) : 0,
          streak: Number.isFinite(Number(h.streak)) ? Number(h.streak) : 0,
          gameDifficulty: h.gameDifficulty || 'medium',
          readingLevel: sanitizeReadingLevel(h.readingLevel),
          interests: sanitizeInterests(h.interests),
          focusHabits: sanitizeFocusHabits(h.focusHabits)
        })),
        completedHabitsCount: (state.taskCompletionLogs || []).filter((l) => l && l.status !== 'rejected').length,
        pendingApprovalsCount: (state.pendingApprovals || []).length
      };

      const result = await cloudFunctionsService.getParentInsights(payload);
      if (result && result.insights) {
        activeParentInsights = result.insights;
        Sound.fanfare();
      }
    } catch (err) {
      console.warn('Could not generate AI insights:', err);
      activeParentInsights = {
        executiveSummary: 'Your little heroes are building strong daily habits and demonstrating great consistency across their routines!',
        praiseHighlights: ['Consistent daily task participation', 'Great enthusiasm for learning quests'],
        habitFocusAreas: ['brushing_teeth', 'bedtime_rest'],
        parentTips: ['Praise effort and consistency rather than perfection', 'Celebrate small milestones together'],
        recommendedReward: 'Family movie night or special weekend outing'
      };
    } finally {
      isLoadingInsights = false;
      store.notify();
    }
  };

  const genInsightsBtn = document.getElementById('admin-generate-insights-btn');
  if (genInsightsBtn) {
    genInsightsBtn.addEventListener('click', generateInsightsHandler);
  }

  const refreshInsightsBtn = document.getElementById('admin-refresh-insights-btn');
  if (refreshInsightsBtn) {
    refreshInsightsBtn.addEventListener('click', generateInsightsHandler);
  }

  document.querySelectorAll('.insights-apply-habit-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const slug = btn.getAttribute('data-habit-slug');
      const heroId = btn.getAttribute('data-hero-id');
      const state = store.getState();
      const targetHero = (state.heroes || []).find((h) => h.id === heroId);
      if (!slug || !targetHero) return;
      const cur = sanitizeFocusHabits(targetHero.focusHabits);
      const base = cur.length > 0 ? cur : resolveEffectiveFocusHabits(targetHero, state.parentSettings);
      const next = base.includes(slug) ? base : sanitizeFocusHabits([...base, slug]);
      store.editHero(targetHero.id, { focusHabits: next });
      store.updateHeroProfile(targetHero.id, { focusHabits: next });
      await syncHeroCompanionRules(targetHero.id);
      if (steeringDraftHeroId === targetHero.id) {
        steeringDraftHeroId = null;
        steeringDraft = null;
      }
      store.notify();
    });
  });

  document.querySelectorAll('.insights-add-reward-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const title = btn.getAttribute('data-reward-title');
      if (addRecommendedRewardToShopOnce(title)) {
        store.notify();
      }
    });
  });

  // ANALYTICS & ECHARTS DASHBOARD LISTENERS
  if (activeAdminTab === 'analytics') {
    // Multi-Kid Pills
    document.querySelectorAll('.analytics-kid-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        selectedAnalyticsKidId = pill.getAttribute('data-analytics-kid') || 'all';
        Sound.click();
        store.notify();
      });
    });
    preserveScrollBarPosition('analytics-kid-pill-bar');

    // Timeframe Switcher
    document.querySelectorAll('.analytics-timeframe-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedAnalyticsTimeframe = btn.getAttribute('data-analytics-timeframe') || '7d';
        Sound.click();
        store.notify();
      });
    });

    // Initialize ECharts Visualizations
    initAnalyticsCharts({
      selectedKidId: selectedAnalyticsKidId,
      timeframe: selectedAnalyticsTimeframe
    });

    // Chat Assistant Listeners
    const chatForm = document.getElementById('analytics-chat-form');
    const chatInput = document.getElementById('analytics-chat-input');
    const chatSendBtn = document.getElementById('analytics-chat-send-btn');
    const chatThread = document.getElementById('analytics-chat-thread');
    const streamingBubble = document.getElementById('chat-streaming-bubble');
    const streamingContent = document.getElementById('chat-streaming-content');

    const handleChatSubmit = async (queryText) => {
      const q = (queryText || chatInput?.value || '').trim();
      if (!q || isAssistantStreaming) return;
      if (chatInput) chatInput.value = '';
      if (chatSendBtn) chatSendBtn.disabled = true;
      Sound.click();

      // Add user message to state
      analyticsChatMessages.push({ role: 'user', text: q });

      // Direct DOM update for user message to prevent full innerHTML replacement
      if (chatThread && streamingBubble) {
        const userDiv = document.createElement('div');
        userDiv.className = 'flex flex-col items-end';
        userDiv.innerHTML = `
          <span class="text-[10px] font-black uppercase text-on-surface-variant mb-1 px-1">Parent</span>
          <div class="p-3.5 rounded-2xl max-w-xl text-xs sm:text-sm font-semibold leading-relaxed bg-primary text-on-primary rounded-br-none shadow-xs">
            ${escapeHtml(q)}
          </div>
        `;
        chatThread.insertBefore(userDiv, streamingBubble);
      }

      // Show streaming bubble
      isAssistantStreaming = true;
      if (streamingBubble) streamingBubble.classList.remove('hidden');
      if (streamingContent) streamingContent.innerHTML = '<span class="text-on-surface-variant animate-pulse">Analyzing records...</span>';
      if (chatThread) chatThread.scrollTop = chatThread.scrollHeight;

      try {
        await streamChatWithData({
          userQuery: q,
          selectedKidId: selectedAnalyticsKidId,
          onChunk: (accumulated, chunk) => {
            if (streamingContent) {
              streamingContent.innerHTML = parseHabitDeepLinks(accumulated);
              if (chatThread) chatThread.scrollTop = chatThread.scrollHeight;
            }
          },
          onComplete: (fullText) => {
            analyticsChatMessages.push({ role: 'assistant', text: fullText });
            isAssistantStreaming = false;
            if (streamingBubble) streamingBubble.classList.add('hidden');
            if (streamingContent) streamingContent.innerHTML = '';
            if (chatSendBtn) chatSendBtn.disabled = false;
            store.notify();
          },
          onError: (err) => {
            console.warn('AI Assistant error:', err);
            const errReply = 'I encountered a temporary issue reading the records. Please try again.';
            analyticsChatMessages.push({ role: 'assistant', text: errReply });
            isAssistantStreaming = false;
            if (streamingBubble) streamingBubble.classList.add('hidden');
            if (streamingContent) streamingContent.innerHTML = '';
            if (chatSendBtn) chatSendBtn.disabled = false;
            store.notify();
          }
        });
      } catch (err) {
        isAssistantStreaming = false;
        if (streamingBubble) streamingBubble.classList.add('hidden');
        if (chatSendBtn) chatSendBtn.disabled = false;
        store.notify();
      }
    };

    if (chatForm) {
      chatForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleChatSubmit();
      });
    }

    // Suggested Query Chips
    document.querySelectorAll('.analytics-query-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const text = chip.textContent.replace(/^[^\w\s]+/, '').trim();
        handleChatSubmit(text);
      });
    });
  } else {
    // Clean up ECharts instances and observers when leaving analytics tab
    disposeAnalyticsCharts();
  }

  // Clickable Habit Deep-Links Event Delegation
  document.querySelectorAll('.habit-deep-link-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const type = btn.getAttribute('data-deep-link-type');
      const id = btn.getAttribute('data-deep-link-id');
      Sound.click();

      if (type === 'nav') {
        activeAdminTab = id;
        store.notify();
        return;
      }

      if (type === 'approval') {
        activeAdminTab = 'approvals';
        store.notify();
        setTimeout(() => {
          const target = document.querySelector(`[data-approve-id="${id}"]`)?.closest('.card-shadow') || document.querySelector(`[data-approve-id="${id}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
            setTimeout(() => target.classList.remove('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse'), 3000);
          }
        }, 150);
        return;
      }

      if (type === 'habit' || type === 'task') {
        const inTable = document.querySelector(`[data-log-task-id="${id}"]`) || document.querySelector(`[data-log-id="${id}"]`);
        if (inTable) {
          inTable.scrollIntoView({ behavior: 'smooth', block: 'center' });
          inTable.classList.add('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
          setTimeout(() => inTable.classList.remove('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse'), 3000);
          return;
        }
        setActiveAdminTab('tasks');
        store.notify();
        setTimeout(() => {
          const target = document.querySelector(`[data-task-id="${id}"]`) || document.getElementById(`task-card-${id}`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
            setTimeout(() => target.classList.remove('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse'), 3000);
          }
        }, 150);
        return;
      }

      if (type === 'log') {
        const inTable = document.getElementById(`log-row-${id}`) || document.querySelector(`[data-log-id="${id}"]`);
        if (inTable) {
          inTable.scrollIntoView({ behavior: 'smooth', block: 'center' });
          inTable.classList.add('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
          setTimeout(() => inTable.classList.remove('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse'), 3000);
        }
      }
    });
  });

  // REX COMPANION PARENTAL CONTROLS LISTENERS (Settings Tab)
  document.getElementById('admin-companion-enabled-toggle')?.addEventListener('click', () => {
    Sound.click();
    const on = store.getState().parentSettings?.companionEnabled !== false;
    store.updateParentSettings({ companionEnabled: !on });
  });

  document.querySelectorAll('.companion-bedtime-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hour = parseInt(btn.getAttribute('data-companion-bedtime'), 10);
      if (!isNaN(hour)) {
        Sound.click();
        store.updateParentSettings({ bedtimeHour: hour });
      }
    });
  });

  document.querySelectorAll('.companion-tone-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tone = btn.getAttribute('data-companion-tone');
      if (tone) {
        Sound.click();
        store.updateParentSettings({ tone });
      }
    });
  });

  document.querySelectorAll('.companion-turns-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const turns = parseInt(btn.getAttribute('data-companion-turns'), 10);
      if (!isNaN(turns)) {
        Sound.click();
        store.updateParentSettings({ maxDailyTurns: turns });
      }
    });
  });

  document.querySelectorAll('.companion-focus-tag-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const area = btn.getAttribute('data-focus-area');
      if (!area) return;
      const cur = store.getState().parentSettings?.focusAreas || ['brushing_teeth', 'cleaning_toys'];
      const next = cur.includes(area) ? cur.filter((a) => a !== area) : [...cur, area];
      Sound.click();
      store.updateParentSettings({ focusAreas: next });
    });
  });

  // UNIFIED HOUSEHOLD BLOCKED TOPICS CHIP EDITOR (Safety & Screen Time -> Safety, Rex & Troubleshooting)
  const addBlockedTopicFromInput = () => {
    const input = document.getElementById('blocked-topics-input');
    const topic = cleanTopic(input?.value || '');
    if (!topic) return;
    store.addBlockedTopic(topic);
    if (input) input.value = '';
    Sound.click();
  };
  document.getElementById('blocked-topics-add')?.addEventListener('click', addBlockedTopicFromInput);
  document.getElementById('blocked-topics-input')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addBlockedTopicFromInput();
    }
  });
  document.querySelectorAll('[data-remove-blocked-topic]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const topic = btn.getAttribute('data-remove-blocked-topic');
      if (!topic) return;
      store.removeBlockedTopic(topic);
      Sound.click();
    });
  });

  const saveCompanionRulesBtn = document.getElementById('admin-save-companion-rules-btn');
  if (saveCompanionRulesBtn) {
    saveCompanionRulesBtn.addEventListener('click', async () => {
      store.saveState();
      Sound.click();

      // Only the companion rules go to the Cloud Function (never the PIN),
      // saved under each kid's id so the chatWithPet fallback finds them
      // while preserving each child's custom per-hero focusHabits and interests.
      const state = store.getState();
      const householdCode = state.household?.syncCode || '';
      const heroes = (state.heroes || []).filter((h) => h && h.id);
      const results = await Promise.all(heroes.map((h) =>
        cloudFunctionsService.updateCompanionSettings({
          householdCode,
          heroId: h.id,
          settings: store.getCompanionRules(h.id)
        }).catch(() => null)
      ));
      const anyCloud = results.some((r) => r && r.status === 'success');
      flashFeedback('companion-rules-feedback', anyCloud ? '✓ Rules saved' : `✓ Rules ${savedLabel()}`);
    });
  }
}

/**
 * Two-tap confirmation for destructive buttons (no browser dialogs). The
 * first tap arms the button and changes its label; a second tap within
 * `windowMs` runs the action. The button disarms itself after the window.
 */
export function attachTwoTapConfirm(btn, action, { windowMs = 4000, armedLabel = 'Tap again to confirm', armedHtml = null, armedTitle = null } = {}) {
  if (!btn) return;
  // Icon-only buttons pass armedHtml (their whole content is swapped); others
  // swap the text of their label span.
  const labelEl = armedHtml ? null : (btn.querySelector('span:not(.material-symbols-outlined)') || btn);
  const originalLabel = labelEl ? labelEl.textContent : null;
  const originalHtml = armedHtml ? btn.innerHTML : null;
  const originalTitle = btn.getAttribute ? btn.getAttribute('title') : null;
  let timer = null;
  const setArmedView = (armed) => {
    if (labelEl) labelEl.textContent = armed ? armedLabel : originalLabel;
    else btn.innerHTML = armed ? armedHtml : originalHtml;
    if (armedTitle && btn.setAttribute) btn.setAttribute('title', armed ? armedTitle : (originalTitle || ''));
  };
  const disarm = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    delete btn.dataset.confirmArmed;
    setArmedView(false);
  };
  btn.addEventListener('click', () => {
    if (btn.dataset.confirmArmed === '1') {
      disarm();
      action();
      return;
    }
    btn.dataset.confirmArmed = '1';
    setArmedView(true);
    timer = setTimeout(disarm, windowMs);
  });
}

// Comma-separated topics -> unique, lower-case list (at most 30).
export function parseRestrictedTopics(raw) {
  return Array.from(new Set(String(raw || '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)))
    .slice(0, 30);
}

// "Last seen 5 min ago" for a member's lastSeenAt (Firestore Timestamp,
// {seconds}, millis or ISO string). Unknown -> "Last seen: unknown".
export function describeLastSeen(value, nowMs = Date.now()) {
  let ms = null;
  if (value && typeof value.toMillis === 'function') ms = value.toMillis();
  else if (value && typeof value.seconds === 'number') ms = value.seconds * 1000;
  else if (typeof value === 'number') ms = value;
  else if (typeof value === 'string') ms = Date.parse(value);
  if (!Number.isFinite(ms)) return 'Last seen: unknown';
  const mins = Math.max(0, Math.round((nowMs - ms) / 60000));
  if (mins < 2) return 'Last seen just now';
  if (mins < 60) return `Last seen ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `Last seen ${hours} hour${hours === 1 ? '' : 's'} ago`;
  return `Last seen ${Math.round(hours / 24)} days ago`;
}
