// Regression test for CI and Cloudflare Worker workflow path filters.
// Ensures edits to root lint/budget configuration files (eslint.config.js and
// bundle-budgets.json) always trigger root CI checks and that eslint.config.js
// triggers Cloudflare Worker lint checks in deploy-worker.yml.
import { existsSync, readFileSync } from 'node:fs';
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

  // Terraform monitoring scope path filter, job definition, and required test aggregator wiring
  const terraformMonitoringJob = extractJobBlock(ci, 'terraform-monitoring');

  check(
    'ci.yml: changes job exposes terraform_monitoring output',
    /outputs:[\s\S]*?\n\s+terraform_monitoring:\s*\$\{\{\s*steps\.filter\.outputs\.terraform_monitoring\s*\}\}/.test(
      changesJob
    )
  );
  check(
    'ci.yml: changes job full-suite triggers enable all 7 scopes including terraform_monitoring',
    (changesJob.match(/emit_outputs true true true true true true true\b/g) || []).length === 4
  );

  const tfMonitoringPatterns = extractScopeCasePatterns(ci, 'terraform_monitoring');
  const tfMonitoringRegexes = tfMonitoringPatterns.map(shellGlobToRegExp);
  const matchesTfMonitoring = (filePath) => tfMonitoringRegexes.some((re) => re.test(filePath));

  check(
    'ci.yml: extracted terraform_monitoring=true case patterns from changes job',
    tfMonitoringPatterns.length > 0
  );

  const expectedTfMonitoringFiles = [
    'infra/monitoring/slo.tf',
    'infra/monitoring/uptime.tf',
    'infra/monitoring/tests/monitoring_plan.tftest.hcl',
  ];
  for (const filePath of expectedTfMonitoringFiles) {
    check(
      `ci.yml: terraform_monitoring=true case matches "${filePath}"`,
      matchesTfMonitoring(filePath)
    );
  }

  const unexpectedTfMonitoringFiles = [
    'src/app.js',
    'functions/src/index.ts',
    'AGENTS.md',
  ];
  for (const filePath of unexpectedTfMonitoringFiles) {
    check(
      `ci.yml: terraform_monitoring=true case skips unrelated "${filePath}"`,
      !matchesTfMonitoring(filePath)
    );
  }

  check(
    'ci.yml: terraform-monitoring job is gated on needs.changes.outputs.terraform_monitoring == \'true\'',
    /terraform-monitoring:\n\s+needs: changes\n\s+if: github\.head_ref != 'bot\/nightly-security-fix' && needs\.changes\.outputs\.terraform_monitoring == 'true'/.test(
      ci
    )
  );
  check(
    'ci.yml: terraform-monitoring job installs pinned Terraform 1.11.4 with SHA-256 verification and runs offline checks without GCP credentials',
    terraformMonitoringJob.includes('TERRAFORM_VERSION: 1.11.4') &&
      terraformMonitoringJob.includes('sha256sum -c -') &&
      terraformMonitoringJob.includes('working-directory: infra/monitoring') &&
      terraformMonitoringJob.includes('terraform fmt -check -recursive') &&
      terraformMonitoringJob.includes('terraform init -backend=false -input=false') &&
      terraformMonitoringJob.includes('terraform validate') &&
      terraformMonitoringJob.includes('terraform test') &&
      !terraformMonitoringJob.includes('GOOGLE_APPLICATION_CREDENTIALS') &&
      !terraformMonitoringJob.includes('FIREBASE_SERVICE_ACCOUNT') &&
      !terraformMonitoringJob.includes('secrets.')
  );
  check(
    'ci.yml: test aggregator depends on terraform-monitoring and validates TERRAFORM_MONITORING_RESULT',
    /\n\s+- terraform-monitoring\n/.test(testJob) &&
      testJob.includes('TERRAFORM_MONITORING_RESULT: ${{ needs.terraform-monitoring.result }}') &&
      testJob.includes('check_result "terraform-monitoring" "${TERRAFORM_MONITORING_RESULT}"')
  );
  check(
    'ci.yml: redundant standalone .github/workflows/terraform-monitoring.yml workflow is removed',
    !existsSync(path.join(root, '.github/workflows/terraform-monitoring.yml'))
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
