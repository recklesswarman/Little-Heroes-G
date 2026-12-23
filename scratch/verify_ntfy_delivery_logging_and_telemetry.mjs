import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  sendNtfy,
  createNotifyHandler,
  resetServerOpsAlertCooldowns
} from '../server/ntfyService.js';
import { createStreamTelemetryService } from '../server/streamTelemetryService.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL: ${name}\n    ${err?.stack || err}`);
    failed++;
  }
}

console.log('Verifying ntfy delivery failure logging, streamTelemetryService alertsSent accuracy, and apphosting NTFY_OPS_TOKEN...\n');

await test('sendNtfy logs structured warning on non-2xx HTTP response and clears ops cooldown', async () => {
  resetServerOpsAlertCooldowns();
  const warnings = [];
  const log = {
    warn(message, fields) {
      warnings.push({ message, fields });
    }
  };
  const config = {
    enabled: true,
    url: 'https://ntfy.example.ts.net',
    topic: 'little-heroes',
    token: 'tk_family',
    opsTopic: 'little-heroes-ops',
    opsToken: 'tk_ops'
  };

  const result = await sendNtfy(
    'stream_alert',
    { alertType: 'circuit_open', stream: 'heroes', detail: 'test' },
    {
      config,
      fetchImpl: async () => new Response('Forbidden', { status: 403 }),
      log,
      now: 1000
    }
  );

  assert.equal(result.sent, false);
  assert.equal(result.status, 403);
  assert.equal(result.channel, 'ops');
  assert.equal(warnings.length, 1, 'should emit exactly one warning log');
  assert.equal(warnings[0].fields.event, 'ntfy_delivery_failed');
  assert.equal(warnings[0].fields.status, 403);
  assert.equal(warnings[0].fields.channel, 'ops');
  assert.equal(warnings[0].fields.kind, 'stream_alert');
});

await test('sendNtfy logs structured warning on network error before rethrowing', async () => {
  resetServerOpsAlertCooldowns();
  const warnings = [];
  const log = {
    warn(message, fields) {
      warnings.push({ message, fields });
    }
  };
  const config = {
    enabled: true,
    url: 'https://ntfy.example.ts.net',
    topic: 'little-heroes',
    token: 'tk_family',
    opsTopic: 'little-heroes-ops',
    opsToken: 'tk_ops'
  };

  await assert.rejects(
    () => sendNtfy(
      'stream_alert',
      { alertType: 'sync_churn_detected', stream: 'quests', detail: 'test' },
      {
        config,
        fetchImpl: async () => {
          const err = new TypeError('fetch failed: ECONNREFUSED');
          throw err;
        },
        log,
        now: 2000
      }
    ),
    /ECONNREFUSED/
  );

  assert.equal(warnings.length, 1, 'should emit exactly one warning log on network error');
  assert.equal(warnings[0].fields.event, 'ntfy_delivery_error');
  assert.equal(warnings[0].fields.channel, 'ops');
  assert.equal(warnings[0].fields.kind, 'stream_alert');
  assert.equal(warnings[0].fields.errorName, 'TypeError');
  assert.match(warnings[0].fields.errorMessage, /ECONNREFUSED/);
});

await test('createNotifyHandler logs structured warning when send throws and returns 502', async () => {
  const warnings = [];
  const log = {
    warn(message, fields) {
      warnings.push({ message, fields });
    }
  };
  const handler = createNotifyHandler({
    authorizeMember: async () => ({ ok: true, uid: 'u1', householdCode: 'HERO1234' }),
    rateLimitImpl: () => false,
    send: async () => { throw new Error('Pi offline'); },
    log
  });

  let statusCode = 0;
  let body = null;
  const res = {
    setHeader() {},
    status(code) { statusCode = code; return this; },
    json(payload) { body = payload; return this; }
  };

  await handler({ body: { kind: 'firestore_quota_cooldown', title: 'quota' }, headers: {}, socket: {} }, res);
  assert.equal(statusCode, 502);
  assert.equal(body.ok, false);
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].fields.event, 'ntfy_request_failed');
  assert.equal(warnings[0].fields.channel, 'ops');
  assert.equal(warnings[0].fields.kind, 'firestore_quota_cooldown');
});

await test('streamTelemetryService does not increment alertsSent when sendNtfyImpl returns { sent: false } or throws', async () => {
  const warnings = [];
  let mode = 'unsent';
  const svc = createStreamTelemetryService({
    env: { STREAM_ALERTS_NTFY: 'true' },
    getNtfyConfigImpl: () => ({ enabled: true, url: 'https://ntfy.example.ts.net', opsTopic: 'little-heroes-ops' }),
    sendNtfyImpl: async () => {
      if (mode === 'unsent') return { sent: false, status: 403, channel: 'ops' };
      if (mode === 'throw') throw new Error('network down');
      return { sent: true, status: 200, channel: 'ops' };
    },
    logger: {
      warn(raw) {
        try { warnings.push(JSON.parse(raw)); } catch { warnings.push({ raw }); }
      },
      info() {},
      error() {}
    },
    alertCooldownMs: 60_000,
    quotaAlertCooldownMs: 60_000,
    dailyReadLimit: 100,
    dailyWriteLimit: 100
  });

  try {
    // 1. Storm alert with { sent: false } -> alertsSent stays 0
    await svc.ingestEvents([{
      type: 'stream_stuck',
      severity: 'high',
      stream: 'heroes',
      retries: 5,
      errorCode: 'unavailable'
    }]);
    await svc.drain();
    let health = await svc.getHealthSnapshot();
    assert.equal(health.alerts.sent, 0, 'alertsSent must remain 0 when storm alert returns sent: false');
    assert.ok(warnings.some((w) => w.event === 'ntfy_forward_not_sent'), 'logs ntfy_forward_not_sent warning');

    // 2. Storm alert with thrown error -> alertsSent stays 0
    mode = 'throw';
    await svc.ingestEvents([{
      type: 'sync_churn_detected',
      severity: 'high',
      stream: 'household',
      count: 25,
      windowMs: 10_000
    }]);
    await svc.drain();
    health = await svc.getHealthSnapshot();
    assert.equal(health.alerts.sent, 0, 'alertsSent must remain 0 when storm alert throws');
    assert.ok(warnings.some((w) => w.event === 'ntfy_forward_failed'), 'logs ntfy_forward_failed warning');

    // 3. Quota warning with { sent: false } -> alertsSent stays 0
    mode = 'unsent';
    await svc.ingestEvents([{
      type: 'firestore_quota_delta',
      severity: 'info',
      stream: 'firestore_quota',
      reads: 85,
      writes: 0
    }]);
    await svc.drain();
    health = await svc.getHealthSnapshot();
    assert.equal(health.alerts.sent, 0, 'alertsSent must remain 0 when quota warning returns sent: false');
    assert.ok(warnings.some((w) => w.event === 'ntfy_quota_warning_not_sent'), 'logs ntfy_quota_warning_not_sent warning');

    // 4. Successful delivery -> alertsSent increments to 1
    mode = 'sent';
    await svc.ingestEvents([{
      type: 'stream_stuck',
      severity: 'high',
      stream: 'wallets',
      retries: 3,
      errorCode: 'deadline-exceeded'
    }]);
    await svc.drain();
    health = await svc.getHealthSnapshot();
    assert.equal(health.alerts.sent, 1, 'alertsSent must increment when sendNtfyImpl returns sent: true');
  } finally {
    await svc.stop();
  }
});

await test('apphosting.yaml documents the NTFY_OPS_TOKEN RUNTIME secret binding', () => {
  // Commented or active: App Hosting fails the whole rollout if the bound secret does not exist yet,
  // so the owner uncomments it after `firebase apphosting:secrets:set NTFY_OPS_TOKEN`.
  const yaml = fs.readFileSync(path.resolve('apphosting.yaml'), 'utf8');
  assert.match(
    yaml,
    /-\s+variable:\s+NTFY_OPS_TOKEN\r?\n[\s#]*secret:\s+NTFY_OPS_TOKEN\r?\n[\s#]*availability:\r?\n[\s#]*-\s+RUNTIME/
  );
});

console.log(`\nRESULTS: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
