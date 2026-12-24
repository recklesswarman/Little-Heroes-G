// Regression test for CI and Cloudflare Worker workflow path filters.
// Ensures edits to root lint/budget configuration files (eslint.config.js and
// bundle-budgets.json) always trigger root CI checks and that eslint.config.js
// triggers Cloudflare Worker lint checks in deploy-worker.yml.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readWorkflow = (name) =>
  readFileSync(path.join(root, '.github/workflows', name), 'utf8').replace(/\r\n/g, '\n');

let failed = 0;
const check = (name, ok) => {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`);
  if (!ok) failed += 1;
};

// Convert a POSIX shell case glob pattern (* and ?) into an anchored RegExp.
const shellGlobToRegExp = (pattern) => {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  const regexStr = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
  return new RegExp(`^${regexStr}$`);
};

const extractScopeCasePatterns = (ciWorkflow, scopeVar) => {
  const match = ciWorkflow.match(
    new RegExp(`case "\\$\\{file\\}" in\\n\\s+([^\\n]+)\\)\\n\\s+${scopeVar}=true\\n\\s+;;\\n\\s+esac`)
  );
  if (!match) return [];
  return match[1]
    .split('|')
    .map((entry) => entry.trim())
    .filter(Boolean);
};

const extractJobBlock = (workflow, jobName) => {
  const jobsSection = workflow.slice(workflow.indexOf('\njobs:'));
  const match = jobsSection.match(
    new RegExp(`\\n  ${jobName}:\\n([\\s\\S]*?)(?=\\n  [A-Za-z][\\w-]*:\\n|$)`)
  );
  return match ? match[1] : '';
};

const extractEventPaths = (workflow, eventName) => {
  const head = workflow.slice(0, workflow.indexOf('\njobs:'));
  const eventMatch = head.match(
    new RegExp(`\\n  ${eventName}:\\n([\\s\\S]*?)(?=\\n  [a-z_]+:|$)`)
  );
  if (!eventMatch) return [];
  const pathsMatch = eventMatch[1].match(/(?:^|\n)    paths:\n((?: {6}- .+\n?)+)/);
  if (!pathsMatch) return [];
  return pathsMatch[1]
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('- '))
    .map((line) => line.slice(2).trim().replace(/^["']|["']$/g, ''));
};

// 1. Verify .github/workflows/ci.yml root and worker scope path filters
{
  const ci = readWorkflow('ci.yml');
  const rootPatterns = extractScopeCasePatterns(ci, 'root');
  const rootRegexes = rootPatterns.map(shellGlobToRegExp);
  const matchesRoot = (filePath) => rootRegexes.some((re) => re.test(filePath));

  check('ci.yml: extracted root=true case patterns from changes job', rootPatterns.length > 0);

  const expectedRootFiles = [
    'eslint.config.js',
    'bundle-budgets.json',
    'vite.config.js',
    'postcss.config.js',
    'tsconfig.json',
    'lint-staged.config.js',
    'index.html',
    'voice-lab.html',
    'apphosting.yaml',
    'metadata.json',
    'firebase-applet-config.json',
    'firebase-blueprint.json',
    'firebase.preview.json',
    'server.js',
    'src/app.js',
    'server/index.js',
    'shared/utils.js',
    'scripts/check-bundle-budgets.mjs',
    'scratch/verify_ci_path_filters.mjs',
    'cloudflare-worker/worker.js',
    '.husky/pre-commit',
    // Root tests read these; without root=true a PR touching only them passes
    // `test` with the guard tests skipped and they first fail on main.
    '.github/workflows/label.yml',
    '.github/dependabot.yml',
    'AGENTS.md',
    'CLAUDE.md',
    // Root lint (check_silent_catches.mjs) and cross-package scratch/ tests
    // inspect all three sub-packages, so sub-package PRs must also trigger root.
    'functions/src/index.ts',
    'functions-ledger/src/handler.ts',
    'little-heroes-agy-service/main.py',
  ];

  for (const filePath of expectedRootFiles) {
    check(`ci.yml: root=true case matches "${filePath}"`, matchesRoot(filePath));
  }

  // Ensure sub-package scopes remain isolated to their own directories.
  const subPackageScopes = [
    { scope: 'functions', sample: 'functions/src/index.ts' },
    { scope: 'ledger_emulator', sample: 'functions-ledger/src/handler.ts' },
    { scope: 'agy_service', sample: 'little-heroes-agy-service/main.py' },
  ];
  const scopeMatchers = Object.fromEntries(
    subPackageScopes.map(({ scope }) => {
      const patterns = extractScopeCasePatterns(ci, scope);
      check(`ci.yml: extracted ${scope}=true case patterns from changes job`, patterns.length > 0);
      const regexes = patterns.map(shellGlobToRegExp);
      return [scope, (filePath) => regexes.some((re) => re.test(filePath))];
    })
  );

  for (const { scope, sample } of subPackageScopes) {
    for (const target of subPackageScopes) {
      const shouldMatch = scope === target.scope;
      check(
        `ci.yml: ${target.scope}=true ${shouldMatch ? 'matches' : 'does not match'} "${sample}"`,
        scopeMatchers[target.scope](sample) === shouldMatch
      );
    }
  }

  check(
    'ci.yml: root-tests is gated on needs.changes.outputs.root == \'true\'',
    /root-tests:\n\s+needs: changes\n\s+if: [^\n]*needs\.changes\.outputs\.root == 'true'/.test(ci)
  );
  check(
    'ci.yml: root-lint-build is gated on needs.changes.outputs.root == \'true\'',
    /root-lint-build:\n\s+needs: changes\n\s+if: [^\n]*needs\.changes\.outputs\.root == 'true'/.test(ci)
  );

  // Worker scope path filter, job definition, and required test aggregator wiring
  const changesJob = extractJobBlock(ci, 'changes');
  const workerJob = extractJobBlock(ci, 'worker');
  const testJob = extractJobBlock(ci, 'test');

  check(
    'ci.yml: changes job exposes worker output',
    /outputs:[\s\S]*?\n\s+worker:\s*\$\{\{\s*steps\.filter\.outputs\.worker\s*\}\}/.test(changesJob)
  );

  const workerPatterns = extractScopeCasePatterns(ci, 'worker');
  const workerRegexes = workerPatterns.map(shellGlobToRegExp);
  const matchesWorker = (filePath) => workerRegexes.some((re) => re.test(filePath));

  check('ci.yml: extracted worker=true case patterns from changes job', workerPatterns.length > 0);

  const expectedWorkerFiles = [
    'cloudflare-worker/worker.js',
    'cloudflare-worker/wrangler.toml',
    'cloudflare-worker/package-lock.json',
    '.github/workflows/deploy-worker.yml',
    'eslint.config.js',
  ];
  for (const filePath of expectedWorkerFiles) {
    check(`ci.yml: worker=true case matches "${filePath}"`, matchesWorker(filePath));
  }

  const unexpectedWorkerFiles = [
    'src/app.js',
    'functions/src/index.ts',
    'AGENTS.md',
  ];
  for (const filePath of unexpectedWorkerFiles) {
    check(`ci.yml: worker=true case skips unrelated "${filePath}"`, !matchesWorker(filePath));
  }

  check(
    'ci.yml: worker job is gated on needs.changes.outputs.worker == \'true\'',
    /worker:\n\s+needs: changes\n\s+if: github\.head_ref != 'bot\/nightly-security-fix' && needs\.changes\.outputs\.worker == 'true'/.test(ci)
  );
  check(
    'ci.yml: worker job runs npm run lint:worker and npx wrangler deploy --dry-run --outdir dist without secrets',
    workerJob.includes('npm run lint:worker') &&
      workerJob.includes('npx wrangler deploy --dry-run --outdir dist') &&
      !workerJob.includes('CLOUDFLARE_API_TOKEN')
  );
  check(
    'ci.yml: test aggregator depends on worker and validates WORKER_RESULT',
    /\n\s+- worker\n/.test(testJob) &&
      testJob.includes('WORKER_RESULT: ${{ needs.worker.result }}') &&
      testJob.includes('check_result "worker" "${WORKER_RESULT}"')
  );

  // Workflows scope path filter, workflow-lint shell script step, and required test aggregator wiring
  const workflowLintJob = extractJobBlock(ci, 'workflow-lint');
  const workflowPatterns = extractScopeCasePatterns(ci, 'workflows');
  const workflowRegexes = workflowPatterns.map(shellGlobToRegExp);
  const matchesWorkflows = (filePath) => workflowRegexes.some((re) => re.test(filePath));

  check('ci.yml: extracted workflows=true case patterns from changes job', workflowPatterns.length > 0);

  const expectedWorkflowFiles = [
    '.github/workflows/ci.yml',
    '.github/actions/notify-ntfy/action.yml',
    'scripts/verify-workflow-action-pins.mjs',
    'scripts/pi/update-little-heroes.sh',
    'scripts/apply-main-merge-queue-ruleset.sh',
    'scripts/pi/screens/run-screens.sh',
    'scripts/pi/setup-netguard.sh',
  ];
  for (const filePath of expectedWorkflowFiles) {
    check(`ci.yml: workflows=true case matches "${filePath}"`, matchesWorkflows(filePath));
  }

  const unexpectedWorkflowFiles = [
    'src/app.js',
    'functions/src/index.ts',
    'AGENTS.md',
  ];
  for (const filePath of unexpectedWorkflowFiles) {
    check(`ci.yml: workflows=true case skips unrelated "${filePath}"`, !matchesWorkflows(filePath));
  }

  check(
    'ci.yml: workflow-lint job is gated on needs.changes.outputs.workflows == \'true\'',
    /workflow-lint:\n\s+needs: changes\n\s+if: github\.head_ref != 'bot\/nightly-security-fix' && needs\.changes\.outputs\.workflows == 'true'/.test(ci)
  );
  check(
    'ci.yml: workflow-lint enumerates tracked *.sh files outside .agents/ and runs bash -n and shellcheck',
    workflowLintJob.includes('git ls-files') &&
      workflowLintJob.includes("'*.sh'") &&
      workflowLintJob.includes("':(exclude).agents/'") &&
      workflowLintJob.includes('bash -n') &&
      workflowLintJob.includes('shellcheck --severity=style')
  );
  check(
    'ci.yml: test aggregator depends on workflow-lint and validates WORKFLOW_LINT_RESULT',
    /\n\s+- workflow-lint\n/.test(testJob) &&
      testJob.includes('WORKFLOW_LINT_RESULT: ${{ needs.workflow-lint.result }}') &&
      testJob.includes('check_result "workflow-lint" "${WORKFLOW_LINT_RESULT}"')
  );
}

// 2. Verify .github/workflows/deploy-worker.yml path filters
{
  const deployWorker = readWorkflow('deploy-worker.yml');
  const pushPaths = extractEventPaths(deployWorker, 'push');
  const prPaths = extractEventPaths(deployWorker, 'pull_request');

  const expectedWorkerPaths = [
    'cloudflare-worker/**',
    '.github/workflows/deploy-worker.yml',
    'eslint.config.js',
  ];

  for (const expectedPath of expectedWorkerPaths) {
    check(
      `deploy-worker.yml: on.push.paths includes "${expectedPath}"`,
      pushPaths.includes(expectedPath)
    );
    check(
      `deploy-worker.yml: on.pull_request.paths includes "${expectedPath}"`,
      prPaths.includes(expectedPath)
    );
  }
}

if (failed > 0) {
  console.error(`\n${failed} CI path filter check(s) failed`);
  process.exit(1);
}

console.log('\nAll CI path filter checks passed.');
