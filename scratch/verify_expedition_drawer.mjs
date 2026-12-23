/**
 * Verification script for Pet Sanctuary Expedition Drawer controls & reward reveal.
 * Covers all 4 biomes, 3 durations, affinity badges, 5-Coin snack toggle,
 * live reward preview, exact startPetExpedition arguments, Level 3+ multi-slot
 * tracking, single Pet Training XP award on claim, exact reward/postcard reveal,
 * and varied bedtimeStoryService biome chips.
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

const { store } = await import('../src/state/store.js');
const {
  EXPEDITION_BIOMES,
  EXPEDITION_DURATIONS,
  calculateExpeditionAffinity,
  previewExpeditionRewards
} = await import('../src/data/petExpeditionsData.js');
const {
  renderPetSanctuaryView,
  attachPetSanctuaryListeners
} = await import('../src/views/PetSanctuaryView.js');
const { buildChildStoryContext } = await import('../src/services/bedtimeStoryService.js');

let failures = 0;
function check(name, fn) {
  try {
    fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

/**
 * Lightweight DOM mount for rendered HTML buttons/countdowns so
 * attachPetSanctuaryListeners() binds to the actual rendered controls.
 */
function mountExpeditionDom(html) {
  const byId = new Map();
  const bySelector = new Map([
    ['.expedition-biome-btn', []],
    ['.expedition-duration-btn', []],
    ['.claim-expedition-btn', []],
    ['.expedition-countdown-display', []]
  ]);

  const makeEl = (attrs = {}) => {
    const listeners = {};
    return {
      id: attrs.id || '',
      textContent: '',
      disabled: Boolean(attrs.disabled),
      attributes: { ...attrs },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null; },
      setAttribute(k, v) { attrs[k] = String(v); },
      addEventListener(ev, fn) { (listeners[ev] ||= []).push(fn); },
      click() {
        if (this.disabled) return;
        (listeners.click || []).forEach((fn) => fn({ target: this, currentTarget: this, preventDefault() {} }));
      }
    };
  };

  const parseTags = (tagName) => {
    const re = new RegExp(`<${tagName}\\b([^>]*)>`, 'gi');
    let m;
    while ((m = re.exec(html)) !== null) {
      const rawAttrs = m[1];
      const attrs = {};
      const attrRe = /([a-z0-9_-]+)(?:\s*=\s*"([^"]*)")?/gi;
      let am;
      while ((am = attrRe.exec(rawAttrs)) !== null) {
        attrs[am[1]] = am[2] !== undefined ? am[2] : true;
      }
      const el = makeEl(attrs);
      if (attrs.id) byId.set(attrs.id, el);
      const cls = String(attrs.class || '');
      for (const sel of bySelector.keys()) {
        const clsName = sel.slice(1);
        if (cls.split(/\s+/).includes(clsName)) {
          bySelector.get(sel).push(el);
        }
      }
    }
  };

  parseTags('button');
  parseTags('span');

  const origGetById = document.getElementById;
  const origQueryAll = document.querySelectorAll;
  document.getElementById = (id) => byId.get(id) || null;
  document.querySelectorAll = (sel) => bySelector.get(sel) || [];

  attachPetSanctuaryListeners();

  return {
    byId,
    bySelector,
    restore() {
      document.getElementById = origGetById;
      document.querySelectorAll = origQueryAll;
    }
  };
}

console.log('\n🏕️ Pet Sanctuary Expedition Drawer Verification');

const hero = store.getSelectedHero();
hero.level = 1;
hero.coins = 50;
hero.activeExpeditions = [];
hero.expeditionHistory = [];
hero.unlockedArtifacts = [];
hero.activePetId = '1'; // Rex the T-Rex (Earth & Thunder -> matches fern_woods & geode_cavern)
store.syncActiveHeroMirrorsToState();
store.openSanctuaryDrawer('expedition');

check('1. Renders all 4 biomes with accurate elemental affinity badges and all 3 durations', () => {
  const activePet = store.getActivePet();
  const html = renderPetSanctuaryView();

  for (const biome of EXPEDITION_BIOMES) {
    assert.ok(html.includes(`data-biome-id="${biome.id}"`), `Missing biome button for ${biome.id}`);
    assert.ok(html.includes(biome.name), `Missing biome name ${biome.name}`);
  }
  for (const dur of EXPEDITION_DURATIONS) {
    assert.ok(html.includes(`data-duration-minutes="${dur.minutes}"`), `Missing duration button for ${dur.minutes}m`);
  }

  // Earth & Thunder pet has affinity with fern_woods and geode_cavern, not coral_reef or sunfire_summit
  assert.equal(calculateExpeditionAffinity(activePet, 'fern_woods').hasAffinity, true);
  assert.equal(calculateExpeditionAffinity(activePet, 'geode_cavern').hasAffinity, true);
  assert.equal(calculateExpeditionAffinity(activePet, 'coral_reef').hasAffinity, false);
  assert.equal(calculateExpeditionAffinity(activePet, 'sunfire_summit').hasAffinity, false);

  const affinityMatches = (html.match(/\+35% Affinity/g) || []).length;
  // 2 biome badges + 1 preview badge (fern_woods is selected by default)
  assert.equal(affinityMatches, 3, `Expected 3 affinity badges (2 biomes + 1 preview), got ${affinityMatches}`);
  assert.ok(!html.includes('100 Hero Coins'), 'Should not display hardcoded 100 Hero Coins');
});

check('2. Live reward preview updates for biome, duration, affinity, and snack toggle', () => {
  const activePet = store.getActivePet();
  let html = renderPetSanctuaryView();
  let dom = mountExpeditionDom(html);
  try {
    // Select sunfire_summit (no affinity for Earth pet) + 120m + snack
    dom.bySelector.get('.expedition-biome-btn').find((b) => b.getAttribute('data-biome-id') === 'sunfire_summit').click();
    dom.bySelector.get('.expedition-duration-btn').find((b) => b.getAttribute('data-duration-minutes') === '120').click();
    dom.byId.get('expedition-snack-toggle').click();
  } finally {
    dom.restore();
  }

  html = renderPetSanctuaryView();
  const expected = previewExpeditionRewards(activePet, 'sunfire_summit', 120, true);
  assert.ok(html.includes(`+${expected.coinsAwarded} 🪙`), `Expected preview coins +${expected.coinsAwarded}`);
  assert.ok(html.includes(`+${expected.xpAwarded} ⭐`), `Expected preview Hero XP +${expected.xpAwarded}`);
  assert.ok(html.includes(`+${expected.petTrainingXp} ⚡`), `Expected preview Pet Training XP +${expected.petTrainingXp}`);
  assert.ok(html.includes('PACKED'), 'Expected snack toggle to show PACKED');
});

check('3. Snack toggle is disabled and does not deduct coins when hero has < 5 Coins', () => {
  hero.coins = 3;
  store.syncActiveHeroMirrorsToState();

  const html = renderPetSanctuaryView();
  assert.ok(html.includes('Need 5 Coins'), 'Expected insufficient coins message on snack toggle');

  let calledArgs = null;
  const origStart = store.startPetExpedition.bind(store);
  store.startPetExpedition = (...args) => {
    calledArgs = args;
    return origStart(...args);
  };

  const dom = mountExpeditionDom(html);
  try {
    const snackBtn = dom.byId.get('expedition-snack-toggle');
    assert.equal(snackBtn.disabled, true, 'Snack button should be disabled when coins < 5');
    dom.byId.get('start-expedition-btn').click();
  } finally {
    store.startPetExpedition = origStart;
    dom.restore();
  }

  assert.deepEqual(calledArgs, [store.getActivePet().id, 'sunfire_summit', 120, false]);
  assert.equal(hero.coins, 3, 'Hero coins should remain 3 when snack is unaffordable');
  assert.equal(hero.activeExpeditions.length, 1);
  assert.equal(hero.activeExpeditions[0].biomeId, 'sunfire_summit');
  assert.equal(hero.activeExpeditions[0].durationMinutes, 120);
  assert.equal(hero.activeExpeditions[0].snackPacked, false);
});

check('4. Level 3+ hero dispatches 2 concurrent expeditions with snack deduction and sees both cards', () => {
  hero.level = 3;
  hero.coins = 50;
  hero.activeExpeditions = [];
  hero.activePetId = '1';
  store._syncSanctuaryExpeditionForHero(hero);
  store.syncActiveHeroMirrorsToState();

  // Dispatch Pet 1 to geode_cavern, 45m, with snack (5 coins deducted)
  let html = renderPetSanctuaryView();
  let dom = mountExpeditionDom(html);
  try {
    dom.bySelector.get('.expedition-biome-btn').find((b) => b.getAttribute('data-biome-id') === 'geode_cavern').click();
    dom.bySelector.get('.expedition-duration-btn').find((b) => b.getAttribute('data-duration-minutes') === '45').click();
    dom.byId.get('expedition-snack-toggle').click();
  } finally {
    dom.restore();
  }

  html = renderPetSanctuaryView();
  dom = mountExpeditionDom(html);
  try {
    dom.byId.get('start-expedition-btn').click();
  } finally {
    dom.restore();
  }

  assert.equal(hero.coins, 45, 'Expected 5 Coins deducted for packed snack');
  assert.equal(hero.activeExpeditions.length, 1);
  assert.equal(hero.activeExpeditions[0].biomeId, 'geode_cavern');
  assert.equal(hero.activeExpeditions[0].durationMinutes, 45);
  assert.equal(hero.activeExpeditions[0].snackPacked, true);

  // While Pet 1 is still activePet, drawer shows switch-pet prompt for 2nd slot
  html = renderPetSanctuaryView();
  assert.ok(html.includes('Active Expeditions (1/2)'), 'Expected 1/2 active slot header');
  assert.ok(html.includes('id="expedition-switch-pet-btn"'), 'Expected switch pet button when active pet is exploring');

  // Switch to Pet 2 and dispatch to coral_reef, 15m, no snack
  hero.activePetId = '2';
  store.syncActiveHeroMirrorsToState();

  html = renderPetSanctuaryView();
  dom = mountExpeditionDom(html);
  try {
    dom.bySelector.get('.expedition-biome-btn').find((b) => b.getAttribute('data-biome-id') === 'coral_reef').click();
    dom.bySelector.get('.expedition-duration-btn').find((b) => b.getAttribute('data-duration-minutes') === '15').click();
  } finally {
    dom.restore();
  }

  html = renderPetSanctuaryView();
  dom = mountExpeditionDom(html);
  try {
    dom.byId.get('start-expedition-btn').click();
  } finally {
    dom.restore();
  }

  assert.equal(hero.coins, 45, 'Expected no extra coin deduction when snack is off');
  assert.equal(hero.activeExpeditions.length, 2, 'Expected 2 concurrent expeditions for Level 3 hero');

  html = renderPetSanctuaryView();
  assert.ok(html.includes('Active Expeditions (2/2)'), 'Expected 2/2 active slot header');
  assert.ok(html.includes('Crystal Geode Cavern'), 'Expected first biome card');
  assert.ok(html.includes('Starlight Coral Reef'), 'Expected second biome card');
  const countdownCount = (html.match(/expedition-countdown-display/g) || []).length;
  assert.equal(countdownCount, 2, 'Expected 2 per-slot countdown elements');
});

check('5. Claiming by expedition.id grants Pet Training XP once and displays exact rewards + postcard + drops', () => {
  // Force both expeditions complete and deterministic artifact + gear drops via Math.random stub
  const origRandom = Math.random;
  Math.random = () => 0.01; // guarantees both artifactDropped and gearDropped

  const exp1 = hero.activeExpeditions[0]; // geode_cavern, pet 1
  const exp2 = hero.activeExpeditions[1]; // coral_reef, pet 2
  exp1.endTime = Date.now() - 1000;
  exp2.endTime = Date.now() - 1000;
  store.syncActiveHeroMirrorsToState();

  const pet1 = store.state.pets.find((p) => String(p.id) === String(exp1.petId));
  const expectedPreview1 = previewExpeditionRewards(pet1, exp1.biomeId, exp1.durationMinutes, exp1.snackPacked);

  let trainingXpCalls = [];
  const origAddTrainingXp = store.addPetTrainingXp.bind(store);
  store.addPetTrainingXp = (petId, amount, skipSave) => {
    trainingXpCalls.push({ petId, amount });
    return origAddTrainingXp(petId, amount, skipSave);
  };

  try {
    const html = renderPetSanctuaryView();
    const dom = mountExpeditionDom(html);
    try {
      const claimBtns = dom.bySelector.get('.claim-expedition-btn');
      assert.equal(claimBtns.length, 2, 'Expected 2 claim buttons for 2 finished expeditions');
      assert.equal(claimBtns[0].getAttribute('data-expedition-id'), exp1.id);
      assert.equal(claimBtns[1].getAttribute('data-expedition-id'), exp2.id);

      // Claim first expedition (geode_cavern)
      claimBtns[0].click();
    } finally {
      dom.restore();
    }

    assert.equal(trainingXpCalls.length, 1, `Expected Pet Training XP granted exactly once, got ${trainingXpCalls.length}`);
    assert.equal(trainingXpCalls[0].amount, expectedPreview1.petTrainingXp, 'Expected Pet Training XP to equal sparksAwarded * 2');

    const modal = store.getState().rewardModal;
    assert.ok(modal, 'Expected reward modal to be shown');
    assert.equal(modal.coins, expectedPreview1.coinsAwarded, 'Reward modal coins should match exact coinsAwarded');
    assert.equal(modal.xp, expectedPreview1.xpAwarded, 'Reward modal xp should match exact xpAwarded');
    assert.ok(modal.message.includes(`+${expectedPreview1.coinsAwarded} Habit Coins`), 'Modal message should show exact Coins');
    assert.ok(modal.message.includes(`+${expectedPreview1.xpAwarded} Hero XP`), 'Modal message should show exact Hero XP');
    assert.ok(modal.message.includes(`+${expectedPreview1.petTrainingXp} Pet Training XP`), 'Modal message should show exact Pet Training XP');
    assert.ok(modal.message.includes('Prismatic Amethyst Geode'), 'Modal message should show dropped artifact');
    assert.ok(modal.message.includes('Crystal Star Aura'), 'Modal message should show dropped exclusive gear');
    assert.ok(modal.message.includes('Shining Echoes from Geode Caverns!'), 'Modal message should show postcard title');

    // Drawer remains open while 2nd expedition is still active
    assert.equal(store.getPetSanctuaryState().activeDrawer, 'expedition');
    assert.equal(hero.activeExpeditions.length, 1);

    // Claim second expedition (coral_reef)
    trainingXpCalls = [];
    const html2 = renderPetSanctuaryView();
    const dom2 = mountExpeditionDom(html2);
    try {
      const claimBtns2 = dom2.bySelector.get('.claim-expedition-btn');
      assert.equal(claimBtns2.length, 1);
      claimBtns2[0].click();
    } finally {
      dom2.restore();
    }

    assert.equal(trainingXpCalls.length, 1, 'Second claim should also grant Pet Training XP only once');
    assert.equal(hero.activeExpeditions.length, 0);
    assert.equal(store.getPetSanctuaryState().activeDrawer, null, 'Drawer should close once all active expeditions are claimed');
  } finally {
    Math.random = origRandom;
    store.addPetTrainingXp = origAddTrainingXp;
  }
});

check('6. Non-forest completed expeditions produce matching biome labels in bedtimeStoryService', () => {
  const ctx = buildChildStoryContext(hero.id);
  const chips = ctx.daytimeAccomplishments.expeditions;
  assert.ok(
    chips.some((c) => c.includes('Crystal Geode Cavern')),
    `Expected Crystal Geode Cavern chip in bedtime story context, got: ${JSON.stringify(chips)}`
  );
  assert.ok(
    chips.some((c) => c.includes('Starlight Coral Reef')),
    `Expected Starlight Coral Reef chip in bedtime story context, got: ${JSON.stringify(chips)}`
  );
});

if (failures > 0) {
  console.error(`\n❌ ${failures} expedition drawer check(s) failed.`);
  process.exit(1);
}
console.log('\n✅ All expedition drawer verification checks passed!');
process.exit(0);
