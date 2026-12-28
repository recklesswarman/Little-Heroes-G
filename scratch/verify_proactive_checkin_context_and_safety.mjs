import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { store } from '../src/state/store.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  buildProactiveCheckinPayload,
  selectProactiveTriggerType,
  buildProactiveCacheKey,
  resetDashboardAsyncState
} from '../src/views/DashboardView.js';
import {
  checkProactiveTriggerAGY,
  canRunProactiveCheckin,
  guardProactiveResult
} from '../src/services/proactiveCheckinService.js';

let passed = 0;
let failed = 0;

async function runCheck(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    passed += 1;
  } catch (err) {
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
    failed += 1;
  }
}

console.log('🧪 Proactive Check-In Hero Context, Trigger Selection & Safety Verification\n');

// ── 1. Cold-start guardrail: DashboardView does not statically import heroContextPayload or companionSafety
await runCheck('DashboardView keeps heroContextPayload and companionSafety inside deferred proactiveCheckinService path', () => {
  const dashSrc = readFileSync('src/views/DashboardView.js', 'utf8');
  assert.ok(!dashSrc.includes('heroContextPayload.js'), 'DashboardView.js must not statically import heroContextPayload.js');
  // Deferred import() is allowed (the chore photo check loads the guard on tap).
  assert.ok(!/^\s*(?:import|export)\s[^(;]*?['"][^'"]*companionSafety\.js['"]/m.test(dashSrc), 'DashboardView.js must not statically import companionSafety.js');
});

// ── 2. Deterministic local-time trigger selector ─────────────────────────────
await runCheck('selectProactiveTriggerType selects morning_streak, bedtime_checkin, weekly_recap, or null deterministically', () => {
  const baseHero = { id: 'h1', name: 'Nova', lastBrushedEvening: '', lastBrushedMorning: '' };
  const baseState = { selectedHero: baseHero, parentSettings: { bedtimeHour: 20 } };

  // Wednesday 08:30 -> morning_streak
  const wedMorning = new Date(2026, 2, 18, 8, 30, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, wedMorning), 'morning_streak');

  // Wednesday 14:00 -> out of window (null)
  const wedAfternoon = new Date(2026, 2, 18, 14, 0, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, wedAfternoon), null);

  // Wednesday 18:30 (before Rex's bedtime 20:00, not brushed) -> bedtime_checkin
  const wedEvening = new Date(2026, 2, 18, 18, 30, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, wedEvening), 'bedtime_checkin');

  // Wednesday 18:30 (already brushed evening) -> null
  const brushedState = {
    selectedHero: { ...baseHero, lastBrushedEvening: wedEvening.toDateString() },
    parentSettings: { bedtimeHour: 20 }
  };
  assert.equal(selectProactiveTriggerType(brushedState, wedEvening), null);

  // Wednesday 20:15 (past Rex's bedtime 20:00) -> null
  const wedLate = new Date(2026, 2, 18, 20, 15, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, wedLate), null);

  // Wednesday 05:30 (before 06:00) -> null
  const wedEarly = new Date(2026, 2, 18, 5, 30, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, wedEarly), null);

  // A household bedtime of 7:30 PM comes before Rex's 9 PM -> 17:45 is inside the window
  const lateRexState = { selectedHero: baseHero, parentSettings: { bedtimeHour: 21 } };
  store.bedtime = { enabled: true, start: '19:30', end: '07:00' };
  assert.equal(selectProactiveTriggerType(lateRexState, new Date(2026, 2, 18, 17, 45, 0, 0)), 'bedtime_checkin');

  // Off, or after midnight: Rex's own hour decides (21 -> 19:00..21:00)
  const wed1930 = new Date(2026, 2, 18, 19, 30, 0, 0);
  for (const bedtime of [{ enabled: false, start: '19:30', end: '07:00' }, { enabled: true, start: '00:30', end: '07:00' }]) {
    store.bedtime = bedtime;
    assert.equal(selectProactiveTriggerType(lateRexState, wedEvening), null);
    assert.equal(selectProactiveTriggerType(lateRexState, wed1930), 'bedtime_checkin');
  }
  store.bedtime = { enabled: true, start: '21:00', end: '07:00' };

  // Sunday 14:00 -> weekly_recap (2026-03-22 is a Sunday)
  const sunAfternoon = new Date(2026, 2, 22, 14, 0, 0, 0);
  assert.equal(sunAfternoon.getDay(), 0);
  assert.equal(selectProactiveTriggerType(baseState, sunAfternoon), 'weekly_recap');

  // Sunday 18:30 not brushed -> bedtime_checkin takes priority; once brushed -> weekly_recap
  const sunEvening = new Date(2026, 2, 22, 18, 30, 0, 0);
  assert.equal(selectProactiveTriggerType(baseState, sunEvening), 'bedtime_checkin');
  const sunEveningBrushed = {
    selectedHero: { ...baseHero, lastBrushedEvening: sunEvening.toDateString() },
    parentSettings: { bedtimeHour: 20 }
  };
  assert.equal(selectProactiveTriggerType(sunEveningBrushed, sunEvening), 'weekly_recap');
});

// ── 3. companionEnabled gating ───────────────────────────────────────────────
await runCheck('companionEnabled=false skips proactive check-in in service and DashboardView and hides container', async () => {
  const origFetch = globalThis.fetch;
  const origLocation = window.location;
  const origHousehold = store.state.household;
  const origParentSettings = store.state.parentSettings;
  const origSelectedHero = store.state.selectedHero;
  const origHeroes = store.state.heroes;
  const origSetTimeout = globalThis.setTimeout;
  const RealDate = globalThis.Date;

  const pinnedMorning = new RealDate(2026, 2, 18, 8, 30, 0, 0).getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [pinnedMorning]));
    }
    static now() {
      return pinnedMorning;
    }
  };

  let fetchCount = 0;
  let scheduled4s = 0;
  globalThis.fetch = async () => {
    fetchCount += 1;
    return { ok: true, status: 200, json: async () => ({ should_notify: true, rex_message: { reply: 'Hi!' } }) };
  };
  globalThis.setTimeout = (fn, delay = 0) => {
    if (delay === 4000) scheduled4s += 1;
    return origSetTimeout(fn, delay);
  };

  try {
    if (typeof store.completeOnboarding === 'function') store.completeOnboarding();
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    const hero = { id: 'h_off', name: 'Sam', streak: 3, activePetId: '2', bedtimeCurfew: '20:00' };
    store.state.heroes = [hero];
    store.state.selectedHero = hero;
    store.state.household = { syncCode: 'FAM_3333', onboardingStage: 'completed' };
    store.state.parentSettings = { ...(origParentSettings || {}), companionEnabled: false };

    assert.equal(canRunProactiveCheckin(store.getState(), { win: window }), false);
    const directRes = await checkProactiveTriggerAGY({ triggerType: 'morning_streak', heroName: 'Sam' });
    assert.equal(directRes, null, 'checkProactiveTriggerAGY must return null when companionEnabled is false');
    assert.equal(fetchCount, 0, 'no network request should fire when companionEnabled is false');

    resetDashboardAsyncState();
    const html = renderDashboardView();
    attachDashboardListeners();

    assert.equal(scheduled4s, 0, 'DashboardView must not schedule proactive timer when companionEnabled is false');
    assert.ok(
      html.includes('id="rex-proactive-container" class="hidden"'),
      '#rex-proactive-container must render hidden when companionEnabled is false'
    );
  } finally {
    resetDashboardAsyncState();
    globalThis.Date = RealDate;
    globalThis.setTimeout = origSetTimeout;
    globalThis.fetch = origFetch;
    window.location = origLocation;
    store.state.household = origHousehold;
    store.state.parentSettings = origParentSettings;
    store.state.selectedHero = origSelectedHero;
    store.state.heroes = origHeroes;
  }
});

// ── 4. petId, sanitized heroContext, and guardRexData filtering ──────────────
await runCheck('checkProactiveTriggerAGY sends petId + sanitized heroContext and filters blocked topics via guardRexData', async () => {
  const origFetch = globalThis.fetch;
  const origLocation = window.location;
  const origHousehold = store.state.household;
  const origParentSettings = store.state.parentSettings;
  const origStoryControls = store.state.storyControls;
  const origSelectedHero = store.state.selectedHero;
  const origHeroes = store.state.heroes;
  const origLogSafety = store.logStorySafetyEvent;

  const loggedEvents = [];
  const sentBodies = [];

  try {
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    const hero = {
      id: 'h_luna',
      name: 'Maya',
      streak: 6,
      activePetId: '2',
      readingLevel: 'independent',
      gameDifficulty: 'hard',
      interests: ['space', 'robots'],
      focusHabits: ['reading', 'brush_teeth'],
      bedtimeCurfew: '20:00'
    };
    store.state.heroes = [hero];
    store.state.selectedHero = hero;
    store.state.household = { syncCode: 'FAM_4444', onboardingStage: 'completed' };
    store.state.parentSettings = {
      ...(origParentSettings || {}),
      companionEnabled: true,
      tone: 'gentle',
      storyControls: { avoidTopics: ['spiders'] },
      restrictedTopics: ['zombies']
    };
    store.logStorySafetyEvent = (evt) => {
      loggedEvents.push(evt);
    };

    // 4a. Safe reply passes through with petId and sanitized heroContext sent
    globalThis.fetch = async (url, init) => {
      sentBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          should_notify: true,
          trigger_type: 'morning_streak',
          rex_message: {
            reply: 'Good morning Maya! Ready for a space adventure today?',
            emotion: 'excited',
            voice_tone: 'gentle',
            suggested_action: 'navigate:quest_map'
          }
        })
      };
    };

    const morningPayload = buildProactiveCheckinPayload(store.getState(), new Date(2026, 2, 18, 8, 15, 0, 0));
    assert.equal(morningPayload.triggerType, 'morning_streak');
    const safeResult = await checkProactiveTriggerAGY(morningPayload);
    assert.equal(sentBodies.length, 1);
    assert.equal(sentBodies[0].triggerType, 'morning_streak');
    assert.ok(sentBodies[0].petId, 'outgoing payload must include petId');
    assert.equal(sentBodies[0].heroContext.childName, 'Maya');
    assert.equal(sentBodies[0].heroContext.readingLevel, 'independent');
    assert.equal(sentBodies[0].heroContext.gameDifficulty, 'hard');
    assert.equal(sentBodies[0].heroContext.tone, 'gentle');
    assert.deepEqual(sentBodies[0].heroContext.interests, ['space', 'robots']);
    assert.ok(sentBodies[0].heroContext.avoidTopics.includes('spiders'));
    assert.ok(sentBodies[0].heroContext.avoidTopics.includes('zombies'));
    assert.equal(safeResult.rex_message.reply, 'Good morning Maya! Ready for a space adventure today?');
    assert.equal(safeResult.rex_message.suggested_action, 'navigate:quest_map');
    assert.equal(loggedEvents.length, 0);

    // 4b. Reply mentioning a blocked topic is replaced, logs a safety event, and drops suggested_action
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        should_notify: true,
        trigger_type: 'bedtime_checkin',
        rex_message: {
          reply: 'Watch out for zombies and spiders before bedtime, Maya!',
          emotion: 'excited',
          voice_tone: 'energetic',
          suggested_action: 'launch:battle',
          habit_awarded: 'brush_teeth_pm'
        }
      })
    });

    const blockedResult = await checkProactiveTriggerAGY({
      triggerType: 'bedtime_checkin',
      heroName: 'Maya',
      petId: '2'
    });
    assert.ok(blockedResult.rex_message.reply, 'blocked reply must be replaced with a safe line');
    assert.ok(!/zombies|spiders/i.test(blockedResult.rex_message.reply), 'safe replacement must not contain blocked topics');
    assert.equal(blockedResult.rex_message.suggested_action, undefined, 'blocked reply must drop suggested_action');
    assert.equal(blockedResult.rex_message.habit_awarded, undefined, 'blocked reply must drop habit_awarded');
    assert.equal(blockedResult.rex_message.emotion, 'calm');
    assert.equal(blockedResult.rex_message.voice_tone, 'gentle');
    assert.equal(loggedEvents.length, 1, 'blocked proactive reply must log a safety event');
    assert.equal(loggedEvents[0].kind, 'chat-reply-blocked');

    // Direct guardProactiveResult sanity check
    const directGuarded = guardProactiveResult({
      should_notify: true,
      rex_message: { reply: 'Giant spiders!', suggested_action: 'launch:battle' }
    });
    assert.equal(directGuarded.rex_message.suggested_action, undefined);
  } finally {
    globalThis.fetch = origFetch;
    window.location = origLocation;
    store.state.household = origHousehold;
    store.state.parentSettings = origParentSettings;
    store.state.storyControls = origStoryControls;
    store.state.selectedHero = origSelectedHero;
    store.state.heroes = origHeroes;
    store.logStorySafetyEvent = origLogSafety;
  }
});

// ── 5. Cache key invalidation on pet switch and routine window change ────────
await runCheck('buildProactiveCacheKey includes heroId, active petId, and trigger window', () => {
  const origSelectedHero = store.state.selectedHero;
  const origGetActivePet = store.getActivePet;
  try {
    const hero = { id: 'h_cache', name: 'Leo', activePetId: '1', bedtimeCurfew: '20:00' };
    store.state.selectedHero = hero;
    store.getActivePet = () => ({ id: '1', name: 'Rex the Dino' });

    const morning = new Date(2026, 2, 18, 8, 0, 0, 0);
    const evening = new Date(2026, 2, 18, 19, 0, 0, 0);
    const midday = new Date(2026, 2, 18, 14, 0, 0, 0);

    const keyMorningRex = buildProactiveCacheKey(store.getState(), morning);
    const keyEveningRex = buildProactiveCacheKey(store.getState(), evening);
    const keyMidday = buildProactiveCacheKey(store.getState(), midday);

    assert.equal(keyMidday, null, 'out-of-window midday should produce null cache key');
    assert.notEqual(keyMorningRex, keyEveningRex, 'morning and evening windows must have distinct cache keys');

    // Switch active pet -> distinct cache key
    store.state.selectedHero = { ...hero, activePetId: '2' };
    store.getActivePet = () => ({ id: '2', name: 'Luna the Owl' });
    const keyMorningLuna = buildProactiveCacheKey(store.getState(), morning);
    assert.notEqual(keyMorningRex, keyMorningLuna, 'switching active pet must produce a distinct cache key');
    assert.ok(keyMorningLuna.includes(':2:morning_streak:'), `expected petId and triggerType in key, got ${keyMorningLuna}`);
  } finally {
    store.state.selectedHero = origSelectedHero;
    store.getActivePet = origGetActivePet;
  }
});

// ── 6. Custom activePet forwarding on /api/rex/proactive ─────────────────────
await runCheck('checkProactiveTriggerAGY sends compact custom activePet when isCustom is true and omits it for built-in pets', async () => {
  const origFetch = globalThis.fetch;
  const origLocation = window.location;
  const origHousehold = store.state.household;
  const origParentSettings = store.state.parentSettings;
  const origSelectedHero = store.state.selectedHero;
  const origHeroes = store.state.heroes;
  const origGetActivePet = store.getActivePet;

  const sentBodies = [];
  try {
    window.location = { ...origLocation, hostname: '127.0.0.1', port: '8000' };
    const hero = {
      id: 'h_custom_pet',
      name: 'Maya',
      streak: 5,
      activePetId: 'custom_owl_1',
      readingLevel: 'independent',
      gameDifficulty: 'hard'
    };
    store.state.heroes = [hero];
    store.state.selectedHero = hero;
    store.state.household = { syncCode: 'FAM_5555', onboardingStage: 'completed' };
    store.state.parentSettings = { ...(origParentSettings || {}), companionEnabled: true };

    globalThis.fetch = async (url, init) => {
      sentBodies.push(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({
          should_notify: true,
          trigger_type: 'bedtime_checkin',
          rex_message: {
            reply: 'Time to brush, Maya!',
            emotion: 'happy',
            voice_tone: 'gentle'
          }
        })
      };
    };

    // 6a. Built-in pet must omit activePet
    store.getActivePet = () => ({ id: '2', name: 'Luna the Owl', shortName: 'Luna', isCustom: false });
    await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Maya', petId: '2' });
    assert.equal(sentBodies.length, 1);
    assert.equal('activePet' in sentBodies[0], false, 'built-in pet must omit activePet from proactive payload');

    // 6b. Custom pet must include compact sanitized activePet
    store.getActivePet = () => ({
      id: 'custom_owl_1',
      name: '  Starlight Owl  ',
      shortName: 'Star',
      species: 'owl',
      archetype: 'celestial owl',
      backstory: 'Guards sleepy dreams across the galaxy ' + 'x'.repeat(140),
      assignedHabit: 'Brushing Teeth',
      customVoiceLines: ['  Hoot hooray!  ', 'Shine bright!', 'Third line ignored'],
      secretInternalBlob: 'must-not-be-sent',
      isCustom: true
    });
    await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Maya', petId: 'custom_owl_1' });
    assert.equal(sentBodies.length, 2);
    const customPetPayload = sentBodies[1].activePet;
    assert.ok(customPetPayload, 'custom pet must include activePet in proactive payload');
    assert.equal(customPetPayload.isCustom, true);
    assert.equal(customPetPayload.id, 'custom_owl_1');
    assert.equal(customPetPayload.name, 'Starlight Owl');
    assert.equal(customPetPayload.shortName, 'Star');
    assert.equal(customPetPayload.archetype, 'celestial owl');
    assert.equal(customPetPayload.assignedHabit, 'Brushing Teeth');
    assert.equal(customPetPayload.backstory.length, 120, 'backstory must be capped at 120 chars');
    assert.deepEqual(customPetPayload.customVoiceLines, ['Hoot hooray!', 'Shine bright!']);
    assert.equal('secretInternalBlob' in customPetPayload, false, 'unrecognized custom pet fields must not be forwarded');
  } finally {
    globalThis.fetch = origFetch;
    window.location = origLocation;
    store.state.household = origHousehold;
    store.state.parentSettings = origParentSettings;
    store.state.selectedHero = origSelectedHero;
    store.state.heroes = origHeroes;
    store.getActivePet = origGetActivePet;
  }
});

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);
