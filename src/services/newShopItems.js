/**
 * Shop items that are new in the app. The server sells only what is in the family's own list there, so a parent's
 * pages add what is missing, and a kid sees an item marked `waitsForServer` once the server has it.
 */
import { store } from '../state/store.js';
import { ledgerClient } from './ledgerClient.js';
import { walletService } from './walletService.js';
import { ignoreExpectedError } from './telemetryService.js';
import { DIGITAL_REWARDS_CATALOG } from '../data/digitalRewardsCatalog.js';
import { TOY_FURNITURE } from '../data/toyItems.js';
import { catalogDocId } from '../../shared/ledger/ids.js';

const SAVED = 'lh_items_on_server';
/** Firestore's limit for the ids in one question. */
const IDS_AT_ONCE = 30;
/** How many the server adds in one go (MAX_NEW_CATALOG_ITEMS in functions-ledger/src/handler.ts is 200). */
const ADD_AT_ONCE = 100;
const TRY_AGAIN_MS = 5 * 60 * 1000;

/** What the server says about these entries, never an old copy: then an item could look missing that is there. */
async function readFromServer(docIds) {
  const [fs, { db, isFirebaseAvailable }] = await Promise.all([import('firebase/firestore'), import('../config/firebase.js')]);
  const household = ledgerClient.getActiveHouseholdCode();
  if (!isFirebaseAvailable || !db || !household) throw new Error('No connection to the family account');
  const list = fs.collection(db, 'households', household, 'catalog');
  const parts = [];
  for (let i = 0; i < docIds.length; i += IDS_AT_ONCE) parts.push(docIds.slice(i, i + IDS_AT_ONCE));
  const found = await Promise.all(parts.map((ids) => fs.getDocsFromServer(fs.query(list, fs.where(fs.documentId(), 'in', ids)))));
  return found.flatMap((part) => part.docs.map((d) => d.data()));
}

let read = readFromServer;
/** By item: true when it is for sale on the server, false when a parent turned it off. */
let onServer = null;
let onServerFor = null;
let working = null;
let nextTry = 0;

export function setCatalogReaderForTest(reader = null) {
  read = reader || readFromServer;
  onServer = null;
  onServerFor = null;
  working = null;
  nextTry = 0;
}

/** Remembered on this device, so a page asks only about items it hasn't seen there. */
function known() {
  const household = ledgerClient.getActiveHouseholdCode();
  if (!onServer || onServerFor !== household) {
    onServerFor = household;
    onServer = new Map();
    nextTry = 0;
    try {
      const saved = JSON.parse(localStorage.getItem(SAVED) || 'null');
      if (saved?.household === household) onServer = new Map(Object.entries(saved.items || {}));
    } catch (err) {
      ignoreExpectedError('The shop items seen on the server could not be read', err);
    }
  }
  return onServer;
}

function remember(items) {
  for (const [id, isForSale] of items) onServer.set(id, isForSale);
  try {
    localStorage.setItem(SAVED, JSON.stringify({ household: onServerFor, items: Object.fromEntries(onServer) }));
  } catch (err) {
    ignoreExpectedError('The shop items seen on the server could not be saved', err);
  }
}

const hasServer = () => !walletService.isLegacyLedger() && Boolean(ledgerClient.getActiveHouseholdCode());

/** One at a time. After a failure, such as no connection, the next one waits a few minutes. */
function once(step) {
  if (!working && Date.now() >= nextTry) {
    working = step().catch((err) => {
      nextTry = Date.now() + TRY_AGAIN_MS;
      ignoreExpectedError('The new shop items were not checked', err);
    }).finally(() => { working = null; });
  }
  return working || Promise.resolve();
}

const kindOf = (item) => item.ledgerKind || 'digital_gear';

async function ask(items) {
  const household = ledgerClient.getActiveHouseholdCode();
  const there = await read(items.map((item) => catalogDocId(kindOf(item), item.id)));
  if (household !== ledgerClient.getActiveHouseholdCode()) return false;
  remember(there.map((entry) => [entry.itemId, entry.active !== false]));
  return true;
}

/** Whether a kid may see this item in the shop. */
export function isInFamilyShop(item) {
  return !item?.waitsForServer || !hasServer() || known().get(item.id) === true;
}

/** For the kids' shop and Hero HQ: asks the server about new items that it didn't have the last time. */
export function lookForNewItems(items) {
  if (!hasServer()) return Promise.resolve();
  const waiting = items.filter((item) => !isInFamilyShop(item));
  if (!waiting.length) return Promise.resolve();
  return once(async () => {
    if (!await ask(waiting)) return;
    if (waiting.some(isInFamilyShop)) store.notify(['shop']);
    else nextTry = Date.now() + TRY_AGAIN_MS;
  });
}

function entryOf(item) {
  const whole = (value) => Math.max(0, Math.floor(Number(value)) || 0);
  const costSparks = whole(item.costSparks);
  return { itemId: item.id, title: item.title || item.name, costSparks, costCoins: whole(item.costCoins ?? item.price ?? (costSparks ? 0 : 50)) };
}

/** For a parent's pages: adds the app's own items that the family's list on the server doesn't have. */
export function addNewShopItems(builtIn = [...DIGITAL_REWARDS_CATALOG, ...TOY_FURNITURE]) {
  if (!hasServer() || !store.isParentUnlocked()) return Promise.resolve();
  const removed = new Set(store.getState().deletedCustomItemIds || []);
  const hasPrice = ({ costCoins, costSparks }) => costCoins + costSparks > 0;
  const unseen = () => builtIn.filter((item) => item.id && !known().has(item.id) && !removed.has(item.id) && hasPrice(entryOf(item)));
  if (!unseen().length) return Promise.resolve();
  return once(async () => {
    if (!await ask(unseen())) return;
    const isFurniture = (item) => kindOf(item) === 'hq_furniture';
    const missing = unseen();
    // An older server doesn't know the action, or `furniture` without `items`, and refuses it. So it can never overwrite a price.
    for (const [list, all] of [['items', missing.filter((i) => !isFurniture(i))], ['furniture', missing.filter(isFurniture)]]) {
      for (let i = 0; i < all.length; i += ADD_AT_ONCE) {
        if (!store.isParentUnlocked()) return;
        const items = all.slice(i, i + ADD_AT_ONCE).map(entryOf);
        const { turnedOff = [] } = await ledgerClient.run('addCatalogItems', { [list]: items }, { queueOnNetworkError: false, silent: true });
        remember(items.map(({ itemId }) => [itemId, !turnedOff.includes(itemId)]));
      }
    }
  });
}
