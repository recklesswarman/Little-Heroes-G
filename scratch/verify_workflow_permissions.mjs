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
const timeoutOf = (block) => Number((block.match(/(?:^|\n)    timeout-minutes: (\d+)/) || [])[1] || 0);

const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();

for (const f of files) {
  const wf = read(f);
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const top = head.match(/^permissions:(?: \{\}\n|\n((?: {2}[\w-]+: \w+\n?)+))/m);
  check(`${f}: has a workflow-level permissions default`, !!top);
  check(`${f}: workflow-level default is read-only`, !!top && !/: write/.test(top[0]));

  const jobs = jobNames(wf);
  check(`${f}: defines at least one job`, jobs.length > 0);
  for (const j of jobs) {
    check(`${f}: job "${j}" declares timeout-minutes`, timeoutOf(jobBlock(wf, j)) > 0);
  }

  const selfHosted = jobs.filter((j) => /runs-on:.*self-hosted/.test(jobBlock(wf, j)));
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

// Classic Firebase Hosting redirect: deploy (main-only, firebase-production) -> verify.
{
  const wf = read('firebase-hosting-deploy.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const deploy = jobBlock(wf, 'deploy');
  const verify = jobBlock(wf, 'verify');
  const pushPathsMatch = head.match(/\n  push:\n[\s\S]*?\n    paths:\n((?: {6}- .+\n)+)/);
  const pushPaths = pushPathsMatch ? pushPathsMatch[1] : '';
  const hasPushPath = (p) =>
    pushPaths.includes(`- "${p}"`)
    || pushPaths.includes(`- '${p}'`)
    || new RegExp(`^ {6}- ${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm').test(pushPaths);
  check('firebase-hosting-deploy.yml: on.push.paths includes redirect/**, firebase.json, .firebaserc, and the workflow file itself',
    ['redirect/**', 'firebase.json', '.firebaserc', '.github/workflows/firebase-hosting-deploy.yml'].every(hasPushPath));
  const nodeAt = deploy.indexOf('actions/setup-node@');
  const deployAt = deploy.indexOf('FirebaseExtended/action-hosting-deploy@');
  check('firebase-hosting-deploy.yml: deploy is gated to refs/heads/main on push or workflow_dispatch',
    /(?:^|\n)    if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)\n/.test(deploy));
  check('firebase-hosting-deploy.yml: deploy uses the firebase-production environment',
    /(?:^|\n)    environment: firebase-production\n/.test(deploy));
  check('firebase-hosting-deploy.yml: deploy sets up Node 24 before action-hosting-deploy runs firebase-tools',
    nodeAt !== -1 && deployAt > nodeAt && /node-version: 24/.test(deploy.slice(nodeAt, deployAt)));
  check('firebase-hosting-deploy.yml: deploy publishes to the live channel', /channelId: live/.test(deploy));
  check('firebase-hosting-deploy.yml: deploy has no write access (checks are only made for pull requests)',
    !Object.values(permsOf(deploy) || {}).includes('write'));
  check('firebase-hosting-deploy.yml: verify runs after deploy', /(?:^|\n)    needs: deploy\n/.test(verify));
  check('firebase-hosting-deploy.yml: one deploy at a time', /^concurrency:\n  group: "firebase-hosting"\n  cancel-in-progress: false/m.test(wf));
}

// Cloudflare image Worker: check (no secret) -> deploy (main-only, cloudflare-production).
{
  const wf = read('deploy-worker.yml');
  const checkJob = jobBlock(wf, 'check');
  const deploy = jobBlock(wf, 'deploy');
  check('deploy-worker.yml: check never reads CLOUDFLARE_API_TOKEN',
    !checkJob.includes('CLOUDFLARE_API_TOKEN'));
  check('deploy-worker.yml: check references no secrets',
    !/\bsecrets\./.test(checkJob));
  check('deploy-worker.yml: deploy waits for check, is gated to refs/heads/main, and uses cloudflare-production environment',
    /(?:^|\n)    needs: check\n/.test(deploy)
    && /(?:^|\n)    if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)\n/.test(deploy)
    && /(?:^|\n)    environment: cloudflare-production\n/.test(deploy));
  check('deploy-worker.yml: missing-secret error references the cloudflare-production environment',
    deploy.includes('cloudflare-production environment'));
}

// Raspberry Pi: preflight (hosted, no pi-production gate) -> queue-guard (hosted, scoped write) + deploy (main-only, pi-production).
{
  const wf = read('deploy-pi.yml');
  const preflight = jobBlock(wf, 'preflight');
  const queueGuard = jobBlock(wf, 'queue-guard');
  const deploy = jobBlock(wf, 'deploy');
  const qp = permsOf(queueGuard) || {};
  check('deploy-pi.yml: preflight does not bind to pi-production',
    !/(?:^|\n)    environment:/.test(preflight));
  check('deploy-pi.yml: queue-guard runs in parallel with deploy on ubuntu-latest with 25m timeout and no pi-production gate',
    /(?:^|\n)    needs: preflight\n/.test(queueGuard)
    && /(?:^|\n)    runs-on: ubuntu-latest\n/.test(queueGuard)
    && timeoutOf(queueGuard) === 25
    && !/(?:^|\n)    environment:/.test(queueGuard));
  check('deploy-pi.yml: queue-guard gets strictly scoped actions: write, issues: write, contents: read',
    JSON.stringify(qp) === JSON.stringify({ actions: 'write', issues: 'write', contents: 'read' }));
  check('deploy-pi.yml: only queue-guard has write access',
    jobNames(wf).filter((j) => j !== 'queue-guard').every((j) => !Object.values(permsOf(jobBlock(wf, j)) || {}).includes('write')));
  check('deploy-pi.yml: deploy waits for preflight, gates on refs/heads/main, and uses pi-production environment',
    /(?:^|\n)    needs: preflight\n/.test(deploy)
    && /(?:^|\n)    if: [^\n]*github\.ref == 'refs\/heads\/main'/.test(deploy)
    && /(?:^|\n)    environment: pi-production\n/.test(deploy));
}

// Raspberry Pi queue watchdog: event-driven workflow_run trigger + cron backstop, scoped write only on watchdog job.
{
  const wf = read('deploy-pi-watchdog.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const watchdog = jobBlock(wf, 'watchdog');
  const wp = permsOf(watchdog) || {};
  check('deploy-pi-watchdog.yml: triggers on Deploy to family Pi workflow_run (requested, completed) and keeps cron backstop',
    /workflow_run:\n\s+workflows:\s*\["Deploy to family Pi"\]\n\s+types:\s*\[requested,\s*completed\]/.test(head)
    && /schedule:\n\s+- cron: "\*\/15 \* \* \* \*"/.test(head));
  check('deploy-pi-watchdog.yml: watchdog gets strictly scoped actions: write, issues: write, contents: read',
    JSON.stringify(wp) === JSON.stringify({ actions: 'write', issues: 'write', contents: 'read' }));
}

// Firebase Functions, Firestore & Storage rules: verify (read-only, no GCP auth) -> deploy (main-only, firebase-production).
{
  const wf = read('firebase-functions-deploy.yml');
  const head = wf.slice(0, wf.indexOf('\njobs:'));
  const verify = jobBlock(wf, 'verify');
  const deploy = jobBlock(wf, 'deploy');
  const vp = permsOf(verify) || {};
  const dp = permsOf(deploy) || {};
  check('firebase-functions-deploy.yml: on.push.paths includes the workflow file itself',
    head.includes('".github/workflows/firebase-functions-deploy.yml"') || head.includes("'.github/workflows/firebase-functions-deploy.yml'"));
  check('firebase-functions-deploy.yml: concurrency is scoped per ref without canceling in-progress runs',
    /^concurrency:\n  group: "firebase-functions-\$\{\{ github\.ref \}\}"\n  cancel-in-progress: false/m.test(wf));
  check('firebase-functions-deploy.yml: verify job exists, is read-only, and has >= 20m timeout',
    !!verify && !Object.values(vp).includes('write') && timeoutOf(verify) >= 20);
  check('firebase-functions-deploy.yml: verify runs Firestore and Storage emulator suites',
    verify.includes('actions/setup-java@') &&
    verify.includes('firebase emulators:exec --only firestore --project little-heroes-quest-8842 "node scripts/run-firestore-emulator-tests.mjs"') &&
    verify.includes('firebase emulators:exec --only firestore,storage --project little-heroes-quest-8842 "node scratch/verify_storage_rules_emulator.mjs"'));
  check('firebase-functions-deploy.yml: verify never authenticates to Google Cloud or reads FIREBASE_SERVICE_ACCOUNT',
    !verify.includes('google-github-actions/auth') && !verify.includes('FIREBASE_SERVICE_ACCOUNT'));
  check('firebase-functions-deploy.yml: deploy waits for verify, is read-only, and has >= 20m timeout',
    !!deploy && /(?:^|\n)    needs: verify\n/.test(deploy) && !Object.values(dp).includes('write') && timeoutOf(deploy) >= 20);
  check('firebase-functions-deploy.yml: deploy is gated to refs/heads/main on push or workflow_dispatch',
    /(?:^|\n)    if: github\.ref == 'refs\/heads\/main' && \(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)\n/.test(deploy));
  check('firebase-functions-deploy.yml: deploy uses the firebase-production environment',
    /(?:^|\n)    environment: firebase-production\n/.test(deploy));
  check('firebase-functions-deploy.yml: deploy deploys all Firebase targets with --non-interactive --force',
    deploy.includes('firebase deploy --only functions,firestore:rules,firestore:indexes,storage --project little-heroes-quest-8842 --non-interactive --force'));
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

// AGY Cloud Run service: verify (read-only) -> deploy (firebase-production, OIDC + attestations) -> smoke-check (read-only).
{
  const wf = read('deploy-agy-service.yml');
  const verify = jobBlock(wf, 'verify');
  const deploy = jobBlock(wf, 'deploy');
  const smoke = jobBlock(wf, 'smoke-check');
  const vp = permsOf(verify) || {};
  const dp = permsOf(deploy) || {};
  const sp = permsOf(smoke) || {};
  const hasNtfyFailureAlert = (block) =>
    /if: failure\(\)\n\s+uses: \.\/\.github\/actions\/notify-ntfy\n\s+with:\n\s+ntfy_url: \$\{\{ secrets\.NTFY_URL \}\}\n\s+ntfy_topic: \$\{\{ secrets\.NTFY_OPS_TOPIC \}\}\n\s+ntfy_token: \$\{\{ secrets\.NTFY_OPS_TOKEN \}\}/.test(block);
  check('deploy-agy-service.yml: verify is read-only, alerts via notify-ntfy on failure, and has explicit timeout',
    JSON.stringify(vp) === JSON.stringify({ contents: 'read' }) && hasNtfyFailureAlert(verify) && timeoutOf(verify) > 0);
  check('deploy-agy-service.yml: deploy waits for verify, gates on firebase-production, grants id-token/attestations write only, and has explicit timeout',
    /(?:^|\n)    needs: verify\n/.test(deploy)
    && /(?:^|\n)    environment: firebase-production\n/.test(deploy)
    && JSON.stringify(dp) === JSON.stringify({ contents: 'read', 'id-token': 'write', attestations: 'write' })
    && timeoutOf(deploy) > 0);
  const deployNoComments = deploy.replace(/^\s*#.*$/gm, '');
  check('deploy-agy-service.yml: deploy authenticates to GCP, attests build provenance, pushes digest-pinned image without overwriting env/secrets, and alerts via notify-ntfy on failure',
    deploy.includes('google-github-actions/auth@')
    && deploy.includes('docker/build-push-action@')
    && deploy.includes('actions/attest-build-provenance@')
    && deploy.includes('subject-name: ${{ env.IMAGE_REPO }}')
    && deploy.includes('subject-digest: ${{ steps.build.outputs.digest }}')
    && deploy.includes('IMAGE_DIGEST: ${{ steps.build.outputs.digest }}')
    && !/--(?:set|clear)-(?:env-vars|secrets)\b/.test(deployNoComments)
    && hasNtfyFailureAlert(deploy));
  check('deploy-agy-service.yml: smoke-check runs after deploy, checks out repo, is read-only, alerts via notify-ntfy on failure, and has explicit timeout',
    /(?:^|\n)    needs: deploy\n/.test(smoke)
    && smoke.includes('actions/checkout@')
    && JSON.stringify(sp) === JSON.stringify({ contents: 'read' })
    && hasNtfyFailureAlert(smoke)
    && timeoutOf(smoke) > 0);
  check('deploy-agy-service.yml: one deploy at a time',
    /^concurrency:\n  group: "deploy-agy-service"\n  cancel-in-progress: false/m.test(wf));

  const agyDockerfile = readFileSync(path.join(root, 'little-heroes-agy-service/Dockerfile'), 'utf8').replace(/\r\n/g, '\n');
  check('little-heroes-agy-service/Dockerfile: pins python:3.12-slim to an immutable @sha256: digest',
    /^FROM python:3\.12-slim@sha256:[0-9a-f]{64}\n/.test(agyDockerfile));
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log('\nAll workflow permission checks passed.');
