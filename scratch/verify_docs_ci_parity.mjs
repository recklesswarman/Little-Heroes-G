// Static parity guard: ensure AGENTS.md and CLAUDE.md stay aligned with
// .github/workflows/ci.yml and functions/package.json so local verification
// commands do not drift from CI.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const ciYml = fs.readFileSync(path.join(ROOT, '.github/workflows/ci.yml'), 'utf8');
const deployAgyYml = fs.readFileSync(path.join(ROOT, '.github/workflows/deploy-agy-service.yml'), 'utf8');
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

function extractYamlJobBlock(yamlText, jobName, sourceLabel = '.github/workflows/ci.yml') {
  const lines = yamlText.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => line === `  ${jobName}:`);
  assert.ok(startIdx !== -1, `Could not find job '${jobName}' in ${sourceLabel}`);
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

// 1. Every scratch/verify_*.mjs script in the CI ledger-emulator job (Firestore + Storage) appears in AGENTS.md.
const ledgerEmulatorJob = extractYamlJobBlock(ciYml, 'ledger-emulator');
const emulatorScripts = [...new Set(ledgerEmulatorJob.match(/\bscratch\/verify_[A-Za-z0-9_]+\.mjs\b/g) || [])];
check(emulatorScripts.length >= 16, `parsed ${emulatorScripts.length} ledger-emulator scripts from .github/workflows/ci.yml`);
check(
  emulatorScripts.includes('scratch/verify_storage_rules_emulator.mjs'),
  'ledger-emulator parser includes Storage rules script (verify_storage_rules_emulator.mjs)'
);

const missingEmulatorScripts = emulatorScripts.filter((script) => {
  const pattern = new RegExp(`node\\s+${escapeRegExp(script)}\\b`);
  return !pattern.test(agentsMd);
});
check(
  missingEmulatorScripts.length === 0,
  `AGENTS.md documents all ${emulatorScripts.length} ledger-emulator scripts${missingEmulatorScripts.length ? ` (missing: ${missingEmulatorScripts.join(', ')})` : ''}`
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

console.log(`\nTEST RESULTS: ${passed} PASSED, 0 FAILED`);
