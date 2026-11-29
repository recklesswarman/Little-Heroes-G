/**
 * scripts/ledger/split_domains.mjs
 *
 * Phase 5: move a household's chores, habits, task logs and bedtime stories out of the
 * household document into their own subcollections (tasks, habits, task_logs,
 * bedtime_stories), then switch the app to them with `domainSyncMode: 'subcollections'`.
 *
 *   node scripts/ledger/split_domains.mjs --code <CODE>              # dry run: counts only
 *   node scripts/ledger/split_domains.mjs --code <CODE> --apply      # copy + switch
 *   node scripts/ledger/split_domains.mjs --code <CODE> --rollback   # copy back + switch off
 *
 * --apply
 *   1. Saves the lists as they are to private/preSplitDomains (Admin SDK only).
 *   2. Writes one document per item (chores and habits keep their order).
 *   3. Sets domainSyncMode. The app then reads the lists from the subcollections, and the
 *      next save from each device removes the old copies from the household document.
 *   It does not touch balances, approvals, ledgerMode or the PIN, and works in legacy mode.
 *
 * --rollback
 *   Copies the subcollections back into the household document (top level and
 *   stateSnapshot), clears domainSyncMode, and deletes the subcollection documents, after
 *   saving them to private/preRollbackDomains.
 *
 * Before --apply: the Pi has to read with a service account (GOOGLE_APPLICATION_CREDENTIALS,
 * see scripts/pi/little-heroes.env.example). Over the public REST read it can't see the
 * subcollections, so the fridge and weekly report would show no chores.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  DOMAIN_STATE_KEYS,
  DOMAIN_SUBCOLLECTIONS,
  DOMAIN_SYNC_MODE_FIELD,
  DOMAIN_SYNC_MODE_SPLIT,
  ORDERED_DOMAINS,
  SORT_FIELD,
  STAMP_FIELD,
  firestoreSafe,
  fitStoryInDoc,
  itemId,
  stripDomainMeta
} from '../../shared/domainSync.js';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));

function cleanCode(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(c)) throw new Error(`Invalid household code "${code}"`);
  return c;
}

/** The household's lists, as the app sees them (a non-empty top-level copy wins). */
export function domainListsFromHousehold(data = {}) {
  const snap = data.stateSnapshot && typeof data.stateSnapshot === 'object' ? data.stateSnapshot : {};
  const out = {};
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    const key = DOMAIN_STATE_KEYS[sub];
    const top = Array.isArray(data[key]) ? data[key] : null;
    const inner = Array.isArray(snap[key]) ? snap[key] : null;
    out[sub] = (top && top.length ? top : inner) || top || [];
  }
  return out;
}

/** The documents to write for one list: one per item with an id, first copy of an id wins. */
export function domainDocs(sub, items) {
  const docs = [];
  const seen = new Set();
  let skipped = 0;
  (Array.isArray(items) ? items : []).forEach((raw) => {
    const id = itemId(raw);
    if (!id || seen.has(id) || id.includes('/')) { skipped++; return; }
    seen.add(id);
    const fitted = sub === 'bedtime_stories' ? fitStoryInDoc(raw) : raw;
    const data = { ...firestoreSafe(stripDomainMeta(fitted)), id };
    if (ORDERED_DOMAINS.has(sub)) data[SORT_FIELD] = docs.length;
    docs.push({ id, data });
  });
  return { docs, skipped };
}

async function commitInBatches(db, ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

export async function splitDomains(db, rawCode, { apply = false, nowMs = Date.now() } = {}) {
  const code = cleanCode(rawCode);
  const hRef = db.collection('households').doc(code);
  const snap = await hRef.get();
  if (!snap.exists) throw new Error(`Household ${code} not found`);
  const data = snap.data() || {};
  const lists = domainListsFromHousehold(data);
  const plan = {};
  for (const sub of DOMAIN_SUBCOLLECTIONS) plan[sub] = domainDocs(sub, lists[sub]);

  const report = {
    code,
    apply,
    alreadySplit: data[DOMAIN_SYNC_MODE_FIELD] === DOMAIN_SYNC_MODE_SPLIT,
    counts: Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((s) => [s, plan[s].docs.length])),
    skippedNoId: Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((s) => [s, plan[s].skipped]))
  };
  if (report.alreadySplit) return { ...report, applied: false, note: 'Already split; nothing written.' };
  if (!apply) return { ...report, applied: false };

  const nowIso = new Date(nowMs).toISOString();
  await hRef.collection('private').doc('preSplitDomains').set({
    savedAt: nowIso,
    lists: Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((s) => [s, JSON.stringify(lists[s])]))
  });

  // Start from empty subcollections so nothing left over from a test reappears.
  const ops = [];
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    const existing = await hRef.collection(sub).listDocuments();
    const keep = new Set(plan[sub].docs.map((d) => d.id));
    for (const ref of existing) if (!keep.has(ref.id)) ops.push((b) => b.delete(ref));
    for (const d of plan[sub].docs) {
      ops.push((b) => b.set(hRef.collection(sub).doc(d.id), { ...d.data, [STAMP_FIELD]: nowIso }));
    }
  }
  await commitInBatches(db, ops);
  await hRef.update({ [DOMAIN_SYNC_MODE_FIELD]: DOMAIN_SYNC_MODE_SPLIT });
  return { ...report, applied: true };
}

export async function rollbackSplit(db, rawCode, { nowMs = Date.now() } = {}) {
  const code = cleanCode(rawCode);
  const hRef = db.collection('households').doc(code);
  const snap = await hRef.get();
  if (!snap.exists) throw new Error(`Household ${code} not found`);
  const { FieldValue } = requireFromLedger('firebase-admin/firestore');

  const lists = {};
  const refs = [];
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    const qs = await hRef.collection(sub).get();
    const rows = qs.docs.map((d) => ({ ...d.data(), id: d.id }));
    if (ORDERED_DOMAINS.has(sub)) {
      rows.sort((a, b) => (Number(a[SORT_FIELD]) || 0) - (Number(b[SORT_FIELD]) || 0));
    } else {
      rows.sort((a, b) => (new Date(b.completedAt || b.timestamp || 0).getTime() || 0) - (new Date(a.completedAt || a.timestamp || 0).getTime() || 0));
    }
    lists[sub] = rows.map(stripDomainMeta);
    refs.push(...qs.docs.map((d) => d.ref));
  }
  const nowIso = new Date(nowMs).toISOString();
  await hRef.collection('private').doc('preRollbackDomains').set({
    savedAt: nowIso,
    lists: Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((s) => [s, JSON.stringify(lists[s])]))
  });

  const patch = { [DOMAIN_SYNC_MODE_FIELD]: FieldValue.delete() };
  for (const sub of DOMAIN_SUBCOLLECTIONS) {
    const key = DOMAIN_STATE_KEYS[sub];
    // Where the app keeps each list in the doc: logs at the top level (newest 200),
    // stories in stateSnapshot, chores and habits in both.
    if (sub === 'task_logs') { patch[key] = lists[sub].slice(0, 200); continue; }
    patch[`stateSnapshot.${key}`] = lists[sub];
    if (sub !== 'bedtime_stories') patch[key] = lists[sub];
  }
  await hRef.update(patch);
  await commitInBatches(db, refs.map((ref) => (b) => b.delete(ref)));
  return {
    code,
    rolledBack: true,
    counts: Object.fromEntries(DOMAIN_SUBCOLLECTIONS.map((s) => [s, lists[s].length]))
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const codeIdx = args.indexOf('--code');
  const code = codeIdx >= 0 ? args[codeIdx + 1] : process.env.HOUSEHOLD_CODE;
  if (!code) {
    console.error('Usage: node scripts/ledger/split_domains.mjs --code <HOUSEHOLD_CODE> [--apply | --rollback]');
    process.exit(1);
  }
  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const db = getFirestore(app);
  const result = args.includes('--rollback')
    ? await rollbackSplit(db, code)
    : await splitDomains(db, code, { apply: args.includes('--apply') });
  console.log(JSON.stringify(result, null, 2));
}
