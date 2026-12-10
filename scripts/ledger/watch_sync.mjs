#!/usr/bin/env node
/**
 * Read-only: watches a household's kid profiles (heroes/*), wallets and household doc
 * for a while and prints every change as "which fields changed, from what to what".
 * Use it to see which device fields two devices keep overwriting. Writes nothing.
 *
 *   node scripts/ledger/watch_sync.mjs --code <HOUSEHOLD_CODE> [--seconds 30]
 */
import { createRequire } from 'node:module';

const requireFromLedger = createRequire(new URL('../../functions-ledger/package.json', import.meta.url));
const { initializeApp, getApps } = requireFromLedger('firebase-admin/app');
const { getFirestore } = requireFromLedger('firebase-admin/firestore');

const args = process.argv.slice(2);
const arg = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const code = String(arg('--code', process.env.HOUSEHOLD_CODE || '')).trim().toUpperCase();
const seconds = Math.max(5, Math.min(300, Number(arg('--seconds', 30)) || 30));
if (!code) {
  console.error('Usage: node scripts/ledger/watch_sync.mjs --code <HOUSEHOLD_CODE> [--seconds 30]');
  process.exit(1);
}

const app = getApps().length > 0 ? getApps()[0] : initializeApp();
const db = getFirestore(app);
const hRef = db.collection('households').doc(code);

const short = (v) => {
  const s = JSON.stringify(v);
  return s === undefined ? 'undefined' : (s.length > 120 ? `${s.slice(0, 117)}...` : s);
};
const diff = (before = {}, after = {}) => {
  const keys = new Set([...Object.keys(before || {}), ...Object.keys(after || {})]);
  const out = [];
  for (const k of keys) {
    if (k === 'updatedAt') continue;
    if (JSON.stringify(before?.[k]) !== JSON.stringify(after?.[k])) out.push(`${k}: ${short(before?.[k])} -> ${short(after?.[k])}`);
  }
  return out;
};

const last = new Map();
const counts = new Map();
const t0 = Date.now();
const stamp = () => `+${((Date.now() - t0) / 1000).toFixed(1)}s`;
const watch = (label, ref, isDoc = false) => {
  const onDoc = (id, data) => {
    const key = `${label}/${id}`;
    const prev = last.get(key);
    last.set(key, data);
    if (prev === undefined) return;
    const changes = diff(prev, data);
    if (changes.length === 0) return;
    counts.set(key, (counts.get(key) || 0) + 1);
    console.log(`${stamp()} ${key}${data?.lastWriterDeviceId ? ` (device ${data.lastWriterDeviceId})` : ''}`);
    for (const c of changes.slice(0, 15)) console.log(`    ${c}`);
  };
  return isDoc
    ? ref.onSnapshot((snap) => onDoc(snap.id, snap.data() || {}))
    : ref.onSnapshot((snap) => snap.docChanges().forEach((ch) => onDoc(ch.doc.id, ch.doc.data())));
};

console.log(`Watching ${code} for ${seconds}s (read-only)...`);
const unsubs = [
  watch('heroes', hRef.collection('heroes')),
  watch('wallets', hRef.collection('wallets')),
  watch('household', hRef, true)
];
setTimeout(() => {
  unsubs.forEach((u) => u());
  console.log('\nChanges per document:');
  if (counts.size === 0) console.log('  none');
  for (const [k, n] of counts) console.log(`  ${k}: ${n}`);
  process.exit(0);
}, seconds * 1000);
