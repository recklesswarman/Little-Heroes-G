/** Finds gifts that haven't reached a kid, and gives them again. Only the Parent Studio loads this file. */
import { store } from '../state/store.js';
import { ledgerClient } from './ledgerClient.js';
import { walletService } from './walletService.js';
import { ignoreExpectedError } from './telemetryService.js';
import { kidsNotHolding, kidsWithoutGift, wrapAgain } from '../utils/giftDelivery.js';

const LISTS = { parentCustomWeapons: 'weapon', parentCustomGear: 'gear', parentCustomFurniture: 'furniture', parentCustomToys: 'toy', parentCustomFood: 'food', parentCustomHeroGear: 'gear', parentCustomCollectibles: 'gear' };

/**
 * The inventory, or the ledger entries where this field has this value. From the server alone: an old copy could
 * say a gift is missing that has arrived.
 */
async function readFromServer(field = null, value = null) {
  const [fs, { db, isFirebaseAvailable }] = await Promise.all([import('firebase/firestore'), import('../config/firebase.js')]);
  const household = ledgerClient.getActiveHouseholdCode();
  if (!isFirebaseAvailable || !db || !household) throw new Error('No connection to the family account');
  const all = (name) => fs.collection(db, 'households', household, name);
  const found = await fs.getDocsFromServer(field ? fs.query(all('ledger_transactions'), fs.where(field, '==', value)) : all('inventory'));
  return found.docs.map((d) => d.data());
}

let read = readFromServer;
/** By item, the kids who haven't got it. Empty until the server has answered. */
let missing = new Map();
let missingFor = null;
let giving = null;

export function setGiftReaderForTest(reader = null) {
  read = reader || readFromServer;
  missing = new Map();
  giving = null;
}

const kidIds = () => (store.getState().heroes || []).map((h) => h?.id).filter(Boolean);
const gifts = () => Object.entries(LISTS).flatMap(([list, category]) => (store.getState()[list] || [])
  .filter((item) => item?.id && item.deliveryMethod === 'instant_gift').map((item) => ({ item, category })));

async function whoMisses(item, inventory) {
  // Most gifts have arrived, and then the ledger isn't asked.
  if (!kidsNotHolding(item, kidIds(), inventory).length) return [];
  const [entries, backfills] = await Promise.all([read('refs.itemId', item.id), read('type', 'BACKFILL')]);
  return kidsWithoutGift(item, kidIds(), inventory, entries, backfills);
}

/** Looks again. The page is drawn again only when the answer is another one. */
export async function findMissingGifts() {
  if (walletService.isLegacyLedger() || !store.isParentUnlocked()) return;
  const household = ledgerClient.getActiveHouseholdCode();
  try {
    const inventory = gifts().length ? await read() : [];
    const found = new Map();
    for (const { item } of gifts()) {
      const kids = await whoMisses(item, inventory);
      if (kids.length) found.set(item.id, kids.map(({ heroId }) => heroId));
    }
    if (household !== ledgerClient.getActiveHouseholdCode()) return;
    const isSame = missingFor === household && JSON.stringify([...found]) === JSON.stringify([...missing]);
    missing = found;
    missingFor = household;
    if (!isSame) store.notify(['parent_studio']);
  } catch (err) {
    // Such as no connection. Nothing is said about gifts then, and the next visit looks again.
    ignoreExpectedError('The gifts were not checked', err);
  }
}

/** The names of the kids who haven't got this gift. Empty while that isn't known. */
export function kidsStillWaiting(itemId) {
  if (missingFor !== ledgerClient.getActiveHouseholdCode()) return [];
  const ids = missing.get(itemId) || [];
  return (store.getState().heroes || []).filter((h) => ids.includes(h?.id)).map((h) => h.name || 'Hero');
}

export const isGivingAgain = (itemId) => giving === itemId;

/** Gives it to exactly the kids who haven't got it, in a wrapped box. Rejects when the server doesn't take it. */
export async function giveAgain(itemId) {
  const found = gifts().find(({ item }) => item.id === itemId);
  if (!found || giving || !store.isParentUnlocked()) return;
  const { item, category } = found;
  giving = itemId;
  try {
    const kids = await whoMisses(item, await read());
    if (kids.length) {
      // The box first: until the kid has the gift, no page shows it, and trying again finishes the rest.
      const state = store.getState();
      state.pendingGiftCrates = wrapAgain(state.pendingGiftCrates, item, category, kids.map(({ heroId }) => heroId), new Date().toISOString());
      store.saveState(false, true);
      const now = { queueOnNetworkError: false };
      const kind = category === 'furniture' ? 'hq_furniture' : 'studio_item';
      if (kind === 'studio_item') {
        await ledgerClient.run('upsertCatalog', {
          kind, itemId, title: item.name || item.title || itemId, costCoins: 0, active: true,
          heroIds: !item.targetChildProfile || item.targetChildProfile === 'all' ? [] : [item.targetChildProfile],
          ...(category === 'food' ? { servingsPerPurchase: Math.max(1, Math.trunc(Number(item.quantityPerPurchase)) || 1) } : {})
        }, now);
      }
      for (const { heroId, uniqueSuffix } of kids) {
        await ledgerClient.run('grantItem', { heroId, kind, itemId, reason: 'parent_gift', uniqueSuffix }, { idemId: uniqueSuffix, ...now });
      }
    }
  } finally {
    giving = null;
    await findMissingGifts();
  }
}
