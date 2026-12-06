/**
 * scripts/ledger/householdLists.mjs
 *
 * Since the storage split (split_domains.mjs), a household's chores, habits and task logs
 * live in the tasks, habits and task_logs subcollections, and the household document no
 * longer holds them. The ledger scripts read them through here, so a split household's
 * own chores and habits are used, not the app's defaults.
 */
import { DOMAIN_STATE_KEYS, ORDERED_DOMAINS, SORT_FIELD, stripDomainMeta } from '../../shared/domainSync.js';

const LIST_SUBCOLLECTIONS = Object.freeze(['tasks', 'habits', 'task_logs']);

/**
 * The household data with taskForest, habitIslands and taskCompletionLogs filled from the
 * subcollections when they have items (also inside stateSnapshot, which the scripts read
 * first). An empty subcollection leaves the document's own list as it is.
 */
export async function householdWithLists(hRef, data = {}) {
  const out = { ...data };
  const snap = data.stateSnapshot && typeof data.stateSnapshot === 'object' ? { ...data.stateSnapshot } : null;
  const counts = {};
  for (const sub of LIST_SUBCOLLECTIONS) {
    const qs = await hRef.collection(sub).get();
    counts[sub] = qs.size;
    if (qs.empty) continue;
    const rows = qs.docs.map((d) => ({ ...d.data(), id: d.data()?.id ?? d.id }));
    if (ORDERED_DOMAINS.has(sub)) {
      rows.sort((a, b) => (Number(a[SORT_FIELD]) || 0) - (Number(b[SORT_FIELD]) || 0));
    }
    const list = rows.map(stripDomainMeta);
    const key = DOMAIN_STATE_KEYS[sub];
    out[key] = list;
    if (snap) snap[key] = list;
  }
  if (snap) out.stateSnapshot = snap;
  return { data: out, counts };
}
