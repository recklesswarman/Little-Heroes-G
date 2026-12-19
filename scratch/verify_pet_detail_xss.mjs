import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { calculatePetStatBonus, PETS_DATABASE } from '../src/data/petsData.js';
import { renderPetDetailView, attachPetDetailListeners } from '../src/views/PetDetailView.js';
import { escapeHtml } from '../src/utils/escapeHtml.js';

let passed = 0;
function check(label, fn) {
  fn();
  console.log(`  ✅ PASS: ${label}`);
  passed += 1;
}

console.log('🛡️ --- Verifying Pet Detail XSS Sanitization & Numeric Coercion --- 🛡️');

const CANARY_PET_ID = 'custom-pet-99" data-canary-pet-id="1';

// 1. Hydrate cloud data with inert canary markers across all 10 sinks
check('renderPetDetailView neutralizes all 10 cloud-hydrated XSS/injection sinks', () => {
  store.hydrateFromCloud({
    customPets: [
      {
        id: CANARY_PET_ID,
        isCustom: true,
        name: 'Canary Pet',
        title: 'Test Companion',
        avatar: 'https://example.invalid/pet.png" data-canary-avatar="1',
        key: "rex';/*canary-onerror-js*/'",
        backstory: '<span data-canary-backstory="1">story</span>',
        baseBonusPercent: '<span data-canary-statbonus="1"></span>',
        habitBonus: '<span data-canary-habitbonus="1"></span>',
        exclusiveGear: [
          {
            name: 'Shield" data-canary-gear-name="1',
            desc: 'Desc" data-canary-gear-desc="1',
            icon: 'shield'
          }
        ]
      }
    ],
    petStatsMap: {
      [CANARY_PET_ID]: {
        hunger: '50%" data-canary-stat-hunger="1',
        hygiene: '60%',
        energy: '70%',
        joy: '80%'
      }
    }
  });

  store.state.selectedPetDetailId = CANARY_PET_ID;
  const html = renderPetDetailView();

  // No raw attribute breakouts
  assert.ok(!html.includes('data-canary-pet-id="1'), 'pet.id broke out of attribute');
  assert.ok(!html.includes('data-canary-avatar="1'), 'pet.avatar broke out of src attribute');
  assert.ok(!html.includes('data-canary-gear-name="1'), 'gear.name broke out of attribute');
  assert.ok(!html.includes('data-canary-gear-desc="1'), 'gear.desc broke out of attribute');
  assert.ok(!html.includes('data-canary-stat-hunger="1'), 'stats.hunger broke out of style/text');

  // No raw injected HTML tags
  assert.ok(!html.includes('<span data-canary-backstory='), 'pet.backstory emitted raw HTML tag');
  assert.ok(!html.includes('<span data-canary-statbonus='), 'statBonus.label emitted raw HTML tag');
  assert.ok(!html.includes('<span data-canary-habitbonus='), 'pet.habitBonus emitted raw HTML tag');

  // No inline onerror handler or injected JS
  assert.ok(!/\bonerror\s*=/i.test(html), 'inline onerror attribute must be removed');
  assert.ok(!html.includes('canary-onerror-js'), 'pet.key leaked into rendered markup');

  // Escaped inert content and safe fallbacks are present
  assert.ok(html.includes(escapeHtml(CANARY_PET_ID)), 'escaped pet.id should be rendered');
  assert.ok(html.includes('src="assets/pets/rex.webp"'), 'malicious avatar & key should fall back to assets/pets/rex.webp');
  assert.ok(html.includes('data-fallback-key="rex"'), 'malicious key should fall back to rex');
  assert.ok(html.includes('&lt;span data-canary-backstory=&quot;1&quot;&gt;story&lt;/span&gt;'), 'backstory should be HTML-escaped');
  assert.ok(html.includes('Unique Habit Buff • +15%'), 'non-numeric baseBonusPercent should fall back to +15%');
  assert.ok(html.includes('&lt;span data-canary-habitbonus=&quot;1&quot;&gt;&lt;/span&gt;'), 'habitBonus should be HTML-escaped');
  assert.ok(html.includes('width: 75%;'), 'non-numeric hunger should fall back to clamped default 75%');
  assert.ok(html.includes('width: 85%;'), 'non-numeric hygiene should fall back to clamped default 85%');
  assert.ok(html.includes('width: 90%;'), 'non-numeric energy should fall back to clamped default 90%');
  assert.ok(html.includes('width: 80%;'), 'non-numeric joy should fall back to clamped default 80%');
});

// 2. Numeric coercion in calculatePetStatBonus
check('calculatePetStatBonus coerces baseBonusPercent and falls back to 15 when non-finite', () => {
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '<script>' }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: null }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: undefined }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '' }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: NaN }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: Infinity }, 1).label, '+15%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '25' }, 1).label, '+25%');
  assert.equal(calculatePetStatBonus({ baseBonusPercent: '25' }, 2).label, '+27%');
  const rex = PETS_DATABASE[0];
  assert.equal(calculatePetStatBonus(rex, 1).bonusPercent, rex.baseBonusPercent);
});

// 3. Numeric clamping in store.getPetStats and defense-in-depth in renderPetDetailView
check('store.getPetStats clamps vitals to finite integers between 0 and 100', () => {
  const clampPetId = 'custom-pet-clamp';
  if (store.state.selectedHero) {
    store.state.selectedHero.petStatsMap = {
      ...(store.state.selectedHero.petStatsMap || {}),
      [clampPetId]: {
        hunger: -25,
        hygiene: 142.8,
        energy: '72.6',
        joy: 'not-a-number'
      }
    };
  }
  const stats = store.getPetStats(clampPetId, { hunger: 75, hygiene: 85, energy: 90, joy: 80 });
  assert.equal(stats.hunger, 0);
  assert.equal(stats.hygiene, 100);
  assert.equal(stats.energy, 73);
  assert.equal(stats.joy, 80);

  // Defense-in-depth: even if store.getPetStats is stubbed to return unsafe strings, renderPetDetailView clamps them
  const origGetPetStats = store.getPetStats;
  try {
    store.getPetStats = () => ({ hunger: '999', hygiene: '-5', energy: '50%" onclick="x()', joy: 44.4 });
    store.state.selectedPetDetailId = '1';
    const html = renderPetDetailView();
    assert.ok(html.includes('width: 100%;') && html.includes('100%'));
    assert.ok(html.includes('width: 0%;') && html.includes('0%'));
    assert.ok(html.includes('width: 90%;') && html.includes('90%'));
    assert.ok(html.includes('width: 44%;') && html.includes('44%'));
    assert.ok(!html.includes('onclick="x()'));
  } finally {
    store.getPetStats = origGetPetStats;
  }
});

// 4. exclusiveGear non-array guard and no double-escaping of pet.name
check('renderPetDetailView handles non-array exclusiveGear and escapes default crest pet.name once', () => {
  const gearPetId = 'custom-pet-gear-edge';
  store.hydrateFromCloud({
    customPets: [
      {
        id: gearPetId,
        isCustom: true,
        name: `O'Brien & "Rex"`,
        title: 'Buddy',
        key: 'stego',
        exclusiveGear: 'not-an-array'
      }
    ]
  });
  store.state.selectedPetDetailId = gearPetId;
  const html = renderPetDetailView();
  assert.ok(
    html.includes('O&#39;Brien &amp; &quot;Rex&quot;&#39;s Crest'),
    'default exclusiveGear name should escape pet.name once'
  );
  assert.ok(!html.includes('&amp;#39;') && !html.includes('&amp;quot;') && !html.includes('&amp;amp;'), 'must not double-escape entities');
});

// 5. Valid avatar URL schemes are preserved; dangerous schemes rejected
check('safeImageUrl preserves valid custom avatar schemes and rejects javascript: URLs', () => {
  const validUrls = [
    'https://cdn.example.com/pet.png',
    'data:image/png;base64,iVBORw0KGgo=',
    'blob:https://little-heroes-quest-8842.web.app/1234',
    'assets/pets/tricera.webp'
  ];
  for (const [idx, url] of validUrls.entries()) {
    const id = `custom-pet-url-${idx}`;
    store.hydrateFromCloud({
      customPets: [{ id, isCustom: true, name: 'Valid Pet', key: 'tricera', avatar: url }]
    });
    store.state.selectedPetDetailId = id;
    const html = renderPetDetailView();
    assert.ok(html.includes(`src="${escapeHtml(url)}"`), `valid URL should be preserved: ${url}`);
  }

  const badId = 'custom-pet-url-bad';
  store.hydrateFromCloud({
    customPets: [{ id: badId, isCustom: true, name: 'Bad URL Pet', key: 'stego', avatar: 'javascript:alert(1)' }]
  });
  store.state.selectedPetDetailId = badId;
  const badHtml = renderPetDetailView();
  assert.ok(!badHtml.includes('javascript:alert(1)'), 'javascript: URL must be rejected');
  assert.ok(badHtml.includes('src="assets/pets/stego.webp"'), 'rejected avatar must fall back to safe .webp path');
});

// 6. One-time DOM error listener swaps to validated .png fallback without looping
check('attachPetDetailListeners attaches one-time error listener with safe key fallback', () => {
  const listeners = {};
  let currentSrc = 'assets/pets/stego.webp';
  let srcAssignments = 0;
  let fallbackKeyAttr = 'stego';
  const mockImg = {
    id: 'pet-detail-avatar-img',
    get src() {
      return currentSrc;
    },
    set src(val) {
      srcAssignments += 1;
      currentSrc = val;
    },
    getAttribute(attr) {
      return attr === 'data-fallback-key' ? fallbackKeyAttr : null;
    },
    addEventListener(type, fn, opts) {
      listeners[type] = { fn, opts };
    }
  };

  const origGetById = document.getElementById;
  const origQueryAll = document.querySelectorAll;
  try {
    document.getElementById = (id) => (id === 'pet-detail-avatar-img' ? mockImg : null);
    document.querySelectorAll = () => [];
    attachPetDetailListeners();

    assert.ok(listeners.error, 'error listener must be registered on #pet-detail-avatar-img');
    assert.equal(listeners.error.opts?.once, true, 'error listener should specify { once: true }');

    // First error swaps to validated .png
    listeners.error.fn();
    assert.equal(currentSrc, 'assets/pets/stego.png');
    assert.equal(srcAssignments, 1);

    // Second error must be a no-op (prevents infinite fallback loop)
    listeners.error.fn();
    assert.equal(srcAssignments, 1);

    // Tampered data-fallback-key must fall back to rex.png
    fallbackKeyAttr = '../evil.png#';
    srcAssignments = 0;
    attachPetDetailListeners();
    listeners.error.fn();
    assert.equal(currentSrc, 'assets/pets/rex.png');
  } finally {
    document.getElementById = origGetById;
    document.querySelectorAll = origQueryAll;
  }
});

console.log(`\n🎉 All ${passed} Pet Detail XSS & numeric coercion checks passed!`);
process.exit(0);
