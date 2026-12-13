#!/usr/bin/env node
/**
 * Verifies that every remote `uses:` statement across `.github/workflows/*.yml`
 * (and `*.yaml`) is pinned to a full 40-character hexadecimal Git commit SHA
 * (or a `sha256:` digest for `docker://` references).
 *
 * Offline, zero-dependency Node script intended to run both locally and in CI.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const workflowsDir = path.join(repoRoot, '.github', 'workflows');

const REMOTE_ACTION_SHA_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^\s@]+)?@[0-9a-f]{40}$/;
const DOCKER_DIGEST_RE = /^docker:\/\/[^\s@]+@sha256:[0-9a-f]{64}$/;

/**
 * Strips an unquoted YAML inline comment and surrounding quotes from a scalar value.
 */
function parseUsesScalar(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    const endQuote = trimmed.indexOf(quote, 1);
    if (endQuote !== -1) {
      return trimmed.slice(1, endQuote).trim();
    }
  }

  const commentIdx = trimmed.indexOf('#');
  const withoutComment = commentIdx === -1 ? trimmed : trimmed.slice(0, commentIdx);
  return withoutComment.trim();
}

function scanWorkflowFile(filePath) {
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  let pinnedCount = 0;
  const unpinned = [];

  let inBlockScalar = false;
  let blockIndent = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNumber = i + 1;
    const trimmed = line.trim();

    if (inBlockScalar) {
      if (trimmed === '') {
        continue;
      }
      const indent = line.length - line.trimStart().length;
      if (indent > blockIndent) {
        continue;
      }
      inBlockScalar = false;
      blockIndent = -1;
    }

    if (trimmed === '' || trimmed.startsWith('#')) {
      continue;
    }

    // Detect start of a YAML block scalar (e.g. `run: |`, `prompt: >-`)
    if (/:\s*[|>][+-]?\d*\s*(?:#.*)?$/.test(line)) {
      inBlockScalar = true;
      blockIndent = line.length - line.trimStart().length;
      continue;
    }

    const match = line.match(/^\s*(?:-\s+)?uses\s*:\s*(.+)$/);
    if (!match) {
      continue;
    }

    const target = parseUsesScalar(match[1]);
    if (!target) {
      unpinned.push({ lineNumber, value: match[1].trim(), reason: 'empty uses: value' });
      continue;
    }

    // Local actions (./path/to/action) do not reference an external repository.
    if (target.startsWith('./')) {
      continue;
    }

    if (target.startsWith('docker://')) {
      if (DOCKER_DIGEST_RE.test(target)) {
        pinnedCount += 1;
      } else {
        unpinned.push({
          lineNumber,
          value: target,
          reason: 'docker:// reference must be pinned to a @sha256:<64-hex> digest',
        });
      }
      continue;
    }

    if (REMOTE_ACTION_SHA_RE.test(target)) {
      pinnedCount += 1;
    } else {
      unpinned.push({
        lineNumber,
        value: target,
        reason: 'remote action must be pinned to a 40-character lowercase hex commit SHA',
      });
    }
  }

  return { pinnedCount, unpinned };
}

function main() {
  if (!fs.existsSync(workflowsDir)) {
    console.error(`Workflows directory not found: ${workflowsDir}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(workflowsDir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .sort();

  let totalPinned = 0;
  let workflowsWithUses = 0;
  const failures = [];

  for (const name of files) {
    const fullPath = path.join(workflowsDir, name);
    const relPath = path.relative(repoRoot, fullPath);
    const { pinnedCount, unpinned } = scanWorkflowFile(fullPath);

    if (pinnedCount > 0 || unpinned.length > 0) {
      workflowsWithUses += 1;
    }
    totalPinned += pinnedCount;

    for (const issue of unpinned) {
      failures.push({ relPath, ...issue });
    }
  }

  if (failures.length > 0) {
    console.error(
      `Found ${failures.length} unpinned uses: reference(s) across ${files.length} workflow files:`
    );
    for (const f of failures) {
      console.error(`  ${f.relPath}:${f.lineNumber} -> ${f.value} (${f.reason})`);
    }
    process.exit(1);
  }

  console.log(
    `OK: ${totalPinned} pinned uses: statements across ${workflowsWithUses} workflows (${files.length} workflow files scanned), 0 unpinned references.`
  );
}

main();
