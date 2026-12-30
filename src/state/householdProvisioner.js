import { Sound } from '../audio/sfx.js';
import { walletService } from '../services/walletService.js';
import { ledgerClient } from '../services/ledgerClient.js';
import { generateHouseholdCode } from '../utils/householdHeuristics.js';
import { ignoreExpectedError } from '../services/telemetryService.js';
import { starterListIds } from './starterLists.js';

// Upper bound on the wait for createHousehold. It has to cover a Cloud Functions cold start:
// giving up while the server still commits leaves this device in legacy mode on an
// authoritative household. Tests lower it.
export const householdProvisionerConfig = { authoritativeTimeoutMs: 10000 };

/**
 * Shared async household provisioning helper used by both onboarding (`initNewHousehold`)
 * and post-onboarding household creation (`createNewHousehold`).
 *
 * Writes local household state to this device first, before any cloud call runs, bounds optional authoritative ledger creation with a short
 * timeout, preserves signed-in parent identity, starts cloud sync, and runs persistent
 * account linking in the background.
 */
export async function provisionHousehold(store, {
  familyName = 'The Hero Family',
  parentUser = null,
  allowFallbackOwnerRecord = false,
  playFanfare = false,
  lastSyncLabel = 'Cloud Connected',
  onboardingStage = undefined,
  authoritativeTimeoutMs = householdProvisionerConfig.authoritativeTimeoutMs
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

  // Start in legacy mode and persist primary household state locally FIRST so a reload
  // or stalled network never loses family/hero setup or writes a link session ahead of state.
  // Local write only: a cloud push here would create households/{code} before createHousehold
  // does, which then fails as already-exists and leaves that first household orphaned.
  walletService.setLedgerMode('legacy');
  store._localSavePending = true;
  store.flushPendingLocalSave();

  // Bootstrap new households directly in authoritative ledger mode when online, signed in
  // with a real parent account, and provisioning a single hero.
  // Multi-hero local households stay in legacy mode so firestoreSyncService._doPush writes
  // the full heroesMap, inventory, and heroHQ without calling openWallet without a parent session.
  // Bounded by a short timeout so stalled Cloud Functions never block local activation.
  let activeCode = randomCode;
  let authoritativeCreated = false;
  let parentSessionExpiresAtMs = null;
  const hasRealParentAccount = Boolean(
    user && user.uid && user.isAnonymous !== true && !String(user.uid).startsWith('parent_')
  );
  const heroes = Array.isArray(store.state.heroes) ? store.state.heroes : [];
  const hasSingleHero = heroes.length === 1;
  const boundedTimeoutMs = Number.isFinite(Number(authoritativeTimeoutMs)) && Number(authoritativeTimeoutMs) > 0
    ? Number(authoritativeTimeoutMs)
    : householdProvisionerConfig.authoritativeTimeoutMs;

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
            firstHero: firstHeroPayload,
            starterLists: starterListIds(store.state)
          },
          {
            code: activeCode,
            queueOnNetworkError: false,
            silent: true,
            timeoutMs: boundedTimeoutMs
          }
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

  // Persist final local household state and notify subscribers BEFORE any unbounded cloud call.
  store.saveState();

  if (playFanfare) {
    Sound.fanfare();
  }

  const startCloudSync = () => {
    if (!store.syncService) return;
    store.syncService.startSync(activeCode);
    if (typeof store.syncService.pushStateToCloud === 'function') {
      store.syncService.pushStateToCloud(true);
    }
  };
  if (store.syncService) {
    startCloudSync();
  } else {
    // Cloud services are loaded on demand; fetch them in the background, then sync.
    const pendingBootstrap = store.ensureCloudServicesBootstrapped?.();
    if (pendingBootstrap) {
      Promise.resolve(pendingBootstrap)
        .then(() => {
          if (store.state.household?.syncCode === activeCode) startCloudSync();
        })
        .catch((err) => ignoreExpectedError('Cloud services unavailable; household stays local', err));
    }
  }

  store.notify();

  // Establish persistent linking in non-blocking background mode AFTER primary state is saved.
  let persistentLinked = false;
  let persistentLinkStatus = isOffline ? 'pending' : 'idle';
  let persistentLinkError = null;
  if (!isOffline && store.persistentLinkService && user && user.uid && user.isAnonymous !== true) {
    try {
      const linkSession = await store.persistentLinkService.establishPersistentLink({
        userId: user.uid,
        email: user.email,
        displayName: user.displayName,
        householdCode: activeCode,
        background: true
      });
      if (linkSession) {
        persistentLinkStatus = linkSession.cloudSyncStatus || 'linked';
        persistentLinked = persistentLinkStatus !== 'failed';
      } else {
        persistentLinked = false;
        persistentLinkStatus = 'idle';
      }
    } catch (err) {
      console.warn('Could not establish persistent link:', err);
      persistentLinked = false;
      persistentLinkStatus = 'failed';
      persistentLinkError = err?.message || 'Could not link household to your account right now.';
    }
  }

  return {
    success: true,
    syncCode: activeCode,
    householdName: store.state.household.name,
    ledgerMode: authoritativeCreated ? 'authoritative' : 'legacy',
    parentSessionExpiresAtMs,
    offline: isOffline,
    persistentLinked,
    persistentLinkStatus,
    persistentLinkError
  };
}
