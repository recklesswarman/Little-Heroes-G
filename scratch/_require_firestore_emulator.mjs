// Import this FIRST in any test that uses firebase-admin or @firebase/rules-unit-testing.
//
// Those tests write households, wallets and ledger entries. On a machine with Google Cloud
// credentials (gcloud application-default login), firebase-admin talks to the REAL project
// unless FIRESTORE_EMULATOR_HOST is set, so running one of them by hand used to write test
// households into the live database. This module stops the test before anything connects.
//
// It must be the first import: ES module imports run in order, before the importing file's
// own code, so a check placed in the file body would run too late.
//
// Run the emulator tests the way CI does, for example:
//   npx firebase emulators:exec --only firestore "node scratch/verify_ledger_emulator.mjs"

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '0.0.0.0', '::1', '[::1]']);

export function emulatorGuardProblem(env = process.env) {
  const host = String(env.FIRESTORE_EMULATOR_HOST || '').trim();
  if (!host) return 'FIRESTORE_EMULATOR_HOST is not set';
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  if (!LOCAL_HOSTS.has(name.toLowerCase())) {
    return `FIRESTORE_EMULATOR_HOST must point at a local emulator, not "${host}"`;
  }
  return null;
}

const problem = emulatorGuardProblem();
if (problem) {
  const script = process.argv[1] ? process.argv[1].split(/[\\/]/).pop() : 'this test';
  console.error(
    `\n🛑 Refusing to run ${script}: ${problem}.\n` +
    '   This test writes to Firestore and would otherwise reach the live project.\n' +
    '   Run it inside the emulator, e.g.:\n' +
    `   npx firebase emulators:exec --only firestore "node scratch/${script}"\n`
  );
  process.exit(1);
}
