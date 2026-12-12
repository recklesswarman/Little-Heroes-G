// Verifies centralized route titles, generalized focus snapshot/restoration,
// heading focus on view transitions/lazy loads, and persistent live region announcements.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  APP_TITLE,
  ROUTE_ANNOUNCER_ID,
  VIEW_TITLES,
  ROUTE_ALIASES,
  STABLE_IDENTITY_ATTRIBUTES,
  resolveCanonicalView,
  getViewTitle,
  formatDocumentTitle,
  updateDocumentTitle,
  announceRouteChange,
  captureFocusSnapshot,
  restoreFocusSnapshot,
  focusViewHeading
} from '../src/utils/routeAccessibility.js';
import { LAZY_VIEW_KEYS } from '../src/views/viewRegistry.js';
import { FRIDGE_VIEW_NAMES } from '../src/views/fridgeViewNames.js';

let passed = 0;
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

// Lightweight DOM tree helper for deterministic focus/landmark tests
function makeNode(tag, attrs = {}, children = []) {
  const attrMap = new Map(Object.entries(attrs));
  const node = {
    tagName: tag.toUpperCase(),
    id: attrs.id || '',
    type: attrs.type || '',
    value: attrs.value ?? '',
    selectionStart: attrs.selectionStart ?? null,
    selectionEnd: attrs.selectionEnd ?? null,
    options: attrs.options || [],
    textContent: attrs.textContent || '',
    parentElement: null,
    children: [],
    focusedWith: null,
    getAttribute(k) {
      return attrMap.has(k) ? attrMap.get(k) : null;
    },
    hasAttribute(k) {
      return attrMap.has(k);
    },
    setAttribute(k, v) {
      attrMap.set(k, String(v));
      if (k === 'id') this.id = String(v);
    },
    setSelectionRange(start, end) {
      this.selectionStart = start;
      this.selectionEnd = end;
    },
    focus(opts) {
      this.focusedWith = opts || {};
      this._doc.activeElement = this;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    closest(selector) {
      const tags = selector.split(',').map((s) => s.trim().toUpperCase());
      let cur = this;
      while (cur) {
        if (tags.includes(cur.tagName)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      const attrMatch = selector.match(/^\[([a-z0-9-]+)\]$/i);
      const idMatch = selector.match(/^([a-z0-9-]+)#([a-z0-9-]+)$/i);
      const visit = (n) => {
        for (const c of n.children) {
          if (attrMatch) {
            if (c.hasAttribute(attrMatch[1])) results.push(c);
          } else if (idMatch) {
            if (c.tagName === idMatch[1].toUpperCase() && c.id === idMatch[2]) results.push(c);
          } else if (c.tagName === selector.toUpperCase()) {
            results.push(c);
          }
          visit(c);
        }
      };
      visit(this);
      return results;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  };
  for (const child of children) {
    child.parentElement = node;
    node.children.push(child);
  }
  return node;
}

function attachDoc(root, extraNodes = []) {
  const doc = {
    title: '',
    activeElement: null,
    getElementById(id) {
      for (const extra of extraNodes) {
        if (extra.id === id) return extra;
      }
      const stack = [root];
      while (stack.length) {
        const n = stack.pop();
        if (n.id === id) return n;
        for (const c of n.children) stack.push(c);
      }
      return null;
    }
  };
  const bind = (n) => {
    n._doc = doc;
    for (const c of n.children) bind(c);
  };
  bind(root);
  for (const extra of extraNodes) bind(extra);
  return doc;
}

await test('all registered views, auth gates, and fatal error have unique descriptive titles', () => {
  const allCanonical = ['dashboard', ...LAZY_VIEW_KEYS, 'auth_loading', 'auth_landing', 'fatal_error'];
  const seenTitles = new Set();
  for (const key of allCanonical) {
    assert.ok(Object.prototype.hasOwnProperty.call(VIEW_TITLES, key), `VIEW_TITLES has ${key}`);
    const title = getViewTitle(key);
    assert.ok(title && title.length > 0, `non-empty title for ${key}`);
    assert.ok(!seenTitles.has(title), `duplicate title "${title}" for ${key}`);
    seenTitles.add(title);
    assert.equal(formatDocumentTitle(key), `${title} | ${APP_TITLE}`);
  }
});

await test('every route alias and fridge route resolves to its canonical view key', () => {
  for (const fridgeAlias of FRIDGE_VIEW_NAMES) {
    assert.equal(resolveCanonicalView(fridgeAlias), 'fridge');
  }
  const expectedAliases = {
    quest_map: 'world_map',
    adventures_map: 'world_map',
    adventure_map: 'world_map',
    learn: 'world_map',
    '/learn': 'world_map',
    'pet-sanctuary': 'pet_sanctuary',
    pet_pen: 'pet_sanctuary',
    'pet-pen': 'pet_sanctuary',
    pet_roster: 'pet_sanctuary',
    pet_bath: 'pet_sanctuary',
    pet_locker: 'pet_sanctuary',
    evolution: 'pet_sanctuary',
    ar_battle: 'battle',
    dental_battle: 'battle',
    boost: 'battle',
    '/boost': 'battle',
    teamwork_preview: 'dance_party',
    'teamwork-preview': 'dance_party',
    '/teamwork-preview': 'dance_party',
    '/teamwork_preview': 'dance_party',
    hero_forge: 'hero_hq',
    'hero-forge': 'hero_hq',
    bedtime_sanctuary: 'bedtime_story',
    'bedtime-sanctuary': 'bedtime_story',
    'bedtime-story': 'bedtime_story',
    storybook: 'bedtime_story',
    letters: 'letter_sounds',
    picture_books: 'story_library'
  };
  for (const [alias, canonical] of Object.entries(expectedAliases)) {
    assert.equal(resolveCanonicalView(alias), canonical, `${alias} -> ${canonical}`);
    assert.equal(ROUTE_ALIASES[alias], canonical);
  }
  assert.equal(resolveCanonicalView('unknown_view_xyz'), 'dashboard');
  assert.equal(resolveCanonicalView(''), 'dashboard');
  assert.equal(resolveCanonicalView(null), 'dashboard');
});

await test('updateDocumentTitle and announceRouteChange update title and persistent live region', () => {
  const announcer = makeNode('div', { id: ROUTE_ANNOUNCER_ID, role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true' });
  const appRoot = makeNode('div', { id: 'app' });
  const doc = attachDoc(appRoot, [announcer]);

  updateDocumentTitle('shop', doc);
  assert.equal(doc.title, `Hero Shop | ${APP_TITLE}`);

  announceRouteChange('world_map', doc);
  assert.equal(announcer.textContent, 'Adventure Map');
});

await test('captureFocusSnapshot & restoreFocusSnapshot support id, stable data-* attrs, and landmark fallback', () => {
  // 1. Lookup by id (with text value & caret preservation)
  const input1 = makeNode('input', { id: 'hero-name-input', type: 'text', value: 'Captain Rex', selectionStart: 3, selectionEnd: 7 });
  const habitBtn1 = makeNode('button', { 'data-habit-id': 'habit-brush-am' });
  const unnamedBtnA1 = makeNode('button');
  const unnamedBtnB1 = makeNode('button');
  const header1 = makeNode('header', {}, [unnamedBtnA1, unnamedBtnB1]);
  const main1 = makeNode('main', { id: 'main-content', tabindex: '-1' }, [input1, habitBtn1]);
  const root1 = makeNode('div', { id: 'app' }, [header1, main1]);
  const doc1 = attachDoc(root1);

  doc1.activeElement = input1;
  const inputSnap = captureFocusSnapshot(root1, doc1);

  doc1.activeElement = habitBtn1;
  const habitSnap = captureFocusSnapshot(root1, doc1);

  doc1.activeElement = unnamedBtnB1;
  const landmarkSnap = captureFocusSnapshot(root1, doc1);

  // Rebuild DOM fresh (simulating app.innerHTML replacement)
  const input2 = makeNode('input', { id: 'hero-name-input', type: 'text', value: 'Old' });
  const habitBtn2 = makeNode('button', { 'data-habit-id': 'habit-brush-am' });
  const unnamedBtnA2 = makeNode('button');
  const unnamedBtnB2 = makeNode('button');
  const header2 = makeNode('header', {}, [unnamedBtnA2, unnamedBtnB2]);
  const main2 = makeNode('main', { id: 'main-content', tabindex: '-1' }, [input2, habitBtn2]);
  const root2 = makeNode('div', { id: 'app' }, [header2, main2]);
  const doc2 = attachDoc(root2);

  restoreFocusSnapshot(root2, inputSnap, doc2);
  assert.equal(doc2.activeElement, input2);
  assert.equal(input2.value, 'Captain Rex');
  assert.equal(input2.selectionStart, 3);
  assert.equal(input2.selectionEnd, 7);
  assert.deepEqual(input2.focusedWith, { preventScroll: true });

  restoreFocusSnapshot(root2, habitSnap, doc2);
  assert.equal(doc2.activeElement, habitBtn2);
  assert.deepEqual(habitBtn2.focusedWith, { preventScroll: true });

  restoreFocusSnapshot(root2, landmarkSnap, doc2);
  assert.equal(doc2.activeElement, unnamedBtnB2);
  assert.deepEqual(unnamedBtnB2.focusedWith, { preventScroll: true });
});

await test('focusViewHeading prioritizes h1, then h2, then main#main-content without positive tabindex', () => {
  // Case 1: h1 inside main
  const h1 = makeNode('h1', { textContent: 'Hero Shop' });
  const h2 = makeNode('h2', { textContent: 'Featured' });
  const mainWithH1 = makeNode('main', { id: 'main-content', tabindex: '-1' }, [h1, h2]);
  const rootWithH1 = makeNode('div', { id: 'app' }, [mainWithH1]);
  const doc1 = attachDoc(rootWithH1);
  focusViewHeading(rootWithH1);
  assert.equal(doc1.activeElement, h1);
  assert.equal(h1.getAttribute('tabindex'), '-1');
  assert.deepEqual(h1.focusedWith, { preventScroll: true });

  // Case 2: h2 fallback inside main
  const onlyH2 = makeNode('h2', { textContent: 'Section' });
  const mainWithH2 = makeNode('main', { id: 'main-content', tabindex: '-1' }, [onlyH2]);
  const rootWithH2 = makeNode('div', { id: 'app' }, [mainWithH2]);
  const doc2 = attachDoc(rootWithH2);
  focusViewHeading(rootWithH2);
  assert.equal(doc2.activeElement, onlyH2);
  assert.equal(onlyH2.getAttribute('tabindex'), '-1');

  // Case 3: main fallback when no heading exists (e.g. loading card)
  const mainEmpty = makeNode('main', { id: 'main-content', tabindex: '-1' }, []);
  const rootEmpty = makeNode('div', { id: 'app' }, [mainEmpty]);
  const doc3 = attachDoc(rootEmpty);
  focusViewHeading(rootEmpty);
  assert.equal(doc3.activeElement, mainEmpty);
  assert.equal(mainEmpty.getAttribute('tabindex'), '-1');
});

await test('index.html has persistent polite live region outside #app and main.js uses <main id="main-content" tabindex="-1">', () => {
  const html = readFileSync('index.html', 'utf8');
  const announcerPos = html.indexOf('id="route-announcer"');
  const appPos = html.indexOf('id="app"');
  assert.ok(announcerPos > 0 && appPos > 0 && announcerPos < appPos, 'live region is outside #app');
  assert.match(html, /id="route-announcer"[^>]*role="status"[^>]*aria-live="polite"[^>]*aria-atomic="true"[^>]*class="sr-only"/);

  const mainSrc = readFileSync('src/main.js', 'utf8');
  assert.ok(mainSrc.includes('<main id="main-content" tabindex="-1"'), 'main landmark has id and tabindex="-1"');
  assert.ok(!/tabindex\s*=\s*["']?[1-9]/.test(mainSrc), 'no positive tabindex in src/main.js');
  assert.deepEqual([...STABLE_IDENTITY_ATTRIBUTES], [
    'data-nav-id',
    'data-habit-id',
    'data-habit-proof-id',
    'data-habit-ar-id',
    'data-task-id',
    'data-view-retry'
  ]);
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
