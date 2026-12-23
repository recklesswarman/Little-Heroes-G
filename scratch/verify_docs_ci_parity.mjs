// Static parity guard: ensure AGENTS.md, CLAUDE.md, and deploy workflows stay
// aligned with .github/workflows/ci.yml, scripts/run-firestore-emulator-tests.mjs,
// and functions/package.json so local verification commands do not drift from CI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIRESTORE_EMULATOR_SCRIPTS } from '../scripts/run-firestore-emulator-tests.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const deployAgyYml = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-agy-service.yml'), 'utf8');
const functionsDeployYml = fs.readFileSync(path.join(ROOT, '.github/workflows/firebase-functions-deploy.yml'), 'utf8');
const rootPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const functionsPkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'functions/package.json'), 'utf8'));
const agentsMd = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
const claudeMd = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8');

let passed = 0;
const check = (cond, msg) => {
  assert.ok(cond, msg);
  passed++;
  console.log(`  ✅ ${msg}`);
};

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractYamlJobBlock(yamlText, jobName, fileLabel = '.github/workflows/ci.yml') {
  const lines = yamlText.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.ok(startIdx !== -1, `Could not find job '${jobName}' in ${fileLabel}`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n');
}

function extractMarkdownSection(markdownText, heading) {
  const lines = markdownText.split(/\r?\n/);
  const levelMatch = /^(#+)\s/.exec(heading);
  assert.ok(levelMatch, `Invalid markdown heading: ${heading}`);
  const level = levelMatch[1].length;
  const startIdx = lines.findIndex((line) => line.trim() === heading);
  assert.ok(startIdx !== -1, `Could not find heading '${heading}'`);
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    const nextHeading = /^(#+)\s/.exec(lines[i]);
    if (nextHeading && nextHeading[1].length <= level) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx, endIdx).join('\n');
}

function extractMarkdownBullets(sectionText) {
  const lines = sectionText.split(/\r?\n/);
  const bullets = [];
  let current = null;
  for (const line of lines) {
    if (/^\s*-\s+/.test(line)) {
      if (current !== null) bullets.push(current);
      current = line.trim();
    } else if (current !== null && line.trim() !== '') {
      current += ` ${line.trim()}`;
    } else if (current !== null) {
      bullets.push(current);
      current = null;
    }
  }
  if (current !== null) bullets.push(current);
  return bullets;
}

console.log('🧪 Docs vs CI parity guard');

// 1. Shared Firestore emulator runner covers every guarded Firestore script in scratch/,
//    and ci.yml, firebase-functions-deploy.yml, and AGENTS.md all reference it + the Storage rules script.
const SHARED_RUNNER = 'scripts/run-firestore-emulator-tests.mjs';
const STORAGE_SCRIPT = 'scratch/verify_storage_rules_emulator.mjs';
const GUARD_IMPORT_RE = /^\s*import\s+['"]\.\/_require_firestore_emulator\.mjs['"]/m;

const guardedFirestoreScripts = fs
  .readdirSync(path.join(ROOT, 'scratch'), { withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith('.mjs'))
  .map((entry) => `scratch/${entry.name}`)
  .filter((relPath) => relPath !== STORAGE_SCRIPT && GUARD_IMPORT_RE.test(fs.readFileSync(path.join(ROOT, relPath), 'utf8')))
  .sort();

check(
  FIRESTORE_EMULATOR_SCRIPTS.length >= 16,
  `scripts/run-firestore-emulator-tests.mjs lists ${FIRESTORE_EMULATOR_SCRIPTS.length} Firestore emulator scripts`
);
check(
  new Set(FIRESTORE_EMULATOR_SCRIPTS).size === FIRESTORE_EMULATOR_SCRIPTS.length,
  'scripts/run-firestore-emulator-tests.mjs has no duplicate script entries'
);

const missingOnDisk = FIRESTORE_EMULATOR_SCRIPTS.filter((script) => !fs.existsSync(path.join(ROOT, script)));
check(
  missingOnDisk.length === 0,
  `all scripts in ${SHARED_RUNNER} exist on disk${missingOnDisk.length ? ` (missing: ${missingOnDisk.join(', ')})` : ''}`
);

const missingFromRunner = guardedFirestoreScripts.filter((script) => !FIRESTORE_EMULATOR_SCRIPTS.includes(script));
check(
  missingFromRunner.length === 0,
  `${SHARED_RUNNER} includes all ${guardedFirestoreScripts.length} guarded Firestore scripts in scratch/${missingFromRunner.length ? ` (missing: ${missingFromRunner.join(', ')})` : ''}`
);

const runnerPattern = new RegExp(`node\\s+${escapeRegExp(SHARED_RUNNER)}\\b`);
const storagePattern = new RegExp(`node\\s+${escapeRegExp(STORAGE_SCRIPT)}\\b`);

const changesJob = extractYamlJobBlock(ciYml, 'changes', '.github/workflows/ci.yml');
check(
  changesJob.includes(SHARED_RUNNER),
  `.github/workflows/ci.yml changes job includes ${SHARED_RUNNER} in ledger_emulator path filter`
);

const ledgerEmulatorJob = extractYamlJobBlock(ciYml, 'ledger-emulator', '.github/workflows/ci.yml');
check(
  runnerPattern.test(ledgerEmulatorJob) && storagePattern.test(ledgerEmulatorJob),
  `.github/workflows/ci.yml ledger-emulator runs ${SHARED_RUNNER} and ${STORAGE_SCRIPT}`
);

const deployVerifyJob = extractYamlJobBlock(functionsDeployYml, 'verify', '.github/workflows/firebase-functions-deploy.yml');
check(
  runnerPattern.test(deployVerifyJob) && storagePattern.test(deployVerifyJob),
  `.github/workflows/firebase-functions-deploy.yml verify runs ${SHARED_RUNNER} and ${STORAGE_SCRIPT}`
);

check(
  runnerPattern.test(agentsMd) && storagePattern.test(agentsMd),
  `AGENTS.md documents ${SHARED_RUNNER} and ${STORAGE_SCRIPT}`
);

// 2. AGENTS.md Prerequisites installs pinned Python test dependencies from scratch/requirements-test.txt.
const prerequisitesSection = extractMarkdownSection(agentsMd, '## Prerequisites');
check(
  /python3?\s+-m\s+pip\s+install\s+(?:--quiet\s+)?-r\s+scratch\/requirements-test\.txt\b/.test(prerequisitesSection),
  'AGENTS.md Prerequisites installs Python deps from scratch/requirements-test.txt'
);
check(
  !/pip\s+install\s+(?:--quiet\s+)?numpy\b/.test(prerequisitesSection),
  'AGENTS.md Prerequisites does not install unpinned numpy directly'
);

// 3. AGENTS.md lists every test file executed by functions/package.json scripts.test / scripts['test:unit'].
const functionsTestScript = [
  functionsPkg?.scripts?.['test:unit'] || '',
  functionsPkg?.scripts?.test || '',
].join(' ');
const rawFunctionsTestFiles = functionsTestScript.match(/(?:\.\.\/)?(?:test|scratch)\/[A-Za-z0-9_.-]+\.(?:mjs|js|cjs)\b/g) || [];
const functionsTestFiles = [...new Set(rawFunctionsTestFiles.map((f) => f.replace(/^\.\.\//, '')))];
check(functionsTestFiles.length >= 3, `parsed ${functionsTestFiles.length} test files from functions/package.json`);

const missingFunctionsTests = functionsTestFiles.filter((file) => !agentsMd.includes(file));
check(
  missingFunctionsTests.length === 0,
  `AGENTS.md lists all functions/package.json test files${missingFunctionsTests.length ? ` (missing: ${missingFunctionsTests.join(', ')})` : ''}`
);

// 4. CLAUDE.md Testing & Verification includes npm test for both Functions packages and references all CI suites.
const claudeTestingSection = extractMarkdownSection(claudeMd, '## Testing & Verification');
const claudeBullets = extractMarkdownBullets(claudeTestingSection);

check(
  claudeBullets.some((b) => /\bcd\s+functions\b/.test(b) && /\bnpm\s+test\b/.test(b)),
  'CLAUDE.md Testing & Verification includes npm test for functions'
);
check(
  claudeBullets.some((b) => /\bcd\s+functions-ledger\b/.test(b) && /\bnpm\s+test\b/.test(b)),
  'CLAUDE.md Testing & Verification includes npm test for functions-ledger'
);

for (const suite of ['ledger-emulator', 'agy-service', 'cloudflare-worker']) {
  check(
    new RegExp(`\\b${escapeRegExp(suite)}\\b`).test(claudeTestingSection),
    `CLAUDE.md Testing & Verification references ${suite}`
  );
}

// 5. AGY Python service parity across ci.yml, deploy-agy-service.yml, and AGENTS.md.
const agyRunnerPath = path.join(ROOT, 'little-heroes-agy-service/run_tests.py');
check(fs.existsSync(agyRunnerPath), 'little-heroes-agy-service/run_tests.py exists');

const ciAgyJob = extractYamlJobBlock(ciYml, 'agy-service', '.github/workflows/ci.yml');
const deployAgyVerifyJob = extractYamlJobBlock(
  deployAgyYml,
  'verify',
  '.github/workflows/deploy-agy-service.yml'
);
const agentsAgySection = extractMarkdownSection(
  agentsMd,
  '### 5. AGY Python Microservice (`agy-service`, `little-heroes-agy-service/`)'
);

const agyRunnerPattern = /\bpython3?\s+run_tests\.py\b/;
check(
  agyRunnerPattern.test(ciAgyJob),
  '.github/workflows/ci.yml agy-service job invokes python run_tests.py'
);
check(
  agyRunnerPattern.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job invokes python run_tests.py'
);
check(
  agyRunnerPattern.test(agentsAgySection),
  'AGENTS.md AGY section documents python run_tests.py'
);

check(
  /pip\s+install\s+-r\s+little-heroes-agy-service\/requirements\.txt\s+pytest\b/.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job installs pytest alongside requirements.txt'
);
check(
  /pip\s+install\s+-r\s+little-heroes-agy-service\/requirements-dev\.txt\b/.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job installs requirements-dev.txt'
);
check(
  /\bruff\s+check\b/.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job runs ruff check'
);
check(
  /\bruff\s+format\b[^\n]*--check\b/.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job runs ruff format --check'
);
check(
  /\bmypy\b/.test(deployAgyVerifyJob),
  '.github/workflows/deploy-agy-service.yml verify job runs mypy'
);

// 6. Root package.json scripts.lint and scripts['lint:worker'] parity with AGENTS.md and CLAUDE.md.
const rootLintScript = rootPkg?.scripts?.lint || '';
const rootLintNodeScripts = [
  ...rootLintScript.matchAll(/\bnode\s+([^\s&|;]+)/g),
].map((match) => match[1]);
check(
  rootLintNodeScripts.length >= 5,
  `parsed ${rootLintNodeScripts.length} node lint scripts from package.json scripts.lint`
);
check(
  typeof rootPkg?.scripts?.['lint:worker'] === 'string' && rootPkg.scripts['lint:worker'].trim().length > 0,
  'package.json defines scripts["lint:worker"]'
);

const agentsPreCommitSection = extractMarkdownSection(agentsMd, '## Pre-Commit Hooks (Husky + lint-staged)');
const agentsRootLintSection = extractMarkdownSection(agentsMd, '### 2. Root Lint & Build (`root-lint-build`)');
const claudePreCommitBullet = claudeBullets.find((b) => b.includes('lint-staged.config.js')) || '';
const claudeRootLintBullet = claudeBullets.find((b) => /\bRoot:\s*`npm run lint`/.test(b)) || '';

for (const script of rootLintNodeScripts) {
  check(
    agentsPreCommitSection.includes(script),
    `AGENTS.md Pre-Commit Hooks documents ${script}`
  );
  check(
    agentsRootLintSection.includes(script),
    `AGENTS.md Root Lint & Build documents ${script}`
  );
  check(
    claudePreCommitBullet.includes(script),
    `CLAUDE.md pre-commit hook bullet documents ${script}`
  );
  check(
    claudeRootLintBullet.includes(script),
    `CLAUDE.md Root npm run lint bullet documents ${script}`
  );
}

check(
  agentsPreCommitSection.includes('npm run lint:worker'),
  'AGENTS.md Pre-Commit Hooks documents npm run lint:worker'
);
check(
  agentsMd.includes('npm run lint:worker'),
  'AGENTS.md documents npm run lint:worker'
);
check(
  claudePreCommitBullet.includes('npm run lint:worker'),
  'CLAUDE.md pre-commit hook bullet documents npm run lint:worker'
);
check(
  claudeTestingSection.includes('npm run lint:worker'),
  'CLAUDE.md Testing & Verification documents npm run lint:worker'
);

console.log(`\nTEST RESULTS: ${passed} PASSED, 0 FAILED`);
