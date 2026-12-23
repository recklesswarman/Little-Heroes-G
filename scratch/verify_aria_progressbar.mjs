/**
 * Verification test for shared ARIA progressbar helpers in src/utils/ariaControls.js
 * and their migration across PetSanctuaryView.js (7 meters) and SettingsTabPanel.js (35 bars).
 */
import './setup_mock_env.js';
import assert from 'node:assert/strict';

import { progressBarAttrs, renderProgressBar } from '../src/utils/ariaControls.js';
import { store } from '../src/state/store.js';
import { renderPetSanctuaryView } from '../src/views/PetSanctuaryView.js';
import { renderCommonCoreMasterySection } from '../src/views/SettingsTabPanel.js';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`  ✅ ${name}`);
}

function extractProgressBars(html) {
  return [...html.matchAll(/<div\b[^>]*role="(?:progressbar|meter)"[^>]*><div\b[^>]*><\/div><\/div>/g)].map((m) => m[0]);
}

function readAttr(tagHtml, attrName) {
  const re = new RegExp(`${attrName}="([^"]*)"`);
  const match = tagHtml.match(re);
  return match ? match[1] : null;
}

console.log('🧪 Running ARIA Progressbar Helper & View Migration Verification...\n');

// 1. progressBarAttrs() unit tests
check('progressBarAttrs defaults to role="progressbar" with min=0, max=100, and aria-label', () => {
  const attrs = progressBarAttrs({ value: 75, ariaLabel: 'Hunger Tummy' });
  assert.equal(
    attrs,
    'role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="75" aria-label="Hunger Tummy"'
  );
  assert.ok(!attrs.includes('aria-live'), 'Progress bars must not emit aria-live');
  assert.ok(!attrs.includes('aria-valuetext'), 'Optional aria-valuetext is omitted when not provided');
});

check('progressBarAttrs supports aria-labelledby (ARIA16), aria-valuetext, and opt-in role="meter"', () => {
  const attrs = progressBarAttrs({
    value: 120,
    min: 0,
    max: 200,
    labelledBy: 'xp-heading',
    valueText: '120 of 200 XP',
    role: 'meter'
  });
  assert.equal(
    attrs,
    'role="meter" aria-valuemin="0" aria-valuemax="200" aria-valuenow="120" aria-labelledby="xp-heading" aria-valuetext="120 of 200 XP"'
  );

  const fallbackRole = progressBarAttrs({ value: 50, ariaLabel: 'Test', role: 'slider' });
  assert.ok(fallbackRole.startsWith('role="progressbar"'), 'Unsupported roles fall back to progressbar');
});

check('progressBarAttrs and renderProgressBar clamp out-of-range and invalid numeric values', () => {
  const tooHigh = renderProgressBar({ value: 180, min: 0, max: 100, ariaLabel: 'High' });
  assert.equal(readAttr(tooHigh, 'aria-valuenow'), '100');
  assert.ok(tooHigh.includes('style="width: 100%"'), 'Width clamped to 100%');

  const tooLow = renderProgressBar({ value: -25, min: 0, max: 100, ariaLabel: 'Low' });
  assert.equal(readAttr(tooLow, 'aria-valuenow'), '0');
  assert.ok(tooLow.includes('style="width: 0%"'), 'Width clamped to 0%');

  const nanInput = renderProgressBar({ value: Number.NaN, min: 10, max: 50, ariaLabel: 'NaN' });
  assert.equal(readAttr(nanInput, 'aria-valuemin'), '10');
  assert.equal(readAttr(nanInput, 'aria-valuemax'), '50');
  assert.equal(readAttr(nanInput, 'aria-valuenow'), '10');
  assert.ok(nanInput.includes('style="width: 0%"'));

  const invertedBounds = renderProgressBar({ value: 30, min: 50, max: 20, ariaLabel: 'Inverted' });
  assert.equal(readAttr(invertedBounds, 'aria-valuemin'), '50');
  assert.equal(readAttr(invertedBounds, 'aria-valuemax'), '50');
  assert.equal(readAttr(invertedBounds, 'aria-valuenow'), '50');
  assert.ok(invertedBounds.includes('style="width: 0%"'));

  const nullAndEmpty = renderProgressBar({ value: null, min: '', max: undefined, ariaLabel: 'Nullish' });
  assert.equal(readAttr(nullAndEmpty, 'aria-valuemin'), '0');
  assert.equal(readAttr(nullAndEmpty, 'aria-valuemax'), '100');
  assert.equal(readAttr(nullAndEmpty, 'aria-valuenow'), '0');
});

check('progressBarAttrs and renderProgressBar escape HTML in all string attributes and mark fill aria-hidden="true"', () => {
  const html = renderProgressBar({
    id: 'bar-"1"',
    value: 45,
    min: 0,
    max: 100,
    ariaLabel: 'Bond <"Level"> & XP',
    labelledBy: 'lbl-"id"',
    valueText: '45 of 100 <Bond> "XP"',
    trackClassName: 'w-full "track"',
    fillClassName: 'h-full <fill>',
    dataAttrs: { 'meter-name': 'a"b<c>' }
  });

  assert.ok(html.includes('id="bar-&quot;1&quot;"'), 'Escapes id');
  assert.ok(html.includes('aria-label="Bond &lt;&quot;Level&quot;&gt; &amp; XP"'), 'Escapes aria-label');
  assert.ok(html.includes('aria-labelledby="lbl-&quot;id&quot;"'), 'Escapes aria-labelledby');
  assert.ok(html.includes('aria-valuetext="45 of 100 &lt;Bond&gt; &quot;XP&quot;"'), 'Escapes aria-valuetext');
  assert.ok(html.includes('class="w-full &quot;track&quot;"'), 'Escapes trackClassName');
  assert.ok(html.includes('data-meter-name="a&quot;b&lt;c&gt;"'), 'Escapes dataAttrs');
  assert.ok(
    html.includes('<div class="h-full &lt;fill&gt;" style="width: 45%" aria-hidden="true"></div>'),
    'Inner fill escapes class, sets clamped width, and carries aria-hidden="true"'
  );
  assert.ok(!html.includes('aria-live'), 'Never emits aria-live');
});

// 2. PetSanctuaryView migration tests
check('PetSanctuaryView desktop and mobile Training XP & Bond Level meters expose ARIA progressbar semantics', () => {
  store.state.activeView = 'pet_sanctuary';
  store.closeSanctuaryDrawer();

  const html = renderPetSanctuaryView();
  const desktopSection = html.match(/data-sanctuary-meters="desktop"[\s\S]*?<\/header>/)?.[0];
  const mobileSection = html.match(/data-sanctuary-meters="mobile"[\s\S]*?<\/section>/)?.[0];
  assert.ok(desktopSection, 'Desktop meters section should render');
  assert.ok(mobileSection, 'Mobile meters section should render');
  assert.ok(desktopSection.includes('hidden sm:flex'), 'Desktop meters remain hidden on mobile');
  assert.ok(mobileSection.includes('sm:hidden'), 'Mobile meters remain hidden on desktop');

  for (const [label, section] of [
    ['desktop', desktopSection],
    ['mobile', mobileSection]
  ]) {
    const bars = extractProgressBars(section);
    assert.equal(bars.length, 2, `${label} section should render exactly 2 progress bars`);

    const [xpBar, bondBar] = bars;
    assert.equal(readAttr(xpBar, 'role'), 'progressbar');
    assert.equal(readAttr(xpBar, 'aria-valuemin'), '0');
    assert.ok(Number(readAttr(xpBar, 'aria-valuemax')) > 0, `${label} XP aria-valuemax > 0`);
    assert.ok(readAttr(xpBar, 'aria-label')?.startsWith('Training XP'), `${label} XP aria-label`);
    assert.match(readAttr(xpBar, 'aria-valuetext') || '', /^\d+ of \d+ XP$/);
    assert.ok(xpBar.includes('aria-hidden="true"'), `${label} XP fill has aria-hidden="true"`);

    assert.equal(readAttr(bondBar, 'role'), 'progressbar');
    assert.equal(readAttr(bondBar, 'aria-valuemin'), '0');
    assert.ok(Number(readAttr(bondBar, 'aria-valuemax')) > 0, `${label} Bond aria-valuemax > 0`);
    assert.ok(readAttr(bondBar, 'aria-label')?.startsWith('Bond Level'), `${label} Bond aria-label`);
    assert.match(readAttr(bondBar, 'aria-valuetext') || '', /^(?:\d+ of \d+ Bond XP|Max Level)$/);
    assert.ok(bondBar.includes('aria-hidden="true"'), `${label} Bond fill has aria-hidden="true"`);
  }
});

check('PetSanctuaryView Feed and Bath drawers expose ARIA progressbars for Hunger Tummy, Playful Joy, and Cleanliness Level', () => {
  const activePet = store.getActivePet();
  const needs = store.getPetNeedsWithDecay(activePet.id) || { hunger: 75, joy: 85, hygiene: 80 };

  store.openSanctuaryDrawer('feed');
  const feedHtml = renderPetSanctuaryView();
  const feedBars = extractProgressBars(feedHtml);
  const hungerBar = feedBars.find((b) => readAttr(b, 'aria-label') === 'Hunger Tummy');
  const joyBar = feedBars.find((b) => readAttr(b, 'aria-label') === 'Playful Joy');
  assert.ok(hungerBar, 'Feed drawer renders Hunger Tummy progressbar');
  assert.ok(joyBar, 'Feed drawer renders Playful Joy progressbar');
  assert.equal(readAttr(hungerBar, 'role'), 'progressbar');
  assert.equal(readAttr(hungerBar, 'aria-valuemin'), '0');
  assert.equal(readAttr(hungerBar, 'aria-valuemax'), '100');
  assert.equal(readAttr(hungerBar, 'aria-valuenow'), String(Math.max(0, Math.min(100, Number(needs.hunger)))));
  assert.ok(hungerBar.includes('aria-hidden="true"'));

  assert.equal(readAttr(joyBar, 'role'), 'progressbar');
  assert.equal(readAttr(joyBar, 'aria-valuemin'), '0');
  assert.equal(readAttr(joyBar, 'aria-valuemax'), '100');
  assert.equal(readAttr(joyBar, 'aria-valuenow'), String(Math.max(0, Math.min(100, Number(needs.joy)))));
  assert.ok(joyBar.includes('aria-hidden="true"'));

  store.openSanctuaryDrawer('bath');
  const bathHtml = renderPetSanctuaryView();
  const bathBars = extractProgressBars(bathHtml);
  const hygieneBar = bathBars.find((b) => readAttr(b, 'aria-label') === 'Cleanliness Level');
  assert.ok(hygieneBar, 'Bath drawer renders Cleanliness Level progressbar');
  assert.equal(readAttr(hygieneBar, 'role'), 'progressbar');
  assert.equal(readAttr(hygieneBar, 'aria-valuemin'), '0');
  assert.equal(readAttr(hygieneBar, 'aria-valuemax'), '100');
  assert.equal(readAttr(hygieneBar, 'aria-valuenow'), String(Math.max(0, Math.min(100, Number(needs.hygiene)))));
  assert.ok(hygieneBar.includes('aria-hidden="true"'));

  store.closeSanctuaryDrawer();
});

// 3. SettingsTabPanel Common Core mastery migration tests
check('SettingsTabPanel renderCommonCoreMasterySection renders every Common Core standard as a semantic progressbar', () => {
  const hero = store.state.heroes[0];
  assert.ok(hero && hero.id, 'Expected at least one hero in store');

  const breakdown = store.getStandardsBreakdownForHero(hero.id);
  const allStandards = [...breakdown.reading, ...breakdown.math];
  assert.ok(allStandards.length >= 35, `Expected at least 35 Common Core standards, got ${allStandards.length}`);

  const html = renderCommonCoreMasterySection({
    heroes: [hero],
    selectedKidId: hero.id
  });

  const bars = extractProgressBars(html);
  assert.equal(
    bars.length,
    allStandards.length,
    `Expected ${allStandards.length} Common Core mastery progressbars, got ${bars.length}`
  );

  const labels = new Set();
  for (let i = 0; i < bars.length; i += 1) {
    const bar = bars[i];
    const std = allStandards[i];
    assert.equal(readAttr(bar, 'role'), 'progressbar');
    assert.equal(readAttr(bar, 'aria-valuemin'), '0');
    assert.equal(readAttr(bar, 'aria-valuemax'), '100');
    const expectedMastery = Math.max(0, Math.min(100, Number(std.mastery) || 0));
    assert.equal(readAttr(bar, 'aria-valuenow'), String(expectedMastery));
    const expectedLabel = `${std.code} mastery`;
    assert.equal(readAttr(bar, 'aria-label'), expectedLabel);
    labels.add(expectedLabel);
    if (std.isDue) {
      assert.equal(readAttr(bar, 'aria-valuetext'), `${expectedMastery}%, due for review`);
    } else {
      assert.equal(readAttr(bar, 'aria-valuetext'), null);
    }
    assert.ok(bar.includes('aria-hidden="true"'), 'Inner fill must have aria-hidden="true"');
    assert.ok(!bar.includes('aria-live'), 'Progressbar must not have aria-live');
  }

  assert.equal(labels.size, allStandards.length, 'All Common Core progressbars must have unique aria-labels');
  assert.ok(labels.has('RF.K.1.d mastery'), 'Includes RF.K.1.d mastery label');
  assert.ok(labels.has('K.OA.A.4 mastery'), 'Includes K.OA.A.4 mastery label');
});

console.log(`\n🎉 All ${passed} ARIA progressbar verification checks passed!\n`);
process.exit(0);
