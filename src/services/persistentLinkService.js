import { doc, getDoc, setDoc, updateDoc } from "firebase/firestore";
import { db, isFirebaseAvailable, ensureAuthReady, auth } from "../config/firebase.js";
import { store } from "../state/store.js";
import { isQuotaExhaustedGlobal, markQuotaExhaustedGlobal, isQuotaError } from "./firestoreSyncService.js";
import { secureRandomHex } from "../utils/secureRandom.js";
import { reportError } from "./telemetryService.js";

const LINK_SESSION_STORAGE_KEY = 'stitch_persistent_link_session';
// 30 days sliding window duration (in milliseconds)
const SLIDING_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
// Check and slide interval: 15 minutes
const SLIDE_CHECK_INTERVAL_MS = 15 * 60 * 1000;
// Minimum interval between cloud sliding-window writes (30 minutes)
const SLIDE_THROTTLE_MS = 30 * 60 * 1000;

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
    this.heartbeatTimer = null;
    this.init();
  }

  init() {
    // 1. Check validity of current session upon startup
    this.validateAndSlide();

    // 2. Periodic sliding window check (heartbeat)
    if (typeof window !== 'undefined') {
      this.heartbeatTimer = setInterval(() => {
        this.validateAndSlide();
      }, SLIDE_CHECK_INTERVAL_MS);

      // 3. Network reconnect listener: slide window when returning online
      window.addEventListener('online', () => {
        console.log("🌐 Network reconnected: sliding persistent link window forward");
        this.validateAndSlide();
      });
    }
  }

  /**
   * Load stored session from localStorage
   */
  loadLocalSession() {
    try {
      const raw = localStorage.getItem(LINK_SESSION_STORAGE_KEY);
      if (raw) {
        return JSON.parse(raw);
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
    this.session = session;
    try {
      if (session) {
        const persistedMetadata = {
          householdCode: session.householdCode,
          refreshToken: session.refreshToken,
          issuedAt: session.issuedAt,
          lastSlidAt: session.lastSlidAt,
          expiresAt: session.expiresAt,
          status: session.status,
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
    return this.session.status === 'linked' && Date.now() < this.session.expiresAt;
  }

  /**
   * Check whether the local session already matches the user and household
   * within the active sliding-window throttle interval.
   */
  isSessionCurrent({ userId, email, householdCode, token } = {}, now = Date.now()) {
    const existing = this.session;
    if (!existing || existing.status !== 'linked' || now >= existing.expiresAt) {
      return false;
    }
    const normalizedCode = (householdCode || store.getState().household.syncCode || 'HERO-8842').trim().toUpperCase();
    const normalizedEmail = (email || '').trim().toLowerCase();
    const existingCode = (existing.householdCode || '').trim().toUpperCase();
    const existingEmail = (existing.email || '').trim().toLowerCase();
    const lastSlidAt = Number(existing.lastSlidAt) || 0;
    return Boolean(
      existing.refreshToken &&
      (!token || existing.refreshToken === token) &&
      (existing.userId || '') === (userId || '') &&
      existingEmail === normalizedEmail &&
      existingCode === normalizedCode &&
      (now - lastSlidAt) < SLIDE_THROTTLE_MS
    );
  }

  /**
   * Establish or extend a persistent link session for an authenticated user.
   * Uses the sliding window approach (RFC 6749 Section 6):
   * PRESERVES the existing refreshToken / credential ID without rotating it!
   */
  async establishPersistentLink({ userId, email, displayName, householdCode, token }) {
    const now = Date.now();
    const existing = this.session;

    const resolvedHouseholdCode = (householdCode || store.getState().household.syncCode || 'HERO-8842').trim().toUpperCase();

    if (this.isSessionCurrent({ userId, email, householdCode: resolvedHouseholdCode, token }, now)) {
      return existing;
    }

    // Use existing refreshToken if available to prevent rotation race conditions
    // Only an in-memory session knows its owner (identity is never written to localStorage), so after
    // a reload no account, including another parent on the same household, inherits the old token.
    const isSameLinkOwner = Boolean(
      existing && existing.refreshToken && existing.userId && userId && existing.userId === userId
    );
    const stableToken = isSameLinkOwner
      ? existing.refreshToken
      : (token || `link_tok_${secureRandomHex(16)}_${now.toString(36)}`);

    const newSession = {
      userId,
      email: email || '',
      displayName: displayName || 'Parent Admin',
      householdCode: resolvedHouseholdCode,
      refreshToken: stableToken, // Stable identifier preserved across refreshes
      issuedAt: (existing && existing.issuedAt) ? existing.issuedAt : now,
      lastSlidAt: now,
      expiresAt: now + SLIDING_WINDOW_MS, // Sliding window extended forward
      status: 'linked',
      rfc6749Strategy: 'sliding_window_no_rotation'
    };

    this.saveLocalSession(newSession);

    // Sync to Firestore user_households registry
    try {
      await this.syncPersistentLinkToCloud(newSession);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        // Do not leave a rejected link reported as active locally
        this.clearSession();
        throw err;
      }
      throw err;
    }

    console.log(`🔗 Persistent Linking Active (Sliding Window): User ${email || userId} bound to Household ${newSession.householdCode}`);
    return newSession;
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
    if (now - this.session.lastSlidAt < SLIDE_THROTTLE_MS) {
      return;
    }

    // Extend the expiration of the EXISTING token
    this.session.lastSlidAt = now;
    this.session.expiresAt = now + SLIDING_WINDOW_MS;
    this.saveLocalSession(this.session);

    // Update cloud record
    await this.syncPersistentLinkToCloud(this.session).catch((err) => reportError(err, { service: 'persistentLinkService', op: 'syncPersistentLinkToCloud', severity: 'warning' }));
    console.log(`⏳ Persistent link sliding window extended for ${this.session.householdCode} (Expires: ${new Date(this.session.expiresAt).toLocaleDateString()})`);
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

    // Still within valid window: extend expiration forward
    await this.slideWindow();
    return true;
  }

  /**
   * Bind user account to household in Firestore
   */
  async syncPersistentLinkToCloud(session) {
    if (!isFirebaseAvailable || !db || !session || isQuotaExhaustedGlobal()) return;

    try {
      await ensureAuthReady();
      const activeUserId = session.userId || auth?.currentUser?.uid;
      if (!activeUserId) return;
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

      // 1. Save under primary user key
      const userHouseholdRef = doc(db, "user_households", activeUserId);
      await setDoc(userHouseholdRef, payload, { merge: true });

      // 2. Also index by email only when the authenticated Firebase user has a verified matching email
      // (firestore.rules requires request.auth.token.email_verified == true for non-UID linkIds)
      const currentAuthUser = auth?.currentUser;
      const canWriteEmailIndex = Boolean(
        activeEmail &&
        currentAuthUser?.emailVerified === true &&
        currentAuthUser?.email &&
        currentAuthUser.email.trim().toLowerCase() === activeEmail.trim().toLowerCase()
      );
      if (canWriteEmailIndex) {
        const emailKey = 'email_' + activeEmail.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
        const emailRef = doc(db, "user_households", emailKey);
        await setDoc(emailRef, payload, { merge: true });
      }

      // 3. Record linked account in the household document
      const householdRef = doc(db, "households", session.householdCode);
      await updateDoc(householdRef, {
        [`linkedAccounts.${activeUserId}`]: {
          email: activeEmail,
          displayName: activeDisplayName,
          lastActive: new Date().toISOString()
        }
      }).catch(async (updateErr) => {
        if (isQuotaError(updateErr)) {
          markQuotaExhaustedGlobal();
          return;
        }
        if (isPermissionDeniedError(updateErr)) {
          throw updateErr;
        }
        await setDoc(householdRef, {
          linkedAccounts: {
            [activeUserId]: {
              email: activeEmail,
              displayName: activeDisplayName,
              lastActive: new Date().toISOString()
            }
          }
        }, { merge: true });
      });

    } catch (e) {
      if (isQuotaError(e)) {
        markQuotaExhaustedGlobal();
        return;
      }
      if (isPermissionDeniedError(e)) {
        if (this.session && (!session || this.session.userId === session.userId)) {
          this.clearSession();
        }
        console.error("Persistent link cloud sync rejected (permission-denied):", e.message);
        throw e;
      }
      console.warn("Persistent link cloud ping note (transient offline):", e.message);
    }
  }

  /**
   * Look up if a user or email already has a linked household in Firestore.
   * Enables Device 2 to automatically sync with Device 1!
   */
  async lookupHouseholdForUser(userIdOrEmail) {
    if (!isFirebaseAvailable || !db || !userIdOrEmail || isQuotaExhaustedGlobal()) return null;

    try {
      await ensureAuthReady();
      // 1. Direct lookup by ID
      const userHouseholdRef = doc(db, "user_households", userIdOrEmail);
      let snap = await getDoc(userHouseholdRef);

      // 2. If not found and it might be an email, check email key
      if (!snap.exists() && userIdOrEmail.includes('@')) {
        const emailKey = 'email_' + userIdOrEmail.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
        const emailRef = doc(db, "user_households", emailKey);
        snap = await getDoc(emailRef);
      }

      if (snap.exists()) {
        const data = snap.data();
        if (data.householdCode) {
          console.log(`🔍 Found existing linked household ${data.householdCode} for ${userIdOrEmail}`);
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
        console.warn("Could not lookup user household:", e.message);
      }
    }
    return null;
  }

  /**
   * Clear session on explicit sign out
   */
  clearSession() {
    this.session = null;
    this.saveLocalSession(null);
  }
}

export const persistentLink = new PersistentLinkService();
