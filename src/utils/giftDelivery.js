/**
 * Who a parent's gift hasn't reached yet, from what the server has. The Android app has the same rules
 * (GiftDelivery.kt), checked against this file through scripts/android/export-contract.mjs.
 */

/** The kids a gift is for who don't hold it now. Some of them may have used it up: `kidsWithoutGift` tells. */
export function kidsNotHolding(item, heroIds, inventory) {
  if (!item?.id || item.deliveryMethod !== 'instant_gift') return [];
  const target = item.targetChildProfile || 'all';
  return heroIds.filter((id) => (target === 'all' || id === target) &&
    !inventory.some((it) => it.ownerId === id && it.itemId === item.id && Number(it.qty) > 0));
}

/** No entry says what became of it. That is only sure to mean "never arrived" when it would have been written down. */
function mayHaveBeenUsedUp(item, heroId, inventory, backfills) {
  if (inventory.some((it) => it.ownerId === heroId && it.itemId === item.id)) return true;
  const start = backfills.find((e) => e.heroId === heroId);
  // Without a backfill, everything this kid ever had is in the ledger. An unknown date counts as older.
  return Boolean(start) && !(new Date(item.createdAt).getTime() > new Date(start.createdAt).getTime());
}

/**
 * @param {object} item a thing from the Reward studio
 * @param {string[]} heroIds the family's kids now
 * @param {object[]} inventory the server's inventory documents
 * @param {object[]} entries the server's ledger entries about this item, in any order
 * @param {object[]} backfills the BACKFILL entries: when a family's older records were taken over, one for each kid
 * @returns {{heroId: string, uniqueSuffix: string}[]} The suffix is the same on every device until the gift
 *   arrives, so trying again, or two phones at once, gives it once. After a gift went back it is a new one.
 */
export function kidsWithoutGift(item, heroIds, inventory, entries, backfills) {
  const missing = [];
  for (const heroId of kidsNotHolding(item, heroIds, inventory)) {
    const last = entries.filter((e) => e.heroId === heroId && e.refs?.itemId === item.id)
      .reduce((a, b) => (a && a.walletVersionAfter > b.walletVersionAfter ? a : b), null);
    // Something else than going back came last: it was there, like a snack that is eaten up by now.
    if (last && last.type !== 'ITEM_REVOKE') continue;
    if (!last && mayHaveBeenUsedUp(item, heroId, inventory, backfills)) continue;
    const first = `gift_${heroId}_${item.id}`;
    missing.push({ heroId, uniqueSuffix: last ? `${first}_${last.walletVersionAfter}` : first });
  }
  return missing;
}

/**
 * The boxes with this item wrapped again for these kids. One that is gone is made new, and so is one from before
 * boxes knew who opened them: closing that would take the gift from the others.
 */
export function wrapAgain(crates, item, category, heroIds, now) {
  const list = Array.isArray(crates) ? crates : [];
  const isFor = (crate, heroId) => crate?.item?.id === item.id && (Array.isArray(crate.openedByHeroIds) || !crate.unboxed) && ['all', heroId].includes(crate.targetChildProfile || 'all');
  const left = heroIds.filter((heroId) => !list.some((crate) => isFor(crate, heroId)));
  const without = (ids) => (Array.isArray(ids) ? ids : []).filter((id) => !heroIds.includes(id));
  return [
    ...left.map((heroId) => ({
      id: `crate_${item.id}_${heroId}`, item, category, targetChildProfile: heroId, isOpened: false, unboxed: false, openedByHeroIds: [], createdAt: now
    })),
    ...list.map((crate) => (heroIds.some((heroId) => isFor(crate, heroId))
      ? { ...crate, unboxed: false, openedByHeroIds: without(crate.openedByHeroIds), grantedHeroIds: without(crate.grantedHeroIds) }
      : crate))
  ];
}
