/**
 * scripts/ledger/copy_household.mjs
 *
 * Copies a household to a new code for a practice run of the ledger switch, so the
 * seed → backfill → cutover steps can be tried on a copy while the real household
 * stays in legacy mode and untouched.
 *
 *   node scripts/ledger/copy_household.mjs --from <CODE> --to <TEST_CODE>           # dry run: counts only
 *   node scripts/ledger/copy_household.mjs --from <CODE> --to <TEST_CODE> --apply   # write the copy
 *
 * What is copied:
 *   - the household document, with every field that holds the source code
 *     (syncCode, ...) set to the new code, and ledgerMode set to 'legacy';
 *   - the chores, habits, task logs, bedtime stories and Studio items subcollections;
 *   - members (so the family's devices can read the copy right away; devices also
 *     join on start) and private/parentAuth (so the same parent PIN works).
 * What is not copied: wallets and every other ledger collection, kid profiles
 * (heroes/), approval requests, private backups and snapshots, passkeys and parent
 * sessions. The backfill builds the ledger side from the copied document.
 *
 * It only reads the source household. It refuses to write if the target code
 * already exists, so it can never overwrite a household.
 */
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));

/** Subcollections copied doc for doc. */
export const COPIED_SUBCOLLECTIONS = Object.freeze([
  'tasks', 'habits', 'task_logs', 'bedtime_stories', 'studio_items', 'members'
]);
/** Single private docs copied. */
export const COPIED_PRIVATE_DOCS = Object.freeze(['parentAuth']);

export function cleanCode(code) {
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{4,32}$/.test(c)) throw new Error(`Invalid household code "${code}"`);
  return c;
}

/** Replaces string values equal to `from` (any case) with `to`, at any depth. */
export function replaceCode(value, from, to) {
  if (typeof value === 'string') return value.trim().toUpperCase() === from ? to : value;
  if (Array.isArray(value)) return value.map((v) => replaceCode(v, from, to));
  if (value && typeof value === 'object' && value.constructor === Object) {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = replaceCode(v, from, to);
    return out;
  }
  return value; // Timestamps, numbers, booleans, null
}

/** The household document as it is written under the new code. */
export function copiedHouseholdDoc(data, from, to) {
  const out = replaceCode(data || {}, from, to);
  out.ledgerMode = 'legacy';
  return out;
}

async function commitInBatches(db, ops) {
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    ops.slice(i, i + 400).forEach((op) => op(batch));
    await batch.commit();
  }
}

export async function copyHousehold(db, rawFrom, rawTo, { apply = false } = {}) {
  const from = cleanCode(rawFrom);
  const to = cleanCode(rawTo);
  if (from === to) throw new Error('The test code must be different from the household code');

  const srcRef = db.collection('households').doc(from);
  const dstRef = db.collection('households').doc(to);
  const srcSnap = await srcRef.get();
  if (!srcSnap.exists) throw new Error(`Household ${from} not found`);
  const dstSnap = await dstRef.get();
  if (dstSnap.exists) throw new Error(`Household ${to} already exists; pick a new test code`);

  const sub = {};
  for (const name of COPIED_SUBCOLLECTIONS) {
    sub[name] = (await srcRef.collection(name).get()).docs.map((d) => ({ id: d.id, data: d.data() }));
  }
  const privateDocs = [];
  for (const id of COPIED_PRIVATE_DOCS) {
    const snap = await srcRef.collection('private').doc(id).get();
    if (snap.exists) privateDocs.push({ id, data: snap.data() });
  }

  const src = srcSnap.data() || {};
  const len = (v) => (Array.isArray(v) ? v.length : (v && typeof v === 'object' ? Object.keys(v).length : 0));
  const kids = Math.max(len(src.heroes), len(src.heroesMap), len(src.stateSnapshot?.heroes), len(src.stateSnapshot?.heroesMap));
  const report = {
    from,
    to,
    apply,
    sourceLedgerMode: src.ledgerMode || 'legacy',
    kids,
    counts: Object.fromEntries(COPIED_SUBCOLLECTIONS.map((n) => [n, sub[n].length])),
    private: privateDocs.map((d) => d.id)
  };
  if (!apply) return { ...report, applied: false };

  // The household doc goes first, inside a create, so a second run can't overwrite it.
  await dstRef.create(copiedHouseholdDoc(src, from, to));
  const ops = [];
  for (const name of COPIED_SUBCOLLECTIONS) {
    for (const d of sub[name]) {
      ops.push((b) => b.set(dstRef.collection(name).doc(d.id), replaceCode(d.data, from, to)));
    }
  }
  for (const d of privateDocs) ops.push((b) => b.set(dstRef.collection('private').doc(d.id), d.data));
  await commitInBatches(db, ops);
  return { ...report, applied: true };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  const args = process.argv.slice(2);
  const val = (flag) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined; };
  const from = val('--from');
  const to = val('--to');
  if (!from || !to) {
    console.error('Usage: node scripts/ledger/copy_household.mjs --from <HOUSEHOLD_CODE> --to <TEST_CODE> [--apply]');
    process.exit(1);
  }
  const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
  const { getFirestore } = requireFromLedger('firebase-admin/firestore');
  const app = getApps().length > 0 ? getApps()[0] : initializeApp();
  const db = getFirestore(app);
  try {
    const result = await copyHousehold(db, from, to, { apply: args.includes('--apply') });
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }
}
