// Refresh offer for story looks (character sheets): a sheet keeps what the picture check found in it; sheets saved
// before the check existed are checked once in the background (or on the Profile's "Check this look"); a failing sheet
// gets a redraw offer on Story Time (dismissable) and in the Parent Portal's Story Controls (with a count on the tab).
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { characterSheetSignature, petSkinFor } from '../shared/storyEngine/characterSheet.js';
import { skinFamily } from '../shared/storyEngine/picturePose.js';
import {
  ensureCharacterSheet, summarizeSheetCheck, getSheetCheck, checkCharacterSheet, sheetRefreshAdvice, dismissSheetAdvice
} from '../src/services/characterSheetService.js';
import { heroSheetLook, storyPetName, storyPetFor } from '../src/services/storySheetLook.js';
import { store } from '../src/state/store.js';

let failures = 0;
let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const look = { heroId: 'hero_milo', heroLook: 'in a green dragon-hood explorer outfit', petId: '1', petSpecies: 'T-Rex' };
const fakeImage = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(400)).toString('base64')}`;
const SKIN = petSkinFor('hero_milo', '1');
const RIGHT = skinFamily(SKIN);
const WRONG = { yellow: 'green', orange: 'blue', green: 'orange', teal: 'orange' }[RIGHT];
const KEY = 'lh_story_sheet_hero_milo';
const saveOld = (extra = {}) => localStorage.setItem(KEY, JSON.stringify({ signature: characterSheetSignature(look), image: fakeImage('old'), ...extra }));
const saved = () => JSON.parse(localStorage.getItem(KEY));

await test('a check result says what is off', () => {
  assert.equal(summarizeSheetCheck(null, SKIN), null);
  const good = summarizeSheetCheck({ petColour: RIGHT, hasLettering: false, hasPinkOrPurple: false }, SKIN, 5);
  assert.deepEqual(good, { at: 5, ok: true, wrongColour: '', lettering: false, pinkPurple: false, missingPet: false });
  const bad = summarizeSheetCheck({ petColour: WRONG, hasLettering: true, hasPinkOrPurple: true }, SKIN, 6);
  assert.deepEqual(bad, { at: 6, ok: false, wrongColour: WRONG, lettering: true, pinkPurple: true, missingPet: false });
  assert.equal(summarizeSheetCheck({ petColour: 'other' }, SKIN).ok, true, "'other' is never a wrong colour");
});

await test('a newly drawn sheet keeps the check of the sheet that was kept', async () => {
  localStorage.clear();
  const fetchImpl = async () => ({ ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: fakeImage('new') }) });
  await ensureCharacterSheet(look, { fetchImpl, shrink: async (u) => u, crop: async () => '', inspect: async () => ({ petColour: RIGHT, hasLettering: false }), now: () => 77 });
  assert.deepEqual(saved().check, { at: 77, ok: true, wrongColour: '', lettering: false, pinkPurple: false, missingPet: false });
  // three wrong sheets: the first is kept, with its (failing) check, so the redraw offer appears
  localStorage.clear();
  await ensureCharacterSheet(look, { fetchImpl, shrink: async (u) => u, crop: async () => '', inspect: async () => ({ petColour: WRONG }), now: () => 78 });
  assert.equal(saved().check.ok, false);
  assert.equal(saved().check.wrongColour, WRONG);
  // the check couldn't run: no check saved (the background check tries later)
  localStorage.clear();
  await ensureCharacterSheet(look, { fetchImpl, shrink: async (u) => u, crop: async () => '', inspect: async () => null });
  assert.equal(saved().check, undefined);
});

await test('an older sheet is checked once in the background; the result is kept and reused', async () => {
  localStorage.clear();
  saveOld();
  let calls = 0;
  const inspect = async (img) => { calls++; assert.equal(img, fakeImage('old')); return { petColour: WRONG, hasLettering: false, hasPinkOrPurple: false }; };
  assert.equal(getSheetCheck(look), null, 'never checked');
  const check = await checkCharacterSheet(look, { inspect, now: () => 9 });
  assert.equal(check.ok, false);
  assert.equal(saved().check.at, 9, 'saved with the sheet');
  assert.equal(saved().image, fakeImage('old'), 'the sheet itself is untouched');
  await checkCharacterSheet(look, { inspect });
  assert.equal(calls, 1, 'not looked at again');
  // "Check this look" always looks again
  await checkCharacterSheet(look, { inspect: async () => ({ petColour: RIGHT }), force: true, now: () => 10 });
  assert.equal(saved().check.ok, true);
  assert.equal(saved().check.at, 10);
});

await test('a check that cannot run is tried once a session, and never saves anything', async () => {
  localStorage.clear();
  const other = { ...look, heroId: 'hero_ada' };
  localStorage.setItem('lh_story_sheet_hero_ada', JSON.stringify({ signature: characterSheetSignature(other), image: fakeImage('ada') }));
  let calls = 0;
  assert.equal(await checkCharacterSheet(other, { inspect: async () => { calls++; return null; } }), null);
  assert.equal(await checkCharacterSheet(other, { inspect: async () => { calls++; return { petColour: RIGHT }; } }), null, 'not again this session');
  assert.equal(calls, 1);
  assert.equal(JSON.parse(localStorage.getItem('lh_story_sheet_hero_ada')).check, undefined);
  assert.equal(await checkCharacterSheet(other, { inspect: async () => { throw new Error('down'); }, force: true }), null, 'never throws');
  // no sheet, or a sheet for an older look: nothing to check
  assert.equal(await checkCharacterSheet({ ...look, heroId: 'hero_none' }, { inspect: async () => assert.fail('no call') }), null);
  assert.equal(await checkCharacterSheet({ ...look, petId: '2' }, { inspect: async () => assert.fail('no call') }), null);
});

await test('a check is not saved over a sheet that was redrawn while it ran', async () => {
  localStorage.clear();
  saveOld();
  const job = checkCharacterSheet(look, { force: true, inspect: async () => { saveOld({ image: fakeImage('newer') }); return { petColour: WRONG }; } });
  assert.equal(await job, null);
  assert.equal(saved().image, fakeImage('newer'));
  assert.equal(saved().check, undefined);
});

await test('the advice names what is off; dismissing hides it from Story Time only', () => {
  localStorage.clear();
  assert.equal(sheetRefreshAdvice(look), null, 'no sheet');
  saveOld({ check: { at: 1, ok: true, wrongColour: '', lettering: false, pinkPurple: false } });
  assert.equal(sheetRefreshAdvice(look), null, 'passed');
  saveOld({ check: { at: 1, ok: false, wrongColour: WRONG, lettering: true, pinkPurple: true } });
  const advice = sheetRefreshAdvice(look, { petName: 'Rex' });
  assert.deepEqual(advice.reasons, [`Rex came out ${WRONG} instead of ${RIGHT}`, 'it has painted words in it', 'it has a lot of pink or purple']);
  assert.equal(advice.dismissed, false);
  saveOld({ check: summarizeSheetCheck({ characters: 2, hasAnimal: false, petColour: 'none' }, SKIN, 2) });
  assert.deepEqual(sheetRefreshAdvice(look, { petName: 'Luna' }).reasons, ['Luna is missing from it'], 'a sheet with no animal in it');
  saveOld({ check: { at: 1, ok: false, wrongColour: WRONG, lettering: true, pinkPurple: true } });
  dismissSheetAdvice(look);
  assert.equal(sheetRefreshAdvice(look).dismissed, true);
  assert.equal(sheetRefreshAdvice({ ...look, petId: '2' }), null, 'a different look has its own sheet');
});

// The screens: the selected kid in the mock store, with a saved sheet for their current look.
const hero = store.getState().selectedHero;
const heroLook = heroSheetLook(hero);
const heroKey = `lh_story_sheet_${hero.id}`;
const saveHeroSheet = (check) => localStorage.setItem(heroKey, JSON.stringify({ signature: characterSheetSignature(heroLook), image: fakeImage('hero'), ...(check ? { check } : {}) }));
const failing = { at: 1, ok: false, wrongColour: 'blue', lettering: false, pinkPurple: false };

await test('Story Time shows the banner before a story, and hides it once dismissed', async () => {
  const { renderBedtimeStoryView } = await import('../src/views/BedtimeStoryView.js');
  localStorage.clear();
  saveHeroSheet(null);
  assert.ok(!renderBedtimeStoryView().includes('data-sheet-refresh'), 'unchecked: no banner yet');
  saveHeroSheet(failing);
  const html = renderBedtimeStoryView();
  assert.ok(html.includes('data-sheet-refresh-draw') && html.includes('data-sheet-refresh-dismiss'));
  assert.ok(html.includes(`${storyPetName(hero)} came out blue`), 'says what is off');
  assert.ok(!/<script|onerror=/i.test(html.slice(html.indexOf('data-sheet-refresh'), html.indexOf('data-sheet-refresh') + 1500)));
  dismissSheetAdvice(heroLook);
  assert.ok(!renderBedtimeStoryView().includes('data-sheet-refresh'), 'dismissed');
});

await test('a sheet that already has a result is not checked again on render (no re-render loop)', async () => {
  const { setupBedtimeStoryListeners } = await import('../src/views/BedtimeStoryView.js');
  const { checkStoryLooks } = await import('../src/views/StoryControlsPanel.js');
  localStorage.clear();
  saveHeroSheet(failing);
  const original = store.notify;
  let notifies = 0;
  store.notify = () => { notifies++; };
  try {
    try { setupBedtimeStoryListeners(); } catch { /* other listeners need a fuller DOM; the sheet check runs first */ }
    await checkStoryLooks([hero]);
    await new Promise((r) => setTimeout(r, 20));
  } finally {
    store.notify = original;
  }
  assert.equal(notifies, 0, 'a saved result is already on screen: re-rendering for it loops (Story Time binds again on every render)');
});

await test('the Parent Portal lists kids to redraw, with a count on the Story Controls tab', async () => {
  const { renderStoryControlsTab, storyLooksToRedraw } = await import('../src/views/StoryControlsPanel.js');
  localStorage.clear();
  saveHeroSheet({ ...failing, dismissed: true });
  const rows = storyLooksToRedraw([hero]);
  assert.equal(rows.length, 1, 'still listed after Story Time dismissed it');
  const html = renderStoryControlsTab();
  assert.ok(html.includes('Story looks to redraw') && html.includes(`data-story-look-redraw="${hero.id}"`));
  saveHeroSheet({ ...failing, ok: true, wrongColour: '' });
  assert.ok(!renderStoryControlsTab().includes('Story looks to redraw'), 'nothing to redraw');
  const portal = (await import('node:fs')).readFileSync('src/views/ParentPortalView.js', 'utf8');
  assert.ok(portal.includes("{ id: 'story', label: 'Story Controls', icon: 'auto_stories', count: storyLooksToRedraw(heroes).length }"));
  assert.ok(portal.includes('checkStoryLooksOnce();'), 'the Portal starts the background checks');
});

await test('the Parent Portal has "Check this look" and shows what the check found (removed from kid ProfileView)', async () => {
  const { renderProfileView } = await import('../src/views/ProfileView.js');
  const { renderParentStorySheet } = await import('../src/views/ParentPortalView.js');
  localStorage.clear();
  saveHeroSheet(null);
  assert.ok(!renderProfileView().includes('data-story-sheet-check'), 'kid ProfileView omits Check this look');
  const html = renderParentStorySheet(hero);
  assert.ok(html.includes('data-story-sheet-check'), 'the button');
  saveHeroSheet(failing);
  assert.ok(renderParentStorySheet(hero).includes(`Checked: ${storyPetName(hero)} came out blue`));
  saveHeroSheet({ ...failing, ok: true, wrongColour: '' });
  assert.ok(renderParentStorySheet(hero).includes('Checked: this look is good.'));
  assert.equal(storyPetFor(hero) && typeof storyPetName(hero), 'string');
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failures} FAILED`);
process.exit(failures ? 1 : 0);
