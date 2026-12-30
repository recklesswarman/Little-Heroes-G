/**
 * src/services/ledgerFacade.js
 *
 * Lightweight cold-start facade for the five ledger sync modules
 * (ledgerStoreBridge, walletService, ledgerShadow, streamLifecycleMonitor,
 * ledgerClient). Keeps ~130 kB of ledger sync code out of the entry chunk
 * until Stage-2 cloudBootstrap.js loads and attaches it after first paint.
 *
 * In Node.js unit/integration tests (where import.meta.env is undefined),
 * attachLedgerBridge() synchronously loads and attaches the real modules via
 * process.getBuiltinModule('module').createRequire so existing tests run
 * unchanged; Vite dead-code eliminates that branch in browser builds.
 */

import { CURRENCIES } from '../../shared/ledger/currencies.js';
import { ignoreExpectedError } from './telemetryService.js';

let _walletService = null;
let _ledgerClient = null;
let _messages = null;
let _goals = null;
let _storeInstance = null;
let _cachedLedgerMode = 'legacy';
let _pendingHouseholdCode = null;
let _clientLoadPromise = null;

export function readLegacyBalance(hero, currency, petId) {
  if (!hero) return 0;
  if (currency === CURRENCIES.GOLD_POINTS) return Number(hero.points) || 0;
  if (currency === CURRENCIES.HABIT_TOKENS) return Number(hero.coins) || 0;
  if (currency === CURRENCIES.HERO_XP) return Number(hero.xp) || 0;
  if (currency === CURRENCIES.PET_SPARKS || currency === 'EVOLUTION_SPARKS') {
    const pid = petId != null ? String(petId) : String(hero.activePetId || '');
    if (pid && hero.petSparkMap && typeof hero.petSparkMap[pid] === 'number') {
      return hero.petSparkMap[pid];
    }
    return Number(hero.sparks) || Number(hero.evolutionSparks) || 0;
  }
  if (currency === CURRENCIES.PET_XP) {
    const pid = petId != null ? String(petId) : String(hero.activePetId || '');
    if (pid && hero.petXpMap && typeof hero.petXpMap[pid] === 'number') {
      return hero.petXpMap[pid];
    }
    return 0;
  }
  return 0;
}

function _loadLedgerClientAsync() {
  if (_ledgerClient) return Promise.resolve(_ledgerClient);
  if (!_clientLoadPromise) {
    _clientLoadPromise = import('./ledgerClient.js')
      .then((mod) => {
        if (mod?.ledgerClient) {
          _ledgerClient = mod.ledgerClient;
          if (_pendingHouseholdCode && typeof _ledgerClient.setActiveHouseholdCode === 'function') {
            _ledgerClient.setActiveHouseholdCode(_pendingHouseholdCode);
          }
        }
        return _ledgerClient;
      })
      .catch((err) => {
        ignoreExpectedError('ledgerClient chunk unavailable offline', err);
        _clientLoadPromise = null;
        return null;
      });
  }
  return _clientLoadPromise;
}

export function registerLedgerServices({ walletService, ledgerClient, attachLedgerBridge: attachFn, parentMessagesCard, habitGoals } = {}, storeInstance = null) {
  if (parentMessagesCard) _messages = parentMessagesCard;
  if (habitGoals) _goals = habitGoals;
  if (walletService) {
    _walletService = walletService;
    if (_cachedLedgerMode !== 'legacy' && walletService.getLedgerMode?.() === 'legacy') {
      walletService.setLedgerMode(_cachedLedgerMode);
    }
  }
  if (ledgerClient) {
    _ledgerClient = ledgerClient;
    if (_pendingHouseholdCode && typeof _ledgerClient.setActiveHouseholdCode === 'function') {
      _ledgerClient.setActiveHouseholdCode(_pendingHouseholdCode);
    }
  }
  const targetStore = storeInstance || _storeInstance;
  if (targetStore) {
    _storeInstance = targetStore;
    if (typeof attachFn === 'function' && !targetStore.__ledgerBridgeAttached) {
      attachFn(targetStore);
      if (typeof targetStore.notify === 'function') {
        targetStore.notify();
      }
    }
  }
}

export function isLegacyLedger() {
  return _walletService ? _walletService.isLegacyLedger() : _cachedLedgerMode === 'legacy';
}

export const walletFacade = {
  getLedgerMode() {
    return _walletService ? _walletService.getLedgerMode() : _cachedLedgerMode;
  },

  isLegacyLedger() {
    return isLegacyLedger();
  },

  setLedgerMode(mode) {
    _cachedLedgerMode = (mode === 'authoritative' || mode === 'migrating') ? mode : 'legacy';
    if (_walletService) {
      _walletService.setLedgerMode(_cachedLedgerMode);
    }
  },

  getStatus() {
    return _walletService ? _walletService.getStatus() : 'idle';
  },

  balanceOf(heroId, currency, petId = null, fallbackHero = null) {
    if (_walletService) {
      return _walletService.balanceOf(heroId, currency, petId, fallbackHero);
    }
    return readLegacyBalance(fallbackHero, currency, petId);
  },

  formatBalance(heroId, currency, petId = null, fallbackHero = null) {
    if (_walletService) {
      return _walletService.formatBalance(heroId, currency, petId, fallbackHero);
    }
    const val = readLegacyBalance(fallbackHero, currency, petId);
    return val === null ? '…' : String(val);
  },

  getHeroProfile(heroId) {
    return _walletService ? _walletService.getHeroProfile(heroId) : null;
  },

  heroOwnsItem(heroId, kind, itemId) {
    return _walletService ? _walletService.heroOwnsItem(heroId, kind, itemId) : false;
  },

  ensureInventory() {
    return _walletService?.ensureInventory?.() || false;
  },

  getPetPrice(petId) {
    return _walletService ? _walletService.getPetPrice(petId) : null;
  },

  hasPendingLock(heroId, lockKey) {
    return _walletService ? _walletService.hasPendingLock(heroId, lockKey) : false;
  },

  needsRedo(heroId, lockKey) {
    return _walletService ? _walletService.needsRedo(heroId, lockKey) : false;
  },

  get messages() {
    return _messages;
  },

  get goals() {
    return _goals;
  }
};

export const ledgerClientFacade = {
  setActiveHouseholdCode(code) {
    _pendingHouseholdCode = code;
    if (_ledgerClient) {
      _ledgerClient.setActiveHouseholdCode(code);
    }
  },

  async run(action, args = {}, opts = {}) {
    const client = _ledgerClient || await _loadLedgerClientAsync();
    if (!client) {
      const err = new Error('Ledger client unavailable offline');
      err.code = 'unavailable';
      throw err;
    }
    return client.run(action, args, opts);
  },

  async joinHouseholdOnStart(code, deviceId = '', deviceLabel = 'Hero Device') {
    const client = _ledgerClient || await _loadLedgerClientAsync();
    if (!client) return null;
    return client.joinHouseholdOnStart(code, deviceId, deviceLabel);
  },

  async updateHeroProfileFields(code, heroId, fields = {}, counters = {}, firestoreOverride = null) {
    const client = _ledgerClient || await _loadLedgerClientAsync();
    if (!client) return false;
    return client.updateHeroProfileFields(code, heroId, fields, counters, firestoreOverride);
  }
};

function tryAttachSyncInNode(storeInstance) {
  // Vite statically defines import.meta.env in browser builds, so this Node-only
  // fallback is dead-code eliminated during `vite build`.
  if (typeof import.meta.env !== 'undefined') return;
  const nodeProcess = globalThis.process;
  if (typeof nodeProcess === 'undefined' || !nodeProcess.versions?.node) return;
  if (typeof import.meta?.url !== 'string' || !import.meta.url.startsWith('file:')) return;
  try {
    const modBuiltin = nodeProcess.getBuiltinModule?.('module');
    if (!modBuiltin?.createRequire) return;
    const req = modBuiltin.createRequire(import.meta.url);
    const walletMod = req('./walletService.js');
    const clientMod = req('./ledgerClient.js');
    const bridgeMod = req('./ledgerStoreBridge.js');
    registerLedgerServices(
      {
        walletService: walletMod?.walletService,
        ledgerClient: clientMod?.ledgerClient,
        attachLedgerBridge: bridgeMod?.attachLedgerBridge
      },
      storeInstance
    );
  } catch (err) {
    ignoreExpectedError('sync ledger require unavailable in bundled runtime', err);
  }
}

export function attachLedgerBridge(storeInstance) {
  _storeInstance = storeInstance;
  tryAttachSyncInNode(storeInstance);
  return storeInstance;
}
