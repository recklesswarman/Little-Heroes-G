// Pet Companion & Rex the Dino Spoken Voice Guidance for Toddlers (Easy Mode Age 3-4) & App-wide Voice Output
// Uses zero-cost client-side Web Speech Synthesis via speakCompanion across all 24 companion personas.

import { speakCompanion, stopRex } from '../services/voiceService.js';
import { store } from '../state/store.js';

class VoicePromptsService {
  constructor() {
    this.isEnabled = true;
  }

  async speak(text, onEndCallback = null, petId = null, options = {}) {
    if (!this.isEnabled || !text) return;
    this.stop();
    const targetPetId = petId || store.getActivePet?.()?.id || 'rex';
    await speakCompanion(text, { petId: targetPetId, onEnded: onEndCallback, instant: Boolean(options.instant) });
  }

  speakTryAgain() {
    this.speak("Almost there! Give it another try!");
  }

  speakShieldActive() {
    this.speak(`He summoned a sugar shield! Keep scrubbing with power to smash through it!`);
  }

  speakBossDefeated(bossName = 'The Boss') {
    // Only ever called from the toothbrush battle's real-time victory beat --
    // instant (no network TTS round trip) keeps it in sync with the moment.
    this.speak(`Incredible job! We washed away ${bossName}! Your teeth are sparkling clean!`, null, null, { instant: true });
  }

  speakDanceFreezeCountdown() {
    this.speak(`3... 2... 1... FREEZE! Don't move a muscle!`);
  }

  speakDanceUnfreeze() {
    this.speak(`Unfreeze and dance! Shake those wiggles out!`);
  }

  speakDanceFeverMode() {
    this.speak(`Rainbow Fever Mode activated! Look at those superhero moves!`);
  }

  speakMouthwashReminder() {
    this.speak("Don't Forget to washwash Little Hero", null, 'rex');
  }

  stop() {
    stopRex();
  }
}

export const voicePrompts = new VoicePromptsService();
