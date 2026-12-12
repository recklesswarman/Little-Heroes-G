// Regression test: Parent Panel polish (Dec 2026 audit, PR 2).
//  - C-8: a Studio boss keeps its own battle length; others use the household default
//  - M-1: unsaved form drafts survive a re-render (data-keep-draft)
//  - M-2: Restricted Topics parsing
//  - M-5: Rex on/off is honoured by the companion gate
//  - M-11: setParentPin always resolves to { success, error }
//  - M-13/M-14: Unlimited turns constant, phrase list cap
//  - M-10: only liveRex.autoListenInQuests is pushed to the household doc
//  - M-7/M-15: icon-only two-tap confirm, "last seen" labels
import './setup_mock_env.js';
import { makeFS, makeDevice, makeRunner, sleep, LAT } from './parent_panel_device_harness.mjs';

const { check, expect, finish } = makeRunner('🧹 --- Verifying Parent Panel PR 2 fixes --- 🧹');

const D = makeDevice(makeFS(1), { sync: false });
const store = D.store;

await check('Rex on/off: turning Rex off blocks chats', async () => {
  store.updateParentSettings({ companionEnabled: false });
  const gate = D.safety.checkCompanionRules({ heroId: store.getState().heroes[0].id, now: new Date(2026, 0, 1, 12) });
  expect(!gate.ok && gate.reason === 'companion_off', JSON.stringify(gate));
  store.updateParentSettings({ companionEnabled: true });
  const gate2 = D.safety.checkCompanionRules({ heroId: store.getState().heroes[0].id, now: new Date(2026, 0, 1, 12) });
  expect(gate2.ok, `Rex still off: ${JSON.stringify(gate2)}`);
});

await check('setParentPin resolves to { success, error } (legacy)', async () => {
  const bad = store.setParentPin('12');
  expect(typeof bad?.then === 'function', 'setParentPin did not return a promise');
  const r1 = await bad;
  expect(r1.success === false && /4 to 8 digits/.test(r1.error), JSON.stringify(r1));
  const r2 = await store.setParentPin('2580');
  expect(r2.success === true && store.getState().parentSettings.pin === '2580', JSON.stringify(r2));
});

await check('the companion phrase list is capped and long phrases are trimmed', async () => {
  store.resetCompanionPhrasesToDefault();
  const { MAX_COMPANION_PHRASES, MAX_COMPANION_PHRASE_LENGTH } = await import('../src/state/store.js');
  const long = store.addCompanionPhrase('x'.repeat(500));
  expect(long && long.text.length === MAX_COMPANION_PHRASE_LENGTH, `length=${long?.text?.length}`);
  while (store.getCompanionPhrases().length < MAX_COMPANION_PHRASES) store.addCompanionPhrase(`phrase ${store.getCompanionPhrases().length}`);
  expect(store.addCompanionPhrase('one too many') === null, 'added past the cap');
  expect(store.getCompanionPhrases().length === MAX_COMPANION_PHRASES, `count=${store.getCompanionPhrases().length}`);
  store.resetCompanionPhrasesToDefault();
});

await check('only liveRex.autoListenInQuests is pushed to the household doc', async () => {
  const FS = makeFS(LAT);
  const P = makeDevice(FS);
  await sleep(LAT * 4);
  P.store.setLiveRexState({ isOpen: true, status: 'listening', lastChildTranscript: 'secret words' });
  P.store.saveState(true);
  await sleep(LAT * 8);
  const live = FS.docs['households/HERO-TEST']?.liveRex || {};
  expect(!('lastChildTranscript' in live) && !('isOpen' in live) && !('status' in live), `pushed ${JSON.stringify(live)}`);
  expect(live.autoListenInQuests === true, `autoListenInQuests=${live.autoListenInQuests}`);
});

const { UNLIMITED_COMPANION_TURNS } = await import('../src/state/store.js');
await check('"Unlimited" turns is one shared constant (999, which older devices also read)', async () => {
  expect(UNLIMITED_COMPANION_TURNS === 999, `value=${UNLIMITED_COMPANION_TURNS}`);
});

const { getBattleDurationSec } = await import('../src/views/BattleView.js');
await check('a Studio boss keeps its own battle length; other bosses use the household default', async () => {
  expect(getBattleDurationSec({ battleDurationSec: 60 }, { arBattleDuration: 180 }) === 60, 'crafted length ignored');
  expect(getBattleDurationSec({ id: 'sugar_bandit' }, { arBattleDuration: 180 }) === 180, 'household default ignored');
  expect(getBattleDurationSec({ battleDurationSec: null }, {}) === 120, 'fallback is not 120');
});

const { captureFieldDrafts, restoreFieldDrafts } = await import('../src/utils/fieldDrafts.js');
function fakeField(id, key, { value = '', defaultValue = '', type = 'text', checked = false, defaultChecked = false } = {}) {
  const attrs = { 'data-keep-draft': key };
  const events = [];
  return { id, type, tagName: 'INPUT', value, defaultValue, checked, defaultChecked, events,
    getAttribute: (n) => attrs[n] ?? null, dispatchEvent: (e) => events.push(e.type) };
}
await check('unsaved drafts come back after a re-render, but not after a save or a kid switch', async () => {
  const msgOld = fakeField('screentime-lockout-msg', 'st-k1', { value: 'typed text', defaultValue: 'Saved text' });
  const offOld = fakeField('screentime-curfew-off', 'st-k1', { type: 'checkbox', checked: true, defaultChecked: false });
  const clean = fakeField('screentime-curfew-input', 'st-k1', { value: '20:00', defaultValue: '20:00' });
  const drafts = captureFieldDrafts({ querySelectorAll: () => [msgOld, offOld, clean] });
  expect(drafts.length === 2, `drafts=${drafts.length}`);

  const realDoc = globalThis.document;
  const byId = {};
  globalThis.document = { getElementById: (id) => byId[id] || null };
  try {
    // Same kid, same saved values: drafts restored, checkbox listeners told.
    byId['screentime-lockout-msg'] = fakeField('screentime-lockout-msg', 'st-k1', { value: 'Saved text', defaultValue: 'Saved text' });
    byId['screentime-curfew-off'] = fakeField('screentime-curfew-off', 'st-k1', { type: 'checkbox' });
    restoreFieldDrafts(drafts);
    expect(byId['screentime-lockout-msg'].value === 'typed text', 'text draft lost');
    expect(byId['screentime-curfew-off'].checked === true && byId['screentime-curfew-off'].events.includes('change'), 'checkbox draft lost');
    expect(byId['screentime-lockout-msg'].events.length === 0, 'text field fired change (could save a half-typed value)');

    // The saved value changed elsewhere: show the new saved value.
    byId['screentime-lockout-msg'] = fakeField('screentime-lockout-msg', 'st-k1', { value: 'New saved', defaultValue: 'New saved' });
    restoreFieldDrafts(drafts);
    expect(byId['screentime-lockout-msg'].value === 'New saved', 'draft overwrote a newer saved value');

    // Another kid selected: the draft belongs to kid 1, not kid 2.
    byId['screentime-lockout-msg'] = fakeField('screentime-lockout-msg', 'st-k2', { value: 'Saved text', defaultValue: 'Saved text' });
    restoreFieldDrafts(drafts);
    expect(byId['screentime-lockout-msg'].value === 'Saved text', "draft leaked onto another kid's form");
  } finally {
    globalThis.document = realDoc;
  }
});

const portal = await import('../src/views/ParentPortalView.js');
await check('Restricted Topics parsing: trimmed, lower-case, unique, at most 30', async () => {
  const t = portal.parseRestrictedTopics(' Monsters, sweets ,, monsters,SUGAR ');
  expect(JSON.stringify(t) === JSON.stringify(['monsters', 'sweets', 'sugar']), JSON.stringify(t));
  const many = portal.parseRestrictedTopics(Array.from({ length: 40 }, (_, i) => `t${i}`).join(','));
  expect(many.length === 30, `len=${many.length}`);
});

await check('"last seen" labels for devices', async () => {
  const now = Date.UTC(2026, 11, 11, 12);
  expect(portal.describeLastSeen(null, now) === 'Last seen: unknown', 'null');
  expect(portal.describeLastSeen({ seconds: now / 1000 - 30 }, now) === 'Last seen just now', 'just now');
  expect(portal.describeLastSeen({ toMillis: () => now - 15 * 60000 }, now) === 'Last seen 15 min ago', '15 min');
  expect(portal.describeLastSeen(now - 3 * 3600000, now) === 'Last seen 3 hours ago', '3 hours');
  expect(portal.describeLastSeen(new Date(now - 5 * 86400000).toISOString(), now) === 'Last seen 5 days ago', '5 days');
});

await check('icon-only two-tap confirm swaps the icon and restores it', async () => {
  let handler = null;
  const attrs = { title: 'Delete Phrase' };
  const btn = { dataset: {}, innerHTML: '<span class="material-symbols-outlined">delete</span>',
    querySelector: () => null, getAttribute: (n) => attrs[n] ?? null, setAttribute: (n, v) => { attrs[n] = v; },
    addEventListener: (t, fn) => { if (t === 'click') handler = fn; } };
  let runs = 0;
  portal.attachTwoTapConfirm(btn, () => { runs += 1; }, { armedHtml: '<span>check</span>', armedTitle: 'Tap again to delete', windowMs: 30 });
  handler();
  expect(runs === 0 && btn.innerHTML === '<span>check</span>' && attrs.title === 'Tap again to delete', 'not armed');
  handler();
  expect(runs === 1 && btn.innerHTML.includes('delete') && attrs.title === 'Delete Phrase', 'not run or not restored');
});

finish('Parent Panel PR 2');
