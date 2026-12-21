import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import {
  talkToRexAGY,
  getBattleCoachAdvice,
  checkProactiveTriggerAGY,
} from '../src/services/heroAgentService.js';
import { rexEngine } from '../src/services/rexCompanionEngine.js';

const origFetch = globalThis.fetch;
const origSpeak = rexEngine.speak;
const origHousehold = store.state.household;
const origSelectedHero = store.state.selectedHero;
const RealDate = globalThis.Date;

function pinClockToNoon() {
  const noon = new RealDate();
  noon.setHours(12, 0, 0, 0);
  const start = noon.getTime();
  globalThis.Date = class extends RealDate {
    constructor(...args) {
      super(...(args.length ? args : [start]));
    }
    static now() {
      return start;
    }
  };
}

try {
  pinClockToNoon();
  rexEngine.speak = () => {};
  store.state.selectedHero = { ...(store.state.selectedHero || {}), id: 'hero_1', name: 'Leo' };

  // 1. When no household is linked, AGY endpoints are skipped and canned fallbacks are returned.
  store.state.household = { id: '', syncCode: '' };
  const unlinkedAgyCalls = [];
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/api/rex/chat') || u.includes('/api/rex/battle-coach') || u.includes('/api/rex/proactive')) {
      unlinkedAgyCalls.push({ url: u, body: init?.body });
    }
    return { ok: false, status: 503, json: async () => ({}) };
  };

  const coachFallback = await getBattleCoachAdvice('plaque_monster', 80, 1, 90, 'laser_toothbrush', 'Leo');
  assert.ok(coachFallback.coach_text.includes('Leo'), 'battle coach fallback includes hero name');

  const proactiveFallback = await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Leo' });
  assert.strictEqual(proactiveFallback, null, 'proactive trigger returns null when no household is linked');

  const chatFallback = await talkToRexAGY('Hello Rex!', 'hero_1', 'rex');
  assert.ok(chatFallback?.reply && chatFallback.reply.length > 0, 'talkToRexAGY returns canned reply when unlinked');

  const engineReply = await rexEngine.sendToRex('Tell me a joke!');
  assert.ok(engineReply && engineReply.length > 0, 'rexEngine returns local canned fallback when unlinked');

  assert.deepStrictEqual(
    unlinkedAgyCalls,
    [],
    `AGY endpoints must not be called when no household is linked; got ${JSON.stringify(unlinkedAgyCalls)}`
  );

  // 2. When a household IS linked, all AGY requests include householdId.
  store.state.household = { syncCode: 'FAM_9001' };
  const linkedBodies = {};
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes('/api/rex/agent')) {
      return { ok: false, status: 404, json: async () => ({}) };
    }
    if (u.includes('/api/rex/battle-coach')) {
      linkedBodies.battleCoach = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({
          coach_text: 'Scrub those molars, Leo!',
          suggested_move: 'scrub',
          target_quadrant: 1,
          urgency: 'normal',
        }),
      };
    }
    if (u.includes('/api/rex/proactive')) {
      linkedBodies.proactive = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ should_notify: true, trigger_type: 'bedtime_checkin' }),
      };
    }
    if (u.includes('/api/rex/chat')) {
      linkedBodies.chat = JSON.parse(init.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ reply: 'Rawr Leo! Great job today!', emotion: 'happy', voiceTone: 'playful' }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };

  await getBattleCoachAdvice('plaque_monster', 60, 2, 95, 'laser_toothbrush', 'Leo');
  await checkProactiveTriggerAGY({ triggerType: 'bedtime_checkin', heroName: 'Leo' });
  await talkToRexAGY('Hi Rex!', 'hero_1', 'rex');

  assert.strictEqual(linkedBodies.battleCoach?.householdId, 'FAM_9001');
  assert.strictEqual(linkedBodies.proactive?.householdId, 'FAM_9001');
  assert.strictEqual(linkedBodies.chat?.householdId, 'FAM_9001');

  console.log('PASS: frontend AGY callers pass householdId when linked and use canned fallbacks when unlinked');
} finally {
  globalThis.Date = RealDate;
  globalThis.fetch = origFetch;
  rexEngine.speak = origSpeak;
  store.state.household = origHousehold;
  store.state.selectedHero = origSelectedHero;
}
