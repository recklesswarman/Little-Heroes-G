// Phase 1 reading help: Read-Along matching, the three new quest games, tap-a-word meanings.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { scoreReading, normalizeWords, wordsMatch, allowedMisses } from '../src/services/readAlongService.js';
import { GRADE_LEVEL_GAMES, STANDARD_DESCRIPTIONS } from '../src/data/gradeLevelSkillsData.js';
import { ADVENTURE_GAMES } from '../src/data/learningGamesData.js';
import { WORD_WALL_PATTERN_CHECKS } from '../src/data/wordWallData.js';
import { READ_ALONG_CHALLENGES } from '../src/data/readAlongData.js';
import { cleanWord, isBlockedWord, cleanDefinition, parseDictionaryEntry, cleanKidMeaning, defineWord, clearDictionaryCache } from '../server/dictionaryService.js';
import { wrapTappableWords, attachWordHelper, showWordCard } from '../src/services/wordHelperService.js';
import { renderReadAlongPanel, attachReadAlongPanel, stopReadAlong } from '../src/views/readAlongPanel.js';
import { sensorPermissionService } from '../src/services/sensorPermissionService.js';
import { resetLocalAiStatusCache } from '../src/services/localVoiceService.js';
import { auth } from '../src/config/firebase.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (e) { failures++; console.error(`  ❌ ${name}\n     ${e.message}`); }
}
const LEVELS = ['easy', 'medium', 'hard'];

console.log('🧪 Read-Along matching');

await test('normalizes punctuation, capitals, curly quotes and number digits', () => {
  assert.deepEqual(normalizeWords('Look at me!'), ['look', 'at', 'me']);
  assert.deepEqual(normalizeWords('The dog can’t run, 3 times.'), ['the', 'dog', "can't", 'run', 'three', 'times']);
  assert.deepEqual(normalizeWords(null), []);
});
await test('word matching allows homophones and one-letter slips on longer words only', () => {
  assert.equal(wordsMatch('two', 'too'), true);
  assert.equal(wordsMatch('night', 'knight'), true);
  assert.equal(wordsMatch('brown', 'browne'), true);
  assert.equal(wordsMatch('they', 'then'), false); // short-word slips are real mistakes
  assert.equal(wordsMatch('with', 'wish'), false);
  assert.equal(wordsMatch('cat', 'cut'), false); // a real reading mistake on a short word
  assert.equal(wordsMatch('dog', 'dig'), false);
});
await test('a perfect read passes and marks every word correct', () => {
  const r = scoreReading('I see a cat.', 'I see a cat');
  assert.equal(r.passed, true); assert.equal(r.correct, 4); assert.ok(r.words.every((w) => w.status === 'correct'));
});
await test('short sentences need every word; longer ones allow a miss or two', () => {
  assert.equal(allowedMisses(3), 0); assert.equal(allowedMisses(6), 1); assert.equal(allowedMisses(10), 2);
  assert.equal(scoreReading('I am big.', 'I am bag').passed, false);
  assert.equal(scoreReading('The cat sat on the mat.', 'the cat sat on the map').passed, true);
  assert.equal(scoreReading('The brave knight rode across the bridge.', 'the brave knight').passed, false);
});
await test('extra filler words are ignored and the missed words are the ones marked', () => {
  const r = scoreReading('We like to play.', 'um we like to um play');
  assert.equal(r.passed, true);
  const miss = scoreReading('My hat is red.', 'my is red');
  assert.deepEqual(miss.words.map((w) => w.status), ['correct', 'missed', 'correct', 'correct']);
});
await test('a word said once does not count twice, and silence fails with heardAnything false', () => {
  const r = scoreReading('The cat can run.', 'the the the the');
  assert.equal(r.correct, 1);
  const silent = scoreReading('I see a cat.', '');
  assert.equal(silent.passed, false); assert.equal(silent.heardAnything, false);
});
await test('every shipped sentence passes when read perfectly', () => {
  for (const lvl of LEVELS) for (const c of READ_ALONG_CHALLENGES[lvl]) {
    assert.equal(scoreReading(c.sentence, c.sentence).passed, true, c.sentence);
  }
});

console.log('🧪 New quest games');

await test('three new games are registered once, with 3 levels each', () => {
  for (const id of ['rex_read_along', 'rex_word_wall', 'rex_number_dash']) {
    assert.equal(ADVENTURE_GAMES.filter((g) => g.id === id).length, 1, id);
    const game = GRADE_LEVEL_GAMES.find((g) => g.id === id);
    for (const lvl of LEVELS) assert.ok(game.challengesByDifficulty[lvl].length >= 12, `${id} ${lvl}`);
  }
});
await test('every challenge has a known standard, valid answer index and unique options', () => {
  for (const id of ['rex_word_wall', 'rex_number_dash', 'rex_read_along']) {
    const game = GRADE_LEVEL_GAMES.find((g) => g.id === id);
    for (const lvl of LEVELS) for (const c of game.challengesByDifficulty[lvl]) {
      assert.ok(STANDARD_DESCRIPTIONS[c.standard], `${id} ${lvl}: unknown standard ${c.standard}`);
      assert.ok(typeof c.question === 'string' && c.question.length > 3);
      if (id === 'rex_read_along') { assert.ok(c.sentence); continue; }
      assert.equal(c.options.length, 3, c.question);
      assert.equal(new Set(c.options).size, 3, `${c.question} duplicate options`);
      assert.ok(Number.isInteger(c.answer) && c.answer >= 0 && c.answer < 3, c.question);
    }
  }
});
await test('math answers are right', () => {
  const game = GRADE_LEVEL_GAMES.find((g) => g.id === 'rex_number_dash');
  for (const lvl of LEVELS) for (const c of game.challengesByDifficulty[lvl]) {
    let want;
    let m;
    if ((m = c.question.match(/^What is (\d+) plus (\d+)\?$/))) want = Number(m[1]) + Number(m[2]);
    else if ((m = c.question.match(/^What is (\d+) minus (\d+)\?$/))) want = Number(m[1]) - Number(m[2]);
    else if ((m = c.question.match(/^(\d+) plus what equals (\d+)\?$/))) want = Number(m[2]) - Number(m[1]);
    else if (c.question === 'How many dots are in the ten frame?') want = c.visual.a;
    else if ((m = c.question.match(/^There are (\d+) dots\. How many more make 10\?$/))) want = 10 - Number(m[1]);
    else if (c.question === 'What number do the blocks show?') want = c.visual.tens * 10 + c.visual.ones;
        else throw new Error(`unrecognised question: ${c.question}`);
    assert.equal(Number(c.options[c.answer]), want, c.question);
    assert.ok(c.options.every((o) => Number(o) >= 0), c.question);
    const limit = { easy: 5, medium: 10, hard: 20 }[lvl];
    const nums = (c.question.match(/\d+/g) || []).map(Number);
    assert.ok(nums.every((n) => n <= limit), `${lvl}: ${c.question} goes past ${limit}`);
  }
});
await test('word wall patterns: the right word has the pattern and no distractor does', () => {
  const { DIGRAPH_START, DIGRAPH_END, PATTERNS, CVC } = WORD_WALL_PATTERN_CHECKS;
  DIGRAPH_START.forEach(([d, word, others]) => {
    assert.ok(word.startsWith(d), word); others.forEach((o) => assert.ok(!o.startsWith(d), `${o} starts with ${d}`));
  });
  DIGRAPH_END.forEach(([d, word, others]) => {
    assert.ok(word.endsWith(d), word); others.forEach((o) => assert.ok(!o.endsWith(d), `${o} ends with ${d}`));
  });
  PATTERNS.forEach(([p, word, others]) => {
    assert.ok(word.includes(p), word); others.forEach((o) => assert.ok(!o.includes(p), `${o} contains ${p}`));
  });
  CVC.forEach(([word, others]) => { assert.equal(word.length, 3); others.forEach((o) => { assert.equal(o.length, 3); assert.notEqual(o, word); }); });
});
await test('the world adventure map lists the new games and has a read-along branch', () => {
  // The live mini-game list is every gradeAligned game (WorldAdventureMapView.js).
  for (const id of ['rex_read_along', 'rex_word_wall', 'rex_number_dash']) {
    assert.equal(GRADE_LEVEL_GAMES.find((g) => g.id === id).gradeAligned, true, id);
  }
  const src = fs.readFileSync(new URL('../src/views/WorldAdventureMapView.js', import.meta.url), 'utf8');
  assert.ok(src.includes("activeMiniGame.mode === 'read-along'") && src.includes('attachReadAlongPanel') && src.includes('stopReadAlong'));
  assert.ok(src.includes('ADVENTURE_GAMES.filter(g => g.gradeAligned)'));
});
await test('the read-along panel renders each word as an escaped button', () => {
  const html = renderReadAlongPanel({ sentence: 'I see <b>a</b> cat.' }, 'easy');
  assert.equal((html.match(/data-ra-idx=/g) || []).length, 4); // I / see / <b>a</b> / cat.
  assert.equal((html.match(/data-ra-state="idle"/g) || []).length, 4);
  assert.equal((html.match(/class="sr-only"/g) || []).length, 4);
  assert.ok(html.includes('inline-flex items-center gap-1.5'));
  assert.ok(!html.includes('<b>a</b>') && html.includes('&lt;b&gt;'));
  assert.ok(!html.includes('aria-pressed='));
  assert.ok(html.includes('id="ra-record"') && html.includes('id="ra-hear"') && html.includes('id="ra-next"'));
});
await test('read-along voice results expose non-color cues, aria-hidden icons, sr-only status, and non-sensory retry copy', async () => {
  const prevFetch = globalThis.fetch;
  const prevSpeech = globalThis.window.SpeechRecognition;
  const prevPermissions = globalThis.navigator?.permissions;
  const prevMediaDevices = globalThis.navigator?.mediaDevices;
  try {
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ tts: false, stt: false })
    });
    if (!globalThis.navigator) globalThis.navigator = {};
    globalThis.navigator.mediaDevices = { getUserMedia: async () => ({ getTracks: () => [] }) };
    globalThis.navigator.permissions = { query: async () => ({ state: 'granted' }) };
    let nextTranscript = 'The green high';
    globalThis.window.SpeechRecognition = class MockVoiceRec {
      start() {
        queueMicrotask(() => {
          this.onresult?.({ results: [[{ transcript: nextTranscript }]] });
          this.onend?.();
        });
      }
      stop() {}
    };

    const challenge = { sentence: 'The green dino jumps high!' };
    document.body.setMockHtml(renderReadAlongPanel(challenge, 'easy'));
    attachReadAlongPanel({ challenge, difficulty: 'easy' });
    await new Promise((r) => setTimeout(r, 20));

    document.getElementById('ra-record').click();
    await new Promise((r) => setTimeout(r, 30));

    const words = Array.from(document.querySelectorAll('.ra-word'));
    assert.equal(words.length, 5);

    // Heard words: solid border (no border-dashed), check icon with aria-hidden="true", sr-only ", heard", no aria-pressed
    for (const idx of [0, 1, 4]) {
      const btn = words[idx];
      assert.equal(btn.getAttribute('data-ra-state'), 'correct');
      assert.ok(!btn.className.includes('border-dashed'), `correct word ${idx} should keep solid border`);
      assert.ok(btn.innerHTML.includes('aria-hidden="true"') && btn.innerHTML.includes('>check<'), `correct word ${idx} should render check icon`);
      assert.ok(btn.innerHTML.includes('<span class="sr-only">, heard</span>'), `correct word ${idx} should expose sr-only heard status`);
      assert.equal(btn.getAttribute('aria-pressed'), null, `voice mode word ${idx} should not set aria-pressed`);
    }

    // Missed words: dashed border + dashed underline, volume_up icon with aria-hidden="true", sr-only ", needs practice", no aria-pressed
    for (const idx of [2, 3]) {
      const btn = words[idx];
      assert.equal(btn.getAttribute('data-ra-state'), 'missed');
      assert.ok(btn.className.includes('border-dashed'), `missed word ${idx} should have border-dashed`);
      assert.ok(btn.className.includes('underline') && btn.className.includes('decoration-dashed'), `missed word ${idx} should have dashed underline`);
      assert.ok(btn.innerHTML.includes('aria-hidden="true"') && btn.innerHTML.includes('>volume_up<'), `missed word ${idx} should render volume_up icon`);
      assert.ok(btn.innerHTML.includes('<span class="sr-only">, needs practice</span>'), `missed word ${idx} should expose sr-only needs practice status`);
      assert.equal(btn.getAttribute('aria-pressed'), null, `voice mode word ${idx} should not set aria-pressed`);
    }

    // Non-sensory retry copy naming missed words
    const statusText = document.getElementById('ra-status').textContent;
    assert.ok(!statusText.toLowerCase().includes('orange'), `retry status must not rely on color: ${statusText}`);
    assert.ok(statusText.includes('underlined word with a speaker icon'), `retry status should describe non-color cues: ${statusText}`);
    assert.ok(statusText.includes('(dino, jumps)'), `retry status should name missed words: ${statusText}`);
    stopReadAlong();

    // Many missed words (> 4) uses concise non-sensory practice-word wording
    const longChallenge = { sentence: 'One two three four five six seven.' };
    nextTranscript = 'one';
    document.body.setMockHtml(renderReadAlongPanel(longChallenge, 'medium'));
    attachReadAlongPanel({ challenge: longChallenge, difficulty: 'medium' });
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById('ra-record').click();
    await new Promise((r) => setTimeout(r, 30));
    const longStatus = document.getElementById('ra-status').textContent;
    assert.ok(!longStatus.toLowerCase().includes('orange'));
    assert.ok(longStatus.includes('underlined practice word with a speaker icon'), `long miss status: ${longStatus}`);
    stopReadAlong();
  } finally {
    stopReadAlong();
    globalThis.fetch = prevFetch;
    globalThis.window.SpeechRecognition = prevSpeech;
    if (globalThis.navigator) {
      globalThis.navigator.permissions = prevPermissions;
      globalThis.navigator.mediaDevices = prevMediaDevices;
    }
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();
  }
});
await test('read-along tap mode exposes aria-pressed, updates cues on tap, escapes text, and resets cleanly', async () => {
  const prevFetch = globalThis.fetch;
  const prevSpeech = globalThis.window.SpeechRecognition;
  const prevPermissions = globalThis.navigator?.permissions;
  try {
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ tts: false, stt: false })
    });
    if (!globalThis.navigator) globalThis.navigator = {};
    globalThis.navigator.permissions = { query: async () => ({ state: 'unsupported' }) };
    globalThis.window.SpeechRecognition = undefined;

    const challenge = { sentence: 'See <b>cat</b> run!' };
    document.body.setMockHtml(renderReadAlongPanel(challenge, 'easy'));
    attachReadAlongPanel({ challenge, difficulty: 'easy' });
    await new Promise((r) => setTimeout(r, 20));

    // Trigger unsupported mic card, then enter tap mode
    document.getElementById('ra-record').click();
    await new Promise((r) => setTimeout(r, 20));
    document.getElementById('ra-permission-tap-btn').click();
    await new Promise((r) => setTimeout(r, 15));

    const words = Array.from(document.querySelectorAll('.ra-word'));
    assert.equal(words.length, 3);
    assert.ok(words.every((w) => w.getAttribute('aria-pressed') === 'false'), 'all words start with aria-pressed="false" in tap mode');
    assert.ok(words[1].innerHTML.includes('&lt;b&gt;cat&lt;/b&gt;') && !words[1].innerHTML.includes('<b>cat</b>'), 'draw() escapes raw word HTML');

    // Tap first word -> pressed, correct, check icon, sr-only heard
    words[0].click();
    assert.equal(words[0].getAttribute('aria-pressed'), 'true');
    assert.equal(words[0].getAttribute('data-ra-state'), 'correct');
    assert.ok(words[0].innerHTML.includes('>check<') && words[0].innerHTML.includes('<span class="sr-only">, heard</span>'));
    assert.equal(words[1].getAttribute('aria-pressed'), 'false');

    // Start over resets state, icon, sr-only, and aria-pressed="false"
    document.getElementById('ra-record').click();
    assert.equal(words[0].getAttribute('aria-pressed'), 'false');
    assert.equal(words[0].getAttribute('data-ra-state'), 'idle');
    assert.ok(!words[0].innerHTML.includes('>check<'));
    assert.ok(words[0].innerHTML.includes('<span class="sr-only"></span>'));
  } finally {
    stopReadAlong();
    globalThis.fetch = prevFetch;
    globalThis.window.SpeechRecognition = prevSpeech;
    if (globalThis.navigator) globalThis.navigator.permissions = prevPermissions;
    sensorPermissionService.resetCache();
    resetLocalAiStatusCache();
  }
});

console.log('🧪 Tap-a-word meanings');

await test('only a single plain word is accepted; grown-up words get no definition', () => {
  assert.equal(cleanWord(' Turtle '), 'turtle'); assert.equal(cleanWord("don’t"), "don't");
  for (const bad of ['two words', 'a1', '', 'x'.repeat(30), '../etc', ['cat'], null, undefined, { a: 1 }]) assert.equal(cleanWord(bad), '', String(bad));
  assert.equal(isBlockedWord('Hell'), true); assert.equal(isBlockedWord('turtle'), false);
});
await test('Wiktionary-style senses are cleaned and the odd ones skipped', () => {
  assert.deepEqual(cleanDefinition('n\t(zoology, US) A slow reptile with a shell.'), { partOfSpeech: 'noun', definition: 'A slow reptile with a shell.' });
  assert.equal(cleanDefinition('n\t(slang) A silly person.'), null);
  assert.equal(cleanDefinition('v\tPlural of cat.'), null);
  assert.equal(cleanDefinition('adj\t(obsolete) Old word.'), null);
  const entry = parseDictionaryEntry('cat', [{ word: 'cat', defs: ['n\t(vulgar) rude.', 'n\tA small furry pet.', 'n\tA small furry pet.', 'v\tTo hoist an anchor.', 'n\tAnother.'] }]);
  assert.deepEqual(entry.meanings.map((m) => m.definition), ['A small furry pet.', 'To hoist an anchor.']);
  assert.equal(parseDictionaryEntry('cat', [{ word: 'dog', defs: ['n\tx'] }]), null);
});
await test('Gemini meanings are cleaned: no markup, no NONE, no essays', () => {
  assert.equal(cleanKidMeaning('**A turtle** is a slow animal with a shell.'), 'A turtle is a slow animal with a shell.');
  assert.equal(cleanKidMeaning('NONE'), ''); assert.equal(cleanKidMeaning('x'.repeat(200)), ''); assert.equal(cleanKidMeaning(''), '');
});
await test('definitions come from Gemini first, fall back to the dictionary, and are cached', async () => {
  clearDictionaryCache();
  let geminiCalls = 0;
  const fetchImpl = async () => ({ ok: true, status: 200, json: async () => [{ word: 'turtle', defs: ['n\tA reptile with a shell.'] }] });
  const first = await defineWord('turtle', { generate: async () => { geminiCalls++; return 'A turtle is a slow animal with a shell.'; }, fetchImpl });
  assert.equal(first.entry.meanings[0].definition, 'A turtle is a slow animal with a shell.'); assert.equal(first.entry.source, '');
  await defineWord('turtle', { generate: async () => { geminiCalls++; return 'again'; }, fetchImpl });
  assert.equal(geminiCalls, 1);
  clearDictionaryCache();
  const fallback = await defineWord('turtle', { generate: async () => { throw new Error('quota'); }, fetchImpl });
  assert.equal(fallback.entry.source, 'Wiktionary'); assert.equal(fallback.entry.meanings[0].definition, 'A reptile with a shell.');
  clearDictionaryCache();
  const down = await defineWord('turtle', { generate: async () => '', fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(down.status, 502);
});
await test('story words are wrapped as safe tappable spans', () => {
  const html = wrapTappableWords(`Rex said, "Don't <b>run</b>!" & left.`);
  assert.ok(html.includes('data-word="Don&#39;t"') || html.includes("data-word=\"Don't\"") || html.includes('data-word="Don&#039;t"'));
  assert.ok(!html.includes('<b>') && !html.includes('</b>') && html.includes('&lt;'));
  assert.equal((html.match(/lh-tap-word/g) || []).length, 7); // Rex said Don't b run b left
  assert.ok(html.includes('&amp;'));
  assert.equal(wrapTappableWords(''), '');
});
await test('the server registers the dictionary route and the story view uses tappable words', () => {
  const server = fs.readFileSync(new URL('../server.js', import.meta.url), 'utf8');
  assert.ok(server.includes("app.get('/api/dictionary/define'"));
  const view = fs.readFileSync(new URL('../src/views/BedtimeStoryView.js', import.meta.url), 'utf8');
  assert.ok(view.includes('wrapTappableWords(') && view.includes('attachWordHelper('));
});

function createWordPopoverTestDom() {
  const docListeners = new Map();
  class MockElement {
    constructor(tagName) {
      this.nodeType = 1;
      this.tagName = String(tagName || 'div').toUpperCase();
      this.className = '';
      this.children = [];
      this.parentElement = null;
      this.hidden = false;
      this._attrs = new Map();
      this._listeners = new Map();
      this._textContent = '';
    }
    get id() { return this._attrs.get('id') || ''; }
    set id(val) { this._attrs.set('id', String(val)); }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.body) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this.children.map((c) => c.textContent || '').join('');
    }
    set textContent(val) {
      this.children.forEach((c) => { if (c instanceof MockElement) c.parentElement = null; });
      this.children = [];
      this._textContent = String(val ?? '');
    }
    setAttribute(name, value) {
      if (name === 'class') this.className = String(value);
      else this._attrs.set(name, String(value));
    }
    getAttribute(name) {
      if (name === 'class') return this.className || null;
      return this._attrs.has(name) ? this._attrs.get(name) : null;
    }
    hasAttribute(name) { return this._attrs.has(name); }
    removeAttribute(name) { this._attrs.delete(name); }
    appendChild(child) {
      if (child && typeof child === 'object') {
        if (child.parentElement && typeof child.parentElement.removeChild === 'function') {
          child.parentElement.removeChild(child);
        }
        child.parentElement = this;
        this.children.push(child);
      }
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx !== -1) {
        this.children.splice(idx, 1);
        if (child && typeof child === 'object') child.parentElement = null;
      }
      return child;
    }
    replaceChildren(...nodes) {
      this.children.forEach((c) => { if (c instanceof MockElement) c.parentElement = null; });
      this.children = [];
      this._textContent = '';
      nodes.forEach((n) => this.appendChild(n));
    }
    remove() {
      if (this.parentElement) this.parentElement.removeChild(this);
      if (doc.activeElement === this || this.contains(doc.activeElement)) {
        doc.activeElement = doc.body;
      }
    }
    contains(target) {
      if (!target) return false;
      if (target === this) return true;
      for (const child of this.children) {
        if (child === target) return true;
        if (child instanceof MockElement && child.contains(target)) return true;
      }
      return false;
    }
    matches(sel) {
      if (sel.startsWith('#')) return this.id === sel.slice(1);
      if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1));
      const attrMatch = sel.match(/^\[([a-zA-Z0-9-_:]+)\]$/);
      if (attrMatch) return this._attrs.has(attrMatch[1]);
      return this.tagName.toLowerCase() === sel.toLowerCase();
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur instanceof MockElement && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) {
      for (const child of this.children) {
        if (!(child instanceof MockElement)) continue;
        if (child.matches(sel)) return child;
        const found = child.querySelector(sel);
        if (found) return found;
      }
      return null;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(evt) {
      const event = { target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...evt };
      let cur = this;
      while (cur) {
        const set = cur._listeners?.get(event.type);
        if (set) {
          for (const fn of [...set]) fn(event);
        }
        cur = cur.parentElement;
      }
      return event;
    }
    focus() {
      doc.activeElement = this;
    }
  }

  const doc = {
    body: null,
    documentElement: null,
    activeElement: null,
    createElement: (tag) => new MockElement(tag),
    createTextNode: (text) => ({ nodeType: 3, textContent: String(text ?? '') }),
    getElementById: (id) => doc.body.querySelector(`#${id}`),
    querySelector: (sel) => doc.body.querySelector(sel),
    contains: (node) => doc.body.contains(node),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docListeners.get(type)?.delete(fn);
    },
    dispatchDocumentKeydown(key, opts = {}) {
      const event = {
        type: 'keydown',
        key,
        defaultPrevented: Boolean(opts.defaultPrevented),
        preventDefault() { this.defaultPrevented = true; }
      };
      const set = docListeners.get('keydown');
      if (set) {
        for (const fn of [...set]) fn(event);
      }
      return event;
    },
    keydownListenerCount() {
      return docListeners.get('keydown')?.size || 0;
    }
  };
  doc.body = new MockElement('body');
  doc.documentElement = new MockElement('html');
  doc.activeElement = doc.body;
  return { doc, MockElement };
}

await test('wordHelperService names the dialog, cancels Space scroll, preserves focus across async load, and restores focus on Escape', async () => {
  const prevDocument = globalThis.document;
  const prevElement = globalThis.Element;
  const prevFetch = globalThis.fetch;
  const originalCurrentUserDesc = Object.getOwnPropertyDescriptor(auth, 'currentUser');
  const prevStateRaw = globalThis.localStorage?.getItem?.('little_heroes_state_v8') ?? null;
  try {
    Object.defineProperty(auth, 'currentUser', {
      configurable: true,
      value: { getIdToken: async () => 'test-member-token' }
    });
    globalThis.localStorage?.setItem?.('little_heroes_state_v8', JSON.stringify({ household: { syncCode: 'FAM-1234' } }));
    const { doc, MockElement } = createWordPopoverTestDom();
    globalThis.document = doc;
    globalThis.Element = MockElement;

    const pendingRequests = [];
    globalThis.fetch = (url) => new Promise((resolve) => {
      pendingRequests.push({ url: String(url), resolve });
    });

    const main = doc.createElement('main');
    main.id = 'main-content';
    const wordA = doc.createElement('span');
    wordA.className = 'lh-tap-word';
    wordA.setAttribute('data-word', 'comet');
    wordA.setAttribute('role', 'button');
    wordA.setAttribute('tabindex', '0');
    wordA.textContent = 'comet';

    const wordB = doc.createElement('span');
    wordB.className = 'lh-tap-word';
    wordB.setAttribute('data-word', 'nebula');
    wordB.setAttribute('role', 'button');
    wordB.setAttribute('tabindex', '0');
    wordB.textContent = 'nebula';

    main.appendChild(wordA);
    main.appendChild(wordB);
    doc.body.appendChild(main);
    attachWordHelper(main);

    // 1. Space keydown prevents default scrolling and opens a named, focused dialog
    wordA.focus();
    const spaceEvent = wordA.dispatchEvent({ type: 'keydown', key: ' ' });
    assert.equal(spaceEvent.defaultPrevented, true, 'Space keydown must call e.preventDefault()');

    const card1 = doc.getElementById('lh-word-popover');
    assert.ok(card1, 'popover dialog should mount on document.body');
    assert.equal(card1.getAttribute('role'), 'dialog');
    assert.equal(card1.getAttribute('aria-labelledby'), 'lh-word-popover-title');
    assert.equal(card1.getAttribute('tabindex'), '-1');
    const titleEl = doc.getElementById('lh-word-popover-title');
    assert.ok(titleEl && titleEl.textContent === 'comet', 'aria-labelledby target must contain the word title');
    assert.equal(doc.activeElement, card1, 'opening the popover must move focus into the dialog');
    assert.equal(doc.keydownListenerCount(), 1, 'one document keydown listener should be attached');

    // 2. Focus [data-word-say] before async lookups finish and verify it survives resolution
    const sayBtn1 = card1.querySelector('[data-word-say]');
    const closeBtn1 = card1.querySelector('[data-word-close]');
    assert.ok(sayBtn1 && closeBtn1, 'header action buttons must exist immediately on open');
    sayBtn1.focus();
    assert.equal(doc.activeElement, sayBtn1);

    await new Promise((r) => setTimeout(r, 0));
    assert.equal(pendingRequests.length, 2, 'dictionary and phonics lookups should be in flight');
    for (const req of pendingRequests.splice(0)) {
      if (req.url.includes('/api/dictionary/define')) {
        req.resolve({
          ok: true,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            word: 'comet',
            phonetic: '/ˈkɒm.ɪt/',
            meanings: [{ partOfSpeech: 'noun', definition: 'An icy visitor from outer space.' }],
            source: 'Wiktionary'
          })
        });
      } else {
        req.resolve({
          ok: true,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            syllables: 2,
            sounds: ['k', 'o', 'm', 'i', 't'],
            parts: [{ letters: 'com', sound: 'kom' }, { letters: 'et', sound: 'it' }]
          })
        });
      }
    }
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(card1.querySelector('[data-word-say]'), sayBtn1, '[data-word-say] must not be recreated on load');
    assert.equal(card1.querySelector('[data-word-close]'), closeBtn1, '[data-word-close] must not be recreated on load');
    assert.equal(doc.activeElement, sayBtn1, 'focus on [data-word-say] must persist after async lookup resolves');
    assert.ok(card1.textContent.includes('An icy visitor from outer space.'), 'resolved definition should render');
    assert.ok(card1.textContent.includes('/ˈkɒm.ɪt/'), 'resolved phonetic should render');

    // 3. Escape with defaultPrevented=true (e.g. stacked modal handled it) must NOT close the popover
    doc.dispatchDocumentKeydown('Escape', { defaultPrevented: true });
    assert.equal(doc.getElementById('lh-word-popover'), card1, 'defaultPrevented Escape must leave popover open');

    // 4. Opening a second word while open must tear down prior Escape listener without restoring focus to wordA
    let wordAFocusCount = 0;
    const origWordAFocus = wordA.focus.bind(wordA);
    wordA.focus = () => { wordAFocusCount++; origWordAFocus(); };

    const card2Promise = showWordCard('nebula', wordB);
    const card2 = doc.getElementById('lh-word-popover');
    assert.ok(card2 && card2 !== card1, 'second word should replace the popover');
    assert.equal(wordAFocusCount, 0, 'opening a second word must not bounce focus back to the first word');
    assert.equal(doc.keydownListenerCount(), 1, 'prior Escape listener must be removed before attaching the new one');
    assert.equal(doc.activeElement, card2, 'focus must move to the newly opened second popover');

    // Focus [data-word-close] while second lookup is in flight and verify it survives resolution
    const closeBtn2 = card2.querySelector('[data-word-close]');
    closeBtn2.focus();
    await new Promise((r) => setTimeout(r, 0));
    for (const req of pendingRequests.splice(0)) {
      req.resolve({
        ok: true,
        headers: { get: () => 'application/json' },
        json: async () => (req.url.includes('/api/dictionary/define')
          ? { ok: true, word: 'nebula', phonetic: '/ˈnɛb.jʊ.lə/', meanings: [{ partOfSpeech: 'noun', definition: 'A giant glowing cloud of stardust.' }] }
          : { ok: true, syllables: 3, sounds: ['n', 'e', 'b'], parts: [{ letters: 'neb', sound: 'neb' }] })
      });
    }
    await card2Promise;
    assert.equal(card2.querySelector('[data-word-close]'), closeBtn2, '[data-word-close] must not be recreated on load');
    assert.equal(doc.activeElement, closeBtn2, 'focus on [data-word-close] must persist after async lookup resolves');

    // 5. Pressing Escape closes the dialog, cleans up the listener, and restores focus to wordB
    const escEvent = doc.dispatchDocumentKeydown('Escape');
    assert.equal(escEvent.defaultPrevented, true, 'Escape should call preventDefault() when closing popover');
    assert.equal(doc.getElementById('lh-word-popover'), null, 'Escape must remove the popover');
    assert.equal(doc.keydownListenerCount(), 0, 'Escape listener must be removed on close');
    assert.equal(doc.activeElement, wordB, 'Escape must restore focus to the triggering word');

    // 6. Detached trigger falls back to <main> with tabindex="-1" instead of document.body
    const detachedWord = doc.createElement('span');
    detachedWord.className = 'lh-tap-word';
    detachedWord.setAttribute('data-word', 'comet');
    main.appendChild(detachedWord);
    const card3Promise = showWordCard('comet', detachedWord);
    // comet is cached, so no fetch is pending; detach the trigger before closing
    main.removeChild(detachedWord);
    await card3Promise;
    doc.dispatchDocumentKeydown('Escape');
    assert.equal(main.getAttribute('tabindex'), '-1', 'fallback <main> must get tabindex="-1" when missing');
    assert.equal(doc.activeElement, main, 'detached trigger must restore focus to <main>, not document.body');
  } finally {
    globalThis.document = prevDocument;
    globalThis.Element = prevElement;
    globalThis.fetch = prevFetch;
    if (originalCurrentUserDesc) {
      Object.defineProperty(auth, 'currentUser', originalCurrentUserDesc);
    } else {
      delete auth.currentUser;
    }
    if (prevStateRaw === null) {
      globalThis.localStorage?.removeItem?.('little_heroes_state_v8');
    } else {
      globalThis.localStorage?.setItem?.('little_heroes_state_v8', prevStateRaw);
    }
  }
});

if (failures) { console.error(`\n❌ ${failures} reading-help check(s) failed`); process.exit(1); }
console.log('\n✅ All reading-help checks passed');
process.exit(0);
