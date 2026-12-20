// Parent invites for new devices are off: a device joins with the household code alone.
// To turn them on, set this to true AND deploy the ledger Function with LEDGER_REQUIRE_INVITES=1
// (functions-ledger/src/auth.ts). The server switch is the one that enforces it.
export const PARENT_INVITES_ENABLED = false;
