/**
 * GiftCrateModal.js
 * Interactive 3D Unboxing & Delivery Crate Modal
 * Displays surprise gifts from parents (Instant Gifts & Habit Bounties)
 * featuring 3D <model-viewer> PBR reveal, WebXR AR, and voiced companion reactions.
 */

import { modelViewerLightingAttrs } from '../utils/modelViewerTint.js';
import { modelViewerMotionAttrs } from '../utils/modelViewerMotion.js';
import { renderItemCredit } from '../utils/itemCredit.js';
import { store } from '../state/store.js';
import { celebrateItem } from '../services/rewardCelebration.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { formatItemCategory, getCompanionCopy } from '../utils/userCopy.js';
import { guardReplyText } from '../services/companionSafety.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';
import { safeSplineEmbedUrl } from '../utils/safeSplineUrl.js';
import { realModelUrl } from '../utils/itemModel.js';
import { speakCompanion } from '../services/voiceService.js';
import { buildLabelInName } from '../utils/ariaControls.js';
import { modalDialogAttrs } from '../utils/modalDialogA11y.js';

const ALLOWED_GIFT_CRATE_CATEGORIES = new Set(['gear', 'furniture', 'toy', 'boss', 'food']);
const getCrateVoiceLine = (item) => item?.petVoiceLine || item?.companionReaction || item?.cheerVoiceLine || item?.voiceLine || '';

function normalizeGiftCrateCategory(rawCategory, fallbackCategory = null) {
  const resolve = (val) => {
    if (typeof val !== 'string') return null;
    const normalized = val.trim().toLowerCase();
    if (ALLOWED_GIFT_CRATE_CATEGORIES.has(normalized)) return normalized;
    if (normalized === 'snacks' || normalized === 'snack' || normalized === 'treat') return 'food';
    if (normalized === 'pet toys' || normalized === 'toys') return 'toy';
    return null;
  };
  return resolve(rawCategory) || resolve(fallbackCategory) || 'gear';
}

export function renderGiftCrateWidget() {
  const state = store.getState();
  if (state.activeView === 'parent_portal' || state.activeView === 'parent_studio') return ''; // the parent's screen never shows a kid's surprise
  const currentHeroId = state.selectedHero?.id || 'hero_1';
  const crates = store.getGiftCratesForHero(currentHeroId);

  if (!crates.length) return '';

  const activeCrate = crates[0];
  const item = activeCrate.item || {};
  const displayItemName = item.name || 'New Hero Creation!';

  return `
    <button type="button" id="floating-gift-crate-banner" 
      class="btn-reset fixed bottom-20 left-4 sm:bottom-24 sm:left-6 z-50 animate-bounce cursor-pointer group"
      aria-label="${escapeHtml(buildLabelInName(`Surprise Gift! ${displayItemName}`, 'Open'))}"
      data-gift-crate-action="open"
      data-crate-id="${escapeHtml(activeCrate.id)}">
      <div class="bg-linear-to-r from-amber-500 via-yellow-400 to-orange-500 p-1 rounded-2xl shadow-2xl shadow-amber-500/50 flex items-center gap-3 pr-4 pl-3 py-2 border-2 border-white/80 hover:scale-105 transition-transform">
        <div class="w-12 h-12 bg-white/20 rounded-xl flex items-center justify-center text-3xl animate-pulse" aria-hidden="true">
          🎁
        </div>
        <div class="text-left">
          <div class="text-[10px] uppercase font-black tracking-wider text-amber-950 flex items-center gap-1">
            <span class="inline-block w-2 h-2 rounded-full bg-red-600 animate-ping" aria-hidden="true"></span>
            Surprise Gift!
          </div>
          <div class="text-xs font-bold text-amber-950 truncate max-w-[130px]">
            ${escapeHtml(displayItemName)}
          </div>
        </div>
      </div>
    </button>
  `;
}

export function renderGiftCrateModal() {
  const state = store.getState();
  const crateId = state.activeUnboxingCrateId;
  if (!crateId) return '';

  const crate = store.findGiftCrate(crateId);
  if (!crate) return '';
  const currentHeroId = state.selectedHero?.id || 'hero_1';
  const forThisKid = !crate.targetChildProfile || crate.targetChildProfile === 'all' || crate.targetChildProfile === currentHeroId;
  if (state.activeView === 'parent_portal' || state.activeView === 'parent_studio' || !forThisKid) return '';

  const item = crate.item || {};
  const splineEmbedUrl = safeSplineEmbedUrl(item.splineUrl);
  const iframeTitle = item.name ? `${item.name} 3D Preview` : '3D Gift Preview';
  const isOpened = store.isGiftCrateOpenFor(crate, currentHeroId);
  const safeCategory = normalizeGiftCrateCategory(item.category, crate.category);
  const safeRefillTarget = typeof item.statRefillTarget === 'string' && item.statRefillTarget.trim()
    ? item.statRefillTarget.trim().toUpperCase()
    : '';
  const foodServings = safeCategory === 'food'
    ? Math.max(1, Number(item.quantityPerPurchase || item.quantity || item.maxServings) || 3)
    : 0;
  const activePet = store.getActivePet?.();
  const companion = getCompanionCopy(activePet);
  const rawVoiceLine = getCrateVoiceLine(item);
  const displayVoiceLine = rawVoiceLine
    ? guardReplyText(rawVoiceLine, {
      petName: companion.shortName,
      childName: state.selectedHero?.name || 'Little Hero',
      heroId: currentHeroId,
      allowShort: true
    }).text
    : '';

  let categoryBadge = '👑 Pet Wearable Gear';
  let categoryColor = 'from-purple-500 to-indigo-600';
  if (safeCategory === 'furniture') {
    categoryBadge = '🛋️ Hero HQ Furniture';
    categoryColor = 'from-blue-500 to-cyan-600';
  } else if (safeCategory === 'toy') {
    categoryBadge = '🎾 Pet Pen Toy';
    categoryColor = 'from-emerald-500 to-teal-600';
  } else if (safeCategory === 'food') {
    categoryBadge = '🍎 Pet Snack Treat';
    categoryColor = 'from-amber-500 to-orange-600';
  } else if (item.category === 'Hero Gear') {
    categoryBadge = '🦸 Hero Gear';
  } else if (item.category === 'Badges' || item.category === 'Trophies') {
    categoryBadge = '🏆 For the Hero HQ Shelf';
  } else if (safeCategory === 'boss') {
    categoryBadge = '👾 AR Quest Boss';
    categoryColor = 'from-rose-500 to-red-600';
  }

  return `
    <div id="gift-crate-modal-backdrop" class="fixed inset-0 z-100 flex items-center justify-center p-4 bg-black/85 backdrop-blur-md animate-fadeIn">
      <div ${modalDialogAttrs('gift-crate', 'gift-crate-modal-title')} class="relative w-full max-w-md max-h-[90vh] overflow-y-auto my-auto bg-linear-to-b from-slate-900 to-slate-950 border-2 border-amber-400/50 rounded-3xl p-6 text-center text-white shadow-2xl">
        
        <!-- Background Glowing Ray Aura -->
        <div class="absolute -top-24 -left-24 w-72 h-72 bg-amber-500/20 rounded-full blur-3xl pointer-events-none"></div>
        <div class="absolute -bottom-24 -right-24 w-72 h-72 bg-purple-500/20 rounded-full blur-3xl pointer-events-none"></div>

        <!-- Close button (always visible for both unopened and opened crates) -->
        <button id="gift-crate-close-btn" type="button" data-gift-crate-action="close"
          aria-label="Close gift crate"
          class="absolute top-4 right-4 z-10 w-11 h-11 min-w-[44px] min-h-[44px] rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center text-lg active:scale-95 transition-colors cursor-pointer" title="Close Gift Crate">
          <span aria-hidden="true">✕</span>
        </button>

        <!-- Header -->
        <div class="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-linear-to-r ${categoryColor} text-white text-xs font-bold uppercase tracking-wider mb-3 shadow-lg">
          ${categoryBadge}
        </div>

        ${!isOpened ? `
          <!-- UNOPENED CRATE STATE -->
          <div class="py-6 flex flex-col items-center">
            <button type="button" class="btn-reset relative cursor-pointer group" aria-label="${escapeHtml(buildLabelInName('TAP ME!', 'Open surprise gift box'))}" data-gift-crate-action="unbox" data-crate-id="${escapeHtml(crate.id)}">
              <!-- Golden Chest -->
              <div class="w-40 h-40 bg-linear-to-tr from-amber-600 via-yellow-400 to-amber-500 rounded-3xl border-4 border-yellow-200 shadow-2xl flex items-center justify-center text-7xl shadow-amber-500/50 transform group-hover:scale-105 group-hover:rotate-1 transition-all duration-300 animate-pulse" aria-hidden="true">
                🎁
              </div>
              <div class="absolute -top-2 -right-2 badge-accent-alert text-xs font-black px-2 py-0.5 rounded-full shadow-md animate-bounce">
                TAP ME!
              </div>
            </button>

            <h2 id="gift-crate-modal-title" class="text-2xl font-black text-white mt-6 mb-1">
              Surprise from Mom & Dad!
            </h2>
            <p class="text-slate-300 text-sm max-w-xs mb-6">
              A special 3D creation was crafted just for you! Tap the gift box to unlock it!
            </p>

            <button type="button" data-gift-crate-action="unbox" data-crate-id="${escapeHtml(crate.id)}"
              class="w-full py-4 px-6 min-h-[50px] rounded-2xl bg-linear-to-r from-amber-400 to-yellow-500 text-slate-950 font-black text-lg shadow-xl shadow-amber-500/30 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2">
              <span>✨ Open Gift Box ✨</span>
            </button>
          </div>
        ` : `
          <!-- REVEALED 3D ITEM STATE -->
          <div class="py-2 flex flex-col items-center animate-fadeIn">
            
            <!-- 3D Stage / Model Viewer -->
            <div class="w-full h-56 bg-slate-950/80 rounded-2xl border border-white/10 overflow-hidden relative mb-4 shadow-inner flex items-center justify-center">
              ${realModelUrl(item) ? `
                <model-viewer
                  src="${escapeHtml(safeImageUrl(realModelUrl(item)))}"
                  alt="${escapeHtml(item.name) || '3D Model'}"
                  ${modelViewerMotionAttrs(item.animations?.idle)}
                  camera-controls 
                  shadow-intensity="1.2"
                  ${modelViewerLightingAttrs(item.lighting)}
                  ${/^#[0-9a-f]{6}$/i.test(item.modelTint || '') ? `data-tint="${item.modelTint}"` : ''}
                  ar
                  ar-modes="webxr scene-viewer quick-look"
                  style="width: 100%; height: 100%; background-color: transparent;">
                  <button slot="ar-button" class="absolute bottom-2 right-2 px-3 py-1.5 rounded-xl bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-1 shadow-lg">
                    📱 View in Room
                  </button>
                </model-viewer>
              ` : splineEmbedUrl ? `
                <iframe src="${escapeHtml(splineEmbedUrl)}" title="${escapeHtml(iframeTitle)}" sandbox="allow-scripts" referrerpolicy="no-referrer" frameborder="0" width="100%" height="100%" class="rounded-xl"></iframe>
              ` : `
                ${safeImageUrl(item.image || '')
                  ? `<img src="${escapeHtml(safeImageUrl(item.image))}" alt="${escapeHtml(item.name || '')}" class="max-h-full max-w-full object-contain animate-bounce" />`
                  : `<div class="text-6xl animate-bounce">${escapeHtml(item.emoji || '✨')}</div>`}
              `}
            </div>

            <!-- Item Name & Lore -->
            <h2 id="gift-crate-modal-title" class="text-2xl font-black text-amber-300 mb-1">
              ${escapeHtml(item.name) || 'Hero Creation'}
            </h2>
            <p class="text-slate-300 text-xs leading-relaxed max-w-sm mb-3">
              ${escapeHtml(item.desc || item.description) || 'A heroic parent-crafted marvel for your adventures.'}
            </p>
            ${renderItemCredit(item)}

            <!-- Stat Buff Tag -->
            <div class="flex items-center gap-2 mb-4">
              ${item.statBonusLabel ? `
                <span class="px-3 py-1 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold flex items-center gap-1">
                  ⚡ ${escapeHtml(item.statBonusLabel)}
                </span>
              ` : ''}
              ${item.comfortBuffLabel ? `
                <span class="px-3 py-1 rounded-xl bg-blue-500/20 text-blue-300 border border-blue-500/40 text-xs font-bold flex items-center gap-1">
                  🛋️ ${escapeHtml(item.comfortBuffLabel)}
                </span>
              ` : ''}
              ${safeRefillTarget ? `
                <span class="px-3 py-1 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-xs font-bold flex items-center gap-1">
                  💖 Refills ${escapeHtml(safeRefillTarget)}
                </span>
              ` : ''}
              ${foodServings > 0 ? `
                <span class="px-3 py-1 rounded-xl bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-bold flex items-center gap-1">
                  🍎 ${escapeHtml(String(foodServings))}x Servings Added
                </span>
              ` : ''}
            </div>

            <!-- Companion Spoken Reaction -->
            ${displayVoiceLine ? `
              <div class="w-full bg-white/5 border border-white/10 rounded-2xl p-3 flex items-start gap-2.5 text-left mb-4">
                <span class="text-2xl" aria-hidden="true">${companion.emojiHtml}</span>
                <div class="flex-1 min-w-0">
                  <div class="text-[11px] font-extrabold uppercase tracking-wider text-amber-300 mb-0.5">
                    ${companion.shortNameHtml} says
                  </div>
                  <div class="text-xs text-amber-100 font-medium italic">
                    "${escapeHtml(displayVoiceLine)}"
                  </div>
                </div>
                <button type="button"
                  data-gift-crate-action="replay-voice"
                  class="text-amber-400 hover:text-amber-300 p-1 cursor-pointer transition-colors"
                  data-crate-id="${escapeHtml(crate.id)}"
                  title="Replay ${companion.shortNameHtml}'s Voice"
                  aria-label="Replay ${companion.shortNameHtml}'s Voice">
                  🔊
                </button>
              </div>
            ` : ''}

            <!-- Action Button -->
            <button type="button"
              data-gift-crate-action="claim"
              data-crate-category="${escapeHtml(safeCategory)}"
              class="w-full py-3.5 px-6 min-h-[50px] rounded-2xl bg-linear-to-r from-emerald-400 to-green-500 text-slate-950 font-black text-sm shadow-xl shadow-green-500/20 hover:scale-[1.02] active:scale-95 transition-all flex items-center justify-center gap-2">
              <span>🚀 Use My New ${escapeHtml(formatItemCategory(safeCategory))}!</span>
            </button>
          </div>
        `}
      </div>
    </div>
  `;
}

export function attachGiftCrateListeners() {
  window.replayCrateCompanionVoice = (crateId) => {
    const targetCrateId = crateId || store.state.activeUnboxingCrateId;
    const crate = store.findGiftCrate(targetCrateId);
    const item = crate?.item || {};
    const voiceText = getCrateVoiceLine(item);
    if (voiceText && window.speakCompanionText) {
      window.speakCompanionText(voiceText);
    }
  };

  window.openActiveGiftCrate = (crateId) => {
    store.state.activeUnboxingCrateId = crateId;
    store.notify();
  };

  window.closeGiftCrateModal = () => {
    store.state.activeUnboxingCrateId = null;
    store.notify();
  };

  if (typeof document !== 'undefined') {
    const backdrop = document.getElementById('gift-crate-modal-backdrop');
    if (backdrop && !backdrop._giftCrateBound) {
      backdrop._giftCrateBound = true;
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          window.closeGiftCrateModal?.();
        }
      });
    }
  }

  window.unboxGiftCrate = (crateId) => {
    const crate = store.findGiftCrate(crateId);
    if (!crate) return;

    // The item goes to the kid who opened it (and only that kid).
    store.openGiftCrate(crateId, store.state.selectedHero?.id);

    const item = crate.item || {};
    celebrateItem(item, { event: 'unbox' });

    const voiceText = getCrateVoiceLine(item);
    if (voiceText && window.speakCompanionText) {
      window.speakCompanionText(voiceText);
    }

    store.notify();
  };

  window.claimAndNavigateItem = (category) => {
    const safeCategory = normalizeGiftCrateCategory(category);
    window.closeGiftCrateModal();
    if (safeCategory === 'furniture') {
      store.navigate('hero_hq');
    } else if (safeCategory === 'toy') {
      store.navigate('pet_sanctuary');
    } else if (safeCategory === 'boss') {
      store.navigate('battle');
    } else {
      store.navigate('pet_sanctuary');
    }
  };

  window.speakCompanionText = (text) => {
    if (!text) return;
    const petId = store.getActivePet?.()?.id || store.state?.equippedPetId || 'rex';
    speakCompanion(text, petId).catch((err) => {
      console.warn('Gift crate companion speech notice:', err);
    });
  };

  document.querySelectorAll('[data-gift-crate-action]').forEach((el) => {
    if (el._giftCrateBound) return;
    el._giftCrateBound = true;
    el.addEventListener('click', () => {
      const action = el.dataset.giftCrateAction;
      if (action === 'open') {
        window.openActiveGiftCrate(el.dataset.crateId);
      } else if (action === 'unbox') {
        window.unboxGiftCrate(el.dataset.crateId);
      } else if (action === 'close') {
        window.closeGiftCrateModal();
      } else if (action === 'replay-voice') {
        window.replayCrateCompanionVoice(el.dataset.crateId);
      } else if (action === 'claim') {
        window.claimAndNavigateItem(el.dataset.crateCategory);
      }
    });
  });
}
