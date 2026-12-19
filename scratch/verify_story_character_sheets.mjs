// Story character sheets: one picture per kid of hero + companion, drawn once on the image Worker,
// kept on the device and sent as a reference with every story picture.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import {
  HAIR_LOOKS, PET_SKINS, heroHairFor, petSkinFor, characterSheetSignature, characterSheetSeed,
  characterSheetPrompt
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
  const noCheck = async () => null;
  const a = await ensureCharacterSheet(look, { fetchImpl, shrink, crop: noCrop, inspect: noCheck, now: () => 1000 });
  assert.ok(a.includes('data:image/jpeg'));
  assert.equal(calls.length, 1);
  assert.ok(calls[0].prompt.includes('Character reference sheet') && calls[0].seed > 0 && !calls[0].referenceImages);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['format', 'model', 'negative_prompt', 'prompt', 'seed']);
  assert.equal(getCharacterSheet(look), a);
  assert.equal(await ensureCharacterSheet(look, { fetchImpl, shrink, crop: noCrop, inspect: noCheck }), a, 'cached');
  assert.equal(calls.length, 1);
  assert.equal(getCharacterSheet({ ...look, heroLook: 'in a golden lion-mane hood' }), '', 'look changed');
  assert.ok(getSavedSheetInfo('hero_milo').createdAt === 1000);
  const b = await ensureCharacterSheet(look, { redraw: true, fetchImpl, shrink, crop: noCrop, inspect: noCheck });
  assert.notEqual(b, a);
  assert.notEqual(calls[1].seed, calls[0].seed, 'redraw uses a new seed');
  const failed = await ensureCharacterSheet({ ...look, heroId: 'hero_nova' }, { fetchImpl: async () => ({ ok: false }), shrink, crop: noCrop, inspect: noCheck });
  assert.equal(failed, '');
  assert.equal(getSavedSheetInfo('hero_nova'), null);
  assert.equal(await ensureCharacterSheet(look, { fetchImpl: async () => { throw new Error('offline'); }, shrink, crop: noCrop, inspect: noCheck, redraw: true }), '', 'never throws');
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
  const sheet = await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect: async () => null });
  assert.equal(getCharacterSheet(look), sheet, 'the profile still shows the whole sheet');
  assert.equal(getCharacterReference(look), fakeImage('crop'), 'pictures get the crop');
  // a sheet saved before crops existed gets its crop once, with no new drawing
  localStorage.clear();
  localStorage.setItem('lh_story_sheet_hero_milo', JSON.stringify({ signature: characterSheetSignature(look), image: fakeImage('old') }));
  assert.equal(getCharacterReference(look), fakeImage('old'), 'whole sheet until the crop exists');
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect: async () => null });
  assert.equal(calls.length, 1, 'no second drawing');
  assert.equal(getCharacterReference(look), fakeImage('crop'));
  assert.equal(getCharacterSheet(look), fakeImage('old'), 'the whole sheet is untouched');
  // a crop that fails (no canvas) leaves the whole sheet in use
  localStorage.clear();
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop: async () => '', inspect: async () => null });
  assert.equal(getCharacterReference(look), getCharacterSheet(look));
  await ensureCharacterSheet(look, { fetchImpl, shrink, crop: async () => { throw new Error('boom'); }, inspect: async () => null, redraw: true });
  assert.ok(getCharacterReference(look), 'a throwing crop never loses the sheet');
  // another look: no reference at all
  assert.equal(getCharacterReference({ ...look, heroLook: 'in a golden lion-mane hood' }), '');
  assert.equal(getCharacterReference({}), '');
});

const petColourOf = (skin) => ({ 'soft emerald green': 'green', 'warm amber orange': 'orange', 'gentle teal': 'teal', 'sunny golden yellow': 'yellow' }[skin]);

await test('a new sheet whose pet is clearly the wrong colour is drawn again; trouble with the check never loses the sheet', async () => {
  const YELLOW = petSkinFor('hero_milo', '1'); // this kid's pet colour, whatever it is
  const draws = [];
  const fetchImpl = async (_url, init) => { const b = JSON.parse(init.body); draws.push(b.seed); return { ok: true, headers: { get: () => 'application/json' }, json: async () => ({ dataUri: fakeImage(`draw${draws.length}`) }) }; };
  const shrink = async (u) => u;
  const crop = async () => '';
  const wrong = { yellow: 'green', orange: 'blue', green: 'orange', teal: 'orange' }[petColourOf(YELLOW)]; // clearly not this kid's pet colour
  // 1st sheet wrong, 2nd right: the 2nd is kept
  localStorage.clear();
  const seen = [];
  let n = 0;
  const inspect = async (img) => { seen.push(img); return { characters: 2, standingFacingViewer: true, hasLettering: false, petColour: ++n === 1 ? wrong : petColourOf(YELLOW) }; };
  const sheet = await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect });
  assert.equal(draws.length, 2, 'drawn twice');
  assert.notEqual(draws[0], draws[1], 'another seed');
  assert.equal(sheet, fakeImage('draw2'));
  assert.equal(getSavedSheetInfo('hero_milo').image, fakeImage('draw2'));
  assert.equal(JSON.parse(localStorage.getItem('lh_story_sheet_hero_milo')).attempt, 1, 'the attempt that was kept');
  // always wrong: three draws in all, the first sheet is kept
  localStorage.clear(); draws.length = 0;
  const always = await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect: async () => ({ petColour: wrong }) });
  assert.equal(draws.length, 3);
  assert.equal(always, fakeImage('draw1'));
  // a right colour, no verdict, a throwing check: one draw
  for (const check of [async () => ({ petColour: petColourOf(YELLOW) }), async () => null, async () => { throw new Error('offline'); }, async () => ({ petColour: 'other' })]) {
    localStorage.clear(); draws.length = 0;
    const r = await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect: check });
    assert.equal(draws.length, 1);
    assert.equal(r, fakeImage('draw1'));
  }
  // painted text or a purple band rejects a sheet even when the pet colour is right
  for (const flag of [{ hasLettering: true }, { hasPinkOrPurple: true }]) {
    localStorage.clear(); draws.length = 0;
    let k = 0;
    const r = await ensureCharacterSheet(look, { fetchImpl, shrink, crop, inspect: async () => (++k === 1 ? { petColour: petColourOf(YELLOW), ...flag } : { petColour: petColourOf(YELLOW) }) });
    assert.equal(draws.length, 2, JSON.stringify(flag));
    assert.equal(r, fakeImage('draw2'));
  }
  // a failed second draw keeps the first sheet
  localStorage.clear(); draws.length = 0;
  let calls = 0;
  const flaky = async (u, i) => (++calls === 1 ? fetchImpl(u, i) : { ok: false });
  const kept = await ensureCharacterSheet(look, { fetchImpl: flaky, shrink, crop, inspect: async () => ({ petColour: wrong }) });
  assert.equal(kept, fakeImage('draw1'));
  // the sheet prompt asks for the colour the check compares with
  assert.ok(characterSheetPrompt(look).includes(YELLOW));
});

await test('ParentPortalView shows the Story look card with a draw button (relocated from kid ProfileView)', async () => {
  const { renderParentStorySheet } = await import('../src/views/ParentPortalView.js');
  const hero = store.getState().selectedHero;
  localStorage.clear();
  assert.ok(!renderProfileView().includes('data-story-sheet'), 'kid ProfileView omits AI Story Look');
  let html = renderParentStorySheet(hero);
  assert.ok(html.includes('data-story-sheet') && html.includes('Draw my story look'));
  const pet = { id: String(hero.activePetId || '1') };
  const sig = characterSheetSignature(bedtimeStoryService.sheetLookFor({ heroId: hero.id, petId: pet.id, childContext: { activePet: { name: '' } } }));
  // The Parent Portal reads the same look as the story service for the default pet.
  const image = fakeImage('profile');
  localStorage.setItem(`lh_story_sheet_${hero.id}`, JSON.stringify({ signature: sig, image }));
  html = renderParentStorySheet(hero);
  assert.ok(html.includes('data-story-sheet-img') || html.includes('next story draws a new look'));
});

if (failures) {
  console.error(`\n❌ ${failures} story character sheet check(s) failed`);
  process.exit(1);
}
console.log('\n✅ Story character sheet checks passed');
process.exit(0);
