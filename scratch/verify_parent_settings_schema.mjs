// Regression test: config-driven Parent Panel settings and the sectioned
// Safety & Sliders tab (plans/parent-panel-settings-reorg-plan.md).
//  - one default per setting (getParentSetting) and validation in updateParentSettings
//  - getCompanionRules reads through the schema
//  - each section of the tab renders its own controls
//  - Rex rule changes reach the server copy on their own, once per burst
//  - every unlock of the Parent Panel opens on the Action Inbox
import './setup_mock_env.js';

// A tiny event bus so the Parent Panel's "unlocked" listener can be exercised.
const listeners = {};
globalThis.window.addEventListener = (type, fn) => { (listeners[type] ||= []).push(fn); };
globalThis.window.dispatchEvent = (ev) => { (listeners[ev.type] || []).forEach((fn) => fn(ev)); return true; };

const { store } = await import('../src/state/store.js');
const schema = await import('../src/data/parentSettingsSchema.js');
const panel = await import('../src/views/SettingsTabPanel.js');
const portal = await import('../src/views/ParentPortalView.js');
const { cloudFunctionsService } = await import('../src/services/cloudFunctionsService.js');

let passed = 0;
let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ✅ PASS: ${name}`); passed++; } catch (e) { console.log(`  ❌ FAIL: ${name} -- ${e.message}`); failed++; }
}
function expect(cond, msg) { if (!cond) throw new Error(msg); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log('⚙️ --- Verifying config-driven Parent Panel settings --- ⚙️');

await check('every schema entry has a valid default, a section and a label', async () => {
  const sections = new Set(schema.SETTINGS_SECTIONS.map((s) => s.id));
  for (const e of schema.PARENT_SETTINGS_SCHEMA) {
    expect(sections.has(e.section), `${e.key}: unknown section ${e.section}`);
    expect(e.label, `${e.key}: no label`);
    expect(schema.isValidSettingValue(e, e.default), `${e.key}: default ${JSON.stringify(e.default)} is not allowed`);
  }
  const keys = [...schema.PARENT_SETTINGS_SCHEMA.map((e) => e.key), ...schema.OTHER_PARENT_SETTING_KEYS];
  expect(new Set(keys).size === keys.length, 'a key is listed twice');
  expect(keys.length < 100, `parentSettings may hold ${keys.length} keys; the Firestore rules allow 100`);
});

await check('getParentSetting falls back to the one default for missing or bad values', async () => {
  const ps = store.state.parentSettings;
  delete ps.tone; delete ps.bedtimeHour; delete ps.maxDailyTurns; delete ps.focusAreas;
  delete ps.battleVideoEnabled; delete ps.battleVideoIntroDelaySec;
  expect(store.getParentSetting('tone') === 'energetic', `tone=${store.getParentSetting('tone')}`);
  expect(store.getParentSetting('bedtimeHour') === 20, 'bedtime default');
  expect(store.getParentSetting('maxDailyTurns') === 30, 'turns default');
  expect(store.getParentSetting('battleVideoEnabled') === true, 'battleVideoEnabled default');
  expect(store.getParentSetting('battleVideoIntroDelaySec') === 15, 'battleVideoIntroDelaySec default');
  expect(JSON.stringify(store.getParentSetting('focusAreas')) === '["brushing_teeth","cleaning_toys"]', 'focus default');
  ps.tone = 'grumpy';
  expect(store.getParentSetting('tone') === 'energetic', 'bad tone not replaced by the default');
  ps.battleVideoIntroDelaySec = 99;
  expect(store.getParentSetting('battleVideoIntroDelaySec') === 15, 'out-of-range battleVideoIntroDelaySec not replaced by default');
  ps.focusAreas = ['drinking_water', 'retired_tag'];
  expect(JSON.stringify(store.getParentSetting('focusAreas')) === '["drinking_water"]', 'unknown tags not dropped');
  ps.companionEnabled = 'yes'; // older "anything but false is on"
  expect(store.getParentSetting('companionEnabled') === true, 'legacy truthy switch');
  delete ps.tone; delete ps.focusAreas; delete ps.companionEnabled; delete ps.battleVideoIntroDelaySec;
});

await check('updateParentSettings drops values that are not allowed and keeps the rest', async () => {
  const realWarn = console.warn; let warned = '';
  console.warn = (...a) => { warned += a.join(' '); };
  try {
    store.updateParentSettings({
      tone: 'gentle',
      maxDailyTurns: 12345,
      battleVideoEnabled: false,
      battleVideoIntroDelaySec: 5,
      restrictedTopics: ['spiders']
    });
    store.updateParentSettings({
      battleVideoEnabled: 'nope',
      battleVideoIntroDelaySec: 45
    });
  } finally { console.warn = realWarn; }
  const ps = store.getState().parentSettings;
  expect(ps.tone === 'gentle', 'valid tone not saved');
  expect(ps.maxDailyTurns !== 12345, 'invalid turn limit saved');
  expect(ps.battleVideoEnabled === false, 'valid battleVideoEnabled not saved or overwritten by invalid value');
  expect(ps.battleVideoIntroDelaySec === 5, 'valid battleVideoIntroDelaySec not saved or overwritten by invalid value');
  expect(JSON.stringify(ps.restrictedTopics) === '["spiders"]', 'non-schema key not passed through');
  expect(/maxDailyTurns/.test(warned), 'no warning for the dropped key');
  expect(/battleVideoEnabled/.test(warned) && /battleVideoIntroDelaySec/.test(warned), 'no warning for dropped video settings');
  store.updateParentSettings({ battleVideoEnabled: true, battleVideoIntroDelaySec: 15 });
});

await check('getCompanionRules reads through the schema', async () => {
  store.updateParentSettings({ tone: 'focused', bedtimeHour: 21 });
  const r = store.getCompanionRules();
  expect(r.tone === 'focused' && r.bedtimeHour === 21 && r.companionEnabled === true && r.maxDailyTurns === 30, JSON.stringify(r));
});

await check('each domain-owned settings panel renders its own controls without third-level tabs', async () => {
  const ctx = { heroes: store.getState().heroes, settings: store.getState().parentSettings };
  const sec = panel.renderSecuritySection(ctx);
  expect(sec.includes('parent-setting-pin-input'), 'security: parent-setting-pin-input missing');
  expect(!sec.includes('companion-tone-btn'), 'Security section also drew Rex controls');
  expect(!sec.includes('settings-section-tabs'), 'third-level settings-section-tabs must not render');
  for (const n of ['parent-fridge-mode-btn', 'troubleshooting-app-info-section', 'admin-settings-clear-pending-btn', 'parent-reload-latest-btn', 'credits-section']) {
    expect(sec.includes(n), `security: ${n} missing`);
  }
  expect(!sec.includes('developer-preview-section'), 'security: developer-preview-section must be hidden by default in non-dev builds');
  expect(!sec.includes('parent-simulate-battle-btn'), 'security: parent-simulate-battle-btn must be hidden by default in non-dev builds');

  const secDev = panel.renderSecuritySection({ ...ctx, showDeveloperPreview: true });
  expect(secDev.includes('developer-preview-section') && secDev.includes('parent-simulate-battle-btn'), 'security (dev): developer preview must render when showDeveloperPreview is true');

  const kidControls = (ctx.heroes || []).map((h) => panel.renderKidLearningControls(h)).join('');
  expect(kidControls.includes('kid-diff-btn'), 'kids: kid-diff-btn missing');

  const rex = panel.renderRexSection(ctx);
  for (const n of ['admin-companion-enabled-toggle', 'admin-rex-autolisten-toggle', 'companion-tone-btn', 'companion-turns-btn', 'companion-focus-tag-btn', 'companion-bedtime-btn', 'rex-open-story-controls-btn', 'rex-voice-select-btn', 'admin-test-rex-voice-btn', 'companion-phrases-section']) {
    expect(rex.includes(n), `rex: ${n} missing`);
  }
  expect(!rex.includes('admin-restricted-topics-input'), 'rex: duplicate blocked topics input must be removed');

  const routines = panel.renderDentalRoutinesSection(ctx);
  for (const n of ['ar-duration-btn', 'motion-sensitivity-btn', 'admin-battle-video-enabled-toggle', 'battle-video-delay-btn', 'hygiene-reminder-toggle-btn']) {
    expect(routines.includes(n), `routines: ${n} missing`);
  }
});

await check('schema buttons show the saved choice and keep numbers as numbers', async () => {
  store.updateParentSettings({ maxDailyTurns: 999, arBattleDuration: 60 });
  const html = panel.renderSettingControl('maxDailyTurns', store.getState().parentSettings);
  expect(/data-companion-turns="999"[^>]*aria-pressed="true"/.test(html), 'Unlimited not shown as selected');
  const entry = schema.getSettingSchema('arBattleDuration');
  expect(schema.parseOptionValue(entry, '180') === 180, 'option value not parsed back to a number');
  expect(schema.parseOptionValue(entry, '45') === undefined, 'unknown option accepted');
});

await check('Rex rule changes reach the server copy once per burst of taps', async () => {
  const calls = [];
  const real = cloudFunctionsService.updateCompanionSettings;
  cloudFunctionsService.updateCompanionSettings = async (args) => { calls.push(args); return { status: 'success' }; };
  try {
    const p1 = panel.scheduleRexRulesSync({ delayMs: 20 });
    panel.scheduleRexRulesSync({ delayMs: 20 });
    const p3 = panel.scheduleRexRulesSync({ delayMs: 20 });
    await sleep(60);
    const kids = (store.getState().heroes || []).filter((h) => h && h.id).length;
    expect(calls.length === kids, `expected one call per kid (${kids}), got ${calls.length}`);
    expect(calls.every((c) => c.settings && c.settings.tone === store.getCompanionRules().tone), 'rules not sent');
    expect(await p3 === true, 'last scheduled sync did not report success');
    void p1;
  } finally {
    cloudFunctionsService.updateCompanionSettings = real;
  }
});

await check('every unlock opens the Parent Panel on the Action Inbox', async () => {
  portal.setActiveAdminTab('security');
  store.unlockParentSession(Date.now() + 60000);
  const html = portal.renderParentPortalView();
  expect(/data-admin-tab="approvals"[^>]*aria-current="page"|aria-current="page"[^>]*data-admin-tab="approvals"/.test(html)
    || !html.includes('id="security-access-section"'), 'panel did not open on the Action Inbox');
  expect(!html.includes('id="security-access-section"'), 'security tab still showing after unlock');
  store.lockParentSession();
});

console.log(`\nTEST RESULTS: ${passed} PASSED, ${failed} FAILED`);
process.exit(failed > 0 ? 1 : 0);
