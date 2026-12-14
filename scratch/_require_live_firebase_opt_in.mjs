// Import this FIRST in a hand-run tool that deliberately talks to the LIVE Firebase project
// (scratch/test_live_firestore.js, scratch/test_db_comparison.js).
//
// Those tools call initializeApp(firebaseConfig) themselves, so the Node offline switch in
// src/config/firebase.js does not cover them. They stop here unless the person running them
// opts in with LITTLE_HEROES_LIVE_FIREBASE=1, and they always stop inside the test suite
// (scratch/run_all_tests.js sets LITTLE_HEROES_OFFLINE_TESTS=1).

export function liveFirebaseOptInProblem(env = process.env) {
  if (env.LITTLE_HEROES_OFFLINE_TESTS === '1') return 'LITTLE_HEROES_OFFLINE_TESTS=1 is set (test suite run)';
  if (env.LITTLE_HEROES_LIVE_FIREBASE !== '1') return 'LITTLE_HEROES_LIVE_FIREBASE=1 is not set';
  return null;
}

const problem = liveFirebaseOptInProblem();
if (problem) {
  const script = process.argv[1] ? process.argv[1].split(/[\\/]/).pop() : 'this tool';
  console.error(
    `\n🛑 Refusing to run ${script}: ${problem}.\n` +
    '   This tool reads and writes the LIVE Firebase project.\n' +
    `   Run it on purpose with: LITTLE_HEROES_LIVE_FIREBASE=1 node scratch/${script}\n`
  );
  process.exit(1);
}
