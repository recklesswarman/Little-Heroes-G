// Story character sheets: one picture per kid of hero + companion, drawn once on the image Worker,
// kept on the device and sent as a reference with every story picture.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  HAIR_LOOKS, PET_SKINS, heroHairFor, petSkinFor, characterSheetSignature, characterSheetSeed,
  characterSheetPrompt, characterSheetShortPrompt
} from '../shared/storyEngine/characterSheet.js';
import { buildRequest } from '../shared/storyEngine/engine.js';
import { buildScenePlan } from '../shared/storyEngine/scenes.js';
import { ensureCharacterSheet, getCharacterSheet, getCharacterReference, getSavedSheetInfo, sheetPromptFields } from '../src/services/characterSheetService.js';
import { referenceCropBox, SHEET_CROP_FRACTION } from '../src/services/bedtimeIllustrationService.js';
import { bedtimeStoryService } from '../src/services/bedtimeStoryService.js';
import { store } from '../src/state/store.js';
import { renderProfileView } from '../src/views/ProfileView.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const look = { heroId: 'hero_milo', heroLook: 'in a green dragon-hood explorer outfit', petId: '1', petSpecies: 'T-Rex' };
const fakeImage = (tag) => `data:image/jpeg;base64,${Buffer.from(`${tag}-`.repeat(400)).toString('base64')}`;

await test('fixed look per kid: hair, pet colour, seed and prompt', () => {
  assert.ok(HAIR_LOOKS.includes(heroHairFor('hero_milo')));
  assert.equal(heroHairFor('hero_milo'), heroHairFor('hero_milo'));
  assert.ok(PET_SKINS.includes(petSkinFor('hero_milo', '1')));
  const sig = characterSheetSignature(look);
  assert.notEqual(sig, characterSheetSignature({ ...look, heroLook: 'in a golden lion-mane hood' }), 'new avatar, new sheet');
  assert.notEqual(sig, characterSheetSignature({ ...look, petId: '2' }), 'new pet, new sheet');
  assert.equal(characterSheetSeed(sig), characterSheetSeed(sig));
  assert.notEqual(characterSheetSeed(sig, 0), characterSheetSeed(sig, 1));
  const prompt = characterSheetPrompt(look);
  assert.ok(prompt.includes(heroHairFor('hero_milo')) && prompt.includes('dragon-hood') && prompt.includes('t-rex'));
  assert.ok(!/milo/i.test(prompt), 'no names in the prompt');
  assert.ok(prompt.length < 2000);
  assert.ok(characterSheetShortPrompt(look).split(/\s+/).length < 40);
});

await test('stories use the same hair and pet colour as the sheet', () => {
  const fields = sheetPromptFields(look);
  const req = buildRequest({ heroName: 'Milo', petSpecies: 'T-Rex', ...fields, heroHair2: 'x' });
  assert.equal(req.heroHair, fields.heroHair);
  assert.equal(req.petSkin, fields.petSkin);
  assert.equal(buildRequest({ heroName: 'K', heroHair: 'bright pink hair' }).heroHair, '', 'only the fixed choices');
  const bible = { title: 'A Night Trip', characters: [{ name: 'Milo', role: 'hero' }, { name: 'Rex', role: 'companion' }] };
  const chapterText = 'Milo and Rex walked through the glowing forest to the lake. They found a lantern by the water.';
  const plan = JSON.stringify(buildScenePlan({ chapterText, bible, request: req, chapterIndex: 0 }));
  assert.ok(plan.includes(fields.heroHair), 'scene prompt uses the sheet hair');
  assert.ok(plan.includes(fields.petSkin), 'scene prompt uses the sheet pet colour');
});

await test('drawn once on the Worker, kept on the device, redrawn on request or a new look', async () => {
  localStorage.clear();
  const calls = [];
  const fetchImpl = async (url, opts) => {
    const body = JSON.parse(opts.body);
    calls.push(body);
    return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: fakeImage(`full${calls.length}`) }) };
  };
  const shrink = async (u) => u.replace('full', 'small');
  const noCrop = async () => '';
  const a = await ensureCharacterSheet(look, { fetchImpl, shrink, crop: noCrop, now: () => 1000 });
  assert.ok(a.includes('data:image/jpeg'));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].prompt.includes('Character reference sheet') && calls[0].seed > 0 && !calls[0].referenceImages);
  assert.equal(getCharacterSheet(look), a);
  assert.equal(await ensureCharacterSheet(look, { fetchImpl, shrink, crop: noCrop }), a, 'cached');
  assert.equal(calls.length, 1);
  assert.equal(getCharacterSheet({ ...look, heroLook: 'in a golden lion-mane hood' }), '', 'look changed');
  assert.ok(getSavedSheetInfo('hero_milo').createdAt === 1000);
  const b = await ensureCharacterSheet(look, { redraw: true, fetchImpl, shrink, crop: noCrop });
  assert.notEqual(b, a);
  assert.notEqual(calls[1].seed, calls[0].seed, 'redraw uses a new seed');
  const failed = await ensureCharacterSheet({ ...look, heroId: 'hero_nova' }, { fetchImpl: async () => ({ ok: false }), shrink, crop: noCrop });
  assert.equal(failed, '');
  assert.equal(getSavedSheetInfo('hero_nova'), null);
  assert.equal(await ensureCharacterSheet(look, { fetchImpl: async () => { throw new Error('offline'); }, shrink, crop: noCrop, redraw: true }), '', 'never throws');
  assert.equal(getCharacterSheet(look), b, 'a failed redraw keeps the old sheet');
});

await test('story pictures send only the character sheet (never the story\'s first picture, which leaked its scenery)', () => {
  const hero = store.getState().selectedHero;
  const session = { heroId: hero.id, petId: '1', petName: 'Rex', childContext: { activePet: { name: 'Rex the T-Rex' } }, acts: [] };
  localStorage.clear();
  assert.deepEqual(bedtimeStoryService.storyReferenceImages(session, 1), [], 'nothing yet');
  const sheet = fakeImage('sheet');
  const sheetLookNow = bedtimeStoryService.sheetLookFor(session);
  localStorage.setItem(`lh_story_sheet_${hero.id}`, JSON.stringify({ signature: characterSheetSignature(sheetLookNow), image: sheet }));
  assert.deepEqual(bedtimeStoryService.storyReferenceImages(session, 1), [sheet]);
  const first = fakeImage('page1');
  session.acts = [{ imageUrl: first }];
  assert.deepEqual(bedtimeStoryService.storyReferenceImages(session, 2), [sheet], 'chapter 2 sends the sheet only');
  const body = bedtimeStoryService.buildStoryRequestBody(session, 1, '', { realm: { id: 'space' }, moral: { id: 'kindness' } });
  assert.equal(body.heroHair, heroHairFor(hero.id));
  assert.equal(body.petSkin, petSkinFor(hero.id, '1'));
});

await test('story pictures are drawn with the upper body of the sheet, not the full front-on stance', async () => {
  localStorage.clear();
  assert.deepEqual(referenceCropBox(1024, 1024), { sx: 0, sy: 0, sw: 1024, sh: Math.round(1024 * SHEET_CROP_FRACTION) });
  assert.equal(referenceCropBox(480, 480, 0.5).sh, 240);
  assert.ok(referenceCropBox(0, 0).sw >= 1 && referenceCropBox(100, 100, 5).sh === 100, 'bad input stays sane');
  const calls = [];
  const fetchImpl = async (_url, init) => { calls.push(JSON.parse(init.body)); return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: fakeImage('full') }) }; };
  const shrink = async (u) => u.replace('full', 'small');
  const crop = async (u) => fakeImage('crop');
  const sheet = await ensureCharacterSheet(look, { fetchImpl, shrink, crop });
  assert.equal(getCharacterSheet(look), sheet, 'the profile still shows the whole sheet');
  assert.equal(getCharacterReference(look), fakeImage('crop'), 'pictures get the crop');
  // a sheet saved before crops existed gets its crop once, with no new drawing
  localStorage.clear();
  localStorage.setItem('lh_story_sheet_hero_milo', JSON.stringify({ signature: characterSheetSignature(look), image: fakeImage('old') }));
  assert.equal(getCharacterReference(look), fakeImage('old'), 'whole sheet until the crop exists');
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop });
  assert.equal(calls.length, 1, 'no second drawing');
  assert.equal(getCharacterReference(look), fakeImage('crop'));
  assert.equal(getCharacterSheet(look), fakeImage('old'), 'the whole sheet is untouched');
  // a crop that fails (no canvas) leaves the whole sheet in use
  localStorage.clear();
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop: async () => '' });
  assert.equal(getCharacterReference(look), getCharacterSheet(look));
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop: async () => { throw new Error('boom'); }, redraw: true });
  assert.ok(getCharacterReference(look), 'a throwing crop never loses the sheet');
  // another look: no reference at all
  assert.equal(getCharacterReference({ ...look, heroLook: 'in a golden lion-mane hood' }), '');
  assert.equal(getCharacterReference({}), '');
});

await test('Profile shows the Story look card with a draw button', () => {
  const hero = store.getState().selectedHero;
  localStorage.clear();
  let html = renderProfileView();
  assert.ok(html.includes('data-story-sheet') && html.includes('Draw my story look'));
  const pet = { id: String(hero.activePetId || '1') };
  const sig = characterSheetSignature(bedtimeStoryService.sheetLookFor({ heroId: hero.id, petId: pet.id, childContext: { activePet: { name: '' } } }));
  // The Profile reads the same look as the story service for the default pet.
  const image = fakeImage('profile');
  localStorage.setItem(`lh_story_sheet_${hero.id}`, JSON.stringify({ signature: sig, image }));
  html = renderProfileView();
  assert.ok(html.includes('data-story-sheet-img') || html.includes('next story draws a new look'));
});

if (failures) {
  console.error(`\n❌ ${failures} story character sheet check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Story character sheet checks passed');
