// Thin composition facade for the singleton application store.
// Domain-specific state logic lives under src/state/slices/ so feature branches
// touching unrelated domains do not conflict on this file.
import { attachLedgerBridge } from '../services/ledgerStoreBridge.js';
import { persistenceAndSyncSlice } from './slices/persistenceAndSyncSlice.js';
import { heroesSlice } from './slices/heroesSlice.js';
import { tasksAndHabitsSlice } from './slices/tasksAndHabitsSlice.js';
import { battlesSlice } from './slices/battlesSlice.js';
import { petsSlice } from './slices/petsSlice.js';
import { rewardsAndShopSlice } from './slices/rewardsAndShopSlice.js';
import { storiesAndWorldSlice } from './slices/storiesAndWorldSlice.js';
import { parentSettingsSlice } from './slices/parentSettingsSlice.js';

export {
  KID_AVATARS,
  STORAGE_KEY,
  VIEW_STATE_STORAGE_KEY,
  ALL_24_PET_IDS,
  DEFAULT_PET_LEVEL_MAP,
  DEFAULT_PET_XP_MAP,
  PET_PRICE_COINS,
  HERO_STAMPED_FIELDS,
  PARENT_SETTINGS_UNSTAMPED,
  PARENT_PIN_PATTERN,
  UNLIMITED_COMPANION_TURNS,
  MAX_COMPANION_PHRASES,
  MAX_COMPANION_PHRASE_LENGTH,
  PARENT_IDLE_LOCK_MS,
  PARENT_SESSION_EXPIRY_MARGIN_MS,
  DEFAULT_SCREEN_TIME_LOCK_MESSAGE,
  SCREEN_TIME_RATES,
  SCREEN_TIME_MAX_CAP
} from './slices/shared.js';

class Store {
  constructor() {
    this.subscribers = new Set();
    this.isParentSessionUnlocked = false;
    this.syncService = null;
    this._dirtyDomains = new Map();
    this._dirtyDomainSeq = 0;
    this._domainPersistScheduled = false;
    this._domainPersistDirty = false;
    if (typeof localStorage !== 'undefined') {
      try {
        localStorage.removeItem('gemini_api_key');
      } catch {}
    }
    this.state = this.loadState();
    if (this.state?.liveRex?.geminiApiKey) {
      delete this.state.liveRex.geminiApiKey;
    }
    this.resetHeroFieldBaseline();
    this.resetParentSettingsBaseline();
  }

  setSyncService(service) {
    this.syncService = service;
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  notify() {
    for (const fn of this.subscribers) {
      try {
        fn(this.state);
      } catch (e) {
        console.error('Subscriber error', e);
      }
    }
  }

  getState() {
    return this.state;
  }

  init() {
    this.state = this.loadState();
    (this.state.heroes || []).forEach((h) => this.rollScreenTimeDay(h));
    this.resetHeroFieldBaseline();
    this.resetParentSettingsBaseline();
    return this.state;
  }

  setAuthService(service) {
    this.authService = service;
  }

  setPersistentLinkService(service) {
    this.persistentLinkService = service;
  }
}

Object.assign(
  Store.prototype,
  persistenceAndSyncSlice,
  heroesSlice,
  tasksAndHabitsSlice,
  battlesSlice,
  petsSlice,
  rewardsAndShopSlice,
  storiesAndWorldSlice,
  parentSettingsSlice
);

export const store = attachLedgerBridge(new Store());
