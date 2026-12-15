// Household codes that were once handed out as a shared default to every device
// without a code of its own, so unrelated families ended up in one household.
// A device must never be assigned, join, sync to or link to one of these: a
// stored copy counts as "no household" (see usableHouseholdCode). The ledger
// Function keeps its own copy of this list (functions-ledger/src/auth.ts) and
// refuses new members there.
export const RETIRED_SHARED_HOUSEHOLD_CODES = Object.freeze(['HERO-8842']);

function normalizeHouseholdCodeInput(code) {
  return typeof code === 'string' ? code.trim().replace(/\s+/g, '').toUpperCase() : '';
}

export function isRetiredSharedHouseholdCode(code) {
  const normalized = normalizeHouseholdCodeInput(code);
  return Boolean(normalized) && RETIRED_SHARED_HOUSEHOLD_CODES.includes(normalized);
}

// The device's own household code, normalized, or '' when it has none: missing,
// too short, not a valid household id, or a retired shared code. Callers that
// get '' must stay local-only (no cloud reads/writes, no join, no link) until
// the parent creates a household or joins one by code. Never substitute a
// default code here.
export function usableHouseholdCode(code) {
  const normalized = normalizeHouseholdCodeInput(code);
  if (!/^[A-Z0-9_-]{4,32}$/.test(normalized)) return '';
  if (RETIRED_SHARED_HOUSEHOLD_CODES.includes(normalized)) return '';
  return normalized;
}

// Kid/family data on this device worth keeping (named or progressed heroes,
// activity history, a custom household name). A device with this but no usable
// household code keeps running local-only instead of being sent back to sign-in.
export function hasLocalHouseholdProgress(state) {
  if (!state || typeof state !== 'object') return false;
  const hasCustomHeroes = Array.isArray(state.heroes) && (
    state.heroes.length > 1 ||
    state.heroes.some(h => h && (
      (h.name && h.name !== 'Little Hero') ||
      (h.points && Number(h.points) > 0) ||
      (h.coins && Number(h.coins) > 0) ||
      (h.tokens && Number(h.tokens) > 0) ||
      (h.xp && Number(h.xp) > 0) ||
      (h.level && Number(h.level) > 1) ||
      (h.streak && Number(h.streak) > 1)
    ))
  );

  const hasCustomProgress = Boolean(
    (state.taskCompletionLogs && state.taskCompletionLogs.length > 0) ||
    (state.taskLedgerLogs && state.taskLedgerLogs.length > 0) ||
    (state.movementSessionHistory && state.movementSessionHistory.length > 0) ||
    (state.dentalBattleHistory && state.dentalBattleHistory.length > 0) ||
    (state.selectedHero && (
      (state.selectedHero.name && state.selectedHero.name !== 'Little Hero') ||
      (state.selectedHero.points && Number(state.selectedHero.points) > 0) ||
      (state.selectedHero.coins && Number(state.selectedHero.coins) > 0) ||
      (state.selectedHero.xp && Number(state.selectedHero.xp) > 0) ||
      (state.selectedHero.level && Number(state.selectedHero.level) > 1)
    ))
  );

  const hasCustomName = Boolean(
    state.household?.name &&
    state.household.name.trim() !== '' &&
    state.household.name.trim() !== 'The Hero Family'
  );

  return Boolean(hasCustomHeroes || hasCustomProgress || hasCustomName);
}

// Shared "does this device already have an active, configured household"
// heuristic. Previously store.js (loadState) and main.js (renderApp) each
// kept their own independently-maintained copy of this check, and they had
// drifted -- main.js's copy was missing the hasCustomProgress/hasCustomName
// signals store.js's copy had, which could disagree on whether a device
// should see the dashboard or the Landing Auth Wall.
//
// True does NOT mean the device has a household code: a device with local
// progress but no usable code (usableHouseholdCode) is "existing" and runs
// local-only. Only a usable code may ever be synced, joined or linked.
export function isExistingActiveHousehold(state) {
  const hasActiveSyncCode = Boolean(usableHouseholdCode(state.household?.syncCode));

  const hasParent = Boolean(
    (state.household?.parentUser &&
      !state.household.parentUser.isAnonymous &&
      (state.household.parentUser.uid || state.household.parentUser.email)) ||
    (state.household?.parents && state.household.parents.length > 0) ||
    (state.household?.parentEmails && state.household.parentEmails.length > 0)
  );

  // A bare isHouseholdConfigured flag is deliberately NOT a signal on its own:
  // without a usable code it only ever meant "was handed the shared fallback
  // code", which is not this family's household.
  //
  // Note: unlockedPetIds/hasChosenStarterPet/activePetId are deliberately NOT
  // checked (in hasLocalHouseholdProgress) -- store.js's pet-progression
  // migration now unconditionally unlocks all 24 pets and sets a default
  // activePetId for every hero on every load, so those fields are always
  // populated even for a brand-new stranger device and can no longer signal
  // real customization.
  return Boolean(
    hasActiveSyncCode ||
    hasParent ||
    hasLocalHouseholdProgress(state)
  );
}

// A new household's sync code is its only access control -- Firestore's
// rules intentionally allow any device that knows a household's code to
// read/write it (so a kid's device, which never gets its own Firebase Auth
// identity, can join just by typing the code a parent shares). That design
// means the code's entropy IS the security boundary. The old 4-digit code
// (1000-9999, ~9000 possibilities) was practical to guess by brute force;
// this generates a much larger space so guessing becomes infeasible, while
// staying plain alphanumeric so it's still easy to read aloud/type on a
// second device. Existing households keep their current (shorter) code --
// this only affects newly created ones going forward.
const HOUSEHOLD_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid misreads
export function generateHouseholdCodeSuffix(length = 8) {
  const safeLength = Math.max(1, Math.min(32, Number(length) || 8));
  const bytes = new Uint32Array(safeLength);
  globalThis.crypto.getRandomValues(bytes);
  let code = '';
  for (let i = 0; i < safeLength; i++) {
    code += HOUSEHOLD_CODE_CHARS[bytes[i] % HOUSEHOLD_CODE_CHARS.length];
  }
  return code;
}

// A fresh household code for a newly created household. Never a retired shared
// code (with the 8-character suffix it can't collide anyway; the check keeps it
// that way if the length ever changes).
export function generateHouseholdCode(length = 8) {
  let code = '';
  do {
    code = `HERO-${generateHouseholdCodeSuffix(length)}`;
  } while (isRetiredSharedHouseholdCode(code));
  return code;
}

/**
 * Identifies any active onboarding setup step ('choice', 'create', or 'join').
 * Used by main.js so local household auto-heal does not clobber an active onboarding screen.
 */
export function isActiveOnboardingStep(step) {
  return step === 'choice' || step === 'create' || step === 'join';
}

/**
 * Identifies active onboarding steps that are intentionally accessible without
 * a non-anonymous parent account. Only 'join' stays open for unlinked/anonymous
 * sessions; 'choice' and 'create' remain guarded behind a signed-in parent account.
 */
export function isActiveUnlinkedOnboardingStep(step) {
  return step === 'join';
}

