// Kids' tablet internet through the Pi's Pi-hole: YouTube Restricted Mode + SafeSearch rules,
// bedtime off / morning on, parent buttons, the Bedtime Sanctuary trigger, the App Hosting relay,
// the Pi-hole API client and the Parent Portal card.
import './setup_mock_env.js';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildRules, desiredState, isRoutineWindow, sanitizeTablets, sanitizeSettings, normalizeClient, inWindow, toMinutes,
  formatTime, msUntil, KIDS_GROUP, BEDTIME_GROUP, BEDTIME_ALLOW, SAFETY_TARGETS
} from '../shared/netGuard.js';
import { createNetGuardService, extractParentIdToken, requiresParentAuth } from '../server/netGuardService.js';
import { createPiholeClient } from '../server/piholeClient.js';
import { createApiCors } from '../server/corsPolicy.js';
import { buildNtfyRequest } from '../src/services/ntfyEvents.js';
import { noteBedtimeStarted, netGuardRequest } from '../src/services/netGuardClient.js';
import { renderTabletInternetCard, _resetTabletInternetCard, _handleParentAuthExpiredForTests } from '../src/views/TabletInternetCard.js';
import { store } from '../src/state/store.js';
import {
  adminReaderEnabled, netGuardAdminEnabled, getAdminDb, getAdminAuth, getNetGuardAdminAuth, getNetGuardAdminDb, resetAdminDbForTests
} from '../server/adminFirestore.js';

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log(`  ✅ ${name}`); } catch (err) { failures++; console.error(`  ❌ ${name}\n     ${err.stack || err.message}`); }
}

const TZ = 'America/New_York';
// Wall-clock times on 2026-11-24 in New York (EST, UTC-5).
const at = (hhmm, day = 24) => {
  const [h, m] = hhmm.split(':').map(Number);
  return Date.UTC(2026, 10, day, h + 5, m);
};
const SAFE = {
  youtubeStrict: { v4: '216.239.38.120', v6: '2001:4860:4802:32::78' },
  youtubeModerate: { v4: '216.239.38.119', v6: '2001:4860:4802:32::77' },
  google: { v4: '216.239.38.120', v6: '2001:4860:4802:32::78' },
  bing: { v4: '204.79.197.220', v6: '' },
  duckduckgo: { v4: '52.149.246.39', v6: '' }
};
const HOST_V4 = { 'restrict.youtube.com': '216.239.38.120', 'restrictmoderate.youtube.com': '216.239.38.119', 'forcesafesearch.google.com': '216.239.38.120', 'strict.bing.com': '204.79.197.220' };
const TABLET = { id: 'nova-tab', name: "Nova's tablet", heroId: 'h_nova', client: 'aa-bb-cc-dd-ee-ff', offAt: '20:00', onAt: '07:00' };

function fakePihole() {
  const db = { groups: [{ id: 0, name: 'Default' }], domains: [], clients: [{ client: '192.168.1.50', comment: 'Dj laptop', groups: [0] }], calls: [] };
  const log = (name, arg) => db.calls.push([name, arg]);
  return {
    db,
    groups: async () => db.groups.map((g) => ({ ...g })),
    addGroup: async (name) => { log('addGroup', name); db.groups.push({ id: db.groups.length + 10, name }); },
    deleteGroup: async (name) => { log('deleteGroup', name); db.groups = db.groups.filter((g) => g.name !== name); },
    domains: async () => db.domains.map((d) => ({ ...d })),
    addDomain: async (d) => { log('addDomain', d.domain); db.domains.push({ ...d, enabled: true }); },
    updateDomain: async (d) => { log('updateDomain', d.domain); Object.assign(db.domains.find((x) => x.domain === d.domain && x.type === d.type), d); },
    deleteDomain: async (d) => { log('deleteDomain', d.domain); db.domains = db.domains.filter((x) => !(x.domain === d.domain && x.type === d.type)); },
    clients: async () => db.clients.map((c) => ({ ...c })),
    addClient: async (client, comment, groups) => { log('addClient', client); db.clients.push({ client, comment, groups }); },
    updateClient: async (client, comment, groups) => { log('updateClient', client); Object.assign(db.clients.find((c) => c.client.toUpperCase() === client.toUpperCase()), { comment, groups }); },
    deleteClient: async (client) => { log('deleteClient', client); db.clients = db.clients.filter((c) => c.client !== client); },
    devices: async () => [
      { hwaddr: 'aa:bb:cc:dd:ee:ff', macVendor: 'Samsung', lastQuery: Math.floor(at('19:58') / 1000), ips: [{ ip: '192.168.1.71', name: 'galaxy-tab' }] },
      { hwaddr: 'ip-10.0.0.9', macVendor: '', lastQuery: 1, ips: [{ ip: '10.0.0.9', name: '' }] }
    ],
    logout: async () => {}
  };
}

function projectMockFields(data, fieldMask) {
  if (!Array.isArray(fieldMask)) return { ...data };
  const out = {};
  for (const field of fieldMask) {
    if (Object.prototype.hasOwnProperty.call(data, field)) {
      out[field] = data[field];
    }
  }
  return out;
}

function makeMockAdmin({ tokens = {}, households = {}, includeGetAll = true } = {}) {
  const getAdminAuthImpl = async () => ({
    verifyIdToken: async (token) => {
      if (!Object.prototype.hasOwnProperty.call(tokens, token)) {
        throw new Error('Invalid ID token');
      }
      return tokens[token];
    }
  });
  const getCalls = [];
  const getAllCalls = [];
  let projectedPayloadBytes = 0;

  const resolveDoc = (docPath) => {
    const parts = docPath.split('/');
    if (parts[0] === 'households' && parts.length === 2) {
      return households[parts[1]]?.doc;
    }
    if (parts[0] === 'households' && parts.length === 4) {
      return households[parts[1]]?.[parts[2]]?.[parts[3]];
    }
    throw new Error(`Unexpected path ${docPath}`);
  };
  const docSnap = (data, fieldMask) => {
    const exists = data !== undefined && data !== null;
    if (!exists) return { exists: false, data: () => undefined };
    const projected = projectMockFields(data, fieldMask);
    projectedPayloadBytes += JSON.stringify(projected).length;
    return { exists: true, data: () => projected };
  };

  const dbObj = {
    collection: (col) => {
      if (col !== 'households') throw new Error(`Unexpected collection ${col}`);
      return {
        doc: (code) => {
          const h = households[code];
          const hPath = `households/${code}`;
          return {
            path: hPath,
            get: async () => {
              getCalls.push(hPath);
              return docSnap(h?.doc);
            },
            collection: (sub) => ({
              doc: (uid) => {
                const subPath = `households/${code}/${sub}/${uid}`;
                return {
                  path: subPath,
                  get: async () => {
                    getCalls.push(subPath);
                    return docSnap(h?.[sub]?.[uid]);
                  }
                };
              }
            })
          };
        }
      };
    }
  };

  if (includeGetAll) {
    dbObj.getAll = async (...args) => {
      let fieldMask;
      let refs = args;
      const last = args[args.length - 1];
      if (last && typeof last === 'object' && !('path' in last)) {
        fieldMask = last.fieldMask;
        refs = args.slice(0, -1);
      }
      getAllCalls.push({
        paths: refs.map((r) => r.path),
        fieldMask: Array.isArray(fieldMask) ? [...fieldMask] : undefined
      });
      return refs.map((r) => docSnap(resolveDoc(r.path), fieldMask));
    };
  }

  const getAdminDbImpl = async () => dbObj;
  return {
    getAdminAuthImpl,
    getAdminDbImpl,
    dbMetrics: {
      getCalls,
      getAllCalls,
      getProjectedPayloadBytes: () => projectedPayloadBytes
    }
  };
}

function makeService({ nowRef, pihole = fakePihole(), env = {}, notes = [], getAdminAuthImpl = undefined, getAdminDbImpl = undefined } = {}) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-'));
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42', ...env },
    pihole,
    resolver: { resolve4: async (h) => (HOST_V4[h] ? [HOST_V4[h]] : []), resolve6: async () => [] },
    notify: async (kind, data) => { notes.push([kind, data]); return { sent: true }; },
    now: () => nowRef.t,
    ...(getAdminAuthImpl ? { getAdminAuthImpl } : {}),
    ...(getAdminDbImpl ? { getAdminDbImpl } : {})
  });
  return { service, pihole, dir, notes };
}

function fakeRes() {
  const res = { statusCode: 200, headers: {}, body: null };
  res.setHeader = (k, v) => { res.headers[k] = v; };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  return res;
}
const lanReq = (body) => ({ body, headers: {}, socket: { remoteAddress: '192.168.1.71' } });

console.log('\n🛡️  Tablet internet guard (Pi-hole)');

await test('times, windows and client ids', () => {
  assert.equal(toMinutes('20:30'), 1230);
  assert.equal(formatTime('20:30'), '8:30 PM');
  assert.equal(formatTime('07:00'), '7:00 AM');
  assert.ok(inWindow(toMinutes('23:00'), toMinutes('20:00'), toMinutes('07:00')));
  assert.ok(inWindow(toMinutes('06:59'), toMinutes('20:00'), toMinutes('07:00')));
  assert.ok(!inWindow(toMinutes('07:00'), toMinutes('20:00'), toMinutes('07:00')));
  assert.equal(normalizeClient('aa-bb-cc-dd-ee-ff'), 'AA:BB:CC:DD:EE:FF');
  assert.equal(normalizeClient('192.168.1.71'), '192.168.1.71');
  assert.equal(normalizeClient('youtube.com'), '');
  assert.equal(normalizeClient('999.1.1.1'), '');
  assert.equal(msUntil('07:00', at('20:00'), TZ), 11 * 3600 * 1000);
});

await test('tablets and settings are cleaned up', () => {
  const list = sanitizeTablets([TABLET, { ...TABLET, id: 'dupe' }, { client: 'not-a-device' }, { id: 'x', client: '192.168.1.80', offAt: '25:00', onAt: 'soon', name: '<b>Milo</b>' }]);
  assert.equal(list.length, 2);
  assert.equal(list[0].client, 'AA:BB:CC:DD:EE:FF');
  assert.equal(list[1].offAt, '');
  assert.equal(list[1].onAt, '07:00');
  assert.ok(!list[1].name.includes('<'));
  assert.deepEqual(sanitizeSettings({ youtube: 'nope' }), { youtube: 'strict', safeSearch: true, alerts: true });
  assert.equal(sanitizeSettings({ youtube: 'moderate', safeSearch: false }).youtube, 'moderate');
});

await test('YouTube and SafeSearch rules answer with the safe address, kids group only', () => {
  const { rules, skipped } = buildRules({ youtube: 'strict', safeSearch: true }, SAFE);
  const yt = rules.filter((r) => r.comment.includes('YouTube'));
  assert.equal(yt.length, SAFETY_TARGETS[0].patterns.length);
  assert.ok(yt.every((r) => r.type === 'deny' && r.kind === 'regex' && r.group === KIDS_GROUP));
  assert.ok(yt[0].domain.endsWith(';reply=216.239.38.120;reply=2001:4860:4802:32::78'));
  assert.ok(rules.some((r) => r.domain.startsWith('^(www\\.)?bing\\.com$;reply=204.79.197.220')));
  assert.deepEqual(skipped, []);
  const moderate = buildRules({ youtube: 'moderate', safeSearch: false }, SAFE).rules;
  assert.ok(moderate.some((r) => r.domain.includes('216.239.38.119')));
  assert.ok(!moderate.some((r) => r.comment.includes('SafeSearch')));
  // No safe address found: skip that site rather than send it somewhere wrong.
  const missing = buildRules({}, { ...SAFE, duckduckgo: undefined });
  assert.deepEqual(missing.skipped, ['DuckDuckGo safe search']);
});

await test('YouTube patterns match the YouTube hosts and nothing the app needs', () => {
  const yt = SAFETY_TARGETS[0].patterns.map((p) => new RegExp(p));
  for (const host of ['www.youtube.com', 'm.youtube.com', 'youtube.com', 'youtubei.googleapis.com', 'youtube.googleapis.com', 'www.youtube-nocookie.com']) {
    assert.ok(yt.some((r) => r.test(host)), host);
  }
  for (const host of ['firestore.googleapis.com', 'music.youtube.com.evil.net', 'notyoutube.com']) assert.ok(!yt.some((r) => r.test(host)), host);
  const google = new RegExp(SAFETY_TARGETS[1].patterns[0]);
  for (const host of ['www.google.com', 'google.com', 'www.google.co.uk']) assert.ok(google.test(host), host);
  for (const host of ['accounts.google.com', 'mail.google.com', 'google.com.evil.net']) assert.ok(!google.test(host), host);
});

await test('bedtime still lets the app through, but not streaming', () => {
  const allow = BEDTIME_ALLOW.map((p) => new RegExp(p));
  const ok = (h) => allow.some((r) => r.test(h));
  for (const host of ['little-heroes-quest-8842.web.app', 'littleheroes-g1--little-heroes-quest-8842.us-east4.hosted.app', 'recklesswarman.github.io', 'firestore.googleapis.com', 'fonts.gstatic.com', 'connectivitycheck.gstatic.com', 'meshlink.tail9d175a.ts.net']) {
    assert.ok(ok(host), host);
  }
  for (const host of ['www.youtube.com', 'youtubei.googleapis.com', 'rr3---sn-abc.googlevideo.com', 'www.netflix.com', 'disneyplus.com', 'www.hulu.com', 'www.google.com', 'someone.github.io', 'evil-web.app']) {
    assert.ok(!ok(host), host);
  }
  const { rules } = buildRules({}, SAFE);
  assert.ok(rules.some((r) => r.group === BEDTIME_GROUP && r.type === 'deny' && r.domain === '.*'));
});

await test('schedule: off at curfew, on in the morning, routine and parent buttons win', () => {
  const t = sanitizeTablets([TABLET])[0];
  assert.equal(desiredState(t, {}, at('19:00'), TZ).online, true);
  assert.deepEqual([desiredState(t, {}, at('20:00'), TZ).online, desiredState(t, {}, at('20:00'), TZ).reason], [false, 'bedtime']);
  assert.equal(desiredState(t, {}, at('03:00', 25), TZ).online, false);
  assert.equal(desiredState(t, {}, at('07:00', 25), TZ).online, true);
  assert.equal(desiredState(t, { bedtimeUntil: { [t.id]: at('07:00', 25) } }, at('19:15'), TZ).reason, 'bedtime-routine');
  assert.equal(desiredState(t, { extendUntil: { [t.id]: at('20:15') } }, at('20:05'), TZ).reason, 'extra-time');
  assert.equal(desiredState(t, { overrides: { [t.id]: { mode: 'off', until: at('07:00', 25) } } }, at('12:00'), TZ).reason, 'parent-off');
  assert.equal(desiredState({ ...t, bedtime: false }, {}, at('22:00'), TZ).online, true);
  // Routine window: from 4 hours before the curfew until morning, never at lunchtime.
  assert.ok(isRoutineWindow(t, at('19:00'), TZ));
  assert.ok(!isRoutineWindow(t, at('12:00'), TZ));
  assert.ok(isRoutineWindow({ ...t, offAt: '' }, at('18:00'), TZ));
  assert.ok(!isRoutineWindow({ ...t, offAt: '' }, at('15:00'), TZ));
});

await test('adding a tablet makes the groups, rules and client in Pi-hole', async () => {
  const nowRef = { t: at('18:00') };
  const { service, pihole } = makeService({ nowRef });
  const out = await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  assert.equal(out.status, 200);
  const db = pihole.db;
  const kids = db.groups.find((g) => g.name === KIDS_GROUP).id;
  const bed = db.groups.find((g) => g.name === BEDTIME_GROUP).id;
  const client = db.clients.find((c) => c.client === 'AA:BB:CC:DD:EE:FF');
  assert.deepEqual(client.groups, [0, kids]);
  assert.ok(db.domains.some((d) => d.comment.includes('YouTube') && d.groups[0] === kids));
  assert.ok(db.domains.some((d) => d.domain === '.*' && d.groups[0] === bed));
  assert.equal(out.data.skipped.length, 1, 'DuckDuckGo has no resolved address in this test');
  assert.equal(out.data.devices[0].client, 'AA:BB:CC:DD:EE:FF');
  assert.equal(out.data.devices[0].name, 'galaxy-tab');
  assert.equal(out.data.tablets[0].lastQuery, Math.floor(at('19:58') / 1000));
  // Dj's own laptop is untouched.
  assert.deepEqual(db.clients.find((c) => c.client === '192.168.1.50').groups, [0]);
  // Saving the same thing again changes nothing.
  const before = db.calls.length;
  await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  assert.ok(!db.calls.slice(before).some(([n]) => /^(add|delete|update)/.test(n)), JSON.stringify(db.calls.slice(before)));
});

await test('curfew turns it off, morning turns it on, with phone alerts', async () => {
  const nowRef = { t: at('19:59') };
  const notes = [];
  const { service, pihole } = makeService({ nowRef, notes });
  await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  const bed = pihole.db.groups.find((g) => g.name === BEDTIME_GROUP).id;
  const groups = () => pihole.db.clients.find((c) => c.client === 'AA:BB:CC:DD:EE:FF').groups;
  nowRef.t = at('20:00');
  await service.reconcile();
  assert.ok(groups().includes(bed));
  assert.equal(notes.at(-1)[0], 'tablet_internet_off');
  nowRef.t = at('07:01', 25);
  await service.reconcile();
  assert.ok(!groups().includes(bed));
  assert.equal(notes.at(-1)[0], 'tablet_internet_on');
  assert.equal(notes.length, 2);
});

await test('Bedtime Sanctuary in the evening starts bedtime for that kid only', async () => {
  const nowRef = { t: at('12:00') };
  const { service, pihole } = makeService({ nowRef });
  const milo = { ...TABLET, id: 'milo-tab', heroId: 'h_milo', client: '192.168.1.72' };
  await service.act({ action: 'save', settings: {}, tablets: [TABLET, milo] });
  const bed = pihole.db.groups.find((g) => g.name === BEDTIME_GROUP).id;
  const groups = (c) => pihole.db.clients.find((x) => x.client === c).groups;
  let out = await service.act({ action: 'bedtime', heroId: 'h_nova' });
  assert.deepEqual(out.data.started, [], 'lunchtime does not count');
  nowRef.t = at('19:10');
  out = await service.act({ action: 'bedtime', heroId: 'h_nova' });
  assert.deepEqual(out.data.started, ['nova-tab']);
  assert.ok(groups('AA:BB:CC:DD:EE:FF').includes(bed));
  assert.ok(!groups('192.168.1.72').includes(bed));
});

await test('parent buttons: off now, on now, +15 min (max 60), back to schedule', async () => {
  const nowRef = { t: at('16:00') };
  const { service, pihole } = makeService({ nowRef });
  await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  const bed = pihole.db.groups.find((g) => g.name === BEDTIME_GROUP).id;
  const offline = () => pihole.db.clients.find((c) => c.client === 'AA:BB:CC:DD:EE:FF').groups.includes(bed);
  let out = await service.act({ action: 'off', tabletId: 'nova-tab' });
  assert.ok(offline());
  assert.equal(out.data.tablets[0].reason, 'parent-off');
  out = await service.act({ action: 'on', tabletId: 'nova-tab' });
  assert.ok(!offline());
  nowRef.t = at('20:30');
  await service.reconcile();
  assert.ok(offline(), '"on now" lasts until bedtime');
  for (let i = 0; i < 6; i++) out = await service.act({ action: 'extend', tabletId: 'nova-tab' });
  assert.ok(!offline());
  assert.equal(out.data.tablets[0].until, at('21:30'));
  out = await service.act({ action: 'auto', tabletId: 'nova-tab' });
  assert.ok(offline());
  assert.equal((await service.act({ action: 'off', tabletId: 'nope' })).status, 404);
});

await test('removing tablets puts Pi-hole back the way it was', async () => {
  const nowRef = { t: at('16:00') };
  const pihole = fakePihole();
  pihole.db.clients.push({ client: '192.168.1.72', comment: 'already here', groups: [0, 3] });
  const { service } = makeService({ nowRef, pihole });
  const milo = { ...TABLET, id: 'milo-tab', heroId: 'h_milo', client: '192.168.1.72' };
  await service.act({ action: 'save', settings: {}, tablets: [TABLET, milo] });
  await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  assert.deepEqual(pihole.db.clients.find((c) => c.client === '192.168.1.72').groups, [0, 3]);
  await service.act({ action: 'remove-all' });
  assert.ok(!pihole.db.clients.some((c) => c.client === 'AA:BB:CC:DD:EE:FF'));
  assert.ok(!pihole.db.domains.length);
  assert.ok(!pihole.db.groups.some((g) => g.name.startsWith('little-heroes')));
  assert.equal(pihole.db.clients.length, 2);
});

await test('requests need the family network (or relay token), a household code, and parent verification for privileged actions', async () => {
  const nowRef = { t: at('16:00') };
  const admin = makeMockAdmin({
    tokens: {
      'valid-parent-token': { uid: 'parent_1', firebase: { sign_in_provider: 'anonymous' } }
    },
    households: {
      HERO42: {
        doc: { parentUids: [], parentEmails: [] },
        members: { parent_1: { uid: 'parent_1', role: 'device' } },
        parent_sessions: { parent_1: { uid: 'parent_1', expiresAt: { toMillis: () => at('16:20') } } }
      }
    }
  });
  const { service } = makeService({ nowRef, env: { LOCAL_AI_RELAY_TOKEN: 'x'.repeat(32) }, ...admin });
  let res = fakeRes();
  await service.handleRequest({ body: { householdCode: 'HERO42' }, headers: {}, socket: { remoteAddress: '8.8.8.8' } }, res);
  assert.equal(res.statusCode, 403);
  res = fakeRes();
  await service.handleRequest({ body: { householdCode: 'HERO42' }, headers: { 'x-forwarded-for': '1.2.3.4' }, socket: { remoteAddress: '127.0.0.1' } }, res);
  assert.equal(res.statusCode, 403, 'Funnel without the token');
  res = fakeRes();
  await service.handleRequest(lanReq({ householdCode: 'WRONG1' }), res);
  assert.equal(res.statusCode, 403);
  res = fakeRes();
  await service.handleRequest(lanReq({ householdCode: 'hero42', action: 'status' }), res);
  assert.equal(res.statusCode, 401, 'unauthenticated status without includeDevices must be rejected');
  res = fakeRes();
  await service.handleRequest({ ...lanReq({ householdCode: 'hero42', action: 'status' }), headers: { 'x-parent-id-token': 'valid-parent-token' } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.configured, true);
  assert.equal(res.body.devices, undefined);
  // Relay token alone without parent token is rejected on /api/local/netguard
  res = fakeRes();
  await service.handleRequest({
    path: '/api/local/netguard',
    body: { householdCode: 'HERO42', action: 'save', tablets: [TABLET] },
    headers: { authorization: `Bearer ${'x'.repeat(32)}`, 'x-forwarded-for': '1.2.3.4' },
    socket: { remoteAddress: '127.0.0.1' }
  }, res);
  assert.equal(res.statusCode, 401);
  // Relay token + valid X-Parent-Id-Token succeeds
  res = fakeRes();
  await service.handleRequest({
    path: '/api/local/netguard',
    body: { householdCode: 'HERO42', action: 'save', tablets: [TABLET] },
    headers: { authorization: `Bearer ${'x'.repeat(32)}`, 'x-parent-id-token': 'valid-parent-token', 'x-forwarded-for': '1.2.3.4' },
    socket: { remoteAddress: '127.0.0.1' }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.tablets.length, 1);
  assert.equal(res.headers['Cache-Control'], 'no-store');
});

await test('App Hosting verifies parent before relaying to Pi and forwards X-Parent-Id-Token; no Pi-hole and no relay = not configured', async () => {
  const sent = [];
  const nowRef = { t: at('16:00') };
  const admin = makeMockAdmin({
    tokens: {
      'parent-tok-123': { uid: 'parent_1', firebase: { sign_in_provider: 'google.com' }, email: 'mom@example.com', email_verified: true },
      'kid-member-tok': { uid: 'kid_device_1', firebase: { sign_in_provider: 'anonymous' } },
      'outsider-tok': { uid: 'outsider_1', firebase: { sign_in_provider: 'anonymous' } },
      'revoked-tok': { uid: 'revoked_1', firebase: { sign_in_provider: 'anonymous' } }
    },
    households: {
      HERO42: {
        doc: { parentUids: ['parent_1'], parentEmails: ['mom@example.com'], revokedUids: ['revoked_1'] },
        members: {
          parent_1: { uid: 'parent_1', role: 'parent' },
          kid_device_1: { uid: 'kid_device_1', role: 'device' },
          revoked_1: { uid: 'revoked_1', role: 'device' }
        },
        parent_sessions: { parent_1: { uid: 'parent_1', expiresAt: { toMillis: () => at('16:20') } } }
      }
    }
  });
  const fetchImpl = async (url, init) => { sent.push([url, init]); return { ok: true, status: 200, json: async () => ({ configured: true, tablets: [] }) }; };
  const hosted = createNetGuardService({
    env: { PI_RELAY_URL: 'https://meshlink.tail9d175a.ts.net/pi-voice', PI_RELAY_TOKEN: 't'.repeat(32), NETGUARD_FILE: '/nonexistent/x.json' },
    fetchImpl,
    now: () => nowRef.t,
    ...admin
  });
  if (hosted.config.local) return; // running on a machine that really has Pi-hole
  // Unauthenticated privileged action is rejected before relaying
  const unauthRes = fakeRes();
  await hosted.handleRequest({ body: { householdCode: 'HERO42', action: 'off', tabletId: 'nova-tab' }, headers: {}, socket: {} }, unauthRes);
  assert.equal(unauthRes.statusCode, 401);
  assert.equal(sent.length, 0, 'must not relay unauthenticated privileged requests');
  // Authenticated parent action (via Authorization: Bearer on /api/netguard) relays with X-Parent-Id-Token
  const res = fakeRes();
  await hosted.handleRequest({
    path: '/api/netguard',
    body: { householdCode: 'HERO42', action: 'off', tabletId: 'nova-tab', junk: 'x' },
    headers: { authorization: 'Bearer parent-tok-123' },
    socket: {}
  }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(sent[0][0], 'https://meshlink.tail9d175a.ts.net/pi-voice/netguard');
  assert.equal(sent[0][1].headers.Authorization, `Bearer ${'t'.repeat(32)}`);
  assert.equal(sent[0][1].headers['X-Parent-Id-Token'], 'parent-tok-123');
  const body = JSON.parse(sent[0][1].body);
  assert.equal(body.action, 'off');
  assert.equal(body.junk, undefined);
  assert.equal(res.body.configured, true);
  // Unauthenticated status (without includeDevices) and bedtime are rejected before relaying
  const unauthStatusRes = fakeRes();
  await hosted.handleRequest({ path: '/api/netguard', body: { householdCode: 'HERO42', action: 'status' }, headers: {}, socket: {} }, unauthStatusRes);
  assert.equal(unauthStatusRes.statusCode, 401);
  assert.equal(sent.length, 1, 'must not relay unauthenticated status requests');
  const unauthBedRes = fakeRes();
  await hosted.handleRequest({ path: '/api/netguard', body: { householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova' }, headers: {}, socket: {} }, unauthBedRes);
  assert.equal(unauthBedRes.statusCode, 401);
  assert.equal(sent.length, 1, 'must not relay unauthenticated bedtime requests');
  // Non-member and revoked member bedtime calls are rejected with 403 before relaying
  for (const badTok of ['outsider-tok', 'revoked-tok']) {
    const badBedRes = fakeRes();
    await hosted.handleRequest({
      path: '/api/netguard',
      body: { householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova' },
      headers: { 'x-parent-id-token': badTok },
      socket: {}
    }, badBedRes);
    assert.equal(badBedRes.statusCode, 403);
    assert.equal(sent.length, 1, `must not relay bedtime for ${badTok}`);
  }
  // Verified household member (without parent session) relays bedtime with X-Parent-Id-Token
  const bedRes = fakeRes();
  await hosted.handleRequest({
    path: '/api/netguard',
    body: { householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova' },
    headers: { 'x-parent-id-token': 'kid-member-tok' },
    socket: {}
  }, bedRes);
  assert.equal(bedRes.statusCode, 200);
  assert.equal(sent.length, 2);
  assert.equal(sent[1][1].headers['X-Parent-Id-Token'], 'kid-member-tok');
  const bare = createNetGuardService({ env: { NETGUARD_FILE: '/nonexistent/x.json' } });
  const res2 = fakeRes();
  await bare.handleRequest({ body: {}, headers: {}, socket: {} }, res2);
  assert.equal(res2.body.configured, false);
});

await test('parent authorization rejects all privileged actions without valid parent session and fails closed without Admin credentials', async () => {
  const nowRef = { t: at('19:15') };
  const admin = makeMockAdmin({
    tokens: {
      'tok-session-ok': { uid: 'tablet_uid', firebase: { sign_in_provider: 'anonymous' } },
      'tok-session-expired': { uid: 'expired_uid', firebase: { sign_in_provider: 'anonymous' } },
      'tok-no-session': { uid: 'kid_uid', firebase: { sign_in_provider: 'anonymous' } },
      'tok-non-member': { uid: 'outsider_uid', firebase: { sign_in_provider: 'google.com' }, email: 'mom@example.com', email_verified: true },
      'tok-revoked': { uid: 'revoked_uid', firebase: { sign_in_provider: 'google.com' }, email: 'mom@example.com', email_verified: true },
      'tok-anon-claimed-parent': { uid: 'spoof_parent_uid', firebase: { sign_in_provider: 'anonymous' }, email: 'mom@example.com', email_verified: true },
      'tok-unverified-email': { uid: 'email_parent_uid', firebase: { sign_in_provider: 'password' }, email: 'dad@example.com', email_verified: false },
      'tok-verified-email': { uid: 'email_parent_uid', firebase: { sign_in_provider: 'google.com' }, email: 'dad@example.com', email_verified: true }
    },
    households: {
      HERO42: {
        doc: {
          parentUids: ['spoof_parent_uid', 'revoked_uid'],
          parentEmails: ['mom@example.com', 'dad@example.com'],
          revokedUids: ['revoked_uid']
        },
        members: {
          tablet_uid: { uid: 'tablet_uid', role: 'device' },
          expired_uid: { uid: 'expired_uid', role: 'device' },
          kid_uid: { uid: 'kid_uid', role: 'device' },
          revoked_uid: { uid: 'revoked_uid', role: 'parent' },
          spoof_parent_uid: { uid: 'spoof_parent_uid', role: 'device' },
          email_parent_uid: { uid: 'email_parent_uid', role: 'parent' }
        },
        parent_sessions: {
          tablet_uid: { uid: 'tablet_uid', expiresAt: { toMillis: () => at('19:35') } },
          expired_uid: { uid: 'expired_uid', expiresAt: { toMillis: () => at('19:00') } },
          revoked_uid: { uid: 'revoked_uid', expiresAt: { toMillis: () => at('19:35') } }
        }
      }
    }
  });
  const pihole = fakePihole();
  const { service } = makeService({ nowRef, pihole, ...admin });
  // Seed one tablet first using act() so mutations can be detected.
  await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
  const callsAfterSeed = pihole.db.calls.length;

  // 1. All privileged actions (including status without includeDevices) fail with 401 when unauthenticated, with 0 Pi-hole mutations.
  const privilegedPayloads = [
    { householdCode: 'HERO42', action: 'status' },
    { householdCode: 'HERO42', action: 'status', includeDevices: false },
    { householdCode: 'HERO42', action: 'status', includeDevices: true },
    { householdCode: 'HERO42', action: 'save', settings: {}, tablets: [] },
    { householdCode: 'HERO42', action: 'on', tabletId: 'nova-tab' },
    { householdCode: 'HERO42', action: 'off', tabletId: 'nova-tab' },
    { householdCode: 'HERO42', action: 'extend', tabletId: 'nova-tab' },
    { householdCode: 'HERO42', action: 'auto', tabletId: 'nova-tab' },
    { householdCode: 'HERO42', action: 'remove-all' }
  ];
  for (const payload of privilegedPayloads) {
    assert.equal(requiresParentAuth(payload), true);
    const res = fakeRes();
    await service.handleRequest(lanReq(payload), res);
    assert.equal(res.statusCode, 401, `expected 401 for unauthenticated ${payload.action}`);
    assert.equal(res.body.devices, undefined);
    assert.equal(res.body.authRequired, true);
  }
  assert.equal(pihole.db.calls.length, callsAfterSeed, '0 Pi-hole mutations on unauthenticated requests');

  // 2. Invalid token -> 401
  let res = fakeRes();
  await service.handleRequest({ ...lanReq({ householdCode: 'HERO42', action: 'remove-all' }), headers: { 'x-parent-id-token': 'bogus' } }, res);
  assert.equal(res.statusCode, 401);

  // 3. Expired parent session, missing session, non-member, revoked uid, anonymous parent spoof, unverified email -> 403
  for (const [token, label] of [
    ['tok-session-expired', 'expired parent session'],
    ['tok-no-session', 'member without parent session'],
    ['tok-non-member', 'non-member'],
    ['tok-revoked', 'revoked uid'],
    ['tok-anon-claimed-parent', 'anonymous account in parentUids'],
    ['tok-unverified-email', 'unverified parent email']
  ]) {
    res = fakeRes();
    await service.handleRequest({
      ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
      headers: { 'x-parent-id-token': token }
    }, res);
    assert.equal(res.statusCode, 403, `expected 403 for ${label}`);
    assert.equal(res.body.devices, undefined);
    assert.equal(res.body.authRequired, true);
  }
  assert.equal(pihole.db.calls.length, callsAfterSeed, '0 Pi-hole mutations on unauthorized requests');

  // 4. Valid unexpired parent session -> 200 and includes devices
  res = fakeRes();
  await service.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
    headers: { 'x-parent-id-token': 'tok-session-ok' }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.ok(Array.isArray(res.body.devices) && res.body.devices.length > 0);

  // 5. A signed-in real parent account (verified email in parentEmails, parent member) without
  //    a PIN-unlocked parent session is refused: the account alone never bypasses the PIN.
  for (const payload of privilegedPayloads) {
    res = fakeRes();
    await service.handleRequest({ ...lanReq(payload), headers: { 'x-parent-id-token': 'tok-verified-email' } }, res);
    assert.equal(res.statusCode, 403, `signed-in parent without a PIN session must be refused for ${payload.action}`);
    assert.equal(res.body.authRequired, true);
    assert.equal(res.body.devices, undefined);
    assert.match(res.body.error, /Parent session required/);
  }
  assert.equal(pihole.db.calls.length, callsAfterSeed, '0 Pi-hole mutations from a signed-in parent without a PIN session');

  // 5b. An unknown household answers exactly like a household the caller is not a member of.
  const unknownRes = fakeRes();
  await service.handleRequest({
    path: '/api/local/netguard',
    body: { householdCode: 'HERO42', action: 'remove-all' },
    headers: { 'x-parent-id-token': 'tok-non-member' },
    socket: { remoteAddress: '192.168.1.71' }
  }, unknownRes);
  const { service: otherHousehold } = makeService({ nowRef, env: { HOUSEHOLD_CODES: 'HERO42,GHOST9' }, ...admin });
  const ghostRes = fakeRes();
  await otherHousehold.handleRequest({ ...lanReq({ householdCode: 'GHOST9', action: 'remove-all' }), headers: { 'x-parent-id-token': 'tok-session-ok' } }, ghostRes);
  assert.equal(ghostRes.statusCode, unknownRes.statusCode);
  assert.deepEqual(ghostRes.body, unknownRes.body, 'no household-existence oracle');

  // 6. Bedtime action requires verified household membership (not parent PIN session) and never exposes devices
  assert.equal(requiresParentAuth({ action: 'bedtime', heroId: 'h_nova', includeDevices: true }), false);
  // Missing token -> 401
  res = fakeRes();
  await service.handleRequest(lanReq({ householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova', includeDevices: true }), res);
  assert.equal(res.statusCode, 401);
  assert.equal(res.body.authRequired, true);
  // Non-member and revoked member -> 403
  for (const [token, label] of [['tok-non-member', 'non-member'], ['tok-revoked', 'revoked member']]) {
    res = fakeRes();
    await service.handleRequest({
      ...lanReq({ householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova', includeDevices: true }),
      headers: { 'x-parent-id-token': token }
    }, res);
    assert.equal(res.statusCode, 403, `expected 403 for bedtime from ${label}`);
  }
  assert.equal(pihole.db.calls.length, callsAfterSeed, '0 Pi-hole mutations on unauthorized bedtime requests');
  // Verified household member without parent PIN session -> 200
  res = fakeRes();
  await service.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova', includeDevices: true }),
    headers: { 'x-parent-id-token': 'tok-no-session' }
  }, res);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { ok: true, started: ['nova-tab'] });
  assert.equal(res.body.devices, undefined);

  // 7. Fail closed when Admin credentials are unavailable (default env has no GOOGLE_APPLICATION_CREDENTIALS)
  const noAdminPihole = fakePihole();
  const { service: noAdminService } = makeService({
    nowRef,
    pihole: noAdminPihole,
    getAdminAuthImpl: async () => null,
    getAdminDbImpl: async () => null
  });
  for (const payload of [
    { householdCode: 'HERO42', action: 'remove-all' },
    { householdCode: 'HERO42', action: 'status' },
    { householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova' }
  ]) {
    res = fakeRes();
    await noAdminService.handleRequest({
      ...lanReq(payload),
      headers: { 'x-parent-id-token': 'tok-session-ok' }
    }, res);
    assert.equal(res.statusCode, 403, `expected fail-closed 403 for ${payload.action}`);
    assert.match(res.body.error, /Admin credentials/i);
    assert.equal(res.body.authRequired, false);
  }
  assert.equal(noAdminPihole.db.calls.length, 0);

  // 8. extractParentIdToken ignores Authorization when it matches LOCAL_AI_RELAY_TOKEN or path is /api/local/netguard
  assert.equal(
    extractParentIdToken({ path: '/api/local/netguard', headers: { authorization: 'Bearer some-token' } }, {}),
    ''
  );
  assert.equal(
    extractParentIdToken({ path: '/api/netguard', headers: { authorization: 'Bearer my-id-token' } }, {}),
    'my-id-token'
  );
  assert.equal(
    extractParentIdToken({ path: '/api/netguard', headers: { authorization: 'bearer   my-id-token  ' } }, {}),
    'my-id-token'
  );
  assert.equal(
    extractParentIdToken({ path: '/api/netguard', headers: { authorization: 'BearerToken' } }, {}),
    ''
  );
  const redosStart = performance.now();
  assert.equal(
    extractParentIdToken({ path: '/api/netguard', headers: { authorization: `bearer ${' '.repeat(80000)}\n` } }, {}),
    ''
  );
  assert.ok(performance.now() - redosStart < 250, 'extractParentIdToken must run in linear time on whitespace-heavy Bearer headers');

  // 9. CORS allows X-Parent-Id-Token on /netguard
  const cors = createApiCors({ env: {} });
  const corsRes = fakeRes();
  corsRes.end = () => corsRes;
  cors({ method: 'OPTIONS', path: '/netguard', headers: { origin: 'https://recklesswarman.github.io' } }, corsRes, () => {});
  assert.equal(corsRes.statusCode, 204);
  assert.match(corsRes.headers['Access-Control-Allow-Headers'], /X-Parent-Id-Token/);
});

await test('Pi-hole API client logs in, retries once on 401 and encodes regex entries', async () => {
  const calls = [];
  let logins = 0;
  let expired = true;
  const fetchImpl = async (url, init) => {
    calls.push([init.method, url, init.headers['X-FTL-SID'] || '']);
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (url.endsWith('/api/auth') && init.method === 'POST') {
      logins++;
      assert.deepEqual(JSON.parse(init.body), { password: 'pw' });
      return json(200, { session: { valid: true, sid: `sid${logins}`, validity: 300 } });
    }
    if (url.endsWith('/api/groups') && init.method === 'GET' && expired) { expired = false; return json(401, { error: { message: 'Unauthorized' } }); }
    if (url.endsWith('/api/groups') && init.method === 'GET') return json(200, { groups: [{ id: 0, name: 'Default' }] });
    if (init.method === 'PUT') return json(200, { processed: { errors: [] } });
    if (init.method === 'POST') return json(400, { error: { message: 'Bad request' } });
    return json(200, {});
  };
  const client = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl, getPassword: async () => 'pw' });
  const groups = await client.groups();
  assert.equal(groups[0].name, 'Default');
  assert.equal(logins, 2);
  assert.equal(calls.at(-1)[2], 'sid2');
  await client.updateDomain({ type: 'deny', kind: 'regex', domain: '^youtube\\.com$;reply=1.2.3.4', groups: [1], comment: 'c' });
  assert.ok(calls.at(-1)[1].endsWith('/api/domains/deny/regex/%5Eyoutube%5C.com%24%3Breply%3D1.2.3.4'));
  await assert.rejects(() => client.addGroup('x', 'y'), /Bad request/);
  const none = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl, getPassword: async () => '' });
  await assert.rejects(() => none.groups(), /No Pi-hole password/);
});

await test('phone alerts for internet off / on use fixed text', () => {
  const off = buildNtfyRequest('tablet_internet_off', { kidName: "Nova's tablet", title: 'bedtime' }, { url: 'http://127.0.0.1:8090', topic: 'little-heroes', appUrl: '' });
  assert.equal(off.init.body, "Nova's tablet's internet is off (bedtime). The Little Heroes app still works.");
  const on = buildNtfyRequest('tablet_internet_on', { kidName: "Nova's tablet" }, { url: 'http://x', topic: 't', appUrl: '' });
  assert.equal(on.init.body, "Nova's tablet's internet is back on.");
});

await test('Bedtime Sanctuary sends "bedtime" once per evening, never in the morning', async () => {
  const sent = [];
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const request = async (action, payload) => { sent.push([action, payload]); return {}; };
  const evening = new Date(2026, 10, 24, 19, 30).getTime();
  assert.equal(noteBedtimeStarted('h_nova', { nowMs: new Date(2026, 10, 24, 9, 0).getTime(), storage, request }), false);
  assert.equal(noteBedtimeStarted('h_nova', { nowMs: evening, storage, request }), true);
  assert.equal(noteBedtimeStarted('h_nova', { nowMs: evening + 60000, storage, request }), false);
  assert.equal(noteBedtimeStarted('h_milo', { nowMs: evening, storage, request }), true);
  assert.equal(noteBedtimeStarted('', { nowMs: evening, storage, request }), false);
  await Promise.resolve();
  assert.deepEqual(sent.map(([a, p]) => [a, p.heroId]), [['bedtime', 'h_nova'], ['bedtime', 'h_milo']]);
});

await test('NETGUARD_ADMIN_AUTH gives only the NetGuard check Admin credentials (App Hosting); household reads stay REST', async () => {
  const hosting = { NETGUARD_ADMIN_AUTH: '1', VITE_FIREBASE_PROJECT_ID: 'little-heroes-quest-8842' };
  const pi = { GOOGLE_APPLICATION_CREDENTIALS: '/home/pi/key.json', VITE_FIREBASE_PROJECT_ID: 'little-heroes-quest-8842' };
  resetAdminDbForTests();
  try {
    // Household reads are NOT switched to the Admin SDK by the NetGuard flag.
    assert.equal(adminReaderEnabled(hosting), false, 'household reader keeps REST on App Hosting');
    assert.equal(await getAdminDb(hosting), null, 'getAdminDb stays null with only NETGUARD_ADMIN_AUTH');
    assert.equal(await getAdminAuth(hosting), null, 'getAdminAuth stays null with only NETGUARD_ADMIN_AUTH');
    // The NetGuard parent check does get Admin Auth + Firestore (Application Default Credentials).
    assert.equal(netGuardAdminEnabled(hosting), true);
    assert.ok(await getNetGuardAdminAuth(hosting), 'NetGuard Admin Auth available with only NETGUARD_ADMIN_AUTH');
    assert.ok(await getNetGuardAdminDb(hosting), 'NetGuard Admin Firestore available with only NETGUARD_ADMIN_AUTH');
    for (const off of ['', '0', 'false', 'no']) assert.equal(netGuardAdminEnabled({ NETGUARD_ADMIN_AUTH: off }), false);
    // Pi: the key file still enables both, exactly as before.
    assert.equal(netGuardAdminEnabled(pi), true);
    assert.equal(adminReaderEnabled(pi), true);
    // Local dev (neither): no Admin SDK, NetGuard fails closed.
    assert.equal(netGuardAdminEnabled({}), false);
    assert.equal(await getNetGuardAdminAuth({}), null);
    assert.equal(await getNetGuardAdminDb({}), null);

    // The service's default lookup uses the NetGuard opt-in: without it, fail closed with the
    // Admin-credentials error; with it, the check runs (and asks for the parent's sign-in).
    const nowRef = { t: at('16:00') };
    const sent = [];
    const fetchImpl = async (url, init) => { sent.push([url, init]); return { ok: true, status: 200, json: async () => ({ configured: true }) }; };
    const relayEnv = { PI_RELAY_URL: 'https://meshlink.tail9d175a.ts.net/pi-voice', PI_RELAY_TOKEN: 't'.repeat(32), NETGUARD_FILE: '/nonexistent/x.json' };
    const closed = createNetGuardService({ env: { ...relayEnv, VITE_FIREBASE_PROJECT_ID: 'little-heroes-quest-8842' }, fetchImpl, now: () => nowRef.t });
    if (closed.config.local) return; // running on a machine that really has Pi-hole
    let res = fakeRes();
    await closed.handleRequest({ path: '/api/netguard', body: { householdCode: 'HERO42', action: 'remove-all' }, headers: {}, socket: {} }, res);
    assert.equal(res.statusCode, 403);
    assert.match(res.body.error, /Admin credentials/);
    const opened = createNetGuardService({ env: { ...relayEnv, ...hosting }, fetchImpl, now: () => nowRef.t });
    res = fakeRes();
    await opened.handleRequest({ path: '/api/netguard', body: { householdCode: 'HERO42', action: 'remove-all' }, headers: {}, socket: {} }, res);
    assert.equal(res.statusCode, 401, 'Admin auth available on App Hosting: asks for the parent sign-in instead of failing closed');
    assert.equal(res.body.authRequired, true);
    assert.equal(sent.length, 0, 'nothing relayed without a verified parent');
  } finally {
    resetAdminDbForTests();
  }
  // apphosting.yaml sets the flag for the runtime only.
  const yaml = readFileSync(new URL('../apphosting.yaml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.match(yaml, /\n  - variable: NETGUARD_ADMIN_AUTH\n    value: "1"\n    availability:\n      - RUNTIME\n/);
  assert.doesNotMatch(yaml, /HOUSEHOLD_READER/, 'App Hosting household reads stay on REST');
});

await test('client needs the household code, attaches X-Parent-Id-Token, and propagates 401/403 authRequired', async () => {
  const noCode = await netGuardRequest('status', {}, { state: {}, fetchImpl: async () => { throw new Error('no call'); } });
  assert.equal(noCode.configured, false);
  let seen;
  const data = await netGuardRequest('off', { tabletId: 'nova-tab' }, {
    state: { household: { syncCode: 'hero42' } },
    authImpl: { currentUser: { getIdToken: async () => 'firebase-id-tok' } },
    fetchImpl: async (url, init) => {
      seen = [url, JSON.parse(init.body), init.headers];
      return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, configured: true }) };
    }
  });
  assert.ok(seen[0].endsWith('/api/netguard'));
  assert.deepEqual(seen[1], { tabletId: 'nova-tab', action: 'off', householdCode: 'HERO42' });
  assert.equal(seen[2]['X-Parent-Id-Token'], 'firebase-id-tok');
  assert.equal(data.ok, true);

  // Bedtime also attaches X-Parent-Id-Token for household membership verification
  let bedHeaders;
  await netGuardRequest('bedtime', { heroId: 'h_nova' }, {
    state: { household: { syncCode: 'hero42' } },
    authImpl: { currentUser: { getIdToken: async () => 'kid-member-tok' } },
    fetchImpl: async (_url, init) => {
      bedHeaders = init.headers;
      return { status: 200, headers: { get: () => 'application/json' }, json: async () => ({ ok: true, started: [] }) };
    }
  });
  assert.equal(bedHeaders['X-Parent-Id-Token'], 'kid-member-tok');

  // 401/403 propagates authRequired and status
  const expired = await netGuardRequest('status', { includeDevices: true }, {
    state: { household: { syncCode: 'hero42' } },
    authImpl: { currentUser: { getIdToken: async () => 'expired-tok' } },
    fetchImpl: async () => ({
      status: 403,
      headers: { get: () => 'application/json' },
      json: async () => ({ configured: true, ok: false, error: 'Parent session expired' })
    })
  });
  assert.equal(expired.status, 403);
  assert.equal(expired.authRequired, true);
});

await test('an expired or missing parent session locks the Parent Panel with the expired notice', () => {
  store.isParentSessionUnlocked = true;
  store.parentLockReason = null;
  assert.equal(_handleParentAuthExpiredForTests({ configured: true, ok: false, authRequired: false, error: 'Unknown household' }), false);
  assert.equal(store.isParentSessionUnlocked, true, 'non-auth errors do not lock');
  assert.equal(_handleParentAuthExpiredForTests({ configured: true, ok: false, authRequired: true, error: 'Parent session expired. Please re-enter your PIN.' }), true);
  assert.equal(store.isParentSessionUnlocked, false);
  // The card is unmounted when the panel locks, so the PIN modal carries the reason itself.
  assert.equal(store.parentLockReason, 'expired');
  store.parentLockReason = null;
});

await test('Parent Portal card shows each tablet, its status and the setup steps', () => {
  _resetTabletInternetCard({
    configured: true, now: at('20:10'), settings: { youtube: 'strict', safeSearch: true, alerts: true }, skipped: [],
    tablets: [{ ...sanitizeTablets([TABLET])[0], online: false, reason: 'bedtime', until: at('07:00', 25), lastQuery: Math.floor(at('20:05') / 1000) }],
    devices: [{ client: '192.168.1.72', ip: '192.168.1.72', name: 'milo-tab', vendor: 'Lenovo', lastQuery: 0 }]
  });
  const html = renderTabletInternetCard();
  assert.ok(html.includes('Nova&#39;s tablet') || html.includes("Nova's tablet"));
  assert.ok(html.includes('Internet off: bedtime'));
  assert.ok(html.includes('Off at 8:00 PM'));
  assert.ok(html.includes('Last seen 5 min ago'));
  assert.ok(html.includes('data-netguard-action="on"'));
  assert.ok(html.includes('milo-tab'));
  assert.ok(html.includes('Private DNS'));
  assert.ok(!html.includes('192.168.1.163'), 'never hardcodes a personal LAN IP');
  assert.ok(html.includes('Family Internet Filter address'), 'falls back to generic home network text when dnsServerIp is unset');
  _resetTabletInternetCard({
    configured: true, now: at('20:10'), dnsServerIp: '10.0.0.5', settings: { youtube: 'strict', safeSearch: true, alerts: true }, skipped: [],
    tablets: [], devices: []
  });
  assert.ok(renderTabletInternetCard().includes('10.0.0.5'), 'renders dnsServerIp from server config when provided');
  _resetTabletInternetCard({ configured: false, error: 'The family Pi did not answer' });
  assert.ok(renderTabletInternetCard().includes('The family Pi did not answer'));
  _resetTabletInternetCard(null);
});

await test('wired into server.js, the dev server, the Parent Portal, bedtime and the Pi deploy', () => {
  const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
  assert.ok(read('server.js').includes("app.post('/api/netguard'"));
  assert.ok(read('server.js').includes("app.post('/api/local/netguard'"));
  assert.ok(read('server.js').includes('netGuardService.start()'));
  assert.ok(read('vite.config.js').includes("'/api/netguard'"));
  assert.ok(read('src/views/ParentPortalView.js').includes('renderTabletInternetCard()'));
  assert.ok(read('src/views/ParentPortalView.js').includes('bindTabletInternetCard()'));
  assert.ok(read('src/views/BedtimeStoryView.js').includes('noteBedtimeStarted('));
  assert.ok(read('scripts/pi/install-extras.sh').includes('setup-netguard.sh'));
  assert.ok(read('scripts/pi/setup-netguard.sh').includes('usermod -aG pihole'));
});

await test('verifyParentAuthorization batches into 1 db.getAll with fieldMask [revokedUids, expiresAt], preserves snap.exists when fields are absent, and falls back when db.getAll is missing', async () => {
  const nowRef = { t: at('16:00') };
  const bloatedHouseholdDoc = {
    parentUids: ['parent_1'],
    // Deliberately omit revokedUids to ensure snap.exists stays true
    heroes: Array.from({ length: 100 }, (_, i) => ({ id: `hero_${i}`, history: 'z'.repeat(80) }))
  };
  const admin = makeMockAdmin({
    tokens: {
      'tok-ok': { uid: 'parent_1', firebase: { sign_in_provider: 'anonymous' } },
      'tok-missing-exp': { uid: 'parent_no_exp', firebase: { sign_in_provider: 'anonymous' } }
    },
    households: {
      HERO42: {
        doc: bloatedHouseholdDoc,
        members: {
          parent_1: { uid: 'parent_1', role: 'device' },
          parent_no_exp: { uid: 'parent_no_exp', role: 'device' }
        },
        parent_sessions: {
          parent_1: { uid: 'parent_1', expiresAt: { toMillis: () => at('16:20') } },
          // Deliberately omit expiresAt to verify snap.exists stays true -> "Parent session expired"
          parent_no_exp: { uid: 'parent_no_exp' }
        }
      }
    }
  });
  const { service } = makeService({ nowRef, ...admin });

  const okRes = fakeRes();
  await service.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
    headers: { 'x-parent-id-token': 'tok-ok' }
  }, okRes);
  assert.equal(okRes.statusCode, 200);
  assert.deepEqual(admin.dbMetrics.getCalls, [], 'must not call unprojected docRef.get() when db.getAll exists');
  assert.equal(admin.dbMetrics.getAllCalls.length, 1);
  assert.deepEqual(admin.dbMetrics.getAllCalls[0], {
    paths: [
      'households/HERO42',
      'households/HERO42/members/parent_1',
      'households/HERO42/parent_sessions/parent_1'
    ],
    fieldMask: ['revokedUids', 'expiresAt']
  });
  const fullBytes = JSON.stringify(bloatedHouseholdDoc).length;
  assert.ok(
    admin.dbMetrics.getProjectedPayloadBytes() < fullBytes / 20,
    `expected projected payload (${admin.dbMetrics.getProjectedPayloadBytes()}B) << full household (${fullBytes}B)`
  );

  // Missing expiresAt still preserves sessSnap.exists === true -> expired message (not "required")
  const expRes = fakeRes();
  await service.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
    headers: { 'x-parent-id-token': 'tok-missing-exp' }
  }, expRes);
  assert.equal(expRes.statusCode, 403);
  assert.equal(expRes.body.error, 'Parent session expired. Please re-enter your PIN.');

  // Bedtime (requireParentSession: false) batches only household + member with fieldMask ['revokedUids']
  const bedRes = fakeRes();
  await service.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'bedtime', heroId: 'h_nova' }),
    headers: { 'x-parent-id-token': 'tok-missing-exp' }
  }, bedRes);
  assert.equal(bedRes.statusCode, 200);
  assert.deepEqual(admin.dbMetrics.getAllCalls[2], {
    paths: [
      'households/HERO42',
      'households/HERO42/members/parent_no_exp'
    ],
    fieldMask: ['revokedUids']
  });

  // Fallback when injected test double omits db.getAll
  const fallbackAdmin = makeMockAdmin({
    tokens: { 'tok-ok': { uid: 'parent_1', firebase: { sign_in_provider: 'anonymous' } } },
    households: {
      HERO42: {
        doc: { parentUids: ['parent_1'] },
        members: { parent_1: { uid: 'parent_1', role: 'device' } },
        parent_sessions: { parent_1: { uid: 'parent_1', expiresAt: { toMillis: () => at('16:20') } } }
      }
    },
    includeGetAll: false
  });
  const { service: fallbackSvc } = makeService({ nowRef, ...fallbackAdmin });
  const fbRes = fakeRes();
  await fallbackSvc.handleRequest({
    ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
    headers: { 'x-parent-id-token': 'tok-ok' }
  }, fbRes);
  assert.equal(fbRes.statusCode, 200);
  assert.equal(fallbackAdmin.dbMetrics.getCalls.length, 3);
});

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ALL_HOST_V4 = {
  'restrict.youtube.com': '216.239.38.120',
  'restrictmoderate.youtube.com': '216.239.38.119',
  'forcesafesearch.google.com': '216.239.38.120',
  'strict.bing.com': '204.79.197.220',
  'safe.duckduckgo.com': '52.149.246.39'
};

const SIX_TABLETS = Array.from({ length: 6 }, (_, i) => ({
  id: `tab-${i + 1}`,
  name: `Kid ${i + 1} tablet`,
  heroId: `h_kid_${i + 1}`,
  client: `AA:BB:CC:DD:EE:0${i + 1}`,
  offAt: '20:00',
  onAt: '07:00'
}));

function makeMockPiholeHttp({ delayMs = 0, onRequest = null } = {}) {
  const db = {
    groups: [{ id: 0, name: 'Default' }],
    domains: [],
    clients: [],
    devices: SIX_TABLETS.map((t, i) => ({
      hwaddr: t.client.toLowerCase(),
      macVendor: 'Samsung',
      lastQuery: Math.floor(at('19:58') / 1000) - i,
      ips: [{ ip: `192.168.1.${70 + i}`, name: `tab-${i + 1}` }]
    }))
  };
  let nextSid = 0;
  let activeSid = '';
  const stats = {
    authPosts: 0,
    authDeletes: 0,
    groupsGets: 0,
    totalCalls: 0,
    inFlight: 0,
    maxInFlight: 0,
    activeSidsSeen: new Set()
  };

  const fetchImpl = async (url, init = {}) => {
    const method = init.method || 'GET';
    const pathname = new URL(url).pathname;
    const headers = init.headers || {};
    const reqSid = headers['X-FTL-SID'] || '';
    const body = init.body ? JSON.parse(init.body) : null;
    stats.totalCalls++;
    stats.inFlight++;
    if (stats.inFlight > stats.maxInFlight) stats.maxInFlight = stats.inFlight;
    const json = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
    try {
      if (onRequest) await onRequest({ method, pathname, reqSid, body });
      if (delayMs > 0) await delay(delayMs);

      if (pathname === '/api/auth' && method === 'POST') {
        stats.authPosts++;
        activeSid = `sid-${++nextSid}`;
        return json(200, { session: { valid: true, sid: activeSid, validity: 300 } });
      }
      if (pathname === '/api/auth' && method === 'DELETE') {
        stats.authDeletes++;
        if (reqSid && reqSid === activeSid) activeSid = '';
        return json(200, {});
      }
      if (!reqSid || reqSid !== activeSid) {
        return json(401, { error: { message: 'Unauthorized' } });
      }
      stats.activeSidsSeen.add(reqSid);

      if (pathname === '/api/groups' && method === 'GET') {
        stats.groupsGets++;
        return json(200, { groups: db.groups.map((g) => ({ ...g })) });
      }
      if (pathname === '/api/groups' && method === 'POST') {
        db.groups.push({ id: db.groups.length + 10, name: body.name });
        return json(201, { processed: { errors: [] } });
      }
      if (pathname.startsWith('/api/groups/') && method === 'DELETE') {
        const name = decodeURIComponent(pathname.slice('/api/groups/'.length));
        db.groups = db.groups.filter((g) => g.name !== name);
        return json(200, {});
      }
      if (pathname === '/api/domains' && method === 'GET') {
        return json(200, { domains: db.domains.map((d) => ({ ...d })) });
      }
      if (pathname.startsWith('/api/domains/') && method === 'POST') {
        const [, , , type, kind] = pathname.split('/');
        db.domains.push({ type, kind, domain: body.domain, comment: body.comment, groups: body.groups, enabled: true });
        return json(201, { processed: { errors: [] } });
      }
      if (pathname.startsWith('/api/domains/') && method === 'PUT') {
        const parts = pathname.split('/');
        const type = parts[3];
        const kind = parts[4];
        const domain = decodeURIComponent(parts.slice(5).join('/'));
        const existing = db.domains.find((d) => d.type === type && d.kind === kind && d.domain === domain);
        if (existing) Object.assign(existing, body);
        return json(200, { processed: { errors: [] } });
      }
      if (pathname.startsWith('/api/domains/') && method === 'DELETE') {
        const parts = pathname.split('/');
        const type = parts[3];
        const kind = parts[4];
        const domain = decodeURIComponent(parts.slice(5).join('/'));
        db.domains = db.domains.filter((d) => !(d.type === type && d.kind === kind && d.domain === domain));
        return json(200, {});
      }
      if (pathname === '/api/clients' && method === 'GET') {
        return json(200, { clients: db.clients.map((c) => ({ ...c })) });
      }
      if (pathname === '/api/clients' && method === 'POST') {
        db.clients.push({ client: body.client, comment: body.comment, groups: body.groups });
        return json(201, { processed: { errors: [] } });
      }
      if (pathname.startsWith('/api/clients/') && method === 'PUT') {
        const client = decodeURIComponent(pathname.slice('/api/clients/'.length));
        const existing = db.clients.find((c) => c.client.toUpperCase() === client.toUpperCase());
        if (existing) Object.assign(existing, { comment: body.comment, groups: body.groups });
        return json(200, { processed: { errors: [] } });
      }
      if (pathname.startsWith('/api/clients/') && method === 'DELETE') {
        const client = decodeURIComponent(pathname.slice('/api/clients/'.length));
        db.clients = db.clients.filter((c) => c.client.toUpperCase() !== client.toUpperCase());
        return json(200, {});
      }
      if (pathname === '/api/network/devices' && method === 'GET') {
        return json(200, { devices: db.devices });
      }
      return json(404, { error: { message: `Unhandled ${method} ${pathname}` } });
    } finally {
      stats.inFlight--;
    }
  };

  return { fetchImpl, db, stats };
}

await test('safeAddresses() resolves all 5 SAFE_HOSTS in parallel and preserves last-known-good fallback', async () => {
  const nowRef = { t: at('18:00') };
  let inFlight = 0;
  let maxInFlight = 0;
  let failDuckDuckGo = false;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-dns-'));
  const pihole = fakePihole();
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42' },
    pihole,
    resolver: {
      resolve4: async (host) => {
        inFlight++;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await delay(20);
        inFlight--;
        if (failDuckDuckGo && host === 'safe.duckduckgo.com') throw new Error('ENOTFOUND');
        return ALL_HOST_V4[host] ? [ALL_HOST_V4[host]] : [];
      },
      resolve6: async () => []
    },
    now: () => nowRef.t
  });
  try {
    const first = await service.act({ action: 'save', settings: { youtube: 'strict', safeSearch: true }, tablets: [TABLET] });
    assert.equal(first.status, 200);
    assert.equal(maxInFlight, 5, 'all 5 SAFE_HOSTS DNS lookups must start in parallel');
    assert.deepEqual(first.data.skipped, []);
    assert.ok(pihole.db.domains.some((d) => d.domain.includes('duckduckgo') && d.domain.includes('52.149.246.39')));

    // Advance past 6-hour RULES_REFRESH_MS and fail DuckDuckGo lookup: last good address must be kept.
    nowRef.t += 6 * 60 * 60 * 1000 + 1000;
    failDuckDuckGo = true;
    const second = await service.act({ action: 'save', settings: { youtube: 'strict', safeSearch: true }, tablets: [TABLET] });
    assert.equal(second.status, 200);
    assert.deepEqual(second.data.skipped, [], 'last known good address should be preserved when a host fails');
    assert.ok(pihole.db.domains.some((d) => d.domain.includes('duckduckgo') && d.domain.includes('52.149.246.39')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('groupIds() creates missing groups in parallel and calls api.groups() at most twice', async () => {
  const nowRef = { t: at('18:00') };
  const base = fakePihole();
  let groupsCalls = 0;
  let addInFlight = 0;
  let maxAddInFlight = 0;
  const pihole = {
    ...base,
    groups: async () => { groupsCalls++; return base.groups(); },
    addGroup: async (name, comment) => {
      addInFlight++;
      if (addInFlight > maxAddInFlight) maxAddInFlight = addInFlight;
      await delay(20);
      addInFlight--;
      return base.addGroup(name, comment);
    }
  };
  const { service, dir } = makeService({ nowRef, pihole });
  try {
    await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
    assert.equal(groupsCalls, 2, 'at most two api.groups() calls when both groups are missing');
    assert.equal(maxAddInFlight, 2, 'both missing groups should be created in parallel');

    groupsCalls = 0;
    await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
    assert.equal(groupsCalls, 1, 'only one api.groups() call when both groups already exist');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('ensureRules(), applyClients(), and removeAll() bound concurrency to 4 and complete deletions before additions/updates', async () => {
  const nowRef = { t: at('18:00') };
  const base = fakePihole();
  const tracker = {
    domainInFlight: 0,
    maxDomainInFlight: 0,
    clientInFlight: 0,
    maxClientInFlight: 0,
    deleteDoneAt: 0,
    firstApplyStartAt: Infinity,
    seq: 0
  };
  const pihole = {
    ...base,
    addDomain: async (d) => {
      const start = ++tracker.seq;
      if (start < tracker.firstApplyStartAt) tracker.firstApplyStartAt = start;
      tracker.domainInFlight++;
      if (tracker.domainInFlight > tracker.maxDomainInFlight) tracker.maxDomainInFlight = tracker.domainInFlight;
      await delay(15);
      tracker.domainInFlight--;
      return base.addDomain(d);
    },
    updateDomain: async (d) => {
      const start = ++tracker.seq;
      if (start < tracker.firstApplyStartAt) tracker.firstApplyStartAt = start;
      tracker.domainInFlight++;
      if (tracker.domainInFlight > tracker.maxDomainInFlight) tracker.maxDomainInFlight = tracker.domainInFlight;
      await delay(15);
      tracker.domainInFlight--;
      return base.updateDomain(d);
    },
    deleteDomain: async (d) => {
      tracker.domainInFlight++;
      if (tracker.domainInFlight > tracker.maxDomainInFlight) tracker.maxDomainInFlight = tracker.domainInFlight;
      await delay(15);
      tracker.domainInFlight--;
      tracker.deleteDoneAt = ++tracker.seq;
      return base.deleteDomain(d);
    },
    addClient: async (client, comment, groups) => {
      tracker.clientInFlight++;
      if (tracker.clientInFlight > tracker.maxClientInFlight) tracker.maxClientInFlight = tracker.clientInFlight;
      await delay(15);
      tracker.clientInFlight--;
      return base.addClient(client, comment, groups);
    },
    updateClient: async (client, comment, groups) => {
      tracker.clientInFlight++;
      if (tracker.clientInFlight > tracker.maxClientInFlight) tracker.maxClientInFlight = tracker.clientInFlight;
      await delay(15);
      tracker.clientInFlight--;
      return base.updateClient(client, comment, groups);
    },
    deleteClient: async (client) => {
      tracker.clientInFlight++;
      if (tracker.clientInFlight > tracker.maxClientInFlight) tracker.maxClientInFlight = tracker.clientInFlight;
      await delay(15);
      tracker.clientInFlight--;
      return base.deleteClient(client);
    }
  };
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-bound-'));
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42' },
    pihole,
    resolver: { resolve4: async (h) => (ALL_HOST_V4[h] ? [ALL_HOST_V4[h]] : []), resolve6: async () => [] },
    now: () => nowRef.t
  });
  try {
    // Initial save with 6 tablets and 20 rules (YouTube strict + SafeSearch + Bedtime).
    await service.act({ action: 'save', settings: { youtube: 'strict', safeSearch: true }, tablets: SIX_TABLETS });
    assert.equal(base.db.domains.length, 20);
    assert.equal(tracker.maxDomainInFlight, 4, 'ensureRules additions bounded to concurrency 4');
    assert.equal(tracker.maxClientInFlight, 4, 'applyClients additions bounded to concurrency 4');

    // Switch YouTube from strict to moderate and disable one rule to trigger delete + add + update.
    base.db.domains[base.db.domains.length - 1].enabled = false;
    tracker.maxDomainInFlight = 0;
    tracker.deleteDoneAt = 0;
    tracker.firstApplyStartAt = Infinity;
    await service.act({ action: 'save', settings: { youtube: 'moderate', safeSearch: true }, tablets: SIX_TABLETS });
    assert.ok(tracker.deleteDoneAt > 0, 'obsolete strict YouTube rules must be deleted');
    assert.ok(tracker.firstApplyStartAt > tracker.deleteDoneAt, 'all domain deletions must finish before any add/update starts');
    assert.ok(tracker.maxDomainInFlight > 1 && tracker.maxDomainInFlight <= 4, `domain mutations must stay bounded (got ${tracker.maxDomainInFlight})`);

    // removeAll() must delete all 20 domains and 6 clients with bounded concurrency <= 4.
    tracker.maxDomainInFlight = 0;
    tracker.maxClientInFlight = 0;
    await service.act({ action: 'remove-all' });
    assert.equal(base.db.domains.length, 0);
    assert.equal(tracker.maxDomainInFlight, 4, 'removeAll domain deletions bounded to concurrency 4');
    assert.equal(tracker.maxClientInFlight, 4, 'removeAll client deletions bounded to concurrency 4');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('createPiholeClient coalesces concurrent login() calls and 401 refreshes into one POST /api/auth', async () => {
  let authPosts = 0;
  let currentSid = '';
  let rejectOldSid = false;
  const seenSids = [];
  const fetchImpl = async (url, init = {}) => {
    const pathname = new URL(url).pathname;
    const json = (status, body) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) });
    if (pathname === '/api/auth' && init.method === 'POST') {
      authPosts++;
      await delay(25);
      currentSid = `shared-sid-${authPosts}`;
      return json(200, { session: { valid: true, sid: currentSid, validity: 300 } });
    }
    if (pathname === '/api/auth' && init.method === 'DELETE') {
      return json(200, {});
    }
    const sid = init.headers?.['X-FTL-SID'] || '';
    if (rejectOldSid && sid === 'shared-sid-1') {
      return json(401, { error: { message: 'Session expired' } });
    }
    seenSids.push(sid);
    await delay(10);
    return json(200, { groups: [{ id: 0, name: 'Default' }], domains: [], clients: [], devices: [] });
  };
  const client = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl, getPassword: async () => 'pw' });
  await Promise.all([client.groups(), client.domains(), client.clients(), client.devices(), client.groups(), client.domains()]);
  assert.equal(authPosts, 1, '6 concurrent requests without a sid must trigger only 1 POST /api/auth');
  assert.ok(seenSids.every((s) => s === 'shared-sid-1'));

  // Simulate session expiry on 4 concurrent requests: should coalesce into 1 re-login.
  seenSids.length = 0;
  rejectOldSid = true;
  await Promise.all([client.groups(), client.domains(), client.clients(), client.devices()]);
  assert.equal(authPosts, 2, '4 concurrent 401 retries must trigger only 1 additional POST /api/auth');
  assert.ok(seenSids.every((s) => s === 'shared-sid-2'));
  await client.logout();
});

await test('act("save") uses a single POST /api/auth and single DELETE /api/auth across reconcile and status(includeDevices)', async () => {
  const nowRef = { t: at('18:00') };
  const mock = makeMockPiholeHttp({ delayMs: 5 });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-session-'));
  const pihole = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl: mock.fetchImpl, getPassword: async () => 'pw' });
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42' },
    pihole,
    resolver: { resolve4: async (h) => (ALL_HOST_V4[h] ? [ALL_HOST_V4[h]] : []), resolve6: async () => [] },
    now: () => nowRef.t
  });
  try {
    const out = await service.act({ action: 'save', settings: { youtube: 'strict', safeSearch: true }, tablets: SIX_TABLETS });
    assert.equal(out.status, 200);
    assert.equal(out.data.tablets.length, 6);
    assert.equal(out.data.devices.length, 6);
    assert.equal(mock.stats.authPosts, 1, 'save must log in once');
    assert.equal(mock.stats.authDeletes, 1, 'save must log out once');
    assert.equal(mock.stats.activeSidsSeen.size, 1, 'reconcile and status(includeDevices) must share one sid');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('status reads (device-free and includeDevices) resolve without waiting behind an active serial() write', async () => {
  const nowRef = { t: at('18:00') };
  let releaseSlowWrite;
  const slowWriteGate = new Promise((resolve) => { releaseSlowWrite = resolve; });
  let writeEnteredClients;
  const writeEnteredClientsPromise = new Promise((resolve) => { writeEnteredClients = resolve; });
  let blockClients = false;

  const mock = makeMockPiholeHttp({
    delayMs: 5,
    onRequest: async ({ method, pathname }) => {
      if (blockClients && method === 'GET' && pathname === '/api/clients') {
        writeEnteredClients();
        await slowWriteGate;
      }
    }
  });
  const admin = makeMockAdmin({
    tokens: { 'tok-parent': { uid: 'p1', firebase: { sign_in_provider: 'anonymous' } } },
    households: {
      HERO42: {
        doc: { parentUids: [], parentEmails: [] },
        members: { p1: { uid: 'p1', role: 'device' } },
        parent_sessions: { p1: { uid: 'p1', expiresAt: { toMillis: () => at('18:30') } } }
      }
    }
  });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-lockfree-'));
  const pihole = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl: mock.fetchImpl, getPassword: async () => 'pw' });
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42' },
    pihole,
    resolver: { resolve4: async (h) => (ALL_HOST_V4[h] ? [ALL_HOST_V4[h]] : []), resolve6: async () => [] },
    now: () => nowRef.t,
    ...admin
  });
  try {
    await service.act({ action: 'save', settings: {}, tablets: [TABLET] });
    mock.stats.authPosts = 0;
    mock.stats.authDeletes = 0;

    // Start a slow reconcile() in serial() that pauses mid-flight.
    blockClients = true;
    let reconcileDone = false;
    const slowReconcile = service.reconcile().then(() => { reconcileDone = true; });
    await writeEnteredClientsPromise;

    // Device-free status must return immediately while reconcile is still blocked.
    const fastRes = fakeRes();
    await service.handleRequest({
      ...lanReq({ householdCode: 'HERO42', action: 'status' }),
      headers: { 'x-parent-id-token': 'tok-parent' }
    }, fastRes);
    assert.equal(fastRes.statusCode, 200);
    assert.equal(fastRes.body.tablets.length, 1);
    assert.equal(reconcileDone, false, 'device-free status must resolve before slow reconcile finishes');

    // Device-including status must also return while reconcile is blocked, without logging out reconcile's session.
    const devRes = fakeRes();
    await service.handleRequest({
      ...lanReq({ householdCode: 'HERO42', action: 'status', includeDevices: true }),
      headers: { 'x-parent-id-token': 'tok-parent' }
    }, devRes);
    assert.equal(devRes.statusCode, 200);
    assert.equal(devRes.body.devices.length, 6);
    assert.equal(reconcileDone, false, 'includeDevices status must resolve before slow reconcile finishes');
    assert.equal(mock.stats.authDeletes, 0, 'concurrent status must not log out the active reconcile session mid-flight');

    // Now release the blocked write: it finishes cleanly and logs out once.
    releaseSlowWrite();
    await slowReconcile;
    assert.equal(reconcileDone, true);
    assert.equal(mock.stats.authDeletes, 1, 'session logs out once after all active operations finish');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

await test('benchmark: bounded parallel save (6 tablets, 20 rules) achieves measurable speedup over sequential latency', async () => {
  const CALL_DELAY_MS = 20;
  const nowRef = { t: at('18:00') };
  const mock = makeMockPiholeHttp({ delayMs: CALL_DELAY_MS });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'netguard-bench-'));
  const pihole = createPiholeClient({ config: { url: 'http://127.0.0.1' }, fetchImpl: mock.fetchImpl, getPassword: async () => 'pw' });
  const service = createNetGuardService({
    env: { PIHOLE_URL: 'http://127.0.0.1', NETGUARD_FILE: path.join(dir, 'ng.json'), REPORT_TIME_ZONE: TZ, HOUSEHOLD_CODES: 'HERO42' },
    pihole,
    resolver: {
      resolve4: async (h) => { await delay(CALL_DELAY_MS); return ALL_HOST_V4[h] ? [ALL_HOST_V4[h]] : []; },
      resolve6: async () => []
    },
    now: () => nowRef.t
  });
  try {
    const start = performance.now();
    const out = await service.act({ action: 'save', settings: { youtube: 'strict', safeSearch: true }, tablets: SIX_TABLETS });
    const elapsedMs = performance.now() - start;
    assert.equal(out.status, 200);
    assert.equal(mock.db.domains.length, 20);
    assert.equal(mock.db.clients.length, 6);
    assert.equal(mock.stats.authPosts, 1);
    assert.equal(mock.stats.authDeletes, 1);
    // Sequential equivalent: 5 DNS + all Pi-hole HTTP calls at CALL_DELAY_MS each.
    const sequentialLowerBoundMs = (5 + mock.stats.totalCalls) * CALL_DELAY_MS;
    assert.ok(
      elapsedMs < sequentialLowerBoundMs * 0.55,
      `expected >1.8x speedup: parallel took ${Math.round(elapsedMs)}ms vs sequential lower bound ${sequentialLowerBoundMs}ms (${mock.stats.totalCalls} Pi-hole calls + 5 DNS)`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

if (failures) {
  console.error(`\n❌ ${failures} tablet internet test(s) failed`);
  process.exit(1);
}
console.log('\n✅ Tablet internet guard tests passed');
