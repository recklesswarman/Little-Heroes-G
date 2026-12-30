// Regression test for CI and Cloudflare Worker workflow path filters.
// Ensures edits to root lint/budget configuration files (eslint.config.js and
// bundle-budgets.json) always trigger root CI checks and that eslint.config.js
// triggers Cloudflare Worker lint checks in deploy-worker.yml.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { FIRESTORE_EMULATOR_SCRIPTS } from '../scripts/run-firestore-emulator-tests.mjs';
import { buildData, buildFixtures } from '../scripts/android/export-contract.mjs';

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
  const caseBlockRe = /case "\$\{file\}" in\n([\s\S]*?)\n\s+esac/g;
  const targetRe = new RegExp(`\\)\\n\\s+${scopeVar}=true\\n\\s+;;`);
  for (const match of ciWorkflow.matchAll(caseBlockRe)) {
    const body = match[1];
    const targetMatch = body.match(targetRe);
    if (!targetMatch) continue;
    const rawPatterns = body.slice(0, targetMatch.index);
    return rawPatterns
      .replace(/\\\n/g, '')
      .split('|')
      .map((entry) => entry.trim())
      .filter(Boolean);
  }
  return [];
};

// Strip JS line and block comments without corrupting string/template literals.
const stripJsComments = (source) =>
  source.replace(
    /(["'`])(?:\\.|(?!\1)[^\\])*\1|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
    (match, quote) => (quote ? match : '')
  );

const resolveLocalImport = (fromAbsPath, specifier) => {
  const basePath = specifier.startsWith('/')
    ? path.join(root, specifier.slice(1))
    : path.resolve(path.dirname(fromAbsPath), specifier);
  const candidates = [
    basePath,
    `${basePath}.js`,
    `${basePath}.mjs`,
    `${basePath}.cjs`,
    `${basePath}.ts`,
    `${basePath}.json`,
    path.join(basePath, 'index.js'),
    path.join(basePath, 'index.mjs'),
    path.join(basePath, 'index.cjs'),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return path.relative(root, candidate).replace(/\\/g, '/');
    }
  }
  return null;
};

const traceLocalImports = (entryScripts) => {
  const importersByFile = new Map();
  const unresolved = [];
  const nonLiteralDynamicImports = [];
  const queue = [];

  for (const script of entryScripts) {
    const normalized = script.replace(/\\/g, '/');
    if (!importersByFile.has(normalized)) {
      importersByFile.set(normalized, new Set(['<entrypoint>']));
      queue.push(normalized);
    }
  }

  const staticImportRe =
    /(?:import|export)\s+(?:[^"'`;]*?\s+from\s+)?["']([^"']+)["']|(?<!\.)\bimport\s*\(\s*["']([^"']+)["']\s*\)|\brequire\s*\(\s*["']([^"']+)["']\s*\)/g;
  const dynamicImportRe = /(?<!\.)\bimport\s*\(([^)]+)\)/g;

  while (queue.length > 0) {
    const current = queue.shift();
    const absPath = path.join(root, current);
    if (!existsSync(absPath)) {
      unresolved.push({ from: '<entrypoint>', specifier: current });
      continue;
    }
    const stripped = stripJsComments(readFileSync(absPath, 'utf8'));

    for (const match of stripped.matchAll(staticImportRe)) {
      const specifier = match[1] || match[2] || match[3];
      if (!specifier || (!specifier.startsWith('.') && !specifier.startsWith('/'))) continue;
      const resolved = resolveLocalImport(absPath, specifier);
      if (!resolved) {
        unresolved.push({ from: current, specifier });
        continue;
      }
      if (!importersByFile.has(resolved)) {
        importersByFile.set(resolved, new Set([current]));
        queue.push(resolved);
      } else {
        importersByFile.get(resolved).add(current);
      }
    }

    for (const match of stripped.matchAll(dynamicImportRe)) {
      const arg = match[1].trim();
      if (!/^["'][^"']+["']$/.test(arg)) {
        nonLiteralDynamicImports.push({ file: current, expr: match[0] });
      }
    }
  }

  return { importersByFile, unresolved, nonLiteralDynamicImports };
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

  // firestore.rules is read by functions/test/petCompanion.test.mjs as well as the emulator suite.
  check(
    'ci.yml: functions=true matches "firestore.rules"',
    scopeMatchers.functions('firestore.rules')
  );
  check(
    'ci.yml: ledger_emulator=true matches "firestore.rules"',
    scopeMatchers.ledger_emulator('firestore.rules')
  );

  // Explicit ledger_emulator coverage for scripts/ledger/*, Admin SDK readers, client ledger
  // services, store, worldMapData, and mock env helper.
  const expectedLedgerEmulatorFiles = [
    'scripts/ledger/backfill.mjs',
    'scripts/ledger/cleanup_snapshot.mjs',
    'scripts/ledger/copy_household.mjs',
    'scripts/ledger/householdLists.mjs',
    'scripts/ledger/restore_from_snapshot.mjs',
    'scripts/ledger/rollback.mjs',
    'scripts/ledger/seed_ledger.mjs',
    'scripts/ledger/split_domains.mjs',
    'scripts/ledger/strip_legacy_fields.mjs',
    'server/householdReader.js',
    'server/adminFirestore.js',
    'src/services/walletService.js',
    'src/services/ledgerClient.js',
    'src/services/domainSyncService.js',
    'src/state/store.js',
    'src/data/worldMapData.js',
    'scratch/setup_mock_env.js',
  ];
  for (const filePath of expectedLedgerEmulatorFiles) {
    check(
      `ci.yml: ledger_emulator=true matches "${filePath}"`,
      scopeMatchers.ledger_emulator(filePath)
    );
  }

  // Unrelated PRs touching only docs, UI views, unrelated services/server files, or other
  // sub-packages must continue to skip ledger_emulator.
  const unexpectedLedgerEmulatorFiles = [
    'README.md',
    'AGENTS.md',
    'CLAUDE.md',
    'docs/architecture.md',
    'src/views/HomeView.js',
    'src/views/ShopView.js',
    'src/styles/main.css',
    'src/components/Header.js',
    'src/services/weatherService.js',
    'server/weatherService.js',
    'cloudflare-worker/worker.js',
    'little-heroes-agy-service/main.py',
    'functions/src/index.ts',
  ];
  for (const filePath of unexpectedLedgerEmulatorFiles) {
    check(
      `ci.yml: ledger_emulator=true skips unrelated "${filePath}"`,
      !scopeMatchers.ledger_emulator(filePath)
    );
  }

  // Automated import-coverage check: trace direct and transitive local imports of all 17
  // emulator test scripts and fail if any resolved file is missing from ledger_emulator.
  const emulatorEntryScripts = [
    ...FIRESTORE_EMULATOR_SCRIPTS,
    'scratch/verify_storage_rules_emulator.mjs',
  ];
  const { importersByFile, unresolved, nonLiteralDynamicImports } =
    traceLocalImports(emulatorEntryScripts);

  check(
    `ci.yml: traced ${importersByFile.size} local files across ${emulatorEntryScripts.length} emulator test scripts with zero unresolved imports`,
    unresolved.length === 0
  );
  for (const item of unresolved) {
    console.error(`  Unresolved local import in ${item.from}: ${item.specifier}`);
  }

  for (const item of nonLiteralDynamicImports) {
    console.warn(
      `WARN non-literal dynamic import in ${item.file} (${item.expr}) — ensure any dynamically loaded local modules are explicitly listed in ci.yml ledger_emulator`
    );
  }

  const uncoveredImports = [...importersByFile.keys()]
    .filter((filePath) => !scopeMatchers.ledger_emulator(filePath))
    .sort();
  check(
    `ci.yml: ledger_emulator=true covers all ${importersByFile.size} direct and transitive local imports of the ${emulatorEntryScripts.length} emulator tests`,
    uncoveredImports.length === 0
  );
  for (const missingPath of uncoveredImports) {
    const importers = [...importersByFile.get(missingPath)].sort().join(', ');
    console.error(
      `  Missing from ci.yml ledger_emulator filter: ${missingPath} (imported by: ${importers})`
    );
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
    /worker:\n\s+needs: changes\n\s+if: needs\.changes\.outputs\.worker == 'true'\n/.test(ci)
  );
  const ciNoComments = ci
    .split('\n')
    .map((line) => line.replace(/#.*$/, ''))
    .join('\n');
  check(
    'ci.yml: no job skips on github.head_ref or bot/nightly-security-fix',
    !/\bgithub\.head_ref\b/.test(ciNoComments) && !ciNoComments.includes('bot/nightly-security-fix')
  );
  check(
    'ci.yml: test aggregator uses unconditional if: always()',
    /(?:^|\n)    if: always\(\)\n/.test(testJob)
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
    'ci.yml: changes job full-suite triggers enable all 8 scopes including terraform_monitoring and android',
    (changesJob.match(/emit_outputs true true true true true true true true\b/g) || []).length === 4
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
    /terraform-monitoring:\n\s+needs: changes\n\s+if: needs\.changes\.outputs\.terraform_monitoring == 'true'/.test(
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

  // Android scope path filter, job definition, and required test aggregator wiring
  const androidJob = extractJobBlock(ci, 'android');
  const androidRegexes = extractScopeCasePatterns(ci, 'android').map(shellGlobToRegExp);
  const matchesAndroid = (filePath) => androidRegexes.some((re) => re.test(filePath));

  check(
    'ci.yml: changes job exposes android output',
    /outputs:[\s\S]*?\n\s+android:\s*\$\{\{\s*steps\.filter\.outputs\.android\s*\}\}/.test(changesJob)
  );
  for (const filePath of ['android/app/build.gradle.kts', 'src/styles/theme.css', 'public/assets/workout/coach.webm']) {
    check(`ci.yml: android=true case matches "${filePath}"`, matchesAndroid(filePath));
  }
  // Every web file the Android export really loads must run the Android job.
  const loadedByAndroid = new Set();
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      const resolved = nextResolve(specifier, context);
      if (resolved.url.startsWith('file:')) {
        loadedByAndroid.add(path.relative(root, fileURLToPath(resolved.url)).replace(/\\/g, '/'));
      }
      return resolved;
    },
  });
  await buildData();
  await buildFixtures();
  hooks.deregister();
  check('ci.yml: traced the web files the Android export loads', loadedByAndroid.size > 10);
  const uncoveredByAndroid = [...loadedByAndroid].filter((filePath) => !matchesAndroid(filePath));
  check(
    `ci.yml: android=true covers every web file the Android build reads (missing: ${uncoveredByAndroid.join(', ') || 'none'})`,
    uncoveredByAndroid.length === 0
  );
  for (const filePath of ['src/views/HomeView.js', 'server/rexAgyRelay.js', 'docs/ANDROID_APP_PLAN.md']) {
    check(`ci.yml: android=true case skips unrelated "${filePath}"`, !matchesAndroid(filePath));
  }
  check(
    'ci.yml: android job is gated on its scope, runs tests, lint and builds, and holds no secrets',
    /android:\n\s+needs: changes\n\s+if: needs\.changes\.outputs\.android == 'true'/.test(ci) &&
      /tasks: test\n/.test(androidJob) &&
      /tasks: lintDebug assembleDebug assembleRelease\n/.test(androidJob) &&
      androidJob.includes('TASKS: ${{ matrix.tasks }}') &&
      androidJob.includes('./gradlew "${tasks[@]}" --continue') &&
      !androidJob.includes('secrets.')
  );
  check(
    'ci.yml: test aggregator depends on android and validates ANDROID_RESULT',
    /\n\s+- android\n/.test(testJob) &&
      testJob.includes('ANDROID_RESULT: ${{ needs.android.result }}') &&
      testJob.includes('check_result "android" "${ANDROID_RESULT}"')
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
    /workflow-lint:\n\s+needs: changes\n\s+if: needs\.changes\.outputs\.workflows == 'true'/.test(ci)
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
