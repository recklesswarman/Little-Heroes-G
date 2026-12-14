// .github/labeler.yml: every label has patterns, and every pattern points at something that exists,
// so the PR labeler (actions/labeler@v7) does real work and does not silently rot when files move.
import assert from 'node:assert';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

let failed = 0;
async function check(desc, fn) {
  try { await fn(); console.log(`  ok - ${desc}`); }
  catch (e) { failed++; console.error(`  FAIL - ${desc}: ${e.message}`); }
}
console.log('labeler config');

function stripQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }
  return value;
}

function parseLabelerConfig(text) {
  const labels = {};
  let current = null;
  let inChangedFiles = false;
  let changedFilesIndent = -1;
  let inAnyGlob = false;
  let anyGlobIndent = -1;

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) continue;

    const head = line.match(/^([A-Za-z0-9_-]+):\s*$/);
    if (head) {
      current = head[1];
      labels[current] = [];
      inChangedFiles = false;
      changedFilesIndent = -1;
      inAnyGlob = false;
      anyGlobIndent = -1;
      continue;
    }

    const changedFiles = line.match(/^(\s+)-\s+changed-files:\s*$/);
    if (changedFiles && current) {
      inChangedFiles = true;
      changedFilesIndent = changedFiles[1].length;
      inAnyGlob = false;
      anyGlobIndent = -1;
      continue;
    }

    const anyGlob = line.match(/^(\s+)-\s+any-glob-to-any-file:(?:\s+(\S+))?\s*$/);
    if (anyGlob && current && inChangedFiles && anyGlob[1].length > changedFilesIndent) {
      inAnyGlob = true;
      anyGlobIndent = anyGlob[1].length;
      if (anyGlob[2]) {
        labels[current].push(stripQuotes(anyGlob[2]));
      }
      continue;
    }

    const item = line.match(/^(\s+)-\s+(\S+)\s*$/);
    if (item && current) {
      if (!inChangedFiles || !inAnyGlob || item[1].length <= anyGlobIndent) {
        assert.fail(`top-level or non-v7 flat glob item is not allowed under "${current}": ${raw}`);
      }
      labels[current].push(stripQuotes(item[2]));
      continue;
    }

    assert.fail(`unrecognised line: ${raw}`);
  }

  return labels;
}

const text = readFileSync('.github/labeler.yml', 'utf8');
const labels = parseLabelerConfig(text);
const workflowText = readFileSync('.github/workflows/label.yml', 'utf8');
const workflowNoComments = workflowText
  .split(/\r?\n/)
  .map((line) => line.replace(/#.*$/, ''))
  .join('\n');

await check('there are labels, each with at least one pattern, and the workflow uses this file', () => {
  assert.ok(Object.keys(labels).length >= 5);
  for (const [label, globs] of Object.entries(labels)) assert.ok(globs.length > 0, `${label} has no patterns`);
  assert.ok(/actions\/labeler@/.test(workflowNoComments));
});
await check('parser rejects legacy v4 top-level flat glob items', () => {
  assert.throws(() => parseLabelerConfig('legacy:\n  - src/**\n'));
});
await check('label workflow triggers on pull_request and does not use pull_request_target', () => {
  assert.ok(
    /\bon:\s*(?:\[[^\]]*\bpull_request\b[^\]]*\]|pull_request\b|\n\s+pull_request\s*:)/.test(workflowNoComments),
    '.github/workflows/label.yml must trigger on pull_request'
  );
  assert.ok(
    !/\bpull_request_target\b/.test(workflowNoComments),
    '.github/workflows/label.yml must not use pull_request_target'
  );
});
await check('every pattern points at a path that exists (its fixed part, before any wildcard)', () => {
  for (const [label, globs] of Object.entries(labels)) {
    for (const g of globs) {
      const fixed = g.split('*')[0].replace(/\/$/, '');
      assert.ok(fixed === '' || existsSync(join(process.cwd(), fixed)), `${label}: "${g}" does not match anything in the repo`);
    }
  }
});

if (failed) { console.error(`${failed} check(s) failed`); process.exit(1); }
console.log('all passed');
process.exit(0);
