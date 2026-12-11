#!/usr/bin/env node
/**
 * Read-only: what the ledger recorded for each kid today (household time zone):
 * every transaction with what it paid, the approvals waiting for a parent, and the
 * once-a-day claims (habits and brushes). Use it to check whether something a kid did
 * reached the server. Writes nothing.
 *
 *   node scripts/ledger/today_activity.mjs --code <HOUSEHOLD_CODE> [--hours 24]
 */
import { createRequire } from 'node:module';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const code = String(arg('--code', process.env.HOUSEHOLD_CODE || '')).trim().toUpperCase();
const hours = Math.max(1, Math.min(72, Number(arg('--hours', 24)) || 24));
if (!code) {
  console.error('Usage: node scripts/ledger/today_activity.mjs --code <HOUSEHOLD_CODE> [--hours 24]');
  process.exit(1);
}

const app = getApps().length > 0 ? getApps()[0] : initializeApp();
const db = getFirestore(app);
const hRef = db.collection('households').doc(code);

const since = new Date(Date.now() - hours * 3600_000).toISOString();
const paid = (d = {}) => Object.entries(d).filter(([, v]) => Number(v)).map(([k, v]) => `${k} ${v > 0 ? '+' : ''}${v}`).join(', ') || 'nothing';

const hSnap = await hRef.get();
if (!hSnap.exists) {
  console.error(`No household ${code}`);
  process.exit(1);
}
console.log(`Household ${code}: ledgerMode ${hSnap.data()?.ledgerMode}; last ${hours}h (since ${since})`);

const names = new Map((await hRef.collection('heroes').get()).docs.map((d) => [d.id, d.data()?.name || d.id]));
const txns = (await hRef.collection('ledger_transactions').where('createdAt', '>=', since).get()).docs
  .map((d) => d.data())
  .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
console.log(`\nTransactions (${txns.length}):`);
for (const t of txns) {
  const what = t.refs?.activityType ? `${t.refs.activityType}:${t.refs.activityId}` : (t.refs?.requestId || t.refs?.itemId || '');
  console.log(`  ${t.createdAt}  ${names.get(t.heroId) || t.heroId}  ${t.type}  ${what}  -> ${paid(t.delta)}  [${t.actor?.deviceId || ''}]`);
}

const pending = (await hRef.collection('approval_requests').where('status', '==', 'pending').get()).docs.map((d) => d.data());
console.log(`\nWaiting for a parent (${pending.length}):`);
for (const r of pending) {
  console.log(`  ${r.createdAt}  ${names.get(r.heroId) || r.heroId}  ${r.kind}  ${r.taskId || r.rewardId || ''}  "${r.title || ''}"  amount ${r.amount ?? ''}`);
}

const claims = (await hRef.collection('daily_claims').where('createdAt', '>=', since).get()).docs.map((d) => d.data());
console.log(`\nOnce-a-day claims (${claims.length}):`);
for (const c of claims) console.log(`  ${c.createdAt}  ${names.get(c.heroId) || c.heroId}  ${c.lockKey}  day ${c.day}`);

const rules = (await hRef.collection('reward_rules').where('activityType', '==', 'toothbrush_battle').get()).docs.map((d) => d.data());
console.log(`\nToothbrush battle rules (${rules.length}): ${rules.slice(0, 3).map((r) => `${r.ruleId} tokens ${r.tokens} points ${r.points} gated ${r.approvalGated}`).join('; ')}`);
process.exit(0);
