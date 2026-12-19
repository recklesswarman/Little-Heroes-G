import { store, KID_AVATARS } from '../state/store.js';
import { PROFILE_THEMES } from '../data/profileThemesData.js';
import { resolvePet } from '../state/customPets.js';
import { Sound } from '../audio/sfx.js';
import { processProfilePhoto } from '../utils/photoUploader.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { getCharacterSheet, getSavedSheetInfo, ensureCharacterSheet, checkCharacterSheet, getSheetCheck, sheetRefreshAdvice } from '../services/characterSheetService.js';
import { storyPetFor, heroSheetLook, storyPetName } from '../services/storySheetLook.js';
import { renderIcon } from '../utils/icon.js';
import {
  MAX_HERO_INTERESTS,
  MAX_HERO_INTEREST_LENGTH,
  mapDifficultyToReadingLevel,
  sanitizeInterestTag,
  sanitizeInterests,
  resolveHeroPersonalization
} from '../../shared/heroPersonalization.js';
import {
  HERO_INTEREST_QUICK_PICKS,
  READING_LEVEL_OPTIONS
} from '../../shared/heroPersonalizationPresets.js';

const DEFAULT_THEME_BG_GRADIENT =
  PROFILE_THEMES[0]?.bgGradient || 'from-[#081c15] via-[#0d281e] to-[#040e0b]';
const DEFAULT_THEME_PRIMARY_COLOR = PROFILE_THEMES[0]?.primaryColor || '#2ecc71';

function safeNumber(value, fallback = 0) {
  if (value === null || value === undefined || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function sanitizeCssClassList(value, fallback = DEFAULT_THEME_BG_GRADIENT) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || !/^[a-zA-Z0-9_\-\/\[\]#:\s]+$/.test(trimmed)) {
    return fallback;
  }
  return escapeHtml(trimmed);
}

function sanitizeHexColor(value, fallback = DEFAULT_THEME_PRIMARY_COLOR) {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!/^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(trimmed)) {
    return fallback;
  }
  return escapeHtml(trimmed);
}

// "Design your hero" panel state (this screen only).
const designer = { open: false, style: '', roll: 0, loadFailed: false };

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

function renderHeroDesigner(hero) {
  if (!designer.open) return '';
  if (!avatarMaker) {
    // Shown for the moment it takes to download the avatar maker; the screen redraws when it arrives.
    // After a failed download it waits for the panel to be opened again (no retry on every redraw).
    if (!designer.loadFailed) loadAvatarMaker().then(() => store.notify()).catch(() => { designer.loadFailed = true; store.notify(); });
    return `
      <div class="bg-surface-container rounded-4xl p-5 border-3 border-primary/40 card-shadow" data-hero-designer data-hero-designer-loading>
        <p class="font-black text-sm text-on-surface-variant">${designer.loadFailed ? 'Could not load the hero designer. Check the connection and try again.' : '🎨 Getting the hero designer ready…'}</p>
      </div>`;
  }
  designer.loadFailed = false;
  const { AVATAR_STYLES, avatarChoices } = avatarMaker;
  const style = designer.style || hero.avatarDesign?.style || 'adventurer';
  const choices = avatarChoices(hero.name || 'hero', style, designer.roll);
  const credit = AVATAR_STYLES.find((s) => s.id === style)?.credit || '';
  return `
      <div class="bg-surface-container rounded-4xl p-5 border-3 border-primary/40 card-shadow flex flex-col gap-4" data-hero-designer>
        <div class="flex items-center justify-between gap-2">
          <h3 class="font-headline text-lg font-black text-inverse-surface">🎨 Design your hero</h3>
          <button type="button" data-designer-roll class="px-3 py-2 rounded-xl bg-secondary/20 text-secondary font-black text-xs min-h-[44px] active:scale-95">🎲 New looks</button>
        </div>
        <div class="flex flex-wrap gap-2" role="group" aria-label="Avatar style">
          ${AVATAR_STYLES.map((s) => `<button type="button" data-designer-style="${s.id}" aria-pressed="${s.id === style}"
            class="px-3 py-2 rounded-xl text-xs font-black min-h-[44px] border-2 ${s.id === style ? 'bg-primary text-on-primary border-primary' : 'bg-surface-container-high text-on-surface-variant border-surface-container-highest'}">${s.emoji} ${s.label}</button>`).join('')}
        </div>
        <div class="grid grid-cols-3 sm:grid-cols-6 gap-3">
          ${choices.map((c) => `<button type="button" data-designer-pick data-style="${c.style}" data-seed="${escapeHtml(c.seed)}" data-bg="${c.background}"
            class="aspect-square rounded-full overflow-hidden border-3 border-surface-container-highest hover:border-primary active:scale-95 transition-transform" aria-label="Pick this look">
            <img src="${c.url}" alt="" class="w-full h-full" /></button>`).join('')}
        </div>
        <p class="text-[10px] font-bold text-on-surface-variant">Tap a face to make it your hero picture. Art: ${escapeHtml(credit)}, made with DiceBear.</p>
      </div>`;
}

// "Story look" card: the kid's character sheet that keeps their hero the same in every story picture.
// checking/checkFailed: the "Check this look" button (the same vision check new sheets get).
const sheetState = { drawing: false, failed: false, checking: false, checkFailed: false };

const storySheetLook = (hero, pet) => heroSheetLook(hero, pet);

/** The status line after a check: what is off, or that the look is fine; '' when it was never checked. */
function sheetCheckStatus(hero, look) {
  const advice = sheetRefreshAdvice(look, { petName: storyPetName(hero) });
  if (advice) return `Checked: ${advice.reasons.join(', and ')}. Tap "Draw it again" to fix it.`;
  return getSheetCheck(look)?.ok ? 'Checked: this look is good. Every bedtime story picture uses it.' : '';
}

function renderStorySheet(hero, pet) {
  const look = storySheetLook(hero, pet);
  const image = getCharacterSheet(look);
  const old = !image && getSavedSheetInfo(hero?.id);
  let status;
  if (sheetState.drawing) status = 'Drawing your story look… this takes a few seconds.';
  else if (sheetState.failed) status = 'The picture maker is busy. Try again in a minute.';
  else if (sheetState.checking) status = 'Checking this look… a few seconds.';
  else if (sheetState.checkFailed) status = "The check couldn't run right now. Try again in a minute.";
  else if (image) status = sheetCheckStatus(hero, look) || 'Every bedtime story picture uses this look, so your hero looks the same in every story.';
  else if (old) status = 'Your hero or companion changed, so the next story draws a new look.';
  else status = 'Your first bedtime story draws this look, or tap the button to draw it now.';
  return `
      <div class="bg-surface-container rounded-4xl p-5 border-3 border-tertiary/40 card-shadow flex flex-col sm:flex-row items-center gap-4" data-story-sheet>
        <div class="w-full sm:w-56 aspect-[4/3] rounded-3xl bg-surface-container-high border-2 border-tertiary/40 overflow-hidden flex items-center justify-center shrink-0">
          ${image
            ? `<img src="${safeImageUrl(image, '')}" alt="Story look: your hero and companion" class="w-full h-full object-cover" data-story-sheet-img />`
            : '<span class="text-5xl" aria-hidden="true">🖍️</span>'}
        </div>
        <div class="flex flex-col gap-2 text-left flex-1 min-w-0">
          <h3 class="font-headline text-lg font-black text-inverse-surface">📖 Story look</h3>
          <p class="text-xs font-bold text-on-surface-variant" data-story-sheet-status>${escapeHtml(status)}</p>
          <button type="button" data-story-sheet-draw ${sheetState.drawing ? 'disabled' : ''}
            class="self-start px-4 py-2 rounded-xl bg-tertiary text-on-tertiary font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">
            ${image ? '🔄 Draw it again' : '🖍️ Draw my story look'}</button>
          ${image ? `<button type="button" data-story-sheet-check ${sheetState.drawing || sheetState.checking ? 'disabled' : ''}
            class="self-start px-4 py-2 rounded-xl bg-surface-container-high text-on-surface border-2 border-tertiary/40 font-black text-xs min-h-[44px] active:scale-95 disabled:opacity-60">
            🔍 Check this look</button>` : ''}
        </div>
      </div>`;
}

export function renderProfileView() {
  const state = store.getState();
  const currentHero = state.selectedHero;
  const heroes = state.heroes;
  const profileThemes = state.profileThemes || [];

  // Find active profile theme object
  const activeTheme = profileThemes.find(t => t.id === currentHero.equippedProfileTheme) || profileThemes[0] || {
    id: 'theme_dragon_emerald',
    name: 'Emerald Dragon Guardian',
    desc: 'Lush dragon scales with glowing emerald borders.',
    bgGradient: 'from-[#081c15] via-[#0d281e] to-[#040e0b]',
    primaryColor: '#2ecc71',
    badgeIcon: 'shield',
    bannerPattern: '🐉'
  };

  const unlockedThemes = currentHero.unlockedThemes || [activeTheme.id];

  // Active Companion Pet for this kid's profile
  const activePetId = String(currentHero.activePetId || currentHero.unlockedPetIds?.[0] || '1');
  const allPets = typeof store.getAllPets === 'function' ? store.getAllPets() : (state.pets || []);
  const activePet = resolvePet(allPets, activePetId);
  const petLevel = store.getPetLevel(activePet.id);
  const unlockedPetsCount = (currentHero.unlockedPetIds || []).length;
  const personalization = resolveHeroPersonalization(currentHero, state.parentSettings);
  const activeDifficulty = personalization.gameDifficulty;
  const heroInterests = personalization.interests;
  const quickPickSuggestions = HERO_INTEREST_QUICK_PICKS.filter(
    (tag) => !heroInterests.some((existing) => existing.toLowerCase() === tag.toLowerCase())
  ).slice(0, 5);
  const difficultyOptions = [
    { id: 'easy', label: 'Easy · Pre-Reader (3-4)' },
    { id: 'medium', label: 'Medium · Early (5-6)' },
    { id: 'hard', label: 'Hard · Independent (7-9)' }
  ];
  const readingTierLabel = READING_LEVEL_OPTIONS.find((r) => r.id === personalization.readingLevel)?.label || 'Early';
  const storySparkLabel = heroInterests.length >= 2
    ? `${heroInterests[0]} & ${heroInterests[1]}`
    : heroInterests.length === 1
      ? heroInterests[0]
      : 'Gentle Starlight Quest';
  const libraryPickTitle = personalization.bookLevel === 1
    ? 'Level 1 Read-Along Books'
    : `Level ${personalization.bookLevel} Picture Books`;
  const libraryPickSubtitle = personalization.bookLevel === 1
    ? `Curated for ${readingTierLabel} tier with audio narration`
    : `Curated for ${readingTierLabel} tier adventures`;

  return `
    <div class="max-w-4xl mx-auto px-4 pt-4 pb-32 flex flex-col gap-6 animate-fade-in select-none">
      
      <!-- Top Navigation & Header -->
      <div class="reflow-toolbar gap-2">
        <button id="profile-back-btn" class="bg-surface-container hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-bold px-3.5 py-2.5 rounded-2xl border-2 border-surface-container-highest flex items-center gap-1.5 chunky-btn-sm active:scale-95 min-h-[44px] min-w-[44px] shrink-0">
          ${renderIcon('arrow_back', { className: 'text-base' })} Back to Quests
        </button>
        <div class="flex flex-wrap items-center gap-2 min-w-0">
          <span class="text-xs font-black uppercase text-secondary">Active Theme:</span>
          <span class="bg-surface-container-high px-3 py-1 rounded-full text-xs font-bold text-inverse-surface border border-secondary/40">
            ${escapeHtml(activeTheme.name)}
          </span>
        </div>
      </div>

      <!-- ACTIVE HERO IDENTITY CARD (Styled with Equipped Profile Theme) -->
      <div class="bg-linear-to-br ${sanitizeCssClassList(activeTheme.bgGradient)} rounded-4xl p-4 sm:p-8 border-3 border-primary/50 shadow-[0_12px_24px_rgba(0,0,0,0.6)] flex flex-col sm:flex-row items-center justify-between gap-6 relative w-full min-w-0">
        <!-- Ambient Decorative Glow (isolated inside its own overflow-hidden wrapper) -->
        <div class="absolute inset-0 overflow-hidden rounded-4xl pointer-events-none" aria-hidden="true">
          <div class="absolute -top-10 -right-10 w-48 h-48 bg-primary/20 rounded-full blur-3xl"></div>
          <div class="absolute -bottom-10 -left-10 w-48 h-48 bg-secondary/20 rounded-full blur-3xl"></div>
        </div>

        <div class="flex flex-col sm:flex-row items-center sm:items-start gap-5 w-full min-w-0 z-10">
          <div class="relative group shrink-0">
            <div class="w-24 h-24 sm:w-28 sm:h-28 rounded-full border-4 border-primary overflow-hidden shadow-2xl relative bg-surface-container-high">
              <img id="profile-avatar-display" class="w-full h-full object-cover" src="${escapeHtml(safeImageUrl(currentHero.avatar))}" alt="${escapeHtml(currentHero.name)}" />
              
              <!-- Hover/Tap Overlay -->
              <label for="profile-avatar-file-input" class="absolute inset-0 bg-black/60 backdrop-blur-[2px] opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center text-white cursor-pointer" title="Upload custom photo">
                ${renderIcon('photo_camera', { className: 'text-2xl' })}
                <span class="text-[9px] font-black uppercase tracking-wider mt-0.5">Upload</span>
              </label>
            </div>

            <!-- Quick Action Floating Camera Button -->
            <label for="profile-avatar-file-input" class="absolute -bottom-1 -right-1 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-primary text-on-primary border-2 border-surface-container-lowest flex items-center justify-center shadow-lg cursor-pointer hover:scale-110 active:scale-95 transition-transform" title="Upload child photo">
              ${renderIcon('add_a_photo', { className: 'text-lg' })}
            </label>

            <!-- Hidden File Input -->
            <input type="file" id="profile-avatar-file-input" accept="image/*" class="hidden" />
          </div>

          <div class="flex flex-col text-left w-full min-w-0 flex-1 reflow-shrink">
            <div class="reflow-row gap-2">
              <h1 class="font-headline text-2xl sm:text-3xl font-black text-white break-words min-w-0">${escapeHtml(currentHero.name)}</h1>
              <span class="bg-primary/25 text-primary text-[11px] font-black uppercase px-2.5 py-0.5 rounded-full border border-primary/40 shrink-0">
                ${escapeHtml(activeTheme.name)}
              </span>
            </div>
            <p class="text-xs text-white/80 font-bold break-words">${escapeHtml(currentHero.title || 'Little Hero Adventurer')}</p>

            <div class="reflow-row gap-x-3 gap-y-1 mt-2 text-xs font-black">
              <span class="text-secondary flex items-center gap-1">
                ${renderIcon('monetization_on', { className: 'text-sm', filled: true })}
                ${escapeHtml(currentHero.coins)} Tokens
              </span>
              <span class="text-tertiary flex items-center gap-1">
                ${renderIcon('star', { className: 'text-sm' })}
                ${escapeHtml(currentHero.points || 0)} Points
              </span>
              <span class="text-white/70 flex items-center gap-1">
                ${renderIcon('school', { className: 'text-sm' })}
                Level: ${currentHero.gameDifficulty === 'easy' ? 'Easy (Toddler 3-4)' : currentHero.gameDifficulty === 'hard' ? 'Hard (7-9)' : 'Medium (5-6)'}
              </span>
            </div>

            <!-- Inline Hero Name, Learning & Reading Tier, and Adventure Interests Personalization (No Parent PIN Required) -->
            <div class="mt-3 flex flex-col gap-3.5 bg-slate-950/55 border border-white/15 rounded-2xl p-3.5 sm:p-4 w-full max-w-2xl min-w-0">
              <div class="flex flex-col gap-1.5 w-full min-w-0">
                <label for="profile-hero-name-input" class="text-[11px] font-black uppercase tracking-wider text-white/80 shrink-0">
                  Hero Name
                </label>
                <div class="reflow-row sm:flex-nowrap gap-2 max-w-md">
                  <input
                    id="profile-hero-name-input"
                    type="text"
                    maxlength="32"
                    value="${escapeHtml(currentHero.name)}"
                    placeholder="Enter hero name"
                    class="flex-1 min-w-[140px] w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900/90 border border-white/20 focus:border-primary text-sm font-bold text-white placeholder-muted-accessible"
                  />
                  <button
                    id="profile-save-name-btn"
                    type="button"
                    class="min-h-[44px] min-w-[44px] px-5 py-2 rounded-xl bg-primary text-on-primary font-headline text-xs font-black active:scale-95 transition-transform shrink-0 cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              </div>

              <div class="flex flex-col gap-1.5 w-full min-w-0">
                <span class="text-[11px] font-black uppercase tracking-wider text-white/80">
                  Learning &amp; Reading Tier
                </span>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2 w-full min-w-0" role="group" aria-label="Learning and Reading Tier">
                  ${difficultyOptions
                    .map((opt) => {
                      const isSelected = activeDifficulty === opt.id;
                      return `
                        <button
                          type="button"
                          data-profile-difficulty="${opt.id}"
                          aria-pressed="${isSelected}"
                          class="profile-difficulty-btn w-full min-w-0 min-h-[44px] px-3.5 py-2 rounded-full text-xs font-black border transition-all active:scale-95 cursor-pointer text-center break-words ${
                            isSelected
                              ? 'bg-emerald-500 text-slate-950 border-emerald-400 shadow-sm'
                              : 'bg-slate-900/75 text-white/85 border-white/20 hover:border-primary/50 hover:text-white'
                          }"
                        >
                          ${opt.label}
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </div>

              <div class="flex flex-col gap-2 w-full min-w-0">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-[11px] font-black uppercase tracking-wider text-white/80">
                    Adventure Interests
                  </span>
                  <span class="text-[10px] font-bold text-white/60">${heroInterests.length}/${MAX_HERO_INTERESTS}</span>
                </div>
                <div class="reflow-row gap-3" id="profile-interests-list">
                  ${heroInterests.map((tag) => `
                    <span class="profile-interest-chip inline-flex items-center gap-1 min-h-[36px] pl-3 pr-1.5 rounded-full bg-teal-500/15 text-teal-200 border border-teal-400/35 text-xs font-bold max-w-full">
                      <span class="break-words min-w-0">${escapeHtml(tag)}</span>
                      <button
                        type="button"
                        class="profile-remove-interest-btn touch-target-min touch-target-expand text-teal-200/80 hover:text-white leading-none rounded-full cursor-pointer"
                        data-interest="${escapeHtml(tag)}"
                        aria-label="Remove ${escapeHtml(tag)}"
                      >×</button>
                    </span>
                  `).join('')}
                  <div class="reflow-row sm:w-auto gap-1.5">
                    <input
                      id="profile-add-interest-input"
                      type="text"
                      aria-label="Add adventure interest"
                      maxlength="${MAX_HERO_INTEREST_LENGTH}"
                      placeholder="+ Add interest"
                      ${heroInterests.length >= MAX_HERO_INTERESTS ? 'disabled' : ''}
                      class="flex-1 min-w-[120px] sm:flex-none sm:w-40 min-h-[44px] px-3 py-1.5 rounded-xl bg-slate-900/90 border border-white/20 focus:border-primary text-xs font-bold text-white placeholder-muted-accessible disabled:opacity-50"
                    />
                    <button
                      id="profile-add-interest-btn"
                      type="button"
                      ${heroInterests.length >= MAX_HERO_INTERESTS ? 'disabled' : ''}
                      class="min-h-[44px] min-w-[44px] px-3.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-white/20 text-xs font-black active:scale-95 transition-all cursor-pointer disabled:opacity-50 shrink-0"
                    >
                      Add
                    </button>
                  </div>
                </div>
                ${quickPickSuggestions.length && heroInterests.length < MAX_HERO_INTERESTS ? `
                  <div class="reflow-row gap-1.5 pt-0.5">
                    <span class="text-[11px] font-bold text-white/60 mr-1">Quick picks:</span>
                    ${quickPickSuggestions.map((tag) => `
                      <button
                        type="button"
                        data-quick-interest="${escapeHtml(tag)}"
                        class="profile-quick-pick-btn min-h-[44px] min-w-[44px] px-3 py-1.5 rounded-full bg-slate-900/70 border border-white/15 text-white/80 hover:text-white hover:border-teal-400/50 text-[11px] font-bold transition-colors cursor-pointer"
                      >${escapeHtml(tag)}</button>
                    `).join('')}
                  </div>
                ` : ''}
              </div>

              <div class="pt-2 border-t border-white/10 flex items-center gap-2 text-[11px] font-medium text-white/70 min-w-0">
                ${renderIcon('sync', { className: 'text-primary text-base shrink-0' })}
                <span class="break-words min-w-0">Synced to Bedtime Stories, Picture Book Library, and Adventure Map.</span>
              </div>
            </div>

            <!-- Profile Photo Upload & Options Buttons -->
            <div class="reflow-row gap-2 mt-3">
              <label for="profile-avatar-file-input" class="bg-white/20 hover:bg-white/30 text-white text-xs font-black px-3.5 py-1.5 rounded-xl border border-white/30 inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-xs min-h-[44px] min-w-[44px]">
                ${renderIcon('photo_camera', { className: 'text-sm' })}
                <span>Upload Photo</span>
              </label>

              <button id="profile-design-hero-btn" class="bg-white/20 hover:bg-white/30 text-white text-xs font-black px-3.5 py-1.5 rounded-xl border border-white/30 inline-flex items-center gap-1.5 active:scale-95 transition-all shadow-xs min-h-[44px] min-w-[44px]">
                <span aria-hidden="true">🎨</span>
                <span>Design your hero</span>
              </button>

              <!-- Reset to Default 3D Avatar -->
              <button id="profile-reset-avatar-btn" class="bg-surface-container/60 hover:bg-surface-container text-white/80 hover:text-white text-xs font-bold px-3 py-1.5 rounded-xl border border-white/20 inline-flex items-center gap-1 active:scale-95 transition-all min-h-[44px] min-w-[44px]" title="Reset to default 3D adventurer avatar">
                ${renderIcon('replay', { className: 'text-sm' })}
                <span>Preset Avatars</span>
              </button>
            </div>
          </div>
        </div>

        <div class="flex flex-col items-center sm:items-end gap-2 z-10 shrink-0">
          <div class="bg-surface-container/60 backdrop-blur-md px-4 py-2 rounded-2xl border border-white/20 flex items-center gap-2">
            ${renderIcon('local_fire_department', { className: 'text-secondary text-base' })}
            <span class="text-xs font-black text-white">${safeNumber(currentHero.streak, 5)} Day Streak!</span>
          </div>
          <span class="text-[11px] font-bold text-white/60">Theme: ${escapeHtml(activeTheme.bannerPattern)} ${escapeHtml(activeTheme.name)}</span>
        </div>
      </div>

      <!-- PERSONALIZED LIVE PREVIEW STRIP -->
      <section aria-label="Personalized content previews" class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <button
          id="profile-preview-story-btn"
          type="button"
          class="group bg-surface-container hover:bg-surface-container-high border-2 border-surface-container-highest hover:border-primary/40 rounded-3xl p-5 flex items-center justify-between gap-4 text-left transition-all active:scale-98 cursor-pointer card-shadow"
        >
          <div class="flex items-center gap-3.5 min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-primary/15 border border-primary/35 flex items-center justify-center text-primary shrink-0">
              ${renderIcon('auto_stories', { className: 'text-2xl', filled: true })}
            </div>
            <div class="min-w-0">
              <p class="font-headline text-sm font-black text-inverse-surface group-hover:text-primary transition-colors truncate">
                Tonight's Story Spark: ${escapeHtml(storySparkLabel)} (Ages ${escapeHtml(personalization.ageBand)})
              </p>
              <p class="text-xs font-medium text-on-surface-variant truncate mt-0.5">
                Personalized bedtime adventure ready for ${escapeHtml(currentHero.name)}
              </p>
            </div>
          </div>
          ${renderIcon('chevron_right', { className: 'text-on-surface-variant group-hover:text-primary shrink-0' })}
        </button>

        <button
          id="profile-preview-library-btn"
          type="button"
          class="group bg-surface-container hover:bg-surface-container-high border-2 border-surface-container-highest hover:border-secondary/40 rounded-3xl p-5 flex items-center justify-between gap-4 text-left transition-all active:scale-98 cursor-pointer card-shadow"
        >
          <div class="flex items-center gap-3.5 min-w-0">
            <div class="w-12 h-12 rounded-2xl bg-secondary/15 border border-secondary/35 flex items-center justify-center text-secondary shrink-0">
              ${renderIcon('menu_book', { className: 'text-2xl', filled: true })}
            </div>
            <div class="min-w-0">
              <p class="font-headline text-sm font-black text-inverse-surface group-hover:text-secondary transition-colors truncate">
                Library Pick: ${escapeHtml(libraryPickTitle)}
              </p>
              <p class="text-xs font-medium text-on-surface-variant truncate mt-0.5">
                ${escapeHtml(libraryPickSubtitle)}
              </p>
            </div>
          </div>
          ${renderIcon('chevron_right', { className: 'text-on-surface-variant group-hover:text-secondary shrink-0' })}
        </button>
      </section>

      ${renderHeroDesigner(currentHero)}

      ${renderStorySheet(currentHero, storyPetFor(currentHero))}

      <!-- ACTIVE COMPANION PET SHOWCASE (Saved to Kid's Profile) -->
      <div class="bg-surface-container rounded-4xl p-5 sm:p-6 border-3 border-secondary/40 card-shadow flex flex-col sm:flex-row items-center justify-between gap-5 relative overflow-hidden">
        <div class="flex items-center gap-4 z-10 w-full sm:w-auto">
          <div class="w-20 h-20 sm:w-24 sm:h-24 rounded-3xl bg-surface-container-high border-3 border-secondary/50 flex items-center justify-center p-2 shadow-inner shrink-0 relative">
            <img class="w-full h-full object-contain drop-shadow-md" src="${escapeHtml(safeImageUrl(activePet.avatar))}" alt="${escapeHtml(activePet.name)}" />
            <span class="absolute -bottom-1 -right-1 bg-secondary text-on-secondary font-headline text-[10px] font-black px-2 py-0.5 rounded-full border border-surface-container-lowest shadow-sm">
              Lvl ${petLevel}
            </span>
          </div>
          <div class="flex flex-col text-left min-w-0 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-[10px] font-black uppercase text-secondary tracking-wider bg-secondary/15 px-2.5 py-0.5 rounded-full border border-secondary/30">
                Active Companion • ${escapeHtml(activePet.element)}
              </span>
              <span class="text-[10px] font-bold text-on-surface-variant">
                ${unlockedPetsCount} Companions Unlocked
              </span>
            </div>
            <h3 class="font-headline text-lg sm:text-xl font-black text-inverse-surface truncate mt-1">${escapeHtml(activePet.name)}</h3>
            <p class="text-xs text-on-surface-variant line-clamp-1 italic">"${escapeHtml(activePet.title)}"</p>
            <div class="mt-1 text-[11px] font-bold text-primary flex items-center gap-1">
              <span>⚡</span>
              <span>${escapeHtml(activePet.habitBonus)}</span>
            </div>
          </div>
        </div>

        <div class="flex items-center gap-2.5 w-full sm:w-auto shrink-0 z-10">
          <button id="profile-choose-pet-btn" class="flex-1 sm:flex-initial bg-primary text-on-primary font-headline text-xs font-black px-4 py-2.5 rounded-xl chunky-btn-sm inline-flex items-center justify-center gap-1.5 active:scale-95 shadow-sm min-h-[44px]">
            ${renderIcon('pets', { className: 'text-sm' })}
            <span>Switch Pet</span>
          </button>
          <button id="profile-goto-sanctuary-btn" class="flex-1 sm:flex-initial bg-surface-container-high hover:bg-surface-bright text-on-surface font-headline text-xs font-black px-4 py-2.5 rounded-xl border border-surface-container-highest inline-flex items-center justify-center gap-1.5 active:scale-95 shadow-xs min-h-[44px]">
            ${renderIcon('cabin', { className: 'text-sm' })}
            <span>Pet Sanctuary</span>
          </button>
        </div>
      </div>

      <!-- HERO CHARACTERS GRID (Pick Adventurer) -->
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between">
          <h2 class="font-headline text-lg font-black text-inverse-surface flex items-center gap-2">
            ${renderIcon('group', { className: 'text-secondary' })}
            Switch Adventurer
          </h2>
          <span class="text-xs font-bold text-on-surface-variant">Tap to play as a different hero</span>
        </div>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
          ${heroes
            .map((h) => {
              const isSelected = currentHero.id === h.id;
              const kidDiff = h.gameDifficulty || 'medium';
              const hPetId = String(h.activePetId || (h.unlockedPetIds?.[0] || '1'));
              const hPet = resolvePet(allPets, hPetId);

              return `
              <button data-hero-id="${escapeHtml(h.id)}" class="select-hero-btn bg-surface-container rounded-3xl p-4 border-3 ${
                isSelected
                  ? 'border-primary bg-surface-container-high shadow-[0_0_24px_rgba(84,233,138,0.35)] scale-102'
                  : 'border-surface-container-highest hover:border-primary/50'
              } card-shadow flex flex-col items-center justify-center gap-2 transition-all active:scale-95 group text-center">
                
                <div class="w-16 h-16 sm:w-20 sm:h-20 rounded-full flex items-center justify-center shadow-inner border-2 border-surface-container-highest overflow-hidden">
                  <img class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-300" src="${escapeHtml(safeImageUrl(h.avatar))}" alt="${escapeHtml(h.name)}" />
                </div>

                <div class="flex flex-col items-center">
                  <h3 class="font-headline text-base font-black text-on-surface leading-tight">${escapeHtml(h.name)}</h3>
                  <span class="text-[10px] text-on-surface-variant font-bold">${escapeHtml(h.role)}</span>
                </div>

                <div class="bg-surface-container-highest px-2.5 py-0.5 rounded-full flex items-center gap-1 border border-surface-container-low text-[10px] font-black text-secondary">
                  <span>★ Lvl ${safeNumber(h.level, 1)}</span>
                  <span>• ${kidDiff === 'easy' ? 'Toddler' : kidDiff === 'hard' ? 'Hard' : 'Med'}</span>
                </div>

                <!-- Assigned Companion Pet -->
                <div class="bg-surface-container-highest/80 px-2 py-0.5 rounded-full flex items-center gap-1 text-[9px] font-black text-primary border border-primary/20 max-w-full truncate">
                  <span>🐾</span>
                  <span class="truncate">${escapeHtml(hPet.name)}</span>
                </div>

                ${
                  isSelected
                    ? `
                  <div class="w-full bg-primary text-on-primary text-[10px] font-black uppercase py-1 rounded-xl mt-0.5">
                    Active
                  </div>
                `
                    : `
                  <div class="w-full bg-surface-container-high text-on-surface-variant group-hover:text-primary text-[10px] font-black uppercase py-1 rounded-xl mt-0.5 transition-colors">
                    Select
                  </div>
                `
                }
              </button>
            `;
            })
            .join('')}
        </div>
      </div>

      <!-- PROFILE THEMES WARDROBE SECTION -->
      <div class="bg-surface-container rounded-4xl p-6 border-2 border-surface-container-highest card-shadow flex flex-col gap-4">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2.5">
            ${renderIcon('palette', { className: 'text-primary text-2xl' })}
            <div>
              <h2 class="font-headline text-lg font-black text-inverse-surface">Hero Profile Themes</h2>
              <p class="text-xs text-on-surface-variant font-bold">Equip custom backgrounds and badge styles for ${escapeHtml(currentHero.name)}</p>
            </div>
          </div>

          <button id="profile-shop-themes-btn" class="bg-secondary text-on-secondary font-headline text-xs font-black px-4 py-2 rounded-xl chunky-btn-sm inline-flex items-center justify-center gap-1.5 active:scale-95 hover:brightness-110 shadow-sm min-h-[44px]">
            ${renderIcon('storefront', { className: 'text-sm' })}
            Shop Themes
          </button>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 mt-1">
          ${(() => {
            const ownedThemes = profileThemes.filter(theme => unlockedThemes.includes(theme.id));
            const displayThemes = ownedThemes.length > 0
              ? ownedThemes
              : profileThemes.filter(theme => theme.id === currentHero.equippedProfileTheme).slice(0, 1);

            return displayThemes.map(theme => {
              const isEquipped = currentHero.equippedProfileTheme === theme.id;

              return `
                <div class="bg-linear-to-br ${sanitizeCssClassList(theme.bgGradient)} rounded-3xl p-4 border-2 ${isEquipped ? 'border-primary shadow-[0_0_16px_rgba(46,204,113,0.5)] ring-2 ring-primary' : 'border-white/10'} flex flex-col justify-between gap-3 text-left">
                  <div class="flex items-start justify-between">
                    <div class="w-10 h-10 rounded-xl bg-surface-container/60 backdrop-blur-md flex items-center justify-center text-xl shadow-sm" style="color: ${sanitizeHexColor(theme.primaryColor)};">
                      ${renderIcon(theme.badgeIcon)}
                    </div>
                    
                    ${isEquipped ? `
                      <span class="bg-primary text-on-primary font-headline text-[9px] font-black px-2 py-0.5 rounded-full uppercase shadow-sm">
                        Active Theme
                      </span>
                    ` : `
                      <span class="bg-white/20 text-white font-headline text-[9px] font-black px-2 py-0.5 rounded-full uppercase">
                        Unlocked
                      </span>
                    `}
                  </div>

                  <div>
                    <h3 class="font-headline text-sm font-black text-white">${escapeHtml(theme.name)}</h3>
                    <p class="text-[11px] text-white/70 font-medium line-clamp-2">${escapeHtml(theme.desc)}</p>
                  </div>

                  <div class="pt-2 border-t border-white/15 flex items-center justify-between">
                    <span class="text-[9px] font-black text-muted-accessible uppercase">${escapeHtml(theme.bannerPattern)} Skin</span>
                    
                    ${isEquipped ? `
                      <button type="button" disabled class="btn-disabled-surface text-xs font-black px-3 py-1.5 rounded-xl min-h-[44px] inline-flex items-center justify-center">
                        Equipped
                      </button>
                    ` : `
                      <button data-equip-theme-id="${escapeHtml(theme.id)}" class="profile-equip-theme-btn bg-primary text-on-primary font-headline text-xs font-black px-4 py-1.5 rounded-xl chunky-btn-sm hover:brightness-110 active:scale-95 shadow-sm min-h-[44px] inline-flex items-center justify-center">
                        Equip
                      </button>
                    `}
                  </div>
                </div>
              `;
            }).join('');
          })()}
        </div>
      </div>

      <!-- Quick Action: Open Parent Portal -->
      <div class="flex justify-center pt-1">
        <button id="profile-parent-portal-btn" class="bg-surface-container-high hover:bg-surface-bright text-on-surface-variant font-headline text-xs font-bold px-6 py-3.5 rounded-2xl border-2 border-dashed border-outline-variant flex items-center gap-2 chunky-btn-sm active:scale-95 min-h-[48px]">
          ${renderIcon('shield_person', { className: 'text-xl' })}
          <span>Open Parent Portal (Safety, Sliders & Learning Levels)</span>
        </button>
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
      store.navigate('shop');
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

  const parentBtn = document.getElementById('profile-parent-portal-btn');
  if (parentBtn) {
    parentBtn.addEventListener('click', () => {
      Sound.click();
      window.dispatchEvent(new CustomEvent('open-parent-modal'));
    });
  }

  // Switch hero
  document.querySelectorAll('.select-hero-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const hId = btn.getAttribute('data-hero-id');
      if (hId) {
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

  // Profile Photo Upload (Camera / File picker)
  const avatarFileInput = document.getElementById('profile-avatar-file-input');
  if (avatarFileInput) {
    avatarFileInput.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const compressedDataUrl = await processProfilePhoto(file);
        const hero = store.getState().selectedHero;
        store.editHero(hero.id, { avatar: safeImageUrl(compressedDataUrl, KID_AVATARS[0].url) });
        Sound.fanfare();
        store.notify();
      } catch (err) {
        alert(err.message || 'Unable to upload photo.');
      }
    });
  }

  // Design your hero (DiceBear avatars)
  document.getElementById('profile-design-hero-btn')?.addEventListener('click', () => {
    Sound.click();
    designer.open = !designer.open;
    designer.loadFailed = false;
    store.notify();
  });
  document.querySelectorAll('[data-designer-style]').forEach((btn) => btn.addEventListener('click', () => {
    Sound.click();
    designer.style = btn.getAttribute('data-designer-style');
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
    if (!avatarMaker) return; // the faces are only on screen once the maker has loaded
    store.editHero(hero.id, { avatar: safeImageUrl(avatarMaker.heroAvatarDataUrl(design), KID_AVATARS[0].url), avatarDesign: design });
    Sound.fanfare();
    designer.open = false;
    store.notify();
  }));

  // Story look: draw (or redraw) the kid's character sheet on the free image Worker.
  document.querySelector('[data-story-sheet-draw]')?.addEventListener('click', async () => {
    if (sheetState.drawing) return;
    Sound.click();
    const state = store.getState();
    const hero = state.selectedHero;
    const look = storySheetLook(hero, storyPetFor(hero));
    sheetState.drawing = true;
    sheetState.failed = false;
    sheetState.checkFailed = false;
    store.notify();
    const image = await ensureCharacterSheet(look, { redraw: Boolean(getCharacterSheet(look)) });
    sheetState.drawing = false;
    sheetState.failed = !image;
    if (image) Sound.fanfare();
    store.notify();
  });

  // Story look: run the vision check on the saved sheet now (wrong pet colour, painted words, pink or purple).
  document.querySelector('[data-story-sheet-check]')?.addEventListener('click', async () => {
    if (sheetState.checking || sheetState.drawing) return;
    Sound.click();
    const hero = store.getState().selectedHero;
    sheetState.checking = true;
    sheetState.checkFailed = false;
    store.notify();
    const check = await checkCharacterSheet(storySheetLook(hero, storyPetFor(hero)), { force: true });
    sheetState.checking = false;
    sheetState.checkFailed = !check;
    store.notify();
  });

  // Inline Hero Name Editing (updates selectedHero and heroes[0] immediately without Parent PIN)
  const heroNameInput = document.getElementById('profile-hero-name-input');
  const saveNameBtn = document.getElementById('profile-save-name-btn');
  const commitHeroName = () => {
    if (!heroNameInput) return;
    const nextName = heroNameInput.value.trim();
    const hero = store.getState().selectedHero;
    if (!hero || !nextName || nextName === hero.name) return;
    store.editHero(hero.id, { name: nextName });
    store.notify();
  };
  if (saveNameBtn) {
    saveNameBtn.addEventListener('click', () => {
      Sound.click();
      commitHeroName();
    });
  }
  if (heroNameInput) {
    heroNameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        commitHeroName();
      }
    });
    heroNameInput.addEventListener('blur', () => {
      commitHeroName();
    });
  }

  // Inline Learning Tier Selector (updates selectedHero and heroes[0] immediately without Parent PIN)
  document.querySelectorAll('.profile-difficulty-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextTier = btn.getAttribute('data-profile-difficulty');
      const hero = store.getState().selectedHero;
      if (!hero || !nextTier || !['easy', 'medium', 'hard'].includes(nextTier)) return;
      Sound.click();
      const prevExpectedReading = mapDifficultyToReadingLevel(hero.gameDifficulty || 'medium');
      const isReadingUncustomized = !hero.readingLevel || hero.readingLevel === prevExpectedReading;
      const updates = {
        gameDifficulty: nextTier,
        readingLevel: isReadingUncustomized ? mapDifficultyToReadingLevel(nextTier) : hero.readingLevel
      };
      store.editHero(hero.id, updates);
      store.notify();
    });
  });

  // Inline Adventure Interests Controls
  const addProfileInterestFromInput = () => {
    const input = document.getElementById('profile-add-interest-input');
    const hero = store.getState().selectedHero;
    if (!input || !hero) return;
    const clean = sanitizeInterestTag(input.value);
    if (!clean) return;
    const nextInterests = sanitizeInterests([...(hero.interests || []), clean]);
    input.value = '';
    Sound.click();
    store.editHero(hero.id, { interests: nextInterests });
    store.notify();
  };

  const addInterestBtn = document.getElementById('profile-add-interest-btn');
  if (addInterestBtn) {
    addInterestBtn.addEventListener('click', addProfileInterestFromInput);
  }
  const addInterestInput = document.getElementById('profile-add-interest-input');
  if (addInterestInput) {
    addInterestInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addProfileInterestFromInput();
      }
    });
  }

  document.querySelectorAll('.profile-remove-interest-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.getAttribute('data-interest');
      const hero = store.getState().selectedHero;
      if (!tag || !hero) return;
      const nextInterests = sanitizeInterests(
        (hero.interests || []).filter((item) => item.toLowerCase() !== tag.toLowerCase())
      );
      Sound.click();
      store.editHero(hero.id, { interests: nextInterests });
      store.notify();
    });
  });

  document.querySelectorAll('.profile-quick-pick-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tag = btn.getAttribute('data-quick-interest');
      const hero = store.getState().selectedHero;
      if (!tag || !hero) return;
      const nextInterests = sanitizeInterests([...(hero.interests || []), tag]);
      Sound.click();
      store.editHero(hero.id, { interests: nextInterests });
      store.notify();
    });
  });

  document.getElementById('profile-preview-story-btn')?.addEventListener('click', () => {
    Sound.click();
    store.navigate('bedtime_sanctuary');
  });

  document.getElementById('profile-preview-library-btn')?.addEventListener('click', () => {
    Sound.click();
    store.navigate('story_library');
  });

  // Reset Photo to Default 3D Avatar
  const resetAvatarBtn = document.getElementById('profile-reset-avatar-btn');
  if (resetAvatarBtn) {
    resetAvatarBtn.addEventListener('click', () => {
      const hero = store.getState().selectedHero;
      store.editHero(hero.id, { avatar: KID_AVATARS[0].url });
      Sound.fanfare();
      store.notify();
    });
  }
}
