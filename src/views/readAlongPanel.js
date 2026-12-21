// The Read-Along arena panel used inside the World Adventure Map (WorldAdventureMapView.js).
//
// The child reads a sentence out loud. Rex listens with Moonshine (or Whisper) on the family Pi (through
// /api/local/stt, which App Hosting relays on hosted sites), or the browser's own speech
// recognition, or, as a last resort, the child taps each word as they read it. Words turn
// green when Rex heard them and orange when they need practice; tapping any word makes Rex
// say it.
//
// The app re-renders whole views whenever any state changes, which replaces this panel's DOM.
// So the progress lives in a controller object, not in the DOM: attachReadAlongPanel() on the
// same sentence re-binds the controller to the fresh DOM and redraws its state, and a take in
// progress carries on. If the child leaves the activity (the panel is gone for good), the
// microphone is released and nothing is uploaded.
import { store } from '../state/store.js';
import { escapeHtml } from '../utils/escapeHtml.js';
import { getCompanionCopy } from '../utils/userCopy.js';
import { Sound } from '../audio/sfx.js';
import { voicePrompts } from '../utils/voicePrompts.js';
import { speakCompanion, stopCompanionAudio } from '../services/voiceService.js';
import { getLocalAiStatus, recordAndTranscribe } from '../services/localVoiceService.js';
import { scoreReading, listenWithBrowserSpeech } from '../services/readAlongService.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { sensorPermissionService } from '../services/sensorPermissionService.js';
import { renderPermissionPrimerCard } from '../components/PermissionPrimerCard.js';
import { safeConfetti as confetti } from '../utils/safeConfetti.js';
import { renderIcon } from '../utils/icon.js';

const RECORD_SECONDS = { easy: 6, medium: 8, hard: 10 };
const WORD_BASE = 'ra-word inline-flex items-center gap-1.5 font-headline font-black rounded-2xl px-3 py-2 border-2 transition-colors active:scale-95';
const WORD_CLASS = {
  idle: 'bg-surface-container-high text-inverse-surface border-surface-container-highest',
  correct: 'bg-primary/25 text-primary border-primary',
  missed: 'bg-secondary/25 text-secondary border-secondary border-dashed underline decoration-dashed decoration-2 underline-offset-4'
};
const WORD_STATE_ICON = {
  idle: '',
  correct: renderIcon('check', { className: 'text-base sm:text-lg shrink-0' }),
  missed: renderIcon('volume_up', { className: 'text-base sm:text-lg shrink-0' })
};
const WORD_STATE_SR = {
  idle: '',
  correct: ', heard',
  missed: ', needs practice'
};
const PROMPT = 'Tap the big button and read the sentence out loud!';
const GONE_CHECK_MS = 700;

function renderWordInnerHtml(word, state = 'idle') {
  const icon = WORD_STATE_ICON[state] || '';
  const srText = WORD_STATE_SR[state] || '';
  const textClass = state === 'missed'
    ? 'ra-word-text underline decoration-dashed decoration-2 underline-offset-4'
    : 'ra-word-text';
  return `${icon}<span class="${textClass}">${escapeHtml(word)}</span><span class="sr-only">${srText}</span>`;
}

function formatRetryStatus(missedWords) {
  const uniqueMissed = [...new Set((missedWords || []).filter(Boolean))];
  if (uniqueMissed.length > 0 && uniqueMissed.length <= 4) {
    return `Nice try! Tap each underlined word with a speaker icon to hear it (${uniqueMissed.join(', ')}), then read it again.`;
  }
  if (uniqueMissed.length > 4) {
    return 'Nice try! Tap each underlined practice word with a speaker icon to hear it, then read it again.';
  }
  return 'Nice try! Tap each underlined word with a speaker icon to hear it, then read it again.';
}

let current = null; // the running controller, so leaving the screen can stop the microphone

export function renderReadAlongPanel(challenge, difficulty = 'medium') {
  const words = String(challenge?.sentence || '').split(/\s+/).filter(Boolean);
  const size = difficulty === 'easy' ? 'text-3xl sm:text-4xl' : 'text-2xl sm:text-3xl';
  const companion = getCompanionCopy(store.getActivePet?.());
  return `
    <div id="ra-panel" class="flex flex-col items-center gap-5" data-ra-difficulty="${escapeHtml(difficulty)}">
      <div class="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 ${size}" id="ra-words">
        ${words.map((w, i) => `<button type="button" data-ra-idx="${i}" data-ra-state="idle" class="${WORD_BASE} ${WORD_CLASS.idle}">${renderWordInnerHtml(w, 'idle')}</button>`).join('')}
      </div>
      <p id="ra-status" class="text-sm font-bold text-on-surface-variant min-h-[1.5rem]" role="status" aria-live="polite">${PROMPT}</p>
      <div id="ra-permission-slot" class="w-full max-w-md hidden"></div>
      <div id="ra-controls" class="flex flex-wrap items-center justify-center gap-3">
        <button type="button" id="ra-hear" class="bg-secondary text-on-secondary font-headline text-sm font-black px-4 py-3 rounded-2xl chunky-btn-sm flex items-center gap-1.5 active:scale-95">
          ${renderIcon('volume_up', { className: 'text-base' })} Hear ${companion.shortNameHtml} read it
        </button>
        <button type="button" id="ra-record" class="bg-primary text-on-primary font-headline text-lg font-black px-6 py-4 rounded-2xl chunky-btn flex items-center gap-2 active:scale-95">
          ${renderIcon('mic', { className: 'text-2xl' })} <span id="ra-record-label">Read it!</span>
        </button>
        <button type="button" id="ra-next" class="hidden bg-primary text-on-primary font-headline text-lg font-black px-6 py-4 rounded-2xl chunky-btn flex items-center gap-2 active:scale-95">
          Next ${renderIcon('arrow_forward', { className: 'text-2xl' })}
        </button>
      </div>
    </div>`;
}

/** Stops any listening in progress and forgets the sentence (called when the child leaves the activity). */
export function stopReadAlong() {
  if (!current) return;
  const controller = current;
  current = null;
  controller.destroy();
}

function hasBrowserSpeech() {
  return typeof window !== 'undefined' && Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

class ReadAlongController {
  constructor({ challenge, difficulty, onPass, onResult }) {
    this.sentence = challenge.sentence;
    this.rawWords = this.sentence.split(/\s+/).filter(Boolean);
    this.difficulty = difficulty;
    this.onPass = onPass;
    this.onResult = onResult;
    this.destroyed = false;
    // State (redrawn into whatever DOM is current)
    this.wordStates = this.rawWords.map(() => 'idle');
    this.statusText = PROMPT;
    this.recordLabel = 'Read it!';
    this.recording = false;
    this.tapMode = false;
    this.passed = false;
    this.hadMiss = false;
    this.preferBrowser = false; // set after Whisper fails once, so the next try uses this device's listening
    this.piSttAvailable = false;
    this.permissionMode = null; // null | 'primer' | 'denied' | 'not_found' | 'busy' | 'unsupported'
    this.permissionError = null;
    this.listener = null;
    this.goneTimer = null;
    this.refreshPiStatus();
  }

  refreshPiStatus() {
    if (this.preferBrowser) {
      this.piSttAvailable = false;
      return Promise.resolve({ stt: false });
    }
    return getLocalAiStatus()
      .then((status) => {
        this.piSttAvailable = Boolean(status?.stt);
        return status;
      })
      .catch(() => {
        this.piSttAvailable = false;
        return { stt: false };
      });
  }

  canUsePiStt() {
    return !this.preferBrowser && Boolean(this.piSttAvailable);
  }

  // ---- DOM binding (runs again after every re-render) ----
  bind() {
    this.panel = document.getElementById('ra-panel');
    if (!this.panel) return;
    this.wordEls = Array.from(this.panel.querySelectorAll('.ra-word'));
    this.statusEl = document.getElementById('ra-status');
    this.permissionSlot = document.getElementById('ra-permission-slot');
    this.controlsEl = document.getElementById('ra-controls');
    this.recordBtn = document.getElementById('ra-record');
    this.recordLabelEl = document.getElementById('ra-record-label');
    this.nextBtn = document.getElementById('ra-next');

    this.recordBtn.addEventListener('click', () => this.onRecordClick());
    document.getElementById('ra-hear')?.addEventListener('click', () => {
      Sound.click();
      speakCompanion(this.sentence, { petId: 'rex' });
    });
    this.wordEls.forEach((el, i) => el.addEventListener('click', () => this.onWordClick(i)));
    this.nextBtn.addEventListener('click', () => {
      Sound.click();
      const onPass = this.onPass;
      const firstTry = !this.hadMiss;
      stopReadAlong();
      onPass?.({ firstTry });
    });
    this.draw();
  }

  renderPermissionCardHtml() {
    if (this.permissionMode === 'primer') {
      const companion = getCompanionCopy(store.getActivePet?.());
      return renderPermissionPrimerCard({
        id: 'ra-permission-card',
        mode: 'primer',
        badgeIcon: 'mic',
        title: `Let ${companion.shortName} Hear You Read!`,
        description: `${companion.shortName} uses your microphone to hear you read out loud. Your family audio stays private.`,
        primaryAction: {
          id: 'ra-permission-allow-btn',
          label: 'Allow Microphone',
          icon: 'mic'
        },
        secondaryAction: {
          id: 'ra-permission-tap-btn',
          label: 'Tap words instead'
        }
      });
    }

    const copy = this.permissionError || sensorPermissionService.getSensorErrorCopy(this.permissionMode, 'Microphone');
    return renderPermissionPrimerCard({
      id: 'ra-permission-card',
      mode: copy.kind,
      badgeIcon: copy.kind === 'denied' ? 'mic_off' : 'shield',
      title: copy.title,
      description: copy.steps && copy.steps.length > 0 ? '' : copy.message,
      steps: copy.steps || [],
      primaryAction: copy.canRetry
        ? { id: 'ra-permission-retry-btn', label: 'Try Again', icon: 'refresh' }
        : { id: 'ra-permission-tap-btn', label: 'Tap words instead' },
      secondaryAction: copy.canRetry
        ? { id: 'ra-permission-tap-btn', label: 'Tap words instead' }
        : null
    });
  }

  bindPermissionCardListeners() {
    document.getElementById('ra-permission-allow-btn')?.addEventListener('click', () => {
      // Runs directly inside the click handler to preserve user-gesture activation on Safari/mobile.
      this.startListening();
    });
    document.getElementById('ra-permission-retry-btn')?.addEventListener('click', () => {
      // Runs directly inside the click handler to preserve user-gesture activation on Safari/mobile.
      this.startListening();
    });
    document.getElementById('ra-permission-tap-btn')?.addEventListener('click', () => {
      Sound.click();
      this.permissionMode = null;
      this.permissionError = null;
      this.enterTapMode('No microphone needed!');
    });
  }

  draw() {
    if (!this.panel) return;
    this.wordEls.forEach((el, i) => {
      const state = this.wordStates[i] || 'idle';
      el.className = `${WORD_BASE} ${WORD_CLASS[state] || WORD_CLASS.idle}`;
      el.setAttribute('data-ra-state', state);
      el.innerHTML = renderWordInnerHtml(this.rawWords[i] ?? '', state);
      if (this.tapMode) {
        el.setAttribute('aria-pressed', state === 'correct' ? 'true' : 'false');
      } else {
        el.removeAttribute('aria-pressed');
      }
    });
    this.statusEl.textContent = this.statusText;
    this.recordLabelEl.textContent = this.recordLabel;
    const showPermissionCard = Boolean(this.permissionMode) && !this.passed && !this.tapMode;
    if (this.permissionSlot) {
      if (showPermissionCard) {
        this.permissionSlot.classList.remove('hidden');
        this.permissionSlot.innerHTML = this.renderPermissionCardHtml();
        this.bindPermissionCardListeners();
      } else {
        this.permissionSlot.classList.add('hidden');
        this.permissionSlot.innerHTML = '';
      }
    }
    if (showPermissionCard) {
      this.controlsEl?.classList.add('hidden');
      this.statusEl?.classList.add('hidden');
    } else {
      this.controlsEl?.classList.remove('hidden');
      this.statusEl?.classList.remove('hidden');
    }
    if (this.passed) {
      this.nextBtn.classList.remove('hidden');
      this.recordBtn.classList.add('hidden');
    } else {
      this.nextBtn.classList.add('hidden');
      this.recordBtn.classList.remove('hidden');
    }
  }

  setStatus(text) { this.statusText = text; this.draw(); }

  showPermissionError(classification) {
    const copy = classification || sensorPermissionService.getSensorErrorCopy('denied', 'Microphone');
    this.permissionMode = copy.kind;
    this.permissionError = copy;
    this.draw();
  }

  // ---- Behaviour ----
  onWordClick(i) {
    if (this.passed) return;
    if (this.tapMode) {
      this.wordStates[i] = 'correct';
      if (this.wordStates.every((s) => s === 'correct')) return this.finishPass();
      return this.draw();
    }
    speakCompanion(this.rawWords[i].replace(/[^\w']/g, ''), { petId: 'rex' });
  }

  onRecordClick() {
    if (this.recording) { this.listener?.stop(); return; }
    if (this.tapMode) return this.enterTapMode('Starting over.');
    this.handleReadTap().catch(() => {
      this.recording = false;
      this.showPermissionError(sensorPermissionService.getSensorErrorCopy('unsupported', 'Microphone'));
    });
  }

  async handleReadTap() {
    const [permState] = await Promise.all([
      sensorPermissionService.queryPermission('microphone'),
      this.refreshPiStatus()
    ]);
    if (this.destroyed) return;

    if (permState === 'unsupported' || (!this.canUsePiStt() && !hasBrowserSpeech())) {
      this.showPermissionError(sensorPermissionService.getSensorErrorCopy('unsupported', 'Microphone'));
      return;
    }

    if (permState === 'prompt') {
      this.permissionMode = 'primer';
      this.permissionError = null;
      this.draw();
      return;
    }

    if (permState === 'denied') {
      this.showPermissionError(sensorPermissionService.getSensorErrorCopy('denied', 'Microphone'));
      return;
    }

    // Returning family with granted microphone access starts listening in one tap.
    this.startListening();
  }

  enterTapMode(reason) {
    this.tapMode = true;
    this.permissionMode = null;
    this.permissionError = null;
    this.wordStates = this.rawWords.map(() => 'idle');
    this.recordLabel = 'Start over';
    this.setStatus(`${reason} Tap each word as you read it!`);
  }

  finishPass() {
    if (this.passed) return;
    this.passed = true;
    Sound.correctAnswer();
    confetti({ particleCount: 60, spread: 70, origin: { y: 0.7 } });
    voicePrompts.speak('Great reading! You read that all by yourself!', null, 'rex');
    this.setStatus('Great reading!');
    this.onResult?.({ passed: true, firstTry: !this.hadMiss });
  }

  showResult(result) {
    this.wordStates = result.words.map((w) => w.status);
    if (result.passed) return this.finishPass();
    this.hadMiss = true;
    Sound.wrongAnswer();
    voicePrompts.speakTryAgain();
    const missedWords = (result.words || []).filter((w) => w.status === 'missed').map((w) => w.word);
    this.onResult?.({
      passed: false,
      firstTry: false,
      heardAnything: Boolean(result.heardAnything),
      missedWords
    });
    this.setStatus(result.heardAnything
      ? formatRetryStatus(missedWords)
      : "I didn't hear anything. Tap Read it! and try again.");
  }

  /** Releases the mic if the panel is gone for good (the child left the activity). */
  watchForLeaving() {
    clearInterval(this.goneTimer);
    this.goneTimer = setInterval(() => {
      if (this.destroyed) return clearInterval(this.goneTimer);
      // A re-render swaps the DOM in one step, so a missing panel here means the child went elsewhere.
      if (!document.getElementById('ra-panel')) stopReadAlong();
    }, GONE_CHECK_MS);
  }

  startListening() {
    stopCompanionAudio();
    this.permissionMode = null;
    this.permissionError = null;
    this.recording = true;
    this.wordStates = this.rawWords.map(() => 'idle');
    this.recordLabel = "I'm done!";
    const companion = getCompanionCopy(store.getActivePet?.());
    this.setStatus(`${companion.shortName} is listening... read the sentence out loud!`);
    this.watchForLeaving();

    const maxMs = (RECORD_SECONDS[this.difficulty] || 8) * 1000;
    const usedPi = this.canUsePiStt();
    this.listener = usedPi ? recordAndTranscribe({ maxMs, fast: true }) : listenWithBrowserSpeech({ maxMs });
    this.finishListen(this.listener.result, usedPi).catch(() => {
      this.listener = null;
      clearInterval(this.goneTimer);
      this.recording = false;
      if (this.destroyed) return;
      this.recordLabel = 'Read it again';
      this.showPermissionError(sensorPermissionService.getSensorErrorCopy('unsupported', 'Microphone'));
    });
  }

  async finishListen(resultPromise, usedPi) {
    const outcome = await resultPromise;
    this.listener = null;
    clearInterval(this.goneTimer);
    this.recording = false;
    if (this.destroyed) return;
    this.recordLabel = 'Read it again';

    if (outcome && typeof outcome === 'object' && outcome.classification) {
      // Structured microphone/permission failure: show classified recovery card
      // instead of falling back to an unprimed browser SpeechRecognition prompt.
      this.showPermissionError(outcome.classification);
      return;
    }

    if (outcome === null) {
      const companion = getCompanionCopy(store.getActivePet?.());
      if (usedPi && hasBrowserSpeech()) {
        // Whisper didn't answer. Offer another go using this device's own listening.
        this.preferBrowser = true;
        return this.setStatus(`${companion.possessive} ears are resting, so we'll use this device. Tap Read it again!`);
      }
      return this.enterTapMode(usedPi ? `${companion.possessive} ears are resting right now.` : `${companion.shortName} can't listen on this device.`);
    }
    this.showResult(scoreReading(this.sentence, outcome));
  }

  destroy() {
    this.destroyed = true;
    clearInterval(this.goneTimer);
    try { this.listener?.cancel?.(); } catch (err) { ignoreExpectedError('read-along speech listener already cancelled', err); }
    try { this.listener?.stop?.(); } catch (err) { ignoreExpectedError('read-along speech listener already stopped', err); }
    this.listener = null;
  }
}

/**
 * Wires up the panel that renderReadAlongPanel produced.
 * `onPass` runs when the child taps Next after a good read.
 * Calling this again for the same sentence (after a re-render) keeps the progress and any take in progress.
 */
export function attachReadAlongPanel({ challenge, difficulty = 'medium', onPass, onResult }) {
  if (!challenge?.sentence || !document.getElementById('ra-panel')) return;
  if (current && !current.destroyed && current.sentence === challenge.sentence) {
    current.onPass = onPass;
    current.onResult = onResult;
    current.bind();
    return;
  }
  stopReadAlong();
  current = new ReadAlongController({ challenge, difficulty, onPass, onResult });
  current.bind();
}
