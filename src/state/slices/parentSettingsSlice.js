import { Sound } from '../../audio/sfx.js';
import { walletService, isLegacyLedger } from '../../services/walletService.js';
import { ledgerClient } from '../../services/ledgerClient.js';
import {
  sanitizeInterests,
  sanitizeReadingLevel,
  sanitizeFocusHabits,
  resolveEffectiveFocusHabits
} from '../../../shared/heroPersonalization.js';
import { resolveSettingValue, validateSettingsPatch } from '../../data/parentSettingsSchema.js';
import {
  PARENT_PIN_PATTERN,
  PARENT_IDLE_LOCK_MS,
  PARENT_SESSION_EXPIRY_MARGIN_MS,
  DEFAULT_SCREEN_TIME_LOCK_MESSAGE,
  SCREEN_TIME_RATES,
  SCREEN_TIME_MAX_CAP
} from './shared.js';

export const parentSettingsSlice = {
  // SCREEN TIME & PRIVILEGES BANK METHODS
  // Ledger mode: banked minutes change on more than one device at once (a parent's
  // +15 on one, a kid's play time on another). Each change goes to the kid's profile
  // as an increment, so neither overwrites the other. The profile sync skips this
  // field (PROFILE_INCREMENT_KEYS in ledgerShadow.js). Legacy mode syncs it as before.
  addScreenTimeMinutesOnServer(heroId, delta) {
    const d = Math.trunc(Number(delta) || 0);
    if (!heroId || d === 0 || isLegacyLedger()) return null;
    try {
      const p = ledgerClient.updateHeroProfileFields(this.state.household?.syncCode, heroId, {}, { screenTimeMinutes: d });
      return Promise.resolve(p).catch((err) => {
        console.warn('[store] screen time change not saved:', heroId, err?.code || err?.message);
        return false;
      });
    } catch (err) {
      console.warn('[store] screen time change not saved:', heroId, err?.message);
      return null;
    }
  },

  grantScreenTimeBonus(heroId, minutes = 15) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    const before = Number(hero.screenTimeMinutes) || 0;
    hero.screenTimeMinutes = before + minutes;
    if (this.state.selectedHero?.id === hero.id) {
      this.state.selectedHero.screenTimeMinutes = hero.screenTimeMinutes;
    }
    this.addScreenTimeMinutesOnServer(hero.id, hero.screenTimeMinutes - before);
    this.logAction(`Parent granted +${minutes}m screen time bonus for ${hero.name}`, `New balance: ${hero.screenTimeMinutes} minutes`);
    Sound.coin();
    this.saveState();
  },

  deductScreenTime(heroId, minutes = 15) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    const before = Number(hero.screenTimeMinutes) || 0;
    hero.screenTimeMinutes = Math.max(0, before - minutes);
    if (this.state.selectedHero?.id === hero.id) {
      this.state.selectedHero.screenTimeMinutes = hero.screenTimeMinutes;
    }
    this.addScreenTimeMinutesOnServer(hero.id, hero.screenTimeMinutes - before);
    this.logAction(`Parent deducted ${minutes}m screen time for ${hero.name}`, `New balance: ${hero.screenTimeMinutes} minutes`);
    Sound.click();
    this.saveState();
  },

  toggleScreenTimePause(heroId) {
    const hero = this.state.heroes.find(h => h.id === heroId) || this.state.selectedHero;
    if (!hero) return;
    hero.isScreenTimePaused = !hero.isScreenTimePaused;
    if (this.state.selectedHero.id === hero.id) {
      this.state.selectedHero.isScreenTimePaused = hero.isScreenTimePaused;
    }
    const status = hero.isScreenTimePaused ? 'PAUSED / LOCKED' : 'RESUMED';
    this.logAction(`Parent ${status} screen time for ${hero.name}`, `Active lock status: ${hero.isScreenTimePaused}`);
    Sound.click();
    this.saveState();
  },

  // Clean a Screen Time policy from the Parent Panel form. Anything invalid
  // falls back to the safe default, so stored rules are always usable.
  normalizeScreenTimePolicy({ dailyMaxScreenTime, bedtimeCurfew, screenTimeRate, screenTimeLockMessage } = {}) {
    const out = {};
    if (dailyMaxScreenTime !== undefined) {
      const cap = Number(dailyMaxScreenTime);
      out.dailyMaxScreenTime = Number.isInteger(cap) && cap >= 0 && cap <= SCREEN_TIME_MAX_CAP ? cap : 60;
    }
    if (bedtimeCurfew !== undefined) {
      const c = String(bedtimeCurfew ?? '').trim();
      out.bedtimeCurfew = c === '' ? '' : (/^([01]\d|2[0-3]):[0-5]\d$/.test(c) ? c : '20:00');
    }
    if (screenTimeRate !== undefined) {
      const r = Number(screenTimeRate);
      out.screenTimeRate = SCREEN_TIME_RATES.includes(r) ? r : 2;
    }
    if (screenTimeLockMessage !== undefined) {
      const m = String(screenTimeLockMessage ?? '').trim().slice(0, 160);
      out.screenTimeLockMessage = m || DEFAULT_SCREEN_TIME_LOCK_MESSAGE;
    }
    return out;
  },

  updateScreenTimeSettings(heroId, policy = {}) {
    const clean = this.normalizeScreenTimePolicy(policy);
    const targets = heroId === 'all'
      ? (this.state.heroes || [])
      : [(this.state.heroes || []).find(h => h.id === heroId) || this.state.selectedHero];

    targets.forEach(h => {
      if (!h) return;
      Object.assign(h, clean);
      if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
        Object.assign(this.state.selectedHero, {
          dailyMaxScreenTime: h.dailyMaxScreenTime,
          bedtimeCurfew: h.bedtimeCurfew,
          screenTimeRate: h.screenTimeRate,
          screenTimeLockMessage: h.screenTimeLockMessage
        });
      }
    });

    const anyKid = targets.find(Boolean) || {};
    this.logAction('Parent updated Screen Time governance rules', `Rate: ${anyKid.screenTimeRate ?? 2}m/pt, Cap: ${anyKid.dailyMaxScreenTime ?? 60}m, Curfew: ${anyKid.bedtimeCurfew || 'none'}`);
    this.saveState();
    return clean;
  },

  // Start a fresh day of screen time usage. Returns true when it reset.
  rollScreenTimeDay(h) {
    if (!h) return false;
    const today = new Date().toDateString();
    if (h.screenTimeUsageDate !== today) {
      h.screenTimeUsedToday = 0;
      h.screenTimeUsageDate = today;
      if (this.state?.selectedHero && this.state.selectedHero !== h && this.state.selectedHero.id === h.id) {
        this.state.selectedHero.screenTimeUsedToday = 0;
        this.state.selectedHero.screenTimeUsageDate = today;
      }
      return true;
    }
    return false;
  },

  // null when the kid may play; otherwise 'paused' | 'daily_cap' | 'bank_empty' | 'curfew'.
  getScreenTimeLockReason(hero = null, now = new Date()) {
    const h = hero || this.state.selectedHero;
    if (!h) return null;
    const stored = (this.state.heroes || []).find((x) => x && x.id === h.id);
    if (stored) this.rollScreenTimeDay(stored);
    if (h !== stored) this.rollScreenTimeDay(h);
    // The object the caller holds (usually selectedHero) can be newer than the
    // copy in heroes[] (e.g. a pause toggled on the selected kid), so it wins.
    const src = stored && stored !== h ? { ...stored, ...h } : h;
    if (src.isScreenTimePaused) return 'paused';
    const capNum = Number(src.dailyMaxScreenTime);
    const cap = src.dailyMaxScreenTime !== undefined && src.dailyMaxScreenTime !== null && Number.isFinite(capNum) ? capNum : 60;
    if ((Number(src.screenTimeUsedToday) || 0) >= cap) return 'daily_cap';
    if (typeof src.screenTimeMinutes === 'number' && src.screenTimeMinutes <= 0) return 'bank_empty';
    if (src.bedtimeCurfew && /^\d{1,2}:\d{2}$/.test(String(src.bedtimeCurfew))) {
      const [ch, cm] = String(src.bedtimeCurfew).split(':').map(Number);
      const curfew = ch * 60 + cm;
      const cur = now.getHours() * 60 + now.getMinutes();
      const WAKE = 360; // curfew lasts until 6:00 AM
      const locked = curfew >= WAKE ? (cur >= curfew || cur < WAKE) : (cur >= curfew && cur < WAKE);
      if (locked) return 'curfew';
    }
    return null;
  },

  isScreenTimeLocked(hero = null, now = new Date()) {
    return this.getScreenTimeLockReason(hero, now) !== null;
  },

  getScreenTimeLockMessage(hero = null) {
    const h = hero || this.state.selectedHero;
    return h?.screenTimeLockMessage || DEFAULT_SCREEN_TIME_LOCK_MESSAGE;
  },

  // Record `minutes` of play: adds to today's usage and spends banked minutes.
  // Saves without re-rendering so a running game isn't torn down.
  consumeScreenTime(heroId, minutes = 1) {
    const h = (this.state.heroes || []).find((x) => x && x.id === heroId);
    if (!h) return { locked: false, reason: null };
    this.rollScreenTimeDay(h);
    const m = Math.max(0, Number(minutes) || 0);
    h.screenTimeUsedToday = (Number(h.screenTimeUsedToday) || 0) + m;
    const bankBefore = Number(h.screenTimeMinutes) || 0;
    h.screenTimeMinutes = Math.max(0, bankBefore - m);
    this.addScreenTimeMinutesOnServer(h.id, h.screenTimeMinutes - bankBefore);
    if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
      Object.assign(this.state.selectedHero, {
        screenTimeUsedToday: h.screenTimeUsedToday,
        screenTimeMinutes: h.screenTimeMinutes,
        screenTimeUsageDate: h.screenTimeUsageDate
      });
    }
    this.saveState(false, true);
    const reason = this.getScreenTimeLockReason(h);
    return { locked: reason !== null, reason };
  },

  isParentUnlocked() {
    return this.isParentSessionUnlocked === true;
  },

  isEasyMode() {
    const hero = this.state.selectedHero;
    if (!hero) return false;
    const diff = (hero.gameDifficulty || hero.difficulty || hero.learningLevel || '').toLowerCase();
    const role = (hero.role || hero.title || '').toLowerCase();
    return (
      diff === 'easy' ||
      diff === 'toddler' ||
      role.includes('toddler') ||
      (hero.age !== undefined && hero.age !== null && Number(hero.age) <= 4)
    );
  },

  unlockParentSession(serverExpiresAtMs = null) {
    this.isParentSessionUnlocked = true;
    this.parentSessionExpiresAtMs = serverExpiresAtMs || null;
    this.parentLockReason = null;
    this.touchParentActivity();
    this._startParentSessionWatch();
    // Each unlock opens on the Action Inbox (approving tasks and habits is
    // what parents do most); ParentPortalView listens for this.
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try { window.dispatchEvent(new CustomEvent('parent-panel-unlocked')); } catch { /* no CustomEvent: nothing to reset */ }
    }
    this.navigate('parent_portal');
  },

  // The Parent Panel locks itself after PARENT_IDLE_LOCK_MS without a tap or key
  // press, and when the server's parent session ends (ledger mode: 20 minutes after
  // the PIN), so a tablet left open doesn't stay unlocked for a child.
  touchParentActivity(nowMs = Date.now()) {
    this.parentLastActivityMs = nowMs;
  },

  // 'expired' | 'idle' | null. Pure apart from reading the clock it is given.
  getParentSessionTimeoutReason(nowMs = Date.now()) {
    if (!this.isParentSessionUnlocked) return null;
    const exp = Number(this.parentSessionExpiresAtMs) || 0;
    if (exp && nowMs >= exp - PARENT_SESSION_EXPIRY_MARGIN_MS) return 'expired';
    const last = Number(this.parentLastActivityMs) || 0;
    if (last && nowMs - last >= PARENT_IDLE_LOCK_MS) return 'idle';
    return null;
  },

  // Locks when the session has timed out. Returns the reason, or null.
  checkParentSessionTimeout(nowMs = Date.now()) {
    const reason = this.getParentSessionTimeoutReason(nowMs);
    if (reason) {
      this.lockParentSession();
      this.parentLockReason = reason;
    }
    return reason;
  },

  _startParentSessionWatch() {
    if (typeof window === 'undefined' || typeof window.setInterval !== 'function') return;
    if (!this._parentActivityListenersAdded && typeof window.addEventListener === 'function') {
      this._parentActivityListenersAdded = true;
      const touch = () => { if (this.isParentSessionUnlocked) this.touchParentActivity(); };
      ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((type) => {
        window.addEventListener(type, touch, { capture: true, passive: true });
      });
      // A sleeping tablet pauses timers: check as soon as it wakes.
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') this.checkParentSessionTimeout();
        });
      }
    }
    if (this._parentSessionTimer) window.clearInterval(this._parentSessionTimer);
    this._parentSessionTimer = window.setInterval(() => this.checkParentSessionTimeout(), 15000);
  },

  _stopParentSessionWatch() {
    if (this._parentSessionTimer && typeof window !== 'undefined') window.clearInterval(this._parentSessionTimer);
    this._parentSessionTimer = null;
  },

  lockParentSession() {
    this.isParentSessionUnlocked = false;
    this.parentSessionExpiresAtMs = null;
    this.parentLockReason = null;
    this._stopParentSessionWatch();
    if (this.state.activeView === 'parent_portal') {
      this.navigate('dashboard');
    } else {
      this.notify();
    }
  },

  // A household setting's value, or its one default from
  // src/data/parentSettingsSchema.js when it is unset or not an allowed value.
  getParentSetting(key) {
    return resolveSettingValue(key, this.state?.parentSettings || {});
  },

  updateParentSettings(newSettings, { immediate = false } = {}) {
    // Schema settings only take allowed values; anything else is dropped (never thrown).
    const { clean, rejected } = validateSettingsPatch(newSettings);
    if (rejected.length > 0) {
      console.warn('[parentSettings] ignored values that are not allowed for:', rejected.join(', '));
    }
    const merged = { ...this.state.parentSettings, ...clean };
    if (!isLegacyLedger()) {
      delete merged.pin;
    }
    this.state.parentSettings = merged;
    this.saveState(Boolean(immediate));
  },

  // Validates and saves the Parent Dashboard PIN (4 to 8 digits).
  // Always resolves to { success, error } (legacy saves right away; the ledger
  // hashes the PIN on the server).
  async setParentPin(rawPin) {
    const pin = String(rawPin ?? '').trim();
    if (!PARENT_PIN_PATTERN.test(pin)) {
      return { success: false, error: 'PIN must be 4 to 8 digits (numbers only).' };
    }
    if (!isLegacyLedger()) {
      try {
        await ledgerClient.run('setParentPin', { newPin: pin }, { queueOnNetworkError: false });
        this.updateParentSettings({ pinLockEnabled: true, pinConfigured: true });
        return { success: true };
      } catch (err) {
        return { success: false, error: err?.message || 'Could not update PIN.' };
      }
    }
    this.updateParentSettings({ pin, pinLockEnabled: true, pinConfigured: true }, { immediate: true });
    return { success: true };
  },

  verifyParentPin(rawPin) {
    if (!isLegacyLedger()) {
      return false;
    }
    const pin = String(rawPin ?? '').trim();
    const current = String(this.state?.parentSettings?.pin || '1234');
    return pin.length > 0 && pin === current;
  },

  // Rex companion rules from the Safety tab, with optional per-hero personalization.
  getCompanionRules(heroId = null) {
    const ps = this.state?.parentSettings || {};
    const targetHero = heroId
      ? (this.state?.heroes || []).find((h) => h && h.id === heroId)
      : null;
    const focusAreas = targetHero
      ? resolveEffectiveFocusHabits(targetHero, ps)
      : resolveSettingValue('focusAreas', ps);
    return {
      companionEnabled: resolveSettingValue('companionEnabled', ps),
      bedtimeHour: resolveSettingValue('bedtimeHour', ps),
      tone: resolveSettingValue('tone', ps),
      maxDailyTurns: resolveSettingValue('maxDailyTurns', ps),
      focusAreas,
      restrictedTopics: Array.isArray(ps.restrictedTopics) ? [...ps.restrictedTopics] : [],
      ...(targetHero
        ? {
            interests: sanitizeInterests(targetHero.interests),
            readingLevel: sanitizeReadingLevel(targetHero.readingLevel)
          }
        : {})
    };
  },

  // Per-kid, per-day count of messages a child sent Rex (Daily Chat Turn Limit).
  // Stored on the hero (companionTurnsToday / companionTurnsDate) so it syncs.
  countCompanionTurn(heroId) {
    const h = (this.state.heroes || []).find((x) => x && x.id === heroId);
    if (!h) return 0;
    const today = new Date().toDateString();
    const count = (h.companionTurnsDate === today ? Number(h.companionTurnsToday) || 0 : 0) + 1;
    h.companionTurnsToday = count;
    h.companionTurnsDate = today;
    if (this.state.selectedHero && this.state.selectedHero.id === h.id) {
      Object.assign(this.state.selectedHero, { companionTurnsToday: count, companionTurnsDate: today });
    }
    this.saveState(false, true);
    return count;
  },

  getCompanionTurnsToday(heroId) {
    const h = (this.state?.heroes || []).find((x) => x && x.id === heroId);
    return h && h.companionTurnsDate === new Date().toDateString() ? Number(h.companionTurnsToday) || 0 : 0;
  },

  addParentUser({ email, displayName, role = 'admin', uid = null }) {
    if (!email || !email.includes('@')) {
      return { success: false, error: 'Please provide a valid email address.' };
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!this.state.household.parents) this.state.household.parents = [];
    if (!this.state.household.parentUids) this.state.household.parentUids = [];
    if (!this.state.household.parentEmails) this.state.household.parentEmails = [];

    const existing = this.state.household.parents.find(p => (p.email || '').toLowerCase() === cleanEmail);
    if (existing) {
      return { success: false, error: 'This parent is already added to the household.' };
    }

    const realUid = (uid && !String(uid).startsWith('parent_')) ? String(uid) : null;
    const newParent = {
      uid: realUid,
      email: cleanEmail,
      displayName: displayName || cleanEmail.split('@')[0] || 'Parent Admin',
      role: role || 'admin',
      status: realUid ? 'active' : 'pending',
      addedAt: new Date().toISOString()
    };

    this.state.household.parents.push(newParent);
    if (realUid && !this.state.household.parentUids.includes(realUid)) {
      this.state.household.parentUids.push(realUid);
    }
    if (!this.state.household.parentEmails.some(e => (e || '').toLowerCase() === cleanEmail)) {
      this.state.household.parentEmails.push(cleanEmail);
    }

    this.saveState(true);
    return { success: true, parent: newParent };
  },

  removeParentUser(parentUidOrEmail) {
    const parents = this.state.household.parents || [];
    if (parents.length <= 1) {
      return { success: false, error: 'Cannot remove the only parent administrator of the household.' };
    }
    const needle = String(parentUidOrEmail || '').trim();
    const needleLower = needle.toLowerCase();
    const target = parents.find(p =>
      (p.uid && p.uid === needle) ||
      (p.email && p.email.toLowerCase() === needleLower)
    );
    if (!target) {
      return { success: false, error: 'Parent not found in household.' };
    }
    const targetEmailLower = (target.email || '').toLowerCase();
    this.state.household.parents = parents.filter(p => p !== target);
    if (target.uid) {
      this.state.household.parentUids = (this.state.household.parentUids || []).filter(id => id !== target.uid);
    }
    if (targetEmailLower) {
      this.state.household.parentEmails = (this.state.household.parentEmails || []).filter(
        em => (em || '').toLowerCase() !== targetEmailLower
      );
    }

    this.saveState(true);
    return { success: true };
  },

  isCurrentUserParent() {
    const currentUid = this.state.household.parentUser?.uid;
    const currentEmail = this.state.household.parentUser?.email?.toLowerCase();
    const parentUids = this.state.household.parentUids || [];
    const parentEmails = (this.state.household.parentEmails || []).map(e => e.toLowerCase());

    if (currentUid && parentUids.includes(currentUid)) return true;
    if (currentEmail && parentEmails.includes(currentEmail)) return true;
    return this.isParentUnlocked();
  }
};
