import { parentPinProblem } from '../../shared/ledger/parentPin.js';
import { store, KID_AVATARS } from '../state/store.js';
import { bedtimeText, saveBedtime } from '../services/householdBedtime.js';
import { Sound } from '../audio/sfx.js';
import { processProfilePhoto } from '../utils/photoUploader.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { HABIT_COINS, COINS } from '../utils/userCopy.js';
import {
  VOICE_COPY,
  formatSavedLabel,
  formatSyncHealthBadge,
  formatDeviceReference,
  renderSupportDetailsDisclosure
} from '../utils/userFacingCopy.js';
import { getScrollBehavior } from '../utils/reducedMotion.js';
import {
  renderTabList,
  renderToggleButton,
  renderToggleGroup,
  attachTabListKeyboard,
  announceStatus,
  alertLiveRegionAttrs,
  statusLiveRegionAttrs,
  logLiveRegionAttrs,
  buildLabelInName
} from '../utils/ariaControls.js';
import { modalDialogAttrs, registerModalDismissHandler } from '../utils/modalDialogA11y.js';
import { setFridgeMode } from '../services/fridgeModeService.js';
import { reportError, ignoreExpectedError } from '../services/telemetryService.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import {
  renderFormField,
  renderAccessibleImage,
  renderRadioCardGroup,
  setFieldError,
  renderFileUploadTrigger,
  bindFileUploadTriggers
} from '../utils/formFieldHelpers.js';
import {
  renderAsyncErrorBanner,
  createRetryableCache
} from '../utils/parentPortalAsyncHelpers.js';
import {
  bindDirtyFormFields,
  clearAllParentPortalDirtyForms,
  clearParentPortalFormDirty,
  hasDirtyParentPortalForms,
  markParentPortalFormDirty
} from '../utils/parentPortalDirtyState.js';
import { attachTwoTapConfirm, ARMED_DELETE_PILL_CLASS } from '../utils/twoTapConfirm.js';
import {
  renderAsyncControlAttrs,
  setControlBusy,
  isControlBusy,
  ASYNC_CONTROL_BUSY_CLASSES
} from '../utils/asyncControlA11y.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { walletService } from '../services/walletService.js';
import { firestoreSync, getDeviceFriendlyName, getDeviceIcon, isQuotaExhaustedGlobal } from '../services/firestoreSyncService.js';
import { usableHouseholdCode } from '../utils/householdHeuristics.js';
import { PARENT_INVITES_ENABLED } from '../config/parentInvites.js';
import { persistentLink } from '../services/persistentLinkService.js';
import { cloudFunctionsService } from '../services/cloudFunctionsService.js';
import { householdAvoidTopics } from '../services/companionSafety.js';
import { matchesAvoidTopic } from '../../shared/storyEngine/safety.js';
import { isRealLifeRewardForHero } from '../../shared/familyInsights.js';
import {
  MAX_HERO_INTERESTS,
  MAX_HERO_INTEREST_LENGTH,
  MAX_HERO_FOCUS_HABITS,
  mapDifficultyToReadingLevel,
  sanitizeInterests,
  sanitizeInterestTag,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  resolveEffectiveFocusHabits
} from '../../shared/heroPersonalization.js';
import {
  HERO_FOCUS_HABIT_OPTIONS,
  READING_LEVEL_OPTIONS,
  DEFAULT_STARTER_FOCUS_HABITS,
  mapSuggestedHabitToSlug,
  formatFocusHabitLabel
} from '../../shared/heroPersonalizationPresets.js';
import { preserveScrollPosition as preserveScrollBarPosition } from '../utils/scrollPreserve.js';
import { getRexVoicePersona } from '../data/rexVoicePersonas.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { createAdjustableTimer } from '../utils/adjustableTimer.js';
import { describeLastSeen } from '../utils/describeLastSeen.js';
import { destroyActiveCanvas } from '../utils/activeViewCanvasRegistry.js';
import {
  getLoadedTabModule,
  getLoadedTabModuleIfPresent,
  loadTabModule,
  ensureTabModuleOrPlaceholder,
  bindTabModuleRetryButtons
} from '../utils/parentPortalTabLoader.js';
import { renderInsightsFilterBar } from '../components/parentInsightsFilterBar.js';

function disposeLoadedAnalyticsCharts() {
  const mod = getLoadedTabModuleIfPresent('analyticsCharts');
  if (mod && typeof mod.disposeAnalyticsCharts === 'function') {
    mod.disposeAnalyticsCharts();
  } else {
    destroyActiveCanvas();
  }
}

// Per-hero AI Story Look (character sheet) UI state inside the PIN-gated Parent Portal.
const parentStorySheetState = new Map();
function getParentStorySheetState(heroId) {
  const key = String(heroId || '');
  if (!parentStorySheetState.has(key)) {
    parentStorySheetState.set(key, { drawing: false, failed: false, checking: false, checkFailed: false });
  }
  return parentStorySheetState.get(key);
}

function parentSheetCheckStatus(hero, look, sheetMod, lookMod) {
  const advice = sheetMod.sheetRefreshAdvice(look, { petName: lookMod.storyPetName(hero) });
  if (advice) return `Checked: ${advice.reasons.join(', and ')}. Tap "Draw it again" to fix it.`;
  return sheetMod.getSheetCheck(look)?.ok ? 'Checked: this look is good. Every bedtime story picture uses it.' : '';
}

export function renderParentStorySheet(hero) {
  if (!hero) return '';
  const sheetRes = ensureTabModuleOrPlaceholder('characterSheet', { label: 'AI Story Look', compact: true });
  const lookRes = ensureTabModuleOrPlaceholder('storySheetLook', { label: 'AI Story Look', compact: true });
  if (!sheetRes.mod) return sheetRes.html;
  if (!lookRes.mod) return lookRes.html;
  const sheetMod = sheetRes.mod;
  const lookMod = lookRes.mod;
  const st = getParentStorySheetState(hero.id);
  const look = lookMod.heroSheetLook(hero, lookMod.storyPetFor(hero));
  const image = sheetMod.getCharacterSheet(look);
  const old = !image && sheetMod.getSavedSheetInfo(hero?.id);
  let status;
  if (st.drawing) status = 'Drawing story look… this takes a few seconds.';
  else if (st.failed) status = 'The picture maker is busy. Try again in a minute.';
  else if (st.checking) status = 'Checking this look… a few seconds.';
  else if (st.checkFailed) status = "The check couldn't run right now. Try again in a minute.";
  else if (image) status = parentSheetCheckStatus(hero, look, sheetMod, lookMod) || 'Every bedtime story picture uses this look, so your hero looks the same in every story.';
  else if (old) status = 'Hero or companion changed, so the next story draws a new look.';
  else status = 'The first bedtime story draws this look, or tap the button to draw it now.';

  return `
    <div class="flex flex-col gap-2.5 pt-2 border-t border-surface-container-highest" data-story-sheet data-story-sheet-hero="${escapeHtml(hero.id)}">
      <div class="flex items-center justify-between gap-2">
        <h4 class="text-xs font-black text-inverse-surface">📖 AI Story Look</h4>
        <span class="text-[10px] font-bold text-tertiary">Parent QA</span>
      </div>
      <div class="rounded-2xl bg-surface-container-low border border-tertiary/35 p-3 flex flex-col sm:flex-row items-center gap-3">
        <div class="w-full sm:w-28 aspect-[4/3] rounded-xl bg-surface-container-high border border-tertiary/40 overflow-hidden flex items-center justify-center shrink-0">
          ${image
            ? `<img src="${escapeHtml(safeImageUrl(image, ''))}" alt="Story look for ${escapeHtml(hero.name || 'Hero')}" class="w-full h-full object-cover" data-story-sheet-img />`
            : '<span class="text-3xl" aria-hidden="true">🖍️</span>'}
        </div>
        <div class="flex flex-col gap-2 text-left flex-1 min-w-0 w-full">
          <p class="text-[11px] font-bold text-on-surface-variant leading-snug" data-story-sheet-status>${escapeHtml(status)}</p>
          <div class="flex flex-wrap items-center gap-2">
            <button type="button" data-story-sheet-draw data-story-sheet-hero-id="${escapeHtml(hero.id)}" ${st.drawing ? 'disabled' : ''}
              class="px-3.5 py-2 rounded-xl bg-tertiary text-on-tertiary font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">
              ${image ? '🔄 Draw it again' : '🖍️ Draw my story look'}</button>
            ${image ? `<button type="button" data-story-sheet-check data-story-sheet-hero-id="${escapeHtml(hero.id)}" ${st.drawing || st.checking ? 'disabled' : ''}
              class="px-3.5 py-2 rounded-xl bg-surface-container-high text-on-surface border border-tertiary/40 font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">
              🔍 Check this look</button>` : ''}
          </div>
        </div>
      </div>
    </div>`;
}

// Non-blocking badge read: returns redraw rows once storyControls or characterSheet + storySheetLook have loaded.
function storyLooksToRedraw(heroes) {
  const storyMod = getLoadedTabModuleIfPresent('storyControls');
  if (storyMod && typeof storyMod.storyLooksToRedraw === 'function') {
    return storyMod.storyLooksToRedraw(heroes);
  }
  const sheetMod = getLoadedTabModuleIfPresent('characterSheet');
  const lookMod = getLoadedTabModuleIfPresent('storySheetLook');
  if (!sheetMod || !lookMod) return [];
  const out = [];
  for (const hero of (heroes || [])) {
    let advice;
    try {
      advice = sheetMod.sheetRefreshAdvice(lookMod.heroSheetLook(hero), { petName: lookMod.storyPetName(hero) });
    } catch {
      advice = null;
    }
    if (advice) out.push({ hero, reasons: advice.reasons });
  }
  return out;
}

// The Portal re-renders on every change; the story-look checks only need starting once per app session (each sheet is checked once, ever).
// Deferred post-paint and loads only characterSheet + storySheetLook (never pulling StoryControlsPanel or SettingsTabPanel eagerly).
let storyLooksChecked = false;
let storyLooksCheckTimer = null;
function checkStoryLooksOnce() {
  if (storyLooksChecked) return;
  storyLooksChecked = true;
  const runCheck = () => {
    storyLooksCheckTimer = null;
    const heroes = store.getState()?.heroes || [];
    if (!heroes.some((h) => h?.id)) return;
    Promise.all([
      loadTabModule('characterSheet', { notify: false }),
      loadTabModule('storySheetLook', { notify: false })
    ])
      .then(([sheetMod, lookMod]) => {
        if (!sheetMod || !lookMod) return;
        const jobs = heroes
          .filter((h) => h?.id && !sheetMod.getSheetCheck(lookMod.heroSheetLook(h)))
          .map((h) => sheetMod.checkCharacterSheet(lookMod.heroSheetLook(h)).catch(() => null));
        return Promise.all(jobs).then((checks) => {
          if (checks.some((c) => c && !c.ok) || storyLooksToRedraw(heroes).length > 0) {
            store.notify(['stories']);
          }
        });
      })
      .catch((err) => {
        reportError(err, { service: 'ParentPortalView', op: 'checkStoryLooks' });
      });
  };
  storyLooksCheckTimer = setTimeout(runCheck, 250);
  if (typeof storyLooksCheckTimer?.unref === 'function') {
    storyLooksCheckTimer.unref();
  }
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
  rex: { domain: 'safety', subTab: 'rex' },
  story: { domain: 'safety', subTab: 'story' },
  security: { domain: 'safety', subTab: 'security' },
  settings: { domain: 'safety', subTab: 'security' },
  insights: { domain: 'insights', subTab: 'analytics' },
  analytics: { domain: 'insights', subTab: 'analytics' },
  progress: { domain: 'insights', subTab: 'analytics' },
  standards: { domain: 'insights', subTab: 'standards' },
  ledger: { domain: 'insights', subTab: 'ledger' },
  activity: { domain: 'insights', subTab: 'ledger' },
  reports: { domain: 'insights', subTab: 'reports' },
  coaching: { domain: 'insights', subTab: 'reports' },
  studio: { domain: 'rewards', subTab: 'studio' }
};

let activeAdminDomain = 'inbox'; // inbox, family, rewards, safety, insights
let activeAdminTab = 'approvals'; // active sub-tab id (approvals, kids, tasks, meals, rewards, pricing, screentime, rex, story, security, analytics, standards, ledger, reports, or legacy studio)
let isCurrencyPolicyOpen = false;
let editingCompanionPhraseId = null;
let isHouseholdDevicesExpanded = false;
let isHouseholdSwitchDisclosureOpen = false;
let hubInviteState = { token: null, expiresAtMs: null, error: null, status: null };
let isGeneratingHubInvite = false;
let isRevokingHubInvites = false;
let isJoiningHouseholdHub = false;
let hubJoinFeedback = { error: '', status: '' };
let householdModalRedirectWired = false;
let newTaskHeroIds = [];
let activeTaskFilterHeroId = 'all';
let newRewardHeroIds = [];
let activeRewardFilterHeroId = 'all';
let selectedInsightsFocusHeroId = null;
let insightsFocusLimitNoticeHeroId = null;
let insightsFocusLimitNoticeText = '';
let pricingSearchQuery = '';
let activePricingCategory = 'Weapons';
let pricingCategoryPinnedByUser = false;
const pricingCardStatus = new Map();

const DIGITAL_SHOP_CATEGORIES = [
  'Weapons',
  'Snacks',
  'Pet Gear',
  'Accessories',
  'Avatar Gear',
  'Trophies',
  'Badges',
  'Stickers',
  'Loot',
  'Music'
];

const VALID_STAT_BONUS_TYPES = new Set([
  'coin_boost',
  'xp_boost',
  'defense_boost',
  'damage_boost',
  'speed_boost',
  'joy_boost',
  'energy_boost',
  'hygiene_boost'
]);

export function resetRewardsPricingStateForTest() {
  pricingSearchQuery = '';
  activePricingCategory = 'Weapons';
  pricingCategoryPinnedByUser = false;
  pricingCardStatus.clear();
}

function getPricingFeedbackKey(kind, id) {
  return `${kind}:${id}`;
}

function getPricingFeedbackId(kind, id) {
  return `pricing-feedback-${kind}-${String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

function getPricingStatusMarkup(status) {
  if (status?.state === 'saving') {
    return {
      colorClass: 'text-secondary',
      html: `${renderIcon('sync', { className: 'text-base animate-spin' })}<span>Saving...</span>`
    };
  }
  if (status?.state === 'saved') {
    return {
      colorClass: 'text-primary',
      html: `${renderIcon('check_circle', { filled: true, className: 'text-base' })}<span>Saved</span>`
    };
  }
  if (status?.state === 'error') {
    return {
      colorClass: 'text-error',
      html: `${renderIcon('error', { filled: true, className: 'text-base' })}<span>${escapeHtml(status.message || 'Could not save right now.')}</span>`
    };
  }
  return {
    colorClass: 'text-on-surface-variant/80',
    html: `${renderIcon('edit', { className: 'text-base' })}<span>Auto-save ready</span>`
  };
}

function renderPricingStatusFooter(kind, id) {
  const key = getPricingFeedbackKey(kind, id);
  const feedbackId = getPricingFeedbackId(kind, id);
  const status = pricingCardStatus.get(key) || null;
  const { colorClass, html } = getPricingStatusMarkup(status);
  return `<div id="${escapeHtml(feedbackId)}" data-pricing-feedback-key="${escapeHtml(key)}" class="pricing-card-status flex items-center gap-1.5 pt-2.5 border-t border-surface-container-highest/60 text-xs font-bold ${colorClass}">${html}</div>`;
}

function buildPricingCategoryMeta(digitalGear, profileThemes) {
  const gearList = Array.isArray(digitalGear) ? digitalGear : [];
  const themesList = Array.isArray(profileThemes) ? profileThemes : [];
  const countsByCategory = new Map();
  for (const cat of DIGITAL_SHOP_CATEGORIES) {
    countsByCategory.set(cat, 0);
  }
  const extraCategories = [];
  for (const item of gearList) {
    const cat = String(item?.category || 'Gear');
    if (!countsByCategory.has(cat)) {
      countsByCategory.set(cat, 0);
      extraCategories.push(cat);
    }
    countsByCategory.set(cat, countsByCategory.get(cat) + 1);
  }

  const orderedGearCategories = [...DIGITAL_SHOP_CATEGORIES, ...extraCategories];
  const pills = [
    { id: 'all', label: 'All', count: gearList.length + themesList.length },
    ...orderedGearCategories.map((cat) => ({
      id: cat,
      label: cat,
      count: countsByCategory.get(cat) || 0
    })),
    { id: 'themes', label: 'Profile Themes', count: themesList.length }
  ];

  const validIds = new Set(pills.map((p) => p.id));
  const query = String(pricingSearchQuery || '').trim();
  let effectiveCategory = activePricingCategory;
  if (query && !pricingCategoryPinnedByUser) {
    effectiveCategory = 'all';
  } else if (!validIds.has(effectiveCategory)) {
    effectiveCategory = 'Weapons';
  }

  if (!query && !pricingCategoryPinnedByUser) {
    const chosenPill = pills.find((p) => p.id === effectiveCategory);
    if (!chosenPill || chosenPill.count === 0) {
      const firstNonEmpty = pills.find((p) => p.id !== 'all' && p.count > 0);
      effectiveCategory = firstNonEmpty ? firstNonEmpty.id : 'all';
    }
  }

  return { pills, orderedGearCategories, effectiveCategory };
}

function renderDigitalGearCard(g) {
  const bonusPercent = g.statBonusPercent !== undefined ? g.statBonusPercent : 15;
  const bonusType = g.statBonusType || 'coin_boost';
  const status = pricingCardStatus.get(getPricingFeedbackKey('digital', g.id));
  const feedbackId = getPricingFeedbackId('digital', g.id);
  const invalidCoins = status?.state === 'error' && status?.field === 'costCoins';
  const invalidBonus = status?.state === 'error' && status?.field === 'statBonusPercent';
  const invalidType = status?.state === 'error' && status?.field === 'statBonusType';

  return `
    <article class="pricing-gear-card bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col justify-between gap-3.5 shadow-xs" data-gear-card-id="${escapeHtml(g.id)}">
      <div>
        <div class="flex items-start justify-between gap-2.5">
          <h4 class="font-headline text-sm font-black text-inverse-surface truncate">${escapeHtml(g.title)}</h4>
          <span class="text-[10px] font-black uppercase text-secondary bg-secondary/15 px-2.5 py-0.5 rounded-full shrink-0">${escapeHtml(g.category || 'Gear')}</span>
        </div>
        ${g.desc ? `<p class="text-xs text-on-surface-variant mt-1 line-clamp-1">${escapeHtml(g.desc)}</p>` : ''}
      </div>

      <div class="grid grid-cols-2 gap-3">
        ${renderFormField({
          id: `pricing-digital-${g.id}`,
          label: `${COINS}`,
          labelClass: 'text-[11px] font-bold text-on-surface-variant',
          wrapperClass: 'flex flex-col gap-1',
          controlHtml: `<div class="relative">
            <span class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary text-sm flex items-center" aria-hidden="true">${renderIcon('monetization_on', { filled: true, className: 'text-base' })}</span>
            <input id="pricing-digital-${escapeHtml(g.id)}" type="number" data-pricing-digital-id="${escapeHtml(g.id)}" value="${escapeHtml(g.costCoins)}" min="1" max="5000"${invalidCoins ? ` aria-invalid="true" aria-describedby="${escapeHtml(feedbackId)}"` : ''} class="pricing-digital-input w-full min-h-[44px] bg-surface-container-lowest border ${invalidCoins ? 'border-error' : 'border-surface-container-highest'} rounded-xl pl-8 pr-2.5 py-2 text-sm font-black text-secondary text-center focus:border-primary" />
          </div>`
        })}

        ${renderFormField({
          id: `statbonus-digital-${g.id}`,
          label: 'Stat Bonus %',
          labelClass: 'text-[11px] font-bold text-on-surface-variant',
          wrapperClass: 'flex flex-col gap-1',
          controlHtml: `<input id="statbonus-digital-${escapeHtml(g.id)}" type="number" data-statbonus-digital-id="${escapeHtml(g.id)}" value="${escapeHtml(bonusPercent)}" min="0" max="200" step="5"${invalidBonus ? ` aria-invalid="true" aria-describedby="${escapeHtml(feedbackId)}"` : ''} class="pricing-statbonus-input w-full min-h-[44px] bg-surface-container-lowest border ${invalidBonus ? 'border-error' : 'border-surface-container-highest'} rounded-xl px-2.5 py-2 text-sm font-black text-tertiary text-center focus:border-primary" />`
        })}
      </div>

      ${renderFormField({
        id: `statbonus-type-${g.id}`,
        label: 'Bonus Benefit',
        labelClass: 'text-[11px] font-bold text-on-surface-variant',
        wrapperClass: 'flex flex-col gap-1',
        controlHtml: `<select id="statbonus-type-${escapeHtml(g.id)}" data-statbonus-type-id="${escapeHtml(g.id)}"${invalidType ? ` aria-invalid="true" aria-describedby="${escapeHtml(feedbackId)}"` : ''} class="pricing-statbonus-type-select w-full min-h-[44px] bg-surface-container-lowest border ${invalidType ? 'border-error' : 'border-surface-container-highest'} rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-primary">
          <option value="coin_boost" ${bonusType === 'coin_boost' ? 'selected' : ''}>🪙 Extra Coin Drops</option>
          <option value="xp_boost" ${bonusType === 'xp_boost' ? 'selected' : ''}>⭐ Adventure XP Multiplier</option>
          <option value="defense_boost" ${bonusType === 'defense_boost' ? 'selected' : ''}>🛡️ Defense &amp; Armor</option>
          <option value="damage_boost" ${bonusType === 'damage_boost' ? 'selected' : ''}>⚔️ AR Toothbrush Damage</option>
          <option value="speed_boost" ${bonusType === 'speed_boost' ? 'selected' : ''}>⚡ Quest Speed Haste</option>
          <option value="joy_boost" ${bonusType === 'joy_boost' ? 'selected' : ''}>❤️ Happiness &amp; Joy</option>
          <option value="energy_boost" ${bonusType === 'energy_boost' ? 'selected' : ''}>🔋 Energy Regeneration</option>
          <option value="hygiene_boost" ${bonusType === 'hygiene_boost' ? 'selected' : ''}>🫧 Cleanliness Recovery</option>
        </select>`
      })}

      ${renderPricingStatusFooter('digital', g.id)}
    </article>`;
}

function renderProfileThemeCard(t) {
  const status = pricingCardStatus.get(getPricingFeedbackKey('theme', t.id));
  const feedbackId = getPricingFeedbackId('theme', t.id);
  const hasError = status?.state === 'error';
  return `
    <article class="pricing-theme-card bg-surface-container-high rounded-2xl p-4 border border-surface-container-highest flex flex-col justify-between gap-3.5 shadow-xs" data-theme-card-id="${escapeHtml(t.id)}">
      <div class="flex items-start justify-between gap-2.5">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-9 h-9 rounded-xl bg-surface-container-lowest border border-surface-container-highest flex items-center justify-center shrink-0">
            ${renderIcon(t.badgeIcon, { className: 'text-base', style: `color: ${safeHexColor(t.primaryColor, '#06b6d4')}` })}
          </span>
          <h4 class="font-headline text-sm font-black text-inverse-surface truncate">${escapeHtml(t.name)}</h4>
        </div>
        <span class="text-[10px] font-black uppercase text-primary bg-primary/15 px-2.5 py-0.5 rounded-full shrink-0">Theme</span>
      </div>

      ${renderFormField({
        id: `pricing-theme-${t.id}`,
        label: `Price (${HABIT_COINS})`,
        labelClass: 'text-[11px] font-bold text-on-surface-variant',
        wrapperClass: 'flex flex-col gap-1',
        controlHtml: `<div class="relative">
          <span class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-secondary text-sm flex items-center" aria-hidden="true">${renderIcon('monetization_on', { filled: true, className: 'text-base' })}</span>
          <input id="pricing-theme-${escapeHtml(t.id)}" type="number" data-pricing-theme-id="${escapeHtml(t.id)}" aria-label="${escapeHtml(t.name)} price in ${HABIT_COINS}" value="${escapeHtml(t.costCoins)}" min="1"${hasError ? ` aria-invalid="true" aria-describedby="${escapeHtml(feedbackId)}"` : ''} class="pricing-theme-input w-full min-h-[44px] bg-surface-container-lowest border ${hasError ? 'border-error' : 'border-surface-container-highest'} rounded-xl pl-8 pr-3 py-2 text-sm font-black text-secondary text-center focus:border-primary" />
        </div>`
      })}

      ${renderPricingStatusFooter('theme', t.id)}
    </article>`;
}

function renderDigitalShopCatalogResults({ digitalGear, profileThemes, orderedGearCategories, effectiveCategory, query }) {
  const gearList = Array.isArray(digitalGear) ? digitalGear : [];
  const themesList = Array.isArray(profileThemes) ? profileThemes : [];
  const normalizedQuery = String(query || '').trim().toLowerCase();

  const matchesGear = (g) => {
    if (!normalizedQuery) return true;
    const haystack = `${g?.title || ''} ${g?.desc || ''} ${g?.category || ''}`.toLowerCase();
    return haystack.includes(normalizedQuery);
  };
  const matchesTheme = (t) => {
    if (!normalizedQuery) return true;
    const haystack = `${t?.name || ''} profile theme`.toLowerCase();
    return haystack.includes(normalizedQuery);
  };

  if (normalizedQuery) {
    const filteredGear = effectiveCategory === 'themes'
      ? []
      : gearList.filter((g) => (effectiveCategory === 'all' || String(g?.category || 'Gear') === effectiveCategory) && matchesGear(g));
    const filteredThemes = (effectiveCategory === 'all' || effectiveCategory === 'themes')
      ? themesList.filter(matchesTheme)
      : [];
    const totalMatches = filteredGear.length + filteredThemes.length;

    if (totalMatches === 0) {
      const globalMatches = gearList.filter(matchesGear).length + themesList.filter(matchesTheme).length;
      return `
        <div class="bg-surface-container-low rounded-2xl p-6 border border-surface-container-highest text-center flex flex-col items-center gap-3">
          <p class="text-sm font-bold text-on-surface-variant">No items match "${escapeHtml(query.trim())}"${effectiveCategory !== 'all' ? ` in ${escapeHtml(effectiveCategory === 'themes' ? 'Profile Themes' : effectiveCategory)}` : ''}.</p>
          ${effectiveCategory !== 'all' && globalMatches > 0
            ? `<button id="pricing-search-all-btn" type="button" class="px-4 py-2 min-h-[44px] rounded-xl bg-secondary text-on-secondary font-headline text-xs font-black active:scale-95">Show ${globalMatches} match${globalMatches === 1 ? '' : 'es'} across all categories</button>`
            : ''}
        </div>`;
    }

    return `
      <div class="flex flex-col gap-5">
        <p class="text-xs font-bold text-on-surface-variant">Showing ${totalMatches} matching item${totalMatches === 1 ? '' : 's'}${effectiveCategory === 'all' ? ' across all categories' : ` in ${escapeHtml(effectiveCategory === 'themes' ? 'Profile Themes' : effectiveCategory)}`}.</p>
        ${filteredGear.length > 0 ? `<div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">${filteredGear.map(renderDigitalGearCard).join('')}</div>` : ''}
        ${filteredThemes.length > 0 ? `
          <div class="flex flex-col gap-3">
            ${filteredGear.length > 0 ? `<h4 class="font-headline text-sm font-black text-primary flex items-center gap-2">${renderIcon('palette', { className: 'text-base' })}<span>Profile Themes (${filteredThemes.length})</span></h4>` : ''}
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">${filteredThemes.map(renderProfileThemeCard).join('')}</div>
          </div>` : ''}
      </div>`;
  }

  if (effectiveCategory === 'themes') {
    if (themesList.length === 0) {
      return `<div class="bg-surface-container-low rounded-2xl p-6 border border-surface-container-highest text-center"><p class="text-sm font-bold text-on-surface-variant">No profile themes available.</p></div>`;
    }
    return `<div id="pricing-themes-grid" class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">${themesList.map(renderProfileThemeCard).join('')}</div>`;
  }

  if (effectiveCategory === 'all') {
    let openedFirst = false;
    const gearGroups = orderedGearCategories
      .map((cat) => {
        const items = gearList.filter((g) => String(g?.category || 'Gear') === cat);
        if (items.length === 0) return '';
        const openAttr = !openedFirst ? ' open' : '';
        openedFirst = true;
        return `
          <details class="pricing-category-group bg-surface-container-low rounded-2xl border border-surface-container-highest p-4"${openAttr}>
            <summary class="cursor-pointer font-headline text-sm font-black text-inverse-surface flex items-center justify-between gap-2 min-h-[44px] list-none">
              <span class="flex items-center gap-2">${renderIcon('storefront', { className: 'text-secondary text-base' })}<span>${escapeHtml(cat)} (${items.length})</span></span>
              <span class="text-xs font-bold text-on-surface-variant">Toggle group</span>
            </summary>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
              ${items.map(renderDigitalGearCard).join('')}
            </div>
          </details>`;
      })
      .filter(Boolean)
      .join('');

    const themesGroup = themesList.length > 0
      ? `
        <details class="pricing-category-group bg-surface-container-low rounded-2xl border border-surface-container-highest p-4"${!openedFirst ? ' open' : ''}>
          <summary class="cursor-pointer font-headline text-sm font-black text-primary flex items-center justify-between gap-2 min-h-[44px] list-none">
            <span class="flex items-center gap-2">${renderIcon('palette', { className: 'text-primary text-base' })}<span>Profile Themes (${themesList.length})</span></span>
            <span class="text-xs font-bold text-on-surface-variant">Toggle group</span>
          </summary>
          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 mt-4">
            ${themesList.map(renderProfileThemeCard).join('')}
          </div>
        </details>`
      : '';

    return `<div class="flex flex-col gap-3">${gearGroups}${themesGroup}</div>`;
  }

  const categoryItems = gearList.filter((g) => String(g?.category || 'Gear') === effectiveCategory);
  if (categoryItems.length === 0) {
    return `<div class="bg-surface-container-low rounded-2xl p-6 border border-surface-container-highest text-center"><p class="text-sm font-bold text-on-surface-variant">No items in ${escapeHtml(effectiveCategory)} yet.</p></div>`;
  }

  return `<div id="pricing-gear-grid" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">${categoryItems.map(renderDigitalGearCard).join('')}</div>`;
}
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

export function focusHouseholdDevicesHub() {
  setActiveAdminTab('kids');
  isHouseholdDevicesExpanded = true;
  if (typeof walletService.ensureMembers === 'function') {
    walletService.ensureMembers();
  }
  store.notify(['parent_portal']);
  setTimeout(() => {
    const hubEl = document.getElementById('admin-household-devices-hub');
    const toggleEl = document.getElementById('admin-household-devices-toggle');
    (hubEl || toggleEl)?.scrollIntoView?.({ behavior: getScrollBehavior(), block: 'start' });
    toggleEl?.focus?.();
  }, 60);
}

function ensureHouseholdModalRedirect() {
  if (householdModalRedirectWired || typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  householdModalRedirectWired = true;
  window.addEventListener('open-household-modal', () => {
    if (!store.isParentUnlocked()) return;
    focusHouseholdDevicesHub();
  });
}

ensureHouseholdModalRedirect();

function formatTaskHeroLabel(hero) {
  const name = String(hero?.name || 'Hero').trim() || 'Hero';
  const ageNum = Number(hero?.age);
  return Number.isFinite(ageNum) && ageNum > 0 ? `${name} (${ageNum})` : name;
}

function isCalendarSyncedTask(task) {
  return Boolean(task && (task.calendarShowOn || task.fromCalendar || String(task.id || '').startsWith('cal_')));
}

function computeNextTaskHeroSelection(currentIds, clickedHeroId, allHeroIds) {
  if (clickedHeroId === 'all') return [];
  const validSet = new Set(allHeroIds);
  const current = (Array.isArray(currentIds) ? currentIds : []).filter((id) => validSet.has(id));
  const isAll = current.length === 0 || (allHeroIds.length > 0 && current.length >= allHeroIds.length);
  if (isAll) {
    if (allHeroIds.length <= 1) return [];
    return validSet.has(clickedHeroId) ? [clickedHeroId] : [];
  }
  if (current.includes(clickedHeroId)) {
    const next = current.filter((id) => id !== clickedHeroId);
    return next.length === 0 ? [] : next;
  }
  if (!validSet.has(clickedHeroId)) return current;
  const next = [...current, clickedHeroId];
  return allHeroIds.length > 0 && next.length >= allHeroIds.length ? [] : next;
}

// Every unlock of the Parent Panel opens on the Action Inbox (unless a post-unlock intent overrides it on render).
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('parent-panel-unlocked', () => {
    setActiveAdminTab('approvals');
    newTaskHeroIds = [];
    activeTaskFilterHeroId = 'all';
    newRewardHeroIds = [];
    activeRewardFilterHeroId = 'all';
    const bedtimeNarratorMod = getLoadedTabModuleIfPresent('storyControls') || getLoadedTabModuleIfPresent('settings');
    bedtimeNarratorMod?.setSelectedBedtimeNarratorHeroId?.(null);
    selectedInsightsFocusHeroId = null;
    insightsFocusLimitNoticeHeroId = null;
    insightsFocusLimitNoticeText = '';
    editingKid = null;
    editKidPhotoError = '';
    editKidReturnView = null;
    editKidInterestDraft = '';
    clearAllPortalDraftsAndDeferral();
  });
}

// Resolve ParentStudioView synchronously ONLY in Node.js unit tests that call legacy setActiveAdminTab('studio')
// or setStudioCategoryForTest(). Never statically imported so opening Parent Portal does not download 3D Studio.
function getLoadedStudioModule() {
  try {
    const nodeMod = globalThis.process?.getBuiltinModule?.('node:module');
    if (nodeMod && typeof nodeMod.createRequire === 'function') {
      return nodeMod.createRequire(import.meta.url)('./ParentStudioView.js');
    }
  } catch (err) { ignoreExpectedError('browser environment loads ParentStudioView lazily via viewRegistry', err); }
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
  return formatSavedLabel(health);
}

// Show a short confirmation in an element looked up after any re-render.
// Pauses auto-hide on focus or hover, respects household timerMode, and offers a manual Dismiss button.
export function flashFeedback(id, text, { error = false, ms = 3500 } = {}) {
  announceStatus(text, { politeness: error ? 'assertive' : 'polite' });
  const el = document.getElementById(id);
  if (!el) return;

  if (typeof el._flashCleanup === 'function') {
    el._flashCleanup();
  }
  clearTimeout(el._flashTimer);
  el._flashTimer = null;

  const timerMode = store.getTimerMode?.() || store.getParentSetting?.('timerMode') || 'standard';
  let isHovered = false;
  let isFocused = false;
  let timer = null;

  const dismiss = () => {
    if (typeof el._flashCleanup === 'function') {
      el._flashCleanup();
    }
    if (el.isConnected !== false && el.classList) {
      el.classList.add('hidden');
    }
  };

  if (typeof document !== 'undefined' && typeof document.createElement === 'function' && typeof el.appendChild === 'function') {
    el.textContent = '';
    const msgSpan = document.createElement('span');
    msgSpan.textContent = text;
    el.appendChild(msgSpan);

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.setAttribute('data-flash-dismiss', '1');
    dismissBtn.setAttribute('aria-label', 'Dismiss message');
    dismissBtn.className = 'ml-2 inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-2.5 py-1 rounded-xl border border-current/30 text-xs font-headline font-black hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-tertiary cursor-pointer';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      dismiss();
    });
    el.appendChild(dismissBtn);
  } else {
    el.textContent = text;
  }

  el.classList.remove('hidden', 'text-primary', 'text-error');
  el.classList.add(error ? 'text-error' : 'text-primary');

  const onMouseEnter = () => {
    isHovered = true;
    timer?.pause();
  };
  const onMouseLeave = () => {
    isHovered = false;
    if (!isFocused) timer?.resume();
  };
  const onFocusIn = () => {
    isFocused = true;
    timer?.pause();
  };
  const onFocusOut = () => {
    isFocused = false;
    if (!isHovered) timer?.resume();
  };

  if (typeof el.addEventListener === 'function') {
    el.addEventListener('mouseenter', onMouseEnter);
    el.addEventListener('mouseleave', onMouseLeave);
    el.addEventListener('focusin', onFocusIn);
    el.addEventListener('focusout', onFocusOut);
  }

  timer = createAdjustableTimer({
    durationMs: ms,
    timerMode,
    warnAtMs: 0,
    tickMs: Math.min(1000, Math.max(100, ms)),
    onExpire: () => {
      if (el.isConnected !== false) {
        dismiss();
      }
    }
  });
  timer.start();
  el._flashTimer = timer;
  el._flashCleanup = () => {
    if (timer) {
      timer.cancel();
      timer = null;
    }
    el._flashTimer = null;
    if (typeof el.removeEventListener === 'function') {
      el.removeEventListener('mouseenter', onMouseEnter);
      el.removeEventListener('mouseleave', onMouseLeave);
      el.removeEventListener('focusin', onFocusIn);
      el.removeEventListener('focusout', onFocusOut);
    }
    el._flashCleanup = null;
  };
}

let isAddKidModalOpen = false;
let addKidNameDraft = '';
let addKidRoleDraft = 'Dragon Explorer';
let addKidCoinsDraft = '50';
let addKidPointsDraft = '0';
let addKidPhotoError = '';
let addKidPersonalizationDraft = createDefaultAddKidPersonalizationDraft();

function createDefaultAddKidPersonalizationDraft() {
  return {
    gameDifficulty: 'medium',
    readingLevel: mapDifficultyToReadingLevel('medium'),
    readingLevelCustomized: false,
    focusHabits: [...DEFAULT_STARTER_FOCUS_HABITS],
    interests: [],
    showCustomInterestInput: false,
    customInterestDraft: ''
  };
}

function resetAddKidDrafts() {
  addKidNameDraft = '';
  addKidRoleDraft = 'Dragon Explorer';
  addKidCoinsDraft = '50';
  addKidPointsDraft = '0';
  addKidPhotoError = '';
  selectedAvatarUrl = KID_AVATARS[0].url;
  addKidPersonalizationDraft = createDefaultAddKidPersonalizationDraft();
}

export function openAddKidModalForTest() {
  isAddKidModalOpen = true;
  resetAddKidDrafts();
}
let isAddParentModalOpen = false;
let addParentSubmitting = false;
let addParentError = '';
let addParentSuccess = null;
let addParentEmailDraft = '';
let addParentNameDraft = '';
let addParentRoleDraft = 'admin';
let addParentDraftVersion = 0;
let joinHouseholdCodeDraft = '';
let joinHouseholdInviteDraft = '';
let joinHouseholdDraftVersion = 0;
let pinDraftVersion = 0;
let newPhraseDraftVersion = 0;
let editPhraseDraftVersion = 0;
let lastAuthorizedParent = null;
let editingKid = null;
let editKidPhotoError = '';
let editKidReturnView = null;
let editKidInterestDraft = '';
let deferredBackgroundRender = false;

function resetAddParentDrafts() {
  addParentEmailDraft = '';
  addParentNameDraft = '';
  addParentRoleDraft = 'admin';
  addParentDraftVersion += 1;
  clearParentPortalFormDirty('add-parent');
}

function resetJoinHouseholdDrafts() {
  joinHouseholdCodeDraft = '';
  joinHouseholdInviteDraft = '';
  joinHouseholdDraftVersion += 1;
  clearParentPortalFormDirty('join-household');
}

const TRANSIENT_TAB_DIRTY_FORM_IDS = [
  'add-task',
  'add-reward',
  'meal-add',
  'meal-school',
  'story-avoid',
  'story-idea',
  'steering-interest',
  'join-household',
  'add-parent',
  'tablet-internet',
  'settings-pin',
  'settings-phrases'
];

function createEditingKidDraft(kid) {
  if (!kid) return null;
  return {
    ...kid,
    focusHabits: Array.isArray(kid.focusHabits) ? [...kid.focusHabits] : [],
    interests: Array.isArray(kid.interests) ? [...kid.interests] : []
  };
}

function syncEditKidDraftFromDom() {
  if (!editingKid || typeof document === 'undefined') return;
  const nameInput = document.getElementById('edit-kid-name');
  if (nameInput && typeof nameInput.value === 'string') editingKid.name = nameInput.value;
  const roleInput = document.getElementById('edit-kid-role');
  if (roleInput && typeof roleInput.value === 'string') editingKid.role = roleInput.value;
  const avatarInput = document.getElementById('edit-kid-avatar-val');
  if (avatarInput && avatarInput.value) editingKid.avatar = avatarInput.value;
  const diffInput = document.querySelector('input[name="edit-kid-diff"]:checked');
  if (diffInput?.value) editingKid.gameDifficulty = diffInput.value;
  const readingInput = document.querySelector('input[name="edit-kid-reading"]:checked');
  if (readingInput?.value) editingKid.readingLevel = sanitizeReadingLevel(readingInput.value);
  const levelInput = document.getElementById('edit-kid-level');
  if (levelInput && levelInput.value !== undefined) editingKid.level = levelInput.value;
  const coinsInput = document.getElementById('edit-kid-coins');
  if (coinsInput && coinsInput.value !== undefined) editingKid.coins = coinsInput.value;
  const pointsInput = document.getElementById('edit-kid-points');
  if (pointsInput && pointsInput.value !== undefined) editingKid.points = pointsInput.value;
  const interestInput = document.getElementById('edit-kid-add-interest-input');
  if (interestInput && typeof interestInput.value === 'string') {
    editKidInterestDraft = interestInput.value;
  }
}

function hasActivePortalModal() {
  return Boolean(
    editingKid ||
    isAddKidModalOpen ||
    isAddParentModalOpen ||
    deletingKid ||
    isNewHouseholdModalOpen ||
    zoomedProofPhotoUrl
  );
}

function hasFocusedPortalFormControl(root) {
  if (typeof document === 'undefined') return false;
  const active = document.activeElement;
  if (!active || active === document.body || active === document.documentElement) return false;
  const tag = String(active.tagName || '').toUpperCase();
  const isEditable =
    tag === 'INPUT' ||
    tag === 'TEXTAREA' ||
    tag === 'SELECT' ||
    Boolean(active.isContentEditable);
  if (!isEditable) return false;
  if (root && typeof root.contains === 'function') {
    return root.contains(active);
  }
  return true;
}

function hasPortalDirtyFormState(root) {
  return (
    hasActivePortalModal() ||
    hasDirtyParentPortalForms() ||
    hasFocusedPortalFormControl(root)
  );
}

function syncDeferredBannerDom() {
  if (typeof document === 'undefined') return;
  const banner = document.getElementById('parent-portal-deferred-banner');
  if (!banner?.classList) return;
  banner.classList.toggle('hidden', !deferredBackgroundRender);
}

function clearTransientTabDirtyForms() {
  for (const id of TRANSIENT_TAB_DIRTY_FORM_IDS) {
    clearParentPortalFormDirty(id);
  }
  // Never carry unsaved PIN drafts across tab switches.
  pinDraftVersion += 1;
}

function clearAllPortalDraftsAndDeferral() {
  deferredBackgroundRender = false;
  clearAllParentPortalDirtyForms();
  steeringDraftsByHeroId.clear();
  steeringSaveFeedback = '';
  editingKid = null;
  editKidPhotoError = '';
  editKidReturnView = null;
  editKidInterestDraft = '';
  isAddKidModalOpen = false;
  isAddParentModalOpen = false;
  resetAddParentDrafts();
  resetJoinHouseholdDrafts();
  pinDraftVersion += 1;
  newPhraseDraftVersion += 1;
  editPhraseDraftVersion += 1;
  getLoadedTabModuleIfPresent('tabletInternet')?.clearTabletInternetDrafts?.();
  deletingKid = null;
  isNewHouseholdModalOpen = false;
  zoomedProofPhotoUrl = null;
}

function applyPendingParentIntent(state) {
  const intent = typeof store.consumePendingParentIntent === 'function' ? store.consumePendingParentIntent() : null;
  if (!intent || intent.targetAction !== 'edit-hero') return;
  const heroes = Array.isArray(state?.heroes) ? state.heroes : [];
  const targetHero =
    (intent.heroId ? heroes.find((h) => h.id === intent.heroId) : null) ||
    heroes.find((h) => h.id === state?.selectedHero?.id) ||
    state?.selectedHero ||
    null;
  if (!targetHero) return;
  setActiveAdminTab('kids');
  editingKid = createEditingKidDraft(targetHero);
  editKidPhotoError = '';
  editKidInterestDraft = '';
  editKidReturnView = intent.returnView === 'profile' ? 'profile' : null;
}

function closeEditKidModal({ returnToOrigin = true } = {}) {
  const returnView = returnToOrigin ? editKidReturnView : null;
  editingKid = null;
  editKidPhotoError = '';
  editKidReturnView = null;
  editKidInterestDraft = '';
  clearParentPortalFormDirty('edit-kid');
  if (returnView) {
    store.navigate(returnView);
  } else {
    store.notify(['parent_portal']);
  }
}
let syncNowStatus = 'idle'; // 'idle' | 'verifying' | 'verified' | 'error'
let syncNowError = '';
let syncNowSuccessMessage = '';
let syncNowResetTimer = null;

function isParentActive(parent, household) {
  if (!parent) return false;
  if (parent.status === 'active') return true;
  if (parent.status === 'pending') return false;
  const currentUser = household?.parentUser;
  if (currentUser?.email && parent.email && currentUser.email.toLowerCase() === parent.email.toLowerCase()) return true;
  if (currentUser?.uid && parent.uid && currentUser.uid === parent.uid) return true;
  if (parent.uid && !String(parent.uid).startsWith('parent_') && (household?.parentUids || []).includes(parent.uid)) return true;
  if (parent.role === 'owner') return true;
  return false;
}

function copyTextToClipboard(text) {
  if (!text) return Promise.resolve(false);
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    return navigator.clipboard.writeText(text).then(() => true).catch(() => false);
  }
  return Promise.resolve(false);
}
let deletingKid = null;
let isNewHouseholdModalOpen = false;
let isCreatingNewHousehold = false;
let isRetryingAdminCloudLink = false;
let newHouseholdDraftName = '';
let newHouseholdError = '';
let selectedAvatarUrl = KID_AVATARS[0].url;
let activeParentInsights = null;
let isLoadingInsights = false;
let parentInsightsError = null;
const rewardRateErrors = new Map();
const rewardRateSaving = new Set();

export function resetParentAnalyticsErrorStateForTest() {
  activeParentInsights = null;
  isLoadingInsights = false;
  parentInsightsError = null;
  analyticsChatMessages = [];
  isAssistantStreaming = false;
  rewardRateErrors.clear();
  rewardRateSaving.clear();
}

export function getParentInsightsStateForTest() {
  return {
    activeParentInsights,
    isLoadingInsights,
    parentInsightsError,
    analyticsChatMessages: analyticsChatMessages.slice(),
    isAssistantStreaming
  };
}
let enrolledPasskeys = [];
let enrolledPasskeysLoadedForCode = null;
let enrolledPasskeysLoading = false;
let enrolledPasskeysError = '';
let passkeyActionFeedback = null; // { text: string, isError: boolean } | null
const PASSKEY_RETRY_MS = 30 * 1000;
const passkeyFetchCache = createRetryableCache({ staleMs: Infinity, retryMs: PASSKEY_RETRY_MS });

export function setEnrolledPasskeysForTest(list, code = null, { error = '' } = {}) {
  enrolledPasskeys = Array.isArray(list) ? list.map((item) => ({ ...item })) : [];
  enrolledPasskeysLoadedForCode = code;
  enrolledPasskeysLoading = false;
  enrolledPasskeysError = String(error || '');
  passkeyActionFeedback = null;
  passkeyFetchCache.clearAll();
  if (code && !enrolledPasskeysError) {
    passkeyFetchCache.recordSuccess(String(code).trim().toUpperCase(), enrolledPasskeys);
  }
}

export function getEnrolledPasskeysStateForTest() {
  return {
    enrolledPasskeys: enrolledPasskeys.slice(),
    enrolledPasskeysLoadedForCode,
    enrolledPasskeysLoading,
    enrolledPasskeysError
  };
}

export function resetParentPortalAsyncStateForTest() {
  if (syncNowResetTimer) {
    clearTimeout(syncNowResetTimer);
    syncNowResetTimer = null;
  }
  syncNowStatus = 'idle';
  syncNowError = '';
  syncNowSuccessMessage = '';
  reportRegenerationError = '';
  isLoadingReport = false;
  currentDevelopmentalReport = null;
  enrolledPasskeys = [];
  enrolledPasskeysLoadedForCode = null;
  enrolledPasskeysLoading = false;
  enrolledPasskeysError = '';
  passkeyActionFeedback = null;
  passkeyFetchCache.clearAll();
}

export function setDevelopmentalReportForTest(report) {
  currentDevelopmentalReport = report || null;
}

function getTaskRateFeedbackId(taskId) {
  return `task-rate-feedback-${String(taskId || '').replace(/[^a-zA-Z0-9_-]/g, '_')}`;
}

async function _refreshEnrolledPasskeys(householdCode, { force = false } = {}) {
  const code = String(householdCode || '').trim().toUpperCase();
  if (!code || walletService.isLegacyLedger()) {
    enrolledPasskeys = [];
    enrolledPasskeysLoadedForCode = null;
    enrolledPasskeysLoading = false;
    enrolledPasskeysError = '';
    passkeyFetchCache.clearAll();
    return;
  }
  if (enrolledPasskeysLoading) return;
  if (!force && (enrolledPasskeysLoadedForCode === code || !passkeyFetchCache.shouldFetch(code, { force: false }))) return;
  enrolledPasskeysLoading = true;
  if (!force) {
    enrolledPasskeysError = '';
  }
  passkeyFetchCache.begin(code);
  if (force) {
    announceStatus('Retrying enrolled passkeys...', { politeness: 'polite' });
    store.notify(['parent_portal']);
  }
  try {
    const { listPasskeys } = await loadTabModule('passkeyClient', { notify: false });
    const items = await listPasskeys({ code });
    enrolledPasskeys = Array.isArray(items) ? items : [];
    enrolledPasskeysLoadedForCode = code;
    enrolledPasskeysError = '';
    passkeyFetchCache.recordSuccess(code, enrolledPasskeys);
    if (force) {
      const msg = enrolledPasskeys.length
        ? `Loaded ${enrolledPasskeys.length} enrolled ${enrolledPasskeys.length === 1 ? 'passkey' : 'passkeys'}.`
        : 'Enrolled passkeys loaded. No passkeys enrolled yet.';
      announceStatus(msg, { politeness: 'polite' });
    }
  } catch (err) {
    if (enrolledPasskeysLoadedForCode === code) {
      enrolledPasskeysLoadedForCode = null;
    }
    enrolledPasskeysError = err?.message || 'Could not load enrolled passkeys. Check your connection and try again.';
    passkeyFetchCache.recordFailure(code, enrolledPasskeysError);
    reportError(err, { service: 'ParentPortalView', op: 'refreshEnrolledPasskeys' });
    announceStatus(enrolledPasskeysError, { politeness: 'assertive' });
  } finally {
    passkeyFetchCache.end(code);
    enrolledPasskeysLoading = false;
    store.notify(force ? ['parent_portal'] : ['devices']);
  }
}



// Screen Time & Privileges Bank State
let selectedScreenTimeKidId = 'all';

// 4-Pillar AI Developmental Reports State
let selectedReportKidId = 'all';
let selectedReportWeekOffset = 0;
let currentDevelopmentalReport = null;
let isLoadingReport = false;
let reportRegenerationError = '';
let zoomedProofPhotoUrl = null;
const steeringDraftsByHeroId = new Map();
let steeringSaveFeedback = '';

export function setSelectedReportKidIdForTest(kidId) {
  const normalized = kidId || 'all';
  selectedReportKidId = normalized;
  selectedAnalyticsKidId = normalized;
  selectedLedgerPage = 1;
  currentDevelopmentalReport = null;
  reportRegenerationError = '';
  steeringDraftsByHeroId.clear();
}

export function setSelectedReportWeekOffsetForTest(offset) {
  selectedReportWeekOffset = Number(offset) || 0;
  currentDevelopmentalReport = null;
  reportRegenerationError = '';
}

function getOrInitSteeringDraft(hero, parentSettings) {
  if (!hero || !hero.id) return null;
  const existing = steeringDraftsByHeroId.get(hero.id);
  if (existing && existing.dirty) {
    return existing;
  }
  const heroHabits = sanitizeFocusHabits(hero.focusHabits);
  const fresh = {
    focusHabits: heroHabits.length > 0 ? heroHabits : resolveEffectiveFocusHabits(hero, parentSettings),
    gameDifficulty: ['easy', 'medium', 'hard'].includes(hero.gameDifficulty) ? hero.gameDifficulty : 'medium',
    readingLevel: sanitizeReadingLevel(hero.readingLevel),
    interests: sanitizeInterests(hero.interests),
    hasExplicitFocusHabits: heroHabits.length > 0,
    dirty: false
  };
  steeringDraftsByHeroId.set(hero.id, fresh);
  return fresh;
}

function isRewardInHeroShop(title, realLifeRewards = [], heroId = null) {
  const target = String(title || '').trim().toLowerCase();
  if (!target) return false;
  return (Array.isArray(realLifeRewards) ? realLifeRewards : []).some(
    (r) => String(r?.title || '').trim().toLowerCase() === target && (!heroId || isRealLifeRewardForHero(r, heroId))
  );
}

function addRecommendedRewardToShopOnce(rewardTitle, heroId = null) {
  const cleanTitle = String(rewardTitle || '').trim();
  if (!cleanTitle) return false;
  const targetHeroId = typeof heroId === 'string' && heroId.trim() && heroId !== 'all' ? heroId.trim() : null;
  const currentRewards = store.getState().realLifeRewards || [];
  if (isRewardInHeroShop(cleanTitle, currentRewards, targetHeroId)) return false;
  const existingOtherHeroReward = targetHeroId
    ? currentRewards.find((r) => String(r?.title || '').trim().toLowerCase() === cleanTitle.toLowerCase())
    : null;
  if (existingOtherHeroReward && typeof store.setRealLifeRewardHeroIds === 'function') {
    const existingIds = Array.isArray(existingOtherHeroReward.heroIds) ? existingOtherHeroReward.heroIds : [];
    return store.setRealLifeRewardHeroIds(existingOtherHeroReward.id, [...existingIds, targetHeroId]);
  }
  store.addNewRealLifeReward({
    title: cleanTitle,
    costPoints: 50,
    category: 'Experience',
    icon: 'camping',
    desc: 'Added from Weekly Developmental Report recommendation.',
    ...(targetHeroId ? { heroIds: [targetHeroId] } : {})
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
const LEDGER_PAGE_SIZE = 25;
const LEDGER_DATE_TIME_FORMATTER = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'short',
  timeStyle: 'short'
});

let selectedAnalyticsKidId = 'all';
let selectedAnalyticsTimeframe = '7d';
let selectedLedgerEntryType = 'all'; // 'all' | 'completions' | 'transactions'
let selectedLedgerPage = 1;
let analyticsChatMessages = [];
let isAssistantStreaming = false;

export function setSelectedAnalyticsKidIdForTest(kidId) {
  const normalized = kidId || 'all';
  selectedAnalyticsKidId = normalized;
  selectedReportKidId = normalized;
  selectedLedgerPage = 1;
}

export function setSelectedLedgerEntryTypeForTest(entryType) {
  selectedLedgerEntryType = ['all', 'completions', 'transactions'].includes(entryType) ? entryType : 'all';
  selectedLedgerPage = 1;
}

export function setSelectedLedgerPageForTest(page) {
  const parsed = Math.floor(Number(page) || 1);
  selectedLedgerPage = parsed >= 1 ? parsed : 1;
}

export function getSelectedLedgerPageForTest() {
  return selectedLedgerPage;
}

function parseLedgerTimestampOnce(raw) {
  const parsedTs = raw ? Date.parse(raw) : NaN;
  const sortTs = Number.isFinite(parsedTs) ? parsedTs : 0;
  return { parsedTs, sortTs };
}

function buildUnifiedActivityLedgerEntries({ heroes = [], logs = [], completionLogs = [], selectedKidId = 'all', entryType = 'all' } = {}) {
  const targetHero = selectedKidId === 'all' ? null : heroes.find((h) => h.id === selectedKidId);
  const entries = [];

  if (entryType === 'all' || entryType === 'completions') {
    const completionList = Array.isArray(completionLogs) ? completionLogs : [];
    let orderIdx = 0;
    for (let i = 0; i < completionList.length; i++) {
      const log = completionList[i];
      if (!(selectedKidId === 'all' || !log.heroId || log.heroId === selectedKidId)) continue;
      const { parsedTs, sortTs } = parseLedgerTimestampOnce(log.completedAt);
      entries.push({
        kind: 'completions',
        kindRank: 0,
        sortTs,
        parsedTs,
        order: orderIdx++,
        id: log.id || '',
        log
      });
    }
  }

  if (entryType === 'all' || entryType === 'transactions') {
    const txList = Array.isArray(logs) ? logs : [];
    let orderIdx = 0;
    for (let i = 0; i < txList.length; i++) {
      const log = txList[i];
      if (selectedKidId !== 'all' && !(targetHero && log.kid && log.kid.includes(targetHero.name))) continue;
      const { parsedTs, sortTs } = parseLedgerTimestampOnce(log.timestamp || log.createdAt);
      entries.push({
        kind: 'transactions',
        kindRank: 1,
        sortTs,
        parsedTs,
        order: orderIdx++,
        id: '',
        log
      });
    }
  }

  entries.sort((a, b) => {
    if (b.sortTs !== a.sortTs) return b.sortTs - a.sortTs;
    if (a.kindRank !== b.kindRank) return a.kindRank - b.kindRank;
    return a.order - b.order;
  });

  return entries;
}

function formatUnifiedActivityLedgerRow(entry) {
  const { kind, log, parsedTs } = entry;
  if (kind === 'completions') {
    const isApproved = log.status === 'approved';
    const isPending = log.status === 'pending';
    const statusBadge = isApproved
      ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-primary/20 text-primary border border-primary/30">✓ +${escapeHtml(log.pointsAwarded)} ⭐ Approved</span>`
      : isPending
      ? `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-amber-500/20 text-amber-400 border border-amber-500/30">⏳ +${escapeHtml(log.pointsAwarded)} ⭐ Pending</span>`
      : `<span class="px-2 py-0.5 rounded-md text-[10px] font-black bg-error/20 text-error border border-error/30">✕ Declined</span>`;
    const timeDisplay = log.timeString && log.dateString
      ? `${log.dateString} ${log.timeString}`
      : log.completedAt
      ? (Number.isFinite(parsedTs) ? LEDGER_DATE_TIME_FORMATTER.format(parsedTs) : 'Invalid Date')
      : 'Just now';
    return {
      kind: 'completions',
      sortTs: entry.sortTs,
      order: entry.order,
      id: entry.id,
      taskId: log.taskId || '',
      timeDisplay,
      heroName: log.heroName || 'Hero',
      title: log.taskTitle || 'Routine completion',
      subtitle: log.zone || '',
      valueHtml: `<div class="flex items-center justify-end gap-2 flex-wrap"><span class="text-secondary font-black">+${escapeHtml(log.coinsAwarded)} ${COINS}</span>${statusBadge}</div>`
    };
  }

  const payoutText = log.payout || log.status || '';
  return {
    kind: 'transactions',
    sortTs: entry.sortTs,
    order: 10000 + entry.order,
    id: '',
    taskId: '',
    timeDisplay: log.time || 'Recent',
    heroName: log.kid || 'Hero',
    title: log.action || 'Ledger entry',
    subtitle: '',
    valueHtml: `<span class="font-black ${String(log.payout || '').includes('Points ⭐') ? 'text-tertiary' : 'text-secondary'}">${escapeHtml(payoutText)}</span>`
  };
}

function buildUnifiedActivityLedgerPage({
  heroes = [],
  logs = [],
  completionLogs = [],
  selectedKidId = 'all',
  entryType = 'all',
  page = 1,
  pageSize = LEDGER_PAGE_SIZE
} = {}) {
  const entries = buildUnifiedActivityLedgerEntries({
    heroes,
    logs,
    completionLogs,
    selectedKidId,
    entryType
  });
  const totalRows = entries.length;
  const safePageSize = Math.max(1, Math.floor(Number(pageSize) || LEDGER_PAGE_SIZE));
  const totalPages = Math.max(1, Math.ceil(totalRows / safePageSize));
  const currentPage = Math.min(Math.max(1, Math.floor(Number(page) || 1)), totalPages);
  const startIndex = (currentPage - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, totalRows);
  const pageEntries = entries.slice(startIndex, endIndex);
  const rows = pageEntries.map(formatUnifiedActivityLedgerRow);

  return {
    rows,
    totalRows,
    totalPages,
    currentPage,
    pageSize: safePageSize,
    startItem: totalRows === 0 ? 0 : startIndex + 1,
    endItem: endIndex
  };
}

function renderActivityLedgerContent({
  heroes = [],
  logs = [],
  completionLogs = [],
  selectedKidId = 'all',
  entryType = 'all',
  page = selectedLedgerPage
} = {}) {
  const pageData = buildUnifiedActivityLedgerPage({
    heroes,
    logs,
    completionLogs,
    selectedKidId,
    entryType,
    page,
    pageSize: LEDGER_PAGE_SIZE
  });
  selectedLedgerPage = pageData.currentPage;

  if (pageData.totalRows === 0) {
    const selectedChildName = selectedKidId === 'all'
      ? 'this household'
      : (heroes.find((h) => h.id === selectedKidId)?.name || 'this child');
    const typeNoun = entryType === 'completions'
      ? 'routine completions'
      : entryType === 'transactions'
      ? 'transactions'
      : 'activity or ledger entries';
    return {
      pageData,
      html: `
        <div id="activity-ledger-empty-state" class="p-8 rounded-2xl bg-surface-container-low border border-dashed border-surface-container-highest text-center flex flex-col items-center gap-2">
          ${renderIcon('inbox', { className: 'text-3xl text-on-surface-variant/70' })}
          <h3 class="font-headline text-sm font-black text-inverse-surface">No ${escapeHtml(typeNoun)} yet for ${escapeHtml(selectedChildName)}</h3>
          <p class="text-xs text-on-surface-variant font-semibold max-w-md">When chores, habits, or reward redemptions are recorded, they will appear here with timestamps and approval status.</p>
        </div>
      `
    };
  }

  const isFirstPage = pageData.currentPage <= 1;
  const isLastPage = pageData.currentPage >= pageData.totalPages;
  const rowsHtml = pageData.rows.map((row) => {
    const rowAttrs = row.kind === 'completions' && row.id
      ? `id="log-row-${escapeHtml(row.id)}" data-log-id="${escapeHtml(row.id)}" data-log-task-id="${escapeHtml(row.taskId)}"`
      : '';
    const typeBadge = row.kind === 'completions'
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-primary/15 text-primary border border-primary/30">Completion</span>`
      : `<span class="px-2 py-0.5 rounded-full text-[10px] font-black bg-secondary/15 text-secondary border border-secondary/30">Transaction</span>`;
    return `
      <tr ${rowAttrs} data-entry-kind="${row.kind}" class="hover:bg-surface-container-high/40 transition-colors">
        <td class="py-2.5 pr-3 text-on-surface-variant font-medium text-[11px] whitespace-nowrap">${escapeHtml(row.timeDisplay)}</td>
        <td class="py-2.5 px-3 text-primary font-black whitespace-nowrap">${escapeHtml(row.heroName)}</td>
        <td class="py-2.5 px-3 whitespace-nowrap">${typeBadge}</td>
        <td class="py-2.5 px-3 text-inverse-surface font-semibold">
          <span>${escapeHtml(row.title)}</span>
          ${row.subtitle ? `<span class="block text-[10px] text-on-surface-variant font-medium">${escapeHtml(row.subtitle)}</span>` : ''}
        </td>
        <td class="py-2.5 pl-3 text-right whitespace-nowrap">${row.valueHtml}</td>
      </tr>
    `;
  }).join('');

  return {
    pageData,
    html: `
      <div class="overflow-x-auto">
        <table id="unified-activity-ledger-table" class="w-full text-left text-xs font-bold">
          <thead>
            <tr class="border-b border-surface-container-highest text-on-surface-variant text-[10px] uppercase">
              <th scope="col" class="py-2.5 pr-3">Date &amp; Time</th>
              <th scope="col" class="py-2.5 px-3">Hero</th>
              <th scope="col" class="py-2.5 px-3">Type</th>
              <th scope="col" class="py-2.5 px-3">Activity / Routine</th>
              <th scope="col" class="py-2.5 pl-3 text-right">Value / Status</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-surface-container-highest/40">
            ${rowsHtml}
          </tbody>
        </table>
      </div>
      <div id="activity-ledger-pagination" class="mt-4 pt-3 border-t border-surface-container-highest flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p id="activity-ledger-range-text" class="text-xs font-bold text-on-surface-variant">Showing ${pageData.startItem} to ${pageData.endItem} of ${pageData.totalRows}</p>
        <div class="flex items-center gap-2 self-end sm:self-auto">
          <button type="button" id="ledger-page-prev-btn" data-ledger-page-action="prev" aria-label="Previous ledger page" ${isFirstPage ? 'disabled' : ''} class="ledger-page-btn inline-flex items-center gap-1 px-3.5 py-2 min-h-[44px] min-w-[44px] rounded-xl text-xs font-headline font-black border border-surface-container-highest transition-all ${
            isFirstPage
              ? 'bg-surface-container-low text-on-surface-variant/50 opacity-60 cursor-not-allowed'
              : 'bg-surface-container-high hover:bg-surface-bright text-on-surface'
          }">
            ${renderIcon('chevron_left', { className: 'text-base' })}
            <span>Previous</span>
          </button>
          <span id="activity-ledger-page-indicator" class="px-2.5 text-xs font-headline font-black text-inverse-surface whitespace-nowrap">Page ${pageData.currentPage} of ${pageData.totalPages}</span>
          <button type="button" id="ledger-page-next-btn" data-ledger-page-action="next" aria-label="Next ledger page" ${isLastPage ? 'disabled' : ''} class="ledger-page-btn inline-flex items-center gap-1 px-3.5 py-2 min-h-[44px] min-w-[44px] rounded-xl text-xs font-headline font-black border border-surface-container-highest transition-all ${
            isLastPage
              ? 'bg-surface-container-low text-on-surface-variant/50 opacity-60 cursor-not-allowed'
              : 'bg-surface-container-high hover:bg-surface-bright text-on-surface'
          }">
            <span>Next</span>
            ${renderIcon('chevron_right', { className: 'text-base' })}
          </button>
        </div>
      </div>
    `
  };
}

function syncLedgerFilterBarButtons() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.ledger-type-filter-btn').forEach((btn) => {
    const type = btn.getAttribute('data-ledger-type') || 'all';
    const isActive = type === selectedLedgerEntryType;
    btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    btn.className = `ledger-type-filter-btn px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${
      isActive
        ? 'bg-primary text-on-primary shadow-xs'
        : 'text-on-surface-variant hover:text-on-surface'
    }`;
  });
}

function syncAnalyticsKidPillButtons() {
  if (typeof document === 'undefined') return;
  document.querySelectorAll('.analytics-kid-pill').forEach((pill) => {
    const kidId = pill.getAttribute('data-analytics-kid') || 'all';
    const isActive = kidId === selectedAnalyticsKidId;
    const isAll = kidId === 'all';
    pill.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    pill.className = `analytics-kid-pill shrink-0 px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${isAll ? '' : 'flex items-center gap-2 '}${
      isActive
        ? 'bg-secondary text-on-secondary shadow-xs'
        : 'bg-surface-container-high hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
    }`;
  });
}

function attachLedgerPaginationListeners() {
  if (typeof document === 'undefined') return;
  const prevBtn = document.getElementById('ledger-page-prev-btn');
  const nextBtn = document.getElementById('ledger-page-next-btn');
  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      if (selectedLedgerPage <= 1) return;
      selectedLedgerPage -= 1;
      Sound.click();
      patchActivityLedgerInPlace({ announce: true });
    });
  }
  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      selectedLedgerPage += 1;
      Sound.click();
      patchActivityLedgerInPlace({ announce: true });
    });
  }
}

function patchActivityLedgerInPlace({ announce = false } = {}) {
  if (typeof document === 'undefined') return false;
  const container = document.getElementById('activity-ledger-container');
  if (!container) return false;
  const state = store.getState();
  const { html, pageData } = renderActivityLedgerContent({
    heroes: state.heroes || [],
    logs: state.taskLedgerLogs || [],
    completionLogs: state.taskCompletionLogs || [],
    selectedKidId: selectedAnalyticsKidId,
    entryType: selectedLedgerEntryType,
    page: selectedLedgerPage
  });
  container.innerHTML = html;
  attachLedgerPaginationListeners();
  if (announce) {
    if (pageData.totalRows === 0) {
      announceStatus('No matching activity or ledger entries.', { politeness: 'polite' });
    } else {
      announceStatus(
        `Showing ${pageData.startItem} to ${pageData.endItem} of ${pageData.totalRows} entries, page ${pageData.currentPage} of ${pageData.totalPages}.`,
        { politeness: 'polite' }
      );
    }
  }
  return true;
}

const SAFE_HEX_COLOR_RE = /^#[0-9a-fA-F]{3,8}$/;
function safeHexColor(color, fallback = '#06b6d4') {
  const value = typeof color === 'string' ? color.trim() : '';
  return SAFE_HEX_COLOR_RE.test(value) ? value : fallback;
}

export function renderParentPortalView() {
  const state = store.getState();
  applyPendingParentIntent(state);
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
    rewards: [
      { id: 'rewards', label: 'Real-Life Rewards', icon: 'card_giftcard', count: 0 },
      { id: 'pricing', label: 'Digital Shop & Themes', icon: 'storefront', count: 0 }
    ],
    safety: [
      { id: 'screentime', label: 'Screen Time & Bedtime', icon: 'schedule', count: 0 },
      { id: 'rex', label: 'Rex Companion', icon: 'tune', count: 0 },
      { id: 'story', label: 'Story Controls', icon: 'auto_stories', count: storyLooksToRedraw(heroes).length },
      { id: 'security', label: 'Security & Access', icon: 'lock', count: 0 }
    ],
    insights: [
      { id: 'analytics', label: 'Progress Overview', icon: 'monitoring', count: 0 },
      { id: 'standards', label: 'Learning Standards', icon: 'school', count: 0 },
      { id: 'ledger', label: 'Activity & Ledger', icon: 'receipt_long', count: 0 },
      { id: 'reports', label: 'AI Coaching & Reports', icon: 'psychology', count: 0 }
    ]
  };
  const currentSubTabs = domainSubTabs[activeAdminDomain] || [];
  const isPinConfigured = Boolean(settings?.pinConfigured);
  const showQuickSetup = pending.length === 0 && (!isPinConfigured || heroes.length <= 1);
  const setupStepCount = (!isPinConfigured ? 1 : 0) + (heroes.length <= 1 ? 1 : 0) + 1;

  return `
    <div class="max-w-6xl mx-auto px-4 sm:px-6 pt-5 sm:pt-7 pb-16 flex flex-col gap-6 animate-fade-in">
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
              ${renderIcon(domain.icon, { className: 'text-base shrink-0' })}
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
                  className: `admin-subtab-btn px-3.5 py-2 rounded-xl font-headline text-xs font-black flex items-center gap-1.5 transition-all min-h-[44px] ${
                    isSubActive
                      ? 'bg-secondary/20 text-secondary border-2 border-secondary/50 shadow-xs'
                      : 'bg-surface-container-high/60 hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                  }`,
                  content: `
                    ${renderIcon(sub.icon, { className: 'text-sm' })}
                    <span>${sub.label}</span>
                    ${sub.count > 0 ? `<span class="bg-error text-on-error text-[10px] font-black px-1.5 py-0.2 rounded-full">${sub.count}</span>` : ''}
                  `
                };
              })
            })
          : ''
      }

      <div id="parent-portal-deferred-banner" role="status" aria-live="polite" class="${deferredBackgroundRender ? '' : 'hidden '}rounded-2xl bg-secondary/15 border-2 border-secondary/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          ${renderIcon('sync', { className: 'text-secondary text-lg shrink-0' })}
          <span class="text-xs font-bold text-inverse-surface">New family updates are ready. Finish your edits or refresh now.</span>
        </div>
        <button id="parent-portal-deferred-refresh-btn" type="button" class="px-3.5 py-1.5 min-h-[44px] rounded-xl bg-secondary text-on-secondary font-headline text-xs font-black active:scale-95 shrink-0">
          Refresh Now
        </button>
      </div>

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
                    <button id="quick-setup-pin-btn" type="button" class="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-3 py-1.5 rounded-lg active:scale-95 transition-all">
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
                  <button id="quick-setup-add-kid-btn" type="button" class="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black px-3 py-1.5 rounded-lg active:scale-95 transition-all">
                    + Add New Kid
                  </button>
                </div>
                <div class="flex items-center justify-between gap-3 bg-surface-container-high border border-surface-container-highest rounded-xl p-2.5">
                  <div class="min-w-0">
                    <p class="font-headline text-xs font-black text-inverse-surface truncate">Review Routines</p>
                    <p class="text-[11px] text-on-surface-variant font-medium truncate">Customize daily chores &amp; reward points</p>
                  </div>
                  <button id="quick-setup-routines-btn" type="button" class="shrink-0 inline-flex items-center justify-center min-h-[44px] min-w-[44px] bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-3 py-1.5 rounded-lg border border-surface-container-highest active:scale-95 transition-all">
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
                ${renderIcon('inbox', { className: 'text-secondary' })}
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
                  ${renderIcon('done_all', { className: 'text-base' })}
                  <span>Approve All (${pending.length})</span>
                </button>
              `
                  : ''
              }

              <button id="inbox-currency-info-toggle" type="button" aria-expanded="${isCurrencyPolicyOpen ? 'true' : 'false'}" aria-controls="inbox-currency-info-panel" class="inline-flex items-center gap-1.5 text-xs font-bold text-on-surface-variant hover:text-secondary transition-colors py-2 min-h-[44px]">
                ${renderIcon('info', { className: 'text-base' })}
                <span>How ${COINS} &amp; Points work</span>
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
                  ${renderIcon('account_balance_wallet', { className: 'text-sm' })}
                  Verified Currency &amp; Parent Approval System
                </span>
                <span class="text-on-surface-variant font-medium">
                  <strong>${COINS} (🪙):</strong> Auto-issued immediately to kids for digital gear.<br/>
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
                ${renderIcon('check', { className: 'text-2xl text-on-primary' })}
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
                        ${renderIcon(isTaskPointApproval ? 'stars' : 'card_giftcard')}
                      </div>
                      <div class="flex flex-col flex-1">
                        <div class="flex items-center gap-2 flex-wrap">
                          <span class="text-[10px] font-black uppercase text-secondary">${escapeHtml(req.kidName)}</span>
                          <span class="text-[10px] text-on-surface-variant font-bold">• ${escapeHtml(req.date)}</span>
                          <span class="text-[9px] font-black px-2 py-0.2 rounded-md ${isTaskPointApproval ? 'bg-tertiary/20 text-tertiary' : 'bg-secondary/20 text-secondary'}">
                            ${isTaskPointApproval ? 'Chore Point Request' : 'Reward Redemption'}
                          </span>
                          ${req.hasPhotoProof || req.photoUrl ? `
                            <span class="text-[9px] font-black px-2 py-0.2 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                              ${renderIcon('photo_camera', { className: 'text-[11px]' })} Photo Proof
                            </span>
                          ` : ''}
                        </div>
                        <h3 class="font-headline text-base font-black text-inverse-surface mt-0.5">${escapeHtml(req.taskTitle || req.title || 'Chore Submission')}</h3>
                        
                        <div class="text-xs font-bold mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                          ${
                            isTaskPointApproval
                              ? `<span class="text-tertiary">⭐ Pending Approval: <strong>+${escapeHtml(pointsAmount)} Gold Points</strong></span> &nbsp;•&nbsp; <span class="text-amber-300 font-bold">+${escapeHtml(tokensAmount)} ${COINS} 🪙</span> &nbsp;•&nbsp; <span class="text-emerald-300 font-bold">+${escapeHtml(xpAmount)} XP</span> &nbsp;•&nbsp; <span class="text-sky-300 font-bold">+${escapeHtml(sparksAmount)} Sparks ⚡</span>`
                              : `<span class="text-error">🎁 Redemption Cost: <strong>-${escapeHtml(req.costPoints)} Gold Points ⭐</strong></span>`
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
                              ${renderIcon('zoom_in', { className: 'text-white text-base drop-shadow-sm' })}
                            </div>
                          </button>

                          <div class="flex flex-col gap-1">
                            <div class="flex items-center gap-2 flex-wrap">
                              ${
                                req.aiConfidence
                                  ? `<span class="inline-flex items-center gap-1 bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-black px-2.5 py-0.5 rounded-full shadow-xs">
                                      ${renderIcon('auto_awesome', { className: 'text-xs' })}
                                      ✨ AI Check: ${escapeHtml(req.aiConfidence)}% Confidence
                                    </span>`
                                  : `<span class="inline-flex items-center gap-1 bg-amber-500/20 text-amber-300 border border-amber-500/40 text-[10px] font-black px-2.5 py-0.5 rounded-full shadow-xs">
                                      ${renderIcon('visibility', { className: 'text-xs' })}
                                      👀 Manual Review Needed
                                    </span>`
                              }
                              <span class="text-[10px] text-amber-300 font-bold bg-amber-400/15 px-2 py-0.5 rounded-full border border-amber-400/30">
                                +5 Extra 🪙 Photo Bonus
                              </span>
                            </div>
                            <p class="text-xs text-on-surface-variant font-medium leading-tight mt-0.5">
                              <span class="font-bold text-inverse-surface">AI Assessment:</span> <em>"${escapeHtml(req.aiFeedback || 'Photo submitted for review.')}"</em>
                            </p>
                          </div>
                        </div>
                        `
                            : ''
                        }
                      </div>
                    </div>

                    <!-- Action Buttons -->
                    <div class="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      <button type="button" data-reject-id="${escapeHtml(req.id)}" class="admin-reject-btn flex-1 sm:flex-none bg-surface-container-high hover:bg-error/20 text-error font-headline text-xs font-black px-4 py-3 rounded-xl border border-error/30 chunky-btn-sm active:scale-95 min-h-[44px]">
                        ✕ Reject (0 Points)
                      </button>
                      
                      <button data-approve-id="${escapeHtml(req.id)}" class="admin-approve-btn flex-1 sm:flex-none ${isTaskPointApproval ? 'bg-tertiary text-on-tertiary border-tertiary-container' : 'bg-primary text-on-primary border-primary-container'} font-headline text-xs font-black px-5 py-3 rounded-xl chunky-btn shadow-xs hover:brightness-110 active:scale-95 min-h-[44px]">
                        ${isTaskPointApproval ? `✓ Approve (+${escapeHtml(pointsAmount)} Gold Points)` : `✓ Fulfill & Deduct (-${escapeHtml(req.costPoints)} ⭐)`}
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
          ${(() => {
            const { mod, html } = ensureTabModuleOrPlaceholder('tabletInternet', { label: 'Tablet Internet Controls', compact: true });
            return mod ? mod.renderTabletInternetCard() : html;
          })()}
          
          <!-- Header Banner -->
          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-sky-500/40 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3.5">
              <div class="w-12 h-12 rounded-2xl bg-sky-500/20 text-sky-400 border border-sky-500/30 flex items-center justify-center text-2xl shadow-sm shrink-0">
                ${renderIcon('schedule', { filled: true })}
              </div>
              <div>
                <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Screen Time & Privileges Bank</h2>
                <p class="text-xs text-on-surface-variant font-bold">Reward verified habits with screen privileges, daily caps, and one bedtime for every kid</p>
              </div>
            </div>

            <!-- Currency Exchange Rule Badge -->
            <div class="bg-sky-500/10 text-sky-300 border border-sky-500/30 px-3.5 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 self-stretch sm:self-auto justify-center">
              ${renderIcon('currency_exchange', { className: 'text-sm' })}
              <span>Rate guide: 1 Habit Point ⭐ = ${escapeHtml((selectedScreenTimeKidId === 'all' ? heroes[0] : heroes.find((h) => h.id === selectedScreenTimeKidId))?.screenTimeRate ?? 2)} min (grant minutes below)</span>
            </div>
          </div>

          <!-- Multi-Kid Selector Pills -->
          ${renderToggleGroup({
            id: 'screentime-kid-pill-bar',
            ariaLabel: 'Filter screen time by child',
            className: 'flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar',
            items: [
              {
                pressed: selectedScreenTimeKidId === 'all',
                dataAttrs: { 'data-screentime-kid': 'all' },
                className: `screentime-kid-pill shrink-0 px-4 py-2.5 rounded-2xl text-xs font-headline font-black transition-all ${
                  selectedScreenTimeKidId === 'all'
                    ? 'btn-accent-info chunky-btn-sm shadow-xs'
                    : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                }`,
                content: `👨‍👩‍👧‍👦 All Kids (${heroes.length})`
              },
              ...heroes.map((h) => ({
                pressed: selectedScreenTimeKidId === h.id,
                dataAttrs: { 'data-screentime-kid': h.id },
                className: `screentime-kid-pill shrink-0 px-4 py-2.5 rounded-2xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
                  selectedScreenTimeKidId === h.id
                    ? 'btn-accent-info chunky-btn-sm shadow-xs'
                    : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                }`,
                content: `${renderAccessibleImage({
                  src: h.avatar,
                  fallbackSrc: KID_AVATARS[0].url,
                  decorative: true,
                  className: 'w-5 h-5 rounded-full object-cover border border-white/40'
                })}<span>${escapeHtml(h.name)}</span>`
              }))
            ]
          })}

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
                      ${renderIcon(isPaused ? 'pause_circle' : 'check_circle', { className: 'text-xs' })}
                      ${isPaused ? 'Locked / Paused' : 'Bank Active'}
                    </span>
                  </div>

                  <!-- Big Screen Time Vitals -->
                  <div class="grid grid-cols-3 gap-2 bg-surface-container-lowest/80 p-3.5 rounded-2xl border border-surface-container-highest text-center">
                    <div class="flex flex-col">
                      <span class="text-[9px] text-on-surface-variant font-black uppercase">Banked Balance</span>
                      <span class="font-headline text-2xl font-black text-sky-400">${escapeHtml(bankedMins)}m</span>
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

                  <!-- Bedtime & Conversion Rate Details -->
                  <div class="flex items-center justify-between text-xs font-bold text-on-surface-variant bg-surface-container-high/50 px-3.5 py-2 rounded-xl border border-surface-container-highest">
                    <span class="flex items-center gap-1">
                      ${renderIcon('bedtime', { className: 'text-sm text-amber-400' })}
                      Bedtime: <strong class="text-inverse-surface">${bedtimeText(store.bedtime)}</strong>
                    </span>
                    <span class="flex items-center gap-1">
                      ${renderIcon('star', { className: 'text-sm text-tertiary' })}
                      Rate: <strong class="text-inverse-surface">1 pt = ${escapeHtml(rate)} min</strong>
                    </span>
                  </div>

                  <!-- Quick 1-Tap Parental Actions -->
                  <div class="grid grid-cols-3 gap-2 pt-1 border-t border-surface-container-highest">
                    <button data-screentime-bonus="${escapeHtml(h.id)}" class="admin-screentime-bonus-btn bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-headline text-xs font-black py-2 rounded-xl border border-emerald-500/40 active:scale-95 flex items-center justify-center gap-1 shadow-xs" title="Add 15 bonus minutes">
                      ${renderIcon('add_circle', { className: 'text-sm' })} +15m Bonus
                    </button>
                    <button data-screentime-deduct="${escapeHtml(h.id)}" class="admin-screentime-deduct-btn bg-error/15 hover:bg-error/25 text-error font-headline text-xs font-black py-2 rounded-xl border border-error/30 active:scale-95 flex items-center justify-center gap-1 shadow-xs" title="Deduct 15 minutes">
                      ${renderIcon('remove_circle', { className: 'text-sm' })} -15m
                    </button>
                    ${renderToggleButton({
                      pressed: Boolean(isPaused),
                      dataAttrs: { 'data-screentime-toggle': h.id },
                      title: isPaused ? 'Resume screen time' : 'Pause screen time',
                      ariaLabel: `${isPaused ? 'Resume' : 'Pause'} screen time for ${h.name}`,
                      className: `admin-screentime-toggle-btn ${
                        isPaused ? 'bg-sky-500/20 text-sky-300 border-sky-500/40' : 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                      } font-headline text-xs font-black py-2 rounded-xl border active:scale-95 flex items-center justify-center gap-1 shadow-xs`,
                      content: `${renderIcon(isPaused ? 'play_arrow' : 'lock', { className: 'text-sm' })} ${isPaused ? 'Resume' : 'Pause'}`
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
            const bedtime = store.bedtime;
            const pMsg = policyKid.screenTimeLockMessage || 'Rex says: Great job today! Time to play outside or get cozy for bedtime! 🦖🌙';
            const policyKey = (h) => JSON.stringify([h.screenTimeRate ?? 2, h.dailyMaxScreenTime ?? 60, h.screenTimeLockMessage || '']);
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
                ${renderIcon('tune', { className: 'text-secondary text-2xl' })}
                <h3 class="font-headline text-base font-black text-inverse-surface">Screen Time Governance Settings</h3>
              </div>
              <span class="text-xs font-bold text-on-surface-variant">Applies to: ${selectedScreenTimeKidId === 'all' ? 'All Kids' : escapeHtml(heroes.find(h => h.id === selectedScreenTimeKidId)?.name || 'Selected Kid')}</span>
            </div>
            ${kidsDiffer ? `<p class="text-[11px] font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-xl px-3 py-2">Kids have different settings. Showing ${escapeHtml(policyKid.name || 'the first kid')}'s. Saving applies these values to all kids.</p>` : ''}

            <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <!-- Conversion Rate -->
              <div class="flex flex-col gap-1.5">
                <label for="screentime-rate-select" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                  ${renderIcon('star', { className: 'text-sm text-tertiary' })}
                  Conversion Rate (Minutes per Point)
                </label>
                <select data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-rate-select" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary">
                  ${rateOptions.map((o) => `<option value="${o.v}" ${Number(pRate) === o.v ? 'selected' : ''}>${o.label}</option>`).join('')}
                </select>
              </div>

              <!-- Daily Maximum Cap -->
              <div class="flex flex-col gap-1.5">
                <label for="screentime-cap-select" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                  ${renderIcon('timer', { className: 'text-sm text-sky-400' })}
                  Daily Maximum Cap
                </label>
                <select data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-cap-select" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary">
                  ${capOptions.map((c) => `<option value="${c}" ${Number(pCap) === c ? 'selected' : ''}>${c === 0 ? 'No screen time (0 min)' : `${c} Minutes / Day${c === 60 ? ' (Recommended)' : ''}`}</option>`).join('')}
                </select>
              </div>
            </div>

            <!-- Co-Located Bedtime Schedule Card (household bedtime + Rex Bedtime Hour) -->
            <div id="bedtime-schedule-card" class="bg-surface-container-high rounded-2xl p-4 sm:p-5 border-2 border-amber-500/30 flex flex-col gap-4">
              <div class="flex items-center gap-2 border-b border-surface-container-highest pb-2.5">
                ${renderIcon('bedtime', { className: 'text-amber-400 text-xl' })}
                <div>
                  <h4 class="font-headline text-sm font-black text-inverse-surface">Bedtime Schedule</h4>
                  <p class="text-[11px] text-on-surface-variant font-medium">When the games sleep, and when Rex rests.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <!-- One bedtime for the household, kept on the server and shared with the Android app -->
                <div class="flex flex-col gap-1.5 bg-surface-container rounded-xl p-3.5 border border-surface-container-highest">
                  <span class="text-xs font-black text-inverse-surface flex items-center gap-1">
                    ${renderIcon('bedtime', { className: 'text-sm text-amber-400' })}
                    Bedtime for every kid
                  </span>
                  <div class="flex items-center gap-2">
                    <input type="time" required aria-label="Bedtime starts" data-keep-draft="household-bedtime" id="household-bedtime-start" value="${escapeHtml(bedtime.start)}" ${bedtime.enabled ? '' : 'disabled'} class="min-w-0 flex-1 bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-primary ${bedtime.enabled ? '' : 'opacity-50'}" />
                    <span class="text-xs font-bold text-on-surface-variant">to</span>
                    <input type="time" required aria-label="Bedtime ends" data-keep-draft="household-bedtime" id="household-bedtime-end" value="${escapeHtml(bedtime.end)}" ${bedtime.enabled ? '' : 'disabled'} class="min-w-0 flex-1 bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-primary ${bedtime.enabled ? '' : 'opacity-50'}" />
                  </div>
                  <label class="flex items-center gap-1.5 text-[11px] font-bold text-on-surface-variant cursor-pointer">
                    <input type="checkbox" data-keep-draft="household-bedtime" id="household-bedtime-off" ${bedtime.enabled ? '' : 'checked'} class="accent-amber-400" />
                    No bedtime
                  </label>
                  <span class="text-[10px] text-on-surface-variant">All games lock during bedtime. Kids' tablet internet turns off when it starts.</span>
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

            <!-- Gentle Rex bedtime message -->
            <div class="flex flex-col gap-1.5">
              <label for="screentime-lockout-msg" class="text-xs font-black text-inverse-surface flex items-center gap-1">
                ${renderIcon('chat_bubble', { className: 'text-sm text-primary' })}
                Rex's Bedtime & Pause Message (Shown to Child)
              </label>
              <input type="text" data-keep-draft="st-${escapeHtml(String(selectedScreenTimeKidId))}" id="screentime-lockout-msg" maxlength="160" value="${escapeHtml(pMsg)}" class="bg-surface-container-lowest border-2 border-surface-container-highest rounded-xl px-3.5 py-2.5 text-xs font-bold text-inverse-surface focus:border-primary" />
            </div>

            <div class="flex items-center justify-end gap-3 pt-2">
              <span id="screentime-save-feedback" class="text-[11px] font-bold text-primary hidden"></span>
              <button id="screentime-save-settings-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-6 py-2.5 rounded-xl chunky-btn-sm active:scale-95 shadow-xs flex items-center gap-1.5 hover:brightness-110">
                ${renderIcon('save', { className: 'text-sm' })}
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
          ${(() => {
            const { mod, html } = ensureTabModuleOrPlaceholder('weeklyReportCard', { label: 'Weekly Report Card', compact: true });
            return mod ? mod.renderWeeklyReportCard() : html;
          })()}
          
          <!-- Header Banner -->
          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/40 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-3.5">
              <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary border border-primary/30 flex items-center justify-center text-2xl shadow-sm shrink-0">
                ${renderIcon('psychology', { filled: true })}
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Weekly AI Developmental Summaries</h2>
                  <span class="bg-primary/20 text-primary text-[10px] font-black uppercase px-2 py-0.5 rounded-full border border-primary/40">Smart Summary</span>
                </div>
                <p class="text-xs text-on-surface-variant font-bold">Holistic 4-pillar evaluation: Independence, Cognitive Milestones, Emotional Wellness & Parenting Advice</p>
              </div>
            </div>

            <div class="flex items-center gap-2 w-full sm:w-auto">
              <button id="report-regenerate-btn" type="button" ${renderAsyncControlAttrs({ busy: isLoadingReport, focusKey: 'report-regenerate-btn' })} class="flex-1 sm:flex-none bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm border border-primary-container shadow-xs flex items-center justify-center gap-1.5 hover:brightness-110 active:scale-95 ${ASYNC_CONTROL_BUSY_CLASSES}">
                ${renderIcon('refresh', { className: `text-sm ${isLoadingReport ? 'animate-spin' : ''}` })}
                <span>${isLoadingReport ? 'Analyzing...' : 'Regenerate Analysis'}</span>
              </button>
              <button id="report-print-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 rounded-xl border border-surface-container-highest active:scale-95 flex items-center gap-1" title="Export or print report">
                ${renderIcon('print', { className: 'text-sm' })}
                <span>Print / Export</span>
              </button>
            </div>
          </div>

          ${
            reportRegenerationError
              ? renderAsyncErrorBanner({
                  id: 'report-regenerate-error',
                  title: 'Could not regenerate weekly report',
                  message: reportRegenerationError,
                  retryButtonId: 'report-regenerate-retry-btn',
                  retryLabel: isLoadingReport ? 'Analyzing...' : 'Retry Analysis',
                  retryDisabled: isLoadingReport,
                  retryFocusKey: 'report-regenerate-retry-btn',
                  retryFocusFallback: '#report-regenerate-btn'
                })
              : ''
          }

          <!-- Controls: Kid Selector & Week Selector -->
          <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
            <!-- Multi-Kid Pills -->
            ${renderToggleGroup({
              id: 'report-kid-pill-bar',
              ariaLabel: 'Filter weekly report by child',
              className: 'flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar w-full sm:w-auto',
              items: [
                {
                  pressed: selectedReportKidId === 'all',
                  dataAttrs: { 'data-report-kid': 'all' },
                  className: `report-kid-pill shrink-0 px-4 py-2 rounded-2xl text-xs font-headline font-black transition-all ${
                    selectedReportKidId === 'all'
                      ? 'bg-primary text-on-primary chunky-btn-sm shadow-xs'
                      : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                  }`,
                  content: '👨‍👩‍👧‍👦 All Kids'
                },
                ...heroes.map((h) => ({
                  pressed: selectedReportKidId === h.id,
                  dataAttrs: { 'data-report-kid': h.id },
                  className: `report-kid-pill shrink-0 px-4 py-2 rounded-2xl text-xs font-headline font-black transition-all flex items-center gap-2 ${
                    selectedReportKidId === h.id
                      ? 'bg-primary text-on-primary chunky-btn-sm shadow-xs'
                      : 'bg-surface-container hover:bg-surface-bright text-on-surface-variant border border-surface-container-highest'
                  }`,
                  content: `${renderAccessibleImage({
                    src: h.avatar,
                    fallbackSrc: KID_AVATARS[0].url,
                    decorative: true,
                    className: 'w-5 h-5 rounded-full object-cover border border-white/40'
                  })}<span>${escapeHtml(h.name)}</span>`
                }))
              ]
            })}

            <!-- Week Selector -->
            ${renderFormField({
              id: 'report-week-select',
              label: 'Timeframe:',
              labelClass: 'text-xs font-bold text-on-surface-variant',
              wrapperClass: 'flex items-center gap-2 self-end sm:self-auto',
              controlHtml: `<select id="report-week-select" class="bg-surface-container border border-surface-container-highest rounded-xl px-3 py-1.5 text-xs font-bold text-inverse-surface">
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

            const devReportRes = currentDevelopmentalReport
              ? null
              : ensureTabModuleOrPlaceholder('developmentalReport', { label: 'Weekly AI Reports' });
            if (!currentDevelopmentalReport && !devReportRes?.mod) {
              return devReportRes.html;
            }
            const report = currentDevelopmentalReport || devReportRes.mod.aiDevelopmentalReportService.buildLocalWeeklyReport({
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
            const rewardAlreadyAdded = isRewardInHeroShop(report.recommendedReward, realLifeRewards, reportHero?.id || null);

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
                    ${renderIcon(report.isEmpty ? 'hourglass_empty' : 'verified', { className: 'text-sm' })}
                    <span>${report.isEmpty ? 'No Activity Yet' : `${report.consistencyScore}% Consistency`}</span>
                  </span>
                </div>

                ${report.isEmpty ? `
                  <div id="report-empty-state" class="bg-surface-container-low border border-dashed border-surface-container-highest rounded-2xl p-4 flex items-start gap-3">
                    ${renderIcon('info', { className: 'text-on-surface-variant text-xl shrink-0' })}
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
                              ${renderIcon(pillar.icon, { className: 'text-lg' })}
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
                        ${renderIcon('camping', { className: 'text-secondary text-xl' })}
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
                      ${reportHero?.id ? `data-reward-hero-id="${escapeHtml(reportHero.id)}"` : ''}
                      ${rewardAlreadyAdded ? 'disabled' : ''}
                      class="px-4 py-2 rounded-xl font-headline text-xs font-black transition-all flex items-center gap-1.5 ${
                        rewardAlreadyAdded
                          ? 'bg-primary/20 text-primary border border-primary/40 cursor-default'
                          : 'bg-secondary text-on-secondary hover:brightness-110 active:scale-95 chunky-btn-sm'
                      }"
                    >
                      ${renderIcon(rewardAlreadyAdded ? 'check_circle' : 'add_shopping_cart', { className: 'text-base' })}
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
                          ${renderIcon('tune')}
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
                      <div class="flex flex-wrap gap-3" id="steering-interests-container">
                        ${draft.interests.length === 0
                          ? `<span class="text-[11px] text-on-surface-variant italic">No interests added yet (e.g. Dinosaurs, Space, Soccer)</span>`
                          : draft.interests.map((tag) => `
                            <span class="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 rounded-full bg-surface-container-low border border-surface-container-highest text-xs font-bold text-inverse-surface">
                              <span>${escapeHtml(tag)}</span>
                              <button type="button" class="steering-remove-interest-btn touch-target-min touch-target-expand text-on-surface-variant hover:text-error leading-none rounded-full cursor-pointer" data-interest="${escapeHtml(tag)}" aria-label="Remove ${escapeHtml(tag)}">×</button>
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
                          class="flex-1 bg-surface-container-low border border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface placeholder:text-on-surface-variant focus:border-primary"
                        />
                        <button
                          type="button"
                          id="steering-add-interest-btn"
                          ${draft.interests.length >= MAX_HERO_INTERESTS ? 'disabled' : ''}
                          class="px-3 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-xs font-black text-inverse-surface"
                        >Add</button>
                      </div>
                    </div>

                    <!-- 5. AI Story Look (Parent-gated character sheet & QA check) -->
                    ${renderParentStorySheet(reportHero)}

                    <!-- Save & Sync CTA -->
                    <div class="flex flex-col gap-1.5 pt-1">
                      <button
                        type="button"
                        id="steering-save-journey-btn"
                        data-hero-id="${escapeHtml(reportHero.id)}"
                        class="w-full py-2.5 px-4 rounded-xl bg-primary text-on-primary font-headline text-xs font-black hover:brightness-110 active:scale-95 transition-all chunky-btn-sm flex items-center justify-center gap-1.5"
                      >
                        ${renderIcon('sync', { className: 'text-base' })}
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

          <!-- Embedded AI "Chat with Your Data" Assistant Panel -->
          <div id="parent-data-chat-panel" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/40 card-shadow flex flex-col gap-4">
            <div class="flex items-center justify-between border-b border-surface-container-highest pb-3">
              <div class="flex items-center gap-3">
                <div class="w-10 h-10 rounded-2xl bg-primary/20 text-primary flex items-center justify-center text-xl shadow-inner">
                  ${renderIcon('psychology', { className: 'text-2xl', filled: true })}
                </div>
                <div>
                  <h3 class="font-headline text-base font-black text-inverse-surface flex items-center gap-2">
                    <span>"Chat with Your Data" Assistant</span>
                    <span class="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-primary/20 text-primary border border-primary/30">Household Data</span>
                  </h3>
                  <p class="text-xs text-on-surface-variant font-bold">Ask questions grounded in verified routine logs, streaks, and screen time balance for ${
                    selectedAnalyticsKidId === 'all' ? 'all children' : escapeHtml(heroes.find(h => h.id === selectedAnalyticsKidId)?.name || 'this child')
                  }</p>
                </div>
              </div>
              <span class="text-xs font-black text-on-surface-variant bg-surface-container-high px-3 py-1 rounded-xl hidden sm:inline-block">
                ${selectedAnalyticsKidId === 'all' ? 'Scope: Household' : `Scope: ${escapeHtml(heroes.find(h => h.id === selectedAnalyticsKidId)?.name || 'Kid')}`}
              </span>
            </div>

            <!-- Quick Suggested Query Chips -->
            <div class="flex items-center gap-2 overflow-x-auto pb-1 hide-scrollbar" id="analytics-chat-suggestions">
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>🔥 How are routine streaks going?</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>⚖️ Analyze screen time balance vs habits</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>⏳ Are there any pending approvals?</span>
              </button>
              <button type="button" class="analytics-query-chip shrink-0 px-3 py-1.5 min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-xs font-bold text-on-surface border border-surface-container-highest transition-all flex items-center gap-1.5 cursor-pointer">
                <span>👨‍👩‍👧‍👦 Sibling consistency summary</span>
              </button>
            </div>

            <!-- Scrollable Chat Messages Container -->
            <div id="analytics-chat-thread" ${logLiveRegionAttrs()} class="min-h-48 max-h-80 overflow-y-auto p-4 rounded-2xl bg-surface-container-lowest/80 border border-surface-container-highest flex flex-col gap-3">
              ${analyticsChatMessages.length === 0 ? `
                <div class="text-center py-6 flex flex-col items-center gap-2 text-on-surface-variant text-xs">
                  ${renderIcon('forum', { className: 'text-3xl text-primary/60' })}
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
                    ${(() => {
                      const assistantMod = getLoadedTabModule('dataAssistant');
                      if (assistantMod) return assistantMod.parseHabitDeepLinks(msg.text);
                      loadTabModule('dataAssistant', { notify: true }).catch((err) => {
                        ignoreExpectedError('Failure already recorded by loadTabModule', err);
                      });
                      return escapeHtml(msg.text);
                    })()}
                  </div>
                </div>
              `).join('')}

              <!-- Active Streaming Container (Direct DOM target, non-destructive) -->
              <div id="chat-streaming-bubble" aria-live="off" class="flex flex-col items-start ${isAssistantStreaming ? '' : 'hidden'}">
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
                class="flex-1 bg-surface-container-high border border-surface-container-highest focus:border-primary focus:ring-1 focus:ring-primary rounded-2xl px-4 py-3 text-xs sm:text-sm text-on-surface placeholder-muted-accessible font-semibold transition-all"
              />
              <button
                type="submit"
                id="analytics-chat-send-btn"
                aria-label="Ask AI"
                class="bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black px-4 sm:px-5 py-3 min-h-[44px] rounded-2xl chunky-btn shadow-md active:scale-95 flex items-center gap-1.5 shrink-0 transition-all cursor-pointer"
              >
                ${renderIcon('send', { className: 'text-base' })}
                <span class="hidden sm:inline">Ask AI</span>
              </button>
            </form>
          </div>

          <!-- AI Pediatric Habit Insights & Coaching Card -->
          ${
            isLoadingInsights
              ? `
            <div ${statusLiveRegionAttrs({ busy: true })} class="bg-surface-container rounded-3xl p-6 border-2 border-primary/40 card-shadow flex flex-col items-center justify-center gap-3 text-center py-10 animate-pulse">
              <div class="w-10 h-10 rounded-full border-4 border-primary border-t-transparent animate-spin"></div>
              <span class="font-headline text-sm font-black text-primary">Analyzing family habits and sibling consistency...</span>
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
                    <p class="text-[11px] text-on-surface-variant font-bold">Personalized habit coaching based on your family's recent progress</p>
                  </div>
                </div>
                <button id="admin-refresh-insights-btn" type="button" class="min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-primary border border-primary/30 font-headline text-xs font-black px-3.5 py-2 rounded-xl chunky-btn-sm active:scale-95 flex items-center gap-1.5 shadow-xs cursor-pointer">
                  ${renderIcon('refresh', { className: 'text-sm' })}
                  <span>Refresh Analysis</span>
                </button>
              </div>

              ${
                parentInsightsError
                  ? `
                <div id="admin-insights-refresh-error" class="rounded-2xl border border-rose-500/35 bg-rose-500/10 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3" role="alert">
                  <div class="flex items-start gap-3">
                    <div class="w-8 h-8 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0 mt-0.5">
                      ${renderIcon('warning', { className: 'text-base' })}
                    </div>
                    <div>
                      <h4 class="text-xs sm:text-sm font-black text-rose-200">Could not refresh AI insights</h4>
                      <p class="text-xs text-on-surface-variant font-semibold mt-0.5">${escapeHtml(parentInsightsError)}</p>
                    </div>
                  </div>
                  <button id="admin-retry-insights-refresh-btn" type="button" class="min-h-[44px] px-4 py-2 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black transition-all active:scale-95 shrink-0 self-start sm:self-center cursor-pointer">
                    Retry Analysis
                  </button>
                </div>
              `
                  : ''
              }

              <!-- Executive Summary -->
              <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-surface-container-highest">
                <span class="text-[10px] font-black uppercase text-secondary tracking-wider block mb-1">Family Momentum Summary</span>
                <p class="text-xs sm:text-sm font-bold text-inverse-surface leading-relaxed">${escapeHtml(activeParentInsights.executiveSummary || 'Your little heroes are making steady progress!')}</p>
              </div>

              <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <!-- Praise Highlights -->
                <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-emerald-500/30 flex flex-col gap-2">
                  <span class="text-[10px] font-black uppercase text-emerald-400 tracking-wider flex items-center gap-1">
                    ${renderIcon('emoji_events', { className: 'text-xs' })}
                    <span>Praise & Celebrate</span>
                  </span>
                  <ul class="flex flex-col gap-1.5 text-xs font-semibold text-inverse-surface">
                    ${(activeParentInsights.praiseHighlights || ['Consistent daily habit completion']).map(p => `<li class="flex items-start gap-1.5"><span class="text-emerald-400">✓</span><span>${escapeHtml(p)}</span></li>`).join('')}
                  </ul>
                </div>

                <!-- Parent Coaching Tips -->
                <div class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-sky-500/30 flex flex-col gap-2">
                  <span class="text-[10px] font-black uppercase text-sky-400 tracking-wider flex items-center gap-1">
                    ${renderIcon('lightbulb', { className: 'text-xs' })}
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
                  ? ((selectedInsightsFocusHeroId && heroes.find((h) => h.id === selectedInsightsFocusHeroId)) || state.selectedHero || heroes[0])
                  : (heroes.find((h) => h.id === selectedAnalyticsKidId) || state.selectedHero || heroes[0]);
                const savedHeroFocus = sanitizeFocusHabits(targetInsightsHero?.focusHabits);
                const activeHeroFocus = resolveEffectiveFocusHabits(targetInsightsHero, settings);
                const effectiveHeroFocus = savedHeroFocus.length > 0 ? savedHeroFocus : activeHeroFocus;
                const activeHabitCount = effectiveHeroFocus.length;
                const isAtHabitCap = Boolean(targetInsightsHero) && activeHabitCount >= MAX_HERO_FOCUS_HABITS;
                const showInlineChildPicker = selectedAnalyticsKidId === 'all' && heroes.length > 1;
                const inlineLimitNotice = isAtHabitCap
                  ? `${targetInsightsHero.name || 'This child'} already has ${MAX_HERO_FOCUS_HABITS} / ${MAX_HERO_FOCUS_HABITS} focus habits. Remove one in Family & Habits to free a slot.`
                  : (insightsFocusLimitNoticeHeroId && insightsFocusLimitNoticeHeroId === targetInsightsHero?.id ? insightsFocusLimitNoticeText : '');
                return `
                  <div id="insights-recommended-focus-habits-card" class="bg-surface-container-lowest/80 p-4 rounded-2xl border border-primary/30 flex flex-col gap-3">
                    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <span class="text-[10px] font-black uppercase text-primary tracking-wider flex items-center gap-1">
                        ${renderIcon('target', { className: 'text-xs' })}
                        <span>Recommended Focus Habits</span>
                      </span>
                      <div class="flex flex-wrap items-center gap-2">
                        ${showInlineChildPicker ? `
                          <div id="insights-focus-kid-pill-bar" class="flex items-center flex-wrap gap-1.5" role="group" aria-label="Select child for recommended focus habits">
                            ${heroes.map((h) => {
                              const isTarget = h.id === targetInsightsHero?.id;
                              return `
                                <button
                                  type="button"
                                  data-insights-focus-hero-id="${escapeHtml(h.id)}"
                                  aria-pressed="${isTarget ? 'true' : 'false'}"
                                  class="insights-focus-kid-pill min-h-[44px] px-3.5 py-2 rounded-full text-xs font-headline transition-all active:scale-95 cursor-pointer ${
                                    isTarget
                                      ? 'bg-primary text-on-primary font-black shadow-xs'
                                      : 'bg-surface-container-high hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-bold'
                                  }"
                                >
                                  ${escapeHtml(h.name || 'Hero')}
                                </button>
                              `;
                            }).join('')}
                          </div>
                        ` : (targetInsightsHero ? `<span class="text-[11px] font-bold text-on-surface-variant">Applies to ${escapeHtml(targetInsightsHero.name)}</span>` : '')}
                        ${targetInsightsHero ? `
                          <span id="insights-focus-habit-count" class="text-[11px] font-black px-2.5 py-1 rounded-full border ${
                            isAtHabitCap
                              ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                              : 'bg-surface-container border-surface-container-highest text-on-surface-variant'
                          }">
                            ${activeHabitCount} / ${MAX_HERO_FOCUS_HABITS} focus habits
                          </span>
                        ` : ''}
                      </div>
                    </div>
                    <div class="flex flex-wrap gap-2">
                      ${activeParentInsights.habitFocusAreas.map((area) => {
                        const slug = mapSuggestedHabitToSlug(String(area));
                        const isApplied = Boolean(slug && savedHeroFocus.includes(slug));
                        const fallbackApplied = Boolean(slug && savedHeroFocus.length === 0 && activeHeroFocus.includes(slug));
                        const isBlockedByCap = Boolean(isAtHabitCap && !isApplied && !fallbackApplied);
                        const isDisabled = !slug || !targetInsightsHero || isBlockedByCap;
                        return `
                          <button
                            type="button"
                            class="insights-apply-habit-btn px-3 py-1.5 min-h-[44px] rounded-full text-xs font-bold border transition-all flex items-center gap-1.5 ${
                              isApplied
                                ? 'bg-primary/20 border-primary text-primary'
                                : isBlockedByCap
                                  ? 'bg-surface-container-high border-surface-container-highest text-on-surface-variant opacity-60 cursor-not-allowed'
                                  : 'bg-surface-container border-tertiary/40 text-tertiary hover:bg-tertiary/10 cursor-pointer'
                            }"
                            data-habit-slug="${escapeHtml(slug || '')}"
                            data-hero-id="${escapeHtml(targetInsightsHero?.id || '')}"
                            ${isDisabled ? 'disabled aria-disabled="true"' : ''}
                          >
                            <span>${escapeHtml(String(area))}</span>
                            <span>${isApplied ? '✓ Applied' : (fallbackApplied ? '+ Pin to Child' : (isBlockedByCap ? 'Limit reached' : '+ Apply'))}</span>
                          </button>
                        `;
                      }).join('')}
                    </div>
                    ${inlineLimitNotice ? `
                      <div id="insights-focus-habit-limit-notice" class="rounded-xl border border-amber-400/40 bg-amber-500/10 px-3 py-2 flex items-start gap-2 text-xs font-semibold text-amber-200" role="status" aria-live="polite">
                        ${renderIcon('warning', { className: 'text-sm text-amber-300 shrink-0 mt-0.5' })}
                        <span>${escapeHtml(inlineLimitNotice)}</span>
                      </div>
                    ` : ''}
                  </div>
                `;
              })() : ''}

              <!-- Recommended Bonding Reward -->
              ${activeParentInsights.recommendedReward ? (() => {
                const insightsRewardHeroId = selectedAnalyticsKidId !== 'all' ? selectedAnalyticsKidId : null;
                const insightsRewardAdded = isRewardInHeroShop(activeParentInsights.recommendedReward, realLifeRewards, insightsRewardHeroId);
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
                      class="insights-add-reward-btn px-3.5 py-2 min-h-[44px] rounded-xl font-headline text-xs font-black flex items-center gap-1.5 transition-all ${
                        insightsRewardAdded
                          ? 'bg-primary/20 text-primary border border-primary/40 cursor-default'
                          : 'bg-secondary text-on-secondary hover:brightness-110 active:scale-95'
                      }"
                      data-reward-title="${escapeHtml(activeParentInsights.recommendedReward)}"
                      ${insightsRewardHeroId ? `data-reward-hero-id="${escapeHtml(insightsRewardHeroId)}"` : ''}
                      ${insightsRewardAdded ? 'disabled' : ''}
                    >
                      ${renderIcon(insightsRewardAdded ? 'check_circle' : 'add_shopping_cart', { className: 'text-sm' })}
                      <span>${insightsRewardAdded ? 'Added to Hero Shop' : 'Add to Hero Shop'}</span>
                    </button>
                  </div>
                `;
              })() : ''}
            </div>
          `
              : parentInsightsError
              ? `
            <div id="admin-insights-error-card" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-4 animate-fade-in">
              <div class="flex items-center gap-2.5">
                ${renderIcon('lightbulb', { className: 'text-secondary text-xl' })}
                <h3 class="font-headline text-base font-black text-inverse-surface">AI Pediatric Habit Insights</h3>
              </div>
              <div id="admin-insights-error-panel" class="rounded-2xl border border-rose-500/35 bg-rose-500/5 px-5 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4" role="alert">
                <div class="flex items-start gap-3.5">
                  <div class="w-9 h-9 rounded-full bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0 mt-0.5">
                    ${renderIcon('warning', { className: 'text-lg' })}
                  </div>
                  <div>
                    <h4 class="text-sm font-black text-rose-200">AI insights are temporarily unavailable</h4>
                    <p class="text-xs text-on-surface-variant font-semibold mt-1">${escapeHtml(parentInsightsError)}</p>
                  </div>
                </div>
                <button id="admin-retry-insights-btn" type="button" class="min-h-[44px] px-4 py-2.5 rounded-full bg-primary hover:brightness-110 text-on-primary font-headline text-xs font-black transition-all active:scale-95 shrink-0 self-start sm:self-center cursor-pointer">
                  Retry Analysis
                </button>
              </div>
            </div>
          `
              : `
            <div class="bg-linear-to-r from-primary/10 via-surface-container to-secondary/10 rounded-3xl p-6 border-2 border-primary/30 card-shadow flex flex-col sm:flex-row items-center justify-between gap-4">
              <div class="flex items-center gap-3.5">
                <div class="w-12 h-12 rounded-2xl bg-primary/20 text-primary flex items-center justify-center text-2xl shadow-inner">
                  ${renderIcon('psychology', { className: 'text-3xl' })}
                </div>
                <div>
                  <h3 class="font-headline text-base font-black text-inverse-surface">AI Pediatric Habit Insights</h3>
                  <p class="text-xs text-on-surface-variant font-bold">Generate real-time family momentum analysis, positive reinforcement coaching, and bonding ideas.</p>
                </div>
              </div>
              <button id="admin-generate-insights-btn" type="button" class="w-full sm:w-auto min-h-[44px] bg-primary text-on-primary font-headline text-xs font-black px-5 py-3 rounded-2xl chunky-btn shadow-md hover:brightness-110 active:scale-95 flex items-center justify-center gap-2 whitespace-nowrap">
                ${renderIcon('auto_awesome', { className: 'text-base' })}
                <span>Generate AI Insights</span>
              </button>
            </div>
          `
          }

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
                ${renderIcon('diversity_1', { className: 'text-primary' })}
                Children & Adventurer Profiles (${heroes.length})
              </h2>
              <p class="text-xs text-on-surface-variant font-bold">Manage each child's name, role, avatar, learning difficulty, and reward balances.</p>
            </div>

            <button id="admin-open-add-kid-btn" class="bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 min-h-[44px] rounded-xl chunky-btn border-primary-container flex items-center gap-1.5 active:scale-95 hover:brightness-110 shadow-sm">
              ${renderIcon('person_add', { className: 'text-base' })}
              Add New Kid
            </button>
          </div>

          <!-- Kids Grid -->
          <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
                      <span class="text-[10px] text-primary font-black mt-0.5">Level ${escapeHtml(h.level)} • ${escapeHtml(h.streak || 1)} Day Streak</span>
                    </div>
                  </div>

                  <!-- Middle: Coins & Points Stats -->
                  <div class="bg-surface-container-high rounded-2xl p-3 flex items-center justify-between border border-surface-container-highest text-xs font-black">
                    <div class="flex items-center gap-1.5 text-secondary">
                      ${renderIcon('monetization_on', { className: 'text-base', filled: true })}
                      <span>${escapeHtml((Number(h.coins) || 0).toLocaleString())} ${COINS}</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-tertiary">
                      ${renderIcon('star', { className: 'text-base' })}
                      <span>${escapeHtml(h.points || 0)} Points</span>
                    </div>
                  </div>

                  <!-- Per-Child Learning Difficulty, Auto-Adaptive Mode & Easy Font -->
                  ${(() => {
                    const { mod, html } = ensureTabModuleOrPlaceholder('settings', {
                      label: 'Learning Controls',
                      compact: true,
                      catalogs: ['adaptiveMastery']
                    });
                    return mod ? mod.renderKidLearningControls(h) : html;
                  })()}

                  <!-- Bottom: Actions -->
                  <div class="pt-2 border-t border-surface-container-highest flex items-center justify-between gap-2">
                    ${isActiveHero ? `
                      <span class="text-primary text-xs font-black flex items-center gap-1">
                        ${renderIcon('check_circle', { className: 'text-sm' })} Currently Playing
                      </span>
                    ` : `
                      <button data-switch-hero-id="${escapeHtml(h.id)}" class="admin-switch-hero-btn bg-surface-container-highest hover:bg-surface-bright text-inverse-surface font-headline text-[11px] font-black px-3 py-1.5 rounded-xl chunky-btn-sm active:scale-95">
                        Set Active
                      </button>
                    `}

                    <div class="flex items-center gap-1">
                      <button data-kid-id="${escapeHtml(h.id)}" class="admin-edit-kid-btn bg-surface-container-high hover:bg-surface-bright text-secondary font-headline text-xs font-black px-3 py-1.5 rounded-xl border border-surface-container-highest flex items-center gap-1 active:scale-95" title="Edit Kid Profile">
                        ${renderIcon('edit', { className: 'text-sm' })}
                        Edit
                      </button>
                      ${renderIconButton({ icon: 'delete', label: `Delete kid profile: ${h.name || 'Hero'}`, className: 'admin-delete-kid-btn bg-surface-container-high hover:bg-error/20 text-error font-headline text-xs font-black px-2.5 py-1.5 rounded-xl border border-surface-container-highest flex items-center gap-1 active:scale-95', title: 'Delete Kid Profile', attrs: { 'data-kid-id': h.id }, iconClass: 'text-sm' })}
                    </div>
                  </div>

                </div>
              `;
            }).join('')}
          </div>

          <!-- Consolidated Household & Devices Hub -->
          ${(() => {
            if (typeof walletService.ensureMembers === 'function') {
              walletService.ensureMembers();
            }
            const serverMembers = typeof walletService.getMembers === 'function' ? walletService.getMembers() : [];
            const activeDeviceCount = serverMembers.length
              || Object.values(state.devices || {}).filter(d => d && !d.revoked).length
              || 1;
            const activeSyncCode = usableHouseholdCode(state.household.syncCode);
            const quotaPaused = isQuotaExhaustedGlobal();
            const rawSyncHealth = store.getSyncHealth ? store.getSyncHealth() : { mode: 'local' };
            const syncBadge = formatSyncHealthBadge(
              quotaPaused && rawSyncHealth.mode !== 'error' ? { ...rawSyncHealth, mode: 'paused' } : rawSyncHealth,
              state.household?.lastSync || ''
            ) || { tone: 'ok', label: state.household?.lastSync || 'Active', diagnostic: '' };
            const myDeviceId = firestoreSync.getDeviceId
              ? firestoreSync.getDeviceId()
              : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : 'this_device');
            const myUid = String(state.household?.parentUser?.uid || '').trim();

            const rosterDevices = serverMembers.length > 0
              ? serverMembers.map((m) => {
                  const memberUid = String(m.uid || '').trim();
                  const memberDeviceId = String(m.deviceId || '').trim();
                  const isThisDevice = Boolean((myUid && memberUid === myUid) || (myDeviceId && memberDeviceId && memberDeviceId === myDeviceId));
                  const clientDev = memberDeviceId ? state.devices?.[memberDeviceId] : null;
                  const friendlyFallback = isThisDevice ? getDeviceFriendlyName() : 'Hero Device';
                  const devName = clientDev?.name || m.deviceLabel || friendlyFallback;
                  const devIcon = clientDev?.icon || getDeviceIcon(devName);
                  const roleLabel = m.role === 'parent' ? 'Parent Admin' : 'Family Device';
                  const lastSeenStr = describeLastSeen(m.lastSeenAt || clientDev?.lastSeen);
                  return {
                    uid: memberUid,
                    deviceId: memberDeviceId,
                    name: devName,
                    icon: devIcon,
                    roleLabel,
                    lastSeenStr,
                    isThisDevice
                  };
                }).sort((a, b) => Number(b.isThisDevice) - Number(a.isThisDevice))
              : (() => {
                  const clientSelf = myDeviceId ? state.devices?.[myDeviceId] : null;
                  const selfName = clientSelf?.name || getDeviceFriendlyName();
                  return [{
                    uid: myUid || 'this_device',
                    deviceId: myDeviceId || 'this_device',
                    name: selfName,
                    icon: clientSelf?.icon || getDeviceIcon(selfName),
                    roleLabel: 'Parent Admin',
                    lastSeenStr: describeLastSeen(clientSelf?.lastSeen),
                    isThisDevice: true
                  }];
                })();

            return `
          <div id="admin-household-devices-hub" class="bg-surface-container/80 rounded-3xl border-2 border-surface-container-highest overflow-hidden">
            <div class="px-4 sm:px-5 py-3 flex items-center justify-between gap-2">
              <button id="admin-household-devices-toggle" type="button" aria-expanded="${isHouseholdDevicesExpanded ? 'true' : 'false'}" aria-controls="admin-household-devices-panel" class="flex-1 min-w-0 min-h-[44px] flex items-center justify-between gap-3 text-left hover:bg-surface-bright/40 rounded-2xl px-1.5 py-1 transition-colors">
                <div class="flex items-center gap-3 min-w-0">
                  <div class="w-9 h-9 rounded-xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center shrink-0">
                    ${renderIcon('home', { className: 'text-lg', filled: true })}
                  </div>
                  <div class="min-w-0">
                    <h3 class="font-headline text-sm sm:text-base font-black text-inverse-surface truncate">Household &amp; Devices</h3>
                    <p class="text-[11px] text-on-surface-variant font-bold truncate">${escapeHtml(state.household.name)} • Code ${escapeHtml(activeSyncCode || state.household.syncCode || 'Not linked')} • ${(state.household.parents || []).length} Admin(s) • ${activeDeviceCount} Device(s)</p>
                  </div>
                </div>
                ${renderIcon('expand_more', { className: `text-xl text-on-surface-variant transition-transform duration-200 shrink-0 ${isHouseholdDevicesExpanded ? 'rotate-180' : ''}` })}
              </button>
              <button id="admin-link-household-btn" type="button" class="shrink-0 min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-3 py-2 rounded-xl border border-surface-container-highest flex items-center gap-1.5 active:scale-95 transition-colors">
                ${renderIcon('devices', { className: 'text-sm' })}
                <span>Device Link</span>
              </button>
            </div>

            ${(() => {
              const linkService = store.persistentLinkService || persistentLink;
              const linkSyncState = typeof linkService?.getLinkSyncState === 'function'
                ? linkService.getLinkSyncState()
                : null;
              const status = isRetryingAdminCloudLink ? 'pending' : linkSyncState?.status;
              if (status !== 'pending' && status !== 'failed') return '';
              const isFailed = status === 'failed';
              return `
                <div class="px-4 pb-3">
                  <div
                    id="admin-cloud-link-status"
                    role="${isFailed ? 'alert' : 'status'}"
                    data-cloud-link-status="${escapeHtml(status)}"
                    class="rounded-2xl border px-4 py-3 text-xs font-bold flex flex-wrap items-center justify-between gap-2.5 ${
                      isFailed
                        ? 'border-rose-500/45 bg-rose-500/15 text-rose-200'
                        : 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                    }"
                  >
                    <div class="flex items-start gap-2 min-w-0 flex-1">
                      ${isFailed
                        ? renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })
                        : renderIcon('sync', { className: 'text-base text-amber-300 shrink-0 mt-0.5 animate-spin' })
                      }
                      <span class="leading-snug">
                        ${isFailed
                          ? escapeHtml(linkSyncState?.error || 'Cloud account linking could not complete. Your household is saved on this device.')
                          : 'Household saved on this device. Cloud linking is continuing in the background.'
                        }
                      </span>
                    </div>
                    <button
                      id="admin-retry-cloud-link-btn"
                      type="button"
                      ${isRetryingAdminCloudLink ? 'disabled' : ''}
                      class="inline-flex items-center justify-center min-h-[44px] min-w-[44px] shrink-0 px-3 py-1.5 rounded-xl border border-current/40 hover:bg-white/10 active:scale-95 font-headline text-xs font-black transition-all cursor-pointer ${isRetryingAdminCloudLink ? 'opacity-60 pointer-events-none' : ''}"
                    >
                      ${isRetryingAdminCloudLink ? 'Retrying...' : 'Retry Link'}
                    </button>
                  </div>
                </div>
              `;
            })()}

            ${
              isHouseholdDevicesExpanded
                ? `
            <div id="admin-household-devices-panel" class="px-4 sm:px-6 pb-6 pt-3 flex flex-col gap-5 border-t border-surface-container-highest/60">
              <!-- 1. Top Household Sync Bar -->
              <div class="bg-surface-container rounded-2xl p-5 border border-surface-container-highest flex flex-col gap-4">
                <div class="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                  <div class="flex items-start sm:items-center gap-3.5 min-w-0">
                    <div class="w-12 h-12 rounded-2xl bg-secondary/15 border border-secondary/30 text-secondary flex items-center justify-center text-2xl shrink-0">
                      ${renderIcon('home', { filled: true })}
                    </div>
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">${escapeHtml(state.household.name)}</h2>
                        ${(() => {
                          if (!syncBadge) return '';
                          const tone = syncBadge.tone === 'error'
                            ? 'bg-error/20 text-error font-black border-error/30'
                            : syncBadge.tone === 'paused'
                              ? 'bg-tertiary/20 text-tertiary font-black border-tertiary/30'
                              : 'bg-primary/15 text-primary font-bold border-primary/25';
                          return `<span id="admin-sync-health-badge" class="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full border ${tone}">${escapeHtml(syncBadge.label)}</span>`;
                        })()}
                      </div>
                      <p class="text-xs text-on-surface-variant font-bold mt-1.5 flex flex-wrap items-center gap-2">
                        <span>Sync Code:</span>
                        <span id="admin-household-sync-code" class="font-mono text-sm font-black text-inverse-surface bg-surface-container-lowest px-2.5 py-0.5 rounded-lg border border-surface-container-highest tracking-wider">${escapeHtml(activeSyncCode || 'Not linked yet')}</span>
                        <span class="text-on-surface-variant/60">·</span>
                        <span>${activeDeviceCount} Active ${activeDeviceCount === 1 ? 'Device' : 'Devices'}</span>
                      </p>
                    </div>
                  </div>

                  <div class="flex flex-wrap items-center gap-2">
                    <button id="admin-copy-sync-code-btn" type="button" class="touch-target-min min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-headline text-xs font-black px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all">
                      ${renderIcon('content_copy', { className: 'text-sm text-primary' })}
                      <span data-copy-label="true">Copy Code</span>
                    </button>
                    <button id="admin-sync-now-btn" type="button" ${renderAsyncControlAttrs({ busy: syncNowStatus === 'verifying', focusKey: 'admin-sync-now-btn' })} class="min-h-[44px] ${syncNowStatus === 'error' ? 'bg-error/20 hover:bg-error/30 text-error border border-error/40' : 'bg-primary text-on-primary hover:brightness-110'} font-headline text-xs font-black px-4 py-2.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all shadow-xs ${ASYNC_CONTROL_BUSY_CLASSES}" title="Perform a real-time data pull to verify device data is synced across all family devices">
                      ${syncNowStatus === 'verifying'
                        ? `${renderIcon('sync', { className: 'text-sm animate-spin' })}<span>Verifying...</span>`
                        : syncNowStatus === 'verified'
                          ? `${renderIcon('check_circle', { className: 'text-sm' })}<span>Verified In Sync!</span>`
                          : syncNowStatus === 'error'
                            ? `${renderIcon('error', { className: 'text-sm text-error' })}<span>Sync Error</span>`
                            : `${renderIcon('sync', { className: 'text-sm' })}<span>Sync Now</span>`}
                    </button>
                    <button id="admin-household-switch-toggle" type="button" aria-expanded="${isHouseholdSwitchDisclosureOpen ? 'true' : 'false'}" aria-controls="admin-household-switch-panel" class="min-h-[44px] text-secondary hover:bg-secondary/10 font-headline text-xs font-black px-3.5 py-2.5 rounded-xl flex items-center gap-1 transition-colors">
                      <span>Switch or Create Household</span>
                      ${renderIcon('expand_more', { className: `text-base transition-transform duration-200 ${isHouseholdSwitchDisclosureOpen ? 'rotate-180' : ''}` })}
                    </button>
                    <div class="inline-flex flex-wrap items-center gap-1.5">
                      <button id="admin-remove-test-data-btn" type="button" class="bg-surface-container-high hover:bg-error/20 hover:text-error text-on-surface-variant font-headline text-xs font-black px-3.5 py-2.5 min-h-[44px] rounded-xl border border-surface-container-highest flex items-center gap-1.5 active:scale-95 transition-colors" title="Remove all default test kids and start with fresh family">
                        ${renderIcon('mop', { className: 'text-sm' })}
                        <span>Remove Test Kids</span>
                      </button>
                    </div>
                    <div class="inline-flex items-center gap-1.5">
                      <button id="admin-signout-household-btn" type="button" class="min-h-[44px] bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-xs font-black px-3.5 py-2.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all" title="Disconnect device from household and return to sign-in">
                        ${renderIcon('logout', { className: 'text-sm' })}
                        <span>Sign Out / Switch Family</span>
                      </button>
                    </div>
                  </div>
                </div>

                ${quotaPaused ? `
                  <div class="bg-amber-500/15 border border-amber-500/40 rounded-xl p-3 text-xs text-amber-200 flex items-start gap-2">
                    ${renderIcon('warning', { className: 'text-base text-amber-300 shrink-0 mt-0.5' })}
                    <span><strong>Saved on Device:</strong> Cloud sync is paused for today. All hero progress, coins, chores, and pets are safely preserved on this device.</span>
                  </div>
                ` : ''}

                <!-- Switch or Create Household Disclosure Panel -->
                ${renderSupportDetailsDisclosure({
                  id: 'admin-sync-support-details',
                  details: syncBadge?.diagnostic || '',
                  className: 'w-full pt-2 border-t border-surface-container-highest/60'
                })}

                <div id="admin-household-switch-panel" class="${isHouseholdSwitchDisclosureOpen ? '' : 'hidden'} bg-surface-container-low border border-surface-container-highest rounded-2xl p-4 flex flex-col gap-3">
                  <div class="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
                    <div class="flex flex-col gap-2 flex-1 min-w-0">
                      <div>
                        <p class="font-headline text-xs font-black text-inverse-surface">Join Another Household</p>
                        <p class="text-[11px] text-on-surface-variant font-bold">Enter a family sync code to switch this device to another household.</p>
                      </div>
                      <div class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                        <input id="admin-join-household-input" data-keep-draft="join-household-${joinHouseholdDraftVersion}" type="text" aria-label="Household Sync Code" value="${escapeHtml(joinHouseholdCodeDraft)}" placeholder="Enter sync code (e.g. HERO-4821)" class="flex-1 min-h-[44px] bg-surface-container-lowest border border-surface-container-highest rounded-xl px-3.5 py-2 text-xs font-mono font-bold uppercase tracking-wider text-inverse-surface focus:border-secondary" />
                        ${PARENT_INVITES_ENABLED ? `
                          <input id="admin-join-invite-input" data-keep-draft="join-household-${joinHouseholdDraftVersion}" type="text" aria-label="Parent Invite Code" value="${escapeHtml(joinHouseholdInviteDraft)}" placeholder="Invite code (optional)" class="sm:w-44 min-h-[44px] bg-surface-container-lowest border border-surface-container-highest rounded-xl px-3.5 py-2 text-xs font-mono font-bold text-inverse-surface focus:border-secondary" />
                        ` : ''}
                        <div class="inline-flex items-center gap-1.5">
                          <button id="admin-join-household-btn" type="button" ${isJoiningHouseholdHub ? 'disabled' : ''} class="min-h-[44px] bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl active:scale-95 transition-all whitespace-nowrap ${isJoiningHouseholdHub ? 'opacity-60 pointer-events-none' : ''}">
                            ${isJoiningHouseholdHub ? 'Joining...' : 'Join Another Household'}
                          </button>
                        </div>
                      </div>
                      ${hubJoinFeedback.error ? `<p id="admin-join-household-error" ${alertLiveRegionAttrs()} class="text-xs font-bold text-error">${escapeHtml(hubJoinFeedback.error)}</p>` : ''}
                      ${hubJoinFeedback.status ? `<p id="admin-join-household-status" ${statusLiveRegionAttrs()} class="text-xs font-bold text-primary">${escapeHtml(hubJoinFeedback.status)}</p>` : ''}
                    </div>
                    <div class="shrink-0 pt-2 lg:pt-0 lg:pl-3 lg:border-l border-surface-container-highest flex items-center">
                      <button id="admin-create-household-btn" type="button" class="w-full sm:w-auto min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-secondary/40 flex items-center justify-center gap-1.5 active:scale-95 transition-colors">
                        ${renderIcon('add_home', { className: 'text-sm' })}
                        <span>Create New Household</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              ${
                syncNowError
                  ? renderAsyncErrorBanner({
                      id: 'admin-sync-now-error',
                      title: 'Cloud sync could not be verified',
                      message: syncNowError,
                      retryButtonId: 'admin-sync-now-retry-btn',
                      retryLabel: syncNowStatus === 'verifying' ? 'Verifying...' : 'Retry Sync',
                      retryDisabled: syncNowStatus === 'verifying',
                      retryFocusKey: 'admin-sync-now-retry-btn',
                      retryFocusFallback: '#admin-sync-now-btn'
                    })
                  : syncNowStatus === 'verified' && syncNowSuccessMessage
                    ? `<div id="admin-sync-now-status" class="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs font-bold text-emerald-200 flex items-center gap-2.5">
                        ${renderIcon('check_circle', { className: 'text-base text-emerald-300 shrink-0' })}
                        <span>${escapeHtml(syncNowSuccessMessage)}</span>
                      </div>`
                    : ''
              }

              ${PARENT_INVITES_ENABLED ? `<!-- 2. Inline Pair New Device (15m Invite) Panel -->
              <div id="admin-pair-device-panel" class="bg-surface-container-low border border-surface-container-highest rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div class="flex flex-col sm:flex-row sm:items-center gap-4 min-w-0">
                  <div class="flex items-center gap-3 min-w-0">
                    <div class="w-11 h-11 rounded-xl bg-secondary/15 border border-secondary/30 text-secondary flex items-center justify-center shrink-0">
                      ${renderIcon('key', { className: 'text-xl', filled: true })}
                    </div>
                    <div class="min-w-0">
                      <h3 class="font-headline text-sm sm:text-base font-black text-inverse-surface">Pair New Device (15m Invite)</h3>
                      ${hubInviteState.token && hubInviteState.expiresAtMs
                        ? `<p id="admin-invite-expiry-text" class="text-xs text-on-surface-variant font-bold mt-0.5">Single-use invite expires at ${escapeHtml(new Date(hubInviteState.expiresAtMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }))}</p>`
                        : `<p class="text-xs text-on-surface-variant font-bold mt-0.5">Generate a single-use 15-minute invite code to pair a new family phone or tablet.</p>`}
                    </div>
                  </div>

                  ${hubInviteState.token ? `
                    <div class="flex items-center gap-2.5 bg-surface-container-lowest border border-primary/40 rounded-xl px-3.5 py-2 shrink-0">
                      <code id="admin-active-invite-code" class="font-mono text-sm font-black text-primary tracking-wider select-all">${escapeHtml(hubInviteState.token)}</code>
                      <button id="admin-copy-invite-btn" type="button" class="touch-target-min min-h-[44px] bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black px-3 py-1.5 rounded-lg inline-flex items-center gap-1 active:scale-95 transition-colors">
                        ${renderIcon('content_copy', { className: 'text-sm text-primary' })}
                        <span data-copy-label="true">Copy Code</span>
                      </button>
                    </div>
                  ` : ''}
                </div>

                <div class="flex flex-wrap items-center gap-2 shrink-0">
                  <button id="admin-generate-invite-btn" type="button" ${isGeneratingHubInvite ? 'disabled' : ''} class="touch-target-min min-h-[44px] bg-secondary hover:brightness-110 text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl inline-flex items-center gap-1.5 active:scale-95 transition-all whitespace-nowrap ${isGeneratingHubInvite ? 'opacity-60 pointer-events-none' : ''}">
                    ${renderIcon('key', { className: 'text-sm' })}
                    <span>${isGeneratingHubInvite ? 'Generating...' : 'Generate Invite'}</span>
                  </button>
                  <div class="inline-flex items-center gap-1.5">
                    <button id="admin-revoke-invites-btn" type="button" ${isRevokingHubInvites ? 'disabled' : ''} class="touch-target-min min-h-[44px] bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-xs font-black px-3.5 py-2.5 rounded-xl inline-flex items-center gap-1.5 active:scale-95 transition-all whitespace-nowrap ${isRevokingHubInvites ? 'opacity-60 pointer-events-none' : ''}" title="Invalidate all active invite codes">
                      ${renderIcon('delete', { className: 'text-sm' })}
                      <span>${isRevokingHubInvites ? 'Revoking...' : 'Revoke Invites'}</span>
                    </button>
                  </div>
                </div>
              </div>
              ${hubInviteState.error
                ? `<p id="admin-invite-error" ${alertLiveRegionAttrs()} class="text-xs font-bold text-error px-1">${escapeHtml(hubInviteState.error)}</p>`
                : hubInviteState.status
                  ? `<p id="admin-invite-status" ${statusLiveRegionAttrs()} class="text-xs font-bold text-primary px-1">${escapeHtml(hubInviteState.status)}</p>`
                  : ''}` : ''}

              <!-- Parent Administrators & Access Control Card -->
              <div class="bg-surface-container rounded-2xl p-5 border border-surface-container-highest flex flex-col gap-4">
                <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-surface-container-highest pb-3">
                  <div class="flex items-center gap-3">
                    <div class="w-10 h-10 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-xl shadow-xs shrink-0">
                      ${renderIcon('shield_person', { filled: true })}
                    </div>
                    <div>
                      <div class="flex items-center gap-2">
                        <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Parent Administrators (${(state.household.parents || []).length})</h3>
                        <span class="bg-secondary/20 text-secondary text-[10px] font-black uppercase px-2 py-0.5 rounded-md border border-secondary/30">Admins</span>
                      </div>
                      <p class="text-xs text-on-surface-variant font-bold">Authorized adult users who can approve quests, adjust ⭐ balances, and edit safety settings.</p>
                    </div>
                  </div>

                  <button id="admin-add-parent-btn" class="min-h-[44px] bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm border-secondary-container flex items-center gap-1.5 active:scale-95 hover:brightness-110 shadow-xs">
                    ${renderIcon('person_add', { className: 'text-sm' })}
                    Add Parent User
                  </button>
                </div>

                ${lastAuthorizedParent ? `
                  <div id="coparent-authorized-banner" class="${lastAuthorizedParent.autoDiscoveryEnabled === false ? 'bg-secondary/10 border border-secondary/40' : 'bg-emerald-500/10 border border-emerald-500/30'} rounded-xl px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div class="flex items-center gap-2.5 text-xs ${lastAuthorizedParent.autoDiscoveryEnabled === false ? 'text-secondary-fixed' : 'text-emerald-200'} font-medium">
                      ${lastAuthorizedParent.autoDiscoveryEnabled === false
                        ? renderIcon('warning', { className: 'text-secondary text-lg shrink-0' })
                        : renderIcon('check_circle', { className: 'text-emerald-400 text-lg shrink-0', filled: true })}
                      ${lastAuthorizedParent.autoDiscoveryEnabled === false
                        ? `<span>Co-parent saved locally: share your Household Sync Code with <strong class="font-bold text-white">${escapeHtml(lastAuthorizedParent.email)}</strong> so they can connect manually.</span>`
                        : `<span>Co-parent authorized: <strong class="font-bold text-white">${escapeHtml(lastAuthorizedParent.email)}</strong> can sign in with Google or sign up with Email &amp; Password (after verifying their email) to join automatically.</span>`}
                    </div>
                    <button id="coparent-banner-copy-code-btn" type="button" data-sync-code="${escapeHtml(state.household.syncCode || lastAuthorizedParent.syncCode || '')}" class="shrink-0 bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-inverse-surface rounded-full px-3.5 py-1.5 text-[11px] font-mono font-bold transition-colors active:scale-95">
                      Copy Code: ${escapeHtml(state.household.syncCode || lastAuthorizedParent.syncCode || '')}
                    </button>
                  </div>
                ` : ''}

                <!-- Parents List Grid -->
                <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
                  ${(state.household.parents || []).map((p) => {
                    const isCurrent = (state.household.parentUser?.email && p.email && state.household.parentUser.email.toLowerCase() === p.email.toLowerCase()) || (state.household.parentUser?.uid && p.uid && state.household.parentUser.uid === p.uid);
                    const isOwner = p.role === 'owner';
                    const active = isParentActive(p, state.household);
                    const canRemove = (state.household.parents || []).length > 1;
                    const displayName = escapeHtml(p.displayName || 'Parent Admin');
                    const emailText = escapeHtml(p.email || 'Admin');
                    const initial = escapeHtml((p.displayName || p.email || 'P')[0].toUpperCase());
                    return `
                      <div class="bg-surface-container-high rounded-2xl p-4 border-2 border-surface-container-highest flex items-center justify-between gap-3 shadow-inner" data-parent-email="${emailText}">
                        <div class="flex items-center gap-3 min-w-0">
                          <div class="w-10 h-10 rounded-full ${isOwner ? 'bg-amber-400/20 border border-amber-400/50 text-amber-300' : 'bg-sky-400/20 border border-sky-400/50 text-sky-300'} flex items-center justify-center font-black text-sm shrink-0 shadow-xs">
                            ${initial}
                          </div>
                          <div class="flex flex-col min-w-0">
                            <div class="flex items-center gap-2 flex-wrap">
                              <span class="font-headline text-sm font-black text-inverse-surface truncate">${displayName}${isCurrent ? ' (You)' : ''}</span>
                              ${active
                                ? `<span class="bg-emerald-500/15 border border-emerald-400/40 text-emerald-300 text-[10px] font-bold px-2 py-0.5 rounded-full">Active</span>`
                                : `<span class="bg-amber-500/15 border border-amber-400/40 text-amber-300 text-[10px] font-bold px-2 py-0.5 rounded-full">Pending Sign-In</span>`
                              }
                            </div>
                            <span class="text-xs text-on-surface-variant truncate">${emailText}</span>
                            <span class="text-[11px] font-bold text-slate-300 mt-0.5">${isOwner ? 'Household Owner' : 'Co-Parent Admin'}</span>
                          </div>
                        </div>

                        ${canRemove ? `
                          <div class="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                            ${renderIconButton({ icon: 'delete', label: `Remove ${p.displayName || 'Parent Admin'}'s access`, className: 'remove-parent-btn inline-flex items-center justify-center min-h-[44px] min-w-[44px] text-on-surface-variant hover:text-error p-2 rounded-xl active:scale-95 transition-colors shrink-0', title: 'Remove parent administrator access', attrs: { 'data-remove-parent': p.uid || p.email || '', 'data-remove-parent-uid': p.uid || '', 'data-remove-parent-email': p.email || 'Admin' }, iconClass: 'text-base' })}
                          </div>
                        ` : ''}
                      </div>
                    `;
                  }).join('')}
                </div>
              </div>

              <!-- 3. Connected Household Devices (Server-Backed Roster) -->
              <div id="admin-connected-devices-section" class="flex flex-col gap-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <h3 class="font-headline text-base sm:text-lg font-black text-inverse-surface">
                    Connected Household Devices (${rosterDevices.length})
                  </h3>
                  <span class="text-xs text-on-surface-variant font-bold">Verified household sessions</span>
                </div>

                <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                  ${rosterDevices.map((dev) => `
                    <article class="${dev.isThisDevice ? 'bg-surface-container-high border-primary/50' : 'bg-surface-container-low border-surface-container-highest'} border rounded-2xl p-5 flex flex-col justify-between gap-4" data-device-card-uid="${escapeHtml(dev.uid)}">
                      <div class="flex flex-col gap-3">
                        <div class="flex items-start justify-between gap-2">
                          <div class="w-11 h-11 rounded-xl ${dev.isThisDevice ? 'bg-primary/15 border border-primary/30 text-primary' : 'bg-surface-container-high border border-surface-container-highest text-inverse-surface'} flex items-center justify-center text-xl shrink-0">
                            ${renderIcon(dev.icon)}
                          </div>
                          ${dev.isThisDevice ? `
                            <span class="px-2.5 py-1 rounded-full bg-primary/15 text-primary text-[11px] font-black border border-primary/30">
                              This Device
                            </span>
                          ` : ''}
                        </div>
                        <div class="min-w-0">
                          <h4 class="font-headline text-base font-black text-inverse-surface truncate">${escapeHtml(dev.name)}</h4>
                          <p class="text-xs text-on-surface-variant font-bold mt-0.5">${escapeHtml(dev.roleLabel)}</p>
                        </div>
                        <div class="pt-3 border-t border-surface-container-highest/70 flex items-center justify-between gap-2 text-[11px]">
                          <span class="text-on-surface-variant font-bold truncate">${escapeHtml(dev.lastSeenStr)}</span>
                          <span class="inline-flex items-center gap-1.5 font-bold text-primary shrink-0">
                            <span class="w-1.5 h-1.5 rounded-full bg-primary"></span>
                            Active Session
                          </span>
                        </div>
                        ${!dev.isThisDevice ? `
                          <div data-revoke-error-for="${escapeHtml(dev.uid)}" role="alert" class="text-xs font-bold text-error hidden"></div>
                        ` : ''}
                      </div>

                      <div class="flex flex-col gap-1.5">
                        ${dev.isThisDevice ? `
                          <button
                            type="button"
                            class="signout-this-device-btn touch-target-min w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-surface-container hover:bg-surface-bright text-inverse-surface border border-surface-container-highest font-headline text-xs font-black active:scale-95 transition-all"
                          >
                            Log Out This Device
                          </button>
                        ` : `
                          <button
                            type="button"
                            data-revoke-member-uid="${escapeHtml(dev.uid)}"
                            data-revoke-member-device="${escapeHtml(dev.deviceId)}"
                            data-device-name="${escapeHtml(dev.name)}"
                            class="revoke-ledger-member-btn touch-target-min w-full min-h-[44px] py-2.5 px-4 rounded-xl bg-error/15 hover:bg-error/25 text-error border border-error/30 font-headline text-xs font-black active:scale-95 transition-all"
                          >
                            <span>Revoke</span>
                          </button>
                        `}
                      </div>
                    </article>
                  `).join('')}
                </div>
                ${renderSupportDetailsDisclosure({
                  id: 'connected-devices-support-details',
                  items: rosterDevices.map((dev) => ({ label: dev.name, value: formatDeviceReference(dev.uid) })),
                  className: 'pt-2 border-t border-surface-container-highest/60'
                })}
              </div>
            </div>
            `
                : ''
            }
          </div>
            `;
          })()}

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
                ${renderIcon('add_task', { className: 'text-primary' })}
                Task & Routines Manager
              </h2>
              <p class="text-xs text-on-surface-variant">Create and assign new chores, routines, and daily habits for your kids.</p>
            </div>
          </div>

          <!-- Create New Task Form Card -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-primary-container card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-base font-black text-primary flex items-center gap-2">
              ${renderIcon('playlist_add')}
              Add New Task or Habit
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              ${renderFormField({
                id: 'new-task-title',
                label: 'Task / Routine Title',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                wrapperClass: 'sm:col-span-2',
                controlHtml: `<input id="new-task-title" type="text" placeholder="e.g. Put Away Laundry & Clothes" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-primary aria-[invalid=true]:border-error focus:aria-[invalid=true]:border-error" /><p id="new-task-title-error" class="hidden mt-1.5 text-xs font-bold text-error" role="status" aria-live="polite"></p>`
              })}

              ${renderFormField({
                id: 'new-task-zone',
                label: 'Zone Assignment',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-task-zone" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-primary">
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
                  controlHtml: `<input id="new-task-time" type="text" placeholder="e.g. Afternoon 4:00 PM" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-primary" />`
                })}
                <label class="mt-2 flex items-center gap-2 text-[11px] font-bold text-on-surface-variant cursor-pointer">
                  <input id="new-task-school-days" type="checkbox" class="accent-primary" />
                  🏫 School days only (rests on weekends, holidays and vacations)
                </label>
              </div>

              ${renderFormField({
                id: 'new-task-tokens',
                label: `${COINS} (🪙 Auto-Issued)`,
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-task-tokens" type="number" value="25" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-secondary focus:border-secondary" />`
              })}

              ${renderFormField({
                id: 'new-task-points',
                label: 'Points (⭐ Parent-Approved)',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-task-points" type="number" value="10" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-tertiary focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-task-desc',
                label: 'Description & Guidance',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                wrapperClass: 'sm:col-span-2 lg:col-span-2',
                controlHtml: `<input id="new-task-desc" type="text" placeholder="e.g. Fold shirts and put socks into drawer neatly." class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-primary" />`
              })}

              ${renderFormField({
                id: 'new-task-icon',
                label: 'Icon Style',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-task-icon" class="w-full bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-primary">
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

            ${(() => {
              const validHeroIds = heroes.map((h) => h.id).filter(Boolean);
              const validHeroIdSet = new Set(validHeroIds);
              const activeFormHeroIds = newTaskHeroIds.filter((id) => validHeroIdSet.has(id));
              const formAllKids = activeFormHeroIds.length === 0 || (validHeroIds.length > 0 && activeFormHeroIds.length >= validHeroIds.length);
              const activeChipClass = 'bg-primary text-on-primary border border-primary shadow-xs';
              const inactiveChipClass = 'bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40';
              return `
              <div class="pt-4 border-t border-surface-container-highest/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="flex flex-wrap items-center gap-2.5">
                  <span class="text-[11px] uppercase font-black text-on-surface-variant tracking-wide">Assign to Kids:</span>
                  <div id="new-task-hero-chips" role="group" aria-label="Assign new task to kids" class="flex flex-wrap items-center gap-2">
                    <button type="button" data-new-task-hero-id="all" aria-pressed="${formAllKids ? 'true' : 'false'}" class="new-task-hero-chip min-h-[40px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${formAllKids ? activeChipClass : inactiveChipClass}">
                      ${formAllKids ? renderIcon('check', { className: 'text-base' }) : ''}
                      <span>All Kids</span>
                    </button>
                    ${heroes.map((h) => {
                      const isSelected = !formAllKids && activeFormHeroIds.includes(h.id);
                      const label = formatTaskHeroLabel(h);
                      return `
                      <button type="button" data-new-task-hero-id="${escapeHtml(h.id)}" aria-pressed="${isSelected ? 'true' : 'false'}" class="new-task-hero-chip min-h-[40px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isSelected ? activeChipClass : inactiveChipClass}">
                        ${isSelected ? renderIcon('check', { className: 'text-base' }) : ''}
                        <span>${escapeHtml(label)}</span>
                      </button>`;
                    }).join('')}
                  </div>
                </div>

                <button id="admin-create-task-btn" type="button" class="bg-primary text-on-primary font-headline text-xs font-black py-3.5 min-h-[44px] rounded-xl chunky-btn border-primary-container px-8 shrink-0 active:scale-95 hover:brightness-110">
                  + Add Task to Kid Dashboard
                </button>
              </div>`;
            })()}
          </div>

          <!-- Existing Active Tasks & Chores -->
          ${(() => {
            const validHeroIds = heroes.map((h) => h.id).filter(Boolean);
            const validHeroIdSet = new Set(validHeroIds);
            const heroById = new Map(heroes.map((h) => [h.id, h]));
            const effectiveFilterHeroId = activeTaskFilterHeroId !== 'all' && validHeroIdSet.has(activeTaskFilterHeroId)
              ? activeTaskFilterHeroId
              : 'all';
            const allActiveTasks = [...habitIslands, ...taskForest];
            const visibleActiveTasks = effectiveFilterHeroId === 'all'
              ? allActiveTasks
              : allActiveTasks.filter((t) => !Array.isArray(t.heroIds) || t.heroIds.length === 0 || t.heroIds.includes(effectiveFilterHeroId));
            const activePillClass = 'bg-primary text-on-primary shadow-xs';
            const inactivePillClass = 'text-on-surface-variant hover:text-inverse-surface hover:bg-surface-container-high';
            const activeCardChipClass = 'bg-primary text-on-primary border border-primary';
            const inactiveCardChipClass = 'bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40';
            const countLabel = effectiveFilterHeroId === 'all'
              ? `${allActiveTasks.length}`
              : `${visibleActiveTasks.length} of ${allActiveTasks.length}`;

            return `
          <div class="flex flex-col gap-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 class="font-headline text-sm font-black text-inverse-surface">Currently Active Tasks (${countLabel})</h3>

              <div id="admin-task-filter-bar" role="group" aria-label="Filter active tasks by child" class="inline-flex flex-wrap items-center gap-1.5 bg-surface-container-low p-1 rounded-full border border-surface-container-highest self-start sm:self-auto">
                <button type="button" data-task-filter-hero="all" aria-pressed="${effectiveFilterHeroId === 'all' ? 'true' : 'false'}" class="admin-task-filter-pill min-h-[40px] px-4 py-1.5 rounded-full text-xs font-headline font-black transition-colors cursor-pointer ${effectiveFilterHeroId === 'all' ? activePillClass : inactivePillClass}">
                  All Kids
                </button>
                ${heroes.map((h) => {
                  const isActiveFilter = effectiveFilterHeroId === h.id;
                  return `
                  <button type="button" data-task-filter-hero="${escapeHtml(h.id)}" aria-pressed="${isActiveFilter ? 'true' : 'false'}" class="admin-task-filter-pill min-h-[40px] px-4 py-1.5 rounded-full text-xs font-headline font-black transition-colors cursor-pointer ${isActiveFilter ? activePillClass : inactivePillClass}">
                    ${escapeHtml(formatTaskHeroLabel(h))}
                  </button>`;
                }).join('')}
              </div>
            </div>
            
            <div id="admin-active-tasks-grid" class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${visibleActiveTasks
                .map((t) => {
                  const isCalendarTask = isCalendarSyncedTask(t);
                  const assignedIds = Array.isArray(t.heroIds) ? t.heroIds.filter((id) => validHeroIdSet.has(id)) : [];
                  const isAllKids = assignedIds.length === 0 || (validHeroIds.length > 0 && assignedIds.length >= validHeroIds.length);
                  const calendarHeroLabel = assignedIds.length > 0
                    ? assignedIds.map((id) => formatTaskHeroLabel(heroById.get(id))).join(', ')
                    : 'All Kids';

                  return `
                  <div class="admin-task-card bg-surface-container rounded-2xl p-4 border border-surface-container-highest flex flex-col justify-between gap-3 card-shadow" data-task-card-id="${escapeHtml(t.id)}">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="flex items-start gap-3.5 min-w-[180px] flex-1">
                        <div class="flex items-center justify-center w-12 h-12 rounded-xl bg-slate-800 text-emerald-400 border border-slate-700/50 shadow-inner shrink-0">
                          ${renderIcon(t.icon || 'star', { className: 'text-2xl select-none', filled: true })}
                        </div>
                        <div class="flex flex-col min-w-0">
                          <span class="text-xs font-black text-inverse-surface">${escapeHtml(t.title)}</span>
                          <span class="text-[10px] text-on-surface-variant font-bold">${escapeHtml(t.zone || 'Task Forest')} • ${escapeHtml(t.timeWindow || 'All Day')}</span>
                          ${isCalendarTask ? '' : `<button type="button" data-school-days-task-id="${escapeHtml(t.id)}" data-school-days-zone="${escapeHtml(t.zone || 'Task Forest')}" data-school-days-on="${t.schoolDaysOnly ? '1' : '0'}" class="admin-school-days-btn touch-target-min mt-1.5 self-start text-[10px] font-black px-2.5 py-1 rounded-lg border gap-1 ${t.schoolDaysOnly ? 'bg-primary/20 border-primary text-primary' : 'border-surface-container-highest text-on-surface-variant'}" title="Rest this chore on weekends and no-school days">🏫 ${t.schoolDaysOnly ? 'School days only' : 'Every day'}</button>`}
                        </div>
                      </div>

                      <div class="flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-full">
                        ${renderIconButton({ icon: 'delete', label: `Delete task: ${t.title || t.id}`, className: 'admin-delete-task-btn text-on-surface-variant hover:text-error p-2 rounded-xl border border-transparent hover:border-error/30 transition-colors shrink-0', attrs: { 'data-delete-task-id': t.id, 'data-delete-task-zone': t.zone || 'Task Forest' }, iconClass: 'text-lg' })}
                      </div>
                    </div>

                    <div class="pt-3 border-t border-surface-container-highest/60 flex flex-wrap items-center justify-between gap-2.5">
                      ${isCalendarTask
                        ? `<span class="admin-calendar-hero-badge inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-full bg-tertiary/15 border border-tertiary/30 text-tertiary text-[11px] font-headline font-black" title="Assigned automatically by Calendar Sync">
                            ${renderIcon('calendar_month', { className: 'text-sm' })}
                            <span>Calendar Sync: ${escapeHtml(calendarHeroLabel)}</span>
                          </span>`
                        : `<div role="group" aria-label="Assign ${escapeHtml(t.title)} to kids" class="flex flex-wrap items-center gap-1.5">
                            <button type="button" data-task-assign-id="${escapeHtml(t.id)}" data-task-assign-zone="${escapeHtml(t.zone || 'Task Forest')}" data-task-hero-id="all" aria-pressed="${isAllKids ? 'true' : 'false'}" class="admin-task-hero-chip min-h-[36px] px-3 py-1.5 rounded-full text-[11px] font-headline font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${isAllKids ? activeCardChipClass : inactiveCardChipClass}">
                              ${isAllKids ? renderIcon('check', { className: 'text-sm' }) : ''}
                              <span>All Kids</span>
                            </button>
                            ${heroes.map((h) => {
                              const isAssigned = !isAllKids && assignedIds.includes(h.id);
                              return `
                              <button type="button" data-task-assign-id="${escapeHtml(t.id)}" data-task-assign-zone="${escapeHtml(t.zone || 'Task Forest')}" data-task-hero-id="${escapeHtml(h.id)}" aria-pressed="${isAssigned ? 'true' : 'false'}" class="admin-task-hero-chip min-h-[36px] px-3 py-1.5 rounded-full text-[11px] font-headline font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${isAssigned ? activeCardChipClass : inactiveCardChipClass}">
                                ${isAssigned ? renderIcon('check', { className: 'text-sm' }) : ''}
                                <span>${escapeHtml(formatTaskHeroLabel(h))}</span>
                              </button>`;
                            }).join('')}
                          </div>`}

                      <div class="flex flex-col items-end gap-1">
                        ${(() => {
                          const rateFeedbackId = getTaskRateFeedbackId(t.id);
                          const isRateSaving = rewardRateSaving.has(t.id);
                          const hasRateError = rewardRateErrors.has(t.id);
                          const invalidAttrs = hasRateError ? ` aria-invalid="true" aria-describedby="${escapeHtml(rateFeedbackId)}"` : '';
                          const invalidBorderClass = hasRateError ? ' border-error' : '';
                          const tokensAsyncAttrs = renderAsyncControlAttrs({
                            busy: isRateSaving,
                            isInput: true,
                            focusKey: `task-rate-${t.id}-coins`
                          });
                          const pointsAsyncAttrs = renderAsyncControlAttrs({
                            busy: isRateSaving,
                            isInput: true,
                            focusKey: `task-rate-${t.id}-points`
                          });
                          return `
                        <div class="flex items-center gap-2 text-[11px] font-black flex-wrap">
                          <label class="flex items-center gap-1 bg-surface-container-high px-2 py-1 rounded-lg border border-surface-container-highest" title="Habit Coin Reward (Auto-awarded)">
                            <span class="text-secondary text-xs" aria-hidden="true">🪙</span>
                            <span class="text-[10px] text-on-surface-variant font-bold"><span class="sr-only">${escapeHtml(t.title)} </span>${COINS}:</span>
                            <input type="number" min="0" max="500" value="${escapeHtml(t.id === 'toothbrush_adventure_battle' && state.parentSettings?.toothbrushBattleTokens !== undefined ? state.parentSettings.toothbrushBattleTokens : (t.coins || 0))}" data-task-id="${escapeHtml(t.id)}" data-task-zone="${escapeHtml(t.zone || 'Task Forest')}" ${tokensAsyncAttrs}${invalidAttrs} class="task-tokens-input w-12 bg-transparent text-secondary font-black text-[11px] text-center border-b border-secondary/40 focus:border-secondary ${ASYNC_CONTROL_BUSY_CLASSES}${invalidBorderClass}" />
                          </label>
                          <label class="flex items-center gap-1 bg-surface-container-high px-2 py-1 rounded-lg border border-surface-container-highest" title="Points (Requires Parent Approval)">
                            <span class="text-tertiary text-xs" aria-hidden="true">⭐</span>
                            <span class="text-[10px] text-on-surface-variant font-bold"><span class="sr-only">${escapeHtml(t.title)} </span>Points:</span>
                            <input type="number" min="0" max="500" value="${escapeHtml(t.id === 'toothbrush_adventure_battle' && state.parentSettings?.toothbrushBattlePoints !== undefined ? state.parentSettings.toothbrushBattlePoints : (t.points || 0))}" data-task-id="${escapeHtml(t.id)}" data-task-zone="${escapeHtml(t.zone || 'Task Forest')}" ${pointsAsyncAttrs}${invalidAttrs} class="task-points-input w-12 bg-transparent text-tertiary font-black text-[11px] text-center border-b border-tertiary/40 focus:border-tertiary ${ASYNC_CONTROL_BUSY_CLASSES}${invalidBorderClass}" />
                          </label>
                        </div>
                        ${
                          isRateSaving
                            ? `<p id="${escapeHtml(rateFeedbackId)}" class="task-rate-feedback text-[11px] font-bold text-on-surface-variant" data-task-rate-feedback="${escapeHtml(t.id)}">Saving reward rate…</p>`
                            : hasRateError
                              ? `<p id="${escapeHtml(rateFeedbackId)}" class="task-rate-feedback text-[11px] font-bold text-rose-300" data-task-rate-feedback="${escapeHtml(t.id)}">${escapeHtml(rewardRateErrors.get(t.id))}</p>`
                              : `<p id="${escapeHtml(rateFeedbackId)}" class="task-rate-feedback hidden text-[11px] font-bold" data-task-rate-feedback="${escapeHtml(t.id)}"></p>`
                        }`;
                        })()}
                      </div>
                    </div>
                  </div>
                `;
                })
                .join('')}
            </div>
          </div>`;
          })()}

          <!-- Dental Routine Settings (Toothbrush Battle, Auto-Timers & Floss/Mouthwash Reminders) -->
          ${(() => {
            const { mod, html } = ensureTabModuleOrPlaceholder('settings', { label: 'Dental Routines', compact: true });
            return mod ? mod.renderDentalRoutinesSection({ heroes, settings }) : html;
          })()}
        </section>
      `
          : ''
      }

      <!-- DOMAIN 3a: Real-Life Rewards Sub-Tab (Reward Studio Launch Card + Add Privilege Form + Unified Live Rewards List with Inline Auto-Save) -->
      ${
        activeAdminTab === 'rewards'
          ? `
        <section id="admin-reallife-rewards-section" class="flex flex-col gap-6 animate-fade-in">
          <!-- Prominent Open 3D Studio Launch Card -->
          <div id="rewards-studio-launch-card" class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-secondary-container/70 card-shadow flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div class="flex items-center gap-4">
              <div class="w-12 h-12 rounded-2xl bg-secondary/20 text-secondary border border-secondary/40 flex items-center justify-center text-2xl shrink-0">
                ${renderIcon('auto_awesome', { filled: true })}
              </div>
              <div>
                <h2 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Reward Studio &amp; AI Crafting</h2>
                <p class="text-xs text-on-surface-variant font-medium">Craft custom gear, weapons, HQ furniture, pet eggs, snacks, quest bosses, and map stashes in a dedicated creative workspace.</p>
              </div>
            </div>
            <button id="admin-open-studio-card-btn" type="button" class="bg-secondary text-on-secondary font-headline text-xs font-black px-5 py-3 rounded-xl chunky-btn-sm active:scale-95 shadow-sm flex items-center gap-2 shrink-0 hover:brightness-110 min-h-[44px]">
              ${renderIcon('auto_awesome', { className: 'text-base' })}
              <span>Open Reward Studio</span>
            </button>
          </div>

          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
                ${renderIcon('card_giftcard', { className: 'text-tertiary' })}
                Real-Life Reward Privileges
              </h2>
              <p class="text-xs text-on-surface-variant">Create tangible real-world privileges and adjust Gold Points (⭐) costs inline. Price changes save automatically.</p>
            </div>
            <div class="inline-flex items-center gap-1.5 text-primary text-xs font-bold bg-primary/10 px-3 py-1.5 rounded-full self-start sm:self-auto">
              ${renderIcon('check_circle', { filled: true, className: 'text-base' })}
              <span>Auto-save enabled</span>
            </div>
          </div>

          <!-- Create Custom Real-Life Reward Card -->
          <div class="bg-surface-container rounded-3xl p-6 border-2 border-tertiary-container card-shadow flex flex-col gap-4">
            <h3 class="font-headline text-base font-black text-tertiary flex items-center gap-2">
              ${renderIcon('add_circle')}
              Add New Real-Life Privilege to Shop
            </h3>

            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              ${renderFormField({
                id: 'new-reward-title',
                label: 'Reward Title',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-reward-title" type="text" placeholder="e.g. 1 Hour Trampoline Park" class="w-full min-h-[44px] bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-tertiary aria-[invalid=true]:border-error focus:aria-[invalid=true]:border-error" /><p id="new-reward-title-error" class="hidden mt-1.5 text-xs font-bold text-error" role="status" aria-live="polite"></p>`
              })}

              ${renderFormField({
                id: 'new-reward-cost',
                label: 'Gold Points Cost (⭐)',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<input id="new-reward-cost" type="number" min="1" placeholder="60" value="60" class="w-full min-h-[44px] bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-tertiary focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-reward-category',
                label: 'Category',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-reward-category" class="w-full min-h-[44px] bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-tertiary">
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
                controlHtml: `<input id="new-reward-desc" type="text" placeholder="e.g. Visit the local trampoline park on Saturday afternoon." class="w-full min-h-[44px] bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-tertiary" />`
              })}

              ${renderFormField({
                id: 'new-reward-icon',
                label: '3D Graphic Motif',
                labelClass: 'text-[10px] uppercase font-black text-on-surface-variant',
                controlHtml: `<select id="new-reward-icon" class="w-full min-h-[44px] bg-surface-container-high border border-surface-container-highest rounded-xl p-3 text-xs font-bold text-inverse-surface focus:border-tertiary">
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

            ${(() => {
              const validHeroIds = heroes.map((h) => h.id).filter(Boolean);
              const validHeroIdSet = new Set(validHeroIds);
              const activeFormHeroIds = newRewardHeroIds.filter((id) => validHeroIdSet.has(id));
              const formAllKids = activeFormHeroIds.length === 0 || (validHeroIds.length > 0 && activeFormHeroIds.length >= validHeroIds.length);
              const activeChipClass = 'bg-primary text-on-primary border border-primary shadow-xs';
              const inactiveChipClass = 'bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40';
              return `
              <div class="pt-4 border-t border-surface-container-highest/60 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div class="flex flex-wrap items-center gap-2.5">
                  <span class="text-[11px] uppercase font-black text-on-surface-variant tracking-wide">Available For:</span>
                  <div id="new-reward-hero-chips" role="group" aria-label="Available for kids" class="flex flex-wrap items-center gap-2">
                    <button type="button" data-new-reward-hero-id="all" aria-pressed="${formAllKids ? 'true' : 'false'}" class="new-reward-hero-chip min-h-[44px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${formAllKids ? activeChipClass : inactiveChipClass}">
                      ${formAllKids ? renderIcon('check', { className: 'text-base' }) : ''}
                      <span>All Kids</span>
                    </button>
                    ${heroes.map((h) => {
                      const isSelected = !formAllKids && activeFormHeroIds.includes(h.id);
                      const label = formatTaskHeroLabel(h);
                      return `
                      <button type="button" data-new-reward-hero-id="${escapeHtml(h.id)}" aria-pressed="${isSelected ? 'true' : 'false'}" class="new-reward-hero-chip min-h-[44px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer ${isSelected ? activeChipClass : inactiveChipClass}">
                        ${isSelected ? renderIcon('check', { className: 'text-base' }) : ''}
                        <span>${escapeHtml(label)}</span>
                      </button>`;
                    }).join('')}
                  </div>
                </div>

                <button id="admin-create-reward-btn" type="button" class="bg-tertiary text-on-tertiary font-headline text-xs font-black py-3.5 min-h-[44px] rounded-xl chunky-btn border-tertiary-container px-8 shrink-0 active:scale-95 hover:brightness-110">
                  + Publish to Hero Shop
                </button>
              </div>`;
            })()}
          </div>

          <!-- Unified Live Real-Life Rewards List (with inline Gold Points auto-save & delete confirmation) -->
          ${(() => {
            const validHeroIds = heroes.map((h) => h.id).filter(Boolean);
            const validHeroIdSet = new Set(validHeroIds);
            const effectiveFilterHeroId = activeRewardFilterHeroId !== 'all' && validHeroIdSet.has(activeRewardFilterHeroId)
              ? activeRewardFilterHeroId
              : 'all';
            const visibleRealLifeRewards = effectiveFilterHeroId === 'all'
              ? realLifeRewards
              : realLifeRewards.filter((r) => isRealLifeRewardForHero(r, effectiveFilterHeroId));
            const activePillClass = 'bg-primary text-on-primary shadow-xs';
            const inactivePillClass = 'text-on-surface-variant hover:text-inverse-surface hover:bg-surface-container-high';
            const activeCardChipClass = 'bg-primary text-on-primary border border-primary';
            const inactiveCardChipClass = 'bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40';
            const countLabel = effectiveFilterHeroId === 'all'
              ? `${realLifeRewards.length}`
              : `${visibleRealLifeRewards.length} of ${realLifeRewards.length}`;

            return `
          <div class="flex flex-col gap-3">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <h3 class="font-headline text-sm font-black text-inverse-surface">Live Real-Life Rewards in Shop (${countLabel})</h3>

              <div id="admin-reward-filter-bar" role="group" aria-label="Filter live rewards by child" class="inline-flex flex-wrap items-center gap-1.5 bg-surface-container-low p-1 rounded-full border border-surface-container-highest self-start sm:self-auto">
                <button type="button" data-reward-filter-hero="all" aria-pressed="${effectiveFilterHeroId === 'all' ? 'true' : 'false'}" class="admin-reward-filter-pill min-h-[44px] px-4 py-1.5 rounded-full text-xs font-headline font-black transition-colors cursor-pointer ${effectiveFilterHeroId === 'all' ? activePillClass : inactivePillClass}">
                  All Kids
                </button>
                ${heroes.map((h) => {
                  const isActiveFilter = effectiveFilterHeroId === h.id;
                  return `
                  <button type="button" data-reward-filter-hero="${escapeHtml(h.id)}" aria-pressed="${isActiveFilter ? 'true' : 'false'}" class="admin-reward-filter-pill min-h-[44px] px-4 py-1.5 rounded-full text-xs font-headline font-black transition-colors cursor-pointer ${isActiveFilter ? activePillClass : inactivePillClass}">
                    ${escapeHtml(formatTaskHeroLabel(h))}
                  </button>`;
                }).join('')}
              </div>
            </div>

            ${
              visibleRealLifeRewards.length === 0
                ? `
            <div class="bg-surface-container/60 rounded-2xl p-6 border border-surface-container-highest text-center">
              <p class="text-xs font-bold text-on-surface-variant">No real-life rewards match this filter yet.</p>
            </div>
            `
                : `
            <div id="admin-live-rewards-grid" class="grid grid-cols-1 md:grid-cols-2 gap-4">
              ${visibleRealLifeRewards
                .map((r) => {
                  const assignedIds = Array.isArray(r.heroIds) ? r.heroIds.filter((id) => validHeroIdSet.has(id)) : [];
                  const isAllKids = assignedIds.length === 0 || (validHeroIds.length > 0 && assignedIds.length >= validHeroIds.length);
                  const status = pricingCardStatus.get(getPricingFeedbackKey('reallife', r.id));
                  const feedbackId = getPricingFeedbackId('reallife', r.id);
                  const hasError = status?.state === 'error';

                  return `
                  <article class="admin-reward-card bg-surface-container rounded-2xl p-4 border border-surface-container-highest flex flex-col justify-between gap-3.5 card-shadow" data-reward-card-id="${escapeHtml(r.id)}">
                    <div class="flex flex-wrap items-start justify-between gap-3">
                      <div class="flex items-start gap-3.5 min-w-0 flex-1">
                        <div class="w-12 h-12 rounded-xl bg-surface-container-high text-tertiary flex items-center justify-center text-2xl overflow-hidden p-1 border border-surface-container-highest shrink-0">
                          ${r.image ? renderAccessibleImage({ src: r.image, decorative: true, className: 'w-full h-full object-contain' }) : renderIcon(r.icon)}
                        </div>
                        <div class="flex flex-col min-w-0">
                          <span class="text-sm font-black text-inverse-surface">${escapeHtml(r.title)}</span>
                          ${r.desc ? `<span class="text-xs text-on-surface-variant font-medium mt-0.5">${escapeHtml(r.desc)}</span>` : ''}
                        </div>
                      </div>

                      <div class="flex flex-wrap items-center justify-end gap-1.5 shrink-0 max-w-full">
                        ${renderIconButton({ icon: 'delete', label: `Delete reward: ${r.title || r.id}`, className: 'admin-delete-reward-btn min-h-[44px] min-w-[44px] text-on-surface-variant hover:text-error p-2 rounded-xl border border-transparent hover:border-error/30 transition-colors shrink-0 inline-flex items-center justify-center', attrs: { 'data-delete-reward-id': r.id }, iconClass: 'text-lg' })}
                      </div>
                    </div>

                    <div class="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-surface-container-highest/60">
                      <label for="pricing-reallife-${escapeHtml(r.id)}" class="text-xs font-bold text-on-surface-variant flex items-center gap-1.5">
                        ${renderIcon('star', { filled: true, className: 'text-tertiary text-base' })}
                        <span>Gold Points Cost</span>
                      </label>
                      <div class="flex items-center gap-1.5">
                        <input id="pricing-reallife-${escapeHtml(r.id)}" type="number" min="1" data-pricing-reallife-id="${escapeHtml(r.id)}" aria-label="${escapeHtml(r.title)} price in Gold Points" value="${escapeHtml(r.costPoints)}"${hasError ? ` aria-invalid="true" aria-describedby="${escapeHtml(feedbackId)}"` : ''} class="pricing-reallife-input w-24 min-h-[44px] bg-surface-container-lowest border ${hasError ? 'border-error' : 'border-tertiary/40'} rounded-xl px-3 py-2 text-sm font-black text-tertiary text-center focus:border-primary" />
                        <span class="text-xs text-tertiary font-bold" aria-hidden="true">⭐</span>
                      </div>
                    </div>

                    <div class="pt-3 border-t border-surface-container-highest/60 flex flex-wrap items-center justify-between gap-2.5">
                      <span class="text-[11px] font-bold text-on-surface-variant">Assigned to:</span>
                      <div role="group" aria-label="Assign ${escapeHtml(r.title)} to kids" class="flex flex-wrap items-center gap-1.5">
                        <button type="button" data-reward-assign-id="${escapeHtml(r.id)}" data-reward-hero-id="all" aria-pressed="${isAllKids ? 'true' : 'false'}" class="admin-reward-hero-chip min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-headline font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${isAllKids ? activeCardChipClass : inactiveCardChipClass}">
                          ${isAllKids ? renderIcon('check', { className: 'text-sm' }) : ''}
                          <span>All Kids</span>
                        </button>
                        ${heroes.map((h) => {
                          const isAssigned = !isAllKids && assignedIds.includes(h.id);
                          return `
                          <button type="button" data-reward-assign-id="${escapeHtml(r.id)}" data-reward-hero-id="${escapeHtml(h.id)}" aria-pressed="${isAssigned ? 'true' : 'false'}" class="admin-reward-hero-chip min-h-[40px] px-3 py-1.5 rounded-full text-[11px] font-headline font-black inline-flex items-center gap-1 transition-colors cursor-pointer ${isAssigned ? activeCardChipClass : inactiveCardChipClass}">
                            ${isAssigned ? renderIcon('check', { className: 'text-sm' }) : ''}
                            <span>${escapeHtml(formatTaskHeroLabel(h))}</span>
                          </button>`;
                        }).join('')}
                      </div>
                    </div>

                    ${renderPricingStatusFooter('reallife', r.id)}
                  </article>
                `;
                })
                .join('')}
            </div>
            `
            }
          </div>`;
          })()}
        </section>
      `
          : ''
      }

      <!-- DOMAIN 3b: Digital Shop & Themes Sub-Tab (Filtered Catalog + Per-Item Auto-Save) -->
      ${
        activeAdminTab === 'pricing'
          ? (() => {
              const profileThemes = state.profileThemes || [];
              const { pills, orderedGearCategories, effectiveCategory } = buildPricingCategoryMeta(digitalGear, profileThemes);
              const query = String(pricingSearchQuery || '');
              return `
        <section id="admin-digital-shop-section" class="bg-surface-container rounded-3xl border border-surface-container-highest p-5 sm:p-6 card-shadow flex flex-col gap-5 animate-fade-in">
          <!-- Panel Header -->
          <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface flex items-center gap-2">
                ${renderIcon('storefront', { className: 'text-secondary' })}
                <span>Digital Shop &amp; Themes</span>
              </h2>
              <p class="text-xs sm:text-sm text-on-surface-variant mt-1">Changes save automatically as you edit.</p>
            </div>
            <div class="inline-flex items-center gap-2 text-primary text-xs font-bold bg-primary/10 px-3.5 py-2 rounded-full self-start sm:self-auto">
              ${renderIcon('check_circle', { filled: true, className: 'text-base' })}
              <span>Auto-save enabled</span>
            </div>
          </div>

          <!-- Full-Width Search Bar -->
          <div class="relative">
            <span class="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-on-surface-variant flex items-center" aria-hidden="true">
              ${renderIcon('search', { className: 'text-lg' })}
            </span>
            <input id="pricing-catalog-search" type="search" aria-label="Search digital gear items and profile themes" value="${escapeHtml(query)}" placeholder="Search ${digitalGear.length} gear items and ${profileThemes.length} themes..." class="w-full min-h-[44px] bg-surface-container-lowest border border-surface-container-highest rounded-xl pl-11 pr-12 py-3 text-sm font-medium text-inverse-surface placeholder:text-on-surface-variant/70 focus:border-tertiary" />
            <button id="pricing-catalog-search-clear" type="button" aria-label="Clear catalog search" class="${query.trim() ? 'flex' : 'hidden'} absolute right-1 top-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-on-surface-variant hover:text-inverse-surface">
              ${renderIcon('close', { className: 'text-base' })}
            </button>
          </div>

          <!-- Category Filter Pills -->
          <div id="pricing-category-filters" role="group" aria-label="Filter digital shop catalog by category" class="flex flex-wrap items-center gap-2">
            ${pills
              .map((pill) => {
                const isActive = effectiveCategory === pill.id;
                return `
              <button type="button" data-pricing-category="${escapeHtml(pill.id)}" aria-pressed="${isActive ? 'true' : 'false'}" class="pricing-category-pill min-h-[44px] px-4 py-2 rounded-full text-xs font-headline font-black transition-colors cursor-pointer ${
                isActive
                  ? 'bg-secondary text-on-secondary shadow-xs'
                  : 'bg-surface-container-low border border-surface-container-highest text-on-surface-variant hover:bg-surface-container-high hover:text-inverse-surface'
              }">
                ${escapeHtml(pill.label)} (${pill.count})
              </button>`;
              })
              .join('')}
          </div>

          <!-- Filtered Catalog Results -->
          <div id="pricing-catalog-results">
            ${renderDigitalShopCatalogResults({
              digitalGear,
              profileThemes,
              orderedGearCategories,
              effectiveCategory,
              query
            })}
          </div>
        </section>`;
            })()
          : ''
      }

      <!-- TAB 5: Multi-Category 3D Studio & AI Crafting Engine -->
      <!-- Legacy test-compat studio view (loaded lazily only if explicitly requested via setActiveAdminTab) -->
      ${activeAdminTab === 'studio' ? renderLegacyStudioCompat() : ''}

      <!-- TAB 6a: Progress Overview (Default Insights View) -->
      ${
        activeAdminTab === 'analytics'
          ? `
        <section id="insights-progress-overview-section" class="flex flex-col gap-6 animate-fade-in">
          <!-- Shared Child & Timeframe Filter Bar -->
          ${renderInsightsFilterBar({ heroes, selectedKidId: selectedAnalyticsKidId, timeframe: selectedAnalyticsTimeframe, showTimeframe: true })}

          <!-- Multi-Kid Performance Summary Cards -->
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            ${heroes
              .filter((h) => selectedAnalyticsKidId === 'all' || h.id === selectedAnalyticsKidId)
              .map((h) => {
                return `
                <article class="bg-surface-container rounded-3xl p-5 border-2 border-surface-container-highest card-shadow flex items-center justify-between gap-4 hover:border-primary/50 transition-colors">
                  <div class="flex items-center gap-3.5 min-w-0">
                    <img class="w-14 h-14 rounded-full border-2 border-primary/70 object-cover shrink-0" src="${escapeHtml(safeImageUrl(h.avatar, KID_AVATARS[0].url))}" alt="${escapeHtml(h.name)}" />
                    <div class="flex flex-col min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <h3 class="font-headline text-base font-black text-inverse-surface truncate">${escapeHtml(h.name)}</h3>
                        <span class="text-[10px] font-black text-secondary bg-secondary/15 border border-secondary/30 px-2.5 py-0.5 rounded-full shrink-0">${escapeHtml(h.role)}</span>
                      </div>
                      <span class="text-xs text-on-surface-variant font-bold truncate">${h.age ? `Age ${escapeHtml(h.age)} • ` : ''}Active Hero Progress</span>
                    </div>
                  </div>

                  <div class="flex items-center gap-4 shrink-0 tabular-nums">
                    <div class="flex flex-col items-end">
                      <span class="text-[10px] font-bold text-on-surface-variant uppercase">Points</span>
                      <span class="font-headline text-base font-black text-tertiary">${escapeHtml(h.points)}</span>
                    </div>
                    <div class="w-px h-8 bg-surface-container-highest"></div>
                    <div class="flex flex-col items-end">
                      <span class="text-[10px] font-bold text-on-surface-variant uppercase">${COINS}</span>
                      <span class="font-headline text-base font-black text-secondary">${escapeHtml(h.coins)}</span>
                    </div>
                    <div class="w-px h-8 bg-surface-container-highest"></div>
                    <div class="flex flex-col items-end">
                      <span class="text-[10px] font-bold text-on-surface-variant uppercase">Streak</span>
                      <span class="font-headline text-base font-black text-primary">${escapeHtml(h.streak || 1)}d</span>
                    </div>
                  </div>
                </article>
              `;
              })
              .join('')}
          </div>

          <!-- Apache ECharts Data Visualizations (Side-by-Side on Desktop) -->
          ${(() => {
            const { mod, html } = ensureTabModuleOrPlaceholder('analyticsCharts', { label: 'Progress Charts' });
            return mod ? mod.renderAnalyticsChartsSection(selectedAnalyticsKidId, selectedAnalyticsTimeframe, { showFilterBar: false }) : html;
          })()}

          <!-- Compact Footer Links to Activity & Ledger and AI Coaching & Reports -->
          <div id="insights-progress-footer" class="bg-surface-container rounded-2xl px-5 py-3 border border-surface-container-highest flex flex-wrap items-center justify-between gap-3">
            <span class="text-xs font-bold text-on-surface-variant">Showing ${selectedAnalyticsTimeframe === '30d' ? 'Last 30 Days' : 'Last 7 Days'} • ${selectedAnalyticsKidId === 'all' ? 'All Children' : escapeHtml(heroes.find((h) => h.id === selectedAnalyticsKidId)?.name || 'Selected Child')}</span>
            <div class="flex flex-wrap items-center gap-3">
              <button type="button" data-insights-jump="ledger" class="insights-jump-btn min-h-[44px] px-3 py-2 rounded-xl text-xs font-headline font-black text-secondary hover:bg-surface-container-high flex items-center gap-1.5 transition-colors cursor-pointer">
                <span>Open Activity &amp; Ledger</span>
                ${renderIcon('arrow_forward', { className: 'text-base' })}
              </button>
              <button type="button" data-insights-jump="reports" class="insights-jump-btn min-h-[44px] px-3 py-2 rounded-xl text-xs font-headline font-black text-tertiary hover:bg-surface-container-high flex items-center gap-1.5 transition-colors cursor-pointer">
                <span>View AI Coaching &amp; Reports</span>
                ${renderIcon('arrow_forward', { className: 'text-base' })}
              </button>
            </div>
          </div>
        </section>
      `
          : ''
      }

      ${
        activeAdminTab === 'standards'
          ? `
        <section id="insights-learning-standards-section" class="flex flex-col gap-6 animate-fade-in">
          ${renderInsightsFilterBar({ heroes, selectedKidId: selectedAnalyticsKidId, showTimeframe: false })}
          ${(() => {
            const { mod, html } = ensureTabModuleOrPlaceholder('settings', {
              label: 'Learning Standards',
              catalogs: ['adaptiveMastery']
            });
            return mod ? mod.renderCommonCoreMasterySection({ heroes, selectedKidId: selectedAnalyticsKidId }) : html;
          })()}
        </section>
      `
          : ''
      }

      ${
        activeAdminTab === 'ledger'
          ? `
        <section id="insights-activity-ledger-section" class="flex flex-col gap-6 animate-fade-in">
          ${renderInsightsFilterBar({ heroes, selectedKidId: selectedAnalyticsKidId, showTimeframe: false })}

          <div class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-4">
            <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-surface-container-highest pb-4">
              <div>
                <h2 class="font-headline text-base sm:text-lg font-black text-inverse-surface flex items-center gap-2">
                  ${renderIcon('receipt_long', { className: 'text-secondary text-xl' })}
                  <span>Activity &amp; Ledger</span>
                </h2>
                <p class="text-xs text-on-surface-variant font-bold">Unified timeline of routine completions, chore sign-offs, and verified coin transactions.</p>
              </div>

              <!-- Entry Type Filter -->
              <div id="ledger-type-filter-bar" role="group" aria-label="Filter entries by type" class="flex items-center gap-1.5 bg-surface-container-low p-1 rounded-2xl border border-surface-container-highest self-start sm:self-auto shrink-0">
                ${[
                  { id: 'all', label: 'All' },
                  { id: 'completions', label: 'Completions' },
                  { id: 'transactions', label: 'Transactions' }
                ].map((opt) => `
                  <button type="button" data-ledger-type="${opt.id}" aria-pressed="${selectedLedgerEntryType === opt.id ? 'true' : 'false'}" class="ledger-type-filter-btn px-3.5 py-2 min-h-[44px] rounded-xl text-xs font-headline font-black transition-all ${
                    selectedLedgerEntryType === opt.id
                      ? 'bg-primary text-on-primary shadow-xs'
                      : 'text-on-surface-variant hover:text-on-surface'
                  }">${opt.label}</button>
                `).join('')}
              </div>
            </div>

            <div id="activity-ledger-container">
              ${renderActivityLedgerContent({
                heroes,
                logs,
                completionLogs,
                selectedKidId: selectedAnalyticsKidId,
                entryType: selectedLedgerEntryType,
                page: selectedLedgerPage
              }).html}
            </div>
          </div>
        </section>
      `
          : ''
      }

      <!-- TAB: Story Controls (reading level, tone, pronouns, avoid-topics, research, own ideas, safety log) -->
      ${activeAdminTab === 'story' ? (() => {
        const { mod, html } = ensureTabModuleOrPlaceholder('storyControls', { label: 'Story Controls' });
        return mod ? mod.renderStoryControlsTab() : html;
      })() : ''}

      <!-- TAB: Meal Planner (school breakfast/lunch + family meals, MealPlannerPanel.js) -->
      ${activeAdminTab === 'meals' ? (() => {
        const { mod, html } = ensureTabModuleOrPlaceholder('mealPlanner', { label: 'Meal Planner' });
        return mod ? mod.renderMealPlannerTab() : html;
      })() : ''}

      <!-- TAB: Rex Companion (Voice Persona, Chat Rules, Companion Phrases) -->
      ${
        activeAdminTab === 'rex'
          ? (() => {
              const { mod, html } = ensureTabModuleOrPlaceholder('settings', { label: 'Rex Companion' });
              return mod
                ? mod.renderRexSection({
                    heroes,
                    settings,
                    editingCompanionPhraseId,
                    newPhraseDraftVersion,
                    editPhraseDraftVersion
                  })
                : html;
            })()
          : ''
      }

      <!-- TAB: Security & Access (Passkeys, Parent PIN Gate, Household Devices Summary) -->
      ${
        activeAdminTab === 'security'
          ? (() => {
              const { mod, html } = ensureTabModuleOrPlaceholder('settings', { label: 'Security & Access' });
              return mod
                ? mod.renderSecuritySection({
                    settings,
                    enrolledPasskeys,
                    enrolledPasskeysLoading,
                    enrolledPasskeysError,
                    passkeyActionFeedback,
                    pinDraftVersion
                  })
                : html;
            })()
          : ''
      }

      </div>

      <!-- Modals -->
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
    <div id="admin-proof-zoom-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('admin-proof-zoom', 'admin-proof-zoom-title')} class="bg-surface-container border-4 border-primary rounded-4xl max-w-xl w-full card-shadow-lg flex flex-col overflow-hidden animate-scale-up">
        <div class="bg-linear-to-r from-primary to-emerald-600 p-4 text-white flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            ${renderIcon('photo_camera', { className: 'text-xl' })}
            <h3 id="admin-proof-zoom-title" class="font-headline text-base font-black">Chore Proof Verification Photo</h3>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Photo Preview', id: 'admin-proof-zoom-close-btn', className: 'w-8 h-8 rounded-full bg-black/20 hover:bg-black/40 text-white flex items-center justify-center', iconClass: 'text-lg' })}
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
  const state = store.getState();
  const syncCode = state.household?.syncCode || '';
  const householdName = state.household?.name || 'The Hero Family';

  if (addParentSuccess) {
    const invitedEmail = escapeHtml(addParentSuccess.email || '');
    const codeText = escapeHtml(addParentSuccess.syncCode || syncCode);
    const autoDiscoveryEnabled = addParentSuccess.autoDiscoveryEnabled === true;
    const signInInstructions = autoDiscoveryEnabled
      ? `You've been added as a Parent Admin for ${householdName} on Little Hero Adventures! Open the app and tap "Continue with Google" or sign up with Email & Password using ${addParentSuccess.email} (and verify your email) to join automatically. Fallback Household Sync Code: ${addParentSuccess.syncCode || syncCode}`
      : `You've been added as a Parent Admin for ${householdName} on Little Hero Adventures! Open the app, choose "Join Existing Household", and enter this Household Sync Code: ${addParentSuccess.syncCode || syncCode}`;
    return `
      <div id="add-parent-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
        <div ${modalDialogAttrs('add-parent', 'add-parent-modal-title')} class="bg-surface-container border-4 ${autoDiscoveryEnabled ? 'border-emerald-500/70' : 'border-secondary/70'} rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col gap-4">
          <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
            <div class="flex items-center gap-2">
              ${autoDiscoveryEnabled
                ? renderIcon('check_circle', { className: 'text-emerald-400 text-2xl', filled: true })
                : renderIcon('warning', { className: 'text-secondary text-2xl' })}
              <h2 id="add-parent-modal-title" class="font-headline text-xl font-black text-inverse-surface">${autoDiscoveryEnabled ? 'Co-Parent Authorized!' : 'Co-Parent Saved Locally'}</h2>
            </div>
            ${renderIconButton({ icon: 'close', label: 'Close Add Parent modal', id: 'add-parent-modal-close-btn', className: 'text-on-surface-variant hover:text-error text-2xl p-1' })}
          </div>

          ${autoDiscoveryEnabled ? `
            <div class="bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4 text-xs text-emerald-100 leading-relaxed">
              <strong class="text-white">${invitedEmail}</strong> can now tap <strong class="text-white">Continue with Google</strong> or sign up with <strong class="text-white">Email &amp; Password</strong> (then verify their email) on their device to join <strong class="text-white">${escapeHtml(householdName)}</strong> automatically as a Parent Administrator.
            </div>
          ` : `
            <div id="add-parent-offline-handoff-notice" class="bg-secondary/10 border border-secondary/40 rounded-2xl p-4 text-xs text-secondary-fixed leading-relaxed">
              <strong class="text-white">${invitedEmail}</strong> was saved locally while offline, so automatic Google discovery is unavailable right now. Share the <strong class="text-white">Household Sync Code</strong> below so they can choose <strong class="text-white">Join Existing Household</strong> on their device.
            </div>
          `}

          <div class="bg-surface-container-high border-2 border-surface-container-highest rounded-2xl p-4 flex flex-col gap-2">
            <span class="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">${autoDiscoveryEnabled ? 'Fallback Household Sync Code' : 'Household Sync Code (Manual Handoff)'}</span>
            <div class="flex items-center justify-between gap-2">
              <span class="font-mono text-lg font-black text-secondary tracking-wider">${codeText}</span>
              <button id="add-parent-copy-code-btn" type="button" data-sync-code="${codeText}" class="bg-secondary text-on-secondary font-headline text-xs font-black px-3.5 py-2 rounded-xl chunky-btn-sm active:scale-95 hover:brightness-110 flex items-center gap-1.5">
                ${renderIcon('content_copy', { className: 'text-sm' })}
                <span>Copy Code</span>
              </button>
            </div>
          </div>

          <div class="flex flex-col gap-2">
            <span class="text-[10px] font-black uppercase tracking-wider text-on-surface-variant">${autoDiscoveryEnabled ? 'Shareable Sign-In Instruction' : 'Manual Sync-Code Instructions'}</span>
            <div class="bg-surface-container-lowest border border-surface-container-highest rounded-xl p-3 text-[11px] text-slate-300 leading-relaxed select-text">
              ${escapeHtml(signInInstructions)}
            </div>
            <button id="add-parent-copy-instructions-btn" type="button" data-instructions="${escapeHtml(signInInstructions)}" class="w-full bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-2.5 rounded-xl border border-surface-container-highest flex items-center justify-center gap-1.5 active:scale-95">
              ${renderIcon('content_copy', { className: 'text-sm' })}
              <span>${autoDiscoveryEnabled ? 'Copy Sign-In Instructions' : 'Copy Manual Join Instructions'}</span>
            </button>
          </div>

          <div class="flex pt-2 border-t border-surface-container-highest">
            <button id="add-parent-done-btn" type="button" class="w-full ${autoDiscoveryEnabled ? 'bg-emerald-500 hover:bg-emerald-400' : 'bg-secondary hover:brightness-110'} text-[#090e1a] font-headline text-xs font-black py-3 rounded-xl chunky-btn shadow-sm active:scale-95">
              Done
            </button>
          </div>
        </div>
      </div>
    `;
  }

  return `
    <div id="add-parent-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('add-parent', 'add-parent-modal-title')} class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col gap-4">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            ${renderIcon('person_add', { className: 'text-secondary text-2xl' })}
            <h2 id="add-parent-modal-title" class="font-headline text-xl font-black text-inverse-surface">Add Parent Administrator</h2>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Add Parent Modal', id: 'add-parent-modal-close-btn', className: 'text-on-surface-variant hover:text-error text-2xl p-1' })}
        </div>

        ${addParentError ? `
          <div id="add-parent-error" class="bg-error/15 border border-error/40 text-error text-xs font-bold rounded-xl px-3.5 py-2.5">
            ${escapeHtml(addParentError)}
          </div>
        ` : ''}

        <div class="flex flex-col gap-4">
          <div>
            ${renderFormField({
              id: 'new-parent-email',
              label: 'Parent Email Address *',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              wrapperClass: null,
              invalid: Boolean(addParentError),
              errorId: 'add-parent-error',
              describedBy: 'new-parent-email-hint',
              required: true,
              controlHtml: `<input type="email" id="new-parent-email" data-keep-draft="add-parent-${addParentDraftVersion}" value="${escapeHtml(addParentEmailDraft)}" placeholder="e.g. parent@family.com" class="w-full bg-surface-container-high border-2 ${addParentError ? 'border-error' : 'border-surface-container-highest focus:border-secondary'} rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface" />`
            })}
            <span id="new-parent-email-hint" class="text-[10px] text-on-surface-variant font-medium mt-1 block">Used for automatic Google Sign-In discovery and adult authorization permissions</span>
          </div>

          ${renderFormField({
            id: 'new-parent-name',
            label: 'Parent Name / Nickname',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-parent-name" data-keep-draft="add-parent-${addParentDraftVersion}" value="${escapeHtml(addParentNameDraft)}" placeholder="e.g. Mom, Dad, Grandma" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary" />`
          })}

          ${renderFormField({
            id: 'new-parent-role',
            label: 'Administrator Role',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<select id="new-parent-role" data-keep-draft="add-parent-${addParentDraftVersion}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-inverse-surface focus:border-secondary">
              <option value="admin" ${addParentRoleDraft !== 'owner' ? 'selected' : ''}>Co-Parent Admin (Approvals, Balances & Settings)</option>
              <option value="owner" ${addParentRoleDraft === 'owner' ? 'selected' : ''}>Household Co-Owner (Full Authority)</option>
            </select>`
          })}
        </div>

        <div class="flex gap-2.5 pt-3 border-t border-surface-container-highest">
          <button id="add-parent-cancel-btn" type="button" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button id="add-parent-submit-btn" type="button" ${addParentSubmitting ? 'disabled' : ''} class="flex-1 bg-secondary text-on-secondary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95 ${addParentSubmitting ? 'opacity-60 cursor-wait' : ''}">
            ${addParentSubmitting ? 'Authorizing...' : 'Authorize Parent'}
          </button>
        </div>

      </div>
    </div>
  `;
}

function renderAddKidModal() {
  if (!isAddKidModalOpen) return '';
  return `
    <div id="add-kid-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('add-kid', 'add-kid-modal-title')} class="bg-surface-container border-4 border-primary rounded-4xl p-6 max-w-2xl w-full card-shadow-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            ${renderIcon('person_add', { className: 'text-primary text-2xl' })}
            <h2 id="add-kid-modal-title" class="font-headline text-xl font-black text-inverse-surface">Add New Adventurer</h2>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Add New Adventurer modal', id: 'add-kid-modal-close-btn', className: 'text-on-surface-variant hover:text-error text-2xl p-1' })}
        </div>

        <div class="flex flex-col gap-4">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              ${renderFormField({
                id: 'new-kid-name',
                label: "Child's Name",
                labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
                wrapperClass: null,
                required: true,
                controlHtml: `<input type="text" id="new-kid-name" value="${escapeHtml(addKidNameDraft)}" placeholder="e.g. Liam, Leo, Noah" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-primary" />`
              })}
              <p id="new-kid-name-error" role="alert" class="text-xs text-error font-bold mt-1 hidden"></p>
            </div>

            ${renderFormField({
              id: 'new-kid-role',
              label: 'Adventurer Title / Role',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="text" id="new-kid-role" placeholder="e.g. Dragon Explorer, Cyber Knight" value="${escapeHtml(addKidRoleDraft)}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-primary" />`
            })}
          </div>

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
            ${renderFileUploadTrigger({
              inputId: 'new-kid-photo-input',
              className: 'bg-primary text-on-primary font-headline text-xs font-black px-3.5 py-2.5 rounded-xl chunky-btn-sm border-primary-container cursor-pointer hover:brightness-110 active:scale-95 flex items-center gap-1.5 shadow-xs',
              contentHtml: `${renderIcon('photo_camera', { className: 'text-sm' })}<span>Upload</span>`,
              includeInput: true,
              accept: 'image/*'
            })}
          </div>

          ${addKidPhotoError ? `
            <div id="add-kid-photo-error-banner" role="alert" class="rounded-2xl bg-error-container/90 border-2 border-error/60 px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-left">
              <div class="flex items-center gap-2.5 min-w-0">
                ${renderIcon('warning', { className: 'text-error text-xl shrink-0' })}
                <div class="min-w-0">
                  <p class="text-xs font-black text-on-error-container break-words">${escapeHtml(addKidPhotoError)}</p>
                  <p class="text-[11px] font-bold text-on-error-container/80">Try another image file or pick a preset avatar below.</p>
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <label for="new-kid-photo-input" class="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-black inline-flex items-center justify-center cursor-pointer active:scale-95">
                  Try Again
                </label>
                ${renderIconButton({
                  icon: 'close',
                  label: 'Dismiss photo upload error',
                  id: 'add-kid-photo-error-dismiss-btn',
                  className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high/80 hover:bg-surface-bright text-on-error-container flex items-center justify-center active:scale-95'
                })}
              </div>
            </div>
          ` : ''}

          <div>
            <span class="block text-xs font-black text-on-surface-variant uppercase mb-1">Or Select 3D Preset Avatar</span>
            <div class="grid grid-cols-4 sm:grid-cols-5 gap-2.5">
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

          <!-- Shared Hero Personalization Panel (Tier, Reading Level, Focus Habits, Interests) -->
          <div class="p-4 rounded-2xl bg-surface-container-low/60 border border-outline-variant/60">
            ${(() => {
              const { mod, html } = ensureTabModuleOrPlaceholder('heroPersonalization', {
                label: 'Hero Personalization',
                compact: true
              });
              return mod
                ? mod.renderHeroPersonalizationPanel({
                    idPrefix: 'add-kid',
                    gameDifficulty: addKidPersonalizationDraft.gameDifficulty,
                    readingLevel: addKidPersonalizationDraft.readingLevel,
                    readingLevelCustomized: addKidPersonalizationDraft.readingLevelCustomized,
                    focusHabits: addKidPersonalizationDraft.focusHabits,
                    interests: addKidPersonalizationDraft.interests,
                    showCustomInterestInput: addKidPersonalizationDraft.showCustomInterestInput,
                    customInterestDraft: addKidPersonalizationDraft.customInterestDraft,
                    showStarterQuestsPreview: false,
                    layout: 'stacked'
                  })
                : html;
            })()}
          </div>

          <div class="grid grid-cols-2 gap-3">
            ${renderFormField({
              id: 'new-kid-coins',
              label: `Starting ${COINS} 🪙`,
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="new-kid-coins" value="${escapeHtml(addKidCoinsDraft)}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-secondary focus:border-secondary" />`
            })}
            ${renderFormField({
              id: 'new-kid-points',
              label: 'Starting Points ⭐',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="new-kid-points" value="${escapeHtml(addKidPointsDraft)}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-2.5 text-sm font-bold text-tertiary focus:border-tertiary" />`
            })}
          </div>
        </div>

        <div class="flex gap-2.5 pt-3 border-t border-surface-container-highest">
          <button type="button" id="add-kid-cancel-btn" class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95">
            Cancel
          </button>
          <button type="button" id="add-kid-submit-btn" class="flex-1 bg-primary text-on-primary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-primary-container shadow-sm hover:brightness-110 active:scale-95">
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
    <div id="edit-kid-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/85 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('edit-kid', 'edit-kid-modal-title')} class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-lg w-full card-shadow-lg flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            ${renderIcon('edit', { className: 'text-secondary text-2xl' })}
            <h2 id="edit-kid-modal-title" class="font-headline text-xl font-black text-inverse-surface">Edit ${escapeHtml(editingKid.name)}</h2>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close Edit Kid Modal', id: 'edit-kid-modal-close-btn', className: 'text-on-surface-variant hover:text-error text-2xl p-1' })}
        </div>

        <div class="flex flex-col gap-4">
          ${renderFormField({
            id: 'edit-kid-name',
            label: "Child's Name",
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="edit-kid-name" value="${escapeHtml(editingKid.name)}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary" />`
          })}

          ${renderFormField({
            id: 'edit-kid-role',
            label: 'Adventurer Title / Role',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="edit-kid-role" value="${escapeHtml(editingKid.role)}" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary" />`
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
            ${renderFileUploadTrigger({
              inputId: 'edit-kid-photo-input',
              className: 'bg-secondary text-on-secondary font-headline text-xs font-black px-3.5 py-2.5 rounded-xl chunky-btn-sm border-secondary-container cursor-pointer hover:brightness-110 active:scale-95 flex items-center gap-1.5 shadow-xs',
              contentHtml: `${renderIcon('photo_camera', { className: 'text-sm' })}<span>Upload</span>`,
              includeInput: true,
              accept: 'image/*'
            })}
          </div>

          ${editKidPhotoError ? `
            <div id="edit-kid-photo-error-banner" role="alert" class="rounded-2xl bg-error-container/90 border-2 border-error/60 px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-left">
              <div class="flex items-center gap-2.5 min-w-0">
                ${renderIcon('warning', { className: 'text-error text-xl shrink-0' })}
                <div class="min-w-0">
                  <p class="text-xs font-black text-on-error-container break-words">${escapeHtml(editKidPhotoError)}</p>
                  <p class="text-[11px] font-bold text-on-error-container/80">Try another image file or pick a preset avatar below.</p>
                </div>
              </div>
              <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
                <label for="edit-kid-photo-input" class="min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-black inline-flex items-center justify-center cursor-pointer active:scale-95">
                  Try Again
                </label>
                ${renderIconButton({
                  icon: 'close',
                  label: 'Dismiss photo upload error',
                  id: 'edit-kid-photo-error-dismiss-btn',
                  className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high/80 hover:bg-surface-bright text-on-error-container flex items-center justify-center active:scale-95'
                })}
              </div>
            </div>
          ` : ''}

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

          ${renderRadioCardGroup({
            name: 'edit-kid-diff',
            legend: 'Learning Difficulty Level',
            legendClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            groupClass: 'grid grid-cols-3 gap-2',
            selectedValue: editingKid.gameDifficulty || 'medium',
            options: [
              {
                value: 'easy',
                checked: editingKid.gameDifficulty === 'easy',
                labelClass: `flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'easy' ? 'border-primary bg-primary/20 text-primary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}`,
                contentHtml: `<span class="text-xs font-black">🟢 Easy</span><span class="text-[9px] font-bold">Age 3–4 (Voice)</span>`
              },
              {
                value: 'medium',
                checked: editingKid.gameDifficulty === 'medium',
                labelClass: `flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'medium' ? 'border-secondary bg-secondary/20 text-secondary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}`,
                contentHtml: `<span class="text-xs font-black">🟡 Medium</span><span class="text-[9px] font-bold">Age 5–6 (Reading)</span>`
              },
              {
                value: 'hard',
                checked: editingKid.gameDifficulty === 'hard',
                labelClass: `flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-diff-choice-label ${editingKid.gameDifficulty === 'hard' ? 'border-error bg-error/20 text-error' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}`,
                contentHtml: `<span class="text-xs font-black">🔵 Hard</span><span class="text-[9px] font-bold">Age 7–9 (Math)</span>`
              }
            ]
          })}

          <div class="grid grid-cols-3 gap-3">
            ${renderFormField({
              id: 'edit-kid-level',
              label: 'Level ★',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-level" value="${escapeHtml(editingKid.level ?? 1)}" min="1" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-inverse-surface focus:border-secondary" />`
            })}
            ${renderFormField({
              id: 'edit-kid-coins',
              label: `${COINS} 🪙`,
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-coins" value="${escapeHtml(editingKid.coins ?? 0)}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-secondary focus:border-secondary" />`
            })}
            ${renderFormField({
              id: 'edit-kid-points',
              label: 'Points ⭐',
              labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              controlHtml: `<input type="number" id="edit-kid-points" value="${escapeHtml(editingKid.points ?? 0)}" min="0" class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-sm font-bold text-tertiary focus:border-tertiary" />`
            })}
          </div>

          <!-- Per-Child Reading Level -->
          ${(() => {
            const currentReading = sanitizeReadingLevel(editingKid.readingLevel);
            return renderRadioCardGroup({
              name: 'edit-kid-reading',
              legend: 'Reading Level',
              legendClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
              groupClass: 'grid grid-cols-3 gap-2',
              selectedValue: currentReading,
              options: READING_LEVEL_OPTIONS.map((lvl) => {
                const checked = currentReading === lvl.id;
                return {
                  value: lvl.id,
                  checked,
                  labelClass: `flex flex-col items-center justify-center p-2.5 rounded-xl border-2 cursor-pointer text-center edit-reading-choice-label ${checked ? 'border-primary bg-primary/20 text-primary' : 'border-surface-container-highest bg-surface-container-high text-on-surface-variant'}`,
                  contentHtml: `<span class="text-xs font-black">${escapeHtml(lvl.label)}</span><span class="text-[9px] font-bold">${escapeHtml(lvl.shortDesc)}</span>`
                };
              })
            });
          })()}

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
            <div class="flex flex-wrap gap-3 mb-2" id="edit-kid-interests-container">
              ${sanitizeInterests(editingKid.interests).map((tag) => `
                <span class="inline-flex items-center gap-1 pl-2.5 pr-1 py-1 rounded-full bg-surface-container-high border border-surface-container-highest text-xs font-bold text-inverse-surface">
                  <span>${escapeHtml(tag)}</span>
                  <button type="button" class="edit-kid-remove-interest-btn touch-target-min touch-target-expand text-on-surface-variant hover:text-error leading-none rounded-full cursor-pointer" data-interest="${escapeHtml(tag)}" aria-label="Remove ${escapeHtml(tag)}">×</button>
                </span>
              `).join('')}
            </div>
            <div class="flex items-center gap-2">
              <input
                type="text"
                id="edit-kid-add-interest-input"
                maxlength="${MAX_HERO_INTEREST_LENGTH}"
                value="${escapeHtml(editKidInterestDraft)}"
                placeholder="e.g. Dinosaurs, Space, Soccer"
                class="flex-1 bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-3 py-2 text-xs font-bold text-inverse-surface focus:border-secondary"
              />
              <button type="button" id="edit-kid-add-interest-btn" class="px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright border border-surface-container-highest text-xs font-black text-inverse-surface">Add</button>
            </div>
          </div>

          <!-- Per-Child AI Story Look (Character Sheet & QA Check) -->
          ${renderParentStorySheet(editingKid)}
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
    <div id="delete-kid-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('delete-kid', 'delete-kid-modal-title')} class="bg-surface-container border-4 border-error rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col items-center text-center gap-4 animate-scale-up">
        
        <div class="w-16 h-16 rounded-3xl bg-error/20 text-error flex items-center justify-center text-3xl border-2 border-error/40 shadow-sm">
          ${renderIcon('delete_forever', { className: 'text-4xl' })}
        </div>

        <div>
          <h2 id="delete-kid-modal-title" class="font-headline text-xl font-black text-inverse-surface">Delete ${escapeHtml(deletingKid.name)}?</h2>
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
  const state = store.getState();
  const draftName = newHouseholdDraftName || state.household?.name || 'The Hero Family';
  const heroCount = Array.isArray(state.heroes) ? state.heroes.length : 0;
  return `
    <div id="new-household-modal-backdrop" data-modal-backdrop class="fixed inset-0 bg-[#09141e]/90 backdrop-blur-md z-50 flex items-center justify-center p-4 animate-fade-in select-none">
      <div ${modalDialogAttrs('new-household', 'new-household-modal-title')} class="bg-surface-container border-4 border-secondary rounded-4xl p-6 max-w-md w-full card-shadow-lg flex flex-col gap-4 animate-scale-up">
        
        <div class="flex justify-between items-center border-b-2 border-surface-container-highest pb-3">
          <div class="flex items-center gap-2">
            ${renderIcon('add_home', { className: 'text-secondary text-2xl' })}
            <h2 id="new-household-modal-title" class="font-headline text-xl font-black text-inverse-surface">Create New Household</h2>
          </div>
          ${renderIconButton({ icon: 'close', label: 'Close New Household Modal', id: 'new-household-close-btn', className: `text-on-surface-variant hover:text-error text-2xl p-1 ${isCreatingNewHousehold ? 'opacity-50 pointer-events-none' : ''}`, disabled: isCreatingNewHousehold })}
        </div>

        <div class="flex flex-col gap-3">
          <p class="text-xs text-on-surface-variant font-bold leading-relaxed">
            Creating a new household generates a unique family cloud sync code while keeping your signed-in parent account and ${heroCount} local ${heroCount === 1 ? 'hero' : 'heroes'} intact.
          </p>

          ${newHouseholdError ? `
            <div id="new-household-error" role="alert" class="bg-rose-500/20 border border-rose-500/50 rounded-xl p-2.5 text-rose-200 text-xs font-bold flex items-start gap-2">
              ${renderIcon('warning', { className: 'text-base text-rose-300 shrink-0 mt-0.5' })}
              <span class="leading-snug">${escapeHtml(newHouseholdError)}</span>
            </div>
          ` : ''}

          ${renderFormField({
            id: 'new-household-name-input',
            label: 'Family Household Name',
            labelClass: 'block text-xs font-black text-on-surface-variant uppercase mb-1',
            controlHtml: `<input type="text" id="new-household-name-input" placeholder="e.g. The Miller Family" value="${escapeHtml(draftName)}" ${isCreatingNewHousehold ? 'disabled' : ''} class="w-full bg-surface-container-high border-2 border-surface-container-highest rounded-xl px-4 py-3 text-sm font-bold text-inverse-surface focus:border-secondary ${isCreatingNewHousehold ? 'opacity-60' : ''}" />`
          })}
        </div>

        <div class="flex gap-2.5 pt-2 border-t border-surface-container-highest">
          <button id="new-household-cancel-btn" type="button" ${isCreatingNewHousehold ? 'disabled' : ''} class="flex-1 bg-surface-container-high hover:bg-surface-bright text-inverse-surface font-headline text-xs font-black py-3 rounded-xl border border-surface-container-highest chunky-btn-sm active:scale-95 ${isCreatingNewHousehold ? 'opacity-60 pointer-events-none' : ''}">
            Cancel
          </button>
          <button id="new-household-submit-btn" type="button" ${isCreatingNewHousehold ? 'disabled' : ''} class="flex-1 bg-secondary text-on-secondary font-headline text-xs font-black py-3 rounded-xl chunky-btn border-secondary-container shadow-sm hover:brightness-110 active:scale-95 flex items-center justify-center gap-1.5 ${isCreatingNewHousehold ? 'opacity-75 pointer-events-none' : ''}">
            ${isCreatingNewHousehold
              ? `${renderIcon('sync', { className: 'text-sm animate-spin' })} Creating &amp; Linking...`
              : 'Create Household'
            }
          </button>
        </div>

      </div>
    </div>
  `;
}

export function attachParentPortalListeners() {
  registerModalDismissHandler('admin-proof-zoom', () => {
    if (!zoomedProofPhotoUrl) return false;
    zoomedProofPhotoUrl = null;
    store.notify(['parent_portal']);
    return true;
  });
  registerModalDismissHandler('add-parent', () => {
    if (!isAddParentModalOpen) return false;
    closeAddParentModal();
    return true;
  });
  registerModalDismissHandler('add-kid', () => {
    if (!isAddKidModalOpen) return false;
    isAddKidModalOpen = false;
    store.notify(['parent_portal']);
    return true;
  });
  registerModalDismissHandler('edit-kid', () => {
    if (!editingKid) return false;
    closeEditKidModal();
    return true;
  });
  registerModalDismissHandler('delete-kid', () => {
    if (!deletingKid) return false;
    deletingKid = null;
    store.notify(['parent_portal']);
    return true;
  });
  registerModalDismissHandler('new-household', () => {
    if (!isNewHouseholdModalOpen) return false;
    isNewHouseholdModalOpen = false;
    store.notify(['parent_portal']);
    return true;
  });

  document.getElementById('parent-fridge-mode-btn')?.addEventListener('click', () => {
    Sound.click();
    setFridgeMode(true);
    store.navigate('fridge');
  });
  document.getElementById('parent-simulate-battle-btn')?.addEventListener('click', () => {
    Sound.click();
    // A plain store flag (not a direct BattleView import) so the Parent
    // Portal never has to pull in BattleView's whole module graph just to
    // request a simulated launch -- BattleView reads and clears this flag
    // itself on mount.
    if (store.state) store.state.pendingBattleSimulation = true;
    store.navigate('battle');
  });
  document.getElementById('parent-reload-latest-btn')?.addEventListener('click', (e) => {
    Sound.click();
    // The unregister + cache purge below takes a moment, and the page then replaces
    // itself -- without this, the button looks unresponsive on a slow tablet connection.
    const btn = e.currentTarget;
    btn.disabled = true;
    btn.innerHTML = `${renderIcon('progress_activity', { className: 'text-base animate-spin' })} Reloading…`;
    if (typeof window.forceAppHardRefresh === 'function') window.forceAppHardRefresh();
    else window.location.reload();
  });
  const rexOpenStoryControlsBtn = document.getElementById('rex-open-story-controls-btn');
  if (rexOpenStoryControlsBtn) {
    rexOpenStoryControlsBtn.addEventListener('click', () => {
      setActiveAdminTab('story');
      Sound.click();
      store.notify(['parent_portal']);
      setTimeout(() => {
        const input = document.getElementById('story-avoid-input');
        if (input) {
          input.scrollIntoView?.({ behavior: getScrollBehavior(), block: 'center' });
          input.focus();
        }
      }, 60);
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
      store.updateParentSettings({ biometricsEnabled: !settings.biometricsEnabled });
    });
  });

  // Security PIN and Passkey registration
  const savePinBtn = document.getElementById('save-parent-pin-btn');
  const settingPinInput = document.getElementById('parent-setting-pin-input');
  if (savePinBtn && settingPinInput) {
    bindDirtyFormFields('settings-pin', [settingPinInput]);
    const submitPin = async () => {
      const val = String(settingPinInput.value || '').trim();
      // Same result shape on the legacy system and the ledger: { success, error }.
      const problem = parentPinProblem(val);
      const res = problem ? { success: false, error: problem } : await store.setParentPin(val);
      if (!res.success) {
        Sound.hit();
        const errMsg = res.error || 'Could not update PIN.';
        const errEl = document.getElementById('pin-save-error');
        setFieldError(settingPinInput, errEl, errMsg);
        announceStatus(errMsg, { politeness: 'assertive' });
        return;
      }
      Sound.fanfare();
      pinDraftVersion += 1;
      clearParentPortalFormDirty('settings-pin');
      const input = document.getElementById('parent-setting-pin-input');
      if (input) {
        input.value = '';
        setFieldError(input, document.getElementById('pin-save-error'), '');
      }
      // Saving may have re-rendered the panel: flashFeedback looks the element up again.
      flashFeedback('pin-save-feedback', `✓ PIN ${savedLabel()}`);
    };
    savePinBtn.addEventListener('click', submitPin);
    settingPinInput.addEventListener('input', () => {
      if (settingPinInput.getAttribute?.('aria-invalid') === 'true') {
        setFieldError(settingPinInput, document.getElementById('pin-save-error'), '');
      }
    });
    settingPinInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submitPin();
      }
    });
  }

  const testBioBtn = document.getElementById('test-biometric-btn');
  const currentHouseholdCode = String(
    store.getState().household?.syncCode || ledgerClient.getActiveHouseholdCode() || ''
  ).trim().toUpperCase();

  if (activeAdminTab === 'security' && !walletService.isLegacyLedger() && currentHouseholdCode) {
    _refreshEnrolledPasskeys(currentHouseholdCode);
  }

  const retryPasskeysBtn = document.getElementById('retry-enrolled-passkeys-btn');
  if (retryPasskeysBtn) {
    retryPasskeysBtn.addEventListener('click', () => {
      if (isControlBusy(retryPasskeysBtn) || !currentHouseholdCode || enrolledPasskeysLoading) return;
      Sound.click();
      _refreshEnrolledPasskeys(currentHouseholdCode, { force: true });
    });
  }

  if (testBioBtn) {
    testBioBtn.addEventListener('click', async () => {
      if (testBioBtn.disabled) return;
      Sound.click();
      testBioBtn.disabled = true;
      passkeyActionFeedback = null;
      try {
        const passkeyMod = await loadTabModule('passkeyClient', { notify: false });
        const label = getDeviceFriendlyName();
        const res = await passkeyMod.registerPasskey(label, { code: currentHouseholdCode || undefined });
        if (res && res.registered) {
          Sound.fanfare();
          store.updateParentSettings({ biometricsEnabled: true });
          passkeyActionFeedback = {
            text: '✓ Fingerprint passkey registered on this device!',
            isError: false
          };
          announceStatus(passkeyActionFeedback.text, { politeness: 'polite' });
          await _refreshEnrolledPasskeys(currentHouseholdCode, { force: true });
        }
      } catch (err) {
        Sound.hit();
        passkeyActionFeedback = {
          text: '✕ ' + (err?.message || 'Passkey setup failed.'),
          isError: true
        };
        announceStatus(passkeyActionFeedback.text, { politeness: 'assertive' });
        store.notify(['parent_portal']);
      } finally {
        const btnAfter = document.getElementById('test-biometric-btn');
        const passkeyMod = getLoadedTabModuleIfPresent('passkeyClient');
        if (btnAfter && !walletService.isLegacyLedger() && (!passkeyMod || passkeyMod.isPasskeySupported())) {
          btnAfter.disabled = false;
        }
      }
    });
  }

  document.querySelectorAll('.remove-passkey-btn').forEach((btn) => {
    attachTwoTapConfirm(btn, async () => {
      const credentialId = btn.getAttribute('data-passkey-id') || '';
      if (!credentialId || btn.disabled) return;
      Sound.click();
      btn.disabled = true;
      btn.textContent = 'Removing…';
      passkeyActionFeedback = null;
      try {
        const passkeyMod = await loadTabModule('passkeyClient', { notify: false });
        await passkeyMod.removePasskey(credentialId, { code: currentHouseholdCode || undefined });
        Sound.fanfare();
        enrolledPasskeys = enrolledPasskeys.filter((pk) => pk.id !== credentialId);
        // Fingerprint unlock is a household setting: only switch it off when no parent has a
        // passkey left for this site (the list above only holds this parent's own).
        let householdLeftForRp = 0;
        const currentRpId = passkeyMod.getCurrentRpId();
        try {
          ({ householdPasskeyCount: householdLeftForRp } = await passkeyMod.fetchPasskeys({
            rpId: currentRpId,
            code: currentHouseholdCode || undefined
          }));
        } catch {
          householdLeftForRp = enrolledPasskeys.filter(
            (pk) => String(pk.rpId || '').toLowerCase() === currentRpId
          ).length;
        }
        if (householdLeftForRp === 0) {
          store.updateParentSettings({ biometricsEnabled: false });
        }
        passkeyActionFeedback = {
          text: '✓ Passkey removed.',
          isError: false
        };
        announceStatus(passkeyActionFeedback.text, { politeness: 'polite' });
        await _refreshEnrolledPasskeys(currentHouseholdCode, { force: true });
      } catch (err) {
        Sound.hit();
        passkeyActionFeedback = {
          text: '✕ ' + (err?.message || 'Could not remove passkey.'),
          isError: true
        };
        announceStatus(passkeyActionFeedback.text, { politeness: 'assertive' });
        store.notify(['parent_portal']);
      }
    }, {
      armedLabel: 'Confirm remove passkey',
      armedTitle: 'Tap again to permanently remove this passkey',
      armedClass: 'bg-error-container! text-on-error-container! border-error!',
      armedAnnouncement: 'Remove passkey armed. Activate again to permanently remove this passkey, or press Cancel or Escape.'
    });
  });

  const manageDevicesFromSecurityBtn = document.getElementById('security-manage-devices-btn');
  if (manageDevicesFromSecurityBtn) {
    manageDevicesFromSecurityBtn.addEventListener('click', () => {
      Sound.click();
      focusHouseholdDevicesHub();
    });
  }

  document.querySelectorAll('.revoke-ledger-member-btn').forEach((btn) => {
    attachTwoTapConfirm(btn, async () => {
      const targetUid = btn.getAttribute('data-revoke-member-uid') || '';
      const deviceId = btn.getAttribute('data-revoke-member-device') || '';
      const escapedUid = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(targetUid)
        : targetUid.replace(/["\\]/g, '\\$&');
      const errorEl = document.querySelector(`[data-revoke-error-for="${escapedUid}"]`);
      if (errorEl) {
        errorEl.textContent = '';
        errorEl.classList.add('hidden');
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        Sound.hit();
        const offlineMsg = 'You are offline. Connect to the internet to revoke a remote device.';
        if (errorEl) {
          errorEl.textContent = offlineMsg;
          errorEl.classList.remove('hidden');
        }
        announceStatus(offlineMsg, { politeness: 'assertive' });
        return;
      }
      Sound.click();
      try {
        await ledgerClient.run('revokeDevice', { targetUid, deviceId }, { queueOnNetworkError: false });
        if (deviceId) {
          const st = store.getState();
          if (st.devices && st.devices[deviceId]) {
            st.devices[deviceId].revoked = true;
          }
        }
        if (typeof walletService.removeMemberLocal === 'function') {
          walletService.removeMemberLocal(targetUid);
        }
        Sound.fanfare();
        announceStatus('Device revoked from household.', { politeness: 'polite' });
        store.notify(['parent_portal']);
      } catch (err) {
        Sound.hit();
        const errMsg = err?.message || 'Could not remove this device. Try again.';
        if (errorEl) {
          errorEl.textContent = errMsg;
          errorEl.classList.remove('hidden');
        }
        announceStatus(errMsg, { politeness: 'assertive' });
      }
    }, { armedLabel: 'Tap again to revoke', armedClass: 'bg-error/30 border-error text-error' });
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
      loadTabModule('voiceService', { notify: false })
        .then((voiceMod) => voiceMod.previewRexPersona(persona, `Rawr! Hi, I'm Rex! This is my ${persona.label} voice!`))
        .catch((err) => {
          reportError(err, { service: 'ParentPortalView', op: 'previewRexPersona' });
        });
    });
  });

  document.querySelectorAll('.bedtime-narrator-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const heroId = pill.getAttribute('data-bedtime-narrator-hero-id') || '';
      if (!heroId) return;
      const bedtimeNarratorMod = getLoadedTabModuleIfPresent('storyControls') || getLoadedTabModule('settings');
      bedtimeNarratorMod?.setSelectedBedtimeNarratorHeroId?.(heroId);
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  document.querySelectorAll('.bedtime-voice-select-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const petId = btn.getAttribute('data-bedtime-voice-pet-id') || '';
      const bedtimeNarratorMod = getLoadedTabModuleIfPresent('storyControls') || getLoadedTabModuleIfPresent('settings');
      const heroId = btn.getAttribute('data-bedtime-voice-hero-id') || bedtimeNarratorMod?.getSelectedBedtimeNarratorHeroId?.() || store.getState().selectedHero?.id || null;
      Sound.click();
      store.setBedtimeNarratorPetId(petId || null, heroId);
    });
  });

  // Listening to a story voice doesn't pick it: only tapping the voice card saves.
  const previewBtns = document.querySelectorAll('.bedtime-voice-preview-btn');
  const markPreview = (playingBtn) => previewBtns.forEach((btn) => {
    const playing = btn === playingBtn;
    btn.setAttribute('aria-pressed', playing ? 'true' : 'false');
    const label = btn.querySelector('[data-voice-preview-label]');
    if (label) label.textContent = playing ? 'Stop' : 'Hear it';
  });
  previewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const stopping = btn.getAttribute('aria-pressed') === 'true';
      markPreview(stopping ? null : btn);
      loadTabModule('storyAudio', { notify: false })
        .then((audio) => {
          if (stopping) return audio.stopStoryVoicePreview();
          const name = btn.getAttribute('data-voice-name') || 'Rex';
          return audio.previewStoryVoice(`Hi, I'm ${name}! Once upon a time, a little hero looked up at the stars.`, btn.getAttribute('data-bedtime-voice-preview'), {
            onEnded: () => markPreview(null)
          });
        })
        .catch((err) => {
          markPreview(null);
          reportError(err, { service: 'ParentPortalView', op: 'previewStoryVoice' });
        });
    });
  });

  // Companion Phrases Manager Listeners
  const addPhraseBtn = document.getElementById('parent-add-phrase-btn');
  const newPhraseInput = document.getElementById('parent-new-phrase-input');
  const newPhraseCat = document.getElementById('parent-new-phrase-category');
  const editPhraseInput = document.getElementById('parent-edit-phrase-input');
  bindDirtyFormFields('settings-phrases', [newPhraseInput, newPhraseCat, editPhraseInput]);
  const submitNewPhrase = () => {
    const val = (newPhraseInput?.value || '').trim();
    if (!val) return;
    Sound.coin?.();
    if (newPhraseInput) newPhraseInput.value = '';
    newPhraseDraftVersion += 1;
    clearParentPortalFormDirty('settings-phrases');
    store.addCompanionPhrase(val, newPhraseCat?.value || 'custom');
    store.notify(['parent_portal']);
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
      btn.innerHTML = `${renderIcon('sync', { className: 'text-sm animate-spin' })}<span>${escapeHtml(VOICE_COPY.DOWNLOADING_VOICES)}</span>`;
    }
    const show = (icon, label) => {
      if (btn && btn.isConnected) btn.innerHTML = `${renderIcon(icon, { className: 'text-sm' })}<span>${escapeHtml(label)}</span>`;
    };
    // Report what actually happened instead of a fixed "done" timer.
    loadTabModule('voiceService', { notify: false })
      .then((voiceMod) => voiceMod.prewarmPhrasesAudio(phrases, store.getActivePet?.()?.id || 'rex'))
      .then((count) => {
        if (count > 0) show('check_circle', `${count} voice line${count === 1 ? '' : 's'} ready`);
        else show('error', VOICE_COPY.NO_VOICES_TO_DOWNLOAD);
      })
      .catch(() => show('error', VOICE_COPY.DOWNLOAD_VOICES_FAILED));
  });

  attachTwoTapConfirm(document.getElementById('parent-reset-phrases-btn'), () => {
    Sound.click();
    editingCompanionPhraseId = null;
    newPhraseDraftVersion += 1;
    editPhraseDraftVersion += 1;
    clearParentPortalFormDirty('settings-phrases');
    store.resetCompanionPhrasesToDefault();
  }, { armedLabel: 'Tap again to reset' });

  document.querySelectorAll('.parent-preview-phrase-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rawText = btn.getAttribute('data-phrase-text') || '';
      if (!rawText) return;
      Sound.pop?.();
      const kidName = store.getSelectedHero?.()?.name || 'Little Hero';
      const activePetId = store.getActivePet?.()?.id || 'rex';
      loadTabModule('voiceService', { notify: false })
        .then((voiceMod) => voiceMod.speakCompanion(rawText.replace(/\{name\}/gi, kidName), activePetId))
        .catch((err) => {
          reportError(err, { service: 'ParentPortalView', op: 'previewCompanionPhrase' });
        });
    });
  });

  document.querySelectorAll('.parent-edit-phrase-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click();
      editingCompanionPhraseId = btn.getAttribute('data-phrase-id') || null;
      store.notify(['parent_portal']);
    });
  });

  document.getElementById('parent-cancel-edit-phrase-btn')?.addEventListener('click', () => {
    Sound.click();
    editingCompanionPhraseId = null;
    editPhraseDraftVersion += 1;
    clearParentPortalFormDirty('settings-phrases');
    store.notify(['parent_portal']);
  });

  const saveEditPhraseBtn = document.getElementById('parent-save-edit-phrase-btn');
  const commitPhraseEdit = () => {
    const id = saveEditPhraseBtn?.getAttribute('data-phrase-id') || editingCompanionPhraseId;
    const nextVal = (editPhraseInput?.value || '').trim();
    editingCompanionPhraseId = null;
    editPhraseDraftVersion += 1;
    clearParentPortalFormDirty('settings-phrases');
    if (id && nextVal) {
      Sound.coin?.();
      store.updateCompanionPhrase(id, nextVal);
    }
    store.notify(['parent_portal']);
  };
  saveEditPhraseBtn?.addEventListener('click', commitPhraseEdit);
  editPhraseInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitPhraseEdit();
    } else if (e.key === 'Escape') {
      editingCompanionPhraseId = null;
      editPhraseDraftVersion += 1;
      clearParentPortalFormDirty('settings-phrases');
      store.notify(['parent_portal']);
    }
  });

  document.querySelectorAll('.parent-delete-phrase-btn').forEach((btn) => {
    const phraseLabel = btn.getAttribute('aria-label') || 'Delete phrase';
    attachTwoTapConfirm(btn, () => {
      const id = btn.getAttribute('data-phrase-id');
      if (!id) return;
      Sound.click();
      if (editingCompanionPhraseId === id) editingCompanionPhraseId = null;
      if (!store.deleteCompanionPhrase(id)) store.notify(['parent_portal']); // nothing deleted (last phrase): put the button back
    }, {
      armedHtml: renderIcon('check', { className: 'text-sm text-red-400' }),
      armedTitle: 'Tap again to delete',
      armedAriaLabel: buildLabelInName('Confirm', phraseLabel)
    });
  });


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
      loadTabModule('voiceService', { notify: false })
        .then((voiceMod) => voiceMod.speakCompanion(`Rex voice check with my ${persona.label} voice! Can you hear me?`, 'rex', openLive))
        .catch(openLive);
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
      store.notify(['parent_portal']);
    });
  }

  const deferredRefreshBtn = document.getElementById('parent-portal-deferred-refresh-btn');
  if (deferredRefreshBtn) {
    deferredRefreshBtn.addEventListener('click', () => {
      Sound.click();
      deferredBackgroundRender = false;
      clearAllParentPortalDirtyForms();
      syncDeferredBannerDom();
      store.notify(['parent_portal']);
    });
  }

  document.querySelectorAll('.admin-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const domain = btn.getAttribute('data-admin-domain');
      const tab = btn.getAttribute('data-admin-tab');
      clearTransientTabDirtyForms();
      if (domain) {
        activeAdminDomain = domain;
        activeAdminTab = tab || (LEGACY_TAB_MAP[domain]?.subTab || 'approvals');
      } else if (tab) {
        setActiveAdminTab(tab);
      }
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  const householdDevicesToggle = document.getElementById('admin-household-devices-toggle');
  if (householdDevicesToggle) {
    householdDevicesToggle.addEventListener('click', () => {
      isHouseholdDevicesExpanded = !isHouseholdDevicesExpanded;
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const selectSubTab = (subTab) => {
    if (!subTab) return;
    clearTransientTabDirtyForms();
    setActiveAdminTab(subTab);
    Sound.click();
    store.notify(['parent_portal']);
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
      setActiveAdminTab('security');
      Sound.click();
      store.notify(['parent_portal']);
      setTimeout(() => {
        const input = document.getElementById('parent-setting-pin-input');
        if (input) {
          input.scrollIntoView?.({ behavior: getScrollBehavior(), block: 'center' });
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
      resetAddKidDrafts();
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const quickSetupRoutinesBtn = document.getElementById('quick-setup-routines-btn');
  if (quickSetupRoutinesBtn) {
    quickSetupRoutinesBtn.addEventListener('click', () => {
      setActiveAdminTab('tasks');
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  bindTabModuleRetryButtons();

  if (activeAdminTab === 'story') getLoadedTabModule('storyControls')?.bindStoryControlsTab();
  // Story looks saved before the picture check existed are checked once (the Story Controls tab lists any to redraw).
  checkStoryLooksOnce();
  if (activeAdminTab === 'meals') getLoadedTabModule('mealPlanner')?.bindMealPlannerTab();
  if (activeAdminTab === 'rex' || activeAdminTab === 'tasks' || activeAdminTab === 'security') {
    getLoadedTabModule('settings')?.bindSettingsTab({ flashFeedback, savedLabel });
  }
  if (activeAdminTab === 'reports') getLoadedTabModule('weeklyReportCard')?.bindWeeklyReportCard();
  if (activeAdminTab === 'screentime') getLoadedTabModule('tabletInternet')?.bindTabletInternetCard();

  // Safety & Screen Time -> Troubleshooting (single Clear Pending recovery button)
  const settingsClearPendingBtn = document.getElementById('admin-settings-clear-pending-btn');
  if (settingsClearPendingBtn) attachTwoTapConfirm(settingsClearPendingBtn, () => store.clearAllPendingApprovals());

  const approveAllBtn = document.getElementById('admin-approve-all-btn');
  if (approveAllBtn) {
    attachTwoTapConfirm(approveAllBtn, () => {
      store.approveAllPendingRequests();
    }, {
      armedLabel: () => {
        const count = (store.getState().pendingApprovals || []).length;
        return count > 0 ? `Tap again to approve all (${count})` : 'Tap again to approve all';
      },
      armedClass: 'bg-primary-container text-on-primary-container border-primary'
    });
  }

  document.querySelectorAll('.admin-approve-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-approve-id');
      store.approveParentRequest(id);
    });
  });

  document.querySelectorAll('.admin-reject-btn').forEach((btn) => {
    const id = btn.getAttribute('data-reject-id');
    attachTwoTapConfirm(btn, () => {
      store.rejectParentRequest(id);
    }, {
      armedLabel: 'Confirm reject & claw back',
      armedTitle: 'Tap again to reject this request and claw back rewards',
      armedClass: 'bg-error-container! text-on-error-container! border-error!',
      armedAnnouncement: 'Reject and claw back rewards armed. Activate again to confirm, or press Cancel or Escape.'
    });
  });

  // ACTION INBOX: Photo Proof Zoom Modal Listeners
  document.querySelectorAll('.admin-proof-thumb').forEach((thumb) => {
    thumb.addEventListener('click', (e) => {
      e.stopPropagation();
      zoomedProofPhotoUrl = thumb.getAttribute('data-full-img');
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  const zoomCloseBtn = document.getElementById('admin-proof-zoom-close-btn');
  if (zoomCloseBtn) {
    zoomCloseBtn.addEventListener('click', () => {
      zoomedProofPhotoUrl = null;
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const zoomDismissBtn = document.getElementById('admin-proof-zoom-dismiss-btn');
  if (zoomDismissBtn) {
    zoomDismissBtn.addEventListener('click', () => {
      zoomedProofPhotoUrl = null;
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const zoomBackdrop = document.getElementById('admin-proof-zoom-backdrop');
  if (zoomBackdrop) {
    zoomBackdrop.addEventListener('click', (e) => {
      if (e.target === zoomBackdrop) {
        zoomedProofPhotoUrl = null;
        Sound.click();
        store.notify(['parent_portal']);
      }
    });
  }

  // SCREEN TIME BANK: Multi-Kid Pills
  document.querySelectorAll('.screentime-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      selectedScreenTimeKidId = pill.getAttribute('data-screentime-kid');
      Sound.click();
      store.notify(['parent_portal']);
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
  const bedtimeStart = document.getElementById('household-bedtime-start');
  const bedtimeEnd = document.getElementById('household-bedtime-end');
  const bedtimeOff = document.getElementById('household-bedtime-off');
  bedtimeOff?.addEventListener('change', () => {
    for (const input of [bedtimeStart, bedtimeEnd]) {
      if (!input) continue;
      input.disabled = bedtimeOff.checked;
      input.classList.toggle('opacity-50', bedtimeOff.checked);
    }
  });

  const saveScreenTimeSettingsBtn = document.getElementById('screentime-save-settings-btn');
  if (saveScreenTimeSettingsBtn) {
    saveScreenTimeSettingsBtn.addEventListener('click', async () => {
      const rateSelect = document.getElementById('screentime-rate-select');
      const capSelect = document.getElementById('screentime-cap-select');
      const lockoutMsgInput = document.getElementById('screentime-lockout-msg');
      const bedtime = bedtimeStart && bedtimeEnd && bedtimeOff
        ? { enabled: !bedtimeOff.checked, start: bedtimeStart.value, end: bedtimeEnd.value }
        : store.bedtime;
      if (!bedtime.start || !bedtime.end || bedtime.start === bedtime.end) {
        flashFeedback('screentime-save-feedback', 'Pick two different times for bedtime.', { error: true });
        return;
      }

      // The store validates every value (rate 1/2/3/5, cap 0-240, 1-160 char message).
      store.updateScreenTimeSettings(selectedScreenTimeKidId, {
        screenTimeRate: rateSelect ? rateSelect.value : 2,
        dailyMaxScreenTime: capSelect ? capSelect.value : 60,
        screenTimeLockMessage: lockoutMsgInput ? lockoutMsgInput.value : ''
      });
      if (bedtimeText(bedtime) !== bedtimeText(store.bedtime)) {
        try {
          await saveBedtime(store, ledgerClient, bedtime);
        } catch (err) {
          reportError(err, { service: 'ParentPortalView', op: 'saveBedtime' });
          flashFeedback('screentime-save-feedback', "Bedtime wasn't saved. Check your internet, or unlock the panel again, then retry.", { error: true });
          return;
        }
      }
      // Bedtime is also when the kids' tablet internet turns off (Pi-hole): push it to the Pi.
      getLoadedTabModuleIfPresent('tabletInternet')?.refreshTabletInternetCard();

      Sound.fanfare();
      flashFeedback('screentime-save-feedback', `✓ Screen Time Policy ${savedLabel()}`);
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Multi-Kid Pills (kept in sync with Insights child filter)
  document.querySelectorAll('.report-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const nextKidId = pill.getAttribute('data-report-kid') || 'all';
      selectedReportKidId = nextKidId;
      selectedAnalyticsKidId = nextKidId;
      selectedLedgerPage = 1;
      currentDevelopmentalReport = null;
      reportRegenerationError = '';
      steeringSaveFeedback = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  });
  preserveScrollBarPosition('report-kid-pill-bar');

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Week Selector
  const reportWeekSelect = document.getElementById('report-week-select');
  if (reportWeekSelect) {
    reportWeekSelect.addEventListener('change', (e) => {
      selectedReportWeekOffset = Number(e.target.value);
      currentDevelopmentalReport = null;
      reportRegenerationError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Regenerate with Gemini
  const triggerReportRegeneration = async (e) => {
    if (isControlBusy(e?.currentTarget) || isLoadingReport) return;
    isLoadingReport = true;
    Sound.click();
    announceStatus('Regenerating weekly report...', { politeness: 'polite' });
    store.notify(['parent_portal']);

    try {
      const state = store.getState();
      const hero = selectedReportKidId === 'all' ? null : state.heroes.find(h => h.id === selectedReportKidId);
      const reportPetId = String(hero?.activePetId || '1');
      const { aiDevelopmentalReportService } = await loadTabModule('developmentalReport', { notify: false });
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
      reportRegenerationError = '';
      Sound.fanfare();
      announceStatus('Weekly report updated.', { politeness: 'polite' });
    } catch (err) {
      reportRegenerationError = err?.message || 'Could not regenerate the weekly report right now. Please try again.';
      reportError(err, { service: 'ParentPortalView', op: 'regenerateWeeklyReport' });
      Sound.hit();
      announceStatus(reportRegenerationError, { politeness: 'assertive' });
    } finally {
      isLoadingReport = false;
      store.notify(['parent_portal']);
    }
  };

  const reportRegenerateBtn = document.getElementById('report-regenerate-btn');
  if (reportRegenerateBtn) {
    reportRegenerateBtn.addEventListener('click', triggerReportRegeneration);
  }
  const reportRegenerateRetryBtn = document.getElementById('report-regenerate-retry-btn');
  if (reportRegenerateRetryBtn) {
    reportRegenerateRetryBtn.addEventListener('click', triggerReportRegeneration);
  }

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: One-tap Add Recommended Reward to Hero Shop
  const reportAddRewardBtn = document.getElementById('report-add-reward-btn');
  if (reportAddRewardBtn) {
    reportAddRewardBtn.addEventListener('click', () => {
      const title = reportAddRewardBtn.getAttribute('data-reward-title');
      const heroId = reportAddRewardBtn.getAttribute('data-reward-hero-id') || (selectedReportKidId !== 'all' ? selectedReportKidId : null);
      if (addRecommendedRewardToShopOnce(title, heroId)) {
        store.notify(['parent_portal']);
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
      const devReportMod = getLoadedTabModuleIfPresent('developmentalReport');
      if (devReportMod?.aiDevelopmentalReportService) {
        devReportMod.aiDevelopmentalReportService.clearCachedReports(reportHero.id);
      }
      currentDevelopmentalReport = null;
      await syncHeroCompanionRules(reportHero.id);
      steeringSaveFeedback = `✓ Applied ${formatFocusHabitLabel(slug)} for ${reportHero.name}`;
      announceStatus(steeringSaveFeedback, { politeness: 'polite' });
      store.notify(['parent_portal']);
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
      draft.dirty = true;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify(['parent_portal']);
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
      draft.dirty = true;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify(['parent_portal']);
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
      draft.dirty = true;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify(['parent_portal']);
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
      draft.dirty = true;
      steeringSaveFeedback = '';
      Sound.click();
      store.notify(['parent_portal']);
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
    draft.dirty = true;
    input.value = '';
    clearParentPortalFormDirty('steering-interest');
    steeringSaveFeedback = '';
    Sound.click();
    store.notify(['parent_portal']);
  };

  const steeringAddInterestInput = document.getElementById('steering-add-interest-input');
  if (steeringAddInterestInput) {
    steeringAddInterestInput.addEventListener('input', () => {
      markParentPortalFormDirty('steering-interest', Boolean(steeringAddInterestInput.value.trim()));
    });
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
      steeringDraftsByHeroId.delete(reportHero.id);
      clearParentPortalFormDirty('steering-interest');
      store.editHero(reportHero.id, patch);
      store.updateHeroProfile(reportHero.id, patch);
      const devReportMod = getLoadedTabModuleIfPresent('developmentalReport');
      if (devReportMod?.aiDevelopmentalReportService) {
        devReportMod.aiDevelopmentalReportService.clearCachedReports(reportHero.id);
      }
      currentDevelopmentalReport = null;
      const syncRes = await syncHeroCompanionRules(reportHero.id);
      steeringSaveFeedback = syncRes?.status === 'success'
        ? `✓ Synced ${reportHero.name}'s Journey`
        : `✓ Saved ${reportHero.name}'s Journey (${savedLabel()})`;
      announceStatus(steeringSaveFeedback, { politeness: 'polite' });
      store.notify(['parent_portal']);
    });
  }

  // AI Story Look (Parent-gated character sheet generator & vision QA check)
  document.querySelectorAll('[data-story-sheet-draw]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const heroId = btn.getAttribute('data-story-sheet-hero-id');
      const state = store.getState();
      const hero = (state.heroes || []).find((h) => h.id === heroId) || state.selectedHero;
      if (!hero) return;
      const st = getParentStorySheetState(hero.id);
      if (st.drawing) return;
      Sound.click();
      st.drawing = true;
      st.failed = false;
      st.checkFailed = false;
      store.notify(['parent_portal']);
      let image = null;
      try {
        const [sheetMod, lookMod] = await Promise.all([
          loadTabModule('characterSheet', { notify: false }),
          loadTabModule('storySheetLook', { notify: false })
        ]);
        const look = lookMod.heroSheetLook(hero, lookMod.storyPetFor(hero));
        image = await sheetMod.ensureCharacterSheet(look, { redraw: Boolean(sheetMod.getCharacterSheet(look)) });
      } catch (err) {
        reportError(err, { service: 'ParentPortalView', op: 'drawStorySheet' });
      }
      st.drawing = false;
      st.failed = !image;
      if (image) Sound.fanfare();
      store.notify(['parent_portal']);
    });
  });

  document.querySelectorAll('[data-story-sheet-check]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const heroId = btn.getAttribute('data-story-sheet-hero-id');
      const state = store.getState();
      const hero = (state.heroes || []).find((h) => h.id === heroId) || state.selectedHero;
      if (!hero) return;
      const st = getParentStorySheetState(hero.id);
      if (st.checking || st.drawing) return;
      Sound.click();
      st.checking = true;
      st.checkFailed = false;
      store.notify(['parent_portal']);
      let check = null;
      try {
        const [sheetMod, lookMod] = await Promise.all([
          loadTabModule('characterSheet', { notify: false }),
          loadTabModule('storySheetLook', { notify: false })
        ]);
        check = await sheetMod.checkCharacterSheet(lookMod.heroSheetLook(hero, lookMod.storyPetFor(hero)), { force: true });
      } catch (err) {
        reportError(err, { service: 'ParentPortalView', op: 'checkStorySheet' });
      }
      st.checking = false;
      st.checkFailed = !check;
      store.notify(['parent_portal']);
    });
  });

  // 4-PILLAR AI DEVELOPMENTAL REPORTS: Print / Export
  const reportPrintBtn = document.getElementById('report-print-btn');
  if (reportPrintBtn) {
    reportPrintBtn.addEventListener('click', () => {
      Sound.click();
      window.print();
    });
  }

  // TASKS TAB - Form "Assign to Kids" Chips (in-place DOM update to preserve typed draft fields)
  const syncNewTaskHeroChipUI = () => {
    const heroesNow = store.getState().heroes || [];
    const validIds = heroesNow.map((h) => h.id).filter(Boolean);
    const validSet = new Set(validIds);
    const selected = newTaskHeroIds.filter((id) => validSet.has(id));
    const isAll = selected.length === 0 || (validIds.length > 0 && selected.length >= validIds.length);
    const baseClass = 'new-task-hero-chip min-h-[40px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer';
    const activeClass = `${baseClass} bg-primary text-on-primary border border-primary shadow-xs`;
    const inactiveClass = `${baseClass} bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40`;
    const heroById = new Map(heroesNow.map((h) => [h.id, h]));

    document.querySelectorAll('.new-task-hero-chip').forEach((chip) => {
      const chipId = chip.getAttribute('data-new-task-hero-id');
      const pressed = chipId === 'all' ? isAll : (!isAll && selected.includes(chipId));
      const label = chipId === 'all' ? 'All Kids' : formatTaskHeroLabel(heroById.get(chipId));
      chip.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      chip.className = pressed ? activeClass : inactiveClass;
      chip.innerHTML = `${pressed ? renderIcon('check', { className: 'text-base' }) : ''}<span>${escapeHtml(label)}</span>`;
    });
  };

  document.querySelectorAll('.new-task-hero-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      Sound.click();
      const clickedId = chip.getAttribute('data-new-task-hero-id');
      const allHeroIds = (store.getState().heroes || []).map((h) => h.id).filter(Boolean);
      newTaskHeroIds = computeNextTaskHeroSelection(newTaskHeroIds, clickedId, allHeroIds);
      markParentPortalFormDirty('add-task', true);
      syncNewTaskHeroChipUI();
    });
  });

  // TASKS TAB - Create Task
  const createTaskBtn = document.getElementById('admin-create-task-btn');
  const newTaskTitleInput = document.getElementById('new-task-title');
  const newTaskTitleError = document.getElementById('new-task-title-error');
  bindDirtyFormFields('add-task', [
    newTaskTitleInput,
    document.getElementById('new-task-zone'),
    document.getElementById('new-task-time'),
    document.getElementById('new-task-school-days'),
    document.getElementById('new-task-tokens'),
    document.getElementById('new-task-points'),
    document.getElementById('new-task-desc'),
    document.getElementById('new-task-icon')
  ]);
  if (newTaskTitleInput && newTaskTitleError) {
    newTaskTitleInput.addEventListener('input', () => {
      setFieldError(newTaskTitleInput, newTaskTitleError, '');
    });
  }
  if (createTaskBtn) {
    createTaskBtn.addEventListener('click', () => {
      const titleInput = document.getElementById('new-task-title');
      const titleError = document.getElementById('new-task-title-error');
      const title = titleInput?.value;
      const zone = document.getElementById('new-task-zone')?.value;
      const time = document.getElementById('new-task-time')?.value;
      const tokens = document.getElementById('new-task-tokens')?.value;
      const points = document.getElementById('new-task-points')?.value;
      const desc = document.getElementById('new-task-desc')?.value;
      const icon = document.getElementById('new-task-icon')?.value;
      const schoolDaysOnly = document.getElementById('new-task-school-days')?.checked === true;

      if (!title || !title.trim()) {
        setFieldError(titleInput, titleError, 'Type a task title first.');
        titleInput?.focus?.();
        return;
      }

      setFieldError(titleInput, titleError, '');
      const selectedHeroIds = newTaskHeroIds.length > 0 ? [...newTaskHeroIds] : undefined;
      newTaskHeroIds = [];
      clearParentPortalFormDirty('add-task');
      store.addNewTask({
        title: title.trim(),
        zone: zone || 'Task Forest',
        timeWindow: time || 'Daily',
        coins: tokens || 25,
        points: points || 10,
        desc: desc || '',
        icon: icon || 'checklist',
        schoolDaysOnly,
        heroIds: selectedHeroIds
      });
      store.notify(['parent_portal']);
    });
  }

  // TASKS TAB - Child Filter Bar
  document.querySelectorAll('.admin-task-filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      Sound.click();
      activeTaskFilterHeroId = pill.getAttribute('data-task-filter-hero') || 'all';
      store.notify(['parent_portal']);
    });
  });

  // TASKS TAB - Inline Task Card Assignment Chips
  document.querySelectorAll('.admin-task-hero-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      Sound.click();
      const taskId = chip.getAttribute('data-task-assign-id');
      const zone = chip.getAttribute('data-task-assign-zone') || 'Task Forest';
      const clickedHeroId = chip.getAttribute('data-task-hero-id');
      const currentState = store.getState();
      const allHeroIds = (currentState.heroes || []).map((h) => h.id).filter(Boolean);
      const list = zone === 'Habit Islands' ? currentState.habitIslands : currentState.taskForest;
      const task = (Array.isArray(list) ? list : []).find((t) => t && t.id === taskId);
      if (!task) return;
      const nextHeroIds = computeNextTaskHeroSelection(task.heroIds || [], clickedHeroId, allHeroIds);
      store.setTaskHeroIds(taskId, zone, nextHeroIds);
    });
  });

  document.querySelectorAll('.admin-school-days-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      Sound.click();
      store.setTaskSchoolDaysOnly(btn.getAttribute('data-school-days-task-id'), btn.getAttribute('data-school-days-zone'), btn.getAttribute('data-school-days-on') !== '1');
    });
  });

  document.querySelectorAll('.admin-delete-task-btn').forEach((btn) => {
    const id = btn.getAttribute('data-delete-task-id');
    const zone = btn.getAttribute('data-delete-task-zone');
    const getPendingCount = () => {
      const list = store.getState().pendingApprovals;
      return Array.isArray(list) ? list.filter((r) => r && r.taskId === id).length : 0;
    };
    const buildLabel = () => {
      const count = getPendingCount();
      return count > 0 ? `Confirm delete (${count} pending)` : 'Confirm';
    };
    attachTwoTapConfirm(btn, () => {
      store.deleteTask(id, zone);
    }, {
      armedHtml: () => `<span>${escapeHtml(buildLabel())}</span>`,
      armedTitle: () => {
        const count = getPendingCount();
        return count > 0 ? `Tap again to delete (${count} pending)` : 'Tap again to delete';
      },
      armedAriaLabel: () => buildLabel(),
      armedAnnouncement: () => {
        const count = getPendingCount();
        return count > 0
          ? `Delete armed (${count} pending child ${count === 1 ? 'request' : 'requests'} will also be removed). Activate again to confirm, or press Cancel or Escape.`
          : 'Action armed. Activate again to confirm, or press Cancel or Escape.';
      },
      armedClass: ARMED_DELETE_PILL_CLASS
    });
  });

  const syncRateToLedger = (id, habit, chore) => {
    if (walletService.isLegacyLedger()) return Promise.resolve();
    const calls = [];
    if (id === 'toothbrush_adventure_battle') {
      const ps = store.getState().parentSettings || {};
      calls.push(
        ledgerClient.run('saveRewardRule', {
          ruleId: 'toothbrush_battle',
          activityType: 'toothbrush_battle',
          autoTokens: Number(ps.toothbrushBattleTokens) || 0,
          pendingGoldPoints: Number(ps.toothbrushBattlePoints) || 0,
          requiresApproval: true,
          active: true
        })
      );
      return Promise.all(calls);
    }
    if (habit) {
      calls.push(
        ledgerClient.run('saveRewardRule', {
          ruleId: `habit:${habit.id}`,
          activityType: 'habit',
          autoTokens: Number(habit.coins) || 0,
          autoXp: Number(habit.xp) || 0,
          autoSparks: Number(habit.sparks) || 0,
          pendingGoldPoints: Number(habit.points) || 0,
          requiresApproval: true,
          active: true
        })
      );
    }
    if (chore) {
      calls.push(
        ledgerClient.run('saveRewardRule', {
          ruleId: `task:${chore.id}`,
          activityType: 'task',
          autoTokens: Number(chore.coins) || 0,
          autoXp: Number(chore.xp) || 0,
          autoSparks: Number(chore.sparks) || 0,
          pendingGoldPoints: Number(chore.points) || 0,
          requiresApproval: true,
          active: true
        })
      );
    }
    return Promise.all(calls);
  };

  const setRewardRateFeedbackDom = (taskId, { saving = false, error = null, inputEl = null } = {}) => {
    const feedbackEl =
      document.getElementById(getTaskRateFeedbackId(taskId)) ||
      Array.from(document.querySelectorAll('.task-rate-feedback'))
        .find((el) => el.getAttribute('data-task-rate-feedback') === taskId);
    const taskInputs = Array.from(document.querySelectorAll('.task-tokens-input, .task-points-input'))
      .filter((el) => el.getAttribute('data-task-id') === taskId);

    if (saving) {
      for (const el of taskInputs) {
        setFieldError(el, null, '');
      }
      if (feedbackEl) {
        feedbackEl.textContent = 'Saving reward rate…';
        feedbackEl.className = 'task-rate-feedback text-[11px] font-bold text-on-surface-variant';
        feedbackEl.removeAttribute?.('role');
      }
    } else if (error) {
      const targetInput = inputEl || taskInputs[0] || null;
      setFieldError(targetInput, feedbackEl, error);
      if (feedbackEl) {
        feedbackEl.className = 'task-rate-feedback text-[11px] font-bold text-rose-300';
        feedbackEl.removeAttribute?.('role');
      }
    } else {
      for (const el of taskInputs) {
        setFieldError(el, feedbackEl, '');
      }
      if (taskInputs.length === 0) {
        setFieldError(inputEl, feedbackEl, '');
      }
      if (feedbackEl) {
        feedbackEl.className = 'task-rate-feedback hidden text-[11px] font-bold';
        feedbackEl.removeAttribute?.('role');
      }
    }
  };

  const handleRewardRateChange = (input, field) => (e) => {
    const id = input.getAttribute('data-task-id');
    if (isControlBusy(input) || rewardRateSaving.has(id)) return;
    const settingKey = field === 'coins' ? 'toothbrushBattleTokens' : 'toothbrushBattlePoints';
    const currentState = store.getState();
    const habit = (currentState.habitIslands || []).find((h) => h.id === id);
    const chore = (currentState.taskForest || []).find((t) => t.id === id);

    // Snapshot previous values before mutating local state
    const prevHabitVal = habit ? habit[field] : undefined;
    const prevChoreVal = chore ? chore[field] : undefined;
    const prevSettingVal = id === 'toothbrush_adventure_battle'
      ? currentState.parentSettings?.[settingKey]
      : undefined;
    const prevDisplayVal = id === 'toothbrush_adventure_battle' && prevSettingVal !== undefined
      ? prevSettingVal
      : (habit ? (habit[field] || 0) : (chore ? (chore[field] || 0) : 0));

    const val = Math.max(0, parseInt(e.target.value, 10) || 0);
    e.target.value = val;

    if (habit) habit[field] = val;
    if (chore) chore[field] = val;
    if (id === 'toothbrush_adventure_battle') {
      store.updateParentSettings({ [settingKey]: val });
    } else {
      store.saveState();
    }

    if (walletService.isLegacyLedger()) {
      return;
    }

    rewardRateErrors.delete(id);
    rewardRateSaving.add(id);
    setControlBusy(input, true, { isInput: true });
    setRewardRateFeedbackDom(id, { saving: true, inputEl: input });
    announceStatus('Saving reward rate...', { politeness: 'polite' });

    syncRateToLedger(id, habit, chore)
      .then(() => {
        rewardRateSaving.delete(id);
        rewardRateErrors.delete(id);
        setControlBusy(input, false, { isInput: true });
        setRewardRateFeedbackDom(id, { inputEl: input });
        announceStatus('Reward rate saved.', { politeness: 'polite' });
      })
      .catch((err) => {
        console.warn('[ParentPortal] saveRewardRule error:', err?.message || err);
        rewardRateSaving.delete(id);
        const rollbackMessage = 'Could not save this reward rate right now. Restored the previous value.';
        rewardRateErrors.set(id, rollbackMessage);

        const latestState = store.getState();
        const latestHabit = (latestState.habitIslands || []).find((h) => h.id === id) || habit;
        const latestChore = (latestState.taskForest || []).find((t) => t.id === id) || chore;
        if (latestHabit) latestHabit[field] = prevHabitVal;
        if (latestChore) latestChore[field] = prevChoreVal;
        if (id === 'toothbrush_adventure_battle') {
          store.updateParentSettings({
            [settingKey]: prevSettingVal !== undefined ? prevSettingVal : prevDisplayVal
          });
        } else {
          store.saveState();
        }

        input.value = String(prevDisplayVal);
        setControlBusy(input, false, { isInput: true });
        setRewardRateFeedbackDom(id, { error: rollbackMessage, inputEl: input });
        announceStatus(rollbackMessage, { politeness: 'assertive' });
      });
  };

  document.querySelectorAll('.task-tokens-input').forEach((input) => {
    input.addEventListener('change', handleRewardRateChange(input, 'coins'));
  });

  document.querySelectorAll('.task-points-input').forEach((input) => {
    input.addEventListener('change', handleRewardRateChange(input, 'points'));
  });

  // REWARDS TAB - Form "Available For" Chips (in-place DOM update to preserve typed draft fields)
  const syncNewRewardHeroChipUI = () => {
    const heroesNow = store.getState().heroes || [];
    const validIds = heroesNow.map((h) => h.id).filter(Boolean);
    const validSet = new Set(validIds);
    const selected = newRewardHeroIds.filter((id) => validSet.has(id));
    const isAll = selected.length === 0 || (validIds.length > 0 && selected.length >= validIds.length);
    const baseClass = 'new-reward-hero-chip min-h-[40px] px-3.5 py-2 rounded-full text-xs font-headline font-black inline-flex items-center gap-1.5 transition-colors cursor-pointer';
    const activeClass = `${baseClass} bg-primary text-on-primary border border-primary shadow-xs`;
    const inactiveClass = `${baseClass} bg-surface-container-high border border-surface-container-highest text-on-surface-variant hover:text-inverse-surface hover:border-primary/40`;
    const heroById = new Map(heroesNow.map((h) => [h.id, h]));

    document.querySelectorAll('.new-reward-hero-chip').forEach((chip) => {
      const chipId = chip.getAttribute('data-new-reward-hero-id');
      const pressed = chipId === 'all' ? isAll : (!isAll && selected.includes(chipId));
      const label = chipId === 'all' ? 'All Kids' : formatTaskHeroLabel(heroById.get(chipId));
      chip.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      chip.className = pressed ? activeClass : inactiveClass;
      chip.innerHTML = `${pressed ? renderIcon('check', { className: 'text-base' }) : ''}<span>${escapeHtml(label)}</span>`;
    });
  };

  document.querySelectorAll('.new-reward-hero-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      Sound.click();
      const clickedId = chip.getAttribute('data-new-reward-hero-id');
      const allHeroIds = (store.getState().heroes || []).map((h) => h.id).filter(Boolean);
      newRewardHeroIds = computeNextTaskHeroSelection(newRewardHeroIds, clickedId, allHeroIds);
      markParentPortalFormDirty('add-reward', true);
      syncNewRewardHeroChipUI();
    });
  });

  // REWARDS TAB - Create Real-Life Reward
  const createRewardBtn = document.getElementById('admin-create-reward-btn');
  const newRewardTitleInput = document.getElementById('new-reward-title');
  const newRewardTitleError = document.getElementById('new-reward-title-error');
  bindDirtyFormFields('add-reward', [
    newRewardTitleInput,
    document.getElementById('new-reward-cost'),
    document.getElementById('new-reward-category'),
    document.getElementById('new-reward-desc'),
    document.getElementById('new-reward-icon')
  ]);
  if (newRewardTitleInput && newRewardTitleError) {
    newRewardTitleInput.addEventListener('input', () => {
      setFieldError(newRewardTitleInput, newRewardTitleError, '');
    });
  }
  if (createRewardBtn) {
    createRewardBtn.addEventListener('click', () => {
      const titleInput = document.getElementById('new-reward-title');
      const titleError = document.getElementById('new-reward-title-error');
      const title = titleInput?.value;
      const cost = document.getElementById('new-reward-cost')?.value;
      const category = document.getElementById('new-reward-category')?.value;
      const desc = document.getElementById('new-reward-desc')?.value;
      const icon = document.getElementById('new-reward-icon')?.value;

      if (!title || !title.trim()) {
        setFieldError(titleInput, titleError, 'Type a reward title first.');
        titleInput?.focus?.();
        return;
      }

      setFieldError(titleInput, titleError, '');
      const selectedHeroIds = newRewardHeroIds.length > 0 ? [...newRewardHeroIds] : undefined;
      newRewardHeroIds = [];
      clearParentPortalFormDirty('add-reward');
      store.addNewRealLifeReward({
        title: title.trim(),
        costPoints: cost || 50,
        category: category || 'Experience',
        desc: desc || '',
        icon: icon || 'card_giftcard',
        heroIds: selectedHeroIds
      });
      store.notify(['parent_portal']);
    });
  }

  // REWARDS TAB - Child Filter Bar
  document.querySelectorAll('.admin-reward-filter-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      Sound.click();
      activeRewardFilterHeroId = pill.getAttribute('data-reward-filter-hero') || 'all';
      store.notify(['parent_portal']);
    });
  });

  // REWARDS TAB - Inline Reward Card Assignment Chips
  document.querySelectorAll('.admin-reward-hero-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      Sound.click();
      const rewardId = chip.getAttribute('data-reward-assign-id');
      const clickedHeroId = chip.getAttribute('data-reward-hero-id');
      const currentState = store.getState();
      const allHeroIds = (currentState.heroes || []).map((h) => h.id).filter(Boolean);
      const reward = (currentState.realLifeRewards || []).find((r) => r && r.id === rewardId);
      if (!reward) return;
      const nextHeroIds = computeNextTaskHeroSelection(reward.heroIds || [], clickedHeroId, allHeroIds);
      store.setRealLifeRewardHeroIds(rewardId, nextHeroIds);
    });
  });

  document.querySelectorAll('.admin-delete-reward-btn').forEach((btn) => {
    const id = btn.getAttribute('data-delete-reward-id');
    const getPendingCount = () => {
      const list = store.getState().pendingApprovals;
      return Array.isArray(list) ? list.filter((r) => r && r.rewardId === id).length : 0;
    };
    const buildLabel = () => {
      const count = getPendingCount();
      return count > 0 ? `Confirm delete (${count} pending)` : 'Confirm';
    };
    attachTwoTapConfirm(btn, () => {
      store.deleteRealLifeReward(id);
    }, {
      armedHtml: () => `<span>${escapeHtml(buildLabel())}</span>`,
      armedTitle: () => {
        const count = getPendingCount();
        return count > 0 ? `Tap again to delete (${count} pending)` : 'Tap again to delete';
      },
      armedAriaLabel: () => buildLabel(),
      armedAnnouncement: () => {
        const count = getPendingCount();
        return count > 0
          ? `Delete armed (${count} pending child ${count === 1 ? 'request' : 'requests'} will also be removed). Activate again to confirm, or press Cancel or Escape.`
          : 'Action armed. Activate again to confirm, or press Cancel or Escape.';
      },
      armedClass: ARMED_DELETE_PILL_CLASS
    });
  });

  // REWARDS & DIGITAL SHOP - Per-item Auto-Save + Filtered Catalog
  const updatePricingCardStatusDom = (kind, id, status, inputEl = null) => {
    const key = getPricingFeedbackKey(kind, id);
    if (status) pricingCardStatus.set(key, status);
    else pricingCardStatus.delete(key);

    const feedbackId = getPricingFeedbackId(kind, id);
    const feedbackEl =
      document.getElementById(feedbackId) ||
      Array.from(document.querySelectorAll('.pricing-card-status'))
        .find((el) => el.getAttribute('data-pricing-feedback-key') === key);

    if (feedbackEl) {
      const { colorClass, html } = getPricingStatusMarkup(status);
      feedbackEl.className = `pricing-card-status flex items-center gap-1.5 pt-2.5 border-t border-surface-container-highest/60 text-xs font-bold ${colorClass}`;
      feedbackEl.innerHTML = html;
    }

    if (inputEl) {
      if (status?.state === 'error') {
        inputEl.setAttribute('aria-invalid', 'true');
        inputEl.setAttribute('aria-describedby', feedbackId);
        inputEl.classList?.add?.('border-error');
      } else {
        inputEl.removeAttribute?.('aria-invalid');
        if (inputEl.getAttribute?.('aria-describedby') === feedbackId) {
          inputEl.removeAttribute?.('aria-describedby');
        }
        inputEl.classList?.remove?.('border-error');
      }
    }
  };

  const runPricingAutoSave = ({
    kind,
    id,
    field = null,
    inputEl,
    prevValue,
    rollbackState,
    persist,
    savingAnnouncement = 'Saving price...',
    savedAnnouncement = 'Saved.',
    fallbackError = 'Could not save right now. Restored the previous value.'
  }) => {
    if (isControlBusy(inputEl)) return;
    setControlBusy(inputEl, true, { isInput: true });
    updatePricingCardStatusDom(kind, id, { state: 'saving', field }, inputEl);
    announceStatus(savingAnnouncement, { politeness: 'polite' });

    const handleFailure = (message) => {
      if (typeof rollbackState === 'function') {
        rollbackState();
      }
      if (inputEl) {
        inputEl.value = String(prevValue);
      }
      setControlBusy(inputEl, false, { isInput: true });
      const msg = message || fallbackError;
      updatePricingCardStatusDom(kind, id, { state: 'error', field, message: msg }, inputEl);
      announceStatus(msg, { politeness: 'assertive' });
    };

    const handleSuccess = () => {
      setControlBusy(inputEl, false, { isInput: true });
      updatePricingCardStatusDom(kind, id, { state: 'saved', field }, inputEl);
      announceStatus(savedAnnouncement, { politeness: 'polite' });
    };

    try {
      const result = persist();
      if (result && typeof result.then === 'function') {
        result
          .then((resolved) => {
            if (resolved && (resolved.ok === false || resolved.success === false)) {
              handleFailure(resolved.error);
            } else {
              handleSuccess();
            }
          })
          .catch((err) => {
            reportError(err, { service: 'ParentPortalView', op: `pricingAutoSave.${kind}` });
            handleFailure(fallbackError);
          });
      } else if (result && result.ok === false) {
        handleFailure(result.error);
      } else {
        handleSuccess();
      }
    } catch (err) {
      reportError(err, { service: 'ParentPortalView', op: `pricingAutoSave.${kind}` });
      handleFailure(fallbackError);
    }
  };

  const bindPricingAutoSaveListeners = (root = document) => {
    if (!root || typeof root.querySelectorAll !== 'function') return;

    root.querySelectorAll('[data-pricing-reallife-id]').forEach((input) => {
      if (input._pricingBound) return;
      input._pricingBound = true;
      input.addEventListener('change', (e) => {
        const id = input.getAttribute('data-pricing-reallife-id');
        const currentState = store.getState();
        const reward = (currentState.realLifeRewards || []).find((r) => r && r.id === id);
        if (!reward) return;
        const prevVal = reward.costPoints;
        const raw = String(e.target.value ?? '').trim();
        const parsed = Number(raw);
        if (!raw || !Number.isInteger(parsed) || parsed < 1) {
          input.value = String(prevVal);
          const msg = 'Gold Points must be at least 1. Restored the previous value.';
          updatePricingCardStatusDom('reallife', id, { state: 'error', message: msg }, input);
          announceStatus(msg, { politeness: 'assertive' });
          return;
        }
        input.value = String(parsed);
        runPricingAutoSave({
          kind: 'reallife',
          id,
          inputEl: input,
          prevValue: prevVal,
          rollbackState: () => {
            const latest = (store.getState().realLifeRewards || []).find((r) => r && r.id === id);
            if (latest) {
              latest.costPoints = prevVal;
              store.saveState(false, true);
            }
          },
          persist: () => store.updateRealLifeRewardPrice(id, parsed),
          savingAnnouncement: `Saving ${reward.title || 'reward'} price...`,
          savedAnnouncement: `${reward.title || 'Reward'} price saved.`
        });
      });
    });

    root.querySelectorAll('[data-pricing-digital-id]').forEach((input) => {
      if (input._pricingBound) return;
      input._pricingBound = true;
      input.addEventListener('change', (e) => {
        const id = input.getAttribute('data-pricing-digital-id');
        const currentState = store.getState();
        const gear = (currentState.digitalGear || []).find((g) => g && g.id === id);
        if (!gear) return;
        const prevVal = gear.costCoins;
        const raw = String(e.target.value ?? '').trim();
        const parsed = Number(raw);
        if (!raw || !Number.isInteger(parsed) || parsed < 1 || parsed > 5000) {
          input.value = String(prevVal);
          const msg = 'Coins must be between 1 and 5000. Restored the previous value.';
          updatePricingCardStatusDom('digital', id, { state: 'error', field: 'costCoins', message: msg }, input);
          announceStatus(msg, { politeness: 'assertive' });
          return;
        }
        input.value = String(parsed);
        runPricingAutoSave({
          kind: 'digital',
          id,
          field: 'costCoins',
          inputEl: input,
          prevValue: prevVal,
          rollbackState: () => {
            const latest = (store.getState().digitalGear || []).find((g) => g && g.id === id);
            if (latest) {
              latest.costCoins = prevVal;
              store.saveState(false, true);
            }
          },
          persist: () => store.updateDigitalGearPricing(id, { costCoins: parsed }),
          savingAnnouncement: `Saving ${gear.title || 'gear'} price...`,
          savedAnnouncement: `${gear.title || 'Gear'} price saved.`
        });
      });
    });

    root.querySelectorAll('[data-statbonus-digital-id]').forEach((input) => {
      if (input._pricingBound) return;
      input._pricingBound = true;
      input.addEventListener('change', (e) => {
        const id = input.getAttribute('data-statbonus-digital-id');
        const currentState = store.getState();
        const gear = (currentState.digitalGear || []).find((g) => g && g.id === id);
        if (!gear) return;
        const prevVal = gear.statBonusPercent !== undefined ? gear.statBonusPercent : 15;
        const raw = String(e.target.value ?? '').trim();
        const parsed = Number(raw);
        if (!raw || !Number.isInteger(parsed) || parsed < 0 || parsed > 200) {
          input.value = String(prevVal);
          const msg = 'Stat bonus must be between 0% and 200%. Restored the previous value.';
          updatePricingCardStatusDom('digital', id, { state: 'error', field: 'statBonusPercent', message: msg }, input);
          announceStatus(msg, { politeness: 'assertive' });
          return;
        }
        input.value = String(parsed);
        runPricingAutoSave({
          kind: 'digital',
          id,
          field: 'statBonusPercent',
          inputEl: input,
          prevValue: prevVal,
          rollbackState: () => {
            const latest = (store.getState().digitalGear || []).find((g) => g && g.id === id);
            if (latest) {
              latest.statBonusPercent = prevVal;
              store.saveState(false, true);
            }
          },
          persist: () => store.updateDigitalGearPricing(id, { statBonusPercent: parsed }),
          savingAnnouncement: `Saving ${gear.title || 'gear'} stat bonus...`,
          savedAnnouncement: `${gear.title || 'Gear'} stat bonus saved.`
        });
      });
    });

    root.querySelectorAll('[data-statbonus-type-id]').forEach((select) => {
      if (select._pricingBound) return;
      select._pricingBound = true;
      select.addEventListener('change', (e) => {
        const id = select.getAttribute('data-statbonus-type-id');
        const currentState = store.getState();
        const gear = (currentState.digitalGear || []).find((g) => g && g.id === id);
        if (!gear) return;
        const prevVal = gear.statBonusType || 'coin_boost';
        const nextVal = String(e.target.value || '').trim();
        if (!VALID_STAT_BONUS_TYPES.has(nextVal)) {
          select.value = prevVal;
          const msg = 'Choose a valid bonus benefit. Restored the previous value.';
          updatePricingCardStatusDom('digital', id, { state: 'error', field: 'statBonusType', message: msg }, select);
          announceStatus(msg, { politeness: 'assertive' });
          return;
        }
        runPricingAutoSave({
          kind: 'digital',
          id,
          field: 'statBonusType',
          inputEl: select,
          prevValue: prevVal,
          rollbackState: () => {
            const latest = (store.getState().digitalGear || []).find((g) => g && g.id === id);
            if (latest) {
              latest.statBonusType = prevVal;
              store.saveState(false, true);
            }
          },
          persist: () => store.updateDigitalGearPricing(id, { statBonusType: nextVal }),
          savingAnnouncement: `Saving ${gear.title || 'gear'} bonus benefit...`,
          savedAnnouncement: `${gear.title || 'Gear'} bonus benefit saved.`
        });
      });
    });

    root.querySelectorAll('[data-pricing-theme-id]').forEach((input) => {
      if (input._pricingBound) return;
      input._pricingBound = true;
      input.addEventListener('change', (e) => {
        const id = input.getAttribute('data-pricing-theme-id');
        const currentState = store.getState();
        const theme = (currentState.profileThemes || []).find((t) => t && t.id === id);
        if (!theme) return;
        const prevVal = theme.costCoins;
        const raw = String(e.target.value ?? '').trim();
        const parsed = Number(raw);
        if (!raw || !Number.isInteger(parsed) || parsed < 1) {
          input.value = String(prevVal);
          const msg = 'Theme price must be at least 1. Restored the previous value.';
          updatePricingCardStatusDom('theme', id, { state: 'error', message: msg }, input);
          announceStatus(msg, { politeness: 'assertive' });
          return;
        }
        input.value = String(parsed);
        runPricingAutoSave({
          kind: 'theme',
          id,
          inputEl: input,
          prevValue: prevVal,
          rollbackState: () => {
            const latest = (store.getState().profileThemes || []).find((t) => t && t.id === id);
            if (latest) {
              latest.costCoins = prevVal;
              store.saveState(false, true);
            }
          },
          persist: () => store.updateProfileThemePrice(id, parsed),
          savingAnnouncement: `Saving ${theme.name || 'theme'} price...`,
          savedAnnouncement: `${theme.name || 'Theme'} price saved.`
        });
      });
    });
  };

  bindPricingAutoSaveListeners(document);

  const refreshPricingCatalogInPlace = () => {
    const currentState = store.getState();
    const digitalGearNow = currentState.digitalGear || [];
    const profileThemesNow = currentState.profileThemes || [];
    const { orderedGearCategories, effectiveCategory } = buildPricingCategoryMeta(digitalGearNow, profileThemesNow);

    const activePillClass = 'pricing-category-pill min-h-[44px] px-4 py-2 rounded-full text-xs font-headline font-black transition-colors cursor-pointer bg-secondary text-on-secondary shadow-xs';
    const inactivePillClass = 'pricing-category-pill min-h-[44px] px-4 py-2 rounded-full text-xs font-headline font-black transition-colors cursor-pointer bg-surface-container-low border border-surface-container-highest text-on-surface-variant hover:bg-surface-container-high hover:text-inverse-surface';
    document.querySelectorAll('.pricing-category-pill').forEach((pill) => {
      const cat = pill.getAttribute('data-pricing-category');
      const isActive = cat === effectiveCategory;
      pill.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      pill.className = isActive ? activePillClass : inactivePillClass;
    });

    const clearBtn = document.getElementById('pricing-catalog-search-clear');
    if (clearBtn) {
      if (pricingSearchQuery.trim()) {
        clearBtn.classList?.remove?.('hidden');
        clearBtn.classList?.add?.('flex');
      } else {
        clearBtn.classList?.add?.('hidden');
        clearBtn.classList?.remove?.('flex');
      }
    }

    const resultsEl = document.getElementById('pricing-catalog-results');
    if (resultsEl) {
      resultsEl.innerHTML = renderDigitalShopCatalogResults({
        digitalGear: digitalGearNow,
        profileThemes: profileThemesNow,
        orderedGearCategories,
        effectiveCategory,
        query: pricingSearchQuery
      });
      bindPricingAutoSaveListeners(resultsEl);
      const searchAllBtn = document.getElementById('pricing-search-all-btn');
      if (searchAllBtn) {
        searchAllBtn.addEventListener('click', () => {
          Sound.click();
          activePricingCategory = 'all';
          pricingCategoryPinnedByUser = true;
          refreshPricingCatalogInPlace();
        });
      }
    }
  };

  const pricingSearchInput = document.getElementById('pricing-catalog-search');
  if (pricingSearchInput) {
    pricingSearchInput.addEventListener('input', (e) => {
      pricingSearchQuery = String(e.target.value || '');
      refreshPricingCatalogInPlace();
    });
  }

  const pricingSearchClearBtn = document.getElementById('pricing-catalog-search-clear');
  if (pricingSearchClearBtn) {
    pricingSearchClearBtn.addEventListener('click', () => {
      Sound.click();
      pricingSearchQuery = '';
      if (pricingSearchInput) {
        pricingSearchInput.value = '';
        pricingSearchInput.focus?.();
      }
      refreshPricingCatalogInPlace();
    });
  }

  document.querySelectorAll('.pricing-category-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      Sound.click();
      activePricingCategory = pill.getAttribute('data-pricing-category') || 'Weapons';
      pricingCategoryPinnedByUser = true;
      refreshPricingCatalogInPlace();
    });
  });

  const initialSearchAllBtn = document.getElementById('pricing-search-all-btn');
  if (initialSearchAllBtn) {
    initialSearchAllBtn.addEventListener('click', () => {
      Sound.click();
      activePricingCategory = 'all';
      pricingCategoryPinnedByUser = true;
      refreshPricingCatalogInPlace();
    });
  }

  // KID MANAGEMENT LISTENERS
  const openAddKidBtn = document.getElementById('admin-open-add-kid-btn');
  if (openAddKidBtn) {
    openAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = true;
      resetAddKidDrafts();
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const closeAddKidBtn = document.getElementById('add-kid-modal-close-btn');
  if (closeAddKidBtn) {
    closeAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = false;
      addKidPhotoError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const cancelAddKidBtn = document.getElementById('add-kid-cancel-btn');
  if (cancelAddKidBtn) {
    cancelAddKidBtn.addEventListener('click', () => {
      isAddKidModalOpen = false;
      addKidPhotoError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const addKidBackdrop = document.getElementById('add-kid-modal-backdrop');
  if (addKidBackdrop) {
    addKidBackdrop.addEventListener('click', (e) => {
      if (e.target === addKidBackdrop) {
        isAddKidModalOpen = false;
        addKidPhotoError = '';
        store.notify(['parent_portal']);
      }
    });
  }

  const addKidPhotoErrorDismissBtn = document.getElementById('add-kid-photo-error-dismiss-btn');
  if (addKidPhotoErrorDismissBtn) {
    addKidPhotoErrorDismissBtn.addEventListener('click', () => {
      addKidPhotoError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  document.querySelectorAll('.new-kid-avatar-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedAvatarUrl = KID_AVATARS.find((avatar) => avatar.id === btn.getAttribute('data-avatar-id'))?.url || KID_AVATARS[0].url;
      const hadError = Boolean(addKidPhotoError);
      addKidPhotoError = '';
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
      if (hadError) store.notify(['parent_portal']);
    });
  });

  bindFileUploadTriggers();
  const newKidPhotoInput = document.getElementById('new-kid-photo-input');
  if (newKidPhotoInput) {
    newKidPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await processProfilePhoto(file);
        selectedAvatarUrl = dataUrl;
        const hadError = Boolean(addKidPhotoError);
        addKidPhotoError = '';
        const avatarInput = document.getElementById('new-kid-avatar-val');
        if (avatarInput) avatarInput.value = dataUrl;
        const preview = document.getElementById('new-kid-avatar-preview');
        if (preview) preview.src = safeImageUrl(dataUrl, KID_AVATARS[0].url);
        document.querySelectorAll('.new-kid-avatar-choice').forEach((b) => {
          b.classList.remove('border-primary', 'bg-primary/20', 'scale-102', 'ring-2', 'ring-primary');
          b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
        });
        Sound.fanfare();
        if (hadError) store.notify(['parent_portal']);
      } catch (err) {
        addKidPhotoError = err?.message || 'Unable to upload photo.';
        if (e.target) e.target.value = '';
        Sound.hit();
        announceStatus(addKidPhotoError, { politeness: 'assertive' });
        store.notify(['parent_portal']);
      }
    });
  }

  const newKidNameInput = document.getElementById('new-kid-name');
  if (newKidNameInput) {
    newKidNameInput.addEventListener('input', (e) => {
      addKidNameDraft = e.target.value;
      if (newKidNameInput.getAttribute?.('aria-invalid') === 'true') {
        setFieldError(newKidNameInput, document.getElementById('new-kid-name-error'), '');
      }
    });
  }

  const newKidRoleInput = document.getElementById('new-kid-role');
  if (newKidRoleInput) {
    newKidRoleInput.addEventListener('input', (e) => {
      addKidRoleDraft = e.target.value;
    });
  }

  const newKidCoinsInput = document.getElementById('new-kid-coins');
  if (newKidCoinsInput) {
    newKidCoinsInput.addEventListener('input', (e) => {
      addKidCoinsDraft = e.target.value;
    });
  }

  const newKidPointsInput = document.getElementById('new-kid-points');
  if (newKidPointsInput) {
    newKidPointsInput.addEventListener('input', (e) => {
      addKidPointsDraft = e.target.value;
    });
  }

  if (isAddKidModalOpen) {
    getLoadedTabModule('heroPersonalization')?.attachHeroPersonalizationPanelListeners({
      idPrefix: 'add-kid',
      draft: addKidPersonalizationDraft,
      onChange: () => store.notify(['parent_portal'])
    });
  }

  const submitAddKidBtn = document.getElementById('add-kid-submit-btn');
  if (submitAddKidBtn) {
    submitAddKidBtn.addEventListener('click', () => {
      const name = document.getElementById('new-kid-name')?.value ?? addKidNameDraft;
      const role = document.getElementById('new-kid-role')?.value ?? addKidRoleDraft;
      const avatar = safeImageUrl(document.getElementById('new-kid-avatar-val')?.value || selectedAvatarUrl, KID_AVATARS[0].url);
      const diff = addKidPersonalizationDraft.gameDifficulty || 'medium';
      const readingLevel = sanitizeReadingLevel(
        addKidPersonalizationDraft.readingLevel,
        mapDifficultyToReadingLevel(diff)
      );
      const focusHabits = sanitizeFocusHabits(addKidPersonalizationDraft.focusHabits);
      const interests = sanitizeInterests(addKidPersonalizationDraft.interests);
      const coins = parseInt(document.getElementById('new-kid-coins')?.value || addKidCoinsDraft || '50', 10);
      const points = parseInt(document.getElementById('new-kid-points')?.value || addKidPointsDraft || '0', 10);

      if (!name || !name.trim()) {
        const input = document.getElementById('new-kid-name');
        const errEl = document.getElementById('new-kid-name-error');
        setFieldError(input, errEl, "Please enter your child's name.");
        if (input) {
          input.focus();
        }
        return;
      }

      setFieldError(document.getElementById('new-kid-name'), document.getElementById('new-kid-name-error'), '');

      store.addHero({
        name: name.trim(),
        role: role ? role.trim() : 'Dragon Explorer',
        avatar,
        gameDifficulty: diff,
        readingLevel,
        focusHabits,
        interests,
        hasCompletedOnboarding: true,
        coins,
        points,
        onboardingStage: 'first_quest',
        switchToHero: false
      });

      isAddKidModalOpen = false;
      resetAddKidDrafts();
      store.notify(['parent_portal']);
    });
  }

  // EDIT KID
  document.querySelectorAll('.admin-edit-kid-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const kidId = btn.getAttribute('data-kid-id');
      const kid = store.getState().heroes.find((h) => h.id === kidId);
      if (kid) {
        editingKid = createEditingKidDraft(kid);
        editKidPhotoError = '';
        editKidReturnView = null;
        editKidInterestDraft = '';
        Sound.click();
        store.notify(['parent_portal']);
      }
    });
  });

  const closeEditKidBtn = document.getElementById('edit-kid-modal-close-btn');
  if (closeEditKidBtn) {
    closeEditKidBtn.addEventListener('click', () => {
      Sound.click();
      closeEditKidModal();
    });
  }

  const cancelEditKidBtn = document.getElementById('edit-kid-cancel-btn');
  if (cancelEditKidBtn) {
    cancelEditKidBtn.addEventListener('click', () => {
      Sound.click();
      closeEditKidModal();
    });
  }

  const editKidBackdrop = document.getElementById('edit-kid-modal-backdrop');
  if (editKidBackdrop) {
    editKidBackdrop.addEventListener('click', (e) => {
      if (e.target === editKidBackdrop) {
        closeEditKidModal();
      }
    });
  }

  const editKidPhotoErrorDismissBtn = document.getElementById('edit-kid-photo-error-dismiss-btn');
  if (editKidPhotoErrorDismissBtn) {
    editKidPhotoErrorDismissBtn.addEventListener('click', () => {
      editKidPhotoError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  document.querySelectorAll('.edit-kid-avatar-choice').forEach((btn) => {
    btn.addEventListener('click', () => {
      const url = KID_AVATARS.find((avatar) => avatar.id === btn.getAttribute('data-avatar-id'))?.url || KID_AVATARS[0].url;
      if (editingKid) editingKid.avatar = url;
      const hadError = Boolean(editKidPhotoError);
      editKidPhotoError = '';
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
      if (hadError) store.notify(['parent_portal']);
    });
  });

  bindFileUploadTriggers();
  const editKidPhotoInput = document.getElementById('edit-kid-photo-input');
  if (editKidPhotoInput && editingKid) {
    editKidPhotoInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const dataUrl = await processProfilePhoto(file);
        editingKid.avatar = dataUrl;
        const hadError = Boolean(editKidPhotoError);
        editKidPhotoError = '';
        const avatarInput = document.getElementById('edit-kid-avatar-val');
        if (avatarInput) avatarInput.value = dataUrl;
        const preview = document.getElementById('edit-kid-avatar-preview');
        if (preview) preview.src = safeImageUrl(dataUrl, KID_AVATARS[0].url);
        document.querySelectorAll('.edit-kid-avatar-choice').forEach((b) => {
          b.classList.remove('border-secondary', 'bg-secondary/20', 'scale-102', 'ring-2', 'ring-secondary');
          b.classList.add('border-surface-container-highest', 'bg-surface-container-high');
        });
        Sound.fanfare();
        if (hadError) store.notify(['parent_portal']);
      } catch (err) {
        syncEditKidDraftFromDom();
        editKidPhotoError = err?.message || 'Unable to upload photo.';
        if (e.target) e.target.value = '';
        Sound.hit();
        announceStatus(editKidPhotoError, { politeness: 'assertive' });
        store.notify(['parent_portal']);
      }
    });
  }

  const bindEditKidField = (id, key) => {
    const el = document.getElementById(id);
    if (!el || !editingKid) return;
    const syncField = () => {
      if (!editingKid) return;
      editingKid[key] = el.value;
      markParentPortalFormDirty('edit-kid', true);
    };
    el.addEventListener('input', syncField);
    el.addEventListener('change', syncField);
  };
  bindEditKidField('edit-kid-name', 'name');
  bindEditKidField('edit-kid-role', 'role');
  bindEditKidField('edit-kid-level', 'level');
  bindEditKidField('edit-kid-coins', 'coins');
  bindEditKidField('edit-kid-points', 'points');

  document.querySelectorAll('input[name="edit-kid-diff"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      if (editingKid) {
        editingKid.gameDifficulty = input.value;
        markParentPortalFormDirty('edit-kid', true);
      }
      document.querySelectorAll('.edit-diff-choice-label').forEach((l) => {
        l.classList.remove('border-primary', 'bg-primary/20', 'text-primary', 'border-secondary', 'bg-secondary/20', 'text-secondary', 'border-error', 'bg-error/20', 'text-error');
        l.classList.add('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      });
      const label = input.closest?.('.edit-diff-choice-label') || input.parentElement;
      if (label?.classList) {
        if (input.value === 'easy') label.classList.add('border-primary', 'bg-primary/20', 'text-primary');
        else if (input.value === 'hard') label.classList.add('border-error', 'bg-error/20', 'text-error');
        else label.classList.add('border-secondary', 'bg-secondary/20', 'text-secondary');
        label.classList.remove('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      }
      Sound.click();
    });
  });

  document.querySelectorAll('input[name="edit-kid-reading"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      document.querySelectorAll('.edit-reading-choice-label').forEach((l) => {
        l.classList.remove('border-primary', 'bg-primary/20', 'text-primary');
        l.classList.add('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      });
      const label = input.closest?.('.edit-reading-choice-label') || input.parentElement;
      if (editingKid) {
        editingKid.readingLevel = sanitizeReadingLevel(input.value);
        markParentPortalFormDirty('edit-kid', true);
      }
      if (label?.classList) {
        label.classList.add('border-primary', 'bg-primary/20', 'text-primary');
        label.classList.remove('border-surface-container-highest', 'bg-surface-container-high', 'text-on-surface-variant');
      }
      Sound.click();
    });
  });

  document.querySelectorAll('.edit-kid-habit-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      if (!editingKid) return;
      syncEditKidDraftFromDom();
      const slug = chip.getAttribute('data-edit-habit');
      if (!slug) return;
      const cur = sanitizeFocusHabits(editingKid.focusHabits);
      if (cur.includes(slug)) {
        editingKid.focusHabits = cur.filter((h) => h !== slug);
      } else if (cur.length < MAX_HERO_FOCUS_HABITS) {
        editingKid.focusHabits = sanitizeFocusHabits([...cur, slug]);
      }
      markParentPortalFormDirty('edit-kid', true);
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  document.querySelectorAll('.edit-kid-remove-interest-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!editingKid) return;
      syncEditKidDraftFromDom();
      const tag = btn.getAttribute('data-interest');
      editingKid.interests = sanitizeInterests(editingKid.interests).filter((t) => t !== tag);
      markParentPortalFormDirty('edit-kid', true);
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  const addEditKidInterestFromInput = () => {
    if (!editingKid) return;
    syncEditKidDraftFromDom();
    const input = document.getElementById('edit-kid-add-interest-input');
    if (!input) return;
    const clean = sanitizeInterestTag(input.value);
    if (!clean) return;
    editingKid.interests = sanitizeInterests([...sanitizeInterests(editingKid.interests), clean]);
    input.value = '';
    editKidInterestDraft = '';
    markParentPortalFormDirty('edit-kid', true);
    Sound.click();
    store.notify(['parent_portal']);
  };

  const editKidAddInterestInput = document.getElementById('edit-kid-add-interest-input');
  if (editKidAddInterestInput) {
    const syncInterestDraft = () => {
      editKidInterestDraft = editKidAddInterestInput.value;
      markParentPortalFormDirty('edit-kid', true);
    };
    editKidAddInterestInput.addEventListener('input', syncInterestDraft);
    editKidAddInterestInput.addEventListener('change', syncInterestDraft);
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
      syncEditKidDraftFromDom();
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
      steeringDraftsByHeroId.delete(targetHeroId);

      closeEditKidModal();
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
        store.notify(['parent_portal']);
      }
    });
  });

  const closeDeleteKidBtn = document.getElementById('delete-kid-cancel-btn');
  if (closeDeleteKidBtn) {
    closeDeleteKidBtn.addEventListener('click', () => {
      deletingKid = null;
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const deleteKidBackdrop = document.getElementById('delete-kid-modal-backdrop');
  if (deleteKidBackdrop) {
    deleteKidBackdrop.addEventListener('click', (e) => {
      if (e.target === deleteKidBackdrop) {
        deletingKid = null;
        store.notify(['parent_portal']);
      }
    });
  }

  const confirmDeleteKidBtn = document.getElementById('delete-kid-confirm-btn');
  if (confirmDeleteKidBtn && deletingKid) {
    confirmDeleteKidBtn.addEventListener('click', () => {
      store.deleteHero(deletingKid.id);
      deletingKid = null;
      store.notify(['parent_portal']);
    });
  }

  // SWITCH HERO
  document.querySelectorAll('.admin-switch-hero-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const heroId = btn.getAttribute('data-switch-hero-id');
      store.switchHero(heroId);
      store.notify(['parent_portal']);
    });
  });

  // CREATE NEW HOUSEHOLD
  const openNewHouseholdBtn = document.getElementById('admin-create-household-btn');
  if (openNewHouseholdBtn) {
    openNewHouseholdBtn.addEventListener('click', () => {
      isNewHouseholdModalOpen = true;
      isCreatingNewHousehold = false;
      newHouseholdDraftName = store.getState().household?.name || 'The Hero Family';
      newHouseholdError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const closeNewHouseholdBtn = document.getElementById('new-household-close-btn');
  if (closeNewHouseholdBtn) {
    closeNewHouseholdBtn.addEventListener('click', () => {
      if (isCreatingNewHousehold) return;
      isNewHouseholdModalOpen = false;
      newHouseholdError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const cancelNewHouseholdBtn = document.getElementById('new-household-cancel-btn');
  if (cancelNewHouseholdBtn) {
    cancelNewHouseholdBtn.addEventListener('click', () => {
      if (isCreatingNewHousehold) return;
      isNewHouseholdModalOpen = false;
      newHouseholdError = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const newHouseholdBackdrop = document.getElementById('new-household-modal-backdrop');
  if (newHouseholdBackdrop) {
    newHouseholdBackdrop.addEventListener('click', (e) => {
      if (e.target === newHouseholdBackdrop && !isCreatingNewHousehold) {
        isNewHouseholdModalOpen = false;
        newHouseholdError = '';
        store.notify(['parent_portal']);
      }
    });
  }

  const submitNewHouseholdBtn = document.getElementById('new-household-submit-btn');
  if (submitNewHouseholdBtn) {
    submitNewHouseholdBtn.addEventListener('click', async () => {
      if (isCreatingNewHousehold) return;
      const name = (document.getElementById('new-household-name-input')?.value || '').trim() || 'The Hero Family';
      newHouseholdDraftName = name;
      isCreatingNewHousehold = true;
      newHouseholdError = '';
      Sound.click();
      store.notify(['parent_portal']);

      try {
        const res = await store.createNewHousehold(name);
        if (res?.persistentLinkError) {
          newHouseholdError = `Household "${res.householdName}" created (${res.syncCode}), but cloud account linking failed: ${res.persistentLinkError}`;
        } else {
          isNewHouseholdModalOpen = false;
          newHouseholdError = '';
          if (res?.offline) {
            store.showReward(
              'Household Created Offline',
              `"${res.householdName}" (${res.syncCode}) was created locally. Cloud linking will complete when you're back online.`,
              0,
              0
            );
          }
        }
      } catch (err) {
        console.warn('Failed to create new household:', err);
        newHouseholdError = err?.message || 'Could not create household right now. Please try again.';
      } finally {
        isCreatingNewHousehold = false;
        store.notify(['parent_portal']);
      }
    });
  }

  const adminRetryCloudLinkBtn = document.getElementById('admin-retry-cloud-link-btn');
  if (adminRetryCloudLinkBtn) {
    adminRetryCloudLinkBtn.addEventListener('click', async () => {
      if (isRetryingAdminCloudLink) return;
      const linkService = store.persistentLinkService || persistentLink;
      if (!linkService || typeof linkService.retryPendingCloudLink !== 'function') return;
      Sound.click();
      isRetryingAdminCloudLink = true;
      store.notify(['parent_portal']);
      try {
        await linkService.retryPendingCloudLink({ force: true });
      } catch (err) {
        console.warn('Could not retry cloud link from ParentPortalView:', err);
      } finally {
        isRetryingAdminCloudLink = false;
        store.notify(['parent_portal']);
      }
    });
  }

  // SYNC NOW (REAL-TIME DATA PULL & VERIFICATION)
  const syncNowBtn = document.getElementById('admin-sync-now-btn');
  const syncNowRetryBtn = document.getElementById('admin-sync-now-retry-btn');
  const runCloudSyncNow = async (e) => {
    if (isControlBusy(e?.currentTarget) || syncNowStatus === 'verifying') return;
    if (syncNowResetTimer) {
      clearTimeout(syncNowResetTimer);
      syncNowResetTimer = null;
    }
    syncNowStatus = 'verifying';
    syncNowSuccessMessage = '';
    const activeBtn = document.getElementById('admin-sync-now-btn') || syncNowBtn;
    if (activeBtn) {
      setControlBusy(activeBtn, true);
      activeBtn.innerHTML = `
        ${renderIcon('sync', { className: 'text-sm animate-spin' })}
        <span>Verifying...</span>
      `;
    }
    const activeRetryBtn = document.getElementById('admin-sync-now-retry-btn') || syncNowRetryBtn;
    if (activeRetryBtn) {
      setControlBusy(activeRetryBtn, true);
    }
    announceStatus('Verifying cloud sync...', { politeness: 'polite' });
    store.notify(['parent_portal']);
    try {
      const res = await firestoreSync.syncNow({ force: true });

      if (res && res.verified) {
        syncNowStatus = 'verified';
        syncNowError = '';
        Sound.fanfare();
        const householdLabel = res.code ? `${res.householdName || 'Household'} (${res.code})` : (res.householdName || 'Household');
        const kidCount = Array.isArray(res.kids) ? res.kids.length : Number(res.kidCount || 0);
        const kidsSummary = `${kidCount} ${kidCount === 1 ? 'kid' : 'kids'} synced`;
        const deviceCount = Number(res.deviceCount || 1);
        const deviceSummary = `${deviceCount} ${deviceCount === 1 ? 'device' : 'devices'} connected.`;
        syncNowSuccessMessage = `${householdLabel} · ${kidsSummary} · ${deviceSummary}`;
        announceStatus(`Cloud sync verified. ${syncNowSuccessMessage}`, { politeness: 'polite' });
        store.showNotice?.({
          title: 'Cloud Sync Verified!',
          message: syncNowSuccessMessage,
          tone: 'success',
          icon: 'check_circle'
        });
        syncNowResetTimer = setTimeout(() => {
          syncNowStatus = 'idle';
          syncNowResetTimer = null;
          store.notify(['cloud']);
        }, 3000);
      } else {
        syncNowStatus = 'error';
        syncNowError = res?.error || res?.message || 'Local mode active.';
        Sound.hit();
        announceStatus(syncNowError, { politeness: 'assertive' });
        store.showNotice?.({
          title: 'Cloud Sync Note',
          message: syncNowError,
          tone: 'warning',
          icon: 'shield'
        });
      }
    } catch (err) {
      syncNowStatus = 'error';
      syncNowError = err?.message || 'Could not verify cloud sync right now. Please try again.';
      reportError(err, { service: 'ParentPortalView', op: 'syncNow' });
      Sound.hit();
      announceStatus(syncNowError, { politeness: 'assertive' });
    } finally {
      const btnAfter = document.getElementById('admin-sync-now-btn') || syncNowBtn;
      if (btnAfter) {
        setControlBusy(btnAfter, false);
        if (syncNowStatus === 'verified') {
          btnAfter.innerHTML = `
            ${renderIcon('check_circle', { className: 'text-sm text-primary' })}
            <span>Verified In Sync!</span>
          `;
        } else {
          btnAfter.innerHTML = `
            ${renderIcon('sync', { className: 'text-sm' })}
            <span>Sync Now</span>
          `;
        }
      }
      store.notify(['parent_portal']);
    }
  };
  if (syncNowBtn) {
    syncNowBtn.addEventListener('click', runCloudSyncNow);
  }
  if (syncNowRetryBtn) {
    syncNowRetryBtn.addEventListener('click', runCloudSyncNow);
  }

  // LINK / DEVICE SYNC — focus & expand unified Household & Devices hub
  const linkHouseholdBtn = document.getElementById('admin-link-household-btn');
  if (linkHouseholdBtn) {
    linkHouseholdBtn.addEventListener('click', () => {
      Sound.click();
      focusHouseholdDevicesHub();
    });
  }

  // COPY SYNC CODE
  const copySyncCodeBtn = document.getElementById('admin-copy-sync-code-btn');
  if (copySyncCodeBtn) {
    copySyncCodeBtn.addEventListener('click', () => {
      const code = usableHouseholdCode(store.getState().household?.syncCode);
      if (!code) {
        Sound.hit();
        announceStatus('This device has no household code yet. Create or join a household first.', { politeness: 'polite' });
        return;
      }
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        reportError(new Error('Clipboard API unavailable'), { service: 'ParentPortalView', op: 'copyHouseholdCode' });
        Sound.hit();
        announceStatus('Could not copy household code automatically', { politeness: 'polite' });
        return;
      }
      Promise.resolve(clipboard.writeText(code))
        .then(() => {
          Sound.fanfare();
          const label = copySyncCodeBtn.querySelector?.('[data-copy-label]') || copySyncCodeBtn;
          label.textContent = 'Copied!';
          announceStatus('Household code copied', { politeness: 'polite' });
          setTimeout(() => {
            label.textContent = 'Copy Code';
          }, 1500);
        })
        .catch((err) => {
          reportError(err, { service: 'ParentPortalView', op: 'copyHouseholdCode' });
          Sound.hit();
          announceStatus('Could not copy household code automatically', { politeness: 'polite' });
        });
    });
  }

  // SWITCH OR CREATE HOUSEHOLD DISCLOSURE TOGGLE
  const switchToggleBtn = document.getElementById('admin-household-switch-toggle');
  if (switchToggleBtn) {
    switchToggleBtn.addEventListener('click', () => {
      isHouseholdSwitchDisclosureOpen = !isHouseholdSwitchDisclosureOpen;
      if (!isHouseholdSwitchDisclosureOpen) {
        clearParentPortalFormDirty('join-household');
      }
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  // JOIN ANOTHER HOUSEHOLD (two-tap confirm for destructive household switch)
  const joinHouseholdCodeInput = document.getElementById('admin-join-household-input');
  const joinHouseholdInviteInput = document.getElementById('admin-join-invite-input');
  bindDirtyFormFields('join-household', [joinHouseholdCodeInput, joinHouseholdInviteInput]);
  if (typeof joinHouseholdCodeInput?.addEventListener === 'function') {
    joinHouseholdCodeInput.addEventListener('input', () => {
      joinHouseholdCodeDraft = joinHouseholdCodeInput.value || '';
    });
  }
  if (typeof joinHouseholdInviteInput?.addEventListener === 'function') {
    joinHouseholdInviteInput.addEventListener('input', () => {
      joinHouseholdInviteDraft = joinHouseholdInviteInput.value || '';
    });
  }
  const joinHouseholdHubBtn = document.getElementById('admin-join-household-btn');
  if (joinHouseholdHubBtn) {
    attachTwoTapConfirm(joinHouseholdHubBtn, async () => {
      if (isJoiningHouseholdHub) return;
      const codeInput = document.getElementById('admin-join-household-input');
      const inviteInput = document.getElementById('admin-join-invite-input');
      joinHouseholdCodeDraft = codeInput?.value ?? joinHouseholdCodeDraft;
      joinHouseholdInviteDraft = inviteInput?.value ?? joinHouseholdInviteDraft;
      const code = String(joinHouseholdCodeDraft || '').trim().toUpperCase();
      const inviteToken = String(joinHouseholdInviteDraft || '').trim();
      if (!code) {
        Sound.hit();
        hubJoinFeedback = { error: 'Please enter a household sync code.', status: '' };
        announceStatus(hubJoinFeedback.error, { politeness: 'assertive' });
        store.notify(['parent_portal']);
        return;
      }
      isJoiningHouseholdHub = true;
      hubJoinFeedback = { error: '', status: '' };
      Sound.click();
      store.notify(['parent_portal']);
      try {
        const res = await firestoreSync.joinHousehold(code, inviteToken);
        if (res?.success && !res.isNew) {
          Sound.fanfare();
          isHouseholdSwitchDisclosureOpen = false;
          resetJoinHouseholdDrafts();
          hubJoinFeedback = { error: '', status: `Linked to household ${code}.` };
          store.showNotice({
            title: 'Household Linked!',
            message: `Successfully linked to Household ${code}! Synced all kids and family data.`,
            tone: 'success',
            icon: 'check_circle'
          });
        } else {
          Sound.hit();
          hubJoinFeedback = {
            error: res?.error || (PARENT_INVITES_ENABLED
              ? 'Please check the household code and invite code and try again.'
              : 'Please check the household code and try again.'),
            status: ''
          };
          announceStatus(hubJoinFeedback.error, { politeness: 'assertive' });
        }
      } catch (err) {
        Sound.hit();
        hubJoinFeedback = {
          error: err?.message || 'Could not link household right now. Please try again.',
          status: ''
        };
        announceStatus(hubJoinFeedback.error, { politeness: 'assertive' });
      } finally {
        isJoiningHouseholdHub = false;
        store.notify(['parent_portal']);
      }
    }, {
      armedLabel: 'Tap again to join',
      armedClass: 'bg-error/30 border-error text-error min-h-[44px]'
    });
  }

  // INLINE 15m INVITE GENERATOR
  const generateInviteHubBtn = document.getElementById('admin-generate-invite-btn');
  if (generateInviteHubBtn) {
    generateInviteHubBtn.addEventListener('click', async () => {
      const code = usableHouseholdCode(store.getState().household?.syncCode);
      if (!code || isGeneratingHubInvite) return;
      isGeneratingHubInvite = true;
      hubInviteState = { ...hubInviteState, error: null, status: null };
      Sound.click();
      store.notify(['parent_portal']);
      try {
        const res = await ledgerClient.createInviteToken(code);
        Sound.fanfare();
        hubInviteState = {
          token: res.inviteToken,
          expiresAtMs: res.expiresAtMs,
          error: null,
          status: null
        };
      } catch (err) {
        Sound.hit();
        hubInviteState = {
          token: null,
          expiresAtMs: null,
          error: err?.message || 'Sign in with your parent account or try again to generate an invite code.',
          status: null
        };
      } finally {
        isGeneratingHubInvite = false;
        store.notify(['parent_portal']);
      }
    });
  }

  const revokeInvitesHubBtn = document.getElementById('admin-revoke-invites-btn');
  if (revokeInvitesHubBtn) {
    attachTwoTapConfirm(revokeInvitesHubBtn, async () => {
      const code = usableHouseholdCode(store.getState().household?.syncCode);
      if (!code || isRevokingHubInvites) return;
      isRevokingHubInvites = true;
      Sound.click();
      store.notify(['parent_portal']);
      try {
        await ledgerClient.revokeInviteTokens(code);
        hubInviteState = {
          token: null,
          expiresAtMs: null,
          error: null,
          status: 'All active invite codes have been revoked.'
        };
      } catch (err) {
        Sound.hit();
        hubInviteState = {
          token: null,
          expiresAtMs: null,
          error: err?.message || 'Could not revoke invite codes.',
          status: null
        };
      } finally {
        isRevokingHubInvites = false;
        store.notify(['parent_portal']);
      }
    }, {
      armedLabel: 'Tap again to revoke',
      armedClass: 'bg-error/30 border-error text-error'
    });
  }

  const copyInviteHubBtn = document.getElementById('admin-copy-invite-btn');
  if (copyInviteHubBtn) {
    copyInviteHubBtn.addEventListener('click', () => {
      const token = hubInviteState?.token || '';
      if (!token) return;
      const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : null;
      if (!clipboard || typeof clipboard.writeText !== 'function') {
        reportError(new Error('Clipboard API unavailable'), { service: 'ParentPortalView', op: 'copyInviteCode' });
        Sound.hit();
        announceStatus('Could not copy invite code automatically', { politeness: 'polite' });
        return;
      }
      Promise.resolve(clipboard.writeText(token))
        .then(() => {
          Sound.fanfare();
          const label = copyInviteHubBtn.querySelector?.('[data-copy-label]') || copyInviteHubBtn;
          label.textContent = 'Copied!';
          announceStatus('Invite code copied', { politeness: 'polite' });
          setTimeout(() => {
            label.textContent = 'Copy Code';
          }, 1500);
        })
        .catch((err) => {
          reportError(err, { service: 'ParentPortalView', op: 'copyInviteCode' });
          Sound.hit();
          announceStatus('Could not copy invite code automatically', { politeness: 'polite' });
        });
    });
  }

  // REMOVE TEST KIDS
  const removeTestDataBtn = document.getElementById('admin-remove-test-data-btn');
  if (removeTestDataBtn) {
    attachTwoTapConfirm(removeTestDataBtn, () => {
      store.removeTestKids();
      store.notify(['parent_portal']);
    }, {
      armedLabel: 'Tap again to remove',
      armedClass: 'bg-error/30 border-error text-error min-h-[44px]'
    });
  }

  // SIGN OUT / SWITCH HOUSEHOLD
  const signOutHouseholdBtn = document.getElementById('admin-signout-household-btn');
  if (signOutHouseholdBtn) {
    attachTwoTapConfirm(signOutHouseholdBtn, async () => {
      Sound.click();
      await store.signOutHousehold();
    }, {
      armedLabel: 'Tap again to confirm',
      armedClass: 'bg-error/30 border-error text-error'
    });
  }

  // LOG OUT THIS DEVICE (self-device logout routes through store.signOutHousehold())
  document.querySelectorAll('.signout-this-device-btn').forEach((btn) => {
    attachTwoTapConfirm(btn, async () => {
      Sound.click();
      await store.signOutHousehold();
    }, {
      armedLabel: 'Tap again to log out',
      armedClass: 'bg-error/30 border-error text-error'
    });
  });

  // KID EASY-READING FONT TOGGLE (Settings Tab)
  document.querySelectorAll('.kid-reading-font-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-kid-id');
      store.setKidReadingFont(kidId, btn.getAttribute('data-reading-font') === 'on');
    });
  });

  // KID AUTO-ADAPTIVE MODE TOGGLE (Settings Tab)
  document.querySelectorAll('.kid-adaptive-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kidId = btn.getAttribute('data-kid-id');
      store.setHeroAutoAdaptive(kidId, btn.getAttribute('data-adaptive-enabled') === 'on');
    });
  });

  // KID RESET ADAPTIVE TIERS (Settings Tab)
  document.querySelectorAll('.kid-reset-adaptive-tiers-btn').forEach((btn) => {
    const kidId = btn.getAttribute('data-kid-id');
    attachTwoTapConfirm(btn, () => {
      if (kidId) {
        store.resetHeroAdaptiveTiers(kidId);
      }
    }, {
      armedLabel: 'Tap again to reset',
      armedClass: 'bg-error/30 border-error text-error min-h-[44px]'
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
  const closeAddParentModal = () => {
    isAddParentModalOpen = false;
    addParentSubmitting = false;
    addParentError = '';
    addParentSuccess = null;
    resetAddParentDrafts();
    store.notify(['parent_portal']);
  };

  const addParentBtn = document.getElementById('admin-add-parent-btn');
  if (addParentBtn) {
    addParentBtn.addEventListener('click', () => {
      resetAddParentDrafts();
      isAddParentModalOpen = true;
      addParentSubmitting = false;
      addParentError = '';
      addParentSuccess = null;
      Sound.click();
      store.notify(['parent_portal']);
    });
  }

  const closeAddParentBtn = document.getElementById('add-parent-modal-close-btn');
  if (closeAddParentBtn) {
    closeAddParentBtn.addEventListener('click', () => {
      Sound.click();
      closeAddParentModal();
    });
  }

  const cancelAddParentBtn = document.getElementById('add-parent-cancel-btn');
  if (cancelAddParentBtn) {
    cancelAddParentBtn.addEventListener('click', () => {
      Sound.click();
      closeAddParentModal();
    });
  }

  const doneAddParentBtn = document.getElementById('add-parent-done-btn');
  if (doneAddParentBtn) {
    doneAddParentBtn.addEventListener('click', () => {
      Sound.click();
      closeAddParentModal();
    });
  }

  const addParentBackdrop = document.getElementById('add-parent-modal-backdrop');
  if (addParentBackdrop) {
    addParentBackdrop.addEventListener('click', (e) => {
      if (e.target === addParentBackdrop) {
        closeAddParentModal();
      }
    });
  }

  const bannerCopyCodeBtn = document.getElementById('coparent-banner-copy-code-btn');
  if (bannerCopyCodeBtn) {
    bannerCopyCodeBtn.addEventListener('click', async () => {
      const code = bannerCopyCodeBtn.getAttribute('data-sync-code') || '';
      await copyTextToClipboard(code);
      Sound.click();
      const prev = bannerCopyCodeBtn.textContent;
      bannerCopyCodeBtn.textContent = 'Copied!';
      announceStatus('Household code copied', { politeness: 'polite' });
      setTimeout(() => {
        if (bannerCopyCodeBtn.isConnected) bannerCopyCodeBtn.textContent = prev;
      }, 2000);
    });
  }

  const modalCopyCodeBtn = document.getElementById('add-parent-copy-code-btn');
  if (modalCopyCodeBtn) {
    modalCopyCodeBtn.addEventListener('click', async () => {
      const code = modalCopyCodeBtn.getAttribute('data-sync-code') || '';
      await copyTextToClipboard(code);
      Sound.click();
      const labelSpan = modalCopyCodeBtn.querySelector('span:last-child');
      if (labelSpan) {
        const prev = labelSpan.textContent;
        labelSpan.textContent = 'Copied!';
        setTimeout(() => {
          if (labelSpan.isConnected) labelSpan.textContent = prev;
        }, 2000);
      }
      announceStatus('Household code copied', { politeness: 'polite' });
    });
  }

  const modalCopyInstructionsBtn = document.getElementById('add-parent-copy-instructions-btn');
  if (modalCopyInstructionsBtn) {
    modalCopyInstructionsBtn.addEventListener('click', async () => {
      const instructions = modalCopyInstructionsBtn.getAttribute('data-instructions') || '';
      await copyTextToClipboard(instructions);
      Sound.click();
      const labelSpan = modalCopyInstructionsBtn.querySelector('span:last-child');
      if (labelSpan) {
        const prev = labelSpan.textContent;
        labelSpan.textContent = 'Copied Instructions!';
        setTimeout(() => {
          if (labelSpan.isConnected) labelSpan.textContent = prev;
        }, 2000);
      }
      announceStatus('Instructions copied', { politeness: 'polite' });
    });
  }

  const newParentEmailInput = document.getElementById('new-parent-email');
  const newParentNameInput = document.getElementById('new-parent-name');
  const newParentRoleSelect = document.getElementById('new-parent-role');
  bindDirtyFormFields('add-parent', [newParentEmailInput, newParentNameInput, newParentRoleSelect]);
  if (typeof newParentEmailInput?.addEventListener === 'function') {
    newParentEmailInput.addEventListener('input', () => {
      addParentEmailDraft = newParentEmailInput.value || '';
      if (addParentError || newParentEmailInput.getAttribute?.('aria-invalid') === 'true') {
        addParentError = '';
        setFieldError(newParentEmailInput, document.getElementById('add-parent-error'), '');
      }
    });
  }
  if (typeof newParentNameInput?.addEventListener === 'function') {
    newParentNameInput.addEventListener('input', () => {
      addParentNameDraft = newParentNameInput.value || '';
    });
  }
  if (typeof newParentRoleSelect?.addEventListener === 'function') {
    newParentRoleSelect.addEventListener('change', () => {
      addParentRoleDraft = newParentRoleSelect.value || 'admin';
    });
  }

  const submitAddParentBtn = document.getElementById('add-parent-submit-btn');
  if (submitAddParentBtn) {
    submitAddParentBtn.addEventListener('click', async () => {
      if (addParentSubmitting) return;
      addParentEmailDraft = document.getElementById('new-parent-email')?.value ?? addParentEmailDraft;
      addParentNameDraft = document.getElementById('new-parent-name')?.value ?? addParentNameDraft;
      addParentRoleDraft = document.getElementById('new-parent-role')?.value || addParentRoleDraft || 'admin';
      const email = String(addParentEmailDraft || '').trim();
      const name = String(addParentNameDraft || '').trim();
      const role = addParentRoleDraft || 'admin';

      if (!email || !email.includes('@')) {
        addParentError = 'Please enter a valid email address for the parent user.';
        Sound.hit();
        announceStatus(addParentError, { politeness: 'assertive' });
        store.notify(['parent_portal']);
        return;
      }

      const state = store.getState();
      const syncCode = (state.household?.syncCode || '').trim().toUpperCase();
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const isAuthoritative = !walletService.isLegacyLedger() && Boolean(syncCode);
      // In an authoritative ledger household only the server decides who is a parent: no local-only change.
      if (isAuthoritative && isOffline) {
        Sound.hit();
        addParentError = "You're offline. Adding or removing a parent needs a connection, so nothing was changed.";
        announceStatus(addParentError, { politeness: 'assertive' });
        store.notify(['parent_portal']);
        return;
      }

      const finishLocalFallback = () => {
        const res = store.addParentUser({ email, displayName: name, role });
        if (res.success) {
          Sound.click();
          if (!isOffline) firestoreSync.pushStateToCloud(true);
          const handoff = {
            email: res.parent?.email || email.toLowerCase(),
            displayName: res.parent?.displayName || name || email.split('@')[0],
            syncCode,
            autoDiscoveryEnabled: false
          };
          addParentError = '';
          addParentSuccess = handoff;
          lastAuthorizedParent = handoff;
          addParentSubmitting = false;
          resetAddParentDrafts();
          announceStatus(`Co-parent saved locally: share your Household Sync Code with ${handoff.email} to connect manually.`, { politeness: 'polite' });
          store.notify(['parent_portal']);
        } else {
          Sound.hit();
          addParentError = res.error || 'Failed to add parent user.';
          addParentSubmitting = false;
          announceStatus(addParentError, { politeness: 'assertive' });
          store.notify(['parent_portal']);
        }
      };

      // Route all online invites with a syncCode through the server (both legacy and authoritative)
      // so user_households/email_* discovery links are created server-side.
      const useServerInvite = Boolean(syncCode) && !isOffline;
      if (!useServerInvite) {
        finishLocalFallback();
        return;
      }

      addParentSubmitting = true;
      addParentError = '';
      store.notify(['parent_portal']);

      try {
        const res = await ledgerClient.run(
          'addParent',
          { email, displayName: name, role },
          { code: syncCode, queueOnNetworkError: false }
        );
        const liveState = store.getState();
        if (Array.isArray(res?.parents)) {
          liveState.household.parents = res.parents;
        }
        if (Array.isArray(res?.parentEmails)) {
          liveState.household.parentEmails = res.parentEmails;
        }
        if (Array.isArray(res?.pendingParentEmails)) {
          liveState.household.pendingParentEmails = res.pendingParentEmails;
        }
        store.saveState(false);

        const handoff = {
          email: res?.parent?.email || email.toLowerCase(),
          displayName: res?.parent?.displayName || name || email.split('@')[0],
          syncCode,
          autoDiscoveryEnabled: true
        };
        addParentSuccess = handoff;
        lastAuthorizedParent = handoff;
        addParentSubmitting = false;
        resetAddParentDrafts();
        Sound.fanfare();
        announceStatus(`Co-parent authorized: ${handoff.email} can sign in with Google to join automatically.`, { politeness: 'polite' });
        store.notify(['parent_portal']);
      } catch (err) {
        const code = String(err?.code || '').toLowerCase();
        if (!isAuthoritative) {
          // Legacy households kept a local-only co-parent list before server discovery existed
          // (anonymous/PIN-only parents are not Google parents server-side). Keep that working:
          // fall back to the local list and the manual sync-code handoff instead of failing.
          console.warn('[ParentPortal] server addParent unavailable for legacy household; saving locally:', code || 'unknown');
          finishLocalFallback();
          return;
        }
        Sound.hit();
        addParentSubmitting = false;
        addParentError = (code === 'unavailable' || code === 'functions/unavailable')
          ? "Couldn't reach the server, so nothing was changed. Please try again in a moment."
          : (err?.message || 'Could not authorize parent. Please try again.');
        announceStatus(addParentError, { politeness: 'assertive' });
        store.notify(['parent_portal']);
      }
    });
  }

  document.querySelectorAll('.remove-parent-btn').forEach((btn) => {
    const parentLabel = btn.getAttribute('aria-label') || 'Remove parent access';
    attachTwoTapConfirm(btn, async () => {
      const targetId = btn.getAttribute('data-remove-parent') || '';
      const targetUid = btn.getAttribute('data-remove-parent-uid') || '';
      const targetEmail = btn.getAttribute('data-remove-parent-email') || '';
      if (!targetId && !targetUid && !targetEmail) return;

      const state = store.getState();
      const syncCode = (state.household?.syncCode || '').trim().toUpperCase();
      const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const useLedger = !walletService.isLegacyLedger() && Boolean(syncCode);
      if (useLedger && isOffline) {
        Sound.hit();
        store.showNotice({
          title: 'Cannot Remove Parent Offline',
          message: "You're offline. Adding or removing a parent needs a connection, so nothing was changed.",
          tone: 'error',
          icon: 'error'
        });
        return;
      }

      const finishLocalRemove = () => {
        const res = store.removeParentUser(targetUid || targetEmail || targetId);
        if (res.success) {
          Sound.click();
          if (lastAuthorizedParent && targetEmail && lastAuthorizedParent.email.toLowerCase() === targetEmail.toLowerCase()) {
            lastAuthorizedParent = null;
          }
          if (!isOffline) firestoreSync.pushStateToCloud(true);
          store.notify(['parent_portal']);
        } else {
          Sound.hit();
          store.showNotice({
            title: 'Cannot Remove Parent',
            message: res.error || 'Cannot remove parent.',
            tone: 'error',
            icon: 'error'
          });
        }
      };

      if (!useLedger) {
        finishLocalRemove();
        return;
      }

      try {
        const res = await ledgerClient.run(
          'removeParent',
          { uid: targetUid, email: targetEmail, targetId },
          { code: syncCode, queueOnNetworkError: false }
        );
        const liveState = store.getState();
        if (Array.isArray(res?.parents)) liveState.household.parents = res.parents;
        if (Array.isArray(res?.parentUids)) liveState.household.parentUids = res.parentUids;
        if (Array.isArray(res?.parentEmails)) liveState.household.parentEmails = res.parentEmails;
        if (lastAuthorizedParent && targetEmail && lastAuthorizedParent.email.toLowerCase() === targetEmail.toLowerCase()) {
          lastAuthorizedParent = null;
        }
        store.saveState(false);
        Sound.click();
        store.notify(['parent_portal']);
      } catch (err) {
        const code = String(err?.code || '').toLowerCase();
        Sound.hit();
        store.showNotice({
          title: 'Cannot Remove Parent',
          message: (code === 'unavailable' || code === 'functions/unavailable')
            ? "Couldn't reach the server, so nothing was changed. Please try again in a moment."
            : (err?.message || 'Cannot remove parent.'),
          tone: 'error',
          icon: 'error'
        });
      }
    }, {
      armedHtml: `${renderIcon('check', { className: 'text-sm text-error' })}<span class="text-xs font-black text-error ml-1">Confirm</span>`,
      armedTitle: 'Tap again to remove parent',
      armedAriaLabel: buildLabelInName('Confirm', parentLabel),
      armedClass: 'bg-error/20 border border-error/60 text-error px-2.5'
    });
  });

  // AI PEDIATRIC INSIGHTS GENERATION LISTENERS (Analytics Tab)
  const generateInsightsHandler = async () => {
    Sound.chirp();
    isLoadingInsights = true;
    parentInsightsError = null;
    store.notify(['parent_portal']);

    try {
      const state = store.getState();
      const targetHeroes = selectedAnalyticsKidId === 'all'
        ? (state.heroes || [])
        : (state.heroes || []).filter((h) => h.id === selectedAnalyticsKidId);
      const householdCode = typeof state.household?.syncCode === 'string' && state.household.syncCode.trim()
        ? state.household.syncCode.trim().toUpperCase()
        : undefined;
      const avoidTopics = householdAvoidTopics();
      const payload = {
        ...(householdCode ? { householdCode } : {}),
        householdName: state.household?.name || 'The Hero Family',
        avoidTopics,
        heroes: targetHeroes.map((h) => ({
          name: h.name,
          level: Number.isFinite(Number(h.level)) ? Number(h.level) : 1,
          points: Number.isFinite(Number(h.points)) ? Number(h.points) : 0,
          coins: Number.isFinite(Number(h.coins)) ? Number(h.coins) : 0,
          streak: Number.isFinite(Number(h.streak)) ? Number(h.streak) : 0,
          gameDifficulty: h.gameDifficulty || 'medium',
          readingLevel: sanitizeReadingLevel(h.readingLevel),
          interests: sanitizeInterests(h.interests).filter((item) => !matchesAvoidTopic(item, avoidTopics)),
          focusHabits: sanitizeFocusHabits(h.focusHabits).filter(
            (slug) => !matchesAvoidTopic(slug, avoidTopics) && !matchesAvoidTopic(slug.replace(/_/g, ' '), avoidTopics)
          )
        })),
        completedHabitsCount: (state.taskCompletionLogs || []).filter((l) => l && l.status !== 'rejected').length,
        pendingApprovalsCount: (state.pendingApprovals || []).length
      };

      const result = await cloudFunctionsService.getParentInsights(payload);
      if (result && result.insights) {
        activeParentInsights = result.insights;
        parentInsightsError = null;
        Sound.fanfare();
      } else {
        parentInsightsError = activeParentInsights
          ? 'We could not refresh the AI analysis right now. Your previous report is still shown below.'
          : 'We could not reach Gemini to analyze family habits. No advice was generated.';
      }
    } catch (err) {
      console.warn('Could not generate AI insights:', err);
      parentInsightsError = activeParentInsights
        ? 'We could not refresh the AI analysis right now. Your previous report is still shown below.'
        : 'We could not reach Gemini to analyze family habits. No advice was generated.';
    } finally {
      isLoadingInsights = false;
      store.notify(['parent_portal']);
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

  const retryInsightsBtn = document.getElementById('admin-retry-insights-btn');
  if (retryInsightsBtn) {
    retryInsightsBtn.addEventListener('click', generateInsightsHandler);
  }

  const retryInsightsRefreshBtn = document.getElementById('admin-retry-insights-refresh-btn');
  if (retryInsightsRefreshBtn) {
    retryInsightsRefreshBtn.addEventListener('click', generateInsightsHandler);
  }

  document.querySelectorAll('.insights-focus-kid-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      const heroId = pill.getAttribute('data-insights-focus-hero-id') || '';
      if (!heroId) return;
      selectedInsightsFocusHeroId = heroId;
      insightsFocusLimitNoticeHeroId = null;
      insightsFocusLimitNoticeText = '';
      Sound.click();
      store.notify(['parent_portal']);
    });
  });

  document.querySelectorAll('.insights-apply-habit-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const slug = btn.getAttribute('data-habit-slug');
      const heroId = btn.getAttribute('data-hero-id');
      const state = store.getState();
      const targetHero = (state.heroes || []).find((h) => h.id === heroId);
      if (!slug || !targetHero) return;
      const cur = sanitizeFocusHabits(targetHero.focusHabits);
      const base = cur.length > 0 ? cur : resolveEffectiveFocusHabits(targetHero, state.parentSettings);
      if (!base.includes(slug) && base.length >= MAX_HERO_FOCUS_HABITS) {
        insightsFocusLimitNoticeHeroId = targetHero.id;
        insightsFocusLimitNoticeText = `${targetHero.name || 'This child'} already has ${MAX_HERO_FOCUS_HABITS} / ${MAX_HERO_FOCUS_HABITS} focus habits. Remove one in Family & Habits to free a slot.`;
        Sound.hit?.();
        announceStatus(insightsFocusLimitNoticeText, { politeness: 'polite' });
        store.notify(['parent_portal']);
        return;
      }
      insightsFocusLimitNoticeHeroId = null;
      insightsFocusLimitNoticeText = '';
      const next = base.includes(slug) ? base : sanitizeFocusHabits([...base, slug]);
      store.editHero(targetHero.id, { focusHabits: next });
      store.updateHeroProfile(targetHero.id, { focusHabits: next });
      await syncHeroCompanionRules(targetHero.id);
      steeringDraftsByHeroId.delete(targetHero.id);
      store.notify(['parent_portal']);
    });
  });

  document.querySelectorAll('.insights-add-reward-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const title = btn.getAttribute('data-reward-title');
      const heroId = btn.getAttribute('data-reward-hero-id') || (selectedAnalyticsKidId !== 'all' ? selectedAnalyticsKidId : null);
      if (addRecommendedRewardToShopOnce(title, heroId)) {
        store.notify(['parent_portal']);
      }
    });
  });

  // INSIGHTS SHARED FILTERS, ECHARTS LIFECYCLE, LEDGER FILTERS & AI DATA CHAT
  const isInsightsSubTab = ['analytics', 'standards', 'ledger', 'reports'].includes(activeAdminTab);
  if (isInsightsSubTab) {
    // Shared Multi-Kid Pills across Progress Overview, Learning Standards, Activity & Ledger
    document.querySelectorAll('.analytics-kid-pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        const nextKidId = pill.getAttribute('data-analytics-kid') || 'all';
        selectedAnalyticsKidId = nextKidId;
        selectedLedgerPage = 1;
        insightsFocusLimitNoticeHeroId = null;
        insightsFocusLimitNoticeText = '';
        if (selectedReportKidId !== nextKidId) {
          selectedReportKidId = nextKidId;
          currentDevelopmentalReport = null;
          reportRegenerationError = '';
          steeringSaveFeedback = '';
        }
        Sound.click();
        if (activeAdminTab === 'ledger' && patchActivityLedgerInPlace({ announce: true })) {
          syncAnalyticsKidPillButtons();
          return;
        }
        store.notify(['parent_portal']);
      });
    });
    preserveScrollBarPosition('analytics-kid-pill-bar');

    // Timeframe Switcher (Progress Overview)
    document.querySelectorAll('.analytics-timeframe-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        selectedAnalyticsTimeframe = btn.getAttribute('data-analytics-timeframe') || '7d';
        Sound.click();
        store.notify(['parent_portal']);
      });
    });

    // Quick-jump links on Progress Overview footer
    document.querySelectorAll('.insights-jump-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-insights-jump');
        if (target) {
          setActiveAdminTab(target);
          Sound.click();
          store.notify(['parent_portal']);
        }
      });
    });

    // Entry-type filter on Activity & Ledger
    document.querySelectorAll('.ledger-type-filter-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextType = btn.getAttribute('data-ledger-type') || 'all';
        selectedLedgerEntryType = ['all', 'completions', 'transactions'].includes(nextType) ? nextType : 'all';
        selectedLedgerPage = 1;
        Sound.click();
        if (activeAdminTab === 'ledger' && patchActivityLedgerInPlace({ announce: true })) {
          syncLedgerFilterBarButtons();
          return;
        }
        store.notify(['parent_portal']);
      });
    });

    if (activeAdminTab === 'ledger') {
      attachLedgerPaginationListeners();
    }
  }

  // ECharts lifecycle: initialize ONLY on Progress Overview, dispose cleanly on every other view
  if (activeAdminTab === 'analytics') {
    getLoadedTabModule('analyticsCharts')?.initAnalyticsCharts({
      selectedKidId: selectedAnalyticsKidId,
      timeframe: selectedAnalyticsTimeframe
    });
  } else {
    disposeLoadedAnalyticsCharts();
  }

  // AI Data Assistant Chat Listeners (AI Coaching & Reports sub-tab)
  if (activeAdminTab === 'reports') {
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

      let handledTerminalCallback = false;
      try {
        const assistantMod = await loadTabModule('dataAssistant', { notify: false });
        await assistantMod.streamChatWithData({
          userQuery: q,
          selectedKidId: selectedAnalyticsKidId,
          onChunk: (accumulated) => {
            if (streamingContent) {
              streamingContent.innerHTML = assistantMod.parseHabitDeepLinks(accumulated);
              if (chatThread) chatThread.scrollTop = chatThread.scrollHeight;
            }
          },
          onComplete: (fullText) => {
            handledTerminalCallback = true;
            analyticsChatMessages.push({ role: 'assistant', text: fullText });
            isAssistantStreaming = false;
            if (streamingBubble) streamingBubble.classList.add('hidden');
            if (streamingContent) streamingContent.innerHTML = '';
            if (chatSendBtn) chatSendBtn.disabled = false;
            announceStatus(fullText, { politeness: 'polite' });
            store.notify(['parent_portal']);
          },
          onError: (err) => {
            handledTerminalCallback = true;
            console.warn('AI Assistant error:', err);
            const errReply = 'I encountered a temporary issue reading the records. Please try again.';
            analyticsChatMessages.push({ role: 'assistant', text: errReply });
            isAssistantStreaming = false;
            if (streamingBubble) streamingBubble.classList.add('hidden');
            if (streamingContent) streamingContent.innerHTML = '';
            if (chatSendBtn) chatSendBtn.disabled = false;
            announceStatus(errReply, { politeness: 'assertive' });
            store.notify(['parent_portal']);
          }
        });
      } catch (err) {
        console.warn('AI Assistant chat error:', err);
        if (!handledTerminalCallback) {
          const errReply = 'I encountered a temporary issue reading the records. Please try again.';
          analyticsChatMessages.push({ role: 'assistant', text: errReply });
          announceStatus(errReply, { politeness: 'assertive' });
        }
        isAssistantStreaming = false;
        if (streamingBubble) streamingBubble.classList.add('hidden');
        if (streamingContent) streamingContent.innerHTML = '';
        if (chatSendBtn) chatSendBtn.disabled = false;
        store.notify(['parent_portal']);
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
  }

  // Clickable Habit Deep-Links Event Delegation
  const escapeDeepLinkAttrValue = (value) => {
    const raw = String(value ?? '');
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
      return CSS.escape(raw);
    }
    return raw.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  };

  const safeDeepLinkQuerySelector = (selector) => {
    try {
      return document.querySelector(selector);
    } catch (err) {
      ignoreExpectedError('invalid AI deep-link CSS selector', err);
      return null;
    }
  };

  const focusDeepLinkElement = (el) => {
    if (!el) return null;
    const tag = String(el.tagName || '').toUpperCase();
    const nativelyFocusable = ['BUTTON', 'A', 'INPUT', 'SELECT', 'TEXTAREA'].includes(tag);
    if (!nativelyFocusable && el.getAttribute?.('tabindex') === null) {
      el.setAttribute?.('tabindex', '-1');
    }
    if (typeof el.focus === 'function') {
      try {
        el.focus({ preventScroll: true });
      } catch (err) {
        ignoreExpectedError('focus preventScroll option unsupported', err);
        el.focus();
      }
    }
    return el;
  };

  const highlightAndFocusDeepLinkTarget = (target) => {
    if (target) {
      if (typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ behavior: getScrollBehavior(), block: 'center' });
      }
      target.classList?.add('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
      setTimeout(() => {
        target.classList?.remove('ring-4', 'ring-primary', 'bg-primary/20', 'animate-pulse');
      }, 3000);
      return focusDeepLinkElement(target);
    }
    const activePanel =
      document.getElementById(`admin-tabpanel-${activeAdminTab}`) ||
      safeDeepLinkQuerySelector('[role="tabpanel"]');
    return focusDeepLinkElement(activePanel);
  };

  document.querySelectorAll('.habit-deep-link-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      const type = btn.getAttribute('data-deep-link-type');
      const id = btn.getAttribute('data-deep-link-id') || '';
      Sound.click();

      if (type === 'nav') {
        setActiveAdminTab(id);
        store.notify(['parent_portal']);
        setTimeout(() => {
          highlightAndFocusDeepLinkTarget(null);
        }, 150);
        return;
      }

      if (type === 'approval') {
        setActiveAdminTab('approvals');
        store.notify(['parent_portal']);
        setTimeout(() => {
          const escapedId = escapeDeepLinkAttrValue(id);
          const approveBtn = id ? safeDeepLinkQuerySelector(`[data-approve-id="${escapedId}"]`) : null;
          const target = approveBtn?.closest?.('.card-shadow') || approveBtn || null;
          highlightAndFocusDeepLinkTarget(target);
        }, 150);
        return;
      }

      if (type === 'habit' || type === 'task') {
        const escapedId = escapeDeepLinkAttrValue(id);
        const inTable = id
          ? (safeDeepLinkQuerySelector(`[data-log-task-id="${escapedId}"]`) || safeDeepLinkQuerySelector(`[data-log-id="${escapedId}"]`))
          : null;
        if (inTable) {
          highlightAndFocusDeepLinkTarget(inTable);
          return;
        }
        activeTaskFilterHeroId = 'all';
        setActiveAdminTab('tasks');
        store.notify(['parent_portal']);
        setTimeout(() => {
          const target = id
            ? (safeDeepLinkQuerySelector(`.admin-task-card[data-task-card-id="${escapedId}"]`) || document.getElementById(`task-card-${id}`))
            : null;
          highlightAndFocusDeepLinkTarget(target);
        }, 150);
        return;
      }

      if (type === 'log') {
        if (selectedLedgerEntryType === 'transactions') {
          selectedLedgerEntryType = 'all';
        }
        const currentState = store.getState();
        const entries = buildUnifiedActivityLedgerEntries({
          heroes: currentState.heroes || [],
          logs: currentState.taskLedgerLogs || [],
          completionLogs: currentState.taskCompletionLogs || [],
          selectedKidId: selectedAnalyticsKidId,
          entryType: selectedLedgerEntryType
        });
        let targetIndex = id ? entries.findIndex((entry) => entry.kind === 'completions' && entry.id === id) : -1;
        if (targetIndex === -1 && id && selectedAnalyticsKidId !== 'all') {
          const householdEntries = buildUnifiedActivityLedgerEntries({
            heroes: currentState.heroes || [],
            logs: currentState.taskLedgerLogs || [],
            completionLogs: currentState.taskCompletionLogs || [],
            selectedKidId: 'all',
            entryType: selectedLedgerEntryType
          });
          const householdIndex = householdEntries.findIndex((entry) => entry.kind === 'completions' && entry.id === id);
          if (householdIndex !== -1) {
            selectedAnalyticsKidId = 'all';
            selectedReportKidId = 'all';
            targetIndex = householdIndex;
          }
        }
        selectedLedgerPage = targetIndex >= 0 ? Math.floor(targetIndex / LEDGER_PAGE_SIZE) + 1 : 1;
        setActiveAdminTab('ledger');
        store.notify(['parent_portal']);
        setTimeout(() => {
          const escapedId = escapeDeepLinkAttrValue(id);
          const target = id
            ? (document.getElementById(`log-row-${id}`) || safeDeepLinkQuerySelector(`[data-log-id="${escapedId}"]`))
            : null;
          highlightAndFocusDeepLinkTarget(target);
        }, 150);
      }
    });
  });

  // REX COMPANION PARENTAL CONTROLS LISTENERS (Screen Time Bedtime Card)
  if (activeAdminTab === 'screentime') {
    document.querySelectorAll('.companion-bedtime-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hour = parseInt(btn.getAttribute('data-companion-bedtime'), 10);
        if (!isNaN(hour)) {
          Sound.click();
          store.updateParentSettings({ bedtimeHour: hour });
          loadTabModule('settings', { notify: false })
            .then((settingsMod) => settingsMod.scheduleRexRulesSync())
            .catch((err) => {
              reportError(err, { service: 'ParentPortalView', op: 'scheduleRexRulesSync' });
            });
        }
      });
    });
  }

}

// Comma-separated topics -> unique, lower-case list (at most 30).
export function parseRestrictedTopics(raw) {
  return Array.from(new Set(String(raw || '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean)))
    .slice(0, 30);
}

export function abandonSession() {
  clearAllPortalDraftsAndDeferral();
  disposeLoadedAnalyticsCharts();
}

export function resetSession() {
  abandonSession();
}

export function isBackgroundRenderDeferredForTest() {
  return deferredBackgroundRender;
}

// Kept importable from here for older tests.
export { describeLastSeen, attachTwoTapConfirm };

export const subscribedSlices = Object.freeze([
  'parent_portal',
  'analytics',
  'approvals',
  'cloud',
  'domains',
  'taskCompletionLogs',
  'chores',
  'habits',
  'stories',
  'wallet',
  'heroes',
  'devices',
  'parentSettings',
  'rewards',
  'workouts',
  'pets',
  'meals'
]);

const ANALYTICS_IN_PLACE_SLICES = new Set([
  'analytics',
  'taskCompletionLogs',
  'cloud',
  'domains',
  'wallet',
  'heroes',
  'sync',
  'header',
  'approvals'
]);

const LEDGER_IN_PLACE_SLICES = new Set([
  'taskCompletionLogs',
  'analytics',
  'cloud',
  'domains',
  'wallet',
  'heroes',
  'sync',
  'header',
  'approvals'
]);

export function mount(root, { setMainContent } = {}) {
  deferredBackgroundRender = false;
  if (typeof setMainContent === 'function') {
    setMainContent(renderParentPortalView());
  } else if (root) {
    root.innerHTML = renderParentPortalView();
  }
  attachParentPortalListeners();
}

export function update(_state, changedSlices, root, ctx) {
  if (changedSlices) {
    if (!subscribedSlices.some((s) => changedSlices.has(s))) {
      return;
    }
    // When viewing the Analytics tab and background/analytics data arrives, patch
    // the existing ECharts instances in place via setOption() instead of tearing
    // down #main-content or re-initializing ECharts canvases.
    const hasChartsMounted =
      typeof document !== 'undefined' &&
      Boolean(document.getElementById('chart-routine-consistency')) &&
      Boolean(document.getElementById('chart-screentime-balance'));
    const isAnalyticsSafeUpdate =
      hasChartsMounted &&
      !changedSlices.has('parent_portal') &&
      Array.from(changedSlices).every((s) => ANALYTICS_IN_PLACE_SLICES.has(s));

    if (isAnalyticsSafeUpdate) {
      getLoadedTabModule('analyticsCharts')?.updateAnalyticsCharts({
        selectedKidId: selectedAnalyticsKidId,
        timeframe: selectedAnalyticsTimeframe
      });
      return;
    }

    // When viewing the Activity & Ledger tab and ledger-relevant background data
    // arrives, patch only #activity-ledger-container in place instead of
    // remounting the entire Parent Portal view.
    const hasLedgerMounted =
      activeAdminTab === 'ledger' &&
      typeof document !== 'undefined' &&
      Boolean(document.getElementById('activity-ledger-container'));
    const isLedgerSafeUpdate =
      hasLedgerMounted &&
      !changedSlices.has('parent_portal') &&
      Array.from(changedSlices).every((s) => LEDGER_IN_PLACE_SLICES.has(s));

    if (isLedgerSafeUpdate) {
      patchActivityLedgerInPlace({ announce: false });
      return;
    }
  }

  // Defer background sync and untagged renders while a modal is open or a parent
  // form is focused/dirty so in-progress input and cursor position are never wiped.
  const isBackgroundUpdate = !changedSlices || !changedSlices.has('parent_portal');
  if (isBackgroundUpdate && hasPortalDirtyFormState(root)) {
    deferredBackgroundRender = true;
    syncDeferredBannerDom();
    return;
  }

  deferredBackgroundRender = false;
  mount(root, ctx);
}

export function unmount() {
  if (storyLooksCheckTimer) {
    clearTimeout(storyLooksCheckTimer);
    storyLooksCheckTimer = null;
  }
  clearAllPortalDraftsAndDeferral();
  disposeLoadedAnalyticsCharts();
}
