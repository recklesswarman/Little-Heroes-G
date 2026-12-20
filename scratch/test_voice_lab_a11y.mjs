// Automated accessibility tests for Rex Voice Lab (voice-lab.html + src/voiceLab/main.js).
// Verifies WCAG 2.2 SC 2.1.1 (Keyboard), 4.1.2 (Name, Role, Value), 1.4.3 (Contrast Minimum),
// 1.4.1 (Use of Color), 1.3.1 (Info and Relationships), and 4.1.3 (Status Messages).
// Run: node scratch/test_voice_lab_a11y.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(repoRoot, 'voice-lab.html'), 'utf8');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function parseHexColor(raw) {
  const hex = raw.trim().replace(/^#/, '');
  if (hex.length === 3) {
    return [0, 1, 2].map((i) => parseInt(hex[i] + hex[i], 16));
  }
  if (hex.length === 6) {
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
  }
  throw new Error(`Unsupported hex color: ${raw}`);
}

function relativeLuminance([r, g, b]) {
  const [rs, gs, bs] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

function contrastRatio(hex1, hex2) {
  const l1 = relativeLuminance(parseHexColor(hex1));
  const l2 = relativeLuminance(parseHexColor(hex2));
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

console.log('\n🧪 Running Voice Lab Accessibility Tests...\n');

// ---------------------------------------------------------------------------
// 1. Static markup & CSS checks on voice-lab.html
// ---------------------------------------------------------------------------

await test('voice-lab.html #talk-btn has type="button" and aria-pressed="false"', () => {
  const match = html.match(/<button\b[^>]*id="talk-btn"[^>]*>/i);
  assert.ok(match, 'Expected #talk-btn button element');
  const tag = match[0];
  assert.match(tag, /\btype="button"/i, '#talk-btn must declare type="button"');
  assert.match(tag, /\baria-pressed="false"/i, '#talk-btn must declare aria-pressed="false"');
});

await test('voice-lab.html #talk-btn.recording meets WCAG 2.2 AA contrast (>= 4.5:1)', () => {
  const ruleMatch = html.match(/#talk-btn\.recording\s*\{([^}]+)\}/);
  assert.ok(ruleMatch, 'Expected #talk-btn.recording CSS rule');
  const body = ruleMatch[1];
  const bgMatch = body.match(/background(?:-color)?\s*:\s*(#[0-9a-fA-F]{3,6})/);
  const fgMatch = body.match(/(?:^|[;\s])color\s*:\s*(#[0-9a-fA-F]{3,6})/);
  assert.ok(bgMatch, `Expected literal hex background in #talk-btn.recording, got: ${body}`);
  assert.ok(fgMatch, `Expected literal hex color in #talk-btn.recording, got: ${body}`);
  const ratio = contrastRatio(bgMatch[1], fgMatch[1]);
  assert.ok(
    ratio >= 4.5,
    `#talk-btn.recording contrast (${fgMatch[1]} on ${bgMatch[1]}) must be >= 4.5:1, got ${ratio.toFixed(2)}:1`
  );
});

await test('voice-lab.html service dots are aria-hidden, have distinct non-color shapes, and paired state text', () => {
  const whisperDot = html.match(/<span\b[^>]*id="whisper-dot"[^>]*>/i);
  const piperDot = html.match(/<span\b[^>]*id="piper-dot"[^>]*>/i);
  assert.ok(whisperDot, 'Expected #whisper-dot');
  assert.ok(piperDot, 'Expected #piper-dot');
  assert.match(whisperDot[0], /\baria-hidden="true"/i, '#whisper-dot must be aria-hidden="true"');
  assert.match(piperDot[0], /\baria-hidden="true"/i, '#piper-dot must be aria-hidden="true"');

  assert.match(html, /id="whisper-state"[^>]*>Checking</, 'Expected visible #whisper-state label');
  assert.match(html, /id="piper-state"[^>]*>Checking</, 'Expected visible #piper-state label');

  const dotBase = html.match(/\.dot\s*\{([^}]+)\}/)?.[1] || '';
  const dotOk = html.match(/\.dot\.ok\s*\{([^}]+)\}/)?.[1] || '';
  const dotBad = html.match(/\.dot\.bad\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(dotBase, /border:[^;]*dashed/, 'Checking .dot should have a dashed border shape cue');
  assert.match(dotOk, /border:[^;]*solid/, 'Online .dot.ok should have a solid border/fill shape cue');
  assert.ok(
    /transform:\s*rotate\(/i.test(dotBad) || /border-radius:\s*2px/i.test(dotBad),
    'Offline .dot.bad should have a distinct non-circle shape cue'
  );
});

await test('voice-lab.html defines ARIA live regions on #status (without #recheck-btn), #secure-warning, and #log', () => {
  const statusOpen = html.match(/<div\b[^>]*id="status"[^>]*>/i);
  assert.ok(statusOpen, 'Expected #status container');
  assert.match(statusOpen[0], /\brole="status"/i, '#status must have role="status"');
  assert.match(statusOpen[0], /\baria-live="polite"/i, '#status must have aria-live="polite"');

  const statusBlock = html.match(/<div\b[^>]*id="status"[^>]*>([\s\S]*?)<\/div>/i);
  assert.ok(statusBlock, 'Expected closing </div> for #status');
  assert.ok(
    !statusBlock[1].includes('id="recheck-btn"'),
    '#recheck-btn must stay outside the #status live region'
  );
  assert.match(html, /<button\b[^>]*id="recheck-btn"[^>]*>/i, '#recheck-btn must still exist on the page');

  const warnOpen = html.match(/<p\b[^>]*id="secure-warning"[^>]*>/i);
  assert.ok(warnOpen, 'Expected #secure-warning');
  assert.match(warnOpen[0], /\brole="alert"/i, '#secure-warning must have role="alert"');

  const logOpen = html.match(/<div\b[^>]*id="log"[^>]*>/i);
  assert.ok(logOpen, 'Expected #log container');
  assert.match(logOpen[0], /\brole="log"/i, '#log must have role="log"');
  assert.match(logOpen[0], /\baria-live="polite"/i, '#log must have aria-live="polite"');
  assert.match(logOpen[0], /\baria-relevant="additions text"/i, '#log must have aria-relevant="additions text"');
});

// ---------------------------------------------------------------------------
// 2. Runtime behavior checks for src/voiceLab/main.js
// ---------------------------------------------------------------------------

class MiniElement {
  constructor(tagName, id = '') {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.attributes = new Map();
    this.classes = new Set();
    this.listeners = new Map();
    this.children = [];
    this.parentNode = null;
    this.textContent = '';
    this.value = '';
    this.disabled = false;
    this.hidden = false;
    this.checked = true;
    this._innerHTMLWrites = 0;
    this.classList = {
      add: (...cls) => cls.forEach((c) => this.classes.add(c)),
      remove: (...cls) => cls.forEach((c) => this.classes.delete(c)),
      contains: (c) => this.classes.has(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (this.classes.has(c)) this.classes.delete(c);
          else this.classes.add(c);
        } else if (force) {
          this.classes.add(c);
        } else {
          this.classes.delete(c);
        }
      },
    };
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  set innerHTML(val) {
    this._innerHTMLWrites++;
    if (val === '') this.children = [];
  }
  get innerHTML() {
    return '';
  }
  setAttribute(name, val) {
    this.attributes.set(name, String(val));
  }
  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }
  appendChild(child) {
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
    return child;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  querySelector(sel) {
    if (sel === 'small') return this.children.find((c) => c.tagName === 'SMALL') || null;
    return null;
  }
  scrollIntoView() {}
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  dispatch(type, event = {}) {
    let prevented = false;
    const evt = {
      type,
      target: this,
      preventDefault() {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
      ...event,
    };
    for (const fn of this.listeners.get(type) || []) {
      fn(evt);
    }
    return evt;
  }
}

const byId = new Map();
function makeEl(tag, id) {
  const el = new MiniElement(tag, id);
  byId.set(id, el);
  return el;
}

const whisperDot = makeEl('span', 'whisper-dot');
const piperDot = makeEl('span', 'piper-dot');
const whisperState = makeEl('span', 'whisper-state');
whisperState.textContent = 'Checking';
const piperState = makeEl('span', 'piper-state');
piperState.textContent = 'Checking';
const whisperUrl = makeEl('span', 'whisper-url');
const piperUrl = makeEl('span', 'piper-url');
const recheckBtn = makeEl('button', 'recheck-btn');
const secureWarning = makeEl('p', 'secure-warning');
secureWarning.hidden = true;
const talkBtn = makeEl('button', 'talk-btn');
talkBtn.setAttribute('aria-pressed', 'false');
talkBtn.textContent = 'Hold to talk to Rex';
const fileInput = makeEl('input', 'file-input');
const textInput = makeEl('input', 'text-input');
const sendBtn = makeEl('button', 'send-btn');
const piperTestBtn = makeEl('button', 'piper-test-btn');
const browserFallback = makeEl('input', 'browser-voice-fallback');
const logEl = makeEl('div', 'log');
const placeholderP = new MiniElement('p');
placeholderP.textContent = 'Conversation shows up here, with how long each step took.';
logEl.appendChild(placeholderP);

const docListeners = new Map();
globalThis.document = {
  getElementById: (id) => byId.get(id) || null,
  createElement: (tag) => new MiniElement(tag),
  addEventListener: (type, fn) => {
    if (!docListeners.has(type)) docListeners.set(type, []);
    docListeners.get(type).push(fn);
  },
  dispatch(type, event = {}) {
    let prevented = false;
    const evt = {
      type,
      preventDefault() {
        prevented = true;
      },
      get defaultPrevented() {
        return prevented;
      },
      ...event,
    };
    for (const fn of docListeners.get(type) || []) fn(evt);
    return evt;
  },
};

globalThis.window = {
  isSecureContext: true,
  location: { hostname: 'localhost', origin: 'http://localhost:3000' },
  matchMedia: () => ({ matches: false }),
};

let getUserMediaCalls = 0;
Object.defineProperty(globalThis, 'navigator', {
  configurable: true,
  value: {
    mediaDevices: {
      async getUserMedia() {
        getUserMediaCalls++;
        return { fakeStream: true };
      },
    },
  },
});

const recorderInstances = [];
let nextBlobBytes = 500; // < 2000 so stop handler does not invoke AudioContext/STT
class FakeMediaRecorder {
  constructor(stream) {
    this.stream = stream;
    this.mimeType = 'audio/webm';
    this.state = 'inactive';
    this.listeners = new Map();
    recorderInstances.push(this);
  }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    if (this.state !== 'recording') return;
    this.state = 'inactive';
    const data = new Uint8Array(nextBlobBytes);
    for (const fn of this.listeners.get('dataavailable') || []) {
      fn({ data: new Blob([data], { type: this.mimeType }) });
    }
    for (const fn of this.listeners.get('stop') || []) {
      fn();
    }
  }
}
globalThis.MediaRecorder = FakeMediaRecorder;

// Track scheduled 10-second auto-stop timers so we can fire them deterministically.
const scheduledTimers = [];
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms, ...args) => {
  if (ms === 10_000) {
    const entry = { fn, ms, args, fired: false };
    scheduledTimers.push(entry);
    return scheduledTimers.length;
  }
  return realSetTimeout(fn, ms, ...args);
};

let fetchMode = 'mixed';
let sttCalls = 0;
globalThis.fetch = async (url) => {
  const s = String(url);
  if (s.includes('/api/voice/status')) {
    if (fetchMode === 'error') throw new Error('offline');
    if (fetchMode === 'mixed') {
      return {
        ok: true,
        json: async () => ({
          whisper: { reachable: true, url: 'http://127.0.0.1:8178' },
          piper: { reachable: false, url: 'http://127.0.0.1:5000' },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        whisper: { reachable: true, url: 'http://127.0.0.1:8178' },
        piper: { reachable: true, url: 'http://127.0.0.1:5000' },
      }),
    };
  }
  if (s.includes('/api/voice/stt')) {
    sttCalls++;
    return { ok: true, json: async () => ({ ok: true, text: 'hi rex' }) };
  }
  if (s.includes('/api/voice/tts')) {
    return { ok: false, status: 503, json: async () => ({ error: 'Piper offline' }) };
  }
  throw new Error(`Unexpected fetch URL: ${s}`);
};

const flushMicrotasks = () => new Promise((r) => realSetTimeout(r, 0));

// Import src/voiceLab/main.js -> runs init() against the mock DOM above
await import('../src/voiceLab/main.js');
await flushMicrotasks();

await test('checkStatus() writes Online / Offline / Checking into visible state spans including error fallback', async () => {
  assert.equal(whisperState.textContent, 'Online');
  assert.equal(piperState.textContent, 'Offline');
  assert.equal(whisperDot.classList.contains('ok'), true);
  assert.equal(piperDot.classList.contains('bad'), true);
  assert.equal(whisperUrl.textContent, 'http://127.0.0.1:8178');
  assert.equal(piperUrl.textContent, 'http://127.0.0.1:5000');

  // Trigger network failure fallback via #recheck-btn
  fetchMode = 'error';
  recheckBtn.dispatch('click');
  assert.equal(whisperState.textContent, 'Checking', 'State text resets to Checking while rechecking');
  assert.equal(piperState.textContent, 'Checking', 'State text resets to Checking while rechecking');
  await flushMicrotasks();
  assert.equal(whisperState.textContent, 'Offline');
  assert.equal(piperState.textContent, 'Offline');
  assert.equal(whisperUrl.textContent, '(app server not reachable)');
});

await test('Space and Enter toggle recording, sync aria-pressed, and ignore auto-repeat keydown', async () => {
  const startCount = recorderInstances.length;

  // Space starts recording
  const spaceStart = talkBtn.dispatch('keydown', { key: ' ', repeat: false });
  assert.equal(spaceStart.defaultPrevented, true, 'Space keydown should call preventDefault()');
  await flushMicrotasks();
  assert.equal(recorderInstances.length, startCount + 1, 'Space should start a MediaRecorder');
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(talkBtn.classList.contains('recording'), true);

  // Auto-repeat Space must be ignored (does not stop recording)
  talkBtn.dispatch('keydown', { key: ' ', repeat: true });
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true', 'Auto-repeat Space must not stop recording');
  assert.equal(recorderInstances.at(-1).state, 'recording');

  // pointerleave while keyboard-toggled must NOT cancel recording
  talkBtn.dispatch('pointerleave');
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true', 'pointerleave must not stop keyboard recording');
  assert.equal(recorderInstances.at(-1).state, 'recording');

  // Space again stops recording
  talkBtn.dispatch('keydown', { key: ' ', repeat: false });
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(talkBtn.classList.contains('recording'), false);
  assert.equal(talkBtn.textContent, 'Hold to talk to Rex');
  assert.equal(sttCalls, 0, 'Short tap (< 2000 bytes) must still skip STT while resetting aria-pressed');

  // Enter starts and stops recording
  const enterStart = talkBtn.dispatch('keydown', { key: 'Enter', repeat: false });
  assert.equal(enterStart.defaultPrevented, true, 'Enter keydown should call preventDefault()');
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(recorderInstances.at(-1).state, 'recording');

  // Auto-repeat Enter ignored
  talkBtn.dispatch('keydown', { key: 'Enter', repeat: true });
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');

  // Enter stops recording
  talkBtn.dispatch('keydown', { key: 'Enter', repeat: false });
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(talkBtn.classList.contains('recording'), false);
});

await test('Escape stops active recording and resets aria-pressed', async () => {
  talkBtn.dispatch('keydown', { key: 'Enter', repeat: false });
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');

  const escEvt = document.dispatch('keydown', { key: 'Escape' });
  assert.equal(escEvt.defaultPrevented, true);
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(talkBtn.classList.contains('recording'), false);
});

await test('Pointer push-to-talk does not block focus on pointerdown and prevents duplicate click trigger', async () => {
  const beforeCount = recorderInstances.length;
  const downEvt = talkBtn.dispatch('pointerdown', { button: 0, pointerType: 'mouse' });
  assert.equal(downEvt.defaultPrevented, false, 'pointerdown must not call preventDefault() so keyboard focus lands on #talk-btn');
  await flushMicrotasks();
  assert.equal(recorderInstances.length, beforeCount + 1);
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');

  talkBtn.dispatch('pointerup');
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');

  // Synthetic browser click immediately after pointerup must NOT restart recording
  talkBtn.dispatch('click');
  await flushMicrotasks();
  assert.equal(recorderInstances.length, beforeCount + 1, 'click right after pointerup must not re-trigger recording');
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');
});

await test('10-second auto-stop timer syncs aria-pressed back to false', async () => {
  scheduledTimers.length = 0;
  talkBtn.dispatch('keydown', { key: ' ', repeat: false });
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'true');
  assert.equal(scheduledTimers.length, 1, 'Expected 10-second auto-stop timer to be scheduled');

  scheduledTimers[0].fn();
  await flushMicrotasks();
  assert.equal(talkBtn.getAttribute('aria-pressed'), 'false');
  assert.equal(talkBtn.classList.contains('recording'), false);
  assert.equal(talkBtn.textContent, 'Hold to talk to Rex');
});

await test('addMessage() removes only the placeholder paragraph without rewriting #log innerHTML', async () => {
  assert.equal(logEl.firstElementChild, placeholderP);
  const beforeWrites = logEl._innerHTMLWrites;

  // Trigger a Piper test failure which calls addMessage('rex', ...)
  piperTestBtn.dispatch('click');
  await flushMicrotasks();

  assert.equal(logEl._innerHTMLWrites, beforeWrites, 'addMessage should remove placeholder node rather than resetting log.innerHTML');
  assert.equal(logEl.children.length, 1);
  assert.equal(logEl.children[0].tagName, 'DIV');
  assert.ok(logEl.children[0].textContent.includes('Piper test failed'));
});

globalThis.setTimeout = realSetTimeout;

console.log(`\nVOICE LAB A11Y RESULTS: ${passed} PASSED, ${failed} FAILED`);
if (failed) process.exit(1);
