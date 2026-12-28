/**
 * Who a parent's gift hasn't reached yet, from what the server has. The Android app has the same rules
 * (GiftDelivery.kt), checked against this file through scripts/android/export-contract.mjs.
 */

/**
 * @param {object} item a thing from the Reward studio
 * @param {string[]} heroIds the family's kids now
 * @param {object[]} inventory the server's inventory documents
 * @param {object[]} entries the server's ledger entries about this item, in any order
 * @returns {{heroId: string, uniqueSuffix: string}[]} The suffix is the same on every device until the gift
 *   arrives, so trying again, or two phones at once, gives it once. After a gift went back it is a new one.
 */
export function kidsWithoutGift(item, heroIds, inventory, entries) {
  if (!item?.id || item.deliveryMethod !== 'instant_gift') return [];
  const target = item.targetChildProfile || 'all';
  const missing = [];
  for (const heroId of heroIds.filter((id) => target === 'all' || id === target)) {
    if (inventory.some((it) => it.ownerId === heroId && it.itemId === item.id && Number(it.qty) > 0)) continue;
    const last = entries.filter((e) => e.heroId === heroId && e.refs?.itemId === item.id)
      .reduce((a, b) => (a && a.walletVersionAfter > b.walletVersionAfter ? a : b), null);
    // Something else than going back came last: it was there, like a snack that is eaten up by now.
    if (last && last.type !== 'ITEM_REVOKE') continue;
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
