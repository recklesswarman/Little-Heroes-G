// Toddler-Resilient Pet Companion & Rex the Dino Voice Engine
// Dual-engine SpeechRecognition + unified VoiceService speech synthesis,
// audio pre-unlocking, automatic reconnection loops, and interactive in-game voice commands.

import { createCallableTracePayload } from './serverApi.js';
import { store } from "../state/store.js";
import { Sound } from "../audio/sfx.js";
import { geminiLiveService } from "./geminiLiveService.js";
import { speakCompanion, unlockVoiceAudio, isRexSpeaking } from "./voiceService.js";
import { triggerInteractiveCelebration } from "../components/InteractiveCelebrationOverlay.js";
import { talkToRexAGY } from "./heroAgentService.js";
import { guardReplyText, householdAvoidTopics, logServerSafetyEvents } from "./companionSafety.js";
import { ignoreExpectedError } from './telemetryService.js';

// Habits pay out once per household day per kid; this is what Rex says on a repeat claim.
const ALREADY_DONE_LINE = "You already earned your reward for that today! Amazing job keeping it up, see you tomorrow!";

class RexVoiceEngine {
  constructor() {
    const SpeechRecognition =
      typeof window !== "undefined" &&
      (window.SpeechRecognition || window.webkitSpeechRecognition);

    this.recognition = SpeechRecognition ? new SpeechRecognition() : null;
    this.isListening = false;
    this.shouldKeepListening = false;
    this.currentState = "idle"; // 'idle' | 'listening' | 'thinking' | 'talking'
    this.onStateChange = null;
    this.restartTimeout = null;
    this.isWalkie = false;
    this.lastWalkieTranscript = "";

    if (this.recognition) {
      this.recognition.continuous = false;
      this.recognition.interimResults = false;
      this.recognition.lang = "en-US";

      this.recognition.onstart = () => {
        this.isListening = true;
        this.setState("listening");
        try {
          Sound.chirp();
        } catch (err) { ignoreExpectedError('UI sound blocked until a user gesture', err); }
      };

      this.recognition.onresult = async (event) => {
        // Prevent Rex from hearing his own voice speaking through the device speakers
        if (isRexSpeaking() || this.currentState === "talking") {
          return;
        }

        const transcript = event.results?.[0]?.[0]?.transcript;
        if (transcript && transcript.trim()) {
          const text = transcript.trim();
          if (this.isWalkie) {
            this.lastWalkieTranscript = text;
            store.setLiveRexState({ lastUserTranscript: text }, true);
            return;
          }
          this.shouldKeepListening = false;
          const handledInGame = this.tryHandleInGameSpeech(text);
          if (!handledInGame) {
            await this.sendToRex(text);
          }
        }
      };

      this.recognition.onerror = (e) => {
        if (e.error === "no-speech" && this.shouldKeepListening) {
          // Silence timeout on WebKit/Chrome - restart loop
          this.scheduleRestart();
          return;
        }
        this.isListening = false;
        this.shouldKeepListening = false;
        if (this.currentState === "listening") {
          this.setState("idle");
        }
      };

      this.recognition.onend = () => {
        this.isListening = false;
        if (this.shouldKeepListening && this.currentState === "listening") {
          this.scheduleRestart();
        } else if (this.currentState === "listening") {
          this.setState("idle");
        }
      };
    }

    if (typeof window !== "undefined") {
      window.addEventListener("companion-speech-start", () => {
        if (this.isListening) {
          this.pauseListening();
        }
      });
      window.addEventListener("companion-speech-end", () => {
        if (!this.isWalkie && store.getState().liveRex?.isOpen && !geminiLiveService.isActive) {
          this.start();
        }
      });
    }
  }

  scheduleRestart() {
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    this.restartTimeout = setTimeout(() => {
      if (this.shouldKeepListening && this.currentState === "listening" && this.recognition) {
        try {
          this.recognition.start();
        } catch {
          // Retry again if still active
          if (this.shouldKeepListening) {
            setTimeout(() => {
              try { if (this.shouldKeepListening) this.recognition.start(); } catch (err) { ignoreExpectedError('recognition restart raced an in-flight start (InvalidStateError)', err); }
            }, 300);
          }
        }
      }
    }, 400);
  }

  setState(state) {
    this.currentState = state;

    // Update global store without blowing away the app DOM during active gameplay
    store.setLiveRexState({
      status: state,
      isListening: state === "listening",
      isSpeaking: state === "talking",
      statusMessage:
        state === "listening"
          ? "Rex is listening! Speak to your dino buddy!"
          : state === "thinking"
          ? "Rex is thinking..."
          : state === "talking"
          ? "Rex is talking!"
          : "Tap Rex to talk!"
    }, true);

    if (this.onStateChange) {
      try {
        this.onStateChange(state);
      } catch (e) {
        console.error("Error in onStateChange callback:", e);
      }
    }
  }

  unlockAudio() {
    unlockVoiceAudio();
  }

  tryHandleInGameSpeech(spokenText) {
    const clean = spokenText.toLowerCase().trim();
    const activePet = store.getActivePet?.();
    const activePetId = activePet?.id || "rex";

    // 1. AR TOOTHBRUSH BATTLE VOICE COMMANDS
    const activeView = store.getState().activeView || store.getState().currentView;
    if (activeView === 'battle' || activeView === 'ar_battle') {
      if (/blast|foam|toothpaste|attack|laser|fire/i.test(clean)) {
        this.speak("Toothpaste Foam Cannon! Super Blast!", activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-battle-foam', {
            detail: { powerLevel: 'mega', comment: 'Toothpaste Foam Cannon!' }
          })
        );
        return true;
      }
      if (/shield|bubble|protect|block/i.test(clean)) {
        this.speak("Hero Mint Bubble Shield activated!", activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-battle-shield', {
            detail: { shieldType: 'mint' }
          })
        );
        return true;
      }
      if (/roar|dino|smash|power|scrub/i.test(clean)) {
        this.speak("ROAR! Dino Power Scrub!", activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-battle-foam', {
            detail: { powerLevel: 'dino-roar', comment: 'Dino Power Scrub!' }
          })
        );
        return true;
      }
    }

    // 2. MOVEMENT DANCE PARTY VOICE COMMANDS
    if (activeView === 'dance_party' || /dance|freeze|statue|jump|spin|fever/i.test(clean)) {
      if (/freeze|statue|stop/i.test(clean)) {
        this.speak("FREEZE! Freeze like a statue!", activePetId);
        window.dispatchEvent(new CustomEvent('rex-dance-freeze'));
        return true;
      }
      if (/jump|star jump|hop/i.test(clean)) {
        this.speak("Super Star Jump! Reach for the sky!", activePetId);
        window.dispatchEvent(new CustomEvent('rex-dance-jump'));
        return true;
      }
      if (/spin|twirl|circle/i.test(clean)) {
        this.speak("Hero Spin! Wheee!", activePetId);
        window.dispatchEvent(new CustomEvent('rex-dance-spin'));
        return true;
      }
      if (/fever|burst|power/i.test(clean)) {
        this.speak("FEVER BURST! Look at that rhythm energy!", activePetId);
        window.dispatchEvent(new CustomEvent('rex-dance-fever'));
        return true;
      }
    }

    // 3. LEARNING ADVENTURES QUEST COMMANDS
    const context = geminiLiveService.currentQuestContext;
    if (context && context.options && context.options.length > 0) {
      // A. Hint request
      if (/hint|clue|help|stuck|tell me/i.test(clean)) {
        this.speak("Look closely at the pictures and colors!", activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-live-hint', {
            detail: { hintText: "Look closely at the pictures and colors!" }
          })
        );
        return true;
      }

      // B. Eliminate / 50-50 Stomp request
      if (/stomp|eliminate|remove|50|take away/i.test(clean)) {
        const correctIdx = context.correctAnswerIndex ?? 0;
        const wrongIndices = context.options
          .map((_, i) => i)
          .filter(i => i !== correctIdx);
        const elimIdx = wrongIndices.length > 0 ? wrongIndices[0] : 1;
        this.speak("Dino Stomp! That choice is out of the way!", activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-live-eliminate', {
            detail: { eliminatedOptionIndex: elimIdx, comment: "Dino Stomp!" }
          })
        );
        return true;
      }

      // C. Read question
      if (/read|repeat|say it|what is/i.test(clean)) {
        const q = context.question || "Can you find the right answer?";
        this.speak(q, activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-live-read', {
            detail: { questionText: q }
          })
        );
        return true;
      }

      // D. Answering option: check A, B, C, D or exact/fuzzy word match
      let matchedIdx = -1;
      if (/\b(option\s*a|letter\s*a|^a$)\b/i.test(clean)) matchedIdx = 0;
      else if (/\b(option\s*b|letter\s*b|^b$)\b/i.test(clean)) matchedIdx = 1;
      else if (/\b(option\s*c|letter\s*c|^c$)\b/i.test(clean)) matchedIdx = 2;
      else if (/\b(option\s*d|letter\s*d|^d$)\b/i.test(clean)) matchedIdx = 3;

      if (matchedIdx === -1) {
        for (let i = 0; i < context.options.length; i++) {
          const optText = String(context.options[i]).toLowerCase().trim();
          if (clean.includes(optText) || optText.includes(clean)) {
            matchedIdx = i;
            break;
          }
        }
      }

      if (matchedIdx >= 0 && matchedIdx < context.options.length) {
        this.speak(`You picked ${context.options[matchedIdx]}! Super choice!`, activePetId);
        window.dispatchEvent(
          new CustomEvent('rex-live-answer', {
            detail: {
              optionIndex: matchedIdx,
              optionText: String(context.options[matchedIdx]),
              explanation: "Awesome choice!"
            }
          })
        );
        return true;
      }
    }

    // 4. DAILY HABITS & CHORE VOICE CLAIMS
    if (/water|drink/i.test(clean) && /drank|done|finished|cup|glass/i.test(clean)) {
      const res = store.claimCompanionHabit('water');
      this.speak(res.isAlreadyDone ? ALREADY_DONE_LINE : `Gulp gulp! +${res.coins} Coins! Super hero hydration power! You earned shiny coins!`, activePetId);
      return true;
    }
    if (/teeth|brush/i.test(clean) && /brushed|done|clean|finished/i.test(clean)) {
      const res = store.claimCompanionHabit('teeth');
      this.speak(res.isAlreadyDone ? ALREADY_DONE_LINE : `Sparkle smile! +${res.coins} Coins! Your teeth are super clean and strong!`, activePetId);
      return true;
    }
    if (/bed/i.test(clean) && /made|tidy|clean/i.test(clean)) {
      const res = store.claimCompanionHabit('make_bed');
      this.speak(res.isAlreadyDone ? ALREADY_DONE_LINE : `Hero bed all made! +${res.coins} Coins! Your room looks incredible!`, activePetId);
      return true;
    }
    if (/toy|toys|blocks/i.test(clean) && /clean|away|tidy|put/i.test(clean)) {
      const res = store.claimCompanionHabit('toys');
      this.speak(res.isAlreadyDone ? ALREADY_DONE_LINE : `Toys all put away! +${res.coins} Coins! Great teamwork, Little Hero!`, activePetId);
      return true;
    }
    if (/snack|fruit|apple|veggie/i.test(clean) && /ate|eat|healthy/i.test(clean)) {
      const res = store.claimCompanionHabit('snack');
      this.speak(res.isAlreadyDone ? ALREADY_DONE_LINE : `Crunch crunch! +${res.coins} Coins! Healthy fuel makes heroes super strong!`, activePetId);
      return true;
    }

    return false;
  }

  toggleListen() {
    this.unlockAudio();

    if (this.isListening || this.shouldKeepListening) {
      this.shouldKeepListening = false;
      this.isListening = false;
      if (this.restartTimeout) clearTimeout(this.restartTimeout);
      try {
        this.recognition?.stop();
      } catch (err) { ignoreExpectedError('speech recognition already stopped', err); }
      this.setState("idle");
    } else {
      if (!this.recognition) {
        console.warn("SpeechRecognition not supported in this browser.");
        const activePet = store.getActivePet?.();
        this.speak("Roar! I hear you, Little Hero! Tap the pictures to play with me!", activePet?.id || "rex");
        store.toggleLiveRexModal(true);
        return;
      }
      try {
        this.shouldKeepListening = true;
        this.setState("listening");
        this.recognition.start();
      } catch (err) {
        console.warn("Could not start recognition:", err);
        try {
          this.recognition.stop();
          setTimeout(() => {
            if (this.shouldKeepListening) this.recognition.start();
          }, 200);
        } catch (err) { ignoreExpectedError('recognition restart raced an in-flight start (InvalidStateError)', err); }
      }
    }
  }

  start() {
    this.unlockAudio();
    if (this.isListening || this.shouldKeepListening) return;
    if (!this.recognition) {
      console.warn("SpeechRecognition not supported in this browser.");
      const activePet = store.getActivePet?.();
      this.speak("Roar! I hear you, Little Hero! Tap the pictures to play with me!", activePet?.id || "rex");
      store.toggleLiveRexModal(true);
      return;
    }
    try {
      this.shouldKeepListening = true;
      this.setState("listening");
      this.recognition.start();
    } catch (err) {
      console.warn("Could not start recognition:", err);
      try {
        this.recognition.stop();
        setTimeout(() => {
          if (this.shouldKeepListening) this.recognition.start();
        }, 200);
      } catch (err) { ignoreExpectedError('recognition restart raced an in-flight start (InvalidStateError)', err); }
    }
  }

  pauseListening() {
    this.shouldKeepListening = false;
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    try {
      this.recognition?.stop();
    } catch (err) { ignoreExpectedError('speech recognition already stopped', err); }
    this.isListening = false;
    if (this.currentState === "listening") {
      this.setState("idle");
    }
  }

  resumeListening() {
    if (this.isWalkie) return;
    this.start();
  }

  startWalkieRecording() {
    this.unlockAudio();
    this.isWalkie = true;
    this.lastWalkieTranscript = "";
    this.shouldKeepListening = true;
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    this.setState("listening");
    if (!this.recognition) {
      return;
    }
    try {
      this.recognition.start();
    } catch {
      try {
        this.recognition.stop();
        setTimeout(() => {
          if (this.isWalkie) this.recognition.start();
        }, 150);
      } catch (err) { ignoreExpectedError('recognition restart raced an in-flight start (InvalidStateError)', err); }
    }
  }

  finishWalkieRecording() {
    this.isWalkie = false;
    this.shouldKeepListening = false;
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    try {
      this.recognition?.stop();
    } catch (err) { ignoreExpectedError('speech recognition already stopped', err); }
    this.isListening = false;
    const text = (this.lastWalkieTranscript || "").trim();
    this.lastWalkieTranscript = "";
    if (text) {
      const handled = this.tryHandleInGameSpeech(text);
      if (!handled) {
        this.sendToRex(text);
      }
    } else {
      if (this.currentState === "listening") {
        this.setState("idle");
      }
    }
  }

  stop() {
    this.shouldKeepListening = false;
    this.isListening = false;
    this.isWalkie = false;
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    try {
      this.recognition?.stop();
    } catch (err) { ignoreExpectedError('speech recognition already stopped', err); }
    this.setState("idle");
  }

  async sendToRex(message) {
    if (this.restartTimeout) clearTimeout(this.restartTimeout);
    this.shouldKeepListening = false;

    // Check if message matches an in-game action or habit first
    const handledInGame = this.tryHandleInGameSpeech(message);
    if (handledInGame) {
      return true;
    }

    this.setState("thinking");

    const activePet = store.getActivePet?.();
    const activePetId = activePet?.id || "rex";
    const activeHero = store.getState().selectedHero;
    const heroName = activeHero?.name || "Little Hero";
    const activePetName = store.getActivePet?.()?.shortName || store.getActivePet?.()?.name || "Rex";

    store.setLiveRexState({
      lastUserTranscript: message,
      statusMessage: `${activePet?.name || 'Rex'} is thinking...`
    }, true);

    try {
      // 1. Primary: Persistent AGY Rex Microservice with app-state awareness & memory
      const agyData = await talkToRexAGY(message, activeHero?.id, activePetId);
      if (agyData && agyData.reply) {
        store.setLiveRexState({ lastRexTranscript: agyData.reply }, true);

        if (agyData.habitAwarded) {
          const res = store.claimCompanionHabit(agyData.habitAwarded);
          if (res?.isNew) {
            triggerInteractiveCelebration({
              text: `+${res.coins} Coins! Habit Complete!`,
              subtext: 'Awesome job!',
              coins: res.coins,
              emojis: ['⭐', '🦖', '✨']
            });
          }
        }

        this.speak(agyData.reply, activePetId);
        return agyData.reply;
      }
      throw new Error('AGY Rex returned invalid response');
    } catch (err) {
      console.warn("Primary AGY Rex Chat notice, trying secondary cloud or local fallback:", err?.message || err);

      // Try Firebase Cloud Functions if available
      try {
        const householdCode = String(store.getState?.()?.household?.syncCode || '').trim().toUpperCase();
        const [fb, { httpsCallable }] = householdCode
          ? await Promise.all([
              import("../config/firebase.js"),
              import("firebase/functions")
            ])
          : [{}, {}];
        const functions = householdCode ? await fb.getFirebaseFunctions("us-central1") : null;
        if (functions && householdCode) {
          const user = (await fb.ensureAuthReady?.()) || fb.auth?.currentUser || null;
          if (!user && fb.auth) {
            try {
              const { signInAnonymously } = await import("firebase/auth");
              await signInAnonymously(fb.auth);
            } catch (authErr) {
              ignoreExpectedError('rex_companion_anon_auth', authErr);
            }
          }
          if (!fb.auth || fb.auth.currentUser) {
            const chatCallable = httpsCallable(functions, 'chatWithPet');
            const heroRules = store.getCompanionRules?.(activeHero?.id) || {};
            const fnRes = await chatCallable({
              householdCode,
              message,
              heroId: activeHero?.id,
              petId: activePetId,
              speedMode: 'smart',
              childName: heroName,
              avoidTopics: householdAvoidTopics(),
              focusHabits: heroRules.focusAreas,
              interests: Array.isArray(activeHero?.interests) ? activeHero.interests : [],
              readingLevel: activeHero?.readingLevel || 'early',
              _trace: createCallableTracePayload()
            });
            const fnData = fnRes?.data ? { ...fnRes.data } : fnRes?.data;
            if (fnData?.reply) {
              logServerSafetyEvents(fnData.safetyEvents, activeHero?.id);
              const safeFn = guardReplyText(fnData.reply, { petName: activePetName, childName: heroName, heroId: activeHero?.id });
              if (safeFn.blocked) delete fnData.awardedHabit;
              fnData.reply = safeFn.text;
              store.setLiveRexState({ lastRexTranscript: fnData.reply }, true);
              if (fnData.awardedHabit) {
                const res = store.claimCompanionHabit(fnData.awardedHabit);
                if (res?.isNew) {
                  triggerInteractiveCelebration({
                    text: `+${res.coins} Coins! Habit Complete!`,
                    subtext: 'Awesome job!',
                    coins: res.coins,
                    emojis: ['⭐', '🦖', '✨']
                  });
                }
              }
              this.speak(fnData.reply, activePetId);
              return fnData.reply;
            }
          }
        }
      } catch (fnErr) {
        console.warn("Cloud Functions chat notice, switching to resilient local fallback:", fnErr?.message || fnErr);
      }
      const clean = message.toLowerCase();
      let fallbackReply = `*Happy Roar!* High five, ${heroName}! Let's do our quests and play together!`;

      if (/joke/i.test(clean)) {
        const jokes = [
          "What do you call a sleeping dinosaur? A dino-snore! *Hahaha!* 🦖💤",
          "Why did the T-Rex cross the road? To catch the super hero bus! *Giggle!* 🚌🦖",
          "What is a dinosaur's favorite school subject? His-tree-history! *Roar!* 📚🦕"
        ];
        fallbackReply = jokes[Math.floor(Math.random() * jokes.length)];
      } else if (/teeth|brush/i.test(clean)) {
        const res = store.claimCompanionHabit('teeth');
        fallbackReply = res.isAlreadyDone ? ALREADY_DONE_LINE : `*Sparkle smile!* +${res.coins} Coins! Scrub round and round, top and bottom! Clean teeth give you super hero strength! 🪥✨`;
      } else if (/water|drink/i.test(clean)) {
        const res = store.claimCompanionHabit('water');
        fallbackReply = res.isAlreadyDone ? ALREADY_DONE_LINE : `*Gulp gulp!* +${res.coins} Coins! Super hero hydration! Cold fresh water powers up your brain and muscles! 💧🦖`;
      } else if (/toy|clean/i.test(clean)) {
        const res = store.claimCompanionHabit('toys');
        fallbackReply = res.isAlreadyDone ? ALREADY_DONE_LINE : `*Tidy champion!* +${res.coins} Coins! All toys safely in their home! Great teamwork, Little Hero! 🧸⭐`;
      } else if (/snack|fruit|eat/i.test(clean)) {
        const res = store.claimCompanionHabit('snack');
        fallbackReply = res.isAlreadyDone ? ALREADY_DONE_LINE : `*Crunch crunch!* +${res.coins} Coins! Yummy vitamins! Healthy snacks give you unstoppable dinosaur energy! 🍎🥦`;
      } else if (/bedtime|story|sleep/i.test(clean)) {
        fallbackReply = `Once upon a time, a brave little hero flew across the starry sky with their dinosaur buddy, dreaming happy dreams. Close your eyes, superhero! 🌙⭐`;
      } else if (/hint|help|clue/i.test(clean)) {
        fallbackReply = `*Dino clue!* Look carefully at the bright colors and shapes on your screen! You've got this! 🌟🦖`;
      }

      store.setLiveRexState({
        lastRexTranscript: fallbackReply,
        statusMessage: `${activePet?.name || 'Rex'} is ready to play!`
      }, true);
      this.speak(fallbackReply, activePetId);
      return fallbackReply;
    }
  }

  speak(text, petId = null) {
    const activePetId = petId || store.getActivePet?.()?.id || "rex";
    this.setState("talking");
    speakCompanion(text, activePetId, () => {
      if (!this.isWalkie && store.getState().liveRex?.isOpen && !geminiLiveService.isActive) {
        this.start();
        this.setState("listening");
      } else {
        this.setState("idle");
      }
    });
  }
}

export const rexEngine = new RexVoiceEngine();
