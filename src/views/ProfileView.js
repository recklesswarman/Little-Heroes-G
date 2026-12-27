import { store, KID_AVATARS } from '../state/store.js';
import { openShopThemes } from '../routing/kidShortcuts.js';
import { PROFILE_THEMES } from '../data/profileThemesData.js';
import { resolvePet } from '../state/customPets.js';
import { Sound } from '../audio/sfx.js';
import { processProfilePhoto } from '../utils/photoUploader.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { renderIcon, renderIconButton } from '../utils/icon.js';
import { getGoldPointsDisplay, getHabitCoinsDisplay } from '../components/TopHeader.js';
import { renderFileUploadTrigger, bindFileUploadTriggers } from '../utils/formFieldHelpers.js';
import { resolveHeroPersonalization } from '../../shared/heroPersonalization.js';

const DEFAULT_THEME_BG_GRADIENT =
  PROFILE_THEMES[0]?.bgGradient || 'from-[#081c15] via-[#0d281e] to-[#040e0b]';

function safeNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeCssClassList(value, fallback = DEFAULT_THEME_BG_GRADIENT) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || !/^[a-zA-Z0-9_\-/[\]#:\s]+$/.test(trimmed)) {
    return fallback;
  }
  return escapeHtml(trimmed);
}

// Module-level UI state (reset whenever the active hero switches).
const designer = { open: false, style: '', roll: 0, loadFailed: false };
const presetPicker = { open: false, pendingAvatar: null, notice: '' };
let uploadError = '';
let lastRenderedHeroId = null;

export function resetProfileViewState() {
  designer.open = false;
  designer.style = '';
  designer.roll = 0;
  designer.loadFailed = false;
  presetPicker.open = false;
  presetPicker.pendingAvatar = null;
  presetPicker.notice = '';
  uploadError = '';
}

export const abandonSession = resetProfileViewState;

export function resetSession() {
  resetProfileViewState();
}

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    resetSession('hero_switch');
  });
}

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('hero-switched', () => {
    resetProfileViewState();
  });
}

// The DiceBear avatar maker (about 0.5 MB of drawing code) is only needed while this panel is open, so it is
// downloaded when the panel is first opened, not with the app.
let avatarMaker = null;
let avatarMakerLoading = null;
function loadAvatarMaker() {
  if (avatarMaker) return Promise.resolve(avatarMaker);
  if (!avatarMakerLoading) {
    avatarMakerLoading = import('../services/heroAvatarMaker.js')
      .then((m) => { avatarMaker = m; return m; })
      .catch((err) => { avatarMakerLoading = null; throw err; });
  }
  return avatarMakerLoading;
}

function hasCustomPhoto(hero) {
  const url = typeof hero?.avatar === 'string' ? hero.avatar.trim() : '';
  if (!url) return false;
  if (KID_AVATARS.some((av) => av.url === url)) return false;
  if (url.startsWith('data:image/svg+xml') && hero?.avatarDesign) return false;
  return true;
}

function formatDifficultyBadge(difficulty, variant = 'full') {
  if (difficulty === 'easy') return variant === 'short' ? 'Easy' : 'Easy (3-4)';
  if (difficulty === 'hard') return variant === 'short' ? 'Hard' : 'Hard (7-9)';
  return variant === 'short' ? 'Medium' : 'Medium (5-6)';
}

function renderDesignerStyleTabs(styles, activeStyle) {
  return `
        <div class="flex flex-wrap gap-2" role="group" aria-label="Avatar style">
          ${styles.map((s) => `<button type="button" data-designer-style="${s.id}" aria-pressed="${s.id === activeStyle}"
            class="px-3.5 py-2 rounded-xl text-xs font-black min-h-[44px] border-2 ${s.id === activeStyle ? 'bg-primary text-on-primary border-primary' : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'}">${s.emoji} ${s.label}</button>`).join('')}
        </div>`;
}

function renderHeroDesignerStatus(style) {
  // Each style downloads on its own, so keep the tabs up after a failure: offline, a kid can go
  // back to a style that is already on the device (or tap the same one to retry).
  const tabs = designer.loadFailed && avatarMaker ? renderDesignerStyleTabs(avatarMaker.AVATAR_STYLES, style) : '';
  return `
      <section class="bg-surface-container rounded-3xl p-5 border-2 border-primary/40 card-shadow" data-hero-designer data-hero-designer-loading>
        <p class="font-black text-sm text-on-surface-variant">${designer.loadFailed ? 'Could not load the hero designer. Check the connection and try again.' : '🎨 Getting the hero designer ready…'}</p>${tabs}
      </section>`;
}

function renderHeroDesigner(hero) {
  if (!designer.open) return '';
  const style = designer.style || hero.avatarDesign?.style || 'adventurer';
  if (!avatarMaker) {
    // Shown for the moment it takes to download the avatar maker and active style; the screen redraws when ready.
    // After a failed download it waits for the panel to be opened again (no retry on every redraw).
    if (!designer.loadFailed) {
      loadAvatarMaker()
        .then((m) => m.loadAvatarStyle(style))
        .then(() => store.notify())
        .catch(() => { designer.loadFailed = true; store.notify(); });
    }
    return renderHeroDesignerStatus(style);
  }
  if (!avatarMaker.isAvatarStyleLoaded(style)) {
    if (!designer.loadFailed) {
      avatarMaker.loadAvatarStyle(style)
        .then(() => store.notify())
        .catch(() => {
          const activeStyle = designer.style || store.getState().selectedHero?.avatarDesign?.style || 'adventurer';
          if (activeStyle === style) designer.loadFailed = true;
          store.notify();
        });
    }
    return renderHeroDesignerStatus(style);
  }
  designer.loadFailed = false;
  const { AVATAR_STYLES, avatarChoices } = avatarMaker;
  const choices = avatarChoices(hero.name || 'hero', style, designer.roll);
  const credit = AVATAR_STYLES.find((s) => s.id === style)?.credit || '';
  return `
      <section class="bg-surface-container rounded-3xl p-5 sm:p-6 border-2 border-primary/40 card-shadow flex flex-col gap-4" data-hero-designer>
        <div class="flex items-center justify-between gap-2">
          <h2 class="font-headline text-lg font-black text-inverse-surface">🎨 Design your hero</h2>
          <div class="flex items-center gap-2">
            <button type="button" data-designer-roll class="px-3.5 py-2 rounded-xl bg-secondary/20 text-secondary font-black text-xs min-h-[44px] active:scale-95">🎲 New looks</button>
            ${renderIconButton({
              icon: 'close',
              label: 'Close hero designer',
              id: 'profile-designer-close-btn',
              className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface flex items-center justify-center border border-outline-variant/60 active:scale-95'
            })}
          </div>
        </div>
        ${renderDesignerStyleTabs(AVATAR_STYLES, style).trim()}
        <div class="grid grid-cols-3 sm:grid-cols-6 gap-3">
          ${choices.map((c) => `<button type="button" data-designer-pick data-style="${c.style}" data-seed="${escapeHtml(c.seed)}" data-bg="${c.background}"
            class="aspect-square min-w-[44px] min-h-[44px] rounded-full overflow-hidden border-3 border-surface-container-highest hover:border-primary active:scale-95 transition-transform" aria-label="Pick this look">
            <img src="${c.url}" alt="" class="w-full h-full" /></button>`).join('')}
        </div>
        <p class="text-[11px] font-bold text-on-surface-variant">Tap a face to make it your hero picture. Art: ${escapeHtml(credit)}, made with DiceBear.</p>
      </section>`;
}

function renderPresetAvatarPicker(hero) {
  if (!presetPicker.open) return '';
  const pending = presetPicker.pendingAvatar;
  const heroName = escapeHtml(hero.name || 'Hero');
  const noteText = presetPicker.notice
    ? presetPicker.notice
    : `Tap any hero badge below to update ${hero.name || 'Hero'}'s passport!`;

  return `
    <section id="preset-avatar-panel" data-preset-avatar-panel class="rounded-3xl bg-surface-container border-2 border-primary/40 p-5 sm:p-6 card-shadow flex flex-col gap-4">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <div class="w-11 h-11 rounded-xl bg-primary/15 border border-primary/30 flex items-center justify-center text-primary shrink-0">
            ${renderIcon('grid_view', { className: 'text-xl' })}
          </div>
          <div class="min-w-0">
            <h2 class="font-headline text-lg font-black text-inverse-surface">Choose a Preset Avatar</h2>
            <p class="text-xs font-bold text-primary" id="preset-avatar-note">${escapeHtml(noteText)}</p>
          </div>
        </div>
        ${renderIconButton({
          icon: 'close',
          label: 'Close preset avatars',
          id: 'close-preset-avatar-btn',
          className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface-variant hover:text-on-surface flex items-center justify-center border border-outline-variant/60 transition-colors active:scale-95 shrink-0'
        })}
      </div>

      ${pending ? `
        <div id="preset-avatar-confirm-bar" data-preset-confirm-bar role="status" class="rounded-2xl bg-secondary/15 border-2 border-secondary/50 p-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div class="flex items-center gap-3 min-w-0">
            <img src="${escapeHtml(safeImageUrl(pending.url, KID_AVATARS[0].url))}" alt="" class="w-12 h-12 rounded-full object-cover border-2 border-secondary shrink-0" />
            <div class="min-w-0 text-left">
              <p class="font-headline text-sm font-black text-inverse-surface">Replace ${heroName}'s custom photo?</p>
              <p class="text-xs font-bold text-on-surface-variant">Tap confirm to switch to ${escapeHtml(pending.label)}.</p>
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0 w-full sm:w-auto">
            <button type="button" id="preset-avatar-cancel-btn" data-cancel-preset-avatar="true" class="flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface border border-outline-variant text-xs font-black active:scale-95">
              Keep Custom Photo
            </button>
            <button type="button" id="preset-avatar-confirm-btn" data-confirm-preset-avatar="${escapeHtml(pending.id)}" class="flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-xl bg-primary text-on-primary text-xs font-black chunky-btn-sm active:scale-95">
              Yes, Use Preset
            </button>
          </div>
        </div>
      ` : ''}

      <div class="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-3" role="group" aria-label="Preset avatars">
        ${KID_AVATARS.map((av) => {
          const isCurrent = hero.avatar === av.url;
          const isPending = pending?.id === av.id;
          return `
            <button
              type="button"
              data-preset-avatar-id="${escapeHtml(av.id)}"
              aria-pressed="${isCurrent ? 'true' : 'false'}"
              class="preset-avatar-option min-h-[44px] min-w-[44px] flex flex-col items-center gap-2 p-2.5 rounded-2xl border-2 transition-all active:scale-95 ${
                isCurrent || isPending
                  ? 'bg-primary/15 border-primary shadow-sm'
                  : 'bg-surface-container-high/70 hover:bg-surface-container-high border-transparent hover:border-tertiary/50'
              }"
            >
              <img
                src="${escapeHtml(safeImageUrl(av.url, KID_AVATARS[0].url))}"
                alt="${escapeHtml(av.label)}"
                class="w-14 h-14 sm:w-16 sm:h-16 rounded-full object-cover border-2 ${isCurrent || isPending ? 'border-primary' : 'border-outline-variant'}"
              />
              <span class="text-[11px] font-black text-center leading-tight ${isCurrent || isPending ? 'text-primary' : 'text-on-surface'}">${escapeHtml(av.label)}</span>
            </button>
          `;
        }).join('')}
      </div>
    </section>
  `;
}

export function renderProfileView() {
  const state = store.getState();
  const currentHero = state.selectedHero;
  const heroes = state.heroes || [];
  const profileThemes = state.profileThemes || [];

  // Reset module-level UI state whenever the rendered hero changes (covers programmatic store.switchHero calls).
  if (lastRenderedHeroId !== null && lastRenderedHeroId !== currentHero?.id) {
    resetProfileViewState();
  }
  lastRenderedHeroId = currentHero?.id ?? null;

  // Active profile theme object
  const activeTheme = profileThemes.find((t) => t.id === currentHero.equippedProfileTheme) || profileThemes[0] || {
    id: 'theme_dragon_emerald',
    name: 'Emerald Dragon Guardian',
    desc: 'Lush dragon scales with glowing emerald borders.',
    bgGradient: 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
    primaryColor: '#2ecc71',
    badgeIcon: 'shield',
    bannerPattern: '🐉'
  };

  const unlockedThemes = currentHero.unlockedThemes || [activeTheme.id];

  // Active Companion Pet for this hero
  const activePetId = String(currentHero.activePetId || currentHero.unlockedPetIds?.[0] || '1');
  const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : (state.pets || []);
  const activePet = resolvePet(allPets, activePetId);
  const petLevel = store.getPetLevel(activePet?.id ?? activePetId);
  const petName = activePet?.name || 'Companion Pet';
  const petAvatarUrl = safeImageUrl(activePet?.avatar, KID_AVATARS[0].url);
  const petElement = activePet?.element || 'Explorer';
  const petHabitBonus = activePet?.habitBonus || 'Cheerful Quest Buddy';
  const petTitle = activePet?.title || '';

  // Resolved learning tier via canonical resolver (agrees across Identity card and Switch Adventurer cards)
  const personalization = resolveHeroPersonalization(currentHero, state.parentSettings);
  const activeDifficultyLabel = formatDifficultyBadge(personalization.gameDifficulty, 'full');

  // Honest streak display (no hardcoded || 5 fallback; coerces non-numeric values to 0)
  const streakCount = Math.max(0, safeNumber(currentHero.streak, 0));
  const streakLabel = streakCount > 0 ? `${streakCount} Day Streak!` : 'Start your streak!';

  return `
    <div class="max-w-5xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-6 animate-fade-in select-none w-full min-w-0">

      <!-- Top Navigation Bar -->
      <div class="reflow-toolbar gap-3">
        <button id="profile-back-btn" type="button" class="bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline text-xs sm:text-sm font-black px-4 py-2.5 rounded-xl border border-outline-variant/60 flex items-center gap-2 chunky-btn-sm active:scale-95 min-h-[48px] min-w-[44px] shrink-0">
          ${renderIcon('arrow_back', { className: 'text-base text-primary' })}
          <span>Back to Quests</span>
        </button>
        <div class="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-full bg-primary/15 border border-primary/40 text-primary text-xs sm:text-sm font-black max-w-full min-w-0">
          ${renderIcon('verified_user', { className: 'text-base text-primary shrink-0', filled: true })}
          <span class="break-words min-w-0">${escapeHtml(activeTheme.name)}</span>
        </div>
      </div>

      <!-- SECTION 1: HERO IDENTITY CARD -->
      <section aria-label="Hero Identity" class="bg-linear-to-br ${sanitizeCssClassList(activeTheme.bgGradient)} rounded-3xl p-5 sm:p-8 border-2 border-primary/40 shadow-[0_12px_24px_rgba(0,0,0,0.55)] relative w-full min-w-0">
        <!-- Ambient Decorative Glow (isolated inside its own overflow-hidden wrapper) -->
        <div class="absolute inset-0 overflow-hidden rounded-3xl pointer-events-none" aria-hidden="true">
          <div class="absolute -top-10 -right-10 w-48 h-48 bg-primary/15 rounded-full blur-3xl"></div>
          <div class="absolute -bottom-10 -left-10 w-48 h-48 bg-tertiary/15 rounded-full blur-3xl"></div>
        </div>

        <div class="relative z-10 flex flex-col lg:flex-row items-center lg:items-start gap-6 w-full min-w-0">
          <!-- Hero Avatar + Floating Mint Camera Badge -->
          <div class="relative group shrink-0">
            <div class="w-28 h-28 sm:w-32 sm:h-32 rounded-full p-1 bg-linear-to-tr from-primary to-tertiary shadow-2xl">
              <img
                id="profile-avatar-display"
                class="w-full h-full rounded-full object-cover bg-surface-container-lowest"
                src="${escapeHtml(safeImageUrl(currentHero.avatar, KID_AVATARS[0].url))}"
                alt="${escapeHtml(currentHero.name)}"
              />
            </div>

            ${renderFileUploadTrigger({
              inputId: 'profile-avatar-file-input',
              id: 'profile-avatar-camera-btn',
              ariaLabel: 'Upload custom photo',
              title: 'Upload custom photo',
              className: 'absolute bottom-0 right-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-primary text-on-primary border-2 border-surface-container flex items-center justify-center shadow-lg cursor-pointer hover:brightness-110 active:scale-95 transition-transform',
              contentHtml: renderIcon('photo_camera', { className: 'text-lg', filled: true }),
              includeInput: true,
              accept: 'image/*'
            })}
          </div>

          <!-- Hero Info, Metrics & Chunky Kid Action Buttons -->
          <div class="flex-1 w-full flex flex-col gap-4 text-center lg:text-left min-w-0 reflow-shrink">
            <div class="flex flex-col lg:flex-row lg:items-start justify-between gap-3 w-full min-w-0">
              <div class="min-w-0">
                <h1 class="font-headline text-3xl sm:text-4xl font-black text-white break-words">${escapeHtml(currentHero.name)}</h1>
                <p class="text-sm sm:text-base text-on-surface-variant font-bold mt-0.5 break-words">${escapeHtml(currentHero.title || 'Little Hero Adventurer')}</p>
              </div>

              <!-- Honest Streak Pill & PIN-Gated Edit Hero Profile Shortcut -->
              <div class="flex flex-wrap items-center justify-center lg:justify-end gap-2.5 shrink-0">
                <div id="profile-streak-badge" class="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] rounded-full bg-secondary/15 border-2 border-secondary/50 text-secondary text-xs sm:text-sm font-black shadow-sm shrink-0">
                  ${renderIcon('local_fire_department', { className: 'text-secondary text-base', filled: true })}
                  <span>${escapeHtml(streakLabel)}</span>
                </div>
                <button
                  id="profile-edit-hero-btn"
                  type="button"
                  title="Edit hero name, learning tier, and habits (Parent PIN required)"
                  class="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] min-w-[44px] rounded-xl bg-surface-container-low hover:bg-surface-container-high border-2 border-tertiary/70 hover:border-tertiary text-tertiary font-headline text-xs sm:text-sm font-black chunky-btn-sm transition-all active:scale-95 shrink-0"
                >
                  ${renderIcon('shield_lock', { className: 'text-base text-tertiary shrink-0' })}
                  <span>Edit Hero Profile</span>
                </button>
              </div>
            </div>

            <!-- Metric Row -->
            <div class="reflow-row justify-center lg:justify-start gap-2.5">
              <div class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-secondary/15 border border-secondary/40 text-secondary text-xs sm:text-sm font-black">
                ${renderIcon('monetization_on', { className: 'text-base text-secondary', filled: true })}
                <span>${escapeHtml(getHabitCoinsDisplay(currentHero))} Coins</span>
              </div>
              <div class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-tertiary/15 border border-tertiary/40 text-tertiary text-xs sm:text-sm font-black">
                ${renderIcon('star', { className: 'text-base text-tertiary', filled: true })}
                <span>${escapeHtml(getGoldPointsDisplay(currentHero))} Points</span>
              </div>
              <div id="profile-tier-badge" class="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-surface-container-highest/90 border border-outline-variant text-on-surface-variant text-xs sm:text-sm font-black">
                ${renderIcon('military_tech', { className: 'text-base text-on-surface-variant' })}
                <span>${escapeHtml(activeDifficultyLabel)}</span>
                ${renderIcon('lock', { className: 'text-sm text-on-surface-variant/80' })}
                ${renderIcon('edit', { className: 'text-sm text-on-surface-variant/80' })}
              </div>
            </div>

            <!-- Inline Photo Upload Error Banner (replaces blocking window.alert) -->
            ${uploadError ? `
              <div id="profile-upload-error-banner" role="alert" class="rounded-2xl bg-error-container/90 border-2 border-error/60 px-4 py-3 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-left">
                <div class="flex items-center gap-2.5 min-w-0">
                  ${renderIcon('warning', { className: 'text-error text-xl shrink-0' })}
                  <div class="min-w-0">
                    <p class="text-xs font-black text-on-error-container break-words">${escapeHtml(uploadError)}</p>
                    <p class="text-[11px] font-bold text-on-error-container/80">Try another image file or pick a preset avatar below.</p>
                  </div>
                </div>
                <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  ${renderFileUploadTrigger({
                    inputId: 'profile-avatar-file-input',
                    id: 'profile-upload-retry-btn',
                    label: 'Try Again',
                    className: 'min-h-[44px] min-w-[44px] px-3.5 py-2 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs font-black inline-flex items-center justify-center cursor-pointer active:scale-95'
                  })}
                  ${renderIconButton({
                    icon: 'close',
                    label: 'Dismiss photo upload error',
                    id: 'profile-upload-error-dismiss-btn',
                    className: 'w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-surface-container-high/80 hover:bg-surface-bright text-on-error-container flex items-center justify-center active:scale-95'
                  })}
                </div>
              </div>
            ` : ''}

            <!-- Three Chunky Avatar Action Buttons -->
            <div class="reflow-row justify-center lg:justify-start gap-3 pt-1">
              ${renderFileUploadTrigger({
                inputId: 'profile-avatar-file-input',
                id: 'profile-upload-photo-btn',
                className: 'inline-flex items-center gap-2 min-h-[48px] min-w-[44px] px-5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs sm:text-sm font-black border-2 border-tertiary/50 chunky-btn-sm cursor-pointer transition-all active:scale-95',
                contentHtml: `${renderIcon('add_a_photo', { className: 'text-base text-tertiary' })}<span>Upload Photo</span>`
              })}

              <button id="profile-design-hero-btn" type="button" aria-expanded="${designer.open ? 'true' : 'false'}" class="inline-flex items-center gap-2 min-h-[48px] min-w-[44px] px-5 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface text-xs sm:text-sm font-black border-2 border-tertiary/50 chunky-btn-sm transition-all active:scale-95">
                ${renderIcon('palette', { className: 'text-base text-tertiary' })}
                <span>Design your hero</span>
              </button>

              <button id="profile-preset-avatars-btn" type="button" aria-expanded="${presetPicker.open ? 'true' : 'false'}" class="inline-flex items-center gap-2 min-h-[48px] min-w-[44px] px-5 rounded-xl bg-primary hover:brightness-110 text-on-primary text-xs sm:text-sm font-black chunky-btn-sm transition-all active:scale-95">
                ${renderIcon('face', { className: 'text-base', filled: true })}
                <span>Preset Avatars</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      <!-- Expandable Inline Panels (DiceBear Designer & 9-Avatar Preset Picker) -->
      ${renderHeroDesigner(currentHero)}
      ${renderPresetAvatarPicker(currentHero)}

      <!-- SECTION 2: SWITCH ADVENTURER & ACTIVE COMPANION -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <!-- Left Column: Switch Adventurer -->
        <section aria-label="Switch Adventurer" class="rounded-3xl bg-surface-container border border-outline-variant/40 p-5 sm:p-6 flex flex-col gap-4 card-shadow">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Switch Adventurer</h2>
            <span class="text-xs font-black text-on-surface-variant px-3 py-1 rounded-full bg-surface-container-high">
              ${heroes.length} ${heroes.length === 1 ? 'Hero' : 'Heroes'}
            </span>
          </div>

          <div class="flex flex-col gap-3">
            ${heroes.map((h) => {
              const isSelected = currentHero.id === h.id;
              const hPersonalization = resolveHeroPersonalization(h, state.parentSettings);
              const hDiffLabel = formatDifficultyBadge(hPersonalization.gameDifficulty, 'short');
              const hPetId = String(h.activePetId || h.unlockedPetIds?.[0] || '1');
              const hPet = resolvePet(allPets, hPetId);
              const hPetName = hPet?.name || 'Companion Pet';

              return `
                <button
                  type="button"
                  data-hero-id="${escapeHtml(h.id)}"
                  aria-current="${isSelected ? 'true' : 'false'}"
                  class="select-hero-btn w-full min-h-[68px] flex items-center justify-between gap-3 p-3.5 rounded-2xl border-2 transition-all text-left active:scale-98 ${
                    isSelected
                      ? 'bg-surface-container-high border-primary shadow-[0_0_20px_rgba(78,222,163,0.2)]'
                      : 'bg-surface-container-low hover:bg-surface-container-high border-outline-variant/40 hover:border-tertiary/50'
                  }"
                >
                  <div class="flex items-center gap-3.5 min-w-0">
                    <img
                      class="w-14 h-14 rounded-full object-cover border-2 shrink-0 ${isSelected ? 'border-primary' : 'border-outline-variant'}"
                      src="${escapeHtml(safeImageUrl(h.avatar, KID_AVATARS[0].url))}"
                      alt="${escapeHtml(h.name)}"
                    />
                    <div class="min-w-0">
                      <div class="flex items-center gap-2 flex-wrap">
                        <h3 class="font-headline text-base font-black text-inverse-surface truncate">${escapeHtml(h.name)}</h3>
                        ${isSelected ? `
                          <span class="px-2.5 py-0.5 rounded-full bg-primary/20 text-primary text-[11px] font-black">Active</span>
                        ` : ''}
                      </div>
                      <div class="flex flex-wrap items-center gap-2 mt-0.5">
                        <span class="text-xs font-bold text-on-surface-variant" data-hero-tier-label>${escapeHtml(hDiffLabel)} · Lvl ${safeNumber(h.level, 1)}</span>
                        <span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-tertiary/15 text-tertiary text-[11px] font-black max-w-[160px] truncate">
                          <span aria-hidden="true">🐾</span>
                          <span class="truncate">${escapeHtml(hPetName)}</span>
                        </span>
                      </div>
                    </div>
                  </div>
                  ${isSelected
                    ? renderIcon('check_circle', { className: 'text-primary text-2xl shrink-0', filled: true })
                    : renderIcon('chevron_right', { className: 'text-on-surface-variant text-2xl shrink-0' })}
                </button>
              `;
            }).join('')}
          </div>
        </section>

        <!-- Right Column: Active Companion -->
        <section aria-label="Active Companion" class="rounded-3xl bg-surface-container border border-outline-variant/40 p-5 sm:p-6 flex flex-col justify-between gap-4 card-shadow">
          <div class="flex items-center justify-between gap-2">
            <h2 class="font-headline text-lg sm:text-xl font-black text-inverse-surface">Active Companion</h2>
            <span class="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-secondary/20 border border-secondary/40 text-secondary text-xs font-black">
              ${renderIcon('star', { className: 'text-sm text-secondary', filled: true })}
              <span>Lvl ${escapeHtml(petLevel)}</span>
            </span>
          </div>

          <div class="flex items-center gap-4 p-4 rounded-2xl bg-surface-container-low border border-outline-variant/40">
            <img
              class="w-20 h-20 rounded-full object-cover border-2 border-primary bg-surface-container-high shrink-0"
              src="${escapeHtml(petAvatarUrl)}"
              alt="${escapeHtml(petName)}"
            />
            <div class="min-w-0 flex-1 text-left">
              <span class="inline-block text-[10px] font-black uppercase tracking-wider text-tertiary bg-tertiary/15 px-2.5 py-0.5 rounded-full border border-tertiary/30">
                ${escapeHtml(petElement)} Companion
              </span>
              <h3 class="font-headline text-lg font-black text-inverse-surface truncate mt-1">${escapeHtml(petName)}</h3>
              ${petTitle ? `<p class="text-xs text-on-surface-variant font-medium truncate">"${escapeHtml(petTitle)}"</p>` : ''}
              <p class="text-xs font-bold text-primary mt-1 flex items-center gap-1">
                <span aria-hidden="true">⚡</span>
                <span>${escapeHtml(petHabitBonus)}</span>
              </p>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-3">
            <button id="profile-choose-pet-btn" type="button" class="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline text-xs sm:text-sm font-black border-2 border-tertiary/50 chunky-btn-sm transition-all active:scale-95">
              ${renderIcon('sync', { className: 'text-base text-tertiary' })}
              <span>Switch Pet</span>
            </button>
            <button id="profile-goto-sanctuary-btn" type="button" class="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl bg-primary hover:brightness-110 text-on-primary font-headline text-xs sm:text-sm font-black chunky-btn-sm transition-all active:scale-95">
              ${renderIcon('pets', { className: 'text-base', filled: true })}
              <span>Pet Sanctuary</span>
            </button>
          </div>
        </section>
      </div>

      <!-- SECTION 3: HERO PROFILE THEMES WARDROBE -->
      <section aria-label="Hero Profile Themes" class="rounded-3xl bg-surface-container border border-outline-variant/40 p-5 sm:p-6 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4 card-shadow">
        <div class="flex items-center gap-2.5 shrink-0">
          ${renderIcon('auto_awesome', { className: 'text-tertiary text-2xl' })}
          <div>
            <h2 class="font-headline text-base sm:text-lg font-black text-inverse-surface">Hero Profile Themes</h2>
            <p class="text-xs font-bold text-on-surface-variant">Wardrobe for ${escapeHtml(currentHero.name)}</p>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2.5">
          ${(() => {
            const ownedThemes = profileThemes.filter((theme) => unlockedThemes.includes(theme.id));
            const displayThemes = ownedThemes.length > 0
              ? ownedThemes
              : profileThemes.filter((theme) => theme.id === currentHero.equippedProfileTheme).slice(0, 1);

            return displayThemes.map((theme) => {
              const isEquipped = currentHero.equippedProfileTheme === theme.id;
              if (isEquipped) {
                return `
                  <button type="button" aria-pressed="true" class="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-primary/15 border-2 border-primary text-primary text-xs sm:text-sm font-black cursor-default">
                    ${renderIcon('check_circle', { className: 'text-base text-primary', filled: true })}
                    <span>${escapeHtml(theme.name)} (Equipped)</span>
                  </button>
                `;
              }
              return `
                <button type="button" data-equip-theme-id="${escapeHtml(theme.id)}" class="profile-equip-theme-btn inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-full bg-surface-container-high hover:bg-surface-bright border border-outline-variant text-on-surface text-xs sm:text-sm font-black transition-colors active:scale-95">
                  ${renderIcon(theme.badgeIcon || 'palette', { className: 'text-base text-tertiary', safe: true, fallback: 'palette' })}
                  <span>${escapeHtml(theme.name)} (Equip)</span>
                </button>
              `;
            }).join('');
          })()}

          <button id="profile-shop-themes-btn" type="button" class="inline-flex items-center gap-2 min-h-[44px] px-4 py-2 rounded-xl bg-secondary/20 hover:bg-secondary/30 border border-secondary/50 text-secondary text-xs sm:text-sm font-black transition-colors active:scale-95">
            ${renderIcon('storefront', { className: 'text-base' })}
            <span>Shop Themes</span>
          </button>
        </div>
      </section>

      <!-- FOOTER: PARENTS & SETTINGS LINK -->
      <div class="flex flex-col items-center sm:items-end gap-1.5 pt-1">
        <button id="profile-parent-portal-btn" type="button" class="inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 rounded-xl bg-surface-container-high hover:bg-surface-bright border-2 border-dashed border-outline-variant hover:border-tertiary text-on-surface-variant hover:text-on-surface font-headline text-xs sm:text-sm font-black transition-colors active:scale-95">
          ${renderIcon('shield', { className: 'text-tertiary text-lg' })}
          <span>Parents &amp; Settings</span>
        </button>
        <p id="profile-parent-portal-hint" class="text-xs font-bold text-on-surface-variant text-center sm:text-right">
          Hero details, reading level &amp; safety
        </p>
      </div>

    </div>
  `;
}

export function attachProfileListeners() {
  const backBtn = document.getElementById('profile-back-btn');
  if (backBtn) {
    backBtn.addEventListener('click', () => {
      Sound.click();
      store.navigate(store.getState().previousView || 'dashboard');
    });
  }

  const shopThemesBtn = document.getElementById('profile-shop-themes-btn');
  if (shopThemesBtn) {
    shopThemesBtn.addEventListener('click', () => {
      Sound.click();
      openShopThemes();
    });
  }

  // Profile Active Pet Companion Actions
  const choosePetBtn = document.getElementById('profile-choose-pet-btn');
  if (choosePetBtn) {
    choosePetBtn.addEventListener('click', () => {
      Sound.bloop();
      store.openPetSelectionModal('switch');
    });
  }

  const sanctuaryBtn = document.getElementById('profile-goto-sanctuary-btn');
  if (sanctuaryBtn) {
    sanctuaryBtn.addEventListener('click', () => {
      Sound.whoosh();
      store.navigate('pet_sanctuary');
    });
  }

  // PIN-gated Edit Hero Profile shortcut (skips PIN modal if parent session is already unlocked)
  const editHeroBtn = document.getElementById('profile-edit-hero-btn');
  if (editHeroBtn) {
    editHeroBtn.addEventListener('click', () => {
      Sound.click();
      const activeHero = store.getState().selectedHero;
      const intent = {
        targetAction: 'edit-hero',
        heroId: activeHero?.id || null,
        returnView: 'profile'
      };
      const isUnlocked =
        typeof store.isParentUnlocked === 'function' &&
        store.isParentUnlocked() &&
        !(typeof store.checkParentSessionTimeout === 'function' && store.checkParentSessionTimeout());
      if (isUnlocked) {
        if (typeof store.setPendingParentIntent === 'function') {
          store.setPendingParentIntent(intent);
        }
        store.navigate('parent_portal');
        return;
      }
      window.dispatchEvent(new CustomEvent('open-parent-modal', { detail: intent }));
    });
  }

  // Parents & Settings (dispatches open-parent-modal -> ParentLockModal PIN gate)
  const parentBtn = document.getElementById('profile-parent-portal-btn');
  if (parentBtn) {
    parentBtn.addEventListener('click', () => {
      Sound.click();
      window.dispatchEvent(new CustomEvent('open-parent-modal'));
    });
  }

  // Switch hero (clears module-level UI state immediately)
  document.querySelectorAll('.select-hero-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hId = btn.getAttribute('data-hero-id');
      if (hId) {
        resetProfileViewState();
        store.switchHero(hId);
      }
    });
  });

  // Equip unlocked theme
  document.querySelectorAll('.profile-equip-theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const themeId = btn.getAttribute('data-equip-theme-id');
      if (themeId) {
        store.equipProfileTheme(themeId);
      }
    });
  });

  // Profile Photo Upload (inline role="alert" error banner instead of window.alert)
  bindFileUploadTriggers();
  const avatarFileInput = document.getElementById('profile-avatar-file-input');
  if (avatarFileInput) {
    avatarFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const compressedDataUrl = await processProfilePhoto(file);
        const hero = store.getState().selectedHero;
        uploadError = '';
        presetPicker.pendingAvatar = null;
        store.editHero(hero.id, { avatar: safeImageUrl(compressedDataUrl, KID_AVATARS[0].url), avatarDesign: null });
        Sound.fanfare();
        store.notify();
      } catch (err) {
        uploadError = err?.message || 'Unable to upload photo. Please try another image.';
        store.notify();
      } finally {
        avatarFileInput.value = '';
      }
    });
  }

  // Dismiss inline upload error banner
  document.getElementById('profile-upload-error-dismiss-btn')?.addEventListener('click', () => {
    Sound.click();
    uploadError = '';
    store.notify();
  });

  // Design your hero (DiceBear avatars)
  document.getElementById('profile-design-hero-btn')?.addEventListener('click', () => {
    Sound.click();
    designer.open = !designer.open;
    designer.loadFailed = false;
    if (designer.open) {
      presetPicker.open = false;
      presetPicker.pendingAvatar = null;
    }
    store.notify();
  });

  document.getElementById('profile-designer-close-btn')?.addEventListener('click', () => {
    Sound.click();
    designer.open = false;
    store.notify();
  });

  document.querySelectorAll('[data-designer-style]').forEach((btn) => btn.addEventListener('click', () => {
    Sound.click();
    designer.style = btn.getAttribute('data-designer-style');
    designer.loadFailed = false;
    store.notify();
  }));

  document.querySelector('[data-designer-roll]')?.addEventListener('click', () => {
    Sound.whoosh?.();
    designer.roll += 1;
    store.notify();
  });

  document.querySelectorAll('[data-designer-pick]').forEach((btn) => btn.addEventListener('click', () => {
    const hero = store.getState().selectedHero;
    const design = { style: btn.getAttribute('data-style'), seed: btn.getAttribute('data-seed'), background: btn.getAttribute('data-bg') };
    if (!avatarMaker || !avatarMaker.isAvatarStyleLoaded(design.style)) return; // the faces are only on screen once the maker and style have loaded
    uploadError = '';
    store.editHero(hero.id, { avatar: safeImageUrl(avatarMaker.heroAvatarDataUrl(design), KID_AVATARS[0].url), avatarDesign: design });
    Sound.fanfare();
    designer.open = false;
    store.notify();
  }));

  // Preset Avatars 9-avatar picker (with custom photo confirmation guard)
  document.getElementById('profile-preset-avatars-btn')?.addEventListener('click', () => {
    Sound.click();
    presetPicker.open = !presetPicker.open;
    presetPicker.pendingAvatar = null;
    presetPicker.notice = '';
    if (presetPicker.open) {
      designer.open = false;
    }
    store.notify();
  });

  document.getElementById('close-preset-avatar-btn')?.addEventListener('click', () => {
    Sound.click();
    presetPicker.open = false;
    presetPicker.pendingAvatar = null;
    presetPicker.notice = '';
    store.notify();
  });

  document.querySelectorAll('[data-preset-avatar-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const avId = btn.getAttribute('data-preset-avatar-id');
      const av = KID_AVATARS.find((item) => item.id === avId);
      const hero = store.getState().selectedHero;
      if (!av || !hero) return;

      if (hasCustomPhoto(hero)) {
        Sound.click();
        presetPicker.pendingAvatar = av;
        presetPicker.notice = `Confirm below to replace ${hero.name || 'Hero'}'s custom photo with "${av.label}".`;
        store.notify();
        return;
      }

      uploadError = '';
      presetPicker.pendingAvatar = null;
      presetPicker.notice = `Awesome! "${av.label}" is now selected for ${hero.name || 'Hero'}'s passport.`;
      store.editHero(hero.id, { avatar: safeImageUrl(av.url, KID_AVATARS[0].url), avatarDesign: null });
      Sound.fanfare();
      store.notify();
    });
  });

  document.querySelector('[data-cancel-preset-avatar]')?.addEventListener('click', () => {
    Sound.click();
    presetPicker.pendingAvatar = null;
    presetPicker.notice = '';
    store.notify();
  });

  const confirmPresetBtn = document.querySelector('[data-confirm-preset-avatar]');
  confirmPresetBtn?.addEventListener('click', () => {
    const avId = confirmPresetBtn.getAttribute('data-confirm-preset-avatar');
    const av = KID_AVATARS.find((item) => item.id === avId);
    const hero = store.getState().selectedHero;
    if (!av || !hero) return;

    uploadError = '';
    presetPicker.pendingAvatar = null;
    presetPicker.notice = `Awesome! "${av.label}" is now selected for ${hero.name || 'Hero'}'s passport.`;
    store.editHero(hero.id, { avatar: safeImageUrl(av.url, KID_AVATARS[0].url), avatarDesign: null });
    Sound.fanfare();
    store.notify();
  });
}
