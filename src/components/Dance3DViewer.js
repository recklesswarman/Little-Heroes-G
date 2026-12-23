// Dance3DViewer: Reusable 3D Pet Dance Coach Component for Movement Studio
// Embeds a responsive 3D dance coach canvas with real-time beat bouncing on a neon disco turntable,
// 6 distinct gross motor dance choreographies, and Freeze-Dance ice statue transformations.

import { DANCE_MOVES } from '../data/danceMovesData.js';
import { resolveCustomPet, buildCustomPet3DProfile } from '../state/petProfileResolver.js';
import { reportError } from '../services/telemetryService.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { safeImageUrl } from '../utils/safeImageUrl.js';

// Cache active 3D dance instances and monotonic mount tokens by canvas ID
const activeDanceInstances = new Map();
const mountTokens = new Map();

function resolveFallbackPetProfile(pet, resolvedPetId) {
  const customPet = resolveCustomPet(pet || resolvedPetId);
  if (customPet) {
    return buildCustomPet3DProfile(customPet);
  }
  return {
    isCustom: false,
    avatar: '',
    emoji: '🦖',
    name: (pet && typeof pet === 'object' && pet.name) ? pet.name : 'Companion'
  };
}

export function renderDance3DViewer({
  canvasId = 'dance-coach-3d-canvas',
  petId = 'rex',
  pet = null,
  stage = 1,
  width = 240,
  height = 240,
  currentMove = 'dino_march',
  bpm = 118,
  showBadge = true
} = {}) {
  const resolvedPetId = (pet && pet.id !== undefined && pet.id !== null) ? String(pet.id) : String(petId || 'rex');
  const profile = resolveFallbackPetProfile(pet, resolvedPetId);
  const moveData = DANCE_MOVES[currentMove] || DANCE_MOVES.dino_march;
  const fallbackAvatar = profile?.isCustom ? safeImageUrl(profile.avatar, '') : '';
  const fallbackEmoji = escapeHtml(profile?.emoji || '🦖');
  const fallbackName = escapeHtml(profile?.name || 'Companion');

  return `
  <div id="${escapeHtml(canvasId)}-wrapper" class="dance-3d-viewer-wrapper relative flex flex-col items-center justify-center select-none w-full max-w-[${width}px] mx-auto group">
    
    <!-- Neon Disco Stage Lighting Aura -->
    <div class="absolute -inset-3 bg-radial from-cyan-500/20 via-pink-500/10 to-transparent rounded-full blur-xl pointer-events-none transition-all duration-700"></div>

    <!-- 3D Canvas Stage Container -->
    <div class="relative w-[${width}px] h-[${height}px] flex items-center justify-center overflow-visible">
      <canvas 
        id="${escapeHtml(canvasId)}" 
        width="${width}" 
        height="${height}" 
        class="dance-3d-canvas w-full h-full object-contain pointer-events-auto"
        data-pet-id="${escapeHtml(resolvedPetId)}"
        data-stage="${stage}"
        data-move="${escapeHtml(currentMove)}"
        data-bpm="${bpm}"
      ></canvas>

      <!-- 2D Fallback Graphic (Shown if WebGL/Canvas fails) -->
      <div id="${escapeHtml(canvasId)}-fallback" class="hidden w-28 h-28 flex items-center justify-center animate-bounce">
        ${fallbackAvatar
          ? `<img src="${escapeHtml(fallbackAvatar)}" alt="${fallbackName}" class="w-24 h-24 rounded-full object-cover border-2 border-cyan-400/60 shadow-lg" />`
          : `<span class="text-6xl filter drop-shadow-[0_8px_16px_rgba(0,0,0,0.5)]">${fallbackEmoji}</span>`
        }
      </div>

      <!-- Live Move & Tempo Badge -->
      ${showBadge ? `
        <div id="${escapeHtml(canvasId)}-move-badge" class="absolute -bottom-2.5 left-1/2 transform -translate-x-1/2 bg-surface-container-lowest/90 backdrop-blur-md px-3 py-0.5 rounded-full border border-outline-variant/40 shadow-md flex items-center gap-1.5 whitespace-nowrap z-20 pointer-events-none">
          <span class="text-xs">${moveData.emoji}</span>
          <span class="font-headline text-[10px] font-black text-on-surface uppercase tracking-wider">${moveData.name}</span>
          <span class="text-[9px] font-bold text-primary">· ${bpm} BPM</span>
        </div>
      ` : ''}
    </div>

  </div>
  `;
}

function showDanceFallback(canvasId, canvas) {
  const fallback = document.getElementById(`${canvasId}-fallback`);
  if (fallback) fallback.classList.remove('hidden');
  if (canvas) canvas.classList.add('hidden');
}

export function destroyDance3DViewer(canvasId = 'dance-coach-3d-canvas') {
  mountTokens.set(canvasId, (mountTokens.get(canvasId) || 0) + 1);
  if (activeDanceInstances.has(canvasId)) {
    const existing = activeDanceInstances.get(canvasId);
    activeDanceInstances.delete(canvasId);
    if (existing && typeof existing.destroy === 'function') {
      existing.destroy();
    }
  }
}

export async function initDance3DViewer(canvasId, options = {}) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;

  // Cleanup prior instance if re-rendering and advance mount token
  destroyDance3DViewer(canvasId);
  const currentToken = mountTokens.get(canvasId);

  let Dance3DInteractiveCanvas;
  try {
    ({ Dance3DInteractiveCanvas } = await import('../services/dance3DService.js'));
  } catch (err) {
    reportError(err, { service: 'Dance3DViewer', op: 'loadDance3DService', canvasId });
    console.warn(`[Dance3DViewer] 3D service failed to load for ${canvasId}, using fallback:`, err);
    if (mountTokens.get(canvasId) === currentToken && document.getElementById(canvasId) === canvas) {
      showDanceFallback(canvasId, canvas);
    }
    return null;
  }

  // Abort if cancelled, superseded by a newer init, or canvas was unmounted while loading
  if (
    mountTokens.get(canvasId) !== currentToken ||
    document.getElementById(canvasId) !== canvas ||
    ('isConnected' in canvas && canvas.isConnected === false)
  ) {
    return null;
  }

  let controller;
  try {
    controller = new Dance3DInteractiveCanvas(canvas, {
      pet: options.pet || null,
      petId: options.petId || (options.pet && options.pet.id) || canvas.getAttribute('data-pet-id') || 'rex',
      stage: parseInt(options.stage || canvas.getAttribute('data-stage') || '1', 10),
      currentMove: options.currentMove || canvas.getAttribute('data-move') || 'dino_march',
      bpm: parseInt(options.bpm || canvas.getAttribute('data-bpm') || '118', 10),
      ...options
    });
    activeDanceInstances.set(canvasId, controller);
  } catch (err) {
    reportError(err, { service: 'Dance3DViewer', op: 'initCanvas', canvasId });
    console.warn(`[Dance3DViewer] 3D Canvas initialization failed for ${canvasId}, using fallback:`, err);
    showDanceFallback(canvasId, canvas);
    return null;
  }

  return controller;
}

export function getActiveDance3DInstance(canvasId = 'dance-coach-3d-canvas') {
  return activeDanceInstances.get(canvasId) || null;
}
