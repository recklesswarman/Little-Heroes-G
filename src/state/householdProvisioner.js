import { Sound } from '../audio/sfx.js';
import { walletService } from '../services/walletService.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { generateHouseholdCode } from '../utils/householdHeuristics.js';
import { ignoreExpectedError } from '../services/telemetryService.js';

/**
 * Shared async household provisioning helper used by both onboarding (`initNewHousehold`)
 * and post-onboarding household creation (`createNewHousehold`).
 *
 * Preserves signed-in parent identity, bootstraps authoritative ledger mode when online
 * with a verified parent account and single hero (or explicitly resets to legacy mode
 * before pushing), updates `user_households/{uid}` via `persistentLinkService`, saves
 * state, starts cloud sync, and notifies subscribers.
 */
export async function provisionHousehold(store, {
  familyName = 'The Hero Family',
  parentUser = null,
  allowFallbackOwnerRecord = false,
  playFanfare = false,
  lastSyncLabel = 'Cloud Connected',
  onboardingStage = undefined
} = {}) {
  const randomCode = generateHouseholdCode(8);
  const user = parentUser || store.state.household?.parentUser || null;
  const resolvedOnboardingStage = onboardingStage !== undefined
    ? onboardingStage
    : store.state.household?.onboardingStage;
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  const ownerRecord = user
    ? {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || 'Parent Admin',
        role: 'owner',
        addedAt: new Date().toISOString()
      }
    : (allowFallbackOwnerRecord
        ? {
            uid: 'parent_' + Date.now(),
            email: '',
            displayName: 'Parent Admin',
            role: 'owner',
            addedAt: new Date().toISOString()
          }
        : null);

  const isVerifiedOwnerEmail = Boolean(ownerRecord?.email && user?.emailVerified === true);

  store.state.household = {
    syncCode: randomCode,
    name: (typeof familyName === 'string' ? familyName.trim() : '') || 'The Hero Family',
    linkedDevices: 1,
    lastSync: isOffline ? 'Local Only (Offline)' : lastSyncLabel,
    parents: ownerRecord ? [ownerRecord] : [],
    parentUids: ownerRecord?.uid ? [ownerRecord.uid] : [],
    parentEmails: isVerifiedOwnerEmail ? [ownerRecord.email] : [],
    parentUser: user || (allowFallbackOwnerRecord ? ownerRecord : null),
    ...(resolvedOnboardingStage !== undefined ? { onboardingStage: resolvedOnboardingStage } : {})
  };

  // Bootstrap new households directly in authoritative ledger mode when online, signed in
  // with a real parent account, and provisioning a single hero.
  // Multi-hero local households stay in legacy mode so firestoreSyncService._doPush writes
  // the full heroesMap, inventory, and heroHQ without calling openWallet without a parent session.
  // If offline or Cloud Functions / Auth cannot be reached, fall back to legacy mode
  // so household creation is never blocked.
  let activeCode = randomCode;
  let authoritativeCreated = false;
  let parentSessionExpiresAtMs = null;
  const hasRealParentAccount = Boolean(
    user && user.uid && user.isAnonymous !== true && !String(user.uid).startsWith('parent_')
  );
  const heroes = Array.isArray(store.state.heroes) ? store.state.heroes : [];
  const hasSingleHero = heroes.length === 1;

  if (!isOffline && hasRealParentAccount && hasSingleHero) {
    const primaryHero = heroes[0];
    let timeZone = 'America/New_York';
    try {
      timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone || timeZone;
    } catch (err) {
      ignoreExpectedError('Intl timezone lookup unavailable; using America/New_York default', err);
    }
    const deviceId = store.syncService?.getDeviceId
      ? store.syncService.getDeviceId()
      : (typeof localStorage !== 'undefined' ? localStorage.getItem('stitch_device_id') : null) || 'client';
    const deviceLabel = store.syncService?.getDeviceName
      ? store.syncService.getDeviceName()
      : 'Parent Device';
    const firstHeroPayload = {
      id: primaryHero.id,
      name: primaryHero.name,
      role: primaryHero.role || primaryHero.title || 'Brave Adventurer',
      avatar: primaryHero.avatar,
      points: Number(primaryHero.points) || 0,
      coins: Number(primaryHero.coins) || 0,
      level: Number(primaryHero.level) || 1
    };

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const createRes = await ledgerClient.run(
          'createHousehold',
          {
            name: store.state.household.name,
            timeZone,
            deviceId,
            deviceLabel,
            firstHero: firstHeroPayload
          },
          { code: activeCode, queueOnNetworkError: false, silent: true }
        );
        if (createRes && createRes.created) {
          authoritativeCreated = true;
          const parsedExpiry = Number(createRes.expiresAtMs);
          parentSessionExpiresAtMs = Number.isFinite(parsedExpiry) && parsedExpiry > 0 ? parsedExpiry : null;
          break;
        }
        break;
      } catch (err) {
        const errCode = String(err?.code || '').replace(/^functions\//, '');
        if (errCode === 'already-exists' && attempt < 2) {
          // Same strength as the first code: the household code is what devices join with.
          activeCode = generateHouseholdCode(8);
          continue;
        }
        console.warn('[store] createHousehold unavailable; falling back to legacy mode:', err?.code || err?.message || err);
        break;
      }
    }
  }

  store.state.household.syncCode = activeCode;
  if (authoritativeCreated) {
    ledgerClient.setActiveHouseholdCode(activeCode);
    walletService.setLedgerMode('authoritative');
    store._pendingHandoffParentSessionExpiresAtMs = store.state.pendingHouseholdHandoff === true
      ? parentSessionExpiresAtMs
      : null;
    if (parentSessionExpiresAtMs && store.isParentUnlocked?.()) {
      store.parentSessionExpiresAtMs = parentSessionExpiresAtMs;
      store.parentLockReason = null;
      store.touchParentActivity?.();
      store._startParentSessionWatch?.();
    }
  } else {
    store._pendingHandoffParentSessionExpiresAtMs = null;
    walletService.setLedgerMode('legacy');
  }

  // Establish persistent linking so user_households/{uid} points to the new household
  let persistentLinked = false;
  let persistentLinkError = null;
  if (!isOffline && store.persistentLinkService && user && user.uid && user.isAnonymous !== true) {
    try {
      const linkSession = await store.persistentLinkService.establishPersistentLink({
        userId: user.uid,
        email: user.email,
        displayName: user.displayName,
        householdCode: activeCode
      });
      persistentLinked = Boolean(linkSession);
    } catch (err) {
      console.warn('Could not establish persistent link:', err);
      persistentLinkError = err?.message || 'Could not link household to your account right now.';
    }
  }

  store.saveState();

  if (playFanfare) {
    Sound.fanfare();
  }

  if (store.syncService) {
    store.syncService.startSync(activeCode);
    if (typeof store.syncService.pushStateToCloud === 'function') {
      store.syncService.pushStateToCloud(true);
    }
  }

  store.notify();
  return {
    success: true,
    syncCode: activeCode,
    householdName: store.state.household.name,
    ledgerMode: authoritativeCreated ? 'authoritative' : 'legacy',
    parentSessionExpiresAtMs,
    offline: isOffline,
    persistentLinked,
    persistentLinkError
  };
}
