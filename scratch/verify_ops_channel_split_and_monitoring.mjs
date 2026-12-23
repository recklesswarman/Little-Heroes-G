// Verification for ops/family ntfy channel split, server-side ops deduplication,
// client direct-fallback rejection for ops alerts, Worker ops topic routing,
// and Terraform GCP Cloud Monitoring + Billing Budget IaC.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_FAMILY_TOPIC,
  DEFAULT_OPS_TOPIC,
  FAMILY_NTFY_EVENT_KINDS,
  NTFY_CHANNELS,
  NTFY_EVENT_KINDS,
  NTFY_EVENTS,
  OPS_NTFY_EVENT_KINDS,
  buildNtfyRequest,
  getNtfyEventChannel,
  isFamilyNtfyEvent,
  isOpsNtfyEvent
} from '../src/services/ntfyEvents.js';
import {
  OPS_ALERT_COOLDOWN_MS,
  buildNtfyRequest as serverBuildNtfyRequest,
  createNotifyHandler,
  getNtfyConfig,
  handleNotifyRequest,
  resetServerOpsAlertCooldowns,
  sendNtfy
} from '../server/ntfyService.js';
import {
  resetOpsAlertCooldowns,
  sendParentAlert,
  sendThrottledOpsAlert
} from '../src/services/parentNotifyService.js';
import { dispatchWorkerQuotaAlert } from '../cloudflare-worker/worker.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

console.log('🧪 Ops channel split, server deduplication, and monitoring IaC');

await test('every event in NTFY_EVENTS is explicitly classified as family or ops', () => {
  assert.deepEqual(FAMILY_NTFY_EVENT_KINDS, [
    'task_submitted',
    'reward_requested',
    'boss_defeated',
    'tablet_internet_off',
    'tablet_internet_on'
  ]);
  assert.deepEqual(OPS_NTFY_EVENT_KINDS, [
    'firestore_size_warning',
    'firestore_quota_warning',
    'firestore_quota_cooldown',
    'firebase_storage_fallback',
    'ai_quota_warning'
  ]);
  assert.equal(FAMILY_NTFY_EVENT_KINDS.length + OPS_NTFY_EVENT_KINDS.length, NTFY_EVENT_KINDS.length);
  for (const kind of NTFY_EVENT_KINDS) {
    const ch = NTFY_EVENTS[kind].channel;
    assert.ok(ch === NTFY_CHANNELS.FAMILY || ch === NTFY_CHANNELS.OPS, `${kind} must have valid channel`);
    assert.equal(getNtfyEventChannel(kind), ch);
  }
  assert.equal(getNtfyEventChannel('unknown_kind'), null);
  assert.equal(isOpsNtfyEvent('firestore_quota_cooldown'), true);
  assert.equal(isFamilyNtfyEvent('task_submitted'), true);
});

await test('ops events publish only to NTFY_OPS_TOPIC and never to NTFY_TOPIC (little-heroes)', () => {
  const cfg = getNtfyConfig({
    NTFY_URL: 'https://ntfy.example.ts.net/',
    NTFY_TOPIC: 'little-heroes',
    NTFY_TOKEN: 'tk_family',
    NTFY_OPS_TOPIC: 'ops-alerts',
    NTFY_OPS_TOKEN: 'tk_ops'
  });
  assert.equal(cfg.topic, 'little-heroes');
  assert.equal(cfg.opsTopic, 'ops-alerts');
  assert.equal(cfg.token, 'tk_family');
  assert.equal(cfg.opsToken, 'tk_ops');

  for (const kind of [...OPS_NTFY_EVENT_KINDS, 'stream_alert']) {
    const req = serverBuildNtfyRequest(
      kind,
      { kidName: 'Cloudflare Worker', title: '90/100', alertType: 'stream_stuck', stream: 'household', detail: 'circuit open' },
      cfg
    );
    assert.ok(req, `${kind} should build an ops request`);
    assert.equal(req.url, 'https://ntfy.example.ts.net/ops-alerts', `${kind} must route to NTFY_OPS_TOPIC`);
    assert.equal(req.init.headers.Authorization, 'Bearer tk_ops', `${kind} must use NTFY_OPS_TOKEN when set`);
  }

  for (const kind of FAMILY_NTFY_EVENT_KINDS) {
    const req = serverBuildNtfyRequest(kind, { kidName: 'Mia', title: 'Brush teeth' }, cfg);
    assert.ok(req, `${kind} should build a family request`);
    assert.equal(req.url, 'https://ntfy.example.ts.net/little-heroes', `${kind} must route to NTFY_TOPIC`);
    assert.equal(req.init.headers.Authorization, 'Bearer tk_family', `${kind} must use NTFY_TOKEN`);
  }

  // Misconfiguration guard: even if NTFY_OPS_TOPIC is unset or matches NTFY_TOPIC, ops never targets little-heroes
  const defaultCfg = getNtfyConfig({ NTFY_URL: 'https://ntfy.example.ts.net', NTFY_TOPIC: 'little-heroes', NTFY_TOKEN: 'tk_shared' });
  assert.equal(defaultCfg.opsTopic, DEFAULT_OPS_TOPIC);
  const misconfiguredCfg = getNtfyConfig({ NTFY_URL: 'https://ntfy.example.ts.net', NTFY_TOPIC: 'little-heroes', NTFY_OPS_TOPIC: 'little-heroes' });
  assert.notEqual(misconfiguredCfg.opsTopic, DEFAULT_FAMILY_TOPIC);

  // Direct buildNtfyRequest guard: refuses ops event if only family topic is provided
  assert.equal(buildNtfyRequest('firestore_quota_cooldown', { title: 'paused' }, { url: 'https://ntfy.test', topic: 'little-heroes' }), null);
  assert.equal(serverBuildNtfyRequest('stream_alert', { stream: 'household' }, { url: 'https://ntfy.test', topic: 'little-heroes' }), null);
});

await test('server-side ops cooldown deduplicates identical ops alerts across clients within 15 minutes', async () => {
  resetServerOpsAlertCooldowns();
  const cfg = getNtfyConfig({
    NTFY_URL: 'https://ntfy.example.ts.net',
    NTFY_TOPIC: 'little-heroes',
    NTFY_OPS_TOPIC: 'little-heroes-ops',
    NTFY_OPS_TOKEN: 'tk_ops'
  });
  const published = [];
  const fakeFetch = async (url, init) => {
    published.push({ url, init });
    return { ok: true, status: 200 };
  };

  const t0 = 1_800_000_000_000;
  // Client A triggers firestore_quota_cooldown -> published to ops topic
  const r1 = await sendNtfy('firestore_quota_cooldown', { title: '60s cooldown' }, { config: cfg, fetchImpl: fakeFetch, now: t0 });
  assert.equal(r1.sent, true);
  assert.equal(r1.channel, 'ops');
  assert.equal(published.length, 1);
  assert.equal(published[0].url, 'https://ntfy.example.ts.net/little-heroes-ops');

  // Client B triggers same kind 14m59s later -> deduplicated on server
  const r2 = await sendNtfy('firestore_quota_cooldown', { title: '60s cooldown' }, { config: cfg, fetchImpl: fakeFetch, now: t0 + OPS_ALERT_COOLDOWN_MS - 1000 });
  assert.equal(r2.sent, false);
  assert.equal(r2.deduplicated, true);
  assert.equal(r2.reason, 'cooldown');
  assert.equal(published.length, 1);

  // Different ops kind within same window still publishes once
  const r3 = await sendNtfy('firestore_size_warning', { title: '860 KB' }, { config: cfg, fetchImpl: fakeFetch, now: t0 + 5_000 });
  assert.equal(r3.sent, true);
  assert.equal(published.length, 2);

  // After 15 minutes, firestore_quota_cooldown publishes again
  const r4 = await sendNtfy('firestore_quota_cooldown', { title: '60s cooldown' }, { config: cfg, fetchImpl: fakeFetch, now: t0 + OPS_ALERT_COOLDOWN_MS + 1 });
  assert.equal(r4.sent, true);
  assert.equal(published.length, 3);

  // Family events are NOT throttled by ops deduplication
  const f1 = await sendNtfy('task_submitted', { kidName: 'Leo', title: 'Make bed' }, { config: cfg, fetchImpl: fakeFetch, now: t0 + 1000 });
  const f2 = await sendNtfy('task_submitted', { kidName: 'Mia', title: 'Brush teeth' }, { config: cfg, fetchImpl: fakeFetch, now: t0 + 2000 });
  assert.equal(f1.sent, true);
  assert.equal(f2.sent, true);
  assert.equal(published.length, 5);
  assert.equal(published[3].url, 'https://ntfy.example.ts.net/little-heroes');
  assert.equal(published[4].url, 'https://ntfy.example.ts.net/little-heroes');
});

await test('browser client rejects direct VITE_NTFY_TOPIC fallback for ops alerts when /api/notify is unavailable', async () => {
  const DIRECT = { url: 'https://meshlink.example.ts.net', token: 'tk_publishonly', topic: 'little-heroes' };
  const calls = [];
  const staticHostFetch = async (url, init) => {
    calls.push({ url, init });
    if (url === '/api/notify') {
      return { ok: true, status: 200, headers: { get: () => 'text/html' }, json: async () => { throw new Error('html'); } };
    }
    return { ok: true, status: 200 };
  };

  // Every ops alert kind must stop after /api/notify fails and never touch DIRECT family topic
  for (const kind of OPS_NTFY_EVENT_KINDS) {
    calls.length = 0;
    const res = await sendParentAlert({ kind, kidName: 'Tablet', title: 'fault' }, { directConfig: DIRECT, fetchImpl: staticHostFetch });
    assert.equal(res, false, `${kind} must not fall back to direct family topic`);
    assert.equal(calls.length, 1, `${kind} must only attempt /api/notify`);
    assert.equal(calls[0].url, '/api/notify');
  }

  // sendThrottledOpsAlert also never falls back to direct family topic
  resetOpsAlertCooldowns();
  calls.length = 0;
  const throttled = await sendThrottledOpsAlert('firestore_quota_cooldown', { title: '60s' }, { directConfig: DIRECT, fetchImpl: staticHostFetch, now: 1_900_000_000_000 });
  assert.equal(throttled.sent, false);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/notify');

  // Family alerts still fall back to direct family topic on static hosts
  calls.length = 0;
  const fam = await sendParentAlert({ kind: 'task_submitted', kidName: 'Mia', title: 'Read' }, { directConfig: DIRECT, fetchImpl: staticHostFetch });
  assert.equal(fam, 'direct');
  assert.equal(calls.length, 2);
  assert.equal(calls[1].url, 'https://meshlink.example.ts.net/little-heroes');
});

await test('Cloudflare Worker dispatchWorkerQuotaAlert routes strictly to NTFY_OPS_TOPIC or ALERT_API_URL', async () => {
  const usage = { count: 90, limit: 100, warningThreshold: 90, shouldAlert: true, date: '2026-12-12' };

  // 1. Dedicated NTFY_OPS_TOPIC + NTFY_OPS_TOKEN
  const calls1 = [];
  const ok1 = await dispatchWorkerQuotaAlert(
    {
      NTFY_URL: 'https://ntfy.example.ts.net/',
      NTFY_TOPIC: 'little-heroes',
      NTFY_TOKEN: 'tk_family',
      NTFY_OPS_TOPIC: 'worker-ops',
      NTFY_OPS_TOKEN: 'tk_worker_ops'
    },
    usage,
    { fetchImpl: async (url, init) => { calls1.push({ url, init }); return { ok: true, status: 200 }; } }
  );
  assert.equal(ok1, true);
  assert.equal(calls1.length, 1);
  assert.equal(calls1[0].url, 'https://ntfy.example.ts.net/worker-ops');
  assert.equal(calls1[0].init.headers.Authorization, 'Bearer tk_worker_ops');

  // 2. Refuses if NTFY_OPS_TOPIC is explicitly misconfigured to little-heroes
  const calls2 = [];
  const ok2 = await dispatchWorkerQuotaAlert(
    {
      NTFY_URL: 'https://ntfy.example.ts.net',
      NTFY_TOPIC: 'little-heroes',
      NTFY_OPS_TOPIC: 'little-heroes',
      NTFY_TOKEN: 'tk_family'
    },
    usage,
    { fetchImpl: async (url, init) => { calls2.push({ url, init }); return { ok: true, status: 200 }; } }
  );
  assert.equal(ok2, false, 'Worker must refuse to publish quota warnings to little-heroes');
  assert.equal(calls2.length, 0);

  // 3. Prefers ALERT_API_URL when configured
  const calls3 = [];
  const ok3 = await dispatchWorkerQuotaAlert(
    {
      ALERT_API_URL: 'https://app.example.com/api/notify',
      NTFY_URL: 'https://ntfy.example.ts.net',
      NTFY_OPS_TOPIC: 'worker-ops'
    },
    usage,
    { fetchImpl: async (url, init) => { calls3.push({ url, init }); return { ok: true, status: 200 }; } }
  );
  assert.equal(ok3, true);
  assert.equal(calls3.length, 1);
  assert.equal(calls3[0].url, 'https://app.example.com/api/notify');
  assert.equal(JSON.parse(calls3[0].init.body).kind, 'ai_quota_warning');
  assert.equal(calls3[0].init.headers.Authorization, undefined, 'no Authorization header without ALERT_API_TOKEN');

  // 4. Sends ALERT_API_TOKEN as a Bearer token, and falls back to direct ntfy ops when /api/notify rejects it
  const calls4 = [];
  const ok4 = await dispatchWorkerQuotaAlert(
    {
      ALERT_API_URL: 'https://app.example.com/api/notify',
      ALERT_API_TOKEN: 'ops-ingest-token-0123456789',
      NTFY_URL: 'https://ntfy.example.ts.net',
      NTFY_OPS_TOPIC: 'worker-ops'
    },
    usage,
    { fetchImpl: async (url, init) => { calls4.push({ url, init }); return url.includes('/api/notify') ? { ok: false, status: 401 } : { ok: true, status: 200 }; } }
  );
  assert.equal(ok4, true);
  assert.equal(calls4.length, 2);
  assert.equal(calls4[0].init.headers.Authorization, 'Bearer ops-ingest-token-0123456789');
  assert.equal(calls4[1].url, 'https://ntfy.example.ts.net/worker-ops');
});

await test('handleNotifyRequest requires auth and enforces closed whitelist', async () => {
  let status = 0;
  let payload = null;
  const res = {
    status(c) { status = c; return this; },
    json(b) { payload = b; return this; }
  };
  await handleNotifyRequest({ body: { kind: 'arbitrary_ops_spam', title: 'hi' }, headers: {}, socket: {} }, res);
  assert.equal(status, 401);
  assert.equal(payload.ok, false);

  status = 0;
  payload = null;
  const authedHandler = createNotifyHandler({
    authorizeMember: async () => ({ ok: true, uid: 'member-uid', householdCode: 'TEST1234' })
  });
  await authedHandler({ body: { kind: 'arbitrary_ops_spam', title: 'hi' }, headers: {}, socket: {} }, res);
  assert.equal(status, 400);
  assert.equal(payload.ok, false);
});

await test('Terraform monitoring IaC defines uptime checks, SLOs, log alerts, billing budget, and independent email channel', () => {
  const tfDir = path.resolve('infra/monitoring');
  for (const file of ['versions.tf', 'variables.tf', 'channels.tf', 'uptime.tf', 'slo.tf', 'log_alerts.tf', 'budget.tf', 'outputs.tf']) {
    assert.ok(fs.existsSync(path.join(tfDir, file)), `missing ${file}`);
  }
  const uptimeTf = fs.readFileSync(path.join(tfDir, 'uptime.tf'), 'utf8');
  assert.ok(uptimeTf.includes('"/api/health/live"'), 'uptime check for App Hosting liveness /api/health/live');
  assert.ok(uptimeTf.includes('"/api/health/streams"'), 'uptime check for /api/health/streams');
  assert.ok(uptimeTf.includes('"/health"'), 'uptime check for Cloudflare Worker /health');

  const sloTf = fs.readFileSync(path.join(tfDir, 'slo.tf'), 'utf8');
  assert.ok(sloTf.includes('google_monitoring_slo" "apphosting_availability"'));
  assert.ok(sloTf.includes('google_monitoring_slo" "apphosting_latency"'));
  assert.ok(sloTf.includes('select_slo_burn_rate'));

  const logTf = fs.readFileSync(path.join(tfDir, 'log_alerts.tf'), 'utf8');
  assert.ok(logTf.includes('google_logging_metric" "apphosting_server_errors"'));
  assert.ok(logTf.includes('NOT jsonPayload.event=\\"client_error\\"'));
  assert.ok(logTf.includes('google_monitoring_alert_policy" "apphosting_repeated_server_errors"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_client_errors"'));
  assert.ok(logTf.includes('google_monitoring_alert_policy" "apphosting_repeated_client_errors"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_rum_boot_stalls"'));
  assert.ok(logTf.includes('google_monitoring_alert_policy" "apphosting_rum_boot_stall_spike"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_rum_boot_stall_ms"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_rum_lcp_ms"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_rum_inp_ms"'));
  assert.ok(logTf.includes('google_logging_metric" "apphosting_rum_cls_score"'));
  assert.ok(logTf.includes('google_monitoring_alert_policy" "ledger_drift_and_mirror_errors"'));

  const budgetTf = fs.readFileSync(path.join(tfDir, 'budget.tf'), 'utf8');
  assert.ok(budgetTf.includes('google_billing_budget" "project_budget"'));
  assert.ok(budgetTf.includes('monitoring_notification_channels'));

  const channelsTf = fs.readFileSync(path.join(tfDir, 'channels.tf'), 'utf8');
  assert.ok(channelsTf.includes('type         = "email"'), 'independent operator email channel');

  const varsTf = fs.readFileSync(path.join(tfDir, 'variables.tf'), 'utf8');
  assert.ok(varsTf.includes('little-heroes-quest-8842'));
  assert.ok(varsTf.includes('[0.5, 0.8, 1.0]'));

  const apphosting = fs.readFileSync('apphosting.yaml', 'utf8');
  assert.ok(apphosting.includes('NTFY_OPS_TOPIC'), 'apphosting.yaml configures NTFY_OPS_TOPIC');

  const piEnv = fs.readFileSync('scripts/pi/little-heroes.env.example', 'utf8');
  assert.ok(piEnv.includes('NTFY_OPS_TOPIC='), 'Pi env example configures NTFY_OPS_TOPIC');
});

console.log(`\nRESULTS: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
process.exit(0);
