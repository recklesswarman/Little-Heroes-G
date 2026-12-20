// Checks the GitHub Actions token permissions of every workflow:
// - each workflow's default token is read-only, and only the jobs that publish get write access;
// - jobs split into "prepare" and "publish" hand their files over through a matching artifact;
// - the deploy jobs keep what they need (a missing permission or runtime fails a production deploy);
// - self-hosted (Pi) jobs never run for pull requests, and no ${{ }} sits inside run: scripts.
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dir = path.join(root, '.github/workflows');
const read = (f) => readFileSync(path.join(dir, f), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
const check = (name, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`); if (!ok) failed++; };

const jobsOf = (wf) => wf.slice(wf.indexOf('\njobs:'));
const jobBlock = (wf, name) => {
  const m = jobsOf(wf).match(new RegExp(`\\n  ${name}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`));
  return m ? m[1] : '';
};
const jobNames = (wf) => [...jobsOf(wf).matchAll(/\n  ([A-Za-z][\w-]*):\n/g)].map((m) => m[1]);
const permsOf = (block) => {
  const m = block.match(/(?:^|\n)    permissions:\n((?: {6}(?:[\w-]+: \w+|#.*)\n?)+)/);
  if (!m) return null;
  return Object.fromEntries([...m[1].matchAll(/ {6}([\w-]+): (\w+)/g)].map((x) => [x[1], x[2]]));
};
const timeoutOf = (block) => Number((block.match(/\n    timeout-minutes: (\d+)/) || [])[1] || 0);

const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();

for (const f of files) {
  const wf = read(f);
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const top = head.match(/^permissions:(?: \{\}\n|\n((?: {2}[\w-]+: \w+\n?)+))/m);
  check(`${f}: has a workflow-level permissions default`, !!top);
  check(`${f}: workflow-level default is read-only`, !!top && !/: write/.test(top[0]));

  const names = jobNames(wf);
  const lowerNames = names.map((n) => n.toLowerCase());
  check(`${f}: no duplicate job names`, new Set(lowerNames).size === lowerNames.length);

  const selfHosted = names.filter((j) => /runs-on:.*self-hosted/.test(jobBlock(wf, j)));
  if (selfHosted.length) {
    check(`${f}: self-hosted jobs (${selfHosted.join(', ')}) never run for pull requests`, !/\bpull_request/.test(head));
  }

  const runBlocks = [...wf.matchAll(/\n(\s+)run: \|\n((?:\1  .*\n?|\s*\n)+)/g)].map((m) => m[2]);
  const inlineRuns = [...wf.matchAll(/\n\s+run: (?!\|)(.*)/g)].map((m) => m[1]);
  check(`${f}: no \${{ }} inside run: steps`, [...runBlocks, ...inlineRuns].every((r) => !r.includes('${{')));
}

// GitHub Pages redirect: build (read-only) -> deploy (pages + OIDC) -> verify (read-only).
{
  const wf = read('deploy.yml');
  const build = jobBlock(wf, 'build');
  const deploy = jobBlock(wf, 'deploy');
  const verify = jobBlock(wf, 'verify');
  const bp = permsOf(build) || {};
  const dp = permsOf(deploy) || {};
  const vp = permsOf(verify) || {};
  check('deploy.yml: build uploads the Pages artifact', build.includes('actions/upload-pages-artifact@'));
  check('deploy.yml: build may read the Pages settings (configure-pages)', !build.includes('actions/configure-pages@') || bp.pages === 'read');
  check('deploy.yml: build has no write access', !Object.values(bp).includes('write'));
  check('deploy.yml: deploy waits for build', /(?:^|\n)    needs: build\n/.test(deploy));
  check('deploy.yml: deploy has pages: write and id-token: write', dp.pages === 'write' && dp['id-token'] === 'write');
  check('deploy.yml: deploy uses the github-pages environment', /environment:\n {6}name: github-pages/.test(deploy) && deploy.includes('actions/deploy-pages@'));
  check('deploy.yml: deploy job outlasts deploy-pages\' own 10-minute wait', timeoutOf(deploy) >= 15);
  check('deploy.yml: verify runs after deploy and is read-only', /(?:^|\n)    needs: deploy\n/.test(verify) && !Object.values(vp).includes('write'));
  check('deploy.yml: one deploy at a time', /^concurrency:\n  group: "pages"\n  cancel-in-progress: false/m.test(wf));
}

// Classic Firebase Hosting redirect: deploy -> verify.
{
  const wf = read('firebase-hosting-deploy.yml');
  const deploy = jobBlock(wf, 'deploy');
  const verify = jobBlock(wf, 'verify');
  const nodeAt = deploy.indexOf('actions/setup-node@');
  const deployAt = deploy.indexOf('FirebaseExtended/action-hosting-deploy@');
  check('firebase-hosting-deploy.yml: deploy sets up Node 22 before action-hosting-deploy runs firebase-tools',
    nodeAt !== -1 && deployAt > nodeAt && /node-version: 22/.test(deploy.slice(nodeAt, deployAt)));
  check('firebase-hosting-deploy.yml: deploy publishes to the live channel', /channelId: live/.test(deploy));
  check('firebase-hosting-deploy.yml: deploy has no write access (checks are only made for pull requests)',
    !Object.values(permsOf(deploy) || {}).includes('write'));
  check('firebase-hosting-deploy.yml: verify runs after deploy', /(?:^|\n)    needs: deploy\n/.test(verify));
  check('firebase-hosting-deploy.yml: one deploy at a time', /^concurrency:\n  group: "firebase-hosting"\n  cancel-in-progress: false/m.test(wf));
}

// Firebase Functions, Firestore & Storage rules: check (read-only, no GCP auth) -> deploy (main-only, firebase-production) -> verify (read-only post-deploy smoke checks).
{
  const wf = read('firebase-functions-deploy.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const preCheck = jobBlock(wf, 'check');
  const deploy = jobBlock(wf, 'deploy');
  const verify = jobBlock(wf, 'verify');
  const cp = permsOf(preCheck) || {};
  const dp = permsOf(deploy) || {};
  const vp = permsOf(verify) || {};
  check('firebase-functions-deploy.yml: on.push.paths includes the workflow file itself',
    head.includes('".github/workflows/firebase-functions-deploy.yml"') || head.includes("'.github/workflows/firebase-functions-deploy.yml'"));
  check('firebase-functions-deploy.yml: concurrency is scoped per ref without canceling in-progress runs',
    /^concurrency:\n  group: "firebase-functions-\$\{\{ github\.ref \}\}"\n  cancel-in-progress: false/m.test(wf));
  check('firebase-functions-deploy.yml: check job exists, is read-only, and has >= 20m timeout',
    !!preCheck && !Object.values(cp).includes('write') && timeoutOf(preCheck) >= 20);
  check('firebase-functions-deploy.yml: check runs Firestore and Storage emulator suites',
    preCheck.includes('actions/setup-java@') &&
    preCheck.includes('firebase emulators:exec --only firestore --project little-heroes-quest-8842') &&
    preCheck.includes('scratch/verify_ledger_emulator.mjs') &&
    preCheck.includes('scratch/verify_ledger_reconcile_nightly.mjs') &&
    preCheck.includes('firebase emulators:exec --only firestore,storage --project little-heroes-quest-8842') &&
    preCheck.includes('scratch/verify_storage_rules_emulator.mjs'));
  check('firebase-functions-deploy.yml: check never authenticates to Google Cloud or reads FIREBASE_SERVICE_ACCOUNT',
    !preCheck.includes('google-github-actions/auth') && !preCheck.includes('FIREBASE_SERVICE_ACCOUNT'));
  check('firebase-functions-deploy.yml: deploy waits for check, is read-only, and has >= 20m timeout',
    !!deploy && /(?:^|\n)    needs: check\n/.test(deploy) && !Object.values(dp).includes('write') && timeoutOf(deploy) >= 20);
  check('firebase-functions-deploy.yml: deploy is gated to refs/heads/main on push or workflow_dispatch',
    /(?:^|\n)    if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)\n/.test(deploy));
  check('firebase-functions-deploy.yml: deploy uses the firebase-production environment',
    /(?:^|\n)    environment: firebase-production\n/.test(deploy));
  check('firebase-functions-deploy.yml: deploy deploys all Firebase targets with --non-interactive --force',
    deploy.includes('firebase deploy --only functions,firestore:rules,firestore:indexes,storage --project little-heroes-quest-8842 --non-interactive --force'));
  check('firebase-functions-deploy.yml: verify runs after deploy and is read-only',
    !!verify && /(?:^|\n)    needs: deploy\n/.test(verify) && !Object.values(vp).includes('write'));
}

// Split prepare (read-only) -> publish (write) jobs hand files over through a named artifact.
for (const [f, writer, writes] of [
  ['refresh-story-seeds.yml', 'open-pr', { contents: 'write', 'pull-requests': 'write' }],
  ['sync-seeds-branch.yml', 'commit', { contents: 'write' }],
]) {
  const wf = read(f);
  const prepare = jobBlock(wf, 'prepare');
  const pub = jobBlock(wf, writer);
  const up = (prepare.match(/actions\/upload-artifact@[\s\S]*?\n {10}name: ([\w-]+)/) || [])[1];
  const down = (pub.match(/actions\/download-artifact@[\s\S]*?\n {10}name: ([\w-]+)/) || [])[1];
  check(`${f}: prepare is read-only`, JSON.stringify(permsOf(prepare)) === JSON.stringify({ contents: 'read' }));
  check(`${f}: prepare exposes "changed"`, /outputs:\n {6}changed: \$\{\{ steps\.diff\.outputs\.changed \}\}/.test(prepare));
  check(`${f}: ${writer} gets exactly ${JSON.stringify(writes)}`, JSON.stringify(permsOf(pub)) === JSON.stringify(writes));
  check(`${f}: ${writer} needs prepare and runs only when something changed`,
    /(?:^|\n)    needs: prepare\n/.test(pub) && /\n    if: needs\.prepare\.outputs\.changed == 'true'\n/.test(pub));
  check(`${f}: artifact names match (${up} -> ${down})`, !!up && up === down);
  check(`${f}: only ${writer} has write access`, jobNames(wf).filter((j) => j !== writer).every((j) => !Object.values(permsOf(jobBlock(wf, j)) || {}).includes('write')));
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nAll workflow permission checks passed.');
