import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { db, isFirebaseAvailable, ensureAuthReady, auth } from "../config/firebase.js";
import { store } from "../state/store.js";
import { isQuotaExhaustedGlobal, markQuotaExhaustedGlobal, isQuotaError } from "./firestoreSyncService.js";
import { secureRandomHex } from "../utils/secureRandom.js";
import { reportError, ignoreExpectedError } from "./telemetryService.js";
import { usableHouseholdCode } from "../utils/householdHeuristics.js";
import { createVisibilityInterval } from "../utils/visibilityInterval.js";

const LINK_SESSION_STORAGE_KEY = 'stitch_persistent_link_session';
// 30 days sliding window duration (in milliseconds)
const SLIDING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
// Check and slide interval: 15 minutes
const SLIDE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
// Minimum interval between cloud sliding-window writes (30 minutes)
const SLIDE_THROTTLE_MS = 30 * 60 * 1000;
// Upper bound for a single Firestore link write so stalled WebChannels do not wedge retries
const DEFAULT_CLOUD_WRITE_TIMEOUT_MS = 8000;

export function isPermissionDeniedError(err) {
  if (!err) return false;
  const code = String(err.code || '').toLowerCase();
  const message = String(err.message || '').toLowerCase();
  return (
    code === 'permission-denied' ||
    code === 'firestore/permission-denied' ||
    message.includes('permission-denied') ||
    message.includes('permission_denied') ||
    message.includes('missing or insufficient permissions')
  );
}

// The ownerHash lets a reloaded page recognise the parent who created the stored link
// (localStorage keeps no uid or email) without writing that identity to disk. It is
// SHA-256(refreshToken:uid:email); the refreshToken is a random per-link value, so it acts
// as a per-device salt rather than a shared secret. It is NOT a security boundary (the token
// sits next to it in localStorage, and Firebase Auth + Firestore rules decide access); it
// only decides whether the existing link token is reused and a cloud write can be skipped.
// Without crypto.subtle (plain-HTTP origins) there is no hash and the link is simply re-made.
async function computeOwnerHash({ refreshToken, userId, email } = {}) {
  if (!refreshToken || !userId) return null;
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function' || typeof TextEncoder === 'undefined') {
    return null;
  }
  try {
    const normalizedEmail = (email || '').trim().toLowerCase();
    const payload = `${refreshToken}:${userId}:${normalizedEmail}`;
    const bytes = new TextEncoder().encode(payload);
    const digest = await subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return null;
  }
}

/**
 * PersistentLinkService implements Persistent Linking with a "sliding window" approach
 * referencing RFC 6749 Section 6.
 * 
 * Core Design Principle:
 * Extends the expiration of the existing Refresh Token / link credential instead of rotating it.
 * This prevents race conditions and unintended unlinking that can occur if a new Refresh Token
 * is issued but not successfully received or stored across concurrent devices or transient network drops.
 */
class PersistentLinkService {
  constructor() {
    this.session = this.loadLocalSession();
    // Bumped whenever the session is replaced or cleared, so a queued cloud write for an
    // older session (or one queued before sign-out) is dropped instead of landing last.
    this.sessionGeneration = 0;
    this.cloudSyncChain = Promise.resolve();
    this.heartbeatTimer = null;
    this._onlineListenerAttached = false;
    this.lastLinkError = null;
    this.cloudWriteTimeoutMs = DEFAULT_CLOUD_WRITE_TIMEOUT_MS;
    this._listeners = new Set();
    this.firestoreApi = {
      doc,
      getDoc,
      setDoc,
      updateDoc,
      ensureAuthReady
    };
    this.init();
  }

  subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    this._listeners.add(listener);
    return () => {
      this._listeners.delete(listener);
    };
  }

  _emitLinkStateChange(notifyStore = true) {
    const snapshot = this.getLinkSyncState();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch (err) {
        ignoreExpectedError('persistentLink_subscriber_callback_error', err);
      }
    }
    if (notifyStore && typeof store?.notify === 'function') {
      store.notify();
    }
  }

  /**
   * Returns current cloud-link synchronization state for UI badges and retry controls.
   */
  getLinkSyncState() {
    if (this.session && this.session.status === 'linked' && Date.now() < this.session.expiresAt) {
      const status = this.session.cloudSyncStatus || 'linked';
      return {
        status,
        error: this.session.cloudSyncError || null,
        householdCode: this.session.householdCode || null
      };
    }
    if (this.lastLinkError) {
      return {
        status: 'failed',
        error: this.lastLinkError.message || 'Cloud account linking could not complete.',
        householdCode: this.lastLinkError.householdCode || null
      };
    }
    return {
      status: 'idle',
      error: null,
      householdCode: null
    };
  }

  stopHeartbeat() {
    if (this.heartbeatTimer) {
      this.heartbeatTimer.stop();
      this.heartbeatTimer = null;
    }
  }

  init() {
    // 1. Check validity of current session upon startup
    this.validateAndSlide();

    // 2. Periodic sliding window check (heartbeat, paused while tab is hidden).
    // Resume catch-up is disabled because cloudBootstrap.js -> syncNow() already calls slideWindow().
    if (typeof window !== 'undefined') {
      this.stopHeartbeat();
      this.heartbeatTimer = createVisibilityInterval({
        callback: () => {
          this.validateAndSlide();
        },
        intervalMs: SLIDE_CHECK_INTERVAL_MS,
        catchUpOnResume: false
      });
      this.heartbeatTimer.start();

      // 3. Network reconnect listener: slide window when returning online
      if (!this._onlineListenerAttached && typeof window.addEventListener === 'function') {
        this._onlineListenerAttached = true;
        window.addEventListener('online', () => {
          console.log("🌐 Network reconnected: sliding persistent link window forward");
          this.validateAndSlide();
        });
      }
    }
  }

  /**
   * Load stored session from localStorage
   */
  loadLocalSession() {
    try {
      const raw = localStorage.getItem(LINK_SESSION_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        // A link to no usable household (e.g. the retired shared code) is dropped, so it is
        // never slid forward or written back to the cloud. Only link metadata is removed.
        if (!parsed || !usableHouseholdCode(parsed.householdCode)) {
          localStorage.removeItem(LINK_SESSION_STORAGE_KEY);
          return null;
        }
        return parsed;
      }
    } catch (e) {
      console.warn("Error reading persistent link session:", e);
    }
    return null;
  }

  /**
   * Save session to localStorage.
   * Only non-sensitive sliding-window metadata is persisted in localStorage;
   * user identity fields (userId, email, displayName) remain in memory and Firebase Auth.
   */
  saveLocalSession(session) {
    if (session !== this.session) this.sessionGeneration += 1;
    this.session = session;
    try {
      if (session) {
        const persistedMetadata = {
          householdCode: session.householdCode,
          refreshToken: session.refreshToken,
          ...(session.ownerHash ? { ownerHash: session.ownerHash } : {}),
          issuedAt: session.issuedAt,
          lastSlidAt: session.lastSlidAt,
          expiresAt: session.expiresAt,
          status: session.status,
          ...(session.cloudSyncStatus ? { cloudSyncStatus: session.cloudSyncStatus } : {}),
          rfc6749Strategy: session.rfc6749Strategy
        };
        localStorage.setItem(LINK_SESSION_STORAGE_KEY, JSON.stringify(persistedMetadata));
      } else {
        localStorage.removeItem(LINK_SESSION_STORAGE_KEY);
      }
    } catch (e) {
      console.warn("Error saving persistent link session:", e);
    }
  }

  /**
   * Get the active persistent link session
   */
  getSession() {
    return this.session;
  }

  /**
   * Check if persistent link is currently active
   */
  isLinked() {
    if (!this.session) return false;
    return (
      this.session.status === 'linked' &&
      this.session.cloudSyncStatus !== 'failed' &&
      Date.now() < this.session.expiresAt
    );
  }

  /**
   * Check whether the local session already matches the user and household
   * within the active sliding-window throttle interval.
   */
  async isSessionCurrent({ userId, email, householdCode, token } = {}, now = Date.now()) {
    const existing = this.session;
    if (!existing || existing.status !== 'linked' || now >= existing.expiresAt) {
      return false;
    }
    // Pending or failed cloud links must not be skipped by the 30-minute slide throttle.
    if (existing.cloudSyncStatus === 'pending' || existing.cloudSyncStatus === 'failed') {
      return false;
    }
    const normalizedCode = usableHouseholdCode(householdCode || store.getState().household.syncCode);
    if (!normalizedCode) return false;
    const normalizedEmail = (email || '').trim().toLowerCase();
    const existingCode = (existing.householdCode || '').trim().toUpperCase();
    const lastSlidAt = Number(existing.lastSlidAt) || 0;
    const sinceLastSlide = now - lastSlidAt;
    if (
      !existing.refreshToken ||
      (token && existing.refreshToken !== token) ||
      existingCode !== normalizedCode ||
      // A lastSlidAt in the future (device clock was ahead) must not keep the throttle on.
      sinceLastSlide < 0 ||
      sinceLastSlide >= SLIDE_THROTTLE_MS
    ) {
      return false;
    }

    if (existing.userId) {
      const existingEmail = (existing.email || '').trim().toLowerCase();
      return existing.userId === (userId || '') && existingEmail === normalizedEmail;
    }

    if (!existing.ownerHash || !userId) {
      return false;
    }

    const candidateHash = await computeOwnerHash({
      refreshToken: existing.refreshToken,
      userId,
      email: normalizedEmail
    });
    if (!candidateHash || candidateHash !== existing.ownerHash) {
      return false;
    }

    // Restore identity in memory only; never persisted to localStorage
    existing.userId = userId;
    existing.email = email || '';
    return true;
  }

  /**
   * Establish or extend a persistent link session for an authenticated user.
   * Uses the sliding window approach (RFC 6749 Section 6):
   * PRESERVES the existing refreshToken / credential ID without rotating it!
   */
  async establishPersistentLink({ userId, email, displayName, householdCode, token, background = false }) {
    const now = Date.now();
    const existing = this.session;

    // Only the device's own household is ever linked: no code (or the retired shared
    // code) means there is nothing to link yet, and nothing is written.
    const resolvedHouseholdCode = usableHouseholdCode(householdCode || store.getState().household.syncCode);
    if (!resolvedHouseholdCode) {
      console.warn("Persistent link skipped: this device has no household code yet.");
      return null;
    }

    if (await this.isSessionCurrent({ userId, email, householdCode: resolvedHouseholdCode, token }, now)) {
      return existing;
    }

    // Use existing refreshToken if the current account owns it to prevent rotation race conditions.
    // After a reload, ownership is verified via the salted SHA-256 ownerHash without storing clear-text identity.
    let isSameLinkOwner = false;
    if (existing && existing.refreshToken && userId) {
      if (existing.userId) {
        isSameLinkOwner = existing.userId === userId;
      } else if (existing.ownerHash) {
        const candidateHash = await computeOwnerHash({
          refreshToken: existing.refreshToken,
          userId,
          email
        });
        isSameLinkOwner = Boolean(candidateHash && candidateHash === existing.ownerHash);
      }
    }
    const stableToken = isSameLinkOwner
      ? existing.refreshToken
      : (token || `link_tok_${secureRandomHex(16)}_${now.toString(36)}`);
    const ownerHash = await computeOwnerHash({
      refreshToken: stableToken,
      userId,
      email
    });

    const newSession = {
      userId,
      email: email || '',
      displayName: displayName || 'Parent Admin',
      householdCode: resolvedHouseholdCode,
      refreshToken: stableToken, // Stable identifier preserved across refreshes
      ...(ownerHash ? { ownerHash } : {}),
      issuedAt: (isSameLinkOwner && existing && existing.issuedAt) ? existing.issuedAt : now,
      lastSlidAt: now,
      expiresAt: now + SLIDING_WINDOW_MS, // Sliding window extended forward
      status: 'linked',
      cloudSyncStatus: 'pending',
      cloudSyncError: null,
      rfc6749Strategy: 'sliding_window_no_rotation'
    };

    this.lastLinkError = null;
    this.saveLocalSession(newSession);

    if (background) {
      this._emitLinkStateChange(true);
      this._runBackgroundCloudSync(newSession);
      return newSession;
    }

    // Sync to Firestore user_households registry
    try {
      const synced = await this.syncPersistentLinkToCloud(newSession);
      if (synced !== false && this.session === newSession) {
        this.session.cloudSyncStatus = 'linked';
        this.session.cloudSyncError = null;
        this.lastLinkError = null;
        this.saveLocalSession(this.session);
        this._emitLinkStateChange(true);
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        // Do not leave a rejected link reported as active locally
        this._handlePermissionDenied(newSession, err);
        throw err;
      }
      if (this.session === newSession) {
        this.session.cloudSyncStatus = 'failed';
        this.session.cloudSyncError = err?.message || 'Could not link household to your account right now.';
        this.saveLocalSession(this.session);
        this._emitLinkStateChange(true);
      }
      throw err;
    }

    console.log('🔗 Persistent Linking Active (Sliding Window)');
    return newSession;
  }

  _handlePermissionDenied(session, err) {
    const alreadyCleared = !this.session || (session && this.session.userId && this.session.userId !== session.userId);
    const alreadyHandled = Boolean(err && err._persistentLinkHandled);
    if (err && typeof err === 'object') {
      err._persistentLinkHandled = true;
    }
    this.lastLinkError = {
      code: 'permission-denied',
      message: 'Cloud account linking was rejected. Please sign in again or retry in Household Cloud Sync.',
      householdCode: session?.householdCode || null,
      timestamp: Date.now()
    };
    if (!alreadyCleared) {
      this.clearSession();
    }
    if (!alreadyHandled && typeof store?.showNotice === 'function') {
      store.showNotice({
        title: 'Cloud Account Linking Needed',
        message: this.lastLinkError.message,
        tone: 'warning',
        icon: 'warning'
      });
    }
    if (!alreadyHandled) {
      this._emitLinkStateChange(true);
    }
  }

  _runBackgroundCloudSync(session) {
    return this.syncPersistentLinkToCloud(session)
      .then((synced) => {
        if (synced !== false && this.session === session) {
          this.session.cloudSyncStatus = 'linked';
          this.session.cloudSyncError = null;
          this.lastLinkError = null;
          this.saveLocalSession(this.session);
          this._emitLinkStateChange(true);
          console.log('🔗 Persistent Linking Active (Background Sync Complete)');
        }
        return synced !== false;
      })
      .catch((err) => {
        if (isPermissionDeniedError(err)) {
          this._handlePermissionDenied(session, err);
          return false;
        }
        if (this.session === session) {
          this.session.cloudSyncStatus = 'failed';
          this.session.cloudSyncError = err?.message || 'Could not link household to your account right now.';
          this.saveLocalSession(this.session);
          this._emitLinkStateChange(true);
        }
        reportError(err, { service: 'persistentLinkService', op: 'backgroundCloudSync', severity: 'warning' });
        return false;
      });
  }

  /**
   * Retry a pending or failed cloud link write immediately without waiting for
   * the 30-minute sliding-window throttle and without rotating refreshToken.
   */
  async retryPendingCloudLink({ force = false } = {}) {
    if (isQuotaExhaustedGlobal()) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

    const now = Date.now();
    if (!this.session || this.session.status !== 'linked' || now >= this.session.expiresAt) {
      if (!force) return false;
      const state = store?.getState?.();
      const parentUser = state?.household?.parentUser;
      const householdCode = usableHouseholdCode(state?.household?.syncCode);
      if (!parentUser || !parentUser.uid || parentUser.isAnonymous === true || !householdCode) {
        return false;
      }
      const nextSession = await this.establishPersistentLink({
        userId: parentUser.uid,
        email: parentUser.email,
        displayName: parentUser.displayName,
        householdCode,
        background: true
      });
      return Boolean(nextSession);
    }

    const needsRetry =
      force ||
      this.session.cloudSyncStatus === 'pending' ||
      this.session.cloudSyncStatus === 'failed';
    if (!needsRetry) return false;

    // Preserve the existing refreshToken; only mark sync pending and retry cloud write.
    this.session.cloudSyncStatus = 'pending';
    this.session.cloudSyncError = null;
    this.lastLinkError = null;
    this.saveLocalSession(this.session);
    this._emitLinkStateChange(true);

    return this._runBackgroundCloudSync(this.session);
  }

  /**
   * Slide the window forward on the EXISTING token (RFC 6749 Section 6)
   * Does NOT issue or rotate a new refresh token.
   */
  async slideWindow() {
    if (!this.session || this.session.status !== 'linked') return;
    if (isQuotaExhaustedGlobal()) return;

    const now = Date.now();
    // Only slide if at least 30 minutes have elapsed since last slide to preserve write quota
    // (a lastSlidAt in the future, from a clock that was ahead, does not count as recent).
    const sinceLastSlide = now - (Number(this.session.lastSlidAt) || 0);
    if (sinceLastSlide >= 0 && sinceLastSlide < SLIDE_THROTTLE_MS) {
      return;
    }

    // Extend the expiration of the EXISTING token
    this.session.lastSlidAt = now;
    this.session.expiresAt = now + SLIDING_WINDOW_MS;
    this.saveLocalSession(this.session);

    // Update cloud record
    await this.syncPersistentLinkToCloud(this.session).catch((err) => reportError(err, { service: 'persistentLinkService', op: 'syncPersistentLinkToCloud', severity: 'warning' }));
    if (this.session) {
      console.log(`⏳ Persistent link sliding window extended (expires ${new Date(this.session.expiresAt).toLocaleDateString()})`);
    }
  }

  /**
   * Validate current session and slide forward if valid.
   * Resilient to transient network failures: keeps link active if within window!
   */
  async validateAndSlide() {
    if (!this.session) return false;

    const now = Date.now();
    if (now > this.session.expiresAt) {
      console.warn("Persistent link window has expired.");
      this.session.status = 'expired';
      this.saveLocalSession(this.session);
      return false;
    }

    // Retry pending cloud link writes immediately on online/heartbeat without waiting
    // for the 30-minute sliding-window throttle.
    if (this.session.cloudSyncStatus === 'pending') {
      await this.retryPendingCloudLink();
      return true;
    }

    // Still within valid window: extend expiration forward
    await this.slideWindow();
    return true;
  }

  /**
   * Bind user account to household in Firestore
   */
  syncPersistentLinkToCloud(session) {
    // Writes run one after another, newest last. A write queued for a session that has since
    // been replaced (another household, another account) or cleared (sign-out) is skipped, so
    // an older link can never land after a newer one.
    const generation = this.sessionGeneration;
    const run = () => {
      if (generation !== this.sessionGeneration) return undefined;
      return this.writePersistentLinkToCloud(session);
    };
    const result = this.cloudSyncChain.then(run, run);
    this.cloudSyncChain = result.catch((err) => ignoreExpectedError('persistentLink_cloud_sync_chain_reset', err));
    return result;
  }

  async writePersistentLinkToCloud(session) {
    if (!isFirebaseAvailable || !db || !session || isQuotaExhaustedGlobal()) return false;
    if (!usableHouseholdCode(session.householdCode)) return false;
    // A parent's link reloaded from localStorage has no uid until handleAuthUser checks the
    // ownerHash. Until then do not write it under whoever happens to be signed in: that could
    // put an old household back into user_households after the parent moved household.
    if (session.ownerHash && !session.userId) return false;

    let timer = null;
    try {
      const writeOperation = async () => {
        await this.firestoreApi.ensureAuthReady();
        const activeUserId = session.userId || auth?.currentUser?.uid;
        if (!activeUserId) return false;
        const activeEmail = session.email || auth?.currentUser?.email || '';
        const activeDisplayName = session.displayName || auth?.currentUser?.displayName || 'Parent Admin';

        const payload = {
          userId: activeUserId,
          email: activeEmail,
          displayName: activeDisplayName,
          householdCode: session.householdCode,
          updatedAt: new Date().toISOString(),
          persistentLink: {
            refreshToken: session.refreshToken,
            issuedAt: new Date(session.issuedAt).toISOString(),
            lastSlidAt: new Date(session.lastSlidAt).toISOString(),
            expiresAt: new Date(session.expiresAt).toISOString(),
            strategy: 'rfc6749_sliding_window'
          }
        };

        // 1. Save under primary user key & 2. Record linked account in the household document in parallel.
        // Email index docs (user_households/email_*) are written only by the ledger Function
        // when a parent invites someone; Firestore rules refuse them from the app.
        const userHouseholdRef = this.firestoreApi.doc(db, "user_households", activeUserId);
        const householdRef = this.firestoreApi.doc(db, "households", session.householdCode);
        const linkedAccountEntry = {
          email: activeEmail,
          displayName: activeDisplayName,
          lastActive: new Date().toISOString()
        };

        await Promise.all([
          this.firestoreApi.setDoc(userHouseholdRef, payload, { merge: true }),
          this.firestoreApi.updateDoc(householdRef, {
            [`linkedAccounts.${activeUserId}`]: linkedAccountEntry
          }).catch(async (updateErr) => {
            if (isQuotaError(updateErr)) {
              markQuotaExhaustedGlobal();
              return;
            }
            if (isPermissionDeniedError(updateErr)) {
              throw updateErr;
            }
            await this.firestoreApi.setDoc(householdRef, {
              linkedAccounts: {
                [activeUserId]: linkedAccountEntry
              }
            }, { merge: true });
          })
        ]);
        return true;
      };

      const timeoutMs = Number(this.cloudWriteTimeoutMs);
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        const timeoutPromise = new Promise((_, reject) => {
          timer = setTimeout(() => {
            const timeoutErr = new Error(`Persistent link cloud write timed out after ${timeoutMs}ms`);
            timeoutErr.code = 'deadline-exceeded';
            reject(timeoutErr);
          }, timeoutMs);
        });
        return await Promise.race([writeOperation(), timeoutPromise]);
      }

      return await writeOperation();
    } catch (e) {
      if (isQuotaError(e)) {
        markQuotaExhaustedGlobal();
        return false;
      }
      if (isPermissionDeniedError(e)) {
        this._handlePermissionDenied(session, e);
        console.error("Persistent link cloud sync rejected (permission-denied):", e.message);
        throw e;
      }
      console.warn("Persistent link cloud ping note (transient offline):", e.message);
      return false;
    } finally {
      if (timer !== null) clearTimeout(timer);
    }
  }

  /**
   * Look up if a user or email already has a linked household in Firestore.
   * Enables Device 2 to automatically sync with Device 1!
   */
  async lookupHouseholdForUser(userIdOrEmail) {
    if (!isFirebaseAvailable || !db || !userIdOrEmail || isQuotaExhaustedGlobal()) return null;

    const rawInput = String(userIdOrEmail).trim();
    if (!rawInput) return null;

    const isEmail = rawInput.includes('@');
    const lookupKey = isEmail
      ? 'email_' + rawInput.toLowerCase().replace(/[^a-z0-9]/g, '_')
      : rawInput;

    try {
      await this.firestoreApi.ensureAuthReady();
      const lookupRef = this.firestoreApi.doc(db, "user_households", lookupKey);
      const snap = await this.firestoreApi.getDoc(lookupRef);

      if (snap.exists()) {
        const data = snap.data();
        if (data.householdCode) {
          console.log(`🔍 Found an existing linked household (${isEmail ? 'email' : 'account'} match)`);
          return {
            householdCode: data.householdCode,
            data: data
          };
        }
      }
    } catch (e) {
      if (isQuotaError(e)) {
        markQuotaExhaustedGlobal();
      } else {
        const code = String(e?.code || '').toLowerCase();
        const msg = String(e?.message || '').toLowerCase();
        if (code === 'permission-denied' || msg.includes('permission-denied') || msg.includes('insufficient permissions')) {
          return null;
        }
        console.warn("Could not lookup user household:", e.message);
      }
    }
    return null;
  }

  /**
   * Clear session on explicit sign out
   */
  clearSession() {
    this.saveLocalSession(null);
  }
}

export const persistentLink = new PersistentLinkService();
