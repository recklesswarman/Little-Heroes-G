/**
 * scratch/verify_kid_parent_messages.mjs
 *
 * Unit tests for delivering and answering parent messages in the web kid app:
 * - walletService kid_messages real-time listener (_buildMapStreamSpec), heroId filtering,
 *   expireAt exclusion, newest-first sorting, and optimistic reply reconciliation
 * - ledgerClient.replyToMessage callable contract, validation, alreadyDone, and offline outbox retry
 * - DashboardView parent message card in starter & full dashboards, HTML escaping, hero switching,
 *   tap-to-hear speakCompanion invocation, 6 MESSAGE_REPLIES choices, and duplicate-reply prevention
 */

import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { store } from '../src/state/store.js';
import { walletService } from '../src/services/walletService.js';
import { ledgerClient } from '../src/services/ledgerClient.js';
import { MESSAGE_REPLIES } from '../shared/ledger/messages.js';
import {
  renderDashboardView,
  attachDashboardListeners,
  resetDashboardAsyncState
} from '../src/views/DashboardView.js';
import { setParentMessageVoiceForTest } from '../src/components/parentMessagesCard.js';

let failures = 0;
async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures += 1;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function makeSnapshot(docs, fromCache = false) {
  return {
    metadata: { fromCache },
    forEach(cb) {
      for (const d of docs) {
        cb({ id: d.id, data: () => ({ ...d.data }) });
      }
    }
  };
}

function setupTwoHeroStore({ onboardingStage = 'completed' } = {}) {
  localStorage.clear();
  store.reloadState();
  const state = store.getState();
  state.heroes = [
    { id: 'hero_maya', name: 'Maya', avatar: '', level: 3, xp: 40, xpNext: 100, streak: 2, activePetId: 'rex', coins: 20, points: 10 },
    { id: 'hero_leo', name: 'Leo', avatar: '', level: 2, xp: 10, xpNext: 100, streak: 1, activePetId: 'stego', coins: 15, points: 5 }
  ];
  state.selectedHero = state.heroes[0];
  state.household = {
    ...(state.household || {}),
    syncCode: 'FAMMSG1',
    onboardingStage
  };
  ledgerClient.setActiveHouseholdCode('FAMMSG1');
}

console.log('🧪 Kid Parent Messages Unit Tests\n');

// ---------------------------------------------------------------------------
// 1. walletService kid_messages stream, filtering, expiry, sorting
// ---------------------------------------------------------------------------
await test('walletService attaches kid_messages via _buildMapStreamSpec, filters by heroId & expireAt, and sorts newest first', () => {
  walletService._resetForTest();
  const nowMs = Date.parse('2026-06-15T12:00:00.000Z');
  const attached = new Map();
  const mockApi = {
    collection: (_db, ...segs) => ({ path: segs.join('/') }),
    query: (ref) => ref,
    where: () => ({}),
    getDocsFromServer: async () => makeSnapshot([]),
    onSnapshot(ref, optsOrNext, maybeNext) {
      const onNext = typeof optsOrNext === 'function' ? optsOrNext : maybeNext;
      attached.set(ref.path, onNext);
      return () => {};
    }
  };
  walletService._setTestHooks({ firestore: { fake: true }, firestoreApi: mockApi, now: () => nowMs });
  try {
    walletService.start('FAMMSG1');
    assert.equal(walletService.isStreamAttached('kid_messages'), false, 'demand-gated before ensureKidMessages');
    assert.equal(walletService.ensureKidMessages(), true);
    assert.equal(walletService.isStreamAttached('kid_messages'), true);
    assert.ok(attached.has('households/FAMMSG1/kid_messages'));

    const onMessagesSnap = attached.get('households/FAMMSG1/kid_messages');
    onMessagesSnap(makeSnapshot([
      {
        id: 'm_old_maya',
        data: {
          messageId: 'm_old_maya',
          heroId: 'hero_maya',
          text: 'Older active note',
          sentAt: '2026-06-14T08:00:00.000Z',
          expireAt: { toMillis: () => Date.parse('2026-07-14T08:00:00.000Z') }
        }
      },
      {
        id: 'm_new_maya',
        data: {
          messageId: 'm_new_maya',
          heroId: 'hero_maya',
          text: 'Newest active note',
          sentAt: '2026-06-15T11:30:00.000Z',
          expireAt: { seconds: Math.floor(Date.parse('2026-07-15T11:30:00.000Z') / 1000), nanoseconds: 0 }
        }
      },
      {
        id: 'm_expired_maya',
        data: {
          messageId: 'm_expired_maya',
          heroId: 'hero_maya',
          text: 'Expired note',
          sentAt: '2026-05-01T10:00:00.000Z',
          expireAt: { toMillis: () => nowMs } // <= nowMs is expired
        }
      },
      {
        id: 'm_other_leo',
        data: {
          messageId: 'm_other_leo',
          heroId: 'hero_leo',
          text: 'Note for Leo only',
          sentAt: '2026-06-15T11:45:00.000Z',
          expireAt: '2026-07-15T11:45:00.000Z'
        }
      }
    ]));

    const mayaMsgs = walletService.getKidMessages('hero_maya');
    assert.deepEqual(mayaMsgs.map((m) => m.messageId), ['m_new_maya', 'm_old_maya']);
    const leoMsgs = walletService.getKidMessages('hero_leo');
    assert.deepEqual(leoMsgs.map((m) => m.messageId), ['m_other_leo']);

    // Optimistic reply merges until server snapshot arrives with reply
    walletService.applyOptimisticMessageReply('m_new_maya', 'heart', { pending: true });
    assert.equal(walletService.getKidMessages('hero_maya')[0].reply, 'heart');
    assert.equal(walletService.getKidMessages('hero_maya')[0].pendingReply, true);

    onMessagesSnap(makeSnapshot([
      {
        id: 'm_new_maya',
        data: {
          messageId: 'm_new_maya',
          heroId: 'hero_maya',
          text: 'Newest active note',
          sentAt: '2026-06-15T11:30:00.000Z',
          expireAt: { toMillis: () => Date.parse('2026-07-15T11:30:00.000Z') },
          reply: 'heart',
          repliedAt: '2026-06-15T12:01:00.000Z'
        }
      }
    ]));
    const converged = walletService.getKidMessages('hero_maya')[0];
    assert.equal(converged.reply, 'heart');
    assert.equal(converged.pendingReply, undefined, 'optimistic pending flag cleared on server convergence');
  } finally {
    walletService._resetForTest();
  }
});

// ---------------------------------------------------------------------------
// 2. ledgerClient.replyToMessage contract, validation, alreadyDone, outbox retry
// ---------------------------------------------------------------------------
await test('ledgerClient.replyToMessage validates inputs, sends replyToMessage action, handles alreadyDone & offline outbox retry', async () => {
  ledgerClient._resetForTest();
  ledgerClient.setActiveHouseholdCode('FAMMSG1');

  await assert.rejects(
    () => ledgerClient.replyToMessage({ messageId: 'm1', heroId: 'hero_maya', reply: 'invalid_emoji' }),
    (err) => err.code === 'invalid-argument'
  );

  const calls = [];
  ledgerClient.setCallableForTest(async (payload) => {
    calls.push(payload);
    return { replied: true, alreadyDone: true };
  });

  const res = await ledgerClient.replyToMessage({
    messageId: 'm1_hero_maya',
    heroId: 'hero_maya',
    reply: 'party'
  });
  assert.deepEqual(res, { replied: true, alreadyDone: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].action, 'replyToMessage');
  assert.equal(calls[0].code, 'FAMMSG1');
  assert.deepEqual(calls[0].args, {
    messageId: 'm1_hero_maya',
    heroId: 'hero_maya',
    reply: 'party'
  });

  // Network error queues in persistent outbox and flushes cleanly when back online
  ledgerClient.setCallableForTest(async () => {
    const err = new Error('Network offline');
    err.code = 'unavailable';
    throw err;
  });
  const queued = await ledgerClient.replyToMessage({
    messageId: 'm2_hero_maya',
    heroId: 'hero_maya',
    reply: 'hug'
  });
  assert.equal(queued.queued, true);
  const outbox = ledgerClient.readOutbox();
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].action, 'replyToMessage');
  assert.deepEqual(outbox[0].args, {
    messageId: 'm2_hero_maya',
    heroId: 'hero_maya',
    reply: 'hug'
  });

  const flushedPayloads = [];
  ledgerClient.setCallableForTest(async (payload) => {
    flushedPayloads.push(payload);
    return { replied: true, alreadyDone: false };
  });
  const flushRes = await ledgerClient.flushOutbox();
  assert.equal(flushRes.flushed, 1);
  assert.equal(flushRes.remaining, 0);
  assert.equal(flushedPayloads[0].action, 'replyToMessage');
  assert.equal(flushedPayloads[0].args.reply, 'hug');

  ledgerClient._resetForTest();
});

// ---------------------------------------------------------------------------
// 3. DashboardView renders in starter & full dashboards, escapes HTML, filters by hero
// ---------------------------------------------------------------------------
await test('DashboardView renders parent messages in starter and full dashboards, escapes HTML, and filters when switching heroes', () => {
  walletService._resetForTest();
  resetDashboardAsyncState();
  const futureExpire = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const pastExpire = new Date(Date.now() - 1000).toISOString();

  walletService._injectSnapshotForTest({
    kidMessages: [
      {
        messageId: 'msg_maya_xss',
        heroId: 'hero_maya',
        text: 'Great job <img src=x onerror=alert(1)> & keep shining!',
        sentAt: '2026-06-15T12:00:00.000Z',
        expireAt: futureExpire
      },
      {
        messageId: 'msg_maya_expired',
        heroId: 'hero_maya',
        text: 'Should never render because expired',
        sentAt: '2026-05-01T12:00:00.000Z',
        expireAt: pastExpire
      },
      {
        messageId: 'msg_leo_answered',
        heroId: 'hero_leo',
        text: 'Proud of you Leo!',
        sentAt: '2026-06-15T11:00:00.000Z',
        expireAt: futureExpire,
        reply: 'thumbs_up',
        repliedAt: '2026-06-15T11:05:00.000Z'
      }
    ]
  });

  // Starter dashboard
  setupTwoHeroStore({ onboardingStage: 'first_quest' });
  const starterHtml = renderDashboardView();
  assert.ok(starterHtml.includes('data-purpose="parent-messages-section"'), 'starter dashboard renders parent messages');
  assert.ok(starterHtml.includes('data-parent-message-card="msg_maya_xss"'));
  assert.ok(!starterHtml.includes('<img src=x onerror=alert(1)>'), 'raw HTML payload must be escaped');
  assert.ok(starterHtml.includes('&lt;img src=x onerror=alert(1)&gt; &amp; keep shining!'));
  assert.ok(!starterHtml.includes('msg_maya_expired'), 'expired message hidden');
  assert.ok(!starterHtml.includes('msg_leo_answered'), 'other hero message hidden');

  // All 6 MESSAGE_REPLIES choices appear on unanswered message
  for (const key of Object.keys(MESSAGE_REPLIES)) {
    assert.ok(starterHtml.includes(`data-reply-key="${key}"`), `starter dashboard includes reply button for ${key}`);
  }

  // Full dashboard for Maya
  setupTwoHeroStore({ onboardingStage: 'completed' });
  const fullMayaHtml = renderDashboardView();
  assert.ok(fullMayaHtml.includes('data-purpose="parent-messages-section"'), 'full dashboard renders parent messages');
  assert.ok(fullMayaHtml.includes('data-parent-message-card="msg_maya_xss"'));
  assert.ok(!fullMayaHtml.includes('msg_leo_answered'));

  // Switch active hero to Leo
  const state = store.getState();
  state.selectedHero = state.heroes[1];
  const fullLeoHtml = renderDashboardView();
  assert.ok(fullLeoHtml.includes('data-parent-message-card="msg_leo_answered"'), 'Leo sees his message');
  assert.ok(fullLeoHtml.includes('data-message-answered="true"'), 'Leo sees answered state');
  assert.ok(fullLeoHtml.includes('data-message-reply="thumbs_up"'), 'Leo sees thumbs_up reply');
  assert.ok(!fullLeoHtml.includes('parent-message-reply-btn'), 'answered message disables/hides duplicate reply buttons');
  assert.ok(!fullLeoHtml.includes('msg_maya_xss'), 'Maya message hidden when Leo is active');

  walletService._resetForTest();
  resetDashboardAsyncState();
});

// ---------------------------------------------------------------------------
// 4. Tap-to-hear calls speakCompanion only on user tap, and emoji reply updates state
// ---------------------------------------------------------------------------
await test('DashboardView tap-to-hear invokes speakCompanion only on click and emoji reply calls replyToMessage without duplicate sends', async () => {
  walletService._resetForTest();
  ledgerClient._resetForTest();
  resetDashboardAsyncState();
  setupTwoHeroStore({ onboardingStage: 'completed' });

  const futureExpire = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  walletService._injectSnapshotForTest({
    kidMessages: [
      {
        messageId: 'msg_tap_1',
        heroId: 'hero_maya',
        text: "You're doing awesome today!",
        sentAt: '2026-06-15T12:00:00.000Z',
        expireAt: futureExpire
      }
    ]
  });

  const spoken = [];
  setParentMessageVoiceForTest((text, petId, onEnded) => {
    spoken.push({ text, petId });
    if (typeof onEnded === 'function') onEnded();
  });

  const html = renderDashboardView();
  assert.equal(spoken.length, 0, 'speakCompanion must NOT auto-play on render');

  document.body.setMockHtml(html);
  attachDashboardListeners();
  assert.equal(spoken.length, 0, 'speakCompanion must NOT auto-play on attach');

  // Tap message card to hear it
  const speakBtn = document.querySelector('.parent-message-speak-btn');
  assert.ok(speakBtn, 'found tap-to-hear button');
  speakBtn.click();
  assert.equal(spoken.length, 1);
  assert.equal(spoken[0].text, "You're doing awesome today!", 'raw unescaped text passed to speakCompanion');

  // Tap emoji reply button (heart) and verify duplicate tap is ignored
  const ledgerCalls = [];
  let resolveCall = null;
  ledgerClient.setCallableForTest((payload) => {
    ledgerCalls.push(payload);
    return new Promise((resolve) => {
      resolveCall = resolve;
    });
  });

  const heartBtn = document.querySelector('.parent-message-reply-btn[data-reply-key="heart"]');
  const smileBtn = document.querySelector('.parent-message-reply-btn[data-reply-key="smile"]');
  assert.ok(heartBtn && smileBtn, 'found emoji reply buttons');

  heartBtn.click();
  smileBtn.click(); // duplicate click while first is in flight
  assert.equal(ledgerCalls.length, 1, 'duplicate click must not send a second replyToMessage call');
  assert.equal(ledgerCalls[0].action, 'replyToMessage');
  assert.deepEqual(ledgerCalls[0].args, {
    messageId: 'msg_tap_1',
    heroId: 'hero_maya',
    reply: 'heart'
  });

  // Optimistic answered state renders immediately
  const optimisticHtml = renderDashboardView();
  assert.ok(optimisticHtml.includes('data-message-answered="true"'));
  assert.ok(optimisticHtml.includes('data-message-reply="heart"'));
  assert.ok(!optimisticHtml.includes('parent-message-reply-btn'));

  resolveCall({ replied: true, alreadyDone: true });
  await new Promise((r) => setTimeout(r, 0));

  const settledHtml = renderDashboardView();
  assert.ok(settledHtml.includes('data-message-answered="true"'));
  assert.ok(settledHtml.includes('data-message-reply="heart"'));

  walletService._resetForTest();
  ledgerClient._resetForTest();
  resetDashboardAsyncState();
});

// ---------------------------------------------------------------------------
// 5. Offline queued reply keeps child's tap; deterministic error rolls back optimistic reply
// ---------------------------------------------------------------------------
await test('DashboardView preserves queued offline reply and clears optimistic reply on server rejection', async () => {
  walletService._resetForTest();
  ledgerClient._resetForTest();
  resetDashboardAsyncState();
  setupTwoHeroStore({ onboardingStage: 'completed' });

  const futureExpire = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  walletService._injectSnapshotForTest({
    kidMessages: [
      {
        messageId: 'msg_offline_1',
        heroId: 'hero_maya',
        text: 'Don\'t forget your water bottle!',
        sentAt: '2026-06-15T12:00:00.000Z',
        expireAt: futureExpire
      },
      {
        messageId: 'msg_error_1',
        heroId: 'hero_maya',
        text: 'Already answered elsewhere',
        sentAt: '2026-06-15T11:00:00.000Z',
        expireAt: futureExpire
      }
    ]
  });

  // 1) Offline network error -> queued in outbox and kept visible as pending
  ledgerClient.setCallableForTest(async () => {
    const err = new Error('offline');
    err.code = 'unavailable';
    throw err;
  });
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();
  const offlineBtn = Array.from(document.querySelectorAll('.parent-message-reply-btn')).find(
    (b) => b.getAttribute('data-message-id') === 'msg_offline_1' && b.getAttribute('data-reply-key') === 'laugh'
  );
  assert.ok(offlineBtn);
  offlineBtn.click();
  await new Promise((r) => setTimeout(r, 10));

  const queuedHtml = renderDashboardView();
  assert.ok(queuedHtml.includes('data-message-reply="laugh"'), 'queued reply stays visible');
  assert.ok(queuedHtml.includes('data-reply-pending="true"'), 'queued reply shows pending indicator');
  assert.equal(ledgerClient.readOutbox().length, 1);

  // 2) Deterministic server rejection -> reverts optimistic reply
  ledgerClient.setCallableForTest(async () => {
    const err = new Error('This message already has an answer');
    err.code = 'failed-precondition';
    throw err;
  });
  document.body.setMockHtml(renderDashboardView());
  attachDashboardListeners();
  const errBtn = Array.from(document.querySelectorAll('.parent-message-reply-btn')).find(
    (b) => b.getAttribute('data-message-id') === 'msg_error_1' && b.getAttribute('data-reply-key') === 'hug'
  );
  assert.ok(errBtn);
  errBtn.click();
  await new Promise((r) => setTimeout(r, 10));

  const afterErrHtml = renderDashboardView();
  assert.ok(!afterErrHtml.includes('data-message-reply="hug"'), 'rejected reply rolled back');
  assert.ok(afterErrHtml.includes('data-parent-message-card="msg_error_1" data-message-answered="false"'));

  walletService._resetForTest();
  ledgerClient._resetForTest();
  resetDashboardAsyncState();
});

if (failures > 0) {
  console.error(`\n❌ ${failures} kid parent message test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All kid parent message tests passed!');
process.exit(0);
