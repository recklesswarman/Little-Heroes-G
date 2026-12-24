// Verifies canonical native JSON logging across all 5 backend services:
//   1. Express (server.js, server/*.js)
//   2. Firebase Functions (functions/src/)
//   3. Firebase Ledger Functions (functions-ledger/src/)
//   4. Cloudflare Worker (cloudflare-worker/worker.js)
//   5. Python AGY Service (little-heroes-agy-service/)
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

import {
  createRequestLoggerMiddleware,
  formatLogEntry,
  writeLog
} from '../server/logger.js';
import { createRexRelay } from '../server/rexAgyRelay.js';
import * as cfWorker from '../cloudflare-worker/worker.js';

const require = createRequire(import.meta.url);
let failures = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
  } catch (err) {
    failures++;
    console.error(`  ❌ ${name}\n     ${err.stack || err.message}`);
  }
}

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'lib' || entry === '__pycache__') continue;
    const full = path.join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => full.endsWith(ext))) out.push(full);
  }
  return out;
}

function stripJsComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function stripPyComments(src) {
  return src.replace(/#.*$/gm, '');
}

console.log('🧪 Structured native JSON logging across all five backend services');

await test('static check: zero raw console.* in server, functions, functions-ledger and zero print/traceback in Python AGY', () => {
  const jsFiles = [
    'server.js',
    ...walkFiles('server', ['.js']),
    ...walkFiles('functions/src', ['.ts', '.js']),
    ...walkFiles('functions-ledger/src', ['.ts', '.js'])
  ];
  const consoleHits = [];
  for (const file of jsFiles) {
    const code = stripJsComments(readFileSync(file, 'utf8'));
    const normalized = file.replace(/\\/g, '/');
    if (normalized === 'functions/src/storyEngine/geminiUsage.js') {
      // geminiUsage.js is synced from shared/storyEngine/geminiUsage.js and emits single-line JSON via console.log(JSON.stringify(payload)).
      const nonJsonConsole = code.replace(/\bconsole\.log\s*\(\s*JSON\.stringify\s*\([^)]*\)\s*\)/g, '');
      if (/\bconsole\.(log|warn|error|info|debug|trace)\s*\(/.test(nonJsonConsole)) {
        consoleHits.push(file);
      }
      continue;
    }
    if (/\bconsole\.(log|warn|error|info|debug|trace)\s*\(/.test(code)) {
      consoleHits.push(file);
    }
  }
  assert.deepEqual(consoleHits, [], `Raw console.* found in: ${consoleHits.join(', ')}`);

  const pyFiles = walkFiles('little-heroes-agy-service', ['.py']);
  const pyHits = [];
  for (const file of pyFiles) {
    const code = stripPyComments(readFileSync(file, 'utf8'));
    if (/\bprint\s*\(/.test(code) || /\btraceback\.print_exc\s*\(/.test(code)) {
      pyHits.push(file);
    }
  }
  assert.deepEqual(pyHits, [], `Raw print() or traceback.print_exc() found in: ${pyHits.join(', ')}`);

  const ledgerIndex = readFileSync('functions-ledger/src/index.ts', 'utf8');
  assert.ok(ledgerIndex.includes('memory: "256MiB"'), 'functions-ledger index.ts must preserve 256MiB memory limit');
  assert.ok(ledgerIndex.includes('preferRest: true'), 'functions-ledger index.ts must preserve preferRest cold-start setting');
});

await test('Express logger middleware emits canonical JSON and propagates X-Request-Id & X-Cloud-Trace-Context to AGY relay', async () => {
  const emitted = [];
  const mw = createRequestLoggerMiddleware({
    logFn: (sev, msg, fields) => {
      const entry = formatLogEntry(sev, msg, fields);
      emitted.push(entry);
      return entry;
    }
  });

  const forwarded = [];
  const relay = createRexRelay({
    env: { AGY_REX_SERVICE_URL: 'https://agy.example.run.app' },
    fetchImpl: async (url, init) => {
      forwarded.push({ url, init });
      return {
        status: 200,
        headers: { get: () => 'application/json' },
        text: async () => JSON.stringify({ reply: 'Rawr!' })
      };
    }
  });

  const req = Object.assign(Readable.from([Buffer.from('{"message":"hi"}')]), {
    method: 'POST',
    originalUrl: '/api/rex/chat?debug=1',
    path: '/chat',
    headers: {
      authorization: 'Bearer test-trace-token',
      'content-type': 'application/json',
      'x-request-id': 'req-trace-12345',
      'x-cloud-trace-context': '105445aa7843bc8bf206b12000100000/1;o=1'
    }
  });
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headers: {},
    body: undefined,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    json(o) { this.body = o; this.emit('finish'); return this; },
    send(b) { this.body = b; this.emit('finish'); return this; }
  });

  await new Promise((resolve, reject) => {
    mw(req, res, async () => {
      try {
        await relay(req, res, () => assert.fail('relay should handle /chat'));
        resolve();
      } catch (e) {
        reject(e);
      }
    });
  });

  assert.equal(forwarded.length, 1);
  assert.equal(forwarded[0].init.headers['X-Request-Id'], 'req-trace-12345');
  assert.equal(forwarded[0].init.headers['X-Cloud-Trace-Context'], '105445aa7843bc8bf206b12000100000/1;o=1');
  assert.equal(res.headers['x-request-id'], 'req-trace-12345');

  assert.equal(emitted.length, 1);
  const log = emitted[0];
  assert.equal(log.severity, 'INFO');
  assert.equal(log.service, 'little-heroes-web');
  assert.equal(log.event, 'http_request');
  assert.equal(log.requestId, 'req-trace-12345');
  assert.equal(log.status, 200);
  assert.equal(typeof log.latencyMs, 'number');
  assert.equal(log.path, '/api/rex/chat');
  assert.ok(log['logging.googleapis.com/trace'].includes('105445aa7843bc8bf206b12000100000'));
});

await test('Express logger redacts PINs, authorization headers, passkeys, and child chat text', () => {
  const lines = [];
  const streams = {
    stdout: { write: (s) => lines.push(s) },
    stderr: { write: (s) => lines.push(s) }
  };
  writeLog('INFO', 'audit check', {
    event: 'security_check',
    pin: '9876',
    newPin: '4321',
    authorization: 'Bearer super-secret-jwt-token',
    passkey: 'webauthn-secret-blob',
    childMessage: 'My secret diary message from Leo',
    transcript: 'spoken child audio transcript',
    safeField: 'allowed-value'
  }, streams);

  assert.equal(lines.length, 1);
  const raw = lines[0];
  assert.equal(raw.trim().includes('\n'), false, 'must be single-line JSON');
  for (const secret of ['9876', '4321', 'super-secret-jwt-token', 'webauthn-secret-blob', 'secret diary message', 'spoken child audio']) {
    assert.ok(!raw.includes(secret), `Secret leaked in Express JSON log: ${secret}`);
  }
  const parsed = JSON.parse(raw);
  assert.equal(parsed.safeField, 'allowed-value');
  assert.equal(parsed.pin, '[REDACTED]');
  assert.equal(parsed.authorization, '[REDACTED]');
  assert.equal(parsed.childMessage, '[REDACTED]');
});

await test('Cloudflare Worker emits canonical JSON completion logs on every response path', async () => {
  const logs = [];
  const orig = { log: console.log, warn: console.warn, error: console.error };
  const capture = (lvl) => (line) => {
    assert.equal(typeof line, 'string');
    assert.equal(line.includes('\n'), false, 'Worker log line must be single-line JSON');
    logs.push({ lvl, parsed: JSON.parse(line) });
  };
  console.log = capture('log');
  console.warn = capture('warn');
  console.error = capture('error');

  const allowedOrigin = 'http://localhost:3000';
  const fakePng = 'data:image/png;base64,' + Buffer.alloc(700, 1).toString('base64');
  const fakeImgBytes = new Uint8Array(1500).fill(0x55);
  fakeImgBytes[0] = 0x89;
  fakeImgBytes[1] = 0x50;

  try {
    // 1. Health 200
    await cfWorker.default.fetch(new Request('https://w.test/health', {
      method: 'GET',
      headers: { 'X-Request-Id': 'cf-health-1' }
    }), {
      AI: { run: async () => fakeImgBytes },
      RATE_LIMITER: { limit: async () => ({ success: true }) },
      DAILY_IMAGE_COUNTER: { idFromName: () => 'id', get: () => ({ fetch: async () => new Response('{}') }) }
    });

    // 2. 405 Method Not Allowed
    await cfWorker.default.fetch(new Request('https://w.test/unknown', {
      method: 'DELETE',
      headers: { 'X-Request-Id': 'cf-405-1' }
    }), {});

    // 3. 403 Origin Forbidden
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: 'https://evil.example', 'X-Request-Id': 'cf-403-1' }
    }), {});

    // 4. 429 Rate Limited
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'X-Request-Id': 'cf-429-1' }
    }), { RATE_LIMITER: { limit: async () => ({ success: false }) } });

    // 5. 400 Invalid Prompt
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'Content-Type': 'application/json', 'X-Request-Id': 'cf-400-1' },
      body: JSON.stringify({})
    }), {});

    // 6. 500 Missing AI binding
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'Content-Type': 'application/json', 'X-Request-Id': 'cf-500-1' },
      body: JSON.stringify({ prompt: 'a friendly dinosaur' })
    }), {});

    // 7. 502 Edit Failed
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'Content-Type': 'application/json', 'X-Request-Id': 'cf-edit-502' },
      body: JSON.stringify({ mode: 'edit', prompt: 'add a hat', image: fakePng })
    }), { AI: { run: async () => { throw new Error('model down'); } } });

    // 8. 200 Edit Succeeded
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'Content-Type': 'application/json', 'X-Request-Id': 'cf-edit-200' },
      body: JSON.stringify({ mode: 'edit', prompt: 'add a hat', image: fakePng, format: 'json' })
    }), { AI: { run: async () => fakeImgBytes } });

    // 9. 200 Generate Succeeded
    await cfWorker.default.fetch(new Request('https://w.test/', {
      method: 'POST',
      headers: { Origin: allowedOrigin, 'Content-Type': 'application/json', 'X-Request-Id': 'cf-gen-200' },
      body: JSON.stringify({ prompt: 'a friendly dinosaur in space', format: 'json' })
    }), { AI: { run: async () => fakeImgBytes } });
  } finally {
    Object.assign(console, orig);
  }

  const byReq = (id) => logs.filter((l) => l.parsed.requestId === id && l.parsed.status !== null);
  const expected = [
    ['cf-health-1', 'INFO', 200],
    ['cf-405-1', 'WARNING', 405],
    ['cf-403-1', 'WARNING', 403],
    ['cf-429-1', 'WARNING', 429],
    ['cf-400-1', 'WARNING', 400],
    ['cf-500-1', 'ERROR', 500],
    ['cf-edit-502', 'ERROR', 502],
    ['cf-edit-200', 'INFO', 200],
    ['cf-gen-200', 'INFO', 200]
  ];
  for (const [id, sev, status] of expected) {
    const matches = byReq(id);
    assert.equal(matches.length, 1, `Expected 1 completion log for ${id}, got ${matches.length}`);
    const entry = matches[0].parsed;
    assert.equal(entry.severity, sev, `${id} severity`);
    assert.equal(entry.service, 'little-heroes-image-worker');
    assert.equal(entry.status, status, `${id} status`);
    assert.equal(typeof entry.latencyMs, 'number', `${id} latencyMs`);
    assert.ok(!JSON.stringify(entry).includes('friendly dinosaur in space'), 'Worker log must not leak prompt text');
  }
});

await test('functions-ledger dispatchLedgerAction & runNightlyReconcile emit structured audit logs without leaking PINs', async () => {
  if (!existsSync('functions-ledger/lib/handler.js')) {
    // Before functions-ledger is built (e.g. root CI test step), verify source wiring statically.
    const handlerSrc = readFileSync('functions-ledger/src/handler.ts', 'utf8');
    const indexSrc = readFileSync('functions-ledger/src/index.ts', 'utf8');
    const reconcileSrc = readFileSync('functions-ledger/src/reconcileNightly.ts', 'utf8');
    const loggingSrc = readFileSync('functions-ledger/src/logging.ts', 'utf8') +
      '\n' + readFileSync('functions-ledger/src/functionsLogging.ts', 'utf8');
    assert.ok(loggingSrc.includes('firebase-functions/logger'), 'functions-ledger/src/logging.ts must use firebase-functions/logger');
    assert.ok(
      indexSrc.includes('runLedgerCallableWithTrace') && indexSrc.includes('traceCtx.requestId'),
      'functions-ledger/src/index.ts must extract requestId via runLedgerCallableWithTrace'
    );
    assert.ok(handlerSrc.includes('logLedgerInfo("ledger_action"'), 'handler.ts must log every ledger action');
    assert.ok(handlerSrc.includes('logLedgerWarn("ledger_action_rejected"'), 'handler.ts must log rejected ledger actions');
    assert.ok(reconcileSrc.includes('logLedgerError("reconcile_drift"'), 'reconcileNightly.ts must log drift errors');
    return;
  }
  const { dispatchLedgerAction } = require('../functions-ledger/lib/handler.js');
  const { redactLedgerFields } = require('../functions-ledger/lib/logging.js');
  const { runNightlyReconcile } = require('../functions-ledger/lib/reconcileNightly.js');

  const captured = [];
  const origStdout = process.stdout.write.bind(process.stdout);
  const origStderr = process.stderr.write.bind(process.stderr);
  const hook = (chunk) => {
    const text = String(chunk).trim();
    for (const line of text.split('\n')) {
      if (line.startsWith('{')) {
        try { captured.push(JSON.parse(line)); } catch { /* ignore non-JSON */ }
      }
    }
    return true;
  };
  process.stdout.write = hook;
  process.stderr.write = hook;

  try {
    // 1. Unauthenticated rejection
    await assert.rejects(
      () => dispatchLedgerAction({}, null, { action: 'verifyParentPin', code: 'HERO-1234', args: { pin: '7777' } }, { requestId: 'ledger-unauth-1' }),
      /Authentication required/
    );

    // 2. Unsupported action rejection
    const minimalDb = { collection: () => ({ doc: () => ({}) }) };
    await assert.rejects(
      () => dispatchLedgerAction(minimalDb, { uid: 'u1', email: null, emailVerified: false, signInProvider: 'anonymous' }, { action: 'nonexistentAction', code: 'HERO-1234', args: { pin: '8888' } }, { requestId: 'ledger-bad-1' }),
      /Unsupported ledger action/
    );

    // 3. Nightly reconcile drift log (using lightweight mock db)
    const walletData = { version: 2, balances: { GOLD_POINTS: 500 }, held: { GOLD_POINTS: 0 }, pets: {} };
    const hhRef = {
      collection: (name) => {
        if (name === 'wallets') {
          return {
            get: async () => ({ docs: [{ id: 'hero_1', data: () => walletData }] }),
            doc: () => ({
              get: async () => ({
                exists: true,
                data: () => walletData
              })
            })
          };
        }
        if (name === 'ledger_checkpoints') {
          return {
            doc: () => ({ get: async () => ({ exists: false }), set: async () => {} })
          };
        }
        if (name === 'ledger_transactions') {
          const txnQuery = {
            where: () => txnQuery,
            orderBy: () => txnQuery,
            limit: () => txnQuery,
            startAfter: () => txnQuery,
            get: async () => ({ empty: true, size: 0, docs: [], forEach: () => {} })
          };
          return txnQuery;
        }
        if (name === 'ledger_reports') {
          return { doc: () => ({ set: async () => {} }) };
        }
        return { doc: () => ({ get: async () => ({ exists: false, data: () => ({}) }), set: async () => {} }) };
      }
    };
    const hhQuery = {
      where: () => hhQuery,
      orderBy: () => hhQuery,
      select: () => hhQuery,
      limit: () => hhQuery,
      startAfter: () => hhQuery,
      get: async () => ({
        empty: false,
        size: 1,
        docs: [{ id: 'HERO-9999', ref: hhRef }]
      })
    };
    const mockDb = {
      batch: () => ({ set: () => {}, commit: async () => {} }),
      collection: () => ({
        doc: () => hhRef,
        ...hhQuery
      })
    };
    const summary = await runNightlyReconcile(mockDb, '2026-12-09', 'reconcile-req-1');
    assert.equal(summary.driftsFound, 1);
  } finally {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
  }

  const unauthLog = captured.find((c) => c.requestId === 'ledger-unauth-1');
  assert.ok(unauthLog, 'Expected audit log for unauthenticated verifyParentPin');
  assert.equal(unauthLog.severity, 'WARNING');
  assert.equal(unauthLog.service, 'little-heroes-ledger');
  assert.equal(unauthLog.action, 'verifyParentPin');
  assert.match(unauthLog.householdCode, /^hh_[0-9a-f]{10}$/, 'household code is logged as a one-way tag');
  assert.equal(unauthLog.status, 401);
  assert.equal(typeof unauthLog.latencyMs, 'number');
  assert.ok(!JSON.stringify(unauthLog).includes('7777'), 'PIN must never appear in ledger logs');

  const badLog = captured.find((c) => c.requestId === 'ledger-bad-1');
  assert.ok(badLog, 'Expected audit log for unsupported ledger action');
  assert.equal(badLog.status, 400);
  assert.ok(!JSON.stringify(badLog).includes('8888'), 'PIN must never appear in ledger logs');

  const driftLog = captured.find((c) => c.requestId === 'reconcile-req-1' && c.event === 'reconcile_drift');
  assert.ok(driftLog, 'Expected structured ERROR log for reconcile drift');
  assert.equal(driftLog.severity, 'ERROR');
  assert.match(driftLog.householdCode, /^hh_[0-9a-f]{10}$/, 'household code is logged as a one-way tag');
  assert.equal(driftLog.heroId, 'hero_1');
  assert.ok(driftLog.driftCount >= 1);

  const redacted = redactLedgerFields({ pin: '1234', passkey: 'pk-secret', authorization: 'Bearer tok', action: 'setParentPin' });
  assert.equal(redacted.pin, '[REDACTED]');
  assert.equal(redacted.passkey, '[REDACTED]');
  assert.equal(redacted.authorization, '[REDACTED]');
  assert.equal(redacted.action, 'setParentPin');
});

await test('functions/lib/logging.js middleware emits Cloud Logging JSON and redacts secrets', () => {
  if (!existsSync('functions/lib/logging.js')) {
    const loggingSrc = readFileSync('functions/src/logging.ts', 'utf8') +
      '\n' + readFileSync('functions/src/functionsLogging.ts', 'utf8');
    const voiceSrc = readFileSync('functions/src/voiceApi.ts', 'utf8');
    const petSrc = readFileSync('functions/src/petCompanion.ts', 'utf8');
    assert.ok(loggingSrc.includes('firebase-functions/logger'), 'functions/src/logging.ts must use firebase-functions/logger');
    assert.ok(voiceSrc.includes('createRequestLoggingMiddleware()'), 'voiceApi.ts must mount request logging middleware');
    assert.ok(petSrc.includes('logInfo("chat_reply_diagnostics"'), 'petCompanion.ts must use structured logInfo');
    return;
  }
  const { createRequestLoggingMiddleware, redactFields } = require('../functions/lib/logging.js');
  const captured = [];
  const origStdout = process.stdout.write.bind(process.stdout);
  const origStderr = process.stderr.write.bind(process.stderr);
  const hook = (chunk) => {
    const text = String(chunk).trim();
    for (const line of text.split('\n')) {
      if (line.startsWith('{')) {
        try { captured.push(JSON.parse(line)); } catch { /* ignore */ }
      }
    }
    return true;
  };
  process.stdout.write = hook;
  process.stderr.write = hook;

  try {
    const mw = createRequestLoggingMiddleware();
    const req = {
      method: 'POST',
      originalUrl: '/api/gemini/bedtime-story',
      headers: {
        'x-request-id': 'fn-voice-99',
        'x-cloud-trace-context': 'abcdef1234567890/1;o=1'
      }
    };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; }
    });
    mw(req, res, () => {
      res.emit('finish');
    });
    assert.equal(res.headers['x-request-id'], 'fn-voice-99');
  } finally {
    process.stdout.write = origStdout;
    process.stderr.write = origStderr;
  }

  const entry = captured.find((c) => c.requestId === 'fn-voice-99');
  assert.ok(entry, 'Expected firebase-functions/logger JSON entry for voiceApi request');
  assert.equal(entry.severity, 'INFO');
  assert.equal(entry.service, 'little-heroes-functions');
  assert.equal(entry.event, 'http_request');
  assert.equal(entry.status, 200);
  assert.equal(typeof entry.latencyMs, 'number');

  const red = redactFields({ childMessage: 'hi rex', authorization: 'Bearer abc', pin: '0000' });
  assert.equal(red.childMessage, '[REDACTED]');
  assert.equal(red.authorization, '[REDACTED]');
  assert.equal(red.pin, '[REDACTED]');
});

await test('Python AGY logging_config + main.py trace_middleware emits single-line JSON with requestId, trace, and redaction', () => {
  const pyScript = `
import asyncio, contextlib, io, json, logging, sys, types
from pathlib import Path
sys.path.insert(0, 'little-heroes-agy-service')
from logging_config import (
    CloudLoggingJsonFormatter,
    build_uvicorn_log_config,
    redact_fields,
    request_id_var,
    span_id_var,
    trace_id_var,
    trace_var,
)

# 1. Verify Uvicorn log config wires CloudLoggingJsonFormatter
cfg = build_uvicorn_log_config()
assert cfg['formatters']['json']['()'] == 'logging_config.CloudLoggingJsonFormatter'
for name in ('uvicorn', 'uvicorn.error', 'uvicorn.access'):
    assert name in cfg['loggers']

TRACE_ID = 'deadbeef0123456789abcdef01234567'
SPAN_ID = '0000000000000001'

try:
    from fastapi import FastAPI  # noqa: F401
    HAS_FASTAPI = True
except ImportError:
    HAS_FASTAPI = False

stream = io.StringIO()

if HAS_FASTAPI:
    # Stub optional runtime deps when not installed so main.py can be imported cleanly.
    if 'dotenv' not in sys.modules:
        try:
            __import__('dotenv')
        except ModuleNotFoundError:
            dotenv_mod = types.ModuleType('dotenv')
            dotenv_mod.load_dotenv = lambda *a, **kw: None
            sys.modules['dotenv'] = dotenv_mod
    if 'uvicorn' not in sys.modules:
        try:
            __import__('uvicorn')
        except ModuleNotFoundError:
            uvicorn_mod = types.ModuleType('uvicorn')
            uvicorn_mod.run = lambda *a, **kw: None
            sys.modules['uvicorn'] = uvicorn_mod
    if 'firebase_admin' not in sys.modules:
        try:
            __import__('firebase_admin')
        except ModuleNotFoundError:
            fb_mod = types.ModuleType('firebase_admin')
            fb_mod._apps = {}
            fb_mod.initialize_app = lambda *a, **kw: None
            fb_auth = types.ModuleType('firebase_admin.auth')
            fb_auth.verify_id_token = lambda token: {'uid': 'test_uid'}
            fb_creds = types.ModuleType('firebase_admin.credentials')
            fb_creds.Certificate = lambda path: path
            fb_fs = types.ModuleType('firebase_admin.firestore')
            fb_fs.client = lambda: None
            fb_mod.auth = fb_auth
            fb_mod.credentials = fb_creds
            fb_mod.firestore = fb_fs
            sys.modules['firebase_admin'] = fb_mod
            sys.modules['firebase_admin.auth'] = fb_auth
            sys.modules['firebase_admin.credentials'] = fb_creds
            sys.modules['firebase_admin.firestore'] = fb_fs
    if 'google.antigravity' not in sys.modules:
        try:
            __import__('google.antigravity')
        except ModuleNotFoundError:
            google_mod = sys.modules.setdefault('google', types.ModuleType('google'))
            agy_mod = types.ModuleType('google.antigravity')
            agy_types = types.ModuleType('google.antigravity.types')
            class _StubObj:
                def __init__(self, *a, **kw):
                    pass
            class _AgentBehavior:
                AUTONOMOUS = 'AUTONOMOUS'
            agy_types.SubagentConfig = _StubObj
            agy_types.SubagentCapabilities = _StubObj
            agy_types.AgentBehavior = _AgentBehavior
            agy_types.BudgetConfig = _StubObj
            agy_types.CapabilitiesConfig = _StubObj
            agy_types.CompactionConfig = _StubObj
            agy_types.__getattr__ = lambda _name: _StubObj
            agy_mod.Agent = _StubObj
            agy_mod.LocalAgentConfig = _StubObj
            agy_mod.ToolContext = _StubObj
            agy_mod.types = agy_types
            agy_mod.__getattr__ = lambda _name: _StubObj
            google_mod.antigravity = agy_mod
            sys.modules['google.antigravity'] = agy_mod
            sys.modules['google.antigravity.types'] = agy_types

    import main as agy_main

    handler = logging.StreamHandler(stream)
    handler.setFormatter(CloudLoggingJsonFormatter())
    http_logger = logging.getLogger('little_heroes.test_http')
    http_logger.handlers = [handler]
    http_logger.setLevel(logging.INFO)
    http_logger.propagate = False

    async def call_asgi(method, path, headers):
        sent = []
        scope = {
            'type': 'http',
            'asgi': {'version': '3.0'},
            'http_version': '1.1',
            'method': method,
            'scheme': 'http',
            'path': path,
            'raw_path': path.encode(),
            'query_string': b'',
            'headers': [(k.lower().encode(), v.encode()) for k, v in headers.items()],
            'client': ('127.0.0.1', 12345),
            'server': ('testserver', 80),
        }
        async def receive():
            return {'type': 'http.request', 'body': b'', 'more_body': False}
        async def send(msg):
            sent.append(msg)
        await agy_main.app(scope, receive, send)
        return sent

    class FakeUrl:
        def __init__(self, path):
            self.path = path

    class FakeReq:
        def __init__(self, method, path, headers):
            self.method = method
            self.url = FakeUrl(path)
            self.headers = {k.lower(): v for k, v in headers.items()}
            self.client = None

    class FakeRes:
        def __init__(self, status_code=200):
            self.status_code = status_code
            self.headers = {}

    captured_stdout = io.StringIO()
    captured_stderr = io.StringIO()

    async def run_live():
        with contextlib.redirect_stdout(captured_stdout), contextlib.redirect_stderr(captured_stderr):
            sent1 = await call_asgi('GET', '/health', {'X-Request-Id': 'req-trace-12345', 'X-Cloud-Trace-Context': f'{TRACE_ID}/1;o=1'})
            start1 = next(m for m in sent1 if m['type'] == 'http.response.start')
            hdrs1 = {k.decode().lower(): v.decode() for k, v in start1['headers']}
            assert hdrs1.get('x-request-id') == 'req-trace-12345'
            assert TRACE_ID in (hdrs1.get('traceparent') or '')

            async def err_next(req):
                try:
                    raise RuntimeError('upstream timeout')
                except Exception:
                    http_logger.error('Rex chat unhandled error', exc_info=True, extra={'event': 'rex_chat_error', 'status': 503, 'childMessage': 'secret kid text', 'authorization': 'Bearer xyz'})
                return FakeRes(503)

            res2 = await agy_main.trace_middleware(FakeReq('POST', '/api/rex/chat', {'X-Request-Id': 'req-err-999', 'X-Cloud-Trace-Context': f'{TRACE_ID}/1;o=1'}), err_next)
            assert res2.headers.get('X-Request-Id') == 'req-err-999'

    asyncio.run(run_live())

    # Verify contextvars were reset after trace_middleware completed
    assert request_id_var.get() is None
    assert trace_var.get() is None
    assert trace_id_var.get() is None
    assert span_id_var.get() is None

    stdout_lines = [l for l in captured_stdout.getvalue().splitlines() if l.strip()]
    health_log = next(json.loads(l) for l in stdout_lines if json.loads(l).get('event') == 'http_request' and json.loads(l).get('path') == '/health')
    assert health_log['severity'] == 'INFO'
    assert health_log['service'] == 'little-heroes-agy-service'
    assert health_log['requestId'] == 'req-trace-12345'
    assert health_log['status'] == 200
    assert isinstance(health_log['latencyMs'], (int, float))
    assert health_log['traceId'] == TRACE_ID
    assert TRACE_ID in health_log['logging.googleapis.com/trace']

    err_lines = [l for l in stream.getvalue().splitlines() if l.strip()]
    assert len(err_lines) == 1, f'Expected 1 formatted error log, got {len(err_lines)}: {err_lines}'
    err_log = json.loads(err_lines[0])
    err_raw = err_lines[0]
else:
    # Stdlib-only fallback (e.g. CI without fastapi installed): verify main.py wires active trace_middleware
    # and exercise CloudLoggingJsonFormatter with the logging_config ContextVars directly.
    main_src = Path('little-heroes-agy-service/main.py').read_text(encoding='utf-8')
    assert '@app.middleware("http")' in main_src and 'async def trace_middleware' in main_src
    for var_name in ('request_id_var', 'trace_var', 'trace_id_var', 'span_id_var'):
        assert var_name in main_src, f'Expected {var_name} in main.py trace_middleware'

    handler = logging.StreamHandler(stream)
    handler.setFormatter(CloudLoggingJsonFormatter())
    http_logger = logging.getLogger('little_heroes.test_http')
    http_logger.handlers = [handler]
    http_logger.setLevel(logging.INFO)
    http_logger.propagate = False

    req_tok = request_id_var.set('req-trace-12345')
    tr_tok = trace_var.set(TRACE_ID)
    tid_tok = trace_id_var.set(TRACE_ID)
    sid_tok = span_id_var.set(SPAN_ID)
    try:
        http_logger.info('GET /health 200', extra={'event': 'http_request', 'status': 200, 'latencyMs': 1.25})
    finally:
        span_id_var.reset(sid_tok)
        trace_id_var.reset(tid_tok)
        trace_var.reset(tr_tok)
        request_id_var.reset(req_tok)

    req_tok = request_id_var.set('req-err-999')
    tr_tok = trace_var.set(TRACE_ID)
    tid_tok = trace_id_var.set(TRACE_ID)
    sid_tok = span_id_var.set(SPAN_ID)
    try:
        try:
            raise RuntimeError('upstream timeout')
        except Exception:
            http_logger.error('Rex chat unhandled error', exc_info=True, extra={'event': 'rex_chat_error', 'status': 503, 'childMessage': 'secret kid text', 'authorization': 'Bearer xyz'})
    finally:
        span_id_var.reset(sid_tok)
        trace_id_var.reset(tid_tok)
        trace_var.reset(tr_tok)
        request_id_var.reset(req_tok)

    assert request_id_var.get() is None
    assert trace_var.get() is None
    assert trace_id_var.get() is None
    assert span_id_var.get() is None

    lines = [l for l in stream.getvalue().splitlines() if l.strip()]
    assert len(lines) == 2, f'Expected 2 single-line JSON logs, got {len(lines)}: {lines}'
    parsed = [json.loads(l) for l in lines]
    health_log = parsed[0]
    assert health_log['severity'] == 'INFO'
    assert health_log['service'] == 'little-heroes-agy-service'
    assert health_log['event'] == 'http_request'
    assert health_log['requestId'] == 'req-trace-12345'
    assert health_log['status'] == 200
    assert isinstance(health_log['latencyMs'], (int, float))
    assert health_log['traceId'] == TRACE_ID
    assert health_log['spanId'] == SPAN_ID
    assert TRACE_ID in health_log['logging.googleapis.com/trace']

    err_log = parsed[1]
    err_raw = lines[1]

# Error log inside /api/rex/chat
assert err_log['severity'] == 'ERROR'
assert err_log['event'] == 'rex_chat_error'
assert err_log['requestId'] == 'req-err-999'
assert err_log['traceId'] == TRACE_ID
assert TRACE_ID in err_log['logging.googleapis.com/trace']
assert err_log['errorType'] == 'RuntimeError'
assert 'upstream timeout' in err_log['errorMessage']
assert 'secret kid text' not in err_raw
assert 'Bearer xyz' not in err_raw
assert err_log['childMessage'] == '[REDACTED]'
assert err_log['authorization'] == '[REDACTED]'

# Redaction direct test
red = redact_fields({'pin': '5555', 'authorization': 'Bearer tok', 'child_message': 'hello', 'ok': True})
assert red == {'pin': '[REDACTED]', 'authorization': '[REDACTED]', 'child_message': '[REDACTED]', 'ok': True}
print('PYTHON_LOGGING_OK')
`;
  const res = spawnSync('python3', ['-c', pyScript], { encoding: 'utf8' });
  assert.equal(res.status, 0, `Python test failed:\nstdout: ${res.stdout}\nstderr: ${res.stderr}`);
  assert.ok(res.stdout.includes('PYTHON_LOGGING_OK'));
});

await test('logs never carry household join codes, child names, emails or chat text, and API requests get a completion line', async () => {
  const { redactFields } = await import('../server/logger.js');
  const out = JSON.stringify(redactFields({ householdCode: 'HERO-1234', syncCode: 'HERO-1234', code: 'HERO-1234', childName: 'Ava', email: 'a@b.example', idToken: 'tok', userMessage: 'my secret chat', text: 'hi', reply: 'hello kid', status: 200 }));
  for (const leaked of ['HERO-1234', 'Ava', 'a@b.example', 'my secret chat', 'hello kid']) assert.ok(!out.includes(leaked), `server logger leaked ${leaked}: ${out}`);
  assert.ok(out.includes('"status":200'), 'non-sensitive fields stay');

  const ledgerLog = readFileSync('functions-ledger/src/logging.ts', 'utf8') +
    '\n' + readFileSync('functions-ledger/src/functionsLogging.ts', 'utf8');
  assert.match(ledgerLog, /HOUSEHOLD_CODE_KEY_RE[\s\S]*householdTag\(val\)/, 'ledger logs tag household codes instead of writing them');
  assert.ok(!/drift detected in \$\{code\}/.test(readFileSync('functions-ledger/src/reconcileNightly.ts', 'utf8')), 'reconcile message must not embed the household code');

  const py = readFileSync('little-heroes-agy-service/logging_config.py', 'utf8');
  for (const k of ['email', 'childname', 'householdcode', 'synccode', 'reply', 'audiobase64']) assert.ok(py.includes(k), `python redaction covers ${k}`);
  assert.ok(/payload\.update\(redact_fields\(fields\)\)/.test(readFileSync('little-heroes-agy-service/main.py', 'utf8')), 'log_json redacts its fields');

  const serverSrc = readFileSync('server.js', 'utf8');
  assert.ok(/app\.use\(traceMiddleware\(\)\)/.test(serverSrc), 'server.js mounts unified traceMiddleware()');
  assert.ok(!/app\.use\('\/api',\s*createRequestLoggerMiddleware\(\)\)/.test(serverSrc), 'server.js must not mount a duplicate /api request logger middleware');
  const loggerSrc = readFileSync('server/logger.js', 'utf8');
  assert.ok(!/\bnew AsyncLocalStorage\b/.test(loggerSrc), 'server/logger.js must not allocate a duplicate AsyncLocalStorage');
});

await test('unified traceMiddleware sets headers once, preserves req.traceContext object, emits one http_request log, and redacts structuredLog', async () => {
  const { traceMiddleware, structuredLog, getRequestId, getTraceContext } = await import('../server/logger.js');
  const { isValidTraceparent, isValidRequestId } = await import('../server/traceContext.js');
  const emitted = [];
  let nowMs = 5000;
  const mw = traceMiddleware({
    env: { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' },
    logger: (payload) => emitted.push(payload),
    now: () => nowMs
  });

  const headerWrites = { 'x-request-id': 0, traceparent: 0 };
  const req = {
    method: 'POST',
    originalUrl: '/api/rex/chat?secret=drop-me',
    path: '/api/rex/chat',
    headers: {}
  };
  const res = Object.assign(new EventEmitter(), {
    statusCode: 201,
    headers: {},
    setHeader(k, v) {
      const lower = k.toLowerCase();
      if (lower in headerWrites) headerWrites[lower]++;
      this.headers[lower] = v;
    }
  });

  let insideCtx = null;
  let insideReqId = null;
  await new Promise((resolve) => {
    mw(req, res, () => {
      insideCtx = getTraceContext();
      insideReqId = getRequestId();
      nowMs += 37;
      res.emit('finish');
      // Real HTTP sockets also emit 'close' after 'finish'; completion must still log only once.
      res.emit('close');
      resolve();
    });
  });

  assert.equal(headerWrites['x-request-id'], 1, 'X-Request-Id header must be set once');
  assert.equal(headerWrites.traceparent, 1, 'traceparent header must be set once');
  assert.ok(isValidRequestId(res.headers['x-request-id']));
  assert.ok(isValidTraceparent(res.headers.traceparent));
  assert.equal(typeof req.traceContext, 'object');
  assert.notEqual(req.traceContext, null);
  assert.equal(typeof req.requestId, 'string');
  assert.equal(req.requestId, req.traceContext.requestId);
  assert.equal(insideCtx, req.traceContext);
  assert.equal(insideReqId, req.requestId);

  assert.equal(emitted.length, 1, 'must emit exactly one http_request log line per request');
  const entry = emitted[0];
  assert.equal(entry.severity, 'INFO');
  assert.equal(entry.service, 'little-heroes-web');
  assert.equal(entry.event, 'http_request');
  assert.equal(entry.requestId, req.requestId);
  assert.equal(entry.traceId, req.traceContext.traceId);
  assert.equal(entry.status, 201);
  assert.equal(entry.latencyMs, 37);
  assert.equal(entry.durationMs, 37);
  assert.equal(entry.method, 'POST');
  assert.equal(entry.path, '/api/rex/chat');
  assert.equal(entry.routeTier, 'ai_voice');
  assert.equal(entry['logging.googleapis.com/trace'], `projects/little-heroes-quest-8842/traces/${req.traceContext.traceId}`);

  // Verify structuredLog (used by server/tracedFetch.js) redacts sensitive fields.
  const relayLogs = [];
  structuredLog('ERROR', 'relay_error', {
    target: 'agy-rex:/chat',
    status: 502,
    durationMs: 12,
    authorization: 'Bearer top-secret-token',
    pin: '1234',
    childMessage: 'private kid chat'
  }, {
    ctx: req.traceContext,
    env: { GOOGLE_CLOUD_PROJECT: 'little-heroes-quest-8842' },
    logger: (payload, line) => relayLogs.push({ payload, line })
  });
  assert.equal(relayLogs.length, 1);
  assert.equal(relayLogs[0].payload.authorization, '[REDACTED]');
  assert.equal(relayLogs[0].payload.pin, '[REDACTED]');
  assert.equal(relayLogs[0].payload.childMessage, '[REDACTED]');
  assert.ok(!relayLogs[0].line.includes('top-secret-token'));
  assert.ok(!relayLogs[0].line.includes('private kid chat'));
});

await test('createRequestLoggerMiddleware classifies AI/voice, relay, health, fast, and static routes into strictly bounded routeTier values', async () => {
  const { classifyRouteTier, ROUTE_TIERS } = await import('../server/logger.js');
  assert.deepEqual(Object.values(ROUTE_TIERS).sort(), ['ai_voice', 'fast', 'health', 'relay', 'static']);

  const tierCases = [
    {
      tier: ROUTE_TIERS.AI_VOICE,
      urls: [
        '/api/rex/chat',
        '/api/rex/agent',
        '/api/rex/proactive?kid=1',
        '/api/gemini/chat',
        '/api/gemini/bedtime-story',
        '/api/gemini/picture-check',
        '/api/story/illustration',
        '/api/ai/image',
        '/api/voice/stt',
        '/api/voice/tts',
        '/api/local/tts',
        '/api/local/stt',
        '/api/local/stt-fast',
        '/api/local/story-audio',
        '/api/local/story-audio/clip-42.wav'
      ]
    },
    {
      tier: ROUTE_TIERS.RELAY,
      urls: [
        '/api/calendar/plan',
        '/api/calendar/plan?tz=America/Los_Angeles',
        '/api/local/calendar',
        '/api/netguard',
        '/api/local/netguard',
        '/API/Calendar/Plan?tz=utc'
      ]
    },
    {
      tier: ROUTE_TIERS.HEALTH,
      urls: [
        '/healthz',
        '/readyz',
        '/api/health/live',
        '/api/health/streams',
        '/API/Health/Live?check=1',
        '/api/health/streams?window=5m'
      ]
    },
    {
      tier: ROUTE_TIERS.FAST,
      urls: [
        '/api/voice/status',
        '/api/local/status',
        '/api/storyweaver/books?q=dragon',
        '/api/dictionary/define?word=hero',
        '/api/phonics/word?word=star',
        '/api/notify',
        '/api/telemetry/streams',
        '/api/fridge/extras'
      ]
    },
    {
      tier: ROUTE_TIERS.STATIC,
      urls: [
        '/',
        '/index.html',
        '/assets/app.js',
        '/phet/area-builder.html',
        '/api'
      ]
    }
  ];

  // Empty, non-string, or malformed paths must default to static rather than fast.
  for (const invalidPath of ['', '   ', '?check=1', 'not-a-path', null, undefined, 42]) {
    assert.equal(classifyRouteTier(invalidPath), ROUTE_TIERS.STATIC, `classifyRouteTier(${String(invalidPath)})`);
  }

  const emitted = [];
  const mw = createRequestLoggerMiddleware({
    logger: (payload) => emitted.push(payload),
    now: () => 1000
  });

  const runRequest = (originalUrl) => new Promise((resolve) => {
    const req = { method: 'POST', originalUrl, headers: {} };
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      setHeader() {}
    });
    mw(req, res, () => {
      res.emit('finish');
      resolve();
    });
  });

  for (const { tier, urls } of tierCases) {
    for (const url of urls) {
      assert.equal(classifyRouteTier(url), tier, `classifyRouteTier(${url})`);
      emitted.length = 0;
      await runRequest(url);
      assert.equal(emitted.length, 1);
      assert.equal(emitted[0].event, 'http_request');
      assert.equal(emitted[0].routeTier, tier, `middleware routeTier for ${url}`);
      assert.ok(!emitted[0].path.includes('?'), `query string must be stripped for ${url}`);
    }
  }
});

if (failures) {
  console.error(`\n❌ ${failures} structured JSON logging test(s) failed`);
  process.exit(1);
}
console.log('\n✅ All structured native JSON logging checks passed');
