// Interactive Floating Companion Mascot Widget (Zero-Lag Preset Phrase Rotation)
// Features:
// 1. Expressive Animated Skeletal Face Canvas (`PetSkeletalFaceViewer`) with blinks,
//    ear/horn spring physics, head tilts, and real-time phoneme lip-sync.
// 2. Zero-Lag Tap-to-Speak Rotation through parent-editable preset/seeded phrases
//    powered by the native client-side voice engine.
// 3. Pure Facial Animation & Aura Ring feedback (no blocking chat modal or speech bubble).
// 4. Strict Explorer Palette compliance (zero pink or purple).

import { store } from '../state/store.js';
import { sanitizeCustomVoiceLines } from '../state/petProfileResolver.js';
import { speakCompanion, isRexSpeaking, unlockVoiceAudio, warmUpVoiceEngine, prewarmPhrasesAudio } from '../services/voiceService.js';
import { reportError } from '../services/telemetryService.js';
import { Sound } from '../audio/sfx.js';
import {
  renderPetSkeletalFaceViewer,
  initPetSkeletalFaceViewer,
  getActivePetSkeletalInstance,
  cleanupPetSkeletalInstances
} from './PetSkeletalFaceViewer.js';
import { renderIcon } from '../utils/icon.js';
import { COMPANION_DOCK_HIDDEN_VIEWS, shouldShowDockedCompanion, renderDockedCompanionButton } from './liveRexShell.js';

let lastTapTimestamp = 0;
let reactionCounter = 0;
let prewarmedPetSignature = '';

export function getKidProfileName() {
  const state = store?.getState?.() || {};
  const hero = store?.getSelectedHero?.() || state?.selectedHero || (state?.heroes && state?.heroes[0]) || {};
  return hero?.name?.trim() || 'Little Hero';
}

export function playEmotionSFX(emotion) {
  const emo = (emotion || '').toLowerCase();
  if (emo === 'excited' || emo === 'playful' || emo === 'energetic') {
    Sound.roar?.();
  } else if (emo === 'proud' || emo === 'cheering') {
    Sound.pop?.();
  } else if (emo === 'sleepy' || emo === 'gentle' || emo === 'calm') {
    Sound.click?.();
  } else {
    Sound.chirp?.();
  }
}

export { COMPANION_DOCK_HIDDEN_VIEWS, shouldShowDockedCompanion };

// Always docked now (in TopHeader, or in the first-quest dashboard): there is no
// floating overlay any more.
export function renderLiveRexWidget() {
  const state = store.getState();
  if (!shouldShowDockedCompanion(state.activeView)) {
    return '';
  }

  const liveRex = state.liveRex || {};
  const isSpeaking = Boolean(liveRex.isSpeaking) || isRexSpeaking();
  const activePet = store.getActivePet?.() || { id: 'rex', name: 'Rex the Dino', emoji: '🦖' };
  const petId = String(activePet.id || 'rex');

  return renderDockedCompanionButton({
    petName: activePet.name,
    faceHtml: renderPetSkeletalFaceViewer({
      canvasId: 'floating-mascot-skeletal-canvas',
      petId,
      pet: activePet,
      width: 40,
      height: 40,
      isInteractive: false,
      className: 'w-full h-full pointer-events-none'
    }),
    isSpeaking
  });
}

function syncFloatingWidgetVisualState(speaking) {
  const btn = document.getElementById('live-rex-floating-btn');
  const rings = document.getElementById('live-rex-speaking-rings');
  const badge = document.getElementById('live-rex-status-badge');
  const floatRig = getActivePetSkeletalInstance('floating-mascot-skeletal-canvas');

  if (speaking) {
    floatRig?.startSpeaking?.();
    if (btn) {
      btn.classList.remove('border-[#10b981]');
      btn.classList.add('border-[#00d2d3]', 'ring-2', 'ring-[#10b981]/60', 'shadow-[0_0_16px_rgba(0,210,211,0.65)]', 'scale-105');
    }
    if (rings) {
      rings.classList.remove('opacity-0');
      rings.classList.add('opacity-90', 'animate-ping');
    }
    if (badge) {
      badge.className = 'absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center shadow-md border border-[#09141e] pointer-events-none transition-all bg-[#00d2d3] text-slate-950 animate-bounce';
      badge.innerHTML = renderIcon('volume_up', { style: 'font-size: 10px; line-height: 1;' });
    }
  } else {
    floatRig?.stopSpeaking?.();
    if (btn) {
      btn.classList.remove('border-[#00d2d3]', 'ring-2', 'ring-[#10b981]/60', 'shadow-[0_0_16px_rgba(0,210,211,0.65)]', 'scale-105');
      btn.classList.add('border-[#10b981]');
    }
    if (rings) {
      rings.classList.remove('opacity-90', 'animate-ping');
      rings.classList.add('opacity-0');
    }
    if (badge) {
      badge.className = 'absolute -bottom-0.5 -right-0.5 w-4 h-4 rounded-full flex items-center justify-center shadow-md border border-[#09141e] pointer-events-none transition-all bg-[#10b981] text-slate-950 group-hover:bg-[#ffb961]';
      badge.innerHTML = renderIcon('pets', { style: 'font-size: 10px; line-height: 1;' });
    }
  }
}

export function cleanupLiveRexWidget() {
  cleanupPetSkeletalInstances();
  if (typeof window !== 'undefined') {
    if (window._liveRexCompanionSpeechStart) {
      window.removeEventListener('companion-speech-start', window._liveRexCompanionSpeechStart);
      window._liveRexCompanionSpeechStart = null;
    }
    if (window._liveRexCompanionSpeechEnd) {
      window.removeEventListener('companion-speech-end', window._liveRexCompanionSpeechEnd);
      window._liveRexCompanionSpeechEnd = null;
    }
  }
}

export function attachLiveRexWidgetListeners() {
  if (typeof document === 'undefined') {
    cleanupLiveRexWidget();
    return;
  }
  const floatingBtn = document.getElementById('live-rex-floating-btn');
  if (!floatingBtn) {
    cleanupLiveRexWidget();
    return;
  }

  const activePet = store.getActivePet?.() || { id: 'rex', name: 'Rex the Dino' };
  const activePetId = String(activePet.id || 'rex');

  // 1. Mount skeletal face rig on the floating companion disc
  const rig = initPetSkeletalFaceViewer('floating-mascot-skeletal-canvas', {
    pet: activePet,
    petId: activePetId,
    isInteractive: false
  });
  if (isRexSpeaking()) {
    rig?.startSpeaking?.();
  }

  // 2. Initialize voice engine & pre-cache all preset/custom phrases for the active pet
  warmUpVoiceEngine();
  const basePhrases = (store.getCompanionPhrases?.() || []).map((p) => p.text).filter(Boolean);
  const customPhrases = activePet?.isCustom ? sanitizeCustomVoiceLines(activePet.customVoiceLines) : [];
  const phrases = [...customPhrases, ...basePhrases];
  const sig = `${activePetId}:${phrases.length}`;
  if (sig !== prewarmedPetSignature && phrases.length > 0) {
    prewarmedPetSignature = sig;
    setTimeout(() => {
      prewarmPhrasesAudio(phrases, activePetId).catch((err) => {
        reportError(err, { service: 'LiveRexWidget', op: 'prewarmPhrasesAudio' });
      });
    }, 300);
  }

  // 3. Zero-Lag Tap-to-Speak Handler (Random Preset Phrase + Expressive Facial Animation)
  floatingBtn.onclick = (e) => {
    e.preventDefault();
    e.stopPropagation();

    const now = Date.now();
    if (now - lastTapTimestamp < 220) return;
    lastTapTimestamp = now;

    unlockVoiceAudio();

    const currentPet = store.getActivePet?.() || { id: 'rex' };
    const petId = String(currentPet.id || 'rex');
    const picked = store.pickRandomCompanionPhrase?.() || {
      id: 'cp_default',
      category: 'encouragement',
      text: 'Rawr! You are doing an amazing job today, Little Hero!'
    };

    const kidName = getKidProfileName();
    const spokenText = String(picked.text || '').replace(/\{name\}/gi, kidName);

    // Trigger tactile facial expression (alternating forehead pat & cheek poke joy) + lip-sync
    const floatRig = getActivePetSkeletalInstance('floating-mascot-skeletal-canvas');
    reactionCounter++;
    if (reactionCounter % 2 === 0) {
      floatRig?.triggerCheekPoke?.();
    } else {
      floatRig?.triggerForeheadPat?.();
    }
    playEmotionSFX(picked.category === 'playful' ? 'playful' : 'proud');
    syncFloatingWidgetVisualState(true);

    speakCompanion(spokenText, petId, () => {
      syncFloatingWidgetVisualState(false);
    });
  };

  // 4. Global Speech Lip-Sync Listeners (keeps facial rig animated for ALL app voice lines)
  if (typeof window !== 'undefined') {
    if (window._liveRexCompanionSpeechStart) {
      window.removeEventListener('companion-speech-start', window._liveRexCompanionSpeechStart);
    }
    if (window._liveRexCompanionSpeechEnd) {
      window.removeEventListener('companion-speech-end', window._liveRexCompanionSpeechEnd);
    }
    window._liveRexCompanionSpeechStart = () => syncFloatingWidgetVisualState(true);
    window._liveRexCompanionSpeechEnd = () => syncFloatingWidgetVisualState(false);
    window.addEventListener('companion-speech-start', window._liveRexCompanionSpeechStart);
    window.addEventListener('companion-speech-end', window._liveRexCompanionSpeechEnd);
  }
}
