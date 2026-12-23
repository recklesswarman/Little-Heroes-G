// Rex Voice Lab: mic -> whisper.cpp -> Rex (Gemini chat) -> Piper.
// Server side lives in server/voiceLabService.js (env: WHISPER_CPP_URL, PIPER_URL, PIPER_MODE, PIPER_VOICE).
import { encodeWav, resampleMono, toMono } from './wav.js';
import { serverApiUrl, getVoiceAuthHeaders, tracedFetch } from '../services/serverApi.js';
import { getMemberAuthHeaders } from '../services/memberAuthClient.js';
import { getScrollBehavior } from '../utils/reducedMotion.js';
import { buildHeroContextPayload } from '../../shared/heroContextPayload.js';
import { resolvePetPersona } from '../../shared/petPersonas.js';
import { PETS_DATABASE } from '../data/petsData.js';
import { getCompanionCopy } from '../utils/userCopy.js';

const STATE_STORAGE_KEY = 'little_heroes_adventure_master_v10';

const $ = id => document.getElementById(id);
const history = [];
let mediaStream = null;
let recorder = null;
let chunks = [];
let busy = false;
let startingRecording = false;
let cancelPendingStart = false;
let pointerActive = false;
let lastPointerStopAt = 0;

function setDot(id, ok) {
  const dot = $(id);
  if (dot) {
    dot.classList.toggle('ok', ok === true);
    dot.classList.toggle('bad', ok === false);
  }
  const stateEl = $(id.replace(/-dot$/, '-state'));
  if (stateEl) {
    stateEl.textContent = ok === true ? 'Online' : ok === false ? 'Offline' : 'Checking';
  }
}

async function checkStatus() {
  setDot('whisper-dot', null);
  setDot('piper-dot', null);
  try {
    const authHeaders = await getVoiceAuthHeaders();
    const r = await tracedFetch(serverApiUrl('/api/voice/status'), { headers: authHeaders });
    if (!r.ok) {
      setDot('whisper-dot', false);
      setDot('piper-dot', false);
      $('whisper-url').textContent = (r.status === 401 || r.status === 403) ? '(sign in to your household)' : `(${r.status})`;
      $('piper-url').textContent = '';
      return;
    }
    const s = await r.json();
    setDot('whisper-dot', Boolean(s.whisper?.reachable));
    setDot('piper-dot', Boolean(s.piper?.reachable));
    $('whisper-url').textContent = s.whisper?.url || '';
    $('piper-url').textContent = s.piper?.url || '';
  } catch {
    setDot('whisper-dot', false);
    setDot('piper-dot', false);
    $('whisper-url').textContent = '(app server not reachable)';
    $('piper-url').textContent = '';
  }
}

function addMessage(who, text, note = '') {
  const log = $('log');
  if (log.firstElementChild?.tagName === 'P') {
    if (typeof log.firstElementChild.remove === 'function') {
      log.firstElementChild.remove();
    } else if (typeof log.removeChild === 'function') {
      log.removeChild(log.firstElementChild);
    } else {
      log.innerHTML = '';
    }
  }
  const div = document.createElement('div');
  div.className = `msg ${who}`;
  div.textContent = text;
  if (note) {
    const small = document.createElement('small');
    small.textContent = note;
    div.appendChild(small);
  }
  log.appendChild(div);
  div.scrollIntoView({ behavior: getScrollBehavior(), block: 'end' });
  return div;
}

// Server errors can be long JSON blobs; keep the chat bubble readable.
const shortError = err => String(err?.message || err).replace(/\s+/g, ' ').slice(0, 160);

const secs = ms => `${(ms / 1000).toFixed(1)}s`;

async function blobToWav(blob) {
  const ctx = new window.AudioContext();
  try {
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    const mono = resampleMono(toMono(decoded), decoded.sampleRate, 16000);
    return new Blob([encodeWav(mono, 16000)], { type: 'audio/wav' });
  } finally {
    ctx.close?.();
  }
}

async function transcribe(wavBlob) {
  const authHeaders = await getVoiceAuthHeaders();
  const r = await tracedFetch(serverApiUrl('/api/voice/stt'), { method: 'POST', headers: { 'Content-Type': 'audio/wav', ...authHeaders }, body: wavBlob });
  const json = await r.json().catch(() => ({}));
  if (!r.ok || !json.ok) throw new Error(json.error || `Speech-to-text failed (${r.status})`);
  return json.text || '';
}

function resolveVoiceLabCompanion(petId, parsed = null) {
  const idStr = String(petId || '').trim();
  const lower = idStr.toLowerCase();

  const customLists = [parsed?.customPets, parsed?.pets].filter(Array.isArray);
  for (const list of customLists) {
    const customMatch = list.find(
      (p) => p && typeof p === 'object' && p.isCustom === true && String(p.id) === idStr
    );
    if (customMatch) {
      return getCompanionCopy(customMatch);
    }
  }

  const catalogMatch = PETS_DATABASE.find(
    (p) => String(p.id) === idStr || (p.key && p.key.toLowerCase() === lower)
  );
  if (catalogMatch) {
    return getCompanionCopy(catalogMatch);
  }

  const persona = resolvePetPersona(idStr);
  const personaCatalogMatch = PETS_DATABASE.find((p) => String(p.id) === String(persona.id));
  return getCompanionCopy({
    id: persona.id,
    name: persona.name,
    shortName: persona.shortName,
    emoji: personaCatalogMatch?.emoji
  });
}

export function readVoiceLabHeroContext(storage = globalThis.localStorage) {
  const defaultFallback = () => ({
    petId: 'rex',
    childName: 'Little Hero',
    companion: resolveVoiceLabCompanion('rex'),
    heroContext: buildHeroContextPayload()
  });

  if (!storage || typeof storage.getItem !== 'function') {
    return defaultFallback();
  }

  let parsed;
  try {
    const raw = storage.getItem(STATE_STORAGE_KEY);
    if (!raw || typeof raw !== 'string') {
      return defaultFallback();
    }
    parsed = JSON.parse(raw);
  } catch {
    return defaultFallback();
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return defaultFallback();
  }

  const heroes = Array.isArray(parsed.heroes) ? parsed.heroes : [];
  const selectedObj = parsed.selectedHero && typeof parsed.selectedHero === 'object' ? parsed.selectedHero : null;
  const selectedId = selectedObj?.id ?? parsed.selectedHeroId ?? null;
  const matchedHero = selectedId ? heroes.find((h) => h && typeof h === 'object' && h.id === selectedId) : null;
  const activeHero = (matchedHero && selectedObj)
    ? { ...selectedObj, ...matchedHero }
    : (matchedHero || selectedObj || heroes.find((h) => h && typeof h === 'object') || null);

  const rawPetId = activeHero?.activePetId ?? parsed.activePetId;
  const petId = (rawPetId !== undefined && rawPetId !== null && String(rawPetId).trim())
    ? String(rawPetId).trim()
    : 'rex';
  const parentSettings = parsed.parentSettings && typeof parsed.parentSettings === 'object'
    ? parsed.parentSettings
    : null;

  const heroContext = buildHeroContextPayload({
    hero: activeHero,
    parentSettings
  });

  return {
    petId,
    childName: heroContext.childName || 'Little Hero',
    companion: resolveVoiceLabCompanion(petId, parsed),
    heroContext
  };
}

export function hydrateVoiceLabCompanionUi(storage = globalThis.localStorage) {
  const { companion } = readVoiceLabHeroContext(storage);
  if (typeof document === 'undefined') return companion;

  document.title = `${companion.shortName} Voice Lab`;
  const heading = $('voice-lab-heading');
  if (heading) heading.textContent = `${companion.emoji} ${companion.shortName} Voice Lab`;
  const subtitle = $('voice-lab-subtitle');
  if (subtitle) {
    subtitle.textContent = `Test page for an offline voice chat. Your speech goes to whisper.cpp on the Pi, ${companion.shortName} answers through the normal companion chat, and Piper reads the answer out loud.`;
  }
  const talkBtn = $('talk-btn');
  if (talkBtn && !talkBtn.classList?.contains('recording')) {
    talkBtn.textContent = `Hold to talk to ${companion.shortName}`;
  }
  const textInputLabel = $('text-input-label');
  if (textInputLabel) textInputLabel.textContent = `Type a message to ${companion.shortName}`;
  const textInput = $('text-input');
  if (textInput) textInput.placeholder = `Or type to ${companion.shortName} (skips whisper.cpp)`;
  return companion;
}

async function askCompanion(message) {
  const { headers, householdCode } = await getMemberAuthHeaders({ 'Content-Type': 'application/json' });
  const { petId, childName, companion, heroContext } = readVoiceLabHeroContext();
  const r = await tracedFetch(serverApiUrl('/api/gemini/chat'), {
    method: 'POST',
    headers,
    body: JSON.stringify({
      message,
      history: history.slice(-8),
      petId,
      speedMode: 'fast',
      childName,
      heroContext,
      ...(householdCode ? { householdCode } : {})
    })
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok || !json.reply) throw new Error(json.error || `${companion.shortName} chat failed (${r.status})`);
  return { reply: json.reply, companion };
}

async function speak(text) {
  const authHeaders = await getVoiceAuthHeaders();
  const r = await tracedFetch(serverApiUrl('/api/voice/tts'), { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ text }) });
  if (!r.ok) {
    const json = await r.json().catch(() => ({}));
    throw new Error(json.error || `Piper failed (${r.status})`);
  }
  const url = URL.createObjectURL(await r.blob());
  const audio = new Audio(url);
  audio.addEventListener('ended', () => URL.revokeObjectURL(url));
  await audio.play();
}

function speakWithBrowser(text) {
  if (!('speechSynthesis' in window)) return false;
  const u = new SpeechSynthesisUtterance(text);
  u.rate = 1.05;
  u.pitch = 1.2;
  speechSynthesis.speak(u);
  return true;
}

async function runTurn({ wavBlob = null, typed = '' }) {
  if (busy) return;
  busy = true;
  $('talk-btn').disabled = true;
  $('send-btn').disabled = true;
  try {
    let message = typed.trim();
    let sttNote = 'typed';
    if (wavBlob) {
      const t0 = performance.now();
      message = await transcribe(wavBlob);
      sttNote = `whisper.cpp ${secs(performance.now() - t0)}`;
    }
    if (!message) {
      addMessage('kid', '(nothing heard)', sttNote);
      return;
    }
    addMessage('kid', message, sttNote);
    history.push({ role: 'user', text: message });

    const t1 = performance.now();
    const { reply, companion } = await askCompanion(message);
    const chatMs = performance.now() - t1;
    history.push({ role: 'model', text: reply });
    const bubble = addMessage('rex', reply, `${companion.shortName} ${secs(chatMs)}`);

    const t2 = performance.now();
    try {
      await speak(reply);
      bubble.querySelector('small').textContent += ` · Piper ${secs(performance.now() - t2)}`;
    } catch (err) {
      const usedBrowser = $('browser-voice-fallback').checked && speakWithBrowser(reply);
      bubble.querySelector('small').textContent += ` · Piper failed (${shortError(err)})${usedBrowser ? ', used browser voice' : ''}`;
    }
  } catch (err) {
    addMessage('rex', `Oops: ${shortError(err)}`);
  } finally {
    busy = false;
    $('talk-btn').disabled = false;
    $('send-btn').disabled = false;
  }
}

async function startRecording({ toggleMode = false } = {}) {
  if (busy || recorder || startingRecording) return;
  startingRecording = true;
  cancelPendingStart = false;
  try {
    mediaStream = mediaStream || await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (err) {
    addMessage('rex', `Microphone blocked: ${err.message}`);
    return;
  } finally {
    startingRecording = false;
  }
  if (cancelPendingStart) return;
  chunks = [];
  recorder = new MediaRecorder(mediaStream);
  recorder.addEventListener('dataavailable', e => e.data.size && chunks.push(e.data));
  recorder.addEventListener('stop', async () => {
    const blob = new Blob(chunks, { type: recorder?.mimeType || 'audio/webm' });
    recorder = null;
    const talkBtn = $('talk-btn');
    talkBtn.classList.remove('recording');
    talkBtn.setAttribute('aria-pressed', 'false');
    const { companion } = readVoiceLabHeroContext();
    talkBtn.textContent = `Hold to talk to ${companion.shortName}`;
    if (blob.size < 2000) return; // tap without speech
    try {
      await runTurn({ wavBlob: await blobToWav(blob) });
    } catch (err) {
      addMessage('rex', `Couldn't read that recording: ${err.message}`);
    }
  });
  recorder.start();
  // whisper.cpp on the Pi takes ~5 s per short clip; keep clips under ~10 s.
  const thisRecorder = recorder;
  setTimeout(() => { if (recorder === thisRecorder) stopRecording(); }, 10_000);
  const talkBtn = $('talk-btn');
  talkBtn.classList.add('recording');
  talkBtn.setAttribute('aria-pressed', 'true');
  talkBtn.textContent = toggleMode ? 'Listening… press again to stop' : 'Listening… let go when done';
}

function stopRecording() {
  if (startingRecording) {
    cancelPendingStart = true;
    return;
  }
  if (recorder && recorder.state === 'recording') recorder.stop();
}

function toggleRecording() {
  if (recorder || startingRecording) {
    stopRecording();
  } else {
    startRecording({ toggleMode: true });
  }
}

function init() {
  hydrateVoiceLabCompanionUi();
  const micAvailable = window.isSecureContext && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined';
  if (!micAvailable) {
    $('secure-warning').hidden = false;
    $('talk-btn').disabled = true;
  }
  const talk = $('talk-btn');
  talk.setAttribute('aria-pressed', 'false');
  talk.addEventListener('pointerdown', e => {
    if (talk.disabled) return;
    if (e.button !== undefined && e.button !== 0) return;
    pointerActive = true;
    startRecording({ toggleMode: false });
  });
  const endPointerRecording = () => {
    if (!pointerActive) return;
    pointerActive = false;
    lastPointerStopAt = Date.now();
    stopRecording();
  };
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(evt => talk.addEventListener(evt, endPointerRecording));
  talk.addEventListener('keydown', e => {
    if (talk.disabled) return;
    if (e.key === ' ' || e.key === 'Spacebar' || e.key === 'Enter') {
      e.preventDefault();
      if (e.repeat) return;
      toggleRecording();
    } else if (e.key === 'Escape' && (recorder || startingRecording)) {
      e.preventDefault();
      stopRecording();
    }
  });
  talk.addEventListener('click', () => {
    if (talk.disabled) return;
    if (Date.now() - lastPointerStopAt < 400) return;
    toggleRecording();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && (recorder || startingRecording)) {
      e.preventDefault();
      stopRecording();
    }
  });

  const fileInput = $('file-input');
  $('file-upload-btn')?.addEventListener('click', () => fileInput?.click());
  fileInput.addEventListener('change', async e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      await runTurn({ wavBlob: await blobToWav(file) });
    } catch (err) {
      addMessage('rex', `Couldn't read that file: ${err.message}`);
    }
  });
  const send = () => {
    const text = $('text-input').value;
    $('text-input').value = '';
    if (text.trim()) runTurn({ typed: text });
  };
  $('send-btn').addEventListener('click', send);
  $('text-input').addEventListener('keydown', e => e.key === 'Enter' && send());
  $('recheck-btn').addEventListener('click', checkStatus);
  $('piper-test-btn').addEventListener('click', async () => {
    const { companion } = readVoiceLabHeroContext();
    const line = `Hi! I'm ${companion.shortName}. This is my Piper voice.`;
    const t0 = performance.now();
    try {
      await speak(line);
      addMessage('rex', line, `Piper ${secs(performance.now() - t0)}`);
    } catch (err) {
      addMessage('rex', `Piper test failed: ${shortError(err)}`);
    }
  });
  checkStatus();
}

if (typeof document !== 'undefined' && $('talk-btn')) {
  init();
}
