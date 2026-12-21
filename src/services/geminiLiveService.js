// Gemini Live API Client Service for Rex the Dino & Pet Champions
// Provides real-time bidirectional voice conversations, barge-in interruptions,
// live quest guidance, and realistic voice responses using Gemini 3.8 Live.

import { store } from '../state/store.js';
import { Sound } from '../audio/sfx.js';
import { speakCompanion, isRexSpeaking } from './voiceService.js';
import { triggerInteractiveCelebration } from '../components/InteractiveCelebrationOverlay.js';
import { lacksLiveWebSocketBridge } from '../utils/hostUtils.js';
import { checkCompanionRules, householdAvoidTopics } from './companionSafety.js';
import { buildHeroContextPayload } from '../../shared/heroContextPayload.js';
import { reportError, ignoreExpectedError } from './telemetryService.js';
import { streamLifecycleMonitor, classifyWsCloseCode } from './streamLifecycleMonitor.js';
import { serverApiUrl } from './serverApi.js';
import { getMemberAuthHeaders } from './memberAuthClient.js';

const LIVE_WS_SUBPROTOCOL = 'little-heroes-live';

function resolveLiveTicketUrl(customWsUrl) {
  if (customWsUrl) {
    try {
      const parsed = new URL(customWsUrl);
      const httpProtocol = parsed.protocol === 'wss:' ? 'https:' : 'http:';
      return `${httpProtocol}//${parsed.host}/api/gemini/live-ticket`;
    } catch (err) {
      ignoreExpectedError('custom WebSocket URL unparseable when deriving ticket URL', err);
    }
  }
  return serverApiUrl('/api/gemini/live-ticket');
}

// How long a kid can think about a quest question before Rex offers a hint.
const STUCK_IDLE_MS = 25000;

class GeminiLiveService {
  constructor() {
    this.ws = null;
    this.sessionId = null;
    this._manualDisconnect = false;
    this.isConnected = false;
    this.isConnecting = false;
    this.isListening = false;
    this.isSpeaking = false;
    
    // Audio contexts & processing nodes
    this.audioInputContext = null;
    this.mediaStream = null;
    this.mediaStreamSource = null;
    this.audioWorkletNode = null;
    this.silentGainNode = null;
    this.audioOutputContext = null;
    this.nextAudioPlayTime = 0;
    this.activeAudioSources = [];
    
    // Visualizer callbacks & event handlers
    this.onVolumeCallback = null;
    this.onTranscriptCallback = null;
    this.onStatusCallback = null;
    this.onStateChange = null;
    
    // Active Quest Context
    this.currentQuestContext = null;

    // Resampling config
    this.inputSampleRate = 16000;

    // Dual-Mode Voice: 'free' (Talk Freely hands-free) vs 'walkie' (Walkie-Talkie)
    this.voiceMode = 'free';
    this.walkieState = 'idle'; // 'idle' | 'recording'
    this.tapToInterruptRequested = false;

    // Adaptive RMS Noise Gate & Kid Buffer
    this.ambientNoiseFloor = 0.015;
    this.speechDetectedInTurn = false;
    this.lastSpeechTime = 0;

    if (typeof window !== 'undefined') {
      window.addEventListener('companion-speech-start', () => {
        this.isSpeaking = true;
      });
      window.addEventListener('companion-speech-end', () => {
        this.isSpeaking = false;
        if (this.isConnected && this.isListening) {
          const petName = store.getActivePet?.()?.name || 'Rex';
          this.updateStatus(this.voiceMode === 'walkie' ? 'idle' : 'listening', this.voiceMode === 'walkie' ? `Walkie-Talkie 📻 Tap to speak` : `${petName} is listening!`);
        }
      });
    }
  }

  get isActive() {
    return this.isConnected;
  }

  async unlockAudio() {
    try {
      if (this.audioOutputContext && this.audioOutputContext.state === 'suspended') {
        await this.audioOutputContext.resume();
      }
      if (this.audioInputContext && this.audioInputContext.state === 'suspended') {
        await this.audioInputContext.resume();
      }
    } catch (err) { ignoreExpectedError('AudioContext resume blocked until a user gesture', err); }
  }

  setQuestContext(context) {
    // Views call this on every render; only a new question is news for Rex.
    const key = context ? `${context.gameTitle}|${context.question}|${context.currentStop}` : '';
    const isSameQuestion = Boolean(context) && key === this.currentQuestKey;
    this.currentQuestKey = key;
    this.currentQuestContext = context;
    if (!context) {
      clearTimeout(this.stuckTimer);
      this.stuckTimer = null;
    }
    if (isSameQuestion) return;
    if (this.isConnected && this.ws?.readyState === WebSocket.OPEN && context) {
      this.sendQuestContextUpdate(context);
    }
  }

  clearQuestContext() {
    this.currentQuestContext = null;
    this.currentQuestKey = '';
    clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
  }

  describeQuestContext(context) {
    const optionsText = Array.isArray(context.options)
      ? context.options.map((opt, i) => `[Option ${i} (${String.fromCharCode(65 + i)}): "${opt}"]`).join(', ')
      : '';
    return `Child is playing "${context.gameTitle || 'Quest'}", Question: "${context.question}". Choices: ${optionsText}. Correct answer index: ${context.correctAnswerIndex ?? 'unknown'}.${context.skill ? ` This is a ${context.gradeLevel || 'school'} skill (${context.skill}). When you help, teach the skill with a hint like "${context.hint || ''}" and never just say the answer.` : ''}`;
  }

  // Quest notes go to Rex as quiet context (server: [QUIET CONTEXT]), so he doesn't talk over
  // a kid who is thinking. He speaks when the kid talks to him or when the app says the kid
  // is stuck (two misses, or 25 seconds with no answer) or frustrated (three misses).
  sendQuestContextUpdate(context) {
    try {
      this.resetStuckWatch(context);
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ context: this.describeQuestContext(context) }));
      }
    } catch (err) {
      console.warn('Could not send live quest context update:', err);
    }
  }

  resetStuckWatch(context = this.currentQuestContext) {
    clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
    this.missesThisQuestion = 0;
    this.nudgedThisQuestion = false;
    if (!context || typeof setTimeout !== 'function') return;
    this.stuckTimer = setTimeout(() => this.nudgeRex('stuck', 'has not answered for a while'), STUCK_IDLE_MS);
  }

  nudgeRex(kind, why) {
    const context = this.currentQuestContext;
    if (!context || !this.ws || this.ws.readyState !== WebSocket.OPEN || this.isSpeaking) return false;
    const tag = kind === 'frustrated' ? '[CHILD SEEMS FRUSTRATED]' : '[CHILD IS STUCK]';
    const ask = kind === 'frustrated'
      ? 'Speak calmly and warmly, say it is okay to find it tricky, offer a quick Dino Breath break, then one tiny hint.'
      : 'Give one short, gentle hint. Do not say the answer.';
    this.ws.send(JSON.stringify({ text: `${tag} The child ${why}. ${this.describeQuestContext(context)} ${ask}` }));
    this.nudgedThisQuestion = true;
    return true;
  }

  /** Call after every quest answer. Returns the nudge sent ('stuck' | 'frustrated' | null). */
  reportQuestAnswer(correct) {
    if (correct) {
      this.resetStuckWatch(null);
      this.wrongStreak = 0;
      return null;
    }
    clearTimeout(this.stuckTimer);
    this.stuckTimer = null;
    this.missesThisQuestion = (this.missesThisQuestion || 0) + 1;
    this.wrongStreak = (this.wrongStreak || 0) + 1;
    if (this.wrongStreak >= 3 && this.nudgeRex('frustrated', `missed ${this.wrongStreak} answers in a row`)) {
      this.wrongStreak = 0;
      return 'frustrated';
    }
    if (this.missesThisQuestion >= 2 && !this.nudgedThisQuestion && this.nudgeRex('stuck', 'missed this question twice')) {
      return 'stuck';
    }
    return null;
  }

  sendTextMessage(text, options = { handleInGame: true }) {
    if (!text || typeof text !== 'string') return;
    store.setLiveRexState({ lastUserTranscript: text }, true);
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ text }));
    }
    // Also trigger in-game reactions for habit claims or voice actions if allowed
    if (options.handleInGame !== false) {
      try {
        import('./rexCompanionEngine.js').then(({ rexEngine }) => {
          rexEngine.tryHandleInGameSpeech(text);
        }).catch((err) => reportError(err, { service: 'geminiLiveService', op: 'importRexEngine.speech' }));
      } catch (err) { ignoreExpectedError('rex_engine_speech_sync', err); }
    }
  }

  setVoiceMode(mode) {
    this.voiceMode = mode === 'walkie' ? 'walkie' : 'free';
    this.walkieState = 'idle';
    store.setLiveRexState({ voiceMode: this.voiceMode, walkieState: this.walkieState }, true);
    const petName = store.getActivePet?.()?.name || 'Rex';
    if (this.voiceMode === 'walkie') {
      this.updateStatus('idle', `Walkie-Talkie 📻 Tap button to speak to ${petName}!`);
    } else {
      this.updateStatus('listening', `Talk Freely 🗣️ Speak anytime, ${petName} is listening!`);
    }
    try { Sound.click(); } catch (err) { ignoreExpectedError('sound_click', err); }
  }

  startWalkieRecording() {
    this.walkieState = 'recording';
    this.speechDetectedInTurn = true;
    store.setLiveRexState({ walkieState: 'recording' }, true);
    const petName = store.getActivePet?.()?.name || 'Rex';
    this.updateStatus('listening', `📻 Recording Walkie-Talkie! Speak to ${petName}...`);
    try { Sound.pop(); } catch (err) { ignoreExpectedError('sound_pop', err); }

    // In speech recognition fallback mode, start listening
    if (!this.isConnected) {
      try {
        import('./rexCompanionEngine.js').then(({ rexEngine }) => {
          rexEngine.startWalkieRecording?.();
        }).catch((err) => reportError(err, { service: 'geminiLiveService', op: 'importRexEngine.startWalkie' }));
      } catch (err) { ignoreExpectedError('rex_engine_start_walkie', err); }
    }
  }

  finishWalkieRecording() {
    if (this.walkieState !== 'recording') return;
    this.walkieState = 'idle';
    this.speechDetectedInTurn = false;
    store.setLiveRexState({ walkieState: 'idle' }, true);
    const petName = store.getActivePet?.()?.name || 'Rex';
    this.updateStatus('thinking', `Over and out! 📻 ${petName} is thinking...`);
    try { Sound.chirp(); } catch (err) { ignoreExpectedError('sound_chirp', err); }

    // If connected via Gemini Live WebSocket, tell model turn is complete
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify({ clientContent: { turnComplete: true } }));
      } catch (err) { reportError(err, { service: 'geminiLiveService', op: 'ws.send.turnComplete' }); }
    } else {
      // In speech recognition fallback mode, finish recording and process
      try {
        import('./rexCompanionEngine.js').then(({ rexEngine }) => {
          rexEngine.finishWalkieRecording?.();
        }).catch((err) => reportError(err, { service: 'geminiLiveService', op: 'importRexEngine.finishWalkie' }));
      } catch (err) { ignoreExpectedError('rex_engine_finish_walkie', err); }
    }
  }

  interruptSpeech() {
    this.tapToInterruptRequested = true;
    this.stopAudioPlayback();
    const petName = store.getActivePet?.()?.name || 'Rex';
    this.updateStatus('listening', `Tap to talk! ${petName} is listening!`);
    try { Sound.chirp(); } catch (err) { ignoreExpectedError('sound_chirp', err); }
  }

  async connect(preferredPetId = null) {
    if (this.isConnected) return true;
    if (this.isConnecting) return false;
    this.isConnecting = true;
    this._manualDisconnect = false;
    this.sessionId = null;

    const activePet = preferredPetId || store.getActivePet?.()?.id || 'rex';
    const petName = store.getActivePet?.()?.name || 'Rex the Dino';

    // Live audio talks straight to the model, so the parent's Rex rules
    // (Rex off, bedtime, daily chat turns) are checked before opening it.
    const liveHero = store.getSelectedHero?.() || store.getState().selectedHero || {};
    const gate = checkCompanionRules({ heroId: liveHero.id, petName: store.getActivePet?.()?.shortName || 'Rex', childName: liveHero.name || 'Little Hero' });
    if (!gate.ok) {
      this.isConnecting = false;
      this.updateStatus('idle', gate.reply);
      return Promise.reject(new Error(`companion-rule:${gate.reason}`));
    }
    this.updateStatus('connecting', `Connecting to ${petName}...`);

    return new Promise((resolve, reject) => {
      let resolved = false;

      const timer = setTimeout(() => {
        if (!resolved) {
          resolved = true;
          this.cleanup();
          this.updateStatus('error', `Connection timed out. Tap to retry!`);
          reject(new Error('Connection timed out'));
        }
      }, 3000);

      (async () => {
      try {
        // 1. Initialize Audio Output Context for 24kHz PCM Playback
        if (!this.audioOutputContext || this.audioOutputContext.state === 'closed') {
          const AudioContextClass = window.AudioContext;
          if (AudioContextClass) {
            this.audioOutputContext = new AudioContextClass({ sampleRate: 24000 });
          }
        }
        if (this.audioOutputContext && this.audioOutputContext.state === 'suspended') {
          this.audioOutputContext.resume().catch((err) => ignoreExpectedError('audio_context_resume_autoplay', err));
        }

        // 2. Connect to server-side Gemini 3.1 Live WebSocket bridge
        if (typeof WebSocket === 'undefined') {
          clearTimeout(timer);
          this.cleanup();
          this.updateStatus('idle', `${petName} is ready! Tap to talk.`);
          return reject(new Error('WebSocket is not supported in this environment'));
        }

        const isStaticHost = typeof window !== 'undefined' &&
          lacksLiveWebSocketBridge(window.location.hostname);
        const customWsUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_GEMINI_WS_URL) || 
          (typeof localStorage !== 'undefined' ? localStorage.getItem('gemini_ws_url') : '');

        if (isStaticHost && !customWsUrl) {
          clearTimeout(timer);
          this.cleanup();
          this.updateStatus('idle', `${petName} is ready!`);
          return reject(new Error('Static hosting detected without a persistent WebSocket bridge. Using speech recognition & Cloud Functions fallback.'));
        }

        const protocol = (typeof window !== 'undefined' && window.location.protocol === 'https:') ? 'wss:' : 'ws:';
        const host = (typeof window !== 'undefined' && window.location.host) ? window.location.host : 'localhost:3000';
        // Rex speaks with the parent's chosen Gemini Live voice; other pets keep their own.
        const rexVoice = String(activePet).toLowerCase() === 'rex' || String(activePet) === '1'
          ? (store.getRexVoicePersona?.()?.id || 'Puck')
          : '';
        // Never put child names, interests, or parent topic rules in URL query strings.
        const wsUrl = customWsUrl || `${protocol}//${host}/api/gemini/live?pet=${encodeURIComponent(activePet)}${rexVoice ? `&voice=${encodeURIComponent(rexVoice)}` : ''}&init=1`;

        const liveState = store.getState?.() || {};
        const heroContext = buildHeroContextPayload({
          hero: liveHero,
          parentSettings: liveState.parentSettings,
          companionRules: store.getCompanionRules?.(liveHero.id),
          avoidTopics: householdAvoidTopics()
        });

        // Mint a short-lived, single-use WebSocket ticket over authenticated HTTPS/HTTP so Firebase ID tokens never appear in WS URLs.
        let wsProtocols = [LIVE_WS_SUBPROTOCOL];
        if (typeof fetch === 'function') {
          const { headers, token, householdCode } = await getMemberAuthHeaders(
            { 'Content-Type': 'application/json' },
            { householdCode: liveState.household?.syncCode }
          );
          if (!token || !householdCode) {
            clearTimeout(timer);
            if (!resolved) {
              resolved = true;
              this.cleanup();
              this.updateStatus('idle', `${petName} is ready! Sign in to talk live.`);
              return reject(new Error('Household sign-in required for Gemini Live voice'));
            }
            return;
          }
          const ticketRes = await fetch(resolveLiveTicketUrl(customWsUrl), {
            method: 'POST',
            headers,
            body: JSON.stringify({ householdCode })
          });
          if (!ticketRes.ok) {
            clearTimeout(timer);
            if (!resolved) {
              resolved = true;
              this.cleanup();
              this.updateStatus('error', 'Voice session authorization failed. Tap to retry!');
              return reject(new Error(`Gemini Live ticket request failed (${ticketRes.status})`));
            }
            return;
          }
          const ticketData = await ticketRes.json();
          if (!ticketData?.ticket) {
            clearTimeout(timer);
            if (!resolved) {
              resolved = true;
              this.cleanup();
              this.updateStatus('error', 'Voice session authorization failed. Tap to retry!');
              return reject(new Error('Gemini Live ticket missing from server response'));
            }
            return;
          }
          wsProtocols = [LIVE_WS_SUBPROTOCOL, `ticket.${ticketData.ticket}`];
        }

        if (resolved) return;
        const socket = new WebSocket(wsUrl, wsProtocols);
        this.ws = socket;

        this.ws.onopen = () => {
          try {
            socket.send(JSON.stringify({
              type: 'init',
              petId: String(activePet),
              ...(rexVoice ? { voice: rexVoice } : {}),
              heroContext
            }));
          } catch (err) {
            reportError(err, { service: 'geminiLiveService', op: 'ws.send.init' });
          }
        };

        this.ws.onmessage = (event) => {
          try {
            let data = event.data;
            if (typeof data === 'string') data = JSON.parse(data);
            if (data && data.status === 'ready') {
              clearTimeout(timer);
              this.sessionId = data.sessionId || null;
              this.liveModel = data.model || '';
              this.liveProactive = data.proactive === true;
              this.liveAffective = data.affective === true;
              if (!resolved) {
                resolved = true;
                this.isConnected = true;
                this.isConnecting = false;
                this.startMicrophone().then(() => {
                  this.updateStatus('listening', `${petName} is listening! Speak now!`);
                  try { Sound.chirp(); } catch (err) { ignoreExpectedError('UI sound blocked until a user gesture', err); }
                  if (this.currentQuestContext) {
                    this.sendQuestContextUpdate(this.currentQuestContext);
                  }
                  resolve(true);
                }).catch(err => {
                  console.warn('Microphone permission notice:', err);
                  this.updateStatus('idle', `${petName} is ready! Tap to talk.`);
                  resolve(true);
                });
              }
              return;
            }
          } catch (err) { ignoreExpectedError('non-JSON or unexpected live-socket frame', err); }
          this.handleServerMessage(event.data);
        };

        this.ws.onerror = (error) => {
          console.warn('Gemini Live WebSocket error:', error);
          streamLifecycleMonitor.recordWsEvent('ws_error', {
            sessionId: this.sessionId || '',
            phase: resolved ? 'active' : 'connecting'
          });
          clearTimeout(timer);
          if (!resolved) {
            resolved = true;
            this.cleanup();
            this.updateStatus('error', 'Voice connection encountered a hiccup. Tap to reconnect!');
            reject(new Error('WebSocket connection error'));
          }
        };

        this.ws.onclose = (event) => {
          const closeInfo = classifyWsCloseCode(event?.code, { manual: this._manualDisconnect || socket._closedByUser === true });
          const sessionId = this.sessionId || '';
          const wasConnected = resolved;
          console.log('Gemini Live WebSocket closed:', closeInfo.code, event?.reason || '');
          clearTimeout(timer);
          this.cleanup();
          if (closeInfo.isNormal) {
            this.updateStatus('idle', `${petName} is resting. Tap to talk!`);
          } else {
            this.updateStatus('error', `Voice link dropped (code ${closeInfo.code}). Tap to reconnect to ${petName}!`);
            streamLifecycleMonitor.recordWsEvent('ws_abnormal_close', {
              sessionId,
              code: closeInfo.code,
              reason: typeof event?.reason === 'string' ? event.reason : '',
              wasConnected
            });
          }
          if (!resolved) {
            resolved = true;
            reject(new Error('WebSocket closed before ready'));
          }
        };
      } catch (err) {
        clearTimeout(timer);
        this.cleanup();
        this.updateStatus('error', err.message || 'Microphone or network error.');
        if (!resolved) {
          resolved = true;
          reject(err);
        }
      }
      })();
    });
  }

  async startMicrophone() {
    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });

      const AudioContextClass = window.AudioContext;
      this.audioInputContext = new AudioContextClass();
      this.inputSampleRate = this.audioInputContext.sampleRate;

      const workletUrl = new URL('../audio/liveCaptureProcessor.js', import.meta.url);
      await this.audioInputContext.audioWorklet.addModule(workletUrl.href);

      this.mediaStreamSource = this.audioInputContext.createMediaStreamSource(this.mediaStream);
      const AudioWorkletNodeClass = window.AudioWorkletNode || globalThis.AudioWorkletNode;
      this.audioWorkletNode = new AudioWorkletNodeClass(this.audioInputContext, 'live-capture-processor');
      this.silentGainNode = this.audioInputContext.createGain();
      this.silentGainNode.gain.value = 0;

      this.audioWorkletNode.port.onmessage = (event) => {
        if (!this.isConnected || !this.isListening) return;

        const { rms, pcm16Buffer } = event.data || {};
        if (typeof rms !== 'number' || !pcm16Buffer) return;

        const volumeLevel = Math.min(1, rms * 5);
        if (this.onVolumeCallback) {
          this.onVolumeCallback(volumeLevel, 'input');
        }

        // Tap-to-Interrupt Safeguard:
        // When Rex is actively speaking aloud, do NOT stream mic audio to avoid background noise/echo
        // triggering premature barge-in interruption. Child must tap avatar/pause button to interrupt.
        if (this.isSpeaking) {
          return;
        }
        if (isRexSpeaking()) {
          return;
        }

        // Adaptive Noise Gate Logic:
        // When quiet, dynamically adapt the ambient noise floor
        if (rms < this.ambientNoiseFloor * 1.5) {
          this.ambientNoiseFloor = this.ambientNoiseFloor * 0.95 + rms * 0.05;
        }
        const speechThreshold = Math.max(0.022, this.ambientNoiseFloor * 2.2);

        // Mode-Specific Handling
        if (this.voiceMode === 'walkie') {
          // Walkie-talkie mode: only stream when explicitly in recording state
          if (this.walkieState !== 'recording') {
            return;
          }
        } else {
          // 'free' mode: Talk Freely with adaptive VAD & 1.8-second kid silence buffer
          if (rms >= speechThreshold) {
            this.speechDetectedInTurn = true;
            this.lastSpeechTime = Date.now();
          } else if (this.speechDetectedInTurn) {
            if (Date.now() - this.lastSpeechTime >= 1800) {
              this.speechDetectedInTurn = false;
              const petName = store.getActivePet?.()?.name || 'Rex';
              this.updateStatus('thinking', `${petName} is thinking...`);
            }
          }
        }

        const base64Audio = this.arrayBufferToBase64(pcm16Buffer);

        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ audio: base64Audio }));
        }
      };

      this.mediaStreamSource.connect(this.audioWorkletNode);
      this.audioWorkletNode.connect(this.silentGainNode);
      this.silentGainNode.connect(this.audioInputContext.destination);
      this.isListening = true;
    } catch (err) {
      this.stopMicrophone();
      console.error('Microphone capture error:', err);
      throw new Error('Microphone permission required for Live Voice.');
    }
  }

  stopMicrophone() {
    this.isListening = false;
    if (this.audioWorkletNode) {
      try {
        this.audioWorkletNode.port.onmessage = null;
        this.audioWorkletNode.port.close();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
      try {
        this.audioWorkletNode.disconnect();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
      this.audioWorkletNode = null;
    }
    if (this.mediaStreamSource) {
      try {
        this.mediaStreamSource.disconnect();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
      this.mediaStreamSource = null;
    }
    if (this.silentGainNode) {
      try {
        this.silentGainNode.disconnect();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
      this.silentGainNode = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }
    if (this.audioInputContext && this.audioInputContext.state !== 'closed') {
      try {
        this.audioInputContext.close();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
      this.audioInputContext = null;
    }
  }

  handleServerMessage(rawMessage) {
    try {
      let data = rawMessage;
      if (typeof rawMessage === 'string') {
        data = JSON.parse(rawMessage);
      } else if (rawMessage instanceof Blob) {
        const reader = new FileReader();
        reader.onload = () => this.handleServerMessage(reader.result);
        reader.readAsText(rawMessage);
        return;
      }

      // 1. Initial Handshake Ready
      if (data.status === 'ready') {
        this.isConnecting = false;
        this.startMicrophone().then(() => {
          const petName = store.getActivePet?.()?.name || 'Rex';
          const msg = this.voiceMode === 'walkie'
            ? `Walkie-Talkie 📻 Tap button to speak to ${petName}!`
            : `Talk Freely 🗣️ Speak anytime, ${petName} is listening!`;
          this.updateStatus(this.voiceMode === 'walkie' ? 'idle' : 'listening', msg);
          try { Sound.chirp(); } catch (err) { ignoreExpectedError('UI sound blocked until a user gesture', err); }
          if (this.currentQuestContext) {
            this.sendQuestContextUpdate(this.currentQuestContext);
          }
        }).catch(err => {
          this.updateStatus('error', 'Microphone: ' + err.message);
        });
        return;
      }

      // 2. Interruption Handling (Tap-to-Interrupt Only safeguard)
      if (data.interrupted) {
        if (this.tapToInterruptRequested) {
          this.tapToInterruptRequested = false;
          this.stopAudioPlayback();
          this.isSpeaking = false;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('companion-speech-end', { detail: { petId: store.getActivePet?.()?.id || 'rex' } }));
          }
          const petName = store.getActivePet?.()?.name || 'Rex';
          this.updateStatus('listening', `${petName} is listening!`);
        }
        return;
      }

      // 3. Audio Chunk from Gemini Live (24kHz PCM)
      if (data.audio) {
        this.playAudioChunk(data.audio);
      }

      // 4. Transcription Text from Rex
      if (data.text) {
        store.setLiveRexState({ lastRexTranscript: data.text }, true);
        if (this.onTranscriptCallback) {
          this.onTranscriptCallback(data.text, 'rex');
        }
      }

      // 5. User spoken text from Gemini Live
      if (data.userText) {
        store.setLiveRexState({ lastUserTranscript: data.userText }, true);
        if (this.onTranscriptCallback) {
          this.onTranscriptCallback(data.userText, 'user');
        }
        // In-game actions (e.g. Toothbrush battle commands, dance party moves, habit completion)
        try {
          import('./rexCompanionEngine.js').then(({ rexEngine }) => {
            rexEngine.tryHandleInGameSpeech(data.userText);
          }).catch((err) => reportError(err, { service: 'geminiLiveService', op: 'importRexEngine.inGameSpeech' }));
        } catch (err) { ignoreExpectedError('import() threw synchronously; in-game speech commands are optional', err); }
      }

      // 6. Turn Complete
      if (data.turnComplete) {
        // Handled naturally when audio sources finish
      }

      // 7. Error status from server
      if (data.error) {
        console.warn('Gemini Live server error:', data.error);
        this.updateStatus('error', data.error);
      }
    } catch (err) {
      console.warn('Error parsing server message:', err);
    }
  }

  playAudioChunk(base64Data) {
    try {
      if (isRexSpeaking()) {
        return;
      }
      if (!this.audioOutputContext || this.audioOutputContext.state === 'closed') {
        const AudioContextClass = window.AudioContext;
        this.audioOutputContext = new AudioContextClass({ sampleRate: 24000 });
      }

      const pcm16Data = this.base64ToInt16Array(base64Data);
      const float32Data = new Float32Array(pcm16Data.length);
      for (let i = 0; i < pcm16Data.length; i++) {
        float32Data[i] = pcm16Data[i] / 32768.0;
      }

      // Calculate output volume for waveform bars
      let sumSquares = 0;
      for (let i = 0; i < float32Data.length; i++) {
        sumSquares += float32Data[i] * float32Data[i];
      }
      const rms = Math.sqrt(sumSquares / float32Data.length);
      const volumeLevel = Math.min(1, rms * 4);
      if (this.onVolumeCallback) {
        this.onVolumeCallback(volumeLevel, 'output');
      }

      const audioBuffer = this.audioOutputContext.createBuffer(1, float32Data.length, 24000);
      audioBuffer.getChannelData(0).set(float32Data);

      const source = this.audioOutputContext.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(this.audioOutputContext.destination);

      const currentTime = this.audioOutputContext.currentTime;
      const startTime = Math.max(currentTime, this.nextAudioPlayTime);
      source.start(startTime);
      this.nextAudioPlayTime = startTime + audioBuffer.duration;

      const wasEmpty = this.activeAudioSources.length === 0;
      this.activeAudioSources.push(source);
      this.isSpeaking = true;
      const petName = store.getActivePet?.()?.name || 'Rex';
      this.updateStatus('speaking', `${petName} is talking!`);

      if (wasEmpty && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('companion-speech-start', {
          detail: { petId: store.getActivePet?.()?.id || 'rex' }
        }));
      }

      source.onended = () => {
        const idx = this.activeAudioSources.indexOf(source);
        if (idx !== -1) this.activeAudioSources.splice(idx, 1);
        if (this.activeAudioSources.length === 0) {
          this.isSpeaking = false;
          if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('companion-speech-end', {
              detail: { petId: store.getActivePet?.()?.id || 'rex' }
            }));
          }
          if (this.isConnected && this.isListening) {
            this.updateStatus('listening', `${petName} is listening!`);
          }
        }
      };
    } catch (err) {
      console.warn('Error playing live audio chunk:', err);
    }
  }

  stopAudioPlayback() {
    for (const source of this.activeAudioSources) {
      try {
        source.stop();
        source.disconnect();
      } catch (err) { ignoreExpectedError('audio node already disconnected or closed', err); }
    }
    this.activeAudioSources = [];
    if (this.audioOutputContext) {
      this.nextAudioPlayTime = this.audioOutputContext.currentTime;
    }
    this.isSpeaking = false;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('companion-speech-end', {
        detail: { petId: store.getActivePet?.()?.id || 'rex' }
      }));
    }
  }

  disconnect() {
    this._manualDisconnect = true;
    // The close event arrives after cleanup() has reset the flag above, so mark the socket itself too.
    if (this.ws) this.ws._closedByUser = true;
    this.cleanup();
    const petName = store.getActivePet?.()?.name || 'Rex the Dino';
    this.updateStatus('idle', `${petName} is resting. Tap to talk!`);
    try { Sound.chirp(); } catch (err) { ignoreExpectedError('UI sound blocked until a user gesture', err); }
  }

  cleanup() {
    this.stopMicrophone();
    this.stopAudioPlayback();
    this.isConnected = false;
    this.isConnecting = false;
    this.isListening = false;
    this.isSpeaking = false;
    this.sessionId = null;
    if (this.ws) {
      try {
        this.ws.close();
      } catch (err) { ignoreExpectedError('socket already closed', err); }
      this.ws = null;
    }
    this._manualDisconnect = false;
  }

  updateStatus(status, message) {
    store.setLiveRexState({
      status,
      statusMessage: message,
      isConnected: this.isConnected,
      isListening: this.isListening,
      isSpeaking: this.isSpeaking
    }, true);
    if (this.onStatusCallback) {
      this.onStatusCallback(status, message);
    }
    if (this.onStateChange) {
      this.onStateChange(status);
    }
  }

  async askRexInteractions(promptText) {
    return this.askRexChat(promptText, 'smart');
  }

  // Quick Chat interaction using server-side Gemini 3.7 Flash / 3.1 Flash Lite proxy
  async askRexChat(promptText, speedMode = 'smart') {
    if (!promptText || !promptText.trim()) return;

    const petId = store.getActivePet?.()?.id || 'rex';
    const petName = store.getActivePet?.()?.name || 'Rex the Dino';
    const childName = store.getState().selectedHero?.name || 'Little Hero';

    this.updateStatus('connecting', `${petName} is thinking...`);
    store.setLiveRexState({ lastUserTranscript: promptText }, true);

    try {
      const { talkToRexAGY } = await import('./heroAgentService.js');
      const currentHero = store.getSelectedHero?.() || store.getState().selectedHero || {};
      const heroId = currentHero.id || store.getSelectedKidId?.() || 'hero_1';
      const result = await talkToRexAGY(promptText, heroId, petId);

      if (result && result.reply) {
        store.setLiveRexState({ lastRexTranscript: result.reply }, true);

        // If a habit was completed, auto-award it
        if (result.habitAwarded) {
          store.claimCompanionHabit(result.habitAwarded);
          triggerInteractiveCelebration();
        }

        // Speak aloud using realistic kid-friendly voice
        speakCompanion(result.reply, petId, () => {
          this.updateStatus('idle', `${petName} is ready!`);
        });
        this.updateStatus('speaking', `${petName} is talking!`);
        return result.reply;
      }
    } catch (err) {
      console.warn('AGY Chat notice, attempting Cloud Functions fallback:', err);
      try {
        const { cloudFunctions, cloudFunctionsService } = await import('./cloudFunctionsService.js');
        const cf = cloudFunctions || cloudFunctionsService;
        if (cf) {
          const activeHero = store.getSelectedHero?.() || store.getState().selectedHero || {};
          const heroRules = store.getCompanionRules?.(activeHero.id) || {};
          const cfRes = await cf.chatWithPet({
            petId,
            petName,
            childName,
            message: promptText,
            heroId: activeHero.id,
            focusHabits: heroRules.focusAreas,
            interests: Array.isArray(activeHero.interests) ? activeHero.interests : [],
            readingLevel: activeHero.readingLevel || 'early'
          });
          if (cfRes && cfRes.reply && !cfRes.offline && !cfRes.fallback && !cfRes.reply.includes('Offline mode')) {
            store.setLiveRexState({ lastRexTranscript: cfRes.reply }, true);
            speakCompanion(cfRes.reply, petId, () => {
              if (this.isConnected && this.isListening) {
                this.updateStatus(this.voiceMode === 'walkie' ? 'idle' : 'listening', this.voiceMode === 'walkie' ? 'Walkie-Talkie 📻' : `${petName} is listening!`);
              } else {
                this.updateStatus('idle', `${petName} is ready!`);
              }
            });
            this.updateStatus('speaking', `${petName} is talking!`);
            return cfRes.reply;
          }
        }
      } catch (err) { ignoreExpectedError('cloud fallback reply unavailable; keep the offline reply', err); }

      const clean = promptText.toLowerCase();
      let fallback = `*Happy roar!* You are doing super, Little Hero! Let's do our quests together!`;

      if (/joke/i.test(clean)) {
        const jokes = [
          "What do you call a sleeping dinosaur? A dino-snore! *Hahaha!* 🦖💤",
          "Why did the T-Rex cross the road? To catch the super hero bus! *Giggle!* 🚌🦖",
          "What is a dinosaur's favorite school subject? His-tree-history! *Roar!* 📚🦕"
        ];
        fallback = jokes[Math.floor(Math.random() * jokes.length)];
      } else if (/teeth|brush/i.test(clean)) {
        const res = store.claimCompanionHabit('teeth');
        fallback = `*Sparkle smile!* +${res.coins} Coins! Scrub round and round, top and bottom! Clean teeth give you super hero strength! 🪥✨`;
        triggerInteractiveCelebration();
      } else if (/water|drink/i.test(clean)) {
        const res = store.claimCompanionHabit('water');
        fallback = `*Gulp gulp!* +${res.coins} Coins! Super hero hydration! Cold fresh water powers up your brain and muscles! 💧🦖`;
        triggerInteractiveCelebration();
      } else if (/toy|clean/i.test(clean)) {
        const res = store.claimCompanionHabit('toys');
        fallback = `*Tidy champion!* +${res.coins} Coins! All toys safely in their home! Great teamwork, Little Hero! 🧸⭐`;
        triggerInteractiveCelebration();
      } else if (/snack|fruit|eat/i.test(clean)) {
        const res = store.claimCompanionHabit('snack');
        fallback = `*Crunch crunch!* +${res.coins} Coins! Yummy vitamins! Healthy snacks give you unstoppable dinosaur energy! 🍎🥦`;
        triggerInteractiveCelebration();
      } else if (/bedtime|story|sleep/i.test(clean)) {
        fallback = `Once upon a time, a brave little hero flew across the starry sky with their dinosaur buddy, dreaming happy dreams. Close your eyes, superhero! 🌙⭐`;
      } else if (/hint|help|clue/i.test(clean)) {
        fallback = `*Dino clue!* Look carefully at the bright colors and shapes on your screen! You've got this! 🌟🦖`;
      }

      store.setLiveRexState({ lastRexTranscript: fallback }, true);
      speakCompanion(fallback, petId);
      this.updateStatus('idle', `${petName} is ready!`);
      return fallback;
    }
  }

  arrayBufferToBase64(buffer) {
    let binary = '';
    const bytes = new Uint8Array(buffer);
    for (let i = 0; i < bytes.byteLength; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return window.btoa(binary);
  }

  base64ToInt16Array(base64) {
    const binary = window.atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new Int16Array(bytes.buffer);
  }
}

export const geminiLiveService = new GeminiLiveService();

if (typeof store.onHeroSwitch === 'function') {
  store.onHeroSwitch(() => {
    geminiLiveService.disconnect();
  });
}
